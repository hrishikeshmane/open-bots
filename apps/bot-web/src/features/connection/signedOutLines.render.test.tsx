// @vitest-environment jsdom
/**
 * A browser that isn't connected yet reads one name for the way in, the signed-out page's own
 * ("Connect this browser"), on every page that can't show a Bot or its usage without it: a Bot's
 * chat, the details panel, its files, memory and computer pages, and plan usage. Never "a server":
 * the person is looking at this browser, not choosing a server. The Bot lookup is stubbed.
 */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ to: _to, ...props }: Record<string, unknown>) => createElement("a", props),
  Navigate: () => null,
  useParams: () => ({ slug: "chief" }),
}));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("../../connection/hooks", () => ({ useActiveEnvironment: () => null }));
vi.mock("../../app/shell/PageHeader", () => ({
  PageHeader: (props: { readonly title: string }) => createElement("h1", null, props.title),
  PageBody: (props: { readonly children: ReactNode }) => createElement("main", null, props.children),
}));
vi.mock("../../app/shell/BackgroundChat", () => ({ useInBackground: () => false }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", pathname: "/bots/chief" }) }));
vi.mock("../../lib/bots", () => ({ modelOf: () => null, readBotChatArchive: () => null, refreshBotChatArchive: async () => undefined, retryBotJsons: () => undefined, useBotChats: () => null, useBotRecord: () => null }));
vi.mock("../../lib/rooms", () => ({ useRooms: () => [] }));
vi.mock("./health", () => ({ useActiveServer: () => ({ environment: null, health: { state: "none" } }) }));
vi.mock("../chat/ChatView", () => ({ ChatView: () => null }));
vi.mock("../chat/useBot", () => ({ useBotBySlug: () => ({ status: "no-server" }), useThreadIdentity: () => null }));
vi.mock("../details/panelNav", () => ({ setPanelPlace: () => undefined }));

const { BotChatPage } = await import("../chat/BotChatPage");
const { DetailsLoading } = await import("../details/useSelectedBot");
const { unshownBotLine } = await import("../details/useDetailsBot");
const { NO_SERVER_USAGE } = await import("../account/format");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const NO_SERVER = { status: "no-server" } as const;

describe("signed out, every page names the way in as the signed-out page does", () => {
  it("a Bot's chat says to connect this browser, never a server", async () => {
    await act(async () => root.render(createElement(BotChatPage, { slug: "chief" })));
    const missing = host.querySelector<HTMLElement>("[data-testid=chat-missing]")!;
    expect(missing.textContent).toContain("Connect this browser to talk to your Bots.");
    expect(missing.textContent).not.toMatch(/server/i);
  });

  it("the details panel, and the files, memory and computer pages, say the same", async () => {
    await act(async () => root.render(createElement(DetailsLoading, { state: NO_SERVER })));
    expect(host.textContent).toBe("Connect this browser to see this Bot.");
    for (const what of ["files", "memory", "computer"]) {
      expect(unshownBotLine(NO_SERVER, "chief", what)).toBe(`Connect this browser to see this Bot's ${what}.`);
    }
  });

  it("plan usage says the same (the plan card and the account menu)", () => {
    expect(NO_SERVER_USAGE).toBe("Connect this browser to see plan usage.");
  });
});
