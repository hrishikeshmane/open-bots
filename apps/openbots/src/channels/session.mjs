// The channel session, the launcher's side (docs/hld/channels.md §3.4; the clock is bot-kit
// channels `session`): session.json (the host's), the continue links and their check. A link is
// `HMAC(link-key, surface | principalKey | nonce | expiresAt)`, 10 minutes, one use, bound to the
// owner it was made for (a re-pair voids it). It is NOT a credential: the continue page re-arms
// only through `POST /v1/channels/:surface/session` with the bearer its device already holds (the
// route's auth), so a link opened in a browser that holds no OpenBots pairing re-arms nothing.
import * as crypto from "node:crypto";

import { GuardError } from "../control/fsguard.mjs";
import { linkKey, readChannelsJson, writeChannelsJson } from "./config.mjs";
import { loadChannelsKit } from "./kit.mjs";
import { principalKeyOf } from "./principals.mjs";

export const SESSION_FILE = "session.json";
/** Links kept (used or not) per surface: older ones go. */
const KEEP_LINKS = 50;

export function readSession(paths, surface = "slack") {
  const stored = readChannelsJson(paths, [SESSION_FILE])?.[surface] ?? null;
  return { armedAt: stored?.armedAt ?? null, lastActiveAt: stored?.lastActiveAt ?? null, principalKey: stored?.principalKey ?? null, links: Array.isArray(stored?.links) ? stored.links : [], linkPostedAt: stored?.linkPostedAt ?? null };
}

export function writeSession(paths, surface, session) {
  const stored = readChannelsJson(paths, [SESSION_FILE]) ?? {};
  writeChannelsJson(paths, [SESSION_FILE], { ...stored, version: 1, [surface]: { ...session, links: session.links.slice(-KEEP_LINKS) } });
}

/** The session's status for `principal` (a session armed for another owner is off). */
export async function sessionFor(paths, surface, principal, limits, nowMs = Date.now()) {
  const kit = await loadChannelsKit();
  const session = readSession(paths, surface);
  const record = principal !== null && session.principalKey === principalKeyOf(principal) ? session : null;
  return { ...kit.sessionStatus(record, limits, nowMs), armedAt: record?.armedAt ?? null, lastActiveAt: record?.lastActiveAt ?? null };
}

/** Arms the session for `principal` now (pairing, a link, Continue in Settings); every link still unused is voided. */
export function armSession(paths, surface, principal, nowMs = Date.now()) {
  const session = readSession(paths, surface);
  const at = new Date(nowMs).toISOString();
  const links = session.links.map((link) => (link.usedAt === null ? { ...link, usedAt: at, voided: true } : link));
  writeSession(paths, surface, { ...session, links, armedAt: at, lastActiveAt: at, principalKey: principalKeyOf(principal), linkPostedAt: null });
}

/** The owner's message ran while armed: the idle clock starts again. */
export function touchSession(paths, surface, nowMs = Date.now()) {
  const session = readSession(paths, surface);
  if (session.armedAt === null) return;
  writeSession(paths, surface, { ...session, lastActiveAt: new Date(nowMs).toISOString() });
}

const sign = (key, message) => crypto.createHmac("sha256", key).update(message).digest("hex");

/** A new continue link's `s=` value for `principal` (recorded unused). */
export async function mintLink(paths, surface, principal, nowMs = Date.now()) {
  const kit = await loadChannelsKit();
  const nonce = crypto.randomBytes(16).toString("hex");
  const expiresAt = nowMs + kit.LINK_TTL_MS;
  const signature = sign(linkKey(paths), kit.linkMessage({ surface, principalKey: principalKeyOf(principal), nonce, expiresAt }));
  const session = readSession(paths, surface);
  writeSession(paths, surface, { ...session, links: [...session.links, { nonce, expiresAt, usedAt: null }], linkPostedAt: new Date(nowMs).toISOString() });
  return kit.encodeLink({ surface, nonce, expiresAt, signature });
}

/**
 * Checks a link for `principal` without spending it (the continue page lists what waits first):
 * throws GuardError 400 `bad_link` when it isn't one, is for another surface or owner, was used or
 * voided, or expired. Constant-time signature compare. Returns its nonce.
 */
export async function checkLink(paths, surface, value, principal, nowMs = Date.now()) {
  const kit = await loadChannelsKit();
  const parts = kit.decodeLink(value);
  const bad = () => new GuardError(400, "This link has expired or was used.", "bad_link");
  if (parts === null || parts.surface !== surface || principal === null) throw bad();
  const expected = Buffer.from(sign(linkKey(paths), kit.linkMessage({ surface, principalKey: principalKeyOf(principal), nonce: parts.nonce, expiresAt: parts.expiresAt })), "hex");
  const given = Buffer.from(parts.signature, "hex");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw bad();
  if (nowMs >= parts.expiresAt) throw bad();
  const entry = readSession(paths, surface).links.find((link) => link.nonce === parts.nonce);
  if (entry === undefined || entry.usedAt !== null) throw bad();
  return parts.nonce;
}

/** Checks a link (checkLink) and spends it. */
export async function spendLink(paths, surface, value, principal, nowMs = Date.now()) {
  const nonce = await checkLink(paths, surface, value, principal, nowMs);
  const session = readSession(paths, surface);
  writeSession(paths, surface, { ...session, links: session.links.map((link) => (link.nonce === nonce ? { ...link, usedAt: new Date(nowMs).toISOString() } : link)) });
}
