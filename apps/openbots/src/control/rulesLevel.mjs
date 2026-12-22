// What a card is about, for the Bot's permission level (docs/design/permissions-v07.md): the
// launcher's answerer reads a card (rulesAnswerer.mjs `ruleCard`), names its action class here, and
// answers Allow once when bot-kit's table says the level runs it. Anything this can't name is null:
// the card is the owner's.
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { filePattern } from "./filePattern.mjs";
import { readingBudget, TooMuch } from "./readingBudget.mjs";
import { qualifyEdit } from "./ruleMatch.mjs";
import { MAX_SCRIPT, readShell } from "./shellWords.mjs";

/** The longest path a file can be opened by (PATH_MAX): a longer word is no file's name. */
const MAX_PATH = 4096;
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
const DELETING = /(?:^|[;&|(`]|\$\()\s*(?:sudo\s+|command\s+|exec\s+)?(?:rm|rmdir|unlink|shred|truncate|srm)\b|\bgit\s+(?:clean\b|reset\s+--hard\b|checkout\s+--\s|restore\b|rm\b|branch\s+-D\b)/;
/** The same for a word and one after it in the same command: looked for apart, so a long line of `find find …` takes no longer than any other. */
const DELETING_PAIRS = [
  [/\bfind\b/, /\s-delete\b/],
  [/\bgit\s+push\b/, /--force/],
  [/\bdd\b/, /\bof=/],
];
/** `xargs`, any options, and a deleter: word by word from the end, so each option is looked at once. */
function xargsDeletes(command) {
  const words = command.split(/\s+/);
  let deleterNext = false;
  for (let at = words.length - 1; at >= 0; at -= 1) {
    const word = words[at];
    if (deleterNext && (word === "xargs" ? at === 0 || /^$|[;&|(`]$/.test(words[at - 1]) : /[;&|(`]xargs$/.test(word))) return true;
    deleterNext = /^(?:rm|rmdir|unlink|shred|truncate|srm)\b/.test(word) || (deleterNext && /^-./.test(word));
  }
  return false;
}
/** Whether a command deletes as it is plainly written. */
export function deletesPlainly(command) {
  if (DELETING.test(command) || xargsDeletes(command)) return true;
  return command.split(/[;&|]/).some((part) =>
    DELETING_PAIRS.some(([program, how]) => {
      const at = program.exec(part);
      return at !== null && how.test(part.slice(at.index + at[0].length));
    }),
  );
}

/** Programs that delete, and one of them at the start of a command inside a word (`--to-command=rm`, `alias.x=!rm y`, `-I'rm x'`). */
const DELETERS = new Set(["rm", "rmdir", "unlink", "shred", "truncate", "srm"]);
const DELETER_INSIDE = /(?:^|[\s;&|(`'"/=!])(?:rm|rmdir|unlink|shred|truncate|srm)(?:\s|$)|^-[A-Za-z0-9]+?(?:rm|rmdir|unlink|shred|truncate|srm)\s/;
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish"]);
/** Programs that run code given on the line or as text: what the code does is only guessed at from these words. */
const INTERPRETERS = /^(?:python[\d.]*|pypy\d*|node|nodejs|deno|bun|perl|ruby|php|osascript|lua)$/;
const DELETING_CODE = /\b(?:remove|remove_tree|remove_dir|remove_entry|unlink|rmtree|rmdir|removedirs|rm|rmSync|rmdirSync|unlinkSync|removeSync|rimraf|truncate|truncateSync|delete_file|deleteFile|send2trash|system|popen|subprocess|spawn|spawnSync|exec|execSync|execFileSync|child_process|FileUtils)\b|`/;
/** Languages where `delete` is what a file is deleted with (`File.delete`), not a key of a table. */
const DELETE_IS_A_FILES = /^(?:ruby|osascript)$/;
/** Programs that take a whole command line as one word, or after an option's letter (`env -S'rm x'`). */
const TAKES_A_LINE = new Set(["env", "watch", "script", "flock", "su", "runuser", "hyperfine", "entr"]);
/** The `git` commands whose `-m` is a message. */
const HAS_MESSAGE = new Set(["commit", "tag", "merge", "notes", "stash"]);
/** Commands that only print or compare what they are given: a word that isn't known does no harm there. */
const ONLY_TEXT = new Set(["echo", "printf", "test", "[", "[[", ":", "true", "false", "exit", "return", "sleep", "print"]);
/** Commands that change how the rest is read, or what a name means. */
const CHANGES_READING = new Set(["alias", "setopt", "unsetopt", "shopt", "emulate", "enable", "disable", "hash", "zmodload", "autoload", "zle", "bindkey", "pushd", "popd", "chdir", "bind", "compgen"]);
/** Variables the shell itself reads. */
const SHELL_VARIABLES = new Set(["CDPATH", "HOME", "IFS", "PWD", "OLDPWD", "ENV", "BASH_ENV", "ZDOTDIR", "FPATH", "BASHOPTS", "SHELLOPTS", "GLOBIGNORE"]);
/** `set` options that change nothing about which words a command gets. */
const HARMLESS_SET = /^(?:[-+][euxo]+|pipefail|errexit|nounset|xtrace)$/;

/** What a git command line says: the folder it is told to work in, its command and that one's words. */
function gitParts(args) {
  let at = 0;
  let dir = ".";
  while (at < args.length && args[at].startsWith("-")) {
    if (args[at] === "-C") dir = path.join(dir, args[at + 1] ?? "");
    at += /^(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/.test(args[at]) ? 2 : 1;
  }
  return { dir, name: args[at], rest: args.slice(at + 1) };
}

/**
 * A git command that throws work away. git takes a long option cut short (`--har`), so the start of
 * its name counts. `there(name)`: whether a file or folder of that name is there.
 */
function gitDeletes({ name, rest }, there) {
  const has = (test) => rest.some((word) => test.test(word));
  switch (name) {
    case "clean":
    case "restore":
    case "rm":
    case "filter-branch":
    case "filter-repo":
      return true;
    case "reset":
      return has(/^--(?:h|me|k)/);
    case "checkout": {
      if (has(/^(?:--|\.|-f|:.*|.*\/)$|^--(?:forc|pathspec)/)) return true;
      // `git checkout notes.md` puts the last kept version over the file; a name after a branch is a file's.
      if (has(/^-[a-zA-Z]*[bBt]|^--(?:orp|tr)/)) return false;
      const names = rest.filter((word) => !word.startsWith("-"));
      return names.length > 1 || names.some((word) => /[*?[]/.test(word) || there(word));
    }
    case "checkout-index":
      return has(/^(?:-[a-z]*f|--forc)/);
    case "read-tree":
      return has(/^--res/);
    case "switch":
      return has(/^(?:-[a-zA-Z]*f|--(?:forc|di))/);
    case "stash":
      return has(/^(?:drop|clear)$/);
    case "branch":
    case "tag":
      return has(/^(?:-[a-zA-Z]*[dDfM][a-zA-Z]*$|--(?:de|forc))/);
    case "push":
      return has(/^(?:-[a-zA-Z]*[fd][a-zA-Z]*$|--(?:forc|de|mir|pru)|\+|:.)/);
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

/** What a look at the disk costs, in steps: one file, and a link followed. */
const LOOK = 200;
const FOLLOW = 2_000;

/** A look at the files of the Bot's folder for one command: each folder listed once, all of it within `spend`. */
function filesFor(spend) {
  const listed = new Map();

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
      spend(LOOK + at.length);
      try {
        if (fs.lstatSync(at).isSymbolicLink()) {
          spend(FOLLOW);
          at = fs.realpathSync(at);
        }
      } catch (error) {
        // Not there (yet): the rest is as written. A name too long for a file is no file.
        if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR" && error?.code !== "ENAMETOOLONG") return null;
      }
    }
    return at;
  }

  /** The names in a folder and whether each is a folder itself (no link), a few at a time so that a huge one stops the reading. */
  function names(dir) {
    const known = listed.get(dir);
    if (known !== undefined) {
      spend(known.length);
      return known;
    }
    const found = [];
    let open = null;
    try {
      open = fs.opendirSync(dir);
      for (let entry = open.readSync(); entry !== null; entry = open.readSync()) {
        spend(LOOK / 4);
        found.push([entry.name, entry.isDirectory()]);
      }
    } catch (error) {
      if (error instanceof TooMuch) throw error;
    } finally {
      open?.closeSync();
    }
    listed.set(dir, found);
    return found;
  }

  function isFolderNow(file) {
    spend(LOOK);
    try {
      return fs.statSync(file).isDirectory();
    } catch (error) {
      return error?.code !== "ENOENT" && error?.code !== "ENOTDIR";
    }
  }

  /** The files a pattern may match from `from`, one level at a time ("*", "?" and "[…]"), or null when it can't be told. */
  function matched(from, pattern) {
    let found = [pattern.startsWith("/") ? "/" : from];
    const parts = pattern.split("/").filter((each) => each !== "" && each !== ".");
    for (const [index, part] of parts.entries()) {
      if (!/[*?[]/.test(part)) {
        found = found.map((dir) => followed(dir, part));
        if (found.includes(null)) return null;
        continue;
      }
      const next = [];
      // zsh's `**` (and `***`) is every folder below, however deep.
      if (/^\*\*+$/.test(part)) {
        const walk = [...found];
        for (let dir = walk.pop(); dir !== undefined; dir = walk.pop()) {
          next.push(dir);
          for (const [name, isFolder] of names(dir)) {
            if (isFolder) walk.push(path.join(dir, name));
            else if (name.includes("\ufffd")) return null;
            else next.push(followed(dir, name));
          }
        }
      } else {
        const test = filePattern(part, spend);
        if (test === null) return null;
        // As a file's name: a wildcard never stands for a first dot, but `.*` may be `..`.
        if (part.startsWith(".") && test("..")) return null;
        for (const dir of found) {
          for (const [name] of names(dir)) {
            if (!test(name)) continue;
            // A name that is not all characters: which file it is can't be said here.
            if (name.includes("\ufffd")) return null;
            next.push(followed(dir, name));
          }
        }
      }
      if (next.includes(null)) return null;
      // Only a folder has files below it.
      found = index === parts.length - 1 ? next : next.filter(isFolderNow);
    }
    return found;
  }
  return { followed, matched };
}

/**
 * The parts of a word that may be a path: all of it, what follows an option's letter, and what
 * follows `=`, `:`, `,` or `@`. A part longer than any path is none.
 */
function placesIn(word) {
  const from = [0, ...(/^-[A-Za-z]./.test(word) ? [2] : [])];
  for (const match of word.matchAll(/[=:,@]/g)) from.push(match.index + 1);
  return from.filter((at) => word.length - at <= MAX_PATH).map((at) => word.slice(at));
}
/** A word longer than a path that climbs: a program may shorten it before it opens it. */
const LONG_CLIMB = /(?:^|[/=:,@])\.\.(?:\/|$)/;
/** The names inside a word that holds code or a command line: what stands between its spaces, quotes and brackets. */
const namesIn = (text) => [...new Set(text.split(/[\s'"`()<>;|&,={}[\]]+/))].filter((piece) => piece !== "" && piece.length <= MAX_PATH && !/^[/~]/.test(piece));

