import { describe, expect, it } from "vite-plus/test";

import { HAND_BACK_MAX_AGE_MS, needsYou } from "./needsYou.ts";

const NOW = Date.parse("2026-10-28T12:00:00.000Z");

describe("needsYou (one definition: the push title, both badges, the digest)", () => {
  it("is a card, a handoff tap, a held channel message, or a hand-back reply of the last day", () => {
    expect(needsYou({ cards: 1 }, NOW)).toBe(true);
    expect(needsYou({ handoffs: 2 }, NOW)).toBe(true);
    expect(needsYou({ heldMessages: 1 }, NOW)).toBe(true);
    expect(needsYou({ handBackAt: NOW - 60_000 }, NOW)).toBe(true);
    expect(needsYou({}, NOW)).toBe(false);
  });

  it("lets a hand-back older than a day go", () => {
    expect(needsYou({ handBackAt: NOW - HAND_BACK_MAX_AGE_MS - 1 }, NOW)).toBe(false);
    expect(needsYou({ handBackAt: NOW - 7 * 86_400_000 }, NOW)).toBe(false);
    expect(needsYou({ handBackAt: null }, NOW)).toBe(false);
  });
});
