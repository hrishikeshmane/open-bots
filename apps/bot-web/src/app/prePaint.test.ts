import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

// index.html's inline script sets the look before the first frame (Settings › General ›
// Appearance). Run as the browser runs it, on a stand-in <html>, storage and media query.
const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, "../../index.html"), "utf8");
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;

function prePaint(options: { readonly storage?: Record<string, string> | "blocked"; readonly systemDark?: boolean }) {
  const classes = new Set<string>();
  const dataset: Record<string, string> = {};
  const style: Record<string, string> = {};
  const metas = [{ content: "#fcfcfc" }, { content: "#121212" }];
  const documentElement = { classList: { toggle: (name: string, on: boolean) => void (on ? classes.add(name) : classes.delete(name)) }, dataset, style };
  const localStorage = {
    getItem: (key: string) => {
      if (options.storage === "blocked") throw new Error("SecurityError");
      return options.storage?.[key] ?? null;
    },
  };
  const matchMedia = (query: string) => ({ matches: query === "(prefers-color-scheme: dark)" && options.systemDark === true });
  new Function("document", "localStorage", "matchMedia", script)({ documentElement, querySelectorAll: () => metas }, localStorage, matchMedia);
  return { dark: classes.has("dark"), ...dataset, colorScheme: style.colorScheme, metas: metas.map((meta) => meta.content) };
}

describe("index.html's pre-paint script", () => {
  it("paints each chosen palette, with its family and the status bar's colour", () => {
    expect(prePaint({ storage: { "openbots:theme": "black" } })).toEqual({ dark: true, palette: "black", colorScheme: "dark", metas: ["#000000", "#000000"] });
    expect(prePaint({ storage: { "openbots:theme": "warm" }, systemDark: true })).toEqual({ dark: false, palette: "warm", colorScheme: "light", metas: ["#faf7f1", "#faf7f1"] });
    expect(prePaint({ storage: { "openbots:theme": "light" }, systemDark: true })).toMatchObject({ dark: false, palette: "light" });
  });

  it("follows the computer for System, nothing stored, or a value it doesn't know", () => {
    expect(prePaint({ storage: { "openbots:theme": "system" }, systemDark: true })).toMatchObject({ dark: true, palette: "dark", metas: ["#121212", "#121212"] });
    expect(prePaint({ systemDark: false })).toMatchObject({ dark: false, palette: "light" });
    expect(prePaint({ storage: { "openbots:theme": "sepia" }, systemDark: true })).toMatchObject({ palette: "dark" });
  });

  it("sets the chat width and the motion choice from the prefs, and nothing for the defaults", () => {
    const prefs = (value: object) => ({ "openbots.prefs.v1": JSON.stringify(value) });
    expect(prePaint({ storage: prefs({ version: 1, chatWidth: "wide", motion: "reduced" }) })).toMatchObject({ chatWidth: "wide", motion: "reduced" });
    expect(prePaint({ storage: prefs({ chatWidth: "medium", motion: "system" }) })).not.toHaveProperty("chatWidth");
    expect(prePaint({ storage: prefs({ chatWidth: "medium", motion: "system" }) })).not.toHaveProperty("motion");
    expect(prePaint({ storage: prefs({ chatWidth: 3 }) })).not.toHaveProperty("chatWidth");
  });

  it("still paints the default look when storage is blocked or holds broken JSON", () => {
    expect(prePaint({ storage: "blocked", systemDark: true })).toEqual({ dark: true, palette: "dark", colorScheme: "dark", metas: ["#121212", "#121212"] });
    expect(prePaint({ storage: { "openbots:theme": "black", "openbots.prefs.v1": "{nope" } })).toMatchObject({ palette: "black" });
  });
});
