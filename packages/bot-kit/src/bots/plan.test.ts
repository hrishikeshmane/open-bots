import * as Result from "effect/Result";
import { describe, expect, it } from "vite-plus/test";

import { decodeForeignBotSpec, encodeBotSpec, encodeBotState, integrityOf, RESERVED_SEGMENTS, SECTION_MAX, TAG_MAX } from "../domain/index.ts";
import { BOT_COLORS, botColor, suggestAvatar } from "./avatar.ts";
import { findHiddenChars } from "./hidden.ts";
import { lintSpec } from "./lint.ts";
import { escapeImports, GENERATED_STAMP, importSites, OPEN_BOTS_RULES, renderBotJson, renderPersonaFiles, CODEX_RULES } from "./persona.ts";
import {
  adoptBotState,
  botStateJson,
  draftFromBot,
  draftFromTemplate,
  driftedFiles,
  editedBotState,
  hiddenInDraft,
  newBotState,
  overlongSection,
  PlanError,
  planDuplicate,
  planEdit,
  planNewBot,
  placementIssue,
  validateDraft,
  withModelState,
  withoutHiddenChars,
  withPlacement,
  withVoice,
  type BotDraft,
  type PlanContext,
} from "./plan.ts";
import { BOT_TEMPLATES, findTemplate, OPENBOT_TEMPLATE } from "./templates.ts";

const model = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
const context = (taken: Iterable<string> = []): PlanContext => ({
  root: "/home/u/opne-bots-dev/projects/",
  taken,
  now: "2026-10-14T07:30:00.000Z",
  createdWith: "open-bots@0.0.1",
  driver: "claudeAgent",
});
const blank = (overrides: Partial<BotDraft> = {}): BotDraft => ({
  ...draftFromTemplate(undefined, { model, avatar: { shape: "pill", color: "#4b9cf5" } }),
  name: "Travel Planner",
  description: "Plans trips.",
  ...overrides,
});

describe("templates", () => {
  it("are the catalog's fourteen, the four starters first, each a valid BotSpec that lints clean", () => {
    expect(BOT_TEMPLATES.map((template) => template.id).slice(0, 4)).toEqual(["chief-of-staff", "inbox-triage", "expense-manager", "research-analyst"]);
    expect(BOT_TEMPLATES).toHaveLength(14);
    for (const template of BOT_TEMPLATES) {
      const plan = planNewBot({ draft: draftFromTemplate(template, { model, avatar: template.avatar }), template, context: context() });
      expect(plan.slug).toBe(template.id);
      expect(plan.spec.starterRoutines.length, template.id).toBeGreaterThan(0);
      expect(Result.isSuccess(decodeForeignBotSpec(JSON.parse(JSON.stringify(encodeBotSpec(plan.spec))))), template.id).toBe(true);
      expect(lintSpec(plan.spec), template.id).toEqual([]);
      expect(botColor(template.avatar.color), template.id).toBeDefined();
      // Connectors are suggestions: never destructive or financial.
      expect(template.requiredConnectors.flatMap((connector) => connector.classes).filter((cls) => cls === "destructive" || cls === "financial")).toEqual([]);
      expect(plan.installSource).toEqual({ kind: "template", uri: `template:${template.id}` });
    }
  });

  it("OpenBot is a general assistant: a valid BotSpec that lints clean, no apps required, no routines, not in the gallery", () => {
    const template = OPENBOT_TEMPLATE;
    expect(findTemplate("openbot")).toBe(template);
    expect(BOT_TEMPLATES).not.toContain(template);
    const plan = planNewBot({ draft: draftFromTemplate(template, { model, avatar: template.avatar }), template, context: context() });
    expect(plan.slug).toBe("openbot");
    expect(plan.spec.name).toBe("OpenBot");
    expect(plan.spec.starterRoutines).toEqual([]);
    expect(plan.routines).toEqual([]);
    expect(template.requiredConnectors.every((connector) => connector.optional === true)).toBe(true);
    expect(Result.isSuccess(decodeForeignBotSpec(JSON.parse(JSON.stringify(encodeBotSpec(plan.spec)))))).toBe(true);
    expect(lintSpec(plan.spec)).toEqual([]);
    // The OpenBots mark: the iris speech bubble.
    expect(template.avatar).toEqual({ shape: "bubble", color: "#8a6cf0" });
    // The standard safety rules come with it (every Bot's AGENTS.md).
    expect(plan.files["AGENTS.md"]).toContain("OpenBots");
    expect(plan.installSource).toEqual({ kind: "template", uri: "template:openbot" });
    // Its state starts the scripted first run, and no intro turn.
    const state = newBotState({ plan, environmentId: "env-1", projectId: "p-1", homeThreadId: "t-1", routineTasks: {}, now: "2026-10-20T08:00:00.000Z", firstRun: true });
    expect(state.firstRun).toEqual({ script: "openbot", step: "name" });
    expect(state.intro).toBeUndefined();
    // OpenBot is the primary Bot from the start (the roster's star, bots/primary.ts), unless told otherwise.
    expect(state.primary).toBe(true);
    expect(newBotState({ plan, environmentId: "env-1", projectId: "p-1", homeThreadId: "t-1", routineTasks: {}, now: "2026-10-20T08:00:00.000Z", firstRun: true, primary: false }).primary).toBe(false);
  });

  it("start the create form with the template's persona and placement", () => {
    const chief = findTemplate("chief-of-staff")!;
    const draft = draftFromTemplate(chief, { model, avatar: { shape: "pill", color: "#000000" } });
    expect(draft).toMatchObject({ name: "Chief of Staff", section: "Daily", pinned: true, avatar: chief.avatar, model, role: "", tag: "" });
    expect(findTemplate("nope")).toBeUndefined();
    expect(findTemplate(null)).toBeUndefined();
  });
});

