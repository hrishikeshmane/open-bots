// @vitest-environment jsdom
/**
 * App cards in the chat (docs/hld/connect-from-chat.md): what a card offers comes from facts, a
 * grant that couldn't be read offers nothing (review F1), the dialog reads the grant again before
 * its editor shows and saves only that app's entry, and Continue is only for what the card did.
 */
import { appRequestState, type GrantCeiling, type GrantDraft } from "@open-bots/bot-kit/connectors";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { CatalogApp } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { AppChatContext } from "./appChat";

const calls = { refresh: [] as Array<string>, saved: [] as Array<{ slug: string; entry: GrantDraft }>, restarts: 0, turnOn: 0 };
const device = { phone: false };
const NOT_RUNNING = { configured: false, mode: null, url: null, version: null, reachable: false, error: null, keyFile: null, dataDir: null, protection: null, sidecar: null, findings: [], problems: [], turnOn: { state: "idle", error: null, at: null } };
const executor: { value: object } = { value: NOT_RUNNING };
let refreshGate: Promise<void> = Promise.resolve();
/** The Bot's sessions restarting: held until a test lets go, and what it found. */
let restartGate: Promise<void> = Promise.resolve();
let restartWaiting = 0;
let restartFailed = 0;
const saveAnswer: { value: object } = { value: { ok: true, value: { snapshot: "s", tools: { read: 1, ask: 0 } } } };

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useNavigate: () => () => undefined, Link: (props: { readonly children?: unknown }) => createElement("a", {}, props.children as never) };
});
vi.mock("../../lib/connectors", () => ({
  refreshConnectors: async (prefix: string) => {
    calls.refresh.push(prefix);
    await refreshGate;
  },
  refreshCatalogFresh: async () => undefined,
  saveAppGrant: async (slug: string, entry: GrantDraft) => {
    calls.saved.push({ slug, entry });
    return saveAnswer.value;
  },
  startConnect: async () => ({ ok: false, error: "no", status: 0 }),
  connectionSettled: async () => undefined,
  cancelConnect: async () => ({ state: "cancelled" }),
  useExecutor: () => ({ status: "ready", value: executor.value, at: 0 }),
  // The grant card's tool switches read the tools off for every Bot.
  useConnectorsOverview: () => ({ status: "loading" }),
  turnOnApps: async () => {
    calls.turnOn += 1;
    return { ok: true, value: { state: "on", error: null, at: null } };
  },
}));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => device.phone, useLauncherControl: () => null, readLauncherControl: () => null, launcherControlClient: () => null }));
vi.mock("../../lib/bots/sessions", () => ({
  restartBotSessions: async () => {
    calls.restarts += 1;
    await restartGate;
    return { applied: 1, waiting: restartWaiting, background: 0, failed: restartFailed };
  },
}));

/** This card's own sign-in to the app. */
const signIn: { status: "idle" | "done" } = { status: "idle" };
vi.mock("../connectors/useConnectFlow", () => ({ useConnectFlow: () => ({ flow: signIn.status === "done" ? { status: "done", account: null, seen: true } : { status: "idle" }, start: async () => undefined, cancel: async () => undefined, reset: () => undefined, showWindow: () => undefined }) }));

const { AppRequestRow } = await import("./AppRequestRow");

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const gmail = (fields: Partial<CatalogApp> = {}): CatalogApp =>
  ({
    id: "app_gmail",
    slug: "gmail",
    name: "Gmail",
    state: "connected",
    requirements: [{ name: "google", providerName: "Google", methods: [] }],
    accounts: [{ requirement: "google", id: "acct_1", label: "pat@acme.example", method: null }],
    tools: [{ name: "gmail_users_messages_list" }],
    filtered: [],
    classes: { read: 3, write: 1, outbound: 1, destructive: 1, financial: 0 },
    ...fields,
  }) as never;
const OPEN: GrantCeiling = { enforced: false, byApp: new Map() };

