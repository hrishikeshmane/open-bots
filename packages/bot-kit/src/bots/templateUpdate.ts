/**
 * Updating a template Bot to its template's newest revision, on the owner's tap (never by itself).
 *
 * A Bot keeps three kinds of text from its template: who it is (bot.json `persona.soul` → SOUL.md),
 * its rules (`persona.rules` → AGENTS.md's Operating rules) and each starter routine's prompt (the
 * T3 scheduled task BotState.routines binds, and bot.json's `starterRoutines` copy). The standing
 * rules every Bot gets are not here: the launcher's refresh brings those up to date by itself
 * (refresh.ts, control/personaRefresh.mjs).
 *
 *   templateUpdateOffer   what a newer revision would change, part by part, with the text before
 *                         and after; each part is "untouched" (still a template's own text: updated
 *                         unless the owner unticks it) or "edited" (hand-written: kept unless ticked)
 *   planTemplateUpdate    the chosen parts as an EditPlan (bot.json, the persona files), the routine
 *                         prompts to write, and the BotState change (the new revision, the Undo record)
 *   planTemplateUndo      the last update undone, byte for byte, while what it wrote is still there
 *
 * Where a Bot came from: BotState install.source `template:<id>` and, since it is recorded,
 * install.templateRevision. An older Bot's origin is read off its texts: a part that equals a known
 * revision of its template exactly (templateHistory.json). Nothing matches and nothing is recorded:
 * unknown origin, nothing is offered. A template that no longer exists: nothing is offered.
 *
 * Red lines (the rules' "- Red lines: …" lines) are only ever added or tightened by an update: a red
 * line of the Bot's rules that the new rules lack is kept, appended to them, unless the history
 * records the new rules' line as its tighter replacement, a pair only a person adds (`tightened`,
 * empty today). A red line a revision merely reworded is kept beside the new wording.
 *
 * Pure (no I/O). bot-web applies the plan through the edit form's own save (saveBot).
 */
import type { ModelRef } from "@open-bots/t3-adapter/types";

import { decodeBotState, encodeBotState, utf8, type BotSpec, type BotState, type TemplateUpdateRecord } from "../domain/index.ts";
import { draftFromBot, planEdit, PlanError, type EditPlan } from "./plan.ts";
import { partDigest, redLinesOf, TEMPLATE_HISTORY, type TemplateHistory } from "./templateHistory.ts";
import { findTemplate, type BotTemplate } from "./templates.ts";

/** A part of a Bot that comes from its template: "soul", "rules" or "routine:<RoutineSpec.id>". */
export type TemplatePartKey = "soul" | "rules" | `routine:${string}`;

export interface TemplatePartChange {
  readonly key: TemplatePartKey;
  /** What a person calls it: "Who it is", "Its rules", "Morning brief" (the routine's title as it is now). */
  readonly label: string;
  readonly kind: "soul" | "rules" | "routine";
  /** The Bot's text now, as stored. */
  readonly before: string;
  /** The text the update writes. */
  readonly after: string;
  /** Hand-written (matches no revision of the template): kept unless the owner ticks it. */
  readonly edited: boolean;
  /** Red lines of `before` that the new rules lack and the update keeps (appended to `after`). */
  readonly keptRedLines: ReadonlyArray<string>;
  /** A routine part: its RoutineSpec id and the T3 task that runs it. */
  readonly routine?: { readonly id: string; readonly taskId: string };
}

export type TemplateUpdateNone =
  /** Not made from a first-party template (authored, a duplicate, an import). */
  | "not-template"
  /** Its template is no longer in this OpenBots. */
  | "template-gone"
  /** Nothing recorded and no part matches a known revision exactly. */
  | "unknown-origin"
  /** Already on the newest revision, or every part already reads as it does. */
  | "current"
  /** bot.json or the stored state doesn't read. */
  | "unreadable";

export type TemplateUpdateOffer =
  | { readonly kind: "none"; readonly reason: TemplateUpdateNone }
  | {
      readonly kind: "available";
      readonly templateId: string;
      /** The revision the Bot is on (recorded, else the newest one a part matches), or null. */
      readonly from: number | null;
      readonly to: number;
      /** Every part whose text would change, soul first, then rules, then routines in template order. */
      readonly parts: ReadonlyArray<TemplatePartChange>;
    };

