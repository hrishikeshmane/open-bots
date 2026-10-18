// A Bot's memory files, read and written for bot-web's memory panel (F3):
//
//   GET /v1/bots/:botId/memory          { files: [{ path, size }] } (a phone lists memory here)
//   GET /v1/bots/:botId/spec            { contents } of bot.json (a phone reads it here)
//   GET /v1/bots/:botId/memory/<path>   { path, contents, size, revision }, ETag "<revision>";
//                                       404 { error: "no such memory file" } when missing
//   PUT /v1/bots/:botId/memory/<path>   { contents } → { path, size, revision }, ETag
//                                       over a stored file: If-Match "<revision>" (428 without, 412 when it
//                                       changed); a new file: no If-Match (412), If-None-Match: * allowed
//
// Why here and not through T3: T3's projects.writeFile follows symlinks, so a memory file swapped
// for a link (to AGENTS.md, bot.json, .claude/settings.json…) between the panel's check and its
// write would overwrite the link's target. Here every path component is lstat'ed, the read uses
// O_NOFOLLOW and accepts only a regular file, and the write is a temp file renamed over the name
// (a planted link is replaced, never followed), re-checked with realpath (fsguard).
//
// Only memory: `MEMORY.md`, `USER.md` (about the owner: the Bot keeps it and the owner may fill it
// in; CLAUDE.md @-imports both, and the panel escapes unsafe imports on every save), or
// `memory/**/<name>.md` at most three folders deep, plain names (no dotfiles), never a name the
// CLIs load as instructions (CLAUDE.md, AGENTS.md, GEMINI.md… at any depth, any case). Inside a
// Bot folder: `<projects>/<botId>` holding a regular bot.json. Bots never reach this API (the bots
// settings deny reads of <state>/control/ and every loopback host).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { BOT_SLUG } from "./botState.mjs";
import { GuardError, readManaged, readManagedDir, SEGMENT, statManaged, writeManaged } from "./fsguard.mjs";

/** A missing memory file's 404 error (bot-kit `MISSING_MEMORY_FILE`; a launcher without this route says "not found"). */
export const MISSING_MEMORY_FILE = "no such memory file";
/** The largest memory file the panel reads or writes. */
export const MAX_MEMORY_BYTES = 512 * 1024;
/** The JSON body of a PUT (contents escaped as a JSON string can grow). */
export const MAX_MEMORY_BODY_BYTES = 4 * MAX_MEMORY_BYTES;
const MEMORY_FILE = "MEMORY.md";
/** Root-level memory files (bot-kit `memoryAccess` "edit" at the root). */
const ROOT_MEMORY_FILES = new Set([MEMORY_FILE, "USER.md"]);
const MEMORY_DIR = "memory";
const MAX_DEPTH = 4; // memory/a/b/c.md
/** The memory list's cap (files listed, and entries read per folder): a full memory/ never stalls the launcher. */
export const MAX_MEMORY_LIST = 500;
/** The memory list's whole walk: entries read plus folders visited, at most this many. */
export const MEMORY_LIST_WORK = 5000;
/** Instruction files Claude Code, Codex and Gemini pick up at any depth (bot-kit HARNESS_NAMES). */
const INSTRUCTION_NAMES = new Set(["claude.md", "claude.local.md", "agents.md", "agents.override.md", "agent.md", "gemini.md"]);

/** The memory path's segments, or a 400. */
export function memorySegments(segments) {
  const parts = Array.isArray(segments) ? segments : [];
  if (parts.length === 1 && ROOT_MEMORY_FILES.has(parts[0])) return parts;
  const ok =
    parts.length >= 2 &&
    parts.length <= MAX_DEPTH &&
    parts[0] === MEMORY_DIR &&
    parts.every((part) => typeof part === "string" && SEGMENT.test(part) && !part.includes("..")) &&
    parts.at(-1).endsWith(".md") &&
    !parts.some((part) => INSTRUCTION_NAMES.has(part.toLowerCase()));
  if (!ok) throw new GuardError(400, "not a memory file (MEMORY.md, USER.md, or memory/…/<name>.md)");
  return parts;
}

