// Each browser's own credential for the launcher API on this computer (docs/dev/control-api.md
// "Auth"). A pairing link's ticket (tickets.mjs) is swapped for a token that belongs to that one
// browser, so "Sign out others" and a row's Sign out end exactly that browser's access.
//
// <state>/control/browsers.json (0600, a lock around every read-modify-write), in the control dir
// Bots are denied. A token is `obb_<id>.<secret>` (32 random bytes); only the secret's SHA-256 is
// stored, compared in constant time. Each browser is bound to the Origin it redeemed from (none for
// a client without one), and every request must carry that Origin. `lastSeenAt` is written at most
// every 5 minutes; a browser unseen for 60 days opens nothing and is dropped, and past MAX_BROWSERS the least recently
// seen goes first.
//
// A signed-out browser's record moves to `ended` (its id, Origin and token hash, 30 days, at most
// MAX_BROWSERS): it opens nothing, and only lets the launcher prove to that browser that it was
// signed out when it asks (browserProof.mjs), so its page deletes what it kept.
//
// Before this file existed every browser held the one master token (token.mjs). The first start of
// a launcher with this file replaces the master token (`migrateSharedToken`): the old one is kept as
// `legacy`, by its hash, and only swaps itself for a browser's own token (`upgrade`) until
// LEGACY_MS has passed or "Sign out others" ends it. Every other route refuses it.
import * as crypto from "node:crypto";
import * as path from "node:path";

import { withLockSync } from "../lock.mjs";
import { ensureRoot, readManaged, writeManaged } from "./fsguard.mjs";

export const BROWSERS_FILE = "browsers.json";
const BROWSERS_LOCK = "browsers.lock";
export const MAX_BROWSERS = 256;
export const TOUCH_EVERY_MS = 5 * 60_000;
export const UNSEEN_DROP_MS = 60 * 24 * 3_600_000;
/** How long a browser paired before per-browser tokens may still swap the old shared token for its own. */
export const LEGACY_MS = 14 * 24 * 3_600_000;
/**
 * How long a signed-out browser that asks is still told so. After that it is one this launcher doesn't
 * know, like one unseen for 60 days: its page learns nothing here and, without a yes, nothing from the
 * server either, so it offers to connect again. What it kept goes after its own week (bot-web keptData.ts).
 */
export const ENDED_MS = 30 * 24 * 3_600_000;
export const BROWSER_ID = /^brw_[0-9a-f]{16}$/;
const TOKEN = /^obb_(brw_[0-9a-f]{16})\.([A-Za-z0-9_-]{43})$/;
const MAX_LABEL = 40;

/** The T3 pairing label of a browser's server session, so Settings joins the session to this record. */
export const browserSessionLabel = (id) => `bot-web:${id}`;

