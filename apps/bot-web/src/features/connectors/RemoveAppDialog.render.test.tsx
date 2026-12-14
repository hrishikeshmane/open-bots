// @vitest-environment jsdom
/**
 * Remove in an app tile's "⋯" (QA MVP, review r-mvp-polish): the dialog names another app on the
 * same slug (its Bots lose it too), and a delete Executor refused after the Bots lost the app still
 * names them.
 */
import type { CatalogApp } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const answer = { current: null as unknown };
vi.mock("../../lib/connectors", () => ({
  removeApp: async () => answer.current,
  disconnectAccount: async () => ({ ok: true, value: {} }),
  refreshConnectors: async () => undefined,
  useConnectorCatalog: () => ({ status: "loading" }),
  useConnectorsOverview: () => ({ status: "loading" }),
  useExecutor: () => ({ status: "loading" }),
}));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ records: [] }) }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, Link: (props: { readonly children?: unknown }) => createElement("a", {}, props.children as never) };
});

const { RemoveAppDialog } = await import("./RemoveAppDialog");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WIKI = { id: "app_wiki", slug: "team-wiki", name: "Team Wiki", state: "connected", requirements: [], accounts: [], tools: [], filtered: [], classes: {} } as unknown as CatalogApp;
const NAMES = new Map([
  ["scout", "Scout"],
  ["chief", "Chief of Staff"],
]);

let root: Root | null = null;
async function render(twins: ReadonlyArray<string>) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(RemoveAppDialog, { app: WIKI, bots: ["Scout"], botNames: NAMES, twins, open: true, onOpenChange: () => undefined })));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
});
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

describe("Remove an app", () => {
  it("says when another app shares the slug: its Bots lose it too", async () => {
    await render(["Wiki Mirror"]);
    expect($("remove-app-twins")?.textContent).toBe(" Wiki Mirror has the same name (team-wiki), so its Bots lose it too.");
    await act(async () => root?.unmount());
    await render([]);
    expect($("remove-app-twins")).toBeNull();
  });

  it("a delete the runtime refused after the Bots lost it still names them", async () => {
    answer.current = { ok: false, status: 502, code: "delete_failed", error: "Executor didn't remove Team Wiki (502).", lost: { bots: ["scout"], failed: ["chief"] } };
    await render([]);
    await act(async () => $("confirm-remove-app")!.click());
    // Never the runtime's own words (apps-v2 §4): those are in Diagnostics.
    expect($("remove-app-error")?.textContent).toBe("Team Wiki wasn't removed. Try again. Scout lost it already. Chief of Staff has no apps until you give them again.");
  });

  it("says the computer can't be reached, or what to do, never a bare \"Something went wrong.\" (qa-4 words)", async () => {
    answer.current = { ok: false, status: 0, error: "Can't reach your computer right now." };
    await render([]);
    await act(async () => $("confirm-remove-app")!.click());
    expect($("remove-app-error")?.textContent).toBe("Can't reach your computer right now.");
    await act(async () => root?.unmount());
    answer.current = { ok: false, status: 409, code: "busy", error: "runtime said: lock held" };
    await render([]);
    await act(async () => $("confirm-remove-app")!.click());
    expect($("remove-app-error")?.textContent).toBe("Team Wiki wasn't removed. Try again.");
  });
});
