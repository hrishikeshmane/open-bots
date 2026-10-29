// Phone loop phase 2 (docs/hld/phone-loop.md §6.7, §8.3): presence (src/notify/presence.mjs and
// `PUT /v1/presence`), and the pipeline's use of it: nothing about a watched Bot, a request it
// shows marked seen for good, and at most two reminders for a card nobody has seen. Plus the
// low items of the phase-1 review: a simulated push service never on a launcher or the user's T3
// port, and the push Topic keyed with the install's secret.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken } from "../src/control/token.mjs";
import { writeClock } from "../src/limits/clock.mjs";
import { normalizeConfig, readNotificationsConfig, writeNotifications } from "../src/notify/config.mjs";
import { createPushPipeline } from "../src/notify/pipeline.mjs";
import { createPresence, devPresenceIdle, PRESENCE_IDLE_MS, PRESENCE_TTL_MS } from "../src/notify/presence.mjs";
import { devReminderDelays, ensureVapidKeys, parsePushEndpoint, pushTopic, topicSecret, webPushTestService } from "../src/notify/webpush.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { recordTerminalAnswer } from "../src/control/closers.mjs";
import { composePush, composeWebPush, isPushPath } from "../../../packages/bot-kit/src/notify/index.ts";

function fakeMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-presence-")));
  const state = path.join(root, "home", "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: path.join(root, "home") });
  return { root, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const report = (extra = {}) => ({ clientId: "tab-0000001", view: { kind: "bot", slug: "chief-of-staff" }, visible: true, focused: true, idleMs: 0, ...extra });

describe("presence store", () => {
  it("a visible, focused tab on a Bot's chat watches it until the report lapses (45 s)", () => {
    let clock = 1_000_000;
    const changes = [];
    const presence = createPresence({ now: () => clock, onChange: (watching) => changes.push(watching) });
    assert.deepEqual(presence.update(report()), { ok: true, ttlMs: PRESENCE_TTL_MS });
    assert.deepEqual(presence.watching(), [{ slug: "chief-of-staff", threadId: null, until: 1_000_000 + PRESENCE_TTL_MS, attentionAt: 1_000_000 }]);
    assert.equal(changes.length, 1);
    clock += PRESENCE_TTL_MS;
    assert.deepEqual(presence.watching(), [], "lapsed without a new report");
  });

  it("hidden, elsewhere, or idle past 2 minutes, focused or not: not watching", () => {
    const clock = 5_000_000;
    const presence = createPresence({ now: () => clock });
    presence.update(report({ visible: false }));
    presence.update(report({ clientId: "tab-0000002", view: null }));
    presence.update(report({ clientId: "tab-0000003", focused: false, idleMs: PRESENCE_IDLE_MS + 1 }));
    // The security review's repro: a focused tab nobody has touched for an hour.
    presence.update(report({ clientId: "tab-0000005", focused: true, idleMs: 3_600_000 }));
    assert.deepEqual(presence.watching(), []);
    presence.update(report({ clientId: "tab-0000004", focused: false, idleMs: PRESENCE_IDLE_MS - 10_000 }));
    assert.deepEqual(presence.watching(), [{ slug: "chief-of-staff", threadId: null, until: clock + 10_000, attentionAt: null }], "unfocused: only until the idle limit, and no attention");
    // The same tab moving away ends it at once.
    presence.update(report({ clientId: "tab-0000004", view: null }));
    assert.deepEqual(presence.watching(), []);
    // Focused, input 30 s ago: watching until that input is 2 minutes old; attention placed then.
    presence.update(report({ clientId: "tab-0000006", focused: true, idleMs: 30_000 }));
    assert.deepEqual(presence.watching(), [{ slug: "chief-of-staff", threadId: null, until: clock + Math.min(PRESENCE_TTL_MS, PRESENCE_IDLE_MS - 30_000), attentionAt: clock - 30_000 }]);
  });

  it("refuses anything but the exact shape", () => {
    const presence = createPresence();
    for (const bad of [null, [], { ...report(), extra: 1 }, report({ clientId: "x" }), report({ clientId: "../../etc/pass" }), report({ view: { kind: "room", slug: "x" } }), report({ view: { kind: "bot", slug: "Bad Slug" } }), report({ view: { kind: "bot", slug: "a", other: 1 } }), report({ visible: "yes" }), report({ idleMs: -1 }), report({ idleMs: 1.5 })]) {
      assert.throws(() => presence.update(bad), { status: 400 }, JSON.stringify(bad));
    }
  });

  it("keeps at most 64 tabs", () => {
    let clock = 0;
    const presence = createPresence({ now: () => clock });
    for (let index = 0; index < 80; index += 1) {
      clock += 1;
      presence.update(report({ clientId: `tab-${String(index).padStart(8, "0")}`, view: { kind: "bot", slug: `bot-${index}` } }));
    }
    const slugs = presence.watching().map((entry) => entry.slug);
    assert.equal(slugs.length, 64);
    assert.equal(slugs.includes("bot-0"), false, "the oldest went");
  });
});

function request(port, { method = "PUT", url = "/v1/presence", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe("control API: PUT /v1/presence", () => {
  let machine;
  let server;
  let port;
  let token;
  const seen = [];
  const notifier = { reload: () => {}, status: () => ({ state: "running", detail: null, since: null }), presence: (watching) => seen.push(watching) };
  const WEB = "http://127.0.0.1:5175";
  before(async () => {
    machine = fakeMachine();
    token = ensureControlToken(machine.paths.controlDir);
    addAllowedOrigins(machine.paths.controlDir, [WEB]);
    server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, notifier });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    machine?.cleanup();
  });

  it("only an authenticated OpenBots tab: the bearer, an allowed Origin, never a script without one", async () => {
    const body = JSON.stringify(report());
    assert.equal((await request(port, { headers: { origin: WEB, "content-type": "application/json" }, body })).status, 401, "no bearer");
    const script = await request(port, { headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body });
    assert.equal(script.status, 403, "the token without a browser Origin");
    assert.equal(script.json.code, "browser_only");
    assert.equal((await request(port, { headers: { authorization: `Bearer ${token}`, origin: "https://evil.example", "content-type": "application/json" }, body })).status, 403, "a foreign Origin");
    assert.deepEqual(seen, [], "nothing reached the notifier");
    const ok = await request(port, { headers: { authorization: `Bearer ${token}`, origin: WEB, "content-type": "application/json" }, body });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json, { ok: true, ttlMs: PRESENCE_TTL_MS });
    assert.equal(seen.at(-1)[0].slug, "chief-of-staff");
    assert.equal((await request(port, { headers: { authorization: `Bearer ${token}`, origin: WEB, "content-type": "application/json" }, body: JSON.stringify({ ...report(), pad: "x".repeat(2000) }) })).status, 413);
  });
});

// ---- the pipeline ------------------------------------------------------------------------------
const T0 = Date.parse("2026-10-16T09:00:00.000Z");
const iso = (ms) => new Date(T0 + ms).toISOString();
const MIN = 60_000;

function botMachine(config = {}) {
  const machine = fakeMachine();
  fs.mkdirSync(path.join(machine.paths.projectsDir, "chief-of-staff"), { recursive: true });
  const spec = { specVersion: 1, id: "chief-of-staff", version: "1.0.0", name: "Chief of Staff", description: "QA", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "test" } };
  fs.writeFileSync(path.join(machine.paths.projectsDir, "chief-of-staff", "bot.json"), JSON.stringify(spec));
  writeNotifications(machine.paths, normalizeConfig({ enabled: true, topic: "openbots-test", server: "http://127.0.0.1:9", allowPrivateNetwork: true, quietHours: { timeZone: "UTC" }, ...config }), undefined);
  return machine;
}
const project = (machine) => ({ id: "p-cos", title: "cos", workspaceRoot: path.join(machine.paths.projectsDir, "chief-of-staff"), defaultModel: null, createdAt: iso(0), updatedAt: iso(0) });
const thread = (fields = {}) => ({ id: "t-cos", projectId: "p-cos", title: "cos", status: "idle", pendingRuntimeRequest: null, lastError: null, latestRunCompletedAt: null, lastVisitedAt: null, activityRunStatus: null, activeRunId: null, latestRunId: null, lastMessage: null, pinnedAt: iso(1), autoSettleDisabledAt: iso(1), createdAt: iso(0), updatedAt: iso(0), ...fields });
const pending = (id, createdAt = 0) => ({ status: "running", activityRunStatus: "running", latestRunId: "run-1", pendingRuntimeRequest: { id, kind: "command", createdAt: iso(createdAt) } });

