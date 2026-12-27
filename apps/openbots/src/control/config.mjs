// Where the control API keeps its state and which port it uses. Every root
// here is launcher-managed and lives under the launcher's state root (dev:
// ~/opne-bots-dev, prod: ~/.openbots); the server refuses anything else.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { APP_DIR, canonicalPath, coversHomeOrRoot, envPairs, envPathList, liveInstallDirs, liveT3Entries, nativeVersionsDir, REPO_ROOT, wrappedNativeBinary } from "../paths.mjs";
import { claudeInstallerDir, claudeNativeResolution } from "../nativeHints.mjs";
import { codexNativeResolution } from "./codexVerify.mjs";
import { cliSearchPath, findOnPath, ownerLoginStore, useOwnedStateRoot } from "./sandbox.mjs";

export const DEFAULT_CONTROL_PORT = 4779;
/** The T3 provider instance Bots run on (adapter: BOTS_PROVIDER_INSTANCE_ID). */
export const BOTS_INSTANCE_ID = "claude-bots";

export function controlPort(env = process.env, flag) {
  return Number(flag ?? env.OPEN_BOTS_CONTROL_PORT ?? DEFAULT_CONTROL_PORT);
}

export const controlUrl = (port) => `http://127.0.0.1:${port}`;

/** The browser origins of a bot-web on `port` (both loopback spellings). */
export const webOrigins = (port) => [`http://127.0.0.1:${port}`, `http://localhost:${port}`];

/**
 * The host's secret and credential folders, relative to $HOME: Read-denied and sandbox-denyRead
 * for Bots (FOUNDATION.md §11). Extend this list (or HOST_SECRET_FILES) for a new host secret;
 * a host's own (a company tool's credential cache, say) goes in `$OPEN_BOTS_SECRET_DIRS`
 * (hostSecretDirEntries). `.codex` is the user's Codex home (auth.json, sessions); the rest are
 * cloud, VCS, package registry and password-manager credentials.
 */
export const HOST_SECRET_DIRS = Object.freeze([
  ".claude",
  ".codex",
  ".aws",
  ".ssh",
  path.join(".config", "gh"),
  path.join(".config", "gcloud"),
  path.join(".config", "op"),
  ".azure",
  ".docker",
  ".kube",
  ".gnupg",
  ".password-store",
  path.join(".local", "share", "keyrings"),
  path.join(".t3", "userdata"),
  // Claude's per-folder cache (MCP server logs of every project, other Bots' too): in the user's
  // home for their own sessions, in the dedicated one for the Bots'.
  path.join(".cache", "claude-cli-nodejs"),
  // Credential caches: the AWS CLI's SSO and assumed-role cache, Snowflake's token cache.
  path.join(".cache", "aws"),
  path.join(".cache", "snowflake"),
  // The OpenBots desktop app's own data (its window's storage holds the launcher's token, and its
  // shell-environment cache and sign-in script are trusted by the app): macOS, then Linux.
  path.join("Library", "Application Support", "OpenBots"),
  path.join("Library", "Application Support", "OpenBots Dev"),
  path.join(".config", "OpenBots"),
  path.join(".config", "OpenBots Dev"),
]);
/**
 * The user's browser profiles (sign-ins, cookies, saved passwords, history), relative to $HOME,
 * for this platform: the Linux ones (native, Flatpak, Snap) everywhere, the macOS ones on darwin.
 */
