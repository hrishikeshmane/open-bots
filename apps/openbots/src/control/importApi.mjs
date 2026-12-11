// Control API routes for "Bring in from Claude Code and Codex" (docs/design/import.md): the scan of
// the owner's agent homes and the ledger of what each run made (<state>/control/import.json, 0600,
// written atomically), which makes a run repeatable and undoable.
//
//   POST   /v1/import/scan {}                ImportScan (bot-kit readSources over importReader.mjs's files;
//                                            the raw files never leave the launcher)
//   GET    /v1/import/ledger                 { version: 1, runs: [{ id, at, made }] }
//   POST   /v1/import/runs {id, at, made}    a run appended (an id already there gets the new entries,
//                                            one per key+slug) → the ledger
//   DELETE /v1/import/runs/:id               the run removed → the ledger
//   DELETE /v1/import/runs/:id/made {keys}   only those entries removed (a partial undo) → the ledger
//   POST   /v1/import/notes {slug,path,contents,line}   a memory note written into a Bot's folder
//                                            (memory/imported/<name>.md, never over a file, never through
//                                            a link) and its line added to MEMORY.md → { path, integrity }
//   POST   /v1/import/notes/remove {slug,path,integrity,line}  the note removed while its contents still
//                                            match, its MEMORY.md line removed either way → { removed, reason? }
//
// Every route is `admin` and the computer's: a phone or a remote request is refused (403
// `local_only`) in each handler too, as the pairing routes do.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";

import { importKit } from "../kit.mjs";
import { BOT_SLUG } from "./botState.mjs";
import { GuardError, readManaged, removeManaged, resolveManaged, SEGMENT, writeManaged } from "./fsguard.mjs";
import { importHomes, readImportFiles } from "./importReader.mjs";
import { botRoot, MAX_MEMORY_BYTES } from "./memory.mjs";

/** scopes.mjs LOCAL_ONLY_MESSAGE (not imported: scopes.mjs imports this module). */
const LOCAL_ONLY_MESSAGE = "Change this on your computer.";

export const IMPORT_LEDGER_FILE = "import.json";
/** The ledger file at most (runs × entries × their longest fields, with room). */
export const MAX_LEDGER_BYTES = 32 * 1024 * 1024;
/** One POST /v1/import/runs body at most. */
export const MAX_RUN_BODY_BYTES = 4 * 1024 * 1024;
export const RUN_ID = /^[a-z0-9-]{1,64}$/u;
export const MAX_KEY_LENGTH = 600;
export const MAX_LINE_LENGTH = 2000;
const MAX_NOTE_PATH = 200;
// bot-kit domain/digest `integrityOf`: `sha256-` and the base64 of 32 bytes.
const DIGEST = /^sha256-[A-Za-z0-9+/]{43}=$/u;
const CONTROL = /\p{Cc}/u;

const bad = (message) => new GuardError(400, message, "bad_input");

function assertComputer(context) {
  if (context.remote || context.device !== null) throw new GuardError(403, LOCAL_ONLY_MESSAGE, "local_only");
}

let limitsPromise = null;
const importLimits = () => (limitsPromise ??= importKit("bot-kit/importer/types").then((module) => module.IMPORT_LIMITS));

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function exactKeys(value, keys, what) {
  if (!isObject(value)) throw bad(`${what}: a JSON object`);
  const extra = Object.keys(value).find((key) => !keys.includes(key));
  if (extra !== undefined) throw bad(`${what}: unknown field ${extra}`);
  const missing = keys.find((key) => !Object.hasOwn(value, key));
  if (missing !== undefined) throw bad(`${what}: ${missing} is missing`);
}

function key(value, what) {
  if (typeof value !== "string" || value === "" || value.length > MAX_KEY_LENGTH || CONTROL.test(value)) throw bad(`${what}: a key of 1 to ${MAX_KEY_LENGTH} characters`);
  return value;
}

function digest(value, what) {
  if (typeof value !== "string" || !DIGEST.test(value)) throw bad(`${what}: a sha256- digest`);
  return value;
}

function notePath(value) {
  const ok =
    typeof value === "string" &&
    value.length <= MAX_NOTE_PATH &&
    value.startsWith("memory/imported/") &&
    value.endsWith(".md") &&
    value.split("/").every((segment) => SEGMENT.test(segment) && !segment.includes(".."));
  if (!ok) throw bad("path: a memory file under memory/imported/, ending .md");
  return value;
}

