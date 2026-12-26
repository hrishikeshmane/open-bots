/**
 * The launcher's stream as the app reads it: the reducer (snapshot, change, a gap's resync, a lost
 * stream), and a resource atom fed by `GET /v1/stream` or, from an older launcher, by one slow poll.
 */
import { AtomRegistry } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { INITIAL_EVENTS, reduceEvents, type EventsState, type LauncherEvent } from "./launcherEvents";

const ok = (value: unknown) => ({ ok: true as const, value });
const run = (events: ReadonlyArray<LauncherEvent>, from: EventsState = INITIAL_EVENTS) => {
  let state = from;
  let resync = false;
  for (const event of events) {
    const next = reduceEvents(state, event);
    state = next.state;
    resync ||= next.resync;
  }
  return { state, resync };
};

describe("reduceEvents", () => {
  it("takes a snapshot, then changes in order", () => {
    const { state, resync } = run([
      { type: "snapshot", seq: 1, topics: { "/v1/health": ok({ launcher: "1" }), "/v1/devices": { ok: false, status: 403, error: "Change this on your computer.", code: "local_only" } } },
      { type: "change", seq: 2, topic: "/v1/health", result: ok({ launcher: "2" }) },
    ]);
    expect(resync).toBe(false);
    expect(state.status).toBe("live");
    expect(state.topics.get("/v1/health")?.result).toEqual(ok({ launcher: "2" }));
    expect(state.topics.get("/v1/devices")?.result).toMatchObject({ ok: false, code: "local_only" });
  });

  it("asks for a resync on a gap, and keeps what it had until the new snapshot", () => {
    const live = run([{ type: "snapshot", seq: 1, topics: { "/v1/health": ok({ launcher: "1" }) } }]).state;
    const gap = run([{ type: "change", seq: 3, topic: "/v1/health", result: ok({ launcher: "3" }) }], live);
    expect(gap.resync).toBe(true);
    expect(gap.state.topics.get("/v1/health")?.result).toEqual(ok({ launcher: "1" }));
    const resynced = run([{ type: "snapshot", seq: 1, topics: { "/v1/health": ok({ launcher: "3" }) } }], gap.state);
    expect(resynced.state.status).toBe("live");
    expect(resynced.state.topics.get("/v1/health")?.result).toEqual(ok({ launcher: "3" }));
  });

  it("a change before any snapshot is a gap too", () => {
    expect(run([{ type: "change", seq: 1, topic: "/v1/health", result: ok({}) }]).resync).toBe(true);
  });

  it("a lost stream keeps every topic's answer (each topic's own read replaces it)", () => {
    const { state } = run([{ type: "snapshot", seq: 1, topics: { "/v1/notifications": ok({ tokenSet: true }) } }, { type: "lost" }]);
    expect(state.status).toBe("lost");
    expect(state.topics.get("/v1/notifications")).toEqual({ result: ok({ tokenSet: true }), last: { value: { tokenSet: true } } });
  });

  it("an equal answer keeps the same entry (nothing re-renders)", () => {
    const first = run([{ type: "snapshot", seq: 1, topics: { "/v1/health": ok({ launcher: "1" }) } }]).state;
    const again = run([{ type: "change", seq: 2, topic: "/v1/health", result: ok({ launcher: "1" }) }], first).state;
    expect(again.topics.get("/v1/health")).toBe(first.topics.get("/v1/health"));
  });
});

// ---- a resource atom on a stubbed launcher --------------------------------------------------

const encoder = new TextEncoder();

/**
 * A launcher stub: `GET /v1/stream` answers a body the test writes to (or a 404, a 503, nothing at
 * all); other GETs answer `gets`. `offline()`: from then on nothing answers.
 */