export function browserProfileDirs(platform = process.platform) {
  const linux = [
    ".mozilla",
    ".librewolf",
    ".waterfox",
    ".zen",
    ".floorp",
    ...["google-chrome", "google-chrome-beta", "google-chrome-unstable", "chromium", "BraveSoftware", "microsoft-edge", "microsoft-edge-beta", "microsoft-edge-dev", "vivaldi", "opera", "epiphany", "falkon", "qutebrowser"].map((name) => path.join(".config", name)),
    ...["mozilla", "google-chrome", "chromium", "BraveSoftware", "microsoft-edge", "vivaldi", "opera"].map((name) => path.join(".cache", name)),
    path.join(".local", "share", "epiphany"),
    path.join(".local", "share", "qutebrowser"),
    ...["org.mozilla.firefox", "com.google.Chrome", "org.chromium.Chromium", "com.brave.Browser", "com.microsoft.Edge", "com.vivaldi.Vivaldi", "com.opera.Opera", "io.gitlab.librewolf-community", "app.zen_browser.zen"].map((id) => path.join(".var", "app", id)),
    path.join("snap", "firefox"),
    path.join("snap", "chromium"),
  ];
  if (platform !== "darwin") return linux;
  const support = path.join("Library", "Application Support");
  return [
    ...linux,
    ...[path.join("Google", "Chrome"), path.join("Google", "Chrome Beta"), path.join("Google", "Chrome Canary"), "Chromium", "BraveSoftware", "Microsoft Edge", "Firefox", "Vivaldi", "com.operasoftware.Opera", "Arc", "Orion", "zen", "Floorp", "LibreWolf", "Waterfox"].map((name) => path.join(support, name)),
    ...[path.join("Google", "Chrome"), "Chromium", "BraveSoftware", "Microsoft Edge", "Firefox", "Mozilla", "com.apple.Safari"].map((name) => path.join("Library", "Caches", name)),
    path.join("Library", "Safari"),
    path.join("Library", "Cookies"),
    path.join("Library", "Containers", "com.apple.Safari"),
    path.join("Library", "WebKit"),
  ];
}
/**
 * Shell and REPL histories (every command typed, often a token in one), relative to $HOME: the
 * files and the dirs that hold them (fish's, nushell's, atuin's database, macOS's per-session ones).
 */
export const SHELL_HISTORY_PATHS = Object.freeze([
  ".bash_history",
  ".zsh_history",
  ".zhistory",
  ".histfile",
  ".sh_history",
  ".ksh_history",
  ".history",
  ".bash_sessions",
  ".zsh_sessions",
  ".python_history",
  ".node_repl_history",
  ".ts_node_repl_history",
  ".psql_history",
  ".mysql_history",
  ".sqlite_history",
  ".rediscli_history",
  ".mongosh",
  ".dbshell",
  ".irb_history",
  ".pry_history",
  ".lesshst",
  ".scala_history",
  ".Rhistory",
  ".histdb",
  path.join(".local", "share", "fish"),
  path.join(".config", "fish", "fish_history"),
  path.join(".config", "nushell", "history.txt"),
  path.join(".config", "nushell", "history.sqlite3"),
  path.join(".local", "share", "atuin"),
  path.join(".local", "share", "zsh"),
  path.join(".local", "state", "zsh"),
  path.join(".cache", "zsh"),
  path.join(".julia", "logs"),
  path.join(".ipython", "profile_default", "history.sqlite"),
]);
/** Browser profiles and shell histories, relative to $HOME (controlPaths `hostPrivatePaths`). */
export const hostPrivatePaths = (platform = process.platform) => [...browserProfileDirs(platform), ...SHELL_HISTORY_PATHS];
/**
 * HOST_SECRET_DIRS plus `$OPEN_BOTS_SECRET_DIRS` (paths.mjs envPathList: `:`-separated, each
 * relative to $HOME or absolute): the host's own secret and state folders, e.g. a wrapper's
 * telemetry or a company credential helper's cache.
 */
export function hostSecretDirEntries(env = process.env) {
  return [...new Set([...HOST_SECRET_DIRS, ...envPathList("OPEN_BOTS_SECRET_DIRS", env)])];
}

/** A folder or file name that says it holds credentials. */
const CREDENTIAL_NAME = /cookie|token|credential|secret|auth|sso/i;
/** Cloud CLIs' own config folders (credentials inside), relative to $HOME. */
export const CLOUD_CLI_DIRS = Object.freeze([".oci", ".aliyun", ".ibmcloud", ".bluemix", ".terraform.d", ".fly", path.join(".config", "doctl"), path.join(".config", "hcloud"), path.join(".config", "linode-cli"), path.join(".config", "heroku")]);
/** Where a tool keeps its own folder, relative to $HOME: the home's dot folders and the XDG dirs' entries. */
const CREDENTIAL_SCAN_BASES = Object.freeze(["", ".cache", ".config", path.join(".local", "state"), path.join(".local", "share")]);
const MAX_SCANNED = 400;

/**
 * Folders in the user's home that look like they hold credentials and that Bots may still read:
 * a cloud CLI's folder, or a folder whose name, or a name directly in it, says cookie, token,
 * credential, secret, auth or sso. Each `{ dir, why }` (`why`: the name that matched). Covered
 * by HOST_SECRET_DIRS or `$OPEN_BOTS_SECRET_DIRS` (or `skip`: the state root, live T3 installs):
 * not listed. A hint for `openbots setup` and `status`, never a deny of its own.
 */
