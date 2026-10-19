// What a Bot's conversation leaves outside its folder, and removing it when the Bot is deleted
// (QA real-claude-1 RC-09):
//
//   <claude-bots>/projects/<key>/            Claude's transcripts of every session run in the Bot
//                                            folder (`<session>.jsonl`, `<session>/subagents/…`,
//                                            `<session>/tool-results/…`) and its auto-memory dir
//   <claude-bots>/tasks/<session>/           per session (found as `<session>.jsonl` above): its
//   <claude-bots>/debug/<session>.txt          task lists, debug log, file edit history (copies
//   <claude-bots>/file-history/<session>/      of the files it changed), hook environment, todos
//   <claude-bots>/session-env/<session>/
//   <claude-bots>/todos/<session>[-agent-<id>].json
//   <bots' temp>/claude-<uid>/<key>/         its sessions' temp files (task outputs) and its shell's
//                                            home and temp (FOUNDATION §11j); before that fix they
//                                            went to the user's /tmp/claude-<uid>/<key>/, which is
//                                            outside the state root and stays (read-denied to Bots)
//   <t3 home>/userdata/logs/provider/events.<thread>.log[.N]
//                                            T3's provider event log per thread (every prompt and
//                                            tool call); T3's thread delete leaves it (14 days)
//   <codex-bots>/sessions/YYYY/MM/DD/rollout-*.jsonl, <codex-bots>/archived_sessions/rollout-*.jsonl
//                                            Codex's log of each Codex Bot session (the whole
//                                            conversation: prompts, AGENTS.md, commands and their
//                                            output), one file per Codex thread (FI-05)
//
// `<key>` is the folder path exactly as Claude Code 2.1.296 names a project dir (claudeProjectKey),
// for every spelling of the folder (as configured and resolved: Claude records the resolved cwd,
// T3 passes the configured one). The session list and the per-session paths are the ones
// `claude purge <path>` deletes (its --dry-run lists tasks/, debug/, file-history/ and the project
// dir), plus session-env/ and todos/, which are named by the same session ids. Claude's own purge
// also edits ~/.claude.json and history.jsonl; Bot sessions (Claude under T3's SDK) write neither,
// and both are shared files Claude rewrites while it runs, so they are left alone.
//
// Only paths provably the Bot's: exact names computed from its folder path and from the thread
// ids in its stored BotState (home and earlier home threads, never a name from a request), never a
// prefix match. The key is not one folder's alone: `<projects>/foo/notes` and `<projects>/foo-notes`
// both become `…-projects-foo-notes`. So a session counts as the Bot's only when the working folder
// Claude recorded at its start (the first `cwd` in its transcript) is exactly one spelling of the
// Bot folder; any other session in the dir (or one that records none) stays, and with it the
// dir's memory/ (Claude's auto-memory is per key, so it is shared too), all reported in `kept`.
// One exception, for a delete's sweeps: a session id known to be the Bot's (the server's record of
// a deleted chat, or one an earlier sweep proved) names its file in the Bot's own project dir even
// when the file records no folder, which is what a session closing after the delete writes again
// (its last prompt and cost: QA-2 B2). A file recording another folder still stays.
// Codex's session logs are shared by every Codex Bot (one CODEX_HOME), so each counts as the Bot's
// only when the working folder its session recorded (session_meta's `cwd`, the file's first line;
// else the first turn_context's) is exactly one spelling of the Bot folder, read the same way as a
// Claude transcript's. Codex keeps a second copy of a thread in its own databases
// (<codex-bots>/state_*.sqlite, thread_history_*.sqlite): shared files Codex writes while it runs,
// with no delete API (only `thread/archive`), so they are left alone, like T3's own database, and
// the delete dialog says so.
// Every directory on the way is lstat'ed and must be a plain directory, an entry that is a symlink
// is refused (reported, not followed or unlinked), each item's real path (a file's: its parent's)
// is recorded when planned and compared again right before it goes (`rm -r` never follows links
// inside), and nothing outside the launcher's state root is touched: T3's provider logs are left
// when its home lies elsewhere.
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";

