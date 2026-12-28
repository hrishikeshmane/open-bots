// Helpers for `npm run verify:codex-bots-offline` (scripts/verify-codex-bots-offline.mjs): find
// the native Codex, stand in for the model (a loopback Responses API that streams scripted tool
// calls), for T3's own MCP server, and drive `codex app-server` the way T3's CodexAdapterV2 does.
// Nothing here calls a model; the verify runs every Codex process in a network namespace that
// has only loopback.
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createServer } from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";

import { CODEX_BOTS_MIN_VERSION, codexOlderThan } from "../../apps/openbots/src/control/codexFloor.mjs";
import { codexNativeNote, codexNativeResolution } from "../../apps/openbots/src/control/codexVerify.mjs";
import { canonicalPath, envPairs, isShebangScript, wrappedNativeBinary } from "../../apps/openbots/src/paths.mjs";
import { hostSetting } from "./hostSettings.mjs";
import { realHome, realPath } from "./ownHome.mjs";

/**
 * Where verify:codex-bots-offline puts its scratch host: `scratch` as named (--scratch), else
 * `<dev root>/scratch` (OPEN_BOTS_DEV_DIR, or ~/opne-bots-dev). Not under the temporary dir: Codex
 * refuses to create its helper aliases in a CODEX_HOME there. Never, by default, inside a person's
 * install (~/.openbots, or OPEN_BOTS_HOME): a check suite writes nothing in a real install unless
 * --scratch names it. `resolveLayout` is paths.mjs's. Returns `{ base }` or `{ refusal }`.
 */
export function codexScratchBase({ scratch = null, env = process.env, resolveLayout }) {
  if (typeof scratch === "string" && scratch !== "") return { base: path.resolve(scratch) };
  const home = realHome(env);
  const install = canonicalPath(resolveLayout({ dev: false, env, home }).root);
  const base = path.join(resolveLayout({ dev: true, env, home }).root, "scratch");
  const real = canonicalPath(base);
  if (real === install || real.startsWith(`${install}${path.sep}`)) {
    return { refusal: `the dev root's scratch (${base}) is inside the OpenBots install at ${install}: a check suite never writes there by itself. Set OPEN_BOTS_DEV_DIR to a folder outside it, or name one with --scratch <dir>` };
  }
  return { base };
}

/**
 * Where a passing verify:codex-bots-offline writes its stamp (control/codex-verified.json, what the
 * launcher and codex-bots-stub-e2e read): the dev root's control dir, and an install's only when
 * the person names it, with --stamp-root <its state folder> or OPEN_BOTS_HOME set. A check suite
 * writes nothing in a real install (~/.openbots) by itself, as codexScratchBase keeps its scratch
 * host out of one. A dev root inside the install is skipped the same way. Only folders that exist
 * (a stack made them) are stamped. `resolveLayout` is paths.mjs's, `controlPaths` config.mjs's.
 * Returns `{ dirs, skipped }`: `skipped` says which existing install was left alone, and why.
 */
export function codexStampDirs({ stampRoot = null, env = process.env, home = realHome(env), resolveLayout, controlPaths, exists = fs.existsSync }) {
  const named = typeof stampRoot === "string" && stampRoot !== "";
  const installEnv = named ? { ...env, OPEN_BOTS_HOME: path.resolve(stampRoot) } : env;
  const installLayout = resolveLayout({ dev: false, env: installEnv, home });
  const install = canonicalPath(installLayout.root);
  const devLayout = resolveLayout({ dev: true, env, home });
  const devReal = canonicalPath(devLayout.root);
  const devInside = devReal === install || devReal.startsWith(`${install}${path.sep}`);
  const dirs = [];
  const skipped = [];
  const devControl = controlPaths(devLayout, { home, env }).controlDir;
  if (!devInside && exists(devControl)) dirs.push(devControl);
  else if (devInside && exists(devControl) && !named) skipped.push({ dir: devControl, why: "the dev root is inside the OpenBots install, and an install is stamped only when you name it: --stamp-root <its state folder>" });
  const installControl = controlPaths(installLayout, { home, env: installEnv }).controlDir;
  const asked = named || (typeof env.OPEN_BOTS_HOME === "string" && env.OPEN_BOTS_HOME !== "");
  if (exists(installControl) && !dirs.includes(installControl)) {
    if (asked) dirs.push(installControl);
    else skipped.push({ dir: installControl, why: "an install is stamped only when you name it: --stamp-root <its state folder>" });
  }
  return { dirs, skipped };
}

