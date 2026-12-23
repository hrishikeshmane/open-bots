// The launcher's sweep of chats deleted on the server directly (control/chatSweep.mjs): a phone's
// server session deletes a chat itself, skipping the launcher's narrowed delete; the sweep removes
// what that chat left once the server says it is gone, and never what it can't prove is.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { botsToSweep, createChatSweeper, GONE_SWEPT_FOR_MS, readSweepRecord } from "../src/control/chatSweep.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { botFolderSpellings, claudeProjectKey, t3ThreadSegment } from "../src/control/transcripts.mjs";
import { resolveLayout } from "../src/paths.mjs";

const PROJECT = "5b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const HOME = "57e43924-67b6-4dea-b8c9-10b68bd8f42f";
const OLD = "01259c27-e762-43d5-abb1-288c1a6a94e3";
const SIDE = "6f0c2b8e-4f7d-4d4b-9b1e-2a1c3d4e5f60";
const KEPT_SIDE = "7d1e3c9f-5a8e-4e5c-8c2f-3b2d4e5f6a71";
const LATE = "9a3f5e1b-7c9d-4f8e-9e4a-5d4f6a7b8c93";
const RUN = `thread:project:${PROJECT}:3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99`;
const S_SIDE = "a21d3f54-e8e8-48ad-98ac-c5df993aee44";
const S_SIDE_2 = "c47e5d2a-1b3c-4d5e-8f60-718293a4b5c6";
const S_HOME = "b35d4c19-903c-4c90-9f60-7bfe1aa9c73a";
const S_OLD = "d58f6e3b-2c4d-4e6f-9a71-8293a4b5c6d7";
const S_KEPT = "e69a7f4c-3d5e-4f70-8b82-93a4b5c6d7e8";
const S_RUN = "f70b8a5d-4e6f-4081-9c93-a4b5c6d7e8f9";
const S_LATE = "0a1b2c3d-5f70-4192-8da4-b5c6d7e8f901";

function write(file, content = "x") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}
const transcript = (cwd) => [{ type: "queue-operation", operation: "enqueue" }, { type: "user", cwd, sessionId: "s", message: { role: "user", content: "hi" } }].map((line) => `${JSON.stringify(line)}\n`).join("");

