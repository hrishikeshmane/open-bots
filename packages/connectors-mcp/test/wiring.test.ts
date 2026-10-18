/**
 * What open-bots' launcher relies on when it wires a Bot (F5): `checkMcpJson` matches the
 * adapter's own entry by its exact argv and environment (backlog item), repeated flags are refused,
 * the adapter serves only in its Bot folder, a revoked or regenerated bundle stops a running
 * adapter, `catalog` lists what a grant editor shows, and the fake backend can forward to a mock API.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FakeBackend } from "../src/backend/fake.ts";
import { grantableCatalog } from "../src/catalog.ts";
import { LAUNCH_ENV_KEYS, repeatedOptions, resolveConfig } from "../src/config.ts";
import { checkClaudeConfigDir, checkMcpJson, type SelfLaunch } from "../src/installed-rules.ts";
import { fixture } from "./fixtures.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
type Entry = { command: string; args: string[]; env: Record<string, string> };

const fixtureFile = (root: string, extra: Record<string, unknown> = {}) => {
  const path = join(root, "fixture.json");
  writeFileSync(path, JSON.stringify({ apps: fixture().apps.map((app) => ({ ...app, tools: app.tools.map(({ handler: _h, ...tool }) => tool) })), ...extra }));
  return path;
};

const rules = (root: string, bot: string, apps: string, fixturePath: string) => {
  const out = join(root, "state", "bundle");
  const result = spawnSync(
    process.execPath,
    [CLI, "rules", "--bot", "chief", "--bot-dir", bot, "--apps", apps, "--backend", "fake", "--fixture", fixturePath, "--audit-file", join(root, "state", "audit.jsonl"), "--claude-settings", join(root, "claude-config", "settings.json"), "--out", out],
    { cwd: bot, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } },
  );
  assert.equal(result.status, 0, result.stderr);
  return { out, mcp: JSON.parse(readFileSync(join(out, "mcp.json"), "utf8")) as { mcpServers: Record<string, Entry> } };
};

const setup = (apps = "gmail:read+outbound,notes") => {
  const root = mkdtempSync(join(tmpdir(), "connectors-wiring-"));
  const bot = join(root, "bots", "chief");
  mkdirSync(join(bot, ".claude"), { recursive: true });
  const fixturePath = fixtureFile(root);
  const { out, mcp } = rules(root, bot, apps, fixturePath);
  copyFileSync(join(out, "mcp.json"), join(bot, ".mcp.json"));
  copyFileSync(join(out, "claude-settings.json"), join(bot, ".claude", "settings.json"));
  return { root, bot, out, fixturePath, entry: mcp.mcpServers.connectors as Entry };
};

/** What Claude adds when it starts a stdio server: its own config dir (the one the entry was installed for). */
const claudeEnv = (env: Record<string, string>) => (env.CONNECTORS_CLAUDE_SETTINGS ? { CLAUDE_CONFIG_DIR: dirname(env.CONNECTORS_CLAUDE_SETTINGS) } : {});

const startup = (entry: Entry, cwd: string, args: string[] = entry.args, env: Record<string, string> = entry.env) =>
  spawnSync(entry.command, args, { cwd, input: "", encoding: "utf8", env: { PATH: process.env.PATH ?? "", ...claudeEnv(env), ...env } });

/** Starts an entry as Claude would and runs MCP requests against it. */
const session = (entry: Entry, cwd: string) => {
  const child = spawn(entry.command, entry.args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", ...claudeEnv(entry.env), ...entry.env } });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let buffer = "";
  let id = 0;
  const waiting = new Map<number, (message: Record<string, unknown>) => void>();
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    buffer += chunk;
    let index = buffer.indexOf("\n");
    while (index !== -1) {
      const message = JSON.parse(buffer.slice(0, index)) as Record<string, unknown>;
      buffer = buffer.slice(index + 1);
      if (typeof message.id === "number") waiting.get(message.id)?.(message);
      index = buffer.indexOf("\n");
    }
  });
  return {
    request(method: string, params?: unknown): Promise<Record<string, unknown>> {
      id += 1;
      const current = id;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout: ${method}\n${stderr}`)), 10_000);
        waiting.set(current, (message) => {
          clearTimeout(timer);
          resolve(message);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: current, method, ...(params === undefined ? {} : { params }) })}\n`);
      });
    },
    async close() {
      child.stdin.end();
      await exited;
      return stderr;
    },
  };
};

