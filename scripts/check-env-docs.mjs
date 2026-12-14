#!/usr/bin/env node
// Every OpenBots environment variable our code reads is in docs/dev/environment.md, and every one
// that page names is still in the code. Both directions drifted unseen: six variables were read and
// never written down, and a renamed one would leave the page describing nothing.
// Part of `npm run check`.
//
//   node scripts/check-env-docs.mjs     exit 1 and list each name
//
// A read is `env.NAME`, `env?.NAME` or `env["NAME"]` in a source file (an assignment is not a
// read), or `$NAME` / `${NAME}` in a shell script, under apps/, packages/, scripts/ and install.sh.
// NAME is OPEN_BOTS_*, OPENBOTS_* or Expo's EXPO_PUBLIC_OPENBOTS_*. A documented name counts as
// still in the code when it appears on any line of those files that is not a comment.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DOC = "docs/dev/environment.md";
export const SCANNED = ["apps", "packages", "scripts", "install.sh"];
/** This check's own test, whose made-up fixture names would otherwise count as reads. */
const SKIPPED = new Set(["scripts/test/check-env-docs.test.mjs"]);

const SOURCE = /\.(?:[cm]?[jt]sx?)$/u;
const SHELL = /\.sh$/u;
const NAME = String.raw`(?:EXPO_PUBLIC_)?OPEN_?BOTS_[A-Z0-9_]*[A-Z0-9]`;
const SOURCE_READ = new RegExp(String.raw`\benv(?:\?\.|\.|\[\s*["'\x60])(${NAME})\b(?![\s"'\x60\]]*=(?!=))`, "gu");
const SHELL_READ = new RegExp(String.raw`\$\{?(${NAME})\b`, "gu");
const ANY_NAME = new RegExp(String.raw`\b${NAME}\b`, "gu");
const COMMENT = /^\s*(?:\/\/|\/\*|\*|#)/u;

function* files(root, rel) {
  const full = path.join(root, rel);
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink()) return;
  if (stat.isFile()) {
    if ((SOURCE.test(rel) || SHELL.test(rel)) && !SKIPPED.has(rel)) yield rel;
    return;
  }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(full)) {
    if (entry === "node_modules" || entry === "dist" || entry.startsWith(".")) continue;
    yield* files(root, `${rel}/${entry}`);
  }
}

/** `{ undocumented: ["NAME (file:line)"], stale: ["NAME"] }` for the tree at `root`. */
export function checkEnvDocs({ root = REPO_ROOT, scanned = SCANNED, doc = DOC } = {}) {
  const documented = new Set(fs.readFileSync(path.join(root, doc), "utf8").match(ANY_NAME) ?? []);
  const firstRead = new Map();
  const inCode = new Set();
  for (const rel of scanned.flatMap((entry) => [...files(root, entry)])) {
    const reads = SHELL.test(rel) ? SHELL_READ : SOURCE_READ;
    fs.readFileSync(path.join(root, rel), "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (COMMENT.test(line)) return;
        for (const [name] of line.matchAll(ANY_NAME)) inCode.add(name);
        for (const [, name] of line.matchAll(reads)) if (!firstRead.has(name)) firstRead.set(name, `${rel}:${index + 1}`);
      });
  }
  return {
    undocumented: [...firstRead].filter(([name]) => !documented.has(name)).map(([name, where]) => `${name} (${where})`).sort(),
    stale: [...documented].filter((name) => !inCode.has(name)).sort(),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { undocumented, stale } = checkEnvDocs();
  if (undocumented.length > 0 || stale.length > 0) {
    const lines = [
      ...undocumented.map((entry) => `  read, not in ${DOC}: ${entry}`),
      ...stale.map((name) => `  in ${DOC}, read nowhere: ${name}`),
    ];
    process.stderr.write(`[openbots] environment variables and their page disagree (say what the variable does there, or take it off):\n${lines.join("\n")}\n`);
    process.exit(1);
  }
  process.stdout.write(`[openbots] environment variables: every one read is in ${DOC}, and every one there is read\n`);
}
