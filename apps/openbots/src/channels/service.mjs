// Channels, the supervisor's side (docs/hld/channels.md §3.1; like notify/notifier.mjs): runs the
// gateway child (gateway.mjs) while a surface has tokens and is on (or a pairing is open), hands it
// the host's posts over IPC, restarts it with backoff, and stops it for good when it stands down
// (another gateway holds the token) until the owner's "Use this computer". The gateway gets a
// config file that names only paths and switches (never a T3 or control credential: it reads the
// platform tokens from secrets/ itself) and talks back over IPC: `inbound` (journal lines to read),
// `sent`, `status`, `stand-down`. The host (host.mjs) runs in this process with the launcher's T3
// session; the two meet only through the journal files and these messages.
//
// Disconnect (§3.7): the gateway stops, `gateway.mjs --revoke` calls `auth.revoke` with the bot
// token (best effort; Telegram has no revoke call: BotFather's /revoke is the step named), and the
// surface's state goes: secrets, principal, pairing, session, cursors, journal, outbox, the host's
// records, downloaded files (audit.jsonl stays: names and times only). Only that surface's: the
// other's entries in the shared files stay.
//
// One service per surface (Slack and Telegram), each with its own gateway child and host;
// `createChannelsHub` holds both for the supervisor, the routes and the notifier's sink.
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { markChanged } from "../control/changed.mjs";
import { GuardError } from "../control/fsguard.mjs";
import { writeWhole } from "../pidFile.mjs";
import { appendManagedLine } from "./audit.mjs";
import { channelsDirOf, defaultSurfaceConfig, hasTokens, readChannelsConfig, readChannelsJson, removeChannelsEntry, removeSurfaceEntry, SURFACE_NAMES, SURFACES, writeChannelsConfig } from "./config.mjs";
import { INSTANCE_LOCK, runtimeLockDir } from "./gatewayLock.mjs";
import { REDACT_FILE, surfaceFile } from "./journal.mjs";
import { TELEGRAM_LOCK } from "./telegramGateway.mjs";
export { devChannelFaults, slackTestService, telegramTestService } from "./devHooks.mjs";
import { createChannelsHost, phoneOrigin } from "./host.mjs";
import { applyRedaction } from "./journal.mjs";
import { loadChannelsKit } from "./kit.mjs";
import { readPairing } from "./pairing.mjs";
import { ownerOf } from "./principals.mjs";

const GATEWAY = path.join(path.dirname(fileURLToPath(import.meta.url)), "gateway.mjs");
/**
 * The only variables the gateway child gets (security review 1, R2): nothing of the launcher's own
 * environment (no provider keys, no proxy tokens, no AWS profile) and never NODE_TLS_REJECT_UNAUTHORIZED
 * or NODE_OPTIONS. The proxy variables are left out too: its requests never use a proxy (`agent: false`).
 */
// ELECTRON_RUN_AS_NODE: on the desktop app's Electron, `process.execPath` is the app; without it the worker would open the app's window.
export const GATEWAY_ENV = Object.freeze(["PATH", "HOME", "LANG", "TZ", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "ELECTRON_RUN_AS_NODE"]);
export const gatewayEnv = (env = process.env) => Object.fromEntries(GATEWAY_ENV.filter((name) => typeof env[name] === "string" && env[name] !== "").map((name) => [name, env[name]]));
const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 5 * 60_000;
const MAX_QUICK_EXITS = 5;
/** The gateway config's keys, all of them (test/channels-routes.test.mjs: no credential among them). */
export const GATEWAY_CONFIG_KEYS = Object.freeze(["channelsDir", "surface", "runtimeLockDir", "nonce", "takeover", "slackApi", "telegramApi", "gapFillAfterMs", "postFloorMs", "dev", "faults"]);

/**
 * `{ start, stop, reload, send, takeover, disconnect, push, pushOn, view, host }`. `spawnGateway`
 * (tests): `(configFile, logFile, args) => ChildProcess`.
 */
