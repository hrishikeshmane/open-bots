// One stream of the launcher's state for every tab and phone (docs/design/launcher-events.md).
//
//   GET /v1/stream?topic=<GET path>&topic=…     SSE: `snapshot` { seq, topics: { [path]: result } } first,
//                                              then `change` { seq, topic, result } per changed topic
//
// A topic is a watchable GET path; its result is that GET's answer for the caller (`{ ok, value }`
// or `{ ok: false, status, error, code? }`), computed by the route's own handler with the caller's
// scopes, so a phone sees exactly what its GETs would show. One group per topic and caller view
// reads it for every stream that watches it, once each time it may have changed: after a write
// route under its path, after a launcher writer marks it (changed.mjs `markChanged`), when an
// answer's own clock runs out (DEADLINES), and, only for state something outside the launcher
// changes, on a slow interval (WATCHABLE).
import { AsyncLocalStorage } from "node:async_hooks";

import { EventStream } from "./executorLive.mjs";

/**
 * A topic only the launcher writes is read when a writer marks it; this slow read is only for a
 * person editing its files by hand (no other process writes them: the `openbots` CLI goes
 * through this API, and a second launcher on the same state is refused at start).
 */
const BACKSTOP_MS = 60_000;

/**
 * The routes a stream may watch, and how often the launcher re-reads each by itself (ms), or null
 * (memory only: nothing but the launcher can change it). An interval says what outside the
 * launcher's own writes changes the answer.
 */
export const WATCHABLE = Object.freeze({
  // Memory: the supervisor marks the server's start and exit and a stop is announced; the
  // supervisor is no module a test can load, so its old read stays (0.1 ms a read).
  "GET /v1/health": 10_000,
  // The Bots' Claude Code sign-in (written by the claude CLI), the pinned server's own settings file,
  // and a failed check of the server's address that this read itself tries again.
  "GET /v1/bots-provider": 15_000,
  // clock.json: only the launcher writes it (writeClock marks); the backstop is for a hand edit.
  "GET /v1/routines/clock": BACKSTOP_MS,
  // The push worker is a child process that rewrites its status file without telling the launcher.
  "GET /v1/notifications": 15_000,
  // Channels' files (writeChannelsJson marks), the gateway's state (its service marks), the Bot list
  // (writes under /v1/bots: RELATED); a session's or pairing code's end and the day's count:
  // DEADLINES. The backstop is for a hand edit of those files.
  "GET /v1/channels": BACKSTOP_MS,
  "GET /v1/channels/:surface/messages": BACKSTOP_MS,
  // A pairing code lapses after 10 minutes, which no write marks (not in the answer), and the CLI may write devices.json.
  "GET /v1/devices": 5_000,
  // `openbots browsers` revokes in its own process; the legacy key's end: DEADLINES.
  "GET /v1/browsers": 30_000,
  // `openbots remote` in its own process, Tailscale itself, and the remote manager's own checks.
  "GET /v1/remote": 10_000,
  // Tailscale is read each time (a spawn), so not often; the page's Check again reads it at once.
  "GET /v1/remote/setup": 15_000,
  // A request lapses 20 s after its page stops asking, which no write marks; asks mark it (server.mjs).
  "GET /v1/pairing/browser-requests": 5_000,
  // The Bot's own browser changes by itself through Chromium (navigation, tabs, dialogs, downloads).
  "GET /v1/bots/:bot/computer": 2_000,
  // The limits worker marks each cycle (its answer carries the cycle's time, so it changes each
  // one); the backstop is for a hand edit of the limits files.
  "GET /v1/bots/:bot/limits": BACKSTOP_MS,
  "GET /v1/bots/:bot/events": 15_000,
  // Memory (handAllows.mjs marks each change, and a run that begins or ends); the read is for whoever
  // allowed it being signed out by `openbots browsers` in its own process.
  "GET /v1/bots/:bot/edit-grant": 15_000,
  // Executor's app catalog (Executor is its own process).
  "GET /v1/events/sources": 60_000,
  // A sign-in finishes or lapses inside Executor.
  "GET /v1/executor/connections/:id": 3_000,
  // The ledger and the handoff switch: only the handoff worker writes them (writeLedger and
  // writeHandoffSettings mark); the backstop is for a hand edit.
  "GET /v1/handoffs": BACKSTOP_MS,
  "GET /v1/handoffs/settings": BACKSTOP_MS,
  // Rooms' files (writeRoomSpec and writeRoomState mark), a seat waiting on a card (the room host
  // marks), Bot names (RELATED); the budget's day: DEADLINES. The backstop is for a hand edit.
  "GET /v1/rooms": BACKSTOP_MS,
  // Which apps each Bot has: their files mark every write (connectors.mjs); whether an acting app may
  // run also depends on the Bots' settings (RELATED). The backstop is for a hand edit, and for a Bot
  // the launcher holds or lets go as it checks those settings.
  "GET /v1/connectors": BACKSTOP_MS,
  "GET /v1/connectors/:bot": BACKSTOP_MS,
  // Executor itself (up, down, its own config), and `openbots executor` in its own process.
  "GET /v1/executor": 30_000,
});

