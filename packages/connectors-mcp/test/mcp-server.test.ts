/** The stdio MCP binding, in-process over PassThrough streams, and the real CLI over a child process. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { FakeBackend } from "../src/backend/fake.ts";
import { ConnectorGateway } from "../src/gateway.ts";
import { MemoryAuditSink } from "../src/audit.ts";
import { McpStdioServer } from "../src/mcp/server.ts";
import { parseAllowlist } from "../src/scope.ts";
import { fixture } from "./fixtures.ts";
import { ALL_APPS, gateFor, installedFor } from "./helpers.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

/** A tiny MCP client over a pair of streams. Requests time out instead of hanging the suite. */
const client = (write: (line: string) => void, onLine: (handler: (line: string) => void) => void) => {
  let id = 0;
  const waiting = new Map<number, (message: Record<string, unknown>) => void>();
  const stray: Record<string, unknown>[] = [];
  let buffer = "";
  onLine((chunk) => {
    buffer += chunk;
    let index = buffer.indexOf("\n");
    while (index !== -1) {
      const message = JSON.parse(buffer.slice(0, index)) as Record<string, unknown>;
      buffer = buffer.slice(index + 1);
      const resolve = typeof message.id === "number" ? waiting.get(message.id) : undefined;
      if (resolve) resolve(message);
      else stray.push(message);
      index = buffer.indexOf("\n");
    }
  });
  return {
    stray,
    request(method: string, params?: unknown): Promise<Record<string, unknown>> {
      id += 1;
      const current = id;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 10_000);
        waiting.set(current, (message) => {
          clearTimeout(timer);
          resolve(message);
        });
        write(`${JSON.stringify({ jsonrpc: "2.0", id: current, method, ...(params === undefined ? {} : { params }) })}\n`);
      });
    },
    notify(method: string, params?: unknown) {
      write(`${JSON.stringify({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) })}\n`);
    },
    raw(text: string) {
      write(text);
    },
  };
};

const inProcess = async (apps = ALL_APPS) => {
  const input = new PassThrough();
  const output = new PassThrough();
  const audit = new MemoryAuditSink();
  const backend = new FakeBackend(fixture());
  const gateway = new ConnectorGateway({
    backend,
    scope: { botId: "chief", apps: parseAllowlist(apps), mode: "interactive" },
    audit,
    rulesGate: await gateFor(backend, apps, "interactive"),
    installedRules: await installedFor(backend, apps),
    serverKey: "connectors",
  });
  const seenClients: string[] = [];
  const server = new McpStdioServer({ gateway, input, output, onClient: (c) => seenClients.push(c.name) });
  server.start();
  output.setEncoding("utf8");
  const c = client((line) => input.write(line), (handler) => output.on("data", handler));
  return { c, input, backend, audit, server, seenClients };
};

test("initialize negotiates the protocol version, reports the client, and advertises tools only", async () => {
  const { c, seenClients } = await inProcess();
  const init = await c.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
  const result = init.result as Record<string, unknown>;
  assert.equal(result.protocolVersion, "2025-06-18");
  assert.deepEqual(result.capabilities, { tools: { listChanged: false } });
  assert.match(String(result.instructions), /connectors_status/);
  assert.deepEqual(seenClients, ["claude-code"]);
  const future = await c.request("initialize", { protocolVersion: "2099-01-01" });
  assert.equal((future.result as Record<string, unknown>).protocolVersion, "2025-11-25");
  c.notify("notifications/initialized");
  assert.deepEqual((await c.request("ping")).result, {});
});

