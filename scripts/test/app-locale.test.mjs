// Every date, time and number the app shows is written in the app's language (bot-kit `locale`
// appLocale), never the runtime's default: under an Arabic browser that default put Arabic digits
// and an Arabic "AM" beside English words (qa-4 a11y). This reads the app's sources and names any
// format call that would take the runtime's default locale.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ROOTS = ["apps/bot-web/src", "packages/bot-kit/src", "packages/bot-ui/src"];
const OWN = path.join("packages", "bot-kit", "src", "locale", "index.ts");

/** A format call that leaves the locale to the runtime: none given, undefined, [], or an optional one with no fallback. */
export const DEFAULT_LOCALE = [
  /\btoLocale(?:Time|Date)?String\(\s*(?:undefined\b|\[\s*\]|\))/,
  /\bIntl\.(?:DateTimeFormat|NumberFormat|RelativeTimeFormat|ListFormat|PluralRules)\(\s*(?:undefined\b|\)(?!\.resolvedOptions\(\)\.timeZone))/,
  /\bIntl\.(?:DateTimeFormat|NumberFormat|RelativeTimeFormat|ListFormat)\(\s*(?:options\.)?locale\s*,/,
  /\btoLocale(?:Time|Date)?String\(\s*(?:options\.)?locale\s*,/,
];

function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") yield* sources(at);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.|\.d\.ts$/.test(entry.name)) yield at;
  }
}

export function defaultLocaleCalls(root) {
  const found = [];
  for (const top of ROOTS) {
    if (!fs.existsSync(path.join(root, top))) continue;
    for (const file of sources(path.join(root, top))) {
      if (path.relative(root, file) === OWN) continue;
      fs.readFileSync(file, "utf8").split("\n").forEach((line, index) => {
        if (DEFAULT_LOCALE.some((pattern) => pattern.test(line))) found.push(`${path.relative(root, file)}:${index + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
  }
  return found;
}

describe("dates, times and numbers follow the app's language", () => {
  it("no format call in the app's sources takes the runtime's default locale", () => {
    assert.deepEqual(defaultLocaleCalls(repo), []);
  });

  it("names each shape that would (and leaves a time-zone read and an explicit locale alone)", () => {
    const bad = ["d.toLocaleTimeString(undefined, {})", "d.toLocaleDateString([], {})", "n.toLocaleString()", "new Intl.DateTimeFormat(undefined, {})", "new Intl.NumberFormat()", "new Intl.DateTimeFormat(locale, {})", "new Intl.DateTimeFormat(options.locale, {})"];
    const good = ["Intl.DateTimeFormat().resolvedOptions().timeZone", "new Intl.DateTimeFormat(appLocale(), {})", "new Intl.DateTimeFormat(locale ?? appLocale(), {})", 'd.toLocaleString("en-US", {})', "n.toLocaleString(appLocale())"];
    for (const line of bad) assert.ok(DEFAULT_LOCALE.some((pattern) => pattern.test(line)), line);
    for (const line of good) assert.ok(!DEFAULT_LOCALE.some((pattern) => pattern.test(line)), line);
  });
});
