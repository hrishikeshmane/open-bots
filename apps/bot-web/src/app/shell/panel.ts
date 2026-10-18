/**
 * The Bot panel (the details column, the tablet sheet, the phone's Bot sheet): closed by default
 * and only on a Bot's routes (docs/design/simplify-v04.md change 1, T3's P1 "two regions at rest").
 * Pages without a Bot (Home, New Bot, Get ready, Settings) have neither the panel nor its toggle.
 */
import type { LayoutMode } from "./layout";
import type { ShellSelection } from "./selection";

/** Whether this route has a Bot panel at all. */
export const hasBotPanel = (selection: ShellSelection): boolean => selection.kind === "bot";

/**
 * The desktop column's stored choice: open only if the user opened it (and never closed it since);
 * nothing stored is closed. A stored "true" from before v0.4 stays open.
 */
export const storedPanelOpen = (stored: string | null): boolean => stored === "true";

/** The desktop column shows on a Bot's route the user opened it on; tablets and phones use sheets. */
export const showsDetailsColumn = (input: { readonly mode: LayoutMode; readonly selection: ShellSelection; readonly stored: boolean }): boolean =>
  input.mode === "desktop" && hasBotPanel(input.selection) && input.stored;

/** What the shell reports as open: never off a Bot's route, whatever was stored or left open. */
export const panelOpen = (input: { readonly mode: LayoutMode; readonly selection: ShellSelection; readonly stored: boolean; readonly sheet: boolean }): boolean =>
  hasBotPanel(input.selection) && (input.mode === "desktop" ? input.stored : input.sheet);
