import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeBackend } from "../src/backend/fake.ts";
import { buildCatalog } from "../src/catalog.ts";
import { parseOverrides } from "../src/classify.ts";
import { parseAllowlist } from "../src/scope.ts";
import {
  BUNDLE_FILES,
  buildManifest,
  claudeMcpJson,
  claudeSettings,
  codexToml,
  parseRulesGate,
  renderBundle,
  snapshotId,
  writeBundle,
} from "../src/rules.ts";
import { fixture } from "./fixtures.ts";
import { context } from "./helpers.ts";

const catalog = async () => {
  const overrides = parseOverrides({ rules: [{ match: "gmail/users.messages.batchDelete", deny: true }] });
  return buildCatalog(new FakeBackend(fixture()), parseAllowlist("gmail:read+write+outbound+destructive,notes:read+write+destructive,stripe:read"), { overrides });
};

type Settings = {
  permissions: { allow: string[]; ask: string[]; deny: string[] };
  enabledMcpjsonServers: string[];
  sandbox: { enabled: boolean; allowUnsandboxedCommands: boolean; network: { deniedDomains: string[] } };
};

test("claude (v1 default): interactive entry only — reads allow, other classes ask, filtered denied, unattended key denied", async () => {
  const settings = claudeSettings(await catalog(), context()) as Settings;
  const { allow, ask, deny } = settings.permissions;
  const i = (name: string) => `mcp__connectors__${name}`;
  for (const name of ["connectors_status", "gmail_users_messages_get", "gmail_users_messages_list", "notes_notes_export", "notes_notes_list", "stripe_charges_list"]) {
    assert.ok(allow.includes(i(name)), name);
  }
  for (const name of ["gmail_users_messages_send", "gmail_users_drafts_create", "gmail_users_messages_trash", "notes_delete_notes"]) {
    assert.ok(ask.includes(i(name)), name);
  }
  for (const name of ["gmail_users_messages_batch_delete", "stripe_refunds_create", "stripe_customers_update"]) assert.ok(deny.includes(i(name)), name);
  // No unattended rules at all, and its whole server key is denied.
  assert.ok(![...allow, ...ask].some((rule) => rule.startsWith("mcp__connectors-unattended")));
  assert.ok(deny.includes("mcp__connectors-unattended"));
  const mcpRules = [...allow, ...ask, ...deny.filter((r) => r.startsWith("mcp__"))];
  assert.equal(new Set(mcpRules).size, mcpRules.length, "no tool appears in two lists");
  // Secrets, Executor's data dir, logs and the bundle are protected; Executor's port is off-limits.
  assert.ok(deny.includes("Read(//home/u/.open-bots/executor/api.key)"));
  assert.ok(deny.includes("Read(//home/u/.executor/**)"));
  assert.ok(deny.includes("Edit(//home/u/.open-bots/audit/chief.jsonl)"));
  assert.ok(deny.includes("Edit(//home/u/.open-bots/connectors/chief/**)"));
  assert.ok(deny.includes("Edit(/.mcp.json)"));
  assert.ok(deny.includes("Edit(/.claude/**)"), "the whole .claude dir, skills and commands included");
  assert.ok(deny.includes("WebFetch(domain:127.0.0.1)"));
  assert.deepEqual(settings.enabledMcpjsonServers, ["connectors"]);
  assert.equal(settings.sandbox.enabled, true);
  assert.equal(settings.sandbox.allowUnsandboxedCommands, false);
  assert.ok(settings.sandbox.network.deniedDomains.includes("127.0.0.1"));
  assert.doesNotMatch(JSON.stringify(settings), /Bearer|apiKey/);
});

test("claude with --with-unattended (v1.1): the unattended entry's tools are allowed (they only propose)", async () => {
  const settings = claudeSettings(await catalog(), context({ withUnattended: true })) as Settings;
  const u = (name: string) => `mcp__connectors-unattended__${name}`;
  for (const name of ["gmail_users_messages_send", "gmail_users_messages_list"]) assert.ok(settings.permissions.allow.includes(u(name)), name);
  assert.ok(settings.permissions.deny.includes(u("stripe_refunds_create")));
  assert.ok(!settings.permissions.deny.includes("mcp__connectors-unattended"));
  assert.deepEqual(settings.enabledMcpjsonServers, ["connectors", "connectors-unattended"]);
});

