import { describe, expect, it } from "vite-plus/test";

import { offerAnchor, offerAnchors, placeEachOffer, placeOffers, starterHome } from "./offerPlace";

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

  it("an offer that waited for another comes where the chat is when it comes, after the first one", () => {
    const starter = row("offer:starter", "offer");
    const before = [row("hello", "first-run"), row("u", "user"), row("r", "assistant", "r1")];
    const first = offerAnchors(before, [starter], new Map());
    expect(keys(placeEachOffer(before, [starter], first))).toEqual(["hello", "u", "r", "offer:starter"]);
    // Answered; the brief comes later, after the next reply.
    const later = [...before, row("u2", "user"), row("r2", "assistant", "r2")];
    const both = offerAnchors(later, [starter, offer], first);
    expect(both.get("offer:starter")).toBe(first.get("offer:starter"));
    expect(keys(placeEachOffer(later, [starter, offer], both))).toEqual(["hello", "u", "r", "offer:starter", "u2", "r2", "offer:look-ahead"]);
    // Coming with nothing new since, it still sits under the first offer, never above it.
    const now = offerAnchors(before, [starter, offer], first);
    expect(keys(placeEachOffer(before, [starter, offer], now))).toEqual(["hello", "u", "r", "offer:starter", "offer:look-ahead"]);
  });

  it("nothing new: the same anchors back (no render loop)", () => {
    const feed = [row("a", "user")];
    const known = offerAnchors(feed, [offer], new Map());
    expect(offerAnchors([...feed, row("b", "user")], [offer], known)).toBe(known);
  });

  describe("a template Bot's starter offer", () => {
    const starter = { ...row("offer:starter:morning", "offer"), offer: "starter" };
    const made = [row("event:routines-created:r1", "chip"), row("worked:intro", "worked", "intro"), row("hello", "assistant", "intro")];

    it("keeps its place on every visit: under the Created routines chip and the intro's reply, not under the newest message", () => {
      // A visit long after: a question waits at the end. Anchored by the visit, the offer sat under it.
      const visit = [...made, row("u", "user"), row("r", "assistant", "r2"), row("q", "question", "r3")];
      const anchors = offerAnchors(visit, [starter], new Map());
      expect(keys(placeEachOffer(visit, [starter], anchors))).toEqual(["event:routines-created:r1", "worked:intro", "hello", "offer:starter:morning", "u", "r", "q"]);
    });

    it("when the Bot was just made, the same place as before: after the intro's reply, and later messages after it", () => {
      const anchors = offerAnchors(made, [starter], new Map(), ["intro"]);
      const later = [...made, row("hello-2", "assistant", "intro"), row("u", "user")];
      expect(keys(placeEachOffer(later, [starter], anchors))).toEqual(["event:routines-created:r1", "worked:intro", "hello", "hello-2", "offer:starter:morning", "u"]);
    });

    it("a chat with no Created routines chip in view, or another offer before it, keeps the visit's place", () => {
      const feed = [row("u", "user"), row("r", "assistant", "r1")];
      expect(starterHome(feed)).toBeNull();
      expect(keys(placeEachOffer(feed, [starter], offerAnchors(feed, [starter], new Map())))).toEqual(["u", "r", "offer:starter:morning"]);
      const both = offerAnchors([...made, row("u", "user")], [starter, offer], new Map());
      expect(keys(placeEachOffer([...made, row("u", "user")], [starter, offer], both))).toEqual(["event:routines-created:r1", "worked:intro", "hello", "u", "offer:starter:morning", "offer:look-ahead"]);
    });
  });
});
