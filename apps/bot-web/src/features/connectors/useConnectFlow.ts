/**
 * Signing in to an app, inside OpenBots (docs/design/apps-v2.md §2). Per app id, outside any row,
 * so a card that remounts (the grid re-sorts once it is connected) keeps its state:
 *
 *   starting   the click opened a 520×680 popup ("Opening Google…") while the launcher starts it
 *   waiting    the popup is at the service's page; it comes back to /apps/callback (our page), which
 *              finishes the sign-in and tells every tab over BroadcastChannel("openbots:apps").
 *              The live feed and a poll of the connection are the fallbacks; 10 minutes, then
 *              "Sign-in timed out."
 *   fields     a key or credentials: the dialog's key form (its fields from the app)
 *   needs-key  Google's (or Microsoft's) sign-in key comes first: the guided card (§2.2)
 *   done       connected (shown once you're back on this page: `seen`)
 *   failed     the plain line (§4), quiet for a cancel; Executor's words only in Diagnostics
 *
 * A blocked popup sends this tab itself to the service; the return page brings it back to
 * `/apps?app=<id>` (`openbots.apps.return` in sessionStorage). A phone can't sign in (the service
 * would return to the computer's address): "Sign in from your computer."
 */
import { signInErrorLine, type ErrorLine } from "@open-bots/bot-kit/connectors";
import type { CatalogApp, SignInField } from "@open-bots/bot-kit/control";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { appsLiveUp, cancelConnect, onAppsChange, pollConnection, startSignIn, submitSignIn } from "../../lib/connectors";
import { openConnectApps, pushView } from "./dialogStore";

export type ConnectFlow =
  | { readonly status: "idle" }
  | { readonly status: "starting" }
  | { readonly status: "waiting"; readonly connection: string; readonly authorizationUrl: string; readonly expiresAt: number }
  | { readonly status: "fields"; readonly connection: string; readonly method: string; readonly label: string; readonly fields: ReadonlyArray<SignInField>; readonly providerName: string; readonly requirement: string; readonly account: string | null }
  | { readonly status: "needs-key"; readonly connection: string; readonly method: string; readonly family: "google" | "microsoft" | null; readonly redirectUri: string; readonly providerName: string; readonly requirement: string; readonly account: string | null; readonly mismatch?: boolean }
  | { readonly status: "done"; readonly account: { readonly id: string; readonly label: string } | null; readonly seen: boolean }
  | { readonly status: "failed"; readonly code: string | undefined; readonly error: string; readonly quiet: boolean; readonly action: ErrorLine["action"] | undefined; readonly raw: string | undefined };

export const SIGN_IN_CHANNEL = "openbots:apps";
export const RETURN_KEY = "openbots.apps.return";
/** A sign-in lasts 10 minutes (Executor's own limit on an authorization). */
const SIGN_IN_MS = 10 * 60_000;
const POLL_MS = 3_000;
const POLL_LIVE_MS = 9_000;
/** How long "Connected as …" stays once seen. */
const DONE_MS = 8_000;
const IDLE: ConnectFlow = { status: "idle" };

const flows = new Map<string, ConnectFlow>();
const popups = new Map<string, Window | null>();
/** What each flow signs in to: its app's name and provider (for its plain lines). */
const names = new Map<string, { readonly app: string; readonly provider: string }>();
const cancelRequested = new Set<string>();
const listeners = new Set<() => void>();

const pageVisible = () => typeof document === "undefined" || document.visibilityState === "visible";

function setAppFlow(key: string, next: ConnectFlow) {
  flows.set(key, next);
  for (const listener of listeners) listener();
  if (next.status === "done" && next.seen) {
    setTimeout(() => {
      if (flows.get(key) === next) setAppFlow(key, IDLE);
    }, DONE_MS);
  }
}

export const readFlow = (appId: string): ConnectFlow => flows.get(appId) ?? IDLE;

const failedWith = (key: string, code: string | undefined, raw?: string): Extract<ConnectFlow, { readonly status: "failed" }> => {
  const who = names.get(key) ?? { app: "This app", provider: "" };
  const line = signInErrorLine(code, { app: who.app, provider: who.provider });
  return { status: "failed", code, error: line.line, quiet: line.quiet === true, action: line.action, raw };
};

/** Our return page closes its window itself after its moment (1.5 s); one still open a while later goes. */
const closePopupSoon = (key: string) => {
  const popup = popups.get(key);
  window.setTimeout(() => {
    if (popups.get(key) === popup) closePopup(key);
  }, 4_000);
};

const closePopup = (key: string) => {
  try {
    popups.get(key)?.close();
  } catch {
    // another origin's window: it closes itself
  }
  popups.delete(key);
};

// Back from the service's page: finished flows nobody has seen show now.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!pageVisible()) return;
    for (const [key, flow] of flows) if (flow.status === "done" && !flow.seen) setAppFlow(key, { ...flow, seen: true });
  });
}

