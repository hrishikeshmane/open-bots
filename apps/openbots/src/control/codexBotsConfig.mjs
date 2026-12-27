// The codex-bots provider instance's CODEX_HOME and its config.toml (docs/hld/codex-bots.md §5,
// Fable round 1). Bots on Codex run on T3 instance `codex-bots` (driver `codex`) whose
// CODEX_HOME is <state>/codex-bots, never ~/.codex. The launcher owns this file: every ensure
// renders the managed keys from the launcher's paths and keeps only an allowlist of keys others
// write (a wrapper's model provider and telemetry, Codex's own UI notes). Anything
// else is dropped and reported.
//
// What binds where (measured on Codex 0.162.1, docs/hld/codex-bots.md §4):
//   - T3 sends approvalPolicy "untrusted", sandboxPolicy readOnly and approvalsReviewer "user" on
//     every Supervised turn; the file's approval keys are the backstop.
//   - Under that turn policy only the permission profile's `deny` entries carry over: they are
//     the read-secret story, each in its RESOLVED spelling (a symlinked spelling stops bwrap from
//     starting any command).
//   - A wrapper around `codex` may re-force `shell_environment_policy.inherit = "all"` and
//     `[otel] log_user_prompt = true` on every start; the env filters and the instance's launch
//     args (`-c otel.log_user_prompt=false`) win.
import { holdsOnlyEmpty } from "./botFolderSettings.mjs";
import { childAnswer } from "./childAnswer.mjs";
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { canonicalPath, isShebangScript, wrappedNativeBinary } from "../paths.mjs";
import { botFolderPaths, botFolderTempDirs, projectsTempDir } from "./bots.mjs";
import { PERSONA_FILES, PROTECTED_DIRS, T3_ALLOWED_TOOLS, T3_ASK_TOOLS, T3_DENIED_TOOLS, T3_GUARDED_TOOLS } from "./botsPolicy.mjs";
import { codexLogin, codexSignInPresent, shareCodexSignIn } from "./codexSignIn.mjs";
import { joinEntries, renderToml, splitToml, tomlString } from "./codexToml.mjs";
import { codexNativeNamed, codexNativeNote, codexNativeOverride, codexNativeResolution, codexRunEnvironment, codexVerifyCommand, codexVerifyStatus, codexVersionLine, codexVersionLineAsync, environmentDigest, installedCodexVersion, installedCodexVersionAsync, recordedCodexTooOld } from "./codexVerify.mjs";
import { executorDenyPaths } from "./executor.mjs";
import { ensureRoot, isPlaceholder, plainRootThere, readManaged, removeManaged, writeManaged, writeManagedAsync } from "./fsguard.mjs";
import { botsPath, findOnPath, homePointers, refusedCodexBwrap, refusedCodexBwrapProblem, refusedRecordedBwrap, sandboxToolsBin } from "./sandbox.mjs";
import { hasUrlCredentials, isSecretEnvName, providerExtraEnvironment } from "./sandboxProviderEnv.mjs";
import { serverEnv } from "../env.mjs";
import { requireKit } from "../kit.mjs";
import { redactLogLine } from "../logRedact.mjs";
import { readT3Settings } from "../t3Settings.mjs";
import { codexComputerServer, computerBotSteps, computerRoot, ensureComputerRoot } from "../computer/enable.mjs";
import { COMPUTER_SERVER } from "../computer/tools.mjs";

export const CODEX_BOTS_INSTANCE_ID = "codex-bots";
export const CODEX_CONFIG_FILE = "config.toml";
/** The permission profile every codex-bots session uses (`default_permissions`). */
export const CODEX_PERMISSION_PROFILE = "openbots";
/**
 * The instance's `launchArgs` (T3: `codex app-server <launchArgs>`): unknown config keys fail the
 * start instead of silently weakening a Bot, and the keys a wrapper may rewrite in config.toml
 * on every start are pinned above it (a CLI override beats every config layer): prompt logging
 * off, the approvals reviewer, no OTel export, and our permission profile: a config.toml without it
 * (deleted, and written new by Codex or by hand) is then refused, never run. A wrapper can point the exporters at the
 * user's own collector, which writes into the user's ~/.codex whatever CODEX_HOME is: a Bot's
 * tool calls do not belong in the user's Codex home (docs/hld/codex-bots.md §12).
 */
export const CODEX_LAUNCH_ARGS = `--strict-config -c otel.log_user_prompt=false -c 'otel.exporter="none"' -c 'otel.metrics_exporter="none"' -c 'otel.trace_exporter="none"' -c 'approvals_reviewer="user"' -c 'default_permissions="openbots"'`;
/** CODEX_LAUNCH_ARGS as T3's tokenizer splits it (the adapter's test checks it with T3's own `tokenizeCliArgs`). */
export const CODEX_LAUNCH_ARGV = Object.freeze(["--strict-config", "-c", "otel.log_user_prompt=false", "-c", "otel.exporter=\"none\"", "-c", "otel.metrics_exporter=\"none\"", "-c", "otel.trace_exporter=\"none\"", "-c", "approvals_reviewer=\"user\"", "-c", "default_permissions=\"openbots\""]);
/** The launch args' telemetry pins (prompt logging and every exporter off), as `-c` pairs for other codex commands. */
export const CODEX_OTEL_ARGV = Object.freeze(CODEX_LAUNCH_ARGV.flatMap((arg, index, all) => (arg === "-c" && all[index + 1]?.startsWith("otel.") ? [arg, all[index + 1]] : [])));
/**
 * Every name of the instance's T3 `environment` the launcher manages: PATH, with the dedicated
 * `$HOME` the pointers to the user's AWS profiles (sandbox.mjs `homePointers`), and TMPDIR
 * (`<state>/codex-bots-tmp`, FOUNDATION §11j); the names of `$OPEN_BOTS_HOME_POINTERS` and
 * `$OPEN_BOTS_PROVIDER_ENV` too, while it sends them. The adapter's MANAGED_CODEX_ENVIRONMENT
 * lists the same (a test checks).
 */
export const CODEX_MANAGED_ENV_NAMES = Object.freeze(["PATH", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE", "TMPDIR"]);

const STATE_FILE = "codex-bots-config.state.json";
/** A placeholder transport for T3's own server: T3 supplies the real URL and bearer per thread. */
export const T3_MCP_PLACEHOLDER_URL = "http://127.0.0.1:9/mcp";
/** The second name T3 registers its server under for Codex, for the tools it calls outside Code Mode. */
export const T3_CODEX_DIRECT_SERVER = "t3-code-direct";

const T3_PREFIX = "mcp__t3-code__";
const bare = (rule) => (rule.startsWith(T3_PREFIX) ? rule.slice(T3_PREFIX.length) : rule);
/**
 * Codex Bots keep their own T3 lists, never derived from claude-bots' allow and ask lists: Codex
 * has no hooks, so nothing the T3 guard opens for Claude Bots (t3Guard/index.mjs) reaches a Codex
 * Bot. None runs without a card. The environment read did, but with an `environmentId` it reads a
 * linked machine, and Codex's config can approve, ask about or withhold a tool, never refuse one
 * argument of it (docs/dev/provider-instances.md): so a Codex Bot isn't offered it.
 */
export const T3_CODEX_APPROVED_TOOLS = Object.freeze([]);
/** T3 tools that ask on a Codex Bot (the default `prompt`): none. */
export const T3_CODEX_ASK_TOOLS = Object.freeze([]);
/**
 * The only T3 tools a Codex Bot is offered (`enabled_tools`): the approved ones and the ones that
 * ask, none today (an empty list offers nothing: verify:codex-bots-offline m1). Anything else T3 defines, a tool a T3 bump adds included, is not offered at all (stricter
 * than claude-bots, where `test/t3Tools.test.mjs` has to classify every new tool first).
 */
export const T3_CODEX_ENABLED_TOOLS = Object.freeze([...T3_CODEX_APPROVED_TOOLS, ...T3_CODEX_ASK_TOOLS]);
/** Every other T3 tool claude-bots classifies, guarded ones included: removed from the session. */
export const T3_CODEX_DISABLED_TOOLS = Object.freeze(
  [...new Set([...T3_DENIED_TOOLS, ...T3_GUARDED_TOOLS, ...T3_ASK_TOOLS, ...T3_ALLOWED_TOOLS].map(bare))].filter((name) => !T3_CODEX_ENABLED_TOOLS.includes(name)),
);

/**
 * Codex features turned off for Bots (docs/hld/codex-bots.md §5.2 and Fable round 1 item 7):
 * the ChatGPT apps MCP (GHSA-gqqj-85qm-8qhf), plugins, hooks, self-driving (goals, subagents,
 * memories, local automation), browsers and computer use, extra permission requests.
 */
export const CODEX_FEATURES_OFF = Object.freeze([
  "apps",
  "plugins",
  "remote_plugin",
  "plugin_sharing",
  "tool_suggest",
  "skill_mcp_dependency_install",
  "hooks",
  "memories",
  "multi_agent",
  "multi_agent_v2",
  "goals",
  "in_app_local_automation",
  "browser_use",
  "browser_use_external",
  "browser_use_full_cdp_access",
  "computer_use",
  "in_app_browser",
  "image_generation",
  "realtime_conversation",
  "workspace_dependencies",
  "network_proxy",
  "guardian_approval",
  "guardian_reuse_parent_compaction",
  "exec_permission_approvals",
  "request_permissions_tool",
  "shell_snapshot",
  "daemon_auto_start",
]);

/** Env names commands never get (the default excludes already drop *KEY*, *SECRET*, *TOKEN*). */
export const CODEX_ENV_EXCLUDES = Object.freeze(["AWS_*", "OPEN_BOTS_*", "T3CODE_*", "CODEX_*", "CLAUDE_*", "ANTHROPIC_*", "OPENAI_*", "SSH_*", "DBUS_*", "GPG_*"]);

/** Names at a Bot folder's root that are read-only for its commands (persona and harness, the launcher's `.codex/`). */
export const CODEX_WORKSPACE_READ_ONLY = Object.freeze([...PERSONA_FILES, "AGENTS.override.md", ...PROTECTED_DIRS, ".codex"]);

/**
 * What Codex loads from a Bot folder by itself and a Bot must never have: project config, rules
 * and hooks (`.codex/`), repo skills and plugin marketplaces (`.agents/`), an instruction file
 * that beats AGENTS.md, and a git root. Any of them is a run blocker (codex_config_in_folder),
 * except the launcher's own `.codex/config.toml` (isManagedFolderConfig).
 */
export const CODEX_FOLDER_PLANTS = Object.freeze([".codex", ".agents", "AGENTS.override.md", ".git"]);

/**
 * The first line of the project config the launcher writes into each Bot folder
 * (`.codex/config.toml`). connectors-mcp's host check knows it too (host-check.ts).
 */
export const CODEX_FOLDER_CONFIG_HEADER = "# Managed by OpenBots (codex-bots): this Bot's commands can't read the other Bots' folders.";
const FOLDER_CONFIG_TABLE = `[permissions.${CODEX_PERMISSION_PROFILE}.filesystem]`;
const FOLDER_CONFIG_MAX_BYTES = 512 * 1024;
const FOLDER_DENY_MAX = 2000;
const FOLDER_DENY_LINE = /^"((?:[^"\\]|\\.)*)" = "deny"$/;

