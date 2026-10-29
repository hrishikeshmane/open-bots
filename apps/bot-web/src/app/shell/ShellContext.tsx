import { createContext, use } from "react";

import type { CommandContext, ShellControls } from "../registry/types";
import type { LayoutMode, SidebarForm } from "./layout";
import { NO_SELECTION, type ShellSelection } from "./selection";

export interface ShellState extends ShellControls {
  readonly mode: LayoutMode;
  readonly selection: ShellSelection;
  /**
   * The pathname of the page the shell shows: the router's, or under a route modal the page behind
   * it (which stays as it was). "Which page am I on" reads this, never the router's pathname.
   */
  readonly pathname: string;
  /** The Settings modal is open over the frame (which keeps the page that opened it). */
  readonly modalOpen: boolean;
  readonly detailsOpen: boolean;
  /** The sidebar is the open roster (or, on phones, the home screen), not the rail. */
  readonly sidebarOpen: boolean;
  /** The sidebar's form (layout.ts `sidebarForm`): "open", "rail" (64px of avatars) or "home" (phones). */
  readonly sidebarForm: SidebarForm;
  readonly paletteOpen: boolean;
  readonly setPaletteOpen: (open: boolean) => void;
  readonly commandContext: CommandContext;
}

const noop = () => {};

export const ShellContext = createContext<ShellState>({
  mode: "desktop",
  selection: NO_SELECTION,
  pathname: "/",
  modalOpen: false,
  detailsOpen: false,
  sidebarOpen: true,
  sidebarForm: "open",
  paletteOpen: false,
  setPaletteOpen: noop,
  openPalette: noop,
  toggleDetails: noop,
  setDetailsOpen: noop,
  toggleSidebar: noop,
  commandContext: {
    navigate: noop,
    selection: NO_SELECTION,
    shell: { openPalette: noop, toggleDetails: noop, setDetailsOpen: noop, toggleSidebar: noop },
  },
});

/** Layout mode, current selection and shell controls, for any component inside the shell. */
export function useShell(): ShellState {
  return use(ShellContext);
}
