// One stream of the launcher's state for every tab and phone (docs/design/launcher-events.md).
//
//   GET /v1/stream?topic=<GET path>&topic=…     SSE: `snapshot` { seq, topics: { [path]: result } } first,
//                                              then `change` { seq, topic, result } per changed topic
//
// A topic is a watchable GET path; its result is that GET's answer for the caller (`{ ok, value }`
// or `{ ok: false, status, error, code? }`), computed by the route's own handler with the caller's
// scopes, so a phone sees exactly what its GETs would show. One group per topic and caller view
// reads it for every stream that watches it: again at once after a write under its path, and on
// its own interval for changes no write makes (a Bot browsing, a message arriving).
import { EventStream } from "./executorLive.mjs";

/** The routes a stream may watch, and how often the launcher re-reads each by itself (ms). */
export const WATCHABLE = Object.freeze({
  "GET /v1/health": 10_000,
  "GET /v1/bots-provider": 15_000,
  "GET /v1/routines/clock": 30_000,
  "GET /v1/notifications": 15_000,
  "GET /v1/channels": 3_000,
  "GET /v1/channels/:surface/messages": 3_000,
  "GET /v1/devices": 5_000,
  "GET /v1/browsers": 30_000,
  "GET /v1/remote": 10_000,
  // Tailscale is read each time (a spawn), so not often; the page's Check again reads it at once.
  "GET /v1/remote/setup": 15_000,
  "GET /v1/pairing/browser-requests": 5_000,
  "GET /v1/bots/:bot/computer": 2_000,
  "GET /v1/bots/:bot/limits": 15_000,
  "GET /v1/bots/:bot/events": 15_000,
  "GET /v1/events/sources": 60_000,
  "GET /v1/executor/connections/:id": 3_000,
  "GET /v1/handoffs": 2_500,
  "GET /v1/handoffs/settings": 30_000,
  "GET /v1/rooms": 3_000,
  "GET /v1/executor": 30_000,
});

export const MAX_TOPICS = 32;
const HEARTBEAT_MS = 20_000;
/** A write's re-read waits this long, so a burst (pointer moves) reads once. */
const SOON_MS = 60;

const segmentsOf = (topic) => topic.split("?")[0].split("/").filter(Boolean);

/** Whether a write at `written` (segments) may change `topic`: one path is a prefix of the other. */
export function touches(written, topic) {
  const watched = segmentsOf(topic);
  const length = Math.min(written.length, watched.length);
  for (let index = 0; index < length; index += 1) if (written[index] !== watched[index]) return false;
  return length >= 2;
}

/** The topics a stream asks for: GET paths under /v1/, deduplicated, at most MAX_TOPICS; else null. */
export function parseTopics(url) {
  const params = new URL(String(url ?? "/"), "http://control.invalid").searchParams.getAll("topic");
  const topics = [...new Set(params)];
  if (topics.length === 0 || topics.length > MAX_TOPICS) return null;
  for (const topic of topics) {
    if (!topic.startsWith("/v1/") || topic.length > 512 || topic.startsWith("/v1/stream")) return null;
  }
  return topics;
}

/**
 * The hub. `read(topic, context)` resolves the topic's result for that caller. `viewOf(context)`:
 * which callers see the same answers (the master token, or one phone). Timers are unref'd.
 */
