import { describe, expect, it } from "vite-plus/test";

import { decodeBotSpecIssues, decodeBotState, encodeBotState, type BotSpec, type BotState } from "../domain/index.ts";
import OLD from "./fixtures/chief-of-staff.r2.json" with { type: "json" };
import { draftFromBot, draftFromTemplate, editedBotState, newBotState, planEdit, planNewBot, type EditPlan } from "./plan.ts";
import { currentTemplateRevision, partDigest, redLinesOf, TEMPLATE_HISTORY, templateParts, type TemplateHistory } from "./templateHistory.ts";
import { BOT_TEMPLATES, findTemplate, OPENBOT_TEMPLATE, type BotTemplate } from "./templates.ts";
import {
  defaultTemplateParts,
  planTemplateUndo,
  planTemplateUpdate,
  rulesWithRedLines,
  TEMPLATE_UPDATE_TOO_LONG,
  templateUpdateOffer,
  type LiveRoutine,
  type TemplateUpdateOffer,
} from "./templateUpdate.ts";

const now = "2026-12-13T09:00:00.000Z";
const later = "2026-12-13T10:00:00.000Z";
const model = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
const CHIEF = findTemplate("chief-of-staff")!;
const NEWEST = currentTemplateRevision("chief-of-staff")!;

/** Chief of Staff with older texts in place of the template's own (what an older OpenBots made a Bot from). */
const olderChief = (): BotTemplate => ({
  ...CHIEF,
  persona: { ...CHIEF.persona, soul: OLD.soul, rules: OLD.rules },
  starterRoutines: CHIEF.starterRoutines.map((routine) => ({ ...routine, prompt: OLD.routines[routine.id as keyof typeof OLD.routines] })),
});

interface Made {
  readonly spec: BotSpec;
  readonly state: BotState;
  readonly routines: ReadonlyArray<LiveRoutine>;
  readonly files: Readonly<Record<string, string>>;
}

/** A Bot made from `template`; `recorded: false` drops install.templateRevision (made before it was recorded). */
function make(template: BotTemplate, { recorded = true, overrides = {} }: { recorded?: boolean; overrides?: { soul?: string; rules?: string } } = {}): Made {
  const draft = { ...draftFromTemplate(template, { model, avatar: template.avatar }), ...overrides };
  const plan = planNewBot({ draft, template, context: { root: "/r", taken: [], now, createdWith: "OpenBots@test", driver: "claudeAgent" } });
  const routineTasks = Object.fromEntries(plan.routines.map((routine) => [routine.key, `task-${routine.key}`]));
  const state = newBotState({ plan, environmentId: "env-1", projectId: "project-1", homeThreadId: "thread-1", routineTasks, now });
  const encoded = encodeBotState(state);
  const { templateRevision: _revision, ...install } = encoded.install;
  const stored = recorded ? state : (decode({ ...encoded, install }) as BotState);
  return {
    spec: plan.spec,
    state: stored,
    routines: plan.routines.map((routine) => ({ id: `task-${routine.key}`, title: routine.title, prompt: routine.prompt })),
    files: plan.files,
  };
}

const decode = (value: unknown) => decodeBotState(value);

const available = (offer: TemplateUpdateOffer) => {
  if (offer.kind !== "available") throw new Error(`expected an offer, got ${JSON.stringify(offer)}`);
  return offer;
};

/** The Bot after a plan is saved: bot.json read back as the spec, the state as saveBot stores it, the tasks' prompts written. */
function applied(bot: Made, plan: { readonly edit: EditPlan; readonly routinePrompts: Readonly<Record<string, string>>; readonly withState: (state: BotState) => BotState }): Made {
  const spec = decodeBotSpecIssues(JSON.parse(plan.edit.files["bot.json"]!));
  if (spec._tag !== "Success") throw new Error("bot.json did not decode");
  return {
    spec: spec.success,
    state: plan.withState(editedBotState(bot.state, plan.edit, later)),
    routines: bot.routines.map((routine) => ({ ...routine, prompt: plan.routinePrompts[routine.id] ?? routine.prompt })),
    files: { ...bot.files, ...plan.edit.files },
  };
}

