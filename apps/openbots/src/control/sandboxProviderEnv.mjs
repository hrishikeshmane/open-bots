// The Bots instances' environment names: which names the
// launcher manages, the owner's own Claude Code provider variables it carries to the Bots (provider
// names only; a credential only where Claude's scrub keeps it from a Bot's shell) and the names it
// last wrote, and the extra environment `$OPEN_BOTS_HOME_POINTERS` and `$OPEN_BOTS_PROVIDER_ENV` may
// set (never a reserved or a loader name). sandbox.mjs builds the instances' environment from these.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { envPairs } from "../paths.mjs";
import { writeWhole } from "../pidFile.mjs";

/**
 * The names of the bots instances' T3 `environment` the launcher manages (the adapter's
 * MANAGED_BOTS_ENVIRONMENT lists the same; test/sandbox.test.mjs checks): a managed name the
 * launcher no longer sends is removed from the instance. The names of `$OPEN_BOTS_HOME_POINTERS`
 * and `$OPEN_BOTS_PROVIDER_ENV` are managed too while they are set (extraEnvironmentNames).
 */
export const MANAGED_BOTS_ENVIRONMENT = Object.freeze(["PATH", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE", "TMPDIR", "CLAUDE_CODE_TMPDIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR", "CLAUDE_CODE_SUBPROCESS_ENV_SCRUB", "OPEN_BOTS_SETTINGS_ID"]);

/**
 * The provider variables the owner's Claude Code reaches Claude with, by name: the switches
 * (Bedrock, Vertex, Foundry, Mantle and their skip-auth twins), every AWS_* and ANTHROPIC_* name,
 * and the Vertex region and project names. Never a launcher-managed name (AWS_CONFIG_FILE…).
 */
export const isProviderEnvName = (name) =>
  !MANAGED_BOTS_ENVIRONMENT.includes(name) &&
  /^(CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY|MANTLE)|CLAUDE_CODE_SKIP_(BEDROCK|VERTEX|FOUNDRY)_AUTH|AWS_[A-Z0-9_]+|ANTHROPIC_[A-Z0-9_]+|CLOUD_ML_REGION|VERTEX_REGION_[A-Z0-9_]+|GOOGLE_CLOUD_PROJECT|GOOGLE_APPLICATION_CREDENTIALS)$/.test(name);

/** A provider variable that holds a credential: stored as sensitive, so T3 never shows its value to a client. */
export const isSecretEnvName = (name) => (/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS?)($|_)/.test(name) && name !== "GOOGLE_APPLICATION_CREDENTIALS") || name === "ANTHROPIC_CUSTOM_HEADERS";

/** A URL that carries a user name or password (a gateway address with its credential in it). */
export const hasUrlCredentials = (value) => {
  try {
    const url = new URL(value);
    return url.username !== "" || url.password !== "";
  } catch {
    return false;
  }
};

/**
 * The provider variables of the owner's own Claude Code: the `env` block of its settings
 * (`$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`), provider names only
 * (isProviderEnvName), read every time it is asked (a launcher start, each provider look), so a
 * rotated token is the one the next Bot session gets. Read only; nothing is copied anywhere but the
 * Bots instance's environment in the server's own settings (denied to Bots). As the owner's Claude
 * Code does, these win over the shell's. `[{ name, value, sensitive }]`; `[]` with no settings
 * file; null when the file is there but can't be read (the owner's Claude Code writing it): the
 * caller leaves the instance as it is rather than take that for "dropped". Off macOS, where
 * nothing keeps a credential from a Bot's shell, settings that carry one give nothing at all (a
 * provider switch without its key would break the Bots): there a key reaches the Bots only through
 * setup's own question (service.env).
 */
