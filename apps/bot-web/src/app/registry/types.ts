/**
 * The feature registry: how features plug into the app without editing
 * shared files. Each feature owns src/features/<feature>/ and exports a
 * FeatureDefinition as the default export of src/features/<feature>/register.ts.
 * src/features/index.ts collects them with import.meta.glob.
 */
import type { AnyRoute } from "@tanstack/react-router";
import type { ComponentType, ReactNode } from "react";

import type { LayoutMode } from "../shell/layout";
import type { ShellSelection } from "../shell/selection";

export interface RouteContext {
  /** Root route: full-screen pages outside the app shell (e.g. /pair). */
  readonly root: AnyRoute;
  /** The app shell layout (roster | main | details). Most routes go here. */
  readonly shell: AnyRoute;
}

/*
 * Route ownership. Each path belongs to exactly one feature; the router
 * throws at startup when two features register the same path.
 *   /bots/$slug          the chat core (Bot home chat)
 *   /rooms/$slug         group chats
 *   /bots/<reserved>     system pages (see RESERVED_SEGMENTS in shell/selection.ts),
 *                        e.g. /bots/new for the Bot lifecycle feature
 * To add pages "under" another feature's route, register flat shell routes
 * with the full path (/bots/$slug/memory); do not nest into routes you do not own.
 */

/**
 * Where a sidebar section renders. `account`: a row of the account menu (the owner row's popover on
 * desktop and tablet, the phone's account sheet), between Providers and Appearance.
 */
export type SidebarSlot = "top" | "main" | "footer" | "account";

export interface SidebarSection {
  /** Unique across features, e.g. "roster.bots". */
  readonly id: string;
  /** Lower renders first. 0-99 are reserved for core features. */
  readonly order: number;
  readonly slot?: SidebarSlot;
  readonly component: ComponentType;
}

export interface DetailsSectionProps {
  readonly selection: ShellSelection;
  /** "panel": in the Bot panel (its compact form); unset: a page of Bot settings. */
  readonly variant?: "panel";
}

export interface DetailsSection {
  readonly id: string;
  readonly order: number;
  /** The section's heading (and its accessible name when `bare`). */
  readonly title: string;
  /**
   * The section draws its own heading, or none (mockup: the Bot's identity has no heading;
   * "Routines" and "Memory" carry actions on the right).
   */
  readonly bare?: boolean;
  /** Render only when this returns true for the current selection (default: always). */
  readonly when?: (selection: ShellSelection) => boolean;
  readonly component: ComponentType<DetailsSectionProps>;
}

/**
 * A page of "{Name} settings" (shell design §5), the route modal at `/bots/$slug/edit?section=<id>`
 * (features/bots/BotSettingsPage.tsx): the left nav lists them in `order`, each renders today's
 * section component. `id` is the URL's `section` ("profile", "rules", "apps"…).
 */
export interface BotSettingsPage {
  readonly id: string;
  readonly order: number;
  /** The nav row and the crumb ("Sales Outbound settings › Rules"). */
  readonly title: string;
  readonly icon: ComponentType<{ readonly className?: string }>;
  readonly component: ComponentType<DetailsSectionProps>;
  /** Listed only where the install has it: "computer" (a Bot's browser; none on macOS today). */
  readonly requires?: "computer";
}

export interface ShellControls {
  readonly openPalette: () => void;
  readonly toggleDetails: () => void;
  readonly setDetailsOpen: (open: boolean) => void;
  /** Hides/shows the roster column on desktop and tablet (no-op on phones). */
  readonly toggleSidebar: () => void;
}

export interface ToolbarItemProps {
  readonly mode: LayoutMode;
}

/**
 * Buttons in the roster header. On desktop/tablet they sit in the brand row,
 * right of the brand; on phones they form the home bar (mockup: account
 * avatar on the left, search and + on the right). Render with
 * `<ToolbarButton>` from ~/app/shell/Toolbar so sizes follow the layout (44px
 * on phones). Registering any `start` item replaces the default account
 * button (which opens the account sheet with the sidebar footer sections).
 */
export interface ToolbarItem {
  readonly id: string;
  readonly order: number;
  readonly area: "start" | "end";
  readonly component: ComponentType<ToolbarItemProps>;
}

/**
 * Palette entries computed at render time (e.g. every Bot). `useCommands` is a React hook called
 * by the palette on every render while it is open: read atoms with hooks, return a stable array.
 * Ids are namespaced as "<source id>:<command id>". A source command's `shortcut` is shown and
 * works inside the palette, never globally: it must be a registered command's key (the Bots show
 * ⌘1…⌘9, the roster's "Go to Bot n").
 */