/** What the edit form would write for the Bot as it is (bot.json and its persona files). */
const rendered = (bot: Made) => planEdit({ spec: bot.spec, state: bot.state, draft: draftFromBot(bot.spec, bot.state, model), driver: "claudeAgent", current: model }).files;

describe("templateHistory.json", () => {
  const all = [...BOT_TEMPLATES, OPENBOT_TEMPLATE];

  it("ends at what templates.ts holds now, for every template (run scripts/template-history.mjs --write after a change)", () => {
    for (const template of all) {
      const revisions = TEMPLATE_HISTORY.templates[template.id];
      expect(revisions, template.id).toBeDefined();
      const { revision: _revision, ...last } = revisions!.at(-1)!;
      expect(last, template.id).toEqual(templateParts(template));
      expect(revisions!.map((revision) => revision.revision), template.id).toEqual(revisions!.map((_, index) => index + 1));
    }
    expect(Object.keys(TEMPLATE_HISTORY.templates).toSorted()).toEqual(all.map((template) => template.id).toSorted());
  });

  it("knows the texts an older Bot keeps (the Chief of Staff before the prompt rewrite is revision 2)", () => {
    const revision = TEMPLATE_HISTORY.templates["chief-of-staff"]![1]!;
    expect(revision.revision).toBe(2);
    expect(revision.soul).toBe(partDigest(OLD.soul));
    expect(revision.rules).toBe(partDigest(OLD.rules));
    for (const [id, prompt] of Object.entries(OLD.routines)) expect(revision.routines[id], id).toBe(partDigest(prompt));
  });

  it("only adds or tightens red lines: every red line of every revision is in today's rules, its reviewed tighter one is, or it is listed as reworded (an update keeps it)", () => {
    for (const template of all) {
      const today = new Set(redLinesOf(template.persona.rules));
      expect(today.size, `${template.id} has a red line`).toBeGreaterThan(0);
      for (const revision of TEMPLATE_HISTORY.templates[template.id]!) {
        for (const line of revision.redLines) {
          const kept = today.has(line) || (TEMPLATE_HISTORY.tightened[line] !== undefined && today.has(TEMPLATE_HISTORY.tightened[line]!)) || TEMPLATE_HISTORY.reworded.includes(line);
          expect(kept, `${template.id} r${revision.revision}: ${line}`).toBe(true);
        }
      }
    }
    // Every tightening names a line some revision had and a line today's rules have.
    const everLines = new Set(Object.values(TEMPLATE_HISTORY.templates).flatMap((revisions) => revisions.flatMap((revision) => revision.redLines)));
    for (const [old, replacement] of Object.entries(TEMPLATE_HISTORY.tightened)) {
      expect(everLines.has(old), old).toBe(true);
      expect(all.some((template) => redLinesOf(template.persona.rules).includes(replacement)), replacement).toBe(true);
    }
    // No pair is recorded: nobody has read an old line against its new wording and judged it tighter.
    expect(TEMPLATE_HISTORY.tightened).toEqual({});
    // Every reworded line is one some revision had, and none is in today's rules (else it isn't reworded).
    for (const line of TEMPLATE_HISTORY.reworded) {
      expect(everLines.has(line), line).toBe(true);
      expect(all.some((template) => redLinesOf(template.persona.rules).includes(line)), line).toBe(false);
    }
  });
});

describe("a new template Bot", () => {
  it("records the template's revision, and is offered nothing", () => {
    const bot = make(CHIEF);
    expect(bot.state.install.templateRevision).toBe(NEWEST);
    expect(templateUpdateOffer(bot)).toEqual({ kind: "none", reason: "current" });
  });

  it("OpenBot follows the same path: template:openbot, its revision recorded", () => {
    const bot = make(OPENBOT_TEMPLATE);
    expect(bot.state.install.source).toEqual({ kind: "template", uri: "template:openbot" });
    expect(bot.state.install.templateRevision).toBe(currentTemplateRevision("openbot"));
  });
});

