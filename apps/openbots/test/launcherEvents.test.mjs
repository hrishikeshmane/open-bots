import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { readChannelsConfig, writeChannelsConfig } from "../src/channels/config.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { readClock, writeClock } from "../src/limits/clock.mjs";
import { markChanged, onChanged } from "../src/control/changed.mjs";
import * as Connectors from "../src/control/connectors.mjs";
import { createEventHub, DEADLINES, parseTopics, RELATED, touches, UNEXPECTED_TOPIC_FAILURE, WATCHABLE } from "../src/control/launcherEvents.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { updateRemote } from "../src/remote/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";
import { until } from "./until.mjs";

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** A hub over a table of values; `reads` counts reads per topic. */
function hubOver(values, options = {}) {
  const reads = new Map();
  const hub = createEventHub({
    read: async (topic, context) => {
      reads.set(topic, (reads.get(topic) ?? 0) + 1);
      const value = typeof values[topic] === "function" ? values[topic](context) : values[topic];
      return value === undefined ? { ok: false, status: 404, error: "not found" } : { ok: true, value };
    },
    ...options,
  });
  return { hub, reads };
}

const recorder = () => {
  const events = [];
  return { events, send: (event, data) => events.push({ event, ...data }) };
};

describe("the launcher's event hub", () => {
  it("starts every stream with a snapshot of exactly what it watches", async () => {
    const { hub } = hubOver({ "/v1/health": { ok: true }, "/v1/notifications": { muted: [] } });
    const tab = recorder();
    await hub.open(["/v1/health", "/v1/missing"], {}, tab.send);
    assert.deepEqual(tab.events, [{ event: "snapshot", seq: 1, topics: { "/v1/health": { ok: true, value: { ok: true } }, "/v1/missing": { ok: false, status: 404, error: "not found" } } }]);
    hub.close();
  });

  it("a read that breaks answers in words a person can act on, with its status word, and the error goes to the log", async () => {
    const logged = [];
    const hub = createEventHub({
      read: async () => {
        throw new TypeError("Cannot read properties of undefined (reading 'botId')");
      },
      onError: (error) => logged.push(error.message),
    });
    const tab = recorder();
    await hub.open(["/v1/health"], {}, tab.send);
    const result = tab.events[0].topics["/v1/health"];
    assert.deepEqual(result, { ok: false, status: 500, error: "Something went wrong in OpenBots on your computer. Try again; if it keeps happening, `openbots logs` says why.", word: "INTERNAL" });
    assert.deepEqual(result, { ok: false, status: 500, ...UNEXPECTED_TOPIC_FAILURE });
    assert.doesNotMatch(result.error, /internal error|botId|undefined/);
    assert.deepEqual(logged, ["Cannot read properties of undefined (reading 'botId')"]);
    hub.close();
  });

  it("sends a change only when a topic's answer changed, numbered after the snapshot", async () => {
    const values = { "/v1/routines/clock": { timeZone: null } };
    const { hub, reads } = hubOver(values);
    const tab = recorder();
    await hub.open(["/v1/routines/clock"], {}, tab.send);
    hub.invalidate(["v1", "routines", "clock"]);
    await until("the mark reads it again", () => reads.get("/v1/routines/clock") === 2);
    await tick(100);
    assert.equal(tab.events.length, 1, "the same answer again is no event");
    values["/v1/routines/clock"] = { timeZone: "Europe/Paris" };
    hub.invalidate(["v1", "routines", "clock", "task-1"]);
    await until("the change is sent", () => tab.events.length > 1);
    assert.deepEqual(tab.events.at(-1), { event: "change", seq: 2, topic: "/v1/routines/clock", result: { ok: true, value: { timeZone: "Europe/Paris" } } });
    hub.close();
  });

  it("a write re-reads only the topics under its path", () => {
    assert.equal(touches(["v1", "bots", "scout", "computer", "input"], "/v1/bots/scout/computer"), true);
    assert.equal(touches(["v1", "channels", "slack"], "/v1/channels/slack/messages?bot=scout"), true);
    assert.equal(touches(["v1", "channels", "slack"], "/v1/channels"), true);
    assert.equal(touches(["v1", "bots", "other", "computer"], "/v1/bots/scout/computer"), false);
    assert.equal(touches(["v1", "presence"], "/v1/health"), false);
    assert.equal(touches(["v1", "bots", "scout", "state"], "/v1/bots/scout/computer"), false);
  });

  it("reads a topic once for every tab of the same caller, and apart for a phone", async () => {
    const { hub, reads } = hubOver({ "/v1/notifications": (context) => ({ for: context.deviceId ?? "computer" }) });
    const one = recorder();
    const two = recorder();
    const phone = recorder();
    await hub.open(["/v1/notifications"], {}, one.send);
    await hub.open(["/v1/notifications"], {}, two.send);
    await hub.open(["/v1/notifications"], { deviceId: "d1" }, phone.send);
    assert.equal(reads.get("/v1/notifications"), 2);
    assert.deepEqual(phone.events[0].topics["/v1/notifications"].value, { for: "d1" });
    assert.deepEqual(two.events[0].topics["/v1/notifications"].value, { for: "computer" });
    hub.close();
  });

  it("re-reads a watched topic on its own interval, and stops once nobody watches", async () => {
    let n = 0;
    const { hub, reads } = hubOver({ "/v1/bots/scout/computer": () => ({ n: (n += 1) }) }, { intervalOf: () => 20 });
    const tab = recorder();
    const stream = await hub.open(["/v1/bots/scout/computer"], {}, tab.send);
    await until("two changes by its interval alone", () => tab.events.filter((event) => event.event === "change").length >= 2);
    stream.close();
    const count = reads.get("/v1/bots/scout/computer");
    await tick(80);
    assert.equal(reads.get("/v1/bots/scout/computer"), count, "no reads after the last stream closed");
    assert.deepEqual(hub.state(), { streams: 0, groups: 0 });
  });

  it("reads a topic only the launcher writes once, until a writer marks it (the chat page's handoffs, rooms, channels, health)", async () => {
    // The launcher's CPU with a tab open (docs/dev/performance.md): these were read every 2.5 to 10 s by themselves.
    const keyOf = { "/v1/handoffs?open=1": "GET /v1/handoffs", "/v1/handoffs/settings": "GET /v1/handoffs/settings", "/v1/rooms": "GET /v1/rooms", "/v1/channels": "GET /v1/channels", "/v1/health": "GET /v1/health", "/v1/routines/clock": "GET /v1/routines/clock" };
    const values = Object.fromEntries(Object.keys(keyOf).map((topic) => [topic, { n: 0 }]));
    const { hub, reads } = hubOver(values, { intervalOf: (topic) => WATCHABLE[keyOf[topic]] });
    const tab = recorder();
    await hub.open(Object.keys(keyOf), {}, tab.send);
    await tick(3_200);
    for (const topic of Object.keys(keyOf)) assert.equal(reads.get(topic), 1, `${topic} is not read again by itself`);
    values["/v1/rooms"] = { n: 1 };
    hub.invalidate(["v1", "rooms"]);
    await until("the marked topic's change is sent", () => tab.events.length > 1);
    await tick(150);
    assert.equal(reads.get("/v1/rooms"), 2, "a mark reads it again");
    assert.equal(reads.get("/v1/channels"), 1, "and nothing else");
    assert.deepEqual(tab.events.at(-1), { event: "change", seq: 2, topic: "/v1/rooms", result: { ok: true, value: { n: 1 } } });
    hub.close();
  });

  it("still reads a topic only the launcher writes once a minute, for a file edited by hand (the backstop)", () => {
    // No mark reaches the stream when a person edits one of these files themselves: without a slow
    // read the page would show the old state until the next write.
    const backstopped = ["GET /v1/routines/clock", "GET /v1/channels", "GET /v1/channels/:surface/messages", "GET /v1/bots/:bot/limits", "GET /v1/handoffs", "GET /v1/handoffs/settings", "GET /v1/rooms", "GET /v1/connectors", "GET /v1/connectors/:bot"];
    for (const key of backstopped) assert.equal(WATCHABLE[key], 60_000, `${key} keeps its one-minute read`);
  });

  it("…and the hub makes that read by itself, with no mark", async () => {
    const values = { "/v1/rooms": { n: 0 } };
    // The table's own interval for the topic, scaled down 1,000 times so the test waits 0.2 s, not 3 minutes.
    const { hub, reads } = hubOver(values, { intervalOf: () => WATCHABLE["GET /v1/rooms"] / 1_000 });
    const tab = recorder();
    const stream = await hub.open(["/v1/rooms"], {}, tab.send);
    values["/v1/rooms"] = { n: 1 };
    await until("the hub's own read finds the edit", () => tab.events.length > 1);
    assert.ok(reads.get("/v1/rooms") >= 2, `read again with no mark (${reads.get("/v1/rooms")} reads)`);
    assert.deepEqual(tab.events.at(-1)?.result, { ok: true, value: { n: 1 } }, "and the page is told what the file says now");
    stream.close();
    hub.close();
  });

  it("names, for every topic that keeps an interval, what outside the launcher changes it", () => {
    const source = fs.readFileSync(new URL("../src/control/launcherEvents.mjs", import.meta.url), "utf8");
    const table = source.slice(source.indexOf("export const WATCHABLE"), source.indexOf("});", source.indexOf("export const WATCHABLE")));
    for (const [key, every] of Object.entries(WATCHABLE)) {
      assert.ok(every === null || (Number.isInteger(every) && every >= 2_000), `${key}: null, or an interval of at least 2 s`);
      const line = table.indexOf(`"${key}"`);
      const comment = table.lastIndexOf("//", line);
      assert.ok(comment !== -1 && table.slice(comment, line).trim().length > 4, `${key} has a comment above it`);
    }
  });

  it("reads an answer that ends by itself again once its time is up, and not before", async () => {
    const endsAt = Date.now() + 300;
    let value = { surfaces: [{ session: { armed: true, expiresAt: new Date(endsAt).toISOString() }, pairing: { expiresAt: null } }] };
    const readAt = [];
    const { hub, reads } = hubOver({ "/v1/channels": () => (readAt.push(Date.now()), value) }, { deadlineOf: () => DEADLINES["GET /v1/channels"] });
    const tab = recorder();
    await hub.open(["/v1/channels"], {}, tab.send);
    value = { surfaces: [{ session: { armed: false, expiresAt: null }, pairing: { expiresAt: null } }] };
    await until("read again once the session's time is up", () => tab.events.length > 1);
    assert.equal(reads.get("/v1/channels"), 2);
    // (A timer may fire a few ms early by the wall clock.)
    assert.ok(readAt[1] >= endsAt + 1_000 - 20, `not before its time and a second's slack (${readAt[1] - endsAt} ms after it)`);
    assert.equal(tab.events.at(-1).result.value.surfaces[0].session.armed, false);
    hub.close();
  });

  it("a write that lands while its topic is being read is read again after (never lost)", async () => {
    let release;
    let n = 0;
    let reads = 0;
    const hub = createEventHub({
      read: async () => {
        reads += 1;
        n += 1;
        const value = { n };
        if (n === 2) await new Promise((resolve) => (release = resolve));
        return { ok: true, value };
      },
    });
    const tab = recorder();
    await hub.open(["/v1/handoffs"], {}, tab.send);
    hub.invalidate(["v1", "handoffs"]);
    await until("read 2 begins", () => release !== undefined);
    // Read 2 has begun and not ended: this write may not be in what it returns.
    hub.invalidate(["v1", "handoffs"]);
    // Its own read comes due while read 2 still runs (a mark is read after SOON_MS, 60 ms).
    await tick(150);
    assert.equal(reads, 2, "one read at a time");
    release();
    await until("read 3's answer is sent", () => tab.events.at(-1).result?.value.n === 3);
    assert.equal(reads, 3);
    assert.deepEqual(tab.events.at(-1).result, { ok: true, value: { n: 3 } });
    hub.close();
  });

  it("a read that marks its own topic does not read it again (Executor's catalog), but other topics are", async () => {
    let hub;
    const reads = new Map();
    hub = createEventHub({
      read: async (topic) => {
        reads.set(topic, (reads.get(topic) ?? 0) + 1);
        if (topic === "/v1/executor/connections/c1") hub.invalidate(["v1", "executor"]);
        return { ok: true, value: {} };
      },
    });
    await hub.open(["/v1/executor/connections/c1", "/v1/executor"], {}, () => true);
    await until("Executor's status is read again", () => reads.get("/v1/executor") === 2);
    await tick(300);
    assert.equal(reads.get("/v1/executor/connections/c1"), 1, "no loop");
    assert.equal(reads.get("/v1/executor"), 2);
    hub.close();
  });

  it("a write changes the topics it names besides its own path (RELATED)", () => {
    const also = (segments) => RELATED.flatMap(([when, paths]) => (when(segments) ? paths : []));
    assert.ok(also(["v1", "bots", "scout", "state"]).some((path) => touches(path, "/v1/channels")), "a Bot's name: channels");
    assert.ok(also(["v1", "bots", "scout", "folder"]).some((path) => touches(path, "/v1/rooms")), "a Bot deleted: rooms");
    assert.deepEqual(also(["v1", "bots", "scout", "computer", "input"]), [], "a pointer move re-reads nothing else");
    assert.ok(also(["v1", "routines", "clock"]).some((path) => touches(path, "/v1/bots/scout/limits")), "the zone: each Bot's limits");
    assert.ok(also(["v1", "bots-provider"]).some((path) => touches(path, "/v1/connectors")), "the sandbox and the opt-in: which apps may act");
    assert.ok(touches(["v1", "bots", "*", "limits"], "/v1/bots/scout/limits"), "a mark's * stands for any Bot");
    assert.equal(touches(["v1", "bots", "*", "limits"], "/v1/bots/scout/computer"), false);
  });

  it("each of a Bot's app files marks the topics that read it, whatever wrote it", () => {
    const root = fs.realpathSync(scratchDir("openbots-app-files-"));
    const marks = [];
    const stop = onChanged((segments) => marks.push(segments));
    const marked = (write) => {
      marks.length = 0;
      write();
      return ["/v1/connectors", "/v1/connectors/scout", "/v1/connectors/writer"].filter((topic) => marks.some((segments) => touches(segments, topic)));
    };
    try {
      const scout = ["/v1/connectors", "/v1/connectors/scout"];
      assert.deepEqual(marked(() => Connectors.putAllowlist(root, "scout", { version: 1, apps: [{ slug: "gmail", classes: ["read"] }] })), scout);
      assert.deepEqual(marked(() => Connectors.putManifest(root, "scout", {})), scout);
      assert.deepEqual(marked(() => Connectors.writeInstalled(root, "scout", { snapshot: "s", entry: {} })), scout);
      assert.deepEqual(marked(() => Connectors.removeConnectors(root, "scout")), scout);
      assert.ok(marked(() => Connectors.writeToolsOff(root, "gmail", ["users_messages_send"])).includes("/v1/connectors"));
    } finally {
      stop();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("a stream that fell behind skips changes, then gets a fresh snapshot when it drains", async () => {
    const values = { "/v1/channels": { n: 0 } };
    const { hub, reads } = hubOver(values);
    const events = [];
    let full = false;
    const stream = await hub.open(["/v1/channels"], {}, (event, data) => {
      events.push({ event, ...data });
      return !full;
    });
    full = true;
    values["/v1/channels"] = { n: 1 };
    hub.invalidate(["v1", "channels"]);
    await until("the first change is sent", () => events.length > 1);
    values["/v1/channels"] = { n: 2 };
    hub.invalidate(["v1", "channels"]);
    await until("the second change is read", () => reads.get("/v1/channels") === 3);
    await tick(100);
    assert.deepEqual(events.map((event) => event.event), ["snapshot", "change"], "the second change is skipped while behind");
    full = false;
    stream.resync();
    assert.deepEqual(events.at(-1), { event: "snapshot", seq: 3, topics: { "/v1/channels": { ok: true, value: { n: 2 } } } });
    hub.close();
  });

  it("ends a stream whose caller no longer signs in", async () => {
    const { hub } = hubOver({ "/v1/health": {} });
    let alive = true;
    let ended = 0;
    await hub.open(["/v1/health"], {}, () => true, { alive: () => alive, end: () => (ended += 1) });
    hub.reauth();
    assert.equal(ended, 0);
    alive = false;
    hub.reauth();
    assert.equal(ended, 1);
    hub.close();
  });

  it("takes 1 to 32 distinct GET paths under /v1/, never itself", () => {
    assert.deepEqual(parseTopics("/v1/stream?topic=/v1/health&topic=/v1/health&topic=/v1/devices"), ["/v1/health", "/v1/devices"]);
    assert.equal(parseTopics("/v1/stream"), null);
    assert.equal(parseTopics("/v1/stream?topic=/v1/stream"), null);
    assert.equal(parseTopics("/v1/stream?topic=https://evil.example/v1/health"), null);
    assert.equal(parseTopics(`/v1/stream?${Array.from({ length: 33 }, (_, i) => `topic=/v1/bots/b${i}/computer`).join("&")}`), null);
  });

  it("watches only GET routes that exist and have a scope", () => {
    for (const key of Object.keys(WATCHABLE)) {
      assert.ok(key.startsWith("GET "), key);
      assert.ok(ROUTE_SCOPES[key], `${key} has a scope`);
    }
  });
});

// ---- the control API, end to end -------------------------------------------------------------

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
const WEB = `https://${HOST}`;
const remoteHeaders = { host: `${HOST}:9443`, "tailscale-user-login": OWNER, origin: WEB, "x-forwarded-for": "100.64.0.7" };

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-stream-"));
  const state = path.join(root, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return { root, paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function remoteOn(controlDir) {
  updateRemote(controlDir, () => ({
    version: 1,
    provider: "tailscale-serve",
    state: "on",
    host: HOST,
    ports: { web: 443, server: 8443, launcher: 9443 },
    targets: { web: 5174, server: 4776, launcher: 4779 },
    owner: { login: OWNER },
    hostHeader: "preserved",
    enabledAt: new Date().toISOString(),
    verifiedAt: new Date().toISOString(),
  }));
}

function request(port, { method = "GET", url, headers = {}, body }) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) }), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, json: chunks.length > 0 ? JSON.parse(Buffer.concat(chunks)) : null }));
    });
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** An open stream: its parsed events as they come, `next(predicate)`, `ended`, `close()`. */
function openStream(port, topics, headers) {
  const events = [];
  const waiters = [];
  let ended = false;
  const query = topics.map((topic) => `topic=${encodeURIComponent(topic)}`).join("&");
  const req = http.request({ host: "127.0.0.1", port, path: `/v1/stream?${query}`, headers: { host: `127.0.0.1:${port}`, ...headers } });
  const ready = new Promise((resolve, reject) => {
    req.on("response", (res) => {
      resolve(res);
      let buffer = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        buffer += chunk;
        let at;
        while ((at = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          const event = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.+)$/m.exec(block)?.[1];
          if (event && data) events.push({ event, ...JSON.parse(data) });
        }
        for (const waiter of [...waiters]) waiter();
      });
      res.on("end", () => {
        ended = true;
        for (const waiter of [...waiters]) waiter();
      });
    });
    req.on("error", (error) => (error.code === "ECONNRESET" ? null : reject(error)));
  });
  req.end();
  const next = (predicate, ms = 3_000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no such event in ${JSON.stringify(events)}`)), ms);
      const check = () => {
        const found = events.find(predicate);
        if (found === undefined) return;
        clearTimeout(timer);
        waiters.splice(waiters.indexOf(check), 1);
        resolve(found);
      };
      waiters.push(check);
      check();
    });
  const done = () =>
    new Promise((resolve) => {
      if (ended) return resolve();
      waiters.push(() => ended && resolve());
    });
  return { ready, events, next, done, close: () => req.destroy() };
}

describe("GET /v1/stream", () => {
  let box;
  let server;
  let port;
  let master;
  const auth = () => ({ authorization: `Bearer ${master}` });

  before(async () => {
    box = machine();
    master = ensureControlToken(box.paths.controlDir);
    addAllowedOrigins(box.paths.controlDir, ["http://127.0.0.1:5174"]);
    const deviceSessions = { mintPairing: (id) => ({ credential: `pairing-for-${id}` }), revokeSessions: () => 1 };
    server = await startControlServer({ port: 0, paths: box.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, deviceSessions, claimsPerMinute: 1000 });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    box?.cleanup();
  });

  it("answers the snapshot its GETs would, then a write's change at once", async () => {
    const stream = openStream(port, ["/v1/health", "/v1/routines/clock", "/v1/bots/scout/computer/frame", "/v1/nothing-here"], auth());
    const res = await stream.ready;
    assert.match(res.headers["content-type"], /text\/event-stream/);
    const snapshot = await stream.next((event) => event.event === "snapshot");
    const health = await request(port, { url: "/v1/health", headers: auth() });
    assert.deepEqual(snapshot.topics["/v1/health"], { ok: true, value: health.json });
    assert.equal(snapshot.topics["/v1/routines/clock"].value.timeZone, null);
    assert.equal(snapshot.topics["/v1/bots/scout/computer/frame"].code, "not_watchable", "a long-poll is never a topic");
    assert.deepEqual(snapshot.topics["/v1/nothing-here"], { ok: false, status: 404, error: "not found" }, "what its GET would answer");
    const started = Date.now();
    assert.equal((await request(port, { method: "PUT", url: "/v1/routines/clock", headers: auth(), body: { timeZone: "Asia/Tokyo" } })).status, 200);
    const change = await stream.next((event) => event.event === "change");
    assert.equal(change.seq, 2);
    assert.equal(change.topic, "/v1/routines/clock");
    assert.equal(change.result.value.timeZone, "Asia/Tokyo");
    assert.ok(Date.now() - started < 1_000, "a write reaches the stream within a second");
    stream.close();
  });

  it("a launcher writer's change reaches the stream within a second, with no write route (the routine clock, channels' settings)", async () => {
    const stream = openStream(port, ["/v1/routines/clock", "/v1/channels"], auth());
    try {
      const snapshot = await stream.next((event) => event.event === "snapshot");
      const wasOn = snapshot.topics["/v1/channels"].value.surfaces.find((surface) => surface.surface === "telegram").enabled;
      let started = Date.now();
      writeClock(box.paths, { ...(await readClock(box.paths)), timeZone: "America/Lima" });
      const clock = await stream.next((event) => event.event === "change" && event.topic === "/v1/routines/clock", 1_000);
      assert.equal(clock.result.value.timeZone, "America/Lima");
      assert.ok(Date.now() - started < 1_000);
      const config = await readChannelsConfig(box.paths);
      started = Date.now();
      writeChannelsConfig(box.paths, { ...config, surfaces: { ...config.surfaces, telegram: { ...config.surfaces.telegram, enabled: !wasOn } } });
      const channels = await stream.next((event) => event.event === "change" && event.topic === "/v1/channels", 1_000);
      assert.equal(channels.result.value.surfaces.find((surface) => surface.surface === "telegram").enabled, !wasOn);
      assert.ok(Date.now() - started < 1_000);
    } finally {
      stream.close();
    }
  });

  it("says when the server started at once when the supervisor marks it", async () => {
    const other = machine();
    let startedAt = null;
    const token = ensureControlToken(other.paths.controlDir);
    const api = await startControlServer({ port: 0, paths: other.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, t3StartedAt: () => startedAt });
    const stream = openStream(api.address().port, ["/v1/health"], { authorization: `Bearer ${token}` });
    try {
      await stream.next((event) => event.event === "snapshot");
      startedAt = "2026-12-14T10:00:00.000Z";
      markChanged(["v1", "health"]);
      const change = await stream.next((event) => event.event === "change", 1_000);
      assert.equal(change.result.value.t3StartedAt, startedAt);
    } finally {
      stream.close();
      api.close();
      other.cleanup();
    }
  });

  it("streams the handoff ledger, the handoff switch, the rooms list and Executor's status as their GETs answer (an idle tab's reads)", async () => {
    const topics = ["/v1/handoffs?open=1", "/v1/handoffs?bot=scout", "/v1/handoffs/settings", "/v1/rooms", "/v1/executor"];
    const stream = openStream(port, topics, auth());
    try {
      const snapshot = await stream.next((event) => event.event === "snapshot");
      for (const topic of topics) {
        const answer = await request(port, { url: topic, headers: auth() });
        const shown = snapshot.topics[topic];
        assert.notEqual(shown.code, "not_watchable", `${topic} is a topic`);
        if (answer.status < 400) assert.deepEqual(shown, { ok: true, value: answer.json }, topic);
        else assert.deepEqual([shown.ok, shown.status], [false, answer.status], `${topic}: the GET's own refusal`);
      }
    } finally {
      stream.close();
    }
  });

  it("tells every stream why the launcher stops, before it goes: a restart is not a stop (qa-fresh Q-05)", async () => {
    const box2 = machine();
    const token = ensureControlToken(box2.paths.controlDir);
    let stopping = null;
    const other = await startControlServer({ port: 0, paths: box2.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, stopping: () => stopping });
    const stream = openStream(other.address().port, ["/v1/health"], { authorization: `Bearer ${token}` });
    try {
      const snapshot = await stream.next((event) => event.event === "snapshot");
      assert.equal(snapshot.topics["/v1/health"].value.stopping, null);
      stopping = { for: "restart", at: "2026-12-11T22:00:00.000Z" };
      const started = Date.now();
      other.announceHealth();
      const change = await stream.next((event) => event.event === "change" && event.topic === "/v1/health");
      assert.deepEqual(change.result.value.stopping, stopping);
      assert.ok(Date.now() - started < 400, "within the supervisor's announce window (supervisor.mjs ANNOUNCE_MS)");
    } finally {
      stream.close();
      other.close();
      box2.cleanup();
    }
  });

  it("refuses a stream without topics or a bearer", async () => {
    assert.equal((await request(port, { url: "/v1/stream", headers: auth() })).status, 400);
    assert.equal((await request(port, { url: "/v1/stream?topic=/v1/health" })).status, 401);
  });

  it("gives a phone only what its scopes allow, and ends its stream when it is revoked", async () => {
    remoteOn(box.paths.controlDir);
    const code = await request(port, { method: "POST", url: "/v1/devices/codes", headers: auth(), body: { label: "iPhone" } });
    const claimed = await request(port, { method: "POST", url: "/v1/devices/claim", headers: remoteHeaders, body: { code: code.json.code, label: "iPhone" } });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    const phone = { ...remoteHeaders, authorization: `Bearer ${claimed.json.controlToken}` };
    const computer = openStream(port, ["/v1/devices"], auth());
    await computer.next((event) => event.event === "snapshot");
    const stream = openStream(port, ["/v1/devices", "/v1/notifications", "/v1/health"], phone);
    const snapshot = await stream.next((event) => event.event === "snapshot");
    assert.equal(snapshot.topics["/v1/devices"].status, 403);
    assert.equal(snapshot.topics["/v1/devices"].code, "local_only");
    const notifications = await request(port, { url: "/v1/notifications", headers: phone });
    assert.deepEqual(snapshot.topics["/v1/notifications"], { ok: true, value: notifications.json });
    assert.equal(snapshot.topics["/v1/health"].ok, true);
    assert.equal((await request(port, { method: "DELETE", url: `/v1/devices/${claimed.json.device.id}`, headers: auth() })).status, 200);
    await stream.done();
    const change = await computer.next((event) => event.event === "change" && event.topic === "/v1/devices");
    assert.deepEqual(change.result.value.devices, []);
    computer.close();
  });
});
