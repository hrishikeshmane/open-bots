/**
 * The connect flow for one app: ask the launcher for Executor's one-use connect link, open it in a
 * new tab (Executor's own sign-in page: open-bots never sees the password or token), then poll
 * until the connection completes, expires or is cancelled. The tab is opened during the click
 * (popup blockers) and pointed at the link once it arrives. A connect that continues after apps
 * were set up (one tap: `startAppConnect` after `ensureAppsOn`) may have no click left to open a
 * tab with: the row then offers the sign-in page as a link (`tabOpened: false`).
 *
 * The flow is kept per app id, outside the row (B3): once connected, the refreshed catalog moves
 * the app from "Not connected" to "Connected", which remounts its row, and the new row still shows
 * "Connected as …". A finished flow goes back to idle after a few seconds (no replay on a later
 * visit), and on Disconnect (`resetConnectFlow`).
 *
 * The connection usually completes while you are still in Executor's tab, so a finished flow
 * waits to be `seen` (this page visible) before it shows and its few seconds start: the moment
 * plays when you are back, not in a hidden tab.
 */
import type { CatalogApp, ConnectionState } from "@open-bots/bot-kit/control";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { cancelConnect, pollConnection, startConnect } from "../../lib/connectors";

export type ConnectFlow =
  | { readonly status: "idle" }
  | { readonly status: "starting" }
  | { readonly status: "waiting"; readonly connection: string; readonly url: string | null; readonly expiresAt: string | null; readonly tabOpened: boolean }
  | { readonly status: "done"; readonly account: ConnectionState["account"] | null; readonly seen: boolean }
  | { readonly status: "failed"; readonly error: string };

const POLL_MS = 2_000;
/** How long "Connected as …" stays once seen. */
const DONE_MS = 8_000;
const IDLE: ConnectFlow = { status: "idle" };

const flows = new Map<string, ConnectFlow>();
/**
 * The last sign-in failure the app runtime recorded for an app (`OAuthSetupFailed` when its sign-in
 * page said "Callback URL not valid"), kept past a Cancel so the tile can say what to do; cleared
 * once a connect completes.
 */
const failures = new Map<string, string>();
const tabs = new Map<string, Window | null>();
/** Cancel pressed while the link was still being made: cancel that connection once it exists. */
const cancelRequested = new Set<string>();
const listeners = new Set<() => void>();

const pageVisible = () => typeof document === "undefined" || document.visibilityState === "visible";

function setAppFlow(key: string, next: ConnectFlow) {
  flows.set(key, next);
  if (next.status === "done") failures.delete(key);
  for (const listener of listeners) listener();
  if (next.status === "done" && next.seen) {
    setTimeout(() => {
      if (flows.get(key) === next) setAppFlow(key, IDLE);
    }, DONE_MS);
  }
}

// Back from Executor's tab: the finished flows nobody has seen yet show now.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!pageVisible()) return;
    for (const [key, flow] of flows) if (flow.status === "done" && !flow.seen) setAppFlow(key, { ...flow, seen: true });
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Back to idle (e.g. after its account was disconnected: no stale "Connected as …"). */
export function resetConnectFlow(app: Pick<CatalogApp, "id">) {
  if (flows.has(app.id)) setAppFlow(app.id, IDLE);
}

/**
 * Starts the connect flow for `app` (outside a row: the one-tap Connect continues here once apps
 * are set up and the app is added). Opens the tab now, while a click may still count.
 */
export async function startAppConnect(app: CatalogApp, requirement: string): Promise<void> {
  const key = app.id;
  // Opened now, while the click still counts as a user gesture; pointed at the link below.
  const opened = typeof window === "undefined" ? null : window.open("about:blank", "_blank");
  if (opened) opened.opener = null;
  tabs.set(key, opened);
  cancelRequested.delete(key);
  setAppFlow(key, { status: "starting" });
  const result = await startConnect(app, requirement);
  if (result.ok && cancelRequested.delete(key)) {
    // Cancelled before the link arrived: don't leave it pending.
    opened?.close();
    await cancelConnect(result.value.connection);
    return;
  }
  if (!result.ok) {
    opened?.close();
    setAppFlow(key, { status: "failed", error: result.error });
    return;
  }
  if (result.value.url === null) opened?.close();
  else if (opened) opened.location.href = result.value.url;
  setAppFlow(key, { status: "waiting", connection: result.value.connection, url: result.value.url, expiresAt: result.value.expiresAt, tabOpened: opened !== null });
}

export function useConnectFlow(app: CatalogApp | null, requirement: string | null) {
  const key = app?.id ?? "";
  const flow = useSyncExternalStore(
    subscribe,
    () => flows.get(key) ?? IDLE,
    () => IDLE,
  );
  const failure = useSyncExternalStore(
    subscribe,
    () => failures.get(key) ?? null,
    () => null,
  );

  // Polls while this app's flow waits; a row that unmounts stops, the remounted one resumes.
  const waiting = flow.status === "waiting" ? flow.connection : null;
  useEffect(() => {
    if (waiting === null) return;
    let stopped = false;
    const tick = async () => {
      const result = await pollConnection(waiting);
      if (stopped) return;
      const current = flows.get(key);
      if (current?.status !== "waiting" || current.connection !== waiting) return;
      if (!result.ok) return setAppFlow(key, { status: "failed", error: result.error });
      // A failed attempt leaves the connection pending with the runtime's error tag: remember it.
      if (result.value.failure && failures.get(key) !== result.value.failure) {
        failures.set(key, result.value.failure);
        for (const listener of listeners) listener();
      }
      const state = result.value.state;
      if (state === "completed") setAppFlow(key, { status: "done", account: result.value.account ?? null, seen: pageVisible() });
      else if (state === "expired") setAppFlow(key, { status: "failed", error: "The connect link expired (30 minutes). Start again." });
      else if (state === "cancelled") setAppFlow(key, IDLE);
      else timer = setTimeout(() => void tick(), POLL_MS);
    };
    let timer = setTimeout(() => void tick(), 600);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [key, waiting]);

  const start = useCallback(async () => {
    if (app === null || requirement === null) return;
    await startAppConnect(app, requirement);
  }, [app, requirement]);

  const cancel = useCallback(async () => {
    if (flow.status === "starting") cancelRequested.add(key);
    if (flow.status === "waiting") await cancelConnect(flow.connection);
    tabs.get(key)?.close();
    tabs.delete(key);
    setAppFlow(key, IDLE);
  }, [flow, key]);

  const reset = useCallback(() => setAppFlow(key, IDLE), [key]);
  return { flow, failure, start, cancel, reset };
}
