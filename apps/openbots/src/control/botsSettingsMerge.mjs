// buildBotsSettings: the settings.json to write, from the file as found, what this launcher wrote
// last time and managedRules' rules (botsRules.mjs). Our required keys win; what the user (or a
// wrapper) added by hand survives, unless it would let a call skip its card. Pure.
import { MCP_POLICY_NAME } from "./mcpPolicy.mjs";
import { SKILL_OVERRIDE_VALUES } from "./hostContext.mjs";
import { isGuardHookEntry } from "./t3Guard/api.mjs";
import { BOTS_OUTPUT_STYLE, MANAGED_ENV } from "./botsPolicy.mjs";

const unique = (values) => [...new Set(values)];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** A connectors-server permission rule that would let a call run without asking, unless we put it there. */
const CONNECTOR_ALLOW = /^mcp__connectors(?:-unattended)?(?:__|$)/;
/** A `computer` permission rule: ours alone (a hand-added allow of preview_confirm would skip the owner). */
const COMPUTER_ALLOW = /^mcp__computer(?:__|$)/;

/** `[{ serverName }]` entries ours first, then the user's own entries we did not write last time. */
function mergeServerEntries(current, previousNames, nextNames) {
  const previous = new Set(previousNames ?? []);
  const ours = nextNames.filter((name) => MCP_POLICY_NAME.test(name)).map((serverName) => ({ serverName }));
  const kept = (Array.isArray(current) ? current : []).filter(
    (entry) => validServerEntry(entry) && !(Object.keys(entry).length === 1 && typeof entry.serverName === "string" && previous.has(entry.serverName)),
  );
  const seen = new Set();
  return [...ours, ...kept].filter((entry) => {
    const key = JSON.stringify(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * A `deniedMcpServers` entry Claude accepts: exactly one of serverName (its regex),
 * serverCommand (non-empty string array) or serverUrl (string). Claude drops the WHOLE
 * settings file over one bad value, so anything else is not kept.
 */
function validServerEntry(entry) {
  if (!isRecord(entry) || Object.keys(entry).length !== 1) return false;
  if (entry.serverName !== undefined) return typeof entry.serverName === "string" && MCP_POLICY_NAME.test(entry.serverName);
  if (entry.serverCommand !== undefined) return Array.isArray(entry.serverCommand) && entry.serverCommand.length > 0 && entry.serverCommand.every((part) => typeof part === "string");
  if (entry.serverUrl !== undefined) return typeof entry.serverUrl === "string";
  return false;
}

/** Our entries first, then whatever else is there that we did not write last time. */
function mergeList(current, previousManaged, nextManaged) {
  const previous = new Set(previousManaged ?? []);
  const kept = (Array.isArray(current) ? current : []).filter((entry) => typeof entry === "string" && !previous.has(entry));
  return unique([...nextManaged, ...kept]);
}

/**
 * `skillOverrides`: `"off"` for each host skill we hide, then the user's own entries for other
 * names (a value Claude does not accept would void the whole file, so those are not kept).
 */
function mergeSkillOverrides(current, previousNames, nextNames) {
  const previous = new Set(Array.isArray(previousNames) ? previousNames : []);
  const ours = new Set(nextNames);
  const merged = {};
  for (const name of nextNames) merged[name] = "off";
  for (const [name, value] of Object.entries(isRecord(current) ? current : {})) {
    if (ours.has(name) || previous.has(name) || name === "__proto__" || !SKILL_OVERRIDE_VALUES.includes(value)) continue;
    merged[name] = value;
  }
  return merged;
}

/** `hooks` (without the mark's: botsGateRules.cjs unmarked) and it (`command`), last on every prompt and every tool call. */
export function withMarkHook(hooks, command) {
  const out = isRecord(hooks) ? { ...hooks } : {};
  for (const [event, matcher] of [["PreToolUse", { matcher: "*" }], ["UserPromptSubmit", {}]]) {
    out[event] = [...(Array.isArray(out[event]) ? out[event] : []), { ...matcher, hooks: [{ type: "command", command, timeout: 600 }] }];
  }
  return out;
}

/**
 * The settings object to write: `existing` (the file as found, or null),
 * `previous` (what we managed last time), `rules` from managedRules().
 */
export function buildBotsSettings(existing, previous, rules) {
  const settings = isRecord(existing) ? structuredClone(existing) : {};
  const prev = isRecord(previous) ? previous : {};
  const permissions = isRecord(settings.permissions) ? settings.permissions : {};
  permissions.deny = mergeList(permissions.deny, prev.deny, rules.deny);
  permissions.ask = mergeList(permissions.ask, prev.ask, rules.ask);
  if (permissions.allow !== undefined && !Array.isArray(permissions.allow)) delete permissions.allow;
  // Connector allow rules are ours alone: only the installed Bots' read tools, by exact name.
  // Anything else on the connectors servers (a hand-added send, `mcp__connectors__*`, the
  // unattended key) would let a non-read call run without a card, so it is dropped.
  // The same for the computer's tools: only ours (never preview_confirm, never a wildcard).
  const ownAllow = new Set(rules.allow ?? []);
  const allow = mergeList(
    (Array.isArray(permissions.allow) ? permissions.allow : []).filter((entry) => typeof entry !== "string" || !(CONNECTOR_ALLOW.test(entry) || COMPUTER_ALLOW.test(entry)) || ownAllow.has(entry)),
    prev.allow,
    rules.allow ?? [],
  );
  if (allow.length > 0 || permissions.allow !== undefined) permissions.allow = allow;
  permissions.defaultMode = "default";
  permissions.disableBypassPermissionsMode = "disable";
  permissions.disableAutoMode = "disable";
  permissions.blockReadsOutsideWorkingDirectories = true;
  settings.permissions = permissions;
  // Both spellings Claude accepts for disabling auto mode.
  settings.disableAutoMode = "disable";
  // Our environment variables win; the user's (and a wrapper's, e.g. AWS_REGION) stay.
  settings.env = { ...(isRecord(settings.env) ? settings.env : {}), ...MANAGED_ENV, ...(isRecord(rules.shellEnv) ? rules.shellEnv : {}) };
  // Models (real-Claude QA RC-03/RC-16): T3 names every Bot thread's model, so no default `model`
  // (a wrapper may seed the priciest, Opus 5.5 1M) and no `fallbackModel` (an overloaded Haiku would
  // move to Opus without saying so). The host's `modelOverrides` (Bedrock ids) stay: they are what
  // makes the models resolve, and `models` in GET /v1/bots-provider lists them for the pickers.
  // The output style is Claude's default: a wrapper's "Concise" reached every Bot.
  delete settings.model;
  delete settings.fallbackModel;
  settings.outputStyle = BOTS_OUTPUT_STYLE;
  delete settings.skipDangerousModePermissionPrompt;
  delete settings.enableAllProjectMcpServers;
  settings.enabledMcpjsonServers = mergeList(settings.enabledMcpjsonServers, prev.enabledMcpjsonServers, rules.enabledMcpjsonServers);
  // Required: exactly our allowlist (opt-ins go through the options API, never a hand edit).
  // Fail-closed: Claude refuses every server not named here, whatever source adds it. With a
  // `serverCommand` entry, Claude matches every stdio server by its exact command line instead
  // of its name (checked on 2.1.296): only the commands listed start. Likewise a `serverUrl`
  // entry makes Claude match remote servers by URL: T3's `t3-code` (http) is listed, so it stays.
  settings.allowedMcpServers = [
    ...rules.allowedMcpServers.map((serverName) => ({ serverName })),
    ...(rules.allowedMcpCommands ?? []).map((serverCommand) => ({ serverCommand: [...serverCommand] })),
    ...(rules.allowedMcpUrls ?? []).map((serverUrl) => ({ serverUrl })),
  ];
  settings.deniedMcpServers = mergeServerEntries(settings.deniedMcpServers, prev.deniedMcpServers, rules.deniedMcpServers);
  settings.disabledMcpjsonServers = mergeList(settings.disabledMcpjsonServers, prev.disabledMcpjsonServers, rules.disabledMcpjsonServers);
  // The host's own instructions and skills stay out of Bot sessions (hostContext.mjs): our globs
  // and "off" entries win; the user's other entries stay.
  settings.claudeMdExcludes = mergeList(settings.claudeMdExcludes, prev.claudeMdExcludes, rules.claudeMdExcludes ?? []);
  settings.skillOverrides = mergeSkillOverrides(settings.skillOverrides, prev.skillOverrides, rules.skillOverrides ?? []);
  // The T3 guard's hook (t3Guard/index.mjs): ours replaced, anyone else's PreToolUse entries and
  // other events kept. Hooks can't be turned off here: with the guard missing, its tools are denied.
  const hooks = isRecord(settings.hooks) ? settings.hooks : {};
  const preToolUse = (Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse : []).filter((entry) => !isGuardHookEntry(entry));
  if (rules.t3GuardHook) preToolUse.push(structuredClone(rules.t3GuardHook));
  if (preToolUse.length > 0) hooks.PreToolUse = preToolUse;
  else delete hooks.PreToolUse;
  if (Object.keys(hooks).length > 0) settings.hooks = hooks;
  else delete settings.hooks;
  delete settings.disableAllHooks;

  const sandbox = isRecord(settings.sandbox) ? settings.sandbox : {};
  sandbox.enabled = true;
  // Required by default: without bwrap/socat Claude would otherwise run Bash unsandboxed with a warning.
  sandbox.failIfUnavailable = rules.failIfUnavailable;
  // Sandboxed Bash still asks under Supervised; no escape hatch out of the sandbox.
  sandbox.autoAllowBashIfSandboxed = false;
  sandbox.allowUnsandboxedCommands = false;
  const filesystem = isRecord(sandbox.filesystem) ? sandbox.filesystem : {};
  delete filesystem.disabled;
  filesystem.denyWrite = mergeList(filesystem.denyWrite, prev.sandboxDenyWrite, rules.sandboxDenyWrite);
  filesystem.denyRead = mergeList(filesystem.denyRead, prev.sandboxDenyRead, rules.sandboxDenyRead);
  const allowRead = mergeList(filesystem.allowRead, prev.sandboxAllowRead, rules.sandboxAllowRead ?? []);
  if (allowRead.length > 0 || filesystem.allowRead !== undefined) filesystem.allowRead = allowRead;
  sandbox.filesystem = filesystem;
  const network = isRecord(sandbox.network) ? sandbox.network : {};
  network.deniedDomains = mergeList(network.deniedDomains, prev.deniedDomains, rules.deniedDomains);
  network.allowLocalBinding = false;
  sandbox.network = network;
  settings.sandbox = sandbox;
  return settings;
}
