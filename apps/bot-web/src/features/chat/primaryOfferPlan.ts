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
}): { readonly kind: PrimaryOfferKind; readonly eligible: boolean; readonly fresh: boolean } {
  const { state } = input;
  const kind: PrimaryOfferKind = state?.firstRun !== undefined && input.proactiveReady ? "brief" : "look-ahead";
  const eligible = input.primary && (kind === "brief" ? !input.phone : !input.briefOn) && state != null && !input.answered && showsLookAheadOffer({ state, routine: "none" });
  const fresh = eligible && input.known && (kind === "brief" ? !input.briefOn : input.routine !== "on");
  return { kind, eligible, fresh };
}
