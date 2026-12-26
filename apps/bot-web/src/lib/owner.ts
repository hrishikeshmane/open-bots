/**
 * `~/lib/owner`: the owner's name (Settings › General › Your name; design-grok-shell §2). The
 * launcher keeps one for the whole install (`GET`/`PUT /v1/owner`), so a paired phone and the
 * computer show the same one; blank is null, and the app then shows the computer's name.
 *
 *   useOwnerName()               { name, status }: read once per launcher, shared by every component
 *   saveOwnerName(name)          PUT it; every subscriber re-renders with the saved value
 *   ownerDisplayName(name, env)  the name, else "You" (the computer is only ever the subtitle)
 *   ownerInitials(name)          up to two letters from the name's words (null: none)
 *
 * The last name the launcher gave is kept per server in this browser, so the app shows the same
 * person from its first frame and while the launcher can't answer (asleep, a refused token).
 */
import { useEffect, useSyncExternalStore } from "react";

import { launcherControlClient, readLauncherControl, useLauncherControl, type LauncherControl } from "../connection/control";
import { onLauncherBack } from "../connection/launcherGate";
import { shortHostLabel } from "./hostLabel";

export type OwnerNameState = { readonly name: string | null; readonly status: "loading" | "ready" | "unavailable" };

const LOADING: OwnerNameState = { name: null, status: "loading" };
const UNAVAILABLE: OwnerNameState = { name: null, status: "unavailable" };

/** `{ [environmentId]: name }`: the launcher's last answer, per server. */
const REMEMBERED_KEY = "openbots:owner-name:v1";

function rememberedNames(): Record<string, string | null> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(REMEMBERED_KEY) ?? "{}") as unknown;
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string | null>) : {};
  } catch {
    return {};
  }
}

const rememberedName = (environmentId: string): string | null => {
  const name = rememberedNames()[environmentId];
  return typeof name === "string" ? name : null;
};

function rememberName(environmentId: string, name: string | null): void {
  try {
    window.localStorage.setItem(REMEMBERED_KEY, JSON.stringify({ ...rememberedNames(), [environmentId]: name }));
  } catch {
    // private mode: the name is read from the launcher each time instead
  }
}

/** One object per remembered name: useSyncExternalStore needs a stable snapshot. */
const loadingStates = new Map<string, OwnerNameState>();
function loadingFor(control: LauncherControl): OwnerNameState {
  const name = rememberedName(control.environmentId);
  if (name === null) return LOADING;
  let loading = loadingStates.get(name);
  if (loading === undefined) loadingStates.set(name, (loading = { name, status: "loading" }));
  return loading;
}

let state: OwnerNameState = LOADING;
/** Whose name `state` is: the launcher control's environment and URL. */
let owner: string | null = null;
let inflight: Promise<void> | null = null;
/** Bumped by every save: a read that started before it never overwrites what was saved. */
let saves = 0;
const listeners = new Set<() => void>();

function set(next: OwnerNameState) {
  state = next;
  for (const listener of listeners) listener();
}

const keyOf = (control: ReturnType<typeof readLauncherControl>) => (control === null ? null : `${control.environmentId} ${control.url}`);

function load(control: ReturnType<typeof readLauncherControl>): Promise<void> {
  const client = launcherControlClient(control);
  const key = keyOf(control);
  if (client === null || key === null || control === null) {
    owner = null;
    set(UNAVAILABLE);
    return Promise.resolve();
  }
  if (owner === key && (inflight !== null || state.status === "ready")) return inflight ?? Promise.resolve();
  if (owner !== key) set(loadingFor(control));
  owner = key;
  const previous = state.name;
  const started = saves;
  const promise = client.owner.get().then((result) => {
    if (owner !== key || saves !== started) return;
    if (result.ok) rememberName(control.environmentId, result.value.name);
    // An older launcher (no route), one that can't be reached or refuses this browser: the name it
    // gave last, else the app falls back to the computer's name.
    set(result.ok ? { name: result.value.name, status: "ready" } : { name: previous, status: "unavailable" });
  });
  inflight = promise.finally(() => {
    inflight = null;
  });
  return inflight;
}

// A read that failed comes back with the launcher.
onLauncherBack(() => {
  if (listeners.size > 0 && state.status === "unavailable") void load(readLauncherControl());
});

/** The owner's name for the active launcher, read once and shared (null: none set, or not known). */
export function useOwnerName(): OwnerNameState {
  const control = useLauncherControl();
  const key = keyOf(control);
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (control === null ? UNAVAILABLE : owner === key ? state : loadingFor(control)),
  );
  useEffect(() => {
    void load(control);
    // control is identified by key.
  }, [key]);
  return current;
}

/** Saves the name (null or blank clears it); every `useOwnerName` shows the launcher's saved value. */
export async function saveOwnerName(name: string | null): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const control = readLauncherControl();
  const client = launcherControlClient(control);
  const key = keyOf(control);
  if (client === null || key === null || control === null) return { ok: false, error: "Connect this browser again with a new link." };
  const result = await client.owner.set(name);
  if (!result.ok) return { ok: false, error: result.error };
  rememberName(control.environmentId, result.value.name);
  saves += 1;
  owner = key;
  set({ name: result.value.name, status: "ready" });
  return { ok: true };
}

/** What the app calls the owner: the name, else the computer's short label ("my-laptop"), else "You". */
export function ownerDisplayName(name: string | null, _environmentLabel?: string | null): string {
  // You are the person, the computer only the subtitle (shell design §6): no name given reads "You", never the host.
  const trimmed = name?.trim() ?? "";
  return trimmed !== "" ? trimmed : "You";
}

/**
 * Up to two letters for the owner's avatar, from the words of the name: one word gives its first
 * two letters ("Ada" → "AD", as `hostInitials` does for a host), more give the first and the
 * last word's first letters ("Ada King Lovelace" → "AL"). Any script's letters count ("Élodie" →
 * "ÉL"); null when the name has none (the caller shows the host's initials instead).
 */
export function ownerInitials(name: string | null | undefined): string | null {
  const words = (name ?? "")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .map((word) => Array.from(word.replace(/[^\p{L}]/gu, "")))
    .filter((letters) => letters.length > 0);
  if (words.length === 0) return null;
  const first = words[0]!;
  const letters = words.length === 1 ? first.slice(0, 2).join("") : `${first[0]}${words[words.length - 1]![0]}`;
  return letters.toUpperCase();
}

/** The longest name, in code points, as the launcher counts it (ownerApi.mjs MAX_OWNER_NAME). */
export const OWNER_NAME_MAX = 60;

/** What the input keeps of what is typed: at most OWNER_NAME_MAX code points (an input's maxLength counts UTF-16 units). */
export function clampOwnerName(value: string): string {
  const points = Array.from(value);
  return points.length <= OWNER_NAME_MAX ? value : points.slice(0, OWNER_NAME_MAX).join("");
}
