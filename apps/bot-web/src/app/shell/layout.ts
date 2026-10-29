import { useSyncExternalStore } from "react";

/**
 * Responsive layouts (shell design §4, the width table):
 *   desktop >= 980px   sidebar | main | the Bot panel as an inline column
 *   tablet  768-979px  rail | main, the Bot panel as T3's RightPanelSheet over the chat
 *   phone   < 768px    stacked screens (home = roster), the Bot panel as a bottom sheet
 * The panel's breakpoint is T3's (rightPanelLayout.ts, "(max-width: 980px)" for its sheet).
 * Within desktop the sidebar is open only where there's room (>= 1180px) and the panel is closed;
 * otherwise it is the rail (64px of avatars). ⌘B switches open ↔ rail at any width from 768px.
 */
export type LayoutMode = "desktop" | "tablet" | "phone";

/** From here the Bot panel is an inline column (T3's sheet below it). */
export const DESKTOP_MIN_WIDTH = 980;
export const TABLET_MIN_WIDTH = 768;
/** From here the sidebar is open by default (while the panel is closed); below it, the rail. */
export const SIDEBAR_ROOM_MIN_WIDTH = 1180;

export function layoutModeForWidth(width: number): LayoutMode {
  if (width >= DESKTOP_MIN_WIDTH) return "desktop";
  if (width >= TABLET_MIN_WIDTH) return "tablet";
  return "phone";
}

function subscribe(listener: () => void) {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

export function useLayoutMode(): LayoutMode {
  return useSyncExternalStore(
    subscribe,
    () => layoutModeForWidth(window.innerWidth),
    () => "desktop" as const,
  );
}

/** The window is wide enough for the open sidebar beside the chat (>= 1180px). */
export function useSidebarRoom(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.innerWidth >= SIDEBAR_ROOM_MIN_WIDTH,
    () => true,
  );
}

/** The sidebar's form: the open roster, the rail of avatars, or (phones) the home screen. */
export type SidebarForm = "open" | "rail" | "home";

/**
 * A ⌘B that applies only while the room it was pressed in lasts: below 1180px, or at 1180 and up
 * while the panel is open. `room` is the `sidebarRoomKey` it was pressed under.
 */
export interface SidebarOverride {
  readonly form: "open" | "rail";
  readonly room: string;
}

/** Which room the sidebar is in: a new one drops a ⌘B made in another. */
export const sidebarRoomKey = (input: { readonly room: boolean; readonly panelColumn: boolean }): string => `${input.room}:${input.panelColumn}`;

/**
 * The width table: open where there's room (>= 1180px) and the panel column is closed, unless
 * the stored preference ("openbots:sidebar-open", "open when there's room") says rail; the rail
 * everywhere else on desktop and tablet; the home screen on phones. A ⌘B made in this room wins.
 */
export function sidebarForm(input: {
  readonly mode: LayoutMode;
  /** The window is >= 1180px. */
  readonly room: boolean;
  /** The Bot panel shows as a column (the panel-open signal). */
  readonly panelColumn: boolean;
  /** The stored preference: open when there's room. */
  readonly preference: boolean;
  readonly override: SidebarOverride | null;
}): SidebarForm {
  if (input.mode === "phone") return "home";
  if (input.override !== null && input.override.room === sidebarRoomKey(input)) return input.override.form;
  return input.room && !input.panelColumn && input.preference ? "open" : "rail";
}

/**
 * What ⌘B changes: where there's room, the stored preference (and no override); elsewhere a
 * switch for this room only (the rail comes back when the room changes). Nothing on phones.
 */
export function toggleSidebarForm(input: Parameters<typeof sidebarForm>[0]): { readonly preference: boolean; readonly override: SidebarOverride | null } {
  const form = sidebarForm(input);
  if (form === "home") return { preference: input.preference, override: input.override };
  if (input.room && !input.panelColumn) return { preference: form !== "open", override: null };
  return { preference: input.preference, override: { form: form === "open" ? "rail" : "open", room: sidebarRoomKey(input) } };
}
