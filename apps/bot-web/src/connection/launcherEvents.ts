/**
 * The launcher's state as one stream (docs/design/launcher-events.md): `GET /v1/stream` pushes each
 * watched GET path's answer (a topic) as it changes, after a snapshot on every connect.
 *
 *   reduceEvents(state, event)        the pure reducer: snapshot, change (a gap asks for a resync),
 *                                     lost (the stream is down) and local (a write's own answer)
 *   topicFamily(def)                  one Effect atom family per resource: `Resource<A>` per launcher
 *                                     and argument, watching its topic while it has readers
 *   useLauncherTopic(family, arg)     that atom for the active launcher
 *   applyTopic / refreshTopic / peekTopic   a write's answer, a read now, the value outside React
 *   followTopic(topic, onResult, fallback)   a store with its own shape (handoffs, rooms) fed by the stream
 *
 *   useCatchingUp()           `now` from the moment a tab let its stream go until it has heard again
 *   useStreamTrouble()        why a visible tab isn't live, for the one line that says it
 *
 * A tab holds the stream only while it is seen and has a place (launcherPlaces.ts). Without, it opens
 * one once a minute, takes the snapshot and closes it: one short call for everything it watches.
 *
 * One hub per launcher (its control record) holds the watched topics and the one stream. While the
 * stream is down (a 503, the network, a silent stream) every watched topic is read with a plain GET
 * at each try, so a screen always gets an answer; an older launcher with no stream (404) gets one
 * slow poll instead, and a store following a topic falls back to its own beat there.
 */