test("protected paths are emitted in every form they are given (typed and resolved)", async () => {
  const settings = claudeSettings(await catalog(), context({ protectRead: ["/home/u/.executor", "/local/home/u/.executor"] })) as Settings;
  assert.ok(settings.permissions.deny.includes("Read(//home/u/.executor/**)"));
  assert.ok(settings.permissions.deny.includes("Read(//local/home/u/.executor/**)"));
});

test(".mcp.json: the interactive entry only by default; both, or the unattended one alone, when opted in; never the key", () => {
  type Mcp = { mcpServers: Record<string, { type: string; command: string; args: string[]; env: Record<string, string> }> };
  const home = claudeMcpJson(context()) as Mcp;
  assert.deepEqual(Object.keys(home.mcpServers), ["connectors"]);
  assert.deepEqual(home.mcpServers.connectors?.args.slice(-2), ["--mode", "interactive"]);
  const both = claudeMcpJson(context({ withUnattended: true })) as Mcp;
  assert.deepEqual(Object.keys(both.mcpServers), ["connectors", "connectors-unattended"]);
  assert.deepEqual(both.mcpServers["connectors-unattended"]?.args.slice(-2), ["--mode", "unattended"]);
  const only = claudeMcpJson(context({ withUnattended: true }), "unattended") as Mcp;
  assert.deepEqual(Object.keys(only.mcpServers), ["connectors-unattended"]);
  for (const server of Object.values(both.mcpServers)) {
    assert.ok(!Object.keys(server.env).some((k) => k === "EXECUTOR_API_KEY" || k === "CONNECTORS_EXECUTOR_KEY"));
  }
});

test("manifest v2: allowlist, per-server entries, and parseRulesGate checks bot, server, mode, snapshot and allowlist", async () => {
  const cat = await catalog();
  const manifest = buildManifest(cat, context({ withUnattended: true, allowlist: "gmail:read" }));
  assert.equal(manifest.version, 2);
  assert.equal(manifest.allowlist, "gmail:read");
  assert.equal(manifest.snapshot, snapshotId(cat));
  assert.deepEqual(Object.keys(manifest.servers), ["connectors", "connectors-unattended"]);
  assert.deepEqual(Object.keys(buildManifest(cat, context()).servers), ["connectors"], "v1 default: interactive only");
  const send = (server: string) => manifest.servers[server]?.tools.find((t) => t.name === "gmail_users_messages_send");
  assert.deepEqual([send("connectors")?.permission, send("connectors-unattended")?.permission], ["ask", "allow"]);
  assert.equal(send("connectors")?.qualifiedName, "mcp__connectors__gmail_users_messages_send");
  assert.deepEqual(manifest.servers.connectors?.filtered.map((f) => f.reason).sort(), [
    "class_not_allowed:financial",
    "class_not_allowed:financial",
    "override:deny",
  ]);
  const doc = JSON.parse(JSON.stringify(manifest));
  const gate = parseRulesGate(doc, { bot: "chief", server: "connectors", mode: "interactive", snapshot: manifest.snapshot, allowlist: "gmail:read" });
  assert.equal(gate.tools.get("gmail_users_messages_send")?.permission, "ask");
  assert.equal(gate.tools.get("gmail_users_messages_batch_delete")?.permission, "deny");
  assert.deepEqual([...gate.apps].sort(), ["gmail", "notes", "stripe"]);
  assert.throws(() => parseRulesGate(doc, { bot: "other", server: "connectors", mode: "interactive" }), /another Bot/);
  assert.throws(() => parseRulesGate(doc, { bot: "chief", server: "connectors", mode: "unattended" }), /interactive mode/);
  assert.throws(() => parseRulesGate(doc, { bot: "chief", server: "nope", mode: "interactive" }), /no entry/);
  assert.throws(() => parseRulesGate(doc, { bot: "chief", server: "connectors", mode: "interactive", snapshot: "sha256:x" }), /different snapshot/);
  assert.throws(() => parseRulesGate(doc, { bot: "chief", server: "connectors", mode: "interactive", allowlist: "gmail:read,notes:read" }), /allowlist/);
  assert.throws(() => parseRulesGate({ ...doc, version: 1 }, { bot: "chief", server: "connectors", mode: "interactive" }), /Unsupported/);
});

