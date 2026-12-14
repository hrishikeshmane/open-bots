import { describe, expect, it } from "vite-plus/test";

import type { BotFeedRow } from "./feed.ts";
import { UNREACHABLE_PENDING, withUnreachablePending } from "./feedReach.ts";

const reply: BotFeedRow = { kind: "assistant", key: "assistant:a", itemId: "a", runId: "run", text: "Fake agent here", streaming: true, attachments: [], at: "2026-12-14T00:00:00.000Z", header: null, continues: false } as BotFeedRow;
const pending: Extract<BotFeedRow, { kind: "pending" }> = { kind: "pending", key: "pending", runId: "run", label: "Writing", startedAt: "2026-12-14T00:00:00.000Z", waitedMs: 1_000, expanded: false, stepCount: 2, progress: "2 of 3" };

describe("the pending row while the computer can't be reached (qa-2 b-13)", () => {
  it("says the computer can't be reached, with nothing a timer counts from", () => {
    const rows = withUnreachablePending([reply, pending]);
    expect(rows[0]).toBe(reply);
    expect(rows[1]).toMatchObject({ kind: "pending", key: "pending", runId: "run", label: UNREACHABLE_PENDING, startedAt: null, waitedMs: 0, progress: null, unreachable: true });
    expect(UNREACHABLE_PENDING).toBe("Can't reach your computer");
  });

  it("keeps the rows as they are when nothing is under way, and makes the same row for the same row (memoized rows skip it)", () => {
    const quiet = [reply];
    expect(withUnreachablePending(quiet)).toBe(quiet);
    expect(withUnreachablePending([reply, pending])[1]).toBe(withUnreachablePending([reply, pending])[1]);
    expect(pending.label).toBe("Writing");
  });
});
