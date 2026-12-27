// The supervisor's side of push notifications: runs the notifier worker (worker.mjs) while the
// config says push is on, and gives it its T3 bearer. Off until configured: no worker and no T3
// session exist before the user turns push on with a topic.
//
// The bearer is a T3 session the launcher mints with the `t3` CLI it already runs (`auth session
// issue --scope orchestration:read --label openbots-notifier --ttl 24h`), handed to the worker
// over IPC only. A new one replaces the old (revoked); stopping revokes it; the first start
// revokes leftovers with that label (a supervisor that died). Other sessions are never touched.
import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { cleanEnv } from "../env.mjs";
import { onHandoffEvent } from "../control/handoffEvents.mjs";
import { onRuleEvent } from "../control/ruleEvents.mjs";
import { onLimitEvent } from "../limits/events.mjs";
import { writeWhole } from "../pidFile.mjs";
import { parseIssuedSession, scriptSessionsToPrune } from "../scriptToken.mjs";
import { readNotificationsConfig } from "./config.mjs";
import { readSubscriptions } from "./subscriptions.mjs";

export const NOTIFIER_LABEL = "openbots-notifier";
export const NOTIFIER_SCOPES = Object.freeze(["orchestration:read"]);
const SESSION_TTL = "24h";
const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), "worker.mjs");
const MIN_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 5 * 60_000;
/** A worker that exits this many times in a row within a minute of starting is "unavailable". */
const MAX_QUICK_EXITS = 5;
/** A session that ends within this is replaced instead of handed out again. */
const REUSE_BEFORE_MS = 60 * 60_000;
/** No server guard (tests that don't exercise it): every check passes. */
const PASS_GUARD = Object.freeze({ check: () => ({ ok: true, exposed: false, reason: null }) });

const plain = (value, max) => (typeof value === "string" && value !== "" && value.length <= max ? value : null);

/** A worker's `channel-closed` event, checked field by field (bot-kit `RequestClosed` + slug, botName, at), else null. */
export function closedEventOf(raw) {
  const kind = raw?.kind === "request-answered" || raw?.kind === "stale-request" ? raw.kind : null;
  const requestId = plain(raw?.requestId, 300);
  const threadId = plain(raw?.threadId, 300);
  const slug = plain(raw?.slug, 48);
  if (kind === null || requestId === null || threadId === null || slug === null) return null;
  const answeredFrom = kind === "request-answered" ? (["app", "slack", "telegram"].includes(raw.answeredFrom) ? raw.answeredFrom : "app") : null;
  return { kind, requestId, threadId, slug, botName: plain(raw.botName, 200) ?? slug, answeredFrom, how: plain(raw.how, 40), at: Number.isFinite(raw.at) ? raw.at : Date.now() };
}

/** Runs the `t3` CLI against the isolated home, asynchronously (the supervisor also serves HTTP). */
export function t3Cli(t3, args, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      t3.command,
      [...args, "--base-dir", t3.home],
      { cwd: t3.home, env: cleanEnv({ ...(t3.env ?? {}), T3CODE_TELEMETRY_ENABLED: "false" }), timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => (error ? reject(new Error(`the server's \`${args.slice(0, 3).join(" ")}\` failed: ${String(stderr || error.message).trim().slice(0, 300)}`)) : resolve(String(stdout))),
    );
  });
}

/**
 * `{ reload(), status(), stop() }`. `t3`: { command, env, home } (the supervisor's own T3), `t3Url`,
 * `defaultClickOrigin` (its bot-web), `logFile` for the worker's output (0600). The limits
 * worker's pauses (`limitEvents`, events.mjs `onLimitEvent` in this process) go to the running
 * worker as `{ type: "limit-event", event }` with only what a push may say (no routine titles), and
 * so do its model guard's pauses (`model-paused`: the model id, models.mjs);
 * with push off there is no worker and they are dropped. The saved rules' sends in routines
 * (`ruleEvents`, control/ruleEvents.mjs) go the same way as `{ type: "rule-event", event }`, and
 * the handoff worker's cards that wait for the owner (`handoffEvents`, control/handoffEvents.mjs)
 * as `{ type: "handoff-event", event }` (names and ids only: never a task or an answer).
 * `channelSink` (channels/service.mjs, docs/hld/channels.md §3.5): the third sink, "Also send my
 * notifications here": `state()` → `{ on, privacy }` (the worker gets it as `{ type: "channel-sink" }`
 * and runs while it is on), `push(message, requestIds)` posts what the worker composed (`{ type: "channel-push" }`; the
 * cards it names, so a card the channels host already pinged isn't posted twice), `closed(event)` a card
 * that stopped waiting (`{ type: "channel-closed" }`: answered elsewhere or stale; the host posts one line where it pinged).
 * The worker never holds a platform token: the channels host posts.
 */
