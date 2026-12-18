import { describe, expect, it } from "vite-plus/test";

import { NOTICE_HOLD_MS, PROBE_WAIT_MS, steadyReason, type SteadyReason } from "./reach";

/** The reasons a notice shows over a timeline of (time, value, known), one step at a time. */
function play(steps: ReadonlyArray<readonly [number, string | null, boolean?]>): Array<string | null> {
  let state: SteadyReason<string> = { shown: null, since: 0, unknownSince: null };
  return steps.map(([at, value, known = true]) => {
    state = steadyReason(state, value, known, at).next;
    return state.shown;
  });
}

describe("a connection notice's reason", () => {
  it("shows the first known reason at once and ends at once when the state is over", () => {
    expect(play([[0, "computer-unreachable"], [10, null]])).toEqual(["computer-unreachable", null]);
  });

  it("holds a reason for NOTICE_HOLD_MS before it says another (stopping: four changes in about 2 s became one)", () => {
    // What a page saw while OpenBots stopped: the server down, then the computer, then each again.
    const seen = play([
      [0, "server-down"],
      [340, "computer-unreachable"],
      [1950, "server-down"],
      [2130, "computer-unreachable"],
      [NOTICE_HOLD_MS + 100, "computer-unreachable"],
    ]);
    expect(seen).toEqual(["server-down", "server-down", "server-down", "server-down", "computer-unreachable"]);
    expect(new Set(seen).size).toBe(2);
  });

  it("says a new reason once the old one has held long enough", () => {
    expect(play([[0, "restarting"], [NOTICE_HOLD_MS, "computer-unreachable"]])).toEqual(["restarting", "computer-unreachable"]);
  });

  it("waits up to PROBE_WAIT_MS for a reason it can't tell yet, then says it", () => {
    expect(play([[0, "server-down", false], [PROBE_WAIT_MS - 1, "server-down", false], [PROBE_WAIT_MS, "server-down", false]])).toEqual([null, null, "server-down"]);
  });

  it("an outage's first reason is the probe's answer, not the guess before it", () => {
    expect(play([[0, "server-down", false], [60, "computer-unreachable"]])).toEqual([null, "computer-unreachable"]);
  });

  it("keeps the reason it shows while the next can't be told", () => {
    expect(play([[0, "computer-unreachable"], [NOTICE_HOLD_MS + 1, "server-down", false], [NOTICE_HOLD_MS * 3, "server-down", false]])).toEqual(["computer-unreachable", "computer-unreachable", "computer-unreachable"]);
  });

  it("asks to be woken when a held reason may change, and not otherwise", () => {
    const start: SteadyReason<string> = { shown: null, since: 0, unknownSince: null };
    const first = steadyReason(start, "a", true, 0);
    expect(first.wakeAt).toBeNull();
    expect(steadyReason(first.next, "b", true, 1000).wakeAt).toBe(NOTICE_HOLD_MS);
    expect(steadyReason(start, "a", false, 0).wakeAt).toBe(PROBE_WAIT_MS);
    expect(steadyReason(first.next, null, true, 5).wakeAt).toBeNull();
  });
});
