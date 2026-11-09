#!/usr/bin/env node
// T3 is an internal abstraction (the user, 2026-10-16; docs/build/PLAN.md): no user-facing string
// names it. This scans the strings that can reach a user (string literals, template text and JSX
// text, never comments or identifiers) in bot-web, bot-ui and bot-kit (the UI and the copy it
// shows), the adapter (its errors become toasts), connectors-mcp (its host findings reach
// `openbots executor status` and the Connect apps page), the launcher (CLI output, its logs and the
// control API's problems and warnings, which readiness shows) and the scripts the README has a
// person run (CLI_SCRIPTS: setup, install-cli, dev and what they print through), and fails on `t3`
// as a word in any case, or `T3Code`/`T3 Code`, outside the command, file and package names that
// keep it (NAMES: `t3-pin.json`, `npm run t3:bump`, the `t3-code` MCP server, `vendor/t3code`,
// `OPEN_BOTS_T3_*`…). The CLI's dev hints say `npm run openbots --`, so `npm run t3` is no
// exception. Paths built at run time (the server's data dir) can't be seen here: the launcher's
// tests check its printed output (apps/openbots/test/cli.test.mjs). The same strings
// may not say the server's "thread" either (a chat, to a person; QA pass 2 B8): a sentence that
// does fails, and so does a label "Thread"; a string with no space is code (a key, an id, a route),
// and ids inside a sentence (THREAD_NAMES: `thread:<id>`, `/threads/`, `?thread=`) are fine.
// Part of `npm run check`.
//
//   node scripts/check-no-t3-copy.mjs          exit 1 and list each string, file:line
//
// A string that never reaches a user (a log line for the developer, a dev-only page, an
// identifier spelled as a string) carries `t3-copy-ok` (or `thread-copy-ok`) in a comment on its
// line or in a comment line right above it, with the reason; whole internal-only files are in
// INTERNAL_FILES (and THREAD_INTERNAL) below.
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The repo scripts a person runs from the README (`npm run setup`, `install-cli`, `dev`) and the
 * helpers whose messages they print: their output is CLI output too.
 */
export const CLI_SCRIPTS = ["scripts/setup.mjs", "scripts/install-cli.mjs", "scripts/dev.mjs", "scripts/check-lockstep.mjs"];

/** Where user-facing strings live (folders, or single files). */
export const SCANNED = ["apps/bot-web/src", "packages/bot-ui/src", "packages/bot-kit/src", "packages/t3-adapter/src", "packages/connectors-mcp/src", "apps/openbots/src", "apps/openbots/bin", ...CLI_SCRIPTS];

/**
 * Whole files no user sees (repo-relative), each with why. Keep it short: a single internal
 * string is marked where it is (`t3-copy-ok`), not by its file.
 */
export const INTERNAL_FILES = new Map([
  // Dev builds only (`/dev/chat-cases`): QA's page of synthetic shapes.
  ["apps/bot-web/src/features/chat/dev/chatCases.ts", "dev-only QA page"],
  ["apps/bot-web/src/features/chat/dev/ChatCasesPage.tsx", "dev-only QA page"],
  // Verbatim T3 copies (sync-ui.mjs): the AudioWorklet processor name, never shown.
  ["packages/bot-ui/src/voice/pcmWorklet.ts", "the worklet processor name"],
  ["packages/bot-ui/src/voice/browserPcmCapture.ts", "the worklet processor name"],
  // The T3 guard's route, tokens, HMAC labels and launcher log lines: read by the hook and the developer only.
  ["apps/openbots/src/control/t3Guard/api.mjs", "the T3 guard's route, tokens and logs"],
  ["apps/openbots/src/control/t3GuardHook.mjs", "the T3 guard hook's HMAC labels"],
]);

const SKIPPED_DIRS = new Set(["node_modules", "dist", ".vite-plus", ".turbo", ".tanstack", ".cache", "coverage", "fixtures"]);
const SOURCE = /\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/;
const TEST = /\.test\.|\.spec\.|[/\\]test[/\\]/;
const WORD = /\bt3\b|t3\s?code/i;

