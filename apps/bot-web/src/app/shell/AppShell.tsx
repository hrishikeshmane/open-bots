import { DiffPanelShell } from "@open-bots/bot-ui/components/DiffPanelShell";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { RightPanelSheet } from "@open-bots/bot-ui/components/RightPanelSheet";
import { Button } from "@open-bots/bot-ui/components/button";
import { CLOSE_BUTTON_CLASS } from "@open-bots/bot-ui/components/dialog";
import { SheetTitle } from "@open-bots/bot-ui/components/sheet";
import { lastInputWasPointer } from "@open-bots/bot-ui/lib/inputModality";
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { XIcon } from "lucide-react";
import { CatchBoundary, ErrorComponent, Outlet, useNavigate, useRouter, useRouterState, useBlocker } from "@tanstack/react-router";
import { Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { registry } from "../../features";
import { useBotRecord } from "../../lib/bots";
import { readCssDuration } from "../../lib/cssTime";
import { useRoom } from "../../lib/rooms";
import type { CommandContext } from "../registry/types";
import { appModalOf, pathnameOf, startModalReturnTracking, type AppModalRoute, type PageRef } from "./appModal";
import { BackgroundChatContext } from "./BackgroundChat";
import { CommandPalette } from "./CommandPalette";
import { composerField, focusComposerWhenReady } from "./composerFocus";
import { DetailsPane, DetailsPanelLead, DetailsPanelTools } from "./DetailsPane";
import { beginPanelMove, playPanelMove, takeFrameMotions, type FrameMotions, type PanelMove } from "./frameMotion";
import {
  PANE_WIDTHS,
  RAIL_WIDTH,
  paneMaxWidth,
  paneWidth,
  parseStoredWidth,
  rosterDragOutcome,
  sidebarBesidePanelMinWidth,
  sidebarForm,
  sidebarRoomKey,
  sidebarRoomMinWidth,
  toggleSidebarForm,
  useLayoutMode,
  useWindowAtLeast,
  type Pane,
  type PaneWidths,
  type SidebarForm,
  type SidebarOverride,
} from "./layout";
import { PaneResizer } from "./PaneResizer";
import { leavePanel } from "../../features/details/panelNav";
import { hasBotPanel, PANEL_OPEN_KEY, panelOpen, showsDetailsColumn, storedPanelOpen } from "./panel";
import { selectionFromPath, type ShellSelection } from "./selection";
import { ShellContext, type ShellState } from "./ShellContext";
import { SheetDone } from "./Toolbar";
import { CatchingUpMark, LiveUpdatesNotice } from "./LiveUpdatesNotice";
import { ServerLinksBanner } from "./ServerLinksBanner";
import { Sidebar } from "./Sidebar";
import { useTypedAhead } from "./typedAhead";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { VersionSkewBanner } from "./VersionSkewBanner";

/** The page in the main pane: the leaf route's full path ("/bots/$slug"), its params and pathname. */
export interface ShownPage {
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly pathname: string;
}

const pageKey = (page: ShownPage) => `${page.path}\u0000${JSON.stringify(page.params)}`;
/** The shell's own host for a page (registry `mainHosts`), or null: the Outlet renders it. */
const hostOf = (page: ShownPage) => registry.mainHosts.find((entry) => entry.path === page.path) ?? null;
const shownOf = (page: PageRef): ShownPage => ({ ...page, pathname: pathnameOf(page) });

/**
 * Which page the main pane shows (T3's `_chat` layout): the current one, or under a route modal
 * (`staticData.modal`, ./appModal) the one that opened it, kept as it was. A modal opened cold (a
 * deep link, a reload) shows its own `behind` page (Settings: Home), where closing lands.
 */
export function useShownPage(): { readonly modalOpen: boolean; readonly shown: ShownPage } {
  const router = useRouter();
  // Read matches, not location, so the path agrees with the params (T3 `_chat.tsx`). Only a route
  // with a path names a page: a not-found ends on the root or the shell, never a host's path.
  const currentKey = useRouterState({
    select: (state) => {
      const leaf = state.matches.at(-1);
      if (leaf === undefined) return JSON.stringify({ path: "/", params: {}, pathname: "/", routeId: "" });
      const routed = !state.matches.some((match) => match.globalNotFound) && (router.routesById[leaf.routeId]?.options as { path?: string } | undefined)?.path !== undefined;
      return JSON.stringify({ path: routed ? leaf.fullPath : "", params: leaf.params, pathname: routed ? leaf.pathname : state.location.pathname, routeId: routed ? leaf.routeId : "" });
    },
  });
  const current = useMemo(() => JSON.parse(currentKey) as ShownPage & { readonly routeId: string }, [currentKey]);
  const modal = appModalOf(router.routesById[current.routeId]?.options as { staticData?: { modal?: AppModalRoute } } | undefined);
  const modalOpen = modal !== null;
  const page: ShownPage = useMemo(() => ({ path: current.path, params: current.params, pathname: current.pathname }), [current]);
  const [background, setBackground] = useState<ShownPage>(() => (modal !== null ? shownOf(modal.behind(current.params)) : page));
  if (!modalOpen && pageKey(background) !== pageKey(page)) setBackground(page);
  return { modalOpen, shown: modalOpen ? background : page };
}

const DETAILS_KEY = PANEL_OPEN_KEY;
/** The open Bot panel column's width on <html>, for what must stay clear of it (the toasts). */
export const DETAILS_COLUMN_VAR = "--details-column-width";
const SIDEBAR_KEY = "openbots:sidebar-open";

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // storage unavailable
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // storage unavailable
  }
}

