// The inbound journal, the gateway's side (docs/hld/channels.md §3.2): `journal/<surface>.jsonl`
// under the channels dir, written by the gateway child only and read by the host.
//
//   - append = one JSON line, written and fsync'ed before `append` returns: the gateway acks a
//     Slack envelope only after that (journal first, ack second);
//   - `seq` +1 per line, continuing across restarts (the last whole line is read on open; a torn
//     last line from a crash is left where it is and skipped by every reader, and the next line
//     starts on a fresh line);
//   - dedup (`seen.json`, 7 days): the `slack:<channel>:<ts>` key and the event id of every line,
//     rebuilt from the journal on open too, so a crash between the journal write and seen.json
//     still collapses Slack's redelivery;
//   - `cursors.json`: `{ lastTs, lastSeenAt }` per surface (what gap-fill reads after a gap);
//   - bounded: past 10 MB, lines the host has consumed (`seq <= host.json cursors.<surface>`,
//     read-only here; the host writes it) are dropped by an atomic rewrite. Nothing the host
//     hasn't read is ever dropped.
// Files 0600, dirs 0700, every path through control/fsguard.mjs (no symlink on the way).
import * as fs from "node:fs";

import { readManaged, resolveManaged, writeManaged } from "../control/fsguard.mjs";

export const JOURNAL_DIR = "journal";
export const SEEN_FILE = "seen.json";
export const CURSORS_FILE = "cursors.json";
export const HOST_FILE = "host.json";
export const JOURNAL_MAX_BYTES = 10 * 1024 * 1024;
export const SEEN_TTL_MS = 7 * 24 * 60 * 60_000;
const MAX_READ = 256 * 1024 * 1024;
const MAX_STATE = 8 * 1024 * 1024;

const journalSegments = (surface) => [JOURNAL_DIR, `${surface}.jsonl`];

