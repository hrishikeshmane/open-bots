import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { KNOWN_APP_SLUGS } from "./apps.ts";
import { botColor } from "./avatar.ts";
import { buildExport, parseImport } from "./bundle.ts";
import { searchTemplates } from "./catalog.ts";
import { lintSpec } from "./lint.ts";
import { draftFromTemplate, planNewBot, type PlanContext } from "./plan.ts";
import { BLANK_PERSONA, BLANK_WITHOUT_APPS, BOT_TEMPLATES, findTemplate, OPENBOT_TEMPLATE, TEMPLATE_CATEGORIES, templateOutcome, type BotTemplate } from "./templates.ts";

const model = { instanceId: "fake", model: "default" };
const context: PlanContext = {
  root: "/home/u/opne-bots-dev/projects",
  taken: [],
  now: "2026-10-14T07:30:00.000Z",
  createdWith: "open-bots@0.0.1",
  driver: "claudeAgent",
};
const planned = (template: BotTemplate) => planNewBot({ draft: draftFromTemplate(template, { model, avatar: template.avatar }), template, context });
const FIRST_FOUR = ["chief-of-staff", "inbox-triage", "expense-manager", "research-analyst"];
/** Words the catalog copy must never use (other products' names and internal terms). */
const BANNED = /grok|\bt3\b|x\.ai|thread|seat/i;