const sha256 = (text) => crypto.createHash("sha256").update(text).digest();
const hashHex = (text) => `sha256-${sha256(text).toString("hex")}`;
const sameHash = (stored, presented) => {
  if (typeof stored !== "string" || !stored.startsWith("sha256-") || typeof presented !== "string") return false;
  const a = Buffer.from(stored.slice(7), "hex");
  const b = sha256(presented);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const newBrowserId = (random = (n) => crypto.randomBytes(n)) => `brw_${random(8).toString("hex")}`;

/** "Chrome on Linux" from a User-Agent (a person tells two browsers apart by it, with when it signed in). */
export function browserLabel(agent) {
  const ua = typeof agent === "string" ? agent.slice(0, 512) : "";
  const browser = /Electron\//.test(ua) ? "OpenBots app" : /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : null;
  const label = browser && os ? `${browser} on ${os}` : (browser ?? os ?? "Browser");
  return Array.from(label).slice(0, MAX_LABEL).join("");
}

/** What a route may show of a browser: never its token hash. */
export function browserView(record, currentId = null) {
  return { id: record.id, label: record.label, createdAt: record.createdAt, lastSeenAt: record.lastSeenAt, origin: record.origin, current: record.id === currentId };
}

/** Whether a browser's token may be used on a request with this Origin (`undefined`: none). */
export const browserMayCall = (record, origin) => (origin ?? null) === record.origin;

const isRecord = (entry) => typeof entry?.id === "string" && BROWSER_ID.test(entry.id) && typeof entry.tokenHash === "string" && (entry.origin === null || typeof entry.origin === "string");

function decode(raw) {
  if (raw === null) return null;
  const parsed = JSON.parse(raw.toString("utf8"));
  const list = Array.isArray(parsed?.browsers) ? parsed.browsers : [];
  const legacy = parsed?.legacy;
  return {
    legacy: typeof legacy?.hash === "string" && typeof legacy.until === "string" ? { hash: legacy.hash, until: legacy.until } : null,
    browsers: list.filter(isRecord),
    ended: (Array.isArray(parsed?.ended) ? parsed.ended : []).filter((entry) => isRecord(entry) && typeof entry.endedAt === "string"),
  };
}

const EMPTY = Object.freeze({ legacy: null, browsers: [], ended: [] });

function readStore(controlDir) {
  try {
    return decode(readManaged(controlDir, [BROWSERS_FILE], { maxBytes: 512 * 1024 }));
  } catch {
    // Unreadable: no browser signs in (fail closed); the next write starts it again.
    return { ...EMPTY };
  }
}

const writeStore = (controlDir, store) => writeManaged(controlDir, [BROWSERS_FILE], `${JSON.stringify({ version: 1, legacy: store.legacy, browsers: store.browsers, ended: store.ended }, null, 2)}\n`, { mode: 0o600 });
const lockedStore = (controlDir, fn) => withLockSync(path.join(controlDir, BROWSERS_LOCK), fn);

/**
 * At start (token.mjs ensureControlToken): the first launcher with per-browser tokens replaces a
 * master token every browser may hold. `rotate()` writes the new master token. Idempotent: once
 * browsers.json exists it does nothing. `existing`: the master token found, or null on a fresh
 * install (nothing to carry over).
 */
export function migrateSharedToken(controlDir, { existing, rotate, now = () => Date.now() }) {
  ensureRoot(controlDir);
  return lockedStore(controlDir, () => {
    let present;
    try {
      present = readManaged(controlDir, [BROWSERS_FILE], { maxBytes: 512 * 1024 }) !== null;
    } catch {
      // There but unreadable (too big, not a plain file): migrated before; never rotate twice.
      present = true;
    }
    if (present) return false;
    const legacy = existing ? { hash: hashHex(existing), until: new Date(now() + LEGACY_MS).toISOString() } : null;
    // The record first: a crash between the two writes leaves the old token as legacy and the master as it was.
    writeStore(controlDir, { ...EMPTY, legacy });
    if (existing) rotate();
    return existing !== null && existing !== undefined;
  });
}

/** The browser registry. `controlDir`: where browsers.json lives; `now()` and `random(n)` for tests. */
export function createBrowsers({ controlDir, now = () => Date.now(), random = (n) => crypto.randomBytes(n) }) {
  ensureRoot(controlDir);
  const touched = new Map();
  const read = () => readStore(controlDir) ?? { ...EMPTY };
  const write = (store) => writeStore(controlDir, store);
  const locked = (fn) => lockedStore(controlDir, () => fn(read()));
  const iso = () => new Date(now()).toISOString();
  const legacyOpen = (store) => store.legacy !== null && Date.parse(store.legacy.until) > now();

  const seen = (entry) => Date.parse(entry.lastSeenAt ?? entry.createdAt) || 0;
  /** Seen in the last 60 days: an older record opens nothing, even before a write drops it. */
  const fresh = (entry) => seen(entry) >= now() - UNSEEN_DROP_MS;

  /** Drops browsers unseen for 60 days, and the least recently seen past `keep`. */
  const trimmed = (list, keep = MAX_BROWSERS) => {
    const live = list.filter(fresh);
    if (live.length <= keep) return live;
    const drop = new Set([...live].sort((a, b) => seen(a) - seen(b)).slice(0, live.length - keep));
    return live.filter((entry) => !drop.has(entry));
  };

  /** `list` with these browsers signed out now; the oldest go past 30 days or MAX_BROWSERS. */
  const endedWith = (list, gone) =>
    [...list.filter((entry) => Date.parse(entry.endedAt) > now() - ENDED_MS && !gone.some((other) => other.id === entry.id)), ...gone.map((entry) => ({ id: entry.id, origin: entry.origin, tokenHash: entry.tokenHash, endedAt: iso() }))].slice(-MAX_BROWSERS);

  function issue({ id = newBrowserId(random), label, origin, via }) {
    if (!BROWSER_ID.test(id)) throw new Error("a browser id is brw_ and 16 hex digits");
    const secret = random(32).toString("base64url");
    const record = { id, label: browserLabel(label), createdAt: iso(), lastSeenAt: iso(), origin: typeof origin === "string" ? origin : null, tokenHash: hashHex(secret), via };
    locked((store) => {
      // A ticket names its browser once (tickets.mjs): an id already here is never reused.
      const others = store.browsers.filter((entry) => entry.id !== id);
      write({ ...store, browsers: [...trimmed(others, MAX_BROWSERS - 1), record] });
    });
    return { browser: browserView(record, id), token: `obb_${id}.${secret}` };
  }

  return {
    /** A new browser's credential after a pairing link's ticket (`id`: the one the ticket named). */
    issue: ({ id, agent, origin }) => issue({ id, label: agent, origin, via: "link" }),
    /** The browser a bearer belongs to (its Origin is the caller's to check), or null. */
    authenticate(presented) {
      const match = typeof presented === "string" ? TOKEN.exec(presented) : null;
      if (match === null) return null;
      const [, id, secret] = match;
      const record = read().browsers.find((entry) => entry.id === id);
      if (!record || !fresh(record)) {
        sha256(secret);
        return null;
      }
      return sameHash(record.tokenHash, secret) ? record : null;
    },
    /**
     * What the browser `id` is answered with (browserProof.mjs), when `origin` is where it may call
     * from: `{ hash, ended }`, the SHA-256 (32 bytes) of its secret and whether it was signed out; else null.
     */
    secretOf(id, origin) {
      const store = read();
      const of = (list) => list.find((entry) => entry.id === id && browserMayCall(entry, origin));
      const live = of(store.browsers);
      const entry = live !== undefined && fresh(live) ? live : of(store.ended);
      if (entry === undefined) return null;
      const hash = Buffer.from(entry.tokenHash.replace(/^sha256-/, ""), "hex");
      return hash.length === 32 ? { hash, ended: entry !== live } : null;
    },
    /** Whether a `obb_<id>.…` bearer names a browser this registry has (for the rate limit's buckets). */
    knows(id) {
      return BROWSER_ID.test(id) && read().browsers.some((entry) => entry.id === id);
    },
    /** Whether `presented` is the old shared token while it may still be swapped. */
    isLegacy(presented) {
      const store = read();
      return legacyOpen(store) && sameHash(store.legacy.hash, presented);
    },
    /** The old shared token swapped for this browser's own (null when it isn't that token, or its time is over). */
    upgrade(presented, { agent, origin }) {
      const store = read();
      if (!legacyOpen(store) || !sameHash(store.legacy.hash, presented)) return null;
      return issue({ label: agent, origin, via: "upgrade" });
    },
    /** Notes that a browser was seen (written at most every TOUCH_EVERY_MS). */
    touch(id) {
      const last = touched.get(id) ?? 0;
      if (now() - last < TOUCH_EVERY_MS) return;
      touched.set(id, now());
      locked((store) => {
        const record = store.browsers.find((entry) => entry.id === id);
        if (!record) return;
        record.lastSeenAt = iso();
        write(store);
      });
    },
    list: (currentId = null) => trimmed(read().browsers).map((record) => browserView(record, currentId)),
    /** Removes one browser (its next call is a 401); returns its view, or null. */
    revoke(id) {
      if (typeof id !== "string" || !BROWSER_ID.test(id)) return null;
      return locked((store) => {
        const record = store.browsers.find((entry) => entry.id === id);
        if (!record) return null;
        write({ ...store, browsers: store.browsers.filter((entry) => entry.id !== id), ended: endedWith(store.ended, [record]) });
        touched.delete(id);
        return browserView(record);
      });
    },
    /** "Sign out others": every browser but `keepId` (null: every one), and the old shared token for good. */
    revokeOthers(keepId = null) {
      return locked((store) => {
        const gone = store.browsers.filter((entry) => entry.id !== keepId);
        write({ legacy: null, browsers: store.browsers.filter((entry) => entry.id === keepId), ended: endedWith(store.ended, gone) });
        for (const entry of gone) touched.delete(entry.id);
        return { revoked: gone.length, legacyEnded: store.legacy !== null };
      });
    },
    /** Until when the old shared token may still be swapped (ISO), or null. */
    legacyUntil() {
      const store = read();
      return legacyOpen(store) ? store.legacy.until : null;
    },
  };
}