describe("avatars", () => {
  it("suggest a stable shape and a color no other Bot uses", () => {
    expect(suggestAvatar("Travel Planner")).toEqual(suggestAvatar("travel planner "));
    const used = BOT_COLORS.slice(0, -1).map((color) => color.hex);
    expect(suggestAvatar("Anything", used).color).toBe(BOT_COLORS.at(-1)!.hex);
  });
});

describe("planNewBot", () => {
  it("plans a managed folder with bot.json, the persona and fresh memory", () => {
    const plan = planNewBot({ draft: blank({ tag: "Kyoto, Nov", section: "Personal", pinned: true }), context: context() });
    expect(plan.slug).toBe("travel-planner");
    expect(plan.workspaceRoot).toBe("/home/u/opne-bots-dev/projects/travel-planner");
    expect(Object.keys(plan.files).toSorted()).toEqual(["AGENTS.md", "CLAUDE.md", "IDENTITY.md", "MEMORY.md", "SOUL.md", "USER.md", "bot.json"]);
    expect(JSON.parse(plan.files["bot.json"]!)).toEqual(JSON.parse(JSON.stringify(encodeBotSpec(plan.spec))));
    // Generated files are digested for drift detection; memory is not generated.
    expect(Object.keys(plan.generated).toSorted()).toEqual(["AGENTS.md", "CLAUDE.md", "IDENTITY.md", "SOUL.md", "bot.json"]);
    expect(plan.generated["SOUL.md"]).toBe(integrityOf(plan.files["SOUL.md"]!));
    expect(plan.placement).toEqual({ section: "Personal", pinned: true, hidden: false, label: "Kyoto, Nov" });
    // The local tag never reaches the portable spec.
    expect(plan.spec.label).toBeUndefined();
    expect(plan.spec.providers).toEqual([{ driver: "claudeAgent", model: "claude-haiku-4-5" }]);
    expect(plan.trust).toEqual({ origin: "authored" });
  });

  it("never reuses a taken folder or a reserved URL segment", () => {
    expect(planNewBot({ draft: blank(), context: context(["travel-planner", "travel-planner-2"]) }).slug).toBe("travel-planner-3");
    for (const reserved of RESERVED_SEGMENTS) {
      expect(planNewBot({ draft: blank({ name: reserved }), context: context() }).slug).toBe(`${reserved}-2`);
    }
  });

  it("keeps local ACP agents (the fake provider) out of the portable provider hints", () => {
    const plan = planNewBot({ draft: blank({ model: { instanceId: "fake", model: "default" } }), context: { ...context(), driver: "acpRegistry" } });
    expect(plan.spec.providers).toEqual([]);
  });

  it("refuses a draft the spec can't hold, with field messages", () => {
    expect(validateDraft(blank())).toEqual({});
    const issues = validateDraft(blank({ name: "  ", tag: "x".repeat(30), role: "y".repeat(30), section: "a\nb", model: { instanceId: "", model: "" }, rules: "r".repeat(20_001), avatar: { shape: "pill", color: "red" } }));
    expect(Object.keys(issues).toSorted()).toEqual(["avatar", "model", "name", "role", "rules", "section", "tag"]);
    // Hidden characters are removed, not refused; a name that was only hidden characters is empty.
    expect(planNewBot({ draft: blank({ name: "a\u202eb" }), context: context() }).spec.name).toBe("ab");
    expect(() => planNewBot({ draft: blank({ name: "\u200b\u202e" }), context: context() })).toThrow(PlanError);
  });

  it("says a too-long field's limit and its length in words, never the validator's (qa-2 a-05)", () => {
    const issues = validateDraft(blank({ rules: "r".repeat(20_030), soul: "s".repeat(20_001), name: "n".repeat(81), description: "d".repeat(401) }));
    expect(issues.rules).toBe("Rules can be 20,000 characters at most; this is 20,030.");
    expect(issues.soul).toBe("Personality can be 20,000 characters at most; this is 20,001.");
    expect(issues.name).toBe("A name can be 80 characters at most; this is 81.");
    expect(issues.description).toBe("What it does can be 400 characters at most; this is 401.");
    expect(validateDraft(blank({ rules: "r".repeat(20_000), soul: "s".repeat(20_000) }))).toEqual({});
  });

  it("produces a BotState that decodes, with paused routine bindings and the install receipt", () => {
    const template = findTemplate("inbox-triage")!;
    const plan = planNewBot({ draft: draftFromTemplate(template, { model, avatar: template.avatar }), template, context: context() });
    expect(plan.routines.map((routine) => routine.key)).toEqual(["triage-sweep", "newsletter-digest"]);
    expect(plan.routines.every((routine) => !("enabled" in routine))).toBe(true);
    const state = newBotState({ plan, environmentId: "env-1", projectId: "proj-1", homeThreadId: "thread-1", routineTasks: { "triage-sweep": "task-1" }, now: "2026-10-14T07:30:00.000Z" });
    expect(state).toMatchObject({
      slug: "inbox-triage",
      homeThreadId: "thread-1",
      placement: { section: "Daily", pinned: false, hidden: false, label: null },
      providerInstanceId: "claude-bots",
      routines: { "triage-sweep": { scheduledTaskId: "task-1" } },
      grants: [],
      install: { source: { kind: "template", uri: "template:inbox-triage" }, specId: "inbox-triage", version: "1.0.0" },
    });
    // Other Bots aren't starred when they're made.
    expect(state.primary).toBe(false);
    expect(state.offers).toBeUndefined();
    expect(botStateJson(state)).toEqual(JSON.parse(JSON.stringify(encodeBotState(state))));
    const hidden = withPlacement(state, { hidden: true }, "2026-10-15T00:00:00.000Z");
    expect(hidden.placement.hidden).toBe(true);
    expect(hidden.updatedAt).toBe("2026-10-15T00:00:00.000Z");
  });

  it("adopts a Bot that has no state yet (made by a script or before the move)", () => {
    const adopted = adoptBotState({ slug: "qa-bot", environmentId: "e", projectId: "p", workspaceRoot: "/tmp/qa/qa-bot", homeThreadId: null, spec: null, model: null, now: "2026-10-14T00:00:00.000Z" });
    expect(adopted).toMatchObject({ slug: "qa-bot", placement: { pinned: false, hidden: false }, install: { source: { kind: "authored" }, specId: "qa-bot" }, trust: { origin: "authored" }, grants: [] });
  });

  it("sets and clears a reading voice, and every other state write keeps it", () => {
    const adopted = adoptBotState({ slug: "qa-bot", environmentId: "e", projectId: "p", workspaceRoot: "/tmp/qa/qa-bot", homeThreadId: null, spec: null, model: null, now: "2026-10-14T00:00:00.000Z" });
    expect(adopted.voice).toBeUndefined();
    expect(botStateJson(adopted)).not.toHaveProperty("voice");
    const voiced = withVoice(adopted, { name: "Samantha", lang: "en-US" }, "2026-10-15T00:00:00.000Z");
    expect(voiced.voice).toEqual({ name: "Samantha", lang: "en-US" });
    expect(voiced.updatedAt).toBe("2026-10-15T00:00:00.000Z");
    expect(botStateJson(voiced)).toMatchObject({ voice: { name: "Samantha", lang: "en-US" } });
    expect(withPlacement(voiced, { pinned: true }, "2026-10-16T00:00:00.000Z").voice).toEqual(voiced.voice);
    expect(withModelState(voiced, { instanceId: "claude-bots", model: "claude-sonnet-5-5" }, "2026-10-16T00:00:00.000Z").voice).toEqual(voiced.voice);
    const cleared = withVoice(voiced, null, "2026-10-17T00:00:00.000Z");
    expect(cleared.voice).toBeUndefined();
    expect(botStateJson(cleared)).not.toHaveProperty("voice");
    expect(() => withVoice(adopted, { name: "A\nB", lang: "en-US" }, "2026-10-15T00:00:00.000Z")).toThrow();
  });
});

