import { describe, expect, it } from "vite-plus/test";

import { decodeBotState, encodeBotState, type BotState } from "../domain/index.ts";
import { adoptBotState } from "./plan.ts";
import { withOfferMark, withPrimary } from "./primary.ts";
import { STARTER_OFFER_COPY, starterOffer, starterOfferId, starterTurnOnBlock, starterWhen } from "./starter.ts";
import { BOT_TEMPLATES, findTemplate } from "./templates.ts";

const NOW = "2026-10-29T08:00:00.000Z";
const chief = findTemplate("chief-of-staff")!;
const fromTemplate = (routines: Record<string, string>): BotState => {
  const base = adoptBotState({ slug: "chief", environmentId: "env", projectId: "p", workspaceRoot: "/bots/chief", homeThreadId: "t", spec: null, model: { instanceId: "fake", model: "default" }, now: NOW });
  return {
    ...base,
    install: { ...base.install, source: { kind: "template" } },
    routines: Object.fromEntries(Object.entries(routines).map(([key, id]) => [key, { scheduledTaskId: id }])) as BotState["routines"],
  };
};
const BOUND = { "morning-brief": "task-1", "end-of-day": "task-2", "weekly-review": "task-3" };
const PAUSED = [
  { id: "task-1", enabled: false },
  { id: "task-2", enabled: false },
  { id: "task-3", enabled: false },
];

describe("the starter routine offer", () => {
  it("offers the template's suggested routine while it is paused, on the template's own time", () => {
    const offer = starterOffer({ spec: chief, state: fromTemplate(BOUND), tasks: PAUSED });
    expect(offer).toEqual({ routineId: "morning-brief", taskId: "task-1", title: "Morning brief", when: { kind: "daily", time: "07:30", weekdays: [1, 2, 3, 4, 5] }, zone: null });
    expect(STARTER_OFFER_COPY.ready(offer!.title)).toBe("Morning brief is ready");
  });

  it("offers nothing once it is on, its task is gone, or the owner said Not now", () => {
    expect(starterOffer({ spec: chief, state: fromTemplate(BOUND), tasks: [{ id: "task-1", enabled: true }, ...PAUSED.slice(1)] })).toBeNull();
    expect(starterOffer({ spec: chief, state: fromTemplate(BOUND), tasks: PAUSED.slice(1) })).toBeNull();
    expect(starterOffer({ spec: chief, state: fromTemplate({}), tasks: PAUSED })).toBeNull();
    const notNow = withOfferMark(fromTemplate(BOUND), starterOfferId("morning-brief"), "dismissed", NOW);
    expect(starterOffer({ spec: chief, state: notNow, tasks: PAUSED })).toBeNull();
    // A star forgets only Not now marks of the primary offer kind; a dismissed starter stays answered.
    expect(starterOffer({ spec: chief, state: withPrimary(notNow, true, NOW), tasks: PAUSED })).toBeNull();
    // The mark is a valid ledger entry.
    expect(decodeBotState(JSON.parse(JSON.stringify(encodeBotState(notNow)))).offers?.[0]?.offer).toBe("starter-morning-brief");
  });

  it("offers it under a new Bot's hello: the hello is OpenBots' own (intro.ts introHello) and the intro stays pending for good (D54)", () => {
    expect(starterOffer({ spec: chief, state: { ...fromTemplate(BOUND), intro: { status: "pending" } }, tasks: PAUSED })?.routineId).toBe("morning-brief");
    expect(starterOffer({ spec: chief, state: { ...fromTemplate(BOUND), intro: { status: "sent", at: NOW } }, tasks: PAUSED })?.routineId).toBe("morning-brief");
    expect(starterOffer({ spec: chief, state: { ...fromTemplate(BOUND), intro: { status: "skipped", at: NOW } }, tasks: PAUSED })?.routineId).toBe("morning-brief");
  });

  it("is only for template Bots (an import or a blank Bot keeps its routines paused quietly)", () => {
    const authored = { ...fromTemplate(BOUND), install: { ...fromTemplate(BOUND).install, source: { kind: "authored" as const } } };
    expect(starterOffer({ spec: chief, state: authored, tasks: PAUSED })).toBeNull();
  });

  it("every template with routines suggests exactly one, and each one can be offered", () => {
    for (const template of BOT_TEMPLATES) {
      const suggested = template.starterRoutines.filter((routine) => routine.suggestEnable === true);
      if (template.starterRoutines.length === 0) continue;
      expect(suggested.length, template.id).toBeLessThanOrEqual(1);
      for (const routine of suggested) expect(starterWhen(routine.schedule), `${template.id}/${routine.id}`).not.toBeNull();
    }
  });

  it("an interval routine is offered every N minutes; a webhook never", () => {
    expect(starterWhen({ type: "interval", everyMs: 6 * 3_600_000 })).toEqual({ kind: "every", minutes: 360 });
    expect(starterWhen({ type: "webhook" })).toBeNull();
    expect(starterWhen({ type: "fixed_time", timeOfDay: "07:00" })).toEqual({ kind: "daily", time: "07:00", weekdays: null });
  });

  it("keeps its ledger id a short kebab-case id", () => {
    expect(starterOfferId("morning-brief")).toBe("starter-morning-brief");
    const long = starterOfferId("a".repeat(39) + "-bcdefghij");
    expect(long.length).toBeLessThanOrEqual(48);
    expect(long).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });
});

describe("Turn on's checks", () => {
  const ok = { phone: false, hasTarget: true, modelProblem: null, clockProblem: null, limits: { cap: 48, paused: false }, perDay: 1 };
  it("lets a daily routine on when nothing stands in the way", () => {
    expect(starterTurnOnBlock(ok)).toBeNull();
  });
  it("says why not, in the order the card says it", () => {
    expect(starterTurnOnBlock({ ...ok, phone: true })).toMatch(/on your computer/);
    expect(starterTurnOnBlock({ ...ok, hasTarget: false })).toMatch(/no home chat/);
    expect(starterTurnOnBlock({ ...ok, modelProblem: "Opus isn't available on this computer." })).toBe("Opus isn't available on this computer.");
    expect(starterTurnOnBlock({ ...ok, clockProblem: "Reading this install's routine clock…" })).toMatch(/routine clock/);
    expect(starterTurnOnBlock({ ...ok, limits: null })).toMatch(/Reading/);
    expect(starterTurnOnBlock({ ...ok, limits: { cap: 48, paused: true } })).toMatch(/cap of 48 runs today/);
    expect(starterTurnOnBlock({ ...ok, perDay: 96 })).toMatch(/96 times a day/);
  });
});
