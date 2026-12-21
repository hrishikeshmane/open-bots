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
//     Telegram's adds `offset`, the next `getUpdates` offset (only ever forward);
//   - one gateway per surface writes these, so every surface but Slack has its own files
//     (`seen-telegram.json`, `cursors-telegram.json`, the host's `host-telegram.json`: `surfaceFile`);
//   - bounded: past 10 MB, lines the host has consumed (`seq <= host.json cursors.<surface>`,
//     read-only here; the host writes it) are dropped by an atomic rewrite. Nothing the host
//     hasn't read is ever dropped;
//   - redaction (a deleted Bot's messages, the delete dialog's "this computer's copy"): the host
//     lists the keys in `redact.json` (it never writes the journal), and the journal's writer cuts
//     those lines to their keys (`kind: "redacted"`, dedup intact) when it opens and on
//     `redactPending()`; with no gateway running the service applies it (`applyRedaction`). Both
//     processes' writes of the list hold its lock, and a clear removes only the keys it applied.
// Files 0600, dirs 0700, every path through control/fsguard.mjs (no symlink on the way).
import * as fs from "node:fs";

import { readManaged, resolveManaged, writeManaged } from "../control/fsguard.mjs";
import { withLockSync } from "../lock.mjs";

export const JOURNAL_DIR = "journal";
export const SEEN_FILE = "seen.json";
export const CURSORS_FILE = "cursors.json";
export const HOST_FILE = "host.json";
export const REDACT_FILE = "redact.json";
/**
 * The launcher adds to a surface's redaction list and the gateway (another process) clears it, each
 * a read-modify-write: both hold `<list>.lock` across it (a store's own lock: synchronous, a few
 * milliseconds, no other lock taken while held), so an addition is never written over by a clear
 * that read before it. Waited for on the launcher's thread, so short.
 */
const REDACT_LOCK_WAIT_MS = 2_000;
const redactLock = (channelsDir, file) => resolveManaged(channelsDir, [`${file}.lock`], { create: true }).path;
/**
 * Past this the gateway drops the lines the host has read. The host reads the whole journal every
 * 1 to 2 s on the launcher's one thread (`readJournal`), so this bounds that read: measured in the
 * soak, 7.5 ms a megabyte (about 2,000 messages), 67 ms at the old 10 MB.
 */
export const JOURNAL_MAX_BYTES = 512 * 1024;
export const SEEN_TTL_MS = 7 * 24 * 60 * 60_000;
const MAX_READ = 256 * 1024 * 1024;
const MAX_STATE = 8 * 1024 * 1024;

const journalSegments = (surface) => [JOURNAL_DIR, `${surface}.jsonl`];

/**
 * A per-surface state file's name: Slack keeps the plain names (`seen.json`); any other surface gets
 * its own (`seen-telegram.json`), so two gateways (two processes) never write one file.
 */
export const surfaceFile = (name, surface) => (surface === "slack" ? name : name.replace(/(\.[a-z]+)$/, `-${surface}$1`));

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

/** A line cut to its keys: what dedup and the cursors need, none of the owner's words. */
const redactedLine = (line) => ({ v: line.v, seq: line.seq, key: line.key, eventId: line.eventId ?? null, kind: "redacted", receivedAt: line.receivedAt, source: line.source });

/** The host's side: these keys' lines are to be redacted (added to redact.json; applied by the journal's writer). */
export function requestRedaction(channelsDir, surface, keys, { lockWaitMs = REDACT_LOCK_WAIT_MS } = {}) {
  // One file per surface (`redact-telegram.json`): two gateways never rewrite one file.
  const file = surfaceFile(REDACT_FILE, surface);
  // Not taken in time: throws (the caller says the journal couldn't be redacted), writing nothing.
  withLockSync(
    redactLock(channelsDir, file),
    () => {
      const stored = readJson(channelsDir, [file]) ?? {};
      const pending = new Set([...(Array.isArray(stored[surface]) ? stored[surface] : []), ...keys.filter((key) => typeof key === "string")]);
      writeManaged(channelsDir, [file], `${JSON.stringify({ ...stored, version: 1, [surface]: [...pending] })}\n`, { mode: 0o600 });
    },
    { timeoutMs: lockWaitMs },
  );
}

/**
 * Applies redact.json to a surface's journal (an atomic rewrite), then clears it. Only the journal's
 * writer may call it while a gateway runs (its own `redactPending`); otherwise the service does.
 * Returns how many lines were cut. `beforeClear` (after the cut, before the list's lock) and
 * `beforeClearWrite` (under it, before the write): tests only.
 */
