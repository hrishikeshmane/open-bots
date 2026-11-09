import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { applyClock, readClock, writeClock } from "../src/limits/clock.mjs";
import { createLimitsService } from "../src/limits/service.mjs";
import { resolveLayout } from "../src/paths.mjs";

function tempState() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-clock-")));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
  fs.mkdirSync(layout.root, { recursive: true });
  return { paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const daily = (patch = {}) => ({
  id: "daily-1",
  title: "Morning brief",
  prompt: "Brief me.",
  enabled: true,
  schedule: { type: "daily", timeOfDay: "05:30", weekdays: null },
  projectId: "project-a",
  threadId: "thread-a",
  model: { instanceId: "fake", model: "default" },
  runCount: 4,
  lastRunAt: null,
  nextRunAt: null,
  updatedAt: "2026-10-01T00:00:00.000Z",
  ...patch,
});

/** A fake T3 session: rows, setEnabled and setSchedule recorded. */
function fakeT3(rows) {
  const calls = [];
  return {
    calls,
    rows,
    session: {
      setEnabled: async (id, enabled) => {
        calls.push(["setEnabled", id, enabled]);
        const row = rows.find((candidate) => candidate.id === id);
        row.enabled = enabled;
        return { ...row };
      },
      setSchedule: async (routine, schedule) => {
        calls.push(["setSchedule", routine.id, schedule]);
        const row = rows.find((candidate) => candidate.id === routine.id);
        row.schedule = { ...schedule, ...(schedule.type === "daily" ? { weekdays: schedule.weekdays ?? null } : {}) };
        return { ...row };
      },
    },
  };
}

describe("the routine clock (launcher)", () => {
  it("re-times a Berlin routine on a UTC server across DST, and only once", async () => {
    const state = tempState();
    try {
      writeClock(state.paths, {
        version: 1,
        timeZone: "Europe/Berlin",
        routines: { "daily-1": { botId: "ada", timeZone: "Europe/Berlin", when: { kind: "daily", time: "07:30", weekdays: null }, source: null, baseRunCount: 4, wrote: { timeOfDay: "05:30", weekdays: null }, state: null, savedAt: "2026-10-01T00:00:00.000Z" } },
      });
      const t3 = fakeT3([daily()]);
      // Before Saturday's run: 05:30 UTC is right.
      assert.equal(await applyClock({ paths: state.paths, t3: t3.session, routines: t3.rows, serverZone: "UTC", nowMs: Date.parse("2026-10-24T04:00:00Z") }), 0);
      // After it, Sunday's 07:30 is CET: 06:30 UTC. Not before 06:30 UTC has passed today (T3 would run it again then).
      assert.equal(await applyClock({ paths: state.paths, t3: t3.session, routines: t3.rows, serverZone: "UTC", nowMs: Date.parse("2026-10-24T06:00:00Z") }), 0);
      assert.equal(await applyClock({ paths: state.paths, t3: t3.session, routines: t3.rows, serverZone: "UTC", nowMs: Date.parse("2026-10-24T06:31:00Z") }), 1);
      assert.deepEqual(t3.calls, [["setSchedule", "daily-1", { type: "daily", timeOfDay: "06:30" }]]);
      assert.deepEqual((await readClock(state.paths)).routines["daily-1"].wrote, { timeOfDay: "06:30", weekdays: null });
      assert.equal(await applyClock({ paths: state.paths, t3: t3.session, routines: t3.rows, serverZone: "UTC", nowMs: Date.parse("2026-10-24T06:32:00Z") }), 0);
      // Paused: left alone until it's resumed (the limits' resume reads updatedAt).
      t3.rows[0].enabled = false;
      assert.equal(await applyClock({ paths: state.paths, t3: t3.session, routines: t3.rows, serverZone: "UTC", nowMs: Date.parse("2027-04-01T06:00:00Z") }), 0);
    } finally {
      state.cleanup();
    }
  });

  it("records a once reminder's run without touching its row (T3 runs it once), and forgets a routine that is gone", async () => {
    const state = tempState();
    try {
      writeClock(state.paths, {
        version: 1,
        timeZone: "Europe/Berlin",
        routines: {
          "once-1": { botId: "ada", timeZone: "Europe/Berlin", when: { kind: "once", at: "2026-10-17T09:00" }, source: "proposal:item-1:0", baseRunCount: 0, wrote: null, state: "pending", savedAt: "2026-10-16T08:00:00.000Z" },
          "gone-1": { botId: "ada", timeZone: "UTC", when: { kind: "every", minutes: 60 }, source: null, baseRunCount: 0, wrote: null, state: null, savedAt: "2026-10-16T08:00:00.000Z" },
        },
      });
      const once = daily({ id: "once-1", schedule: { type: "once", runAt: "2026-10-17T07:00:00.000Z" }, runCount: 1, lastRunAt: "2026-10-17T07:00:00.000Z", nextRunAt: null });
      const t3 = fakeT3([once]);
      assert.equal(await applyClock({ paths: state.paths, t3: t3.session, routines: t3.rows, serverZone: "UTC", nowMs: Date.parse("2026-10-17T07:00:40Z") }), 2);
      assert.deepEqual(t3.calls, []);
      const clock = await readClock(state.paths);
      assert.equal(clock.routines["once-1"].state, "done");
      assert.equal("gone-1" in clock.routines, false);
      // Another bot's sidecar never touches this one's routines.
      assert.equal(await applyClock({ paths: state.paths, t3: t3.session, routines: t3.rows, serverZone: "UTC", nowMs: Date.now(), only: new Set(["bea"]) }), 0);
    } finally {
      state.cleanup();
    }
  });

  it("moves an earlier build's interval once reminder to T3's one-time schedule, then pauses one that ran", async () => {
    const state = tempState();
    try {
      const legacy = { botId: "ada", timeZone: "Europe/Berlin", when: { kind: "once", at: "2026-10-17T09:00" }, source: null, baseRunCount: 0, wrote: { everyMs: 82_800_000 }, state: "pending", savedAt: "2026-10-16T08:00:00.000Z" };
      writeClock(state.paths, { version: 1, timeZone: "Europe/Berlin", routines: { "once-1": legacy } });
      const row = daily({ id: "once-1", schedule: { type: "interval", everyMs: 82_800_000 }, runCount: 0, nextRunAt: "2026-10-17T07:00:00.000Z" });
      const t3 = fakeT3([row]);
      assert.equal(await applyClock({ paths: state.paths, t3: t3.session, routines: t3.rows, serverZone: "UTC", nowMs: Date.parse("2026-10-16T09:00:00Z") }), 1);
      assert.deepEqual(t3.calls, [["setSchedule", "once-1", { type: "once", runAt: "2026-10-17T07:00:00.000Z" }]]);
      assert.equal((await readClock(state.paths)).routines["once-1"].wrote, null);
      // An earlier build's interval that already ran at its time is paused instead, so it never repeats.
      writeClock(state.paths, { version: 1, timeZone: "Europe/Berlin", routines: { "once-2": legacy } });
      const ran = daily({ id: "once-2", schedule: { type: "interval", everyMs: 82_800_000 }, runCount: 1, lastRunAt: "2026-10-17T07:00:00.000Z" });
      const later = fakeT3([ran]);
      assert.equal(await applyClock({ paths: state.paths, t3: later.session, routines: later.rows, serverZone: "UTC", nowMs: Date.parse("2026-10-17T07:00:40Z") }), 1);
      assert.deepEqual(later.calls, [["setEnabled", "once-2", false]]);
      assert.equal((await readClock(state.paths)).routines["once-2"].state, "done");
    } finally {
      state.cleanup();
    }
  });
});

function request(port, { method = "GET", url, token, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      { host: "127.0.0.1", port, method, path: url, headers: { Host: `127.0.0.1:${port}`, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}) } },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

describe("the routine clock's routes", () => {
  let state;
  let server;
  let token;
  before(async () => {
    state = tempState();
    token = ensureControlToken(state.paths.controlDir);
    const limits = createLimitsService({ paths: state.paths, timeZone: "UTC" });
    server = await startControlServer({ port: 0, paths: state.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, limits });
  });
  after(async () => {
    server?.close();
    state?.cleanup();
  });

  it("serves the server's zone, saves the install's and a routine's record, and refuses anything off", async () => {
    const port = server.address().port;
    assert.deepEqual((await request(port, { url: "/v1/routines/clock", token })).body, { version: 1, serverTimeZone: "UTC", timeZone: null, routines: {} });
    assert.equal((await request(port, { url: "/v1/routines/clock" })).status, 401);
    assert.equal((await request(port, { method: "PUT", url: "/v1/routines/clock", token, body: { timeZone: "Mars/Olympus" } })).status, 400);
    assert.equal((await request(port, { method: "PUT", url: "/v1/routines/clock", token, body: { timeZone: "UTC", extra: 1 } })).status, 400);
    assert.equal((await request(port, { method: "PUT", url: "/v1/routines/clock", token, body: { timeZone: "Europe/Berlin" } })).body.timeZone, "Europe/Berlin");
    const entry = { botId: "ada", timeZone: "Europe/Berlin", when: { kind: "once", at: "2026-10-17T09:00" }, source: "proposal:item-1:0", baseRunCount: 0, wrote: { everyMs: 82_800_000 } };
    // T3's ids are `scheduled-task:<uuid>`; a card's source carries T3's item id (with `:` and `%`).
    const id = "scheduled-task:6f1c2d4e-0b7a-4c1e-9d2f-3a5b6c7d8e9f";
    const withItem = { ...entry, source: "proposal:assistant_message:thread%3Aabc:run-1:0" };
    const saved = await request(port, { method: "PUT", url: `/v1/routines/clock/${encodeURIComponent(id)}`, token, body: withItem });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual({ ...saved.body.routines[id], savedAt: "x" }, { ...withItem, state: "pending", catchUp: false, savedAt: "x" });
    // "Catch up on start": kept for a daily routine, never for a once reminder; off unless sent.
    const daily = { ...entry, when: { kind: "daily", time: "07:30", weekdays: null }, source: null, wrote: { timeOfDay: "05:30", weekdays: null } };
    assert.equal((await request(port, { method: "PUT", url: "/v1/routines/clock/daily-1", token, body: { ...daily, catchUp: true } })).body.routines["daily-1"].catchUp, true);
    assert.equal((await request(port, { method: "PUT", url: "/v1/routines/clock/daily-1", token, body: daily })).body.routines["daily-1"].catchUp, false);
    assert.equal((await request(port, { method: "PUT", url: "/v1/routines/clock/once-3", token, body: { ...entry, catchUp: true } })).body.routines["once-3"].catchUp, false);
    for (const bad of [{ ...entry, botId: "../etc" }, { ...entry, when: { kind: "cron" } }, { ...entry, source: "javascript:x" }, { ...daily, catchUp: "yes" }, "nope"]) {
      assert.equal((await request(port, { method: "PUT", url: "/v1/routines/clock/once-2", token, body: bad })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await request(port, { method: "PUT", url: "/v1/routines/clock/..%2Fx", token, body: entry })).status, 400);
    await request(port, { method: "DELETE", url: "/v1/routines/clock/daily-1", token });
    await request(port, { method: "DELETE", url: "/v1/routines/clock/once-3", token });
    assert.deepEqual((await request(port, { method: "DELETE", url: `/v1/routines/clock/${encodeURIComponent(id)}`, token })).body.routines, {});
  });

  it("claims a proposal card for one tab at a time, and never once its routine exists", async () => {
    const port = server.address().port;
    const source = "proposal:assistant_message:thread%3Aabc:run-2:1";
    const claim = () => request(port, { method: "POST", url: "/v1/routines/clock/claims", token, body: { source } });
    assert.equal((await claim()).status, 200);
    const second = await claim();
    assert.equal(second.status, 409);
    assert.equal(second.body.code, "claimed");
    assert.equal((await request(port, { method: "POST", url: "/v1/routines/clock/claims/release", token, body: { source } })).status, 200);
    assert.equal((await claim()).status, 200);
    const id = "scheduled-task:aaaaaaaa-0b7a-4c1e-9d2f-3a5b6c7d8e9f";
    const entry = { botId: "ada", timeZone: "Europe/Berlin", when: { kind: "daily", time: "07:30", weekdays: null }, source, baseRunCount: 0, wrote: { timeOfDay: "05:30", weekdays: null } };
    assert.equal((await request(port, { method: "PUT", url: `/v1/routines/clock/${encodeURIComponent(id)}`, token, body: entry })).status, 200);
    const made = await claim();
    assert.equal(made.status, 409);
    assert.equal(made.body.code, "created");
    assert.equal(made.body.reason, id);
    for (const bad of [{}, { source: "nope" }, { source, extra: 1 }]) {
      assert.equal((await request(port, { method: "POST", url: "/v1/routines/clock/claims", token, body: bad })).status, 400, JSON.stringify(bad));
    }
  });
});