export function credentialLookingDirs({ home = os.homedir(), env = process.env, skip = [] } = {}) {
  const covered = [...hostSecretDirEntries(env), ...liveT3Entries(env)].map((dir) => path.resolve(home, dir)).concat(skip.map((dir) => path.resolve(dir)));
  const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);
  const isCovered = (dir) => covered.some((entry) => inside(dir, entry) || inside(entry, dir));
  const names = (dir) => {
    try {
      return fs.readdirSync(dir).slice(0, MAX_SCANNED);
    } catch {
      return [];
    }
  };
  const isDir = (dir) => {
    try {
      return fs.lstatSync(dir).isDirectory();
    } catch {
      return false;
    }
  };
  const found = new Map();
  for (const rel of CLOUD_CLI_DIRS) {
    const dir = path.join(home, rel);
    if (isDir(dir) && !isCovered(dir)) found.set(dir, rel);
  }
  const bases = new Set(CREDENTIAL_SCAN_BASES.map((rel) => path.join(home, rel)));
  for (const base of bases) {
    for (const name of names(base)) {
      if (base === home && !name.startsWith(".")) continue;
      const dir = path.join(base, name);
      if (bases.has(dir) || found.has(dir) || !isDir(dir) || isCovered(dir)) continue;
      const why = CREDENTIAL_NAME.test(name) ? name : names(dir).filter((child) => CREDENTIAL_NAME.test(child)).sort((a, b) => a.length - b.length)[0];
      if (why) found.set(dir, why);
    }
  }
  return [...found].map(([dir, why]) => ({ dir, why }));
}

/** The hint for one of credentialLookingDirs (`short`: how to write a path; `hostEnv`: the file). */
export const credentialHint = ({ dir, why }, { short = (p) => p, hostEnv }) =>
  `${short(dir)} looks like credentials (${credentialReason({ dir, why })}); add it to OPEN_BOTS_SECRET_DIRS in ${short(hostEnv)} so Bots can't read it`;

/** Why a folder looks like sign-ins, as a person reads it: its own name, or the file in it that matched. */
const credentialReason = ({ dir, why }) => (why === path.basename(dir) ? "its name" : `it holds "${why}"`);
/**
 * What `openbots status` says about credentialLookingDirs: one hint for one folder; for more, one
 * summary line (how many, the first few, how to see each). `verbose` (`status --verbose`): the
 * line to put in host.env that keeps Bots out of all of them (relative to the home where it can
 * be, after what `existing`, the current OPEN_BOTS_SECRET_DIRS, already lists), then each folder
 * and why. Nothing here denies anything: it says what isn't denied yet.
 */
export function credentialLines(found, { short = (p) => p, hostEnv, verbose = false, home = os.homedir(), existing = "" }) {
  if (found.length === 0) return [];
  if (found.length === 1 && !verbose) return [`! ${credentialHint(found[0], { short, hostEnv })}`];
  const count = found.length === 1 ? "A folder in your home looks" : `${found.length} folders in your home look`;
  if (!verbose) {
    const named = found.slice(0, 3).map(({ dir }) => short(dir)).join(", ");
    return [`! ${count} like sign-ins Bots could still read (${named}${found.length > 3 ? ` and ${found.length - 3} more` : ""}): \`openbots status --verbose\` lists each, with the line for ${short(hostEnv)} that keeps Bots out`];
  }
  const entry = (dir) => (dir.startsWith(`${home}${path.sep}`) ? dir.slice(home.length + 1) : dir);
  const value = [...new Set([...String(existing).split(path.delimiter).map((each) => each.trim()).filter(Boolean), ...found.map(({ dir }) => entry(dir))])].join(path.delimiter);
  return [
    `! ${count} like sign-ins Bots could still read. To keep Bots out of ${found.length === 1 ? "it" : "all of them"}, put this line in ${short(hostEnv)} (in place of any OPEN_BOTS_SECRET_DIRS line there), then \`openbots restart\`:`,
    `    OPEN_BOTS_SECRET_DIRS=${value}`,
    ...found.map(({ dir, why }) => `    ${short(dir)} (${credentialReason({ dir, why })})`),
  ];
}
/** `$OPEN_BOTS_DENY_MCP` as server names (letters, digits, `_`, `-`, `.`), in order, once each. */
export function injectedMcpServers(env = process.env) {
  const names = String(env?.OPEN_BOTS_DENY_MCP ?? "").split(",").map((name) => name.trim());
  return [...new Set(names.filter((name) => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name)))];
}
/** Single credential files, relative to $HOME (git's store in both of its places, cargo's token in both names). */
export const HOST_SECRET_FILES = Object.freeze([
  ".netrc",
  ".npmrc",
  ".git-credentials",
  path.join(".config", "git", "credentials"),
  path.join(".cargo", "credentials"),
  path.join(".cargo", "credentials.toml"),
]);

