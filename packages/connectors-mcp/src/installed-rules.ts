/**
 * Checks against what is actually installed in the Bot folder, not just what the bundle says.
 *
 * - `claudeInstalledRules` reads the Claude settings files (the Bot's `.claude/settings.json` and
 *   `settings.local.json`, plus any user-level settings of the Bot provider instance) fresh on every
 *   check, and answers whether a tool is on `permissions.ask`. It checks content, not a hash, so
 *   rules the app merges in survive.
 * - `checkMcpJson` verifies the Bot's `.mcp.json`: exactly one entry launches this process with its
 *   exact argv and environment, under the server key it enforces, and every other entry that runs
 *   this adapter for the Bot sits under the key its mode implies, with no repeated flags.
 *   Otherwise the CLI would prefix tools with one key (and apply that key's rules) while the
 *   adapter enforces another.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { LAUNCH_ENV_KEYS } from "./config.ts";
import { DEFAULT_SERVER_NAME, serverKeys } from "./naming.ts";

export interface InstalledRules {
  /** Whether the installed CLI rules ask before this qualified tool (`mcp__<server>__<tool>`) runs. */
  asks(qualifiedName: string): boolean;
}

const readJson = (path: string): unknown => {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // An unparseable settings file is treated as absent: it grants no ask rules.
    return undefined;
  }
};

const askRules = (doc: unknown): string[] => {
  if (typeof doc !== "object" || doc === null) return [];
  const permissions = (doc as { permissions?: unknown }).permissions;
  if (typeof permissions !== "object" || permissions === null) return [];
  const ask = (permissions as { ask?: unknown }).ask;
  return Array.isArray(ask) ? ask.filter((rule): rule is string => typeof rule === "string") : [];
};

/** Claude settings files for a Bot: project, project-local, then any extra (user-level) files. */
export const claudeSettingsFiles = (botDir: string, extra: readonly string[] = []): string[] => [
  join(botDir, ".claude", "settings.json"),
  join(botDir, ".claude", "settings.local.json"),
  ...extra,
];

export const claudeInstalledRules = (files: readonly string[]): InstalledRules => ({
  asks(qualifiedName: string): boolean {
    const server = /^mcp__([\w-]+?)__/.exec(qualifiedName)?.[1];
    const forms = new Set([qualifiedName, ...(server === undefined ? [] : [`mcp__${server}__*`, `mcp__${server}`])]);
    return files.some((file) => askRules(readJson(file)).some((rule) => forms.has(rule.trim())));
  },
});

/**
 * `serve` runs only under the Claude config whose user settings carry this Bot's ask rules:
 * `CLAUDE_CONFIG_DIR` (which Claude passes to stdio servers) must be set and resolve to the
 * directory of every `--claude-settings` file. Otherwise the session's own rules apply (its
 * permission mode, its allow rules) and a send could run without a card.
 */
export const checkClaudeConfigDir = (configDir: string | undefined, settingsFiles: readonly string[]): void => {
  if (settingsFiles.length === 0) {
    throw new Error("serve needs --claude-settings (CONNECTORS_CLAUDE_SETTINGS): the user settings of the Claude config that runs this Bot");
  }
  if (configDir === undefined || configDir.trim() === "") {
    throw new Error("CLAUDE_CONFIG_DIR is not set: this adapter runs only in a Claude session under the config dir it was installed for");
  }
  const want = real(configDir);
  for (const file of settingsFiles) {
    if (real(dirname(file)) !== want) {
      throw new Error(`This session's CLAUDE_CONFIG_DIR (${configDir}) is not the config dir this adapter was installed for (${dirname(file)}); refusing to serve`);
    }
  }
};

interface McpEntry {
  readonly command?: unknown;
  readonly args?: unknown;
  readonly env?: unknown;
}

/** Options that take a value (both `--name value` and `--name=value`); a second occurrence is refused. */
const VALUE_FLAGS = new Set(["--bot", "--apps", "--bot-dir", "--mode", "--server-name"]);

/**
 * Every occurrence of a value flag, in both spellings. A repeated flag is refused everywhere
 * (parseArgs keeps the LAST value, a reader of `args[indexOf(flag) + 1]` the first).
 */
const flagValues = (args: readonly string[], name: string): string[] => {
  const values: string[] = [];
  args.forEach((arg, index) => {
    if (arg === name) values.push(args[index + 1] ?? "");
    else if (arg.startsWith(`${name}=`)) values.push(arg.slice(name.length + 1));
  });
  return values;
};

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/** What launched this process: the interpreter, its own flags and the argv after it. */
export interface SelfLaunch {
  /** `process.execPath`. */
  readonly execPath: string;
  /** `process.execArgv` (interpreter flags written before the script in `.mcp.json`). */
  readonly execArgv: readonly string[];
  /** `process.argv.slice(1)`: the script path (absolute), then its arguments. */
  readonly argv: readonly string[];
  /** The process environment: an entry's `env` must be what this process got. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

export interface McpJsonExpectation {
  readonly botId: string;
  /** This adapter's script (`cli.ts`); compared by resolved path. */
  readonly cliPath: string;
  /** The server key this process enforces (`connectors` or `connectors-unattended`). */
  readonly serverKey: string;
  /** How this process was started; its entry must match it exactly. */
  readonly self: SelfLaunch;
}

