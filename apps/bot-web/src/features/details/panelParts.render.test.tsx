// @vitest-environment jsdom
/**
 * The panel's Waiting for you row (shell design §4) opens the sub-page where what needs you is
 * (./panelNav): apps first.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { DetailsAttentionState } from "./fold";

const reveal = vi.fn();
vi.mock("./panelNav", () => ({ setPanelPlace: reveal }));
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

  it("says the first thing, counts the rest, and opens where it is", () => {
    render(createElement(DetailsAttentionState, { value: { "details.rules": "A rule is paused", "connectors.apps": "Gmail isn't connected" } }, createElement(NeedsYouSection, { selection })));
    const row = q("[data-testid=details-needs-you]")!;
    expect(row.textContent).toBe("Waiting for youGmail isn't connected · 1 more");
    act(() => row.click());
    expect(reveal).toHaveBeenCalledWith({ slug: "inbox", tab: "details", page: "apps", dialog: null });
    render(createElement(DetailsAttentionState, { value: { "details.rules": "A rule is paused" } }, createElement(NeedsYouSection, { selection })));
    act(() => q("[data-testid=details-needs-you]")!.click());
    expect(reveal).toHaveBeenLastCalledWith({ slug: "inbox", tab: "advanced", page: "rules", dialog: null });
  });
});
