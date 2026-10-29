/**
 * `~/lib/owner`: the owner's name (Settings › General › Your name; design-grok-shell §2). The
 * launcher keeps one for the whole install (`GET`/`PUT /v1/owner`), so a paired phone and the
 * computer show the same one; blank is null, and the app then shows the computer's name.
 *
 *   useOwnerName()               { name, status }: read once per launcher, shared by every component
 *   saveOwnerName(name)          PUT it; every subscriber re-renders with the saved value
 *   ownerDisplayName(name, env)  the name, else the short environment label
 *   ownerInitials(name)          up to two letters from the name's words (null: none)
 */
import { useEffect, useSyncExternalStore } from "react";

import { launcherControlClient, readLauncherControl, useLauncherControl } from "../connection/control";
import { shortHostLabel } from "../features/connection/health";

export type OwnerNameState = { readonly name: string | null; readonly status: "loading" | "ready" | "unavailable" };

const LOADING: OwnerNameState = { name: null, status: "loading" };
const UNAVAILABLE: OwnerNameState = { name: null, status: "unavailable" };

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
  if (client === null || key === null) {
    owner = null;
    set(UNAVAILABLE);
    return Promise.resolve();
  }
  if (owner === key && (inflight !== null || state.status === "ready")) return inflight ?? Promise.resolve();
  if (owner !== key) set(LOADING);
  owner = key;
  const previous = state.name;
  const started = saves;
  const promise = client.owner.get().then((result) => {
    if (owner !== key || saves !== started) return;
    // An older launcher (no route) or one that can't be reached: the app falls back to the computer's name.
    set(result.ok ? { name: result.value.name, status: "ready" } : { name: previous, status: "unavailable" });
  });
  inflight = promise.finally(() => {
    inflight = null;
  });
  return inflight;
}

/** The owner's name for the active launcher, read once and shared (null: none set, or not known). */
export function useOwnerName(): OwnerNameState {
  const control = useLauncherControl();
  const key = keyOf(control);
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (key === null ? UNAVAILABLE : owner === key ? state : LOADING),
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
  if (client === null || key === null) return { ok: false, error: "This browser has no launcher token: pair with a link from the pair command." };
  const result = await client.owner.set(name);
  if (!result.ok) return { ok: false, error: result.error };
  saves += 1;
  owner = key;
  set({ name: result.value.name, status: "ready" });
  return { ok: true };
}

/** What the app calls the owner: the name, else the computer's short label ("my-laptop"), else "You". */
export function ownerDisplayName(name: string | null, environmentLabel: string | null | undefined): string {
  const trimmed = name?.trim() ?? "";
  if (trimmed !== "") return trimmed;
  const label = shortHostLabel(environmentLabel?.trim() ?? "");
  return label !== "" ? label : "You";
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
