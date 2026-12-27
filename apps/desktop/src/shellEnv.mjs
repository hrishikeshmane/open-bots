/**
 * The user's login-shell environment for an app opened from the Finder, whose PATH is launchd's bare
 * one: what a Terminal would have, so the launcher finds Claude Code and Codex (nvm, Homebrew…) and
 * the provider variables a shell profile exports (Bedrock, Vertex). Ported from T3 Code's desktop
 * (apps/desktop/src/shell/DesktopShellEnvironment.ts, and packages/shared/src/shell.ts
 * `buildEnvironmentCaptureCommand`, `listLoginShellCandidates`): `$SHELL -ilc` printing each name
 * between markers, then `launchctl getenv PATH` when no shell answered, the shell's PATH merged in
 * front of the inherited one. T3's cache, Windows probe and Linux D-Bus lookup are dropped.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** What T3 reads from the login shell, plus the provider variables setup offers to keep (launcher serviceEnv.mjs). */
export const SHELL_ENV_NAMES = Object.freeze([
  "PATH",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "SSH_AUTH_SOCK",
  "HOMEBREW_PREFIX",
  "HOMEBREW_CELLAR",
  "HOMEBREW_REPOSITORY",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "__MISE_DIFF",
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_MANTLE",
  "CLAUDE_CODE_USE_VERTEX",
  "AWS_REGION",
  "AWS_PROFILE",
  "AWS_CONFIG_FILE",
  "AWS_SHARED_CREDENTIALS_FILE",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "ANTHROPIC_VERTEX_PROJECT_ID",
  "CLOUD_ML_REGION",
]);

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const start = (name) => `__OPENBOTS_ENV_${name}_START__`;
const end = (name) => `__OPENBOTS_ENV_${name}_END__`;

// A DEBUG trap that echoes each command (a profile's terminal-title hook) would print the markers.
const DEBUG_TRAP_SHELLS = new Set(["bash", "zsh", "sh", "ksh", "ksh93"]);

/** The shell command that prints each of `names` between markers (POSIX shells; T3's nushell branch dropped). */
export function captureCommand(names, shell = "") {
  const command = names
    .map((name) => {
      if (!NAME.test(name)) throw new Error(`not a variable name: ${name}`);
      return `printf '%s\\n' '${start(name)}'; printenv ${name} || true; printf '%s\\n' '${end(name)}'`;
    })
    .join("; ");
  // OpenBSD ksh (also its /bin/sh) exits on `trap - DEBUG`, so T3 tries it in a subshell first.
  return DEBUG_TRAP_SHELLS.has(path.basename(shell)) ? `(trap - DEBUG) 2>/dev/null && trap - DEBUG; ${command}` : command;
}

/** `{ NAME: value }` for each of `names` the output holds a non-empty value of. */
export function extractEnvironment(output, names) {
  const env = {};
  for (const name of names) {
    const from = output.indexOf(start(name));
    if (from === -1) continue;
    const valueStart = from + start(name).length;
    const to = output.indexOf(end(name), valueStart);
    if (to === -1) continue;
    const value = output.slice(valueStart, to).replace(/^\r?\n/, "").replace(/\r?\n$/, "");
    if (value.length > 0) env[name] = value;
  }
  return env;
}

/** The account's login shell, or undefined where the account has no entry (a container's bare uid). */
function accountShell() {
  try {
    return os.userInfo().shell ?? undefined;
  } catch {
    return undefined;
  }
}

/** The shells to try: $SHELL, the account's login shell, then the platform's default. `userShell` null: no account lookup. */
export function loginShellCandidates(platform, shell, userShell = accountShell()) {
  const fallback = platform === "darwin" ? "/bin/zsh" : platform === "linux" ? "/bin/bash" : undefined;
  return [...new Set([shell, userShell, fallback].map((value) => value?.trim()).filter(Boolean))];
}

/** PATH entries of `preferred` first, then `inherited`'s, each once. */
export function mergePaths(preferred, inherited) {
  const seen = new Set();
  const out = [];
  for (const value of [preferred, inherited]) {
    for (const entry of String(value ?? "").split(":")) {
      // Not trimmed: a POSIX directory name may start or end with a space.
      if (entry === "" || seen.has(entry)) continue;
      seen.add(entry);
      out.push(entry);
    }
  }
  return out.join(":");
}

