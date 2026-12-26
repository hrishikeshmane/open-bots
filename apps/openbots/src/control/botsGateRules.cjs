// What the Bots' gate asks of their settings, for the hook (botsGateHook.cjs) and the launcher alike.
// Copied beside the hook into the control dir (botsGate.mjs), so it requires nothing but Node's own. Both
// are CommonJS: they run on every tool call, and Node starts that about 10 ms sooner than a module.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const commandsOf = (entries) => (Array.isArray(entries) ? entries : []).flatMap((entry) => (Array.isArray(entry?.hooks) ? entry.hooks : [])).map((hook) => hook?.command);

/** The version of the settings in the mark hook's command (botsGate.mjs settingsVersion), and so in a mark's name. */
const VERSION = /-([0-9a-f]{16})(?: |$)/;

/**
 * The rules a launcher's last ensure put in the settings, from its own record of them (the control
 * dir's bots-settings.state.json, `managed`), or null without one. Every version keeps that record, so
 * an older OpenBots put back over this one is held to the rules it wrote, not to these.
 */
function recordedRules(recordFile) {
  const managed = readSettings(recordFile).value?.managed;
  if (!isRecord(managed) || !Array.isArray(managed.deny) || managed.deny.length === 0) return null;
  return {
    deny: managed.deny,
    guard: isRecord(managed.t3GuardHook) ? commandsOf([managed.t3GuardHook]) : [],
    failIfUnavailable: managed.failIfUnavailable === true,
    sandbox: Object.fromEntries(["sandboxDenyRead", "sandboxDenyWrite", "deniedDomains"].map((name) => [name, Array.isArray(managed[name]) ? managed[name] : []])),
    mark: typeof managed.gateMark === "string" && managed.gateMark !== "" ? managed.gateMark : null,
    version: VERSION.exec(String(managed.gateMark))?.[1] ?? null,
    ask: Array.isArray(managed.ask) ? managed.ask : [],
    allow: Array.isArray(managed.allow) ? managed.allow : [],
  };
}

/** A connectors-server permission rule that would let a call run without asking, unless we put it there. */
const CONNECTOR_ALLOW = /^mcp__connectors(?:-unattended)?(?:__|$)/;
/** A `computer` permission rule: ours alone (a hand-added allow of preview_confirm would skip the owner). */
const COMPUTER_ALLOW = /^mcp__computer(?:__|$)/;
/** Whether an allow rule is one only the launcher may write. */
const onlyOurs = (rule) => typeof rule === "string" && (CONNECTOR_ALLOW.test(rule) || COMPUTER_ALLOW.test(rule));

/**
 * Whether settings ask wherever the launcher had them ask: every ask rule of its own is there, no allow of a
 * connector or the computer that it didn't write, and auto mode off. (An ask rule gone or an allow added alone
 * changes nothing in Claude Code, where ask beats allow and no rule asks as well; both together run a send
 * with no card.) Unlike a lost deny this is put right without a person: an ensure restores exactly these.
 */
function cardsHold(value, must) {
  if (must === null || must.mark === null) return true; // an older OpenBots wrote them
  if (value.permissions.disableAutoMode !== "disable" || value.disableAutoMode !== "disable") return false;
  const [ask, ours] = [new Set(Array.isArray(value.permissions.ask) ? value.permissions.ask : []), new Set(must.allow)];
  const allow = Array.isArray(value.permissions.allow) ? value.permissions.allow : [];
  return must.ask.every((rule) => ask.has(rule)) && allow.every((rule) => !onlyOurs(rule) || ours.has(rule));
}

/**
 * Whether parsed settings hold a Bot to the launcher's rules: every deny, the sandbox on with every path
 * and host it keeps from a Bot and no way around it, no bypass, the guard's hook. Whatever else a person added is theirs. `must`: `recordedRules`;
 * null asks only for what every settings file a launcher ever wrote has.
 */
function settingsHold(value, must = null) {
  if (!isRecord(value) || !isRecord(value.permissions) || !isRecord(value.sandbox)) return false;
  const { permissions, sandbox } = value;
  if (!Array.isArray(permissions.deny) || permissions.deny.length === 0 || permissions.disableBypassPermissionsMode !== "disable") return false;
  if (sandbox.enabled !== true || sandbox.allowUnsandboxedCommands !== false || value.disableAllHooks === true) return false;
  if (must === null) return true;
  if (!isRecord(must) || !Array.isArray(must.deny) || !Array.isArray(must.guard)) return false;
  if (must.failIfUnavailable === true && sandbox.failIfUnavailable !== true) return false;
  const lists = { sandboxDenyRead: sandbox.filesystem?.denyRead, sandboxDenyWrite: sandbox.filesystem?.denyWrite, deniedDomains: sandbox.network?.deniedDomains };
  for (const [name, ours] of Object.entries(must.sandbox ?? {})) {
    const there = new Set(Array.isArray(lists[name]) ? lists[name] : []);
    if (!ours.every((entry) => there.has(entry))) return false;
  }
  // What this version always writes; an older OpenBots (no mark) may not have.
  if (typeof must.mark === "string" && (sandbox.autoAllowBashIfSandboxed !== false || sandbox.network?.allowLocalBinding !== false || sandbox.filesystem?.disabled !== undefined)) return false;
  const deny = new Set(permissions.deny);
  const hooks = new Set(commandsOf(value.hooks?.PreToolUse));
  if (typeof must.mark === "string" && !(hooks.has(must.mark) && commandsOf(value.hooks?.UserPromptSubmit).includes(must.mark))) return false;
  return must.deny.every((rule) => deny.has(rule)) && must.guard.every((command) => hooks.has(command));
}