/** Claude Code's longest project dir name before it appends a hash (2.1.296 `Tpe`). */
const MAX_PROJECT_KEY = 200;
/** A Claude session id (the transcript's file name). */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** T3's provider event log names `events.log` plus the thread segment (EventNdjsonLogger providerLogPath). */
const PROVIDER_LOG_PREFIX = "events.";
/** T3's attachment-segment cap for a thread id (attachmentStore ATTACHMENT_ID_THREAD_SEGMENT_MAX_CHARS). */
const THREAD_SEGMENT_MAX = 80;
/** A walk for sizes stops here (the dialog shows "at least"). */
const MAX_SIZE_ENTRIES = 50_000;
/**
 * How much of a transcript is read, at most, for the working folder Claude recorded at its start.
 * Not the first MiB: T3 sends images inline as base64 (up to 10 MiB each), and Claude writes an
 * entry's `message` before its `cwd`, so a first message with a screenshot can be megabytes long.
 */
const CWD_SCAN_BYTES = 32 * 1024 * 1024;
/** A line longer than this is skipped unparsed (an image); the next entry records the same `cwd`. */
const CWD_LINE_BYTES = 1024 * 1024;
const CWD_CHUNK_BYTES = 256 * 1024;
/** A Codex rollout's first line (session_meta) is tens of KB: a smaller first read for the many files of a shared dir. */
const CODEX_CWD_CHUNK_BYTES = 64 * 1024;
/** A Codex session log's name (codex-rs RolloutRecorder: `rollout-<time>-<thread id>.jsonl`). */
const CODEX_ROLLOUT = /^rollout-[A-Za-z0-9._:-]{1,200}\.jsonl$/;
/** Bounds on the walk of Codex's session dirs (years, months, days) and the files read. */
const CODEX_MAX_DIRS = 4000;
const CODEX_MAX_FILES = 50_000;

/** Claude Code's 32-bit string hash for long project keys (2.1.296: `(h << 5) - h + charCode | 0`). */
function claudeHash(text) {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = ((hash << 5) - hash + text.charCodeAt(index)) | 0;
  return hash;
}

/**
 * The name Claude Code gives the project dir of a working directory under `<config>/projects/`
 * (2.1.296 `OO`): every character but ASCII letters and digits becomes "-"; past 200 characters
 * it is cut there and gets "-" plus the base-36 hash of the full path. (`CLAUDE_CODE_PROJECT_DIR_NAME`
 * would override it for every session alike; the launcher never sets it for Bots.)
 */
export function claudeProjectKey(cwd) {
  const key = String(cwd).replace(/[^a-zA-Z0-9]/g, "-");
  return key.length <= MAX_PROJECT_KEY ? key : `${key.slice(0, MAX_PROJECT_KEY)}-${Math.abs(claudeHash(String(cwd))).toString(36)}`;
}

/**
 * `<bots' temp root>/claude-<uid>`, the Claude temp dir of every Bot session (the instance's
 * TMPDIR/CLAUDE_CODE_TMPDIR, FOUNDATION §11j), resolved first (Claude resolves it: 2.1.296 `Tf`),
 * then as typed; [] without a temp root or a uid.
 */
export function botClaudeTempDirs(paths) {
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  if (typeof paths.botTmpDir !== "string" || paths.botTmpDir === "" || uid === null) return [];
  const dir = path.join(paths.botTmpDir, `claude-${uid}`);
  return [...new Set([canonicalPath(dir), path.resolve(dir)])];
}

/** A thread id T3's server allocates (ThreadLaunchService: a launch without a client id, e.g. a routine's fresh chat). */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Group 1: the project the server made it in. */
const T3_ALLOCATED_THREAD = new RegExp(`^thread:project:(${UUID}):${UUID}$`);
/**
 * How a server-made id's log is named: T3 dashes it and cuts the name at 80 characters, keeping
 * only 28 of the thread part. An id spelled like that (a client may pick one) would name another
 * thread's log.
 */
const T3_ALLOCATED_LOG_NAME = new RegExp(`^thread-project-${UUID}-[0-9a-f-]*$`);

