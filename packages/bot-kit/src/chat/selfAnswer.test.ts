import { describe, expect, it } from "vite-plus/test";

import type { BotFeedRow } from "./feedRows.ts";
import { heldArrivals, levelMayAnswer, SELF_ANSWER_GRACE_MS, withCardsHeld } from "./selfAnswer.ts";

type CardRow = Extract<BotFeedRow, { readonly kind: "approval" | "draft" }>;
const card = (value: Record<string, unknown>) =>
  ({ kind: "approval", key: "request:a", toolName: null, connector: false, toolClass: null, web: null, approval: { requestKind: "command" }, ...value }) as unknown as CardRow;
const pending = { kind: "pending", key: "pending", label: "Running a command" } as unknown as Extract<BotFeedRow, { kind: "pending" }>;
const row = (kind: string, key: string) => ({ kind, key }) as unknown as BotFeedRow;

describe("cards the Bot's level answers by itself", () => {
  it("a shell command or an edit may run under Ask for important things, never under Ask first", () => {
    expect(levelMayAnswer(card({}), "important", null)).toBe(true);
    expect(levelMayAnswer(card({ approval: { requestKind: "file-change" } }), "important", null)).toBe(true);
    expect(levelMayAnswer(card({}), "ask", null)).toBe(false);
    expect(levelMayAnswer(card({ approval: { requestKind: "file-change" } }), "ask", null)).toBe(false);
  });

  it("a send waits for the owner until the level runs everything", () => {
    expect(levelMayAnswer(card({ kind: "draft" }), "important", null)).toBe(false);
    expect(levelMayAnswer(card({ kind: "draft" }), "everything", null)).toBe(true);
    expect(levelMayAnswer(card({ connector: true, toolClass: "outbound" }), "important", null)).toBe(false);
    expect(levelMayAnswer(card({ connector: true, toolClass: "write" }), "important", null)).toBe(true);
  });

  it("a payment, the computer's confirm and a level not read yet are always the owner's", () => {
    expect(levelMayAnswer(card({ connector: true, toolClass: "financial" }), "everything", null)).toBe(false);
    expect(levelMayAnswer(card({ toolName: "mcp__computer__preview_confirm" }), "everything", null)).toBe(false);
    expect(levelMayAnswer(card({}), null, null)).toBe(false);
  });

  it("reads a fake agent's card by the words that started its run, as the launcher does", () => {
    expect(levelMayAnswer(card({}), "important", "/approve save the notes")).toBe(true);
    expect(levelMayAnswer(card({}), "important", "/approve send it")).toBe(false);
  });
});

describe("holding an arriving card out of sight", () => {
  it("holds a card that arrived inside the grace, and says when it is due", () => {
    const { held, nextAt } = heldArrivals(["request:a"], new Map([["request:a", 1_000]]), 1_200);
    expect([...held]).toEqual(["request:a"]);
    expect(nextAt).toBe(1_000 + SELF_ANSWER_GRACE_MS);
  });

  it("shows it once the grace is over, and never holds a card that was open when the chat opened", () => {
    expect(heldArrivals(["request:a"], new Map([["request:a", 1_000]]), 1_000 + SELF_ANSWER_GRACE_MS).held.size).toBe(0);
    expect(heldArrivals(["request:a"], new Map(), 1_200)).toEqual({ held: new Set(), nextAt: null });
  });

  it("keeps the run's working line where the held card would have taken it away", () => {
    const rows = [row("user", "u1"), card({})];
    expect(withCardsHeld(rows, new Set(["request:a"]), pending).map((entry) => entry.key)).toEqual(["u1", "pending"]);
    expect(withCardsHeld([...rows, pending], new Set(["request:a"]), pending).map((entry) => entry.key)).toEqual(["u1", "pending"]);
    expect(withCardsHeld(rows, new Set(), pending)).toBe(rows);
  });
});
