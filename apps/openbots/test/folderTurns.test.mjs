// folderTurns.mjs: an edit the launcher allows by itself and a command never go on in one Bot folder
// at once, so no command can put a link in an edit's path between the check and the write.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { chatRunsCommand, createFolderTurns, EDIT_WAIT_MS, NOTED_EDIT_MS } from "../src/control/folderTurns.mjs";

const command = (status, nativeId = "c1") => ({ kind: "command", nativeId, status });
const chat = (items = [], approvals = []) => ({ items, pending: { approvals } });

describe("one at a time in a Bot's folder", () => {
  let chats;
  let threads;
  let clock;
  let timers;
  let turns;
  const F = "/bots/scout";
  /** Lets everything that waits go on for `ms` of the test's own time. */
  const pass = async (ms) => {
    const until = clock + ms;
    for (;;) {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      const next = timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];
      if (next === undefined) break;
      timers.splice(timers.indexOf(next), 1);
      clock = next.at;
      next.go();
    }
    clock = until;
  };
  const edit = (done, options) => turns.edit({ folder: F, threadId: "a", requestId: "e1", nativeId: "n1" }, async () => void done.push("edit"), options);
  const run = (done, folder = F) => turns.command({ folder, threadId: "b", requestId: "r1", nativeId: "c1" }, async () => void done.push("command"));

  beforeEach(() => {
    clock = 0;
    timers = [];
    chats = { a: chat(), b: chat() };
    threads = [{ id: "a", activeRunId: "run-a" }, { id: "b", activeRunId: "run-b" }];
    turns = createFolderTurns({
      threadsIn: (folder) => (folder === F ? threads : threads === null ? null : []),
      readChat: async (id) => {
        if (chats[id] instanceof Error) throw chats[id];
        return chats[id];
      },
      sleep: (ms) => new Promise((go) => timers.push({ at: clock + ms, go })),
      now: () => clock,
    });
  });

  it("knows a command that runs from one that is over or still asks", () => {
    for (const status of ["running", "pending", "waiting", "idle"]) assert.equal(chatRunsCommand(chat([command(status)])), true, status);
    for (const status of ["completed", "failed", "cancelled", "interrupted", "unreported"]) assert.equal(chatRunsCommand(chat([command(status)])), false, status);
    assert.equal(chatRunsCommand(chat([command("pending")], [{ nativeId: "c1" }])), false);
    assert.equal(chatRunsCommand(chat([command("pending"), command("running", "c2")], [{ nativeId: "c1" }])), true);
    assert.equal(chatRunsCommand(chat([{ kind: "file_change", nativeId: "f", status: "running" }])), false);
  });

  it("allows an edit at once when nothing runs, and holds it while a command does in any chat of the folder", async () => {
    const done = [];
    void edit(done);
    await pass(0);
    assert.deepEqual(done, ["edit"]);
    done.length = 0;
    chats.b = chat([command("running")]);
    void turns.edit({ folder: F, threadId: "a", requestId: "e2", nativeId: "n2" }, async () => void done.push("edit"));
    await pass(5_000);
    assert.deepEqual(done, []);
    chats.b = chat([command("completed")]);
    await pass(1_000);
    assert.deepEqual(done, ["edit"]);
  });

  it("counts background work, a chat it can't read and an unknown folder as a command", async () => {
    threads[1] = { id: "b", activeRunId: null, backgroundTasks: 1 };
    assert.equal(await turns.commandMayRun(F), true);
    threads[1] = { id: "b", activeRunId: "run-b" };
    chats.b = new Error("gone");
    assert.equal(await turns.commandMayRun(F), true);
    chats.b = chat();
    assert.equal(await turns.commandMayRun(F), false);
    threads = null;
    assert.equal(await turns.commandMayRun(F), true);
  });

  it("holds a command until the edit is written, and another folder's not at all", async () => {
    const done = [];
    await edit(done);
    void run(done);
    void run(done, "/bots/other");
    await pass(3_000);
    assert.deepEqual(done, ["edit", "command"], "only the other folder's");
    chats.a = chat([{ kind: "file_change", nativeId: "n1", status: "completed" }]);
    await pass(1_000);
    assert.deepEqual(done, ["edit", "command", "command"]);
  });

  it("holds an edit from the moment a command is allowed, before any chat shows it running", async () => {
    const done = [];
    chats.b = chat([], [{ requestId: "r1", nativeId: "c1" }]);
    await run(done);
    void edit(done);
    await pass(3_000);
    assert.deepEqual(done, ["command"]);
    chats.b = chat([command("running")]);
    await pass(3_000);
    assert.deepEqual(done, ["command"]);
    chats.b = chat([command("completed")]);
    await pass(1_000);
    assert.deepEqual(done, ["command", "edit"]);
  });

  it("leaves an edit to the person when the command goes on too long, and lets go of what was not answered", async () => {
    const done = [];
    chats.b = chat([command("running")]);
    let answer = null;
    void edit(done).then((value) => (answer = value));
    await pass(EDIT_WAIT_MS + 1_000);
    assert.deepEqual([answer, done], [false, []]);
    chats.b = chat();
    assert.equal(await turns.edit({ folder: F, threadId: "a", requestId: "e3", nativeId: "n3" }, async () => false), false);
    void run(done);
    await pass(0);
    assert.deepEqual(done, ["command"]);
  });

  it("holds a command for a moment after an edit somebody else allowed", async () => {
    const done = [];
    turns.noteEdit(F);
    void run(done);
    await pass(NOTED_EDIT_MS - 500);
    assert.deepEqual(done, []);
    await pass(1_000);
    assert.deepEqual(done, ["command"]);
  });
});
