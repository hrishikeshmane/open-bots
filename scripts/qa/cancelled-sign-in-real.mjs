#!/usr/bin/env node
// A cancelled sign-in against the pinned Executor itself (the release in executor-pin.json, from the shared
// cache) and the launcher's own API, with a stand-in for the service on loopback: an MCP server that wants OAuth,
// its sign-in page and its token address. No account, no model turn. The launcher's tests hold the same rules
// against a stand-in for Executor, which can't tell what Executor does with a late Allow.
//
//   allow     the control: a sign-in that is allowed connects one account
//   late      Cancel, then Allow in the window left open: nothing is saved, and it is said to be cancelled
//   exchange  Cancel while the service still answers for the token: nothing is saved
//   finished  Cancel just after the sign-in finished: the account it made is removed again
//   again     Cancel, a new sign-in, then Allow in the OLD window: nothing is saved, the new one still connects
//   account   signing an account in again, finished, then Cancel: the account stays, and is said to be connected
//
//   node scripts/qa/cancelled-sign-in-real.mjs [--only late,finished] [--data DIR] [--keep]
//
// Executor's first start and first MCP app fetch public packages from npm. `--prepare DIR` does only that, with no
// sign-in, and leaves the vault with the app in DIR; `--data DIR` works on a copy of it (the stand-in on the port the
// app names) and fetches nothing, so the whole run can be sealed off (Linux; the runtime must be in the cache):
//   unshare -Urn bash -c 'ip link set lo up && node scripts/qa/cancelled-sign-in-real.mjs --data DIR'
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { repoRoot } from "../lib/common.mjs";
import { removeState } from "./removeState.mjs";

const { values } = parseArgs({ options: { only: { type: "string" }, prepare: { type: "string" }, data: { type: "string" }, keep: { type: "boolean", default: false } } });
const only = values.only === undefined ? null : new Set(values.only.split(","));
const { readExecutorPin } = await import("../../apps/openbots/src/executorFetch.mjs");
const { managedRuntime } = await import("../../apps/openbots/src/executorCli.mjs");
const { controlPaths } = await import("../../apps/openbots/src/control/config.mjs");
const { writeExecutorConfig } = await import("../../apps/openbots/src/control/executor.mjs");
const { startControlServer } = await import("../../apps/openbots/src/control/server.mjs");
const { addAllowedOrigins, ensureControlToken } = await import("../../apps/openbots/src/control/token.mjs");
const { resolveLayout } = await import("../../apps/openbots/src/paths.mjs");

const say = (line) => console.log(`[cancelled-sign-in] ${line}`);
const failures = [];
const check = (label, ok, detail) => {
  say(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 700)}`}`);
  if (!ok) failures.push(label);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

// ---- the service: an MCP server behind OAuth (RFC 9728, 8414, 7591), its page allowed by the script
const service = { tokens: new Set(), codes: new Map(), exchanges: 0, hold: null, revoked: 0 };
const readBody = (req) =>
  new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => resolve(body));
  });