/**
 * What one Bot folder's commands are read-denied on top of the profile: every other entry of the
 * Bots folder that exists (other Bots' folders, a leftover, a file), in its resolved spelling.
 * Codex's denies beat every allow and T3's read-only turns keep only the denies, so the projects
 * dir can't be denied with the Bot's own folder let back in: its session would fail to load its own
 * AGENTS.md (measured on Codex 0.162 and 0.165). Codex merges a trusted folder's
 * `.codex/config.toml` over CODEX_HOME's, so each folder gets its own list there. Never a symlink
 * (its target could be a home) and never a placeholder file: only existing paths, so bwrap makes
 * no mount point (a Bot deleted since stays named in a loaded session, which can leave one: the
 * next create of that name removes it).
 */
export function folderReadDenies(folder, entries = deniableEntries(path.dirname(folder))) {
  const own = path.basename(folder);
  const denies = [];
  for (const { name, entry } of entries) {
    if (name === own) continue;
    denies.push(entry);
    if (denies.length >= FOLDER_DENY_MAX) break;
  }
  return denies;
}

/**
 * The entries of the Bots folder `dir` a folder's config may deny (resolved, sorted by name):
 * folderReadDenies' list before its own folder is left out. Read once for a pass over every
 * folder (they share it) instead of once for each.
 */
function deniableEntries(dir) {
  const root = canonicalPath(dir);
  let names = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const entries = [];
  for (const name of names.sort()) {
    const entry = path.join(root, name);
    let stat;
    try {
      stat = fs.lstatSync(entry);
    } catch {
      continue;
    }
    // A name TOML can't hold (a control character) stays readable rather than failing the file.
    if (stat.isSymbolicLink() || isPlaceholder(entry) || /[\u0000-\u001f\u007f]/.test(name)) continue;
    entries.push({ name, entry });
  }
  return entries;
}

/** deniableEntries for one pass: each Bots folder read once (by the dir as given). */
function deniableEntriesOnce() {
  const read = new Map();
  return (dir) => {
    if (!read.has(dir)) read.set(dir, deniableEntries(dir));
    return read.get(dir);
  };
}

/** The text of a Bot folder's `.codex/config.toml`: the header, then a deny per path. Pure. */
export function renderFolderConfig(denies) {
  return [CODEX_FOLDER_CONFIG_HEADER, "# Every ensure rewrites it. Any other file in .codex/, or any other line, stops this Bot on Codex.", FOLDER_CONFIG_TABLE, ...denies.map((entry) => `${tomlString(entry)} = "deny"`), ""].join("\n");
}

/**
 * Whether a Bot folder's `.codex/` is the launcher's own: a plain dir holding only a plain
 * `config.toml` that is the header and read denies of other entries of the Bots folder, nothing
 * else (a deny only takes away; and only next to the folder, so no session leaves a mount point
 * anywhere else). Anything else there is what Codex would load by itself: a run blocker.
 */
export function isManagedFolderConfig(folder) {
  const dir = path.join(folder, ".codex");
  try {
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
    const entries = fs.readdirSync(dir);
    if (entries.length !== 1 || entries[0] !== "config.toml") return false;
    const text = readManaged(dir, ["config.toml"], { maxBytes: FOLDER_CONFIG_MAX_BYTES })?.toString("utf8");
    if (text === undefined) return false;
    const lines = text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    if (lines[0] !== CODEX_FOLDER_CONFIG_HEADER) return false;
    const table = lines.findIndex((line) => !line.startsWith("#"));
    if (table < 0 || lines[table] !== FOLDER_CONFIG_TABLE) return false;
    const root = canonicalPath(path.dirname(folder));
    const own = path.basename(folder);
    return lines.slice(table + 1).every((line) => {
      const match = FOLDER_DENY_LINE.exec(line);
      if (match === null) return false;
      let entry;
      try {
        entry = JSON.parse(`"${match[1]}"`);
      } catch {
        return false;
      }
      const name = path.basename(entry);
      return path.dirname(entry) === root && name !== own && name !== "." && name !== ".." && name !== "" && !name.includes("/");
    });
  } catch {
    return false;
  }
}

/**
 * Writes each Bot folder's `.codex/config.toml` (folderReadDenies) where `.codex` is missing or
 * already the launcher's own; a folder holding another `.codex` is left alone (it is a run blocker).
 * Only when the text changes. Problems are returned, never thrown.
 */
export function ensureFolderConfigs(folders, { tempDirs } = {}) {
  const problems = [];
  const entriesOf = deniableEntriesOnce();
  for (const folder of folders) {
    const due = folderConfigDue(folder, problems, entriesOf);
    if (due === null) continue;
    try {
      // The temp file outside the folder: a scan meanwhile must see config.toml alone.
      writeManaged(due.dir, ["config.toml"], due.text, { mode: 0o600, ...(tempDirs === undefined ? {} : { tempDirs }) });
    } catch (error) {
      problems.push(folderConfigProblem(due.dir, error));
    }
  }
  return problems;
}

/** How long a pass over the Bot folders may hold the launcher's thread before it gives it back. */
const SLICE_MS = 4;
/** Resolves at once while the pass holds the thread for less than SLICE_MS since it last gave it back, else after a turn of it. */
function breather() {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < SLICE_MS) return;
    await new Promise((resolve) => setImmediate(resolve));
    since = performance.now();
  };
}

/** At most this many folder configs wait for the disk at once (each holds two open files meanwhile). */
const FOLDER_CONFIG_WRITES_AT_ONCE = 16;

/**
 * ensureFolderConfigs for the launcher: the same checks, folder by folder, on the thread; each
 * write's wait for the disk (its fsync) off it (writeManagedAsync), a few folders at a time. Every
 * file is on disk and renamed before this resolves, so the scan that follows sees them all.
 * Problems in folder order, as ensureFolderConfigs gives them.
 */
export async function ensureFolderConfigsAsync(folders, { tempDirs } = {}) {
  const found = [];
  const entriesOf = deniableEntriesOnce();
  // A few folders at a time: their checks on the thread, then their writes' waits off it, so
  // neither the checks of every folder nor every wait is one stretch on the thread (with nothing to
  // write there is no wait: the breather gives the thread back between two folders' checks).
  const breathe = breather();
  for (let at = 0; at < folders.length; at += FOLDER_CONFIG_WRITES_AT_ONCE) {
    const writes = [];
    for (const folder of folders.slice(at, at + FOLDER_CONFIG_WRITES_AT_ONCE)) {
      await breathe();
      const problems = [];
      found.push(problems);
      const due = folderConfigDue(folder, problems, entriesOf);
      if (due === null) continue;
      writes.push(
        writeManagedAsync(due.dir, ["config.toml"], due.text, { mode: 0o600, ...(tempDirs === undefined ? {} : { tempDirs }) }).catch((error) => {
          problems.push(folderConfigProblem(due.dir, error));
        }),
      );
    }
    await Promise.all(writes);
  }
  return found.flat();
}

/** What `folder`'s config.toml needs written (`{ dir, text }`, `.codex` made and checked), or null: nothing, or a problem pushed. */
function folderConfigDue(folder, problems, entriesOf) {
  const dir = path.join(folder, ".codex");
  try {
    // An empty 0444 file there is the mount point a `codex sandbox` run with a workspace write
    // leaves for its own .codex protection: nobody's config.
    if (isPlaceholder(dir)) fs.rmSync(dir, { force: true });
    let exists = true;
    try {
      fs.lstatSync(dir);
    } catch {
      exists = false;
    }
    if (exists && !isManagedFolderConfig(folder)) return null;
    const text = renderFolderConfig(folderReadDenies(folder, entriesOf(path.dirname(folder))));
    if (exists && readManaged(dir, ["config.toml"], { maxBytes: FOLDER_CONFIG_MAX_BYTES })?.toString("utf8") === text) return null;
    if (!exists) fs.mkdirSync(dir, { mode: 0o700 });
    ensureRoot(dir);
    return { dir, text };
  } catch (error) {
    problems.push(folderConfigProblem(dir, error));
    return null;
  }
}

const folderConfigProblem = (dir, error) => `could not write ${path.join(dir, "config.toml")} (the other Bots' folders stay readable to this Bot's commands): ${error.message}`;

/**
 * Top-level config keys (first segment) others may keep in config.toml: the provider and auth
 * the wrapper or the user set, and Codex's own UI notes. Every other foreign key is dropped.
 */
