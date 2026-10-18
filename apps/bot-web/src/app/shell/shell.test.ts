import { describe, expect, it } from "vite-plus/test";

import type { Command, CommandContext } from "../registry/types";
import { layoutModeForWidth } from "./layout";
import { filterCommands, matchedGroups } from "./paletteFilter";
import { isReservedSegment, NO_SELECTION, selectionFromPath } from "./selection";
import {
  canonicalChord,
  createShortcutMatcher,
  formatChord,
  matchesChord,
  parseChord,
  parseShortcut,
  SEQUENCE_TIMEOUT_MS,
  shortcutSteps,
} from "./shortcuts";

describe("layoutModeForWidth", () => {
  it("uses the mockup breakpoints", () => {
    expect(layoutModeForWidth(1440)).toBe("desktop");
    expect(layoutModeForWidth(1180)).toBe("desktop");
    expect(layoutModeForWidth(1179)).toBe("tablet");
    expect(layoutModeForWidth(768)).toBe("tablet");
    expect(layoutModeForWidth(767)).toBe("phone");
  });
});

describe("selectionFromPath", () => {
  it("parses roster paths", () => {
    expect(selectionFromPath("/bots/chief-of-staff")).toEqual({ kind: "bot", slug: "chief-of-staff" });
    expect(selectionFromPath("/rooms/standup/settings")).toEqual({ kind: "room", slug: "standup" });
    expect(selectionFromPath("/threads/env-1/thread-2")).toEqual({ kind: "thread", environmentId: "env-1", threadId: "thread-2" });
    expect(selectionFromPath("/settings")).toBe(NO_SELECTION);
  });

  it("never treats system segments as slugs", () => {
    expect(selectionFromPath("/bots/new")).toBe(NO_SELECTION);
    expect(selectionFromPath("/rooms/NEW")).toBe(NO_SELECTION);
    expect(isReservedSegment("templates")).toBe(true);
    expect(selectionFromPath("/bots/newsletter")).toEqual({ kind: "bot", slug: "newsletter" });
  });

  it("survives malformed escapes", () => {
    expect(selectionFromPath("/bots/%E0%A4%A")).toBe(NO_SELECTION);
    expect(selectionFromPath("/bots/caf%C3%A9")).toEqual({ kind: "bot", slug: "café" });
  });
});

describe("shortcuts", () => {
  const event = (code: string, key: string, extra: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
    code,
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...extra,
  });

  it("maps mod to ⌘ on macOS and Ctrl elsewhere", () => {
    const chord = parseChord("mod+k");
    expect(matchesChord(event("KeyK", "k", { metaKey: true }), chord, true)).toBe(true);
    expect(matchesChord(event("KeyK", "k", { ctrlKey: true }), chord, true)).toBe(false);
    expect(matchesChord(event("KeyK", "k", { ctrlKey: true }), chord, false)).toBe(true);
    expect(matchesChord(event("KeyK", "K", { ctrlKey: true, shiftKey: true }), parseChord("mod+shift+k"), false)).toBe(true);
  });

  it("matches the physical key, so Option and Shift layers work", () => {
    // macOS Option+H types "˙"; the code is still KeyH.
    expect(matchesChord(event("KeyH", "˙", { altKey: true }), parseChord("alt+h"), true)).toBe(true);
    // "?" is Shift+Slash.
    expect(parseChord("?")).toMatchObject({ code: "Slash", shift: true, mod: false });
    expect(matchesChord(event("Slash", "?", { shiftKey: true }), parseChord("?"), true)).toBe(true);
    expect(matchesChord(event("Slash", "/"), parseChord("?"), true)).toBe(false);
    expect(matchesChord(event("Backslash", "\\", { ctrlKey: true }), parseChord("mod+\\"), false)).toBe(true);
  });

  it("ignores the other platform's command key", () => {
    expect(matchesChord(event("KeyK", "k", { metaKey: true, ctrlKey: true }), parseChord("mod+k"), true)).toBe(false);
  });

  it("falls back to key for synthetic events without code", () => {
    expect(matchesChord(event("", "k", { ctrlKey: true }), parseChord("mod+k"), false)).toBe(true);
  });

  it("rejects unknown keys and modifiers", () => {
    expect(() => parseChord("hyper+k")).toThrow();
    expect(() => parseChord("mod+banana")).toThrow();
  });

  it("formats for the platform", () => {
    expect(formatChord("mod+shift+l", true)).toBe("⌘⇧L");
    expect(formatChord("mod+shift+l", false)).toBe("Ctrl+Shift+L");
    // The Hidden Bots and Import hints (QA-009).
    expect([formatChord("mod+k", false), formatChord("mod+v", false), formatChord("mod+v", true)]).toEqual(["Ctrl+K", "Ctrl+V", "⌘V"]);
    expect(formatChord("alt+h", true)).toBe("⌥H");
    expect(formatChord("?", false)).toBe("?");
    expect(canonicalChord("shift+/")).toBe(canonicalChord("?"));
  });

  it("parses and formats key sequences", () => {
    expect(parseShortcut("g h").map((chord) => chord.code)).toEqual(["KeyG", "KeyH"]);
    expect(canonicalChord("g  h")).toBe("KeyG KeyH");
    expect(formatChord("g h", true)).toBe("G then H");
    expect(shortcutSteps("g h", false)).toEqual(["G", "H"]);
    expect(shortcutSteps("mod+1", true)).toEqual(["⌘1"]);
    expect(() => parseShortcut("a b c d")).toThrow(/at most 3/);
  });
});

