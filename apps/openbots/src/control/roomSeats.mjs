// Room seats' folders (rooms phase 1, docs/hld/handoffs-rooms.md R2 and R3). A seat is one Bot's
// place in one room: `<rooms>/<room>/<bot>/`, beside the projects dir, its own T3 project. It holds
// copies of the Bot's SOUL.md, IDENTITY.md and AGENTS.md (with the room's rules), ROOM.md,
// NOTES.md (the room memory) and CLAUDE.md (imports inside the folder only); never USER.md,
// MEMORY.md, memory/ or a .mcp.json (that is the room grant `none`, by construction).
//
// Isolation is the Bot folders' own machinery (botFolderSettings.mjs, botsSettings.mjs managedRules,
// with seats in their folder list), plus what only a seat gets, in its root `.claude/settings.json`
// and its sandbox: Read, Edit and Write denies of the projects dir (every Bot's home folder, its own
// Bot's private memory included), every other room's dir and every sibling seat, in every spelling,
// and a write deny of its ROOM.md (`seatDenyPlan`). A home Bot gets no deny of the rooms root: a read
// there from a home chat falls outside its working directories and asks (Fable rooms r1, R17 #2).
// Its shell is kept out by the hidden home on Linux, by name on macOS (botFolderSettings.mjs otherFolderDenies).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { botFolderTempDirs } from "./botTempDirs.mjs";
import { folderIsFresh } from "./freshFolders.mjs";
import { assertSegment, ensureRoot, readManaged, removeManaged, resolveManaged, writeManaged } from "./fsguard.mjs";

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
/** At most this many rooms, of at most this many Bots: every seat's deny lists stay literal and short (R2). */
export const MAX_ROOMS = 8;
export const MAX_ROOM_BOTS = 6;
export const MAX_SEAT_NOTES_BYTES = 512 * 1024;
/**
 * At most this many entries of the projects dir are denied to a seat by their own path
 * (projectEntries). Each one is six permission rules and two sandbox entries in the seat's settings
 * file (about 1 KB), and Claude ignores a settings file over 2 MiB whole (measured on 2.1.345):
 * past this the seat's plan is cut and marked `truncated`, so the room host won't wake it
 * (botFolderSettings.mjs seatsTruncated). A host with more home Bots than MAX_DENIED_TEMP_DIRS has
 * every seat refused already; this counts the seat's own list as well.
 */
export const MAX_DENIED_BOT_FOLDERS = 500;
const MAX_PERSONA_BYTES = 1024 * 1024;
const unique = (values) => [...new Set(values)];
const within = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);

function lstatOrNull(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

/** The plain directories (never links) with a slug name directly in `dir`, sorted. */
function slugDirs(dir, max) {
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((name) => SLUG.test(name)).sort();
  } catch {
    return [];
  }
  return names.filter((name) => {
    const stat = lstatOrNull(path.join(dir, name));
    return stat !== null && stat.isDirectory() && !stat.isSymbolicLink();
  }).slice(0, max);
}

/** `dir` as typed, resolved, and under every spelling of `$HOME` (a /local/home/u/x is also /home/u/x). */
export function dirSpellings(paths, dir) {
  const real = canonicalPath(dir);
  const out = [path.resolve(dir), real];
  for (const home of paths.homes ?? []) {
    const realHome = canonicalPath(home);
    if (real.startsWith(`${realHome}${path.sep}`)) {
      const rel = real.slice(realHome.length + 1);
      out.push(path.join(home, rel), path.join(path.resolve(home), rel));
    }
  }
  return unique(out);
}

/** The seat folder of Bot `bot` in room `room` (both slugs). */
export function seatFolder(paths, room, bot) {
  assertSegment(room, "room");
  assertSegment(bot, "Bot");
  return path.join(paths.roomsDir, room, bot);
}

/** Every room dir under the rooms root (slug names, plain dirs), at most MAX_ROOMS + a margin. */
export function roomDirs(paths) {
  return typeof paths.roomsDir === "string" ? slugDirs(paths.roomsDir, MAX_ROOMS * 4).map((room) => path.join(paths.roomsDir, room)) : [];
}

