// A copy of the chats' database before a newer chat server changes it, so going back a version
// works. From 0.1.17 on, the server refuses a database a newer server has migrated.
//
//   control/chats-database.json   which server last changed the live database, and each server's
//                                 newest migration (learned once that server came up on it)
//   control/chats-backup/         the one copy: the database, its -wal, and copy.json, written last
//   control/chats-restore.json    an order to go back (an update's rollback, or the person's): a
//                                 start never puts the copy back without one
//   control/chats-set-aside/<t>/  the newer database after a restore. Never deleted by OpenBots,
//                                 except by `reset` and `uninstall --purge`
//
// All of it is under control/, which every published version hides from the Bots (Claude and Codex),
// so it stays hidden after going back too. Folders 0700, files 0600: it holds every message and sign-in.
//
// Which file is the true one after a crash or a power cut:
//   while copying          the live one (only read); a copy without copy.json is thrown away
//   copied, not started    the live one; it is copied again
//   while migrating        the live one (each step commits by itself); the good copy stays
//   while restoring        the copy, once the order says "moving": the next start ends the moves
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { freeBytes } from "./diskSpace.mjs";
import { newerVersion } from "./install.mjs";
import { writeWhole } from "./pidFile.mjs";
import { openDatabase, sqliteProblem } from "./sqlite.mjs";

/** The first server that refuses a database a newer one has changed; every one before it opens any. */
const FIRST_REFUSING = "0.1.17";
const MIB = 1024 * 1024;
/** Kept free beside what is needed, so the server can still save messages. */
const SPARE_BYTES = 256 * MIB;
/** What migrating may add to the database (measured: 11 % at the peak, 0.1.15 to 0.1.18). */
const MIGRATION_SHARE = 0.25;
const DATABASE = "statev2.sqlite";

/** A start that must not go on: `word` is its status word. Nothing was changed. */
export class ChatsRefusal extends Error {
  constructor(message, word) {
    super(message);
    this.name = "ChatsRefusal";
    this.word = word;
  }
}

export function chatsPaths(layout) {
  const controlDir = path.join(layout.root, "control");
  return {
    controlDir,
    record: path.join(controlDir, "chats-database.json"),
    copy: path.join(controlDir, "chats-backup"),
    staging: path.join(controlDir, "chats-backup.staging"),
    replaced: path.join(controlDir, "chats-backup.old"),
    order: path.join(controlDir, "chats-restore.json"),
    aside: path.join(controlDir, "chats-set-aside"),
  };
}

const readJson = (file) => {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeWhole(file, `${JSON.stringify(value, null, 2)}\n`);
  syncDir(path.dirname(file));
};
const syncPath = (target, flags) => {
  const fd = fs.openSync(target, flags);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
};
/** A rename or a new name is only kept through a power cut once its folder is written too. */
const syncDir = (dir) => syncPath(dir, "r");
const sizeOf = (file) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
const databaseSize = (file) => sizeOf(file) + sizeOf(`${file}-wal`);

/** The live database, a link followed as the server does. */
export function liveDatabase(layout) {
  const file = path.join(layout.t3Home, "userdata", DATABASE);
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}