/** T3's file segment for a thread id (attachmentStore toSafeThreadAttachmentSegment), or null. */
export function t3ThreadSegment(threadId) {
  const segment = String(threadId)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, THREAD_SEGMENT_MAX)
    .replace(/[-_]+$/g, "");
  if (segment.length === 0) return null;
  return segment === "pending" ? "_pending" : segment;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function lstatOrNull(target) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

const isInside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);

class Refused extends Error {}

/**
 * `base/segments…` when every one of them is a plain directory (never a symlink) and the whole
 * resolves to exactly that path; null when one is missing. Refused otherwise.
 */
function plainDir(base, segments) {
  let current = base;
  for (const segment of ["", ...segments]) {
    current = segment === "" ? current : path.join(current, segment);
    const stat = lstatOrNull(current);
    if (stat === null) return null;
    if (stat.isSymbolicLink()) throw new Refused(`${current} is a symlink`);
    if (!stat.isDirectory()) throw new Refused(`${current} is not a directory`);
  }
  if (fs.realpathSync(current) !== path.join(fs.realpathSync(base), ...segments)) throw new Refused(`${current} resolves elsewhere`);
  return current;
}

/** Bytes and entries under a path, without following links (bounded). */
function sizeOf(target) {
  let bytes = 0;
  let entries = 0;
  const stack = [target];
  while (stack.length > 0 && entries < MAX_SIZE_ENTRIES) {
    const current = stack.pop();
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      continue;
    }
    entries += 1;
    if (stat.isFile()) bytes += stat.size;
    else if (stat.isDirectory()) {
      try {
        for (const name of fs.readdirSync(current)) stack.push(path.join(current, name));
      } catch {
        // unreadable: counted as what was seen
      }
    }
  }
  return bytes;
}

/** Claude: an entry's top-level `cwd`. */
const claudeCwd = (entry) => (typeof entry.cwd === "string" ? entry.cwd : null);

/** Codex: the `cwd` its rollout records for the session (session_meta, and each turn_context). */
export const codexRolloutCwd = (entry) =>
  (entry.type === "session_meta" || entry.type === "turn_context") && entry.payload !== null && typeof entry.payload === "object" && typeof entry.payload.cwd === "string" ? entry.payload.cwd : null;

/** The `cwd` one transcript line (its bytes) records, by `cwdOf`, or null. */
function cwdOfLine(bytes, cwdOf) {
  if (bytes.indexOf('"cwd"') === -1) return null;
  let entry;
  try {
    entry = JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
  return entry !== null && typeof entry === "object" && !Array.isArray(entry) ? cwdOf(entry) : null;
}

/**
 * The working folder Claude recorded for a session: the top-level `cwd` of the first transcript
 * entry that has one (2.1.296 writes queue entries first, then the first user message with its
 * `cwd`, then attachments and replies with the same one). Read in chunks, up to `scanBytes`; a
 * line longer than `lineBytes` (a message with an image inline) is skipped without being kept or
 * parsed, and the next entry's `cwd` counts. Null when none is found. Never through a symlink.
 * `cwdOf` reads another format's entries (Codex: `codexRolloutCwd`).
 */
export function recordedCwd(file, { scanBytes = CWD_SCAN_BYTES, lineBytes = CWD_LINE_BYTES, chunkBytes = CWD_CHUNK_BYTES, cwdOf = claudeCwd } = {}) {
  let fd;
  try {
    // O_NONBLOCK: a FIFO planted at the name opens at once and is refused below.
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === "ELOOP") throw new Refused(`${file} is a symlink`);
    throw error;
  }
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Refused(`${file} is not a file`);
    const chunk = Buffer.alloc(chunkBytes);
    // The line being read: its pieces so far, or `overlong` once it passed lineBytes (dropped).
    let parts = [];
    let length = 0;
    let overlong = false;
    let offset = 0;
    while (offset < scanBytes) {
      const read = fs.readSync(fd, chunk, 0, Math.min(chunkBytes, scanBytes - offset), offset);
      if (read === 0) {
        // The end of the file: its last line may have no newline.
        return overlong || length === 0 ? null : cwdOfLine(Buffer.concat(parts, length), cwdOf);
      }
      offset += read;
      const view = chunk.subarray(0, read);
      let start = 0;
      while (start <= read) {
        const newline = view.indexOf(0x0a, start);
        const end = newline === -1 ? read : newline;
        if (!overlong) {
          if (length + (end - start) > lineBytes) {
            overlong = true;
            parts = [];
            length = 0;
          } else if (end > start) {
            parts.push(Buffer.from(view.subarray(start, end)));
            length += end - start;
          }
        }
        if (newline === -1) break;
        if (!overlong) {
          const cwd = cwdOfLine(Buffer.concat(parts, length), cwdOf);
          if (cwd !== null) return cwd;
        }
        parts = [];
        length = 0;
        overlong = false;
        start = newline + 1;
      }
    }
    // The scan cap: the line it stopped in may be cut, so it doesn't count.
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/** A tree with nothing in it but empty directories (bounded): removing it loses nothing. */
function holdsNothing(dir) {
  const stack = [dir];
  let seen = 0;
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      seen += 1;
      if (seen > 1000 || !entry.isDirectory()) return false;
      stack.push(path.join(current, entry.name));
    }
  }
  return true;
}

