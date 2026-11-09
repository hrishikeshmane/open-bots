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

  it("a lost stream fails every topic but keeps its last good value", () => {
    const failure = { ok: false as const, status: 0, error: "Can't reach your computer right now: the OpenBots launcher didn't answer.", code: "unreachable" };
    const { state } = run([{ type: "snapshot", seq: 1, topics: { "/v1/notifications": ok({ tokenSet: true }) } }, { type: "lost", failure }]);
    expect(state.status).toBe("lost");
    expect(state.topics.get("/v1/notifications")).toEqual({ result: failure, last: { value: { tokenSet: true } } });
  });

  it("an equal answer keeps the same entry (nothing re-renders)", () => {
    const first = run([{ type: "snapshot", seq: 1, topics: { "/v1/health": ok({ launcher: "1" }) } }]).state;
    const again = run([{ type: "change", seq: 2, topic: "/v1/health", result: ok({ launcher: "1" }) }], first).state;
    expect(again.topics.get("/v1/health")).toBe(first.topics.get("/v1/health"));
  });
});

// ---- a resource atom on a stubbed launcher --------------------------------------------------

const encoder = new TextEncoder();

/** A launcher stub: `GET /v1/stream` answers a body the test writes to; other GETs answer `gets`. */
function launcher(options: { readonly stream: "sse" | 404 } = { stream: "sse" }) {
  const streams: Array<{ readonly url: string; readonly push: (event: string, data: unknown) => void; readonly end: () => void }> = [];
  const gets: Array<string> = [];
  const fetchStub = vi.fn(async (input: string | URL, _init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/stream") {
      if (options.stream === 404) return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "content-type": "application/json" } });
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
      streams.push({ url: url.search, push: (event, data) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)), end: () => controller.close() });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    gets.push(url.pathname);
    return new Response(JSON.stringify({ ok: true, api: 1, launcher: `poll-${gets.length}`, t3Version: null }), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchStub);
  return { streams, gets, fetchStub };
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
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: { launcher: "a" } }));
    stub.streams[0]!.push("change", { seq: 2, topic: "/v1/health", result: ok({ launcher: "b" }) });
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: { launcher: "b" } }));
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
    await vi.waitFor(() => expect(registry.get(atom)).toEqual({ status: "ready", value: { launcher: "c" } }));
    off();
  });

  it("says the launcher is unreachable when the stream drops, keeping the last value, and tries again", async () => {
    const stub = launcher();
    const { healthTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const atom = healthTopic.atom(control(), true);
    const off = registry.subscribe(atom, () => {}, { immediate: true });
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    stub.streams[0]!.push("snapshot", { seq: 1, topics: { "/v1/health": ok({ launcher: "a" }) } });
    await vi.waitFor(() => expect(registry.get(atom)).toMatchObject({ status: "ready" }));
    stub.streams[0]!.end();
    await vi.waitFor(() => expect(registry.get(atom)).toMatchObject({ status: "error", httpStatus: 0, code: "unreachable", value: { launcher: "a" } }));
    await vi.waitFor(() => expect(stub.streams).toHaveLength(2), { timeout: 3_000 });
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

  it("closes the stream once nothing reads its topics", async () => {
    const stub = launcher();
    const { computerTopic } = await import("./launcherTopics");
    const registry = AtomRegistry.make();
    const record = control();
    const off = registry.subscribe(computerTopic.atom(record, "scout"), () => {}, { immediate: true });
    await vi.waitFor(() => expect(stub.streams).toHaveLength(1));
    const signal = (stub.fetchStub.mock.calls[0]![1] as RequestInit).signal!;
    off();
    await vi.waitFor(() => expect(signal.aborted).toBe(true), { timeout: 4_000 });
  });
});
