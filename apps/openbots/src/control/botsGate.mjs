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
//
// Settings taken away and put back between two looks (renamed, or by a copy) are right again to anyone who
// reads the file, while an open session has let every rule go (measured: after a rename, for good). Only the
// session knows what it holds. So the settings carry a hook of their own too (gateMarkCommand): it leaves
// a mark for each call, and the gate lets a call go on only with that very call's mark.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { nodeCommand } from "../env.mjs";
import { epoch, fileVersion, folderIdentity, heldSettings, inFolder, QUIET_MS, readSettings, recordedRules, settingsHold, settingsVersion, ticks, unmarked } from "./botsGateRules.cjs";
import { withMarkHook } from "./botsSettingsMerge.mjs";
import { BOTS_SETTINGS_LOCK, CLAUDE_SETTINGS_MAX_BYTES, STATE_FILE as RECORD_FILE } from "./botsSettingsState.mjs";
import { ensureRoot, readManaged, writeManaged } from "./fsguard.mjs";
import { botsPath, sandboxToolsBin } from "./sandbox.mjs";
import { isLockTimeout, withLockSync } from "../lock.mjs";

/** The gate's folder in the control dir, and the hook's settings file in it (the adapter's botsInstance.ts names both). */
export const GATE_DIR = "bots-gate";
export const GATE_FILE = "gate.json";
const STATE_FILE = "state.json";
/** The hook's own files there. Copies: an older OpenBots put back, or one being replaced, never takes them away. */
const MARKS_DIR = "marks";
/** Holds an id that is over: by the hook when a session had let its settings go, or endBotSessions. The next ensure takes a new one. */
const LAPSED_FILE = "lapsed";
const SCRIPTS = Object.freeze([["hook.cjs", "botsGateHook.cjs"], ["rules.cjs", "botsGateRules.cjs"]]);
/** The instance variable that carries the id (sandboxProviderEnv.mjs and the adapter list it as managed). */
export const BOTS_SETTINGS_ID_ENV = "OPEN_BOTS_SETTINGS_ID";
/** Said when the check itself couldn't run. Starts as the hook's own words do (botsGateHook.cjs MARK). */
export const GATE_FAILED = "Your Bots' safety settings couldn't be checked, so this didn't start. Choose Set up in Settings › Models and usage › Claude, then try again.";
/** Said instead when the Node the check runs on is gone: nothing in the app brings that back. */
export const GATE_NO_NODE = "Your Bots' safety settings couldn't be checked, so this didn't start: the Node.js that OpenBots runs on was removed or moved. Wait a minute, then try again. If it still doesn't start, restart OpenBots. If that doesn't help, install OpenBots again.";
const MAX_BYTES = 4 * 1024 * 1024;

const settingsFile = (paths) => path.join(paths.claudeBotsDir, "settings.json");
const recordFile = (paths) => path.join(paths.controlDir, RECORD_FILE);
const inGate = (paths, name) => path.join(paths.controlDir, GATE_DIR, name);
const quote = (word) => `'${String(word).replaceAll("'", "'\\''")}'`;

/** The claude-bots instance's launch args (the server's own tokenizer reads them: double quotes, `\` before `"`, `\`, `$` and a backtick). */
export const botsLaunchArgs = (paths) => `--settings "${inGate(paths, GATE_FILE).replace(/["\\$`]/g, "\\$&")}"`;

/**
 * The settings' own hook, on every prompt and tool call: the call's input, as Claude Code gives it to
 * each hook, left in the gate's folder for the gate to find (botsGateRules.cjs takeMark). It never stops
 * a call itself. The Bots' PATH first, then the system's folders for `cat`.
 */
const gateMarkCommand = (paths, version) => `umask 077; PATH="$PATH:/usr/bin:/bin" cat 2>/dev/null > ${quote(inGate(paths, MARKS_DIR))}/$$-${version} || exit 0`;

/** The version a mark hook's command names. */
const settingsVersionIn = (command) => /-([0-9a-f]{16}) /.exec(command ?? "")?.[1] ?? null;

/** `settings` with the hook that marks each call, naming their version (botsGateRules.cjs settingsVersion): `{ settings, command }`. */
export function markSettings(paths, settings) {
  const plain = unmarked(settings);
  const command = gateMarkCommand(paths, settingsVersion(plain));
  return { settings: { ...plain, hooks: withMarkHook(plain.hooks, command) }, command };
}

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

/** Whether a session was found to have let the settings go since `id` was taken. */
const lapsed = (paths, id) => readGateFile(paths, LAPSED_FILE) === id;
/**
 * Has the next ensure take a new id, which ends every session open before it: a Bot folder's own rules were
 * lost in a way an open one never gets over (botFolderWatch.mjs). It stays asked for until an ensure did it.
 */
