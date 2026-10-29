/**
 * Who answers an approval card, across this browser's tabs (RC3-08). A session edit grant answers
 * a Claude Bot's later file-change cards by itself; it must answer each card once and never one the
 * user is answering. Both the user's click and the grant claim the card here first (localStorage,
 * with a short expiry, plus this tab's set): the grant answers only a card it claimed, and a click
 * marks the card as the user's so no tab's grant takes it. The adapter keeps it to one answer at a
 * time within a tab (`answering`), and T3 takes only the first answer of a request.
 */
const CLAIM_PREFIX = "openbots.approvalClaim.";
const CLAIM_MS = 2 * 60_000;

type ClaimStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Requests this tab claimed, and by whom. */
const claimed = new Map<string, "grant" | "user">();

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

function sweep(storage: ClaimStorage, nowMs: number): void {
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (key?.startsWith(CLAIM_PREFIX) && !fresh(storage.getItem(key), nowMs)) storage.removeItem(key);
  }
}

/**
 * True when this tab's grant may answer the card now (and records that it does): false when this
 * tab or another already claimed it (the user's click or a grant) in the last two minutes.
 */
export function claimForGrant(environmentId: string, requestId: string, nowMs: number = Date.now(), storage: ClaimStorage | null = browserStorage()): boolean {
  const key = `${environmentId}:${requestId}`;
  if (claimed.has(key)) return false;
  if (storage !== null) {
    try {
      if (fresh(storage.getItem(`${CLAIM_PREFIX}${key}`), nowMs)) return false;
      sweep(storage, nowMs);
      storage.setItem(`${CLAIM_PREFIX}${key}`, `${nowMs} grant`);
    } catch {
      // Storage full or blocked: this tab's map still keeps it to one answer here.
    }
  }
  claimed.set(key, "grant");
  return true;
}

/** The user is answering the card (a click on it): no grant, in this tab or another, takes it. Never refuses the click. */
export function claimForUser(environmentId: string, requestId: string, nowMs: number = Date.now(), storage: ClaimStorage | null = browserStorage()): void {
  const key = `${environmentId}:${requestId}`;
  if (!claimed.has(key)) claimed.set(key, "user");
  try {
    storage?.setItem(`${CLAIM_PREFIX}${key}`, `${nowMs} user`);
  } catch {
    // Best effort: the adapter still refuses a second answer at once in this tab.
  }
}

/**
 * A grant (this tab's or another's) claimed the card in the last two minutes: it is answering it,
 * so "Deny and send" leaves it alone. Read only; a user claim is not a grant's.
 */
export function heldByGrant(environmentId: string, requestId: string, nowMs: number = Date.now(), storage: ClaimStorage | null = browserStorage()): boolean {
  const key = `${environmentId}:${requestId}`;
  if (claimed.get(key) === "grant") return true;
  try {
    const value = storage?.getItem(`${CLAIM_PREFIX}${key}`) ?? null;
    return fresh(value, nowMs) && value!.endsWith(" grant");
  } catch {
    return false;
  }
}

/** Tests only: forget this tab's claims. */
export function resetApprovalClaims(): void {
  claimed.clear();
}

/**
 * The launcher's claim registry (saved rules, Fable round 1 change 5): the one every answerer
 * shares, its rules answerer included, so a card the user holds is never answered by a rule or by
 * any tab's edit grant. `null` without a paired launcher (then only this browser's claims hold).
 */
export type SharedClaim = (card: { readonly threadId: string; readonly requestId: string }, owner: "user" | "grant") => Promise<boolean>;

/** This browser's claim, then the launcher's: true only when both give the card to this tab's grant. */
export async function claimForGrantEverywhere(environmentId: string, threadId: string, requestId: string, shared: SharedClaim | null): Promise<boolean> {
  if (!claimForGrant(environmentId, requestId)) return false;
  if (shared === null) return true;
  return shared({ threadId, requestId }, "grant").catch(() => false);
}

/** The user is answering the card: here and at the launcher (never waited for, never refused). */
export function claimForUserEverywhere(environmentId: string, threadId: string, requestId: string, shared: SharedClaim | null): void {
  claimForUser(environmentId, requestId);
  void shared?.({ threadId, requestId }, "user").catch(() => false);
}
