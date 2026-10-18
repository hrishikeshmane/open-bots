/**
 * Whether a shell command, as a Codex Bot's approval card shows it, would write files (FI-11).
 * Codex Bots' shell runs in Codex's read-only sandbox, so such a command fails ("read-only file
 * system") and the Bot should make the change with a patch instead (its own approval card). A
 * heuristic for an informational note only: it never decides what may run (the gate does), and a
 * miss just means no note. Pure.
 *
 * What counts: an output redirection to a file (`>`, `>>`, `>|`, `&>`, `>&file`, `<>`; not to
 * /dev/null or another descriptor), and a command that changes files (mv, cp, rm, mkdir, touch,
 * tee with a file, `sed -i`, `dd of=`, `find -delete`…), also behind `sh -c '…'`, `env`, `sudo`,
 * `xargs` and the like. Quotes, escapes, comments and heredoc bodies are skipped.
 */

/** The card's note for such a command. */
export const CODEX_READ_ONLY_SHELL_NOTE =
  "This command looks like it changes files, which Codex Bots' read-only shell can't do, so it will likely fail. Codex Bots change files with patches, which ask you separately.";

const WRITERS = new Set(["mv", "cp", "rm", "rmdir", "mkdir", "touch", "ln", "chmod", "chown", "chgrp", "truncate", "install", "unlink", "shred", "mkfifo", "mknod", "rsync", "mktemp"]);
/** Commands that run the next word as the command (their own options skipped). */
const WRAPPERS = new Set(["sudo", "env", "command", "builtin", "exec", "nice", "nohup", "time", "stdbuf", "ionice", "xargs", "doas"]);
/** Wrappers whose first operand is theirs, not the command's (`timeout 5 rm x`). */
const WRAPPERS_WITH_OPERAND = new Set(["timeout"]);
/** Reserved words before a command (`if rm x; then …`, `! rm x`). */
const LEADING_WORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "}", "fi", "done"]);
const NON_FILE = /^\/dev\/(?:null|stdout|stderr|tty|fd\/\d+)$/;
const SHELL = /^(?:ba|z|da|k|fi|c|tc)?sh$/;
const MAX_COMMAND = 64 * 1024;
const MAX_DEPTH = 3;

type Token = { readonly kind: "word"; readonly text: string } | { readonly kind: "op"; readonly text: string };

const basename = (word: string) => word.slice(word.lastIndexOf("/") + 1);

/** Words and operators of a shell script, roughly as a POSIX shell splits them (no expansion). */
function tokenize(script: string): Token[] {
  const tokens: Token[] = [];
  const heredocs: Array<{ readonly delimiter: string; readonly strip: boolean }> = [];
  let heredocNext: boolean | null = null;
  let word = "";
  let inWord = false;
  const endWord = () => {
    if (inWord) {
      tokens.push({ kind: "word", text: word });
      if (heredocNext !== null) {
        heredocs.push({ delimiter: word, strip: heredocNext });
        heredocNext = null;
      }
    }
    word = "";
    inWord = false;
  };
  const op = (text: string) => {
    endWord();
    tokens.push({ kind: "op", text });
  };
  let i = 0;
  while (i < script.length) {
    const c = script[i]!;
    if (c === "\\") {
      if (script[i + 1] !== "\n") {
        word += script[i + 1] ?? "";
        inWord = true;
      }
      i += 2;
    } else if (c === "'") {
      const end = script.indexOf("'", i + 1);
      const stop = end === -1 ? script.length : end;
      word += script.slice(i + 1, stop);
      inWord = true;
      i = stop + 1;
    } else if (c === '"') {
      let j = i + 1;
      while (j < script.length && script[j] !== '"') {
        if (script[j] === "\\" && j + 1 < script.length) {
          word += script[j + 1];
          j += 2;
        } else {
          word += script[j];
          j += 1;
        }
      }
      inWord = true;
      i = j + 1;
    } else if (c === "#" && !inWord) {
      const newline = script.indexOf("\n", i);
      i = newline === -1 ? script.length : newline;
    } else if (c === " " || c === "\t" || c === "\r") {
      endWord();
      i += 1;
    } else if (c === "\n") {
      op(";");
      i += 1;
      // Heredoc bodies are text, not commands: skip each up to its delimiter line.
      while (heredocs.length > 0) {
        const doc = heredocs.shift()!;
        while (i < script.length) {
          const newline = script.indexOf("\n", i);
          const line = script.slice(i, newline === -1 ? script.length : newline);
          i = newline === -1 ? script.length : newline + 1;
          if ((doc.strip ? line.replace(/^\t+/, "") : line) === doc.delimiter) break;
        }
      }
    } else if (c === ">" || c === "<") {
      // `2>`, `1>>`: a word of digits right before is the descriptor.
      const fd = inWord && /^\d+$/.test(word) ? word : "";
      if (fd !== "") {
        word = "";
        inWord = false;
      } else endWord();
      let text: string = c;
      let j = i + 1;
      if (c === ">") {
        if (script[j] === ">" || script[j] === "|") text += script[j++];
        if (script[j] === "&") text += script[j++];
      } else if (script[j] === "<") {
        text += script[j++];
        if (script[j] === "-" || script[j] === "<") text += script[j++];
      } else if (script[j] === ">" || script[j] === "&") text += script[j++];
      tokens.push({ kind: "op", text: `${fd}${text}` });
      if (text === "<<" || text === "<<-") heredocNext = text === "<<-";
      i = j;
    } else if (c === "&") {
      if (script[i + 1] === ">") {
        const append = script[i + 2] === ">";
        op(append ? "&>>" : "&>");
        i += append ? 3 : 2;
      } else {
        op(script[i + 1] === "&" ? "&&" : "&");
        i += script[i + 1] === "&" ? 2 : 1;
      }
    } else if (c === "|") {
      op(script[i + 1] === "|" ? "||" : "|");
      i += script[i + 1] === "|" || script[i + 1] === "&" ? 2 : 1;
    } else if (c === ";" || c === "(" || c === ")" || c === "`") {
      op(";");
      i += 1;
    } else if (c === "$" && script[i + 1] === "(") {
      // A command substitution: its commands count too.
      op(";");
      i += 2;
    } else {
      word += c;
      inWord = true;
      i += 1;
    }
  }
  endWord();
  return tokens;
}

