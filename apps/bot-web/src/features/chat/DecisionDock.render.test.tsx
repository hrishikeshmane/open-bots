// @vitest-environment jsdom
/**
 * The decisions dock is ONE card (research 29 WP4, arena A: T3 deleted the peeking stack, #25401):
 * only the card in front mounts, the rest are said on an "Also waiting … · Show" line, "Show" walks
 * them in the order they came (the new front settles first), and the phone handoff note still shows.
 */
import { NO_HELD, TAKEN_BACK } from "./heldCards";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const toastSpy = vi.hoisted(() => vi.fn());
vi.mock("../../lib/toast", () => ({ toast: toastSpy }));
const { ANSWERED_ELSEWHERE_WAIT_MS, DecisionDock, DOCK_SETTLE_MS, forwardTyping } = await import("./DecisionDock");
const { RoomDock } = await import("./RoomDock");
const { DOCK_LEFT_EVENT } = await import("./Feed");

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
globalThis.IntersectionObserver ??= Observer as never;
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
// A batch card scrolls its rows (Base UI ScrollArea reads its viewport's animations).
Element.prototype.getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type ApprovalRow = Extract<BotFeedRow, { kind: "approval" }>;
// Each in a run of its own, so none batch together (bot-kit groupDecisions).
const approval = (id: string, title: string): ApprovalRow =>
  ({
    kind: "approval",
    key: `request:${id}`,
    approval: { requestId: id, requestKind: "command", createdAt: "2026-10-19T09:00:00Z", prompt: null, appName: null, options: null, live: true, runId: `run-${id}` },
    title,
    subtitle: "",
    detail: "npm run release",
    detailIsCommand: true,
    meta: null,
    app: null,
    toolName: null,
    connector: false,
    toolClass: null,
    web: null,
    actions: [
      { decision: "accept", label: "Allow once", tone: "primary", warning: null },
      { decision: "decline", label: "Deny", tone: "secondary", warning: null },
    ],
    via: "approval",
    answers: null,
    note: null,
    request: { tool: null, kind: "command", prompt: null, inputLabel: "Command", input: "npm run release", inputTruncated: false },
    ended: null,
    toolItemId: null,
    needsFullInput: false,
    header: null,
    continues: false,
  }) as unknown as ApprovalRow;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
});

const noop = async () => null;
const controller = {
  chat: { history: { hasMore: false, loading: false, error: null }, sync: { status: "live", error: null } },
  respond: noop,
  respondEdited: noop,
  answer: noop,
  dismiss: noop,
  answerSecret: noop,
  toggleRun: () => {},
  loadWork: async () => null,
  retryLocal: () => {},
  discardLocal: () => {},
  retryFullInput: () => {},
  stop: noop,
  alwaysAllow: noop,
  undoFresh: noop,
  dropEdit: () => {},
  fullFetch: new Map(),
  ruleOffers: new Map(),
  held: NO_HELD,
};

async function render(rows: ReadonlyArray<ApprovalRow>, note: string | null = null, noteTestId?: string) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const props = { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: controller as never, drafts: null, environmentId: "env" as never, note, noteTestId, phone: true, rows, threadId: "t1" };
  await act(async () => root!.render(createElement(DecisionDock, props)));
  return host;
}

/** The same dock with other rows (a card came or left). */
async function rerender(rows: ReadonlyArray<ApprovalRow>) {
  const props = { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: controller as never, drafts: null, environmentId: "env" as never, note: null, phone: true, rows, threadId: "t1" };
  await act(async () => root!.render(createElement(DecisionDock, props)));
}

const frontKeys = (element: HTMLElement) => [...element.querySelectorAll("[data-dock-item]")].map((item) => item.getAttribute("data-row-key"));
const alsoText = (element: HTMLElement) => element.querySelector("[data-testid=dock-also-waiting-text]")?.textContent ?? null;

