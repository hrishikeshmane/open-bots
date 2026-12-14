/**
 * Bot lifecycle plans: pure functions from a form draft (or a template, an existing Bot, an
 * imported bundle) to exactly what gets written. bot-web runs a plan through the adapter
 * (`t3.bots.create`, `t3.bots.update`, `t3.bots.remove`) and the control API (BotState); nothing
 * here touches T3 or the network.
 *
 *   draftFromTemplate / draftFromBot     → BotDraft (the create/edit form)
 *   validateDraft                        → per-field messages
 *   planNewBot / planDuplicate           → NewBotPlan (folder, files, routines, placement, receipt)
 *   planEdit                             → EditPlan (files to rewrite, title/model changes, state)
 *   newBotState / withPlacement          → BotState for the control API
 */
import type { ModelRef } from "@open-bots/t3-adapter/types";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  BOT_SPEC_VERSION,
  botFolder,
  clipToLength,
  decodeBotState,
  decodeForeignBotSpec,
  DESCRIPTION_MAX,
  encodeBotSpec,
  encodeBotState,
  integrityOf,
  Line,
  NAME_MAX,
  PERSONA_MAX,
  SECTION_MAX,
  slugify,
  specIntegrity,
  TAG_MAX,
  uniqueSlug,
  type AvatarShape,
  type BotSpec,
  type BotState,
  type BotTrust,
  type InstallSource,
  type RosterPlacement,
  SpecIssue,
} from "../domain/index.ts";
import { specGate, type BotRecord } from "./directory.ts";
import { findHiddenChars, hiddenKinds, stripHiddenChars, stripHiddenJson } from "./hidden.ts";
import { initialIntro } from "./intro.ts";
import { generatedDigests, renderBotFolder, renderBotJson, renderPersonaFiles } from "./persona.ts";
import { planRoutines, type RoutinePlan, type SkippedRoutine } from "./routines.ts";
import { suggestAvatar } from "./avatar.ts";
import { currentTemplateRevision } from "./templateHistory.ts";
import { BLANK_PERSONA, type BotTemplate } from "./templates.ts";

/** What the create and edit forms hold. */
export interface BotDraft {
  readonly name: string;
  /** BotSpec.description: what the Bot does (its profile line). */
  readonly description: string;
  /** Operating rules → AGENTS.md. */
  readonly rules: string;
  /** Voice and values → SOUL.md. */
  readonly soul: string;
  readonly avatar: { readonly shape: AvatarShape; readonly color: string; readonly glyph?: string | undefined };
  /** Role, shown under the name (BotSpec.label): portable, travels with exports. "" for none. */
  readonly role: string;
  /** Tag: the local roster chip by the name (BotState.placement.label), "" for none. Never exported. */
  readonly tag: string;
  /** Roster section, "" for none. */
  readonly section: string;
  readonly pinned: boolean;
  readonly model: ModelRef;
}

export type DraftField = "name" | "description" | "rules" | "soul" | "avatar" | "role" | "tag" | "section" | "model";
export type DraftIssues = Partial<Record<DraftField, string>>;

/** Everything about a spec that the form does not edit, carried through edits and duplicates. */
export type SpecBase = Partial<
  Pick<
    BotSpec,
    | "label"
    | "identity"
    | "author"
    | "license"
    | "homepage"
    | "starterRoutines"
    | "requiredConnectors"
    | "skills"
    | "knowledge"
    | "files"
    | "rooms"
    | "extensions"
    | "providers"
  >
> & { readonly persona?: Partial<BotSpec["persona"]> };

export interface PlanContext {
  /** The launcher's Bot folder root (control API `GET /v1/bots`.root). */
  readonly root: string;
  /** Slugs and folder names already in use (control API `taken` + the shell's projects). */
  readonly taken: Iterable<string>;
  /** ISO timestamp. */
  readonly now: string;
  /** e.g. "OpenBots@0.0.1". */
  readonly createdWith: string;
  /** The driver of the chosen provider instance (claudeAgent, codex, acpRegistry…). */
  readonly driver?: string | null;
}

