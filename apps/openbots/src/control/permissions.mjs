// Per-Bot permission levels (docs/design/permissions-v07.md): the owner's default and each Bot's
// own choice, in `<state>/control/permissions.json` (0600; the control dir is denied to every Bot),
// and the cards a level answered (`permission-uses.jsonl` beside it: the feed's "Allowed" line).
// The table itself is bot-kit `permissions` (loaded through kit.mjs).
import * as fs from "node:fs";
import * as path from "node:path";

import { importKit } from "../kit.mjs";
import { assertBotId } from "./bots.mjs";
import { GuardError, readManaged, writeManaged } from "./fsguard.mjs";

export const PERMISSIONS_FILE = "permissions.json";
export const PERMISSION_USES_FILE = "permission-uses.jsonl";
const MAX_FILE_BYTES = 256 * 1024;
const MAX_USES_BYTES = 1024 * 1024;
/** A use's `ruleId` in the rules' uses list: the level that answered, never a saved rule's id. */
export const LEVEL_RULE_PREFIX = "level:";

let kit = null;
export const loadPermissionsKit = () => (kit ??= importKit("bot-kit/permissions"));

/** The stored view (`{ defaultLevel, bots }`), the default when nothing is stored or it can't be read. */
export async function readPermissions(paths) {
  const k = await loadPermissionsKit();
  let raw = null;
  try {
    raw = readManaged(paths.controlDir, [PERMISSIONS_FILE], { maxBytes: MAX_FILE_BYTES });
  } catch {
    raw = null;
  }
  if (raw === null) return k.EMPTY_PERMISSIONS;
  try {
    return k.parsePermissions(JSON.parse(raw.toString("utf8")));
  } catch {
    return k.EMPTY_PERMISSIONS;
  }
}

/** The level `botId` runs at now. */
export async function botLevel(paths, botId) {
  const k = await loadPermissionsKit();
  return k.levelOf(await readPermissions(paths), botId);
}

/**
 * One change: `{ defaultLevel }` sets the default; `{ bot, level }` sets a Bot's own level, or with
 * `level: null` puts it back on the default. Returns the new view.
 */
export async function updatePermissions(paths, change) {
  const k = await loadPermissionsKit();
  if (typeof change !== "object" || change === null) throw new GuardError(400, "a change: { defaultLevel } or { bot, level }");
  const current = await readPermissions(paths);
  let next;
  if (change.bot !== undefined) {
    assertBotId(change.bot);
    if (change.level !== null && !k.isPermissionLevel(change.level)) throw new GuardError(400, `level: one of ${k.PERMISSION_LEVELS.join(", ")}, or null for the default`);
    const bots = { ...current.bots };
    if (change.level === null) delete bots[change.bot];
    else bots[change.bot] = change.level;
    next = { defaultLevel: current.defaultLevel, bots };
  } else if (change.defaultLevel !== undefined) {
    if (!k.isPermissionLevel(change.defaultLevel)) throw new GuardError(400, `defaultLevel: one of ${k.PERMISSION_LEVELS.join(", ")}`);
    next = { defaultLevel: change.defaultLevel, bots: current.bots };
  } else {
    throw new GuardError(400, "a change: { defaultLevel } or { bot, level }");
  }
  writeManaged(paths.controlDir, [PERMISSIONS_FILE], Buffer.from(`${JSON.stringify({ version: 1, ...next }, null, 2)}\n`));
  return next;
}

/** A Bot deleted: its own level goes with it (a Bot made again on the slug starts on the default). */
export async function forgetBotLevel(paths, botId) {
  const current = await readPermissions(paths);
  if (!Object.hasOwn(current.bots, botId)) return;
  await updatePermissions(paths, { bot: botId, level: null });
}

const usesPath = (paths) => path.join(paths.controlDir, PERMISSION_USES_FILE);

/** Records a card a level answered (before it is answered: an answer is never unrecorded). */
export function recordLevelUse(paths, { botId, level, action, threadId, requestId, summary }) {
  const file = usesPath(paths);
  try {
    if (fs.lstatSync(file).size > MAX_USES_BYTES) {
      const keep = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).slice(-2000);
      writeManaged(paths.controlDir, [PERMISSION_USES_FILE], Buffer.from(`${keep.join("\n")}\n`));
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const line = JSON.stringify({ at: new Date().toISOString(), botId, level, action, threadId, requestId, summary: summary ?? null });
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW, 0o600);
  try {
    fs.writeSync(fd, `${line}\n`);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The cards a level answered for a Bot (one thread's, when given), as the rules' uses list reads them.
 *
 * @param {ReturnType<typeof import("./config.mjs").controlPaths>} paths
 * @param {string} botId
 * @param {{ threadId?: string | null }} [options]
 */
export function levelUses(paths, botId, { threadId = null } = {}) {
  let text = "";
  try {
    text = fs.readFileSync(usesPath(paths), "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .flatMap((line) => {
      try {
        const entry = JSON.parse(line);
        return entry?.botId === botId && (threadId === null || entry.threadId === threadId) ? [entry] : [];
      } catch {
        return [];
      }
    })
    .map((entry) => ({ ruleId: `${LEVEL_RULE_PREFIX}${entry.level}`, threadId: entry.threadId, requestId: entry.requestId, summary: typeof entry.summary === "string" ? entry.summary : null, at: entry.at }));
}
