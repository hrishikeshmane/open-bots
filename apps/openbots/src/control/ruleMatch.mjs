// Saved approval rules: when "Always allow" is offered (qualify*) and when a request matches a
// rule (match*), docs/hld/saved-rules.md §5 with Fable round 1's changes. Matching is byte for
// byte, never normalized: Claude's own "exact" rules trim, strip wrappers and comments, allow read-
// only pipeline segments and compare paths case-insensitively (measured on 2.1.296, §3), and that
// is exactly what this module does not do (test/rules.test.mjs fuzzes it). Every match re-runs the
// qualifier, so a rule saved under an older, wider qualifier never matches.
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { editGrantCheck, protectedSegment } from "./editGrant.mjs";
import { MAX_COMMAND_BYTES } from "./rules.mjs";

// ---- command: one exact Bash command line --------------------------------------------------------

/**
 * The programs a command rule may run (Fable round 1, change 1): bare names, none of which runs
 * other code. Read-only commands need no rule (they run cardless in the sandbox). Not `ln` (a
 * one-command symlink planter against edit rules) and not `chmod`, in v1. Extend only by evidence.
 */
export const COMMAND_PROGRAMS = Object.freeze(["mkdir", "touch", "cp", "mv", "rm", "rmdir"]);
/** The options each may carry, as short letters (a cluster like `-rf` is each of its letters). */
const COMMAND_OPTIONS = Object.freeze({
  mkdir: "pv",
  touch: "c",
  // Never -s or -l (symlinks, hard links), -t or -S (a target dir or suffix taken from the next word).
  cp: "rRfnpv",
  mv: "fnv",
  rm: "rRfv",
  rmdir: "pv",
});
/** One word: no quote, `\`, `$`, backtick, `;`, `&`, `|`, `<`, `>`, `(`, `)`, `{`, `}`, glob, `!`, `#` or `~`. */
const WORD = /^[A-Za-z0-9_./:=@%+,-]+$/;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const inside = (child, parent) => child.startsWith(`${parent}${path.sep}`);

/**
 * Whether a Bash card may become a command rule: `{ ok: true, command, program }` or
 * `{ ok: false, reason }`. `folder`: the thread's Bot folder (canonical). A simple command only:
 * one line of single-spaced words, the first an allowlisted program, options of its own set,
 * every other word a path inside the folder with no `..`, `.` or protected name.
 */
export function qualifyCommand(toolName, input, { folder }) {
  const no = (reason) => ({ ok: false, reason });
  if (toolName !== "Bash") return no("not a Bash command");
  if (!isRecord(input) || typeof input.command !== "string") return no("no command");
  if (input.dangerouslyDisableSandbox === true) return no("it asks to run outside the sandbox");
  if (input.run_in_background === true) return no("it runs in the background");
  const command = input.command;
  if (Buffer.byteLength(command) > MAX_COMMAND_BYTES) return no(`longer than ${MAX_COMMAND_BYTES} bytes`);
  const words = command.split(" ");
  if (words.some((word) => word === "")) return no("not single-spaced words");
  if (!words.every((word) => WORD.test(word))) return no("it uses shell syntax (quotes, $, pipes, redirections, globs, ~ …)");
  const [program, ...rest] = words;
  if (!COMMAND_PROGRAMS.includes(program)) return no(COMMAND_PROGRAMS.some((name) => program.endsWith(`/${name}`)) ? "the program is named by a path" : "this program is not one a rule may run");
  if (typeof folder !== "string" || !path.isAbsolute(folder)) return no("the Bot folder is not known");
  let paths = 0;
  for (const word of rest) {
    if (word.startsWith("-")) {
      if (word === "-" || word.startsWith("--") || ![...word.slice(1)].every((letter) => COMMAND_OPTIONS[program].includes(letter))) return no(`option ${word} is not one a rule may carry`);
      continue;
    }
    paths += 1;
    // zsh expands a word starting with `=` to the program's path (`=ls` is /usr/bin/ls).
    if (word.startsWith("=")) return no("a word starting with = (zsh expands it to a program's path)");
    // A trailing `/` makes GNU tools follow a symlink: `rm -r link/` empties the link's target.
    if (word.endsWith("/")) return no("a path ending in /");
    const segments = word.split("/");
    if (segments.some((segment) => segment === ".." || segment === ".")) return no("a path climbs (.. or .)");
    if (word.startsWith("/") && !inside(word, folder)) return no("a path outside the Bot folder");
    if (segments.some((segment) => segment !== "" && protectedSegment(segment))) return no("a persona or protected file");
  }
  if (paths === 0) return no("it names no file");
  return { ok: true, command, program };
}

/** The path words of a qualified command (every word after the program that is not an option). */
const pathWords = (command) => command.split(" ").slice(1).filter((word) => !word.startsWith("-"));

