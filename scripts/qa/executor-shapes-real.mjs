#!/usr/bin/env node
// The pinned Executor itself (the release in executor-pin.json, from the shared cache) against the
// answers OpenBots reads, on a throwaway data dir and a free loopback port. Its catalog feed is off,
// so nothing leaves this computer after the runtime is downloaded. For `npm run executor:bump`:
// the launcher's tests run against a stand-in, which can't notice that Executor changed a shape.
//
//   fresh    a new data dir: Executor starts with the keys.json the launcher would write
//   upgrade  --data <dir>: a COPY of a data dir an older Executor wrote opens, and its apps are
//            still listed (the dir given is never written)
//   shapes   GET /v1/apps is an array; GET /dashboard/api/catalog is { apps, feed } and reads as
//            no entries with the feed off; GET /dashboard/api/overview holds apps, links, accounts;
//            GET /v1/oauth-clients answers
//
//   node scripts/qa/executor-shapes-real.mjs [--data <dir>] [--port N] [--keep]   (--port: a fixed loopback port; default a free one)
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { repoRoot } from "../lib/common.mjs";
import { removeState } from "./removeState.mjs";

const { values } = parseArgs({ options: { data: { type: "string" }, port: { type: "string" }, keep: { type: "boolean", default: false } } });
const { readExecutorPin } = await import("../../apps/openbots/src/executorFetch.mjs");
// The launcher's own install: on a Linux older than the release needs, every program in it is
// pointed at OpenBots' compat glibc (executorCompat.mjs), as a managed Executor's would be.
const { managedRuntime } = await import("../../apps/openbots/src/executorCli.mjs");
const { catalogEntries } = await import("../../apps/openbots/src/control/executorApps.mjs");
const { overviewStatuses } = await import("../../apps/openbots/src/control/executorShape.mjs");

