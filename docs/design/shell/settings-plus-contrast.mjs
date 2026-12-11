#!/usr/bin/env node
// Contrast of every text tier on every surface for the four palettes: light and dark from
// packages/bot-ui/src/styles/theme.css, Black and Warm from settings-plus.html's `.pal-black` and
// `.pal-warm` blocks layered on them (as theme.css will layer `[data-palette]`). WCAG AA, 4.5:1.
//   node docs/design/shell/settings-plus-contrast.mjs        (exits 1 on a pair under the floor)
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const theme = readFileSync(join(here, "../../../packages/bot-ui/src/styles/theme.css"), "utf8");
const mock = readFileSync(join(here, "settings-plus.html"), "utf8");

/** `--name: value;` pairs at the top level of the first block whose selector line starts with `selector`. */
function block(css, selector) {
  const at = css.indexOf(`\n${selector}`);
  if (at === -1) throw new Error(`no ${selector} block`);
  const tokens = new Map();
  let depth = 0, line = "";
  for (let i = css.indexOf("{", at) + 1; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") { if (depth === 0) break; depth -= 1; }
    else if (ch === ";" && depth === 0) {
      const m = /--([\w-]+)\s*:\s*([^;]+)$/.exec(line.replace(/\/\*[\s\S]*?\*\//g, "").trim());
      if (m) tokens.set(m[1], m[2].trim());
      line = ""; continue;
    }
    if (depth === 0) line += ch;
  }
  return tokens;
}
const LIGHT = block(theme, ":root {");
const DARK = new Map([...LIGHT, ...block(theme, ".dark {")]);
// the shell's own surfaces (README §1) and this note's, from the mockup, under each palette
const shellLight = block(mock, ":root, .pal-light, .pal-warm {");
const shellDark = block(mock, ".dark, .pal-dark, .pal-black {");
const pick = (m, keys) => new Map([...m].filter(([k]) => keys.includes(k)));
const SHELL = ["group", "pill", "popover", "dialog", "night", "night-fg"];
const P = {
  light: new Map([...LIGHT, ...pick(shellLight, SHELL)]),
  dark: new Map([...DARK, ...pick(shellDark, SHELL)]),
};
P.black = new Map([...P.dark, ...block(mock, ".pal-black {")]);
P.warm = new Map([...P.light, ...block(mock, ".pal-warm {")]);

function hex(tokens, name) {
  let v = tokens.get(name);
  for (let hop = 0; v?.startsWith("var(--") && hop < 8; hop += 1) v = tokens.get(/^var\(--([\w-]+)\)$/.exec(v)?.[1] ?? "");
  const h = /^#([0-9a-f]{6})$/i.exec(v ?? "")?.[1];
  if (!h) throw new Error(`--${name} is not a plain hex colour (${v})`);
  return [0, 2, 4].map((at) => Number.parseInt(h.slice(at, at + 2), 16) / 255);
}
const lum = (c) => { const [r, g, b] = c.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

const SURFACES = ["canvas", "surface", "sidebar", "row-active", "row-hover", "control", "user-bubble", "bot-bubble", "group", "pill", "popover", "dialog"];
const TEXT = ["text", "strong", "muted-text", "faint"];
const STATUS = ["success-foreground", "error-foreground", "warning-foreground", "info-foreground"];
// theme.contrast.test.ts NEVER_DRAWN, carried to the palette each one sits on, plus one shell pair:
// light faint on the shell note's --pill is 4.43:1, so nothing faint sits on a pill (the Settings
// search draws its icon and placeholder in muted; S1 owns --pill and its sidebar search).
const NEVER = new Set(["light faint on user-bubble", "light warning-foreground on user-bubble", "warm faint on user-bubble", "warm warning-foreground on user-bubble", "light faint on pill", "warm faint on pill"]);

let fails = 0;
const rows = [];
for (const [name, t] of Object.entries(P)) {
  for (const text of [...TEXT, ...STATUS]) {
    let min = Infinity, on = "";
    for (const s of SURFACES) {
      if (STATUS.includes(text) && !["canvas", "surface", "user-bubble", "group", "dialog"].includes(s)) continue;
      if (NEVER.has(`${name} ${text} on ${s}`)) continue;
      const r = ratio(hex(t, text), hex(t, s));
      if (r < min) { min = r; on = s; }
    }
    if (min < 4.5) fails += 1;
    rows.push(`| ${name} | ${text} | ${min.toFixed(2)} | ${on} |${min < 4.5 ? " FAIL" : ""}`);
  }
  const n = ratio(hex(t, "night-fg"), hex(t, "night"));
  if (n < 4.5) fails += 1;
  rows.push(`| ${name} | night-fg on night | ${n.toFixed(2)} | night |${n < 4.5 ? " FAIL" : ""}`);
}
console.log("| palette | text | lowest ratio | on |\n|---|---|---|---|\n" + rows.join("\n"));
console.log(fails === 0 ? "\nAll pairs pass 4.5:1." : `\n${fails} pair(s) under 4.5:1.`);
process.exit(fails === 0 ? 0 : 1);
