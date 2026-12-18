// @vitest-environment jsdom
/**
 * The composer's context ring shows only once it has an arc to draw: a near-empty chat (after a
 * refused turn, ~0%) showed a dot on a faint track that read as a loading spinner. It fades in
 * when it comes into view in an open chat, never when a chat opens already past it.
 */
import type { ContextWindowView } from "@open-bots/t3-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ContextRing } from "./ContextRing";

vi.mock("../../connection/control", () => ({ launcherControlClient: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (usedPercentage: number | null): ContextWindowView => ({
  usedTokens: usedPercentage === null ? 15 : (usedPercentage / 100) * 200_000,
  maxTokens: usedPercentage === null ? null : 200_000,
  usedPercentage,
  remainingTokens: null,
  totalProcessedTokens: null,
  compactsAutomatically: true,
  autoCompactThreshold: null,
  cost: null,
  updatedAt: "2026-12-18T05:00:00.000Z",
  compactions: 0,
  lastCompactedAt: null,
});

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});

function draw(context: ContextWindowView) {
  if (root === null) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  }
  act(() => root!.render(createElement(ContextRing, { context, botSlug: null, spec: null, modelName: null, tidyUpReason: null })));
  return host.querySelector<HTMLElement>("[data-testid=context-ring]");
}

describe("the context ring", () => {
  it("is not drawn while its arc would be shorter than the ring is thick, nor with no window to measure", () => {
    for (const percent of [0, 0.0075, 2, 4.8, null]) expect(draw(at(percent))).toBeNull();
  });

  it("shows once the chat was summarised, however small it is now (right after a Tidy up)", () => {
    expect(draw({ ...at(4), compactions: 1, lastCompactedAt: "2026-12-18T04:59:00.000Z" })?.getAttribute("data-percent")).toBe("4");
  });

  it("shows from the point it draws an arc", () => {
    expect(draw(at(5))?.getAttribute("data-percent")).toBe("5");
    expect(draw(at(62))?.getAttribute("data-percent")).toBe("62");
  });

  it("fades in when it comes into view in an open chat, and not when the chat opens past it", () => {
    expect(draw(at(40))?.classList.contains("enter-fade")).toBe(false);
    // The same chat starts fresh (near 0% again), then fills: this time it comes into view.
    expect(draw(at(0.01))).toBeNull();
    expect(draw(at(12))?.classList.contains("enter-fade")).toBe(true);
  });
});
