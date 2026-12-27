// What the always-on service runs with (docs/design/install-v04.md §3.5, §4.7): a service doesn't
// inherit the shell an `openbots start` typed in a terminal reads, so setup saves <root>/config/service.env (0600,
// in the Bot-denied config dir): a built PATH (node's, claude's, codex's and tailscale's dirs, the
// command's dir, the system dirs) and the provider variables setup was told to keep. The launcher
// applies it itself in `openbots run` and in the cron lines' `start --from-service`, the same way
// under systemd, launchd and cron (no EnvironmentFile syntax to agree with).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { nodeCommand } from "./env.mjs";
import { keepLoopbackOffProxy } from "./loopbackProxy.mjs";
import { assertUsableRoot } from "./paths.mjs";
import { SYSTEM_PATH_DIRS, cliInstallDirs, cliSearchPath, findOnPath } from "./control/sandbox.mjs";

export const SERVICE_ENV_FILE = "service.env";
const HEADER = "# OpenBots service environment, written by `openbots setup` (one NAME=value per line)";

/** Provider variables setup offers to keep, never their values in its output. Secrets need their own yes. */
export const PROVIDER_VARIABLES = Object.freeze([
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
  // Where the owner's own Claude Code keeps its login, when not the default: the Bots sign in with it (sandbox.mjs ownerLoginStore).
  "CLAUDE_CONFIG_DIR",
  // The same for their Codex: the Codex Bots use the sign-in in it (codexSignIn.mjs), and no Bot may read it.
  "CODEX_HOME",
]);
export const SECRET_VARIABLES = Object.freeze(["ANTHROPIC_API_KEY", "AWS_BEARER_TOKEN_BEDROCK"]);

export const serviceEnvFile = (layout) => path.join(layout.root, "config", SERVICE_ENV_FILE);

/** `{ NAME: value }` from service.env (null: no file). Lines that aren't NAME=value are skipped. Throws as readEnvFile. */
export function readServiceEnv(layout, options = {}) {
  return readEnvFile(serviceEnvFile(layout), options);
}

/**
 * `{ NAME: value }` from a launcher env file (service.env, host.env), or null when there is none.
 * It can set PATH and the Bots' denies, so it is read only when it is ours and private: opened
 * without following a link, checked on the open descriptor and read from it (no swap between the
 * check and the read), in a dir that is ours and owner-only. Throws otherwise. A CRLF line's `\r`
 * is dropped.
 */
function readEnvFile(file, { uid = process.getuid?.() } = {}) {
  const ours = (stat) => uid === undefined || stat.uid === uid;
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    if (error?.code === "ELOOP") throw new Error(`${file} is a link; refusing it`);
    throw new Error(`${file} can't be read (${error?.code ?? error?.message})`);
  }
  let text;
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error(`${file} is not a file`);
    if (!ours(stat)) throw new Error(`${file} belongs to another user; refusing it`);
    if ((stat.mode & 0o077) !== 0) throw new Error(`${file} is open to other users; run \`chmod 600 ${file}\``);
    const dir = path.dirname(file);
    const dirStat = fs.lstatSync(dir);
    if (!dirStat.isDirectory() || !ours(dirStat)) throw new Error(`${dir} is not a folder of yours; refusing ${path.basename(file)}`);
    if ((dirStat.mode & 0o077) !== 0) throw new Error(`${dir} is open to other users; run \`chmod 700 ${dir}\``);
    text = fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
  const env = {};
  for (const line of text.split("\n")) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*?)\r?$/.exec(line);
    if (match) env[match[1]] = match[2];
  }
  return env;
}

/** The file's text for `env` (sorted, PATH first). Refuses a value with a newline. */
export function serviceEnvText(env) {
  const names = Object.keys(env).sort((a, b) => (a === "PATH" ? -1 : b === "PATH" ? 1 : a.localeCompare(b)));
  for (const name of names) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`not a variable name: ${JSON.stringify(name)}`);
    if (/[\r\n\0]/.test(String(env[name]))) throw new Error(`${name} holds a line break; not saved`);
  }
  return `${HEADER}\n${names.map((name) => `${name}=${env[name]}`).join("\n")}\n`;
}

