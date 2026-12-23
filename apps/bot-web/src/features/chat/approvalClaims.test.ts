import { describe, expect, it } from "vite-plus/test";

import { claimForUser, heldByGrant } from "./approvalClaims";

/** A localStorage stand-in shared by "tabs" (each tab has its own in-memory claims: reset between them). */
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  };
}

describe("approval claims across tabs (a tab from before still answers edits by its own session grant)", () => {
  const byGrant = (storage: ReturnType<typeof memoryStorage>, requestId: string, at: number) => storage.setItem(`openbots.approvalClaim.env:${requestId}`, `${at} grant`);

  it("a click is written where such a tab looks, over its claim too", () => {
    const storage = memoryStorage();
    byGrant(storage, "r1", 1_000);
    claimForUser("env", "r1", 1_001, storage);
    expect(storage.getItem("openbots.approvalClaim.env:r1")).toBe("1001 user");
    expect(() => claimForUser("env", "r1", 1_002, null)).not.toThrow();
  });

  it("a card such a tab holds is left alone by Deny and send, for two minutes, and never one the user holds", () => {
    const storage = memoryStorage();
    expect(heldByGrant("env", "r1", 1_000, storage)).toBe(false);
    byGrant(storage, "r1", 1_000);
    expect(heldByGrant("env", "r1", 1_001, storage)).toBe(true);
    expect(heldByGrant("env", "r1", 1_000 + 2 * 60_000, storage)).toBe(false);
    // One dated in the future (a clock set back) is stale.
    byGrant(storage, "r9", 10_000_000);
    expect(heldByGrant("env", "r9", 5_000, storage)).toBe(false);
    claimForUser("env", "r2", 2_000, storage);
    expect(heldByGrant("env", "r2", 2_001, storage)).toBe(false);
  });

  it("claims long over are cleared away by the next click", () => {
    const storage = memoryStorage();
    byGrant(storage, "r1", 1_000);
    claimForUser("env", "r2", 1_000 + 3 * 60_000, storage);
    expect(storage.getItem("openbots.approvalClaim.env:r1")).toBeNull();
  });
});