import { useAtomValue } from "@effect/atom-react";
import { makeControlClient, PROOF_TIMEOUT_MS, type ControlResult } from "@open-bots/bot-kit/control";
import { Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";

import { launcherControlClient, readLauncherControl, useLauncherControl, type LauncherControl } from "./control";
import { askForStream, LauncherNotProved } from "./launcherGate";
import { limited, wantPlace, type PlaceState } from "./launcherPlaces";

/** A topic's answer on the wire: the GET's result. */
export type TopicResult = { readonly ok: true; readonly value: unknown } | Extract<ControlResult<never>, { ok: false }>;

/** A topic's latest answer and its last good value (what stays true while the launcher doesn't answer). */
export interface TopicEntry {
  readonly result: TopicResult;
  readonly last: { readonly value: unknown } | null;
}

export type StreamStatus = "connecting" | "live" | "fallback" | "lost";

export interface EventsState {
  readonly status: StreamStatus;
  readonly seq: number;
  readonly topics: ReadonlyMap<string, TopicEntry>;
}

export type LauncherEvent =
  | { readonly type: "snapshot"; readonly seq: number; readonly topics: Readonly<Record<string, TopicResult>> }
  | { readonly type: "change"; readonly seq: number; readonly topic: string; readonly result: TopicResult }
  | { readonly type: "lost"; readonly status?: "lost" | "fallback" }
  | { readonly type: "local"; readonly topic: string; readonly result: TopicResult };

export const INITIAL_EVENTS: EventsState = { status: "connecting", seq: 0, topics: new Map() };

const same = (a: TopicResult, b: TopicResult) => JSON.stringify(a) === JSON.stringify(b);

function withResult(topics: Map<string, TopicEntry>, topic: string, result: TopicResult): void {
  const previous = topics.get(topic);
  if (previous !== undefined && same(previous.result, result)) return;
  topics.set(topic, { result, last: result.ok ? { value: result.value } : (previous?.last ?? null) });
}

/**
 * The next state. `resync`: the stream skipped an event (a `change` out of order, or before any
 * snapshot), so the client must reconnect for a fresh snapshot.
 */
export function reduceEvents(state: EventsState, event: LauncherEvent): { readonly state: EventsState; readonly resync: boolean } {
  const topics = new Map(state.topics);
  switch (event.type) {
    case "snapshot":
      for (const [topic, result] of Object.entries(event.topics)) withResult(topics, topic, result);
      return { state: { status: "live", seq: event.seq, topics }, resync: false };
    case "change":
      if (state.status !== "live" || event.seq !== state.seq + 1) return { state: { ...state, status: "connecting" }, resync: true };
      withResult(topics, event.topic, event.result);
      return { state: { ...state, seq: event.seq, topics }, resync: false };
    case "lost":
      // Each topic keeps its answer until its own read says otherwise (the stream is only the carrier).
      return { state: { status: event.status ?? "lost", seq: 0, topics }, resync: false };
    case "local":
      withResult(topics, event.topic, event.result);
      return { state: { ...state, topics }, resync: false };
  }
}

// ---- the stream ------------------------------------------------------------------------------

/** Waits before the next try while the launcher doesn't answer: 1 s … 30 s. */
const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;
/** The one slow poll, while a launcher has no stream. */
export const FALLBACK_POLL_MS = 60_000;
/** How often a tab that holds no stream looks. */
export const POLL_MS = 60_000;
/** The launcher beats every 20 s: this long without a byte, the stream is gone. */
const SILENCE_MS = 50_000;
/** A stream asked for this long ago that hasn't opened: something keeps the browser's connections (tabs from before this one let go). */
const STUCK_MS = 8_000;
/** A tab without a place says so after this long: a place often frees in a moment. */
const SAY_AFTER_MS = 3_000;
/** A topic nobody reads any more is dropped from the stream this much later (a route change re-reads it). */
const LINGER_MS = 2_000;
/** Topics added within this long open one stream together (a page mounting its parts). */
const GATHER_MS = 50;

/**
 * A hub is one launcher (its environment and URL), never one key: a browser's launcher key changes
 * (another tab paired and saved a new one, an old shared key swapped for this browser's own) while
 * stores that follow a topic (rooms, handoffs) still hold the record they started with. Keyed by the
 * token, each change left the old hub's stream open beside the new one: one more held connection per
 * tab per pairing, until Chrome's six per origin were all streams and nothing reached the launcher.
 */
const keyOf = (control: LauncherControl) => `${control.environmentId} ${control.url}`;

interface Hub {
  readonly watch: (topic: string, listener: () => void) => () => void;
  readonly entry: (topic: string) => TopicEntry | undefined;
  readonly dispatch: (event: LauncherEvent) => void;
  readonly read: (topic: string) => Promise<void>;
  readonly status: () => StreamStatus;
  readonly catchingUp: () => CatchingUp;
  readonly trouble: () => StreamTrouble | null;
  /** Hears `catchingUp` and `trouble` change. */
  readonly onStanding: (listener: () => void) => () => void;
  /** The record this launcher is reached with now (a new key): an open stream moves to it. */
  readonly retarget: (control: LauncherControl) => void;
}

/** `tabs`: every place is taken by other tabs. `stuck`: this tab has one, and nothing gets through. */
export type StreamTrouble = "tabs" | "stuck";

/**
 * Whether what the launcher told this tab may be old. `now`: it let its stream go, and hasn't heard since.
 * `late`: it is seen, and still hasn't after a second. null: current.
 */
export type CatchingUp = "now" | "late" | null;
const LATE_MS = 1_000;

const hubs = new Map<string, Hub>();

function parseBlock(block: string): LauncherEvent | null {
  const event = /^event: (.+)$/mu.exec(block)?.[1];
  const data = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).replace(/^ /u, ""))
    .join("\n");
  if ((event !== "snapshot" && event !== "change") || data === "") return null;
  try {
    return { type: event, ...(JSON.parse(data) as object) } as LauncherEvent;
  } catch {
    return null;
  }
}

