// @vitest-environment jsdom
/**
 * The grant card (Bot settings › Apps, and the chat's "Give <Bot> Gmail" dialog) shows the app's
 * own logo, the one its card in the chat shows, not a letter tile (QA Q-27b).
 */
import type { CatalogApp } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const GMAIL = {
  id: "app_gmail",
  slug: "gmail",
  name: "Gmail",
  state: "connected",
  status: "connected",
  icons: [{ url: "/v1/executor/icons/gmail.svg", theme: null }],
  requirements: [],
  accounts: [],
  tools: [],
  filtered: [],
  classes: { read: 0, write: 0, outbound: 0, destructive: 0, financial: 0 },
} as unknown as CatalogApp;

vi.mock("../../lib/connectors", () => ({
  useConnectorsOverview: () => ({ status: "ready", value: { bots: [], toolsOff: {} }, at: 0 }),
  useConnectorCatalog: () => ({ status: "loading" }),
  useExecutor: () => ({ status: "loading" }),
  refreshConnectors: async () => undefined,
}));
// The icon as served: no fetch in a test.
vi.mock("../../lib/connectors/icons", () => ({ useAppIconSrc: (url: string | null) => url }));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ records: [], environmentId: null }), useBotRecord: () => ({ directory: { records: [] }, record: null }) }));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => null }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("./useConnectFlow", () => ({ useConnectFlow: () => ({ flow: { status: "idle" } }), resetConnectFlow: () => undefined, startAppConnect: async () => undefined }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, Link: (props: { readonly children?: unknown }) => createElement("a", {}, props.children as never), useNavigate: () => () => undefined };
});

const { GrantCard } = await import("./BotAppsPage");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

describe("a grant card", () => {
  it("shows the app's own logo", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const props = { app: GMAIL, busy: false, canAct: true, ceiling: null, draft: { slug: "gmail", classes: ["read"] as const }, onChange: () => undefined, onRemove: () => undefined, paused: false, level: null, saved: false };
    await act(async () => root!.render(createElement(GrantCard, props as never)));
    const mark = document.querySelector<HTMLElement>('[data-testid="grant-card"] [data-icon]');
    expect(mark?.dataset.icon).toBe("own");
    expect(mark?.querySelector("img")?.getAttribute("src")).toBe("/v1/executor/icons/gmail.svg");
  });
});
