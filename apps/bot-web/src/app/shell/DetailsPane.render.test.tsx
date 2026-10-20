// @vitest-environment jsdom
/**
 * The Bot panel's fold (calm-ui §1.8): Profile and Chats open, every other section under one
 * "More", closed at rest but mounted. A section that needs you opens it and is named on its line;
 * `revealDetailsSection` (lib/connectors) opens it at the section it targets.
 */
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useDetailsAttention } from "../../features/details/fold";

let raise: ((on: boolean) => void) | null = null;
function Rules() {
  const [needs, setNeeds] = useState(false);
  raise = setNeeds;
  useDetailsAttention("details.rules", needs ? "Rules" : null);
  return createElement("div", { "data-testid": "details-rules" }, "rule rows");
}
const section = (id: string, title: string, component: () => unknown) => ({ id, order: 0, title, bare: true, component });
vi.mock("../../features", () => ({
  registry: {
    details: [
      section("details.identity", "Profile", () => createElement("div", { "data-testid": "details-identity" })),
      section("details.chats", "Chats", () => createElement("div", { "data-testid": "details-chats" })),
      section("details.rules", "Rules", Rules),
      section("details.routines", "Routines", () => createElement("div", { "data-testid": "details-routines" })),
    ],
  },
}));
vi.mock("./ShellContext", () => ({ useShell: () => ({ selection: { kind: "bot", slug: "inbox" } }) }));

const { DetailsPane } = await import("./DetailsPane");
const { revealDetailsSection } = await import("../../lib/connectors");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  act(() => {
    root = createRoot(host);
    root.render(createElement(DetailsPane));
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  raise = null;
  host.remove();
});

const q = (selector: string) => host.querySelector<HTMLElement>(selector);
const more = () => q("[data-testid=details-more]")!;
const hidden = (element: HTMLElement | null) => element === null || element.closest("[hidden]") !== null;

describe("the Bot panel's More fold", () => {
  it("keeps Profile and Chats open and folds the rest, closed but mounted", () => {
    expect(hidden(q("[data-testid=details-identity]"))).toBe(false);
    expect(hidden(q("[data-testid=details-chats]"))).toBe(false);
    expect(more().hasAttribute("data-open")).toBe(false);
    expect(q("[data-testid=details-rules]")).not.toBeNull();
    expect(hidden(q("[data-testid=details-rules]"))).toBe(true);
    expect(hidden(q("[data-testid=details-routines]"))).toBe(true);
    // One mark per section: the section itself, hidden with the fold until it opens.
    expect(host.querySelectorAll('[data-section="details.rules"]')).toHaveLength(1);
  });

  it("opens when a section under it comes to need you, and names it once closed again", () => {
    act(() => raise!(true));
    expect(more().hasAttribute("data-open")).toBe(true);
    expect(more().getAttribute("data-attention")).toBe("true");
    expect(hidden(q("[data-testid=details-rules]"))).toBe(false);
    act(() => q("[data-testid=details-more-toggle]")!.click());
    expect(more().hasAttribute("data-open")).toBe(false);
    expect(q("[data-testid=details-more-attention]")?.textContent).toBe("Rules need you");
    act(() => raise!(false));
    expect(q("[data-testid=details-more-attention]")).toBeNull();
    expect(more().hasAttribute("data-attention")).toBe(false);
  });

  it("opens at a section revealDetailsSection targets, and not for one outside it", () => {
    act(() => revealDetailsSection(() => undefined, "details.chats"));
    expect(more().hasAttribute("data-open")).toBe(false);
    act(() => revealDetailsSection(() => undefined, "details.rules"));
    expect(more().hasAttribute("data-open")).toBe(true);
    const target = host.querySelectorAll<HTMLElement>('[data-section="details.rules"]');
    expect(target).toHaveLength(1);
    expect(target[0]!.getAttribute("aria-label")).toBe("Rules");
    expect(hidden(target[0]!)).toBe(false);
  });
});