function makeHub(initial: LauncherControl): Hub {
  let control = initial;
  /** The record to call with: the one saved now for this launcher when it has one (another tab's new key). */
  const current = (): LauncherControl => {
    const saved = readLauncherControl(control.environmentId);
    if (saved !== null && saved.url === control.url && (saved.token !== control.token || saved.device !== control.device)) control = saved;
    return control;
  };
  let state = INITIAL_EVENTS;
  const wanted = new Map<string, number>();
  const listeners = new Map<string, Set<() => void>>();
  let abort: AbortController | null = null;
  /** The topic set the open stream was asked for. */
  let streaming = "";
  /**
   * A stream asked for that hasn't said anything yet, for SILENCE_MS at most. Another topic waits for its first
   * word: a slow launcher may be about to answer, and closing it would start the whole wait over.
   */
  let awaited: ReturnType<typeof setTimeout> | null = null;
  /** The watched set changed meanwhile. */
  let behind = false;
  const awaitFirst = () => {
    settleFirst();
    awaited = setTimeout(() => settleFirst() && reconnect(), SILENCE_MS);
  };
  /** Ends that wait. True when the stream is to be asked for again. */
  const settleFirst = (): boolean => {
    if (awaited !== null) clearTimeout(awaited);
    awaited = null;
    const was = behind;
    behind = false;
    return was;
  };
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let linger: ReturnType<typeof setTimeout> | null = null;
  let place: PlaceState = "asking";
  /** Asked for with the first topic, given back with the last. */
  let givePlaceBack: (() => void) | null = null;
  let catchingUp: CatchingUp = null;
  let lateTimer: ReturnType<typeof setTimeout> | null = null;
  let trouble: StreamTrouble | null = null;
  let troubleTimer: ReturnType<typeof setTimeout> | null = null;
  const standing = new Set<() => void>();
  const tell = () => {
    for (const listener of standing) listener();
  };
  const setCatchingUp = (next: CatchingUp) => {
    if (lateTimer !== null) clearTimeout(lateTimer);
    lateTimer = null;
    if (catchingUp === next) return;
    catchingUp = next;
    tell();
  };
  const setTrouble = (next: StreamTrouble | null, afterMs = 0) => {
    if (troubleTimer !== null) clearTimeout(troubleTimer);
    troubleTimer = null;
    if (next === trouble) return;
    if (afterMs > 0) {
      troubleTimer = setTimeout(() => setTrouble(next), afterMs);
      return;
    }
    trouble = next;
    tell();
  };
  const seen = () => typeof document === "undefined" || document.visibilityState !== "hidden";

  /** Every update a topic took; a read applies only if none came while it was out (it would be older). */
  const versions = new Map<string, number>();
  const dispatch = (event: LauncherEvent) => {
    const before = state.topics;
    const next = reduceEvents(state, event);
    state = next.state;
    for (const [topic, entry] of state.topics) if (before.get(topic) !== entry) versions.set(topic, (versions.get(topic) ?? 0) + 1);
    for (const [topic, set] of listeners) if (before.get(topic) !== state.topics.get(topic)) for (const listener of set) listener();
    if (event.type === "snapshot" && seen()) setCatchingUp(null);
    if (next.resync) reconnect();
  };

  /** Whether the launcher answered. */
  const readNow = async (topic: string): Promise<boolean> => {
    const started = versions.get(topic) ?? 0;
    const result = await launcherControlClient(current())?.read(topic);
    if (result === undefined) return false;
    if ((versions.get(topic) ?? 0) === started) dispatch({ type: "local", topic, result: result.ok ? { ok: true, value: result.value } : result });
    return result.ok || result.status !== 0;
  };
  const read = async (topic: string) => void (await readNow(topic));
  /** Each topic by its own GET; all answered while the tab is seen, it is as current as a snapshot makes it. */
  const readAll = () => {
    void Promise.all([...wanted.keys()].map(readNow)).then((answered) => {
      if (catchingUp !== null && seen() && answered.every(Boolean)) setCatchingUp(null);
    });
  };

  const later = (ms: number, run: () => void) => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      run();
    }, ms);
  };

  const pollAll = () => {
    readAll();
    later(FALLBACK_POLL_MS, pollAll);
  };

  /** `once`: the snapshot only, then the connection is let go (a tab with no place). */
  async function run(mine: AbortController, topics: ReadonlyArray<string>, once: boolean) {
    let silence: ReturnType<typeof setTimeout> | null = null;
    let ended = () => {};
    let late = false;
    const heard = () => {
      if (silence !== null) clearTimeout(silence);
      silence = setTimeout(() => mine.abort(), SILENCE_MS);
    };
    const from = performance.now();
    // The launcher's own proof comes in a moment: a question that found no answer in its time says something is in the way.
    if (!once && limited(control)) setTrouble("stuck", PROOF_TIMEOUT_MS);
    try {
      const key = current();
      const asked = await askForStream(key, mine.signal);
      if (!once && abort === mine && limited(control)) setTrouble("stuck", Math.max(1, STUCK_MS - (performance.now() - from)));
      if (abort === mine) awaitFirst();
      const opened = await makeControlClient({ ...key, fetch: asked.fetch }).stream(topics, { signal: mine.signal });
      if (!opened.ok) {
        // An older launcher has no stream: read the topics with plain GETs, slowly.
        if (opened.status === 404 || opened.status === 405) {
          if (abort !== mine) return;
          settleFirst();
          dispatch({ type: "lost", status: "fallback" });
          pollAll();
          return;
        }
        throw new Error(opened.error);
      }
      heard();
      if (!once) {
        ended = asked.opened();
        setTrouble(null);
      }
      failures = 0;
      const reader = opened.value.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        heard();
        buffer += value.replace(/\r\n/gu, "\n");
        let at: number;
        while ((at = buffer.indexOf("\n\n")) !== -1) {
          const event = parseBlock(buffer.slice(0, at));
          buffer = buffer.slice(at + 2);
          if (event !== null && abort === mine) dispatch(event);
          const changed = event !== null && abort === mine && settleFirst();
          if (once && event !== null) {
            if (abort === mine) abort = null;
            mine.abort();
            return changed ? reconnect() : later(POLL_MS, reconnect);
          }
          if (changed) return reconnect();
        }
      }
    } catch (error) {
      late = error instanceof LauncherNotProved && error.late;
      // offline, the launcher restarting or refusing the stream (a 503, a token it no longer takes), or a silent stream
    } finally {
      ended();
      if (silence !== null) clearTimeout(silence);
    }
    if (abort !== mine) return;
    settleFirst();
    abort = null;
    streaming = "";
    // It answered, if only with a no: nothing keeps this tab from the launcher.
    if (!once) setTrouble(late && limited(control) ? "stuck" : null);
    dispatch({ type: "lost" });
    // Meanwhile each topic is read on its own: its value, or the GET's own failure (unreachable, a refused token).
    readAll();
    // A hidden tab waits to be seen again (`wake`), so a phone in a pocket doesn't keep dialling.
    if (!seen()) return place === "away" ? later(POLL_MS, reconnect) : undefined;
    const delay = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]!;
    failures += 1;
    later(delay, reconnect);
  }

  function reconnect() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    settleFirst();
    abort?.abort();
    abort = null;
    const topics = place === "asking" || place === "stored" ? [] : [...wanted.keys()].sort();
    streaming = topics.join("\n");
    if (topics.length === 0) return;
    const mine = new AbortController();
    abort = mine;
    void run(mine, topics, place !== "held");
  }

  const onPlace = (next: PlaceState) => {
    const before = place;
    place = next;
    setTrouble(next === "none" ? "tabs" : null, next === "none" ? SAY_AFTER_MS : 0);
    if (next === "away" || next === "stored") {
      setCatchingUp("now");
      if (timer !== null) clearTimeout(timer);
      timer = null;
      settleFirst();
      const open = abort;
      abort = null;
      streaming = "";
      open?.abort();
      if (next === "stored") return;
      if (state.status === "fallback") return later(FALLBACK_POLL_MS, pollAll);
      // Opened in the background: it has nothing to show yet. Else its first look is somewhere within the
      // next minute, so tabs hidden together don't all ask at once.
      const nothingYet = [...wanted.keys()].some((topic) => !state.topics.has(topic));
      return later(nothingYet ? 0 : POLL_MS * (0.25 + Math.random() * 0.75), reconnect);
    }
    if (catchingUp !== null) lateTimer ??= setTimeout(() => setCatchingUp("late"), LATE_MS);
    if (state.status === "fallback") {
      if (before === "away" || before === "stored") pollAll();
      return;
    }
    // Its first place comes while the page still mounts its parts: one stream for them all.
    if (before === "asking") return follow(true);
    reconnect();
  };

  /** The stream follows the watched set: added topics soon (a page's mounts in one stream), dropped ones after a linger. */
  function follow(added: boolean) {
    if (linger !== null) clearTimeout(linger);
    linger = null;
    const sync = () => {
      if (wanted.size === 0) {
        reconnect();
        givePlaceBack?.();
        givePlaceBack = null;
        place = "asking";
        setTrouble(null);
        setCatchingUp(null);
        return;
      }
      if ([...wanted.keys()].sort().join("\n") === streaming) return;
      if (state.status === "fallback") {
        for (const topic of wanted.keys()) if (!state.topics.has(topic)) void read(topic);
        return;
      }
      if (awaited !== null) {
        behind = true;
        return;
      }
      reconnect();
    };
    linger = setTimeout(sync, added ? GATHER_MS : LINGER_MS);
  }

  if (typeof window !== "undefined") {
    const wake = () => {
      if (seen() && place !== "away" && place !== "stored" && abort === null && wanted.size > 0 && state.status !== "fallback") reconnect();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
  }

  return {
    watch(topic, listener) {
      wanted.set(topic, (wanted.get(topic) ?? 0) + 1);
      let set = listeners.get(topic);
      if (set === undefined) listeners.set(topic, (set = new Set()));
      set.add(listener);
      givePlaceBack ??= wantPlace(control, onPlace);
      follow(true);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(topic);
        const count = (wanted.get(topic) ?? 1) - 1;
        if (count > 0) wanted.set(topic, count);
        else wanted.delete(topic);
        follow(false);
      };
    },
    entry: (topic) => state.topics.get(topic),
    dispatch,
    read,
    status: () => state.status,
    catchingUp: () => catchingUp,
    trouble: () => trouble,
    onStanding: (listener) => {
      standing.add(listener);
      return () => standing.delete(listener);
    },
    retarget(next) {
      // A caller holding an older record than the one saved now changes nothing (current() wins).
      const saved = readLauncherControl(next.environmentId);
      const want = saved !== null && saved.url === next.url ? saved : next;
      if (want.token === control.token && want.device === control.device) return;
      control = want;
      // The stream open on the old key closes, and the next one goes out on this one.
      if (abort !== null) reconnect();
    },
  };
}