const standIn = http.createServer(async (req, res) => {
  const base = `http://127.0.0.1:${standIn.address().port}`;
  const url = new URL(req.url, base);
  const send = (status, value, headers = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
  const body = await readBody(req);
  if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return send(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["read"] });
  if (url.pathname.startsWith("/.well-known/oauth-authorization-server")) {
    return send(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, revocation_endpoint: `${base}/revoke`, response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["read"] });
  }
  if (url.pathname === "/register") return send(201, { ...JSON.parse(body), client_id: `client_${crypto.randomBytes(6).toString("hex")}`, token_endpoint_auth_method: "none" });
  if (url.pathname === "/token") {
    service.exchanges += 1;
    if (service.hold !== null) await service.hold;
    const form = new URLSearchParams(body);
    if (form.get("grant_type") === "authorization_code" && !service.codes.delete(form.get("code"))) return send(400, { error: "invalid_grant" });
    const token = `at_${crypto.randomBytes(12).toString("hex")}`;
    service.tokens.add(token);
    return send(200, { access_token: token, token_type: "Bearer", expires_in: 3600, refresh_token: `rt_${crypto.randomBytes(12).toString("hex")}`, scope: "read" }, { "cache-control": "no-store" });
  }
  if (url.pathname === "/revoke") {
    service.revoked += 1;
    return send(200, {});
  }
  if (url.pathname === "/mcp") {
    if (!service.tokens.has((req.headers.authorization ?? "").replace(/^Bearer /, ""))) return send(401, {}, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
    if (req.method !== "POST") return res.writeHead(405).end();
    const message = JSON.parse(body);
    if (message.id === undefined) return res.writeHead(202).end();
    const reply = (result) => send(200, { jsonrpc: "2.0", id: message.id, result });
    if (message.method === "initialize") return reply({ protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "tasks", version: "1.0.0" } });
    if (message.method === "tools/list") return reply({ tools: [{ name: "list_tasks", description: "List open tasks.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }] });
    return reply({});
  }
  return send(404, {});
});
/** Allow on the service's page: where the browser lands. */
function allow(authorizationUrl) {
  const asked = new URL(authorizationUrl);
  const back = new URL(asked.searchParams.get("redirect_uri"));
  const code = crypto.randomBytes(12).toString("hex");
  service.codes.set(code, true);
  back.searchParams.set("code", code);
  back.searchParams.set("state", asked.searchParams.get("state"));
  return back.href;
}

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-cancelled-")));
const ready = values.data === undefined ? null : JSON.parse(fs.readFileSync(path.join(path.resolve(values.data), "stand-in.json"), "utf8"));
let standInPort = null;
let child = null;
let server = null;
try {
  await new Promise((resolve) => standIn.listen(ready?.port ?? 0, "127.0.0.1", resolve));
  const standInOrigin = `http://127.0.0.1:${standIn.address().port}`;
  const web = `http://127.0.0.1:${await freePort()}`;
  // ---- Executor, started as the launcher starts a managed one
  const pin = readExecutorPin(path.join(repoRoot, "executor-pin.json"));
  const runtime = await managedRuntime({ root: scratch }, { pin, log: say });
  const dataDir = path.join(scratch, "data");
  const home = path.join(scratch, "home");
  fs.mkdirSync(home, { mode: 0o700 });
  if (values.data === undefined) {
    fs.mkdirSync(dataDir, { mode: 0o700 });
    fs.writeFileSync(path.join(dataDir, "keys.json"), JSON.stringify({ apiKey: crypto.randomBytes(32).toString("base64url"), encryptionKey: crypto.randomBytes(32).toString("hex") }), { mode: 0o600 });
  } else fs.cpSync(path.join(path.resolve(values.data), "data"), dataDir, { recursive: true });
  const { apiKey } = JSON.parse(fs.readFileSync(path.join(dataDir, "keys.json"), "utf8"));
  const keyFile = path.join(scratch, "executor.key");
  fs.writeFileSync(keyFile, apiKey, { mode: 0o600 });
  const port = await freePort();
  const log = fs.openSync(path.join(scratch, "executor.log"), "a");
  child = spawn(runtime.binary, ["serve"], {
    stdio: ["ignore", log, log],
    env: { PATH: process.env.PATH ?? "", HOME: home, TMPDIR: scratch, DO_NOT_TRACK: "1", EXECUTOR_DISABLE_ANALYTICS: "1", EXECUTOR_NO_UPDATE_CHECK: "1", EXECUTOR_DATA_DIR: dataDir, EXECUTOR_PORT: String(port), EXECUTOR_KEY_STORAGE: "file", EXECUTOR_URL_ALLOW_LOOPBACK_HTTP: "false", EXECUTOR_URL_ALLOW_HTTP_ORIGINS: JSON.stringify([web, standInOrigin]), EXECUTOR_CATALOG_URL: "off" },
  });
  const vault = async (route) => (await fetch(`http://127.0.0.1:${port}${route}`, { headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" }, signal: AbortSignal.timeout(15_000) })).json();
  let up = false;
  for (const until = Date.now() + 120_000; !up && Date.now() < until && child.exitCode === null; ) up = await vault("/v1/apps?owner=local").then(Array.isArray, () => sleep(300));
  if (up !== true) throw new Error(`Executor didn't start:\n${fs.readFileSync(path.join(scratch, "executor.log"), "utf8").slice(-1500)}`);
  say(`Executor ${pin.version} on ${port}, the service on ${standInOrigin}`);

  // ---- the launcher's API over it
  const state = path.join(scratch, "state");
  fs.mkdirSync(state);
  const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: scratch });
  writeExecutorConfig(paths, { version: 1, mode: "external", url: `http://127.0.0.1:${port}`, keyFile, dataDir }, { dev: true });
  const token = ensureControlToken(paths.controlDir);
  addAllowedOrigins(paths.controlDir, [web]);
  server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
  const call = async (method, route, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, { method, headers: { authorization: `Bearer ${token}`, origin: web, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, json: await response.json() };
  };
  if (ready === null) {
    const added = await call("POST", "/v1/executor/apps/custom", { kind: "mcp", name: "Tasks", url: `${standInOrigin}/mcp` });
    if (added.status !== 200) throw new Error(`the app wasn't added: ${JSON.stringify(added.json)}`);
  }
  if (values.prepare !== undefined) {
    standInPort = standIn.address().port;
    check("prepare: the packages are fetched, and nobody is signed in", (await vault("/v1/accounts?owner=local")).length === 0);
  } else {
    const app = (await call("GET", "/v1/executor/catalog?fresh=1")).json.apps.find((candidate) => candidate.name === "Tasks");
    const requirement = app.requirements[0].name;
    const start = async (more = {}) => {
      const started = await call("POST", "/v1/executor/sign-in", { app: app.id, requirement, ...more });
      if (started.json.kind !== "redirect") throw new Error(`the sign-in didn't start: ${JSON.stringify(started.json)}`);
      return started.json;
    };
    const cancel = (connection) => call("POST", `/v1/executor/connections/${connection}/cancel`, {});
    const complete = (callbackUrl) => call("POST", "/v1/executor/sign-in/complete", { callbackUrl });
    /** What the vault holds, and what the app is linked to: neither may keep a cancelled account. */
    const accounts = async () => (await vault("/v1/accounts?owner=local")).map((account) => account.id);
    const linked = async () => (await call("GET", "/v1/executor/catalog?fresh=1")).json.apps.find((candidate) => candidate.id === app.id).accounts.map((account) => account.id);
    const holds = async () => ({ saved: await accounts(), linked: await linked() });
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const phase = async (name, run) => {
      if (only === null || only.has(name)) await run();
    };

    const first = await start();
    const done = await complete(allow(first.authorizationUrl));
    const kept = await holds();
    check("allow: the account is connected", done.status === 200 && kept.saved.length === 1 && same(kept.saved, kept.linked), { done, kept });

    await phase("late", async () => {
      const started = await start();
      const cancelled = await cancel(started.connection);
      const late = await complete(allow(started.authorizationUrl));
      check("late: Cancel says cancelled", cancelled.status === 200 && cancelled.json.state === "cancelled", cancelled);
      check("late: Allow after it saves nothing", same(await holds(), kept), await holds());
      check("late: the return page hears it was cancelled", late.status === 409 && late.json.code === "cancelled", late);
    });
    await phase("exchange", async () => {
      const started = await start();
      let release;
      service.hold = new Promise((resolve) => (release = resolve));
      const before = service.exchanges;
      const finishing = complete(allow(started.authorizationUrl));
      while (service.exchanges === before) await sleep(20);
      const cancelled = await cancel(started.connection);
      release();
      service.hold = null;
      const late = await finishing;
      check("exchange: Cancel says cancelled", cancelled.json.state === "cancelled", cancelled);
      check("exchange: nothing is saved", same(await holds(), kept), await holds());
      check("exchange: the return page hears it was cancelled", late.status === 409 && late.json.code === "cancelled", late);
    });
    await phase("finished", async () => {
      const started = await start();
      const finished = await complete(allow(started.authorizationUrl));
      const cancelled = await cancel(started.connection);
      const now = await holds();
      check("finished: the account it made is removed again, or said to be connected", (same(now, kept) && cancelled.json.state === "cancelled") || (cancelled.json.state === "completed" && now.linked.includes(cancelled.json.account?.id)), { finished: finished.json, cancelled, now, kept });
      check("finished: it is removed", same(now, kept), { now, kept });
    });
    await phase("again", async () => {
      const old = await start();
      await cancel(old.connection);
      const next = await start();
      const late = await complete(allow(old.authorizationUrl));
      check("again: Allow in the old window saves nothing", same(await holds(), kept), await holds());
      check("again: it is told as the old sign-in's", late.json.detail?.connection === old.connection && late.json.code === "cancelled", late);
      const finished = await complete(allow(next.authorizationUrl));
      const now = await holds();
      check("again: the new sign-in still connects", finished.status === 200 && now.linked.length === kept.linked.length + 1, { finished, now });
      await call("POST", "/v1/executor/disconnect", { app: app.id, requirement, account: finished.json.account?.id, scope: app.requirements[0].scope });
    });
    await phase("account", async () => {
      const started = await start({ account: kept.saved[0] });
      await complete(allow(started.authorizationUrl));
      const cancelled = await cancel(started.connection);
      check("account: signed in again, then Cancel: the account stays", same(await holds(), kept), await holds());
      check("account: and is said to be connected", cancelled.json.state === "completed" && cancelled.json.account?.id === kept.saved[0], cancelled);
    });
  }
} catch (error) {
  failures.push("the run");
  say(`FAIL ${error?.stack ?? error}`);
} finally {
  if (server !== null) await new Promise((resolve) => server.close(resolve));
  standIn.closeAllConnections();
  await new Promise((resolve) => standIn.close(resolve));
  if (child !== null && child.exitCode === null && child.signalCode === null) {
    const gone = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    await gone;
    clearTimeout(timer);
  }
  if (values.prepare !== undefined && failures.length === 0) {
    fs.cpSync(path.join(scratch, "data"), path.join(path.resolve(values.prepare), "data"), { recursive: true });
    fs.writeFileSync(path.join(path.resolve(values.prepare), "stand-in.json"), JSON.stringify({ port: standInPort }));
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
say(failures.length === 0 ? "all checks passed" : `${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
