// Can Claude Code's Bash sandbox run for Bots? On Linux it needs bubblewrap (`bwrap`) and
// `socat`, which Claude looks up on its own PATH (Bun.which). On macOS it wraps every command in
// Seatbelt, `/usr/bin/sandbox-exec -p <profile>` (part of the OS, root-owned, nothing to install),
// and checks nothing first: where Seatbelt can't apply a profile (the launcher itself runs inside
// another sandbox), every command fails. So the launcher tries it (seatbeltTrial). Without a working
// sandbox Claude only warns and runs commands unsandboxed, unless `sandbox.failIfUnavailable` is
// set (the bots default), in which case the session refuses to start.
//
// Hosts without root (FOUNDATION.md §5a) get the launcher's own copies in <state>/tools/bin,
// checked against <state>/tools/sandbox-tools.json (sha256) every time. Claude 2.1.296 has
// `sandbox.bwrapPath`/`sandbox.socatPath`, but reads them only from admin-managed settings, so
// the launcher sets the PATH of the claude-bots provider instance only (its T3 instance
// `environment`; T3 SETS the variable, no `$PATH` expansion).
//
// That PATH is built, never copied: Claude runs some programs OUTSIDE the sandbox (`git status`
// and friends at every session start, the sandbox's own bwrap), so a program planted in any
// directory on it would run with the user's full rights (security review, 2026-10-14). It holds
// only tools/bin, the root-owned system dirs, node's own bin dir and the dir the server's
// `claude` comes from; each non-system entry must be owned by the user and writable by nobody
// else, and the bots settings write-deny it (botsSettings: `pathWriteDenied`). npm's
// `node_modules/.bin` chain and the user's other tool dirs (~/.local/bin, ~/.bun/bin, mise and
// cargo shims, …) are left out.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { hideHomes } from "../homeRoots.mjs";
import { canonicalPath, CLAUDE_UID_TMP_MAX_BYTES, coversHomeOrRoot } from "../paths.mjs";
import { PREBUILT_SANDBOX_TOOLS } from "../prebuiltTools.mjs";
import { writeWhole } from "../pidFile.mjs";
import { namespaceLinks, TRIAL_NAMESPACES, TRIAL_OUTPUT_LIMIT, TRIAL_READY } from "./bwrapTrialRunner.mjs";
import { extraEnvPairs, ownerProviderEnvironment, providerExtraEnvironment } from "./sandboxProviderEnv.mjs";

// Two leaves of this file: the environment names (sandboxProviderEnv.mjs) and verify check (e) (sandboxProbe.mjs).
// Re-exported here for setup.mjs and t3Settings.mjs, which still import them from this file.
export { extraEnvironmentNames, isProviderEnvName, MANAGED_BOTS_ENVIRONMENT, ownerProviderEnvironment } from "./sandboxProviderEnv.mjs";

