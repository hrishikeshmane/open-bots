// Per-Bot connector state, outside the Bot folder (connectors-mcp refuses
// policy files inside it):
//   <state>/connectors/<botId>/allowlist.json   the Bot's apps and class ceilings
//   <state>/connectors/<botId>/manifest.json    what bot-web renders draft cards from
//   <state>/connectors/<botId>/bundle/<file>    `connectors-mcp rules --out` output
//   <state>/connectors/<botId>/overrides.json   connectors-mcp `--overrides`: the tools turned off
//                                               for this Bot and for every Bot (`deny` rules)
//   <state>/connectors/tools-off.json           tools turned off on an app's page, for every Bot
// Bot ids and app entries follow packages/connectors-mcp/src/scope.ts.
import * as fs from "node:fs";

import { markChanged } from "./changed.mjs";
import { assertSegment, GuardError, listManaged, readManaged, removeManaged, writeManaged } from "./fsguard.mjs";

/** A Bot's app files changed: what watches its grant, or every Bot's, reads it again (launcherEvents.mjs). */
const changed = (botId) => markChanged(["v1", "connectors", botId]);

const BOT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const APP_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,128}$/;
export const TOOL_CLASSES = ["read", "write", "outbound", "destructive", "financial"];
const MAX_APPS = 64;
/** Tools turned off per app: Executor's own tool names (`users.messages.send`). */
const MAX_TOOLS_OFF = 2000;
export const TOOLS_OFF_FILE = "tools-off.json";
export const MAX_JSON_BYTES = 256 * 1024;
export const MAX_BUNDLE_FILE_BYTES = 4 * 1024 * 1024;

export function assertBotId(botId) {
  if (typeof botId !== "string" || !BOT_ID.test(botId)) throw new GuardError(400, "invalid bot id (1-64 chars of [a-z0-9_-])");
  return botId;
}

/**
 * Executor tool names turned off, sorted and unique. A `*` would be a glob in connectors-mcp's
 * override `match` (`<app>/<tool>`), so a name with one cannot be turned off by name.
 */
export function validateToolsOff(value, slug) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TOOLS_OFF) throw new GuardError(400, `off for ${slug} must be a list of at most ${MAX_TOOLS_OFF} tool names`);
  for (const name of value) {
    if (typeof name !== "string" || name.length === 0 || name.length > 256 || name.includes("*") || /[\u0000-\u001f]/.test(name)) {
      throw new GuardError(400, `invalid tool name for ${slug}: ${JSON.stringify(String(name).slice(0, 64))}`);
    }
  }
  return [...new Set(value)].sort();
}

/** `{ version: 1, apps: [{ slug, account?, classes, off? }] }`, the structured form of connectors-mcp `--apps` (plus the tools turned off). */
export function validateAllowlist(value) {
  if (value === null || typeof value !== "object" || value.version !== 1 || !Array.isArray(value.apps)) {
    throw new GuardError(400, "allowlist must be { version: 1, apps: [...] }");
  }
  if (value.apps.length > MAX_APPS) throw new GuardError(400, `at most ${MAX_APPS} apps`);
  const seen = new Set();
  const apps = value.apps.map((app) => {
    if (app === null || typeof app !== "object") throw new GuardError(400, "invalid app entry");
    const { slug, account, classes, off } = app;
    if (typeof slug !== "string" || !APP_SLUG.test(slug) || TOOL_CLASSES.includes(slug)) throw new GuardError(400, `invalid app slug ${String(slug).slice(0, 64)}`);
    if (seen.has(slug)) throw new GuardError(400, `app ${slug} is listed twice`);
    seen.add(slug);
    if (account !== undefined && (typeof account !== "string" || !ACCOUNT_ID.test(account))) throw new GuardError(400, `invalid account for ${slug}`);
    if (!Array.isArray(classes) || classes.length === 0 || classes.some((cls) => !TOOL_CLASSES.includes(cls))) {
      throw new GuardError(400, `classes for ${slug} must be a non-empty subset of ${TOOL_CLASSES.join(", ")}`);
    }
    const sorted = TOOL_CLASSES.filter((cls) => classes.includes(cls));
    const tools = validateToolsOff(off, slug);
    return { slug, ...(account === undefined ? {} : { account }), classes: sorted, ...(tools.length === 0 ? {} : { off: tools }) };
  });
  return { version: 1, apps };
}

