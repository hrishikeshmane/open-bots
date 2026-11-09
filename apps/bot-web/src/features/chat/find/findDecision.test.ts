import { describe, expect, it } from "vite-plus/test";

import { decideFind, FIND_PAGE_BUDGET, FURTHER_BACK_NOTE, NOT_SHOWN_NOTE, type MatchId, type Seek } from "./findDecision";
import type { ChatFindTarget } from "./intent";

const none = () => null;
const answer = (entryId: string, occurrence = 0, total = 5, key = `q|${total - 1}`) => ({ total, match: { entryId, occurrence }, key });

/** Applies decisions like the hook does: `scans` scans with these inputs, counting page loads. */
function run(seek: Seek | null, scans: number, input: { readonly found?: ReadonlyArray<MatchId>; readonly server?: Parameters<typeof decideFind>[1]["server"]; readonly rows?: Readonly<Record<string, ReadonlyArray<string>>>; readonly hasMore?: boolean; readonly locate?: (target: ChatFindTarget) => string | null }) {
  let loads = 0;
  let note: string | null | undefined;
  let ring: string | null = null;
  let last = decideFind(seek, { found: [], server: null, rowsOf: () => [], hasMore: false, locate: none });
  for (let index = 0; index < scans; index += 1) {
    last = decideFind(seek, { found: input.found ?? [], server: input.server ?? null, rowsOf: (id) => input.rows?.[id] ?? [], hasMore: input.hasMore ?? true, locate: input.locate ?? none });
    seek = last.seek;
    if (last.load) loads += 1;
    if (last.note !== undefined) note = last.note;
    if (last.ring !== null) ring = last.ring;
  }
  return { seek, loads, note, ring, active: last.active, row: last.row, select: last.select };
}

describe("the chat's find: the server's match, on the page", () => {
  it("marks the server's active match where its message is shown, across the rows of one message", () => {
    const found = [
      { rowKey: "user:m1", occurrence: 0 },
      { rowKey: "assistant:a", occurrence: 0 },
      { rowKey: "assistant:b", occurrence: 0 },
    ];
    const rows = { m1: ["user:m1"], m2: ["assistant:a", "assistant:b"] };
    expect(run(null, 1, { found, rows, server: answer("m2", 1) })).toMatchObject({ loads: 0, active: { rowKey: "assistant:b", occurrence: 0 }, row: "assistant:b" });
    // The page counts fewer matches in it than the server: the nearest one.
    expect(run(null, 1, { found, rows, server: answer("m1", 3) }).active).toEqual({ rowKey: "user:m1", occurrence: 0 });
    // Shown, but no text match on the page (a hidden part): its row, to ring.
    expect(run(null, 1, { found: [], rows, server: answer("m1") })).toMatchObject({ active: null, row: "user:m1" });
  });

  it("never pages for a word the chat doesn't have", () => {
    expect(run(null, 500, { server: { total: 0, match: null, key: "zephyr|0" } }).loads).toBe(0);
    expect(run(null, 500, { server: null }).loads).toBe(0);
  });

  it("pages back to an unloaded match within the budget, then stops for good; another match pages again", () => {
    const far = run(null, FIND_PAGE_BUDGET * 4, { server: answer("old", 0, 5, "q|0") });
    expect(far.loads).toBe(FIND_PAGE_BUDGET);
    expect(far.note).toBe(FURTHER_BACK_NOTE);
    // Streaming: new rows, tokens, the observer; hundreds of scans, no request.
    expect(run(far.seek, 500, { server: answer("old", 0, 5, "q|0") }).loads).toBe(0);
    expect(run(far.seek, 100, { server: answer("older", 0, 5, "q|1") }).loads).toBe(FIND_PAGE_BUDGET);
    // A page brings it: marked, no more paging.
    const landed = run(far.seek, 1, { server: answer("old", 0, 5, "q|0"), rows: { old: ["user:old"] }, found: [{ rowKey: "user:old", occurrence: 0 }] });
    expect(landed).toMatchObject({ loads: 0, active: { rowKey: "user:old", occurrence: 0 }, seek: null, note: null });
  });

  it("says so when the whole chat is loaded and the match is in something it doesn't show", () => {
    expect(run(null, 3, { hasMore: false, server: answer("intro") })).toMatchObject({ loads: 0, note: NOT_SHOWN_NOTE });
  });

  it("an opened result pages to its message within the budget, then makes its first match active", () => {
    const target = { source: "user", snippet: "the zephyr budget" };
    const looking: Seek = { reason: "target", pages: 0, target };
    const missed = run(looking, FIND_PAGE_BUDGET * 4, { server: answer("x") });
    expect(missed.loads).toBe(FIND_PAGE_BUDGET);
    expect(missed.note).toBe("That message is further back than this looked");
    expect(run(missed.seek, 500, { server: answer("x") }).loads).toBe(0);
    // The newest match is shown: the result's note stays.
    expect(run(missed.seek, 1, { server: answer("x"), rows: { x: ["bot:x"] }, found: [{ rowKey: "bot:x", occurrence: 0 }] }).note).toBeUndefined();
    expect(run(looking, 1, { hasMore: false, server: answer("x") }).note).toBe("That message isn't in this chat any more");
    // Found, with two newer matches below its own: the third newest of the server's five (index 2).
    const found = [
      { rowKey: "user:1", occurrence: 0 },
      { rowKey: "bot:2", occurrence: 0 },
      { rowKey: "bot:3", occurrence: 0 },
    ];
    expect(run(looking, 1, { found, server: answer("x"), locate: () => "user:1" })).toMatchObject({ active: found[0], select: 2, seek: null });
    // Its text doesn't show the query: ringed.
    expect(run(looking, 1, { found, server: answer("x"), locate: () => "user:9" })).toMatchObject({ ring: "user:9", active: null, seek: null });
    // Located before the server answered: it waits, without paging.
    expect(run(looking, 5, { found, server: null, locate: () => "user:1" })).toMatchObject({ loads: 0, seek: looking });
  });
});
