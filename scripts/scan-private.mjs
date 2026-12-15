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
//
// Commits too: every commit on HEAD that the public repo doesn't have yet (`github/main..HEAD`, else
// `origin/main..HEAD`; with neither, the last 50 commits, or what a shallow clone has) is read for its
// author and committer name and address and its whole message. An address must be a GitHub noreply
// one (`…@users.noreply.github.com`, or GitHub's own `noreply@github.com` on a web merge) or end in
// `@example.com` / `@example.org`; names, addresses and message lines are checked against the list's
// terms. That needs no list, so the address rule runs even when the term scan is SKIPPED (CI too).
// A hit prints the short sha, the subject (unless the subject holds the term) and the field, never an
// address, a name or a term (PRIVATE_COMMITS_FOUND). Nothing already pushed is checked or rewritten.
// Not a git checkout (a packed tree): the commit check says so and is skipped; the file scan still
// needs git, so with a list (always, with `--release`) such a tree fails as before.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { resolveLayout } from "../apps/openbots/src/paths.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_VALUE = "skip";
const MAX_PRINTED = 200;
/** Where the public repo's main is found, in order: our own remote's name, then a plain clone's. */
export const COMMIT_BASES = ["github/main", "origin/main"];
export const COMMIT_FALLBACK = 50;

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

/**
 * True when `email` may be published in a commit: a GitHub noreply address, GitHub's own web-merge
 * committer, or an address at example.com / example.org (RFC 2606, for tests and docs).
 */
export function isPublishableEmail(email) {
  const address = String(email).trim().toLowerCase();
  return /^[^@\s]+@users\.noreply\.github\.com$/.test(address) || address === "noreply@github.com" || /^[^@\s]+@example\.(?:com|org)$/.test(address);
}

const git = (repo, args) => spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const unreadable = (repo, why) => Object.assign(new Error(`could not read the commits in ${repo} (${why})`), { code: "PRIVATE_COMMITS_UNREADABLE" });

/**
 * One raw commit object as `{ sha, authorName, authorEmail, committerName, committerEmail, message }`:
 * the bytes git stores and pushes (no mailmap, no config, a NUL kept), the message decoded by the
 * commit's own `encoding` header. Anything it can't read is a throw, never an empty field.
 */
function parseCommit(repo, sha, bytes) {
  const split = bytes.indexOf("\n\n");
  const head = (split === -1 ? bytes : bytes.subarray(0, split)).toString("utf8").split("\n");
  const body = split === -1 ? Buffer.alloc(0) : bytes.subarray(split + 2);
  const commit = { sha };
  let encoding = "utf-8";
  for (const line of head) {
    const who = /^(author|committer) (.*) <([^<>]*)> \d+ [+-]\d{4}$/.exec(line);
    if (who) {
      commit[`${who[1]}Name`] = who[2];
      commit[`${who[1]}Email`] = who[3];
    } else if (/^(author|committer) /.test(line)) throw unreadable(repo, `${sha.slice(0, 10)}'s ${line.split(" ")[0]} line`);
    else if (line.startsWith("encoding ")) encoding = line.slice("encoding ".length).trim();
  }
  if (commit.authorEmail === undefined || commit.committerEmail === undefined) throw unreadable(repo, `${sha.slice(0, 10)} has no author or committer`);
  try {
    commit.message = new TextDecoder(encoding).decode(body);
  } catch {
    throw unreadable(repo, `${sha.slice(0, 10)}'s message encoding`);
  }
  return commit;
}

/**
 * Which commits `repo` would publish: `{ git: false }` outside a git checkout, else `{ git: true,
 * base, shallow, commits }` where `base` is the first of COMMIT_BASES that exists (null: none, and
 * `commits` are the last COMMIT_FALLBACK on HEAD), each read by `parseCommit`.
 */
export function newCommits(repo) {
  const inside = git(repo, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return { git: false };
  const shallow = git(repo, ["rev-parse", "--is-shallow-repository"]).stdout.trim() === "true";
  if (git(repo, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]).status !== 0) return { git: true, base: null, shallow, commits: [] };
  const base = COMMIT_BASES.find((name) => git(repo, ["rev-parse", "--verify", "-q", `refs/remotes/${name}^{commit}`]).status === 0) ?? null;
  const listed = git(repo, ["rev-list", ...(base === null ? ["-n", String(COMMIT_FALLBACK), "HEAD"] : [`refs/remotes/${base}..HEAD`]), "--"]);
  if (listed.status !== 0) throw new Error(`git rev-list failed in ${repo}: ${listed.stderr.trim()}`);
  const shas = listed.stdout.split("\n").filter(Boolean);
  if (shas.length === 0) return { git: true, base, shallow, commits: [] };
  // The raw objects, not `git log`: log stops a message at a NUL and follows the host's config.
  const raw = spawnSync("git", ["-C", repo, "cat-file", "--batch"], { input: `${shas.join("\n")}\n`, maxBuffer: 256 * 1024 * 1024 });
  if (raw.status !== 0) throw new Error(`git cat-file failed in ${repo}: ${raw.stderr.toString().trim()}`);
  const out = raw.stdout;
  const commits = [];
  let at = 0;
  for (const sha of shas) {
    const eol = out.indexOf(10, at);
    const header = eol === -1 ? null : /^([0-9a-f]+) commit (\d+)$/.exec(out.subarray(at, eol).toString("utf8"));
    if (header === null) throw unreadable(repo, `${sha.slice(0, 10)} is not a readable commit`);
    const size = Number(header[2]);
    commits.push(parseCommit(repo, sha, out.subarray(eol + 1, eol + 1 + size)));
    at = eol + 1 + size + 1;
  }
  return { git: true, base, shallow, commits };
}