/**
 * A chat as a browser lays it out, which jsdom does not: the header at the top (it ends at `header`), the
 * composer's box standing on `foot`, and a card whose content is `content` px tall, clipped by its own max height.
 */
async function laidOut(options: { header: number; foot: number; content: number; phone?: boolean; view?: "chat-view" | "room-view"; dock?: Parameters<typeof createElement>[0]; props?: object }) {
  const FRAME = 24;
  const size = { ...options };
  const watching = new Set<{ readonly element: Element; readonly callback: ResizeObserverCallback }>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(readonly callback: ResizeObserverCallback) {}
    observe(element: Element) {
      watching.add({ element, callback: this.callback });
    }
    unobserve() {}
    disconnect() {
      for (const entry of watching) if (entry.callback === this.callback) watching.delete(entry);
    }
  });
  const room = () => host!.querySelector<HTMLElement>("[data-testid=dock-card-room]");
  const cardHeight = () => Math.min(size.content, Number.parseFloat(room()?.style.maxHeight ?? "") || Number.POSITIVE_INFINITY);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this === room() ? cardHeight() : this.parentElement === room() ? size.content : 0;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.tagName === "HEADER") return new DOMRect(0, 0, 500, size.header);
    if (this.hasAttribute("data-composer-box")) return new DOMRect(0, size.foot - cardHeight() - FRAME, 500, cardHeight() + FRAME);
    return new DOMRect(0, 0, 0, 0);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const rows = [approval("a", "Run a command?")];
  const props = options.props ?? { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: controller as never, drafts: null, environmentId: "env" as never, note: null, phone: options.phone === true, rows, threadId: "t1" };
  await act(async () =>
    root!.render(
      createElement(
        "div",
        { "data-testid": options.view ?? "chat-view" },
        createElement("header", options.phone ? { "data-phone-header": "" } : {}),
        createElement("div", { "data-composer-box": "" }, createElement((options.dock ?? DecisionDock) as never, props)),
      ),
    ),
  );
  /** What changed, then the boxes the browser would report. */
  const change = async (next: Partial<typeof size>, selector: string) => {
    Object.assign(size, next);
    const element = host!.querySelector(selector)!;
    await act(async () => [...watching].filter((entry) => entry.element === element).forEach((entry) => entry.callback([], {} as ResizeObserver)));
  };
  return { room: () => room()!, change, cardTop: () => size.foot - cardHeight() - FRAME };
}

