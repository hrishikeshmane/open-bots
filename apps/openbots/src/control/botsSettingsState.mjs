// The bots settings' own files and what reads them (botsSettings.mjs writes them): the launcher's
// state (<state>/control/bots-settings.state.json), the super-user options (bots-options.json) and the
// settings.json in the bots config dir, each read through the guarded reader (unreadable: reported,
// never thrown); the models the settings let Bots run; whether connector grants may act.
import * as fs from "node:fs";

import { botFolderPaths } from "./bots.mjs";
import { roomSeatFolders } from "./roomSeats.mjs";
import { GuardError, readManaged } from "./fsguard.mjs";
import { MCP_POLICY_NAME } from "./mcpPolicy.mjs";
import { botsSandboxSupport } from "./sandbox.mjs";
import { COMPUTER_SERVER } from "../computer/tools.mjs";
import { ASK_RULE, MAX_ASK_RULES } from "./botsPolicy.mjs";

const unique = (values) => [...new Set(values)];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export const SETTINGS_FILE = "settings.json";
/** Claude's own state file in CLAUDE_CONFIG_DIR; holds user-scope `mcpServers`. */
export const CLAUDE_STATE_FILE = ".claude.json";
export const STATE_FILE = "bots-settings.state.json";
export const OPTIONS_FILE = "bots-options.json";
const MAX_SETTINGS_BYTES = 4 * 1024 * 1024;

/**
 * The models that resolve for Bot sessions on this host, from the bots settings (`settings` parsed,
 * or null): the keys of `modelOverrides`. A wrapper may pass the same overrides and an
 * `availableModels` list in a `--settings` flag at every launch, and Claude replaces a requested
 * model outside that list with its own default (Opus) without a word: checked offline, (o).
 * `restricted: false` (no overrides): every model T3 lists may run. A key is no proof the model
 * runs (fresh-install QA FI-02: Haiku 4.5's Bedrock profile was rejected), so `hostHaiku` names
 * the host's own default Haiku (ANTHROPIC_DEFAULT_HAIKU_MODEL in the bots settings' `env`, else
 * the launcher's environment, which Bot sessions inherit) as a listed slug (a Bedrock id is mapped
 * back through the overrides), or null: T3's titles run on it (t3Settings `botsTextGenerationModel`).
 */
export function botsModelsInfo(settings, { env = process.env } = {}) {
  const overrides = isRecord(settings) && isRecord(settings.modelOverrides) ? settings.modelOverrides : null;
  const available = overrides === null ? [] : Object.keys(overrides).filter((key) => typeof overrides[key] === "string" && overrides[key] !== "").sort();
  const settingsEnv = isRecord(settings) && isRecord(settings.env) ? settings.env : {};
  const named = [settingsEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL, env?.ANTHROPIC_DEFAULT_HAIKU_MODEL].find((value) => typeof value === "string" && value.trim() !== "")?.trim() ?? null;
  let hostHaiku = null;
  if (named !== null && /^[\w.:/[\]-]{1,200}$/.test(named)) {
    if (available.length === 0) hostHaiku = /haiku/i.test(named) ? named : null;
    else hostHaiku = available.includes(named) ? named : (available.find((key) => overrides[key] === named) ?? null);
  }
  return available.length > 0 ? { restricted: true, available, source: "modelOverrides", hostHaiku } : { restricted: false, available: [], source: null, hostHaiku };
}

/**
 * `botsModelsInfo` of the bots settings as they are now (an unreadable or missing file: unrestricted),
 * for the limits worker's model guard (limits/models.mjs).
 */
export function readBotsModels(paths, { env = process.env } = {}) {
  const settings = fs.existsSync(paths.claudeBotsDir) ? readJson(paths.claudeBotsDir, [SETTINGS_FILE]).value : null;
  return botsModelsInfo(settings, { env });
}

export const DEFAULT_OPTIONS = Object.freeze({
  version: 1,
  /** "required": Bot sessions refuse to start without a working sandbox. "optional": Claude warns and runs Bash unsandboxed. */
  sandbox: "required",
  /** User-scope MCP servers (from the config dir's .claude.json) a super user opted in to. */
  userMcpServers: [],
  /**
   * Connector grants that write, send or delete while Bash runs unsandboxed. Off: such grants
   * are refused and installed ones paused. On only with UNSANDBOXED_CONNECTORS_CONFIRM.
   */
  unsandboxedConnectors: false,
});