function readJsonFile(root, segments) {
  const raw = readManaged(root, segments, { maxBytes: MAX_JSON_BYTES });
  if (raw === null) return null;
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new GuardError(500, `${segments.join("/")} is not valid JSON`);
  }
}

export function connectorsState(connectorsDir, botId) {
  assertBotId(botId);
  return {
    botId,
    allowlist: readJsonFile(connectorsDir, [botId, "allowlist.json"]),
    manifest: readJsonFile(connectorsDir, [botId, "manifest.json"]),
    bundle: listManaged(connectorsDir, [botId, "bundle"]),
  };
}

/** `tools-off.json`: `{ version: 1, apps: { <slug>: [<tool>, …] } }`, the tools turned off for every Bot. */
export function readToolsOff(connectorsDir) {
  const value = readJsonFile(connectorsDir, [TOOLS_OFF_FILE]);
  if (value === null) return { version: 1, apps: {} };
  if (value?.version !== 1 || value.apps === null || typeof value.apps !== "object" || Array.isArray(value.apps)) throw new GuardError(500, `${TOOLS_OFF_FILE} is not a tools-off record`);
  const apps = {};
  for (const [slug, off] of Object.entries(value.apps)) {
    if (!APP_SLUG.test(slug)) throw new GuardError(500, `${TOOLS_OFF_FILE} names an invalid app slug`);
    const tools = validateToolsOff(off, slug);
    if (tools.length > 0) apps[slug] = tools;
  }
  return { version: 1, apps };
}

/** Sets one app's tools turned off for every Bot (an empty list turns them all back on). */
export function writeToolsOff(connectorsDir, slug, off) {
  if (typeof slug !== "string" || !APP_SLUG.test(slug) || TOOL_CLASSES.includes(slug)) throw new GuardError(400, `invalid app slug ${String(slug).slice(0, 64)}`);
  const tools = validateToolsOff(off, slug);
  const { apps } = readToolsOff(connectorsDir);
  if (tools.length > 0) apps[slug] = tools;
  else delete apps[slug];
  writeManaged(connectorsDir, [TOOLS_OFF_FILE], `${JSON.stringify({ version: 1, apps }, null, 2)}\n`);
  markChanged(["v1", "connectors"]);
  return tools;
}

/**
 * connectors-mcp's overrides for one Bot's grant: a `deny` rule per tool turned off, for every
 * Bot (`toolsOff`) or for this Bot (the grant's `off`). A denied tool is never listed to the Bot
 * and its name is denied in the generated rules (connectors-mcp catalog.ts `override:deny`).
 */
export function grantOverrides(allowlist, toolsOff) {
  const rules = [];
  for (const app of allowlist.apps) {
    const everyBot = new Set(toolsOff.apps[app.slug] ?? []);
    for (const tool of everyBot) rules.push({ match: `${app.slug}/${tool}`, deny: true, note: "off for every Bot" });
    for (const tool of app.off ?? []) if (!everyBot.has(tool)) rules.push({ match: `${app.slug}/${tool}`, deny: true, note: "off for this Bot" });
  }
  return { version: 1, rules };
}

export function putAllowlist(connectorsDir, botId, value) {
  const allowlist = validateAllowlist(value);
  writeManaged(connectorsDir, [assertBotId(botId), "allowlist.json"], `${JSON.stringify(allowlist, null, 2)}\n`);
  changed(botId);
  return allowlist;
}

export function getAllowlist(connectorsDir, botId) {
  return readJsonFile(connectorsDir, [assertBotId(botId), "allowlist.json"]);
}

export function putManifest(connectorsDir, botId, value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new GuardError(400, "manifest must be a JSON object");
  writeManaged(connectorsDir, [assertBotId(botId), "manifest.json"], `${JSON.stringify(value, null, 2)}\n`);
  changed(botId);
  return value;
}

export function getManifest(connectorsDir, botId) {
  return readJsonFile(connectorsDir, [assertBotId(botId), "manifest.json"]);
}

export function putBundleFile(connectorsDir, botId, name, bytes) {
  if (bytes.length > MAX_BUNDLE_FILE_BYTES) throw new GuardError(413, "bundle file too large");
  writeManaged(connectorsDir, [assertBotId(botId), "bundle", assertSegment(name, "bundle file name")], bytes);
  return { name, size: bytes.length };
}

