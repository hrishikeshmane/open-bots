#!/usr/bin/env node
// Dev only: runs THIS checkout's launcher control API in the foreground on its own port
// (default 4789) against the dev state root (~/opne-bots-dev, $OPEN_BOTS_DEV_DIR), so a
// worktree that changes the control API can test it without restarting the shared server
// (:4773 and its control API :4779 stay as they are). It reuses the shared token (minted by
// `npm run t3 -- start`) and skips the startup ensureBotsSettings: the shared server owns the
// bots settings. Both APIs then write the same state root; keep the sidecar's use to QA.
//
//   node scripts/qa/control-sidecar.mjs [--port 4789] [--web-port 5175]
//   OPEN_BOTS_CONTROL_PORT=4789 npm run openbots -- pair --web-port 5175 --no-origins   # a link for this API
//
// --web-port N allows that bot-web's loopback origins (127.0.0.1:N, localhost:N) for CORS, in memory:
// the shared <state>/control/origins.json is never written (hence `pair --no-origins`).
// --limits-worker runs this checkout's automatic-work limits worker too (src/limits), against the
// shared T3 with the cached `openbots token` session, but only for the Bots named in
// --limits-only a,b (required: other builders' Bots on the shared server are never paused), and
// only when no other worker holds the state's lock. --limits-interval MS (default 30000).
// --rules-answerer runs this checkout's saved-rules and permission-level answerer (rulesAnswerer.mjs)
// against the shared T3 with the same cached session, only for the Bots in --rules-only a,b (required:
// other builders' cards are never answered); its rules API then reads cards too.
// Ctrl-C (SIGINT) or SIGTERM closes it.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { assertManagedRoots, controlPaths, controlUrl, webOrigins } from "../../apps/openbots/src/control/config.mjs";
import { readEndpoints } from "../../apps/openbots/src/control/endpoints.mjs";
import { serverAnswer } from "../../apps/openbots/src/control/browserProof.mjs";
import { startControlServer } from "../../apps/openbots/src/control/server.mjs";
import { readControlToken } from "../../apps/openbots/src/control/token.mjs";
import { createLimitsService } from "../../apps/openbots/src/limits/service.mjs";
import { createClaims } from "../../apps/openbots/src/control/ruleClaims.mjs";
import { createRulesAnswerer } from "../../apps/openbots/src/control/rulesAnswerer.mjs";
import { guardedWatch, t3Connector } from "../../apps/openbots/src/limits/t3.mjs";
import { processGroup } from "../../apps/openbots/src/listener.mjs";
import { checkedConnection, createServerGuard } from "../../apps/openbots/src/serverGuard.mjs";
import { APP_DIR, assertIsolated, resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { t3Version } from "../../apps/openbots/src/runtime.mjs";

/** The user's live T3 servers (3773, 3774) and the shared isolated server and its control API. */
const REFUSED_PORTS = new Set([3773, 3774, 4773, 4779]);
const DEFAULT_PORT = 4789;

function die(message) {
  process.stderr.write(`[control-sidecar] error: ${message}\n`);
  process.exit(1);
}

function port(value, flag) {
  const number = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isInteger(number) || number <= 0 || number > 65535) die(`${flag} must be a port number, got ${value}`);
  if (REFUSED_PORTS.has(number)) die(`${flag} ${number} is refused (3773/3774 are the user's T3, 4773/4779 the shared server and its control API)`);
  return number;
}

let values;
try {
  ({ values } = parseArgs({
    options: {
      port: { type: "string" },
      "web-port": { type: "string" },
      "limits-worker": { type: "boolean", default: false },
      "limits-only": { type: "string" },
      "limits-interval": { type: "string" },
      "rules-answerer": { type: "boolean", default: false },
      "rules-only": { type: "string" },
    },
  }));
} catch (error) {
  die(error.message);
}
if (values["limits-worker"] && !values["limits-only"]) die("--limits-worker needs --limits-only <botId,…>: the shared server's other Bots are not yours to pause");
if (values["rules-answerer"] && !values["rules-only"]) die("--rules-answerer needs --rules-only <botId,…>: the shared server's other Bots' cards are not yours to answer");
const controlPort = port(values.port ?? DEFAULT_PORT, "--port");
const webPort = values["web-port"] === undefined ? null : port(values["web-port"], "--web-port");

const layout = resolveLayout({ dev: true });
try {
  assertIsolated(layout, [controlPort, ...(webPort === null ? [] : [webPort])]);
} catch (error) {
  die(error.message);
}
const paths = controlPaths(layout);
try {
  assertManagedRoots(paths);
} catch (error) {
  die(error.message);
}
// Never mint a token here: the shared server's token is the one bot-web pairs with.
const token = fs.existsSync(paths.controlDir) ? readControlToken(paths.controlDir) : null;
if (!token) die(`no control token in ${paths.controlDir}; run \`npm run t3 -- start\` once first`);
// Its bot-web is allowed in memory only: the shared origins.json belongs to the shared launcher.