describe("a docked card's room", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("is what the header leaves: a line that comes above the chat later makes the card scroll, never lie over the header", async () => {
    const dock = await laidOut({ header: 60, foot: 320, content: 200 });
    expect(dock.room().hasAttribute("data-tight")).toBe(false);
    expect(dock.room().style.maxHeight).toBe("");
    // The line pushes the header down 49px and the chat gets that much shorter; the card doesn't render again.
    await dock.change({ header: 109 }, "[data-testid=chat-view]");
    expect(dock.cardTop()).toBe(109);
    expect(dock.room().hasAttribute("data-tight")).toBe(true);
    expect(dock.room().style.getPropertyValue("--dock-room")).toBe("187px");
    // Gone again: the card is whole, with nothing to scroll.
    await dock.change({ header: 60 }, "[data-testid=chat-view]");
    expect(dock.room().hasAttribute("data-tight")).toBe(false);
  });

  it("follows what grows under and in the card too, and is never less than one button", async () => {
    const dock = await laidOut({ header: 60, foot: 320, content: 180 });
    // The composer's own lines: its box stands higher.
    await dock.change({ foot: 250 }, "[data-composer-box]");
    expect(dock.cardTop()).toBe(60);
    await dock.change({ foot: 320, content: 400 }, "[data-testid=dock-card-room] > div");
    expect(dock.cardTop()).toBe(60);
    await dock.change({ foot: 100 }, "[data-composer-box]");
    expect(dock.room().style.maxHeight).toBe("44px");
  });

  it("on a phone counts the header's fade, but for a gap of 8px, and follows the header when it grows (a safe area)", async () => {
    const dock = await laidOut({ header: 131, foot: 320, content: 400, phone: true });
    expect(dock.cardTop()).toBe(121);
    // It floats over the chat: neither the chat nor the card changes size with it.
    await dock.change({ header: 151 }, "header");
    expect(dock.cardTop()).toBe(141);
  });

  it("fades its foot while there is more below, and not at the end", async () => {
    const dock = await laidOut({ header: 60, foot: 320, content: 400 });
    const room = dock.room();
    Object.defineProperty(room, "clientHeight", { configurable: true, get: () => 236 });
    Object.defineProperty(room, "scrollHeight", { configurable: true, get: () => 400 });
    const scrollTo = (top: number) => act(async () => (room.scrollTop = top, void room.dispatchEvent(new Event("scroll"))));
    await scrollTo(0);
    expect(room.hasAttribute("data-more")).toBe(true);
    await scrollTo(164);
    expect(room.hasAttribute("data-more")).toBe(false);
  });

  it("caps a card's own scrollers at 24rem on a tall screen, and leaves the card whole", async () => {
    const dock = await laidOut({ header: 60, foot: 900, content: 500 });
    expect(dock.room().style.getPropertyValue("--dock-room")).toBe("384px");
    expect(dock.room().hasAttribute("data-tight")).toBe(false);
  });

  it("holds in a group chat", async () => {
    const decision = { slug: "scout", bot: { name: "Scout", shape: null, color: null, description: null }, row: approval("a", "Run a command?"), respond: noop, answer: noop };
    const dock = await laidOut({ header: 109, foot: 300, content: 220, view: "room-view", dock: RoomDock as never, props: { decisions: [decision], phone: false, roomSlug: "launch-crew" } });
    expect(dock.cardTop()).toBe(109);
  });
});

