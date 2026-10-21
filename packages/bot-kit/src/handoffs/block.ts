/**
 * Handoffs (docs/hld/handoffs-rooms.md §2.2): a Bot hands a request to another of the owner's Bots
 * by ending its reply with ONE fenced block. The launcher reads it from a finished run of the
 * Bot's home chat and the owner decides; the block itself has no power.
 *
 *     ```openbots-handoff
 *     {"to": "inbox-concierge", "task": "Draft an email to Ana …", "context": "…", "files": ["out/brief.md"], "reply": true}
 *     ```
 *
 * Strict: exactly these keys; `to` a Bot's slug, or a name that is exactly one Bot's on this
 * install (never the sender, never a look-alike); plain text without hidden characters; control
 * characters refused except newlines in `context`; at most 3 files, each in the sender's `out/`;
 * one block per reply (a second one is unusable and says so); never inside another fence (a code
 * block, a routine's or an app's block: chat/fenced.ts `replyBlocks`, the one reading of a reply the
 * feed and the worker share). Pure: the launcher's worker and bot-web's card read the same verdict.
 */
import { findHiddenChars } from "../bots/hidden.ts";
import { lookalikeProblem } from "../chat/destination.ts";
import { HANDOFF_FENCE, replyBlocks, type ReplyHandoff } from "../chat/fenced.ts";
import { handoffTaskProblem } from "../chat/maintenance.ts";
import { outPathSegments } from "../files/index.ts";

export { HANDOFF_FENCE };
/** One handoff per reply; the parser reads two so the second can say it is one too many. */
export const MAX_HANDOFFS_PER_REPLY = 1;
export const MAX_HANDOFF_TASK = 500;
export const MAX_HANDOFF_CONTEXT = 4000;
export const MAX_HANDOFF_FILES = 3;
const MAX_BLOCK_CHARS = 12_000;
const KEYS = ["to", "task", "context", "files", "reply"] as const;

/** A Bot a handoff may name: its slug (the folder) and its display name. */
export interface HandoffBot {
  readonly botId: string;
  readonly name: string;
}

export interface HandoffBlock {
  /** The target Bot's id (slug), resolved. */
  readonly to: string;
  readonly toName: string;
  /** Exactly as written (no trimming beyond the ends): what the card shows and the envelope carries, after `peerText`. */
  readonly task: string;
  readonly context: string;
  /** Paths as written, each `out/…`. */
  readonly files: ReadonlyArray<string>;
  /** Whether the target's answer comes back (default true). Every answer waits for the owner's tap. */
  readonly reply: boolean;
}

export type HandoffRefusalCode =
  | "unclosed"
  | "nested"
  | "second"
  | "too-long"
  | "json"
  | "keys"
  | "to"
  | "self"
  | "unknown-bot"
  | "ambiguous"
  | "lookalike"
  | "task"
  | "context"
  | "files"
  | "reply"
  | "hidden"
  | "control";