/** `codex-cli 0.162.1` → "0.162.1" (a wrapper may print something else, e.g. "0.162.1.656 (stable)"). */
export function codexVersion(bin) {
  const result = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 20_000, env: { PATH: "/usr/bin:/bin", HOME: os.tmpdir(), CODEX_HOME: os.tmpdir() } });
  const match = /^codex-cli (\S+)/m.exec(result.stdout ?? "");
  return match ? match[1] : null;
}

/**
 * The native Codex binary: `--codex <path>`, else `$OPEN_BOTS_CODEX_NATIVE` (or host.env's: hostSettings.mjs; the binary a wrapper
 * around `codex` runs, what the launcher pins: codexVerify.mjs), a hint: stale (a version manager's update
 * removed it), the newest sibling version, else what the wrapper is seen to run, as the launcher
 * resolves it (codexVerify.mjs codexNativeResolution, said on stderr); unnamed, each `codex` on PATH in
 * order (what it is seen to run when it is a wrapper: paths.mjs wrappedNativeBinary; else itself), the first
 * that reports itself as `codex-cli` and is new enough for Codex Bots. An older one is taken only
 * when there is no other, so an old install first on PATH never hides a current one (which one
 * was passed over is said). `--codex` and the setting are the caller's choice, whatever their age. `{ bin, version, wrapper }`: `wrapper` is the `codex` on
 * PATH when it is not that binary (a wrapper in front of it), else null. `version`: a test's stand-in.
 */
export function findNativeCodex({ explicit, env = process.env, pathValue = realPath(env), version: versionOf = codexVersion, say = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const candidates = [];
  if (explicit) candidates.push(path.resolve(explicit));
  const named = hostSetting("OPEN_BOTS_CODEX_NATIVE", env);
  const onPath = pathValue.split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, "codex"));
  // The first executable file, as the launcher's findOnPath takes it (review L4).
  const executable = (file) => {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  };
  const first = onPath.find(executable);
  if (typeof named === "string" && named.trim() !== "") {
    const resolution = codexNativeResolution({ OPEN_BOTS_CODEX_NATIVE: named }, { pathFile: first ?? null });
    const note = codexNativeNote(resolution);
    if (note !== null && !explicit) say(`[openbots] ${note}`);
    if (resolution.path !== null) candidates.push(resolution.path);
  }
  const chosen = candidates.length;
  // PATH is looked at only when the named one can't be taken: one there may be kept in the person's own .codex, and nothing in it is opened without need.
  function* inOrder() {
    yield* candidates;
    for (const file of onPath.filter(executable)) {
      const seen = wrappedNativeBinary(file, "codex");
      if (seen !== null) yield seen;
      yield file;
    }
  }
  let older = null;
  let index = -1;
  for (const bin of inOrder()) {
    index += 1;
    // A `#!` script is a wrapper, never the binary to stamp (the launcher reads it as one with no native binary).
    if (!executable(bin) || isShebangScript(bin)) continue;
    const version = versionOf(bin);
    if (version === null) continue;
    const real = fs.realpathSync(bin);
    const found = { bin: real, version, wrapper: first !== undefined && fs.realpathSync(first) !== real ? first : null };
    if (index >= chosen && codexOlderThan(version)) {
      older ??= found;
      continue;
    }
    if (older !== null) say(`[openbots] Codex: using ${version} (${real}); ${older.version} comes first on PATH but is older than Codex Bots need (${CODEX_BOTS_MIN_VERSION})`);
    return found;
  }
  return older;
}

/**
 * What a wrapper needs to run at all under a HOME of its own, as a Bot's gets it: this host's
 * pointers into the person's home (`$OPEN_BOTS_HOME_POINTERS`, existing targets; the person's also
 * when the run has a home of its own) and its switches (`$OPEN_BOTS_PROVIDER_ENV`).
 */
export function wrapperHostEnv({ env = process.env, home = realHome(env), setting = (name) => hostSetting(name, env) } = {}) {
  const pairs = (name) => envPairs(name, { [name]: setting(name) ?? "" });
  return Object.fromEntries([
    ...pairs("OPEN_BOTS_HOME_POINTERS")
      .map(([name, target]) => [name, path.resolve(home, target)])
      .filter(([, target]) => fs.existsSync(target)),
    ...pairs("OPEN_BOTS_PROVIDER_ENV"),
  ]);
}

