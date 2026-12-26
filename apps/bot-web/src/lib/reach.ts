/**
 * `~/lib/reach`: which hop failed when OpenBots can't be reached (docs/hld/phone-loop.md §5.4),
 * so the app says the honest thing: this phone is offline, the computer doesn't answer at all
 * (the service worker opened a cached app), or the computer answers but OpenBots' server doesn't.
 *
 *   reachState(input)          pure: the state from the browser, the probe and the server's health
 *   useAppReach(when)          probes this origin's /openbots.json?probe while `when` (every 10 s)
 *   launcherRestarting(word)   pure: whether a down server is a restart, by the launcher's own word
 *   useServerRestarting(down)  that, on the active launcher's /v1/health (the banner and the notice)
 *   readLastOpen()             the notification that just opened the app (sw.ts wrote it): which Bot waits
 *
 * Nothing here makes a card answerable offline or queues anything: an answer sent late may approve
 * what you no longer mean.
 */
import { NOT_CONNECTED_ERROR } from "@open-bots/t3-adapter";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { readLauncherControl } from "../connection/control";
import { useLauncherTopic } from "../connection/launcherEvents";
import { healthTopic } from "../connection/launcherTopics";
import type { PortAnswer } from "../connection/serverPort";
import { useWakeAt } from "./wakeAt";

// The worker's names (src/sw/routes.ts; reach.test.ts checks they agree). Not imported from there:
// a module the app and the worker both import becomes a shared chunk, and the worker must stay one file.
export const META_CACHE = "openbots-meta";
export const LAST_OPEN_KEY = "/__openbots/last-open";

export type ReachState = "live" | "phone-offline" | "restarting" | "computer-unreachable" | "server-down" | "port-taken" | "launcher-silent" | "launcher-unproved";

/**
 * How long after the launcher said it restarts the app keeps saying so (qa-fresh Q-05). Five
 * `openbots restart` runs on a loaded computer (load 44 to 49) took 4.3 to 5.4 s to answer again;
 * this leaves room for the page's own reconnect. Past it the restart failed: OpenBots isn't running.
 */
export const RESTART_CAP_MS = 30_000;
/**
 * `online`: navigator.onLine. `appReachable`: this page's own origin answered the probe (null:
 * not probed yet). `serverDown`: the server's connection is down (bot-kit `connectionHealth`
 * "server-down"). `restarting`: the launcher said it restarts (`launcherRestarting`). `local`: the page is on this computer's loopback. The phone's own network
 * first, then the computer, then the server on it. A restart covers a server that stopped
 * answering, and, on this computer only, the app's own address too (the launcher serves both and
 * restarts both; a phone that can't reach the computer can't tell a restart from sleep).
 */
export function reachState(input: { readonly port?: PortAnswer | null; readonly online: boolean; readonly appReachable: boolean | null; readonly serverDown: boolean; readonly restarting?: boolean; readonly stopping?: boolean; readonly local?: boolean }): ReachState {
  if (!input.online) return "phone-offline";
  // Another program has the server's port: the launcher can't bring the server back while it does.
  if (input.serverDown && input.port === "taken") return "port-taken";
  if (input.restarting === true && (input.appReachable === false ? input.local === true : input.serverDown)) return "restarting";
  if (input.appReachable === false) return "computer-unreachable";
  // Stopped on purpose, on this computer: it isn't running, though its page still answers a moment.
  if (input.stopping === true && input.local === true && input.serverDown) return "computer-unreachable";
  if (input.serverDown) return launcherTrouble(input) ?? "server-down";
  return "live";
}

/**
 * This page's own address answers and the launcher gives it no answer it can use, though one process
 * serves both. `launcher-silent`: nothing answers on its port, as through an SSH tunnel that forwards
 * only the others. `launcher-unproved`: something does, without a proof: the launcher, which has no
 * record of this browser any more, or another program there. The page can't ask about the server
 * then, and sends it nothing (connection/serverPort.ts).
 */
export const launcherTrouble = (input: { readonly appReachable: boolean | null; readonly port?: PortAnswer | null }): "launcher-silent" | "launcher-unproved" | null =>
  input.appReachable !== true ? null : input.port === "silent" ? "launcher-silent" : input.port === "unproved" ? "launcher-unproved" : null;

/** The launcher's health as the page last heard it: `live` (it answers now) and its last word (bot-kit ControlHealth `stopping`). */
export interface LauncherWord {
  readonly live: boolean;
  readonly stopping: { readonly for: "restart" | "stop"; readonly at: string } | null;
}