/** Every spelling of `<projects>/<botId>`: as configured and resolved (each NFC-normalized too). */
export function botFolderSpellings(paths, botId) {
  const root = path.resolve(paths.projectsDir);
  const roots = [root];
  try {
    roots.push(fs.realpathSync(root));
  } catch {
    roots.push(canonicalPath(root));
  }
  const spellings = new Set();
  for (const base of roots) {
    const folder = path.join(base, botId);
    spellings.add(folder);
    spellings.add(folder.normalize("NFC"));
  }
  return [...spellings];
}

/** Every spelling of a folder: as given and resolved (each NFC-normalized too). */
export function folderSpellings(folder) {
  const typed = path.resolve(folder);
  const spellings = new Set([typed, typed.normalize("NFC")]);
  let real;
  try {
    real = fs.realpathSync(typed);
  } catch {
    real = canonicalPath(typed);
  }
  spellings.add(real);
  spellings.add(real.normalize("NFC"));
  return [...spellings];
}

/** The Bot's T3 thread ids its stored state names (home and earlier home threads), canonical ones only. */
export function storedThreadIds(state) {
  if (state === null || typeof state !== "object") return [];
  // Not `chatThreadIds`: a delete takes side chats from T3's own list of the project (bots.mjs capture).
  const ids = [state.homeThreadId, ...(Array.isArray(state.previousThreadIds) ? state.previousThreadIds : [])];
  return [...new Set(ids.filter((id) => typeof id === "string" && id.length > 0))];
}

/**
 * What the Bot's conversations left behind: `{ items, kept }`. `items` are `{ kind, path, dir }`
 * (`claude-project`, `claude-session`, `provider-log`, `codex-rollout`) with exact paths; `kept`
 * says what is left and why (a symlink on the way, T3's home outside the state root, a thread id
 * T3 would store under a shared name). `sessions` counts the Claude sessions found. `claude:
 * false` / `codex: false` leave Claude's or Codex's side out (only T3's logs of the threads): a
 * folder lives at that path again. `onlySessions` (one side chat's delete: planChatTranscripts):
 * only those native session ids, each still only when it ran in the Bot folder; the project dir,
 * its memory/ and the Bot's temp dir stay (the Bot's other chats use them).
 *
 * `knownSessions` (a Set, or null): session ids known to be the Bot's, from the server's record of
 * a deleted chat or proven by an earlier sweep of the same delete (their recorded folder). A
 * transcript in the Bot's own project dir named exactly by one of them is the Bot's even when it
 * records no working folder: a session closing after the delete writes its deleted transcript
 * again with only its last prompt and cost, no `cwd` (QA-2 B2). One that records another folder,
 * a symlink or anything but a plain file still stays. Every session this plan finds the Bot's is
 * added to the Set, so the delete's later sweeps know it.
 */
