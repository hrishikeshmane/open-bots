/**
 * `~/lib/reach`: which hop failed when OpenBots can't be reached (docs/hld/phone-loop.md §5.4),
 * so the app says the honest thing: this phone is offline, the computer doesn't answer at all
 * (the service worker opened a cached app), or the computer answers but OpenBots' server doesn't.
 *
 *   reachState(input)          pure: the state from the browser, the probe and the server's health
 *   useAppReach(when)          probes this origin's /openbots.json?probe while `when` (every 10 s)
 *   useRestarting(live, down)  true for RESTART_GRACE_MS after a live connection dropped: a restart
 *   readLastOpen()             the notification that just opened the app (sw.ts wrote it): which Bot waits
 *
 * Nothing here makes a card answerable offline or queues anything: an answer sent late may approve
 * what you no longer mean.
 */
import { useEffect, useState } from "react";

// The worker's names (src/sw/routes.ts; reach.test.ts checks they agree). Not imported from there:
// a module the app and the worker both import becomes a shared chunk, and the worker must stay one file.
export const META_CACHE = "openbots-meta";
export const LAST_OPEN_KEY = "/__openbots/last-open";

export type ReachState = "live" | "phone-offline" | "restarting" | "computer-unreachable" | "server-down";

/**
 * How long after a live connection drops the app says "Restarting…" before it says OpenBots isn't
 * running. `openbots restart`, an update and the supervisor bringing a crashed server back all
 * stop and start it again within this (about 6 s, longer on a loaded computer); someone who
 * stopped it on purpose reads "isn't running" a minute later (qa-fresh Q-05: never "Start it with"
 * while the launcher is starting it).
 */
export const RESTART_GRACE_MS = 60_000;

/**
 * `online`: navigator.onLine. `appReachable`: this page's own origin answered the probe (null:
 * not probed yet). `serverDown`: the server's connection is down (bot-kit `connectionHealth`
 * "server-down"). `restarting`: a live connection dropped under RESTART_GRACE_MS ago
 * (`useRestarting`). `local`: the page is on this computer's loopback. The phone's own network
 * first, then the computer, then the server on it. A restart covers a server that stopped
 * answering, and, on this computer only, the app's own address too (the launcher serves both and
 * restarts both; a phone that can't reach the computer can't tell a restart from sleep).
 */
export function reachState(input: { readonly online: boolean; readonly appReachable: boolean | null; readonly serverDown: boolean; readonly restarting?: boolean; readonly local?: boolean }): ReachState {
  if (!input.online) return "phone-offline";
  if (input.restarting === true && (input.appReachable === false ? input.local === true : input.serverDown)) return "restarting";
  if (input.appReachable === false) return "computer-unreachable";
  if (input.serverDown) return "server-down";
  return "live";
}

/** Whether a connection that dropped at `droppedAt` still reads as restarting at `now` (null: it was never live here). */
export function withinRestartGrace(droppedAt: number | null, now: number, graceMs = RESTART_GRACE_MS): boolean {
  return droppedAt !== null && now - droppedAt < graceMs;
}

/**
 * True while `down` and the connection dropped from `live` under RESTART_GRACE_MS ago in this
 * page; false again by itself when the grace ends. A page that opened on a down server never says it.
 */
export function useRestarting(live: boolean, down: boolean, graceMs = RESTART_GRACE_MS): boolean {
  // When it last went from live to not: set in render (React's "store the previous value" pattern),
  // so the render that first shows it down already says restarting.
  const [wasLive, setWasLive] = useState(live);
  const [droppedAt, setDroppedAt] = useState<number | null>(null);
  if (live !== wasLive) {
    setWasLive(live);
    if (!live) setDroppedAt(Date.now());
  }
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!down || droppedAt === null) return;
    setNow(Date.now());
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, droppedAt + graceMs - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [down, droppedAt, graceMs]);
  return down && withinRestartGrace(droppedAt, Math.max(now, droppedAt ?? 0), graceMs);
}

/** This origin answers (its /openbots.json, past the worker's cache), probed while `when`. Null until known. */
export function useAppReach(when: boolean, intervalMs = 10_000): boolean | null {
  const [reachable, setReachable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!when) {
      setReachable(null);
      return;
    }
    let cancelled = false;
    const probe = async () => {
      try {
        const response = await fetch(`/openbots.json?probe=${Date.now()}`, { cache: "no-store" });
        if (!cancelled) setReachable(response.ok && response.headers.get("x-openbots-offline") !== "1");
      } catch {
        if (!cancelled) setReachable(false);
      }
    };
    void probe();
    const timer = setInterval(() => void probe(), intervalMs);
    const online = () => void probe();
    window.addEventListener("online", online);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("online", online);
    };
  }, [when, intervalMs]);
  return reachable;
}

