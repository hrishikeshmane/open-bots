/**
 * The morning brief and check-ins (docs/design/proactive.md) as bot-web reads and changes them:
 * the launcher's `GET/PUT /v1/proactive`. One shared value per tab, read on first use and after
 * every write, and again once the launcher is back when it couldn't answer; Settings (S5) and the
 * first-run offer both use it.
 */
import type { ProactiveView } from "@open-bots/bot-kit/proactive";
import { useEffect, useSyncExternalStore } from "react";

import { launcherControlClient } from "../connection/control";
import { onLauncherBack } from "../connection/launcherGate";
import { errorSentence } from "./errorSentence";

export type ProactiveState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly view: ProactiveView }
  | { readonly status: "error"; readonly error: string };

let state: ProactiveState = { status: "loading" };
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const set = (next: ProactiveState) => {
  state = next;
  for (const listener of listeners) listener();
};

function read(): Promise<void> {
  reading ??= (async () => {
    const client = launcherControlClient();
    if (client === null) return set({ status: "error", error: "Connect this browser again with a new link." });
    const result = await client.proactive();
    set(result.ok ? { status: "ready", view: result.value } : { status: "error", error: result.error });
  })().finally(() => {
    reading = null;
  });
  return reading;
}

onLauncherBack(() => {
  if (state.status === "error" && listeners.size > 0) void read();
});

export function useProactive(): ProactiveState {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the launcher once per tab on first use
  useEffect(() => {
    if (state.status !== "ready") void read();
  }, []);
  return value;
}

/** Turns the brief and/or check-ins on or off. `{ ok: false, error }` says why in one sentence. */
export async function saveProactive(patch: { readonly brief?: boolean; readonly checkIns?: boolean; readonly checkInHours?: 1 | 2 | 4 }): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const client = launcherControlClient();
  if (client === null) return { ok: false, error: "Connect this browser again with a new link." };
  const result = await client.putProactive(patch);
  if (!result.ok) return { ok: false, error: errorSentence(result.error) };
  set({ status: "ready", view: result.value });
  return { ok: true };
}