export function planBotTranscripts(paths, botId, { threadIds = [], projectId = null, claude = true, codex = true, onlySessions = null, knownSessions = null, seatSpellings = null } = {}) {
  // A room seat's folder (roomSeats.mjs) instead of `<projects>/<botId>`: the same sweep.
  const folderNames = () => seatSpellings ?? botFolderSpellings(paths, botId);
  const items = [];
  const kept = [];
  const sessions = new Set();
  const refuse = (what, error) => {
    if (!(error instanceof Refused)) throw error;
    kept.push(`${what}: ${error.message}`);
  };

  // Claude's project dirs for the folder, and the sessions they hold.
  let projects = null;
  try {
    projects = claude ? plainDir(paths.claudeBotsDir, ["projects"]) : null;
  } catch (error) {
    refuse("Claude's transcripts", error);
  }
  if (projects !== null) {
    const spellings = folderNames();
    const ours = new Set(spellings);
    for (const key of new Set(spellings.map(claudeProjectKey))) {
      const dir = path.join(projects, key);
      const stat = lstatOrNull(dir);
      if (stat === null) continue;
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        kept.push(`Claude's transcripts: ${dir} is ${stat.isSymbolicLink() ? "a symlink" : "not a directory"}`);
        continue;
      }
      // Whose each session is: the folder it started in, as Claude recorded it.
      const own = [];
      const others = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.name.endsWith(".jsonl") || !SESSION_ID.test(entry.name.slice(0, -6))) continue;
        const id = entry.name.slice(0, -6);
        // One chat's delete reads only its own sessions' heads.
        if (onlySessions !== null && !onlySessions.has(id)) continue;
        let cwd = null;
        let why = null;
        try {
          cwd = recordedCwd(path.join(dir, entry.name));
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
          why = error.message;
        }
        if (cwd !== null && ours.has(cwd)) own.push(id);
        // Named by a session known to be the Bot's, and no folder recorded: what its close wrote again.
        else if (cwd === null && why === null && knownSessions !== null && knownSessions.has(id)) own.push(id);
        else others.push({ id, foreign: cwd !== null, why: why ?? (cwd === null ? "it records no working folder" : `it ran in ${cwd}`) });
      }
      for (const id of own) {
        sessions.add(id);
        knownSessions?.add(id);
      }
      if (onlySessions === null && others.length === 0 && (own.length > 0 || holdsNothing(dir))) {
        // Only this Bot's sessions use the key: the dir goes whole, memory/ included.
        items.push({ kind: "claude-project", path: dir, dir: true, real: fs.realpathSync(dir) });
        continue;
      }
      // Shared with another folder (or nothing in it says whose it is): only the Bot's own sessions go.
      for (const id of own) {
        collect(items, kept, "claude-session", path.join(dir, `${id}.jsonl`), false);
        collect(items, kept, "claude-session", path.join(dir, id), true);
      }
      if (onlySessions !== null) {
        for (const other of others) kept.push(`Claude's session ${other.id}: ${other.why}, so it stays`);
        continue;
      }
      const shown = others.find((other) => other.foreign) ?? others[0];
      kept.push(
        others.length > 0
          ? `Claude's project dir ${dir} ${others.some((other) => other.foreign) ? "is shared with another folder (Claude names both alike)" : "has sessions that don't show whose they are"}: ${others.length === 1 ? "a session" : `${others.length} sessions`} there ${others.length === 1 ? "is" : "are"} not this Bot's (${shown.id}: ${shown.why}${others.length > 1 ? "; …" : ""}), so ${others.length === 1 ? "it stays" : "they stay"}, and so does its memory/`
          : `Claude's project dir ${dir} holds no session that shows whose it is, so it stays (memory/ included)`,
      );
    }
  }

  // The Bot's Claude temp dir (its sessions' task outputs, its shell's home and temp): the Bots'
  // temp root is the launcher's alone and only the Bot's sessions run in its folder, so the key
  // dir goes whole. A link or a file planted at the name (by another Bot's shell) goes too,
  // unlinked, never followed.
  let temp = null;
  try {
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    temp = claude && onlySessions === null && paths.botTmpDir && uid !== null ? plainDir(path.resolve(paths.botTmpDir), [`claude-${uid}`]) : null;
  } catch (error) {
    refuse("the Bot's temp files", error);
  }
  if (temp !== null) {
    const tempReal = fs.realpathSync(temp);
    for (const key of new Set(folderNames().map(claudeProjectKey))) {
      const target = path.join(temp, key);
      const stat = lstatOrNull(target);
      if (stat === null) continue;
      if (stat.isSymbolicLink()) items.push({ kind: "bot-temp", path: target, link: true, real: tempReal });
      else if (stat.isDirectory()) items.push({ kind: "bot-temp", path: target, dir: true, real: fs.realpathSync(target) });
      else items.push({ kind: "bot-temp", path: target, dir: false, real: tempReal });
    }
  }

  // Per session: the same names `claude purge` removes, plus session-env/ and todos/.
  const perSession = [
    ["tasks", (id) => [{ name: id, dir: true }]],
    ["debug", (id) => [{ name: `${id}.txt`, dir: false }]],
    ["file-history", (id) => [{ name: id, dir: true }]],
    ["session-env", (id) => [{ name: id, dir: true }]],
  ];
  const sorted = [...sessions].sort();
  for (const [top, names] of perSession) {
    let dir = null;
    try {
      dir = sorted.length === 0 ? null : plainDir(paths.claudeBotsDir, [top]);
    } catch (error) {
      refuse(`Claude's ${top}`, error);
    }
    if (dir === null) continue;
    for (const id of sorted) {
      for (const { name, dir: isDir } of names(id)) collect(items, kept, "claude-session", path.join(dir, name), isDir);
    }
  }
  let todos = null;
  try {
    todos = sorted.length === 0 ? null : plainDir(paths.claudeBotsDir, ["todos"]);
  } catch (error) {
    refuse("Claude's todos", error);
  }
  if (todos !== null) {
    const wanted = new RegExp(`^(${sorted.map(escapeRegExp).join("|")})(?:-agent-[A-Za-z0-9-]{1,64})?\\.json$`);
    for (const name of fs.readdirSync(todos).sort()) {
      if (wanted.test(name)) collect(items, kept, "claude-session", path.join(todos, name), false);
    }
  }

  // Codex's session logs whose session ran in the Bot folder (FI-05).
  if (codex && paths.codexBotsDir) planCodexRollouts(paths, botId, items, kept, refuse, onlySessions, folderNames());

  // T3's provider event logs of the Bot's threads, only under the launcher's state root.
  const threads = [...new Set(threadIds)].filter((id) => typeof id === "string");
  if (threads.length > 0) {
    const logs = providerLogsDir(paths, kept);
    if (logs !== null) {
      const names = fs.readdirSync(logs).sort();
      for (const threadId of threads) {
        const segment = t3ThreadSegment(threadId);
        const allocated = T3_ALLOCATED_THREAD.exec(threadId);
        if (allocated !== null) {
          // The ids T3 allocates itself (a routine's fresh-chat run: thread:project:<uuid>:<uuid>) are
          // spelled with dashes in the name, and name their project: only this Bot's.
          if (projectId === null || allocated[1] !== projectId) {
            kept.push(`The server's log of chat ${threadId}: it was made in another project`);
            continue;
          }
        } else if (segment === null || segment !== threadId || T3_ALLOCATED_LOG_NAME.test(threadId)) {
          // A thread id T3 stores under another spelling could share that file with another thread,
          // and one spelled like a server-made id's (cut) log name is that thread's file.
          kept.push(`The server's log of chat ${threadId}: its file name is not that chat's alone`);
          continue;
        }
        const wanted = new RegExp(`^${escapeRegExp(`${PROVIDER_LOG_PREFIX}${segment}.log`)}(?:\\.\\d{1,4})?$`);
        for (const name of names) if (wanted.test(name)) collect(items, kept, "provider-log", path.join(logs, name), false);
      }
    }
  }
  return { items, kept, sessions: sessions.size };
}

