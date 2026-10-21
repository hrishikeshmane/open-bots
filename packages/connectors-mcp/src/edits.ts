/**
 * Owner edits to a call before it goes (research 25 §5 row 7, docs/build/CONNECTORS.md §4 "Edited
 * drafts"). The CLI's approval answer carries only a decision (T3 answers Claude's permission
 * request with the tool's own input), so an edit can't ride it. Instead, before it answers Allow,
 * the app hands the edit to the launcher, which writes ONE record here, bound to the Bot, the tool
 * and the canonical hash of the call's ORIGINAL arguments. When that exact call arrives, the
 * gateway takes the record (one-shot: it is removed before the call goes), substitutes only the
 * editable text fields, audits both hashes and calls the backend once with the edited arguments.
 * No record: the original arguments, as before.
 *
 * Where it lives: `<dir of the audit file>/edits/` (the launcher's `<state>/connectors/<bot>/edits/`,
 * read- and write-denied to every Bot by the bots settings and to this Bot by its bundle's rules).
 * Pure helpers plus a small file store; Node built-ins only, so the launcher loads this module too
 * (kit.mjs `connectors-mcp/edits`) and both sides agree on the key and the fields.
 */
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson } from "./audit.ts";
import type { JsonObject, JsonValue } from "./types.ts";

/** The edit store's folder name beside the audit file. */
export const EDITS_DIR = "edits";
/** How long a handed-over edit waits for its call (the call follows the Allow within a second). */
export const EDIT_TTL_MS = 120_000;
/** Largest edited field, in UTF-8 bytes. */
export const MAX_EDIT_FIELD_BYTES = 256 * 1024;
/** Largest record on disk. */
export const MAX_EDIT_RECORD_BYTES = 1024 * 1024;

/**
 * The only fields an owner may edit in place: the text a call carries. Where it goes (to, cc, bcc,
 * channel, recipient, repo, path, page, id…) is never on this list, so an edit can never move a
 * call. A field is editable only when the Bot's own call has it as a string at the top level.
 */
export const EDITABLE_FIELDS: readonly string[] = Object.freeze(["subject", "title", "body", "text", "message", "content", "markdown", "html", "description", "comment"]);
const EDITABLE = new Set(EDITABLE_FIELDS);

/** The canonical hash of a call's arguments (`sha256:<hex>` of canonical JSON), whatever the audit's hash. */
export const editInputHash = (args: unknown): string => `sha256:${createHash("sha256").update(canonicalJson(args ?? {})).digest("hex")}`;

/** The record's file name: one per (Bot, tool, original arguments). */
export const editFileName = (bot: string, tool: string, inputHash: string): string =>
  `${createHash("sha256").update(canonicalJson({ bot, tool, inputHash })).digest("hex")}.json`;

export interface DraftEdit {
  readonly version: 1;
  readonly bot: string;
  readonly tool: string;
  /** `editInputHash` of the Bot's ORIGINAL arguments. */
  readonly inputHash: string;
  /** Field → the owner's text. Only EDITABLE_FIELDS. */
  readonly fields: Readonly<Record<string, string>>;
  readonly createdAt: string;
  readonly expiresAt: string;
}

const isPlainObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Why these edits can't apply to these arguments, or null. Each field must be editable, a string
 * in the Bot's own call, and fit; at least one must differ (an unchanged edit is no edit).
 */
export function editProblem(args: unknown, fields: unknown): string | null {
  if (!isPlainObject(args)) return "the call's arguments are not an object";
  if (!isPlainObject(fields)) return "the edit has no fields";
  const entries = Object.entries(fields);
  if (entries.length === 0) return "the edit has no fields";
  let changed = false;
  for (const [key, value] of entries) {
    if (!EDITABLE.has(key)) return `"${key}" can't be edited (only the text a call carries can)`;
    if (typeof value !== "string") return `"${key}" must be text`;
    if (typeof args[key] !== "string") return `the call has no text "${key}" to edit`;
    if (Buffer.byteLength(value) > MAX_EDIT_FIELD_BYTES) return `"${key}" is longer than ${MAX_EDIT_FIELD_BYTES} bytes`;
    if (value !== args[key]) changed = true;
  }
  return changed ? null : "nothing was changed";
}

