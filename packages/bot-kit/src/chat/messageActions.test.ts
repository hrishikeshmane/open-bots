import { describe, expect, it } from "vite-plus/test";

import { decodeReactions, linkedMessageKey, linkIdOf, MESSAGE_LINK_MAX_PAGES, messageJumpStep, EMPTY_REACTIONS, MAX_REACTIONS, QUOTE_MAX, quotedMessageKey, quoteOf, reactionKey, splitQuote, toggleReaction, withoutQuote, withQuote } from "./messageActions.ts";

describe("quote-replies", () => {
  it("quotes the selection when it is in the message, else the message, collapsed and capped", () => {
    expect(quoteOf("The offsite is in **Lisbon**,\n\nNov 12–14.")).toBe("The offsite is in **Lisbon**, Nov 12–14.");
    expect(quoteOf("The offsite is in Lisbon, Nov 12–14.", "Lisbon")).toBe("Lisbon");
    expect(quoteOf("The offsite is in Lisbon.", "something else")).toBe("The offsite is in Lisbon.");
    const long = quoteOf(`${"word ".repeat(100)}end`);
    expect([...long].length).toBeLessThanOrEqual(QUOTE_MAX + 1);
    expect(long.endsWith("word…")).toBe(true);
  });

  it("sends the quote as Markdown quote lines above the text, and reads it back", () => {
    const sent = withQuote("Can you book the flights?", "The offsite is in Lisbon,\nNov 12–14.");
    expect(sent).toBe("> The offsite is in Lisbon,\n> Nov 12–14.\n\nCan you book the flights?");
    expect(splitQuote(sent)).toEqual({ quote: "The offsite is in Lisbon,\nNov 12–14.", text: "Can you book the flights?" });
    expect(withQuote("hi", null)).toBe("hi");
    expect(withQuote("\n\n    const a = 1;", "q")).toBe("> q\n\n    const a = 1;");
    expect(withQuote("hi", "  ")).toBe("hi");
  });

  it("only reads a quote at the top, closed by a blank line", () => {
    expect(splitQuote("> a\nstill the same paragraph")).toEqual({ quote: null, text: "> a\nstill the same paragraph" });
    expect(splitQuote("hello\n> later")).toEqual({ quote: null, text: "hello\n> later" });
    expect(splitQuote(">\n\ntext")).toEqual({ quote: null, text: ">\n\ntext" });
    expect(splitQuote("> only a quote")).toEqual({ quote: "only a quote", text: "" });
    // File lines stay at the end, after the text.
    expect(splitQuote("> q\n\nlook\n\n[file] inbox/a.pdf · PDF · 1 KB").text).toBe("look\n\n[file] inbox/a.pdf · PDF · 1 KB");
  });

  it("finds the quoted message, newest first, through a cut and spacing", () => {
    const messages = [
      { key: "assistant:1", text: "The offsite is in Lisbon, Nov 12–14." },
      { key: "user:2", text: "ok" },
      { key: "assistant:3", text: "Reminder: the offsite\nis in Lisbon, Nov 12–14. Bring layers." },
    ];
    expect(quotedMessageKey("the offsite is in Lisbon, Nov 12–14.", messages)).toBe("assistant:3");
    expect(quotedMessageKey("The offsite is in Lisbon, Nov…", messages)).toBe("assistant:1");
    expect(quotedMessageKey("nowhere", messages)).toBeNull();
    expect(quotedMessageKey("…", messages)).toBeNull();
  });
});

describe("previews", () => {
  it("drop a quote-reply's quote lines, or show the quote when that's all there is", () => {
    expect(withoutQuote("> The offsite is in Lisbon.\n\nBook flights?")).toBe("Book flights?");
    expect(withoutQuote("> Only the quote")).toBe("Only the quote");
    expect(withoutQuote("No quote here")).toBe("No quote here");
  });
});