/** One ledger entry (types.ts MadeEntry), strictly: a 400 GuardError otherwise. */
export function validateMade(entry, limits) {
  if (!isObject(entry)) throw bad("made: entries are JSON objects");
  if (entry.kind === "bot") {
    exactKeys(entry, ["kind", "key", "hash", "slug"], "a bot entry");
  } else if (entry.kind === "note") {
    exactKeys(entry, ["kind", "key", "hash", "slug", "path", "integrity", "line", "items"], "a note entry");
  } else {
    throw bad("made: kind is bot or note");
  }
  const out = { kind: entry.kind, key: key(entry.key, "key"), hash: digest(entry.hash, "hash") };
  if (typeof entry.slug !== "string" || !BOT_SLUG.test(entry.slug)) throw bad("slug: up to 48 lowercase letters, digits and '-'");
  out.slug = entry.slug;
  if (entry.kind === "bot") return out;
  out.path = notePath(entry.path);
  out.integrity = digest(entry.integrity, "integrity");
  if (typeof entry.line !== "string" || entry.line.length > MAX_LINE_LENGTH || CONTROL.test(entry.line)) throw bad(`line: one line of at most ${MAX_LINE_LENGTH} characters`);
  out.line = entry.line;
  if (!Array.isArray(entry.items) || entry.items.length > limits.memories) throw bad(`items: at most ${limits.memories}`);
  out.items = entry.items.map((item) => {
    exactKeys(item, ["key", "hash"], "an item");
    return { key: key(item.key, "items key"), hash: digest(item.hash, "items hash") };
  });
  return out;
}

/** A POST /v1/import/runs body (types.ts ImportRun), strictly. */
export function validateRun(body, limits) {
  exactKeys(body, ["id", "at", "made"], "a run");
  if (typeof body.id !== "string" || !RUN_ID.test(body.id)) throw bad("id: 1 to 64 lowercase letters, digits and '-'");
  if (typeof body.at !== "string" || body.at.length > 40 || !Number.isFinite(Date.parse(body.at))) throw bad("at: a date and time (ISO 8601)");
  if (!Array.isArray(body.made) || body.made.length > limits.madePerRun) throw bad(`made: a list of at most ${limits.madePerRun}`);
  return { id: body.id, at: body.at, made: dedupe(body.made.map((entry) => validateMade(entry, limits))) };
}

const madeId = (entry) => `${entry.key}\0${entry.slug}`;

/** One entry per key+slug, the last one winning (a note written again has a new integrity). */
function dedupe(made) {
  const byId = new Map();
  for (const entry of made) {
    byId.delete(madeId(entry));
    byId.set(madeId(entry), entry);
  }
  return [...byId.values()];
}

const empty = () => ({ version: 1, runs: [] });

/** The stored ledger. A file that doesn't read is an empty ledger; a run that doesn't validate is dropped. */
export async function readLedger(paths) {
  const limits = await importLimits();
  let raw;
  try {
    raw = readManaged(paths.controlDir, [IMPORT_LEDGER_FILE], { maxBytes: MAX_LEDGER_BYTES });
  } catch (error) {
    if (error instanceof GuardError) return empty();
    throw error;
  }
  if (raw === null) return empty();
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    return empty();
  }
  if (!isObject(value) || value.version !== 1 || !Array.isArray(value.runs)) return empty();
  const runs = [];
  for (const run of value.runs) {
    try {
      runs.push(validateRun(run, limits));
    } catch {
      // dropped
    }
  }
  return { version: 1, runs: runs.slice(-limits.runs) };
}

function writeLedger(paths, ledger) {
  writeManaged(paths.controlDir, [IMPORT_LEDGER_FILE], `${JSON.stringify(ledger)}\n`);
  return ledger;
}

/** The ledger with `run` added: its id's entries merged, the oldest runs dropped past the cap. */
export function addRun(ledger, run, limits) {
  const runs = [...ledger.runs];
  const at = runs.findIndex((existing) => existing.id === run.id);
  if (at >= 0) {
    const made = dedupe([...runs[at].made, ...run.made]);
    if (made.length > limits.madePerRun) throw bad(`made: a run keeps at most ${limits.madePerRun} entries`);
    runs[at] = { ...runs[at], made };
  } else {
    runs.push(run);
  }
  let next = { version: 1, runs: runs.slice(-limits.runs) };
  while (next.runs.length > 1 && Buffer.byteLength(JSON.stringify(next)) > MAX_LEDGER_BYTES) next = { version: 1, runs: next.runs.slice(1) };
  if (Buffer.byteLength(JSON.stringify(next)) > MAX_LEDGER_BYTES) throw new GuardError(413, "the run is too large to keep", "too_large");
  return next;
}