function writeWidth(pane: Pane, width: number | null): void {
  try {
    if (width === null) window.localStorage.removeItem(PANE_WIDTHS[pane].storageKey);
    else window.localStorage.setItem(PANE_WIDTHS[pane].storageKey, String(width));
  } catch {
    // storage unavailable: the width holds for this session
  }
}

const readWidths = (): PaneWidths => ({
  roster: parseStoredWidth("roster", readStored(PANE_WIDTHS.roster.storageKey)),
  details: parseStoredWidth("details", readStored(PANE_WIDTHS.details.storageKey)),
});

/** The frame's columns: the sidebar (or the rail), the chat, the Bot panel while it shows. */
function frameColumns(input: { readonly roster: number | "rail"; readonly details: number | false }): string {
  const roster = input.roster === "rail" ? "var(--rail-width)" : `${input.roster}px`;
  return [roster, "minmax(0,1fr)", input.details === false ? null : `${input.details}px`].filter(Boolean).join(" ");
}

/**
 * The app frame, quiet at rest (simplify-v04 change 1, T3's P1; shell design §4's width table):
 *   desktop  [sidebar 292px or the rail 64px | main], plus the Bot panel [details 318px] on a Bot's
 *            routes once opened (T3's DiffPanelShell). The sidebar is open while the chat keeps
 *            424px beside it (it narrows the chat, Grok), the panel open or not; else the rail.
 *   tablet   [sidebar or rail | main], the Bot panel as T3's RightPanelSheet (768-979px)
 *   phone    one screen at a time: "/" is the roster, other routes are full
 *            screen with a back button; the Bot panel opens as a bottom sheet.
 * ⌘B switches open ↔ rail (layout.ts `toggleSidebarForm`). No motion on the width: the columns
 * change in one frame (T3's panel default is 0 ms); a pointer's panel toggle slides the panel and
 * glides the chat beside it (./frameMotion), drawn, not laid out. Another chat renders in the
 * background while this one stays painted (`deferred` below). The panes' edges resize them
 * (`PaneResizer`; a sidebar dragged under 160px folds to the rail, the rail dragged out opens it);
 * the widths are remembered and move the width table's threshold with them. Off a Bot's route
 * there is no panel and no toggle (`./panel`).
 */
/** Commits with the hosted page beside it (one Suspense boundary): the page is on screen. */
function Drawn(props: { readonly onDrawn: (drawn: true) => void }) {
  const { onDrawn } = props;
  useLayoutEffect(() => onDrawn(true), [onDrawn]);
  return null;
}

