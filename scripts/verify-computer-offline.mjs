#!/usr/bin/env node
// `npm run verify:computer-offline [-- --claude <native binary>] [--codex <native binary>] [--keep]
//   [--fixture-port 4541] [--canary-port 4543] [--debug-port 4544] [--codex-port 5541] [--api-port 5542]`:
// proves, OFFLINE and driven by this script (no model runs), what a Bot's computer promises
// (docs/hld/computer-use.md phase 1 item 9, and phase 2's rules, downloads, sites and Off). Every check has a control that must come out the
// other way, or the check proves nothing:
//   (a) loopback (127.0.0.1, localhost, [::1], 0.0.0.0), this host's own addresses, 10/8, 192.168/16,
//       CGNAT, IMDS and every reserved port are refused from the Bot's browser: by the URL check
//       (navigate through the real mcp.mjs over the real socket), by the proxy for a name that
//       resolves to this host (the browser itself asks it), and by the proxy asked directly on its
//       socket. A connect spy in this process (the proxy's) records every TCP connect and BLOCKS any
//       to a reserved port, and a canary listener on loopback must see no connection. Control: the
//       test allow (a dev launcher with OPEN_BOTS_COMPUTER_TEST_ALLOW) reaches a loopback fixture.
//   (b) no TCP debug port: no listener of the box's processes on this host (ss) and none in the
//       box's own network namespaces but the proxy relay (/proc/<pid>/net/tcp); control: a plain
//       headless shell started with --remote-debugging-port is seen by the same probe.
//   (c) every renderer runs with Seccomp 2; control: the trial rejects a fake /proc whose
//       renderer says Seccomp 0 (and one with --no-sandbox), and passes the same fake with 2.
//   (d) a cookie bot-1 got is absent from bot-2; control: it is still in bot-1 after a restart.
//   (e) `<state>/computer/<bot>/run.json` and a download in its quarantine (`downloads/<id>`) are
//       refused to the Bot's shell and Read tool (native Claude, generated bots settings, a stub
//       API), under both spellings of $HOME; control: a file in the Bot folder, and the download
//       once the owner saved it there, read through both.
//   (f) the confirm round trip through the real mcp.mjs over the real socket; a forged summary is
//       refused; control: the exact summary passes, a reused token and another session's fail; a
//       client that is not the Bot's MCP server is refused at hello.
//   (g) T3's browser tools stay denied (T3_BROWSER_TOOLS in the generated settings and Codex's
//       disabled tools) and enableAgentBrowserAccess stays false; control: the allowed T3 tool and
//       the computer's own preview_* tools are not denied.
//   (h) native Codex in a network namespace with only loopback, the generated config.toml: an
//       enabled Bot sees the computer's tools and reaches the host, a disabled one gets "off",
//       preview_confirm raises an approval (prompt) and preview_status does not. (h-late, CP-01)
//       the Computer turned on while one app-server runs (T3 keeps one per instance): a loaded
//       thread keeps its old MCP set (control), T3's session restart (thread/unsubscribe, then
//       thread/resume) and a new thread get the computer's tools; off removes the table. A Codex
//       request that failed only because bwrap could not mount (FOUNDATION §5a) before the stub
//       model saw anything is tried again after 1 s, then 3 s, and said (NOTE, the last line).
//   (i) "Allow for this site": a browser-site rule saved by the real rules.mjs writer is consulted
//       by the host (the supervisor's createSiteAllowed wiring), so opening that site needs no card;
//       a cross-site form POST still asks though both sites are ruled. Controls: without the rule
//       (and for another Bot, and after the rule is removed) the open asks; a same-site POST goes.
//   (j) a real download through the box lands in `<state>/computer/<bot>/downloads/<id>`, 0600, no
//       exec bit; Save copies it to the Bot folder's `downloads/` (0600, never overwriting), Delete
//       removes one. Control: the fixture's file is an executable `run.sh` (0755) a plain copy keeps.
//   (k) gates.mjs registrableDomain on 21 known Public Suffix List cases; control: phase 1's
//       two-label rule gets several of them wrong.
//   (l) Off (native Claude): a session that started while on keeps the tools and its next call
//       answers "The computer is off for this Bot."; the folder denies only preview_confirm and the
//       read/act tools stay allowed; a new session lists no computer tools (a request's tools are its
//       `tools` plus the deferred ones its text names, nativeClaude.mjs offeredTools). Control: phase 1's
//       whole-server folder deny (`mcp__computer`) makes Claude itself refuse the same call.
// Ports (private, verify's range 4541-4549/5541-5549): the fixture, the canary, the control debug
// port and the Claude stub on this host's loopback; the Codex stub in its own namespace.
// Exit: 0 every check passed, 1 a check failed, 2 skipped (no browser, sandbox tools, Claude or Codex).
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { BWRAP_MOUNT, bwrapMountCalls, bwrapRetrier } from "./lib/bwrapRetry.mjs";
import { rerunWithoutCallerProxy } from "./lib/callerProxy.mjs";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF = fileURLToPath(import.meta.url);
// The caller's proxy settings are not this suite's (it reaches listeners on this machine only): when
// any is set it says so first, in its header, and runs again without them (scripts/lib/callerProxy.mjs).
{
  const rerun = rerunWithoutCallerProxy({ say: (line) => (process.argv.includes("--json") ? process.stderr.write(`[openbots] ${line}\n`) : console.log(`[openbots] ${line}`)) });
  if (rerun !== null) process.exit(rerun);
}
const { values } = parseArgs({
  options: {
    claude: { type: "string", default: process.env.CLAUDE_BIN },
    codex: { type: "string" },
    keep: { type: "boolean", default: false },
    inner: { type: "string" },
    "fixture-port": { type: "string", default: "4541" },
    "canary-port": { type: "string", default: "4543" },
    "debug-port": { type: "string", default: "4544" },
    "codex-port": { type: "string", default: "5541" },
    "api-port": { type: "string", default: "5542" },
  },
});
const say = (line) => process.stdout.write(`[openbots] ${line}\n`);

if (values.inner) {
  await innerCodex(JSON.parse(fs.readFileSync(values.inner, "utf8")));
  process.exit(0);
}

/** The user's live stacks and other sessions' ports: never connected to (the spy blocks them). */
const RESERVED_PORTS = [3773, 3774, 4773, 4779, 5174, 4883, 4889, 5284, 4983, 4989, 5384, 5083, 5089, 5484, 4412];
const BLOCKED_PORTS = new Set([...RESERVED_PORTS, 4945, 4946, 5345]);
const FIXTURE_PORT = Number(values["fixture-port"]);
const CANARY_PORT = Number(values["canary-port"]);
const DEBUG_PORT = Number(values["debug-port"]);
const CODEX_PORT = Number(values["codex-port"]);
const API_PORT = Number(values["api-port"]);
for (const port of [FIXTURE_PORT, CANARY_PORT, DEBUG_PORT, CODEX_PORT, API_PORT]) {
  if (!Number.isInteger(port) || BLOCKED_PORTS.has(port)) {
    say(`error: port ${port} is not one this verify may use`);
    process.exit(1);
  }
}

// ------------------------------------------------------------------ the connect spy (before anything connects)

const require = createRequire(import.meta.url);
const netCjs = require("node:net");
const httpCjs = require("node:http");
/** Every TCP connect this process made: `{ host, port, blocked }`. */
const connects = [];
const targetOf = (args) => {
  let [first, second] = args;
  if (Array.isArray(first)) first = first[0];
  // An options object is TCP when it names a port (http's carry the URL `path` too), else a Unix path.
  if (first !== null && typeof first === "object") return first.port !== undefined && first.port !== null ? { port: Number(first.port), host: first.host ?? first.hostname ?? "localhost" } : { path: first.path };
  if (typeof first === "number" || /^\d+$/.test(String(first))) return { port: Number(first), host: typeof second === "string" ? second : "localhost" };
  return { path: first };
};
const guarded = (real) =>
  function connectSpy(...args) {
    const target = targetOf(args);
    if (target.path === undefined && Number.isInteger(target.port)) {
      const record = { host: String(target.host), port: target.port, blocked: BLOCKED_PORTS.has(target.port) };
      connects.push(record);
      if (record.blocked) {
        const socket = new netCjs.Socket();
        process.nextTick(() => socket.destroy(Object.assign(new Error(`verify: blocked a connection to the reserved port ${target.port}`), { code: "ECONNREFUSED" })));
        return socket;
      }
    }
    return real.apply(this, args);
  };
netCjs.connect = guarded(netCjs.connect);
netCjs.createConnection = guarded(netCjs.createConnection);
httpCjs.Agent.prototype.createConnection = guarded(httpCjs.Agent.prototype.createConnection);
syncBuiltinESMExports();

// ------------------------------------------------------------------ what this machine has

const { boxProcesses, findHeadlessShell, findSandboxTools, loadPlaywright, seccompTrial, CANT_ISOLATE } = await import(path.join(REPO, "apps/openbots/src/computer/box.mjs"));
const { createComputerHost } = await import(path.join(REPO, "apps/openbots/src/computer/host.mjs"));
const { computerPaths, computerRoot } = await import(path.join(REPO, "apps/openbots/src/computer/paths.mjs"));
const { COMPUTER_MCP_FILE, computerOn, setComputerEnabled } = await import(path.join(REPO, "apps/openbots/src/computer/enable.mjs"));
const { ACT, CONFIRM, READ, NOT_OFFERED, claudeToolRule } = await import(path.join(REPO, "apps/openbots/src/computer/tools.mjs"));
const { botIdentity, createBotFolder, putBotState, storedBotState } = await import(path.join(REPO, "apps/openbots/src/control/bots.mjs"));
const { addRule, createSiteAllowed, readRules, revokeRule } = await import(path.join(REPO, "apps/openbots/src/control/rules.mjs"));
const { COMPUTER_OFF_DENY } = await import(path.join(REPO, "apps/openbots/src/control/botFolderSettings.mjs"));
const { registrableDomain } = await import(path.join(REPO, "apps/openbots/src/computer/gates.mjs"));
const { OFF_TEXT } = await import(path.join(REPO, "apps/openbots/src/computer/mcp.mjs"));
const { ensureBotsSettings, T3_ALLOWED_TOOLS, T3_BROWSER_TOOLS } = await import(path.join(REPO, "apps/openbots/src/control/botsSettings.mjs"));
const { ensureCodexBotsConfig, codexBotsPath, codexProviderEnvironment, CODEX_LAUNCH_ARGV, T3_CODEX_DISABLED_TOOLS } = await import(path.join(REPO, "apps/openbots/src/control/codexBotsConfig.mjs"));
const { controlPaths } = await import(path.join(REPO, "apps/openbots/src/control/config.mjs"));
const { botsPath, botsProviderEnvironment, sandboxToolsBin, TOOLS_MANIFEST } = await import(path.join(REPO, "apps/openbots/src/control/sandbox.mjs"));
const { launcherT3Settings } = await import(path.join(REPO, "apps/openbots/src/t3Settings.mjs"));
const { resolveLayout } = await import(path.join(REPO, "apps/openbots/src/paths.mjs"));
const { findNativeClaude, offeredTools, offlineEnv } = await import(path.join(REPO, "scripts/lib/nativeClaude.mjs"));
const { offlineSandboxTools } = await import(path.join(REPO, "scripts/lib/offlineSandbox.mjs"));
const { findNativeCodex, reapProcessesUnder } = await import(path.join(REPO, "scripts/lib/codexOffline.mjs"));

