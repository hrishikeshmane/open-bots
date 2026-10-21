// @vitest-environment jsdom
/**
 * New Bot's tiles when the Bots aren't signed in (v0.5 QA bug 9): they look unavailable (faded, no
 * hover) and one line says what to do, with Sign in to the setup's step; signed in, they look and
 * work as before.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = { defaultModel: null as { instanceId: string; model: string } | null, path: "/bots/new" };

vi.mock("./providers", () => ({
  useBotProviderChoices: () => ({
    choices: [{ instanceId: "claude-bots", label: "Bots (Claude)", driver: "claudeAgent", ready: false, note: "Not logged in yet.", models: [] }],
    comingLater: [],
    defaultModel: state.defaultModel,
    defaultNote: null,
    botsReady: state.defaultModel !== null,
    driverOf: () => "claudeAgent",
    unavailableNote: () => null,
    proven: null,
    loaded: true,
  }),
}));
vi.mock("../../lib/bots", () => ({
  useBotDirectory: () => ({ status: "ready", environmentId: "env", root: "/bots", records: [], taken: [] }),
  createBot: async () => ({ ok: false, error: "no" }),
  deleteBot: async () => ({ ok: true }),
  knownBotRoots: () => [],
  lastBotRecord: () => null,
  refreshBotDirectory: async () => undefined,
}));
vi.mock("../../lib/prefs", () => ({ usePrefs: () => ({ newBotIntro: true }) }));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => null, useIsPhoneCredential: () => false }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: (props: { readonly children?: unknown; readonly to?: string; readonly "data-testid"?: string }) => createElement("a", { href: props.to, "data-testid": props["data-testid"] }, props.children as never),
    useNavigate: () => () => undefined,
    useRouterState: (options: { readonly select: (state: { location: { pathname: string } }) => unknown }) => options.select({ location: { pathname: state.path } }),
  };
});

const { TemplateTiles } = await import("./TemplateTiles");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
async function render(props: Parameters<typeof TemplateTiles>[0] = {}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(TemplateTiles, props)));
  return host;
}

describe("New Bot's tiles", () => {
  it("look unavailable and say what to do in one line while the Bots aren't signed in", async () => {
    state.defaultModel = null;
    state.path = "/bots/new";
    const view = await render();
    expect(view.querySelector("[data-testid=template-tiles]")?.getAttribute("data-unavailable")).toBe("true");
    const tile = view.querySelector<HTMLButtonElement>("[data-testid^=template-create-]")!;
    expect(tile.disabled).toBe(true);
    expect(tile.className).toContain("opacity-50");
    const line = view.querySelector("[data-testid=no-provider]");
    expect(line?.textContent).toBe("Your Bots aren't signed in yet, so a tap can't make one. Sign in");
    // Quiet, not amber (v0.5 review nit).
    expect(line?.className).toContain("text-muted-foreground");
    expect(view.querySelector("[data-testid=no-provider-sign-in]")?.getAttribute("href")).toBe("/welcome");
  });

  it("in the setup itself, says it without a link to where it already is", async () => {
    state.defaultModel = null;
    state.path = "/welcome";
    const view = await render();
    expect(view.querySelector("[data-testid=no-provider]")?.textContent).toBe("Your Bots aren't signed in yet, so a tap can't make one.");
    expect(view.querySelector("[data-testid=no-provider-sign-in]")).toBeNull();
  });

  it("signed in, look and work as before", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
    state.path = "/bots/new";
    const view = await render();
    expect(view.querySelector("[data-testid=template-tiles]")?.hasAttribute("data-unavailable")).toBe(false);
    const tile = view.querySelector<HTMLButtonElement>("[data-testid^=template-create-]")!;
    expect(tile.disabled).toBe(false);
    expect(tile.className).not.toContain("opacity-50");
    expect(view.querySelector("[data-testid=no-provider]")).toBeNull();
    // One row per template, each saying what it does; the approval promise said once, not per row.
    const rows = view.querySelectorAll("[data-testid^=template-create-]");
    expect(rows.length).toBe(12);
    expect(view.querySelectorAll("[data-testid=template-does]").length).toBe(rows.length);
    expect([...view.querySelectorAll("[data-testid=template-waits]")].map((node) => node.textContent)).toEqual(["Nothing sends until you approve it."]);
    // Customize waits in each row's "⋯" (the whole row is Create).
    expect(view.querySelectorAll("[data-testid^=template-more-]").length).toBe(rows.length);
  });

  it("show the first four when compact (Home, setup) and exactly the rows asked for (the catalog's search)", async () => {
    state.defaultModel = { instanceId: "claude-bots", model: "claude-haiku-4-5" };
    state.path = "/";
    const ids = (view: HTMLElement) => [...view.querySelectorAll("[data-testid^=template-create-]")].map((node) => node.getAttribute("data-testid"));
    expect(ids(await render({ compact: true }))).toEqual(["chief-of-staff", "inbox-triage", "expense-manager", "research-analyst"].map((id) => `template-create-${id}`));
    await act(async () => root?.unmount());
    host?.remove();
    const { searchTemplates } = await import("@open-bots/bot-kit/bots");
    const view = await render({ templates: searchTemplates("trip") });
    expect(ids(view)).toEqual(["template-create-travel-planner"]);
    await act(async () => root?.unmount());
    host?.remove();
    const empty = await render({ templates: [] });
    expect(empty.querySelectorAll("[data-slot=settings-row]").length).toBe(0);
  });
});
