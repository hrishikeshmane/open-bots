// The connectors audit's hash chain, checked by the launcher. connectors-mcp writes each line with
// `seg` (its process's segment), `seq` (0, 1, 2… in it) and `prev` (the SHA-256 of the segment's
// previous line, null for the first); there is no file lock across adapters, so each process
// chains only its own lines. Every `ensure` records each segment's latest head here
// (<state>/control/audit-heads.json, per Bot and per file), and GET …/audit verifies the file
// against the chain and those heads: a changed, removed or reordered line, or a cut end, shows as
// "altered". It catches edits by an agent or by accident, not by a process of the same Unix user,
// which can rewrite the file and the heads alike.
//
// More than one process writes the heads (the launcher; the CLI's ensure in its own process), so
// every read-modify-write of the file holds `<control>/audit-heads.lock`: a store's own lock, held
// only across this file's synchronous read, compute and write, taking no other lock while held (so
// it may be taken under the grant or the settings lock, never the other way). A writer that read
// before another's change and wrote after it would put back what was true before: an archive's heads
// lost (its cut end verifies) and a stale live head left (the Bot's next audit shows "altered").
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { connectorBotIds } from "./connectors.mjs";
import { tryAcquireLock } from "../lock.mjs";
import { ensureRoot, GuardError, readManaged, writeManaged } from "./fsguard.mjs";

export const HEADS_FILE = "audit-heads.json";
export const HEADS_LOCK = "audit-heads.lock";
/**
 * How long a writer waits for another process's hold (the heads file read, merged and written:
 * milliseconds; the audits are read before the lock). Waited on the launcher's thread, so short; a
 * record not taken is skipped (the next ensure records), a revoke's move goes ahead without it (it
 * is never failed by this lock).
 */
const HEADS_LOCK_WAIT_MS = 2_000;
export const LIVE_AUDIT = "audit.jsonl";
/** Larger logs are served without a chain check (it reads the whole file). */
export const MAX_CHAIN_BYTES = 32 * 1024 * 1024;

export const lineHash = (line) => `sha256:${createHash("sha256").update(line).digest("hex")}`;

/**
 * Checks a JSONL audit against its chain and the heads recorded for it:
 * `{ status: "verified" | "altered" | "unchained", breaks, heads, chained, unchained }`. `heads`
 * are this file's segments as they end now (`{ [seg]: { seq, hash } }`). Lines from before
 * chaining (no `seg`) are counted, not judged. A torn last line (being written) is skipped.
 */
export function verifyAuditChain(text, recorded = {}) {
  const lines = text.split("\n").filter((line) => line.length > 0);
  const seen = new Map();
  const breaks = [];
  let chained = 0;
  let unchained = 0;
  lines.forEach((line, index) => {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      if (index !== lines.length - 1 || text.endsWith("\n")) breaks.push(`line ${index + 1} is not a JSON line`);
      return;
    }
    if (entry === null || typeof entry !== "object" || typeof entry.seg !== "string" || !Number.isInteger(entry.seq)) {
      unchained += 1;
      return;
    }
    chained += 1;
    const segment = seen.get(entry.seg) ?? { seq: -1, hash: null, hashes: new Map() };
    const want = segment.seq + 1;
    if (entry.seq !== want) breaks.push(`segment ${entry.seg}: line ${index + 1} is #${entry.seq}, but #${want} comes next (lines missing or moved)`);
    else if ((entry.prev ?? null) !== segment.hash) breaks.push(`segment ${entry.seg}: line ${index + 1} does not follow the line before it (a line was changed)`);
    const hash = lineHash(line);
    segment.seq = entry.seq;
    segment.hash = hash;
    segment.hashes.set(entry.seq, hash);
    seen.set(entry.seg, segment);
  });
  for (const [seg, head] of Object.entries(recorded ?? {})) {
    if (head === null || typeof head !== "object" || !Number.isInteger(head.seq)) continue;
    const now = seen.get(seg);
    if (now === undefined) breaks.push(`segment ${seg}: all ${head.seq + 1} of its recorded lines are gone`);
    else if (now.seq < head.seq) breaks.push(`segment ${seg}: it ends at #${now.seq}, but #${head.seq} was recorded (lines cut from its end)`);
    else if (now.hashes.get(head.seq) !== head.hash) breaks.push(`segment ${seg}: line #${head.seq} is not the one recorded (it was changed)`);
  }
  const heads = Object.fromEntries([...seen].map(([seg, segment]) => [seg, { seq: segment.seq, hash: segment.hash }]));
  return { status: breaks.length > 0 ? "altered" : chained === 0 ? "unchained" : "verified", breaks, heads, chained, unchained };
}

/** `{ version: 1, bots: { [botId]: { [file]: { [seg]: { seq, hash } } } } }`; unreadable means empty. */
export function readHeads(paths) {
  try {
    const raw = readManaged(paths.controlDir, [HEADS_FILE], { maxBytes: 4 * 1024 * 1024 });
    const value = raw === null ? null : JSON.parse(raw.toString("utf8"));
    return value?.version === 1 && value.bots !== null && typeof value.bots === "object" ? value : { version: 1, bots: {} };
  } catch (error) {
    if (error instanceof GuardError || error instanceof SyntaxError) return { version: 1, bots: {} };
    throw error;
  }
}

function writeHeads(paths, heads) {
  writeManaged(paths.controlDir, [HEADS_FILE], `${JSON.stringify(heads)}\n`);
}

/** The file's text, read without following a symlink; null when missing, too large or not a file. */
export function readAuditText(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_CHAIN_BYTES) return null;
    const buffer = Buffer.alloc(stat.size);
    fs.readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * `fn()` holding the heads lock (`{ held: true, value }`), or `{ held: false }` when another process
 * kept it past `waitMs`. Synchronous from the take to the release: nothing else of this process runs
 * in between, so this process never waits for itself.
 */
