/**
 * This browser's launcher key goes to the launcher's port only once the launcher there proved that it is this
 * browser's own (bot-kit control/serverProof.ts). While OpenBots is stopped any program can take that port, and
 * an open page's retries would hand it the key.
 *
 *   launcherFetch(key)    `fetch` for the calls that carry `key`: asks first, then sends
 *   askForStream(key)     the same for the event stream: `fetch` opens it, and `opened()` says it is open. While it
 *                         stays open to the launcher that answered first, no other call asks. `opened()` returns
 *                         what to call when the stream ended
 *   onLauncherBack(fn)    `fn` runs once each time a launcher answers again after a call to it failed
 *   useLauncherBack(failed)  how often that was while `failed`: in a read's effect, a failed read goes again then
 *
 * A slow launcher is waited for: a question that got no answer in time is asked again, with a new nonce, for as
 * long as someone waits. A port nobody holds and a wrong proof end the wait at once, and so does the caller's signal.
 *
 * A phone's key goes through remote access, whose gate checks that road. A key from before each browser had its
 * own can't be checked this way: control.ts `upgradeLauncherToken` swaps it on load.
 */
import { askServerPort, isOwnBrowserToken, type ProofSince } from "@open-bots/bot-kit/control";
import { onIpv4, onThisComputer } from "@open-bots/t3-adapter";
import { useEffect, useState } from "react";

interface Key {
  readonly url: string;
  readonly token: string;
  readonly device?: boolean;
  readonly away?: boolean;
}

/** Nothing was sent: what came from the launcher's port instead of a proof. */
// @effect-diagnostics-next-line extendsNativeError:off - thrown where a fetch's own failure would be
export class LauncherNotProved extends Error {
  constructor(answer: string) {
    super(`Nothing was sent to OpenBots' own port: ${answer}.`);
    this.name = "LauncherNotProved";
  }
}

/** How many open streams stand for the launcher that has this key. */
const known = new Map<string, number>();
/** The question out for each key, and how many wait for it. */
const asking = new Map<string, { readonly answer: Promise<ProofSince | null>; waiting: number }>();
const keyOf = (key: Key) => `${onIpv4(key.url)} ${key.token}`;
const checked = (key: Key) => key.device !== true && isOwnBrowserToken(key.token) && onThisComputer(key.url);
const ask = (key: Key, since?: ProofSince) => askServerPort({ launcherUrl: onIpv4(key.url), token: key.token, origin: window.location.origin, serverPort: "launcher", since, away: key.away });
const addressOf = (input: string | URL | Request) => onIpv4(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

/** The keys whose launcher didn't answer the last call. */
const lost = new Set<string>();
const backListeners = new Set<() => void>();
export function onLauncherBack(listener: () => void): () => void {
  backListeners.add(listener);
  return () => backListeners.delete(listener);
}
/** Only while `failed`: a read that worked and went again would tell the others it is back, and they it, without end. */
export function useLauncherBack(failed: boolean): number {
  const [times, setTimes] = useState(0);
  useEffect(() => (failed ? onLauncherBack(() => setTimes((before) => before + 1)) : undefined), [failed]);
  return times;
}
/** `sending`, noting whether the launcher answered. */
function noted(key: Key, signal: AbortSignal | null | undefined, sending: Promise<Response>): Promise<Response> {
  const id = keyOf(key);
  return sending.then(
    (response) => {
      if (lost.delete(id)) for (const listener of [...backListeners]) listener();
      return response;
    },
    (error: unknown) => {
      if (signal?.aborted !== true) lost.add(id);
      throw error;
    },
  );
}

/** Resolves once `key`'s launcher proved itself; calls made while a question is out share it. */
async function prove(key: Key, signal?: AbortSignal | null): Promise<ProofSince | null> {
  signal?.throwIfAborted();
  const id = keyOf(key);
  let question = asking.get(id);
  if (question === undefined) {
    const mine = { waiting: 0, answer: Promise.resolve<ProofSince | null>(null) };
    const untilAnswered = async () => {
      let reply = await ask(key);
      while (reply.answer === "late" && mine.waiting > 0) reply = await ask(key);
      asking.delete(id);
      // `ended`: its own launcher, which signed this browser out. It refuses the key itself (401), and the page says so.
      if (reply.answer !== "yes" && reply.answer !== "ended") throw new LauncherNotProved(reply.answer);
      return reply.since;
    };
    mine.answer = untilAnswered();
    // Its last waiter may have gone.
    mine.answer.catch(() => undefined);
    asking.set(id, (question = mine));
  }
  const shared = question;
  shared.waiting += 1;
  let stop = () => {};
  try {
    return await Promise.race([
      shared.answer,
      new Promise<never>((_resolve, reject) => {
        stop = () => reject(signal?.reason);
        signal?.addEventListener("abort", stop, { once: true });
      }),
    ]);
  } finally {
    signal?.removeEventListener("abort", stop);
    shared.waiting -= 1;
  }
}

export function launcherFetch(key: Key): typeof globalThis.fetch {
  return (input, init) => {
    // At once: a page that goes away has no later turn for its last word.
    if (!checked(key)) return noted(key, init?.signal, fetch(input, init));
    if (known.has(keyOf(key))) return noted(key, init?.signal, fetch(addressOf(input), init));
    return noted(
      key,
      init?.signal,
      prove(key, init?.signal).then(() => fetch(addressOf(input), init)),
    );
  };
}

export async function askForStream(key: Key, signal?: AbortSignal): Promise<{ readonly fetch: typeof globalThis.fetch; readonly opened: () => () => void }> {
  if (!checked(key)) return { fetch: (input, init) => noted(key, init?.signal, fetch(input, init)), opened: () => () => undefined };
  const since = await prove(key, signal);
  return {
    fetch: (input, init) => noted(key, init?.signal, fetch(addressOf(input), init)),
    opened: () => {
      const id = keyOf(key);
      let open = true;
      let counted = false;
      // The stream may have reached another launcher than the one that answered: only its `still` says it didn't.
      const confirm = async (first: ProofSince) => {
        let { answer } = await ask(key, first);
        while (open && answer === "late") answer = (await ask(key, first)).answer;
        if (!open || answer !== "still") return;
        counted = true;
        known.set(id, (known.get(id) ?? 0) + 1);
      };
      if (since !== null) void confirm(since);
      return () => {
        open = false;
        if (!counted) return;
        counted = false;
        const left = (known.get(id) ?? 1) - 1;
        if (left > 0) known.set(id, left);
        else known.delete(id);
      };
    },
  };
}