export function ownerProviderEnvironment({ env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const dir = typeof env.CLAUDE_CONFIG_DIR === "string" && path.isAbsolute(env.CLAUDE_CONFIG_DIR) ? env.CLAUDE_CONFIG_DIR : path.join(home, ".claude");
  // $OPEN_BOTS_CLAUDE_SETTINGS: another file (the launcher's tests point it at none, so they never read the owner's).
  const file = typeof env.OPEN_BOTS_CLAUDE_SETTINGS === "string" && env.OPEN_BOTS_CLAUDE_SETTINGS !== "" ? env.OPEN_BOTS_CLAUDE_SETTINGS : path.join(dir, "settings.json");
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    return error?.code === "ENOENT" ? [] : null;
  }
  const block = settings?.env;
  if (block === null || typeof block !== "object" || Array.isArray(block)) return [];
  const entries = Object.entries(block)
    .filter(([name, value]) => isProviderEnvName(name) && typeof value === "string" && value !== "" && !/[\r\n\0]/.test(value))
    .map(([name, value]) => ({ name, value, sensitive: isSecretEnvName(name) || hasUrlCredentials(value) }))
    // Claude's scrub goes by name: a credential inside an address would still reach a Bot's shell, so it is never carried.
    .filter((entry) => !hasUrlCredentials(entry.value));
  // A credential goes to Bot sessions only where the scrub keeps it from their shells (SUBPROCESS_SCRUB_ENV: macOS).
  return platform === "darwin" || !entries.some((entry) => entry.sensitive) ? entries : [];
}

/**
 * `current` (an instance environment) without the provider variables the owner's settings no
 * longer set (`owner`: ownerProviderEnvironment), so a removed key or switch goes from the Bots too.
 * Only names this launcher wrote from those settings (`written`: readOwnerProviderNames).
 */
export const withoutStaleProviderEnvironment = (current, owner, written) => {
  const names = new Set(owner.map((entry) => entry.name));
  return (Array.isArray(current) ? current : []).filter((entry) => !(written.has(entry?.name) && !names.has(entry.name)));
};

const OWNER_PROVIDER_NAMES_FILE = "owner-provider-env.json";

/** The provider names this launcher last put on the bots instance from the owner's settings (`<control>/owner-provider-env.json`): only these are ever taken away again, never a variable the owner set on the instance themselves. */
export function readOwnerProviderNames(controlDir) {
  try {
    const names = JSON.parse(fs.readFileSync(path.join(controlDir, OWNER_PROVIDER_NAMES_FILE), "utf8"));
    return new Set(Array.isArray(names) ? names.filter((name) => typeof name === "string" && isProviderEnvName(name)) : []);
  } catch {
    return new Set();
  }
}

/** Records them (names only, never a value); a write that fails leaves the old list, which only keeps an entry longer. */
export function writeOwnerProviderNames(controlDir, names) {
  const next = [...new Set(names)].toSorted();
  if (JSON.stringify(next) === JSON.stringify([...readOwnerProviderNames(controlDir)].toSorted())) return;
  try {
    fs.mkdirSync(controlDir, { recursive: true, mode: 0o700 });
    writeWhole(path.join(controlDir, OWNER_PROVIDER_NAMES_FILE), `${JSON.stringify(next)}\n`);
  } catch {
    // Kept as it was.
  }
}

/** Names the extra environment can never set: the launcher's own, and the homes T3 sets per instance. */
const RESERVED_ENV_NAMES = Object.freeze(new Set([...MANAGED_BOTS_ENVIRONMENT, "HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "ZDOTDIR"]));

/** Names that change how a program loads or which startup file a shell runs: never extra environment. */
const LOADER_ENV_NAME = /^(LD_|DYLD_)|^(NODE_OPTIONS|BASH_ENV|ENV)$/;

/** paths.mjs envPairs without the reserved names or the loader's. */
export const extraEnvPairs = (name, env = process.env) => envPairs(name, env).filter(([key]) => !RESERVED_ENV_NAMES.has(key) && !LOADER_ENV_NAME.test(key));

/** The names `$OPEN_BOTS_HOME_POINTERS` and `$OPEN_BOTS_PROVIDER_ENV` may set: managed while they are set. */
export function extraEnvironmentNames(env = process.env) {
  return [...new Set([...extraEnvPairs("OPEN_BOTS_HOME_POINTERS", env), ...extraEnvPairs("OPEN_BOTS_PROVIDER_ENV", env)].map(([name]) => name))];
}

/**
 * `$OPEN_BOTS_PROVIDER_ENV` (`NAME=value,…`) as instance `environment` entries: variables every
 * Bot session of both instances (claude-bots, codex-bots) starts with, e.g. a wrapper's own
 * switches for first-run setup or MCP seeding.
 */
export function providerExtraEnvironment(env = process.env) {
  return extraEnvPairs("OPEN_BOTS_PROVIDER_ENV", env).map(([name, value]) => ({ name, value }));
}