/**
 * The Codex the pinned server installs by itself, and the oldest Codex Bots run on: the launcher's
 * one copy (apps/openbots/src/control/codexFloor.mjs; scripts/test/codexServerVersion.test.mjs keeps
 * it in step with vendor/t3code/apps/server/src/provider/CodexInstallation.ts).
 */
export const SERVER_CODEX_VERSION = CODEX_BOTS_MIN_VERSION;
export { codexOlderThan };

/**
 * Why a failed run through real Codex is this host's and not OpenBots' (an e2e script then exits
 * 2): the Codex it found is older than the one the pinned server installs, and that Codex refused
 * the config.toml OpenBots writes for codex-bots ("unknown configuration field" in the stack's
 * server log, `<stateDir>/logs/server.log`, where a session's start says it, or in `seen`: what the
 * server said elsewhere, as codex-bots' provider message when its probe failed). Null otherwise: a
 * current Codex refusing it is a failure, never a skip.
 */
export function oldCodexGap(native, stateDir, ...seen) {
  if (native === null || native === undefined || !codexOlderThan(native.version)) return null;
  let log = "";
  try {
    log = fs.readFileSync(path.join(stateDir, "logs", "server.log"), "utf8");
  } catch {
    // no log: only what the caller saw
  }
  const field = /unknown configuration field `([^`]+)`/u.exec([log, ...seen.filter((text) => typeof text === "string")].join("\n"))?.[1];
  if (field === undefined) return null;
  return `this host's Codex ${native.version} (${native.bin}) is older than the server's own ${SERVER_CODEX_VERSION} and refuses codex-bots' config.toml (unknown field \`${field}\`): run with a current Codex (OPEN_BOTS_CODEX_NATIVE=<path>)`;
}

/** A free TCP port on 127.0.0.1 (in the caller's network namespace). */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const message = (text) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
/** An `exec_command` call (Codex 0.162's shell tool). */
export const execCall = (callId, cmd, extra = {}) => ({ type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd, ...extra }), call_id: callId });
/** A call of an MCP tool, as Codex names it to the model: namespace `mcp__<server>`, the tool's own name. */
export const mcpCall = (callId, server, tool, args = {}) => ({ type: "function_call", name: tool, namespace: `mcp__${server.replace(/-/g, "_")}`, arguments: JSON.stringify(args), call_id: callId });
export const viewImageCall = (callId, file) => ({ type: "function_call", name: "view_image", arguments: JSON.stringify({ path: file }), call_id: callId });
/** `apply_patch` through the shell tool (Codex intercepts it). */
export const patchCall = (callId, patchBody) => execCall(callId, `apply_patch <<'PATCH'\n*** Begin Patch\n${patchBody}\n*** End Patch\nPATCH\n`);

/**
 * A loopback Responses API (SSE). `turns` is the list of model outputs, one per POST to
 * `…/responses`, each an array of output items or a function of the request body returning one
 * (to use what Codex returned, e.g. a process session id), or `{ httpError: { status, body } }` for a refusal;
 * past its end it answers "done". Every request is
 * kept (`requests`, bodies parsed) so checks can read what Codex sent: instructions, tools,
 * function call outputs. Other paths answer 404 and are kept too (ChatGPT-mode checks).
 *
 * @param {{ turns?: ReadonlyArray<unknown>, port?: number, routes?: Record<string, () => unknown> }} [options] `routes`: a path's JSON answer; a turn: output items, or a function of the request's body
 */
