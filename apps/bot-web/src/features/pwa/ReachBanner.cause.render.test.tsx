// @vitest-environment jsdom
/**
 * The banner works out why the page can't reach OpenBots and publishes it on every page, so a
 * failed message's line and a toast say the cause its title says, and nothing once it is back.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const page = vi.hoisted(() => ({ pathname: "/settings", health: "server-down", reachable: false as boolean | null }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ pathname: page.pathname }) }));
vi.mock("../connection/health", () => ({ useActiveServer: () => ({ environment: null, health: { state: page.health } }), useOnline: () => true }));
vi.mock("../connection/desktopStart", () => ({ onMac: false, startFromDesktop: null }));
vi.mock("../connection/StartOpenBots", () => ({ StartOpenBots: () => null }));
vi.mock("../../lib/reach", async (load) => ({ ...(await load<typeof import("../../lib/reach")>()), useAppReach: (when: boolean) => (when ? page.reachable : null), useServerRestarting: () => false, useServerStopping: () => false }));

const { ReachBanner } = await import("./ReachBanner");
const { currentReachCause, NOTICE_HOLD_MS, NOTICE_SETTLE_MS, publishReachCause } = await import("../../lib/reach");
const clock = { now: 1_000 };
vi.spyOn(performance, "now").mockImplementation(() => clock.now);

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => publishReachCause(null));

describe("the reach banner's cause", () => {
  it("is published off the chat pages too, as the notice's title says it, and cleared once the server is back", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    // jsdom's page is on localhost: OpenBots isn't running on this computer.
    await act(async () => root.render(createElement(ReachBanner)));
    expect(host.textContent).toBe("");
    clock.now += NOTICE_SETTLE_MS;
    await act(async () => root.render(createElement(ReachBanner)));
    expect(currentReachCause()).toBe("OpenBots isn't running on this computer");
    // Another reason is said once the one shown has held long enough to read (calm-ui §6).
    page.reachable = true;
    await act(async () => root.render(createElement(ReachBanner)));
    expect(currentReachCause()).toBe("OpenBots isn't running on this computer");
    clock.now += NOTICE_HOLD_MS;
    await act(async () => root.render(createElement(ReachBanner)));
    clock.now += NOTICE_SETTLE_MS;
    await act(async () => root.render(createElement(ReachBanner)));
    expect(currentReachCause()).toBe("OpenBots' server isn't answering");
    page.health = "connected";
    await act(async () => root.render(createElement(ReachBanner)));
    expect(currentReachCause()).toBeNull();
    act(() => root.unmount());
    host.remove();
  });
});
