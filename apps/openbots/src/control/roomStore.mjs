// A room's files (rooms phase 1, docs/hld/handoffs-rooms.md R2): `<state>/control/rooms/<slug>/`
// with room.json (RoomSpec), state.json (RoomState: the router, the seats, the budget) and
// log/YYYY-MM-DD.jsonl (RoomMessage lines). Inside the control dir, so every Bot is denied it by
// the rules that deny the control dir. 0700 dirs, 0600 files, never through a link (fsguard); the
// room host is the only writer. A file that doesn't read or decode is a problem, never an empty
// room: the host pauses the room and attributes every seat run `unknown` (fail closed).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { importKit } from "../kit.mjs";
import { markChanged } from "./changed.mjs";
import { assertSegment, ensureRoot, GuardError, readManaged, removeManaged, resolveManaged, writeManaged } from "./fsguard.mjs";

const MAX_JSON_BYTES = 1024 * 1024;
/** A day's log stops taking lines here (the budget stops a room long before). */
export const MAX_LOG_FILE_BYTES = 16 * 1024 * 1024;
const LOG_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

let roomKit = null;
/** bot-kit/domain/room: the schemas. */
export const loadRoomKit = () => (roomKit ??= importKit("bot-kit/domain/room"));

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** `rm_` + a ULID (time first, so ids sort by time). */
export function newRoomMessageId(nowMs = Date.now()) {
  let time = "";
  let ms = Math.max(0, Math.floor(nowMs));
  for (let index = 0; index < 10; index += 1) {
    time = CROCKFORD[ms % 32] + time;
    ms = Math.floor(ms / 32);
  }
  const random = [...crypto.randomBytes(16)].map((byte) => CROCKFORD[byte % 32]).join("");
  return `rm_${time}${random}`;
}

const root = (paths) => {
  if (typeof paths.roomsStateDir !== "string") throw new GuardError(503, "rooms aren't set up in this launcher");
  return paths.roomsStateDir;
};

/** The rooms that have a dir (slug names), sorted. */
export function listRoomSlugs(paths) {
  const dir = root(paths);
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((name) => SLUG.test(name)).sort();
  } catch {
    return [];
  }
  return names.filter((name) => {
    try {
      const stat = fs.lstatSync(path.join(dir, name));
      return stat.isDirectory() && !stat.isSymbolicLink();
    } catch {
      return false;
    }
  });
}

function readJson(paths, slug, name) {
  assertSegment(slug, "room");
  const raw = readManaged(root(paths), [slug, name], { maxBytes: MAX_JSON_BYTES, singleLink: true });
  if (raw === null) return { value: null };
  try {
    return { value: JSON.parse(raw.toString("utf8")) };
  } catch {
    return { problem: `${name} isn't valid JSON` };
  }
}

/**
 * `{ spec, state }`, or `{ problem }` when either doesn't read or decode (`missing: true` when the
 * room has no files at all).
 */
export async function readRoom(paths, slug) {
  const kit = await loadRoomKit();
  let spec;
  let state;
  try {
    spec = readJson(paths, slug, "room.json");
    state = readJson(paths, slug, "state.json");
  } catch (error) {
    return { problem: `the room's files can't be read (${error?.message ?? error})` };
  }
  if (spec.problem || state.problem) return { problem: spec.problem ?? state.problem };
  if (spec.value === null && state.value === null) return { problem: "no such room", missing: true };
  if (spec.value === null || state.value === null) return { problem: `the room has no ${spec.value === null ? "room.json" : "state.json"}` };
  try {
    return { spec: kit.decodeRoomSpec(spec.value), state: kit.decodeRoomState(state.value) };
  } catch (error) {
    return { problem: `the room's files don't decode (${String(error?.message ?? error).split("\n")[0].slice(0, 200)})` };
  }
}

export async function writeRoomSpec(paths, slug, spec) {
  const kit = await loadRoomKit();
  ensureRoot(root(paths));
  writeManaged(root(paths), [slug, "room.json"], `${JSON.stringify(kit.encodeRoomSpec(kit.decodeRoomSpec(spec)), null, 2)}\n`, { mode: 0o600 });
  markChanged(["v1", "rooms"]);
}

export async function writeRoomState(paths, slug, state) {
  const kit = await loadRoomKit();
  ensureRoot(root(paths));
  writeManaged(root(paths), [slug, "state.json"], `${JSON.stringify(kit.encodeRoomState(kit.decodeRoomState(state)), null, 2)}\n`, { mode: 0o600 });
  markChanged(["v1", "rooms"]);
}