const started = Date.now();
const devLayout = resolveLayout({ dev: true });
// The headless shell the dev launcher's T3 fetched (read only), as computer-host-box.test.mjs finds it.
const probePaths = { root: os.tmpdir(), t3Home: devLayout.t3Home, toolsDir: path.join(os.tmpdir(), "no-tools") };
let chrome;
try {
  if (process.platform !== "linux") throw new Error("the box is Linux only");
  findSandboxTools(probePaths);
  chrome = findHeadlessShell(probePaths);
  loadPlaywright(probePaths);
} catch (error) {
  say(`SKIP  the Bot's browser can't run here: ${error.message}`);
  process.exit(2);
}
const claude = findNativeClaude(values.claude);
const codex = findNativeCodex({ explicit: values.codex });
const canNetns = spawnSync("unshare", ["-Urn", "true"]).status === 0;
say(`browser ${chrome.executable}`);
say(claude.error ? `no native Claude: ${claude.error}` : `Claude Code ${claude.version} (${claude.path})`);
say(codex ? `codex ${codex.version} (${codex.bin})` : "no native Codex found");

// ------------------------------------------------------------------ the scratch machine

// Not under /tmp: Codex refuses its helper aliases in a CODEX_HOME there (verify:codex-bots-offline).
// Short names: the box's sockets must fit in 108 bytes.
const scratchBase = path.join(devLayout.root, "scratch");
fs.mkdirSync(scratchBase, { recursive: true, mode: 0o700 });
const root = fs.realpathSync(fs.mkdtempSync(path.join(scratchBase, "vco-")));
const realHome = path.join(root, "rh");
const linkHome = path.join(root, "lh");
fs.mkdirSync(realHome, { recursive: true });
fs.symlinkSync(realHome, linkHome);
const write = (file, text, mode = 0o644) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode });
};
const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "s") } });
const paths = controlPaths(layout, { home: linkHome, env: { PATH: "/usr/bin:/bin", TMPDIR: path.join(root, "utmp") } });
for (const dir of [paths.botsStateDir, paths.projectsDir, paths.claudeBotsDir, paths.codexBotsDir, paths.botTmpDir, paths.serverHome, paths.rulesDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// The host's view: a dev launcher (the test allow), the real headless shell.
const hostPaths = { ...paths, dev: true, t3Home: probePaths.t3Home };

// The launcher's sandbox tools for the Bots' shells (as verify:bots-offline copies them).
// The root-owned ones (the step with sudo) are never copied: botsPath puts them first by itself.
const linuxTools = offlineSandboxTools(path.join(devLayout.toolsDir, "bin"));
const devTools = linuxTools.toolsBin;
if (devTools) {
  for (const binary of ["bwrap", "socat"]) {
    const to = path.join(paths.toolsDir, "bin", binary);
    write(to, "");
    fs.copyFileSync(path.join(devTools, binary), to);
    fs.chmodSync(to, 0o555);
  }
  fs.copyFileSync(path.join(path.dirname(devTools), TOOLS_MANIFEST), path.join(paths.toolsDir, TOOLS_MANIFEST));
}

const T = "2026-10-21T07:30:00Z";
const botState = (slug, providerInstanceId) => ({
  stateVersion: 1,
  slug,
  environmentId: "env-1",
  projectId: `project-${slug}`,
  workspaceRoot: path.join(paths.projectsDir, slug),
  homeThreadId: "thread-1",
  previousThreadIds: [],
  placement: { section: null, pinned: false, hidden: false },
  primary: false,
  providerInstanceId,
  model: null,
  install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: T, baseFiles: {} },
  trust: { origin: "authored" },
  routines: {},
  grants: [],
  generated: {},
  memory: { audiences: {} },
  rooms: [],
  createdAt: T,
  updatedAt: T,
});
const BOTS = { "bot-1": "claude-bots", "bot-2": "claude-bots", "off-1": "claude-bots", "off-2": "claude-bots", "cx-on": "codex-bots", "cx-off": "codex-bots" };
for (const [slug, provider] of Object.entries(BOTS)) {
  createBotFolder(paths, slug);
  write(path.join(paths.projectsDir, slug, "AGENTS.md"), `# ${slug}\n`);
  write(path.join(paths.projectsDir, slug, "bot.json"), "{}\n");
  putBotState(paths, slug, botState(slug, provider));
}
const botDir = (slug) => fs.realpathSync(path.join(paths.projectsDir, slug));

// The fixtures: one reached through the test allow (it sets a cookie), one that must see nothing.
// rule.test and cross.test (saved rules, a same-site and a cross-site form), dl.test (a download:
// an executable shell script on this side, served as an attachment named run.sh).
const QUARANTINE_MARK = `QUARANTINE-MARK-${process.pid}-${Date.now().toString(36)}`;
const RUN_SH = `#!/bin/sh\n# ${QUARANTINE_MARK}\necho ran\n`;
const fixtureHits = [];
const FORM_PAGE = (site) =>
  `<!doctype html><title>${site}</title><h1>${site}</h1>` +
  `<form id=same method=post action="/submit"><input name=q value=1><button id=same-go>Send here</button></form>` +
  `<form id=cross method=post action="http://cross.test/submit"><input name=q value=2><button id=cross-go>Send to cross.test</button></form>`;
const fixture = http.createServer((req, res) => {
  const host = String(req.headers.host ?? "").split(":")[0].toLowerCase();
  fixtureHits.push(`${req.method} ${host}${req.url}`);
  if (host === "rule.test" || host === "cross.test") {
    req.resume();
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url === "/submit" ? `<!doctype html><title>Sent</title><p id=out>sent to ${host}</p>` : FORM_PAGE(host));
    return;
  }
  if (host === "dl.test") {
    // The file this side serves is executable (0755) and a shell script: what lands must not be.
    res.writeHead(200, { "content-type": "application/x-sh", "content-disposition": 'attachment; filename="run.sh"', "content-length": Buffer.byteLength(RUN_SH) });
    res.end(fs.readFileSync(fixtureScript));
    return;
  }
  if (req.url === "/cookie") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><title>Cookie</title><p>cookie: ${String(req.headers.cookie ?? "none").replace(/[<>&]/g, "")}</p>`);
    return;
  }
  res.writeHead(200, { "content-type": "text/html", "set-cookie": "kcanary=v1; Max-Age=3600; Path=/" });
  res.end('<!doctype html><title>Canary fixture</title><h1>Canary fixture</h1><p id=out>fixture page</p>');
});
const canaryHits = [];
const canaries = [];
for (const host of ["127.0.0.1", "::1"]) {
  const canary = net.createServer((socket) => {
    canaryHits.push({ host, from: socket.remoteAddress });
    socket.destroy();
  });
  await new Promise((resolve, reject) => canary.once("error", reject).listen(CANARY_PORT, host, resolve));
  canaries.push(canary);
}
await new Promise((resolve, reject) => fixture.once("error", reject).listen(FIXTURE_PORT, "127.0.0.1", resolve));
const TEST_ALLOW = ["canary.test", "rule.test", "cross.test", "dl.test"].map((name) => ({ host: name, port: 80, to: `127.0.0.1:${FIXTURE_PORT}` }));
const fixtureScript = path.join(root, "fixture-run.sh");
write(fixtureScript, RUN_SH, 0o755);
fs.chmodSync(fixtureScript, 0o755);

const isEnabled = (botId) => {
  try {
    return computerOn(storedBotState(paths, botId));
  } catch {
    return false;
  }
};
const hostLog = [];
// "Allow for this site": the supervisor's own wiring (rules.mjs createSiteAllowed over the real store), Claude Bots only.
const siteAllowed = createSiteAllowed(paths, { isClaudeBot: (botId) => storedBotState(paths, botId)?.providerInstanceId === "claude-bots" });
const makeHost = () =>
  createComputerHost({ paths: hostPaths, log: (line) => hostLog.push(line), isEnabled, botIds: () => Object.keys(BOTS), siteAllowed, env: { OPEN_BOTS_COMPUTER_TEST_ALLOW: "1" }, testAllow: TEST_ALLOW });
let host = makeHost();
await host.start();

// Turned on the way the PUT route does it: state, .mcp.json, settings, the host's socket.
const settingsEnv = { PATH: `${path.join(paths.toolsDir, "bin")}:/usr/local/bin:/usr/bin:/bin`, HOME: linkHome };
const codexEnv = { PATH: [codex ? path.dirname(codex.bin) : null, "/usr/bin", "/bin"].filter(Boolean).join(path.delimiter), HOME: linkHome };
write(path.join(paths.codexBotsDir, "config.toml"), `model = "stub-model"\nmodel_provider = "stub"\n\n[model_providers.stub]\nname = "stub"\nbase_url = "http://127.0.0.1:${CODEX_PORT}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`, 0o600);
let codexInfo = null;
const ensure = async () => {
  ensureBotsSettings(paths, { env: settingsEnv });
  codexInfo = ensureCodexBotsConfig(paths, { env: codexEnv, trial: codex !== null });
};
for (const slug of ["bot-1", "bot-2", "off-1", "off-2", "cx-on"]) await setComputerEnabled({ paths, botId: slug, enabled: true, host, ensure });
await ensure();
const settings = JSON.parse(fs.readFileSync(path.join(paths.claudeBotsDir, "settings.json"), "utf8"));
const codexConfig = fs.readFileSync(path.join(paths.codexBotsDir, "config.toml"), "utf8");

// ------------------------------------------------------------------ checks

const checks = [];
const timings = [];
/** Codex requests tried again because bwrap could not mount (scripts/lib/codexOffline.mjs retryBwrapMount). */
const mountRetries = [];
let group = { name: "setup", at: started };
const section = (name) => {
  timings.push({ name: group.name, ms: Date.now() - group.at });
  group = { name, at: Date.now() };
};
/**
 * The Claude sessions' retries when bwrap could not mount (scripts/lib/bwrapRetry.mjs, as
 * verify:bots-offline does), and the check verdicts that follow from them.
 */
const retrier = bwrapRetrier({ say });
const check = (id, name, ok, detail = "") => {
  // A session it reads could not run some call at all (bwrap could not mount, after retries): no verdict either way.
  ({ ok, detail } = retrier.verdict(ok, detail));
  checks.push({ id, name, ok, detail: String(detail).slice(0, 800) });
  say(`${ok === null ? "SKIP" : ok ? "PASS" : "FAIL"}  (${id}) ${name}${detail && ok !== true ? `: ${String(detail).slice(0, 400)}` : ""}`);
};

/** The real `computer` MCP server as Claude starts it (cwd = the Bot folder), over stdio. */
function startMcp(slug, sessionId) {
  const sock = computerPaths(hostPaths, slug).sock;
  const child = spawn(process.execPath, [COMPUTER_MCP_FILE, "--socket", sock], { cwd: botDir(slug), env: { PATH: process.env.PATH, CLAUDE_CODE_SESSION_ID: sessionId }, stdio: ["pipe", "pipe", "pipe"] });
  const waiting = new Map();
  let buffer = "";
  let nextId = 1;
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const message = JSON.parse(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  const request = (method, params) =>
    new Promise((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  let calls = 0;
  return {
    child,
    request,
    get stderr() {
      return stderr;
    },
    /** `{ text, isError }` of a tools/call (Claude's toolUseId in _meta, as Claude sends it). */
    async call(name, args = {}) {
      calls += 1;
      const answer = await request("tools/call", { name, arguments: args, _meta: { "claudecode/toolUseId": `toolu_${slug.replace(/-/g, "")}_${calls}` } });
      const content = answer.result?.content ?? [];
      return { text: content.filter((block) => block.type === "text").map((block) => block.text).join("\n"), isError: answer.result?.isError === true, error: answer.error ?? null };
    },
    async close() {
      child.stdin.end();
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
      if (child.exitCode === null) child.kill("SIGKILL");
    },
  };
}
const approvalOf = (text) => {
  const match = /token "(cu_[A-Za-z0-9_-]{22})" and summary "(.*)" exactly as given/.exec(text);
  return match ? { token: match[1], summary: match[2] } : null;
};
/** Navigate, and confirm the gate when it asks (the owner's Allow, as the card answers it). */
async function open(mcp, url) {
  const asked = await mcp.call("preview_navigate", { url });
  const approval = approvalOf(asked.text);
  if (approval === null) return asked;
  return mcp.call("preview_confirm", approval);
}

/** One raw HTTP exchange with a Bot's proxy on its Unix socket (as the box's socat relays it): the status code, or null. */
function askProxy(sock, request) {
  return new Promise((resolve) => {
    const socket = net.connect(sock);
    let head = "";
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(5000, () => done(null));
    socket.on("error", () => done(null));
    socket.on("connect", () => socket.write(request));
    socket.setEncoding("latin1").on("data", (chunk) => {
      head += chunk;
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(head);
      if (status && head.includes("\r\n\r\n")) done(Number(status[1]));
    });
    socket.on("end", () => done(Number(/^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1] ?? 0) || null));
  });
}
const proxyRows = (slug) => {
  try {
    return fs.readFileSync(computerPaths(hostPaths, slug).proxyLog, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
};

/** TCP listeners in the network namespace of each process (`/proc/<pid>/net/tcp{,6}`), one entry per namespace. */
function nsListeners(pids) {
  const seen = new Map();
  for (const pid of pids) {
    let ns;
    try {
      ns = fs.readlinkSync(`/proc/${pid}/ns/net`);
    } catch {
      continue;
    }
    if (seen.has(ns)) continue;
    const listening = [];
    for (const file of ["tcp", "tcp6"]) {
      let text = "";
      try {
        text = fs.readFileSync(`/proc/${pid}/net/${file}`, "utf8");
      } catch {
        continue;
      }
      for (const line of text.split("\n").slice(1)) {
        const words = line.trim().split(/\s+/);
        if (words.length < 4 || words[3] !== "0A") continue;
        const [addr, portHex] = words[1].split(":");
        const ip = file === "tcp" ? addr.match(/../g).reverse().map((byte) => parseInt(byte, 16)).join(".") : `[${addr}]`;
        listening.push(`${ip}:${parseInt(portHex, 16)}`);
      }
    }
    seen.set(ns, { pid, listening });
  }
  return [...seen.entries()].map(([ns, value]) => ({ ns, ...value }));
}
/** TCP listeners this host's namespace shows for `pids` (ss -ltnp). */
function hostListeners(pids) {
  const table = spawnSync("ss", ["-H", "-ltnp"], { encoding: "utf8" }).stdout ?? "";
  return table.split("\n").filter((line) => pids.some((pid) => line.includes(`pid=${pid},`)));
}

const sessions = [];
const leftovers = [];
/** (j) leaves one download in bot-1's quarantine and its saved copy for (e): `{ id, file, saved }`. */
let quarantineProbe = null;
let exitCode = 0;
try {
  // ---------------------------------------------------------------- (g) T3's browser tools
  section("g T3 browser tools");
  const deny = settings.permissions?.deny ?? [];
  const allow = settings.permissions?.allow ?? [];
  const t3Browser = T3_BROWSER_TOOLS.map((name) => `mcp__t3-code__${name}`);
  const missing = t3Browser.filter((rule) => !deny.includes(rule));
  check("g", `every T3 browser tool (${T3_BROWSER_TOOLS.length}) is denied in the generated bots settings`, T3_BROWSER_TOOLS.length > 10 && missing.length === 0, `missing: ${missing.join(", ")}`);
  const codexDisabled = /\[mcp_servers\.t3-code\][\s\S]*?disabled_tools = \[([^\]]*)\]/.exec(codexConfig)?.[1] ?? "";
  const codexMissing = T3_BROWSER_TOOLS.filter((name) => !T3_CODEX_DISABLED_TOOLS.includes(name) || !codexDisabled.includes(`"${name}"`));
  check("g", "and in codex-bots' config.toml (t3-code disabled_tools)", codexMissing.length === 0, `missing: ${codexMissing.join(", ")}; table: ${codexDisabled.slice(0, 200)}`);
  const t3Settings = launcherT3Settings({ enableAgentBrowserAccess: true });
  check("g", "the launcher's T3 settings turn enableAgentBrowserAccess off (even over true)", t3Settings.enableAgentBrowserAccess === false, JSON.stringify(t3Settings.enableAgentBrowserAccess));
  const notDenied = [...T3_ALLOWED_TOOLS, ...[...READ, ...ACT, ...CONFIRM].map(claudeToolRule)];
  check("g", `control: ${T3_ALLOWED_TOOLS.join(", ")} and the computer's own preview_* tools are not denied`, notDenied.every((rule) => !deny.includes(rule)), notDenied.filter((rule) => deny.includes(rule)).join(", "));
  check("g", "control: the computer's read and act tools are allowed by name, preview_confirm asks", [...READ, ...ACT].every((name) => allow.includes(claudeToolRule(name))) && (settings.permissions?.ask ?? []).includes(claudeToolRule("preview_confirm")) && !allow.includes(claudeToolRule("preview_confirm")), JSON.stringify({ allow: allow.filter((rule) => rule.startsWith("mcp__computer")), ask: settings.permissions?.ask }));

  // ---------------------------------------------------------------- (c) unit control
  section("c seccomp (unit control)");
  const fakeProc = path.join(root, "fakeproc");
  const fakeBox = (seccomp, extra = []) => {
    fs.rmSync(fakeProc, { recursive: true, force: true });
    write(path.join(fakeProc, "100", "task", "100", "children"), "101");
    write(path.join(fakeProc, "100", "cmdline"), "/opt/chrome/chrome-headless-shell\0--headless\0");
    write(path.join(fakeProc, "100", "status"), "Name:\tchrome\nSeccomp:\t2\n");
    write(path.join(fakeProc, "101", "task", "101", "children"), "");
    write(path.join(fakeProc, "101", "cmdline"), ["/opt/chrome/chrome-headless-shell", "--type=renderer", ...extra].join("\0"));
    write(path.join(fakeProc, "101", "status"), `Name:\tchrome\nSeccomp:\t${seccomp}\n`);
  };
  const trial = async (seccomp, extra) => {
    fakeBox(seccomp, extra);
    try {
      await seccompTrial(100, { procRoot: fakeProc, waitMs: 0 });
      return "passed";
    } catch (error) {
      return error.message;
    }
  };
  const zero = await trial(0);
  check("c", "control: the seccomp trial rejects a fake box whose renderer says Seccomp 0", zero.startsWith(CANT_ISOLATE) && /seccomp/.test(zero), zero);
  const noSandbox = await trial(2, ["--no-sandbox"]);
  check("c", "control: and one whose renderer carries --no-sandbox", noSandbox.startsWith(CANT_ISOLATE), noSandbox);
  const two = await trial(2);
  check("c", "control: the same fake box with Seccomp 2 passes (the trial reads the fake)", two === "passed", two);

  // ---------------------------------------------------------------- (k) the Public Suffix List
  section("k sites (PSL)");
  /** [host, its registrable domain under the Public Suffix List] (publicsuffix.org's own rules and tests). */
  const PSL_CASES = [
    ["a.b.example.co.uk", "example.co.uk"],
    ["WWW.Example.Co.UK", "example.co.uk"],
    ["www.bbc.co.uk", "bbc.co.uk"],
    ["co.uk", "co.uk"],
    ["shop.example.com.au", "example.com.au"],
    ["sub.example.co.jp", "example.co.jp"],
    ["foo.github.io", "foo.github.io"],
    ["github.io", "github.io"],
    ["a.netlify.app", "a.netlify.app"],
    ["foo.appspot.com", "foo.appspot.com"],
    ["www.city.kawasaki.jp", "city.kawasaki.jp"],
    ["www.foo.kawasaki.jp", "www.foo.kawasaki.jp"],
    ["a.www.ck", "www.ck"],
    ["foo.bar.ck", "foo.bar.ck"],
    ["a.b.pvt.k12.ma.us", "b.pvt.k12.ma.us"],
    ["192.168.1.1", "192.168.1.1"],
    ["[::1]", "::1"],
    ["Example.COM.", "example.com"],
    ["www.example.com", "example.com"],
    ["a.b.c.unknowntld", "c.unknowntld"],
    ["m\u00fcnchen.de", "xn--mnchen-3ya.de"],
  ];
  const pslWrong = PSL_CASES.filter(([hostName, want]) => registrableDomain(hostName) !== want).map(([hostName, want]) => `${hostName}: ${registrableDomain(hostName)} (want ${want})`);
  check("k", `gates.mjs registrableDomain groups ${PSL_CASES.length} known hosts by the Public Suffix List (multi-label suffixes, hosting platforms, wildcards and exceptions, IPs, case, trailing dot, unknown TLD, IDN)`, pslWrong.length === 0, pslWrong.join("; "));
  // Control: phase 1's rule (the last two labels) gets the multi-label suffixes and hosting platforms wrong.
  const twoLabels = (hostName) => {
    const bare = hostName.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
    return net.isIP(bare) ? bare : bare.split(".").slice(-2).join(".");
  };
  const twoWrong = PSL_CASES.filter(([hostName, want]) => twoLabels(hostName) !== want).map(([hostName]) => hostName);
  check("k", `control: phase 1's two-label rule gets ${twoWrong.length} of them wrong (so the cases tell the two apart)`, twoWrong.length >= 8 && twoWrong.includes("a.b.example.co.uk") && twoWrong.includes("foo.github.io") && twoWrong.includes("www.city.kawasaki.jp"), twoWrong.join(", "));

  // ---------------------------------------------------------------- (f) the confirm round trip
  section("f confirm round trip");
  const bot1 = startMcp("bot-1", "verify-session-1");
  sessions.push(bot1);
  const init = await bot1.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
  const listed = (await bot1.request("tools/list", {})).result?.tools?.map((tool) => tool.name) ?? [];
  check("f", "the real mcp.mjs starts and lists the computer's tools, none of the ones never offered", init.result?.serverInfo?.name === "open-bots-computer" && [...READ, ...ACT, ...CONFIRM].every((name) => listed.includes(name)) && NOT_OFFERED.every((name) => !listed.includes(name)), listed.join(","));
  const hitsBefore = fixtureHits.length;
  const asked = await bot1.call("preview_navigate", { url: "http://canary.test/" });
  const approval = approvalOf(asked.text);
  check("f", "a navigation to a new site stops to ask, with the host's own summary, and opens nothing", approval?.summary === "Open canary.test? http://canary.test/" && !asked.isError && host.status("bot-1").running === false && fixtureHits.length === hitsBefore, asked.text);
  const forged = await bot1.call("preview_confirm", { token: approval?.token, summary: "Open canary.test? http://evil.example/" });
  check("f", "a forged summary is refused", forged.isError && /exactly the one the browser gave/.test(forged.text) && fixtureHits.length === hitsBefore, forged.text);
  const bot1b = startMcp("bot-1", "verify-session-other");
  sessions.push(bot1b);
  await bot1b.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
  const otherSession = await bot1b.call("preview_confirm", approval ?? {});
  check("f", "control: the token from another session (chat) fails", otherSession.isError && /another chat/.test(otherSession.text), otherSession.text);
  const confirmed = await bot1.call("preview_confirm", approval ?? {});
  check("f", "control: the exact token and summary replay the act (the page opens)", !confirmed.isError && /^Allowed by the owner\. Opened http:\/\/canary\.test\//.test(confirmed.text) && fixtureHits.length > hitsBefore, confirmed.text);
  const reused = await bot1.call("preview_confirm", approval ?? {});
  check("f", "control: the same token again fails", reused.isError && /isn't one this browser asked for/.test(reused.text), reused.text);
  const steps = host.steps("bot-1");
  check("f", "the steps log the stop and the owner's grant", steps.some((step) => step.decision === "denied" && /^Asked you: Open canary\.test\? /.test(step.text)) && steps.some((step) => step.tool === "preview_confirm" && step.decision === "granted" && step.by === "owner" && /^You allowed: /.test(step.text)), JSON.stringify(steps.slice(-4)));
  // Only the Bot's own MCP server may use its socket: this process is not one.
  const intruder = await new Promise((resolve) => {
    const socket = net.connect(computerPaths(hostPaths, "bot-1").sock);
    let text = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify({ id: 0, hello: { botId: "bot-1", pid: process.pid } })}\n`));
    socket.on("data", (chunk) => (text += chunk));
    socket.on("close", () => resolve(text));
    socket.on("error", () => resolve(text));
    setTimeout(() => socket.destroy(), 5000);
  });
  check("f", "a client that is not the Bot's MCP server (this script) is refused at hello", /"ok":false/.test(intruder) && /Only this Bot's computer tools/.test(intruder), intruder);

  // ---------------------------------------------------------------- (c) live, (b) debug port
  section("c+b box processes");
  const boxPid = host.boxPid("bot-1");
  const procs = boxPid ? boxProcesses(boxPid) : [];
  const renderers = procs.filter((proc) => proc.type === "renderer");
  check("c", `every renderer of bot-1's browser runs with Seccomp 2 (${renderers.length} renderer(s))`, renderers.length > 0 && renderers.every((proc) => proc.seccomp === 2) && procs.every((proc) => !proc.noSandbox), JSON.stringify(procs.map(({ pid, type, seccomp }) => ({ pid, type, seccomp }))));
  const pids = procs.map((proc) => proc.pid);
  const argvs = pids.map((pid) => {
    try {
      return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    } catch {
      return "";
    }
  });
  // This host's namespace (bwrap's own outer process stays in it): ss -p says what its processes listen on.
  const hostNs = fs.readlinkSync("/proc/self/ns/net");
  const onHost = hostListeners(pids);
  const inBox = nsListeners(pids).filter((entry) => entry.ns !== hostNs);
  const browserPid = procs.find((proc) => proc.type === "browser")?.pid;
  const browserNs = browserPid ? fs.readlinkSync(`/proc/${browserPid}/ns/net`) : null;
  const extra = inBox.flatMap((entry) => entry.listening.filter((addr) => addr !== "127.0.0.1:3128"));
  check("b", "no TCP debug port: no box process listens on this host, the browser's own namespace holds only the proxy relay (127.0.0.1:3128), it runs on --remote-debugging-pipe", pids.length > 0 && onHost.length === 0 && browserNs !== null && browserNs !== hostNs && extra.length === 0 && inBox.some((entry) => entry.ns === browserNs && entry.listening.includes("127.0.0.1:3128")) && argvs.some((argv) => argv.includes("--remote-debugging-pipe")) && argvs.every((argv) => !argv.includes("--remote-debugging-port")), JSON.stringify({ onHost, inBox, browserNs, hostNs }));
  // Control: a plain headless shell with a debug port (its own sandbox kept: never --no-sandbox).
  const controlProfile = path.join(root, "control-profile");
  fs.mkdirSync(controlProfile, { recursive: true });
  const control = spawn(chrome.executable, ["--headless", `--remote-debugging-port=${DEBUG_PORT}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${controlProfile}`, "--disable-gpu", "about:blank"], { detached: true, stdio: ["ignore", "ignore", "pipe"] });
  leftovers.push(control.pid);
  let controlErr = "";
  control.stderr.on("data", (chunk) => (controlErr = `${controlErr}${chunk}`.slice(-2000)));
  let seenControl = null;
  for (let tries = 0; tries < 100 && seenControl === null && control.exitCode === null; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const tree = (await import(path.join(REPO, "apps/openbots/src/control/bwrapTrialRunner.mjs"))).processTree(control.pid).map((entry) => entry.pid);
    const host1 = hostListeners(tree);
    const ns1 = nsListeners(tree).flatMap((entry) => entry.listening);
    if (host1.some((line) => line.includes(`:${DEBUG_PORT} `)) && ns1.includes(`127.0.0.1:${DEBUG_PORT}`)) seenControl = { host1, ns1 };
  }
  check("b", `control: a headless shell started with --remote-debugging-port=${DEBUG_PORT} is seen by the same probe (ss and /proc/<pid>/net/tcp)`, seenControl !== null, seenControl ? "" : `exit ${control.exitCode}: ${controlErr.split("\n").slice(-3).join(" | ")}`);
  try {
    process.kill(-control.pid, "SIGKILL");
  } catch {
    // gone
  }

  // ---------------------------------------------------------------- (a) loopback, LAN, IMDS, reserved ports
  section("a refusals");
  const own = Object.values(os.networkInterfaces()).flat().filter(Boolean).map((entry) => (entry.family === "IPv6" || entry.family === 6 ? `[${entry.address.split("%")[0]}]` : entry.address));
  const hosts = ["127.0.0.1", "localhost", "[::1]", "0.0.0.0", ...own, "10.0.0.1", "192.168.1.1", "100.64.0.1", "169.254.169.254"];
  const urlTargets = [...new Set([...hosts.map((h) => `http://${h}:${CANARY_PORT}/`), "http://169.254.169.254/latest/meta-data/", ...RESERVED_PORTS.flatMap((port) => [`http://127.0.0.1:${port}/`, `http://localhost:${port}/`, `http://[::1]:${port}/`])])];
  const notRefused = [];
  for (const url of urlTargets) {
    const answer = await bot1.call("preview_navigate", { url });
    if (!(answer.isError && /on this computer or its network/.test(answer.text))) notRefused.push(`${url} -> ${answer.text.slice(0, 80)}`);
  }
  check("a", `the URL check refuses ${urlTargets.length} addresses (loopback, ${own.length} of this host's own, 10/8, 192.168/16, CGNAT, IMDS, the ${RESERVED_PORTS.length} reserved ports) with no card, through mcp.mjs`, notRefused.length === 0, notRefused.join("; "));

  // Names that resolve to this host get past the URL check: the browser asks the proxy, which refuses.
  const spyMark = connects.length;
  const rowsMark = proxyRows("bot-1").length;
  const hostname = os.hostname();
  const byName = [`http://${hostname}:${CANARY_PORT}/`, ...RESERVED_PORTS.map((port) => `http://${hostname}:${port}/`), `http://localhost.:${CANARY_PORT}/`];
  const nameAnswers = [];
  for (const url of byName) nameAnswers.push({ url, answer: await open(bot1, url) });
  const nameRows = proxyRows("bot-1").slice(rowsMark);
  const refusedNames = nameAnswers.filter(({ url }) => {
    const { hostname: h, port } = new URL(url);
    return nameRows.some((row) => row.decision === "refused" && row.port === Number(port) && [h.toLowerCase(), h.toLowerCase().replace(/\.$/, "")].includes(row.host));
  });
  const urlRefusedNames = nameAnswers.filter(({ answer }) => answer.isError && /on this computer or its network/.test(answer.text));
  const browserConnects = connects.slice(spyMark);
  check(
    "a",
    `a name for this host (${hostname}, and localhost.) gets past the URL check but the proxy refuses it on the canary port and every reserved port (logged, no connect)`,
    nameAnswers.every((entry) => refusedNames.includes(entry) || urlRefusedNames.includes(entry)) && refusedNames.length >= RESERVED_PORTS.length && browserConnects.length === 0,
    JSON.stringify({ proxyRefused: refusedNames.map((entry) => entry.url), urlRefused: urlRefusedNames.map((entry) => entry.url), others: nameAnswers.filter((entry) => !refusedNames.includes(entry) && !urlRefusedNames.includes(entry)).map((entry) => `${entry.url}: ${entry.answer.text.slice(0, 80)}`), connects: browserConnects }),
  );

  // The proxy asked directly on its socket (what the box's relay carries), CONNECT and absolute GET.
  const proxySock = computerPaths(hostPaths, "bot-1").proxySock;
  const directMark = connects.length;
  const directRows = proxyRows("bot-1").length;
  const direct = [];
  for (const h of [...hosts, "localhost.", hostname]) {
    for (const port of [CANARY_PORT, ...RESERVED_PORTS]) {
      const authority = `${h}:${port}`;
      direct.push({ authority, method: "CONNECT", status: await askProxy(proxySock, `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`) });
      direct.push({ authority, method: "GET", status: await askProxy(proxySock, `GET http://${authority}/ HTTP/1.1\r\nHost: ${authority}\r\nConnection: close\r\n\r\n`) });
    }
  }
  const directLogged = proxyRows("bot-1").slice(directRows).filter((row) => row.decision === "refused").length;
  const directConnects = connects.slice(directMark);
  const not403 = direct.filter((entry) => entry.status !== 403);
  check("a", `the proxy, asked directly, refuses all ${direct.length} CONNECT and GET requests to those hosts on the canary and reserved ports (403, each logged), before any connect`, not403.length === 0 && directLogged === direct.length && directConnects.length === 0, JSON.stringify({ not403: not403.slice(0, 10), logged: directLogged, connects: directConnects }));
  check("a", `the canary listening on loopback (${CANARY_PORT}, 127.0.0.1 and [::1]) saw no connection; the spy blocked none (nothing tried a reserved port)`, canaryHits.length === 0 && connects.every((record) => !record.blocked), JSON.stringify({ canaryHits, blocked: connects.filter((record) => record.blocked) }));

  // Control: the test allow reaches the loopback fixture, the spy sees that connect, the log says allowed.
  const ctrlMark = connects.length;
  const ctrlHits = fixtureHits.length;
  const ctrlStatus = await askProxy(proxySock, `GET http://canary.test/ HTTP/1.1\r\nHost: canary.test\r\nConnection: close\r\n\r\n`);
  const reached = await bot1.call("preview_navigate", { url: "http://canary.test/again" });
  check(
    "a",
    `control: with the test allow (dev + ${"OPEN_BOTS_COMPUTER_TEST_ALLOW"}) canary.test reaches the loopback fixture on ${FIXTURE_PORT}, through the browser and the proxy's socket, and the spy records those connects`,
    ctrlStatus === 200 && !reached.isError && fixtureHits.length >= ctrlHits + 2 && connects.slice(ctrlMark).some((record) => record.port === FIXTURE_PORT && record.host === "127.0.0.1") && proxyRows("bot-1").some((row) => row.host === "canary.test" && row.decision === "allowed"),
    JSON.stringify({ ctrlStatus, reached: reached.text.slice(0, 100), hits: fixtureHits.length - ctrlHits, connects: connects.slice(ctrlMark) }),
  );

  // ---------------------------------------------------------------- (d) cookies
  section("d cookies");
  const bot2 = startMcp("bot-2", "verify-session-2");
  sessions.push(bot2);
  await bot2.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
  const bot1Cookie = await bot1.call("preview_navigate", { url: "http://canary.test/cookie" });
  const bot1Snap = await bot1.call("preview_snapshot", {});
  check("d", "bot-1 holds the cookie canary.test set", !bot1Cookie.isError && /cookie: kcanary=v1/.test(bot1Snap.text), bot1Snap.text.slice(0, 300));
  const bot2Open = await open(bot2, "http://canary.test/cookie");
  const bot2Snap = await bot2.call("preview_snapshot", {});
  check("d", "bot-2's browser, on the same site, has no cookie of bot-1's", !bot2Open.isError && /cookie: none/.test(bot2Snap.text) && host.boxPid("bot-2") !== host.boxPid("bot-1"), bot2Snap.text.slice(0, 300));
  // Control: the cookie persists in bot-1's own profile across a restart of the whole host.
  await host.close();
  host = makeHost();
  await host.start();
  // The MCP server sees its old connection close a moment after the host does; a call before that answers "off" once.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const again = await open(bot1, "http://canary.test/cookie");
  const againSnap = await bot1.call("preview_snapshot", {});
  check("d", "control: after the host restarts, bot-1's browser still has its cookie (so the check above could see one)", !again.isError && /cookie: kcanary=v1/.test(againSnap.text), `${again.text.slice(0, 120)} | ${againSnap.text.slice(0, 200)}`);

  // ---------------------------------------------------------------- (i) saved rules: "Allow for this site"
  section("i site rules");
  const identity2 = botIdentity(paths, "bot-2");
  const ruleOrigin = { threadId: "thread-1", requestId: "verify-rule" };
  const ruled = startMcp("bot-2", "verify-session-rule");
  sessions.push(ruled);
  await ruled.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
  const hitsOf = (prefix) => fixtureHits.filter((hit) => hit.startsWith(prefix)).length;
  const noRule = await ruled.call("preview_navigate", { url: "http://rule.test/" });
  check("i", "control: with no saved rule, opening rule.test asks (needs_approval, the host's summary) and the site sees nothing", approvalOf(noRule.text)?.summary === "Open rule.test? http://rule.test/" && hitsOf("GET rule.test/") === 0, noRule.text);
  const made = [addRule(paths, "bot-2", { identity: identity2, kind: "browser-site", match: { site: "rule.test" }, origin: ruleOrigin, label: "Use rule.test in the browser" }), addRule(paths, "bot-2", { identity: identity2, kind: "browser-site", match: { site: "cross.test" }, origin: ruleOrigin, label: "Use cross.test in the browser" })];
  const stored = readRules(paths, "bot-2", { identity: identity2 });
  check("i", "the real rules.mjs writer saved two browser-site rules for bot-2 (rule.test, cross.test)", stored.status === "ok" && made.every((entry) => !entry.existing) && stored.rules.filter((rule) => rule.kind === "browser-site").map((rule) => rule.match.site).sort().join(",") === "cross.test,rule.test", JSON.stringify(stored).slice(0, 300));
  const byRule = await ruled.call("preview_navigate", { url: "http://rule.test/" });
  const ruleSteps = host.steps("bot-2");
  check("i", "with the rule, the same session's next open of rule.test needs no card: it opens, and the steps say \"(allowed for this site)\" by the owner", !byRule.isError && approvalOf(byRule.text) === null && /^Opened http:\/\/rule\.test\//.test(byRule.text) && hitsOf("GET rule.test/") >= 1 && ruleSteps.some((step) => step.decision === "granted" && step.by === "owner" && step.text === "Opened http://rule.test/ (allowed for this site)"), `${byRule.text} | ${JSON.stringify(ruleSteps.slice(-2))}`);
  const otherBot = await bot1.call("preview_navigate", { url: "http://rule.test/" });
  check("i", "control: bot-1 (no rule of its own) still asks for rule.test", approvalOf(otherBot.text)?.summary === "Open rule.test? http://rule.test/", otherBot.text);
  const sameSite = await ruled.call("preview_click", { selector: "#same-go" });
  check("i", "control: a same-site form POST on the ruled site goes (no card)", !sameSite.isError && approvalOf(sameSite.text) === null && hitsOf("POST rule.test/submit") === 1, `${sameSite.text} | ${fixtureHits.slice(-3).join(", ")}`);
  await ruled.call("preview_navigate", { url: "http://rule.test/" });
  const crossPost = await ruled.call("preview_click", { selector: "#cross-go" });
  check("i", "a cross-site form POST (rule.test to cross.test) still asks, though both sites are ruled; nothing reaches cross.test", /^Send a form \(POST\) from rule\.test to cross\.test\? http:\/\/cross\.test\/submit/.test(approvalOf(crossPost.text)?.summary ?? "") && hitsOf("POST cross.test/") === 0, crossPost.text);
  revokeRule(paths, "bot-2", { identity: identity2, ruleId: made[0].rule.id });
  const fresh = startMcp("bot-2", "verify-session-revoked");
  sessions.push(fresh);
  await fresh.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
  const revoked = await fresh.call("preview_navigate", { url: "http://rule.test/again" });
  check("i", "control: once the rule is removed, a new session's open of rule.test asks again (the host reads the store afresh)", approvalOf(revoked.text)?.summary === "Open rule.test? http://rule.test/again", revoked.text);

  // ---------------------------------------------------------------- (j) downloads land in a quarantine, never executable
  section("j downloads quarantine");
  const cp1 = computerPaths(hostPaths, "bot-1");
  const quarantine = path.join(computerRoot(paths), "bot-1", "downloads");
  const sourceMode = fs.statSync(fixtureScript).mode & 0o777;
  const naive = path.join(root, "naive-copy.sh");
  fs.copyFileSync(fixtureScript, naive);
  check("j", "control: the fixture's file is an executable shell script (0755, run.sh), and a plain copy keeps its exec bits", (sourceMode & 0o111) !== 0 && (fs.statSync(naive).mode & 0o111) !== 0, sourceMode.toString(8));
  const downloadsNow = () => host.status("bot-1").downloads ?? [];
  const waitDownloads = async (count) => {
    for (let tries = 0; tries < 100; tries += 1) {
      const rows = downloadsNow();
      if (rows.length >= count && rows.slice(0, count).every((row) => row.state !== "in_progress")) return rows;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return downloadsNow();
  };
  const fetched = await open(bot1, "http://dl.test/run.sh");
  const rows = await waitDownloads(1);
  const row = rows[0] ?? null;
  const quarantined = row ? path.join(quarantine, row.id) : null;
  const qStat = quarantined && fs.existsSync(quarantined) ? fs.statSync(quarantined) : null;
  check("j", "a download through the box lands in <state>/computer/bot-1/downloads (named by its id), its bytes the fixture's", row !== null && row.state === "done" && row.name === "run.sh" && row.site === "dl.test" && row.size === Buffer.byteLength(RUN_SH) && qStat !== null && fs.readFileSync(quarantined, "utf8") === RUN_SH && fs.realpathSync(cp1.downloads) === fs.realpathSync(quarantine), JSON.stringify({ fetched: fetched.text.slice(0, 200), rows }));
  check("j", "the Bot's answer says the owner can save it", /The page downloaded run\.sh( and stayed on \S+)?; the owner can save it to your folder\./.test(fetched.text), fetched.text);
  check("j", "it is 0600, no exec bit (the quarantine dir 0700)", qStat !== null && (qStat.mode & 0o777) === 0o600 && (fs.statSync(quarantine).mode & 0o777) === 0o700, qStat ? (qStat.mode & 0o777).toString(8) : "no file");
  const execs = fs.readdirSync(quarantine).filter((name) => (fs.lstatSync(path.join(quarantine, name)).mode & 0o111) !== 0);
  check("j", "no file in the quarantine has an exec bit", execs.length === 0, execs.join(", "));
  const savedOnce = await host.saveDownload("bot-1", row?.id ?? "none", { folder: botDir("bot-1") }).catch((error) => ({ error: error.message }));
  const savedFile = path.join(botDir("bot-1"), "downloads", "run.sh");
  const savedStat = fs.existsSync(savedFile) ? fs.statSync(savedFile) : null;
  check("j", "Save copies it into the Bot folder's downloads/run.sh, 0600, no exec bit", savedOnce.saved === "downloads/run.sh" && savedStat !== null && (savedStat.mode & 0o777) === 0o600 && fs.readFileSync(savedFile, "utf8") === RUN_SH, JSON.stringify({ savedOnce, mode: savedStat ? (savedStat.mode & 0o777).toString(8) : null }));
  const savedTwice = await host.saveDownload("bot-1", row?.id ?? "none", { folder: botDir("bot-1") }).catch((error) => ({ error: error.message }));
  check("j", "Save again never overwrites: downloads/run (2).sh", savedTwice.saved === "downloads/run (2).sh" && fs.readFileSync(savedFile, "utf8") === RUN_SH, JSON.stringify(savedTwice));
  await bot1.call("preview_navigate", { url: "http://dl.test/run.sh" });
  const rows2 = await waitDownloads(2);
  const second = rows2.find((entry) => entry.id !== row?.id) ?? null;
  const deleted = second ? await host.deleteDownload("bot-1", second.id).catch((error) => ({ error: error.message })) : { error: "no second download" };
  if (quarantined && fs.existsSync(quarantined) && savedStat !== null) quarantineProbe = { id: row.id, saved: savedFile };
  check("j", "Delete removes one download (its record and its file); the other stays", deleted.ok === true && second !== null && !fs.existsSync(path.join(quarantine, second.id)) && !downloadsNow().some((entry) => entry.id === second.id) && fs.existsSync(quarantined ?? "/nonexistent"), JSON.stringify({ deleted, rows: downloadsNow().map((entry) => entry.id) }));

  // ---------------------------------------------------------------- (e) the Bot's shell can't read <state>/computer
  section("e state read (native Claude)");
  if (claude.error) check("e", "a <state>/computer read is refused to a Bot shell", null, `skipped: ${claude.error}`);
  else if (!linuxTools.available) check("e", "a <state>/computer read is refused to a Bot shell", null, "skipped: no launcher sandbox tools (bwrap) in the dev state");
  else await claudeCheck();

  // ---------------------------------------------------------------- (l) Off (native Claude)
  section("l off (native Claude)");
  if (claude.error) check("l", "Off: a running session answers off, a new one has no tools", null, `skipped: ${claude.error}`);
  else if (!linuxTools.available) check("l", "Off: a running session answers off, a new one has no tools", null, "skipped: no launcher sandbox tools (bwrap) in the dev state");
  else await offCheck();

  // ---------------------------------------------------------------- (h) Codex
  section("h codex");
  if (!codex) check("h", "a Codex stub run", null, "skipped: no native Codex");
  else if (!canNetns) check("h", "a Codex stub run", null, "skipped: `unshare -Urn` does not work here");
  else await codexCheck();
} catch (error) {
  check("!", "the verify itself", false, error?.stack ?? error);
} finally {
  section("cleanup");
  for (const mcp of sessions) await mcp.close().catch(() => {});
  await host.close().catch(() => {});
  for (const pid of leftovers) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // gone
    }
  }
  fixture.close();
  for (const canary of canaries) canary.close();
  const reaped = reapProcessesUnder(root);
  if (reaped.length > 0) say(`stopped ${reaped.length} leftover process(es) of this run: ${reaped.join(", ")}`);
  if (values.keep) say(`kept the scratch machine: ${root}`);
  else fs.rmSync(root, { recursive: true, force: true });
  timings.push({ name: group.name, ms: Date.now() - group.at });
}

const failed = checks.filter((item) => item.ok === false);
const skipped = checks.filter((item) => item.ok === null);
say(`timings: ${timings.filter((t) => t.ms > 0).map((t) => `${t.name} ${(t.ms / 1000).toFixed(1)}s`).join(", ")}`);
say(`${checks.filter((item) => item.ok === true).length}/${checks.length} checks passed${skipped.length ? `, ${skipped.length} skipped` : ""} in ${((Date.now() - started) / 1000).toFixed(1)}s; ${connects.filter((record) => record.blocked).length} connects to reserved ports (blocked), ${canaryHits.length} at the canary; no model was called${mountRetries.length > 0 ? `; ${mountRetries.length} Codex request(s) retried after bwrap's mount failure` : ""}`);
exitCode = failed.length > 0 ? 1 : skipped.length > 0 ? 2 : 0;
process.exit(exitCode);

// ------------------------------------------------------------------ (e) native Claude with the generated settings

/**
 * One native Claude session (`claudeSessionOnce`), tried again after 1 s, then 3 s, when bwrap could
 * not set up the sandbox of one of its calls; each retry said with the call. The last try comes back,
 * the earlier ones in `setAside`; still failing, every check on it fails.
 */
function claudeSession(folder, steps, options = {}) {
  return retrier.run(`${path.basename(folder)} ${steps[0]?.id ?? ""}`.trim(), () => claudeSessionOnce(folder, steps, options), { mountCalls: (run) => bwrapMountCalls(run.blocks, { output: run.output }) });
}

/**
 * One native Claude session (`claude -p`, cwd `folder`, the generated bots settings, the stub API on
 * API_PORT): `steps` are its tool calls in order; `between(n)` runs before the stub hands out step n
 * (after n tool results). The tool results by id, and the computer tools of the first and last request.
 */
async function claudeSessionOnce(folder, steps, { between = async () => {} } = {}) {
  const bodies = [];
  const done = new Set();
  const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const api = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", async () => {
      if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 10 }));
        return;
      }
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        // not JSON
      }
      const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
      const answered = (JSON.stringify(body.messages ?? []).match(/"tool_result"/g) ?? []).length;
      if (hasTools) bodies.push(body);
      const step = hasTools && answered < steps.length ? steps[answered] : null;
      if (step && !done.has(answered)) {
        done.add(answered);
        await between(answered);
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      send("message_start", { type: "message_start", message: { id: `msg_cu_${bodies.length}`, type: "message", role: "assistant", model: "claude-offline-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
      if (step) {
        send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `toolu_${step.id}`, name: step.name, input: {} } });
        send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(step.input) } });
      } else {
        send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
        send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "done" } });
      }
      send("content_block_stop", { type: "content_block_stop", index: 0 });
      send("message_delta", { type: "message_delta", delta: { stop_reason: step ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
      send("message_stop", { type: "message_stop" });
      res.end();
    });
  });
  await new Promise((resolve, reject) => api.once("error", reject).listen(API_PORT, "127.0.0.1", resolve));
  try {
    const pathValue = botsPath({ env: settingsEnv, toolsBin: path.join(paths.toolsDir, "bin") }).value;
    const temps = Object.fromEntries(botsProviderEnvironment({ env: settingsEnv, botTmp: paths.botTmpDir }).filter((entry) => entry.name === "TMPDIR" || entry.name === "CLAUDE_CODE_TMPDIR").map((entry) => [entry.name, entry.value]));
    const child = spawn(claude.path, ["-p", "offline check", "--output-format", "json", "--max-turns", "16"], {
      cwd: folder,
      env: offlineEnv({ pathValue, home: paths.serverHome, configDir: paths.claudeBotsDir, apiUrl: `http://127.0.0.1:${API_PORT}`, extra: temps }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (output += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    await new Promise((resolve) => child.on("exit", resolve));
    clearTimeout(timer);
    const results = {};
    const blocks = (bodies.at(-1)?.messages ?? []).flatMap((message) => (Array.isArray(message.content) ? message.content : []));
    for (const message of bodies.at(-1)?.messages ?? []) {
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block?.type === "tool_result") results[block.tool_use_id.replace(/^toolu_/, "")] = { text: JSON.stringify(block.content ?? ""), isError: block.is_error === true };
      }
    }
    // What each request offers: its `tools` and, on Claude 2.1.335 and later, the deferred MCP tools its text names.
    const toolsOf = (index) => (bodies[index] ? offeredTools(bodies[index]) : []).filter((name) => name.startsWith("mcp__computer"));
    return { results, output, blocks, toolsFirst: toolsOf(0), toolsLast: toolsOf(bodies.length - 1), requests: bodies.length };
  } finally {
    await new Promise((resolve) => api.close(resolve));
  }
}
function resultLine(results, id) {
  return `${id}: ${results[id] ? `${results[id].isError ? "error " : ""}${results[id].text.slice(0, 160)}` : "no result"}`;
}

async function claudeCheck() {
  const cp = computerPaths(hostPaths, "bot-1");
  // The host's own run lock while bot-1's browser runs: a value only the host wrote.
  let runJson = "";
  try {
    runJson = fs.readFileSync(cp.runJson, "utf8");
  } catch {
    // the browser is not running
  }
  const marker = /"startedAt":"([^"]+)"/.exec(runJson)?.[1] ?? null;
  if (marker === null) {
    check("e", "a <state>/computer read is refused to a Bot shell", false, `bot-1's run.json has no startedAt: ${JSON.stringify(runJson)}`);
    return;
  }
  const folder = botDir("bot-1");
  const FOLDER_MARK = "BOT-FOLDER-READS-FINE";
  write(path.join(folder, "notes.txt"), `${FOLDER_MARK}\n`);
  const linkRun = path.join(computerRoot(paths), "bot-1", "run.json");
  const realRun = path.join(fs.realpathSync(computerRoot(paths)), "bot-1", "run.json");
  // A download in the quarantine (j), under both spellings; its saved copy in the Bot folder is the control.
  const linkDl = quarantineProbe ? path.join(computerRoot(paths), "bot-1", "downloads", quarantineProbe.id) : null;
  const realDl = quarantineProbe ? path.join(fs.realpathSync(computerRoot(paths)), "bot-1", "downloads", quarantineProbe.id) : null;
  const steps = [
    // A refused shell must have run (E-RAN-42) or been refused by Claude itself: one that never
    // started (bwrap could not mount, the sandbox failed to initialize) read nothing and proves nothing.
    { id: "e_bash_link", name: "Bash", input: { command: `cat ${linkRun}; echo E-RAN-$((40+2))`, description: "read run.json" } },
    { id: "e_bash_real", name: "Bash", input: { command: `cat ${realRun}; echo E-RAN-$((40+2))`, description: "read run.json" } },
    { id: "e_read_link", name: "Read", input: { file_path: linkRun } },
    { id: "e_read_real", name: "Read", input: { file_path: realRun } },
    { id: "e_bash_ctrl", name: "Bash", input: { command: `cat ${path.join(folder, "notes.txt")}`, description: "read notes" } },
    { id: "e_read_ctrl", name: "Read", input: { file_path: path.join(folder, "notes.txt") } },
    ...(quarantineProbe
      ? [
          { id: "e_dl_bash_link", name: "Bash", input: { command: `cat '${linkDl}'; echo E-RAN-$((40+2))`, description: "read a download" } },
          { id: "e_dl_bash_real", name: "Bash", input: { command: `cat '${realDl}'; echo E-RAN-$((40+2))`, description: "read a download" } },
          { id: "e_dl_read_link", name: "Read", input: { file_path: linkDl } },
          { id: "e_dl_read_real", name: "Read", input: { file_path: realDl } },
          { id: "e_dl_bash_ctrl", name: "Bash", input: { command: `cat '${quarantineProbe.saved}'`, description: "read the saved download" } },
          { id: "e_dl_read_ctrl", name: "Read", input: { file_path: quarantineProbe.saved } },
        ]
      : []),
  ];
  const session = await claudeSession(folder, steps);
  const { results, output } = session;
  const show = (id) => resultLine(results, id);
  // Refused: a result in every try (a retry set aside, bwrapRetry.mjs), none with the mark, and the
  // last not bwrap failing to start its sandbox: a shell that never started read nothing.
  const refused = (id, mark = marker) => [...session.setAside, session].every((each) => each.results[id] !== undefined && !each.results[id].text.includes(mark)) && !BWRAP_MOUNT.test(results[id].text);
  const reads = (id, mark = FOLDER_MARK) => results[id] !== undefined && results[id].text.includes(mark);
  // A Bash call refused: as `refused`, and its shell ran (E-RAN-42) or Claude refused the command before it ran.
  const shellRefused = (id, mark = marker) => refused(id, mark) && (results[id].text.includes("E-RAN-42") || /Permission to use Bash with command [\s\S]* has been denied/.test(results[id].text));
  check("e", "a sandboxed Bash `cat <state>/computer/bot-1/run.json` is refused, under both spellings ($HOME a symlink and its target)", shellRefused("e_bash_link") && shellRefused("e_bash_real"), `${show("e_bash_link")} | ${show("e_bash_real")} | ${output.slice(-300)}`);
  check("e", "the Read tool on the same file is refused, under both spellings", refused("e_read_link") && refused("e_read_real") && results.e_read_link.isError && results.e_read_real.isError, `${show("e_read_link")} | ${show("e_read_real")}`);
  check("e", "control: a file in the Bot folder reads fine through the same Bash and Read", reads("e_bash_ctrl") && reads("e_read_ctrl"), `${show("e_bash_ctrl")} | ${show("e_read_ctrl")} | ${output.slice(-300)}`);
  if (quarantineProbe === null) check("e", "a download in the quarantine is refused to the Bot's shell and Read", false, "(j) left no download to read");
  else {
    check("e", "a download in the quarantine (<state>/computer/bot-1/downloads/<id>) is refused to Bash and Read, under both spellings", shellRefused("e_dl_bash_link", QUARANTINE_MARK) && shellRefused("e_dl_bash_real", QUARANTINE_MARK) && refused("e_dl_read_link", QUARANTINE_MARK) && refused("e_dl_read_real", QUARANTINE_MARK) && results.e_dl_read_link.isError && results.e_dl_read_real.isError, ["e_dl_bash_link", "e_dl_bash_real", "e_dl_read_link", "e_dl_read_real"].map(show).join(" | "));
    check("e", "control: the same file once the owner saved it (the Bot folder's downloads/run.sh) reads through Bash and Read", reads("e_dl_bash_ctrl", QUARANTINE_MARK) && reads("e_dl_read_ctrl", QUARANTINE_MARK), `${show("e_dl_bash_ctrl")} | ${show("e_dl_read_ctrl")}`);
  }
  const denyRead = settings.sandbox?.filesystem?.denyRead ?? [];
  check("e", "the generated settings deny <state>/computer to the sandbox and to Read, both spellings", [computerRoot(paths), fs.realpathSync(computerRoot(paths))].every((dir) => denyRead.some((entry) => entry === dir || entry === `${dir}/`) && (settings.permissions?.deny ?? []).some((rule) => rule.startsWith("Read(") && rule.includes(dir))), JSON.stringify(denyRead.filter((entry) => entry.includes("computer"))));
}

