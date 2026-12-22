// @vitest-environment jsdom
/**
 * Per-tool on/off. An app's page turns a tool off for every Bot (PUT /v1/connectors/tools-off,
 * at once); a Bot's grant card turns it off for that Bot (the draft's `off`, saved with the grant).
 * On a Bot, a tool whose kind the grant leaves off, or one off for every Bot, can't be turned on.
 */
import type { GrantDraft } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, CatalogTool } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const tool = (appTool: string, cls: CatalogTool["class"]): CatalogTool => ({
  name: `gmail_${appTool.replace(/\./g, "_")}`,
  qualifiedName: `mcp__connectors__gmail_${appTool.replace(/\./g, "_")}`,
  appTool,
  title: "",
  class: cls,
  kind: cls === "read" ? "query" : "mutation",
});
const GMAIL = {
  id: "app_gmail",
  slug: "gmail",
  name: "Gmail",
  state: "connected",
  status: "connected",
  icons: [],
  requirements: [],
  accounts: [],
  tools: [tool("users.messages.list", "read"), tool("users.labels.list", "read"), tool("users.drafts.create", "write"), tool("users.messages.send", "outbound")],
  filtered: [],
  classes: { read: 2, write: 1, outbound: 1, destructive: 0, financial: 0 },
} as unknown as CatalogApp;

const state = { toolsOff: { gmail: ["users.labels.list"] } as Record<string, ReadonlyArray<string>>, saved: [] as Array<[string, ReadonlyArray<string>]> };
vi.mock("../../lib/connectors", () => ({
  useConnectorsOverview: () => ({ status: "ready", value: { bots: [], toolsOff: state.toolsOff }, at: 0 }),
  setAppToolsOff: async (slug: string, off: ReadonlyArray<string>) => {
    state.saved.push([slug, off]);
    state.toolsOff = { ...state.toolsOff, [slug]: off };
    return { ok: true, value: { slug, off, refreshed: ["scout"], failed: [] } };
  },
  disconnectAccount: async () => ({ ok: true, value: {} }),
  renameAccount: async () => ({ ok: true, value: {} }),
  refreshConnectors: async () => undefined,
  useConnectorCatalog: () => ({ status: "loading" }),
  useExecutor: () => ({ status: "loading" }),
}));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ records: [], environmentId: null }), useBotRecord: () => ({ directory: { records: [] }, record: null }) }));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => null }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("./useConnectFlow", () => ({ useConnectFlow: () => ({ flow: { status: "idle" } }), resetConnectFlow: () => undefined, startAppConnect: async () => undefined }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, Link: (props: { readonly children?: unknown }) => createElement("a", {}, props.children as never), useNavigate: () => () => undefined };
});

const { AppDetailView } = await import("./AppDetail");
const { GrantCard } = await import("./BotAppsPage");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
async function render(element: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const rows = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid="tool-switch"]')].map((row) => {
    const control = row.querySelector<HTMLElement>('[role="switch"]')!;
    const locked = control.hasAttribute("data-disabled") || control.getAttribute("aria-disabled") === "true";
    return `${row.closest("[data-class]")?.getAttribute("data-class")} ${row.dataset.tool}:${row.dataset.on === "true" ? "on" : "off"}${locked ? ":locked" : ""}`;
  });
const flip = async (appTool: string) => {
  await act(async () => document.querySelector<HTMLElement>(`[data-testid="tool-switch"][data-tool="${appTool}"] [role="switch"]`)!.click());
};
const open = async () => act(async () => $("tool-switches-toggle")!.click());

describe("an app's page: tools off for every Bot", () => {
  it("lists each tool by kind, folded, and turning one off saves it for every Bot at once", async () => {
    state.toolsOff = { gmail: ["users.labels.list"] };
    state.saved = [];
    const card = { key: "app:app_gmail", app: GMAIL, name: "Gmail", description: "", icons: [], tile: "gmail", state: "connected" };
    const view = () => createElement(AppDetailView, { card: card as never, status: null });
    await render(view());
    expect($("tool-switches-toggle")?.textContent).toContain("Tools: 3 of 4 on");
    expect([...document.querySelectorAll('[data-testid="detail-capability"]')].map((row) => row.textContent)).toEqual(["Reads (1)", "Changes (1)", "Sends (1)"]);
    await open();
    expect(rows()).toEqual(["read users.messages.list:on", "read users.labels.list:off", "write users.drafts.create:on", "outbound users.messages.send:on"]);
    await flip("users.messages.send");
    expect(state.saved).toEqual([["gmail", ["users.labels.list", "users.messages.send"]]]);
    // The overview read again after the save (lib/connectors afterWrite).
    await act(async () => root!.render(view()));
    expect(rows()[3]).toBe("outbound users.messages.send:off");
    expect($("tool-switches-toggle")?.textContent).toContain("Tools: 2 of 4 on");
    await flip("users.labels.list");
    expect(state.saved.at(-1)).toEqual(["gmail", ["users.messages.send"]]);
  });
});

describe("the tools line on a phone", () => {
  it("is a 44px target, though it reads as one small line", async () => {
    const card = { key: "app:app_gmail", app: GMAIL, name: "Gmail", description: "", icons: [], tile: "gmail", state: "connected" };
    await render(createElement(AppDetailView, { card: card as never, status: null }));
    expect($("tool-switches-toggle")!.className.split(/\s+/)).toContain("touch:min-h-11");
  });
});

describe("a Bot's grant card: tools off for this Bot", () => {
  it("the grant's kinds and the app's page lock what they leave out; a switch edits the draft", async () => {
    state.toolsOff = { gmail: ["users.labels.list"] };
    let drafts: ReadonlyArray<GrantDraft> = [{ slug: "gmail", classes: ["read", "write"] }];
    const props = () => ({
      app: GMAIL,
      busy: false,
      canAct: true,
      ceiling: null,
      draft: drafts[0]!,
      onChange: (next: (current: ReadonlyArray<GrantDraft>) => ReadonlyArray<GrantDraft>) => {
        drafts = next(drafts);
      },
      onRemove: () => undefined,
      paused: false,
      level: null,
      saved: true,
    });
    await render(createElement(GrantCard, props()));
    await open();
    expect(rows()).toEqual(["read users.messages.list:on", "read users.labels.list:off:locked", "write users.drafts.create:on", "outbound users.messages.send:off:locked"]);
    await flip("users.drafts.create");
    expect(drafts).toEqual([{ slug: "gmail", classes: ["read", "write"], off: ["users.drafts.create"] }]);
    await act(async () => root!.render(createElement(GrantCard, props())));
    expect(rows()[2]).toBe("write users.drafts.create:off");
    await flip("users.drafts.create");
    expect(drafts).toEqual([{ slug: "gmail", classes: ["read", "write"] }]);
  });
});
