import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../connection/client", () => ({ t3: {} }));

import { acceleratorCaps, acceleratorFromKeys, claudeSignIn, desktopNotices, desktopSettings, followPalette, hexColour, providerSignIn, type DesktopBridge } from "./desktop";

type Row = Parameters<typeof desktopNotices>[1][number];
const row = (slug: string, status: Row["status"], extra: Partial<Row> = {}): Row => ({ slug, name: slug[0]!.toUpperCase() + slug.slice(1), status, pendingRequestId: null, handoffWaiting: false, ...extra });

describe("desktopNotices", () => {
  it("announces nothing on the first look", () => {
    expect(desktopNotices(null, [row("ana", "needs-you"), row("ben", "working")], null).notices).toEqual([]);
  });

  it("a Bot that finishes is done; one that asks needs you; one that breaks failed", () => {
    const before = desktopNotices(null, [row("ana", "working"), row("ben", "working"), row("cleo", "idle")], null).memory;
    const { notices } = desktopNotices(before, [row("ana", "unread"), row("ben", "needs-you", { pendingRequestId: "r1" }), row("cleo", "error")], null);
    expect(notices.map((notice) => [notice.slug, notice.kind, notice.title])).toEqual([
      ["ana", "done", "Ana is done"],
      ["ben", "needs-you", "Ben needs you"],
      ["cleo", "failed", "Cleo failed"],
    ]);
  });

  it("the Bot you are looking at gets no notice", () => {
    const before = desktopNotices(null, [row("ana", "working")], "ana").memory;
    expect(desktopNotices(before, [row("ana", "idle")], "ana").notices).toEqual([]);
    expect(desktopNotices(before, [row("ana", "idle")], null).notices.map((notice) => notice.title)).toEqual(["Ana is done"]);
  });

  it("a second card is news even while the Bot already needed you", () => {
    const before = desktopNotices(null, [row("ana", "needs-you", { pendingRequestId: "r1" })], null).memory;
    expect(desktopNotices(before, [row("ana", "needs-you", { pendingRequestId: "r1" })], null).notices).toEqual([]);
    expect(desktopNotices(before, [row("ana", "needs-you", { pendingRequestId: "r2" })], null).notices.map((notice) => notice.kind)).toEqual(["needs-you"]);
  });
});

describe("claudeSignIn", () => {
  const bridge = (extra: Partial<DesktopBridge> = {}): DesktopBridge => ({ version: 1, platform: "darwin", role: "main", report: () => undefined, notify: () => undefined, popOut: () => undefined, onNavigate: () => () => undefined, onSend: () => () => undefined, ...extra });

  it("the desktop app opens Terminal for the sign-in", () => {
    const signInToClaude = vi.fn();
    const way = claudeSignIn(bridge({ signInToClaude }));
    expect(way.kind).toBe("terminal");
    if (way.kind === "terminal") way.open();
    expect(signInToClaude).toHaveBeenCalledTimes(1);
  });

  it("a browser, or a desktop build from before, shows the command to copy", () => {
    expect(claudeSignIn(null).kind).toBe("copy");
    expect(claudeSignIn(bridge()).kind).toBe("copy");
  });

  it("Codex Bots get their own: Terminal for codex login, never Claude's", () => {
    const signInToClaude = vi.fn();
    const signInToCodex = vi.fn();
    const way = providerSignIn("codex", bridge({ signInToClaude, signInToCodex }));
    if (way.kind === "terminal") way.open();
    expect([signInToCodex.mock.calls.length, signInToClaude.mock.calls.length]).toEqual([1, 0]);
    expect(providerSignIn("codex", bridge({ signInToClaude })).kind).toBe("copy");
  });
});

describe("the Desktop app rows' bridge", () => {
  const base = { version: 1 as const, platform: "darwin", role: "main" as const, report: () => undefined, notify: () => undefined, popOut: () => undefined, onNavigate: () => () => undefined, onSend: () => () => undefined };
  const full = { ...base, getOpenAtLogin: vi.fn(), setOpenAtLogin: vi.fn(), getQuickAsk: vi.fn(), setQuickAsk: vi.fn() };

  it("is there only in the app's main window of a build that has it", () => {
    expect(desktopSettings(null)).toBeNull();
    expect(desktopSettings(base)).toBeNull();
    expect(desktopSettings({ ...full, role: "popout" })).toBeNull();
    expect(desktopSettings(full)?.platform).toBe("darwin");
  });
});

