// @vitest-environment jsdom
/**
 * The Bot panel's Notifications switch (design review d-ui-calm item 3): while push isn't set up
 * it is off and disabled, with one line to Settings › Notifications (never "on" beside "Push isn't
 * set up"); once push is set up it shows the Bot's choice and changes it.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Push = { status: string; value: unknown };
let push: Push = { status: "loading", value: null };
const setBotPush = vi.fn(async () => ({ ok: true }));
vi.mock("../../lib/push", () => ({ usePush: () => push, setBotPush }));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("../../connection/launcherComputer", () => ({ useLauncherComputer: () => ({ status: "unavailable", refresh: () => {}, apply: () => {} }) }));
vi.mock("./useBotUsage", () => ({ useBotUsage: () => null }));
vi.mock("./useSelectedBot", () => ({ useSelectedBot: () => ({ status: "loading" }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; hash?: string; children: unknown; "data-testid"?: string }) => createElement("a", { href: `${props.to}${props.hash ? `#${props.hash}` : ""}`, "data-testid": props["data-testid"] }, props.children as never),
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
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  setBotPush.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const row = () => host.querySelector<HTMLElement>("[data-testid=details-notifications]")!;
const toggle = () => host.querySelector<HTMLElement>("[data-testid=details-notifications-switch]")!;
const checked = () => toggle().getAttribute("aria-checked");
const disabled = () => toggle().hasAttribute("data-disabled") || toggle().getAttribute("aria-disabled") === "true";

describe("the Bot panel's Notifications switch", () => {
  it("is off and disabled while push isn't set up, with one line to Settings › Notifications", () => {
    push = { status: "ready", value: info({}) };
    render();
    expect(row().getAttribute("data-push")).toBe("off");
    expect(row().getAttribute("data-push-setup")).toBe("none");
    expect(checked()).toBe("false");
    expect(disabled()).toBe(true);
    const link = host.querySelector("[data-testid=details-notifications-settings]");
    expect(link?.getAttribute("href")).toBe("/settings#notifications");
    expect(row().textContent).toContain("Set up push in Settings › Notifications");
    act(() => toggle().click());
    expect(setBotPush).not.toHaveBeenCalled();
  });

  it("is off and disabled while it loads, without a link yet", () => {
    push = { status: "loading", value: null };
    render();
    expect(row().getAttribute("data-push-setup")).toBe("loading");
    expect(checked()).toBe("false");
    expect(disabled()).toBe(true);
    expect(row().textContent).toContain("Loading…");
  });

  it("works as before once push is set up: on, and a tap mutes the Bot", () => {
    push = { status: "ready", value: info({ configured: true }) };
    render();
    expect(row().getAttribute("data-push")).toBe("on");
    expect(row().getAttribute("data-push-setup")).toBe("ready");
    expect(disabled()).toBe(false);
    expect(row().textContent).toContain("Pushes to your phone");
    expect(host.querySelector("[data-testid=details-notifications-settings]")).toBeNull();
    act(() => toggle().click());
    expect(setBotPush).toHaveBeenCalledWith("inbox", false);
  });

  it("shows a muted Bot as off on Web Push alone", () => {
    push = { status: "ready", value: info({ subscriptions: 1, muted: ["inbox"] }) };
    render();
    expect(row().getAttribute("data-push")).toBe("off");
    expect(disabled()).toBe(false);
    expect(row().textContent).toContain("Muted for this Bot");
  });
});