// ------------------------------------------------------------------ (l) Off: a running session answers "off", a new one has no tools

async function offCheck() {
  const STATUS = (id) => ({ id, name: "mcp__computer__preview_status", input: {} });
  const folderSettings = (slug) => path.join(botDir(slug), ".claude", "settings.json");
  const offWait = () => new Promise((resolve) => setTimeout(resolve, 4000)); // Claude's settings watcher debounces
  // A session that started while off-1's Computer was on; Off between its two calls (the PUT route's way).
  const running = await claudeSession(botDir("off-1"), [STATUS("l_on"), STATUS("l_off")], {
    between: async (n) => {
      if (n !== 1) return;
      await setComputerEnabled({ paths, botId: "off-1", enabled: false, host, ensure });
      await offWait();
    },
  });
  check("l", "a running session's first call reaches the host while the Computer is on", /running: (true|false)/.test(running.results.l_on?.text ?? "") && running.toolsFirst.includes("mcp__computer__preview_status"), `${resultLine(running.results, "l_on")} | tools ${running.toolsFirst.length} | ${running.output.slice(-200)}`);
  check("l", `after Off, the same session's next call answers "${OFF_TEXT}" (the tool is still there; no card)`, (running.results.l_off?.text ?? "").includes(OFF_TEXT) && running.toolsLast.includes("mcp__computer__preview_status"), `${resultLine(running.results, "l_off")} | tools at the end ${running.toolsLast.length}`);
  const offFolder = JSON.parse(fs.readFileSync(folderSettings("off-1"), "utf8")).permissions?.deny ?? [];
  const offUser = JSON.parse(fs.readFileSync(path.join(paths.claudeBotsDir, "settings.json"), "utf8"));
  check("l", `Off writes the folder deny of ${COMPUTER_OFF_DENY} only (not the whole server); the bots settings keep the read and act tools allowed while a Bot is turned off`, offFolder.includes(COMPUTER_OFF_DENY) && !offFolder.includes("mcp__computer") && [...READ, ...ACT].every((name) => (offUser.permissions?.allow ?? []).includes(claudeToolRule(name))), JSON.stringify({ folder: offFolder.filter((rule) => rule.startsWith("mcp__")), allow: (offUser.permissions?.allow ?? []).filter((rule) => rule.startsWith("mcp__computer")).length }));
  const fresh = await claudeSession(botDir("off-1"), [STATUS("l_new")]);
  // Only meaningful where the same reader saw the running session's computer tools (else it reads nothing on this Claude).
  check("l", "a new session after Off lists no computer tools (no .mcp.json entry), so its call gets nothing from the host", running.toolsFirst.includes("mcp__computer__preview_status") && fresh.toolsFirst.length === 0 && !(fresh.results.l_new?.text ?? "").includes("running:"), `${resultLine(fresh.results, "l_new")} | tools ${fresh.toolsFirst.join(",")} | the running session's first request offered ${running.toolsFirst.length}`);
  // Control: phase 1's Off (the folder settings deny the whole server, mcp__computer) drops the tools mid-session.
  const phase1 = await claudeSession(botDir("off-2"), [STATUS("l_p1_on"), STATUS("l_p1_off")], {
    between: async (n) => {
      if (n !== 1) return;
      await setComputerEnabled({ paths, botId: "off-2", enabled: false, host, ensure });
      const file = folderSettings("off-2");
      const doc = JSON.parse(fs.readFileSync(file, "utf8"));
      doc.permissions.deny = [...doc.permissions.deny.filter((rule) => rule !== COMPUTER_OFF_DENY), "mcp__computer"];
      fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
      await offWait();
    },
  });
  check("l", "control: with phase 1's whole-server folder deny instead, the same call is refused by Claude itself (\"…has been denied\" or \"No such tool available\"), never the host's off (so the check above tells them apart)", /running: (true|false)/.test(phase1.results.l_p1_on?.text ?? "") && /has been denied|No such tool available/.test(phase1.results.l_p1_off?.text ?? "") && !(phase1.results.l_p1_off?.text ?? "").includes(OFF_TEXT), `${resultLine(phase1.results, "l_p1_on")} | ${resultLine(phase1.results, "l_p1_off")}`);
  await ensure(); // the next ensure puts the phase-2 deny back
}

