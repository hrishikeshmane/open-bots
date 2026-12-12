// @vitest-environment jsdom
/**
 * Settings › General › Desktop app (settings-plus §1, SP4): absent in a browser (not disabled),
 * Open at login through the bridge, and the Quick ask shortcut recorded from a key press. A taken
 * shortcut says so and keeps the old one. The bridge is a fake: nothing reaches a real app.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../connection/client", () => ({ t3: {} }));

import type { DesktopSettingsBridge, QuickAskResult } from "../../lib/desktop";
import { DesktopSettings } from "./DesktopSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid=${id}]`);

function fakeBridge(options: { readonly supported?: boolean; readonly taken?: ReadonlyArray<string> } = {}): DesktopSettingsBridge & { login: boolean; accelerator: string } {
  const bridge = {
    platform: "linux",
    login: false,
    accelerator: "Alt+Shift+Space",
    getOpenAtLogin: async () => ({ supported: options.supported ?? true, on: bridge.login }),
    setOpenAtLogin: vi.fn(async (on: boolean) => {
      bridge.login = on;
      return { ok: true as const, on };
    }),
    getQuickAsk: async () => ({ accelerator: bridge.accelerator, registered: true, defaultAccelerator: "Alt+Shift+Space" }),
    setQuickAsk: vi.fn(async (accelerator: string): Promise<QuickAskResult> => {
      if (options.taken?.includes(accelerator)) return { ok: false, reason: "taken", accelerator: bridge.accelerator };
      bridge.accelerator = accelerator;
      return { ok: true, accelerator };
    }),
  };
  return bridge;
}

const press = (init: KeyboardEventInit) => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));

describe("the Desktop app group", () => {
  it("is absent in a browser", async () => {
    act(() => root.render(createElement(DesktopSettings, { bridge: null })));
    await settle();
    expect(host.innerHTML).toBe("");
  });

  it("turns Open at login on through the app", async () => {
    const bridge = fakeBridge();
    act(() => root.render(createElement(DesktopSettings, { bridge })));
    await settle();
    expect(q("settings-desktop-app")).not.toBeNull();
    act(() => q("open-at-login")!.click());
    await settle();
    expect(bridge.setOpenAtLogin).toHaveBeenCalledWith(true);
    expect(q("open-at-login")!.getAttribute("aria-checked") ?? q("open-at-login")!.dataset.checked).toBeTruthy();
  });

  it("hides Open at login where the app doesn't offer it, and keeps Quick ask", async () => {
    act(() => root.render(createElement(DesktopSettings, { bridge: fakeBridge({ supported: false }) })));
    await settle();
    expect(q("open-at-login")).toBeNull();
    expect(q("quick-ask-keys")?.textContent).toBe("AltShiftSpace");
  });

  it("records a new shortcut from a key press; Shift alone is refused; Escape cancels without closing anything", async () => {
    const bridge = fakeBridge();
    act(() => root.render(createElement(DesktopSettings, { bridge })));
    await settle();
    act(() => q("quick-ask-change")!.click());
    press({ code: "KeyK", key: "K", shiftKey: true });
    expect(q("quick-ask-note")?.textContent).toMatch(/Hold Ctrl, Alt or Super/);
    expect(bridge.setQuickAsk).not.toHaveBeenCalled();
    press({ code: "KeyK", key: "k", ctrlKey: true, shiftKey: true });
    await settle();
    expect(bridge.setQuickAsk).toHaveBeenCalledWith("CmdOrCtrl+Shift+K");
    expect(q("quick-ask-keys")?.textContent).toBe("CtrlShiftK");
    // Reset goes back to the app's default.
    act(() => q("quick-ask-reset")!.click());
    await settle();
    expect(bridge.accelerator).toBe("Alt+Shift+Space");
    // Escape while listening only stops listening.
    act(() => q("quick-ask-change")!.click());
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    press({ code: "Escape", key: "Escape" });
    document.removeEventListener("keydown", outside);
    expect(outside).not.toHaveBeenCalled();
    expect(q("quick-ask-change")).not.toBeNull();
  });

  it("a shortcut another app holds says so and leaves the old one", async () => {
    const bridge = fakeBridge({ taken: ["CmdOrCtrl+Space"] });
    act(() => root.render(createElement(DesktopSettings, { bridge })));
    await settle();
    act(() => q("quick-ask-change")!.click());
    press({ code: "Space", key: " ", ctrlKey: true });
    await settle();
    expect(q("quick-ask-note")?.textContent).toBe("Ctrl+Space is taken by another app. Alt+Shift+Space still opens Quick ask.");
    expect(q("quick-ask-keys")?.textContent).toBe("AltShiftSpace");
  });
});
