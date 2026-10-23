/**
 * The launcher's channels (`GET /v1/channels`) as one live store for the whole app: Settings ›
 * Channels and every Bot chat read the same copy. Each reader says how fresh it needs it
 * (`useChannels(everyMs)`: the pairing step 2 s, the settings list 5 s, a chat 30 s); the store
 * polls at the shortest, re-reads on focus, and stops when nobody reads. A launcher older than
 * channels (404) is asked again only every 5 minutes.
 */
import { isSurfaceView, type ChannelsList, type ChannelSurface, type ChannelView, type ChannelViewOf, type ControlClient, type SlackView, type TelegramView } from "@open-bots/bot-kit/control";
import { useEffect, useSyncExternalStore } from "react";

import { launcherControlClient, useLauncherControl, type LauncherControl } from "../../connection/control";

export interface ChannelsState {
  /** no-control: this browser has no launcher token. unsupported: the launcher predates channels. */
  readonly status: "no-control" | "loading" | "ready" | "unsupported" | "error";
  readonly list: ChannelsList | null;
  readonly error: string | null;
}

const NO_CONTROL: ChannelsState = { status: "no-control", list: null, error: null };
const LOADING: ChannelsState = { status: "loading", list: null, error: null };
const UNSUPPORTED_EVERY_MS = 5 * 60_000;

let state: ChannelsState = LOADING;
let stateKey: string | null = null;
let client: ControlClient | null = null;
const listeners = new Set<() => void>();
const demands = new Map<symbol, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<void> | null = null;

const keyOf = (control: LauncherControl) => `${control.environmentId}\u0000${control.url}\u0000${control.token}`;

function emit(next: ChannelsState): void {
  state = next;
  for (const listener of listeners) listener();
}

/** Points the store at this browser's launcher (a server switch or a new pairing starts over). */
function bind(control: LauncherControl | null): void {
  const key = control === null ? null : keyOf(control);
  if (key === stateKey) return;
  stateKey = key;
  client = launcherControlClient(control);
  emit(control === null ? NO_CONTROL : LOADING);
  if (control !== null) void refreshChannels();
}

/** Reads the list now (one request at a time; a second caller waits for the same answer). */
export function refreshChannels(): Promise<void> {
  if (client === null) return Promise.resolve();
  if (inFlight !== null) return inFlight;
  const asked = client;
  const key = stateKey;
  inFlight = (async () => {
    const result = await asked.channels.list();
    if (stateKey !== key) return;
    if (result.ok) emit({ status: "ready", list: result.value, error: null });
    else if (result.status === 404) emit({ status: "unsupported", list: null, error: "This launcher is older than channels: restart it from a current checkout." });
    // Keep the last list through a blip; say so only when there is none.
    else emit(state.list !== null ? { ...state, error: result.error } : { status: "error", list: null, error: result.error });
  })().finally(() => {
    inFlight = null;
    schedule();
  });
  return inFlight;
}

/** A write answered with the surface's new view: show it at once, in its place (the next read confirms it). */
export function setChannelView(view: ChannelView): void {
  if (state.list === null) return;
  const known = state.list.surfaces.some((surface) => surface.surface === view.surface);
  const surfaces = known ? state.list.surfaces.map((surface) => (surface.surface === view.surface ? view : surface)) : [...state.list.surfaces, view];
  emit({ ...state, status: "ready", list: { ...state.list, surfaces } });
}

/** Slack's (M1 callers). */
export const setSlackView: (view: SlackView) => void = setChannelView;

function schedule(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (demands.size === 0 || client === null) return;
  const every = Math.min(...demands.values());
  timer = setTimeout(() => void refreshChannels(), state.status === "unsupported" ? Math.max(every, UNSUPPORTED_EVERY_MS) : every);
}

function onFocus(): void {
  if (document.visibilityState === "visible" && demands.size > 0) void refreshChannels();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The channels of the active server's launcher, kept at least `everyMs` fresh while mounted (null: read only). */
export function useChannels(everyMs: number | null = 15_000): ChannelsState {
  const control = useLauncherControl();
  // Bound during render's effect, so the first reader of a new launcher starts the read.
  useEffect(() => bind(control), [control]);
  useEffect(() => {
    if (everyMs === null) return;
    const id = Symbol("channels");
    const first = demands.size === 0;
    demands.set(id, everyMs);
    if (first) {
      window.addEventListener("focus", onFocus);
      document.addEventListener("visibilitychange", onFocus);
    }
    schedule();
    return () => {
      demands.delete(id);
      if (demands.size === 0) {
        window.removeEventListener("focus", onFocus);
        document.removeEventListener("visibilitychange", onFocus);
      }
      schedule();
    };
  }, [everyMs]);
  return useSyncExternalStore(subscribe, () => (control === null ? NO_CONTROL : stateKey === keyOf(control) ? state : LOADING), () => NO_CONTROL);
}

/** One surface's view, or null (not known yet, an older launcher without it, or no launcher). */
export function surfaceOf<S extends ChannelSurface>(channels: ChannelsState, surface: S): ChannelViewOf<S> | null {
  return channels.list?.surfaces.find((view): view is ChannelViewOf<S> => isSurfaceView(view, surface)) ?? null;
}

/** The Slack surface, or null (not known yet, or no launcher). */
export function slackOf(channels: ChannelsState): SlackView | null {
  return surfaceOf(channels, "slack");
}

/** The Telegram surface, or null (not known yet, a launcher before M2, or no launcher). */
export function telegramOf(channels: ChannelsState): TelegramView | null {
  return surfaceOf(channels, "telegram");
}

/**
 * The channels a Bot's DM is bound to, for the roster's surface marks (docs/hld/channels.md §5.2):
 * each surface that is connected, on and talking to this Bot, in surface order. Never from a chat's text.
 */
export function boundSurfacesOf(channels: ChannelsState, slug: string): ReadonlyArray<ChannelSurface> {
  return (channels.list?.surfaces ?? []).filter((view) => view.connected && view.enabled && view.bot !== null && !view.bot.gone && view.bot.botId === slug).map((view) => view.surface);
}
