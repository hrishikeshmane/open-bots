/**
 * Whether a Bot needs you: ONE definition (review round 2) for the push title ("3 Bots need you"),
 * the launcher's and the web app's badge, and `openbots status --bots` (`totals.waiting`, the
 * health word): a card in any of its chats, a handoff or answer waiting for your tap, a channel
 * message held for you, or a reply of the last day that hands the next step back (`asksYou`). An
 * older hand-back has gone quiet: it stops counting.
 */

/** A hand-back reply counts this long after its run ended. */
export const HAND_BACK_MAX_AGE_MS = 24 * 60 * 60_000;

export interface NeedsYouFacts {
  /** Cards (approvals, questions, sign-ins) open in any of its chats. */
  readonly cards?: number;
  /** Handoffs or answers waiting for your tap. */
  readonly handoffs?: number;
  /** Channel messages held for you (the session was off, or stale until "go"). */
  readonly heldMessages?: number;
  /** When its newest hand-back reply came (epoch ms), or null. */
  readonly handBackAt?: number | null;
}

/** A hand-back of `at` still counts at `now`. */
export const freshHandBack = (at: number | null | undefined, now: number): boolean => typeof at === "number" && Number.isFinite(at) && now - at <= HAND_BACK_MAX_AGE_MS;

export function needsYou(facts: NeedsYouFacts, now: number): boolean {
  return (facts.cards ?? 0) > 0 || (facts.handoffs ?? 0) > 0 || (facts.heldMessages ?? 0) > 0 || freshHandBack(facts.handBackAt, now);
}
