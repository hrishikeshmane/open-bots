// The codex-bots escalation gate's facts (docs/hld/codex-bots.md §6.2, Fable round 1 items 2-4).
//
// A Codex approval request does not say whether accepting it runs the command in the sandbox or
// outside it (`sandbox_permissions: "require_escalated"`): both look the same. The model's own
// call does, and Codex writes it to the session's rollout (CODEX_HOME/sessions/YYYY/MM/DD/
// rollout-*.jsonl) before it asks. This module finds that call by its id and says what it is.
// It reads only the END of recent rollout files (the newest whole lines): a long session's file
// grows past any head limit, and the call being approved was written last.
//
// What bot-web's cards and the adapter's gate do with a verdict: only `sandboxed` (a command) and
// `allowed` (a file change) may be accepted; everything else is Deny only, fail closed.
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath, foldName } from "../paths.mjs";
import { PERSONA_FILES, PROTECTED_DIRS } from "./botsPolicy.mjs";
import { CODEX_FOLDER_PLANTS, workdirHidesBwrap } from "./codexBotsConfig.mjs";

export const ROLLOUT_LIMITS = Object.freeze({
  /** Files looked at per lookup, newest first, modified within `recentMs`. */
  maxFiles: 16,
  recentMs: 6 * 60 * 60 * 1000,
  /** The tail read first; doubled while the matching line starts before it. */
  tailBytes: 4 * 1024 * 1024,
  /** The most read back from one file (to reach an earlier call, or the start of a huge line). */
  maxLineBytes: 64 * 1024 * 1024,
  /** Bytes read per lookup across all files, newest first (the control API is synchronous). */
  maxScanBytes: 96 * 1024 * 1024,
  /** The head read for the session's cwd (session_meta carries the base instructions). */
  headBytes: 4 * 1024 * 1024,
  /** Directories walked under sessions/ (years, months, days). */
  maxDirs: 4000,
});

/** A call id as Codex writes it (OpenAI `call_…`, or a stub's): never anything JSON would escape. */
export const CALL_ID = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,199}$/;
const ROLLOUT = /^rollout-.*\.jsonl$/;
/** Codex's shell tools (0.162: unified exec; the others are older or provider variants). */
const SHELL_TOOLS = new Set(["exec_command", "shell", "shell_command", "local_shell", "container.exec"]);
/** The sandbox override values that keep a command in the sandbox. */
const DEFAULT_SANDBOX = new Set([undefined, null, "use_default", "default"]);

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

/** Recent rollout files under CODEX_HOME/sessions, newest first (no symlink is ever followed). */
export function recentRollouts(codexHome, { now = Date.now(), limits = ROLLOUT_LIMITS } = {}) {
  const root = path.join(codexHome, "sessions");
  const found = [];
  const stack = [root];
  let dirs = 0;
  while (stack.length > 0 && dirs < limits.maxDirs) {
    const dir = stack.pop();
    dirs += 1;
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const file = path.join(dir, name);
      const stat = lstatOrNull(file);
      if (stat === null || stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) stack.push(file);
      else if (stat.isFile() && ROLLOUT.test(name) && now - stat.mtimeMs <= limits.recentMs) found.push({ file, mtimeMs: stat.mtimeMs, size: stat.size });
    }
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limits.maxFiles);
}

function readRange(fd, start, length) {
  const buffer = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const read = fs.readSync(fd, buffer, offset, length - offset, start + offset);
    if (read === 0) break;
    offset += read;
  }
  return buffer.subarray(0, offset);
}

function openRollout(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  const stat = fs.fstatSync(fd);
  if (!stat.isFile()) {
    fs.closeSync(fd);
    return null;
  }
  return { fd, size: stat.size };
}

/**
 * The newest line of `file` that holds `needle` and passes `accept(parsed)`: read from the end,
 * the window doubled while the id is not found (or the line's start lies before the window) and
 * the file has more, up to `maxLineBytes` and the caller's `budget`. `{ entry, line, read }`;
 * `read` is what it cost.
 */
