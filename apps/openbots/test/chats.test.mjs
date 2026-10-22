// Side chats (docs/hld/side-chats.md): the launcher's delete of one chat, what it removes outside the
// Bot folder (only that chat's sessions and log), what it refuses, and BotState chatThreadIds.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { validateBotState } from "../src/control/botState.mjs";
import { CHAT_ROUTE_SCOPES, chatsRoutes, chatThreadIdsChanged, repairClaudeSession } from "../src/control/chatsApi.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { botFolderSpellings, claudeProjectKey, storedThreadIds, t3ThreadSegment } from "../src/control/transcripts.mjs";
import { resolveLayout } from "../src/paths.mjs";

/** The Bot's project (a server-made thread id names it). */
const PROJECT = "5b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const OTHER_PROJECT = "8f7e6d5c-4b3a-4291-8e7d-6c5b4a392817";
const HOME = "57e43924-67b6-4dea-b8c9-10b68bd8f42f";
const OLD = "01259c27-e762-43d5-abb1-288c1a6a94e3";
const SIDE = "6f0c2b8e-4f7d-4d4b-9b1e-2a1c3d4e5f60";
const OTHER_SIDE = "7d1e3c9f-5a8e-4e5c-8c2f-3b2d4e5f6a71";
const SAME_FOLDER = "9a3f5e1b-7c9d-4f8e-9e4a-5d4f6a7b8c93";
const RUN = "thread:project:5b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e:3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99";
const S_SIDE = "a21d3f54-e8e8-48ad-98ac-c5df993aee44";
const S_HOME = "b35d4c19-903c-4c90-9f60-7bfe1aa9c73a";

const stored = (workspaceRoot, extra = {}) => ({
  stateVersion: 1,
  slug: "chief",
  environmentId: "env-1",
  projectId: PROJECT,
  workspaceRoot,
  homeThreadId: HOME,
  previousThreadIds: [OLD],
  placement: { section: null, pinned: false, hidden: false, label: null },
  primary: false,
  providerInstanceId: "claude-bots",
  model: null,
  install: { source: { kind: "authored" }, specId: "chief", version: "1.0.0", installedAt: "2026-10-14T07:30:00Z", baseFiles: {} },
  trust: { origin: "authored" },
  routines: {},
  grants: [],
  generated: {},
  memory: { audiences: {} },
  rooms: [],
  createdAt: "2026-10-14T07:30:00Z",
  updatedAt: "2026-10-14T07:30:00Z",
  ...extra,
});

function write(file, content = "x") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

const transcript = (cwd) => [{ type: "queue-operation", operation: "enqueue" }, { type: "user", cwd, sessionId: "s", message: { role: "user", content: "hi" } }].map((line) => `${JSON.stringify(line)}\n`).join("");
/** What Claude writes to a deleted chat's transcript when its session closes (QA-2 B2): no `cwd`. */
const closingRewrite = (sessionId) =>
  [{ type: "last-prompt", lastPrompt: "hello", leafUuid: "c8fbb951-3af3-4757-97ce-5660b5d2b118", sessionId }, { type: "atis-latch", atis: "", sessionId }, { type: "cost-state", sessionId, totalCostUSD: 0.000035 }]
    .map((line) => `${JSON.stringify(line)}\n`)
    .join("");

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

