import { describe, expect, it } from "vite-plus/test";

import { NO_REASON, NOTICE_HOLD_MS, NOTICE_SETTLE_MS, PROBE_WAIT_MS, reachState, steadyReason, type SteadyReason } from "./reach";

/** The reasons a notice shows over a timeline of (time, value, known), one step at a time. */
function play(steps: ReadonlyArray<readonly [number, string | null, boolean?]>): Array<string | null> {
  let state: SteadyReason<string> = NO_REASON;
  return steps.map(([at, value, known = true]) => {
    state = steadyReason(state, value, known, at).state;
    return state.shown;
  });
}

const S = NOTICE_SETTLE_MS;

describe("a connection notice's reason", () => {
  it("shows a reason once it has lasted NOTICE_SETTLE_MS, and ends at once when the state is over", () => {
    expect(play([[0, "computer-unreachable"], [S - 1, "computer-unreachable"], [S, "computer-unreachable"], [S + 10, null]])).toEqual([null, null, "computer-unreachable", null]);
  });

  it("never says a passing reason (stopping: 'restarting' for 32 ms before the launcher's word)", () => {
    expect(play([[0, "restarting"], [32, "computer-unreachable"], [32 + S, "computer-unreachable"]])).toEqual([null, null, "computer-unreachable"]);
  });

  it("holds a reason for NOTICE_HOLD_MS before it says another (four changes in about 2 s became one)", () => {
    const seen = play([
      [0, "server-down"],
      [S, "server-down"],
      [S + 340, "computer-unreachable"],
      [S + 1950, "server-down"],
      [S + 2130, "computer-unreachable"],
      [S + NOTICE_HOLD_MS, "computer-unreachable"],
    ]);
    expect(seen).toEqual([null, "server-down", "server-down", "server-down", "server-down", "computer-unreachable"]);
  });

  it("says a new reason once the old one has held long enough and the new one has settled", () => {
    expect(play([[0, "restarting"], [S, "restarting"], [S + NOTICE_HOLD_MS, "computer-unreachable"], [S + NOTICE_HOLD_MS + S, "computer-unreachable"]])).toEqual([null, "restarting", "restarting", "computer-unreachable"]);
  });

  it("waits up to PROBE_WAIT_MS for a reason it can't tell yet, then says it", () => {
    expect(play([[0, "server-down", false], [PROBE_WAIT_MS - 1, "server-down", false], [PROBE_WAIT_MS, "server-down", false]])).toEqual([null, null, "server-down"]);
  });

  it("an outage's first reason is the probe's answer, not the guess before it", () => {
    expect(play([[0, "server-down", false], [60, "computer-unreachable"], [60 + S, "computer-unreachable"]])).toEqual([null, null, "computer-unreachable"]);
  });

  it("keeps the reason it shows while the next can't be told", () => {
    expect(play([[0, "computer-unreachable"], [S, "computer-unreachable"], [NOTICE_HOLD_MS * 2, "server-down", false], [NOTICE_HOLD_MS * 4, "server-down", false]])).toEqual([null, "computer-unreachable", "computer-unreachable", "computer-unreachable"]);
  });

  it("asks to be woken when a waiting reason may show, and not otherwise", () => {
    const first = steadyReason(NO_REASON, "a", true, 0);
    expect(first.wakeAt).toBe(S);
    const shown = steadyReason(first.state, "a", true, S);
    expect(shown.state.shown).toBe("a");
    expect(shown.wakeAt).toBeNull();
    expect(steadyReason(shown.state, "b", true, S + 1000).wakeAt).toBe(S + NOTICE_HOLD_MS);
    expect(steadyReason(NO_REASON, "a", false, 0).wakeAt).toBe(PROBE_WAIT_MS);
    expect(steadyReason(shown.state, null, true, S + 5).wakeAt).toBeNull();
  });
});

describe("reachState while OpenBots stops on purpose", () => {
  it("on this computer it isn't running, though its page still answers a moment", () => {
    expect(reachState({ online: true, appReachable: true, serverDown: true, stopping: true, local: true })).toBe("computer-unreachable");
    expect(reachState({ online: true, appReachable: null, serverDown: true, stopping: true, local: true })).toBe("computer-unreachable");
  });

  it("from elsewhere the computer still answers: its server is down", () => {
    expect(reachState({ online: true, appReachable: true, serverDown: true, stopping: true, local: false })).toBe("server-down");
  });
});
