import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createStartLoopWatch, START_TRIES, startLoop } from "../src/control/startLoops.mjs";
import { loadScriptClient } from "../src/limits/kit.mjs";

const NOT_STARTED = "The provider could not start this turn. Retry the turn; if it keeps failing, check the provider setup and server logs.";
const own = { type: "notification", source: { kind: "background_task" }, outcome: "updated", summary: "Background activity updated" };
const failure = { type: "error", status: "failed", failure: { class: "provider_error", message: NOT_STARTED } };
/** The turns as server v0.1.18 records them (captured from a claude-bots chat without its sandbox tools). */
const PERSON = { status: "failed", items: [{ type: "user_message" }, { type: "system_notice" }, failure, { type: "checkpoint" }] };
const AGAIN = { status: "failed", items: [{ type: "handoff" }, own, failure, { type: "checkpoint" }] };
const NEXT = { status: "running", items: [{ type: "handoff" }, own] };
const chat = (...turns) => ({
  runs: turns.map(({ status }, index) => ({ id: `run-${index + 1}`, ordinal: index + 1, status })),
  turnItems: turns.flatMap(({ items }, index) => items.map((item) => ({ ...item, runId: `run-${index + 1}` }))),
});
const again = (count, turn = AGAIN) => Array.from({ length: count }, () => turn);
const plus = (turn, ...items) => ({ ...turn, items: [...turn.items, ...items] });

describe("startLoop", () => {
  it("is the turn the server starts by itself after three that failed the same way", () => {
    assert.deepEqual(startLoop(chat(PERSON, ...again(3), NEXT)), { runId: "run-5", message: NOT_STARTED });
    assert.deepEqual(startLoop(chat(PERSON, ...again(3), { ...NEXT, status: "starting" })), { runId: "run-5", message: NOT_STARTED });
    assert.equal(startLoop(chat(PERSON, ...again(2), NEXT)), null, "two are not enough");
    assert.equal(startLoop(chat(...again(2), NEXT)), null, "nor two with nothing before them (a chat's newest part)");
  });

  it("is not a turn that is over, waits, or was never the newest", () => {
    assert.equal(startLoop(chat(PERSON, ...again(4))), null);
    assert.equal(startLoop(chat(PERSON, ...again(3), { ...NEXT, status: "waiting" })), null);
    assert.deepEqual(startLoop(chat(PERSON, ...again(3), NEXT, { status: "queued", items: [] }))?.runId, "run-5", "a queued message is no turn yet");
    assert.equal(startLoop({ runs: [], turnItems: [] }), null);
  });

  it("never a turn a person, a routine, a group chat or a handoff started: each comes as a message", () => {
    assert.equal(startLoop(chat(PERSON, ...again(3), { status: "running", items: [{ type: "user_message" }] })), null, "the newest");
    assert.equal(startLoop(chat(...again(3, PERSON), NEXT)), null, "three routine runs that failed don't count");
    assert.equal(startLoop(chat(PERSON, ...again(2), PERSON, NEXT)), null, "one among them ends the count");
    assert.equal(startLoop(chat(PERSON, ...again(2), PERSON, ...again(3), NEXT))?.runId, "run-8", "and it starts again after it");
  });

  it("never one that said or did something, nor after one that did", () => {
    for (const type of ["assistant_message", "reasoning", "command_execution", "dynamic_tool", "file_change", "a_new_kind"]) {
      assert.equal(startLoop(chat(PERSON, ...again(3), plus(NEXT, { type }))), null, `the newest, with ${type}`);
      assert.equal(startLoop(chat(PERSON, AGAIN, plus(AGAIN, { type }), AGAIN, NEXT)), null, `one before it, with ${type}`);
    }
    assert.equal(startLoop(chat(PERSON, AGAIN, { ...AGAIN, status: "completed" }, AGAIN, NEXT)), null, "one that ended well");
  });

  it("never a helper's or a handed-over task's answer that starts the chat", () => {
    for (const kind of ["subagent", "delegated_task", "command", "monitor", "system"]) {
      assert.equal(startLoop(chat(PERSON, ...again(3), { ...NEXT, items: [{ ...own, source: { kind } }] })), null, kind);
    }
  });

  it("says nothing where the server kept no reason", () => {
    const bare = { ...AGAIN, items: [own] };
    assert.equal(startLoop(chat(PERSON, ...again(3, bare), NEXT)), null);
  });
});

