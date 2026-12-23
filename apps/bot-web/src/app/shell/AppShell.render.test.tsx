// @vitest-environment jsdom
/**
 * Settings as a modal over the open chat (research 29 WP6, T3 #24847): the shell hosts the chat
 * pages (registry `mainHosts`), so opening and closing Settings never remounts the chat behind it;
 * the frame behind is inert and the chat knows it is in the background; Esc lands on the same
 * chat; a cold /settings (a deep link) has Home behind it and closes to `/`. Behind the modal the
 * shell's pathname is the chat's (review r1): the voice stopper keeps the chat's voice, presence
 * counts you as watching it. A modal names its own cold "behind" page (a Bot's settings: its chat).
 */
import { AppRouteModal } from "@open-bots/bot-ui/components/AppRouteModal";
import { createBrowserHistory, createMemoryHistory, createRootRoute, type RouterHistory, createRoute, createRouter, Outlet, RouterProvider, useRouter, type AnyRouter } from "@tanstack/react-router";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { MainHostProps } from "../registry/types";
import { useInBackground } from "./BackgroundChat";
import { useShell } from "./ShellContext";

const voice = vi.hoisted(() => ({ stops: 0 }));
vi.mock("../../features/voice/stopSignal", () => ({
  stopAllVoice: () => {
    voice.stops += 1;
  },
}));

const counts = { chat: 0, home: 0 };
/** The shell as its overlays see it. */
const shell: { current: ReturnType<typeof useShell> | null } = { current: null };

function FakeChat(props: MainHostProps) {
  const background = useInBackground();
  useEffect(() => {
    counts.chat += 1;
  }, []);
  return (
    <div data-background={background ? "" : undefined} data-slug={props.params.slug} data-testid="chat">
      <textarea data-testid="draft" />
      <textarea data-testid="composer-input" />
    </div>
  );
}

/** What the shell's overlays see: the shown pathname and the chat presence reports. */
function Probe() {
  const state = useShell();
  shell.current = state;
  const { pathname } = state;
  const watched = useWatchedChat();
  return <div data-pathname={pathname} data-testid="probe" data-watched={watched === null ? "" : `${watched.slug}:${watched.threadId ?? ""}`} />;
}

function FakeHome() {
  useEffect(() => {
    counts.home += 1;
  }, []);
  return <div data-testid="home" />;
}

vi.mock("../../features", () => ({
  registry: {
    features: [],
    sidebar: { top: [], main: [], footer: [] },
    details: [],
    commands: [],
    toolbar: { start: [], end: [] },
    paletteSources: [],
    overlays: [
      { id: "probe", component: () => <Probe /> },
      { id: "voice", component: () => <VoiceStopper /> },
    ],
    mainHosts: [
      { path: "/", component: FakeHome },
      { path: "/bots/$slug", component: FakeChat },
    ],
  },
}));
// The launcher's answer: guest sharing turned back off `turnedOffLastHour` times in the last hour.
const launcher = vi.hoisted(() => ({ turnedOffLastHour: 0 }));
vi.mock("../../features/connection/launcher", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useLauncher: () => ({
    state: "ok",
    info: { pinnedOff: { on: [], warning: null, lastTurnedOffAt: "2026-12-12T10:00:00.000Z", lastKeys: ["guestSharingEnabled"], turnedOffLastHour: launcher.turnedOffLastHour, pinFailingSince: null } },
  }),
}));
vi.mock("./CommandPalette", () => ({ CommandPalette: () => null }));
vi.mock("./DetailsPane", () => ({ DetailsPane: () => null, DetailsPanelLead: () => null, DetailsPanelTools: () => null }));
vi.mock("./Sidebar", () => ({ Sidebar: () => <div data-testid="sidebar" /> }));
vi.mock("./VersionSkewBanner", () => ({ VersionSkewBanner: () => null }));
vi.mock("./PageHeader", () => ({ DetailsToggle: () => null }));
vi.mock("./Toolbar", () => ({ SheetDone: () => null }));

