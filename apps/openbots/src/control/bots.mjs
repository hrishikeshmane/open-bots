// Bots on this install: their local state (BotState) and their folders.
//
//   <state>/bots-state/<botId>/state.json   BotState (placement, T3 refs, routine bindings,
//                                           grants, memory audiences…); never exported, and
//                                           out of the Bot agent's reach (read- and
//                                           write-denied in the bots settings)
//   <state>/bots-state/<botId>/folder.json  { ino, dev, nonce } of a Bot folder this API created
//                                           and whose Bot is not saved yet (a create in progress)
//   <state>/bots-state/<botId>/deleting.json  { startedAt }: the Bot's delete has started (its
//                                           chats capture or its folder delete); a Bot whose
//                                           delete started and whose folder is gone is never
//                                           listed again, and the listing finishes its delete
//   <state>/projects/<botId>/               the Bot folder (bot.json marks it); T3 project
//   <state>/projects/<botId>/.openbots-creation
//                                           that nonce, while the create is in progress: a folder
//                                           is "created here" only when its inode AND this file
//                                           match the record (rmdir + mkdir can reuse an inode)
//
// The botId is the Bot's local slug, i.e. its folder name. Inside the projects dir this module
// only lists names, lstats, creates a Bot folder exclusively (POST …/folder) with its creation
// marker, deletes one on request (DELETE …/folder), and writes the `connectors` and `computer` servers of a Bot
// folder's `.mcp.json` for grants.mjs and computer/enable.mjs (the agent may not edit that file). It never reads or moves a
// `.openbots/state.json` it finds there:
// nothing in open-bots writes that file, so one in a Bot folder was written by something else
// (the Bot's own agent could have) and is reported as a problem, never trusted.
// Every other write to T3 projects goes through T3.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { foldName } from "../paths.mjs";
import { setAsideCut } from "../pidFile.mjs";
import { botFolderTempDirs, projectsTempDir } from "./botTempDirs.mjs";
import { ensureGitStandIn, holdsOnlyEmpty, removeBotShellEnv } from "./botFolderSettings.mjs";
import { BOT_SLUG, MAX_BOT_STATE_BYTES, validateBotState } from "./botState.mjs";
import { folderIsFresh } from "./freshFolders.mjs";
import { ensureRoot, GuardError, isPlaceholder, readManaged, removeManaged as removeManagedFile, writeManaged as writeManagedFile } from "./fsguard.mjs";
import { markOpenBotMade } from "./ownerApi.mjs";
import { planBotTranscripts, removeBotTranscripts, storedThreadIds, summarizeTranscripts } from "./transcripts.mjs";

// Every write and removal this module makes (a Bot's stored state, its markers, its folder) is
// counted, so a reader that keeps a listing between looks (limits/fallbackWorker.mjs) can tell that
// the launcher changed a Bot since. A change made outside the launcher (by hand) is not counted: such
// a reader still lists again after a while by itself.
let changeCount = 0;
/** How many times this launcher wrote or removed a Bot's files through this module (see above). */
export const botsChangeCount = () => changeCount;
const writeManaged = (...args) => {
  try {
    return writeManagedFile(...args);
  } finally {
    changeCount += 1;
  }
};
const removeManaged = (...args) => {
  try {
    return removeManagedFile(...args);
  } finally {
    changeCount += 1;
  }
};

export { botFolderTempDirs, projectsTempDir };

export { MAX_BOT_STATE_BYTES };
const STATE_FILE = "state.json";
const CREATION_FILE = "folder.json";
/** Every thread of the Bot's project as T3 listed it right before the Bot's delete (chatsApi capture). */
const THREADS_FILE = "threads.json";
/** A capture this old is not the delete's any more (a delete that stopped, tried again much later, captures again). */
const THREADS_MAX_AGE_MS = 6 * 60 * 60 * 1000;
/** The Bot's delete has started (markBotDeleting). */
const DELETING_FILE = "deleting.json";
const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_CAPTURED = 10_000;
/** In a new Bot folder while its create is in progress (removed once its state is saved). */
const CREATION_MARKER = ".openbots-creation";
const NONCE = /^[0-9a-f]{64}$/;
const BOT_MARKER = "bot.json";
/** We write compact JSON of a validated (≤ 64 KiB) state; the margin covers the newline. */
const MAX_STORED_BYTES = MAX_BOT_STATE_BYTES + 1024;
const MAX_TAKEN = 5000;
/**
 * The most Bots a person can make here: the create refuses the next one (409 `bots_limit`,
 * botsSettings.mjs assertRoomForBot), with words that say to delete one first. Under what a Bot can
 * be kept apart from the others: each Bot is denied the others' temp dirs by name up to
 * MAX_DENIED_TEMP_DIRS (500, with room for leftovers of deleted Bots and Claude's own), and its root
 * files are listed literally in the shared bots settings, which Claude reads only up to 2 MiB
 * (BOTS_SETTINGS_CREATE_LIMIT refuses a Bot sooner where paths are long).
 */
export const MAX_BOTS = 400;
/** Listings and the bots settings' folder scan stop here; past it every Bot is locked down (botFolderScan `truncated`). */
const MAX_LISTED_BOTS = 2000;
/** Folder walks (delete check, info) stop here: a Bot folder that big is not deleted blind. */
const MAX_WALK_ENTRIES = 100_000;
export const LEGACY_STATE_PROBLEM =
  "a .openbots/state.json in the Bot folder is ignored: BotState lives in the launcher, and nothing in OpenBots writes that file";

/** A handler result with response headers (the server sends `body` with them). */
export class Reply {
  constructor(body, headers) {
    this.body = body;
    this.headers = headers;
  }
}

