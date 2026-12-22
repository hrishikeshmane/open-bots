// A shell command read the way bash and zsh read it, as far as the Bot's permission level needs: the
// words each program in it really gets (quotes, escapes, braces, variables and substitutions worked
// out), so a delete or a place outside the folder is seen however it is written. Whatever can't be
// worked out from the text alone is "unknown", and a script this can't follow is unreadable: the
// caller asks then. It reads the command only: what a program or a script file does is not in it.

import { readingBudget, TooMuch } from "./readingBudget.mjs";

class Unreadable extends Error {}
const stop = (why) => {
  throw new Unreadable(why);
};
const MAX_VALUES = 64;
/** The longest script it reads (readingBudget.mjs has how much work it may be). */
export const MAX_SCRIPT = 64 * 1024;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*/;
/** Words that open or go on with a compound command: the next word is a command again. */
const BEFORE_COMMAND = new Set(["if", "then", "elif", "else", "while", "until", "do", "!", "{", "time", "coproc", "always", "nocorrect", "noglob"]);
const CLOSERS = new Set(["fi", "done", "esac", "}"]);
const SETS = new Set(["read", "mapfile", "readarray", "getopts", "vared", "let"]);
const DECLARES = new Set(["export", "declare", "local", "typeset", "readonly", "integer"]);
/** A number or a date in a word: no "/" in it, and otherwise anything (a file of that name may be a link). */
const SOME_NUMBER = Object.freeze({ values: ["*"], pattern: true });
const ESCAPES = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };

/** `$'…'` from just after its quote: `[text, index after the closing quote]`. */
function ansiString(src, at) {
  let out = "";
  for (let i = at; i < src.length; ) {
    if (src[i] === "'") return [out, i + 1];
    if (src[i] !== "\\") {
      out += src[i];
      i += 1;
      continue;
    }
    const rest = src.slice(i + 1);
    const number = /^(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3}))/.exec(rest);
    if (number !== null) {
      const code = number[4] !== undefined ? parseInt(number[4], 8) & 0xff : parseInt(number[1] ?? number[2] ?? number[3], 16);
      if (code === 0 || code > 0x10ffff) stop("a character no word holds");
      // `\xff` and `\377` are a byte, which alone is no character: a file's name can hold it.
      if (code > 0x7f && number[2] === undefined && number[3] === undefined) stop("a byte that is no character");
      out += String.fromCodePoint(code);
      i += 1 + number[0].length;
    } else if (rest[0] in ESCAPES) {
      out += ESCAPES[rest[0]];
      i += 2;
    } else stop("an escape in $'…' it doesn't know");
  }
  return stop("a quote that never closes");
}

