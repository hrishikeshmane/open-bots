// The primary Bot's offer as a pure rule (PrimaryOffer.tsx draws it): which offer, and whether it shows.
import { showsLookAheadOffer, type LookAheadRoutine } from "@open-bots/bot-kit/bots";
import type { BotState } from "@open-bots/bot-kit/domain";

export type PrimaryOfferKind = "look-ahead" | "brief";

/**
 * What the primary Bot's home chat offers, as a pure rule: `kind` (the first run's Bot is offered
 * the morning brief itself, any other primary Bot Look ahead), `eligible` (it may show, or stay once
 * shown) and `fresh` (it may show now). The brief: never on a phone (it is turned on from the
 * computer), and fresh only while it is off; its card says "on" itself after the tap, so it stays.
 * Look ahead: not while the brief is on (it does Look ahead's job), fresh while its routine isn't on.
 * Neither is fresh while the chat's newest reply failed (`replyFailed`): an offer under an error
 * card reads as if nothing went wrong; it comes once a reply goes through (onboarding-2 follow-up).
 */
export function primaryOfferPlan(input: {
  readonly primary: boolean;
  readonly state: BotState | null;
  readonly answered: boolean;
  readonly proactiveReady: boolean;
  readonly briefOn: boolean;
  readonly phone: boolean;
  readonly known: boolean;
  readonly routine: LookAheadRoutine;
  readonly replyFailed: boolean;
}): { readonly kind: PrimaryOfferKind; readonly eligible: boolean; readonly fresh: boolean } {
  const { state } = input;
  const kind: PrimaryOfferKind = state?.firstRun !== undefined && input.proactiveReady ? "brief" : "look-ahead";
  const eligible = input.primary && (kind === "brief" ? !input.phone : !input.briefOn) && state != null && !input.answered && showsLookAheadOffer({ state, routine: "none" });
  const fresh = eligible && input.known && !input.replyFailed && (kind === "brief" ? !input.briefOn : input.routine !== "on");
  return { kind, eligible, fresh };
}

/** Whether the chat's newest run (highest ordinal) failed: what keeps an offer from showing under its error card. */
export function newestRunFailed(runs: ReadonlyArray<{ readonly ordinal: number; readonly status: string }>): boolean {
  let newest: { readonly ordinal: number; readonly status: string } | null = null;
  for (const run of runs) if (newest === null || run.ordinal > newest.ordinal) newest = run;
  return newest?.status === "failed";
}
