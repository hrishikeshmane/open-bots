/**
 * Pairing a channel with its owner (docs/hld/channels.md §3.4). The app issues the code and the
 * owner DMs it to the bot: sending it proves the account holder sees the app. A matching DM makes
 * a candidate `{ teamId, userId, convId }`; nothing binds until the owner confirms it in the app.
 * A code lives 10 minutes and is used once; 5 wrong codes burn it (Telegram: 5 per sender, so a
 * stranger's guesses can't lock the owner out; 25 in all burn it). A right code from a second
 * account while a candidate waits makes the pairing contested: nothing can be confirmed, the app
 * starts over with a new code (security review M2, R1). Strangers get silence (the
 * gateway never answers anyone; a wrong code is only counted here). Pure: the launcher's host keeps
 * the state (`pairing.json`, its one writer) and makes the random bytes.
 */

import { isoOf } from "./time.ts";

export const PAIRING_TTL_MS = 10 * 60_000;
export const MAX_WRONG_CODES = 5;
/** Per-sender counting (Telegram): every sender gets MAX_WRONG_CODES; this many wrong codes in all burn the code. */
export const MAX_WRONG_CODES_TOTAL = 25;
export const CODE_DIGITS = 6;

export interface PairingCandidate {
  readonly teamId: string;
  /** The Enterprise Grid organization it came through, when any. */
  readonly enterpriseId?: string | null;
  readonly teamName: string | null;
  readonly userId: string;
  readonly convId: string;
  readonly at: string;
  /** Telegram: the sender's `@username`, beside the numeric id on the confirm card (Slack never resolves a name). */
  readonly userName?: string | null;
}

/** The stored pairing of one surface (`pairing.json`, the code's salted hash only), or null when none was started. */
export interface PairingState {
  readonly state: "open" | "candidate" | "burned" | "contested";
  /** sha256 hex of `salt + code`: the gateway compares; the code itself is shown once (the POST's answer) and never stored. */
  readonly codeHash: string;
  readonly salt: string;
  readonly expiresAt: string;
  /** Wrong codes so far. */
  readonly attempts: number;
  /** Per-sender counting: wrong codes by sender id (a sender at MAX_WRONG_CODES counts no more, right or wrong). */
  readonly attemptsBy?: Readonly<Record<string, number>>;
  readonly candidate: PairingCandidate | null;
  /** When the right-shaped code last came from another workspace (the app says so; it never counts). */
  readonly foreignAt?: string | null;
}

export type PairingPhase = "none" | "open" | "candidate" | "burned" | "expired" | "contested";

export interface PairingView {
  readonly state: PairingPhase;
  readonly expiresAt: string | null;
  readonly attemptsLeft: number;
  readonly candidate: { readonly userId: string; readonly teamId: string; readonly teamName: string | null; readonly userName?: string | null } | null;
  /** A code came from another workspace while this one was open (ISO), else null: "a code came from another workspace". */
  readonly foreignAt: string | null;
}

/**
 * A 6-digit code from random bytes, uniform (bytes past the largest multiple of 10^6 are skipped).
 * Needs at least 4 bytes per try; throws when `bytes` runs out (give it 16).
 */
export function codeFromBytes(bytes: Uint8Array): string {
  const limit = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;
  for (let at = 0; at + 4 <= bytes.length; at += 4) {
    const value = ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
    if (value < limit) return String(value % 1_000_000).padStart(CODE_DIGITS, "0");
  }
  throw new Error("not enough random bytes for a pairing code");
}

/** The six digits a message carries when it is a code ("482 913", " 482913 "), else null. */
export function codeDigits(text: string): string | null {
  const digits = text.replace(/[\s -]/gu, "");
  return /^\d{6}$/u.test(digits) ? digits : null;
}

/** What the app shows for a stored pairing at `nowMs`. */
export function pairingView(state: PairingState | null, nowMs: number): PairingView {
  if (state === null) return { state: "none", expiresAt: null, attemptsLeft: MAX_WRONG_CODES, candidate: null, foreignAt: null };
  const foreignAt = state.foreignAt ?? null;
  // Per-sender counting (Telegram) burns at MAX_WRONG_CODES_TOTAL in all.
  const left = Math.max(0, (state.attemptsBy !== undefined ? MAX_WRONG_CODES_TOTAL : MAX_WRONG_CODES) - state.attempts);
  const candidate = state.candidate === null ? null : { userId: state.candidate.userId, teamId: state.candidate.teamId, teamName: state.candidate.teamName, ...(state.candidate.userName ? { userName: state.candidate.userName } : {}) };
  if (state.state === "burned") return { state: "burned", expiresAt: state.expiresAt, attemptsLeft: 0, candidate: null, foreignAt };
  if (state.state === "contested") return { state: "contested", expiresAt: state.expiresAt, attemptsLeft: 0, candidate: null, foreignAt };
  if (Date.parse(state.expiresAt) <= nowMs) return { state: "expired", expiresAt: state.expiresAt, attemptsLeft: left, candidate, foreignAt };
  return { state: state.state, expiresAt: state.expiresAt, attemptsLeft: left, candidate, foreignAt };
}