describe("templateUpdateOffer and planTemplateUpdate", () => {
  it("offers an untouched older Bot every part, with the text before and after, all ticked", () => {
    const bot = make(olderChief(), { recorded: false });
    const offer = available(templateUpdateOffer(bot));
    expect(offer).toMatchObject({ templateId: "chief-of-staff", from: 2, to: NEWEST });
    expect(offer.parts.map((part) => [part.key, part.edited])).toEqual([
      ["soul", false],
      ["rules", false],
      ["routine:morning-brief", false],
      ["routine:end-of-day", false],
      ["routine:weekly-review", false],
    ]);
    expect(offer.parts[0]).toMatchObject({ label: "Who it is", before: OLD.soul, after: CHIEF.persona.soul.trim() });
    expect(offer.parts[1]).toMatchObject({ label: "Its rules", before: OLD.rules, after: CHIEF.persona.rules.trim(), keptRedLines: [] });
    expect(offer.parts[2]).toMatchObject({ label: "Morning brief", routine: { id: "morning-brief", taskId: "task-morning-brief" } });
    expect(defaultTemplateParts(offer)).toEqual(new Set(offer.parts.map((part) => part.key)));
  });

  it("gives an untouched Bot everything: SOUL.md, AGENTS.md, bot.json and every routine prompt, then the new revision", () => {
    const bot = make(olderChief(), { recorded: false });
    const offer = available(templateUpdateOffer(bot));
    const plan = planTemplateUpdate({ spec: bot.spec, state: bot.state, offer, chosen: defaultTemplateParts(offer), model, driver: "claudeAgent", now: later });
    const fresh = make(CHIEF);
    // The persona files are what a Bot made today from the template gets.
    expect(plan.edit.files["SOUL.md"]).toBe(fresh.files["SOUL.md"]);
    expect(plan.edit.files["AGENTS.md"]).toBe(fresh.files["AGENTS.md"]);
    expect(plan.edit.model).toBeNull();
    expect(plan.routinePrompts).toEqual(Object.fromEntries(CHIEF.starterRoutines.map((routine) => [`task-${routine.id}`, routine.prompt])));
    const after = applied(bot, plan);
    expect(after.spec.persona).toEqual({ ...bot.spec.persona, soul: CHIEF.persona.soul.trim(), rules: CHIEF.persona.rules.trim() });
    expect(after.spec.starterRoutines.map((routine) => routine.prompt)).toEqual(CHIEF.starterRoutines.map((routine) => routine.prompt));
    expect(after.state.install.templateRevision).toBe(NEWEST);
    expect(after.state.templateUpdate).toMatchObject({ at: later, from: null, to: NEWEST });
    // Nothing more to offer, and the state stays a valid BotState.
    expect(templateUpdateOffer(after)).toEqual({ kind: "none", reason: "current" });
    expect(decode(JSON.parse(JSON.stringify(encodeBotState(after.state))))).toEqual(after.state);
  });

  it("keeps a part edited by hand unless the owner ticks it", () => {
    const mine = `${OLD.rules}\n- Always copy my assistant on travel.`;
    const bot = make(olderChief(), { recorded: false, overrides: { rules: mine } });
    const offer = available(templateUpdateOffer(bot));
    const rules = offer.parts.find((part) => part.key === "rules")!;
    expect(rules).toMatchObject({ edited: true, before: mine });
    expect(defaultTemplateParts(offer).has("rules")).toBe(false);
    const kept = applied(bot, planTemplateUpdate({ spec: bot.spec, state: bot.state, offer, chosen: defaultTemplateParts(offer), model, driver: "claudeAgent", now: later }));
    expect(kept.spec.persona.rules).toBe(mine);
    expect(kept.spec.persona.soul).toBe(CHIEF.persona.soul.trim());
    expect(kept.files["AGENTS.md"]).toContain("- Always copy my assistant on travel.");
    // Recorded now: the kept part is not offered again until a newer revision.
    expect(templateUpdateOffer(kept)).toEqual({ kind: "none", reason: "current" });
    // Ticked, it is replaced.
    const ticked = applied(bot, planTemplateUpdate({ spec: bot.spec, state: bot.state, offer, chosen: new Set([...defaultTemplateParts(offer), "rules"]), model, driver: "claudeAgent", now: later }));
    expect(ticked.spec.persona.rules).toBe(CHIEF.persona.rules.trim());
  });

  it("keeps a routine whose prompt the owner edited, and skips one they deleted", () => {
    const bot = make(olderChief(), { recorded: false });
    const routines = bot.routines.filter((routine) => routine.id !== "task-weekly-review").map((routine) => (routine.id === "task-end-of-day" ? { ...routine, prompt: "My own wrap-up." } : routine));
    const offer = available(templateUpdateOffer({ ...bot, routines }));
    expect(offer.parts.map((part) => [part.key, part.edited])).toEqual([
      ["soul", false],
      ["rules", false],
      ["routine:morning-brief", false],
      ["routine:end-of-day", true],
    ]);
    const plan = planTemplateUpdate({ spec: bot.spec, state: bot.state, offer, chosen: defaultTemplateParts(offer), model, driver: "claudeAgent", now: later });
    expect(Object.keys(plan.routinePrompts)).toEqual(["task-morning-brief"]);
  });

  it("offers nothing for an unknown origin, a template that no longer exists, or a Bot not made from one", () => {
    const mine = make(olderChief(), { recorded: false, overrides: { soul: "Mine.", rules: "- Mine." } });
    const routines = mine.routines.map((routine) => ({ ...routine, prompt: `${routine.prompt} Mine.` }));
    expect(templateUpdateOffer({ ...mine, routines })).toEqual({ kind: "none", reason: "unknown-origin" });

    const gone = make(olderChief(), { recorded: false });
    const encoded = encodeBotState(gone.state);
    const goneState = decode({ ...encoded, install: { ...encoded.install, source: { kind: "template", uri: "template:retired-bot" } } }) as BotState;
    expect(templateUpdateOffer({ ...gone, state: goneState })).toEqual({ kind: "none", reason: "template-gone" });

    const authored = decode({ ...encoded, install: { ...encoded.install, source: { kind: "authored" } } }) as BotState;
    expect(templateUpdateOffer({ ...gone, state: authored })).toEqual({ kind: "none", reason: "not-template" });
    expect(templateUpdateOffer({ ...gone, spec: null })).toEqual({ kind: "none", reason: "unreadable" });
  });

  it("with a recorded older revision, offers even hand-written parts, unticked; on the newest revision, nothing", () => {
    const bot = make(olderChief(), { overrides: { soul: "Mine.", rules: "- Mine.\n- Red lines: none of my money." } });
    const encoded = encodeBotState(bot.state);
    const older = decode({ ...encoded, install: { ...encoded.install, templateRevision: NEWEST - 1 } }) as BotState;
    const offer = available(templateUpdateOffer({ ...bot, state: older }));
    expect(offer.parts.find((part) => part.key === "soul")).toMatchObject({ edited: true });
    expect(defaultTemplateParts(offer).has("soul")).toBe(false);
    expect(templateUpdateOffer(bot)).toEqual({ kind: "none", reason: "current" });
  });
});