describe("shortcut matcher", () => {
  const key = (code: string, timeStamp: number, extra: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; key: string }> = {}) => ({
    code,
    key: extra.key ?? code.replace(/^Key|^Digit/, "").toLowerCase(),
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    timeStamp,
    ...extra,
  });
  const bind = (...shortcuts: ReadonlyArray<string>) => shortcuts.map((shortcut) => ({ value: shortcut, chords: parseShortcut(shortcut) }));

  it("runs chords at once and plain keys only outside inputs", () => {
    const match = createShortcutMatcher(bind("mod+k", "?", "alt+arrowdown"), true);
    expect(match(key("KeyK", 0, { metaKey: true }), true)).toEqual({ kind: "run", value: "mod+k" });
    expect(match(key("Slash", 1, { shiftKey: true, key: "?" }), false)).toEqual({ kind: "run", value: "?" });
    expect(match(key("Slash", 2, { shiftKey: true, key: "?" }), true)).toBeNull();
    expect(match(key("ArrowDown", 3, { altKey: true, key: "ArrowDown" }), true)).toEqual({ kind: "run", value: "alt+arrowdown" });
  });

  it("keeps whileTyping: false chords out of text fields, mod/alt included", () => {
    const match = createShortcutMatcher(
      [
        { value: "next", chords: parseShortcut("alt+arrowdown"), whileTyping: false },
        { value: "palette", chords: parseShortcut("mod+k") },
      ],
      true,
    );
    expect(match(key("ArrowDown", 0, { altKey: true, key: "ArrowDown" }), true)).toBeNull();
    expect(match(key("ArrowDown", 1, { altKey: true, key: "ArrowDown" }), false)).toEqual({ kind: "run", value: "next" });
    expect(match(key("KeyK", 2, { metaKey: true }), true)).toEqual({ kind: "run", value: "palette" });
  });

  it("runs a sequence when the next key follows in time", () => {
    const match = createShortcutMatcher(bind("g h", "g s"), true);
    expect(match(key("KeyG", 0), false)).toEqual({ kind: "pending" });
    // Holding Shift in between does not break the sequence.
    expect(match(key("ShiftLeft", 100, { key: "Shift", shiftKey: true }), false)).toBeNull();
    expect(match(key("KeyH", 400), false)).toEqual({ kind: "run", value: "g h" });
    expect(match(key("KeyH", 500), false)).toBeNull();
  });

  it("drops a sequence on a timeout, another key, typing, or a disabled command", () => {
    const match = createShortcutMatcher(bind("g h", "?"), true);
    match(key("KeyG", 0), false);
    expect(match(key("KeyH", SEQUENCE_TIMEOUT_MS + 1), false)).toBeNull();
    match(key("KeyG", 5_000), false);
    expect(match(key("KeyX", 5_100), false)).toBeNull();
    expect(match(key("KeyH", 5_200), false)).toBeNull();
    match(key("KeyG", 9_000), false);
    expect(match(key("KeyH", 9_100), true)).toBeNull();
    expect(match(key("KeyG", 9_200), true)).toBeNull();
    match(key("KeyG", 12_000), false);
    expect(match(key("KeyH", 12_100), false, () => false)).toBeNull();
    // A key that ends a sequence attempt can still be its own shortcut.
    match(key("KeyG", 15_000), false);
    expect(match(key("Slash", 15_100, { shiftKey: true, key: "?" }), false)).toEqual({ kind: "run", value: "?" });
  });
});