export function AppShell() {
  const mode = useLayoutMode();
  const navigate = useNavigate();
  const router = useRouter();
  useEffect(() => startModalReturnTracking(router), [router]);
  // Under the Settings modal the frame keeps the page that opened it: its selection, panel and chat.
  const { modalOpen, shown: target } = useShownPage();
  // Another Bot (a click, ⌘1…9, ⌃Tab, the palette): its chat renders in the background, in slices,
  // while this one stays painted, and the frame (chat, panel, columns, the row it highlights)
  // changes in one commit once it is ready: never an empty frame, never a render under the click;
  // ⌃Tab held down skips the chats in between. An Outlet page can't stay painted (the Outlet
  // follows the router at once). Commands step from where you are going (`targetSelection`).
  const deferred = useDeferredValue(target);
  const shown = hostOf(deferred) === null ? target : deferred;
  const pathname = shown.pathname;
  const host = hostOf(shown);
  const selection = useMemo(() => selectionFromPath(pathname), [pathname]);
  // Before the focus below: the words typed on the way are in the box when it takes the focus.
  useTypedAhead(router, shown, pageKey(shown) === pageKey(target));
  // A chat opened with a mouse or a key (a row, ⌘1…9, ⌃Tab, the palette): you can type at once.
  // Not on touch, where the focus would raise the keyboard.
  const openedChat = host !== null && hasBotPanel(selection) ? pageKey(shown) : null;
  useEffect(() => {
    if (openedChat === null || mode === "phone" || !window.matchMedia("(pointer: fine)").matches) return;
    return focusComposerWhenReady();
  }, [openedChat, mode]);
  const targetSelection = useMemo(() => selectionFromPath(target.pathname), [target.pathname]);
  const [desktopDetails, setDesktopDetails] = useState(() => storedPanelOpen(readStored(DETAILS_KEY)));
  const [sidebarPreference, setSidebarPreference] = useState(() => readStored(SIDEBAR_KEY) !== "false");
  const [sidebarOverride, setSidebarOverride] = useState<SidebarOverride | null>(null);
  const [widths, setWidths] = useState(readWidths);
  // The width table's thresholds move with the user's widths (716px, 1034px beside the panel, at the defaults).
  const room = useWindowAtLeast(sidebarRoomMinWidth(widths));
  const roomBesidePanel = useWindowAtLeast(sidebarBesidePanelMinWidth(widths));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Keyboard-initiated changes (⌘\, Esc, Enter on a focused toggle) open and close the tablet
  // sheet without animation; a tap or a click animates it. The latest input decides, when the
  // change is made: a sheet opened by ⌘\ still slides out under Done or a tap on the dim.
  const [drawerInstant, setDrawerInstant] = useState(false);
  // The desktop column's pointer move (./frameMotion): the next one waits for the columns to change;
  // a closing panel stays drawn over the chat (out of the grid) until it has slid away.
  const mainRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const motions = useRef<FrameMotions>({ main: null, panel: null });
  const pendingMove = useRef<PanelMove | null>(null);
  const [panelLeaving, setPanelLeaving] = useState(false);

  const botPanel = hasBotPanel(selection);
  const detailsOpen = panelOpen({ mode, selection, stored: desktopDetails, sheet: drawerOpen });
  // Leaving a Bot's routes closes its sheet (the desktop column keeps its stored choice).
  useEffect(() => {
    if (!botPanel || modalOpen) setDrawerOpen(false);
  }, [botPanel, modalOpen]);
  // Read when called, so opening a route modal leaves the shell's controls (and its context) as they were.
  const modalOpenNow = useRef(modalOpen);
  useLayoutEffect(() => {
    modalOpenNow.current = modalOpen;
  }, [modalOpen]);
  const setDetailsOpen = useCallback(
    (open: boolean) => {
      // No panel off a Bot's route, nor under the Settings modal: ⌘\ and the rest do nothing there.
      if (!botPanel || modalOpenNow.current) return;
      if (mode === "desktop") {
        // Closing the panel that holds the focus (Esc, its close) hands the focus to the message box, not to the page.
        if (!open && panelRef.current?.contains(document.activeElement)) {
          (composerField() ?? document.querySelector<HTMLElement>("[data-testid=chat-pill-toggle]"))?.focus({ preventScroll: true });
        }
        if (open !== desktopDetails) {
          // A click slides it; ⌘\ and other keys change it at once, a running slide included.
          const carried = takeFrameMotions(motions.current, mainRef.current, panelRef.current);
          const main = mainRef.current;
          pendingMove.current = lastInputWasPointer() && main !== null ? beginPanelMove(open ? "enter" : "exit", main, carried) : null;
          setPanelLeaving(!open && pendingMove.current !== null && !prefersReducedMotion());
        }
        setDesktopDetails(open);
        writeFlag(DETAILS_KEY, open);
      } else {
        setDrawerInstant(!lastInputWasPointer());
        setDrawerOpen(open);
      }
    },
    [mode, botPanel, desktopDetails],
  );
  // Back on a phone with the sheet up closes the sheet: it covers the chat, so leaving the chat under it is
  // a step too many. (Unsaved edits in it are asked about first, as by its own Done.)
  const backCloses = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    backCloses.current = mode === "phone" && detailsOpen ? () => leavePanel(() => setDetailsOpen(false)) : null;
  }, [mode, detailsOpen, setDetailsOpen]);
  const holdBack = useCallback(({ action }: { readonly action: string }) => {
    if (action !== "BACK" || backCloses.current === null) return false;
    backCloses.current();
    return true;
  }, []);
  useBlocker({ shouldBlockFn: holdBack, enableBeforeUnload: false });
  const toggleDetails = useCallback(() => setDetailsOpen(!detailsOpen), [detailsOpen, setDetailsOpen]);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  // The panel-open signal the sidebar's form reads: the Bot panel showing as a column.
  const panelColumn = showsDetailsColumn({ mode, selection, stored: desktopDetails });
  const formInput = { mode, room, panelColumn, roomBesidePanel, preference: sidebarPreference, override: sidebarOverride };
  const form = sidebarForm(formInput);
  // A ⌘B made in another room (another width class, the panel opened or closed) no longer applies.
  const roomKey = sidebarRoomKey(formInput);
  useEffect(() => {
    setSidebarOverride((override) => (override === null || override.room === roomKey ? override : null));
  }, [roomKey]);
  const sidebarOpen = form !== "rail";
  const toggleSidebar = useCallback(() => {
    const next = toggleSidebarForm({ mode, room, panelColumn, roomBesidePanel, preference: sidebarPreference, override: sidebarOverride });
    if (next.preference !== sidebarPreference) {
      writeFlag(SIDEBAR_KEY, next.preference);
      setSidebarPreference(next.preference);
    }
    setSidebarOverride(next.override);
  }, [mode, room, panelColumn, roomBesidePanel, sidebarPreference, sidebarOverride]);

  const commandContext = useMemo<CommandContext>(
    () => ({
      // "/settings#diagnostics": the hash goes as the router's own (a Settings section).
      navigate: (to) => {
        const [path, hash] = to.split("#", 2) as [string, string | undefined];
        void navigate(hash ? { to: path, hash } : { to: path });
      },
      selection: targetSelection,
      shell: { openPalette, toggleDetails, setDetailsOpen, toggleSidebar },
    }),
    [navigate, targetSelection, openPalette, toggleDetails, setDetailsOpen, toggleSidebar],
  );
  useGlobalShortcuts(commandContext);

  const state = useMemo<ShellState>(
    () => ({
      mode,
      selection,
      pathname,
      detailsOpen,
      sidebarOpen,
      sidebarForm: form,
      paletteOpen,
      setPaletteOpen,
      openPalette,
      toggleDetails,
      setDetailsOpen,
      toggleSidebar,
      commandContext,
    }),
    [mode, selection, pathname, detailsOpen, sidebarOpen, form, paletteOpen, openPalette, toggleDetails, setDetailsOpen, toggleSidebar, commandContext],
  );

  const isHome = pathname === "/";
  // A phone's push from the home to a chat: the chat mounts under the home (one grid cell, the home
  // on top) and the home steps aside in the commit that draws the chat, never an empty frame while
  // the chat's code and first render arrive. Back to the home: the next push waits again.
  const [chatDrawn, setChatDrawn] = useState(false);
  useLayoutEffect(() => {
    if (isHome) setChatDrawn(false);
  }, [isHome]);
  // The sidebar is never fully hidden on desktop and tablet: open or the rail (shell design §4). A
  // phone's home screen stays mounted under a chat, hidden: Back lands where you left the list.
  const hideSidebar = mode === "phone" && !isHome && (host === null || chatDrawn);
  const showMain = mode !== "phone" || !isHome;
  const phoneCell = mode === "phone" && "[grid-area:1/1]";
  const showDetailsColumn = showsDetailsColumn({ mode, selection, stored: desktopDetails });
  const rosterColumn = form === "rail" ? ("rail" as const) : paneWidth(widths, "roster");
  const detailsColumn = showDetailsColumn ? paneWidth(widths, "details") : (false as const);
  const columns = mode === "phone" ? "minmax(0,1fr)" : frameColumns({ roster: rosterColumn, details: detailsColumn });
  const showPanel = showDetailsColumn || panelLeaving;
  // The panel open and Esc in the message box with nothing there to close (its menu, a dictation,
  // an open popover take Esc first): Esc closes the panel, as it does inside it, and the box keeps
  // the focus (its own Esc would leave the field: that is the next Esc's).
  useEffect(() => {
    if (!showDetailsColumn) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || modalOpenNow.current) return;
      const field = composerField();
      if (field === null || event.target !== field) return;
      if (document.querySelector("[role=dialog], [role=alertdialog], [role=menu], [role=listbox]") !== null) return;
      event.preventDefault();
      setDetailsOpen(false);
      field.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showDetailsColumn, setDetailsOpen]);
  // Toasts sit at the chat's top right, clear of the Bot panel's tabs and close button (QA a-13):
  // bot-ui theme.css moves the toast viewport in by this width while the panel is a column.
  useLayoutEffect(() => {
    if (detailsColumn === false) return;
    const root = document.documentElement;
    root.style.setProperty(DETAILS_COLUMN_VAR, `${detailsColumn}px`);
    return () => {
      root.style.removeProperty(DETAILS_COLUMN_VAR);
    };
  }, [detailsColumn]);
  // The columns have changed: the pointer's move plays from where things were drawn.
  useLayoutEffect(() => {
    const move = pendingMove.current;
    pendingMove.current = null;
    if (move !== null) playPanelMove(move, motions.current, mainRef.current, panelRef.current, () => setPanelLeaving(false));
  }, [showDetailsColumn]);

  // A drag writes the grid's columns itself, once a frame, and renders only on release (T3's
  // useResizeDrag; never an inherited CSS variable, which would restyle the whole frame each frame).
  const frameRef = useRef<HTMLDivElement>(null);
  const previewColumns = (next: { readonly roster?: number | "rail"; readonly details?: number | false }) => {
    frameRef.current?.style.setProperty("grid-template-columns", frameColumns({ roster: rosterColumn, details: detailsColumn, ...next }));
  };
  const restoreColumns = () => frameRef.current?.style.setProperty("grid-template-columns", columns);
  const setWidth = (pane: Pane, width: number | null) => {
    writeWidth(pane, width);
    setWidths((current) => ({ ...current, [pane]: width }));
  };
  // ⌘B's own rules decide what folding or opening the sidebar means here (the stored choice, or this room's).
  const setSidebarForm = (next: Exclude<SidebarForm, "home">) => {
    if (form !== "home" && form !== next) toggleSidebar();
  };
  const maxOf = (pane: Pane) => () => paneMaxWidth(pane, { viewport: window.innerWidth, widths, form, panelColumn });

  return (
    <ShellContext value={state}>
      <CatchingUpMark />
      <div
        // overflow-clip: nothing inside grows the page past the viewport on either axis (QA MVP: a docked
        // card at 390; B1: a stray absolute span made it 3810px tall and scrollIntoView moved the whole
        // frame). Clip, not hidden: a clipped box is no scroller, so nothing can scroll it.
        // Phones: the room above an iOS keyboard (pwa/PhoneViewport); a landscape notch keeps clear of the frame.
        className="relative grid h-dvh overflow-clip bg-canvas max-md:h-[var(--app-height,100dvh)] pointer-coarse:ps-[env(safe-area-inset-left)] pointer-coarse:pe-[env(safe-area-inset-right)]"
        data-layout={mode}
        ref={frameRef}
        // Behind the Settings modal: still on screen, dimmed by its backdrop, out of reach.
        inert={modalOpen}
        data-testid="app-shell"
        style={{ gridTemplateColumns: columns }}
      >
        {/* Above the chat pane: a chat gliding back beside a closing panel passes under it, never over it. */}
        <aside className={cn("relative z-10 min-h-0 border-e border-border-soft max-md:border-e-0", phoneCell)} data-sidebar-form={form} hidden={hideSidebar}>
          <Sidebar />
          {mode === "phone" ? null : (
            <PaneResizer
              commit={(width) => {
                const outcome = rosterDragOutcome(width, maxOf("roster")());
                if (outcome.form === "open") setWidth("roster", outcome.width);
                setSidebarForm(outcome.form);
              }}
              dragMin={RAIL_WIDTH}
              edge="right"
              label="Resize sidebar"
              max={maxOf("roster")}
              min={PANE_WIDTHS.roster.min}
              pointerOnly={form === "rail"}
              preview={(width) => {
                const outcome = rosterDragOutcome(width, maxOf("roster")());
                previewColumns({ roster: outcome.form === "rail" ? "rail" : outcome.width });
              }}
              reset={() => {
                setWidth("roster", null);
                setSidebarForm("open");
              }}
              restore={restoreColumns}
              testId="sidebar-resizer"
              width={form === "rail" ? RAIL_WIDTH : paneWidth(widths, "roster")}
            />
          )}
        </aside>
        {showMain ? (
          <main className={cn("flex min-h-0 min-w-0 flex-col", phoneCell)} data-testid="main-pane" ref={mainRef}>
            <VersionSkewBanner />
            {/* A phone's is atop its home, the roster (RosterSection), which this pane is not. */}
            {mode === "phone" ? null : <ServerLinksBanner />}
            <LiveUpdatesNotice />
            {host !== null ? (
              // A hosted page (registry `mainHosts`): the same element whatever the route, so a chat
              // stays mounted under the modal. The Outlet's Suspense and error boundary, here.
              <BackgroundChatContext value={modalOpen}>
                <CatchBoundary errorComponent={ErrorComponent} getResetKey={() => pageKey(shown)}>
                  <Suspense fallback={null}>
                    <host.component params={shown.params} />
                    {mode === "phone" ? <Drawn onDrawn={setChatDrawn} /> : null}
                  </Suspense>
                </CatchBoundary>
              </BackgroundChatContext>
            ) : modalOpen ? null : (
              <Outlet />
            )}
          </main>
        ) : null}
        {showPanel ? (
          // T3's panel frame; its header row holds only the toggle, borderless (calm-ui §1.8: no bar).
          // Closing by a pointer it leaves the grid at once and slides away over the chat, out of reach.
          <aside
            aria-label={panelName(selection)}
            // The panel's header row (DiffPanelShell's first row) is title-bar space in a desktop app.
            data-app-region="panel"
            data-leaving={showDetailsColumn ? undefined : ""}
            inert={!showDetailsColumn}
            // Esc anywhere in the panel closes it, unless what has the focus used the key (a field, a menu).
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
              event.preventDefault();
              setDetailsOpen(false);
            }}
            ref={panelRef}
            className={cn(
              "min-h-0 border-s border-border-soft bg-canvas [&_[data-surface-subheader]]:h-12 [&_[data-surface-subheader]]:border-transparent [&_[data-surface-subheader]]:bg-canvas",
              showDetailsColumn ? "relative" : "absolute inset-y-0 end-0",
            )}
            style={showDetailsColumn ? undefined : { width: paneWidth(widths, "details") }}
          >
            <DiffPanelShell
              header={
                <>
                  {/* A Bot's sub-page: Back and its title; the panel's Share beside the close (DetailsPane). */}
                  <DetailsPanelLead />
                  <span className="-me-1 flex items-center gap-2">
                    <DetailsPanelTools />
                    <Button aria-label="Close" className={CLOSE_BUTTON_CLASS} data-testid="details-close" onClick={() => setDetailsOpen(false)} size="icon" variant="ghost">
                      <XIcon />
                    </Button>
                  </span>
                </>
              }
              mode="sidebar"
            >
              <div className="min-h-0 flex-1">
                <DetailsPane />
              </div>
            </DiffPanelShell>
            {showDetailsColumn ? (
              <PaneResizer
                commit={(width) => setWidth("details", Math.min(maxOf("details")(), Math.max(PANE_WIDTHS.details.min, Math.round(width))))}
                edge="left"
                label="Resize Bot panel"
                max={maxOf("details")}
                min={PANE_WIDTHS.details.min}
                preview={(width) => previewColumns({ details: Math.round(width) })}
                reset={() => setWidth("details", null)}
                restore={restoreColumns}
                testId="details-resizer"
                width={paneWidth(widths, "details")}
              />
            ) : null}
          </aside>
        ) : null}
      </div>
      {mode === "tablet" ? <TabletPanel instant={drawerInstant} onClose={() => setDetailsOpen(false)} open={detailsOpen} selection={selection} /> : null}
      {mode === "phone" ? (
        <Drawer onOpenChange={setDetailsOpen} open={detailsOpen} swipeDirection="down">
          {/* Auto height up to 92dvh (shell design §8): {Name} and Done, then the pane. */}
          <DrawerPopup className="max-h-[92dvh]" data-testid="details-drawer" side="bottom">
            <DrawerHandle />
            {/* The header row is a grab zone for every pointer (Base UI ignores mouse and pen drags that start inside the content). */}
            <div className="flex items-center gap-2 px-4 pt-1.5 pb-1">
              {/* A Bot's panel opens on its face and name (features/details/BotPanel): the title stays for screen readers. */}
              <DrawerTitle className={selection.kind === "bot" ? "sr-only" : "min-w-0 flex-1 truncate text-base font-semibold text-strong"}>
                <PanelTitle selection={selection} />
              </DrawerTitle>
              {/* Back and the sub-page's title take the row (a spacer beside them halved it: "Permissi…"). */}
              {selection.kind === "bot" ? <DetailsPanelLead /> : null}
              <DetailsPanelTools />
              <SheetDone mode={mode} onDone={() => setDetailsOpen(false)} />
            </div>
            <DrawerContent>
              <DetailsPane />
            </DrawerContent>
          </DrawerPopup>
        </Drawer>
      ) : null}
      {/* The Settings modal (its route renders AppRouteModal), over the frame above. */}
      {modalOpen ? <Outlet /> : null}
      <CommandPalette />
      {registry.overlays.map((overlay) => (
        <overlay.component key={overlay.id} />
      ))}
    </ShellContext>
  );
}