/** The arguments with the edited fields substituted (a copy; every other argument as the Bot sent it). */
export function applyDraftEdit(args: JsonObject, fields: Readonly<Record<string, string>>): JsonObject {
  const problem = editProblem(args, fields);
  if (problem !== null) throw new Error(problem);
  const out: Record<string, JsonValue> = { ...args };
  for (const [key, value] of Object.entries(fields)) out[key] = value;
  return out;
}

/** A record as stored, checked; null for anything else. */
export function parseDraftEdit(value: unknown): DraftEdit | null {
  if (!isPlainObject(value) || value.version !== 1) return null;
  const { bot, tool, inputHash, fields, createdAt, expiresAt } = value;
  if (typeof bot !== "string" || typeof tool !== "string" || typeof inputHash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(inputHash)) return null;
  if (typeof createdAt !== "string" || typeof expiresAt !== "string" || Number.isNaN(Date.parse(createdAt)) || Number.isNaN(Date.parse(expiresAt))) return null;
  if (!isPlainObject(fields) || Object.keys(fields).length === 0) return null;
  for (const [key, text] of Object.entries(fields)) if (!EDITABLE.has(key) || typeof text !== "string") return null;
  return { version: 1, bot, tool, inputHash, fields: fields as Record<string, string>, createdAt, expiresAt };
}

/** A new record for the launcher to write. */
export function makeDraftEdit(fields: { bot: string; tool: string; args: JsonObject; edits: Readonly<Record<string, string>>; now: Date; ttlMs?: number }): DraftEdit {
  const problem = editProblem(fields.args, fields.edits);
  if (problem !== null) throw new Error(problem);
  // Only what changed is kept: an unchanged field substitutes nothing.
  const changed = Object.fromEntries(Object.entries(fields.edits).filter(([key, value]) => value !== fields.args[key]));
  return {
    version: 1,
    bot: fields.bot,
    tool: fields.tool,
    inputHash: editInputHash(fields.args),
    fields: changed,
    createdAt: fields.now.toISOString(),
    expiresAt: new Date(fields.now.getTime() + (fields.ttlMs ?? EDIT_TTL_MS)).toISOString(),
  };
}

/** The words the tool result starts with, so the Bot's next words match what went. */
export function ownerEditNote(fields: Readonly<Record<string, string>>): string {
  // Subject first, then the body: EDITABLE_FIELDS' order, whatever order they were given in.
  const names = Object.keys(fields).sort((a, b) => EDITABLE_FIELDS.indexOf(a) - EDITABLE_FIELDS.indexOf(b));
  const said = names.length === 1 ? `the ${names[0]}` : `the ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const lines = names.map((name) => `${name}:\n${fields[name]}`);
  return `The owner edited ${said} before it went. This is what was sent (not your draft):\n\n${lines.join("\n\n")}\n\nResult:\n`;
}

/** Where the gateway finds edits. `take` removes the record it returns; it throws when one can't be read or removed. */
export interface EditSource {
  take(bot: string, tool: string, inputHash: string, now: Date): DraftEdit | null;
}

/** Edits as files in one folder (the launcher writes them; the adapter takes them). */
export class FileEditStore implements EditSource {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }
  take(bot: string, tool: string, inputHash: string, now: Date): DraftEdit | null {
    const file = join(this.dir, editFileName(bot, tool, inputHash));
    let fd: number;
    try {
      fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return null;
      throw new Error("the owner's edit could not be read");
    }
    let raw: string;
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_EDIT_RECORD_BYTES) throw new Error("the owner's edit is not a regular file");
      raw = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
    // One-shot: gone before the call goes (a failure to remove it refuses the call).
    try {
      unlinkSync(file);
    } catch {
      throw new Error("the owner's edit could not be consumed");
    }
    let parsed: DraftEdit | null = null;
    try {
      parsed = parseDraftEdit(JSON.parse(raw));
    } catch {
      parsed = null;
    }
    if (parsed === null) throw new Error("the owner's edit is unreadable");
    if (parsed.bot !== bot || parsed.tool !== tool || parsed.inputHash !== inputHash) throw new Error("the owner's edit is for another call");
    // Expired: as if there were none (the call goes as the Bot wrote it, as the card showed it).
    if (Date.parse(parsed.expiresAt) <= now.getTime()) return null;
    return parsed;
  }
}
