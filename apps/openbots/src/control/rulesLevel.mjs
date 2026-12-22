// What a card is about, for the Bot's permission level (docs/design/permissions-v07.md): the
// launcher's answerer reads a card (rulesAnswerer.mjs `ruleCard`), names its action class here, and
// answers Allow once when bot-kit's table says the level runs it. Anything this can't name is null:
// the card is the owner's.
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { qualifyEdit } from "./ruleMatch.mjs";
import { readShell } from "./shellWords.mjs";

const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);

/** The real path `file` would be written at: its deepest existing folder resolved, the rest kept. Null for a link or anything unreadable. */
function realTarget(file) {
  try {
    if (fs.lstatSync(file).isSymbolicLink()) return null;
  } catch (error) {
    if (error?.code !== "ENOENT") return null;
  }
  let dir = path.dirname(file);
  const rest = [path.basename(file)];
  for (;;) {
    try {
      return path.join(fs.realpathSync(dir), ...rest);
    } catch (error) {
      if (error?.code !== "ENOENT" || path.dirname(dir) === dir) return null;
      rest.unshift(path.basename(dir));
      dir = path.dirname(dir);
    }
  }
}

/** An edit card: in the Bot folder and no persona or protected file (`edit`), elsewhere in the folder (`edit-protected`), else `edit-outside`. */
export function editAction(file, ctx) {
  if (qualifyEdit("Write", { file_path: file }, ctx).ok) return "edit";
  const real = typeof file === "string" && path.isAbsolute(file) ? realTarget(file) : null;
  return real !== null && inside(real, canonicalPath(ctx.folder)) ? "edit-protected" : "edit-outside";
}

