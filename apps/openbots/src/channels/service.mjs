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
// token (best effort), and the surface's state goes: secrets, principal, pairing, session, cursors,
// journal, outbox, the host's records, downloaded files (audit.jsonl stays: names and times only).
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { appendManagedLine } from "./audit.mjs";
import { channelsDirOf, defaultSurfaceConfig, hasTokens, readChannelsConfig, readChannelsJson, removeChannelsEntry, writeChannelsConfig } from "./config.mjs";
import { runtimeLockDir } from "./gatewayLock.mjs";
export { devChannelFaults, slackTestService } from "./devHooks.mjs";
import { createChannelsHost, phoneOrigin } from "./host.mjs";
import { loadChannelsKit } from "./kit.mjs";
import { readPairing } from "./pairing.mjs";
import { ownerOf } from "./principals.mjs";

const GATEWAY = path.join(path.dirname(fileURLToPath(import.meta.url)), "gateway.mjs");
/**
 * The only variables the gateway child gets (security review 1, R2): nothing of the launcher's own
 * environment (no provider keys, no proxy tokens, no AWS profile) and never NODE_TLS_REJECT_UNAUTHORIZED
 * or NODE_OPTIONS. The proxy variables are left out too: its requests never use a proxy (`agent: false`).
 */
export const GATEWAY_ENV = Object.freeze(["PATH", "HOME", "LANG", "TZ", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"]);
export const gatewayEnv = (env = process.env) => Object.fromEntries(GATEWAY_ENV.filter((name) => typeof env[name] === "string" && env[name] !== "").map((name) => [name, env[name]]));
const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 5 * 60_000;
const MAX_QUICK_EXITS = 5;
/** The gateway config's keys, all of them (test/channels-routes.test.mjs: no credential among them). */
export const GATEWAY_CONFIG_KEYS = Object.freeze(["channelsDir", "surface", "runtimeLockDir", "nonce", "takeover", "slackApi", "gapFillAfterMs", "postFloorMs", "dev", "faults"]);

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
  readModels,
  log = () => {},
  spawnGateway = defaultSpawn,
  hostOptions = {},
}) {
  const surface = "slack";
  let child = null;
  let wanted = false;
  let takeover = false;
  let stoodDown = null;
  let backoff = MIN_BACKOFF_MS;
  let quickExits = 0;
  let restartTimer = null;
  let state = { state: "off", detail: null, since: new Date().toISOString(), other: null };
  const setState = (next, detail = null, other = null) => {
    if (state.state !== next || state.detail !== detail) state = { state: next, detail, since: state.state === next ? state.since : new Date().toISOString(), other };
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
    readModels,
    allowLoopbackLinks: paths.devChannelLoopbackLinks === true,
    ...(timeZone ? { timeZone } : {}),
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
    slackApi: paths.slackTestService ?? null,
    gapFillAfterMs: 60_000,
    postFloorMs: 1_000,
    dev: paths.dev === true,
    faults: paths.devChannelFaults ?? [],
  });

  function writeGatewayConfig() {
    const file = path.join(runDir, "channels-gateway.json");
    fs.writeFileSync(file, `${JSON.stringify(gatewayConfig(), null, 2)}\n`, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    return file;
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
        void appendManagedLine(paths, { at: new Date().toISOString(), event: "stand-down", other: stoodDown.other });
        log(`channels: the gateway stood down (${stoodDown.other}): ${stoodDown.reason}`);
      }
    });
    worker.on("exit", (code, signal) => {
      if (child === worker) child = null;
      if (!wanted) return setState("off");
      if (stoodDown !== null) return setState("stood-down", stoodDown.reason, stoodDown.other);
      quickExits = Date.now() - startedAt < 60_000 ? quickExits + 1 : 0;
      if (quickExits >= MAX_QUICK_EXITS) {
        setState("unavailable", `the Slack connection keeps stopping (code ${code}, signal ${signal}); see ${logFile}`);
        backoff = MAX_BACKOFF_MS;
      } else setState("reconnecting", `the Slack connection stopped (code ${code}, signal ${signal}); restarting`);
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
     * pair, and `reload()` (the route's) starts the gateway on it.
     */
    async rotateTokens(save, { revokeOld = true } = {}) {
      const was = wanted;
      wanted = false;
      await stopGateway();
      let revoked = "skipped";
      if (revokeOld && hasTokens(paths, surface)) revoked = await revokeAtSlack();
      await save();
      stoodDown = null;
      wanted = was;
      void appendManagedLine(paths, { at: new Date().toISOString(), event: "tokens-rotated", revoked });
      return revoked;
    },
    async takeover() {
      stoodDown = null;
      takeover = true;
      await stopGateway();
      quickExits = 0;
      backoff = MIN_BACKOFF_MS;
      await reload();
      void appendManagedLine(paths, { at: new Date().toISOString(), event: "takeover" });
    },
    /** Disconnect: stop, revoke the bot token at Slack (best effort), wipe this surface's state. */
    async disconnect() {
      wanted = false;
      await stopGateway();
      let revoked = "skipped";
      if (hasTokens(paths, surface)) revoked = await revokeAtSlack();
      const wiped = [...(await host.wipe())];
      for (const segments of [["secrets", `${surface}.json`], ["principals.json"], ["pairing.json"], ["cursors.json"], ["seen.json"], ["sent.json"], ["status.json"], ["instance.lock"]]) {
        try {
          if (removeChannelsEntry(paths, segments)) wiped.push(segments.join("/"));
        } catch (error) {
          log(`channels: couldn't remove ${segments.join("/")}: ${error?.message ?? error}`);
        }
      }
      for (const dir of ["journal", "incoming"]) if (removeChannelsEntry(paths, [dir], { recursive: true })) wiped.push(`${dir}/`);
      // chats.json and words.json stay: the Slack chat outlives the connection (its "via Slack" words,
      // channel-class for good), and a reconnect with the same Bot keeps talking in it.
      const config = await readChannelsConfig(paths);
      config.surfaces[surface] = await defaultSurfaceConfig(config.surfaces[surface].profile);
      writeChannelsConfig(paths, config);
      stoodDown = null;
      setState("off");
      void appendManagedLine(paths, { at: new Date().toISOString(), event: "disconnect", revoked });
      const kit = await loadChannelsKit();
      return { revoked, wiped, steps: [...kit.SLACK_REVOKE_STEPS] };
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

/** Spawns the gateway (`entry`: tests run a probe in its place) with GATEWAY_ENV only. */
export function defaultSpawn(configFile, logFile, args = [], { entry = GATEWAY } = {}) {
  const log = fs.openSync(logFile, "a", 0o600);
  fs.fchmodSync(log, 0o600);
  const revoke = args.includes("--revoke");
  const worker = spawn(process.execPath, [entry, ...args, configFile], { stdio: ["ignore", revoke ? "pipe" : log, log, "ipc"], env: gatewayEnv() });
  fs.closeSync(log);
  return worker;
}