/** Appends log lines (each decoded first: a line the schema refuses is never written), into the file of its UTC day. */
export async function appendRoomLog(paths, slug, lines) {
  if (lines.length === 0) return;
  const kit = await loadRoomKit();
  const byDay = new Map();
  for (const line of lines) {
    const encoded = kit.encodeRoomMessage(kit.decodeRoomMessage(line));
    const day = encoded.createdAt.slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), JSON.stringify(encoded)]);
  }
  ensureRoot(root(paths));
  for (const [day, texts] of byDay) {
    const target = resolveManaged(root(paths), [slug, "log", `${day}.jsonl`], { create: true });
    const fd = fs.openSync(target.path, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.nlink > 1) throw new GuardError(409, "the room's log isn't a plain file");
      const data = `${texts.join("\n")}\n`;
      if (stat.size + Buffer.byteLength(data) > MAX_LOG_FILE_BYTES) throw new GuardError(507, "the room's log for today is full");
      fs.writeSync(fd, data);
    } finally {
      fs.closeSync(fd);
    }
  }
}

/** The log's day files, oldest first. */
function logDays(paths, slug) {
  assertSegment(slug, "room");
  const dir = path.join(root(paths), slug, "log");
  try {
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return [];
    return fs
      .readdirSync(dir)
      .filter((name) => LOG_FILE.test(name))
      .sort();
  } catch {
    return [];
  }
}

/**
 * The newest log lines, oldest first: `{ lines, skipped }` (at most `limit`, from at most `days`
 * day files back; `since`: only the lines after that id). A line that doesn't decode is skipped
 * and counted, never shown.
 */
export async function readRoomLog(paths, slug, { since = null, limit = 500, days = 14 } = {}) {
  const kit = await loadRoomKit();
  const files = logDays(paths, slug).slice(-days);
  const lines = [];
  let skipped = 0;
  for (const file of files.reverse()) {
    let raw = null;
    try {
      raw = readManaged(root(paths), [slug, "log", file], { maxBytes: MAX_LOG_FILE_BYTES, singleLink: true });
    } catch {
      skipped += 1;
      continue;
    }
    if (raw === null) continue;
    const decoded = [];
    for (const text of raw.toString("utf8").split("\n")) {
      if (text.trim() === "") continue;
      try {
        decoded.push(kit.decodeRoomMessage(JSON.parse(text)));
      } catch {
        skipped += 1;
      }
    }
    lines.unshift(...decoded);
    if (since !== null && decoded.some((line) => line.id === since)) break;
    if (since === null && lines.length >= limit) break;
  }
  const from = since === null ? 0 : lines.findIndex((line) => line.id === since) + 1;
  const after = lines.slice(from);
  return { lines: after.slice(-limit), skipped };
}

/** Removes a room's files (its delete). */
export function removeRoomFiles(paths, slug) {
  assertSegment(slug, "room");
  const removed = removeManaged(root(paths), [slug], { recursive: true });
  markChanged(["v1", "rooms"]);
  return removed;
}

/** This install's id (the Principal's `installId`): made once, kept in the rooms dir. */
export function installId(paths) {
  ensureRoot(root(paths));
  const raw = readManaged(root(paths), [".install-id"], { maxBytes: 256, allowDot: true, singleLink: true });
  const current = raw?.toString("utf8").trim();
  if (current && /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(current)) return current;
  const id = `ob-${crypto.randomBytes(12).toString("hex")}`;
  writeManaged(root(paths), [".install-id"], `${id}\n`, { mode: 0o600, allowDot: true });
  return id;
}