/**
 * Which folder the settings file is in, or null: deleted and made again, it is another one, and Claude
 * Code goes on watching the one it started with, so a session from before never sees a later write. The
 * inode alone can't say it: a folder made again at once mostly gets the same one. So with it the time the
 * folder was made, where this disk keeps that (`born`: `tellsBirth`; recorded here, never guessed at a
 * check); elsewhere the last change of a file made in it now, which no copy can carry over.
 */
function folderIdentity(settingsFile, { born = tellsBirth } = {}) {
  try {
    const dir = path.dirname(settingsFile);
    const known = born(dir);
    if (!known) {
      fs.rmSync(path.join(dir, SIGN_FILE), { force: true });
      fs.writeFileSync(path.join(dir, SIGN_FILE), "OpenBots knows this folder by this file.\n", { mode: 0o600 });
      pause(20); // past this tick of the disk's clock: nothing made from here on has the same time
    }
    const stat = fs.statSync(dir, { bigint: true });
    return `${stat.ino}:${known ? stat.birthtimeNs : signOf(dir)}`;
  } catch {
    return null;
  }
}
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const SIGN_FILE = ".openbots-folder";
const signOf = (dir, stat = (at) => fs.lstatSync(at, { bigint: true })) => {
  const sign = stat(path.join(dir, SIGN_FILE));
  return `file-${sign.ino}-${sign.ctimeNs}`;
};

/**
 * Whether the disk `dir` is on keeps the time a folder was made. Where it doesn't, Node gives 0 or the
 * folder's last change in its place. So the folder is changed (its mode, to what it is): a time that is
 * still the same after its last change moved past it is a real one. False when that can't be told.
 */
function tellsBirth(dir, { stat = (at) => fs.statSync(at, { bigint: true }), touch = (at, mode) => fs.chmodSync(at, mode), tries = 40 } = {}) {
  try {
    const before = stat(dir);
    for (let tried = 0; tried < tries; tried += 1) {
      touch(dir, Number(before.mode & 0o7777n));
      const now = stat(dir);
      if (now.ctimeNs !== before.ctimeNs && now.ctimeNs !== now.birthtimeNs) return now.birthtimeNs !== 0n && now.birthtimeNs === before.birthtimeNs;
      pause(5); // the disk's clock ticks every few ms
    }
  } catch {
    // not ours to change
  }
  return false;
}

/**
 * Whether the settings file is still in the folder `recorded` names (`folderIdentity`). A folder renamed
 * away and back is the same one: whether a session still holds its rules then, its mark says (`takeMark`).
 * `stat`: tests.
 */
function inFolder(recorded, settingsFile, stat = (at) => fs.lstatSync(at, { bigint: true })) {
  if (typeof recorded !== "string") return false;
  try {
    const dir = path.dirname(settingsFile);
    const now = stat(dir);
    const [ino, sign = ""] = recorded.split(":");
    return ino === String(now.ino) && sign === (sign.startsWith("file-") ? signOf(dir, stat) : String(now.birthtimeNs));
  } catch {
    return false;
  }
}

/** A mark nobody took is removed after this long. */
const MARK_KEPT_MS = 60_000;
/**
 * The hooks of one call start together: a mark made longer before its check than this is another call's.
 * Only for an input that names no call of its own; one that does can be nobody else's (MARK_KEPT_MS).
 */
const MARK_FRESH_MS = 10_000;

/**
 * Takes the mark of one call, once: true when the settings' own hook left one with exactly this input.
 * Claude Code gives every hook of a call the same bytes, and they name the session and the call
 * (`tool_use_id`, or a prompt's `prompt_id`), so no other chat's mark fits and no older one. A mark
 * being written is shorter, and doesn't fit yet. `since`: when the check started; `freshMs`: how long before
 * it the mark may have been left. Answers the version of
 * the settings the session held as it left the mark ("": one that names none), or null without a mark.
 */