/**
 * Command, file and package names that keep the name as typed (never prose), taken out of a string
 * before WORD is tested. A string that is just `t3`, `t3code` or `t3-` is an id, the binary's name
 * or a path segment.
 */
export const NAMES = [
  /t3-pin\.json/g,
  /\bt3:bump\b/g,
  /\bt3-code\b/g,
  /\bOPEN_BOTS_T3_\w*/g,
  /\bt3-adapter(?::[\w:${}-]*)?/g,
  /@t3code\/t3(?:-[\w${}-]*)?/g,
  /\/\.well-known\/t3\//g,
  /(?:~\/|\/)?\.t3\b/g,
  /\bt3\.(?:exe|bin)\b/g,
  /\bt3\/package\.json\b/g,
  /--t3-settings\b/g,
  /\blauncher-t3-session\.json\b/g,
  /\bnpx t3\b/g,
  // The submodule's path and its upstream (setup prints where it checks the server out).
  /\bvendor\/t3code\b/g,
  /\bgithub\.com\/pingdotgg\/t3code(?:\.git)?/g,
  // T3's own env names (T3CODE_HOME…) and its live install's state dirs (t3code…).
  /\bT3CODE_\w*\*?/g,
  /\bt3code-[\w-]+/g,
  // T3's own theme id inside a CSS selector of a verbatim copy (bot-ui chat/ComposerBanner.tsx).
  /data-theme-id=t3-chat/g,
  // T3's readable light syntax theme's id, registered with @pierre/diffs (bot-ui lib/readableSyntaxTheme.ts, a verbatim copy): never shown.
  /\bt3-light\b/g,
];

/** JSX attributes no user reads (ids, classes, routes, test hooks): their values are code. */
const HIDDEN_ATTRIBUTE = /^(?:data-|testId$|className$|id$|key$|htmlFor$|href$|to$|rel$|target$|type$|role$|name$|src$|icon$|aria-hidden$)/;

/** Whether a string, as a user would read it, names T3. */
export function namesT3(text) {
  // A string that is only a name: an id, the binary, a path segment, a dir name's prefix.
  if (/^(?:t3|t3code|t3-)$/.test(text)) return false;
  return WORD.test(NAMES.reduce((rest, name) => rest.replace(name, ""), text));
}
const MARKER = /t3-copy-ok/;

/** @babel/parser from T3's workspace (pnpm's hoisted store): any `npm run setup` has it. */
function babelParser() {
  const anchor = path.join(REPO_ROOT, "vendor", "t3code", "node_modules", ".pnpm", "node_modules", "anchor.js");
  try {
    return createRequire(anchor)("@babel/parser");
  } catch {
    throw new Error("@babel/parser not found under vendor/t3code/node_modules: run `npm run setup`");
  }
}

/** The source files under `dir` (or `dir` itself, when it is one). */
function* files(dir) {
  if (SOURCE.test(dir) && fs.statSync(dir, { throwIfNoEntry: false })?.isFile()) {
    yield dir;
    return;
  }
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) yield* files(full);
    } else if (entry.isFile() && SOURCE.test(entry.name) && !TEST.test(full)) yield full;
  }
}

/** Expressions a string keeps its key's or attribute's meaning through. */
const LABEL_THROUGH = new Set(["ConditionalExpression", "LogicalExpression", "JSXExpressionContainer", "TSAsExpression", "TSSatisfiesExpression", "ParenthesizedExpression", "TemplateLiteral"]);
const propertyName = (key) => (key?.type === "Identifier" ? key.name : key?.type === "StringLiteral" ? key.value : null);