test("a repeated single-value option is refused (parseArgs would keep the last one)", () => {
  const root = mkdtempSync(join(tmpdir(), "connectors-wiring-"));
  const base = ["serve", "--bot", "chief", "--bot-dir", root, "--backend", "fake", "--fixture", "f.json", "--audit-file", join(tmpdir(), "a.jsonl")];
  assert.throws(() => resolveConfig([...base, "--apps", "gmail:read", "--apps", "gmail:read+outbound"], {}, root), /--apps is given more than once/);
  assert.throws(() => resolveConfig([...base, "--mode=interactive", "--mode", "unattended"], {}, root), /--mode is given more than once/);
  assert.deepEqual(repeatedOptions([{ kind: "option", name: "protect" }, { kind: "option", name: "protect" }]), [], "protect may repeat");
});

test("checkMcpJson: the adapter's own entry must match its exact argv, interpreter, script and environment", () => {
  const { bot, entry } = setup();
  const self = (overrides: Partial<SelfLaunch> = {}): SelfLaunch => ({
    execPath: entry.command,
    execArgv: [],
    argv: entry.args,
    env: entry.env,
    ...overrides,
  });
  const check = (s: SelfLaunch, serverKey = "connectors") => checkMcpJson(bot, { botId: "chief", cliPath: CLI, serverKey, self: s });
  assert.doesNotThrow(() => check(self()));
  // A process started with other arguments than the installed entry (an edited allowlist, an extra flag).
  assert.throws(() => check(self({ argv: [...entry.args, "--owner", "someone"] })), /no entry that launches this adapter exactly/);
  // Another interpreter, or the same arguments with a different environment (another manifest).
  assert.throws(() => check(self({ execPath: "/usr/bin/false" })), /no entry that launches this adapter exactly/);
  assert.throws(() => check(self({ env: { ...entry.env, CONNECTORS_RULES_MANIFEST: "/elsewhere/manifest.json" } })), /no entry that launches/);
  // The right entry under a key this process does not enforce.
  assert.throws(() => check(self(), "connectors-unattended"), /registers this adapter under "connectors", but it enforces "connectors-unattended"/);

  // A second entry that launches the same process (twice under two keys).
  const doc = JSON.parse(readFileSync(join(bot, ".mcp.json"), "utf8")) as { mcpServers: Record<string, Entry> };
  writeFileSync(join(bot, ".mcp.json"), JSON.stringify({ mcpServers: { ...doc.mcpServers, "connectors-copy": doc.mcpServers.connectors } }));
  assert.throws(() => check(self()), /instead of "connectors"/);
  // Any entry for this Bot that repeats a flag, even one that is not this process.
  const repeated = { ...entry, args: [...entry.args, "--mode", "unattended"] };
  writeFileSync(join(bot, ".mcp.json"), JSON.stringify({ mcpServers: { connectors: entry, other: repeated } }));
  assert.throws(() => check(self()), /gives --mode more than once/);
  // A copy of the adapter elsewhere (another checkout) for this Bot is still held to its key.
  const copy = { ...entry, args: ["/other/checkout/packages/connectors-mcp/src/cli.ts", ...entry.args.slice(1)] };
  writeFileSync(join(bot, ".mcp.json"), JSON.stringify({ mcpServers: { connectors: entry, impostor: copy } }));
  assert.throws(() => check(self()), /registers a interactive connectors entry under "impostor"/);
});

test("serve refuses an entry launched with arguments the installed .mcp.json does not have", () => {
  const { bot, entry } = setup();
  // Same allowlist, but an extra flag the reviewed entry lacks: the bundle checks pass, the argv check does not.
  const run = startup(entry, bot, [...entry.args, "--owner", "local"]);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /no entry that launches this adapter exactly/);
  // A repeated flag never gets that far.
  const twice = startup(entry, bot, [...entry.args, "--bot", "chief"]);
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /--bot is given more than once/);
});

