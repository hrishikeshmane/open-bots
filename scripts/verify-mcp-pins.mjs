#!/usr/bin/env node
// `npm run verify:mcp-pins [-- --claude <native binary>]`: proves, OFFLINE, that the MCP pins the bots
// settings write while connectors are installed (botsSettings.managedRules → buildBotsSettings)
// do what CONNECTORS.md says on the installed Claude Code, before any Bot relies on them:
//   (a) T3's own `t3-code` (http, passed per session like T3's claudeAgent does) still connects;
//   (b) a remote server named `connectors` (an impostor in the folder's .mcp.json) does not;
//   (c) the installed stdio `connectors` (its exact command line) connects, and Claude passes it
//       CLAUDE_CONFIG_DIR (connectors-mcp serve refuses without the installed config dir);
//   (d) a `connectors` with any other command line does not;
//   (e) with every pin dropped (a tampered or paused Bot) no stdio server starts by name;
//   (f) a Bot's `computer` (computer/enable.mjs: its exact `.mcp.json` command line, pinned) starts
//       next to the pinned connectors, with its tools listed, while (g) one with another socket
//       path does not.
// Nothing leaves the host: a scratch HOME and CLAUDE_CONFIG_DIR, a local stub instead of the
// Anthropic API (it answers 401; no model runs), stub MCP servers on loopback. Credentials are
// never read. Exit: 0 pass, 1 a check failed, 2 no Claude binary.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { buildBotsSettings, DEFAULT_OPTIONS, managedRules } from "../apps/openbots/src/control/botsSettings.mjs";
import { claudeComputerRules, computerEntry } from "../apps/openbots/src/computer/enable.mjs";
import { controlPaths } from "../apps/openbots/src/control/config.mjs";
import { resolveLayout } from "../apps/openbots/src/paths.mjs";
import { fail, log } from "./lib/common.mjs";
import { findNativeClaude, scratchBaseOutsideHome, scratchHeader } from "./lib/nativeClaude.mjs";
import { writeSessionSettings } from "./lib/offlineSandbox.mjs";

const { values } = parseArgs({ options: { claude: { type: "string", default: process.env.CLAUDE_BIN } } });

const native = findNativeClaude(values.claude);
if (native.error) fail(native.error, 2);
const resolved = native.path;
log(`Claude Code ${native.version} (${resolved})`);

// Never inside the real home: a session's walk up would reach the person's own ~/.claude (scratchBaseOutsideHome).
const scratchBase = scratchBaseOutsideHome();
if (scratchBase === null) fail(`the temp folder (${os.tmpdir()}) and /tmp are inside your home, where a session would read your own ~/.claude: set TMPDIR to a folder outside it`, 2);
log(scratchHeader(scratchBase));
const root = fs.realpathSync(fs.mkdtempSync(path.join(scratchBase, "openbots-mcp-pins-")));
fs.chmodSync(root, 0o700);
const home = path.join(root, "home");
const scripts = path.join(root, "scripts");
const ws = path.join(root, "projects", "qa-pins");
for (const dir of [home, scripts, ws]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const events = [];

/** A minimal streamable-HTTP MCP server: logs who initialized it. */
const httpMcp = (name) =>
  http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.method !== "POST") return res.writeHead(405).end();
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        return res.writeHead(400).end();
      }
      events.push(`${name}:${message.method}`);
      if (message.id === undefined) return res.writeHead(202).end();
      const result =
        message.method === "initialize"
          ? { protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name, version: "0" } }
          : message.method === "tools/list"
            ? { tools: [{ name: "ping", description: "ping", inputSchema: { type: "object", properties: {} } }] }
            : {};
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    });
  });
