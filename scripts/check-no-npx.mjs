#!/usr/bin/env node
// No `npx openbots` in anything a person reads while the npm name is unregistered (sec-beta P1-1):
// whoever registers it first would run their code as the reader. The README, docs/beta.md, the
// user guide, the skill pack and the program's own strings (the launcher, bot-web, the package
// README pack.mjs writes) say the installed `openbots` command or the release file
// (`npx --yes --package=./openbots-<version>.tgz openbots`) instead. Comment lines are skipped; a
// string no person sees (a deny rule) carries `npx-ok` in a comment on its line.
// Part of `npm run check`.
//
//   node scripts/check-no-npx.mjs     exit 1 and list each line
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** Files and folders a person reads: docs (.md) and the programs' sources. */
export const SCANNED = ["README.md", "docs/README.md", "docs/beta.md", "docs/guide", "apps/openbots/bin", "apps/openbots/src", "apps/bot-web/src", "scripts/pack.mjs"];
const TEXT = /\.(?:md|mjs|js|ts|tsx)$/u;
const NPX = /\bnpx\s+(?:-y\s+|--yes\s+)?openbots\b/u;
const COMMENT = /^\s*(?:\/\/|\/\*|\*)/u;
const MARKER = /npx-ok/u;

function* files(root, rel) {
  const full = path.join(root, rel);
  const stat = fs.statSync(full, { throwIfNoEntry: false });
  if (!stat) return;
  if (stat.isFile()) {
    if (TEXT.test(rel) && !/\.test\./u.test(rel)) yield rel;
    return;
  }
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    yield* files(root, `${rel}/${entry.name}`);
  }
}

/** `file:line: text` for every line that tells a person to run `npx openbots`. */
export function checkNoNpx({ root = REPO_ROOT, scanned = SCANNED } = {}) {
  const problems = [];
  for (const rel of scanned.flatMap((entry) => [...files(root, entry)])) {
    const code = !rel.endsWith(".md");
    fs.readFileSync(path.join(root, rel), "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (!NPX.test(line) || MARKER.test(line) || (code && COMMENT.test(line))) return;
        problems.push(`${rel}:${index + 1}: ${line.trim().slice(0, 120)}`);
      });
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problems = checkNoNpx();
  if (problems.length > 0) {
    process.stderr.write(`\`npx openbots\` in user-facing text (the npm name isn't ours yet: say the installed \`openbots\` or the release file):\n${problems.map((line) => `  ${line}`).join("\n")}\n`);
    process.exit(1);
  }
  process.stdout.write("no npx openbots: user-facing text names the release file or the installed command\n");
}