describe("an update that couldn't keep its Undo", () => {
  it("is refused before anything is written: a ticked routine prompt longer than Undo keeps", () => {
    const bot = make(olderChief(), { recorded: false });
    const long = bot.routines.map((routine, index) => (index === 0 ? { ...routine, prompt: "Brief me. ".repeat(900) } : routine));
    const offer = available(templateUpdateOffer({ ...bot, routines: long }));
    expect(offer.parts.find((part) => part.key === "routine:morning-brief")).toMatchObject({ edited: true });
    const plan = () => planTemplateUpdate({ spec: bot.spec, state: bot.state, offer, chosen: new Set([...defaultTemplateParts(offer), "routine:morning-brief"]), model, driver: "claudeAgent", now: later });
    expect(plan).toThrow(TEMPLATE_UPDATE_TOO_LONG);
    // Unticked, the rest goes ahead.
    expect(() => planTemplateUpdate({ spec: bot.spec, state: bot.state, offer, chosen: defaultTemplateParts(offer), model, driver: "claudeAgent", now: later })).not.toThrow();
  });

  it("is refused when the state with its Undo record would pass the launcher's size cap", () => {
    const soul = "あ".repeat(12_000);
    const rules = `${"い".repeat(10_000)}\n${redLinesOf(CHIEF.persona.rules)[0]}`;
    const bot = make(olderChief(), { recorded: false, overrides: { soul, rules } });
    const encoded = encodeBotState(bot.state);
    const older = { ...bot, state: decode({ ...encoded, install: { ...encoded.install, templateRevision: 1 } }) as BotState };
    const offer = available(templateUpdateOffer(older));
    expect(() => planTemplateUpdate({ spec: older.spec, state: older.state, offer, chosen: new Set(["soul", "rules"]), model, driver: "claudeAgent", now: later })).toThrow(TEMPLATE_UPDATE_TOO_LONG);
  });
});