/** The panel's name for a screen reader (the shortcut sheet and the palette call a Bot's the Bot panel). */
const panelName = (selection: ShellSelection) => (selection.kind === "room" ? "Group chat panel" : "Bot panel");

/** The phone sheet's title: the Bot's (or room's) name. */
function PanelTitle(props: { readonly selection: ShellSelection }) {
  if (props.selection.kind === "room") return <RoomTitle slug={props.selection.slug} />;
  if (props.selection.kind === "bot") return <BotTitle slug={props.selection.slug} />;
  return <>Details</>;
}
function BotTitle(props: { readonly slug: string }) {
  return <>{useBotRecord(props.slug).record?.spec?.name ?? props.slug}</>;
}
function RoomTitle(props: { readonly slug: string }) {
  return <>{useRoom(props.slug).room?.name ?? "Group chat"}</>;
}

/**
 * The tablet's Bot panel: T3's RightPanelSheet with T3's panel frame inside, Done in its header.
 * Opened from the keyboard (⌘\) or under reduced motion it appears at once (T3 passes 0 while its
 * panel motion is off). The pane mounts only while the sheet is open or leaving (T3's
 * usePanelPresence), so a closed panel reads nothing.
 */
function TabletPanel(props: { readonly open: boolean; readonly instant: boolean; readonly onClose: () => void; readonly selection: ShellSelection }) {
  // In with --duration-panel, out with --duration-panel-exit (motion plan 006); T3's sheet takes one at a time.
  const durationMs = props.instant || prefersReducedMotion() ? 0 : props.open ? readCssDuration("--duration-panel", 300) : readCssDuration("--duration-panel-exit", 220);
  const [present, setPresent] = useState(props.open);
  useEffect(() => {
    if (props.open) {
      setPresent(true);
      return;
    }
    const timer = window.setTimeout(() => setPresent(false), durationMs);
    return () => window.clearTimeout(timer);
  }, [props.open, durationMs]);
  return (
    <RightPanelSheet animationDurationMs={durationMs} onClose={props.onClose} open={props.open}>
      {present || props.open ? (
        // The header row as tall as the page header (52px), so Done's focus ring clears the sheet's edge.
        // A phone on its side: the sheet's edge is the screen's, so its content clears the camera side and the home indicator.
        <div className="flex min-h-0 flex-1 flex-col pe-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] [&_[data-surface-subheader]]:h-(--topbar-height)" data-testid="tablet-panel-frame">
          <DiffPanelShell
            header={
              <>
                <SheetTitle className="sr-only">{panelName(props.selection)}</SheetTitle>
                <DetailsPanelLead />
                <span className="ms-auto flex items-center gap-2">
                  <DetailsPanelTools />
                  {/* 44px under a finger (a touch tablet), the pill's own size under a mouse. */}
                  <SheetDone className="pointer-coarse:h-11 pointer-coarse:px-4" mode="tablet" onDone={props.onClose} />
                </span>
              </>
            }
            mode="sheet"
          >
            <div className="min-h-0 flex-1" data-testid="details-drawer">
              <DetailsPane />
            </div>
          </DiffPanelShell>
        </div>
      ) : null}
    </RightPanelSheet>
  );
}