function launcher(options: { readonly stream: "sse" | 404 | 503 | "unreachable" } = { stream: "sse" }) {
  const streams: Array<{ readonly url: string; readonly push: (event: string, data: unknown) => void; readonly end: () => void }> = [];
  const gets: Array<string> = [];
  let down = false;
  const fetchStub = vi.fn(async (input: string | URL, _init?: RequestInit) => {
    const url = new URL(String(input));
    if (down) throw new TypeError("Failed to fetch");
    if (url.pathname === "/v1/stream") {
      if (options.stream === 404) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
      if (options.stream === 503) return new Response("busy", { status: 503 });
      if (options.stream === "unreachable") throw new TypeError("Failed to fetch");
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
      streams.push({ url: url.search, push: (event, data) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)), end: () => controller.close() });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    gets.push(url.pathname);
    return new Response(JSON.stringify({ ok: true, api: 1, launcher: `poll-${gets.length}`, t3Version: null }), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchStub);
  const streamCalls = () => fetchStub.mock.calls.filter(([input]) => new URL(String(input)).pathname === "/v1/stream").length;
  return { streams, gets, fetchStub, streamCalls, offline: () => void (down = true) };
}

let port = 4900;
/** A fresh launcher record per test (each gets its own hub). */
const control = () => ({ environmentId: "env", url: `http://127.0.0.1:${(port += 1)}`, token: "t", device: false });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a resource atom", () => {
  it("watches its topic on the stream while read, and follows each change", async () => {
    const stub = launcher();
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const atom = healthTopic.atom(control(), true);
    const seen: Array<unknown> = [];
    const off = registry.subscribe(atom, (value) => seen.push(value), { immediate: true });
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    expect(decodeURIComponent(stub.streams[0]!.url)).toBe("?topic=/v1/health");
    expect(registry.get(atom)).toEqual({ status: "loading" });
    stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "a" }) } });
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "a" }) }));
    stub.streams[0]!.push("change", { seq: 2, topic: "/v1/health", result: ok({ launcher: "b" }) });
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "b" }) }));
    expect(stub.gets).toEqual([]);
    off();
  });

  it("a topic added while its first word is awaited doesn't start the wait over: one new stream for all, after that word", async () => {
    const stub = launcher();
    const { healthTopic, notificationsTopic, routineClockTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const record = control();
    const offs = [registry.subscribe(healthTopic.atom(record, true), () => {}, { immediate: true })];
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    for (const topic of [notificationsTopic, routineClockTopic]) offs.push(registry.subscribe(topic.atom(record, true) as never, () => {}, { immediate: true }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(stub.streams).toHaveLength(1);
    stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "a" }) } });
    await vi.waitFor(() => expect(stub.streams).toHaveLength(2));
    expect(registry.get(healthTopic.atom(record, true))).toMatchObject({ status: "ready" });
    expect(decodeURIComponent(stub.streams[1]!.url)).toBe("?topic=/v1/health&topic=/v1/notifications&topic=/v1/routines/clock");
    // Said once: the next stream isn't asked for again without another change.
    stub.streams[1]!.push("snapshot", { seq: 1, topics: {} });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(stub.streams).toHaveLength(2);
    for (const off of offs) off();
  });

  it("nor is it waited for without end: past the silence that ends a stream, the topic gets its own", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stub = launcher();
    const { healthTopic, notificationsTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const record = control();
    let asked = 0;
    stub.fetchStub.mockImplementation(() => ((asked += 1), new Promise<Response>(() => {})));
    const offs = [registry.subscribe(healthTopic.atom(record, true), () => {}, { immediate: true })];
    await vi.advanceTimersByTimeAsync(100);
    expect(asked).toBe(1);
    offs.push(registry.subscribe(notificationsTopic.atom(record, true), () => {}, { immediate: true }));
    await vi.advanceTimersByTimeAsync(49_000);
    expect(asked).toBe(1);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(asked).toBe(2);
    for (const off of offs) off();
  });

  it("reconnects for a fresh snapshot after a gap", async () => {
    const stub = launcher();
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const atom = healthTopic.atom(control(), true);
    const off = registry.subscribe(atom, () => {}, { immediate: true });
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "a" }) } });
    stub.streams[0]!.push("change", { seq: 5, topic: "/v1/health", result: ok({ launcher: "skipped" }) });
    await vi.waitFor(() => expect(stub.streams).toHaveLength(2));
    stub.streams[1]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "c" }) } });
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "c" }) }));
    off();
  });

  it("when the stream drops, reads the topic with a GET meanwhile and tries the stream again", async () => {
    const stub = launcher();
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const atom = healthTopic.atom(control(), true);
    const off = registry.subscribe(atom, () => {}, { immediate: true });
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "a" }) } });
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "a" }) }));
    stub.streams[0]!.end();
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "poll-1" }) }));
    await vi.waitFor(() => expect(stub.streams).toHaveLength(2), { timeout: 3_000 });
    off();
  });

  it("a stream the launcher refuses (a 503) never leaves a topic loading: its GET answers, and the stream is tried again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stub = launcher({ stream: 503 });
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const atom = healthTopic.atom(control(), true);
    const off = registry.subscribe(atom, () => {}, { immediate: true });
    await vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "poll-1" }) }));
    expect(stub.streamCalls()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stub.streamCalls()).toBe(2);
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "poll-2" }) }));
    off();
  });

  it("when nothing answers, says the computer is out of reach and keeps the last value", async () => {
    const stub = launcher();
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const atom = healthTopic.atom(control(), true);
    const off = registry.subscribe(atom, () => {}, { immediate: true });
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "a" }) } });
    await vi.waitFor(() => expect(registry.get(atom)).toMatchObject({ status: "ready" }));
    stub.offline();
    stub.streams[0]!.end();
    await vi.waitFor(() => expect(registry.get(atom)).toMatchObject({ status: "error", httpStatus: 0, code: "unreachable", value: { launcher: "a" } }));
    off();
  });

  it("falls back to one slow poll when the launcher has no stream", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stub = launcher({ stream: 404 });
    const { FALLBACK_POLL_MS } = await import("./launcherEvents");
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const atom = healthTopic.atom(control(), true);
    const off = registry.subscribe(atom, () => {}, { immediate: true });
    await vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "poll-1" }) }));
    expect(stub.gets).toEqual(["/v1/health"]);
    await vi.advanceTimersByTimeAsync(FALLBACK_POLL_MS - 1_000);
    expect(stub.gets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "poll-2" }) }));
    off();
  });

  it("closes the stream once nothing has read its topics for two seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stub = launcher();
    const { computerTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const record = control();
    const off = registry.subscribe(computerTopic.atom(record, "scout"), () => {}, { immediate: true });
    await vi.advanceTimersByTimeAsync(100);
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    const signal = (stub.fetchStub.mock.calls[0]![1] as RequestInit).signal!;
    off();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(signal.aborted, "a page that comes back at once finds it open").toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
  });
});