let version = null;
try {
  version = t3Version();
} catch {
  // the launcher's node_modules may be missing in a bare checkout; health then says null
}
const launcherVersion = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8")).version;

/** The cached scripts session (`openbots token`, 15 min, reused across runs), re-read before it ends. */
function scriptSession() {
  let cached = null;
  return {
    token() {
      if (cached === null || Date.parse(cached.expiresAt ?? "") - Date.now() < 3 * 60_000) {
        const run = spawnSync(process.execPath, [path.join(APP_DIR, "bin", "openbots.mjs"), "token", "--json"], { encoding: "utf8", env: { ...process.env, OPEN_BOTS_DEV: "1" } });
        if (run.status !== 0) throw new Error(`openbots token failed: ${run.stderr.trim().split("\n").at(-1)}`);
        cached = JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
      }
      return cached.token;
    },
    invalidate() {
      cached = null;
    },
    /** Checked as the launcher's own are: only the shared dev stack's server gets the bearer. */
    connection: () => checkedConnection(createServerGuard({ port: Number(new URL(readEndpoints(paths).t3).port), pids: sharedServerPids })),
  };
}

/** The shared dev stack's processes: its supervisor's group, the server among them. */
function sharedServerPids() {
  try {
    return processGroup(JSON.parse(fs.readFileSync(path.join(layout.runDir, "state.json"), "utf8")).supervisorPid);
  } catch {
    return [];
  }
}

/** What a page asks about before it sends the server anything (browserProof.mjs): the shared dev server's port. */
function sharedServerPort() {
  const url = readEndpoints(paths).t3;
  if (!url) return null;
  const guard = createServerGuard({ port: Number(new URL(url).port), pids: sharedServerPids });
  return { port: guard.port, look: () => serverAnswer(guard), run: () => sharedServerPids().join(" ") || null };
}

const log = (message) => process.stdout.write(`[control-sidecar] ${message}\n`);
let limits = null;
if (values["limits-worker"]) {
  const t3Url = readEndpoints(paths).t3;
  if (!t3Url) die("no T3 endpoint recorded; run `npm run t3 -- start` once first");
  const only = new Set(values["limits-only"].split(",").map((id) => id.trim()).filter(Boolean));
  const interval = values["limits-interval"] === undefined ? undefined : Number(values["limits-interval"]);
  limits = createLimitsService({ paths, connect: t3Connector({ url: t3Url, session: scriptSession() }), only, log, ...(interval ? { intervalMs: interval } : {}) });
}

let rulesAnswerer = null;
let ruleClaims = null;
if (values["rules-answerer"]) {
  const t3Url = readEndpoints(paths).t3;
  if (!t3Url) die("no T3 endpoint recorded; run `npm run t3 -- start` once first");
  const only = new Set(values["rules-only"].split(",").map((id) => id.trim()).filter(Boolean));
  ruleClaims = createClaims();
  const session = scriptSession();
  rulesAnswerer = createRulesAnswerer({ paths, t3Url, session, watch: guardedWatch(session), claims: ruleClaims, log, only });
}

let server;
try {
  server = await startControlServer({
    port: controlPort,
    paths,
    launcherVersion,
    t3Version: version,
    dev: true,
    ensureOnStart: false,
    serverPort: sharedServerPort(),
    extraOrigins: webPort === null ? [] : webOrigins(webPort),
    ...(limits ? { limits } : {}),
    ...(rulesAnswerer ? { rulesAnswerer, ruleClaims } : {}),
    // Push notifications: the sidecar saves the config and sends test pushes; it runs no notifier.
    defaultClickOrigin: webPort === null ? null : webOrigins(webPort)[0],
    onError: (error) => process.stderr.write(`[control-sidecar] ${error?.stack ?? error}\n`),
  });
} catch (error) {
  die(error.code === "EADDRINUSE" ? `port ${controlPort} is in use; pick another with --port` : error.message);
}
if (limits) {
  try {
    limits.start();
    log(`limits worker on for ${values["limits-only"]}`);
  } catch (error) {
    log(`limits worker not started: ${error.message}`);
  }
}

if (rulesAnswerer) {
  rulesAnswerer.start();
  log(`rules answerer on for ${values["rules-only"]}`);
}

process.stdout.write(
  `control API (sidecar) on ${controlUrl(controlPort)}; pair with: OPEN_BOTS_CONTROL_PORT=${controlPort} npm run t3 -- pair --web-port ${webPort ?? "W"} --no-origins\n`,
);

function shutdown(signal) {
  process.stdout.write(`[control-sidecar] ${signal}: closing\n`);
  limits?.stop();
  rulesAnswerer?.stop();
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 2000).unref();
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