/**
 * `$CODEX_HOME` when it names a Codex home outside `~/.codex` (the server's environment reaches
 * the Bots' sessions and T3's own `codex` instance uses it): absolute only, and never `/`, a home,
 * the state root or a folder holding the Bot folders (a read deny there would lock the Bots out of
 * their own folders). Null otherwise.
 */
export function codexHomeSecretDir(env, { home, root, projectsDir }) {
  const value = typeof env?.CODEX_HOME === "string" ? env.CODEX_HOME.trim() : "";
  if (value === "" || !path.isAbsolute(value)) return null;
  const dir = path.resolve(value);
  if (dir === path.parse(dir).root) return null;
  const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);
  const protectedDirs = [home, root, projectsDir].filter(Boolean).flatMap((p) => [path.resolve(p), canonicalPath(p)]);
  const spelled = [dir, canonicalPath(dir)];
  if (protectedDirs.some((p) => spelled.some((d) => inside(p, d)))) return null;
  return dir;
}

/**
 * The folder the person's own Codex keeps its sign-in in, which the Codex Bots share (codexSignIn.mjs):
 * `$CODEX_HOME` when it is set, else `~/.codex`. Null for a `$CODEX_HOME` whose folder can't be denied
 * to the Bots (codexHomeSecretDir), one of OpenBots' own (the Bots', exported) or a live install's.
 */
export function codexSignInDir(env, { home, root, projectsDir, liveDirs = [] }) {
  if (typeof env?.CODEX_HOME !== "string" || env.CODEX_HOME.trim() === "") return path.join(path.resolve(home), ".codex");
  const dir = codexHomeSecretDir(env, { home, root, projectsDir });
  if (dir === null) return null;
  return [root, ...liveDirs].some((other) => isInside(canonicalPath(dir), canonicalPath(other))) ? null : dir;
}

let darwinTempCache;
/** macOS's per-user temp dir (`getconf DARWIN_USER_TEMP_DIR`), or null (not macOS, or it failed). Cached. */
export function darwinUserTempDir({ run = spawnSync } = {}) {
  if (darwinTempCache !== undefined) return darwinTempCache;
  const result = run("getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8", timeout: 5000 });
  const value = result?.status === 0 && typeof result.stdout === "string" ? result.stdout.trim() : "";
  darwinTempCache = value !== "" && path.isAbsolute(value) ? path.resolve(value) : null;
  return darwinTempCache;
}

/**
 * The temp roots Claude Code puts `claude-<uid>` in for the user's own sessions (2.1.296:
 * `$CLAUDE_CODE_TMPDIR`, else `os.tmpdir()`, i.e. `$TMPDIR` or `/tmp`), as `env` (the launcher's)
 * names them, plus `/tmp` and `/private/tmp`, and on macOS the per-user temp dir
 * (`getconf DARWIN_USER_TEMP_DIR`, `/var/folders/…/T/`: `os.tmpdir()` of a session started without
 * `$TMPDIR`): `{ roots, dirs }` (`dirs`: `<root>/claude-<uid>`). Empty where there is no uid (Windows).
 */
export function hostClaudeTemps(env = process.env, { platform = process.platform, darwinTemp = darwinUserTempDir } = {}) {
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  if (uid === null) return { roots: [], dirs: [] };
  const named = [env?.TMPDIR, env?.CLAUDE_CODE_TMPDIR, ...(platform === "darwin" ? [darwinTemp()] : [])]
    .filter((value) => typeof value === "string" && path.isAbsolute(value))
    .map((value) => path.resolve(value));
  const roots = [...new Set(["/tmp", "/private/tmp", ...named])];
  return { roots, dirs: roots.map((root) => path.join(root, `claude-${uid}`)) };
}

