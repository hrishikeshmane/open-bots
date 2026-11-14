#!/usr/bin/env node
// Runs a package.json script in our packages inside T3's pnpm workspace, with
// the host compat environment. Examples:
//   node scripts/ws.mjs typecheck                     every @open-bots/* package
//   node scripts/ws.mjs test @open-bots/bot-kit       one package
//   node scripts/ws.mjs dev @open-bots/bot-web -- --port 5175
import { fail, log, requireSubmodule, runPnpm } from "./lib/common.mjs";
import { skippedOptInPackages } from "./overlay.mjs";

const [script, ...rest] = process.argv.slice(2);
if (!script) fail("usage: node scripts/ws.mjs <script> [package…] [-- args…]");
const separator = rest.indexOf("--");
const packages = separator === -1 ? rest : rest.slice(0, separator);
const extra = separator === -1 ? [] : rest.slice(separator + 1);
requireSubmodule();
// Every package by default, bar an opt-in one that isn't installed (npm run setup:mobile installs it).
const skipped = packages.length > 0 ? [] : skippedOptInPackages();
if (skipped.length > 0) log(`skipping ${skipped.map(({ name }) => name).join(", ")} (not installed; \`npm run setup:mobile\`)`);
const filters = [...(packages.length > 0 ? packages : ["@open-bots/*"]).map((name) => `--filter=${name}`), ...skipped.map(({ name }) => `--filter=!${name}`)];
const code = await runPnpm([
  ...filters,
  "--workspace-concurrency=1",
  "--reporter-hide-prefix",
  "run",
  "--if-present",
  script,
  ...(extra.length > 0 ? ["--", ...extra] : []),
]);
process.exit(code);