/**
 * Whether the server being down is a restart, by the launcher's own word: it answers and isn't
 * stopping (its supervisor brings a server that exited back by itself), or it is gone and its last
 * word was "restart" under RESTART_CAP_MS ago. A stop on purpose, a launcher this page never heard,
 * or one that went without a word (killed): not a restart.
 */
export function launcherRestarting(word: LauncherWord | null, now: number, capMs = RESTART_CAP_MS, downSince: number | null = null): boolean {
  if (word === null) return false;
  const stopping = word.stopping;
  // A live launcher brings a server that exited back within seconds; one still down after the cap
  // keeps exiting (a crash loop, its port held), and "this page reconnects by itself" isn't true.
  if (stopping === null) return word.live && (downSince === null || now - downSince < capMs);
  if (stopping.for !== "restart") return false;
  const at = Date.parse(stopping.at);
  return Number.isFinite(at) && now - at < capMs;
}

/** Whether the launcher's last word is that it stops on purpose (`openbots stop`): OpenBots won't be running, whatever still answers for a moment. */
export function useServerStopping(down: boolean): boolean {
  const health = useLauncherTopic(healthTopic, true);
  const stopping = health.status === "ready" || (health.status === "error" && health.value !== null) ? (health.value?.stopping ?? null) : null;
  return down && stopping?.for === "stop";
}