describe("acceleratorFromKeys", () => {
  const key = (code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ code, key: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

  it("makes the app's grammar: ⌘ on a Mac and Ctrl elsewhere are CmdOrCtrl", () => {
    expect(acceleratorFromKeys(key("Space", { altKey: true, shiftKey: true }), "linux")).toEqual({ kind: "accelerator", accelerator: "Alt+Shift+Space" });
    expect(acceleratorFromKeys(key("KeyJ", { metaKey: true }), "darwin")).toEqual({ kind: "accelerator", accelerator: "CmdOrCtrl+J" });
    expect(acceleratorFromKeys(key("KeyJ", { ctrlKey: true }), "linux")).toEqual({ kind: "accelerator", accelerator: "CmdOrCtrl+J" });
    expect(acceleratorFromKeys(key("KeyJ", { ctrlKey: true }), "darwin")).toEqual({ kind: "accelerator", accelerator: "Control+J" });
    expect(acceleratorFromKeys(key("Digit5", { metaKey: true }), "linux")).toEqual({ kind: "accelerator", accelerator: "Super+5" });
    expect(acceleratorFromKeys(key("F12", { altKey: true }), "linux")).toEqual({ kind: "accelerator", accelerator: "Alt+F12" });
    expect(acceleratorFromKeys(key("Slash", { altKey: true }), "linux")).toEqual({ kind: "accelerator", accelerator: "Alt+/" });
  });

  it("waits through modifiers, and refuses what would take a key from typing or isn't a key it knows", () => {
    expect(acceleratorFromKeys(key("ShiftLeft", { shiftKey: true }), "linux").kind).toBe("partial");
    expect(acceleratorFromKeys(key("KeyA"), "linux").kind).toBe("refused");
    expect(acceleratorFromKeys(key("KeyA", { shiftKey: true }), "linux").kind).toBe("refused");
    expect(acceleratorFromKeys(key("Enter", { altKey: true }), "linux").kind).toBe("refused");
    expect(acceleratorFromKeys(key("F13", { altKey: true }), "linux").kind).toBe("refused");
  });

  it("shows an accelerator as key caps", () => {
    expect(acceleratorCaps("Alt+Shift+Space", "darwin")).toEqual(["⌥", "⇧", "Space"]);
    expect(acceleratorCaps("CmdOrCtrl+Shift+K", "linux")).toEqual(["Ctrl", "Shift", "K"]);
  });
});

describe("hexColour (the window's background)", () => {
  it("reads a computed colour as #rrggbb, and nothing it can't be sure of", () => {
    expect(hexColour("rgb(18, 18, 18)")).toBe("#121212");
    expect(hexColour("rgba(252, 252, 252, 1)")).toBe("#fcfcfc");
    expect(hexColour("rgb(250 247 241)")).toBe("#faf7f1");
    expect(hexColour("#000000")).toBe("#000000");
    expect(hexColour("rgba(0, 0, 0, 0)")).toBeNull();
    expect(hexColour("color(srgb 1 1 1)")).toBeNull();
    expect(hexColour("rgb(300, 0, 0)")).toBeNull();
  });

  it("follows the page: sends the canvas once per change, nothing in a browser", async () => {
    const setWindowBackground = vi.fn();
    const setReducedMotion = vi.fn();
    const bridge = { version: 1 as const, platform: "linux", role: "main" as const, report: () => undefined, notify: () => undefined, popOut: () => undefined, onNavigate: () => () => undefined, onSend: () => () => undefined, setWindowBackground, setReducedMotion };
    const root = { dataset: {} as Record<string, string> };
    const doc = { body: {}, documentElement: root, defaultView: { getComputedStyle: () => ({ backgroundColor: colour }) } } as unknown as Document;
    let colour = "rgb(18, 18, 18)";
    const observed: Array<() => void> = [];
    vi.stubGlobal("MutationObserver", class { constructor(callback: () => void) { observed.push(callback); } observe() {} disconnect() {} });
    const stop = followPalette(bridge, doc);
    expect(setWindowBackground.mock.calls).toEqual([["#121212"]]);
    observed[0]!();
    colour = "rgb(0, 0, 0)";
    observed[0]!();
    expect(setWindowBackground.mock.calls).toEqual([["#121212"], ["#000000"]]);
    // Settings › Motion › Reduced reaches the app once per change.
    root.dataset.motion = "reduced";
    observed[0]!();
    observed[0]!();
    expect(setReducedMotion.mock.calls).toEqual([[false], [true]]);
    stop();
    vi.unstubAllGlobals();
    expect(followPalette(null, doc)).toBeTypeOf("function");
  });
});
