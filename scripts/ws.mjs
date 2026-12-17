#!/usr/bin/env node
// Runs a package.json script in our packages inside T3's pnpm workspace, with
// the host compat environment. Examples:
//   node scripts/ws.mjs typecheck                     every @open-bots/* package
//   node scripts/ws.mjs test @open-bots/bot-kit       one package
//   node scripts/ws.mjs test @open-bots/bot-web -- src/features/chat/wordFade.render.test.tsx
//                                                     one test file
//   node scripts/ws.mjs dev @open-bots/bot-web -- --port 5175
//   node scripts/ws.mjs test openbots [-- test/bots.test.mjs]
//                                                     the launcher's suite (or one file), as
//                                                     `npm run check` runs it; @open-bots/desktop too
import * as fs from "node:fs";
import * as path from "node:path";

import { fail, log, repoRoot, requireSubmodule, run, runPnpm } from "./lib/common.mjs";
import { outsideTestArgs, sortWsPackages, wsPnpmArgs } from "./lib/wsArgs.mjs";
import { skippedOptInPackages } from "./overlay.mjs";

const argv = process.argv.slice(2);
if (!argv[0]) fail("usage: node scripts/ws.mjs <script> [package…] [-- args…]");

const known = { inside: [], outside: [] };
for (const group of ["apps", "packages"]) {
  for (const dir of fs.readdirSync(path.join(repoRoot, group)).sort()) {
    const file = path.join(repoRoot, group, dir, "package.json");
    if (!fs.existsSync(file)) continue;
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    if (pkg.openBots?.overlay === false) known.outside.push({ dir: `${group}/${dir}`, names: [...new Set([pkg.name, `@open-bots/${dir}`])] });
    else known.inside.push(pkg.name);
  }
}
const [script] = argv;
const { inside, outside, unknown, extra } = sortWsPackages(argv, known);
if (unknown.length > 0) {
  fail(`no package named ${unknown.join(", ")} (ours: ${[...known.inside, ...known.outside.map(({ names }) => names[0])].join(", ")})`);
}
for (const { dir, names } of outside) {
  if (script !== "test") fail(`${names[0]} is installed with npm in ${dir}, outside the pnpm workspace: run \`npm run ${script}\` there`);
  const listed = fs.readdirSync(path.join(repoRoot, dir, "test")).filter((name) => name.endsWith(".test.mjs")).sort();
  const code = await run(process.execPath, outsideTestArgs(dir, extra, listed), { gentle: true, cwd: path.join(repoRoot, dir) });
  if (code !== 0) process.exit(code);
}
if (outside.length > 0 && inside.length === 0) process.exit(0);

requireSubmodule();
// Every package by default, bar an opt-in one that isn't installed (npm run setup:mobile installs it).
const { skipped, args } = wsPnpmArgs([script, ...inside, ...(extra.length > 0 ? ["--", ...extra] : [])], skippedOptInPackages());
if (skipped.length > 0) log(`skipping ${skipped.map(({ name }) => name).join(", ")} (not installed; \`npm run setup:mobile\`)`);
const code = await runPnpm(args);
process.exit(code);
