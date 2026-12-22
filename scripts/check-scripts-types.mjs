#!/usr/bin/env node
// Typechecks the TypeScript under scripts/ (scripts/tsconfig.json). No package holds it, so
// `npm run typecheck` never reads it, and Node runs it with its types stripped: without this, a QA
// script that reads a field that isn't there compares `undefined` and can pass without checking.
// Part of `npm run check`.
//
//   node scripts/check-scripts-types.mjs     exit 1 and the compiler's errors, file:line
import * as path from "node:path";

import { log, repoRoot, requireSubmodule, run, t3Root } from "./lib/common.mjs";

requireSubmodule();
const code = await run(path.join(t3Root, "node_modules", ".bin", "effect-tsgo"), ["tsrs", "--noEmit", "-p", path.join(repoRoot, "scripts", "tsconfig.json")], { gentle: true, cwd: t3Root });
if (code === 0) log("scripts typecheck ok");
process.exit(code === 0 ? 0 : 1);