function headOf(database) {
  try {
    if (database.prepare("SELECT COUNT(*) AS n FROM sqlite_master").get().n === 0) return null;
    if (database.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'").get().n === 0) return 0;
    return database.prepare("SELECT MAX(migration_id) AS head FROM effect_sql_migrations").get().head ?? 0;
  } finally {
    database.close();
  }
}

/**
 * What is in the database at `file`: `{ head, problem }`. `head`: its newest migration, null when
 * there is no file or nothing in it. `problem`: why a file that is there can't be read; that is
 * never the same as no chats, so nothing may start on it that would change it.
 */
export function readDatabase(file) {
  if (fs.lstatSync(file, { throwIfNoEntry: false }) === undefined) return { head: null, problem: null };
  // Opening it the usual way leaves a -wal and a -shm beside it, so not where nothing is in a -wal.
  if (sizeOf(`${file}-wal`) === 0) {
    try {
      const untouched = pathToFileURL(file);
      untouched.searchParams.set("immutable", "1");
      return { head: headOf(openDatabase(untouched, { readOnly: true })), problem: null };
    } catch {
      // A server that began to write meanwhile: read it the usual way.
    }
  }
  try {
    return { head: headOf(openDatabase(file, { readOnly: true, timeout: 2_000 })), problem: null };
  } catch (error) {
    return { head: null, problem: String(error?.message ?? error) };
  }
}
const migrationHead = (file) => readDatabase(file).head;

// ---- the one rule --------------------------------------------------------------------------------

/** Whether `server` refuses a database a newer server has changed. */
export const refusesNewer = (server) => server === FIRST_REFUSING || newerVersion(server, FIRST_REFUSING);

/** `{ server, version, heads }`: the newest server that ran on the live database, and the OpenBots it came with (from the last start, before there was a record). */
function readRecord(layout) {
  const stored = readJson(chatsPaths(layout).record);
  const text = (value) => (typeof value === "string" ? value : null);
  if (stored !== null) return { server: text(stored.server), version: text(stored.version), heads: stored.heads !== null && typeof stored.heads === "object" ? stored.heads : {} };
  // Without a record, a copy says a newer server began on the database: counted as that one, so the copy stays.
  const began = readJson(path.join(chatsPaths(layout).copy, "copy.json"))?.for;
  return { server: text(began ?? readJson(path.join(layout.runDir, "supervisor.json"))?.t3Version), version: null, heads: {} };
}

/** Whether `server` would refuse a database whose newest migration is `head` (unknown: judged by which server ran on it). */
function refuses(server, head, record) {
  if (!refusesNewer(server) || head === null) return false;
  const own = record.heads[server];
  return Number.isInteger(own) ? head > own : record.server !== null && newerVersion(record.server, server);
}

/** The finished copy: copy.json and its database, else null. */
export function readCopy(layout) {
  const { copy } = chatsPaths(layout);
  const manifest = readJson(path.join(copy, "copy.json"));
  if (manifest === null || !Number.isInteger(manifest.head) || typeof manifest.at !== "string") return null;
  return fs.existsSync(path.join(copy, DATABASE)) ? { ...manifest, file: path.join(copy, DATABASE) } : null;
}

/** Whether `server` leaves a database that can't be read as it is: the one that ran on it last, or an older one that opens any. */
function leavesUnread(layout, server, record) {
  if (record.server === null || newerVersion(server, record.server)) return false;
  // A newer one that began on it since isn't on record, but its copy says so.
  const began = readCopy(layout)?.for;
  return !refusesNewer(server) || (server === record.server && !(typeof began === "string" && newerVersion(began, server)));
}

/**
 * What starting `server` on the live database means: `opens`; else `copy`, the copy it can open
 * (null: there is none). `changedBy`: the OpenBots version that changed it, when that is known.
 * `problem`: the database is there and can't be read, so nobody can say what `server` would do to it.
 */
export function goingBack(layout, server) {
  const record = readRecord(layout);
  const { head, problem } = readDatabase(liveDatabase(layout));
  // A newer one that began on it and never came up isn't on record.
  const changedBy = record.server !== null && newerVersion(record.server, server) ? record.version : null;
  if (problem === null ? !refuses(server, head, record) : leavesUnread(layout, server, record)) return { opens: true, copy: null, changedBy, problem };
  const copy = readCopy(layout);
  const fits = copy !== null && (copy.server === server || copy.head <= (record.heads[server] ?? -1));
  return { opens: false, copy: fits ? copy : null, changedBy, problem };
}

/**
 * Whether `server` would change the live database: it is newer than every server that ran on it
 * and isn't known to have nothing to add. Never for an older one, so a good copy is never replaced
 * by a newer database. One that can't be read: it might.
 */
export function willChange(layout, server) {
  const { head, problem } = readDatabase(liveDatabase(layout));
  const record = readRecord(layout);
  if (problem !== null) return !leavesUnread(layout, server, record);
  if (head === null) return false;
  if (record.server !== null && !newerVersion(server, record.server)) return false;
  return !(record.heads[server] <= head);
}

// ---- room ---------------------------------------------------------------------------------------

/** Whether the file system makes copies that share their blocks (APFS, Btrfs, XFS): tried on a small file. */
function clones(from, dir) {
  const probe = path.join(dir, `.clone-probe-${process.pid}`);
  try {
    if (fs.statSync(from).dev !== fs.statSync(dir).dev) return false;
    fs.writeFileSync(probe, "x", { mode: 0o600 });
    fs.copyFileSync(probe, `${probe}.copy`, fs.constants.COPYFILE_FICLONE_FORCE);
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(probe, { force: true });
    fs.rmSync(`${probe}.copy`, { force: true });
  }
}

/**
 * Whether there is room for `server` to change the database, and for the copy first:
 * `{ ok, copy, needed, free }`. `copy: false` with `ok`: no room for the copy, but the server being
 * left opens any database, so nothing would ever need it. `null`: nothing to change.
 * `report`: nothing is written, so whether a copy shares its blocks isn't tried. Too little for
 * one that doesn't, where one could be needed, is `unsure` and `ok`: the start itself finds out.
 */
export function roomFor(layout, server, { free = freeBytes, report = false } = {}) {
  const live = liveDatabase(layout);
  if (!willChange(layout, server) || readDatabase(live).problem !== null) return null;
  const own = chatsPaths(layout).controlDir;
  if (!report) fs.mkdirSync(own, { recursive: true, mode: 0o700 });
  const controlDir = fs.existsSync(own) ? own : layout.root;
  const size = databaseSize(live);
  const migrating = Math.ceil(size * MIGRATION_SHARE) + SPARE_BYTES;
  const copying = copyIsFromBefore(layout) || (!report && clones(live, controlDir)) ? 0 : Math.ceil(size * 1.05);
  const together = fs.statSync(live).dev === fs.statSync(controlDir).dev;
  const liveFree = free(path.dirname(live)) ?? Number.POSITIVE_INFINITY;
  const copyFree = together ? liveFree : (free(controlDir) ?? Number.POSITIVE_INFINITY);
  if (liveFree < migrating) return { ok: false, copy: false, needed: migrating, free: liveFree };
  const needed = copying + (together ? migrating : SPARE_BYTES);
  if (copyFree >= needed) return { ok: true, copy: true, needed, free: copyFree };
  const { server: left } = readRecord(layout);
  const needless = left !== null && !refusesNewer(left);
  return { ok: needless || report, copy: false, needed, free: copyFree, ...(report && !needless ? { unsure: true } : {}) };
}

// ---- the copy -----------------------------------------------------------------------------------

/** What a crash left of a copy: a finished one takes its place, an unfinished one goes. */
function settleCopies(layout) {
  const paths = chatsPaths(layout);
  if (!fs.existsSync(paths.copy)) {
    const left = [paths.staging, paths.replaced].find((dir) => readJson(path.join(dir, "copy.json")) !== null);
    if (left !== undefined) fs.renameSync(left, paths.copy);
  }
  for (const dir of [paths.staging, paths.replaced]) fs.rmSync(dir, { recursive: true, force: true });
}

async function copyFile(from, to) {
  // FICLONE: shares the blocks where the file system can, else copies them. Not on this thread: a stop must get through.
  await fs.promises.copyFile(from, to, fs.constants.COPYFILE_FICLONE);
  fs.chmodSync(to, 0o600);
  syncPath(to, "r+");
}

/**
 * Whether the copy there is from before this very change: the server that would change the
 * database began to, and was cut off. A new copy would be of a half-changed database.
 */
function copyIsFromBefore(layout) {
  const copy = readCopy(layout);
  return copy !== null && copy.server === readRecord(layout).server && migrationHead(liveDatabase(layout)) > copy.head;
}

/** Copies the live database (the server is stopped) and only then lets go of the copy before. */
async function makeCopy(layout, server, step = () => {}) {
  const paths = chatsPaths(layout);
  const live = liveDatabase(layout);
  const head = migrationHead(live);
  const left = readRecord(layout).server;
  if (copyIsFromBefore(layout)) return false;
  fs.mkdirSync(paths.staging, { recursive: true, mode: 0o700 });
  const target = path.join(paths.staging, DATABASE);
  await copyFile(live, target);
  step("copying");
  // The -wal holds the newest messages; the -shm is made again from it.
  if (fs.existsSync(`${live}-wal`)) await copyFile(`${live}-wal`, `${target}-wal`);
  if (databaseSize(target) !== databaseSize(live) || migrationHead(target) !== head) throw new Error("the copy of your chats doesn't match them");
  fs.rmSync(`${target}-shm`, { force: true });
  writeJson(path.join(paths.staging, "copy.json"), { at: new Date().toISOString(), server: left, for: server, head, bytes: databaseSize(target) });
  if (fs.existsSync(paths.copy)) fs.renameSync(paths.copy, paths.replaced);
  step("swapping");
  fs.renameSync(paths.staging, paths.copy);
  syncDir(paths.controlDir);
  fs.rmSync(paths.replaced, { recursive: true, force: true });
  return true;
}

// ---- going back ---------------------------------------------------------------------------------

export const readOrder = (layout) => readJson(chatsPaths(layout).order);

/** Orders the start of `server` to put its copy back, if it can't open the database as it is then. */
export function orderRestore(layout, server) {
  // One already moving files is finished first.
  if (readOrder(layout)?.moving === undefined) writeJson(chatsPaths(layout).order, { server, at: new Date().toISOString() });
}

/** Takes an order back, unless its files are already moving. */
export function dropOrder(layout) {
  if (readOrder(layout)?.moving === undefined) fs.rmSync(chatsPaths(layout).order, { force: true });
}

/** A rename, never over a file that is there; to another disk (OPEN_BOTS_SERVER_HOME), a whole copy beside its place first. */
async function move(from, to) {
  if (fs.existsSync(to)) throw new Error(`${to} is there already, so ${from} was not moved over it`);
  try {
    fs.renameSync(from, to);
  } catch (error) {
    if (error.code !== "EXDEV") throw error;
    await copyFile(from, `${to}.part`);
    fs.renameSync(`${to}.part`, to);
    syncDir(path.dirname(to));
    fs.rmSync(from, { force: true });
  }
}

/**
 * Sets aside what is at the live place: into this restore's own folder, or, when that has a
 * database, one more beside it (`<t>-2`): an OpenBots started by hand between two halves of a
 * restore made a new one there, or a move to another disk was cut off before its end.
 */
async function moveAside(paths, { live, moving, restored }, { step = () => {} } = {}) {
  if (!fs.existsSync(live) && !fs.existsSync(`${live}-wal`)) return;
  const folder = (n) => path.join(paths.aside, n === 1 ? moving : `${moving}-${n}`);
  let n = 1;
  while (fs.existsSync(folder(n + 1))) n += 1;
  // Its -wal alone belongs to the database that was moved last.
  if (fs.existsSync(path.join(folder(n), fs.existsSync(live) ? DATABASE : `${DATABASE}-wal`))) n += 1;
  fs.mkdirSync(folder(n), { recursive: true, mode: 0o700 });
  writeJson(path.join(folder(n), "set-aside.json"), n === 1 ? restored : { at: new Date().toISOString() });
  for (const suffix of ["", "-wal"]) {
    if (fs.existsSync(`${live}${suffix}`)) await move(`${live}${suffix}`, path.join(folder(n), `${DATABASE}${suffix}`));
    step(`aside${suffix}`);
  }
  fs.rmSync(`${live}-shm`, { force: true });
  syncDir(folder(n));
  syncDir(path.dirname(live));
}

/**
 * The moves, in two stages the order names: a start after a power cut does the stage it was in
 * again. A file still at its old place is moved (again); one that is gone from there was moved.
 * No database is ever moved over another.
 */
async function moveIntoPlace(layout, order, { step = () => {} } = {}) {
  const paths = chatsPaths(layout);
  const { live } = order;
  const aside = path.join(paths.aside, order.moving);
  if (order.stage !== "aside") {
    await moveAside(paths, order, { step });
    writeJson(paths.order, { ...order, stage: "aside" });
    step("between");
  }
  const copy = path.join(paths.copy, DATABASE);
  if (fs.existsSync(copy)) {
    await moveAside(paths, order);
    await move(copy, live);
  }
  syncDir(path.dirname(live));
  step("placed");
  writeJson(paths.record, { ...readRecord(layout), server: order.server });
  fs.rmSync(paths.copy, { recursive: true, force: true });
  fs.rmSync(paths.order, { force: true });
  syncDir(paths.controlDir);
  return { ...order.restored, dir: aside };
}

async function restore(layout, order, copy, { settle, step }) {
  const live = liveDatabase(layout);
  const { changedBy } = goingBack(layout, order.server);
  const settled = await settle({ copy: copy.file, newer: live });
  // Its one file is what moves: everything must be in it.
  if (sizeOf(`${copy.file}-wal`) > 0) throw new Error("the copy of your chats isn't whole");
  const now = new Date().toISOString();
  let name = now.replaceAll(":", "-").slice(0, 19);
  while (fs.existsSync(path.join(chatsPaths(layout).aside, name))) name += "-1";
  const moving = { ...order, live, moving: name, restored: { at: now, copyAt: copy.at, server: order.server, changedBy, settled } };
  writeJson(chatsPaths(layout).order, moving);
  step?.("ordered");
  return moveIntoPlace(layout, moving, { step });
}

// ---- before and after a start ---------------------------------------------------------------------

/** Holds the server's own lock on its data while `body` runs; throws a ChatsRefusal when a server has it. */
async function whileUnused(layout, body) {
  const file = path.join(layout.t3Home, "userdata", "server-owner.sqlite");
  const lock = openDatabase(file, { timeout: 500 });
  try {
    try {
      lock.exec("BEGIN EXCLUSIVE");
    } catch {
      throw new ChatsRefusal(`another chat server still has your chats open (${file}), so this one was not started`, "SERVER_NOT_STOPPED");
    }
    return await body();
  } finally {
    lock.close();
  }
}

/**
 * Why `server` must not start on the database as it is, or null; nothing is changed. A copy is put
 * back only when that was ordered for this very server. `words`: how it names sizes and ways on.
 * `report`: roomFor's, for a command that only tells.
 */
export function startRefusal(layout, server, { words, free, report } = {}) {
  const order = readOrder(layout);
  const live = liveDatabase(layout);
  const unreadable = (problem) => new ChatsRefusal(words.cannotRead({ file: live, problem }), "CHATS_UNREADABLE");
  if (order?.moving !== undefined) return sqliteProblem() === null ? null : unreadable(sqliteProblem());
  const back = goingBack(layout, server);
  if (!back.opens) {
    if (order?.server === server && back.copy !== null && sqliteProblem() === null) return null;
    return back.problem === null ? new ChatsRefusal(words.cannotOpen(back), "CHATS_TOO_NEW") : unreadable(back.problem);
  }
  const room = roomFor(layout, server, { free, report });
  return room === null || room.ok ? null : new ChatsRefusal(words.noRoom(room), "DISK_FULL");
}

/**
 * Before `server` starts, nothing running: ends what a power cut left, puts the copy back when
 * that was ordered, refuses a database it can't open, and copies one it will change. Returns
 * `{ restored, copied, skippedCopy }`. `settle`: chatsSettle.mjs, what must not happen twice.
 * `say(what)`: a line before each long step.
 */
export async function beforeStart(layout, server, { settle, words, say = () => {}, free, step } = {}) {
  const order = readOrder(layout);
  if (order?.moving === undefined) {
    const { head, problem } = readDatabase(liveDatabase(layout));
    // Nothing there; or the server that ran on it last, which says itself what is wrong with it.
    if (head === null && (problem === null || goingBack(layout, server).opens)) return { restored: null, copied: false, skippedCopy: null };
    if (problem !== null && order === null) throw startRefusal(layout, server, { words, free });
  }
  if (sqliteProblem() !== null) throw startRefusal(layout, server, { words, free });
  return whileUnused(layout, async () => {
    let restored = order?.moving === undefined ? null : await moveIntoPlace(layout, order, { step });
    settleCopies(layout);
    // Kept from here on: the last start's record, which this start writes over, was all there was.
    if (!fs.existsSync(chatsPaths(layout).record)) writeJson(chatsPaths(layout).record, readRecord(layout));
    const refusal = startRefusal(layout, server, { words, free });
    if (refusal !== null) throw refusal;
    const back = goingBack(layout, server);
    if (!back.opens) {
      say("restoring");
      restored = await restore(layout, order, back.copy, { settle, step });
    }
    // One for another version, or one that turned out not to be needed.
    dropOrder(layout);
    const room = roomFor(layout, server, { free });
    if (room === null) return { restored, copied: false, skippedCopy: null };
    if (!room.copy) return { restored, copied: false, skippedCopy: room };
    say("copying");
    return { restored, copied: await makeCopy(layout, server, step), skippedCopy: null };
  });
}

/** Once `server` is up on the database: from now on it is the one whose changes count, and its newest migration is known. */
export function noteRan(layout, server, version = null) {
  const { head, problem } = readDatabase(liveDatabase(layout));
  if (head === null && problem === null) return;
  const record = readRecord(layout);
  const newest = record.server === null || !newerVersion(record.server, server);
  writeJson(chatsPaths(layout).record, {
    server: newest ? server : record.server,
    version: newest ? version : record.version,
    // One that opens any database says nothing about its own newest migration.
    heads: refusesNewer(server) && head !== null ? { ...record.heads, [server]: head } : record.heads,
  });
}

/** What changes while a copy or a restore is under way, or the server migrates: a wait that sees it move goes on. `busy`: the copy itself. */
export function movement(layout) {
  const paths = chatsPaths(layout);
  const stat = (file) => {
    const found = fs.statSync(file, { throwIfNoEntry: false });
    return found === undefined ? "-" : `${found.size}:${found.mtimeMs}`;
  };
  const live = path.join(layout.t3Home, "userdata", DATABASE);
  const files = [live, `${live}-wal`, path.join(paths.staging, DATABASE), path.join(paths.staging, `${DATABASE}-wal`), path.join(paths.copy, `${DATABASE}-wal`), `${live}.part`];
  return { busy: fs.existsSync(paths.staging) || fs.existsSync(paths.order), mark: files.map(stat).join(" ") };
}

/** The newer databases set aside, oldest first: `{ dir, bytes, at, copyAt, settled }`. */
export function setAside(layout) {
  const { aside } = chatsPaths(layout);
  if (!fs.existsSync(aside)) return [];
  return fs
    .readdirSync(aside)
    .sort()
    .map((name) => ({ ...readJson(path.join(aside, name, "set-aside.json")), dir: path.join(aside, name), bytes: databaseSize(path.join(aside, name, DATABASE)) }))
    .filter(({ bytes }) => bytes > 0);
}

/** The restores nobody was told of yet (a service's start says it to a log only); from now on they are told. */
export function untoldRestores(layout) {
  return setAside(layout)
    .filter(({ settled, told }) => settled !== undefined && told !== true)
    .map((entry) => {
      const file = path.join(entry.dir, "set-aside.json");
      writeJson(file, { ...readJson(file), told: true });
      return entry;
    });
}

/** `reset`: the copies go with the chats. */
export function removeCopies(layout) {
  const { controlDir: _control, ...own } = chatsPaths(layout);
  for (const target of Object.values(own)) fs.rmSync(target, { recursive: true, force: true });
}