const say = (line) => console.log(`[executor-shapes] ${line}`);
const failures = [];
const check = (label, ok, detail = "") => {
  say(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures.push(label);
};

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-executor-shapes-")));
const dataDir = path.join(scratch, "data");
let child = null;
try {
  const pin = readExecutorPin(path.join(repoRoot, "executor-pin.json"));
  const runtime = await managedRuntime({ root: scratch }, { pin, log: say });
  if (runtime.compat) say(`compat: its programs run on ${runtime.compat}`);
  let apiKey;
  let before = null;
  if (values.data !== undefined) {
    fs.cpSync(path.resolve(values.data), dataDir, { recursive: true });
    apiKey = JSON.parse(fs.readFileSync(path.join(dataDir, "keys.json"), "utf8")).apiKey;
    before = fs.readdirSync(dataDir).sort();
    say(`upgrade: a copy of ${values.data} under Executor ${pin.version}`);
  } else {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    apiKey = crypto.randomBytes(32).toString("base64url");
    fs.writeFileSync(path.join(dataDir, "keys.json"), JSON.stringify({ apiKey, encryptionKey: crypto.randomBytes(32).toString("hex") }), { mode: 0o600 });
    say(`fresh: a new data dir under Executor ${pin.version}`);
  }
  const port = values.port !== undefined ? Number(values.port) : await freePort();
  const home = path.join(scratch, "home");
  fs.mkdirSync(home);
  const log = fs.openSync(path.join(scratch, "executor.log"), "a");
  child = spawn(runtime.binary, ["serve"], {
    stdio: ["ignore", log, log],
    env: {
      PATH: process.env.PATH ?? "",
      HOME: home,
      TMPDIR: scratch,
      DO_NOT_TRACK: "1",
      EXECUTOR_DISABLE_ANALYTICS: "1",
      EXECUTOR_NO_UPDATE_CHECK: "1",
      EXECUTOR_DATA_DIR: dataDir,
      EXECUTOR_PORT: String(port),
      EXECUTOR_KEY_STORAGE: "file",
      EXECUTOR_URL_ALLOW_LOOPBACK_HTTP: "false",
      EXECUTOR_CATALOG_URL: "off",
    },
  });
  let exited = null;
  child.once("exit", (code, signal) => (exited = signal ?? code));
  const get = async (route) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: response.status, json, text: text.slice(0, 300) };
  };

  // Up: its first start makes or migrates the vault, which takes a while.
  const deadline = Date.now() + 180_000;
  let apps = null;
  while (Date.now() < deadline && exited === null) {
    try {
      const answer = await get("/v1/apps?owner=local");
      if (answer.status === 200) {
        apps = answer;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const tail = () => fs.readFileSync(path.join(scratch, "executor.log"), "utf8").slice(-1500);
  check("Executor starts and answers its key holder", apps !== null, apps === null ? `${exited === null ? "no answer in 180 s" : `it exited (${exited})`}\n${tail()}` : `port ${port}`);
  if (apps !== null) {
    check("GET /v1/apps?owner=local is an array", Array.isArray(apps.json), Array.isArray(apps.json) ? `${apps.json.length} app(s): ${apps.json.map((app) => app?.slug).join(", ")}` : apps.text);
    if (Array.isArray(apps.json) && apps.json.length > 0) {
      const app = apps.json.find((entry) => entry?.slug !== "executor") ?? apps.json[0];
      check("an app carries id, slug, name and an active version", typeof app.id === "string" && typeof app.slug === "string" && typeof app.name === "string" && (app.activeVersion !== undefined || app.activeDeployment !== undefined), JSON.stringify(Object.keys(app)));
    }
    const refused = await fetch(`http://127.0.0.1:${port}/v1/apps?owner=local`, { headers: { authorization: "Bearer wrong" }, signal: AbortSignal.timeout(15_000) });
    check("another key is refused", refused.status === 401, `HTTP ${refused.status}`);

    const catalog = await get("/dashboard/api/catalog");
    const shaped = catalog.status === 200 && Array.isArray(catalog.json?.apps) && typeof catalog.json?.feed?.status === "string";
    check("GET /dashboard/api/catalog is { apps, feed }", shaped, shaped ? `feed.status ${catalog.json.feed.status}, ${catalog.json.apps.length} app(s)` : `HTTP ${catalog.status} ${catalog.text}`);
    let entries = null;
    try {
      entries = catalogEntries(catalog.json);
    } catch (error) {
      entries = error.message;
    }
    check("the launcher reads it as its entries (none: the feed is off)", Array.isArray(entries) && entries.length === 0, Array.isArray(entries) ? `${entries.length}` : String(entries));

    const overview = await get("/dashboard/api/overview");
    const parts = ["apps", "links", "accounts"].filter((name) => Array.isArray(overview.json?.[name]));
    check("GET /dashboard/api/overview holds apps, links and accounts", overview.status === 200 && parts.length === 3, overview.status === 200 ? `arrays: ${parts.join(", ")}; keys: ${Object.keys(overview.json ?? {}).join(", ")}` : `HTTP ${overview.status} ${overview.text}`);
    const statuses = overview.status === 200 ? overviewStatuses(overview.json) : new Map();
    if (Array.isArray(apps.json)) {
      const expected = apps.json.filter((app) => app?.slug !== "executor").map((app) => app.id);
      check("the overview names every app /v1/apps lists", expected.every((id) => statuses.has(id)), `${statuses.size} of ${expected.length}`);
    }

    const clients = await get("/v1/oauth-clients?owner=local");
    check("GET /v1/oauth-clients?owner=local answers", clients.status === 200, `HTTP ${clients.status}${clients.status === 200 ? `, ${Array.isArray(clients.json) ? `${clients.json.length} client(s)` : Object.keys(clients.json ?? {}).join(", ")}` : ` ${clients.text}`}`);
    if (before !== null) check("the data dir keeps what the older Executor wrote", before.every((name) => fs.existsSync(path.join(dataDir, name))), fs.readdirSync(dataDir).sort().join(", "));
  }
} finally {
  if (child !== null && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 10_000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
if (failures.length > 0) {
  say(`${failures.length} check(s) failed`);
  process.exit(1);
}
say("all checks passed");
