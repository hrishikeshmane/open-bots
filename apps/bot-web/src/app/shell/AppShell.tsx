import { DiffPanelShell } from "@open-bots/bot-ui/components/DiffPanelShell";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { RightPanelSheet } from "@open-bots/bot-ui/components/RightPanelSheet";
import { SheetTitle } from "@open-bots/bot-ui/components/sheet";
import { CatchBoundary, ErrorComponent, Outlet, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { registry } from "../../features";
import { readCssDuration } from "../../lib/cssTime";
import type { CommandContext } from "../registry/types";
import { appModalOf, pathnameOf, startModalReturnTracking, type AppModalRoute, type PageRef } from "./appModal";
import { BackgroundChatContext } from "./BackgroundChat";
import { CommandPalette } from "./CommandPalette";
import { DetailsPane } from "./DetailsPane";
import { useLayoutMode } from "./layout";
import { DetailsToggle } from "./PageHeader";
import { hasBotPanel, panelOpen, showsDetailsColumn, storedPanelOpen } from "./panel";
import { selectionFromPath } from "./selection";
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

/**
 * The app frame from docs/hld/mockup.html, quiet at rest (simplify-v04 change 1, T3's P1):
 *   desktop  [roster 264px | main], plus the Bot panel [details 280px] on a Bot's routes once
 *            opened (T3's DiffPanelShell: while it is open its header row holds the toggle)
 *   tablet   [roster | main], the Bot panel as T3's RightPanelSheet
 *   phone    one screen at a time: "/" is the roster, other routes are full
 *            screen with a back button; the Bot panel opens as a bottom sheet.
 * Off a Bot's route there is no panel and no toggle (`./panel`).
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Keyboard-initiated changes (⌘\, Esc, Enter on a focused toggle) open and close the tablet
  // sheet without animation; a tap or a click animates it. The latest input decides: a pointer
  // press clears the flag before its click lands, so a sheet opened by ⌘\ still slides out under
  // Done or a tap on the dim.
  const keyboardInput = useRef(false);
  const [drawerInstant, setDrawerInstant] = useState(false);
  useEffect(() => {
    const onKey = () => {
      keyboardInput.current = true;
    };
    const onPointer = () => {
      keyboardInput.current = false;
      setDrawerInstant(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);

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
        setDesktopDetails(open);
        writeFlag(DETAILS_KEY, open);
      } else {
        setDrawerInstant(keyboardInput.current);
        setDrawerOpen(open);
      }
    },
    [mode, botPanel, modalOpen],
  );
  const toggleDetails = useCallback(() => setDetailsOpen(!detailsOpen), [detailsOpen, setDetailsOpen]);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const sidebarOpen = mode === "phone" || sidebarPreference;
  const toggleSidebar = useCallback(() => {
    if (mode === "phone") return;
    setSidebarPreference((open) => {
      writeFlag(SIDEBAR_KEY, !open);
      return !open;
    });
  }, [mode]);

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
      paletteOpen,
      setPaletteOpen,
      openPalette,
      toggleDetails,
      setDetailsOpen,
      toggleSidebar,
      commandContext,
    }),
    [mode, selection, pathname, modalOpen, detailsOpen, sidebarOpen, paletteOpen, openPalette, toggleDetails, setDetailsOpen, toggleSidebar, commandContext],
  );

  const isHome = pathname === "/";
  const showSidebar = mode === "phone" ? isHome : sidebarOpen;
  const showMain = mode !== "phone" || !isHome;
  const showDetailsColumn = showsDetailsColumn({ mode, selection, stored: desktopDetails });
  const columns =
    mode === "phone"
      ? "minmax(0,1fr)"
      : [showSidebar ? "var(--roster-width)" : null, "minmax(0,1fr)", showDetailsColumn ? "var(--details-width)" : null]
          .filter(Boolean)
          .join(" ");

  return (
    <ShellContext value={state}>
      <div
        // overflow-x-clip: nothing in the app widens the page past the viewport (QA MVP: a docked card at 390).
        className="grid h-dvh overflow-x-clip bg-canvas surface-grain"
        data-layout={mode}
        // Behind the Settings modal: still on screen, dimmed by its backdrop, out of reach.
        inert={modalOpen}
        data-testid="app-shell"
        style={{ gridTemplateColumns: columns }}
      >
        {showSidebar ? (
          <aside className="min-h-0 border-e border-border-soft max-md:border-e-0">
            <Sidebar />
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
            className="min-h-0 border-s border-border-soft bg-canvas [&_[data-surface-subheader]]:h-12 [&_[data-surface-subheader]]:border-transparent [&_[data-surface-subheader]]:bg-canvas"
          >
            <DiffPanelShell
              header={
                <>
                  <span />
                  <DetailsToggle className="-me-1" />
                </>
              }
              mode="sidebar"
            >
              <div className="min-h-0 flex-1">
                <DetailsPane />
              </div>
            </DiffPanelShell>
          </aside>
        ) : null}
      </div>
      {mode === "tablet" ? <TabletPanel instant={drawerInstant} onClose={() => setDetailsOpen(false)} open={detailsOpen} /> : null}
      {mode === "phone" ? (
        <Drawer onOpenChange={setDetailsOpen} open={detailsOpen} swipeDirection="down">
          <DrawerPopup className="h-[92dvh]" data-testid="details-drawer" side="bottom">
            <DrawerHandle />
            <DrawerTitle className="sr-only">Details</DrawerTitle>
            <SheetDone className="absolute end-3.5 top-3.5 z-10" mode={mode} onDone={() => setDetailsOpen(false)} />
            {/* The pane scrolls below the floating Done (14 px + 44 px tall, under the 13 px handle).
                A margin, not padding: the strip above it stays a grab zone for every pointer (Base
                UI ignores mouse and pen drags that start inside the content). */}
            <DrawerContent className="mt-[46px]">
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

/**
 * The tablet's Bot panel: T3's RightPanelSheet with T3's panel frame inside, Done in its header.
 * Opened from the keyboard (⌘\) or under reduced motion it appears at once (T3 passes 0 while its
 * panel motion is off). The pane mounts only while the sheet is open or leaving (T3's
 * usePanelPresence), so a closed panel reads nothing.
 */
function TabletPanel(props: { readonly open: boolean; readonly instant: boolean; readonly onClose: () => void }) {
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
                {/* 44px under a finger (a touch tablet), the pill's own size under a mouse. */}
                <SheetDone className="ms-auto pointer-coarse:h-11 pointer-coarse:px-4" mode="tablet" onDone={props.onClose} />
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
