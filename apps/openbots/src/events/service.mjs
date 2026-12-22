// Event triggers (research 25 §5 row 6, §6.3's reuse): routines that run "When something happens
// in…" GitHub, Linear or Sentry, with no public ingress and nothing new listening.
//
// A routine with an event trigger is a T3 webhook routine (`schedule.type: "webhook"`, an
// HMAC-SHA256 signature check with a secret only this launcher holds), so T3's own route
// (`/api/hooks/<id>/<token>`, loopback), its rate limits, its deliveries log and its
// `<webhook-data-ID>` frame (the event marked untrusted) all apply unchanged, and the limits
// worker counts each run as automatic work (bot-kit limits: `webhook` fires).
//
// Every 2 minutes the worker looks at each trigger: the connected app's READ tool through
// Executor with the launcher's own key (reads.mjs: an allowlist checked in code), the answer as
// items, the owner's filter and the cursor (bot-kit events `pollStep`: the first look records it,
// no backfill; dedupe by event id), and only on a match a signed POST of the event to the
// routine's webhook on loopback, after the server guard says this install's server holds the
// port. The Bot gets no grant: the poller reads, the routine runs with whatever the Bot has.
//
// The store (store.mjs): <state>/control/events/triggers.json, 0600, under control/ which Bots
// are denied. One worker per state (a lock). Everything that writes the store runs through one queue.
import * as crypto from "node:crypto";

import * as Bots from "../control/bots.mjs";
import { executorCatalog, readExecutorConfig } from "../control/executor.mjs";
import { freshFetch } from "../control/freshFetch.mjs";
import { GuardError } from "../control/fsguard.mjs";
import { modelChoiceOf } from "../limits/models.mjs";
import { checkedConnection } from "../serverGuard.mjs";
import { loadEventsKit } from "./kit.mjs";
import { callReadTool } from "./reads.mjs";
import { EMPTY_STORE, EventsFileError, KEEP_POSTS, MAX_TRIGGERS, readTriggers, takeEventsLock, writeTriggers } from "./store.mjs";

export const EVENTS_INTERVAL_MS = 2 * 60_000;
/** The header T3 checks the signature in (its delivery log redacts it). */
export const SIGNATURE_HEADER = "x-openbots-signature";
const FIRST_LOOK_MS = 3_000;
const POST_TIMEOUT_MS = 15_000;
const ROUTINE_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/;
const MODEL_PART = /^[A-Za-z0-9][A-Za-z0-9:._/@-]{0,199}$/;

/**
 * QA's short look interval (a dev launcher only): OPEN_BOTS_DEV_EVENTS_INTERVAL_MS, 2 s to 10 min,
 * else null (the 2 minutes apply).
 */
