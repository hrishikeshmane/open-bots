// Apps on this computer: which Bots may use desktop apps, and what the bots settings need to know
// (docs/design/desktop-apps.md "Wiring").
//
//   setDesktopGrant({ paths, botId, grant, platform, ensure })
//     1. <state>/desktop/<botId>/grant.json and manifest.yaml (the driver's bounded manifest,
//        bot-kit desktopManifest), or both removed when the grant is null;
//     2. the Bot folder's `.mcp.json` `desktop` entry, written or removed (bots.mjs, the one writer):
//        `node <launcher>/src/desktop/mcp.mjs --bot <id> --state <root>`;
//     3. `ensure()`: the bots settings and codex-bots' config.toml follow (pins, allow, deny).
//
// No route and no screen yet (D42): nothing calls this outside tests until the build units land.
// The settings side reads `claudeDesktopRules` and `codexDesktopServer` here on every ensure,
// recomputed from disk.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { nodeCommand } from "../env.mjs";
import { canonicalPath } from "../paths.mjs";
import { assertBotId, botFolderPaths, readBotMcpJson, storedBotState, writeBotMcpEntry } from "../control/bots.mjs";
import { ensureRoot, GuardError, readManaged, removeManaged, writeManaged } from "../control/fsguard.mjs";
import { importKit } from "../kit.mjs";

export const DESKTOP_SERVER = "desktop";
/** The stdio server the `.mcp.json` entry and Codex's config start (this launcher's own copy). */
export const DESKTOP_MCP_FILE = fileURLToPath(new URL("./mcp.mjs", import.meta.url));
export const GRANT_FILE = "grant.json";
export const MANIFEST_FILE = "manifest.yaml";
/** The installed driver (written by the installer, docs/design/desktop-apps.md "Install"): `{ command, version }`. */
export const DRIVER_FILE = "driver.json";
const CODEX_BOTS = "codex-bots";
const MAX_GRANT_BYTES = 64 * 1024;
/** A desktop tool by exact name (never a wildcard). */
export const DESKTOP_RULE = /^mcp__desktop__[a-z_]{1,40}$/;

/** `<state>/desktop`: grants, manifests, the driver and its homes. Denied to every Bot, never exported. */
export const desktopRoot = (paths) => {
  if (typeof paths?.root !== "string" || paths.root === "") throw new Error("internal: desktopRoot needs the launcher's state root (paths.root)");
  return path.join(path.resolve(paths.root), "desktop");
};

/** The platform word bot-kit's manifest takes, or null where apps on this computer don't run. */
export const desktopPlatform = (platform = process.platform) => (platform === "darwin" ? "macos" : platform === "linux" ? "linux" : null);

/** The `.mcp.json` entry for a Bot that may use apps: the only one the settings pin. */
export function desktopEntry(paths, botId) {
  return { type: "stdio", command: nodeCommand(), args: [DESKTOP_MCP_FILE, "--bot", assertBotId(botId), "--state", canonicalPath(paths.root)] };
}

const commandLine = (entry) => [entry.command, ...entry.args];

/** `entry` is exactly what this launcher writes (no env). */
export function sameDesktopEntry(entry, expected) {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return false;
  return (
    Object.keys(entry).every((key) => ["type", "command", "args"].includes(key)) &&
    entry.type === expected.type &&
    entry.command === expected.command &&
    Array.isArray(entry.args) &&
    entry.args.length === expected.args.length &&
    entry.args.every((part, index) => part === expected.args[index])
  );
}

/** The stored grant of one Bot (`{ version, platform, grant, tools, never }`), or null. */
export function readDesktopGrant(paths, botId) {
  assertBotId(botId);
  try {
    const raw = readManaged(desktopRoot(paths), [botId, GRANT_FILE], { maxBytes: MAX_GRANT_BYTES });
    const record = JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8"));
    if (record?.version !== 1 || !Array.isArray(record.tools) || !Array.isArray(record.never) || typeof record.grant !== "object") return null;
    return record;
  } catch {
    return null;
  }
}

/** Every Bot folder with a stored grant: `[{ botId, provider, record, entry, expected }]`. */
const storedProvider = (paths, botId) => {
  try {
    const provider = storedBotState(paths, botId)?.providerInstanceId;
    return typeof provider === "string" ? provider : null;
  } catch {
    return null;
  }
};

export function desktopBots(paths, { providerOf = (botId) => storedProvider(paths, botId) } = {}) {
  const bots = [];
  for (const folder of botFolderPaths(paths)) {
    const botId = path.basename(folder);
    const record = readDesktopGrant(paths, botId);
    if (record === null) continue;
    let entry = null;
    try {
      entry = readBotMcpJson(paths, botId).doc?.mcpServers?.[DESKTOP_SERVER] ?? null;
    } catch {
      entry = null;
    }
    bots.push({ botId, provider: providerOf(botId), record, entry, expected: desktopEntry(paths, botId) });
  }
  return bots;
}

export const NO_DESKTOP_RULES = Object.freeze({ bots: [], pins: [], allow: [], deny: [], mismatched: [] });