const revisionOf = (bytes) => `sha256-${crypto.createHash("sha256").update(bytes).digest("base64")}`;
const etag = (revision) => `"${revision}"`;
const unquote = (value) => String(value).trim().replace(/^W\//, "").replace(/^"(.*)"$/, "$1");

/** `<projects>/<botId>` when it is a plain folder with a regular bot.json; else 404. */
export function botRoot(paths, botId) {
  if (typeof botId !== "string" || !BOT_SLUG.test(botId)) throw new GuardError(400, "invalid bot id");
  const projects = path.resolve(paths.projectsDir);
  const lstat = (p) => {
    try {
      return fs.lstatSync(p);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    }
  };
  const root = lstat(projects);
  if (root === null || root.isSymbolicLink() || !root.isDirectory()) throw new GuardError(404, "no Bots folder");
  const folder = path.join(projects, botId);
  const stat = lstat(folder);
  if (stat === null || stat.isSymbolicLink() || !stat.isDirectory() || lstat(path.join(folder, "bot.json"))?.isFile() !== true) {
    throw new GuardError(404, "no such Bot folder");
  }
  return folder;
}

/** Lstat, or null when the path is gone. */
function lstatOrNull(file) {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

const CHANGED_WHILE_SAVING = "the file changed while saving; refusing";

/**
 * GET: the file as UTF-8 with its revision (404 when missing; 403 through a symlink; 409 not a
 * regular file, or hard-linked: its other name may be outside the Bot folder).
 */
export function readMemory(paths, botId, segments, Reply, { strict = false } = {}) {
  const parts = memorySegments(segments);
  // `strict`: a phone's read; off Linux (no fd paths) only root-level files (fsguard strictFolders).
  const raw = readManaged(botRoot(paths, botId), parts, { maxBytes: MAX_MEMORY_BYTES, singleLink: true, strictFolders: strict });
  // Not the router's "not found": clients tell a missing file from a launcher without this route.
  if (raw === null) throw new GuardError(404, MISSING_MEMORY_FILE);
  const revision = revisionOf(raw);
  return new Reply({ path: parts.join("/"), contents: raw.toString("utf8"), size: raw.length, revision }, { etag: etag(revision) });
}

/**
 * GET /v1/bots/:botId/memory: the memory files there are (`[{ path, size }]`): MEMORY.md, USER.md,
 * and memory/**.md as memorySegments allows them, regular files only, never through a link. For a
 * phone, whose server session can't list or read files (no filesystem:read, Fable r1 change 3).
 */
export function listMemory(paths, botId, { strict = false } = {}) {
  const root = botRoot(paths, botId);
  const files = [];
  // One work budget for the whole walk: every entry read and every folder visited takes one, so
  // empty folders (which add no files) can't hold the synchronous launcher either (round 3).
  const budget = { left: MEMORY_LIST_WORK };
  let truncated = false;
  const sizeOf = (parts) => {
    try {
      const stat = statManaged(root, parts, { strictFolders: strict });
      return stat === null || stat.nlink > 1 || stat.size > MAX_MEMORY_BYTES ? null : stat.size;
    } catch {
      return null;
    }
  };
  for (const name of ROOT_MEMORY_FILES) {
    const size = sizeOf([name]);
    if (size !== null) files.push({ path: name, size });
  }
  // Every folder is listed through an fd checked to be the folder the walk named (fsguard
  // readManagedDir: a folder swapped for a link is refused), and each file is checked the same way.
  // A phone's list off Linux (no fd paths) has the root-level files only: listing memory/ by path
  // could be redirected (readManagedDir refuses it, and the walk stops there).
  const walk = (parts) => {
    if (parts.length >= MAX_DEPTH || files.length >= MAX_MEMORY_LIST) return;
    if (budget.left <= 0) {
      truncated = true;
      return;
    }
    budget.left -= 1;
    let entries;
    try {
      // One more than the cap: a folder cut at the cap says `truncated` too (round 4 nit).
      entries = readManagedDir(root, parts, { maxEntries: MAX_MEMORY_LIST + 1, budget, strictFolders: strict });
    } catch {
      return;
    }
    if (budget.left <= 0) truncated = true;
    if (entries.length > MAX_MEMORY_LIST) {
      truncated = true;
      entries = entries.slice(0, MAX_MEMORY_LIST);
    }
    for (const entry of entries) {
      if (files.length >= MAX_MEMORY_LIST) {
        truncated = true;
        return;
      }
      const next = [...parts, entry.name];
      if (entry.isDirectory && SEGMENT.test(entry.name)) walk(next);
      else if (entry.isFile) {
        try {
          memorySegments(next);
        } catch {
          continue;
        }
        const size = sizeOf(next);
        if (size !== null) files.push({ path: next.join("/"), size });
      }
    }
  };
  walk([MEMORY_DIR]);
  return { files, truncated };
}

/** GET /v1/bots/:botId/spec: the Bot's bot.json as stored (a regular file, never through a link), for a phone. */
export function readSpec(paths, botId) {
  const raw = readManaged(botRoot(paths, botId), ["bot.json"], { maxBytes: 256 * 1024, singleLink: true });
  if (raw === null) throw new GuardError(404, "no such file: bot.json");
  return { contents: raw.toString("utf8") };
}

/**
 * PUT: writes `contents` over the revision it was read at. The file keeps its permission bits
 * (a new one is 0644, like the files T3 writes); missing folders under memory/ are created.
 */
export function writeMemory(paths, botId, segments, body, { ifMatch, ifNoneMatch, strict = false } = {}, Reply) {
  const parts = memorySegments(segments);
  if (body === null || typeof body !== "object" || typeof body.contents !== "string") throw new GuardError(400, "contents: a string is required");
  const bytes = Buffer.from(body.contents, "utf8");
  if (bytes.length > MAX_MEMORY_BYTES) throw new GuardError(413, "file too large");
  const root = botRoot(paths, botId);
  // A link planted at the name (or on the way) fails here (403), a hard-linked file 409, before anything is written.
  const existing = readManaged(root, parts, { maxBytes: MAX_MEMORY_BYTES, singleLink: true, strictFolders: strict });
  let mode = 0o644;
  if (existing !== null) {
    if (ifNoneMatch !== undefined && unquote(ifNoneMatch) === "*") throw new GuardError(412, "the file already exists");
    if (ifMatch === undefined) throw new GuardError(428, "If-Match is required to change a memory file: send the revision it was read at");
    if (unquote(ifMatch) !== revisionOf(existing)) throw new GuardError(412, "the file changed since it was read");
    // Gone or swapped since the read: a 409 the client can act on, not a 500.
    const stat = lstatOrNull(path.join(root, ...parts));
    if (stat === null || !stat.isFile() || stat.nlink > 1) throw new GuardError(409, CHANGED_WHILE_SAVING);
    mode = stat.mode & 0o666;
  } else if (ifMatch !== undefined) {
    throw new GuardError(412, "there is no such file to match");
  }
  try {
    writeManaged(root, parts, bytes, { mode, strictFolders: strict });
  } catch (error) {
    // A folder on the way removed mid-save.
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") throw new GuardError(409, CHANGED_WHILE_SAVING);
    throw error;
  }
  const revision = revisionOf(bytes);
  return new Reply({ path: parts.join("/"), size: bytes.length, revision }, { etag: etag(revision) });
}