describe("filterCommands", () => {
  const context = {
    navigate: () => {},
    selection: NO_SELECTION,
    shell: { openPalette: () => {}, toggleDetails: () => {}, setDetailsOpen: () => {}, toggleSidebar: () => {} },
  } satisfies CommandContext;
  const commands: Array<Command> = [
    { id: "a", title: "Toggle light / dark", group: "Appearance", keywords: ["theme"], run: () => {} },
    { id: "b", title: "Open settings", group: "Navigation", run: () => {} },
    { id: "c", title: "Hidden", when: () => false, run: () => {} },
  ];

  it("groups, filters by words and keywords, and honours when()", () => {
    expect(filterCommands(commands, "", context).map((group) => group.value)).toEqual(["Navigation", "Appearance"]);
    expect(filterCommands(commands, "theme", context).flatMap((group) => group.items.map((item) => item.value))).toEqual(["a"]);
    expect(filterCommands(commands, "open set", context).flatMap((group) => group.items.map((item) => item.value))).toEqual(["b"]);
    expect(filterCommands(commands, "hidden", context)).toEqual([]);
  });

  it("keeps a self-matching source's entries (messages) in their order, grouped, without fuzzy filtering", () => {
    const messages: Array<Command> = [
      { id: "m:2", title: "Inbox Triage", group: "Messages", run: () => {} },
      { id: "m:1", title: "Chief of Staff", group: "Messages", run: () => {} },
      { id: "m:3", title: "Gone", group: "Messages", when: () => false, run: () => {} },
    ];
    expect(matchedGroups(messages, context)).toEqual([{ value: "Messages", items: [{ value: "m:2", command: messages[0] }, { value: "m:1", command: messages[1] }] }]);
    expect(matchedGroups([], context)).toEqual([]);
  });

  it("ranks fuzzy matches and leaves out shortcut-only commands", () => {
    const bots: Array<Command> = [
      { id: "jump:inbox", title: "Inbox Triage", group: "Bots", run: () => {} },
      { id: "jump:cos", title: "Chief of Staff", group: "Bots", run: () => {} },
      { id: "stop", title: "Stop all running Bots", group: "Actions", run: () => {} },
      { id: "home-seq", title: "Go home", shortcut: "g h", palette: false, run: () => {} },
    ];
    const ids = (query: string) => filterCommands(bots, query, context).flatMap((group) => group.items.map((item) => item.value));
    expect(ids("")).toEqual(["stop", "jump:inbox", "jump:cos"]);
    expect(ids("cos")).toEqual(["jump:cos"]);
    expect(ids("inbtri")).toEqual(["jump:inbox"]);
    expect(ids("stop")[0]).toBe("stop");
    expect(ids("go home")).toEqual([]);
  });

  it("leads the empty palette with jumps and actions, whatever registered first", () => {
    const listed: Array<Command> = [
      { id: "account", title: "Account", group: "Navigation", run: () => {} },
      { id: "new", title: "New Bot…", group: "Bots", run: () => {} },
      { id: "theme", title: "Toggle theme", group: "Appearance", run: () => {} },
      { id: "stop", title: "Stop all running Bots", group: "Actions", run: () => {} },
      { id: "jump", title: "Inbox Triage", group: "Jump to", run: () => {} },
    ];
    expect(filterCommands(listed, "", context).map((group) => group.value)).toEqual(["Jump to", "Actions", "Bots", "Navigation", "Appearance"]);
    // Typing ranks by match instead.
    expect(filterCommands(listed, "theme", context).map((group) => group.value)).toEqual(["Appearance"]);
  });
});
