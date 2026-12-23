/**
 * Keeps `keptData.ts` true to what the server (or the launcher, which this page asks first:
 * serverPort.ts) says, for every saved server, whatever is on screen:
 * a connection the server accepted is written down; a session the server refuses (signed out from
 * another device, a revoked browser or phone, a session that ran out), live or on the first try
 * after a load, deletes at once everything this browser kept of that server: its chats, shell and
 * server config (the adapter's cache), its Bot directory, the Bot names the sidebar remembered and the
 * pictures its chats showed (this page's memory).
 */
import { connectionHealth } from "@open-bots/bot-kit/readiness";
import type { EnvironmentId } from "@open-bots/t3-adapter";

import { appAtomRegistry } from "../lib/atomRegistry";
import { dropDirectorySnapshot } from "../lib/bots/directorySnapshot";
import { forgetKnownNames } from "../lib/bots/knownNames";
import { runCommand } from "../lib/commands";
import { t3 } from "./client";
import { markConfirmed, markSignedOut } from "./keptData";
import { onEnded } from "./serverPort";

/** Deletes what this browser keeps of a server the browser is signed out of. */
export function dropKeptData(environmentId: EnvironmentId): void {
  markSignedOut(environmentId);
  dropDirectorySnapshot(environmentId);
  forgetKnownNames();
  void runCommand(t3.servers.dropCache, environmentId);
}

/** Starts the guard; returns its stop. One per app (app/App.tsx). */
export function watchKeptData(): () => void {
  const watched = new Map<string, () => void>();
  /** Each server's last reading, so a purge runs once per sign-out, not on every retry. */
  const last = new Map<string, "accepted" | "refused">();
  const check = (environmentId: EnvironmentId) => {
    const connection = appAtomRegistry.get(t3.servers.connectionAtom(environmentId));
    if (connection === null) return;
    if (connection.phase === "connected") {
      last.set(environmentId, "accepted");
      markConfirmed(environmentId);
    } else if (connectionHealth({ hasServer: true, connection }).state === "unauthorized" && last.get(environmentId) !== "refused") {
      last.set(environmentId, "refused");
      dropKeptData(environmentId);
    }
  };
  const sync = () => {
    const saved = new Set(appAtomRegistry.get(t3.servers.listAtom).servers.map((server) => server.environmentId as string));
    for (const [environmentId, release] of watched) {
      if (saved.has(environmentId)) continue;
      release();
      watched.delete(environmentId);
      last.delete(environmentId);
    }
    for (const id of saved) {
      if (watched.has(id)) continue;
      const environmentId = id as EnvironmentId;
      watched.set(id, appAtomRegistry.subscribe(t3.servers.connectionAtom(environmentId), () => check(environmentId)));
      check(environmentId);
    }
  };
  const offEnded = onEnded((id) => {
    if (last.get(id) === "refused") return;
    last.set(id, "refused");
    dropKeptData(id as EnvironmentId);
  });
  const release = appAtomRegistry.subscribe(t3.servers.listAtom, sync);
  sync();
  return () => {
    release();
    offEnded();
    for (const stop of watched.values()) stop();
    watched.clear();
  };
}