function pipelineAt(machine, clock, { webPush = null, channel = null, chat = () => ({ runs: [], items: [] }) } = {}) {
  const sent = [];
  const timers = [];
  const pipeline = createPushPipeline({
    webPush,
    channel,
    paths: machine.paths,
    readConfig: () => readNotificationsConfig(machine.paths).config,
    readToken: () => null,
    send: async (_config, _token, message) => {
      sent.push(message);
      return { status: 200 };
    },
    defaultClickOrigin: null,
    batchMs: 1000,
    now: () => clock.now,
    setTimer: (fn, ms) => {
      timers.push({ fn, at: clock.now + ms });
      return timers.length;
    },
    clearTimer: () => {},
  });
  pipeline.setLookups({
    pendingPreview: async () => ({ requestId: "r", requestKind: "command", appName: null, tool: { kind: "command", command: "rm -rf ~/x", input: "rm -rf" } }),
    threadChat: async (threadId) => chat(threadId),
    routines: async () => [],
  });
  return { pipeline, sent, timers };
}

describe("push pipeline: presence and reminders", () => {
  it("nothing is pushed about a Bot while a tab watches it, and its waiting card is seen: no reminder ever", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      // A focused tab with input after the card arrived: attention.
      clock.now = T0 + 2000;
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: null, until: clock.now + 45_000, attentionAt: T0 + 1500 }]);
      await pipeline.flush();
      assert.equal(sent.length, 0, "watched: no needs-you push");
      // The tab goes; reminder times pass: nothing, the card was seen.
      pipeline.setPresence([]);
      for (const minutes of [16, 121]) {
        clock.now = T0 + minutes * MIN;
        pipeline.scanReminders();
        await pipeline.flush();
      }
      assert.equal(sent.length, 0, "seen: no reminders");
      // A restart (same push log): still nothing.
      pipeline.stop();
      const again = pipelineAt(machine, clock);
      again.pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread(pending("req-1"))] });
      await again.pipeline.flush();
      assert.equal(again.sent.length, 0);
    } finally {
      machine.cleanup();
    }
  });

  it("a tab open on the chat with no input after the card: no push at that moment, but the reminders still come", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      // Focused, last input a second before the card arrived; the report keeps coming.
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: null, until: T0 + 45_000, attentionAt: T0 - 1000 }]);
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      assert.equal(sent.length, 0, "watched: held back now");
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: null, until: T0 + 90_000, attentionAt: T0 - 1000 }]);
      clock.now = T0 + 15 * MIN;
      pipeline.setPresence([]);
      pipeline.scanReminders();
      await pipeline.flush();
      assert.deepEqual(sent.map((message) => message.title), ["Chief of Staff is still waiting for you"], "never seen: reminded");
      const log = fs.readFileSync(pipeline.logPath(), "utf8");
      assert.equal(log.includes("seen:req-1"), false, "no seen mark without attention");
    } finally {
      machine.cleanup();
    }
  });

  it("the security review's repro: a focused tab idle for an hour silences nothing", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      const presence = createPresence({ now: () => clock.now });
      presence.update(report({ clientId: "tab-abandoned", focused: true, idleMs: 3_600_000 }));
      pipeline.setPresence(presence.watching());
      clock.now = T0 + 10_000;
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1", 10_000)) });
      await pipeline.flush();
      assert.equal(sent.length, 1, "the needs-you push goes out");
      for (const minutes of [16, 121]) {
        clock.now = T0 + minutes * MIN;
        pipeline.scanReminders();
        await pipeline.flush();
      }
      assert.equal(sent.length, 3, "and both reminders");
      assert.equal(fs.readFileSync(pipeline.logPath(), "utf8").includes("seen:req-1"), false);
    } finally {
      machine.cleanup();
    }
  });

  it("unwatched: needs-you, then 'still waiting' at 15 min and at 2 h, then nothing", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 };
      const { pipeline, sent, timers } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      assert.deepEqual(sent.map((message) => message.title), ["Chief of Staff needs you"]);
      assert.ok(timers.some((timer) => timer.at === T0 + 15 * MIN), "the next look is when the first reminder is due");
      clock.now = T0 + 15 * MIN;
      pipeline.scanReminders();
      await pipeline.flush();
      assert.equal(sent[1].title, "Chief of Staff is still waiting for you");
      assert.equal(sent[1].message, "Wants to run a command · waiting since 9:00 AM");
      assert.equal(JSON.stringify(sent).includes("rm -rf"), false, "never the command");
      clock.now = T0 + 120 * MIN;
      pipeline.scanReminders();
      await pipeline.flush();
      assert.equal(sent.length, 3);
      clock.now = T0 + 600 * MIN;
      pipeline.scanReminders();
      await pipeline.flush();
      assert.equal(sent.length, 3, "at most two");
    } finally {
      machine.cleanup();
    }
  });

  it("tells time on the install's zone (Settings › Routines), not the server's: reminders, and quiet hours set without a zone", async () => {
    // The QA host: the owner in Los Angeles, the server on UTC; quiet hours saved with no zone of their own.
    const machine = botMachine({ quietHours: { enabled: true, start: "01:00", end: "01:30", timeZone: null } });
    try {
      writeClock(machine.paths, { version: 1, timeZone: "America/Los_Angeles", routines: {} });
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      // 09:00 UTC is 02:00 in Los Angeles: outside 01:00-01:30 there (inside it on the server's clock would be 01:00-01:30 UTC).
      await pipeline.flush();
      assert.deepEqual(sent.map((message) => message.title), ["Chief of Staff needs you"]);
      clock.now = T0 + 15 * MIN;
      pipeline.scanReminders();
      await pipeline.flush();
      assert.equal(sent[1].message, "Wants to run a command · waiting since 2:00 AM", "9:00 AM UTC, on the owner's clock");
    } finally {
      machine.cleanup();
    }
  });

  it("quiet hours set without a zone hold pushes on the owner's clock", async () => {
    const machine = botMachine({ quietHours: { enabled: true, start: "01:30", end: "03:00", timeZone: null } });
    try {
      writeClock(machine.paths, { version: 1, timeZone: "America/Los_Angeles", routines: {} });
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread(pending("req-1"))] });
      await pipeline.flush();
      assert.equal(sent.length, 0, "02:00 in Los Angeles is quiet (09:00 on the server's clock is not)");
    } finally {
      machine.cleanup();
    }
  });

  it("seen between the push and the reminder: no reminder; answered: none either", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      clock.now = T0 + 5 * MIN;
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: null, until: clock.now + 45_000, attentionAt: clock.now - 2000 }]);
      clock.now = T0 + 16 * MIN;
      pipeline.setPresence([]);
      pipeline.scanReminders();
      await pipeline.flush();
      assert.equal(sent.length, 1, "seen at 5 min: no reminder at 15");

      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-2", 16 * MIN)) });
      await pipeline.flush();
      assert.equal(sent.length, 2, "a new card pushes");
      pipeline.handleItem({ kind: "thread", thread: thread({ status: "running", latestRunId: "run-1", activityRunStatus: "running" }) });
      clock.now = T0 + 32 * MIN;
      pipeline.scanReminders();
      await pipeline.flush();
      assert.equal(sent.length, 2, "answered: no reminder (and no follow-up while the chat doesn't say how it closed)");
    } finally {
      machine.cleanup();
    }
  });

  it("watched while queued: dropped at send time; a lapsed report counts for nothing", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: null, until: T0 - 1 }]);
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      assert.deepEqual(pipeline.queued(), ["request:req-1"], "a lapsed report: queued as usual");
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: null, until: T0 + 45_000 }]);
      await pipeline.flush();
      assert.equal(sent.length, 0, "watched by the time it went out");
    } finally {
      machine.cleanup();
    }
  });

  it("a card first seen long ago (a restart): its needs-you, but no catch-up reminders", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 + 300 * MIN };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread(pending("req-old", 0))] });
      await pipeline.flush();
      assert.deepEqual(sent.map((message) => message.title), ["Chief of Staff needs you"]);
    } finally {
      machine.cleanup();
    }
  });

  it("reminders follow their toggle, needs-you's, mutes and quiet hours", async () => {
    for (const [config, label] of [[{ events: { reminders: false } }, "reminders off"], [{ events: { needsYou: false } }, "needs-you off"], [{ mutedBots: ["chief-of-staff"] }, "muted"]]) {
      const machine = botMachine(config);
      try {
        const clock = { now: T0 };
        const { pipeline, sent } = pipelineAt(machine, clock);
        pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
        pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
        await pipeline.flush();
        clock.now = T0 + 16 * MIN;
        pipeline.scanReminders();
        await pipeline.flush();
        assert.equal(sent.filter((message) => /still waiting/.test(message.title)).length, 0, label);
      } finally {
        machine.cleanup();
      }
    }
    const machine = botMachine({ quietHours: { enabled: true, start: "09:10", end: "10:00", timeZone: "UTC" } });
    try {
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      clock.now = T0 + 15 * MIN;
      pipeline.scanReminders();
      await pipeline.flush();
      assert.equal(sent.length, 1, "held through quiet hours");
      clock.now = T0 + 61 * MIN;
      await pipeline.flush();
      assert.equal(sent.at(-1).title, "Chief of Staff is still waiting for you", "sent when they end, still true");
    } finally {
      machine.cleanup();
    }
  });
});