/**
 * The pairing after one code DM (the gateway's `pairing` journal line). A right code while open
 * and unexpired makes the candidate; a right code from ANOTHER account while that candidate waits
 * makes it contested (someone else saw the code: nothing binds, start over); a wrong one counts,
 * and the fifth burns the code (`perSender`: five per sender, MAX_WRONG_CODES_TOTAL in all). Only the
 * configured workspace's members count at all. Anything at another phase changes nothing.
 */
export function applyCodeAttempt(
  state: PairingState | null,
  attempt: { readonly codeOk: boolean; readonly teamId: string; readonly enterpriseId?: string | null; readonly teamName: string | null; readonly userId: string; readonly convId: string; readonly userName?: string | null },
  nowMs: number,
  /**
   * The workspace the tokens belong to (auth.test), and its Enterprise Grid organization when it has
   * one: a code from any other workspace changes nothing.
   */
  { teamId = null, enterpriseId = null, perSender = false }: { readonly teamId?: string | null; readonly enterpriseId?: string | null; readonly perSender?: boolean } = {},
): PairingState | null {
  if (state === null || (state.state !== "open" && state.state !== "candidate") || Date.parse(state.expiresAt) <= nowMs) return state;
  if (!sameWorkspace({ teamId: attempt.teamId, enterpriseId: attempt.enterpriseId ?? null }, { teamId, enterpriseId })) return state;
  const by = state.attemptsBy ?? {};
  // A sender who used up their guesses counts no more (not even a right code: it could be the fifth guess's luck).
  if (perSender && (by[attempt.userId] ?? 0) >= MAX_WRONG_CODES) return state;
  if (state.state === "candidate") {
    // The candidate sending it again changes nothing; anyone else's right code means the code leaked.
    if (attempt.codeOk && state.candidate !== null && attempt.userId !== state.candidate.userId) return { ...state, state: "contested", candidate: null };
    if (attempt.codeOk || !perSender) return state;
  }
  // On an org-wide install the owner's own workspace isn't the token's: the name is ours only on a team match.
  const teamName = attempt.teamId === teamId ? attempt.teamName : null;
  if (attempt.codeOk) return { ...state, state: "candidate", candidate: { teamId: attempt.teamId, ...(attempt.enterpriseId ? { enterpriseId: attempt.enterpriseId } : {}), teamName, userId: attempt.userId, convId: attempt.convId, at: isoOf(nowMs), ...(attempt.userName ? { userName: attempt.userName } : {}) } };
  const attempts = state.attempts + 1;
  if (perSender) {
    const next = { ...state, attempts, attemptsBy: { ...by, [attempt.userId]: (by[attempt.userId] ?? 0) + 1 } };
    return attempts >= MAX_WRONG_CODES_TOTAL ? { ...next, state: "burned", candidate: null } : next;
  }
  return attempts >= MAX_WRONG_CODES ? { ...state, attempts, state: "burned", candidate: null } : { ...state, attempts };
}

/**
 * Whether an event's workspace is the tokens' own: the same team, or (an org-wide Enterprise Grid
 * install, where an event may name the member's home workspace) the same organization.
 */
export function sameWorkspace(event: { readonly teamId: string | null; readonly enterpriseId: string | null }, tokens: { readonly teamId: string | null; readonly enterpriseId: string | null }): boolean {
  if (tokens.teamId !== null && event.teamId === tokens.teamId) return true;
  return tokens.enterpriseId !== null && tokens.enterpriseId !== "" && event.enterpriseId === tokens.enterpriseId;
}

/** A right-shaped code from another workspace while pairing is open: noted for the app ("a code came from another workspace"), never counted. */
export function noteForeignCode(state: PairingState | null, nowMs: number): PairingState | null {
  if (state === null || state.state !== "open" || Date.parse(state.expiresAt) <= nowMs) return state;
  return { ...state, foreignAt: isoOf(nowMs) };
}