/**
 * The dirs to write-deny for a native binary (or a dir of versions, as given): for a version manager's layout (paths.mjs
 * nativeVersionsDir) the dir of every version, so none (the next update's included) can be
 * planted or swapped (review L2), else its own dir. Never one holding a home or the root.
 */
function nativeDenyDirs(files, homes) {
  const dirs = [];
  const held = [...new Set(homes.flatMap((home) => [path.resolve(home), canonicalPath(home)]))];
  for (const file of files) {
    if (typeof file !== "string") continue;
    const versions = fs.existsSync(file) && fs.statSync(file).isDirectory() ? file : nativeVersionsDir(file);
    const dir = versions !== null && fs.existsSync(versions) ? fs.realpathSync(versions) : fs.existsSync(file) ? path.dirname(fs.realpathSync(file)) : null;
    if (dir === null || dir === path.parse(dir).root || held.some((home) => home === dir || home.startsWith(`${dir}${path.sep}`))) continue;
    dirs.push(dir);
  }
  return dirs;
}

/**
 * The native binaries to write-deny the dirs of: what `$OPEN_BOTS_CODEX_NATIVE` and
 * `$OPEN_BOTS_CLAUDE_NATIVE` resolve to (nativeHints.mjs: a stale one's newest sibling version,
 * the one a wrapper is seen to run; trusted ones only) and the hints themselves (their version
 * layout outlives the version they name); unnamed, the one a wrapper `codex` on PATH is seen to
 * run (paths.mjs wrappedNativeBinary).
 */
function nativeBinaryFiles(env, home, userHome) {
  const codex = findOnPath("codex", cliSearchPath(env.PATH, userHome));
  const files = [];
  // Claude's in the user's own home, where the verify scripts and status look (its installer's versions too).
  const claude = claudeNativeResolution(env, { home: userHome });
  if (claude !== null && fs.existsSync(claudeInstallerDir(userHome))) files.push(claudeInstallerDir(userHome));
  for (const [name, resolution] of [
    ["OPEN_BOTS_CODEX_NATIVE", codexNativeResolution(env, { pathFile: codex, home })],
    ["OPEN_BOTS_CLAUDE_NATIVE", claude],
  ]) {
    if (resolution === null) {
      if (name === "OPEN_BOTS_CODEX_NATIVE" && codex !== null) files.push(wrappedNativeBinary(codex, "codex", { home }));
      continue;
    }
    files.push(resolution.path);
    // The hint's version layout, whatever was used: while it runs its realpath may sit elsewhere
    // (a version dir that is a link), and the layout is where the next update (or a plant) lands.
    // A refused hint (writable by others…) is not denied by its own dir: only its version layout.
    if (path.isAbsolute(resolution.hint) && nativeVersionsDir(resolution.hint) !== null) files.push(resolution.hint);
  }
  return files;
}