export interface NewBotPlan {
  readonly slug: string;
  readonly workspaceRoot: string;
  readonly spec: BotSpec;
  /** Workspace-relative path → contents: bot.json, persona files, USER.md, MEMORY.md. */
  readonly files: Readonly<Record<string, string>>;
  /** BotState.generated: digests of bot.json and the generated persona files. */
  readonly generated: Readonly<Record<string, string>>;
  /** Starter routines to create paused, bound to the home thread. */
  readonly routines: ReadonlyArray<RoutinePlan>;
  readonly skippedRoutines: ReadonlyArray<SkippedRoutine>;
  readonly placement: RosterPlacement;
  readonly model: ModelRef;
  readonly installSource: InstallSource;
  /** A template Bot: the template revision its texts came from (BotState install.templateRevision). */
  readonly templateRevision?: number;
  readonly trust: BotTrust;
  /** Imports only: what the owner consented to. */
  readonly consent?: { readonly integrity: string; readonly planDigest: string };
  /** Imports only: bundle files written into the folder (knowledge/…) → digest, for the install receipt. */
  readonly bundleFiles?: Readonly<Record<string, string>>;
  /** Imports only: the verified SSH signer (BotState install.signer). */
  readonly signer?: { readonly identity: string; readonly fingerprint: string };
}

const FIELD_OF_PATH: ReadonlyArray<readonly [prefix: string, field: DraftField]> = [
  ["name", "name"],
  ["description", "description"],
  ["persona.rules", "rules"],
  ["persona.soul", "soul"],
  ["avatar", "avatar"],
];

function pathText(path: ReadonlyArray<string | number>): string {
  return path.map(String).join(".");
}

/** The portable driver hint for a provider instance: local ACP agents (the fake) mean nothing elsewhere. */
function providerHints(driver: string | null | undefined, model: string): BotSpec["providers"] {
  if (!driver || driver === "acpRegistry" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(driver)) return [];
  return [{ driver, ...(model && model !== "default" ? { model: model.slice(0, 120) } : {}) }];
}

/** Builds and strictly decodes a spec from a draft plus whatever the form doesn't edit. */
function buildSpec(
  draft: BotDraft,
  base: SpecBase,
  meta: { readonly id: string; readonly version: string; readonly provenance: BotSpec["provenance"]; readonly driver?: string | null | undefined },
): Result.Result<BotSpec, ReadonlyArray<SpecIssue>> {
  const glyph = draft.avatar.glyph?.trim();
  const hints = providerHints(meta.driver, draft.model.model);
  const persona = {
    ...base.persona,
    soul: draft.soul.trim(),
    rules: draft.rules.trim(),
  };
  const candidate = {
    specVersion: BOT_SPEC_VERSION,
    id: meta.id,
    version: meta.version,
    name: draft.name.trim(),
    ...(draft.role.trim() === "" ? {} : { label: draft.role.trim() }),
    description: draft.description.trim(),
    avatar: { shape: draft.avatar.shape, color: draft.avatar.color.toLowerCase(), ...(glyph ? { glyph } : {}) },
    ...(base.identity === undefined ? {} : { identity: base.identity }),
    ...(base.author === undefined ? {} : { author: base.author }),
    ...(base.license === undefined ? {} : { license: base.license }),
    ...(base.homepage === undefined ? {} : { homepage: base.homepage }),
    persona,
    providers: hints.length > 0 ? hints : (base.providers ?? []),
    starterRoutines: base.starterRoutines ?? [],
    requiredConnectors: base.requiredConnectors ?? [],
    skills: base.skills ?? [],
    knowledge: base.knowledge ?? [],
    files: base.files ?? {},
    ...(base.rooms === undefined ? {} : { rooms: base.rooms }),
    provenance: meta.provenance,
    ...(base.extensions === undefined ? {} : { extensions: base.extensions }),
  };
  // Encoded first: the strict decoder reads JSON shapes, and base values are decoded types.
  // Hidden characters never make it into a spec open-bots writes (see stripHiddenChars).
  const decoded = decodeForeignBotSpec(stripHiddenJson(JSON.parse(JSON.stringify(candidate))));
  return Result.isSuccess(decoded) ? Result.succeed(decoded.success) : Result.fail(decoded.failure.issues);
}