export function getBundleFile(connectorsDir, botId, name) {
  return readManaged(connectorsDir, [assertBotId(botId), "bundle", assertSegment(name, "bundle file name")], {
    maxBytes: MAX_BUNDLE_FILE_BYTES,
  });
}

export const assertBundleFileName = (name) => assertSegment(name, "bundle file name");

export function removeBundleFile(connectorsDir, botId, name) {
  return removeManaged(connectorsDir, [assertBotId(botId), "bundle", assertSegment(name, "bundle file name")]);
}

export function removeConnectors(connectorsDir, botId) {
  const removed = removeManaged(connectorsDir, [assertBotId(botId)], { recursive: true });
  changed(botId);
  return removed;
}

/**
 * `<botId>/installed.json`: what the launcher installed in the Bot folder's `.mcp.json` (the
 * exact connectors entry, from the bundle it generated) and the snapshot it came from. Only
 * grants.mjs writes it; it is the source of the managed connector rules and command pins.
 */
export const INSTALLED_FILE = "installed.json";
const MAX_INSTALLED_BYTES = 256 * 1024;
const CONNECTOR_ASK = /^mcp__connectors__[a-z0-9][a-z0-9_]{0,127}$/;

export function readInstalled(connectorsDir, botId) {
  const raw = readManaged(connectorsDir, [assertBotId(botId), INSTALLED_FILE], { maxBytes: MAX_INSTALLED_BYTES });
  if (raw === null) return null;
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new GuardError(500, `${botId}/${INSTALLED_FILE} is not valid JSON`);
  }
  const entry = value?.entry;
  const valid =
    value?.version === 1 &&
    value.botId === botId &&
    typeof value.snapshot === "string" &&
    typeof entry?.command === "string" &&
    Array.isArray(entry.args) &&
    entry.args.every((arg) => typeof arg === "string") &&
    entry.env !== null &&
    typeof entry.env === "object";
  if (!valid) throw new GuardError(500, `${botId}/${INSTALLED_FILE} is not an install record`);
  return value;
}

export function writeInstalled(connectorsDir, botId, record) {
  writeManaged(connectorsDir, [assertBotId(botId), INSTALLED_FILE], `${JSON.stringify({ version: 1, botId, ...record }, null, 2)}\n`);
  changed(botId);
}