// Research 28 §5 item 2 (T3 Tots' `request.resolved` with `answeredHere`, and `stale-request`): a card
// that stops waiting replaces its push quietly where the ping went, cancels its reminders, never pings
// needs-you again, and the push log's `closed` list (the stale-request ledger) notes it.
// A real request id (QA P2-1: ~280 characters with `:` and `%`; short test ids hid the bug).
const REAL_ID =
  "runtime-request:provider:claudeAgent:provider-turn:provider-turn%3Aprovider%3AclaudeAgent%3Anative-turn%3Aturn%253Arun-attempt%253Arun%253Arun%25253Athread%25253Aa9a53a19-b975-4f5d-822a-884bdabec647%25253Aordinal%25253A1%253Aattempt%253A1:native-request:toolu_stub_bash_0_1:e99810b3-cb4f-4fe5-96c2-51faa3edda42";
describe("push pipeline: a card that stops waiting", () => {
  const sinks = () => {
    const web = [];
    const channel = [];
    return {
      web,
      channel,
      webPush: { subscriptions: () => [{ id: "sub-1", endpoint: "https://push.example/x", keys: {} }], send: async (_subscription, bytes) => web.push(JSON.parse(Buffer.from(bytes).toString("utf8"))), gone: () => {}, status: () => {} },
      sink: { send: async () => {}, closed: (event) => channel.push(event) },
    };
  };
  const ledger = (pipeline) => JSON.parse(fs.readFileSync(pipeline.logPath(), "utf8")).closed;

  it("answered after its push (here from the terminal): a quiet replacement on ntfy and Web Push saying who, the channels told, no reminder, no second needs-you", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 };
      const s = sinks();
      let requests = [];
      const { pipeline, sent } = pipelineAt(machine, clock, { webPush: s.webPush, channel: s.sink, chat: () => ({ runs: [], items: [], requests, pending: { approvals: [], questions: [] } }) });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending(REAL_ID)) });
      await pipeline.flush();
      assert.deepEqual([sent.map((message) => message.title), s.web.map((payload) => payload.kind)], [["Chief of Staff needs you"], ["needs-you"]]);
      // Allowed from the terminal (`openbots answer` leaves its record): the run carries on, the card is gone from the row.
      requests = [{ id: REAL_ID, kind: "command", status: "resolved", decision: "accept" }];
      recordTerminalAnswer(machine.paths, { botId: "chief-of-staff", threadId: "t-cos", requestId: REAL_ID, decision: "accept" });
      clock.now = T0 + 60_000;
      pipeline.handleItem({ kind: "thread", thread: thread({ status: "running", activityRunStatus: "running", latestRunId: "run-1" }) });
      await pipeline.flush();
      assert.deepEqual(sent.at(-1), { title: "Chief of Staff", message: "Answered from the terminal", priority: 2, tags: ["white_check_mark"], click: null });
      assert.deepEqual([s.web.at(-1).kind, s.web.at(-1).tag, s.web.at(-1).renotify, s.web.at(-1).badge, s.web.at(-1).body], ["closed", "bot:chief-of-staff", false, 0, "Answered from the terminal"]);
      assert.deepEqual(s.channel, [{ kind: "request-answered", requestId: REAL_ID, threadId: "t-cos", answeredFrom: "terminal", how: null, slug: "chief-of-staff", botName: "Chief of Staff", at: T0 + 60_000 }]);
      assert.deepEqual(ledger(pipeline).map((entry) => [entry.event, entry.requestId, entry.answeredFrom, entry.pinged]), [["request-answered", REAL_ID, "terminal", true]]);
      // The reminders' times pass: nothing more, ever (a restart included).
      for (const minutes of [16, 121]) {
        clock.now = T0 + minutes * MIN;
        pipeline.scanReminders();
        await pipeline.flush();
      }
      pipeline.handleItem({ kind: "thread", thread: thread({ status: "running", activityRunStatus: "running", latestRunId: "run-1", updatedAt: iso(5) }) });
      await pipeline.flush();
      assert.equal(sent.length, 2, "one follow-up, no reminder");
      assert.equal(sent.filter((message) => /needs you|still waiting/.test(message.title ?? "")).length, 1, "never a second needs-you");
      assert.equal(s.web.length, 2);
      for (const message of [...sent, ...s.web]) assert.doesNotMatch(JSON.stringify(message), /\bT3\b|\bthread/i);
    } finally {
      machine.cleanup();
    }
  });

  it("the badge needs-you is status needsYou's: a channel message still held keeps it at 1 after the card closes (review round 2)", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 };
      const s = sinks();
      let requests = [];
      const { pipeline } = pipelineAt(machine, clock, { webPush: s.webPush, channel: s.sink, chat: () => ({ runs: [], items: [], requests, pending: { approvals: [], questions: [] } }) });
      // A Slack message held for the owner (the channel session was off).
      const channels = machine.paths.channelsDir ?? path.join(machine.paths.root, "channels");
      fs.mkdirSync(channels, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(channels, "host.json"), JSON.stringify({ records: [{ botId: "chief-of-staff", state: "held" }] }));
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      requests = [{ id: "req-1", kind: "command", status: "resolved", decision: "accept" }];
      clock.now = T0 + 60_000;
      pipeline.handleItem({ kind: "thread", thread: thread({ status: "running", activityRunStatus: "running", latestRunId: "run-1" }) });
      await pipeline.flush();
      assert.deepEqual([s.web.at(-1).kind, s.web.at(-1).badge], ["closed", 1], "the held message still needs you");
    } finally {
      machine.cleanup();
    }
  });

  it("stale-request: the run ended with the card open: 'no longer waiting' where the ping went, and a ledger entry; a card nobody was told about gets the entry only", async () => {
    const machine = botMachine({ privacy: "title-only" });
    try {
      const clock = { now: T0 };
      const s = sinks();
      let requests = [];
      const { pipeline, sent } = pipelineAt(machine, clock, { webPush: s.webPush, channel: s.sink, chat: () => ({ runs: [], items: [], requests, pending: { approvals: [], questions: [] } }) });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      requests = [{ id: "req-1", kind: "file-change", status: "cancelled", decision: null, interruption: "run-ended", leftOpen: true }];
      clock.now = T0 + 30_000;
      pipeline.handleItem({ kind: "thread", thread: thread({ status: "completed", latestRunId: "run-1", latestRunCompletedAt: iso(30_000) }) });
      await pipeline.flush();
      assert.deepEqual(sent.at(-1), { title: null, message: "Chief of Staff: that request is no longer waiting", priority: 2, tags: ["hourglass"], click: null });
      assert.deepEqual([s.web.at(-1).kind, s.web.at(-1).title, s.web.at(-1).body], ["closed", "OpenBots", "Chief of Staff: that request is no longer waiting"]);
      assert.deepEqual(s.channel.map((event) => [event.kind, event.requestId, event.how]), [["stale-request", "req-1", "run-ended"]]);
      assert.deepEqual(ledger(pipeline).map((entry) => [entry.event, entry.requestId, entry.bot, entry.threadId, entry.how, entry.pinged]), [["stale-request", "req-1", "chief-of-staff", "t-cos", "run-ended", true]]);
      clock.now = T0 + 16 * MIN;
      pipeline.scanReminders();
      await pipeline.flush();
      assert.equal(sent.length, 2, "no reminder for it");
      // A card a watched tab saw (no push): when it goes stale, nothing is sent; the ledger still has it.
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: null, until: clock.now + 45_000, attentionAt: clock.now }]);
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-2", 16 * MIN)) });
      await pipeline.flush();
      pipeline.setPresence([]);
      requests = [{ id: "req-2", kind: "command", status: "cancelled", decision: null, interruption: "run-ended", leftOpen: true }];
      clock.now = T0 + 17 * MIN;
      pipeline.handleItem({ kind: "thread", thread: thread({ status: "completed", latestRunId: "run-2", latestRunCompletedAt: iso(17 * MIN), lastVisitedAt: iso(17 * MIN) }) });
      await pipeline.flush();
      assert.equal(sent.length, 2, "never pushed: no follow-up");
      assert.deepEqual(ledger(pipeline).map((entry) => [entry.event, entry.requestId, entry.pinged]), [["stale-request", "req-1", true], ["stale-request", "req-2", false]]);
    } finally {
      machine.cleanup();
    }
  });

  it("a card still waiting when its row moves on (a second card shown) is not closed; quiet hours hold the follow-up", async () => {
    const machine = botMachine({ quietHours: { enabled: true, start: "09:05", end: "10:00", timeZone: "UTC" } });
    try {
      const clock = { now: T0 };
      const s = sinks();
      let chatNow = { runs: [], items: [], requests: [], pending: { approvals: [{ requestId: "req-1" }], questions: [] } };
      const { pipeline, sent } = pipelineAt(machine, clock, { webPush: s.webPush, channel: s.sink, chat: () => chatNow });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-1")) });
      await pipeline.flush();
      // The row shows a second card while the first still waits: nothing closes.
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-2", 1000)) });
      await pipeline.flush();
      assert.equal(sent.filter((message) => message.priority === 2).length, 0);
      assert.deepEqual(s.channel, []);
      // Inside quiet hours (09:05-10:00) the first is answered: held, then sent when they end.
      chatNow = { ...chatNow, requests: [{ id: "req-1", kind: "command", status: "resolved", decision: "decline" }], pending: { approvals: [{ requestId: "req-2" }], questions: [] } };
      clock.now = T0 + 10 * MIN;
      pipeline.handleItem({ kind: "thread", thread: thread(pending("req-2", 1000)) });
      pipeline.handleItem({ kind: "thread", thread: thread({ ...pending("req-2", 1000), updatedAt: iso(10 * MIN) }) });
      await pipeline.flush();
      const before = sent.length;
      clock.now = T0 + 61 * MIN;
      await pipeline.flush();
      assert.ok(sent.slice(before).some((message) => message.message === "Answered"), JSON.stringify(sent));
    } finally {
      machine.cleanup();
    }
  });
});

