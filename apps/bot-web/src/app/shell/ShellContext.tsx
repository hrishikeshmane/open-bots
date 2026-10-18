import { createContext, use } from "react";

import type { CommandContext, ShellControls } from "../registry/types";
import type { LayoutMode } from "./layout";
import { NO_SELECTION, type ShellSelection } from "./selection";

export interface ShellState extends ShellControls {
  readonly mode: LayoutMode;
  readonly selection: ShellSelection;
  readonly detailsOpen: boolean;
  readonly sidebarOpen: boolean;
  readonly paletteOpen: boolean;
  readonly setPaletteOpen: (open: boolean) => void;
  readonly commandContext: CommandContext;
}

const noop = () => {};

export const ShellContext = createContext<ShellState>({
  mode: "desktop",
  selection: NO_SELECTION,
  detailsOpen: false,
  sidebarOpen: true,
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