export function endBotSessions(paths) {
  const id = botsSettingsId(paths);
  if (id !== null) writeGateFile(paths, LAPSED_FILE, id); // none yet: the ensure takes the first
}
/** The marks' folder, there and ours to write in. */
function marksReady(paths) {
  try {
    fs.accessSync(inGate(paths, MARKS_DIR), fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
    return fs.lstatSync(inGate(paths, MARKS_DIR)).isDirectory();
  } catch {
    return false;
  }
}

/** The id the gate is open for, or null before the first. */
export const botsSettingsId = (paths) => readGate(paths)?.id ?? null;

/**
 * What a look at the Bots' settings says: `ok`; `missing` (no file, or no folder); `broken` (there, but
 * no Bot is held by it); `moved` (they hold, but the gate isn't open for them: their folder was put back
 * by hand, a session let them go, the gate's own files or the launcher's record are gone or changed, or an
 * edit took away what makes a Bot ask: rules.cjs cardsHold).
 */
export function botsSettingsState(paths) {
  const read = readSettings(settingsFile(paths));
  if (read.missing) return "missing";
  const [gate, must] = [readGate(paths), recordedRules(recordFile(paths))];
  // No record to hold them to: only whether they are a launcher's at all (the next ensure writes both).
  const held = must === null ? settingsHold(read.value) && { cards: true } : heldSettings(read.value, must, gate?.next);
  if (!held) return "broken";
  if (!held.cards) return "moved";
  return gate !== null && must !== null && !lapsed(paths, gate.id) && marksReady(paths) && inFolder(gate.folder, settingsFile(paths)) && gateFiles(paths, gate.id).every(([name, text]) => readGateFile(paths, name) === text) ? "ok" : "moved";
}

/** The settings file's version now, or null when there is none. */
const versionNow = (paths) => {
  try {
    return fileVersion(settingsFile(paths)).version;
  } catch {
    return null;
  }
};
/**
 * The file's version, only if it says what the launcher left there (`written`, parsed); else null, which is
 * another hand's: one that came between an ensure's read and this. The version is taken before the read,
 * so a change after it has another one.
 */
const versionOf = (paths, written) => {
  const version = versionNow(paths);
  return JSON.stringify(readSettings(settingsFile(paths)).value) === JSON.stringify(written) ? version : null;
};
const writeState = (paths, state) => writeGateFile(paths, STATE_FILE, `${JSON.stringify(state)}\n`);

/** Whether another hand changed the settings since the launcher last left them. */
export const botsSettingsTouched = (paths) => {
  const gate = readGate(paths);
  return gate !== null && gate.file !== versionNow(paths);
};

/**
 * How many replaced versions are kept at most. Each is dropped after QUIET_MS, and an ensure of the
 * launcher's takes 0.7 s and more, however many Bots a burst is for (0.8 s for the write alone at 300): about
 * 7 at a time. Over it the oldest goes, and a session still on that one is stopped, never let on.
 */
export const WAS_MAX = 64;

/**
 * Right before an ensure writes the settings, with `command` as their mark's hook: a new id, unless what is
 * there (`found`, parsed) holds, in the folder the gate is open for, with a hook that marks each call.
 *
 * The state besides the id and the folder, all for botsGateHook.cjs: `next`, the version about to be written,
 * here before any session can read it; `was`, the versions replaced in the last QUIET_MS and when each was;
 * `file`, the file as the launcher left it; `touched`, when an ensure last found it changed by another hand
 * (null: not for QUIET_MS); `epoch`, whether the clock was set since. Times are `ticks`. (`node`, the Node
 * gate.json names, is for the launcher alone.)
 */
export function beginGate(paths, found, command) {
  const gate = readGate(paths);
  const must = recordedRules(recordFile(paths));
  // None either for an edit that took away what asks (`cards`): the sessions that may have read it end.
  const version = heldSettings(found, must, gate?.next)?.version ?? null;
  const held = gate !== null && !lapsed(paths, gate.id) && inFolder(gate.folder, settingsFile(paths)) && !nodeOver(paths, gate) && version !== null && version !== "";
  const now = ticks();
  const next = settingsVersionIn(command);
  const was = held && Array.isArray(gate.was) ? gate.was.filter((old) => old.at <= now && now - old.at < QUIET_MS) : [];
  if (held && version !== next) was.push({ version, at: now });
  writeState(paths, {
    id: held ? gate.id : crypto.randomUUID(),
    folder: held ? gate.folder : folderIdentity(settingsFile(paths)),
    next,
    was: was.slice(-WAS_MAX),
    file: gate?.file ?? null,
    node: gate?.node ?? null,
    touched: held ? touchedAt(paths, gate, now) : null, // a new id's sessions read what comes now
    epoch: gate !== null && Math.abs(gate.epoch - epoch()) < 500 ? gate.epoch : epoch(),
  });
}
/** When another hand last changed the settings, or null when that is QUIET_MS ago; now when the clock can't say. */
function touchedAt(paths, gate, now) {
  const before = typeof gate.touched === "number" && gate.touched <= now && now - gate.touched < QUIET_MS ? gate.touched : null;
  if (gate.file === versionNow(paths)) return before;
  let at = now;
  try {
    const { changed } = fileVersion(settingsFile(paths));
    if (Math.abs(gate.epoch - epoch()) < 1_000 && changed <= Date.now()) at = Math.max(0, Math.round(changed - epoch()));
  } catch {
    // gone meanwhile
  }
  return now - at < QUIET_MS ? at : before;
}

/**
 * The hook's settings for `id`. The Node named is the launcher's (gateNode); if that one is gone (an update, an
 * older OpenBots put back) the Bots' own `node`, on the PATH the launcher built (the system's folders after
 * it: a `node` that is a script needs them), until the next look names another. No Node: `exit 2`, a stop.
 */
export function gateSettings(paths, id, { node = gateNode(paths) } = {}) {
  const args = [inGate(paths, "hook.cjs"), settingsFile(paths), recordFile(paths), inGate(paths, STATE_FILE), id].map(quote).join(" ");
  // 0 goes on, 2 is the hook's own stop with its words; anything else (no script, no Node, killed) is a stop with ours.
  const command = `n=${quote(node)}; w=${quote(GATE_FAILED)}; [ -x "$n" ] || { n=node; w=${quote(GATE_NO_NODE)}; }; PATH="$PATH:/usr/bin:/bin" NODE_OPTIONS= NODE_PATH= "$n" ${args}; c=$?; [ "$c" = 0 ] && exit 0; [ "$c" = 2 ] || echo "$w" >&2; exit 2`;
  // Claude Code lets a call go on when a hook runs out of its time: the hook's own deadline is far under it (45 s, DEADLINE_MS).
  const hooks = [{ type: "command", command, timeout: 600 }];
  return { disableAllHooks: false, hooks: { UserPromptSubmit: [{ hooks }], PreToolUse: [{ matcher: "*", hooks }] } };
}

const nodes = new Map();
/** Whether `node` starts with nothing but the system's folders to help it, as in a Bot's session. */
const starts = (node) => spawnSync(node, ["--version"], { stdio: "ignore", timeout: 10_000, env: { PATH: "/usr/bin:/bin" } }).status === 0;
/**
 * `node`, or what it links to when only that starts: a version manager's `node` can be a script that looks
 * for the real one beside itself, and doesn't find it from a link's folder. The link is tried first: another
 * kind goes by the link's name. One trial per link.
 */
export function runningNode(node) {
  let real;
  try {
    real = fs.realpathSync(node);
  } catch {
    return node;
  }
  if (real === path.resolve(node)) return node;
  const key = `${node}\0${real}`;
  if (!nodes.has(key)) {
    const found = [node, real].find(starts);
    if (found === undefined) return node; // tried again next time
    nodes.set(key, found);
  }
  return nodes.get(key);
}

const executable = (file) => {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};
/** Whether `node` runs, and is new enough for the hook. An answer is kept while the file is the same one; no answer is not. */
function runsHook(node) {
  if (!executable(node)) return false;
  const { ino, mtimeMs } = fs.statSync(node);
  const key = `${node}\0${ino}\0${mtimeMs}`;
  if (!nodes.has(key)) {
    const { status } = spawnSync(node, ["-e", "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)"], { stdio: "ignore", timeout: 10_000, env: { PATH: "/usr/bin:/bin" } });
    if (status === null) return false;
    nodes.set(key, status === 0);
  }
  return nodes.get(key);
}
/**
 * The Node gate.json names: the one the launcher runs on. An update can remove that one under a running
 * launcher; then one on the Bots' PATH (folders no Bot can write in), else one install.sh brought. With
 * none, the launcher's again: every call stops, and GATE_NO_NODE says what to do.
 */
function gateNode(paths) {
  const named = runningNode(nodeCommand());
  if (executable(named)) return named;
  const onPath = botsPath({ toolsBin: sandboxToolsBin(paths), home: paths.homes?.[0] }).entries.map((entry) => path.join(entry.dir, "node"));
  const brought = path.join(paths.root, "node-runtime");
  const own = fs.existsSync(brought) ? fs.readdirSync(brought).sort((a, b) => b.localeCompare(a, "en", { numeric: true })).map((version) => path.join(brought, version, "bin", "node")) : [];
  return [...onPath, ...own].find(runsHook) ?? named;
}
/** Whether the Node the open sessions' checks name is gone and there is another: they keep the command they started with, so only a new id gets them on. */
const nodeOver = (paths, gate) => typeof gate.node === "string" && !executable(gate.node) && gateNode(paths) !== gate.node;

/** The gate's files besides its state, `[name, text]`; the one that names the others last. */
const gateFiles = (paths, id) => [...SCRIPTS.map(([name, source]) => [name, fs.readFileSync(fileURLToPath(new URL(source, import.meta.url)), "utf8")]), [GATE_FILE, `${JSON.stringify(gateSettings(paths, id), null, 2)}\n`]];

/**
 * After the settings: the hook's files for the id now, each written only when it differs. Last, so that
 * a session which starts meanwhile carries the id of before, and stops.
 */
export function finishGate(paths, written) {
  const id = botsSettingsId(paths);
  if (id === null) return;
  writeState(paths, { ...readGate(paths), file: written === undefined ? versionNow(paths) : versionOf(paths, written), node: gateNode(paths) });
  if (!marksReady(paths)) {
    fs.rmSync(inGate(paths, MARKS_DIR), { recursive: true, force: true });
    fs.mkdirSync(inGate(paths, MARKS_DIR), { recursive: true, mode: 0o700 });
  }
  if (!lapsed(paths, id)) fs.rmSync(inGate(paths, LAPSED_FILE), { force: true });
  for (const [name, text] of gateFiles(paths, id)) writeGateFile(paths, name, text);
}

/**
 * Before the server starts (cli/lifecycle.mjs): the gate is there for an install that never had one, and
 * names this version's Node, and the settings carry the mark's hook (a session that starts before the first
 * ensure would be asked for marks it doesn't leave yet). No session is open then, so settings in another
 * folder just get a new id, and marks left over go.
 *
 * Another process may hold the settings for longer than this waits. The start goes on without it: the gate
 * stays as the last ensure left it, and the launcher's looks do the rest once they can. Where no mark is
 * asked for yet, the hook's file goes meanwhile: the server starts no session without it.
 */
export function prepareGate(paths, { lockWaitMs = 10_000 } = {}) {
  if (!fs.existsSync(paths.claudeBotsDir)) return;
  ensureRoot(paths.controlDir);
  const lock = path.join(paths.controlDir, BOTS_SETTINGS_LOCK);
  try {
    withLockSync(lock, () => addMark(paths), { timeoutMs: lockWaitMs }); // no ensure of another process writes meanwhile
  } catch (error) {
    if (!isLockTimeout(error, lock)) throw error;
    if (typeof recordedRules(recordFile(paths))?.version !== "string") fs.rmSync(inGate(paths, GATE_FILE), { force: true });
    return;
  }
  fs.rmSync(inGate(paths, MARKS_DIR), { recursive: true, force: true });
  const gate = readGate(paths);
  const same = gate !== null && !lapsed(paths, gate.id) && inFolder(gate.folder, settingsFile(paths));
  writeState(paths, { id: same ? gate.id : crypto.randomUUID(), folder: same ? gate.folder : folderIdentity(settingsFile(paths)), next: recordedRules(recordFile(paths))?.version ?? null, was: [], file: null, touched: null, epoch: epoch() });
  finishGate(paths);
}

/** The mark's hook in settings that hold and don't have it (an older OpenBots wrote them), and on the record, as an ensure writes both. */
function addMark(paths) {
  const [found, record, must] = [readSettings(settingsFile(paths)).value, readSettings(recordFile(paths)).value, recordedRules(recordFile(paths))];
  if (must === null || must.version !== null || !settingsHold(found, must)) return;
  const { settings, command } = markSettings(paths, found);
  const text = `${JSON.stringify(settings, null, 2)}\n`;
  if (Buffer.byteLength(text) > CLAUDE_SETTINGS_MAX_BYTES) return; // the first ensure's to sort out
  writeManaged(paths.claudeBotsDir, ["settings.json"], text, { mode: 0o600 });
  writeManaged(paths.controlDir, [RECORD_FILE], `${JSON.stringify({ ...record, managed: { ...record.managed, gateMark: command } }, null, 2)}\n`, { mode: 0o600 });
}
