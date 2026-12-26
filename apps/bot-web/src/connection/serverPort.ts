/**
 * Before this page sends anything to the server on this computer, it asks the launcher whether
 * OpenBots' own server holds that port (bot-kit control/serverProof.ts), and sends nothing without a
 * proved yes. While the server is down any program can take its port, and the page's retries would
 * hand it this browser's session. The adapter calls `askServer` on every road (its askFirst.ts).
 *
 *   askServer(url)          resolves when the server at `url` may be sent something; rejects otherwise
 *   whilePairing(key, run)  `run` pairs with a key not saved yet and saves it: its own requests are asked about with it
 *   useServerPort(url)      the last answer about that server's port, for what the screens say
 *   useSlowAnswer(url)      whether an answer about it takes long: the connection waits for it meanwhile
 *   askAgain(url)           asks again while the connection is down; true when it can work now
 *   needsKey(server, key)   pairing with that server would need a launcher key this browser hasn't got
 *   lacksKey(server)        a server on this computer this browser has no key to ask about
 *   onEnded(listener)       the launcher proved this browser was signed out
 *
 * A yes counts only for the server whose key it was proved with. A program on the launcher's port may
 * have given this browser a key of its own (it connected there by mistake), and can prove that one: it
 * must not get the sign-in of another server saved at that address, nor one from before that key.
 *
 * A server anywhere else (a phone, another computer: through remote access) is never asked about:
 * the launcher's gate checks that road itself.
 */
import { askServerPort, isOwnBrowserToken, PROOF_FRESH_MS, type ProofSince, type ServerPortAnswer } from "@open-bots/bot-kit/control";
import { onIpv4, onThisComputer, savedServers, type Asked } from "@open-bots/t3-adapter";
import { useSyncExternalStore } from "react";

import { launcherKeyOfThisPage, readLauncherControl, upgradeLauncherToken, type LauncherControl } from "./control";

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
  /** Nobody answered (the adapter's askFirst.ts): the launcher is busy, slow, stopped, or out of reach. */
  get unanswered(): boolean {
    return this.answer === "silent" || this.answer === "late" || this.answer === "busy";
  }
}

type Key = Pick<LauncherControl, "url" | "token" | "away">;
/** The pairing under way: the key it was given, which nothing saves until the server is known, its end, and whether this browser had a sign-in that it may replace. */
let pairing: { readonly key: Key; readonly over: Promise<void>; readonly replaces: boolean } | null = null;

export async function whilePairing<A>(key: Key | null, run: () => Promise<A>): Promise<A> {
  if (key === null) return run();
  let end = () => {};
  const mine = { key, over: new Promise<void>((resolve) => (end = resolve)), replaces: savedHere().length > 0 };
  pairing = mine;
  try {
    return await run();
  } finally {
    if (pairing === mine) pairing = null;
    end();
  }
}

const answers = new Map<string, PortAnswer>();
const listeners = new Set<() => void>();
const endedListeners = new Set<(environmentId: string) => void>();
const hostOf = (url: string) => new URL(onIpv4(url)).host;

function answered(url: string, answer: PortAnswer): void {
  const host = hostOf(url);
  if (answer === "still") answer = "yes";
  // To a person both are a launcher that doesn't answer.
  if (answer === "late") answer = "silent";
  // Somebody answered, and it is no yes: that says more than how long it took.
  if (answer !== "yes" && answer !== "silent" && answer !== "busy") slow.delete(host);
  // Asked too often says nothing new: the last answer stands on the screen.
  if (answer === "busy" || answers.get(host) === answer) return;
  answers.set(host, answer);
  changed();
}

export function onEnded(listener: (environmentId: string) => void): () => void {
  endedListeners.add(listener);
  return () => endedListeners.delete(listener);
}

/** What counts when several servers were saved at one address: the answer that says most. */
const RANK: ReadonlyArray<PortAnswer> = ["ended", "taken", "no", "unproved", "busy", "late", "silent", "no-key"];

/** A yes: which key's launcher said it, and what to ask it about later. */
interface Yes {
  readonly token: string;
  readonly since: ProofSince | null;
}
interface Heard {
  readonly answer: PortAnswer;
  readonly yes: Yes | null;
}

/** The servers on this computer that this browser has saved. */
function savedHere(): ReadonlyArray<{ readonly environmentId: string; readonly host: string }> {
  try {
    return savedServers(window.localStorage).flatMap(({ environmentId, httpBaseUrl }) => (URL.canParse(httpBaseUrl) && onThisComputer(httpBaseUrl) ? [{ environmentId, host: hostOf(httpBaseUrl) }] : []));
  } catch {
    return [];
  }
}
/** Those at the address of `url`: usually one. */
const savedAt = (url: string): ReadonlyArray<string> => savedHere().flatMap(({ environmentId, host }) => (host === hostOf(url) ? [environmentId] : []));
/** Other servers saved at the address of this one. */
export function savedBeside(environmentId: string): ReadonlyArray<string> {
  const all = savedHere();
  const host = all.find((server) => server.environmentId === environmentId)?.host;
  return all.flatMap((server) => (server.host === host && server.environmentId !== environmentId ? [server.environmentId] : []));
}
const keyOf = (environmentId: string): LauncherControl | null => {
  const control = readLauncherControl(environmentId);
  return control === null || control.device ? null : control;
};

const not = (answer: PortAnswer): Heard => ({ answer, yes: null });
let reloading = false;