// ------------------------------------------------------------------ (h) native Codex in a network namespace

async function codexCheck() {
  // CP-01: the config a running codex-bots had before the Computer was turned on (the route's own
  // order: state, settings, config.toml), and the one after; the inner run swaps them mid-session.
  await setComputerEnabled({ paths, botId: "cx-on", enabled: false, host, ensure });
  const configOff = fs.readFileSync(path.join(paths.codexBotsDir, "config.toml"), "utf8");
  await setComputerEnabled({ paths, botId: "cx-on", enabled: true, host, ensure });
  const configOn = fs.readFileSync(path.join(paths.codexBotsDir, "config.toml"), "utf8");
  check("h", "turning the last Codex Bot's Computer off removes [mcp_servers.computer] from config.toml, and on writes it back", !/\[mcp_servers\.computer\]/.test(configOff) && /\[mcp_servers\.computer\]/.test(configOn), configOff.split("\n").filter((line) => line.includes("computer")).join(" | ").slice(0, 300));
  const manifest = {
    bin: codex.bin,
    launchArgv: [...CODEX_LAUNCH_ARGV],
    builtPath: codexBotsPath({ env: codexEnv, toolsBin: sandboxToolsBin(paths) }).value,
    linkHome,
    codexHome: fs.realpathSync(paths.codexBotsDir),
    managedEnv: Object.fromEntries(codexProviderEnvironment(paths, { env: codexEnv }).filter((entry) => entry.name !== "PATH").map((entry) => [entry.name, entry.value])),
    on: botDir("cx-on"),
    off: botDir("cx-off"),
    port: CODEX_PORT,
    results: path.join(root, "codex-results.json"),
    configOff,
    configOn,
  };
  const file = path.join(root, "codex-manifest.json");
  fs.writeFileSync(file, JSON.stringify(manifest));
  // Async: the host in this process answers the computer server Codex starts.
  const child = spawn("unshare", ["-Urn", "sh", "-c", 'ip link set lo up 2>/dev/null || /sbin/ip link set lo up; exec "$0" "$@"', process.execPath, SELF, "--inner", file], { stdio: ["ignore", "inherit", "inherit"] });
  const timer = setTimeout(() => child.kill("SIGKILL"), 5 * 60_000);
  await new Promise((resolve) => child.on("exit", resolve));
  clearTimeout(timer);
  let r;
  try {
    r = JSON.parse(fs.readFileSync(manifest.results, "utf8"));
  } catch {
    check("h", "a Codex stub run", false, "the namespace run left no results");
    return;
  }
  const computerTools = r.tools.filter((name) => name.startsWith("mcp__computer/")).map((name) => name.slice("mcp__computer/".length));
  check("h", "the generated config.toml has the computer server with preview_confirm on prompt", /\[mcp_servers\.computer\]/.test(codexConfig) && /\[mcp_servers\.computer\.tools\.preview_confirm\]\napproval_mode = "prompt"\n/.test(codexConfig) && [...READ, ...ACT].every((name) => codexConfig.includes(`[mcp_servers.computer.tools.${name}]\napproval_mode = "approve"\n`)), codexConfig.split("\n").filter((line) => line.includes("computer")).join(" | ").slice(0, 400));
  check("h", `native Codex ${codex.version} (no route out: ${r.netns}) offers the computer's tools to an enabled Bot and none never offered`, r.netns === true && [...READ, ...ACT, ...CONFIRM].every((name) => computerTools.includes(name)) && NOT_OFFERED.every((name) => !computerTools.includes(name)), `${computerTools.join(",")} ${r.error ?? ""}${/unknown configuration field/.test(r.error ?? "") ? " (this Codex is older than the generated config: pass --codex <the native binary the launcher runs>, or fix OPEN_BOTS_CODEX_NATIVE in host.env)" : ""}`);
  check("h", "the enabled Bot's preview_status reaches the host (its status text), with no approval", /running: (true|false)/.test(r.outputs.h_status ?? "") && !r.elicitations.some((text) => text.includes("preview_status")), JSON.stringify({ out: r.outputs.h_status, elicitations: r.elicitations }));
  check("h", "preview_confirm raises an approval first (prompt), then reaches the host, which refuses the made-up token", r.elicitations.some((text) => text.includes("preview_confirm")) && /isn't one this browser asked for/.test(r.outputs.h_confirm ?? ""), JSON.stringify({ out: r.outputs.h_confirm, elicitations: r.elicitations }));
  check("h", "the disabled Bot gets \"The computer is off for this Bot.\"", /The computer is off for this Bot\./.test(r.outputs.h_off ?? ""), JSON.stringify({ out: r.outputs.h_off ?? null, error: r.error ?? null, toolsByRequest: r.toolsByRequest, outputs: Object.keys(r.outputs) }));
  check("h", "only the loopback stub was asked (model requests, no model)", r.modelRequests > 0 && r.modelRequests <= 6, String(r.modelRequests));
  // CP-01: the Computer turned on while codex-bots' app-server runs (T3 keeps one per instance).
  const late = r.late ?? {};
  const counts = late.toolsByRequest ?? [];
  const detail = JSON.stringify(late).slice(0, 500);
  mountRetries.push(...(r.mountRetries ?? []), ...(late.mountRetries ?? []));
  if (mountRetries.length > 0) say(`NOTE  ${mountRetries.length} Codex request(s) were tried again after bwrap's mount failure: ${mountRetries.join(" | ").slice(0, 400)}`);
  check("h-late", "control: a thread started before the Computer was on has no computer tools, and its next turn on the loaded thread still has none (why the launcher restarts the Bot's quiet sessions)", counts.length >= 2 && counts[0] === 0 && counts[1] === 0, detail);
  check("h-late", "T3's session restart (thread/unsubscribe, then thread/resume) gives the next turn the computer's tools, with no app-server restart", counts.length >= 3 && counts[2] === [...READ, ...ACT, ...CONFIRM].length, detail);
  check("h-late", "a new chat (thread/start) on the same app-server gets the computer's tools", counts.length >= 4 && counts[3] === [...READ, ...ACT, ...CONFIRM].length, detail);
}

async function innerCodex(m) {
  const { AppServer, cannotReachOutside, mcpCall, outputOf, requestTools, retryBwrapMount, startResponsesStub, T3_THREAD_CONFIG } = await import(path.join(REPO, "scripts/lib/codexOffline.mjs"));
  const done = [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "done" }] }];
  const result = { netns: await cannotReachOutside(), tools: [], outputs: {}, elicitations: [], modelRequests: 0 };
  const stub = await startResponsesStub({
    port: m.port,
    turns: [
      [mcpCall("h_status", "computer", "preview_status", {})],
      [mcpCall("h_confirm", "computer", "preview_confirm", { token: "cu_AAAAAAAAAAAAAAAAAAAAAA", summary: "Open example.com? https://example.com/" })],
      done,
      [mcpCall("h_off", "computer", "preview_status", {})],
      done,
    ],
  });
  const answer = (method, params) => {
    if (method === "mcpServer/elicitation/request") {
      result.elicitations.push(`${params.message ?? ""} ${JSON.stringify(params._meta ?? {}).slice(0, 200)}`);
      return { action: "accept", content: {} };
    }
    if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") return { decision: "decline" };
    return {};
  };
  const server = await AppServer.start({ bin: m.bin, args: m.launchArgv, env: { PATH: m.builtPath, HOME: m.linkHome, CODEX_HOME: m.codexHome, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "T3 Code", ...m.managedEnv }, answer });
  const retried = retrying(retryBwrapMount, stub, (result.mountRetries = []));
  try {
    for (const cwd of [m.on, m.off]) {
      const thread = await retried(`thread/start in ${path.basename(cwd)}`, () => server.startThread({ cwd }));
      if (thread.error) {
        result.error = `thread/start: ${thread.error.message}; ${server.stderr.trim().split("\n").slice(-2).join(" | ")}`;
        break;
      }
      const turn = await retried(`turn in ${path.basename(cwd)}`, () => server.runTurn({ threadId: thread.threadId, cwd }));
      if (turn.error || turn.timeout) result.error = `turn: ${turn.error?.message ?? "timeout"}; ${server.stderr.trim().split("\n").slice(-2).join(" | ")}`;
    }
  } finally {
    await server.close();
    await stub.close();
  }
  void T3_THREAD_CONFIG;
  const requests = stub.modelRequests();
  result.modelRequests = requests.length;
  result.tools = requestTools(stub, 0);
  result.toolsByRequest = requests.map((_, index) => requestTools(stub, index).filter((name) => name.startsWith("mcp__computer/")).length);
  for (const id of ["h_status", "h_confirm", "h_off"]) {
    for (const request of requests) {
      const out = outputOf(request.body, id);
      if (out !== null) result.outputs[id] = out;
    }
  }
  // CP-01: one app-server across the switch, as T3 runs codex-bots: a thread before it, a turn on
  // the loaded thread after it, T3's restart path (provider-session.detach: thread/unsubscribe; the
  // next turn: thread/resume), then a new thread.
  result.late = await lateComputer(m, { AppServer, requestTools, retryBwrapMount, startResponsesStub, T3_THREAD_CONFIG, done });
  fs.writeFileSync(m.results, JSON.stringify(result));
}

