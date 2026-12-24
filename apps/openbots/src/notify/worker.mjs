// The notifier worker: a child of the supervisor (notifier.mjs), or of a QA script, that watches
// T3's shell and sends pushes (pipeline.mjs). Usage: `node worker.mjs <worker.json>` with an IPC
// channel. Its T3 bearer arrives over IPC only (never argv, env or a file): a session the
// supervisor minted with the one scope it needs, `orchestration:read`, labeled openbots-notifier.
//
//   parent → worker   { type: "token", token, expiresAt, serverPids }   (serverPids: this install's server, the only one the token is sent to)
//                     { type: "reload" }   { type: "stop" }
//                     { type: "limit-event", event }   (a limits pause: botId, key, at, metric, count)
//                     { type: "rule-event", event }    (a saved rule's send or fetch in a routine: botId, requestId, at, detail)
//                     { type: "presence", watching }   (the Bots a signed-in tab shows: [{ slug, until }])
//                     { type: "channel-sink", on, privacy }   ("Also send my notifications here", channels/)
//   worker → parent   { type: "need-token", reason }        { type: "status", state, detail }
//                     (reason: start, reconnect after every lost connection, expiring, rejected by the server)
//                     { type: "webpush-changed" }      (a push service said a subscription is gone; removed)
//                     { type: "channel-push", message, requestIds }   (a batch for the channels' sink: { title, message, click }, the cards it names)
//                     { type: "channel-closed", event }   (a card that stopped waiting: bot-kit RequestClosed + slug, botName, at)
//
// worker.json: { paths (controlPaths), t3Url, defaultClickOrigin, batchMs? }. It talks to T3 only
// through the adapter's script client (`watchShell`), the one place that knows T3's RPC.
import * as fs from "node:fs";

import { writeManaged } from "../control/fsguard.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import { launcherLoopbackPorts, readNotificationsConfig, readNotificationsToken, STATUS_FILE } from "./config.mjs";
import { publishNtfy } from "./ntfy.mjs";
import { checkedConnection, createServerGuard, isUnauthorized } from "../serverGuard.mjs";
const { createPushPipeline } = await import(process.env.QA_OLD_NOTIFIER === "1" ? "./pipelineOld.mjs" : "./pipeline.mjs");
import { readSubscriptions, removeSubscription } from "./subscriptions.mjs";
import { pushTopic, readVapidKeys, sendWebPush, topicSecret, vapidSigner } from "./webpush.mjs";

const { watchShell } = await loadScriptClient();
const config = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const { paths } = config;
const MIN_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;
/** Ask for a fresh session when the current one ends within this. */
const RENEW_BEFORE_MS = 60 * 60_000;

const note = (message) => process.stdout.write(`[${new Date().toISOString()}] notifier: ${message}\n`);

let token = null;
let serverPids = [];
const serverGuard = createServerGuard({ port: Number(new URL(config.t3Url).port), pids: () => serverPids });
let tokenExpiresAt = 0;
let tokenWaiters = [];
let stopping = false;
let current = null;
let status = { state: "starting", detail: null, since: new Date().toISOString(), lastSent: null, counts: { sentLastDay: 0, suppressedLastDay: 0 } };

function writeStatus(patch) {
  const changed = patch.state !== undefined && patch.state !== status.state;
  status = { ...status, ...patch, ...(changed ? { since: new Date().toISOString() } : {}), updatedAt: new Date().toISOString() };
  try {
    writeManaged(paths.notificationsDir, [STATUS_FILE], `${JSON.stringify(status, null, 2)}\n`, { mode: 0o600 });
  } catch (error) {
    note(`could not write the status: ${error.message}`);
  }
  if (changed) process.send?.({ type: "status", state: status.state, detail: status.detail });
}

/** The VAPID signer, rebuilt when the key file changes (a rotation). */
let signer = { key: null, sign: null, secret: null };
function currentSigner() {
  const keys = readVapidKeys(paths);
  if (keys === null) throw Object.assign(new Error("no Web Push key (vapid.json) yet"), { code: "no_key" });
  if (signer.key !== keys.publicKey) signer = { key: keys.publicKey, sign: vapidSigner(keys), secret: topicSecret(keys) };
  return signer;
}
const sign = (audience) => currentSigner().sign(audience);

const webPush = {
  subscriptions: () => readSubscriptions(paths),
  send: (subscription, bytes, { tag, ...options }) =>
    sendWebPush(subscription, bytes, { ...options, topic: tag ? pushTopic(tag, currentSigner().secret) : null, sign, testService: paths.webPushTestService ?? null, loopbackPorts: launcherLoopbackPorts(paths) }),
  gone: (id) => {
    try {
      if (removeSubscription(paths, id)) note(`removed Web Push subscription ${id}: its push service says it is gone`);
    } catch (error) {
      note(`could not remove Web Push subscription ${id}: ${error.message}`);
    }
    process.send?.({ type: "webpush-changed" });
  },
  status: (id, { ok, error }) => {
    const at = new Date().toISOString();
    const previous = status.webPush?.[id] ?? {};
    const next = ok ? { ...previous, lastOkAt: at } : { ...previous, lastError: String(error ?? "").slice(0, 200), lastErrorAt: at };
    writeStatus({ webPush: { ...(status.webPush ?? {}), [id]: next } });
  },
};

