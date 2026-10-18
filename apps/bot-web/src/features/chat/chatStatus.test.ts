import { describe, expect, it } from "vite-plus/test";

import { chatStatus } from "./chatStatus";

describe("chatStatus (simplify-v04 change 2)", () => {
  it("says nothing at rest: no Idle", () => {
    expect(chatStatus({ offline: false, pendingCards: 0, running: false })).toBeNull();
  });

  it("leaves offline to the reconnect banner", () => {
    expect(chatStatus({ offline: true, pendingCards: 2, running: true })).toBeNull();
  });

  it("puts a waiting decision before work, as a word", () => {
    expect(chatStatus({ offline: false, pendingCards: 1, running: true })).toEqual({ word: "Needs you", tone: "needs" });
    expect(chatStatus({ offline: false, pendingCards: 0, running: true })).toEqual({ word: "Working", tone: "working" });
  });
});
