// @vitest-environment jsdom
/**
 * Cancel on an app's card ends the sign-in it was pressed on, whenever its answer comes: before the
 * launcher has started it, while the app is still being added, and after a newer Connect. What can't be
 * cancelled is shown: connected with its account, or "Couldn't cancel. Try again."
 */
import { buildAppCards, CANCEL_FAILED_LINE } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ExecutorStatus } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { until } from "../../lib/until.testing";

type Ended = { readonly state: "cancelled" | "failed" } | { readonly state: "connected"; readonly account: { readonly id: string; readonly label: string } };
const server = { started: [] as Array<(connection: string) => void>, cancelled: [] as Array<[string, unknown]>, answer: (_id: string): Ended | Promise<Ended> => ({ state: "cancelled" }), adding: null as Promise<void> | null };
vi.mock("../../lib/connectors", () => ({
  startSignIn: () => new Promise((resolve) => server.started.push((connection) => resolve({ ok: true, value: { kind: "redirect", connection, authorizationUrl: "https://accounts.example.com/auth", expiresAt: null, redirectUri: "http://127.0.0.1/apps/callback" } }))),
  cancelConnect: async (id: string, options: unknown) => {
    server.cancelled.push([id, options]);
    return server.answer(id);
  },
  connectionSettled: async () => undefined,
  submitSignIn: async () => ({ ok: false, status: 0, error: "unused" }),
}));
vi.mock("./appsModel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./appsModel")>()),
  addCardApp: async () => {
    await server.adding;
    return { ok: true, value: { app: DRIVE, setUp: false } };
  },
}));
vi.mock("../../lib/connectors/icons", () => ({ useAppIconSrc: () => null }));
vi.mock("../../connection/control", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../connection/control")>()), useIsPhoneCredential: () => false, launcherControlClient: () => null }));
vi.mock("../../connection/launcherEvents", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../connection/launcherEvents")>()), useLauncherTopic: () => ({ status: "idle" }) }));

const { AppCardView } = await import("./AppCard");
const { resetConnectFlow, SIGN_IN_CHANNEL } = await import("./useConnectFlow");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DRIVE = {
  id: "app_drive",
  slug: "google-drive",
  name: "Google Drive",
  state: "not_connected",
  status: "not_signed_in",
  icons: [],
  copiedFrom: null,
  requirements: [{ name: "drive", scope: "user", provider: "prv_g", providerName: "Google", cardinality: "many", methods: [{ method: "oauth", type: "oauth2", label: "Sign in with Google" }] }],
  accounts: [],
  tools: [],
  filtered: [],
  classes: { read: 0, write: 0, outbound: 0, destructive: 0, financial: 0 },
} as unknown as CatalogApp;
const card = buildAppCards({ entries: [], apps: [DRIVE] })[0]!;
const ON = { configured: true, reachable: true } as ExecutorStatus;
const windows: Array<{ closed: boolean }> = [];

let root: Root | null = null;
async function show(shownCard = card) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(AppCardView, { card: shownCard, status: ON })));
}
beforeEach(() => {
  Object.assign(server, { started: [], cancelled: [], answer: () => ({ state: "cancelled" }), adding: null });
  windows.length = 0;
  vi.spyOn(window, "open").mockImplementation(() => {
    const popup = { closed: false, location: { href: "" }, document: { title: "", body: { style: {}, textContent: "" } }, close: () => void (popup.closed = true), focus: () => undefined };
    windows.push(popup);
    return popup as unknown as Window;
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  resetConnectFlow(DRIVE);
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});
const shown = (testId: string) => document.querySelector<HTMLElement>(`[data-face] [data-testid="${testId}"]`);
const press = (testId: string) => act(async () => shown(testId)!.click());
const answer = (at: number, connection: string) => act(async () => server.started[at]!(connection));
const ids = () => server.cancelled.map(([id]) => id);

describe("Cancel on an app's card", () => {
  it("before the launcher has started the sign-in: it is cancelled as its answer comes, its window closed", async () => {
    await show();
    await press("card-connect");
    await press("card-cancel");
    expect(shown("card-connect")?.textContent).toBe("Connect");
    expect(windows[0]!.closed).toBe(true);
    await answer(0, "con_1");
    expect(ids()).toEqual(["con_1"]);
    expect(shown("card-connect")?.textContent).toBe("Connect");
  });

  it("then Connect again: only the first is cancelled, and its late answers reach nothing of the second", async () => {
    await show();
    await press("card-connect");
    await press("card-cancel");
    await press("card-connect");
    await answer(0, "con_1");
    expect(ids()).toEqual(["con_1"]);
    await answer(1, "con_2");
    expect(shown("card-show-window")?.textContent).toBe("Finish in the window that opened");
    expect(windows[1]!.closed).toBe(false);

    const page = new BroadcastChannel(SIGN_IN_CHANNEL);
    page.postMessage({ type: "sign-in-failed", app: "app_drive", code: "cancelled", connection: "con_1" });
    page.postMessage({ type: "signed-in", app: "app_drive", account: { id: "acc_2", label: "second@example.com" }, connection: "con_2" });
    await until("the second's word reaches the card", () => shown("app-connected") !== null || shown("card-try-again") !== null);
    page.close();
    expect(shown("app-card-line")?.textContent).toBe("second@example.com");
    expect(ids()).toEqual(["con_1"]);
  });

  it("while the app is still being added: no sign-in starts", async () => {
    let added = () => undefined as void;
    server.adding = new Promise((resolve) => (added = resolve));
    await show({ ...card, app: null, state: "connect", preset: { id: "drive", name: "Google Drive", url: "https://drive.example/mcp" } } as unknown as typeof card);
    await press("card-connect");
    await press("card-cancel");
    expect(shown("card-cancel")).toBeNull();
    await act(async () => added());
    expect(server.started).toHaveLength(0);
    expect(windows.every((popup) => popup.closed)).toBe(true);
  });

  it("one that had finished and can't be undone is shown as connected, with its account", async () => {
    server.answer = () => ({ state: "connected", account: { id: "acc_1", label: "pat@example.com" } });
    await show();
    await press("card-connect");
    await answer(0, "con_1");
    await press("card-cancel");
    expect(shown("app-connected")?.textContent).toBe("Connected");
    expect(shown("app-card-line")?.textContent).toBe("pat@example.com");
  });

  it("nobody could be told: the card says so, and Cancel is there to press again", async () => {
    server.answer = () => ({ state: "failed" });
    await show();
    await press("card-connect");
    await answer(0, "con_1");
    await press("card-cancel");
    expect(shown("app-card-line")?.textContent).toBe(CANCEL_FAILED_LINE);
    server.answer = () => ({ state: "cancelled" });
    await press("card-cancel");
    expect(ids()).toEqual(["con_1", "con_1"]);
    expect(shown("card-connect")?.textContent).toBe("Connect");
  });

  it("the time limit is no Cancel: one that finished in its last moment stays connected", async () => {
    vi.useFakeTimers();
    try {
      server.answer = () => ({ state: "connected", account: { id: "acc_1", label: "pat@example.com" } });
      await show();
      await press("card-connect");
      await answer(0, "con_1");
      await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000 + 1));
      expect(server.cancelled).toEqual([["con_1", { keep: true }]]);
      expect(shown("app-card-line")?.textContent).toBe("pat@example.com");
    } finally {
      vi.useRealTimers();
    }
  });
});
