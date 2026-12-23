/**
 * Which tabs may hold a connection to the launcher open. A browser opens six to one address at most, for
 * all its tabs together, and each tab holds one for as long as it hears the launcher's stream: with six
 * open, every other call waited for ever (Settings, the Bots, a seventh tab's everything). So:
 *
 *   - a hidden tab holds none (launcherEvents.ts reads once a minute meanwhile). It lets go a few seconds
 *     after it was hidden, so going from tab to tab costs nothing, and at once when a visible tab waits;
 *   - a visible tab needs one of a few places, each a Web Lock: the browser gives it up for a tab that is
 *     closed, crashed or discarded. With none free it waits its turn and works without.
 *
 *   wantPlace(key, onState, { extra })   asks for a place until the returned function is called
 *
 * A tab can hold more than its stream: a Bot's live screen and the apps feed take a place each. Those are
 * `extra`: they give theirs up for another tab's stream, so what every page needs comes first.
 *
 * A page opened as 127.0.0.1 and one opened as localhost have locks of their own, but share the six in
 * Chrome and Safari (Firefox gives each six): four places for the one and one for the other leave a
 * connection free whatever is open.
 *
 * Not limited: a phone or another computer (its launcher is reached over HTTPS, which carries many calls
 * on one connection), and the desktop app's main window, whose notices come from it while it is hidden.
 * Every page lets go when it is put away for Back.
 * Where the browser has no Web Locks every visible tab holds its connection.
 */

/**
 * `asking`: not known yet. `held`: open it. `none`: visible, every place is taken. `away`: hidden, close it.
 * `stored`: put away for Back, close it and ask for nothing (a call left open would end that).
 */
export type PlaceState = "asking" | "held" | "none" | "away" | "stored";

/** A tab hidden for less than this keeps its place. */
export const LET_GO_MS = 5_000;
const PLACES = { here: 4, otherSpelling: 1 } as const;
const CHANNEL = "openbots:launcher-places";

type Free = () => void;
const webLocks = (): LockManager | null => (typeof navigator === "undefined" ? null : ((navigator as { locks?: LockManager }).locks ?? null));

/** The desktop app's main window (its preload's bridge, `~/lib/desktop`, read here: that module leads back to this one). */
const desktopMain = (): boolean => typeof window !== "undefined" && (window as { openbotsDesktop?: { readonly role?: string } }).openbotsDesktop?.role === "main";
/** Whether a connection for `key` counts against the six this browser has for the computer it runs on. */
export const limited = (key: { readonly device?: boolean }): boolean => key.device !== true && !desktopMain();

/** Holds the lock `name` until the returned function is called; null when it wasn't given. */
function hold(locks: LockManager, name: string, options: LockOptions): Promise<Free | null> {
  return new Promise((resolve) => {
    locks
      .request(name, options, (lock) => {
        if (lock === null) return resolve(null);
        return new Promise<void>((free) => resolve(free));
      })
      .catch(() => resolve(null));
  });
}

/** One of `names` that is free now, or null. */
async function takeFree(locks: LockManager, names: ReadonlyArray<string>): Promise<Free | null> {
  for (const name of names) {
    const free = await hold(locks, name, { ifAvailable: true });
    if (free !== null) return free;
  }
  return null;
}

/** One of `names`, whichever is free first, in turn with the other tabs that wait; null once `signal` aborts. `waits`: it starts to wait. */
async function takeInTurn(locks: LockManager, names: ReadonlyArray<string>, signal: AbortSignal, waits: () => void): Promise<Free | null> {
  waits();
  // One tab at a time waits for the places themselves, the others for their turn at that.
  const turn = await hold(locks, `${names[0]}:turn`, { signal });
  if (turn === null) return null;
  const others = new AbortController();
  try {
    return await new Promise<Free | null>((resolve) => {
      let done = false;
      if (signal.aborted) return resolve(null);
      signal.addEventListener("abort", () => (others.abort(), resolve(null)), { once: true });
      for (const name of names) {
        void hold(locks, name, { signal: others.signal }).then((free) => {
          if (free === null) return;
          if (done || signal.aborted) return free();
          done = true;
          resolve(free);
          others.abort();
        });
      }
      // Those that would give one up may have heard while another tab was before this one.
      waits();
    });
  } finally {
    turn();
  }
}

/**
 * What tabs tell each other: `needed` (a visible tab waits for its stream), `kept` (a hidden tab keeps its
 * place a moment), `freed` (a place was given up).
 */