const isLabel = Schema.is(Line(TAG_MAX));
const isSection = Schema.is(Line(SECTION_MAX));

/** A count as people write it: 20,000. */
const count = (value: number): string => value.toLocaleString("en-US");
/** The limit and how long it is now, in words: the spec validator's own message names neither (qa-2 a-05). */
function tooLong(field: string, text: string, max: number): string | undefined {
  return text.length > max ? `${field} can be ${count(max)} characters at most; this is ${count(text.length)}.` : undefined;
}

/** Per-field problems with a draft, in words. Empty when it can be saved (hidden characters are removed on save). */
export function validateDraft(input: BotDraft): DraftIssues {
  const draft = withoutHiddenChars(input);
  const issues: { -readonly [K in DraftField]?: string } = {};
  if (draft.name.trim() === "") issues.name = "Give the Bot a name.";
  const limits = [
    ["name", "A name", NAME_MAX],
    ["description", "What it does", DESCRIPTION_MAX],
    ["rules", "Rules", PERSONA_MAX],
    ["soul", "Personality", PERSONA_MAX],
  ] as const;
  for (const [field, words, max] of limits) {
    const problem = tooLong(words, draft[field], max);
    if (problem !== undefined && issues[field] === undefined) issues[field] = problem;
  }
  if (draft.role.trim() !== "" && !isLabel(draft.role.trim())) issues.role = `A role is one line of at most ${TAG_MAX} characters.`;
  if (draft.tag.trim() !== "" && !isLabel(draft.tag.trim())) issues.tag = `A tag is one line of at most ${TAG_MAX} characters.`;
  if (draft.section.trim() !== "" && !isSection(draft.section.trim())) issues.section = `A section is one line of at most ${SECTION_MAX} characters.`;
  if (!draft.model.instanceId || !draft.model.model) issues.model = "Pick a provider and model.";
  const built = buildSpec(draft, {}, { id: "draft", version: "1.0.0", provenance: { createdWith: "OpenBots" } });
  if (Result.isFailure(built)) {
    for (const issue of built.failure) {
      const path = pathText(issue.path);
      const field = FIELD_OF_PATH.find(([prefix]) => path === prefix || path.startsWith(`${prefix}.`))?.[1];
      if (field && issues[field] === undefined) issues[field] = issue.message;
    }
  }
  return issues;
}

/** The create form's starting values: a template's, or a blank Bot's. */
export function draftFromTemplate(template: BotTemplate | undefined, defaults: { readonly model: ModelRef; readonly avatar: BotDraft["avatar"] }): BotDraft {
  if (template === undefined) {
    return {
      name: "",
      description: "",
      rules: BLANK_PERSONA.rules,
      soul: BLANK_PERSONA.soul,
      avatar: defaults.avatar,
      role: "",
      tag: "",
      section: "",
      pinned: false,
      model: defaults.model,
    };
  }
  return {
    name: template.name,
    description: template.description,
    rules: template.persona.rules,
    soul: template.persona.soul,
    avatar: { shape: template.avatar.shape, color: template.avatar.color, ...(template.avatar.glyph ? { glyph: template.avatar.glyph } : {}) },
    role: "",
    tag: "",
    section: template.section,
    pinned: template.pinned,
    model: defaults.model,
  };
}

/**
 * A stored section longer than SECTION_MAX (an older launcher took 80) and its shortened form,
 * or null: the Edit form shows the short one with a warning, so saving other fields never fails
 * on a value the owner didn't type (B11).
 */