/**
 * What a command does as far as its own words say: `{ outside, deletes }`, each true when it does or
 * when that can't be told, or not in time (readingBudget.mjs). A program or script file it runs is
 * not read, and code on the line only for words that delete and for names of files.
 */
export function readCommand(command, folder, { spend = readingBudget() } = {}) {
  if (command.length > MAX_SCRIPT) return { outside: true, deletes: true };
  try {
    return readWords(command, folder, spend);
  } catch (error) {
    if (error instanceof TooMuch || error instanceof RangeError) return { outside: true, deletes: true };
    throw error;
  }
}

function readWords(command, folder, spend) {
  const verdict = { outside: false, deletes: false };
  const { followed, matched } = filesFor(spend);
  /** The folders it may stand in: the Bot's, then each one a `cd` names. */
  const bases = new Set([folder]);
  let firstLook = true;
  const all = [];
  /** Names of files inside code and command lines: a link among them leads outside as well. */
  const named = new Set();
  const read = (script, depth) => {
    const { ok, commands } = depth > 4 ? { ok: false } : readShell(script, { cwd: () => [...bases], spend });
    if (!ok) verdict.outside = true;
    else for (const each of commands) look(each, depth);
  };
  const leaves = (base, place) => {
    if (!inside(path.resolve(base, place), folder)) return true;
    const reached = followed(base, place);
    return reached === null || !inside(reached, folder);
  };
  const outside = (word) => {
    for (const value of word.values) {
      if (value === null || value === "~") return true;
      if (value.includes("\0")) return true;
      spend(value.length);
      if (value.length > MAX_PATH && (word.glob || LONG_CLIMB.test(value))) return true;
      for (const place of placesIn(value)) {
        spend(place.length + folder.length);
        if (/^\/dev\/(null|stdout|stderr|stdin)$/.test(place)) continue;
        for (const base of bases) {
          // A pattern that matches nothing stays as it is written.
          if (leaves(base, place)) return true;
          if (!word.glob) continue;
          const reached = matched(base, place);
          if (reached === null || reached.some((file) => !inside(file, folder))) return true;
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
      spend(args.reduce((sum, word) => sum + word.values.reduce((length, value) => length + (value?.length ?? 0) * 8 + 40, 0), 0));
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
      if (["export", "declare", "local", "typeset", "readonly", "integer"].includes(name) && known.some((value) => SHELL_VARIABLES.has(value.split("=")[0]))) verdict.outside = true;
      if (name === "cd") {
        const to = args.filter((word) => !["--", "-P", "-L"].includes(word.values[0]));
        if (to.length !== 1 || to[0].values.some((value) => value === null || value === "-" || value === "" || value.length > MAX_PATH) || outside(to[0])) verdict.outside = true;
        else {
          for (const base of [...bases]) {
            for (const value of to[0].values) {
              const next = path.resolve(base, value);
              spend(LOOK);
              // From the second look on only a folder that is there: `cd notes` in `notes` leads nowhere.
              if (firstLook || fs.existsSync(next)) bases.add(next);
            }
          }
        }
        continue;
      }
      const git = name === "git" ? gitParts(args.flatMap((word) => word.values.map((value) => value ?? ""))) : null;
      // A message is text, whatever is in it.
      const says = git !== null && HAS_MESSAGE.has(git.name);
      const isMessage = (word, index) => says && (/^(?:-[a-z]*m|--message)$/.test(args[index - 1]?.values[0] ?? "") || word.values.every((value) => value?.startsWith("--message=")));
      const given = args.filter((word, index) => !isMessage(word, index));
      all.push(...given);
      const values = given.flatMap((word) => word.values.filter((value) => value !== null));
      const programs = values.map((value) => value.split("/").at(-1));
      const searches = /^(?:e|f|z|r)?grep$|^rg$|^ag$/.test(name) || ["which", "type", "man", "whatis", "whence"].includes(name);
      const anyOf = (test) => test(name) || programs.some(test);
      if (DELETERS.has(name) || (!searches && (programs.some((value) => DELETERS.has(value)) || values.some((value) => DELETER_INSIDE.test(value))))) verdict.deletes = true;
      if (git !== null) {
        const there = (word) => word.length <= MAX_PATH && [...bases].some((base) => (spend(LOOK), fs.existsSync(path.resolve(base, git.dir, word))));
        if (gitDeletes(gitParts(values), there)) verdict.deletes = true;
      }
      if (values.some((value) => /^--(?:delet|remove-files|remove-source-files|del\b)/.test(value)) || (name === "find" && values.includes("-delete")) || (name === "dd" && values.some((value) => value.startsWith("of=")))) verdict.deletes = true;
      // Archivers that delete what they packed, or what is in the archive; and a file moved into nothing.
      if (anyOf((value) => value === "zip") && values.some((value) => /^(?:-[A-Za-z0-9@]*[md]|--(?:mo|delete))/.test(value))) verdict.deletes = true;
      if (anyOf((value) => value === "tar" || value === "gtar" || value === "bsdtar") && values.some((value) => /^--(?:rem|recursive-u|unl)/.test(value))) verdict.deletes = true;
      if (anyOf((value) => /^(?:7z[ar]?|7zz|rar)$/.test(value)) && values.some((value) => /^(?:d|m|mf|-sdel|-d[frw])$/.test(value))) verdict.deletes = true;
      if (anyOf((value) => value === "mv") && values.at(-1) === "/dev/null") verdict.deletes = true;
      // Names inside a command line, or code.
      for (const value of values) if (/[\s'"`(]/.test(value)) for (const piece of namesIn(value)) named.add(piece);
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
      if (!searches && anyOf((value) => TAKES_A_LINE.has(value))) {
        for (const value of values) {
          const line = /^(?:-[A-Za-z0-9]*?[Sc]|--(?:split-string|command)=)(.+)$/s.exec(value)?.[1] ?? (/\s/.test(value) ? value : null);
          if (line !== null) read(line, depth + 1);
        }
      }
      if (runs >= 0 || name === "source" || name === ".") for (const body of text) body === null ? (verdict.outside = true) : read(body, depth + 1);
      if (anyOf((value) => INTERPRETERS.test(value))) {
        const deleteIsAFiles = anyOf((value) => DELETE_IS_A_FILES.test(value));
        const deletesHere = (code) => DELETING_CODE.test(code) || (deleteIsAFiles && /\bdelete\b/.test(code));
        for (const code of [...values, ...text]) {
          // `-e'…'`: the code begins after the option's letters.
          if (code === null || deletesHere(code) || (code.startsWith("-") && [2, 3, 4].some((at) => deletesHere(code.slice(at))))) verdict.deletes = true;
        }
        for (const body of text) if (body !== null) for (const piece of namesIn(body)) named.add(piece);
        // Code through a pipe, with no script and no code of its own: it can't be read here.
        if (fed && text.length === 0 && !values.some((value) => value !== "-" && (!value.startsWith("-") || /^-[A-Za-z]*[cemprnE]|^--(?:eval|print|version|help)/.test(value)))) verdict.outside = true;
      }
    }
  }
  // Again until no `cd` adds a folder: an earlier command may run after it, in a loop.
  for (let round = 0; round < 6; round += 1) {
    const before = bases.size;
    firstLook = round === 0;
    all.length = 0;
    named.clear();
    read(command, 0);
    if (verdict.outside || bases.size === before) break;
    if (round === 5) verdict.outside = true;
  }
  if (!verdict.outside && (all.some(outside) || [...named].some((name) => [...bases].some((base) => leaves(base, name))))) verdict.outside = true;
  return verdict;
}

/** Does a shell command delete, as far as its own words say (`folder`: where it runs)? */
export function commandDeletes(command, folder = "/") {
  return typeof command === "string" && (command.length > MAX_SCRIPT || deletesPlainly(command) || readCommand(command, folder).deletes);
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
  // Longer than it reads: before anything looks through it.
  if (command.length > MAX_SCRIPT) return "shell-outside";
  const folder = canonicalPath(ctx.folder);
  const deletes = deletesPlainly(command);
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
