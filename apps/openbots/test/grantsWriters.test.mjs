// Grant writes (control/grants.mjs) and a refresh of them, in one process and from two: the launcher
// applies and revokes a Bot's grant (PUT/DELETE /v1/connectors/:botId), and refreshes every
// installed Bot (POST /v1/connectors/refresh, tools-off); the CLI refreshes them in its own process
// (`openbots executor start` after Executor moved: executorCli.mjs followAddress -> refreshGrants).
// A refresh re-applies the grant it reads. One that read before a grant was narrowed or revoked and
// wrote after put the wider grant back: its bundle, allowlist, the Bot's .mcp.json entry, the install
// record and so the ask/allow rules and the serverCommand pin.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { BOTS_SETTINGS_LOCK, ensureBotsSettings } from "../src/control/botsSettings.mjs";

import { controlPaths } from "../src/control/config.mjs";
import { installFakeFixture, writeExecutorConfig } from "../src/control/executor.mjs";
import { applyGrants, grantLockFile, refreshGrants, revokeAll } from "../src/control/grants.mjs";
import { REPO_ROOT, resolveLayout } from "../src/paths.mjs";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
/** How long the other process holds its write, at most, unless told to go on. */
const HOLD_MS = 20_000;
const FIXTURE = path.join(REPO_ROOT, "packages", "connectors-mcp", "integration", "fake-executor.json");
const T = "2026-10-14T07:30:00Z";

function machine() {
  // Short: the Bots' temp root must fit the sandbox's sockets whatever the host's temp folder is.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "og-")));
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home, ancestorsTop: root });
  paths.sandboxTrials = { macTrial: () => "turned off by this test" };
  installFakeFixture(paths, FIXTURE);
  writeExecutorConfig(paths, { version: 1, mode: "fake" }, { dev: true });
  return { root, home, layout, paths };
}

function makeBot(paths, slug) {
  const folder = path.join(paths.projectsDir, slug);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "bot.json"), JSON.stringify({ name: slug }));
  fs.mkdirSync(path.join(paths.botsStateDir, slug), { recursive: true });
  const state = {
    stateVersion: 1, slug, environmentId: "env-1", projectId: `project-${slug}`, workspaceRoot: `/srv/projects/${slug}`, homeThreadId: "thread-1", previousThreadIds: [],
    placement: { section: null, pinned: false, hidden: false }, primary: false, providerInstanceId: "fake", model: null,
    install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: T, baseFiles: {} }, trust: { origin: "authored" },
    routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], createdAt: T, updatedAt: T,
  };
  fs.writeFileSync(path.join(paths.botsStateDir, slug, "state.json"), JSON.stringify(state));
  return folder;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const WIDE = { version: 1, apps: [{ slug: "gmail", classes: ["read"] }, { slug: "slack", classes: ["read"] }] };
const NARROW = { version: 1, apps: [{ slug: "gmail", classes: ["read"] }] };

/** What the Bot may use now, from every file that decides it. */
function granted(paths, botId, folder) {
  const dir = path.join(paths.connectorsDir, botId);
  const exists = (name) => fs.existsSync(path.join(dir, name));
  const settings = readJson(path.join(paths.claudeBotsDir, "settings.json"));
  const mcp = fs.existsSync(path.join(folder, ".mcp.json")) ? readJson(path.join(folder, ".mcp.json")) : { mcpServers: {} };
  const entry = mcp.mcpServers?.connectors ?? null;
  return {
    allowlist: exists("allowlist.json") ? readJson(path.join(dir, "allowlist.json")).apps.map((app) => app.slug) : null,
    installed: exists("installed.json") ? readJson(path.join(dir, "installed.json")).entry.args[5] : null,
    mcpJson: entry === null ? null : entry.args[5],
    manifest: exists("manifest.json") ? (readJson(path.join(dir, "manifest.json")).apps ?? []).map((app) => app.app).sort() : null,
    pins: (settings.allowedMcpServers ?? []).filter((server) => Array.isArray(server.serverCommand)).map((server) => server.serverCommand[6]),
  };
}