const KEPT_FOREIGN = new Set([
  "model",
  "model_provider",
  "model_providers",
  "model_reasoning_effort",
  "model_reasoning_summary",
  "model_verbosity",
  "model_context_window",
  "model_auto_compact_token_limit",
  "model_auto_compact_token_limit_scope",
  "model_post_turn_compact_threshold_percent",
  "review_model",
  "plan_mode_reasoning_effort",
  "service_tier",
  "oss_provider",
  "forced_login_method",
  "forced_chatgpt_workspace_id",
  "chatgpt_base_url",
  "openai_base_url",
  "otel",
  "tui",
  "notice",
  "hide_agent_reasoning",
  "show_raw_agent_reasoning",
  "personality",
  "file_opener",
  "disable_paste_burst",
  "suppress_unstable_features_warning",
  "tool_output_token_limit",
  "background_terminal_max_timeout",
  "mcp_oauth_credentials_store",
  "mcp_oauth_callback_port",
  "mcp_oauth_callback_url",
  "mcp_optional_startup_grace_ms",
  "windows",
]);

const unique = (values) => [...new Set(values)];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const within = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);

/**
 * The `codex` T3 will run for the instance: found on the built PATH. `wrapper`: it is not the
 * native binary `$OPEN_BOTS_CODEX_NATIVE` resolves to (the binary a wrapper around `codex` runs;
 * the setting is a hint: codexVerify.mjs codexNativeResolution). Unset,
 * a wrapper is one whose native binary can be seen without running it (paths.mjs
 * wrappedNativeBinary: a script's last `exec`, a tool manager's version dirs), and any `#!` script
 * (with no native binary when it can't be followed); anything else is taken as native. `native`: that binary, when found.
 */
export function resolveCodex(pathValue, { env = process.env, home = os.homedir() } = {}) {
  const file = findOnPath("codex", pathValue);
  if (file === null) return null;
  let real = file;
  try {
    real = fs.realpathSync(file);
  } catch {}
  if (codexNativeNamed(env)) {
    // A hint (codexVerify.mjs codexNativeResolution): stale, the newest sibling version or what the
    // wrapper runs. Nothing usable: still a wrapper, so the verify gate finds no native binary.
    const native = codexNativeOverride(env, { pathFile: file, home });
    return { path: file, realpath: real, wrapper: native !== real, home, ...(native !== null && native !== real ? { native } : {}) };
  }
  // `$HOME` in a wrapper script is the instance's (the dedicated one), as T3 runs it (review L3).
  const native = wrappedNativeBinary(file, "codex", { home });
  // A `#!` script is a wrapper even when what it runs can't be seen: no native binary, so the
  // verify gate reads unverified (set $OPEN_BOTS_CODEX_NATIVE), never the script's own bytes.
  return { path: file, realpath: real, wrapper: native !== null || isShebangScript(file), home, ...(native !== null ? { native } : {}) };
}


/**
 * The paths every codex-bots command is read-denied: the host's secrets (config.mjs), the user's
 * own Codex home, both Bots config dirs (CODEX_HOME holds auth.json and every Bot's sessions),
 * the launcher's state and logs, T3's secrets and state files, Executor. Each in its resolved
 * spelling, once. An entry that would cover a home, the state root, the Bot folders or the
 * running Codex is left out and reported (it would lock the Bots out of their own folders).
 * The other Bots' folders are denied per Bot folder instead (folderReadDenies): one profile
 * serves every Codex Bot, and a deny on its own folder would stop its session.
 */
export function codexReadDenies(paths, { executorPaths = { dirs: [], files: [] }, keep = [] } = {}) {
  const home = paths.homes?.[0] ?? os.homedir();
  const raw = [
    ...(paths.hostSecretDirs ?? []),
    // Every home: the user's and, with the dedicated $HOME, the one T3 and the Bots run with.
    ...(paths.homes ?? [home]).map((base) => path.join(base, ".codex")),
    // The dedicated home holds only what OpenBots' T3 and any wrappers put there: their caches and
    // state (a wrapper's credential cache included), all hidden.
    ...(typeof paths.serverHome === "string" && paths.serverHome !== home ? [path.join(paths.serverHome, ".cache"), path.join(paths.serverHome, ".local", "state")] : []),
    ...(paths.hostSecretFiles ?? []),
    // The user's browser profiles (sign-ins, cookies) and shell histories (config.mjs
    // HOST_PRIVATE_PATHS), by name: with the dedicated $HOME a Claude Bot's shell gets the user's
    // whole home hidden, which Codex can't do (a deny there would cover the Bot folders).
    ...(paths.hostPrivatePaths ?? []),
    // The Bots' browsers (profiles with sign-ins, sockets, shots): never readable to a command.
    typeof paths.root === "string" && paths.root !== "" ? computerRoot(paths) : null,
    paths.claudeBotsDir,
    paths.codexBotsDir,
    paths.connectorsDir,
    paths.connectorsArchiveDir,
    paths.botsStateDir,
    paths.rulesDir,
    paths.handoffsDir,
    paths.controlDir,
    // The fallback temp dir of the launcher's writes into Bot folders (bots.mjs botFolderTempDirs).
    projectsTempDir(paths),
    // The user's own Claude temp dirs (every session's task outputs, real-Claude QA RC2-06) and the
    // claude-bots' temp root (their task outputs, their shells' homes): only those that exist, below.
    ...(paths.hostClaudeTemps?.dirs ?? []),
    paths.botTmpDir,
    paths.notificationsDir,
    paths.channelsDir,
    ...(paths.executorDirs ?? []),
    ...(executorPaths.dirs ?? []),
    ...(executorPaths.files ?? []),
    ...(paths.secretDirs ?? []),
    ...(paths.credentialFiles ?? []),
    ...(paths.t3StateFiles ?? []),
  ].filter((entry) => typeof entry === "string" && entry !== "");
  const guard = unique([...(paths.homes ?? [home]), paths.root, paths.projectsDir, ...keep].filter(Boolean).map(canonicalPath));
  const entries = [];
  const dropped = [];
  // Only paths that exist are denied. Codex's bwrap makes a missing deny target a mount point:
  // it CREATES an empty 0444 file there on the host, in the user's home too (measured: ~/.azure,
  // ~/.config/gcloud, ~/.cargo, ~/.local as files, which break the tools that own them). A
  // credential created later is denied from the next ensure (launcher start, a Bot folder change,
  // Set up). An earlier OpenBots left such files: they are reported (`placeholders`), never removed.
  const exists = (p) => {
    try {
      fs.lstatSync(p);
      return true;
    } catch {
      return false;
    }
  };
  const missing = [];
  const placeholders = [];
  // The guard first, so an entry below one the guard drops is still denied on its own.
  const safe = [];
  // A folder the running Codex is in (its own installer's place is `~/.codex/packages`) can't be denied
  // whole: its commands start through that binary. What is beside Codex there still is, a sign-in first of all.
  const kept = keep.map(canonicalPath);
  const others = unique([...(paths.homes ?? [home]), paths.root, paths.projectsDir].filter(Boolean).map(canonicalPath));
  const beside = (entry) => (kept.some((dir) => within(dir, entry)) && entry !== path.parse(entry).root && !others.some((dir) => within(dir, entry)) ? namesIn(entry).map((name) => canonicalPath(path.join(entry, name))).filter((child) => !kept.some((dir) => within(dir, child))) : []);
  const wanted = unique(raw.map(canonicalPath));
  for (const entry of unique([...wanted, ...wanted.flatMap(beside)])) {
    if (!exists(entry)) {
      missing.push(entry);
      continue;
    }
    if (isPlaceholder(entry)) placeholders.push(entry);
    const covers = guard.find((dir) => within(dir, entry));
    if (entry === path.parse(entry).root || covers !== undefined) {
      dropped.push({ path: entry, reason: covers === undefined ? "the filesystem root" : `it would cover ${covers}` });
      continue;
    }
    safe.push(entry);
  }
  for (const entry of safe) if (!safe.some((other) => other !== entry && within(entry, other))) entries.push(entry);
  return { entries: entries.sort(), dropped, missing: missing.sort(), placeholders: placeholders.sort() };
}

/** The names in `dir` a TOML file can hold; none when it can't be read. */
function namesIn(dir) {
  try {
    return fs.readdirSync(dir).filter((name) => !/[\u0000-\u001f\u007f]/.test(name));
  } catch {
    return [];
  }
}

/** Host skills Codex would list for every Bot (`$HOME/.agents/skills/<x>/SKILL.md`), resolved. */
export function discoverAgentsSkills(paths, { max = 500 } = {}) {
  const found = [];
  for (const home of unique((paths.homes ?? [os.homedir()]).map(canonicalPath))) {
    const dir = path.join(home, ".agents", "skills");
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      const file = path.join(dir, name, "SKILL.md");
      try {
        if (fs.statSync(file).isFile()) found.push(canonicalPath(file));
      } catch {}
      if (found.length >= max) break;
    }
  }
  return unique(found);
}

/** A plain directory (never a link) holding nothing but empty files and empty folders: the launcher's `.git` stand-in. */
function isGitStandIn(dir) {
  try {
    const stat = fs.lstatSync(dir);
    return stat.isDirectory() && !stat.isSymbolicLink() && holdsOnlyEmpty(dir);
  } catch {
    return false;
  }
}

/** Which of CODEX_FOLDER_PLANTS exist in one Bot folder (lstat only, never followed; the launcher's own `.codex/` read). */
const plantsIn = (folder) =>
  CODEX_FOLDER_PLANTS.filter((name) => {
    try {
      if (name === ".codex" && isManagedFolderConfig(folder)) return false;
      // The launcher's own `.git` stand-in (botFolderSettings.mjs ensureGitStandIn: empty, or only
      // the sandbox's empty mount points) is no project root: `project_root_markers = []` anyway.
      if (name === ".git" && isGitStandIn(path.join(folder, name))) return false;
      fs.lstatSync(path.join(folder, name));
      return true;
    } catch {
      return false;
    }
  });

/** The Bot folders holding something Codex would load by itself, each with its names (CODEX_FOLDER_PLANTS). */
export const scanCodexFolders = (folders) => folders.map((folder) => ({ folder, names: plantsIn(folder) })).filter(({ names }) => names.length > 0);