const QUARTER_HOUR_MS = 15 * 60_000;
/** The next quarter hour: a "today" in any time zone (every offset is a whole quarter hour) rolls over on one. */
const nextQuarterHour = (nowMs) => (Math.floor(nowMs / QUARTER_HOUR_MS) + 1) * QUARTER_HOUR_MS;
const msOf = (iso) => {
  const ms = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
};
const later = (nowMs, ...times) => Math.min(...times.filter((time) => time > nowMs), Number.POSITIVE_INFINITY);

/**
 * Answers that change with time alone: `(value, nowMs)` → when this answer next changes by itself
 * (epoch ms; Infinity: never). The group reads again then, and only then.
 */
export const DEADLINES = Object.freeze({
  // A session ends while armed; a pairing code expires; today's count of replies starts again.
  "GET /v1/channels": (value, nowMs) =>
    later(
      nowMs,
      nextQuarterHour(nowMs),
      ...(value?.surfaces ?? []).flatMap((surface) => [surface?.session?.armed ? msOf(surface.session.expiresAt) : Number.POSITIVE_INFINITY, msOf(surface?.pairing?.expiresAt)]),
    ),
  // Today's spend in each room's budget.
  "GET /v1/rooms": (_value, nowMs) => nextQuarterHour(nowMs),
  "GET /v1/browsers": (value, nowMs) => later(nowMs, msOf(value?.legacyUntil)),
});

/** Writes whose path is not the topic's but change it: `[written(segments), [paths it also changes]]`. */
export const RELATED = Object.freeze([
  // A Bot saved (the app writes its state after its bot.json), made or deleted: its name and
  // identity in the channels' Bot list, a room's names, a handoff's names.
  [(segments) => segments[1] === "bots" && (segments[3] === "state" || segments[3] === "folder"), [["v1", "channels"], ["v1", "rooms"], ["v1", "handoffs"]]],
  // The owner's zone: handoffs' daily caps, a room's day, each Bot's limits day.
  [(segments) => segments[1] === "routines" && segments[2] === "clock", [["v1", "handoffs"], ["v1", "rooms"], ["v1", "bots", "*", "limits"]]],
  // The Bots' settings: whether an app that writes or sends may run (the sandbox, the owner's opt-in).
  [(segments) => segments[1] === "bots-provider", [["v1", "connectors"]]],
  // The limits every Bot starts from.
  [(segments) => segments[1] === "limits", [["v1", "bots", "*", "limits"]]],
]);

export const MAX_TOPICS = 32;
const HEARTBEAT_MS = 20_000;
/** A write's re-read waits this long, so a burst (pointer moves) reads once. */
const SOON_MS = 60;

const segmentsOf = (topic) => topic.split("?")[0].split("/").filter(Boolean);

