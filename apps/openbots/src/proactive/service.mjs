// The proactive loop (docs/design/proactive.md): a morning brief when the owner's quiet hours end
// and daytime check-ins that message only when something can't wait, both written by the primary
// Bot in its home chat.
//
// Each one is a T3 webhook routine on the primary Bot (the same kind event triggers use: an
// HMAC-signed POST to T3's own `/api/hooks/<id>/<token>` on loopback, after the server guard), so
// the owner sees, pauses and deletes it like any routine, T3's deliveries log and rate limits
// apply, and the limits worker counts each run as automatic work (`webhook`). Nothing new listens.
//
// Every 5 minutes the worker gathers (the status digest through the launcher's own session, the
// quiet hours, the cap, the primary Bot's apps, presence), asks bot-kit `proactiveStep` what to do,
// and only on a send posts the facts as the routine's `{{body.facts}}` (T3 frames them as
// untrusted). The silence rule is code, not a model turn: a quiet day costs nothing.
//
// State: store.mjs (one worker per state, a lock; every write through one queue).
import * as crypto from "node:crypto";

import * as Bots from "../control/bots.mjs";
import { GuardError } from "../control/fsguard.mjs";
import { collectStatus } from "../control/statusDigest.mjs";
import { postSigned, SIGNATURE_HEADER } from "../events/service.mjs";
import { importKit } from "../kit.mjs";
import { readClock } from "../limits/clock.mjs";
import { modelChoiceOf } from "../limits/models.mjs";
import { readNotificationsConfig } from "../notify/config.mjs";
import { loadProactiveKit, ProactiveFileError, readProactive, takeProactiveLock, writeProactive } from "./store.mjs";

export const PROACTIVE_INTERVAL_MS = 5 * 60_000;
const FIRST_LOOK_MS = 10_000;
/** Owner input on the primary Bot's chat this recent means a conversation is going: wait for a pause. */
export const PAUSE_MS = 2 * 60_000;

