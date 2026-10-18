import { beforeEach, describe, expect, it } from "vite-plus/test";

import { claimLeftOpen, leftOpenKey, resetLeftOpenClaims } from "./leftOpen";

/** A shared localStorage between "tabs" (each tab: its own module set, reset here). */
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

const T0 = Date.parse("2026-10-15T20:00:00Z");

describe("closing what T3 left open, once", () => {
  beforeEach(() => resetLeftOpenClaims());

  it("claims a request once per tab, and not again while another tab's claim is fresh", () => {
    const storage = memoryStorage();
    expect(claimLeftOpen("env-1", "req-1", T0, storage)).toBe(true);
    expect(claimLeftOpen("env-1", "req-1", T0 + 1, storage)).toBe(false);
    // The same id on another server is another request.
    expect(claimLeftOpen("env-2", "req-1", T0, storage)).toBe(true);
    // Another tab (its own attempts, the same storage): not within ten minutes, then again.
    resetLeftOpenClaims();
    expect(claimLeftOpen("env-1", "req-1", T0 + 60_000, storage)).toBe(false);
    resetLeftOpenClaims();
    expect(claimLeftOpen("env-1", "req-1", T0 + 11 * 60_000, storage)).toBe(true);
  });

  it("treats a claim dated in the future (the clock set back) as stale, never as held forever", () => {
    const storage = memoryStorage();
    storage.setItem("openbots.leftOpen.env-1:req-5", String(T0 + 24 * 60 * 60_000));
    storage.setItem("openbots.leftOpen.env-1:other", String(T0 + 60_000));
    expect(claimLeftOpen("env-1", "req-5", T0, storage)).toBe(true);
    expect(storage.getItem("openbots.leftOpen.env-1:req-5")).toBe(String(T0));
    // Other future claims are dropped with the stale ones.
    expect(storage.getItem("openbots.leftOpen.env-1:other")).toBeNull();
  });

  it("drops stale claims as it goes, and still works without storage", () => {
    const storage = memoryStorage();
    storage.setItem("openbots.leftOpen.env-1:old", String(T0 - 60 * 60_000));
    storage.setItem("openbots.leftOpen.env-1:junk", "not a time");
    storage.setItem("someone.else", "kept");
    expect(claimLeftOpen("env-1", "req-9", T0, storage)).toBe(true);
    expect([...storage.map.keys()].toSorted()).toEqual(["openbots.leftOpen.env-1:req-9", "someone.else"]);
    expect(claimLeftOpen("env-1", "req-10", T0, null)).toBe(true);
    expect(claimLeftOpen("env-1", "req-10", T0, null)).toBe(false);
  });

  it("keys a chat's left-open requests stably", () => {
    expect(leftOpenKey([{ id: "a", leftOpen: true }, { id: "b" }, { id: "c", leftOpen: true }])).toBe("a\nc");
    expect(leftOpenKey([{ id: "b" }])).toBe("");
  });
});
