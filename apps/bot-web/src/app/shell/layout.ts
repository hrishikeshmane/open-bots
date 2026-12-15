import { useSyncExternalStore } from "react";

/**
 * Responsive layouts (shell design §4, the width table):
 *   desktop >= 980px   sidebar | main | the Bot panel as an inline column
 *   tablet  768-979px  rail | main, the Bot panel as T3's RightPanelSheet over the chat
 *   phone   < 768px    stacked screens (home = roster), the Bot panel as a bottom sheet
 * The panel's breakpoint is T3's (rightPanelLayout.ts, "(max-width: 980px)" for its sheet).
 * The sidebar stays open while the chat beside it keeps 424px (Grok's `--sand-chat-min-width`: a
 * 961px window still has its full sidebar), the Bot panel open or not: opening the panel narrows
 * the chat, never folds the sidebar until the chat would drop under that (Grok;
 * docs/design/grok-visual-gap.md §1). Below it the sidebar is the rail (64px of avatars). ⌘B
 * switches open ↔ rail at any width from 768px. A user's widths (a drag on a pane's edge) move the
 * threshold with them (`sidebarRoomMinWidth` 716px, `sidebarBesidePanelMinWidth` 1034px at the
 * default widths; GROK-PARITY #1).
 */
export type LayoutMode = "desktop" | "tablet" | "phone";

/** From here the Bot panel is an inline column (T3's sheet below it). */
export const DESKTOP_MIN_WIDTH = 980;
export const TABLET_MIN_WIDTH = 768;

export function layoutModeForWidth(width: number): LayoutMode {
  if (width >= DESKTOP_MIN_WIDTH) return "desktop";
  if (width >= TABLET_MIN_WIDTH) return "tablet";
  return "phone";
}

/**
 * The window's width, read once per resize, never during a render: React reads a store's snapshot
 * on every render of the shell, and window.innerWidth there can force a layout.
 */
let windowWidth: number | null = null;
const resized = new Set<() => void>();
function readWindowWidth(): number {
  if (windowWidth === null) {
    windowWidth = window.innerWidth;
    window.addEventListener("resize", () => {
      windowWidth = window.innerWidth;
      scale = null;
      for (const listener of resized) listener();
    });
  }
  return windowWidth;
}

function subscribe(listener: () => void) {
  readWindowWidth();
  resized.add(listener);
  return () => {
    resized.delete(listener);
  };
}

export function useLayoutMode(): LayoutMode {
  return useSyncExternalStore(
    subscribe,
    () => layoutModeForWidth(readWindowWidth()),
    () => "desktop" as const,
  );
}

/** The window is at least `minWidth` wide (the sidebar's room: `sidebarRoomMinWidth`, `sidebarBesidePanelMinWidth`). */
export function useWindowAtLeast(minWidth: number): boolean {
  return useSyncExternalStore(
    subscribe,
    () => readWindowWidth() >= minWidth,
    () => true,
  );
}

/**
 * The resizable columns (Grok's frame, T3's `useResizeDrag`): each pane's default, bounds and stored
 * width. A user width replaces the default everywhere the width table reads it, so the open
 * sidebar keeps its room beside the chat (and beside the panel) at its own width.
 */
export type Pane = "roster" | "details";

export const PANE_WIDTHS: Readonly<Record<Pane, { readonly fallback: number; readonly min: number; readonly max: number; readonly storageKey: string }>> = {
  roster: { fallback: 292, min: 220, max: 420, storageKey: "openbots:roster-width" },
  // Grok's panel is 318px (GROK-PARITY #6).
  details: { fallback: 318, min: 260, max: 520, storageKey: "openbots:details-width" },
};
export const RAIL_WIDTH = 64;
/** A sidebar dragged narrower than this lands on the rail (and dragged out of the rail past it, opens). */
export const RAIL_SNAP_WIDTH = 160;
/** The chat's least width beside the open sidebar, the panel open or not: under it, the rail. */
export const MAIN_ROOM_WIDTH = 424;
/** The chat's least width beside the rail and the panel: 980px less the rail and the default panel. */
export const MAIN_MIN_WIDTH = DESKTOP_MIN_WIDTH - RAIL_WIDTH - PANE_WIDTHS.details.fallback;

