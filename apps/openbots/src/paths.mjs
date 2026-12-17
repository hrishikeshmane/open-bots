// Where the launcher keeps state, and the guards that keep it away from the
// user's own T3 installs.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { aliasedEnv } from "./env.mjs";
import { writeWhole } from "./pidFile.mjs";
import { StatusError } from "./statusWords.mjs";

export { cleanEnv } from "./env.mjs";

export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** The open-bots checkout this launcher runs from (dev only; may not exist in a packaged install). */
export const REPO_ROOT = path.resolve(APP_DIR, "..", "..");

/** Ports the user's live T3 servers use. Never bind or connect to them. */
export const RESERVED_PORTS = Object.freeze(new Set([3773, 3774]));

/**
 * Whether OpenBots' T3, and so every provider process it starts (claude-bots, codex-bots, any
 * wrapper around their CLIs), runs with the dedicated `$HOME` `<root>/home` instead of the user's
 * (FOUNDATION.md §11h). On by default; on macOS too, where Claude keeps its login in the login
 * keychain, which `security` finds through `$HOME/Library/Keychains` (ensureServerHome links that
 * one folder). `OPEN_BOTS_DEDICATED_HOME=0` turns it off.
 */
export function dedicatedHomeEnabled(env = process.env) {
  if (env.OPEN_BOTS_DEDICATED_HOME === "0") return false;
  return true;
}

/**
 * The longest `<CLAUDE_CODE_TMPDIR>/claude-<uid>` Claude Code keeps a sandboxed shell's temp in
 * (2.1.319: `HNr = 44`, for its sockets; 2.1.335 the same). Past it the shell's `$TMPDIR` falls back to
 * `/tmp/claude-<uid>`, which the macOS sandbox does not let it write: every Bash command then ends
 * "Exit code 1 … operation not permitted: /tmp/claude-<uid>/cwd-<id>" after it ran (measured).
 */
export const CLAUDE_UID_TMP_MAX_BYTES = 44;

const uidTmpBytes = (dir, uid) => Buffer.byteLength(path.join(canonicalPath(dir), `claude-${uid}`));

/**
 * Every Bot session's temp root: `<root>/bot-tmp`; on macOS, where that is too long for Claude
 * (CLAUDE_UID_TMP_MAX_BYTES; a home or user name past a dozen letters), a short owner-only folder
 * `/private/tmp/o<id>` instead, `<id>` 10 hex of a hash of the uid and the state root: one per user
 * and root, and no uid in the name, so `/private/tmp/o<id>/claude-<uid>` is 32 bytes plus the
 * uid's digits, 42 for the longest (a 32-bit uid has 10). ensureBotTmp checks it is this user's own.
 * `$OPEN_BOTS_SHORT_TMP_DIR` puts those in another (short) folder: the tests' own scratch.
 */
export function botTmpRoot(root, { platform = process.platform, uid = process.getuid?.() ?? 0, parent = shortTmpParent() } = {}) {
  const inRoot = path.join(root, "bot-tmp");
  if (platform !== "darwin" || uidTmpBytes(inRoot, uid) <= CLAUDE_UID_TMP_MAX_BYTES) return inRoot;
  return path.join(parent, `o${crypto.createHash("sha256").update(`${uid}\0${path.resolve(root)}`).digest("hex").slice(0, 10)}`);
}

const shortTmpParent = () => process.env.OPEN_BOTS_SHORT_TMP_DIR || "/private/tmp";
/** In a temp root outside its state root (botTmpRoot): the state root it belongs to. */
const TMP_OWNER_MARKER = ".openbots-root";

/**
 * Removes this user's short temp roots (botTmpRoot) whose state root is gone (a removed install, a
 * test's scratch root): only real folders of this user with the marker naming a root that no longer
 * exists. Returns what it removed.
 */
export function sweepShortBotTmps({ parent = shortTmpParent(), uid = process.getuid?.() } = {}) {
  const removed = [];
  let names = [];
  try {
    names = fs.readdirSync(parent);
  } catch {
    return removed;
  }
  for (const name of names) {
    // `o<uid>-<6 hex>` is the older name (too long for a uid of 8 digits or more): still swept.
    if (!/^o[0-9a-f]{10}$/.test(name) && !new RegExp(`^o${uid}-[0-9a-f]{6}$`).test(name)) continue;
    const dir = path.join(parent, name);
    const root = shortTmpOwner(dir, uid);
    if (root === null || fs.existsSync(root)) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    removed.push(dir);
  }
  return removed;
}

/** The state root a short temp root names in its marker, when it is a real folder of `uid`; else null (no marker, gone, or not ours). */
function shortTmpOwner(dir, uid = process.getuid?.()) {
  try {
    const st = fs.lstatSync(dir);
    if (!st.isDirectory() || st.uid !== uid) return null;
    const root = fs.readFileSync(path.join(dir, TMP_OWNER_MARKER), "utf8").trim();
    return path.isAbsolute(root) ? root : null;
  } catch {
    return null;
  }
}

