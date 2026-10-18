import { useSyncExternalStore } from "react";

/**
 * Responsive layouts from docs/hld/mockup.html:
 *   desktop >= 1180px  roster | main | details
 *   tablet  768-1179px roster | main, details as a drawer
 *   phone   < 768px    stacked screens (home = roster), details as a bottom sheet
 */
export type LayoutMode = "desktop" | "tablet" | "phone";

export const DESKTOP_MIN_WIDTH = 1180;
export const TABLET_MIN_WIDTH = 768;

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
