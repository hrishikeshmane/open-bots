// @vitest-environment jsdom
/**
 * One reason at a time, held long enough to read (docs/design/calm-ui.md §6). While OpenBots stops,
 * the page's connection goes server-down, then tries again ("connecting") and fails, again and
 * again; the probe that tells "the computer doesn't answer" from "its server doesn't" answers a
 * moment after each failure. The banner must not go with each try, nor change its reason with each.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const page = vi.hoisted(() => ({ health: "connected", reachable: null as boolean | null, now: 1_000, stopping: false }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ pathname: "/bots/chief" }) }));
vi.mock("../connection/health", () => ({ useActiveServer: () => ({ environment: null, health: { state: page.health } }), useOnline: () => true }));
vi.mock("../connection/desktopStart", () => ({ onMac: false, startFromDesktop: null }));
vi.mock("../connection/StartOpenBots", () => ({ StartOpenBots: () => null }));
// The probe forgets its answer whenever it is not asked (as useAppReach does).
vi.mock("../../lib/reach", async (load) => ({ ...(await load<typeof import("../../lib/reach")>()), useAppReach: (when: boolean) => (when ? page.reachable : null), useServerRestarting: () => false, useServerStopping: () => page.stopping }));

const { ReachBanner } = await import("./ReachBanner");
const { NOTICE_HOLD_MS, NOTICE_SETTLE_MS, publishReachCause } = await import("../../lib/reach");
vi.spyOn(performance, "now").mockImplementation(() => page.now);

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => publishReachCause(null));

describe("the reach banner while OpenBots stops", () => {
  it("says one reason, the probe's, through every reconnect attempt, and goes at once when connected", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const title = () => host.querySelector("[data-testid=reach-banner] p")?.textContent ?? null;
    const step = async (at: number, health: string, reachable: boolean | null) => {
      Object.assign(page, { now: 1_000 + at, health, reachable });
      await act(async () => root.render(createElement(ReachBanner)));
      return title();
    };
    await step(0, "connected", null);
    const seen = [
      // The server stops answering; the probe has not answered yet: no guess shown.
      await step(0, "server-down", null),
      await step(60, "server-down", false),
      // A reconnect attempt, then it fails again; the probe answers again a moment later.
      await step(60 + NOTICE_SETTLE_MS, "server-down", false),
      await step(400, "connecting", null),
      await step(700, "server-down", null),
      await step(900, "server-down", false),
      await step(1_900, "connecting", null),
      await step(2_100, "server-down", false),
      await step(2_100 + NOTICE_HOLD_MS, "server-down", false),
    ];
    // Nothing until the probe's answer has lasted NOTICE_SETTLE_MS, then that one through every try.
    expect(seen.slice(0, 2)).toEqual([null, null]);
    expect(seen.slice(2)).toEqual(Array(seen.length - 2).fill("OpenBots isn't running on this computer"));
    // Back: gone at once, held reason or not.
    expect(await step(2_200 + NOTICE_HOLD_MS, "connected", null)).toBeNull();
    act(() => root.unmount());
    host.remove();
  });

  it("stopped on purpose on this computer: 'isn't running' as soon as the launcher says so, though its page still answers", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    Object.assign(page, { now: 90_000, health: "server-down", reachable: true, stopping: true });
    await act(async () => root.render(createElement(ReachBanner)));
    page.now += NOTICE_SETTLE_MS;
    await act(async () => root.render(createElement(ReachBanner)));
    expect(host.querySelector("[data-testid=reach-banner] p")?.textContent).toBe("OpenBots isn't running on this computer");
    Object.assign(page, { health: "connected", stopping: false });
    await act(async () => root.render(createElement(ReachBanner)));
    act(() => root.unmount());
    host.remove();
  });

  it("a reason the probe can't tell yet shows after PROBE_WAIT_MS, not never", async () => {
    const { PROBE_WAIT_MS } = await import("../../lib/reach");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    Object.assign(page, { now: 50_000, health: "server-down", reachable: null });
    await act(async () => root.render(createElement(ReachBanner)));
    expect(host.querySelector("[data-testid=reach-banner]")).toBeNull();
    page.now += PROBE_WAIT_MS;
    await act(async () => root.render(createElement(ReachBanner)));
    page.now += 1;
    await act(async () => root.render(createElement(ReachBanner)));
    expect(host.querySelector("[data-testid=reach-banner] p")?.textContent).toBe("OpenBots' server isn't answering");
    page.health = "connected";
    await act(async () => root.render(createElement(ReachBanner)));
    act(() => root.unmount());
    host.remove();
  });
});