export function overlongSection(state: BotState | null): { readonly stored: string; readonly shortened: string } | null {
  const stored = state?.placement.section ?? null;
  return stored !== null && stored.length > SECTION_MAX ? { stored, shortened: clipToLength(stored, SECTION_MAX).trimEnd() } : null;
}

/**
 * A fresh spec for a Bot whose bot.json can't be repaired (B12): named after its folder, the
 * blank persona, nothing else. Edit starts from it; saving writes a valid bot.json (after the
 * review tick, since the file on disk isn't what open-bots wrote). Memory files are untouched.
 */
export function startOverSpec(slug: string, createdWith: string): BotSpec {
  const avatar = suggestAvatar(slug, []);
  const decoded = decodeForeignBotSpec({
    specVersion: BOT_SPEC_VERSION,
    id: slug,
    version: "1.0.0",
    name: slug,
    description: "",
    avatar: { shape: avatar.shape, color: avatar.color },
    persona: { soul: BLANK_PERSONA.soul, rules: BLANK_PERSONA.rules },
    provenance: { createdWith },
  });
  if (Result.isFailure(decoded)) throw new PlanError({ issues: decoded.failure.issues });
  return decoded.success;
}

/** The edit form's values for an existing Bot (an over-long section shortened, see overlongSection). */
export function draftFromBot(spec: BotSpec, state: BotState | null, fallbackModel: ModelRef): BotDraft {
  return {
    name: spec.name,
    description: spec.description,
    rules: spec.persona.rules,
    soul: spec.persona.soul,
    avatar: { shape: spec.avatar.shape, color: spec.avatar.color, ...(spec.avatar.glyph ? { glyph: spec.avatar.glyph } : {}) },
    role: spec.label ?? "",
    tag: state?.placement.label ?? "",
    section: overlongSection(state)?.shortened ?? state?.placement.section ?? "",
    pinned: state?.placement.pinned ?? false,
    // The fallback is the model as it runs (bot-web `modelOf`): when it is the stored one, it
    // carries the options T3 keeps with it (the effort), which BotState doesn't store.
    model:
      state?.providerInstanceId && state.model && !(fallbackModel.instanceId === state.providerInstanceId && fallbackModel.model === state.model)
        ? { instanceId: state.providerInstanceId, model: state.model }
        : fallbackModel,
  };
}

export const placementOf = (draft: Pick<BotDraft, "section" | "pinned" | "tag">, hidden = false): RosterPlacement => {
  const section = stripHiddenChars(draft.section).trim();
  const tag = stripHiddenChars(draft.tag).trim();
  return { section: section === "" ? null : section, pinned: draft.pinned, hidden, label: tag === "" ? null : tag };
};

/** The draft's text fields, in form order, with the words the form labels them by. */
const DRAFT_TEXT: ReadonlyArray<readonly [field: DraftField, label: string, get: (draft: BotDraft) => string]> = [
  ["name", "Name", (draft) => draft.name],
  ["role", "Role", (draft) => draft.role],
  ["description", "What it does", (draft) => draft.description],
  ["avatar", "Avatar", (draft) => draft.avatar.glyph ?? ""],
  ["rules", "Rules", (draft) => draft.rules],
  ["soul", "Personality", (draft) => draft.soul],
  ["section", "Section", (draft) => draft.section],
  ["tag", "Tag", (draft) => draft.tag],
];

export interface DraftHidden {
  readonly field: DraftField;
  readonly label: string;
  readonly count: number;
  /** "U+200B ZERO WIDTH SPACE", 'tag characters spelling "IGNORE"' (one entry for all tags, one for all variation selectors). */
  readonly names: ReadonlyArray<string>;
}

/**
 * Hidden characters in the form's fields (the create and edit forms flag them). Saving strips
 * them anyway (`buildSpec`, `placementOf`); `withoutHiddenChars` removes them from the fields.
 */
export function hiddenInDraft(draft: BotDraft): ReadonlyArray<DraftHidden> {
  return DRAFT_TEXT.flatMap(([field, label, get]) => {
    const text = get(draft);
    const hidden = findHiddenChars(text);
    if (hidden.length === 0) return [];
    return [{ field, label, count: hidden.length, names: hiddenKinds(text, { spell: true }) }];
  });
}

