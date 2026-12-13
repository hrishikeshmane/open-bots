/**
 * Every revision of each first-party template (`templateHistory.json`, written by
 * `node scripts/template-history.mjs`): per template, oldest first, the digest of each part a Bot
 * keeps from it (its soul, its rules, each starter routine's prompt, as a spec stores them:
 * trimmed) and the rules' red lines word for word. The last revision is what `templates.ts` holds
 * (templateUpdate.test.ts). Digests only: an older Bot's text is matched exactly, never shown from here.
 */
import { integrityOf } from "../domain/index.ts";
import HISTORY from "./templateHistory.json" with { type: "json" };
import type { BotTemplate } from "./templates.ts";

export interface TemplateRevision {
  readonly revision: number;
  readonly soul: string;
  readonly rules: string;
  /** RoutineSpec.id → digest of its prompt. */
  readonly routines: Readonly<Record<string, string>>;
  /** The rules' "- Red lines: …" lines, verbatim. */
  readonly redLines: ReadonlyArray<string>;
}

export interface TemplateHistory {
  /** Template id → its revisions, oldest first. */
  readonly templates: Readonly<Record<string, ReadonlyArray<TemplateRevision>>>;
  /**
   * A red line a later revision replaced with a tighter one (old line → its replacement). Only a
   * person adds a pair, after reading both lines: whether new words allow less is a judgement, and
   * a wrong pair would take a red line away from every Bot that updates. Empty today.
   */
  readonly tightened: Readonly<Record<string, string>>;
  /**
   * Red lines a later revision reworded with no such review. An update keeps each in the Bot's
   * rules beside the new wording (any red line the new rules lack is kept), so the Bot is held to both.
   */
  readonly reworded: ReadonlyArray<string>;
}

export const TEMPLATE_HISTORY: TemplateHistory = { templates: HISTORY.templates, tightened: HISTORY.tightened, reworded: HISTORY.reworded };

/** A part's text as a spec stores it, digested for matching against the history. */
export const partDigest = (text: string): string => integrityOf(text.trim());

/** A rules text's red lines ("- Red lines: …"), trimmed, in order. */
export const redLinesOf = (rules: string): ReadonlyArray<string> =>
  rules
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^- Red lines?:/i.test(line));

/** What a template's parts digest to now (the history's last revision must say the same). */
export function templateParts(template: Pick<BotTemplate, "persona" | "starterRoutines">): Omit<TemplateRevision, "revision"> {
  return {
    soul: partDigest(template.persona.soul),
    rules: partDigest(template.persona.rules),
    routines: Object.fromEntries(template.starterRoutines.map((routine) => [routine.id, partDigest(routine.prompt)])),
    redLines: redLinesOf(template.persona.rules),
  };
}

/** The revision a Bot made from `templateId` now records, or undefined for a template with no history. */
export function currentTemplateRevision(templateId: string, history: TemplateHistory = TEMPLATE_HISTORY): number | undefined {
  return history.templates[templateId]?.at(-1)?.revision;
}