/**
 * What to put into the app's environment: the merged PATH, and every other captured name the app
 * doesn't have yet (what the app was started with wins, as in T3). No credential is read: the
 * launcher takes the owner's from their Claude Code settings.
 */
export function environmentPatch(captured, inherited, { launchctlPath = null } = {}) {
  const patch = {};
  const shellPath = captured.PATH ?? launchctlPath;
  const merged = mergePaths(shellPath, inherited.PATH);
  if (merged !== "" && merged !== inherited.PATH) patch.PATH = merged;
  for (const [name, value] of Object.entries(captured)) {
    if (name === "PATH" || inherited[name]) continue;
    patch[name] = value;
  }
  // launchd sets no locale; T3 sets UTF-8 LC_CTYPE so a child's text isn't read as MacRoman.
  if (!inherited.LANG && !inherited.LC_ALL && !inherited.LC_CTYPE && !patch.LANG && !patch.LC_ALL && !patch.LC_CTYPE) patch.LC_CTYPE = "en_US.UTF-8";
  return patch;
}

/**
 * A probe's stdout, or "" when it fails or runs past `timeoutMs`. As T3: stdin and stderr closed
 * (an interactive shell waiting on a prompt never holds it up), its own process group, and the
 * whole group killed (SIGKILL: an interactive bash ignores SIGTERM) at the timeout. Only while the
 * probe itself still runs: one that has exited, its output held open by something its profile
 * started, no longer keeps its pid, so that number may be another program's group by then.
 */
export const runProbe = (command, args, { env, timeoutMs }) =>
  new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child;
    try {
      child = spawn(command, args, { env, stdio: ["ignore", "pipe", "ignore"], detached: true });
    } catch {
      return resolve("");
    }
    const timer = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) process.kill(-child.pid, "SIGKILL");
      } catch {
        // already gone
      }
      child.stdout.destroy();
      finish("");
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (out.length > 1024 * 1024) child.kill("SIGKILL");
    });
    child.on("error", () => finish(""));
    child.on("close", (code) => finish(code === 0 ? out : ""));
  });

/**
 * Reads the login shell (5 s, as T3) and, without a PATH from it, launchd's. Returns `{ patch,
 * from }`: the patch for process.env, and which probe answered ("login-shell", "launchctl" or null).
 */
export async function captureShellEnvironment({ env = process.env, platform = process.platform, timeoutMs = 5000, exec = runProbe, shells = loginShellCandidates(platform, env.SHELL) } = {}) {
  const names = SHELL_ENV_NAMES;
  let captured = {};
  for (const shell of shells) {
    captured = { ...captured, ...extractEnvironment(await exec(shell, ["-ilc", captureCommand(names, shell)], { env, timeoutMs }), names) };
    if (captured.PATH) break;
  }
  const launchctlPath = !captured.PATH && platform === "darwin" ? (await exec("/bin/launchctl", ["getenv", "PATH"], { env, timeoutMs: 2000 })).trim() || null : null;
  return { patch: environmentPatch(captured, env, { launchctlPath }), from: captured.PATH ? "login-shell" : launchctlPath ? "launchctl" : null };
}

/**
 * The last capture, kept so a later launch applies it at once and refreshes it in the background
 * (T3: shell-environment-cache.json). Keyed by what shapes a login shell; PATH-like values only,
 * never a credential (SHELL_ENV_NAMES has none).
 */
export const shellCacheKey = (env = process.env, platform = process.platform) => JSON.stringify([platform, os.homedir(), env.SHELL ?? "", env.ZDOTDIR ?? ""]);

export function readShellCache(file, key) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    if (value?.version !== 1 || value.key !== key || value.patch === null || typeof value.patch !== "object") return null;
    return Object.fromEntries(Object.entries(value.patch).filter(([name, text]) => SHELL_ENV_NAMES.includes(name) && typeof text === "string"));
  } catch {
    return null;
  }
}

export function writeShellCache(file, key, patch) {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, key, patch })}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
