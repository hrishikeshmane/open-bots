/**
 * `~/lib/push`: push notifications through ntfy, sent by the launcher (never by this browser or a
 * Bot). Everything goes through the control API (`@open-bots/bot-kit/control`); the access token
 * is write-only from here (the launcher answers `tokenSet`, never the value).
 *
 *   usePush()                 the launcher's NotificationsInfo for the active server (cached, shared)
 *   savePush(patch)           PUT a patch; writes run one after another, so two quick toggles
 *                             never overwrite each other
 *   setBotPush(slug, on)      mute or unmute one Bot (computed from the newest state at write time)
 *   sendTestPush()            one test push with the saved config
 *
 * Per-Bot choices live in the launcher (FOUNDATION.md §13): it is the only thing that can see them
 * while every tab is closed. Mutes made with the old in-browser switch (removed, research 18 bug 1)
 * are copied into its `mutedBots` once per server, the first time this browser reads it.
 */
import { legacyBrowserMutes, withBotPush, withMutedBots, type NotificationsInfo, type PushConfigInput, type PushTestResult } from "@open-bots/bot-kit/notify";
import { PREFS_KEY } from "@open-bots/bot-kit/prefs";
import type { ControlClient } from "@open-bots/bot-kit/control";
import { useEffect, useSyncExternalStore } from "react";

import { launcherControlClient, readLauncherControl, useLauncherControl } from "../connection/control";

export type PushState =
  | { readonly status: "no-control" }
  | { readonly status: "loading"; readonly value: NotificationsInfo | null }
  | { readonly status: "ready"; readonly value: NotificationsInfo }
  | { readonly status: "error"; readonly value: NotificationsInfo | null; readonly error: string; readonly httpStatus: number };

export type PushResult<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string; readonly status: number; readonly code?: string; readonly reason?: string };

const NO_CONTROL: PushState = { status: "no-control" };
const LOADING: PushState = { status: "loading", value: null };
const REFRESH_MS = 30_000;

let state: PushState = LOADING;
let owner: string | null = null;
let loadedAt = 0;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: PushState) {
  state = next;
  for (const listener of listeners) listener();
}

const ownerOf = (control: ReturnType<typeof readLauncherControl>) => (control === null ? null : `${control.environmentId} ${control.url}`);
const valueOf = (current: PushState) => ("value" in current ? current.value : null);

function load(control: ReturnType<typeof readLauncherControl>): Promise<void> {
  const client = launcherControlClient(control);
  const key = ownerOf(control);
  if (client === null || key === null) {
    owner = null;
    set(NO_CONTROL);
    return Promise.resolve();
  }
  if (inflight !== null && owner === key) return inflight;
  if (owner !== key) set(LOADING);
  owner = key;
  const previous = valueOf(state);
  const promise = client.notifications().then((result) => {
    if (owner !== key) return;
    loadedAt = Date.now();
    set(result.ok ? { status: "ready", value: result.value } : { status: "error", value: previous, error: result.error, httpStatus: result.status });
    if (result.ok && control !== null) moveBrowserMutes(control.environmentId, result.value);
  });
  inflight = promise.finally(() => {
    inflight = null;
  });
  return inflight;
}

const MOVED_KEY = "openbots.browser-mutes-moved.v1";

/**
 * The Bots muted with the old in-browser switch (stored prefs `bots`, no longer read), added once
 * per server to the launcher's `mutedBots`, so the user's choice is kept. Marked done only once
 * the launcher took them (or there were none).
 */
function moveBrowserMutes(environmentId: string, info: NotificationsInfo): void {
  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return;
  }
  const done = (() => {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(MOVED_KEY) ?? "[]");
      return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
    } catch {
      return [];
    }
  })();
  if (done.includes(environmentId)) return;
  const mark = () => {
    try {
      storage.setItem(MOVED_KEY, JSON.stringify([...done, environmentId].slice(-50)));
    } catch {
      // Storage refused: it is tried again next time (adding mutes twice changes nothing).
    }
  };
  let stored: unknown = null;
  try {
    stored = JSON.parse(storage.getItem(PREFS_KEY) ?? "null");
  } catch {
    stored = null;
  }
  const mutedBots = withMutedBots(info.config, legacyBrowserMutes(stored, environmentId));
  if (mutedBots === null) {
    mark();
    return;
  }
  void savePush({ mutedBots }).then((saved) => {
    if (saved.ok) mark();
  });
}

/** Re-reads the launcher's state (after a write elsewhere, or a retry). */
export const refreshPush = (): Promise<void> => load(readLauncherControl());

/** The launcher's push state for the active server, loaded on mount and every 30 s while shown. */
export function usePush(): PushState {
  const control = useLauncherControl();
  const key = ownerOf(control);
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (key === null ? NO_CONTROL : owner === key ? state : LOADING),
  );
  useEffect(() => {
    if (owner !== key || state.status !== "ready" || Date.now() - loadedAt > REFRESH_MS / 2) void load(control);
    const timer = setInterval(() => void load(control), REFRESH_MS);
    return () => clearInterval(timer);
    // control is identified by key.
  }, [key]);
  return current;
}

const missing = { ok: false, status: 0, error: "This browser has no launcher token: pair with a link from the pair command." } as const;

/** One write at a time, in order. */
let queue: Promise<unknown> = Promise.resolve();
function serialized<A>(task: () => Promise<A>): Promise<A> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

function write(client: ControlClient, patch: PushConfigInput): Promise<PushResult<NotificationsInfo & { readonly warning: string | null }>> {
  return client.saveNotifications(patch).then((result) => {
    if (!result.ok) return { ok: false, error: result.error, status: result.status, ...(result.code ? { code: result.code } : {}), ...(result.reason ? { reason: result.reason } : {}) };
    loadedAt = Date.now();
    set({ status: "ready", value: result.value });
    return { ok: true, value: result.value };
  });
}

/** Saves a patch (absent fields stay). `token: null` removes the saved token. */
export function savePush(patch: PushConfigInput): Promise<PushResult<NotificationsInfo & { readonly warning: string | null }>> {
  return serialized((): Promise<PushResult<NotificationsInfo & { readonly warning: string | null }>> => {
    const client = launcherControlClient();
    return client === null ? Promise.resolve(missing) : write(client, patch);
  });
}

/** Mutes (`on: false`) or unmutes one Bot's pushes, from the newest known state. */
export function setBotPush(slug: string, on: boolean): Promise<PushResult<NotificationsInfo>> {
  return serialized(async (): Promise<PushResult<NotificationsInfo>> => {
    const client = launcherControlClient();
    if (client === null) return missing;
    let current = valueOf(state);
    if (current === null) {
      const read = await client.notifications();
      if (!read.ok) return { ok: false, error: read.error, status: read.status };
      current = read.value;
    }
    return write(client, { mutedBots: withBotPush(current.config, slug, on) });
  });
}

export async function sendTestPush(): Promise<PushResult<PushTestResult>> {
  const client = launcherControlClient();
  if (client === null) return missing;
  const result = await client.testNotification();
  void refreshPush();
  return result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error, status: result.status, ...(result.code ? { code: result.code } : {}), ...(result.reason ? { reason: result.reason } : {}) };
}
