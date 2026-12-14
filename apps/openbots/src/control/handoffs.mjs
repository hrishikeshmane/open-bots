// The handoff ledger and settings (docs/hld/handoffs-rooms.md §2.3, Fable r1 change 6):
// `<state>/control/handoffs/ledger.json` and `settings.json`, 0600, written only by the launcher's
// handoff worker (atomic, fsguard), named in every Read, Edit and Write deny and the sandbox's
// denyRead and denyWrite (both $HOME spellings) and codex-bots' read denies (botsSettings.mjs,
// codexBotsConfig.mjs), like `<state>/rules/`.
//
// The ledger is the only thing that says a run is a handoff run (no saved rules, no "Allow this
// session", no edit grant in it), so it fails closed: a ledger that is not a regular 0600 file of
// this user, is too large, does not parse, or holds a record of an unknown shape reads as `broken`
// with the reason. Then the worker delivers nothing, readiness says why, and every reader treats
// every run as unattributed (bot-kit handoffs `runOrigin` → unknown): the rules answerer and the
// edit grant answer nothing, and the worker counts every run a Bot chat starts from then on as
// automatic work for the limits worker (handoffWorker.mjs `noteRuns`: routines are counted by
// the limits worker itself; runs from before it broke are judged as they were).
// An absent ledger is `none`: no handoffs yet.
import * as fs from "node:fs";
import * as path from "node:path";

import { channelChatEntries } from "../channels/config.mjs";
import { importKit } from "../kit.mjs";
import { markChanged } from "./changed.mjs";
import { ensureRoot, writeManaged } from "./fsguard.mjs";

export const LEDGER_VERSION = 1;
export const LEDGER_FILE = "ledger.json";
export const SETTINGS_FILE = "settings.json";
/** Records kept: open ones always, finished ones for 30 days (the caps and the cards need no more). */
export const KEEP_FINISHED_MS = 30 * 24 * 60 * 60_000;
/** What the reader accepts: a ledger past either reads broken (fail closed). */
export const MAX_LEDGER_BYTES = 8 * 1024 * 1024;
export const MAX_RECORDS = 5000;
/**
 * What the writer keeps, well under the reader's limits (security r1 MEDIUM-2): past either, the
 * oldest finished records go first, so no Bot can grow the ledger into one that reads broken (and
 * turns off every Bot's saved rules, session allows and edit grants with it).
 */
export const KEEP_RECORDS = 2000;
export const KEEP_BYTES = 4 * 1024 * 1024;
/** A deleted chat's name is kept this long after its delete, then dropped (an undeleted one never is). */
export const KEEP_DELETED_CHAT_MS = 30 * 24 * 60 * 60_000;
/** What the reader accepts of named chats (past it the ledger reads broken: fail closed). */
export const MAX_NAMED_CHATS = 50_000;

/**
 * Where the launcher starts to warn (QA v0.5): a fifth under either reader limit. The named chats
 * are never trimmed while their chats exist, so a busy install could grow them into a ledger that
 * reads broken (and stops every handoff); the owner hears of it first, once in the log and quietly
 * in Settings › Permissions › Handoffs.
 */
export const WARN_NAMED_CHATS = 40_000;
export const WARN_LEDGER_BYTES = Math.floor(MAX_LEDGER_BYTES * 0.8);

/** What to tell the owner when the ledger nears what the reader accepts, else null. `read`: readLedger's result. */
export function ledgerNearLimit(paths, read) {
  if (read.status !== "ok") return null;
  let bytes = 0;
  try {
    bytes = fs.statSync(path.join(handoffsDir(paths), LEDGER_FILE)).size;
  } catch {
    return null;
  }
  const count = (read.chats ?? []).length;
  const what =
    count >= WARN_NAMED_CHATS
      ? `Handoffs have used ${count.toLocaleString("en-US")} chats of the ${MAX_NAMED_CHATS.toLocaleString("en-US")} OpenBots keeps track of`
      : bytes >= WARN_LEDGER_BYTES
        ? `The handoff record is ${(bytes / (1024 * 1024)).toFixed(1)} MB of the ${MAX_LEDGER_BYTES / (1024 * 1024)} MB OpenBots reads`
        : null;
  return what === null ? null : `${what}; past that, handoffs stop. Delete handoff chats you no longer need: each is forgotten 30 days after.`;
}