function hubFor(control: LauncherControl): Hub {
  const key = keyOf(control);
  let hub = hubs.get(key);
  if (hub === undefined) hubs.set(key, (hub = makeHub(control)));
  else hub.retarget(control);
  return hub;
}

// ---- atoms -----------------------------------------------------------------------------------

/** A resource as a screen reads it. `value` on an error: the last good one, or null. */
export type Resource<A> =
  | { readonly status: "no-control" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: A }
  | { readonly status: "error"; readonly value: A | null; readonly error: string; readonly httpStatus: number; readonly code?: string };

export interface TopicDef<Arg, A> {
  readonly path: (arg: Arg) => string;
  readonly normalize: (raw: unknown) => A;
}

const NO_CONTROL: Resource<never> = { status: "no-control" };
const LOADING: Resource<never> = { status: "loading" };
const NO_CONTROL_ATOM = Atom.make<Resource<never>>(NO_CONTROL);

/** The raw entry of one topic on one launcher (key: `<launcher key>\n<path>`), watched while read. */
const rawTopicAtom = Atom.family((key: string) => {
  const at = key.lastIndexOf("\n");
  const hub = hubs.get(key.slice(0, at));
  const topic = key.slice(at + 1);
  return Atom.readable((get): TopicEntry | null => {
    if (hub === undefined) return null;
    get.addFinalizer(hub.watch(topic, () => get.setSelf(hub.entry(topic) ?? null)));
    return hub.entry(topic) ?? null;
  }).pipe(Atom.withLabel(`launcher-topic:${topic}`));
});