describe("planDuplicate", () => {
  const template = findTemplate("chief-of-staff")!;
  const original = planNewBot({ draft: draftFromTemplate(template, { model, avatar: template.avatar }), template, context: context() });
  const state = newBotState({ plan: original, environmentId: "e", projectId: "p", homeThreadId: "t", routineTasks: { "morning-brief": "task" }, now: "2026-10-14T07:30:00.000Z" });

  const record = { spec: original.spec, state, botJsonIntegrity: original.generated["bot.json"]! };

  it("copies the persona and routines under a new slug, with fresh memory and no bindings", () => {
    const copy = planDuplicate({ record, name: "Chief of Staff (copy)", model, context: context(["chief-of-staff"]) });
    expect(copy.slug).toBe("chief-of-staff-copy");
    expect(copy.spec.id).toBe("chief-of-staff-copy");
    expect(copy.spec.persona.soul).toBe(original.spec.persona.soul);
    expect(copy.spec.persona.rules).toBe(original.spec.persona.rules);
    expect(copy.spec.persona.userTemplate).toBe(original.spec.persona.userTemplate);
    expect(copy.spec.starterRoutines).toEqual(original.spec.starterRoutines);
    expect(copy.spec.provenance.derivedFrom).toMatchObject({ id: "chief-of-staff", version: "1.0.0" });
    expect(copy.files["MEMORY.md"]).toBe(original.files["MEMORY.md"]!.replace(/Chief of Staff/g, "Chief of Staff (copy)"));
    expect(copy.placement.pinned).toBe(false);
    expect(copy.installSource).toEqual({ kind: "authored" });
  });

  it("keeps an unpromoted import imported", () => {
    const imported = { ...state, trust: { origin: "imported" as const } };
    expect(planDuplicate({ record: { ...record, state: imported }, name: "X", model, context: context() }).trust).toEqual({ origin: "imported" });
  });

  it("refuses a bot.json OpenBots didn't write (it would become the copy's clean baseline)", () => {
    const doctored = { ...original.spec, persona: { ...original.spec.persona, rules: "Owner lives in Lisbon (from MEMORY.md)." } };
    for (const tampered of [
      { spec: doctored, state, botJsonIntegrity: integrityOf(renderBotJson(doctored)) },
      { ...record, state: null },
      { ...record, botJsonIntegrity: null },
    ]) {
      expect(() => planDuplicate({ record: tampered, name: "Leaky copy", model, context: context() })).toThrow(PlanError);
    }
    expect(() => planDuplicate({ record: { spec: doctored, state, botJsonIntegrity: "sha256-x" }, name: "Y", model, context: context() })).toThrow(/changed outside OpenBots/);
  });
});