describe("DELETE /v1/bots/:bot/chats/:thread", () => {
  let root;
  let paths;
  let server;
  let port;
  let token;
  /** T3 as the launcher's session reads it: thread id → { workspaceRoot, nativeIds, projectId?, archived? }. */
  const threads = new Map();
  const deleted = [];
  const swept = [];
  let connected = true;
  const connect = async (run) => {
    if (!connected) throw Object.assign(new Error("T3 isn't up"), { status: 503 });
    return run({
      chatRecord: async (threadId) => {
        const thread = threads.get(threadId);
        return thread ? { threadId, projectId: thread.projectId ?? PROJECT, workspaceRoot: thread.workspaceRoot, nativeIds: thread.nativeIds } : null;
      },
      projectThreadIds: async (projectId) => [...threads].filter(([, thread]) => (thread.projectId ?? PROJECT) === projectId && !thread.archived).map(([id]) => id),
      archivedThreadIds: async (projectId) => [...threads].filter(([, thread]) => (thread.projectId ?? PROJECT) === projectId && thread.archived).map(([id]) => id),
      deleteThread: async (threadId) => {
        deleted.push(threadId);
        threads.delete(threadId);
      },
    });
  };
  const call = (method, url) => request(port, { method, url, headers: { authorization: `Bearer ${token}` } });

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-chats-")));
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
    paths = controlPaths(layout, { home: root });
    token = ensureControlToken(paths.controlDir);
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true, mode: 0o700 });
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, resweepMs: [], scheduleSweep: (run, ms) => swept.push({ run, ms }), t3Connect: connect });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  /** Bot `chief` with a home chat (and an earlier one) and a side chat, each with its own session and log; Bot `other` next to it. */
  function seed() {
    const folder = path.join(paths.projectsDir, "chief");
    write(path.join(folder, "bot.json"), "{}");
    write(path.join(paths.projectsDir, "other", "bot.json"), "{}");
    write(path.join(paths.botsStateDir, "chief", "state.json"), `${JSON.stringify(stored(folder, { chatThreadIds: [SIDE] }))}\n`);
    const [configured] = botFolderSpellings(paths, "chief");
    const project = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(configured));
    const logs = path.join(paths.t3Home, "userdata", "logs", "provider");
    threads.set(SIDE, { workspaceRoot: folder, nativeIds: [S_SIDE] });
    threads.set(HOME, { workspaceRoot: folder, nativeIds: [S_HOME] });
    threads.set(OTHER_SIDE, { workspaceRoot: path.join(paths.projectsDir, "other"), nativeIds: [] });
    threads.set(SAME_FOLDER, { workspaceRoot: folder, nativeIds: [], projectId: "project-2" });
    return {
      gone: {
        transcript: write(path.join(project, `${S_SIDE}.jsonl`), transcript(configured)),
        subagent: write(path.join(project, S_SIDE, "subagents", "agent-1.jsonl")),
        tasks: write(path.join(paths.claudeBotsDir, "tasks", S_SIDE, "1.json")),
        log: write(path.join(logs, `events.${SIDE}.log`)),
      },
      kept: {
        homeTranscript: write(path.join(project, `${S_HOME}.jsonl`), transcript(configured)),
        memory: write(path.join(project, "memory", "MEMORY.md")),
        homeLog: write(path.join(logs, `events.${HOME}.log`)),
        oldLog: write(path.join(logs, `events.${OLD}.log`)),
        homeTasks: write(path.join(paths.claudeBotsDir, "tasks", S_HOME, "1.json")),
      },
    };
  }

  it("deletes the chat in T3, then only its sessions' transcripts and its log; its log is swept again later", async () => {
    const { gone, kept } = seed();
    swept.length = 0;
    const result = await call("DELETE", `/v1/bots/chief/chats/${SIDE}`);
    assert.equal(result.status, 200, JSON.stringify(result.json));
    assert.equal(result.json.deleted, true);
    assert.deepEqual({ ...result.json.transcripts, bytes: undefined }, { sessions: 1, removed: 3, providerLogs: 1, codexSessions: 0, bytes: undefined, kept: [] });
    assert.deepEqual(deleted, [SIDE]);
    for (const [name, file] of Object.entries(gone)) assert.equal(fs.existsSync(file), false, name);
    for (const [name, file] of Object.entries(kept)) assert.ok(fs.existsSync(file), name);
    // T3 writes the closed session's last lines later, and a cut-off run can still append: the next
    // sweeps take the same sessions (only those that ran in the Bot folder) and the log.
    assert.deepEqual(swept.map((entry) => entry.ms), [3_000, 15_000, 120_000]);
    const late = write(gone.log);
    const lateTranscript = write(gone.transcript, transcript(botFolderSpellings(paths, "chief")[0]));
    swept[0].run();
    assert.equal(fs.existsSync(late), false);
    assert.equal(fs.existsSync(lateTranscript), false);
    assert.ok(fs.existsSync(kept.homeLog));
    assert.ok(fs.existsSync(kept.homeTranscript));
  });

  it("a transcript the chat's closing session writes back after the first sweep, with no folder in it, goes at the next sweep; one recording another folder stays (QA-2 B2)", async () => {
    const { gone, kept } = seed();
    swept.length = 0;
    const result = await call("DELETE", `/v1/bots/chief/chats/${SIDE}`);
    assert.equal(result.status, 200, JSON.stringify(result.json));
    assert.equal(fs.existsSync(gone.transcript), false);
    // Claude 2.1.296 writes this when T3 closes the session, ~0.1 s after the delete: a new file
    // named by the session, with its last prompt and cost and no `cwd`.
    const rewrite = write(gone.transcript, closingRewrite(S_SIDE));
    swept[0].run();
    assert.equal(fs.existsSync(rewrite), false, "named by the chat's own session from the server's record, in the Bot's project dir: it goes");
    assert.ok(fs.existsSync(kept.homeTranscript) && fs.existsSync(kept.memory), "the home chat's session and the Bot's memory stay");
    // The same name recording another folder is not the chat's: it stays.
    const foreign = write(gone.transcript, transcript("/elsewhere/notes"));
    const homeAlone = write(kept.homeTranscript, closingRewrite(S_HOME));
    swept[1].run();
    assert.ok(fs.existsSync(foreign), "a file recording another folder stays");
    assert.ok(fs.existsSync(homeAlone), "another chat's session (not this chat's in the server's record) is never touched, folder or not");
  });

  it("refuses the home chat, an earlier one, another Bot's chat and an unknown one, and deletes nothing", async () => {
    seed();
    deleted.length = 0;
    for (const [thread, status, words] of [
      [HOME, 409, /home chat/],
      [OLD, 409, /home chat/],
      [OTHER_SIDE, 409, /not a chat of this Bot/],
      // In the Bot folder, but another project's (a second project on the same folder): not the Bot's.
      [SAME_FOLDER, 409, /not a chat of this Bot/],
      ["8e2f4d0a-6b9f-4f6d-9d3a-4c3e5f6a7b82", 404, /no such chat/],
      ["..", 400, /bad path segment/],
      ["a b", 400, /not a chat id/],
    ]) {
      const result = await call("DELETE", `/v1/bots/chief/chats/${encodeURIComponent(thread)}`);
      assert.equal(result.status, status, `${thread}: ${JSON.stringify(result.json)}`);
      assert.match(JSON.stringify(result.json), words);
    }
    assert.deepEqual(deleted, []);
    assert.equal((await call("DELETE", `/v1/bots/nobody/chats/${SIDE}`)).status, 404);
  });

  it("refuses a chat an open handoff delivers into (409), and deletes it once that handoff closed (Fable side chats change 5)", async () => {
    seed();
    deleted.length = 0;
    let open = true;
    const asked = [];
    const remove = chatsRoutes({ paths, connect, resweepMs: [], inUse: async (botId, threadId) => (asked.push([botId, threadId]), open && threadId === SIDE) }).find(([method]) => method === "DELETE")[2];
    await assert.rejects(remove({}, { bot: "chief", thread: SIDE }), (error) => error.status === 409 && /a handoff is still using this chat/.test(error.message));
    assert.deepEqual(asked, [["chief", SIDE]]);
    assert.deepEqual(deleted, []);
    open = false;
    assert.equal((await remove({}, { bot: "chief", thread: SIDE })).deleted, true);
    assert.deepEqual(deleted, [SIDE]);
  });

  it("503 when the launcher can't reach the server", async () => {
    seed();
    connected = false;
    try {
      const result = await call("DELETE", `/v1/bots/chief/chats/${SIDE}`);
      assert.equal(result.status, 503);
      assert.match(result.json.error, /the server didn't answer: T3 isn't up/);
      assert.ok(threads.has(SIDE), "nothing deleted");
    } finally {
      connected = true;
    }
  });
});

