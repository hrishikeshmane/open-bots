import { describe, expect, it } from "vite-plus/test";

import type { Command, CommandContext } from "../registry/types";
import { DEFAULT_PANE_WIDTHS, layoutModeForWidth, sidebarBesidePanelMinWidth, sidebarForm, sidebarRoomMinWidth, toggleSidebarForm } from "./layout";
import { commandForKey, filterCommands, listedCommands, matchedGroups, paletteGroups } from "./paletteFilter";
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
  it("puts the Bot panel inline from 980px (T3's breakpoint), a sheet to 768px, phones below", () => {
    expect(layoutModeForWidth(1440)).toBe("desktop");
    expect(layoutModeForWidth(1180)).toBe("desktop");
    expect(layoutModeForWidth(1024)).toBe("desktop");
    expect(layoutModeForWidth(980)).toBe("desktop");
    expect(layoutModeForWidth(979)).toBe("tablet");
    expect(layoutModeForWidth(768)).toBe("tablet");
    expect(layoutModeForWidth(767)).toBe("phone");
  });
});

describe("sidebarForm (shell design §4's width table)", () => {
  const at = (width: number, panelColumn = false, preference = true) => ({
    mode: layoutModeForWidth(width),
    room: width >= sidebarRoomMinWidth(DEFAULT_PANE_WIDTHS),
    roomBesidePanel: width >= sidebarBesidePanelMinWidth(DEFAULT_PANE_WIDTHS),
    panelColumn,
    preference,
    override: null,
  });
  it("is open while the chat keeps 424px beside it, beside the open panel too (Grok narrows the chat), the rail below, the home on phones", () => {
    expect(sidebarForm(at(1440))).toBe("open");
    expect(sidebarForm(at(1100))).toBe("open");
    expect(sidebarForm(at(1100, true))).toBe("open");
    expect(sidebarForm(at(1440, true))).toBe("open");
    expect(sidebarForm(at(1920, true))).toBe("open");
    expect(sidebarForm(at(1920, true, false))).toBe("rail");
    expect(sidebarForm(at(961))).toBe("open");
    expect(sidebarForm(at(900))).toBe("open");
    expect(sidebarForm(at(1024, true))).toBe("rail");
    expect(sidebarForm(at(390))).toBe("home");
    // The stored "open when there's room" said no.
    expect(sidebarForm(at(1440, false, false))).toBe("rail");
  });

  it("⌘B stores the choice where there's room, and holds a switch elsewhere only while that room lasts", () => {
    expect(toggleSidebarForm(at(1440))).toEqual({ preference: false, override: null });
    expect(toggleSidebarForm(at(1440, false, false))).toEqual({ preference: true, override: null });
    // The panel open at 1024 (no room beside it): ⌘B opens the sidebar for this room only.
    const narrow = toggleSidebarForm(at(1024, true));
    expect(narrow).toEqual({ preference: true, override: { form: "open", room: "true:true" } });
    expect(sidebarForm({ ...at(1024, true), override: narrow.override })).toBe("open");
    // Another room (the panel closed, or a wider window) drops it.
    expect(sidebarForm({ ...at(1024), override: narrow.override })).toBe("open");
    expect(sidebarForm({ ...at(1100, true), override: narrow.override })).toBe("open");
    // Toggled again in the same room: the rail, until the panel closes.
    expect(sidebarForm({ ...at(1024, true), override: toggleSidebarForm({ ...at(1024, true), override: narrow.override }).override })).toBe("rail");
    expect(sidebarForm({ ...at(1024), override: toggleSidebarForm({ ...at(1024, true), override: narrow.override }).override })).toBe("open");
    expect(toggleSidebarForm(at(390))).toEqual({ preference: true, override: null });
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

  it("keeps Control apart from ⌘ on a Mac (Grok's ⌃Tab), and shows the Mac glyphs", () => {
    const tab = parseChord("ctrl+tab");
    expect(matchesChord(event("Tab", "Tab", { ctrlKey: true }), tab, true)).toBe(true);
    expect(matchesChord(event("Tab", "Tab", { metaKey: true }), tab, true)).toBe(false);
    expect(matchesChord(event("Tab", "Tab", { ctrlKey: true, shiftKey: true }), parseChord("ctrl+shift+tab"), true)).toBe(true);
    expect(matchesChord(event("BracketLeft", "[", { metaKey: true }), parseChord("mod+["), true)).toBe(true);
    expect(formatChord("ctrl+tab", true)).toBe("⌃Tab");
    expect(formatChord("ctrl+tab", false)).toBe("Ctrl+Tab");
    expect(formatChord("mod+/", true)).toBe("⌘/");
    expect(formatChord("alt+arrowup", true)).toBe("⌥↑");
    expect(canonicalChord("ctrl+tab")).not.toBe(canonicalChord("mod+tab"));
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
    expect(match(key("KeyK", 0, { metaKey: true }), "field")).toEqual({ kind: "run", value: "mod+k" });
    expect(match(key("Slash", 1, { shiftKey: true, key: "?" }), "page")).toEqual({ kind: "run", value: "?" });
    expect(match(key("Slash", 2, { shiftKey: true, key: "?" }), "field")).toBeNull();
    expect(match(key("ArrowDown", 3, { altKey: true, key: "ArrowDown" }), "field")).toEqual({ kind: "run", value: "alt+arrowdown" });
  });

  it("keeps whileTyping: false chords out of text fields with text, mod/alt included", () => {
    const match = createShortcutMatcher(
      [
        { value: "next", chords: parseShortcut("alt+arrowdown"), whileTyping: false },
        { value: "palette", chords: parseShortcut("mod+k") },
      ],
      true,
    );
    expect(match(key("ArrowDown", 0, { altKey: true, key: "ArrowDown" }), "field")).toBeNull();
    expect(match(key("ArrowDown", 1, { altKey: true, key: "ArrowDown" }), "page")).toEqual({ kind: "run", value: "next" });
    expect(match(key("KeyK", 2, { metaKey: true }), "field")).toEqual({ kind: "run", value: "palette" });
  });

  it("runs whileTyping: false chords from an empty field, but never a plain key or a sequence there", () => {
    const match = createShortcutMatcher(
      [
        { value: "bot 2", chords: parseShortcut("mod+2"), whileTyping: false },
        { value: "sheet", chords: parseShortcut("?") },
        { value: "home", chords: parseShortcut("g h") },
      ],
      true,
    );
    expect(match(key("Digit2", 0, { metaKey: true }), "empty-field")).toEqual({ kind: "run", value: "bot 2" });
    expect(match(key("Slash", 1, { shiftKey: true, key: "?" }), "empty-field")).toBeNull();
    expect(match(key("KeyG", 2), "empty-field")).toBeNull();
    expect(match(key("KeyH", 3), "empty-field")).toBeNull();
  });

  it("runs a sequence when the next key follows in time", () => {
    const match = createShortcutMatcher(bind("g h", "g s"), true);
    expect(match(key("KeyG", 0), "page")).toEqual({ kind: "pending" });
    // Holding Shift in between does not break the sequence.
    expect(match(key("ShiftLeft", 100, { key: "Shift", shiftKey: true }), "page")).toBeNull();
    expect(match(key("KeyH", 400), "page")).toEqual({ kind: "run", value: "g h" });
    expect(match(key("KeyH", 500), "page")).toBeNull();
  });

  it("drops a sequence on a timeout, another key, typing, or a disabled command", () => {
    const match = createShortcutMatcher(bind("g h", "?"), true);
    match(key("KeyG", 0), "page");
    expect(match(key("KeyH", SEQUENCE_TIMEOUT_MS + 1), "page")).toBeNull();
    match(key("KeyG", 5_000), "page");
    expect(match(key("KeyX", 5_100), "page")).toBeNull();
    expect(match(key("KeyH", 5_200), "page")).toBeNull();
    match(key("KeyG", 9_000), "page");
    expect(match(key("KeyH", 9_100), "field")).toBeNull();
    expect(match(key("KeyG", 9_200), "field")).toBeNull();
    match(key("KeyG", 12_000), "page");
    expect(match(key("KeyH", 12_100), "page", () => false)).toBeNull();
    // A key that ends a sequence attempt can still be its own shortcut.
    match(key("KeyG", 15_000), "page");
    expect(match(key("Slash", 15_100, { shiftKey: true, key: "?" }), "page")).toEqual({ kind: "run", value: "?" });
  });
});

describe("filterCommands", () => {
  const context = {
    navigate: () => {},
    selection: NO_SELECTION,
    shell: { openPalette: () => {}, toggleDetails: () => {}, setDetailsOpen: () => {}, toggleSidebar: () => {} },
  } satisfies CommandContext;
  const commands: Array<Command> = [
    { id: "a", title: "Switch between light and dark", group: "Appearance", keywords: ["theme"], run: () => {} },
    { id: "b", title: "Open settings", group: "Navigation", run: () => {} },
    { id: "c", title: "Hidden", when: () => false, run: () => {} },
  ];

  it("groups, filters by words and keywords, and honours when()", () => {
    // Groups outside the empty palette's order keep their registration order.
    expect(filterCommands(commands, "", context).map((group) => group.value)).toEqual(["Appearance", "Navigation"]);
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
    expect(ids("")).toEqual(["jump:inbox", "jump:cos", "stop"]);
    expect(ids("cos")).toEqual(["jump:cos"]);
    expect(ids("inbtri")).toEqual(["jump:inbox"]);
    expect(ids("stop")[0]).toBe("stop");
    expect(ids("go home")).toEqual([]);
  });

  it("leads the empty palette with the Bots, actions and settings (Grok's), whatever registered first", () => {
    const listed: Array<Command> = [
      { id: "account", title: "Account", group: "Navigation", run: () => {} },
      { id: "general", title: "Settings › General", group: "Settings", run: () => {} },
      { id: "theme", title: "Toggle theme", group: "Appearance", run: () => {} },
      { id: "stop", title: "Stop all running Bots", group: "Actions", run: () => {} },
      { id: "jump", title: "Inbox Triage", group: "Bots", run: () => {} },
    ];
    expect(filterCommands(listed, "", context).map((group) => group.value)).toEqual(["Bots", "Actions", "Settings", "Navigation", "Appearance"]);
    // Typing ranks by match instead.
    expect(filterCommands(listed, "theme", context).map((group) => group.value)).toEqual(["Appearance"]);
  });
  it("ranks a whole word over a prefix over a word start over mid-word (T3 #24032), ties in registration order", () => {
    const listed: Array<Command> = [
      { id: "oauth", title: "OAuth apps", run: () => {} },
      { id: "author", title: "Authors", run: () => {} },
      { id: "sign-auth", title: "Sign in auth", run: () => {} },
      { id: "first", title: "Auth codes", run: () => {} },
      { id: "second", title: "Auth tokens", run: () => {} },
      { id: "keys", title: "Keys", keywords: ["auth"], run: () => {} },
    ];
    const ids = (query: string) => filterCommands(listed, query, context).flatMap((group) => group.items.map((item) => item.value));
    expect(ids("auth")).toEqual(["first", "second", "sign-auth", "author", "keys", "oauth"]);
    // The same query again: the same order (typing never shuffles equal rows).
    expect(ids("auth")).toEqual(ids("auth "));
  });

  it("lists messages strictly below every ranked group, and only messages for a quoted query", () => {
    const ranked: Array<Command> = [
      { id: "jump:inbox", title: "Inbox Triage", group: "Bots", run: () => {} },
      { id: "settings", title: "Open settings", group: "Navigation", run: () => {} },
    ];
    const messages: Array<Command> = [{ id: "search.messages:t1", title: "Inbox Triage", group: "Messages", run: () => {} }];
    const labels = (query: string, messagesOnly = false, matched = messages) => paletteGroups(ranked, matched, { raw: query, messagesOnly }, context).map((group) => group.value);
    expect(labels("inbox")).toEqual(["Bots", "Messages"]);
    expect(labels("inbox", true)).toEqual(["Messages"]);
    // A late message answer only appends: the rows above are the same objects, in the same places.
    const before = paletteGroups(ranked, [], { raw: "inbox", messagesOnly: false }, context);
    const after = paletteGroups(ranked, messages, { raw: "inbox", messagesOnly: false }, context);
    expect(after.slice(0, before.length)).toEqual(before);
  });

  it("is Grok's short list until the user types: the top sources, then only the commands that say rest, in that order", () => {
    const top: Array<Command> = [{ id: "roster.jump:inbox", title: "Inbox Triage", group: "Bots", run: () => {} }];
    const registered: Array<Command> = [
      { id: "new-blank", title: "New blank Bot", group: "Bots", run: () => {} },
      { id: "updates", title: "Check for updates", group: "Actions", rest: 50, run: () => {} },
      { id: "new", title: "New Bot…", group: "Actions", rest: 10, run: () => {} },
      { id: "general", title: "Settings › General", group: "Settings", rest: 100, run: () => {} },
    ];
    const bottom: Array<Command> = [{ id: "routines:r1", title: "Run Morning brief", group: "Routines", run: () => {} }];
    const shown = (typing: boolean, query: string) =>
      filterCommands(listedCommands({ top, registered, bottom, typing }), query, context).flatMap((group) => group.items.map((item) => item.value));
    expect(shown(false, "")).toEqual(["roster.jump:inbox", "new", "updates", "general"]);
    expect(shown(true, "bot")).toContain("new-blank");
    expect(shown(true, "morning")).toEqual(["routines:r1"]);
  });
});

describe("palette keys", () => {
  const bots: Array<Command> = ["a", "b", "c"].map((slug, index) => ({ id: `roster.jump:${slug}`, title: slug, shortcut: `mod+${index + 1}`, run: () => {} }));
  const press = (digit: string, extra: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean }>) => ({
    code: `Digit${digit}`,
    key: digit,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...extra,
  });

  it("answers a Bot's ⌘n (Ctrl+n off a Mac) from the palette's field, nothing past the Bots or without the modifier", () => {
    expect(commandForKey(press("2", { metaKey: true }), bots, true)?.id).toBe("roster.jump:b");
    expect(commandForKey(press("1", { ctrlKey: true }), bots, false)?.id).toBe("roster.jump:a");
    expect(commandForKey(press("4", { metaKey: true }), bots, true)).toBeNull();
    expect(commandForKey(press("2", {}), bots, true)).toBeNull();
    expect(commandForKey(press("2", { metaKey: true, altKey: true }), bots, true)).toBeNull();
  });
});
