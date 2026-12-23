/**
 * Which tabs may hold a connection to the launcher open (launcherPlaces.ts), with Node's own Web Locks and
 * BroadcastChannel: each "tab" is a window and a document of its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { LET_GO_MS, wantPlace } from "./launcherPlaces";

const desktop = { bridge: undefined as { role: string } | undefined };

let port = 21_000;
let key = { url: "", device: false };
const open: Array<() => void> = [];

interface Tab {
  readonly states: Array<string>;
  readonly state: () => string | undefined;
  readonly show: () => void;
  readonly hide: () => void;
  readonly putAway: () => void;
  readonly back: () => void;
  readonly close: () => void;
}

function tab(options: { readonly hidden?: boolean; readonly hostname?: string; readonly extra?: boolean; readonly key?: typeof key } = {}): Tab {
  const page = Object.assign(new EventTarget(), { visibilityState: options.hidden ? "hidden" : "visible" });
  const frame = Object.assign(new EventTarget(), { location: { hostname: options.hostname ?? "127.0.0.1" }, openbotsDesktop: desktop.bridge });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", frame);
  const states: Array<string> = [];
  const close = wantPlace(options.key ?? key, (state) => states.push(state), { extra: options.extra ?? false });
  open.push(close);
  const turn = (next: string) => {
    page.visibilityState = next;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  const move = (type: string) => frame.dispatchEvent(Object.assign(new Event(type), { persisted: true }));
  return {
    states,
    state: () => states.at(-1),
    show: () => turn("visible"),
    hide: () => turn("hidden"),
    // A browser hides a page before it puts it away.
    putAway: () => (turn("hidden"), void move("pagehide")),
    back: () => (move("pageshow"), turn("visible")),
    close,
  };
}
const realSetTimeout = globalThis.setTimeout;
/** Locks and messages between tabs land (they need real turns of the loop, not the fake clock). */
const settle = () => new Promise((resolve) => realSetTimeout(resolve, 25));
const held = (tabs: ReadonlyArray<Tab>) => tabs.filter((each) => each.state() === "held").length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  key = { url: `http://127.0.0.1:${(port += 1)}`, device: false };
});
afterEach(async () => {
  for (const close of open.splice(0)) close();
  await settle();
  desktop.bridge = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("places for tabs in view", () => {
  it("four at 127.0.0.1 and one under another spelling: five of the browser's six, whatever is open", async () => {
    const here = Array.from({ length: 9 }, () => tab());
    const other = Array.from({ length: 3 }, () => tab({ hostname: "localhost" }));
    await settle();
    expect(held(here)).toBe(4);
    // Node has one set of locks for both; a browser has one for each spelling.
    for (const each of here) each.close();
    await settle();
    expect(held(other)).toBe(1);
  });

  it("a tab without one is told so, and gets the next one freed, in turn", async () => {
    const [a, b, c, d] = Array.from({ length: 4 }, () => tab());
    await settle();
    const fifth = tab();
    await settle();
    const sixth = tab();
    await settle();
    expect([fifth.state(), sixth.state()]).toEqual(["none", "none"]);
    b!.close();
    await settle();
    expect([fifth.state(), sixth.state()]).toEqual(["held", "none"]);
    d!.close();
    await settle();
    expect(sixth.state()).toBe("held");
    expect([a!.state(), c!.state()]).toEqual(["held", "held"]);
  });

  it("one launcher's places are not another's", async () => {
    const one = Array.from({ length: 4 }, () => tab());
    const two = tab({ key: { url: `http://127.0.0.1:${(port += 1)}`, device: false } });
    await settle();
    expect(held([...one, two])).toBe(5);
  });
});

describe("a hidden tab", () => {
  it("gives its place up a few seconds later, and asks again when it is shown", async () => {
    const only = tab();
    await settle();
    only.hide();
    vi.advanceTimersByTime(LET_GO_MS - 1);
    expect(only.state()).toBe("held");
    vi.advanceTimersByTime(1);
    expect(only.state()).toBe("away");
    only.show();
    await settle();
    expect(only.states).toEqual(["held", "away", "held"]);
  });

  it("shown again before that, nothing closed and nothing opened", async () => {
    const only = tab();
    await settle();
    for (let index = 0; index < 5; index += 1) {
      only.hide();
      vi.advanceTimersByTime(LET_GO_MS - 1);
      only.show();
      await settle();
    }
    vi.advanceTimersByTime(LET_GO_MS * 2);
    expect(only.states).toEqual(["held"]);
  });

  it("keeps it while the tab shown instead finds another free: two tabs never take turns with one", async () => {
    // The browser's answer about the lock can come after the other tab's word: here it always does.
    const request = navigator.locks.request.bind(navigator.locks) as (...args: Array<unknown>) => Promise<unknown>;
    vi.stubGlobal("navigator", { locks: { request: async (...args: Array<unknown>) => (await new Promise((resolve) => realSetTimeout(resolve, 5)), request(...args)) } });
    const one = tab();
    const two = tab({ hidden: true });
    await settle();
    for (let index = 0; index < 4; index += 1) {
      two.show();
      one.hide();
      await settle();
      one.show();
      two.hide();
      await settle();
    }
    expect([one.states, two.states]).toEqual([["held"], ["away", "held"]]);
  });

  it("gives it up at once to a tab in view that has none, whichever came first", async () => {
    const tabs = Array.from({ length: 4 }, () => tab());
    await settle();
    tabs[0]!.hide();
    const late = tab();
    await settle();
    expect([tabs[0]!.state(), late.state()]).toEqual(["away", "held"]);
    const waits = tab();
    await settle();
    expect(waits.state()).toBe("none");
    tabs[1]!.hide();
    await settle();
    expect([tabs[1]!.state(), waits.state()]).toEqual(["away", "held"]);
  });

  it("opened in the background, it never takes one", async () => {
    const back = tab({ hidden: true });
    await settle();
    expect(back.states).toEqual(["away"]);
  });

  it("hidden while it waits, it stops waiting", async () => {
    const tabs = Array.from({ length: 4 }, () => tab());
    await settle();
    const waits = tab();
    await settle();
    waits.hide();
    tabs[0]!.close();
    await settle();
    expect(waits.state()).toBe("away");
    const next = tab();
    await settle();
    expect(next.state()).toBe("held");
  });
});

describe("given back", () => {
  it("it hears its page no more, and needs nothing of a page that is gone by then", async () => {
    const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const frame = Object.assign(new EventTarget(), { location: { hostname: "127.0.0.1" } });
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", frame);
    const states: Array<string> = [];
    const giveBack = wantPlace(key, (state) => states.push(state));
    await settle();
    // As a test's page after its teardown.
    Object.assign(page, { removeEventListener: undefined });
    Object.assign(frame, { removeEventListener: undefined });
    giveBack();
    page.dispatchEvent(new Event("visibilitychange"));
    frame.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    frame.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await settle();
    expect(states).toEqual(["held"]);
  });

  it("a page that lacks what it needs from the start is an error, not a quiet nothing", () => {
    vi.stubGlobal("document", { visibilityState: "visible" });
    vi.stubGlobal("window", { location: { hostname: "127.0.0.1" } });
    expect(() => wantPlace(key, () => undefined)).toThrow(TypeError);
  });
});

describe("a page put away for Back", () => {
  it("gives its place up at once and asks again when it comes back", async () => {
    const tabs = Array.from({ length: 4 }, () => tab());
    await settle();
    const fifth = tab();
    await settle();
    tabs[0]!.putAway();
    await settle();
    expect([tabs[0]!.state(), fifth.state()]).toEqual(["stored", "held"]);
    tabs[0]!.back();
    await settle();
    expect(tabs[0]!.state()).toBe("none");
    fifth.close();
    await settle();
    expect(tabs[0]!.state()).toBe("held");
  });
});

describe("a Bot's screen and the apps feed (extra)", () => {
  it("give their place to another tab's stream, and get one back when one is free", async () => {
    const streams = Array.from({ length: 2 }, () => tab());
    const extras = Array.from({ length: 2 }, () => tab({ extra: true }));
    await settle();
    expect(held([...streams, ...extras])).toBe(4);
    const stream = tab();
    await settle();
    expect(stream.state()).toBe("held");
    // Both let go for the one stream; the other is back within half a second.
    vi.advanceTimersByTime(500);
    await settle();
    expect(held(extras)).toBe(1);
    expect(held([...streams, stream])).toBe(3);
    streams[0]!.close();
    await settle();
    vi.advanceTimersByTime(500);
    await settle();
    expect(held(extras)).toBe(2);
  });

  it("never take a stream's, and find a place a closed tab said nothing about", async () => {
    const streams = Array.from({ length: 4 }, () => tab());
    await settle();
    const extra = tab({ extra: true });
    await settle();
    expect([held(streams), extra.state()]).toEqual([4, "none"]);
    // As a crash: the lock goes, no word is said.
    const said = vi.spyOn(BroadcastChannel.prototype, "postMessage").mockImplementation(() => undefined);
    streams[0]!.close();
    said.mockRestore();
    await settle();
    expect(extra.state()).toBe("none");
    vi.advanceTimersByTime(5_000);
    await settle();
    expect(extra.state()).toBe("held");
  });
});

describe("who isn't limited", () => {
  it("a phone or another computer: every page holds its own, hidden too, until it is put away", async () => {
    const remote = { url: "https://computer.example/x", device: true };
    const tabs = Array.from({ length: 9 }, () => tab({ key: remote }));
    await settle();
    expect(held(tabs)).toBe(9);
    tabs[0]!.hide();
    vi.advanceTimersByTime(LET_GO_MS * 2);
    expect(tabs[0]!.states).toEqual(["held"]);
    tabs[0]!.putAway();
    expect(tabs[0]!.state()).toBe("stored");
    tabs[0]!.back();
    expect(tabs[0]!.state()).toBe("held");
  });

  it("the desktop app's main window, hidden too; its other windows are tabs like any", async () => {
    desktop.bridge = { role: "main" };
    const main = tab();
    await settle();
    main.hide();
    vi.advanceTimersByTime(LET_GO_MS * 2);
    expect(main.states).toEqual(["held"]);
    desktop.bridge = { role: "popout" };
    const side = tab();
    await settle();
    side.hide();
    vi.advanceTimersByTime(LET_GO_MS);
    expect(side.state()).toBe("away");
  });

  it("a browser with no Web Locks: a tab in view holds its connection, a hidden one doesn't", async () => {
    vi.stubGlobal("navigator", {});
    const tabs = Array.from({ length: 6 }, () => tab());
    expect(held(tabs)).toBe(6);
    tabs[0]!.hide();
    vi.advanceTimersByTime(LET_GO_MS);
    expect(tabs[0]!.state()).toBe("away");
  });
});