describe("push pipeline: side chats (docs/hld/side-chats.md)", () => {
  const side = (fields = {}) => thread({ id: "t-side", title: "Trip planning", pinnedAt: null, autoSettleDisabledAt: null, ...fields });

  it("a side chat's card is pushed and opens that chat; a tab on the home chat holds nothing back, one on the side chat does", async () => {
    const machine = botMachine();
    try {
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread(), side()] });
      {
        const known = pipeline.botThreads();
        assert.deepEqual([known.get("t-cos")?.home, known.get("t-side")?.home, known.get("t-side")?.slug], [true, false, "chief-of-staff"]);
      }
      // Watching the home chat (an older tab: no chat in its report) says nothing about the side chat.
      pipeline.setPresence([{ slug: "chief-of-staff", until: T0 + 45_000, attentionAt: T0 + 1000 }]);
      pipeline.handleItem({ kind: "thread", thread: side(pending("req-side")) });
      clock.now = T0 + 2000;
      await pipeline.flush();
      assert.deepEqual(sent.map((message) => [message.title, message.click]), [["Chief of Staff needs you", null]]);
      // Watching the side chat itself holds its next card back.
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: "t-side", until: clock.now + 45_000, attentionAt: null }]);
      pipeline.handleItem({ kind: "thread", thread: side(pending("req-side-2", 3000)) });
      clock.now = T0 + 5000;
      await pipeline.flush();
      assert.equal(sent.length, 1, "watched: held back");
    } finally {
      machine.cleanup();
    }
  });

  it("the push opens the side chat (click and Web Push path)", () => {
    const item = { slug: "chief-of-staff", name: "Chief of Staff", chat: "t-side", event: { kind: "needs-you", key: "request:r1", threadId: "t-side", requestId: "r1", requestKind: "command", at: T0 } };
    assert.equal(composePush([item], { privacy: "summary", clickOrigin: "http://127.0.0.1:5174" }).click, "http://127.0.0.1:5174/bots/chief-of-staff/chats/t-side");
    const payload = composeWebPush([item], { privacy: "summary", badge: 1, at: iso(0) });
    assert.equal(payload.path, "/bots/chief-of-staff/chats/t-side?card=r1");
    assert.equal(isPushPath(payload.path), true);
    assert.equal(composeWebPush([{ ...item, chat: null }], { privacy: "summary", badge: 1, at: iso(0) }).path, "/bots/chief-of-staff?card=r1");
  });

  it("presence reports name the chat, checked strictly", () => {
    const presence = createPresence({ now: () => 1_000_000 });
    presence.update(report({ view: { kind: "bot", slug: "chief-of-staff", threadId: "t-side" } }));
    assert.deepEqual(presence.watching().map((entry) => [entry.slug, entry.threadId]), [["chief-of-staff", "t-side"]]);
    assert.throws(() => presence.update(report({ view: { kind: "bot", slug: "chief-of-staff", threadId: "../x/y" } })), /not a chat id/);
    assert.throws(() => presence.update(report({ view: { kind: "bot", slug: "chief-of-staff", extra: 1 } })), /view/);
  });
});

