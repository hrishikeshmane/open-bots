// What the last ensure left in each Bot and group chat folder's own settings, and what happened to those
// folders since: two small files in the control dir. The ensure (any process's) writes the first, the
// launcher's look (botFolderWatch.mjs) reads it and writes the second, and the app says what stands there.
import * as path from "node:path";

import { readManaged, writeManaged } from "./fsguard.mjs";

const FILES = "bot-folders.json";
const CHANGES = "bot-folder-changes.json";
const MAX_BYTES = 4 * 1024 * 1024;
const HOUR_MS = 60 * 60_000;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export const folderFilesPath = (paths) => path.join(paths.controlDir, FILES);

function readRecord(paths, name) {
  try {
    const value = JSON.parse(readManaged(paths.controlDir, [name], { maxBytes: MAX_BYTES })?.toString("utf8") ?? "null");
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}
const write = (paths, name, value) => writeManaged(paths.controlDir, [name], `${JSON.stringify(value)}\n`, { mode: 0o600 });

/** The last ensure's `{ files, relinked }` (botFolderSettings.mjs writeBotFolderSettings), or null; `relinked`: folder -> when (epoch ms). */
export function readFolderFiles(paths) {
  const value = readRecord(paths, FILES);
  return value === null || !isRecord(value.files) ? null : { files: value.files, relinked: isRecord(value.relinked) ? value.relinked : {} };
}

/** The ensure's: written only when it says something else. A link moved away stays on it for an hour, past the ensures after it. */
export function recordFolderFiles(paths, { files = {}, relinked = [] }, { now = Date.now() } = {}) {
  const before = readFolderFiles(paths);
  const kept = Object.fromEntries(Object.entries(before?.relinked ?? {}).filter(([, at]) => Math.abs(now - at) < HOUR_MS));
  const next = { files, relinked: { ...kept, ...Object.fromEntries(relinked.map((folder) => [folder, now])) } };
  if (JSON.stringify(next) !== JSON.stringify(before)) write(paths, FILES, next);
}

/** The look's `{ ended, held }`: folder -> the times its move ended the open chats in the last hour; folder -> when it last changed after that stopped. */
export function readFolderChanges(paths) {
  const value = readRecord(paths, CHANGES);
  return { ended: isRecord(value?.ended) ? value.ended : {}, held: isRecord(value?.held) ? value.held : {} };
}
export const writeFolderChanges = (paths, changes) => write(paths, CHANGES, changes);

/** What the app says of folders that keep being changed, one sentence group each. */
export function folderChangeProblems(paths) {
  return Object.keys(readFolderChanges(paths).held)
    .sort()
    .map((folder) => `Something keeps changing the folder ${path.join(folder, ".claude")}. OpenBots puts ${path.basename(folder)}'s safety settings back each time, but no longer restarts open chats for it: one that is already open may go on without them, and could then read and change your other Bots' files. Find what changes this folder (a backup or sync program, say) and have it leave the folder out. An hour after the last change OpenBots restarts the open chats once, and this goes away.`);
}
