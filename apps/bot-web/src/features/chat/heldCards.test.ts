import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { held, runCommand } = vi.hoisted(() => ({ held: { note: null as unknown, place: undefined as unknown, takeBack: vi.fn() }, runCommand: vi.fn(async () => ({ ok: true, value: null })) }));
vi.mock("~/connection/client", () => ({ t3: { thread: { interrupt: { label: "interrupt" }, heldEdits: { note: () => held.note, place: () => held.place, takeBack: held.takeBack, subscribe: () => () => {}, version: () => 0 } } } }));
vi.mock("~/lib/commands", () => ({ runCommand }));

const { heldCards } = await import("./heldCards");
const cards = (waiting = {}) => heldCards("env" as never, "t1" as never, waiting);

describe("what an edit's card says of an Allow", () => {
  beforeEach(() => {
    held.note = null;
    held.place = undefined;
  });

  it("the person's own that waits: keep the page open, take it back, and stop the chat the command runs in", async () => {
    held.note = { kind: "waiting", command: "make", threadId: "t2" };
    const card = cards().of("r1")!;
    expect(card.text).toMatch(/Keep this open/);
    expect(cards().waits("r1")).toBe(true);
    card.takeBack!();
    expect(held.takeBack).toHaveBeenCalledWith("env", "t1", "r1");
    expect(await card.stop!()).toBeNull();
    expect(runCommand).toHaveBeenCalledWith({ label: "interrupt" }, { environmentId: "env", threadId: "t2" });
  });

  it("one the session's grant answers: nothing to keep open or take back; a chat nobody knows can't be stopped", () => {
    const card = cards({ r1: { command: "make", threadId: null } }).of("r1")!;
    expect([card.note.kind, card.takeBack, card.stop]).toEqual(["waiting", undefined, undefined]);
    expect(card.text).not.toMatch(/Keep this open/);
    expect(cards({ r1: { command: null, threadId: null } }).waits("r1")).toBe(false);
    expect(cards().of("r1")).toBeNull();
  });

  it("the place the launcher named last wins over what the card said, no link included", () => {
    expect(cards().place("r1", "/said")).toBe("/said");
    held.place = "/now";
    expect(cards().place("r1", "/said")).toBe("/now");
    held.place = null;
    expect(cards().place("r1", "/said")).toBeNull();
  });
});
