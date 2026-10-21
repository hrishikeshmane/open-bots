// Start fresh (control/freshStart.mjs): a Bot's new home chat through the launcher. The route
// checks both chats are the Bot's, pins the new one, writes the state over its revision, moves the
// home-bound routines and puts the old chat away as "Before 21 Oct"; the same request twice is the
// same result.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { FRESH_START_ROUTE_SCOPES } from "../src/control/freshStart.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

const PROJECT = "5b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const HOME = "57e43924-67b6-4dea-b8c9-10b68bd8f42f";
const NEW = "01259c27-e762-43d5-abb1-288c1a6a94e3";
const SIDE = "6f0c2b8e-4f7d-4d4b-9b1e-2a1c3d4e5f60";
const OTHER = "7d1e3c9f-5a8e-4e5c-8c2f-3b2d4e5f6a71";

const stored = (workspaceRoot, extra = {}) => ({
  stateVersion: 1,
  slug: "chief",
  environmentId: "env-1",
  projectId: PROJECT,
  workspaceRoot,
  homeThreadId: HOME,
  previousThreadIds: [],
  chatThreadIds: [SIDE],
  placement: { section: null, pinned: false, hidden: false, label: null },
  primary: false,
  providerInstanceId: "fake",
  model: "default",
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

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, json: raw.length ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe("POST /v1/bots/:bot/fresh-start", () => {
  let root;
  let paths;
  let server;
  let port;
  let token;
  let folder;
  /** T3 as the launcher's session sees it. */
  let threads;
  let routines;
  let calls;
  let hooks;
  const connect = async (run) =>
    run({
      listRoutines: async () => routines.map((routine) => ({ ...routine })),
      chatRecord: async (threadId) => {
        const thread = threads.get(threadId);
        return thread ? { threadId, projectId: thread.projectId ?? PROJECT, workspaceRoot: thread.workspaceRoot ?? folder, nativeIds: [], deletedAt: null } : null;
      },
      threadChat: async (threadId) => {
        const thread = threads.get(threadId);
        if (!thread) throw new Error("no such thread");
        return { title: thread.title, model: { instanceId: "fake", model: "default" }, activity: { working: thread.working === true }, pending: { approvals: thread.approvals ?? [], questions: [] } };
      },
      createThread: async (input) => {
        calls.push(["create", input.threadId, input.title, `${input.model.instanceId}/${input.model.model}`]);
        hooks.onCreate?.();
        threads.set(input.threadId, { title: input.title, pinned: false });
      },
      pinThread: async (threadId) => {
        calls.push(["pin", threadId]);
        threads.get(threadId).pinned = true;
      },
      unpinThread: async (threadId) => {
        calls.push(["unpin", threadId]);
        threads.get(threadId).pinned = false;
      },
      setAutoSettle: async (threadId, enabled) => calls.push(["auto-settle", threadId, enabled]),
      renameThread: async (threadId, title) => {
        calls.push(["rename", threadId, title]);
        threads.get(threadId).title = title;
      },
      setRoutineThread: async (id, threadId) => {
        hooks.onRoutine?.();
        calls.push(["routine", id, threadId]);
        const routine = routines.find((candidate) => candidate.id === id);
        routine.threadId = threadId;
        return routine;
      },
    });
  const post = (body, headers = {}) => request(port, { method: "POST", url: "/v1/bots/chief/fresh-start", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const stateFile = () => path.join(paths.botsStateDir, "chief", "state.json");
  const readState = () => JSON.parse(fs.readFileSync(stateFile(), "utf8"));

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fresh-")));
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
    paths = controlPaths(layout, { home: root });
    token = ensureControlToken(paths.controlDir);
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, resweepMs: [], t3Connect: connect });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });
  beforeEach(() => {
    folder = path.join(paths.projectsDir, "chief");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), "{}");
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), `${JSON.stringify(stored(folder))}\n`);
    threads = new Map([
      [HOME, { title: "Chief of Staff", pinned: true }],
      [SIDE, { title: "Side chat", pinned: false }],
      [OTHER, { title: "Another Bot", pinned: false, projectId: "8f7e6d5c-4b3a-4291-8e7d-6c5b4a392817", workspaceRoot: path.join(paths.projectsDir, "other") }],
    ]);
    routines = [
      { id: "task-home", projectId: PROJECT, threadId: HOME, enabled: true },
      { id: "task-paused", projectId: PROJECT, threadId: HOME, enabled: false },
      { id: "task-fresh", projectId: PROJECT, threadId: null, enabled: true },
      { id: "task-side", projectId: PROJECT, threadId: SIDE, enabled: true },
    ];
    calls = [];
    hooks = {};
  });

  it("makes the new home, keeps the old chat as Before <day>, moves the home-bound routines", async () => {
    const result = await post({ expectHome: HOME, newThreadId: NEW });
    assert.equal(result.status, 200, JSON.stringify(result.json));
    assert.equal(result.json.homeThreadId, NEW);
    assert.equal(result.json.previousThreadId, HOME);
    assert.match(result.json.earlierTitle, /^Before \d{1,2} [A-Z][a-z]{2}$/);
    assert.deepEqual(result.json.routinesMoved, ["task-home", "task-paused"]);
    assert.equal(result.json.alreadyDone, false);
    // The order: the new chat made, pinned and kept from settling, then (after the state) routines and the old chat.
    assert.deepEqual(calls.map((call) => call[0]), ["create", "pin", "auto-settle", "routine", "routine", "unpin", "rename"]);
    assert.deepEqual(calls[0], ["create", NEW, "Chief of Staff", "fake/default"]);
    const state = readState();
    assert.equal(state.homeThreadId, NEW);
    assert.deepEqual(state.previousThreadIds, [HOME]);
    assert.deepEqual(state.chatThreadIds, [SIDE], "side chats stay");
    assert.equal(result.json.revision !== null, true);
    assert.equal(threads.get(HOME).pinned, false);
    assert.equal(threads.get(HOME).title, result.json.earlierTitle);
    assert.equal(threads.get(NEW).pinned, true);
    // Paused stays paused; fresh-chat and side-chat routines stay where they were.
    assert.deepEqual(routines.map((routine) => [routine.id, routine.threadId, routine.enabled]), [
      ["task-home", NEW, true],
      ["task-paused", NEW, false],
      ["task-fresh", null, true],
      ["task-side", SIDE, true],
    ]);
  });

  it("is idempotent: the same request again gives the same result and changes nothing more", async () => {
    const first = await post({ expectHome: HOME, newThreadId: NEW });
    assert.equal(first.status, 200);
    const stateAfter = fs.readFileSync(stateFile(), "utf8");
    calls = [];
    const again = await post({ expectHome: HOME, newThreadId: NEW });
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.deepEqual({ ...again.json, alreadyDone: undefined, routinesMoved: undefined }, { ...first.json, alreadyDone: undefined, routinesMoved: undefined });
    assert.equal(again.json.alreadyDone, true);
    assert.deepEqual(again.json.routinesMoved, []);
    assert.equal(fs.readFileSync(stateFile(), "utf8"), stateAfter, "the state isn't written again");
    // No second chat, no second rename (its title is already the earlier one).
    assert.deepEqual(calls.map((call) => call[0]), ["unpin"]);
  });

  it("finishes on a retry what a failure after the state write left (routines, the old chat)", async () => {
    // The first routine move fails (the server went away): 503, the state already moved.
    hooks.onRoutine = () => {
      hooks.onRoutine = undefined;
      throw new Error("socket closed");
    };
    const first = await post({ expectHome: HOME, newThreadId: NEW });
    assert.equal(first.status, 503, JSON.stringify(first.json));
    assert.equal(readState().homeThreadId, NEW, "the state was written before the routines moved");
    assert.equal(threads.get(HOME).pinned, true, "the old chat isn't put away yet");
    const again = await post({ expectHome: HOME, newThreadId: NEW });
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.equal(again.json.alreadyDone, true);
    assert.deepEqual(again.json.routinesMoved, ["task-home", "task-paused"]);
    assert.equal(threads.get(HOME).pinned, false);
    assert.deepEqual(readState().previousThreadIds, [HOME]);
  });

  it("refuses a state that changed meanwhile (412), and a stale If-Match; nothing is written", async () => {
    // Another tab writes the state while the new chat is being made: the write over the old revision fails.
    hooks.onCreate = () => fs.writeFileSync(stateFile(), `${JSON.stringify(stored(folder, { updatedAt: "2026-10-20T00:00:00Z" }))}\n`);
    const raced = await post({ expectHome: HOME, newThreadId: NEW });
    assert.equal(raced.status, 412, JSON.stringify(raced.json));
    assert.equal(readState().homeThreadId, HOME);
    assert.equal(calls.some((call) => call[0] === "routine" || call[0] === "unpin" || call[0] === "rename"), false, "nothing moved after the refused write");
    hooks.onCreate = undefined;
    const stale = await post({ expectHome: HOME, newThreadId: NEW }, { "if-match": '"sha256-stale"' });
    assert.equal(stale.status, 412);
    // The current revision passes.
    const current = await request(port, { url: "/v1/bots/chief/state", headers: { authorization: `Bearer ${token}` } });
    const ok = await post({ expectHome: HOME, newThreadId: NEW }, { "if-match": current.headers.etag });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
  });

  it("refuses a chat that isn't this Bot's, a home that moved, a busy chat, and bad ids", async () => {
    // The new chat exists in another Bot's project.
    const foreign = await post({ expectHome: HOME, newThreadId: OTHER });
    assert.equal(foreign.status, 409);
    assert.match(foreign.json.error, /not a chat of this Bot/);
    // The stored home is another Bot's thread: refused before anything is made.
    fs.writeFileSync(stateFile(), `${JSON.stringify(stored(folder, { homeThreadId: OTHER }))}\n`);
    const wrongHome = await post({ expectHome: OTHER, newThreadId: NEW });
    assert.equal(wrongHome.status, 409);
    assert.equal(calls.length, 0);
    fs.writeFileSync(stateFile(), `${JSON.stringify(stored(folder))}\n`);
    const moved = await post({ expectHome: SIDE, newThreadId: NEW });
    assert.equal(moved.status, 409);
    assert.match(moved.json.error, /home chat changed/);
    threads.get(HOME).working = true;
    const busy = await post({ expectHome: HOME, newThreadId: NEW });
    assert.equal(busy.status, 409);
    assert.match(busy.json.error, /busy/);
    threads.get(HOME).working = false;
    assert.equal((await post({ expectHome: HOME, newThreadId: "../x" })).status, 400);
    assert.equal((await post({ expectHome: HOME, newThreadId: HOME })).status, 400);
    assert.equal(readState().homeThreadId, HOME);
    assert.equal(calls.length, 0);
  });

  it("is a `state` route: a phone may start fresh (it widens nothing)", () => {
    assert.equal(FRESH_START_ROUTE_SCOPES["POST /v1/bots/:bot/fresh-start"], "state");
    assert.equal(ROUTE_SCOPES["POST /v1/bots/:bot/fresh-start"], "state");
  });
});
