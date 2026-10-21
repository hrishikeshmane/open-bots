// @vitest-environment jsdom
/**
 * Apps v2 (docs/design/apps-v2.md §2): the key form and the Google sign-in key card. A key's fields
 * come from the app (secrets as password inputs); Connect checks it first ("Checking…"), a refused
 * key says so in plain words, one that couldn't be checked offers Connect anyway; the sign-in key
 * card shows the exact return address to copy, refuses an empty paste, and Save goes on to sign in.
 */
import type { CatalogApp } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const calls = { signIn: [] as Array<unknown>, submit: [] as Array<{ fields: Record<string, string>; check?: boolean }>, saved: [] as Array<[string, string, string]>, cancelled: [] as Array<string> };
const answers = { submit: [] as Array<unknown>, signIn: null as unknown };

const RESEND = {
  id: "app_resend",
  slug: "resend",
  name: "Resend",
  state: "not_connected",
  status: "not_signed_in",
  icons: [],
  requirements: [{ name: "resend", scope: "user", provider: "prv_r", providerName: "Resend", cardinality: "many", methods: [{ method: "apiKey", type: "secrets", label: "API key", fields: [{ name: "token", label: "API key", secret: true, required: true, hint: null }] }] }],
  accounts: [],
  tools: [],
  filtered: [],
  classes: { read: 0, write: 0, outbound: 0, destructive: 0, financial: 0 },
} as unknown as CatalogApp;
const GMAIL = { ...RESEND, id: "app_gmail", slug: "gmail", name: "Gmail", requirements: [{ name: "gmail", scope: "user", provider: "prv_g", providerName: "Gmail", cardinality: "many", methods: [{ method: "oauth", type: "oauth2", label: "Sign in with Gmail", family: "google" }] }] } as unknown as CatalogApp;

vi.mock("../../lib/connectors", () => ({
  useConnectorCatalog: () => ({ status: "ready", value: { apps: [RESEND, GMAIL] }, at: 0 }),
  useSignInKeys: () => ({ status: "ready", value: { keys: [] }, at: 0 }),
  startSignIn: async (app: CatalogApp, requirement: string, options: unknown) => {
    calls.signIn.push([app.id, requirement, options]);
    return answers.signIn;
  },
  submitSignIn: async (input: { fields: Record<string, string>; check?: boolean }) => {
    calls.submit.push(input);
    return answers.submit.shift();
  },
  saveSignInKey: async (family: string, clientId: string, clientSecret: string) => {
    calls.saved.push([family, clientId, clientSecret]);
    return { ok: true, value: { keys: [] } };
  },
  cancelConnect: async (id: string) => {
    calls.cancelled.push(id);
  },
  pollConnection: async () => ({ ok: true, value: { state: "pending" } }),
  appsLiveUp: () => false,
  onAppsChange: () => () => undefined,
}));
vi.mock("../connection/ui", () => ({ PHONE_INPUT: "" }));

