/**
 * Who answers an approval card, across this browser's tabs (RC3-08). The launcher answers a Claude
 * Bot's later edits under "Allow edits this session" and by saved rules, never a card the user is
 * answering: a click claims the card there first. A tab from before that still answers such edits
 * itself, and shares its claims in localStorage (with a short expiry): a click is written there too,
 * and a card such a tab holds is left alone.
 */
import type { SharedClaim } from "@open-bots/bot-kit/chat";

const CLAIM_PREFIX = "openbots.approvalClaim.";
const CLAIM_MS = 2 * 60_000;

type ClaimStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

function browserStorage(): ClaimStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** A claim made in the last two minutes (one dated in the future, a clock set back, is stale). */
const fresh = (value: string | null, nowMs: number): boolean => {
  const at = Number(value?.split(" ")[0]);
  return Number.isFinite(at) && at > 0 && at <= nowMs && nowMs - at < CLAIM_MS;
};

/** The user is answering the card (a click on it): no grant, in this tab or another, takes it. Never refuses the click. */
export function claimForUser(environmentId: string, requestId: string, nowMs: number = Date.now(), storage: ClaimStorage | null = browserStorage()): void {
  try {
    if (storage === null) return;
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key?.startsWith(CLAIM_PREFIX) && !fresh(storage.getItem(key), nowMs)) storage.removeItem(key);
    }
    storage.setItem(`${CLAIM_PREFIX}${environmentId}:${requestId}`, `${nowMs} user`);
  } catch {
    // Best effort: the adapter still refuses a second answer at once in this tab.
  }
}

/**
 * Another tab's own grant claimed the card in the last two minutes: it is answering it,
 * so "Deny and send" leaves it alone. Read only; a user claim is not a grant's.
 */
export function heldByGrant(environmentId: string, requestId: string, nowMs: number = Date.now(), storage: ClaimStorage | null = browserStorage()): boolean {
  try {
    const value = storage?.getItem(`${CLAIM_PREFIX}${environmentId}:${requestId}`) ?? null;
    return fresh(value, nowMs) && value!.endsWith(" grant");
  } catch {
    return false;
  }
}

/** The user is answering the card: here and at the launcher (never waited for, never refused). */
export function claimForUserEverywhere(environmentId: string, threadId: string, requestId: string, shared: SharedClaim | null): void {
  claimForUser(environmentId, requestId);
  void shared?.({ threadId, requestId }, "user").catch(() => false);
}
