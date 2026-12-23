// @vitest-environment jsdom
/**
 * The chat header (shell design §3, Grok's): a Bot's home chat centres its face and name in a pill
 * that toggles the Bot panel, with one round panel toggle at the end and no chats menu beside it
 * (that lives in the panel's header). Share (`ChatShareMenu`) is the panel's, not the header's. A side chat reads `Bot › chat`, its title opening the chats menu: Home chat, the
 * five newest side chats with their time, Handoffs › when there are some, New chat, All chats… (Bot
 * settings › Chats), then Memory, Files and Computer, then Export chat.
 */
import type { BotChat } from "@open-bots/bot-kit/bots";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const navigate = vi.fn();
const start = vi.fn(async () => undefined);
const toggleDetails = vi.fn();
const setDetailsOpen = vi.fn();
let detailsOpen = false;
let mode: "desktop" | "phone" = "desktop";
// Today at noon, local time: the side chats' times stay "today" whenever the test runs (just after
// midnight they read "Yesterday" and the row loses its clock time; CI caught it at 00:02 UTC).
const NOON = new Date();
NOON.setHours(12, 0, 0, 0);
const at = (minutesAgo: number) => new Date(NOON.getTime() - minutesAgo * 60_000).toISOString();
const chat = (threadId: string, title: string, minutesAgo: number, extra: Partial<BotChat> = {}): BotChat =>
  ({ threadId, title, home: false, archived: false, routineId: null, handoffId: null, activityAt: at(minutesAgo), thread: {} as never, ...extra }) as BotChat;
const home = chat("t-home", "Home", 0, { home: true });
let chats = {
  home,
  chats: [chat("t1", "Draft for Acme", 5), chat("t2", "Two", 10), chat("t3", "Three", 15), chat("t4", "Four", 20), chat("t5", "Five", 25), chat("t6", "Six", 30), chat("t7", "From Ana", 1, { handoffId: "h1" })],
  archived: [] as ReadonlyArray<BotChat>,
  environmentId: "env",
  links: [],
};

vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; children: unknown; "data-testid"?: string; title?: string; className?: string }) =>
    createElement("a", { href: props.to, "data-testid": props["data-testid"], title: props.title, className: props.className }, props.children as never),
  useNavigate: () => navigate,
}));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode, detailsOpen, toggleDetails, setDetailsOpen, selection: { kind: "bot", slug: "sales" }, pathname: "/bots/sales" }) }));
vi.mock("../../lib/bots", () => ({ useBotChats: () => chats }));
vi.mock("../details/useNewChat", () => ({ useNewChat: () => ({ start, busy: false }) }));
const toast = vi.fn();
vi.mock("../../lib/toast", () => ({ toast: (input: unknown) => toast(input) }));
const saveChatExport = vi.fn(async (..._args: ReadonlyArray<unknown>): Promise<string | null> => null);
vi.mock("../../lib/chatFind", () => ({ saveChatExport: (...args: ReadonlyArray<unknown>) => saveChatExport(...args) }));
vi.mock("../../connection/hooks", () => ({ useActiveEnvironment: () => ({ environmentId: "env-1" }) }));
let computer: boolean | null = true;
vi.mock("../../connection/launcherComputer", () => ({ useComputerAvailable: () => computer }));
// Remote access, as the launcher's stream says it (Share's Copy link).
let remote: { status: "ready"; value: { state: "on" | "off"; urls: { web: string } | null } } | { status: "loading" } = { status: "loading" };
vi.mock("../../connection/launcherEvents", () => ({ useLauncherTopic: () => remote }));
vi.mock("../../connection/launcherTopics", () => ({ remoteTopic: {} }));
// The Bot panel's code is a chunk of its own (features/details/lazyPanel): the pill asks for it ahead of the tap.
const preloadBotPanel = vi.fn();
const preloadBotPanelWhenIdle = vi.fn();
vi.mock("../details/lazyPanel", () => ({ preloadBotPanel: () => preloadBotPanel(), preloadBotPanelWhenIdle: () => preloadBotPanelWhenIdle() }));