export function createChannelsService({
  paths,
  runDir,
  logFile,
  t3Url,
  session,
  connect,
  limits = null,
  webOrigin = () => null,
  remoteWeb = () => null,
  timeZone,
  saveToInbox,
  readOut,
  readModels,
  log = () => {},
  spawnGateway = defaultSpawn,
  hostOptions = {},
  surface = "slack",
}) {
  const surfaceName = SURFACE_NAMES[surface] ?? surface;
  let child = null;
  let wanted = false;
  let takeover = false;
  let stoodDown = null;
  let backoff = MIN_BACKOFF_MS;
  let quickExits = 0;
  let restartTimer = null;
  let state = { state: "off", detail: null, since: new Date().toISOString(), other: null };
  const setState = (next, detail = null, other = null) => {
    if (state.state === next && state.detail === detail) return;
    state = { state: next, detail, since: state.state === next ? state.since : new Date().toISOString(), other };
    markChanged(["v1", "channels"]);
  };

  const host = createChannelsHost({
    paths,
    t3Url,
    session,
    connect,
    limits,
    webOrigin,
    remoteWeb,
    log,
    saveToInbox,
    ...(readOut ? { readOut } : {}),
    readModels,
    surface,
    allowLoopbackLinks: paths.devChannelLoopbackLinks === true,
    ...(timeZone ? { timeZone } : {}),
    // The journal's one writer applies a redaction: the gateway when it runs, else this process.
    redactJournal: () => {
      if (child === null) return applyRedaction(channelsDirOf(paths), surface);
      try {
        child.send({ type: "redact" });
      } catch {
        // gone: the next gateway applies redact.json when it opens the journal
      }
    },
    send: (item) => {
      if (child === null) return false;
      try {
        child.send({ type: "send", item });
        return true;
      } catch {
        return false;
      }
    },
    ...hostOptions,
  });

  const gatewayConfig = () => ({
    channelsDir: channelsDirOf(paths),
    surface,
    runtimeLockDir: runtimeLockDir(process.env),
    nonce: crypto.randomBytes(8).toString("hex"),
    takeover,
    slackApi: surface === "slack" ? (paths.slackTestService ?? null) : null,
    telegramApi: surface === "telegram" ? (paths.telegramTestService ?? null) : null,
    gapFillAfterMs: 60_000,
    postFloorMs: 1_000,
    dev: paths.dev === true,
    faults: paths.devChannelFaults ?? [],
  });

  function writeGatewayConfig() {
    const file = path.join(runDir, surface === "slack" ? "channels-gateway.json" : `channels-gateway-${surface}.json`);
    writeWhole(file, `${JSON.stringify(gatewayConfig(), null, 2)}\n`);
    fs.chmodSync(file, 0o600);
    return file;
  }

  /**
   * This surface's state, gone (Disconnect; `secrets: false` for a token for another bot, which
   * starts the surface over: its offset, dedup, journal, records and owner were the old bot's).
   * Only this surface's: the other's entries in the shared files stay. Returns what went.
   */
  async function wipeState({ secrets }) {
    const wiped = [...(await host.wipe())];
    const own = [...(secrets ? [["secrets", `${surface}.json`]] : []), [surfaceFile("cursors.json", surface)], [surfaceFile("seen.json", surface)], [surfaceFile("sent.json", surface)], [surfaceFile("status.json", surface)], [surface === "slack" ? INSTANCE_LOCK : TELEGRAM_LOCK], [surfaceFile(REDACT_FILE, surface)], ["journal", `${surface}.jsonl`]];
    for (const segments of own) {
      try {
        if (removeChannelsEntry(paths, segments)) wiped.push(segments.join("/"));
      } catch (error) {
        log(`channels: couldn't remove ${segments.join("/")}: ${error?.message ?? error}`);
      }
    }
    // The files every surface shares: only this surface's entry.
    for (const file of ["principals.json", "pairing.json"]) {
      try {
        if (removeSurfaceEntry(paths, file, surface)) wiped.push(`${file} ${surface}`);
      } catch (error) {
        log(`channels: couldn't clear ${file}: ${error?.message ?? error}`);
      }
    }
    // Downloads not yet in a Bot's inbox: Telegram's are incoming/telegram-…, Slack's the rest.
    const channelsDir = channelsDirOf(paths);
    try {
      const incoming = path.join(channelsDir, "incoming");
      for (const name of fs.existsSync(incoming) ? fs.readdirSync(incoming) : []) if (name.startsWith("telegram-") === (surface === "telegram") && removeChannelsEntry(paths, ["incoming", name], { recursive: true })) wiped.push(`incoming/${name}`);
    } catch (error) {
      log(`channels: couldn't clear incoming/: ${error?.message ?? error}`);
    }
    for (const dir of ["journal", "incoming"]) {
      try {
        if (fs.existsSync(path.join(channelsDir, dir)) && fs.readdirSync(path.join(channelsDir, dir)).length === 0 && removeChannelsEntry(paths, [dir], { recursive: true })) wiped.push(`${dir}/`);
      } catch {
        // still in use by the other surface
      }
    }
    return wiped;
  }

  function start() {
    if (child !== null || !wanted || stoodDown !== null) return;
    const file = writeGatewayConfig();
    const startedAt = Date.now();
    const worker = spawnGateway(file, logFile, []);
    child = worker;
    setState("starting");
    worker.on("message", (message) => {
      if (message?.type === "status" && typeof message.state === "string") {
        setState(message.state, typeof message.detail === "string" ? message.detail : null);
        if (message.state === "running") {
          takeover = false;
          void host.onGatewayRunning();
        }
      } else if (message?.type === "inbound") host.nudge();
      else if (message?.type === "sent" && typeof message.id === "string") void host.onSent(message);
      else if (message?.type === "stand-down") {
        stoodDown = { reason: String(message.reason ?? ""), other: String(message.other ?? "other-host") };
        setState("stood-down", stoodDown.reason, stoodDown.other);
        void appendManagedLine(paths, { at: new Date().toISOString(), event: "stand-down", surface, other: stoodDown.other });
        log(`channels: the gateway stood down (${stoodDown.other}): ${stoodDown.reason}`);
      }
    });
    worker.on("exit", (code, signal) => {
      if (child === worker) child = null;
      if (!wanted) return setState("off");
      if (stoodDown !== null) return setState("stood-down", stoodDown.reason, stoodDown.other);
      quickExits = Date.now() - startedAt < 60_000 ? quickExits + 1 : 0;
      if (quickExits >= MAX_QUICK_EXITS) {
        setState("unavailable", `the ${surfaceName} connection keeps stopping (code ${code}, signal ${signal}); see ${logFile}`);
        backoff = MAX_BACKOFF_MS;
      } else setState("reconnecting", `the ${surfaceName} connection stopped (code ${code}, signal ${signal}); restarting`);
      log(`channels: the gateway exited (code ${code}, signal ${signal}); restarting in ${backoff} ms`);
      restartTimer = setTimeout(() => {
        restartTimer = null;
        start();
      }, backoff);
      restartTimer.unref?.();
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    });
    worker.on("error", (error) => log(`channels: gateway error: ${error.message}`));
  }

  function stopGateway() {
    if (restartTimer !== null) clearTimeout(restartTimer);
    restartTimer = null;
    const worker = child;
    child = null;
    if (worker === null) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => resolve();
      if (worker.exitCode !== null || worker.signalCode !== null) return done();
      worker.once("exit", done);
      try {
        worker.send({ type: "stop" });
      } catch {
        // already gone
      }
      setTimeout(() => {
        if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGTERM");
      }, 2000).unref();
      setTimeout(done, 4000).unref();
    });
  }

  /** After a config, token, pairing or principal change (and at start): run the gateway iff it is wanted. */
  async function reload() {
    const config = (await readChannelsConfig(paths)).surfaces[surface];
    const pairing = readPairing(paths, surface);
    const pairingOpen = pairing !== null && (pairing.state === "open" || pairing.state === "candidate") && Date.parse(pairing.expiresAt) > Date.now();
    const was = wanted;
    wanted = hasTokens(paths, surface) && (config.enabled || pairingOpen);
    if (!wanted) {
      await stopGateway();
      setState("off");
      return;
    }
    if (!was) {
      quickExits = 0;
      backoff = MIN_BACKOFF_MS;
    }
    if (child === null) return start();
    try {
      child.send({ type: "reload" });
    } catch (error) {
      log(`channels: couldn't tell the gateway to reload: ${error.message}`);
    }
  }

  return {
    surface,
    host,
    start() {
      host.start();
      void reload().catch((error) => log(`channels: couldn't start: ${error?.message ?? error}`));
    },
    async stop() {
      wanted = false;
      host.stop();
      await stopGateway();
      setState("off");
    },
    reload,
    status: () => ({ ...state }),
    /** "Use this computer": this gateway takes the token over from the other one. */
    /**
     * New tokens pasted over saved ones (security review 1, R3): the gateway on the old pair stops,
     * the old bot token is revoked at Slack (`revokeOld`, best effort), `save()` writes the new
     * pair, and `reload()` (the route's) starts the gateway on it. `fresh` (a Telegram token for
     * another bot): the surface's state is wiped first, so nothing of the old bot's is kept.
     */
    async rotateTokens(save, { revokeOld = true, fresh = false } = {}) {
      const was = wanted;
      wanted = false;
      await stopGateway();
      let revoked = "skipped";
      if (surface === "slack" && revokeOld && hasTokens(paths, surface)) revoked = await revokeAtSlack();
      // A token for another Telegram bot: its update ids and message ids start over, and the owner
      // was paired with the old bot, so the surface starts over too (the chats and their words stay).
      if (fresh) await wipeState({ secrets: false });
      await save();
      stoodDown = null;
      wanted = was;
      void appendManagedLine(paths, { at: new Date().toISOString(), event: "tokens-rotated", surface, revoked });
      return revoked;
    },
    async takeover() {
      stoodDown = null;
      takeover = true;
      await stopGateway();
      quickExits = 0;
      backoff = MIN_BACKOFF_MS;
      await reload();
      void appendManagedLine(paths, { at: new Date().toISOString(), event: "takeover", surface });
    },
    /** Disconnect: stop, revoke the bot token at Slack (best effort; Telegram can't), wipe this surface's state. */
    async disconnect() {
      wanted = false;
      await stopGateway();
      let revoked = "skipped";
      if (surface === "slack" && hasTokens(paths, surface)) revoked = await revokeAtSlack();
      const wiped = await wipeState({ secrets: true });
      // chats.json and words.json stay: the Slack chat outlives the connection (its "via Slack" words,
      // channel-class for good), and a reconnect with the same Bot keeps talking in it.
      const config = await readChannelsConfig(paths);
      config.surfaces[surface] = await defaultSurfaceConfig(config.surfaces[surface].profile, surface);
      writeChannelsConfig(paths, config);
      stoodDown = null;
      setState("off");
      void appendManagedLine(paths, { at: new Date().toISOString(), event: "disconnect", surface, revoked });
      // The answer reads as "the tokens and the pairing are gone": looked at, not taken from the wipe
      // (which logs a file it couldn't remove and goes on).
      if (hasTokens(paths, surface) || ownerOf(paths, surface) !== null) throw new GuardError(500, `${SURFACE_NAMES[surface]} is off, but its tokens or its pairing couldn't be deleted from this computer. Disconnect again; \`openbots logs\` says why.`, "not_wiped");
      const kit = await loadChannelsKit();
      return { revoked, wiped, steps: [...(surface === "telegram" ? kit.TELEGRAM_REVOKE_STEPS : kit.SLACK_REVOKE_STEPS)] };
    },
    /**
     * A notification the notifier composed: posted only with "Also send my notifications here". A
     * batch whose every card the host already pinged (a card in a channel run) is not posted again;
     * a loopback click link (no remote access) is left out: a phone can't open it.
     */
    async push(message, requestIds = []) {
      const config = (await readChannelsConfig(paths)).surfaces[surface];
      if (!config.enabled || !config.notify.all || ownerOf(paths, surface) === null) return false;
      const ids = requestIds.filter((id) => typeof id === "string" && id !== "");
      if (ids.length > 0 && (await host.claimPings(ids)).length === 0) return false;
      const kit = await loadChannelsKit();
      const click = phoneOrigin(message.click, { allowLoopback: paths.devChannelLoopbackLinks === true }) === null ? null : message.click;
      return (await host.postLine(kit.notificationLine({ ...message, click }))) !== null;
    },
    /** A card that stopped waiting (the notifier's `closed`): one line here, only if this surface pinged it and didn't answer it. */
    closed: (event) => host.cardClosed(event),
    /** Whether the notifier should run for this sink (and how private its words are). */
    pushSink() {
      try {
        const stored = readChannelsJson(paths, ["config.json"])?.surfaces?.[surface];
        return { on: stored?.enabled === true && stored?.notify?.all === true && ownerOf(paths, surface) !== null, privacy: stored?.notify?.privacy ?? "title-only" };
      } catch {
        return { on: false, privacy: "title-only" };
      }
    },
  };

  function revokeAtSlack() {
    return new Promise((resolve) => {
      const file = writeGatewayConfig();
      const worker = spawnGateway(file, logFile, ["--revoke"]);
      let out = "";
      worker.stdout?.on("data", (chunk) => {
        out += chunk;
      });
      const timer = setTimeout(() => worker.kill("SIGTERM"), 15_000);
      timer.unref?.();
      worker.on("exit", () => {
        clearTimeout(timer);
        try {
          resolve(JSON.parse(out.trim().split("\n").at(-1) ?? "{}").ok === true ? "ok" : "failed");
        } catch {
          resolve("failed");
        }
      });
      worker.on("error", () => resolve("failed"));
    });
  }
}