/**
 * Why acting grants need the sandbox: an unsandboxed shell command runs as the user, so it can
 * read the Executor key and the control token (and Executor's /proc environment) and call
 * Executor or this API directly for every app and class, self-granting included.
 */
export const UNSANDBOXED_CONNECTORS_WARNING = "Without the sandbox, approving any shell command can give this Bot full access to every connected app.";
/** The `confirm` value `PUT /v1/bots-provider/options { unsandboxedConnectors: true }` needs. */
export const UNSANDBOXED_CONNECTORS_CONFIRM = "full-access-to-every-connected-app";

/**
 * Whether connector grants may act (write, send, delete): only while Bash runs in a required,
 * available sandbox, or after the explicit opt-in. Read-only grants are always allowed.
 */
export function connectorSandboxPolicy(paths, { env = process.env, options = readOptions(paths.controlDir) } = {}) {
  const sandbox = botsSandboxSupport(paths, { env });
  // Hand-kept settings that run commands outside the sandbox: with any, it does not count as on.
  const settings = fs.existsSync(paths.claudeBotsDir) ? readJson(paths.claudeBotsDir, [SETTINGS_FILE]).value : null;
  const escapes = sandboxEscapes(settings);
  const sandboxed = sandbox.available && options.sandbox === "required" && escapes.length === 0;
  const unsandboxedOptIn = options.unsandboxedConnectors === true;
  return { sandboxed, unsandboxedOptIn, nonReadAllowed: sandboxed || unsandboxedOptIn, available: sandbox.available, required: options.sandbox === "required", missing: sandbox.missing, escapes };
}

/**
 * Preserved bots-settings keys that let commands run outside Claude's sandbox (an excluded
 * `docker`, a forwarded socket, the weaker nested sandbox): with any of them an approved shell
 * command can still read the Executor key, so the connector rule treats the sandbox as off.
 * The launcher keeps them (they are the user's), it only says so (`policy.escapes`).
 */
export function sandboxEscapes(settings) {
  const sandbox = isRecord(settings?.sandbox) ? settings.sandbox : {};
  const network = isRecord(sandbox.network) ? sandbox.network : {};
  const out = [];
  if (Array.isArray(sandbox.excludedCommands) && sandbox.excludedCommands.length > 0) out.push("sandbox.excludedCommands");
  for (const [holder, prefix] of [
    [sandbox, "sandbox"],
    [network, "sandbox.network"],
  ]) {
    if (Array.isArray(holder.allowUnixSockets) && holder.allowUnixSockets.length > 0) out.push(`${prefix}.allowUnixSockets`);
    if (holder.allowAllUnixSockets === true) out.push(`${prefix}.allowAllUnixSockets`);
  }
  if (sandbox.enableWeakerNestedSandbox === true) out.push("sandbox.enableWeakerNestedSandbox");
  return out;
}

/**
 * Bot folders the last ensure did not list (made straight through T3, renamed, or copied in):
 * the control API runs an ensure when the Bots listing finds one, so its root files get their
 * literal sandbox write denies before a session starts there.
 */
/** Room seats the last ensure couldn't isolate in full (a cap cut their deny plan, or their settings would be over the size Claude reads), or null when it can't tell. */
export function seatsNotIsolated(paths) {
  const state = readState(paths.controlDir);
  const truncated = state.seatIsolation?.truncated;
  return Array.isArray(truncated) ? truncated : null;
}

export function uncoveredBotFolders(paths) {
  const listed = readState(paths.controlDir).managed?.botFolders;
  const known = new Set(Array.isArray(listed) ? listed : []);
  return [...botFolderPaths(paths), ...roomSeatFolders(paths)].filter((folder) => !known.has(folder));
}

/**
 * `{ value, invalid, raw?, problem? }`: an unreadable file (a planted symlink, a FIFO, over
 * MAX_SETTINGS_BYTES) is reported as `problem` instead of thrown, so a Bot cannot brick
 * `ensure` (and with it the policy) by growing or replacing one of these files.
 */
