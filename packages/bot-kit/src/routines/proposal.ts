/**
 * Routine proposals (docs/hld/routine-proposals.md): a Bot without T3's schedule_task (a Codex
 * Bot, or a Claude Bot while the launcher's T3 guard isn't ready) answers
 * "remind me…" with a fenced block in its reply, which the chat shows as a card the owner may
 * turn into a routine with one tap. No tool, no power: the block is only text until that tap.
 *
 *     ```openbots-routine
 *     {"title": "Morning brief", "prompt": "…", "schedule": {"type": "daily", "time": "07:30", "days": ["mon","fri"]}}
 *     ```
 *
 * `schedule` is one of:
 *   { "type": "daily", "time": "HH:MM", "days"?: ["mon"…"sun"] }   every day, or those days
 *   { "type": "every", "minutes": N }                              15 minutes to 31 days
 *   { "type": "once",  "at": "YYYY-MM-DDTHH:MM" }                  one time, the owner's wall clock
 * Times are the owner's (the install's time zone). Strict: exactly these keys (no model, mode,
 * project, thread or zone: a proposal always runs in the Bot's home chat, Supervised, on its
 * model); then the routine form's own checks (`checkDraft`), invisible characters refused, a
 * "once" in the future and within a year.
 *
 *   splitProposals(text, { streaming })   the reply without its blocks, each block's JSON, and both in
 *                                         the order written (`parts`: the feed keeps text and cards in place)
 *   parseProposal(json, { timeZone, nowMs })   one block checked (the card: "once" needs the clock)
 *   proposalDraft(proposal)               the routine form's draft (Edit opens the dialog with it)
 */
import { findHiddenChars } from "../bots/hidden.ts";
import { MAX_PROPOSALS_PER_REPLY, PROPOSAL_FENCE, splitFenced } from "../chat/fenced.ts";
import { checkDraft, draftFromWhen, MAX_ROUTINE_PROMPT, MAX_ROUTINE_TITLE, type RoutineDraft } from "./drafts.ts";
import { onceInstant, type RoutineWhen } from "./clock.ts";
import { cleanRoutineTitle } from "./titles.ts";

/** The fence, and at most this many cards per reply (more blocks are dropped): kept in chat/fenced.ts for `replyBlocks`. */
export { MAX_PROPOSALS_PER_REPLY, PROPOSAL_FENCE };
const MAX_BLOCK_CHARS = 12_000;
const YEAR_MS = 366 * 86_400_000;

export interface RoutineProposal {
  readonly title: string;
  /** Exactly what the routine sends each time (shown as is). */
  readonly prompt: string;
  readonly when: RoutineWhen;
}

export type ProposalParse = { readonly ok: true; readonly proposal: RoutineProposal } | { readonly ok: false; readonly reason: string };

const DAYS: Readonly<Record<string, number>> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (reason: string): ProposalParse => ({ ok: false, reason });

/** What a field a proposal can't carry would set, in words (QA v0.4 B14: never a raw field name). */
const FIELD_WORDS: Readonly<Record<string, string>> = {
  model: "a model",
  modelSelection: "a model",
  runtimeMode: "how it asks",
  mode: "how it asks",
  interactionMode: "how it asks",
  threadId: "a chat",
  thread: "a chat",
  projectId: "a chat",
  project: "a chat",
  environmentId: "a server",
  timeZone: "a time zone",
  timezone: "a time zone",
};

function onlyKeys(value: Record<string, unknown>, allowed: ReadonlyArray<string>, where: string): string | null {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length === 0) return null;
  const words = [...new Set(extra.map((key) => (Object.hasOwn(FIELD_WORDS, key) ? FIELD_WORDS[key]! : "other settings")))];
  const list = words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words.at(-1)!}`;
  return `${where} sets ${list}, which a proposal can't choose.`;
}

