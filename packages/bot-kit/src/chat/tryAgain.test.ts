import { describe, expect, it } from "vite-plus/test";

import { liveFailureKey, tryAgainOf } from "./tryAgain.ts";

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
  describe("a turn the server started by itself", () => {
    const own = (id: string) => ({ id, userMessageId: `m-${id}` });
    const opens = (id: string, source = "background_task") => ({ kind: "notification", runId: id, standsForMessageId: `m-${id}`, source });
    const later = [...items, opens("run-3"), opens("run-4")];
    it("goes back to the turn that failed to start: a routine's runs that routine, the person's sends their message", () => {
      expect(tryAgainOf({ runs: [ownerRun, routineRun, own("run-3"), own("run-4")], items: later }, "run-4")).toEqual({ kind: "routine", routineId: "scheduled-task:inbox" });
      expect(tryAgainOf({ runs: [ownerRun, { id: "run-2", userMessageId: "m-2" }, own("run-3")], items: later }, "run-3")).toEqual({ kind: "routine", routineId: "scheduled-task:inbox" });
      expect(tryAgainOf({ runs: [routineRun, ownerRun, own("run-3"), own("run-4")], items: later }, "run-4")).toEqual({ kind: "message" });
      expect(tryAgainOf({ runs: [own("run-3")], items: later }, "run-3")).toEqual({ kind: "message" });
    });
    it("is the person's once they wrote in it", () => {
      expect(tryAgainOf({ runs: [routineRun, own("run-3")], items: [...later, { kind: "user", runId: "run-3", messageId: "m-steer", scheduledTaskId: null }] }, "run-3")).toEqual({ kind: "message" });
    });
    it("is not one for the server's own note (source system)", () => {
      expect(tryAgainOf({ runs: [routineRun, own("run-3")], items: [...items, opens("run-3", "system")] }, "run-3")).toEqual({ kind: "message" });
    });
  });
  describe("a notification in a turn somebody started changes nothing", () => {
    const personAfter = { id: "run-3", userMessageId: "m-3", scheduledTaskId: null };
    const said = [...items, { kind: "user", runId: "run-3", messageId: "m-3", scheduledTaskId: null }];
    const note = (runId: string, source: string, standsForMessageId: string | null = null) => ({ kind: "notification", runId, source, standsForMessageId });
    // "Stop hook asked Claude to continue" is a system one; a background command that ends mid-turn reports there too.
    for (const source of ["system", "background_task", "command"]) {
      it(`${source}: the person's turn after a routine's sends their message again`, () => {
        expect(tryAgainOf({ runs: [routineRun, personAfter], items: [...said, note("run-3", source)] }, "run-3")).toEqual({ kind: "message" });
      });
      it(`${source}: a routine's own turn still runs that routine again`, () => {
        const other = { id: "run-0", userMessageId: "m-0", scheduledTaskId: "scheduled-task:digest" };
        expect(tryAgainOf({ runs: [other, routineRun], items: [...items, note("run-2", source)] }, "run-2")).toEqual({ kind: "routine", routineId: "scheduled-task:inbox" });
        expect(tryAgainOf({ runs: [ownerRun, routineRun], items: [...items, note("run-2", source)] }, "run-2")).toEqual({ kind: "routine", routineId: "scheduled-task:inbox" });
      });
    }
    // A turn so long that its start isn't loaded: nothing says who started it but the notification, which isn't its first item.
    for (const source of ["system", "background_task", "command", "subagent"]) {
      it(`${source}: the person's turn whose own message isn't loaded never runs the routine before it`, () => {
        expect(tryAgainOf({ runs: [routineRun, personAfter], items: [...items, note("run-3", source)] }, "run-3")).toEqual({ kind: "message" });
        expect(tryAgainOf({ runs: [routineRun, personAfter], items: [...items, note("run-3", source, "m-later")] }, "run-3")).toEqual({ kind: "message" });
      });
      it(`${source}: a routine's turn whose own message isn't loaded still runs that routine`, () => {
        expect(tryAgainOf({ runs: [ownerRun, routineRun], items: [note("run-2", source)] }, "run-2")).toEqual({ kind: "routine", routineId: "scheduled-task:inbox" });
      });
    }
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

describe("liveFailureKey", () => {
  const user = (key: string) => ({ kind: "user", key });
  const error = (key: string, runId: string | null) => ({ kind: "error", key, runId });
  const reply = (key: string, runId: string | null, streaming = false) => ({ kind: "assistant", key, runId, streaming });
  const chip = (key: string) => ({ kind: "chip", key });

  it("is the newest failure after the person's newest message", () => {
    expect(liveFailureKey([user("u1"), error("e1", "r1"), user("u2"), error("e2", "r2")])).toBe("e2");
  });
  it("is none once the person wrote after it (Try again would resend that message)", () => {
    expect(liveFailureKey([user("u1"), error("e1", "r1"), user("u2")])).toBeNull();
    expect(liveFailureKey([user("u1"), error("e1", "r1"), user("u2"), reply("a2", "r2")])).toBeNull();
  });
  it("is none once a later run answered after it, with no message of the person's (a routine run again)", () => {
    expect(liveFailureKey([user("u1"), reply("a1", "r1"), chip("routine"), error("e2", "r2"), chip("routine-again"), reply("a3", "r3")])).toBeNull();
  });
  it("stays while the later run's reply still streams, and for the failed run's own reply after its card", () => {
    expect(liveFailureKey([user("u1"), error("e1", "r1"), reply("a2", "r2", true)])).toBe("e1");
    expect(liveFailureKey([user("u1"), error("e1", "r1"), reply("a1", "r1")])).toBe("e1");
  });
  it("is none in a chat with no failure, and an older failure under a newer one is history", () => {
    expect(liveFailureKey([user("u1"), reply("a1", "r1")])).toBeNull();
    expect(liveFailureKey([chip("c"), error("e1", "r1"), error("e2", "r2")])).toBe("e2");
  });
});