test("bundle: every file from one snapshot, indexed with hashes, written atomically with 0600 files", async () => {
  const cat = await catalog();
  const files = renderBundle(cat, context());
  assert.deepEqual([...files.keys()].sort(), ["bundle.json", "claude-settings.json", "manifest.json", "mcp.json"], "v1 default: no unattended file");
  assert.deepEqual(
    [...renderBundle(cat, context({ withUnattended: true })).keys()].sort(),
    Object.values(BUNDLE_FILES).sort(),
  );
  const index = JSON.parse(files.get(BUNDLE_FILES.index) ?? "{}") as { snapshot: string; files: Record<string, string> };
  const manifest = JSON.parse(files.get(BUNDLE_FILES.manifest) ?? "{}") as { snapshot: string };
  assert.equal(index.snapshot, snapshotId(cat));
  assert.equal(manifest.snapshot, index.snapshot);
  for (const [name, hash] of Object.entries(index.files)) {
    assert.equal(hash, `sha256:${createHash("sha256").update(files.get(name) ?? "").digest("hex")}`, name);
  }

  const root = mkdtempSync(join(tmpdir(), "connectors-bundle-"));
  const out = join(root, "chief");
  mkdirSync(out);
  writeFileSync(join(out, "stale.json"), "old");
  writeBundle(out, files);
  assert.deepEqual(readdirSync(out).sort(), [...files.keys()].sort(), "old bundle replaced, not merged");
  assert.deepEqual(readdirSync(root), ["chief"], "no staging or old directories left behind");
  for (const name of files.keys()) {
    assert.equal(readFileSync(join(out, name), "utf8"), files.get(name));
    assert.equal(statSync(join(out, name)).mode & 0o777, 0o600);
  }
  assert.equal(statSync(out).mode & 0o777, 0o700);
  assert.equal(existsSync(join(out, "stale.json")), false);
});

test("codex renderer (not emitted in v1): per-tool approval modes, prompt by default, sandbox network off", async () => {
  const toml = codexToml(await catalog(), context());
  assert.match(toml, /^\[mcp_servers\.connectors\]$/m);
  assert.match(toml, /^default_tools_approval_mode = "prompt"$/m);
  assert.match(toml, /^\[mcp_servers\.connectors\.tools\.gmail_users_messages_list\]\napproval_mode = "approve" # read$/m);
  assert.match(toml, /^\[mcp_servers\.connectors\.tools\.gmail_users_messages_send\]\napproval_mode = "prompt" # outbound$/m);
  assert.match(toml, /^\[sandbox_workspace_write\]\nnetwork_access = false$/m);
  const tables = toml.match(/^\[mcp_servers\.connectors\.tools\.[a-z0-9_]+\]$/gm) ?? [];
  assert.equal(new Set(tables).size, tables.length);
});

test("codex TOML strings are escaped", () => {
  const ctx = context();
  const toml = codexToml(
    { tools: [], filtered: [], apps: [], builtAt: 0 },
    { ...ctx, launch: { ...ctx.launch, interactive: { command: 'C:\\node "x"', args: ["a\nb"], env: { K: "v\u0001" } } } },
  );
  assert.match(toml, /^command = "C:\\\\node \\"x\\""$/m);
  assert.match(toml, /"a\\nb"/);
  assert.match(toml, /^K = "v\\u0001"$/m);
});

test("rules are deterministic for the same catalog", async () => {
  const a = renderBundle(await catalog(), context());
  const b = renderBundle(await catalog(), context());
  assert.deepEqual([...a], [...b]);
});
