// The bots settings' own files and what reads them (botsSettings.mjs writes them): the launcher's
// state (<state>/control/bots-settings.state.json), the super-user options (bots-options.json) and the
// settings.json in the bots config dir, each read through the guarded reader (unreadable: reported,
// never thrown); the models the settings let Bots run; whether connector grants may act.
import * as fs from "node:fs";
import * as path from "node:path";

import { lockHolder } from "../lock.mjs";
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
export const MAX_SETTINGS_BYTES = 4 * 1024 * 1024;
/**
 * The largest settings file Claude reads: one byte more and it ignores the whole file, and with it
 * the sandbox, every deny and the tool guard ("File exceeds maxBytes limit": 2,097,152 bytes read,
 * 2,097,153 ignored, measured on Claude 2.1.345; verify:bots-offline (size-limit) measures it again
 * on every run). The launcher never leaves a Bots settings file larger than this on disk: the bots
 * settings get the lock-down instead (botsSettings.mjs), a Bot folder's its own (botFolderSettings.mjs).
 */
export const CLAUDE_SETTINGS_MAX_BYTES = 2 * 1024 * 1024;
/**
 * A new Bot is refused (409 `sandbox_limit`, botsSettings.mjs assertRoomForBot) when the bots
 * settings would pass this: 256 KiB under Claude's limit, room for what grows without a new Bot.
 * The largest of those, every learned MCP server name at its cap (768 names of 64 characters, each
 * a deny rule and two server entries), takes 200 KB (measured: test/botsSettingsBound.test.mjs);
 * the rest (host skills, host instructions) are a few KB on a real host.
 */
export const BOTS_SETTINGS_CREATE_LIMIT = CLAUDE_SETTINGS_MAX_BYTES - 256 * 1024;

/** The ensure's sentence when the bots settings would be larger than Claude reads (the lock-down is written instead). */
export function lockdownProblem(bytes, limit) {
  return `Every Bot is stopped from using tools: their safety settings would be ${bytes} bytes, more than the ${limit} Claude reads, so OpenBots wrote a lock-down instead (no commands, no files, no apps). Delete Bots or group chats you no longer use, and they work again.`;
}

/**
 * What the last ensure wrote, against Claude's limit: `{ bytes, written, limit, createLimit, locked }`
 * (`bytes`: the full settings' size, written or not; `locked`: the lock-down is on disk), or null
 * before the first ensure that recorded it.
 */
export function settingsSizeOf(state) {
  const size = isRecord(state?.settingsSize) ? state.settingsSize : null;
  if (size === null || !Number.isInteger(size.bytes)) return null;
  return {
    bytes: size.bytes,
    written: Number.isInteger(size.written) ? size.written : size.bytes,
    limit: Number.isInteger(size.limit) ? size.limit : CLAUDE_SETTINGS_MAX_BYTES,
    createLimit: Number.isInteger(size.createLimit) ? size.createLimit : BOTS_SETTINGS_CREATE_LIMIT,
    locked: size.locked === true,
  };
}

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

/** The bots settings as they are now (readJson), for a report: `value: null` when the Bots aren't set up, and their config dir is never made by looking. */
export const readBotsSettings = (paths) => (fs.existsSync(paths.claudeBotsDir) ? readJson(paths.claudeBotsDir, [SETTINGS_FILE], { makeRoot: false }) : { value: null, invalid: false });

/**
 * `botsModelsInfo` of the bots settings as they are now (an unreadable or missing file: unrestricted),
 * for the limits worker's model guard (limits/models.mjs).
 */
export function readBotsModels(paths, { env = process.env } = {}) {
  const settings = readBotsSettings(paths).value;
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
  const settings = readBotsSettings(paths).value;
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
export function readJson(root, segments, { allowDot = false, makeRoot = true } = {}) {
  let raw;
  try {
    raw = readManaged(root, segments, { maxBytes: MAX_SETTINGS_BYTES, allowDot, makeRoot });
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

/** The lock every ensure of the Bots' settings holds (botsSettings.mjs ensureBotsSettings), in the control dir. */
export const BOTS_SETTINGS_LOCK = "bots-settings.lock";

/** Another process's ensure has held the lock this long before readiness names it (one at 400 Bots takes about 4 s). */
export const SETTINGS_LOCK_SLOW_MS = 15_000;

/**
 * What readiness says while another process holds the Bots' settings lock for longer than
 * SETTINGS_LOCK_SLOW_MS (a command paused or stuck mid-write: nothing new is written until it
 * ends), or null. Read from the lock itself, so it goes when the holder does.
 */
export function settingsLockProblem(paths, { now = Date.now() } = {}) {
  const holder = lockHolder(path.join(paths.controlDir, BOTS_SETTINGS_LOCK));
  if (holder === null || holder.ours || now - holder.at < SETTINGS_LOCK_SLOW_MS) return null;
  const pid = holder.pid === null ? "" : ` (pid ${holder.pid})`;
  return `Another OpenBots command${pid} has been changing the Bots' safety settings for ${Math.round((now - holder.at) / 1000)} s, so OpenBots can't update them: new Bots can't be made until it ends. If it is stuck, stop it${pid}.`;
}

/** Whether another process holds the Bots' settings lock now (an ensure would have to wait for it). */
export function settingsLockBusy(paths) {
  const holder = lockHolder(path.join(paths.controlDir, BOTS_SETTINGS_LOCK));
  return holder !== null && !holder.ours;
}
