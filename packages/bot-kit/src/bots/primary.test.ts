import { describe, expect, it } from "vite-plus/test";

import { decodeBotState, encodeBotState, MAX_OFFER_MARKS } from "../domain/index.ts";
import { checkDraft, parseProposal, proposalDraft, runsPerDay, splitProposals } from "../routines/index.ts";
import { findHiddenChars } from "./hidden.ts";
import { adoptBotState } from "./plan.ts";
import {
  LOOK_AHEAD_OFFER,
  lookAheadCapBlock,
  lookAheadPrompt,
  lookAheadProposal,
  lookAheadProposalJson,
  lookAheadSource,
  offerMark,
  PRIMARY_OFFER_COPY,
  primaryBotSlug,
  showsLookAheadOffer,
  withOfferMark,
  withPrimary,
} from "./primary.ts";

const NOW = "2026-10-21T08:00:00.000Z";
const LATER = "2026-10-21T09:00:00.000Z";
const state = (slug = "chief") =>
  adoptBotState({ slug, environmentId: "env", projectId: "p", workspaceRoot: `/bots/${slug}`, homeThreadId: "t", spec: null, model: { instanceId: "fake", model: "default" }, now: NOW });
const team = [
  { slug: "inbox-concierge", name: "Inbox Concierge" },
  { slug: "scout", name: "scout" },
];

describe("one primary Bot", () => {
  it("is the one state that says so", () => {
    expect(primaryBotSlug([])).toBeNull();
    expect(primaryBotSlug([{ slug: "a", primary: false, updatedAt: NOW }])).toBeNull();
    expect(primaryBotSlug([{ slug: "a", primary: false, updatedAt: LATER }, { slug: "b", primary: true, updatedAt: NOW }])).toBe("b");
  });

  it("two that say so (a move stopped half way): the newest wins, then the first slug", () => {
    expect(primaryBotSlug([{ slug: "a", primary: true, updatedAt: NOW }, { slug: "b", primary: true, updatedAt: LATER }])).toBe("b");
    expect(primaryBotSlug([{ slug: "b", primary: true, updatedAt: LATER }, { slug: "a", primary: true, updatedAt: NOW }])).toBe("b");
    expect(primaryBotSlug([{ slug: "b", primary: true, updatedAt: NOW }, { slug: "a", primary: true, updatedAt: NOW }])).toBe("a");
  });

  it("starring sets the flag and the time; the state still decodes", () => {
    const starred = withPrimary(state(), true, LATER);
    expect(starred.primary).toBe(true);
    expect(starred.updatedAt).toBe(LATER);
    expect(starred.offers).toBeUndefined();
    expect(decodeBotState(JSON.parse(JSON.stringify(encodeBotState(starred)))).primary).toBe(true);
    expect(withPrimary(starred, false, LATER).primary).toBe(false);
  });
});

describe("the offer ledger", () => {
  it("records Not now and Dismiss, one mark per offer", () => {
    const once = withOfferMark(state(), LOOK_AHEAD_OFFER, "not-now", NOW);
    expect(offerMark(once, LOOK_AHEAD_OFFER)).toEqual({ offer: LOOK_AHEAD_OFFER, outcome: "not-now", at: NOW });
    const twice = withOfferMark(once, LOOK_AHEAD_OFFER, "dismissed", LATER);
    expect(twice.offers).toEqual([{ offer: LOOK_AHEAD_OFFER, outcome: "dismissed", at: LATER }]);
    expect(offerMark(state(), LOOK_AHEAD_OFFER)).toBeNull();
    expect(decodeBotState(JSON.parse(JSON.stringify(encodeBotState(twice)))).offers).toEqual(twice.offers);
  });

  it("keeps the newest marks under the cap", () => {
    let current = state();
    for (let index = 0; index < MAX_OFFER_MARKS + 3; index += 1) current = withOfferMark(current, `offer-${index}`, "dismissed", NOW);
    expect(current.offers).toHaveLength(MAX_OFFER_MARKS);
    expect(current.offers?.[0]?.offer).toBe("offer-3");
    expect(() => decodeBotState(JSON.parse(JSON.stringify(encodeBotState(current))))).not.toThrow();
  });

  it("starring again forgets a Not now, never a Dismiss", () => {
    const notNow = withPrimary(withOfferMark(withPrimary(state(), true, NOW), LOOK_AHEAD_OFFER, "not-now", NOW), false, NOW);
    expect(offerMark(withPrimary(notNow, true, LATER), LOOK_AHEAD_OFFER)).toBeNull();
    const dismissed = withOfferMark(state(), LOOK_AHEAD_OFFER, "dismissed", NOW);
    expect(offerMark(withPrimary(dismissed, true, LATER), LOOK_AHEAD_OFFER)?.outcome).toBe("dismissed");
    // Removing the star keeps the ledger as it is.
    expect(withPrimary(notNow, false, LATER).offers).toEqual(notNow.offers);
  });

  it("offers it again when its routine is off (starred again after a Remove as primary), never past a cap pause", () => {
    const starred = withPrimary(state(), true, NOW);
    expect(showsLookAheadOffer({ state: starred, routine: "off" })).toBe(true);
    expect(showsLookAheadOffer({ state: withOfferMark(starred, LOOK_AHEAD_OFFER, "dismissed", NOW), routine: "off" })).toBe(false);
    expect(lookAheadCapBlock(null)).toBeNull();
    expect(lookAheadCapBlock({ cap: 48 })).toContain("cap of 48");
  });

  it("shows the offer only to a primary Bot with no look-ahead routine, nothing turned down, and OpenBot's first run over", () => {
    const starred = withPrimary(state(), true, NOW);
    expect(showsLookAheadOffer({ state: starred, routine: "none" })).toBe(true);
    expect(showsLookAheadOffer({ state: state(), routine: "none" })).toBe(false);
    expect(showsLookAheadOffer({ state: starred, routine: "on" })).toBe(false);
    expect(showsLookAheadOffer({ state: withOfferMark(starred, LOOK_AHEAD_OFFER, "not-now", NOW), routine: "none" })).toBe(false);
    expect(showsLookAheadOffer({ state: withOfferMark(starred, LOOK_AHEAD_OFFER, "dismissed", NOW), routine: "none" })).toBe(false);
    expect(showsLookAheadOffer({ state: { ...starred, firstRun: { script: "openbot", step: "name" } }, routine: "none" })).toBe(false);
    expect(showsLookAheadOffer({ state: { ...starred, firstRun: { script: "openbot", step: "bot-name", ownerName: "Ada" } }, routine: "none" })).toBe(false);
    expect(showsLookAheadOffer({ state: { ...starred, firstRun: { script: "openbot", step: "done", at: NOW } }, routine: "none" })).toBe(true);
  });
});

