// Motion comes from one token set: every duration, delay and curve the app animates with is a
// `--duration-*`, `--delay-*` or `--ease-*` token in bot-ui theme.css (`duration-(--duration-enter)`,
// `ease-out`, `var(--duration-exit)`), never a raw `duration-200`, `delay-[600ms]`, `350ms` or a
// hand-typed `cubic-bezier(…)`. One place to tune means one feel: an exit stays faster than its
// enter, a frequent action stays fast, and reduced motion reaches everything. This reads the app's
// sources (not bot-ui's verbatim T3 copies, which are never edited) and names each raw value.
//
// A curve written out as a fallback (`getPropertyValue("--ease-out") || "cubic-bezier(…)"`, for a
// page whose stylesheet has not loaded) is allowed only when it is exactly a token's value, so a
// token changed in theme.css fails here until its copies follow.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ROOTS = ["apps/bot-web/src", "packages/bot-ui/src"];
const THEME = "packages/bot-ui/src/styles/theme.css";

/** A time that is not zero: `200ms`, `.15s`, `1.3s` (not `0s`, `0ms`). */
const TIME = /(?<![\w.-])(?:\d*\.\d+|\d+)m?s(?![\w-])/g;
const nonZero = (text) => [...text.matchAll(TIME)].some((match) => Number.parseFloat(match[0]) !== 0);