/** Every user-reachable text in a source: [{ line, text, kind, label }]. */
export function copyStrings(parser, source, file) {
  const typescript = /\.(?:tsx?|mts|cts)$/.test(file);
  const ast = parser.parse(source, {
    sourceType: "module",
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    errorRecovery: true,
    plugins: [...(typescript ? ["typescript"] : []), ...(/\.(?:tsx|jsx|mjs|js)$/.test(file) || !typescript ? ["jsx"] : [])],
  });
  const found = [];
  // `label`: the object key or JSX attribute a string is the value of (through `a ? "x" : "y"`,
  // `a || "x"`, `{…}`), or "children" for a JSX child: where a one-word string is still copy.
  const visit = (node, parentKey, label = null) => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child, parentKey, label);
      return;
    }
    if (typeof node.type !== "string") return;
    // Module specifiers and type positions are code, not copy.
    if ((node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration" || node.type === "ExportNamedDeclaration") && node.source) {
      for (const [key, value] of Object.entries(node)) if (key !== "source") visit(value, key);
      return;
    }
    if (node.type === "TSLiteralType" || node.type === "TSImportType") return;
    if (node.type === "JSXAttribute" && typeof node.name?.name === "string" && HIDDEN_ATTRIBUTE.test(node.name.name)) return;
    if (node.type === "StringLiteral" && parentKey !== "key") found.push({ line: node.loc.start.line, text: node.value, kind: "string", label });
    else if (node.type === "TemplateElement") found.push({ line: node.loc.start.line, text: node.value.cooked ?? node.value.raw, kind: "template", label });
    else if (node.type === "JSXText") found.push({ line: node.loc.start.line, text: node.value, kind: "jsx", label: "children" });
    // A template as a whole, each `${…}` read as "x" ("x runs · last x"): for words across its parts (the run guard).
    else if (node.type === "TemplateLiteral" && node.expressions.length > 0) found.push({ line: node.loc.start.line, text: node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join(" x "), kind: "template-whole", label });
    for (const [key, value] of Object.entries(node)) {
      if (key === "loc" || key === "start" || key === "end" || key === "extra" || key === "leadingComments" || key === "trailingComments" || key === "innerComments") continue;
      if (!value || typeof value !== "object") continue;
      let next = null;
      if (node.type === "ObjectProperty" && key === "value") next = propertyName(node.key);
      else if (node.type === "JSXAttribute" && key === "value") next = typeof node.name?.name === "string" ? node.name.name : null;
      else if ((node.type === "JSXElement" || node.type === "JSXFragment") && key === "children") next = "children";
      else if (LABEL_THROUGH.has(node.type) && key !== "test") next = label;
      visit(value, key, next);
    }
  };
  visit(ast.program, "program");
  // The source's comments (their lines and text): a marker counts only inside one, never in a string.
  Object.defineProperty(found, "comments", { value: (ast.comments ?? []).map((comment) => ({ start: comment.loc.start.line, end: comment.loc.end.line, text: comment.value })) });
  return found;
}

// ---- "thread" (QA post-MVP pass 2, B8) --------------------------------------------------------
// T3's "thread" is a chat to a person. Scanned in the same strings and places as T3's name (bot-web,
// bot-ui, bot-kit's copy, the adapter's refusal reasons, the launcher's CLI output and problems).

/**
 * Whole files or folders (a trailing `/`) whose "thread" no user reads, each with why: the
 * permissions check's harness talks to the model and to a contributor, in the server's own terms.
 */
export const THREAD_INTERNAL = new Map([["packages/t3-adapter/src/verify/", "verify:bots-permissions' harness: its prompt to the model and contributor output"]]);

/**
 * Identifiers that spell the word inside a sentence, taken out before it is tested: a server id
 * (`thread:<uuid>`), a route or API path (`/threads/…`), a query parameter (`?thread=`), an event or
 * kebab id (`thread.updated`, `thread-removed`, `data-thread`).
 */
// An id goes on after its colon (`thread:9f1c`); "the thread: it waits" is a sentence.
export const THREAD_NAMES = [/\bthread:[\w${}-][\w:${}-]*/g, /\/threads?\b\/?/g, /[?&]thread=/g, /\bthreads?[.-]\w+/g, /-threads?\b/g];
const THREAD_WORD = /\bthreads?\b/i;

/** Keys and attributes whose value a person reads, even as one lowercase word (an aria-label, a label CSS capitalizes). */
export const COPY_CONTEXT = /^(?:aria-(?:label|description|roledescription|placeholder|valuetext)|ariaLabel|title|placeholder|alt|label|text|description|heading|subtitle|summary|message|hint|tooltip|caption|detail|body|error|reason|word|note|children)$/;