function parseSchedule(value: unknown, options: { readonly timeZone: string; readonly nowMs: number }): { readonly when: RoutineWhen } | { readonly reason: string } {
  if (!isRecord(value)) return { reason: "Its schedule isn't an object." };
  switch (value.type) {
    case "daily": {
      const extra = onlyKeys(value, ["type", "time", "days"], "Its schedule");
      if (extra) return { reason: extra };
      if (typeof value.time !== "string" || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(value.time)) return { reason: "Its time isn't a 24-hour HH:MM." };
      if (value.days === undefined) return { when: { kind: "daily", time: value.time, weekdays: null } };
      if (!Array.isArray(value.days) || value.days.length === 0 || value.days.length > 7 || !value.days.every((day) => typeof day === "string" && day in DAYS)) {
        return { reason: 'Its days must be a list of "mon" … "sun".' };
      }
      const days = [...new Set(value.days.map((day) => DAYS[day as string]!))].toSorted((a, b) => a - b);
      return { when: { kind: "daily", time: value.time, weekdays: days.length === 7 ? null : days } };
    }
    case "every": {
      const extra = onlyKeys(value, ["type", "minutes"], "Its schedule");
      if (extra) return { reason: extra };
      if (!Number.isInteger(value.minutes)) return { reason: "Its interval isn't a whole number of minutes." };
      return { when: { kind: "every", minutes: value.minutes as number } };
    }
    case "once": {
      const extra = onlyKeys(value, ["type", "at"], "Its schedule");
      if (extra) return { reason: extra };
      if (typeof value.at !== "string") return { reason: "Its time isn't a YYYY-MM-DDTHH:MM." };
      const atMs = onceInstant(value.at, options.timeZone);
      if (atMs === null) return { reason: "Its time isn't a real YYYY-MM-DDTHH:MM." };
      if (atMs <= options.nowMs + 60_000) return { reason: "Its time has passed." };
      if (atMs > options.nowMs + YEAR_MS) return { reason: "Its time is more than a year away." };
      return { when: { kind: "once", at: value.at } };
    }
    default:
      return { reason: 'Its schedule type must be "daily", "every" or "once".' };
  }
}

/** The routine form's draft for a proposal (the dialog's Edit; the same checks as one typed in). */
export function proposalDraft(proposal: RoutineProposal): RoutineDraft {
  return draftFromWhen({ title: proposal.title, prompt: proposal.prompt, enabled: true }, proposal.when);
}

/** One block's JSON (null: it wasn't closed), checked like a routine typed into the form. */
export function parseProposal(json: string | null, options: { readonly timeZone: string; readonly nowMs: number }): ProposalParse {
  if (json === null) return fail("It wasn't closed.");
  if (json.length > MAX_BLOCK_CHARS) return fail("It is too long.");
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return fail("It isn't valid JSON.");
  }
  if (!isRecord(value)) return fail("It isn't a JSON object.");
  const extra = onlyKeys(value, ["title", "prompt", "schedule"], "It");
  if (extra) return fail(extra);
  if (typeof value.title !== "string" || typeof value.prompt !== "string") return fail("It needs a title and a prompt, as text.");
  for (const [field, text] of [["title", value.title], ["prompt", value.prompt]] as const) {
    if (findHiddenChars(text).length > 0) return fail(`Its ${field} has invisible characters.`);
  }
  if (cleanRoutineTitle(value.title).length > MAX_ROUTINE_TITLE) return fail(`Its title is longer than ${MAX_ROUTINE_TITLE} characters.`);
  if (value.prompt.length > MAX_ROUTINE_PROMPT) return fail(`Its prompt is longer than ${MAX_ROUTINE_PROMPT.toLocaleString("en-US")} characters.`);
  const schedule = parseSchedule(value.schedule, options);
  if ("reason" in schedule) return fail(schedule.reason);
  const proposal: RoutineProposal = { title: cleanRoutineTitle(value.title), prompt: value.prompt.trim(), when: schedule.when };
  const check = checkDraft(proposalDraft(proposal), { timeZone: options.timeZone, nowMs: options.nowMs });
  if (!check.ok) return fail(Object.values(check.errors)[0] ?? "It isn't a routine this form would save.");
  return { ok: true, proposal };
}

export interface ProposalBlock {
  /** Its place among the reply's blocks (0, 1, 2): with the reply's item id, the card's identity. */
  readonly index: number;
  /** The block's JSON as written, for `parseProposal`; null when the block wasn't closed. */
  readonly json: string | null;
}

/**
 * The reply without its proposal blocks (each one a card), and the blocks in order. While a
 * reply streams, an unclosed block is cut from the text (it would flash JSON); once the reply is
 * done, an unclosed block is a card that says so (chat/fenced.ts `splitFenced`).
 */
export type ProposalPart = { readonly kind: "text"; readonly text: string } | ({ readonly kind: "block" } & ProposalBlock);

export function splitProposals(
  text: string,
  options: { readonly streaming: boolean },
): { readonly text: string; readonly blocks: ReadonlyArray<ProposalBlock>; readonly parts: ReadonlyArray<ProposalPart>; readonly drafting: boolean } {
  return splitFenced(text, PROPOSAL_FENCE, { streaming: options.streaming, max: MAX_PROPOSALS_PER_REPLY });
}
