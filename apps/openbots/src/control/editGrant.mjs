// Whether a Claude Bot's file edit may be allowed by its session grant (real-Claude QA RC3-08,
// FOUNDATION §11k). "Allow this session" on a Claude file-change card is Claude's
// `setMode acceptEdits` (its only suggestion for an edit), and T3 puts the live process back in the
// thread's mode before the next prompt (ClaudeAdapterV2.ts: "Put the live process back in the
// thread's mode"), so the grant lasted one turn. The adapter keeps it for the thread's Claude
// session instead and answers that session's later file-change cards itself with Allow once, but
// only for files this check passes: absolute paths resolved (`canonicalPath`: links on the way followed) inside the Bot folder
// the thread runs in, and never a persona or protected path, at any depth. The browser cannot
// resolve a path, so the adapter asks the launcher (POST /v1/bots/edit-check).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { BOT_ROOT_ONLY, PERSONA_FILES, PROTECTED_DIRS } from "./botsPolicy.mjs";

/**
 * Names a session grant never allows an edit of, as any segment of the path inside the Bot folder:
 * every persona and harness file (botsSettings PERSONA_FILES: bot.json, AGENTS.md, SOUL.md,
 * IDENTITY.md, CLAUDE.md, CLAUDE.local.md, .mcp.json, …), the protected dirs (.claude, .openbots,
 * …) and git's files (BOT_ROOT_ONLY), plus any other `.git*` name.
 */
export const EDIT_GRANT_PROTECTED = Object.freeze([...new Set([...PERSONA_FILES, ...PROTECTED_DIRS, ...BOT_ROOT_ONLY])]);
const MAX_PATHS = 64;
/** The longest path a file can be opened by (PATH_MAX). A longer one is looked at folder by folder for seconds. */
const MAX_PATH = 4096;

const inside = (child, parent) => child.startsWith(`${parent}${path.sep}`);

/** True when some component of `file` is a symlink whose target does not resolve (dangling, a loop). */
function danglingLinkOnTheWay(file) {
  let current = path.parse(file).root;
  for (const segment of file.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      return false; // nothing here yet (a new file or dir): the rest cannot be a link
    }
    if (stat.isSymbolicLink()) {
      try {
        fs.realpathSync(current);
      } catch {
        return true;
      }
    }
  }
  return false;
}
// Folded: on a case-insensitive filesystem `Bot.json` or `.CLAUDE/` is the protected file itself.
const PROTECTED_FOLDED = new Set(EDIT_GRANT_PROTECTED.map((name) => name.toLowerCase()));
export const protectedSegment = (segment) => PROTECTED_FOLDED.has(segment.toLowerCase()) || segment.toLowerCase().startsWith(".git");

/**
 * Where `file` (relative: from `folder`) is really written when a link on its way, or the file
 * itself being one, leads elsewhere than the path reads; null when it reads as it is. The Bot folder's own
 * place may be behind a link, and so may the person's home: no surprise, left out. A link that leads
 * nowhere yet is followed as far as it goes.
 */
export function linkedPlace(file, folder, { home = os.homedir() } = {}) {
  if (typeof file !== "string" || file === "" || file.length > MAX_PATH || file.includes("\0") || file.startsWith("~")) return null;
  const root = path.resolve(folder);
  const written = path.resolve(root, file);
  const known = [root, path.resolve(home)].find((dir) => inside(written, dir));
  const reads = known === undefined ? written : path.join(canonicalPath(known), path.relative(known, written));
  let real = reads;
  for (let hops = 0; hops < 40; hops += 1) {
    real = canonicalPath(real);
    let target;
    try {
      target = fs.readlinkSync(real);
    } catch {
      break; // no link (or nothing there yet): this is the place
    }
    real = path.resolve(path.dirname(real), target);
  }
  return real === reads ? null : real;
}

/**
 * `{ allowed, reason, paths }`: `allowed` when every file of the edit is an absolute path that
 * resolves inside `folder`, which must be one of `botFolders` (resolved), and none is a protected
 * path (`EDIT_GRANT_PROTECTED`, any letter case, as typed or resolved). `paths`: the resolved
 * files. Fails closed: no files, too many, a relative name (T3's label for a call without a path,
 * like "NotebookEdit result", or `~/x`, which is not the file Claude would write), a folder the
 * launcher does not know.
 */
export function editGrantCheck({ folder, files }, { botFolders = [] } = {}) {
  const refuse = (reason) => ({ allowed: false, reason, paths: [] });
  if (typeof folder !== "string" || !path.isAbsolute(folder)) return refuse("the chat's Bot folder is not known");
  const realFolder = canonicalPath(folder);
  if (!botFolders.includes(realFolder)) return refuse("not a Bot folder");
  if (!Array.isArray(files) || files.length === 0) return refuse("the edit names no file");
  if (files.length > MAX_PATHS) return refuse("the edit names too many files");
  const resolved = [];
  for (const file of files) {
    if (typeof file !== "string" || file === "" || file.includes("\0")) return refuse("a file name is not a path");
    if (file.length > MAX_PATH) return refuse("a file name is longer than any path");
    // Only an absolute path names the file Claude writes; a relative name might be anything else.
    if (!path.isAbsolute(file)) return refuse(`${file} is not an absolute path`);
    const absolute = path.resolve(file);
    // A link on the way that leads nowhere (or a loop) cannot be resolved, so it is not allowed.
    if (danglingLinkOnTheWay(absolute)) return refuse(`${file} goes through a link that leads nowhere`);
    const real = canonicalPath(absolute);
    if (!inside(real, realFolder)) return refuse(`${file} is outside the Bot folder`);
    // As typed and as resolved: a link inside the folder could give a protected file another name.
    const typedRelative = inside(absolute, path.resolve(folder)) ? path.relative(path.resolve(folder), absolute) : path.relative(realFolder, real);
    const segments = [...typedRelative.split(path.sep), ...path.relative(realFolder, real).split(path.sep)];
    const hit = segments.find(protectedSegment);
    if (hit !== undefined) return refuse(`${file} is a protected path (${hit})`);
    resolved.push(real);
  }
  return { allowed: true, reason: null, paths: resolved };
}