/**
 * Why `value` is no named chat this build understands, or null. A named chat (security review B1):
 * every chat a delivery ever went into, an earlier attempt's too, kept apart from the records so it
 * outlives their 30-day trim and the cap, until the worker deleted the chat: every run in one is
 * handoff-class (bot-kit `runOrigin` with the ledger's chats).
 * `{ threadId, botId, recordId, at, archivedAt, deletedAt }`.
 */
export function namedChatProblem(value) {
  if (!isRecord(value)) return "not an object";
  if (typeof value.threadId !== "string" || value.threadId === "" || typeof value.botId !== "string" || typeof value.recordId !== "string" || typeof value.at !== "string") return "bad chat";
  for (const key of ["archivedAt", "deletedAt"]) if (value[key] !== null && typeof value[key] !== "string") return `bad ${key}`;
  return null;
}

/** A ledger the writer must repair (only too large or too many records): read up to this to prune it. */
const REPAIR_READ_BYTES = 64 * 1024 * 1024;

let kit = null;
/** bot-kit/handoffs (the block, the envelopes, the records, the policy), through kit.mjs (its source or its bundle). */
export function loadHandoffsKit() {
  kit ??= importKit("bot-kit/handoffs");
  return kit;
}

/** The ledger's directory (`paths.handoffsDir`, config.mjs). */
export function handoffsDir(paths) {
  if (typeof paths.handoffsDir !== "string" || !path.isAbsolute(paths.handoffsDir)) throw new Error("no handoffs dir in the launcher paths");
  return paths.handoffsDir;
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** A private file of the launcher: `{ missing }`, `{ text }` or `{ problem }` (never through a link, 0600, this user's). */
function readPrivate(file, maxBytes) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return { missing: true };
    return { problem: `cannot stat ${path.basename(file)} (${error.code ?? error.message})` };
  }
  if (!stat.isFile()) return { problem: `${path.basename(file)} is not a regular file` };
  if ((stat.mode & 0o777) !== 0o600) return { problem: `${path.basename(file)} has mode ${(stat.mode & 0o777).toString(8)}, not 600` };
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) return { problem: `${path.basename(file)} belongs to another user` };
  if (stat.size > maxBytes) return { problem: `${path.basename(file)} is too large` };
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      return { text: fs.readFileSync(fd, "utf8") };
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    return { problem: `cannot read ${path.basename(file)} (${error.code ?? error.message})` };
  }
}

/** The last parse of each ledger file, kept with the identity of the file it was read from (readLedger). */
const parsed = new Map();