/**
 * Whether a string, as a user would read it, says "thread". A string with no space is code (a
 * key, an id, an icon, a route) unless it is a capitalized label ("Thread") or the value of a key
 * or attribute a person reads (`label: "threads"`, `aria-label="thread"`); JSX text is always copy.
 */
export function namesThread(text, kind = "string", context = null) {
  // Its parts are checked one by one (a whole template is for the run guard).
  if (kind === "template-whole") return false;
  // Untrimmed: a template's " threads" (after `${count}`) is a sentence's end, not an id.
  if (kind !== "jsx" && !/\s/.test(text)) return /^Threads?\b/.test(text) || (context !== null && COPY_CONTEXT.test(context) && /^threads?\b/i.test(text));
  return THREAD_WORD.test(THREAD_NAMES.reduce((rest, name) => rest.replace(name, ""), text));
}
const THREAD_MARKER = /thread-copy-ok/;

const isInternal = (internal, relative) => internal.has(relative) || [...internal.keys()].some((entry) => entry.endsWith("/") && relative.startsWith(entry));

/** The user-reachable strings `matches` flags that no marker excuses: [{ file, line, text }] (repo-relative files). */
function scanCopy({ root, scanned, internal, quick, matches, marker }) {
  const parser = babelParser();
  const out = [];
  for (const dir of scanned) {
    for (const file of files(path.join(root, dir))) {
      const relative = path.relative(root, file).split(path.sep).join("/");
      if (isInternal(internal, relative)) continue;
      const source = fs.readFileSync(file, "utf8");
      if (!quick.test(source)) continue;
      const lines = source.split("\n");
      const strings = copyStrings(parser, source, file);
      // Lines a marked comment covers (round-4 review: a marker inside a string excuses nothing).
      const marked = new Set();
      for (const comment of strings.comments ?? []) if (marker.test(comment.text)) for (let at = comment.start; at <= comment.end; at += 1) marked.add(at);
      for (const { line, text, kind, label } of strings) {
        if (!matches(text, kind, label)) continue;
        // The marker in a comment on the string's line, or in a comment line right above it.
        const above = lines[line - 2] ?? "";
        if (marked.has(line) || (marked.has(line - 1) && /^\s*(?:\/\/|\/\*|\*)/.test(above))) continue;
        out.push({ file: relative, line, text: text.replace(/\s+/g, " ").trim().slice(0, 160) });
      }
    }
  }
  return out;
}

/** Every user-facing string naming T3: [{ file, line, text }] (repo-relative files). */
export function findT3Copy({ root = REPO_ROOT, scanned = SCANNED, internal = INTERNAL_FILES } = {}) {
  return scanCopy({ root, scanned, internal, quick: /t3/i, matches: (text, kind) => kind !== "template-whole" && namesT3(text), marker: MARKER });
}

/** Every user-facing string saying "thread": [{ file, line, text }] (repo-relative files). */
export function findThreadCopy({ root = REPO_ROOT, scanned = SCANNED, internal = new Map([...INTERNAL_FILES, ...THREAD_INTERNAL]) } = {}) {
  return scanCopy({ root, scanned, internal, quick: /thread/i, matches: namesThread, marker: THREAD_MARKER });
}

// ---- "seat" (v0.5 QA): a room's internal word for a Bot's place in it; to a person it is the Bot
// (or "a Bot's place in the room"). The same rules as "thread": a string with no space is code, and
// one no user sees carries `seat-copy-ok` with why.
const SEAT_WORD = /\bseats?\b/i;

/** Whether a string, as a user would read it, says "seat". */
export function namesSeat(text, kind = "string", context = null) {
  if (kind === "template-whole") return false;
  if (kind !== "jsx" && !/\s/.test(text)) return /^Seats?\b/.test(text) || (context !== null && COPY_CONTEXT.test(context) && /^seats?\b/i.test(text));
  return SEAT_WORD.test(text);
}
const SEAT_MARKER = /seat-copy-ok/;

/** Every user-facing string saying "seat": [{ file, line, text }] (repo-relative files). */
export function findSeatCopy({ root = REPO_ROOT, scanned = SCANNED, internal = INTERNAL_FILES } = {}) {
  return scanCopy({ root, scanned, internal, quick: /seat/i, matches: namesSeat, marker: SEAT_MARKER });
}