async function ask(url: string, before: Yes | null = null, forPairing = false, asking: Asking = (question) => question): Promise<Heard> {
  const { port } = new URL(url);
  const serverPort = Number(port || 80);
  const one = async (key: Key): Promise<Heard> => {
    const since = before?.token === key.token ? (before.since ?? undefined) : undefined;
    const question = askServerPort({ launcherUrl: onIpv4(key.url), token: key.token, origin: window.location.origin, serverPort, since, away: key.away });
    // A pairing's own is about its key: no screen shows it.
    const reply = await asking(forPairing && pairing !== null ? question : timed(url, question));
    return { answer: reply.answer, yes: isYes(reply.answer) ? { token: key.token, since: reply.since } : null };
  };
  if (forPairing && pairing !== null) return one(pairing.key);
  // Any other request waits for a pairing's end. If that saved another key it isn't sent: it may still
  // carry the sign-in the pairing replaced. The new connection tries again (pairServer.ts).
  if (pairing !== null) {
    const keys = () => JSON.stringify(savedAt(url).map((environmentId) => [environmentId, keyOf(environmentId)?.token]));
    const earlier = keys();
    let replaces = false;
    while (pairing !== null) {
      replaces ||= pairing.replaces;
      await pairing.over;
    }
    if (replaces && keys() !== earlier) return not("busy");
  }
  const heard: Array<Heard> = [];
  for (const environmentId of savedAt(url)) {
    const saved = keyOf(environmentId);
    if (saved === null) {
      heard.push(not("no-key"));
      continue;
    }
    const own = launcherKeyOfThisPage(environmentId);
    if (saved.token !== own?.token) {
      // Connected again in another tab: this page asks with the key its own sign-in came with, and
      // once that is good for nothing it loads the new one.
      const said = own === null ? not("no-key") : await one(own);
      if (["no-key", "unproved", "ended"].includes(said.answer) && !reloading) {
        reloading = true;
        window.location.reload();
      }
      heard.push(said);
      continue;
    }
    // A key from before each browser had its own is swapped first: only this browser's own can check a proof.
    if (!isOwnBrowserToken(saved.token)) await upgradeLauncherToken(saved);
    const key = keyOf(environmentId);
    const said = key === null ? not("no-key") : await one(key);
    if (said.answer === "ended") for (const listener of endedListeners) listener(environmentId);
    heard.push(said);
  }
  const no = heard.filter(({ yes }) => yes === null).map(({ answer }) => answer);
  if (heard.length > 0 && no.length === 0) return heard[0]!;
  const best = no.toSorted((a, b) => RANK.indexOf(a) - RANK.indexOf(b))[0] ?? "no-key";
  // Two servers saved at one address, and only one of them proved: its yes doesn't speak for the other.
  const mixed = no.length < heard.length && ["ended", "unproved", "no-key"].includes(best);
  return not(mixed ? "unproved" : best);
}

/** A question out for this long shows: as long as T3 gives the server for its own first answer. Past PROOF_FRESH_MS the launcher counts as silent. */
const SLOW_MS = 3_000;
type Asking = <A>(question: Promise<A>) => Promise<A>;
/** How slow the launcher is about a port: by its last answer, or by the one still to come. */
const slow = new Map<string, "slow" | "silent">();
const changed = () => {
  for (const listener of listeners) listener();
};
/** `asked`, noting whether its answer takes long. A quick one ends that. */
async function timed<A>(url: string, asked: Promise<A>): Promise<A> {
  const host = hostOf(url);
  let took = false;
  const timers = [
    setTimeout(() => {
      took = true;
      if (slow.has(host)) return;
      slow.set(host, "slow");
      changed();
    }, SLOW_MS),
    setTimeout(() => {
      slow.set(host, "silent");
      changed();
    }, PROOF_FRESH_MS),
  ];
  try {
    return await asked;
  } finally {
    for (const timer of timers) clearTimeout(timer);
    if (!took && slow.delete(host)) changed();
  }
}

const isYes = (answer: PortAnswer) => answer === "yes" || answer === "still";
const ELSEWHERE: Asked = { still: true, answer: null };

export async function askServer(url: string, since?: Asked, forPairing = false, asking?: Asking): Promise<Asked> {
  if (!onThisComputer(url)) return ELSEWHERE;
  // A pairing's answer is about its own key, not this browser's.
  const aside = forPairing && pairing !== null;
  const { answer, yes } = await ask(url, (since?.answer ?? null) as Yes | null, forPairing, asking);
  if (!aside) answered(url, answer);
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
 * (`key`) nor this browser has a launcher key to ask with. A pairing code alone carries none, and a
 * key the launcher doesn't know any more, or ended, gets no yes.
 */
export function needsKey(url: string, key: Key | null = null): boolean {
  try {
    if (!onThisComputer(url) || key !== null) return false;
    const last = answers.get(hostOf(url));
    return last === "unproved" || last === "ended" || savedAt(url).every((environmentId) => keyOf(environmentId) === null);
  } catch {
    return false;
  }
}

/** Whether this browser reaches that server only with a launcher key it doesn't have: it reads as signed out. */
export function lacksKey(server: { readonly environmentId: string; readonly httpBaseUrl: string | null }): boolean {
  return server.httpBaseUrl !== null && onThisComputer(server.httpBaseUrl) && readLauncherControl(server.environmentId) === null && pairing === null;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
/** A launcher this slow reads as silent, between its yeses too: the page can't use it yet. */
const answerAt = (host: string): PortAnswer | null => (slow.get(host) === "silent" ? "silent" : (answers.get(host) ?? null));
export function useServerPort(url: string | null | undefined): PortAnswer | null {
  return useSyncExternalStore(
    subscribe,
    () => (url && URL.canParse(url) ? answerAt(hostOf(url)) : null),
    () => null,
  );
}
export function useSlowAnswer(url: string | null | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => Boolean(url && URL.canParse(url) && slow.has(hostOf(url))),
    () => false,
  );
}