describe("the Look ahead routine", () => {
  it("is weekdays at 08:30, one run a day, and passes the card's and the form's checks in any zone", () => {
    const json = lookAheadProposalJson(team);
    for (const timeZone of ["America/New_York", "Asia/Kolkata", "UTC"]) {
      const parsed = parseProposal(json, { timeZone, nowMs: Date.parse(NOW) });
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.proposal).toEqual(lookAheadProposal(team));
      expect(checkDraft(proposalDraft(parsed.proposal), { timeZone, nowMs: Date.parse(NOW) }).ok).toBe(true);
    }
    const proposal = lookAheadProposal(team);
    expect(proposal.title).toBe("Look ahead");
    expect(proposal.when).toEqual({ kind: "daily", time: "08:30", weekdays: [1, 2, 3, 4, 5] });
    expect(runsPerDay(proposal.when)).toBe(1);
  });

  it("asks for at most three offers through the existing cards and NO_REPLY on a quiet day, writing nothing", () => {
    const prompt = lookAheadPrompt(team);
    expect(prompt).toContain("at most three");
    expect(prompt).toContain("routine, handoff or app card");
    expect(prompt).toContain("reply with just NO_REPLY");
    expect(prompt).toContain("Don't write or send anything.");
    // Names alone (the card shows no ids); an id only where two teammates share a name, so a handoff still finds one.
    expect(prompt).toContain("Your teammates: Inbox Concierge, scout.");
    expect(lookAheadPrompt([...team, { slug: "inbox-concierge-2", name: "Inbox  Concierge" }])).toContain(
      "Your teammates: Inbox Concierge (inbox-concierge), scout, Inbox Concierge (inbox-concierge-2).",
    );
    expect(lookAheadPrompt([])).not.toContain("teammates");
    expect(findHiddenChars(prompt)).toEqual([]);
    // It is a block a reply could carry, too: nothing in it closes the fence early.
    expect(splitProposals(`\`\`\`openbots-routine\n${lookAheadProposalJson(team)}\n\`\`\``, { streaming: false }).blocks).toHaveLength(1);
  });

  it("claims nothing changed: the offer also shows on a Bot that has had the star since install (QA d-04)", () => {
    expect(PRIMARY_OFFER_COPY.bubble).not.toMatch(/\bnow\b/i);
    expect(PRIMARY_OFFER_COPY.bubble).not.toMatch(/primary/i);
    expect(PRIMARY_OFFER_COPY.bubble).toMatch(/^Want me to look ahead each weekday morning/);
  });

  it("says on its card what it does in one plain line, with no file names, ids or markers", () => {
    expect(PRIMARY_OFFER_COPY.summary).not.toMatch(/\.md\b|NO_REPLY|\(|prompt/);
    expect(PRIMARY_OFFER_COPY.summary.split(/(?<=\.)\s/)).toHaveLength(2);
  });

  it("is found again by its card's source, one per Bot", () => {
    expect(lookAheadSource("chief")).toBe("proposal:primary-look-ahead:chief");
    expect(lookAheadSource("chief")).not.toBe(lookAheadSource("scout"));
  });
});
