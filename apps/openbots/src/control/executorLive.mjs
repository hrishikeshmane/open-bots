// Live app status (research 22 §5, §11 step 6). Executor pushes its overview (apps, links, accounts
// with sign-in state and health) as server-sent events on `GET /dashboard/api/live/overview`
// (bearer, a heartbeat every 15 s, a snapshot on every change). The launcher holds ONE such stream
// while any bot-web tab listens, derives each app's status (executorShape.mjs `overviewStatuses`)
// and fans a small event out to every tab on `GET /v1/executor/live`:
//
//   event: apps   { revision, apps: [{ id, slug, status, accounts: [{ id, label, signIn, health }] }] }
//   event: change {}             something OpenBots changed itself (an add, a sign-in, the fake)
//
// A tab re-reads the catalog on either (`~/lib/connectors`), so "Connected" lands without polling;
// polling a connection stays the fallback while no stream is up. The fake Executor has no stream:
// its changes (invalidateCatalog) are the `change` events.
import { executorRequest, onExecutorChange, readExecutorConfig } from "./executor.mjs";
import { overviewStatuses } from "./executorShape.mjs";

const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
/** The upstream stream closes this long after the last tab left (a reload doesn't reconnect it). */
const LINGER_MS = 20_000;
const HEARTBEAT_MS = 20_000;

/** A streamed answer: the control server hands the response to `start` instead of sending JSON. */
export class EventStream {
  constructor(start) {
    this.start = start;
  }
}

/** Parses one SSE block (`data: …` lines) into its JSON, or null. */
export function parseSseBlock(block) {
  const data = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).replace(/^ /, ""))
    .join("\n");
  if (data.length === 0) return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

/** The tab-facing view of one snapshot: no requirement definitions, no icons, no Executor ids beyond the app's. */
export function liveView(revision, overview) {
  return { revision, apps: [...overviewStatuses(overview).values()] };
}

/** Reads an SSE body, calling `onBlock` per block, until it ends or `signal` aborts. */
async function readSse(body, onBlock, signal) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    if (signal.aborted) return;
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
    let at;
    while ((at = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      onBlock(block);
    }
    if (buffer.length > 4 * 1024 * 1024) throw new Error("an event too large");
  }
}

/**
 * The launcher's one live feed. `subscribe(send)` adds a tab (`send(event, data)`) and returns its
 * unsubscribe; `state()` says whether the upstream stream is up (`GET /v1/executor` `live`).
 */
export function createExecutorLive({ paths, dev = false, onError = () => {}, openStream = defaultOpenStream, invalidate = () => {} } = {}) {
  const tabs = new Set();
  let controller = null;
  let linger = null;
  let last = null;
  let up = false;
  let failures = 0;
  let lastError = null;

  const fan = (event, data) => {
    for (const send of tabs) {
      try {
        send(event, data);
      } catch (error) {
        onError(error);
      }
    }
  };

  // OpenBots' own changes (and the fake's): tell every tab at once.
  const offChange = onExecutorChange(() => fan("change", {}));

  const connect = async () => {
    const config = readExecutorConfig(paths, { dev }).config;
    if (config === null || config.mode === "fake") return;
    const mine = new AbortController();
    controller = mine;
    try {
      const body = await openStream(config, mine.signal);
      up = true;
      failures = 0;
      lastError = null;
      await readSse(
        body,
        (block) => {
          const value = parseSseBlock(block);
          if (value?.type !== "snapshot" || typeof value.revision !== "number") return;
          if (last !== null && last.revision === value.revision) return;
          last = liveView(value.revision, value.value);
          invalidate();
          fan("apps", last);
        },
        mine.signal,
      );
    } catch (error) {
      if (!mine.signal.aborted) lastError = String(error?.message ?? error).slice(0, 300);
    } finally {
      up = false;
    }
    if (mine.signal.aborted || controller !== mine || tabs.size === 0) return;
    const delay = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
    failures += 1;
    setTimeout(() => {
      if (controller === mine && tabs.size > 0) void connect();
    }, delay).unref();
  };

  const stop = () => {
    controller?.abort();
    controller = null;
    up = false;
  };

  return {
    subscribe(send) {
      tabs.add(send);
      if (linger !== null) {
        clearTimeout(linger);
        linger = null;
      }
      if (controller === null) void connect();
      else if (last !== null) send("apps", last);
      return () => {
        tabs.delete(send);
        if (tabs.size > 0) return;
        linger = setTimeout(() => {
          linger = null;
          if (tabs.size === 0) stop();
        }, LINGER_MS);
        linger.unref();
      };
    },
    /** A config change (setup, off, a restart): the next stream reads it again. */
    reset() {
      stop();
      last = null;
      if (tabs.size > 0) void connect();
    },
    state: () => ({ up, tabs: tabs.size, revision: last?.revision ?? null, error: lastError }),
    close() {
      offChange();
      stop();
      tabs.clear();
    },
  };
}

/** Opens Executor's live overview with the launcher's key; resolves its body (an async iterable). */
async function defaultOpenStream(config, signal) {
  const { body } = await executorRequest(config, "GET", "/dashboard/api/live/overview", { stream: true, signal });
  return body;
}

/** `GET /v1/executor/live` for one tab: SSE with a comment heartbeat, until the tab goes. */
export function liveStream(live, cors) {
  return new EventStream((request, response) => {
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      connection: "keep-alive",
      ...cors,
    });
    const send = (event, data) => response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    response.write(": open\n\n");
    send("hello", live.state());
    const beat = setInterval(() => response.write(": beat\n\n"), HEARTBEAT_MS);
    beat.unref();
    const off = live.subscribe(send);
    const close = () => {
      clearInterval(beat);
      off();
    };
    request.on("close", close);
    response.on("error", close);
  });
}