/** One of the Bot's live routines (t3-adapter RoutineView): its task id, title and prompt now. */
export interface LiveRoutine {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
}

export interface TemplateSource {
  readonly find: (id: string) => BotTemplate | undefined;
  readonly history: TemplateHistory;
}

const DEFAULT_SOURCE: TemplateSource = { find: findTemplate, history: TEMPLATE_HISTORY };

export const TEMPLATE_UPDATE_COPY = {
  line: "A newer version of this Bot's template is available",
  review: "Review",
  soul: "Who it is",
  rules: "Its rules",
} as const;

/** The template id of a Bot made from one (`template:<id>`), or null. */
export function templateIdOf(state: Pick<BotState, "install"> | null | undefined): string | null {
  const source = state?.install.source;
  if (source?.kind !== "template" || !source.uri?.startsWith("template:")) return null;
  return source.uri.slice("template:".length);
}

/**
 * The rules an update writes: the template's new rules, plus every red line of the Bot's rules
 * now that they lack, unless its reviewed tighter replacement is in them. Never fewer red lines.
 */
export function rulesWithRedLines(next: string, current: string, tightened: Readonly<Record<string, string>>): { readonly rules: string; readonly kept: ReadonlyArray<string> } {
  const have = new Set(redLinesOf(next));
  const kept = redLinesOf(current).filter((line) => !have.has(line) && !(tightened[line] !== undefined && have.has(tightened[line])));
  return { rules: kept.length === 0 ? next : `${next}\n${kept.join("\n")}`, kept };
}

/** What a newer revision of the Bot's template would change. `routines`: the Bot's live routines (any extra are ignored). */
export function templateUpdateOffer(
  input: { readonly spec: BotSpec | null; readonly state: BotState | null; readonly routines: ReadonlyArray<LiveRoutine> },
  source: TemplateSource = DEFAULT_SOURCE,
): TemplateUpdateOffer {
  const { spec, state } = input;
  if (state === null || spec === null) return { kind: "none", reason: "unreadable" };
  const templateId = templateIdOf(state);
  if (templateId === null) return { kind: "none", reason: "not-template" };
  const template = source.find(templateId);
  const revisions = Object.hasOwn(source.history.templates, templateId) ? (source.history.templates[templateId] ?? []) : [];
  const newest = revisions.at(-1);
  if (template === undefined || newest === undefined) return { kind: "none", reason: "template-gone" };
  const known = (pick: (revision: (typeof revisions)[number]) => string | undefined, text: string): number | null => {
    const digest = partDigest(text);
    const matches = revisions.filter((revision) => pick(revision) === digest).map((revision) => revision.revision);
    return matches.length === 0 ? null : Math.max(...matches);
  };
  const parts: Array<TemplatePartChange & { readonly match: number | null }> = [];
  const consider = (part: Omit<TemplatePartChange, "edited"> & { readonly match: number | null }) => {
    if (part.before.trim() === part.after.trim()) return;
    parts.push({ ...part, edited: part.match === null });
  };
  consider({ key: "soul", kind: "soul", label: TEMPLATE_UPDATE_COPY.soul, before: spec.persona.soul, after: template.persona.soul.trim(), keptRedLines: [], match: known((r) => r.soul, spec.persona.soul) });
  const rules = rulesWithRedLines(template.persona.rules.trim(), spec.persona.rules, source.history.tightened);
  consider({ key: "rules", kind: "rules", label: TEMPLATE_UPDATE_COPY.rules, before: spec.persona.rules, after: rules.rules, keptRedLines: rules.kept, match: known((r) => r.rules, spec.persona.rules) });
  for (const routine of template.starterRoutines) {
    // Only a routine the Bot still has: one the owner deleted is never made again here.
    const taskId = state.routines[routine.id]?.scheduledTaskId;
    const live = taskId === undefined ? undefined : input.routines.find((candidate) => candidate.id === taskId);
    if (live === undefined || taskId === undefined) continue;
    consider({
      key: `routine:${routine.id}`,
      kind: "routine",
      label: live.title.trim() || routine.title,
      before: live.prompt,
      after: routine.prompt.trim(),
      keptRedLines: [],
      routine: { id: routine.id, taskId },
      match: known((r) => r.routines[routine.id], live.prompt),
    });
  }
  const recorded = state.install.templateRevision ?? null;
  // Every text that matches a revision, current ones included, tells which revision the Bot is on.
  const matched = [
    known((r) => r.soul, spec.persona.soul),
    known((r) => r.rules, spec.persona.rules),
    ...parts.filter((part) => part.kind === "routine").map((part) => part.match),
  ].filter((match): match is number => match !== null);
  const from = recorded ?? (matched.length === 0 ? null : Math.max(...matched));
  if (recorded !== null) {
    // Recorded: offered once, for each newer revision; an update (whatever it took) records it.
    if (recorded >= newest.revision || parts.length === 0) return { kind: "none", reason: "current" };
  } else {
    if (matched.length === 0) return { kind: "none", reason: "unknown-origin" };
    // Not recorded: only when some part is still an older revision's own text.
    if (!parts.some((part) => !part.edited)) return { kind: "none", reason: "current" };
  }
  return { kind: "available", templateId, from, to: newest.revision, parts: parts.map(({ match: _match, ...part }) => part) };
}

