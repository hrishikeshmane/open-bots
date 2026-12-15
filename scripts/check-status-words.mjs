#!/usr/bin/env node
// Status words (apps/openbots/src/statusWords.mjs, research 28 §5 item 6): every failure the owner
// can hit says one stable word and its next step, and docs/guide/troubleshooting.md "Status words"
// is the ONE table of them. This fails when
//   - a word the launcher's code uses (a `die(…, "WORD")`, `wordOf(…, "WORD")`, `new
//     StatusError("WORD", …)`, a `word: "WORD"` field) isn't in STATUS_WORDS,
//   - a `die()` in the launcher's CLI has no word,
//   - the guide's table differs from STATUS_WORDS (the same words, in order, with the same next step),
//   - a row of the guide's table says nothing under "What happened".
// Part of `npm run check`.
//
//   node scripts/check-status-words.mjs     exit 1 and list each problem
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const GUIDE = "docs/guide/troubleshooting.md";
/** Where the launcher's failures come from (its tests aside), and other scripts that print words. */
export const SCANNED = ["apps/openbots/bin", "apps/openbots/src"];
/** Scripts that print a status word themselves (`WORD: …` as a message's start, or a `code: "WORD"`). */
export const EXTRA_FILES = ["scripts/scan-private.mjs", "apps/openbots/src/control/awayDecline.mjs"];
const SOURCE = /\.(?:mjs|js|ts)$/u;
const WORD = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[A-Z]{4,}$/u;

/** @babel/parser from T3's workspace (pnpm's hoisted store), as check-no-t3-copy.mjs finds it. */
function babel(root) {
  const anchor = path.join(root, "vendor", "t3code", "node_modules", ".pnpm", "node_modules", "anchor.js");
  try {
    return createRequire(anchor)("@babel/parser");
  } catch {
    throw new Error("@babel/parser not found under vendor/t3code/node_modules: run `npm run setup`");
  }
}

function* files(root, rel) {
  const full = path.join(root, rel);
  const stat = fs.statSync(full, { throwIfNoEntry: false });
  if (!stat) return;
  if (stat.isFile()) {
    if (SOURCE.test(rel)) yield rel;
    return;
  }
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    yield* files(root, `${rel}/${entry.name}`);
  }
}

/** Every node of an AST, depth first. */
function* nodes(node) {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) yield* nodes(item);
    return;
  }
  if (typeof node.type === "string") yield node;
  for (const [key, value] of Object.entries(node)) {
    if (key !== "loc" && key !== "start" && key !== "end" && value && typeof value === "object") yield* nodes(value);
  }
}

const literals = (node) => [...nodes(node)].filter((child) => child.type === "StringLiteral").map((child) => child.value);
const calleeName = (callee) => (callee?.type === "Identifier" ? callee.name : callee?.type === "MemberExpression" && callee.property?.type === "Identifier" ? callee.property.name : null);