test("tools/list and tools/call round-trip; an unknown tool is JSON-RPC -32602", async () => {
  const { c, backend } = await inProcess();
  await c.request("initialize", { protocolVersion: "2025-11-25" });
  const list = (await c.request("tools/list")).result as { tools: { name: string; inputSchema: { type: string } }[] };
  assert.equal(list.tools[0]?.name, "connectors_status");
  assert.ok(list.tools.every((tool) => tool.inputSchema.type === "object" && /^[a-z0-9_]+$/.test(tool.name)));
  assert.ok(!list.tools.some((tool) => tool.name.startsWith("executor_")));

  const ok = (await c.request("tools/call", { name: "notes_notes_list", arguments: {} })).result as { content: { type: string; text: string }[]; isError: boolean };
  assert.equal(ok.isError, false);
  assert.deepEqual(JSON.parse(ok.content[0]?.text ?? ""), [{ id: "n1", text: "hello" }]);

  const unknown = await c.request("tools/call", { name: "executor_apps_deploy", arguments: {} });
  assert.equal((unknown.error as { code: number }).code, -32602);
  assert.equal(backend.calls.filter((call) => call.tool === "apps.deploy").length, 0);
});

test("protocol errors: parse error, batch refused, unknown method, missing tool name", async () => {
  const { c } = await inProcess();
  c.raw("{not json}\n");
  c.raw(`${JSON.stringify([{ jsonrpc: "2.0", id: 99, method: "ping" }])}\n`);
  const unknownMethod = await c.request("tools/frobnicate");
  assert.equal((unknownMethod.error as { code: number }).code, -32601);
  const badCall = await c.request("tools/call", {});
  assert.equal((badCall.error as { code: number }).code, -32602);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(c.stray.some((m) => (m.error as { code?: number } | undefined)?.code === -32700));
  assert.ok(c.stray.some((m) => (m.error as { message?: string } | undefined)?.message === "Batch requests are not supported"));
  assert.ok(!c.stray.some((m) => m.id === 99), "no batch member was executed");
});

type Entry = { command: string; args: string[]; env: Record<string, string> };
type McpJson = { mcpServers: Record<string, Entry> };

/**
 * Generate a Bot bundle with the real CLI (fake backend) and install it the way the app would:
 * mcp.json -> <bot>/.mcp.json, claude-settings.json -> <bot>/.claude/settings.json.
 */
const bundle = (options: { withUnattended?: boolean; install?: boolean } = {}) => {
  const root = mkdtempSync(join(tmpdir(), "connectors-cli-"));
  const bot = join(root, "bots", "chief");
  mkdirSync(join(bot, ".claude"), { recursive: true });
  const fixturePath = join(root, "fixture.json");
  writeFileSync(fixturePath, JSON.stringify({ apps: fixture().apps.map((app) => ({ ...app, tools: app.tools.map(({ handler: _h, ...tool }) => tool) })) }));
  const out = join(root, "state", "bundle");
  const auditPath = join(root, "state", "audit.jsonl");
  const proposalsPath = join(root, "state", "proposals.jsonl");
  const result = spawnSync(
    process.execPath,
    [
      CLI, "rules", "--bot", "chief", "--apps", "gmail:read+outbound,notes", "--backend", "fake", "--fixture", fixturePath,
      "--audit-file", auditPath, "--proposals-file", proposalsPath, "--claude-settings", join(root, "claude-config", "settings.json"),
      "--out", out, ...(options.withUnattended ? ["--with-unattended"] : []),
    ],
    { cwd: bot, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } },
  );
  assert.equal(result.status, 0, result.stderr);
  if (options.install !== false) {
    copyFileSync(join(out, "mcp.json"), join(bot, ".mcp.json"));
    copyFileSync(join(out, "claude-settings.json"), join(bot, ".claude", "settings.json"));
  }
  const mcp = JSON.parse(readFileSync(join(out, "mcp.json"), "utf8")) as McpJson;
  return { root, bot, out, auditPath, mcp };
};

/** What Claude adds when it starts a stdio server: its own config dir (the one the entry was installed for). */
const claudeEnv = (env: Record<string, string>) => (env.CONNECTORS_CLAUDE_SETTINGS ? { CLAUDE_CONFIG_DIR: dirname(env.CONNECTORS_CLAUDE_SETTINGS) } : {});

