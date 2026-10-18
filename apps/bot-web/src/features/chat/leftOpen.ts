/**
 * Requests T3 left pending on a run that already ended (the adapter's `requests[].leftOpen`: a
 * Stop from the roster or T3 web, a provider that crashed) are closed in T3 once, by whichever chat
 * view sees them first: T3 refuses snooze, resume and usage-limit recovery while one is pending, and
 * its own web shows it as a live card. The chat already reads them as closed.
 *
 * Once per request: across renders and chat views (this module's set) and across tabs (a claim in
 * localStorage). A claim expires, so a tab opened later tries again if the first answer didn't take.
 */
const CLAIM_PREFIX = "openbots.leftOpen.";
const CLAIM_MS = 10 * 60_000;

const attempted = new Set<string>();

/** A claim made in the last ten minutes. One dated in the future (the clock was set back) is stale, or it would hold the request forever. */
const fresh = (claimed: number, nowMs: number) => Number.isFinite(claimed) && claimed > 0 && claimed <= nowMs && nowMs - claimed < CLAIM_MS;

type ClaimStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

function browserStorage(): ClaimStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * True when this tab should send the `cancel` for this request now (and records that it does);
 * false when it already did, or another tab claimed it in the last ten minutes.
 */
export function claimLeftOpen(environmentId: string, requestId: string, nowMs: number = Date.now(), storage: ClaimStorage | null = browserStorage()): boolean {
  const key = `${environmentId}:${requestId}`;
  if (attempted.has(key)) return false;
  attempted.add(key);
  if (storage === null) return true;
  try {
    if (fresh(Number(storage.getItem(`${CLAIM_PREFIX}${key}`)), nowMs)) return false;
    // Old claims go (one key per request ever left open: few, but never kept forever).
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const other = storage.key(index);
      if (other?.startsWith(CLAIM_PREFIX) && !fresh(Number(storage.getItem(other)), nowMs)) storage.removeItem(other);
    }
    storage.setItem(`${CLAIM_PREFIX}${key}`, String(nowMs));
  } catch {
    // Storage full or blocked: this tab's set still keeps it to one try here.
  }
  return true;
}

/** The left-open request ids of a chat, as one stable string (an effect dependency). */
export function leftOpenKey(requests: ReadonlyArray<{ readonly id: string; readonly leftOpen?: boolean }>): string {
  return requests.flatMap((request) => (request.leftOpen === true ? [request.id] : [])).join("\n");
}

/** Tests only: forget this tab's attempts. */
export function resetLeftOpenClaims(): void {
  attempted.clear();
}