/** The entry's `[command, ...args]` is exactly this process: same interpreter, flags, script and arguments. */
const launchedSelf = (entry: McpEntry, args: readonly string[], expected: McpJsonExpectation): boolean => {
  if (typeof entry.command !== "string" || !isAbsolute(entry.command)) return false;
  if (real(entry.command) !== real(expected.self.execPath)) return false;
  const want = [...expected.self.execArgv, ...expected.self.argv];
  if (args.length !== want.length) return false;
  const script = expected.self.execArgv.length;
  const sameArgs = args.every((arg, index) => (index === script ? isAbsolute(arg) && real(arg) === real(want[index] as string) : arg === want[index]));
  if (!sameArgs) return false;
  // The entry's environment is applied on top of the CLI's: every variable it sets is ours.
  const env = typeof entry.env === "object" && entry.env !== null ? (entry.env as Record<string, unknown>) : {};
  return Object.entries(env).every(([key, value]) => typeof value === "string" && expected.self.env[key] === value);
};

/**
 * Refuse to run unless the Bot's `.mcp.json` launches THIS process, exactly, under the server key
 * it enforces:
 *   - exactly one entry has this process's argv (interpreter by resolved path, interpreter flags,
 *     the script by resolved path, every argument verbatim) and environment, and it is registered
 *     under `expected.serverKey` (`connectors` interactive, `connectors-unattended` unattended);
 *   - every other entry that runs this adapter script (by resolved path, or any
 *     `connectors-mcp/src/cli.ts`) for this Bot sits under the key its own `--mode` implies;
 *   - no such entry repeats a value flag (`--bot`, `--apps`, `--bot-dir`, `--mode`, `--server-name`).
 * Otherwise the CLI could prefix tools with (and apply the rules of) another key than the one the
 * adapter enforces, or run it with arguments other than the ones that were reviewed.
 */
export const checkMcpJson = (botDir: string, expected: McpJsonExpectation): void => {
  const path = join(botDir, ".mcp.json");
  const doc = readJson(path) as { mcpServers?: Record<string, McpEntry> } | undefined;
  if (doc === undefined || typeof doc.mcpServers !== "object" || doc.mcpServers === null) {
    throw new Error("The Bot's .mcp.json is missing or unreadable; install the bundle's mcp.json");
  }
  const ownScript = real(expected.cliPath);
  let self: string | undefined;
  for (const [key, entry] of Object.entries(doc.mcpServers)) {
    if (typeof entry !== "object" || entry === null) continue;
    const args = Array.isArray(entry.args) ? entry.args.filter((a): a is string => typeof a === "string") : [];
    const runsAdapter = args.some((arg) => (isAbsolute(arg) && real(arg) === ownScript) || /(^|[\\/])connectors-mcp[\\/]src[\\/]cli\.ts$/.test(arg));
    if (!runsAdapter) continue;
    for (const name of VALUE_FLAGS) {
      if (flagValues(args, name).length > 1) throw new Error(`.mcp.json entry "${key}" gives ${name} more than once; regenerate and reinstall the bundle`);
    }
    if (flagValues(args, "--bot")[0] !== expected.botId) continue;
    const env = (typeof entry.env === "object" && entry.env !== null ? entry.env : {}) as Record<string, unknown>;
    const stray = Object.keys(env).filter((name) => !LAUNCH_ENV_KEYS.has(name));
    if (stray.length > 0) {
      throw new Error(`.mcp.json entry "${key}" sets environment variables the adapter never generates (${stray.join(", ")}); regenerate and reinstall the bundle`);
    }
    const mode = flagValues(args, "--mode")[0] ?? (typeof env.CONNECTORS_MODE === "string" ? env.CONNECTORS_MODE : "interactive");
    const base = flagValues(args, "--server-name")[0] ?? (typeof env.CONNECTORS_SERVER_NAME === "string" ? env.CONNECTORS_SERVER_NAME : DEFAULT_SERVER_NAME);
    const keys = serverKeys(base);
    const want = mode === "unattended" ? keys.unattended : keys.interactive;
    if (key !== want) {
      throw new Error(`.mcp.json registers a ${mode} connectors entry under "${key}" instead of "${want}"; regenerate and reinstall the bundle`);
    }
    if (launchedSelf(entry, args, expected)) {
      if (self !== undefined) throw new Error(`.mcp.json launches this adapter twice ("${self}" and "${key}"); regenerate and reinstall the bundle`);
      self = key;
    }
  }
  if (self === undefined) {
    throw new Error("The Bot's .mcp.json has no entry that launches this adapter exactly as it runs (command, arguments and environment); regenerate and reinstall the bundle");
  }
  if (self !== expected.serverKey) {
    throw new Error(`.mcp.json registers this adapter under "${self}", but it enforces "${expected.serverKey}"; regenerate and reinstall the bundle`);
  }
};
