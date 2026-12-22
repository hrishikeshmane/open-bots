// @vitest-environment jsdom
/**
 * The Bot panel (shell design §4): Details, Computer and Advanced; a row opens its editor as a
 * sub-page and Esc comes back; an old "{Name} settings" link lands on the same editor; Actions open
 * their dialogs; the face opens the avatar picker and a tap applies.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { until } from "../../lib/until.testing";

(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate, useRouterState: () => false }));
vi.mock("@open-bots/bot-ui/avatar/BotAvatar", () => ({ BotAvatar: () => null }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", pathname: "/bots/inbox", selection: { kind: "bot", slug: "inbox" }, setDetailsOpen: vi.fn() }) }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("../../connection/launcherComputer", () => ({ useComputerAvailable: () => false, useLauncherComputer: () => ({ status: "loading" }) }));
const record = { slug: "inbox", spec: { name: "Inbox", avatar: { shape: "sprout", color: "#7c6cf2" } }, state: { voice: null, placement: { section: "Work", pinned: false, hidden: false } } };
vi.mock("../../lib/bots", () => ({ useBotRecord: () => ({ record, directory: { environmentId: "env" } }) }));
let chatCount = 1;
vi.mock("../../lib/bots/chats", () => ({ useBotChats: () => ({ chats: Array.from({ length: chatCount }, (_, index) => ({ id: `c${index}` })), archived: [] }) }));
vi.mock("../../lib/files", () => ({ useBotFiles: () => ({ list: { status: "ready", files: [{}, {}] } }) }));
vi.mock("../../lib/connectors", () => ({ useBotAccess: () => ({ state: "none", apps: [], line: "No apps" }) }));
vi.mock("../../lib/permissions", () => ({ usePermissions: () => ({ view: { defaultLevel: "important", bots: {} } }) }));
vi.mock("../../lib/savedRules", () => ({ useBotRules: () => ({ view: { status: "ok", rules: [] } }) }));
vi.mock("../channels/store", () => ({ useChannels: () => ({ status: "loading" }), boundSurfacesOf: () => [] }));
vi.mock("../connectors/parts", () => ({ AppMark: () => null }));
vi.mock("../roster/useRoster", () => ({ useRosterSnapshot: () => ({ view: { order: [] } }) }));
const saveAvatar = vi.fn();
vi.mock("../bots/Avatar", () => ({
  AvatarPicker: (props: { onChange: (avatar: { shape: string; color: string }) => void }) =>
    createElement("button", { "data-testid": "avatar-shape-moon", onClick: () => props.onChange({ shape: "moon", color: "#7c6cf2" }) }, "Moon"),
}));
vi.mock("../bots/EditBotPage", () => ({
  useAvatarSave: () => saveAvatar,
  useToggleHidden: () => ({ hidden: false, toggle: vi.fn() }),
  DuplicateDialog: (props: { open: boolean }) => (props.open ? createElement("div", { "data-testid": "duplicate-dialog" }) : null),
  DeleteDialog: (props: { open: boolean; onOpenChange: (open: boolean) => void }) =>
    props.open ? createElement("button", { "data-testid": "delete-dialog", onClick: () => props.onOpenChange(false) }, "Cancel") : null,
}));
vi.mock("./mounts", () => ({
  BotModelPicker: () => createElement("button", { "data-testid": "panel-model" }, "Claude"),
  SHOW_FALLBACK_ROW: false,
  ComputerTab: () => createElement("p", { "data-testid": "computer-tab" }, "Computer"),
}));
vi.mock("./panelPages", () => {
  const page = (id: string) => (props: { back: () => void }) => createElement("button", { "data-testid": `page-${id}`, onClick: props.back }, id);
  const ids = ["profile", "instructions", "memory", "skills", "helpers", "pages", "permissions", "rules", "folder", "computer", "notifications", "voice", "sidebar", "apps", "chats", "files", "routines"];
  return { PANEL_PAGE_COMPONENTS: Object.fromEntries(ids.map((id) => [id, page(id)])), PANEL_PAGE_TITLES: Object.fromEntries(ids.map((id) => [id, id])) };
});
vi.mock("./RoutinesSection", () => ({ RoutinesSection: () => createElement("section", { "data-testid": "details-routines" }) }));
vi.mock("./panelParts", () => ({ NeedsYouSection: () => null }));
vi.mock("./TemplateUpdate", () => ({ TemplateUpdateLine: () => null }));
vi.mock("./intents", () => ({ useRoutineIntent: () => null }));
let contentsWait = false;
vi.mock("./lazyPanel", () => ({ usePanelContentsWait: () => contentsWait }));
vi.mock("./useSelectedBot", () => ({
  DetailsLoading: () => null,
  useSelectedBot: () => ({
    status: "ready",
    bot: { slug: "inbox", name: "Inbox", environmentId: "env", projectId: "p", workspaceRoot: "/w", homeThread: { id: "t-home" }, role: "Sorts mail", description: null, shape: null, color: null, model: null },
  }),
}));

const { BotPanelSection } = await import("./BotPanel");
const { placeOfSection, requestPanelPlace, peekPanelPlace, resetPanelPlace, clearPanelOpening } = await import("./panelNav");

let root: Root | null = null;
let host: HTMLDivElement;
const q = (selector: string) => document.querySelector<HTMLElement>(selector);
const settle = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};
async function mount() {
  root = createRoot(host);
  act(() => root!.render(createElement(BotPanelSection, { selection: { kind: "bot", slug: "inbox" }, variant: "panel" })));
  await settle();
}
const visibleTab = () => [...document.querySelectorAll<HTMLElement>("[data-testid=bot-panel-pane]")].filter((pane) => !pane.hidden).map((pane) => pane.dataset.tab);
const escape = () => act(() => q("[data-testid=bot-panel-subpage]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  chatCount = 1;
  contentsWait = false;
  navigate.mockReset();
  saveAvatar.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  clearPanelOpening();
  resetPanelPlace("inbox");
});

describe("the Bot panel", () => {
  it("opens on Details with its name and role, and switches to Computer and Advanced", async () => {
    await mount();
    expect(q("[data-testid=bot-panel-name]")?.textContent).toBe("Inbox");
    expect(q("[data-testid=bot-panel-role]")?.textContent).toBe("Sorts mail");
    expect(visibleTab()).toEqual(["details"]);
    expect([...document.querySelectorAll("[data-testid^=bot-panel-tab-]:not([data-testid$=indicator])")].map((tab) => tab.textContent)).toEqual(["Details", "Computer", "Advanced"]);
    act(() => q("[data-testid=bot-panel-tab-computer]")!.click());
    await settle();
    expect(visibleTab()).toEqual(["computer"]);
    expect(q("[data-testid=computer-tab]")).not.toBeNull();
    act(() => q("[data-testid=bot-panel-tab-advanced]")!.click());
    await settle();
    expect(visibleTab()).toEqual(["advanced"]);
  });

  it("opened with a loading chat, draws its face, name and tabs at once and its tabs' contents only once the chat is in", async () => {
    contentsWait = true;
    await mount();
    expect(q("[data-testid=bot-panel-name]")?.textContent).toBe("Inbox");
    expect(q("[data-testid=bot-panel-tab-details]")).not.toBeNull();
    expect(visibleTab(), "no tab's contents yet").toEqual([]);
    expect(q("[data-testid=details-routines]")).toBeNull();
    contentsWait = false;
    act(() => root!.render(createElement(BotPanelSection, { selection: { kind: "bot", slug: "inbox" }, variant: "panel" })));
    await settle();
    expect(visibleTab()).toEqual(["details"]);
    expect(q("[data-testid=details-routines]")).not.toBeNull();
  });

  it("shows Works with (the model picker, Apps) and Library: Chats (New chat with one, the count from two) and Files", async () => {
    await mount();
    expect(q("[data-testid=works-with-model] [data-testid=panel-model]")).not.toBeNull();
    expect(q("[data-testid=works-with-apps]")?.textContent).toContain("None yet");
    expect(q("[data-testid=library-files]")?.textContent).toContain("4");
    expect(q("[data-testid=library-chats]")?.textContent).toContain("New chat");
    act(() => root?.unmount());
    chatCount = 3;
    await mount();
    expect(q("[data-testid=library-chats]")?.textContent).toContain("3");
  });

  it("opens a row's editor one level deeper, and Esc comes back to the tab it was on", async () => {
    await mount();
    act(() => q("[data-testid=bot-panel-tab-advanced]")!.click());
    await settle();
    expect(q("[data-testid=advanced-permissions]")?.textContent).toContain("Asks for important things");
    act(() => q("[data-testid=advanced-permissions]")!.click());
    await settle();
    expect(q("[data-testid=bot-panel-root]")!.hidden).toBe(true);
    expect(q("[data-testid=page-permissions]")).not.toBeNull();
    escape();
    await settle();
    expect(q("[data-testid=bot-panel-subpage]")).toBeNull();
    expect(visibleTab()).toEqual(["advanced"]);
  });

  it("lands an old settings link on the same editor (?section=rules: Permissions; apps: Apps under Details)", async () => {
    act(() => requestPanelPlace(placeOfSection("inbox", "rules")));
    await mount();
    expect(q("[data-testid=page-permissions]")).not.toBeNull();
    act(() => q("[data-testid=page-permissions]")!.click());
    await settle();
    expect(visibleTab()).toEqual(["advanced"]);
    act(() => requestPanelPlace(placeOfSection("inbox", "apps")));
    await settle();
    expect(q("[data-testid=page-apps]")).not.toBeNull();
    act(() => q("[data-testid=page-apps]")!.click());
    await settle();
    expect(visibleTab()).toEqual(["details"]);
  });

  it("opens Delete from Actions and closes it again; /bots/$slug/duplicate opens Duplicate", async () => {
    await mount();
    act(() => q("[data-testid=bot-panel-tab-advanced]")!.click());
    await settle();
    expect(q("[data-testid=open-delete]")?.textContent).toBe("Delete Inbox…");
    act(() => q("[data-testid=open-delete]")!.click());
    await settle();
    expect(q("[data-testid=delete-dialog]")).not.toBeNull();
    act(() => q("[data-testid=delete-dialog]")!.click());
    await settle();
    expect(q("[data-testid=delete-dialog]")).toBeNull();
    act(() => requestPanelPlace({ slug: "inbox", tab: "advanced", page: null, dialog: "duplicate" }));
    await settle();
    expect(q("[data-testid=duplicate-dialog]")).not.toBeNull();
  });

  it("opens the avatar picker in the face's place; a tap applies and saves, Done closes it", async () => {
    await mount();
    expect(q("[data-testid=bot-panel-avatar]")).toBeNull();
    act(() => q("[data-testid=bot-panel-face]")!.click());
    await settle();
    expect(q("[data-testid=bot-panel-avatar]")).not.toBeNull();
    act(() => q("[data-testid=avatar-shape-moon]")!.click());
    expect(saveAvatar).toHaveBeenCalledWith({ shape: "moon", color: "#7c6cf2" });
    // The picker stays open for another tap; Done closes it.
    expect(q("[data-testid=bot-panel-avatar]")).not.toBeNull();
    act(() => q("[data-testid=bot-panel-avatar-done]")!.click());
    expect(q("[data-testid=bot-panel-avatar]")).toBeNull();
    expect(q("[data-testid=bot-panel-face]")).not.toBeNull();
  });

  it("shows the face's edit mark to a finger, which has no hover", async () => {
    await mount();
    // Hidden until hover or keyboard focus under a mouse; a touch screen (pointer: coarse) always shows it.
    const mark = q("[data-testid=bot-panel-face-edit]")!;
    expect(mark.className.split(/\s+/)).toEqual(expect.arrayContaining(["opacity-0", "group-hover/face:opacity-100", "pointer-coarse:opacity-100"]));
  });

  it("opens on Details again after it closes", async () => {
    await mount();
    act(() => q("[data-testid=bot-panel-tab-advanced]")!.click());
    await settle();
    act(() => root?.unmount());
    root = null;
    await until("the closed panel's place is forgotten", () => peekPanelPlace() === null);
    await mount();
    expect(visibleTab()).toEqual(["details"]);
  });
});