export function assertBotId(botId) {
  if (typeof botId !== "string" || !BOT_SLUG.test(botId)) {
    throw new GuardError(400, "invalid bot id (a slug: 1-48 lowercase letters, digits and '-', not starting with '-')");
  }
  return botId;
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

const reason = (error) => (error instanceof GuardError ? error.message : (error?.code ?? String(error?.message ?? error)));

/** The projects dir when it exists (null otherwise; created with `create`); never a symlink. */
function projectsRoot(paths, { create = false } = {}) {
  const root = path.resolve(paths.projectsDir);
  let stat = lstatOrNull(root);
  if (stat === null && create) {
    fs.mkdirSync(root, { mode: 0o755 });
    stat = fs.lstatSync(root);
  }
  if (stat === null) return null;
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new GuardError(500, `projects dir ${root} is not a plain directory; refusing`);
  return root;
}

/**
 * Every folder that is or may become a Bot folder: the plain directories (never symlinks) with a
 * slug name directly under the projects dir, with or without a bot.json yet (a create writes the
 * folder first). For the bots settings' literal sandbox write denies (botsSettings.mjs). Never throws.
 */
export function botFolderPaths(paths, { max = MAX_LISTED_BOTS } = {}) {
  return botFolderScan(paths, { max }).folders;
}

/**
 * botFolderPaths with `truncated`: true when there are more folders than `max`, so some get no
 * literal denies (the bots settings then lock every Bot down instead: botsSettings.mjs). Never throws.
 */
export function botFolderScan(paths, { max = MAX_LISTED_BOTS } = {}) {
  let root;
  try {
    root = projectsRoot(paths);
  } catch {
    return { folders: [], truncated: false };
  }
  if (root === null) return { folders: [], truncated: false };
  let names = [];
  try {
    names = fs.readdirSync(root).filter((name) => BOT_SLUG.test(name)).sort();
  } catch {
    return { folders: [], truncated: false };
  }
  const folders = [];
  let truncated = false;
  for (const name of names) {
    const stat = lstatOrNull(path.join(root, name));
    if (!stat?.isDirectory() || stat.isSymbolicLink()) continue;
    if (folders.length >= max) {
      truncated = true;
      break;
    }
    folders.push(path.join(root, name));
  }
  return { folders, truncated };
}

/** Every spelling of the projects dir (as configured and resolved), for matching T3's paths. */
function rootSpellings(paths) {
  const root = path.resolve(paths.projectsDir);
  const spellings = [root];
  try {
    const real = fs.realpathSync(root);
    if (real !== root) spellings.push(real);
  } catch {
    // missing: just the configured one
  }
  return spellings;
}

// ---- stored state -------------------------------------------------------------------------

/** The revision of stored bytes: what GET sends as ETag and PUT compares If-Match against. */
const revisionOf = (raw) => `sha256-${crypto.createHash("sha256").update(raw).digest("base64")}`;
const etag = (revision) => `"${revision}"`;
const unquote = (value) => String(value).trim().replace(/^W\//, "").replace(/^"(.*)"$/, "$1");

function parseState(raw, botId) {
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new GuardError(400, "not valid JSON");
  }
  validateBotState(value);
  if (value.slug !== botId) throw new GuardError(400, `slug: must equal the bot id "${botId}"`);
  return value;
}

/**
 * The stored state: null when there is none, else `{ state, problem, revision }`. With
 * `strict`, a refused read throws as is and a broken file throws 500; without it, both become
 * `problem` (a listing never fails for one bad entry).
 */
function readStored(paths, botId, { strict }) {
  let raw;
  try {
    raw = readManaged(paths.botsStateDir, [botId, STATE_FILE], { maxBytes: MAX_STORED_BYTES });
  } catch (error) {
    if (strict) throw error;
    return { state: null, problem: `stored state: ${reason(error)}`, revision: null };
  }
  if (raw === null) return null;
  try {
    return { state: parseState(raw, botId), problem: null, revision: revisionOf(raw) };
  } catch (error) {
    if (!(error instanceof GuardError)) throw error;
    const problem = `stored state is invalid: ${error.message}`;
    if (strict) throw new GuardError(500, problem);
    return { state: null, problem, revision: revisionOf(raw) };
  }
}

/** A `.openbots/state.json` (any type) in the Bot folder: reported, never read. */
function legacyProblem(root, botId) {
  if (root === null) return null;
  const folder = lstatOrNull(path.join(root, botId));
  if (folder === null || folder.isSymbolicLink() || !folder.isDirectory()) return null;
  const dir = lstatOrNull(path.join(root, botId, ".openbots"));
  if (dir === null || dir.isSymbolicLink() || !dir.isDirectory()) return null;
  return lstatOrNull(path.join(root, botId, ".openbots", STATE_FILE)) === null ? null : LEGACY_STATE_PROBLEM;
}

function loadState(paths, root, botId, { strict }) {
  return readStored(paths, botId, { strict }) ?? { state: null, problem: legacyProblem(root, botId), revision: null };
}

/** Names of entries in a managed dir that are Bot ids (any type: a planted symlink still takes the name). */
function idsIn(dir) {
  if (lstatOrNull(dir) === null) return [];
  ensureRoot(dir);
  return fs.readdirSync(dir).filter((name) => BOT_SLUG.test(name));
}

/**
 * Whether the Bot's delete has started: its marker, or (from before the marker) the chats capture
 * that only a delete writes. Both live in the launcher's own dir, never in the Bot folder.
 */
function deleteStarted(paths, botId) {
  const dir = lstatOrNull(path.join(paths.botsStateDir, botId));
  if (dir === null || dir.isSymbolicLink() || !dir.isDirectory()) return false;
  return [DELETING_FILE, THREADS_FILE].some((name) => lstatOrNull(path.join(paths.botsStateDir, botId, name))?.isFile() === true);
}

/**
 * How long a delete that started may still be finished by itself while the Bot's folder is there.
 * A delete is one confirmed press and takes seconds; a page finishes one cut off by a reload within
 * a minute or two. Past this the confirmation is stale: the Bot is listed whole again (no
 * `deleting`), so nothing deletes its folder until the owner asks again. Without it a delete that
 * failed on the server (or a capture taken while the server was down) left a mark for good, and a
 * project that went missing weeks later, for any reason, would have deleted the folder unasked.
 */
export const DELETE_FINISH_WINDOW_MS = 15 * 60_000;

/** When the Bot's delete started (epoch ms): its marker's `startedAt`, else its capture's `capturedAt`; null when neither says. */
function deleteStartedAt(paths, botId) {
  for (const [name, field] of [[DELETING_FILE, "startedAt"], [THREADS_FILE, "capturedAt"]]) {
    try {
      const raw = readManaged(paths.botsStateDir, [botId, name], { maxBytes: 2 * 1024 * 1024 });
      const at = raw === null ? Number.NaN : Date.parse(JSON.parse(raw.toString("utf8"))?.[field]);
      if (Number.isFinite(at)) return at;
    } catch {
      // Unreadable: no time from this one.
    }
  }
  return null;
}

/** The delete started within the window: its confirmation still stands for the folder (a time in the future never does). */
function deleteStillFresh(paths, botId, now) {
  const at = deleteStartedAt(paths, botId);
  return at !== null && at <= now && now - at <= DELETE_FINISH_WINDOW_MS;
}

/** Nothing of a Bot folder at `<root>/<botId>`: no entry, or only the empty file a sandbox leaves at a deny target. */
const folderGone = (root, botId) => lstatOrNull(path.join(root, botId)) === null || isPlaceholder(path.join(root, botId));

/**
 * Records that the Bot's delete has started (a stored state's Bot only): from here on the delete
 * only moves forward. Once its folder is gone, the listing never shows it again and the control
 * API finishes what the delete left of it (`unfinishedDeletes`), so a delete cut off midway (the
 * page reloaded or closed between its steps) never leaves a Bot with no folder behind.
 */
export function markBotDeleting(paths, botId, { now = Date.now() } = {}) {
  assertBotId(botId);
  if (readManaged(paths.botsStateDir, [botId, STATE_FILE], { maxBytes: MAX_STORED_BYTES }) === null) return false;
  writeManaged(paths.botsStateDir, [botId, DELETING_FILE], `${JSON.stringify({ startedAt: new Date(now).toISOString() })}\n`);
  return true;
}

/**
 * The Bots whose delete started and whose folder is gone from the Bots folder: what is left of
 * each is the launcher's own (stored state, connector settings, caps), for the control API to
 * remove. None while the projects dir is missing or refused (a folder is never assumed gone).
 */
export function unfinishedDeletes(paths) {
  try {
    const root = projectsRoot(paths);
    return root === null ? [] : idsIn(paths.botsStateDir).filter((botId) => deleteStarted(paths, botId) && folderGone(root, botId));
  } catch {
    return [];
  }
}

const isBotFolder = (root, botId) => {
  const folder = lstatOrNull(path.join(root, botId));
  if (folder === null || folder.isSymbolicLink() || !folder.isDirectory()) return false;
  return lstatOrNull(path.join(root, botId, BOT_MARKER))?.isFile() === true;
};

/** `<state>/control/destination-salt`: this install's salt for known-destination ids. */
export const DESTINATION_SALT_FILE = "destination-salt";
const SALT = /^[0-9a-f]{64}$/;

/**
 * This install's salt for the ids BotState keeps of where Bots sent before (bot-kit chat
 * `knownDestinationId` hashes salt + destination), made once: 32 random bytes as hex, 0600.
 * Salted per install, the ids can't be matched against a list of addresses hashed elsewhere.
 * Created exclusively, so two first requests at once agree on one salt. Null without a control dir.
 */
export function destinationSalt(paths) {
  if (!paths.controlDir) return null;
  const read = () => {
    const text = readManaged(paths.controlDir, [DESTINATION_SALT_FILE], { maxBytes: 256 })?.toString("utf8").trim() ?? null;
    return text !== null && SALT.test(text) ? text : null;
  };
  const existing = read();
  if (existing !== null) return existing;
  fs.mkdirSync(paths.controlDir, { recursive: true, mode: 0o700 });
  const file = path.join(paths.controlDir, DESTINATION_SALT_FILE);
  // Something there that isn't a salt (one cut off mid-write): kept beside it as `.cut-<time>`, and
  // a new salt made. Every destination then counts as new, so a first send is flagged again: the safe side.
  if (lstatOrNull(file) !== null) {
    const aside = setAsideCut(file);
    process.stderr.write(`[openbots] ${file} wasn't a salt (cut off mid-write?): kept as ${aside}, and a new one made, so each Bot's next send to a place it sent before is flagged as a first send again\n`);
  }
  // Written whole under a temp name, then linked in: a link refuses any existing name (a symlink
  // included) the way O_EXCL does, so two first requests agree on one salt, and no half-written
  // salt is ever under the name.
  const temp = path.join(paths.controlDir, `.${DESTINATION_SALT_FILE}.${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(temp, `${crypto.randomBytes(32).toString("hex")}\n`, { flag: "wx", mode: 0o600 });
    try {
      fs.linkSync(temp, file);
    } catch (error) {
      // A filesystem without hard links: an exclusive copy (only the copy's own bytes can be cut).
      if (error.code !== "EPERM" && error.code !== "ENOTSUP" && error.code !== "EOPNOTSUPP") throw error;
      fs.copyFileSync(temp, file, fs.constants.COPYFILE_EXCL);
    }
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  } finally {
    fs.rmSync(temp, { force: true });
  }
  const made = read();
  if (made === null) throw new GuardError(500, `${DESTINATION_SALT_FILE} is not a salt; remove it to make a new one (known destinations are then forgotten)`);
  return made;
}

// ---- one-time migrations -------------------------------------------------------------------

/** `<state>/control/migrations.json`: `{ "<name>": "<when it ran>" }`, each migration once per install. */
export const MIGRATIONS_FILE = "migrations.json";
/** 0.6.0-alpha.2 stars OpenBot only when it is made: an older install gets its star once. */
export const STAR_OPENBOT_MIGRATION = "star-openbot";
const OPENBOT_SPEC_ID = "openbot";

function migrationsDone(paths) {
  try {
    const raw = readManaged(paths.controlDir, [MIGRATIONS_FILE], { maxBytes: 64 * 1024 });
    const value = raw === null ? {} : JSON.parse(raw.toString("utf8"));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * Stars a Bot once on an install made before Bots had stars at creation (bots/primary.ts): when
 * no Bot is primary, the OpenBot (the `openbot` template; the oldest of several), else the only
 * Bot. Recorded in MIGRATIONS_FILE whatever it found, so a star the owner removes stays removed
 * and a Bot made later is never starred by it. A failed write is not recorded (tried again on the
 * next listing). Never throws: a listing never fails on it.
 */
export function starOpenBotOnce(paths, { now = () => new Date().toISOString() } = {}) {
  if (!paths.controlDir) return null;
  try {
    const done = migrationsDone(paths);
    if (Object.hasOwn(done, STAR_OPENBOT_MIGRATION)) return null;
    const states = idsIn(paths.botsStateDir)
      .map((botId) => readStored(paths, botId, { strict: false })?.state ?? null)
      .filter((state) => state !== null);
    let starred = null;
    if (!states.some((state) => state.primary === true)) {
      const openBots = states
        .filter((state) => state.install?.specId === OPENBOT_SPEC_ID || state.firstRun?.script === OPENBOT_SPEC_ID)
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.slug.localeCompare(b.slug));
      const pick = openBots[0] ?? (states.length === 1 ? states[0] : null);
      if (pick !== null) {
        const next = { ...pick, primary: true, updatedAt: now() };
        validateBotState(next);
        writeManaged(paths.botsStateDir, [pick.slug, STATE_FILE], `${JSON.stringify(next)}\n`);
        starred = pick.slug;
      }
    }
    fs.mkdirSync(paths.controlDir, { recursive: true, mode: 0o700 });
    writeManaged(paths.controlDir, [MIGRATIONS_FILE], `${JSON.stringify({ ...done, [STAR_OPENBOT_MIGRATION]: now() })}\n`);
    return starred;
  } catch {
    return null;
  }
}

// ---- handlers -----------------------------------------------------------------------------

/**
 * GET /v1/bots: `{ root, roots, taken, bots: [{ botId, folder, state, problem, revision, deleting? }], destinationSalt }`.
 * `deleting`: the Bot's delete started within DELETE_FINISH_WINDOW_MS and its folder is still there
 * (bot-web finishes it once the server has no project for it; an older mark is a stale confirmation
 * and the Bot is listed whole). A Bot whose delete got past its folder is not listed.
 * `taken` is every name a new Bot must not use: folders in the projects dir, stored states and
 * connector state (a new Bot must never inherit an old allowlist).
 * `creating`: the folders whose create is still in progress (`createsInProgress`), sorted: what a
 * page whose create was cut off (a reload) may undo, and nothing else.
 */
export function listBots(paths, { now = Date.now() } = {}) {
  const steps = listingSteps(paths, now);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * `listBots`, giving the launcher's one thread back after every few Bots (each is a few guarded
 * reads): for the workers and reads that go on to wait for the server anyway, so the list they act
 * on is as old as that already. Each Bot is read whole in one turn, but one may be made, changed or
 * deleted before the last is read: never for a check that must hold in the turn it is made in.
 */
export async function listBotsInTurns(paths, { now = Date.now(), perTurn = 6 } = {}) {
  const steps = listingSteps(paths, now);
  let step = steps.next();
  for (let count = 1; !step.done; count += 1) {
    if (count % perTurn === 0) await new Promise((resolve) => setImmediate(resolve));
    step = steps.next();
  }
  return step.value;
}

/** listBots' one pass: it pauses (yields) before each Bot, and before each folder a create may have left. */
function* listingSteps(paths, now) {
  const rootPath = path.resolve(paths.projectsDir);
  const root = projectsRoot(paths);
  const entries = root === null ? [] : fs.readdirSync(root);
  starOpenBotOnce(paths);
  const stored = new Set(idsIn(paths.botsStateDir));
  const connectors = paths.connectorsDir ? idsIn(paths.connectorsDir) : [];
  const taken = [...new Set([...entries, ...stored, ...connectors])].sort().slice(0, MAX_TAKEN);
  const candidates = [...new Set([...entries.filter((name) => BOT_SLUG.test(name)), ...stored])].sort();
  const bots = [];
  // The Bots whose stored state this listing read: none of them is a create in progress.
  const saved = new Set();
  for (const botId of candidates) {
    yield;
    if (bots.length >= MAX_LISTED_BOTS) break;
    let folder = false;
    let result;
    let deleting = false;
    try {
      const started = stored.has(botId) && deleteStarted(paths, botId);
      // A delete that got past the folder: no Bot is left to show (the control API finishes it).
      if (started && root !== null && folderGone(root, botId)) continue;
      // The folder is there: only a fresh confirmation lets the page finish the delete by itself.
      deleting = started && deleteStillFresh(paths, botId, now);
      folder = root !== null && isBotFolder(root, botId);
      result = loadState(paths, root, botId, { strict: false });
    } catch (error) {
      result = { state: null, problem: reason(error), revision: null };
    }
    if (result.revision !== null) saved.add(botId);
    if (!folder && result.state === null && (result.problem === null || !stored.has(botId))) continue;
    bots.push({ botId, folder, state: result.state, problem: result.problem, revision: result.revision, ...(deleting ? { deleting: true } : {}) });
  }
  const salt = destinationSalt(paths);
  const creating = yield* createsInProgress(paths, root, entries.filter((botId) => !saved.has(botId)));
  return { root: rootPath, roots: rootSpellings(paths), taken, bots, creating, ...(salt === null ? {} : { destinationSalt: salt }) };
}

/**
 * The Bot folders (of `entries`, the names in the projects dir) whose create is still in progress:
 * this API made the folder (its creation record matches the folder's inode and the marker's
 * nonce, `createdHere`) and no state was saved for it. Only these may a cut-off create undo
 * (h-09: the page reloaded between the folder, the server's project and the state); a folder
 * someone made, or a Bot whose state was saved, is never one.
 */
function* createsInProgress(paths, root, entries) {
  if (root === null) return [];
  const creating = [];
  for (const botId of entries) {
    if (!BOT_SLUG.test(botId) || creating.length >= MAX_LISTED_BOTS) continue;
    yield;
    try {
      const folder = lstatOrNull(path.join(root, botId));
      if (folder === null || folder.isSymbolicLink() || !folder.isDirectory()) continue;
      if (readManaged(paths.botsStateDir, [botId, STATE_FILE], { maxBytes: MAX_STORED_BYTES }) !== null) continue;
      if (createdHere(paths, root, botId, folder)) creating.push(botId);
    } catch {
      // Unreadable or refused: not shown to be a create in progress, so never undone.
    }
  }
  return creating.sort();
}

/** GET /v1/bots/:botId/state: the stored BotState with its revision as ETag; 404 when there is none. */
export function getBotState(paths, botId) {
  assertBotId(botId);
  // The projects dir is only looked at to explain a 404, so a refused one (a symlink) stays a 404.
  const root = () => {
    try {
      return projectsRoot(paths);
    } catch {
      return null;
    }
  };
  const { state, problem, revision } = readStored(paths, botId, { strict: true }) ?? { state: null, problem: legacyProblem(root(), botId), revision: null };
  if (state === null) throw new GuardError(404, problem ? `not found (${problem})` : "not found");
  return new Reply(state, { etag: etag(revision) });
}

/**
 * PUT /v1/bots/:botId/state: validated, then written 0600 by atomic rename. A write over a stored
 * state must name the revision it was read at, `If-Match: "<rev>"` (428 without one; 412 when it
 * changed since, and for `*`). A write where there is none must not claim one (412 for any
 * If-Match). `If-None-Match: *` refuses one over any stored state (a create). Saving the state
 * also ends a folder creation.
 */
export function putBotState(paths, botId, value, { ifMatch, ifNoneMatch } = {}) {
  assertBotId(botId);
  // The stored bytes' revision (an invalid state has one too, so it can be replaced); a read the
  // guard refuses (a planted symlink) fails the write as it is.
  const existing = readManaged(paths.botsStateDir, [botId, STATE_FILE], { maxBytes: MAX_STORED_BYTES });
  const stored = storedPlacementOf(existing);
  validateBotState(value, { write: { storedSection: stored.section, storedProvider: stored.provider, dev: paths.dev === true } });
  if (value.slug !== botId) throw new GuardError(400, `slug: must equal the bot id "${botId}"`);
  // `computer` is the launcher's (computer/enable.mjs): what is stored stays, whatever the body says.
  value = withStoredComputer(value, stored.computer);
  if (existing !== null) {
    if (ifNoneMatch !== undefined && unquote(ifNoneMatch) === "*") throw new GuardError(412, "a state for this Bot already exists");
    if (ifMatch === undefined) throw new GuardError(428, "If-Match is required to change a stored state: send the revision (ETag) it was read at");
    if (unquote(ifMatch) !== revisionOf(existing)) throw new GuardError(412, "the Bot's state changed since it was read; reload and try again");
  } else if (ifMatch !== undefined) {
    throw new GuardError(412, "there is no stored state for this Bot to match");
  }
  const raw = `${JSON.stringify(value)}\n`;
  writeManaged(paths.botsStateDir, [botId, STATE_FILE], raw);
  // The first Bot exists: remembered for the install, so it is never made by itself a second time.
  if (value.firstRun !== undefined) markOpenBotMade(paths);
  if (removeManaged(paths.botsStateDir, [botId, CREATION_FILE])) endCreation(paths, botId);
  return new Reply(value, { etag: etag(revisionOf(Buffer.from(raw))) });
}

/** The section, provider instance and computer switch in stored state bytes (null each: none, or unreadable). */
function storedPlacementOf(raw) {
  if (raw === null) return { section: null, provider: null, computer: null };
  try {
    const stored = JSON.parse(raw.toString("utf8"));
    const section = stored?.placement?.section;
    const provider = stored?.providerInstanceId;
    const computer = typeof stored?.computer?.enabled === "boolean" ? { enabled: stored.computer.enabled, ...(typeof stored.computer.changedAt === "string" ? { changedAt: stored.computer.changedAt } : {}) } : null;
    return { section: typeof section === "string" ? section : null, provider: typeof provider === "string" ? provider : null, computer };
  } catch {
    return { section: null, provider: null, computer: null };
  }
}

/** `value` with the stored `computer` (or none), in its place. */
function withStoredComputer(value, computer) {
  const sent = value.computer;
  const sameAsStored =
    computer === null
      ? !Object.hasOwn(value, "computer")
      : sent?.enabled === computer.enabled && sent.changedAt === computer.changedAt && Object.keys(sent).length === Object.keys(computer).length;
  if (sameAsStored) return value;
  const { computer: _sent, ...rest } = value;
  return computer === null ? rest : { ...rest, computer: { ...computer } };
}

/**
 * Sets BotState.computer.enabled (computer/enable.mjs, the only caller): read, changed, checked
 * and written by atomic rename, with `updatedAt`. 404 without a stored state. Returns the state.
 */
export function setBotComputer(paths, botId, enabled) {
  assertBotId(botId);
  if (typeof enabled !== "boolean") throw new GuardError(400, "enabled must be true or false");
  const raw = readManaged(paths.botsStateDir, [botId, STATE_FILE], { maxBytes: MAX_STORED_BYTES });
  if (raw === null) throw new GuardError(404, "not found");
  let state;
  try {
    state = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new GuardError(409, "the Bot's stored state is not valid JSON");
  }
  const now = new Date().toISOString();
  // changedAt: when it last switched (the chat's "which is off" reads it); kept when the value stays.
  const same = state.computer?.enabled === enabled && typeof state.computer?.changedAt === "string";
  const next = { ...state, computer: { enabled, changedAt: same ? state.computer.changedAt : now }, updatedAt: now };
  validateBotState(next);
  writeManaged(paths.botsStateDir, [botId, STATE_FILE], `${JSON.stringify(next)}\n`);
  return next;
}

/** Removes the creation marker from a Bot folder whose create finished (best effort). */
function endCreation(paths, botId) {
  try {
    const root = projectsRoot(paths);
    if (root !== null) removeManaged(root, [botId, CREATION_MARKER], { allowDot: true });
  } catch {
    // A marker left behind proves nothing without its creation record.
  }
}

/** DELETE /v1/bots/:botId/state: the stored state (and a creation record). */
export function removeBotState(paths, botId) {
  assertBotId(botId);
  return { deleted: removeManaged(paths.botsStateDir, [botId], { recursive: true }) };
}

function readCreation(paths, botId) {
  try {
    const raw = readManaged(paths.botsStateDir, [botId, CREATION_FILE], { maxBytes: 4096 });
    const value = raw === null ? null : JSON.parse(raw.toString("utf8"));
    return value && typeof value.ino === "number" && typeof value.dev === "number" && typeof value.nonce === "string" && NONCE.test(value.nonce) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Whether `<root>/<botId>` (its lstat: `folder`) is the folder this API created for a create
 * still in progress: the inode recorded AND the recorded nonce in its marker file. The inode
 * alone is not enough: a folder removed and made again may get the old inode.
 */
function createdHere(paths, root, botId, folder) {
  const creation = readCreation(paths, botId);
  if (creation === null || creation.ino !== folder.ino || creation.dev !== folder.dev) return false;
  let marker;
  try {
    marker = readManaged(root, [botId, CREATION_MARKER], { maxBytes: 256, allowDot: true });
  } catch {
    return false;
  }
  const expected = Buffer.from(creation.nonce);
  return marker !== null && marker.length === expected.length && crypto.timingSafeEqual(marker, expected);
}

/**
 * POST /v1/bots/:botId/folder: creates `<projects>/<botId>` exclusively (409 when anything by
 * that name exists, or the Bot has a stored state or connector state) and records it, so a
 * failed create can remove the folder it made, and only that folder.
 */
export function createBotFolder(paths, botId) {
  assertBotId(botId);
  // `bot_exists`: the one refusal that means a Bot by this name is there now (another window made it a moment ago).
  if (readStored(paths, botId, { strict: false }) !== null) throw new GuardError(409, `a Bot named "${botId}" already exists`, "bot_exists");
  // A new Bot must never inherit an old one's connector allowlist.
  if (paths.connectorsDir && lstatOrNull(path.join(paths.connectorsDir, botId)) !== null) {
    throw new GuardError(409, `connector settings named "${botId}" still exist (from a deleted Bot); pick another name`);
  }
  const root = projectsRoot(paths, { create: true });
  const folder = path.join(root, botId);
  // A deleted Bot's name stays denied in a Codex session loaded before the delete (each Bot
  // folder's .codex/config.toml, codexBotsConfig.mjs folderReadDenies), and its bwrap leaves an
  // empty 0444 file at a missing deny target: that file is no Bot, so it never takes the name.
  if (isPlaceholder(folder)) fs.rmSync(folder, { force: true });
  try {
    fs.mkdirSync(folder, { mode: 0o755 });
  } catch (error) {
    if (error.code === "EEXIST") throw new GuardError(409, `something named "${botId}" already exists in the Bots folder`);
    throw error;
  }
  folderIsFresh(folder);
  const made = fs.lstatSync(folder);
  const nonce = crypto.randomBytes(32).toString("hex");
  try {
    writeManaged(root, [botId, CREATION_MARKER], nonce, { allowDot: true });
    writeManaged(paths.botsStateDir, [botId, CREATION_FILE], `${JSON.stringify({ ino: made.ino, dev: made.dev, nonce, createdAt: new Date().toISOString() })}\n`);
  } catch (error) {
    // Without the record nobody could clean it up through this API: undo the mkdir.
    fs.rmSync(path.join(folder, CREATION_MARKER), { force: true });
    fs.rmdirSync(folder);
    throw error;
  }
  // Nothing lived at this path a moment ago (mkdir was exclusive): Claude transcripts filed under
  // it are an earlier, deleted Bot's (deleted before the launcher removed them), never the new one's.
  // So are Codex session logs that ran there (FI-05), but those never reach a new Bot's session:
  // what of them stays doesn't stop the create.
  const codexLeftovers = removeBotTranscripts(paths, botId, { claude: false });
  const leftovers = removeBotTranscripts(paths, botId, { codex: false });
  if (leftovers.kept.length > 0) {
    // What stays would be the new Bot's too: Claude lists that dir's sessions and loads its
    // memory/ in every session of the folder. Undo the folder (it is still empty) and say why.
    fs.rmSync(path.join(folder, CREATION_MARKER), { force: true });
    fs.rmdirSync(folder);
    removeManaged(paths.botsStateDir, [botId, CREATION_FILE]);
    try {
      // The record's dir held nothing else (no state: checked above), so the name isn't taken by it.
      fs.rmdirSync(path.join(paths.botsStateDir, botId));
    } catch {
      // not empty, or gone: leave it
    }
    throw new GuardError(
      409,
      `Claude keeps transcripts under the name “${botId}” that the launcher can't remove, and a new Bot there would see them: ${leftovers.kept[0]}${leftovers.kept.length > 1 ? ` (and ${leftovers.kept.length - 1} more)` : ""}. Pick another name, or remove them by hand.`,
      "transcripts_kept",
    );
  }
  // Its own Claude settings dir, always: on Linux the sandbox's write deny on it binds only to a
  // path that exists, so an absent one could be made by the Bot with hooks off (t3Guard/api.mjs folderHooksProblem).
  fs.mkdirSync(path.join(folder, ".claude"), { mode: 0o755 });
  // And its `.git` stand-in, an empty read-only dir (botFolderSettings.mjs ensureGitStandIn): no Bot makes a repository here.
  ensureGitStandIn(folder);
  const removedAny = leftovers.removed > 0 || codexLeftovers.codexSessions > 0;
  return { created: true, path: folder, ...(removedAny ? { leftovers: { ...leftovers, codexSessions: codexLeftovers.codexSessions, bytes: leftovers.bytes + codexLeftovers.bytes } } : {}) };
}

