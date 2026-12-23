// sessionAllows.mjs: a Claude session that a page from before an update told "Allow this session"
// is ended once its chat is quiet, and the chat is done with only when a new session is seen.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { createSessionAllows, LOOK_AGAIN_MS } from "../src/control/sessionAllows.mjs";

const row = (over = {}) => ({ id: "c1", providerInstanceId: "claude-bots", activeRunId: null, backgroundTasks: 0, pendingRuntimeRequest: null, latestRunCompletedAt: "2026-10-16T12:00:00Z", ...over });
const card = (over = {}) => row({ activeRunId: "r1", pendingRuntimeRequest: { id: "q1", kind: "file-change" }, ...over });
const turn = (over = {}) => row({ activeRunId: "r2", ...over });

describe("a session an older page allowed to go on without asking", () => {
  let answers;
  let asked;
  let logs;
  let planned;
  let connected;
  let watch;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  /** The next planned look comes due. */
  const later = async () => {
    planned.shift()?.run();
    await settle();
  };
  beforeEach(() => {
    [answers, asked, logs, planned, connected] = [[], [], [], [], true];
    watch = createSessionAllows({
      lookups: () =>
        connected
          ? {
              endSessionAllows: async (id) => {
                asked.push(id);
                const answer = answers.shift();
                if (answer instanceof Error) throw answer;
                return typeof answer === "function" ? answer() : answer;
              },
            }
          : null,
      log: (line) => logs.push(line),
      now: () => Date.parse("2026-10-16T12:10:00Z"),
      schedule: (run, ms) => planned.push({ run, ms }),
    });
  });
  const see = async (thread, options) => {
    watch.observe(thread, options);
    await settle();
  };

  it("is ended when its turn is over, never during it, and the chat is done with at the next turn's new session", async () => {
    answers.push("restarted", "asks");
    await see(card());
    await see(turn({ activeRunId: "r1" }));
    assert.deepEqual(asked, [], "the turn goes on");
    await see(row());
    assert.deepEqual(asked, ["c1"]);
    assert.match(logs.at(-1), /ending its Claude session/);
    assert.deepEqual(watch.watching(), ["c1"], "asked for is not done");
    await see(turn());
    assert.deepEqual([asked.length, watch.watching()], [2, []]);
    assert.match(logs.at(-1), /its new Claude session asks/);
  });

  it("is found though its card was never listed: the server lists a chat at most every 50 ms, and a card can be answered sooner", async () => {
    answers.push("restarted");
    await see(row({ activeRunId: "r1", latestRunCompletedAt: null }));
    await see(row());
    assert.deepEqual(asked, ["c1"]);
    // Not even the turn: only when it was over says there was one.
    answers.push("asks", "restarted");
    await see(row({ id: "c2" }), { first: true });
    await see(row({ id: "c2", latestRunCompletedAt: "2026-10-16T12:09:00Z" }));
    assert.deepEqual(asked, ["c1", "c2", "c2"]);
  });

  it("a chat is read once for each turn, never for another change of it", async () => {
    answers.push("asks", "asks");
    await see(turn());
    await see(row());
    await see(row({ title: "Renamed" }));
    await see(row({ title: "Renamed again" }));
    assert.deepEqual([asked, watch.watching()], [["c1"], []]);
    await see(turn());
    await see(row({ latestRunCompletedAt: "2026-10-16T12:05:00Z" }));
    assert.equal(asked.length, 2);
  });

  it("waits for a helper and a background command", async () => {
    await see(card());
    await see(row({ backgroundTasks: 1 }));
    assert.deepEqual(asked, []);
    answers.push("restarted");
    await see(row());
    assert.deepEqual(asked, ["c1"]);
  });

  it("a helper's card answered after the turn is over is found once the helper is done", async () => {
    // The turn's end is listed with the helper still at work: nothing is looked at yet, nor given up.
    await see(turn());
    await see(row({ backgroundTasks: 1 }));
    await see(row({ backgroundTasks: 1, pendingRuntimeRequest: { id: "q2", kind: "file-change" } }));
    await see(row({ backgroundTasks: 1 }));
    assert.deepEqual([asked, watch.watching()], [[], ["c1"]]);
    answers.push("restarted");
    await see(row());
    assert.deepEqual(asked, ["c1"]);
  });

  it("with a message queued behind the turn it waits for that turn too, and ends the session after it", async () => {
    // The list is quiet for a moment between the two; the record says a run is about to start.
    answers.push("busy", "restarted");
    await see(card());
    await see(row());
    assert.deepEqual([asked.length, planned.map((look) => look.ms)], [1, [LOOK_AGAIN_MS[0]]]);
    await see(turn());
    assert.equal(asked.length, 1);
    await see(row());
    assert.equal(asked.length, 2);
    await later();
    assert.equal(asked.length, 2, "the look planned before that is not another end");
  });

  it("a turn that starts before the new process is seen: the new one is not ended, and the old one is not given up", async () => {
    // Asked to end; the next turn starts at once, with no session in the record yet, then a new one.
    answers.push("restarted", "none", "asks");
    await see(card());
    await see(row());
    await see(turn());
    assert.deepEqual([asked.length, watch.watching(), planned.length], [2, ["c1"], 1], "no session yet proves nothing");
    await later();
    assert.deepEqual([asked.length, watch.watching()], [3, []]);
    // The other way: the turn runs on the old process after all. It is not cut short, and it is ended after.
    answers.push("restarted", "busy", "restarted", "asks");
    await see(card());
    await see(row());
    await see(turn());
    assert.match(logs.at(-1), /asked to end and still runs/);
    await see(row());
    assert.equal(asked.length, 6);
    assert.deepEqual(watch.watching(), ["c1"]);
    await see(turn());
    assert.deepEqual([asked.length, watch.watching()], [7, []]);
  });

  it("a turn that began while it was being asked to end is looked at again", async () => {
    answers.push(() => (watch.observe(turn()), "restarted"), "asks");
    await see(card());
    await see(row());
    await later();
    assert.deepEqual([asked.length, watch.watching()], [2, []]);
  });

  it("is tried again when it couldn't be ended, and each time says so", async () => {
    answers.push(new Error("refused"), new Error("refused"), new Error("refused"), new Error("refused"), new Error("refused"), "restarted");
    await see(card());
    await see(row());
    const waits = [];
    for (let round = 0; round < 5; round += 1) {
      waits.push(planned[0].ms);
      assert.match(logs.at(-1), /couldn't check or end its Claude session.*refused.*trying again in/);
      assert.deepEqual(watch.watching(), ["c1"]);
      await later();
    }
    assert.deepEqual(waits, [...LOOK_AGAIN_MS, LOOK_AGAIN_MS.at(-1)]);
    assert.match(logs.at(-1), /ending its Claude session/);
  });

  it("a launcher that starts finds a chat already told so, with no card open, and leaves long quiet ones", async () => {
    answers.push("restarted");
    await see(row(), { first: true });
    assert.deepEqual(asked, ["c1"]);
    await see(row({ id: "old", latestRunCompletedAt: "2026-10-16T03:00:00Z" }), { first: true });
    await see(row({ id: "new", latestRunCompletedAt: null }), { first: true });
    assert.deepEqual(asked, ["c1"]);
    // Nor is a chat made since, before its first turn, or a change of one of those that is no turn.
    await see(row({ id: "made", latestRunCompletedAt: null }));
    await see(row({ id: "old", latestRunCompletedAt: "2026-10-16T03:00:00Z", title: "Renamed" }));
    assert.deepEqual(asked, ["c1"]);
  });

  it("not connected: it is looked at when the server's list comes back", async () => {
    connected = false;
    await see(card());
    await see(row());
    assert.deepEqual([asked, watch.watching(), logs, planned], [[], ["c1"], [], []]);
    connected = true;
    answers.push("asks");
    await see(row(), { first: true });
    assert.deepEqual([asked, watch.watching()], [["c1"], []]);
  });

  it("looks at a Claude Bot's chats only", async () => {
    await see(card({ providerInstanceId: "codex-bots" }));
    await see(row({ providerInstanceId: "codex-bots" }), { first: true });
    await see(row({ providerInstanceId: "codex-bots" }));
    assert.deepEqual([asked, watch.watching()], [[], []]);
  });

  it("a card that opens while the chat is looked at is looked at after its own turn", async () => {
    answers.push(() => (watch.observe(card()), "asks"), "restarted");
    await see(card());
    await see(row());
    assert.deepEqual([asked.length, watch.watching()], [1, ["c1"]]);
    await see(row());
    assert.equal(asked.length, 2);
  });

  it("nothing is asked once it stopped, or for a deleted chat", async () => {
    await see(card());
    watch.forget("c1");
    assert.deepEqual(watch.watching(), []);
    await see(card());
    watch.stop();
    await see(row());
    await see(card());
    await see(row());
    assert.deepEqual(asked, []);
  });
});