/** This state root's short temp root outside it (botTmpRoot on macOS), when it is there and ours; else null. */
export function ownShortBotTmp(layout) {
  const dir = layout.botTmpDir;
  if (typeof dir !== "string" || path.dirname(dir) !== shortTmpParent()) return null;
  return shortTmpOwner(dir) === path.resolve(layout.root) ? dir : null;
}

/**
 * dev:  $OPEN_BOTS_DEV_DIR or ~/opne-bots-dev   (T3 home at <root>/t3home)
 * prod: $OPEN_BOTS_HOME or ~/.openbots          (T3 home at <root>/t3)
 * $OPEN_BOTS_SERVER_HOME (its older name $OPEN_BOTS_T3_HOME, env.mjs ENV_ALIASES) overrides the T3
 * home, the server's data, in both; the two set to different paths throw. `serverHome` is the
 * `$HOME` T3 runs with: `<root>/home` (`dedicatedHome`), or the user's own when that is off
 * (`dedicatedHomeEnabled`). `uid` (the process's by default) shapes the macOS temp root (botTmpRoot).
 * Reads nothing on disk (assertUsableRoot does); a relative root variable throws BAD_SETTING.
 */
export function resolveLayout({ dev, env = process.env, home = os.homedir(), platform = process.platform, uid = process.getuid?.() ?? 0 }) {
  const variable = dev ? "OPEN_BOTS_DEV_DIR" : "OPEN_BOTS_HOME";
  // An empty variable is unset (path.resolve("") would be the working directory).
  const chosen = env[variable] || null;
  // A relative one would be a different install in every folder it's run from, made by `status` too.
  if (chosen !== null && !path.isAbsolute(chosen)) {
    throw new StatusError("BAD_SETTING", `${variable} is ${JSON.stringify(chosen)}, a relative path: set it to a full path (one that starts with ${path.sep}).`);
  }
  const root = path.resolve(chosen ?? path.join(home, dev ? "opne-bots-dev" : ".openbots"));
  const dedicatedHome = dedicatedHomeEnabled(env);
  const serverData = aliasedEnv(env, "OPEN_BOTS_SERVER_HOME", { same: (a, b) => path.resolve(a) === path.resolve(b) });
  return {
    dev,
    root,
    dedicatedHome,
    /** The user it is laid out for (the Bots' temp root has `claude-<uid>` in it). */
    uid,
    /** The user's own home (the launcher's), whatever T3 runs with. */
    userHome: path.resolve(home),
    serverHome: dedicatedHome ? path.join(root, "home") : path.resolve(home),
    t3Home: path.resolve(serverData?.value ?? path.join(root, dev ? "t3home" : "t3")),
    runDir: path.join(root, "run"),
    logDir: path.join(root, "logs"),
    compatDir: path.join(root, "compat"),
    toolsDir: path.join(root, "tools"),
    runtimeDir: path.join(root, "runtime"),
    projectsDir: path.join(root, "projects"),
    /** Room seats' folders, `<room>/<bot>/` (rooms phase 1, handoffs-rooms.md R2): beside the projects dir. */
    roomsDir: path.join(root, "rooms"),
    /** Every Bot session's temp root (`TMPDIR`/`CLAUDE_CODE_TMPDIR`, never the user's `/tmp/claude-<uid>`), FOUNDATION §11j. */
    botTmpDir: botTmpRoot(root, { platform, uid }),
    /** The codex-bots instance's `TMPDIR` (Codex Bots' temp files, never `/tmp`), FOUNDATION §11j. */
    codexTmpDir: path.join(root, "codex-bots-tmp"),
  };
}

/**
 * Why `root` can't be this install's state folder, or null: it, or the nearest folder above it
 * that exists, is a file; or the launcher can't make its folders there (not the user's to write).
 * Reads only: nothing is created (the launcher makes `run/` itself, on every command).
 */