const MAX_UNREADABLE = 20;
const denied = (error) => error?.code === "EACCES" || error?.code === "EPERM";

/**
 * Every `.git` entry (file or dir) under a folder, without following symlinks, and what it can't
 * read (a subfolder without read or search permission): a delete refuses what it can't check.
 */
function walk(folder) {
  const checkouts = [];
  const unreadable = [];
  let entries = 0;
  let bytes = 0;
  const stack = [""];
  const done = (truncated) => ({ checkouts: checkouts.sort(), unreadable: unreadable.sort(), entries, bytes, truncated });
  while (stack.length > 0) {
    const relative = stack.pop();
    let listing;
    try {
      listing = fs.readdirSync(path.join(folder, relative), { withFileTypes: true });
    } catch (error) {
      if (!denied(error)) throw error;
      if (unreadable.length < MAX_UNREADABLE) unreadable.push(relative || ".");
      continue;
    }
    for (const entry of listing) {
      entries += 1;
      if (entries > MAX_WALK_ENTRIES) return done(true);
      const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
      // `.GIT` is a checkout too where the filesystem ignores case (git opens `.git`). Not the
      // launcher's own `.git` stand-in at the root, empty or holding only the sandbox's empty mount
      // points (botFolderSettings.mjs ensureGitStandIn): no checkout.
      if (foldName(entry.name) === ".git" && !(relative === "" && entry.isDirectory() && holdsOnlyEmpty(path.join(folder, child)))) checkouts.push(child);
      if (entry.isDirectory()) stack.push(child);
      else if (entry.isFile()) {
        try {
          bytes += fs.lstatSync(path.join(folder, child)).size;
        } catch (error) {
          if (!denied(error)) throw error;
          if (unreadable.length < MAX_UNREADABLE) unreadable.push(child);
        }
      }
    }
  }
  return done(false);
}

