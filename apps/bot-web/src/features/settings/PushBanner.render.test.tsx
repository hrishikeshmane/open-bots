// @vitest-environment jsdom
/**
 * Notifications' banner and the nav mark follow this browser's notification permission live
 * (settings-plus §1.7): allowing or blocking in the browser's own settings changes them with no
 * reload. The permission comes from an injected source, never from the host's browser.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { until } from "../../lib/until.testing";
import type { PermissionSource, PushPermission } from "../../lib/webpush";
import { howToAllow, PushBanner, pushBannerKind, PUSH_BANNER_COPY } from "./PushBanner";
import { usePushStatus } from "./pushAttention";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../lib/webpush", async (original) => ({ ...(await original<typeof import("../../lib/webpush")>()), enableDevicePush: vi.fn(async () => ({ ok: true })) }));

/** A browser whose permission the test changes, as the site settings would. */
function fakeSource(initial: PushPermission): PermissionSource & { set: (next: PushPermission) => void } {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next) => {
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  // A browser that can get pushes: secure, with Push and a service worker.
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  Object.defineProperty(window, "PushManager", { configurable: true, value: class {} });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const banner = () => host.querySelector<HTMLElement>("[data-testid=push-banner]");

function Mark(props: { readonly source: PermissionSource }) {
  return createElement("output", { "data-testid": "mark" }, usePushStatus(props.source) ?? "none");
}

describe("the Notifications banner", () => {
  it("says what this browser allows, and offers only what can work", () => {
    expect(pushBannerKind("ok", "default")).toBe("allow");
    expect(pushBannerKind("denied", "denied")).toBe("denied");
    expect(pushBannerKind("ios-install", "default")).toBe("ios");
    expect(pushBannerKind("ok", "granted")).toBeNull();
    for (const support of ["unsupported", "insecure", "dev", "worker-off"] as const) expect(pushBannerKind(support, "default"), support).toBeNull();
  });

  it("goes away without a reload when notifications are allowed in the browser, and the nav mark with it", async () => {
    const source = fakeSource("default");
    act(() => root.render(createElement("div", null, createElement(PushBanner, { source }), createElement(Mark, { source }))));
    expect(banner()?.dataset.kind).toBe("allow");
    expect(banner()?.textContent).toContain(PUSH_BANNER_COPY.allow.title);
    expect(host.querySelector("[data-testid=push-banner-allow]")).not.toBeNull();
    expect(host.querySelector("[data-testid=mark]")?.textContent).toBe("Not allowed here");

    act(() => source.set("granted"));
    // It leaves (a fade and its height), then is gone.
    expect(banner()?.dataset.leaving).toBe("true");
    expect(host.querySelector("[data-testid=mark]")?.textContent).toBe("none");
    await until("the banner has gone", () => banner() === null);
    expect(banner()).toBeNull();
  });

  it("turns into the blocked banner, with how to allow and no button, when the browser blocks it", () => {
    const source = fakeSource("default");
    act(() => root.render(createElement("div", null, createElement(PushBanner, { source, userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36" }), createElement(Mark, { source }))));
    act(() => source.set("denied"));
    expect(banner()?.dataset.kind).toBe("denied");
    expect(banner()?.dataset.leaving).toBeUndefined();
    expect(host.querySelector("[data-testid=push-banner-allow]")).toBeNull();
    expect(host.querySelector("[data-testid=push-banner-how]")?.textContent).toBe("How to allow");
    expect(host.querySelector("[data-testid=mark]")?.textContent).toBe("Blocked here");
    // And back: allowed in the site settings, so it leaves.
    act(() => source.set("granted"));
    expect(banner()?.dataset.leaving).toBe("true");
  });

  it("isn't there when the browser already allows notifications", () => {
    act(() => root.render(createElement(PushBanner, { source: fakeSource("granted") })));
    expect(banner()).toBeNull();
  });

  it("knows where each browser keeps the setting", () => {
    expect(howToAllow("Mozilla/5.0 (Macintosh) AppleWebKit Version/18 Safari/605").steps[0]).toMatch(/Safari › Settings › Websites/);
    expect(howToAllow("Mozilla/5.0 (Android 15) Chrome/140 Mobile Safari/537").steps[0]).toMatch(/Site settings/);
    expect(howToAllow("Mozilla/5.0 Firefox/140.0").browser).toBe("Firefox");
    expect(howToAllow("Mozilla/5.0 Chrome/140 Edg/140").browser).toBe("Edge");
    expect(howToAllow("curl/8").browser).toBe("your browser");
  });
});