const flows = await import("./useConnectFlow");
const { KeyFormView, SignInKeyView } = await import("./SignInViews");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
async function render(element: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
}
beforeEach(() => {
  calls.signIn = [];
  calls.submit = [];
  calls.saved = [];
  answers.submit = [];
  vi.spyOn(window, "open").mockReturnValue(null);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const type = (element: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
const submit = () => act(async () => ($("key-form") as HTMLFormElement).requestSubmit());

describe("the key form", () => {
  it("shows the app's fields (a secret as a password), checks the key first, says a refusal plainly, and offers Connect anyway when it couldn't check", async () => {
    answers.signIn = { ok: true, value: { kind: "fields", connection: "con_1", method: "apiKey", label: "API key", fields: RESEND.requirements[0]!.methods[0]!.fields, providerName: "Resend", expiresAt: null } };
    await act(async () => flows.startAppConnect(RESEND, "resend"));
    expect(window.open).not.toHaveBeenCalled();
    await render(createElement(KeyFormView, { appId: "app_resend" }));
    const field = document.querySelector<HTMLInputElement>("[data-testid=key-field]")!;
    expect(field.type).toBe("password");
    expect(document.body.textContent).toContain("It stays on this computer. Bots never see it.");
    await submit();
    expect(calls.submit).toEqual([]);
    expect($("field-error")?.textContent).toContain("Paste the api key");

    await type(field, "bad-key");
    answers.submit.push({ ok: false, status: 422, code: "key_rejected", error: "the service didn't accept this key" });
    await submit();
    expect(calls.submit.at(-1)).toMatchObject({ fields: { token: "bad-key" } });
    expect($("key-form-error")?.textContent).toBe("Resend didn't accept this key.");
    expect($("key-form-anyway")).toBeNull();

    answers.submit.push({ ok: false, status: 409, code: "check_failed", error: "couldn't check" });
    await submit();
    expect($("key-form-error")?.textContent).toBe("Couldn't check it with Resend right now.");
    answers.submit.push({ ok: true, value: { account: { id: "acc_1", label: "Resend key" } } });
    await act(async () => $("key-form-anyway")!.click());
    expect(calls.submit.at(-1)?.check).toBe(false);
    expect(flows.readFlow("app_resend")).toMatchObject({ status: "done", account: { label: "Resend key" } });
    expect(document.body.textContent).not.toMatch(/Executor|executor/);
  });
});

describe("the Google sign-in key card", () => {
  it("shows the exact return address from the sign-in that asked, refuses an empty paste, and Save goes on to sign in", async () => {
    answers.signIn = { ok: true, value: { kind: "client-required", connection: "con_g", method: "oauth", family: "google", issuer: "https://accounts.google.com", redirectUri: "http://127.0.0.1:5399/apps/callback", providerName: "Gmail" } };
    await act(async () => flows.startAppConnect(GMAIL, "gmail"));
    expect(flows.readFlow("app_gmail").status).toBe("needs-key");
    await render(createElement(SignInKeyView, { family: "google", appId: "app_gmail" }));
    expect(document.querySelectorAll("[data-testid=sign-in-key-step]").length).toBe(3);
    expect((document.querySelector("[data-testid=sign-in-key-redirect]") as HTMLInputElement).value).toBe("http://127.0.0.1:5399/apps/callback");
    expect($("sign-in-key-console")?.getAttribute("href")).toBe("https://console.cloud.google.com/apis/credentials");
    await act(async () => ($("sign-in-key-save") as HTMLButtonElement).click());
    expect(calls.saved).toEqual([]);
    expect($("sign-in-key-error")?.textContent).toContain("Client ID and Client secret");
    await type(document.querySelector("[data-testid=sign-in-key-client-id]")!, "123.apps.googleusercontent.com");
    await type(document.querySelector("[data-testid=sign-in-key-client-secret]")!, "GOCSPX-x");
    answers.signIn = { ok: true, value: { kind: "redirect", connection: "con_g2", authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?x=1", expiresAt: null, redirectUri: "http://127.0.0.1:5399/apps/callback" } };
    const assign = vi.fn();
    Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign, origin: "http://127.0.0.1:5399" } });
    await act(async () => ($("sign-in-key-save") as HTMLButtonElement).click());
    expect(calls.saved).toEqual([["google", "123.apps.googleusercontent.com", "GOCSPX-x"]]);
    expect(calls.cancelled).toContain("con_g");
    expect(calls.signIn.at(-1)).toEqual(["app_gmail", "gmail", {}]);
    // The popup was blocked here (window.open → null): this tab goes to Google itself.
    expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1");
    expect(flows.readFlow("app_gmail").status).toBe("waiting");
  });

  it("Google's redirect mismatch opens it at step 2 with its line", async () => {
    await render(createElement(SignInKeyView, { family: "google", appId: null, step: 2 }));
    expect($("sign-in-key-mismatch")?.textContent).toBe("Google says this address isn't on your sign-in key. Add it in step 2.");
    expect(document.querySelector("[data-step='2']")?.getAttribute("data-current")).toBe("true");
  });
});
