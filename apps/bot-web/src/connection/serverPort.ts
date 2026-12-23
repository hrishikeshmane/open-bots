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
import { askServerPort, isOwnBrowserToken, type ProofSince, type ServerPortAnswer, type ServerPortQuestion, type ServerPortReply } from "@open-bots/bot-kit/control";
import { onIpv4, onThisComputer, type Asked } from "@open-bots/t3-adapter";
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
  if (answer === "still") answer = "yes";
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
const RANK: ReadonlyArray<PortAnswer> = ["still", "yes", "ended", "taken", "no", "unproved", "busy", "silent", "no-key"];

/** The question goes to the launcher's other name too after this long without a proof. */
const OTHER_WAY_MS = 250;
const isProof = ({ answer }: ServerPortReply) => answer !== "silent" && answer !== "unproved" && answer !== "busy";
/**
 * Asks as `localhost` first. A browser opens six connections to one address at most, and every open tab
 * holds one to 127.0.0.1 (the launcher's stream): from the seventh tab on, a question there would wait
 * for ever. It carries no secret, so another program that has the number on [::1] may hear it; that one
 * can't give a proof, and 127.0.0.1 is asked as well. Keys and requests go to 127.0.0.1 only.
 */
async function askEitherWay(question: ServerPortQuestion): Promise<ServerPortReply> {
  const address = onIpv4(question.launcherUrl);
  const byName = askServerPort({ ...question, launcherUrl: address.replace("//127.0.0.1", "//localhost") });
  const quick = await Promise.race([byName, new Promise<null>((resolve) => setTimeout(resolve, OTHER_WAY_MS, null))]);
  if (quick !== null && isProof(quick)) return quick;
  const byAddress = askServerPort({ ...question, launcherUrl: address });
  return new Promise((resolve) => {
    for (const [one, other] of [[byName, byAddress], [byAddress, byName]] as const) void one.then((reply) => (isProof(reply) ? resolve(reply) : other.then(() => one === byAddress && resolve(reply))));
  });
}

/** A yes: which key's launcher said it, and what to ask it about later. */
interface Yes {
  readonly token: string;
  readonly since: ProofSince | null;
}
interface Heard {
  readonly answer: PortAnswer;
  readonly yes: Yes | null;
}

async function ask(url: string, before: Yes | null = null): Promise<Heard> {
  const { port } = new URL(url);
  const serverPort = Number(port || 80);
  const one = async (key: Key): Promise<Heard> => {
    const since = before?.token === key.token ? (before.since ?? undefined) : undefined;
    const reply = await askEitherWay({ launcherUrl: key.url, token: key.token, origin: window.location.origin, serverPort, since });
    return { answer: reply.answer, yes: isYes(reply.answer) ? { token: key.token, since: reply.since } : null };
  };
  if (pairing !== null) return one(pairing);
  let best: PortAnswer = "no-key";
  for (const saved of allLauncherControls()) {
    if (saved.device) continue;
    // A key from before each browser had its own is swapped first: only this browser's own can check a proof.
    if (!isOwnBrowserToken(saved.token)) await upgradeLauncherToken(saved);
    const control = readLauncherControl(saved.environmentId);
    if (control === null) continue;
    const heard = await one(control);
    const { answer } = heard;
    if (heard.yes !== null) return heard;
    if (answer === "ended") for (const listener of endedListeners) listener(control.environmentId);
    if (RANK.indexOf(answer) < RANK.indexOf(best)) best = answer;
  }
  return { answer: best, yes: null };
}

const isYes = (answer: PortAnswer) => answer === "yes" || answer === "still";
const ELSEWHERE: Asked = { still: true, answer: null };

export async function askServer(url: string, since?: Asked): Promise<Asked> {
  if (!onThisComputer(url)) return ELSEWHERE;
  const { answer, yes } = await ask(url, (since?.answer ?? null) as Yes | null);
  answered(url, answer);
  if (yes === null) throw new ServerNotProved(answer);
  return { still: answer === "still", answer: yes };
}

/** Whether the server has its port now: the connection's own tries wait longer each time, so while it is down this is asked in between (ReconnectWhenBack.tsx). */
export async function askAgain(url: string): Promise<boolean> {
  const { answer, yes } = await ask(url);
  answered(url, answer);
  return yes !== null;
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