// jsdom: a desktop window with a mouse, and no motion preference.
Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
window.matchMedia = ((query: string) => ({ matches: query === "(pointer: fine)", media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;

const { AppShell } = await import("./AppShell");
const { VoiceStopper } = await import("../../features/voice/VoiceStopper");
const { useWatchedChat } = await import("../../features/pwa/watchedChat");
const { closeAppModal, resetModalReturn } = await import("./appModal");
const { hostedPage } = await import("./mainHost");
const { registerPanelLeaveGuard } = await import("../../features/details/panelNav");
const { buildRouteTree } = await import("../router");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Settings() {
  const router = useRouter();
  return (
    <AppRouteModal label="Settings" onClose={() => closeAppModal(router)}>
      <p data-testid="settings">Settings</p>
    </AppRouteModal>
  );
}

const HOME = () => ({ path: "/", params: {} });
const BOT_CHAT = (params: Readonly<Record<string, string>>) => ({ path: "/bots/$slug", params: { slug: params.slug ?? "" } });

function makeRouter(initial: string, history: RouterHistory = createMemoryHistory({ initialEntries: [initial] })): AnyRouter {
  const root = createRootRoute({ component: Outlet });
  const shell = createRoute({ getParentRoute: () => root, id: "shell", component: AppShell });
  const routes = [
    createRoute({ getParentRoute: () => shell, path: "/", component: hostedPage() }),
    createRoute({ getParentRoute: () => shell, path: "/bots/$slug", component: hostedPage() }),
    createRoute({ getParentRoute: () => shell, path: "/bots/new", component: () => <div data-testid="new-bot" /> }),
    createRoute({ getParentRoute: () => shell, path: "/settings", component: Settings, staticData: { modal: { behind: HOME } } }),
    // The next package's shape: a Bot's settings, its chat behind it when opened cold.
    createRoute({ getParentRoute: () => shell, path: "/bots/$slug/bot-settings", component: Settings, staticData: { modal: { behind: BOT_CHAT } } }),
  ];
  return createRouter({ routeTree: root.addChildren([shell.addChildren(routes)]), history });
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let router: AnyRouter;

const settle = async () => {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
};

async function mount(initial: string, history?: RouterHistory) {
  router = makeRouter(initial, history);
  host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = createRoot(host!);
    root.render(<RouterProvider router={router} />);
  });
  await settle();
}

async function go(to: string, hash?: string) {
  await act(async () => {
    await router.navigate(hash ? { to, hash } : { to });
  });
  await settle();
}

async function escape() {
  await act(() => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  await settle();
}

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid=${id}]`);
const frame = () => q("app-shell");

beforeEach(() => {
  launcher.turnedOffLastHour = 0;
  voice.stops = 0;
  counts.chat = 0;
  counts.home = 0;
  resetModalReturn();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("Back on a phone with the panel's sheet up", () => {
  // The browser's own history: the in-memory one never asks what may hold a Back.
  const browser = () => {
    window.history.replaceState(null, "", "/");
    return createBrowserHistory();
  };
  const resize = (width: number) =>
    act(async () => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      window.dispatchEvent(new Event("resize"));
    });
  const back = async () => {
    await act(async () => router.history.back());
    await settle();
  };
  const sheet = async (open: boolean) => {
    await act(async () => shell.current!.setDetailsOpen(open));
    await settle();
  };
  afterEach(async () => {
    await resize(1440);
    window.history.replaceState(null, "", "/");
  });

  it("closes the sheet and stays in the chat; the next Back leaves it", async () => {
    await resize(390);
    await mount("/", browser());
    await go("/bots/ana");
    await sheet(true);
    expect(shell.current!.detailsOpen).toBe(true);
    await back();
    expect(shell.current!.detailsOpen).toBe(false);
    expect(router.state.location.pathname).toBe("/bots/ana");
    await back();
    expect(router.state.location.pathname).toBe("/");
  });

  it("asks first when something in the sheet isn't saved", async () => {
    await resize(390);
    await mount("/", browser());
    await go("/bots/ana");
    await sheet(true);
    let discard = () => {};
    const off = registerPanelLeaveGuard((then) => ((discard = then), false));
    await back();
    expect(shell.current!.detailsOpen).toBe(true);
    expect(router.state.location.pathname).toBe("/bots/ana");
    await act(async () => discard());
    expect(shell.current!.detailsOpen).toBe(false);
    off();
  });

  it("on a computer the panel is a column: Back leaves the chat as ever, and a link out of the sheet isn't held", async () => {
    await mount("/", browser());
    await go("/bots/ana");
    await sheet(true);
    await back();
    expect(router.state.location.pathname).toBe("/");
    await resize(390);
    await go("/bots/ana");
    await sheet(true);
    await go("/bots/new");
    expect(router.state.location.pathname).toBe("/bots/new");
  });
});

describe("Settings over the open chat", () => {
  it("keeps the chat mounted (one mount) through open and Esc, with its draft, and lands on it again", async () => {
    await mount("/bots/ana");
    expect(counts.chat).toBe(1);
    (q("draft") as HTMLTextAreaElement).value = "half a thought";

    await go("/settings", "general");
    expect(q("settings")).not.toBeNull();
    expect(q("chat")?.getAttribute("data-slug")).toBe("ana");
    expect(q("chat")?.hasAttribute("data-background")).toBe(true);
    expect(frame()?.hasAttribute("inert")).toBe(true);
    expect(counts.chat).toBe(1);

    // Section to section replaces the entry, as the nav's links do.
    await act(async () => {
      await router.navigate({ to: "/settings", hash: "safety", replace: true });
    });
    await settle();
    expect(counts.chat).toBe(1);

    await escape();
    expect(router.state.location.pathname).toBe("/bots/ana");
    expect(q("settings")).toBeNull();
    expect(q("chat")?.hasAttribute("data-background")).toBe(false);
    expect(frame()?.hasAttribute("inert")).toBe(false);
    expect((q("draft") as HTMLTextAreaElement).value).toBe("half a thought");
    expect(counts.chat).toBe(1);

    // Again: still the same chat.
    await go("/settings");
    await escape();
    expect(router.state.location.pathname).toBe("/bots/ana");
    expect(counts.chat).toBe(1);
  });

  it("closing steps back in history (Forward goes to Settings again), not a second copy of the chat", async () => {
    await mount("/bots/ana");
    await go("/settings");
    const before = router.history.length;
    await escape();
    expect(router.state.location.pathname).toBe("/bots/ana");
    expect(router.history.length).toBe(before);
    expect(router.history.canGoBack()).toBe(false);
  });

  it("a cold /settings deep link has Home behind it and closes to /", async () => {
    await mount("/settings#channels");
    expect(q("settings")).not.toBeNull();
    expect(q("home")).not.toBeNull();
    expect(frame()?.hasAttribute("inert")).toBe(true);
    await escape();
    expect(router.state.location.pathname).toBe("/");
    expect(q("settings")).toBeNull();
    // Home behind the modal is the Home you land on.
    expect(counts.home).toBe(1);
    expect(router.history.canGoBack()).toBe(false);
  });

  it("over a page the shell doesn't host, the main pane is empty behind it; a chat to chat move keeps the chat", async () => {
    await mount("/bots/new");
    expect(q("new-bot")).not.toBeNull();
    await go("/settings");
    expect(q("new-bot")).toBeNull();
    expect(q("settings")).not.toBeNull();
    await escape();
    expect(router.state.location.pathname).toBe("/bots/new");
    expect(q("new-bot")).not.toBeNull();

    await go("/bots/ana");
    await go("/bots/ben");
    expect(q("chat")?.getAttribute("data-slug")).toBe("ben");
    expect(counts.chat).toBe(1);
  });

  it("behind the modal the shell's pathname stays the chat's: presence watches it, its voice keeps going", async () => {
    await mount("/bots/ana");
    const probe = () => q("probe")!;
    expect(probe().getAttribute("data-pathname")).toBe("/bots/ana");
    expect(probe().getAttribute("data-watched")).toBe("ana:");
    await go("/settings", "general");
    expect(q("settings")).not.toBeNull();
    // Was "/settings": the active row went dark and the launcher saw nobody watching (a push fired).
    expect(probe().getAttribute("data-pathname")).toBe("/bots/ana");
    expect(probe().getAttribute("data-watched")).toBe("ana:");
    // Opening Settings over the chat stopped dictation and read-aloud.
    expect(voice.stops).toBe(0);
    await escape();
    expect(voice.stops).toBe(0);
    // Leaving the chat still stops them.
    await go("/bots/ben");
    expect(voice.stops).toBe(1);
    expect(probe().getAttribute("data-watched")).toBe("ben:");
  });

  it("a modal names its own cold behind page: a Bot's settings opened by a link has its chat behind and closes to it", async () => {
    await mount("/bots/ana/bot-settings");
    expect(q("settings")).not.toBeNull();
    expect(q("chat")?.getAttribute("data-slug")).toBe("ana");
    expect(q("chat")?.hasAttribute("data-background")).toBe(true);
    expect(q("probe")?.getAttribute("data-pathname")).toBe("/bots/ana");
    await escape();
    expect(router.state.location.pathname).toBe("/bots/ana");
    expect(q("chat")?.hasAttribute("data-background")).toBe(false);
    expect(counts.chat).toBe(1);
  });
});

describe("the keyboard in the shell", () => {
  const active = () => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName;
  const press = async (target: EventTarget, key: string) => {
    await act(() => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
    await settle();
  };

  it("a chat that opens takes the focus in its message box, and a character typed on the page goes there", async () => {
    await mount("/bots/ana");
    expect(active()).toBe("composer-input");
    await go("/bots/ben");
    expect(active()).toBe("composer-input");

    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    await press(document.body, "x");
    expect(active()).toBe("composer-input");

    (document.activeElement as HTMLElement).blur();
    await press(document.body, " ");
    expect(document.activeElement).toBe(document.body);
  });

  it("Esc in the Bot panel closes it and hands the focus to the message box", async () => {
    window.localStorage.setItem("openbots:details-open", "true");
    try {
      await mount("/bots/ana");
      const close = q("details-close")!;
      close.focus();
      await press(close, "Escape");
      expect(q("details-close")).toBeNull();
      expect(active()).toBe("composer-input");
    } finally {
      window.localStorage.removeItem("openbots:details-open");
    }
  });

  it("while the Bot panel is a column, its width is on <html> so toasts sit clear of its tabs (QA a-13)", async () => {
    window.localStorage.setItem("openbots:details-open", "true");
    const width = () => document.documentElement.style.getPropertyValue("--details-column-width");
    try {
      await mount("/bots/ana");
      expect(q("details-close")).not.toBeNull();
      expect(width()).toMatch(/^\d+px$/);
      const close = q("details-close")!;
      close.focus();
      await press(close, "Escape");
      expect(q("details-close")).toBeNull();
      expect(width()).toBe("");
    } finally {
      window.localStorage.removeItem("openbots:details-open");
    }
  });

  it("an address no feature claims says so inside the shell, beside the sidebar", async () => {
    router = createRouter({ routeTree: buildRouteTree(), history: createMemoryHistory({ initialEntries: ["/nope/xyz"] }) });
    host = document.createElement("div");
    document.body.append(host);
    await act(async () => {
      root = createRoot(host!);
      root.render(<RouterProvider router={router} />);
    });
    await settle();
    expect(q("sidebar")).not.toBeNull();
    expect(q("main-pane")?.querySelector("[data-testid=not-found]")?.textContent).toContain("Page not found");
  });
});

describe("a safety line where you are", () => {
  it("guest sharing turned back on 3 times in an hour: above the Bot's chat (where '/' lands with a Bot), opening Diagnostics", async () => {
    launcher.turnedOffLastHour = 2;
    await mount("/bots/ana");
    expect(q("server-links-notice")).toBeNull();
    act(() => root?.unmount());
    host?.remove();

    launcher.turnedOffLastHour = 3;
    await mount("/bots/ana");
    const notice = q("server-links-notice");
    expect(notice?.textContent).toBe("Guest sharing keeps turning back on: OpenBots turned it off 3 times in the last hour.");
    expect(notice?.closest("[data-testid=main-pane]")).not.toBeNull();
    expect(notice?.getAttribute("href")).toBe("/settings#diagnostics");
    // Every page has it, Home too.
    await go("/");
    expect(q("server-links-notice")).not.toBeNull();
  });
});
