import { DiffPanelShell } from "@open-bots/bot-ui/components/DiffPanelShell";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { RightPanelSheet } from "@open-bots/bot-ui/components/RightPanelSheet";
import { Button } from "@open-bots/bot-ui/components/button";
import { SheetTitle } from "@open-bots/bot-ui/components/sheet";
import { lastInputWasPointer } from "@open-bots/bot-ui/lib/inputModality";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { SettingsIcon, XIcon } from "lucide-react";
import { CatchBoundary, ErrorComponent, Link, Outlet, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { registry } from "../../features";
import { useBotRecord } from "../../lib/bots";
import { readCssDuration } from "../../lib/cssTime";
import { useRoom } from "../../lib/rooms";
import type { CommandContext } from "../registry/types";
import { appModalOf, pathnameOf, startModalReturnTracking, type AppModalRoute, type PageRef } from "./appModal";
import { BackgroundChatContext } from "./BackgroundChat";
import { CommandPalette } from "./CommandPalette";
import { DetailsPane } from "./DetailsPane";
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
import { hasBotPanel, panelOpen, showsDetailsColumn, storedPanelOpen } from "./panel";
import { selectionFromPath, type ShellSelection } from "./selection";
import { ShellContext, type ShellState } from "./ShellContext";
import { SheetDone } from "./Toolbar";
import { Sidebar } from "./Sidebar";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { VersionSkewBanner } from "./VersionSkewBanner";

/** The page in the main pane: the leaf route's full path ("/bots/$slug"), its params and pathname. */
export interface ShownPage {
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly pathname: string;
}

const pageKey = (page: ShownPage) => `${page.path}\u0000${JSON.stringify(page.params)}`;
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

const DETAILS_KEY = "openbots:details-open";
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
 *   desktop  [sidebar 292px or the rail 64px | main], plus the Bot panel [details 280px] on a Bot's
 *            routes once opened (T3's DiffPanelShell). From 1100px the sidebar is open, the panel
 *            open or not (it narrows the chat, Grok); 980-1099px the rail.
 *   tablet   [rail | main], the Bot panel as T3's RightPanelSheet (768-979px)
 *   phone    one screen at a time: "/" is the roster, other routes are full
 *            screen with a back button; the Bot panel opens as a bottom sheet.
 * ⌘B switches open ↔ rail (layout.ts `toggleSidebarForm`). No motion on the width: the columns
 * change in one frame (T3's panel default is 0 ms). The sidebar's and the panel's edges resize them
 * (`PaneResizer`; a sidebar dragged under 160px folds to the rail, the rail dragged out opens it);
 * the widths are remembered and move the width table's threshold with them. Off a Bot's route
 * there is no panel and no toggle (`./panel`).
 */
export function AppShell() {
  const mode = useLayoutMode();
  const navigate = useNavigate();
  const router = useRouter();
  useEffect(() => startModalReturnTracking(router), [router]);
  // Under the Settings modal the frame keeps the page that opened it: its selection, panel and chat.
  const { modalOpen, shown } = useShownPage();
  const pathname = shown.pathname;
  const host = registry.mainHosts.find((entry) => entry.path === shown.path) ?? null;
  const selection = useMemo(() => selectionFromPath(pathname), [pathname]);
  const [desktopDetails, setDesktopDetails] = useState(() => storedPanelOpen(readStored(DETAILS_KEY)));
  const [sidebarPreference, setSidebarPreference] = useState(() => readStored(SIDEBAR_KEY) !== "false");
  const [sidebarOverride, setSidebarOverride] = useState<SidebarOverride | null>(null);
  const [widths, setWidths] = useState(readWidths);
  // The width table's threshold moves with the user's widths (1100px at the defaults).
  const room = useWindowAtLeast(sidebarRoomMinWidth(widths));
  const roomBesidePanel = useWindowAtLeast(sidebarBesidePanelMinWidth(widths));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Keyboard-initiated changes (⌘\, Esc, Enter on a focused toggle) open and close the tablet
  // sheet without animation; a tap or a click animates it. The latest input decides, when the
  // change is made: a sheet opened by ⌘\ still slides out under Done or a tap on the dim.
  const [drawerInstant, setDrawerInstant] = useState(false);
  const [columnFade, setColumnFade] = useState(false);

  const botPanel = hasBotPanel(selection);
  const detailsOpen = panelOpen({ mode, selection, stored: desktopDetails, sheet: drawerOpen });
  // Leaving a Bot's routes closes its sheet (the desktop column keeps its stored choice).
  useEffect(() => {
    if (!botPanel || modalOpen) setDrawerOpen(false);
  }, [botPanel, modalOpen]);
  const setDetailsOpen = useCallback(
    (open: boolean) => {
      // No panel off a Bot's route, nor under the Settings modal: ⌘\ and the rest do nothing there.
      if (!botPanel || modalOpen) return;
      if (mode === "desktop") {
        // A click fades the column's content in (150 ms); ⌘\ and other keys show it at once (shell design §5).
        setColumnFade(open && lastInputWasPointer());
        setDesktopDetails(open);
        writeFlag(DETAILS_KEY, open);
      } else {
        setDrawerInstant(!lastInputWasPointer());
        setDrawerOpen(open);
      }
    },
    [mode, botPanel, modalOpen],
  );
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
      selection,
      shell: { openPalette, toggleDetails, setDetailsOpen, toggleSidebar },
    }),
    [navigate, selection, openPalette, toggleDetails, setDetailsOpen, toggleSidebar],
  );
  useGlobalShortcuts(commandContext);

  const state = useMemo<ShellState>(
    () => ({
      mode,
      selection,
      pathname,
      modalOpen,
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
    [mode, selection, pathname, modalOpen, detailsOpen, sidebarOpen, form, paletteOpen, openPalette, toggleDetails, setDetailsOpen, toggleSidebar, commandContext],
  );

  const isHome = pathname === "/";
  // The sidebar is never fully hidden on desktop and tablet: open or the rail (shell design §4).
  const showSidebar = mode === "phone" ? isHome : true;
  const showMain = mode !== "phone" || !isHome;
  const showDetailsColumn = showsDetailsColumn({ mode, selection, stored: desktopDetails });
  const rosterColumn = form === "rail" ? ("rail" as const) : paneWidth(widths, "roster");
  const detailsColumn = showDetailsColumn ? paneWidth(widths, "details") : (false as const);
  const columns = mode === "phone" ? "minmax(0,1fr)" : frameColumns({ roster: rosterColumn, details: detailsColumn });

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
      <div
        // overflow-x-clip: nothing in the app widens the page past the viewport (QA MVP: a docked card at 390).
        className="grid h-dvh overflow-x-clip bg-canvas surface-grain"
        data-layout={mode}
        ref={frameRef}
        // Behind the Settings modal: still on screen, dimmed by its backdrop, out of reach.
        inert={modalOpen}
        data-testid="app-shell"
        style={{ gridTemplateColumns: columns }}
      >
        {showSidebar ? (
          <aside className="relative min-h-0 border-e border-border-soft max-md:border-e-0" data-sidebar-form={form}>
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
        ) : null}
        {showMain ? (
          <main className="flex min-h-0 min-w-0 flex-col" data-testid="main-pane">
            <VersionSkewBanner />
            {host !== null ? (
              // A hosted page (registry `mainHosts`): the same element whatever the route, so a chat
              // stays mounted under the modal. The Outlet's Suspense and error boundary, here.
              <BackgroundChatContext value={modalOpen}>
                <CatchBoundary errorComponent={ErrorComponent} getResetKey={() => pageKey(shown)}>
                  <Suspense fallback={null}>
                    <host.component params={shown.params} />
                  </Suspense>
                </CatchBoundary>
              </BackgroundChatContext>
            ) : modalOpen ? null : (
              <Outlet />
            )}
          </main>
        ) : null}
        {showDetailsColumn ? (
          // T3's panel frame; its header row holds only the toggle, borderless (calm-ui §1.8: no bar).
          <aside
            aria-label="Details"
            // The panel's header row (DiffPanelShell's first row) is title-bar space in a desktop app.
            data-app-region="panel"
            className="relative min-h-0 border-s border-border-soft bg-canvas [&_[data-surface-subheader]]:h-12 [&_[data-surface-subheader]]:border-transparent [&_[data-surface-subheader]]:bg-canvas"
          >
            <DiffPanelShell
              header={
                <>
                  <span />
                  <span className="-me-1 flex items-center gap-0.5">
                    <PanelSettingsGear selection={selection} />
                    {/* Grok's: a 36px round close on the panel's surface. */}
                    <Button aria-label="Close" className="size-9 rounded-full bg-bot-bubble text-muted-foreground hover:text-foreground" data-testid="details-close" onClick={() => setDetailsOpen(false)} size="icon" variant="ghost">
                      <XIcon />
                    </Button>
                  </span>
                </>
              }
              mode="sidebar"
            >
              <div className={cn("min-h-0 flex-1", columnFade && "enter-fade [--duration-enter:var(--duration-color)]")} data-fade={columnFade || undefined}>
                <DetailsPane />
              </div>
            </DiffPanelShell>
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
          </aside>
        ) : null}
      </div>
      {mode === "tablet" ? <TabletPanel instant={drawerInstant} onClose={() => setDetailsOpen(false)} open={detailsOpen} selection={selection} /> : null}
      {mode === "phone" ? (
        <Drawer onOpenChange={setDetailsOpen} open={detailsOpen} swipeDirection="down">
          {/* Auto height up to 92dvh (shell design §8): {Name}, the gear and Done, then the pane. */}
          <DrawerPopup className="max-h-[92dvh]" data-testid="details-drawer" side="bottom">
            <DrawerHandle />
            {/* The header row is a grab zone for every pointer (Base UI ignores mouse and pen drags that start inside the content). */}
            <div className="flex items-center gap-2 px-4 pt-1.5 pb-1">
              {/* A Bot's panel opens on its face and name (features/details/BotPanel): the title stays for screen readers. */}
              <DrawerTitle className={selection.kind === "bot" ? "sr-only" : "min-w-0 flex-1 truncate text-base font-semibold text-strong"}>
                <PanelTitle selection={selection} />
              </DrawerTitle>
              {selection.kind === "bot" ? <span aria-hidden="true" className="flex-1" /> : null}
              <PanelSettingsGear phone selection={selection} />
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

/** The panel's gear: "{Name} settings" (a Bot) or "{Room} settings" (a room), a route modal over the page. */
function PanelSettingsGear(props: { readonly selection: ShellSelection; readonly phone?: boolean; readonly quietFocus?: boolean }) {
  const { selection } = props;
  if (selection.kind !== "bot" && selection.kind !== "room") return null;
  const label = selection.kind === "bot" ? "Bot settings" : "Room settings";
  const link = selection.kind === "bot" ? <Link params={{ slug: selection.slug }} to="/bots/$slug/edit" /> : <Link params={{ slug: selection.slug }} to="/rooms/$slug/settings" />;
  return (
    <Button
      aria-label={label}
      // The sheet focuses it on open: its ring only after a key (a pointer opened it), never at once.
      className={cn("text-muted-foreground", props.phone && "size-11 rounded-full", props.quietFocus && "focus-visible:ring-0 focus-visible:ring-offset-0")}
      data-quiet-focus={props.quietFocus || undefined} data-testid="details-settings" render={link} size={props.phone ? "icon-xl" : "icon-xs"} title={label} variant="ghost">
      <SettingsIcon />
    </Button>
  );
}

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
  return <>{useRoom(props.slug).room?.name ?? "Room"}</>;
}

/**
 * The tablet's Bot panel: T3's RightPanelSheet with T3's panel frame inside, Done in its header.
 * Opened from the keyboard (⌘\) or under reduced motion it appears at once (T3 passes 0 while its
 * panel motion is off). The pane mounts only while the sheet is open or leaving (T3's
 * usePanelPresence), so a closed panel reads nothing.
 */
function TabletPanel(props: { readonly open: boolean; readonly instant: boolean; readonly onClose: () => void; readonly selection: ShellSelection }) {
  // The sheet's first control takes the focus on open without a ring; a key pressed in the open sheet
  // shows it (keyboard users see where they are as soon as they move).
  const [keyed, setKeyed] = useState(false);
  useEffect(() => {
    if (!props.open) return setKeyed(false);
    const onKey = () => setKeyed(true);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [props.open]);
  // In with --duration-panel, out with --duration-panel-exit (motion plan 006); T3's sheet takes one at a time.
  const durationMs = props.instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : props.open ? readCssDuration("--duration-panel", 300) : readCssDuration("--duration-panel-exit", 220);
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
        <div className="flex min-h-0 flex-1 flex-col [&_[data-surface-subheader]]:h-(--topbar-height)">
          <DiffPanelShell
            header={
              <>
                <SheetTitle className="sr-only">Details</SheetTitle>
                <span className="ms-auto flex items-center gap-1">
                  <PanelSettingsGear quietFocus={!keyed} selection={props.selection} />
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
