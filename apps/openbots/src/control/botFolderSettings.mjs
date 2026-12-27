// One Bot must not read another Bot's Claude transcripts (FOUNDATION.md §11f). Every Bot shares the
// bots config dir, where Claude keeps each session under `projects/<cwd as dashes>/`: the
// transcript, subagent transcripts, the session's large tool outputs (`<session>/tool-results/`)
// and Claude's per-project memory. A user-level Read deny on `projects/**` would also stop a
// session reading its OWN tool outputs back (measured on 2.1.296), so every project dir but the
// Bot's own (other Bots', leftovers of deleted Bots, T3's title generations) is denied per Bot
// instead: in each Bot folder's root `.claude/settings.json` (project settings,
// which Claude merges into the session's denies; the folder's root `.claude/` is write-denied to
// the Bot, and a deny cannot be lifted from another source). Every ensure rewrites them as Bots
// come and go. The user-level layers (transcript globs, the shared per-session dirs, the sandbox
// denyRead of the whole config dir) are botsSettings.mjs managedRules.
//
// The same file gives each Bot its own shell (FOUNDATION.md §11j, real-Claude QA RC2-06/RC2-08).
// Every Bot session keeps its temp files (task outputs, a sandboxed shell's `$TMPDIR`) in Claude's
// `<bots' temp root>/claude-<uid>/<cwd key>/` (the instance's TMPDIR/CLAUDE_CODE_TMPDIR, never the
// user's `/tmp/claude-<uid>`), and Claude lets a sandboxed shell write that whole `claude-<uid>/`
// for every session, so the other Bots' key dirs there are sandbox-denyRead (a tmpfs over each,
// which binds inside a write path: measured) and Read/Edit/Write-denied per Bot, like the project
// dirs. `CLAUDE_ENV_FILE` (Claude prepends the file to every Bash command; a project `env` reaches
// it, measured) points at `<control>/bot-shell/<slug>.env`, which sets `$HOME` and `$TMPDIR` to the
// Bot's own `<key>/home` and `<key>/tmp` there: a writable home with nothing in it but what the
// Bot puts there (`~/.gitconfig`, `~/.cache`, `~/.npm`), instead of the dedicated home the sandbox
// hides.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { ASIDE_WHY, setAside, setAsideIn } from "./botFolderRepair.mjs";
import { assertSegment, isPlaceholder, removeManaged, writeManaged } from "./fsguard.mjs";
import { LOCKDOWN_TOOLS } from "./lockdownTools.mjs";
import { roomSeatFolders, seatDenyPlan, seatManagedBases, seatManagedEntry, seatManagedRule, seatOf, seatShellName } from "./roomSeats.mjs";
import { botClaudeTempDirs, claudeProjectKey } from "./transcripts.mjs";

export { botClaudeTempDirs };

const SETTINGS = "settings.json";
/**
 * The computer's `preview_confirm`, denied in the folder of a Bot whose Computer was turned off: a
 * session that started while it was on keeps its server running, and a confirm there would wait on
 * a card for a computer that is off. Only the confirm: a deny of the whole server drops its tools
 * from the running session ("No such tool available"), while its read and act tools stay allowed
 * (enable.mjs claudeComputerRules `off`) and answer "The computer is off for this Bot."
 */
export const COMPUTER_OFF_DENY = "mcp__computer__preview_confirm";
/** The deny phase 1 wrote (every computer tool): still ours, so the next ensure replaces it. */
const LEGACY_COMPUTER_OFF_DENY = "mcp__computer";
/**
 * The most a Bot folder's settings file holds: Claude ignores a larger one whole, and with it every
 * one of the folder's denies (2,097,153 bytes ignored, measured on 2.1.345; botsSettingsState.mjs
 * CLAUDE_SETTINGS_MAX_BYTES, the same number). A file that would be larger gets the folder's
 * lock-down instead (folderLockdown), and one found larger (Claude ignores it, so nothing in it
 * holds) is set aside as `settings.json.too-large` and written again (botFolderRepair.mjs).
 */
const MAX_SETTINGS_BYTES = 2 * 1024 * 1024;
const LOCKDOWN_RULES = new Set(LOCKDOWN_TOOLS);
/** Under the control dir: `<slug>.env` per Bot (read- and write-denied to Bots with the control dir). */
export const BOT_SHELL_DIR = "bot-shell";

/** The name of a Bot shell's xcrun lookup cache in its own temp dir (macOS, botShellEnv). */
export const XCRUN_DB = "xcrun_db";
const unique = (values) => [...new Set(values)];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const spellings = (p) => unique([path.resolve(p), canonicalPath(p)]);
const plainName = (key) => typeof key === "string" && key !== "" && !key.includes("/") && key !== "." && key !== "..";
/**
 * A dir path.join leaves as it is: joined with a plain name, it is `${dir}/${name}`. Not every own dir
 * is: the temp root's resolved spelling is "/" when its claude-<uid> is a link to the root.
 */
const isNormalDir = (dir) => path.isAbsolute(dir) && dir !== "/" && !dir.endsWith("/") && path.normalize(dir) === dir;

/** The spellings of `<claude-bots>/projects` a managed rule may start with. */
function projectsBases(paths) {
  return spellings(paths.claudeBotsDir).map((dir) => path.join(dir, "projects"));
}

/**
 * Bot folder `folder`'s own shell: `{ slug, key, dir, home, tmp, envFile }` (`dir`:
 * `<claude temp>/<key>`, Claude's temp dir for sessions in the folder), or null without a temp
 * root, a control dir or a plain folder name.
 */
