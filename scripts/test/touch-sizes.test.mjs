// A finger's 44px wherever a finger is (type-scale, touch-left): touch sizes and hit areas key on
// `touch:` (a phone's width or any coarse pointer: a phone on its side, a touch tablet), never on
// `max-md:` alone, which a touch tablet and a phone held sideways never match. Hidden Bots' inline
// "command palette" link hit 22px tall at 844x390 and on a touch tablet for exactly this. This reads
// the app's sources and names any 44px size, hit area or inline 44px padding keyed on the width.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ROOTS = ["apps/bot-web/src", "packages/bot-ui/src"];

/** A 44px box (h/min-h/size/min-w/w-11, leading-11), a hit area (::after), an inline link's 44px padding, a chip's 12px clear border. */
export const WIDTH_KEYED_TOUCH = /(?<![\w:-])max-md:(?:(?:min-)?(?:h|w|size)-11|min-w-11|leading-11|after:\S+|-?my-3\.5|py-3\.5|border-12)(?![\w.-])/;

/** bot-ui's verbatim T3 copies: never edited. */
function copies(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "packages/bot-ui/sync-manifest.json"), "utf8"));
  return new Set(manifest.files.filter((file) => file.mode === "copy").map((file) => path.join("packages/bot-ui", file.local)));
}

function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") yield* sources(at);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.|\.d\.ts$/.test(entry.name)) yield at;
  }
}

export function widthKeyed(root) {
  const skip = copies(root);
  const found = [];
  for (const top of ROOTS) {
    for (const file of sources(path.join(root, top))) {
      const rel = path.relative(root, file);
      if (skip.has(rel)) continue;
      fs.readFileSync(file, "utf8").split("\n").forEach((line, index) => {
        const match = WIDTH_KEYED_TOUCH.exec(line);
        if (match) found.push(`${rel}:${index + 1}: ${match[0]}`);
      });
    }
  }
  return found;
}

describe("a finger's 44px keys on touch:, not on the width alone", () => {
  it("no 44px size, hit area or inline 44px padding in the app's sources is max-md: only", () => {
    assert.deepEqual(widthKeyed(repo), []);
  });

  it("names each width-keyed shape and leaves touch:, finger: and the width's own looks alone", () => {
    const bad = ["max-md:h-11", "max-md:min-h-11", "max-md:size-11", "max-md:min-w-11", "max-md:leading-11", "max-md:after:-inset-3", "max-md:-my-3.5", "max-md:py-3.5", "max-md:border-12"];
    const good = ["touch:h-11", "touch:after:-inset-3.5", "finger:min-h-11", "max-md:text-15", "max-md:px-4", "max-md:-my-2", "max-md:h-110", "max-md:py-3", "md:h-11", "touch:max-md:h-11", "max-md:border-4", "touch:border-12"];
    for (const text of bad) assert.ok(WIDTH_KEYED_TOUCH.test(` ${text} `), text);
    for (const text of good) assert.ok(!WIDTH_KEYED_TOUCH.test(` ${text} `), text);
  });
});
