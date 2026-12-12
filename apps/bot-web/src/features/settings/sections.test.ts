import { describe, expect, it } from "vite-plus/test";

import { ALL_SETTINGS_ROWS, ELSEWHERE_ROWS, inDesktopApp, LANDED, PENDING_ROWS, rowsHere, SETTINGS_GROUPS, SETTINGS_ROWS, SETTINGS_SECTIONS, searchSettings, settingsLink, settingsTarget } from "./sections";

describe("Settings addresses", () => {
  it("lists the pages in their three groups, in order (README §7)", () => {
    expect(SETTINGS_GROUPS.map((group) => [group.title, SETTINGS_SECTIONS.filter((section) => section.group === group.id).map((section) => section.title)])).toEqual([
      ["You", ["General", "Notifications", "Voice"]],
      ["Your Bots", ["Models and usage", "Permissions", "Channels", "Computer"]],
      ["This app", ["Updates", "Advanced"]],
    ]);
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
      ["#channels", "channels", null],
      ["#slack", "channels", "slack"],
      ["#telegram-pairing", "channels", "telegram-pairing"],
      ["#usage", "usage", null],
      ["#push", "notifications", "push"],
      ["#push-events", "notifications", "push-events"],
      ["#keyboard", "updates", "keyboard"],
      ["#accent", "general", "accent"],
      ["#default-model", "general", "default-model"],
      ["#bot-permissions", "permissions", "bot-permissions"],
      ["#brief", "notifications", "morning-brief"],
      ["#check-ins", "notifications", "check-ins"],
      ["#providers", "usage", "providers"],
      ["#codex", "usage", "codex"],
      ["#settings-file", "usage", "claude"],
      ["#about", "updates", "about"],
      ["#your-name", "general", "account"],
      ["#appearance", "general", "appearance"],
      ["#diagnostics", "advanced", "diagnostics"],
      ["#apps", "advanced", "apps-runtime"],
      ["#sign-in-keys", "advanced", "sign-in-keys"],
      // Sidebar order left General for Advanced › Sidebar (General had 11 rows before a fold).
      ["#sidebar-order", "advanced", "sidebar-order"],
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

  it("keeps every row from before this layout addressable (none was dropped)", () => {
    const before = ["account", "bring-in", "new-bots", "default-model", "new-bot-intro", "routines", "appearance", "theme", "accent", "spellcheck", "this-computer", "remote-access", "devices", "bots-runtime", "sandbox", "mcp", "launcher", "default-permissions", "bot-permissions", "rules", "handoffs", "handoff-limits", "push", "this-device", "push-events", "push-bots", "push-ntfy", "push-limits", "slack", "slack-messages", "slack-pairing", "telegram", "telegram-messages", "telegram-pairing", "plan-usage", "providers", "claude", "codex", "builtin-providers", "check-updates", "about", "keyboard", "sidebar", "diagnostics", "apps-runtime", "sign-in-keys", "servers"];
    const live = new Set(SETTINGS_ROWS.map((entry) => entry.id));
    for (const id of before) expect(live.has(id), id).toBe(true);
    // "channels" became a page of its own: its old row link opens that page.
    expect(settingsTarget("#channels")).toEqual({ section: "channels", row: null });
  });

  it("finds every titled row from Settings' search by its title", () => {
    for (const entry of SETTINGS_ROWS) {
      if (entry.title === undefined) continue;
      const results = searchSettings(entry.title);
      expect(results.some((result) => result.kind === "row" && result.id === entry.id), entry.title).toBe(true);
      // Its own title ranks it among the first few.
      expect(results.findIndex((result) => result.id === entry.id), entry.title).toBeLessThan(3);
    }
  });

  it("finds a page by its name, and nothing for an empty query", () => {
    expect(searchSettings("voice").some((result) => result.kind === "page" && result.id === "voice")).toBe(true);
    expect(searchSettings("   ")).toEqual([]);
    expect(searchSettings("zzzzqqq")).toEqual([]);
  });

  it("finds every Voice row by its title (SP3 landed)", () => {
    const voice = SETTINGS_ROWS.filter((entry) => entry.section === "voice" && entry.title !== undefined);
    expect(voice.map((entry) => entry.id)).toEqual(["voice-default", "voice-speed", "voice-all", "bot-voices", "dictation-language", "microphone", "dictation-key", "release-send"]);
    for (const entry of voice) expect(searchSettings(entry.title!).some((result) => result.id === entry.id && result.section === "voice"), entry.id).toBe(true);
  });

  it("finds the appearance rows by their titles and by the new looks' names", () => {
    for (const [query, id] of [["Chat width", "chat-width"], ["Motion", "motion"], ["black", "theme"], ["warm", "theme"], ["reduced motion", "motion"]] as const)
      expect(searchSettings(query).some((result) => result.id === id && result.section === "general"), query).toBe(true);
  });

  it("finds Sidebar order in Advanced, beside Show other chats", () => {
    expect(searchSettings("Sidebar order")[0]).toMatchObject({ id: "sidebar-order", section: "advanced", kind: "row" });
    expect(settingsLink("sidebar-order")).toEqual({ to: "/settings", hash: "advanced", search: { row: "sidebar-order" } });
  });

  it("searches only the pages this device shows", () => {
    const sections = SETTINGS_SECTIONS.map((section) => section.id).filter((id) => id !== "voice");
    expect(searchSettings("dictation key", sections).some((result) => result.section === "voice")).toBe(false);
  });

  it("hides a row whose unit hasn't landed: no search, no link, its page instead", () => {
    expect(Object.entries(LANDED).filter(([, landed]) => landed).map(([unit]) => unit)).toEqual(["appearance", "voice", "usage", "desktop", "proactive"]);
    expect(PENDING_ROWS.map((entry) => entry.id)).toEqual([]);
    for (const entry of PENDING_ROWS) {
      expect(SETTINGS_ROWS.some((live) => live.id === entry.id)).toBe(false);
      if (entry.title !== undefined) expect(searchSettings(entry.title).some((result) => result.id === entry.id), entry.id).toBe(false);
      expect(settingsTarget("", entry.id)).toEqual({ section: entry.section, row: null });
    }
    expect(ALL_SETTINGS_ROWS.length).toBe(SETTINGS_ROWS.length + PENDING_ROWS.length + ELSEWHERE_ROWS.length);
  });

  it("the desktop app's rows exist only inside the app: a browser can't find or link to them", () => {
    // These tests run outside the app, as a browser would.
    expect(inDesktopApp()).toBe(false);
    expect(ELSEWHERE_ROWS.map((entry) => entry.id)).toEqual(["desktop-app", "open-at-login", "quick-ask"]);
    expect(searchSettings("Open at login").some((result) => result.id === "open-at-login")).toBe(false);
    expect(searchSettings("Quick ask").some((result) => result.id === "quick-ask")).toBe(false);
    // In the app they are rows like any other.
    expect(inDesktopApp({ openbotsDesktop: { role: "main", getQuickAsk: () => undefined } })).toBe(true);
    expect(inDesktopApp({ openbotsDesktop: { role: "popout", getQuickAsk: () => undefined } })).toBe(false);
    expect(rowsHere(ALL_SETTINGS_ROWS, true).some((entry) => entry.id === "quick-ask")).toBe(true);
  });
});
