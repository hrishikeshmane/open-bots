import { beforeEach, describe, expect, it } from "vite-plus/test";

import { claimForGrant, claimForUser, heldByGrant, resetApprovalClaims } from "./approvalClaims";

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

describe("approval claims across tabs (RC3-08: a session edit grant answers each card once, never one the user is answering)", () => {
  beforeEach(() => resetApprovalClaims());

  it("a grant answers a card once, in one tab", () => {
    const storage = memoryStorage();
    expect(claimForGrant("env", "r1", 1_000, storage)).toBe(true);
    expect(claimForGrant("env", "r1", 1_001, storage)).toBe(false);
    // Another tab (its own memory, the same storage) sees the claim.
    resetApprovalClaims();
    expect(claimForGrant("env", "r1", 1_002, storage)).toBe(false);
    // Another card is free.
    expect(claimForGrant("env", "r2", 1_003, storage)).toBe(true);
  });

  it("the user's click wins: no grant in any tab takes a card the user is answering", () => {
    const storage = memoryStorage();
    claimForUser("env", "r1", 1_000, storage);
    expect(claimForGrant("env", "r1", 1_001, storage)).toBe(false);
    resetApprovalClaims();
    expect(claimForGrant("env", "r1", 1_002, storage)).toBe(false);
    // And a click never refuses, even on a card a grant claimed.
    expect(claimForGrant("env", "r3", 1_003, storage)).toBe(true);
    expect(() => claimForUser("env", "r3", 1_004, storage)).not.toThrow();
  });

  it("claims expire (two minutes), and one dated in the future is stale", () => {
    const storage = memoryStorage();
    expect(claimForGrant("env", "r1", 1_000, storage)).toBe(true);
    resetApprovalClaims();
    expect(claimForGrant("env", "r1", 1_000 + 2 * 60_000 + 1, storage)).toBe(true);
    resetApprovalClaims();
    storage.setItem("openbots.approvalClaim.env:r9", `${10_000_000} grant`);
    expect(claimForGrant("env", "r9", 5_000, storage)).toBe(true);
  });

  it("works without storage (this tab still answers once)", () => {
    expect(claimForGrant("env", "r1", 1_000, null)).toBe(true);
    expect(claimForGrant("env", "r1", 1_001, null)).toBe(false);
  });

  it("heldByGrant (Deny and send): true for a fresh grant claim here or in another tab, never for a user's or a stale one", () => {
    const storage = memoryStorage();
    expect(heldByGrant("env", "r1", 1_000, storage)).toBe(false);
    claimForGrant("env", "r1", 1_000, storage);
    expect(heldByGrant("env", "r1", 1_001, storage)).toBe(true);
    resetApprovalClaims();
    expect(heldByGrant("env", "r1", 1_002, storage)).toBe(true);
    expect(heldByGrant("env", "r1", 1_000 + 2 * 60_000, storage)).toBe(false);
    claimForUser("env", "r2", 2_000, storage);
    resetApprovalClaims();
    expect(heldByGrant("env", "r2", 2_001, storage)).toBe(false);
  });
});