/** The room search's bounds (GET /v1/search/rooms): the query, the hits, the day files and bytes read per search. */
export const ROOM_SEARCH = Object.freeze({ minQuery: 2, maxQuery: 200, defaultLimit: 20, maxLimit: 50, days: 60, maxBytes: 64 * 1024 * 1024, snippet: 160, lead: 48, sliceMs: 8 });
/** The lines a person wrote or reads as a message (events are the room's own words, never searched). */
const SEARCHED_KINDS = new Set(["owner", "reply", "handoff"]);
/** A query a raw JSON line can be matched on before decoding (JSON escapes these). */
const ESCAPED = /["\\\u0000-\u001f]/;

/** Whitespace folded, about `size` characters around `at` (the match), with "…" where it was cut. */
export function snippetAround(text, at, length, { size = ROOM_SEARCH.snippet, lead = ROOM_SEARCH.lead } = {}) {
  const start = Math.max(0, Math.min(at - lead, text.length - size));
  const end = Math.min(text.length, Math.max(start + size, at + length));
  const body = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${body}${end < text.length ? "…" : ""}`;
}

/** Who wrote a line, as search shows it: you, a Bot (its slug), someone bridged (their shown name), or the room. */
const authorOf = (author) =>
  author.kind === "owner" ? { kind: "owner" } : author.kind === "bot" ? { kind: "bot", slug: author.slug } : author.kind === "system" ? { kind: "system" } : { kind: "person", name: author.displayName };

/**
 * Every room's messages that contain `query` (case-insensitive plain text: never a pattern),
 * newest first: `{ results: [{ room, roomName, id, kind, author, at, snippet }], truncated }`.
 * Reads only `<rooms>/<slug>/log/*.jsonl` through fsguard (no links), the newest `days` files of
 * each room, at most `maxBytes` in all (`truncated`: older files were left unread). A room whose
 * files don't read, and a line that doesn't decode, are skipped (never shown).
 *
 * The launcher has one thread, and every Bot's permission check waits on it: the search gives the
 * thread back after each file and after every `sliceMs` of matching (measured before this: 60 MiB of
 * logs held it 170 ms, 890 ms for a query with a quote in it, which decodes every line). `now` and
 * `pause` are a test's clock and its count of the times the thread was given back.
 */
export async function searchRoomLogs(
  paths,
  query,
  { limit = ROOM_SEARCH.defaultLimit, days = ROOM_SEARCH.days, maxBytes = ROOM_SEARCH.maxBytes, sliceMs = ROOM_SEARCH.sliceMs, now = () => performance.now(), pause = () => new Promise((resolve) => setImmediate(resolve)) } = {},
) {
  const kit = await loadRoomKit();
  const needle = query.toLowerCase();
  const raw = !ESCAPED.test(needle);
  const hits = [];
  let budget = maxBytes;
  let truncated = false;
  let since = now();
  /** Gives the thread back when this slice has run its time. */
  const breathe = async (always = false) => {
    if (!always && now() - since < sliceMs) return;
    await pause();
    since = now();
  };
  for (const slug of listRoomSlugs(paths)) {
    const room = await readRoom(paths, slug);
    if (room.problem) continue;
    const found = [];
    for (const file of logDays(paths, slug).slice(-days).reverse()) {
      if (found.length >= limit) break;
      let size = 0;
      try {
        size = fs.lstatSync(path.join(root(paths), slug, "log", file)).size;
      } catch {
        continue;
      }
      if (size > budget) {
        truncated = true;
        break;
      }
      let data = null;
      try {
        data = readManaged(root(paths), [slug, "log", file], { maxBytes: Math.min(MAX_LOG_FILE_BYTES, budget), singleLink: true });
      } catch {
        continue;
      }
      if (data === null) continue;
      budget -= data.length;
      // A file read is one block: the thread goes back before its lines are matched.
      await breathe(true);
      const texts = data.toString("utf8").split("\n");
      for (let index = texts.length - 1; index >= 0 && found.length < limit; index -= 1) {
        // Checked every 256 lines: reading the clock per line would cost more than it saves.
        if ((index & 255) === 0) await breathe();
        const text = texts[index];
        if (text.trim() === "" || (raw && !text.toLowerCase().includes(needle))) continue;
        let line;
        try {
          line = kit.decodeRoomMessage(JSON.parse(text));
        } catch {
          continue;
        }
        if (!SEARCHED_KINDS.has(line.kind) || line.room !== slug) continue;
        const lower = line.text.toLowerCase();
        const at = lower.indexOf(needle);
        if (at === -1) continue;
        // A character whose lower case is longer (İ) shifts the place: the snippet starts at the top then.
        const place = lower.length === line.text.length ? at : 0;
        found.push({ room: slug, roomName: room.spec.name, id: line.id, kind: line.kind, author: authorOf(line.author), at: line.createdAt, snippet: snippetAround(line.text, place, needle.length) });
      }
    }
    hits.push(...found);
  }
  hits.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1));
  return { results: hits.slice(0, limit), truncated };
}