/** QA's short look interval (a dev launcher only): OPEN_BOTS_DEV_PROACTIVE_INTERVAL_MS, 2 s to 10 min, else null. */
export function devProactiveIntervalMs({ dev, env = process.env } = {}) {
  const raw = String(env.OPEN_BOTS_DEV_PROACTIVE_INTERVAL_MS ?? "").trim();
  if (dev !== true || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 2_000 && value <= 600_000 ? value : null;
}

/** The one primary Bot among the listing (bot-kit bots/primary.ts `primaryBotSlug`'s rule: newest `updatedAt`, then the first slug). */
export function primaryOf(listing) {
  let best = null;
  for (const bot of listing.bots ?? []) {
    const state = bot.state;
    if (state?.primary !== true || typeof state.projectId !== "string") continue;
    if (best === null) {
      best = bot;
      continue;
    }
    const newer = Date.parse(state.updatedAt) - Date.parse(best.state.updatedAt);
    if (newer > 0 || (newer === 0 && bot.botId < best.botId)) best = bot;
  }
  return best;
}

const modelOf = (state) => (typeof state?.providerInstanceId === "string" && typeof state?.model === "string" ? { instanceId: state.providerInstanceId, model: state.model } : null);

/**
 * The proactive service. `connect(fn)`: one T3 session (`withRoutinesSession`), null when this
 * process can't reach T3. `limits`: the limits worker (`botStatus`). `reads(botId)`: what the Bot can
 * read ({ calendar, mail }). `collect`: the status digest. Tests pass fakes for all of them.
 */
export function createProactiveService({
  paths,
  connect = null,
  t3Url = null,
  post = postSigned,
  guard = () => true,
  now = () => Date.now(),
  intervalMs = PROACTIVE_INTERVAL_MS,
  /** The first look after start (QA with a dev interval waits a whole one, so its own looks come first). */
  firstLookMs = FIRST_LOOK_MS,
  log = () => {},
  limits = null,
  reads = async () => ({ calendar: false, mail: false }),
  collect = (options) => collectStatus(options),
  listBots = () => Bots.listBots(paths),
  quietHours = () => readNotificationsConfig(paths).config.quietHours,
  ownerZone = async () => (await readClock(paths).catch(() => null))?.timeZone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
  newSecret = () => crypto.randomBytes(32).toString("hex"),
} = {}) {
  let status = { state: "off", intervalMs, error: null };
  let timer = null;
  let releaseLock = null;
  let queue = Promise.resolve();
  let watching = [];

  const enqueue = (task) => {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  };
  const load = async () => {
    try {
      return await readProactive(paths);
    } catch (error) {
      if (error instanceof ProactiveFileError) throw new GuardError(500, error.message, "damaged");
      throw error;
    }
  };
  const needT3 = () => {
    if (connect === null) throw new GuardError(503, "This launcher can't reach the chat server right now.", "t3_unreachable");
  };

  /**
   * The two routines on the primary Bot, made (paused, then turned on) for each switch that is on,
   * moved when the star moves, forgotten (and its switch turned off) when the owner deleted one.
   * Never turns on a routine the owner paused: only a create, or the owner's switch, does.
   */
  async function ensureRoutines(kit, store, primary, t3, { enable = [] } = {}) {
    const { settings } = store;
    let routines = store.routines;
    let next = { ...settings };
    const webhooks = await t3.listRoutineWebhooks();
    const byId = new Map(webhooks.map((webhook) => [webhook.id, webhook]));
    // The star moved (or is gone): the old Bot's routines go; its secret too.
    if (routines !== null && routines.botId !== primary?.botId) {
      for (const id of [routines.briefId, routines.checkInId]) if (id !== null && byId.has(id)) await t3.deleteRoutine(id).catch(() => {});
      log(`proactive: the primary Bot is ${primary?.botId ?? "nobody"} now; ${routines.botId}'s routines removed`);
      routines = null;
    }
    // The owner deleted one: that switch goes off (their choice), the record forgets it.
    if (routines !== null) {
      for (const [key, idKey] of [["brief", "briefId"], ["checkIns", "checkInId"]]) {
        const id = routines[idKey];
        if (id !== null && !byId.has(id)) {
          log(`proactive: the ${key === "brief" ? "brief" : "check-in"} routine was deleted; turned off`);
          routines = { ...routines, [idKey]: null };
          next = { ...next, [key]: false };
        }
      }
    }
    if (primary === null || (!next.brief && !next.checkIns)) return { routines, settings: next, webhooks };
    const stored = modelOf(primary.state);
    const threadId = primary.state.homeThreadId ?? null;
    if (stored === null || threadId === null) return { routines, settings: next, webhooks };
    // BotState names the model; its home chat in T3 keeps the effort with it (bot-web `modelOf`).
    const chat = typeof t3.threadChat === "function" ? await t3.threadChat(threadId).catch(() => null) : null;
    const live = modelChoiceOf(chat?.model ?? null);
    const model = live !== null && live.instanceId === stored.instanceId && live.model === stored.model ? live : stored;
    routines ??= { botId: primary.botId, identity: Bots.botIdentityOf(primary.state) ?? null, briefId: null, checkInId: null, secret: newSecret() };
    const specs = [
      ["brief", "briefId", kit.BRIEF_TITLE, kit.BRIEF_PROMPT],
      ["checkIns", "checkInId", kit.CHECK_IN_TITLE, kit.CHECK_IN_PROMPT],
    ];
    for (const [key, idKey, title, prompt] of specs) {
      if (!next[key] || routines[idKey] !== null) continue;
      // Written paused first: it runs only once its id and secret are stored.
      const written = await t3.upsertWebhookRoutine({ title, prompt, enabled: false, projectId: primary.state.projectId, threadId, model, signature: { header: SIGNATURE_HEADER, secret: routines.secret } });
      routines = { ...routines, [idKey]: written.routine.id };
      enable.push(written.routine.id);
      log(`proactive: ${title} made on ${primary.botId} (${written.routine.id})`);
    }
    return { routines, settings: next, webhooks };
  }

  /** Why the primary Bot can't take `routineId` now, or null. */
  async function blockFor(routineId, webhooks, primary, digest) {
    if (primary === null) return "no-primary";
    const webhook = routineId === null ? null : (webhooks.find((candidate) => candidate.id === routineId) ?? null);
    if (webhook === null || !webhook.enabled || webhook.path === null) return "routine-off";
    if (limits !== null) {
      try {
        const bot = await limits.botStatus(primary.botId);
        if (bot.pause !== null || bot.today.automaticRuns >= bot.limits.runsPerDay) return "cap";
      } catch {
        // no count to read: the routine's own run is still counted when it fires
      }
    }
    const bot = digest.bots.find((candidate) => candidate.slug === primary.botId);
    // A run at work in any chat (bot-kit `chatWorks`, the handoffs' rule too; a card waiting elsewhere is
    // no work), or a card waiting in the home chat itself: T3 would queue the routine behind it, unseen.
    const working = bot?.working === true || (bot?.waiting.cards ?? []).some((card) => card.chatId === primary.state.homeThreadId);
    const typing = watching.some((entry) => entry.slug === primary.botId && entry.until > now() && typeof entry.attentionAt === "number" && now() - entry.attentionAt < PAUSE_MS);
    return working || typing ? "busy" : null;
  }

  async function cycle({ at = null } = {}) {
    const kit = await loadProactiveKit();
    const nowMs = at ?? now();
    let store = await load();
    const iso = new Date(nowMs).toISOString();
    // Both off: nothing to read or send (the routines stay paused; turning one on moves them if the star moved).
    if (!store.settings.brief && !store.settings.checkIns) {
      writeProactive(paths, { ...store, last: { at: iso, wait: "off", sent: null, error: null } });
      return { wait: "off", sent: null };
    }
    if (connect === null) throw new Error("no server session");
    const primary = primaryOf(listBots());
    const enable = [];
    const ensured = await connect((t3) => ensureRoutines(kit, store, primary, t3, { enable }));
    for (const id of enable) await connect((t3) => t3.setEnabled(id, true));
    const webhooks = enable.length > 0 ? await connect((t3) => t3.listRoutineWebhooks()) : ensured.webhooks;
    const switched = ensured.settings.brief !== store.settings.brief || ensured.settings.checkIns !== store.settings.checkIns;
    store = { ...store, routines: ensured.routines, settings: switched ? { ...ensured.settings, updatedAt: iso } : store.settings };

    const window = kit.dayWindow(quietHours(), await ownerZone());
    const day = kit.dayNow(nowMs, window);
    const digest = await collect({ paths, connect, limits, now: () => nowMs });
    const own = [store.routines?.briefId, store.routines?.checkInId].filter((id) => typeof id === "string");
    const facts = kit.factsFromDigest(digest, { now: nowMs, since: day.quietFrom, until: day.endsAt, own, reads: primary === null ? kit.NO_READS : await reads(primary.botId).catch(() => kit.NO_READS) });
    const step = kit.proactiveStep({
      now: nowMs,
      switches: store.settings,
      window,
      day: store.days.at(-1) ?? null,
      lastBriefAt: store.lastBriefAt === null ? null : Date.parse(store.lastBriefAt),
      everBriefed: store.everBriefed,
      facts,
      brief: await blockFor(store.routines?.briefId ?? null, webhooks, primary, digest),
      checkIn: await blockFor(store.routines?.checkInId ?? null, webhooks, primary, digest),
    });
    let dayRecord = step.day;
    let error = null;
    let sent = null;
    if (step.send !== null) {
      const routineId = step.send.kind === "brief" ? store.routines.briefId : store.routines.checkInId;
      const webhook = webhooks.find((candidate) => candidate.id === routineId);
      const lines = step.send.kind === "brief" ? kit.briefLines(facts, { now: nowMs, zone: window.zone, quietStart: window.start, firstBrief: step.send.firstBrief }) : kit.checkInLines(step.send.reasons);
      if (!guard()) {
        error = "The chat server isn't this install's right now; trying again";
      } else {
        const result = await post(new URL(webhook.path, t3Url).href, kit.proactiveBody(step.send.kind, lines), store.routines.secret);
        log(`proactive: ${step.send.kind} → ${result.status}`);
        if (result.status === 202) {
          dayRecord = kit.markSent(dayRecord, step.send, nowMs);
          sent = step.send.kind;
          if (sent === "brief") store = { ...store, lastBriefAt: iso, everBriefed: true };
        } else {
          error = result.status === 0 ? "The chat server didn't answer; trying again" : `The chat server answered ${result.status}; trying again`;
        }
      }
    }
    // Looks and the owner's switches run through one queue: nothing changed the file meanwhile.
    writeProactive(paths, { ...store, days: kit.withDay(store.days, dayRecord), last: { at: iso, wait: step.wait, sent, error } });
    return { wait: step.wait, sent, error };
  }

  function schedule(delay) {
    if (timer === null) return;
    timer = setTimeout(async () => {
      try {
        await enqueue(() => cycle());
        status = { ...status, state: "running", error: null };
      } catch (error) {
        status = { ...status, state: "error", error: String(error?.message ?? error) };
        log(`proactive: look failed: ${status.error}`);
      }
      schedule(intervalMs);
    }, delay);
    timer.unref?.();
  }

  /** PUT /v1/proactive: the owner's switches. Turning one on makes its routine (or turns it back on); off pauses it. */
  async function setSwitches(body, { canWiden = true } = {}) {
    const kit = await loadProactiveKit();
    return enqueue(async () => {
      const store = await load();
      const patch = kit.parseSwitchesPatch(body, store.settings);
      if (patch === null) throw new GuardError(400, "Send brief or checkIns (true or false), or checkInHours (1, 2 or 4).");
      if (patch.widens && !canWiden) throw new GuardError(403, "Turning these on stays on the computer.", "local_only");
      const at = new Date(now()).toISOString();
      let next = { ...store, settings: { ...patch.next, updatedAt: at } };
      if (connect !== null && (next.routines !== null || patch.widens)) {
        const primary = primaryOf(listBots());
        if (patch.widens && primary === null) throw new GuardError(409, kit.PROACTIVE_COPY.noPrimary, "no_primary");
        const enable = [];
        const ensured = await connect((t3) => ensureRoutines(kit, next, primary, t3, { enable }));
        next = { ...next, routines: ensured.routines };
        // Each switch turns its own routine on or off (the owner's word; the worker never re-enables a paused one).
        for (const [key, idKey] of [["brief", "briefId"], ["checkIns", "checkInId"]]) {
          const id = next.routines?.[idKey] ?? null;
          if (id === null) continue;
          if (patch.next[key] !== store.settings[key] || enable.includes(id)) await connect((t3) => t3.setEnabled(id, patch.next[key]));
        }
      } else if (patch.widens) {
        needT3();
      }
      writeProactive(paths, next);
      return view();
    });
  }

  async function view() {
    const kit = await loadProactiveKit();
    const store = await load();
    const primary = primaryOf(listBots());
    const quiet = quietHours();
    const window = kit.dayWindow(quiet, await ownerZone());
    const at = kit.dayNow(now(), window);
    const today = store.days.find((day) => day.date === at.date) ?? null;
    let webhooks = [];
    let costs = {};
    if (connect !== null && store.routines !== null) {
      webhooks = await connect((t3) => t3.listRoutineWebhooks()).catch(() => []);
      if (limits !== null) costs = (await limits.botStatus(store.routines.botId).catch(() => null))?.routineCosts ?? {};
    }
    const summary = (id) => {
      if (id === null || id === undefined) return null;
      const webhook = webhooks.find((candidate) => candidate.id === id);
      const cost = costs[id];
      return { id, enabled: webhook?.enabled === true, cost: cost ? { last: cost.last ?? null, average: cost.average ?? null, runs: cost.runs ?? 0 } : null };
    };
    return {
      settings: store.settings,
      window: { ...window, quietHoursOn: quiet?.enabled === true },
      primary: primary === null ? null : { slug: primary.botId },
      routines: { brief: summary(store.routines?.briefId), checkIns: summary(store.routines?.checkInId) },
      today: { date: at.date, phase: at.phase, brief: today?.brief ?? null, checkIns: today?.checkIns.length ?? 0, maxCheckIns: kit.MAX_CHECK_INS_PER_DAY, nextBriefAt: new Date(at.phase === "day" && (today?.brief ?? null) === null ? at.startedAt : at.nextStartAt).toISOString(), runsAtMost: (store.settings.brief ? 1 : 0) + (store.settings.checkIns ? kit.MAX_CHECK_INS_PER_DAY : 0) },
      last: store.last,
      worker: status,
    };
  }

  return {
    get intervalMs() {
      return intervalMs;
    },
    /** Starts the loop. Throws when another worker holds this state's lock. */
    start() {
      if (timer !== null) return;
      releaseLock = takeProactiveLock(paths);
      status = { ...status, state: "starting" };
      timer = 0;
      schedule(firstLookMs);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      releaseLock?.();
      releaseLock = null;
      status = { ...status, state: "off" };
    },
    status: () => status,
    /** The latest presence list (notify/presence.mjs `watching()`): owner input on a Bot's chat holds a send. */
    presence(list) {
      watching = Array.isArray(list) ? list : [];
    },
    /** One look now (tests and QA; `at` is a dev launcher's clock: the api checks). */
    cycle: (options) => enqueue(() => cycle(options)),
    view,
    setSwitches,
  };
}

/**
 * What a Bot can read, for the brief's "Apps you can read": a saved read grant on a connected app
 * whose kind is calendar or email (bot-kit chat/connectors `connectorApp`). False on any doubt.
 */
export function createReads({ paths, overview, catalog }) {
  return async (botId) => {
    const [access, connectors] = await Promise.all([importKit("bot-kit/connectors/access"), importKit("bot-kit/chat/connectors")]);
    const apps = access.botAccessFromOverview(overview(paths), botId, await catalog().catch(() => null)).apps;
    const reads = (kind) => apps.some((app) => app.classes.includes("read") && app.connected === true && connectors.connectorApp(app.slug).kind === kind);
    return { calendar: reads("calendar"), mail: reads("email") };
  };
}
