import { describe, expect, it } from "vite-plus/test";

import { advance, holdOf, startMachine, type AvatarEvent } from "./machine";
import type { AvatarState } from "./motion";

const asked = (state: AvatarState | null): AvatarEvent => ({ type: "asked", state });
const elapsed: AvatarEvent = { type: "elapsed" };
const run = (from: AvatarState | null, events: ReadonlyArray<AvatarEvent>) => events.reduce(advance, startMachine(from)).shown;

describe("which state the avatar shows", () => {
  it("shows what the app asks for", () => {
    expect(run(null, [])).toBe(null);
    expect(run("idle", [asked("working")])).toBe("working");
    expect(run("working", [asked("needs-you")])).toBe("needs-you");
    expect(run("idle", [asked("asleep")])).toBe("asleep");
    expect(run("idle", [asked(null)])).toBe(null);
  });

  it("celebrates a finished run, then rests", () => {
    expect(run("working", [asked("idle")])).toBe("done");
    expect(run("working", [asked("idle"), elapsed])).toBe("idle");
    expect(holdOf("done")?.then).toBe("idle");
    expect(holdOf("done")!.ms).toBeGreaterThan(0);
  });

  it("does not celebrate a run that was never seen working, or a card that was answered", () => {
    expect(run(null, [asked("idle")])).toBe("idle");
    expect(run("needs-you", [asked("idle")])).toBe("idle");
    expect(run("working", [asked("needs-you"), asked("idle")])).toBe("idle");
  });

  it("plays an asked-for done once and returns to idle", () => {
    expect(run("idle", [asked("done")])).toBe("done");
    expect(run("idle", [asked("done"), elapsed])).toBe("idle");
    expect(run("idle", [asked("done"), elapsed, elapsed])).toBe("idle");
  });

  it("lets new work cut a celebration short", () => {
    expect(run("working", [asked("idle"), asked("working")])).toBe("working");
    expect(run("working", [asked("idle"), asked("working"), elapsed])).toBe("working");
  });

  it("keeps lasting states through a timer", () => {
    for (const state of ["idle", "working", "needs-you", "asleep", "failed"] as const) expect(run(state, [elapsed])).toBe(state);
  });

  it("shows failed at once, with no happy beat, and holds it until the app moves on", () => {
    expect(run("working", [asked("failed")])).toBe("failed");
    expect(run("failed", [elapsed, elapsed])).toBe("failed");
    expect(run("failed", [asked("idle")])).toBe("idle");
  });
});
