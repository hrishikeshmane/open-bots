// Who answers an approval card (saved rules, Fable round 1 change 5; the edit grant, §11k): one
// registry in the launcher, shared by its rules answerer and every bot-web tab (through the control
// API). A card the user has on screen is the user's: bot-web claims it while it shows (owner
// `user`, renewed), and then neither the rules answerer nor a tab's session edit grant answers it.
// The answerers claim before they answer (`rule`, `grant`), so they never answer one card twice or
// race each other. In memory: a launcher restart restarts T3 too, and every card with it.
//
// Phones (phase C, saved rules §16): a phone answers cards with its device token, so its claims go
// through the same route (`approve` scope). Each claim records who made it (`by`: "computer" or
// the device id): only that claimant renews or releases it, so one device can't let go of a card
// another has on screen. A phone's Deny that loses the race to a rule is then caught on the phone
// as on the computer (bot-web suspendRuleThatBeatDeny).

/** A claim lasts this long unless renewed (bot-web renews while the card is on screen). */
export const CLAIM_MS = 2 * 60_000;
export const CLAIM_OWNERS = Object.freeze(["user", "grant", "rule"]);
const MAX_CLAIMS = 10_000;

export const claimKey = (threadId, requestId) => `${threadId}\u0000${requestId}`;

export function createClaims({ now = () => Date.now() } = {}) {
  const claims = new Map();
  const fresh = (entry) => entry !== undefined && entry.until > now();
  const sweep = () => {
    for (const [key, entry] of claims) if (!fresh(entry)) claims.delete(key);
  };
  return {
    /**
     * Claims a card for `owner`: true when it is now theirs (free, expired, or already theirs:
     * renewed). The user's claim always succeeds: their click is never refused here (T3 takes the
     * first answer that reaches it). An answerer's claim fails while anyone else holds the card.
     */
    claim(threadId, requestId, owner, { ms = CLAIM_MS, by = "computer" } = {}) {
      if (!CLAIM_OWNERS.includes(owner)) throw new Error(`unknown claim owner ${String(owner)}`);
      if (typeof threadId !== "string" || typeof requestId !== "string" || threadId === "" || requestId === "") return false;
      const key = claimKey(threadId, requestId);
      const current = claims.get(key);
      if (owner !== "user" && fresh(current) && (current.owner !== owner || current.by !== by)) return false;
      if (claims.size >= MAX_CLAIMS) sweep();
      if (claims.size >= MAX_CLAIMS && !claims.has(key)) return owner === "user";
      claims.set(key, { owner, by, until: now() + ms });
      return true;
    },
    /** Who made the current claim ("computer", a device id), or null. */
    claimant(threadId, requestId) {
      const entry = claims.get(claimKey(threadId, requestId));
      return fresh(entry) ? entry.by : null;
    },
    /** Who holds the card now (null: nobody). */
    holder(threadId, requestId) {
      const entry = claims.get(claimKey(threadId, requestId));
      return fresh(entry) ? entry.owner : null;
    },
    /** Lets go of a card (only the holder, and only its claimant, can). */
    release(threadId, requestId, owner, { by = "computer" } = {}) {
      const key = claimKey(threadId, requestId);
      const entry = claims.get(key);
      if (entry?.owner === owner && entry.by === by) claims.delete(key);
    },
    size: () => claims.size,
  };
}
