// "Connect this browser" without a terminal (docs/dev/control-api.md, browser requests): an unpaired
// browser on this computer asks the launcher for a short code and shows it; the owner types that
// code where OpenBots is already signed in on the computer (the OpenBots app's window, another
// connected browser); only then can the asking browser collect a pairing link, once.
//
// Who can do what, and why it holds:
//   - Asking needs no credential, so anyone who can reach 127.0.0.1 can ask: a page on another site
//     is stopped by the Origin check (server.mjs), a rebinding page by the Host check, but another
//     local program can forge both. So an ask grants nothing by itself.
//   - Approving needs the master token on a local request (`device:mint`): never a phone, never a
//     remote request. The code is typed, not compared and clicked, so a request nobody on this
//     screen made can't be approved by a stray click; a code that matches no waiting request counts
//     as a wrong try, and MAX_WRONG of them void every waiting request.
//   - Collecting needs the request's secret, which only its asker got, and the Origin it asked from.
//     The link (a 2-minute server pairing code and a 60-second launcher ticket, tickets.mjs) is
//     minted only then, and the request is gone after one collection.
// Memory only: a restart voids every request. Codes and secrets are kept as SHA-256 only.
import * as crypto from "node:crypto";

/** A request works this long after it was made. */
export const REQUEST_TTL_MS = 5 * 60_000;
/** After an approval, the asking browser has at least this long to collect its link. */
export const COLLECT_AFTER_APPROVAL_MS = 60_000;
/** Waiting requests at most: the next ask is refused until one ends. */
export const MAX_WAITING = 3;
/** Asks a minute, in total (every peer is loopback, so per-peer limits are impossible). */
export const ASKS_PER_MINUTE = 10;
/** Wrong codes typed on the computer before every waiting request is void. */
export const MAX_WRONG = 5;
/** An ended request is remembered this long, so a late collect says "expired" or "declined", not "unknown". */
const REMEMBER_MS = 15 * 60_000;
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_LENGTH = 6;
const ID = /^opr_[0-9a-f]{16}$/;
const SECRET = /^oprs_[A-Za-z0-9_-]{43}$/;

const sha256 = (text) => crypto.createHash("sha256").update(text).digest();
const same = (stored, presented) => {
  const other = sha256(presented);
  return stored.length === other.length && crypto.timingSafeEqual(stored, other);
};

/** A code as typed (any case, spaces, dashes, the look-alikes O, I and L) in its canonical form, or null. */
export function normalizeRequestCode(value) {
  if (typeof value !== "string" || value.length > 24) return null;
  const text = value.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return text.length === CODE_LENGTH && [...text].every((char) => CROCKFORD.includes(char)) ? text : null;
}

/** "K7Q-2M4": how the browser shows it. */
export const formatRequestCode = (code) => `${code.slice(0, 3)}-${code.slice(3)}`;

/**
 * What the computer shows about an asking browser, from its User-Agent ("Chrome on macOS"). A
 * hint only: any local program can send any User-Agent, which is why the code is what counts.
 */
export function browserLabel(userAgent) {
  const ua = String(userAgent ?? "");
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const system = /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : null;
  if (browser === null) return "A browser";
  return system === null ? browser : `${browser} on ${system}`;
}