/** One simple command's words: does running it change files? */
function commandWrites(words: ReadonlyArray<string>, depth: number): boolean {
  let at = 0;
  while (at < words.length) {
    const word = words[at]!;
    const name = basename(word);
    if (LEADING_WORDS.has(word) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) at += 1;
    else if (WRAPPERS.has(name) || WRAPPERS_WITH_OPERAND.has(name)) {
      at += 1;
      while (at < words.length && words[at]!.startsWith("-")) at += 1;
      if (WRAPPERS_WITH_OPERAND.has(name)) at += 1;
    } else break;
  }
  const first = words[at];
  if (first === undefined) return false;
  const name = basename(first);
  const args = words.slice(at + 1);
  if (WRITERS.has(name)) return !args.includes("--help") && !args.includes("--version");
  switch (name) {
    case "tee":
      return args.some((arg) => !arg.startsWith("-") && !NON_FILE.test(arg));
    case "sed":
      // `-i`, `-ni`, `-i.bak`, `--in-place` (short flags that take no argument may come first).
      return args.some((arg) => /^-[nrEsuz]*i/.test(arg) || arg.startsWith("--in-place"));
    case "perl":
      // `-i`, `-pi`, `-i.bak` (not `-Mstrict`: a module name may hold an "i").
      return args.some((arg) => /^-[pnlawsTtWX0-9]*i/.test(arg));
    case "dd":
      return args.some((arg) => arg.startsWith("of=") && !NON_FILE.test(arg.slice(3)));
    case "find": {
      if (args.includes("-delete")) return true;
      const exec = args.findIndex((arg) => arg === "-exec" || arg === "-execdir" || arg === "-ok" || arg === "-okdir");
      if (exec === -1) return false;
      const rest = args.slice(exec + 1);
      const end = rest.findIndex((arg) => arg === ";" || arg === "+");
      return depth < MAX_DEPTH && commandWrites(end === -1 ? rest : rest.slice(0, end), depth + 1);
    }
    default:
      break;
  }
  if (SHELL.test(name) && depth < MAX_DEPTH) {
    const flag = args.findIndex((arg) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(arg));
    const script = flag === -1 ? undefined : args[flag + 1];
    if (script !== undefined) return scriptWrites(script, depth + 1);
  }
  return false;
}

function scriptWrites(script: string, depth: number): boolean {
  const tokens = tokenize(script);
  let words: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.kind === "word") {
      words.push(token.text);
      continue;
    }
    const next = tokens[index + 1];
    const target = next?.kind === "word" ? next.text : null;
    if (/^\d*(?:>|>>|>\||<>)$/.test(token.text) || token.text === "&>" || token.text === "&>>") {
      if (target !== null) {
        index += 1;
        if (!NON_FILE.test(target)) return true;
      }
    } else if (/^\d*>&$/.test(token.text)) {
      // `2>&1`, `>&2`, `>&-` duplicate or close a descriptor; `>&file` writes the file.
      if (target !== null) {
        index += 1;
        if (!/^(?:\d+|-)$/.test(target) && !NON_FILE.test(target)) return true;
      }
    } else if (/^\d*(?:<|<<|<<-|<<<|<&)$/.test(token.text)) {
      if (target !== null) index += 1;
    } else {
      if (commandWrites(words, depth)) return true;
      words = [];
    }
  }
  return commandWrites(words, depth);
}

/** Would this command (as shown on the card, `/bin/zsh -c '…'` included) change files? */
export function shellCommandWrites(command: string): boolean {
  return scriptWrites(command.slice(0, MAX_COMMAND), 0);
}