/** The user's widths; null keeps the default (the CSS token). */
export interface PaneWidths {
  readonly roster: number | null;
  readonly details: number | null;
}

export const DEFAULT_PANE_WIDTHS: PaneWidths = { roster: null, details: null };

export const clampPaneWidth = (pane: Pane, width: number): number => Math.round(Math.min(PANE_WIDTHS[pane].max, Math.max(PANE_WIDTHS[pane].min, width)));

/**
 * The browser's text size against its 16px default (type-scale): the panes' default widths grow
 * with it, so a Bot's name still fits the sidebar when a person asks for larger text. Read once and
 * on every resize (never during a render); 1 when there is no document or it can't be read, never
 * below 1 (a smaller text size keeps today's widths).
 */
let scale: number | null = null;
export function readTextScale(): number {
  if (scale === null) {
    const size = typeof document === "undefined" ? Number.NaN : Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    scale = Number.isFinite(size) && size > 16 ? size / 16 : 1;
  }
  return scale;
}

/** A user's width as they left it, else the pane's default at this text size. */
export const paneWidth = (widths: PaneWidths, pane: Pane, textScale: number = readTextScale()): number => widths[pane] ?? Math.round(PANE_WIDTHS[pane].fallback * textScale);

/** A stored width, clamped to today's bounds; anything else is no choice (the default). */
export function parseStoredWidth(pane: Pane, raw: string | null): number | null {
  if (raw === null || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? clampPaneWidth(pane, value) : null;
}

/** The open sidebar has room beside the chat from here (716px at the default width). */
export const sidebarRoomMinWidth = (widths: PaneWidths): number => paneWidth(widths, "roster") + MAIN_ROOM_WIDTH;

/** …and beside the open panel too (1034px at the default widths; a wider panel raises it). */
export const sidebarBesidePanelMinWidth = (widths: PaneWidths): number => paneWidth(widths, "roster") + paneWidth(widths, "details") + MAIN_ROOM_WIDTH;

/**
 * How wide a drag may make a pane in this window: never so wide that the width table would fold an
 * open sidebar (the chat keeps MAIN_ROOM_WIDTH beside the sidebar, the panel open or not;
 * MAIN_MIN_WIDTH beside the rail). Never below the pane's minimum.
 */
export function paneMaxWidth(pane: Pane, input: { readonly viewport: number; readonly widths: PaneWidths; readonly form: SidebarForm; readonly panelColumn: boolean }): number {
  const { viewport, widths, panelColumn } = input;
  const chat = MAIN_ROOM_WIDTH;
  const details = panelColumn ? paneWidth(widths, "details") : 0;
  let room: number;
  if (pane === "roster") {
    // The sidebar ends open: keep its room if an open sidebar can have any here.
    room = viewport - details - chat >= PANE_WIDTHS.roster.min ? viewport - details - chat : viewport - details - MAIN_MIN_WIDTH;
  } else if (input.form === "open" && viewport >= sidebarBesidePanelMinWidth(widths)) {
    room = viewport - paneWidth(widths, "roster") - MAIN_ROOM_WIDTH;
  } else {
    room = viewport - (input.form === "open" ? paneWidth(widths, "roster") : RAIL_WIDTH) - MAIN_MIN_WIDTH;
  }
  return Math.max(PANE_WIDTHS[pane].min, Math.min(PANE_WIDTHS[pane].max, Math.floor(room)));
}

/** Where a sidebar drag lands: the rail below the snap width, else an open sidebar at a clamped width. */
export type RosterDragOutcome = { readonly form: "rail" } | { readonly form: "open"; readonly width: number };

export function rosterDragOutcome(width: number, max: number = PANE_WIDTHS.roster.max): RosterDragOutcome {
  if (width < RAIL_SNAP_WIDTH) return { form: "rail" };
  return { form: "open", width: Math.min(max, clampPaneWidth("roster", width)) };
}

/** A keyboard step on a separator: arrows move 16px (Shift 64px), Home and End go to the bounds. */
export function keyboardPaneWidth(key: string, input: { readonly width: number; readonly min: number; readonly max: number; readonly shift: boolean; readonly edge: "left" | "right" }): number | null {
  const step = input.shift ? 64 : 16;
  const grow = input.edge === "right" ? "ArrowRight" : "ArrowLeft";
  const shrink = input.edge === "right" ? "ArrowLeft" : "ArrowRight";
  const next = key === grow ? input.width + step : key === shrink ? input.width - step : key === "Home" ? input.min : key === "End" ? input.max : null;
  return next === null ? null : Math.min(input.max, Math.max(input.min, next));
}

/** The sidebar's form: the open roster, the rail of avatars, or (phones) the home screen. */
export type SidebarForm = "open" | "rail" | "home";

/**
 * A ⌘B that applies only while the room it was pressed in lasts: where the open sidebar has no
 * room (the rail's widths). `room` is the `sidebarRoomKey` it was pressed under.
 */
export interface SidebarOverride {
  readonly form: "open" | "rail";
  readonly room: string;
}

/** Which room the sidebar is in: a new one drops a ⌘B made in another. */
export const sidebarRoomKey = (input: { readonly room: boolean; readonly panelColumn: boolean; readonly roomBesidePanel?: boolean }): string =>
  `${input.room}:${input.panelColumn}${input.panelColumn && input.roomBesidePanel ? ":beside" : ""}`;

/** Is there room for the open sidebar right now: beside the chat, and beside the panel too while it's open. */
const hasRoom = (input: { readonly room: boolean; readonly panelColumn: boolean; readonly roomBesidePanel?: boolean }): boolean =>
  input.room && (!input.panelColumn || input.roomBesidePanel === true);

/**
 * The width table: open where there's room (>= 716px; >= 1034px while the panel column is open), unless
 * the stored preference ("openbots:sidebar-open", "open when there's room") says rail; the rail
 * everywhere else on desktop and tablet; the home screen on phones. A ⌘B made in this room wins.
 */
export function sidebarForm(input: {
  readonly mode: LayoutMode;
  /** The window is >= `sidebarRoomMinWidth` (716px at the default widths). */
  readonly room: boolean;
  /** The Bot panel shows as a column (the panel-open signal). */
  readonly panelColumn: boolean;
  /** The window is >= `sidebarBesidePanelMinWidth` (1034px): the open sidebar fits beside the open panel. */
  readonly roomBesidePanel?: boolean;
  /** The stored preference: open when there's room. */
  readonly preference: boolean;
  readonly override: SidebarOverride | null;
}): SidebarForm {
  if (input.mode === "phone") return "home";
  if (input.override !== null && input.override.room === sidebarRoomKey(input)) return input.override.form;
  return hasRoom(input) && input.preference ? "open" : "rail";
}

/**
 * What ⌘B changes: where there's room, the stored preference (and no override); elsewhere a
 * switch for this room only (the rail comes back when the room changes). Nothing on phones.
 */
export function toggleSidebarForm(input: Parameters<typeof sidebarForm>[0]): { readonly preference: boolean; readonly override: SidebarOverride | null } {
  const form = sidebarForm(input);
  if (form === "home") return { preference: input.preference, override: input.override };
  if (hasRoom(input)) return { preference: form !== "open", override: null };
  return { preference: input.preference, override: { form: form === "open" ? "rail" : "open", room: sidebarRoomKey(input) } };
}