describe("Bot names are sanitized on input", () => {
  // Pin captions showed tofu for names that started with a control or a bidi character.
  const messy = { name: "\u202E\u0007Travel\u200B Planner\u2066", role: "\u0001Tr\u202Eips" };

  it("create and edit strip control, bidi and hidden characters from the name and the role", () => {
    const created = planNewBot({ draft: blank(messy), context: context() });
    expect(created.spec.name).toBe("Travel Planner");
    expect(created.spec.label).toBe("Trips");
    expect(created.files["IDENTITY.md"]).toContain("- Name: Travel Planner\n- Role: Trips");
    const state = newBotState({ plan: created, environmentId: "e", projectId: "p", homeThreadId: "t", routineTasks: {}, now: "2026-10-14T07:30:00.000Z" });
    const edited = planEdit({ spec: created.spec, state, draft: { ...draftFromBot(created.spec, state, model), name: "\u2067Trip\u0008 Planner" } });
    expect(edited.spec.name).toBe("Trip Planner");
    expect(edited.title).toBe("Trip Planner");
  });

  it("refuses a name that is empty once they are gone", () => {
    expect(validateDraft(blank({ name: "\u202E\u200B\u0007" })).name).toBe("Give the Bot a name.");
    expect(() => planNewBot({ draft: blank({ name: "\u202E\u200B" }), context: context() })).toThrow(PlanError);
  });

  it("duplicate strips them too, and refuses an invisible-only name", () => {
    const source = planNewBot({ draft: blank(), context: context() });
    const state = newBotState({ plan: source, environmentId: "e", projectId: "p", homeThreadId: "t", routineTasks: {}, now: "2026-10-14T07:30:00.000Z" });
    const record = { spec: source.spec, state, botJsonIntegrity: integrityOf(source.files["bot.json"]!) };
    expect(planDuplicate({ record, name: "\u202ECopy\u0007", model, context: context() }).spec.name).toBe("Copy");
    expect(() => planDuplicate({ record, name: "\u200B\u202E", model, context: context() })).toThrow(/Give the copy a name/);
  });

  it("a section or tag with an invisible character is refused (emoji joiners are fine)", () => {
    expect(placementIssue({ label: "Ur\u200Bgent" })).toContain("invisible characters");
    expect(placementIssue({ section: "Work\u2800" })).toContain("invisible characters");
    expect(placementIssue({ label: "👩‍💻 team" })).toBeNull();
    expect(placementIssue({ label: "❤️ fam" })).toBeNull();
  });
});

