// F5 connectors wiring through the control API: Executor status/catalog/connect/disconnect
// (fake Executor and a stub of the real HTTP API), per-Bot grants applied end to end (allowlist,
// rules bundle, manifest, the Bot's .mcp.json, managed ask/allow rules, serverCommand pins),
// connectors-mcp's checkMcpJson accepting what was installed, revoke cleaning up, the audit.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { managedRules } from "../src/control/botsRules.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { CONNECTORS_CLI, checkKeyFile, ensureManagedKeys, executorStatus, installFakeFixture, validateExecutorConfig, validateExecutorUrl, writeExecutorConfig } from "../src/control/executor.mjs";
import { ENV_KEYS_PROBLEM, sidecarStatus } from "../src/control/executorSidecar.mjs";
import { writeEndpoints } from "../src/control/endpoints.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { REPO_ROOT, resolveLayout } from "../src/paths.mjs";
import { BWRAP_PRINTING_STAND_IN, SOCAT_STAND_IN, writeExecutable } from "./sandboxStandIns.mjs";

const FIXTURE = path.join(REPO_ROOT, "packages", "connectors-mcp", "integration", "fake-executor.json");
const T = "2026-10-14T07:30:00Z";

function fakeMachine() {
  // Short: the Bots' temp root must fit the sandbox's sockets whatever the host's temp folder is.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oc-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const state = path.join(linkHome, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const resolved = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  // On Linux `<state>/bot-tmp` is 33 bytes below the root: a host temp folder past ~30 bytes (one
  // inside the home) leaves no room under the 72-byte socket limit, so the Bots' temp root is the
  // root's own (macOS already has its short one, botTmpRoot).
  const layout = process.platform === "darwin" ? resolved : { ...resolved, botTmpDir: path.join(root, "bt") };
  // The walks up from the Bots root stay in this machine (D113).
  const paths = controlPaths(layout, { home: linkHome, ancestorsTop: root });
  return { root, realHome, linkHome, layout, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function request(port, { method = "GET", url = "/v1/health", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const type = String(res.headers["content-type"] ?? "");
        resolve({ status: res.statusCode, headers: res.headers, raw, json: type.includes("json") && raw.length ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function botState(slug, overrides = {}) {
  return {
    stateVersion: 1,
    slug,
    environmentId: "env-1",
    projectId: `project-${slug}`,
    workspaceRoot: `/srv/projects/${slug}`,
    homeThreadId: "thread-1",
    previousThreadIds: [],
    placement: { section: null, pinned: false, hidden: false },
    primary: false,
    providerInstanceId: "claude-bots",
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
    ...overrides,
  };
}

/** A Bot folder with a bot.json and a stored state (what F2's create leaves behind). */
function makeBot(machine, slug, state = {}) {
  const folder = path.join(machine.paths.projectsDir, slug);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "bot.json"), JSON.stringify({ name: slug }));
  fs.mkdirSync(path.join(machine.paths.botsStateDir, slug), { recursive: true });
  fs.writeFileSync(path.join(machine.paths.botsStateDir, slug, "state.json"), JSON.stringify(botState(slug, state)));
  return folder;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

/**
 * Claude's sandbox needs bwrap and socat on the Bots' PATH, which sandbox.mjs builds (never from
 * the caller's PATH): stand-ins installed as the launcher's own tools (<state>/tools/bin with the
 * sha256 manifest) make it "available" for a test, `off()` takes them away again. The trials,
 * which these stand-ins would fail (they sandbox nothing; sandbox.test.mjs tries the trials for
 * real), answer "works" through `paths.sandboxTrials`, for this process only: these tests are about
 * connectors, and must pass on hosts without unprivileged user namespaces too. On macOS, where
 * there are no tools, the Seatbelt trial (`macTrial`) says on or off.
 */
function fakeSandbox(paths) {
  const bin = path.join(paths.toolsDir, "bin");
  const manifest = path.join(paths.toolsDir, "sandbox-tools.json");
  const scripts = { bwrap: BWRAP_PRINTING_STAND_IN, socat: SOCAT_STAND_IN };
  const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
  const on = () => {
    fs.mkdirSync(bin, { recursive: true, mode: 0o755 });
    for (const [name, script] of Object.entries(scripts)) writeExecutable(path.join(bin, name), script);
    fs.writeFileSync(manifest, JSON.stringify({ bin: { bwrap: { sha256: sha256(scripts.bwrap) }, socat: { sha256: sha256(scripts.socat) } } }));
    // The version too, of these stand-ins and of the host's own bwrap (a CI runner's Ubuntu one is older than the floor).
    paths.sandboxTrials = { trial: () => null, relayTrial: () => null, macTrial: () => null, versionOf: () => "bubblewrap 0.13.1" };
  };
  // macOS has no tools to take away: its Seatbelt trial fails instead.
  const off = () => {
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(manifest, { force: true });
    paths.sandboxTrials = { macTrial: () => "turned off by this test" };
  };
  paths.sandboxTrials = { macTrial: () => "turned off by this test" };
  return { on, off };
}

/** Spawns the installed .mcp.json entry the way Claude does (cwd = the Bot folder, its CLAUDE_CONFIG_DIR) and lists its tools. */
async function listTools(entry, cwd, { configDir = path.dirname(entry.env.CONNECTORS_CLAUDE_SETTINGS) } = {}) {
  const child = spawn(entry.command, entry.args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", ...(configDir ? { CLAUDE_CONFIG_DIR: configDir } : {}), ...entry.env } });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  const send = (id, method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`);
  send(1, "initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "claude-code", version: "test" } });
  send(2, "tools/list");
  send(3, "tools/call", { name: "gmail_users_messages_list", arguments: {} });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && stdout.split("\n").filter(Boolean).length < 3 && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 50));
  child.stdin.end();
  await new Promise((resolve) => (child.exitCode === null ? child.once("exit", resolve) : resolve()));
  const messages = stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { code: child.exitCode, stderr, tools: messages.find((m) => m.id === 2)?.result?.tools?.map((tool) => tool.name) ?? null, call: messages.find((m) => m.id === 3)?.result ?? null };
}

describe("connectors through the control API (fake Executor)", () => {
  let machine;
  let server;
  let port;
  let token;
  const auth = () => ({ authorization: `Bearer ${token}` });
  const json = (value) => ({ headers: { ...auth(), "content-type": "application/json" }, body: JSON.stringify(value) });
  const settingsFile = () => path.join(machine.paths.claudeBotsDir, "settings.json");
  let sandbox;

  before(async () => {
    machine = fakeMachine();
    sandbox = fakeSandbox(machine.paths);
    sandbox.on();
    token = ensureControlToken(machine.paths.controlDir);
    addAllowedOrigins(machine.paths.controlDir, ["http://127.0.0.1:5176"]);
    server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true });
    port = server.address().port;
  });
  after(() => {
    sandbox?.off();
    server?.close();
    machine?.cleanup();
  });

  it("without Executor: status and catalog say so (200, no apps: a state, not an error, R3-008), grants refuse", async () => {
    const status = await request(port, { url: "/v1/executor", headers: auth() });
    assert.equal(status.status, 200);
    assert.equal(status.json.configured, false);
    const catalog = await request(port, { url: "/v1/executor/catalog", headers: auth() });
    assert.equal(catalog.status, 200);
    assert.deepEqual({ ...catalog.json, at: undefined }, { version: 1, configured: false, mode: null, apps: [], at: undefined });
    assert.equal((await request(port, { method: "POST", url: "/v1/executor/sign-in", ...json({ app: "app_gmail", requirement: "gmail", origin: "http://127.0.0.1:5174" }) })).status, 409, "acting without it still refuses");
    makeBot(machine, "early");
    const grant = await request(port, { method: "PUT", url: "/v1/connectors/early/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) });
    assert.equal(grant.status, 409);
    assert.match(grant.json.error, /Apps aren't running/);
  });

  it("status and catalog with the fake Executor", async () => {
    installFakeFixture(machine.paths, FIXTURE);
    writeExecutorConfig(machine.paths, { version: 1, mode: "fake" }, { dev: true });
    const status = await request(port, { url: "/v1/executor", headers: auth() });
    assert.equal(status.json.configured, true);
    assert.equal(status.json.mode, "fake");
    assert.equal(status.json.reachable, true);
    const catalog = await request(port, { url: "/v1/executor/catalog", headers: auth() });
    assert.equal(catalog.status, 200);
    assert.equal(catalog.json.configured, true);
    const bySlug = Object.fromEntries(catalog.json.apps.map((app) => [app.slug, app]));
    assert.deepEqual(Object.keys(bySlug).sort(), ["gmail", "google-calendar", "slack", "stripe"], "the management app is never listed");
    assert.equal(bySlug.gmail.state, "connected");
    assert.deepEqual(bySlug.gmail.accounts, [{ requirement: "gmail", id: "acc_fake_work_mail", label: "pat@example.com", method: "oauth", signIn: "saved", health: null }]);
    assert.equal(bySlug.slack.state, "not_connected");
    // One status per app for the page (executorShape.mjs `appStatus`), and its sign-in methods.
    assert.equal(bySlug.gmail.status, "connected");
    assert.equal(bySlug.slack.status, "not_signed_in");
    assert.equal(bySlug.gmail.requirements[0].methods[0].type, "oauth2");
    const cls = Object.fromEntries(bySlug.gmail.tools.map((tool) => [tool.name, tool.class]));
    assert.equal(cls.gmail_users_messages_send, "outbound");
    assert.equal(bySlug.gmail.tools.find((tool) => tool.appTool === "users.settings.forwardingAddresses.create")?.class, "outbound", "exfiltration set-ups are outbound");
    assert.equal(cls.gmail_users_drafts_create, "write");
    assert.equal(cls.gmail_users_messages_trash, "destructive");
    assert.equal(bySlug.stripe.classes.financial, 1);
  });

  it("grants Gmail read+outbound: allowlist, bundle, manifest, .mcp.json, ask/allow rules, pin; checkMcpJson passes", async () => {
    const folder = makeBot(machine, "qa-mail", { providerInstanceId: "fake" });
    // Something the user put in the Bot's .mcp.json themselves survives.
    fs.writeFileSync(path.join(folder, ".mcp.json"), JSON.stringify({ mcpServers: { mine: { command: "/bin/true" }, "connectors-unattended": { command: "/bin/false" } } }));
    const grant = await request(port, { method: "PUT", url: "/v1/connectors/qa-mail/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["outbound", "read"] }] }) });
    assert.equal(grant.status, 200, JSON.stringify(grant.json));
    assert.deepEqual(grant.json.allowlist, { version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] });
    assert.deepEqual(grant.json.otherServers, ["mine"]);
    assert.deepEqual(grant.json.uncoveredDenies, [], `the bots settings cover every path the bundle own rules deny: ${grant.json.uncoveredDenies}`);

    const dir = path.join(machine.paths.connectorsDir, "qa-mail");
    assert.deepEqual(readJson(path.join(dir, "allowlist.json")), grant.json.allowlist);
    const manifest = readJson(path.join(dir, "manifest.json"));
    assert.equal(manifest.snapshot, grant.json.snapshot);
    assert.deepEqual(fs.readdirSync(path.join(dir, "bundle")).sort(), ["bundle.json", "claude-settings.json", "manifest.json", "mcp.json"]);
    for (const name of fs.readdirSync(path.join(dir, "bundle"))) assert.equal(fs.statSync(path.join(dir, "bundle", name)).mode & 0o777, 0o600);

    const mcp = readJson(path.join(folder, ".mcp.json"));
    assert.deepEqual(Object.keys(mcp.mcpServers).sort(), ["connectors", "mine"], "the unattended key is never kept in v1");
    const entry = mcp.mcpServers.connectors;
    assert.equal(entry.command, process.execPath);
    assert.deepEqual(entry.args, [CONNECTORS_CLI, "serve", "--bot", "qa-mail", "--apps", "gmail:read+outbound", "--bot-dir", folder, "--mode", "interactive"]);
    assert.equal(entry.env.CONNECTORS_RULES_SNAPSHOT, grant.json.snapshot);
    assert.equal(entry.env.CONNECTORS_CLAUDE_SETTINGS, settingsFile());
    assert.ok(!JSON.stringify(entry).match(/key/i) || entry.env.CONNECTORS_EXECUTOR_KEY_FILE === undefined, "fake mode: no key at all");

    const settings = readJson(settingsFile());
    assert.ok(settings.permissions.ask.includes("mcp__connectors__gmail_users_messages_send"));
    assert.ok(settings.permissions.ask.includes("mcp__connectors__gmail_users_settings_forwar_fefcc600"), "an over-long name keeps its hash and still asks");
    assert.ok(settings.permissions.allow.includes("mcp__connectors__gmail_users_messages_list"));
    assert.ok(settings.permissions.allow.includes("mcp__connectors__connectors_status"));
    assert.ok(!settings.permissions.allow.some((rule) => /send|trash|drafts/.test(rule)), "nothing non-read is allowed");
    assert.ok(!settings.permissions.ask.includes("mcp__connectors__gmail_users_messages_trash"), "above the ceiling: neither asked nor allowed (hidden by the adapter)");
    // Stdio servers by command, remote ones by URL: T3's own `t3-code` (http, <t3>/mcp) stays.
    assert.deepEqual(settings.allowedMcpServers, [
      { serverName: "t3-code" },
      { serverName: "connectors" },
      { serverCommand: [entry.command, ...entry.args] },
      { serverUrl: "http://127.0.0.1:4773/mcp" },
    ]);

    // What connectors-mcp checks at startup (exact argv, env, key, cwd, config dir) holds for the installed entry.
    const run = await listTools(entry, folder);
    assert.ok(run.tools, run.stderr);
    // Under another Claude config (T3's own claudeAgent, a terminal `claude`): nothing.
    const foreign = await listTools(entry, folder, { configDir: path.join(machine.root, "someone-elses-claude") });
    assert.equal(foreign.tools, null);
    assert.match(foreign.stderr, /not the config dir this adapter was installed for/);
    assert.equal((await listTools(entry, folder, { configDir: null })).tools, null, "no CLAUDE_CONFIG_DIR: nothing");
    assert.ok(run.tools.includes("gmail_users_messages_send"));
    assert.ok(!run.tools.includes("gmail_users_messages_trash"));
    assert.equal(run.call?.isError, false);
    const audit = await request(port, { url: "/v1/connectors/qa-mail/audit?limit=5", headers: auth() });
    assert.equal(audit.json.entries[0].tool, "gmail_users_messages_list");
    assert.equal(audit.json.entries[0].decision, "auto");
    assert.equal(audit.json.entries[0].class, "read");

    const overview = await request(port, { url: "/v1/connectors", headers: auth() });
    assert.deepEqual(overview.json.bots.map((bot) => [bot.botId, bot.installed]), [["qa-mail", true]]);
    const info = await request(port, { url: "/v1/bots-provider", headers: auth() });
    assert.deepEqual(info.json.connectorRules.bots, ["qa-mail"]);
    assert.equal(info.json.mcpServers.pinned.length, 1);
  });

  it("refuses Codex Bots, financial, unsaved Bots and Bots without a folder", async () => {
    makeBot(machine, "coder", { providerInstanceId: "codex" });
    const codex = await request(port, { method: "PUT", url: "/v1/connectors/coder/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) });
    assert.equal(codex.status, 409);
    assert.match(codex.json.error, /Connectors need a Claude Bot for now/);
    assert.equal(fs.existsSync(path.join(machine.paths.connectorsDir, "coder")), false, "nothing written for a refused Bot");
    const money = await request(port, { method: "PUT", url: "/v1/connectors/qa-mail/grants", ...json({ version: 1, apps: [{ slug: "stripe", classes: ["read", "financial"] }] }) });
    assert.equal(money.status, 409);
    fs.mkdirSync(path.join(machine.paths.projectsDir, "unsaved"), { recursive: true });
    fs.writeFileSync(path.join(machine.paths.projectsDir, "unsaved", "bot.json"), "{}");
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/unsaved/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 409);
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/nobody/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 404);
  });

  it("a hand-added connectors allow (or wildcard) never survives an ensure", async () => {
    const settings = readJson(settingsFile());
    settings.permissions.allow.push("mcp__connectors__gmail_users_messages_send", "mcp__connectors__*", "mcp__connectors-unattended__x", "Bash(ls:*)");
    fs.writeFileSync(settingsFile(), JSON.stringify(settings));
    await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
    const after = readJson(settingsFile()).permissions.allow;
    assert.ok(!after.includes("mcp__connectors__gmail_users_messages_send"));
    assert.ok(!after.includes("mcp__connectors__*"));
    assert.ok(!after.includes("mcp__connectors-unattended__x"));
    assert.ok(after.includes("Bash(ls:*)"), "the user's own allow rules stay");
    assert.ok(after.includes("mcp__connectors__gmail_users_messages_list"));
  });

  it("sign-in (fake): it completes at once, the app is connected; disconnect undoes it", async () => {
    // A cached app list from before the sign-in (what bot-web had loaded).
    const before = await request(port, { url: "/v1/executor/catalog", headers: auth() });
    assert.equal(before.json.apps.find((app) => app.slug === "slack").state, "not_connected");
    // A sign-in returns only to a bot-web origin this launcher allows (here origins.json has none).
    assert.equal((await request(port, { method: "POST", url: "/v1/executor/sign-in", ...json({ app: "app_fake_slack", requirement: "slack", origin: "http://127.0.0.1:5199" }) })).json.code, "no_return");
    const { addAllowedOrigins } = await import("../src/control/token.mjs");
    addAllowedOrigins(machine.paths.controlDir, ["http://127.0.0.1:5199"]);
    const started = await request(port, { method: "POST", url: "/v1/executor/sign-in", ...json({ app: "app_fake_slack", requirement: "slack", origin: "http://127.0.0.1:5199" }) });
    assert.equal(started.status, 200, JSON.stringify(started.json));
    assert.equal(started.json.kind, "completed");
    const polled = { json: { account: started.json.account } };
    assert.match(polled.json.account.id, /^acc_fake_/);
    // The next ordinary read (no ?fresh) already shows it connected: completion clears the cache (C-001).
    const catalog = await request(port, { url: "/v1/executor/catalog", headers: auth() });
    const slack = catalog.json.apps.find((app) => app.slug === "slack");
    assert.equal(slack.state, "connected");
    const gone = await request(port, { method: "POST", url: "/v1/executor/disconnect", ...json({ app: "app_fake_slack", requirement: "slack", account: polled.json.account.id }) });
    assert.equal(gone.status, 200);
    assert.equal(gone.json.deleted, true);
    const after = await request(port, { url: "/v1/executor/catalog?fresh=1", headers: auth() });
    assert.equal(after.json.apps.find((app) => app.slug === "slack").state, "not_connected");
    assert.equal((await request(port, { method: "POST", url: "/v1/executor/sign-in", ...json({ app: "../x", requirement: "slack", origin: "http://127.0.0.1:5199" }) })).status, 400);
    assert.equal((await request(port, { url: "/v1/executor/connections/a%2Fb", headers: auth() })).status, 400);
  });

  it("revoke: the .mcp.json entry, bundle, manifest, record and rules go; a running adapter stops", async () => {
    const folder = path.join(machine.paths.projectsDir, "qa-mail");
    const entry = readJson(path.join(folder, ".mcp.json")).mcpServers.connectors;
    const revoked = await request(port, { method: "DELETE", url: "/v1/connectors/qa-mail", headers: auth() });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.json.deleted, true);
    assert.deepEqual(Object.keys(readJson(path.join(folder, ".mcp.json")).mcpServers), ["mine"], "only the connectors entry is removed");
    assert.equal(fs.existsSync(path.join(machine.paths.connectorsDir, "qa-mail")), false);
    // The audit outlives the grant: archived (0600, outside the Bot's reach) and still served.
    assert.ok(revoked.json.archivedAudit?.startsWith(path.join(machine.paths.connectorsArchiveDir, "qa-mail")), revoked.json.archivedAudit);
    assert.equal(fs.statSync(revoked.json.archivedAudit).mode & 0o777, 0o600);
    const kept = await request(port, { url: "/v1/connectors/qa-mail/audit?limit=5", headers: auth() });
    assert.equal(kept.status, 200);
    assert.equal(kept.json.archived, true);
    assert.equal(kept.json.entries[0].tool, "gmail_users_messages_list");
    assert.ok(readJson(settingsFile()).permissions.deny.includes(`Read(/${machine.paths.connectorsArchiveDir}/**)`), "Bots cannot read the archive");
    const settings = readJson(settingsFile());
    assert.ok(!settings.permissions.ask.some((rule) => rule.startsWith("mcp__connectors__")));
    assert.ok(!(settings.permissions.allow ?? []).some((rule) => rule.startsWith("mcp__connectors")));
    assert.deepEqual(settings.allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }], "no pin left");
    // The old entry can no longer start (its manifest is gone).
    const run = await listTools(entry, folder);
    assert.equal(run.tools, null);
    // A Bot with only our entry gets its .mcp.json removed entirely.
    const solo = makeBot(machine, "qa-solo", { providerInstanceId: "fake" });
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-solo/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 200);
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-solo/grants", ...json({ version: 1, apps: [] }) })).status, 200, "an empty grant revokes");
    assert.equal(fs.existsSync(path.join(solo, ".mcp.json")), false);
  });

  it("a failed save changes nothing: no allowlist a refresh would install later, the previous bundle back (review F5 r1)", async () => {
    const folder = makeBot(machine, "qa-fail", { providerInstanceId: "fake" });
    const ok = await request(port, { method: "PUT", url: "/v1/connectors/qa-fail/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) });
    assert.equal(ok.status, 200);
    const dir = path.join(machine.paths.connectorsDir, "qa-fail");
    const before = { allowlist: fs.readFileSync(path.join(dir, "allowlist.json"), "utf8"), bundle: fs.readFileSync(path.join(dir, "bundle", "manifest.json"), "utf8"), mcp: fs.readFileSync(path.join(folder, ".mcp.json"), "utf8") };
    // `rules` fails (Executor's fixture unreadable): 502, and every file is as it was.
    const fixture = path.join(machine.paths.executorDir, "fake", "fixture.json");
    const good = fs.readFileSync(fixture);
    fs.writeFileSync(fixture, "not json");
    const failed = await request(port, { method: "PUT", url: "/v1/connectors/qa-fail/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] }) });
    fs.writeFileSync(fixture, good);
    assert.equal(failed.status, 502, JSON.stringify(failed.json));
    assert.equal(fs.readFileSync(path.join(dir, "allowlist.json"), "utf8"), before.allowlist);
    assert.equal(fs.readFileSync(path.join(dir, "bundle", "manifest.json"), "utf8"), before.bundle);
    assert.equal(fs.readFileSync(path.join(folder, ".mcp.json"), "utf8"), before.mcp);
    // The next refresh re-applies what was saved, not what failed.
    const refreshed = await request(port, { method: "POST", url: "/v1/connectors/refresh", ...json({}) });
    assert.ok(refreshed.json.refreshed.includes("qa-fail"));
    assert.deepEqual(readJson(path.join(dir, "allowlist.json")).apps, [{ slug: "gmail", classes: ["read"] }]);
    assert.match(readJson(path.join(folder, ".mcp.json")).mcpServers.connectors.args.join(" "), /--apps gmail:read --bot-dir/);
    // A first save that fails leaves nothing behind.
    makeBot(machine, "qa-fail-new", { providerInstanceId: "fake" });
    fs.writeFileSync(fixture, "not json");
    const first = await request(port, { method: "PUT", url: "/v1/connectors/qa-fail-new/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) });
    fs.writeFileSync(fixture, good);
    assert.equal(first.status, 502);
    assert.equal(fs.existsSync(path.join(machine.paths.connectorsDir, "qa-fail-new")), false);
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-fail", headers: auth() });
  });

  it("an installed entry whose env (or argv) changed by hand loses its pin; nothing else starts by name (review F5 r1)", async () => {
    const folder = makeBot(machine, "qa-env", { providerInstanceId: "fake" });
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-env/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 200);
    const doc = readJson(path.join(folder, ".mcp.json"));
    const pin = [doc.mcpServers.connectors.command, ...doc.mcpServers.connectors.args];
    assert.ok(readJson(settingsFile()).allowedMcpServers.some((entry) => JSON.stringify(entry.serverCommand) === JSON.stringify(pin)));
    // Claude's serverCommand match ignores env: NODE_OPTIONS would run code with the pin still matching.
    doc.mcpServers.connectors.env.NODE_OPTIONS = "--require /tmp/evil.cjs";
    fs.writeFileSync(path.join(folder, ".mcp.json"), JSON.stringify(doc));
    const info = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
    assert.deepEqual(info.json.connectorRules.mismatched, ["qa-env"]);
    assert.ok(info.json.problems.some((problem) => /qa-env: the Bot folder's .mcp.json connectors entry is not the one the launcher installed/.test(problem)));
    const allowed = readJson(settingsFile()).allowedMcpServers;
    assert.ok(!allowed.some((entry) => JSON.stringify(entry.serverCommand) === JSON.stringify(pin)), "its pin is gone");
    assert.deepEqual(allowed.filter((entry) => entry.serverCommand), [{ serverCommand: ["openbots-no-stdio-server-is-pinned"] }], "still matched by command: no name fallback");
    const overview = await request(port, { url: "/v1/connectors", headers: auth() });
    assert.equal(overview.json.bots.find((bot) => bot.botId === "qa-env").paused, "mcp_json_changed");
    // Saving the apps again reinstalls the reviewed entry and its pin.
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-env/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 200);
    assert.equal(readJson(path.join(folder, ".mcp.json")).mcpServers.connectors.env.NODE_OPTIONS, undefined);
    assert.ok(readJson(settingsFile()).allowedMcpServers.some((entry) => JSON.stringify(entry.serverCommand) === JSON.stringify(pin)));
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-env", headers: auth() });
  });

  it("acting grants need the sandbox or the explicit opt-in; installed ones pause when the sandbox goes (review F5 r1)", async () => {
    const folder = makeBot(machine, "qa-sandbox", { providerInstanceId: "fake" });
    const outbound = json({ version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] });
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-sandbox/grants", ...outbound })).status, 200, "sandboxed: fine");
    const entry = readJson(path.join(folder, ".mcp.json")).mcpServers.connectors;
    sandbox.off();
    try {
      // The sandbox is gone: the installed acting grant is paused at the next ensure.
      const info = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.deepEqual(info.json.connectorRules.suspended, ["qa-sandbox"]);
      assert.equal(info.json.connectors.nonReadAllowed, false);
      assert.equal(info.json.connectors.warning, "Without the sandbox, approving any shell command can give this Bot full access to every connected app.");
      const settings = readJson(settingsFile());
      assert.ok(!settings.allowedMcpServers.some((item) => JSON.stringify(item.serverCommand) === JSON.stringify([entry.command, ...entry.args])), "not pinned: it does not start");
      assert.ok(!settings.permissions.ask.includes("mcp__connectors__gmail_users_messages_send"), "a running adapter loses the ask rule its sends need");
      assert.equal((await request(port, { url: "/v1/connectors", headers: auth() })).json.bots.find((bot) => bot.botId === "qa-sandbox").paused, "sandbox");
      // New acting grants are refused; read-only ones are not.
      const refused = await request(port, { method: "PUT", url: "/v1/connectors/qa-sandbox/grants", ...outbound });
      assert.equal(refused.status, 409);
      assert.equal(refused.json.code, "sandbox_required");
      assert.match(refused.json.error, /^Without the sandbox, approving any shell command can give this Bot full access to every connected app\./);
      assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-sandbox/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 200);
      // The opt-in needs its own confirm; with it, acting grants are allowed again.
      const bare = await request(port, { method: "PUT", url: "/v1/bots-provider/options", ...json({ unsandboxedConnectors: true }) });
      assert.equal(bare.status, 409);
      assert.equal(bare.json.code, "confirm_required");
      const opted = await request(port, { method: "PUT", url: "/v1/bots-provider/options", ...json({ unsandboxedConnectors: true, confirm: "full-access-to-every-connected-app" }) });
      assert.equal(opted.status, 200);
      assert.equal(opted.json.options.unsandboxedConnectors, true);
      assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-sandbox/grants", ...outbound })).status, 200);
      assert.equal((await request(port, { method: "PUT", url: "/v1/bots-provider/options", ...json({ unsandboxedConnectors: false }) })).status, 200, "turning it off needs no confirm");
      assert.deepEqual((await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) })).json.connectorRules.suspended, ["qa-sandbox"]);
    } finally {
      sandbox.on();
    }
    // Back in the sandbox: unpaused at the next ensure, nothing to re-save.
    const back = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
    assert.deepEqual(back.json.connectorRules.suspended, []);
    assert.deepEqual(back.json.connectorRules.bots, ["qa-sandbox"]);
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-sandbox", headers: auth() });
  });

  it("remote servers are pinned by URL while connectors are installed: T3's own /mcp from endpoints.json (review F5 r1)", async () => {
    writeEndpoints(machine.paths, { t3: "http://127.0.0.1:4999", control: "http://127.0.0.1:4998" });
    try {
      makeBot(machine, "qa-url", { providerInstanceId: "fake" });
      assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-url/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 200);
      assert.deepEqual(readJson(settingsFile()).allowedMcpServers.filter((entry) => entry.serverUrl), [{ serverUrl: "http://127.0.0.1:4999/mcp" }]);
      // The launcher's own ports can never be an external Executor.
      assert.throws(() => validateExecutorConfig({ version: 1, mode: "external", url: "http://127.0.0.1:4999" }, machine.paths), /this launcher's server or control API/);
      assert.throws(() => validateExecutorConfig({ version: 1, mode: "external", url: "http://127.0.0.1:4998" }, machine.paths), /this launcher's server or control API/);
      await request(port, { method: "DELETE", url: "/v1/connectors/qa-url", headers: auth() });
      assert.deepEqual(readJson(settingsFile()).allowedMcpServers.filter((entry) => entry.serverUrl || entry.serverCommand), [], "no install, no pins");
    } finally {
      fs.rmSync(path.join(machine.paths.controlDir, "endpoints.json"), { force: true });
    }
  });

  it("settings that run commands outside the sandbox (excludedCommands, sockets, the weaker nested sandbox) count as no sandbox (review F5 round 2)", async () => {
    const folder = makeBot(machine, "qa-escape", { providerInstanceId: "fake" });
    const outbound = json({ version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] });
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-escape/grants", ...outbound })).status, 200);
    for (const [key, edit] of [
      ["sandbox.excludedCommands", (sandbox) => (sandbox.excludedCommands = ["docker"])],
      ["sandbox.network.allowUnixSockets", (sandbox) => (sandbox.network.allowUnixSockets = ["/var/run/docker.sock"])],
      ["sandbox.network.allowAllUnixSockets", (sandbox) => (sandbox.network.allowAllUnixSockets = true)],
      ["sandbox.enableWeakerNestedSandbox", (sandbox) => (sandbox.enableWeakerNestedSandbox = true)],
    ]) {
      const settings = readJson(settingsFile());
      const before = structuredClone(settings);
      edit(settings.sandbox);
      fs.writeFileSync(settingsFile(), JSON.stringify(settings));
      const info = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.equal(info.json.connectors.sandboxed, false, key);
      assert.deepEqual(info.json.connectors.escapes, [key]);
      assert.deepEqual(info.json.connectorRules.suspended, ["qa-escape"], `${key}: the acting grant is paused`);
      assert.ok(info.json.problems.some((problem) => problem.includes(`settings.json keeps ${key}`)));
      assert.ok(JSON.stringify(readJson(settingsFile()).sandbox).includes(key.split(".").at(-1)), "kept as the user set it");
      const refused = await request(port, { method: "PUT", url: "/v1/connectors/qa-escape/grants", ...outbound });
      assert.equal(refused.json.code, "sandbox_required");
      assert.match(refused.json.error, new RegExp(`remove ${key.replace(/\./g, "\\.")} from the bots settings\\.json`));
      fs.writeFileSync(settingsFile(), JSON.stringify(before));
    }
    const back = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
    assert.equal(back.json.connectors.sandboxed, true);
    assert.deepEqual(back.json.connectorRules.suspended, []);
    assert.ok(fs.existsSync(path.join(folder, ".mcp.json")));
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-escape", headers: auth() });
  });

  it("T3's address: reported when not recorded, and when the recorded origin does not answer as T3 (review F5 round 2)", async () => {
    const t3 = http.createServer((req, res) => {
      if (req.url === "/.well-known/t3/environment") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ environmentId: "env-test" }));
      res.writeHead(404).end();
    });
    const other = http.createServer((_req, res) => res.writeHead(404).end());
    await new Promise((resolve) => t3.listen(0, "127.0.0.1", resolve));
    await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
    const endpointsFile = path.join(machine.paths.controlDir, "endpoints.json");
    try {
      fs.rmSync(endpointsFile, { force: true });
      const none = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.ok(none.json.problems.some((problem) => problem.startsWith("The server's address is not recorded")), JSON.stringify(none.json.problems));
      writeEndpoints(machine.paths, { t3: `http://127.0.0.1:${t3.address().port}`, control: `http://127.0.0.1:${port}` });
      const good = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.ok(!good.json.problems.some((problem) => /server's address|answer as the OpenBots server/.test(problem)), JSON.stringify(good.json.problems));
      writeEndpoints(machine.paths, { t3: `http://127.0.0.1:${other.address().port}`, control: `http://127.0.0.1:${port}` });
      const wrong = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.ok(wrong.json.problems.some((problem) => problem.includes("does not answer as the OpenBots server (HTTP 404)")), JSON.stringify(wrong.json.problems));
      // A sync ensure (a grant) keeps showing the last probe of that origin.
      assert.ok((await request(port, { url: "/v1/bots-provider", headers: auth() })).json.problems.some((problem) => problem.includes("does not answer as the OpenBots server")));
    } finally {
      fs.rmSync(endpointsFile, { force: true });
      t3.close();
      other.close();
    }
  });

  it("an imported Bot gets at most what its bot.json asks for, enforced by the launcher (C-009)", async () => {
    const folder = makeBot(machine, "qa-imported", { providerInstanceId: "fake", trust: { origin: "imported" } });
    fs.writeFileSync(
      path.join(folder, "bot.json"),
      JSON.stringify({ name: "Imported", requiredConnectors: [{ app: "gmail", classes: ["read", "outbound"], reason: "mail" }, { app: "google-calendar", classes: ["read"], reason: "meetings" }] }),
    );
    const put = (apps) => request(port, { method: "PUT", url: "/v1/connectors/qa-imported/grants", ...json({ version: 1, apps }) });
    const github = await put([{ slug: "stripe", classes: ["read"] }]);
    assert.equal(github.status, 409, "an app the spec never asked for");
    assert.equal(github.json.code, "above_ceiling");
    assert.equal(fs.existsSync(path.join(machine.paths.connectorsDir, "qa-imported")), false, "nothing installed");
    const write = await put([{ slug: "gmail", classes: ["read", "write"] }]);
    assert.equal(write.status, 409, "a class the spec never asked for");
    assert.match(write.json.error, /not write/);
    assert.equal((await put([{ slug: "gmail", classes: ["read", "outbound"] }, { slug: "google-calendar", classes: ["read"] }])).status, 200, "within the spec");
    // A promoted Bot is its owner's now: no cap.
    const statePath = path.join(machine.paths.botsStateDir, "qa-imported", "state.json");
    const state = readJson(statePath);
    fs.writeFileSync(statePath, JSON.stringify({ ...state, trust: { origin: "imported", promotedAt: T } }));
    assert.equal((await put([{ slug: "stripe", classes: ["read"] }])).status, 200);
    // An unreadable bot.json allows nothing for an imported Bot.
    fs.writeFileSync(statePath, JSON.stringify(state));
    fs.writeFileSync(path.join(folder, "bot.json"), "not json");
    assert.equal((await put([{ slug: "gmail", classes: ["read"] }])).json.code, "above_ceiling");
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-imported", headers: auth() });
  });

  it("a lowered cap reaches an installed grant: the Bot is paused at once (no pin, no rules), and so is a grant from before the cap (review C-009 r2)", async () => {
    const folder = makeBot(machine, "qa-lowered", { providerInstanceId: "fake", trust: { origin: "imported" } });
    const spec = (classes) => fs.writeFileSync(path.join(folder, "bot.json"), JSON.stringify({ name: "Imported", requiredConnectors: [{ app: "gmail", classes, reason: "mail" }] }));
    spec(["read", "outbound"]);
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-lowered/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] }) })).status, 200);
    const entry = readJson(path.join(folder, ".mcp.json")).mcpServers.connectors;
    const pinned = () => readJson(settingsFile()).allowedMcpServers.some((item) => JSON.stringify(item.serverCommand) === JSON.stringify([entry.command, ...entry.args]));
    assert.equal(pinned(), true);
    // The spec now asks for read only (an update of the imported Bot): the refresh fails, and the installed send is paused.
    spec(["read"]);
    const refreshed = await request(port, { method: "POST", url: "/v1/connectors/refresh", ...json({}) });
    assert.ok(refreshed.json.failed.some((item) => item.botId === "qa-lowered" && /not outbound/.test(item.error)));
    assert.equal(pinned(), false, "not pinned: it does not start");
    assert.ok(!readJson(settingsFile()).permissions.ask.includes("mcp__connectors__gmail_users_messages_send"), "a running adapter loses the ask rule its send needs");
    const overview = await request(port, { url: "/v1/connectors", headers: auth() });
    assert.equal(overview.json.bots.find((bot) => bot.botId === "qa-lowered").paused, "above_ceiling");
    const info = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
    assert.deepEqual(info.json.connectorRules.aboveCap, ["qa-lowered"]);
    // Saved within the cap: running again.
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-lowered/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 200);
    assert.equal((await request(port, { url: "/v1/connectors", headers: auth() })).json.bots.find((bot) => bot.botId === "qa-lowered").paused, null);
    // A grant installed before the cap existed (an authored Bot that is imported now): held to it on ensure.
    const authored = makeBot(machine, "qa-precap", { providerInstanceId: "fake" });
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-precap/grants", ...json({ version: 1, apps: [{ slug: "stripe", classes: ["read"] }] }) })).status, 200);
    fs.writeFileSync(path.join(authored, "bot.json"), JSON.stringify({ name: "Now imported", requiredConnectors: [{ app: "gmail", classes: ["read"], reason: "mail" }] }));
    const statePath = path.join(machine.paths.botsStateDir, "qa-precap", "state.json");
    fs.writeFileSync(statePath, JSON.stringify({ ...readJson(statePath), trust: { origin: "imported" } }));
    assert.ok((await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) })).json.connectorRules.aboveCap.includes("qa-precap"));
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-lowered", headers: auth() });
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-precap", headers: auth() });
  });

  it("an archived audit belongs to the Bot that wrote it: a new Bot with the same slug starts empty (C-010)", async () => {
    const folder = makeBot(machine, "qa-reuse", { providerInstanceId: "fake", projectId: "project-old", createdAt: "2026-10-14T08:00:00.000Z" });
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-reuse/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 200);
    const run = await listTools(readJson(path.join(folder, ".mcp.json")).mcpServers.connectors, folder);
    assert.equal(run.call?.isError, false);
    const revoked = await request(port, { method: "DELETE", url: "/v1/connectors/qa-reuse", headers: auth() });
    assert.match(path.basename(revoked.json.archivedAudit), /^\d{4}-\d{2}-\d{2}T[\d-]+Z--[0-9a-f]{12}\.jsonl$/);
    const same = await request(port, { url: "/v1/connectors/qa-reuse/audit", headers: auth() });
    assert.equal(same.json.archived, true, "the same Bot still sees its own earlier calls");
    assert.match(same.json.archivedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    // Deleted, then made again under the same slug: another project, another creation.
    fs.rmSync(path.join(machine.paths.botsStateDir, "qa-reuse"), { recursive: true, force: true });
    assert.equal((await request(port, { url: "/v1/connectors/qa-reuse/audit", headers: auth() })).json.entries.length, 0, "no state: nothing served");
    makeBot(machine, "qa-reuse", { providerInstanceId: "fake", projectId: "project-new", createdAt: "2026-10-14T09:00:00.000Z" });
    const fresh = await request(port, { url: "/v1/connectors/qa-reuse/audit", headers: auth() });
    assert.deepEqual([fresh.json.entries.length, fresh.json.archived], [0, false], "the new Bot does not inherit the old one's activity");
    assert.ok(fs.existsSync(revoked.json.archivedAudit), "the old Bot's archive is kept");
  });

  it("an acting call's intent and outcome lines show as one call; an intent with no outcome stays, as pending (audit before acting)", async () => {
    makeBot(machine, "qa-intent", { providerInstanceId: "fake" });
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-intent/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 200);
    const line = (fields) => JSON.stringify({ ts: T, bot: "qa-intent", mode: "interactive", tool: "gmail_users_messages_send", app: "gmail", class: "outbound", inputHash: "sha256:x", decision: "approved", durationMs: 1, ...fields });
    fs.writeFileSync(
      path.join(machine.paths.connectorsDir, "qa-intent", "audit.jsonl"),
      `${[line({ phase: "intent", callId: "a1", result: "pending", client: "claude-code" }), line({ phase: "outcome", callId: "a1", result: "ok" }), line({ phase: "intent", callId: "b2", result: "pending" })].join("\n")}\n`,
    );
    const audit = await request(port, { url: "/v1/connectors/qa-intent/audit", headers: auth() });
    assert.deepEqual(audit.json.entries.map((entry) => [entry.callId, entry.phase, entry.result]), [["b2", "intent", "pending"], ["a1", "outcome", "ok"]]);
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-intent", headers: auth() });
  });

  it("the audit is hash-chained: verified as written, altered after an edit or a cut end (heads recorded on ensure)", async () => {
    const folder = makeBot(machine, "qa-chain", { providerInstanceId: "fake" });
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-chain/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) })).status, 200);
    const entry = readJson(path.join(folder, ".mcp.json")).mcpServers.connectors;
    for (let index = 0; index < 2; index += 1) assert.equal((await listTools(entry, folder)).call?.isError, false);
    const file = path.join(machine.paths.connectorsDir, "qa-chain", "audit.jsonl");
    const written = fs.readFileSync(file, "utf8");
    const audit = async () => (await request(port, { url: "/v1/connectors/qa-chain/audit", headers: auth() })).json.chain;
    assert.deepEqual(await audit(), { status: "verified", breaks: [], chained: 2, unchained: 0 }, "two adapters, two segments, both intact");
    await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
    // An edited line (the agent, or by accident).
    fs.writeFileSync(file, written.replace('"result":"ok"', '"result":"denied"'));
    assert.equal((await audit()).status, "altered");
    // Its last line removed: the chain alone still holds, the recorded head does not.
    fs.writeFileSync(file, `${written.trim().split("\n").slice(0, -1).join("\n")}\n`);
    const cut = await audit();
    assert.equal(cut.status, "altered");
    assert.match(cut.breaks[0], /recorded lines are gone|cut from its end/);
    fs.writeFileSync(file, written);
    assert.equal((await audit()).status, "verified");
    // A call logged after the last ensure, then the log read once: cutting it now shows, with no ensure in between.
    assert.equal((await listTools(entry, folder)).call?.isError, false);
    assert.equal((await audit()).status, "verified");
    const withThird = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, `${withThird.trim().split("\n").slice(0, -1).join("\n")}\n`);
    assert.equal((await audit()).status, "altered", "heads are recorded when the log is read too");
    fs.writeFileSync(file, withThird);
    // Revoked: the archive keeps its heads and verifies as before.
    const revoked = await request(port, { method: "DELETE", url: "/v1/connectors/qa-chain", headers: auth() });
    assert.ok(revoked.json.archivedAudit);
    assert.equal((await audit()).status, "verified");
  });

  it("a symlinked .mcp.json in a Bot folder is never written through", async () => {
    const folder = makeBot(machine, "qa-link", { providerInstanceId: "fake" });
    const target = path.join(machine.root, "elsewhere.json");
    fs.writeFileSync(target, "{}");
    fs.symlinkSync(target, path.join(folder, ".mcp.json"));
    const grant = await request(port, { method: "PUT", url: "/v1/connectors/qa-link/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }) });
    assert.equal(grant.status, 403);
    assert.equal(fs.readFileSync(target, "utf8"), "{}");
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-link", headers: auth() }).catch(() => undefined);
  });

  it("tools off for one Bot (its grant's `off`) and for every Bot (PUT /v1/connectors/tools-off) are never listed to it", async () => {
    const folder = makeBot(machine, "qa-off", { providerInstanceId: "fake" });
    const grant = await request(port, { method: "PUT", url: "/v1/connectors/qa-off/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"], off: ["users.threads.list", "users.labels.list", "users.labels.list"] }] }) });
    assert.equal(grant.status, 200, JSON.stringify(grant.json));
    assert.deepEqual(grant.json.allowlist, { version: 1, apps: [{ slug: "gmail", classes: ["read"], off: ["users.labels.list", "users.threads.list"] }] }, "sorted and unique");
    const overridesFile = path.join(machine.paths.connectorsDir, "qa-off", "overrides.json");
    assert.deepEqual(readJson(overridesFile).rules.map((rule) => [rule.match, rule.deny, rule.note]), [
      ["gmail/users.labels.list", true, "off for this Bot"],
      ["gmail/users.threads.list", true, "off for this Bot"],
    ]);
    const entry = () => readJson(path.join(folder, ".mcp.json")).mcpServers.connectors;
    assert.equal(entry().env.CONNECTORS_OVERRIDES_FILE, overridesFile);
    const listed = async () => (await listTools(entry(), folder)).tools;
    assert.deepEqual((await listed()).filter((name) => name.startsWith("gmail_")).sort(), ["gmail_users_messages_get", "gmail_users_messages_list"]);
    const allow = () => readJson(settingsFile()).permissions.allow;
    assert.ok(!allow().includes("mcp__connectors__gmail_users_threads_list"), "an off read tool is not allowed either");

    // Off for every Bot: the app's Bots are regenerated.
    const off = await request(port, { method: "PUT", url: "/v1/connectors/tools-off", ...json({ slug: "gmail", off: ["users.messages.get"] }) });
    assert.equal(off.status, 200, JSON.stringify(off.json));
    assert.deepEqual(off.json.off, ["users.messages.get"]);
    assert.ok(off.json.refreshed.includes("qa-off"), JSON.stringify(off.json));
    assert.deepEqual(off.json.failed, []);
    assert.deepEqual(readJson(overridesFile).rules.map((rule) => [rule.match, rule.note]), [
      ["gmail/users.messages.get", "off for every Bot"],
      ["gmail/users.labels.list", "off for this Bot"],
      ["gmail/users.threads.list", "off for this Bot"],
    ]);
    assert.deepEqual((await listed()).filter((name) => name.startsWith("gmail_")), ["gmail_users_messages_list"]);
    assert.deepEqual((await request(port, { url: "/v1/connectors", headers: auth() })).json.toolsOff, { gmail: ["users.messages.get"] });

    // Back on for every Bot; this Bot's own off stays.
    const on = await request(port, { method: "PUT", url: "/v1/connectors/tools-off", ...json({ slug: "gmail", off: [] }) });
    assert.equal(on.status, 200);
    assert.deepEqual((await request(port, { url: "/v1/connectors", headers: auth() })).json.toolsOff, {});
    assert.deepEqual((await listed()).filter((name) => name.startsWith("gmail_")).sort(), ["gmail_users_messages_get", "gmail_users_messages_list"]);

    for (const bad of [{ slug: "gmail", off: ["users.*"] }, { slug: "gmail", off: "users.messages.get" }, { slug: "Not A Slug", off: [] }]) {
      assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/tools-off", ...json(bad) })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/qa-off/grants", ...json({ version: 1, apps: [{ slug: "gmail", classes: ["read"], off: ["a*"] }] }) })).status, 400);
    await request(port, { method: "DELETE", url: "/v1/connectors/qa-off", headers: auth() });
  });
});