/** Tailwind classes: a numbered duration or delay (`duration-200`, `delay-600`; `duration-0` is "no motion"), or an arbitrary one with a time in it. */
const NUMBERED = /(?<![\w-])(?:duration|delay)-(\d+)(?![\w.-])/g;
/** A token's name as a bare class (`duration-exit`): Tailwind 4 has no duration or delay theme, so it makes no rule and the transition runs at the default. */
const BARE = /(?<![\w(-])(?:[\w-]+:)*(?:duration|delay)-(?![\d(\[])([a-z][\w-]*)/g;
const ARBITRARY = /(?<![\w-])(?:duration|delay|ease|animate)-\[([^\]]*)\]/g;
/** An arbitrary property class that animates: `[transition:opacity_.2s]`, `[animation-delay:300ms]`. */
const ARBITRARY_PROPERTY = /\[(?:transition|animation)[\w-]*:([^\]]*)\]/g;
/** A CSS declaration (also an inline style's string): `transition: opacity 200ms`, `animation-delay: 300ms`. */
const DECLARATION = /(?<![\w-])(?:transition|animation)(?:-duration|-delay)?\s*:\s*([^;{}]+)/g;
/** A React style object: `transitionDuration: "200ms"`. */
const STYLE_OBJECT = /\b(?:transition|animation)(?:Duration|Delay)?\s*:\s*["'`]([^"'`]*)["'`]/g;
/** A curve written out. */
const CURVE = /\b(?:cubic-bezier|linear)\(\s*[-\d.][^)]*\)/g;

const normal = (text) => text.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/\s*,\s*/g, ", ").trim();

/** The token set: every `--duration-*`, `--delay-*`, `--ease-*` in theme.css with its value. */
export function tokens(root) {
  const css = fs.readFileSync(path.join(root, THEME), "utf8");
  const found = new Map();
  for (const match of css.matchAll(/^\s*--((?:duration|delay|ease)-[\w-]+):\s*([^;]+);/gm)) if (!found.has(match[1])) found.set(match[1], normal(match[2]));
  return found;
}

function copies(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "packages/bot-ui/sync-manifest.json"), "utf8"));
  return new Set(manifest.files.filter((file) => file.mode === "copy").map((file) => path.join("packages/bot-ui", file.local)));
}

function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "vendor") yield* sources(at);
    } else if (/\.(tsx?|css)$/.test(entry.name) && !/\.test\.|\.d\.ts$/.test(entry.name)) yield at;
  }
}

const isComment = (line) => /^\s*(?:\/\/|\*|\/\*)/.test(line);

/** What one line sets by hand (empty: nothing). `curves`: the token values a written-out curve may equal. */
export function rawMotion(line, { css, curves }) {
  if (isComment(line)) return [];
  const found = [];
  // A token's own definition (`--duration-enter: 200ms;`, `--animate-spin: spin 1s linear infinite;`) is the set itself.
  if (css && /^\s*--[\w-]+\s*:/.test(line)) return [];
  // A selector that names a T3 copy's class (`[class~="[transition:…]"]`) is not a value.
  const code = line.replace(/\[class[~*^$|]?=("[^"]*"|'[^']*')\]/g, "");
  for (const match of code.matchAll(NUMBERED)) if (match[1] !== "0") found.push(match[0]);
  if (!css) for (const match of code.matchAll(BARE)) found.push(match[0]);
  for (const match of code.matchAll(ARBITRARY)) if (nonZero(match[1]) || /\b(?:cubic-bezier|linear)\(/.test(match[1])) found.push(match[0]);
  for (const match of code.matchAll(ARBITRARY_PROPERTY)) if (nonZero(match[1].replaceAll("_", " "))) found.push(match[0]);
  if (css) for (const match of code.matchAll(DECLARATION)) if (nonZero(match[1])) found.push(match[0].trim());
  for (const match of code.matchAll(STYLE_OBJECT)) if (nonZero(match[1])) found.push(match[0]);
  // `CSS.supports(…, "linear(0, 1)")` and `@supports (… linear(0, 1))` ask the browser; they set nothing.
  if (!/\bsupports\b/i.test(code)) for (const match of code.matchAll(CURVE)) if (!curves.has(normal(match[0]))) found.push(match[0]);
  return found;
}

export function rawMotionIn(root) {
  const skip = copies(root);
  const curves = new Set([...tokens(root).values()].flatMap((value) => value.match(CURVE) ?? []).map(normal));
  const found = [];
  for (const top of ROOTS) {
    for (const file of sources(path.join(root, top))) {
      const rel = path.relative(root, file);
      if (skip.has(rel)) continue;
      const css = file.endsWith(".css");
      // Block comments go first (a comment may name the curve it replaced), keeping the line count.
      const text = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
      text.split("\n").forEach((line, index) => {
        for (const value of rawMotion(line, { css, curves })) found.push(`${rel}:${index + 1}: ${value}`);
      });
    }
  }
  return found;
}

/** A Tailwind `transform` transition with no variant in front (`motion-safe:transition-transform` runs only when motion is allowed). */
const TRANSFORM_TRANSITION = /(?<![\w:-])transition-transform(?![\w-])/;

/**
 * Lines where a `transition-transform` (a chevron's turn, a bar's fill) has no `motion-reduce:` beside
 * it: under reduced motion the state still changes, but the turn or the slide would still run.
 */
export function unreducedTransformsIn(root) {
  const skip = copies(root);
  const found = [];
  for (const top of ROOTS) {
    for (const file of sources(path.join(root, top))) {
      const rel = path.relative(root, file);
      if (skip.has(rel) || file.endsWith(".css")) continue;
      fs.readFileSync(file, "utf8").split("\n").forEach((line, index) => {
        if (!isComment(line) && TRANSFORM_TRANSITION.test(line) && !line.includes("motion-reduce:")) found.push(`${rel}:${index + 1}`);
      });
    }
  }
  return found;
}

/**
 * Durations handed to `Element.animate()` as a number typed in the file (`duration: 280`, or
 * `duration: OPEN_MS` with `const OPEN_MS = 280`): those never follow theme.css. A duration worked
 * out from something else (a spring's frame count, a token read with a fallback) is not flagged.
 */
export function handTypedAnimateDurations(text) {
  if (!text.includes(".animate(")) return [];
  const numbers = new Set([...text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*\d[\d_.]*\s*;/g)].map((match) => match[1]));
  // A function that only returns a typed number (`const openMs = () => 280;`) is the same number.
  const typedCalls = new Set([...text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*\(\s*\)\s*(?::\s*number\s*)?=>\s*\d[\d_.]*\s*;/g)].map((match) => match[1]));
  const found = [];
  for (const match of text.matchAll(/\bduration\s*:\s*([A-Za-z_$][\w$]*(?:\(\s*\))?|\d[\d_.]*)\s*[,}]/g)) {
    const value = match[1];
    const typed = /^\d/.test(value) ? Number.parseFloat(value.replaceAll("_", "")) !== 0 : value.endsWith(")") ? typedCalls.has(value.replace(/\(\s*\)$/, "")) : numbers.has(value);
    if (typed) found.push(match[0].replace(/\s*[,}]$/, ""));
  }
  return found;
}

export function handTypedAnimateDurationsIn(root) {
  const skip = copies(root);
  const found = [];
  for (const top of ROOTS) {
    for (const file of sources(path.join(root, top))) {
      const rel = path.relative(root, file);
      if (skip.has(rel) || file.endsWith(".css")) continue;
      for (const value of handTypedAnimateDurations(fs.readFileSync(file, "utf8"))) found.push(`${rel}: ${value}`);
    }
  }
  return found;
}

describe("motion comes from theme.css's tokens", () => {
  it("no duration, delay or curve in the app's sources is set by hand", () => {
    assert.deepEqual(rawMotionIn(repo), []);
  });

  it("names each raw shape and leaves tokens alone", () => {
    const curves = new Set(["cubic-bezier(0.23, 1, 0.32, 1)"]);
    const bad = [
      ["duration-200", false],
      [`cn("grid transition-[grid-template-rows,opacity] duration-exit ease-out")`, false],
      ["hover:delay-hold", false],
      ["max-md:duration-150 ease-out", false],
      ["delay-600", false],
      ["duration-[350ms]", false],
      ["ease-[cubic-bezier(0.4,0,0.2,1)]", false],
      ["[transition:opacity_.2s]", false],
      ["  transition: opacity 200ms ease;", true],
      ["  animation: pulse 1.3s var(--ease-out) infinite;", true],
      ["  animation-delay: 300ms;", true],
      [`style={{ transitionDuration: "200ms" }}`, false],
      [`const e = "cubic-bezier(0.4, 0, 0.2, 1)";`, false],
    ];
    const good = [
      ["duration-(--duration-enter) ease-(--ease-out)", false],
      ["duration-0 data-swiping:duration-0", false],
      ["ease-out transition-opacity data-ending-style:duration-(--duration-exit)", false],
      ["  transition: opacity var(--duration-exit) var(--ease-out);", true],
      ["  transition-duration: 0s !important;", true],
      ["  --duration-enter: 200ms;", true],
      ["  --animate-spin: spin 1s linear infinite;", true],
      [`:is([class~="[transition:translate_.15s]"]) {`, true],
      [`  transitionDuration: "var(--duration-exit)",`, false],
      [`getPropertyValue("--ease-out").trim() || "cubic-bezier(0.23, 1, 0.32, 1)"`, false],
      ["// a comment that says duration-200", false],
      ["size-200 text-13 rounded-2xl", false],
      [`readCssDuration("--duration-exit", 150)`, false],
      ["const duration = entering ? 200 : 150;", false],
      [`CSS.supports("transition-timing-function", "linear(0, 1)")`, false],
      ["  @supports not (transition-timing-function: linear(0, 1)) {", true],
    ];
    for (const [line, css] of bad) assert.notDeepEqual(rawMotion(line, { css, curves }), [], line);
    for (const [line, css] of good) assert.deepEqual(rawMotion(line, { css, curves }), [], line);
  });

  it("every transform transition drops its travel under reduced motion", () => {
    assert.deepEqual(unreducedTransformsIn(repo), []);
  });

  it("no Element.animate() duration is a number typed in the file", () => {
    assert.deepEqual(handTypedAnimateDurationsIn(repo), []);
    // The rule itself: a typed number, directly or through a constant, is named; a token read or a worked-out duration is not.
    assert.deepEqual(handTypedAnimateDurations("const OPEN_MS = 280;\nel.animate(k, { duration: OPEN_MS, easing });"), ["duration: OPEN_MS"]);
    assert.deepEqual(handTypedAnimateDurations("el.animate(k, { duration: 200 });"), ["duration: 200"]);
    assert.deepEqual(handTypedAnimateDurations("const open = readMs(styles.getPropertyValue(\"--duration-enter\"), 200);\nel.animate(k, { duration: open });"), []);
    assert.deepEqual(handTypedAnimateDurations("el.animate(k, { duration: ((frames - 1) * 1000) / 60 });"), []);
    assert.deepEqual(handTypedAnimateDurations("el.animate(k, { duration: 0 });"), []);
    assert.deepEqual(handTypedAnimateDurations("const OPEN_MS = 280;\nsetTimeout(go, OPEN_MS);"), []);
    // A function that only returns a typed number is that number; one that reads a token is not.
    assert.deepEqual(handTypedAnimateDurations("const openMs = () => 280;\nel.animate(k, { duration: openMs(), easing });"), ["duration: openMs()"]);
    assert.deepEqual(handTypedAnimateDurations("const openMs = (): number => 280;\nel.animate(k, { duration: openMs() });"), ["duration: openMs()"]);
    assert.deepEqual(handTypedAnimateDurations("import { openMs } from \"./lightboxTiming\";\nel.animate(k, { duration: openMs() });"), []);
  });

  it("reads the token set from theme.css", () => {
    const set = tokens(repo);
    for (const name of ["duration-enter", "duration-exit", "duration-color", "ease-out", "ease-in-out", "ease-drawer"]) assert.ok(set.has(name), name);
    // An exit is never slower than its enter.
    const ms = (name) => Number.parseFloat(set.get(name));
    for (const [enter, exit] of [["duration-enter", "duration-exit"], ["duration-sheet", "duration-sheet-exit"], ["duration-panel", "duration-panel-exit"], ["duration-toast", "duration-toast-exit"], ["duration-lightbox", "duration-lightbox-exit"]]) {
      assert.ok(ms(exit) <= ms(enter), `${exit} (${ms(exit)} ms) is slower than ${enter} (${ms(enter)} ms)`);
    }
  });
});