/**
 * The Bot's conversation outside its folder (transcripts.mjs): Claude's transcripts and Codex's
 * session logs of the folder's sessions, and T3's logs of the threads its stored state names. Read before the state
 * goes (bot-web deletes it last), so the delete knows its threads.
 */
const transcriptOptions = (paths, botId) => {
  const state = readStored(paths, botId, { strict: false })?.state ?? null;
  const stored = storedThreadIds(state);
  const captured = capturedThreadIds(paths, botId, state);
  // With T3's own list of the project, a stored id counts only when T3 listed it too (the stored
  // ones are the computer's to write, and still never another Bot's).
  const threadIds = captured === null ? stored : [...new Set([...stored.filter((id) => captured.includes(id)), ...captured])];
  return { threadIds, projectId: typeof state?.projectId === "string" ? state.projectId : null };
};

/**
 * Keeps every thread of the Bot's project as T3 just listed it (POST …/chats/capture, right before
 * bot-web deletes the project), so the folder delete sweeps the logs of its side chats and of its
 * routines' fresh-chat runs too: names from T3, never from a request or the Bot.
 */
export function captureBotThreads(paths, botId, { projectId, threadIds, now = Date.now() }) {
  assertBotId(botId);
  const ids = [...new Set(threadIds.filter((id) => typeof id === "string" && THREAD_ID.test(id)))].slice(0, MAX_CAPTURED);
  writeManaged(paths.botsStateDir, [botId, THREADS_FILE], `${JSON.stringify({ projectId, threadIds: ids, capturedAt: new Date(now).toISOString() })}\n`);
  return ids;
}

