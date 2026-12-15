// Words follow the browser's text size: every text size and line height the app sets is rem, from
// bot-ui theme.css's type scale (`text-13` is 13px at the 16px default), never px. A px size does not
// grow when a person raises their browser's or their computer's text size (type-scale: about 1,100
// did). This reads the app's sources and names any px text size, and any `text-N` the scale lacks
// (Tailwind draws nothing for it, so the words would fall back to their parent's size).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ROOTS = ["apps/bot-web/src", "packages/bot-ui/src"];

/** Text sizes in px: a Tailwind class or a CSS declaration. */
export const PX_TEXT = [/\b(?:text|leading)-\[\d+(?:\.\d+)?px\]/, /\b(?:font-size|line-height):\s*\d+(?:\.\d+)?px/, /\bfont:\s*(?:\d+\s+)?\d+(?:\.\d+)?px/];
/** A `text-N` size class (not `text-2xs`, `text-[…]` or a colour). */
const SIZE_CLASS = /(?<![\w-])text-(\d+(?:\.\d+)?)(?![\w.\-[%/])/g;

/** px on purpose, each with its reason (a new entry needs one). */
const PX_ON_PURPOSE = new Map([
  // An invisible 1px stand-in field that takes the phone's keyboard first: iOS zooms into a field
  // under 16 CSS px, whatever the text size, so it is 16px exactly.
  ["apps/bot-web/src/features/search/PhoneSearchEntry.tsx", "iOS zooms into a field under 16 CSS px"],
]);

/** bot-ui's verbatim T3 copies: never edited (two carry px text in variants no screen uses). */
function copies(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "packages/bot-ui/sync-manifest.json"), "utf8"));
  return new Set(manifest.files.filter((file) => file.mode === "copy").map((file) => path.join("packages/bot-ui", file.local)));
}

export function scale(root) {
  const css = fs.readFileSync(path.join(root, "packages/bot-ui/src/styles/theme.css"), "utf8");
  return new Set([...css.matchAll(/^\s*--text-(\d+(?:\\\.\d+)?):\s*[\d.]+rem;/gm)].map((match) => match[1].replace("\\.", ".")));
}

function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "vendor") yield* sources(at);
    } else if (/\.(tsx?|css)$/.test(entry.name) && !/\.test\.|\.d\.ts$/.test(entry.name)) yield at;
  }
}

export function pxText(root) {
  const skip = copies(root);
  const steps = scale(root);
  const found = [];
  for (const top of ROOTS) {
    for (const file of sources(path.join(root, top))) {
      const rel = path.relative(root, file);
      if (skip.has(rel) || PX_ON_PURPOSE.has(rel)) continue;
      fs.readFileSync(file, "utf8").split("\n").forEach((line, index) => {
        const at = `${rel}:${index + 1}`;
        if (PX_TEXT.some((pattern) => pattern.test(line)) && !/^\s*(?:\/\/|\*|\/\*)/.test(line)) found.push(`${at}: ${line.trim().slice(0, 120)}`);
        for (const match of line.matchAll(SIZE_CLASS)) if (!steps.has(match[1]) && /\.(tsx?)$/.test(file)) found.push(`${at}: text-${match[1]} is not in the type scale`);
      });
    }
  }
  return found;
}

describe("words follow the browser's text size", () => {
  it("no text size or line height in the app's sources is px, and every text-N is on the scale", () => {
    assert.deepEqual(pxText(repo), []);
  });

  it("names each px shape (and leaves rem, the scale and Tailwind's own sizes alone)", () => {
    const bad = ["text-[13px]", "max-md:text-[12.5px]", "leading-[18px]", "font-size: 13px;", "font: 400 14px/1.5 var(--font-sans);", "line-height: 18px;"];
    const good = ["text-13", "text-[0.8125rem]", "leading-4.5", "font-size: var(--text-13);", "font-size: max(16px, 1em) !important;", "text-2xs", "size-[18px]"];
    for (const line of bad) assert.ok(PX_TEXT.some((pattern) => pattern.test(line)), line);
    for (const line of good) assert.ok(!PX_TEXT.some((pattern) => pattern.test(line)), line);
    assert.deepEqual([..."text-13 text-12.5 text-2xs text-[13px] text-sm text-13/5 hover:text-15".matchAll(SIZE_CLASS)].map((match) => match[1]), ["13", "12.5", "15"]);
  });

  it("reads the scale from theme.css", () => {
    assert.ok(scale(repo).has("13") && scale(repo).has("12.5") && scale(repo).size >= 20);
  });
});