const pipeline = createPushPipeline({
  paths,
  readConfig: () => readNotificationsConfig(paths).config,
  readToken: () => readNotificationsToken(paths).token,
  send: (pushConfig, accessToken, message) => publishNtfy(pushConfig, accessToken, message, { loopbackPorts: launcherLoopbackPorts(paths) }),
  webPush,
  // The channels' sink: the batch goes to the parent, whose channels host posts it (this worker holds no platform token).
  channel: {
    send: (message, requestIds = []) => process.send?.({ type: "channel-push", message: { title: message.title ?? null, message: message.message, click: message.click ?? null }, requestIds }),
    // A card that stopped waiting: the channels host posts one line where its own ping went.
    closed: (event) => process.send?.({ type: "channel-closed", event }),
  },
  ...(Array.isArray(paths.devReminderDelaysMs) ? { reminderDelaysMs: paths.devReminderDelaysMs } : {}),
  defaultClickOrigin: config.defaultClickOrigin ?? null,
  ...(Number.isInteger(config.batchMs) ? { batchMs: config.batchMs } : {}),
  // Started because push was just turned on: what ended before then is history (notifier.mjs).
  ...(Number.isFinite(config.pushOnSince) ? { pushOnSince: config.pushOnSince } : {}),
  onDelivery: ({ at, ok, error, counts }) => writeStatus({ lastSent: { at: new Date(at).toISOString(), ok, error, test: false }, counts }),
  note,
});

/** `start` (the first), `reconnect` (after a lost connection) or `expiring`: the parent answers only while its server holds the port. */
let tokenReason = "start";

function waitForToken() {
  if (token !== null && tokenExpiresAt - Date.now() > 60_000) return Promise.resolve(token);
  process.send?.({ type: "need-token", reason: token === null ? tokenReason : "expiring" });
  return new Promise((resolve) => tokenWaiters.push(resolve));
}

process.on("message", (message) => {
  if (message?.type === "token" && typeof message.token === "string") {
    token = message.token;
    serverPids = Array.isArray(message.serverPids) ? message.serverPids.filter(Number.isInteger) : [];
    tokenExpiresAt = Date.parse(message.expiresAt ?? "") || Date.now() + 15 * 60_000;
    const waiters = tokenWaiters;
    tokenWaiters = [];
    for (const resolve of waiters) resolve(token);
  } else if (message?.type === "reload") {
    pipeline.reload();
    note("config reloaded");
  } else if (message?.type === "limit-event") {
    // The limits worker paused a Bot's automatic work (forwarded by the supervisor's notifier).
    pipeline.handleLimitEvent(message.event);
  } else if (message?.type === "rule-event") {
    // A saved rule allowed a send or a fetch in a routine (forwarded by the supervisor's notifier).
    pipeline.handleRuleEvent(message.event);
  } else if (message?.type === "handoff-event") {
    // A handoff (or its answer) waits for the owner (forwarded by the supervisor's notifier).
    pipeline.handleHandoffEvent(message.event);
  } else if (message?.type === "channel-sink") {
    pipeline.setChannelSink({ on: message.on, privacy: message.privacy });
  } else if (message?.type === "presence" && Array.isArray(message.watching)) {
    pipeline.setPresence(message.watching);
  } else if (message?.type === "stop") {
    stop("stop message");
  }
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function run() {
  let backoff = MIN_BACKOFF_MS;
  while (!stopping) {
    const bearer = await waitForToken();
    if (stopping) break;
    const controller = new AbortController();
    current = controller;
    const connectedAt = Date.now();
    let opened = false;
    let rejected = false;
    try {
      await watchShell(
        { url: config.t3Url, token: bearer, connection: checkedConnection(serverGuard) },
        {
          signal: controller.signal,
          onOpen: (lookups) => {
            opened = true;
            pipeline.setLookups(lookups);
            writeStatus({ state: "running", detail: null });
          },
          onItem: (item) => {
            try {
              pipeline.handleItem(item);
            } catch (error) {
              note(`shell item failed: ${error?.stack ?? error}`);
            }
          },
        },
      );
      if (!stopping) note("the shell stream ended; reconnecting");
    } catch (error) {
      if (stopping) break;
      note(`shell watch failed: ${error?.message ?? error}`);
      // The server refused the bearer: the parent mints a new one instead of handing it out again.
      if (isUnauthorized(error)) rejected = true;
      writeStatus({ state: "reconnecting", detail: String(error?.message ?? error).slice(0, 200) });
    } finally {
      pipeline.setLookups(null);
      current = null;
    }
    if (stopping) break;
    if (opened && Date.now() - connectedAt > 60_000) backoff = MIN_BACKOFF_MS;
    // Every lost connection drops the bearer: the next one comes from the parent, which hands it
    // out only while this install's server holds the port (another program may have taken it).
    const expiring = token !== null && tokenExpiresAt - Date.now() < RENEW_BEFORE_MS;
    token = null;
    tokenReason = rejected ? "rejected" : expiring ? "expiring" : "reconnect";
    await sleep(backoff);
    backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
  }
}

function stop(reason) {
  if (stopping) return;
  stopping = true;
  note(`stopping (${reason})`);
  current?.abort();
  pipeline.stop();
  writeStatus({ state: "off", detail: null });
  setTimeout(() => process.exit(0), 200).unref();
}

process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));
process.on("disconnect", () => stop("parent gone"));
process.on("uncaughtException", (error) => note(`uncaught error (ignored): ${error?.stack ?? error}`));
process.on("unhandledRejection", (error) => note(`unhandled rejection (ignored): ${error?.stack ?? error}`));

writeStatus({ state: "starting", detail: null });
void run();
