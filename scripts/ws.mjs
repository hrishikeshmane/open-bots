#!/usr/bin/env node
// Runs a package.json script in our packages inside T3's pnpm workspace, with
// the host compat environment. Examples:
//   node scripts/ws.mjs typecheck                     every @open-bots/* package
//   node scripts/ws.mjs test @open-bots/bot-kit       one package
//   node scripts/ws.mjs test @open-bots/bot-web -- src/features/chat/wordFade.render.test.tsx
//                                                     one test file
//   node scripts/ws.mjs dev @open-bots/bot-web -- --port 5175
import { fail, log, requireSubmodule, runPnpm } from "./lib/common.mjs";
import { wsPnpmArgs } from "./lib/wsArgs.mjs";
import { skippedOptInPackages } from "./overlay.mjs";

const argv = process.argv.slice(2);
if (!argv[0]) fail("usage: node scripts/ws.mjs <script> [package…] [-- args…]");
requireSubmodule();
// Every package by default, bar an opt-in one that isn't installed (npm run setup:mobile installs it).
const { skipped, args } = wsPnpmArgs(argv, skippedOptInPackages());
if (skipped.length > 0) log(`skipping ${skipped.map(({ name }) => name).join(", ")} (not installed; \`npm run setup:mobile\`)`);
const code = await runPnpm(args);
process.exit(code);