const launch = (entry: Entry, cwd: string, extraEnv: Record<string, string> = {}) => {
  const env = { ...entry.env, ...extraEnv };
  const child = spawn(entry.command, entry.args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", ...claudeEnv(env), ...env } });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  child.stdout.setEncoding("utf8");
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const c = client((line) => child.stdin.write(line), (handler) => child.stdout.on("data", handler));
  const close = async () => {
    child.stdin.end();
    // An adapter that refused to start has exited already.
    await exited;
    return stderr;
  };
  return { c, close };
};

/** Start an entry, call one tool as Claude, return the result (or the startup error). */
const callOnce = async (entry: Entry, cwd: string, name: string, args: Record<string, unknown>, extraEnv: Record<string, string> = {}) => {
  const run = launch(entry, cwd, extraEnv);
  try {
    await run.c.request("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "claude-code", version: "2" } });
    return (await run.c.request("tools/call", { name, arguments: args })).result as { isError: boolean; structuredContent?: { status?: string; error?: { code: string } } };
  } finally {
    await run.close();
  }
};

const startup = (entry: Entry, cwd: string, env: Record<string, string> = entry.env, args: string[] = entry.args) =>
  spawnSync(entry.command, args, { cwd, input: "", encoding: "utf8", env: { PATH: process.env.PATH ?? "", ...claudeEnv(env), ...env } });

test("v1 bundle: only the interactive entry; installed in the Bot folder it serves and gates calls", async () => {
  const { bot, out, auditPath, mcp } = bundle();
  assert.deepEqual(Object.keys(mcp.mcpServers), ["connectors"], "no unattended entry by default");
  const index = JSON.parse(readFileSync(join(out, "bundle.json"), "utf8")) as { snapshot: string; files: Record<string, string> };
  assert.equal(mcp.mcpServers.connectors?.env.CONNECTORS_RULES_SNAPSHOT, index.snapshot);
  assert.ok(!("mcp.unattended.json" in index.files));

  const interactive = launch(mcp.mcpServers.connectors as Entry, bot);
  try {
    await interactive.c.request("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "claude-code", version: "2" } });
    const list = (await interactive.c.request("tools/list")).result as { tools: { name: string }[] };
    assert.ok(list.tools.some((tool) => tool.name === "gmail_users_messages_send"));
    const sent = (await interactive.c.request("tools/call", { name: "gmail_users_messages_send", arguments: { to: "a@example.com" } })).result as { isError: boolean };
    assert.equal(sent.isError, false);
  } finally {
    const stderr = await interactive.close();
    assert.match(stderr, /serving bot=chief server=connectors apps=2 mode=interactive backend=fake/);
  }
  const lines = readFileSync(auditPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { tool: string; decision: string; phase?: string });
  // Its intent (written before it was sent), then its outcome.
  assert.deepEqual(lines.map((l) => [l.tool, l.decision, l.phase]), [["gmail_users_messages_send", "approved", "intent"], ["gmail_users_messages_send", "approved", "outcome"]]);
});

test("--with-unattended (v1.1): the unattended entry proposes and saves the proposal", async () => {
  const { bot, root, mcp } = bundle({ withUnattended: true });
  assert.deepEqual(Object.keys(mcp.mcpServers), ["connectors", "connectors-unattended"]);
  const result = await callOnce(mcp.mcpServers["connectors-unattended"] as Entry, bot, "gmail_users_messages_send", { to: "b@example.com" });
  assert.equal(result.structuredContent?.status, "proposal");
  assert.match(readFileSync(join(root, "state", "proposals.jsonl"), "utf8"), /b@example\.com/);
});

test("installed rules are checked, not just .mcp.json: without the ask rule a non-read call is refused (review round 2)", async () => {
  const { root, bot, mcp } = bundle();
  const entry = mcp.mcpServers.connectors as Entry;
  const settingsPath = join(bot, ".claude", "settings.json");
  const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as { permissions: { allow: string[]; ask: string[]; deny: string[] } };

  // App-side merges survive: extra rules added by the app keep everything working.
  settings.permissions.deny.push("mcp__t3-code__t3_thread_launch");
  writeFileSync(settingsPath, JSON.stringify(settings));
  assert.equal((await callOnce(entry, bot, "gmail_users_messages_send", { to: "a" })).isError, false);

  // The ask rule disappears (or moves to allow): refused, reads unaffected.
  const withoutAsk = { ...settings, permissions: { ...settings.permissions, ask: settings.permissions.ask.filter((r) => !r.endsWith("gmail_users_messages_send")) } };
  withoutAsk.permissions.allow.push("mcp__connectors__gmail_users_messages_send");
  writeFileSync(settingsPath, JSON.stringify(withoutAsk));
  assert.equal((await callOnce(entry, bot, "gmail_users_messages_send", { to: "a" })).structuredContent?.error?.code, "rules_stale");
  assert.equal((await callOnce(entry, bot, "gmail_users_messages_list", {})).isError, false);

  // The ask rule only in the Bot provider instance's user-level settings (the file the entry names): accepted.
  mkdirSync(join(root, "claude-config"), { recursive: true });
  writeFileSync(join(root, "claude-config", "settings.json"), JSON.stringify({ permissions: { ask: ["mcp__connectors__gmail_users_messages_send"] } }));
  assert.equal((await callOnce(entry, bot, "gmail_users_messages_send", { to: "a" })).isError, false);
  rmSync(join(root, "claude-config", "settings.json"));
  // settings.local.json counts too.
  writeFileSync(join(bot, ".claude", "settings.local.json"), JSON.stringify({ permissions: { ask: ["mcp__connectors__*"] } }));
  assert.equal((await callOnce(entry, bot, "gmail_users_messages_send", { to: "a" })).isError, false);
});

test(".mcp.json must register each entry under the key its mode implies (review round 2)", async () => {
  const { bot, mcp } = bundle({ withUnattended: true });
  copyFileSync(join(bot, "..", "..", "state", "bundle", "mcp.json"), join(bot, ".mcp.json"));
  // The reviewer's case: the unattended key (allow-all rules) launched with --mode interactive.
  const tampered: McpJson = JSON.parse(JSON.stringify(mcp));
  const u = tampered.mcpServers["connectors-unattended"] as Entry;
  u.args = u.args.map((arg) => (arg === "unattended" ? "interactive" : arg));
  writeFileSync(join(bot, ".mcp.json"), JSON.stringify(tampered));
  for (const entry of Object.values(tampered.mcpServers)) {
    const run = startup(entry, bot);
    assert.equal(run.status, 2);
    assert.match(run.stderr, /registers a interactive connectors entry under "connectors-unattended"/);
  }
  // No .mcp.json at all: refuse.
  writeFileSync(join(bot, ".mcp.json"), "{}");
  assert.match(startup(mcp.mcpServers.connectors as Entry, bot).stderr, /\.mcp\.json is missing or unreadable/);
});

test("serve refuses: no snapshot, a manifest from another snapshot, a forged mode, an edited allowlist (review round 2)", async () => {
  const { root, bot, out, mcp } = bundle({ withUnattended: true });
  copyFileSync(join(out, "mcp.json"), join(bot, ".mcp.json"));
  const entry = mcp.mcpServers.connectors as Entry;
  const { CONNECTORS_RULES_SNAPSHOT: _snapshot, ...withoutSnapshot } = entry.env;
  assert.match(startup(entry, bot, withoutSnapshot).stderr, /CONNECTORS_RULES_SNAPSHOT is required/);
  const stale = startup(entry, bot, { ...entry.env, CONNECTORS_RULES_SNAPSHOT: "sha256:other" });
  assert.equal(stale.status, 2);
  assert.match(stale.stderr, /different snapshot/);
  // Tamper: give the interactive entry the unattended entry's allow-all permissions and mode.
  const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as { servers: Record<string, unknown> };
  manifest.servers.connectors = manifest.servers["connectors-unattended"];
  const forged = join(root, "state", "forged.json");
  writeFileSync(forged, JSON.stringify(manifest));
  const tampered = startup(entry, bot, { ...entry.env, CONNECTORS_RULES_MANIFEST: forged });
  assert.equal(tampered.status, 2);
  assert.match(tampered.stderr, /entry is for unattended mode, not interactive/);
  // The allowlist in the launch args no longer matches the one the rules were generated for.
  const widened = entry.args.map((arg) => (arg === "gmail:read+outbound,notes:read" ? "gmail:read+outbound+destructive,notes:read" : arg));
  assert.notDeepEqual(widened, entry.args);
  const edited = startup(entry, bot, entry.env, widened);
  assert.equal(edited.status, 2);
  assert.match(edited.stderr, /allowlist in this launch config differs/);
});

test("Codex as the MCP client gets no connector tools in v1", async () => {
  const { bot, mcp } = bundle();
  const codex = launch(mcp.mcpServers.connectors as Entry, bot);
  try {
    await codex.c.request("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "codex-mcp-client", version: "0.162" } });
    const list = (await codex.c.request("tools/list")).result as { tools: { name: string }[] };
    assert.deepEqual(list.tools.map((t) => t.name), ["connectors_status"]);
    const call = (await codex.c.request("tools/call", { name: "notes_notes_list", arguments: {} })).result as { structuredContent: { error: { code: string } } };
    assert.equal(call.structuredContent.error.code, "client_blocked");
  } finally {
    const stderr = await codex.close();
    assert.match(stderr, /client is Codex/);
  }
});

test("check-host warns when Codex Bots sit next to an Executor data dir (review round 2)", () => {
  const root = mkdtempSync(join(tmpdir(), "connectors-host-"));
  const dataDir = join(root, ".executor");
  mkdirSync(dataDir);
  writeFileSync(join(dataDir, "keys.json"), "{}", { mode: 0o600 });
  const bots = join(root, "bots");
  mkdirSync(join(bots, "chief"), { recursive: true });
  writeFileSync(join(bots, "chief", "bot.json"), JSON.stringify({ name: "Chief", provider: "claudeAgent" }));
  const run = (args: string[]) => spawnSync(process.execPath, [CLI, "check-host", ...args], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  const ids = (stdout: string) => (JSON.parse(stdout) as { findings: { id: string; level: string }[] }).findings;

  const claudeOnly = run(["--executor-data-dir", dataDir, "--bots-root", bots]);
  const before = ids(claudeOnly.stdout);
  assert.ok(before.some((f) => f.id === "executor_keys_readable" && f.level === "warn"), "keys.json readable by the T3 user is flagged");
  assert.ok(before.some((f) => f.id === "codex_with_executor" && f.level === "ok"));

  mkdirSync(join(bots, "coder"));
  writeFileSync(join(bots, "coder", "bot.json"), JSON.stringify({ name: "Coder", provider: "codex" }));
  const t3Settings = join(root, "settings.json");
  writeFileSync(t3Settings, JSON.stringify({ providerInstances: { "codex-bot": { driver: "codex" }, off: { driver: "codex", enabled: false } } }));
  const mixed = run(["--executor-data-dir", dataDir, "--bots-root", bots, "--t3-settings", t3Settings]);
  assert.equal(mixed.status, 1);
  const after = ids(mixed.stdout);
  assert.ok(after.some((f) => f.id === "codex_with_executor" && f.level === "warn"));
  assert.ok(after.some((f) => f.id === "codex_bots" && f.level === "warn"));
  assert.ok(after.some((f) => f.id === "codex_instances" && f.level === "warn"));

  // Codex Bots on an install without Executor: allowed.
  const noExecutor = run(["--executor-data-dir", join(root, "none"), "--bots-root", bots]);
  assert.equal(noExecutor.status, 0);
  assert.ok(!ids(noExecutor.stdout).some((f) => f.level === "warn"));
});

test("check-host accepts the hardened codex-bots instance next to Executor, judged by its config, and still warns about other Codex instances", () => {
  // Its real path: on macOS the temp dir is under /var, a link to /private/var, and check-host resolves links.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "connectors-host-")));
  const dataDir = join(root, ".executor");
  mkdirSync(dataDir);
  writeFileSync(join(dataDir, "keys.json"), "{}", { mode: 0o600 });
  const bots = join(root, "bots");
  mkdirSync(join(bots, "coder"), { recursive: true });
  writeFileSync(join(bots, "coder", "bot.json"), JSON.stringify({ name: "Coder", provider: "codex-bots" }));
  const home = join(root, "codex-bots");
  mkdirSync(home);
  const config = (deny: string, profile = "openbots") =>
    writeFileSync(
      join(home, "config.toml"),
      [`default_permissions = "${profile}"`, "", "[permissions.openbots.filesystem]", `"${deny}" = "deny"`, '"/elsewhere" = "deny"', "", "[other]", `"${dataDir}" = "deny"`, ""].join("\n"),
    );
  const t3Settings = join(root, "settings.json");
  const settings = (instances: Record<string, unknown>) => writeFileSync(t3Settings, JSON.stringify({ providerInstances: instances }));
  let keyFile = join(root, "secrets", "api.key");
  const run = () => spawnSync(process.execPath, [CLI, "check-host", "--executor-data-dir", dataDir, "--executor-key-file", keyFile, "--bots-root", bots, "--t3-settings", t3Settings], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  const findings = () => (JSON.parse(run().stdout) as { findings: { id: string; level: string; message: string }[] }).findings;
  const level = (id: string) => findings().find((f) => f.id === id)?.level;

  config(root); // a folder above the data dir counts
  settings({ "codex-bots": { driver: "codex", config: { homePath: home } } });
  assert.equal(level("codex_with_executor"), "ok");
  assert.equal(level("codex_hardened"), "info");
  assert.equal(level("codex_bots"), "info");
  assert.equal(level("codex_instances"), undefined);

  // Another Codex instance next to it still warns (the Bot stays on codex-bots).
  settings({ "codex-bots": { driver: "codex", config: { homePath: home } }, codex: { driver: "codex" } });
  assert.equal(level("codex_with_executor"), "warn");
  assert.equal(level("codex_instances"), "warn");
  assert.equal(level("codex_bots"), "info");

  // Not hardened: the deny is only outside the profile's filesystem table, the profile is not selected, or a shadow home.
  settings({ "codex-bots": { driver: "codex", config: { homePath: home } } });
  config("/unrelated");
  assert.equal(level("codex_with_executor"), "warn");
  assert.equal(level("codex_bots"), "warn");
  config(dataDir, "workspace");
  assert.equal(level("codex_with_executor"), "warn");
  config(dataDir); // the data dir is denied but the key file is not
  assert.equal(level("codex_with_executor"), "warn");
  keyFile = join(dataDir, "api.key");
  assert.equal(level("codex_with_executor"), "ok");
  settings({ "codex-bots": { driver: "codex", config: { homePath: home, shadowHomePath: join(root, "shadow") } } });
  assert.equal(level("codex_with_executor"), "warn");
  settings({ "codex-bots": { driver: "codex", config: {} } });
  assert.equal(level("codex_with_executor"), "warn");
});

test("the CLI refuses to start without an audit file or manifest, and never echoes key-like arguments", async () => {
  const run = (args: string[]) =>
    new Promise<{ code: number | null; stderr: string; stdout: string }>((resolve) => {
      const child = spawn(process.execPath, [CLI, ...args], { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "" } });
      let stderr = "";
      let stdout = "";
      child.stderr.setEncoding("utf8").on("data", (c: string) => (stderr += c));
      child.stdout.setEncoding("utf8").on("data", (c: string) => (stdout += c));
      child.once("exit", (code) => resolve({ code, stderr, stdout }));
    });
  const root = mkdtempSync(join(tmpdir(), "connectors-cli-"));
  writeFileSync(join(root, "f.json"), JSON.stringify({ apps: [] }));
  const missingAudit = await run(["serve", "--bot", "chief", "--backend", "fake", "--fixture", join(root, "f.json")]);
  assert.equal(missingAudit.code, 2);
  assert.match(missingAudit.stderr, /audit file is required/);
  const missingManifest = await run(["serve", "--bot", "chief", "--backend", "fake", "--fixture", join(root, "f.json"), "--audit-file", join(root, "a.jsonl")]);
  assert.equal(missingManifest.code, 2);
  assert.match(missingManifest.stderr, /rules manifest is required/);
  const keyArg = await run(["serve", "--executor-key=hunter2hunter2hunter2hunter2hunter2"]);
  assert.equal(keyArg.code, 2);
  assert.doesNotMatch(keyArg.stderr, /hunter2/);
  const help = await run(["help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /connectors-mcp rules --out/);
  assert.match(help.stdout, /check-host/);
});
