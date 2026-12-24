// folderTurns.mjs: an edit the launcher allows by itself and a command never go on in one Bot folder
// at once, so no command can put a link in an edit's path between the check and the write.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { chatRunsCommand, createFolderTurns, EDIT_WAIT_MS, UNSEEN_EDIT_MS } from "../src/control/folderTurns.mjs";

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

  /** Whether an edit gets the folder's turn now. */
  const free = async () => {
    const turn = await turns.noteEdit(F, ["/bots/scout/a.md"]);
    turn?.drop();
    return turn !== null;
  };

  it("counts background work, a chat it can't read and an unknown folder as a command", async () => {
    threads[1] = { id: "b", activeRunId: null, backgroundTasks: 1 };
    assert.equal(await free(), false);
    threads[1] = { id: "b", activeRunId: "run-b" };
    chats.b = new Error("gone");
    assert.equal(await free(), false);
    chats.b = chat();
    assert.equal(await free(), true);
    threads = null;
    assert.equal(await free(), false);
  });

  it("a helper at work is looked at itself, so its own edit doesn't wait for it to end", async () => {
    // The parent's turn is over; its helper, chat b, works on.
    threads[0] = { id: "a", activeRunId: null, backgroundTasks: 1, backgroundHelpers: ["b"] };
    assert.equal(await free(), true);
    chats.b = chat([command("running")]);
    assert.equal(await free(), false, "the helper runs a command");
    threads[1] = { id: "b", activeRunId: null };
    assert.equal(await free(), false, "whether or not it has a run of its own");
    chats.b = chat();
    threads[0] = { ...threads[0], backgroundTasks: 2 };
    assert.equal(await free(), false, "something else goes on beside it");
    threads[0] = { ...threads[0], backgroundTasks: 1, backgroundHelpers: ["elsewhere"] };
    assert.equal(await free(), false, "a helper whose chat isn't listed here");
  });

  it("sees the command of a subagent, whose chat has no run of its own", async () => {
    const child = (status) => ({ kind: "subagent", status, childThreadId: "b" });
    threads[1] = { id: "b", activeRunId: null };
    chats.b = chat([command("running")]);
    chats.a = chat([child("running")]);
    assert.equal(await free(), false);
    // Its card waits in the chat that started it: it has not begun.
    chats.a = chat([child("running")], [{ requestId: "r1", nativeId: "c1" }]);
    assert.equal(await free(), true);
    chats.a = chat([child("running")]);
    chats.b = new Error("gone");
    assert.equal(await free(), false, "one it can't read");
    chats.a = chat([child("completed")]);
    assert.equal(await free(), true, "one that is over isn't read");
  });

  it("a subagent's command allowed while the chats are read is seen", async () => {
    threads[1] = { id: "b", activeRunId: null };
    const asks = chat([{ kind: "subagent", status: "running", childThreadId: "b" }], [{ requestId: "r1", nativeId: "c1" }]);
    chats.a = asks;
    turns = createFolderTurns({
      threadsIn: () => threads,
      readChat: async (id) => {
        // Allowed by hand between the look at the parent and the one at the subagent.
        if (id === "b") chats.a = chat(asks.items);
        return id === "b" ? chat([command("running")]) : chats.a;
      },
    });
    assert.equal(await free(), false);
  });

  it("never allows an edit and a command both, at whatever step the command comes", async () => {
    for (const how of ["edit", "grant"]) {
      const both = [];
      for (const count of [1, 2, 3]) {
        for (let step = 0; step < 24; step += 1) {
          const never = new Promise(() => {});
          const lone = createFolderTurns({ threadsIn: () => Array.from({ length: count }, (_, i) => ({ id: `t${i}`, activeRunId: "r" })), readChat: async () => chat([{ kind: "file_change", nativeId: "n", status: "pending", paths: ["/bots/scout/a.md"] }]), sleep: () => never });
          let edited = false;
          let commanded = false;
          if (how === "edit") void lone.edit({ folder: F, threadId: "a", requestId: "e", nativeId: "n" }, async () => (edited = true));
          else void lone.noteEdit(F, ["/bots/scout/a.md"]).then((turn) => (edited = turn !== null));
          let at = Promise.resolve();
          for (let i = 0; i < step; i += 1) at = at.then(() => {});
          void at.then(() => lone.command({ folder: F, threadId: "b", requestId: "c", nativeId: "x" }, async () => (commanded = true)));
          await new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
          // Nothing ever waits a second time here, so both allowed means both at once.
          if (edited && commanded) both.push(`${how}, ${count} chats, step ${step}`);
          assert.ok(edited || commanded, "one of them goes");
        }
      }
      assert.deepEqual(both, []);
    }
  });

  it("sees a command that was allowed before the look and let go during it", async () => {
    const done = [];
    // Its card is still listed: allowed, not started as far as the chats show.
    chats.b = chat([command("pending")], [{ requestId: "r1", nativeId: "c1" }]);
    let gate = null;
    let open = false;
    const slow = createFolderTurns({
      threadsIn: () => [threads[1], threads[0]],
      // The look has read chat b (its card still waits) and is held at chat a.
      readChat: async (id) => (id === "a" && !open ? new Promise((go) => (gate = () => go(chats.a))) : chats[id]),
      sleep: (ms) => new Promise((go) => timers.push({ at: clock + ms, go })),
      now: () => clock,
    });
    await slow.command({ folder: F, threadId: "b", requestId: "r1", nativeId: "c1" }, async () => void done.push("command"));
    void slow.edit({ folder: F, threadId: "a", requestId: "e1", nativeId: "n1" }, async () => void done.push("edit"));
    await pass(0);
    // Now it starts, its card goes, and the command's own turn ends.
    chats.b = chat([command("running")]);
    await pass(500);
    open = true;
    gate?.();
    await pass(1_000);
    assert.deepEqual(done, ["command"]);
    chats.b = chat([command("completed")]);
    await pass(1_000);
    assert.deepEqual(done, ["command", "edit"]);
  });

  it("sees a command that came and went during the look", async () => {
    let gate = null;
    const slow = createFolderTurns({ threadsIn: () => threads, readChat: async (id) => (id === "b" && gate === null ? new Promise((go) => (gate = () => go(chat()))) : chat()), sleep: (ms) => new Promise((go) => timers.push({ at: clock + ms, go })), now: () => clock });
    const turn = slow.noteEdit(F, ["/bots/scout/a.md"]);
    await pass(0);
    await slow.command({ folder: F, threadId: "a", requestId: "r9", nativeId: "c9" }, async () => true);
    await pass(500);
    gate();
    assert.equal(await turn, null);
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

  it("asks for the edit's own item to know it is written: a command waits until that says so, as with the whole chat", async () => {
    let item = null;
    let asked = [];
    let read = 0;
    turns = createFolderTurns({
      threadsIn: () => threads,
      readChat: async (id) => ((read += 1), chats[id]),
      readItem: async (threadId, itemId) => {
        asked.push([threadId, itemId]);
        if (item instanceof Error) throw item;
        return item;
      },
      sleep: (ms) => new Promise((go) => timers.push({ at: clock + ms, go })),
      now: () => clock,
    });
    const change = (status, over = {}) => ({ kind: "file_change", nativeId: "n1", status, ...over });
    /** An edit allowed, then a command that asks: what went by `ms` later. */
    const after = async (first, ms) => {
      const done = [];
      item = first;
      asked = [];
      await turns.edit({ folder: F, threadId: "a", requestId: "e", nativeId: "n1", itemId: "i1" }, async () => true);
      read = 0;
      void run(done);
      await pass(ms);
      return done;
    };
    for (const [why, first] of [
      ["still running", change("running")],
      ["its card still waits", change("pending")],
      ["can't be read", new Error("not connected")],
      ["another call's item", change("completed", { nativeId: "n2" })],
      ["not an edit", change("completed", { kind: "command" })],
    ]) {
      const done = await after(first, 3_000);
      assert.deepEqual(done, [], why);
      assert.deepEqual(asked[0], ["a", "i1"]);
      assert.equal(read, 0, "the whole chat isn't read for it");
      item = change("completed");
      await pass(1_000);
      assert.deepEqual(done, ["command"], why);
      chats.b = chat();
      await pass(1_000);
    }
    // The server has no such item: the whole chat says it.
    chats.a = chat([change("running")]);
    const done = await after(null, 3_000);
    assert.deepEqual(done, []);
    assert.ok(read > 0);
    chats.a = chat([change("failed")]);
    await pass(1_000);
    assert.deepEqual(done, ["command"]);
  });

  it("holds a command for as long as the server takes to say the edit is written: 6, 10 or 20 s", async () => {
    for (const late of [6_000, 10_000, 20_000]) {
      const slow = (answer) => new Promise((go) => timers.push({ at: clock + late, go: () => go(answer()) }));
      let chatLate = false;
      let running = false;
      const over = () => ({ kind: "file_change", nativeId: "n1", status: "completed" });
      turns = createFolderTurns({
        threadsIn: () => threads,
        readChat: async (id) => (chatLate ? slow(() => (running && id === "b" ? chat([command("running")]) : chats[id])) : chats[id]),
        readItem: async () => slow(over),
        sleep: (ms) => new Promise((go) => timers.push({ at: clock + ms, go })),
        now: () => clock,
      });
      const done = [];
      await turns.edit({ folder: F, threadId: "a", requestId: "e", nativeId: "n1", itemId: "i1" }, async () => true);
      void run(done);
      await pass(late - 100);
      assert.deepEqual(done, [], `${late}: not known yet`);
      await pass(600);
      assert.deepEqual(done, ["command"], `${late}: known`);
      // The chats answer as late: the edit waits for all of them, and for the command one shows.
      chatLate = true;
      running = true;
      await pass(2 * late + 1_000);
      void edit(done);
      await pass(3 * late);
      assert.deepEqual(done, ["command"], `${late}: a command runs`);
      running = false;
      await pass(5 * late);
      assert.deepEqual(done, ["command", "edit"], `${late}: it ended`);
    }
  });

  it("reads every working chat of the folder for each edit, after it asked", async () => {
    threads = ["a", "b", "c"].map((id) => ({ id, activeRunId: `run-${id}` }));
    chats.c = chat();
    const reads = [];
    turns = createFolderTurns({ threadsIn: () => threads, readChat: async (id) => (reads.push(id), chats[id]), readItem: async () => ({ kind: "file_change", nativeId: "n1", status: "completed" }) });
    for (const requestId of ["e1", "e2"]) {
      reads.length = 0;
      let before = null;
      await turns.edit({ folder: F, threadId: "a", requestId, nativeId: "n1", itemId: "i1" }, async () => ((before = [...reads]), true));
      assert.deepEqual(before, ["a", "b", "c"], requestId);
    }
  });

  it("holds a command until the edit somebody else allowed is written, or given up", async () => {
    const done = [];
    const file = "/bots/scout/a.md";
    const editing = (status) => chat([{ kind: "file_change", nativeId: "n7", status, paths: [file] }]);
    chats.a = editing("pending");
    assert.notEqual(await turns.noteEdit(F, [file]), null);
    void run(done);
    await pass(8_000);
    assert.deepEqual(done, [], "the answer is still on its way");
    chats.a = editing("completed");
    await pass(1_000);
    assert.deepEqual(done, ["command"]);
    chats.b = chat();
    await pass(1_000);
    chats.a = editing("pending");
    const turn = await turns.noteEdit(F, [file]);
    void turns.command({ folder: F, threadId: "b", requestId: "r2", nativeId: "c2" }, async () => void done.push("second"));
    await pass(500);
    assert.deepEqual(done, ["command"]);
    turn.drop();
    await pass(500);
    assert.deepEqual(done, ["command", "second"]);
    // One no chat shows is waited for a moment too.
    chats = { a: chat(), b: chat() };
    await pass(1_000);
    assert.notEqual(await turns.noteEdit(F, ["/bots/scout/other.md"]), null);
    void turns.command({ folder: F, threadId: "b", requestId: "r3", nativeId: "c3" }, async () => void done.push("third"));
    await pass(UNSEEN_EDIT_MS - 500);
    assert.equal(done.length, 2);
    await pass(1_000);
    assert.equal(done.length, 3);
  });
});