export function devEventsIntervalMs({ dev, env = process.env } = {}) {
  const raw = String(env.OPEN_BOTS_DEV_EVENTS_INTERVAL_MS ?? "").trim();
  if (dev !== true || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 2_000 && value <= 600_000 ? value : null;
}

/** A signed POST of `body` to T3's webhook route on loopback: `{ status, deliveryId }` (status 0: not reached). */
export async function postSigned(url, body, secret, { fetchImpl = globalThis.fetch } = {}) {
  const target = new URL(url);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) || target.protocol !== "http:" || !target.pathname.startsWith("/api/hooks/")) throw new Error("events post only to this server's webhook route on loopback");
  const signature = `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
  try {
    const response = await fetchImpl(target.href, { method: "POST", headers: { "content-type": "application/json", [SIGNATURE_HEADER]: signature }, body, redirect: "error", signal: AbortSignal.timeout(POST_TIMEOUT_MS) });
    const answer = await response.json().catch(() => null);
    return { status: response.status, deliveryId: typeof answer?.deliveryId === "string" ? answer.deliveryId : null };
  } catch {
    return { status: 0, deliveryId: null };
  }
}

/**
 * `postSigned` to this install's server only: on a connection checked as it opens (serverGuard.mjs
 * `checkedConnection`), since the address holds the webhook's token. A refusal reads as no answer.
 */
export const postSignedBy = (guard) => (url, body, secret) => postSigned(url, body, secret, { fetchImpl: (target, init) => freshFetch(target, { ...init, createConnection: checkedConnection(guard) }) });

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const connectedApp = (app) => (app.status ?? (app.state === "connected" ? "connected" : app.state)) === "connected";

/** A trigger as bot-web sees it: never its secret or its cursor's ids. */
function triggerView(kit, trigger) {
  return {
    routineId: trigger.routineId,
    botId: trigger.botId,
    filter: trigger.filter,
    appId: trigger.appId,
    appName: trigger.appName,
    prompt: trigger.prompt,
    line: kit.triggerLine(trigger.filter),
    primed: trigger.state?.primed === true,
    lastPollAt: trigger.lastPollAt ?? null,
    lastError: trigger.lastError ?? null,
    posted: Array.isArray(trigger.posted) ? trigger.posted : [],
    createdAt: trigger.createdAt,
    updatedAt: trigger.updatedAt,
  };
}

/**
 * The events service. `connect(body)`: one T3 session (`withRoutinesSession`); null when this
 * process can't reach T3 (saves and deliveries answer 503). `executor`: the config, the catalog
 * and the read call (tests pass fakes). `post(url, body, secret)`: the signed POST. `guard()`:
 * whether this install's server holds its port now (no credential goes out otherwise).
 */
export function createEventsService({
  paths,
  connect = null,
  t3Url = null,
  executor = {},
  post = postSigned,
  guard = () => true,
  now = () => Date.now(),
  intervalMs = EVENTS_INTERVAL_MS,
  log = () => {},
  readBot = (botId) => Bots.storedBotState(paths, botId),
  newSecret = () => crypto.randomBytes(32).toString("hex"),
} = {}) {
  const readConfig = executor.config ?? (() => readExecutorConfig(paths, { dev: paths.dev === true }).config);
  const readCatalog = executor.catalog ?? ((config) => executorCatalog(paths, config));
  const readTool = executor.call ?? ((config, call) => callReadTool(config, call));
  let status = { state: "off", intervalMs, lastCycleAt: null, error: null };
  let timer = null;
  let releaseLock = null;
  let queue = Promise.resolve();
  let lastLogged = null;

  const enqueue = (task) => {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  };
  const iso = () => new Date(now()).toISOString();
  const say = (message) => {
    if (message !== lastLogged) log(`events: ${message}`);
    lastLogged = message;
  };

  const loadStore = () => {
    try {
      return readTriggers(paths);
    } catch (error) {
      if (error instanceof EventsFileError) throw new GuardError(500, error.message, "damaged");
      throw error;
    }
  };

  function needT3() {
    if (connect === null) throw new GuardError(503, "This launcher can't reach the chat server right now.", "t3_unreachable");
  }

  /** The connected apps a trigger can watch. */
  async function sources() {
    const kit = await loadEventsKit();
    const config = readConfig();
    if (config === null) return { configured: false, sources: [] };
    let catalog;
    try {
      catalog = await readCatalog(config);
    } catch (error) {
      throw new GuardError(503, `Apps aren't answering right now (${error?.message ?? error})`, "apps_unreachable");
    }
    const found = (catalog.apps ?? []).filter(connectedApp).flatMap((app) => {
      const which = kit.eventAppOf(app);
      return which === null ? [] : [{ app: which, appId: app.id, name: app.name ?? kit.EVENT_APP_NAMES[which] }];
    });
    return { configured: true, sources: found };
  }

  /** One trigger's look: read, items, filter, cursor, posts. Returns the trigger as it is after it. */
  async function lookAt(kit, trigger, { config, catalog, webhook }) {
    const at = iso();
    const fail = (message) => ({ ...trigger, lastPollAt: at, lastError: message });
    const app = (catalog.apps ?? []).find((candidate) => candidate.id === trigger.appId) ?? null;
    if (app === null || !connectedApp(app)) return fail(`${trigger.appName} isn't connected`);
    const call = kit.readCallFor(trigger.filter);
    const tool = kit.pickReadTool(call.read, app.tools ?? []);
    if (tool === null) return fail(`${trigger.appName} has no read tool this can use`);
    let value;
    try {
      value = await readTool(config, { appId: app.id, read: call.read, tool, kind: "query", input: call.input });
    } catch (error) {
      return fail(`Couldn't read ${trigger.appName}: ${String(error?.message ?? error).slice(0, 200)}`);
    }
    const items = kit.eventItems(call.read, value, trigger.filter);
    const step = kit.pollStep(trigger.state ?? kit.EMPTY_POLL_STATE, items, trigger.filter, now());
    let state = step.state;
    const posted = [...(trigger.posted ?? [])];
    let lastError = null;
    if (!trigger.state?.primed) log(`events: ${trigger.routineId}: cursor recorded (${items.length} seen, none delivered)`);
    for (const item of step.deliver) {
      // A paused routine: the event is seen, never run (T3 would refuse it anyway); a resume doesn't flood.
      if (webhook === null || !webhook.enabled || webhook.path === null) continue;
      if (!guard()) {
        lastError = "The chat server isn't this install's right now; trying again";
        state = { ...state, seen: state.seen.filter((id) => id !== item.id) };
        continue;
      }
      const result = await post(new URL(webhook.path, t3Url).href, kit.deliveryBody(item), trigger.secret);
      log(`events: ${trigger.routineId}: ${item.id} → ${result.status}`);
      if (result.status === 0 || result.status === 429 || result.status >= 500) {
        // Not taken: the next look tries it again.
        state = { ...state, seen: state.seen.filter((id) => id !== item.id) };
        lastError = result.status === 0 ? "The chat server didn't answer; trying again" : `The chat server answered ${result.status}; trying again`;
        continue;
      }
      posted.unshift({ event: item.id, title: item.title, at: iso(), status: result.status, deliveryId: result.deliveryId });
      if (result.status !== 202) lastError = `The routine refused the event (${result.status})`;
    }
    return { ...trigger, state, posted: posted.slice(0, KEEP_POSTS), lastPollAt: at, lastError };
  }

  /** One look at every trigger (or only `routineIds`). */
  async function cycle({ routineIds = null } = {}) {
    const kit = await loadEventsKit();
    const store = loadStore();
    const ids = Object.keys(store.triggers).filter((id) => routineIds === null || routineIds.includes(id));
    if (ids.length === 0) return { looked: 0 };
    if (connect === null) throw new Error("no server session");
    const config = readConfig();
    const catalog = config === null ? { apps: [] } : await readCatalog(config).catch((error) => {
      say(`apps not answering: ${error?.message ?? error}`);
      return null;
    });
    const webhooks = await connect((t3) => t3.listRoutineWebhooks());
    const byId = new Map(webhooks.map((webhook) => [webhook.id, webhook]));
    const next = { ...store, triggers: { ...store.triggers } };
    let looked = 0;
    for (const id of ids) {
      const trigger = store.triggers[id];
      const webhook = byId.get(id) ?? null;
      // The routine is gone, or no longer runs on events (the owner changed its trigger): drop it.
      if (webhook === null || webhook.path === null) {
        delete next.triggers[id];
        log(`events: ${id}: routine ${webhook === null ? "deleted" : "no longer on events"}; trigger removed`);
        continue;
      }
      if (config === null || catalog === null) {
        next.triggers[id] = { ...trigger, lastPollAt: iso(), lastError: config === null ? "Apps aren't running on this computer" : "Apps aren't answering right now" };
        continue;
      }
      next.triggers[id] = await lookAt(kit, trigger, { config, catalog, webhook });
      looked += 1;
    }
    // Saves and removes made while this look ran win for their own triggers.
    const latest = loadStore();
    const merged = { ...latest, triggers: { ...latest.triggers } };
    for (const id of ids) {
      if (latest.triggers[id] === undefined) continue;
      if (latest.triggers[id].updatedAt !== store.triggers[id]?.updatedAt) continue;
      if (next.triggers[id] === undefined) delete merged.triggers[id];
      else merged.triggers[id] = next.triggers[id];
    }
    writeTriggers(paths, merged);
    return { looked };
  }

  function schedule(delay) {
    if (timer === null) return;
    timer = setTimeout(async () => {
      try {
        await enqueue(() => cycle());
        status = { ...status, state: "running", lastCycleAt: iso(), error: null };
        lastLogged = null;
      } catch (error) {
        status = { ...status, state: "error", lastCycleAt: iso(), error: String(error?.message ?? error) };
        say(`look failed: ${status.error}`);
      }
      schedule(intervalMs);
    }, delay);
    timer.unref?.();
  }

  const botOf = (botId) => {
    Bots.assertBotId(botId);
    const state = readBot(botId);
    if (!state || typeof state.projectId !== "string") throw new GuardError(404, `no Bot ${botId}`, "no_bot");
    return state;
  };

  const ownTrigger = (store, botId, routineId) => {
    if (typeof routineId !== "string" || !ROUTINE_ID.test(routineId)) throw new GuardError(400, "invalid routine id");
    const trigger = store.triggers[routineId];
    if (trigger === undefined || trigger.botId !== botId) throw new GuardError(404, "This routine has no event trigger.", "no_trigger");
    return trigger;
  };

  /** PUT /v1/bots/:bot/events: create or change an event routine (the T3 row, then its trigger, then the cursor). */
  async function save(botId, body) {
    const kit = await loadEventsKit();
    const bot = botOf(botId);
    needT3();
    if (!isRecord(body)) throw new GuardError(400, "expected an object");
    const filter = kit.parseFilter(body.filter);
    if (filter === null) throw new GuardError(400, "That trigger doesn't read: check its fields.", "bad_filter");
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (title === "" || title.length > 200) throw new GuardError(400, "A routine needs a name (up to 200 characters).");
    if (prompt === "" || prompt.length > 20_000) throw new GuardError(400, "A routine needs words for what it does.");
    const model = body.model;
    if (!isRecord(model) || typeof model.instanceId !== "string" || typeof model.model !== "string" || !MODEL_PART.test(model.instanceId) || !MODEL_PART.test(model.model)) throw new GuardError(400, "invalid model");
    if (body.routineId !== undefined && (typeof body.routineId !== "string" || !ROUTINE_ID.test(body.routineId))) throw new GuardError(400, "invalid routine id");
    const freshChat = body.freshChat === true;
    const threadId = freshChat ? null : (bot.homeThreadId ?? null);
    if (!freshChat && threadId === null) throw new GuardError(409, "This Bot has no home chat yet.", "no_home");
    const found = await sources();
    const source = found.sources.find((candidate) => candidate.appId === body.appId && candidate.app === filter.app) ?? null;
    if (source === null) throw new GuardError(409, `Connect ${kit.EVENT_APP_NAMES[filter.app]} first.`, "not_connected");
    return enqueue(async () => {
      const store = loadStore();
      const existing = body.routineId === undefined ? null : (store.triggers[body.routineId] ?? null);
      if (existing !== null && existing.botId !== botId) throw new GuardError(404, "no such routine");
      if (existing === null && Object.keys(store.triggers).length >= MAX_TRIGGERS) throw new GuardError(409, `At most ${MAX_TRIGGERS} event routines on one computer.`, "too_many");
      const secret = existing?.secret ?? newSecret();
      const routines = body.routineId === undefined ? null : await connect((t3) => t3.listRoutines());
      if (routines !== null) {
        const row = routines.find((routine) => routine.id === body.routineId);
        if (row === undefined || row.projectId !== bot.projectId) throw new GuardError(404, "no such routine");
      }
      const input = { ...(body.routineId === undefined ? {} : { id: body.routineId }), title, prompt: kit.eventRoutinePrompt(prompt), enabled: false, projectId: bot.projectId, threadId, model: modelChoiceOf(model), signature: { header: SIGNATURE_HEADER, secret } };
      // Written paused first: it runs only once its trigger (and secret) are saved.
      const written = await connect((t3) => t3.upsertWebhookRoutine(input));
      const routineId = written.routine.id;
      const at = iso();
      const sameFilter = existing !== null && JSON.stringify(existing.filter) === JSON.stringify(filter) && existing.appId === source.appId;
      const trigger = {
        routineId,
        botId,
        identity: Bots.botIdentityOf(bot) ?? null,
        appId: source.appId,
        appName: source.name,
        filter,
        prompt,
        secret,
        state: sameFilter ? existing.state : kit.EMPTY_POLL_STATE,
        lastPollAt: sameFilter ? (existing.lastPollAt ?? null) : null,
        lastError: null,
        posted: sameFilter ? (existing.posted ?? []) : [],
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      };
      try {
        writeTriggers(paths, { ...store, triggers: { ...store.triggers, [routineId]: trigger } });
      } catch (error) {
        if (body.routineId === undefined) await connect((t3) => t3.deleteRoutine(routineId)).catch(() => {});
        throw error;
      }
      // The cursor now (best effort: else the next look records it), then the routine on.
      try {
        await cycle({ routineIds: [routineId] });
      } catch (error) {
        log(`events: ${routineId}: first look failed (${error?.message ?? error}); the next look records the cursor`);
      }
      if (body.enabled !== false) await connect((t3) => t3.setEnabled(routineId, true));
      return { routineId, trigger: triggerView(kit, loadStore().triggers[routineId] ?? trigger) };
    });
  }

  return {
    get intervalMs() {
      return intervalMs;
    },
    /** Starts the loop (first look in a few seconds). Throws when another worker holds this state's lock. */
    start() {
      if (timer !== null) return;
      releaseLock = takeEventsLock(paths);
      status = { ...status, state: "starting" };
      timer = 0;
      schedule(FIRST_LOOK_MS);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      releaseLock?.();
      releaseLock = null;
      status = { ...status, state: "off" };
    },
    status: () => status,
    /** One look now (tests and QA). */
    cycle: (options) => enqueue(() => cycle(options)),
    sources,
    async list(botId) {
      const kit = await loadEventsKit();
      Bots.assertBotId(botId);
      const store = loadStore();
      return { triggers: Object.values(store.triggers).filter((trigger) => trigger.botId === botId).map((trigger) => triggerView(kit, trigger)), worker: status };
    },
    save,
    /** DELETE /v1/bots/:bot/events/:routine: the trigger goes (the routine was deleted, or runs on a time now). */
    remove(botId, routineId) {
      Bots.assertBotId(botId);
      return enqueue(() => {
        const store = loadStore();
        ownTrigger(store, botId, routineId);
        const triggers = { ...store.triggers };
        delete triggers[routineId];
        writeTriggers(paths, { ...store, triggers });
        return { removed: routineId };
      });
    },
    /** A Bot's deleted: its triggers go. */
    removeBot(botId) {
      Bots.assertBotId(botId);
      return enqueue(() => {
        const store = loadStore();
        const triggers = Object.fromEntries(Object.entries(store.triggers).filter(([, trigger]) => trigger.botId !== botId));
        const removed = Object.keys(store.triggers).length - Object.keys(triggers).length;
        if (removed > 0) writeTriggers(paths, { ...store, triggers });
        return { removed };
      });
    },
    /** T3's log of what the routine received (its webhook deliveries), through the launcher's session. */
    async deliveries(botId, routineId) {
      Bots.assertBotId(botId);
      ownTrigger(loadStore(), botId, routineId);
      needT3();
      return { deliveries: await connect((t3) => t3.webhookDeliveries(routineId)) };
    },
    async delivery(botId, routineId, deliveryId) {
      Bots.assertBotId(botId);
      ownTrigger(loadStore(), botId, routineId);
      if (typeof deliveryId !== "string" || !/^[A-Za-z0-9:._-]{1,200}$/.test(deliveryId)) throw new GuardError(400, "invalid delivery id");
      needT3();
      return { delivery: await connect((t3) => t3.webhookDelivery(routineId, deliveryId)) };
    },
  };
}

export { EMPTY_STORE };