/** The captured threads, when they are of the stored state's project and fresh; null when there is no such capture. */
function capturedThreadIds(paths, botId, state, now = Date.now()) {
  if (state === null || typeof state.projectId !== "string") return null;
  try {
    const raw = readManaged(paths.botsStateDir, [botId, THREADS_FILE], { maxBytes: 2 * 1024 * 1024 });
    const value = raw === null ? null : JSON.parse(raw.toString("utf8"));
    const age = now - Date.parse(value?.capturedAt ?? "");
    if (value?.projectId !== state.projectId || !Number.isFinite(age) || age < 0 || age > THREADS_MAX_AGE_MS || !Array.isArray(value.threadIds)) return null;
    return value.threadIds.filter((id) => typeof id === "string" && THREAD_ID.test(id));
  } catch {
    return null;
  }
}

/**
 * The T3 thread ids a Bot's delete sweeps: the stored state's home and earlier home threads, and
 * every thread of its project T3 listed right before the delete (side chats, fresh-chat routine
 * runs). The state's own `chatThreadIds` are never trusted for this: only T3's list counts.
 */
export const botThreadIds = (paths, botId) => transcriptOptions(paths, assertBotId(botId));

/**
 * A deleted Bot's conversation once more, a little later (DELETE …/folder schedules it): T3 closes
 * the threads' provider sessions after the delete and logs that to their files again, and a
 * session cut off mid-turn can still append to Claude's transcript or Codex's session log. T3's
 * logs of `threadIds` (the Bot's own, captured at the delete) always; Claude's and Codex's side
 * only while no folder lives at `<projects>/<botId>` again (a new Bot on the name owns that path
 * then). `knownSessions`: the sessions the delete's first sweep found the Bot's (by the folder
 * they recorded), so a transcript a closing session writes again without one still goes (QA-2
 * B2). Never throws.
 */
