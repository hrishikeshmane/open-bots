// @vitest-environment jsdom
/**
 * An app card through a sign-in, as the person sees it: Connect, then Cancel with "Finish in the
 * window that opened" in the same row, then Connected with the account the moment the return page
 * says so (before the catalog is read again). The state that left stays inert while it fades.
 */
import { buildAppCards } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, ExecutorStatus } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { until } from "../../lib/until.testing";

const calls = { signIn: [] as Array<unknown>, cancelled: [] as Array<string> };
vi.mock("../../lib/connectors", () => ({
  startSignIn: async (app: CatalogApp, requirement: string) => {
    calls.signIn.push([app.id, requirement]);
    return { ok: true, value: { kind: "redirect", connection: "con_1", authorizationUrl: "https://accounts.example.com/auth", expiresAt: null, redirectUri: "http://127.0.0.1/apps/callback" } };
  },
  cancelConnect: async (id: string) => {
    calls.cancelled.push(id);
    return { state: "cancelled" };
  },
  connectionSettled: async () => undefined,
  submitSignIn: async () => ({ ok: false, status: 0, error: "unused" }),
  appsOnNow: async () => ({ ok: true, value: false }),
}));
vi.mock("../../lib/connectors/icons", () => ({ useAppIconSrc: () => null }));
vi.mock("../../connection/control", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../connection/control")>()), useIsPhoneCredential: () => false, launcherControlClient: () => null }));
vi.mock("../../connection/launcherEvents", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../connection/launcherEvents")>()), useLauncherTopic: () => ({ status: "idle" }) }));

const { AppCardView, cardFaces } = await import("./AppCard");
const { SIGN_IN_CHANNEL } = await import("./useConnectFlow");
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
/** Apps on: the click opens the sign-in window itself (no tab navigation). */
const ON = { configured: true, reachable: true } as ExecutorStatus;

let root: Root | null = null;
beforeEach(async () => {
  calls.signIn = [];
  calls.cancelled = [];
  vi.spyOn(window, "open").mockReturnValue({ closed: false, location: { href: "" }, document: { title: "", body: { style: {}, textContent: "" } }, close() {}, focus() {} } as unknown as Window);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(AppCardView, { card, status: ON })));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** What the row shows now (the state that is leaving is not it). */
const shown = (testId: string) => document.querySelector<HTMLElement>(`[data-face] [data-testid="${testId}"]`);
const press = (testId: string) => act(async () => shown(testId)!.click());

describe("an app card signing in", () => {
  it("swaps Connect for Cancel in place and says where to finish, the old Connect no longer pressable", async () => {
    expect(shown("app-card-line")?.textContent).toBe("Not signed in");
    await press("card-connect");
    expect(calls.signIn).toEqual([["app_drive", "drive"]]);
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(shown("card-cancel")?.textContent).toBe("Cancel");
    expect(shown("card-show-window")?.textContent).toBe("Finish in the window that opened");
    expect(shown("card-connect")).toBeNull();
    const left = document.querySelector("[data-face-leaving] [data-testid=card-connect]")?.closest("[data-face-leaving]");
    expect(left?.hasAttribute("inert")).toBe(true);

    await press("card-cancel");
    expect(calls.cancelled).toEqual(["con_1"]);
    expect(shown("card-connect")?.textContent).toBe("Connect");
  });

  // Connect and Cancel share a place: the second press of a double-click lands on what took the first one's.
  it("a double-click is one press: Connect isn't cancelled by it, nor Cancel turned into a new sign-in", async () => {
    const calendar = buildAppCards({ entries: [], apps: [{ ...DRIVE, id: "app_calendar", slug: "google-calendar", name: "Google Calendar" } as CatalogApp] })[0]!;
    await act(async () => root!.render(createElement(AppCardView, { card: calendar, status: ON })));
    const clickAs = (testId: string, nth: number) => act(async () => void shown(testId)!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: nth })));
    await clickAs("card-connect", 1);
    await clickAs("card-cancel", 2);
    expect(calls.cancelled).toEqual([]);
    await clickAs("card-cancel", 1);
    expect(calls.cancelled).toEqual(["con_1"]);
    await clickAs("card-connect", 2);
    expect(calls.signIn).toHaveLength(1);
    expect(shown("card-connect")?.textContent).toBe("Connect");
  });

  it("says Connected with the account as soon as the return page reports it, before the catalog catches up", async () => {
    await press("card-connect");
    const page = new BroadcastChannel(SIGN_IN_CHANNEL);
    page.postMessage({ type: "signed-in", app: "app_drive", account: { id: "acc_1", label: "pat@example.com" } });
    await until("the return page's word reaches the card", () => shown("app-connected") !== null);
    page.close();
    expect(shown("app-connected")?.textContent).toBe("Connected");
    expect(shown("app-card-line")?.textContent).toBe("pat@example.com");
    expect(shown("card-cancel")).toBeNull();
  });
});

describe("an app card on a phone-sized screen", () => {
  // QA Q-17: 97x26 at 390. bot-ui's cn lets a later plain h-[26px] replace SmallButton's touch:h-11.
  it("keeps Connect a 44px tap target below md", async () => {
    // Its own app: the sign-in above left Drive's flow Connected.
    const sheets = buildAppCards({ entries: [], apps: [{ ...DRIVE, id: "app_sheets", slug: "google-sheets", name: "Google Sheets" } as CatalogApp] })[0]!;
    await act(async () => root!.render(createElement(AppCardView, { card: sheets, status: ON })));
    const classes = shown("card-connect")!.className.split(/\s+/);
    expect(classes).toContain("touch:h-11");
    // …and as wide as on a computer: one width for every state.
    expect(classes).toContain("min-w-[97px]");
    expect(classes.some((name) => name.startsWith("max-md:min-w"))).toBe(false);
  });
});

describe("a first Connect while apps get ready", () => {
  // QA Q-12: the card sat at "Connecting…" while apps were being set up, with no word of how far.
  const idle = { status: "idle" } as never;
  it("says how far apps are, in the card, while they are set up", () => {
    const status = { configured: false, reachable: false, turnOn: { state: "starting", progress: 40 } } as ExecutorStatus;
    expect(cardFaces({ card, flow: idle, busy: true, error: null, phone: false, status }).line).toEqual({ face: "opening", text: "Getting apps ready… 40%" });
    expect(cardFaces({ card, flow: idle, busy: true, error: null, phone: false, status: { configured: false, reachable: false } as ExecutorStatus }).line).toEqual({ face: "opening", text: "Getting apps ready…" });
  });
  it("with apps answering, it is just Connecting…", () => {
    expect(cardFaces({ card, flow: idle, busy: true, error: null, phone: false, status: ON }).line).toEqual({ face: "opening" });
  });
});