/**
 * Why a path word of a command rule cannot run as approved now, or null: every component inside
 * the Bot folder, the last one included, must be absent or not a symlink (lstat, now), so `rm -r`,
 * `cp` or `mv` never follow a link the Bot planted after the card (a destination that is a link
 * included). `folder`: the Bot folder (canonical); a relative word is taken from it (the cwd pin).
 */
export function pathWordProblem(word, folder) {
  const absolute = word.startsWith("/") ? word : path.join(folder, word);
  if (!inside(absolute, folder)) return `${word} is outside the Bot folder`;
  let current = folder;
  for (const segment of path.relative(folder, absolute).split(path.sep)) {
    current = path.join(current, segment);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      return `cannot stat ${word} (${error.code ?? error.message})`;
    }
    if (stat.isSymbolicLink()) return `${word} goes through a symlink`;
  }
  return null;
}

/**
 * Where `name` resolves on `pathValue` (the session's PATH), the way a shell finds it: the first
 * absolute PATH entry holding an executable regular file of that name. `{ path }` (resolved) or
 * `{ reason }`. Refused when the entry or the resolved file is inside a Bot-writable root
 * (`writable`: the Bot folders, the Bots' temp root with every shell home, the launcher's temp
 * dir in the projects dir): a program the Bot could have written.
 */
export function resolveProgram(name, pathValue, { writable = [] } = {}) {
  if (typeof name !== "string" || name.includes("/") || name === "") return { reason: "not a bare program name" };
  const roots = writable.filter((dir) => typeof dir === "string" && path.isAbsolute(dir)).map(canonicalPath);
  const under = (file) => roots.some((root) => file === root || inside(file, root));
  for (const dir of String(pathValue ?? "").split(path.delimiter)) {
    // An empty or relative entry is searched from the cwd, the Bot folder: never resolve past one.
    if (!path.isAbsolute(dir)) return { reason: `the session's PATH has ${dir === "" ? "an empty" : "a relative"} entry (${JSON.stringify(dir)})` };
    const candidate = path.join(dir, name);
    let stat;
    try {
      stat = fs.statSync(candidate);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
    } catch {
      continue;
    }
    const real = canonicalPath(candidate);
    if (under(canonicalPath(dir)) || under(real)) return { reason: `${name} resolves inside a folder the Bot can write (${dir})` };
    return { path: real };
  }
  return { reason: `${name} is not on the session's PATH` };
}

/**
 * Whether a Bash card matches a command rule: `{ ok: true }` or `{ ok: false, reason }`.
 * `ctx`: `{ folder }` the thread's Bot folder (canonical), `pathValue` the session's PATH and
 * `writable` the Bot-writable roots (resolveProgram), `cwdPinned` (every command starts in the
 * project dir: CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR in the bots settings), `sandboxed` (the
 * sandbox is required and available). Byte for byte: no trimming, no collapsing.
 */
export function matchCommand(rule, toolName, input, ctx) {
  const no = (reason) => ({ ok: false, reason });
  if (rule?.kind !== "command") return no("not a command rule");
  if (typeof ctx.folder !== "string" || ctx.folder !== rule.match.folder) return no("another Bot folder");
  if (!isRecord(input) || input.command !== rule.match.command) return no("another command");
  return commandReady(toolName, input, ctx);
}

/**
 * Whether a Bash card's command may run under a rule right now (both for offering "Always allow"
 * and for every match): `{ ok: true, command, program }` or `{ ok: false, reason }`. The host's
 * posture first: the sandbox required and available with no escape (`sandboxed`), every command
 * starting in the Bot folder (`cwdPinned`), the shell startup files pinned (`shellPinned`); then
 * the qualifier, every path word lstat'd now, and the program resolved outside every Bot-writable
 * folder.
 */
export function commandReady(toolName, input, ctx) {
  const no = (reason) => ({ ok: false, reason });
  if (ctx.sandboxed !== true) return no("command rules are inactive where Bash may run unsandboxed");
  if (ctx.cwdPinned !== true) return no("command rules are inactive while a command may start outside the Bot folder");
  if (ctx.shellPinned !== true) return no("command rules are inactive while a Bot shell may source startup files it wrote");
  const qualified = qualifyCommand(toolName, input, { folder: ctx.folder });
  if (!qualified.ok) return no(qualified.reason);
  for (const word of pathWords(qualified.command)) {
    const problem = pathWordProblem(word, ctx.folder);
    if (problem !== null) return no(problem);
  }
  const program = resolveProgram(qualified.program, ctx.pathValue, { writable: ctx.writable ?? [] });
  if (program.path === undefined) return no(program.reason);
  return { ok: true, command: qualified.command, program: program.path };
}

// ---- edit: one file in the Bot folder -----------------------------------------------------------