export function toResource<A>(entry: TopicEntry | null, normalize: (raw: unknown) => A): Resource<A> {
  if (entry === null) return LOADING;
  if (entry.result.ok) return { status: "ready", value: normalize(entry.result.value) };
  const { status, error, code } = entry.result;
  return { status: "error", value: entry.last === null ? null : normalize(entry.last.value), error, httpStatus: status, ...(code === undefined ? {} : { code }) };
}

export interface TopicFamily<Arg, A> {
  readonly def: TopicDef<Arg, A>;
  readonly atom: (control: LauncherControl | null, arg: Arg | null) => Atom.Atom<Resource<A>>;
}

/** One atom family per resource: its `Resource<A>` per launcher and argument. */
export function topicFamily<Arg, A>(def: TopicDef<Arg, A>): TopicFamily<Arg, A> {
  const family = Atom.family((key: string) => Atom.make((get): Resource<A> => toResource(get(rawTopicAtom(key)), def.normalize)));
  return {
    def,
    atom: (control, arg) => {
      if (control === null || arg === null) return NO_CONTROL_ATOM;
      hubFor(control);
      return family(`${keyOf(control)}\n${def.path(arg)}`);
    },
  };
}

/** A resource of the active launcher (or `control`'s), live while the component shows it. */
export function useLauncherTopic<Arg, A>(family: TopicFamily<Arg, A>, arg: Arg | null, control?: LauncherControl | null): Resource<A> {
  const active = useLauncherControl();
  return useAtomValue(family.atom(control === undefined ? active : control, arg));
}