/** A file's identity as stat sees it: the same one only while none of these moved (every write is a new inode by rename). */
const identity = (stat) => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.mode}:${stat.uid}`;

function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/**
 * The ledger: `{ status: "none", records: [] }`, `{ status: "ok", records }` or `{ status: "broken",
 * reason, records: [] }`. `problemOf`: bot-kit handoffs `handoffRecordProblem`.
 *
 * The file's checks (a regular file, never a link, 0600, this user's, the size cap) run on every
 * read; its parse and the check of every record are reused while the file is the very one they
 * were made from (device, inode, size, mtime, ctime, mode and owner: a write is an atomic rename, so a new
 * inode), the reading and the verdict alike: a ledger that was broken stays broken until it is
 * another file. The result is frozen, since callers share it (review of v0.3 polish: the roster's
 * reads re-validated a 4 MiB ledger each time, ~9 ms).
 */
export function readLedger(paths, { problemOf, maxBytes = MAX_LEDGER_BYTES, maxRecords = MAX_RECORDS }) {
  const file = path.join(handoffsDir(paths), LEDGER_FILE);
  let stat;
  try {
    stat = fs.lstatSync(file, { bigint: true });
  } catch (error) {
    if (error.code !== "ENOENT") return { status: "broken", reason: `cannot stat ${LEDGER_FILE} (${error.code ?? error.message})`, records: [] };
    parsed.delete(file);
    return { status: "none", records: [], chats: [] };
  }
  const settings = `${maxBytes}:${maxRecords}`;
  const hit = parsed.get(file);
  if (hit !== undefined && hit.problemOf === problemOf && hit.settings === settings && hit.identity === identity(stat) && privateProblem(stat, maxBytes) === null) return hit.result;
  const result = readLedgerFile(file, { problemOf, maxBytes, maxRecords });
  // Kept by the identity of the file it was read from (fstat of the read itself), never the lstat before.
  if (result.identity !== null) parsed.set(file, { identity: result.identity, problemOf, settings, result: deepFreeze(result.ledger) });
  else parsed.delete(file);
  return result.ledger;
}

/** Why `stat` is no ledger file to read (readPrivate's checks), or null. */
function privateProblem(stat, maxBytes) {
  if (!stat.isFile()) return `${LEDGER_FILE} is not a regular file`;
  if ((Number(stat.mode) & 0o777) !== 0o600) return `${LEDGER_FILE} has mode ${(Number(stat.mode) & 0o777).toString(8)}, not 600`;
  if (typeof process.getuid === "function" && Number(stat.uid) !== process.getuid()) return `${LEDGER_FILE} belongs to another user`;
  if (stat.size > BigInt(maxBytes)) return `${LEDGER_FILE} is too large`;
  return null;
}

/** Reads and checks the ledger file once: `{ ledger, identity }` (identity null when nothing was read). */
function readLedgerFile(file, { problemOf, maxBytes, maxRecords }) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === "ENOENT") return { ledger: { status: "none", records: [], chats: [] }, identity: null };
    // A link (ELOOP) or anything else: the checks say why, as before.
    let stat = null;
    try {
      stat = fs.lstatSync(file, { bigint: true });
    } catch {
      // gone meanwhile
    }
    const problem = (stat && privateProblem(stat, maxBytes)) ?? `cannot read ${LEDGER_FILE} (${error.code ?? error.message})`;
    return { ledger: { status: "broken", reason: problem, records: [], ...(/too large$/.test(problem) ? { oversize: true } : {}) }, identity: null };
  }
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    const problem = privateProblem(stat, maxBytes);
    // A file that fails its checks is never kept: they run again on the next read, whatever its times say.
    if (problem !== null) return { ledger: { status: "broken", reason: problem, records: [], ...(/too large$/.test(problem) ? { oversize: true } : {}) }, identity: null };
    return { ledger: parseLedger(fs.readFileSync(fd, "utf8"), { problemOf, maxRecords }), identity: identity(stat) };
  } catch (error) {
    return { ledger: { status: "broken", reason: `cannot read ${LEDGER_FILE} (${error.code ?? error.message})`, records: [] }, identity: null };
  } finally {
    fs.closeSync(fd);
  }
}

function parseLedger(text, { problemOf, maxRecords }) {
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    return { status: "broken", reason: `the ledger does not parse (${error.message})`, records: [] };
  }
  if (!isRecord(body) || body.version !== LEDGER_VERSION || !Array.isArray(body.records)) return { status: "broken", reason: "the ledger has an unknown shape", records: [] };
  if (body.records.length > maxRecords) return { status: "broken", reason: `the ledger holds over ${maxRecords} records`, records: [], oversize: true };
  const ids = new Set();
  const keys = new Set();
  for (const record of body.records) {
    const problem = problemOf(record);
    if (problem !== null) return { status: "broken", reason: `record ${isRecord(record) && typeof record.id === "string" ? record.id : "?"}: ${problem}`, records: [] };
    if (ids.has(record.id) || keys.has(record.key)) return { status: "broken", reason: `record ${record.id} twice`, records: [] };
    ids.add(record.id);
    keys.add(record.key);
  }
  const chats = body.chats === undefined ? [] : body.chats;
  if (!Array.isArray(chats)) return { status: "broken", reason: "the ledger's chats aren't a list", records: [] };
  if (chats.length > MAX_NAMED_CHATS) return { status: "broken", reason: `the ledger names over ${MAX_NAMED_CHATS} chats`, records: [] };
  const named = new Set();
  for (const chat of chats) {
    const problem = namedChatProblem(chat);
    if (problem !== null) return { status: "broken", reason: `a named chat: ${problem}`, records: [] };
    if (named.has(chat.threadId)) return { status: "broken", reason: `chat ${chat.threadId} named twice`, records: [] };
    named.add(chat.threadId);
  }
  return { status: "ok", records: body.records, chats };
}

/**
 * Writes the ledger (0600, atomic), keeping open records and finished ones of the last 30 days, and
 * at most KEEP_RECORDS records and KEEP_BYTES (the oldest finished ones go first; open ones stay).
 * Throws on a record the reader would refuse (`problemOf`), so a bad write can't break the ledger.
 * `chats`: the named chats (security review B1); left out, the file's own are kept. They are never
 * trimmed with the records: only a deleted chat's name goes, KEEP_DELETED_CHAT_MS after its delete.
 */
export function writeLedger(paths, records, { problemOf, nowMs = Date.now(), openStates, keepRecords = KEEP_RECORDS, keepBytes = KEEP_BYTES, chats = undefined }) {
  const current = chats ?? readLedger(paths, { problemOf }).chats ?? [];
  // A record that names a chat the list doesn't (an earlier build's) passes it on before any trim can drop it.
  const all = [...current];
  for (const record of records) {
    for (const [delivery, botId] of [[record?.delivery, record?.target?.botId], [record?.answer?.delivery, record?.source?.botId]]) {
      const threadId = delivery?.threadId;
      if (typeof threadId !== "string" || threadId === record.source?.threadId || typeof botId !== "string" || all.some((chat) => chat.threadId === threadId)) continue;
      all.push({ threadId, botId, recordId: record.id, at: typeof record.updatedAt === "string" ? record.updatedAt : new Date(nowMs).toISOString(), archivedAt: delivery.archivedAt ?? null, deletedAt: delivery.deletedAt ?? null });
    }
  }
  const named = all.filter((chat) => chat.deletedAt === null || nowMs - Date.parse(chat.deletedAt) <= KEEP_DELETED_CHAT_MS);
  for (const chat of named) {
    const problem = namedChatProblem(chat);
    if (problem !== null) throw new Error(`named chat ${chat?.threadId ?? "?"}: ${problem}`);
  }
  const body = (list) => `${JSON.stringify({ version: LEDGER_VERSION, records: list, ...(named.length > 0 ? { chats: named } : {}) }, null, 2)}\n`;
  const chatBytes = named.length === 0 ? 0 : Buffer.byteLength(JSON.stringify(named, null, 2), "utf8") * 2;
  let kept = records.filter((record) => openStates.has(record.state) || nowMs - Date.parse(record.updatedAt) <= KEEP_FINISHED_MS);
  for (const record of kept) {
    const problem = problemOf(record);
    if (problem !== null) throw new Error(`handoff ${record?.id ?? "?"}: ${problem}`);
  }
  // Bytes on disk, as the reader counts them (UTF-8: a CJK character is 3), not UTF-16 length
  // (security r2 LOW). Each record as the file holds it: its lines indented 4 more, a comma.
  const sizeOf = (record) => {
    const json = JSON.stringify(record, null, 2);
    return Buffer.byteLength(json, "utf8") + 4 * (json.split("\n").length) + 2;
  };
  const sizes = new Map(kept.map((record) => [record.id, sizeOf(record)]));
  let bytes = [...sizes.values()].reduce((sum, size) => sum + size, 0) + chatBytes;
  const finished = kept.filter((record) => !openStates.has(record.state)).toSorted((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
  const drop = new Set();
  for (const record of finished) {
    if (kept.length - drop.size <= keepRecords && bytes <= keepBytes) break;
    drop.add(record.id);
    bytes -= sizes.get(record.id);
  }
  kept = kept.filter((record) => !drop.has(record.id));
  let text = body(kept);
  // The estimate is checked against the file itself: past the limit, the oldest finished go until it fits.
  while (Buffer.byteLength(text, "utf8") > keepBytes) {
    const oldest = kept.filter((record) => !openStates.has(record.state)).toSorted((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))[0];
    if (oldest === undefined) break;
    kept = kept.filter((record) => record.id !== oldest.id);
    text = body(kept);
  }
  const dir = ensureRoot(handoffsDir(paths));
  writeManaged(dir, [LEDGER_FILE], text, { mode: 0o600 });
  markChanged(["v1", "handoffs"]);
  return kept;
}

/**
 * A ledger that reads broken only because it is too large or holds too many records (one an older
 * build let grow), pruned by the writer's rules: every record is still checked (`problemOf`), and
 * any other problem leaves it broken. `{ repaired: true, kept }` or `{ repaired: false, reason }`.
 */
export function repairLedger(paths, { problemOf, nowMs = Date.now(), openStates }) {
  const read = readLedger(paths, { problemOf, maxBytes: REPAIR_READ_BYTES, maxRecords: Number.MAX_SAFE_INTEGER });
  if (read.status !== "ok") return { repaired: false, reason: read.reason ?? "nothing to repair" };
  const kept = writeLedger(paths, read.records, { problemOf, nowMs, openStates, chats: read.chats ?? [] });
  return { repaired: true, kept: kept.length, dropped: read.records.length - kept.length };
}

/**
 * The settings: `{ settings, enabledAt, problem }`. `normalize`: bot-kit `normalizeHandoffSettings`.
 * A broken file reads as paused (fail closed: nothing is delivered until the owner saves again).
 * `enabledAt`: when this install first ran the worker (no block in a reply older than that is
 * ever turned into a card: Fable r1 should-fix, the backfill bound).
 */
export function readHandoffSettings(paths, { normalize }) {
  const read = readPrivate(path.join(handoffsDir(paths), SETTINGS_FILE), 64 * 1024);
  if (read.missing) return { settings: normalize({}), enabledAt: null, problem: null };
  if (read.problem) return { settings: { ...normalize({}), paused: true }, enabledAt: null, problem: read.problem };
  try {
    const body = JSON.parse(read.text);
    const enabledAt = isRecord(body) && typeof body.enabledAt === "string" && Number.isFinite(Date.parse(body.enabledAt)) ? body.enabledAt : null;
    return { settings: normalize(isRecord(body) ? body.settings : {}), enabledAt, problem: null };
  } catch (error) {
    return { settings: { ...normalize({}), paused: true }, enabledAt: null, problem: `settings.json does not parse (${error.message})` };
  }
}

/**
 * Who started a run, by the ledger (bot-kit handoffs `runOrigin`): `{ origin, attended }`. `attended`
 * (owner or routine) is the only answer under which a saved rule or the edit grant may answer one of
 * its cards; a broken ledger says `unknown` for every run (Fable r1 change 6). `chatOf(threadId)`
 * reads another chat (the session's `threadChat`): a helper's run is attributed as its parent's
 * (B2), so without it, or when the parent can't be read, a helper's run is unknown.
 */
export function ledgerAttribution(paths) {
  return async (chat, runId, threadId = chat?.threadId, chatOf = null) => {
    const kit = await loadHandoffsKit();
    const read = readLedger(paths, { problemOf: kit.handoffRecordProblem });
    // A run in a chat a delivery went into is handoff-class, whoever typed it (security review M1).
    // So is a run in a channel's chat (channels/: the owner's message from Slack, docs/hld/channels.md §3.5).
    const named = [...namedChatIds(read), ...channelChatEntries(paths).map((entry) => entry.threadId)];
    const parentId = typeof chat?.helperOf === "string" && chat.helperOf !== "" ? chat.helperOf : null;
    const parent = parentId === null || typeof chatOf !== "function" ? null : await chatOf(parentId).then((found) => (found ? { ...found, threadId: parentId } : null), () => null);
    const origin = kit.runOrigin(chat === null ? null : { ...chat, threadId }, runId, kit.ledgerAttributionOf(read.records, read.status !== "broken", named), parent);
    return { origin, attended: kit.ownerAttended(origin) };
  };
}

/** The chats the ledger names and the worker hasn't deleted (security review B1): every run in one is handoff-class. */
export function namedChatIds(read, botId = null) {
  return (read.chats ?? []).filter((chat) => chat.deletedAt === null && (botId === null || chat.botId === botId)).map((chat) => chat.threadId);
}

export function writeHandoffSettings(paths, { settings, enabledAt }) {
  const dir = ensureRoot(handoffsDir(paths));
  writeManaged(dir, [SETTINGS_FILE], `${JSON.stringify({ version: 1, enabledAt, settings }, null, 2)}\n`, { mode: 0o600 });
  markChanged(["v1", "handoffs"]);
}
