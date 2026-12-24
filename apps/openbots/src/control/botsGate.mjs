// The Bots' gate: no turn of a Claude Bot goes on while the Bots' settings are missing or don't hold.
// Those settings (claude-bots/settings.json) are the sandbox, the denies and the T3 guard. Without them
// Claude Code runs all the same: a Bot's shell in no sandbox, and the server's own tools open with no
// card (scripts/qa/denies-come-back-e2e.ts). So the check can't live in them.
//
// It is a hook of its own, in a folder of the control dir, which Bots can neither read nor write, and
// the claude-bots instance's launch args name it (botsLaunchArgs; the adapter's botsInstance.ts writes the
// same). Whatever starts the turn, the app, a phone, a routine, an event, a handoff, a channel, a group
// chat or a helper, runs on that instance and passes it. The server reads the file for each new session
// and starts none without it. (A second copy of the settings there instead would do for a few Bots
// only: the server hands it over as one argument, 128 KiB on Linux, which 50 Bots are over.)
//
// Written again, the settings reach a new session only: one that was open when their folder went never
// takes the new ones up (measured). So each time the launcher finds none that hold, it takes a new id. A
// session's hook carries the id of its start and stops on another; and the id is a managed variable of
// the instance too (BOTS_SETTINGS_ID_ENV), so the provider pickup rewrites the instance, which ends those
// sessions. The chat stays: the next message starts a session with the settings.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { nodeCommand } from "../env.mjs";
import { folderIdentity, inFolder, readSettings, recordedRules, settingsHold } from "./botsGateRules.cjs";
import { STATE_FILE as RECORD_FILE } from "./botsSettingsState.mjs";
import { ensureRoot, readManaged, writeManaged } from "./fsguard.mjs";

/** The gate's folder in the control dir, and the hook's settings file in it (the adapter's botsInstance.ts names both). */
export const GATE_DIR = "bots-gate";
export const GATE_FILE = "gate.json";
const STATE_FILE = "state.json";
/** The hook's own files there. Copies: an older OpenBots put back, or one being replaced, never takes them away. */
const SCRIPTS = Object.freeze([["hook.cjs", "botsGateHook.cjs"], ["rules.cjs", "botsGateRules.cjs"]]);
/** The instance variable that carries the id (sandboxProviderEnv.mjs and the adapter list it as managed). */
export const BOTS_SETTINGS_ID_ENV = "OPEN_BOTS_SETTINGS_ID";
/** Said when the check itself couldn't run. Starts as the hook's own words do (botsGateHook.cjs MARK). */
export const GATE_FAILED = "Your Bots' safety settings couldn't be checked, so this didn't start. Choose Set up in Settings › Models and usage › Claude, then try again.";
const MAX_BYTES = 4 * 1024 * 1024;

const settingsFile = (paths) => path.join(paths.claudeBotsDir, "settings.json");
const recordFile = (paths) => path.join(paths.controlDir, RECORD_FILE);
const inGate = (paths, name) => path.join(paths.controlDir, GATE_DIR, name);
const quote = (word) => `'${String(word).replaceAll("'", "'\\''")}'`;

/** The claude-bots instance's launch args (the server's own tokenizer reads them: double quotes, `\` before `"`, `\`, `$` and a backtick). */
export const botsLaunchArgs = (paths) => `--settings "${inGate(paths, GATE_FILE).replace(/["\\$`]/g, "\\$&")}"`;

function readGateFile(paths, name) {
  try {
    return readManaged(paths.controlDir, [GATE_DIR, name], { maxBytes: MAX_BYTES })?.toString("utf8") ?? null;
  } catch {
    return null; // written again
  }
}
function writeGateFile(paths, name, text) {
  if (readGateFile(paths, name) !== text) writeManaged(paths.controlDir, [GATE_DIR, name], text, { mode: 0o600 });
}
function readGate(paths) {
  try {
    const value = JSON.parse(readGateFile(paths, STATE_FILE) ?? "null");
    return typeof value?.id === "string" && value.id !== "" ? value : null;
  } catch {
    return null; // cut: a new id is taken
  }
}