describe("one launcher, a new key", () => {
  it("keeps one stream when the browser's key changes under a store that follows a topic: the old key's stream closes, the next one carries the new key", async () => {
    const stub = launcher();
    const { followTopic } = await import("./launcherEvents");
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const record = control();
    // A store (rooms, handoffs) follows on the record it started with…
    const follow = followTopic("/v1/rooms", () => {}, vi.fn(), record);
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    // …then another tab pairs and this browser's launcher key changes; the page reads with the new one.
    const off = registry.subscribe(healthTopic.atom({ ...record, token: "t2" }, true), () => {}, { immediate: true });
    const live = () =>
      stub.fetchStub.mock.calls
        .filter(([input]) => new URL(String(input)).pathname === "/v1/stream")
        .map(([, init]) => init as RequestInit)
        .filter((init) => !init.signal!.aborted)
        .map((init) => (init.headers as Record<string, string>).authorization);
    await vi.waitFor(() => expect(live()).toEqual(["Bearer t2"]), { timeout: 4_000 });
    off();
    follow.stop();
  });
});

describe("a store following a topic", () => {
  it("gets each answer from the stream and sends no request of its own", async () => {
    const stub = launcher();
    const { followTopic } = await import("./launcherEvents");
    const seen: Array<unknown> = [];
    const fallback = vi.fn();
    const follow = followTopic("/v1/handoffs?open=1", (result) => seen.push(result), fallback, control());
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    expect(decodeURIComponent(stub.streams[0]!.url)).toBe("?topic=/v1/handoffs?open=1");
    expect(follow.streamed()).toBe(false);
    stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/handoffs?open=1": ok({ records: [] }) } });
    await vi.waitFor(() => expect(seen).toEqual([ok({ records: [] })]));
    stub.streams[0]!.push("change", { seq: 2, topic: "/v1/handoffs?open=1", result: ok({ records: ["r1"] }) });
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toEqual(ok({ records: ["r1"] }));
    expect(follow.streamed()).toBe(true);
    expect(fallback).not.toHaveBeenCalled();
    expect(stub.gets).toEqual([]);
    follow.stop();
  });

  it("falls back once when an older launcher can't watch the topic, and ignores the stream for it after", async () => {
    const stub = launcher();
    const { followTopic } = await import("./launcherEvents");
    const seen: Array<unknown> = [];
    const fallback = vi.fn();
    const follow = followTopic("/v1/rooms", (result) => seen.push(result), fallback, control());
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    const refused = { ok: false, status: 400, error: "not a path a stream can watch", code: "not_watchable" };
    stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/rooms": refused } });
    await vi.waitFor(() => expect(fallback).toHaveBeenCalledTimes(1));
    stub.streams[0]!.push("change", { seq: 2, topic: "/v1/rooms", result: refused });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
    expect(follow.streamed()).toBe(false);
    follow.stop();
  });

  it("on a launcher with no stream (404) falls back to the store's own beat, once, and the hub stops reading it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stub = launcher({ stream: 404 });
    const { FALLBACK_POLL_MS, followTopic } = await import("./launcherEvents");
    const seen: Array<unknown> = [];
    const fallback = vi.fn();
    const follow = followTopic("/v1/rooms", (result) => seen.push(result), fallback, control());
    await vi.advanceTimersByTimeAsync(500);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(follow.streamed()).toBe(false);
    const reads = stub.gets.length;
    await vi.advanceTimersByTimeAsync(FALLBACK_POLL_MS);
    expect(stub.gets).toHaveLength(reads);
    expect(fallback).toHaveBeenCalledTimes(1);
    follow.stop();
  });

  it("while the launcher refuses the stream (a 503), the store gets the topic's GET answer", async () => {
    const stub = launcher({ stream: 503 });
    const { followTopic } = await import("./launcherEvents");
    const seen: Array<unknown> = [];
    const fallback = vi.fn();
    const follow = followTopic("/v1/rooms", (result) => seen.push(result), fallback, control());
    await vi.waitFor(() => expect(seen).toEqual([ok(expect.objectContaining({ launcher: "poll-1" }))]));
    expect(stub.gets).toEqual(["/v1/rooms"]);
    expect(fallback).not.toHaveBeenCalled();
    follow.stop();
  });

  it("without a launcher record, falls back at once", async () => {
    const { followTopic } = await import("./launcherEvents");
    const fallback = vi.fn();
    const follow = followTopic("/v1/rooms", () => {}, fallback, null);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(follow.streamed()).toBe(false);
  });
});