export function createEventHub({ read, viewOf = (context) => context?.deviceId ?? "master", intervalOf = () => null, onError = () => {} }) {
  const groups = new Map();
  const streams = new Set();

  const fan = (group) => {
    for (const stream of group.streams) stream.change(group.topic, group.result);
  };

  const schedule = (group, ms) => {
    if (group.timer !== null) clearTimeout(group.timer);
    group.timer = setTimeout(() => void reread(group), ms);
    group.timer.unref?.();
  };

  async function reread(group) {
    group.timer = null;
    if (group.closed) return;
    if (group.reading !== null) {
      group.again = true;
      return group.reading;
    }
    group.reading = (async () => {
      let result;
      try {
        result = await read(group.topic, group.context);
      } catch (error) {
        onError(error);
        result = { ok: false, status: 500, error: "internal error" };
      }
      if (group.closed) return;
      const json = JSON.stringify(result);
      if (json !== group.json) {
        const first = group.json === null;
        group.json = json;
        group.result = result;
        if (!first) fan(group);
      }
    })().finally(() => {
      group.reading = null;
      if (group.closed) return;
      if (group.again) {
        group.again = false;
        void reread(group);
      } else if (group.everyMs !== null) schedule(group, group.everyMs);
    });
    return group.reading;
  }

  function groupFor(topic, context) {
    const key = `${topic}\u0000${viewOf(context)}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { key, topic, context, everyMs: intervalOf(topic), json: null, result: null, streams: new Set(), timer: null, reading: null, again: false, closed: false };
      groups.set(key, group);
    }
    return group;
  }

  function release(group, stream) {
    group.streams.delete(stream);
    if (group.streams.size > 0) return;
    group.closed = true;
    if (group.timer !== null) clearTimeout(group.timer);
    groups.delete(group.key);
  }

  return {
    /**
     * A stream on `topics` for `context`. `send(event, data)` writes one event and returns false
     * when the socket is behind (its changes are skipped, and `resync()` sends a snapshot).
     * Resolves to `{ close, resync }` once the snapshot went out.
     */
    async open(topics, context, send, { alive = () => true, end = () => {} } = {}) {
      let seq = 0;
      let behind = false;
      const mine = topics.map((topic) => groupFor(topic, context));
      const snapshot = () => {
        seq += 1;
        behind = send("snapshot", { seq, topics: Object.fromEntries(mine.map((group) => [group.topic, group.result])) }) === false;
      };
      const stream = {
        alive,
        end,
        ready: false,
        change(topic, result) {
          if (!stream.ready || behind) return;
          seq += 1;
          behind = send("change", { seq, topic, result }) === false;
        },
      };
      for (const group of mine) group.streams.add(stream);
      streams.add(stream);
      await Promise.all(mine.map((group) => (group.json === null ? reread(group) : group.reading)));
      stream.ready = true;
      snapshot();
      return {
        /** The socket drained: when changes were skipped meanwhile, a snapshot replaces them. */
        resync() {
          if (behind) snapshot();
        },
        close() {
          streams.delete(stream);
          for (const group of mine) release(group, stream);
        },
      };
    },
    /** A write at `segments` succeeded: every topic it may change is read again now. */
    invalidate(segments) {
      for (const group of groups.values()) if (touches(segments, group.topic)) schedule(group, SOON_MS);
    },
    /** Ends every stream whose caller no longer authenticates (a revoked phone). */
    reauth() {
      for (const stream of [...streams]) {
        if (!stream.alive()) stream.end();
      }
    },
    state: () => ({ streams: streams.size, groups: groups.size }),
    close() {
      for (const stream of [...streams]) stream.end();
      for (const group of groups.values()) {
        group.closed = true;
        if (group.timer !== null) clearTimeout(group.timer);
      }
      groups.clear();
    },
  };
}

/** `GET /v1/stream` for one tab or phone: the snapshot, then changes, a heartbeat, until it goes. */
export function eventsStream(hub, topics, context, { alive = () => true } = {}) {
  return new EventStream(async (request, response) => {
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      connection: "keep-alive",
      ...context.cors,
    });
    response.write(": open\n\n");
    let opened = null;
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      clearInterval(beat);
      opened?.close();
      response.end();
    };
    const beat = setInterval(() => {
      if (!alive()) return end();
      response.write(": beat\n\n");
    }, HEARTBEAT_MS);
    beat.unref?.();
    request.on("close", end);
    response.on("error", end);
    const send = (event, data) => (done ? true : response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    opened = await hub.open(topics, context, send, { alive, end });
    if (done) return opened.close();
    response.on("drain", () => opened?.resync());
  });
}
