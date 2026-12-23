/**
 * This browser's launcher key goes to the launcher's port only once the launcher there proved that it is this
 * browser's own (bot-kit control/serverProof.ts). While OpenBots is stopped any program can take that port, and
 * an open page's retries would hand it the key.
 *
 *   launcherFetch(key)    `fetch` for the calls that carry `key`: asks first, then sends
 *   askForStream(key)     the same for the event stream: `fetch` opens it, and `opened()` says it is open. While it
 *                         stays open to the launcher that answered first, no other call asks. `opened()` returns
 *                         what to call when the stream ended
 *
 * A phone's key goes through remote access, whose gate checks that road. A key from before each browser had its
 * own can't be checked this way: control.ts `upgradeLauncherToken` swaps it on load.
 */
import { askServerPort, isOwnBrowserToken, PROOF_TIMEOUT_MS, type ProofSince } from "@open-bots/bot-kit/control";
import { onIpv4, onThisComputer } from "@open-bots/t3-adapter";

interface Key {
  readonly url: string;
  readonly token: string;
  readonly device?: boolean;
}

/** Nothing was sent: what came from the launcher's port instead of a proof. */
// @effect-diagnostics-next-line extendsNativeError:off - thrown where a fetch's own failure would be
export class LauncherNotProved extends Error {
  /** The question found no way there in all its time, not even a refusal: something holds the browser's connections. */
  readonly stuck: boolean;
  constructor(answer: string, waitedMs: number) {
    super(`Nothing was sent to OpenBots' own port: ${answer}.`);
    this.name = "LauncherNotProved";
    this.stuck = answer === "silent" && waitedMs >= PROOF_TIMEOUT_MS - 100;
  }
}

/** How many open streams stand for the launcher that has this key. */
const known = new Map<string, number>();
const asking = new Map<string, Promise<ProofSince | null>>();
const keyOf = (key: Key) => `${onIpv4(key.url)} ${key.token}`;
const checked = (key: Key) => key.device !== true && isOwnBrowserToken(key.token) && onThisComputer(key.url);
const ask = (key: Key, since?: ProofSince) => askServerPort({ launcherUrl: onIpv4(key.url), token: key.token, origin: window.location.origin, serverPort: "launcher", since });
const addressOf = (input: string | URL | Request) => onIpv4(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

/** Resolves once `key`'s launcher proved itself; calls made while a question is out share it. */
function prove(key: Key): Promise<ProofSince | null> {
  const id = keyOf(key);
  const under = asking.get(id);
  if (under !== undefined) return under;
  const from = performance.now();
  const question = ask(key)
    .then(({ answer, since }) => {
      // `ended`: its own launcher, which signed this browser out. It refuses the key itself (401), and the page says so.
      if (answer !== "yes" && answer !== "ended") throw new LauncherNotProved(answer, performance.now() - from);
      return since;
    })
    .finally(() => asking.delete(id));
  asking.set(id, question);
  return question;
}

export function launcherFetch(key: Key): typeof globalThis.fetch {
  return (input, init) => {
    // At once: a page that goes away has no later turn for its last word.
    if (!checked(key)) return fetch(input, init);
    if (known.has(keyOf(key))) return fetch(addressOf(input), init);
    return prove(key).then(() => {
      init?.signal?.throwIfAborted();
      return fetch(addressOf(input), init);
    });
  };
}

export async function askForStream(key: Key): Promise<{ readonly fetch: typeof globalThis.fetch; readonly opened: () => () => void }> {
  if (!checked(key)) return { fetch: (input, init) => fetch(input, init), opened: () => () => undefined };
  const since = await prove(key);
  return {
    fetch: (input, init) => fetch(addressOf(input), init),
    opened: () => {
      const id = keyOf(key);
      let open = true;
      let counted = false;
      // The stream may have reached another launcher than the one that answered: only its `still` says it didn't.
      if (since !== null) {
        void ask(key, since).then(({ answer }) => {
          if (!open || answer !== "still") return;
          counted = true;
          known.set(id, (known.get(id) ?? 0) + 1);
        });
      }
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