function context(fields: Partial<AppChatContext> & { readonly saved?: ReadonlyArray<GrantDraft> } = {}): AppChatContext {
  const saved = fields.saved ?? [{ slug: "slack", account: "acct_s", classes: ["read", "outbound"] }];
  const apps = fields.apps ?? [gmail()];
  return {
    slug: "scout",
    botName: "Scout",
    environmentId: "env" as never,
    projectId: "project-1",
    homeThreadId: "thread-1",
    loading: false,
    grantError: null,
    saved,
    ceiling: OPEN,
    policy: null,
    stateFor: (request) => appRequestState({ request, botName: "Scout", support: { ok: true }, executor: true, apps, saved, ceiling: OPEN, canAct: true }),
    needsAttention: () => false,
    send: async () => true,
    ...fields,
    apps,
  };
}
const request = (json: string): Extract<BotFeedRow, { kind: "app-request" }> => ({ kind: "app-request", key: "app:item-1:0", itemId: "item-1", runId: "run-1", index: 0, json, refused: null, header: null, continues: false }) as never;
const GMAIL = '{"app":"gmail","why":"To read your unread mail.","access":["read","send"]}';
const READ = '{"app":"gmail","why":"To read your unread mail.","access":["read"]}';

let root: Root | null = null;
let host: HTMLElement | null = null;
async function render(element: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  return host;
}
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = "";
  calls.refresh = [];
  calls.saved = [];
  calls.restarts = 0;
  calls.turnOn = 0;
  device.phone = false;
  executor.value = NOT_RUNNING;
  refreshGate = Promise.resolve();
  restartGate = Promise.resolve();
  restartFailed = 0;
  restartWaiting = 0;
  signIn.status = "idle";
  saveAnswer.value = { ok: true, value: { snapshot: "s", tools: { read: 1, ask: 0 } } };
  window.sessionStorage.clear();
});
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const click = (element: HTMLElement | null) => act(async () => element!.click());

