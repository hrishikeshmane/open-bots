// @vitest-environment jsdom
/**
 * A group chat's page as a Bot's chat behaves: while a member's card holds the turn the composer
 * shows no Stop (only while it is at work), the queue says what its messages wait for, and the
 * messages are reached by keyboard (one in the tab order, ↑ and ↓ between them, → into the tray,
 * Esc to the composer), and the "New" line marks where the lines since your last look begin. A Bot
 * that has left keeps its name and face on what it said. One quiet line under the composer says who a
 * message goes to and what today comes to with it. A search hit's link opens the room at its message.
 * Each group chat keeps its own draft when the page goes from one to another.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { RoomLine, RoomPage, RoomView } from "../../lib/rooms";

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const room = (overrides: Partial<RoomView> = {}): RoomView => ({
  slug: "crew",
  problem: null,
  name: "Launch crew",
  purpose: null,
  members: [
    { slug: "writer", mentionName: "Writer", role: "lead", name: "Writer", threadId: null },
    { slug: "editor", mentionName: "Editor", role: "member", name: "Editor", threadId: null },
  ],
  state: "active",
  pausedReason: null,
  queued: [],
  working: null,
  pending: [],
  budget: { day: "2026-11-08", spent: 0, estimated: 0, limit: 1_000_000, perTurn: 20_000 },
  updatedAt: null,
  ...overrides,
});
const line = (id: string, kind: RoomLine["kind"], text: string, author: RoomLine["author"]): RoomLine => ({ id, kind, author, createdAt: "2026-11-08T09:04:00.000Z", text, mentions: [], rootId: id, round: 1, parentId: null, handoff: null, event: null });
const LINES: ReadonlyArray<RoomLine> = [
  line("rm_1", "owner", "Plan the launch.", { kind: "owner" }),
  line("rm_2", "reply", "Draft: launch Friday.", { kind: "bot", slug: "writer" }),
  line("rm_3", "owner", "Shorter, please.", { kind: "owner" }),
];
let page: RoomPage = { status: "ready", room: room(), lines: LINES, problem: null };
let records: ReadonlyArray<{ readonly slug: string; readonly spec: unknown }> = [];

vi.mock("../../lib/rooms", () => ({
  useRoom: () => page,
  useRooms: () => ({ status: "ready", rooms: page.room ? [page.room] : [] }),
  postToRoom: vi.fn(async () => ({ ok: true, value: { unknown: [] } })),
  refreshRoom: vi.fn(async () => undefined),
  resumeRoom: vi.fn(async () => ({ ok: true, value: null })),
  stopRoom: vi.fn(async () => ({ ok: true, value: null })),
  roomMessageId: () => "rm_new",
  shortTokens: (count: number) => `${Math.round(count / 1000)}k`,
}));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", detailsOpen: false, toggleDetails: () => undefined }) }));
vi.mock("../../connection/client", () => ({ t3: { thread: {} } }));
vi.mock("../../connection/control", async (importOriginal) => ({ ...(await importOriginal<object>()), useIsPhoneCredential: () => false }));
vi.mock("../../connection/hooks", async (importOriginal) => ({ ...(await importOriginal<object>()), useActiveEnvironment: () => ({ environmentId: "env" }) }));
vi.mock("../../lib/bots", async (importOriginal) => ({ ...(await importOriginal<object>()), useBotDirectory: () => ({ records }) }));
vi.mock("../../lib/commands", () => ({ runCommand: vi.fn() }));
vi.mock("../rooms/RoomPanel", async (importOriginal) => ({ ...(await importOriginal<object>()), roomFaces: () => [], useMemberIdentities: () => new Map() }));
vi.mock("../rooms/RoomHeader", async (importOriginal) => ({ ...(await importOriginal<object>()), RoomHeader: () => null }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null, useNavigate: () => vi.fn(), useRouterState: () => "" }));

const { RoomChatPage } = await import("./RoomChatPage");

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});
async function mount(next: Partial<RoomView> = {}, lines: ReadonlyArray<RoomLine> = LINES) {
  page = { status: "ready", room: room(next), lines, problem: null };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(RoomChatPage, { slug: "crew" })));
}
const q = (selector: string) => host!.querySelector<HTMLElement>(selector);
const key = (target: Element, name: string) => act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));

describe("a group chat's page", () => {
  it("says under the composer who a message goes to and about what today comes to, as you type", async () => {
    records = [{ slug: "editor", spec: { name: "Editor Bot" } }];
    await mount({ budget: { day: "2026-11-08", spent: 40_000, estimated: 0, limit: 200_000, perTurn: 20_000 } });
    const sendLine = () => q("[data-testid=room-send-line]")?.textContent;
    expect(sendLine()).toBe("Goes to Writer");
    const field = q("[data-testid=composer-input]") as HTMLTextAreaElement;
    const type = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await type("@Editor check the date");
    expect(sendLine()).toBe("Goes to Editor Bot · about 60k of 200k tokens today");
    await type("");
    records = [];
  });

  it("a group chat left open over midnight: its \"Today\" stamp says \"Yesterday\" once the day changes, without a reload", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      vi.setSystemTime(new Date(2026, 10, 8, 23, 59, 30));
      const at = new Date(2026, 10, 8, 23, 0).toISOString();
      await mount({}, LINES.map((entry) => ({ ...entry, createdAt: at })));
      const stamp = () => [...host!.querySelectorAll("*")].find((node) => node.children.length === 0 && /^(Today|Yesterday) /.test(node.textContent ?? ""))?.textContent;
      expect(stamp()).toMatch(/^Today /);
      await act(async () => void vi.advanceTimersByTime(60_000));
      expect(stamp()).toMatch(/^Yesterday /);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says a message waits while a member works, and shows no line while a pause card speaks", async () => {
    await mount({ working: { slug: "writer", round: 1, since: null, needsYou: false } });
    expect(q("[data-testid=room-send-line]")?.textContent).toBe("Sends after Writer finishes · 0k of 1000k tokens today");
    act(() => root?.unmount());
    host?.remove();
    await mount({ state: "paused", pausedReason: "usage" });
    expect(q("[data-testid=room-send-line]")).toBeNull();
  });

  it("offers Stop while a member is at work", async () => {
    await mount({ working: { slug: "writer", round: 1, since: null, needsYou: false } });
    expect(q("[data-testid=composer-stop]")).not.toBeNull();
  });

  it("shows no Stop while a member's card holds the turn, and the queue waits for the reply", async () => {
    await mount({ working: { slug: "writer", round: 1, since: null, needsYou: true }, queued: ["rm_3"] });
    expect(q("[data-testid=composer-stop]")).toBeNull();
    expect(q("[data-testid=room-pending]")).toBeNull();
    expect(q("[data-testid=room-queued]")?.textContent).toContain("1 message waits until this reply ends.");
  });

  it("says a paused room's queue waits for Resume, on a card that says the room paused", async () => {
    await mount({ state: "paused", pausedReason: "usage", queued: ["rm_1", "rm_3"] });
    expect(q("[data-testid=room-queued]")?.textContent).toContain("2 messages wait until you resume.");
    expect(q("[data-testid=room-usage-card]")?.textContent).toContain("This group chat paused");
    expect(q("[data-testid=room-usage-resume]")?.textContent).toBe("Resume");
  });

  it("puts one message in the tab order and moves between them with ↑ and ↓, → into its tray, Esc to the composer", async () => {
    await mount();
    const rows = [...host!.querySelectorAll<HTMLElement>("[data-testid=room-feed] [data-message-row]")];
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.tabIndex)).toEqual([-1, -1, 0]);
    await act(async () => rows[2]!.focus());
    await key(rows[2]!, "ArrowUp");
    expect(document.activeElement).toBe(rows[1]);
    expect(rows.map((row) => row.tabIndex)).toEqual([-1, 0, -1]);
    expect(rows[1]!.closest("[data-testid=room-reply]")).not.toBeNull();
    await key(rows[1]!, "ArrowRight");
    expect(document.activeElement?.closest("[data-testid=message-toolbar]")).not.toBeNull();
    await key(document.activeElement!, "Escape");
    expect(document.activeElement).toBe(rows[1]);
    await key(rows[1]!, "Escape");
    expect(document.activeElement?.getAttribute("data-testid")).toBe("composer-input");
  });

  it("marks where the lines since your last look begin, never above your own, and not again on the next open", async () => {
    const at = (minute: number, entry: RoomLine): RoomLine => ({ ...entry, createdAt: `2026-11-08T09:0${minute}:00.000Z` });
    const lines = [
      at(0, line("rm_1", "owner", "Plan the launch.", { kind: "owner" })),
      at(5, line("rm_2", "reply", "Draft: launch Friday.", { kind: "bot", slug: "writer" })),
      at(6, line("rm_3", "owner", "Shorter, please.", { kind: "owner" })),
      at(7, line("rm_4", "reply", "Friday. Short.", { kind: "bot", slug: "writer" })),
    ];
    localStorage.setItem("openbots:room-seen", JSON.stringify({ crew: "2026-11-08T09:05:00.000Z" }));
    await mount({}, lines);
    const keys = () => [...host!.querySelectorAll<HTMLElement>("[data-testid=room-feed] [data-row-key]")].map((row) => row.dataset.rowKey);
    expect(keys()).toEqual(["rm_1", "rm_2", "rm_3", "unread", "rm_4"]);
    expect(q("[data-testid=unread-line]")?.textContent).toBe("New");
    // The member's reply under it names itself again.
    expect(q('[data-row-key="rm_4"] [data-testid=room-reply]')?.textContent).toContain("Friday. Short.");
    // Not a message: the arrow keys pass it.
    const rows = [...host!.querySelectorAll<HTMLElement>("[data-testid=room-feed] [data-message-row]")];
    expect(rows).toHaveLength(4);
    await act(async () => rows[3]!.focus());
    await key(rows[3]!, "ArrowUp");
    expect(document.activeElement).toBe(rows[2]);
    // Looked at: the next open finds nothing new.
    expect(JSON.parse(localStorage.getItem("openbots:room-seen") ?? "{}")).toEqual({ crew: "2026-11-08T09:07:00.000Z" });
    act(() => root?.unmount());
    host?.remove();
    await mount({}, lines);
    expect(keys()).toEqual(["rm_1", "rm_2", "rm_3", "rm_4"]);
    localStorage.removeItem("openbots:room-seen");
  });

  it("names a Bot that has left by its name and face on what it said, never by its folder", async () => {
    records = [{ slug: "expense-manager", spec: { name: "Expense Manager", description: "", avatar: { shape: "hex", color: "#3366ff" } } }];
    const lines = [line("rm_1", "owner", "Plan the launch.", { kind: "owner" }), line("rm_2", "reply", "Here's my take.", { kind: "bot", slug: "expense-manager" })];
    await mount({}, lines);
    const reply = q('[data-row-key="rm_2"] [data-testid=room-reply]');
    expect(reply?.querySelector("[data-testid=bot-row-name]")?.textContent).toBe("Expense Manager");
    expect(reply?.innerHTML).toContain("#3366ff");
    records = [];
  });

  it("opens at the message a search hit links to (#message=), rings it, and drops the hash; one it hasn't loaded leaves the room at its bottom", async () => {
    const scrolled: Array<string | undefined> = [];
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.dataset.rowKey);
    };
    // The link's own timers (lib/cards.ts: it puts the row back at 300 and 900 ms, and looks for an
    // unloaded one for 3 s) run on the test's clock and end inside the test: on real timers they
    // fired after the file's page was gone, into whatever ran next ("document is not defined").
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const drain = () => act(async () => void (await vi.advanceTimersByTimeAsync(3_100)));
    try {
      window.history.replaceState(null, "", "/rooms/crew#message=rm_2");
      await mount();
      await act(async () => void (await vi.advanceTimersByTimeAsync(20)));
      expect(q("[data-row-key=rm_2]")?.hasAttribute("data-linked")).toBe(true);
      expect(scrolled).toContain("rm_2");
      expect(window.location.hash).toBe("");
      await drain();
      act(() => root?.unmount());
      host?.remove();
      scrolled.length = 0;
      window.history.replaceState(null, "", "/rooms/crew#message=rm_older");
      await mount();
      await act(async () => void (await vi.advanceTimersByTimeAsync(20)));
      expect(scrolled).toEqual([]);
      expect(host!.querySelector("[data-linked]")).toBeNull();
      expect(window.location.hash).toBe("");
      await drain();
      expect(scrolled).toEqual([]);
      // Once the page is gone (its midnight tick goes with it), no link timer is left.
      act(() => root?.unmount());
      root = null;
      expect(vi.getTimerCount(), "a timer outlives the test").toBe(0);
    } finally {
      vi.useRealTimers();
      Element.prototype.scrollIntoView = scrollIntoView;
      window.history.replaceState(null, "", "/");
    }
  });

  it("draws a message a Stop dropped as not sent, with a way to send it again", async () => {
    const { postToRoom } = await import("../../lib/rooms");
    const stopped: RoomLine = { ...line("rm_4", "event", "Stopped. Your next message wasn't sent. Write again to go on.", { kind: "system" }), event: { code: "stopped", slug: null, dropped: ["rm_3"] } };
    await mount({ state: "paused", pausedReason: "stopped" }, [...LINES, stopped]);
    const dropped = q('[data-row-key="rm_3"] [data-testid=user-message]');
    expect(dropped?.dataset.local).toBe("failed");
    expect(dropped?.textContent).toContain("Not sent: you stopped the group chat");
    expect(q('[data-row-key="rm_1"] [data-testid=user-message]')?.dataset.local).toBeUndefined();
    await act(async () => q('[data-row-key="rm_3"] [data-testid=user-message-retry]')!.click());
    expect(postToRoom).toHaveBeenLastCalledWith("crew", "rm_new", "Shorter, please.", null);
  });

  it("a post that failed gives its words back before what you typed meanwhile, saved for a reload", async () => {
    const { postToRoom } = await import("../../lib/rooms");
    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(postToRoom).mockImplementationOnce(() => new Promise((done) => (answer = done)) as never);
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => (callback(0), 0));
    try {
      sessionStorage.clear();
      await mount();
      const field = q("[data-testid=composer-input]") as HTMLTextAreaElement;
      const type = (value: string) =>
        act(async () => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
          field.dispatchEvent(new Event("input", { bubbles: true }));
        });
      await type("Plan the offsite");
      await key(field, "Enter");
      expect(postToRoom).toHaveBeenLastCalledWith("crew", "rm_new", "Plan the offsite", null);
      await type("and a half-written one");
      await act(async () => answer({ ok: false, error: "Couldn't reach your computer." }));
      expect(field.value).toBe("Plan the offsite\nand a half-written one");
      expect(sessionStorage.getItem("room:crew")).toBe("Plan the offsite\nand a half-written one");
    } finally {
      frame.mockRestore();
    }
  });

  it("keeps each group chat's draft its own when the page goes from one to another", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      sessionStorage.clear();
      sessionStorage.setItem("room:other", "Other's own draft");
      await mount();
      const field = () => q("[data-testid=composer-input]") as HTMLTextAreaElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), "Only for the launch crew");
        field().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => void vi.advanceTimersByTime(400));
      // The shell keeps a hosted page mounted across routes: the same element, another slug.
      page = { status: "ready", room: room({ slug: "other", name: "Other crew" }), lines: [], problem: null };
      await act(async () => root!.render(createElement(RoomChatPage, { slug: "other" })));
      await act(async () => void vi.advanceTimersByTime(400));
      expect(field().value).toBe("Other's own draft");
      expect(sessionStorage.getItem("room:other")).toBe("Other's own draft");
      expect(sessionStorage.getItem("room:crew")).toBe("Only for the launch crew");
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws the members your message woke as chips, the words as written", async () => {
    const mentioned: RoomLine = { ...line("rm_5", "owner", "@Editor and @Writer, check this", { kind: "owner" }), mentions: ["editor"] };
    await mount({}, [mentioned]);
    const bubble = q('[data-row-key="rm_5"] [data-testid=user-message]');
    expect([...bubble!.querySelectorAll<HTMLElement>("[data-mention]")].map((chip) => [chip.dataset.mention, chip.textContent])).toEqual([["editor", "@Editor"]]);
    expect(bubble?.textContent).toContain("@Editor and @Writer, check this");
  });
});