export function applyRedaction(channelsDir, surface, { lockWaitMs = REDACT_LOCK_WAIT_MS, beforeClear = () => {}, beforeClearWrite = () => {} } = {}) {
  const file = surfaceFile(REDACT_FILE, surface);
  const stored = readJson(channelsDir, [file]);
  const keys = new Set(Array.isArray(stored?.[surface]) ? stored[surface] : []);
  if (keys.size === 0) return 0;
  const segments = journalSegments(surface);
  const raw = readManaged(channelsDir, segments, { maxBytes: MAX_READ });
  let cut = 0;
  if (raw !== null) {
    const lines = parseLines(raw.toString("utf8")).map((line) => {
      if (!keys.has(line.key) || line.kind === "redacted") return line;
      cut += 1;
      return redactedLine(line);
    });
    if (cut > 0) writeManaged(channelsDir, segments, lines.map((line) => `${JSON.stringify(line)}\n`).join(""), { mode: 0o600 });
  }
  beforeClear();
  // Only the keys applied here leave the list: one the launcher added meanwhile stays for the next
  // apply. Not taken in time: throws, and the applied keys stay listed (applying again cuts nothing more).
  withLockSync(
    redactLock(channelsDir, file),
    () => {
      const now = readJson(channelsDir, [file]) ?? {};
      const left = (Array.isArray(now[surface]) ? now[surface] : []).filter((key) => !keys.has(key));
      const { [surface]: _done, ...rest } = now;
      beforeClearWrite();
      writeManaged(channelsDir, [file], `${JSON.stringify({ ...rest, version: 1, ...(left.length > 0 ? { [surface]: left } : {}) })}\n`, { mode: 0o600 });
    },
    { timeoutMs: lockWaitMs },
  );
  return cut;
}

/** The host's consumed seq for a surface (host.json `{ cursors: { <surface>: seq } }`), 0 when none. */
export function readHostCursor(channelsDir, surface) {
  const value = readJson(channelsDir, [surfaceFile(HOST_FILE, surface)])?.cursors?.[surface];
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

/** The gateway's cursors for a surface: `{ lastTs, lastSeenAt, offset }` (nulls when none). */
export function readCursors(channelsDir, surface) {
  const value = readJson(channelsDir, [surfaceFile(CURSORS_FILE, surface)])?.[surface];
  return {
    lastTs: typeof value?.lastTs === "string" ? value.lastTs : null,
    lastSeenAt: typeof value?.lastSeenAt === "string" ? value.lastSeenAt : null,
    offset: Number.isSafeInteger(value?.offset) && value.offset > 0 ? value.offset : null,
    // Telegram: when the last update arrived (after a week without one, its update ids start anew).
    lastUpdateAt: typeof value?.lastUpdateAt === "string" ? value.lastUpdateAt : null,
  };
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
 * redactPending, seen, markSeen, cursors, setCursors, close }`.
 */
export function openJournal(channelsDir, surface, { maxBytes = JOURNAL_MAX_BYTES, now = () => Date.now() } = {}) {
  const segments = journalSegments(surface);
  const { path: file } = resolveManaged(channelsDir, segments, { create: true });
  try {
    applyRedaction(channelsDir, surface);
  } catch {
    // kept in redact.json: the next redactPending tries again
  }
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
  const seenFile = surfaceFile(SEEN_FILE, surface);
  const cursorsFile = surfaceFile(CURSORS_FILE, surface);
  const storedSeen = readJson(channelsDir, [seenFile])?.keys;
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
    writeManaged(channelsDir, [seenFile], `${JSON.stringify({ version: 1, keys })}\n`, { mode: 0o600 });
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
    /** Applies the host's redact.json (between appends: this is the journal's one writer). */
    redactPending() {
      fs.closeSync(fd);
      try {
        applyRedaction(channelsDir, surface);
      } finally {
        fd = openFd();
      }
      const stat = fs.statSync(file);
      size = stat.size;
      torn = false;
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
    /** Updates `{ lastTs?, lastSeenAt?, offset?, resetOffset?, lastUpdateAt? }` (lastTs and offset only forward) and saves cursors.json. */
    setCursors(patch) {
      const next = { ...cursors };
      if (typeof patch.lastTs === "string" && (next.lastTs === null || compareTs(patch.lastTs, next.lastTs) > 0)) next.lastTs = patch.lastTs;
      if (typeof patch.lastSeenAt === "string") next.lastSeenAt = patch.lastSeenAt;
      // Only forward, unless `resetOffset` (Telegram's update ids start anew after a week without one).
      if (Number.isSafeInteger(patch.offset) && (patch.offset > (next.offset ?? 0) || patch.resetOffset === true)) next.offset = patch.offset;
      if (typeof patch.lastUpdateAt === "string") next.lastUpdateAt = patch.lastUpdateAt;
      cursors = next;
      const stored = readJson(channelsDir, [cursorsFile]) ?? {};
      writeManaged(channelsDir, [cursorsFile], `${JSON.stringify({ ...stored, version: 1, [surface]: cursors }, null, 2)}\n`, { mode: 0o600 });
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