type Word = "needed" | "kept" | "freed";
/** An `extra` without a place tries again after a place was freed, a moment later so a waiting stream has it first, and this often (a closed tab says nothing). */
const EXTRA_AGAIN_MS = 5_000;

export function wantPlace(key: { readonly url: string; readonly device?: boolean }, onState: (state: PlaceState) => void, options: { readonly extra?: boolean } = {}): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    onState("held");
    return () => undefined;
  }
  const page = document;
  const frame = window;
  const extra = options.extra === true;
  const bound = limited(key);
  const locks = bound ? webLocks() : null;
  const count = frame.location?.hostname === "127.0.0.1" ? PLACES.here : PLACES.otherSpelling;
  const names = Array.from({ length: count }, (_, at) => `openbots:launcher-place:${new URL(key.url).port}:${at}`);
  let channel: BroadcastChannel | null = null;
  let state: PlaceState = "asking";
  let free: Free | null = null;
  let waiting: AbortController | null = null;
  let leaving: ReturnType<typeof setTimeout> | null = null;
  let again: ReturnType<typeof setTimeout> | null = null;
  /** Put away for Back (the back/forward cache): as hidden, at once. */
  let putAway = false;
  const seen = () => !putAway && (!bound || page.visibilityState !== "hidden");
  const tell = (word: Word) => channel?.postMessage(word);
  const say = (next: PlaceState) => {
    if (next === state) return;
    state = next;
    onState(next);
  };
  const stay = () => {
    if (leaving !== null) clearTimeout(leaving);
    leaving = null;
  };
  const tryAgain = (ms: number) => {
    if (again !== null) clearTimeout(again);
    again = setTimeout(() => {
      again = null;
      void ask();
    }, ms);
  };
  async function ask() {
    if (free !== null || waiting !== null || !seen()) return;
    if (locks === null) {
      free = () => undefined;
      return say("held");
    }
    const mine = new AbortController();
    waiting = mine;
    let got = await takeFree(locks, names);
    if (got === null && waiting === mine) {
      if (extra) {
        waiting = null;
        say("none");
        return tryAgain(EXTRA_AGAIN_MS);
      }
      got = await takeInTurn(locks, names, mine.signal, () => {
        if (waiting !== mine) return;
        say("none");
        tell("needed");
      });
    }
    if (waiting !== mine) return got?.();
    waiting = null;
    if (got === null) return;
    free = got;
    say("held");
  }
  const letGo = (next: PlaceState = putAway ? "stored" : "away") => {
    stay();
    if (again !== null) clearTimeout(again);
    again = null;
    waiting?.abort();
    waiting = null;
    const held = free;
    free = null;
    // The connection first: whoever gets the place opens its own at once.
    say(next);
    held?.();
    if (held !== null) tell("freed");
  };
  const look = () => {
    if (seen()) {
      stay();
      return void ask();
    }
    if (free === null || putAway) return letGo();
    tell("kept");
    leaving ??= setTimeout(() => letGo(), LET_GO_MS);
  };
  const onWord = (word: Word) => {
    if (word === "freed") return extra && free === null && again !== null ? tryAgain(200 + Math.random() * 300) : undefined;
    // Only one that found none free: one that is still asking may get another, and the two would take turns for ever.
    if (word === "kept") return state === "none" && !extra ? tell("needed") : undefined;
    if (free === null) return;
    if (!seen()) return letGo();
    // Another tab's stream waits, and this is only a screen or the apps feed.
    if (!extra) return;
    letGo("none");
    tryAgain(EXTRA_AGAIN_MS);
  };
  // Closed while the page is put away: a message would end that.
  const listen = () => {
    if (locks === null || typeof BroadcastChannel === "undefined") return;
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent) => onWord(event.data as Word);
  };
  const deafen = () => {
    channel?.close();
    channel = null;
  };
  const onHide = (event: Event) => {
    if (!(event as PageTransitionEvent).persisted) return;
    putAway = true;
    look();
    deafen();
  };
  const onShow = () => {
    if (!putAway) return;
    putAway = false;
    listen();
    look();
  };
  page.addEventListener("visibilitychange", look);
  frame.addEventListener("pagehide", onHide);
  frame.addEventListener("pageshow", onShow);
  // Taken now, while the page is here: a place can be given back on a timer after a test's page is gone.
  const pageOff = page.removeEventListener.bind(page);
  const frameOff = frame.removeEventListener.bind(frame);
  listen();
  look();
  return () => {
    pageOff("visibilitychange", look);
    frameOff("pagehide", onHide);
    frameOff("pageshow", onShow);
    // Nobody hears of it any more.
    state = "away";
    letGo("away");
    deafen();
  };
}