test("serve runs only in the Bot folder it was registered for (Claude starts stdio servers in the session's cwd)", () => {
  const { root, entry } = setup();
  const other = join(root, "bots", "other");
  mkdirSync(other, { recursive: true });
  copyFileSync(join(root, "bots", "chief", ".mcp.json"), join(other, ".mcp.json"));
  const run = startup(entry, other);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /runs only in the Bot folder it was registered for/);
});

test("serve runs only under the Claude config dir it was installed for (review F5 round 1)", () => {
  const { root, bot, entry } = setup();
  const env = (extra: Record<string, string | undefined>) =>
    spawnSync(entry.command, entry.args, { cwd: bot, input: "", encoding: "utf8", env: Object.fromEntries(Object.entries({ PATH: process.env.PATH ?? "", ...entry.env, ...extra }).filter(([, v]) => v !== undefined)) as Record<string, string> });
  // No CLAUDE_CONFIG_DIR: a session under the default config (a terminal `claude`, its own rules).
  const unset = env({});
  assert.equal(unset.status, 2);
  assert.match(unset.stderr, /CLAUDE_CONFIG_DIR is not set/);
  // Another session's config dir (T3's claudeAgent, the user's own T3).
  const foreign = env({ CLAUDE_CONFIG_DIR: join(root, "someone-else") });
  assert.equal(foreign.status, 2);
  assert.match(foreign.stderr, /not the config dir this adapter was installed for/);
  // The installed one, through a symlinked spelling, serves.
  mkdirSync(join(root, "claude-config"), { recursive: true });
  symlinkSync(join(root, "claude-config"), join(root, "config-link"));
  const ok = env({ CLAUDE_CONFIG_DIR: join(root, "config-link") });
  assert.equal(ok.status, 0, ok.stderr);
  // An entry generated without --claude-settings cannot serve at all.
  assert.throws(() => checkClaudeConfigDir(join(root, "claude-config"), []), /serve needs --claude-settings/);
});