export interface PaletteSource {
  readonly id: string;
  /** Default group for its commands. */
  readonly group: string;
  /**
   * "top" lists its commands first, and in the empty palette (the Bots, like Grok's palette);
   * default "bottom": after the registered ones, and only once the user types. With a query,
   * everything ranks by match.
   */
  readonly placement?: "top" | "bottom";
  /** While nothing is typed, list only this many of its commands (all of them once typing). */
  readonly emptyLimit?: number;
  /**
   * The source matches the query itself (message search): `useCommands` gets the palette's query
   * (quotes taken off, bot-kit `parsePaletteQuery`) and returns only what matches, listed after
   * the ranked entries under its own group and never fuzzy-filtered. A quoted query lists only
   * these sources ("messages only").
   */
  readonly matchesQuery?: boolean;
  readonly useCommands: (query: string, options: { readonly messagesOnly: boolean }) => ReadonlyArray<Command>;
  /**
   * A line in the palette's footer while the source works or has news ("Searching messages…"),
   * else null: in the footer, so the list keeps its height while late results arrive (T3 #24343).
   * With nothing listed it is the empty state instead.
   */
  readonly useStatus?: (query: string, options: { readonly messagesOnly: boolean }) => string | null;
}

export interface CommandContext {
  /** A path, optionally with a "#hash" (a Settings section). */
  readonly navigate: (to: string) => void;
  readonly selection: ShellSelection;
  readonly shell: ShellControls;
}

export interface Command {
  /** Unique, namespaced by feature: "settings.toggle-theme". */
  readonly id: string;
  readonly title: string;
  /** Palette group heading, e.g. "Navigation", "Appearance". */
  readonly group?: string;
  readonly keywords?: ReadonlyArray<string>;
  /**
   * One chord, e.g. "mod+k", "mod+shift+l", "alt+1", or a sequence of plain
   * keys pressed one after another, e.g. "g h". `mod` is ⌘ on macOS and Ctrl
   * elsewhere. Shortcuts fire even while typing only if they use mod/alt.
   */
  readonly shortcut?: string;
  /**
   * false: the shortcut never fires while a text field has focus, even with mod/alt (keys the
   * field uses itself, like ⌥↑ moving the caret). Default: mod/alt chords fire while typing,
   * plain keys never do.
   */
  readonly whileTyping?: boolean;
  /** Shown before the title in the palette (e.g. a Bot's avatar). */
  readonly icon?: ReactNode;
  /** Shown after the title in the palette (e.g. a Bot's status). */
  readonly detail?: ReactNode;
  /** A second line under the title (e.g. a message's snippet). */
  readonly description?: ReactNode;
  /**
   * false: a shortcut only, left out of the palette (the shortcut sheet still
   * lists it), e.g. a second key for a command that is already listed.
   */
  readonly palette?: boolean;
  /**
   * true: about the keys themselves (the shortcut sheet), so the phone layout's palette leaves it
   * out, as the phone's account sheet does; its shortcut still fires where there are keys.
   */
  readonly keyboardOnly?: boolean;
  /**
   * Listed in the empty palette, in this order (Grok's few actions and the Settings sections);
   * without it a command appears only once the user types.
   */
  readonly rest?: number;
  readonly when?: (context: CommandContext) => boolean;
  /**
   * true: the shortcut also fires while the Settings modal is open (`[data-app-modal]`). Every
   * other shortcut stands down there, so a command added later can't act on the chat behind it.
   */
  readonly inModal?: boolean;
  readonly run: (context: CommandContext) => void | Promise<void>;
}

/**
 * A component mounted once inside the shell, outside every pane, whatever the
 * layout or route: dialogs that commands open (the shortcut sheet, a confirm)
 * and small live stores commands read. Render nothing until needed.
 */
export interface Overlay {
  readonly id: string;
  readonly component: ComponentType;
}

export interface MainHostProps {
  /** The route's params (`/bots/$slug` → `{ slug }`), from the URL, or the page's behind the modal. */
  readonly params: Readonly<Record<string, string>>;
}

/**
 * A page the shell renders itself in the main pane, in place of the route's Outlet, so it stays
 * mounted under the Settings modal (T3's `_chat` layout renders ThreadRouteView the same way). Its
 * route keeps the path, params and chunk preload but renders nothing (`component: hostedPage(...)`).
 * `path` is the route's full path, e.g. "/bots/$slug".
 */
export interface MainHost {
  readonly path: string;
  readonly component: ComponentType<MainHostProps>;
}

export interface FeatureDefinition {
  /** Unique feature id; matches its folder name under src/features/. */
  readonly id: string;
  readonly routes?: (context: RouteContext) => ReadonlyArray<AnyRoute>;
  readonly sidebar?: ReadonlyArray<SidebarSection>;
  readonly details?: ReadonlyArray<DetailsSection>;
  /** Pages of a Bot's settings modal ("{Name} settings"). */
  readonly botSettings?: ReadonlyArray<BotSettingsPage>;
  readonly commands?: ReadonlyArray<Command>;
  readonly toolbar?: ReadonlyArray<ToolbarItem>;
  readonly paletteSources?: ReadonlyArray<PaletteSource>;
  readonly overlays?: ReadonlyArray<Overlay>;
  readonly mainHosts?: ReadonlyArray<MainHost>;
}

export function defineFeature<const Feature extends FeatureDefinition>(feature: Feature): Feature {
  return feature;
}