describe("a Bot's grant with a refresh running beside it", () => {
  const roots = [];
  after(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });

  it("a refresh started while a grant is narrowed never puts the wider grant back (one process)", async () => {
    const m = machine();
    roots.push(m.root);
    const folder = makeBot(m.paths, "mail");
    await applyGrants(m.paths, "mail", WIDE, { dev: true });
    assert.deepEqual(granted(m.paths, "mail", folder), { allowlist: ["gmail", "slack"], installed: "gmail:read,slack:read", mcpJson: "gmail:read,slack:read", manifest: ["gmail", "slack"], pins: ["gmail:read,slack:read"] });
    const narrowed = applyGrants(m.paths, "mail", NARROW, { dev: true });
    const refreshed = refreshGrants(m.paths, {}, { dev: true });
    await narrowed;
    const refresh = await refreshed;
    assert.deepEqual(refresh.failed, []);
    assert.deepEqual(granted(m.paths, "mail", folder), { allowlist: ["gmail"], installed: "gmail:read", mcpJson: "gmail:read", manifest: ["gmail"], pins: ["gmail:read"] });
  });

  it("a refresh started while a grant is revoked never installs it again (one process)", async () => {
    const m = machine();
    roots.push(m.root);
    const folder = makeBot(m.paths, "mail");
    await applyGrants(m.paths, "mail", WIDE, { dev: true });
    const revoked = revokeAll(m.paths, "mail");
    const refreshed = refreshGrants(m.paths, {}, { dev: true });
    await revoked;
    await refreshed;
    assert.deepEqual(granted(m.paths, "mail", folder), { allowlist: null, installed: null, mcpJson: null, manifest: null, pins: [] });
  });
});

/**
 * Another process on the same state, held at a point it reports: `refresh` is the CLI's refresh
 * (`openbots executor start` after Executor moved), held once it has read what to re-apply and
 * before it writes; `ensure` is any other process's ensure of the Bots' settings, held between its
 * reads and its write. It writes `ready` when held, then waits for `go` (at most HOLD_MS).
 */