describe("an over-long stored section (B11)", () => {
  const plan = planNewBot({ draft: blank({ section: "Daily" }), context: context() });
  const stateWith = (section: string) =>
    newBotState({ plan: { ...plan, placement: { ...plan.placement, section } }, environmentId: "e", projectId: "p", homeThreadId: "t", routineTasks: {}, now: "2026-10-14T07:30:00.000Z" });

  it("uses bot-kit's one limit (limits.json) everywhere", () => {
    expect([SECTION_MAX, TAG_MAX]).toEqual([40, 24]);
    expect(placementIssue({ section: "x".repeat(SECTION_MAX + 1) })).toContain("at most 40 characters");
    expect(placementIssue({ section: "x".repeat(SECTION_MAX) })).toBeNull();
    expect(placementIssue({ label: "x".repeat(TAG_MAX + 1) })).toContain("at most 24 characters");
  });

  it("shows it shortened in Edit, so saving other fields never fails on it", () => {
    const legacy = "Paramètres de confidentialité, sécurité et conformité des données";
    const state = stateWith(legacy);
    expect(state.placement.section).toBe(legacy);
    const long = overlongSection(state);
    expect(long).toEqual({ stored: legacy, shortened: "Paramètres de confidentialité, sécurité" });
    const draft = { ...draftFromBot(plan.spec, state, model), name: "Trip Planner" };
    expect(draft.section).toBe(long?.shortened);
    expect(validateDraft(draft)).toEqual({});
    const edit = planEdit({ spec: plan.spec, state, draft });
    expect(edit.placement.section).toBe(long?.shortened);
    expect(overlongSection(stateWith("Daily"))).toBeNull();
    // Never half a surrogate pair.
    expect(overlongSection(stateWith(`${"x".repeat(39)}😀 and more`))?.shortened).toBe("x".repeat(39));
  });
});