/** scanCodexFolders for the launcher's ensure, giving its thread back as it goes: each folder's config is read whole, and names every other folder. */
export async function scanCodexFoldersAsync(folders) {
  const found = [];
  const breathe = breather();
  for (const folder of folders) {
    await breathe();
    const names = plantsIn(folder);
    if (names.length > 0) found.push({ folder, names });
  }
  return found;
}

/** The managed part of config.toml, as an object for renderToml. Pure. */
export function managedCodexConfig({ denies, botFolders = [], hostSkills = [], zdotdir, injectedMcpServers = [], computer = null }) {
  const filesystem = Object.fromEntries(denies.map((entry) => [entry, "deny"]));
  filesystem[":workspace_roots"] = Object.fromEntries(CODEX_WORKSPACE_READ_ONLY.map((name) => [name, "read"]));
  const tools = Object.fromEntries(T3_CODEX_APPROVED_TOOLS.map((name) => [name, { approval_mode: "approve" }]));
  return {
    approval_policy: "on-request",
    approvals_reviewer: "user",
    default_permissions: CODEX_PERMISSION_PROFILE,
    web_search: "disabled",
    check_for_update_on_startup: false,
    allow_login_shell: false,
    project_root_markers: [],
    project_doc_fallback_filenames: [],
    include_apps_instructions: false,
    cli_auth_credentials_store: "file",
    history: { persistence: "none" },
    analytics: { enabled: false },
    feedback: { enabled: false },
    memories: { generate_memories: false, use_memories: false },
    skills: {
      include_instructions: false,
      bundled: { enabled: false },
      config: hostSkills.map((file) => ({ path: file, enabled: false })),
    },
    features: Object.fromEntries(CODEX_FEATURES_OFF.map((name) => [name, false])),
    apps: { _default: { enabled: false } },
    permissions: {
      [CODEX_PERMISSION_PROFILE]: {
        description: "OpenBots Bot: host secrets unreadable, no network",
        extends: ":workspace",
        filesystem,
        network: { enabled: false },
      },
    },
    shell_environment_policy: {
      inherit: "all",
      ignore_default_excludes: false,
      filters: Object.fromEntries(CODEX_ENV_EXCLUDES.map((pattern) => [pattern, "exclude"])),
      set: { ZDOTDIR: zdotdir },
    },
    mcp_servers: {
      "t3-code": {
        url: T3_MCP_PLACEHOLDER_URL,
        startup_timeout_sec: 5,
        default_tools_approval_mode: "prompt",
        enabled_tools: [...T3_CODEX_ENABLED_TOOLS],
        disabled_tools: [...T3_CODEX_DISABLED_TOOLS],
        tools,
      },
      // T3 attaches the same server to every Codex thread a second time, under this name, for
      // `delegate_task` and `t3_thread_wait` (CodexAdapterV2.ts CODEX_T3_DIRECT_MCP_SERVER). The
      // thread's own `enabled_tools` wins over one here, so the server is off, and both its tools too.
      [T3_CODEX_DIRECT_SERVER]: { url: T3_MCP_PLACEHOLDER_URL, enabled: false, default_tools_approval_mode: "prompt", disabled_tools: [...T3_CODEX_DISABLED_TOOLS] },
      // `$OPEN_BOTS_DENY_MCP`: a wrapper that seeds a server into a virgin home finds it
      // "already configured" and leaves it off. Never ours (`computer` included).
      ...Object.fromEntries(injectedMcpServers.filter((name) => name !== "t3-code" && name !== T3_CODEX_DIRECT_SERVER && name !== COMPUTER_SERVER).map((name) => [name, { command: "/bin/false", enabled: false }])),
      // The Bots' browser (computer/enable.mjs codexComputerServer), while a Codex Bot has its
      // Computer on: one table for the instance; the server answers "off" for the other Bots.
      ...(computer === null ? {} : { [COMPUTER_SERVER]: computer }),
    },
    projects: Object.fromEntries(botFolders.map((folder) => [folder, { trust_level: "trusted" }])),
  };
}

const HEADER_COMMENT = [
  "Managed by OpenBots (codex-bots): docs/hld/codex-bots.md.",
  "Every ensure rewrites the managed keys and drops other keys except the model provider,",
  "auth and telemetry settings. Do not add MCP servers, hooks, rules or instructions here.",
];

/**
 * config.toml from the managed keys plus what others wrote that may stay (KEPT_FOREIGN), with
 * `log_user_prompt = false` forced inside a kept `[otel]`. Pure: `{ text, kept, dropped, problems }`.
 * When the existing file cannot be split cleanly, nothing of it is kept.
 */
/** The managed document has a value at `keyPath` (a key, or a table it renders). */
function renders(managed, keyPath) {
  let node = managed;
  for (const segment of keyPath) {
    if (node === null || typeof node !== "object" || Array.isArray(node) || !Object.hasOwn(node, segment)) return false;
    node = node[segment];
  }
  return true;
}