/** The parts an update changes unless the owner says otherwise: every one still the template's own text. */
export const defaultTemplateParts = (offer: Extract<TemplateUpdateOffer, { kind: "available" }>): ReadonlySet<TemplatePartKey> =>
  new Set(offer.parts.filter((part) => !part.edited).map((part) => part.key));

export interface TemplateUpdatePlan {
  /** The edit form's plan for bot.json and the persona files (saveBot), or null when no persona part changes. */
  readonly edit: EditPlan;
  /** T3 task id → its new prompt. */
  readonly routinePrompts: Readonly<Record<string, string>>;
  /** The BotState after the save (applied on top of the save's own state change). */
  readonly withState: (state: BotState) => BotState;
}

const editFor = (input: { readonly spec: BotSpec; readonly state: BotState; readonly model: ModelRef; readonly driver: string | null }, soul: string, rules: string, starterRoutines: BotSpec["starterRoutines"]): EditPlan =>
  planEdit({
    spec: { ...input.spec, starterRoutines },
    state: input.state,
    draft: { ...draftFromBot(input.spec, input.state, input.model), soul, rules },
    driver: input.driver,
    current: input.model,
  });

/**
 * The chosen parts of `offer` as a save. `model`: the model as the Bot runs it (bot-web `modelOf`),
 * so the save moves nothing; `driver`: its instance's driver (Codex reads only AGENTS.md).
 * A chosen key the offer doesn't list is ignored.
 */
export function planTemplateUpdate(input: {
  readonly spec: BotSpec;
  readonly state: BotState;
  readonly offer: Extract<TemplateUpdateOffer, { kind: "available" }>;
  readonly chosen: ReadonlySet<TemplatePartKey>;
  readonly model: ModelRef;
  readonly driver: string | null;
  readonly now: string;
}): TemplateUpdatePlan {
  const { spec, state, offer } = input;
  const take = (key: TemplatePartKey) => offer.parts.find((part) => part.key === key && input.chosen.has(key));
  const soul = take("soul");
  const rules = take("rules");
  const routines = offer.parts.filter((part) => part.kind === "routine" && input.chosen.has(part.key) && part.routine !== undefined);
  const starterRoutines = spec.starterRoutines.map((routine) => {
    const part = routines.find((candidate) => candidate.routine?.id === routine.id);
    return part === undefined ? routine : { ...routine, prompt: part.after };
  });
  const record: TemplateUpdateRecord = {
    at: input.now,
    from: state.install.templateRevision ?? null,
    to: offer.to,
    previous: {
      ...(soul === undefined ? {} : { soul: soul.before }),
      ...(rules === undefined ? {} : { rules: rules.before }),
      ...(routines.length === 0
        ? {}
        : {
            routines: Object.fromEntries(
              routines.map((part) => {
                const inSpec = spec.starterRoutines.find((routine) => routine.id === part.routine!.id);
                return [part.routine!.id, { taskId: part.routine!.taskId, prompt: part.before, ...(inSpec === undefined ? {} : { spec: inSpec.prompt }) }];
              }),
            ),
          }),
    },
    applied: {
      ...(soul === undefined ? {} : { soul: partDigest(soul.after) }),
      ...(rules === undefined ? {} : { rules: partDigest(rules.after) }),
      ...(routines.length === 0 ? {} : { routines: Object.fromEntries(routines.map((part) => [part.routine!.id, partDigest(part.after)])) }),
    },
  };
  const withState = (current: BotState): BotState =>
    decodeBotState({
      ...encodeBotState(current),
      install: { ...encodeBotState(current).install, templateRevision: offer.to },
      templateUpdate: record,
    });
  // Checked before anything is written: a state the launcher would refuse (a part too long to
  // keep for Undo, a state over its size cap) would leave the files updated with no Undo.
  const tooLong = [...(soul === undefined ? [] : [soul]), ...(rules === undefined ? [] : [rules])].some((part) => part.before.length > 20_000) || routines.some((part) => part.before.length > 8_000);
  let after: BotState;
  try {
    if (tooLong) throw new Error("too long");
    after = withState(state);
  } catch {
    throw tooLongError();
  }
  if (utf8Length(JSON.stringify(encodeBotState(after))) > TEMPLATE_UPDATE_STATE_MAX) throw tooLongError();
  return {
    edit: editFor(input, soul?.after ?? spec.persona.soul, rules?.after ?? spec.persona.rules, starterRoutines),
    routinePrompts: Object.fromEntries(routines.map((part) => [part.routine!.taskId, part.after])),
    withState,
  };
}