describe("red lines", () => {
  const tightened = TEMPLATE_HISTORY.tightened;

  it("are never dropped: a red line the new rules lack is kept", () => {
    const current = "- Be brief.\n- Red lines: never share the owner's address.";
    const next = "- Be briefer.\n- Red lines: no purchases.";
    expect(rulesWithRedLines(next, current, tightened)).toEqual({ rules: `${next}\n- Red lines: never share the owner's address.`, kept: ["- Red lines: never share the owner's address."] });
    // Added ones stay, and one the new rules carry is not repeated.
    expect(rulesWithRedLines(`${next}\n- Red lines: never share the owner's address.`, current, tightened).kept).toEqual([]);
  });

  it("a reworded red line is kept beside the new wording (revision 1 to today): the Bot is held to both", () => {
    const old = redLinesOf(OLD.revision1Rules);
    expect(old).toHaveLength(1);
    expect(TEMPLATE_HISTORY.reworded).toContain(old[0]);
    const today = redLinesOf(CHIEF.persona.rules);
    expect(today).not.toContain(old[0]);
    const result = rulesWithRedLines(CHIEF.persona.rules.trim(), OLD.revision1Rules, tightened);
    expect(result.kept).toEqual(old);
    expect(redLinesOf(result.rules)).toEqual([...today, ...old]);
  });

  it("only a recorded pair replaces a line: with one, the old line goes; without, it stays", () => {
    const old = redLinesOf(OLD.revision1Rules)[0]!;
    const replacement = redLinesOf(CHIEF.persona.rules)[0]!;
    expect(rulesWithRedLines(CHIEF.persona.rules.trim(), OLD.revision1Rules, { [old]: replacement }).kept).toEqual([]);
    expect(rulesWithRedLines(CHIEF.persona.rules.trim(), OLD.revision1Rules, {}).kept).toEqual([old]);
  });

  it("an update from a template revision that dropped one still keeps it in the Bot's rules", () => {
    const dropping: BotTemplate = { ...CHIEF, persona: { ...CHIEF.persona, rules: CHIEF.persona.rules.replace(/\n- Red lines:.*$/m, "\n- Keep briefs short.") } };
    const history: TemplateHistory = {
      tightened,
      reworded: TEMPLATE_HISTORY.reworded,
      templates: {
        ...TEMPLATE_HISTORY.templates,
        "chief-of-staff": [...TEMPLATE_HISTORY.templates["chief-of-staff"]!, { revision: NEWEST + 1, ...templateParts(dropping) }],
      },
    };
    const bot = make(CHIEF);
    const offer = available(templateUpdateOffer(bot, { find: (id) => (id === "chief-of-staff" ? dropping : findTemplate(id)), history }));
    const rules = offer.parts.find((part) => part.key === "rules")!;
    expect(rules.keptRedLines).toEqual(redLinesOf(CHIEF.persona.rules));
    const after = applied(bot, planTemplateUpdate({ spec: bot.spec, state: bot.state, offer, chosen: defaultTemplateParts(offer), model, driver: "claudeAgent", now: later }));
    for (const line of redLinesOf(CHIEF.persona.rules)) expect(after.spec.persona.rules).toContain(line);
    expect(after.files["AGENTS.md"]).toContain(redLinesOf(CHIEF.persona.rules)[0]);
  });
});