/** Bot ids that have connector state (a directory under connectors/). */
export function connectorBotIds(connectorsDir) {
  let entries;
  try {
    entries = fs.readdirSync(connectorsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && BOT_ID.test(entry.name)).map((entry) => entry.name).sort();
}

/**
 * The connector rules every installed Bot needs, from each Bot's install record and the bundle
 * manifest it was installed from (same snapshot): `ask` (non-read tools), `allow` (read tools,
 * connectors_status), `pins` (the installed `.mcp.json` command lines). Names are app-scoped and
 * the same across Bots, so the union is safe: where two Bots disagree, ask beats allow.
 * Unreadable or mismatched Bots are skipped (their adapters then refuse to run) and reported.
 *
 * `mcpEntry(botId)` reads the `connectors` entry in the Bot folder's `.mcp.json` now. Claude's
 * `serverCommand` pin matches command and arguments only, so an entry whose environment changed
 * (`NODE_OPTIONS=--require …` runs code before the adapter checks anything) would still start:
 * a Bot whose entry is not exactly the installed one (command, args AND env) gets no pin and is
 * reported (`mismatched`). `allowNonRead` false (no sandbox, no opt-in): a Bot whose grant has
 * write, outbound or destructive tools is paused the same way (`suspended`) until the sandbox is
 * back or its grant is read-only. `pinMode`: some Bot has an install record, so Claude must
 * match servers by command and URL even when no pin is left.
 */
export function installedConnectorRules(connectorsDir, { mcpEntry = null, allowNonRead = true, aboveCeiling = null } = {}) {
  const ask = new Set();
  const allow = new Set();
  const pins = [];
  const bots = [];
  const problems = [];
  const mismatched = [];
  const suspended = [];
  const aboveCap = [];
  let pinMode = false;
  for (const botId of connectorBotIds(connectorsDir)) {
    try {
      const installed = readInstalled(connectorsDir, botId);
      if (installed === null) continue;
      pinMode = true;
      const manifest = readJsonFile(connectorsDir, [botId, "bundle", "manifest.json"]);
      const server = manifest?.servers?.connectors;
      if (manifest?.bot !== botId || manifest.snapshot !== installed.snapshot || !Array.isArray(server?.tools)) {
        problems.push(`${botId}: the installed bundle no longer matches its manifest; save the Bot's apps again`);
        continue;
      }
      if (mcpEntry !== null) {
        let current;
        try {
          current = mcpEntry(botId);
        } catch (error) {
          current = undefined;
          problems.push(`${botId}: its .mcp.json could not be read (${error.message})`);
        }
        if (!sameInstalledEntry(current, installed.entry)) {
          mismatched.push(botId);
          problems.push(`${botId}: the Bot folder's .mcp.json connectors entry is not the one the launcher installed (command, arguments or environment differ), so it is not pinned and does not start; save the Bot's apps again`);
          continue;
        }
      }
      // An imported Bot's cap may have been lowered since this was installed (or it predates the
      // cap): what is installed is held to the cap now, like the sandbox rule.
      const capped = aboveCeiling === null ? null : aboveCeiling(botId, installedApps(installed.entry));
      if (capped !== null) {
        aboveCap.push(botId);
        problems.push(`${botId}: apps paused: its installed grant is above what its spec allows (${capped}); nothing of its apps runs, reads included, until it is saved within the cap`);
        continue;
      }
      if (!allowNonRead && server.tools.some((tool) => NON_READ.has(tool?.class))) {
        suspended.push(botId);
        problems.push(`${botId}: apps paused: its grant can send, change or delete, and the sandbox isn't ready (or not required); nothing of its apps runs, reads included: make the grant read-only, restore or require the sandbox, or allow unsandboxed connectors`);
        continue;
      }
      for (const tool of server.tools) {
        if (typeof tool?.qualifiedName !== "string" || !CONNECTOR_ASK.test(tool.qualifiedName)) continue;
        if (tool.permission === "ask") ask.add(tool.qualifiedName);
        else if (tool.permission === "allow" && tool.class === "read") allow.add(tool.qualifiedName);
      }
      pins.push([installed.entry.command, ...installed.entry.args]);
      bots.push(botId);
    } catch (error) {
      problems.push(`${botId}: ${error.message}`);
    }
  }
  // A tool asked for anywhere is never allowed: deny > ask > allow in Claude, but say so plainly.
  for (const rule of ask) allow.delete(rule);
  return { ask: [...ask].sort(), allow: [...allow].sort(), pins, bots, problems, mismatched, suspended, aboveCap, pinMode };
}

/** Classes that act (not read): what needs the sandbox. */
export const NON_READ = new Set(["write", "outbound", "destructive", "financial"]);

const isPlainRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The grant an installed entry really runs: its `--apps slug[@account]:read+outbound,…` argument
 * (what the adapter enforces), as `[{ slug, classes }]`. Missing or malformed: an app nobody
 * grants (`?`), so a cap check never passes it by accident.
 */
export function installedApps(entry) {
  const args = Array.isArray(entry?.args) ? entry.args : [];
  const index = args.indexOf("--apps");
  const value = index >= 0 ? args[index + 1] : undefined;
  if (typeof value !== "string") return [{ slug: "?", classes: ["read"] }];
  return value
    .split(",")
    .filter(Boolean)
    .map((part) => {
      const [head, classes = "read"] = part.split(":");
      return { slug: (head ?? "").split("@")[0] ?? "", classes: classes.split("+").filter(Boolean) };
    });
}

/** The Bot folder's entry is exactly the installed one: stdio, same command, same args, same env (no key more or less). */
export function sameInstalledEntry(current, installed) {
  if (!isPlainRecord(current) || !isPlainRecord(installed)) return false;
  if ((current.type ?? "stdio") !== "stdio" || current.command !== installed.command) return false;
  const args = Array.isArray(current.args) ? current.args : [];
  if (args.length !== installed.args.length || !args.every((arg, index) => arg === installed.args[index])) return false;
  const env = isPlainRecord(current.env) ? current.env : {};
  const want = isPlainRecord(installed.env) ? installed.env : {};
  return Object.keys(env).length === Object.keys(want).length && Object.entries(want).every(([key, value]) => env[key] === value);
}
