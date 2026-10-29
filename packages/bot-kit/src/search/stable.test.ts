import { describe, expect, it } from "vite-plus/test";

import { nextShownOrder, visibleResults, type ShownOrder } from "./index.ts";

const shown = (order: ShownOrder) => order.keys.slice(0, order.shown);

describe("search lists that hold still (T3 #24343)", () => {
  it("shows a new query's results as ranked, up to the limit", () => {
    expect(nextShownOrder(null, "inv", ["a", "b", "c"], 2)).toEqual({ query: "inv", keys: ["a", "b", "c"], shown: 2 });
    const before = nextShownOrder(null, "inv", ["a", "b"], 10);
    // Another query starts over, whatever was shown.
    expect(shown(nextShownOrder(before, "invoice", ["c", "a"], 10))).toEqual(["c", "a"]);
  });

  it("keeps rows on screen in place when a late answer ranks others above them", () => {
    const first = nextShownOrder(null, "inv", ["a", "b"], 10);
    const later = nextShownOrder(first, "inv", ["c", "b", "a", "d"], 10);
    expect(shown(later)).toEqual(["a", "b", "c", "d"]);
    // The highlighted row (index 1, "b") is still "b".
    expect(shown(later)[1]).toBe(shown(first)[1]);
  });

  it("drops a row that is gone without moving the others up past it out of order", () => {
    const first = nextShownOrder(null, "inv", ["a", "b", "c"], 10);
    expect(shown(nextShownOrder(first, "inv", ["c", "a"], 10))).toEqual(["a", "c"]);
  });

  it("lets up to 3 late best matches past a full list, never more", () => {
    const first = nextShownOrder(null, "inv", ["a", "b"], 2);
    const later = nextShownOrder(first, "inv", ["n1", "n2", "n3", "n4", "a", "b"], 2);
    expect(shown(later)).toEqual(["a", "b", "n1", "n2", "n3"]);
  });

  it("returns the previous order itself when nothing changed (no state update)", () => {
    const first = nextShownOrder(null, "inv", ["a", "b"], 10);
    expect(nextShownOrder(first, "inv", ["a", "b"], 10)).toBe(first);
    expect(nextShownOrder(first, "inv", ["b", "a"], 10)).toBe(first);
  });

  it("keeps the last results while a refining or widening query is out, and clears for another", () => {
    const last = { query: "inv", results: [1, 2] };
    expect(visibleResults("invo", null, last)).toBe(last);
    expect(visibleResults("in", null, last)).toBe(last);
    expect(visibleResults("Inv ", null, last)).toBe(last);
    expect(visibleResults("budget", null, last)).toEqual({ query: "", results: [] });
    expect(visibleResults("", null, last)).toEqual({ query: "", results: [] });
    const ready = { query: "invo", results: [3] };
    expect(visibleResults("invo", ready, last)).toBe(ready);
    expect(visibleResults("invo", null, null)).toEqual({ query: "", results: [] });
  });
});