describe("a tab that isn't seen, or has no place", () => {
  /** A page's window and document (the hub listens on them when it starts), and what the hub says of itself. */
  const page = async (stream: Parameters<typeof launcher>[0] = undefined, token = "t") => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const win = Object.assign(new EventTarget(), { location: { hostname: "127.0.0.1" } });
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", doc);
    const stub = launcher(stream);
    const events = await import("./launcherEvents");
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const record = { ...control(), token };
    const open = () => registry.subscribe(healthTopic.atom(record, true), () => {}, { immediate: true });
    const signal = (index: number) => (stub.fetchStub.mock.calls.filter(([input]) => String(input).includes("/v1/stream"))[index]![1] as RequestInit).signal!;
    const turn = (next: "visible" | "hidden") => {
      doc.visibilityState = next;
      doc.dispatchEvent(new Event("visibilitychange"));
    };
    const move = (type: "pagehide" | "pageshow", persisted: boolean) => win.dispatchEvent(Object.assign(new Event(type), { persisted }));
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    const answer = (index: number, name: string) => stub.streams[index]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: name }) } });
    const shown = () => (registry.get(healthTopic.atom(record, true)) as { value?: { launcher: string } }).value?.launcher;
    return { stub, record, open, signal, turn, move, pass, answer, shown, standing: () => events.standingOf(record), POLL_MS: events.POLL_MS };
  };
  /** Another tab's hold on every place of this launcher. */
  const fill = async (url: string) => {
    const free: Array<() => void> = [];
    for (let at = 0; at < 4; at += 1) {
      await new Promise<void>((resolve) => void navigator.locks.request(`openbots:launcher-place:${new URL(url).port}:${at}`, () => (resolve(), new Promise<void>((done) => free.push(done)))));
    }
    return () => free.splice(0).forEach((done) => done());
  };
  const landed = async (check: () => void) => vi.waitFor(check, { timeout: 3_000 });

  it("put away for Back it closes its stream at once and asks for nothing, and shown again it opens a new one", async () => {
    const tab = await page();
    const off = tab.open();
    await landed(() => expect(tab.stub.streams).toHaveLength(1));
    // A pagehide that keeps nothing (an unload) leaves it to the browser.
    tab.move("pagehide", false);
    expect(tab.signal(0).aborted).toBe(false);
    tab.move("pagehide", true);
    // Its connection to the launcher is let go (a kept page's fetch would hold it).
    expect(tab.signal(0).aborted).toBe(true);
    await tab.pass(5 * tab.POLL_MS);
    expect(tab.stub.fetchStub).toHaveBeenCalledTimes(1);
    tab.move("pageshow", true);
    await landed(() => expect(tab.stub.streams).toHaveLength(2));
    expect(tab.signal(1).aborted).toBe(false);
    off();
  });

  it("put away for Back it reads nothing from an older launcher either, and reads at once when shown again", async () => {
    const tab = await page({ stream: 404 });
    const off = tab.open();
    await landed(() => expect(tab.shown()).toBe("poll-1"));
    tab.move("pagehide", true);
    await tab.pass(5 * tab.POLL_MS);
    expect(tab.stub.gets).toHaveLength(1);
    tab.move("pageshow", true);
    await landed(() => expect(tab.shown()).toBe("poll-2"));
    off();
  });

  it("hidden, it lets its stream go after a moment and looks once a minute, each a short call", async () => {
    const tab = await page();
    const off = tab.open();
    await landed(() => expect(tab.stub.streams).toHaveLength(1));
    tab.answer(0, "a");
    await landed(() => expect(tab.shown()).toBe("a"));
    tab.turn("hidden");
    await tab.pass(4_900);
    expect(tab.signal(0).aborted).toBe(false);
    await tab.pass(200);
    expect(tab.signal(0).aborted).toBe(true);
    // Its first look is somewhere in the minute after, never at once.
    await tab.pass(0.24 * tab.POLL_MS);
    expect(tab.stub.streamCalls()).toBe(1);
    await tab.pass(0.77 * tab.POLL_MS);
    await landed(() => expect(tab.stub.streams).toHaveLength(2));
    tab.answer(1, "b");
    await landed(() => expect(tab.signal(1).aborted).toBe(true));
    expect(tab.shown()).toBe("b");
    await tab.pass(tab.POLL_MS - 1_000);
    expect(tab.stub.streamCalls()).toBe(2);
    await tab.pass(1_000);
    expect(tab.stub.streamCalls()).toBe(3);
    // No GET of a single topic beside them.
    expect(tab.stub.gets).toEqual([]);
    off();
  });

  it("shown again, what it holds counts as old until it has heard; after a second it says it is late", async () => {
    const tab = await page();
    const off = tab.open();
    await landed(() => expect(tab.stub.streams).toHaveLength(1));
    tab.answer(0, "a");
    await landed(() => expect(tab.shown()).toBe("a"));
    expect(tab.standing().catchingUp).toBeNull();
    tab.turn("hidden");
    await tab.pass(5_100);
    // Set while it is hidden: its first frame when it is shown has it already.
    expect(tab.standing().catchingUp).toBe("now");
    // A look while hidden changes nothing: it can be a minute old when the tab is shown.
    await tab.pass(tab.POLL_MS);
    await landed(() => expect(tab.stub.streams).toHaveLength(2));
    tab.answer(1, "b");
    await landed(() => expect(tab.shown()).toBe("b"));
    expect(tab.standing().catchingUp).toBe("now");
    tab.turn("visible");
    await landed(() => expect(tab.stub.streams).toHaveLength(3));
    expect(tab.standing().catchingUp).toBe("now");
    await tab.pass(1_000);
    expect(tab.standing().catchingUp).toBe("late");
    tab.answer(2, "c");
    await landed(() => expect(tab.standing().catchingUp).toBeNull());
    expect(tab.shown()).toBe("c");
    off();
  });

  it("shown again while the launcher refuses the stream, its topics' own answers end the catching up; one that gets none doesn't", async () => {
    const tab = await page({ stream: 503 });
    const off = tab.open();
    await landed(() => expect(tab.shown()).toBe("poll-1"));
    tab.turn("hidden");
    await tab.pass(5_100);
    expect(tab.standing().catchingUp).toBe("now");
    tab.turn("visible");
    await landed(() => expect(tab.standing().catchingUp).toBeNull());
    tab.turn("hidden");
    await tab.pass(5_100);
    tab.stub.offline();
    tab.turn("visible");
    await tab.pass(3_000);
    expect(tab.standing().catchingUp).toBe("late");
    off();
  });

  it("in view with every place taken, it reads at once and each minute, says so after a moment, and goes live when one is free", async () => {
    const tab = await page();
    const free = await fill(tab.record.url);
    const off = tab.open();
    await landed(() => expect(tab.stub.streamCalls()).toBe(0));
    await tab.pass(100);
    await landed(() => expect(tab.stub.streams).toHaveLength(1));
    tab.answer(0, "a");
    await landed(() => expect(tab.shown()).toBe("a"));
    await landed(() => expect(tab.signal(0).aborted).toBe(true));
    expect(tab.standing().trouble).toBeNull();
    await tab.pass(3_000);
    expect(tab.standing().trouble).toBe("tabs");
    await tab.pass(tab.POLL_MS);
    expect(tab.stub.streamCalls()).toBe(2);
    free();
    await landed(() => expect(tab.standing().trouble).toBeNull());
    await landed(() => expect(tab.stub.streams).toHaveLength(3));
    expect(tab.signal(2).aborted).toBe(false);
    off();
  });

  it("with a place and no answer at all for a while, it says something is in the way; a refusal is not that", async () => {
    const tab = await page();
    let answer: ((response: Response) => void) | null = null;
    tab.stub.fetchStub.mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)));
    const off = tab.open();
    await landed(() => expect(answer).not.toBeNull());
    await tab.pass(7_900);
    expect(tab.standing().trouble).toBeNull();
    await tab.pass(200);
    expect(tab.standing().trouble).toBe("stuck");
    answer!(new Response("busy", { status: 503 }));
    await landed(() => expect(tab.standing().trouble).toBeNull());
    off();
  });

  it("a launcher that doesn't even prove itself is said to be in the way after five seconds, as long as the question had once", async () => {
    const tab = await page(undefined, `obb_brw_${"a".repeat(16)}.${"s".repeat(43)}`);
    const asked: Array<string> = [];
    tab.stub.fetchStub.mockImplementation((input) => (asked.push(new URL(String(input)).pathname), new Promise<Response>(() => {})));
    const off = tab.open();
    await landed(() => expect(asked).toEqual(["/v1/browsers/proof"]));
    await tab.pass(4_800);
    expect(tab.standing().trouble).toBeNull();
    await tab.pass(300);
    expect(tab.standing().trouble).toBe("stuck");
    expect(asked).toHaveLength(1);
    // Its half minute over, it asks anew; what is in the way is said all the while.
    for (let at = 0; at < 8; at += 1) {
      await tab.pass(4_000);
      expect(tab.standing().trouble, `${at}`).toBe("stuck");
    }
    off();
  });

  it("nobody reads any more while the stream is down, or while it was hidden: it gives its place back too", async () => {
    const held = async (url: string) => ((await navigator.locks.query()).held ?? []).filter((lock) => lock.name?.includes(new URL(url).port)).length;
    const down = await page({ stream: 503 });
    const off = down.open();
    await landed(() => expect(down.shown()).toBe("poll-1"));
    expect(await held(down.record.url)).toBe(1);
    off();
    await down.pass(2_100);
    expect(await held(down.record.url)).toBe(0);
    const tab = await page();
    const stop = tab.open();
    await landed(() => expect(tab.stub.streams).toHaveLength(1));
    tab.turn("hidden");
    await tab.pass(5_100);
    stop();
    await tab.pass(2_100);
    tab.turn("visible");
    await tab.pass(100);
    expect(await held(tab.record.url)).toBe(0);
  });

  it("nobody reads any more: it gives its place back", async () => {
    const tab = await page();
    const off = tab.open();
    await landed(() => expect(tab.stub.streams).toHaveLength(1));
    off();
    await tab.pass(2_100);
    const held = (await navigator.locks.query()).held ?? [];
    expect(held.filter((lock) => lock.name?.includes(new URL(tab.record.url).port))).toEqual([]);
  });
});