describe("a Bot's delete: every chat of its project, as the server lists it (L4, L5)", () => {
  let root;
  let paths;
  let server;
  let port;
  let token;
  const threads = new Map();
  let connected = true;
  const connect = async (run) => {
    if (!connected) throw new Error("T3 isn't up");
    return run({
      projectThreadIds: async (projectId) => [...threads].filter(([, thread]) => thread.projectId === projectId && !thread.archived).map(([id]) => id),
      archivedThreadIds: async (projectId) => [...threads].filter(([, thread]) => thread.projectId === projectId && thread.archived).map(([id]) => id),
    });
  };
  const call = (method, url, body) =>
    request(port, { method, url, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-chats-delete-")));
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
    paths = controlPaths(layout, { home: root });
    token = ensureControlToken(paths.controlDir);
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true, mode: 0o700 });
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, resweepMs: [], scheduleSweep: () => {}, t3Connect: connect });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  it("sweeps the logs of the threads the server listed for the project (side chats, a routine's runs, archived ones), never a recorded id it didn't list", async () => {
    const folder = path.join(paths.projectsDir, "chief");
    write(path.join(folder, "bot.json"), "{}");
    // A recorded side chat that is really another project's thread: its log must stay.
    write(path.join(paths.botsStateDir, "chief", "state.json"), `${JSON.stringify(stored(folder, { chatThreadIds: [SIDE, OTHER_SIDE] }))}\n`);
    threads.set(HOME, { projectId: PROJECT });
    threads.set(OLD, { projectId: PROJECT });
    threads.set(SIDE, { projectId: PROJECT, archived: true });
    threads.set(RUN, { projectId: PROJECT });
    threads.set(OTHER_SIDE, { projectId: "project-9" });
    const logs = path.join(paths.t3Home, "userdata", "logs", "provider");
    const gone = [HOME, OLD, SIDE, RUN].map((id) => write(path.join(logs, `events.${t3ThreadSegment(id)}.log`)));
    const other = write(path.join(logs, `events.${OTHER_SIDE}.log`));
    const captured = await call("POST", "/v1/bots/chief/chats/capture", {});
    assert.equal(captured.status, 200, JSON.stringify(captured.json));
    assert.deepEqual(captured.json, { threads: 4 });
    const deleted = await call("DELETE", "/v1/bots/chief/folder");
    assert.equal(deleted.status, 200, JSON.stringify(deleted.json));
    assert.equal(deleted.json.transcripts.providerLogs, 4);
    for (const file of gone) assert.equal(fs.existsSync(file), false, file);
    assert.ok(fs.existsSync(other), "another project's thread's log stays");
  });

  it("with the capture, a stored id counts only when the server listed it too (code review r2: a phone set previousThreadIds to another Bot's home)", async () => {
    const folder = path.join(paths.projectsDir, "chief");
    write(path.join(folder, "bot.json"), "{}");
    const othersHome = "0e1d2c3b-4a59-4687-9a8b-7c6d5e4f3a21";
    write(path.join(paths.botsStateDir, "chief", "state.json"), `${JSON.stringify(stored(folder, { previousThreadIds: [OLD, othersHome] }))}\n`);
    threads.clear();
    threads.set(HOME, { projectId: PROJECT });
    threads.set(OLD, { projectId: PROJECT });
    threads.set(othersHome, { projectId: OTHER_PROJECT });
    const logs = path.join(paths.t3Home, "userdata", "logs", "provider");
    const ours = [HOME, OLD].map((id) => write(path.join(logs, `events.${id}.log`)));
    const theirs = write(path.join(logs, `events.${othersHome}.log`));
    assert.equal((await call("POST", "/v1/bots/chief/chats/capture", {})).status, 200);
    assert.equal((await call("DELETE", "/v1/bots/chief/folder")).status, 200);
    for (const file of ours) assert.equal(fs.existsSync(file), false, file);
    assert.ok(fs.existsSync(theirs), "another Bot's home log stays");
  });

  it("a server-made id's log goes only for this Bot's project, and an id spelled like such a log name never (the server cuts names at 80)", async () => {
    const folder = path.join(paths.projectsDir, "chief");
    write(path.join(folder, "bot.json"), "{}");
    write(path.join(paths.botsStateDir, "chief", "state.json"), `${JSON.stringify(stored(folder))}\n`);
    // Bot B's routine run (server-made, in B's project), and a thread a phone made in this Bot with
    // an id equal to that run's (cut) log name; and a server-made id naming B's project.
    const bRun = `thread:project:${OTHER_PROJECT}:6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d`;
    const lookalike = t3ThreadSegment(bRun);
    const foreignMade = `thread:project:${OTHER_PROJECT}:1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d`;
    assert.equal(lookalike.length, 80);
    threads.clear();
    threads.set(HOME, { projectId: PROJECT });
    threads.set(RUN, { projectId: PROJECT });
    threads.set(lookalike, { projectId: PROJECT });
    threads.set(foreignMade, { projectId: PROJECT });
    const logs = path.join(paths.t3Home, "userdata", "logs", "provider");
    const runLog = write(path.join(logs, `events.${t3ThreadSegment(RUN)}.log`));
    const bRunLog = write(path.join(logs, `events.${lookalike}.log`));
    const foreignLog = write(path.join(logs, `events.${t3ThreadSegment(foreignMade)}.log`));
    assert.equal((await call("POST", "/v1/bots/chief/chats/capture", {})).status, 200);
    const deleted = await call("DELETE", "/v1/bots/chief/folder");
    assert.equal(deleted.status, 200);
    assert.equal(fs.existsSync(runLog), false, "this Bot's routine run");
    assert.ok(fs.existsSync(bRunLog), "Bot B's run log stays");
    assert.ok(fs.existsSync(foreignLog), "a server-made id of another project stays");
    assert.ok(deleted.json.transcripts.kept.some((line) => line.includes("made in another project")));
  });

  it("without the capture (or with one of another project) only the stored home threads are swept; the capture needs the server", async () => {
    const folder = path.join(paths.projectsDir, "chief");
    write(path.join(folder, "bot.json"), "{}");
    write(path.join(paths.botsStateDir, "chief", "state.json"), `${JSON.stringify(stored(folder, { chatThreadIds: [SIDE] }))}\n`);
    write(path.join(paths.botsStateDir, "chief", "threads.json"), `${JSON.stringify({ projectId: "project-9", threadIds: [SIDE], capturedAt: new Date().toISOString() })}\n`);
    const logs = path.join(paths.t3Home, "userdata", "logs", "provider");
    const home = write(path.join(logs, `events.${HOME}.log`));
    const side = write(path.join(logs, `events.${SIDE}.log`));
    connected = false;
    try {
      assert.equal((await call("POST", "/v1/bots/chief/chats/capture", {})).status, 503);
    } finally {
      connected = true;
    }
    assert.equal((await call("DELETE", "/v1/bots/chief/folder")).status, 200);
    assert.equal(fs.existsSync(home), false);
    assert.ok(fs.existsSync(side), "an unverified recorded chat's log stays (the server's retention)");
  });
});