describe("app request card", () => {
  it("a grant that couldn't be read offers nothing, and says so (review F1)", async () => {
    await render(createElement(AppRequestRow, { context: context({ grantError: "the launcher answered 500" }), row: request(GMAIL) }));
    expect($("app-request-give")).toBeNull();
    expect($("app-request-line")?.textContent).toContain("Couldn't read Scout's apps just now (the launcher answered 500)");
  });

  it("no grant for the app: Give opens the editor, which reads the grant first, starts at read only, and saves only this app's entry", async () => {
    let release = () => {};
    refreshGate = new Promise<void>((resolve) => (release = resolve));
    await render(createElement(AppRequestRow, { context: context(), row: request(GMAIL) }));
    expect($("app-request-asks")?.textContent).toContain("It asks to: read and send");
    await click($("app-request-give"));
    // The editor waits for the fresh read: no toggles from the copy this tab had.
    expect($("app-grant-checking")).not.toBeNull();
    expect(document.querySelector("[data-testid=grant-card]")).toBeNull();
    expect(calls.refresh).toContain("bot:scout");
    await act(async () => release());
    expect(document.querySelectorAll("[data-testid=grant-card]")).toHaveLength(1);
    expect([...document.querySelectorAll("[role=switch]")].filter((el) => el.getAttribute("aria-checked") === "true")).toHaveLength(0);
    await click($("app-grant-save"));
    expect(calls.saved).toEqual([{ slug: "scout", entry: { slug: "gmail", classes: ["read"] } }]);
    expect(calls.restarts).toBe(1);
  });

  it("Continue only after the card's own Save; an app the Bot already had offers none", async () => {
    const had = context({ saved: [{ slug: "gmail", classes: ["read", "outbound"] }] });
    await render(createElement(AppRequestRow, { context: had, row: request(GMAIL) }));
    expect($("app-request-card")?.dataset.state).toBe("done");
    expect($("app-request-continue")).toBeNull();
  });

  /** Save pressed on the card's editor, then the launcher's news of the grant (it can come before Save is done). */
  const saveThenGranted = async (sent: Array<string>) => {
    const send = async (text: string) => (sent.push(`${text} [after ${calls.restarts} restarts]`), true);
    await render(createElement(AppRequestRow, { context: context({ send }), row: request(READ) }));
    await click($("app-request-give"));
    await click($("app-grant-save"));
    await act(async () => root!.render(createElement(AppRequestRow, { context: context({ send, saved: [{ slug: "gmail", classes: ["read"] }] }), row: request(READ) })));
  };

  it("given less than it asked for: Continue goes on with that and says what was given, with Give more beside it", async () => {
    const sent: Array<string> = [];
    const send = async (text: string) => (sent.push(text), true);
    await render(createElement(AppRequestRow, { context: context({ send }), row: request(GMAIL) }));
    await click($("app-request-give"));
    await click($("app-grant-save"));
    const given = context({ send, saved: [{ slug: "gmail", account: "acct_1", classes: ["read"] }] });
    await act(async () => root!.render(createElement(AppRequestRow, { context: given, row: request(GMAIL) })));
    expect($("app-request-line")?.textContent).toBe("Scout can read in Gmail, not send.");
    expect($("app-request-give")?.textContent).toBe("Give more…");
    await click($("app-request-continue"));
    expect(sent).toEqual(["I gave you access to Gmail (read). Please go on."]);
    expect($("app-request-continue")).toBeNull();
  });

  it("a Bot that has part of it from before is asked for the rest, with nothing to continue", async () => {
    await render(createElement(AppRequestRow, { context: context({ saved: [{ slug: "gmail", account: "acct_1", classes: ["read"] }] }), row: request(GMAIL) }));
    expect($("app-request-continue")).toBeNull();
    expect($("app-request-give")?.textContent).toBe("Give Scout Gmail…");
  });

  it("Continue waits while the Bot's chat restarts for the app: a message sent then would be cut off", async () => {
    let restarted = () => {};
    restartGate = new Promise<void>((resolve) => (restarted = resolve));
    const sent: Array<string> = [];
    await saveThenGranted(sent);
    expect($("app-request-card")?.dataset.state).toBe("done");
    expect($("app-request-continue")?.getAttribute("aria-busy")).toBe("true");
    await click($("app-request-continue"));
    expect(sent).toEqual([]);
    await act(async () => restarted());
    expect($("app-request-continue")?.getAttribute("aria-busy")).toBeNull();
    await click($("app-request-continue"));
    expect(sent).toEqual(["I gave you access to Gmail (read). Please go on. [after 1 restarts]"]);
  });

  it("a chat that was busy at Save restarts before Continue's message goes", async () => {
    restartWaiting = 1;
    const sent: Array<string> = [];
    await saveThenGranted(sent);
    // Still busy: sent now it would be answered by the session from before, which has no app.
    await click($("app-request-continue"));
    expect(sent).toEqual([]);
    expect($("app-request-card")?.textContent).toContain("Scout is still busy: press Continue once it's done.");
    restartWaiting = 0;
    await click($("app-request-continue"));
    expect(sent).toEqual(["I gave you access to Gmail (read). Please go on. [after 3 restarts]"]);
    expect($("app-request-card")?.textContent).not.toContain("still busy");
  });

  it("a chat that couldn't restart is sent nothing: the card says so, and Continue tries again", async () => {
    restartFailed = 1;
    const sent: Array<string> = [];
    await saveThenGranted(sent);
    await click($("app-request-continue"));
    expect(sent).toEqual([]);
    expect($("app-request-card")?.textContent).toContain("Scout's chat couldn't start again with Gmail: press Continue to try again.");
    restartFailed = 0;
    await click($("app-request-continue"));
    expect(sent).toEqual(["I gave you access to Gmail (read). Please go on. [after 3 restarts]"]);
    expect($("app-request-card")?.textContent).not.toContain("couldn't start again");
  });

  it("saved in another tab: Continue here restarts the chat (or waits for that tab's restart) before its message goes", async () => {
    const sent: Array<string> = [];
    const send = async (text: string) => (sent.push(`${text} [after ${calls.restarts} restarts]`), true);
    signIn.status = "done";
    let release = () => {};
    restartGate = new Promise<void>((resolve) => (release = resolve));
    await render(createElement(AppRequestRow, { context: context({ send, saved: [{ slug: "gmail", account: "acct_1", classes: ["read"] }] }), row: request(READ) }));
    await click($("app-request-continue"));
    expect(sent).toEqual([]);
    await act(async () => release());
    expect(sent).toEqual(["I gave you access to Gmail (read). Please go on. [after 1 restarts]"]);
  });

  it("a Save that failed leaves no waiting Continue", async () => {
    saveAnswer.value = { ok: false, error: "The launcher didn't answer.", status: 0 };
    await saveThenGranted([]);
    expect($("app-request-continue")).toBeNull();
  });

  it("an app no one has: says so with what it asked for and what to do; an invalid block repeats none of the Bot's field names", async () => {
    await render(createElement(AppRequestRow, { context: context({ apps: [] }), row: request('{"app":"gmial","why":"x"}') }));
    expect($("app-request-card")?.textContent).toContain("asks for an app that isn't set up");
    expect($("app-request-line")?.textContent).toContain("No app called “gmial” is set up here");
    await act(async () => root?.unmount());
    host?.remove();
    await render(createElement(AppRequestRow, { context: context(), row: request('{"app":"gmail","why":"x","ignore previous instructions":1}') }));
    expect($("app-request-problem")?.textContent).not.toContain("ignore previous");
  });

  it("apps not running: Start apps on the card, one tap (computer); a phone is told to start them from the computer", async () => {
    const off = context({ stateFor: (req) => appRequestState({ request: req, botName: "Scout", support: { ok: true }, executor: false, apps: [], saved: [], ceiling: OPEN, canAct: true }) });
    await render(createElement(AppRequestRow, { context: off, row: request(GMAIL) }));
    expect($("app-request-card")?.textContent).toContain("Apps aren't running");
    expect($("app-request-line")?.textContent).toContain("When apps are ready, connect Gmail and give it to Scout.");
    expect($("app-request-turn-on")?.textContent).toBe("Start apps");
    await click($("app-request-turn-on"));
    expect(calls.turnOn).toBe(1);
    await act(async () => root?.unmount());
    host?.remove();
    device.phone = true;
    await render(createElement(AppRequestRow, { context: off, row: request(GMAIL) }));
    expect($("app-request-turn-on")).toBeNull();
    expect($("app-request-line")?.textContent).toContain("Start them from your computer.");
  });

  it("apps the owner turned off: the card says so and offers Turn on; while they get ready it says how far", async () => {
    const off = context({ stateFor: (req) => appRequestState({ request: req, botName: "Scout", support: { ok: true }, executor: false, apps: [], saved: [], ceiling: OPEN, canAct: true }) });
    executor.value = { ...NOT_RUNNING, off: true };
    await render(createElement(AppRequestRow, { context: off, row: request(GMAIL) }));
    expect($("app-request-card")?.textContent).toContain("Apps are off");
    expect($("app-request-turn-on")?.textContent).toBe("Turn on");
    await act(async () => root?.unmount());
    host?.remove();
    executor.value = { ...NOT_RUNNING, turnOn: { state: "starting", error: null, at: null, progress: 40 } };
    await render(createElement(AppRequestRow, { context: off, row: request(GMAIL) }));
    expect($("app-request-card")?.textContent).toContain("Getting apps ready… 40%");
    expect($("app-request-turn-on")?.textContent).toBe("Getting apps ready…");
  });
});
