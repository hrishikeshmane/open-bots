import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

// index.html paints before any stylesheet's tokens exist, so its boot shell spells three colours
// out. They must stay the theme's: --canvas of each palette, and --bot.
const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, "../../index.html"), "utf8");
const theme = fs.readFileSync(path.join(here, "../../../../packages/bot-ui/src/styles/theme.css"), "utf8");
const tokens = (name: string) => [...theme.matchAll(new RegExp(`^\\s*--${name}:\\s*(#[0-9a-fA-F]{3,8});`, "gm"))].map((match) => match[1]!.toLowerCase());

describe("the boot shell in index.html", () => {
  it("uses the theme's canvas, light and dark", () => {
    const [light, dark] = tokens("canvas");
    expect(html).toContain(`body { background: ${light}; }`);
    expect(html).toContain(`html.dark body { background: ${dark}; }`);
    expect(html).toContain(`media="(prefers-color-scheme: light)" content="${light}"`);
    expect(html).toContain(`media="(prefers-color-scheme: dark)" content="${dark}"`);
  });

  it("paints Black and Warm in their own canvas, so a chosen palette never flashes another", () => {
    const [light, dark, black, warm] = tokens("canvas");
    expect([black, warm]).toEqual(["#000000", "#faf7f1"]);
    expect(html).toContain(`html[data-palette="black"] body { background: ${black}; }`);
    expect(html).toContain(`html[data-palette="warm"] body { background: ${warm}; }`);
    // The pre-paint script points the phone's status bar at the same canvas.
    expect(html).toContain(`{ light: "${light}", dark: "${dark}", black: "${black}", warm: "${warm}" }`);
  });

  it("draws the mark in the theme's --bot", () => {
    expect(html).toContain(`<rect width="64" height="64" rx="18" fill="${tokens("bot")[0]}" />`);
  });

  it("sits inside #root, so React's first render replaces it", () => {
    expect(html).toMatch(/<div id="root">\s*<div id="boot-shell" aria-hidden="true">/);
  });
});