// ---- "run" (QA v0.2, C1; PLAN copy decision) ----------------------------------------------------
// "run" is a routine's word ("Run now", "5 runs" of a routine), never a Bot's turn: in bot-web and
// bot-ui copy, "the run" and a count of runs ("11 runs · …") are flagged unless the copy is about a
// routine (it says "routine", or it is a routine screen below) or carries `run-copy-ok`.

/** Where the run guard reads: the app's and its primitives' copy. */
export const RUN_SCANNED = ["apps/bot-web/src", "packages/bot-ui/src"];

/** Screens that are all about routines, with why: their "runs" are a routine's. */
export const RUN_ROUTINE_FILES = new Map([
  ["apps/bot-web/src/features/details/RoutineDialog.tsx", "the routine form"],
  ["apps/bot-web/src/features/details/RoutinesSection.tsx", "the Routines section"],
  ["apps/bot-web/src/features/details/RoutineNotices.tsx", "a routine's missed and failed runs"],
  ["apps/bot-web/src/features/chat/ProposalRow.tsx", "a routine proposal"],
  ["packages/bot-ui/src/chat/ProposalCard.tsx", "a routine proposal"],
]);

/** "the run" (or "the current run"…), "this run", "a run", "runs ·", or a count of runs ("x runs" where `${count}` stood). */
const RUN_WORD = /\b(?:the (?:current |last |latest |next |whole )?|this |a )runs?\b|\bruns ·|\b1 run ·|\b(?:x|\d+) runs?\b/i;

/** Whether copy calls a Bot's turn a run (copy about a routine may). */
export function namesRun(text) {
  const flat = text.replace(/\s+/g, " ");
  return RUN_WORD.test(flat) && !/routine/i.test(flat);
}
const RUN_MARKER = /run-copy-ok/;

/** Every user-facing bot-web or bot-ui string calling a Bot's turn a run: [{ file, line, text }]. */
export function findRunCopy({ root = REPO_ROOT, scanned = RUN_SCANNED, internal = new Map([...INTERNAL_FILES, ...RUN_ROUTINE_FILES]) } = {}) {
  return scanCopy({ root, scanned, internal, quick: /\bruns?\b/i, matches: (text) => namesRun(text), marker: RUN_MARKER });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const t3 = findT3Copy();
  const thread = findThreadCopy();
  const run = findRunCopy();
  const seat = findSeatCopy();
  if (t3.length > 0) {
    process.stderr.write(`User-facing strings name T3 (an internal abstraction: say "the server", "OpenBots" or "the Bots runtime"; mark a string no user sees with a \`t3-copy-ok: why\` comment):\n`);
    for (const entry of t3) process.stderr.write(`  ${entry.file}:${entry.line}  ${entry.text}\n`);
  }
  if (thread.length > 0) {
    process.stderr.write(`User-facing strings say "thread" (the server's word: say "chat"; mark a string no user sees, or another app's own thread, with a \`thread-copy-ok: why\` comment):\n`);
    for (const entry of thread) process.stderr.write(`  ${entry.file}:${entry.line}  ${entry.text}\n`);
  }
  if (run.length > 0) {
    process.stderr.write(`User-facing strings call a Bot's turn a run ("run" is a routine's word: say "reply" or "the Bot"; mark routine copy with a \`run-copy-ok: why\` comment):\n`);
    for (const entry of run) process.stderr.write(`  ${entry.file}:${entry.line}  ${entry.text}\n`);
  }
  if (seat.length > 0) {
    process.stderr.write(`User-facing strings say "seat" (a room's internal word: say the Bot, or "a Bot's place in the room"; mark a string no user sees with a \`seat-copy-ok: why\` comment):\n`);
    for (const entry of seat) process.stderr.write(`  ${entry.file}:${entry.line}  ${entry.text}\n`);
  }
  if (t3.length > 0 || thread.length > 0 || run.length > 0 || seat.length > 0) process.exit(1);
  process.stdout.write("no user-facing T3, thread, seat or a Bot's run\n");
}