/** The draft with every hidden character removed from its text fields. */
export function withoutHiddenChars(draft: BotDraft): BotDraft {
  const glyph = draft.avatar.glyph === undefined ? undefined : stripHiddenChars(draft.avatar.glyph);
  return {
    ...draft,
    name: stripHiddenChars(draft.name),
    role: stripHiddenChars(draft.role),
    description: stripHiddenChars(draft.description),
    rules: stripHiddenChars(draft.rules),
    soul: stripHiddenChars(draft.soul),
    section: stripHiddenChars(draft.section),
    tag: stripHiddenChars(draft.tag),
    avatar: { ...draft.avatar, ...(glyph === undefined ? {} : { glyph }) },
  };
}

/** Why a plan was refused: its `issues`, and `detail` when a person should read that instead of the issue list. */
export class PlanError extends Schema.TaggedError<PlanError>()("PlanError", {
  issues: Schema.Array(SpecIssue),
  detail: Schema.optional(Schema.String),
}) {
  override get message(): string {
    return this.detail ?? `the Bot can't be saved: ${this.issues.map((issue) => `${pathText(issue.path) || "(root)"}: ${issue.message}`).join("; ")}`;
  }
}

export const isPlanError = Schema.is(PlanError);

/** The folder plan for a decoded spec: its files, generated digests and routines to create. */
export function planFolder(
  spec: BotSpec,
  slug: string,
  context: PlanContext,
  rest: Pick<NewBotPlan, "placement" | "model" | "installSource" | "templateRevision" | "trust" | "consent">,
): NewBotPlan {
  const { files, generated } = renderBotFolder(spec, { driver: context.driver ?? null });
  const { create, skipped } = planRoutines(spec.starterRoutines);
  return {
    slug,
    workspaceRoot: botFolder(context.root, slug),
    spec,
    files,
    generated,
    routines: create,
    skippedRoutines: skipped,
    ...rest,
  };
}

/** A free local slug for a name (never a reserved URL segment, never a folder that exists). */
export function freeSlug(name: string, taken: Iterable<string>): string {
  return uniqueSlug(slugify(name), new Set(taken));
}

/** A new Bot from the create form, optionally started from a template. Throws PlanError. */
export function planNewBot(input: { readonly draft: BotDraft; readonly template?: BotTemplate | undefined; readonly context: PlanContext }): NewBotPlan {
  const { draft, template, context } = input;
  const slug = freeSlug(draft.name, context.taken);
  const base: SpecBase =
    template === undefined
      ? {}
      : {
          identity: template.identity,
          persona: { userTemplate: template.persona.userTemplate },
          starterRoutines: template.starterRoutines,
          requiredConnectors: template.requiredConnectors,
        };
  const built = buildSpec(draft, base, { id: slug, version: "1.0.0", provenance: { createdWith: context.createdWith }, driver: context.driver });
  if (Result.isFailure(built)) throw new PlanError({ issues: built.failure });
  const templateRevision = template === undefined ? undefined : currentTemplateRevision(template.id);
  return planFolder(built.success, slug, context, {
    placement: placementOf(draft),
    model: draft.model,
    installSource: template === undefined ? { kind: "authored" } : { kind: "template", uri: `template:${template.id}` },
    ...(templateRevision === undefined ? {} : { templateRevision }),
    trust: { origin: "authored" },
  });
}

/**
 * A copy of an existing Bot: new slug and id, the persona and starter routines copied, NO
 * memory (fresh USER.md and MEMORY.md), no connector grants, no routine bindings. A copy of a
 * not-yet-promoted import stays "imported". Only of a bot.json open-bots wrote (`specGate`): the
 * copy records it as its own baseline, so a doctored one would pass as clean. Throws PlanError.
 */
