// @vitest-environment jsdom
/**
 * A Bot's Notifications switch (Bot settings › Notifications): never a dead end. While no push is
 * set up, turning it on sets this browser up right there (Settings › This device's own flow); where
 * this browser can't (an iPhone outside the Home Screen, an app without its offline copy…), the
 * row says why and links to the exact Settings row. Once push is set up it shows the Bot's choice
 * and changes it.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Push = { status: string; value: unknown };
let push: Push = { status: "loading", value: null };
let support = "ok";
let enabled: { ok: true } | { ok: false; error: string } = { ok: true };
const setBotPush = vi.fn(async () => ({ ok: true }));
const enableDevicePush = vi.fn(async () => enabled);
vi.mock("../../lib/push", () => ({ usePush: () => push, setBotPush }));
vi.mock("../../lib/pwa", () => ({ useServiceWorkerState: () => "on" }));
vi.mock("../../lib/webpush", async (original) => ({ ...(await original<typeof import("../../lib/webpush")>()), deviceSupport: () => support, enableDevicePush }));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("../../connection/launcherComputer", () => ({ useLauncherComputer: () => ({ status: "unavailable", refresh: () => {}, apply: () => {} }) }));
vi.mock("./useBotUsage", () => ({ useBotUsage: () => null }));
vi.mock("./useSelectedBot", () => ({ useSelectedBot: () => ({ status: "loading" }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; hash?: string; search?: { row?: string }; children?: unknown; className?: string; "data-testid"?: string }) =>
    createElement("a", { href: `${props.to}${props.search?.row ? `?row=${props.search.row}` : ""}${props.hash ? `#${props.hash}` : ""}`, className: props.className, "data-testid": props["data-testid"] }, props.children as never),
  useNavigate: () => () => undefined,
}));

const { NotificationsRow } = await import("./OverviewSection");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const info = (overrides: { configured?: boolean; subscriptions?: number; muted?: ReadonlyArray<string> }) => ({
  configured: overrides.configured ?? false,
  webPush: { subscriptions: Array.from({ length: overrides.subscriptions ?? 0 }, (_, index) => ({ id: String(index) })) },
  config: { mutedBots: overrides.muted ?? [] },
});

let root: Root | null = null;
let host: HTMLDivElement;
const render = () =>
  act(() => {
    root ??= createRoot(host);
    root.render(createElement(NotificationsRow, { bot: { slug: "inbox", name: "Inbox Triage" } }));
  });
const flush = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  setBotPush.mockClear();
  enableDevicePush.mockClear();
  support = "ok";
  enabled = { ok: true };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const row = () => host.querySelector<HTMLElement>("[data-testid=details-notifications]")!;
const toggle = () => host.querySelector<HTMLElement>("[data-testid=details-notifications-switch]");
const checked = () => toggle()?.getAttribute("aria-checked");
const disabled = () => toggle()!.hasAttribute("data-disabled") || toggle()!.getAttribute("aria-disabled") === "true";
const setUpLink = () => host.querySelector("[data-testid=details-notifications-settings]");

describe("a Bot's Notifications switch", () => {
  it("while no push is set up, turning it on sets this browser up right there", async () => {
    push = { status: "ready", value: info({}) };
    render();
    expect(row().getAttribute("data-push-setup")).toBe("here");
    expect(checked()).toBe("false");
    expect(disabled()).toBe(false);
    expect(setUpLink()).toBeNull();
    expect(row().textContent).toContain("Turn on to get a push on this device");
    act(() => toggle()!.click());
    expect(enableDevicePush).toHaveBeenCalledTimes(1);
    expect(row().textContent).toContain("Asking this browser…");
    await flush();
    // On: the launcher's answer (refreshed by the set-up) turns the row into the Bot's own switch.
    push = { status: "ready", value: info({ subscriptions: 1 }) };
    render();
    expect(row().getAttribute("data-push-setup")).toBe("ready");
    expect(row().getAttribute("data-push")).toBe("on");
  });

  it("turns a muted Bot back on with the set-up", async () => {
    push = { status: "ready", value: info({ muted: ["inbox"] }) };
    render();
    act(() => toggle()!.click());
    await flush();
    expect(setBotPush).toHaveBeenCalledWith("inbox", true);
  });

  it("says why when the browser said no, and lets you try again", async () => {
    push = { status: "ready", value: info({}) };
    enabled = { ok: false, error: "Notifications weren't allowed." };
    render();
    act(() => toggle()!.click());
    await flush();
    expect(host.querySelector("[data-testid=details-notifications-problem]")?.textContent).toBe("Notifications weren't allowed.");
    expect(checked()).toBe("false");
    expect(disabled()).toBe(false);
  });

  it("where this browser can't, says why and links to the exact Settings row", () => {
    push = { status: "ready", value: info({}) };
    support = "ios-install";
    render();
    expect(toggle()).toBeNull();
    expect(row().getAttribute("data-push-setup")).toBe("none");
    expect(row().textContent).toContain("add OpenBots to the Home Screen first");
    expect(setUpLink()?.getAttribute("href")).toBe("/settings?row=this-device#notifications");
  });

  it("points at ntfy where this browser can't get pushes at all", () => {
    push = { status: "ready", value: info({}) };
    support = "worker-off";
    render();
    expect(toggle()).toBeNull();
    expect(row().textContent).toContain("Push through ntfy instead");
    expect(setUpLink()?.getAttribute("href")).toBe("/settings?row=push-ntfy#notifications");
  });

  it("says Loading while it loads, with nothing to press yet", () => {
    push = { status: "loading", value: null };
    render();
    expect(row().getAttribute("data-push-setup")).toBe("loading");
    expect(toggle()).toBeNull();
    expect(row().textContent).toContain("Loading…");
  });

  it("works as before once push is set up: on, and a tap mutes the Bot", () => {
    push = { status: "ready", value: info({ configured: true }) };
    render();
    expect(row().getAttribute("data-push")).toBe("on");
    expect(row().getAttribute("data-push-setup")).toBe("ready");
    expect(disabled()).toBe(false);
    expect(row().textContent).toContain("Pushes to your phone");
    expect(setUpLink()).toBeNull();
    act(() => toggle()!.click());
    expect(setBotPush).toHaveBeenCalledWith("inbox", false);
    expect(enableDevicePush).not.toHaveBeenCalled();
  });

  it("shows a muted Bot as off on Web Push alone", () => {
    push = { status: "ready", value: info({ subscriptions: 1, muted: ["inbox"] }) };
    render();
    expect(row().getAttribute("data-push")).toBe("off");
    expect(disabled()).toBe(false);
    expect(row().textContent).toContain("Muted for this Bot");
  });
});
