// @vitest-environment jsdom
/**
 * The panel's Needs you row (shell design §5) opens "{Name} settings" at the page it names, through
 * `revealDetailsSection`: at what needs you, apps first.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { DetailsAttentionState } from "./fold";

const navigate = vi.fn();
const reveal = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../../lib/connectors", () => ({ revealDetailsSection: reveal }));
vi.mock("../connectors/AppsDetails", () => ({ AppsAttention: () => null }));
vi.mock("./RulesSection", () => ({ RulesAttention: () => null }));

const { NeedsYouSection } = await import("./panelParts");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
const render = (node: ReturnType<typeof createElement>) =>
  act(() => {
    root ??= createRoot(host);
    root.render(node);
  });
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  reveal.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});
const selection = { kind: "bot", slug: "inbox" } as const;
const q = (selector: string) => host.querySelector<HTMLElement>(selector);

describe("the panel's Needs you row", () => {
  it("is not there while nothing needs you", () => {
    render(createElement(DetailsAttentionState, { value: {} }, createElement(NeedsYouSection, { selection })));
    expect(q("[data-testid=details-needs-you]")).toBeNull();
  });

  it("says the first thing, counts the rest, and opens Bot settings at it", () => {
    render(createElement(DetailsAttentionState, { value: { "details.rules": "A rule is paused", "connectors.apps": "Gmail isn't connected" } }, createElement(NeedsYouSection, { selection })));
    const row = q("[data-testid=details-needs-you]")!;
    expect(row.textContent).toBe("Gmail isn't connected · 1 moreFix");
    act(() => row.click());
    expect(reveal).toHaveBeenCalledWith(navigate, "inbox", "connectors.apps");
  });
});