describe("reactions", () => {
  const key = reactionKey("env", "thread", "assistant:1");

  it("one per message: the same emoji takes it back, another replaces it", () => {
    const liked = toggleReaction(EMPTY_REACTIONS, key, "👍", 1);
    expect(liked.reactions[key]).toEqual({ emoji: "👍", at: 1 });
    expect(toggleReaction(liked, key, "🎉", 2).reactions[key]).toEqual({ emoji: "🎉", at: 2 });
    expect(toggleReaction(liked, key, "👍", 3).reactions[key]).toBeUndefined();
  });

  it("reads only what it wrote, and keeps the newest", () => {
    expect(decodeReactions(null)).toEqual(EMPTY_REACTIONS);
    expect(decodeReactions("not json")).toEqual(EMPTY_REACTIONS);
    expect(decodeReactions(JSON.stringify({ reactions: { a: { emoji: "💩", at: 1 }, b: { emoji: "👍", at: "x" }, c: { emoji: "👀", at: 5 } } })).reactions).toEqual({ c: { emoji: "👀", at: 5 } });
    // A stored document over the cap, then a reaction on a full one: the oldest go, each time.
    const stored = Object.fromEntries(Array.from({ length: MAX_REACTIONS + 3 }, (_, n) => [`k${n}`, { emoji: "👍", at: n }]));
    let doc = decodeReactions(JSON.stringify({ reactions: stored }));
    expect(Object.keys(doc.reactions)).toHaveLength(MAX_REACTIONS);
    expect(doc.reactions.k2).toBeUndefined();
    expect(doc.reactions.k3).toBeDefined();
    for (const n of [MAX_REACTIONS + 3, MAX_REACTIONS + 4]) doc = toggleReaction(doc, `k${n}`, "👍", n);
    expect(Object.keys(doc.reactions)).toHaveLength(MAX_REACTIONS);
    expect(doc.reactions.k4).toBeUndefined();
    expect(doc.reactions.k5).toBeDefined();
    expect(doc.reactions[`k${MAX_REACTIONS + 4}`]).toBeDefined();
  });
});

describe("message links", () => {
  const rows = [
    { kind: "user", key: "user:m1", messageId: "m1" },
    { kind: "steps", key: "steps:r1" },
    { kind: "assistant", key: "assistant:item-1", itemId: "item-1", messageId: "a1" },
    { kind: "assistant", key: "assistant:item-1:1", itemId: "item-1", messageId: "a1" },
    { kind: "assistant", key: "assistant:item-2", itemId: "item-2" },
    { kind: "proposal", key: "proposal:item-1:0", itemId: "item-1" },
  ];

  it("names your message by its id and a reply by T3's message id (its item id when there is none)", () => {
    expect(rows.map(linkIdOf)).toEqual(["m1", null, "a1", "a1", "item-2", null]);
  });

  it("finds the first row of a linked message, by message id or a reply's item id; nothing else", () => {
    expect(linkedMessageKey(rows, "m1")).toBe("user:m1");
    expect(linkedMessageKey(rows, "a1")).toBe("assistant:item-1");
    expect(linkedMessageKey(rows, "item-1")).toBe("assistant:item-1");
    expect(linkedMessageKey(rows, "item-2")).toBe("assistant:item-2");
    expect(linkedMessageKey(rows, "r1")).toBeNull();
    expect(linkedMessageKey(rows, "nope")).toBeNull();
  });

  it("jumps when loaded, waits for a page, loads older pages up to the bound, then gives up", () => {
    expect(messageJumpStep({ key: "user:m1", hasMore: true, loading: true, pages: 0 })).toEqual({ kind: "found", key: "user:m1" });
    expect(messageJumpStep({ key: null, hasMore: true, loading: true, pages: 0 })).toEqual({ kind: "wait" });
    expect(messageJumpStep({ key: null, hasMore: true, loading: false, pages: 0 })).toEqual({ kind: "load" });
    expect(messageJumpStep({ key: null, hasMore: true, loading: false, pages: MESSAGE_LINK_MAX_PAGES })).toEqual({ kind: "missing" });
    expect(messageJumpStep({ key: null, hasMore: true, loading: false, pages: 2, maxPages: 2 })).toEqual({ kind: "missing" });
    expect(messageJumpStep({ key: null, hasMore: false, loading: false, pages: 0 })).toEqual({ kind: "missing" });
  });
});