/**
 * Codex's session logs (`<codex-bots>/sessions/**` and `archived_sessions/`) whose session recorded
 * one spelling of the Bot folder as its working folder. Every dir on the way is a plain directory
 * (a symlink is reported in `kept`, never followed); each file is read for its `cwd` without
 * following a link (recordedCwd, O_NOFOLLOW). Bounded walk; other Bots' logs are never touched.
 */
function planCodexRollouts(paths, botId, items, kept, refuse, onlySessions = null, spellings = botFolderSpellings(paths, botId)) {
  const ours = new Set(spellings);
  let dirs = 0;
  let files = 0;
  for (const top of ["sessions", "archived_sessions"]) {
    let root = null;
    try {
      root = plainDir(paths.codexBotsDir, [top]);
    } catch (error) {
      refuse("Codex's session logs", error);
    }
    if (root === null) continue;
    const stack = [root];
    while (stack.length > 0) {
      const dir = stack.pop();
      dirs += 1;
      if (dirs > CODEX_MAX_DIRS || files > CODEX_MAX_FILES) {
        kept.push(`Codex's session logs: more than ${CODEX_MAX_DIRS} folders or ${CODEX_MAX_FILES} files under ${paths.codexBotsDir}, so the rest wasn't checked`);
        return;
      }
      for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const target = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) {
          kept.push(`Codex's session logs: ${target} is a symlink`);
          continue;
        }
        if (entry.isDirectory()) {
          if (top === "sessions") stack.push(target);
          continue;
        }
        if (!entry.isFile() || !CODEX_ROLLOUT.test(entry.name)) continue;
        // One chat's delete: only the rollouts named for its native thread ids (`rollout-<time>-<thread id>.jsonl`).
        if (onlySessions !== null && ![...onlySessions].some((id) => entry.name.endsWith(`-${id}.jsonl`))) continue;
        files += 1;
        let cwd = null;
        try {
          cwd = recordedCwd(target, { chunkBytes: CODEX_CWD_CHUNK_BYTES, cwdOf: codexRolloutCwd });
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
          continue;
        }
        if (cwd !== null && ours.has(cwd)) collect(items, kept, "codex-rollout", target, false);
      }
    }
  }
}