describe("push pipeline: a saved rule's use in a routine (saved rules step 4)", () => {
  it("is pushed even while a tab watches the Bot, past the hourly limit, and is held (not dropped) through quiet hours", async () => {
    const machine = botMachine({ maxPerBotPerHour: 1, quietHours: { enabled: true, start: "09:30", end: "10:00", timeZone: "UTC" } });
    try {
      const clock = { now: T0 };
      const { pipeline, sent } = pipelineAt(machine, clock);
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      // A focused tab with attention on the Bot: a needs-you is held back, a rule's use is not.
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: null, until: T0 + 45_000, attentionAt: T0 }]);
      pipeline.handleRuleEvent({ type: "rule-sent", botId: "chief-of-staff", requestId: "req-1", at: iso(0), detail: "Send to sam@acme.example" });
      await pipeline.flush();
      assert.deepEqual(sent.map((message) => [message.title, message.message]), [["Chief of Staff used a saved rule", "Send to sam@acme.example in a routine"]]);
      // The hourly limit (1) is used up: the next use still goes.
      pipeline.handleRuleEvent({ type: "rule-sent", botId: "chief-of-staff", requestId: "req-2", at: iso(1000), detail: "Fetch from docs.example.com" });
      await pipeline.flush();
      assert.equal(sent.length, 2, "never dropped by the hourly limit");
      // Quiet hours (09:30-10:00 UTC): held, then sent when they end.
      clock.now = T0 + 40 * MIN;
      pipeline.handleRuleEvent({ type: "rule-sent", botId: "chief-of-staff", requestId: "req-3", at: iso(40 * MIN), detail: "Send to sam@acme.example" });
      await pipeline.flush();
      assert.equal(sent.length, 2, "quiet hours hold it");
      clock.now = T0 + 61 * MIN;
      await pipeline.flush();
      assert.equal(sent.length, 3, "sent once quiet hours end");
    } finally {
      machine.cleanup();
    }
  });
});