describe("planTemplateUndo", () => {
  it("restores every part byte for byte: bot.json, the persona files, the routine prompts and the state's record", () => {
    const bot = make(olderChief(), { recorded: false });
    const before = rendered(bot);
    const offer = available(templateUpdateOffer(bot));
    const after = applied(bot, planTemplateUpdate({ spec: bot.spec, state: bot.state, offer, chosen: defaultTemplateParts(offer), model, driver: "claudeAgent", now: later }));
    const undo = planTemplateUndo({ ...after, model, driver: "claudeAgent" });
    if (undo.kind !== "available") throw new Error(`no undo: ${undo.reason}`);
    for (const [path, contents] of Object.entries(before)) expect(undo.edit.files[path], path).toBe(contents);
    expect(undo.edit.files["bot.json"]).toBe(bot.files["bot.json"]);
    expect(undo.routinePrompts).toEqual(Object.fromEntries(bot.routines.map((routine) => [routine.id, routine.prompt])));
    const back = applied(after, undo);
    expect(back.spec).toEqual(bot.spec);
    expect(back.state.install).toEqual(bot.state.install);
    expect(back.state.templateUpdate).toBeUndefined();
    // And it is offered again, as before.
    expect(available(templateUpdateOffer(back)).parts).toHaveLength(offer.parts.length);
  });

  it("restores the recorded revision it replaced", () => {
    const bot = make(CHIEF);
    const encoded = encodeBotState(bot.state);
    const older = { ...bot, state: decode({ ...encoded, install: { ...encoded.install, templateRevision: NEWEST - 1 } }) as BotState, spec: { ...bot.spec, persona: { ...bot.spec.persona, soul: OLD.soul } } };
    const offer = available(templateUpdateOffer(older));
    const after = applied(older, planTemplateUpdate({ spec: older.spec, state: older.state, offer, chosen: defaultTemplateParts(offer), model, driver: "claudeAgent", now: later }));
    const undo = planTemplateUndo({ ...after, model, driver: "claudeAgent" });
    if (undo.kind !== "available") throw new Error(undo.reason);
    expect(applied(after, undo).state.install.templateRevision).toBe(NEWEST - 1);
  });

  it("is not offered once a part changed since the update, or when there was none", () => {
    const bot = make(olderChief(), { recorded: false });
    expect(planTemplateUndo({ ...bot, model, driver: "claudeAgent" })).toEqual({ kind: "none", reason: "nothing" });
    const offer = available(templateUpdateOffer(bot));
    const after = applied(bot, planTemplateUpdate({ spec: bot.spec, state: bot.state, offer, chosen: defaultTemplateParts(offer), model, driver: "claudeAgent", now: later }));
    const edited = { ...after, spec: { ...after.spec, persona: { ...after.spec.persona, rules: `${after.spec.persona.rules}\n- Mine.` } } };
    expect(planTemplateUndo({ ...edited, model, driver: "claudeAgent" })).toEqual({ kind: "none", reason: "changed-since" });
    const routineEdited = { ...after, routines: after.routines.map((routine, index) => (index === 0 ? { ...routine, prompt: "Mine." } : routine)) };
    expect(planTemplateUndo({ ...routineEdited, model, driver: "claudeAgent" })).toEqual({ kind: "none", reason: "changed-since" });
  });
});