describe("createStartLoopWatch", () => {
  /** A chat whose turns come one by one, as the shell shows them. */
  function harness({ interrupt = async () => {}, connected = () => true } = {}) {
    const turns = [];
    const reads = [];
    const stops = [];
    const log = [];
    const lookups = {
      projection: async (threadId) => {
        reads.push(threadId);
        return chat(...turns);
      },
      interruptRun: async (...args) => {
        stops.push(args);
        await interrupt(stops.length);
      },
    };
    const watch = createStartLoopWatch({ lookups: () => (connected() ? lookups : null), log: (line) => log.push(line) });
    const seen = (status) => watch.observe({ id: "t1", status, latestRunId: turns.length === 0 ? null : `run-${turns.length}` });
    /** A turn is queued, begins, then ends as `ended` says. */
    const turn = async (begins, ended) => {
      turns.push({ status: "queued", items: [] });
      await seen("queued");
      turns[turns.length - 1] = begins;
      await seen(begins.status);
      if (ended === undefined) return;
      turns[turns.length - 1] = ended;
      await seen(ended.status);
    };
    return { watch, turn, seen, reads, stops, log };
  }

  it("stops the fourth turn in a row, once, with the reason they failed, and lets a queued message go", async () => {
    const { turn, seen, stops, log, watch } = harness();
    await turn({ ...PERSON, status: "running" }, PERSON);
    for (let i = 0; i < START_TRIES; i += 1) await turn(NEXT, AGAIN);
    assert.deepEqual(stops, []);
    await turn(NEXT);
    await seen("running");
    const { startFailureReason } = await loadScriptClient();
    assert.deepEqual(stops, [["t1", "run-5", startFailureReason(NOT_STARTED), { holdQueue: false }]]);
    assert.equal(watch.status().stopped, 1);
    assert.equal(log.length, 1);
    assert.match(log[0], /could not start this turn/);
  });

  it("the person's next message starts the count again", async () => {
    const { turn, stops } = harness();
    const round = async () => {
      await turn({ ...PERSON, status: "running" }, PERSON);
      for (let i = 0; i < START_TRIES; i += 1) await turn(NEXT, AGAIN);
    };
    await round();
    await turn(NEXT, { ...NEXT, status: "interrupted" });
    assert.equal(stops.length, 1);
    await round();
    assert.equal(stops.length, 1, "three more, none stopped");
    await turn(NEXT);
    assert.deepEqual(stops.map((stop) => stop[1]), ["run-5", "run-10"]);
  });

  it("a chat, a routine and a group chat with one failure each are never read, nor one that answers", async () => {
    const { turn, reads, stops } = harness();
    await turn({ ...PERSON, status: "running" }, PERSON);
    await turn(NEXT, AGAIN);
    for (let i = 0; i < 10; i += 1) await turn({ status: "running", items: [{ type: "user_message" }] }, { status: "completed", items: [{ type: "user_message" }, { type: "assistant_message" }] });
    assert.deepEqual([reads, stops], [[], []]);
  });

  it("a stop the server refused is said, and the next turn is stopped", async () => {
    const { turn, stops, log } = harness({ interrupt: async (count) => { if (count === 1) throw new Error("is not interruptible"); } });
    await turn({ ...PERSON, status: "running" }, PERSON);
    for (let i = 0; i < START_TRIES; i += 1) await turn(NEXT, AGAIN);
    await turn(NEXT, AGAIN);
    await turn(NEXT);
    assert.deepEqual(stops.map((stop) => stop[1]), ["run-5", "run-6"]);
    assert.match(log[0], /not interruptible/);
  });

  it("does nothing while not connected", async () => {
    let up = true;
    const { turn, stops, log } = harness({ connected: () => up });
    await turn({ ...PERSON, status: "running" }, PERSON);
    for (let i = 0; i < START_TRIES; i += 1) await turn(NEXT, AGAIN);
    up = false;
    await turn(NEXT, AGAIN);
    assert.deepEqual([stops, log], [[], []]);
    up = true;
    await turn(NEXT);
    assert.deepEqual(stops.map((stop) => stop[1]), ["run-6"]);
  });
});
