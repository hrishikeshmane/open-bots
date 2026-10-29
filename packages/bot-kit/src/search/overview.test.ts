import { describe, expect, it } from "vite-plus/test";

import { matchBots, nextShownOrder, searchOverview, seeAllTarget } from "./index.ts";

const bots = [
  { slug: "inbox", name: "Inbox Triage", description: "Sorts mail" },
  { slug: "chief", name: "Chief of Staff", description: "Keeps the week, the inbox too" },
  { slug: "ledger", name: "Ledger", description: "Books" },
];
const fieldsOf = (bot: (typeof bots)[number]) => [bot.name, bot.description];
const results = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"].map((key) => ({ key }));

describe("search overview (the sidebar's inline search, ⌘K's messages)", () => {
  it("matches Bots by name first, then description, best first, ties in their order", () => {
    expect(matchBots("inbox", bots, fieldsOf).map((bot) => bot.slug)).toEqual(["inbox", "chief"]);
    expect(matchBots("cos", bots, fieldsOf).map((bot) => bot.slug)).toEqual(["chief"]);
    expect(matchBots("inbox", bots, fieldsOf, 1).map((bot) => bot.slug)).toEqual(["inbox"]);
    expect(matchBots("  ", bots, fieldsOf)).toEqual([]);
  });

  it("lists Bots, then the top message hits in their held order, then See all results", () => {
    const order = nextShownOrder(null, "inbox", results.slice(0, 6).map((result) => result.key), 5);
    const overview = searchOverview({ query: " inbox ", bots, fieldsOf, results, order });
    expect(overview.bots.map((bot) => bot.slug)).toEqual(["inbox", "chief"]);
    expect(overview.messages.map((result) => result.key)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(overview.more).toBe(true);
    expect(overview.seeAll).toEqual({ to: "/bots/search", search: { q: "inbox" } });
    // A late match (t7) ranked first: the five on screen stay put, t7 joins after them.
    const later = nextShownOrder(order, "inbox", ["t7", ...results.slice(0, 6).map((result) => result.key)], 5);
    expect(searchOverview({ query: "inbox", bots, fieldsOf, results, order: later }).messages.map((result) => result.key)).toEqual(["t1", "t2", "t3", "t4", "t5", "t7"]);
  });

  it("has no Bots for a quoted query, and nothing at all (no See all) with nothing typed", () => {
    const quoted = searchOverview({ query: '"inbox"', bots, fieldsOf, results: [], order: null });
    expect(quoted).toMatchObject({ text: "inbox", messagesOnly: true, bots: [], messages: [], more: false, seeAll: { search: { q: '"inbox"' } } });
    expect(searchOverview({ query: "", bots, fieldsOf, results, order: null })).toMatchObject({ bots: [], messages: [], seeAll: null });
    expect(seeAllTarget("  ")).toEqual({ to: "/bots/search", search: {} });
  });
});