export function findLineFromEnd(file, needle, accept, { limits = ROLLOUT_LIMITS, budget = limits.maxScanBytes } = {}) {
  const opened = openRollout(file);
  if (opened === null) return { entry: null, read: 0 };
  const { fd, size } = opened;
  let read = 0;
  try {
    let window = Math.min(size, limits.tailBytes, budget);
    for (;;) {
      const start = size - window;
      const text = readRange(fd, start, window).toString("utf8");
      read += window;
      let at = text.lastIndexOf(needle);
      while (at !== -1) {
        const lineStart = text.lastIndexOf("\n", at) + 1;
        // The line may begin before the window: only a wider read can tell.
        if (lineStart === 0 && start > 0) break;
        const lineEnd = text.indexOf("\n", at);
        try {
          const entry = JSON.parse(text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd));
          if (accept(entry)) return { entry, read };
        } catch {
          // A partial last line (being written) or a foreign one: keep looking further back.
        }
        at = lineStart >= 2 ? text.lastIndexOf(needle, lineStart - 2) : -1;
      }
      const next = Math.min(size, window * 2, limits.maxLineBytes);
      if (start === 0 || next === window || read + next > budget) return { entry: null, read };
      window = next;
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** The session's cwd (session_meta, the file's first line), or null. */
export function rolloutCwd(file, { limits = ROLLOUT_LIMITS } = {}) {
  const opened = openRollout(file);
  if (opened === null) return null;
  try {
    const text = readRange(opened.fd, 0, Math.min(opened.size, limits.headBytes)).toString("utf8");
    const end = text.indexOf("\n");
    if (end === -1) return null;
    const meta = JSON.parse(text.slice(0, end));
    return meta?.type === "session_meta" && typeof meta.payload?.cwd === "string" ? meta.payload.cwd : null;
  } catch {
    return null;
  } finally {
    fs.closeSync(opened.fd);
  }
}

const isCall = (callId) => (entry) =>
  entry?.type === "response_item" && ["function_call", "custom_tool_call", "local_shell_call"].includes(entry.payload?.type) && entry.payload?.call_id === callId;

/** The model's call `callId` in the recent rollouts: `{ file, payload, cwd }` or null. */
export function findRolloutCall(codexHome, callId, options = {}) {
  if (typeof callId !== "string" || !CALL_ID.test(callId)) return null;
  const needle = `"call_id":"${callId}"`;
  const limits = options.limits ?? ROLLOUT_LIMITS;
  // `options.budget` ({ left }): bytes shared with the caller's other lookups (call-result's batch).
  const budget = options.budget ?? { left: limits.maxScanBytes };
  for (const { file } of recentRollouts(codexHome, options)) {
    if (budget.left <= 0) break;
    const found = findLineFromEnd(file, needle, isCall(callId), { limits, budget: budget.left });
    budget.left -= found.read;
    if (found.entry !== null) return { file, payload: found.entry.payload, cwd: rolloutCwd(file, options) };
  }
  return null;
}

function parseArguments(payload) {
  if (typeof payload?.arguments !== "string") return null;
  try {
    const value = JSON.parse(payload.arguments);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const isTurnContext = (entry) => entry?.type === "turn_context";

/**
 * Whether the newest turn in `file` runs with the Bots' read denies. Codex (0.166.0 and newer)
 * records each turn's permissions, and only the Bots' profile puts a `deny` in them: the server's
 * resume of a chat it continues by itself replaces that profile (t3Settings.mjs CONTINUE_SETTING).
 * No record counts as no denies.
 */
export function hasReadDenies(file, { limits = ROLLOUT_LIMITS } = {}) {
  const entries = findLineFromEnd(file, '"type":"turn_context"', isTurnContext, { limits }).entry?.payload?.permission_profile?.file_system?.entries;
  return Array.isArray(entries) && entries.some((entry) => entry?.access === "deny");
}

/**
 * What a command approval would run: `sandboxed` (in the Bot's sandbox), `escalated` (the model
 * asked to leave it, or for extra permissions), `stdin` (input to a running process: Codex asks
 * only for one started outside the sandbox), or `unknown`. Pure.
 */
export function classifyCommandCall(found) {
  if (found === null) return { verdict: "unknown", reason: "no such call in the session's recent log" };
  const { payload } = found;
  const tool = typeof payload?.name === "string" ? payload.name : payload?.type ?? null;
  if (tool === "write_stdin") return { verdict: "stdin", reason: "input to a command that is already running", tool };
  if (payload?.type !== "function_call" || !SHELL_TOOLS.has(tool)) return { verdict: "unknown", reason: `not a shell call (${tool ?? "?"})`, tool };
  const args = parseArguments(payload);
  if (args === null) return { verdict: "unknown", reason: "the call's arguments could not be read", tool };
  if (!DEFAULT_SANDBOX.has(args.sandbox_permissions)) return { verdict: "escalated", reason: `it asks to run outside the sandbox (${String(args.sandbox_permissions)})`, tool };
  if (args.additional_permissions !== undefined && args.additional_permissions !== null) return { verdict: "escalated", reason: "it asks for extra permissions", tool };
  if (args.with_additional_permissions !== undefined && args.with_additional_permissions !== null) return { verdict: "escalated", reason: "it asks for extra permissions", tool };
  return { verdict: "sandboxed", reason: "it runs in the sandbox", tool };
}

/**
 * What each target line of an apply_patch text does, and its path, in order. Codex trims every line
 * before it looks for a header (Unicode white space, codex 0.166 `streaming_parser.rs`), so an
 * indented header counts here too, wherever it stands: one line too many only refuses more.
 */
export function patchOperations(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    const match = /^\p{White_Space}*\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/su.exec(line);
    if (match === null) continue;
    // By hand: a pattern anchored at the end would try every space of a long run.
    let end = match[2].length;
    while (end > 0 && /\p{White_Space}/u.test(match[2][end - 1])) end -= 1;
    if (end > 0) out.push({ op: match[1], target: match[2].slice(0, end) });
  }
  return out;
}

/** The file paths an apply_patch text touches (Add, Update, Delete and Move to lines). */
export const patchTargets = (text) => patchOperations(text).map((entry) => entry.target);

/** The script a shell call runs: `cmd` (exec_command), or `command` (older tools: a string, or `[shell, flag, script]`). */
function scriptOf(payload, args) {
  if (!SHELL_TOOLS.has(payload?.name)) return null;
  if (payload.name === "exec_command") return args.cmd;
  return Array.isArray(args.command) ? (args.command.length === 3 ? args.command[2] : null) : args.command;
}

/**
 * The only shell scripts Codex takes as a patch (codex 0.166 apply-patch `invocation.rs`): the whole
 * script is one `apply_patch` heredoc, after at most one `cd <folder> &&`. The folder in any other
 * spelling than a plain word or plain quotes is left out: Codex takes it literally, not as a shell.
 */
const PATCH_SCRIPT = /^\s*(?:cd[ \t]+(?:([^\s\p{Cc}"'`$\\~*?[\]{}<>|&;()#!]+)|"([^"`$\\\p{Cc}]+)"|'([^'\p{Cc}]+)')[ \t]*&&[ \t]*)?(?:apply_patch|applypatch)[ \t]*<<-?[ \t]*(["']?)([\w.-]+)\4[ \t]*\n(.*)\n[ \t]*\5\s*$/su;

/**
 * The patch a call carries, read as Codex reads it: `{ text, cd }`, or null when it is none, or one
 * OpenBots can't read exactly. From the apply_patch tool, or from the script a shell call runs and
 * never from another argument beside it, which Codex ignores.
 */
export function patchOf(payload) {
  if (payload?.type === "custom_tool_call") return payload.name === "apply_patch" && typeof payload.input === "string" ? { text: payload.input, cd: null } : null;
  const args = parseArguments(payload);
  const script = args === null ? null : scriptOf(payload, args);
  const match = typeof script === "string" ? PATCH_SCRIPT.exec(script) : null;
  if (match === null) return null;
  const cd = match[1] ?? match[2] ?? match[3] ?? null;
  return cd !== null && cd !== cd.trim() ? null : { text: match[6], cd };
}

/** The folders that move a call from its session's: its `workdir`, then its patch's `cd` (Codex joins them in that order). */
function movesOf(payload, patch) {
  const workdir = parseArguments(payload)?.workdir;
  return [workdir, patch?.cd].filter((dir) => typeof dir === "string");
}

/**
 * Names at a Bot folder's root (or any depth, for the dirs) a Bot's patch may never touch, folded
 * (`foldName`): on a case-insensitive filesystem `agents.md` or `.CODEX/` is the protected one.
 */
const PROTECTED_ROOT_FILES = new Set([...PERSONA_FILES, ...CODEX_FOLDER_PLANTS].map(foldName));
const PROTECTED_DIR_NAMES = new Set([...PROTECTED_DIRS, ".codex", ".agents", ".git"].map(foldName));

/**
 * Why a Bot's patch may not write `file` (absolute), or null: outside its folder, a symlinked
 * component, a persona or harness file at its root, or a protected dir at any depth.
 */
export function protectedPatchPath(file, botFolder) {
  const folder = path.resolve(botFolder);
  const target = path.resolve(file);
  if (target !== folder && !target.startsWith(`${folder}${path.sep}`)) return `${target} is outside the Bot's folder`;
  const parts = path.relative(folder, target).split(path.sep).filter(Boolean);
  if (parts.length === 0) return "the Bot's folder itself";
  if (parts.some((part) => part === "..")) return `${target} leaves the Bot's folder`;
  // As the first part of a longer path too: `.mcp.json/x.md` would make the persona name a folder.
  if (PROTECTED_ROOT_FILES.has(foldName(parts[0]))) return `${parts[0]} is one of the Bot's own files (persona or harness), which it cannot change`;
  const dir = parts.find((part) => PROTECTED_DIR_NAMES.has(foldName(part)));
  if (dir !== undefined) return `${dir}/ is harness configuration the Bot cannot change`;
  // A symlink anywhere on the way (an existing component), so the real target may be elsewhere.
  let current = folder;
  for (const part of parts) {
    current = path.join(current, part);
    const stat = lstatOrNull(current);
    if (stat === null) break;
    if (stat.isSymbolicLink()) return `${path.relative(folder, current)} is a symlink`;
  }
  return null;
}

/** An allowed file change's files the patch makes (Add File, Move to): internal, never in the API's answer. */
const CREATED = Symbol("created");

const isInside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);

/**
 * The Bot folder as `cwd` spells it: the ancestor of `cwd` (itself included) whose canonical path
 * is `folder`, or null. A session records its cwd as T3 passed it (`/home/u/…` where `/home/u`
 * links to `/local/home/u`), while the launcher knows each folder by its canonical path.
 */
function folderSpelling(cwd, folder) {
  let dir = path.resolve(cwd);
  for (;;) {
    if (canonicalPath(dir) === folder) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * A file-change approval: the patch's paths, from the model's call in the rollout, judged against
 * the Bot folder. `allowed` only when every path was found and none is protected; `protected` or
 * `unknown` otherwise (Fable round 1 item 4: refuse AND say why).
 *
 * Every comparison is made in one spelling, the canonical one (RC3-02: the session's cwd is the
 * typed `/home/…` path, the Bot folders are resolved): the session's cwd and the Bot folders go
 * through canonicalPath; each target is resolved as Codex resolves it (against the recorded cwd and
 * the call's workdir and `cd`), then re-rooted on the canonical folder when it lies under the folder's
 * typed spelling, else resolved itself. protectedPatchPath then walks the re-rooted path from the
 * canonical folder with lstat, so a symlink on the way is still refused, not followed.
 */
export function classifyFileChange(found, { botFolders = [] } = {}) {
  if (found === null) return { verdict: "unknown", reason: "no such call in the session's recent log", paths: [] };
  const patch = patchOf(found.payload);
  if (patch === null) return { verdict: "unknown", reason: "the call carries no patch OpenBots can read", paths: [] };
  const cwd = found.cwd;
  if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return { verdict: "unknown", reason: "the session's folder is not known", paths: [] };
  const moves = movesOf(found.payload, patch);
  const base = path.resolve(cwd, ...moves);
  const operations = patchOperations(patch.text);
  const targets = operations.map((entry) => entry.target);
  const typed = targets.map((target) => path.resolve(base, target));
  if (typed.length === 0) return { verdict: "unknown", reason: "the patch names no file", paths: typed };
  // A line break or a control character in a name: not the path a person would read on the card.
  if (targets.some((target) => /[\p{Cc}\p{Zl}\p{Zp}]/u.test(target))) return { verdict: "unknown", reason: "a file's name in the patch has a hidden character", paths: typed };
  // `..` is resolved here by the text, but by the OS after any link before it (`notes/link/../x`
  // lands next to the link's target): the lexical path would not be where the file goes.
  const dotted = [...targets, ...moves].find((entry) => entry.split(/[\\/]+/).includes(".."));
  if (dotted !== undefined) return { verdict: "protected", reason: `${dotted} uses "..", which a link on the way could send anywhere`, paths: typed };
  const session = canonicalPath(cwd);
  const folder = botFolders.map((dir) => canonicalPath(dir)).find((dir) => isInside(session, dir)) ?? null;
  if (folder === null) return { verdict: "unknown", reason: "the session does not run in a Bot folder", paths: typed };
  const spelled = folderSpelling(cwd, folder);
  const paths = typed.map((file) => (spelled !== null && isInside(file, spelled) ? path.join(folder, path.relative(spelled, file)) : canonicalPath(file)));
  const reasons = paths.map((file) => protectedPatchPath(file, folder)).filter((reason) => reason !== null);
  if (reasons.length > 0) return { verdict: "protected", reason: reasons[0], paths };
  // Files the patch makes (Add File, Move to): only their folders may need making on an accept.
  const created = paths.filter((_, index) => operations[index]?.op === "Add File" || operations[index]?.op === "Move to");
  // Kept off the answer (not enumerable): the API and the card see verdict, reason and paths.
  return Object.defineProperty({ verdict: "allowed", reason: "every file is inside the Bot's folder and none is protected", paths }, CREATED, { value: created });
}

/** The most folders one accepted patch may have created for it. */
const MAX_PREPARED_DIRS = 32;

/**
 * Creates the missing parent folders of an allowed file change's targets (QA RC4-01). Under T3's
 * read-only turn Codex applies an approved patch with only its target files writable (codex
 * 0.162 exec-server `fs_sandbox.rs`; apply-patch `invocation.rs` "Failed to create parent
 * directories"), so `Add File: notes/x.md` fails while `notes/` is missing. Called only for an
 * accept, after `classifyFileChange` allowed every target (inside the Bot folder, no protected
 * name at any depth, no link on the way). Each folder is made one level at a time below the
 * canonical Bot folder, checked with lstat before and after: a plain directory or nothing. Returns
 * `{ created }`, or `{ problem }` when one can't be made.
 */
export function preparePatchParents(targets, folder) {
  const created = [];
  for (const target of targets) {
    const parts = path.relative(folder, path.dirname(target)).split(path.sep).filter(Boolean);
    if (path.relative(folder, target).startsWith("..") || parts.some((part) => part === ".." || PROTECTED_DIR_NAMES.has(foldName(part)))) return { created, problem: `${target} is not a folder OpenBots makes` };
    let current = folder;
    for (const part of parts) {
      current = path.join(current, part);
      const before = lstatOrNull(current);
      if (before !== null) {
        if (before.isSymbolicLink() || !before.isDirectory()) return { created, problem: `${path.relative(folder, current)} is not a plain folder` };
        continue;
      }
      if (created.length >= MAX_PREPARED_DIRS) return { created, problem: `more than ${MAX_PREPARED_DIRS} new folders` };
      try {
        fs.mkdirSync(current, { mode: 0o755 });
      } catch (error) {
        if (error?.code !== "EEXIST") return { created, problem: `couldn't make ${path.relative(folder, current)} (${error?.code ?? error?.message ?? error})` };
      }
      const after = lstatOrNull(current);
      if (after === null || after.isSymbolicLink() || !after.isDirectory()) return { created, problem: `${path.relative(folder, current)} is not a plain folder` };
      created.push(current);
    }
  }
  return { created };
}

/**
 * The control API's `POST /v1/codex-bots/approval-check { callId, kind, folder, prepare? }`. `folder` is the
 * asking thread's Bot folder (its project's workspace root): the call must come from a session
 * running there (the rollout's cwd), so a call id from another Bot's session, or any session that
 * is not a Bot's, answers `unknown` (security review: bind the lookup to the asking session).
 */
export function codexApprovalCheck(paths, { callId, kind, folder, prepare = false }, { botFolders = [], now, limits, hidesBwrap = (dir) => workdirHidesBwrap(paths, dir) } = {}) {
  if (typeof callId !== "string" || !CALL_ID.test(callId)) return { verdict: "unknown", reason: "not a call id OpenBots can look up" };
  if (kind !== "file-change" && kind !== "command") return { verdict: "unknown", reason: `Codex Bots never approve a ${String(kind)} request` };
  // One spelling throughout (RC3-02): the asking folder, the Bot folders and the session's cwd, canonical.
  const asking = typeof folder === "string" && path.isAbsolute(folder) ? canonicalPath(folder) : null;
  if (asking === null) return { verdict: "unknown", reason: "the request names no Bot folder" };
  if (!botFolders.map((dir) => canonicalPath(dir)).includes(asking)) return { verdict: "unknown", reason: "the asking chat's folder is not a Bot folder" };
  const found = findRolloutCall(paths.codexBotsDir, callId, { now, limits });
  if (found !== null) {
    const cwd = typeof found.cwd === "string" && path.isAbsolute(found.cwd) ? canonicalPath(found.cwd) : null;
    if (cwd === null) return { verdict: "unknown", reason: "the session's folder is not known", ...(kind === "file-change" ? { paths: [] } : {}) };
    if (cwd !== asking) return { verdict: "unknown", reason: "the call comes from another session, not the asking Bot's", ...(kind === "file-change" ? { paths: [] } : {}) };
  }
  if (found !== null && !hasReadDenies(found.file, { limits })) {
    return { verdict: "unknown", reason: "this chat may be running without the limits on what a Bot can read; restart OpenBots, then ask again", ...(kind === "file-change" ? { paths: [] } : {}) };
  }
  // A working folder that makes Codex pass over the bwrap it runs here: the call would run in another
  // one. Each folder on the way: a script that only looks like a patch runs as a command in `workdir`.
  const moves = found === null ? [] : movesOf(found.payload, patchOf(found.payload));
  if (moves.some((_, index) => hidesBwrap(path.resolve(found.cwd, ...moves.slice(0, index + 1))))) {
    return { verdict: "unknown", reason: `its working folder ${moves.join(", then ")} holds this computer's sandbox tool, which Codex then passes over`, ...(kind === "file-change" ? { paths: [] } : {}) };
  }
  if (kind === "file-change") {
    const verdict = classifyFileChange(found, { botFolders: [asking] });
    // `prepare` (the adapter's gate, on an accept): make the folders the patch needs (RC4-01).
    if (!prepare || verdict.verdict !== "allowed") return verdict;
    // Not for a Delete File or an Update File target: their folders exist, or the patch fails anyway.
    const prepared = preparePatchParents(verdict[CREATED] ?? [], asking);
    if (prepared.problem !== undefined) return { verdict: "unknown", reason: `OpenBots couldn't prepare the change's folders: ${prepared.problem}`, paths: verdict.paths };
    return { ...verdict, prepared: prepared.created };
  }
  return classifyCommandCall(found);
}


/** The most of a command's output a call-result answer carries (its end: where an error is). */
export const RESULT_OUTPUT_CHARS = 2000;

const isOutput = (callId) => (entry) =>
  entry?.type === "response_item" && ["function_call_output", "custom_tool_call_output"].includes(entry.payload?.type) && entry.payload?.call_id === callId;

/** A call output's text: Codex records a string, or content parts with text. */
function outputText(payload) {
  const output = payload?.output;
  if (typeof output === "string") return output;
  if (Array.isArray(output)) return output.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
  if (typeof output?.content === "string") return output.content;
  return null;
}

/**
 * How a shell call ended, from the output Codex returned to the model (0.163 unified exec:
 * "Process exited with code N … Output:\n…"; older shells: "Exit code: N"): `{ exitCode, output }`,
 * the output's last RESULT_OUTPUT_CHARS. Pure.
 */
export function commandResultOf(text) {
  if (typeof text !== "string") return { exitCode: null, output: null };
  const marker = /^Output:\n/m.exec(text);
  // The exit line is Codex's header, before "Output:": never a line the command printed itself
  // (one still running has no exit line, and may print "Exit code: 0"; review R1).
  const header = marker === null ? text : text.slice(0, marker.index);
  const code = /^(?:Process exited with code|Exit code:)\s*(-?\d+)\s*$/m.exec(header);
  const body = marker === null ? null : text.slice(marker.index + marker[0].length).trimEnd();
  return { exitCode: code === null ? null : Number(code[1]), output: body === null || body === "" ? null : body.length > RESULT_OUTPUT_CHARS ? `…${body.slice(-RESULT_OUTPUT_CHARS)}` : body };
}

/**
 * The control API's `POST /v1/codex-bots/call-result { callId, folder }`: what a Bot's call did, read
 * from its session's rollout, for the chat's rows where T3's item says too little. T3 keeps only a
 * file change's first file (CodexAdapterV2 `fileName: firstChange.path`, CP-03/CP-06), and Codex
 * sends no item/completed for an approved command its read-only sandbox refused, so T3 never learns
 * its exit code (verify c3, RC3-03). Bound to the asking Bot folder like approval-check.
 * `{ found: false, reason }`, `{ found: true, kind: "file-change", paths }` (canonical, every file the
 * patch names) or `{ found: true, kind: "command", exitCode, output }` (null until the output exists).
 */
export function codexCallResult(paths, { callId, folder }, { botFolders = [], now, limits, budget = { left: (limits ?? ROLLOUT_LIMITS).maxScanBytes } } = {}) {
  if (typeof callId !== "string" || !CALL_ID.test(callId)) return { found: false, reason: "not a call id OpenBots can look up" };
  const asking = typeof folder === "string" && path.isAbsolute(folder) ? canonicalPath(folder) : null;
  if (asking === null) return { found: false, reason: "the request names no Bot folder" };
  if (!botFolders.map((dir) => canonicalPath(dir)).includes(asking)) return { found: false, reason: "the asking chat's folder is not a Bot folder" };
  const found = findRolloutCall(paths.codexBotsDir, callId, { now, limits, budget });
  if (found === null) return { found: false, reason: "no such call in the session's recent log" };
  const cwd = typeof found.cwd === "string" && path.isAbsolute(found.cwd) ? canonicalPath(found.cwd) : null;
  if (cwd !== asking) return { found: false, reason: "the call comes from another session, not the asking Bot's" };
  if (patchOf(found.payload) !== null) {
    // In the asking folder's spelling (the chat shows paths relative to it), the classifier's canonical one otherwise.
    const files = classifyFileChange(found, { botFolders: [asking] }).paths.map((file) => (isInside(file, asking) ? path.join(folder, path.relative(asking, file)) : file));
    return { found: true, kind: "file-change", paths: files };
  }
  // What is left of the lookup's budget, never a second one (review R2).
  const output = budget.left > 0 ? findLineFromEnd(found.file, `"call_id":"${callId}"`, isOutput(callId), { limits: limits ?? ROLLOUT_LIMITS, budget: budget.left }) : { entry: null, read: 0 };
  budget.left -= output.read;
  return { found: true, kind: "command", ...commandResultOf(output.entry === null ? null : outputText(output.entry.payload)) };
}

/** The most call ids one call-result request may name. */
export const MAX_CALL_RESULTS = 20;

/**
 * `POST /v1/codex-bots/call-result { callIds, folder }`: several calls in one request, sharing one
 * scan budget (ROLLOUT_LIMITS.maxScanBytes for them all: the API is synchronous, so a chat's old
 * patches must not hold it for one scan each; review R2). `{ results: { [callId]: codexCallResult } }`;
 * at most MAX_CALL_RESULTS ids, each once.
 */
export function codexCallResults(paths, { callIds, folder }, { botFolders = [], now, limits } = {}) {
  if (!Array.isArray(callIds) || callIds.length === 0 || callIds.length > MAX_CALL_RESULTS) return { results: {}, reason: `name 1 to ${MAX_CALL_RESULTS} call ids` };
  const budget = { left: (limits ?? ROLLOUT_LIMITS).maxScanBytes };
  const results = {};
  for (const callId of new Set(callIds)) {
    if (typeof callId !== "string") continue;
    results[callId] = codexCallResult(paths, { callId, folder }, { botFolders, now, limits, budget });
  }
  return { results };
}
