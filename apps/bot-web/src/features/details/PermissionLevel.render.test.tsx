// @vitest-environment jsdom
/**
 * The panel's Permissions page: the three levels as radio rows, each with what runs and what asks;
 * a change is saved to the launcher. A phone sees the level, unchangeable. And a section titled like its page ("Apps" on Apps)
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

const { LevelRadios, useLevelChoice } = await import("./PermissionLevel");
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

function Levels() {
  const choice = useLevelChoice("ana");
  return choice.level === null ? null : createElement(LevelRadios, { choice: { ...choice, level: choice.level } });
}
const page = () => createElement(Levels);
const radio = (level: string) => host.querySelector<HTMLElement>(`[data-testid=permissions-level-${level}]`);

describe("the panel's Permissions page", () => {
  it("has the three levels as radio rows, each with what runs and what asks", () => {
    render(page());
    const items = [...host.querySelectorAll<HTMLElement>("[data-testid=permissions-levels] [role=radio]")];
    expect(items.map((item) => item.textContent)).toEqual([
      "Asks every timeReads run. Everything else asks first.",
      expect.stringMatching(/^Asks for important thingsReads, searches/),
      expect.stringMatching(/^Acts without askingRuns without asking/),
    ]);
    expect(radio("important")?.getAttribute("aria-checked")).toBe("true");
  });

  it("saves a new level to the launcher and checks it", async () => {
    render(page());
    act(() => radio("ask")!.click());
    await flush();
    expect(setBot).toHaveBeenCalledWith("ana", "ask");
    render(page());
    expect(radio("ask")?.getAttribute("aria-checked")).toBe("true");
  });

  it("moves and chooses with the arrow keys", async () => {
    render(page());
    act(() => radio("important")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    await flush();
    expect(setBot).toHaveBeenCalledWith("ana", "everything");
  });

  it("on a phone shows the level, unchangeable", () => {
    phone = true;
    render(page());
    expect(radio("important")?.getAttribute("aria-checked")).toBe("true");
    expect(radio("ask")?.getAttribute("aria-disabled")).toBe("true");
    act(() => radio("ask")!.click());
    expect(setBot).not.toHaveBeenCalled();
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
