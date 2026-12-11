// @vitest-environment jsdom
/** A key typed after the address moved on never lands in the chat that is leaving (unit shortcuts' finding). */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ADOPT_ADDRESS_MS, addressLeft, ChatKeyGuard } from "./ChatKeyGuard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => window.history.replaceState(null, "", "/"));

describe("the composer's keys while the address moves on", () => {
  it("takes no typed key once the address names another chat, and takes them again at its own", () => {
    window.history.replaceState(null, "", "/bots/chief");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(createElement(ChatKeyGuard, { threadId: "t-chief", children: createElement("textarea", { "data-testid": "composer-input" }) })));
    const field = host.querySelector("textarea")!;
    const type = (key: string, extra: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
      field.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(type("a")).toBe(false);
    window.history.pushState(null, "", "/bots/inbox");
    expect(type("a")).toBe(true);
    // Shortcuts still work (⌘1, Escape): only typed characters are held back.
    expect(type("1", { metaKey: true })).toBe(false);
    expect(type("Escape")).toBe(false);
    window.history.pushState(null, "", "/bots/chief");
    expect(type("a")).toBe(false);
    act(() => root.unmount());
    host.remove();
  });

  it("takes the new address as its own when no other chat comes (a rewritten address never shuts it)", () => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/bots/chief");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(createElement(ChatKeyGuard, { threadId: "t-chief", children: createElement("textarea") })));
    const type = () => {
      const event = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
      host.querySelector("textarea")!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    window.history.replaceState(null, "", "/bots/chief-of-staff");
    expect(type()).toBe(true);
    act(() => vi.advanceTimersByTime(ADOPT_ADDRESS_MS * 2));
    expect(type()).toBe(false);
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("counts a deeper page of the chat's own address as its own", () => {
    expect(addressLeft("/bots/chief", "/bots/chief")).toBe(false);
    expect(addressLeft("/bots/chief", "/bots/chief/memory")).toBe(false);
    expect(addressLeft("/bots/chief", "/bots/chiefs")).toBe(true);
    expect(addressLeft("/bots/chief", "/bots/inbox")).toBe(true);
    // A route modal over the chat (Settings) is not another chat.
    expect(addressLeft("/bots/chief", "/settings")).toBe(false);
  });
});