describe("the chat sweep", () => {
  let root;
  let paths;
  let folder;
  let project;
  let logs;
  let clock;
  /** The server as the launcher's session reads it: thread → { projectId, workspaceRoot, nativeIds, archived?, deletedAt? }. */
  let threads;
  /** Ways the server fails: `down` (no connection), `list` (its list), `records` (a set of threads whose record can't be read). */
  let fail;
  const session = () => ({
    projectThreadIds: async (projectId) => {
      if (fail.list) throw new Error("the server didn't list the chats");
      return [...threads].filter(([, thread]) => thread.projectId === projectId && !thread.archived && !thread.deletedAt).map(([id]) => id);
    },
    archivedThreadIds: async (projectId) => {
      if (fail.list) throw new Error("the server didn't list the chats");
      return [...threads].filter(([, thread]) => thread.projectId === projectId && thread.archived && !thread.deletedAt).map(([id]) => id);
    },
    chatRecord: async (threadId) => {
      if (fail.records.has(threadId)) throw new Error("read failed");
      const thread = threads.get(threadId);
      return thread ? { threadId, projectId: thread.projectId, workspaceRoot: thread.workspaceRoot, nativeIds: thread.nativeIds, deletedAt: thread.deletedAt ?? null } : null;
    },
  });
  const connect = async (body) => {
    if (fail.down) throw new Error("nothing sent to the server's port: nothing listens on 127.0.0.1:4773");
    return body(session());
  };
  const sweeper = () => createChatSweeper({ paths, connect, now: () => clock });
  /** A phone's server session deleting a chat itself: the server keeps the record, deleted. */
  const deleteOnServer = (threadId) => {
    threads.get(threadId).deletedAt = new Date(clock).toISOString();
  };

  beforeEach(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-chat-sweep-")));
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
    paths = controlPaths(layout, { home: root });
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true, mode: 0o700 });
    folder = path.join(paths.projectsDir, "chief");
    write(path.join(folder, "bot.json"), "{}");
    write(path.join(paths.botsStateDir, "chief", "state.json"), `${JSON.stringify(stored(folder, { chatThreadIds: [SIDE, KEPT_SIDE, LATE] }))}\n`);
    const [configured] = botFolderSpellings(paths, "chief");
    project = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(configured));
    logs = path.join(paths.t3Home, "userdata", "logs", "provider");
    for (const id of [S_SIDE, S_SIDE_2, S_HOME, S_OLD, S_KEPT, S_RUN, S_LATE]) write(path.join(project, `${id}.jsonl`), transcript(configured));
    write(path.join(project, "memory", "MEMORY.md"));
    for (const id of [SIDE, HOME, OLD, KEPT_SIDE, RUN, LATE]) write(path.join(logs, `events.${t3ThreadSegment(id)}.log`));
    write(path.join(paths.claudeBotsDir, "tasks", S_SIDE, "1.json"));
    clock = Date.parse("2026-10-17T09:00:00Z");
    fail = { down: false, list: false, records: new Set() };
    threads = new Map([
      [HOME, { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_HOME] }],
      [OLD, { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_OLD] }],
      [SIDE, { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_SIDE] }],
      [KEPT_SIDE, { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_KEPT], archived: true }],
      [RUN, { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_RUN] }],
    ]);
  });
  after(() => root && fs.rmSync(root, { recursive: true, force: true }));

  const transcriptOf = (id) => path.join(project, `${id}.jsonl`);
  const logOf = (id) => path.join(logs, `events.${t3ThreadSegment(id)}.log`);
  const exists = (file) => fs.existsSync(file);

  it("lists the Bots to sweep from their stored states (home chats, recorded side chats)", async () => {
    assert.deepEqual((await botsToSweep(paths)).map(({ botId, projectId, home, homes, chats }) => ({ botId, projectId, home, homes, chats })), [{ botId: "chief", projectId: PROJECT, home: HOME, homes: [HOME, OLD], chats: [SIDE, KEPT_SIDE, LATE] }]);
  });

  it("removes what a chat deleted on the server directly left (its sessions, their files, its log), and nothing of the Bot's other chats", async () => {
    const sweep = sweeper();
    assert.deepEqual((await sweep.sweep()).removed, [], "every chat is listed: nothing goes");
    assert.deepEqual(readSweepRecord(paths).bots.chief.chats[SIDE].sessions, [S_SIDE], "the server's record of each listed chat is kept");
    // A later session of the chat, after the sweep saw it: its deleted record names it.
    threads.get(SIDE).nativeIds = [S_SIDE, S_SIDE_2];
    deleteOnServer(SIDE);
    // A routine's fresh-chat run (a server-made id) deleted the same way.
    deleteOnServer(RUN);
    clock += 3_600_000;
    const result = await sweep.sweep();
    assert.equal(result.ok, true);
    assert.deepEqual(result.removed.map((item) => [item.threadId, item.removed, item.providerLogs]).sort(), [[RUN, 1, 1], [SIDE, 3, 1]].sort());
    for (const file of [transcriptOf(S_SIDE), transcriptOf(S_SIDE_2), path.join(paths.claudeBotsDir, "tasks", S_SIDE), logOf(SIDE), transcriptOf(S_RUN), logOf(RUN)]) assert.equal(exists(file), false, file);
    for (const file of [transcriptOf(S_HOME), transcriptOf(S_OLD), transcriptOf(S_KEPT), path.join(project, "memory", "MEMORY.md"), logOf(HOME), logOf(OLD), logOf(KEPT_SIDE)]) assert.ok(exists(file), file);
    // A session closing late writes its transcript and log back: the next sweeps take them too, for a day.
    write(transcriptOf(S_SIDE), JSON.stringify({ type: "last-prompt", sessionId: S_SIDE }));
    write(logOf(SIDE));
    clock += 3_600_000;
    await sweep.sweep();
    assert.equal(exists(transcriptOf(S_SIDE)) || exists(logOf(SIDE)), false, "swept again");
    clock += GONE_SWEPT_FOR_MS;
    await sweep.sweep();
    assert.deepEqual(readSweepRecord(paths).bots.chief.chats[SIDE], { goneAt: "2026-10-17T10:00:00.000Z", done: true }, "a day later it is done (kept while bot-web still records it)");
    assert.equal(readSweepRecord(paths).bots.chief.chats[RUN], undefined, "a done chat bot-web never recorded is forgotten");
  });

  it("a recorded side chat made and deleted between two sweeps goes by the server's own deleted record of it", async () => {
    const sweep = sweeper();
    await sweep.sweep();
    threads.set(LATE, { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_LATE] });
    deleteOnServer(LATE);
    await sweep.sweep();
    assert.equal(exists(transcriptOf(S_LATE)) || exists(logOf(LATE)), false);
    // Recorded in BotState but the server's deleted record is another project's, or another folder's: it stays.
    threads.set(LATE, { projectId: "project-9", workspaceRoot: folder, nativeIds: [S_LATE], deletedAt: "2026-10-17T09:00:00Z" });
    write(transcriptOf(S_LATE), transcript(botFolderSpellings(paths, "chief")[0]));
    write(logOf(LATE));
    fs.writeFileSync(path.join(paths.controlDir, "chat-sweep.json"), `${JSON.stringify({ version: 1, bots: {} })}\n`);
    await sweep.sweep();
    assert.ok(exists(transcriptOf(S_LATE)) && exists(logOf(LATE)), "another project's chat");
  });

  it("never touches a chat the server merely failed to list, or whose record it can't read, or anything while it can't be reached", async () => {
    const sweep = sweeper();
    await sweep.sweep();
    // The list leaves the chat out, but the server still has it: not gone.
    const listed = session().projectThreadIds;
    const leaveOut = async (body) => body({ ...session(), projectThreadIds: async (projectId) => (await listed(projectId)).filter((id) => id !== SIDE) });
    await createChatSweeper({ paths, connect: leaveOut, now: () => clock }).sweep();
    assert.ok(exists(transcriptOf(S_SIDE)) && exists(logOf(SIDE)), "left out of the list, still on the server");
    // Deleted, but its record can't be read: unconfirmed.
    deleteOnServer(SIDE);
    fail.records.add(SIDE);
    await sweep.sweep();
    assert.ok(exists(transcriptOf(S_SIDE)) && exists(logOf(SIDE)), "a record that can't be read confirms nothing");
    fail.records.clear();
    // The server's list fails: nothing about the Bot is decided.
    fail.list = true;
    await sweep.sweep();
    assert.ok(exists(transcriptOf(S_SIDE)) && exists(logOf(SIDE)), "a failed list decides nothing");
    assert.deepEqual(readSweepRecord(paths).bots.chief.chats[SIDE].sessions, [S_SIDE], "and what was kept stays kept");
    fail.list = false;
    // The server can't be reached: nothing removed, nothing recorded.
    fail.down = true;
    const before = fs.readFileSync(path.join(paths.controlDir, "chat-sweep.json"), "utf8");
    const down = await sweep.sweep();
    assert.equal(down.ok, false);
    assert.match(down.error, /nothing sent to the server's port/);
    assert.ok(exists(transcriptOf(S_SIDE)) && exists(logOf(SIDE)));
    assert.equal(fs.readFileSync(path.join(paths.controlDir, "chat-sweep.json"), "utf8"), before);
    fail.down = false;
    // Once the server answers again and says so, it goes.
    await sweep.sweep();
    assert.equal(exists(transcriptOf(S_SIDE)) || exists(logOf(SIDE)), false);
  });

  it("never touches the home chat or an earlier one, deleted or not, nor a session a home or listed chat uses", async () => {
    const sweep = sweeper();
    // The side chat's record also names the home chat's session (and the archived chat's).
    threads.get(SIDE).nativeIds = [S_SIDE, S_HOME, S_KEPT];
    await sweep.sweep();
    deleteOnServer(SIDE);
    deleteOnServer(OLD);
    await sweep.sweep();
    assert.equal(exists(transcriptOf(S_SIDE)), false, "the chat's own session goes");
    for (const file of [transcriptOf(S_HOME), transcriptOf(S_OLD), transcriptOf(S_KEPT), logOf(HOME), logOf(OLD)]) assert.ok(exists(file), file);
  });

  it("removes nothing while the current home chat doesn't read as present in the Bot's project", async () => {
    const logged = [];
    const sweep = createChatSweeper({ paths, connect, now: () => clock, log: (line) => logged.push(line) });
    await sweep.sweep();
    deleteOnServer(SIDE);
    for (const change of [() => deleteOnServer(HOME), () => Object.assign(threads.get(HOME), { deletedAt: undefined, projectId: "project-9" }), () => fail.records.add(HOME)]) {
      change();
      assert.deepEqual((await sweep.sweep()).removed, []);
      assert.ok(exists(transcriptOf(S_SIDE)) && exists(logOf(SIDE)), "the deleted side chat's files stay too");
      Object.assign(threads.get(HOME), { deletedAt: undefined, projectId: PROJECT });
      fail.records.clear();
    }
    assert.ok(logged.some((line) => /chief: nothing removed: its home chat doesn't read as present in its project/.test(line)), logged.join("\n"));
    await sweep.sweep();
    assert.equal(exists(transcriptOf(S_SIDE)) || exists(logOf(SIDE)), false, "once it does, the deleted chat's files go");
  });

  it("removes nothing when the server answers from another database: every chat it had, and the home chat, read as no such thread", async () => {
    const logged = [];
    const sweep = createChatSweeper({ paths, connect, now: () => clock, log: (line) => logged.push(line) });
    await sweep.sweep();
    const recorded = fs.readFileSync(path.join(paths.controlDir, "chat-sweep.json"), "utf8");
    // A reset or restored server home, a migrated database, a wrong home: none of the threads exist.
    threads.clear();
    clock += 3_600_000;
    assert.deepEqual((await sweep.sweep()).removed, []);
    for (const id of [S_SIDE, S_HOME, S_OLD, S_KEPT, S_RUN, S_LATE]) assert.ok(exists(transcriptOf(id)), id);
    for (const id of [SIDE, HOME, OLD, KEPT_SIDE, RUN, LATE]) assert.ok(exists(logOf(id)), id);
    assert.ok(exists(path.join(paths.claudeBotsDir, "tasks", S_SIDE)));
    assert.equal(fs.readFileSync(path.join(paths.controlDir, "chat-sweep.json"), "utf8"), recorded, "and the record stays as it was");
    assert.ok(logged.some((line) => /chief: nothing removed: the server has no record of its home chat/.test(line)), logged.join("\n"));
    // The home chat back but a kept side chat with no record at all: still nothing.
    threads.set(HOME, { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_HOME] });
    threads.set(OLD, { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_OLD] });
    threads.set(RUN, { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_RUN], deletedAt: "2026-10-17T09:30:00Z" });
    assert.deepEqual((await sweep.sweep()).removed, []);
    assert.ok(exists(transcriptOf(S_RUN)) && exists(logOf(RUN)), "a deleted chat's files stay while another kept chat has no record");
    assert.ok(logged.some((line) => /the server has no record of chat .*, which it had before/.test(line)), logged.join("\n"));
  });

  it("a listed chat whose id can't be read leaves a deleted chat's sessions (its log goes)", async () => {
    const sweep = sweeper();
    await sweep.sweep();
    deleteOnServer(SIDE);
    threads.set("odd id", { projectId: PROJECT, workspaceRoot: folder, nativeIds: [S_KEPT] });
    await sweep.sweep();
    assert.equal(exists(logOf(SIDE)), false);
    assert.ok(exists(transcriptOf(S_SIDE)), "its sessions can't be known not to be the odd chat's");
    threads.delete("odd id");
    await sweep.sweep();
    assert.equal(exists(transcriptOf(S_SIDE)), false);
  });

  it("while a listed chat's record can't be read, a gone chat's log goes but none of its sessions", async () => {
    const sweep = sweeper();
    await sweep.sweep();
    deleteOnServer(SIDE);
    fail.records.add(KEPT_SIDE);
    await sweep.sweep();
    assert.equal(exists(logOf(SIDE)), false);
    assert.ok(exists(transcriptOf(S_SIDE)), "its session could be the unread chat's");
    fail.records.clear();
    await sweep.sweep();
    assert.equal(exists(transcriptOf(S_SIDE)), false, "the next sweep takes it");
  });

  it("starts over for a new Bot on the slug: the old Bot's chats are never this one's", async () => {
    const sweep = sweeper();
    await sweep.sweep();
    write(path.join(paths.botsStateDir, "chief", "state.json"), `${JSON.stringify(stored(folder, { createdAt: "2026-10-17T08:00:00Z" }))}\n`);
    threads.delete(SIDE);
    await sweep.sweep();
    assert.ok(exists(transcriptOf(S_SIDE)), "the old Bot's record doesn't carry over (and the delete of a Bot sweeps its own)");
    assert.equal(readSweepRecord(paths).bots.chief.chats[SIDE], undefined);
  });
});

function stored(workspaceRoot, extra = {}) {
  return {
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
  };
}
