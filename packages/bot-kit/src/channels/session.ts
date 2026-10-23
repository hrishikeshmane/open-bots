/**
 * The channel session (docs/hld/channels.md §3.4, posture): a matching member id proves the
 * account, not the device, so each surface has a session that ends after an idle limit and a hard
 * maximum. While it is off, the owner's messages wait (`held`: nothing runs) and the bot answers
 * once with a "Tap to continue" link. The link is not a credential: it opens the app, which
 * re-arms only with the bearer that device already holds. Defaults by profile, both configurable;
 * "Never expire" is an explicit choice of the full profile, never the locked-down default.
 * Pure: the launcher's host keeps `session.json` and signs the links (HMAC with its own key).
 */

import { isoOf } from "./time.ts";
export type SlackProfile = "locked-down" | "full";

export interface SessionLimits {
  readonly idleMs: number;
  readonly maxMs: number;
  /** The full profile's "Never expire". */
  readonly never: boolean;
}

export const SESSION_DEFAULTS: Readonly<Record<SlackProfile, SessionLimits>> = Object.freeze({
  "locked-down": Object.freeze({ idleMs: 15 * 60_000, maxMs: 2 * 60 * 60_000, never: false }),
  full: Object.freeze({ idleMs: 12 * 60 * 60_000, maxMs: 7 * 24 * 60 * 60_000, never: false }),
});

/** The bounds a limit may be set to (a minute to 30 days; idle never above the max). */
export const SESSION_MIN_MS = 60_000;
export const SESSION_MAX_MS = 30 * 24 * 60 * 60_000;
/** A continue link's life. */
export const LINK_TTL_MS = 10 * 60_000;

export interface SessionRecord {
  /** When the owner last armed it (pairing, a link, Continue in Settings), or null: never. */
  readonly armedAt: string | null;
  /** The owner's last message that ran while it was armed. */
  readonly lastActiveAt: string | null;
}

export type SessionReason = "idle" | "max" | "new";

export interface SessionStatus {
  readonly armed: boolean;
  /** Why it is off (null while armed): idle too long, past the max, or never armed. */
  readonly reason: SessionReason | null;
  /** When it ends while armed (null: never, or off). */
  readonly expiresAt: string | null;
}

/** Limits as asked (a patch over the current ones), checked: `{ ok, value }` or `{ ok: false, error, code }`. */
export function checkSessionLimits(current: SessionLimits, patch: Partial<SessionLimits>, profile: SlackProfile, { minMs = SESSION_MIN_MS }: { readonly minMs?: number } = {}): { readonly ok: true; readonly value: SessionLimits } | { readonly ok: false; readonly error: string; readonly code: string } {
  const next = { ...current, ...patch };
  if (!Number.isInteger(next.idleMs) || !Number.isInteger(next.maxMs) || typeof next.never !== "boolean") return { ok: false, error: "idleMs and maxMs are whole milliseconds, never a true or false", code: "bad_session" };
  // `minMs`: a minute, except a dev launcher's QA clock (test config only: seconds).
  if (next.idleMs < minMs || next.maxMs < minMs || next.idleMs > SESSION_MAX_MS || next.maxMs > SESSION_MAX_MS) return { ok: false, error: "session limits are between a minute and 30 days", code: "bad_session" };
  if (next.idleMs > next.maxMs) return { ok: false, error: "the idle limit can't be longer than the maximum", code: "bad_session" };
  if (next.never && profile === "locked-down") return { ok: false, error: "the workspace-approved profile always asks again; Never expire is for the full profile", code: "never_locked_down" };
  return { ok: true, value: next };
}

/** The session at `nowMs`. */
export function sessionStatus(record: SessionRecord | null, limits: SessionLimits, nowMs: number): SessionStatus {
  const armedAt = Date.parse(record?.armedAt ?? "");
  if (!Number.isFinite(armedAt)) return { armed: false, reason: "new", expiresAt: null };
  // Armed "in the future" (the clock stepped back, or a hand-edited file): never armed, else the
  // session would hold until that time plus the max.
  if (armedAt > nowMs + 60_000) return { armed: false, reason: "max", expiresAt: null };
  if (limits.never) return { armed: true, reason: null, expiresAt: null };
  const active = Math.max(armedAt, Date.parse(record?.lastActiveAt ?? "") || 0);
  const maxEnd = armedAt + limits.maxMs;
  const idleEnd = active + limits.idleMs;
  if (nowMs >= maxEnd) return { armed: false, reason: "max", expiresAt: null };
  if (nowMs >= idleEnd) return { armed: false, reason: "idle", expiresAt: null };
  return { armed: true, reason: null, expiresAt: isoOf(Math.min(maxEnd, idleEnd)) };
}

/** What a continue link signs: surface, principal, nonce and expiry, one string (the HMAC's input). */
export function linkMessage(input: { readonly surface: string; readonly principalKey: string; readonly nonce: string; readonly expiresAt: number }): string {
  return ["openbots-continue-v1", input.surface, input.principalKey, input.nonce, String(input.expiresAt)].join("|");
}

/** A continue link's `s=` value: `<surface>.<nonce>.<expiresAt base 36>.<signature hex>`. */
export function encodeLink(input: { readonly surface: string; readonly nonce: string; readonly expiresAt: number; readonly signature: string }): string {
  return `${input.surface}.${input.nonce}.${input.expiresAt.toString(36)}.${input.signature}`;
}

/** The parts of an `s=` value, or null when it isn't one. */
export function decodeLink(value: unknown): { readonly surface: string; readonly nonce: string; readonly expiresAt: number; readonly signature: string } | null {
  if (typeof value !== "string" || value.length > 200) return null;
  const match = /^(slack|telegram)\.([0-9a-f]{32})\.([0-9a-z]{1,12})\.([0-9a-f]{64})$/u.exec(value);
  if (match === null) return null;
  const expiresAt = Number.parseInt(match[3]!, 36);
  return Number.isSafeInteger(expiresAt) ? { surface: match[1]!, nonce: match[2]!, expiresAt, signature: match[4]! } : null;
}

/** "Ask again after 15 min idle, and every 2 hours" (Settings' line). */
export function sessionLimitsText(limits: SessionLimits): string {
  if (limits.never) return "Never asks again";
  return `Ask again after ${durationText(limits.idleMs)} idle, and every ${durationText(limits.maxMs)}`;
}

/** 90 s → "2 min", 2 h → "2 hours", 7 d → "7 days". */
export function durationText(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return hours === 1 ? "1 hour" : `${hours} hours`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}