export type HandoffBlockParse =
  | { readonly ok: true; readonly block: HandoffBlock }
  | { readonly ok: false; readonly code: HandoffRefusalCode; readonly reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (code: HandoffRefusalCode, reason: string): HandoffBlockParse => ({ ok: false, code, reason });
const fold = (value: string): string => value.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");

/** Control characters (C0, DEL, C1), newlines allowed only where `newlines` says. */
const hasControl = (text: string, newlines: boolean): boolean => (newlines ? /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u : /[\u0000-\u001f\u007f-\u009f]/u).test(text);

/**
 * A finished reply's handoff blocks, in order (two at most: the second is refused), read the way
 * the feed reads them (`replyBlocks`): a nested one is there to be refused, never recorded.
 */
export function replyHandoffs(text: string): ReadonlyArray<ReplyHandoff> {
  return replyBlocks(text, { streaming: false }).handoffs;
}

/** Resolves `to` against the install's Bots: a slug exactly, else exactly one Bot's name. */
export function resolveHandoffTarget(
  to: string,
  options: { readonly from: string; readonly bots: ReadonlyArray<HandoffBot> },
): { readonly ok: true; readonly bot: HandoffBot } | { readonly ok: false; readonly code: HandoffRefusalCode; readonly reason: string } {
  const lookalike = lookalikeProblem(to);
  if (lookalike !== null) return { ok: false, code: "lookalike", reason: `Its "to" is ${lookalike}.` };
  const bySlug = options.bots.find((bot) => bot.botId === to);
  const matches = bySlug !== undefined ? [bySlug] : options.bots.filter((bot) => fold(bot.name) === fold(to));
  if (matches.length === 0) return { ok: false, code: "unknown-bot", reason: `No Bot here is called "${to.slice(0, 80)}".` };
  if (matches.length > 1) return { ok: false, code: "ambiguous", reason: `"${to.slice(0, 80)}" is the name of more than one Bot: use its id.` };
  const bot = matches[0]!;
  if (bot.botId === options.from) return { ok: false, code: "self", reason: "A Bot can't hand off to itself." };
  return { ok: true, bot };
}

/**
 * One block checked. `index`: its place in the reply (a second block is refused); `from`: the
 * sender's id; `bots`: every Bot on this install (the sender included).
 */
export function parseHandoffBlock(
  json: string | null,
  options: { readonly index: number; readonly from: string; readonly bots: ReadonlyArray<HandoffBot>; readonly nested?: boolean },
): HandoffBlockParse {
  if (options.nested === true) return fail("nested", "It was written inside another block, so it wasn't used.");
  if (options.index >= MAX_HANDOFFS_PER_REPLY) return fail("second", "Only one handoff per reply: this one wasn't used.");
  if (json === null) return fail("unclosed", "It wasn't closed.");
  if (json.length > MAX_BLOCK_CHARS) return fail("too-long", "It is too long.");
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return fail("json", "It isn't valid JSON.");
  }
  if (!isRecord(value)) return fail("json", "It isn't a JSON object.");
  const extra = Object.keys(value).filter((key) => !(KEYS as ReadonlyArray<string>).includes(key));
  if (extra.length > 0) return fail("keys", `It has ${extra.length === 1 ? "a field" : "fields"} a handoff can't have: ${extra.slice(0, 4).map((key) => JSON.stringify(key.slice(0, 30))).join(", ")}.`);
  if (typeof value.to !== "string" || value.to.trim() === "") return fail("to", 'It needs "to": the Bot to hand off to.');
  if (typeof value.task !== "string" || value.task.trim() === "") return fail("task", 'It needs "task": what to do, as text.');
  if (value.context !== undefined && typeof value.context !== "string") return fail("context", 'Its "context" must be text.');
  if (value.reply !== undefined && typeof value.reply !== "boolean") return fail("reply", 'Its "reply" must be true or false.');
  const to = value.to.trim();
  const task = value.task.trim();
  const context = typeof value.context === "string" ? value.context.trim() : "";
  for (const [field, text] of [["to", to], ["task", task], ["context", context]] as const) {
    if (findHiddenChars(text).length > 0) return fail("hidden", `Its ${field} has characters that don't show.`);
  }
  if (hasControl(to, false) || hasControl(task, false)) return fail("control", 'Its "to" and "task" must be one line of plain text.');
  if (hasControl(context, true)) return fail("control", 'Its "context" has control characters.');
  if (task.length > MAX_HANDOFF_TASK) return fail("task", `Its task is longer than ${MAX_HANDOFF_TASK} characters.`);
  // `/compact` never reaches another Bot as its task (chat/maintenance.ts).
  const slash = handoffTaskProblem(task);
  if (slash !== null) return fail("task", slash);
  if (context.length > MAX_HANDOFF_CONTEXT) return fail("context", `Its context is longer than ${MAX_HANDOFF_CONTEXT.toLocaleString("en-US")} characters.`);
  let files: ReadonlyArray<string> = [];
  if (value.files !== undefined) {
    if (!Array.isArray(value.files) || !value.files.every((file) => typeof file === "string")) return fail("files", 'Its "files" must be a list of paths in out/.');
    if (value.files.length > MAX_HANDOFF_FILES) return fail("files", `It names more than ${MAX_HANDOFF_FILES} files.`);
    const named = value.files as ReadonlyArray<string>;
    for (const file of named) {
      if (outPathSegments(file) === null) return fail("files", `"${file.slice(0, 80)}" isn't a file in its out/ folder.`);
    }
    const keys = named.map((file) => outPathSegments(file)!.join("/"));
    if (new Set(keys).size !== keys.length) return fail("files", "It names a file twice.");
    files = named.map((file) => `out/${outPathSegments(file)!.join("/")}`);
  }
  const target = resolveHandoffTarget(to, { from: options.from, bots: options.bots });
  if (!target.ok) return target;
  return { ok: true, block: { to: target.bot.botId, toName: target.bot.name, task, context, files, reply: value.reply !== false } };
}