const { ChatHeader, ChatShareMenu, TitleMenu, titleMenuEntries } = await import("./ChatHeader");
const { MenuTrigger } = await import("@open-bots/bot-ui/components/menu");

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOON);
  preloadBotPanelWhenIdle.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  navigate.mockClear();
});
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
};
async function mountShare() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ChatShareMenu, { name: "Sales Outbound", slug: "sales", threadId: "t-home" })));
  await settle();
}
const header = (props: { sideChat?: { title: string } | null; slug?: string | null; loaded?: boolean }) =>
  createElement(ChatHeader, { bot: { name: "Sales Outbound", color: null, shape: null }, slug: props.slug === undefined ? "sales" : props.slug, threadId: "t-home", status: null, loaded: props.loaded ?? false, sideChat: props.sideChat ?? null });
async function mount(props: { sideChat?: { title: string } | null; slug?: string | null; loaded?: boolean }) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(header(props)));
  await settle();
}
const q = (selector: string) => document.querySelector<HTMLElement>(selector);
const classes = (element: Element | null) => (element?.getAttribute("class") ?? "").split(/\s+/u);

describe("titleMenuEntries", () => {
  it("lists the five newest side chats of the owner's and the handoffs apart", () => {
    const entries = titleMenuEntries(chats);
    expect(entries.recent.map((entry) => entry.threadId)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(entries.handoffs.map((entry) => entry.threadId)).toEqual(["t7"]);
  });
});

describe("the chat header", () => {
  it("centres the Bot in a pill that toggles its panel, one round toggle at the end; no Share, no chats menu beside it, no bar", async () => {
    detailsOpen = true;
    await mount({});
    const pill = q("[data-testid=chat-pill-toggle]")!;
    expect(pill.getAttribute("aria-pressed")).toBe("true");
    expect(q("[data-testid=chat-pill-toggle] [data-testid=chat-header-name]")?.textContent).toBe("Sales Outbound");
    expect(q("[data-testid=chat-title]")).toBeNull();
    // Share moved to the Bot panel's top bar (shell design §3).
    expect(q("[data-testid=chat-share]")).toBeNull();
    const toggle = q('[data-testid=chat-header] [aria-label="Toggle details"]')!;
    expect(pill.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.className).toContain("rounded-full");
    expect(q("[data-testid=chat-header]")?.className).not.toContain("border-b");
    expect(q("[data-testid=chat-access]")).toBeNull();
    act(() => pill.click());
    expect(toggleDetails).toHaveBeenCalledTimes(1);
  });

  it("lays a home chat's pill in the middle of three columns (start empty, the toggle at the end), not in a centred box with 12rem kept on both sides", async () => {
    // At a large text size the old box cut a long Bot's name with 12rem free on the start side,
    // where nothing sits. The grid lets the pill take that room first; the end keeps its own.
    await mount({});
    const header = q("[data-testid=chat-header]")!;
    expect(classes(header)).toContain("grid");
    expect(classes(header)).toContain("grid-cols-[minmax(0,1fr)_auto_1fr]");
    expect(header.children).toHaveLength(3);
    expect(header.children[0]!.childElementCount).toBe(0);
    const pill = q("[data-testid=chat-header-pill]")!;
    expect([...header.children].indexOf(pill)).toBe(1);
    expect(classes(pill).some((name) => name.startsWith("max-w-") || name === "absolute")).toBe(false);
    expect(header.children[2]!.contains(q('[data-testid=chat-header] [aria-label="Toggle details"]'))).toBe(true);
  });

  it("keeps a raw chat's line in the end column, and a side chat's breadcrumb running from the start", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const end = createElement("span", { "data-testid": "raw-end" });
    act(() => root!.render(createElement(ChatHeader, { bot: { name: "Raw", color: null, shape: null }, slug: null, threadId: "t-raw", status: null, loaded: true, sideChat: null, end })));
    const header = q("[data-testid=chat-header]")!;
    expect(header.children).toHaveLength(3);
    expect(header.children[2]!.contains(q("[data-testid=raw-end]"))).toBe(true);
    act(() => root!.unmount());
    host.remove();
    await mount({ sideChat: { title: "Draft for Acme" } });
    const side = q("[data-testid=chat-header]")!;
    expect(classes(side)).toContain("flex");
    expect(classes(side)).not.toContain("grid");
    expect(side.firstElementChild?.contains(q("[data-testid=side-chat-home]"))).toBe(true);
  });

  it("reads `Bot › chat` in a side chat: the name back to the home chat, the title opens the menu", async () => {
    await mount({ sideChat: { title: "Draft for Acme" } });
    expect(q("[data-testid=side-chat-home]")?.textContent).toBe("Sales Outbound");
    expect(q("[data-testid=chat-title] [data-testid=side-chat-title]")?.textContent).toBe("Draft for Acme");
  });

  it("opens the title menu: Home chat, five side chats with times, Handoffs, New chat and All chats…", async () => {
    await mount({ sideChat: { title: "Draft for Acme" } });
    act(() => q("[data-testid=chat-title]")!.click());
    await settle();
    const rows = [...document.querySelectorAll<HTMLElement>("[data-testid=title-menu] [data-testid=title-menu-chat]")];
    expect(rows.map((row) => row.getAttribute("data-thread"))).toEqual(["t-home", "t1", "t2", "t3", "t4", "t5"]);
    expect(rows[0]!.textContent).toBe("Home chat");
    expect(rows[1]!.textContent).toMatch(/^Draft for Acme\d/);
    expect(q("[data-testid=title-menu-handoffs]")?.textContent).toContain("Handoffs");
    act(() => q("[data-testid=title-menu-new]")!.click());
    expect(start).toHaveBeenCalledTimes(1);
    act(() => q("[data-testid=title-menu-all]")!.click());
    expect(navigate).toHaveBeenCalledWith({ to: "/bots/$slug/edit", params: { slug: "sales" }, search: { section: "chats" } });
  });

  it("opens Memory, Files and Computer from the title menu, after the chats", async () => {
    await mount({ sideChat: { title: "Draft for Acme" } });
    act(() => q("[data-testid=chat-title]")!.click());
    await settle();
    const all = q("[data-testid=title-menu-all]")!;
    const places = ["memory", "files", "computer"].map((id) => q(`[data-testid=title-menu] [data-testid=title-menu-${id}]`)!);
    expect(places.map((place) => place.textContent?.trim())).toEqual(["Memory", "Files", "Computer"]);
    expect(all.compareDocumentPosition(places[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => places[0]!.click());
    expect(navigate).toHaveBeenCalledWith({ to: "/bots/$slug/memory", params: { slug: "sales" } });
  });

  it("exports the whole chat from the title menu and from Share (the panel's), and says why when it can't", async () => {
    await mount({ sideChat: { title: "Draft for Acme" } });
    act(() => q("[data-testid=chat-title]")!.click());
    await settle();
    const exportItem = q("[data-testid=title-menu] [data-testid=title-menu-export]")!;
    expect(exportItem.textContent?.trim()).toBe("Export chat");
    act(() => exportItem.click());
    await settle();
    expect(saveChatExport).toHaveBeenCalledWith("env-1", "t-home", { you: "You", bot: "Sales Outbound" });
    expect(toast).not.toHaveBeenCalled();
    act(() => root?.unmount());
    host?.remove();

    saveChatExport.mockResolvedValueOnce("The server didn't answer.");
    await mountShare();
    expect(q("[data-testid=chat-share]")?.getAttribute("aria-label")).toBe("Share");
    act(() => q("[data-testid=chat-share]")!.click());
    await settle();
    act(() => q("[data-testid=chat-share-export-chat]")!.click());
    await settle();
    expect(saveChatExport).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenCalledWith({ type: "error", title: "Couldn't export the chat", description: "The server didn't answer." });
  });

  it("copies a link your other devices open (remote access's address), else says it works on this computer (FLOW-WALK A20)", async () => {
    const written: Array<string> = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void written.push(text) } });
    for (const [state, expected] of [[null, { id: "share-link", title: "Link copied", description: "Link works on this computer." }], ["on", { id: "share-link", title: "Link copied" }]] as const) {
      remote = state === null ? { status: "loading" } : { status: "ready", value: { state, urls: { web: "https://studio.tailnet.ts.net/" } } };
      toast.mockClear();
      await mountShare();
      act(() => q("[data-testid=chat-share]")!.click());
      await settle();
      act(() => q("[data-testid=chat-share-link]")!.click());
      await settle();
      expect(toast).toHaveBeenCalledWith(expected);
      act(() => root?.unmount());
      host?.remove();
      root = host = null;
    }
    expect(written).toEqual([`${window.location.origin}/bots/sales`, "https://studio.tailnet.ts.net/bots/sales"]);
    remote = { status: "loading" };
  });

  it("Share keeps its 36px circle and is 44px to a finger on a phone (an invisible ::after)", async () => {
    await mountShare();
    const share = q("[data-testid=chat-share]")!;
    expect(share.className.split(" ")).toEqual(expect.arrayContaining(["size-9", "relative", "touch:after:absolute", "touch:after:-inset-1"]));
  });

  it("Share (the Bot panel's top bar) holds Copy link, Export chat and Export {Bot}…, then the panel's own items", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const extra = createElement("button", { "data-testid": "panel-extra" }, "Duplicate…");
    act(() => root!.render(createElement(ChatShareMenu, { name: "Sales Outbound", slug: "sales", threadId: "t-home", extra })));
    await settle();
    act(() => q("[data-testid=chat-share]")!.click());
    await settle();
    expect(["chat-share-link", "chat-share-export-chat", "chat-share-export", "panel-extra"].map((id) => q(`[data-testid=${id}]`)?.textContent?.trim())).toEqual(["Copy link to this chat", "Export chat", "Export Sales Outbound…", "Duplicate…"]);
  });

  it("lists no Computer where Bots have none on this install (or while that isn't known)", async () => {
    for (const value of [false, null]) {
      computer = value;
      await mount({ sideChat: { title: "Draft for Acme" } });
    act(() => q("[data-testid=chat-title]")!.click());
      await settle();
      expect(q("[data-testid=title-menu] [data-testid=title-menu-memory]")).not.toBeNull();
      expect(q("[data-testid=title-menu] [data-testid=title-menu-computer]")).toBeNull();
      act(() => root?.unmount());
      host?.remove();
      root = host = null;
    }
    computer = true;
  });

  it("ends the Bot panel's chats menu with the Bot's settings, and has no Export without a chat", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const trigger = createElement(MenuTrigger, { "data-testid": "panel-chats" } as never, "⌄");
    act(() => root!.render(createElement(TitleMenu, { name: "Sales Outbound", settings: true, slug: "sales", threadId: null, trigger })));
    await settle();
    act(() => q("[data-testid=panel-chats]")!.click());
    await settle();
    expect(q("[data-testid=title-menu] [data-testid=title-menu-export]")).toBeNull();
    const settings = q("[data-testid=title-menu] [data-testid=title-menu-settings]")!;
    expect(settings.textContent?.trim()).toBe("Sales Outbound settings");
    act(() => settings.click());
    expect(navigate).toHaveBeenCalledWith({ to: "/bots/$slug/edit", params: { slug: "sales" } });
  });

  it("fetches the Bot panel's code when a pointer rests on the pill, presses it or the pill takes the focus, before the tap", async () => {
    await mount({});
    const pill = q("[data-testid=chat-pill-toggle]")!;
    for (const [what, fire] of [
      ["pointer over", () => pill.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body }))],
      ["pointer down", () => pill.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }))],
      ["focus", () => pill.focus()],
    ] as const) {
      preloadBotPanel.mockClear();
      act(() => void fire());
      expect(preloadBotPanel, what).toHaveBeenCalled();
    }
    expect(toggleDetails).not.toHaveBeenCalled();
  });

  it("asks for the Bot panel's code at the next idle moment once the chat it heads is in, not while it loads, with no pointer near the pill", async () => {
    for (const mode_ of ["desktop", "phone"] as const) {
      mode = mode_;
      preloadBotPanelWhenIdle.mockClear();
      preloadBotPanel.mockClear();
      await mount({ loaded: false });
      expect(preloadBotPanelWhenIdle, `${mode_}: while the chat loads`).not.toHaveBeenCalled();
      act(() => root!.render(header({ loaded: true })));
      await settle();
      expect(preloadBotPanelWhenIdle, `${mode_}: once the chat is in`).toHaveBeenCalledTimes(1);
      // Never in the chat's own task: the fetch itself waits for the idle moment (../details/lazyPanel).
      expect(preloadBotPanel, mode_).not.toHaveBeenCalled();
      act(() => root?.unmount());
      host?.remove();
      root = host = null;
    }
    mode = "desktop";
  });

  it("does not ask for the panel's code from a raw chat (no Bot, no panel)", async () => {
    await mount({ slug: null, loaded: true });
    expect(preloadBotPanelWhenIdle).not.toHaveBeenCalled();
  });

  it("has neither menu nor toggle on a raw chat (no Bot, no panel)", async () => {
    await mount({ slug: null });
    expect(q("[data-testid=chat-title]")).toBeNull();
    expect(q("[data-testid=chat-pill-toggle]")).toBeNull();
    expect(q("[data-testid=chat-share]")).toBeNull();
    expect(q('[aria-label="Toggle details"]')).toBeNull();
  });
});