export function botShellPaths(paths, folder) {
  const [temp] = botClaudeTempDirs(paths);
  const slug = shellName(paths, folder);
  if (!temp || typeof paths.controlDir !== "string") return null;
  try {
    assertSegment(slug);
  } catch {
    return null;
  }
  const key = claudeProjectKey(canonicalPath(folder));
  const dir = path.join(temp, key);
  return { slug, key, dir, home: path.join(dir, "home"), tmp: path.join(dir, "tmp"), envFile: path.join(paths.controlDir, BOT_SHELL_DIR, `${slug}.env`) };
}

/** A folder's shell name: a Bot folder's slug, or a room seat's `room-<room>--<bot>` (never a Bot's slug). */
function shellName(paths, folder) {
  const seat = seatOf(paths, folder);
  return seat === null ? path.basename(folder) : seatShellName(seat.room, seat.bot);
}

/** A value for a POSIX shell, single-quoted. */
const shellQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

/**
 * The env file of a Bot's shell: its own `$HOME` and `$TMPDIR`, and the XDG base dirs unset so
 * `~/.config`, `~/.cache` and friends follow `$HOME` even when the server's environment sets them.
 */
export function botShellEnv(shell, { platform = process.platform } = {}) {
  return [
    "# OpenBots: this Bot's shell (FOUNDATION.md §11j). The launcher rewrites this file.",
    `export HOME=${shellQuote(shell.home)}`,
    `export TMPDIR=${shellQuote(shell.tmp)}`,
    "unset XDG_CONFIG_HOME XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME",
    // macOS: Apple's git and python3 stand-ins keep their lookup cache in the per-user temp dir,
    // which the sandbox can't write ("couldn't create cache file" twice before every command's
    // output). `xcrun_db` (Apple's libxcrun reads it; not in `man xcrun`: if Apple drops it the
    // warning comes back, nothing else) puts it in this Bot's own temp dir, which only its shell
    // writes; Claude's own git, outside the sandbox, never sources this file.
    ...(platform === "darwin" ? [`export xcrun_db=${shellQuote(path.join(shell.tmp, XCRUN_DB))}`] : []),
    "",
  ].join("\n");
}

/**
 * Claude's project dir names for a Bot folder (transcripts.mjs `claudeProjectKey`, long paths
 * hashed as Claude does): its resolved path and as typed, each NFC-normalized too.
 */
export function transcriptDirNames(folder) {
  const typed = path.resolve(folder);
  const real = canonicalPath(folder);
  return unique([real, typed, real.normalize("NFC"), typed.normalize("NFC")].map(claudeProjectKey));
}

/** At most this many project dirs are denied to a Bot by name (blockReads and the sandbox's deny of the whole bots dir cover the rest). */
export const MAX_DENIED_PROJECT_DIRS = 1000;
/**
 * At most this many entries of the Bots' Claude temp dir are denied to a Bot by name: each is a
 * bwrap mount (or two) inside a write path, and past 9000 bwrap arguments every command fails
 * (verify:bots-offline (q) runs a command with this many; still 9000 on 2.1.345, measured).
 */
export const MAX_DENIED_TEMP_DIRS = 500;