function readJson(channelsDir, segments) {
  try {
    const raw = readManaged(channelsDir, segments, { maxBytes: MAX_STATE });
    return raw === null ? null : JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
}

/** Parsed lines of a journal's text; unreadable lines (a torn last one) are skipped. */
function parseLines(text) {
  const lines = [];
  for (const raw of text.split("\n")) {
    if (raw.trim() === "") continue;
    try {
      const line = JSON.parse(raw);
      if (line !== null && typeof line === "object" && Number.isInteger(line.seq)) lines.push(line);
    } catch {
      // a torn line
    }
  }
  return lines;
}

/** The host's consumed seq for a surface (host.json `{ cursors: { <surface>: seq } }`), 0 when none. */
export function readHostCursor(channelsDir, surface) {
  const value = readJson(channelsDir, [HOST_FILE])?.cursors?.[surface];
  return Number.isInteger(value) && value > 0 ? value : 0;
}

/** Every whole journal line with `seq > afterSeq`, in order (the host's read). */
export function readJournal(channelsDir, surface, { afterSeq = 0 } = {}) {
  let raw;
  try {
    raw = readManaged(channelsDir, journalSegments(surface), { maxBytes: MAX_READ });
  } catch {
    return [];
  }
  if (raw === null) return [];
  return parseLines(raw.toString("utf8")).filter((line) => line.seq > afterSeq);
}

/** The gateway's cursors for a surface: `{ lastTs, lastSeenAt }` (nulls when none). */
export function readCursors(channelsDir, surface) {
  const value = readJson(channelsDir, [CURSORS_FILE])?.[surface];
  return { lastTs: typeof value?.lastTs === "string" ? value.lastTs : null, lastSeenAt: typeof value?.lastSeenAt === "string" ? value.lastSeenAt : null };
}

/** Compares two Slack ts strings ("1729600443.000200") numerically. */
export function compareTs(a, b) {
  const [as = "0", af = ""] = String(a).split(".");
  const [bs = "0", bf = ""] = String(b).split(".");
  if (as.length !== bs.length) return as.length - bs.length;
  if (as !== bs) return as < bs ? -1 : 1;
  const fa = af.padEnd(6, "0");
  const fb = bf.padEnd(6, "0");
  return fa === fb ? 0 : fa < fb ? -1 : 1;
}

/**
 * Opens a surface's journal for appending (the gateway's one writer). Returns `{ seq, append,
 * seen, markSeen, cursors, setCursors, close }`.
 */
export function openJournal(channelsDir, surface, { maxBytes = JOURNAL_MAX_BYTES, now = () => Date.now() } = {}) {
  const segments = journalSegments(surface);
  const { path: file } = resolveManaged(channelsDir, segments, { create: true });
  const existing = readManaged(channelsDir, segments, { maxBytes: MAX_READ });
  const text = existing === null ? "" : existing.toString("utf8");
  const lines = parseLines(text);
  let seq = lines.reduce((max, line) => Math.max(max, line.seq), 0);
  let torn = text.length > 0 && !text.endsWith("\n");
  let size = existing === null ? 0 : existing.length;
  let lastCompactCursor = -1;

  // seen: key → ms, from seen.json and the journal's own lines.
  const seenMap = new Map();
  const cutoff = now() - SEEN_TTL_MS;
  const storedSeen = readJson(channelsDir, [SEEN_FILE])?.keys;
  if (storedSeen && typeof storedSeen === "object") {
    for (const [key, at] of Object.entries(storedSeen)) if (Number.isFinite(at) && at > cutoff) seenMap.set(key, at);
  }
  for (const line of lines) {
    const at = Date.parse(line.receivedAt ?? "") || now();
    if (at <= cutoff) continue;
    if (typeof line.key === "string") seenMap.set(line.key, Math.max(seenMap.get(line.key) ?? 0, at));
    if (typeof line.eventId === "string") seenMap.set(line.eventId, Math.max(seenMap.get(line.eventId) ?? 0, at));
  }

  let cursors = readCursors(channelsDir, surface);

  const openFd = () => fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  let fd = openFd();
  fs.fchmodSync(fd, 0o600);

  function writeAll(buffer) {
    let offset = 0;
    while (offset < buffer.length) offset += fs.writeSync(fd, buffer, offset, buffer.length - offset);
  }

  function compact() {
    const hostSeq = readHostCursor(channelsDir, surface);
    if (hostSeq <= 0 || hostSeq === lastCompactCursor) return;
    lastCompactCursor = hostSeq;
    const raw = readManaged(channelsDir, segments, { maxBytes: MAX_READ });
    if (raw === null) return;
    const kept = parseLines(raw.toString("utf8")).filter((line) => line.seq > hostSeq);
    const body = kept.map((line) => `${JSON.stringify(line)}\n`).join("");
    fs.closeSync(fd);
    try {
      writeManaged(channelsDir, segments, body, { mode: 0o600 });
    } finally {
      fd = openFd();
    }
    size = Buffer.byteLength(body);
    torn = false;
  }

  function saveSeen() {
    const limit = now() - SEEN_TTL_MS;
    const keys = {};
    for (const [key, at] of seenMap) {
      if (at > limit) keys[key] = at;
      else seenMap.delete(key);
    }
    writeManaged(channelsDir, [SEEN_FILE], `${JSON.stringify({ version: 1, keys })}\n`, { mode: 0o600 });
  }

  return {
    get seq() {
      return seq;
    },
    /** Appends one line (`v` and `seq` are set here), fsync'ed before returning; returns the line. */
    append(entry) {
      const line = { v: 1, seq: seq + 1, ...entry };
      line.v = 1;
      line.seq = seq + 1;
      const bytes = Buffer.from(`${torn ? "\n" : ""}${JSON.stringify(line)}\n`);
      writeAll(bytes);
      fs.fsyncSync(fd);
      seq = line.seq;
      torn = false;
      size += bytes.length;
      if (size > maxBytes) {
        try {
          compact();
        } catch {
          // the next append tries again once the host's cursor moves
        }
      }
      return line;
    },
    /** Whether either key was seen in the last 7 days. */
    seen(key, eventId) {
      return (typeof key === "string" && seenMap.has(key)) || (typeof eventId === "string" && seenMap.has(eventId));
    },
    /** Records the keys (both, when there are) and saves seen.json. */
    markSeen(key, eventId) {
      const at = now();
      if (typeof key === "string") seenMap.set(key, at);
      if (typeof eventId === "string") seenMap.set(eventId, at);
      saveSeen();
    },
    cursors: () => ({ ...cursors }),
    /** Updates `{ lastTs?, lastSeenAt? }` (lastTs only forward) and saves cursors.json. */
    setCursors(patch) {
      const next = { ...cursors };
      if (typeof patch.lastTs === "string" && (next.lastTs === null || compareTs(patch.lastTs, next.lastTs) > 0)) next.lastTs = patch.lastTs;
      if (typeof patch.lastSeenAt === "string") next.lastSeenAt = patch.lastSeenAt;
      cursors = next;
      const stored = readJson(channelsDir, [CURSORS_FILE]) ?? {};
      writeManaged(channelsDir, [CURSORS_FILE], `${JSON.stringify({ ...stored, version: 1, [surface]: cursors }, null, 2)}\n`, { mode: 0o600 });
    },
    close() {
      try {
        fs.closeSync(fd);
      } catch {
        // closed already
      }
    },
  };
}
