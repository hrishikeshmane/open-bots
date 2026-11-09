// @vitest-environment jsdom
/**
 * The chat header (shell design §3): the Bot on the left as the title menu's trigger
 * (`{Name} chats`), the panel toggle on the right (`Toggle details`, pressed while open), no pill and
 * no shield. A side chat reads `Bot › chat`. The menu: Home chat, the five newest side chats with
 * their time, Handoffs › when there are some, New chat, All chats… (Bot settings › Chats), then
 * Memory, Files and Computer.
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
let detailsOpen = false;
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
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", detailsOpen, toggleDetails, selection: { kind: "bot", slug: "sales" } }) }));
vi.mock("../../lib/bots", () => ({ useBotChats: () => chats }));
vi.mock("../details/useNewChat", () => ({ useNewChat: () => ({ start, busy: false }) }));
vi.mock("../../lib/toast", () => ({ toast: () => undefined }));
let computer: boolean | null = true;
vi.mock("../../connection/launcherComputer", () => ({ useComputerAvailable: () => computer }));

const { ChatHeader, titleMenuEntries } = await import("./ChatHeader");

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOON);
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
async function mount(props: { sideChat?: { title: string } | null; slug?: string | null }) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ChatHeader, { bot: { name: "Sales Outbound", color: null, shape: null }, slug: props.slug === undefined ? "sales" : props.slug, threadId: "t-home", status: null, sideChat: props.sideChat ?? null })));
  await settle();
}
const q = (selector: string) => document.querySelector<HTMLElement>(selector);

describe("titleMenuEntries", () => {
  it("lists the five newest side chats of the owner's and the handoffs apart", () => {
    const entries = titleMenuEntries(chats);
    expect(entries.recent.map((entry) => entry.threadId)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(entries.handoffs.map((entry) => entry.threadId)).toEqual(["t7"]);
  });
});

describe("the chat header", () => {
  it("centres the Bot in a pill that toggles its panel, the chats menu at its side and Share at the end; no bar", async () => {
    detailsOpen = true;
    await mount({});
    const pill = q("[data-testid=chat-pill-toggle]")!;
    expect(pill.getAttribute("aria-pressed")).toBe("true");
    expect(q("[data-testid=chat-pill-toggle] [data-testid=chat-header-name]")?.textContent).toBe("Sales Outbound");
    const title = q("[data-testid=chat-title]")!;
    expect(title.getAttribute("aria-label")).toBe("Sales Outbound chats");
    expect(title.getAttribute("aria-haspopup")).toBe("menu");
    const share = q("[data-testid=chat-share]")!;
    expect(title.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // While the panel is open, Share is a round icon with its name for screen readers.
    expect(share.getAttribute("aria-label")).toBe("Share");
    expect(q('[aria-label="Toggle details"]')).toBeNull();
    expect(q("[data-testid=chat-header]")?.className).not.toContain("border-b");
    expect(q("[data-testid=chat-access]")).toBeNull();
    act(() => pill.click());
    expect(toggleDetails).toHaveBeenCalledTimes(1);
  });

  it("reads `Bot › chat` in a side chat: the name back to the home chat, the title opens the menu", async () => {
    await mount({ sideChat: { title: "Draft for Acme" } });
    expect(q("[data-testid=side-chat-home]")?.textContent).toBe("Sales Outbound");
    expect(q("[data-testid=chat-title] [data-testid=side-chat-title]")?.textContent).toBe("Draft for Acme");
  });

  it("opens the title menu: Home chat, five side chats with times, Handoffs, New chat and All chats…", async () => {
    await mount({});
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
    await mount({});
    act(() => q("[data-testid=chat-title]")!.click());
    await settle();
    const all = q("[data-testid=title-menu-all]")!;
    const places = ["memory", "files", "computer"].map((id) => q(`[data-testid=title-menu] [data-testid=title-menu-${id}]`)!);
    expect(places.map((place) => place.textContent?.trim())).toEqual(["Memory", "Files", "Computer"]);
    expect(all.compareDocumentPosition(places[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => places[0]!.click());
    expect(navigate).toHaveBeenCalledWith({ to: "/bots/$slug/memory", params: { slug: "sales" } });
  });

  it("lists no Computer where Bots have none on this install (or while that isn't known)", async () => {
    for (const value of [false, null]) {
      computer = value;
      await mount({});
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

  it("has neither menu nor toggle on a raw chat (no Bot, no panel)", async () => {
    await mount({ slug: null });
    expect(q("[data-testid=chat-title]")).toBeNull();
    expect(q("[data-testid=chat-pill-toggle]")).toBeNull();
    expect(q("[data-testid=chat-share]")).toBeNull();
    expect(q('[aria-label="Toggle details"]')).toBeNull();
  });
});