/** `{ used: [{ word, file, line }], unworded: [{ file, line }] }` for one source. */
export function wordsIn(parser, source, file, { prefixes = false } = {}) {
  const ast = parser.parse(source, { sourceType: "module", allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, plugins: file.endsWith(".ts") ? ["typescript"] : [] });
  const used = [];
  const unworded = [];
  const at = (node) => node.loc?.start.line ?? 0;
  for (const node of nodes(ast.program)) {
    if (node.type === "CallExpression" || node.type === "NewExpression") {
      const name = calleeName(node.callee);
      if (name === "die" && node.type === "CallExpression") {
        const word = node.arguments[1];
        const named = word ? literals(word).filter((value) => WORD.test(value)) : [];
        const computed = word?.type === "CallExpression" && ["wordOf", "httpWord", "knownWord"].includes(calleeName(word.callee));
        // A word carried in a field (`refusal.word`): its `word: "…"` literal is checked where it is made.
        const carried = word?.type === "MemberExpression" && word.property?.name === "word";
        if (named.length === 0 && !computed && !carried && word?.type !== "Identifier") unworded.push({ file, line: at(node) });
        for (const value of named) used.push({ word: value, file, line: at(node) });
      } else if (name === "wordOf" && node.arguments[1]?.type === "StringLiteral") {
        used.push({ word: node.arguments[1].value, file, line: at(node) });
      } else if (name === "StatusError" && node.arguments[0]?.type === "StringLiteral") {
        used.push({ word: node.arguments[0].value, file, line: at(node) });
      }
    } else if (node.type === "ObjectProperty" && !node.computed && (node.key?.name === "word" || node.key?.value === "word" || (prefixes && node.key?.name === "code")) && node.value?.type === "StringLiteral") {
      used.push({ word: node.value.value, file, line: at(node) });
    } else if (prefixes && (node.type === "StringLiteral" || node.type === "TemplateLiteral")) {
      const text = node.type === "StringLiteral" ? node.value : (node.quasis[0]?.value.cooked ?? "");
      const prefix = /^([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+): /u.exec(text)?.[1];
      if (prefix) used.push({ word: prefix, file, line: at(node) });
    }
  }
  const seen = new Set();
  return { used: used.filter((entry) => !seen.has(`${entry.word}:${entry.line}`) && seen.add(`${entry.word}:${entry.line}`)), unworded };
}

/** The guide's table (Word | What happened | What to do next): `[{ word, happened, next }]`, in order. */
export function guideTable(text) {
  const section = text.split(/^## /mu).find((part) => part.startsWith("Status words"));
  if (section === undefined) return [];
  return [...section.matchAll(/^\| `([A-Z0-9_]+)` \|(.*?)\| (.+?) \|$/gmu)].map((match) => ({ word: match[1], happened: match[2].trim(), next: match[3] }));
}

export async function checkStatusWords({ root = REPO_ROOT, scanned = SCANNED, extra = EXTRA_FILES } = {}) {
  const { STATUS_WORDS, CODE_WORDS, STATUS_HTTP } = await import(pathToFileURL(path.join(root, "apps", "openbots", "src", "statusWords.mjs")).href);
  const problems = [];
  const parser = babel(REPO_ROOT);
  for (const rel of [...scanned.flatMap((dir) => [...files(root, dir)]), ...extra.filter((rel) => fs.existsSync(path.join(root, rel)))]) {
    if (/\.test\./u.test(rel)) continue;
    const { used, unworded } = wordsIn(parser, fs.readFileSync(path.join(root, rel), "utf8"), rel, { prefixes: extra.includes(rel) });
    for (const entry of used) if (!Object.hasOwn(STATUS_WORDS, entry.word)) problems.push(`${entry.file}:${entry.line}: ${entry.word} is not a status word (add it to statusWords.mjs and ${GUIDE})`);
    for (const entry of unworded) problems.push(`${entry.file}:${entry.line}: die() without a status word`);
  }
  for (const word of [...Object.values(CODE_WORDS ?? {}), ...Object.values(STATUS_HTTP ?? {})]) {
    if (!Object.hasOwn(STATUS_WORDS, word)) problems.push(`statusWords.mjs: ${word} (an HTTP or code mapping) is not a status word`);
  }
  const table = guideTable(fs.readFileSync(path.join(root, GUIDE), "utf8"));
  const expected = Object.entries(STATUS_WORDS).map(([word, next]) => ({ word, next }));
  const listed = new Map(table.map((row) => [row.word, row.next]));
  for (const { word, next } of expected) {
    if (!listed.has(word)) problems.push(`${GUIDE}: ${word} is missing from the Status words table`);
    else if (listed.get(word) !== next) problems.push(`${GUIDE}: ${word}'s next step differs from statusWords.mjs`);
  }
  for (const { word, happened } of table) {
    if (!Object.hasOwn(STATUS_WORDS, word)) problems.push(`${GUIDE}: ${word} is in the table but not in statusWords.mjs`);
    if (happened === "") problems.push(`${GUIDE}: ${word} doesn't say what happened`);
  }
  if (problems.length === 0 && table.map((row) => row.word).join() !== expected.map((row) => row.word).join()) problems.push(`${GUIDE}: the Status words table isn't in statusWords.mjs's order`);
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problems = await checkStatusWords();
  if (problems.length > 0) {
    process.stderr.write(`status words:\n${problems.map((line) => `  ${line}`).join("\n")}\n`);
    process.exit(1);
  }
  process.stdout.write("status words: every word in the code is in the guide's table\n");
}
