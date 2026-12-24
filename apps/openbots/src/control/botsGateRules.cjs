// What the Bots' gate asks of their settings, for the hook (botsGateHook.cjs) and the launcher alike.
// Copied beside the hook into the control dir (botsGate.mjs), so it requires nothing but Node's own. Both
// are CommonJS: they run on every tool call, and Node starts that about 10 ms sooner than a module.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const commandsOf = (entries) => (Array.isArray(entries) ? entries : []).flatMap((entry) => (Array.isArray(entry?.hooks) ? entry.hooks : [])).map((hook) => hook?.command);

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
  };
}

/**
 * Whether parsed settings hold a Bot to the launcher's rules: every deny, the sandbox on with no way
 * around it, no bypass, the guard's hook. Whatever else a person added is theirs. `must`: `recordedRules`;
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
  const deny = new Set(permissions.deny);
  const hooks = new Set(commandsOf(value.hooks?.PreToolUse));
  return must.deny.every((rule) => deny.has(rule)) && must.guard.every((command) => hooks.has(command));
}

/**
 * Which folder the settings file is in, or null: deleted and made again, it is another one. Claude
 * Code watches the folder it started with, so a session from before never sees the new one's settings.
 */
function folderIdentity(settingsFile) {
  try {
    const stat = fs.statSync(path.dirname(settingsFile), { bigint: true });
    return `${stat.ino}:${stat.birthtimeNs}`;
  } catch {
    return null;
  }
}

/**
 * Whether the settings file is still in the folder `recorded` names (`folderIdentity`). Where the system
 * can't say when a folder was made, Node gives its last change instead, which every write moves: then
 * the inode alone decides, or each write would stop every Bot. `stat`: tests.
 */
function inFolder(recorded, settingsFile, stat = (dir) => fs.statSync(dir, { bigint: true })) {
  if (typeof recorded !== "string") return false;
  try {
    const now = stat(path.dirname(settingsFile));
    const [ino, made] = recorded.split(":");
    return ino === String(now.ino) && (made === String(now.birthtimeNs) || now.birthtimeNs === now.ctimeNs);
  } catch {
    return false;
  }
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
exports.folderIdentity = folderIdentity;
exports.inFolder = inFolder;
exports.readSettings = readSettings;
