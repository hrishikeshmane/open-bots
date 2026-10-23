/**
 * Pairing a channel with its owner (docs/hld/channels.md §3.4). The app issues the code and the
 * owner DMs it to the bot: sending it proves the account holder sees the app. A matching DM makes
 * a candidate `{ teamId, userId, convId }`; nothing binds until the owner confirms it in the app.
 * A code lives 10 minutes and is used once; 5 wrong codes burn it. Strangers get silence (the
 * gateway never answers anyone; a wrong code is only counted here). Pure: the launcher's host keeps
 * the state (`pairing.json`, its one writer) and makes the random bytes.
 */

import { isoOf } from "./time.ts";

export const PAIRING_TTL_MS = 10 * 60_000;
export const MAX_WRONG_CODES = 5;
export const CODE_DIGITS = 6;

export interface PairingCandidate {
  readonly teamId: string;
  readonly teamName: string | null;
  readonly userId: string;
  readonly convId: string;
  readonly at: string;
}

/** The stored pairing of one surface (`pairing.json`, the code's salted hash only), or null when none was started. */
export interface PairingState {
  readonly state: "open" | "candidate" | "burned";
  /** sha256 hex of `salt + code`: the gateway compares; the code itself is shown once (the POST's answer) and never stored. */
  readonly codeHash: string;
  readonly salt: string;
  readonly expiresAt: string;
  /** Wrong codes so far. */
  readonly attempts: number;
  readonly candidate: PairingCandidate | null;
}

export type PairingPhase = "none" | "open" | "candidate" | "burned" | "expired";

export interface PairingView {
  readonly state: PairingPhase;
  readonly expiresAt: string | null;
  readonly attemptsLeft: number;
  readonly candidate: { readonly userId: string; readonly teamId: string; readonly teamName: string | null } | null;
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
  if (state === null) return { state: "none", expiresAt: null, attemptsLeft: MAX_WRONG_CODES, candidate: null };
  const left = Math.max(0, MAX_WRONG_CODES - state.attempts);
  const candidate = state.candidate === null ? null : { userId: state.candidate.userId, teamId: state.candidate.teamId, teamName: state.candidate.teamName };
  if (state.state === "burned") return { state: "burned", expiresAt: state.expiresAt, attemptsLeft: 0, candidate: null };
  if (Date.parse(state.expiresAt) <= nowMs) return { state: "expired", expiresAt: state.expiresAt, attemptsLeft: left, candidate };
  return { state: state.state, expiresAt: state.expiresAt, attemptsLeft: left, candidate };
}

/**
 * The pairing after one code DM (the gateway's `pairing` journal line). A right code while open
 * and unexpired makes the candidate (a later right code from another account doesn't replace it:
 * the first one is what the app asks about; "Not me" in the app starts over); a wrong one counts,
 * and the fifth burns the code. Only the configured workspace's members count at all.
 * Anything at another phase changes nothing.
 */
export function applyCodeAttempt(
  state: PairingState | null,
  attempt: { readonly codeOk: boolean; readonly teamId: string; readonly teamName: string | null; readonly userId: string; readonly convId: string },
  nowMs: number,
  /** The workspace the tokens belong to (auth.test): a code from any other workspace changes nothing. */
  { teamId = null }: { readonly teamId?: string | null } = {},
): PairingState | null {
  if (state === null || state.state !== "open" || Date.parse(state.expiresAt) <= nowMs) return state;
  if (teamId === null || attempt.teamId !== teamId) return state;
  if (attempt.codeOk) return { ...state, state: "candidate", candidate: { teamId: attempt.teamId, teamName: attempt.teamName, userId: attempt.userId, convId: attempt.convId, at: isoOf(nowMs) } };
  const attempts = state.attempts + 1;
  return attempts >= MAX_WRONG_CODES ? { ...state, attempts, state: "burned", candidate: null } : { ...state, attempts };
}