/**
 * An exact path into the plan when it is what it should be (missing: nothing; a symlink: kept),
 * with the real path it has now (`real`: a directory's own, a file's parent's), which removal
 * checks again. Its parent was checked by the caller (plainDir, or a project dir lstat'ed above).
 */
function collect(items, kept, kind, target, dir) {
  const stat = lstatOrNull(target);
  if (stat === null) return;
  if (stat.isSymbolicLink()) {
    kept.push(`${target} is a symlink`);
    return;
  }
  if (dir ? !stat.isDirectory() : !stat.isFile()) {
    kept.push(`${target} is not a ${dir ? "directory" : "file"}`);
    return;
  }
  items.push({ kind, path: target, dir, real: fs.realpathSync(dir ? target : path.dirname(target)) });
}

/** `<t3 home>/userdata/logs/provider` when T3's home is inside the state root (null otherwise, with why). */
function providerLogsDir(paths, kept) {
  if (!paths.t3Home) return null;
  const root = path.resolve(paths.root);
  const home = path.resolve(paths.t3Home);
  if (!isInside(canonicalPath(home), canonicalPath(root)) || !isInside(home, root) || home === root) {
    kept.push(`The server's logs of its chats: the server's home (${home}) is outside the launcher's state root (${root})`);
    return null;
  }
  try {
    // From the resolved root down: the state root may itself be a link; nothing below it may.
    return plainDir(fs.realpathSync(root), [...path.relative(root, home).split(path.sep), "userdata", "logs", "provider"]);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    kept.push(`The server's logs of its chats: ${error.message}`);
    return null;
  }
}

/**
 * What one side chat left (docs/hld/side-chats.md): its native sessions' Claude transcripts and
 * per-session files, Codex rollouts and T3's log of the thread. `sessionIds` come from T3's own
 * record of the thread (the launcher reads it, never a request), and each session still goes only
 * when it ran in the Bot folder, or, in the Bot's own project dir, when it records no folder at all
 * (`knownSessions`: what the session's close writes after the delete, QA-2 B2).
 */