export function sweepDeletedBot(paths, botId, { threadIds, projectId, knownSessions = null }) {
  let folderBack = true;
  try {
    const root = projectsRoot(paths);
    folderBack = root !== null && lstatOrNull(path.join(root, assertBotId(botId))) !== null;
  } catch {
    folderBack = true;
  }
  return removeBotTranscripts(paths, botId, { threadIds, projectId, knownSessions, claude: !folderBack, codex: !folderBack });
}

/** What `transcripts` would remove (counts and bytes), or null when it can't be listed. */
function transcriptsInfo(paths, botId) {
  try {
    return summarizeTranscripts(planBotTranscripts(paths, botId, transcriptOptions(paths, botId)));
  } catch {
    return null;
  }
}

/**
 * GET /v1/bots/:botId/folder: what deleting it would remove, and whether it may be. `transcripts`:
 * `{ sessions, files, providerLogs, codexSessions, bytes, kept }` outside the folder (transcripts.mjs), null when unknown.
 */
export function folderInfo(paths, botId) {
  assertBotId(botId);
  const root = projectsRoot(paths);
  const folder = root === null ? null : lstatOrNull(path.join(root, botId));
  if (folder === null) {
    return { exists: false, bot: false, createdHere: false, entries: 0, bytes: 0, checkouts: [], unreadable: [], truncated: false, transcripts: transcriptsInfo(paths, botId) };
  }
  if (folder.isSymbolicLink() || !folder.isDirectory()) throw new GuardError(409, "not a Bot folder (not a plain directory)");
  return {
    exists: true,
    bot: isBotFolder(root, botId),
    createdHere: createdHere(paths, root, botId, folder),
    ...walk(path.join(root, botId)),
    transcripts: transcriptsInfo(paths, botId),
  };
}