describe("the decisions dock", () => {
  it("a card that leaves tells the feed its room is wanted for the reply; a card that comes does not", async () => {
    const left = vi.fn();
    window.addEventListener(DOCK_LEFT_EVENT, left);
    try {
      await render([approval("a", "Run a command?")]);
      await rerender([approval("a", "Run a command?"), approval("b", "Edit notes.md?")]);
      expect(left).not.toHaveBeenCalled();
      await rerender([approval("b", "Edit notes.md?")]);
      expect(left).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(DOCK_LEFT_EVENT, left);
    }
  });

  it("an answer that fails brings the card back, said once in plain words (never the transport's own text)", async () => {
    toastSpy.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const failing = { ...controller, respond: async () => "All fibers interrupted without error" };
    const props = { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: failing as never, drafts: null, environmentId: "env" as never, note: null, phone: true, rows: [approval("a", "Run a command?")], threadId: "t1" };
    await act(async () => root!.render(createElement(DecisionDock, props)));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const allow = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Allow once"))!;
    await act(async () => allow.click());
    // The card still waits on the server: it may yet close (another tab's answer), so nothing is said yet.
    expect(toastSpy).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(ANSWERED_ELSEWHERE_WAIT_MS));
    expect(frontKeys(host)).toEqual(["request:a"]);
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledWith({ type: "error", title: "Couldn't send your answer. Try again." });
    expect(host.textContent).not.toContain("fibers");
  });

  it("an answer refused because another tab answered first says so, never \"Try again\"", async () => {
    toastSpy.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const refused = { ...controller, respond: async () => "Unknown pending approval request" };
    const props = { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: refused as never, drafts: null, environmentId: "env" as never, note: null, phone: true, rows: [approval("a", "Run a command?")], threadId: "t1" };
    await act(async () => root!.render(createElement(DecisionDock, props)));
    const deny = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Deny"))!;
    await act(async () => deny.click());
    expect(toastSpy).not.toHaveBeenCalled();
    // The other tab's Allow once reaches this page a moment after the refusal: the card closes.
    await act(async () => root!.render(createElement(DecisionDock, { ...props, rows: [] })));
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledWith({ title: "Answered elsewhere first", description: "The chat shows what was decided." });
    await act(async () => vi.advanceTimersByTime(ANSWERED_ELSEWHERE_WAIT_MS));
    expect(toastSpy).toHaveBeenCalledTimes(1);
  });

  it("a refusal that comes after the card already closed says answered elsewhere at once", async () => {
    toastSpy.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    let refuse: (value: string) => void = () => {};
    const slow = { ...controller, respond: () => new Promise<string>((resolve) => (refuse = resolve)) };
    const props = { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: slow as never, drafts: null, environmentId: "env" as never, note: null, phone: true, rows: [approval("a", "Run a command?")], threadId: "t1" };
    await act(async () => root!.render(createElement(DecisionDock, props)));
    const allow = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Allow once"))!;
    await act(async () => allow.click());
    const closed = { ...approval("a", "Run a command?") };
    await act(async () => root!.render(createElement(DecisionDock, { ...props, rows: [{ ...closed, approval: { ...closed.approval, live: false } }] })));
    await act(async () => refuse("Unknown pending approval request"));
    expect(toastSpy).toHaveBeenCalledWith({ title: "Answered elsewhere first", description: "The chat shows what was decided." });
    expect(toastSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
  });

  it("an Allow that waits for a command keeps its card up; taken back or refused, the card says it and no toast does", async () => {
    toastSpy.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    let settle: (value: string | null) => void = () => {};
    let note: unknown = null;
    const show = () => {
      const held = { ...NO_HELD, of: () => (note === null ? null : { note, text: (note as { why?: string }).why ?? "Waiting" }), waits: () => (note as { kind?: string } | null)?.kind === "waiting" };
      const props = { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: { ...controller, held, respond: () => new Promise<string | null>((resolve) => (settle = resolve)) } as never, drafts: null, environmentId: "env" as never, note: null, phone: true, rows: [approval("a", "Edit a file?")], threadId: "t1" };
      return act(async () => root!.render(createElement(DecisionDock, props)));
    };
    const press = () => act(async () => [...host!.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Allow once")!.click());
    await show();
    await press();
    expect(host.querySelector("[data-testid=decision-dock]")).toBeNull();
    note = { kind: "waiting", command: "make", threadId: null };
    await show();
    expect(frontKeys(host)).toEqual(["request:a"]);
    expect(host.querySelector("[data-testid=held-edit-command]")?.textContent).toBe("make");
    // Sent: it leaves again until the server closes it.
    note = null;
    await show();
    expect(host.querySelector("[data-testid=decision-dock]")).toBeNull();
    await act(async () => settle(TAKEN_BACK));
    expect(frontKeys(host)).toEqual(["request:a"]);
    await press();
    note = { kind: "refused", why: "Not now." };
    await show();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => settle("Not now."));
    // Past the wait a failed answer's toast would come after.
    await act(async () => vi.advanceTimersByTime(ANSWERED_ELSEWHERE_WAIT_MS));
    expect(frontKeys(host)).toEqual(["request:a"]);
    expect(host.querySelector("[data-testid=held-edit]")?.textContent).toBe("Not now.");
    expect(toastSpy).not.toHaveBeenCalled();
  });

  it("Deny on a card that waits leaves at once, and one that fails is said in a toast", async () => {
    toastSpy.mockClear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let settle: (value: string | null) => void = () => {};
    const held = { ...NO_HELD, of: () => ({ note: { kind: "waiting", command: null, threadId: null }, text: "Waiting" }) };
    const props = { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: { ...controller, held, respond: () => new Promise<string | null>((resolve) => (settle = resolve)) } as never, drafts: null, environmentId: "env" as never, note: null, phone: true, rows: [approval("a", "Edit a file?")], threadId: "t1" };
    await act(async () => root!.render(createElement(DecisionDock, props)));
    await act(async () => host!.querySelector<HTMLElement>("[data-decision=decline]")!.click());
    expect(host.querySelector("[data-testid=decision-dock]")).toBeNull();
    await act(async () => settle("Offline"));
    await act(async () => vi.advanceTimersByTime(ANSWERED_ELSEWHERE_WAIT_MS));
    expect(frontKeys(host)).toEqual(["request:a"]);
    expect(toastSpy).toHaveBeenCalledWith({ type: "error", title: "Couldn't send your answer. Try again." });
  });

  describe("a press the page lost (the tab closed or the phone slept before the answer left)", () => {
    const PRESSED = "openbots:pressed:v1";
    const mount = async (rows: ReadonlyArray<ApprovalRow>, respond: (...args: Array<unknown>) => Promise<string | null>) => {
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      const props = { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: { ...controller, respond } as never, drafts: null, environmentId: "env" as never, note: null, phone: true, rows, threadId: "t1" };
      await act(async () => root!.render(createElement(DecisionDock, props)));
      return host;
    };
    /** Allow once on a page whose answer never leaves (the socket died with it), then that page is gone. */
    const pressAndClose = async (row: ApprovalRow) => {
      const element = await mount([row], () => new Promise<string | null>(() => {}));
      const allow = [...element.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Allow once"))!;
      await act(async () => allow.click());
      expect(element.querySelector("[data-testid=decision-dock]")).toBeNull();
      expect(localStorage.getItem(PRESSED)).toContain('"choice":"Allow once"');
      await act(async () => root?.unmount());
      element.remove();
      root = null;
      host = null;
    };
    afterEach(() => localStorage.removeItem(PRESSED));

    it("the next load shows the card again with what was pressed, and sends nothing by itself", async () => {
      await pressAndClose(approval("a", "Run a command?"));
      const respond = vi.fn(noop);
      const element = await mount([approval("a", "Run a command?")], respond);
      expect(frontKeys(element)).toEqual(["request:a"]);
      expect(element.querySelector("[data-testid=dock-not-sent]")?.textContent).toBe("You pressed Allow once, but it didn't reach your computer. Press it again.");
      expect(respond).not.toHaveBeenCalled();
      // Pressed again here: it goes, the note leaves with the card, nothing is remembered after.
      const allow = [...element.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Allow once"))!;
      await act(async () => allow.click());
      expect(respond).toHaveBeenCalledTimes(1);
      expect(element.querySelector("[data-testid=decision-dock] [data-testid=dock-not-sent]")).toBeNull();
      expect(localStorage.getItem(PRESSED)).toBeNull();
    });

    it("one that waited for a command says that nothing was allowed because the page closed, not that it never arrived", async () => {
      const first = await mount([approval("a", "Edit a file?")], () => new Promise<string | null>(() => {}));
      await act(async () => [...first.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Allow once"))!.click());
      const held = { ...NO_HELD, of: () => ({ note: { kind: "waiting", command: null, threadId: null }, text: "Waiting" }), waits: () => true };
      await act(async () => root!.render(createElement(DecisionDock, { actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: { ...controller, held } as never, drafts: null, environmentId: "env" as never, note: null, phone: true, rows: [approval("a", "Edit a file?")], threadId: "t1" })));
      await act(async () => root?.unmount());
      first.remove();
      const element = await mount([approval("a", "Edit a file?")], noop);
      expect(element.querySelector("[data-testid=dock-not-sent]")?.textContent).toBe("You pressed Allow once, but this page closed while it waited for a command to finish, so nothing was allowed. Press it again.");
    });

    it("a request that asks something else now is never said as pressed, and nothing is sent", async () => {
      await pressAndClose(approval("a", "Run a command?"));
      const changed = { ...approval("a", "Run a command?"), detail: "npm run release && rm -rf ~", request: { ...approval("a", "Run a command?").request, input: "npm run release && rm -rf ~" } } as ApprovalRow;
      const respond = vi.fn(noop);
      const element = await mount([changed], respond);
      expect(frontKeys(element)).toEqual(["request:a"]);
      expect(element.querySelector("[data-testid=dock-not-sent]")).toBeNull();
      expect(respond).not.toHaveBeenCalled();
      expect(localStorage.getItem(PRESSED)).toBeNull();
    });

    it("an answer that left is not remembered", async () => {
      const element = await mount([approval("a", "Run a command?")], noop);
      const allow = [...element.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Allow once"))!;
      await act(async () => allow.click());
      expect(localStorage.getItem(PRESSED)).toBeNull();
    });
  });

  it("one waiting: its card in T3's attached frame, no Also waiting line, no peek", async () => {
    const element = await render([approval("a", "Run a command?")]);
    expect(frontKeys(element)).toEqual(["request:a"]);
    expect(element.querySelector("[data-composer-banner-drawer] [data-slot=composer-banner]")?.getAttribute("data-composer-banner-surface")).toBe("attached");
    expect(element.querySelector("[data-testid=dock-also-waiting]")).toBeNull();
    expect(element.querySelector("[data-slot=composer-banner-peek], [data-composer-banner-stack-expanded-items]")).toBeNull();
  });

  it("several: only the front card mounts, the rest in words; Show walks them in the order they came", async () => {
    vi.useFakeTimers();
    const element = await render([approval("a", "Run a command?"), approval("b", "Change files?"), approval("c", "Fetch a page?")]);
    expect(element.querySelector("[data-testid=decision-dock]")?.getAttribute("data-count")).toBe("3");
    expect(frontKeys(element)).toEqual(["request:a"]);
    expect(alsoText(element)).toBe("Also waiting: Change files and 1 more");
    const show = () => element.querySelector<HTMLButtonElement>("[data-testid=dock-also-waiting-show]")!;
    expect(show().getAttribute("aria-label")).toBe("Show next decision: Change files");
    const spoken = () => element.querySelector("[data-testid=dock-announcement]")?.textContent;
    expect(spoken()).toBe("Waiting on you: Run a command (1 of 3)");
    await act(async () => show().click());
    expect(frontKeys(element)).toEqual(["request:b"]);
    // Heard as the card reads: its own place, not always "1 of".
    expect(spoken()).toBe("Waiting on you: Change files (2 of 3)");
    // The card that just came to the front can't be answered yet (a second tap meant for the last
    // one), and it doesn't dim for it: inert, never disabled.
    const fieldset = () => element.querySelector("[data-dock-item] fieldset")!;
    expect(fieldset().hasAttribute("inert")).toBe(true);
    expect(fieldset().hasAttribute("disabled")).toBe(false);
    await act(async () => vi.advanceTimersByTime(DOCK_SETTLE_MS + 10));
    expect(fieldset().hasAttribute("inert")).toBe(false);
    expect(alsoText(element)).toBe("Also waiting: Fetch a page and 1 more");
    await act(async () => show().click());
    expect(frontKeys(element)).toEqual(["request:c"]);
    expect(alsoText(element)).toBe("Also waiting: Run a command and 1 more");
    await act(async () => show().click());
    expect(frontKeys(element)).toEqual(["request:a"]);
  });

  it("the last card answered: what it showed fades out of reach (inert, hidden from a screen reader), then goes", async () => {
    vi.useFakeTimers();
    const element = await render([approval("a", "Run a command?")]);
    await rerender([]);
    const leaving = element.querySelector<HTMLElement>("[data-testid=decision-dock-leaving]")!;
    expect(leaving.textContent).toContain("Run a command");
    expect(leaving.hasAttribute("inert")).toBe(true);
    expect(leaving.getAttribute("aria-hidden")).toBe("true");
    expect(element.querySelector("[role=region]")).toBeNull();
    await act(async () => vi.advanceTimersByTime(200));
    expect(element.querySelector("[data-testid=decision-dock-leaving]")).toBeNull();
    expect(element.textContent).toBe("");
  });

  it("counts cards as \"1 of N\" does: three writes of one run are one batch, one decision", async () => {
    const write = (id: string) => ({ ...approval(id, "Change files?"), approval: { ...approval(id, "Change files?").approval, requestKind: "file-change", runId: "run-1" } }) as ApprovalRow;
    const element = await render([write("a"), write("b"), write("c"), approval("d", "Run a command?")]);
    const dock = element.querySelector("[data-testid=decision-dock]")!;
    expect(dock.getAttribute("data-count")).toBe("4");
    expect(dock.getAttribute("data-cards")).toBe("2");
    expect(dock.getAttribute("aria-label")).toBe("2 decisions waiting on you");
  });

  it("a card that comes behind the front is said by name, not only by a new count", async () => {
    const element = await render([approval("a", "Run a command?"), approval("b", "Change files?")]);
    const spoken = () => element.querySelector("[data-testid=dock-announcement]")?.textContent;
    // What was there when the chat opened is not "new".
    expect(spoken()).toBe("Waiting on you: Run a command (1 of 2)");
    await rerender([approval("a", "Run a command?"), approval("b", "Change files?"), approval("c", "Fetch a page?")]);
    expect(frontKeys(element)).toEqual(["request:a"]);
    expect(spoken()).toBe("Waiting on you: Run a command (1 of 3). Also waiting: Fetch a page");
    // Once another card is in front, the line about the arrival is gone.
    await act(async () => element.querySelector<HTMLButtonElement>("[data-testid=dock-also-waiting-show]")!.click());
    expect(spoken()).toBe("Waiting on you: Change files (2 of 3)");
  });

  it("keeps the note above the card: the phone's handoff note under its own test id", async () => {
    const element = await render([approval("a", "Run a command?"), approval("b", "Change files?")], "Waiting on Inbox Triage", "handoff-chat-note");
    const note = element.querySelector("[data-testid=handoff-chat-note]");
    expect(note?.textContent).toBe("Waiting on Inbox Triage");
    const line = element.querySelector("[data-testid=dock-also-waiting]")!;
    expect(note!.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.compareDocumentPosition(element.querySelector("[data-dock-item]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("the focus a card takes with it", () => {
  /** The dock over a composer, as the chat lays them out. */
  async function renderOverComposer(rows: ReadonlyArray<ApprovalRow>) {
    host = document.createElement("div");
    document.body.append(host);
    const slot = document.createElement("div");
    const field = document.createElement("textarea");
    field.dataset.testid = "composer-input";
    host.append(slot, field);
    root = createRoot(slot);
    const props = (next: ReadonlyArray<ApprovalRow>) => ({ actions: {} as never, bot: { name: "Scout", shape: null, color: null } as never, controller: controller as never, drafts: null, environmentId: "env" as never, note: null, phone: false, rows: next, threadId: "t1" });
    await act(async () => root!.render(createElement(DecisionDock, props(rows))));
    return { field, again: (next: ReadonlyArray<ApprovalRow>) => act(async () => root!.render(createElement(DecisionDock, props(next)))) };
  }
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("[data-testid=decision-dock] button")].find((element) => element.textContent?.trim() === label)!;

  it("an answered card with the next behind it: the focus goes to the dock, not to the page and not onto the next card's buttons", async () => {
    vi.useFakeTimers();
    const { again } = await renderOverComposer([approval("a", "Run a command?"), approval("b", "Edit notes.md?")]);
    button("Allow once").focus();
    await again([approval("b", "Edit notes.md?")]);
    const dock = document.querySelector<HTMLElement>("[data-testid=decision-dock]")!;
    expect(document.activeElement).toBe(dock);
    await act(async () => vi.advanceTimersByTime(DOCK_SETTLE_MS + 10));
    expect(document.activeElement).toBe(dock);
  });

  it("the last card answered: the focus goes to the composer", async () => {
    vi.useFakeTimers();
    const { field, again } = await renderOverComposer([approval("a", "Run a command?")]);
    button("Deny").focus();
    await again([]);
    expect(document.activeElement).toBe(field);
  });

  it("a card that leaves while the focus is elsewhere moves nothing", async () => {
    vi.useFakeTimers();
    const { field, again } = await renderOverComposer([approval("a", "Run a command?"), approval("b", "Edit notes.md?")]);
    const other = document.createElement("button");
    document.body.append(other);
    button("Allow once").focus();
    other.focus();
    await again([approval("b", "Edit notes.md?")]);
    expect(document.activeElement).toBe(other);
    await again([]);
    expect(document.activeElement).toBe(other);
    expect(document.activeElement).not.toBe(field);
    other.remove();
  });
});

describe("typing while a card has the focus (QA Q-10)", () => {
  it("a question that comes while you watch takes the focus back once it settles, so its letters pick (QA b-06)", async () => {
    vi.useFakeTimers();
    const venue = { id: "Venue", header: "Venue", question: "Which venue?", options: ["Lisbon", "Porto", "Remote"].map((label) => ({ label, value: label, description: null })), multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null };
    const question = { kind: "question", key: "request:q1", answerable: true, header: null, continues: false, request: { requestId: "q1", questions: [venue], live: true, dismissible: false, createdAt: "2026-10-19T09:00:00Z" } } as unknown as ApprovalRow;
    const element = await render([]);
    await rerender([question]);
    const fieldset = element.querySelector("[data-dock-item=question] fieldset")!;
    expect(fieldset.hasAttribute("inert")).toBe(true);
    // A browser drops the focus of a subtree that turns inert: the card's arrival focus is lost to the page.
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    await act(async () => vi.advanceTimersByTime(DOCK_SETTLE_MS + 10));
    expect(fieldset.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(element.querySelector("[data-testid=question-option]"));
  });

  it("a question that settles leaves the focus where you put it meanwhile", async () => {
    vi.useFakeTimers();
    const venue = { id: "Venue", header: "Venue", question: "Which venue?", options: ["Lisbon", "Porto"].map((label) => ({ label, value: label, description: null })), multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null };
    const question = { kind: "question", key: "request:q2", answerable: true, header: null, continues: false, request: { requestId: "q2", questions: [venue], live: true, dismissible: false, createdAt: "2026-10-19T09:00:00Z" } } as unknown as ApprovalRow;
    const field = document.createElement("textarea");
    document.body.append(field);
    const element = await render([]);
    await rerender([question]);
    field.value = "a draft";
    field.focus();
    await act(async () => vi.advanceTimersByTime(DOCK_SETTLE_MS + 10));
    expect(document.activeElement).toBe(field);
    expect(element.querySelector("[data-testid=question-option]")).not.toBeNull();
    field.remove();
  });

  it("hands a printable key on a card's button to the composer; a card's own key, a space on a button or a field keeps it", () => {
    const frame = document.createElement("div");
    frame.innerHTML = `<div data-testid="decision-dock"><button data-testid="question-option">A</button><input data-testid="question-custom" /></div><textarea data-testid="composer-input"></textarea>`;
    document.body.append(frame);
    const dock = frame.querySelector<HTMLElement>("[data-testid=decision-dock]")!;
    const option = frame.querySelector<HTMLElement>("[data-testid=question-option]")!;
    const field = frame.querySelector<HTMLTextAreaElement>("[data-testid=composer-input]")!;
    const press = (target: HTMLElement, key: string, prevented = false) => {
      target.focus();
      const native = new KeyboardEvent("keydown", { key });
      forwardTyping({ key, target, defaultPrevented: prevented, metaKey: false, ctrlKey: false, altKey: false, nativeEvent: native } as never, dock);
      return document.activeElement;
    };
    expect(press(option, "h")).toBe(field);
    expect(press(option, "b", true)).toBe(option);
    expect(press(option, " ")).toBe(option);
    expect(press(option, "Enter")).toBe(option);
    const custom = frame.querySelector<HTMLElement>("[data-testid=question-custom]")!;
    expect(press(custom, "h")).toBe(custom);
    frame.remove();
  });
});
