import { describe, expect, it } from "vite-plus/test";

import { registry } from "../../features";
import { hasBotPanel, panelOpen, showsDetailsColumn, storedPanelOpen } from "./panel";
import { selectionFromPath } from "./selection";

const bot = selectionFromPath("/bots/chief");

describe("the Bot panel (simplify-v04 change 1)", () => {
  it("is closed for anyone who never opened it; a stored open stays open", () => {
    expect(storedPanelOpen(null)).toBe(false);
    expect(storedPanelOpen("false")).toBe(false);
    expect(storedPanelOpen("true")).toBe(true);
    expect(storedPanelOpen("garbage")).toBe(false);
  });

  it("exists only on a Bot's routes and in a room", () => {
    for (const path of ["/bots/chief", "/bots/chief/chats/t~1", "/bots/chief/memory", "/rooms/offsite"]) expect(hasBotPanel(selectionFromPath(path))).toBe(true);
    for (const path of ["/", "/bots/new", "/welcome", "/settings", "/apps", "/threads/env/thread"]) expect(hasBotPanel(selectionFromPath(path))).toBe(false);
  });

  it("shows the desktop column only on a Bot's route, once opened", () => {
    expect(showsDetailsColumn({ mode: "desktop", selection: bot, stored: true })).toBe(true);
    expect(showsDetailsColumn({ mode: "desktop", selection: bot, stored: false })).toBe(false);
    expect(showsDetailsColumn({ mode: "desktop", selection: selectionFromPath("/"), stored: true })).toBe(false);
    expect(showsDetailsColumn({ mode: "tablet", selection: bot, stored: true })).toBe(false);
  });

  it("is never reported open off a Bot's route", () => {
    expect(panelOpen({ mode: "desktop", selection: selectionFromPath("/settings"), stored: true, sheet: false })).toBe(false);
    expect(panelOpen({ mode: "phone", selection: selectionFromPath("/"), stored: false, sheet: true })).toBe(false);
    expect(panelOpen({ mode: "tablet", selection: bot, stored: false, sheet: true })).toBe(true);
    expect(panelOpen({ mode: "desktop", selection: bot, stored: true, sheet: false })).toBe(true);
  });

  it("has no section registered for anything but a Bot (no server card, no raw-chat plumbing)", () => {
    const visibleOff = (path: string) => registry.details.filter((section) => !section.when || section.when(selectionFromPath(path))).map((section) => section.id);
    expect(visibleOff("/")).toEqual([]);
    expect(visibleOff("/threads/env/thread")).toEqual([]);
    expect(visibleOff("/bots/chief").length).toBeGreaterThan(0);
  });

  it("is toggled by ⌘\\ only where it exists", () => {
    const toggle = registry.commands.find((command) => command.id === "navigation.toggle-details")!;
    expect(toggle.when?.({ selection: bot } as never)).toBe(true);
    // A group chat has its panel too, from its composer as from anywhere (qa-2 c-12).
    expect(toggle.when?.({ selection: selectionFromPath("/rooms/offsite") } as never)).toBe(true);
    expect(toggle.when?.({ selection: selectionFromPath("/") } as never)).toBe(false);
    const grok = registry.commands.find((command) => command.id === "navigation.toggle-details-grok")!;
    expect(grok.when?.({ selection: selectionFromPath("/rooms/offsite") } as never)).toBe(true);
  });
});