export function createNotifier({ paths, t3, t3Url, defaultClickOrigin = null, logFile, runDir, note = () => {}, spawnWorker = defaultSpawn, cli = t3Cli, revoker = null, limitEvents = onLimitEvent, ruleEvents = onRuleEvent, handoffEvents = onHandoffEvent, guard = PASS_GUARD, guardRetryMs = 2_000, now = () => Date.now(), channelSink = null }) {
  let child = null;
  const unsubscribe = limitEvents((event) => {
    if ((event?.type !== "paused" && event?.type !== "model-paused") || child === null) return;
    try {
      const shown =
        event.type === "model-paused"
          ? { botId: event.botId, key: event.key, type: event.type, at: event.at, model: event.model }
          : { botId: event.botId, key: event.key, type: event.type, at: event.at, metric: event.metric, count: event.count };
      child.send({ type: "limit-event", event: shown });
    } catch (error) {
      note(`could not hand a limits pause to the notifier worker: ${error.message}`);
    }
  });
  const unsubscribeRules = ruleEvents((event) => {
    if (event?.type !== "rule-sent" || child === null) return;
    try {
      child.send({ type: "rule-event", event: { botId: event.botId, type: event.type, requestId: event.requestId, at: event.at, detail: event.detail ?? null } });
    } catch (error) {
      note(`could not hand a rule's send to the notifier worker: ${error.message}`);
    }
  });
  const unsubscribeHandoffs = handoffEvents((event) => {
    if (event?.type !== "handoff-waiting" || child === null) return;
    try {
      child.send({ type: "handoff-event", event: { type: event.type, which: event.which, recordId: event.recordId, botId: event.botId, threadId: event.threadId, other: event.other, at: event.at } });
    } catch (error) {
      note(`could not hand a waiting handoff to the notifier worker: ${error.message}`);
    }
  });
  let session = null;
  let wanted = false;
  /** reload() ran once (the supervisor's start): later, off → on is the owner turning push on. */
  let reloaded = false;
  /**
   * When the owner turned push on (epoch ms), null when it was on at the start: a worker started
   * by that treats what ended before as history (QA pass 2: a stale "finished a routine" push).
   */
  let pushOnSince = null;
  let pruned = false;
  let backoff = MIN_BACKOFF_MS;
  let quickExits = 0;
  let restartTimer = null;
  let state = { state: "off", detail: null, since: new Date().toISOString() };
  /** The control API's latest presence (`[{ slug, until }]`), handed to the worker on each change and at its start. */
  let watching = [];
  const sinkState = () => {
    try {
      return channelSink?.state() ?? { on: false, privacy: "title-only" };
    } catch {
      return { on: false, privacy: "title-only" };
    }
  };
  const sendSink = (worker) => {
    if (channelSink === null) return;
    try {
      worker?.send({ type: "channel-sink", ...sinkState() });
    } catch (error) {
      note(`could not hand the channel sink to the notifier worker: ${error.message}`);
    }
  };
  const sendPresence = (worker) => {
    try {
      worker?.send({ type: "presence", watching });
    } catch (error) {
      note(`could not hand presence to the notifier worker: ${error.message}`);
    }
  };

  const setState = (next, detail = null) => {
    if (state.state !== next || state.detail !== detail) state = { state: next, detail, since: state.state === next ? state.since : new Date().toISOString() };
  };

  async function revoke(id) {
    // The supervisor's revoker (limits/sessionRevoker.mjs) tries until it is revoked, and says so itself.
    if (revoker !== null) return void (await revoker.add(id));
    try {
      await cli(t3, ["auth", "session", "revoke", id]);
    } catch (error) {
      note(`could not revoke notifier session ${id}: ${error.message}`);
    }
  }

  async function pruneLeftovers() {
    if (pruned) return;
    pruned = true;
    try {
      const raw = await cli(t3, ["auth", "session", "list", "--json"]);
      const sessions = JSON.parse(raw.slice(raw.search(/[[{]/)));
      const ids = scriptSessionsToPrune(sessions, session?.sessionId ?? null, NOTIFIER_LABEL);
      for (const id of ids) await revoke(id);
      if (ids.length > 0) note(`revoked ${ids.length} leftover notifier session(s)`);
    } catch (error) {
      note(`could not list notifier sessions: ${error.message}`);
    }
  }

  async function mint() {
    await pruneLeftovers();
    const raw = await cli(t3, ["auth", "session", "issue", "--json", "--ttl", SESSION_TTL, "--label", NOTIFIER_LABEL, ...NOTIFIER_SCOPES.flatMap((scope) => ["--scope", scope])]);
    const issued = parseIssuedSession(raw);
    const previous = session;
    session = issued;
    if (previous) void revoke(previous.sessionId);
    return issued;
  }

  /** The worker whose need-token is being answered: its later ones until then add nothing. */
  let answering = null;
  /** A need-token waiting to be answered again (the guard refused, or minting failed): `{ worker, reason, timer }`. */
  let pendingRetry = null;

  /**
   * Answers the worker's need-token, only while this install's server holds its port (the guard,
   * serverGuard.mjs): the worker asks again after every lost connection. The current session is
   * handed out again unless it ends within the hour or the worker says it is expiring. With
   * another program on the port, the session is revoked first, and a new one is minted once the
   * server is back.
   */
  async function giveToken(worker, reason = "start") {
    // One answer at a time per worker; a later ask while one waits only updates its reason.
    if (pendingRetry?.worker === worker) {
      pendingRetry.reason = reason;
      return;
    }
    if (answering === worker) return;
    answering = worker;
    let retryIn = null;
    try {
      const verdict = guard.check();
      if (!verdict.ok) {
        if ((verdict.exposed || verdict.doubt) && session !== null) {
          note(`notifier: ${verdict.reason}; its server session is revoked, and a new one is made once this install's server holds the port again`);
          const old = session;
          session = null;
          await revoke(old.sessionId);
        }
        setState("reconnecting", "waiting for this install's server");
        retryIn = guardRetryMs;
        return;
      }
      const reusable = session !== null && (reason === "start" || reason === "reconnect") && Date.parse(session.expiresAt ?? "") - now() > REUSE_BEFORE_MS;
      const issued = reusable ? session : await mint();
      // Checked again right before it leaves: minting takes a moment.
      if (!guard.check().ok) {
        retryIn = guardRetryMs;
        return;
      }
      if (child === worker) worker.send({ type: "token", token: issued.token, expiresAt: issued.expiresAt, serverPids: guard.pids?.() ?? [] });
    } catch (error) {
      note(`could not mint the notifier's server session: ${error.message}`);
      setState("unavailable", "could not get a server session for the notifier; see the supervisor log");
      retryIn = 30_000;
    } finally {
      if (answering === worker) answering = null;
      if (retryIn !== null && child === worker) {
        const retry = { worker, reason, timer: null };
        retry.timer = setTimeout(() => {
          if (pendingRetry === retry) pendingRetry = null;
          if (child === worker) void giveToken(worker, retry.reason);
        }, retryIn);
        retry.timer.unref?.();
        pendingRetry = retry;
      }
    }
  }

  function start() {
    if (child !== null || !wanted) return;
    const configFile = path.join(runDir, "notifier.json");
    writeWhole(configFile, `${JSON.stringify({ paths, t3Url, defaultClickOrigin, pushOnSince }, null, 2)}\n`);
    const startedAt = Date.now();
    const worker = spawnWorker(configFile, logFile);
    child = worker;
    setState("starting");
    worker.on("message", (message) => {
      if (message?.type === "need-token") {
        void giveToken(worker, typeof message.reason === "string" ? message.reason : "start");
        sendPresence(worker);
        sendSink(worker);
      }
      else if (message?.type === "channel-push" && channelSink !== null && message.message && typeof message.message === "object") {
        Promise.resolve(channelSink.push({ title: typeof message.message.title === "string" ? message.message.title : null, message: String(message.message.message ?? ""), click: typeof message.message.click === "string" ? message.message.click : null }, Array.isArray(message.requestIds) ? message.requestIds.filter((id) => typeof id === "string").slice(0, 50) : [])).catch((error) => note(`could not post a notification to the channel: ${error?.message ?? error}`));
      }
      else if (message?.type === "channel-closed" && typeof channelSink?.closed === "function" && message.event && typeof message.event === "object") {
        const event = closedEventOf(message.event);
        if (event !== null) Promise.resolve(channelSink.closed(event)).catch((error) => note(`could not tell the channel a card closed: ${error?.message ?? error}`));
      }
      else if (message?.type === "status" && typeof message.state === "string") setState(message.state, typeof message.detail === "string" ? message.detail : null);
      // A push service dropped a subscription: with none left and ntfy off, the worker stops.
      else if (message?.type === "webpush-changed") api.reload();
    });
    worker.on("exit", (code, signal) => {
      if (child === worker) child = null;
      if (!wanted) return setState("off");
      quickExits = Date.now() - startedAt < 60_000 ? quickExits + 1 : 0;
      if (quickExits >= MAX_QUICK_EXITS) {
        setState("unavailable", `the notifier worker keeps exiting (code ${code}, signal ${signal}); see ${logFile}`);
        backoff = MAX_BACKOFF_MS;
      } else {
        setState("reconnecting", `the notifier worker exited (code ${code}, signal ${signal}); restarting`);
      }
      note(`notifier worker exited (code ${code}, signal ${signal}); restarting in ${backoff} ms`);
      restartTimer = setTimeout(() => {
        restartTimer = null;
        start();
      }, backoff);
      restartTimer.unref?.();
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    });
    worker.on("error", (error) => note(`notifier worker error: ${error.message}`));
  }

  function stopWorker() {
    if (restartTimer !== null) clearTimeout(restartTimer);
    restartTimer = null;
    const worker = child;
    child = null;
    if (worker !== null) {
      try {
        worker.send({ type: "stop" });
      } catch {
        // already gone
      }
      setTimeout(() => {
        if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGTERM");
      }, 2000).unref();
    }
    if (session === null) return Promise.resolve();
    const id = session.sessionId;
    session = null;
    // The revoke is a run of the server's CLI: whoever stops the launcher waits for it (it writes the server's database).
    return revoke(id);
  }

  const api = {
    /** This install's server ended: whoever takes its port next may have seen the worker's session, so it goes; the worker asks for a new one as it reconnects. */
    serverEnded() {
      if (session === null) return;
      const id = session.sessionId;
      session = null;
      void revoke(id);
    },
    /**
     * After a config or subscription change (and at start): run the worker iff push is on (ntfy
     * enabled with a topic, or any browser subscribed to Web Push), and let it re-read the config.
     */
    reload() {
      const { config } = readNotificationsConfig(paths);
      const was = wanted;
      wanted = (config.enabled && config.topic !== "") || readSubscriptions(paths).length > 0 || sinkState().on;
      if (wanted && !was) pushOnSince = reloaded ? Date.now() : null;
      reloaded = true;
      if (!wanted) {
        void stopWorker();
        setState("off");
        return;
      }
      quickExits = 0;
      backoff = MIN_BACKOFF_MS;
      if (child === null) return start();
      sendSink(child);
      try {
        child.send({ type: "reload" });
      } catch (error) {
        // Its IPC just closed (it is exiting): the restart reads the new config anyway.
        note(`could not tell the notifier worker to reload: ${error.message}`);
      }
    },
    status: () => ({ ...state }),
    /** The Bots watched now (the control API's presence): the worker holds their pushes. */
    presence(next) {
      watching = Array.isArray(next) ? next : [];
      if (child !== null) sendPresence(child);
    },
    /** Resolves once the session's revoke has finished (never rejects). */
    stop() {
      wanted = false;
      unsubscribe();
      unsubscribeRules();
      unsubscribeHandoffs();
      const revoked = stopWorker();
      setState("off");
      return revoked;
    },
  };
  return api;
}

function defaultSpawn(configFile, logFile) {
  const log = fs.openSync(logFile, "a", 0o600);
  fs.fchmodSync(log, 0o600);
  const worker = spawn(process.execPath, [WORKER, configFile], { stdio: ["ignore", log, log, "ipc"], env: cleanEnv() });
  fs.closeSync(log);
  return worker;
}