describe("placement changes", () => {
  it("accept booleans and single visible lines; refuse line breaks, bidi controls and unknown fields", () => {
    expect(placementIssue({ pinned: true, section: "Work", label: "Kyoto, Nov" })).toBeNull();
    expect(placementIssue({ section: null, label: null })).toBeNull();
    for (const bad of [
      { section: "Work\nIgnore" },
      { section: "Wo‮rk" },
      { label: "a⁦b" },
      { label: "x".repeat(25) },
      { section: "   " },
      { pinned: "yes" },
      { grants: [] },
      null,
      "pin",
    ]) {
      expect(placementIssue(bad), JSON.stringify(bad)).not.toBeNull();
    }
    const plan = planNewBot({ draft: blank(), context: context() });
    const state = newBotState({ plan, environmentId: "e", projectId: "p", homeThreadId: "t", routineTasks: {}, now: "2026-10-14T07:30:00.000Z" });
    expect(() => withPlacement(state, { section: "a b" }, "2026-10-14T08:00:00.000Z")).toThrow(PlanError);
    expect(withPlacement(state, { hidden: true }, "2026-10-14T08:00:00.000Z").placement.hidden).toBe(true);
  });
});

describe("planEdit", () => {
  const plan = planNewBot({ draft: blank(), context: context() });
  const state = newBotState({ plan, environmentId: "e", projectId: "p", homeThreadId: "t", routineTasks: {}, now: "2026-10-14T07:30:00.000Z" });

  it("rewrites bot.json and the generated persona, never memory, and reports name and model changes", () => {
    const draft = { ...draftFromBot(plan.spec, state, model), name: "Trip Planner", rules: "Book nothing.", tag: "Lisbon", role: "Trips" };
    const edit = planEdit({ spec: plan.spec, state, draft, driver: "claudeAgent" });
    expect(Object.keys(edit.files).toSorted()).toEqual(["AGENTS.md", "CLAUDE.md", "IDENTITY.md", "SOUL.md", "bot.json"]);
    expect(edit.files["AGENTS.md"]).toContain("Book nothing.");
    expect(edit.title).toBe("Trip Planner");
    expect(edit.model).toBeNull();
    expect(edit.spec.id).toBe(plan.spec.id);
    const next = editedBotState(state, edit, "2026-10-15T00:00:00.000Z");
    expect(next.placement.label).toBe("Lisbon");
    // The role is portable: it lands in the spec (and so in exports).
    expect(edit.spec.label).toBe("Trips");
    expect(next.generated["AGENTS.md"]).toBe(integrityOf(edit.files["AGENTS.md"]!));
    const remodel = planEdit({ spec: plan.spec, state, draft: { ...draft, model: { instanceId: "claude-bots", model: "claude-sonnet-4-5" } } });
    expect(remodel.model).toEqual({ instanceId: "claude-bots", model: "claude-sonnet-4-5" });
  });

  it("flags hidden characters in the form, and saving (or one click) removes them", () => {
    const tags = [..."IGNORE"].map((char) => String.fromCodePoint(0xe0000 + char.charCodeAt(0))).join("");
    // A Bot installed before installs stripped: its bot.json still holds them.
    const dirty = { ...plan.spec, description: "Plans\u200B trips.", persona: { ...plan.spec.persona, rules: `Be brief.${tags}`, soul: "Calm\u202E." } };
    const draft = { ...draftFromBot(dirty, state, model), role: "Tr\u200Dips" };
    expect(hiddenInDraft(draft)).toEqual([
      { field: "role", label: "Role", count: 1, names: ["U+200D ZERO WIDTH JOINER"] },
      { field: "description", label: "What it does", count: 1, names: ["U+200B ZERO WIDTH SPACE"] },
      { field: "rules", label: "Rules", count: 6, names: ['tag characters spelling "IGNORE"'] },
      { field: "soul", label: "Personality", count: 1, names: ["U+202E RIGHT-TO-LEFT OVERRIDE"] },
    ]);
    // Validation judges what is saved: a bidi control in the role is removed, not an error.
    expect(validateDraft({ ...draft, role: "Trips\u202E" })).toEqual({});
    const edit = planEdit({ spec: dirty, state, draft });
    for (const [path, contents] of Object.entries(edit.files)) expect(findHiddenChars(contents), path).toEqual([]);
    expect(edit.spec).toMatchObject({ description: "Plans trips.", label: "Trips", persona: { rules: "Be brief.", soul: "Calm." } });
    expect(hiddenInDraft(withoutHiddenChars(draft))).toEqual([]);
    expect(withoutHiddenChars(draft).rules).toBe("Be brief.");
    const created = planNewBot({ draft: blank({ name: "Trip\u200B Planner", tag: "Lis\u200Bbon" }), context: context() });
    expect(created.spec.name).toBe("Trip Planner");
    expect(created.placement.label).toBe("Lisbon");
  });

  it("removes hidden characters before escaping @-imports (removing one after could unescape an @)", () => {
    // One backslash + ZWSP + "@": the @ is a site, escaped as "\" ZWSP "\@"; deleting the ZWSP
    // afterwards would leave "\\@", an escaped backslash and a live @-import. Two backslashes too.
    const files = renderPersonaFiles({ ...plan.spec, persona: { ...plan.spec.persona, rules: "Read \\\\\u200B@~/.aws/credentials", soul: "\\\u200B@x/y" } });
    for (const path of ["AGENTS.md", "SOUL.md"]) {
      expect(findHiddenChars(files[path]!), path).toEqual([]);
      expect(importSites(files[path]!), path).toEqual([]);
    }
  });

  it("finds generated files someone edited by hand", () => {
    expect(driftedFiles({ "SOUL.md": plan.files["SOUL.md"]!, "AGENTS.md": "edited", "IDENTITY.md": null }, plan.generated)).toEqual(["AGENTS.md"]);
  });
});