/** The id the gate is open for, or null before the first. */
export const botsSettingsId = (paths) => readGate(paths)?.id ?? null;

/**
 * What a look at the Bots' settings says: `ok`; `missing` (no file, or no folder); `broken` (there, but
 * no Bot is held by it); `moved` (they hold, but the gate isn't open for them: their folder was put back
 * by hand, or the gate's own files or the launcher's record are gone or changed).
 */
export function botsSettingsState(paths) {
  const read = readSettings(settingsFile(paths));
  if (read.missing) return "missing";
  const [gate, must] = [readGate(paths), recordedRules(recordFile(paths))];
  if (!settingsHold(read.value, must)) return "broken";
  return gate !== null && must !== null && inFolder(gate.folder, settingsFile(paths)) && gateFiles(paths, gate.id).every(([name, text]) => readGateFile(paths, name) === text) ? "ok" : "moved";
}

/**
 * Right before an ensure writes the settings: a new id, unless what is there (`found`, parsed) holds, in
 * the folder the gate is open for.
 */
export function beginGate(paths, found) {
  const gate = readGate(paths);
  const held = gate !== null && inFolder(gate.folder, settingsFile(paths)) && settingsHold(found, recordedRules(recordFile(paths)));
  writeGateFile(paths, STATE_FILE, `${JSON.stringify({ id: held ? gate.id : crypto.randomUUID(), folder: held ? gate.folder : folderIdentity(settingsFile(paths)) })}\n`);
}

/**
 * The hook's settings for `id`. The Node named is the launcher's; if that one is gone (an update, an
 * older OpenBots put back) the Bots' own `node`, on the PATH the launcher built. No Node: `exit 2`, a stop.
 */
export function gateSettings(paths, id, { node = nodeCommand() } = {}) {
  const args = [inGate(paths, "hook.cjs"), settingsFile(paths), recordFile(paths), inGate(paths, STATE_FILE), id].map(quote).join(" ");
  // 0 goes on, 2 is the hook's own stop with its words; anything else (no script, no Node, killed) is a stop with ours.
  const command = `n=${quote(node)}; [ -x "$n" ] || n=node; NODE_OPTIONS= NODE_PATH= "$n" ${args}; c=$?; [ "$c" = 0 ] && exit 0; [ "$c" = 2 ] || echo ${quote(GATE_FAILED)} >&2; exit 2`;
  // Claude Code lets a call go on when a hook runs out of its time: the hook's own deadline is 5 s.
  const hooks = [{ type: "command", command, timeout: 600 }];
  return { disableAllHooks: false, hooks: { UserPromptSubmit: [{ hooks }], PreToolUse: [{ matcher: "*", hooks }] } };
}

/** The gate's files besides its state, `[name, text]`; the one that names the others last. */
const gateFiles = (paths, id) => [...SCRIPTS.map(([name, source]) => [name, fs.readFileSync(fileURLToPath(new URL(source, import.meta.url)), "utf8")]), [GATE_FILE, `${JSON.stringify(gateSettings(paths, id), null, 2)}\n`]];

/**
 * After the settings: the hook's files for the id now, each written only when it differs. Last, so that
 * a session which starts meanwhile carries the id of before, and stops.
 */
export function finishGate(paths) {
  const id = botsSettingsId(paths);
  if (id === null) return;
  for (const [name, text] of gateFiles(paths, id)) writeGateFile(paths, name, text);
}

/**
 * Before the server starts (cli/lifecycle.mjs): the gate is there for an install that never had one, and
 * names this version's Node. No session is open then, so settings in another folder just get a new id.
 */
export function prepareGate(paths) {
  if (!fs.existsSync(paths.claudeBotsDir)) return;
  ensureRoot(paths.controlDir);
  const gate = readGate(paths);
  if (gate === null || !inFolder(gate.folder, settingsFile(paths))) {
    writeGateFile(paths, STATE_FILE, `${JSON.stringify({ id: crypto.randomUUID(), folder: folderIdentity(settingsFile(paths)) })}\n`);
  }
  finishGate(paths);
}