/** `launcherRestarting` that turns false by itself once a restart's cap has passed, or once the server has been down that long. */
export function useLauncherRestarting(word: LauncherWord | null, down: boolean, capMs = RESTART_CAP_MS, connected = !down): boolean {
  const [now, setNow] = useState(() => Date.now());
  // When this page saw the server go down, kept until it is connected again: a server that keeps
  // exiting flips between down and reconnecting, and each flip is not a fresh restart.
  const [downSince, setDownSince] = useState<number | null>(() => (down ? Date.now() : null));
  if (down && downSince === null) setDownSince(Date.now());
  if (connected && downSince !== null) setDownSince(null);
  const said = word?.stopping?.for === "restart" ? Date.parse(word.stopping.at) : null;
  const at = said !== null && Number.isFinite(said) ? said : word?.stopping === null ? downSince : null;
  useEffect(() => {
    if (!down || at === null) return;
    setNow(Date.now());
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, at + capMs - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [down, at, capMs]);
  return down && launcherRestarting(word, Math.max(now, Date.now()), capMs, downSince);
}

/**
 * `useLauncherRestarting` on the active launcher's /v1/health as this page last heard it: what
 * the chat banner and the connection notice both read (null word without a launcher token).
 */
export function useServerRestarting(down: boolean, connected = !down): boolean {
  const health = useLauncherTopic(healthTopic, true);
  const word: LauncherWord | null =
    health.status === "ready" ? { live: true, stopping: health.value.stopping ?? null } : health.status === "error" && health.value !== null ? { live: false, stopping: health.value.stopping ?? null } : null;
  return useLauncherRestarting(word, down, RESTART_CAP_MS, connected);
}

/**
 * How long a connection notice keeps its reason before it says another (docs/design/calm-ui.md
 * §6): its title and first sentence, about 20 words, take a person about 4 s to read. The state
 * being over (connected again) ends it at once.
 */
export const NOTICE_HOLD_MS = 4_000;
/**
 * How long an outage's first reason waits for the probe that tells "the computer doesn't answer"
 * from "its server doesn't" (a failed fetch of this page's own origin answers in milliseconds on
 * this computer; a phone whose computer sleeps may wait on the network far longer).
 */
export const PROBE_WAIT_MS = 1_500;

/**
 * How long a reason must last before a notice says it: shorter is a passing state on the way to
 * the real one (while OpenBots stops, "restarting" lasted 32 ms before the launcher's word "stop"
 * was heard), not something to read.
 */
export const NOTICE_SETTLE_MS = 300;

/** The reason a notice shows and since when, and the next one waiting to settle and since when. */
export interface SteadyReason<T> {
  readonly shown: T | null;
  readonly since: number;
  readonly next: T | null;
  readonly nextSince: number;
}

export const NO_REASON: SteadyReason<never> = Object.freeze({ shown: null, since: 0, next: null, nextSince: 0 });

/**
 * The reason a notice shows next (pure). `value` null: the state is over, said at once. A reason
 * shows once it has lasted `settleMs`, or `waitMs` when it can't be told yet (`known` false: the
 * probe hasn't answered), and replaces another only once that one has shown for `holdMs`. While
 * a reason shows, one that can't be told yet changes nothing. `wakeAt`: when to look again.
 */
export function steadyReason<T>(
  prev: SteadyReason<T>,
  value: T | null,
  known: boolean,
  now: number,
  timing: { readonly holdMs?: number; readonly settleMs?: number; readonly waitMs?: number } = {},
): { readonly state: SteadyReason<T>; readonly wakeAt: number | null } {
  const { holdMs = NOTICE_HOLD_MS, settleMs = NOTICE_SETTLE_MS, waitMs = PROBE_WAIT_MS } = timing;
  if (value === null) return { state: prev.shown === null && prev.next === null ? prev : { shown: null, since: now, next: null, nextSince: now }, wakeAt: null };
  if (value === prev.shown || (!known && prev.shown !== null)) return { state: prev.next === null ? prev : { ...prev, next: null }, wakeAt: null };
  const nextSince = value === prev.next ? prev.nextSince : now;
  const readyAt = Math.max(nextSince + (known ? settleMs : waitMs), prev.shown === null ? 0 : prev.since + holdMs);
  if (now >= readyAt) return { state: { shown: value, since: now, next: null, nextSince: now }, wakeAt: null };
  return { state: { ...prev, next: value, nextSince }, wakeAt: readyAt };
}

/** `steadyReason` held across renders, waking itself when a held reason may change. */
export function useSteadyReason<T>(value: T | null, known = true): T | null {
  const ref = useRef<SteadyReason<T>>(NO_REASON);
  const { state, wakeAt } = steadyReason(ref.current, value, known, performance.now());
  ref.current = state;
  useWakeAt(wakeAt);
  return state.shown;
}

/**
 * The connection as a notice reads it: from the first failure until it is connected again, a
 * reconnect attempt ("connecting") keeps the outage's last state, so the notice does not go and
 * come back with every try. A page that has not connected yet still reads "connecting".
 */
export function useOutageHealth<H extends { readonly state: string }>(health: H): H {
  const held = useRef<H | null>(null);
  if (health.state === "connecting") return held.current ?? health;
  held.current = health.state === "connected" || health.state === "syncing" || health.state === "none" ? null : health;
  return health;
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

/** The server's and the launcher's port numbers as this browser knows them, for the words above. */
export function reachPorts(server: { readonly environmentId: string; readonly httpBaseUrl: string | null } | null): { readonly server: string; readonly launcher: string } | undefined {
  const launcher = server === null ? undefined : readLauncherControl(server.environmentId)?.url;
  if (server?.httpBaseUrl == null || launcher === undefined) return undefined;
  return { server: new URL(server.httpBaseUrl).port, launcher: new URL(launcher).port };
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
 * Why nothing reaches OpenBots, in the words the notice's title uses, so a failed message's line
 * and a toast say the same thing as the notice above them. Null while the page reaches it.
 */
export function reachCause(state: ReachState, local: boolean): string | null {
  switch (state) {
    case "live":
      return null;
    case "restarting":
      return "OpenBots is restarting";
    case "phone-offline":
      return "This device is offline";
    case "computer-unreachable":
      return local ? "OpenBots isn't running on this computer" : "Can't reach your computer";
    case "server-down":
      return "OpenBots' server isn't answering";
    case "port-taken":
      return "Another program is using OpenBots' port";
    case "launcher-silent":
      return "This page can't reach all of OpenBots";
    case "launcher-unproved":
      return "OpenBots doesn't recognize this browser";
  }
}

/** The page's reach as the chat banner last worked it out (ReachBanner publishes it on every page). */
let pageCause: string | null = null;
const causeListeners = new Set<() => void>();
export function publishReachCause(cause: string | null): void {
  if (cause === pageCause) return;
  pageCause = cause;
  for (const listener of causeListeners) listener();
}
export const currentReachCause = (): string | null => pageCause;
export function useReachCause(): string | null {
  return useSyncExternalStore(
    (listener) => {
      causeListeners.add(listener);
      return () => causeListeners.delete(listener);
    },
    currentReachCause,
    currentReachCause,
  );
}

/** States in which this page can't be used (not merely connecting). */
const TROUBLE: ReadonlySet<string> = new Set(["server-down", "blocked", "unauthorized", "offline"]);

/**
 * What is wrong with the connection in the notice's own words, or null while nothing is: the sidebar's
 * face (its name for a screen reader, its tooltip) and the computers list say what the notice says.
 * `health`: the active computer's; its own label stands in where the page knows no cause.
 */
export function useTroubleWords(health: { readonly state: string; readonly label: string }): string | null {
  return useReachCause() ?? (TROUBLE.has(health.state) ? health.label : null);
}

/**
 * A failed message's line: the cause the page knows when its connection was what failed (the
 * adapter's "OpenBots' server is not connected."), the failure's own words otherwise. Null (the
 * bubble's plain "Not sent") once the page reaches OpenBots again: Retry is then all there is to do.
 */
export function notSentLine(error: string | null, cause: string | null): string | null {
  if (error !== null && error !== NOT_CONNECTED_ERROR) return error;
  return cause === null ? null : `Not sent: ${cause}`;
}

/** Any error text with the adapter's connection sentence said as the cause the page knows (toasts). */
export function withReachCause(text: string, cause: string | null): string {
  return cause === null || !text.includes(NOT_CONNECTED_ERROR) ? text : text.replace(NOT_CONNECTED_ERROR, `${cause}.`);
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
  options: { readonly local: boolean; readonly waiting: string | null; readonly saved?: boolean; readonly cli?: string; readonly startable?: boolean; readonly mac?: boolean; readonly ports?: { readonly server: string; readonly launcher: string } | undefined },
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
        : { title: reachCause("phone-offline", false)!, body: "OpenBots reconnects as soon as the network is back. Nothing you can answer is shown until then." };
    case "computer-unreachable":
      if (options.local) {
        const title = waiting ? `${waiting} is waiting, but OpenBots isn't running` : reachCause("computer-unreachable", true)!;
        const meanwhile = options.saved ? "Until then this is the copy of the app saved here, and nothing can be answered." : "Nothing can be answered until it's back.";
        if (options.startable) return { title, body: `Start it again from here. ${meanwhile}` };
        const how = options.mac ? "Open the OpenBots app to start it, or run this on this computer." : "Start it by running this on this computer.";
        return { title, body: `${how} This page reconnects by itself. ${meanwhile}`, command: startCommand };
      }
      return waiting
        ? { title: `${waiting} is waiting on your computer`, body: "Can't reach your computer: it may be asleep, or the connection to it dropped. Connect to answer: nothing is sent from here until then." }
        : {
            title: reachCause("computer-unreachable", false)!,
            body: options.saved
              ? "It may be asleep, or the connection to it dropped. This is the copy of the app saved on this device; nothing can be answered until it's back."
              : "It may be asleep, or the connection to it dropped. Nothing can be answered until it's back.",
          };
    case "port-taken": {
      const title = waiting ? `${waiting} is waiting, but another program is using OpenBots' port` : reachCause("port-taken", options.local)!;
      const port = options.ports ? ` ${options.ports.server}` : "";
      return { title, body: `Another program listens on port${port}, where OpenBots' server belongs, so this page sends nothing there. Stop that program and OpenBots comes back by itself. This says which one it is:`, command: `${options.cli ?? "openbots"} status` };
    }
    case "launcher-silent": {
      const title = waiting ? `${waiting} is waiting, but this page can't reach all of OpenBots` : reachCause("launcher-silent", options.local)!;
      const port = options.ports ? ` ${options.ports.launcher}` : "";
      const forward = options.ports ? `, with \`-L ${options.ports.launcher}:127.0.0.1:${options.ports.launcher}\`` : "";
      return { title, body: `Its port${port} doesn't answer here, or takes more than 5 seconds each time, so this page can't check the server and sends it nothing. OpenBots tabs open since before the last update can be in its way: close or reload them. Through an SSH tunnel, forward that port too${forward}. Otherwise restart OpenBots.` };
    }
    case "launcher-unproved": {
      const title = waiting ? `${waiting} is waiting, but OpenBots doesn't recognize this browser` : reachCause("launcher-unproved", options.local)!;
      const port = options.ports ? ` ${options.ports.launcher}` : "";
      return { title, body: `Either it no longer knows this browser, or another program answers on its port${port}. This page can't tell which, so it sends nothing. If this says OpenBots is running and names no other program, connect this browser again.`, command: `${options.cli ?? "openbots"} status` };
    }
    case "server-down": {
      // The computer answers, so its launcher runs: a server it can't bring back keeps exiting (a
      // crash loop), where `start` only says it is running. `status` says why, and what to run.
      const status = `\`${options.cli ?? "openbots"} status\``;
      return waiting
        ? { title: `${waiting} is waiting on your computer`, body: `Your computer answers, but OpenBots' server there doesn't. ${status} on it says why; answer once it's back.` }
        : { title: reachCause("server-down", false)!, body: `Your computer answers, but the server on it doesn't. ${status} on it says why.` };
    }
  }
}