const ofHub = <A,>(control: LauncherControl | null, read: (hub: Hub) => A, none: A): A => {
  const hub = control === null ? undefined : hubs.get(keyOf(control));
  return hub === undefined ? none : read(hub);
};
function useStanding<A>(read: (hub: Hub) => A, none: A): A {
  const control = useLauncherControl();
  return useSyncExternalStore(
    (listener) => (control === null ? () => {} : hubFor(control).onStanding(listener)),
    () => ofHub(control, read, none),
    () => none,
  );
}
/** Both, for one launcher (tests read them outside React). */
export const standingOf = (control: LauncherControl): { readonly catchingUp: CatchingUp; readonly trouble: StreamTrouble | null } => ({ catchingUp: hubFor(control).catchingUp(), trouble: hubFor(control).trouble() });
export const useCatchingUp = (): CatchingUp => useStanding((hub) => hub.catchingUp(), null);
export const useStreamTrouble = (): StreamTrouble | null => useStanding((hub) => hub.trouble(), null);

/** The resource now, outside React (null: no launcher token). */
export function peekTopic<Arg, A>(family: TopicFamily<Arg, A>, arg: Arg, control: LauncherControl | null = readLauncherControl()): Resource<A> {
  if (control === null) return NO_CONTROL;
  return toResource(hubFor(control).entry(family.def.path(arg)) ?? null, family.def.normalize);
}

/** A write's own answer (the launcher's stream will say the same shortly). */
export function applyTopic<Arg, A>(family: TopicFamily<Arg, A>, arg: Arg, value: A, control: LauncherControl | null = readLauncherControl()): void {
  if (control !== null) hubFor(control).dispatch({ type: "local", topic: family.def.path(arg), result: { ok: true, value } });
}

/** Reads the topic now with a plain GET (after a change the launcher can't see, e.g. one made in T3). */
export function refreshTopic<Arg, A>(family: TopicFamily<Arg, A>, arg: Arg, control: LauncherControl | null = readLauncherControl()): Promise<void> {
  return control === null ? Promise.resolve() : hubFor(control).read(family.def.path(arg));
}

export interface TopicFollow {
  /** Whether the answers come from the stream (false until the first one, and from an older launcher). */
  readonly streamed: () => boolean;
  readonly stop: () => void;
}

/**
 * One topic for a store outside React with its own shape (handoffs, rooms): `onResult` gets the
 * answer the stream holds now and every change after it. When the launcher can't stream it (an
 * older one has no stream, or answers `not_watchable` for this topic) or there is no launcher
 * token, `fallback()` runs once and the store reads the topic its own way, on its own beat.
 */
export function followTopic(topic: string, onResult: (result: TopicResult) => void, fallback: () => void, control: LauncherControl | null = readLauncherControl()): TopicFollow {
  let streamed = false;
  let fellBack = false;
  let off: (() => void) | null = null;
  const stop = () => {
    off?.();
    off = null;
  };
  const fallBack = () => {
    streamed = false;
    if (fellBack) return;
    fellBack = true;
    // The store reads it from now on: the hub stops reading it too.
    stop();
    fallback();
  };
  if (control === null) {
    fallBack();
    return { streamed: () => false, stop };
  }
  const hub = hubFor(control);
  let delivered: TopicEntry | undefined;
  const deliver = () => {
    if (fellBack) return;
    if (hub.status() === "fallback") return fallBack();
    const entry = hub.entry(topic);
    if (entry === undefined || entry === delivered) return;
    delivered = entry;
    if (!entry.result.ok && entry.result.code === "not_watchable") return fallBack();
    streamed = true;
    onResult(entry.result);
  };
  off = hub.watch(topic, deliver);
  deliver();
  return { streamed: () => streamed, stop };
}