/**
 * The most a Bot's stored state may be with the Undo record in it: below the launcher's 64 KiB
 * cap on a state (control/botState.mjs MAX_BOT_STATE_BYTES), with room for later writes.
 */
export const TEMPLATE_UPDATE_STATE_MAX = 56 * 1024;
export const TEMPLATE_UPDATE_TOO_LONG = "Some of what you ticked is too long to keep for Undo, so nothing was changed. Untick the longest part, or edit it shorter first.";

/** The plan's refusal: a PlanError whose detail is the sentence the owner reads. */
const tooLongError = () => new PlanError({ issues: [{ path: ["templateUpdate"], message: TEMPLATE_UPDATE_TOO_LONG }], detail: TEMPLATE_UPDATE_TOO_LONG });

const utf8Length = (text: string): number => utf8(text).length;

export type TemplateUndo =
  | { readonly kind: "none"; readonly reason: "nothing" | "changed-since" }
  | ({ readonly kind: "available"; readonly at: string } & TemplateUpdatePlan);

/**
 * The last template update undone: every part it changed back to what it held, byte for byte, and
 * the revision it recorded before. Only while every part still holds what the update wrote (a later
 * edit is never overwritten): otherwise "changed-since".
 */
export function planTemplateUndo(input: {
  readonly spec: BotSpec;
  readonly state: BotState;
  readonly routines: ReadonlyArray<LiveRoutine>;
  readonly model: ModelRef;
  readonly driver: string | null;
}): TemplateUndo {
  const { spec, state } = input;
  const record = state.templateUpdate;
  if (record === undefined) return { kind: "none", reason: "nothing" };
  const { previous, applied } = record;
  const routineIds = Object.keys(previous.routines ?? {});
  const livePrompt = (routineId: string) => input.routines.find((routine) => routine.id === previous.routines?.[routineId]?.taskId)?.prompt;
  const unchanged =
    (applied.soul === undefined || partDigest(spec.persona.soul) === applied.soul) &&
    (applied.rules === undefined || partDigest(spec.persona.rules) === applied.rules) &&
    routineIds.every((id) => {
      const prompt = livePrompt(id);
      return prompt !== undefined && partDigest(prompt) === applied.routines?.[id];
    });
  if (!unchanged) return { kind: "none", reason: "changed-since" };
  const starterRoutines = spec.starterRoutines.map((routine) => {
    const before = previous.routines?.[routine.id]?.spec;
    return before === undefined ? routine : { ...routine, prompt: before };
  });
  return {
    kind: "available",
    at: record.at,
    edit: editFor(input, previous.soul ?? spec.persona.soul, previous.rules ?? spec.persona.rules, starterRoutines),
    routinePrompts: Object.fromEntries(routineIds.map((id) => [previous.routines![id]!.taskId, previous.routines![id]!.prompt])),
    withState: (current) => {
      const { templateUpdate: _record, ...encoded } = encodeBotState(current);
      const { templateRevision: _revision, ...install } = encoded.install;
      return decodeBotState({ ...encoded, install: record.from === null ? install : { ...install, templateRevision: record.from } });
    },
  };
}
