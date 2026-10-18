// A Claude Bot's tool call, as Claude itself recorded it (saved rules, step 3 review): T3 keeps
// only a trimmed copy of a tool's input (`firstStringInputField`: `value.trim()`), so before a rule
// answers a card the launcher reads the raw call from the session's own transcript in the bots
// config dir, found by the card's native `tool_use` id, never by its text. Only the Bot folder's
// own project dirs are searched (`claudeProjectKey` of its typed and resolved spellings, exactly:
// no suffix match), each session's main transcript and its `subagents/` transcripts, newest first,
// read from the end (codexRollout.mjs `findLineFromEnd`: O_NOFOLLOW, bounded), no link followed.
import * as fs from "node:fs";
import * as path from "node:path";

import { findLineFromEnd } from "./codexRollout.mjs";
import { claudeProjectKey } from "./transcripts.mjs";

/** A tool_use id as Claude writes it (`toolu_…`; a stub's): never anything JSON would escape. */
export const TOOL_USE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;

export const TOOL_USE_LIMITS = Object.freeze({
  /** Transcripts looked at per lookup, newest first, modified within `recentMs`. */
  maxFiles: 24,
  recentMs: 6 * 60 * 60 * 1000,
  tailBytes: 1024 * 1024,
  maxLineBytes: 16 * 1024 * 1024,
  maxScanBytes: 64 * 1024 * 1024,
});

const lstatOrNull = (p) => {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
};
const entriesOf = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

/** The transcripts of the folder's sessions (main and subagents), newest first. */
export function folderTranscripts(configDir, folders, { now = Date.now(), limits = TOOL_USE_LIMITS } = {}) {
  const projects = path.join(configDir, "projects");
  const found = [];
  const keys = [...new Set(folders.filter((folder) => typeof folder === "string" && path.isAbsolute(folder)).map(claudeProjectKey))];
  const add = (file) => {
    const stat = lstatOrNull(file);
    if (stat !== null && stat.isFile() && file.endsWith(".jsonl") && now - stat.mtimeMs <= limits.recentMs) found.push({ file, mtimeMs: stat.mtimeMs });
  };
  for (const key of keys) {
    const dir = path.join(projects, key);
    const stat = lstatOrNull(dir);
    if (stat === null || !stat.isDirectory() || stat.isSymbolicLink()) continue;
    for (const name of entriesOf(dir)) {
      const entry = path.join(dir, name);
      const entryStat = lstatOrNull(entry);
      if (entryStat === null || entryStat.isSymbolicLink()) continue;
      if (entryStat.isFile()) add(entry);
      else if (entryStat.isDirectory()) {
        const subagents = path.join(entry, "subagents");
        const subStat = lstatOrNull(subagents);
        if (subStat === null || !subStat.isDirectory() || subStat.isSymbolicLink()) continue;
        for (const sub of entriesOf(subagents)) add(path.join(subagents, sub));
      }
    }
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limits.maxFiles);
}

/**
 * The tool call `toolUseId` as Claude recorded it in the folder's transcripts: `{ found: true,
 * name, input }` or `{ found: false, reason }`. `folders`: the Bot folder's spellings.
 */
export function findClaudeToolUse(configDir, { folders, toolUseId, now = Date.now(), limits = TOOL_USE_LIMITS }) {
  if (typeof toolUseId !== "string" || !TOOL_USE_ID.test(toolUseId)) return { found: false, reason: "the card names no tool call id" };
  const needle = JSON.stringify(toolUseId);
  let budget = limits.maxScanBytes;
  for (const { file } of folderTranscripts(configDir, folders, { now, limits })) {
    if (budget <= 0) break;
    let block = null;
    const { entry, read } = findLineFromEnd(
      file,
      needle,
      (candidate) => {
        if (candidate?.type !== "assistant" || !Array.isArray(candidate.message?.content)) return false;
        block = candidate.message.content.find((part) => part?.type === "tool_use" && part.id === toolUseId) ?? null;
        return block !== null;
      },
      { limits: { ...limits, tailBytes: Math.min(limits.tailBytes, budget) }, budget },
    );
    budget -= read;
    if (entry !== null && block !== null) {
      if (typeof block.name !== "string" || block.input === null || typeof block.input !== "object" || Array.isArray(block.input)) return { found: false, reason: "the call has no input Claude recorded" };
      return { found: true, name: block.name, input: block.input };
    }
  }
  return { found: false, reason: "the call is not in this Bot's transcripts (yet)" };
}

/** The keys a Bash call a command rule answers may carry: anything else (`run_in_background`, `dangerouslyDisableSandbox`, …) refuses. */
export const COMMAND_INPUT_KEYS = Object.freeze(["command", "description", "timeout"]);

/**
 * Why the raw call does not stand for exactly what the rule allows, or null. `kind: "command"`:
 * a Bash call whose keys are only `command`, `description`, `timeout`, and whose `command` is
 * byte for byte the rule's. `kind: "edit"`: an edit tool call whose raw path (`file_path`, or a
 * NotebookEdit's `notebook_path`) is byte for byte the path the card showed (`cardFile`).
 */
export function rawInputProblem(kind, raw, { command = null, cardFile = null, editTools = [] } = {}) {
  if (!raw.found) return raw.reason;
  if (kind === "command") {
    if (raw.name !== "Bash") return `the call is ${raw.name}, not Bash`;
    const extra = Object.keys(raw.input).find((key) => !COMMAND_INPUT_KEYS.includes(key));
    if (extra !== undefined) return `the call carries ${extra}`;
    if (raw.input.command !== command) return "the call's command is not byte for byte the rule's";
    if (raw.input.timeout !== undefined && typeof raw.input.timeout !== "number") return "the call's timeout is not a number";
    if (raw.input.description !== undefined && typeof raw.input.description !== "string") return "the call's description is not text";
    return null;
  }
  if (kind === "edit") {
    if (!editTools.includes(raw.name)) return `the call is ${raw.name}, not a file edit`;
    const file = raw.name === "NotebookEdit" ? raw.input.notebook_path : raw.input.file_path;
    if (typeof file !== "string" || file !== cardFile) return "the call's file is not byte for byte the one the card showed";
    return null;
  }
  return `no raw check for ${kind}`;
}
