// @vitest-environment jsdom
/**
 * The Bot panel (grok-visual-gap §7): Activity and Library tabs, Suggested's Hide, and the
 * Permissions row, which changes the Bot's level in place and says when it saved (or why not).
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate, useRouter: () => ({ preloadRoute: () => Promise.resolve() }) }));
vi.mock("@open-bots/bot-ui/avatar/BotAvatar", () => ({ BotAvatar: () => null }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({ status: "ready", routines: [] }) }));
vi.mock("../../connection/client", () => ({ t3: { routines: { listAtom: () => null } } }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", pathname: "/bots/inbox" }) }));

const setBot = vi.fn();
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false, launcherControlClient: () => ({ permissions: { setBot } }) }));
vi.mock("../../connection/launcherComputer", () => ({ useComputerAvailable: () => false }));
vi.mock("../../lib/bots", () => ({ useBotRecord: () => ({ record: null }) }));
vi.mock("../../lib/connectors", () => ({ revealAppsSection: vi.fn(), revealDetailsSection: vi.fn(), useBotAccess: () => ({ apps: [] }), useBotAudit: () => ({}) }));
vi.mock("../channels/store", () => ({ useChannels: () => ({ status: "loading" }), boundSurfacesOf: () => [] }));
vi.mock("../channels/surfaceIcon", () => ({ SURFACE_ICONS: { slack: () => null, telegram: () => null } }));
vi.mock("../connectors/AppsDetails", () => ({ formatAuditTime: () => "" }));
vi.mock("../connectors/parts", () => ({ AppMark: () => null }));
vi.mock("../chat/ChatHeader", () => ({ TitleMenu: () => null }));
vi.mock("../roster/useRoster", () => ({ useRosterSnapshot: () => ({ view: { order: [] } }) }));
vi.mock("../files/FilesSection", () => ({ FilesSection: () => createElement("p", { "data-testid": "library-files" }, "Files") }));
vi.mock("./ChatsSection", () => ({ ChatsSection: () => null }));
vi.mock("./MemorySection", () => ({ MemorySection: () => null }));
vi.mock("./RoutinesSection", () => ({ RoutinesSection: () => null }));
vi.mock("./ScreenPreview", () => ({ ScreenSection: () => null }));
vi.mock("./panelParts", () => ({ NeedsYouSection: () => null }));
vi.mock("./intents", async (importOriginal) => ({ ...(await importOriginal<typeof import("./intents")>()), requestRoutineDialog: vi.fn(), useRoutineIntent: () => null }));
vi.mock("./useSelectedBot", () => ({
  DetailsLoading: () => null,
  useSelectedBot: () => ({
    status: "ready",
    bot: { slug: "inbox", name: "Inbox", environmentId: "env", projectId: "p", workspaceRoot: "/w", homeThread: { id: "t-home" }, role: null, description: null, shape: null, color: null, model: null },
  }),
}));

// The tab's permissions store (lib/permissions): what the launcher said, and the save that writes it back.
type View = { readonly defaultLevel: "ask" | "important" | "everything"; readonly bots: Readonly<Record<string, "ask" | "important" | "everything">> };
let view: View | null = { defaultLevel: "important", bots: {} };
let storeError: string | null = null;
vi.mock("../../lib/permissions", () => ({
  usePermissions: () => ({
    view,
    error: storeError,
    save: async (change: Promise<{ readonly ok: boolean; readonly value?: View; readonly error?: string }>) => {
      const result = await change;
      if (result.ok) view = result.value!;
      else storeError = result.error!;
    },
  }),
}));

const { BotPanelSection } = await import("./BotPanel");
const { requestPanelTab } = await import("./intents");
const { revealDetailsSection } = await import("../../lib/connectors");

let root: Root | null = null;
let host: HTMLDivElement;
const q = (selector: string) => document.querySelector<HTMLElement>(selector);
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
};
async function mount() {
  root = createRoot(host);
  act(() => root!.render(createElement(BotPanelSection, { selection: { kind: "bot", slug: "inbox" }, variant: "panel" })));
  await settle();
}
const visibleTab = () => [...document.querySelectorAll<HTMLElement>("[data-testid=bot-panel-pane]")].filter((pane) => !pane.hidden).map((pane) => pane.dataset.tab);

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  window.localStorage.clear();
  view = { defaultLevel: "important", bots: {} };
  storeError = null;
  setBot.mockReset();
  navigate.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe("the Bot panel", () => {
  it("opens on Activity and switches to Library and back, Activity kept as it was", async () => {
    await mount();
    expect(visibleTab()).toEqual(["activity"]);
    expect(q("[data-testid=bot-panel-tab-activity]")?.getAttribute("aria-pressed")).toBe("true");
    act(() => q("[data-testid=bot-panel-tab-library]")!.click());
    await settle();
    expect(visibleTab()).toEqual(["library"]);
    expect(q("[data-testid=library-files]")).not.toBeNull();
    act(() => q("[data-testid=bot-panel-tab-activity]")!.click());
    await settle();
    expect(visibleTab()).toEqual(["activity"]);
    expect(q("[data-testid=details-suggested]")).not.toBeNull();
  });

  it("suggests the missing steps, and Hide puts them away for this Bot", async () => {
    await mount();
    expect([...document.querySelectorAll("[data-testid=suggested-row]")].map((row) => row.textContent)).toEqual(["Connect apps", "Create a routine"]);
    act(() => q("[data-testid=suggested-hide]")!.click());
    await settle();
    expect(q("[data-testid=details-suggested]")).toBeNull();
    act(() => root?.unmount());
    await mount();
    expect(q("[data-testid=details-suggested]")).toBeNull();
  });

  it("changes the Bot's level from its Permissions row and says it saved", async () => {
    setBot.mockResolvedValue({ ok: true, value: { defaultLevel: "important", bots: { inbox: "ask" } } });
    await mount();
    const row = () => q("[data-testid=permissions-row]")!;
    expect(row().dataset.level).toBe("important");
    expect(row().textContent).toContain("Asks for important things");
    act(() => row().click());
    await settle();
    act(() => q("[data-testid=permissions-level-ask]")!.click());
    await settle();
    expect(setBot).toHaveBeenCalledWith("inbox", "ask");
    expect(row().dataset.level).toBe("ask");
    expect(row().dataset.saved).toBe("true");
    expect(row().textContent).toContain("Saved");
  });

  it("says when the level couldn't be saved, and keeps the level it had", async () => {
    setBot.mockResolvedValue({ ok: false, error: "the launcher refused" });
    await mount();
    act(() => q("[data-testid=permissions-row]")!.click());
    await settle();
    act(() => q("[data-testid=permissions-level-everything]")!.click());
    await settle();
    const row = q("[data-testid=permissions-row]")!;
    expect(row.dataset.level).toBe("important");
    expect(row.dataset.saved).toBeUndefined();
    expect(row.textContent).toContain("Couldn't save that (the launcher refused)");
  });

  it("ends with a row to the Bot's settings, under either tab", async () => {
    await mount();
    act(() => q("[data-testid=bot-panel-settings-row]")!.click());
    expect(navigate).toHaveBeenCalledWith({ to: "/bots/$slug/edit", params: { slug: "inbox" } });
    act(() => q("[data-testid=bot-panel-tab-library]")!.click());
    await settle();
    expect(q("[data-testid=bot-panel-settings-row]")?.textContent).toBe("Inbox settings");
  });

  it("opens the Bot's Profile from its face", async () => {
    await mount();
    act(() => q("[data-testid=bot-panel-face]")!.click());
    expect(revealDetailsSection).toHaveBeenCalledWith(navigate, "inbox", "profile");
  });

  it("opens on its Library when All chats asks, and switches to it when already open", async () => {
    act(() => requestPanelTab({ slug: "inbox", tab: "library" }));
    await mount();
    expect(visibleTab()).toEqual(["library"]);
    act(() => q("[data-testid=bot-panel-tab-activity]")!.click());
    await settle();
    expect(visibleTab()).toEqual(["activity"]);
    act(() => requestPanelTab({ slug: "inbox", tab: "library" }));
    await settle();
    expect(visibleTab()).toEqual(["library"]);
  });
});