/** The stored BotState (validated), or null when there is none; a broken one throws. */
export function storedBotState(paths, botId) {
  assertBotId(botId);
  return readStored(paths, botId, { strict: true })?.state ?? null;
}

/**
 * Which Bot a slug names NOW: a slug is reused when a deleted Bot is made again (same template,
 * same name), so what the launcher keeps per Bot (connector audit archives, the automatic-work
 * limits) carries this identity too: the stored state's T3 project and creation time, hashed (12
 * hex). Null without a stored state.
 */
export function botIdentityOf(state) {
  if (!state || typeof state !== "object") return null;
  return crypto.createHash("sha256").update(`${state.projectId ?? ""}\n${state.createdAt ?? ""}`).digest("hex").slice(0, 12);
}

export const botIdentity = (paths, botId) => botIdentityOf(storedBotState(paths, botId));

// ---- an imported Bot's connector cap -------------------------------------------------------

/**
 * An imported Bot (BotState trust `imported`, not promoted) gets at most what its spec asked for:
 * the apps in its `bot.json` `requiredConnectors`, each with those classes (and read). Read from
 * the Bot folder through the launcher (Bots may not edit bot.json), never from a request. A
 * missing or unreadable bot.json allows nothing. Null: no cap (an authored or promoted Bot).
 * Checked on every save and refresh (grants.mjs), and for what is installed on every ensure.
 */
export function importCeiling(paths, botId, state = storedBotState(paths, botId)) {
  if (state?.trust?.origin !== "imported" || state.trust.promotedAt !== undefined) return null;
  let spec = null;
  try {
    const { root } = botFolder(paths, botId);
    const raw = readManaged(root, [botId, "bot.json"], { maxBytes: 1024 * 1024 });
    spec = raw === null ? null : JSON.parse(raw.toString("utf8"));
  } catch {
    spec = null;
  }
  const byApp = new Map();
  for (const req of Array.isArray(spec?.requiredConnectors) ? spec.requiredConnectors : []) {
    if (req === null || typeof req !== "object" || typeof req.app !== "string" || !Array.isArray(req.classes)) continue;
    byApp.set(req.app, new Set(["read", ...req.classes.filter((cls) => typeof cls === "string")]));
  }
  return byApp;
}

/** Why `apps` ([{ slug, classes }]) go beyond the cap, or null when they don't (or there is none). */
export function ceilingViolation(ceiling, apps) {
  if (ceiling === null) return null;
  for (const app of apps) {
    const allowed = ceiling.get(app.slug);
    if (allowed === undefined) return `This imported Bot's spec did not ask for ${app.slug}: an imported Bot gets at most the apps its spec requests`;
    const extra = app.classes.filter((cls) => !allowed.has(cls));
    if (extra.length > 0) return `This imported Bot's spec asked for ${[...allowed].join(", ")} in ${app.slug}, not ${extra.join(", ")}`;
  }
  return null;
}

// ---- the Bot folder's .mcp.json (connectors) ----------------------------------------------

const MCP_JSON = ".mcp.json";
const MAX_MCP_JSON_BYTES = 1024 * 1024;
/**
 * Server keys the launcher owns in a Bot's `.mcp.json`: the connectors adapter (v1: interactive
 * only) and the Bot's browser (`computer`, computer/enable.mjs). Never part of an export or an
 * import (`.mcp.json` is a harness file, bot-kit domain/files.ts), and written only here.
 */
export const MANAGED_MCP_KEYS = ["connectors", "connectors-unattended", "computer"];
/** Which managed keys one writer owns: a connectors write never touches `computer`, and back. */
const MCP_KEY_GROUPS = { connectors: ["connectors", "connectors-unattended"], computer: ["computer"] };

/** `<projects>/<botId>` when it is a Bot folder (plain directory, regular bot.json); throws otherwise. */
/** A Bot's display name: its bot.json `name` (read through fsguard), else `fallback`, else the slug (handoffs, rooms, channels). */
export function botDisplayName(paths, botId, fallback = null) {
  try {
    const { root } = botFolder(paths, botId);
    const raw = readManaged(root, [botId, "bot.json"], { maxBytes: 1024 * 1024 });
    const name = raw === null ? null : JSON.parse(raw.toString("utf8"))?.name;
    if (typeof name === "string" && name.trim() !== "") return name.trim().slice(0, 80);
  } catch {
    // fall through
  }
  return fallback ?? botId;
}

