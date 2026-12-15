// The Bot's computer steps (docs/hld/computer-use.md "Data model"): one row per act and decision,
// appended to `<state>/computer/<bot>/audit.jsonl` (0600) and shown as the Computer page's steps.
// A row: `{ts, tool, site, decision: "free"|"granted"|"denied"|"refused", by: "host"|"owner",
// callId?, shot?, text}`. Text is the host's own words (never the page's or the model's beyond a
// short label), so the log stays readable and small.
import * as fs from "node:fs";

import { writeWhole } from "../pidFile.mjs";

export const AUDIT_DECISIONS = Object.freeze(["free", "granted", "denied", "refused"]);
const MAX_TEXT = 300;
/** Past this the log starts over from its newer half (the steps view shows the last 50). */
const MAX_AUDIT_BYTES = 4 * 1024 * 1024;
const READ_TAIL_BYTES = 512 * 1024;

/** Appends one row; returns it. Never throws (a full disk loses a step, not the act). */
export function appendAudit(file, { tool, site = "", decision, by = "host", callId = null, shot = null, text = "" }, { now = () => new Date() } = {}) {
  if (!AUDIT_DECISIONS.includes(decision)) throw new Error(`internal: audit decision ${JSON.stringify(decision)}`);
  const row = { ts: now().toISOString(), tool: String(tool), site: String(site ?? ""), decision, by: by === "owner" ? "owner" : "host" };
  if (callId) row.callId = String(callId);
  if (shot) row.shot = String(shot);
  row.text = String(text ?? "").replace(/\s+/g, " ").slice(0, MAX_TEXT);
  try {
    const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    if (size > MAX_AUDIT_BYTES) {
      const keep = readAudit(file, { limit: 2000 });
      // Whole: a full disk mid-trim must not cost the log its older steps.
      writeWhole(file, keep.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
    }
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  } catch {
    // best effort
  }
  return row;
}

/** The last `limit` rows, oldest first (newest last); unreadable lines are skipped. */
export function readAudit(file, { limit = 50 } = {}) {
  let text;
  try {
    const fd = fs.openSync(file, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const start = Math.max(0, size - READ_TAIL_BYTES);
      const buffer = Buffer.alloc(size - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      text = buffer.toString("utf8");
      if (start > 0) text = text.slice(text.indexOf("\n") + 1);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
  const rows = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const row = JSON.parse(line);
      if (row && typeof row === "object" && AUDIT_DECISIONS.includes(row.decision)) rows.push(row);
    } catch {
      // a torn line
    }
  }
  return Number.isInteger(limit) && limit > 0 ? rows.slice(-limit) : rows;
}