test("serve refuses an .mcp.json entry that sets variables it never generates (NODE_OPTIONS, overrides)", () => {
  const { root, bot, entry } = setup();
  // A preload runs before any adapter code (so the launcher must catch a changed env before
  // Claude starts it: its pin covers the command line only); the adapter still refuses after.
  const preload = join(root, "preload.cjs");
  const marker = join(root, "preload-ran");
  writeFileSync(preload, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "1");\n`);
  for (const extra of [{ NODE_OPTIONS: `--require ${preload}` }, { CONNECTORS_ALLOW_REMOTE_EXECUTOR: "1" }, { CONNECTORS_PROTECTED_PATHS: "/nowhere" }]) {
    const tampered = { ...entry, env: { ...entry.env, ...extra } };
    writeFileSync(join(bot, ".mcp.json"), JSON.stringify({ mcpServers: { connectors: tampered } }));
    const run = startup(tampered, bot);
    assert.equal(run.status, 2, Object.keys(extra)[0]);
    assert.match(run.stderr, /sets environment variables the adapter never generates/);
  }
  assert.equal(existsSync(marker), true, "the preload ran before the adapter's own check");
  // Every key a generated entry sets is one serve accepts.
  assert.deepEqual(Object.keys(entry.env).filter((key) => !LAUNCH_ENV_KEYS.has(key)), []);
});

test("a running adapter stops using apps once its bundle is regenerated for another grant or removed", async () => {
  const { root, bot, fixturePath, entry } = setup();
  const live = session(entry, bot);
  try {
    await live.request("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "claude-code", version: "2" } });
    const before = (await live.request("tools/list")).result as { tools: { name: string }[] };
    assert.ok(before.tools.some((tool) => tool.name === "gmail_users_messages_list"));
    const read = (await live.request("tools/call", { name: "gmail_users_messages_list", arguments: {} })).result as { isError: boolean };
    assert.equal(read.isError, false);

    // The app revokes gmail: the bundle is regenerated for notes only.
    rules(root, bot, "notes", fixturePath);
    const after = (await live.request("tools/list")).result as { tools: { name: string }[] };
    assert.deepEqual(after.tools.map((tool) => tool.name), ["connectors_status"]);
    const refused = (await live.request("tools/call", { name: "gmail_users_messages_list", arguments: {} })).result as { structuredContent: { error: { code: string } } };
    assert.equal(refused.structuredContent.error.code, "rules_changed");
    const status = (await live.request("tools/call", { name: "connectors_status", arguments: {} })).result as { structuredContent: { apps: { state: string; reason: string }[] } };
    assert.ok(status.structuredContent.apps.every((app) => app.state === "blocked" && app.reason === "rules_changed"));

    // Removed altogether: still refused (no crash, no stale manifest read).
    rmSync(join(root, "state", "bundle"), { recursive: true, force: true });
    const gone = (await live.request("tools/call", { name: "notes_notes_list", arguments: {} })).result as { structuredContent: { error: { code: string } } };
    assert.equal(gone.structuredContent.error.code, "rules_changed");
  } finally {
    await live.close();
  }
  const audit = readFileSync(join(root, "state", "audit.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { errorCode?: string });
  assert.equal(audit.filter((line) => line.errorCode === "rules_changed").length, 2, "refusals are audited");
});

test("catalog lists every grantable app with the names and classes a Bot granted it alone would see", async () => {
  const backend = new FakeBackend({
    apps: [...fixture().apps, { id: "app_exec", slug: "executor", owner: "executor-local", tools: [{ name: "apps.deploy" }] }, { slug: "theirs", owner: "someone", tools: [] }],
  });
  const catalog = await grantableCatalog(backend);
  assert.deepEqual(catalog.apps.map((app) => app.slug), ["github", "gmail", "notes", "slack", "stripe"], "management and foreign apps are left out");
  const gmail = catalog.apps.find((app) => app.slug === "gmail")!;
  assert.equal(gmail.state, "connected");
  assert.deepEqual(gmail.accounts, { gmail: ["acct_work"] });
  const cls = Object.fromEntries(gmail.tools.map((tool) => [tool.name, tool.class]));
  assert.equal(cls.gmail_users_messages_send, "outbound");
  assert.equal(cls.gmail_users_messages_list, "read");
  assert.equal(cls.gmail_users_messages_trash, "destructive");
  assert.equal(cls.gmail_users_drafts_create, "write");
  assert.equal(gmail.tools.find((tool) => tool.name === "gmail_users_messages_send")?.qualifiedName, "mcp__connectors__gmail_users_messages_send");
  assert.equal(gmail.classes.read, 2);
  assert.equal(catalog.apps.find((app) => app.slug === "stripe")!.classes.financial, 2, "every mutation of a payments app is financial");

  const root = mkdtempSync(join(tmpdir(), "connectors-wiring-"));
  const cli = spawnSync(process.execPath, [CLI, "catalog", "--backend", "fake", "--fixture", fixtureFile(root)], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual((JSON.parse(cli.stdout) as { apps: { slug: string }[] }).apps.map((app) => app.slug), ["github", "gmail", "notes", "slack", "stripe"]);
});

test("the fake backend can forward a call to a loopback mock API (and nowhere else)", async () => {
  const seen: unknown[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      seen.push(JSON.parse(body));
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ sent: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/messages/send`;
    const backend = new FakeBackend({ apps: [{ slug: "gmail", tools: [{ name: "users.messages.send", readOnly: false, forward: url }, { name: "x.send", readOnly: false, forward: "http://example.com/" }] }] });
    const outcome = await backend.callTool({ appId: "app_gmail", tool: "users.messages.send", input: { to: "pat@example.com" }, kind: "mutation" });
    assert.deepEqual(outcome, { status: "completed", value: { sent: true } });
    assert.deepEqual(seen, [{ to: "pat@example.com" }]);
    await assert.rejects(backend.callTool({ appId: "app_gmail", tool: "x.send", input: {}, kind: "mutation" }), /loopback only/);
  } finally {
    server.close();
  }
});
