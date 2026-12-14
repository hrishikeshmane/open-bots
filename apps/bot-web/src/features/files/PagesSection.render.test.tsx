// @vitest-environment jsdom
/**
 * The Library's Pages: the latest per title, filtered by the search, and a click opens the
 * launcher's view link in a new tab (never T3's file URL); a failed link closes the tab and says why.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = { viewUrl: { ok: true, value: "http://127.0.0.1:4779/v1/page-view/obp_x" } as unknown, asked: [] as Array<[string, string]>, toasts: [] as string[] };

vi.mock("../../connection/control", () => ({
  launcherControlClient: () => ({
    pages: {
      list: async () => ({ ok: true, value: { pages: [] } }),
      viewUrl: async (slug: string, id: string) => {
        state.asked.push([slug, id]);
        return state.viewUrl;
      },
    },
  }),
}));
vi.mock("../../lib/toast", () => ({ toast: (options: { title: string }) => state.toasts.push(options.title) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { PagesSection, pagesListError } = await import("./PagesSection");

const PAGES = [
  { id: "t1-00000000-0000-4000-8000-000000000002-html", title: "Sales", threadId: "t1", updatedAt: "2026-11-08T09:30:00Z", versions: 3 },
  { id: "t2-00000000-0000-4000-8000-000000000004-html", title: "Weather", threadId: "t2", updatedAt: null, versions: 1 },
];

let root: Root | null = null;
let host: HTMLElement;
const flush = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
function show(query = "", list: unknown = { status: "ready", pages: PAGES }) {
  act(() => {
    root ??= createRoot(host);
    root.render(createElement(PagesSection, { slug: "chief", botName: "Chief", list: list as never, query }));
  });
}

describe("PagesSection", () => {
  let tab: { opener: unknown; closed: boolean; location: { replace: ReturnType<typeof vi.fn> }; close: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    state.asked = [];
    state.toasts = [];
    tab = { opener: "app", closed: false, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as never);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
    vi.restoreAllMocks();
  });

  it("lists each Page with when it was updated and how many versions it has", () => {
    show();
    const rows = [...host.querySelectorAll("[data-testid=page-row]")];
    expect(rows.map((row) => row.getAttribute("data-page-id"))).toEqual(PAGES.map((page) => page.id));
    expect(rows[0]?.textContent).toContain("Sales");
    expect(rows[0]?.textContent).toContain("3 versions");
    expect(rows[0]?.textContent).toContain("Updated");
    expect(rows[1]?.textContent).not.toContain("versions");
  });

  it("filters by title, and hides itself when nothing matches", () => {
    show("weath");
    expect([...host.querySelectorAll("[data-testid=page-row]")].map((row) => row.textContent)).toEqual(["Weather"]);
    show("zzz");
    expect(host.querySelector("[data-testid=files-pages]")).toBeNull();
  });

  it("says when there is nothing yet", () => {
    show("", { status: "ready", pages: [] });
    expect(host.querySelector("[data-testid=pages-empty]")?.textContent).toContain("Chief");
  });

  it("opens the launcher's view link in a tab with no opener", async () => {
    show();
    act(() => (host.querySelector("[data-testid=page-row-open]") as HTMLButtonElement).click());
    await flush();
    expect(window.open).toHaveBeenCalledWith("", "_blank");
    expect(tab.opener).toBeNull();
    expect(state.asked).toEqual([["chief", PAGES[0]!.id]]);
    expect(tab.location.replace).toHaveBeenCalledWith("http://127.0.0.1:4779/v1/page-view/obp_x");
  });

  it("closes the tab and says why when the link can't be made", async () => {
    state.viewUrl = { ok: false, status: 404, error: "this Bot has no such page" };
    show();
    act(() => (host.querySelector("[data-testid=page-row-open]") as HTMLButtonElement).click());
    await flush();
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(state.toasts).toEqual(["Sales: this Page isn't there anymore."]);
  });

  it("says why the Pages can't be listed without naming the launcher (qa-4 words)", () => {
    expect(pagesListError(null)).toBe("Connect this browser again to see Pages.");
    expect(pagesListError({ status: 404, error: "not found" })).toBe("OpenBots on your computer can't show Pages yet: update it, then reload this page.");
    expect(pagesListError({ status: 0, error: "Can't reach your computer right now." })).toBe("Can't reach your computer right now.");
    for (const said of [pagesListError(null), pagesListError({ status: 404, error: "not found" })]) expect(said).not.toMatch(/launcher|server/i);
  });
});
