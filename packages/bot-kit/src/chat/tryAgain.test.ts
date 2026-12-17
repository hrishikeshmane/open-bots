import { describe, expect, it } from "vite-plus/test";

import { tryAgainOf } from "./tryAgain.ts";

const ownerRun = { id: "run-1", userMessageId: "m-1", scheduledTaskId: null };
const routineRun = { id: "run-2", userMessageId: "m-2", scheduledTaskId: "scheduled-task:inbox" };
const items = [
  { kind: "user", runId: "run-1", messageId: "m-1", scheduledTaskId: null },
  { kind: "user", runId: "run-2", messageId: "m-2", scheduledTaskId: "scheduled-task:inbox" },
];

describe("tryAgainOf", () => {
  it("runs the routine again for a run a routine started, not the person's newest message", () => {
    expect(tryAgainOf({ runs: [ownerRun, routineRun], items }, "run-2")).toEqual({ kind: "routine", routineId: "scheduled-task:inbox" });
  });
  it("reads the routine from the run's message when the run record doesn't name it", () => {
    expect(tryAgainOf({ runs: [ownerRun, { id: "run-2", userMessageId: "m-2" }], items }, "run-2")).toEqual({ kind: "routine", routineId: "scheduled-task:inbox" });
  });
  it("runs the routine the run names even when no message names it", () => {
    const run = { id: "run-3", userMessageId: "m-3", scheduledTaskId: "scheduled-task:digest" };
    const plain = [...items, { kind: "user", runId: "run-3", messageId: "m-3", scheduledTaskId: null }];
    expect(tryAgainOf({ runs: [ownerRun, run], items: plain }, "run-3")).toEqual({ kind: "routine", routineId: "scheduled-task:digest" });
  });
  it("sends the person's message again for their own run", () => {
    expect(tryAgainOf({ runs: [ownerRun, routineRun], items }, "run-1")).toEqual({ kind: "message" });
  });
  it("sends the message again for a card with no run, or a run it can't find", () => {
    expect(tryAgainOf({ runs: [], items: [] }, null)).toEqual({ kind: "message" });
    expect(tryAgainOf({ runs: [ownerRun], items }, "run-9")).toEqual({ kind: "message" });
  });
  it("never runs a routine for a card with no run, even beside a routine's message that has no run either", () => {
    const loose = [...items, { kind: "user", runId: null, messageId: "m-4", scheduledTaskId: "scheduled-task:inbox" }];
    expect(tryAgainOf({ runs: [ownerRun, routineRun], items: loose }, null)).toEqual({ kind: "message" });
  });
});
