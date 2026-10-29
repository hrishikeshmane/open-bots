// @vitest-environment jsdom
/**
 * The panel's Needs you row and safety foot (shell design §5) open "{Name} settings" at the page
 * they name, through `revealDetailsSection`: the row at what needs you (apps first), the foot at Rules.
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
vi.mock("./settingsPages", () => ({
  useBotSafetyLine: () => ({ line: { mode: "Asks first", label: "Asks first · 2 rules · Gmail", description: "Asks before it acts, except what 2 saved rules allow. Gmail.", tone: "default", asksFirst: true } }),
}));

const { NeedsYouSection, SafetyFootSection } = await import("./panelParts");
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

describe("the panel's safety foot", () => {
  it("says the safety line and opens Bot settings › Rules", () => {
    render(createElement(SafetyFootSection, { selection }));
    const foot = q("[data-testid=details-safety]")!;
    expect(foot.textContent).toBe("Asks first · 2 rules · Gmail");
    expect(foot.hasAttribute("data-asks-first")).toBe(true);
    // Each part said once (as the old header shield's name: safetyLineLabel).
    expect(foot.getAttribute("aria-label")).toBe("Asks first. Asks before it acts, except what 2 saved rules allow. Gmail. Open this Bot's rules.");
    act(() => foot.click());
    expect(reveal).toHaveBeenCalledWith(navigate, "inbox", "rules");
  });
});
