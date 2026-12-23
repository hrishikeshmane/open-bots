/**
 * Before this page sends anything to the server on this computer, it asks the launcher whether
 * OpenBots' own server holds that port (bot-kit control/serverProof.ts), and sends nothing without a
 * proved yes. While the server is down any program can take its port, and the page's retries would
 * hand it this browser's session. The adapter calls `askServer` on every road (its askFirst.ts).
 *
 *   askServer(url)          resolves when the server at `url` may be sent something; rejects otherwise
 *   whilePairing(key, run)  `run` pairs with a key not saved yet: questions meanwhile use it
 *   useServerPort(url)      the last answer about that server's port, for what the screens say
 *   askAgain(url)           asks again while the connection is down; true when it can work now
 *   needsKey(server, key)   pairing with that server would need a launcher key this browser hasn't got
 *   lacksKey(server)        a server on this computer this browser has no key to ask about
 *   onEnded(listener)       the launcher proved this browser was signed out
 *
 * A server anywhere else (a phone, another computer: through remote access) is never asked about:
 * the launcher's gate checks that road itself.
 */
import { askServerPort, isOwnBrowserToken, type ServerPortAnswer } from "@open-bots/bot-kit/control";
import { onIpv4, onThisComputer } from "@open-bots/t3-adapter";
import { useSyncExternalStore } from "react";

import { allLauncherControls, readLauncherControl, upgradeLauncherToken, type LauncherControl } from "./control";

/** `no-key`: this browser has no launcher key, so it can't ask. */
export type PortAnswer = ServerPortAnswer | "no-key";

/** Nothing was sent. The words are for a log: screens say `portNotice` (lib/reach.ts). */
// @effect-diagnostics-next-line extendsNativeError:off - thrown to the adapter's fetch, which reads its message
export class ServerNotProved extends Error {
  readonly answer: PortAnswer;
  constructor(answer: PortAnswer) {
    super(`Nothing was sent to the server: ${answer === "taken" ? "another program has its port" : answer === "ended" || answer === "no-key" ? "this browser is signed out" : "OpenBots didn't confirm that it is running"}.`);
    this.name = "ServerNotProved";
    this.answer = answer;
  }
  /** Nobody answered (the adapter's askFirst.ts): the launcher is busy, stopped, or out of reach. */
  get unanswered(): boolean {
    return this.answer === "silent" || this.answer === "busy";
  }
}

type Key = Pick<LauncherControl, "url" | "token">;
/** The key a pairing under way was given: nothing saves it until the server is known. */
let pairing: Key | null = null;

export async function whilePairing<A>(key: Key | null, run: () => Promise<A>): Promise<A> {
  pairing = key;
  try {
    return await run();
  } finally {
    if (pairing === key) pairing = null;
  }
}

const answers = new Map<string, PortAnswer>();
const listeners = new Set<() => void>();
const endedListeners = new Set<(environmentId: string) => void>();
const hostOf = (url: string) => new URL(onIpv4(url)).host;

function answered(url: string, answer: PortAnswer): void {
  const host = hostOf(url);
  // Asked too often says nothing new: the last answer stands on the screen.
  if (answer === "busy" || answers.get(host) === answer) return;
  answers.set(host, answer);
  for (const listener of listeners) listener();
}

export function onEnded(listener: (environmentId: string) => void): () => void {
  endedListeners.add(listener);
  return () => endedListeners.delete(listener);
}

/** What counts when several launchers were asked (two installs on one computer): the one that knows most. */
const RANK: ReadonlyArray<PortAnswer> = ["yes", "ended", "taken", "no", "unproved", "busy", "silent", "no-key"];

async function ask(url: string): Promise<PortAnswer> {
  const { port } = new URL(url);
  const serverPort = Number(port || 80);
  const one = (key: Key) => askServerPort({ launcherUrl: onIpv4(key.url), token: key.token, origin: window.location.origin, serverPort });
  if (pairing !== null) return one(pairing);
  let best: PortAnswer = "no-key";
  for (const saved of allLauncherControls()) {
    if (saved.device) continue;
    // A key from before each browser had its own is swapped first: only this browser's own can check a proof.
    if (!isOwnBrowserToken(saved.token)) await upgradeLauncherToken(saved);
    const control = readLauncherControl(saved.environmentId);
    if (control === null) continue;
    const answer = await one(control);
    if (answer === "yes") return answer;
    if (answer === "ended") for (const listener of endedListeners) listener(control.environmentId);
    if (RANK.indexOf(answer) < RANK.indexOf(best)) best = answer;
  }
  return best;
}

export async function askServer(url: string): Promise<void> {
  if (!onThisComputer(url)) return;
  const answer = await ask(url);
  answered(url, answer);
  if (answer !== "yes") throw new ServerNotProved(answer);
}

/** Whether the server has its port now: the connection's own tries wait longer each time, so while it is down this is asked in between (ReconnectWhenBack.tsx). */
export async function askAgain(url: string): Promise<boolean> {
  const answer = await ask(url);
  answered(url, answer);
  return answer === "yes";
}

/**
 * Whether pairing with the server at `url` can't work: it is on this computer, and neither the link
 * (`key`) nor this browser has a launcher key to ask with. A pairing code alone carries none.
 */
export function needsKey(url: string, key: Key | null = null): boolean {
  try {
    return onThisComputer(url) && key === null && allLauncherControls().every((control) => control.device);
  } catch {
    return false;
  }
}

/** Whether this browser reaches that server only with a launcher key it doesn't have: it reads as signed out. */
export function lacksKey(server: { readonly environmentId: string; readonly httpBaseUrl: string | null }): boolean {
  return server.httpBaseUrl !== null && onThisComputer(server.httpBaseUrl) && readLauncherControl(server.environmentId) === null && pairing === null;
}

export function useServerPort(url: string | null | undefined): PortAnswer | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (url ? (answers.get(hostOf(url)) ?? null) : null),
    () => null,
  );
}
