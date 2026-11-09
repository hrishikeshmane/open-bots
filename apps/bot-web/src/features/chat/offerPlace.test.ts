import { describe, expect, it } from "vite-plus/test";

import { offerAnchor, placeOffers } from "./offerPlace";

const row = (key: string, kind = "assistant", runId: string | null = null) => ({ key, kind, runId });
const keys = (rows: ReadonlyArray<{ readonly key: string }>) => rows.map((entry) => entry.key);

describe("offerPlace", () => {
  const offer = row("offer:look-ahead", "offer");

  it("stays where it first showed: new messages come after it, not under it", () => {
    const before = [row("a", "user"), row("b", "assistant", "r1")];
    const anchor = offerAnchor(before);
    expect(keys(placeOffers(before, [offer], anchor))).toEqual(["a", "b", "offer:look-ahead"]);
    const later = [...before, row("c", "user"), row("d", "assistant", "r2")];
    expect(keys(placeOffers(later, [offer], anchor))).toEqual(["a", "b", "offer:look-ahead", "c", "d"]);
  });

  it("keeps the rest of a turn under way before it (the intro's reply), and its fold", () => {
    const anchor = offerAnchor([row("chip", "chip"), row("pending", "pending")], ["intro"]);
    const later = [row("chip", "chip"), row("worked:intro", "worked", "intro"), row("reply", "assistant", "intro"), row("u", "user"), row("r", "assistant", "next")];
    expect(keys(placeOffers(later, [offer], anchor))).toEqual(["chip", "worked:intro", "reply", "offer:look-ahead", "u", "r"]);
  });

  it("never anchors on the Working row, which comes back for every turn", () => {
    const anchor = offerAnchor([row("a", "user"), row("pending", "pending")]);
    expect(keys(placeOffers([row("a", "user"), row("b", "user"), row("pending", "pending")], [offer], anchor))).toEqual(["a", "offer:look-ahead", "b", "pending"]);
  });

  it("an empty chat puts it first; no anchor yet puts it last; no offer changes nothing", () => {
    const feed = [row("a", "user")];
    expect(keys(placeOffers(feed, [offer], offerAnchor([])))).toEqual(["offer:look-ahead", "a"]);
    expect(keys(placeOffers(feed, [offer], null))).toEqual(["a", "offer:look-ahead"]);
    expect(placeOffers(feed, [], offerAnchor(feed))).toBe(feed);
  });
});
