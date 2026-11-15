/**
 * React hooks over the adapter's atoms and the launcher, for the active host (bot-web's
 * connection/hooks.ts and lib/bots/directory.ts, much smaller: one list, re-read on focus).
 */
import { useAtomValue } from "@effect/atom-react";
import type { DirectoryListing } from "@open-bots/bot-kit/bots";
import type { EnvironmentId, ServerConnectionView, ServerView, ShellView, ThreadId, ThreadPreview } from "@open-bots/t3-adapter";
import { reservedServerReason } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import type { RosterView } from "@open-bots/bot-kit/roster";

import { botRoster, joinBots, previewRevision, readSpecs, type BotRow } from "../lib/bots";
import { runCommand, t3 } from "./client";
import { activeHostId, controlClientFor, launcherControl, setActiveHost, useControlVersion } from "./control";
import { renewDeviceIfDue } from "./pair";

export interface Hosts {
  readonly isReady: boolean;
  readonly hosts: ReadonlyArray<ServerView>;
  readonly active: ServerView | null;
}

/** Every paired host (never the user's own T3 ports) and the one on screen; the first one when none is picked. */
export function useHosts(): Hosts {
  useControlVersion();
  const state = useAtomValue(t3.servers.listAtom);
  const hosts = useMemo(() => state.servers.filter((server) => reservedServerReason(server.httpBaseUrl) === null), [state.servers]);
  const picked = activeHostId();
  const active = hosts.find((host) => host.environmentId === picked) ?? hosts[0] ?? null;
  useEffect(() => {
    if (state.isReady && active !== null && active.environmentId !== picked) setActiveHost(active.environmentId);
  }, [state.isReady, active, picked]);
  return { isReady: state.isReady, hosts, active };
}

export function useConnection(environmentId: string | null): ServerConnectionView | null {
  return useAtomValue(t3.servers.connectionAtom(environmentId as EnvironmentId | null));
}

export function useShell(environmentId: string | null): ShellView {
  return useAtomValue(t3.shell.atom(environmentId as EnvironmentId | null));
}

export type BotList =
  | { readonly status: "no-launcher" }
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly error: string; readonly rows: ReadonlyArray<BotRow>; readonly view: RosterView }
  | { readonly status: "ready"; readonly rows: ReadonlyArray<BotRow>; readonly view: RosterView };

const REFRESH_MS = 30_000;
/** Can't reach the launcher at all (offline, asleep): bot-web's LAUNCHER_UNREACHABLE. */
const UNREACHABLE = "Can't reach your computer right now.";

/** The host's Bots: its listing and bot.json files, re-read every 30 s, when the app comes back and when its projects change. */
export function useBotList(environmentId: string | null): BotList {
  useControlVersion();
  const shell = useShell(environmentId);
  const control = launcherControl(environmentId);
  const [listing, setListing] = useState<{ readonly env: string; readonly listing: DirectoryListing; readonly specs: ReadonlyMap<string, string> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const specCache = useRef(new Map<string, { readonly digest: string | null; readonly contents: string }>());
  const projectKey = shell.projects.map((project) => project.id).join(" ");

  useEffect(() => {
    if (environmentId === null || control === null) return;
    specCache.current = new Map();
    void renewDeviceIfDue(environmentId);
  }, [environmentId, control?.token]);

  useEffect(() => {
    const client = controlClientFor(environmentId);
    if (environmentId === null || client === null) return;
    let live = true;
    const read = async () => {
      const result = await client.listBots();
      if (!live) return;
      if (!result.ok) {
        setError(result.status === 0 ? UNREACHABLE : result.error);
        return;
      }
      const specs = await readSpecs(client, result.value as DirectoryListing, specCache.current);
      if (!live) return;
      setError(null);
      setListing({ env: environmentId, listing: result.value as DirectoryListing, specs });
    };
    void read();
    const timer = setInterval(read, REFRESH_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void read();
    });
    return () => {
      live = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [environmentId, control?.token, projectKey]);

  const records = useMemo(() => {
    const current = listing !== null && listing.env === environmentId ? listing : null;
    return current === null || !shell.loaded ? null : joinBots(current.listing, shell, current.specs);
  }, [listing, environmentId, shell]);
  const previews = usePreviews(environmentId, records?.flatMap((record) => (record.homeThread === null ? [] : [record.homeThread])) ?? []);

  return useMemo((): BotList => {
    if (control === null) return { status: "no-launcher" };
    if (records === null) return error !== null ? { status: "error", error, rows: [], view: botRoster([]) } : { status: "loading" };
    const view = botRoster(records, previews);
    return error !== null ? { status: "error", error, rows: view.order, view } : { status: "ready", rows: view.order, view };
  }, [control, records, previews, error]);
}

const MAX_IN_FLIGHT = 3;

/** Each home chat's newest message, read again when its revision moves (bot-web roster/previews.ts, smaller). */
function usePreviews(
  environmentId: string | null,
  threads: ReadonlyArray<{ readonly id: string; readonly latestRunCompletedAt: string | null; readonly pendingRuntimeRequest: { readonly id: string } | null }>,
): ReadonlyMap<string, ThreadPreview | null> {
  const cache = useRef(new Map<string, { readonly revision: string; readonly preview: ThreadPreview | null }>());
  const asked = useRef(new Map<string, string>());
  const [version, setVersion] = useState(0);
  const key = threads.map((thread) => `${thread.id}:${previewRevision(thread)}`).join(" ");

  useEffect(() => {
    if (environmentId === null) return;
    let live = true;
    const queue = threads.filter((thread) => asked.current.get(thread.id) !== previewRevision(thread));
    let running = 0;
    const pump = () => {
      while (live && running < MAX_IN_FLIGHT && queue.length > 0) {
        const thread = queue.shift()!;
        const revision = previewRevision(thread);
        asked.current.set(thread.id, revision);
        running += 1;
        void runCommand(t3.thread.fetchPreview, {
          environmentId: environmentId as EnvironmentId,
          threadId: thread.id as ThreadId,
          notBefore: thread.latestRunCompletedAt,
          pendingRequestId: thread.pendingRuntimeRequest?.id ?? null,
        }).then((result) => {
          running -= 1;
          if (!live) return;
          if (result.ok) {
            cache.current.set(thread.id, { revision, preview: result.value });
            setVersion((value) => value + 1);
          } else asked.current.delete(thread.id);
          pump();
        });
      }
    };
    pump();
    return () => {
      live = false;
    };
    // `key` names every thread and revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [environmentId, key]);

  return useMemo(() => new Map([...cache.current].map(([id, entry]) => [id, entry.preview])), [version]);
}