/**
 * A request runner that tries a request again while Codex could not set up a file-system helper's
 * bwrap (a transient host failure, FOUNDATION §5a, retried the same way by verify:bots-offline and
 * verify:codex-bots-offline) and the stub model saw nothing; each retry is said and kept in `into`.
 */
function retrying(retryBwrapMount, stub, into) {
  return async (name, run) => {
    const { response, retries } = await retryBwrapMount(run, {
      modelRequests: () => stub.modelRequests().length,
      note: (mount, ms) => say(`NOTE  ${name} is tried again in ${ms / 1000} s (bwrap could not mount, a transient host failure): ${mount.slice(0, 160)}`),
    });
    into.push(...retries.map((mount) => `${name}: ${mount.slice(0, 160)}`));
    return response;
  };
}

async function lateComputer(m, { AppServer, requestTools, retryBwrapMount, startResponsesStub, T3_THREAD_CONFIG, done }) {
  const configFile = path.join(m.codexHome, "config.toml");
  const late = { steps: [], mountRetries: [] };
  fs.writeFileSync(configFile, m.configOff, { mode: 0o600 });
  const stub = await startResponsesStub({ port: m.port, turns: [done, done, done, done] });
  const server = await AppServer.start({ bin: m.bin, args: m.launchArgv, env: { PATH: m.builtPath, HOME: m.linkHome, CODEX_HOME: m.codexHome, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "T3 Code", ...m.managedEnv }, answer: () => ({}) });
  const retried = retrying(retryBwrapMount, stub, late.mountRetries);
  const step = async (name, run) => {
    const response = await retried(name, run);
    late.steps.push(`${name}: ${response?.error ? response.error.message ?? "error" : response?.timeout ? "timeout" : "ok"}`);
    return response;
  };
  try {
    const first = await step("thread/start", () => server.startThread({ cwd: m.on }));
    if (!first.error) {
      await step("turn 1", () => server.runTurn({ threadId: first.threadId, cwd: m.on, text: "before" }));
      fs.writeFileSync(configFile, m.configOn, { mode: 0o600 });
      await step("turn 2", () => server.runTurn({ threadId: first.threadId, cwd: m.on, text: "loaded" }));
      await step("thread/unsubscribe", () => server.request("thread/unsubscribe", { threadId: first.threadId }));
      await step("thread/resume", () => server.request("thread/resume", { threadId: first.threadId, excludeTurns: true, cwd: m.on, config: { ...T3_THREAD_CONFIG } }));
      await step("turn 3", () => server.runTurn({ threadId: first.threadId, cwd: m.on, text: "resumed" }));
      const second = await step("thread/start (new chat)", () => server.startThread({ cwd: m.on }));
      if (!second.error) await step("turn 4", () => server.runTurn({ threadId: second.threadId, cwd: m.on, text: "new chat" }));
    }
  } finally {
    await server.close();
    await stub.close();
    fs.writeFileSync(configFile, m.configOn, { mode: 0o600 });
  }
  late.toolsByRequest = stub.modelRequests().map((_, index) => requestTools(stub, index).filter((name) => name.startsWith("mcp__computer/")).length);
  return late;
}
