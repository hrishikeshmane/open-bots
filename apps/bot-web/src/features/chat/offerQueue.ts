/**
 * One offer at a time in a home chat (D142.1): OpenBots' own offers, in the order they arrive. The
 * bring-in offer comes under OpenBot's first-run card, a template Bot's starter routine with its
 * hello, the primary Bot's (the morning brief, or Look ahead) after its first reply. A later offer
 * waits while an earlier one is still being read or waits for an answer, so two offers never stack
 * under one reply. Answering (yes, Not now, or Don't offer again) lets the next one come. An
 * offer nobody answered still stays (522620b6): it holds the ones after it, it is never dropped.
 */
export const HOME_OFFERS = ["bring-in", "starter", "primary"] as const;
export type HomeOffer = (typeof HOME_OFFERS)[number];

/**
 * An offer's state here: `none` (not offered in this chat), `reading` (not known yet: shown now it
 * might jump in above a later one), `waiting` (on screen, unanswered), `answered` (its row may still
 * say so: "is on", "Created").
 */
export type OfferState = "none" | "reading" | "waiting" | "answered";

/** The earlier offer that holds `offer` back, or null when it may show. */
export function offerHeldBy(states: Readonly<Partial<Record<HomeOffer, OfferState>>>, offer: HomeOffer): HomeOffer | null {
  for (const earlier of HOME_OFFERS) {
    if (earlier === offer) return null;
    const state = states[earlier] ?? "none";
    if (state === "reading" || state === "waiting") return earlier;
  }
  return null;
}
