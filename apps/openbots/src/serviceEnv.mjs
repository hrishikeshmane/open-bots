// What the always-on service runs with (docs/design/install-v04.md §3.5, §4.7): a service doesn't
// inherit the shell `openbots start` used to read, so setup saves <root>/config/service.env (0600,
// in the Bot-denied config dir): a built PATH (node's, claude's, codex's and tailscale's dirs, the
// command's dir, the system dirs) and the provider variables setup was told to keep. The launcher
// applies it itself in `openbots run` and in the cron lines' `start --from-service`, the same way
// under systemd, launchd and cron (no EnvironmentFile syntax to agree with).
import * as fs from "node:fs";
import * as path from "node:path";

import { SYSTEM_PATH_DIRS, findOnPath } from "./control/sandbox.mjs";

export const SERVICE_ENV_FILE = "service.env";
const HEADER = "# OpenBots service environment, written by `openbots setup` (one NAME=value per line)";

/** Provider variables setup offers to keep, never their values in its output. Secrets need their own yes. */
export const PROVIDER_VARIABLES = Object.freeze([
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "AWS_REGION",
  "AWS_PROFILE",
  "AWS_CONFIG_FILE",
  "AWS_SHARED_CREDENTIALS_FILE",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "ANTHROPIC_VERTEX_PROJECT_ID",
  "CLOUD_ML_REGION",
]);
export const SECRET_VARIABLES = Object.freeze(["ANTHROPIC_API_KEY"]);

export const serviceEnvFile = (layout) => path.join(layout.root, "config", SERVICE_ENV_FILE);

/** `{ NAME: value }` from service.env (null: no file). Lines that aren't NAME=value are skipped. */
export function readServiceEnv(layout) {
  let text;
  try {
    text = fs.readFileSync(serviceEnvFile(layout), "utf8");
  } catch {
    return null;
  }
  const env = {};
  for (const line of text.split("\n")) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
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

/** Puts service.env's variables into `target` (process.env), its PATH included. Returns the names applied. */
export function applyServiceEnv(layout, target = process.env) {
  const env = readServiceEnv(layout);
  if (env === null) return [];
  for (const [name, value] of Object.entries(env)) target[name] = value;
  return Object.keys(env);
}

/**
 * The service's PATH: the dirs of node (this process's), claude, codex and tailscale as found on
 * `pathValue`, the command's dir, then the system dirs. Never the rest of the shell's PATH.
 */
export function servicePath({ nodePath = process.execPath, pathValue = process.env.PATH ?? "", binDir = null } = {}) {
  const dirs = [path.dirname(nodePath)];
  for (const tool of ["claude", "codex", "tailscale"]) {
    const found = findOnPath(tool, pathValue);
    if (found) dirs.push(path.dirname(found));
  }
  if (binDir) dirs.push(binDir);
  dirs.push(...SYSTEM_PATH_DIRS);
  return [...new Set(dirs.map((dir) => path.resolve(dir)))].join(path.delimiter);
}