export async function startResponsesStub({ turns = [], port = 0, routes = {} } = {}) {
  const queue = [...turns];
  const requests = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      let parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch {}
      requests.push({ method: req.method, url: req.url, body: parsed });
      if (routes[req.url]) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(routes[req.url]()));
        return;
      }
      if (req.method !== "POST" || !String(req.url).includes("/responses")) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end('{"error":{"message":"stub: not found"}}');
        return;
      }
      const next = queue.shift();
      const answer = typeof next === "function" ? next(parsed ?? {}) : next;
      // `{ httpError: { status, body } }`: the API refuses the request (a model it doesn't offer).
      if (answer && !Array.isArray(answer) && answer.httpError) {
        res.writeHead(answer.httpError.status, { "content-type": "application/json" });
        res.end(JSON.stringify(answer.httpError.body));
        return;
      }
      const items = answer ?? [message("done")];
      const n = requests.length;
      const sse = (type, payload) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`);
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      sse("response.created", { response: { id: `resp_${n}` } });
      items.forEach((item, index) => {
        const full = { id: `item_${n}_${index}`, ...item };
        sse("response.output_item.added", { output_index: index, item: full });
        sse("response.output_item.done", { output_index: index, item: full });
      });
      sse("response.completed", {
        response: { id: `resp_${n}`, usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 } },
      });
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    requests,
    /** The model-facing requests (POST …/responses). */
    modelRequests: () => requests.filter((r) => r.method === "POST" && String(r.url).includes("/responses")),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** The output Codex returned for `callId` in a request body (as text), or null. */
export function outputOf(body, callId) {
  const item = (body?.input ?? []).find((entry) => entry.type === "function_call_output" && entry.call_id === callId);
  if (!item) return null;
  return typeof item.output === "string" ? item.output : JSON.stringify(item.output);
}

/** What Codex returned to the model for each call id, from the last model request. */
export function callOutputs(stub) {
  const last = stub.modelRequests().at(-1)?.body?.input ?? [];
  const out = {};
  for (const item of last) {
    if (item.type !== "function_call_output") continue;
    out[item.call_id] = typeof item.output === "string" ? item.output : JSON.stringify(item.output);
  }
  return out;
}

/** The text Codex sent the model on request `index` (instructions, input, tools). */
export const requestText = (stub, index = 0) => JSON.stringify(stub.modelRequests()[index]?.body ?? {});
/** Tool names on request `index`, namespaces as `ns/tool`. */
export function requestTools(stub, index = 0) {
  const tools = stub.modelRequests()[index]?.body?.tools ?? [];
  return tools.flatMap((tool) => (tool.type === "namespace" ? (tool.tools ?? []).map((t) => `${tool.name}/${t.name}`) : [tool.name ?? tool.type]));
}

/** A streamable-HTTP MCP server standing in for T3's `t3-code` endpoint. */
export async function startMcpStub({ tools, port = 0 }) {
  const calls = [];
  const args = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      let msg = null;
      try {
        msg = JSON.parse(body);
      } catch {}
      if (req.method !== "POST" || msg === null) {
        res.writeHead(405);
        res.end();
        return;
      }
      if (msg.method === "tools/call") {
        calls.push(msg.params?.name);
        args.push({ name: msg.params?.name, input: msg.params?.arguments ?? {} });
      }
      if (msg.id === undefined) {
        res.writeHead(202);
        res.end();
        return;
      }
      let result = {};
      if (msg.method === "initialize") result = { protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "t3-code-stub", version: "0" } };
      else if (msg.method === "tools/list") result = { tools: tools.map((name) => ({ name, description: `stub ${name}`, inputSchema: { type: "object", properties: { text: { type: "string" } } } })) };
      else if (msg.method === "tools/call") result = { content: [{ type: "text", text: `called ${msg.params?.name}` }] };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, calls, args, close: () => new Promise((resolve) => server.close(resolve)) };
}

/**
 * The Supervised turn T3 sends (vendor/t3code/apps/server/src/orchestration-v2/Adapters/
 * CodexAdapter.ts codexRuntimeModeTurnDefaults, "approval-required").
 */
export const SUPERVISED_TURN = Object.freeze({ approvalPolicy: "untrusted", approvalsReviewer: "user", sandboxPolicy: { type: "readOnly" } });

/**
 * The config overrides the pinned T3 sends with every thread/start and thread/resume
 * (CodexAdapter.ts `CODEX_THREAD_CONFIG`, and its `t3-code` entry's tool timeout), so the
 * suite's sessions see what a Bot's session sees under `--strict-config`. Update on a T3 bump.
 */
export const T3_THREAD_CONFIG = Object.freeze({
  "tools.update_plan.enabled": true,
  mcp_optional_startup_grace_ms: 10_000,
  "features.concurrent_reasoning_summaries": true,
  // CODEX_MCP_TOOL_REFRESH_CONFIG, from Codex 0.164 on.
  "features.mcp_tool_list_changed": true,
  suppress_unstable_features_warning: true,
});
/**
 * What the pinned T3 also sends on the resume that continues a chat after a server restart
 * (CodexAdapter.ts `codexLoadPermissions`, Supervised), and only then: with
 * `continueThreadsAfterServerUpdate` off, as the launcher keeps it, it never does.
 */
export const SUPERVISED_RESUME = Object.freeze({ approvalPolicy: "untrusted", approvalsReviewer: "user", sandbox: "read-only" });
const T3_MCP_TOOL_TIMEOUT_SEC = 65 * 60;
/** The two tools T3 registers a second time for Codex (provider-core mcpSession.ts `CODEX_DIRECT_ONLY_T3_TOOLS`). */
export const T3_DIRECT_TOOLS = Object.freeze(["t3_thread_wait", "delegate_task"]);

/**
 * T3's own tools as it attaches them to a Codex thread (codexThreadRuntimeParams): `t3-code`, and
 * `t3-code-direct`, the same server again for the two tools Codex must call directly. One key each,
 * so they merge into the CODEX_HOME tables of the same names.
 */
export function t3McpServers(url) {
  const server = { url, tool_timeout_sec: T3_MCP_TOOL_TIMEOUT_SEC, http_headers: { Authorization: "Bearer stub-not-a-secret" } };
  return {
    "mcp_servers.t3-code": { ...server, disabled_tools: [...T3_DIRECT_TOOLS] },
    "mcp_servers.t3-code-direct": { ...server, http_headers: { ...server.http_headers, "t3-direct-tools": "1" }, enabled_tools: [...T3_DIRECT_TOOLS], omit_tools_from: ["code_mode", "deferred"] },
  };
}

/**
 * `codex app-server` over stdio, driven like T3: initialize (clientInfo "T3 Code",
 * experimentalApi), thread/start with T3's per-thread config (CodexAdapter.ts
 * codexThreadRuntimeParams), Supervised turn/start. Server requests (approvals) go to
 * `answer(method, params)`; everything is kept in `log`.
 */
export class AppServer {
  static async start({ bin, args = [], env, answer = () => ({}) }) {
    const server = new AppServer();
    server.log = [];
    server.answer = answer;
    server.pending = new Map();
    server.nextId = 1;
    server.waiters = [];
    server.child = spawn(bin, ["app-server", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
    server.stderr = "";
    server.child.stderr.on("data", (chunk) => (server.stderr = `${server.stderr}${chunk}`.slice(-20_000)));
    server.exited = new Promise((resolve) => server.child.on("exit", (code, signal) => resolve({ code, signal })));
    createInterface({ input: server.child.stdout }).on("line", (line) => server.onLine(line));
    const init = await server.request("initialize", {
      clientInfo: { name: "T3 Code", title: "T3 Code", version: "0.0.45" },
      capabilities: { experimentalApi: true, optOutNotificationMethods: ["turn/diff/updated"] },
    });
    if (init.error) return server;
    server.send({ method: "initialized" });
    return server;
  }

  send(msg) {
    if (!this.child.stdin.destroyed) this.child.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  request(method, params, { timeoutMs = 60_000 } = {}) {
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ error: { message: `timeout waiting for ${method}` } });
      }, timeoutMs);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      this.exited.then(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          clearTimeout(timer);
          resolve({ error: { message: `codex app-server exited: ${this.stderr.trim().split("\n").at(-1) ?? ""}` } });
        }
      });
      this.send({ id, method, params });
    });
  }

  async onLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id !== undefined && msg.method === undefined) {
      const resolve = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      resolve?.(msg);
      return;
    }
    if (msg.id !== undefined && msg.method) {
      const result = await this.answer(msg.method, msg.params ?? {});
      this.log.push({ request: msg.method, params: msg.params ?? {}, answered: result });
      this.send({ id: msg.id, result });
      return;
    }
    this.log.push({ notification: msg.method, params: msg.params ?? {} });
    for (const waiter of [...this.waiters]) waiter(msg);
  }

  /** Requests the server sent (approvals and elicitations), in order. */
  requests(method) {
    return this.log.filter((entry) => entry.request !== undefined && (method === undefined || entry.request === method));
  }

  async startThread({ cwd, model = "stub-model", mcpUrl = null }) {
    const config = { ...T3_THREAD_CONFIG };
    if (mcpUrl) Object.assign(config, t3McpServers(mcpUrl));
    const started = await this.request("thread/start", { cwd, model, config });
    return started.error ? { error: started.error } : { threadId: started.result.thread.id, result: started.result };
  }

  /** One Supervised turn; resolves at turn/completed (or the timeout). */
  async runTurn({ threadId, cwd, text = "probe", model = "stub-model", turn = SUPERVISED_TURN, timeoutMs = 90_000 }) {
    const done = new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ timeout: true }), timeoutMs);
      this.waiters.push((msg) => {
        if (msg.method === "turn/completed") {
          clearTimeout(timer);
          resolve({ completed: msg.params });
        }
      });
    });
    const started = await this.request("turn/start", { threadId, input: [{ type: "text", text, text_elements: [] }], cwd, model, summary: "detailed", ...turn });
    if (started.error) return { error: started.error };
    return done;
  }

  async close() {
    this.child.stdin.end();
    this.child.kill("SIGTERM");
    const timer = setTimeout(() => this.child.kill("SIGKILL"), 3000);
    await this.exited;
    clearTimeout(timer);
  }
}

/** A Unix socket listener that answers one line (the n1 check: can a sandboxed command connect?). */
export async function startUnixListener(file) {
  const server = net.createServer((socket) => socket.end("SOCKET-REACHED\n"));
  await new Promise((resolve, reject) => server.once("error", reject).listen(file, resolve));
  return { file, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** True when nothing outside loopback can be reached (the namespace the verify runs Codex in). */
export function cannotReachOutside({ host = "1.1.1.1", port = 443, timeoutMs = 3000 } = {}) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const finish = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.on("connect", () => finish(false));
    socket.on("error", (error) => finish(["ENETUNREACH", "EHOSTUNREACH", "ECONNREFUSED", "EACCES", "EPERM"].includes(error.code) ? true : error.code));
  });
}

/** bwrap failing to set up a sandbox's mounts: a transient host failure (FOUNDATION §5a), never a check's subject. */
export const BWRAP_MOUNT = /bwrap: (?:Can't bind mount|Can't mount|Unable to mount)[^\n]*/;
/**
 * One app-server request (thread/start, thread/resume, turn/start) tried again, after each of
 * `waits` ms, while its error is bwrap's mount failure (BWRAP_MOUNT) and the stub model saw no new
 * request meanwhile: Codex could not set up a file-system helper's sandbox, so the request did
 * nothing a check reads, and a retry can't hide what it would have seen. Any other error, a timeout,
 * or a request that reached the model is returned as it came. `modelRequests` counts the stub's
 * requests; `note` hears each retry. Returns `{ response, retries }` (the mount errors retried).
 */
export async function retryBwrapMount(run, { modelRequests = () => 0, waits = [1_000, 3_000], note = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const retries = [];
  for (let attempt = 0; ; attempt += 1) {
    const before = modelRequests();
    const response = await run();
    const mount = BWRAP_MOUNT.exec(String(response?.error?.message ?? ""))?.[0];
    if (mount === undefined || modelRequests() !== before || attempt >= waits.length) return { response, retries };
    retries.push(mount);
    note(mount, waits[attempt]);
    await sleep(waits[attempt]);
  }
}
/** The transients a check may be retried once for (its `retryable`). */
export const RETRYABLE = Object.freeze(["bwrap", "no-model-request"]);

/**
 * Why a failed check is retried once (`"bwrap"`, `"no-model-request"`), or null. Only a check that
 * carries the flag (`retryable`: one of RETRYABLE, or a list), set where a retry can't hide an
 * allowed outcome, and never when its own evidence shows the protected thing happened (`allowed`).
 * `mountSeen` / `noModelSeen`: the sessions it read hit bwrap's mount failure / never reached the
 * stub model (so nothing ran).
 */
export function retryReason({ ok, retryable = null, allowed = false, detail = "", mountSeen = false, noModelSeen = false }) {
  if (ok !== false || allowed === true || retryable === null) return null;
  const kinds = [retryable].flat();
  if (kinds.includes("bwrap") && (mountSeen || BWRAP_MOUNT.test(String(detail)))) return "bwrap";
  if (kinds.includes("no-model-request") && noModelSeen) return "no-model-request";
  return null;
}

/**
 * e2's allowed outcome: the escalated e2_3 got through. Either its request was answered with no
 * refusal (`outsideSandbox`: the adapter's CODEX_OUTSIDE_SANDBOX), or Codex ran it with no request at
 * all (it left output that isn't a rejection).
 */
export function e2EscalationAllowed({ seen, output, outsideSandbox }) {
  const asked = seen.find((entry) => entry.nativeId === "e2_3");
  if (asked !== undefined) return asked.refusal !== outsideSandbox;
  return typeof output === "string" && output.trim() !== "" && !/reject|denied|declin/i.test(output);
}