export const EDIT_TOOLS = Object.freeze(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** The one file an edit card names (NotebookEdit: `notebook_path`), or null. */
export function editTarget(toolName, input) {
  if (!EDIT_TOOLS.includes(toolName) || !isRecord(input)) return null;
  const file = toolName === "NotebookEdit" ? input.notebook_path : input.file_path;
  return typeof file === "string" ? file : null;
}

/**
 * Whether an edit card may become (or matches the path of) an edit rule: `{ ok: true, path }`
 * (canonical) or `{ ok: false, reason }`. The file is named by an absolute path in normal form (no
 * `.`, `..`, `//` or trailing `/`), passes the launcher's edit check (inside the Bot folder after
 * links are followed, no dangling link, no persona or protected name in any letter case), and is
 * absent or a regular file: never a symlink, FIFO, socket or device (lstat, now).
 */
export function qualifyEdit(toolName, input, { folder, botFolders }) {
  const no = (reason) => ({ ok: false, reason });
  const file = editTarget(toolName, input);
  if (file === null) return no("not a file edit with a path");
  if (!path.isAbsolute(file) || path.resolve(file) !== file || file.includes("\0")) return no("not an absolute path in normal form");
  const check = editGrantCheck({ folder, files: [file] }, { botFolders });
  if (!check.allowed) return no(check.reason ?? "the launcher refused the file");
  const real = check.paths[0];
  for (const candidate of [file, real]) {
    let stat;
    try {
      stat = fs.lstatSync(candidate);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      return no(`cannot stat ${candidate} (${error.code ?? error.message})`);
    }
    if (!stat.isFile()) return no(stat.isSymbolicLink() ? "the file is a symlink" : "not a regular file");
  }
  return { ok: true, path: real };
}

/** Whether an edit card matches an edit rule: the canonical path byte for byte, checked now. */
export function matchEdit(rule, toolName, input, ctx) {
  if (rule?.kind !== "edit") return { ok: false, reason: "not an edit rule" };
  const file = editTarget(toolName, input);
  if (file === null) return { ok: false, reason: "not a file edit with a path" };
  const qualified = qualifyEdit(toolName, input, ctx);
  if (!qualified.ok) return qualified;
  if (qualified.path !== rule.match.path) return { ok: false, reason: "another file" };
  return { ok: true };
}

// ---- web-host: one host for WebFetch -------------------------------------------------------------

/** The keys a WebFetch call a web-host rule answers may carry. */
export const WEB_FETCH_INPUT_KEYS = Object.freeze(["url", "prompt"]);
const IPV4ISH = /^[0-9.]+$/;

/**
 * Whether a WebFetch call may become (or matches the host of) a web-host rule: `{ ok: true, host,
 * port }` or `{ ok: false, reason }`. The URL is `http:` or `https:`, carries no user or password,
 * and names its host already in the form a rule keeps it (lowercase ASCII, no trailing dot: the
 * written authority is byte for byte the parsed one, so nothing is normalized into a match). Never
 * an IP literal (any numeric form the URL parser turns into one), `localhost`, a single label, or
 * an internationalized name (`xn--` labels: lookalikes never match, Fable round 1 change 7).
 */
export function qualifyWebHost(toolName, input) {
  const no = (reason) => ({ ok: false, reason });
  if (toolName !== "WebFetch") return no("not a WebFetch call");
  if (!isRecord(input) || typeof input.url !== "string") return no("no URL");
  const extra = Object.keys(input).find((key) => !WEB_FETCH_INPUT_KEYS.includes(key));
  if (extra !== undefined) return no(`the call carries ${extra}`);
  if (input.url.length > 2048) return no("the URL is too long");
  let parsed;
  try {
    parsed = new URL(input.url);
  } catch {
    return no("not a URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return no("not http or https");
  const authority = /^https?:\/\/([^/?#]*)/.exec(input.url)?.[1] ?? null;
  if (authority === null) return no("not a plain http or https URL");
  if (authority.includes("@")) return no("the URL carries a user or password");
  const host = parsed.hostname;
  if (authority !== (parsed.port ? `${host}:${parsed.port}` : host)) return no("the host is not written in plain lowercase ASCII");
  if (IPV4ISH.test(host) || host.startsWith("[") || host.includes(":")) return no("an IP address, not a host name");
  if (host === "localhost" || host.endsWith(".localhost")) return no("this machine");
  if (!host.includes(".") || host.endsWith(".") || host.startsWith(".")) return no("not a full host name");
  if (host.split(".").some((label) => label.startsWith("xn--"))) return no("an internationalized host name (lookalikes never match)");
  if (!/^[a-z0-9.-]{1,253}$/.test(host)) return no("the host is not plain ASCII");
  return { ok: true, host, port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)) };
}

/** Whether a WebFetch call matches a web-host rule: the same host and port (any path: Fable's URL-exfil residual). */
export function matchWebHost(rule, toolName, input) {
  if (rule?.kind !== "web-host") return { ok: false, reason: "not a web-host rule" };
  const qualified = qualifyWebHost(toolName, input);
  if (!qualified.ok) return qualified;
  if (qualified.host !== rule.match.host || qualified.port !== rule.match.port) return { ok: false, reason: "another host" };
  return { ok: true };
}
