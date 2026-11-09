#!/usr/bin/env node
// `node scripts/scan-private.mjs [--release] [--repo DIR]`: the private-word scan. Fails on any term
// of this host's private-word list found in a git-tracked file outside vendor/ (its text or its
// path), so a workplace name, a login or a colleague's alias can't ride into a commit or a release.
// `npm run check` and `npm run pack` run it (pack with `--release` for `--publishable`).
//
// The list: `<dev root>/config/private-words.txt` (`$OPEN_BOTS_DEV_DIR`, default ~/opne-bots-dev;
// beside host.env, 0600, never committed). One rule per line; blank lines and `#` lines skipped:
//   some term          a case-insensitive substring (spaces kept inside, trimmed at the ends)
//   /regex/flags       a JavaScript regex, for whole-word or exact-case rules: `/\bterm\b/i`
//                      (whole word, any case), `/Term/` (this case only); `g`/`y` are ignored
// A hit prints `file:line: "term"` (a regex rule: its line in the list); the list itself is never
// printed. Binary files (a NUL in the first 8 KiB) and symlinks are not read.
//
// No list file (an outside contributor's checkout): the scan is SKIPPED with a loud line and passes.
// An empty list is PRIVATE_WORDS_MISSING, a failure. With `--release` a missing list fails too, so a
// release can't skip the scan by accident.
//
// CI has no list: its workflow sets OPEN_BOTS_PRIVATE_SCAN=skip, which skips the scan with a loud
// line. `--release` refuses that (PRIVATE_SCAN_SKIP_REFUSED): a published package is always scanned.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { resolveLayout } from "../apps/openbots/src/paths.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_VALUE = "skip";
const MAX_PRINTED = 200;

/** The list's path: the dev root's config dir, where host.env lives. */
export const privateWordsFile = (env = process.env) => path.join(resolveLayout({ dev: true, env }).root, "config", "private-words.txt");

/**
 * The list's rules, each `{ line, label, test(text) }`. Throws `{ code: "PRIVATE_WORDS_BAD_RULE", line }`
 * on a regex that doesn't compile (the message names the line only, never the rule).
 */
export function parseWordList(text) {
  const rules = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const term = raw.trim();
    const line = index + 1;
    if (term === "" || term.startsWith("#")) return;
    const regex = /^\/(.+)\/([a-z]*)$/.exec(term);
    if (regex) {
      let compiled;
      try {
        compiled = new RegExp(regex[1], regex[2].replace(/[gy]/g, ""));
      } catch {
        throw Object.assign(new Error(`line ${line} of the private-word list is not a valid /regex/flags rule`), { code: "PRIVATE_WORDS_BAD_RULE", line });
      }
      rules.push({ line, label: `the rule on line ${line} of the list`, test: (s) => compiled.test(s) });
      return;
    }
    const lower = term.toLowerCase();
    rules.push({ line, label: JSON.stringify(term), test: (s) => s.toLowerCase().includes(lower) });
  });
  return rules;
}

/** `{ files, hits }`: every git-tracked regular file of `repo` outside vendor/, checked against `rules`. */
export function scanRepo(repo, rules) {
  const listed = spawnSync("git", ["-C", repo, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (listed.status !== 0) throw new Error(`git ls-files failed in ${repo}: ${listed.stderr.trim()}`);
  const hits = [];
  let files = 0;
  for (const name of listed.stdout.split("\0")) {
    if (name === "" || name === "vendor" || name.startsWith("vendor/")) continue;
    const file = path.join(repo, name);
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch {
      continue; // deleted in the working tree
    }
    if (!stat.isFile()) continue; // a submodule, a symlink
    files++;
    for (const rule of rules) if (rule.test(name)) hits.push(`${name}: ${rule.label} (in the path)`);
    const bytes = fs.readFileSync(file);
    if (bytes.subarray(0, 8192).includes(0)) continue;
    bytes.toString("utf8").split("\n").forEach((text, index) => {
      for (const rule of rules) if (rule.test(text)) hits.push(`${name}:${index + 1}: ${rule.label}`);
    });
  }
  return { files, hits };
}

const say = (message) => process.stdout.write(`[openbots] ${message}\n`);
const stop = (message) => {
  process.stderr.write(`[openbots] ${message}\n`);
  process.exit(1);
};

function main() {
  const { values } = parseArgs({ options: { release: { type: "boolean", default: false }, repo: { type: "string" } } });
  const mode = process.env.OPEN_BOTS_PRIVATE_SCAN ?? "";
  if (mode !== "" && mode !== SKIP_VALUE) stop(`OPEN_BOTS_PRIVATE_SCAN takes only "${SKIP_VALUE}" (or unset)`);
  if (mode === SKIP_VALUE) {
    if (values.release) stop(`PRIVATE_SCAN_SKIP_REFUSED: a release is always scanned for private words; unset OPEN_BOTS_PRIVATE_SCAN and put your terms in ${privateWordsFile()}`);
    say(`private-word scan SKIPPED (OPEN_BOTS_PRIVATE_SCAN=${SKIP_VALUE}): nothing was checked for private words`);
    return;
  }
  const listFile = privateWordsFile();
  const missing = `PRIVATE_WORDS_MISSING: put your terms in ${listFile}, one per line (names, logins, hosts that must never be committed)`;
  let text;
  try {
    text = fs.readFileSync(listFile, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    if (values.release) stop(missing);
    say(`private-word scan SKIPPED: there is no private-word list at ${listFile}, so nothing was checked for private words (a release with --release refuses to skip)`);
    return;
  }
  let rules;
  try {
    rules = parseWordList(text);
  } catch (error) {
    if (error?.code === "PRIVATE_WORDS_BAD_RULE") stop(`PRIVATE_WORDS_BAD_RULE: ${error.message} (${listFile})`);
    throw error;
  }
  if (rules.length === 0) stop(missing);
  const { files, hits } = scanRepo(path.resolve(values.repo ?? REPO_ROOT), rules);
  if (hits.length > 0) {
    const shown = hits.slice(0, MAX_PRINTED).map((hit) => `  ${hit}`);
    if (hits.length > MAX_PRINTED) shown.push(`  … and ${hits.length - MAX_PRINTED} more`);
    stop(`PRIVATE_WORDS_FOUND: ${hits.length} private-word hit(s) in tracked files; generalise or remove each:\n${shown.join("\n")}`);
  }
  say(`private-word scan: clean (${rules.length} terms, ${files} files)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