export function stateRootProblem(root) {
  const writable = (dir) => {
    try {
      fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  let current = path.resolve(root);
  for (;;) {
    const st = fs.statSync(current, { throwIfNoEntry: false });
    if (st !== undefined) {
      if (!st.isDirectory()) return current === path.resolve(root) ? "it is a file, not a folder" : `${current} is a file, not a folder`;
      if (current === path.resolve(root)) return fs.existsSync(path.join(current, "run")) || writable(current) ? null : "you can't write in it";
      return writable(current) ? null : `you can't make a folder in ${current}`;
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/**
 * Throws BAD_SETTING, in a sentence that says what to do, when the layout's root can't be its
 * state folder (stateRootProblem; it was a raw `EACCES … mkdir` said as a bug).
 */
export function assertUsableRoot(layout) {
  const problem = stateRootProblem(layout.root);
  if (problem !== null) throw new StatusError("BAD_SETTING", `can't use ${layout.root} as OpenBots' folder: ${problem}. Pick a folder you own with ${layout.dev ? "OPEN_BOTS_DEV_DIR" : "OPEN_BOTS_HOME"}.`);
}

/**
 * `p` as a person reads it: `~/…` inside `home` under either of its spellings, as given or with its
 * links followed (as `openbots status` writes it: a Mac's /var/… home is /private/var/…), else
 * as given. Only the home's own spellings: no other path is rewritten.
 */
export function homeShort(p, home = os.homedir()) {
  const base = path.resolve(home);
  if (typeof p !== "string" || base === path.parse(base).root) return p;
  let real = base;
  try {
    real = fs.realpathSync(base);
  } catch {
    // a home that isn't there has one spelling
  }
  const inside = [base, real].find((each) => each !== path.parse(each).root && (p === each || p.startsWith(`${each}${path.sep}`)));
  return inside === undefined ? p : `~${p.slice(inside.length)}`;
}

/**
 * The canonical form of a path that may not exist yet: realpath of its nearest
 * existing ancestor plus the remaining segments. `~/x` and `/local/home/u/x`
 * compare equal when `/home/u` is a symlink to `/local/home/u`, and `.`/`..`
 * segments in the non-existing tail cannot escape the check.
 */
export function canonicalPath(p) {
  const resolved = path.resolve(p);
  if (canonicalMemo !== null) {
    const known = canonicalMemo.get(resolved);
    if (known !== undefined) return known;
  }
  const answer = resolveCanonical(resolved);
  if (canonicalMemo !== null) canonicalMemo.set(resolved, answer);
  return answer;
}

function resolveCanonical(resolved) {
  let current = resolved;
  const tail = [];
  for (;;) {
    try {
      const real = fs.realpathSync(current);
      return tail.length === 0 ? real : path.join(real, ...tail.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return resolved;
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

/** canonicalPath's answers inside withCanonicalPaths (by resolved path), else null. */
let canonicalMemo = null;

/**
 * Runs `run` (synchronous: nothing else runs on the thread meanwhile) with canonicalPath answering
 * each path from its first lookup in this call, so one pass that resolves the same dirs once per
 * Bot folder per Bot folder (the Bots settings ensure) asks the filesystem once each. The answers
 * are dropped when `run` returns: a path resolves as it did at the start of that one pass, never
 * from an earlier one.
 */
export function withCanonicalPaths(run) {
  if (canonicalMemo !== null) return run();
  canonicalMemo = new Map();
  try {
    const result = run();
    if (result !== null && typeof result?.then === "function") throw new TypeError("withCanonicalPaths runs synchronous work only");
    return result;
  } finally {
    canonicalMemo = null;
  }
}

/**
 * A file name as a case-insensitive filesystem may compare it (macOS by default, a casefold Linux
 * volume): `agents.md` and `.CODEX` are `AGENTS.md` and `.codex` there. Compatibility-normalized
 * first, so a long s or a Kelvin sign folds too. For checks that refuse protected names: folding
 * more than one filesystem does only refuses more.
 */
export const foldName = (name) => String(name).normalize("NFKC").toLowerCase();

function isInside(child, parent) {
  return child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);
}

/** Directories that belong to the user's live T3 installs, for every spelling of $HOME. */
function defaultHomes() {
  const homes = [os.homedir(), process.env.HOME];
  try {
    homes.push(os.userInfo().homedir); // the passwd entry, even if $HOME was changed
  } catch {
    // no passwd entry (some containers)
  }
  return homes.filter(Boolean);
}

/**
 * A path list from the environment (`:`-separated, `;` on Windows): each entry absolute, or
 * relative to $HOME. Empty entries and `..` escapes are skipped.
 */
export function envPathList(name, env = process.env) {
  return String(env[name] ?? "")
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "" && (path.isAbsolute(entry) || !path.normalize(entry).split(path.sep).includes("..")) && !coversHomeOrRoot(path.sep, entry)); // "." or "/": the whole home or disk (review L4)
}

/** Whether `entry` (relative to `home`, or absolute) is the home itself or `/`: never a pointer target or a host dir (review L4). */
export function coversHomeOrRoot(home, entry) {
  const resolved = path.resolve(home, entry);
  return resolved === path.resolve(home) || resolved === path.parse(resolved).root;
}

/**
 * `NAME=value` pairs from a comma-separated environment variable (`$OPEN_BOTS_HOME_POINTERS`,
 * `$OPEN_BOTS_PROVIDER_ENV`), in order, the first of a name winning; malformed pairs are skipped.
 */
export function envPairs(name, env = process.env) {
  const pairs = new Map();
  for (const part of String(env?.[name] ?? "").split(",")) {
    const at = part.indexOf("=");
    if (at <= 0) continue;
    const key = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && value !== "" && !pairs.has(key)) pairs.set(key, value);
  }
  return [...pairs];
}

/**
 * Why `file` can't be a native binary the host names (`$OPEN_BOTS_CODEX_NATIVE`,
 * `$OPEN_BOTS_CLAUDE_NATIVE`), or null: it must be absolute, a regular file once links are
 * resolved, owned by the user or root, and writable by no one else (review L3).
 */
export function nativeBinaryProblem(file, { uid = process.getuid?.() } = {}) {
  if (typeof file !== "string" || !path.isAbsolute(file)) return "not an absolute path";
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return "not found";
  }
  if (!stat.isFile()) return "not a regular file";
  if (uid !== undefined && stat.uid !== uid && stat.uid !== 0) return "owned by another user";
  if ((stat.mode & 0o022) !== 0) return "writable by others";
  return null;
}

const SCRIPT_LIMIT = 64 * 1024;

/** A `#!` script's text (the first 64 KB), or null for anything else (a native binary). */
function scriptText(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buffer = Buffer.alloc(SCRIPT_LIMIT);
    const read = fs.readSync(fd, buffer, 0, SCRIPT_LIMIT, 0);
    if (read < 2 || buffer[0] !== 0x23 || buffer[1] !== 0x21) return null;
    return buffer.subarray(0, read).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Whether `file` (links resolved) is a `#!` script: a wrapper, never the native binary itself. */
export function isShebangScript(file) {
  try {
    return scriptText(fs.realpathSync(file)) !== null;
  } catch {
    return false;
  }
}

/** Shell words of one line, quotes kept out, `$( … )` kept whole. Stops at an unquoted `#`, `;`, `&` or `|`. */
function shellWords(line) {
  const words = [];
  let word = null;
  let quote = null;
  let depth = 0;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quote !== null) {
      if (c === quote && depth === 0) quote = null;
      else word += c;
      if (c === "(" && line[i - 1] === "$") depth += 1;
      else if (c === ")" && depth > 0) depth -= 1;
      continue;
    }
    if (depth > 0) {
      word += c;
      if (c === "(" && line[i - 1] === "$") depth += 1;
      else if (c === ")") depth -= 1;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if (c === "$" && line[i + 1] === "(") {
      word = `${word ?? ""}$(`;
      depth = 1;
      i += 1;
    } else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else if ((c === "#" && word === null) || c === ";" || c === "&" || c === "|") {
      break;
    } else {
      word = `${word ?? ""}${c}`;
    }
  }
  if (word !== null) words.push(word);
  return words;
}

/**
 * The program a wrapper script's last `exec` line runs, as an absolute path, or null. Only what
 * can be read without running anything: a literal path, `$HOME`, or the script's own folder
 * (`$(dirname "$0")`, `${0%/*}`); any other variable is not followed.
 */
function scriptExecTarget(file, text, home) {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => /^exec\s/.test(line));
  const words = lines.length === 0 ? [] : shellWords(lines.at(-1)).slice(1);
  while (words.length > 0 && words[0].startsWith("-")) words.splice(0, words[0] === "-a" ? 2 : 1);
  if (words.length === 0) return null;
  const dir = path.dirname(file);
  const target = words[0]
    .replace(/^\$\(dirname (?:-- )?"?\$0"?\)|^\$\{0%\/\*\}/, dir)
    .replace(/^\$\{HOME\}|^\$HOME(?=\/|$)/, home)
    .replace(/^~(?=\/)/, home);
  return path.isAbsolute(target) && !/[$`*?]/.test(target) ? target : null;
}

const versionParts = (name) => name.split(".").map(Number);
const newerFirst = (a, b) => {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
};

/** A trusted native binary (nativeBinaryProblem, and no `#!` script), resolved; else null. */
function trustedNative(file) {
  if (nativeBinaryProblem(file) !== null) return null;
  const real = fs.realpathSync(file);
  return scriptText(real) === null ? real : null;
}

/**
 * The native binary a wrapper `name` on PATH runs, found without running it, or null (`file` is
 * the native binary itself, or the wrapper can't be read). Two shapes, both generic:
 *   - a `#!` script whose last `exec` names it (followed through up to three scripts);
 *   - a tool manager's layout: `<prefix>/bin/<name>` (often a link to one dispatcher for every
 *     tool) in front of `<prefix>/tools/<name>/<version>/<name>`; the newest version is taken (an
 *     untrusted one gives null, never an older one), and
 *     the verify gate still checks it is the version the wrapper reports (codexVerify.mjs).
 * `$OPEN_BOTS_CODEX_NATIVE` / `$OPEN_BOTS_CLAUDE_NATIVE` override this where callers read them.
 */
export function wrappedNativeBinary(file, name, { home = os.homedir() } = {}) {
  let real;
  try {
    real = fs.realpathSync(file);
  } catch {
    return null;
  }
  let current = real;
  // `$0` is the path the script was run by (a link on PATH), not its resolved one.
  let invoked = file;
  for (let hops = 0; hops < 3; hops += 1) {
    const text = scriptText(current);
    if (text === null) break;
    const target = scriptExecTarget(invoked, text, home);
    if (target === null || !fs.existsSync(target)) return null;
    const next = fs.realpathSync(target);
    if (next === current) return null;
    const native = trustedNative(next);
    if (native !== null) return native === real ? null : native;
    current = next;
    invoked = target;
  }
  if (current !== real) return null;
  const binDir = path.dirname(file);
  if (path.basename(binDir) !== "bin") return null;
  const toolDir = path.join(path.dirname(binDir), "tools", name);
  let versions;
  try {
    versions = fs.readdirSync(toolDir).filter((entry) => /^\d+(?:\.\d+)+$/.test(entry)).sort(newerFirst);
  } catch {
    return null;
  }
  const toolReal = fs.realpathSync(toolDir);
  // `bin/<name>` linked straight into the layout is that version's binary itself.
  if (real.startsWith(`${toolReal}${path.sep}`)) return null;
  // The newest version only: when it isn't a trusted binary, nothing (never quietly an older one).
  if (versions.length === 0) return null;
  const native = trustedNative(path.join(toolDir, versions[0], name));
  return native === null || native === real ? null : native;
}

const VERSION_NAME = /^\d+(?:\.\d+)+$/;

/** Whether `dir` is owned by the user or root and writable by no one else. */
function trustedDir(dir, uid = process.getuid?.()) {
  try {
    const stat = fs.statSync(dir);
    return stat.isDirectory() && (uid === undefined || stat.uid === uid || stat.uid === 0) && (stat.mode & 0o022) === 0;
  } catch {
    return false;
  }
}

/** The version a binary's path names: a version-named file (an installer's `<version>`) or its version dir, else null. */
export function nativeVersionLabel(file) {
  if (typeof file !== "string") return null;
  const base = path.basename(file);
  if (VERSION_NAME.test(base)) return base;
  const dir = path.basename(path.dirname(file));
  return VERSION_NAME.test(dir) ? dir : null;
}

/**
 * Where a version manager keeps every version of `file`'s tool, or null: `<tools>/<version>/<name>`
 * gives `<tools>`, an installer's version-named `<versions>/<version>` gives `<versions>`.
 */
export function nativeVersionsDir(file) {
  if (typeof file !== "string" || !path.isAbsolute(file)) return null;
  if (VERSION_NAME.test(path.basename(file))) return path.dirname(file);
  return VERSION_NAME.test(path.basename(path.dirname(file))) ? path.dirname(path.dirname(file)) : null;
}

/**
 * `file` as a native binary of the provider's own (`ownName(basename)`, of the link and of what it
 * points at), resolved: a trusted regular file (nativeBinaryProblem), executable, no `#!` script,
 * in a dir (and that dir's parent) writable by no one else; else null.
 */
function usableNative(file, ownName) {
  if (typeof file !== "string" || !ownName(path.basename(file))) return null;
  if (!trustedDir(path.dirname(file)) || !trustedDir(path.dirname(path.dirname(file)))) return null;
  try {
    fs.accessSync(file, fs.constants.X_OK);
  } catch {
    return null;
  }
  const real = trustedNative(file);
  // A link is judged by what it points at too: named as the provider's own, in a dir no one else can write.
  return real !== null && ownName(path.basename(real)) && trustedDir(path.dirname(real)) ? real : null;
}

/**
 * The native binary to use when the host names one (`$OPEN_BOTS_CODEX_NATIVE`,
 * `$OPEN_BOTS_CLAUDE_NATIVE`): a hint, never the only truth, since a version manager deletes the
 * old version's dir on every update. In order:
 *   1. `hint`, while it is a trusted executable (nativeBinaryProblem);
 *   2. the same name in the newest sibling version (`<tools>/<version>/<name>`, or an
 *      installer's `<versions>/<version>`), versions compared numerically;
 *   3. `fallbacks`, in order (what a wrapper on PATH is seen to run, the provider's installer).
 * 2 and 3 take only a file `ownName` accepts, executable, no `#!` script, in a dir no one else
 * can write. Returns `{ path, source, hint, hintProblem, version, hintVersion }`: `path` null
 * when nothing was found, `source` "hint" | "sibling" | "fallback" | null.
 */
export function resolveNativeBinary(hint, { ownName, fallbacks = [] } = {}) {
  const named = typeof hint === "string" ? hint.trim() : "";
  let hintProblem = named === "" ? "not set" : nativeBinaryProblem(named);
  if (hintProblem === null) {
    try {
      fs.accessSync(named, fs.constants.X_OK);
    } catch {
      hintProblem = "not executable";
    }
  }
  const result = (file, source) => ({ path: file, source, hint: named || null, hintProblem, version: nativeVersionLabel(file), hintVersion: nativeVersionLabel(named) });
  if (hintProblem === null) return result(fs.realpathSync(named), "hint");
  const versionsDir = named === "" ? null : nativeVersionsDir(named);
  if (versionsDir !== null && trustedDir(versionsDir)) {
    const byName = VERSION_NAME.test(path.basename(named));
    let entries = [];
    try {
      entries = fs.readdirSync(versionsDir).filter((entry) => VERSION_NAME.test(entry)).sort(newerFirst);
    } catch {}
    for (const entry of entries) {
      const found = usableNative(byName ? path.join(versionsDir, entry) : path.join(versionsDir, entry, path.basename(named)), ownName);
      if (found !== null) return result(found, "sibling");
    }
  }
  for (const candidate of fallbacks) {
    const found = usableNative(typeof candidate === "function" ? candidate() : candidate, ownName);
    if (found !== null) return result(found, "fallback");
  }
  return result(null, null);
}

/**
 * What to say about a resolved hint (resolveNativeBinary), or null when the hint itself is used
 * (or unset): "Codex: using 0.166.0 (the configured 0.165.0 is gone)", or, with nothing found,
 * the setting to fix.
 */
export function nativeResolveNote(label, setting, resolved) {
  if (resolved === null || resolved.hint === null || resolved.source === "hint") return null;
  const configured = resolved.hintVersion ?? resolved.hint;
  const why = resolved.hintProblem === "not found" ? "is gone" : `can't be used: ${resolved.hintProblem}`;
  if (resolved.path !== null) return `${label}: using ${resolved.version ?? resolved.path} (the configured ${configured} ${why})`;
  return `${label}: ${setting} names ${resolved.hint}, which ${resolved.hintProblem === "not found" ? "is gone" : `is ${resolved.hintProblem}`}, and no other ${label} binary was found: point ${setting} at the one installed now`;
}

/**
 * The user's live T3 installs, relative to $HOME (or absolute): `~/.t3`, plus every entry of
 * `$OPEN_BOTS_LIVE_T3_DIRS` (another T3 build's state dir, e.g. `.local/state/t3code-nightly`).
 */
export function liveT3Entries(env = process.env) {
  return [".t3", ...envPathList("OPEN_BOTS_LIVE_T3_DIRS", env)];
}

export function liveInstallDirs({ homes = defaultHomes(), env = process.env } = {}) {
  const dirs = new Set();
  for (const home of homes) {
    for (const base of [home, canonicalPath(home)]) {
      for (const live of liveT3Entries(env)) {
        const dir = path.resolve(base, live);
        dirs.add(dir);
        dirs.add(canonicalPath(dir));
      }
    }
  }
  return [...dirs];
}

function nearestExistingDir(p) {
  let current = path.resolve(p);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return current;
    current = parent;
  }
  return current;
}

export class IsolationError extends Error {
  constructor(message) {
    super(message);
    this.name = "IsolationError";
  }
}

/**
 * Refuses ports and directories that belong to the user's live T3 installs,
 * and T3 homes inside a git checkout. Call before touching the filesystem or
 * the network.
 */
export function assertIsolated(layout, ports, options = {}) {
  for (const port of ports) {
    if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new IsolationError(`invalid port ${port}`);
    if (RESERVED_PORTS.has(port)) throw new IsolationError(`port ${port} is reserved for another app's server on this machine`);
  }
  const forbidden = liveInstallDirs(options);
  const candidates = [layout.root, layout.t3Home, layout.runDir, layout.logDir, layout.runtimeDir, layout.compatDir, layout.dedicatedHome ? layout.serverHome : null];
  for (const dir of candidates.filter(Boolean)) {
    const spellings = [path.resolve(dir), canonicalPath(dir)];
    for (const live of forbidden) {
      if (spellings.some((spelling) => isInside(spelling, live) || isInside(live, spelling))) {
        throw new IsolationError(`${dir} overlaps another app's live server directory ${live}; refusing`);
      }
    }
  }
  // T3 checkpoints projects that live inside git repos, and hides Scratch when
  // its home is inside one. Keep the isolated home outside every checkout.
  if (options.skipGitCheck !== true) {
    const top = gitCheckoutAbove(nearestExistingDir(layout.t3Home));
    if (top !== null) {
      throw new IsolationError(`${layout.t3Home} is inside the git checkout ${top}; use a directory outside any repo`);
    }
  }
}

/**
 * The git checkout `dir` is in (the nearest dir at or above it, real path, holding a `.git`
 * repository dir or a `gitdir:` file, as git looks), or null. Read from the files, never by
 * running git: on a Mac without Apple's command line tools `git` is a stand-in that offers to
 * install them, and every `openbots` command asks this.
 */
export function gitCheckoutAbove(dir) {
  let current = canonicalPath(dir);
  for (;;) {
    const dotGit = path.join(current, ".git");
    try {
      const stat = fs.statSync(dotGit);
      if (stat.isDirectory() ? fs.existsSync(path.join(dotGit, "HEAD")) : stat.isFile() && /^gitdir: /.test(fs.readFileSync(dotGit, "utf8").slice(0, 8))) return current;
    } catch {
      // No .git here: look further up.
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function ensureDirs(layout) {
  for (const dir of [layout.root, layout.runDir, layout.logDir, layout.t3Home]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  ensureStateMarker(layout.root);
  ensureServerHome(layout);
  ensureBotTmp(layout);
}

/** The file that marks a dir as an OpenBots state dir (`uninstall --purge` deletes only a marked one). */
export const STATE_MARKER = ".openbots-state";

/** Writes the marker into state root `root` (once): `{ createdBy: "openbots", root }`, the canonical path. */
export function ensureStateMarker(root) {
  const file = path.join(root, STATE_MARKER);
  if (fs.existsSync(file)) return;
  try {
    fs.writeFileSync(file, `${JSON.stringify({ createdBy: "openbots", root: canonicalPath(root) })}\n`, { mode: 0o600, flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

/** `root` carries the marker, written for this very path (a copied or planted one elsewhere doesn't count). */
export function hasStateMarker(root) {
  try {
    const stat = fs.lstatSync(path.join(root, STATE_MARKER));
    if (!stat.isFile()) return false;
    return JSON.parse(fs.readFileSync(path.join(root, STATE_MARKER), "utf8"))?.root === canonicalPath(root);
  } catch {
    return false;
  }
}

/**
 * Creates the Bots' temp roots (0700, owner only): claude-bots' (Claude makes `claude-<uid>` in it)
 * and codex-bots'. Returns claude-bots' one.
 */
export function ensureBotTmp(layout) {
  const dir = layout.botTmpDir ?? path.join(layout.root, "bot-tmp");
  for (const each of [dir, layout.codexTmpDir ?? path.join(layout.root, "codex-bots-tmp")]) {
    fs.mkdirSync(each, { recursive: true, mode: 0o700 });
    // Outside the state root (botTmpRoot, in the shared /private/tmp) another user could have made it first.
    const st = fs.lstatSync(each);
    const uid = process.getuid?.();
    if (!st.isDirectory() || (uid !== undefined && st.uid !== uid)) throw new Error(`${each} is not a folder of yours; remove it, then start OpenBots again`);
    fs.chmodSync(each, 0o700);
  }
  if (path.dirname(dir) === shortTmpParent()) {
    // Whole: another install's sweep reads it, and a cut path that names no folder would remove this one's.
    writeWhole(path.join(dir, TMP_OWNER_MARKER), `${path.resolve(layout.root)}\n`);
    sweepShortBotTmps();
  }
  return dir;
}

/** Owner-only modes for the state tree: dirs 0700, files 0600 (fresh-install QA FI-15). */
const PRIVATE_DIR = 0o700;
const PRIVATE_FILE = 0o600;

/**
 * Makes the state tree owner-only, for an install made before this (fresh-install QA FI-15: the
 * root, `projects/` with the Bot folders and memory, T3's chat database and traces were 0755/0644,
 * private only while `$HOME` is 0700). The root and the launcher's own dirs become 0700 (which
 * alone shuts every other user out of everything below); T3's data files, the logs and the run
 * files 0600, each Bot folder 0700. Never follows a symlink; never touches a mode that is already
 * tighter, or the 0555 sandbox tools. Returns the paths it changed. New files get 0600 anyway: the
 * launcher and the supervisor run with umask 077.
 */
export function hardenStateTree(layout) {
  const changed = [];
  const tighten = (target, mode) => {
    let stat;
    try {
      stat = fs.lstatSync(target);
    } catch {
      return;
    }
    if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) return;
    const current = stat.mode & 0o777;
    const next = current & mode;
    if (next === current) return;
    try {
      fs.chmodSync(target, next);
      changed.push(target);
    } catch {
      // not ours (a file another user left): leave it
    }
  };
  const children = (dir) => {
    try {
      return fs.readdirSync(dir).map((name) => path.join(dir, name));
    } catch {
      return [];
    }
  };
  const filesBelow = (dir, depth = 4) =>
    depth === 0
      ? []
      : children(dir).flatMap((entry) => {
          try {
            const stat = fs.lstatSync(entry);
            if (stat.isSymbolicLink()) return [];
            return stat.isDirectory() ? [entry, ...filesBelow(entry, depth - 1)] : [entry];
          } catch {
            return [];
          }
        });
  const userdata = path.join(layout.t3Home, "userdata");
  for (const dir of [layout.root, layout.runDir, layout.logDir, layout.t3Home, userdata, path.join(userdata, "logs"), layout.projectsDir, layout.runtimeDir]) tighten(dir, PRIVATE_DIR);
  // T3's own files: the chat database and its WAL, settings, ids, caches; its logs and traces below.
  for (const entry of children(userdata)) {
    try {
      if (fs.lstatSync(entry).isFile()) tighten(entry, PRIVATE_FILE);
    } catch {
      // gone
    }
  }
  for (const entry of filesBelow(path.join(userdata, "logs"))) tighten(entry, fs.lstatSync(entry).isDirectory() ? PRIVATE_DIR : PRIVATE_FILE);
  for (const dir of [layout.logDir, layout.runDir]) {
    for (const entry of children(dir)) {
      try {
        if (fs.lstatSync(entry).isFile()) tighten(entry, PRIVATE_FILE);
      } catch {
        // gone
      }
    }
  }
  // Each Bot folder (its files stay as they are: nobody else can reach them through 0700 dirs).
  for (const entry of children(layout.projectsDir)) {
    try {
      if (fs.lstatSync(entry).isDirectory()) tighten(entry, PRIVATE_DIR);
    } catch {
      // gone
    }
  }
  return changed;
}

/**
 * Creates the dedicated `$HOME` (0700, owner only), when there is one. Returns it, or null. On
 * macOS it also links `<home>/Library/Keychains` to the user's: Claude reads and refreshes its
 * login with `security`, which finds the login keychain only through `$HOME/Library/Keychains`
 * (moved without it: "A default keychain could not be found", and every Bot reads as logged out).
 * The only link in the dedicated home (§11h); Bot shells can't follow it (the sandbox denies the
 * user's home, which it resolves to). Remade when it points elsewhere; anything else there is left.
 */
export function ensureServerHome(layout, { platform = process.platform } = {}) {
  if (!layout.dedicatedHome) return null;
  fs.mkdirSync(layout.serverHome, { recursive: true, mode: 0o700 });
  fs.chmodSync(layout.serverHome, 0o700);
  if (platform === "darwin") linkKeychains(layout);
  return layout.serverHome;
}

function linkKeychains(layout) {
  const target = path.join(layout.userHome, "Library", "Keychains");
  const link = path.join(layout.serverHome, "Library", "Keychains");
  if (!fs.existsSync(target)) return;
  try {
    const st = fs.lstatSync(link);
    if (!st.isSymbolicLink() || fs.readlinkSync(link) === target) return;
    fs.unlinkSync(link);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  fs.mkdirSync(path.dirname(link), { recursive: true, mode: 0o700 });
  fs.symlinkSync(target, link);
}

/**
 * Why `openbots reset` must not delete `layout.t3Home`, or null (security review of fresh-install
 * QA FI-06). It deletes only a T3 home strictly inside this install's state root, never a symbolic
 * link, and never one that is or contains the user's home (every spelling), the state root, the
 * Bot folders, the run dir or T3's own $HOME: an OPEN_BOTS_SERVER_HOME (or OPEN_BOTS_T3_HOME)
 * pointed elsewhere is the user's to delete by hand. Compared canonically, so a symlink on the
 * way can't move it.
 */
export function resetRefusal(layout, { homes = defaultHomes() } = {}) {
  let link = false;
  try {
    link = fs.lstatSync(layout.t3Home).isSymbolicLink();
  } catch {
    // absent: nothing to follow
  }
  if (link) return `${layout.t3Home} is a symbolic link; reset deletes only a real server data directory inside ${layout.root}`;
  const target = canonicalPath(layout.t3Home);
  const root = canonicalPath(layout.root);
  if (target === root || !isInside(target, root)) {
    return `${layout.t3Home} is not inside this install's state root ${layout.root} (OPEN_BOTS_SERVER_HOME?); reset deletes only the server data there. Delete it by hand if you mean to.`;
  }
  const kept = [...homes, layout.userHome, layout.root, layout.projectsDir, layout.runDir, layout.serverHome];
  for (const dir of kept) {
    for (const spelling of new Set([path.resolve(dir), canonicalPath(dir)])) {
      if (isInside(spelling, target)) return `${layout.t3Home} is or contains ${dir}; reset deletes only the server data`;
    }
  }
  return null;
}
