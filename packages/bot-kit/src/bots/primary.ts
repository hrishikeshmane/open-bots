/**
 * The primary Bot (research 25 §6.4, arena 4 verdict M1): any Bot with the roster's star. At most
 * one at a time (BotState.primary). Being primary offers one thing, once: a "Look ahead" routine
 * (weekdays 08:30, in its home chat) that looks at the owner's day and offers to take things off
 * their plate with the cards Bots already have (routine, handoff, app), and answers NO_REPLY on a
 * quiet day (a quiet chip, no push). The offer is OpenBots' own scripted bubble, never a model
 * turn; nothing runs until the owner taps Create routine. Not now / Dismiss go to the Bot's offer
 * ledger (BotState.offers) so the same offer doesn't come back. Removing the star turns the
 * routine off (T3 `setEnabled(false)`), never deletes it; starring again offers it again, and its
 * Create turns the same routine back on (no second task, never past a cap pause).
 *
 * Pure: bot-web writes the star (`~/lib/bots` setPrimaryBySlug) and shows the bubble.
 */
import type { BotFirstRun, BotOfferMark, BotState } from "../domain/index.ts";
import { MAX_OFFER_MARKS } from "../domain/index.ts";
import type { RoutineProposal } from "../routines/proposal.ts";
import { firstRunPhase } from "./firstRun.ts";

/** The look-ahead offer's id in the ledger (BotState.offers). */
export const LOOK_AHEAD_OFFER = "look-ahead";
export const LOOK_AHEAD_TITLE = "Look ahead";
export const LOOK_AHEAD_TIME = "08:30";
/** Monday to Friday (0 = Sunday). */
export const LOOK_AHEAD_WEEKDAYS: ReadonlyArray<number> = [1, 2, 3, 4, 5];
/** At most this many teammates are named in the prompt. */
export const LOOK_AHEAD_TEAM_MAX = 12;

/**
 * The bubble's words, exactly. `summary`: what the routine does, on its card (its prompt sits behind a disclosure).
 * The bubble claims no change ("I'm your primary Bot now"): the offer also shows on a Bot that has had the star since
 * install (QA d-04), and the star beside its name already says it.
 */
export const PRIMARY_OFFER_COPY = {
  bubble: "Want me to look ahead each weekday morning and offer to take things off your plate? I'll stay quiet when there's nothing.",
  summary: "Looks over your day and suggests up to three things it could take off your plate. It only suggests, and stays quiet when there's nothing.",
  notNow: "Not now",
  dismiss: "Don't offer again",
} as const;

/**
 * The routine card's source (the launcher's routine clock and its claims, `proposal:<…>`): one per
 * Bot, so its look-ahead routine is found again (Remove primary turns it off) and never made twice.
 */
export const lookAheadSource = (slug: string): string => `proposal:primary-look-ahead:${slug}`;

export interface Teammate {
  readonly slug: string;
  readonly name: string;
}

/**
 * "Inbox Concierge, Scout", or null with no one else. Names alone (a handoff's "to" takes a name);
 * the id only beside a name two teammates share, or in place of a missing name.
 */
function teamLine(team: ReadonlyArray<Teammate>): string | null {
  const mates = team
    .map((mate) => ({ slug: mate.slug, name: mate.name.replace(/\s+/g, " ").trim() }))
    .filter((mate) => mate.slug !== "")
    .slice(0, LOOK_AHEAD_TEAM_MAX);
  // As handoffs fold a "to" (handoffs/block.ts resolveHandoffTarget).
  const fold = (name: string) => name.normalize("NFKC").toLowerCase();
  const shared = new Set(mates.map((mate) => fold(mate.name)).filter((name, index, all) => name !== "" && all.indexOf(name) !== index));
  const named = mates.map((mate) => (mate.name === "" ? mate.slug : shared.has(fold(mate.name)) && mate.name !== mate.slug ? `${mate.name} (${mate.slug})` : mate.name));
  return named.length === 0 ? null : named.join(", ");
}

/** What the routine sends each weekday morning (shown on the card word for word). */
export function lookAheadPrompt(team: ReadonlyArray<Teammate>): string {
  const mates = teamLine(team);
  return [
    "Look ahead at my day.",
    "Using our recent chat, MEMORY.md, USER.md and the apps you can read, find at most three things I said I'd do, am waiting on, or have coming up that you could take off my plate.",
    "For each one, say in one line what you'd do and why now, and end with a routine, handoff or app card when one fits.",
    ...(mates === null ? [] : [`Your teammates: ${mates}.`]),
    "Check that an old promise is still open before you offer it, and skip anything you offered before unless something changed. Don't write or send anything.",
    "If nothing is worth my attention, reply with just NO_REPLY.",
  ].join(" ");
}