function takeMark(dir, input, since, freshMs = MARK_FRESH_MS) {
  let taken = null;
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      const stat = fs.lstatSync(file);
      if (taken === null && stat.isFile() && since - stat.mtimeMs < freshMs && stat.mtimeMs - since < MARK_KEPT_MS && stat.size === input.length && fs.readFileSync(file).equals(input)) {
        fs.unlinkSync(file); // throws when another check took it
        taken = VERSION.exec(name)?.[1] ?? "";
      } else if (Date.now() - stat.mtimeMs > MARK_KEPT_MS) fs.unlinkSync(file);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return taken;
}

/** The command of the hook that marks each call (botsGate.mjs gateMarkCommand), from whichever state folder. */
const isMarkCommand = (command) => typeof command === "string" && command.startsWith("umask 077; ") && command.includes("/bots-gate/marks'/$$");

/** `settings` without that hook, whose command carries their version. */
function unmarked(settings) {
  if (!isRecord(settings.hooks)) return settings;
  const { hooks: found, ...rest } = settings;
  const hooks = { ...found };
  for (const event of ["PreToolUse", "UserPromptSubmit"]) {
    if (!Array.isArray(hooks[event])) continue;
    hooks[event] = hooks[event].filter((entry) => !commandsOf([entry]).some(isMarkCommand));
    if (hooks[event].length === 0) delete hooks[event];
  }
  return Object.keys(hooks).length > 0 ? { ...settings, hooks } : rest;
}

/**
 * A version for settings: the digest of all of them but the mark's own hook, which carries it. A person's own
 * entries count too. It tells two writes apart and proves nothing (that nobody but the settings' hook leaves
 * a mark is the folder's doing), and it is no secret.
 */
function settingsVersion(settings) {
  // Here, not at the top: Node takes about 6 ms to load it, and a call needs it only between an ensure's writes.
  const { createHash } = require("node:crypto");
  return createHash("sha256").update(JSON.stringify(unmarked(settings))).digest("hex").slice(0, 16);
}

/**
 * What the settings there are to the launcher: null when they don't hold a Bot to its rules, else
 * `{ version }`, theirs, or null for settings that leave no marks (an older OpenBots wrote them); `cards` false
 * when they hold but for what asks (`cardsHold`): no call may go on then either. `must`:
 * the record of its last write (`recordedRules`); `next`: the version it was about to write then, or null. The
 * record comes after the settings, and a launcher can end between the two: settings that are word for word
 * the ones it meant to write are right as well.
 */
function heldSettings(value, must, next) {
  if (must === null) return null;
  const held = settingsHold(value, must);
  if (held && cardsHold(value, must)) return { version: must.mark === null ? null : (must.version ?? ""), cards: true };
  // Word for word what an ensure was about to write (a connector just granted, say), its record still to come.
  if (typeof next !== "string" || !settingsHold(value) || settingsVersion(value) !== next) return held ? { version: null, cards: false } : null;
  const marked = (event) => commandsOf(value.hooks?.[event]).some((command) => isMarkCommand(command) && VERSION.exec(command)?.[1] === next);
  return marked("PreToolUse") && marked("UserPromptSubmit") ? { version: next, cards: true } : null;
}

/** A clock no one sets: the same for every process since this computer started, and it stands still while that sleeps, as they do. */
const ticks = () => Number(process.hrtime.bigint() / 1_000_000n);
/** What `Date.now()` was when `ticks` was 0: another one later, and the clock was set (or the computer slept). */
const epoch = () => Date.now() - ticks();

/**
 * How long after a change of the settings a session may still run on what it had read before: it reads them
 * again after about a second (measured: 1.9 s at most), so three times that.
 */
const QUIET_MS = 6_000;

/** The settings file as it is now, told from every other write of it: `{ version, changed }` (`changed`: ms, by the clock). */
function fileVersion(settingsFile) {
  const stat = fs.statSync(settingsFile, { bigint: true });
  return { version: `${stat.ino}:${stat.ctimeNs}:${stat.size}`, changed: Number(stat.ctimeNs / 1_000_000n) };
}

/** The settings file parsed: `{ value }`, `{ missing: true }`, or `{}` when it can't be read (a FIFO never holds the caller). */
function readSettings(settingsFile) {
  try {
    if (!fs.statSync(settingsFile).isFile()) return {};
    return { value: JSON.parse(fs.readFileSync(settingsFile, "utf8")) };
  } catch (error) {
    return error?.code === "ENOENT" ? { missing: true } : {};
  }
}

exports.recordedRules = recordedRules;
exports.settingsHold = settingsHold;
exports.onlyOurs = onlyOurs;
exports.folderIdentity = folderIdentity;
exports.inFolder = inFolder;
exports.tellsBirth = tellsBirth;
exports.takeMark = takeMark;
exports.MARK_KEPT_MS = MARK_KEPT_MS;
exports.unmarked = unmarked;
exports.settingsVersion = settingsVersion;
exports.heldSettings = heldSettings;
exports.ticks = ticks;
exports.epoch = epoch;
exports.QUIET_MS = QUIET_MS;
exports.fileVersion = fileVersion;
exports.readSettings = readSettings;
