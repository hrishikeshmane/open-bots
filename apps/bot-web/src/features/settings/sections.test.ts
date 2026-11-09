import { describe, expect, it } from "vite-plus/test";

import { SETTINGS_ROWS, SETTINGS_SECTIONS, settingsLink, settingsTarget } from "./sections";

describe("Settings addresses", () => {
  it("lists Grok's sections in order", () => {
    expect(SETTINGS_SECTIONS.map((section) => section.id)).toEqual(["general", "computer", "permissions", "notifications", "usage", "updates", "advanced"]);
  });

  it("opens a section by its #hash, at its top", () => {
    for (const { id } of SETTINGS_SECTIONS) expect(settingsTarget(`#${id}`)).toEqual({ section: id, row: null });
    expect(settingsTarget("")).toEqual({ section: "general", row: null });
    expect(settingsTarget("#nope")).toEqual({ section: "general", row: null });
  });

  it("lands every older link on its row, in the section it moved to", () => {
    const old: ReadonlyArray<readonly [string, string, string | null]> = [
      ["#safety", "permissions", null],
      ["#handoffs", "permissions", "handoffs"],
      ["#phone", "computer", "devices"],
      ["#devices", "computer", "devices"],
      ["#sandbox", "computer", "sandbox"],
      ["#execution", "computer", "sandbox"],
      ["#mcp", "computer", "mcp"],
      ["#this-device", "notifications", "this-device"],
      ["#channels", "notifications", "channels"],
      ["#slack", "notifications", "slack"],
      ["#telegram-pairing", "notifications", "telegram-pairing"],
      ["#providers", "usage", "providers"],
      ["#codex", "usage", "codex"],
      ["#settings-file", "usage", "claude"],
      ["#about", "updates", "about"],
      ["#your-name", "general", "account"],
      ["#appearance", "general", "appearance"],
      ["#diagnostics", "advanced", "diagnostics"],
      ["#apps", "advanced", "apps-runtime"],
      ["#sign-in-keys", "advanced", "sign-in-keys"],
    ];
    for (const [hash, section, row] of old) expect(settingsTarget(hash), hash).toEqual({ section, row });
  });

  it("?row= names the row, whatever the hash says; an unknown one falls back to the hash", () => {
    expect(settingsTarget("#general", "devices")).toEqual({ section: "computer", row: "devices" });
    expect(settingsTarget("", "accent")).toEqual({ section: "general", row: "accent" });
    expect(settingsTarget("#computer", "nope")).toEqual({ section: "computer", row: null });
  });

  it("a link to any section or row reads back as that section or row", () => {
    for (const { id } of SETTINGS_SECTIONS) {
      const link = settingsLink(id);
      expect(link).toEqual({ to: "/settings", hash: id, search: {} });
    }
    for (const entry of SETTINGS_ROWS) {
      const link = settingsLink(entry.id);
      expect(link.hash).toBe(entry.section);
      expect(settingsTarget(link.hash, link.search.row)).toEqual({ section: entry.section, row: entry.id });
    }
  });

  it("names every row once, never as a section", () => {
    const ids = SETTINGS_ROWS.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { id } of SETTINGS_SECTIONS) expect(ids).not.toContain(id);
  });
});