/** The registry. `now()` and `random(n)` for tests. */
export function createPairingRequests({ now = () => Date.now(), random = (n) => crypto.randomBytes(n) } = {}) {
  /** id → { id, secretHash, codeHash, origin, agent, createdAt, expiresAt, state: waiting | approved | declined | expired, endedAt } */
  const requests = new Map();
  const asks = [];
  let wrong = 0;

  const settle = (at) => {
    for (const [id, entry] of requests) {
      if ((entry.state === "waiting" || entry.state === "approved") && at >= entry.expiresAt) Object.assign(entry, { state: "expired", endedAt: at });
      if (entry.endedAt !== null && at - entry.endedAt > REMEMBER_MS) requests.delete(id);
    }
  };
  const waiting = (at) => {
    settle(at);
    return [...requests.values()].filter((entry) => entry.state === "waiting");
  };
  const view = (entry) => ({ id: entry.id, origin: entry.origin, agent: entry.agent, createdAt: new Date(entry.createdAt).toISOString(), expiresAt: new Date(entry.expiresAt).toISOString() });

  return {
    /** A browser asks: `{ ok: true, value: { id, secret, code, expiresAt } }`, or `{ ok: false, code }` (`rate_limited`, `too_many`). */
    open({ origin, agent }) {
      const at = now();
      while (asks.length > 0 && at - asks[0] > 60_000) asks.shift();
      if (asks.length >= ASKS_PER_MINUTE) return { ok: false, code: "rate_limited" };
      // A full queue gives its oldest place to the new ask: nothing that only asks can keep the owner's browser out, and the typed code still names which browser gets in.
      const queued = waiting(at);
      for (const oldest of queued.slice(0, Math.max(0, queued.length - MAX_WAITING + 1))) Object.assign(oldest, { state: "expired", endedAt: at });
      asks.push(at);
      const id = `opr_${random(8).toString("hex")}`;
      const secret = `oprs_${random(32).toString("base64url")}`;
      const code = Array.from(random(CODE_LENGTH), (byte) => CROCKFORD[byte & 31]).join("");
      const entry = { id, secretHash: sha256(secret), codeHash: sha256(code), origin, agent: browserLabel(agent), createdAt: at, expiresAt: at + REQUEST_TTL_MS, state: "waiting", endedAt: null };
      requests.set(id, entry);
      return { ok: true, value: { id, secret, code: formatRequestCode(code), expiresAt: new Date(entry.expiresAt).toISOString() } };
    },
    /** The waiting requests, for the computer's prompt (never a code or a secret). */
    waiting() {
      return waiting(now()).map(view);
    },
    /**
     * The owner typed `code` on the computer: `{ ok: true, request }` for the waiting request it
     * names; else `{ ok: false, code: "bad_code" }`, and after MAX_WRONG of those every waiting
     * request is void (`codes_voided`).
     */
    approve(typed) {
      const at = now();
      const code = normalizeRequestCode(typed);
      const match = code === null ? undefined : waiting(at).find((entry) => same(entry.codeHash, code));
      if (match === undefined) {
        wrong += 1;
        if (wrong < MAX_WRONG) return { ok: false, code: "bad_code" };
        wrong = 0;
        for (const entry of waiting(at)) Object.assign(entry, { state: "declined", endedAt: at });
        return { ok: false, code: "codes_voided" };
      }
      wrong = 0;
      Object.assign(match, { state: "approved", expiresAt: Math.max(match.expiresAt, at + COLLECT_AFTER_APPROVAL_MS) });
      return { ok: true, request: view(match) };
    },
    /** "Not now" on the computer: every waiting request is declined. How many. */
    declineAll() {
      const at = now();
      const list = waiting(at);
      for (const entry of list) Object.assign(entry, { state: "declined", endedAt: at });
      return list.length;
    },
    /**
     * The asking browser collects: `{ state: "waiting" }`, `{ state: "approved", done }` (call
     * `done()` once its link was made, which ends the request), or `{ state: "refused", code }`:
     * `request_unknown` (no such request, another secret or another Origin), `request_expired`,
     * `request_declined`.
     */
    collect({ id, secret, origin }) {
      const at = now();
      settle(at);
      const entry = typeof id === "string" && ID.test(id) ? requests.get(id) : undefined;
      if (entry === undefined || typeof secret !== "string" || !SECRET.test(secret) || !same(entry.secretHash, secret) || entry.origin !== origin) return { state: "refused", code: "request_unknown" };
      if (entry.state === "waiting") return { state: "waiting", expiresAt: new Date(entry.expiresAt).toISOString() };
      if (entry.state === "approved") return { state: "approved", done: () => Object.assign(entry, { state: "collected", endedAt: now() }) };
      if (entry.state === "declined") return { state: "refused", code: "request_declined" };
      return { state: "refused", code: entry.state === "collected" ? "request_unknown" : "request_expired" };
    },
  };
}

/** Why an ask or a collect was refused, in plain words (the web app says them as they are). */
export const REQUEST_REFUSALS = Object.freeze({
  rate_limited: "Too many browsers asked in the last minute. Wait a minute, then try again.",
  too_many: "Other browsers are already waiting to connect. Wait a few minutes, then try again.",
  request_unknown: "This request isn't known here any more. Ask for a new code.",
  request_expired: "This code ran out. Ask for a new one.",
  request_declined: "OpenBots on this computer said no to this browser.",
  bad_code: "That code doesn't match a browser that's asking. Check it and type it again.",
  codes_voided: "Too many wrong codes, so every waiting browser has to ask again.",
});