describe("template cards", () => {
  it("say what it does, when it runs and which apps", () => {
    expect(templateOutcome(findTemplate("chief-of-staff")!)).toEqual({
      does: "Runs your mornings: calendar, inbox and follow-ups.",
      runs: "Weekdays at 7:30 AM · 2 more",
      apps: "Gmail, Google Calendar, Slack",
    });
    expect(templateOutcome(findTemplate("inbox-triage")!).runs).toBe("Every 2 hours · 1 more");
    expect(templateOutcome(findTemplate("inbox-triage")!).apps).toBe("Gmail");
  });

  it("never pitch approval-first in what a person reads (the owner's v0.7 direction)", () => {
    for (const template of [...BOT_TEMPLATES, OPENBOT_TEMPLATE]) {
      const shown = [template.tagline, template.description, ...template.requiredConnectors.map((connector) => connector.reason)].join("\n");
      expect(shown, template.id).not.toMatch(/asks? (before|first)|without your approval|until you (approve|say so)|you approve|nothing (sends|leaves|is sent)/i);
    }
  });

  it("leave asking first to the permission level: no rule tells the Bot to wait for an approval", () => {
    // OPEN_BOTS_RULES says the level decides; a rule that always waits would contradict "Acts without asking".
    const waits = /without (the owner's )?approval|after the owner approves|without asking first|send only after/i;
    for (const [id, rules] of [...[...BOT_TEMPLATES, OPENBOT_TEMPLATE].map((template) => [template.id, template.persona.rules] as const), ["blank", BLANK_PERSONA.rules] as const]) {
      expect(rules, id).not.toMatch(waits);
    }
    expect(OPENBOT_TEMPLATE.persona.rules).toContain("- Red lines: no purchases, calendar changes or messages to new people unless the owner asked for them.");
  });

  it("show the first Bot's and a blank Bot's rules without file names (Bot settings shows them)", () => {
    for (const rules of [OPENBOT_TEMPLATE.persona.rules, BLANK_PERSONA.rules]) expect(rules).not.toMatch(/\b[A-Z]+\.md\b/);
    expect(findTemplate("chief-of-staff")!.withoutApps).not.toMatch(/\.md\b/);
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

describe("the catalog", () => {
  it("is fourteen templates with unique ids, the four starters first", () => {
    expect(BOT_TEMPLATES).toHaveLength(14);
    expect(BOT_TEMPLATES.slice(0, 4).map((template) => template.id)).toEqual(FIRST_FOUR);
    expect(new Set(BOT_TEMPLATES.map((template) => template.id)).size).toBe(BOT_TEMPLATES.length);
    expect(BOT_TEMPLATES).not.toContain(OPENBOT_TEMPLATE);
  });

  it("files every template under a known category and uses every category", () => {
    for (const template of [...BOT_TEMPLATES, OPENBOT_TEMPLATE]) expect(TEMPLATE_CATEGORIES, template.id).toContain(template.category);
    expect(new Set(BOT_TEMPLATES.map((template) => template.category))).toEqual(new Set(TEMPLATE_CATEGORIES));
  });

  it("gives every template short lowercase search keywords and a short tagline", () => {
    for (const template of [...BOT_TEMPLATES, OPENBOT_TEMPLATE]) {
      expect(template.keywords.length, template.id).toBeGreaterThanOrEqual(4);
      expect(template.keywords.length, template.id).toBeLessThanOrEqual(8);
      for (const keyword of template.keywords) {
        expect(keyword.trim(), template.id).not.toBe("");
        expect(keyword, template.id).toBe(keyword.toLowerCase());
      }
      expect(template.tagline.length, template.id).toBeLessThanOrEqual(60);
      expect(template.description.length, template.id).toBeLessThanOrEqual(400);
    }
  });

  it("decodes every template as a BotSpec that lints clean", () => {
    for (const template of BOT_TEMPLATES) {
      const plan = planned(template);
      expect(plan.slug, template.id).toBe(template.id);
      expect(plan.spec.name, template.id).toBe(template.name);
      expect(lintSpec(plan.spec), template.id).toEqual([]);
      expect(botColor(template.avatar.color), template.id).toBeDefined();
    }
  });

  it("round-trips every template through export and import, clean", () => {
    for (const template of BOT_TEMPLATES) {
      const { spec } = planned(template);
      const exported = buildExport({ spec, now: "2026-10-14T08:00:00.000Z", createdWith: "OpenBots@0.0.2" });
      if (!exported.ok) throw new Error(`${template.id}: export blocked`);
      const imported = parseImport(exported.text);
      if (Result.isFailure(imported)) throw new Error(`${template.id}: ${imported.failure.message}`);
      expect(imported.success.lint, template.id).toEqual([]);
      expect(imported.success.spec.name, template.id).toBe(template.name);
      expect(imported.success.spec.starterRoutines, template.id).toEqual(spec.starterRoutines);
      expect(imported.success.spec.requiredConnectors, template.id).toEqual(spec.requiredConnectors);
    }
  });

  it("only suggests read-only, optional connectors to known apps in the new templates", () => {
    for (const template of BOT_TEMPLATES.slice(4)) {
      expect(template.requiredConnectors.length, template.id).toBeLessThanOrEqual(3);
      for (const connector of template.requiredConnectors) {
        expect(connector.classes, `${template.id} ${connector.app}`).toEqual(["read"]);
        expect(connector.optional, `${template.id} ${connector.app}`).toBe(true);
        expect(KNOWN_APP_SLUGS, `${template.id} ${connector.app}`).toContain(connector.app);
      }
    }
  });

  it("starts the new templates paused, with a schedule and at most three routines", () => {
    for (const template of BOT_TEMPLATES.slice(4)) {
      expect(template.starterRoutines.length, template.id).toBeGreaterThanOrEqual(1);
      expect(template.starterRoutines.length, template.id).toBeLessThanOrEqual(3);
      for (const routine of template.starterRoutines) {
        expect(routine.schedule.type, routine.id).not.toBe("webhook");
        if (routine.quietToken !== undefined) expect(routine.prompt, routine.id).toContain("answer exactly NO_REPLY.");
      }
      expect(planned(template).skippedRoutines, template.id).toEqual([]);
    }
  });

  it("covers the everyday uses people search for: shopping, price drops, bills and reminders", () => {
    expect(searchTemplates("price drop").map((template) => template.id)).toEqual(["deal-watcher"]);
    expect(searchTemplates("shopping").map((template) => template.id)).toContain("deal-watcher");
    for (const query of ["bills", "medication", "reminders", "renewals"]) expect(searchTemplates(query).map((template) => template.id), query).toContain("home-admin");
    // Watchers that only report: no write or outbound app, never a purchase.
    for (const id of ["deal-watcher", "home-admin"]) {
      const template = findTemplate(id)!;
      expect(template.persona.rules, id).toMatch(/Red lines: never (buy|pay)/);
      expect(template.requiredConnectors.every((connector) => connector.classes.every((cls) => cls === "read")), id).toBe(true);
    }
  });

  it("gives a newcomer a morning brief that needs no apps, with sources", () => {
    expect(searchTemplates("morning brief").map((template) => template.id)).toEqual(["chief-of-staff", "research-analyst"]);
    const analyst = findTemplate("research-analyst")!;
    expect(analyst.starterRoutines[0]).toMatchObject({ id: "morning-news", schedule: { type: "fixed_time", timeOfDay: "07:00" }, quietToken: "NO_REPLY", suggestEnable: true });
    expect(analyst.starterRoutines[0]!.prompt).toContain('"Sources:" list');
    expect(analyst.requiredConnectors.every((connector) => connector.optional === true)).toBe(true);
    expect(templateOutcome(analyst).runs).toBe("Daily at 7:00 AM · 1 more");
  });

  it("gives every template its own short no-apps line for the intro, about the owner", () => {
    const all = [...BOT_TEMPLATES, OPENBOT_TEMPLATE];
    for (const template of all) {
      const words = template.withoutApps.split(/\s+/).length;
      expect(words, template.id).toBeGreaterThanOrEqual(6);
      expect(words, template.id).toBeLessThanOrEqual(24);
      expect(template.withoutApps, template.id).toMatch(/^[a-z]/);
      expect(template.withoutApps, template.id).not.toMatch(/[.!]$/);
      // What it does without apps: never an app's name.
      for (const connector of template.requiredConnectors) expect(template.withoutApps.toLowerCase(), template.id).not.toContain(connector.app.replace(/-/g, " "));
    }
    expect(new Set(all.map((template) => template.withoutApps)).size).toBe(all.length);
    expect(all.map((template) => template.withoutApps)).not.toContain(BLANK_WITHOUT_APPS);
  });

  it("never uses other products' names or internal terms in its copy", () => {
    for (const template of [...BOT_TEMPLATES, OPENBOT_TEMPLATE]) expect(JSON.stringify(template), template.id).not.toMatch(BANNED);
  });
});