/** Shell words that name a place: an absolute path, a home path, or one that climbs. */
const PLACE_WORDS = /(?:^|[\s=:'"(<>|;&])((?:~|\.\.|\/)[^\s'"()<>|;&]*)/g;

/**
 * Commands that delete, wherever they appear in a pipeline or list: a delete asks under "Ask for
 * important things" whatever the sandbox allows (the table's `delete` row).
 */
const DELETING = /(?:^|[;&|(`]|\$\()\s*(?:sudo\s+|command\s+|exec\s+|xargs(?:\s+-\S+)*\s+)?(?:rm|rmdir|unlink|shred|truncate|srm)\b|\bfind\b[^;&|]*\s-delete\b|\bgit\s+(?:clean\b|reset\s+--hard\b|checkout\s+--\s|restore\b|rm\b|branch\s+-D\b|push\b[^;&|]*--force)|\bdd\b[^;&|]*\bof=/;

/** Programs that delete, and one of them at the start of a command inside a word (`env -S 'rm x'`). */
const DELETERS = new Set(["rm", "rmdir", "unlink", "shred", "truncate", "srm"]);
const DELETER_INSIDE = /(?:^|[\s;&|(`'"/])(?:rm|rmdir|unlink|shred|truncate|srm)(?:\s|$)/;
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish"]);
/** Programs that run code given on the line or as text: what the code does is only guessed at from these words. */
const INTERPRETERS = /^(?:python[\d.]*|pypy\d*|node|nodejs|deno|bun|perl|ruby|php|osascript|lua)$/;
const DELETING_CODE = /\b(?:remove|unlink|rmtree|rmdir|removedirs|rm|rmSync|rmdirSync|unlinkSync|removeSync|delete_file|send2trash|system|popen|subprocess|spawn|spawnSync|exec|execSync|execFileSync|child_process|FileUtils)\b|`/;
/** Commands that only print or compare what they are given: a word that isn't known does no harm there. */
const ONLY_TEXT = new Set(["echo", "printf", "test", "[", "[[", ":", "true", "false", "exit", "return", "sleep", "print"]);
/** Commands that change how the rest is read, or what a name means. */
const CHANGES_READING = new Set(["alias", "setopt", "unsetopt", "shopt", "emulate", "enable", "disable", "hash", "zmodload", "autoload", "zle", "bindkey", "pushd", "popd", "chdir", "bind", "compgen"]);
/** Variables the shell itself reads. */
const SHELL_VARIABLES = new Set(["CDPATH", "HOME", "IFS", "PWD", "OLDPWD", "ENV", "BASH_ENV", "ZDOTDIR", "FPATH", "BASHOPTS", "SHELLOPTS", "GLOBIGNORE"]);
/** `set` options that change nothing about which words a command gets. */
const HARMLESS_SET = /^(?:[-+][euxo]+|pipefail|errexit|nounset|xtrace)$/;

/** A git command that throws work away. */
function gitDeletes(args) {
  let at = 0;
  while (at < args.length && args[at].startsWith("-")) at += /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[at]) ? 2 : 1;
  const [name, ...rest] = args.slice(at);
  const has = (test) => rest.some((word) => test.test(word));
  switch (name) {
    case "clean":
    case "restore":
    case "rm":
    case "filter-branch":
    case "filter-repo":
      return true;
    case "reset":
      return has(/^--(?:hard|merge|keep)$/);
    case "checkout":
      return has(/^(?:--|\.|-f|--force|:.*|.*\/)$/);
    case "switch":
      return has(/^(?:-f|--force|--discard-changes)$/);
    case "stash":
      return has(/^(?:drop|clear)$/);
    case "branch":
    case "tag":
      return has(/^(?:-[a-zA-Z]*[dD][a-zA-Z]*|--delete)$/);
    case "push":
      return has(/^(?:-[a-zA-Z]*[fd][a-zA-Z]*|--force.*|--delete|--mirror|--prune|\+.*|:.+)$/);
    case "worktree":
    case "remote":
    case "submodule":
      return has(/^(?:remove|rm|prune|deinit)$/);
    case "update-ref":
      return has(/^-d$/);
    case "reflog":
    case "gc":
    case "prune":
      return name === "prune" || has(/^(?:expire|delete|--prune.*)$/);
    default:
      return false;
  }
}

/** A path as the system follows it from `from`: links resolved as they come, `..` after them. Null when it can't be told. */
function followed(from, word) {
  let at = word.startsWith("/") ? "/" : from;
  for (const part of word.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      at = path.dirname(at);
      continue;
    }
    at = path.join(at, part);
    looks += 1;
    if (looks > MAX_LOOKS) return null;
    try {
      if (fs.lstatSync(at).isSymbolicLink()) at = fs.realpathSync(at);
    } catch (error) {
      // Not there (yet): the rest is as written. A name too long for a file is no file.
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR" && error?.code !== "ENAMETOOLONG") return null;
    }
  }
  return at;
}

const MAX_MATCHES = 2000;
/** The most files looked at for one command. */
const MAX_LOOKS = 20_000;
let looks = 0;
/** The files a pattern may match from `from`, one level at a time ("*", "?" and "[…]"; a bracket counts as any character, or as itself), or null when there are too many. */
function matched(from, pattern) {
  let found = [pattern.startsWith("/") ? "/" : from];
  for (const part of pattern.split("/").filter((each) => each !== "" && each !== ".")) {
    if (!/[*?[]/.test(part)) {
      found = found.map((dir) => followed(dir, part));
      if (found.includes(null)) return null;
      continue;
    }
    // As a file name: a wildcard never stands for a first dot, but `.*` may be `..`.
    const name = new RegExp(`^${part.replace(/\[[^\]]*\]?|[*?]|[.+^${}()|\\]/g, (each) => (each === "*" ? ".*" : each === "?" ? "." : each.startsWith("[") ? `(?:.|${each.replace(/[.+^${}()|\\[\]?*]/g, "\\$&")})` : `\\${each}`))}$`, "s");
    if (part.startsWith(".") && name.test("..")) return null;
    const next = [];
    for (const dir of found) {
      let names = [];
      try {
        names = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const each of names) if (part === "**" || name.test(each)) next.push(followed(dir, each));
      if (part === "**") next.push(dir);
      if (next.length > MAX_MATCHES || next.includes(null)) return null;
    }
    found = next;
  }
  return found;
}

/** The parts of a word that may be a path: all of it, what follows an option's letter, and what follows `=`, `:`, `,` or `@`. */
const placesIn = (word) => [word, ...(/^-[A-Za-z]./.test(word) ? [word.slice(2)] : []), ...[...word.matchAll(/[=:,@]/g)].map((match) => word.slice(match.index + 1))];

/**
 * What a command does as far as its own words say: `{ outside, deletes }`, each true when it does or
 * when that can't be told. A program or script file it runs is not read, and code on the line only
 * for words that delete.
 */
export function readCommand(command, folder) {
  const verdict = { outside: false, deletes: false };
  /** The folders it may stand in: the Bot's, then each one a `cd` names. */
  const bases = new Set([folder]);
  let firstLook = true;
  looks = 0;
  const all = [];
  const read = (script, depth) => {
    const { ok, commands } = depth > 4 ? { ok: false } : readShell(script, { cwd: () => [...bases] });
    if (!ok) verdict.outside = true;
    else for (const each of commands) look(each, depth);
  };
  const outside = (word) => {
    for (const value of word.values) {
      if (value === null || value === "~") return true;
      if (value.includes("\0")) return true;
      for (const place of placesIn(value)) {
        if (/^\/dev\/(null|stdout|stderr|stdin)$/.test(place)) continue;
        for (const base of bases) {
          const lexical = path.resolve(base, place);
          if (!inside(lexical, folder)) return true;
          const reached = word.glob ? matched(base, place) : [followed(base, place)];
          if (reached === null || reached.some((file) => file === null || !inside(file, folder))) return true;
        }
      }
    }
    return false;
  };
  function look({ words, into, text, assigned, loop, list, fed }, depth) {
    if (assigned.some(([name]) => SHELL_VARIABLES.has(name)) || SHELL_VARIABLES.has(loop)) verdict.outside = true;
    all.push(...into);
    if (list) return void all.push(...words);
    if (words.length === 0) return;
    const [first, ...args] = words;
    const names = first.values.map((value) => (value === null ? null : value.split("/").at(-1)));
    if (names.includes(null) || (first.glob && !["[", "[["].includes(first.raw))) return void (verdict.outside = true);
    const known = args.map((word) => (word.values.includes(null) ? null : word.values)).flatMap((values) => values ?? []);
    for (const name of names) {
      if (ONLY_TEXT.has(name)) {
        // `printf -v` and zsh's `print -z` set something; what only prints may print anything known or not.
        if (known.some((value) => /^-[A-Za-z]*[vz]/.test(value)) && name !== "[" && name !== "[[" && name !== "test") verdict.outside = true;
        all.push(...args.map((word) => ({ ...word, glob: word.wild, values: word.values.filter((value) => value !== null) })));
        continue;
      }
      if (CHANGES_READING.has(name)) verdict.outside = true;
      // Its words come from what it reads, not from the line.
      if ([name, ...known.map((value) => value.split("/").at(-1))].some((value) => value === "xargs" || value === "parallel")) verdict.outside = true;
      if (name === "set" && !known.every((value) => HARMLESS_SET.test(value))) verdict.outside = true;
      if (["read", "mapfile", "readarray", "getopts", "unset", "let", "vared"].includes(name) && known.some((value) => SHELL_VARIABLES.has(value.split("=")[0]))) verdict.outside = true;
      if (["export", "declare", "local", "typeset", "readonly", "integer"].includes(name) && known.some((value) => SHELL_VARIABLES.has(value.split("=")[0]) )) verdict.outside = true;
      if (name === "cd") {
        const to = args.filter((word) => !["--", "-P", "-L"].includes(word.values[0]));
        if (to.length !== 1 || to[0].values.some((value) => value === null || value === "-" || value === "") || outside(to[0])) verdict.outside = true;
        else for (const base of [...bases]) for (const value of to[0].values) {
          const next = path.resolve(base, value);
          // From the second look on only a folder that is there: `cd notes` in `notes` leads nowhere.
          if (firstLook || fs.existsSync(next)) bases.add(next);
        }
        continue;
      }
      // A message is text, whatever is in it.
      const isMessage = (index) => name === "git" && /^(?:-[a-z]*m|--message)$/.test(args[index - 1]?.values[0] ?? "");
      const given = args.map((word, index) => (isMessage(index) || (name === "git" && word.values.every((value) => value === null || value.startsWith("--message="))) ? null : word)).filter((word) => word !== null);
      all.push(...given);
      const values = given.flatMap((word) => word.values.filter((value) => value !== null));
      const programs = values.map((value) => value.split("/").at(-1));
      const searches = /^(?:e|f|z|r)?grep$|^rg$|^ag$/.test(name) || ["which", "type", "man", "whatis", "whence"].includes(name);
      if (DELETERS.has(name) || (!searches && (programs.some((value) => DELETERS.has(value)) || values.some((value) => DELETER_INSIDE.test(value))))) verdict.deletes = true;
      if (name === "git" && gitDeletes(values)) verdict.deletes = true;
      if (values.some((value) => /^--(?:delete|remove-files|remove-source-files|del)\b/.test(value)) || (name === "find" && values.includes("-delete")) || (name === "dd" && values.some((value) => value.startsWith("of=")))) verdict.deletes = true;
      // A script given on the line or as text: read too. One that comes through a pipe can't be.
      const runs = [name, ...programs].findIndex((value) => SHELLS.has(value));
      if (name === "eval" || name === "trap") read(values.join(" "), depth + 1);
      else if (runs >= 0 && !searches) {
        const rest = values.slice(runs);
        for (const value of rest) if (/\s/.test(value)) read(value, depth + 1);
        const inline = rest.findIndex((value) => /^-[a-zA-Z]*c$/.test(value));
        if (inline >= 0 && rest[inline + 1] !== undefined) read(rest[inline + 1], depth + 1);
        else if (inline < 0 && fed && !rest.some((value) => !value.startsWith("-"))) verdict.outside = true;
      }
      if (runs >= 0 || name === "source" || name === ".") for (const body of text) body === null ? (verdict.outside = true) : read(body, depth + 1);
      if ([name, ...programs].some((value) => INTERPRETERS.test(value)) && [...values, ...text].some((value) => value === null || DELETING_CODE.test(value))) verdict.deletes = true;
    }
  }
  // Again until no `cd` adds a folder: an earlier command may run after it, in a loop.
  for (let round = 0; round < 6; round += 1) {
    const before = bases.size;
    firstLook = round === 0;
    all.length = 0;
    read(command, 0);
    if (verdict.outside || bases.size === before) break;
    if (round === 5) verdict.outside = true;
  }
  if (!verdict.outside && all.some(outside)) verdict.outside = true;
  return verdict;
}

/** Does a shell command delete, as far as its own words say (`folder`: where it runs)? */
export function commandDeletes(command, folder = "/") {
  return typeof command === "string" && (DELETING.test(command) || readCommand(command, folder).deletes);
}

/**
 * A Bash card: `shell-unsandboxed` unless the sandbox is required and available with no escape;
 * `shell-outside` while a command may start outside the Bot folder or source startup files it
 * wrote, or when it names a place outside the folder (`/dev/null` and the like aside) or can't be read
 * (readCommand); `delete` when it deletes; else `shell`.
 */
export function commandAction(command, ctx) {
  if (ctx.sandboxed !== true) return "shell-unsandboxed";
  if (ctx.cwdPinned !== true || ctx.shellPinned !== true) return "shell-outside";
  if (typeof command !== "string" || command.trim() === "") return "shell-outside";
  const folder = canonicalPath(ctx.folder);
  const deletes = DELETING.test(command);
  for (const match of command.matchAll(PLACE_WORDS)) {
    const word = match[1];
    if (word.startsWith("~")) return "shell-outside";
    if (/^\/dev\/(null|stdout|stderr|stdin)$/.test(word)) continue;
    const absolute = path.resolve(folder, word);
    if (!inside(absolute, folder)) return "shell-outside";
  }
  if (deletes) return "delete";
  // The patterns above see only what is written plainly; the words as the shell reads them decide.
  const { outside, deletes: hidden } = readCommand(command, folder);
  return outside ? "shell-outside" : hidden ? "delete" : "shell";
}

/**
 * The action a read card stands for, or null (the card is the owner's). `card`: ruleCard's,
 * after withRawInput (a web card whose record is a WebSearch comes back `{ ok: false, tool:
 * "WebSearch" }`); `kits.destination`: bot-kit's connector helpers with the Bot's catalog.
 */
export function cardAction(card, ctx, { permissions, destination = null }) {
  if (!card.ok) return card.tool === "WebSearch" ? "search" : null;
  switch (card.kind) {
    case "edit":
      return editAction(card.file, ctx);
    case "command":
      return commandAction(card.command, ctx);
    case "web-host":
      return card.tool === "WebFetch" ? "fetch" : null;
    case "destination": {
      if (destination === null) return null;
      const tool = destination.kit.connectorTool(card.toolName, card.toolSourceKey ?? null, destination.catalog);
      if (tool === null) return null;
      return permissions.connectorAction(destination.kit.classifyConnectorTool(tool, destination.catalog));
    }
    default:
      // A computer confirm is the browser host's own check: always the owner's.
      return null;
  }
}

/**
 * QA only (a dev launcher): the fake agent's card, `{ ok: true, approval, text }` or `{ ok: false,
 * reason }`. T3 keeps only "Ran command" of the fake's call, so its words are the owner's message
 * that started the run ("/approve send it"), read with bot-kit's `fakeAction`. A real Bot's card
 * never comes here.
 */
export function fakeCard(chat, requestId) {
  const approval = (chat?.pending?.approvals ?? []).find((candidate) => candidate.requestId === requestId) ?? null;
  if (approval === null) return { ok: false, reason: "the card is not open" };
  if (!approval.live) return { ok: false, reason: "the card has no live session" };
  const message = (chat.items ?? []).findLast((item) => item.kind === "user" && item.runId === approval.runId && typeof item.text === "string");
  if (message === undefined) return { ok: false, reason: "no message started its run" };
  return { ok: true, approval, text: message.text };
}
