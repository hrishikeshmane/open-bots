/**
 * Connection health for the UI (bot-kit's `connectionHealth` over the
 * adapter's connection state): a down server reads "OpenBots' server isn't answering", a
 * revoked session "Not authorized", instead of "Connecting…" forever.
 * Also the T3-version skew of a server and links into the server's own web UI.
 */
import { computerUnreachable } from "@open-bots/bot-kit/chat";
import { connectionHealth, type ConnectionHealth } from "@open-bots/bot-kit/readiness";
import { resolveVersionSkew, type VersionSkew } from "@open-bots/t3-adapter";
import { useSyncExternalStore } from "react";

import { EXPECTED_T3_VERSION } from "../../app/version";
import { useActiveEnvironment, useConnectionState, useConnectionStatus, useServerInfo, type SavedEnvironment } from "../../connection/hooks";
import { useLauncherControl } from "../../connection/control";
import { isSignedOut, subscribeKept } from "../../connection/keptData";
import { lacksKey, useSlowAnswer } from "../../connection/serverPort";
import { shortHostLabel } from "../../lib/hostLabel";

export { shortHostLabel };

function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

/** `asking`: it reads as down only because the launcher takes long to say who has its port. The connection's try waits for that. */
export type ServerHealth = ConnectionHealth & { readonly asking?: true };

export function useServerHealth(environment: SavedEnvironment | null): ServerHealth {
  const connection = useConnectionState(environment?.environmentId ?? null);
  const online = useOnline();
  const environmentId = environment?.environmentId ?? null;
  // What the server last said stands until it accepts this browser again: a signed-out browser
  // whose computer is out of reach still reads as signed out, not as "unreachable" (keptData.ts).
  const refused = useSyncExternalStore(subscribeKept, () => isSignedOut(environmentId), () => false);
  // On this computer a browser without a launcher key can't ask who has the server's port, so it sends
  // nothing (serverPort.ts) and is connected again like one that was signed out.
  useLauncherControl(environmentId);
  const signedOut = refused || (environment !== null && lacksKey(environment));
  const slow = useSlowAnswer(environment?.httpBaseUrl);
  const health = connectionHealth({ hasServer: environment !== null, connection, online });
  if (signedOut && health.state !== "connected" && health.state !== "syncing" && health.state !== "none" && health.state !== "unauthorized") {
    return { state: "unauthorized", label: "Not authorized", detail: null, rawDetail: null, retryAt: null };
  }
  if (slow && health.state === "connecting") {
    return { state: "server-down", label: "OpenBots' server isn't answering", detail: "The server did not answer in time.", rawDetail: null, retryAt: null, asking: true };
  }
  return health;
}

/**
 * This page can't reach the computer (bot-kit chat `computerUnreachable`, over the coarse status
 * and the server's health): the chat, the sidebar's rows and Tasks then say nothing is at work.
 */
export function useComputerUnreachable(): boolean {
  const connection = useConnectionStatus();
  const health = useServerHealth(connection.environment);
  const key = connection.environment?.environmentId ?? "";
  // One memory per computer for the whole page: a page mounted between two retries knows it went away.
  const unreachable = computerUnreachable(connection.status, health.state, wentAway.has(key));
  if (unreachable) wentAway.add(key);
  else wentAway.delete(key);
  return unreachable;
}

/** The computers this page last found unreachable (computerUnreachable's `before`). */
const wentAway = new Set<string>();

/** The active server, its health, version and skew against the pinned T3 (t3-pin.json). */
export function useActiveServer() {
  const environment = useActiveEnvironment();
  const health = useServerHealth(environment);
  const info = useServerInfo(environment?.environmentId ?? null);
  const skew: VersionSkew | null = resolveVersionSkew(info?.serverVersion, EXPECTED_T3_VERSION);
  return { environment, health, info, skew, expectedVersion: EXPECTED_T3_VERSION };
}

/**
 * Two letters for the account avatar: "my-laptop…" → "ML", "home-vm" → "HV", "Hrishikesh’s MacBook Air" → "HM"
 * (an apostrophe stays inside its word), an IP → "OB" (OpenBots).
 */
export function hostInitials(label: string | null | undefined): string {
  const words = shortHostLabel(label ?? "").split(/[^A-Za-z0-9'’]+/).filter((word) => /[A-Za-z]/.test(word));
  if (words.length === 0) return "OB";
  const letters = words.length === 1 ? words[0]!.slice(0, 2) : `${words[0]![0]}${words[1]![0]}`;
  return letters.toUpperCase();
}

/** "127.0.0.1:4773" from a base URL. */
export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
