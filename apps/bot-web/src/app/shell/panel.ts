/**
 * The panel (the details column, the tablet sheet, the phone's sheet): closed by default and only on
 * a Bot's routes and in a room (docs/design/simplify-v04.md change 1, T3's P1 "two regions at
 * rest"; shell design §5: a room's panel holds its Members). Pages without one (Home, New Bot, Get
 * ready, Settings, a raw chat) have neither the panel nor its toggle.
 */
import type { LayoutMode } from "./layout";
import type { ShellSelection } from "./selection";

/** Whether this route has a panel at all: a Bot's routes and a room. */
export const hasBotPanel = (selection: ShellSelection): boolean => selection.kind === "bot" || selection.kind === "room";

/**
 * The desktop column's stored choice: open only if the user opened it (and never closed it since);
 * nothing stored is closed. A stored "true" from before v0.4 stays open.
 */
export const storedPanelOpen = (stored: string | null): boolean => stored === "true";
/** Where that choice is kept (./AppShell writes it on every open and close). */
export const PANEL_OPEN_KEY = "openbots:details-open";

/** The desktop column shows on a Bot's route the user opened it on; tablets and phones use sheets. */
export const showsDetailsColumn = (input: { readonly mode: LayoutMode; readonly selection: ShellSelection; readonly stored: boolean }): boolean =>
  input.mode === "desktop" && hasBotPanel(input.selection) && input.stored;

/** What the shell reports as open: never off a Bot's route, whatever was stored or left open. */
export const panelOpen = (input: { readonly mode: LayoutMode; readonly selection: ShellSelection; readonly stored: boolean; readonly sheet: boolean }): boolean =>
  hasBotPanel(input.selection) && (input.mode === "desktop" ? input.stored : input.sheet);