/** The look-ahead routine, as a proposal card shows it (weekdays at 08:30, the owner's clock). */
export function lookAheadProposal(team: ReadonlyArray<Teammate>): RoutineProposal {
  return { title: LOOK_AHEAD_TITLE, prompt: lookAheadPrompt(team), when: { kind: "daily", time: LOOK_AHEAD_TIME, weekdays: LOOK_AHEAD_WEEKDAYS } };
}

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** The proposal as an `openbots-routine` block's JSON (what the card parses: routines/proposal.ts `parseProposal`). */
export function lookAheadProposalJson(team: ReadonlyArray<Teammate>): string {
  const proposal = lookAheadProposal(team);
  return JSON.stringify({ title: proposal.title, prompt: proposal.prompt, schedule: { type: "daily", time: LOOK_AHEAD_TIME, days: LOOK_AHEAD_WEEKDAYS.map((day) => DAY_NAMES[day]) } });
}

export interface PrimaryCandidate {
  readonly slug: string;
  readonly primary: boolean;
  readonly updatedAt: string;
}

/**
 * The one primary Bot among states, or null. Two that say so (a move between two Bots stopped
 * half way): the newest `updatedAt` wins, then the first slug, so every reader agrees.
 */
export function primaryBotSlug(states: ReadonlyArray<PrimaryCandidate>): string | null {
  let best: PrimaryCandidate | null = null;
  for (const state of states) {
    if (!state.primary) continue;
    if (best === null) {
      best = state;
      continue;
    }
    const newer = Date.parse(state.updatedAt) - Date.parse(best.updatedAt);
    if (newer > 0 || (newer === 0 && state.slug < best.slug)) best = state;
  }
  return best?.slug ?? null;
}

/** The ledger's mark for an offer, or null. */
export function offerMark(state: Pick<BotState, "offers">, offer: string): BotOfferMark | null {
  return state.offers?.find((mark) => mark.offer === offer) ?? null;
}

/** The state with the owner's answer to an offer recorded (one mark per offer, newest kept; the oldest go past the cap). */
export function withOfferMark(state: BotState, offer: string, outcome: BotOfferMark["outcome"], now: string): BotState {
  const others = (state.offers ?? []).filter((mark) => mark.offer !== offer);
  const offers = [...others, { offer, outcome, at: now }].slice(-MAX_OFFER_MARKS);
  return { ...state, offers, updatedAt: now };
}

/**
 * The state starred or not. Starring forgets a Not now (the Bot is primary again, so its offer may
 * come back), never a Dismiss.
 */
export function withPrimary(state: BotState, primary: boolean, now: string): BotState {
  const next: BotState = { ...state, primary, updatedAt: now };
  return primary && state.offers !== undefined ? { ...next, offers: state.offers.filter((mark) => mark.outcome !== "not-now") } : next;
}

/** The Bot's Look ahead routine: none yet, on, or off (Remove primary turned it off, or the owner did). */
export type LookAheadRoutine = "none" | "on" | "off";

/**
 * Whether the Bot's home chat shows the look-ahead offer: it is primary, OpenBot's first run (if
 * any) is over, the owner hasn't turned it down, and its look-ahead routine isn't on. A routine
 * that is off (starred again after a Remove primary) is offered again: Create turns it back on.
 */
export function showsLookAheadOffer(input: {
  readonly state: Pick<BotState, "primary" | "offers"> & { readonly firstRun?: BotFirstRun | undefined };
  readonly routine: LookAheadRoutine;
}): boolean {
  const { state } = input;
  if (!state.primary || input.routine === "on") return false;
  if (state.firstRun !== undefined && firstRunPhase(state.firstRun) !== "done") return false;
  return offerMark(state, LOOK_AHEAD_OFFER) === null;
}

/**
 * Why the offer can't turn an existing Look ahead routine back on now, or null: the cap on
 * automatic work paused this Bot's routines today (limits `LimitPause`), and nothing skips it.
 */
export function lookAheadCapBlock(pause: { readonly cap: number } | null): string | null {
  return pause === null ? null : `This Bot reached its cap of ${pause.cap} ${pause.cap === 1 ? "run" : "runs"} today, so its routines are paused. Turn this on after midnight, or raise the cap in its details.`;
}
