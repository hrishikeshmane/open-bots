// Turning a Bot's Computer on and off, and what the bots settings need to know about it
// (docs/hld/computer-use.md "Data model", phase 1 item 5).
//
//   setComputerEnabled({ paths, botId, enabled, host, ensure })
//     1. BotState.computer.enabled (bots.mjs setBotComputer: the only writer; a state PUT keeps it);
//     2. the Bot folder's `.mcp.json` `computer` entry, written or removed (bots.mjs, the same
//        writer as connectors' entry): `node <launcher>/src/computer/mcp.mjs --socket <sock>`;
//     3. `ensure()`: the bots settings and codex-bots' config.toml follow (pins, allow, ask, denies);
//     4. host.listen(botId) / host.unlisten(botId) when a host is given.
//
// The settings side (botsSettings.mjs, codexBotsConfig.mjs) reads `claudeComputerRules` and
// `codexComputerServer` here on every ensure, recomputed from disk, never stored.
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { nodeCommand } from "../env.mjs";
import { canonicalPath } from "../paths.mjs";
import { assertBotId, botFolderPaths, readBotMcpJson, setBotComputer, storedBotState, writeBotMcpEntry } from "../control/bots.mjs";
import { ensureRoot, GuardError } from "../control/fsguard.mjs";
import { ACT, claudeToolRule, COMPUTER_SERVER, CONFIRM, READ } from "./tools.mjs";

/** The stdio server the `.mcp.json` entry and Codex's config start (this launcher's own copy). */
export const COMPUTER_MCP_FILE = fileURLToPath(new URL("./mcp.mjs", import.meta.url));
/** codex-bots' instance id (botState.mjs CODEX_BOTS_INSTANCE_ID; not imported to keep this module light). */
const CODEX_BOTS = "codex-bots";

/**
 * `<state>/computer`, the browser host's root: denied to every Bot, never exported. The same
 * formula as the host's computer/paths.mjs `computerRoot` (a test checks they
 * agree), kept here so the settings do not load the host's modules.
 */
export const computerRoot = (paths) => {
  if (typeof paths?.root !== "string" || paths.root === "") throw new Error("internal: computerRoot needs the launcher's state root (paths.root)");
  return path.join(path.resolve(paths.root), "computer");
};
/** `<state>/computer/<botId>/host.sock` (computer/paths.mjs `sock`). */
export const computerSocket = (paths, botId) => path.join(computerRoot(paths), assertBotId(botId), "host.sock");

/** The `.mcp.json` entry for a Bot whose Computer is on: the only one the settings pin. */
export function computerEntry(paths, botId) {
  return { type: "stdio", command: nodeCommand(), args: [COMPUTER_MCP_FILE, "--socket", computerSocket(paths, botId)] };
}

/** The entry's command line, as Claude's `serverCommand` pin matches it. */
export const commandLine = (entry) => [entry.command, ...entry.args];

/** `entry` is exactly what this launcher writes (no env: the server needs none). */
export function sameComputerEntry(entry, expected) {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return false;
  const keys = Object.keys(entry).filter((key) => !(key === "env" && entry.env !== null && typeof entry.env === "object" && Object.keys(entry.env).length === 0));
  return (
    keys.every((key) => ["type", "command", "args"].includes(key)) &&
    entry.type === expected.type &&
    entry.command === expected.command &&
    Array.isArray(entry.args) &&
    entry.args.length === expected.args.length &&
    entry.args.every((part, index) => part === expected.args[index])
  );
}

/** Whether a stored BotState has its Computer on (absent: off). */
export const computerOn = (state) => state?.computer?.enabled === true;

/**
 * Every Bot folder with a stored state whose Computer is on: `[{ botId, provider, entry, expected }]`
 * (`entry`: its `.mcp.json` `computer` server as found, null when none or unreadable).
 */
