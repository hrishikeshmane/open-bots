// @vitest-environment jsdom
/**
 * Bot settings › Profile on a phone's token (IdentitySection): its "Asks first" line opens the Bot's
 * Rules while it has some, else its Apps, as a page of the same modal (`revealDetailsSection`, replace).
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const navigate = vi.fn();
const reveal = vi.fn();
let rules: ReadonlyArray<{ suspended: null }> = [];
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "phone" }) }));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => null }));
vi.mock("../../lib/connectors", () => ({ revealDetailsSection: reveal, useBotAccess: () => ({ state: "apps", line: "Can access: Gmail", apps: ["Gmail"] }) }));
vi.mock("../../lib/savedRules", () => ({ useBotRules: () => ({ status: "ok", view: { status: "ok", rules } }) }));
vi.mock("../../lib/permissions", () => ({ useBotPermissionLevel: () => null }));
vi.mock("./useSelectedBot", () => ({
  DetailsLoading: () => null,
  useSelectedBot: () => ({ status: "ready", bot: { slug: "inbox", name: "Inbox Triage", color: null, shape: null, role: "Triage", model: null, description: null, environmentId: "env" } }),
}));
vi.mock("./useDetailsBot", () => ({ modelLabel: () => null }));

const { IdentitySection } = await import("./IdentitySection");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
const render = () =>
  act(() => {
    root ??= createRoot(host);
    root.render(createElement(IdentitySection, { selection: { kind: "bot", slug: "inbox" } }));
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

const what = () => host.querySelector<HTMLElement>("[data-testid=details-what]")!;

describe("the profile's safety line", () => {
  it("opens Bot settings › Apps while no rule answers for the Bot", () => {
    rules = [];
    render();
    act(() => what().click());
    expect(reveal).toHaveBeenCalledWith(navigate, "inbox", "apps", { replace: true });
  });

  it("opens Bot settings › Rules once a rule answers without asking", () => {
    rules = [{ suspended: null }];
    render();
    expect(what().textContent).toContain("1 rule");
    act(() => what().click());
    expect(reveal).toHaveBeenCalledWith(navigate, "inbox", "rules", { replace: true });
  });
});