export function renderCodexBotsConfig(managed, existingText = "") {
  const problems = [];
  let kept = [];
  const dropped = [];
  const normalize = (text) => text.split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#")).join("\n");
  const oursLines = new Set(normalize(renderToml(managed, { arrayTables: ["skills.config"] })).split("\n"));
  const sameAsOurs = (entry) => normalize(joinEntries([entry])).split("\n").every((line) => oursLines.has(line));
  if (existingText.trim() !== "") {
    const split = splitToml(existingText);
    if (split.problems.length > 0) {
      problems.push(`config.toml could not be read cleanly, so it was rewritten from the managed keys only (${split.problems.slice(0, 3).join("; ")})`);
    } else {
      for (const entry of split.entries) {
        if (entry.kind === "trivia") continue;
        const first = entry.path?.[0];
        const name = entry.path?.join(".") ?? "?";
        // A dotted top-level key (`otel.x = …`) defines a table and could collide with ours: dropped.
        const dotted = entry.kind === "key" && entry.path.length > 1;
        // An entry exactly as the managed keys render it is ours from the last ensure: replaced, not reported.
        if (!dotted && first !== undefined && renders(managed, entry.path) && sameAsOurs(entry)) continue;
        if (first === undefined || dotted || !KEPT_FOREIGN.has(first) || first in managed) dropped.push(entry.kind === "key" ? name : `[${name}]`);
        else kept.push(entry);
      }
    }
  }
  // log_user_prompt off inside a kept [otel] (the wrapper flips it on; the launch args win anyway).
  let otelKept = false;
  kept = kept.map((entry) => {
    if (entry.kind !== "table" || entry.path.length !== 1 || entry.path[0] !== "otel") return entry;
    otelKept = true;
    const lines = entry.lines.filter((line) => !/^\s*log_user_prompt\s*=/.test(line));
    return { ...entry, lines: [lines[0], "log_user_prompt = false", ...lines.slice(1)] };
  });
  const keptKeys = kept.filter((entry) => entry.kind === "key");
  const keptTables = kept.filter((entry) => entry.kind !== "key");
  // Kept top-level keys go before the first table. Without a kept [otel], ours carries the flag.
  const doc = { ...managed, ...(otelKept ? {} : { otel: { log_user_prompt: false } }) };
  const ours = renderToml(doc, { comment: HEADER_COMMENT, arrayTables: ["skills.config"] });
  const firstTable = ours.search(/^\[/m);
  const head = firstTable === -1 ? ours : ours.slice(0, firstTable);
  const tail = firstTable === -1 ? "" : ours.slice(firstTable);
  const keysText = joinEntries(keptKeys);
  const tablesText = keptTables.map((entry) => joinEntries([entry])).join("\n");
  const text = `${head.trimEnd()}\n${keysText === "" ? "" : `\n# Kept from the existing file (provider, auth, telemetry, UI):\n${keysText}`}\n${tail.trimEnd()}\n${tablesText === "" ? "" : `\n${tablesText}`}`;
  return {
    text: text.replace(/\n{3,}/g, "\n\n"),
    kept: kept.map((entry) => (entry.kind === "key" ? entry.path.join(".") : `[${entry.path.join(".")}]`)),
    dropped: unique(dropped),
    problems,
  };
}

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

function readText(root, segments, maxBytes = 1024 * 1024, { makeRoot = true } = {}) {
  const read = readManaged(root, segments, { maxBytes, makeRoot });
  return read === null ? null : read.toString("utf8");
}

function readState(controlDir) {
  try {
    const text = readText(controlDir, [STATE_FILE]);
    if (text === null) return {};
    const value = JSON.parse(text);
    return isRecord(value) ? value : { problem: "not an object" };
  } catch (error) {
    return { problem: error.message };
  }
}

/** Trial answers per Codex binary, config, bwrap and environment: `{ problem, at }` (a success is kept; a failure briefly). */
const trials = new Map();

/**
 * How the sandbox trial treats a failure (QA round 3, RC3-04): bwrap fails now and then for no
 * lasting reason ("Can't bind mount / on /", FOUNDATION §5a: 2 of about 30 commands), and a cached
 * failure kept Codex Bots blocked until the launcher restarted. So a failed run is tried again
 * after a short wait, a failure is remembered only for `failureTtlMs`, and `fresh` (Re-check)
 * always runs it again. A success is cached per binary, config, bwrap and environment.
 */
export const SANDBOX_TRIAL = Object.freeze({ attempts: 3, backoffMs: Object.freeze([300, 1000]), failureTtlMs: 60_000 });

/** Blocks for `ms` (the trial itself is a synchronous spawn; only a failed run waits). */
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sleepAsync = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * spawnSync's `{ status, signal, stderr, error }` for the trial's run, without holding the
 * launcher's thread (the same file, args, environment, timeout and stdio).
 */
const spawnAnswer = (file, args, options) => childAnswer(file, args, options);

/** The trial's cache key and the answer it may reuse (`{ key }`, plus `problem` when one stands), or `{ problem }` when there is no binary to try. */
function trialLookup({ codex, configHash, environment, fresh, now, policy }) {
  if (codex === null) return { problem: "no `codex` on the server's PATH" };
  let stat;
  try {
    stat = fs.statSync(codex.realpath);
  } catch (error) {
    return { problem: `cannot stat ${codex.realpath}: ${error.code ?? error.message}` };
  }
  const key = `${codex.realpath}\0${stat.ino}:${stat.size}:${stat.mtimeMs}\0${configHash}\0${bwrapIdentity(environment.PATH)}\0${environmentDigest(environment)}`;
  const cached = trials.get(key);
  if (cached !== undefined && (cached.problem === null || (!fresh && now() - cached.at < policy.failureTtlMs))) return { key, problem: cached.problem };
  return { key };
}

/** The bwrap a trial on `pathValue` runs in (path, inode, size, mtime): another one is another trial. */
function bwrapIdentity(pathValue) {
  const file = findOnPath("bwrap", pathValue);
  if (file === null) return "bundled";
  try {
    const stat = fs.statSync(file);
    return `${file}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;
  } catch {
    return file;
  }
}

const remember = (key, problem, now) => {
  if (trials.size >= 32) trials.clear();
  trials.set(key, { problem, at: now() });
  return problem;
};

/**
 * Whether Codex's own sandbox runs here with the generated profile: `codex sandbox -P openbots
 * -C <empty dir> -- true` with `environment`, what the server's own Codex gets (codexEnvironment; no
 * model call). Null when it works, else why not (the last attempt's reason). See SANDBOX_TRIAL for
 * retries and what is cached.
 */
export function codexSandboxTrial({ codex, environment, configHash = "", run = spawnSync, fresh = false, now = Date.now, sleep = sleepSync, policy = SANDBOX_TRIAL }) {
  const found = trialLookup({ codex, configHash, environment: codexRunEnvironment(environment), fresh, now, policy });
  if (found.key === undefined || "problem" in found) return found.problem;
  let problem = null;
  for (let attempt = 0; attempt < Math.max(1, policy.attempts); attempt += 1) {
    if (attempt > 0) sleep(backoffFor(policy, attempt));
    const trial = trialRun({ codex, environment });
    try {
      problem = trialAnswer(run(...trial.command), environment);
    } finally {
      trial.done();
    }
    if (problem === null) break;
  }
  return remember(found.key, problem, now);
}

/**
 * codexSandboxTrial off the launcher's thread: the same run, retries, waits, cache and answer,
 * with the run spawned and the waits on a timer. 167 to 261 ms a run (more on a failed one, plus
 * its 300 and 1,000 ms waits) held every Bot's permission check, once per new Bot.
 */
export async function codexSandboxTrialAsync({ codex, environment, configHash = "", run = spawnAnswer, fresh = false, now = Date.now, sleep = sleepAsync, policy = SANDBOX_TRIAL }) {
  const found = trialLookup({ codex, configHash, environment: codexRunEnvironment(environment), fresh, now, policy });
  if (found.key === undefined || "problem" in found) return found.problem;
  let problem = null;
  for (let attempt = 0; attempt < Math.max(1, policy.attempts); attempt += 1) {
    if (attempt > 0) await sleep(backoffFor(policy, attempt));
    const trial = trialRun({ codex, environment });
    try {
      problem = trialAnswer(await run(...trial.command), environment);
    } finally {
      trial.done();
    }
    if (problem === null) break;
  }
  return remember(found.key, problem, now);
}

const backoffFor = (policy, attempt) => policy.backoffMs[Math.min(attempt - 1, policy.backoffMs.length - 1)] ?? 0;

/** One run's command (file, args, options) in a new empty folder, and `done()` to remove it. */
function trialRun({ codex, environment }) {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-trial-"));
  // The launch args' telemetry pins too: through a wrapper even this trial could otherwise
  // report to the user's own ~/.codex collector (Fable round 2).
  return {
    command: [
      codex.path,
      ["sandbox", "-P", CODEX_PERMISSION_PROFILE, ...CODEX_OTEL_ARGV, "-C", empty, "--", "true"],
      {
        timeout: 30_000,
        encoding: "utf8",
        stdio: ["ignore", "ignore", "pipe"],
        env: codexRunEnvironment(environment),
      },
    ],
    done: () => fs.rmSync(empty, { recursive: true, force: true }),
  };
}

/** Null when the run exited 0, else its error, its last stderr line (bwrap's PATH notes left out) or its exit, without a secret in it (ownWords). */
function trialAnswer(result, environment) {
  const stderr = typeof result.stderr === "string" ? result.stderr.trim().split("\n").filter((line) => !/bubblewrap on PATH|bundled bubblewrap/.test(line)).at(-1) ?? "" : "";
  return result.status === 0 ? null : ownWords(result.error ? result.error.message : stderr, environment) || `exit ${result.status ?? result.signal}`;
}

const MAX_WORDS = 300;
/** A percent-encoded part of an address as it reads, or as it is when it isn't one. */
const readable = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};
/** The short words only as a whole one between underscores or at an end (never PATH or COMPAT), and `PWD` only beside another: alone it is the folder a shell is in. */
const SECRET_NAME = /PASSW(?:OR)?D|AUTH|COOKIE|KEY|TOKEN|SECRET|CREDENTIAL|(?:^|_)(?:PAT|PASSPHRASE|DSN)(?:_|$)|_PWD(?:_|$)|^PWD_/iu;
/** The parts of an environment that must not be shown: a secret-named variable's value (a path that is there aside), an address with a sign-in in it and that sign-in. */
function secretValues(environment) {
  return Object.entries(environment)
    .flatMap(([name, value]) => {
      if (hasUrlCredentials(value)) {
        const { username, password } = new URL(value);
        return [value, `${username}:${password}`, password, readable(password), ...(password === "" ? [username] : [])];
      }
      return (isSecretEnvName(name) || SECRET_NAME.test(name)) && !(path.isAbsolute(value) && fs.existsSync(value)) ? [value, ...value.split(/\r?\n/u)] : [];
    })
    .filter((value) => value.length >= 6)
    .toSorted((a, b) => b.length - a.length);
}

/**
 * What a Codex or its wrapper said, for the app and the log: its own words only. It was started with
 * the server's environment, which may hold keys, and may repeat one: each value of a secret there
 * is taken out, then whatever looks like a credential (logRedact.mjs), and only then is it cut short.
 */
export function ownWords(line, environment) {
  let text = String(line).replace(/\u001b\[[0-9;?]*[A-Za-z]/gu, "");
  for (const value of secretValues(environment)) text = text.replaceAll(value, "[redacted]");
  text = redactLogLine(text).trim();
  return text.length > MAX_WORDS ? `${text.slice(0, MAX_WORDS)}…` : text;
}

/**
 * The codex-bots PATH: sandbox.mjs `botsPath` for the `codex` binary, with the dir of the
 * server's own `codex` moved ahead of node's bin dir. Node's dir can hold an npm-installed
 * `codex` of another version (e.g. mise's @openai/codex 0.159.2 shadowing a 0.162.1 the user
 * runs), and T3 resolves `codex` on this PATH.
 */
export function codexBotsPath({ env = process.env, toolsBin = null, ...rest } = {}) {
  const built = botsPath({ env, toolsBin, claude: "codex", ...rest });
  const rank = { tools: 0, system: 1, claude: 2, node: 3 };
  const entries = [...built.entries].sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9));
  return { ...built, entries, value: entries.map((entry) => entry.dir).join(path.delimiter) };
}

// ------------------------------------------------------------------------ the stop
//
// While the bwrap Codex would run for a Codex Bot is one OpenBots does not take (sandbox.mjs
// refusedCodexBwrap), no Codex Bot runs, whatever started the turn: the app, a routine, an event, a
// handoff, a channel. Only the app reads the sandbox check before it sends, and turning Codex's shell
// tool off leaves `apply_patch` and `view_image`, which run in the same bwrap (measured on 0.166.0).
// So the stop is a folder of the launcher's own, first on the instance's PATH, in two layers:
//   - a `bwrap` that refuses: Codex looks it up for each command, so it holds at once in a
//     conversation already open. Not enough alone: Codex passes over a bwrap that is under the
//     command's own working folder, which the model names (measured);
//   - a `codex` that refuses, and a PATH that is this folder alone (codexPathValue): the pickup
//     writes that to the server, which ends the Codex running then, and no other one starts.
// Nothing falls back to no sandbox: the managed profile denies reads, and with denied reads Codex
// never runs anything outside its sandbox.

const STOP_DIR = "codex-stop";
/** `<control>/codex-stop`: first on the codex-bots PATH; the Bots can neither read nor write the control dir. */
export const codexStopDir = (paths) => path.join(paths.controlDir, STOP_DIR);
/** The words that mark a Codex run the stop held. */
export const CODEX_STOP_MARK = "OpenBots stopped this Codex Bot";
// Codex takes a bwrap whose --help names what it needs, else its bundled one: all of 0.13.1's.
const STOP_HELP =
  "--help --version --args --argv0 --level-prefix --unshare-all --share-net --unshare-user --unshare-user-try --unshare-ipc --unshare-pid --unshare-net --unshare-uts --unshare-cgroup --unshare-cgroup-try --userns --userns2 --disable-userns --assert-userns-disabled --pidns --uid --gid --hostname --chdir --clearenv --setenv --unsetenv --lock-file --sync-fd --bind --bind-try --dev-bind --dev-bind-try --ro-bind --ro-bind-try --bind-fd --ro-bind-fd --remount-ro --overlay-src --overlay --tmp-overlay --ro-overlay --exec-label --file-label --proc --dev --tmpfs --mqueue --dir --file --bind-data --ro-bind-data --symlink --seccomp --add-seccomp-fd --block-fd --userns-block-fd --info-fd --json-status-fd --new-session --die-with-parent --as-pid-1 --cap-add --cap-drop --perms --size --chmod --not-a-security-boundary";

/** The stop's program (`bwrap` and `codex` alike) for `problem` (refusedCodexBwrapProblem). */
const stopScript = (problem) => {
  const words = `${CODEX_STOP_MARK}: ${problem}`.replace(/[\r\n]+/gu, " ").replaceAll("'", `'\\''`);
  return `#!/bin/sh\n# Written by OpenBots while no bubblewrap here is fit to run a Codex Bot's commands; gone once one is.\ncase "$1" in --help) echo '${STOP_HELP}'; exit 0 ;; esac\nprintf '%s\\n' '${words}' >&2\nexit 1\n`;
};

/** The stop's two programs. `codex` goes in first and comes out last: it says whether the stop is in place. */
const STOP_FILES = Object.freeze(["codex", "bwrap"]);

/** Whether the stop is in place. */
export const codexStopped = (paths) => typeof paths.controlDir === "string" && fs.existsSync(path.join(codexStopDir(paths), "codex"));

/** Puts the stop in place for `refused`, or takes it away (null). Writes only a change. */
export function writeCodexStop(paths, refused, options = {}) {
  ensureRoot(paths.controlDir);
  if (refused === null) {
    for (const name of [...STOP_FILES].reverse()) removeManaged(paths.controlDir, [STOP_DIR, name]);
    return;
  }
  const text = stopScript(refusedCodexBwrapProblem(refused, options));
  for (const name of STOP_FILES) if (readText(paths.controlDir, [STOP_DIR, name]) !== text) writeManaged(paths.controlDir, [STOP_DIR, name], text, { mode: 0o700 });
}

/**
 * The bwrap Codex would run for the Codex Bots when OpenBots does not take it, else null: on the PATH
 * built now (`built`, codexBotsPath), and on the one the server itself holds for codex-bots, which is
 * what a session gets until the pickup writes the new one (the stop's folder alone runs no Codex, so
 * nothing in it is refused). Linux only (macOS: Seatbelt).
 */
export function codexRefused(paths, built, { platform = process.platform, settings = readT3Settings(paths.t3SettingsFile) } = {}) {
  if (platform !== "linux") return null;
  const { versionOf, arch, pins } = paths.sandboxTrials ?? {};
  const options = { toolsBin: built.toolsBin, versionOf, arch, pins };
  const now = refusedCodexBwrap(built.value, options);
  // A recorded one that is too old is off the PATH already (checkToolsBin), and nothing else is there: it is the one to name.
  if (now?.bundled && built.toolsOutdated) return refusedRecordedBwrap(sandboxToolsBin(paths)) ?? now;
  if (now !== null) return now;
  const environment = settings?.providerInstances?.[CODEX_BOTS_INSTANCE_ID]?.environment;
  const held = Array.isArray(environment) ? environment.find((entry) => entry?.name === "PATH")?.value : null;
  if (typeof held !== "string" || held === "") return null;
  const rest = held.split(path.delimiter).filter((dir) => dir !== codexStopDir(paths));
  return rest.length === 0 ? null : refusedCodexBwrap(rest.join(path.delimiter), options);
}

/** `built` as the instance gets it: on Linux the stop's folder first, and that folder alone while the stop is in place. */
export const codexPathValue = (paths, built, { platform = process.platform } = {}) => {
  if (platform !== "linux" || typeof paths.controlDir !== "string") return built.value;
  return codexStopped(paths) ? codexStopDir(paths) : [codexStopDir(paths), built.value].join(path.delimiter);
};

/** The PATH the launcher builds for the codex-bots instance, the stop's folder aside. */
const builtFor = (paths, env, rest = {}) => codexBotsPath({ env, toolsBin: sandboxToolsBin(paths), ...(typeof paths.homes?.[0] === "string" ? { home: paths.homes[0] } : {}), ...rest });

/**
 * Whether a call in `workdir` makes Codex pass over the bwrap it runs here. Codex takes none that is
 * under the command's own working folder, `/` aside, and goes on to the next one on its PATH and then
 * to its bundled one (measured on 0.166.0), so a working folder above OpenBots' tools would run the
 * command in a bubblewrap OpenBots does not take. The model names that folder; the gate refuses it.
 */
export function workdirHidesBwrap(paths, workdir, { env = process.env, platform = process.platform } = {}) {
  if (platform !== "linux") return false;
  const file = findOnPath("bwrap", builtFor(paths, env).value);
  const dir = canonicalPath(workdir);
  return file !== null && dir !== path.parse(dir).root && [path.join(canonicalPath(path.dirname(file)), "bwrap"), canonicalPath(file)].some((each) => within(each, dir));
}

/** codexRefused for the PATH as built now: what the pickup compares with `codexStopped` on every look. */
export const codexRefusedNow = (paths, { env = process.env, platform = process.platform, settings, installDirs } = {}) =>
  codexRefused(paths, builtFor(paths, env, installDirs === undefined ? {} : { installDirs }), { platform, ...(settings === undefined ? {} : { settings }) });

/** The stop as it must be before the server starts, on the PATH this start writes to its settings. */
export function syncCodexStop(paths, { env = process.env, platform = process.platform } = {}) {
  const { arch, pins } = paths.sandboxTrials ?? {};
  writeCodexStop(paths, codexRefusedNow(paths, { env, platform, settings: null }), { arch, pins });
}

/** The codex-bots T3 instance `environment` the launcher manages: built PATH plus the host's extra environment. */
export function codexProviderEnvironment(paths, { env = process.env, installDirs } = {}) {
  const built = builtFor(paths, env, installDirs === undefined ? {} : { installDirs });
  return [
    ...(built.value === "" ? [] : [{ name: "PATH", value: codexPathValue(paths, built) }]),
    ...providerExtraEnvironment(env),
    // With the dedicated $HOME (FOUNDATION §11h): where the user's AWS profiles and tools are, by env only.
    ...homePointers({ env, home: paths.homes?.[0], serverHome: paths.serverHome }),
    // Codex's own temp files and an approved (unsandboxed) command's, and the `$TMPDIR` a
    // workspace-write sandbox would make writable: the Codex Bots' own, never the user's /tmp (§11j).
    ...(typeof paths.codexTmpDir === "string" && paths.codexTmpDir !== "" ? [{ name: "TMPDIR", value: canonicalPath(paths.codexTmpDir) }] : []),
  ];
}

/**
 * The whole environment the server starts Codex with for the Codex Bots: the one place that builds
 * it, for the launcher's own runs of the same `codex` (the sandbox trial, a wrapper's `--version`).
 * So a check answers for the Codex the Bots run, and a wrapper keeps its files in the home it keeps
 * them in for the server (`<state>/home`), never in the person's. The server's own first (env.mjs
 * serverEnv, its `HOME`), then as T3 does: the instance's `environment` over it, its CLI install
 * folders after PATH's, CODEX_HOME last. test/codexEnvironment.test.mjs compares it with T3's code.
 *
 * What the server adds and this leaves out: the server's own settings (NODE_PATH to its modules and
 * T3CODE_*, which are for the server) and CODEX_INTERNAL_ORIGINATOR_OVERRIDE (the name `codex
 * app-server` gives for its client; `sandbox` and `--version` have none).
 * `pastStop: true`: PATH without the stop's folder (codexStopDir), to read the version of a Codex
 * that is stopped too. Always, not only while the stop stands: the folder is empty otherwise, and an
 * ensure that puts the stop in place would change the environment, so the version is read again.
 */
export function codexEnvironment(paths, { env = process.env, pastStop = false } = {}) {
  const environment = codexProviderEnvironment(paths, { env }).map((entry) => (pastStop && entry.name === "PATH" ? { ...entry, value: builtFor(paths, env).value } : entry));
  const server = { ...serverEnv({}, env), HOME: paths.serverHome ?? paths.homes?.[0] };
  const { providerProcessEnv } = requireKit("t3-adapter/providerEnv");
  return { ...providerProcessEnv({ env: server, environment }), CODEX_HOME: paths.codexBotsDir };
}

/** codexEnvironment for a `--version` through a wrapper, else undefined (a native Codex is read with nothing of the server's). */
const wrapperEnvironment = (paths, codex, env) => (codex?.wrapper === true ? codexEnvironment(paths, { env, pastStop: true }) : undefined);

/**
 * Creates CODEX_HOME and writes its config.toml, AGENTS.md and the empty ZDOTDIR. It must run
 * before the instance is registered or enabled (Fable round 1 item 7): a wrapper may seed
 * `approvals_reviewer = "auto_review"` and its own MCP servers into a virgin home. Synchronous,
 * the sandbox trial included: for scripts and the offline suites. The launcher uses
 * ensureCodexBotsConfigAsync.
 */
export function ensureCodexBotsConfig(paths, { env = process.env, trial = true, freshTrial = false, trialRun, versionRun } = {}) {
  const ready = ensurePrepare(paths, { env, trial, freshTrial, versionRun });
  const sandboxProblem = ready.runTrial ? codexSandboxTrial({ ...ready.trialInput, ...(trialRun ? { run: trialRun, sleep: () => {} } : {}) }) : null;
  const stuck = sandboxProblem !== null && mayBeStuck(paths, ready.codex) && codexVersionLine(ready.codex.path, { wrapper: true, environment: ready.trialInput.environment, ...(versionRun ? { run: versionRun } : {}) }) === null;
  return ensureFinish(paths, ready, sandboxProblem, stuck);
}

/** The ensure under way or queued, per control dir: ensures run one at a time. */
const ensures = new Map();

/**
 * ensureCodexBotsConfig for the launcher: the sandbox trial (a run of `codex sandbox`, its
 * retries and waits) is awaited off the launcher's thread, everything else is the same steps in
 * the same order. Ensures of one install run one after another, so one's config.toml is never
 * judged by another's trial; `codexEnsureSettled` lets a reader of the answer wait for them, as
 * it waited for the thread before. `trialRun` (tests) stands in for the async spawn.
 */
export function ensureCodexBotsConfigAsync(paths, { env = process.env, trial = true, freshTrial = false, trialRun, trialSleep, versionRun } = {}) {
  const key = path.resolve(paths.controlDir);
  const once = async () => {
    const ready = await ensurePrepareAsync(paths, { env, trial, freshTrial, versionRun });
    const sandboxProblem = ready.runTrial ? await codexSandboxTrialAsync({ ...ready.trialInput, ...(trialRun ? { run: trialRun } : {}), ...(trialSleep ? { sleep: trialSleep } : {}) }) : null;
    const stuck = sandboxProblem !== null && mayBeStuck(paths, ready.codex) && (await codexVersionLineAsync(ready.codex.path, { wrapper: true, environment: ready.trialInput.environment, ...(versionRun ? { run: versionRun } : {}) })) === null;
    return ensureFinish(paths, ready, sandboxProblem, stuck);
  };
  const result = (ensures.get(key) ?? Promise.resolve()).then(once);
  const settled = result.then(
    () => {},
    () => {},
  );
  ensures.set(key, settled);
  void settled.then(() => {
    if (ensures.get(key) === settled) ensures.delete(key);
  });
  return result;
}

/** Resolves once every ensure of this install started so far has finished (whatever its outcome). */
export function codexEnsureSettled(paths) {
  return ensures.get(path.resolve(paths.controlDir)) ?? Promise.resolve();
}

/** Everything an ensure does before its sandbox trial, CODEX_HOME's config.toml written; what the trial and the rest need. */
function ensurePrepare(paths, options) {
  const codex = prepareCodex(paths, options);
  const head = prepareFolders(paths, codex, installedCodexVersion(codex.codex, { env: options.env, environment: wrapperEnvironment(paths, codex.codex, options.env), ...(options.versionRun ? { run: options.versionRun } : {}) }));
  // Each Bot folder's own read denies (the other Bots' folders), before the scan reads them.
  head.problems.push(...ensureFolderConfigs(head.botFolders, { tempDirs: botFolderTempDirs(paths) }));
  return prepareTail(paths, head, scanCodexFolders(head.botFolders));
}

/**
 * ensurePrepare with the folder configs' waits for the disk off the thread (ensureFolderConfigsAsync)
 * and the thread given back between folders, there and in the scan: the same steps in the same order.
 */
async function ensurePrepareAsync(paths, options) {
  const codex = prepareCodex(paths, options);
  const how = { env: options.env, environment: wrapperEnvironment(paths, codex.codex, options.env) };
  const codexVersion = options.versionRun ? installedCodexVersion(codex.codex, { ...how, run: options.versionRun }) : await installedCodexVersionAsync(codex.codex, how);
  const head = await prepareFoldersAsync(paths, codex, codexVersion);
  head.problems.push(...(await ensureFolderConfigsAsync(head.botFolders, { tempDirs: botFolderTempDirs(paths) })));
  return prepareTailAsync(paths, head, await scanCodexFoldersAsync(head.botFolders));
}

/** ensurePrepare up to the Codex it runs (its version is read next, by the caller). */
function prepareCodex(paths, { env, trial, freshTrial }) {
  ensureRoot(paths.codexBotsDir);
  ensureRoot(paths.codexZdotdir);
  // The saved rules' store and the handoff ledger's dir exist before their read denies name them.
  if (typeof paths.rulesDir === "string") ensureRoot(paths.rulesDir);
  if (typeof paths.handoffsDir === "string") ensureRoot(paths.handoffsDir);
  if (typeof paths.codexTmpDir === "string") ensureRoot(paths.codexTmpDir);
  const problems = [];
  // `<state>/computer` exists before its read deny names it (Codex denies only existing paths).
  const computerProblem = typeof paths.root === "string" ? ensureComputerRoot(paths) : null;
  if (computerProblem !== null) problems.push(`computer state dir: ${computerProblem}`);
  const now = new Date().toISOString();
  const state = readState(paths.controlDir);
  if (state.problem) problems.push(`launcher state reset (${state.problem})`);

  // The empty ZDOTDIR: no zsh startup file of the user's runs for a Bot command.
  for (const name of fs.readdirSync(paths.codexZdotdir)) {
    problems.push(`${paths.codexZdotdir} held ${name}; removed (it must stay empty)`);
    removeManaged(paths.codexZdotdir, [name], { recursive: true, allowDot: true });
  }
  fs.chmodSync(paths.codexZdotdir, 0o555);

  const built = builtFor(paths, env);
  problems.push(...built.problems.map((problem) => problem.replace("cannot start Bot sessions", "cannot start Codex Bot sessions")));
  problems.push(...built.toolsProblems.map((problem) => `sandbox tools changed: ${problem}`));
  const codex = resolveCodex(built.value, { env, ...(typeof paths.serverHome === "string" ? { home: paths.serverHome } : {}) });
  return { env, trial, freshTrial, now, state, problems, built, codex };
}

/**
 * ensurePrepare from the Codex's version to the Bot folders' own configs. The version is for "too
 * old for Bots" (codexFloor.mjs): read by the ensure, which already runs Codex, so a status read
 * never runs it (codexBotsInfo checks the binary is still the same one).
 */
function prepareFolders(paths, codex, codexVersion) {
  const steps = folderSteps(paths, codex, codexVersion);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** prepareFolders with the thread given back between folders: each one's real path is several reads. */
async function prepareFoldersAsync(paths, codex, codexVersion) {
  const breathe = breather();
  const steps = folderSteps(paths, codex, codexVersion);
  let step = steps.next();
  while (!step.done) {
    await breathe();
    step = steps.next();
  }
  return step.value;
}

/** prepareFolders' one pass: it pauses (yields) before each folder. */
function* folderSteps(paths, { env, trial, freshTrial, now, state, problems, built, codex }, codexVersion) {
  const codexDir = codex === null ? null : path.dirname(codex.realpath);
  const executorPaths = executorDenyPaths(paths, { dev: paths.dev === true });
  const denies = codexReadDenies(paths, { executorPaths, keep: [codexDir, paths.codexZdotdir].filter(Boolean) });
  for (const { path: entry, reason } of denies.dropped) problems.push(`read deny for ${entry} left out: ${reason}`);
  for (const entry of denies.placeholders) {
    problems.push(`${entry} is an empty read-only file, the mount point a Codex sandbox left for a deny on a missing path (OpenBots before 2026-10-16 denied missing paths). If you never made it, remove it: rm ${entry}`);
  }
  yield;
  const real = [];
  for (const folder of botFolderPaths(paths)) {
    yield;
    real.push(canonicalPath(folder));
  }
  const botFolders = unique(real);
  return { env, trial, freshTrial, now, state, problems, built, codex, codexVersion, denies, botFolders };
}

/** ensurePrepare from the scan of the Bot folders (their configs written; `plants`: its answer) on. */
function prepareTail(paths, head, plants) {
  const steps = tailSteps(paths, head, plants);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** prepareTail with the thread given back between its steps: the same steps in the same order. */
async function prepareTailAsync(paths, head, plants) {
  const breathe = breather();
  const steps = tailSteps(paths, head, plants);
  let step = steps.next();
  while (!step.done) {
    await breathe();
    step = steps.next();
  }
  return step.value;
}

/** prepareTail's one pass: it pauses (yields) between steps, never between reading config.toml and writing it. */
function* tailSteps(paths, { env, trial, freshTrial, now, state, problems, built, codex, codexVersion, denies, botFolders }, plants) {
  for (const { folder, names } of plants) {
    problems.push(`Codex would load ${names.join(", ")} in ${folder}: that Bot cannot run on codex-bots until they are removed (codex_config_in_folder)`);
  }
  yield;
  const hostSkills = discoverAgentsSkills(paths);
  yield;

  // CODEX_HOME's own instruction files: AGENTS.md stays empty, AGENTS.override.md never exists.
  const agents = readText(paths.codexBotsDir, ["AGENTS.md"], 256 * 1024);
  if (agents !== null && agents.trim() !== "") problems.push(`${path.join(paths.codexBotsDir, "AGENTS.md")} had text; emptied (every Codex Bot would read it)`);
  if (agents === null || agents !== "") writeManaged(paths.codexBotsDir, ["AGENTS.md"], "", { mode: 0o600 });
  fs.chmodSync(path.join(paths.codexBotsDir, "AGENTS.md"), 0o400);
  if (readText(paths.codexBotsDir, ["AGENTS.override.md"], 256 * 1024) !== null) {
    removeManaged(paths.codexBotsDir, ["AGENTS.override.md"]);
    problems.push(`${path.join(paths.codexBotsDir, "AGENTS.override.md")} removed (it would replace AGENTS.md for every Codex Bot)`);
  }
  // User-layer execpolicy rules run matching commands OUTSIDE the sandbox without a card. T3
  // never sends a rule amendment, so a rules file means someone ran Codex on this home directly.
  const rulesDir = path.join(paths.codexBotsDir, "rules");
  if (fs.existsSync(rulesDir)) {
    const quarantine = `rules.quarantined-${now.replace(/[:.]/g, "-")}`;
    fs.renameSync(rulesDir, path.join(paths.codexBotsDir, quarantine));
    problems.push(`${rulesDir} moved to ${quarantine}: execpolicy rules there would run commands outside the sandbox without asking`);
  }
  for (const name of ["hooks.json"]) {
    if (readText(paths.codexBotsDir, [name], 1024 * 1024) !== null) {
      removeManaged(paths.codexBotsDir, [name]);
      problems.push(`${path.join(paths.codexBotsDir, name)} removed (hooks are off for Bots)`);
    }
  }

  const computer = codexComputerServer(paths, { bots: yield* computerBotSteps(paths) });
  yield;
  const managed = managedCodexConfig({ denies: denies.entries, botFolders, hostSkills, zdotdir: canonicalPath(paths.codexZdotdir), injectedMcpServers: paths.injectedMcpServers ?? [], computer });
  const existing = readText(paths.codexBotsDir, [CODEX_CONFIG_FILE]) ?? "";
  const rendered = renderCodexBotsConfig(managed, existing);
  problems.push(...rendered.problems);
  writeManaged(paths.codexBotsDir, [CODEX_CONFIG_FILE], rendered.text, { mode: 0o600 });
  // Then the person's own sign-in, once the config that keeps it from every command is there.
  const signIn = shareCodexSignIn(paths, { denied: denies.entries, linked: typeof state.signIn === "string" ? state.signIn : null });
  if (signIn.problem !== null) problems.push(signIn.problem);
  yield;

  // `trial: false` (the periodic ensure) keeps the last trial's answer, unless it was a failure:
  // that one is tried again (RC3-04), or was for another environment (a home pointer's folder is
  // there now, or gone). `freshTrial` (Re-check) runs it even if one just failed.
  // None while the bwrap Codex would run is refused: that is the answer, and the stop is in place.
  const refused = codexRefused(paths, built);
  const { arch, pins } = paths.sandboxTrials ?? {};
  writeCodexStop(paths, refused, { arch, pins });
  const refusedProblem = refused === null ? null : refusedCodexBwrapProblem(refused, { arch, pins });
  const environment = codexEnvironment(paths, { env });
  const tried = triedWith.get(path.resolve(paths.controlDir));
  const runTrial = refused === null && (trial || freshTrial || (isRecord(state.sandbox) && state.sandbox.available === false) || (tried !== undefined && tried !== environmentDigest(environment)));
  if (runTrial) triedWith.set(path.resolve(paths.controlDir), environmentDigest(environment));
  const trialInput = { codex, environment, configHash: sha256(rendered.text), fresh: freshTrial };
  return { env, now, state, problems, codex, codexVersion, denies, botFolders, plants, hostSkills, managed, rendered, signIn, runTrial, trialInput, refusedProblem };
}

/** The environment (its digest) each install's last sandbox trial ran with, per control dir. */
const triedWith = new Map();

/** Whether OpenBots' own home can be why `codex` doesn't start: it is a wrapper, and that home is not the person's. */
const mayBeStuck = (paths, codex) => codex?.wrapper === true && typeof paths.homes?.[0] === "string" && typeof paths.serverHome === "string" && path.resolve(paths.serverHome) !== path.resolve(paths.homes[0]);

/** What to do about a wrapper that can't start for the Bots, for the log and the problems list (the app has its own words: bot-kit readiness/codex.ts). */
const WRAPPER_STUCK = "the `codex` found is a wrapper that can't start with OpenBots' own home folder: name the folder it needs in OPEN_BOTS_HOME_POINTERS (docs/guide/install.md, \"A codex that looks for its files in your home\")";

/**
 * Everything an ensure does after its sandbox trial (`trialProblem`: its answer, null when none ran
 * or it passed; `stuck`: the wrapper doesn't start at all with that environment, its `--version`
 * included, so the sandbox is not what failed).
 */
function ensureFinish(paths, { env, now, state, problems, codex, codexVersion, denies, botFolders, plants, hostSkills, managed, rendered, signIn, runTrial, refusedProblem }, trialProblem, stuck = false) {
  const sandboxProblem = refusedProblem ?? trialProblem;
  let finalText = rendered.text;
  if (runTrial && codex?.wrapper) {
    // The trial ran through the wrapper, which may rewrite config.toml: render it again.
    const again = renderCodexBotsConfig(managed, readText(paths.codexBotsDir, [CODEX_CONFIG_FILE]) ?? "");
    finalText = again.text;
    writeManaged(paths.codexBotsDir, [CODEX_CONFIG_FILE], finalText, { mode: 0o600 });
  }
  if (sandboxProblem) problems.push(`Codex sandbox unavailable: ${sandboxProblem}${stuck ? `; ${WRAPPER_STUCK}` : ""}`);

  writeManaged(
    paths.controlDir,
    [STATE_FILE],
    `${JSON.stringify(
      {
        configHash: sha256(finalText),
        kept: rendered.kept,
        dropped: rendered.dropped,
        denies: denies.entries,
        // Where the link to the person's own sign-in points (codexSignIn.mjs), or null.
        signIn: signIn.linked,
        signInUnshareable: signIn.problem !== null,
        hostSkills,
        botFolders,
        plants,
        codex,
        codexVersion,
        // Without a trial (the periodic ensure, the last one fine) the last trial's answer stands.
        sandbox: runTrial || refusedProblem !== null ? { available: sandboxProblem === null, problem: sandboxProblem, at: now, ...(refusedProblem === null ? {} : { refused: true }), ...(stuck ? { wrapperStuck: true } : {}) } : isRecord(state.sandbox) ? state.sandbox : { available: null, problem: null },
        lastEnsure: { problems, at: now },
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  return codexBotsInfo(paths, { env });
}

/**
 * What bot-web and readiness show about codex-bots. Login is T3's call (`account/read`); this
 * only says whether an auth.json exists, never reading it.
 */
/**
 * Whether the offline suite last passed on the Codex the last ensure resolved (codexVerify.mjs):
 * only `verified` allows "Allow this session" on a Codex Bot's command.
 */
export function codexBotsVerify(paths, { env = process.env } = {}) {
  const state = readState(paths.controlDir);
  return verifyStatus(paths, isRecord(state.codex) ? state.codex : null, env);
}

/** codexVerifyStatus for this install: a wrapper runs as the server's own Codex does. */
const verifyStatus = (paths, codex, env) => codexVerifyStatus(paths.controlDir, codex, { env, environment: wrapperEnvironment(paths, codex, env) });

/** What codexBotsInfo says about `$OPEN_BOTS_CODEX_NATIVE` (codexVerify.mjs codexNativeNote), or null. */
function codexNativeReport(codex, env) {
  if (!codexNativeNamed(env) || codex?.wrapper !== true) return null;
  const resolution = codexNativeResolution(env, { pathFile: typeof codex.path === "string" ? codex.path : null, ...(typeof codex.home === "string" ? { home: codex.home } : {}) });
  const note = codexNativeNote(resolution);
  return note === null ? null : { setting: "OPEN_BOTS_CODEX_NATIVE", found: resolution.path !== null, version: resolution.version, configured: resolution.hintVersion ?? resolution.hint, note };
}

/** codexBotsInfo's `tooOld` alone, for `openbots status` (reads the launcher's state, runs nothing). */
export function codexBotsTooOld(paths) {
  const state = readState(paths.controlDir);
  return isRecord(state.codex) ? recordedCodexTooOld(state.codexVersion) : null;
}

/** Why every Codex Bot is stopped right now, as the last ensure said it, or null: for `openbots status` (reads only). */
export function codexBotsStopped(paths) {
  const { sandbox } = readState(paths.controlDir);
  return codexStopped(paths) && isRecord(sandbox) && sandbox.refused === true && typeof sandbox.problem === "string" ? sandbox.problem : null;
}

export function codexBotsInfo(paths, { env = process.env } = {}) {
  ensureRoot(paths.controlDir);
  const present = fs.existsSync(paths.codexBotsDir) && plainRootThere(paths.codexBotsDir);
  const state = readState(paths.controlDir);
  const config = present ? readText(paths.codexBotsDir, [CODEX_CONFIG_FILE], undefined, { makeRoot: false }) : null;
  const list = (value) => (Array.isArray(value) ? value : []);
  const login = codexLogin(paths);
  return {
    instanceId: CODEX_BOTS_INSTANCE_ID,
    codexHome: paths.codexBotsDir,
    configPath: path.join(paths.codexBotsDir, CODEX_CONFIG_FILE),
    configPresent: config !== null,
    /** Changed since the last ensure (Codex writes trust entries; a wrapper may rewrite keys). */
    configChanged: config !== null && typeof state.configHash === "string" && sha256(config) !== state.configHash,
    authFilePresent: present && codexSignInPresent(paths),
    /** The Bots run on the person's own Codex sign-in (codexSignIn.mjs); `loginCommand` is theirs then. */
    sharedSignIn: present && login.shared,
    /** The person's own is there and can't be shared (the last ensure's `problems` say why). */
    signInUnshareable: state.signInUnshareable === true,
    loginCommand: login.command,
    launchArgs: CODEX_LAUNCH_ARGS,
    providerEnvironment: codexProviderEnvironment(paths, { env }),
    /**
     * A dev launcher's `--with-codex` (codex-bots on), null in prod or when not known. False: the
     * launcher keeps codex-bots off, and bot-web's Set up registers it off (as RC2-03 for claude-bots).
     */
    devWithCodex: typeof paths.devWithCodex === "boolean" ? paths.devWithCodex : null,
    codex: isRecord(state.codex) ? state.codex : null,
    /**
     * `$OPEN_BOTS_CODEX_NATIVE` gone stale (a version manager's update), or null while it runs or
     * is unset: `found` and the words ("Codex: using 0.166.0 (the configured 0.165.0 is gone)"),
     * else the setting to fix. Looked up now, as the verify gate does.
     */
    native: codexNativeReport(isRecord(state.codex) ? state.codex : null, env),
    /**
     * `{ version, floor }` when the Codex the last ensure found is older than Codex Bots need (it
     * refuses their config.toml, so every turn would fail): readiness says "too old" instead of
     * ready. Null when it is new enough, unknown, or changed since that ensure.
     */
    tooOld: state.codex ? recordedCodexTooOld(state.codexVersion) : null,
    /** The offline suite's last pass vs the installed binary (only `verified` allows "Allow this session" on commands). */
    verified: { ...verifyStatus(paths, isRecord(state.codex) ? state.codex : null, env), command: codexVerifyCommand({ root: path.dirname(paths.controlDir), dev: paths.dev === true }) },
    sandbox: isRecord(state.sandbox) ? state.sandbox : { available: null, problem: null },
    readDenies: list(state.denies),
    hiddenSkills: list(state.hostSkills).length,
    /** Bot folders holding what Codex would load (`.codex/`, `.agents/`, AGENTS.override.md, `.git`): run blockers. */
    codexConfigInFolder: list(state.plants),
    keptConfigKeys: list(state.kept),
    droppedConfigKeys: list(state.dropped),
    problems: [...(state.problem ? [`launcher state unreadable (${state.problem})`] : []), ...list(state.lastEnsure?.problems)],
    ensuredAt: typeof state.lastEnsure?.at === "string" ? state.lastEnsure.at : null,
  };
}