/** Our return page (any tab, the popup) says how a sign-in ended. */
export type SignInMessage = { readonly type: "signed-in"; readonly app: string; readonly account: { readonly id: string; readonly label: string } } | { readonly type: "sign-in-failed"; readonly app: string | null; readonly code: string | undefined; readonly raw?: string };

if (typeof BroadcastChannel !== "undefined") {
  const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
  channel.onmessage = (event: MessageEvent<SignInMessage>) => {
    const message = event.data;
    if (message === null || typeof message !== "object" || typeof message.app !== "string") return;
    const flow = flows.get(message.app);
    if (flow?.status !== "waiting" && flow?.status !== "starting") return;
    closePopupSoon(message.app);
    if (message.type === "signed-in") setAppFlow(message.app, { status: "done", account: message.account, seen: pageVisible() });
    else if (message.code === "redirect_mismatch" && names.get(message.app)?.provider.toLowerCase().includes("google")) setAppFlow(message.app, failedWith(message.app, "redirect_mismatch", message.raw));
    else setAppFlow(message.app, failedWith(message.app, message.code, message.raw));
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Back to idle (its account disconnected: no stale "Connected as …"). */
export function resetConnectFlow(app: Pick<CatalogApp, "id">) {
  if (flows.has(app.id)) setAppFlow(app.id, IDLE);
}

/** The popup, opened during the click (a popup blocker lets only that through), saying where it goes. */
export function openSignInPopup(providerName: string): Window | null {
  if (typeof window === "undefined") return null;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - 520) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - 680) / 2));
  const popup = window.open("", "_blank", `popup,width=520,height=680,left=${left},top=${top}`);
  if (popup === null) return null;
  try {
    popup.document.title = `Opening ${providerName}…`;
    popup.document.body.style.cssText = "margin:0;display:grid;place-items:center;height:100vh;font:15px system-ui,sans-serif;color:#666";
    popup.document.body.textContent = `Opening ${providerName}…`;
  } catch {
    // nothing to write into: it still goes on
  }
  popup.opener = null;
  return popup;
}

/**
 * Starts signing in to `app`'s requirement (outside a row: a one-tap Connect goes on here once the
 * app is added). `popup`: one the click already opened (`openSignInPopup`); else one is opened now.
 * `method`: a key instead of the browser; `account`: that account, again.
 */
export async function startAppConnect(app: CatalogApp, requirement: string, options: { readonly method?: string; readonly account?: string; readonly popup?: Window | null } = {}): Promise<void> {
  const key = app.id;
  const req = app.requirements.find((candidate) => candidate.name === requirement);
  const provider = req?.providerName ?? app.name;
  names.set(key, { app: app.name, provider });
  const method = options.method === undefined ? null : (req?.methods.find((candidate) => candidate.method === options.method) ?? null);
  // A key form needs no window; a browser sign-in opens it now, during the click.
  const wantsWindow = method === null ? (req?.methods ?? []).some((candidate) => candidate.type === "oauth2" && candidate.grant !== "client_credentials") : method.type === "oauth2";
  const popup = options.popup !== undefined ? options.popup : wantsWindow ? openSignInPopup(provider) : null;
  popups.set(key, popup);
  cancelRequested.delete(key);
  setAppFlow(key, { status: "starting" });
  const result = await startSignIn(app, requirement, { ...(options.method ? { method: options.method } : {}), ...(options.account ? { account: options.account } : {}) });
  if (result.ok && cancelRequested.delete(key)) {
    closePopup(key);
    await cancelConnect(result.value.connection);
    return;
  }
  if (!result.ok) {
    closePopup(key);
    setAppFlow(key, failedWith(key, result.code, result.raw));
    return;
  }
  const value = result.value;
  switch (value.kind) {
    case "completed":
      closePopup(key);
      setAppFlow(key, { status: "done", account: value.account, seen: pageVisible() });
      return;
    case "fields":
      closePopup(key);
      setAppFlow(key, { status: "fields", connection: value.connection, method: value.method, label: value.label, fields: value.fields, providerName: value.providerName, requirement, account: options.account ?? null });
      showView({ kind: "key", appId: key });
      return;
    case "client-required":
      closePopup(key);
      setAppFlow(key, { status: "needs-key", connection: value.connection, method: value.method, family: value.family, redirectUri: value.redirectUri, providerName: value.providerName, requirement, account: options.account ?? null });
      if (value.family !== null) showView({ kind: "sign-in-key", family: value.family, appId: key });
      else setAppFlow(key, failedWith(key, "client_required"));
      return;
    case "redirect": {
      const live = popups.get(key) ?? null;
      if (live !== null && !live.closed) {
        live.location.href = value.authorizationUrl;
      } else {
        // The popup was blocked: this tab goes, and our return page brings it back here.
        try {
          window.sessionStorage.setItem(RETURN_KEY, JSON.stringify({ app: key, path: `/apps?app=${encodeURIComponent(key)}` }));
        } catch {
          // private mode: the return page offers Back to OpenBots
        }
        window.location.assign(value.authorizationUrl);
      }
      const expires = value.expiresAt ? Math.min(Date.parse(value.expiresAt), Date.now() + SIGN_IN_MS) : Date.now() + SIGN_IN_MS;
      setAppFlow(key, { status: "waiting", connection: value.connection, authorizationUrl: value.authorizationUrl, expiresAt: Number.isFinite(expires) ? expires : Date.now() + SIGN_IN_MS });
      return;
    }
  }
}