/** The index just after the bracket that closes the one opened before `at` (quotes and nesting skipped). */
function closingOf(src, at, open, close) {
  let depth = 1;
  for (let i = at; i < src.length; i += 1) {
    const char = src[i];
    if (char === "\\") i += 1;
    else if (char === "'") {
      i = src.indexOf("'", i + 1);
      if (i < 0) break;
    } else if (char === '"') {
      for (i += 1; i < src.length && src[i] !== '"'; i += 1) {
        if (src[i] === "\\") i += 1;
        else if (src.startsWith("$(", i)) i = closingOf(src, i + 2, "(", ")") - 1;
      }
    } else if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return stop("a bracket that never closes");
}

/**
 * The commands of `script`: `{ ok: true, commands }` or `{ ok: false, why }`. A command is
 * `{ words, into, text }`: its words after expansion, each a list of the values it can have (`null`
 * among them: not known) with `glob` when it may stand for a file's name (`wild`: the shell itself
 * matches files with it); the words it redirects
 * from and to; and what it reads as text (a here-document, a here-string). `cwd()`: the folders it
 * may stand in, for `$PWD`. Commands inside substitutions are in the same list.
 */
export function readShell(script, { cwd = () => [], spend = readingBudget() } = {}) {
  /** Variable → what the script may have given it. Read over and over until nothing new is learned. */
  const variables = new Map();
  let commands = [];
  const closing = (src, at, open, close) => {
    const next = closingOf(src, at, open, close);
    spend(next - at);
    return next;
  };
  /** Loop variables that hold file names a pattern matched. */
  const patterns = new Set();
  /** Variables surely set by the point the reading has come to. */
  const settled = new Set();

  const learn = (name, values, sure) => {
    const known = variables.get(name) ?? { values: new Set() };
    for (const value of values) known.values.add(value);
    if (known.values.size > MAX_VALUES) known.values = new Set([null]);
    if (sure) settled.add(name);
    variables.set(name, known);
  };

  function parse(src, { inner = false } = {}) {
    spend(src.length * 4);
    let i = 0;
    /** How deep in a subshell, loop, condition or pipe: an assignment there may not have happened. */
    let depth = inner ? 1 : 0;
    let certain = !inner;
    let command = null;
    let atCommand = true;
    let expecting = null;
    const heredocs = [];

    const begin = () => (command ??= { words: [], into: [], text: [], assigned: [] });
    const end = () => {
      if (command !== null) {
        const persists = command.words.length === 0;
        for (const [name, values] of command.assigned) learn(name, values, persists && certain && depth === 0);
        if (command.loop !== undefined) {
          learn(command.loop, command.words.length === 0 ? [null] : command.words.flatMap((word) => word.values.map((value) => (value === "~" ? null : value))), false);
          // Its files are a pattern still: a word that uses it is matched against files too.
          if (command.words.some((word) => word.glob)) patterns.add(command.loop);
        }
        const program = command.words[0]?.values[0];
        if (program === "unset") for (const word of command.words.slice(1)) for (const value of word.values) settled.delete(value);
        if (DECLARES.has(program)) {
          for (const word of command.words.slice(1)) {
            for (const value of word.values) {
              if (value === null || value === "~" || /^[-+](?![xrg]+$)/.test(value)) stop("a declaration it can't read");
              const cut = value.indexOf("=");
              if (cut > 0) learn(value.slice(0, cut), [word.split ? null : value.slice(cut + 1)], certain && depth === 0 && word.values.length === 1);
            }
          }
        }
        // A program that gives variables a value of its own.
        if (SETS.has(command.words[0]?.values[0])) for (const word of command.words.slice(1)) for (const value of word.values) if (value === null) stop("a variable's name it can't read");
        else if (NAME.exec(value)?.[0] === value) learn(value, [null], false);
        if (command.words.length > 0 || command.into.length > 0) commands.push(command);
      }
      command = null;
      atCommand = true;
      expecting = null;
    };

    /** A value for `$…` from `at` (just after the `$`): `{ values, next }`, or null when the `$` stands for itself. */
    const expansion = (at) => {
      const rest = src.slice(at);
      if (rest.startsWith("((")) {
        const next = closing(src, at + 1, "(", ")");
        if (/[`$][({]|`/.test(src.slice(at + 2, next))) stop("a command in arithmetic");
        return { ...SOME_NUMBER, next };
      }
      if (rest[0] === "(") {
        const next = closing(src, at + 1, "(", ")");
        const body = src.slice(at + 1, next - 1);
        parse(body, { inner: true });
        const text = body.trim();
        if (text === "pwd") return { values: cwd(), next };
        // A date has no "/" in it unless its format asks for one.
        if (/^date(?: \+(?:%[YmdHMSjsuVFGyT]|[A-Za-z0-9_.-])+)$/.test(text)) return { ...SOME_NUMBER, next };
        return { values: [null], next };
      }
      if (rest[0] === "{") {
        const next = closing(src, at + 1, "{", "}");
        const body = src.slice(at + 1, next - 1);
        if (/[`$]/.test(body)) stop("an expansion inside ${…}");
        if (/^#[A-Za-z_]\w*$/.test(body)) return { ...SOME_NUMBER, next };
        const cut = /^([A-Za-z_]\w*)(?:%%?([^*?[\]{}()\\'"]+))?$/.exec(body);
        if (cut === null) return { values: [null], next, taken: NAME.exec(body.replace(/^[#!]/, ""))?.[0] };
        return { pattern: patterns.has(cut[1]), values: valuesOf(cut[1]).flatMap((value) => (cut[2] !== undefined && value !== null && value.endsWith(cut[2]) ? [value, value.slice(0, -cut[2].length)] : [value])), next };
      }
      if (/^[?#$!-]/.test(rest)) return { ...SOME_NUMBER, next: at + 1 };
      if (/^[0-9@*]/.test(rest)) return { values: [null], next: at + 1 };
      if (rest[0] === "[") stop("arithmetic in $[…]");
      // zsh's own forms (`$=name`, `$~name`, `$^name`, `$+name`).
      if (/^[=~^+]/.test(rest)) return { values: [null], next: at + 1 };
      const name = NAME.exec(rest)?.[0];
      if (name === undefined) return null;
      // zsh reads `$name[…]` and `$name:h` as more than the name.
      if (/^[[:]/.test(src.slice(at + name.length))) return { values: [null], next: at + name.length };
      return { pattern: patterns.has(name), values: valuesOf(name), next: at + name.length };
    };
    const valuesOf = (name) => {
      if (name === "PWD" && !variables.has(name)) return cwd();
      const known = variables.get(name);
      if (known === undefined) return [null];
      return settled.has(name) ? [...known.values] : [...known.values, ""];
    };
    const backticks = (at) => {
      let body = "";
      for (let j = at; j < src.length; j += 1) {
        if (src[j] === "`") {
          parse(body, { inner: true });
          return j + 1;
        }
        if (src[j] === "\\" && /[`$\\]/.test(src[j + 1] ?? "")) j += 1;
        body += src[j];
      }
      return stop("a backquote that never closes");
    };
    /** The substitutions of a here-document's body, which run too. */
    const runBody = (body) => {
      for (let j = 0; j < body.length; j += 1) {
        if (body[j] === "\\") j += 1;
        else if (body[j] === "`") stop("a backquote in a here-document");
        else if (body.startsWith("$(", j) && !body.startsWith("$((", j)) {
          const next = closing(body, j + 2, "(", ")");
          parse(body.slice(j + 2, next - 1), { inner: true });
          j = next - 1;
        } else if (body.startsWith("${", j) && /^\$\{[^}]*[`$]/.test(body.slice(j))) stop("an expansion inside ${…}");
      }
    };

    /**
     * One word from `i`: `{ values, glob, quoted, raw }`. Each value is built with a mark per
     * character, "u" for one the shell still reads (a brace, a wildcard, a tilde), "q" for the rest.
     */
    const word = () => {
      const from = i;
      let builds = [{ text: "", marks: "" }];
      let unknown = false;
      let quoted = false;
      let pattern = false;
      const push = (text, mark) => {
        spend(text.length * builds.length);
        for (const build of builds) {
          build.text += text;
          build.marks += mark.repeat(text.length);
        }
      };
      const pushValues = (values, inQuotes, matches = false) => {
        const kept = [];
        pattern ||= matches;
        for (const value of values) {
          // Unquoted, a value is split at its spaces and matched against files: not worked out here,
          // but for a loop's own pattern (a matched folder's name could end in a space, so not above one).
          if (value === null || (!inQuotes && (matches ? /\s|[*?\]].*\// : /[\s*?[\]]/).test(value))) unknown = true;
          else kept.push(value);
        }
        if (kept.length === 0) return;
        if (builds.length * kept.length > MAX_VALUES) stop("more values than it follows");
        spend(kept.reduce((sum, value) => sum + value.length, 0) * builds.length + builds.length * kept.length);
        builds = builds.flatMap((build) => kept.map((value) => ({ text: build.text + value, marks: build.marks + "q".repeat(value.length) })));
      };
      while (i < src.length) {
        const char = src[i];
        if (/[\s;&|<>()]/.test(char)) {
          // `name()` is a function; anything else right before a bracket is a pattern (`*(…)`, `@(…)`).
          if (char === "(" && i > from && src[i + 1] !== ")") stop("a pattern in brackets");
          break;
        }
        if (char === "\\") {
          if (src[i + 1] === "\n") i += 2;
          else {
            if (i + 1 >= src.length) stop("a backslash at the end");
            push(src[i + 1], "q");
            i += 2;
          }
        } else if (char === "'") {
          const close = src.indexOf("'", i + 1);
          if (close < 0) stop("a quote that never closes");
          push(src.slice(i + 1, close), "q");
          quoted = true;
          i = close + 1;
        } else if (char === '"' || (char === "$" && src[i + 1] === '"')) {
          i += char === '"' ? 1 : 2;
          quoted = true;
          // zsh keeps the `$` in front.
          if (char === "$") unknown = true;
          for (;;) {
            if (i >= src.length) stop("a quote that never closes");
            if (src[i] === '"') break;
            if (src[i] === "\\" && /["\\$`\n]/.test(src[i + 1] ?? "")) {
              if (src[i + 1] !== "\n") push(src[i + 1], "q");
              i += 2;
            } else if (src[i] === "`") {
              i = backticks(i + 1);
              unknown = true;
            } else if (src[i] === "$") {
              const found = expansion(i + 1);
              if (found === null) push("$", "q");
              else pushValues(found.values, true, found.pattern);
              i = found?.next ?? i + 1;
            } else {
              push(src[i], "q");
              i += 1;
            }
          }
          i += 1;
        } else if (char === "$" && src[i + 1] === "'") {
          const [text, next] = ansiString(src, i + 2);
          push(text, "q");
          quoted = true;
          i = next;
        } else if (char === "`") {
          i = backticks(i + 1);
          unknown = true;
        } else if (char === "$") {
          const found = expansion(i + 1);
          if (found === null) push("$", "q");
          else pushValues(found.values, false, found.pattern);
          i = found?.next ?? i + 1;
          // bash works out braces first: `$a{b,c}` is `$ab $ac`, and `{$a,b}c` has `$ac`.
          if (src[i - 1] !== "}" && src[i - 1] !== ")" && (src[i] === "{" || (/[,}]/.test(src[i] ?? "") && src.slice(from, i).includes("{")))) unknown = true;
        } else {
          push(char, "u");
          i += 1;
        }
      }
      spend(builds.reduce((sum, build) => sum + build.text.length * (1 + (build.text.match(/\{/g)?.length ?? 0)), 0));
      const spread = builds.flatMap(braces);
      if (spread.length > MAX_VALUES) stop("more values than it follows");
      spend(spread.reduce((sum, build) => sum + build.text.length * 4, 0));
      const live = (build, test) => [...build.marks].some((mark, at) => mark === "u" && test.test(build.text[at]));
      const values = spread.map((build) => (tilde(build) ? "~" : build.text));
      // An assignment's braces stay as they are in some places and not in others.
      const split = spread.length !== builds.length || spread.some((build, at) => build.text !== builds[at].text);
      const wild = spread.some((build) => live(build, /[*?[]/));
      // A quoted bracket is a character and a plain one begins a set: in one word, which is which isn't kept.
      if (wild && spread.some((build) => [...build.text].some((char, at) => (char === "[" || char === "]") && build.marks[at] !== "u"))) unknown = true;
      return { values: unknown ? [...values, null] : values, split, wild, glob: pattern || wild, quoted, raw: src.slice(from, i) };
    };

    while (i < src.length) {
      const char = src[i];
      if (char === "\\" && src[i + 1] === "\n") {
        i += 2;
        continue;
      }
      if (char === "\n") {
        end();
        certain = depth === 0 && !inner;
        i += 1;
        for (const doc of heredocs.splice(0)) {
          const lines = [];
          for (;;) {
            if (i >= src.length) {
              if (!doc.closed) stop("a here-document that never ends");
              break;
            }
            const stopAt = src.indexOf("\n", i);
            const line = src.slice(i, stopAt < 0 ? src.length : stopAt);
            i = stopAt < 0 ? src.length : stopAt + 1;
            const bare = doc.tabs ? line.replace(/^\t+/, "") : line;
            if (bare === doc.end) {
              doc.closed = true;
              break;
            }
            lines.push(bare);
          }
          const body = lines.join("\n");
          if (!doc.quoted) runBody(body);
          doc.command.text.push(doc.quoted || !/[$`\\]/.test(body) ? body : null);
        }
        continue;
      }
      if (/\s/.test(char)) {
        if (!/[ \t]/.test(char)) stop("white space the shells read differently");
        i += 1;
        continue;
      }
      if (char === "#") {
        while (i < src.length && src[i] !== "\n") i += 1;
        continue;
      }
      if (char === ";" || char === "&" || char === "|") {
        if (src.startsWith("&>", i)) {
          i += src.startsWith("&>>", i) ? 3 : 2;
          begin();
          expecting = "into";
          continue;
        }
        const twice = src[i + 1] === char;
        const pipe = char === "|" && !twice;
        if (pipe) certain = false;
        if (command !== null) command.piped = pipe;
        const fed = pipe;
        end();
        // After `&&` and `||` a command may not run; after `;` it does.
        certain = char === ";" && depth === 0 && !inner;
        i += twice || src.startsWith("|&", i) ? 2 : 1;
        if (fed) begin().fed = true;
        continue;
      }
      if (char === "(" || char === ")") {
        end();
        depth = Math.max(0, depth + (char === "(" ? 1 : -1));
        certain = false;
        i += 1;
        continue;
      }
      if (char === "<" || char === ">") {
        const op = /^(?:<<<|<<-|<<|<>|<&|<\(|<|>>|>&|>\||>\(|>!|>)/.exec(src.slice(i))[0];
        begin();
        if (op === "<(" || op === ">(") {
          const next = closing(src, i + 2, "(", ")");
          parse(src.slice(i + 2, next - 1), { inner: true });
          command.words.push({ values: ["/dev/null"], glob: false, quoted: true, raw: src.slice(i, next) });
          i = next;
          continue;
        }
        i += op.length;
        while (/[ \t]/.test(src[i] ?? "")) i += 1;
        if (op === "<<" || op === "<<-") {
          const end = word();
          if (end.values.length !== 1 || end.values[0] === null || end.raw === "") stop("a here-document's end it can't read");
          heredocs.push({ end: end.values[0], quoted: end.quoted || end.raw.includes("\\"), tabs: op === "<<-", command, closed: false });
        } else expecting = op === "<<<" ? "text" : op === "<&" || op === ">&" ? "descriptor" : "into";
        continue;
      }
      // `2>`: the number is the descriptor, not a word.
      const digits = /^\d+(?=[<>])/.exec(src.slice(i));
      if (digits !== null && !/\w/.test(src[i - 1] ?? " ")) {
        i += digits[0].length;
        continue;
      }
      const start = i;
      const found = word();
      if (i === start) stop("a character it can't place");
      if (expecting !== null) {
        if (expecting === "text") command.text.push(found.values.length === 1 ? found.values[0] : null);
        else if (expecting !== "descriptor" || !/^(?:\d+|-|\d+-)$/.test(found.values[0] ?? "")) command.into.push(found);
        expecting = null;
        continue;
      }
      const plain = found.raw === found.values[0] ? found.raw : null;
      if (atCommand && plain !== null) {
        if (BEFORE_COMMAND.has(plain)) {
          if (plain !== "!" && plain !== "time") depth += plain === "if" || plain === "while" || plain === "until" || plain === "{" ? 1 : 0;
          if (plain !== "{") certain = false;
          continue;
        }
        if (CLOSERS.has(plain)) {
          depth = Math.max(0, depth - 1);
          atCommand = false;
          begin();
          continue;
        }
        if (plain === "for" || plain === "select" || plain === "foreach") {
          const head = /^[ \t]+([A-Za-z_]\w*)[ \t]*(?:[\n;][ \t\n]*)?(in\b|(?=[;\n]))/.exec(src.slice(i));
          if (head === null) {
            if (/^[ \t]*\(\(/.test(src.slice(i))) {
              const at = src.indexOf("((", i) + 2;
              const next = closing(src, at, "(", ")");
              if (/[`$][({]|`/.test(src.slice(at, next))) stop("a command in arithmetic");
              for (const name of src.slice(at, next).match(/[A-Za-z_]\w*/g) ?? []) learn(name, ["0", null], false);
              i = src[next] === ")" ? next + 1 : next;
              depth += 1;
              continue;
            }
            stop("a loop it can't read");
          }
          begin();
          command.loop = head[1];
          i += head[0].length;
          atCommand = false;
          depth += 1;
          // The list is read as words of a command that runs nothing.
          command.list = true;
          continue;
        }
        if (plain === "case") {
          begin();
          command.list = true;
          depth += 1;
          atCommand = false;
          continue;
        }
        if (plain === "function" || plain === "repeat" || plain === "end") {
          atCommand = plain === "end";
          begin();
          if (plain !== "end") command.list = true;
          continue;
        }
      }
      if (atCommand) {
        const assignment = /^([A-Za-z_]\w*)(\+?)=/.exec(found.raw);
        if (assignment !== null) {
          begin();
          const skip = assignment[1].length + assignment[2].length + 1;
          if (src[i] === "(") {
            const next = closing(src, i + 1, "(", ")");
            parse(`: ${src.slice(i + 1, next - 1).replace(/\n/g, " ")}`, { inner: true });
            i = next;
            command.assigned.push([assignment[1], [null]]);
          } else command.assigned.push([assignment[1], assignment[2] === "+" || found.split ? [null] : found.values.map((value) => (value === null || value === "~" ? null : value.slice(skip)))]);
          continue;
        }
        if (/^[A-Za-z_]\w*\[/.test(found.raw)) stop("an array's item");
      }
      begin();
      atCommand = false;
      command.words.push(found);
    }
    end();
    if (heredocs.length > 0) stop("a here-document that never ends");
  }

  try {
    if (script.length > MAX_SCRIPT) stop("longer than it reads");
    if (/[\0\r]/.test(script)) stop("a character the shells read differently");
    for (let round = 0; ; round += 1) {
      spend(variables.size * 20);
      const before = [...variables].map(([name, { values }]) => [name, values.size].join()).join();
      commands = [];
      settled.clear();
      parse(script);
      if ([...variables].map(([name, { values }]) => [name, values.size].join()).join() === before) break;
      if (round >= 6) stop("variables that keep changing");
    }
    return { ok: true, commands };
  } catch (error) {
    // A RangeError: nested deeper than the stack.
    if (error instanceof Unreadable || error instanceof TooMuch || error instanceof RangeError) return { ok: false, why: error.message };
    throw error;
  }
}

/** A word with a home sign or a program sign the shell replaces (`~x`, `a=~x`, zsh's `=x`). */
function tilde({ text, marks }) {
  for (let at = 0; at < text.length; at += 1) {
    if (marks[at] !== "u") continue;
    if (text[at] === "~" && (at === 0 || (/[=:]/.test(text[at - 1]) && marks[at - 1] === "u"))) return true;
    if (text[at] === "=" && at === 0 && text.length > 1) return true;
  }
  return false;
}

/** `a{b,c}d` as its words, a range (`{1..3}`) as a wildcard; a brace that isn't one stays. */
function braces(build, _index, _all, from = 0) {
  const { text, marks } = build;
  for (let at = from; at < text.length; at += 1) {
    if (text[at] !== "{" || marks[at] !== "u") continue;
    let depth = 0;
    const cuts = [at];
    let close = -1;
    for (let j = at; j < text.length; j += 1) {
      if (marks[j] !== "u") continue;
      if (text[j] === "{") depth += 1;
      else if (text[j] === "}") {
        depth -= 1;
        if (depth === 0) {
          close = j;
          break;
        }
      } else if (text[j] === "," && depth === 1) cuts.push(j);
    }
    if (close < 0) continue;
    const join = (a, b) => ({ text: text.slice(0, at) + text.slice(a, b) + text.slice(close + 1), marks: marks.slice(0, at) + marks.slice(a, b) + marks.slice(close + 1) });
    if (cuts.length > 1) {
      const out = [...cuts, close].slice(1).flatMap((cut, index) => braces(join(cuts[index] + 1, cut), 0, null, at));
      if (out.length > MAX_VALUES) stop("more values than it follows");
      return out;
    }
    const inside = text.slice(at + 1, close);
    if (inside.includes("..")) {
      if (!/^-?[A-Za-z0-9]+\.\.-?[A-Za-z0-9]+(?:\.\.-?\d+)?$/.test(inside)) stop("a range it can't read");
      return [{ text: `${text.slice(0, at)}*${text.slice(close + 1)}`, marks: `${marks.slice(0, at)}u${marks.slice(close + 1)}` }].flatMap((each) => braces(each, 0, null, at + 1));
    }
  }
  return [build];
}
