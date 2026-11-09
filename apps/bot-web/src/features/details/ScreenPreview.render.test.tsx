// @vitest-environment jsdom
/**
 * The panel's Computer row (shell design §5): a frame counter (`data-frames`) proves frames are
 * painted only while the thumbnail is in view and the tab is visible; out of view or a hidden tab,
 * the shared stream is let go (it stops with its last subscriber) and the counter stands still. Off
 * reads "Off"; a card waiting says it needs you; no launcher computer, no row.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// One fake stream at a time: `push()` delivers a frame to whoever subscribed.
const fake = vi.hoisted(() => {
  const state = { deliver: null as ((jpeg: ArrayBuffer) => void) | null, opened: 0, stopped: 0, clock: 0, canOperate: null as boolean | null };
  const connect = (_client: unknown, _bot: string, handlers: { onFrame: (jpeg: ArrayBuffer) => void }, options: { canOperate: boolean }) => {
    state.opened += 1;
    state.canOperate = options.canOperate;
    state.deliver = handlers.onFrame;
    return {
      send: () => true,
      stop: () => {
        state.stopped += 1;
        state.deliver = null;
      },
    };
  };
  return { state, connect };
});
const push = () => {
  fake.state.clock += 600;
  fake.state.deliver?.(new ArrayBuffer(4));
};

const info = (overrides: Record<string, unknown> = {}) => ({ enabled: true, running: true, controller: "agent", site: "news.test", url: "http://news.test/", pending: [], steps: [], tabs: [], downloads: [], signedIn: [], lastStepAt: null, ...overrides });
let computer: Record<string, unknown> = { status: "ready", info: info() };
const navigate = vi.fn();
let canOperate = true;
vi.mock("./canOperate", () => ({ useComputerCanOperate: () => canOperate }));
vi.mock("./screen", async () => ({ screenHub: (await import("./screenHub")).createScreenHub(fake.connect as never, () => fake.state.clock) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop" }) }));
vi.mock("../../connection/client", () => ({ t3: { thread: { chatOutlineAtom: () => null }, computer: { framePainter: (_canvas: unknown, onPainted?: () => void) => ({ paint: () => onPainted?.(), stop: () => {} }) } } }));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => ({ computer: {} }) }));
vi.mock("../../connection/launcherComputer", () => ({ useLauncherComputer: () => ({ ...computer, refresh: () => {}, apply: () => {} }) }));
vi.mock("./ui", () => ({ browserZone: () => "UTC", PANEL_ROW: "", useMinuteNow: () => Date.parse("2026-10-29T12:00:00Z") }));
vi.mock("./useSelectedBot", () => ({ useSelectedBot: () => ({ status: "ready", bot: { slug: "scout", name: "Scout", environmentId: "env", homeThread: null } }) }));

// The frame's visibility: an IntersectionObserver the test drives.
let observerCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
class FakeObserver {
  constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
    observerCallback = callback;
  }
  observe() {}
  disconnect() {}
}
globalThis.IntersectionObserver = FakeObserver as never;
const setInView = (inView: boolean) => act(() => observerCallback?.([{ isIntersecting: inView }]));
let hidden = false;
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
const setTabHidden = (next: boolean) =>
  act(() => {
    hidden = next;
    document.dispatchEvent(new Event("visibilitychange"));
  });

const { ScreenSection } = await import("./ScreenPreview");

let root: Root | null = null;
let host: HTMLDivElement;
const render = () =>
  act(() => {
    root ??= createRoot(host);
    root.render(createElement(ScreenSection, { selection: { kind: "bot", slug: "scout" }, variant: "panel" }));
  });
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  fake.state.opened = fake.state.stopped = 0;
  hidden = false;
  computer = { status: "ready", info: info() };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});
const frame = () => host.querySelector<HTMLElement>("[data-testid=screen-frame]");
const frames = () => Number(frame()?.getAttribute("data-frames"));

describe("the panel's Screen", () => {
  it("paints frames only while in view and the tab is visible: the counter stops and the stream is let go otherwise", () => {
    render();
    expect(frame()?.getAttribute("data-state")).toBe("live");
    expect(fake.state.opened).toBe(0);
    setInView(true);
    expect(fake.state.opened).toBe(1);
    act(() => {
      push();
      push();
      push();
    });
    expect(frames()).toBe(3);
    setInView(false);
    expect(fake.state.stopped).toBe(1);
    act(() => push());
    expect(frames()).toBe(3);
    setInView(true);
    act(() => push());
    expect(frames()).toBe(4);
    setTabHidden(true);
    expect(fake.state.stopped).toBe(2);
    act(() => push());
    expect(frames()).toBe(4);
    setTabHidden(false);
    act(() => push());
    expect(frames()).toBe(5);
    expect(host.querySelector("[data-testid=details-screen]")?.textContent).toContain("Scout's computer");
    expect(host.querySelector("[data-testid=screen-caption]")?.textContent).toBe("Open · news.test");
    act(() => host.querySelector<HTMLElement>("[data-testid=details-screen]")!.click());
    expect(navigate).toHaveBeenCalledWith({ to: "/bots/$slug/computer", params: { slug: "scout" } });
  });

  it("says Off when off, and shows the last frame and that it needs you when a card waits (no stream)", () => {
    computer = { status: "ready", info: info({ enabled: false, running: false }) };
    render();
    expect(frame()?.getAttribute("data-state")).toBe("off");
    expect(host.querySelector("[data-testid=screen-caption]")?.textContent).toBe("Off");
    computer = { status: "ready", info: info({ pending: [{ summary: "Open shop.test?" }] }) };
    render();
    setInView(true);
    expect(frame()?.getAttribute("data-state")).toBe("paused");
    expect(host.querySelector("[data-testid=screen-needs-you]")).not.toBeNull();
    expect(host.querySelector("[data-testid=screen-caption]")?.textContent).toBe("Paused on news.test · needs you");
    expect(fake.state.opened).toBe(0);
  });

  it("opens the shared stream with the Computer page's canOperate rule, never more (review G2)", () => {
    canOperate = false;
    render();
    setInView(true);
    expect(fake.state.opened).toBe(1);
    expect(fake.state.canOperate).toBe(false);
    canOperate = true;
  });

  it("is not there when the install has no launcher computer", () => {
    computer = { status: "unavailable" };
    render();
    expect(host.querySelector("[data-testid=details-screen]")).toBeNull();
  });
});