export interface LastOpen {
  readonly path: string;
  readonly name: string | null;
  readonly kind: string | null;
  readonly openedAt: number;
}

/** The notification that opened the app within `maxAgeMs` (10 min), or null. */
export async function readLastOpen(maxAgeMs = 10 * 60_000, now = Date.now()): Promise<LastOpen | null> {
  try {
    if (typeof caches === "undefined") return null;
    const response = await caches.match(LAST_OPEN_KEY, { cacheName: META_CACHE });
    if (!response) return null;
    const note = (await response.json()) as Partial<LastOpen>;
    if (typeof note.path !== "string" || typeof note.openedAt !== "number" || now - note.openedAt > maxAgeMs) return null;
    return { path: note.path, name: typeof note.name === "string" ? note.name : null, kind: typeof note.kind === "string" ? note.kind : null, openedAt: note.openedAt };
  } catch {
    return null;
  }
}

/**
 * Whether this device has the app saved (the service worker controls the page): only then may the
 * copy say so. Without it (a dev stack, a browser that never installed it) the page on screen is
 * just the one that was already open (QA pass 2, shot 39).
 */
export function appSavedHere(): boolean {
  return typeof navigator !== "undefined" && (navigator.serviceWorker?.controller ?? null) !== null;
}

/**
 * The copy for a state (the notice and the chat banner say the same). `local`: the page is on this
 * computer's loopback. `saved`: the app is saved on this device (`appSavedHere`). `cli`: the
 * launcher's command (`openbots`). `startable`: the OpenBots app's window, which starts it again
 * itself (the caller shows Start, and no command). `mac`: the OpenBots app exists for this computer.
 * `command`: the one to run, shown with Copy; the page reconnects by itself once it's back.
 */
export function reachCopy(
  state: Exclude<ReachState, "live">,
  options: { readonly local: boolean; readonly waiting: string | null; readonly saved?: boolean; readonly cli?: string; readonly startable?: boolean; readonly mac?: boolean },
): { readonly title: string; readonly body: string; readonly command?: string } {
  const waiting = options.waiting;
  const startCommand = `${options.cli ?? "openbots"} start`;
  const start = `\`${startCommand}\``;
  switch (state) {
    case "restarting":
      // Nothing to run and nothing to answer: it comes back by itself.
      return waiting
        ? { title: `${waiting} is waiting on your computer`, body: "OpenBots is restarting there. Answer once it's back: this page reconnects by itself." }
        : { title: "Restarting…", body: "OpenBots is starting again. This page reconnects by itself." };
    case "phone-offline":
      return waiting
        ? { title: `${waiting} is waiting on your computer`, body: "This device is offline. Connect to answer: nothing is sent from here until then." }
        : { title: "This device is offline", body: "OpenBots reconnects as soon as the network is back. Nothing you can answer is shown until then." };
    case "computer-unreachable":
      if (options.local) {
        const title = waiting ? `${waiting} is waiting, but OpenBots isn't running` : "OpenBots isn't running on this computer";
        const meanwhile = options.saved ? "Until then this is the copy of the app saved here, and nothing can be answered." : "Nothing can be answered until it's back.";
        if (options.startable) return { title, body: `Start it again from here. ${meanwhile}` };
        const how = options.mac ? "Open the OpenBots app to start it, or run this on this computer." : "Start it by running this on this computer.";
        return { title, body: `${how} This page reconnects by itself. ${meanwhile}`, command: startCommand };
      }
      return waiting
        ? { title: `${waiting} is waiting on your computer`, body: "Can't reach your computer: it may be asleep, or the connection to it dropped. Connect to answer: nothing is sent from here until then." }
        : {
            title: "Can't reach your computer",
            body: options.saved
              ? "It may be asleep, or the connection to it dropped. This is the copy of the app saved on this device; nothing can be answered until it's back."
              : "It may be asleep, or the connection to it dropped. Nothing can be answered until it's back.",
          };
    case "server-down":
      return waiting
        ? { title: `${waiting} is waiting on your computer`, body: `Your computer answers, but OpenBots' server isn't running there. Start it with ${start}, then answer.` }
        : { title: "OpenBots' server isn't running", body: `Your computer answers, but the server on it doesn't. Start it with ${start}.` };
  }
}