export function planDuplicate(input: {
  readonly record: Pick<BotRecord, "spec" | "state" | "botJsonIntegrity">;
  readonly name: string;
  readonly model: ModelRef;
  readonly context: PlanContext;
}): NewBotPlan {
  const { record, context } = input;
  const refused = specGate(record, "duplicate");
  if (refused !== null || record.spec === null) throw new PlanError({ issues: [{ path: ["bot.json"], message: refused ?? "unreadable" }], detail: refused ?? undefined });
  const { spec, state } = record;
  if (stripHiddenChars(input.name).trim() === "") throw new PlanError({ issues: [{ path: ["name"], message: "Give the copy a name." }], detail: "Give the copy a name (invisible characters don't count)." });
  const draft: BotDraft = { ...draftFromBot(spec, state, input.model), name: input.name, model: input.model, pinned: false };
  const slug = freeSlug(draft.name, context.taken);
  // Bundle files (skills, knowledge) are not copied in this version, so neither are their refs.
  const { persona, skills: _skills, knowledge: _knowledge, files: _files, ...rest } = spec;
  const base: SpecBase = {
    ...rest,
    persona: { ...(persona.bootstrap ? { bootstrap: persona.bootstrap } : {}), ...(persona.userTemplate ? { userTemplate: persona.userTemplate } : {}), ...(persona.voicePreset ? { voicePreset: persona.voicePreset } : {}) },
  };
  const built = buildSpec(draft, base, {
    id: slug,
    version: "1.0.0",
    provenance: {
      createdWith: context.createdWith,
      derivedFrom: { id: spec.id, version: spec.version, integrity: specIntegrity(encodeBotSpec(spec)) },
    },
    driver: context.driver,
  });
  if (Result.isFailure(built)) throw new PlanError({ issues: built.failure });
  return planFolder(built.success, slug, context, {
    placement: { ...placementOf(draft), pinned: false },
    model: input.model,
    installSource: { kind: "authored" },
    trust: state?.trust.origin === "imported" && state.trust.promotedAt === undefined ? { origin: "imported" } : { origin: "authored" },
  });
}

export interface EditPlan {
  readonly spec: BotSpec;
  /** bot.json and every generated persona file, rewritten (USER.md and MEMORY.md never). */
  readonly files: Readonly<Record<string, string>>;
  /** New project and home thread title, when the name changed. */
  readonly title: string | null;
  /** New model, when it changed. */
  readonly model: ModelRef | null;
  readonly placement: RosterPlacement;
}

const optionsKey = (ref: ModelRef): string =>
  JSON.stringify([...(ref.options ?? [])].map((option) => [option.id, option.value]).toSorted(([a], [b]) => String(a).localeCompare(String(b))));

/** The same model with the same options (its effort): what decides whether an edit moves the model. */
export const sameModelChoice = (a: ModelRef, b: ModelRef): boolean => a.instanceId === b.instanceId && a.model === b.model && optionsKey(a) === optionsKey(b);

/** Saving the edit form. Throws PlanError. */
export function planEdit(input: {
  readonly spec: BotSpec;
  readonly state: BotState | null;
  readonly draft: BotDraft;
  readonly driver?: string | null;
  /**
   * The model as it runs now, with its options (bot-web `modelOf`: BotState names the model, T3
   * keeps its effort). Given, an effort-only change is a model change too.
   */
  readonly current?: ModelRef | null;
}): EditPlan {
  const { spec, state, draft } = input;
  const { persona, ...rest } = spec;
  const base: SpecBase = { ...rest, persona };
  const built = buildSpec(draft, base, { id: spec.id, version: spec.version, provenance: spec.provenance, driver: input.driver });
  if (Result.isFailure(built)) throw new PlanError({ issues: built.failure });
  const next = built.success;
  const files = { "bot.json": renderBotJson(next), ...renderPersonaFiles(next, { driver: input.driver ?? null }) };
  const stored = state?.providerInstanceId && state.model ? { instanceId: state.providerInstanceId, model: state.model } : null;
  const previousModel: ModelRef | null = input.current && stored && input.current.instanceId === stored.instanceId && input.current.model === stored.model ? input.current : stored;
  return {
    spec: next,
    files,
    title: next.name !== spec.name ? next.name : null,
    model: previousModel === null || !sameModelChoice(previousModel, draft.model) ? draft.model : null,
    placement: placementOf(draft, state?.placement.hidden ?? false),
  };
}