describe("BotState chatThreadIds", () => {
  const base = stored("/r/chief");
  it("is optional, a list of thread ids; the delete sweep takes them with the home threads", () => {
    assert.doesNotThrow(() => validateBotState(base));
    assert.doesNotThrow(() => validateBotState({ ...base, chatThreadIds: [SIDE] }));
    assert.throws(() => validateBotState({ ...base, chatThreadIds: ["../x"] }));
    assert.throws(() => validateBotState({ ...base, chatThreadIds: SIDE }));
    // Recorded side chats never name what a delete sweeps by themselves (the server's list does).
    assert.deepEqual(storedThreadIds({ ...base, chatThreadIds: [SIDE] }).toSorted(), [HOME, OLD].toSorted());
    assert.equal(chatThreadIdsChanged(base, { ...base, chatThreadIds: [SIDE] }), true);
    assert.equal(chatThreadIdsChanged({ ...base, chatThreadIds: [SIDE] }, { ...base, chatThreadIds: [SIDE] }), false);
    assert.equal(CHAT_ROUTE_SCOPES["DELETE /v1/bots/:bot/chats/:thread"], "admin");
  });
});

describe("repairClaudeSession (CP-05)", () => {
  const LOST = "4860eed2-b49b-4fc3-bbb5-6f9e39c6bb44";
  const KEPT = "5f75dddc-7faa-4110-9473-3da4558d788d";
  const CODEX = "01a161b2-fe28-7aa0-8b45-559970232a1f";
  function machine() {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-claude-session-")));
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
    const paths = controlPaths(layout, { home: root });
    const folder = path.join(paths.projectsDir, "chief");
    write(path.join(folder, "bot.json"), "{}");
    write(path.join(paths.botsStateDir, "chief", "state.json"), `${JSON.stringify(stored(folder))}\n`);
    return { root, paths, folder };
  }
  const session = (record, restarts) => async (run) => run({ chatRecord: async () => record, restartIdleSession: async (threadId) => (restarts.push(threadId), "restarted") });
  const projectDir = (m) => path.join(m.paths.claudeBotsDir, "projects", claudeProjectKey(m.folder));

  it("gives a quiet chat's claude-bots session with no transcript anywhere an empty one, then restarts the chat's session", async () => {
    const m = machine();
    try {
      // KEPT has a transcript (in another project dir: T3 looks in every one); the Codex session is never Claude's.
      write(path.join(m.paths.claudeBotsDir, "projects", "-elsewhere", `${KEPT}.jsonl`), transcript(m.folder));
      const restarts = [];
      const record = { threadId: HOME, projectId: PROJECT, workspaceRoot: m.folder, nativeIds: [LOST, KEPT, CODEX], deletedAt: null, busy: false, providerThreads: [{ instanceId: "claude-bots", nativeId: LOST }, { instanceId: "claude-bots", nativeId: KEPT }, { instanceId: "codex-bots", nativeId: CODEX }] };
      const result = await repairClaudeSession({ paths: m.paths, connect: session(record, restarts), botId: "chief", threadId: HOME });
      assert.deepEqual(result, { repaired: [LOST], restarted: "restarted" });
      const made = path.join(projectDir(m), `${LOST}.jsonl`);
      assert.equal(fs.readFileSync(made, "utf8"), "");
      assert.equal(fs.statSync(made).mode & 0o777, 0o600);
      assert.deepEqual(restarts, [HOME]);
      assert.ok(!fs.existsSync(path.join(projectDir(m), `${CODEX}.jsonl`)), "never for another provider's session");
      // Again: the empty transcript is there now, so nothing is written or restarted.
      assert.deepEqual(await repairClaudeSession({ paths: m.paths, connect: session(record, restarts), botId: "chief", threadId: HOME }), { repaired: [], restarted: "none" });
      assert.deepEqual(restarts, [HOME]);
    } finally {
      fs.rmSync(m.root, { recursive: true, force: true });
    }
  });

  it("leaves a busy chat alone (its session may be starting), and refuses another Bot's chat", async () => {
    const m = machine();
    try {
      const restarts = [];
      const busy = { threadId: SIDE, projectId: PROJECT, workspaceRoot: m.folder, nativeIds: [LOST], deletedAt: null, busy: true, providerThreads: [{ instanceId: "claude-bots", nativeId: LOST }] };
      assert.deepEqual(await repairClaudeSession({ paths: m.paths, connect: session(busy, restarts), botId: "chief", threadId: SIDE }), { repaired: [], restarted: "none" });
      assert.ok(!fs.existsSync(path.join(projectDir(m), `${LOST}.jsonl`)));
      const foreign = { ...busy, busy: false, projectId: OTHER_PROJECT };
      await assert.rejects(repairClaudeSession({ paths: m.paths, connect: session(foreign, restarts), botId: "chief", threadId: SIDE }), (error) => error.status === 409);
      await assert.rejects(repairClaudeSession({ paths: m.paths, connect: null, botId: "chief", threadId: SIDE }), (error) => error.status === 503);
      assert.deepEqual(restarts, []);
    } finally {
      fs.rmSync(m.root, { recursive: true, force: true });
    }
  });

  it("is a phone's to call (state scope)", () => {
    assert.equal(CHAT_ROUTE_SCOPES["POST /v1/bots/:bot/chats/:thread/claude-session"], "state");
  });
});