/** Every seat folder on disk: `<rooms>/<room>/<bot>/`, plain dirs only. Never throws. */
export function roomSeatFolders(paths) {
  return roomDirs(paths).flatMap((dir) => slugDirs(dir, MAX_ROOM_BOTS * 4).map((bot) => path.join(dir, bot)));
}

/** `{ room, bot }` when `folder` (any spelling) is a seat folder under the rooms root, else null. */
export function seatOf(paths, folder) {
  if (typeof paths.roomsDir !== "string" || typeof folder !== "string" || folder === "") return null;
  const real = canonicalPath(folder);
  const root = canonicalPath(paths.roomsDir);
  if (!within(real, root) || real === root) return null;
  const parts = path.relative(root, real).split(path.sep);
  if (parts.length !== 2 || !parts.every((part) => SLUG.test(part))) return null;
  return { room: parts[0], bot: parts[1] };
}

/** Whether `folder` (any spelling) is under the rooms root at all: the handoff worker never touches these (R5a). */
export function underRoomsRoot(paths, folder) {
  if (typeof paths.roomsDir !== "string" || typeof folder !== "string" || folder === "") return false;
  return within(canonicalPath(folder), canonicalPath(paths.roomsDir));
}

/** A seat's shell name (its env file `<control>/bot-shell/<name>.env`): never a Bot's slug. */
export const seatShellName = (room, bot) => `room-${room}--${bot}`;

/**
 * What only a seat is denied (R3): `{ dirs, rules, sandboxRead, sandboxWrite, truncated }`. `dirs`
 * (every spelling): the projects dir and each home Bot's folder in it (projectEntries, at most
 * MAX_DENIED_BOT_FOLDERS), each other room's dir, each sibling seat; `rules`: their Read, Edit and
 * Write denies plus an Edit and Write deny of the seat's ROOM.md; `sandboxRead`/`sandboxWrite`: the
 * same, resolved (the sandbox mounts there); `truncated`: how many entries of the projects dir the
 * cap left out (the seat is then not woken). `seats`: every seat folder (siblings are the ones in its room).
 */
export function seatDenyPlan(paths, folder, seats = roomSeatFolders(paths)) {
  const seat = seatOf(paths, folder);
  if (seat === null) return { dirs: [], rules: [], sandboxRead: [], sandboxWrite: [], truncated: 0 };
  const ofSeats = seats.map((other) => seatOf(paths, other)).filter((other) => other !== null);
  const otherRooms = unique([...roomDirs(paths).map((dir) => path.basename(dir)), ...ofSeats.map((other) => other.room)]).filter((name) => name !== seat.room);
  const entries = paths.projectsDir ? projectEntries(paths.projectsDir, seat.bot) : [];
  const kept = entries.slice(0, MAX_DENIED_BOT_FOLDERS);
  const known = unique([
    ...(paths.projectsDir ? [paths.projectsDir, ...kept] : []),
    ...otherRooms.map((name) => path.join(paths.roomsDir, name)),
    ...ofSeats.filter((other) => other.room === seat.room && other.bot !== seat.bot).map((other) => path.join(paths.roomsDir, other.room, other.bot)),
  ]);
  const dirs = unique(known.flatMap((dir) => dirSpellings(paths, dir)));
  const roomFiles = dirSpellings(paths, folder).map((spelling) => path.join(spelling, "ROOM.md"));
  const rules = [
    ...dirs.flatMap((dir) => ["Read", "Edit", "Write"].map((tool) => `${tool}(/${dir}/**)`)),
    ...roomFiles.flatMap((file) => [`Edit(/${file})`, `Write(/${file})`]),
  ];
  const resolved = unique(known.map((dir) => canonicalPath(dir)));
  return { dirs, rules, sandboxRead: resolved, sandboxWrite: [...resolved, path.join(canonicalPath(folder), "ROOM.md")], truncated: entries.length - kept.length };
}

