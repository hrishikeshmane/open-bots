import { describe, expect, it } from "vite-plus/test";

import { decideFind, FIND_PAGE_BUDGET, RAN_OUT_NOTE, type FindState, type MatchId } from "./findDecision";
import type { ChatFindTarget } from "./intent";

const none = () => null;
const start: FindState = { active: null, paging: null, exhausted: null };

/** Applies decisions like the hook does; `scans` scans with these matches, counting page loads. */
function run(state: FindState, scans: number, input: { readonly found?: ReadonlyArray<MatchId>; readonly query: string; readonly hasMore?: boolean; readonly locate?: (target: ChatFindTarget) => string | null }) {
  let loads = 0;
  let note: string | null | undefined;
  let ring: string | null = null;
  for (let index = 0; index < scans; index += 1) {
    const next = decideFind(state, { found: input.found ?? [], query: input.query, hasMore: input.hasMore ?? true, locate: input.locate ?? none });
    state = { active: next.active, paging: next.paging, exhausted: next.exhausted };
    if (next.load) loads += 1;
    if (next.note !== undefined) note = next.note;
    if (next.ring !== null) ring = next.ring;
  }
  return { state, loads, note, ring };
}

describe("the chat's find: paging is capped", () => {
  it("loads at most FIND_PAGE_BUDGET pages for an absent word, then none on any later scan", () => {
    // Every scan finds nothing and older history never ends (a long Bot home chat).
    const first = run(start, FIND_PAGE_BUDGET * 4, { query: "zephyr" });
    expect(first.loads).toBe(FIND_PAGE_BUDGET);
    expect(first.state).toEqual({ active: null, paging: null, exhausted: "zephyr" });
    expect(first.note).toBe(RAN_OUT_NOTE);
    // Streaming: new rows, tokens, the observer, loaded pages; hundreds of scans, no request.
    expect(run(first.state, 500, { query: "zephyr" }).loads).toBe(0);
    expect(run(first.state, 500, { query: " zephyr " }).loads).toBe(0);
  });

  it("pages again for another query (or after ↑, which clears the mark)", () => {
    const ranOut = run(start, 100, { query: "zephyr" }).state;
    expect(run(ranOut, 100, { query: "zephyrs" }).loads).toBe(FIND_PAGE_BUDGET);
    expect(run({ ...ranOut, exhausted: null, paging: { reason: "empty", pages: 0 } }, 100, { query: "zephyr" }).loads).toBe(FIND_PAGE_BUDGET);
  });

  it("stops at once when there is no older history, and finds a match when a page brings one", () => {
    expect(run(start, 10, { query: "zephyr", hasMore: false })).toMatchObject({ loads: 0, state: { paging: null, active: null } });
    const match = { rowKey: "user:1", occurrence: 0 };
    const found = run(run(start, 3, { query: "zephyr" }).state, 1, { query: "zephyr", found: [match] });
    expect(found.state).toEqual({ active: match, paging: null, exhausted: null });
  });

  it("an opened result pages to its message within the budget, and when it isn't found stops for good (no fall-through)", () => {
    const target = { source: "user", snippet: "the zephyr budget" };
    const looking: FindState = { ...start, paging: { reason: "target", pages: 0, target } };
    const newest = { rowKey: "bot:9", occurrence: 0 };
    const missed = run(looking, FIND_PAGE_BUDGET * 4, { query: "zephyr", found: [newest] });
    expect(missed.loads).toBe(FIND_PAGE_BUDGET);
    expect(missed.state).toEqual({ active: newest, paging: null, exhausted: "zephyr" });
    expect(missed.note).toBe("That message is further back than this looked");
    // Nothing found at all: the same, and never the empty-search paging after it.
    const absent = run(looking, FIND_PAGE_BUDGET * 4, { query: "zephyr" });
    expect(absent.loads).toBe(FIND_PAGE_BUDGET);
    expect(run(absent.state, 500, { query: "zephyr" }).loads).toBe(0);
    // Found: its first match is active; a message whose text doesn't show the query is ringed.
    const row = { rowKey: "user:1", occurrence: 0 };
    expect(run(looking, 1, { query: "zephyr", found: [row, newest], locate: () => "user:1" }).state).toEqual({ active: row, paging: null, exhausted: null });
    expect(run(looking, 1, { query: "zephyr", found: [newest], locate: () => "user:2" })).toMatchObject({ ring: "user:2", state: { active: null, paging: null } });
    // No older history: said at once.
    expect(run(looking, 1, { query: "zephyr", hasMore: false }).note).toBe("That message isn't in this chat any more");
  });

  it("a step past the oldest match pages within the budget too, then keeps the match it had", () => {
    const oldest = { rowKey: "user:3", occurrence: 0 };
    const stepping: FindState = { active: oldest, paging: { reason: "older", pages: 0, anchor: oldest }, exhausted: null };
    const out = run(stepping, FIND_PAGE_BUDGET * 4, { query: "note", found: [oldest] });
    expect(out.loads).toBe(FIND_PAGE_BUDGET);
    expect(out.state).toEqual({ active: oldest, paging: null, exhausted: "note" });
    expect(run(out.state, 200, { query: "note", found: [oldest] }).loads).toBe(0);
    const older = { rowKey: "user:1", occurrence: 0 };
    expect(run(stepping, 1, { query: "note", found: [older, oldest] }).state.active).toEqual(older);
  });
});