function underHeadsLock(paths, fn, waitMs) {
  ensureRoot(paths.controlDir);
  const file = path.join(paths.controlDir, HEADS_LOCK);
  const deadline = Date.now() + waitMs;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  let release = tryAcquireLock(file);
  while (release === null && Date.now() < deadline) {
    Atomics.wait(nap, 0, 0, 10 + Math.floor(Math.random() * 20));
    release = tryAcquireLock(file);
  }
  if (release === null) return { held: false };
  try {
    return { held: true, value: fn() };
  } finally {
    release();
  }
}

/**
 * Each Bot's live audit read and checked against the heads in `recorded` (a snapshot): its
 * segments' latest heads, `Map<botId, { [seg]: head }>`. A segment that no longer verifies is left
 * out (it keeps its old head, so the alteration stays visible). The slow part (every audit read and
 * hashed: about 2 s for 50 Bots of 3 MB here), so it runs before the heads lock is taken.
 */
function liveHeads(paths, recorded) {
  const found = new Map();
  for (const botId of connectorBotIds(paths.connectorsDir)) {
    const text = readAuditText(path.join(paths.connectorsDir, botId, LIVE_AUDIT));
    if (text === null) continue;
    const check = verifyAuditChain(text, recorded.bots[botId]?.[LIVE_AUDIT] ?? {});
    const good = Object.entries(check.heads).filter(([seg]) => !check.breaks.some((line) => line.startsWith(`segment ${seg}:`)));
    if (good.length > 0) found.set(botId, Object.fromEntries(good));
  }
  return found;
}

/**
 * `found` (liveHeads) merged into `heads` as read under the lock (true when changed): a head only
 * moves forward (one another process recorded meanwhile at or past it stays), and a segment already
 * recorded for one of the Bot's archives gets no live head (its lines are the archive's: a revoke
 * moves the heads, then the file).
 */
function mergeHeads(heads, found) {
  let changed = false;
  for (const [botId, segments] of found) {
    const bot = heads.bots[botId] ?? {};
    const archived = new Set(Object.entries(bot).flatMap(([file, recorded]) => (file === LIVE_AUDIT || recorded === null || typeof recorded !== "object" ? [] : Object.keys(recorded))));
    const next = { ...(bot[LIVE_AUDIT] ?? {}) };
    let moved = false;
    for (const [seg, head] of Object.entries(segments)) {
      if (archived.has(seg)) continue;
      if (Number.isInteger(next[seg]?.seq) && next[seg].seq >= head.seq) continue;
      next[seg] = head;
      moved = true;
    }
    if (moved) {
      heads.bots[botId] = { ...bot, [LIVE_AUDIT]: next };
      changed = true;
    }
  }
  return changed;
}

/**
 * On every ensure: each Bot's live audit gets its segments' latest heads recorded. Returns false
 * when another process held the heads past `lockWaitMs` (nothing written; the next ensure records).
 * `afterRead` (between the audits' read and the lock) and `beforeWrite` (under the lock, between
 * the heads' read and their write): tests only.
 */
export function recordAuditHeads(paths, { lockWaitMs = HEADS_LOCK_WAIT_MS, afterRead = () => {}, beforeWrite = () => {} } = {}) {
  if (!paths.connectorsDir) return true;
  const found = liveHeads(paths, readHeads(paths));
  afterRead();
  return underHeadsLock(
    paths,
    () => {
      const heads = readHeads(paths);
      const changed = mergeHeads(heads, found);
      beforeWrite();
      if (changed) writeHeads(paths, heads);
    },
    lockWaitMs,
  ).held;
}

/** The live audit is about to be archived as `archiveName`: its heads follow it (after one last record). */
export function moveHeadsToArchive(paths, botId, archiveName, { lockWaitMs = HEADS_LOCK_WAIT_MS } = {}) {
  const found = paths.connectorsDir ? liveHeads(paths, readHeads(paths)) : new Map();
  const move = () => {
    const heads = readHeads(paths);
    mergeHeads(heads, found);
    const bot = heads.bots[botId];
    if (bot?.[LIVE_AUDIT] === undefined) return;
    bot[archiveName] = bot[LIVE_AUDIT];
    delete bot[LIVE_AUDIT];
    writeHeads(paths, heads);
  };
  // A revoke is never failed or left half done by the lock: past the wait it moves the heads unordered, as before the lock.
  if (!underHeadsLock(paths, move, lockWaitMs).held) move();
}

/** Drops a Bot's recorded heads (QA cleanup); the file goes when no Bot is left in it. */
export function forgetHeads(paths, botId) {
  const forget = () => {
    const heads = readHeads(paths);
    if (heads.bots[botId] === undefined) return;
    delete heads.bots[botId];
    if (Object.keys(heads.bots).length === 0) fs.rmSync(path.join(paths.controlDir, HEADS_FILE), { force: true });
    else writeHeads(paths, heads);
  };
  if (!underHeadsLock(paths, forget, HEADS_LOCK_WAIT_MS).held) forget();
}

/** GET …/audit's `chain`: the file checked against its chain and recorded heads. */
export function auditChainStatus(paths, botId, file) {
  const text = readAuditText(file);
  if (text === null) return fs.existsSync(file) ? { status: "too_large", breaks: [], chained: 0, unchained: 0 } : { status: "unchained", breaks: [], chained: 0, unchained: 0 };
  const recorded = readHeads(paths).bots[botId]?.[path.basename(file)] ?? {};
  const { status, breaks, chained, unchained } = verifyAuditChain(text, recorded);
  return { status, breaks: breaks.slice(0, 10), chained, unchained };
}