/**
 * Each entry of the projects dir (every home Bot's folder), denied besides the dir itself. On macOS
 * the bots settings re-allow the projects dir by name (sandbox.filesystem.allowRead, so a Bot reads
 * its own folder under the home-wide deny), and Claude's Seatbelt profile lets that allow win over a
 * seat's deny of the same path: a seat's shell read every home Bot's MEMORY.md and USER.md
 * (verify:rooms-offline (s), measured on macOS 26 with Claude Code 2.1.340). A deny below the allow
 * holds there, as a seat's deny of another room's dir under the allowed rooms root does. A Bot made
 * after the seat's last ensure is under the projects dir's deny only, until the next ensure. Sorted,
 * the seat's own Bot's folder (`own`, its private memory) first, so a cut keeps that one. On Linux
 * each costs no bwrap argument (the projects dir's own deny hides it; measured on 2.1.345).
 */
function projectEntries(dir, own) {
  let names = [];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
  return [...names.filter((name) => name === own), ...names.filter((name) => name !== own)].map((name) => path.join(dir, name));
}

/**
 * The spellings seatDenyPlan's rules and sandbox entries start with: `{ rules }` every spelling of
 * the projects dir and the rooms root, `{ entries }` each resolved. One ensure reads them once
 * (botFolderSettings.mjs), not once per rule of every seat's settings file.
 */
export function seatManagedBases(paths) {
  const dirs = [paths.projectsDir, paths.roomsDir].filter(Boolean);
  return { rules: unique(dirs.flatMap((dir) => dirSpellings(paths, dir))), entries: unique(dirs.map((dir) => canonicalPath(dir))) };
}

/** Whether `rule` is one seatDenyPlan writes (any spelling of the projects dir or the rooms root), so a rewrite replaces exactly those. */
export function seatManagedRule(paths, rule, bases = seatManagedBases(paths)) {
  if (typeof rule !== "string") return false;
  return ["Read", "Edit", "Write"].some((tool) => bases.rules.some((base) => rule.startsWith(`${tool}(/${base}/`)));
}

/** Whether a sandbox entry is one seatDenyPlan writes. */
export function seatManagedEntry(paths, entry, bases = seatManagedBases(paths)) {
  if (typeof entry !== "string") return false;
  return bases.entries.some((base) => entry === base || entry.startsWith(`${base}/`));
}

const digestOf = (parts) => `sha256-${crypto.createHash("sha256").update(parts.join("\u0000")).digest("base64")}`;

/** A Bot's persona file from its home folder (the launcher wrote it; a Bot can't), or null. */
function readPersona(paths, bot, name) {
  try {
    return readManaged(paths.projectsDir, [bot, name], { maxBytes: MAX_PERSONA_BYTES, singleLink: true })?.toString("utf8") ?? null;
  } catch {
    return null;
  }
}

/**
 * What a seat's folder is made from, as one digest (`RoomMemberState.personaSyncedFrom`): the Bot's
 * SOUL.md, IDENTITY.md and AGENTS.md, and the room's name, purpose and roster. Null when the Bot's
 * folder has no AGENTS.md. A change in any of them rewrites the seat before its next wake.
 */
export function seatSourceDigest(paths, bot, { roomName, purpose, roster }) {
  const files = ["SOUL.md", "IDENTITY.md", "AGENTS.md"].map((name) => readPersona(paths, bot, name));
  return files[2] === null ? null : digestOf([...files.map((text) => text ?? ""), JSON.stringify({ roomName, purpose: purpose ?? "", roster, version: SEAT_FILES_VERSION })]);
}

/**
 * Writes (or refreshes) a seat's folder: the persona copies, ROOM.md, CLAUDE.md, and NOTES.md once.
 * `kit`: bot-kit `rooms` (the seat files' text). `roster`: `[{ slug, mentionName, name, lead }]`.
 * Returns `{ folder, personaSyncedFrom }`. Throws (GuardError) when the folder can't be made safely.
 */