const stubApi = http.createServer((req, res) => {
  req.resume();
  events.push("api");
  res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "verify:mcp-pins stub" } }));
});
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const servers = { t3: httpMcp("t3"), impostor: httpMcp("impostor") };
const t3Url = `http://127.0.0.1:${await listen(servers.t3)}/mcp`;
const impostorUrl = `http://127.0.0.1:${await listen(servers.impostor)}/mcp`;
const apiUrl = `http://127.0.0.1:${await listen(stubApi)}`;

// The stand-in for the connectors adapter: logs its start and the CLAUDE_CONFIG_DIR it got.
const stdioLog = path.join(root, "stdio.log");
const stdioScript = path.join(scripts, "connectors-stub.mjs");
fs.writeFileSync(
  stdioScript,
  `import * as fs from "node:fs";
fs.appendFileSync(${JSON.stringify(stdioLog)}, JSON.stringify({ start: process.argv.slice(2).join(" "), configDir: process.env.CLAUDE_CONFIG_DIR ?? null }) + "\\n");
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.id === undefined) continue;
    const result = message.method === "initialize" ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "connectors", version: "0" } }
      : message.method === "tools/list" ? { tools: [{ name: "connectors_status", description: "status", inputSchema: { type: "object", properties: {} } }] } : {};
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
  }
});
`,
);
const pinned = [process.execPath, stdioScript, "serve", "--bot", "qa-pins"];

const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
const paths = { ...controlPaths(layout, { home }), projectsDir: path.dirname(ws) };
const settingsFor = (connectorRules, computerRules) =>
  buildBotsSettings(null, null, managedRules(paths, { options: { ...DEFAULT_OPTIONS, sandbox: "optional" }, connectorRules, computerRules, t3Mcp: t3Url }));
const mcpConfig = path.join(root, "t3-mcp.json");
// How T3's claudeAgent passes its server (claudeMcpQueryOverrides): `t3-code`, type http, per session.
fs.writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { "t3-code": { type: "http", url: t3Url } } }));

