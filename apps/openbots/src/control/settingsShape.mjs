// Shapes of the Claude settings keys we keep in the bots settings.json without owning them.
//
// Claude Code (checked on 2.1.296 with `claude mcp list` in a scratch config dir) drops the
// WHOLE settings file when one known key has a value outside its schema, e.g.
// `statusLine: "x"`, `model: 5`, `fallbackModel: 5`, `sandbox.network.allowedDomains: "x"`,
// `permissions.additionalDirectories: "x"`, `disabledMcpjsonServers: [1]`: every Bot rule,
// the MCP allowlist included, would be gone (fail-open). Unknown keys are tolerated. So on
// every ensure the preserved keys we know (a wrapper may write most of them) are
// checked against Claude's schema and an invalid one is dropped (fail-closed) and reported.
// A drop is PERMANENT: the wrapper does not re-add its keys (reviewer's probe), so a dropped
// key stays gone until someone restores it by hand. Inside objects whose entries are checked
// one by one (`enabledPlugins`), only the offending entries go. Keys we do not know are kept
// and reported as unvalidated.

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isString = (value) => typeof value === "string";
const isBoolean = (value) => typeof value === "boolean";
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isStringArray = (value) => Array.isArray(value) && value.every(isString);
const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

/** Top-level keys: name -> [check, expected shape]. */
const TOP_LEVEL = {
  model: [isString, "a string"],
  outputStyle: [isString, "a string"],
  language: [isString, "a string"],
  awsCredentialExport: [isString, "a string"],
  awsAuthRefresh: [isString, "a string"],
  apiKeyHelper: [isString, "a string"],
  proxyAuthHelper: [isString, "a string"],
  gcpAuthRefresh: [isString, "a string"],
  includeCoAuthoredBy: [isBoolean, "a boolean"],
  includeGitInstructions: [isBoolean, "a boolean"],
  enforceAvailableModels: [isBoolean, "a boolean"],
  fallbackModel: [isStringArray, "an array of strings"],
  availableModels: [isStringArray, "an array of strings"],
  modelOverrides: [(value) => isRecord(value) && Object.values(value).every(isString), "an object of strings"],
  // Claude accepts any value in an entry (null, numbers, booleans, even objects: probed on
  // 2.1.296), so only a non-object `env` is invalid; its entries are never dropped.
  env: [isRecord, "an object"],
  // Entries are checked one by one below (ENTRY_CHECKED); here only the container.
  enabledPlugins: [isRecord, "an object"],
  // Merged with ours on every ensure (hostContext.mjs): the user's own entries are checked here,
  // so a bad one is reported instead of voiding the file. Entries one by one below.
  skillOverrides: [isRecord, "an object"],
  claudeMdExcludes: [Array.isArray, "an array of strings"],
  cleanupPeriodDays: [isPositiveInteger, "a positive integer"],
  statusLine: [
    (value) =>
      isRecord(value) &&
      value.type === "command" &&
      isString(value.command) &&
      (value.padding === undefined || isNumber(value.padding)) &&
      (value.hideVimModeIndicator === undefined || isBoolean(value.hideVimModeIndicator)),
    '{ type: "command", command: string, padding?: number }',
  ],
  // Claude falls back on its own for these (`.catch`), so any value is safe.
  theme: [() => true, "any"],
  viewMode: [() => true, "any"],
};

/** Keys inside objects we partly own: path -> [check, expected shape]. */
const NESTED = {
  "permissions.additionalDirectories": [isStringArray, "an array of strings"],
  "sandbox.excludedCommands": [isStringArray, "an array of strings"],
  "sandbox.filesystem.allowWrite": [isStringArray, "an array of strings"],
  "sandbox.filesystem.allowRead": [isStringArray, "an array of strings"],
  "sandbox.network.allowedDomains": [isStringArray, "an array of strings"],
  "sandbox.network.allowUnixSockets": [isStringArray, "an array of strings"],
  "sandbox.network.allowAllUnixSockets": [isBoolean, "a boolean"],
  "sandbox.network.httpProxyPort": [isNumber, "a number"],
  "sandbox.network.socksProxyPort": [isNumber, "a number"],
};

/** Objects whose entries are checked one by one: key -> [entry check, expected entry shape]. */
const ENTRY_CHECKED = {
  // `true`/`false`, or the extended format with version constraints (an array); a string,
  // number, null or object entry voids the file.
  enabledPlugins: [(value) => isBoolean(value) || isStringArray(value), "true, false or an array of version constraints"],
  // Claude 2.1.296: `record(string, enum)` without a fallback, so one other value voids the file.
  skillOverrides: [(value) => SKILL_OVERRIDES.has(value), '"on", "name-only", "user-invocable-only" or "off"'],
};
const SKILL_OVERRIDES = new Set(["on", "name-only", "user-invocable-only", "off"]);

/** The top-level keys this module can vouch for. */
export const VALIDATED_KEYS = new Set(Object.keys(TOP_LEVEL));

/**
 * Drops, in place, every preserved key whose value Claude would reject; returns
 * `[{ key, expected }]`. `permissions.allow` keeps only its strings (Claude tolerates other
 * entries today, but they are never meaningful). Keys this launcher writes are not touched.
 */
export function dropInvalidPreservedSettings(settings) {
  const dropped = [];
  if (!isRecord(settings)) return dropped;
  for (const [key, [check, expected]] of Object.entries(TOP_LEVEL)) {
    if (settings[key] !== undefined && !check(settings[key])) {
      delete settings[key];
      dropped.push({ key, expected });
    }
  }
  for (const [key, [check, expected]] of Object.entries(ENTRY_CHECKED)) {
    if (!isRecord(settings[key])) continue;
    for (const [entry, value] of Object.entries(settings[key])) {
      if (check(value)) continue;
      delete settings[key][entry];
      dropped.push({ key: `${key}.${entry}`, expected });
    }
  }
  for (const [dotted, [check, expected]] of Object.entries(NESTED)) {
    const parts = dotted.split(".");
    let holder = settings;
    for (const part of parts.slice(0, -1)) holder = isRecord(holder) ? holder[part] : undefined;
    const last = parts.at(-1);
    if (isRecord(holder) && holder[last] !== undefined && !check(holder[last])) {
      delete holder[last];
      dropped.push({ key: dotted, expected });
    }
  }
  if (isRecord(settings.permissions) && Array.isArray(settings.permissions.allow) && !settings.permissions.allow.every(isString)) {
    settings.permissions.allow = settings.permissions.allow.filter(isString);
    dropped.push({ key: "permissions.allow (non-string entries)", expected: "an array of strings" });
  }
  if (Array.isArray(settings.claudeMdExcludes) && !settings.claudeMdExcludes.every(isString)) {
    settings.claudeMdExcludes = settings.claudeMdExcludes.filter(isString);
    dropped.push({ key: "claudeMdExcludes (non-string entries)", expected: "an array of strings" });
  }
  return dropped;
}