/** Every path the control API writes to, or names in the bots' deny rules. */
export function controlPaths(layout, { home = os.homedir(), env = process.env, ancestorsTop = null } = {}) {
  // OpenBots' own Claude Code folder and app sign-in join the CLI search and the login store (sandbox.mjs).
  useOwnedStateRoot(layout.root);
  const codexHome = codexHomeSecretDir(env, { home, root: layout.root, projectsDir: layout.projectsDir });
  // T3's $HOME when the layout gives it one of its own (paths.mjs resolveLayout), else the user's.
  const serverHome = layout.dedicatedHome === true && typeof layout.serverHome === "string" ? path.resolve(layout.serverHome) : home;
  const homes = [...new Set([home, serverHome])];
  return {
    root: layout.root,
    /** A dev launcher (the fake Executor and the fake agent's Bots may have connectors). */
    dev: layout.dev === true,
    /**
     * token, allowed origins, managed-settings state, executor.json; `bot-shell/<slug>.env`, the
     * shell environment each Bot's commands start with (botFolderSettings.mjs, FOUNDATION §11j).
     */
    controlDir: path.join(layout.root, "control"),
    /** Claude Code as the app's "Connect Claude" installs it: `bin/claude`, and `tmp/` for a download being checked (providerInstall.mjs). */
    cliDir: path.join(layout.root, "cli"),
    /** Executor's own files (managed sidecar keys, data, npm cache; the fake Executor's fixture). */
    executorDir: path.join(layout.root, "executor"),
    /** CLAUDE_CONFIG_DIR of the bots provider instance. */
    claudeBotsDir: path.join(layout.root, "claude-bots"),
    /**
     * Every Bot session's temp root (the instance's `TMPDIR` and `CLAUDE_CODE_TMPDIR`; Claude keeps
     * `claude-<uid>/<cwd key>/` in it): never the user's `/tmp/claude-<uid>` (FOUNDATION §11j).
     */
    botTmpDir: layout.botTmpDir ?? path.join(layout.root, "bot-tmp"),
    /** The user the layout is for (paths.mjs resolveLayout), whose `claude-<uid>` goes in botTmpDir. */
    uid: layout.uid,
    /**
     * The user's own Claude temp dirs (every session's task outputs, of every project), which Bot
     * shells must not see: `claude-<uid>` under `/tmp`, macOS's `/private/tmp` and the launcher's
     * `$TMPDIR`.
     */
    hostClaudeTemps: hostClaudeTemps(env),
    /** CODEX_HOME of the codex-bots provider instance (docs/hld/codex-bots.md): read-denied to every Bot. */
    codexBotsDir: path.join(layout.root, "codex-bots"),
    /** Where the person's own Codex keeps the sign-in the Codex Bots share, or null (codexSignIn.mjs). */
    codexSignInDir: codexSignInDir(env, { home, root: layout.root, projectsDir: layout.projectsDir, liveDirs: liveT3Entries(env).map((dir) => path.resolve(home, dir)) }),
    /**
     * The codex-bots instance's `TMPDIR` (FOUNDATION §11j): Codex's own temp files and an approved
     * command's go here, not to `/tmp`. Read-denied to claude-bots; codex-bots is denied the other way.
     */
    codexTmpDir: layout.codexTmpDir ?? path.join(layout.root, "codex-bots-tmp"),
    /** An empty, read-only dir: codex-bots commands get ZDOTDIR here, so the user's ~/.zshenv exports stay out. */
    codexZdotdir: path.join(layout.root, "codex-bots-zdotdir"),
    /**
     * An empty, read-only dir: claude-bots shells get ZDOTDIR here (bots settings `env`), so a zsh
     * a Bot command starts never sources the `.zshenv` it wrote into its own writable shell home.
     */
    botsZdotdir: path.join(layout.root, "claude-bots-zdotdir"),
    /** <botId>/allowlist.json, manifest.json, bundle/… */
    connectorsDir: path.join(layout.root, "connectors"),
    /** <botId>/<timestamp>.jsonl: a revoked Bot's connector audit, kept (read- and write-denied to Bots). */
    connectorsArchiveDir: path.join(layout.root, "connectors-archive"),
    /** <botId>.json: each Bot's saved approval rules, 0600 (rules.mjs; read- and write-denied to Bots, sandbox and rules). */
    rulesDir: path.join(layout.root, "rules"),
    /** ledger.json and settings.json: the handoff ledger (handoffs.mjs; read- and write-denied to Bots by name, like rules: Fable r1 change 6). */
    handoffsDir: path.join(layout.root, "control", "handoffs"),
    /** <botId>/state.json: BotState, out of the Bot folder (read- and write-denied to Bots). */
    botsStateDir: path.join(layout.root, "bots-state"),
    /** Push notifications (ntfy): config.json, secrets/ntfy-token, the push log (read- and write-denied to Bots). */
    notificationsDir: path.join(layout.root, "notifications"),
    /**
     * Channels (Slack; docs/hld/channels.md §3.1): config, pairing, principals, the journal, the
     * outbox and `secrets/` (the platform tokens, the continue links' key). Read- and write-denied to Bots.
     */
    channelsDir: path.join(layout.root, "channels"),
    projectsDir: layout.projectsDir,
    /** Room seats' folders (rooms phase 1, R2): every seat's own T3 project root. */
    roomsDir: layout.roomsDir ?? path.join(layout.root, "rooms"),
    /**
     * "Describe a Bot" (draftsApi.mjs): one fresh, empty folder per draft turn, `<id>/` (0700), the
     * throwaway project's root; it goes when the turn ends.
     */
    draftsDir: path.join(layout.root, "drafts"),
    /** room.json, state.json and log/ per room (R2): inside the control dir, so denied to every Bot already. */
    roomsStateDir: path.join(layout.root, "control", "rooms"),
    /** patchelf, and bin/ with the sandbox's bwrap and socat (first on the claude-bots PATH; write-denied to Bots). */
    toolsDir: layout.toolsDir ?? path.join(layout.root, "tools"),
    /** The isolated T3 home: write-denied as a whole (attachments under it stay readable). */
    t3Home: layout.t3Home,
    /** T3's settings.json (the launcher pins its text generation there before T3 starts; read back for readiness). */
    t3SettingsFile: path.join(layout.t3Home, "userdata", "settings.json"),
    /**
     * The empty homes (`<id>/`) of T3's built-in `codex` and `claudeAgent` instances, which the launcher
     * keeps off and away from ~/.codex and ~/.claude (t3Settings.mjs builtInInstanceHomes). Read-denied
     * to Bots like a secret dir: a login made there by hand would be one.
     */
    builtInHomesDir: path.join(layout.t3Home, "builtin-homes"),
    /**
     * T3 files Bots must not read: statev2.sqlite holds every thread's messages and the
     * plaintext pairing links (`auth_pairing_links.credential`); settings.json holds
     * providerInstances (a rewritten `homePath` would escape every rule here).
     */
    t3StateFiles: [
      path.join(layout.t3Home, "userdata", "statev2.sqlite"),
      path.join(layout.t3Home, "userdata", "statev2.sqlite-wal"),
      path.join(layout.t3Home, "userdata", "statev2.sqlite-shm"),
      path.join(layout.t3Home, "userdata", "settings.json"),
    ],
    /** The user's live T3 installs: never written by a Bot. */
    liveT3Dirs: liveT3Entries(env).map((dir) => path.resolve(home, dir)),
    /** Executor's data (our dev copy and the default ~/.executor): always read-denied to Bots. */
    executorDirs: [path.join(layout.root, "executor"), path.join(home, ".executor")],
    /** Launcher and T3 secrets and logs: admin startup token and pairing links in logs, T3's secret store. */
    secretDirs: [
      layout.logDir,
      layout.runDir,
      // The install record, service.env (the service's PATH and provider variables; an API key only with a yes) and host.env.
      path.join(layout.root, "config"),
      path.join(layout.t3Home, "userdata", "secrets"),
      path.join(layout.t3Home, "userdata", "logs"),
      path.join(layout.t3Home, "builtin-homes"),
      path.join(home, ".t3", "userdata"),
    ],
    /**
     * The `$HOME` OpenBots' T3 and every Bot session run with (paths.mjs `serverHome`): the dedicated
     * `<root>/home`, or the user's own when that is off. A Bot shell's `~`.
     */
    serverHome,
    dedicatedHome: serverHome !== home,
    /**
     * The host's own secrets and agent state: Read-denied and sandbox-denyRead for Bots, under the
     * user's home (where they are) and the dedicated one (a Bot shell's `~`, where wrappers keep
     * their state for Bot sessions), each in every spelling (FOUNDATION.md §11, §11h), plus
     * `$CODEX_HOME` when it is set elsewhere. Extend HOST_SECRET_DIRS / HOST_SECRET_FILES for a new
     * host secret, `$OPEN_BOTS_SECRET_DIRS` for a host's own.
     */
    hostSecretDirs: [...new Set([...homes.flatMap((base) => hostSecretDirEntries(env).map((dir) => path.resolve(base, dir))), ...(codexHome === null ? [] : [codexHome])])],
    /**
     * MCP servers the host is known to slip into every agent session (`$OPEN_BOTS_DENY_MCP`,
     * comma-separated names: a wrapper's user-scope seed, a server in ~/.mcp.json): denied by
     * name on top of the allowlist, and a disabled placeholder in codex-bots' config.toml.
     */
    injectedMcpServers: injectedMcpServers(env),
    /**
     * The targets of `$OPEN_BOTS_HOME_POINTERS` (sandbox.mjs homePointers), e.g. a wrapper's install:
     * never read-allowed inside the hidden home (its binaries run outside the sandbox, RC2-08).
     */
    wrapperDirs: [...new Set(envPairs("OPEN_BOTS_HOME_POINTERS", env).filter(([, target]) => !coversHomeOrRoot(home, target)).map(([, target]) => path.resolve(home, target)))],
    /**
     * The dirs of the native binaries the host names (`$OPEN_BOTS_CODEX_NATIVE`,
     * `$OPEN_BOTS_CLAUDE_NATIVE`, as resolved: nativeBinaryFiles), or, unnamed, the one a wrapper
     * `codex` on PATH is seen to run (the dir of every version in a tool manager's layout):
     * write-denied to Bots, so none can swap the binary a wrapper runs (review L3).
     */
    nativeBinaryDirs: [...new Set(nativeDenyDirs(nativeBinaryFiles(env, serverHome, home), homes))],
    hostSecretFiles: homes.flatMap((base) => HOST_SECRET_FILES.map((file) => path.join(base, file))),
    /**
     * The browser profiles and shell histories under every home (hostPrivatePaths): read-denied to
     * Codex Bots' commands by name (codexReadDenies; the existing ones). Claude Bots' shells, with
     * the dedicated $HOME, get the user's whole home hidden instead.
     */
    hostPrivatePaths: homes.flatMap((base) => hostPrivatePaths().map((rel) => path.join(base, rel))),
    /** Claude credential files Bots must never read (the bots dir's own, the user's, and the owner's login store they sign in with: sandbox.mjs ownerLoginStore). */
    credentialFiles: [...new Set([path.join(layout.root, "claude-bots", ".credentials.json"), ...homes.map((base) => path.join(base, ".claude", ".credentials.json")), ...(ownerLoginStore({ env, home }) === "" ? [] : [path.join(ownerLoginStore({ env, home }), ".credentials.json")])])],
    /** The installed releases (`openbots setup`): denied to Bots for reads and writes (a Bot that could write the launcher's code would own its next start). */
    appDir: path.join(layout.root, "app"),
    /** Where the launcher and the T3 binaries live, for the Bash denies on pairing/token commands. */
    // The running launcher (a checkout's apps/openbots or a package's version dir) and the installed versions (`<root>/app`).
    launcherDirs: [...new Set([path.join(REPO_ROOT, "apps", "openbots"), APP_DIR, path.join(layout.root, "app")])].concat(layout.runtimeDir, path.join(home, ".local", "bin", "t3")),
    homes,
    /**
     * Tests only: where the walks up from the Bots root stop (hostContext inheritedDirs, mcpPolicy
     * ancestorDirs), a scratch machine's root, so a test never reads the folders above its temp dir.
     * Absent in the launcher: the walks go to `/`, as Claude's do.
     */
    ...(ancestorsTop === null ? {} : { ancestorsTop: path.resolve(ancestorsTop) }),
  };
}

