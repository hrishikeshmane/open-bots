import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_PANE_WIDTHS,
  keyboardPaneWidth,
  layoutModeForWidth,
  paneMaxWidth,
  paneWidth,
  parseStoredWidth,
  rosterDragOutcome,
  sidebarBesidePanelMinWidth,
  sidebarForm,
  sidebarRoomMinWidth,
  type PaneWidths,
} from "./layout";

const formAt = (viewport: number, widths: PaneWidths, panelColumn: boolean) =>
  sidebarForm({
    mode: layoutModeForWidth(viewport),
    room: viewport >= sidebarRoomMinWidth(widths),
    roomBesidePanel: viewport >= sidebarBesidePanelMinWidth(widths),
    panelColumn,
    preference: true,
    override: null,
  });

describe("pane widths", () => {
  it("keeps the sidebar open while the chat beside it keeps 424px, the panel open or not (Grok)", () => {
    expect(sidebarRoomMinWidth(DEFAULT_PANE_WIDTHS)).toBe(292 + 424);
    expect(sidebarBesidePanelMinWidth(DEFAULT_PANE_WIDTHS)).toBe(292 + 318 + 424);
    // Grok's 961px window still has its full sidebar.
    expect(formAt(961, DEFAULT_PANE_WIDTHS, false)).toBe("open");
    expect(formAt(1034, DEFAULT_PANE_WIDTHS, true)).toBe("open");
    expect(formAt(1440, DEFAULT_PANE_WIDTHS, true)).toBe("open");
    expect(formAt(1033, DEFAULT_PANE_WIDTHS, true)).toBe("rail");
    expect(formAt(900, DEFAULT_PANE_WIDTHS, false)).toBe("open");
  });

  it("grows the panes' default widths with the browser's text size, never a user's width (type-scale)", () => {
    // At a 20px text size (1.25) a Bot's name in the 292px sidebar was cut ("Chief of St…").
    expect(paneWidth(DEFAULT_PANE_WIDTHS, "roster", 1.25)).toBe(365);
    expect(paneWidth(DEFAULT_PANE_WIDTHS, "details", 1.25)).toBe(398);
    expect(paneWidth({ roster: 300, details: null }, "roster", 1.25)).toBe(300);
    expect(paneWidth(DEFAULT_PANE_WIDTHS, "roster", 1)).toBe(292);
  });

  it("moves the thresholds with a user's widths", () => {
    const wide = { roster: 360, details: 400 };
    expect(sidebarRoomMinWidth(wide)).toBe(360 + 424);
    expect(sidebarBesidePanelMinWidth(wide)).toBe(360 + 400 + 424);
    expect(formAt(1183, wide, true)).toBe("rail");
    expect(formAt(1184, wide, true)).toBe("open");
    expect(formAt(800, wide, false)).toBe("open");
  });

  it("reads a stored width back clamped, and ignores anything that is not a number", () => {
    expect(parseStoredWidth("roster", "300")).toBe(300);
    expect(parseStoredWidth("roster", "9000")).toBe(420);
    expect(parseStoredWidth("roster", "12")).toBe(220);
    expect(parseStoredWidth("details", "333.6")).toBe(334);
    expect(parseStoredWidth("details", null)).toBeNull();
    expect(parseStoredWidth("details", "")).toBeNull();
    expect(parseStoredWidth("details", "wide")).toBeNull();
    expect(parseStoredWidth("details", "Infinity")).toBeNull();
  });

  it("never lets a drag widen a pane so far that the sidebar beside it would fold", () => {
    for (const viewport of [980, 1034, 1100, 1180, 1300, 1460, 1600, 1920]) {
      for (const panelColumn of [false, true]) {
        const widths = DEFAULT_PANE_WIDTHS;
        const before = formAt(viewport, widths, panelColumn);
        if (before !== "open") continue;
        const roster = paneMaxWidth("roster", { viewport, widths, form: before, panelColumn });
        expect(formAt(viewport, { ...widths, roster }, panelColumn)).toBe("open");
        if (panelColumn) {
          const details = paneMaxWidth("details", { viewport, widths, form: before, panelColumn });
          expect(formAt(viewport, { ...widths, details }, panelColumn)).toBe("open");
        }
      }
    }
    // Room to spare: the pane's own maximum.
    expect(paneMaxWidth("roster", { viewport: 1920, widths: DEFAULT_PANE_WIDTHS, form: "open", panelColumn: false })).toBe(420);
    expect(paneMaxWidth("details", { viewport: 1920, widths: DEFAULT_PANE_WIDTHS, form: "rail", panelColumn: true })).toBe(520);
    // A ⌘B-opened sidebar beside the panel at 990px: as wide as leaves the chat its 424px.
    expect(paneMaxWidth("roster", { viewport: 990, widths: DEFAULT_PANE_WIDTHS, form: "open", panelColumn: true })).toBe(990 - 318 - 424);
    // No room at all (the chat would keep less than 424px even beside the narrowest sidebar): the minimum, never less.
    expect(paneMaxWidth("roster", { viewport: 980, widths: { roster: null, details: 400 }, form: "open", panelColumn: true })).toBe(220);
  });

  it("folds a sidebar dragged under 160px to the rail, and clamps the rest", () => {
    expect(rosterDragOutcome(100)).toEqual({ form: "rail" });
    expect(rosterDragOutcome(159)).toEqual({ form: "rail" });
    expect(rosterDragOutcome(160)).toEqual({ form: "open", width: 220 });
    expect(rosterDragOutcome(301.4)).toEqual({ form: "open", width: 301 });
    expect(rosterDragOutcome(800)).toEqual({ form: "open", width: 420 });
    expect(rosterDragOutcome(380, 300)).toEqual({ form: "open", width: 300 });
  });

  it("steps from the keyboard toward the pane's growing side, within its bounds", () => {
    const sidebar = { width: 292, min: 220, max: 420, shift: false, edge: "right" as const };
    expect(keyboardPaneWidth("ArrowRight", sidebar)).toBe(308);
    expect(keyboardPaneWidth("ArrowLeft", sidebar)).toBe(276);
    expect(keyboardPaneWidth("ArrowRight", { ...sidebar, shift: true })).toBe(356);
    expect(keyboardPaneWidth("ArrowLeft", { ...sidebar, width: 225 })).toBe(220);
    expect(keyboardPaneWidth("Home", sidebar)).toBe(220);
    expect(keyboardPaneWidth("End", sidebar)).toBe(420);
    expect(keyboardPaneWidth("Enter", sidebar)).toBeNull();
    // The panel's edge is on its left: ← widens it.
    expect(keyboardPaneWidth("ArrowLeft", { ...sidebar, edge: "left" })).toBe(308);
  });
});
