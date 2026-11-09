#!/usr/bin/env node
// Checks that a rewrite of AGENTS.md dropped nothing: every heading, inline code span, code-block
// line, bold term, file path and sentence of the OLD AGENTS.md must still appear somewhere in the
// new AGENTS.md or docs/dev/**/*.md. Matching ignores markdown markup, line wrapping and letter
// case, so a fact may move to another file, or from a table cell to a heading, and still count.
//
//   node docs/dev/check-coverage.mjs [--old <file> | --old <rev>:AGENTS.md] [--list]
//
// `--old` defaults to 23bf84d:AGENTS.md, the last long AGENTS.md (the one the retired list below
// is checked against), so the check means the same before and after the short one is committed.
// Use it on a branch that still edits the long AGENTS.md:
// `--old <that branch>:AGENTS.md` lists what the branch adds that the docs here lack.
// Exit 1 when anything is missing. `--list` prints every missing sentence, not only the first 40.
//
// A fact that no longer holds as written is retired in docs/dev/coverage-retired.txt: one `<kind>: <text>` line
// each, as this check prints it, under a `#` line saying what changed and where the truth lives now.
// Retired facts are not reported. A retired line that is no fact of the old file fails the check, so
// the list can't outlive what it retires.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { values } = parseArgs({ options: { old: { type: "string", default: "23bf84d:AGENTS.md" }, list: { type: "boolean", default: false } } });

const readOld = (spec) => (fs.existsSync(spec) ? fs.readFileSync(spec, "utf8") : execFileSync("git", ["-C", REPO, "show", spec], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));

function markdownFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return markdownFiles(full);
    return entry.name.endsWith(".md") ? [full] : [];
  });
}

const squash = (text) => text.replace(/\\\|/g, "|").replace(/\s+/g, " ").trim().toLowerCase();

/** Markdown down to its words: no heading marks, list markers, bold markers, link targets or quotes; each table cell its own block. */
function plain(markdown) {
  return markdown
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s*#{1,6}\s+/, "")
        .replace(/^\s*(?:[-*]|\d+\.)\s+/, "")
        .replace(/^\s*\|\s*-{3}.*$/, "")
        .replace(/(?<!\\)\|/g, (pipe, at, row) => (row.trimStart().startsWith("|") ? "\n\n" : pipe))
        .replace(/\*\*/g, "")
        .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
        .replace(/"/g, ""),
    )
    .join("\n");
}

/** The facts a document states, each as the text that must survive. */
function facts(markdown) {
  const out = { heading: new Set(), code: new Set(), block: new Set(), bold: new Set(), path: new Set(), sentence: new Set() };
  const prose = [];
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      if (line.trim() !== "") out.block.add(squash(line));
      continue;
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    if (heading) out.heading.add(squash(heading[1].replace(/\*\*/g, "")));
    prose.push(line);
  }
  const text = prose.join("\n");
  for (const [, span] of text.matchAll(/`([^`]+)`/g)) out.code.add(squash(span));
  // Code spans hide behind placeholders first: a `*` inside one (`@t3tools/*`) is not a bold marker.
  const spans = [];
  const masked = text.replace(/`[^`]+`/g, (span) => `\u0000${spans.push(span) - 1}\u0000`);
  for (const [, term] of masked.matchAll(/\*\*([^*]+?)\*\*/g)) {
    out.bold.add(squash(term.replace(/\u0000(\d+)\u0000/g, (_, n) => spans[Number(n)])).replace(/[:.]$/, ""));
  }
  const bare = text.replace(/`[^`]+`/g, " ");
  for (const [found] of bare.matchAll(/(?:[\w.<>-]+\/)+[\w.<>-]*\w|[\w-]+\.(?:md|mjs|ts|tsx|json|ya?ml|html|css|png|toml)\b(?: §\d+[a-z]?)?/g)) out.path.add(squash(found));
  // A bullet's or paragraph's bold label is checked as a bold term; the sentences after it stand alone.
  const unlabelled = text.replace(/(^|\n[ \t]*\n|\n[ \t]*-[ \t]+)\*\*[^*\n]+\*\*:?/g, "$1");
  const blocks = plain(unlabelled).split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/);
  for (const block of blocks) {
    for (const piece of squash(block).split(/(?<=[.;!?])\s+(?=\S)/)) {
      if (piece.split(" ").length >= 4) out.sentence.add(piece);
    }
  }
  return out;
}

const oldText = readOld(values.old);
const newFiles = [path.join(REPO, "AGENTS.md"), ...markdownFiles(path.join(REPO, "docs", "dev"))];
const newRaw = newFiles.map((file) => fs.readFileSync(file, "utf8")).join("\n\n");
const corpus = squash(plain(newRaw));
const corpusRaw = squash(newRaw);
const present = (needle) => corpus.includes(needle) || corpusRaw.includes(needle);

const old = facts(oldText);
const retiredFile = path.join(REPO, "docs", "dev", "coverage-retired.txt");
const retiredLines = fs.existsSync(retiredFile) ? fs.readFileSync(retiredFile, "utf8").split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#")) : [];
const retired = new Set(retiredLines.map(squash));
const oldFacts = new Set(Object.entries(old).flatMap(([kind, items]) => [...items].map((item) => `${kind}: ${item}`)));
const stale = [...retired].filter((line) => !oldFacts.has(line));
const report = [];
let missingTotal = 0;
for (const [kind, items] of Object.entries(old)) {
  const absent = [...items].filter((item) => !present(item));
  const missing = absent.filter((item) => !retired.has(`${kind}: ${item}`));
  missingTotal += missing.length;
  report.push({ kind, total: items.size, missing, retired: absent.length - missing.length });
}

console.log(`old: ${values.old} (${oldText.split("\n").length} lines); new: AGENTS.md + docs/dev (${newFiles.length} files, ${newRaw.split("\n").length} lines)`);
for (const { kind, total, missing, retired: gone } of report) {
  console.log(`${kind.padEnd(8)} ${String(total - missing.length - gone).padStart(5)} of ${String(total).padStart(5)} present${gone > 0 ? `, ${gone} retired` : ""}${missing.length > 0 ? `, ${missing.length} missing` : ""}`);
}
for (const { kind, missing } of report) {
  const shown = values.list || kind !== "sentence" ? missing : missing.slice(0, 40);
  for (const item of shown) console.log(`  missing ${kind}: ${item}`);
  if (shown.length < missing.length) console.log(`  … ${missing.length - shown.length} more (--list)`);
}
for (const line of stale) console.log(`  stale retired line (no fact of ${values.old}): ${line}`);
const staleNote = stale.length > 0 ? `, ${stale.length} stale lines in docs/dev/coverage-retired.txt` : "";
console.log(missingTotal + stale.length === 0 ? "coverage: nothing missing" : `coverage: ${missingTotal} missing${staleNote}`);
process.exit(missingTotal + stale.length === 0 ? 0 : 1);