/** A view of Connect apps for a flow that needs one (opened over the page when no dialog or page shows). */
function showView(view: Parameters<typeof pushView>[0]) {
  openConnectApps(view);
}

/** The key form's Connect: checked with the service first (`check: false`: Connect anyway). */
export async function submitAppKey(app: CatalogApp, values: Readonly<Record<string, string>>, { check = true }: { readonly check?: boolean } = {}): Promise<ConnectFlow> {
  const flow = flows.get(app.id);
  if (flow?.status !== "fields") return flow ?? IDLE;
  const result = await submitSignIn({ appName: app.name, connection: flow.connection, method: flow.method, fields: values, check });
  if (result.ok) {
    const done: ConnectFlow = { status: "done", account: result.value.account, seen: true };
    setAppFlow(app.id, done);
    return done;
  }
  // The form stays: the key refused or not checked is said under it, the fields kept.
  const who = names.get(app.id) ?? { app: app.name, provider: flow.providerName };
  return { ...failedWith(app.id, result.code, result.raw), error: signInErrorLine(result.code, { app: who.app, provider: who.provider }).line };
}

export function useConnectFlow(app: CatalogApp | null, requirement: string | null) {
  const key = app?.id ?? "";
  const flow = useSyncExternalStore(
    subscribe,
    () => flows.get(key) ?? IDLE,
    () => IDLE,
  );

  // While the service's page is open: the return page's message, the live feed, a poll; then the time limit.
  const waiting = flow.status === "waiting" ? flow : null;
  useEffect(() => {
    if (waiting === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (stopped) return;
      const current = flows.get(key);
      if (current?.status !== "waiting" || current.connection !== waiting.connection) return;
      if (Date.now() > waiting.expiresAt) {
        closePopup(key);
        void cancelConnect(waiting.connection);
        return setAppFlow(key, failedWith(key, "timeout"));
      }
      const result = await pollConnection(waiting.connection);
      if (stopped) return;
      const again = flows.get(key);
      if (again?.status !== "waiting" || again.connection !== waiting.connection) return;
      if (result.ok) {
        const state = result.value.state;
        if (state === "completed") {
          closePopupSoon(key);
          return setAppFlow(key, { status: "done", account: result.value.account ?? null, seen: pageVisible() });
        }
        if (state === "expired") return setAppFlow(key, failedWith(key, "timeout"));
        if (state === "cancelled") return setAppFlow(key, IDLE);
        if (result.value.failure) return setAppFlow(key, failedWith(key, failureCode(result.value.failure)));
      }
      timer = setTimeout(() => void tick(), appsLiveUp() ? POLL_LIVE_MS : POLL_MS);
    };
    timer = setTimeout(() => void tick(), 1_500);
    const off = onAppsChange(() => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => void tick(), 200);
    });
    return () => {
      stopped = true;
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [key, waiting]);

  const start = useCallback(
    async (options: { readonly method?: string; readonly account?: string } = {}) => {
      if (app === null || requirement === null) return;
      await startAppConnect(app, requirement, options);
    },
    [app, requirement],
  );

  const cancel = useCallback(async () => {
    const current = flows.get(key) ?? IDLE;
    if (current.status === "starting") cancelRequested.add(key);
    if (current.status === "waiting" || current.status === "fields" || current.status === "needs-key") await cancelConnect(current.connection);
    closePopup(key);
    setAppFlow(key, IDLE);
  }, [key]);

  /** Show window: the popup again (focused), or the service's page in a new one. */
  const showWindow = useCallback(() => {
    const current = flows.get(key);
    if (current?.status !== "waiting") return;
    const popup = popups.get(key);
    if (popup && !popup.closed) return popup.focus();
    const again = openSignInPopup(names.get(key)?.provider ?? "the sign-in");
    if (again) {
      again.location.href = current.authorizationUrl;
      popups.set(key, again);
    }
  }, [key]);

  const reset = useCallback(() => setAppFlow(key, IDLE), [key]);
  return { flow, start, cancel, reset, showWindow };
}

/** A failed sign-in Executor recorded on the connection (its `_tag`), as a code. */
function failureCode(tag: string): string {
  if (/Denied|Cancel/i.test(tag)) return "cancelled";
  if (/Expired/i.test(tag)) return "timeout";
  return "failed";
}

/** Marks a flow failed or done from outside (the key card's save failing, a chat card's own path). */
export function setFlowFailed(appId: string, code: string | undefined, raw?: string) {
  setAppFlow(appId, failedWith(appId, code, raw));
}
