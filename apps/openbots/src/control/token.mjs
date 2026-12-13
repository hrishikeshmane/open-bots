// The control API's bearer token and allowed browser origins.
//
// The token is minted on the first `openbots start` and kept in
// <state>/control/token (0600) so it survives restarts. It is this computer's own credential, for
// the CLI and scripts that can read the file: no browser gets it. A browser holds a token of its own
// (browsers.mjs), from a pairing link's ticket. The first start with per-browser tokens replaces a
// master token that browsers may hold (browsers.mjs migrateSharedToken). Rotate it by deleting the
// file and restarting.
import * as crypto from "node:crypto";
import * as path from "node:path";

import { withLockSync } from "../lock.mjs";
import { migrateSharedToken } from "./browsers.mjs";
import { ensureRoot, readManaged, writeManaged } from "./fsguard.mjs";

const TOKEN_FILE = "token";
const ORIGINS_FILE = "origins.json";
/** Held around every read-modify-write of origins.json (`start`, `pair`, `pair --forget-origin` may race). */
const ORIGINS_LOCK = "origins.lock";
const MAX_ORIGINS = 64;

export function readControlToken(controlDir) {
  ensureRoot(controlDir);
  const raw = readManaged(controlDir, [TOKEN_FILE], { maxBytes: 1024 });
  const token = raw?.toString("utf8").trim() ?? "";
  return token.length >= 32 ? token : null;
}

const writeToken = (controlDir) => {
  const token = crypto.randomBytes(32).toString("base64url");
  writeManaged(controlDir, [TOKEN_FILE], `${token}\n`, { mode: 0o600 });
  return token;
};

/**
 * The existing token, or a new 256-bit one. The first time per-browser tokens exist, a token from
 * before them (which every paired browser held) becomes the old shared token and a new one replaces it.
 */
export function ensureControlToken(controlDir, { now } = {}) {
  const existing = readControlToken(controlDir);
  migrateSharedToken(controlDir, { existing, rotate: () => writeToken(controlDir), ...(now ? { now } : {}) });
  return readControlToken(controlDir) ?? writeToken(controlDir);
}

/** Constant-time comparison of a presented bearer against the expected token. */
export function tokenMatches(expected, presented) {
  if (typeof expected !== "string" || typeof presented !== "string" || expected.length === 0) return false;
  const a = crypto.createHash("sha256").update(expected).digest();
  const b = crypto.createHash("sha256").update(presented).digest();
  return crypto.timingSafeEqual(a, b);
}

const ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/;

/** Every string entry of origins.json, loopback or not (the API only ever honours loopback ones). */
export function readOriginEntries(controlDir) {
  try {
    const raw = readManaged(controlDir, [ORIGINS_FILE], { maxBytes: 64 * 1024 });
    const parsed = raw === null ? null : JSON.parse(raw.toString("utf8"));
    return Array.isArray(parsed?.origins) ? parsed.origins.filter((origin) => typeof origin === "string") : [];
  } catch {
    return [];
  }
}

export function readAllowedOrigins(controlDir) {
  return readOriginEntries(controlDir).filter((origin) => ORIGIN.test(origin));
}

/** `fn` while holding the origins lock, so two writers never lose each other's entries. */
function withOriginsLock(controlDir, fn) {
  ensureRoot(controlDir);
  return withLockSync(path.join(controlDir, ORIGINS_LOCK), fn);
}

/**
 * Allows bot-web on these loopback origins to call the API (CORS). Called by
 * `openbots start` (its own web port) and `openbots pair --web-port N`: only a
 * local user who can run the launcher can add one.
 */
export function addAllowedOrigins(controlDir, origins) {
  const valid = origins.filter((origin) => ORIGIN.test(origin));
  return withOriginsLock(controlDir, () => {
    const merged = [...new Set([...valid, ...readAllowedOrigins(controlDir)])].slice(0, MAX_ORIGINS);
    writeManaged(controlDir, [ORIGINS_FILE], `${JSON.stringify({ origins: merged }, null, 2)}\n`, { mode: 0o600 });
    return merged;
  });
}

/**
 * Stops allowing these origins (`openbots pair --forget-origin`): what a QA run's
 * `pair --web-port N` left behind, or any exact entry. The running API reads origins.json on
 * every request, so it takes effect at once. Other entries stay as they are. Returns what was
 * removed and what stays; `guard(removed)` may throw (before anything is written).
 */
export function removeAllowedOrigins(controlDir, origins, guard = () => {}) {
  return withOriginsLock(controlDir, () => {
    const current = readOriginEntries(controlDir);
    const drop = new Set(origins);
    const removed = current.filter((origin) => drop.has(origin));
    const remaining = current.filter((origin) => !drop.has(origin));
    guard(removed);
    if (removed.length > 0) writeManaged(controlDir, [ORIGINS_FILE], `${JSON.stringify({ origins: remaining }, null, 2)}\n`, { mode: 0o600 });
    return { removed, remaining };
  });
}
