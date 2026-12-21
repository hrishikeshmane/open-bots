// @vitest-environment jsdom
/**
 * A finger has no keys: theme.css hides a shortcut chip (a `kbd`) on a control where the pointer is
 * coarse, but never an option's letter (`kbd[data-mark]`: a question card's A, B, C, which is also
 * the picked option's fill). Hidden, the letters left an empty column and a pick nobody could see.
 * The screen audit sees it only in a 30-minute run; this holds the rule's selector itself, matched
 * against a chip and a letter in a real DOM.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "theme.css"), "utf8");

/** Every `@media (pointer: coarse)` rule that hides a `kbd`: its selector list. */
function coarseKbdHides(): Array<string> {
  const found: Array<string> = [];
  for (const media of css.matchAll(/@media \(pointer: coarse\) \{/g)) {
    let depth = 0;
    let end = media.index;
    for (let index = css.indexOf("{", media.index); index < css.length; index += 1) {
      if (css[index] === "{") depth += 1;
      if (css[index] === "}" && --depth === 0) {
        end = index;
        break;
      }
    }
    const body = css.slice(css.indexOf("{", media.index) + 1, end);
    for (const rule of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1]!.replace(/\/\*[\s\S]*?\*\//g, "").trim();
      if (/\bkbd\b/.test(selector) && /display:\s*none/.test(rule[2]!)) found.push(selector);
    }
  }
  return found;
}

describe("a finger has no keys, but an option keeps its letter", () => {
  it("hides a shortcut chip on a control and never a kbd with data-mark", () => {
    const hides = coarseKbdHides();
    expect(hides.length).toBeGreaterThan(0);
    document.body.innerHTML = `<button><kbd id="chip">Ctrl+S</kbd> Save</button><div role="option"><kbd id="chip-in-option">↵</kbd></div><button><span><kbd data-mark="" id="letter">A</kbd></span> Lisbon</button><p>Press <kbd id="in-sentence">Ctrl+K</kbd></p>`;
    const hidden = (id: string) => hides.some((selector) => document.getElementById(id)!.matches(selector));
    expect(hidden("chip")).toBe(true);
    expect(hidden("chip-in-option")).toBe(true);
    expect(hidden("letter")).toBe(false);
    expect(hidden("in-sentence")).toBe(false);
  });
});