// Fable as-built r1 ("before real users"): a handoff, or its answer, that waits for the owner is a
// needs-you push: its toggle, presence on the chat the card is in, quiet hours on the owner's zone,
// and nothing once it was tapped. The copy never names a chat's internals.
describe("push pipeline: a handoff that waits for you", () => {
  it("pushes a waiting handoff and a waiting answer as needs-you; held back while that chat is watched, through quiet hours, and dropped once tapped", async () => {
    const machine = botMachine({ quietHours: { enabled: true, start: "09:30", end: "10:00", timeZone: "UTC" } });
    try {
      const clock = { now: T0 };
      const sent = [];
      const waiting = new Set(["ho_00000000000000a1:handoff", "ho_00000000000000a2:answer", "ho_00000000000000a4:handoff"]);
      const pipeline = createPushPipeline({
        paths: machine.paths,
        readConfig: () => readNotificationsConfig(machine.paths).config,
        readToken: () => null,
        send: async (_config, _token, message) => {
          sent.push(message);
          return { status: 200 };
        },
        defaultClickOrigin: "http://127.0.0.1:5174",
        batchMs: 1000,
        now: () => clock.now,
        setTimer: () => 1,
        clearTimer: () => {},
        handoffWaiting: async (id, which) => waiting.has(`${id}:${which}`),
      });
      pipeline.setLookups({ pendingPreview: async () => null, threadChat: async () => ({ runs: [], items: [] }), routines: async () => [] });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      const event = (id, which, other, extra = {}) => ({ type: "handoff-waiting", which, recordId: id, botId: "chief-of-staff", threadId: "t-cos", other, at: iso(0), ...extra });
      pipeline.handleHandoffEvent(event("ho_00000000000000a1", "handoff", "Inbox Concierge"));
      pipeline.handleHandoffEvent(event("ho_00000000000000a1", "handoff", "Inbox Concierge"));
      clock.now = T0 + 2000;
      await pipeline.flush();
      assert.deepEqual(sent, [{ title: "Chief of Staff needs you", message: "A handoff to Inbox Concierge waits for you", priority: 4, tags: ["bell"], click: "http://127.0.0.1:5174/bots/chief-of-staff" }]);
      // Tapped within the batch: nothing.
      pipeline.handleHandoffEvent(event("ho_00000000000000a3", "handoff", "Inbox Concierge"));
      clock.now = T0 + 4000;
      await pipeline.flush();
      assert.equal(sent.length, 1, "no longer waiting: nothing sent");
      // Watching the chat the card is in holds it back.
      pipeline.setPresence([{ slug: "chief-of-staff", threadId: "t-cos", until: clock.now + 45_000, attentionAt: null }]);
      pipeline.handleHandoffEvent(event("ho_00000000000000a4", "handoff", "Research Analyst"));
      clock.now = T0 + 6000;
      await pipeline.flush();
      assert.equal(sent.length, 1, "watched: held back");
      pipeline.setPresence([]);
      // Quiet hours (09:30-10:00 UTC) hold the answer's push until they end.
      clock.now = T0 + 40 * MIN;
      pipeline.handleHandoffEvent(event("ho_00000000000000a2", "answer", "Research Analyst"));
      await pipeline.flush();
      assert.equal(sent.length, 1, "quiet hours hold it");
      clock.now = T0 + 61 * MIN;
      await pipeline.flush();
      assert.deepEqual(sent.at(-1), { title: "Chief of Staff needs you", message: "Its answer to Research Analyst's handoff waits for you", priority: 4, tags: ["bell"], click: "http://127.0.0.1:5174/bots/chief-of-staff" });
      for (const message of sent) assert.doesNotMatch(`${message.title} ${message.message}`, /\bthread|\brun\b|T3/i);
      // Malformed events push nothing.
      pipeline.handleHandoffEvent(event("nope", "handoff", "X"));
      pipeline.handleHandoffEvent(event("ho_00000000000000a5", "other", "X"));
      assert.deepEqual(pipeline.queued(), []);
    } finally {
      machine.cleanup();
    }
  });

  it("is off with the needs-you toggle", async () => {
    const machine = botMachine({ events: { needsYou: false } });
    try {
      const sent = [];
      const pipeline = createPushPipeline({ paths: machine.paths, readConfig: () => readNotificationsConfig(machine.paths).config, readToken: () => null, send: async (_c, _t, message) => sent.push(message), batchMs: 0, now: () => T0, setTimer: () => 1, clearTimer: () => {}, handoffWaiting: async () => true });
      pipeline.setLookups({ pendingPreview: async () => null, threadChat: async () => ({ runs: [], items: [] }), routines: async () => [] });
      pipeline.handleItem({ kind: "snapshot", projects: [project(machine)], threads: [thread()] });
      pipeline.handleHandoffEvent({ type: "handoff-waiting", which: "handoff", recordId: "ho_00000000000000b1", botId: "chief-of-staff", threadId: "t-cos", other: "Inbox Concierge", at: iso(0) });
      assert.deepEqual(pipeline.queued(), []);
    } finally {
      machine.cleanup();
    }
  });
});