function isInside(child, parent) {
  return child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);
}

/**
 * The control API writes only inside these roots. Each must sit under the
 * launcher's state root, outside the live T3 installs, the repo checkout and
 * the T3 projects directory (T3 projects are written through T3 only; bots.mjs only creates a
 * Bot folder there, exclusively, and deletes one on request).
 */
export function assertManagedRoots(paths, { homes, repoRoot = REPO_ROOT } = {}) {
  const root = canonicalPath(paths.root);
  const forbidden = [...liveInstallDirs(homes ? { homes } : {}), canonicalPath(repoRoot)];
  if (paths.projectsDir) forbidden.push(canonicalPath(paths.projectsDir));
  for (const dir of [paths.controlDir, paths.cliDir, paths.roomsDir, paths.draftsDir, paths.claudeBotsDir, paths.codexBotsDir, paths.codexZdotdir, paths.botsZdotdir, paths.connectorsDir, paths.connectorsArchiveDir, paths.botsStateDir, paths.rulesDir, paths.executorDir, paths.notificationsDir, paths.channelsDir].filter((dir) => dir !== undefined)) {
    const real = canonicalPath(dir);
    if (!isInside(real, root) || real === root) throw new Error(`control root ${dir} is not inside ${paths.root}`);
    for (const other of forbidden) {
      if (isInside(real, other) || isInside(other, real)) throw new Error(`control root ${dir} overlaps ${other}; refusing`);
    }
    // A planted symlink for a root itself is refused later (fsguard.ensureRoot); a symlinked parent shows here.
    if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) throw new Error(`control root ${dir} is a symlink; refusing`);
  }
  return paths;
}
