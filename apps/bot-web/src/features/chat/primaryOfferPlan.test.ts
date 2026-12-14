// The primary Bot's offer (primaryOfferPlan.ts): the Bot the first run made is offered the morning
// brief once, under its first reply, and never Look ahead too (onboarding-2: a newcomer met the same
// "every morning" idea twice within a minute, the brief beside the card of jobs, then Look ahead
// with a routine card under the first reply).
import { adoptBotState, finishFirstRun, FIRST_RUN_START, withPrimary } from "@open-bots/bot-kit/bots";
import { describe, expect, it } from "vite-plus/test";

import { newestRunHoldsOffer, primaryOfferPlan } from "./primaryOfferPlan";

const NOW = "2026-12-13T09:00:00.000Z";
const base = withPrimary(adoptBotState({ slug: "openbot", environmentId: "env", projectId: "p", workspaceRoot: "/bots/openbot", homeThreadId: "t", spec: null, model: { instanceId: "fake", model: "default" }, now: NOW }), true, NOW);
const firstRunDone = { ...base, firstRun: finishFirstRun(FIRST_RUN_START, NOW, "picked") };
const plan = (over: Partial<Parameters<typeof primaryOfferPlan>[0]> = {}) =>
  primaryOfferPlan({ primary: true, state: firstRunDone, answered: false, proactiveReady: true, briefOn: false, phone: false, known: true, routine: "none", replyHeld: false, ...over });

describe("the primary Bot's offer", () => {
  it("the first run's Bot is offered the morning brief, not Look ahead", () => {
    expect(plan()).toEqual({ kind: "brief", eligible: true, fresh: true });
  });

  it("waits for the first message: nothing while the first run's card still asks", () => {
    expect(plan({ state: { ...base, firstRun: FIRST_RUN_START } }).eligible).toBe(false);
  });

  it("the brief already on: nothing new is offered, and a card turned on here stays to say so", () => {
    expect(plan({ briefOn: true })).toEqual({ kind: "brief", eligible: true, fresh: false });
  });

  it("not on a phone (the brief is turned on from the computer)", () => {
    expect(plan({ phone: true }).eligible).toBe(false);
  });

  it("answered (Not now): gone", () => {
    expect(plan({ answered: true }).eligible).toBe(false);
  });

  it("a Bot starred later (no first run) is still offered Look ahead, and not while the brief is on", () => {
    expect(plan({ state: base })).toEqual({ kind: "look-ahead", eligible: true, fresh: true });
    expect(plan({ state: base, briefOn: true }).eligible).toBe(false);
    expect(plan({ state: base, routine: "on" }).fresh).toBe(false);
  });

  it("the morning brief unknown (an older launcher): Look ahead, as before", () => {
    expect(plan({ proactiveReady: false }).kind).toBe("look-ahead");
  });

  it("not fresh under a failed reply or one still under way (an offer under an error card); it comes once a reply goes through", () => {
    expect(plan({ replyHeld: true })).toEqual({ kind: "brief", eligible: true, fresh: false });
    expect(plan({ state: base, replyHeld: true }).fresh).toBe(false);
    expect(plan({ replyHeld: false }).fresh).toBe(true);
  });

  it("holds the offer while the newest reply is still under way: it may yet fail, and a shown offer stays", () => {
    // A first message that failed showed the brief under its error card: the offer came while the reply ran (failed-first-reply-e2e).
    for (const status of ["preparing", "queued", "starting", "running", "waiting"]) expect(newestRunHoldsOffer([{ ordinal: 1, status }]), status).toBe(true);
    expect(newestRunHoldsOffer([{ ordinal: 1, status: "completed" }, { ordinal: 2, status: "running" }])).toBe(true);
    expect(newestRunHoldsOffer([{ ordinal: 1, status: "failed" }, { ordinal: 2, status: "running" }])).toBe(true);
  });

  it("reads the newest run by its ordinal, whatever order the runs come in", () => {
    expect(newestRunHoldsOffer([])).toBe(false);
    expect(newestRunHoldsOffer([{ ordinal: 2, status: "failed" }, { ordinal: 1, status: "completed" }])).toBe(true);
    expect(newestRunHoldsOffer([{ ordinal: 1, status: "failed" }, { ordinal: 2, status: "completed" }])).toBe(false);
    expect(newestRunHoldsOffer([{ ordinal: 1, status: "interrupted" }])).toBe(false);
  });
});
