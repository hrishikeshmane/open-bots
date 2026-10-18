/**
 * React hooks over the adapter's atoms. bot-web v1 talks to one *active*
 * environment (T3 server) at a time: the one the user picked, else the first
 * enabled saved server. Everything returned is an adapter plain type.
 */
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ServerConnectionView,
  ServerInfo,
  ServerView,
  ShellView,
} from "@open-bots/t3-adapter";
import { reservedServerReason } from "@open-bots/t3-adapter";
import { useEffect, useSyncExternalStore } from "react";

import { runCommand } from "../lib/commands";
import { t3 } from "./client";

export type SavedEnvironment = ServerView;

export function useSavedEnvironments(): { readonly isReady: boolean; readonly environments: ReadonlyArray<SavedEnvironment> } {
  const state = useAtomValue(t3.servers.listAtom);
  return { isReady: state.isReady, environments: state.servers };
}

const ACTIVE_KEY = "openbots:active-environment";
const activeListeners = new Set<() => void>();

function readActivePreference(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

/** The server the user picked last (outside React); null when none is stored. */
export function readActiveEnvironmentPreference(): string | null {
  return readActivePreference();
}

/** Notifies when the active server changes. */
export function subscribeActiveEnvironment(listener: () => void): () => void {
  activeListeners.add(listener);
  return () => activeListeners.delete(listener);
}

export function setActiveEnvironment(environmentId: EnvironmentId | null): void {
  try {
    if (environmentId === null) window.localStorage.removeItem(ACTIVE_KEY);
    else window.localStorage.setItem(ACTIVE_KEY, environmentId);
  } catch {
    // ignore
  }
  for (const listener of activeListeners) listener();
}

/** The environment feature code should read from, or null when none is saved. */
/**
 * Servers saved before the port rule covered every host (e.g. `<fqdn>:3773`) are switched off
 * here, once, and never chosen as active: open-bots never connects to 3773/3774 on any host.
 */
const disabledReserved = new Set<string>();
function useReservedServerGuard(environments: ReadonlyArray<SavedEnvironment>): void {
  const reserved = environments
    .filter((environment) => environment.enabled && reservedServerReason(environment.httpBaseUrl) !== null)
    .map((environment) => environment.environmentId);
  const key = reserved.join(" ");
  useEffect(() => {
    for (const environmentId of key ? key.split(" ") : []) {
      if (disabledReserved.has(environmentId)) continue;
      disabledReserved.add(environmentId);
      void runCommand(t3.servers.setEnabled, { environmentId: environmentId as EnvironmentId, enabled: false });
    }
  }, [key]);
}

export function useActiveEnvironment(): SavedEnvironment | null {
  const { environments } = useSavedEnvironments();
  useReservedServerGuard(environments);
  const preferred = useSyncExternalStore(
    (listener) => {
      activeListeners.add(listener);
      return () => activeListeners.delete(listener);
    },
    readActivePreference,
    () => null,
  );
  const enabled = environments.filter((environment) => environment.enabled && reservedServerReason(environment.httpBaseUrl) === null);
  return enabled.find((environment) => environment.environmentId === preferred) ?? enabled[0] ?? null;
}

export function useConnectionState(environmentId: EnvironmentId | null): ServerConnectionView | null {
  return useAtomValue(t3.servers.connectionAtom(environmentId));
}

export type ConnectionStatus = "none" | "connecting" | "connected" | "offline" | "error";

/** A coarse status for badges: none (no server saved), connecting, connected, offline, error. */
export function useConnectionStatus(): { readonly status: ConnectionStatus; readonly environment: SavedEnvironment | null; readonly detail: string | null } {
  const environment = useActiveEnvironment();
  const state = useConnectionState(environment?.environmentId ?? null);
  if (environment === null) return { status: "none", environment, detail: null };
  if (state === null) return { status: "connecting", environment, detail: null };
  if (state.phase === "blocked") return { status: "error", environment, detail: state.error };
  if (state.phase === "offline") return { status: "offline", environment, detail: state.error };
  return { status: state.ready ? "connected" : "connecting", environment, detail: state.error };
}

/** Projects and threads of an environment (snapshot + live stream), or null without one. */
export function useShellState(environmentId: EnvironmentId | null): ShellView | null {
  const shell = useAtomValue(t3.shell.atom(environmentId));
  return environmentId === null ? null : shell;
}

/** Server version and providers of an environment. */
export function useServerInfo(environmentId: EnvironmentId | null): ServerInfo | null {
  return useAtomValue(t3.servers.infoAtom(environmentId));
}