function runId(value) {
  if (typeof value !== "string" || !RUN_ID.test(value)) throw bad("a run id: 1 to 64 lowercase letters, digits and '-'");
  return value;
}

// ---- memory notes -------------------------------------------------------------------------------

export const NOTE_PATH = /^memory\/imported\/[a-z0-9-]{1,60}\.md$/u;
const MEMORY_INDEX = "MEMORY.md";
// bot-kit domain/digest `integrityOf`, over the bytes (a string's are its UTF-8).
const integrityOf = (content) => `sha256-${crypto.createHash("sha256").update(typeof content === "string" ? Buffer.from(content, "utf8") : content).digest("base64")}`;

function noteLine(value) {
  if (typeof value !== "string" || value === "" || value.length > MAX_LINE_LENGTH || CONTROL.test(value) || value.includes("@")) throw bad(`line: one line of at most ${MAX_LINE_LENGTH} characters, no @`);
  return value;
}

function noteBody(body, keys) {
  exactKeys(body, keys, "a note");
  if (typeof body.slug !== "string" || !BOT_SLUG.test(body.slug)) throw bad("slug: up to 48 lowercase letters, digits and '-'");
  if (typeof body.path !== "string" || !NOTE_PATH.test(body.path)) throw bad("path: memory/imported/<name>.md, the name lowercase letters, digits and '-'");
  return { slug: body.slug, segments: body.path.split("/"), path: body.path, line: noteLine(body.line) };
}

/** MEMORY.md changed by `change(text)`, written only when it changed (its mode kept). */
async function changeMemoryIndex(root, change) {
  const raw = readManaged(root, [MEMORY_INDEX], { maxBytes: MAX_MEMORY_BYTES, singleLink: true });
  const before = raw === null ? "" : raw.toString("utf8");
  const after = change(before);
  if (after === before) return;
  if (Buffer.byteLength(after) > MAX_MEMORY_BYTES) throw new GuardError(413, "MEMORY.md would be too large", "too_large");
  writeManaged(root, [MEMORY_INDEX], after, { mode: 0o644 });
}

const planKit = () => importKit("bot-kit/importer/plan");

/** Writes a note (never over an existing file) and adds its line to MEMORY.md. */
export async function writeNote(paths, body) {
  const note = noteBody(body, ["slug", "path", "contents", "line"]);
  if (typeof body.contents !== "string" || Buffer.byteLength(body.contents) > MAX_MEMORY_BYTES) throw bad("contents: a string of at most 512 KiB");
  const root = botRoot(paths, note.slug);
  // A link planted on the way (memory/, memory/imported/) or at the name: 403 here, before anything is written.
  if (readManaged(root, note.segments, { maxBytes: MAX_MEMORY_BYTES, singleLink: true }) !== null) throw new GuardError(409, "a memory file with that name exists already", "exists");
  writeManaged(root, note.segments, body.contents, { mode: 0o644 });
  const { withMemoryLines } = await planKit();
  await changeMemoryIndex(root, (memory) => withMemoryLines(memory, [note.line]));
  return { path: note.path, integrity: integrityOf(body.contents) };
}

/**
 * The folders a note was written into (`memory/imported/`, then `memory/`), removed while empty, so
 * Undo leaves the Bot's folder as it found it. Never through a link; a folder with anything in it stays.
 */
function removeEmptyFolders(root, segments) {
  for (let depth = segments.length - 1; depth >= 1; depth -= 1) {
    let target;
    try {
      target = resolveManaged(root, segments.slice(0, depth));
    } catch {
      return;
    }
    if (!target.exists) continue;
    const stat = fs.lstatSync(target.path);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return;
    try {
      // rmdir: only an empty folder goes.
      fs.rmdirSync(target.path);
    } catch {
      return;
    }
  }
}