export function writeSeatFolder(paths, kit, { room, roomName, purpose, bot, roster }) {
  ensureRoot(paths.roomsDir);
  const folder = seatFolder(paths, room, bot);
  resolveManaged(paths.roomsDir, [room, bot, "x"], { create: true });
  const soul = readPersona(paths, bot, "SOUL.md") ?? "";
  const identity = readPersona(paths, bot, "IDENTITY.md") ?? "";
  const agents = readPersona(paths, bot, "AGENTS.md");
  if (agents === null) throw new Error(`${bot} has no AGENTS.md to copy`);
  const me = roster.find((member) => member.slug === bot);
  const tempDirs = botFolderTempDirs(paths);
  const write = (name, text, mode = 0o644) => writeManaged(paths.roomsDir, [room, bot, name], text, { mode, tempDirs });
  write("SOUL.md", soul);
  write("IDENTITY.md", identity);
  write("AGENTS.md", kit.seatAgentsMd(agents, { lead: me?.lead === true }));
  write("ROOM.md", kit.seatRoomMd({ name: roomName, purpose, you: me?.mentionName ?? bot, roster }));
  write("CLAUDE.md", kit.seatClaudeMd());
  const notes = resolveManaged(paths.roomsDir, [room, bot, "NOTES.md"]);
  if (!notes.exists) write("NOTES.md", kit.SEAT_NOTES_SEED);
  return { folder, personaSyncedFrom: seatSourceDigest(paths, bot, { roomName, purpose, roster }) };
}

/** bot-kit rooms persona's SEAT_FILES_VERSION (kept in step by a test): a new shape rewrites every seat. */
export const SEAT_FILES_VERSION = 4;

/**
 * The links in a seat's folder (security review M2), walked with lstat (never following one), at most
 * `max` entries: `{ links, truncated }`. A wake is refused on any.
 */
export function seatLinks(paths, room, bot, { max = 5000 } = {}) {
  const root = seatFolder(paths, room, bot);
  const links = [];
  const stack = [root];
  let seen = 0;
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      seen += 1;
      if (seen > max) return { links, truncated: true };
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) links.push(path.relative(root, full));
      else if (entry.isDirectory()) stack.push(full);
    }
  }
  return { links, truncated: false };
}

/** NOTES.md as the room host reads it: never through a link, one hard link, at most MAX_SEAT_NOTES_BYTES. Null when it can't be read so. */
export function readSeatNotes(paths, room, bot) {
  try {
    const raw = readManaged(paths.roomsDir, [room, bot, "NOTES.md"], { maxBytes: MAX_SEAT_NOTES_BYTES, singleLink: true });
    return raw === null ? "" : raw.toString("utf8");
  } catch {
    return null;
  }
}

/** NOTES.md's size in bytes (0 when missing), or null when it isn't a plain file. */
export function seatNotesSize(paths, room, bot) {
  const file = path.join(seatFolder(paths, room, bot), "NOTES.md");
  const stat = lstatOrNull(file);
  if (stat === null) return 0;
  return stat.isFile() && !stat.isSymbolicLink() ? stat.size : null;
}

/** What is in a room's dir that isn't a seat (the ensure refuses and reports it, R2). */
export function strangersIn(paths, room) {
  const dir = path.join(paths.roomsDir, room);
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((name) => {
    const stat = lstatOrNull(path.join(dir, name));
    return !(SLUG.test(name) && stat !== null && stat.isDirectory() && !stat.isSymbolicLink());
  });
}

/** Removes a seat's folder (fsguard, never through a link). */
export function removeSeatFolder(paths, room, bot) {
  folderIsFresh(seatFolder(paths, room, bot));
  return removeManaged(paths.roomsDir, [room, bot], { recursive: true });
}

/** Removes a room's dir once its seats are gone (only when empty). */
export function removeRoomDir(paths, room) {
  assertSegment(room, "room");
  const dir = path.join(paths.roomsDir, room);
  try {
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch {
    // gone already, or not empty: the ensure reports what stays
  }
}
