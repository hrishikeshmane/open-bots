import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { getBotState, putBotState, writeBotMcpConnectors } from "../src/control/bots.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { personaDriverOf, refreshAgentsFiles } from "../src/control/personaRefresh.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { createSessionRestarter, RESTART_RETRY_MS } from "../src/control/sessionRestarts.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { loadPersonaKit } from "../src/limits/kit.mjs";
import { resolveLayout } from "../src/paths.mjs";

// bot-kit, from source (as the launcher loads it): the folder a save writes, and its digests.
const botKit = await import(new URL("../../../packages/bot-kit/src/bots/index.ts", import.meta.url).href);
const domain = await import(new URL("../../../packages/bot-kit/src/domain/index.ts", import.meta.url).href);
const kit = await loadPersonaKit();

const HOME_THREAD = "57e43924-67b6-4dea-b8c9-10b68bd8f42f";
const OLD_THREAD = "01259c27-e762-43d5-abb1-288c1a6a94e3";
const NOW = "2026-10-16T09:00:00.000Z";

function fakeMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-persona-")));
  const state = path.join(root, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: root });
  return { root, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** An AGENTS.md an older OpenBots wrote: the same Bot, without the newest working rule. */
const olderAgents = (agents) => agents.replace(/^- If you have the delegate_task tool.*\n/m, "");

/**
 * A Bot as an older OpenBots saved it: bot.json and AGENTS.md (without the newest rule) on disk,
 * a stored state whose `generated` holds both digests. `agents` changes what AGENTS.md says.
 */
function seedBot(paths, { name, provider = "claude-bots", agents = (old) => old, threads = [HOME_THREAD] }) {
  const driver = personaDriverOf(provider);
  const template = botKit.findTemplate("chief-of-staff");
  const plan = botKit.planNewBot({
    draft: { ...botKit.draftFromTemplate(template, { model: { instanceId: provider, model: "m" }, avatar: { shape: "pill", color: "#4b9cf5" } }), name },
    template,
    context: { root: paths.projectsDir, taken: [], now: NOW, createdWith: "test", driver },
  });
  const folder = path.join(paths.projectsDir, plan.slug);
  fs.mkdirSync(folder, { recursive: true });
  const old = olderAgents(plan.files["AGENTS.md"]);
  assert.notEqual(old, plan.files["AGENTS.md"], "the current rules add a line");
  fs.writeFileSync(path.join(folder, "bot.json"), plan.files["bot.json"]);
  fs.writeFileSync(path.join(folder, "AGENTS.md"), agents(old), { mode: 0o640 });
  fs.chmodSync(path.join(folder, "AGENTS.md"), 0o640);
  const generated = { ...plan.generated, "AGENTS.md": domain.integrityOf(old) };
  putBotState(paths, plan.slug, stateOf(paths, plan.slug, { provider, generated, threads }));
  return { botId: plan.slug, folder, current: plan.files["AGENTS.md"], old, generated };
}

function stateOf(paths, slug, { provider, generated, threads }) {
  return {
    stateVersion: 1,
    slug,
    environmentId: "env-1",
    projectId: `project-${slug}`,
    workspaceRoot: path.join(paths.projectsDir, slug),
    homeThreadId: threads[0],
    previousThreadIds: threads.slice(1),
    placement: { section: null, pinned: false, hidden: false, label: null },
    primary: false,
    providerInstanceId: provider,
    model: null,
    install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: "2026-10-14T07:30:00Z", baseFiles: {} },
    trust: { origin: "authored" },
    routines: {},
    grants: [],
    generated,
    memory: { audiences: {} },
    rooms: [],
    createdAt: "2026-10-14T07:30:00Z",
    updatedAt: "2026-10-14T07:30:00Z",
  };
}

const read = (file) => fs.readFileSync(file, "utf8");
const agentsOf = (bot) => path.join(bot.folder, "AGENTS.md");