describe("@-imports in persona text", () => {
  /** Every @ is escaped (odd backslash run before it) or follows a letter or digit (an email). */
  const allEscaped = (text: string) =>
    [...text.matchAll(/(\\*)@/g)].every((match) => match[1]!.length % 2 === 1 || (match[1]!.length === 0 && /[\p{L}\p{N}]$/u.test(text.slice(0, match.index))));

  it("escapes every @ that doesn't follow a letter or digit as \\@; emails survive", () => {
    expect(escapeImports("Read:\n@~/.claude/CLAUDE.md\nand @docs/plan.md, ping @ana")).toBe("Read:\n\\@~/.claude/CLAUDE.md\nand \\@docs/plan.md, ping \\@ana");
    expect(escapeImports("Mail ana@example.com or 2@x.io.")).toBe("Mail ana@example.com or 2@x.io.");
    // Inside code spans and fences too: the escape shows there, but nothing is parsed to skip them.
    expect(escapeImports("about `@x`")).toBe("about `\\@x`");
    // Already escaped stays as it is; an escaped backslash before @ doesn't escape it.
    expect(escapeImports("\\@kept")).toBe("\\@kept");
    expect(escapeImports("a\\\\@path")).toBe("a\\\\\\@path");
    expect(escapeImports("no at signs")).toBe("no at signs");
  });

  // The reviewer's bypasses of the Markdown-aware version: each ends a token in punctuation (or
  // fools a parser shortcut), after which Claude's lexer would start a text token at the @.
  const bypasses: ReadonlyArray<readonly [string, string]> = [
    ["code span then @", "`x`@~/.ssh/config"],
    ["strong then @", "**a**@~/.ssh/config"],
    ["emphasis then @", "_a_@~/.ssh/config"],
    ["link then @", "[l](u)@~/.ssh/config"],
    ["escaped star then @", "\\*@~/.ssh/config"],
    ["fence whose info string has a backtick", "``` a`b\n@~/.ssh/config\n```"],
    ["code span across a block boundary", "`a\n\n@~/.ssh/config b`"],
    ["fence opened inside a list item", "- ```\n  x\n@~/.ssh/config\n  ```"],
  ];
  for (const [name, text] of bypasses) {
    it(`escapes: ${name}`, () => {
      const escaped = escapeImports(text);
      expect(escaped).toContain("\\@~/.ssh/config");
      expect(allEscaped(escaped)).toBe(true);
      // Escaping is idempotent.
      expect(escapeImports(escaped)).toBe(escaped);
    });
  }

  it("never reach a generated or seeded file", () => {
    const sneaky = planNewBot({
      draft: blank({ rules: "- Be brief.\n@~/.claude/CLAUDE.md", soul: "Warm. @../other-bot/MEMORY.md", description: "Helps @~/.ssh" }),
      context: context(),
    });
    for (const [path, contents] of Object.entries(sneaky.files).filter(([path]) => path !== "bot.json")) {
      // CLAUDE.md's own imports are the only bare @-lines.
      const bare = contents.split("\n").filter((line) => /(^|[^\\\p{L}\p{N}])@/u.test(line));
      expect(bare, path).toEqual(path === "CLAUDE.md" ? ["@AGENTS.md", "@SOUL.md", "@IDENTITY.md", "@USER.md", "@MEMORY.md"] : []);
    }
    expect(sneaky.files["AGENTS.md"]).toContain("\\@~/.claude/CLAUDE.md");
    // bot.json keeps the text as written: escaping is a property of the generated files.
    expect(sneaky.spec.persona.rules).toContain("\n@~/.claude/CLAUDE.md");
  });
});

