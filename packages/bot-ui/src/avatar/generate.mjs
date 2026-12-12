#!/usr/bin/env node
// Writes the pixel characters' cells and form (./generated/pixel.ts, from ./art.ts) and every
// character's Lottie animation (./generated/<id>.json, from ./characters.ts and ./motion.ts through
// ./lottie.ts). The script is the artifact: nobody edits what it writes.
//
//   node packages/bot-ui/src/avatar/generate.mjs            write the files
//   node packages/bot-ui/src/avatar/generate.mjs --check    exit 1 if a file on disk is stale
//
// Needs Node 23+ (it strips the types of the .ts modules it imports).
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { pixelFile } from "./art.ts";

export const GENERATED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "generated");

// The animations draw the bodies in ./generated/pixel.ts, so that file is written before they are read.
const loadFiles = async () => (await import("./files.ts")).generatedFiles;

/** The files that differ from what the generator writes now: stale, missing, or left over. */
export async function staleFiles(dir = GENERATED_DIR) {
  const expected = (await loadFiles())();
  const onDisk = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const stale = [...expected].filter(([name, text]) => !onDisk.includes(name) || fs.readFileSync(path.join(dir, name), "utf8") !== text).map(([name]) => name);
  return [...stale, ...onDisk.filter((name) => !expected.has(name))];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    const stale = await staleFiles();
    if (stale.length > 0) {
      console.error(`stale avatar animations: ${stale.join(", ")}\nrun: node packages/bot-ui/src/avatar/generate.mjs`);
      process.exit(1);
    }
    console.log(`avatar animations are current (${(await loadFiles())().size - 2} characters)`);
  } else {
    fs.mkdirSync(GENERATED_DIR, { recursive: true });
    fs.writeFileSync(path.join(GENERATED_DIR, "pixel.ts"), pixelFile());
    const files = (await loadFiles())();
    for (const name of fs.readdirSync(GENERATED_DIR)) if (!files.has(name)) fs.rmSync(path.join(GENERATED_DIR, name));
    let bytes = 0;
    for (const [name, text] of files) {
      fs.writeFileSync(path.join(GENERATED_DIR, name), text);
      bytes += text.length;
    }
    console.log(`wrote ${files.size - 2} avatar animations and the pixel art, ${(bytes / 1024).toFixed(0)} kB in all`);
  }
}
