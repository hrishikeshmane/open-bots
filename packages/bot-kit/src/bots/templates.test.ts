import { describe, expect, it } from "vite-plus/test";

import { APPROVAL_PROMISE, BOT_TEMPLATES, findTemplate, templateOutcome } from "./templates.ts";

describe("template cards", () => {
  it("say what it does, when it runs, which apps, and that nothing sends without approval", () => {
    expect(templateOutcome(findTemplate("chief-of-staff")!)).toEqual({
      does: "Runs your mornings: calendar, inbox and follow-ups.",
      runs: "Weekdays at 7:30 AM · 2 more",
      apps: "Gmail, Google Calendar, Slack",
      waits: APPROVAL_PROMISE,
    });
    expect(templateOutcome(findTemplate("inbox-triage")!).runs).toBe("Every 2 hours · 1 more");
    expect(templateOutcome(findTemplate("inbox-triage")!).apps).toBe("Gmail");
  });

  it("covers a template without routines or apps", () => {
    expect(templateOutcome({ tagline: "x", starterRoutines: [], requiredConnectors: [] })).toMatchObject({ runs: "When you ask", apps: "No apps" });
  });

  it("is short enough for a card on a phone", () => {
    for (const template of BOT_TEMPLATES) {
      const card = templateOutcome(template);
      expect(card.runs.length, template.id).toBeLessThanOrEqual(32);
      expect(card.apps.length, template.id).toBeLessThanOrEqual(40);
    }
  });
});