describe("the chat header on a phone", () => {
  beforeEach(() => {
    mode = "phone";
    toggleDetails.mockClear();
    setDetailsOpen.mockClear();
  });
  afterEach(() => {
    mode = "desktop";
  });

  it("opens the Bot's panel sheet from the pill, as on a computer: no chats sheet from it, no second panel button", async () => {
    await mount({});
    const pill = q("[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]")!;
    expect(pill.getAttribute("aria-haspopup")).toBe("dialog");
    expect(q("[data-testid=chat-phone-header] [data-testid=chat-header-name]")?.textContent).toBe("Sales Outbound");
    act(() => pill.click());
    await settle();
    expect(toggleDetails).toHaveBeenCalledTimes(1);
    expect(q("[data-testid=title-menu]")).toBeNull();
    expect(q("[data-testid=details-toggle]")).toBeNull();
  });

  it("fetches the Bot panel's code from the phone's pill too, ahead of the tap", async () => {
    await mount({});
    const pill = q("[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]")!;
    for (const [what, fire] of [
      ["pointer over", () => pill.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body }))],
      ["pointer down", () => pill.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }))],
      ["focus", () => pill.focus()],
    ] as const) {
      preloadBotPanel.mockClear();
      act(() => void fire());
      expect(preloadBotPanel, what).toHaveBeenCalled();
    }
  });

  it("opens the panel's chats menu as a bottom sheet with Export chat and the Bot's settings; a chat picked there closes the panel sheet too", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const trigger = createElement(MenuTrigger, { "data-testid": "panel-chats" } as never, "⌄");
    act(() => root!.render(createElement(TitleMenu, { name: "Sales Outbound", settings: true, slug: "sales", threadId: "t-home", trigger })));
    await settle();
    act(() => q("[data-testid=panel-chats]")!.click());
    await settle();
    expect(q("[role=menu]")).toBeNull();
    expect(q("[data-testid=title-menu] [data-testid=title-menu-export]")).not.toBeNull();
    expect(q("[data-testid=title-menu] [data-testid=title-menu-settings]")?.textContent?.trim()).toBe("Sales Outbound settings");
    act(() => q("[data-testid=title-menu] [data-testid=title-menu-chat][data-thread=t1]")!.click());
    expect(navigate).toHaveBeenCalledWith({ to: "/bots/$slug/chats/$threadId", params: { slug: "sales", threadId: "t1" } });
    expect(setDetailsOpen).toHaveBeenCalledWith(false);
  });
});
