// One-time pairing tickets (security finding P1-2). A pairing link opened in a browser rides in
// that browser's argv (`xdg-open <link>`, ssh, …), which any local user can read in
// /proc/<pid>/cmdline, so the link never carries the master control token: it carries a ticket
// that the web app swaps for a token of its own once (`POST /v1/pairing/redeem`, browsers.mjs),
// within a minute. Each ticket names the browser it will sign in (`browserId`), so the server
// pairing minted beside it carries the same name (browsers.mjs browserSessionLabel).
// Memory only: a restart voids every ticket (the link then says to open a new one).
import { createHash, randomBytes } from "node:crypto";

import { newBrowserId } from "./browsers.mjs";

/** A ticket works this long after it was minted. */
export const TICKET_TTL_MS = 60_000;
/** A used or expired ticket is remembered this long, so a late try says "used"/"expired", not "wrong". */
const REMEMBER_MS = 15 * 60_000;
/** Open tickets at most (the oldest go first). */
const MAX_TICKETS = 200;
/** `obt_` and 43 base64url characters (32 random bytes). */
export const TICKET_PATTERN = /^obt_[A-Za-z0-9_-]{43}$/;

/** Why a ticket was refused, in the web app's words (it adds the command to run). */
export const TICKET_REFUSALS = Object.freeze({
  ticket_used: "This pairing link was already used.",
  ticket_expired: "This pairing link has expired (it works for one minute).",
  bad_ticket: "This pairing link is not valid here (it may be from before a restart).",
});

const digest = (ticket) => createHash("sha256").update(ticket).digest("base64url");

/** `now`: the clock (tests pass a fake one). */
export function createTickets({ now = Date.now, ttlMs = TICKET_TTL_MS } = {}) {
  /** sha256(ticket) → { expiresAt, usedAt, browserId } (never the ticket itself). */
  const tickets = new Map();
  const prune = (at) => {
    for (const [key, entry] of tickets) if (at - entry.expiresAt > REMEMBER_MS) tickets.delete(key);
    while (tickets.size >= MAX_TICKETS) tickets.delete(tickets.keys().next().value);
  };
  return {
    /** A fresh ticket: `{ ticket, expiresAt, browserId }` (ISO; the browser it will sign in). */
    mint() {
      const at = now();
      prune(at);
      const ticket = `obt_${randomBytes(32).toString("base64url")}`;
      const expiresAt = at + ttlMs;
      const browserId = newBrowserId();
      tickets.set(digest(ticket), { expiresAt, usedAt: null, browserId });
      return { ticket, expiresAt: new Date(expiresAt).toISOString(), browserId };
    },
    /** `{ ok: true, browserId }` once per ticket, within its minute; else `{ ok: false, code }` (TICKET_REFUSALS). */
    redeem(ticket) {
      const at = now();
      if (typeof ticket !== "string" || !TICKET_PATTERN.test(ticket)) return { ok: false, code: "bad_ticket" };
      const entry = tickets.get(digest(ticket));
      if (entry === undefined) return { ok: false, code: "bad_ticket" };
      if (entry.usedAt !== null) return { ok: false, code: "ticket_used" };
      if (at >= entry.expiresAt) return { ok: false, code: "ticket_expired" };
      entry.usedAt = at;
      return { ok: true, browserId: entry.browserId };
    },
    /** Sign out others: a link nobody used yet signs nobody in any more (as an expired one). */
    voidAll() {
      const at = now();
      for (const entry of tickets.values()) if (entry.usedAt === null && entry.expiresAt > at) entry.expiresAt = at;
    },
    /** Whether a ticket could still be redeemed. */
    open(ticket) {
      const entry = tickets.get(digest(ticket));
      return entry !== undefined && entry.usedAt === null && now() < entry.expiresAt;
    },
  };
}