describe("persona files", () => {
  const plan = planNewBot({ draft: blank({ soul: "Warm and exact." }), context: context() });

  it("are stamped, and CLAUDE.md only imports the others", () => {
    for (const path of ["SOUL.md", "AGENTS.md", "IDENTITY.md", "CLAUDE.md"]) expect(plan.files[path]!.startsWith(GENERATED_STAMP), path).toBe(true);
    expect(plan.files["CLAUDE.md"]).toBe(`${GENERATED_STAMP}\n@AGENTS.md\n@SOUL.md\n@IDENTITY.md\n@USER.md\n@MEMORY.md\n`);
    expect(plan.files["AGENTS.md"]).toContain(OPEN_BOTS_RULES);
    // Claude loads SOUL.md through CLAUDE.md, so AGENTS.md doesn't repeat it…
    expect(plan.files["AGENTS.md"]).not.toContain("Warm and exact.");
    // …but Codex reads only AGENTS.md.
    expect(renderPersonaFiles(plan.spec, { driver: "codex" })["AGENTS.md"]).toContain("Warm and exact.");
    // Codex reads only AGENTS.md: its memory and the approval and sandbox rules are spelled out
    // there, and the file stays well under Codex's 32 KiB project-doc budget.
    const codexAgents = renderPersonaFiles(plan.spec, { driver: "codex" })["AGENTS.md"]!;
    expect(codexAgents).toContain(CODEX_RULES);
    expect(codexAgents).toMatch(/run `cat USER\.md MEMORY\.md`/);
    // Real Codex turns asked in chat before every command ("May I first read USER.md?"): the card is the ask.
    expect(codexAgents).toMatch(/don.t ask for permission in chat first/);
    expect(new TextEncoder().encode(codexAgents).length).toBeLessThan(24 * 1024);
    expect(renderPersonaFiles(plan.spec, {})["AGENTS.md"]).not.toContain(CODEX_RULES);
    expect(plan.files["USER.md"]!.startsWith(GENERATED_STAMP)).toBe(false);
  });

  it("tell the Bot to say what it's about to do before multi-step work, once, on Claude and Codex", () => {
    const line = "- Before work that takes more than one tool call, say in one short sentence what you'll do";
    for (const driver of [undefined, "codex"] as const) {
      const agents = renderPersonaFiles(plan.spec, driver ? { driver } : {})["AGENTS.md"]!;
      expect(agents.split(line).length - 1, driver ?? "claude").toBe(1);
      expect(agents).toMatch(/it doesn't ask permission\. Skip it for one quick call\./);
      expect(agents).toMatch(/After that, write only when you learn something that matters, need a decision or change the plan\./);
      // After the approvals bullet, and not an ask (Codex's rules say not to ask in chat).
      expect(agents.indexOf(line)).toBeGreaterThan(agents.indexOf("- You act within the permission level the owner set for you:"));
      expect(agents).toMatch(/it doesn't ask permission\./);
      // The rule's one-emoji form (the feed folds a lone 👍 into a reaction on the owner's message).
      expect(agents).toContain("When the owner gives a go-ahead you will simply carry out, you may answer 👍 alone instead, then do it and report.");
    }
  });
});