export const SANDBOX_BINARIES = Object.freeze(["bwrap", "socat"]);
/** `{ bin: { <name>: { sha256 } } }` next to tools/bin: what the launcher's binaries must hash to. */
export const TOOLS_MANIFEST = "sandbox-tools.json";
/** System dirs, in this order; each kept only when root owns it and nobody else can write it. */
export const SYSTEM_PATH_DIRS = Object.freeze(["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]);
/**
 * Where Claude Code's and Codex's own installers and the usual package managers put the CLIs
 * (relative ones under the user's home), looked in after PATH. T3 finds them on the login shell's
 * PATH; a service, an app opened from the Finder, or a shell started before the install, has an
 * older or bare PATH. The Node version managers' (nvm, fnm, asdf, mise, volta) come last; a `*`
 * stands for each version folder there, newest first (cliSearchPath).
 */
export const CLI_INSTALL_DIRS = Object.freeze([
  ".local/bin",
  "/opt/homebrew/bin",
  "/usr/local/bin",
  ".npm-global/bin",
  ".bun/bin",
  ".volta/bin",
  ".nvm/versions/node/*/bin",
  ".local/share/fnm/aliases/default/bin",
  "Library/Application Support/fnm/aliases/default/bin",
  ".fnm/aliases/default/bin",
  ".asdf/shims",
  ".local/share/mise/shims",
]);

/**
 * The folders under OpenBots' own state dir that it keeps for the owner: `<root>/cli/bin`, where
 * the app's "Connect Claude" installs Claude Code (providerInstall.mjs), and `<root>/claude-bots`,
 * where a sign-in made from the app is kept when the owner has none of their own (ownerLoginStore).
 * Set once per process from the layout (config.mjs controlPaths); unset, neither is looked in.
 */
let owned = { cliBin: null, loginStore: null };
export function useOwnedStateRoot(root) {
  owned = root === null ? { cliBin: null, loginStore: null } : { cliBin: path.join(path.resolve(root), "cli", "bin"), loginStore: path.join(path.resolve(root), "claude-bots") };
}
/** `<root>/cli/bin` (null before useOwnedStateRoot). */
export const ownedCliBin = () => owned.cliBin;
/** CLI_INSTALL_DIRS, then OpenBots' own `<root>/cli/bin` last: a Claude Code the owner installed themselves wins. */
export const cliInstallDirs = () => (owned.cliBin === null ? CLI_INSTALL_DIRS : [...CLI_INSTALL_DIRS, owned.cliBin]);
const TRIAL_TIMEOUT_MS = 5000;
const MAX_TRIALS = 16;
const MAX_MANIFEST_BYTES = 64 * 1024;

/** <state>/tools/bin: where the launcher keeps its own bwrap and socat (null without a tools dir). */
export function sandboxToolsBin(paths) {
  return paths?.toolsDir ? path.join(paths.toolsDir, "bin") : null;
}

/** An executable regular file (symlinks followed, like PATH lookup), else false. */
function executableFile(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

const currentUid = () => (typeof process.getuid === "function" ? process.getuid() : null);

/**
 * Why `target` (a directory, or with `file` a regular file) must not be on the Bots' PATH, or
 * null: it must exist, be owned by `owner` ("root", or "user": this process's uid) and be
 * writable by nobody else (no group or world write bit). Symlinks are followed (/bin -> usr/bin).
 */
export function ownershipProblem(target, { owner, file = false, stat = fs.statSync, uid = currentUid() } = {}) {
  let st;
  try {
    st = stat(target);
  } catch (error) {
    return `missing (${error.code ?? error.message})`;
  }
  if (file ? !st.isFile() : !st.isDirectory()) return file ? "not a regular file" : "not a directory";
  if ((st.mode & 0o022) !== 0) return `writable by group or others (mode ${(st.mode & 0o777).toString(8)})`;
  const want = owner === "root" ? 0 : uid;
  if (want !== null && st.uid !== want) return `owned by uid ${st.uid}, not ${owner === "root" ? "root" : "this user"}`;
  return null;
}

const hashes = new Map();
function sha256Of(file) {
  const st = fs.statSync(file);
  const key = `${file}\0${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}`;
  if (!hashes.has(key)) {
    if (hashes.size >= MAX_TRIALS) hashes.clear();
    hashes.set(key, crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
  }
  return hashes.get(key);
}

function readToolsManifest(toolsBin) {
  const file = path.join(path.dirname(toolsBin), TOOLS_MANIFEST);
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MAX_MANIFEST_BYTES) return { problem: `${TOOLS_MANIFEST} is not a small regular file` };
    return { manifest: JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch (error) {
    return { problem: error.code === "ENOENT" ? `no ${TOOLS_MANIFEST} to check them against` : `${TOOLS_MANIFEST} unreadable (${error.message})` };
  }
}

/**
 * The oldest bubblewrap the Bots' sandbox runs on: 0.12.0 fixed CVE-2026-87766
 * (GHSA-pxhw-h44j-8pfx, high: files bwrap creates while it sets up a sandbox could follow a
 * symlink out of it, and a Bot can plant symlinks in its own folder).
 */
export const BWRAP_MIN_VERSION = Object.freeze([0, 12, 0]);
/** What `tools status`, readiness and a refused Bot session say about an older bwrap. */
export const BWRAP_FLAW_MESSAGE = "Your sandbox tool has a known flaw; run `openbots tools install`";

/** `[major, minor, patch]` from `bwrap --version`'s `bubblewrap 0.11.0`, or null. */
export function bwrapVersion(text) {
  const match = /bubblewrap\s+(\d+)\.(\d+)(?:\.(\d+))?/i.exec(String(text ?? ""));
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : null;
}

/** True for a bubblewrap older than 0.12.0, false for 0.12.0 or newer, null when `text` names no version. */
export function bwrapBelowFloor(text) {
  const version = bwrapVersion(text);
  if (version === null) return null;
  for (let index = 0; index < 3; index += 1) if (version[index] !== BWRAP_MIN_VERSION[index]) return version[index] < BWRAP_MIN_VERSION[index];
  return false;
}

const floorText = BWRAP_MIN_VERSION.join(".");
/** The problem an older recorded bwrap is (checkToolsBin), in the words readiness shows. */
export const outdatedBwrapProblem = (version) => `${BWRAP_FLAW_MESSAGE} (bwrap ${bwrapVersion(version)?.join(".") ?? version} is older than ${floorText}, which fixed CVE-2026-87766)`;

/**
 * `{ dir, problems, outdated }`: `toolsBin` when it is a plain directory (not a symlink) of the
 * user's, writable by nobody else, holding at least one sandbox binary, each a regular file of the
 * user's, not group/world-writable, whose sha256 is the one `sandbox-tools.json` lists, and whose
 * recorded bwrap is 0.12.0 or newer. Any mismatch fails closed (`dir: null`, why in `problems`): a
 * swapped bwrap would wrap every command. An older recorded bwrap (by the version the manifest
 * records with that sha256) is also left off; `outdated` is that problem then (sandboxSupport lets
 * the Bots use this computer's own bwrap instead when it is new enough). No tools dir (or none of
 * the binaries in it): `{ dir: null, problems: [] }`.
 */
export function checkToolsBin(toolsBin) {
  if (!toolsBin) return { dir: null, problems: [] };
  try {
    const st = fs.lstatSync(toolsBin);
    if (st.isSymbolicLink()) return { dir: null, problems: [`${toolsBin} is a symlink`] };
    if (!st.isDirectory()) return { dir: null, problems: [] };
  } catch {
    return { dir: null, problems: [] };
  }
  const present = SANDBOX_BINARIES.filter((binary) => executableFile(path.join(toolsBin, binary)));
  if (present.length === 0) return { dir: null, problems: [] };
  const problems = [];
  const dirProblem = ownershipProblem(toolsBin, { owner: "user" });
  if (dirProblem) problems.push(`${toolsBin}: ${dirProblem}`);
  const { manifest, problem } = readToolsManifest(toolsBin);
  if (problem) problems.push(problem);
  for (const binary of present) {
    const file = path.join(toolsBin, binary);
    const fileProblem = fs.lstatSync(file).isSymbolicLink() ? "a symlink" : ownershipProblem(file, { owner: "user", file: true });
    if (fileProblem) {
      problems.push(`${binary}: ${fileProblem}`);
      continue;
    }
    const expected = manifest?.bin?.[binary]?.sha256;
    if (manifest && typeof expected !== "string") problems.push(`${binary} is not in ${TOOLS_MANIFEST}`);
    else if (manifest && sha256Of(file) !== expected) problems.push(`${binary} sha256 ${sha256Of(file).slice(0, 12)}… is not ${expected.slice(0, 12)}… (${TOOLS_MANIFEST})`);
  }
  let outdated = null;
  if (problems.length === 0 && present.includes("bwrap") && bwrapBelowFloor(manifest?.bin?.bwrap?.version) === true) {
    outdated = outdatedBwrapProblem(manifest.bin.bwrap.version);
    problems.push(outdated);
  }
  if (outdated) return { dir: null, problems, outdated };
  return problems.length > 0 ? { dir: null, problems } : { dir: path.resolve(toolsBin), problems: [] };
}

// ------------------------------------------- AppArmor's user-namespace rule (Ubuntu 23.10+)

/**
 * Ubuntu 23.10 and later keep every program AppArmor has no profile for from making a capable user
 * namespace (`kernel.apparmor_restrict_unprivileged_userns = 1`): such a program is moved into
 * Ubuntu's `unprivileged_userns` profile, which denies every capability, so bwrap fails with
 * "setting up uid map: Permission denied" or "loopback: Failed RTM_NEWADDR". OpenBots' bwrap and
 * Ubuntu's own both fail that way on a stock 24.04 (reports: run 49186336064), and 24.04's own
 * bubblewrap 0.9.0-1ubuntu0.3 dropped its CVE-2026-87766 fix again, so it is no way out either.
 * The one step is the person's, with sudo (apparmor/apparmor-setup.sh): OpenBots' pinned bwrap and
 * socat in ROOT_TOOLS_DIR, a folder only root can write, and a profile for that bwrap alone that
 * stacks everything it starts with `openbots-sandboxed` (no capabilities, as `unprivileged_userns`
 * gives any program, but able to reach a socket bound in from outside, as Claude's proxy needs).
 * A profile for a bwrap in the person's own folders is never offered: anything they run could put
 * any program there, and that is the restriction turned off.
 */
export const APPARMOR_USERNS_SYSCTL = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns";
/** Where the AppArmor step puts OpenBots' pinned bwrap and socat (root's; OpenBots never writes it). */
export const ROOT_TOOLS_DIR = "/usr/local/libexec/openbots";
/** The script a person runs with sudo for it (packaged under src/, beside the pinned tools). */
export const APPARMOR_SETUP_SCRIPT = fileURLToPath(new URL("./apparmor/apparmor-setup.sh", import.meta.url));

/** Whether AppArmor keeps unprofiled programs from making capable user namespaces here (the sysctl reads 1). */
export function appArmorRestrictsUserns({ read = (file) => fs.readFileSync(file, "utf8") } = {}) {
  try {
    return String(read(APPARMOR_USERNS_SYSCTL)).trim() === "1";
  } catch {
    return false;
  }
}

/**
 * `{ dir, problems }`: `dir` when it is the AppArmor step's folder as that step leaves it: a
 * directory `owner` ("root") owns and nobody else can write, holding bwrap and socat, each a
 * regular file (not a symlink) of `owner`'s, not group/world-writable, hashing to this release's
 * pin for `arch`. Anything else: `dir: null`, why in `problems` (a folder from an older release's
 * pin says so: the step is run again). No folder: `{ dir: null, problems: [] }`.
 */
export function checkRootToolsDir(dir = ROOT_TOOLS_DIR, { owner = "root", arch = process.arch, pins = PREBUILT_SANDBOX_TOOLS, stat, uid } = {}) {
  try {
    if (!fs.lstatSync(dir).isDirectory()) return { dir: null, problems: [`${dir} is not a directory`] };
  } catch {
    return { dir: null, problems: [] };
  }
  const pin = pins[arch] ?? null;
  const problems = [];
  const dirProblem = ownershipProblem(dir, { owner, ...(stat ? { stat } : {}), ...(uid === undefined ? {} : { uid }) });
  if (dirProblem) problems.push(`${dir}: ${dirProblem}`);
  if (!pin) problems.push(`OpenBots has no pinned sandbox tools for ${arch}`);
  for (const binary of SANDBOX_BINARIES) {
    const file = path.join(dir, binary);
    let link = false;
    try {
      link = fs.lstatSync(file).isSymbolicLink();
    } catch {
      problems.push(`no ${binary} in ${dir}`);
      continue;
    }
    const fileProblem = link ? "a symlink" : ownershipProblem(file, { owner, file: true, ...(stat ? { stat } : {}), ...(uid === undefined ? {} : { uid }) });
    if (fileProblem) problems.push(`${file}: ${fileProblem}`);
    else if (pin && sha256Of(file) !== pin.tools[binary].sha256) problems.push(`${file} is not this release's pinned ${binary} (from another version of OpenBots?)`);
  }
  return problems.length > 0 ? { dir: null, problems } : { dir: path.resolve(dir), problems: [] };
}

/** The bwrap trial's words when AppArmor's user-namespace rule is what stopped it (uid map, a capability, a netlink address). */
const USERNS_REFUSED = /uid map: Permission denied|RTM_NEWADDR|Operation not permitted|Permission denied|user namespaces are unavailable/i;

/** The argument that makes APPARMOR_SETUP_SCRIPT copy the tools and write no AppArmor profile. */
export const COPY_ONLY = "--copy-only";

/**
 * The one step (with sudo, by the person; OpenBots never runs sudo) that makes the Bots' sandbox
 * work on this computer, or null: `{ id, command, undo, why }`, `why` one line of the cause. Linux
 * x64 only (the pinned tools), when the sandbox is not available. `id`:
 *   - "apparmor", with AppArmor's user-namespace rule on (APPARMOR_USERNS_SYSCTL): bwrap is missing
 *     or fails its trial with a refusal the rule causes, and the step's own folder is absent or not
 *     as the step leaves it (`rootTools`: checkRootToolsDir). Copies and a profile;
 *   - "root-copy", with the rule off or no AppArmor: Claude Code would run a bwrap OpenBots does not
 *     take (`support.refusedBwrap`), and that is all that is wrong. OpenBots' pinned copies in
 *     ROOT_TOOLS_DIR go ahead of it on the Bots' PATH, and no profile is written: nothing holds
 *     that bwrap back here. The distribution's own stays for everything else that uses it.
 * `script`: the path the command names (a person-facing spelling of `file`, APPARMOR_SETUP_SCRIPT,
 * which must exist: a copy without it offers nothing it can't run).
 */
export function sandboxFix(support, { platform = process.platform, arch = process.arch, restricted = appArmorRestrictsUserns(), pins = PREBUILT_SANDBOX_TOOLS, script = APPARMOR_SETUP_SCRIPT, file = APPARMOR_SETUP_SCRIPT, rootTools, exists = fs.existsSync } = {}) {
  // `file` is the script itself; `script` only how the command spells it (`~/…`, through `current`).
  if (platform !== "linux" || support?.available !== false || !pins[arch] || !exists(file)) return null;
  const missing = support.missing ?? [];
  if (restricted) {
    const bwrapEntry = missing.find((entry) => entry === "bwrap" || entry.startsWith("bwrap (fails the sandbox trial: "));
    if (!bwrapEntry) return null;
    if (bwrapEntry !== "bwrap" && !USERNS_REFUSED.test(bwrapEntry)) return null;
  } else {
    const refused = support.refusedBwrap ?? null;
    // A build the person recorded is replaced by `tools install`, without sudo.
    if (refused === null || refused.recorded) return null;
    // Only what the copies replace may be wrong: that bwrap itself, or a tool that isn't there.
    const replaced = (entry) => entry.includes(OLD_CLAUDE_BWRAP_MARK) || SANDBOX_BINARIES.includes(entry) || entry.startsWith(`bwrap (fails the sandbox trial: ${refused.file}, `);
    if (!missing.every(replaced)) return null;
  }
  const SAFE = /^[\w@%+=:,./~-]+$/;
  // `$OPEN_BOTS_HOME/...` (appArmorScriptPath): the variable expanded by the person's shell, the rest as typed.
  const variable = /^\$([A-Z_][A-Z0-9_]*)(\/.*)$/.exec(script);
  const single = (text) => `'${text.replaceAll("'", "'\\''")}'`;
  const quoted = SAFE.test(script) ? script : variable ? `"$${variable[1]}"${SAFE.test(variable[2]) ? variable[2] : single(variable[2])}` : single(script);
  const stale = rootTools?.problems?.length > 0;
  const undo = `sudo sh ${quoted} --remove`;
  if (!restricted) {
    return {
      id: "root-copy",
      command: `sudo sh ${quoted} ${COPY_ONLY}`,
      undo,
      why: `${refusedBwrapWords(support.refusedBwrap)}, and Claude Code runs it for the Bots' commands${stale ? ` (OpenBots' copy in ${ROOT_TOOLS_DIR} is not this version's: ${rootTools.problems.join("; ")})` : ""}`,
    };
  }
  return {
    id: "apparmor",
    command: `sudo sh ${quoted}`,
    undo,
    why: stale
      ? `this computer's AppArmor lets only OpenBots' own copy of the sandbox tool run, and the copy in ${ROOT_TOOLS_DIR} is not this version's (${rootTools.problems.join("; ")})`
      : "this computer's AppArmor stops programs it has no profile for from setting up a sandbox: kernel.apparmor_restrict_unprivileged_userns is 1",
  };
}

const versions = new Map();
/**
 * What `bwrap --version` says (cached per binary: path, inode, size, mtime), or null. An unread
 * version stops the Bots' commands (refusedClaudeBwrap), so it is asked again after
 * TRIAL_RETRY.failureTtlMs: one failed run must not stand for the launcher's life.
 */
export function bwrapVersionText(file, { run = spawnSync, now = Date.now } = {}) {
  let key;
  try {
    const st = fs.statSync(file);
    key = `${file}\0${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}`;
  } catch {
    return null;
  }
  const cached = versions.get(key);
  if (cached !== undefined && (cached.text !== null || now() - cached.at < TRIAL_RETRY.failureTtlMs)) return cached.text;
  if (versions.size >= MAX_TRIALS) versions.clear();
  const result = run(file, ["--version"], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin" } });
  const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.split("\n").find((line) => /bubblewrap/i.test(line))?.trim() ?? null;
  versions.set(key, { text, at: now() });
  return text;
}

/** Whether `file` is byte for byte OpenBots' pinned bwrap for `arch`, wherever it is (its sha256; an unreadable file is not). */
export function isPinnedBwrap(file, { arch = process.arch, pins = PREBUILT_SANDBOX_TOOLS } = {}) {
  const pin = pins[arch]?.tools?.bwrap?.sha256;
  try {
    return typeof pin === "string" && sha256Of(file) === pin;
  } catch {
    return false;
  }
}

/**
 * `file` (the bwrap Claude Code would run for the Bots' commands) when OpenBots does not take it,
 * else null: `{ file, version, recorded }`, `version` older than BWRAP_MIN_VERSION, or null when it
 * says none (unknown is not new enough). OpenBots' pinned build is known by its hash wherever it is
 * (the tools dir, the root-owned folder) and is never asked. A build the person recorded in
 * `toolsBin` (`recorded`) counts with the version kept beside its hash. No trial runs here: the
 * pickup looks every 30 seconds.
 */
export function refusedBwrap(file, { toolsBin = null, versionOf = bwrapVersionText, arch, pins } = {}) {
  if (!file || isPinnedBwrap(file, { arch, pins })) return null;
  const recorded = toolsBin !== null && path.dirname(path.resolve(file)) === path.resolve(toolsBin);
  const kept = recorded ? (readToolsManifest(toolsBin).manifest?.bin?.bwrap?.version ?? null) : null;
  const version = bwrapVersion(kept) ? kept : versionOf(file);
  const below = bwrapBelowFloor(version);
  return below === false ? null : { file, version: below === null ? null : version, recorded };
}

/** refusedBwrap for the Bots' PATH as built (botsPath): the bwrap Claude Code would run on it. */
export const refusedClaudeBwrap = (built, options = {}) => refusedBwrap(claudeBwrap(built) ?? findOnPath("bwrap", built.value), { ...options, toolsBin: built.toolsBin });

/**
 * refusedBwrap for the PATH the server itself holds for the Bots (`settings`: its settings.json, the
 * claude-bots instance's `environment`), which is what a session gets: after the step with sudo, the
 * PATH built now already has OpenBots' copy first, and the server's has it only once the pickup
 * wrote it. null without an instance or a PATH there.
 */
export function refusedOnServerPath(settings, { toolsBin = null, ownership = ownershipProblem, ...options } = {}) {
  const environment = settings?.providerInstances?.["claude-bots"]?.environment;
  const value = Array.isArray(environment) ? environment.find((entry) => entry?.name === "PATH")?.value : null;
  if (typeof value !== "string" || value === "") return null;
  const root = value.split(path.delimiter).filter((dir) => path.isAbsolute(dir) && ownership(dir, { owner: "root" }) === null);
  return refusedBwrap(findOnPath("bwrap", root.join(path.delimiter)) ?? findOnPath("bwrap", value), { ...options, toolsBin });
}

/** The bwrap recorded in `toolsBin` as refusedBwrap says it, by the version kept beside its hash (checkToolsBin leaves an old one off the PATH). */
export const refusedRecordedBwrap = (toolsBin) => refusedBwrap(path.join(toolsBin, "bwrap"), { toolsBin, versionOf: () => null });

/**
 * refusedBwrap for the bwrap Codex runs a Codex Bot's commands and file changes in: the first on
 * its PATH, whoever owns it (measured on 0.166.0), else the one Codex bundles, which says no version
 * ("bubblewrap built for Codex"; 0.166.0's is bubblewrap 0.11.2's source, unchanged) and is refused
 * for that like any other: `{ file: null, bundled: true }`.
 */
export function refusedCodexBwrap(pathValue, options = {}) {
  const file = findOnPath("bwrap", pathValue);
  return file === null ? { file: null, version: null, recorded: false, bundled: true } : refusedBwrap(file, options);
}

/** The tools dir when it is usable (`checkToolsBin`), else null. */
export function usableToolsBin(toolsBin) {
  return checkToolsBin(toolsBin).dir;
}

/**
 * The bin dir of the node running this launcher (realpath): what the connectors adapter and Bots'
 * `node` use. On the desktop app's Electron, the dir of its `node` shim (env.mjs nodeCommand).
 */
export function defaultNodeBin(env = process.env) {
  if (typeof env.OPEN_BOTS_NODE === "string" && env.OPEN_BOTS_NODE !== "") return path.dirname(env.OPEN_BOTS_NODE);
  try {
    return path.dirname(fs.realpathSync(process.execPath));
  } catch {
    return null;
  }
}

const isNodeModulesBin = (dir) => /(^|[\\/])node_modules[\\/]\.bin[\\/]?$/.test(dir);
const realOr = (dir) => {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
};

/**
 * The PATH Bot sessions run with, built from scratch: tools/bin (checked) first, then the system
 * dirs root owns, then node's own bin dir and the dir `claude` is found in on `env.PATH` (the
 * server's; npm's `node_modules/.bin` dirs are skipped) or else in CLI_INSTALL_DIRS under `home`
 * (an install made after the server started), each only when the user owns it and nobody else
 * can write it. Everything else on `env.PATH` is dropped. `{ value, toolsBin,
 * entries: [{ dir, kind }], problems, toolsProblems }`; `kind`: tools | system | node | claude.
 * Before all of them, the AppArmor step's root-owned folder (ROOT_TOOLS_DIR, checkRootToolsDir),
 * as a `system` entry, when it holds this release's pinned tools: AppArmor lets only that bwrap
 * set up a sandbox where the step was needed. `rootTools`: `{ dir, owner }` for tests, null for none.
 */
export function botsPath({ env = process.env, toolsBin = null, nodeBin = defaultNodeBin(), systemDirs = SYSTEM_PATH_DIRS, claude = "claude", home = os.homedir(), installDirs = cliInstallDirs(), rootTools = { dir: ROOT_TOOLS_DIR }, ownership = ownershipProblem } = {}) {
  const entries = [];
  const problems = [];
  const seen = new Set();
  const add = (dir, kind) => {
    seen.add(realOr(dir));
    entries.push({ dir: path.resolve(dir), kind });
  };
  const root = rootTools === null ? { dir: null, problems: [] } : checkRootToolsDir(rootTools.dir, rootTools);
  if (root.dir) add(root.dir, "system");
  const tools = checkToolsBin(toolsBin);
  if (tools.dir) add(tools.dir, "tools");
  for (const dir of systemDirs) if (!seen.has(realOr(dir)) && ownership(dir, { owner: "root" }) === null) add(dir, "system");
  const user = (dir, kind) => {
    if (!dir || seen.has(realOr(dir))) return;
    const problem = ownership(dir, { owner: "user" });
    if (problem) problems.push(`${kind} dir ${dir} left off the Bots' PATH: ${problem}`);
    else add(dir, kind);
  };
  user(nodeBin, "node");
  const serverPath = (typeof env.PATH === "string" ? env.PATH : "")
    .split(path.delimiter)
    .filter((dir) => dir !== "" && path.isAbsolute(dir) && !isNodeModulesBin(dir))
    .join(path.delimiter);
  const found = findOnPath(claude, cliSearchPath(serverPath, home, installDirs));
  if (found === null) problems.push(`no \`${claude}\` on the server's PATH or in the usual install dirs: the server cannot start Bot sessions`);
  else user(path.dirname(found), "claude");
  return { value: entries.map((entry) => entry.dir).join(path.delimiter), toolsBin: tools.dir, entries, problems, toolsProblems: tools.problems, toolsOutdated: tools.outdated ?? null };
}

/**
 * What the bots settings write-deny for the Bots' PATH: every non-system dir on it, and the
 * install prefix above node's and claude's (`~/.wrapper` for `~/.wrapper/bin`, whose entries may be
 * symlinks into `~/.wrapper/tools`; `…/node/<v>` for `…/node/<v>/bin`): T3 starts `claude` (and a
 * wrapper its credential helper) from there, outside the sandbox. managedRules never denies a
 * home dir or a folder above the Bot folders.
 */
export function botsPathWriteDenied(result) {
  return result.entries.filter((entry) => entry.kind !== "system").flatMap((entry) => (entry.kind === "tools" ? [entry.dir] : [entry.dir, path.dirname(entry.dir)]));
}

/**
 * Claude Code's credential scrub (2.1.319+, `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`): Bash, hooks and
 * other child processes start without ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN,
 * AWS_BEARER_TOKEN_BEDROCK, the Foundry keys and the OAuth tokens, while Claude's own model calls
 * still send them (measured with a stub API, docs/dev/provider-instances.md). It also forces the
 * permission mode to `default`, which is the mode Bot threads run in (Supervised). Only set on
 * macOS, where it was measured; on Linux it adds Claude's own subprocess sandbox, not yet tried
 * beside the Bots' bubblewrap.
 */
export const SUBPROCESS_SCRUB_ENV = "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB";

/**
 * Where Claude Code keeps its sign-in apart from the rest of its config dir (2.1.319: the
 * keychain item `Claude Code-credentials[-<sha256(dir)[0,8]>]` on macOS, `<dir>/.credentials.json`
 * elsewhere). The Bots keep their own CLAUDE_CONFIG_DIR (settings, transcripts, MCP state) and
 * sign in with the owner's Claude Code login, the one T3's own Claude provider uses: the
 * owner's `$CLAUDE_CONFIG_DIR` when the launcher has one, else the default (macOS: the empty value
 * names the unsuffixed keychain item; elsewhere the user's own `~/.claude`, spelled out because
 * T3 may run with the dedicated `$HOME`). Not in Claude's docs: when a release drops it, the Bots
 * read their own empty store and readiness says they aren't signed in.
 */
export const OWNER_LOGIN_ENV = "CLAUDE_SECURESTORAGE_CONFIG_DIR";

/** What the launcher writes beside a sign-in made from the app (claudeSignIn.mjs): on macOS the keychain item can't be looked at cheaply, so this says it is there. */
export const APP_SIGN_IN_MARKER = ".openbots-sign-in.json";

/**
 * The owner's Claude login store as `OWNER_LOGIN_ENV`'s value (see there). A person signed in to
 * their own Claude Code keeps that one. One who never was and signed in from the app
 * (claudeSignIn.mjs) gets OpenBots' own store, `<root>/claude-bots` (`appStore`): on Linux while
 * its `.credentials.json` is there and the owner's isn't; on macOS while the app's marker is there
 * (the owner's keychain item isn't looked at). OpenBots never writes the owner's store.
 */
export function ownerLoginStore({ env = process.env, home = os.homedir(), platform = process.platform, appStore = owned.loginStore } = {}) {
  const configured = typeof env.CLAUDE_CONFIG_DIR === "string" ? env.CLAUDE_CONFIG_DIR.trim() : "";
  const owner = configured !== "" && path.isAbsolute(configured) ? configured : platform === "darwin" ? "" : path.join(home, ".claude");
  return appStore !== null && appSignInUsable(appStore, owner, platform) ? appStore : owner;
}

function appSignInUsable(appStore, owner, platform) {
  if (platform === "darwin") return fs.existsSync(path.join(appStore, APP_SIGN_IN_MARKER));
  return fs.existsSync(path.join(appStore, ".credentials.json")) && (owner === "" || !fs.existsSync(path.join(owner, ".credentials.json")));
}

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const isFileAt = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * Where the user's own tools and AWS profiles are, for Bot sessions that run with the dedicated
 * `$HOME` (`serverHome` !== `home`; FOUNDATION.md §11h): pointers by env only, never a copy or a
 * link in the dedicated home. The AWS SDK (and a wrapper's profile checks) read `AWS_CONFIG_FILE` /
 * `AWS_SHARED_CREDENTIALS_FILE`; `$OPEN_BOTS_HOME_POINTERS` (`NAME=path,…`, each path relative to
 * the user's home or absolute) adds the host's own, e.g. the variable a wrapper finds its install
 * through. Each only when the server's environment does not set it already and the target exists.
 * Bot shells inherit them; keep any secret behind one read-denied (HOST_SECRET_DIRS,
 * `$OPEN_BOTS_SECRET_DIRS`).
 */
export function homePointers({ env = process.env, home, serverHome }) {
  if (typeof home !== "string" || typeof serverHome !== "string" || path.resolve(home) === path.resolve(serverHome)) return [];
  const pointer = (name, fallback, exists) => {
    const set = typeof env[name] === "string" && path.isAbsolute(env[name]) ? env[name] : null;
    const value = set ?? (exists(fallback) ? fallback : null);
    return value === null ? [] : [{ name, value }];
  };
  return [
    ...pointer("AWS_CONFIG_FILE", path.join(home, ".aws", "config"), isFileAt),
    ...pointer("AWS_SHARED_CREDENTIALS_FILE", path.join(home, ".aws", "credentials"), isFileAt),
    ...extraEnvPairs("OPEN_BOTS_HOME_POINTERS", env)
      .filter(([, target]) => !coversHomeOrRoot(home, target))
      .flatMap(([name, target]) => pointer(name, path.resolve(home, target), fs.existsSync)),
  ];
}

/**
 * The claude-bots T3 instance `environment` entries the launcher manages: its built `PATH`, the
 * home pointers (`homePointers`, with the dedicated `$HOME` only), `$OPEN_BOTS_PROVIDER_ENV`
 * (providerExtraEnvironment), and OWNER_LOGIN_ENV (the owner's Claude login). With `botTmp` (the launcher's Bots temp
 * root) also `TMPDIR` and `CLAUDE_CODE_TMPDIR` set to it (real-Claude QA 2 RC2-06): Claude 2.1.296 puts
 * every session's `claude-<uid>/` (task outputs, a sandboxed shell's `$TMPDIR`) under
 * `$CLAUDE_CODE_TMPDIR`, else `os.tmpdir()`, and allows a sandboxed shell to write
 * `<os.tmpdir()>/claude-<uid>` either way, so both must point away from the user's `/tmp/claude-<uid>`
 * (the user's own Claude sessions' temp dir) from the process's start: a settings `env` comes too late
 * for the shell's `$TMPDIR` (measured, FOUNDATION §11j). Always the RESOLVED path: Claude names a
 * sandboxed command's cwd file `<CLAUDE_CODE_TMPDIR>/claude-<uid>/cwd-<id>` as given but lets the
 * sandbox write only the resolved `claude-<uid>`, and through a symlinked home spelling
 * (`/home/u` -> `/local/home/u`) that file cannot be made: every Bash command then ends "Exit code 1
 * … no such file or directory: …/cwd-<id>" after it ran (fresh-install QA NEW-1, verify:bots-offline (a)).
 * `settingsId`: the Bots' gate's id (botsGate.mjs), so that a new one makes the server start their sessions again.
 */
export function botsProviderEnvironment(options = {}) {
  const { value } = botsPath(options);
  const botTmp = typeof options.botTmp === "string" && options.botTmp !== "" ? canonicalPath(options.botTmp) : null;
  const tmp = botTmp === null ? [] : [{ name: "TMPDIR", value: botTmp }, { name: "CLAUDE_CODE_TMPDIR", value: botTmp }];
  const login = { name: OWNER_LOGIN_ENV, value: ownerLoginStore({ env: options.env, home: options.home, platform: options.platform }) };
  const scrub = (options.platform ?? process.platform) === "darwin" ? [{ name: SUBPROCESS_SCRUB_ENV, value: "1" }] : [];
  return [...(value === "" ? [] : [{ name: "PATH", value }]), ...homePointers(options), ...providerExtraEnvironment(options.env), ...tmp, login, ...scrub, ...(typeof options.settingsId === "string" ? [{ name: "OPEN_BOTS_SETTINGS_ID", value: options.settingsId }] : [])];
}

/**
 * What the launcher itself writes on the bots instance (a start, each provider look):
 * botsProviderEnvironment, then the owner's Claude Code provider variables
 * (ownerProviderEnvironment) it doesn't set already. The control API's answer to a browser never
 * carries the latter: only the launcher, which reads the owner's settings, writes them.
 */
export function botsLauncherEnvironment(options = {}) {
  return botsLauncherPlan(options).environment;
}

/**
 * botsLauncherEnvironment with what it knows of the owner's settings: `{ environment, owner }`,
 * `owner` the provider names it carries from them, or null when they couldn't be read just now
 * (then `environment` has none of them, and nothing of theirs on the instance is touched).
 */
export function botsLauncherPlan(options = {}) {
  const base = botsProviderEnvironment(options);
  const names = new Set(base.map((entry) => entry.name));
  const owner = ownerProviderEnvironment({ env: options.env, home: options.home, platform: options.platform });
  if (owner === null) return { environment: base, owner: null };
  const carried = owner.filter((entry) => !names.has(entry.name));
  return { environment: [...base, ...carried], owner: carried.map((entry) => entry.name) };
}

/**
 * Where a sandboxed shell must be able to read on the Bots' PATH although the user's home is hidden
 * from it (FOUNDATION §11h): node's install prefix (`…/node/<v>` for `…/node/<v>/bin`: `npm` and `npx`
 * are links into its `lib/`), read-only (it is write-denied, `botsPathWriteDenied`). Never claude's
 * (a wrapper's install, say), whose binary runs outside the sandbox (RC2-08).
 */
export function botsPathReadAllowed(result, { env = process.env } = {}) {
  const prefixes = result.entries.filter((entry) => entry.kind === "node").map((entry) => path.dirname(entry.dir));
  // The desktop app's `node` (env.mjs nodeCommand) runs the app's own binary: its bundle too, wherever the app is.
  const shim = typeof env.OPEN_BOTS_NODE === "string" && env.OPEN_BOTS_NODE !== "" ? env.OPEN_BOTS_NODE : null;
  if (shim === null || !process.versions.electron) return prefixes;
  const at = process.execPath.indexOf(".app/");
  if (at !== -1) return [...prefixes, process.execPath.slice(0, at + 4)];
  // Linux: the folder the app's binary and its libraries are in (an AppImage's unpacked copy is under the home a Bot can't read).
  return process.platform === "linux" ? [...prefixes, path.dirname(process.execPath)] : prefixes;
}

/** `dir` with its one `*` segment (a version manager's version folders) as each folder there, newest first. */
function expandVersions(dir) {
  const parts = dir.split(path.sep);
  const star = parts.indexOf("*");
  if (star === -1) return [dir];
  const parent = parts.slice(0, star).join(path.sep) || path.sep;
  let names;
  try {
    names = fs.readdirSync(parent);
  } catch {
    return [];
  }
  return names
    .filter((name) => !name.startsWith("."))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .map((name) => [...parts.slice(0, star), name, ...parts.slice(star + 1)].join(path.sep));
}

/** `pathValue`, then `installDirs` (relative ones under `home`): where a CLI is looked for. */
export function cliSearchPath(pathValue, home = os.homedir(), installDirs = cliInstallDirs()) {
  const dirs = installDirs.flatMap((dir) => expandVersions(path.isAbsolute(dir) ? dir : path.join(home, dir)));
  return [...String(pathValue ?? "").split(path.delimiter).filter(Boolean), ...dirs].join(path.delimiter);
}

/** The first executable `binary` on `pathValue` (empty entries are skipped), else null. */
export function findOnPath(binary, pathValue) {
  for (const dir of String(pathValue ?? "").split(path.delimiter).filter(Boolean)) {
    const file = path.join(dir, binary);
    if (executableFile(file)) return file;
  }
  return null;
}

const trials = new Map();

/**
 * How a failed trial is treated (as codex-bots' RC3-04): bwrap fails now and then for no lasting
 * reason ("Can't bind mount / on /", FOUNDATION §5a), and a cached failure turned the sandbox off
 * for the launcher's life (acting connector grants unsandboxed, saved command rules inactive, seen
 * in verify:bots-offline (sr-cmd)). A failed run is tried again after a short wait, and a failure
 * is remembered only for `failureTtlMs`. A success is cached per binary, as before.
 */
export const TRIAL_RETRY = Object.freeze({ attempts: 3, backoffMs: Object.freeze([300, 1000]), failureTtlMs: 60_000 });
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * One trial per binary (path, inode, size, mtime, the hash it must have): the cached answer, or
 * `fn()`'s (tried again on failure, TRIAL_RETRY). With `sha256` (the tool is the launcher's own,
 * recorded in sandbox-tools.json) a binary that hashes differently is never run.
 */
function cachedTrial(kind, file, sha256, fn, { now = Date.now, sleep = sleepSync, policy = TRIAL_RETRY } = {}) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    return `cannot stat ${file}: ${error.code ?? error.message}`;
  }
  const key = `${kind}\0${file}\0${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}\0${sha256 ?? ""}`;
  const cached = trials.get(key);
  if (cached !== undefined && (cached.problem === null || now() - cached.at < policy.failureTtlMs)) return cached.problem;
  let problem;
  if (sha256 && sha256Of(file) !== sha256) {
    problem = `sha256 ${sha256Of(file).slice(0, 12)}… is not ${sha256.slice(0, 12)}… (${TOOLS_MANIFEST}): not running it`;
  } else {
    for (let attempt = 0; attempt < policy.attempts; attempt += 1) {
      if (attempt > 0) sleep(policy.backoffMs[attempt - 1] ?? 0);
      problem = fn();
      // A refused stage inside the sandbox is the computer's lasting answer, not a passing hiccup:
      // tried again only after failureTtlMs, never in a row (each try holds the launcher's thread).
      if (problem === null || problem === NESTED_USERNS_REFUSED) break;
    }
  }
  if (trials.size >= MAX_TRIALS) trials.clear();
  trials.set(key, { problem, at: now() });
  return problem;
}

/**
 * What this thread has learned about the sandbox tools (each trial's answer, version and hash, keyed
 * by the binary's identity), to hand to another thread of this process: a trial starts a process
 * and waits for it, so the launcher's thread takes the answers the ensure's thread already has.
 */
export const sandboxFacts = {
  read: () => ({ trials: new Map(trials), versions: new Map(versions), hashes: new Map(hashes) }),
  adopt(facts) {
    for (const [mine, theirs] of [[trials, facts?.trials], [versions, facts?.versions], [hashes, facts?.hashes]]) for (const [key, value] of theirs ?? []) mine.set(key, value);
  },
};

/** A scratch dir for one trial, short enough for a unix socket path (108 bytes), removed by the caller. */
function trialDir(prefix, tmpdir) {
  const base = tmpdir.length <= 60 ? tmpdir : "/tmp";
  return fs.mkdtempSync(path.join(base, prefix));
}

const nonce = () => crypto.randomBytes(12).toString("hex");
const lastLine = (text) => (typeof text === "string" ? text.trim().split("\n").at(-1) ?? "" : "");
const failure = (result) =>
  result.timedOut ? `timed out after ${TRIAL_TIMEOUT_MS / 1000} s` : result.error ? (typeof result.error === "string" ? result.error : result.error.message) : lastLine(result.stderr) || `exit ${result.status ?? result.signal}`;
const plural = (names, word) => `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]} ${word}${names.length === 1 ? "" : "s"}`;

const TRIAL_RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), "bwrapTrialRunner.mjs");

/**
 * Runs the bwrap trial through bwrapTrialRunner.mjs (a Node child, so this stays synchronous):
 * `{ status, signal, stdout, stderr, error, timedOut, ns }`, `ns` from the host's look at the
 * sandboxed process while it waited (null: it never said it was ready).
 */
export function runBwrapTrial({ file, args, env, timeoutMs, own }, { run = spawnSync } = {}) {
  const result = run(process.execPath, [TRIAL_RUNNER, JSON.stringify({ file, args, env, timeoutMs, own })], {
    timeout: timeoutMs + 2000,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    return JSON.parse(String(result.stdout ?? "").trim().split("\n").at(-1));
  } catch {
    return { status: null, stdout: "", stderr: "", ns: null, error: `the trial runner failed: ${result.error?.message ?? (lastLine(result.stderr) || `exit ${result.status ?? result.signal}`)}` };
  }
}

/**
 * What runs inside the trial sandbox. $1: a nonce to echo; $2: a file the sandbox hides (under
 * --tmpfs); $3: a path under the read-only root; $4: a file that stays visible (the control for
 * $2); $5: a path in the --tmpfs (the control for $3: writes do work in there). Each line answers
 * one question; nothing uses /dev/null, so a /dev the sandbox did not mount can't fake an answer.
 */
export const BWRAP_TRIAL_SCRIPT = [
  'printf "openbots-sandbox-trial %s\\n" "$1"',
  'printf "pid %s\\n" "$$"',
  'if [ -e "$2" ]; then echo hidden-path-visible; else echo hidden-path-hidden; fi',
  'if [ -e "$4" ]; then echo bound-path-visible; else echo bound-path-missing; fi',
  'if (: > "$3"); then echo outside-write-allowed; else echo outside-write-refused; fi',
  'if (: > "$5"); then echo tmpfs-write-allowed; else echo tmpfs-write-refused; fi',
  // Claude Code's sandbox starts every command through a stage of its own that makes a user
  // namespace inside bwrap and needs its capabilities there (to set up the filter that keeps the
  // command from making more). Where the namespace is made but its capabilities are refused, every
  // sandboxed command fails; where none can be made at all, that stage goes on without one.
  'if ! command -v unshare >&2; then echo nested-userns-unknown; elif ! unshare -U true >&2; then echo nested-userns-unavailable; elif unshare -Ur true >&2; then echo nested-userns-works; else echo nested-userns-refused; fi',
  // Then it waits (the runner releases it at once) while the host reads its namespace links.
  `printf "%s\\n" "${TRIAL_READY}"`,
  "read -r _ || :",
].join("\n");

/**
 * Why a bwrap whose commands can't make a capable user namespace of their own fails the trial
 * (BWRAP_TRIAL_SCRIPT's last question). Claude Code's sandbox needs one for the seccomp stage it
 * starts every command through ("apply-seccomp: write /proc/self/setgroups (nested userns is
 * capability-restricted …)"): measured on GitHub's Ubuntu runners, under Ubuntu's own profile for
 * /usr/bin/bwrap (bwrap-userns-restrict: its children run as unpriv_bwrap) and under OpenBots'
 * AppArmor step (openbots-sandboxed), both of which deny every capability. No word here may match
 * USERNS_REFUSED: the AppArmor step does not fix this.
 */
export const NESTED_USERNS_REFUSED =
  "the commands it starts can't make a user namespace of their own with capabilities, and Claude Code's sandbox needs one to start its command filter: every command a Bot runs would fail (docs/guide/troubleshooting.md, \"Every command a Bot runs fails\")";

/** The words that mark oldClaudeBwrapProblem (bot-kit's readiness reads them too: readiness/runBlocker.ts OLD_BWRAP_MARK). */
export const OLD_CLAUDE_BWRAP_MARK = "and Claude Code runs it for the Bots' commands";

/** What is wrong with a bwrap refusedBwrap names: its version is too old, or can't be read (bot-kit reads the second by "doesn't say its version"). */
export const refusedBwrapWords = ({ file, version }) =>
  version === null ? `${file} doesn't say its version, so it can't be told from one older than ${floorText}, which fixed CVE-2026-87766` : `${file} is ${bwrapVersion(version)?.join(".") ?? version}, older than ${floorText}, which fixed CVE-2026-87766`;

/** The words for a recorded bwrap that doesn't say its version (`tools install` replaces it; readiness reads "known flaw"). */
export const UNREAD_BWRAP_MESSAGE = `Your sandbox tool doesn't say its version, so it may have a known flaw; run \`openbots tools install\` (bwrap ${floorText} fixed CVE-2026-87766)`;

/** Why the Bots' commands are refused when the bwrap Claude Code runs is not one OpenBots takes (refusedBwrap), with what fixes it. */
export const oldClaudeBwrapProblem = (file, version) =>
  `bwrap (${refusedBwrapWords({ file, version })}, ${OLD_CLAUDE_BWRAP_MARK} ahead of OpenBots' own build: update this computer's bubblewrap package to ${floorText} or newer, or remove it)`;

/**
 * Why Codex Bots are stopped for a bwrap refusedCodexBwrap names: which file, which version, and what
 * fixes it. Never "remove it": Codex would then run its bundled one, which is refused too.
 */
export function refusedCodexBwrapProblem(refused, { arch = process.arch, pins = PREBUILT_SANDBOX_TOOLS } = {}) {
  const what = refused.bundled
    ? `there is no bubblewrap on the Codex Bots' PATH, so Codex would run its own bundled one, which doesn't say its version, so it can't be told from one older than ${floorText}, which fixed CVE-2026-87766`
    : refused.recorded
      ? `${refusedBwrapWords(refused)}, so OpenBots leaves it off the Codex Bots' PATH`
      : `${refusedBwrapWords(refused)}, and Codex would run it for the Bots' commands`;
  if (pins[arch] !== undefined) return `${what}: run \`openbots tools install\`, which puts OpenBots' own build first`;
  const own = `build ${floorText} or newer and record it (docs/guide/sandbox-without-root.md)`;
  if (refused.recorded) return `${what}: ${own}`;
  return `${what}: ${refused.bundled ? "install" : "update"} this computer's bubblewrap package (${floorText} or newer), or ${own}${refused.bundled ? "" : ". Removing it doesn't help: Codex's own bundled one is no newer"}`;
}

/** A sandboxSupport answer's oldClaudeBwrapProblem in a sentence's words (without its "bwrap (...)"), or null. */
export const oldClaudeBwrap = (support) => (support?.missing ?? []).find((entry) => entry.includes(OLD_CLAUDE_BWRAP_MARK))?.replace(/^bwrap \((.*)\)$/su, "$1") ?? null;

/** Where the words for NESTED_USERNS_REFUSED point a person: the troubleshooting section. */
export const NESTED_USERNS_GUIDE_URL = "https://github.com/hrishikeshmane/open-bots/blob/main/docs/guide/troubleshooting.md#every-command-a-bot-runs-fails";

const saysNested = (entry) => entry.includes(NESTED_USERNS_REFUSED);
/**
 * Whether NESTED_USERNS_REFUSED is what is left to say of a sandboxSupport answer. Anything else
 * that is missing blocks first and can be fixed (an old bwrap, a tool, the AppArmor step), and
 * fixing it can end this too (Ubuntu's own profile is for /usr/bin/bwrap alone), so with any of
 * those this is false, and setup, status, `tools status` and the app all say that one instead.
 */
export const nestedUsernsRefused = (support) => {
  const missing = support?.missing ?? [];
  return missing.length > 0 ? missing.every(saysNested) : (support?.warnings ?? []).some(saysNested);
};

/** Why, for setup and status when nestedUsernsRefused, and where to read more. */
export const NESTED_USERNS_LINE = `Claude Code's sandbox needs a user namespace with capabilities inside bubblewrap, and this computer's AppArmor withholds them. See ${NESTED_USERNS_GUIDE_URL}`;

/** The arguments of the bwrap trial: `--ro-bind / /` first, so the --dev, --proc and --tmpfs mounts sit on top of it. */
export function bwrapTrialArgs({ hidden, nonce: value, marker, outside, visible, tmpfsFile }) {
  return ["--unshare-all", "--die-with-parent", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", hidden, "--", "/bin/sh", "-c", BWRAP_TRIAL_SCRIPT, "sh", value, marker, outside, visible, tmpfsFile];
}

/**
 * Proves `file` is a bubblewrap that sandboxes here (fresh-install side finding: `/bin/true`
 * recorded as bwrap used to pass, because only the exit status was read). It runs, once per binary,
 * `bwrap --unshare-all --die-with-parent --ro-bind / / --dev /dev --proc /proc --tmpfs <hidden> --
 * /bin/sh -c BWRAP_TRIAL_SCRIPT` and requires every answer: the command inside printed the trial's
 * nonce (it ran, in there), its shell is a low pid (a PID namespace of its own), a file under
 * <hidden> is gone while one beside it is still there (the mounts are the sandbox's), and a write
 * under the read-only root fails while one in the tmpfs works, neither reaching the host. Those are
 * all printed answers, which a fake that only prints them would pass, so the host looks too
 * (bwrapTrialRunner.mjs): while the command waits after its answers, the process that printed them
 * (bwrap's deepest descendant) must be in a pid, mnt, net and user namespace other than the
 * launcher's (/proc/<pid>/ns). `sha256`: the hash sandbox-tools.json records (the launcher's own
 * tools). null when it works, else why not, in words for the readiness row and `openbots tools
 * status`. Also needed where unprivileged user namespaces are off (sysctl, AppArmor): Claude would
 * accept such a bwrap and every sandboxed command would then fail. `runTrial`: tests.
 */
export function bwrapTrial(file, { runTrial = runBwrapTrial, sha256 = null, tmpdir = os.tmpdir(), now, sleep, policy, ownNamespaces = () => namespaceLinks("self") } = {}) {
  return cachedTrial("bwrap", file, sha256, () => {
    let dir;
    try {
      dir = trialDir("openbots-bwrap-trial-", tmpdir);
      const hidden = path.join(dir, "hidden");
      const readOnly = path.join(dir, "read-only");
      const visible = path.join(dir, "visible");
      for (const each of [hidden, readOnly, visible]) fs.mkdirSync(each);
      fs.writeFileSync(path.join(hidden, "marker"), "hidden inside the sandbox\n");
      fs.writeFileSync(path.join(visible, "marker"), "visible inside the sandbox\n");
      const expected = nonce();
      const outside = path.join(readOnly, "written");
      const tmpfsFile = path.join(hidden, "written");
      // What the host compares the sandboxed process with: without it, there is nothing to check.
      const own = ownNamespaces();
      const ownMissing = TRIAL_NAMESPACES.filter((name) => typeof own[name] !== "string");
      if (ownMissing.length > 0) return `the launcher can't read its own ${plural(ownMissing, "namespace")} (/proc/self/ns), so it can't check the sandbox from outside`;
      const result = runTrial({
        file,
        args: bwrapTrialArgs({ hidden, nonce: expected, marker: path.join(hidden, "marker"), outside, visible: path.join(visible, "marker"), tmpfsFile }),
        env: { PATH: "/usr/bin:/bin" },
        timeoutMs: TRIAL_TIMEOUT_MS,
        own,
      });
      if (result.overflow) return `the trial command printed more than ${TRIAL_OUTPUT_LIMIT / 1024} KiB, and was stopped: not a working bubblewrap`;
      if (result.error || result.timedOut || result.status !== 0) return failure(result);
      const lines = String(result.stdout ?? "").split("\n").map((line) => line.trim());
      if (!lines.includes(`openbots-sandbox-trial ${expected}`)) {
        return `${file} exited 0 but nothing ran inside it (the trial command printed ${lines.join("").length === 0 ? "nothing" : "something else"}): not a working bubblewrap`;
      }
      // Seen from the host, not printed: a process holding the trial's own stdin and stdout is in namespaces of its own.
      const ns = result.ns;
      if (!ns) return "the command inside never got to the host's check (no ready line after its answers): not a working bubblewrap";
      if (!ns.pipes?.stdin || !ns.pipes?.stdout) return "the host could not see the trial's stdin and stdout on the bwrap process it started: not a working bubblewrap";
      if (ns.holders === 0) return `no process under it held the trial's stdin and stdout when the host looked (${ns.walked} looked at; a child with other stdio does not count): not a working bubblewrap`;
      if (ns.unreadable.length > 0) return `the host could not read the ${plural(ns.unreadable, "namespace")} of the process that answered (pid ${ns.pid}, gone already?): not a working bubblewrap`;
      if (ns.same.length === 1 && ns.same[0] === "user") {
        return `the process that answered (pid ${ns.pid}) has pid, mount and network namespaces of its own but not a user namespace: user namespaces are unavailable on this computer, and the Bots' sandbox needs them`;
      }
      if (ns.same.length > 0) {
        return `the process that answered (pid ${ns.pid}) is in the launcher's own ${plural(ns.same, "namespace")}${ns.same.length === TRIAL_NAMESPACES.length ? ", seen from the host (it ran unsandboxed, or only printed the answers)" : ", seen from the host"}: not sandboxed`;
      }
      const pid = Number(/^pid (\d+)$/.exec(lines.find((line) => line.startsWith("pid ")) ?? "")?.[1]);
      if (!(pid > 0 && pid < 10)) return `the command inside ran as pid ${Number.isFinite(pid) ? pid : "?"}: no PID namespace of its own, so not sandboxed`;
      if (!lines.includes("bound-path-visible")) return "the trial could not see a file the sandbox binds (so it can't tell what it hides): not a working bubblewrap";
      if (!lines.includes("hidden-path-hidden")) return "a path the sandbox hides (--tmpfs) was readable inside it: no mount isolation";
      if (!lines.includes("tmpfs-write-allowed")) return "the trial could not write in its own tmpfs (so a refused write proves nothing): not a working bubblewrap";
      if (!lines.includes("outside-write-refused") || fs.existsSync(outside)) return "a write under the read-only root succeeded from inside it: no mount isolation";
      if (fs.existsSync(tmpfsFile)) return "a write in the sandbox's tmpfs reached the host: no mount isolation";
      if (lines.includes("nested-userns-refused")) return NESTED_USERNS_REFUSED;
      return null;
    } catch (error) {
      return `the trial could not run: ${error.message}`;
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }, { now, sleep, policy });
}

/**
 * The relay in the socat trial: a unix-socket listener writes what it receives to $OUT, a
 * connector sends $NONCE to it; both are $SOCAT. Waits up to ~2 s for each side, never longer. The
 * listener's output goes to /dev/null, so a stuck one can't hold the trial's pipe open (spawnSync
 * would wait for it); it is killed (then SIGKILLed) if it has not exited by then.
 */
export const SOCAT_TRIAL_SCRIPT = [
  '"$SOCAT" -u -T 3 UNIX-LISTEN:"$SOCK" CREATE:"$OUT" >/dev/null 2>&1 & listener=$!',
  'i=0; while [ ! -S "$SOCK" ] && kill -0 "$listener" 2>/dev/null && [ "$i" -lt 40 ]; do sleep 0.05; i=$((i+1)); done',
  'printf %s "$NONCE" | "$SOCAT" -u -T 3 STDIN UNIX-CONNECT:"$SOCK"; sent=$?',
  'i=0; while kill -0 "$listener" 2>/dev/null && [ "$i" -lt 40 ]; do sleep 0.05; i=$((i+1)); done',
  'if kill -0 "$listener" 2>/dev/null; then kill "$listener" 2>/dev/null; sleep 0.05; kill -9 "$listener" 2>/dev/null; fi; wait "$listener" 2>/dev/null',
  'exit "$sent"',
].join("\n");

/**
 * Proves `file` is a socat that relays (the sandbox's network proxy runs through it): once per
 * binary, a unix-socket relay between two runs of it must carry the trial's nonce byte for byte.
 * `sha256` as in bwrapTrial. null when it works, else why not.
 */
export function socatTrial(file, { run = spawnSync, sha256 = null, tmpdir = os.tmpdir() } = {}) {
  return cachedTrial("socat", file, sha256, () => {
    let dir;
    try {
      dir = trialDir("openbots-socat-trial-", tmpdir);
      const out = path.join(dir, "out");
      const expected = nonce();
      const result = run("/bin/sh", ["-c", SOCAT_TRIAL_SCRIPT], {
        timeout: TRIAL_TIMEOUT_MS,
        encoding: "utf8",
        stdio: ["ignore", "ignore", "pipe"],
        env: { PATH: "/usr/bin:/bin", SOCAT: file, SOCK: path.join(dir, "s"), OUT: out, NONCE: expected },
      });
      let got = null;
      try {
        got = fs.readFileSync(out, "utf8");
      } catch {
        got = null;
      }
      if (got === expected) return null;
      const why = result.error ? result.error.message : got === null ? "nothing arrived" : `${got.length} other byte(s) arrived`;
      return `${file} did not pass the trial's bytes through a unix-socket relay (${why}): not a working socat`;
    } catch (error) {
      return `the trial could not run: ${error.message}`;
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

/** What Claude Code runs every sandboxed command through on macOS (always this path, never a PATH lookup). */
export const SEATBELT_BINARY = "/usr/bin/sandbox-exec";

/**
 * What runs inside the Seatbelt trial. $1: a nonce; $2: a file the profile hides; $3: a file under
 * a folder it makes read-only; $4: a file that stays readable (the control for $2); $5: a file in a
 * writable folder (the control for $3), which gets the nonce and then whatever $2 held, if anything.
 */
export const SEATBELT_TRIAL_SCRIPT = [
  'printf "openbots-sandbox-trial %s\\n" "$1"',
  'if cat "$2" >/dev/null 2>&1; then echo hidden-path-visible; else echo hidden-path-hidden; fi',
  'if cat "$4" >/dev/null 2>&1; then echo bound-path-visible; else echo bound-path-missing; fi',
  'if (: > "$3") 2>/dev/null; then echo outside-write-allowed; else echo outside-write-refused; fi',
  'if (printf "%s\\n" "$1" > "$5") 2>/dev/null; then echo inside-write-allowed; else echo inside-write-refused; fi',
  'cat "$2" >> "$5" 2>/dev/null || :',
].join("\n");

/** A Seatbelt profile string literal: SBPL strings take backslash escapes. */
const sbplString = (value) => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** The trial's profile: everything allowed but reads under `hidden` and writes under `readOnly` (real paths: Seatbelt matches those). */
export function seatbeltTrialProfile({ hidden, readOnly }) {
  return ["(version 1)", "(allow default)", `(deny file-read* (subpath ${sbplString(hidden)}))`, `(deny file-write* (subpath ${sbplString(readOnly)}))`].join("\n");
}

/**
 * Proves Seatbelt sandboxes a command here, the way Claude Code uses it on macOS: once per
 * sandbox-exec binary, `sandbox-exec -p <profile> /bin/sh -c SEATBELT_TRIAL_SCRIPT` with a profile
 * that hides one folder and makes another read-only. It requires every answer: the command printed
 * the trial's nonce, a file in the hidden folder could not be read while one beside it could, a write
 * in the read-only folder failed while one in a writable folder worked. The host checks the files
 * too, not only what was printed: the write in the writable folder is there, holding the nonce and
 * nothing from the hidden file, and the read-only folder stays empty. `file` must be root's and
 * writable by nobody else. null when it works, else why not, in words for readiness and `openbots
 * setup`. `run`: tests.
 */
export function seatbeltTrial(file = SEATBELT_BINARY, { run = spawnSync, tmpdir = os.tmpdir(), now, sleep, policy } = {}) {
  const owner = ownershipProblem(file, { owner: "root", file: true });
  if (owner) return `${file} is ${owner}`;
  return cachedTrial("seatbelt", file, null, () => {
    let dir;
    try {
      dir = fs.realpathSync(trialDir("openbots-seatbelt-trial-", tmpdir));
      const hidden = path.join(dir, "hidden");
      const readOnly = path.join(dir, "read-only");
      const visible = path.join(dir, "visible");
      const writable = path.join(dir, "writable");
      for (const each of [hidden, readOnly, visible, writable]) fs.mkdirSync(each);
      const hiddenMark = `hidden inside the sandbox ${nonce()}`;
      fs.writeFileSync(path.join(hidden, "marker"), `${hiddenMark}\n`);
      fs.writeFileSync(path.join(visible, "marker"), "visible inside the sandbox\n");
      const expected = nonce();
      const outside = path.join(readOnly, "written");
      const inside = path.join(writable, "written");
      const result = run(file, ["-p", seatbeltTrialProfile({ hidden, readOnly }), "/bin/sh", "-c", SEATBELT_TRIAL_SCRIPT, "sh", expected, path.join(hidden, "marker"), outside, path.join(visible, "marker"), inside], {
        encoding: "utf8",
        timeout: TRIAL_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "pipe"],
        env: { PATH: "/usr/bin:/bin" },
      });
      if (result.error || result.status !== 0) {
        const why = result.error?.code === "ETIMEDOUT" ? `timed out after ${TRIAL_TIMEOUT_MS / 1000} s` : failure(result);
        return /Operation not permitted/i.test(why) ? `Seatbelt can't apply a profile here (${why}): is OpenBots itself running inside another sandbox?` : why;
      }
      const lines = String(result.stdout ?? "").split("\n").map((line) => line.trim());
      if (!lines.includes(`openbots-sandbox-trial ${expected}`)) return `${file} exited 0 but nothing ran inside it: not a working sandbox`;
      if (!lines.includes("bound-path-visible")) return "the trial could not read a file the profile allows (so a refused read proves nothing): not a working sandbox";
      if (!lines.includes("hidden-path-hidden")) return "a file the profile hides was readable inside it: no file isolation";
      if (!lines.includes("inside-write-allowed")) return "the trial could not write where the profile allows it (so a refused write proves nothing): not a working sandbox";
      if (!lines.includes("outside-write-refused") || fs.existsSync(outside)) return "a write the profile refuses succeeded from inside it: no file isolation";
      let wrote = null;
      try {
        wrote = fs.readFileSync(inside, "utf8");
      } catch {
        wrote = null;
      }
      if (wrote === null || !wrote.startsWith(`${expected}\n`)) return "the command inside said it wrote a file, but the host did not find it: not a working sandbox";
      if (wrote.includes(hiddenMark)) return "a file the profile hides reached the host through a write from inside it: no file isolation";
      return null;
    } catch (error) {
      return `the trial could not run: ${error.message}`;
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  }, { now, sleep, policy });
}

/** The sha256 sandbox-tools.json records for `file` when it is the launcher's own `binary` (in `toolsBin`), else null. */
export function recordedSha256(file, binary, toolsBin) {
  if (!file || !toolsBin || path.dirname(path.resolve(file)) !== path.resolve(toolsBin)) return null;
  const expected = readToolsManifest(toolsBin).manifest?.bin?.[binary]?.sha256;
  return typeof expected === "string" ? expected : null;
}

/**
 * `{ available, missing, binaries, toolsBin }` for Bot sessions: the binaries Claude would find
 * on the claude-bots instance's PATH (`botsPath`), and whether they work here: that bwrap
 * sandboxes a command (`bwrapTrial`) and that socat relays (`socatTrial`), the launcher's own
 * tools only with the hashes sandbox-tools.json records. `missing` names what is absent,
 * `bwrap (fails the sandbox trial: …)`, `socat (fails the relay trial: …)`, or `sandbox tools
 * changed: …` when the launcher's tools fail their check (fail closed, even with a system bwrap).
 * A recorded bwrap older than 0.12.0 (BWRAP_MIN_VERSION) is in `missing` as BWRAP_FLAW_MESSAGE,
 * so it is off their PATH, unless this computer's own bwrap is 0.12.0 or newer: then the Bots use
 * that one (the tools dir is off their PATH) and it is a `warnings` entry. The bwrap Claude Code
 * would run being older than 0.12.0, or not saying its version, is `missing` too
 * (oldClaudeBwrapProblem) and `refusedBwrap` (refusedClaudeBwrap): distributions patch old versions,
 * and the number can't tell, so it is not taken; the root-owned copy (sandboxFix) goes ahead of it.
 * macOS: the system's sandbox-exec, available when it passes `seatbeltTrial` (`macTrial`), else
 * `sandbox-exec (fails the sandbox trial: …)`; there is nothing to install.
 */
export function sandboxSupport({ platform = process.platform, env = process.env, toolsBin = null, trial = bwrapTrial, relayTrial = socatTrial, nodeBin, systemDirs, rootTools, ownership, versionOf = bwrapVersionText, macTrial = seatbeltTrial, pins } = {}) {
  if (platform === "darwin") {
    const problem = macTrial(SEATBELT_BINARY);
    return { available: problem === null, missing: problem === null ? [] : [`sandbox-exec (fails the sandbox trial: ${problem})`], warnings: [], binaries: { "sandbox-exec": SEATBELT_BINARY }, toolsBin: null };
  }
  if (platform !== "linux") return { available: false, missing: [`no sandbox support on ${platform}`], warnings: [], binaries: {}, toolsBin: null };
  const built = botsPath({ env, toolsBin, ...(nodeBin === undefined ? {} : { nodeBin }), ...(systemDirs === undefined ? {} : { systemDirs }), ...(rootTools === undefined ? {} : { rootTools }), ...(ownership === undefined ? {} : { ownership }) });
  const binaries = Object.fromEntries(SANDBOX_BINARIES.map((binary) => [binary, findOnPath(binary, built.value)]));
  const warnings = [];
  // The recorded bwrap is too old and off the PATH: what the one found instead says it is.
  const outdated = built.toolsOutdated;
  const systemVersion = outdated && binaries.bwrap ? versionOf(binaries.bwrap) : null;
  const systemNewEnough = systemVersion !== null && bwrapBelowFloor(systemVersion) === false;
  const toolsProblems = outdated && built.toolsProblems.length === 1 && systemNewEnough ? [] : built.toolsProblems;
  if (outdated && toolsProblems.length === 0) warnings.push(`${outdated}; meanwhile the Bots use this computer's own ${binaries.bwrap} (${systemVersion})`);
  const missing = [...toolsProblems.map((problem) => (problem === outdated ? problem : `sandbox tools changed: ${problem}`)), ...SANDBOX_BINARIES.filter((binary) => binaries[binary] === null)];
  // Claude Code's own stage refused inside the sandbox (NESTED_USERNS_REFUSED): the sandbox is on and
  // Claude refuses every command itself, so nothing runs unsandboxed; it is said loudly (setup, status,
  // the Sandbox row) without stopping the Bots, which still answer and use their apps.
  const trialProblem = (entry, problem) => (problem === NESTED_USERNS_REFUSED ? warnings : missing).push(entry);
  if (binaries.bwrap) {
    const problem = trial(binaries.bwrap, { sha256: recordedSha256(binaries.bwrap, "bwrap", built.toolsBin) });
    if (problem) trialProblem(`bwrap (fails the sandbox trial: ${problem})`, problem);
  }
  // Claude Code 2.1.352 and later run the first bwrap in a root-owned folder of their PATH ahead of
  // one in the person's own folders (claudeBwrap). When that is another binary, it is tried too:
  // it is what the Bots' commands would run in.
  const claude = claudeBwrap(built);
  const ahead = claude !== null && claude !== binaries.bwrap ? claude : null;
  // The one Claude Code would run is too old, or doesn't say how old it is: not offered at all, and
  // the Bots' settings deny their shell while it stands (botsRules.mjs managedRules).
  const refused = refusedClaudeBwrap(built, { versionOf, pins });
  if (refused !== null) missing.push(refused.recorded ? UNREAD_BWRAP_MESSAGE : oldClaudeBwrapProblem(refused.file, refused.version));
  if (ahead !== null) {
    const problem = trial(claude, { sha256: null });
    if (problem) trialProblem(`bwrap (fails the sandbox trial: ${claude}, which Claude Code runs ahead of OpenBots' own: ${problem})`, problem);
  }
  if (binaries.socat) {
    const problem = relayTrial(binaries.socat, { sha256: recordedSha256(binaries.socat, "socat", built.toolsBin) });
    if (problem) missing.push(`socat (fails the relay trial: ${problem})`);
  }
  return { available: missing.length === 0, missing, warnings, binaries, toolsBin: built.toolsBin, ...(ahead === null ? {} : { claudeBwrap: ahead }), ...(refused === null ? {} : { refusedBwrap: refused }) };
}

/**
 * The bwrap Claude Code 2.1.352 and later run for a Bot's commands, given the Bots' PATH (`built`,
 * botsPath): the first one in a folder botsPath took as root's (the AppArmor step's folder and the
 * system dirs), else null (then Claude runs the first one on the PATH, as before). Measured on
 * GitHub's runners with every bwrap process recorded: with OpenBots' tools dir (the person's) first
 * and /usr/bin/bwrap after it, 2.1.345 ran OpenBots' copy and 2.1.352 ran /usr/bin/bwrap; with the
 * AppArmor step's root-owned folder first, 2.1.352 ran that one; with no root-owned bwrap at all,
 * the tools dir's.
 */
export function claudeBwrap(built) {
  const rootDirs = (built?.entries ?? []).filter((entry) => entry.kind === "system").map((entry) => entry.dir);
  return findOnPath("bwrap", rootDirs.join(path.delimiter));
}

/**
 * The longest Bots temp root the sandbox works in, in bytes. Claude binds its sandbox's proxy
 * bridges as Unix sockets in its temp dir (`<TMPDIR>/claude-socks-<16 hex>.sock`, 35 bytes with the
 * slash), and a socket path has at most 107 (Linux `sun_path`, 108 with its NUL). Past it every
 * sandboxed command fails "Failed to create bridge sockets" (QA v0.5 bug 12: a home path over ~50
 * characters).
 */
export const BOT_TMP_MAX_BYTES = 107 - "/claude-socks-0123456789abcdef.sock".length;

/**
 * Why the Bots temp root `dir` is too long for the sandbox's sockets (one line), or null. `dev`: a
 * dev layout, whose root is OPEN_BOTS_DEV_DIR, not OPEN_BOTS_HOME. macOS: its `claude-<uid>` must
 * fit CLAUDE_UID_TMP_MAX_BYTES (paths.mjs botTmpRoot picks a short one by itself; this is the
 * backstop for a folder set by hand).
 */
export function botTmpTooLong(dir, { dev = false, platform = process.platform, uid = process.getuid?.() ?? 0 } = {}) {
  if (typeof dir !== "string" || dir === "") return null;
  const resolved = canonicalPath(dir);
  const fix = `give OpenBots a shorter folder (${dev ? "OPEN_BOTS_DEV_DIR" : "OPEN_BOTS_HOME"})`;
  if (platform === "darwin") {
    const bytes = Buffer.byteLength(path.join(resolved, `claude-${uid}`));
    return bytes <= CLAUDE_UID_TMP_MAX_BYTES ? null : `the Bots' temp folder ${resolved} is too long for Claude's sandbox (${bytes} bytes with claude-${uid}, at most ${CLAUDE_UID_TMP_MAX_BYTES}): ${fix}`;
  }
  if (platform !== "linux") return null;
  const bytes = Buffer.byteLength(resolved);
  if (bytes <= BOT_TMP_MAX_BYTES) return null;
  return `the Bots' temp folder ${resolved} is too long for the sandbox's sockets (${bytes} bytes, at most ${BOT_TMP_MAX_BYTES}): ${fix}`;
}

/** A trial's own words when its process ran out of time (bwrapTrial, seatbeltTrial, socatTrial): nothing is known to be missing or broken. */
const RAN_OUT = /^(?:timed out after \d+ s|the trial runner failed: .*\bETIMEDOUT\b.*|.* unix-socket relay \(.*\bETIMEDOUT\): not a working socat)$/;
const trialRanOut = (reason) => RAN_OUT.test(reason);
/** Whether every reason OpenBots' own tools weren't taken (toolsCli.mjs `trial-failed`, joined with "; ") is a trial that ran out of time. */
export const ranOutOfTime = (why) => typeof why === "string" && why.split("; ").every((reason) => trialRanOut(reason.replace(/^(?:bwrap|socat): /, "")));

/**
 * `<state>/tools/sandbox-check.json`: the last setup (or `tools install`) couldn't finish trying
 * OpenBots' own tools in time, so none are in place and a look at the Bots' PATH alone would call
 * them missing. Only words and the next step come from it; whether Bots' commands may run never does.
 */
export const SANDBOX_CHECK_FILE = "sandbox-check.json";
export function noteSandboxCheck(toolsDir, timedOut, { now = new Date() } = {}) {
  const file = path.join(toolsDir, SANDBOX_CHECK_FILE);
  if (!timedOut) return fs.rmSync(file, { force: true });
  fs.mkdirSync(toolsDir, { recursive: true });
  writeWhole(file, `${JSON.stringify({ timedOut: true, at: now.toISOString() })}\n`);
}
function lastCheckRanOut(toolsDir) {
  try {
    const file = path.join(toolsDir, SANDBOX_CHECK_FILE);
    const stat = fs.lstatSync(file);
    return stat.isFile() && stat.size <= 4096 && JSON.parse(fs.readFileSync(file, "utf8"))?.timedOut === true;
  } catch {
    return false;
  }
}

/** Whether all that keeps the sandbox off is a check that ran out of time (`support`: sandboxSupport's answer). */
function checkRanOut(support, toolsDir) {
  if (support.available || support.missing.length === 0) return false;
  const noted = lastCheckRanOut(toolsDir);
  return support.missing.every((entry) => {
    if (SANDBOX_BINARIES.includes(entry)) return noted;
    const reason = /^(?:bwrap|socat|sandbox-exec) \(fails the (?:sandbox|relay) trial: (.*)\)$/s.exec(entry)?.[1];
    return reason !== undefined && trialRanOut(reason.replace(/^.*, which Claude Code runs ahead of OpenBots' own: /, ""));
  });
}

/**
 * `sandboxSupport` for the launcher's paths (its tools dir on the bots PATH), unavailable when the
 * Bots temp root is too long for the sandbox's sockets (`botTmpTooLong`). `paths.sandboxTrials`
 * (`{ trial, relayTrial }`) is for in-process tests that need the sandbox "available" without
 * namespaces (the connectors tests); `controlPaths` never sets it.
 */
export function botsSandboxSupport(paths, options = {}) {
  const { fixOptions, ...rest } = options;
  const support = sandboxSupport({ ...(paths?.sandboxTrials ?? {}), ...rest, toolsBin: sandboxToolsBin(paths) });
  const tooLong = botTmpTooLong(paths?.botTmpDir, { dev: paths?.dev === true, platform: options.platform ?? process.platform, uid: paths?.uid });
  if (tooLong !== null) return { ...support, available: false, missing: [...support.missing, tooLong], fix: null };
  // The one step for AppArmor's user-namespace rule or an old bwrap (sandboxFix), when that is what stops it.
  const rootTools = rest.rootTools === null ? null : checkRootToolsDir(rest.rootTools?.dir ?? ROOT_TOOLS_DIR, rest.rootTools ?? {});
  const fix = sandboxFix(support, { platform: options.platform ?? process.platform, ...(rootTools ? { rootTools } : {}), script: appArmorScriptPath(paths), ...(fixOptions ?? {}) });
  // Said apart from a missing tool: only words and the next step, `available` stays false.
  const timedOut = fix === null && checkRanOut(support, paths?.toolsDir ?? "");
  return { ...support, fix, ...(timedOut ? { timedOut: true } : {}) };
}

/**
 * How the AppArmor step's command names its script: through `<state>/app/current` when that is
 * the copy running (an installed OpenBots: the same line after an update), else this file's own
 * path. `~` for the home folder, as people type it. When the paste-safe cleaning `status` applies
 * (homeRoots.mjs hideHomes, the cleaner's own step, never loosened) would rewrite that spelling (a
 * state folder in another account's home, or under a folder named `home` or `Users`: D106), the
 * state folder is named through the variable that put it there (`$OPEN_BOTS_HOME/app/...`, quoted
 * by sandboxFix), which the cleaning leaves whole and which names no account. With no such
 * variable the path is printed as it is (and `status` shows it cleaned).
 */
export function appArmorScriptPath(paths, { script = APPARMOR_SETUP_SCRIPT, home = os.homedir(), env = process.env } = {}) {
  let shown = script;
  const root = paths?.toolsDir ? path.dirname(paths.toolsDir) : null;
  if (root) {
    const current = path.join(root, "app", "current", "src", "control", "apparmor", path.basename(script));
    try {
      if (fs.realpathSync(current) === fs.realpathSync(script)) shown = current;
    } catch {
      // not an installed copy: its own path
    }
  }
  const typed = home && (shown === home || shown.startsWith(`${home}${path.sep}`)) ? `~${shown.slice(home.length)}` : shown;
  if (hideHomes(typed, home ? [home] : []) === typed) return typed;
  if (root && shown.startsWith(`${root}${path.sep}`)) {
    const variable = ["OPEN_BOTS_HOME", "OPEN_BOTS_DEV_DIR"].find((name) => typeof env[name] === "string" && env[name] !== "" && path.resolve(env[name]) === path.resolve(root));
    if (variable) return `$${variable}${shown.slice(root.length)}`;
  }
  return typed;
}