export function readJson(root, segments, { allowDot = false } = {}) {
  let raw;
  try {
    raw = readManaged(root, segments, { maxBytes: MAX_SETTINGS_BYTES, allowDot });
  } catch (error) {
    if (!(error instanceof GuardError)) throw error;
    return { value: null, invalid: false, problem: `${segments.join("/")}: ${error.message}` };
  }
  if (raw === null) return { value: null, invalid: false };
  try {
    return { value: JSON.parse(raw.toString("utf8")), invalid: false };
  } catch {
    return { value: null, invalid: true, raw };
  }
}

/** What the last ensure paused or did not pin: `{ suspended, mismatched }` (Bot ids). */
export function connectorEnsureState(paths) {
  const state = readState(paths.controlDir);
  const list = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
  return { suspended: list(state.connectorsSuspended), mismatched: list(state.connectorsMismatched), aboveCap: list(state.connectorsAboveCap) };
}

/** The launcher's own state; unreadable or invalid means empty (the policy is rebuilt from paths and options, fail-closed). */
export function readState(controlDir) {
  const file = readJson(controlDir, [STATE_FILE]);
  if (isRecord(file.value)) return file.value;
  const problem = file.problem ?? (file.invalid ? `${STATE_FILE}: not valid JSON` : null);
  return { askRules: [], managed: {}, seenMcpServers: [], lastScrub: null, mcpAudit: null, ...(problem ? { problem } : {}) };
}

export function validateAskRules(rules) {
  if (!Array.isArray(rules) || rules.length > MAX_ASK_RULES) throw new GuardError(400, `rules must be an array of at most ${MAX_ASK_RULES}`);
  for (const rule of rules) {
    if (typeof rule !== "string" || !ASK_RULE.test(rule)) throw new GuardError(400, `not a connector tool rule: ${String(rule).slice(0, 80)}`);
  }
  return unique(rules);
}

/** The super-user options (sandbox opt-out, opted-in user MCP servers), defaults when unset. */
export function readOptions(controlDir) {
  // Unreadable options fall back to the defaults (sandbox required, no opt-ins): fail-closed.
  const stored = readJson(controlDir, [OPTIONS_FILE]).value;
  if (!isRecord(stored)) return { ...DEFAULT_OPTIONS };
  return {
    version: 1,
    sandbox: stored.sandbox === "optional" ? "optional" : "required",
    userMcpServers: Array.isArray(stored.userMcpServers)
      ? unique(stored.userMcpServers.filter((name) => typeof name === "string" && MCP_POLICY_NAME.test(name)))
      : [],
    unsandboxedConnectors: stored.unsandboxedConnectors === true,
  };
}

export function validateOptions(patch, current) {
  if (!isRecord(patch)) throw new GuardError(400, "options must be an object");
  const next = { ...current };
  if (patch.sandbox !== undefined) {
    if (patch.sandbox !== "required" && patch.sandbox !== "optional") throw new GuardError(400, 'sandbox must be "required" or "optional"');
    next.sandbox = patch.sandbox;
  }
  if (patch.userMcpServers !== undefined) {
    if (!Array.isArray(patch.userMcpServers) || patch.userMcpServers.length > 64) throw new GuardError(400, "userMcpServers must be an array of at most 64 names");
    // Claude's allowlist accepts only letters, digits, `_` and `-` in a name; any other opt-in could never connect.
    for (const name of patch.userMcpServers) {
      if (typeof name !== "string" || !MCP_POLICY_NAME.test(name)) throw new GuardError(400, `invalid MCP server name ${String(name).slice(0, 64)}`);
      if (name === COMPUTER_SERVER) throw new GuardError(400, `"${COMPUTER_SERVER}" is the Bots' own browser; turn it on per Bot instead`);
    }
    next.userMcpServers = unique(patch.userMcpServers);
  }
  if (patch.unsandboxedConnectors !== undefined) {
    if (typeof patch.unsandboxedConnectors !== "boolean") throw new GuardError(400, "unsandboxedConnectors must be true or false");
    // Its own confirm: a generic options save (e.g. the sandbox opt-out) never turns this on.
    if (patch.unsandboxedConnectors && patch.confirm !== UNSANDBOXED_CONNECTORS_CONFIRM) {
      throw new GuardError(409, `${UNSANDBOXED_CONNECTORS_WARNING} To allow it anyway, send confirm: "${UNSANDBOXED_CONNECTORS_CONFIRM}".`, "confirm_required");
    }
    next.unsandboxedConnectors = patch.unsandboxedConnectors;
  }
  return next;
}
