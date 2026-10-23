// The channels' audit tail (docs/hld/channels.md §3.7: it stays after a Disconnect):
// <state>/channels/audit.jsonl, one line per access change (tokens saved, paired, re-armed,
// stood down, taken over, disconnected), names and times only: never a message, never a token.
// Kept to its newest 1,000 lines.
import { readManaged, writeManaged } from "../control/fsguard.mjs";
import { channelsDirOf } from "./config.mjs";

export const AUDIT_FILE = "audit.jsonl";
const KEEP_LINES = 1000;

export function appendManagedLine(paths, entry) {
  try {
    const raw = readManaged(channelsDirOf(paths), [AUDIT_FILE], { maxBytes: 4 * 1024 * 1024 });
    const lines = raw === null ? [] : raw.toString("utf8").split("\n").filter((line) => line.trim() !== "");
    lines.push(JSON.stringify(entry));
    writeManaged(channelsDirOf(paths), [AUDIT_FILE], `${lines.slice(-KEEP_LINES).join("\n")}\n`, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

export function readAudit(paths) {
  try {
    const raw = readManaged(channelsDirOf(paths), [AUDIT_FILE], { maxBytes: 4 * 1024 * 1024 });
    return raw === null ? [] : raw.toString("utf8").split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}