/** Whether a write at `written` (segments; a mark's "*" stands for any one) may change `topic`: one path is a prefix of the other. */
export function touches(written, topic) {
  const watched = segmentsOf(topic);
  const length = Math.min(written.length, watched.length);
  for (let index = 0; index < length; index += 1) if (written[index] !== watched[index] && written[index] !== "*") return false;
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

/** The group whose read a mark comes from, if any: a read that marks its own topic (Executor's catalog) never schedules itself again. */
const readingNow = new AsyncLocalStorage();

/**
 * A topic whose read broke unexpectedly, as a person reads it: what to do, with its status word, as
 * the launcher's HTTP answer says it (server.mjs UNEXPECTED_FAILURE); the error itself goes to the log.
 */
export const UNEXPECTED_TOPIC_FAILURE = Object.freeze({ error: "Something went wrong in OpenBots on your computer. Try again; if it keeps happening, `openbots logs` says why.", word: "INTERNAL" });

/**
 * The hub. `read(topic, context)` resolves the topic's result for that caller. `viewOf(context)`:
 * which callers see the same answers (the master token, or one phone). `intervalOf(topic)`: its
 * WATCHABLE interval (ms) or null; `deadlineOf(topic)`: its DEADLINES function or null. Timers are unref'd.
 */
export function createEventHub({ read, viewOf = (context) => context?.deviceId ?? "master", intervalOf = () => null, deadlineOf = () => null, onError = () => {}, now = () => Date.now() }) {
  const groups = new Map();
  const streams = new Set();

  const fan = (group) => {
    for (const stream of group.streams) stream.change(group.topic, group.result);
  };

  /** Reads `group` again at `at` (epoch ms), unless a read is already due sooner. */
  const plan = (group, at) => {
    if (group.closed || !Number.isFinite(at)) return;
    if (group.timer !== null) {
      if (group.at <= at) return;
      clearTimeout(group.timer);
    }
    group.at = at;
    group.timer = setTimeout(() => void reread(group), Math.max(0, at - now()));
    group.timer.unref?.();
  };

  /** When the answer just read changes next with no write: its deadline or its interval, whichever comes first. */
  const nextRead = (group) => {
    const at = now();
    let next = group.everyMs === null ? Number.POSITIVE_INFINITY : at + group.everyMs;
    if (group.deadline !== null && group.result?.ok) {
      try {
        // A second after the deadline: what ends "at" a time reads as ended once it is past.
        const due = group.deadline(group.result.value, at);
        if (Number.isFinite(due)) next = Math.min(next, Math.max(due, at) + 1_000);
      } catch (error) {
        onError(error);
      }
    }
    return next;
  };

  async function reread(group) {
    group.timer = null;
    if (group.closed) return;
    if (group.reading !== null) {
      group.again = true;
      return group.reading;
    }
    group.busy = true;
    group.reading = readingNow.run(group, async () => {
      let result;
      try {
        result = await read(group.topic, group.context);
      } catch (error) {
        onError(error);
        result = { ok: false, status: 500, ...UNEXPECTED_TOPIC_FAILURE };
      }
      if (group.closed) return;
      const json = JSON.stringify(result);
      if (json !== group.json) {
        const first = group.json === null;
        group.json = json;
        group.result = result;
        if (!first) fan(group);
      }
    }).finally(() => {
      group.busy = false;
      group.reading = null;
      if (group.closed) return;
      if (group.again) {
        group.again = false;
        void reread(group);
      } else plan(group, nextRead(group));
    });
    return group.reading;
  }

  function groupFor(topic, context) {
    const key = `${topic}\u0000${viewOf(context)}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { key, topic, context, everyMs: intervalOf(topic), deadline: deadlineOf(topic), json: null, result: null, streams: new Set(), timer: null, at: 0, reading: null, busy: false, again: false, closed: false };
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
    /** A write at `segments` succeeded, or a writer marked it: every topic it may change is read again now. */
    invalidate(segments) {
      const written = [segments, ...RELATED.flatMap(([when, also]) => (when(segments) ? also : []))];
      const own = readingNow.getStore();
      for (const group of groups.values()) {
        // Its own read still under way marked it (Executor's catalog): what that read returns already has it.
        if (group === own && group.busy) continue;
        if (written.some((path) => touches(path, group.topic))) plan(group, now() + SOON_MS);
      }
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