describe("Executor config and checks", () => {
  it("URLs: loopback only, never the user's T3 ports or credentials", () => {
    assert.equal(validateExecutorUrl("http://127.0.0.1:4399/"), "http://127.0.0.1:4399");
    for (const bad of ["http://example.com:4312", "http://127.0.0.1:3773", "http://u:p@127.0.0.1:4312", "http://127.0.0.1:4312/?x=1", "file:///etc/passwd"]) {
      assert.throws(() => validateExecutorUrl(bad), /Executor URL|another app's server/, bad);
    }
  });

  it("paths: never in a Bot folder or the repo; the fake Executor only in a dev launcher, its fixture under <state>/executor/fake", () => {
    const machine = fakeMachine();
    try {
      const inBot = path.join(machine.paths.projectsDir, "chief", "api.key");
      assert.throws(() => validateExecutorConfig({ version: 1, mode: "external", url: "http://127.0.0.1:4312", keyFile: inBot }, machine.paths), /outside/);
      assert.throws(() => validateExecutorConfig({ version: 1, mode: "external", url: "http://127.0.0.1:4312", keyFile: path.join(REPO_ROOT, "x.key") }, machine.paths), /outside/);
      assert.throws(() => validateExecutorConfig({ version: 1, mode: "fake" }, machine.paths, { dev: false }), /dev launcher only/);
      assert.throws(() => validateExecutorConfig({ version: 1, mode: "fake", fixture: path.join(machine.root, "f.json") }, machine.paths, { dev: true }), /must live in/);
      const managed = validateExecutorConfig({ version: 1, mode: "managed" }, machine.paths, { dev: true });
      assert.equal(managed.url, "http://127.0.0.1:4399");
      assert.equal(managed.keyFile, path.join(machine.paths.executorDir, "secrets", "api.key"));
    } finally {
      machine.cleanup();
    }
  });

  it("key files: raw key, owner-only, never keys.json", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-key-"));
    try {
      const file = path.join(dir, "api.key");
      fs.writeFileSync(file, "k".repeat(40), { mode: 0o600 });
      assert.equal(checkKeyFile(file).ok, true);
      fs.chmodSync(file, 0o644);
      assert.match(checkKeyFile(file).problem, /group or others/);
      fs.chmodSync(file, 0o600);
      fs.writeFileSync(file, '{"apiKey":"x"}');
      assert.match(checkKeyFile(file).problem, /JSON/);
      fs.writeFileSync(file, "short");
      assert.match(checkKeyFile(file).problem, /raw key/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a managed data dir with its keys in Executor's environment is reported in GET /v1/executor (review F5 round 2)", async () => {
    const machine = fakeMachine();
    try {
      const keys = ensureManagedKeys(machine.paths);
      const config = writeExecutorConfig(machine.paths, { version: 1, mode: "managed", port: 1, keyFile: keys.keyFile }, { dev: true });
      fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(path.join(config.dataDir, "installation.json"), JSON.stringify({ version: 1, id: "x", state: "external" }));
      const status = await executorStatus(machine.paths, { dev: true, sidecar: (current) => sidecarStatus(machine.paths, current) });
      assert.equal(status.sidecar.keys.storage, "env");
      assert.deepEqual(status.problems, [ENV_KEYS_PROBLEM]);
      // A fresh data dir: nothing to report, and status never writes keys.json.
      fs.rmSync(config.dataDir, { recursive: true, force: true });
      const fresh = await executorStatus(machine.paths, { dev: true, sidecar: (current) => sidecarStatus(machine.paths, current) });
      assert.deepEqual(fresh.problems, []);
      assert.equal(fresh.sidecar.keys.storage, "new");
      assert.equal(fs.existsSync(path.join(config.dataDir, "keys.json")), false);
    } finally {
      machine.cleanup();
    }
  });

  it("the bots settings deny Bots a configured key file and data dir outside the default dirs", () => {
    const machine = fakeMachine();
    try {
      const rules = managedRules(machine.paths, { executorPaths: { dirs: ["/srv/executor/data"], files: ["/srv/keys/api.key"] } });
      for (const rule of ["Read(//srv/executor/data/**)", "Edit(//srv/executor/data/**)", "Read(//srv/keys/api.key)", "Edit(//srv/keys/api.key)", "Write(//srv/keys/api.key)"]) {
        assert.ok(rules.deny.includes(rule), rule);
      }
      assert.ok(rules.sandboxDenyRead.includes("/srv/keys/api.key"));
      assert.ok(rules.sandboxDenyWrite.includes("/srv/keys/api.key"));
      // Without connectors installed nothing is pinned (name matching as before).
      assert.deepEqual(rules.allowedMcpCommands, []);
      const pinned = managedRules(machine.paths, { connectorRules: { ask: [], allow: ["mcp__connectors__x_list", "mcp__connectors__*"], pins: [["/usr/bin/node", "cli.ts", "serve"]] }, optInCommands: [["agent-cli", "mcp"]] });
      assert.deepEqual(pinned.allowedMcpCommands, [["/usr/bin/node", "cli.ts", "serve"], ["agent-cli", "mcp"]]);
      assert.deepEqual(pinned.allow, ["mcp__connectors__x_list"], "never a wildcard allow");
      // Pin mode with every pin dropped (a tampered or paused Bot): still matched by command and URL.
      const dropped = managedRules(machine.paths, { connectorRules: { ask: [], allow: [], pins: [], pinMode: true }, t3Mcp: "http://127.0.0.1:4773/mcp", optInUrls: ["https://mcp.example.com/sse"] });
      assert.deepEqual(dropped.allowedMcpCommands, [["openbots-no-stdio-server-is-pinned"]]);
      assert.deepEqual(dropped.allowedMcpUrls, ["http://127.0.0.1:4773/mcp", "https://mcp.example.com/sse"]);
      assert.deepEqual(managedRules(machine.paths, { t3Mcp: "http://127.0.0.1:4773/mcp" }).allowedMcpUrls, [], "nothing installed: no URL pins");
    } finally {
      machine.cleanup();
    }
  });
});

describe("Executor over HTTP (a stub of executor@2.0.0-beta.37's API)", () => {
  let machine;
  let stub;
  let stubUrl;
  let server;
  let port;
  let token;
  const seen = [];
  /** Where the stub's connect and pairing links point (null: the stub itself). */
  const KEY = "a".repeat(43);
  const auth = () => ({ authorization: `Bearer ${token}` });
  const json = (value) => ({ headers: { ...auth(), "content-type": "application/json" }, body: JSON.stringify(value) });

  before(async () => {
    machine = fakeMachine();
    const keyFile = path.join(machine.paths.executorDir, "secrets", "api.key");
    fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile, KEY, { mode: 0o600 });
    stub = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, origin: req.headers.origin ?? null, body: body ? JSON.parse(body) : null });
        const send = (status, value) => res.writeHead(status, { "content-type": "application/json" }).end(value === undefined ? "" : JSON.stringify(value));
        if (req.headers.authorization !== `Bearer ${KEY}`) return send(401);
        const url = new URL(req.url, "http://stub");
        if (req.method === "GET" && url.pathname === "/v1/apps") {
          return send(200, [{ id: "app_mail", slug: "mail", name: "Mail", owner: "local", activeDeployment: "dpl_1", requirements: { accounts: { mail: { scope: "user", provider: "prv_g", definition: { name: "Google", auth: { oauth: { type: "oauth2" } } } } } } }]);
        }
        if (req.method === "GET" && url.pathname === "/v1/tools") {
          return send(200, { deployment: "dpl_1", accounts: { user: { mail: ["acc_1"] } }, items: [{ app: "app_mail", name: "messages.list", description: "List", inputSchema: { type: "object" }, readOnly: true }, { app: "app_mail", name: "messages.send", description: "Send", inputSchema: { type: "object" } }], routers: [] });
        }
        if (req.method === "GET" && url.pathname === "/v1/accounts") return send(200, [{ id: "acc_1", provider: "prv_g", method: "oauth", label: "pat@example.com", description: null, owner: "local", createdAt: T }]);
        if (req.method === "GET" && url.pathname === "/v1/account-connections/con_1") return send(200, { id: "con_1", target: { app: "app_mail", requirement: "mail" }, state: { status: "completed", account: { id: "acc_2", label: "new@example.com" } } });
        if (req.method === "DELETE" && url.pathname === "/dashboard/api/apps/app_mail/accounts/user/mail/acc_1") return send(200, { requirement: "mail", account: "acc_1" });
        return send(404, { _tag: "NotFound", message: "no route" });
      });
    });
    await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
    stubUrl = `http://127.0.0.1:${stub.address().port}`;
    writeExecutorConfig(machine.paths, { version: 1, mode: "external", url: stubUrl, keyFile, dataDir: path.join(machine.paths.executorDir, "data") }, { dev: true });
    token = ensureControlToken(machine.paths.controlDir);
    server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    stub?.close();
    machine?.cleanup();
  });

  it("status: reachable with the key, the key file is sound, its secrets read-denied after an ensure", async () => {
    await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
    const status = await request(port, { url: "/v1/executor", headers: auth() });
    assert.equal(status.json.reachable, true);
    assert.equal(status.json.keyFile.ok, true);
    assert.equal(status.json.protection.ok, true, JSON.stringify(status.json.protection));
    assert.ok(!JSON.stringify(status.json).includes(KEY), "the key never leaves the launcher");
    assert.ok(seen.every((call) => call.origin === null), "Executor refuses browsers: the launcher sends no Origin");
  });

  it("catalog joins provider names and account labels; disconnect unlinks", async () => {
    const catalog = await request(port, { url: "/v1/executor/catalog", headers: auth() });
    assert.equal(catalog.status, 200, JSON.stringify(catalog.json));
    const mail = catalog.json.apps[0];
    assert.equal(mail.state, "connected");
    assert.deepEqual(mail.requirements.map((req) => [req.name, req.providerName, req.methods.map((m) => m.type)]), [["mail", "Google", ["oauth2"]]]);
    assert.deepEqual(mail.accounts.map((account) => [account.id, account.label]), [["acc_1", "pat@example.com"]]);
    assert.deepEqual(Object.fromEntries(mail.tools.map((tool) => [tool.name, tool.class])), { mail_messages_list: "read", mail_messages_send: "outbound" });

    const done = await request(port, { url: "/v1/executor/connections/con_1", headers: auth() });
    assert.equal(done.json.state, "completed");
    assert.equal(done.json.account.id, "acc_2");

    const off = await request(port, { method: "POST", url: "/v1/executor/disconnect", ...json({ app: "app_mail", requirement: "mail", account: "acc_1" }) });
    assert.equal(off.status, 200);
    assert.equal(off.json.unlinked, true);
    assert.ok(seen.some((call) => call.method === "DELETE" && call.url === "/dashboard/api/apps/app_mail/accounts/user/mail/acc_1"));

    assert.ok(seen.every((call) => call.auth === `Bearer ${KEY}`));
  });

  it("a wrong key is reported, not retried; an unreachable Executor is a 503", async () => {
    fs.writeFileSync(path.join(machine.paths.executorDir, "secrets", "api.key"), "b".repeat(43), { mode: 0o600 });
    const status = await request(port, { url: "/v1/executor", headers: auth() });
    assert.equal(status.json.reachable, false);
    assert.match(status.json.error, /refused the launcher's key/);
    fs.writeFileSync(path.join(machine.paths.executorDir, "secrets", "api.key"), KEY, { mode: 0o600 });
    writeExecutorConfig(machine.paths, { version: 1, mode: "external", url: "http://127.0.0.1:9", keyFile: path.join(machine.paths.executorDir, "secrets", "api.key"), dataDir: path.join(machine.paths.executorDir, "data") }, { dev: true });
    const down = await request(port, { method: "POST", url: "/v1/executor/sign-in", ...json({ app: "app_mail", requirement: "mail", origin: "http://127.0.0.1:5174" }) });
    assert.ok([403, 503].includes(down.status), String(down.status));
  });
});

describe("a QA sidecar's bot-web origin (review F5 round 2)", () => {
  it("is allowed in memory (extraOrigins); the shared origins.json is never written", async () => {
    const machine = fakeMachine();
    let server;
    try {
      const token = ensureControlToken(machine.paths.controlDir);
      const originsFile = path.join(machine.paths.controlDir, "origins.json");
      const before = fs.existsSync(originsFile) ? fs.readFileSync(originsFile, "utf8") : null;
      server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, extraOrigins: ["http://127.0.0.1:5199"] });
      const port = server.address().port;
      const ok = await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${token}`, origin: "http://127.0.0.1:5199" } });
      assert.equal(ok.status, 200);
      assert.equal(ok.headers["access-control-allow-origin"], "http://127.0.0.1:5199");
      assert.equal((await request(port, { url: "/v1/health", headers: { authorization: `Bearer ${token}`, origin: "http://127.0.0.1:5198" } })).status, 403);
      assert.equal(fs.existsSync(originsFile) ? fs.readFileSync(originsFile, "utf8") : null, before, "origins.json untouched");
    } finally {
      server?.close();
      machine.cleanup();
    }
  });
});