/** Writes service.env when its text changes (0600, atomic). True when it changed. */
export function writeServiceEnv(layout, env) {
  const file = serviceEnvFile(layout);
  const text = serviceEnvText(env);
  try {
    if (fs.readFileSync(file, "utf8") === text) return false;
  } catch {
    // none yet
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  return true;
}

/** The provider variables and secrets this shell has that `saved` lacks or holds another value of (what setup asks about). */
export function serviceEnvChanges(saved, env = process.env) {
  const changed = (name) => Boolean(env[name]) && saved[name] !== env[name];
  return { provider: PROVIDER_VARIABLES.filter(changed), secrets: SECRET_VARIABLES.filter(changed) };
}

/**
 * The next service.env without PATH: everything `saved` holds stays, `set` adds or replaces, and
 * only `forget` removes (another shell may simply lack AWS_PROFILE or the API key).
 */
export function mergeServiceEnv(saved, { set = {}, forget = [] } = {}) {
  const next = Object.fromEntries(Object.entries(saved ?? {}).filter(([name]) => name !== "PATH" && !forget.includes(name)));
  return { ...next, ...set };
}

/**
 * Puts a file's variables into `target`, then keeps loopback off any proxy they set: a file that
 * sets HTTPS_PROXY, its own NO_PROXY or NODE_USE_ENV_PROXY would otherwise undo the guard the
 * launcher ran at its start, and every program it then starts would send its calls to this
 * computer, bearer tokens and all, to the proxy (loopbackProxy.mjs; measured: 20 such
 * calls). The one way the launcher writes its environment from a file, so neither runs alone.
 */
function applyEnvFile(env, target) {
  for (const [name, value] of Object.entries(env)) target[name] = value;
  // Only this process's own agents follow its own environment; a caller's other object never touches them.
  keepLoopbackOffProxy(target === process.env ? { env: target } : { env: target, setGlobalProxyFromEnv: () => undefined });
  return Object.keys(env);
}

/** Puts service.env's variables into `target` (process.env), its PATH included, then the loopback guard (applyEnvFile). Returns the names applied. */
export function applyServiceEnv(layout, target = process.env) {
  const env = readServiceEnv(layout);
  if (env === null) return [];
  return applyEnvFile(env, target);
}

// The host's own settings (install.md "Settings for this machine"): <root>/config/host.env, which
// the owner writes and nothing commits, read the same way as service.env on every command, dev
// and installed, so a host's protections (`$OPEN_BOTS_SECRET_DIRS`, `$OPEN_BOTS_DENY_MCP`, …) hold
// whatever shell or service starts the launcher. Its values win over the shell's and service.env's.
export const HOST_ENV_FILE = "host.env";
export const hostEnvFile = (layout) => path.join(layout.root, "config", HOST_ENV_FILE);
/**
 * What host.env takes: any `NAME=value` but the two that choose the root (the file lives in the
 * root, so they're resolved before it can be found: ignored in it). The ones that shape the
 * layout under the root, `HOST_LAYOUT_VARIABLES`, make the launcher resolve its layout again once
 * the file is applied (QA v0.4: `OPEN_BOTS_DEDICATED_HOME=0` in it used to change nothing). That
 * is as safe as the shell's own: the file is the owner's (0600, theirs, in a 0700 dir; Bots can't
 * read or write it), and the launcher's isolation checks run on the layout that results.
 */
const ROOT_VARIABLES = Object.freeze(["OPEN_BOTS_HOME", "OPEN_BOTS_DEV_DIR"]);
export const HOST_LAYOUT_VARIABLES = Object.freeze(["OPEN_BOTS_DEDICATED_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_HOME"]);

/**
 * `{ NAME: value }` from host.env without the root's names (`{}`: no file). Throws when the file
 * or its dir is not ours or is open to others (readEnvFile).
 */
export function readHostEnv(layout, options = {}) {
  const env = readEnvFile(hostEnvFile(layout), options) ?? {};
  return Object.fromEntries(Object.entries(env).filter(([name]) => !ROOT_VARIABLES.includes(name)));
}

/**
 * Puts host.env's variables into `target` (readHostEnv), then the loopback guard (applyEnvFile); returns the names applied. The file is
 * the first thing every command reads in the root, so a root that can't be one (a file, a folder
 * the user can't write) is said first, as the state folder's problem (paths.mjs assertUsableRoot).
 */
export function applyHostEnv(layout, target = process.env, options = {}) {
  assertUsableRoot(layout);
  return applyEnvFile(readHostEnv(layout, options), target);
}

/**
 * The service's PATH: the dirs of node (this process's), claude, codex (also in the install dirs under `home`) and tailscale as found on
 * `pathValue`, the command's dir, then the system dirs. Never the rest of the shell's PATH.
 */
export function servicePath({ nodePath = nodeCommand(), pathValue = process.env.PATH ?? "", binDir = null, home = os.homedir(), installDirs = cliInstallDirs() } = {}) {
  const dirs = [path.dirname(nodePath)];
  for (const tool of ["claude", "codex", "tailscale"]) {
    const found = findOnPath(tool, tool === "tailscale" ? pathValue : cliSearchPath(pathValue, home, installDirs));
    if (found) dirs.push(path.dirname(found));
  }
  if (binDir) dirs.push(binDir);
  dirs.push(...SYSTEM_PATH_DIRS);
  return [...new Set(dirs.map((dir) => path.resolve(dir)))].join(path.delimiter);
}
