/**
 * Connection health for the UI (bot-kit's `connectionHealth` over the
 * adapter's connection state): a down server reads "Server unreachable", a
 * revoked session "Not authorized", instead of "Connecting…" forever.
 * Also the T3-version skew of a server and links into the server's own web UI.
 */
import { connectionHealth, type ConnectionHealth } from "@open-bots/bot-kit/readiness";
import { resolveVersionSkew, type VersionSkew } from "@open-bots/t3-adapter";
import { useSyncExternalStore } from "react";

import { EXPECTED_T3_VERSION } from "../../app/version";
import { useActiveEnvironment, useConnectionState, useServerInfo, type SavedEnvironment } from "../../connection/hooks";
import { isSignedOut, subscribeKept } from "../../connection/keptData";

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

export function useServerHealth(environment: SavedEnvironment | null): ConnectionHealth {
  const connection = useConnectionState(environment?.environmentId ?? null);
  const online = useOnline();
  const environmentId = environment?.environmentId ?? null;
  // What the server last said stands until it accepts this browser again: a signed-out browser
  // whose computer is out of reach still reads as signed out, not as "unreachable" (keptData.ts).
  const signedOut = useSyncExternalStore(subscribeKept, () => isSignedOut(environmentId), () => false);
  const health = connectionHealth({ hasServer: environment !== null, connection, online });
  if (signedOut && health.state !== "connected" && health.state !== "syncing" && health.state !== "none" && health.state !== "unauthorized") {
    return { state: "unauthorized", label: "Not authorized", detail: null, rawDetail: null, retryAt: null };
  }
  return health;
}

/** The active server, its health, version and skew against the pinned T3 (t3-pin.json). */
export function useActiveServer() {
  const environment = useActiveEnvironment();
  const health = useServerHealth(environment);
  const info = useServerInfo(environment?.environmentId ?? null);
  const skew: VersionSkew | null = resolveVersionSkew(info?.serverVersion, EXPECTED_T3_VERSION);
  return { environment, health, info, skew, expectedVersion: EXPECTED_T3_VERSION };
}

/** "my-laptop.tail1234.ts.net" → "my-laptop"; IPs and short names stay. */
export function shortHostLabel(label: string): string {
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(label) || !label.includes(".")) return label;
  return label.split(".")[0] || label;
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
