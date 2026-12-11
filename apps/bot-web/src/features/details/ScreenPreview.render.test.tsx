// @vitest-environment jsdom
/**
 * `useSeen`, the Computer tab's gate on its frames: true only while the view is in view and the
 * browser tab is visible.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The view's visibility: an IntersectionObserver the test drives.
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

const { useSeen } = await import("./ScreenPreview");
const { useState } = await import("react");

function Probe() {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const seen = useSeen(element);
  return createElement("div", { "data-seen": String(seen), ref: setElement });
}

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  hidden = false;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});
const seen = () => host.querySelector("[data-seen]")?.getAttribute("data-seen");

describe("useSeen", () => {
  it("is true only while in view and the tab is visible", () => {
    act(() => {
      root = createRoot(host);
      root.render(createElement(Probe));
    });
    expect(seen()).toBe("false");
    setInView(true);
    expect(seen()).toBe("true");
    setTabHidden(true);
    expect(seen()).toBe("false");
    setTabHidden(false);
    expect(seen()).toBe("true");
    setInView(false);
    expect(seen()).toBe("false");
  });
});
