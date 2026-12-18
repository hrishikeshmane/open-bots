// @vitest-environment jsdom
/**
 * The connection notice on Home and Settings while OpenBots stops (docs/design/calm-ui.md §6): one
 * reason through every reconnect attempt, the probe's rather than the guess before it, and gone at
 * once when connected. Health, the probe and the launcher are stubbed; the hold is the app's own.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ health: "connected", reachable: null as boolean | null, now: 1_000, stopping: false }));
vi.mock("./health", () => ({
  useActiveServer: () => ({
    environment: { environmentId: "env", label: "my-laptop", httpBaseUrl: "http://127.0.0.1:4773" },
    health: { state: state.health, label: state.health, detail: null, rawDetail: null, retryAt: null },
  }),
  shortHostLabel: (label: string) => label,
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ to: _to, ...props }: Record<string, unknown>) => createElement("a", props),
}));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", pathname: "/settings" }) }));
vi.mock("./ConnectBrowser", () => ({ ConnectBrowser: () => null, ownRequestId: () => null, withdrawOwnRequest: async () => undefined }));
vi.mock("./desktopStart", () => ({ onMac: false, startFromDesktop: null }));
vi.mock("../../connection/client", () => ({ t3: { servers: {} } }));
// The probe forgets its answer whenever it is not asked (as useAppReach does).
vi.mock("../../lib/reach", async (load) => ({ ...(await load<typeof import("../../lib/reach")>()), appSavedHere: () => false, useAppReach: (when: boolean) => (when ? state.reachable : null), useServerRestarting: () => false, useServerStopping: () => state.stopping }));

const { ConnectionNotice } = await import("./ConnectionNotice");
const { NOTICE_HOLD_MS, NOTICE_SETTLE_MS } = await import("../../lib/reach");
vi.spyOn(performance, "now").mockImplementation(() => state.now);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(state, { health: "connected", reachable: null, now: 1_000, stopping: false });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const step = async (at: number, health: string, reachable: boolean | null) => {
  Object.assign(state, { now: 1_000 + at, health, reachable });
  await act(async () => root.render(createElement(ConnectionNotice)));
  const notice = host.querySelector<HTMLElement>("[data-testid=connection-notice]");
  return notice === null ? null : `${notice.dataset.state}: ${notice.querySelector("p")?.textContent}`;
};

describe("the connection notice while OpenBots stops", () => {
  it("keeps one reason through every reconnect attempt and goes at once when connected", async () => {
    await step(0, "connected", null);
    const seen = [
      await step(0, "server-down", null),
      await step(60, "server-down", false),
      await step(60 + NOTICE_SETTLE_MS, "server-down", false),
      await step(400, "connecting", null),
      await step(700, "server-down", null),
      await step(900, "server-down", false),
      await step(1_900, "connecting", null),
      await step(2_100 + NOTICE_HOLD_MS, "server-down", false),
    ];
    expect(seen.slice(0, 2)).toEqual([null, null]);
    expect(new Set(seen.slice(2))).toEqual(new Set(["computer-unreachable: OpenBots isn't running on this computer"]));
    expect(await step(2_200 + NOTICE_HOLD_MS, "connected", null)).toBeNull();
  });

  it("stopped on purpose on this computer: 'isn't running' as soon as the launcher says so, though its page still answers", async () => {
    await step(0, "connected", null);
    state.stopping = true;
    await step(0, "server-down", true);
    expect(await step(NOTICE_SETTLE_MS, "server-down", true)).toBe("computer-unreachable: OpenBots isn't running on this computer");
  });

  it("a page that never connected says nothing while it connects", async () => {
    expect(await step(0, "connecting", null)).toBeNull();
  });
});
