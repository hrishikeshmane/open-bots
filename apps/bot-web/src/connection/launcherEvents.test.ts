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

describe("a page put away in the back/forward cache", () => {
  it("closes its stream as the page is hidden, and opens a new one when it is shown again", async () => {
    // A page's window and document (the hub listens on them when it starts).
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", doc);
    const stub = launcher();
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const off = registry.subscribe(healthTopic.atom(control(), true), () => {}, { immediate: true });
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    const first = (stub.fetchStub.mock.calls.at(-1)![1] as RequestInit).signal!;
    // A pagehide that keeps nothing (an unload) leaves it to the browser.
    win.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: false }));
    expect(first.aborted).toBe(false);
    win.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    // Its connection to the launcher is let go (a kept page's fetch would hold it).
    expect(first.aborted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(stub.streamCalls()).toBe(1);
    win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await vi.waitFor(() => expect(stub.streams).toHaveLength(2));
    expect((stub.fetchStub.mock.calls.at(-1)![1] as RequestInit).signal!.aborted).toBe(false);
    off();
  });
});

describe("a tab nobody is looking at", () => {
  /** A page's window and document (the hub listens on them when it starts), and its health topic read. */
  async function tab(visibilityState: "visible" | "hidden") {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const doc = Object.assign(new EventTarget(), { visibilityState: visibilityState as string });
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", doc);
    const stub = launcher();
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const atom = healthTopic.atom(control(), true);
    const off = registry.subscribe(atom, () => {}, { immediate: true });
    await vi.advanceTimersByTimeAsync(100);
    const signals = () => stub.fetchStub.mock.calls.map(([, init]) => (init as RequestInit).signal!);
    const see = (next: "visible" | "hidden") => {
      doc.visibilityState = next;
      doc.dispatchEvent(new Event("visibilitychange"));
    };
    return { stub, off, see, open: () => signals().filter((signal) => !signal.aborted).length, value: () => registry.get(atom) };
  }

  it("lets its stream go (six of them are all the browser's connections to the launcher), keeps what it shows, and opens it again when seen", async () => {
    const { HIDDEN_HOLD_MS } = await import("./launcherEvents");
    const t = await tab("visible");
    t.stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "a" }) } });
    await vi.waitFor(() => expect(t.value()).toMatchObject({ status: "ready" }));
    await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS * 2);
    expect(t.open(), "a tab in view keeps it").toBe(1);
    t.see("hidden");
    await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS - 1);
    expect(t.open(), "a glance at another tab changes nothing").toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.open()).toBe(0);
    expect(t.value()).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "a" }) });
    expect(t.stub.gets, "no request of its own instead").toEqual([]);
    t.see("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.open()).toBe(1);
    await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS * 2);
    expect(t.open(), "seen again: it stays").toBe(1);
    t.off();
  });

  it("seen again within the moment, keeps the stream it has", async () => {
    const { HIDDEN_HOLD_MS } = await import("./launcherEvents");
    const t = await tab("visible");
    t.see("hidden");
    await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS - 100);
    t.see("visible");
    await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS * 2);
    expect(t.stub.streamCalls()).toBe(1);
    expect(t.open()).toBe(1);
    t.off();
  });

  it("opened in the background, reads its page, lets go, and hears of changes at each beat", async () => {
    const { HIDDEN_BEAT_MS, HIDDEN_HOLD_MS } = await import("./launcherEvents");
    const t = await tab("hidden");
    t.stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "a" }) } });
    await vi.waitFor(() => expect(t.value()).toMatchObject({ status: "ready" }));
    await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS);
    expect(t.open()).toBe(0);
    await vi.advanceTimersByTimeAsync(HIDDEN_BEAT_MS);
    expect(t.open()).toBe(1);
    t.stub.streams[1]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "b" }) } });
    await vi.waitFor(() => expect(t.value()).toEqual({ status: "ready", value: expect.objectContaining({ launcher: "b" }) }));
    await vi.advanceTimersByTimeAsync(HIDDEN_HOLD_MS);
    expect(t.open()).toBe(0);
    t.off();
  });
});
