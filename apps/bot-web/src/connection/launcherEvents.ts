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
 * One hub per launcher (its control record) holds the watched topics and the one stream. While the
 * stream is down (a 503, the network, a silent stream) every watched topic is read with a plain GET
 * at each try, so a screen always gets an answer; an older launcher with no stream (404) gets one
 * slow poll instead, and a store following a topic falls back to its own beat there.
 */
import { useAtomValue } from "@effect/atom-react";
import type { ControlResult } from "@open-bots/bot-kit/control";
import { Atom } from "effect/reactivity";

import { launcherControlClient, readLauncherControl, useLauncherControl, type LauncherControl } from "./control";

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
/** The one slow poll, only while the stream can't connect. */
export const FALLBACK_POLL_MS = 60_000;
/** The launcher beats every 20 s: this long without a byte, the stream is gone. */
const SILENCE_MS = 50_000;
/** A topic nobody reads any more is dropped from the stream this much later (a route change re-reads it). */
const LINGER_MS = 2_000;
/**
 * A tab nobody is looking at holds the stream only this long, then opens it again for as long once
 * every HIDDEN_BEAT_MS (its title still counts who needs you). Each open stream is one of the six
 * connections a browser allows to the launcher: with six tabs open, every other request of every
 * tab (a Save, a page's own read) waited for as long as they stayed open.
 */
export const HIDDEN_HOLD_MS = 5_000;
export const HIDDEN_BEAT_MS = 60_000;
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
  /** The record this launcher is reached with now (a new key): an open stream moves to it. */
  readonly retarget: (control: LauncherControl) => void;
}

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
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let linger: ReturnType<typeof setTimeout> | null = null;
  let hold: ReturnType<typeof setTimeout> | null = null;

  /** Every update a topic took; a read applies only if none came while it was out (it would be older). */
  const versions = new Map<string, number>();
  const dispatch = (event: LauncherEvent) => {
    const before = state.topics;
    const next = reduceEvents(state, event);
    state = next.state;
    for (const [topic, entry] of state.topics) if (before.get(topic) !== entry) versions.set(topic, (versions.get(topic) ?? 0) + 1);
    for (const [topic, set] of listeners) if (before.get(topic) !== state.topics.get(topic)) for (const listener of set) listener();
    if (next.resync) reconnect();
  };

  const read = async (topic: string) => {
    const started = versions.get(topic) ?? 0;
    const result = await launcherControlClient(current())?.read(topic);
    if (result === undefined || (versions.get(topic) ?? 0) !== started) return;
    dispatch({ type: "local", topic, result: result.ok ? { ok: true, value: result.value } : result });
  };

  const later = (ms: number, run: () => void) => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      run();
    }, ms);
  };

  const pollAll = () => {
    for (const topic of wanted.keys()) void read(topic);
    later(FALLBACK_POLL_MS, pollAll);
  };

  async function run(mine: AbortController, topics: ReadonlyArray<string>) {
    let silence: ReturnType<typeof setTimeout> | null = null;
    const heard = () => {
      if (silence !== null) clearTimeout(silence);
      silence = setTimeout(() => mine.abort(), SILENCE_MS);
    };
    try {
      const opened = await launcherControlClient(current())!.stream(topics, { signal: mine.signal });
      if (!opened.ok) {
        // An older launcher has no stream: read the topics with plain GETs, slowly.
        if (opened.status === 404 || opened.status === 405) {
          if (abort !== mine) return;
          dispatch({ type: "lost", status: "fallback" });
          pollAll();
          return;
        }
        throw new Error(opened.error);
      }
      heard();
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
        }
      }
    } catch {
      // offline, the launcher restarting or refusing the stream (a 503, a token it no longer takes), or a silent stream
    } finally {
      if (silence !== null) clearTimeout(silence);
    }
    if (abort !== mine) return;
    abort = null;
    streaming = "";
    dispatch({ type: "lost" });
    // Meanwhile each topic is read on its own: its value, or the GET's own failure (unreachable, a refused token).
    for (const topic of wanted.keys()) void read(topic);
    // A hidden tab waits to be seen again (`wake`), so a phone in a pocket doesn't keep dialling.
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const delay = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]!;
    failures += 1;
    later(delay, reconnect);
  }

  /** Closes the open stream without a word: every topic keeps its answer. */
  const letGo = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const open = abort;
    abort = null;
    streaming = "";
    open?.abort();
  };

  /** In a hidden tab: the stream goes in a moment, and comes back for its next beat (or as the tab is seen, `wake`). */
  const restSoon = () => {
    if (hold !== null) clearTimeout(hold);
    hold = null;
    if (typeof document === "undefined" || document.visibilityState !== "hidden") return;
    hold = setTimeout(() => {
      hold = null;
      if (abort === null) return;
      letGo();
      later(HIDDEN_BEAT_MS, reconnect);
    }, HIDDEN_HOLD_MS);
  };

  function reconnect() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    abort?.abort();
    abort = null;
    const topics = [...wanted.keys()].sort();
    streaming = topics.join("\n");
    if (topics.length === 0) return;
    const mine = new AbortController();
    abort = mine;
    restSoon();
    void run(mine, topics);
  }

  /** The stream follows the watched set: added topics soon (a page's mounts in one stream), dropped ones after a linger. */
  const follow = (added: boolean) => {
    if (linger !== null) clearTimeout(linger);
    linger = null;
    const sync = () => {
      if ([...wanted.keys()].sort().join("\n") === streaming) return;
      if (state.status === "fallback") {
        for (const topic of wanted.keys()) if (!state.topics.has(topic)) void read(topic);
        return;
      }
      reconnect();
    };
    linger = setTimeout(sync, added ? GATHER_MS : LINGER_MS);
  };

  if (typeof window !== "undefined") {
    const wake = () => {
      if (document.visibilityState !== "hidden" && abort === null && wanted.size > 0 && state.status !== "fallback") reconnect();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    document.addEventListener("visibilitychange", restSoon);
    // A page kept in the back/forward cache (a full Chrome keeps the last few) keeps its fetches
    // open: its stream would hold one of the six connections the browser allows to the launcher
    // until it is evicted, and a few of them leave a newer page's requests queued with nothing
    // drawn. It closes as the page is put away and opens again if the page is shown. (A pagehide
    // that keeps nothing, an unload, needs nothing: Chrome ends that page's fetches itself.)
    window.addEventListener("pagehide", (event) => {
      if (!(event as PageTransitionEvent).persisted) return;
      letGo();
    });
    window.addEventListener("pageshow", (event) => {
      if ((event as PageTransitionEvent).persisted) wake();
    });
  }

  return {
    watch(topic, listener) {
      wanted.set(topic, (wanted.get(topic) ?? 0) + 1);
      let set = listeners.get(topic);
      if (set === undefined) listeners.set(topic, (set = new Set()));
      set.add(listener);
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