export function botFolder(paths, botId) {
  assertBotId(botId);
  const root = projectsRoot(paths);
  if (root === null || !isBotFolder(root, botId)) throw new GuardError(404, `no Bot folder "${botId}" (a plain directory with a bot.json)`);
  return { root, folder: path.join(root, botId) };
}

/** The Bot folder's `.mcp.json`: `{ doc, raw }` (doc null when missing or not JSON). Never through a symlink. */
export function readBotMcpJson(paths, botId) {
  const { root } = botFolder(paths, botId);
  const raw = readManaged(root, [botId, MCP_JSON], { maxBytes: MAX_MCP_JSON_BYTES, allowDot: true });
  if (raw === null) return { doc: null, raw: null };
  try {
    const doc = JSON.parse(raw.toString("utf8"));
    return { doc: doc !== null && typeof doc === "object" && !Array.isArray(doc) ? doc : null, raw };
  } catch {
    return { doc: null, raw };
  }
}

/**
 * Writes the Bot folder's `.mcp.json` with `entry` as its `connectors` server (null removes it),
 * keeping every other server the file has. The Bot's agent may not edit this file (bots
 * settings), so the launcher writes it, by atomic rename, never through a symlink; a file left
 * with no servers is removed. Returns `{ path, removed, kept }` (kept: the other server keys).
 */
export function writeBotMcpConnectors(paths, botId, entry) {
  return writeBotMcpEntry(paths, botId, "connectors", entry);
}

/**
 * The same for one launcher-owned key (`connectors` or `computer`): `entry` as that server (null
 * removes it), the other managed key's entry and every other server kept. `kept`: the servers
 * that are not the launcher's.
 */
export function writeBotMcpEntry(paths, botId, key, entry) {
  const owned = MCP_KEY_GROUPS[key];
  if (owned === undefined) throw new GuardError(500, `internal: ${key} is not a managed .mcp.json key`);
  const { root, folder } = botFolder(paths, botId);
  const { doc, raw } = readBotMcpJson(paths, botId);
  if (raw !== null && doc === null) throw new GuardError(409, `the Bot's ${MCP_JSON} is not a JSON object; fix or remove it by hand first`);
  const servers = doc !== null && typeof doc.mcpServers === "object" && doc.mcpServers !== null && !Array.isArray(doc.mcpServers) ? { ...doc.mcpServers } : {};
  for (const name of owned) delete servers[name];
  const kept = Object.keys(servers).filter((name) => !MANAGED_MCP_KEYS.includes(name));
  const target = path.join(folder, MCP_JSON);
  if (entry === null) {
    if (raw === null) return { path: target, removed: false, kept };
    if (Object.keys(servers).length === 0 && Object.keys(doc ?? {}).every((name) => name === "mcpServers")) {
      removeManaged(root, [botId, MCP_JSON], { allowDot: true });
      return { path: target, removed: true, kept };
    }
  }
  const next = { ...(doc ?? {}), mcpServers: entry === null ? servers : { [key]: entry, ...servers } };
  // The temp file outside the folder, and read back after the rename (fsguard `tempDirs`, `verify`).
  writeManaged(root, [botId, MCP_JSON], `${JSON.stringify(next, null, 2)}\n`, { allowDot: true, tempDirs: botFolderTempDirs(paths), verify: true });
  return { path: target, removed: entry === null, kept };
}

/**
 * DELETE /v1/bots/:botId/folder: removes <projects>/<botId> recursively, only when it is a plain
 * directory (no symlink) that holds a regular bot.json, or that this API created for a Bot that
 * was never saved; and never when it contains a `.git` anywhere (a checkout someone put there).
 * Then, with no folder left at that path, the conversation filed under it outside the folder
 * (transcripts.mjs): Claude's transcripts of its sessions, Codex's logs of the sessions that ran in
 * it, and T3's logs of the threads its stored state names. `transcripts`: `{ sessions, removed,
 * providerLogs, codexSessions, bytes, kept }`; what it could not
 * remove is in `kept` and never fails the delete (a retry removes the rest).
 */
export function removeBotFolder(paths, botId, { knownSessions = null, computerHost = null } = {}) {
  assertBotId(botId);
  // The Bot's browser state (<state>/computer/<bot>: profile, shots, audit) goes with it.
  removeComputer(computerHost, botId);
  // `knownSessions` (a Set) collects the sessions found the Bot's, for the delete's later sweeps.
  const options = { ...transcriptOptions(paths, botId), knownSessions };
  const root = projectsRoot(paths);
  if (root === null) return { deleted: false, transcripts: removeLeftovers(paths, botId, options) };
  const folder = lstatOrNull(path.join(root, botId));
  if (folder === null) return { deleted: false, transcripts: removeLeftovers(paths, botId, options) };
  if (folder.isSymbolicLink()) throw new GuardError(403, "refusing to delete a symlinked Bot folder");
  if (!folder.isDirectory()) throw new GuardError(409, "not a Bot folder (not a directory)");
  const ours = createdHere(paths, root, botId, folder);
  if (!ours && lstatOrNull(path.join(root, botId, BOT_MARKER))?.isFile() !== true) throw new GuardError(409, "not a Bot folder (no bot.json)");
  const { checkouts, unreadable, truncated } = walk(path.join(root, botId));
  if (checkouts.length > 0) throw new GuardError(409, `refusing to delete a folder with a git checkout in it: ${checkouts.slice(0, 5).join(", ")}`);
  if (unreadable.length > 0) throw new GuardError(409, `refusing to delete a folder it can't fully read (no permission): ${unreadable.slice(0, 5).join(", ")}`);
  if (truncated) throw new GuardError(409, `refusing to delete a folder with more than ${MAX_WALK_ENTRIES} entries`);
  // From here the Bot is going: should this request be cut off, the listing finishes the rest.
  markBotDeleting(paths, botId);
  // removeManaged re-checks with realpath that the folder is exactly <projects>/<botId> before rm -r.
  folderIsFresh(path.join(root, botId));
  const deleted = removeManaged(root, [botId], { recursive: true });
  removeManaged(paths.botsStateDir, [botId, CREATION_FILE]);
  return { deleted, transcripts: removeLeftovers(paths, botId, options) };
}

/** `host.remove(botId)` when a computer host is given; never fails the delete (the host logs). */
function removeComputer(host, botId) {
  if (host === null || typeof host?.remove !== "function") return;
  try {
    Promise.resolve(host.remove(botId)).catch(() => {});
  } catch {
    // A host that throws keeps nothing from the folder delete.
  }
}

/**
 * With no folder at <projects>/<botId> any more: its conversation outside the folder and its temp
 * files (transcripts.mjs), and its shell's env file (botFolderSettings.mjs).
 */
function removeLeftovers(paths, botId, options) {
  removeBotShellEnv(paths, botId);
  return removeBotTranscripts(paths, botId, options);
}