function other(m, kind, signals, holdMs = HOLD_MS) {
  const code = `
    import * as fs from "node:fs";
    import * as path from "node:path";
    const { controlPaths } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/config.mjs")).href)});
    const { resolveLayout } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "paths.mjs")).href)});
    const root = ${JSON.stringify(m.root)};
    const home = ${JSON.stringify(m.home)};
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "opne-bots-dev") } });
    const paths = controlPaths(layout, { home, ancestorsTop: root });
    paths.sandboxTrials = { macTrial: () => "turned off by this test" };
    const ready = ${JSON.stringify(signals.ready)};
    const go = ${JSON.stringify(signals.go)};
    // From the hold itself, not the script's start: a slow import must not use up the hold.
    const holdMs = ${holdMs};
    if (${JSON.stringify(kind)} === "refresh") {
      const { refreshGrants } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/grants.mjs")).href)});
      const hold = async () => {
        const until = Date.now() + holdMs;
        fs.writeFileSync(ready, String(process.pid));
        while (!fs.existsSync(go) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20));
      };
      const result = await refreshGrants(paths, {}, { dev: true, beforeApply: hold });
      process.stdout.write(JSON.stringify(result));
    } else {
      const { ensureBotsSettings } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/botsSettings.mjs")).href)});
      const nap = new Int32Array(new SharedArrayBuffer(4));
      const hold = () => {
        const until = Date.now() + holdMs;
        fs.writeFileSync(ready, String(process.pid));
        while (!fs.existsSync(go) && Date.now() < until) Atomics.wait(nap, 0, 0, 20);
      };
      ensureBotsSettings(paths, { beforeWrite: hold });
      process.stdout.write("{}");
    }
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => child.once("close", (exitCode) => resolve({ exitCode, stdout, stderr })));
  return { child, exited };
}

async function until(what, check, deadlineMs = 30_000) {
  const deadline = Date.now() + deadlineMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`${what} never happened in ${deadlineMs} ms`);
    await sleep(10);
  }
}

describe("a Bot's grant written by two processes", () => {
  const roots = [];
  const children = [];
  after(() => {
    // A child still held (a failed assertion) is stopped by its own pid before its folder goes.
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });

  /** A Bot granted WIDE, and the other process held at `kind`'s point. */
  async function held(kind, holdMs) {
    const m = machine();
    roots.push(m.root);
    const folder = makeBot(m.paths, "mail");
    await applyGrants(m.paths, "mail", WIDE, { dev: true });
    const signals = { ready: path.join(m.root, "ready"), go: path.join(m.root, "go") };
    const run = other(m, kind, signals, holdMs);
    children.push(run.child);
    await until(`the other process's ${kind} being held`, () => fs.existsSync(signals.ready));
    const go = async () => {
      fs.writeFileSync(signals.go, "");
      const result = await run.exited;
      assert.equal(result.exitCode, 0, result.stderr);
      return JSON.parse(result.stdout);
    };
    return { m, folder, go, exited: run.exited };
  }

  it("a revoke while the CLI refreshes: the revoked grant is never installed again", async () => {
    const { m, folder, go } = await held("refresh");
    const revoked = revokeAll(m.paths, "mail");
    // A revoke that does not wait for the refresh is done by now.
    await sleep(300);
    const refreshed = await go();
    await revoked;
    assert.deepEqual(refreshed, { refreshed: ["mail"], failed: [] }, "the other process re-applied the grant it read, before the revoke");
    assert.deepEqual(granted(m.paths, "mail", folder), { allowlist: null, installed: null, mcpJson: null, manifest: null, pins: [] });
  });

  it("a grant narrowed while the CLI refreshes: the wider grant never comes back", async () => {
    const { m, folder, go } = await held("refresh");
    const narrowed = applyGrants(m.paths, "mail", NARROW, { dev: true });
    await sleep(300);
    await go();
    await narrowed;
    assert.deepEqual(granted(m.paths, "mail", folder), { allowlist: ["gmail"], installed: "gmail:read", mcpJson: "gmail:read", manifest: ["gmail"], pins: ["gmail:read"] });
  });

  it("a grant the other process holds too long is refused before anything is written (409 grant_busy)", async () => {
    const { m, folder, go } = await held("refresh");
    await assert.rejects(applyGrants(m.paths, "mail", NARROW, { dev: true, lockTimeoutMs: 500 }), (error) => error.status === 409 && error.code === "grant_busy" && /Another OpenBots command \(pid \d+\)/.test(error.message));
    assert.deepEqual(granted(m.paths, "mail", folder).allowlist, ["gmail", "slack"], "nothing of the refused grant was written");
    await go();
    assert.ok(!fs.existsSync(grantLockFile(m.paths, "mail")), "the lock is released");
  });

  it("lock order: an ensure never waits for a grant another process holds", async () => {
    const { m, go } = await held("refresh");
    const startedAt = Date.now();
    ensureBotsSettings(m.paths, { lockTimeoutMs: 5_000 });
    assert.ok(Date.now() - startedAt < 5_000, "the ensure ran while the grant was held");
    await go();
  });

  it("lock order: a grant whose ensure finds another process's ensure under way waits for it, then writes", async () => {
    // Held for a fixed time: this process's ensure waits for it on this thread.
    const { m, folder, exited } = await held("ensure", 3_000);
    assert.ok(fs.existsSync(path.join(m.paths.controlDir, BOTS_SETTINGS_LOCK)), "the other process holds the settings lock");
    await applyGrants(m.paths, "mail", NARROW, { dev: true });
    const result = await exited;
    assert.equal(result.exitCode, 0, result.stderr);
    assert.deepEqual(granted(m.paths, "mail", folder), { allowlist: ["gmail"], installed: "gmail:read", mcpJson: "gmail:read", manifest: ["gmail"], pins: ["gmail:read"] });
    assert.ok(!fs.existsSync(grantLockFile(m.paths, "mail")), "the grant lock is released");
  });
});