export function computerBots(paths) {
  const steps = computerBotSteps(paths);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** computerBots' one pass: it pauses (yields) before each folder, for a caller that gives its thread back. */
export function* computerBotSteps(paths) {
  const bots = [];
  for (const folder of botFolderPaths(paths)) {
    yield;
    const botId = path.basename(folder);
    let state = null;
    try {
      state = storedBotState(paths, botId);
    } catch {
      continue;
    }
    if (!computerOn(state)) continue;
    let entry = null;
    try {
      entry = readBotMcpJson(paths, botId).doc?.mcpServers?.[COMPUTER_SERVER] ?? null;
    } catch {
      entry = null;
    }
    bots.push({ botId, provider: typeof state.providerInstanceId === "string" ? state.providerInstanceId : null, entry, expected: computerEntry(paths, botId) });
  }
  return bots;
}

/** Every Bot folder whose stored state has its Computer turned off (`computer.enabled === false`: on once, not merely never on). */
export function computerOffBots(paths) {
  const off = [];
  for (const folder of botFolderPaths(paths)) {
    const botId = path.basename(folder);
    try {
      if (storedBotState(paths, botId)?.computer?.enabled === false) off.push(botId);
    } catch {
      // unreadable: not known to be off
    }
  }
  return off;
}

/** Whether any Bot folder's stored state has its Computer on. */
export function anyComputerOn(paths) {
  return botFolderPaths(paths).some((folder) => {
    try {
      return storedBotState(paths, path.basename(folder))?.computer?.enabled === true;
    } catch {
      return false;
    }
  });
}

/** No Bot has its Computer on: nothing allowed, asked or pinned. */
export const NO_COMPUTER_RULES = Object.freeze({ bots: [], pins: [], allow: [], ask: [], mismatched: [], off: [] });

/**
 * The Claude rules for the Bots whose Computer is on (botsSettings.mjs managedRules): each such
 * Bot's `.mcp.json` command line pinned (`serverCommand`) when it is exactly ours, the read and act
 * tools allowed by exact name, `preview_confirm` on ask. `mismatched`: Bots that are on but whose
 * entry is missing or changed (not pinned, so it does not start).
 *
 * `off`: the Bots turned off. While there is one, the read and act tools stay allowed even with no
 * Computer on (nothing pinned, nothing asked): a session that started while its Computer was on
 * keeps its running server, and its next call must reach it and answer "The computer is off for
 * this Bot." rather than wait on a card (measured on native Claude 2.1.303: removing an allow
 * mid-session makes the next call ask; a deny drops the tools, "No such tool available"; Claude
 * 2.1.282 and 2.1.312 disconnect the server anyway once it leaves the settings, so there the call
 * answers "No such tool available": still closed). A new
 * session gets no tools: the Bot folder's `.mcp.json` entry is gone, so no server starts (and with
 * no Computer on, `computer` is not in the allowlist either). Its folder denies `preview_confirm`
 * (botFolderSettings.mjs COMPUTER_OFF_DENY), so no card asks for a computer that is off.
 */
export function claudeComputerRules(paths, { bots = computerBots(paths), off = computerOffBots(paths) } = {}) {
  const pins = [];
  const pinned = [];
  const mismatched = [];
  for (const bot of bots) {
    const line = commandLine(bot.expected);
    // Claude expands ${VAR} in a server's command line on both sides of the serverCommand match.
    if (sameComputerEntry(bot.entry, bot.expected) && !line.some((part) => part.includes("$"))) {
      pins.push(line);
      pinned.push(bot.botId);
    } else mismatched.push(bot.botId);
  }
  if (pins.length === 0) return { ...NO_COMPUTER_RULES, mismatched, off, allow: off.length > 0 ? [...READ, ...ACT].map(claudeToolRule) : [] };
  return {
    bots: pinned,
    pins,
    allow: [...READ, ...ACT].map(claudeToolRule),
    ask: CONFIRM.map(claudeToolRule),
    mismatched,
    off,
  };
}

/**
 * codex-bots' `[mcp_servers.computer]` (codexBotsConfig.mjs), or null while no Codex Bot has its
 * Computer on. Codex's config is one per instance, so the server finds its Bot from its cwd (the
 * Bot folder, measured on Codex 0.163) and answers "off" for a Bot without a socket.
 */
export function codexComputerServer(paths, { bots = computerBots(paths) } = {}) {
  if (!bots.some((bot) => bot.provider === CODEX_BOTS)) return null;
  if (typeof paths.projectsDir !== "string" || typeof paths.root !== "string") return null;
  return {
    command: nodeCommand(),
    args: [COMPUTER_MCP_FILE, "--bots-root", canonicalPath(paths.projectsDir), "--state", canonicalPath(paths.root)],
    startup_timeout_sec: 10,
    default_tools_approval_mode: "approve",
    enabled_tools: [...READ, ...ACT, ...CONFIRM],
    tools: Object.fromEntries([...READ, ...ACT, ...CONFIRM].map((name) => [name, { approval_mode: CONFIRM.includes(name) ? "prompt" : "approve" }])),
  };
}

/**
 * PUT /v1/bots/:bot/computer {enabled} (C's route): the state, the `.mcp.json` entry, the
 * settings (`ensure`), then the host. Returns the new BotState. `host` may be null (tests, a
 * launcher without the host).
 */
export async function setComputerEnabled({ paths, botId, enabled, host = null, ensure = null }) {
  assertBotId(botId);
  if (typeof enabled !== "boolean") throw new GuardError(400, "enabled must be true or false");
  if (storedBotState(paths, botId) === null) throw new GuardError(404, `no stored state for Bot "${botId}"`);
  if (enabled) {
    const entry = computerEntry(paths, botId);
    if (commandLine(entry).some((part) => part.includes("$"))) throw new GuardError(409, "a path in the computer command line contains '$'; refusing to turn it on");
    // The folder first: a Bot without one (404) is not turned on at all.
    writeBotMcpEntry(paths, botId, COMPUTER_SERVER, entry);
  } else {
    try {
      writeBotMcpEntry(paths, botId, COMPUTER_SERVER, null);
    } catch (error) {
      // No folder any more: nothing to remove there; the state still goes off.
      if (!(error instanceof GuardError && error.status === 404)) throw error;
    }
  }
  const state = setBotComputer(paths, botId, enabled);
  if (typeof ensure === "function") await ensure();
  if (host !== null && host !== undefined) {
    if (enabled) await host.listen(botId);
    else await host.unlisten(botId);
  }
  return state;
}

/** Makes `<state>/computer` (0700, a plain dir) so its denies bind: an absent path binds no mount. Null, or the problem. */
export function ensureComputerRoot(paths) {
  try {
    ensureRoot(computerRoot(paths));
    return null;
  } catch (error) {
    return `${computerRoot(paths)}: ${error.message}`;
  }
}