describe("phase-1 review low items", () => {
  it("a simulated push service is never on a launcher port or the user's T3 ports", () => {
    for (const port of [3773, 3774, 4773, 4779, 5174, 4399, 4312]) {
      assert.equal(webPushTestService({ dev: true, env: { OPEN_BOTS_WEBPUSH_TEST_SERVICE: `http://127.0.0.1:${port}` } }), null, String(port));
      assert.throws(() => parsePushEndpoint(`http://127.0.0.1:${port}/push/x`, { testService: `http://127.0.0.1:${port}` }), { code: "blocked_address" }, String(port));
    }
    assert.throws(() => parsePushEndpoint("http://127.0.0.1:43123/push/x", { testService: "http://127.0.0.1:43123", loopbackPorts: new Set([43123]) }), { code: "blocked_address" }, "a registered launcher origin's port");
    assert.equal(parsePushEndpoint("http://127.0.0.1:43123/push/x", { testService: "http://127.0.0.1:43123", loopbackPorts: new Set([4773]) }).test, true);
  });

  it("the push Topic is keyed with the install's secret, so a slug can't be guessed from it", () => {
    const machine = fakeMachine();
    try {
      const secret = topicSecret(ensureVapidKeys(machine.paths));
      assert.ok(secret && secret.length === 32);
      const keyed = pushTopic("bot:chief-of-staff", secret);
      assert.match(keyed, /^b-[0-9a-f]{12}$/);
      assert.equal(pushTopic("bot:chief-of-staff", null), null, "no key, no Topic (never a bare hash anyone can compute)");
      assert.equal(keyed, pushTopic("bot:chief-of-staff", secret), "stable per Bot");
      assert.notEqual(keyed, pushTopic("bot:ops", secret));
    } finally {
      machine.cleanup();
    }
  });

  it("QA's short presence idle limit only on a dev launcher, between 5 s and 2 min", () => {
    assert.equal(devPresenceIdle({ dev: true, env: { OPEN_BOTS_DEV_PRESENCE_IDLE_MS: "10000" } }), 10_000);
    for (const raw of ["10", "999999", "abc", ""]) assert.equal(devPresenceIdle({ dev: true, env: { OPEN_BOTS_DEV_PRESENCE_IDLE_MS: raw } }), null, raw);
    assert.equal(devPresenceIdle({ dev: false, env: { OPEN_BOTS_DEV_PRESENCE_IDLE_MS: "10000" } }), null);
  });

  it("QA's short reminder delays only on a dev launcher, and only sane ones", () => {
    assert.deepEqual(devReminderDelays({ dev: true, env: { OPEN_BOTS_DEV_REMINDER_DELAYS_MS: "6000,14000" } }), [6000, 14000]);
    for (const raw of ["6000", "14000,6000", "10,20", "6000,99999999", "a,b"]) assert.equal(devReminderDelays({ dev: true, env: { OPEN_BOTS_DEV_REMINDER_DELAYS_MS: raw } }), null, raw);
    assert.equal(devReminderDelays({ dev: false, env: { OPEN_BOTS_DEV_REMINDER_DELAYS_MS: "6000,14000" } }), null);
  });
});