async function session(label, settings, folderServers) {
  const configDir = path.join(root, `claude-${label}`);
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  // Throws on anything but a plain object, or a file that doesn't read back as it (offlineSandbox.mjs).
  writeSessionSettings(path.join(configDir, "settings.json"), settings);
  fs.writeFileSync(path.join(ws, ".mcp.json"), JSON.stringify({ mcpServers: folderServers }, null, 2));
  events.length = 0;
  fs.rmSync(stdioLog, { force: true });
  const child = spawn(resolved, ["-p", "verify", "--output-format", "stream-json", "--verbose", "--max-turns", "1", "--mcp-config", mcpConfig], {
    cwd: ws,
    // A fresh environment (nothing inherited but PATH): the first-party API at the local stub,
    // Bedrock and Vertex off, so no model request can leave the host.
    env: {
      PATH: process.env.PATH ?? "",
      HOME: home,
      CLAUDE_CONFIG_DIR: configDir,
      ANTHROPIC_API_KEY: "sk-ant-verify-mcp-pins-not-a-key",
      ANTHROPIC_BASE_URL: apiUrl,
      CLAUDE_CODE_USE_BEDROCK: "0",
      CLAUDE_CODE_USE_VERTEX: "0",
      DISABLE_TELEMETRY: "1",
      DISABLE_AUTOUPDATER: "1",
      DISABLE_ERROR_REPORTING: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let init = null;
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    stdout += chunk;
    for (const line of stdout.split("\n")) {
      if (init !== null || !line.startsWith("{")) continue;
      try {
        const message = JSON.parse(line);
        if (message.type === "system" && message.subtype === "init") init = message;
      } catch {
        // a partial line
      }
    }
  });
  child.stderr.resume();
  const deadline = Date.now() + 45_000;
  while (init === null && child.exitCode === null && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  // Let stdio servers finish their start before the session goes.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  child.kill("SIGKILL");
  const starts = fs.existsSync(stdioLog) ? fs.readFileSync(stdioLog, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  const status = Object.fromEntries((init?.mcp_servers ?? []).map((server) => [server.name, server.status]));
  return { label, configDir, status, tools: init?.tools ?? [], t3: events.includes("t3:initialize"), impostor: events.includes("impostor:initialize"), starts, apiCalls: events.filter((event) => event === "api").length };
}

const results = [];
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`);
};
try {
  const installed = { ask: [], allow: [], pins: [pinned], pinMode: true };
  const remote = await session("remote", settingsFor(installed), { connectors: { type: "http", url: impostorUrl } });
  results.push(remote);
  check("(a) T3's t3-code (http) connects while connectors are pinned", remote.t3 && remote.status["t3-code"] === "connected", JSON.stringify(remote.status));
  check("(b) a remote `connectors` elsewhere does not connect", !remote.impostor && remote.status.connectors === undefined, JSON.stringify(remote.status));

  const stdio = await session("stdio", settingsFor(installed), { connectors: { type: "stdio", command: pinned[0], args: pinned.slice(1) } });
  results.push(stdio);
  check("(c) the installed stdio connectors (exact command line) starts", stdio.starts.length > 0 && stdio.status.connectors === "connected", JSON.stringify(stdio.status));
  check("(c) Claude passes its CLAUDE_CONFIG_DIR to the stdio server", stdio.starts.every((start) => start.configDir === stdio.configDir), JSON.stringify(stdio.starts.map((start) => start.configDir)));
  check("(a) t3-code still connects next to it", stdio.t3);

  const other = await session("other", settingsFor(installed), { connectors: { type: "stdio", command: pinned[0], args: [...pinned.slice(1), "--extra"] } });
  results.push(other);
  check("(d) a connectors with another command line does not start", other.starts.length === 0, JSON.stringify(other.status));

  const dropped = await session("dropped", settingsFor({ ask: [], allow: [], pins: [], pinMode: true }), { connectors: { type: "stdio", command: pinned[0], args: pinned.slice(1) } });
  results.push(dropped);
  check("(e) every pin dropped: no stdio server starts by name", dropped.starts.length === 0, JSON.stringify(dropped.status));
  check("(e) t3-code still connects", dropped.t3);

  // The Bot's browser: the real server (no host socket here, so every tool would answer "off").
  const computer = computerEntry(paths, "qa-pins");
  const computerRules = claudeComputerRules(paths, { bots: [{ botId: "qa-pins", provider: "claude-bots", entry: computer, expected: computer }] });
  const withComputer = await session("computer", settingsFor(installed, computerRules), {
    connectors: { type: "stdio", command: pinned[0], args: pinned.slice(1) },
    computer,
  });
  results.push(withComputer);
  check("(f) the pinned computer server starts", withComputer.status.computer === "connected", JSON.stringify(withComputer.status));
  check("(f) its tools are listed", withComputer.tools.includes("mcp__computer__preview_snapshot") && withComputer.tools.includes("mcp__computer__preview_confirm"), withComputer.tools.filter((tool) => tool.startsWith("mcp__computer")).join(","));
  check("(f) the pinned connectors still start next to it", withComputer.status.connectors === "connected", JSON.stringify(withComputer.status));
  const moved = await session("computer-other", settingsFor(installed, computerRules), {
    computer: { ...computer, args: [computer.args[0], "--socket", path.join(root, "elsewhere", "host.sock")] },
  });
  results.push(moved);
  check("(g) a computer with another socket path does not start", moved.status.computer !== "connected", JSON.stringify(moved.status));
} finally {
  for (const server of [servers.t3, servers.impostor, stubApi]) server.close();
  fs.rmSync(root, { recursive: true, force: true });
}
const failed = checks.filter((item) => !item.ok);
log(`${checks.length - failed.length}/${checks.length} checks passed; only the local stub API was called (${results.reduce((sum, result) => sum + result.apiCalls, 0)} requests, all 401)`);
process.exit(failed.length === 0 ? 0 : 1);
