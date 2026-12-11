#!/usr/bin/env node
// Writes every character's Lottie animation (./generated/<id>.json) from ./characters.ts and
// ./motion.ts, through ./lottie.ts. The script is the artifact: nobody edits the JSON.
//
//   node packages/bot-ui/src/avatar/generate.mjs            write the files
//   node packages/bot-ui/src/avatar/generate.mjs --check    exit 1 if a file on disk is stale
//
// Needs Node 23+ (it strips the types of the .ts modules it imports).
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { generatedFiles } from "./files.ts";

export const GENERATED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "generated");

/** The files that differ from what the generator writes now: stale, missing, or left over. */
export function staleFiles(dir = GENERATED_DIR) {
  const expected = generatedFiles();
  const onDisk = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const stale = [...expected].filter(([name, text]) => !onDisk.includes(name) || fs.readFileSync(path.join(dir, name), "utf8") !== text).map(([name]) => name);
  return [...stale, ...onDisk.filter((name) => !expected.has(name))];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    const stale = staleFiles();
    if (stale.length > 0) {
      console.error(`stale avatar animations: ${stale.join(", ")}\nrun: node packages/bot-ui/src/avatar/generate.mjs`);
      process.exit(1);
    }
    console.log(`avatar animations are current (${generatedFiles().size - 1} characters)`);
  } else {
    const files = generatedFiles();
    fs.mkdirSync(GENERATED_DIR, { recursive: true });
    for (const name of fs.readdirSync(GENERATED_DIR)) if (!files.has(name)) fs.rmSync(path.join(GENERATED_DIR, name));
    let bytes = 0;
    for (const [name, text] of files) {
      fs.writeFileSync(path.join(GENERATED_DIR, name), text);
      bytes += text.length;
    }
    console.log(`wrote ${files.size - 1} avatar animations, ${(bytes / 1024).toFixed(0)} kB in all`);
  }
}
