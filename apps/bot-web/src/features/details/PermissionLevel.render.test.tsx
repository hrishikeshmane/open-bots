// @vitest-environment jsdom
/**
 * Bot settings › Permissions changes the level right there, with the Bot panel's own control: the
 * three levels, each with what runs and what asks; a change is saved to the launcher and says so.
 * A phone sees the level and where it changes. And a section titled like its page ("Apps" on Apps)
 * doesn't say it again, keeping its header action.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let phone = false;
let view: { defaultLevel: string; bots: Record<string, string> } | null = { defaultLevel: "important", bots: {} };
const setBot = vi.fn(async (slug: string, next: string) => ({ ok: true as const, value: { defaultLevel: "important", bots: { [slug]: next } } }));
const save = vi.fn(async (change: Promise<{ ok: boolean; value?: unknown }>) => {
  const result = await change;
  if (result.ok) view = result.value as typeof view;
});
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ pathname: "/bots/ana", mode: "desktop" }) }));
vi.mock("../../lib/bots", () => ({ useBotRecord: () => ({ directory: { environmentId: "env" }, record: { homeThread: { id: "t-home" } } }) }));
vi.mock("../../lib/connectors", () => ({ useBotAccess: () => ({ state: "none", compact: "No apps", line: "No apps" }) }));
vi.mock("../../lib/savedRules", () => ({ useBotRules: () => ({ status: "ok", view: { status: "ok", rules: [] } }) }));
vi.mock("../../lib/atomRegistry", () => ({ appAtomRegistry: {} }));
vi.mock("../../connection/client", () => ({ t3: { thread: { editGrants: { subscribe: () => () => {}, peek: () => null } } } }));
vi.mock("../../lib/permissions", () => ({
  usePermissions: () => ({ view, error: null, save }),
  useBotPermissionLevel: (slug: string) => (view === null ? null : (view.bots[slug] ?? view.defaultLevel)),
}));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => ({ permissions: { setBot } }), useIsPhoneCredential: () => phone }));
vi.mock("./RulesSection", () => ({ RulesSection: () => null }));

const { BotRulesPage } = await import("./settingsPages");
const { PageTitleContext, PaneSection } = await import("./ui");

let root: Root | null = null;
let host: HTMLDivElement;
const render = (element: ReturnType<typeof createElement>) =>
  act(() => {
    root ??= createRoot(host);
    root.render(element);
  });
const flush = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  phone = false;
  view = { defaultLevel: "important", bots: {} };
  setBot.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const page = () => createElement(BotRulesPage, { selection: { kind: "bot", slug: "ana" } } as never);
const trigger = () => host.querySelector<HTMLElement>("[data-testid=bot-settings-level]");

describe("Bot settings › Permissions", () => {
  it("has the level's control, and its menu says what each level runs and asks", async () => {
    render(page());
    expect(host.querySelector("[data-testid=bot-settings-asks-first]")?.textContent).toContain("Asks for important things");
    expect(trigger()?.textContent).toContain("Change");
    act(() => trigger()!.click());
    await flush();
    const items = [...document.querySelectorAll<HTMLElement>("[data-testid=permissions-menu] [data-slot=menu-radio-item]")];
    expect(items.map((item) => item.textContent)).toEqual([
      "Asks every timeReads run. Everything else asks first.",
      expect.stringMatching(/^Asks for important thingsReads, searches/),
      expect.stringMatching(/^Acts without askingRuns without asking/),
    ]);
  });

  it("saves a new level to the launcher and says so in place", async () => {
    render(page());
    act(() => trigger()!.click());
    await flush();
    act(() => document.querySelector<HTMLElement>("[data-testid=permissions-level-ask]")!.click());
    await flush();
    expect(setBot).toHaveBeenCalledWith("ana", "ask");
    render(page());
    expect(host.querySelector("[data-testid=bot-settings-asks-first]")?.textContent).toContain("Asks every time");
    expect(trigger()?.hasAttribute("data-saved")).toBe(true);
  });

  it("on a phone shows the level and where it changes, with nothing greyed out", () => {
    phone = true;
    render(page());
    expect(trigger()).toBeNull();
    expect(host.querySelector("[data-testid=bot-settings-level-phone]")?.textContent).toBe("Change this on your computer.");
  });
});

describe("a section on a page of the same name", () => {
  const visibleHeadings = () => [...host.querySelectorAll("h2")].filter((heading) => !heading.classList.contains("sr-only") && !heading.querySelector(".sr-only")).map((heading) => heading.textContent);

  it("doesn't repeat the page's title; beside a header action it names the Bot's own list", () => {
    render(createElement(PageTitleContext, { value: "Apps" }, createElement(PaneSection, { title: "Apps", children: "card" })));
    expect(visibleHeadings()).toEqual([]);
    expect(host.querySelector("h2")?.textContent).toBe("Apps");
    render(createElement(PageTitleContext, { value: "Routines" }, createElement(PaneSection, { title: "Routines", headerAction: createElement("button", { "aria-label": "New routine", "data-testid": "new" }, "+"), children: "card" })));
    expect(visibleHeadings()).toEqual(["Its routines"]);
    expect(host.querySelector("[data-testid=new]")).not.toBeNull();
    render(createElement(PageTitleContext, { value: "Apps" }, createElement(PaneSection, { title: "Recent activity", children: "card" })));
    expect(visibleHeadings()).toEqual(["Recent activity"]);
  });
});