describe("the AGENTS.md refresh on ensure", () => {
  it("rewrites an untouched AGENTS.md from bot.json and records its digest over the stored revision", () => {
    const machine = fakeMachine();
    try {
      const bot = seedBot(machine.paths, { name: "Chief", threads: [HOME_THREAD, OLD_THREAD] });
      const before = getBotState(machine.paths, bot.botId);
      const result = refreshAgentsFiles(machine.paths, { kit, now: () => NOW });
      assert.deepEqual(result, { refreshed: [{ botId: bot.botId, projectId: `project-${bot.botId}`, threadIds: [HOME_THREAD, OLD_THREAD] }], kept: [], failed: [] });
      assert.equal(read(agentsOf(bot)), bot.current);
      assert.match(read(agentsOf(bot)), /If you have the delegate_task tool/);
      assert.equal(fs.statSync(agentsOf(bot)).mode & 0o777, 0o640, "its mode kept");
      const after = getBotState(machine.paths, bot.botId);
      assert.notEqual(after.headers.etag, before.headers.etag);
      assert.equal(after.body.generated["AGENTS.md"], domain.integrityOf(bot.current));
      assert.equal(after.body.generated["bot.json"], bot.generated["bot.json"], "the other digests stay");
      assert.equal(after.body.updatedAt, NOW);
      // What the edit page compares: no drift now.
      assert.equal(after.body.generated["AGENTS.md"], domain.integrityOf(read(agentsOf(bot))));
    } finally {
      machine.cleanup();
    }
  });

  it("is idempotent: a second pass writes nothing", () => {
    const machine = fakeMachine();
    try {
      const bot = seedBot(machine.paths, { name: "Chief" });
      assert.equal(refreshAgentsFiles(machine.paths, { kit }).refreshed.length, 1);
      const inode = fs.statSync(agentsOf(bot)).ino;
      const revision = getBotState(machine.paths, bot.botId).headers.etag;
      assert.deepEqual(refreshAgentsFiles(machine.paths, { kit }), { refreshed: [], kept: [], failed: [] });
      assert.equal(fs.statSync(agentsOf(bot)).ino, inode, "not rewritten");
      assert.equal(getBotState(machine.paths, bot.botId).headers.etag, revision, "the state not written");
    } finally {
      machine.cleanup();
    }
  });

  it("leaves a hand-edited AGENTS.md (drift), an edited bot.json and a folder without a state alone", () => {
    const machine = fakeMachine();
    try {
      const drifted = seedBot(machine.paths, { name: "Drifted", agents: (old) => `${old}\n- My own rule.\n` });
      const respecced = seedBot(machine.paths, { name: "Respecced" });
      fs.writeFileSync(path.join(respecced.folder, "bot.json"), read(path.join(respecced.folder, "bot.json")).replace('"Respecced"', '"Respecced (mine)"'));
      const unsaved = path.join(machine.paths.projectsDir, "unsaved");
      fs.mkdirSync(unsaved);
      fs.writeFileSync(path.join(unsaved, "AGENTS.md"), "mine\n");
      const files = [agentsOf(drifted), agentsOf(respecced), path.join(unsaved, "AGENTS.md")].map((file) => [file, read(file)]);
      const revisions = [drifted, respecced].map((bot) => getBotState(machine.paths, bot.botId).headers.etag);
      const result = refreshAgentsFiles(machine.paths, { kit });
      assert.deepEqual(result, {
        refreshed: [],
        kept: [
          { botId: drifted.botId, reason: "agents-edited" },
          { botId: respecced.botId, reason: "spec-changed" },
        ],
        failed: [],
      });
      for (const [file, content] of files) assert.equal(read(file), content);
      assert.deepEqual([drifted, respecced].map((bot) => getBotState(machine.paths, bot.botId).headers.etag), revisions);
    } finally {
      machine.cleanup();
    }
  });

  it("renders Codex's form for a codex-bots Bot (Codex reads only AGENTS.md)", () => {
    const machine = fakeMachine();
    try {
      const bot = seedBot(machine.paths, { name: "Coder", provider: "codex-bots" });
      assert.match(bot.old, /## Soul/);
      assert.equal(refreshAgentsFiles(machine.paths, { kit }).refreshed.length, 1);
      assert.equal(read(agentsOf(bot)), bot.current);
      assert.match(read(agentsOf(bot)), /## Soul/);
      assert.match(read(agentsOf(bot)), /If you have the delegate_task tool/);
    } finally {
      machine.cleanup();
    }
  });

  it("keeps a save that lands meanwhile: files changed after the plan, or a state with another digest", () => {
    const machine = fakeMachine();
    try {
      // The files change between the plan and the write: nothing written.
      const a = seedBot(machine.paths, { name: "Raced" });
      const edit = `${a.old}- Saved meanwhile.\n`;
      const racing = { planAgentsRefresh: (input) => (fs.writeFileSync(agentsOf(a), edit), kit.planAgentsRefresh(input)) };
      assert.deepEqual(refreshAgentsFiles(machine.paths, { kit: racing }).kept, [{ botId: a.botId, reason: "changed-meanwhile" }]);
      assert.equal(read(agentsOf(a)), edit);
    } finally {
      machine.cleanup();
    }
    const machine2 = fakeMachine();
    try {
      // The state changes (not its AGENTS.md digest) after it was read: the digest is recorded over the new revision.
      const b = seedBot(machine2.paths, { name: "Placed" });
      const bump = (generated) => {
        const stored = getBotState(machine2.paths, b.botId);
        putBotState(machine2.paths, b.botId, { ...stored.body, placement: { ...stored.body.placement, pinned: true }, generated: generated(stored.body.generated) }, { ifMatch: stored.headers.etag });
      };
      const placing = { planAgentsRefresh: (input) => (bump((g) => g), kit.planAgentsRefresh(input)) };
      assert.equal(refreshAgentsFiles(machine2.paths, { kit: placing }).refreshed.length, 1);
      const after = getBotState(machine2.paths, b.botId).body;
      assert.equal(after.placement.pinned, true, "the other write stands");
      assert.equal(after.generated["AGENTS.md"], domain.integrityOf(b.current));
      // A save recorded another digest meanwhile: its digest stands.
      fs.writeFileSync(agentsOf(b), b.old);
      bump((g) => ({ ...g, "AGENTS.md": domain.integrityOf(b.old) }));
      const theirs = domain.integrityOf("saved meanwhile");
      const saved = { planAgentsRefresh: (input) => (bump((g) => ({ ...g, "AGENTS.md": theirs })), kit.planAgentsRefresh(input)) };
      assert.equal(refreshAgentsFiles(machine2.paths, { kit: saved }).failed.length, 0);
      assert.equal(getBotState(machine2.paths, b.botId).body.generated["AGENTS.md"], theirs);
    } finally {
      machine2.cleanup();
    }
  });
});

/**
 * Every file created (an open with O_CREAT) and every rename while `body` runs, with what the
 * rename's target folder held right before it (the CommonJS fs behind every `import * as fs`,
 * patched and synced, as in fsguard.test.mjs).
 */
function recordWrites(body, { afterRename = () => {} } = {}) {
  const cjsFs = createRequire(import.meta.url)("node:fs");
  const originals = { openSync: cjsFs.openSync, renameSync: cjsFs.renameSync };
  const created = [];
  const renames = [];
  // Where a path really is (the launcher writes through open folders, /proc/self/fd/N/<name> on Linux).
  const real = (file) => {
    try {
      return path.join(fs.realpathSync(path.dirname(String(file))), path.basename(String(file)));
    } catch {
      return String(file);
    }
  };
  cjsFs.openSync = (file, flags, ...rest) => {
    if (typeof flags === "number" && (flags & fs.constants.O_CREAT) !== 0) created.push(real(file));
    return originals.openSync(file, flags, ...rest);
  };
  cjsFs.renameSync = (from, to) => {
    renames.push({ from: real(from), to: real(to), beside: fs.readdirSync(path.dirname(String(to))) });
    const landed = real(to);
    originals.renameSync(from, to);
    afterRename(landed);
  };
  syncBuiltinESMExports();
  try {
    return { result: body(), created, renames };
  } finally {
    Object.assign(cjsFs, originals);
    syncBuiltinESMExports();
  }
}

describe("the launcher's writes into a Bot folder (security review: no temp file the Bot can reach)", () => {
  it("AGENTS.md and .mcp.json: made in <control>/tmp and renamed in, never a temp file in the Bot folder", () => {
    const machine = fakeMachine();
    try {
      const bot = seedBot(machine.paths, { name: "Chief" });
      const launcherTmp = path.join(machine.paths.controlDir, "tmp");
      const refresh = recordWrites(() => refreshAgentsFiles(machine.paths, { kit }));
      assert.equal(refresh.result.refreshed.length, 1);
      const mcp = recordWrites(() => writeBotMcpConnectors(machine.paths, bot.botId, { command: "/bin/true", args: [] }));
      assert.equal(JSON.parse(read(path.join(bot.folder, ".mcp.json"))).mcpServers.connectors.command, "/bin/true");
      for (const { created, renames } of [refresh, mcp]) {
        const intoFolder = renames.filter(({ to }) => path.dirname(to) === bot.folder);
        assert.equal(intoFolder.length, 1);
        assert.equal(path.dirname(intoFolder[0].from), launcherTmp, "renamed in from the launcher's dir");
        assert.equal(intoFolder[0].beside.filter((name) => name.startsWith(".tmp-")).length, 0, "no temp file in the folder before the rename");
        assert.deepEqual(created.filter((file) => file.startsWith(`${bot.folder}${path.sep}`)), [], "nothing created in the Bot folder");
      }
      assert.deepEqual(fs.readdirSync(launcherTmp), [], "no leftovers");
      assert.deepEqual(fs.readdirSync(bot.folder).filter((name) => name.startsWith(".tmp-")), []);
    } finally {
      machine.cleanup();
    }
  });

  it("records no digest for an AGENTS.md that doesn't hold what was written right after the rename, and reports it", () => {
    const machine = fakeMachine();
    try {
      const bot = seedBot(machine.paths, { name: "Chief" });
      const revision = getBotState(machine.paths, bot.botId).headers.etag;
      const { result } = recordWrites(() => refreshAgentsFiles(machine.paths, { kit }), {
        afterRename: (file) => file.endsWith("AGENTS.md") && fs.appendFileSync(file, "- and mine\n"),
      });
      assert.deepEqual(result.refreshed, []);
      assert.equal(result.failed.length, 1);
      assert.match(result.failed[0].error, /AGENTS\.md changed right after it was written/);
      assert.equal(getBotState(machine.paths, bot.botId).headers.etag, revision, "no digest recorded");
      // The edit page reports it as drift; the next ensure keeps it (agents-edited).
      assert.deepEqual(refreshAgentsFiles(machine.paths, { kit }).kept, [{ botId: bot.botId, reason: "agents-edited" }]);
    } finally {
      machine.cleanup();
    }
  });
});

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, json: raw.length ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe("the control API's ensure", () => {
  it("refreshes at start without restarting (T3 starts with it), and on POST ensure restarts the refreshed Bots' sessions", async () => {
    const machine = fakeMachine();
    const requests = [];
    const sessionRestarter = { request: async (bot) => (requests.push(bot), { restarted: bot.threadIds, later: [] }) };
    const token = ensureControlToken(machine.paths.controlDir);
    const call = (url) => request(port, { method: "POST", url, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" });
    let server;
    let port;
    try {
      const started = seedBot(machine.paths, { name: "Chief" });
      server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, codexEnsureEveryMs: 0, sessionRestarter });
      port = server.address().port;
      assert.equal(read(agentsOf(started)), started.current, "refreshed at start");
      assert.deepEqual(requests, [], "no session predates the start");

      const later = seedBot(machine.paths, { name: "Later" });
      assert.equal((await call("/v1/bots-provider/ensure")).status, 200);
      assert.equal(read(agentsOf(later)), later.current);
      assert.deepEqual(requests, [{ botId: later.botId, projectId: `project-${later.botId}`, threadIds: [HOME_THREAD] }]);
      // Idempotent: nothing more to refresh, nothing restarted.
      assert.equal((await call("/v1/bots-provider/ensure")).status, 200);
      assert.equal(requests.length, 1);

      // codex-bots' ensure refreshes too (its Bots share AGENTS.md).
      const coder = seedBot(machine.paths, { name: "Coder", provider: "codex-bots" });
      assert.equal((await call("/v1/codex-bots/ensure")).status, 200);
      assert.equal(read(agentsOf(coder)), coder.current);
      assert.deepEqual(requests.at(-1), { botId: coder.botId, projectId: `project-${coder.botId}`, threadIds: [HOME_THREAD] });
      assert.equal(requests.length, 2);
    } finally {
      server?.close();
      machine.cleanup();
    }
  });
});

describe("createSessionRestarter", () => {
  /** A fake T3: each thread's answers in turn ("restarted", "none", "busy", or an Error). */
  const fakeT3 = (answers, { projectThreads = {} } = {}) => {
    const calls = [];
    const session = {
      restartIdleSession: async (threadId) => {
        calls.push(threadId);
        const next = answers[threadId]?.shift() ?? "none";
        if (next instanceof Error) throw next;
        return next;
      },
      projectThreadIds: async (projectId) => projectThreads[projectId] ?? [],
    };
    return { calls, connect: (body) => body(session) };
  };
  const manualSchedule = () => {
    const queue = [];
    return { queue, schedule: (run, ms) => queue.push({ run, ms }), runNext: async () => queue.shift().run() };
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it("restarts the Bot's stored and project threads, and asks a busy one again on the backoff", async () => {
    const t3 = fakeT3({ a: ["restarted"], b: ["busy", "busy", "restarted"], c: ["none"] }, { projectThreads: { p: ["b", "c"] } });
    const timers = manualSchedule();
    const restarter = createSessionRestarter({ connect: t3.connect, schedule: timers.schedule });
    assert.deepEqual(await restarter.request({ projectId: "p", threadIds: ["a", "b"] }), { restarted: ["a", "c"], later: ["b"] });
    assert.deepEqual(t3.calls, ["a", "b", "c"]);
    assert.deepEqual(timers.queue.map((timer) => timer.ms), [RESTART_RETRY_MS[0]]);
    await timers.runNext();
    await settle();
    assert.deepEqual(timers.queue.map((timer) => timer.ms), [RESTART_RETRY_MS[1]]);
    await timers.runNext();
    await settle();
    assert.deepEqual(t3.calls, ["a", "b", "c", "b", "b"]);
    assert.deepEqual(timers.queue, [], "restarted: no more tries");
  });

  it("gives up after the last try, retries when T3 is unreachable, and stops once closed", async () => {
    const logs = [];
    const busy = fakeT3({ a: Array(10).fill("busy") });
    const timers = manualSchedule();
    const restarter = createSessionRestarter({ connect: busy.connect, schedule: timers.schedule, retryMs: [1, 2], log: (line) => logs.push(line) });
    await restarter.request({ threadIds: ["a"] });
    for (const ms of [1, 2]) {
      assert.equal(timers.queue[0].ms, ms);
      await timers.runNext();
      await settle();
    }
    assert.equal(busy.calls.length, 3);
    assert.deepEqual(timers.queue, []);
    assert.match(logs.at(-1), /stayed busy/);

    let reachable = false;
    const flaky = fakeT3({ a: [new Error("boom"), "restarted"] });
    const flakyTimers = manualSchedule();
    const flakyRestarter = createSessionRestarter({
      connect: (body) => (reachable ? flaky.connect(body) : Promise.reject(new Error("ECONNREFUSED"))),
      schedule: flakyTimers.schedule,
      log: (line) => logs.push(line),
    });
    assert.deepEqual(await flakyRestarter.request({ projectId: "p", threadIds: ["a"] }), { restarted: [], later: ["a"] });
    assert.match(logs.at(-1), /couldn't reach the server/);
    reachable = true;
    await flakyTimers.runNext(); // the thread's own error: tried again
    await settle();
    await flakyTimers.runNext();
    await settle();
    assert.deepEqual(flaky.calls, ["a", "a"]);
    assert.deepEqual(flakyTimers.queue, []);

    const closing = fakeT3({ a: ["busy", "restarted"] });
    const closingTimers = manualSchedule();
    const closed = createSessionRestarter({ connect: closing.connect, schedule: closingTimers.schedule });
    await closed.request({ threadIds: ["a"] });
    closed.close();
    await closingTimers.runNext();
    await settle();
    assert.deepEqual(closing.calls, ["a"], "nothing after close");
  });
});