/** Removes a note while it is as written (`integrity`), and its MEMORY.md line either way. */
export async function removeNote(paths, body) {
  const note = noteBody(body, ["slug", "path", "integrity", "line"]);
  const integrity = digest(body.integrity, "integrity");
  const root = botRoot(paths, note.slug);
  const raw = readManaged(root, note.segments, { maxBytes: MAX_MEMORY_BYTES, singleLink: true });
  let result;
  if (raw === null) result = { removed: false, reason: "missing" };
  else if (integrityOf(raw) !== integrity) result = { removed: false, reason: "changed" };
  else {
    removeManaged(root, note.segments);
    removeEmptyFolders(root, note.segments);
    result = { removed: true };
  }
  const { withoutMemoryLines } = await planKit();
  await changeMemoryIndex(root, (memory) => withoutMemoryLines(memory, [note.line]));
  return result;
}

/**
 * The routes. `scan`: what POST /v1/import/scan runs (tests pass a stand-in); by default the homes
 * of this user (a dev launcher honours OPEN_BOTS_TEST_IMPORT_HOME), read, then bot-kit readSources.
 */
export function importRoutes({ paths, readJson, env = process.env, home = os.homedir() }) {
  const scan = async () => {
    const homes = importHomes({ env, home, stateDir: paths.root, dev: paths.dev === true });
    const [{ files, unread, tools }, kit] = await Promise.all([readImportFiles(homes), importKit("bot-kit/importer/read")]);
    return kit.readSources(files, unread, tools);
  };
  return [
    ["POST", ["v1", "import", "scan"], async (request, _params, context) => {
      assertComputer(context);
      const body = await readJson(request, 1024);
      if (!isObject(body) || Object.keys(body).length > 0) throw bad("a JSON object: {}");
      return scan();
    }],
    ["GET", ["v1", "import", "ledger"], async (_request, _params, context) => {
      assertComputer(context);
      return readLedger(paths);
    }],
    ["POST", ["v1", "import", "runs"], async (request, _params, context) => {
      assertComputer(context);
      const body = await readJson(request, MAX_RUN_BODY_BYTES);
      const limits = await importLimits();
      const run = validateRun(body, limits);
      return writeLedger(paths, addRun(await readLedger(paths), run, limits));
    }],
    ["DELETE", ["v1", "import", "runs", ":id"], async (_request, params, context) => {
      assertComputer(context);
      const id = runId(params.id);
      const ledger = await readLedger(paths);
      if (!ledger.runs.some((run) => run.id === id)) throw new GuardError(404, "no import run with that id");
      return writeLedger(paths, { version: 1, runs: ledger.runs.filter((run) => run.id !== id) });
    }],
    ["DELETE", ["v1", "import", "runs", ":id", "made"], async (request, params, context) => {
      assertComputer(context);
      const id = runId(params.id);
      const limits = await importLimits();
      const body = await readJson(request, MAX_RUN_BODY_BYTES);
      exactKeys(body, ["keys"], "a body");
      if (!Array.isArray(body.keys) || body.keys.length === 0 || body.keys.length > limits.madePerRun) throw bad(`keys: a list of 1 to ${limits.madePerRun}`);
      const keys = new Set(body.keys.map((value) => key(value, "keys")));
      const ledger = await readLedger(paths);
      const run = ledger.runs.find((existing) => existing.id === id);
      if (run === undefined) throw new GuardError(404, "no import run with that id");
      const made = run.made.filter((entry) => !keys.has(entry.key));
      const runs = made.length === 0 ? ledger.runs.filter((existing) => existing.id !== id) : ledger.runs.map((existing) => (existing.id === id ? { ...existing, made } : existing));
      return writeLedger(paths, { version: 1, runs });
    }],
    ["POST", ["v1", "import", "notes"], async (request, _params, context) => {
      assertComputer(context);
      return writeNote(paths, await readJson(request, 2 * MAX_MEMORY_BYTES + 64 * 1024));
    }],
    ["POST", ["v1", "import", "notes", "remove"], async (request, _params, context) => {
      assertComputer(context);
      return removeNote(paths, await readJson(request, 16 * 1024));
    }],
  ];
}

/** Their phone scopes (spread into scopes.mjs ROUTE_SCOPES): the computer's only. */
export const IMPORT_ROUTE_SCOPES = Object.freeze({
  "POST /v1/import/scan": "admin",
  "GET /v1/import/ledger": "admin",
  "POST /v1/import/runs": "admin",
  "DELETE /v1/import/runs/:id": "admin",
  "DELETE /v1/import/runs/:id/made": "admin",
  "POST /v1/import/notes": "admin",
  "POST /v1/import/notes/remove": "admin",
});