const FIELD_NAMES = { authorName: "author name", authorEmail: "author email", committerName: "committer name", committerEmail: "committer email" };

/**
 * Each problem of `commits` as one line: short sha, subject (left out when it holds a term), field and
 * why. Never prints an address, a name or the term.
 */
export function commitHits(commits, rules) {
  const hits = [];
  for (const commit of commits) {
    const problems = [];
    for (const field of ["authorName", "authorEmail", "committerName", "committerEmail"]) {
      if (field.endsWith("Email") && !isPublishableEmail(commit[field])) problems.push(`${FIELD_NAMES[field]} (not a GitHub noreply or example.com address)`);
      if (rules.some((rule) => rule.test(commit[field]))) problems.push(`${FIELD_NAMES[field]} (a private word)`);
    }
    const lines = commit.message.split("\n");
    const subject = lines[0] ?? "";
    const subjectHit = rules.some((rule) => rule.test(subject));
    if (lines.some((text) => rules.some((rule) => rule.test(text)))) problems.push(subjectHit ? "message (a private word, in the subject)" : "message (a private word)");
    const shown = subjectHit ? "(subject not shown: it holds a private word)" : JSON.stringify(subject.length > 72 ? `${subject.slice(0, 71)}…` : subject);
    for (const problem of problems) hits.push(`${commit.sha.slice(0, 10)} ${shown}: ${problem}`);
  }
  return hits;
}

const say = (message) => process.stdout.write(`[openbots] ${message}\n`);
const stop = (message) => {
  process.stderr.write(`[openbots] ${message}\n`);
  process.exit(1);
};

function main() {
  const { values } = parseArgs({ options: { release: { type: "boolean", default: false }, repo: { type: "string" } } });
  const repo = path.resolve(values.repo ?? REPO_ROOT);
  const mode = process.env.OPEN_BOTS_PRIVATE_SCAN ?? "";
  if (mode !== "" && mode !== SKIP_VALUE) stop(`OPEN_BOTS_PRIVATE_SCAN takes only "${SKIP_VALUE}" (or unset)`);
  let rules = [];
  const failures = [];
  if (mode === SKIP_VALUE) {
    if (values.release) stop(`PRIVATE_SCAN_SKIP_REFUSED: a release is always scanned for private words; unset OPEN_BOTS_PRIVATE_SCAN and put your terms in ${privateWordsFile()}`);
    say(`private-word scan SKIPPED (OPEN_BOTS_PRIVATE_SCAN=${SKIP_VALUE}): nothing was checked for private words`);
  } else {
    const listFile = privateWordsFile();
    const missing = `PRIVATE_WORDS_MISSING: put your terms in ${listFile}, one per line (names, logins, hosts that must never be committed)`;
    let text = null;
    try {
      text = fs.readFileSync(listFile, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      if (values.release) stop(missing);
      say(`private-word scan SKIPPED: there is no private-word list at ${listFile}, so nothing was checked for private words (a release with --release refuses to skip)`);
    }
    if (text !== null) {
      try {
        rules = parseWordList(text);
      } catch (error) {
        if (error?.code === "PRIVATE_WORDS_BAD_RULE") stop(`PRIVATE_WORDS_BAD_RULE: ${error.message} (${listFile})`);
        throw error;
      }
      if (rules.length === 0) stop(missing);
      const { files, hits } = scanRepo(repo, rules);
      if (hits.length > 0) {
        const shown = hits.slice(0, MAX_PRINTED).map((hit) => `  ${hit}`);
        if (hits.length > MAX_PRINTED) shown.push(`  … and ${hits.length - MAX_PRINTED} more`);
        failures.push(`PRIVATE_WORDS_FOUND: ${hits.length} private-word hit(s) in tracked files; generalise or remove each:\n${shown.join("\n")}`);
      } else say(`private-word scan: clean (${rules.length} terms, ${files} files)`);
    }
  }
  failures.push(...checkCommits(repo, rules));
  if (failures.length > 0) stop(failures.join("\n[openbots] "));
}

/** The commit half of the scan: prints what it checked; returns its failure messages. */
function checkCommits(repo, rules) {
  let found;
  try {
    found = newCommits(repo);
  } catch (error) {
    if (error?.code === "PRIVATE_COMMITS_UNREADABLE") return [`PRIVATE_COMMITS_UNREADABLE: ${error.message}`];
    throw error;
  }
  if (!found.git) {
    // Reached only when the term scan was skipped: the file scan needs git too, so with a list (and
    // so always with --release) a tree that isn't a git checkout already fails there.
    say(`commit check SKIPPED: ${repo} is not a git checkout, so no commit was checked`);
    return [];
  }
  const what = rules.length > 0 ? "names, addresses and messages" : "addresses only: no private-word list";
  const where =
    found.base !== null
      ? `${found.commits.length} new commit(s) since ${found.base}`
      : found.shallow
        ? `no ${COMMIT_BASES.join(" or ")} in this shallow clone, so the ${found.commits.length} commit(s) it has (up to ${COMMIT_FALLBACK})`
        : `no ${COMMIT_BASES.join(" or ")} here, so the last ${found.commits.length} commit(s) (up to ${COMMIT_FALLBACK})`;
  const hits = commitHits(found.commits, rules);
  if (hits.length === 0) {
    say(`commit check: clean (${where}; ${what})`);
    return [];
  }
  const shown = hits.slice(0, MAX_PRINTED).map((hit) => `  ${hit}`);
  if (hits.length > MAX_PRINTED) shown.push(`  … and ${hits.length - MAX_PRINTED} more`);
  return [
    `PRIVATE_COMMITS_FOUND: ${hits.length} problem(s) in ${where}. Commit as your GitHub noreply address (github.com/settings/emails), keep private words out, and make these commits again before they are pushed:\n${shown.join("\n")}`,
  ];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