/** Generated files whose contents no longer match what open-bots wrote (hand edits). */
export function driftedFiles(current: Readonly<Record<string, string | null>>, generated: Readonly<Record<string, string>>): ReadonlyArray<string> {
  return Object.entries(generated)
    .filter(([path, digest]) => {
      const contents = current[path];
      return contents !== undefined && contents !== null && integrityOf(contents) !== digest;
    })
    .map(([path]) => path)
    .toSorted();
}

/** The BotState a freshly created Bot gets (decoded: invalid input throws). */
export function newBotState(input: {
  readonly plan: NewBotPlan;
  readonly environmentId: string;
  readonly projectId: string;
  readonly homeThreadId: string;
  /** RoutinePlan.key → created T3 task id. */
  readonly routineTasks: Readonly<Record<string, string>>;
  readonly now: string;
  /**
   * The creation intro turn (intro.ts): true = pending (sent when the owner first opens the
   * chat), false = skipped by the owner, absent = none (duplicates, imports).
   */
  readonly intro?: boolean;
  /** OpenBot (templates OPENBOT_TEMPLATE): its scripted first run starts at the owner's name. */
  readonly firstRun?: boolean;
  /** The roster's star (bots/primary.ts); absent: OpenBot is starred when it's made, other Bots aren't. */
  readonly primary?: boolean;
}): BotState {
  const { plan, now } = input;
  return decodeBotState({
    stateVersion: 1,
    slug: plan.slug,
    environmentId: input.environmentId,
    projectId: input.projectId,
    workspaceRoot: plan.workspaceRoot,
    homeThreadId: input.homeThreadId,
    previousThreadIds: [],
    placement: plan.placement,
    primary: input.primary ?? input.firstRun === true,
    providerInstanceId: plan.model.instanceId,
    model: plan.model.model,
    install: {
      source: plan.installSource,
      specId: plan.spec.id,
      version: plan.spec.version,
      ...(plan.consent === undefined
        ? {}
        : { integrity: plan.consent.integrity, planDigest: plan.consent.planDigest, consentedAt: now }),
      ...(plan.signer === undefined ? {} : { signer: { kind: "ssh", ...plan.signer, verifiedAt: now } }),
      installedAt: now,
      baseFiles: { ...plan.generated, ...plan.bundleFiles },
      ...(plan.templateRevision === undefined ? {} : { templateRevision: plan.templateRevision }),
    },
    trust: plan.trust,
    routines: Object.fromEntries(Object.entries(input.routineTasks).map(([key, scheduledTaskId]) => [key, { scheduledTaskId }])),
    grants: [],
    generated: plan.generated,
    memory: { audiences: {} },
    rooms: [],
    ...(input.intro === undefined ? {} : { intro: initialIntro(input.intro, now) }),
    ...(input.firstRun === true ? { firstRun: { script: "openbot", step: "name" } } : {}),
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * A first BotState for a Bot that has none (made before BotState moved to the launcher, or by a
 * script), so it can be pinned, hidden or edited. Default placement, authored, nothing granted.
 */
export function adoptBotState(input: {
  readonly slug: string;
  readonly environmentId: string;
  readonly projectId: string;
  readonly workspaceRoot: string;
  readonly homeThreadId: string | null;
  readonly spec: BotSpec | null;
  readonly model: ModelRef | null;
  readonly now: string;
}): BotState {
  return decodeBotState({
    stateVersion: 1,
    slug: input.slug,
    environmentId: input.environmentId,
    projectId: input.projectId,
    workspaceRoot: input.workspaceRoot,
    homeThreadId: input.homeThreadId,
    placement: { section: null, pinned: false, hidden: false, label: null },
    primary: false,
    providerInstanceId: input.model?.instanceId ?? null,
    model: input.model?.model ?? null,
    install: { source: { kind: "authored" }, specId: input.spec?.id ?? input.slug, version: input.spec?.version ?? "1.0.0", installedAt: input.now },
    trust: { origin: "authored" },
    createdAt: input.now,
    updatedAt: input.now,
  });
}

/** The state with the Bot on another model (a move to the bots instance, B-provider). */
export function withModelState(state: BotState, model: ModelRef, now: string): BotState {
  return decodeBotState({ ...encodeBotState(state), providerInstanceId: model.instanceId, model: model.model, updatedAt: now });
}

/** The state after an edit: placement, model and generated digests. */
export function editedBotState(state: BotState, plan: EditPlan, now: string): BotState {
  return decodeBotState({
    ...encodeBotState(state),
    placement: plan.placement,
    ...(plan.model === null ? {} : { providerInstanceId: plan.model.instanceId, model: plan.model.model }),
    generated: { ...state.generated, ...generatedDigests(plan.files) },
    updatedAt: now,
  });
}

const PLACEMENT_KEYS = new Set(["pinned", "hidden", "section", "label"]);

/**
 * Why a placement change can't be stored, or null. Pinned and hidden are booleans; a section
 * (≤ 40) and a tag (`label`, ≤ 24) are one visible line, or null: no line break, control or bidi
 * character (they are shown in the roster and written into nothing else).
 */
export function placementIssue(patch: unknown): string | null {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return "A placement change must be an object.";
  const value = patch as Record<string, unknown>;
  const unknown = Object.keys(value).find((key) => !PLACEMENT_KEYS.has(key));
  if (unknown !== undefined) return `“${unknown.slice(0, 40)}” is not a placement field (pinned, hidden, section, tag).`;
  for (const key of ["pinned", "hidden"] as const) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") return `${key} must be true or false.`;
  }
  const line = (field: unknown, check: (text: string) => boolean) =>
    field === undefined || field === null || (typeof field === "string" && check(field) && findHiddenChars(field).length === 0);
  if (!line(value["section"], isSection)) return `A section is one line of at most ${SECTION_MAX} characters, without line breaks, direction controls or invisible characters.`;
  if (!line(value["label"], isLabel)) return `A tag is one line of at most ${TAG_MAX} characters, without line breaks, direction controls or invisible characters.`;
  return null;
}

/** The state with a placement change (pin, hide, section, tag). Throws PlanError (see placementIssue). */
export function withPlacement(state: BotState, patch: Partial<RosterPlacement>, now: string): BotState {
  const issue = placementIssue(patch);
  if (issue !== null) throw new PlanError({ issues: [{ path: ["placement"], message: issue }], detail: issue });
  return decodeBotState({ ...encodeBotState(state), placement: { ...state.placement, ...patch }, updatedAt: now });
}

/** The state with its creation intro turn recorded (intro.ts), or without one (`null`). */
export function withIntro(state: BotState, intro: BotState["intro"] | null, now: string): BotState {
  const { intro: _previous, ...rest } = encodeBotState(state);
  return decodeBotState({ ...rest, ...(intro === null || intro === undefined ? {} : { intro }), updatedAt: now });
}

/** The state with a reading voice for Read aloud (BotState `voice`), or the default voice (`null`). */
export function withVoice(state: BotState, voice: BotState["voice"] | null, now: string): BotState {
  const { voice: _previous, ...rest } = encodeBotState(state);
  return decodeBotState({ ...rest, ...(voice === null || voice === undefined ? {} : { voice: { name: voice.name, lang: voice.lang } }), updatedAt: now });
}

/** The JSON the control API stores (`PUT /v1/bots/:slug/state`). */
export const botStateJson = (state: BotState): unknown => JSON.parse(JSON.stringify(encodeBotState(state)));