/** A directory's entries now (names only, sorted), or [] when it is missing or not a plain directory. */
function entriesOf(dir) {
  const stat = lstatOrNull(dir);
  if (stat === null || !stat.isDirectory() || stat.isSymbolicLink()) return [];
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

/**
 * The entries of `<claude-bots>/projects/` now (names only, sorted; links and files included: a
 * deny by name is harmless), or [] when there is none or it is not a plain directory.
 */
export function existingProjectDirs(paths) {
  return entriesOf(path.join(paths.claudeBotsDir, "projects"));
}

/**
 * The directories in the Bots' Claude temp dir now (every Bot's key dir, Claude's own
 * `bash-edit-diff/`), sorted. Not its files (Claude's `cwd-<id>` file of each sandboxed command
 * lives there, and a deny of one would take a slot and break that command) and never a link: a
 * deny through a link lands on what it points at, so a link one Bot plants to another Bot's own dir
 * would hide that Bot's home and temp from itself (reading through it reaches a dir denied anyway).
 */
export function existingTempEntries(paths) {
  const [temp] = botClaudeTempDirs(paths);
  if (!temp) return [];
  return entriesOf(temp).filter((name) => {
    const stat = lstatOrNull(path.join(temp, name));
    return stat !== null && stat.isDirectory() && !stat.isSymbolicLink();
  });
}

/**
 * What one ensure reads once instead of once per Bot folder per Bot folder (it was quadratic: 6.8 s
 * at 100 Bots): the projects dir's and the temp root's spellings, and each Bot folder's resolved
 * path and project dir names (and which of those dirs path.join leaves as they are). Made at the start of one ensure and dropped at its end, so a path
 * resolves as it does at that moment, as every folder's plan then reads it; never kept between ensures.
 */
export function folderFacts(paths, botFolders) {
  const real = new Map();
  const keys = new Map();
  const seats = new Set();
  for (const folder of botFolders) {
    if (real.has(folder)) continue;
    real.set(folder, canonicalPath(folder));
    keys.set(folder, transcriptDirNames(folder));
    if (seatOf(paths, folder) !== null) seats.add(folder);
  }
  const bases = projectsBases(paths);
  const temps = botClaudeTempDirs(paths);
  const normal = new Set([...bases, ...temps].filter(isNormalDir));
  return {
    bases,
    temps,
    // The prefixes managedRule and managedDenyRead test every rule of every folder's file against
    // (built once here, not as new strings for each rule).
    basePrefixes: bases.map((base) => `Read(/${base}/`),
    tempPrefixes: temps.flatMap((temp) => ["Read", "Edit", "Write"].map((tool) => `${tool}(/${temp}/`)),
    tempDirPrefixes: temps.map((temp) => `${temp}/`),
    real: (folder) => real.get(folder) ?? canonicalPath(folder),
    keys: (folder) => keys.get(folder) ?? transcriptDirNames(folder),
    isSeat: (folder) => (real.has(folder) ? seats.has(folder) : seatOf(paths, folder) !== null),
    // The resolved projects dir and rooms root, for otherFolderDenies.
    roots: [paths.projectsDir, paths.roomsDir].filter((dir) => typeof dir === "string").map(canonicalPath),
    // `path.join(dir, name)`, without normalizing the dir again for each of the many keys a plan
    // joins: for a plain name under one of these dirs the two are the same string.
    join: (dir, name) => (plainName(name) && normal.has(dir) ? `${dir}/${name}` : path.join(dir, name)),
  };
}

/** Every key that is not `folder`'s own: the other Bot folders' (made yet or not) and every existing entry. */
function otherKeys(folder, botFolders, existing, facts) {
  const own = facts.real(folder);
  const ownKeys = new Set(facts.keys(folder));
  const others = botFolders.filter((other) => facts.real(other) !== own).flatMap(facts.keys);
  return unique([...others, ...existing]).filter((key) => !ownKeys.has(key) && plainName(key));
}

/**
 * The Read denies Bot folder `folder` gets: every project dir that is not its own, in every
 * spelling of the config dir: each OTHER Bot folder's (whether Claude made it yet or not) and
 * every entry already under `projects/` (a deleted Bot's, T3's title generations, verify runs),
 * so nobody's tool outputs or memory there are readable by name. `{ rules, truncated }`; the
 * other Bots' come first when the cap cuts.
 */
export function botFolderDenyPlan(paths, folder, botFolders, existing = existingProjectDirs(paths), facts = folderFacts(paths, botFolders)) {
  const keys = otherKeys(folder, botFolders, existing, facts);
  const kept = keys.slice(0, MAX_DENIED_PROJECT_DIRS);
  return {
    rules: unique(facts.bases.flatMap((base) => kept.map((key) => `Read(/${facts.join(base, key)}/**)`))),
    truncated: keys.length - kept.length,
  };
}

/**
 * What a room seat is denied of its OWN Claude project dir (security review L7): its earlier wakes'
 * sessions and their subagents (each wake is a fresh chat; measured on 2.1.296, verify:rooms-offline
 * (t): the Read tool read an earlier wake's session with no card). The sessions' tool outputs
 * (`<session>/tool-results/`) stay readable: a session reads its own back.
 */
export function seatOwnSessionRules(paths, folder) {
  return unique(projectsBases(paths).flatMap((base) => transcriptDirNames(folder).flatMap((key) => [`Read(/${path.join(base, key)}/*.jsonl)`, `Read(/${path.join(base, key)}/*/subagents/**)`])));
}

/**
 * The entries of the Bots' Claude temp dir Bot folder `folder` is denied: every one that exists
 * now but its own, the other Bot folders' key dirs first (in their order), then the rest (a
 * deleted Bot's, Claude's `bash-edit-diff/`). Only existing ones: a deny of a missing path mounts
 * nothing, and a new Bot's dir is made (by the ensure, before any settings are written) and so
 * denied to the others in the same ensure. Usually one key per Bot (the resolved spelling its shell
 * dir is made under; the typed one too only when Claude made that dir as well), so the cap counts
 * Bots, not spellings.
 */
function otherTempKeys(folder, botFolders, existing, facts) {
  const present = new Set(existing.filter(plainName));
  const own = facts.real(folder);
  const ownKeys = new Set(facts.keys(folder));
  const siblings = botFolders.filter((other) => facts.real(other) !== own).flatMap(facts.keys).filter((key) => present.has(key));
  return unique([...siblings, ...[...present].sort()]).filter((key) => !ownKeys.has(key));
}

/**
 * What Bot folder `folder` is denied of the Bots' Claude temp dir (otherTempKeys: the other Bots'
 * task outputs and shells, a deleted Bot's, Claude's shared `bash-edit-diff/`). `{ dirs,
 * sandboxDirs, rules, truncated }`: `rules` the Read/Edit/Write denies of `dirs` (both spellings of
 * the temp root: Claude's tools match the path as written); `sandboxDirs` the project sandbox
 * denyRead and denyWrite, resolved only (the sandbox mounts at the resolved path, and each entry is
 * a bwrap mount inside a write path: at most MAX_DENIED_TEMP_DIRS, verify:bots-offline (q));
 * `truncated`: how many existing entries stay readable to this Bot.
 */
export function botFolderTempPlan(paths, folder, botFolders, existing = existingTempEntries(paths), facts = folderFacts(paths, botFolders)) {
  const temps = facts.temps;
  if (temps.length === 0) return { dirs: [], sandboxDirs: [], rules: [], truncated: 0 };
  const keys = otherTempKeys(folder, botFolders, existing, facts);
  const kept = keys.slice(0, MAX_DENIED_TEMP_DIRS);
  const dirs = unique(temps.flatMap((temp) => kept.map((key) => facts.join(temp, key))));
  // Each key dir only, never a file under it by name as well (a Bot shell's xcrun cache, botShellEnv):
  // no allow names a path at or under another Bot's key dir, so the dir's deny holds for all of it
  // (verify:bots-offline (xc-other) and its control), and on macOS a second entry per key doubles
  // the Seatbelt profile past the exec argument limit at MAX_DENIED_TEMP_DIRS (1.3 MB, E2BIG,
  // verify:bots-offline (q), measured).
  const sandboxDirs = kept.map((key) => facts.join(temps[0], key));
  return { dirs, sandboxDirs, rules: dirs.flatMap((dir) => [`Read(/${dir}/**)`, `Edit(/${dir}/**)`, `Write(/${dir}/**)`]), truncated: keys.length - kept.length };
}

/**
 * macOS only: every other Bot's folder and every group chat's, by its own resolved path, which a
 * home Bot's sandbox is denied to read. The bots settings re-allow the projects dir and the rooms
 * root by name there (botsRules.mjs managedRules: Seatbelt lets the hidden home win over a Bot's
 * own folder), so without these a Bot's shell read and listed every other Bot's folder and every
 * seat (measured on macOS 15 and 26 with Claude Code 2.1.352; writes were refused already, nothing
 * there is in its write list). Each names the most specific path, below the allow: a deny of the
 * roots themselves loses to it. Every entry there now, not only Bots' (a deleted Bot's leftovers, a
 * folder someone made), and the Bot folders of this ensure, made yet or not. None on Linux, where
 * the hidden home holds and each would be a bwrap mount. A room seat has its own (seatDenyPlan).
 */
export function otherFolderDenies(paths, folder, botFolders, facts = folderFacts(paths, botFolders), entries = botAndRoomEntries(facts)) {
  if (!onMac(paths) || facts.isSeat(folder)) return [];
  const own = facts.real(folder);
  const homes = botFolders.filter((other) => !facts.isSeat(other)).map(facts.real);
  return unique([...homes, ...entries]).filter((dir) => dir !== own);
}

/**
 * What otherFolderDenies may add to a home Bot's Seatbelt profile. Claude Code hands the whole
 * profile to sandbox-exec as one argument, and macOS takes about 1 MB of arguments and environment
 * (past it every command fails with E2BIG: nothing runs, no sandbox is dropped). Measured with 300
 * Bots and 200 seats: 612 KB before these denies, 682 KB with them. Past this the folder gets its
 * lock-down, never a shorter list. The rest of the profile grows with every Bot's path too, so long
 * paths can meet macOS's own limit first.
 */
export const MAX_OTHER_FOLDER_PROFILE_BYTES = 256 * 1024;

/** The bytes `dirs` add to the profile: each is named three times (denied, denied again below the allow, not to be moved), each on a line of its own (`  (subpath "…")`). */
export const otherFolderProfileBytes = (dirs) => dirs.reduce((total, dir) => total + 3 * (Buffer.byteLength(JSON.stringify(dir)) + 14), 0);

const onMac = (paths) => (paths.platform ?? process.platform) === "darwin";

/** Every entry of the projects dir and of the rooms root now, by its resolved root (one read per ensure). */
function botAndRoomEntries(facts) {
  return facts.roots.flatMap((root) => entriesOf(root).map((name) => path.join(root, name)));
}

/** The Read denies Bot folder `folder` gets (botFolderDenyPlan's rules). */
export function botFolderReadDenies(paths, folder, botFolders, existing) {
  return botFolderDenyPlan(paths, folder, botFolders, existing).rules;
}

/** A rule this module wrote (any spelling of `<claude-bots>/projects/<dir>/**`, or of a dir in the Bots' temp), so a rewrite replaces exactly those. */
function managedRule(facts, rule) {
  if (typeof rule !== "string") return false;
  if (facts.basePrefixes.some((prefix) => rule.startsWith(prefix))) return true;
  if (!rule.endsWith("/**)")) return false;
  return facts.tempPrefixes.some((prefix) => rule.startsWith(prefix));
}

/** A sandbox denyRead or denyWrite entry this module wrote (a dir in the Bots' temp). */
function managedDenyRead(facts, entry) {
  return typeof entry === "string" && facts.tempDirPrefixes.some((prefix) => entry.startsWith(prefix));
}

/**
 * A home Bot's denyRead entry otherFolderDenies writes: a direct child of the projects dir or the
 * rooms root, never the Bot's own folder. A deny of anything deeper (the person's own, of a folder
 * inside a Bot's) is theirs and stays.
 */
function managedOtherFolder(facts, folder, entry) {
  return typeof entry === "string" && facts.roots.includes(path.dirname(entry)) && entry !== facts.real(folder);
}

function lstatOrNull(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

/** What names one state of a file: any change of it, or another file in its place, has another one. */
export const fileVersionOf = (stat) => `${stat.ino}:${stat.ctimeNs}:${stat.size}`;

/**
 * The file as JSON: `{ value, text, version }` (null: missing), or `{ problem }`; with `aside` when nobody
 * can use it as it is (a link, not a file, too big, not an object, not readable), so it is moved away and
 * written again. Anything else (no file handle left, a failing disk) says nothing of the file: it stays.
 */
function readSettings(file) {
  const unusable = (aside) => ({ problem: ASIDE_WHY[aside], aside });
  const stat = lstatOrNull(file);
  if (stat === null) return { value: null };
  if (stat.isSymbolicLink()) return unusable("link");
  if (!stat.isFile()) return unusable("not-a-file");
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const open = fs.fstatSync(fd, { bigint: true });
    if (open.size > MAX_SETTINGS_BYTES) return unusable("too-large");
    const text = fs.readFileSync(fd, "utf8");
    const value = JSON.parse(text);
    return isRecord(value) ? { value, text, version: fileVersionOf(open) } : unusable("broken");
  } catch (error) {
    if (error instanceof SyntaxError) return unusable("broken");
    return error?.code === "EACCES" ? unusable("unreadable") : { problem: error.message };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * What Claude 2.1.296 itself keeps at the top of the Bots' Claude temp dir for every session alike:
 * `bash-edit-diff/` (snapshots of files a Bash command edits; Claude makes it 0700 and uses it
 * from outside the sandbox, after checking it is a plain dir of this uid with no group or other
 * bits). Made by the ensure, so it is always there to deny: made later by Claude, it stayed
 * readable to the other Bots' shells until the next ensure.
 */
export const CLAUDE_SHARED_TEMP_DIRS = Object.freeze(["bash-edit-diff"]);

/** Makes CLAUDE_SHARED_TEMP_DIRS (0700, never through a link) in the Bots' Claude temp dir, when that dir is there. */
function ensureSharedTempDirs(paths, problems) {
  const [temp] = botClaudeTempDirs(paths);
  if (!temp) return;
  const stat = lstatOrNull(temp);
  if (stat === null || stat.isSymbolicLink() || !stat.isDirectory()) return;
  for (const name of CLAUDE_SHARED_TEMP_DIRS) {
    try {
      plainDir(path.join(temp, name));
    } catch (error) {
      problems.push(`Claude's shared ${name}/ in the Bots' temp dir not made (${error.message}): another Bot's shell may read it once Claude makes it, until the next ensure`);
    }
  }
}

/** Makes `dir` (0700) when missing; refuses a link or a non-directory there. */
function plainDir(dir) {
  const stat = lstatOrNull(dir);
  if (stat === null) {
    fs.mkdirSync(dir, { mode: 0o700 });
    const made = fs.lstatSync(dir);
    if (made.isSymbolicLink() || !made.isDirectory()) throw new Error(`${dir} changed while it was made`);
    return;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`${dir} is not a plain directory`);
}

/**
 * Makes the Bot's shell: the temp root (0700), `claude-<uid>/`, its key dir, `home/` and `tmp/`
 * (each 0700, never through a link), and its env file (0600, by atomic rename, only when it
 * changes). Throws when it cannot.
 */
export function ensureBotShell(paths, shell) {
  const root = path.dirname(path.dirname(shell.dir));
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const rootStat = fs.lstatSync(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error(`${root} is not a plain directory`);
  for (const dir of [path.dirname(shell.dir), shell.dir, shell.home, shell.tmp]) plainDir(dir);
  const text = botShellEnv(shell, { platform: paths.platform ?? process.platform });
  let current = null;
  try {
    const stat = fs.lstatSync(shell.envFile);
    current = stat.isFile() && !stat.isSymbolicLink() ? fs.readFileSync(shell.envFile, "utf8") : null;
  } catch {
    current = null;
  }
  if (current !== text) writeManaged(paths.controlDir, [BOT_SHELL_DIR, `${shell.slug}.env`], text, { mode: 0o600 });
}

/**
 * A Bot folder's `.git`: an empty directory the launcher makes when nothing is there. A Bot folder
 * is never a git checkout, and Claude runs `git` outside the sandbox at every session start, so a
 * shell must not create a `.git` there (botsPolicy.mjs BOT_ROOT_ONLY: a sandbox write deny). On a
 * path that does not exist that deny binds /dev/null, and git 2.56 refuses a `.git` that is no
 * regular file or directory: every git command run from the folder, even `git config --global` or
 * `git clone`, exited 128 "fatal: not a regular file" (git 2.47 ignored it). An empty directory is
 * no repository to either (measured with Claude 2.1.345's sandbox on git 2.47.3 and 2.56.1: `git
 * status` "not a git repository", `git config --global` exits 0), and the deny binds it read-only,
 * so `git init`, a HEAD or an objects dir there are refused (verify:bots-offline (k), (w)). Claude
 * then also binds its own denies inside it (`.git/hooks`, `.git/config`, `info/`, `worktrees/`, ...)
 * and leaves some of their empty mount points behind (seven empty folders, some with empty folders
 * inside, and an empty file, measured on 2.1.345): each ensure takes those out again
 * (`holdsOnlyEmpty`). An empty 0444 file
 * Codex's bwrap left at `.git` (fsguard.mjs isPlaceholder) is replaced. Anything else there (a
 * checkout someone made, a file with something in it) is left alone: the deny binds it read-only.
 * Returns a problem, or null.
 */
export function ensureGitStandIn(folder) {
  const dir = path.join(folder, ".git");
  try {
    const stat = lstatOrNull(dir);
    if (stat !== null && stat.isDirectory() && !stat.isSymbolicLink()) {
      if (holdsOnlyEmpty(dir)) for (const name of fs.readdirSync(dir)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      return null;
    }
    if (stat !== null && !isPlaceholder(dir)) return null;
    if (stat !== null) fs.rmSync(dir, { force: true });
    fs.mkdirSync(dir, { mode: 0o755 });
    return null;
  } catch (error) {
    if (error?.code === "EEXIST") return null;
    return `${dir} not made (${error.message}): git commands in this Bot's folder may fail on a current git`;
  }
}

/**
 * Whether `dir` holds nothing but empty files and folders of empty files and folders (what the
 * sandbox's mount points leave in a Bot folder's `.git` stand-in: `info/.claude-sandbox-noreplace/`,
 * `lfs/tmp/...` on 2.1.345), never through a link, at most 256 entries. A checkout always holds a
 * file with something in it (HEAD).
 */
export function holdsOnlyEmpty(dir) {
  let seen = 0;
  const walk = (at, depth) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      if ((seen += 1) > 256 || depth > 8) return false;
      const child = path.join(at, entry.name);
      if (entry.isFile()) {
        if (fs.lstatSync(child).size !== 0) return false;
      } else if (!entry.isDirectory() || !walk(child, depth + 1)) return false;
    }
    return true;
  };
  try {
    return walk(dir, 0);
  } catch {
    return false;
  }
}

/** Removes the env files of Bot folders that are gone (`<slug>.env` for no folder in `botFolders`). */
function removeStaleEnvFiles(paths, botFolders, problems) {
  const dir = path.join(paths.controlDir, BOT_SHELL_DIR);
  const live = new Set(botFolders.map((folder) => `${shellName(paths, folder)}.env`));
  for (const name of entriesOf(dir)) {
    if (!name.endsWith(".env") || live.has(name)) continue;
    try {
      removeManaged(paths.controlDir, [BOT_SHELL_DIR, name]);
    } catch (error) {
      problems.push(`${path.join(dir, name)} (a deleted Bot's shell environment) not removed: ${error.message}`);
    }
  }
}

/** Removes Bot `slug`'s env file (a deleted Bot's). Never throws: false when it could not. */
export function removeBotShellEnv(paths, slug) {
  try {
    assertSegment(slug);
    return removeManaged(paths.controlDir, [BOT_SHELL_DIR, `${slug}.env`]);
  } catch {
    return false;
  }
}

/** What in a folder's file is the launcher's: `ownRule` (a deny) and `ownEntry` (a sandbox list's); `locked`: the file is the folder's lock-down. */
function ownIn(paths, facts, folder, { seatBases, locked }) {
  const isSeat = facts.isSeat(folder);
  return {
    ownRule: (rule) => rule === COMPUTER_OFF_DENY || rule === LEGACY_COMPUTER_OFF_DENY || managedRule(facts, rule) || (isSeat && seatManagedRule(paths, rule, seatBases)) || (locked && LOCKDOWN_RULES.has(rule)),
    ownEntry: (entry) => managedDenyRead(facts, entry) || (isSeat ? seatManagedEntry(paths, entry, seatBases) : onMac(paths) && managedOtherFolder(facts, folder, entry)),
  };
}

/** A digest of all that is the launcher's in `value` (a folder's file, parsed), so that a file someone else wrote can be held to it without the list. */
function oursIn(value, { ownRule, ownEntry }) {
  // In no order: a program that sorts the lists takes nothing away.
  const list = (at, own) => (Array.isArray(at) ? unique(at.filter(own)).sort() : []);
  const filesystem = value?.sandbox?.filesystem;
  const ours = [value?.disableAllHooks !== undefined, list(value?.permissions?.deny, ownRule), list(filesystem?.denyRead, ownEntry), list(filesystem?.denyWrite, ownEntry), value?.env?.CLAUDE_ENV_FILE ?? null];
  return crypto.createHash("sha256").update(JSON.stringify(ours)).digest("hex").slice(0, 32);
}

/**
 * For a look between two ensures (botFolderWatch.mjs): `(folder, record) => boolean`, whether the file that
 * is there now still holds every rule the last ensure put in it (`record`, one of writeBotFolderSettings
 * `files`). Reads the one file; anything that can't be used as it is holds nothing.
 */
export function folderRulesCheck(paths) {
  const facts = folderFacts(paths, []);
  const seatBases = seatManagedBases(paths);
  return (folder, record) => {
    const read = readSettings(path.join(folder, ".claude", SETTINGS));
    if (read.problem || read.value === null) return false;
    return oursIn(read.value, ownIn(paths, facts, folder, { seatBases, locked: record.locked === true })) === record.ours;
  };
}

/**
 * Writes every Bot folder's root `.claude/settings.json`: its managed Read denies (every project
 * dir but its own), the denies of the other Bots' temp dirs (sandbox denyRead and Read/Edit/Write),
 * and `env.CLAUDE_ENV_FILE` for its own shell (made here: ensureBotShell), keeping whatever else
 * the file holds. Never follows a link, writes by atomic rename. A file nobody can use as it is, or a
 * `.claude` that is not a plain directory, is moved aside and written new (botFolderRepair.mjs).
 * `{ written, problems, tempNotDenied }`: `tempNotDenied`, the
 * most entries of the Bots' temp dir any one Bot is not denied (over MAX_DENIED_TEMP_DIRS).
 * `computerOff`: the folders (by Bot id, the folder's name) whose Computer was turned off; they
 * also deny every computer tool (COMPUTER_OFF_DENY), removed again when it is turned on.
 * `wasLocked`: the folders the last ensure wrote as their lock-down (`lockedFolders`), whose
 * LOCKDOWN_TOOLS denies this ensure replaces. `lockedFolders`: the folders written so this time.
 * `files`: folder -> `{ version, ours, env }`, the version of its file that holds what this ensure wants
 * there ("" when it wants none), the digest of ours in it and the version of its shell's env file, for the
 * look in between (botFolderWatch.mjs); a folder whose file isn't right is left out. `relinked`: the
 * folders where a link was moved away: a chat open there doesn't see the new file (measured).
 */
export function writeBotFolderSettings(paths, botFolders, { computerOff = new Set(), wasLocked = new Set() } = {}) {
  const problems = [];
  const files = {};
  const relinked = [];
  let written = 0;
  if (!paths.claudeBotsDir) return { written, problems, tempNotDenied: 0 };
  // Every Bot's shell first, so a new Bot's temp dir exists (and is denied to the others) in this ensure.
  const shells = new Map();
  for (const folder of botFolders) {
    let shell = botShellPaths(paths, folder);
    if (shell !== null) {
      try {
        ensureBotShell(paths, shell);
      } catch (error) {
        problems.push(`${folder}: its shell has no home of its own (${error.message})`);
        shell = null;
      }
    }
    shells.set(folder, shell);
  }
  if (botFolders.length > 0) ensureSharedTempDirs(paths, problems);
  const projectDirs = existingProjectDirs(paths);
  const tempEntries = existingTempEntries(paths);
  let truncated = 0;
  let tempTruncated = 0;
  const seats = roomSeatFolders(paths);
  // Read once for this ensure (folderFacts), then by every folder's plan below.
  const facts = folderFacts(paths, botFolders);
  const seatBases = seatManagedBases(paths);
  const mac = onMac(paths);
  const everyFolder = mac ? botAndRoomEntries(facts) : [];
  /** Room seats whose deny plans were cut by a cap (Fable rooms r1 change 5): the room host won't wake them. */
  const seatsTruncated = [];
  /** Folders whose settings would be larger than Claude reads: written as the folder's lock-down. */
  const lockedFolders = [];
  for (const folder of botFolders) {
    // Its `.git` stand-in before anything a session could run (ensureGitStandIn).
    const gitProblem = ensureGitStandIn(folder);
    if (gitProblem !== null) problems.push(gitProblem);
    const plan = botFolderDenyPlan(paths, folder, botFolders, projectDirs, facts);
    const temp = botFolderTempPlan(paths, folder, botFolders, tempEntries, facts);
    truncated = Math.max(truncated, plan.truncated);
    tempTruncated = Math.max(tempTruncated, temp.truncated);
    // A room seat: also the projects dir, the other rooms and its siblings, and its ROOM.md (roomSeats.mjs, R3).
    const isSeat = facts.isSeat(folder);
    // A home Bot on macOS: every other Bot's folder and group chat (otherFolderDenies; nothing on Linux).
    const seat = isSeat ? seatDenyPlan(paths, folder, seats) : { rules: [], sandboxRead: otherFolderDenies(paths, folder, botFolders, facts, everyFolder), sandboxWrite: [], truncated: 0 };
    if (isSeat && (plan.truncated > 0 || temp.truncated > 0 || seat.truncated > 0)) seatsTruncated.push(folder);
    const denies = [...plan.rules, ...temp.rules, ...seat.rules, ...(isSeat ? seatOwnSessionRules(paths, folder) : []), ...(computerOff.has(path.basename(folder)) ? [COMPUTER_OFF_DENY] : [])];
    // The last ensure's lock-down of this folder (wasLocked) is ours too: replaced, never kept as the person's own.
    const { ownRule, ownEntry } = ownIn(paths, facts, folder, { seatBases, locked: wasLocked.has(folder) });
    const dir = path.join(folder, ".claude");
    const file = path.join(dir, SETTINGS);
    const unprotected = "other Bots' transcripts and temp dirs not denied to this Bot by name (still blocked by blockReadsOutsideWorkingDirectories), and its shell has no home of its own";
    let dirStat = lstatOrNull(dir);
    if (dirStat !== null && !dirStat.isDirectory()) {
      const why = dirStat.isSymbolicLink() ? "link" : "not-a-folder";
      try {
        setAside(dir, why);
        relinked.push(folder);
        dirStat = null;
      } catch (error) {
        problems.push(`${dir} is ${ASIDE_WHY[why]} and was not moved aside (${error.message}): ${unprotected}`);
        continue;
      }
    }
    let existing = dirStat === null ? { value: null } : readSettings(file);
    if (existing.aside) {
      // Nobody can read it, so none of it holds: kept beside it for the person, and written again.
      try {
        setAside(file, existing.aside);
        if (existing.aside === "link") relinked.push(folder);
        existing = { value: null };
      } catch (error) {
        problems.push(`${file} is ${existing.problem} and was not moved aside (${error.message}): ${unprotected}`);
        continue;
      }
    }
    for (const { aside, why } of setAsideIn(folder)) problems.push(`${path.basename(folder)}'s safety settings were ${ASIDE_WHY[why]}, so OpenBots wrote them again. What was there is kept as ${aside}`);
    if (existing.problem) {
      problems.push(`${file}: ${existing.problem}; ${unprotected}`);
      continue;
    }
    // Its own shell: without one, no env file is named (a Bot shell then has the hidden home, no worse).
    const shell = shells.get(folder) ?? null;
    // The dir itself, always: on Linux the sandbox's write deny on it binds only to a path that exists (t3Guard/api.mjs folderHooksProblem).
    if (dirStat === null) {
      try {
        fs.mkdirSync(dir, { mode: 0o755 });
      } catch (error) {
        if (error?.code !== "EEXIST") {
          problems.push(`${dir} not made (${error.message}): the tool guard stays off`);
          continue;
        }
      }
    }
    if (existing.value === null && denies.length === 0 && temp.sandboxDirs.length === 0 && seat.sandboxRead.length === 0 && shell === null) {
      files[folder] = { version: "" };
      continue;
    }
    // Copies of the levels changed below (the file's own value is left as read, for the unchanged check).
    const next = existing.value === null ? {} : { ...existing.value };
    // A project's disableAllHooks turns the bots settings' T3 guard hook off (measured on 2.1.319): never here.
    delete next.disableAllHooks;
    const permissions = isRecord(next.permissions) ? { ...next.permissions } : {};
    const kept = (Array.isArray(permissions.deny) ? permissions.deny : []).filter((rule) => !ownRule(rule));
    permissions.deny = [...kept, ...denies];
    next.permissions = permissions;
    const sandbox = isRecord(next.sandbox) ? { ...next.sandbox } : {};
    const filesystem = isRecord(sandbox.filesystem) ? { ...sandbox.filesystem } : {};
    // Read and write: a tmpfs over each, and no write into another Bot's shell home or task outputs.
    for (const key of ["denyRead", "denyWrite"]) {
      const keptEntries = (Array.isArray(filesystem[key]) ? filesystem[key] : []).filter((entry) => !ownEntry(entry));
      const extra = key === "denyRead" ? seat.sandboxRead : seat.sandboxWrite;
      if (temp.sandboxDirs.length > 0 || extra.length > 0 || keptEntries.length > 0 || filesystem[key] !== undefined) filesystem[key] = [...keptEntries, ...temp.sandboxDirs, ...extra];
    }
    if (Object.keys(filesystem).length > 0) sandbox.filesystem = filesystem;
    if (Object.keys(sandbox).length > 0) next.sandbox = sandbox;
    const env = isRecord(next.env) ? { ...next.env } : {};
    if (shell !== null) env.CLAUDE_ENV_FILE = shell.envFile;
    else delete env.CLAUDE_ENV_FILE;
    if (Object.keys(env).length > 0) next.env = env;
    else delete next.env;
    let text = `${JSON.stringify(next, null, 2)}\n`;
    // Never a file Claude would ignore (it would drop every deny above): the folder's lock-down instead.
    // The same when its denies of the others' folders would outgrow a Mac's sandbox profile.
    if (Buffer.byteLength(text) > MAX_SETTINGS_BYTES || (!isSeat && otherFolderProfileBytes(seat.sandboxRead) > MAX_OTHER_FOLDER_PROFILE_BYTES)) {
      text = `${JSON.stringify(folderLockdown(shell), null, 2)}\n`;
      lockedFolders.push(folder);
      // A seat so: not woken either (the room host reads seatsTruncated), never left with a stale file.
      if (isSeat && !seatsTruncated.includes(folder)) seatsTruncated.push(folder);
    }
    const right = (version) => {
      const locked = lockedFolders.at(-1) === folder;
      const env = shell === null ? null : fs.lstatSync(shell.envFile, { bigint: true, throwIfNoEntry: false });
      files[folder] = { version, ours: oursIn(locked ? folderLockdown(shell) : next, ownIn(paths, facts, folder, { seatBases, locked })), ...(env ? { env: fileVersionOf(env), envFile: shell.envFile } : {}), ...(locked ? { locked } : {}) };
    };
    // Unchanged: the text read is the text to write (as written by the last ensure), or the value read writes it.
    if (existing.value !== null && (existing.text === text || `${JSON.stringify(existing.value, null, 2)}\n` === text)) {
      right(existing.version);
      continue;
    }
    try {
      const tempFile = path.join(dir, `.${SETTINGS}.openbots-${process.pid}-${Date.now()}`);
      fs.writeFileSync(tempFile, text, { flag: "wx", mode: 0o644 });
      fs.renameSync(tempFile, file);
      right(fileVersionOf(fs.lstatSync(file, { bigint: true })));
      written += 1;
    } catch (error) {
      problems.push(`${file} not written (${error.message}); other Bots' transcripts and temp dirs not denied to this Bot by name (still blocked by blockReadsOutsideWorkingDirectories)`);
    }
  }
  if (typeof paths.controlDir === "string") removeStaleEnvFiles(paths, botFolders, problems);
  if (truncated > 0) problems.push(`${truncated} Claude project dirs over the cap of ${MAX_DENIED_PROJECT_DIRS} not denied to Bots by name (blockReadsOutsideWorkingDirectories and the sandbox's deny of the whole bots dir still cover them)`);
  if (tempTruncated > 0) problems.push(tempIsolationProblem(tempTruncated));
  if (seatsTruncated.length > 0) problems.push(`Group chats would go past the sandbox's limit: ${seatsTruncated.length === 1 ? "a Bot in a group chat" : `${seatsTruncated.length} Bots in group chats`} can't be kept apart from your other Bots, so ${seatsTruncated.length === 1 ? "it won't answer there" : "they won't answer there"}. Delete Bots or group chats you no longer use.`);
  if (lockedFolders.length > 0) problems.push(`${lockedFolders.length === 1 ? "A Bot is" : `${lockedFolders.length} Bots are`} stopped from using tools: ${lockedFolders.length === 1 ? "its" : "their"} own safety settings would be larger than Claude reads (${lockedFolders.map((folder) => path.basename(folder)).join(", ")}). Delete Bots or group chats you no longer use.`);
  return { written, problems, tempNotDenied: tempTruncated, seatsTruncated, lockedFolders, files, relinked };
}

/**
 * A Bot folder's settings when its own would be larger than Claude reads: every tool denied (the
 * bots settings' sandbox and denies still hold; a project deny cannot be lifted by another source),
 * and its own shell env file when it has one. Nothing else: a constant plus one path (at most
 * PATH_MAX, 4,096 bytes), so it cannot pass the limit (under 8 KiB with the longest path:
 * test/botsSettingsBound.test.mjs), whatever the host.
 */
export function folderLockdown(shell) {
  return { permissions: { deny: [...LOCKDOWN_TOOLS] }, ...(shell ? { env: { CLAUDE_ENV_FILE: shell.envFile } } : {}) };
}

/** The ensure's sentence when some Bots' temp dirs stay readable to other Bots (readiness shows it as a warning of its own). */
export function tempIsolationProblem(notDenied) {
  return `Some Bots' temp dirs aren't isolated: with more than ${MAX_DENIED_TEMP_DIRS} Bots' temp dirs (and leftovers) a Bot is denied only ${MAX_DENIED_TEMP_DIRS}, so up to ${notDenied} of them (task outputs, shell homes) stay readable and writable to its shell. Delete Bots you no longer use to bring the count under ${MAX_DENIED_TEMP_DIRS}.`;
}