export function planChatTranscripts(paths, botId, { threadId, sessionIds, projectId = null }) {
  const ids = new Set((sessionIds ?? []).filter((id) => typeof id === "string" && /^[A-Za-z0-9-]{8,80}$/.test(id)));
  return planBotTranscripts(paths, botId, { threadIds: [threadId], projectId, onlySessions: ids, knownSessions: new Set(ids) });
}

/** Removes what `planChatTranscripts` finds (as removeBotTranscripts). */
export function removeChatTranscripts(paths, botId, options) {
  let plan;
  try {
    plan = planChatTranscripts(paths, botId, options);
  } catch (error) {
    return { sessions: 0, removed: 0, providerLogs: 0, codexSessions: 0, bytes: 0, kept: [`its transcripts could not be listed (${error?.code ?? error?.message ?? error})`] };
  }
  return removePlanned(plan);
}

/** The plan as the folder info shows it: counts and bytes (never paths), and what would stay. */
export function summarizeTranscripts(plan) {
  const of = (kind) => plan.items.filter((item) => item.kind === kind);
  const bytes = plan.items.reduce((total, item) => total + sizeOf(item.path), 0);
  return { sessions: plan.sessions, files: of("claude-project").length + of("claude-session").length, providerLogs: of("provider-log").length, codexSessions: of("codex-rollout").length, bytes, kept: plan.kept };
}

/**
 * Removes what `planBotTranscripts` finds: `{ sessions, removed, providerLogs, codexSessions, bytes, kept }`.
 * Never throws for one entry: what it could not remove is in `kept`, so the Bot's delete goes on.
 */
export function removeBotTranscripts(paths, botId, options = {}) {
  let plan;
  try {
    plan = planBotTranscripts(paths, botId, options);
  } catch (error) {
    return { sessions: 0, removed: 0, providerLogs: 0, codexSessions: 0, bytes: 0, kept: [`its transcripts could not be listed (${error?.code ?? error?.message ?? error})`] };
  }
  return removePlanned(plan);
}

/**
 * Removes a plan's items. Right before each goes, its real path (a file's: its parent's) must
 * still be the one recorded when it was planned: a directory on the way swapped for a link in
 * between leaves the item (and what the link points at) alone, reported in `kept`.
 */
export function removePlanned(plan) {
  const kept = [...plan.kept];
  let removed = 0;
  let providerLogs = 0;
  let codexSessions = 0;
  let bytes = 0;
  for (const item of plan.items) {
    try {
      const stat = fs.lstatSync(item.path);
      if (item.link) {
        // A planted link in the Bots' temp: the link goes, never what it points at.
        if (!stat.isSymbolicLink()) throw new Refused("it is no longer a symlink");
        if (fs.realpathSync(path.dirname(item.path)) !== item.real) throw new Refused("it resolves elsewhere now");
        fs.unlinkSync(item.path);
        removed += 1;
        continue;
      }
      if (stat.isSymbolicLink()) throw new Refused("it became a symlink");
      if (item.dir ? !stat.isDirectory() : !stat.isFile()) throw new Refused(`it is no longer a ${item.dir ? "directory" : "file"}`);
      if (fs.realpathSync(item.dir ? item.path : path.dirname(item.path)) !== item.real) throw new Refused("it resolves elsewhere now");
      const size = sizeOf(item.path);
      if (item.dir) fs.rmSync(item.path, { recursive: true, force: true });
      else fs.unlinkSync(item.path);
      bytes += size;
      if (item.kind === "provider-log") providerLogs += 1;
      else if (item.kind === "codex-rollout") codexSessions += 1;
      else removed += 1;
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      kept.push(`${item.path}: ${error instanceof Refused ? error.message : (error?.code ?? error?.message ?? String(error))}`);
    }
  }
  return { sessions: plan.sessions, removed, providerLogs, codexSessions, bytes, kept };
}
