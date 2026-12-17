import { describe, expect, it } from "vite-plus/test";

import type { BotFeedRow } from "./feedRows.ts";
import { composerTurn, computerUnreachable, UNREACHABLE_PENDING, withUnreachablePending } from "./feedReach.ts";

const reply: BotFeedRow = { kind: "assistant", key: "assistant:a", itemId: "a", runId: "run", text: "Fake agent here", streaming: true, attachments: [], at: "2026-12-14T00:00:00.000Z", header: null, continues: false } as BotFeedRow;
const pending: Extract<BotFeedRow, { kind: "pending" }> = { kind: "pending", key: "pending", runId: "run", label: "Writing", startedAt: "2026-12-14T00:00:00.000Z", waitedMs: 1_000, expanded: false, stepCount: 2, progress: "2 of 3" };

describe("the pending row while the computer can't be reached", () => {
  it("says the computer can't be reached, with nothing a timer counts from", () => {
    const rows = withUnreachablePending([reply, pending]);
    expect(rows[0]).toBe(reply);
    expect(rows[1]).toMatchObject({ kind: "pending", key: "pending", runId: "run", label: UNREACHABLE_PENDING, startedAt: null, waitedMs: 0, progress: null, unreachable: true });
    expect(UNREACHABLE_PENDING).toBe("Can't reach your computer");
  });

  it("says the cause the app knows when it gives one, and makes a new row when the words change", () => {
    const stopped = withUnreachablePending([reply, pending], "OpenBots isn't running on this computer");
    expect(stopped[1]).toMatchObject({ label: "OpenBots isn't running on this computer", unreachable: true });
    expect(withUnreachablePending([reply, pending], "OpenBots isn't running on this computer")[1]).toBe(stopped[1]);
    expect(withUnreachablePending([reply, pending])[1]).toMatchObject({ label: UNREACHABLE_PENDING });
  });

  it("keeps the rows as they are when nothing is under way, and makes the same row for the same row (memoized rows skip it)", () => {
    const quiet = [reply];
    expect(withUnreachablePending(quiet)).toBe(quiet);
    expect(withUnreachablePending([reply, pending])[1]).toBe(withUnreachablePending([reply, pending])[1]);
    expect(pending.label).toBe("Writing");
  });
});

describe("what the composer is told while the computer can't be reached", () => {
  it("keeps the reply under way, so a message that doesn't get through comes back, and stands Stop down", () => {
    expect(composerTurn({ running: true, unreachable: true, cardsHolding: 0 })).toEqual({ running: true, held: true });
  });
  it("is the chat's own state when the computer answers: held only by a card", () => {
    expect(composerTurn({ running: true, unreachable: false, cardsHolding: 0 })).toEqual({ running: true, held: false });
    expect(composerTurn({ running: true, unreachable: false, cardsHolding: 2 })).toEqual({ running: true, held: true });
    expect(composerTurn({ running: false, unreachable: true, cardsHolding: 0 })).toEqual({ running: false, held: true });
  });
});

describe("computerUnreachable: the one test the chat, the sidebar and Tasks use", () => {
  it("is the coarse status offline or error, or the health down or offline", () => {
    expect(computerUnreachable("offline", "connected")).toBe(true);
    expect(computerUnreachable("error", "connected")).toBe(true);
    // T3 retries a server that went away: the coarse status says connecting, the health says down.
    expect(computerUnreachable("connecting", "server-down")).toBe(true);
    expect(computerUnreachable("connecting", "offline")).toBe(true);
    expect(computerUnreachable("connected", "connected")).toBe(false);
    expect(computerUnreachable("connecting", "connecting")).toBe(false);
    expect(computerUnreachable("connected", "syncing")).toBe(false);
    expect(computerUnreachable("none", "none")).toBe(false);
    // Signed out is a different state with its own words, not "can't reach".
    expect(computerUnreachable("connected", "unauthorized")).toBe(false);
  });

  it("stays unreachable through a reconnect attempt, until the computer answers", () => {
    // A page that never reached it yet: connecting is just connecting.
    expect(computerUnreachable("connecting", "connecting", false)).toBe(false);
    // Down, then an attempt between two retries: still unreachable.
    expect(computerUnreachable("connecting", "connecting", true)).toBe(true);
    expect(computerUnreachable("connecting", "server-down", true)).toBe(true);
    // It answers: reachable again (syncing is an answer).
    expect(computerUnreachable("connected", "connected", true)).toBe(false);
    expect(computerUnreachable("connecting", "syncing", true)).toBe(false);
    expect(computerUnreachable("connected", "unauthorized", true)).toBe(false);
  });
});