const PRIVACY_ORDER = ["title-only", "summary", "full"];

/**
 * Every surface's service (Slack and Telegram), for the supervisor: `{ surfaces, host, start,
 * stop, reload, push, closed, pushSink }`. `host.automaticRuns(botId)` is every surface's channel turns
 * (the 48/day); `push` posts a notification to each surface that has "Also send my notifications
 * here" on; `pushSink` is on while any is, at the most private of their privacy settings (the
 * notifier composes once). `options` as createChannelsService's; `makeService` for tests.
 */
export function createChannelsHub(options, { makeService = createChannelsService } = {}) {
  // Each host's cap line counts every surface's channel turns (the hub's, made below).
  let hub = null;
  const allChannelRuns = (botId) => hub.host.automaticRuns(botId);
  const surfaces = Object.fromEntries(SURFACES.map((surface) => [surface, makeService({ ...options, surface, hostOptions: { allChannelRuns, ...(options.hostOptions ?? {}) } })]));
  const all = () => Object.values(surfaces);
  hub = {
    surfaces,
    host: {
      automaticRuns: async (botId) => (await Promise.all(all().map((service) => service.host.automaticRuns(botId)))).flat(),
      // A deleted Bot: its channel chats and words go (shared files: each host clears what names it).
      botDeleted: async (botId) => {
        // Off every surface's router list too: a new Bot that takes the slug is reachable only once added (review M2, R2).
        try {
          const config = await readChannelsConfig(options.paths);
          let changed = false;
          for (const surface of SURFACES) {
            const own = config.surfaces[surface];
            if (!(own.reachable ?? []).includes(botId)) continue;
            const { [botId]: _gone, ...identities } = own.reachableIdentity ?? {};
            config.surfaces[surface] = { ...own, reachable: own.reachable.filter((id) => id !== botId), reachableIdentity: identities };
            changed = true;
          }
          if (changed) writeChannelsConfig(options.paths, config);
        } catch (error) {
          options.log?.(`channels: couldn't take ${botId} off the reachable lists: ${error?.message ?? error}`);
        }
        const removed = await Promise.all(all().map((service) => service.host.botDeleted(botId)));
        return { chats: removed.reduce((sum, entry) => sum + entry.chats, 0), messages: removed.reduce((sum, entry) => sum + entry.messages, 0) };
      },
    },
    start: () => all().forEach((service) => service.start()),
    stop: () => Promise.all(all().map((service) => service.stop())),
    reload: () => Promise.all(all().map((service) => service.reload())),
    async push(message, requestIds = []) {
      const posted = await Promise.all(all().map((service) => service.push(message, requestIds).catch(() => false)));
      return posted.some(Boolean);
    },
    /** A card that stopped waiting: each surface posts its one line where its own ping went. */
    async closed(event) {
      const posted = await Promise.all(all().map((service) => Promise.resolve(service.closed?.(event)).catch(() => false)));
      return posted.some(Boolean);
    },
    pushSink() {
      const on = all().map((service) => service.pushSink()).filter((sink) => sink.on);
      if (on.length === 0) return { on: false, privacy: "title-only" };
      return { on: true, privacy: PRIVACY_ORDER[Math.min(...on.map((sink) => Math.max(0, PRIVACY_ORDER.indexOf(sink.privacy))))] };
    },
  };
  return hub;
}

/** Spawns the gateway (`entry`: tests run a probe in its place) with GATEWAY_ENV only. */
export function defaultSpawn(configFile, logFile, args = [], { entry = GATEWAY } = {}) {
  const log = fs.openSync(logFile, "a", 0o600);
  fs.fchmodSync(log, 0o600);
  const revoke = args.includes("--revoke");
  const worker = spawn(process.execPath, [entry, ...args, configFile], { stdio: ["ignore", revoke ? "pipe" : log, log, "ipc"], env: gatewayEnv() });
  fs.closeSync(log);
  return worker;
}