/**
 * The Claude rules for the Bots that may use apps (botsSettings.mjs managedRules): each Bot's
 * `.mcp.json` command line pinned when it is exactly ours, its tools allowed by exact name (the
 * wrapper and the driver's manifest gate the calls), and every tool no Bot gets denied by name, so
 * a driver that grew a tool the wrapper let through still could not run it.
 */
export function claudeDesktopRules(paths, { bots = desktopBots(paths) } = {}) {
  const pins = [];
  const pinned = [];
  const mismatched = [];
  const allow = new Set();
  const deny = new Set();
  for (const bot of bots) {
    const line = commandLine(bot.expected);
    if (!sameDesktopEntry(bot.entry, bot.expected) || line.some((part) => part.includes("$"))) {
      mismatched.push(bot.botId);
      continue;
    }
    pins.push(line);
    pinned.push(bot.botId);
    for (const tool of bot.record.tools) allow.add(`mcp__${DESKTOP_SERVER}__${tool}`);
    for (const tool of bot.record.never) deny.add(`mcp__${DESKTOP_SERVER}__${tool}`);
  }
  if (pins.length === 0) return { ...NO_DESKTOP_RULES, mismatched };
  const denied = [...deny].filter((rule) => DESKTOP_RULE.test(rule));
  return { bots: pinned, pins, allow: [...allow].filter((rule) => DESKTOP_RULE.test(rule) && !deny.has(rule)), deny: denied, mismatched };
}

/**
 * codex-bots' `[mcp_servers.desktop]`, or null while no Codex Bot may use apps. One table for the
 * instance: the wrapper finds its Bot from its cwd and lists nothing for a Bot without a grant.
 */
export function codexDesktopServer(paths, { bots = desktopBots(paths) } = {}) {
  const codex = bots.filter((bot) => bot.provider === CODEX_BOTS);
  if (codex.length === 0 || typeof paths.projectsDir !== "string") return null;
  const tools = [...new Set(codex.flatMap((bot) => bot.record.tools))];
  const never = [...new Set(codex.flatMap((bot) => bot.record.never))].filter((tool) => !tools.includes(tool));
  return {
    command: nodeCommand(),
    args: [DESKTOP_MCP_FILE, "--bots-root", canonicalPath(paths.projectsDir), "--state", canonicalPath(paths.root)],
    startup_timeout_sec: 20,
    default_tools_approval_mode: "prompt",
    enabled_tools: tools,
    disabled_tools: never,
    tools: Object.fromEntries(tools.map((name) => [name, { approval_mode: "prompt" }])),
  };
}

/**
 * A Bot's grant: written (grant.json, manifest.yaml, the `.mcp.json` entry) or, with `grant: null`,
 * removed. Refuses a grant the manifest writer refuses (no apps, a refused app, a crafted path).
 */
export async function setDesktopGrant({ paths, botId, grant, platform = desktopPlatform(), ensure = null }) {
  assertBotId(botId);
  const root = desktopRoot(paths);
  if (grant === null) {
    try {
      writeBotMcpEntry(paths, botId, DESKTOP_SERVER, null);
    } catch (error) {
      if (!(error instanceof GuardError && error.status === 404)) throw error;
    }
    for (const file of [GRANT_FILE, MANIFEST_FILE]) {
      try {
        removeManaged(root, [botId, file]);
      } catch {
        // already gone
      }
    }
  } else {
    if (platform === null) throw new GuardError(409, "Apps on this computer work on macOS and Linux only.");
    const desktop = await importKit("bot-kit/desktop");
    const manifest = desktop.desktopManifest(grant, platform);
    if (!manifest.ok) throw new GuardError(400, manifest.reason);
    const entry = desktopEntry(paths, botId);
    if (commandLine(entry).some((part) => part.includes("$"))) throw new GuardError(409, "a path in the desktop command line contains '$'; refusing to turn it on");
    ensureRoot(root);
    const record = { version: 1, platform, grant, tools: [...desktop.botTools(grant)], never: [...desktop.NEVER_TOOLS] };
    writeManaged(root, [botId, MANIFEST_FILE], manifest.text);
    writeManaged(root, [botId, GRANT_FILE], `${JSON.stringify(record, null, 2)}\n`);
    writeBotMcpEntry(paths, botId, DESKTOP_SERVER, entry);
  }
  if (typeof ensure === "function") await ensure();
  return readDesktopGrant(paths, botId);
}

/** Makes `<state>/desktop` (0700) so its denies bind. Null, or the problem. */
export function ensureDesktopRoot(paths) {
  try {
    ensureRoot(desktopRoot(paths));
    return null;
  } catch (error) {
    return `${desktopRoot(paths)}: ${error.message}`;
  }
}

/** The installed driver (`<state>/desktop/driver.json`), or null. */
export function installedDriver(paths) {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(desktopRoot(paths), DRIVER_FILE), "utf8"));
    return typeof record?.command === "string" && path.isAbsolute(record.command) ? { command: record.command, version: String(record.version ?? "") } : null;
  } catch {
    return null;
  }
}
