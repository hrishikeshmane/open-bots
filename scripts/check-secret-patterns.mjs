#!/usr/bin/env node
// Every credential pattern lives in ONE place, bot-kit `secrets` (packages/bot-kit/src/secrets/,
// research 28 §5 item 6): T3 Tots keeps its `SECRET_KEYS` byte-identical across tools by test; we
// keep one list and fail on a second. This scans the regex literals (and `new RegExp(…)` /
// `String.raw` lines) of every tracked source file under apps/, packages/ and scripts/ (tests,
// fixtures and vendor/ aside) and fails on one that spells a credential shape (MARKERS: a vendor
// token prefix, a Bearer header, a Telegram `<id>:`, `api_key|password = …`), so a new mask or
// check imports the list (kit.mjs `bot-kit/secrets` in the launcher) instead of copying a pattern.
// Part of `npm run check` (scripts/test/check-secret-patterns.test.mjs runs it on the tree).
//
//   node scripts/check-secret-patterns.mjs     exit 1 and list each pattern, file:line
//
// A regex that only looks like one (a parser's, not a credential check) carries
// `secret-pattern-ok: <why>` in a comment on its line or one of the two above.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The one module allowed to hold credential patterns. */
export const SECRETS_MODULE = "packages/bot-kit/src/secrets/index.ts";
export const SCANNED = ["apps/", "packages/", "scripts/"];
const SOURCE = /\.(?:[cm]?js|tsx?)$/u;
const SKIPPED = /(?:^|\/)(?:vendor|node_modules|dist|fixtures)\/|\.test\.[a-z]+$|(?:^|\/)test\//u;

/** What a credential pattern spells, in a regex's own source text. */
export const MARKERS = [
  /xox|xapp/u,
  /(?:^|[^a-z]|\\b)sk[-_]|sk\|rk|rk_live/u,
  /whsec_|ghp|github_pat|glpat|npm_\[|\bhf_\[|ya29|AIza|AKIA|ASIA/u,
  /PRIVATE KEY/u,
  /eyJ/u,
  /hooks\\?\.slack|api\\?\/webhooks/u,
  /\[Bb\]earer|Bearer\\s/u,
  /\\d\{5,15\}:/u,
  /api\[_-\]\?key|api_key|passw(?:or)?d\b.*[:=]/iu,
];

const isTracked = (root) => {
  try {
    return execFileSync("git", ["ls-files", "-z", "--", ...SCANNED], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  } catch {
    return null;
  }
};

const walk = (root, dir) =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}${entry.name}`;
    return entry.isDirectory() ? walk(root, `${rel}/`) : [rel];
  });

/** The files to scan: tracked ones in a checkout (a plain walk in a tree that isn't one: tests). */
export function scannedFiles(root = REPO_ROOT) {
  const files = fs.existsSync(path.join(root, ".git")) ? isTracked(root) : null;
  const all = files ?? SCANNED.filter((dir) => fs.existsSync(path.join(root, dir))).flatMap((dir) => walk(root, dir));
  // The module, and this scan (its MARKERS spell the shapes on purpose).
  return all.filter((file) => SOURCE.test(file) && !SKIPPED.test(file) && file !== SECRETS_MODULE && file !== "scripts/check-secret-patterns.mjs");
}

/** Where a `/` starts a regex literal rather than a division: after these (or a line's start). */
const REGEX_BEFORE = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\breturn|\btypeof|\bcase|=>)\s*$/u;

/** The regex literals of one line (their bodies), and the whole line when it builds one from a string. */
export function regexSources(line) {
  if (/\bnew RegExp\(|String\.raw`/u.test(line)) return [line];
  const out = [];
  for (let at = 0; at < line.length; at++) {
    const char = line[at];
    if (char === '"' || char === "'" || char === "`") {
      // skip a string (a regex inside one is caught by the RegExp/String.raw rule above)
      for (at++; at < line.length && line[at] !== char; at++) if (line[at] === "\\") at++;
      continue;
    }
    if (char === "/" && line[at + 1] === "/") break; // a comment
    if (char !== "/" || line[at + 1] === "*" || !REGEX_BEFORE.test(line.slice(0, at))) continue;
    let end = at + 1;
    let inClass = false;
    for (; end < line.length; end++) {
      const c = line[end];
      if (c === "\\") end++;
      else if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) break;
    }
    if (end >= line.length) continue;
    out.push(line.slice(at + 1, end));
    at = end;
  }
  return out;
}

/** `[{ file, line, text }]`: every credential pattern outside the secrets module. */
export function findCredentialPatterns({ root = REPO_ROOT, files = scannedFiles(root) } = {}) {
  const found = [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
    lines.forEach((line, index) => {
      if (/^\s*(?:\/\/|\*|\/\*)/u.test(line)) return;
      if ([line, lines[index - 1] ?? "", lines[index - 2] ?? ""].some((near) => /secret-pattern-ok/u.test(near))) return;
      if (regexSources(line).some((source) => MARKERS.some((marker) => marker.test(source)))) found.push({ file, line: index + 1, text: line.trim().slice(0, 160) });
    });
  }
  return found;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const found = findCredentialPatterns();
  if (found.length > 0) {
    process.stderr.write(`credential patterns outside ${SECRETS_MODULE} (import bot-kit \`secrets\` instead; kit.mjs in the launcher):\n`);
    for (const entry of found) process.stderr.write(`  ${entry.file}:${entry.line}  ${entry.text}\n`);
    process.exit(1);
  }
  process.stdout.write("credential patterns: one list (bot-kit secrets)\n");
}
