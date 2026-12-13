// The morning brief and check-ins (src/proactive/): the worker's routines on the primary Bot, one
// brief a day across a restart, a quiet day that sends nothing, a waiting card's one check-in, the
// owner's pause, delete and switches, and a phone that may only turn them off.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { PROACTIVE_ROUTE_SCOPES, proactiveRoutes } from "../src/proactive/api.mjs";
import { createProactiveService, devProactiveIntervalMs, primaryOf } from "../src/proactive/service.mjs";
import { readProactive } from "../src/proactive/store.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const NY = "America/New_York";
// Friday Dec 11 2026: 7:00 AM in New York is 12:00 UTC.
const SEVEN = Date.parse("2026-12-11T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;

describe("the proactive worker", () => {
  let paths;
  let nowMs;
  let routines;
  let posts;
  let calls;
  let cards;
  let working;
  let primary;
  let watching;
  let limitsStatus;
  let models = [];

  const botState = (botId, isPrimary) => ({ botId, state: { slug: botId, projectId: `project-${botId}`, homeThreadId: `home-${botId}`, primary: isPrimary, providerInstanceId: "fake", model: "default", updatedAt: "2026-12-01T00:00:00.000Z" } });
  const session = () => ({
    listRoutineWebhooks: async () => routines.map((row) => ({ id: row.id, projectId: row.projectId, enabled: row.enabled, path: `/api/hooks/${row.id}/tok`, hasSecret: true })),
    threadChat: async (threadId) => ({ threadId, model: { instanceId: "fake", model: "default", options: [{ id: "thought_level", value: "medium" }] } }),
    upsertWebhookRoutine: async (input) => {
      calls.push(["upsert", input.title, input.enabled, input.threadId]);
      models.push(input.model);
      const row = { id: `task-${routines.length + 1}`, projectId: input.projectId, enabled: input.enabled, title: input.title };
      routines = [...routines, row];
      return { routine: row, webhook: { id: row.id, path: `/api/hooks/${row.id}/tok` } };
    },
    setEnabled: async (id, enabled) => {
      calls.push(["enabled", id, enabled]);
      routines = routines.map((row) => (row.id === id ? { ...row, enabled } : row));
    },
    deleteRoutine: async (id) => {
      calls.push(["delete", id]);
      routines = routines.filter((row) => row.id !== id);
    },
  });
  const digest = () => ({
    bots: [
      {
        slug: "chief",
        name: "Chief of Staff",
        // What the digest puts first can hide a run at work (an answer waiting for you): `working` says it.
        health: working ? "waiting" : "ok",
        working,
        lastRun: null,
        waiting: { cards: cards.map((card) => ({ chat: "Home", chatId: card.chatId ?? "home-scout", requestId: card.id, kind: "approval", label: card.label, since: new Date(card.since).toISOString(), target: null })), handoffs: 0, heldMessages: 0 },
        routines: routines.map((row) => ({ id: row.id, title: row.title, enabled: row.enabled, nextRunAt: null, lastRunStatus: "never", lastRunAt: null })),
        runsToday: null,
      },
    ],
  });
  const make = () =>
    createProactiveService({
      paths,
      connect: async (fn) => fn(session()),
      t3Url: "http://127.0.0.1:1",
      post: async (url, body) => {
        posts.push({ url, body: JSON.parse(body) });
        return { status: 202, deliveryId: `d${posts.length}` };
      },
      now: () => nowMs,
      limits: { botStatus: async () => limitsStatus },
      collect: async () => digest(),
      listBots: () => ({ bots: primary === null ? [botState("chief", false)] : [botState(primary, true), ...(primary === "chief" ? [] : [botState("chief", false)])] }),
      quietHours: () => ({ enabled: true, start: "22:00", end: "07:00", timeZone: NY }),
      ownerZone: async () => NY,
    });

  beforeEach(() => {
    const root = scratchDir("openbots-proactive-");
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
    fs.mkdirSync(layout.root, { recursive: true });
    paths = controlPaths(layout, { home: root });
    nowMs = SEVEN - HOUR;
    routines = [];
    posts = [];
    calls = [];
    cards = [];
    working = false;
    primary = "chief";
    watching = [];
    limitsStatus = { pause: null, today: { automaticRuns: 0 }, limits: { runsPerDay: 48 }, routineCosts: {} };
  });

  it("is off until the owner turns it on, and needs a primary Bot", async () => {
    const service = make();
    assert.deepEqual(await service.cycle(), { wait: "off", sent: null });
    assert.equal(calls.length, 0);
    primary = null;
    await assert.rejects(service.setSwitches({ brief: true }), (error) => error.code === "no_primary");
  });

  it("turning it on makes the two routines on the primary Bot's home chat, written paused then turned on", async () => {
    const view = await make().setSwitches({ brief: true, checkIns: true });
    assert.deepEqual(calls.slice(0, 2), [["upsert", "Morning brief", false, "home-chief"], ["upsert", "Check-ins", false, "home-chief"]]);
    // On the Bot's model with the effort its home chat keeps (BotState names only the model).
    assert.deepEqual(models.slice(-2), [0, 1].map(() => ({ instanceId: "fake", model: "default", options: [{ id: "thought_level", value: "medium" }] })));
    assert.deepEqual(routines.map((row) => row.enabled), [true, true]);
    assert.equal(view.settings.brief, true);
    assert.deepEqual(view.primary, { slug: "chief" });
    assert.equal(view.routines.brief.enabled, true);
    assert.equal(view.today.phase, "quiet");
  });

  it("sends the brief once when quiet hours end, never again that day, across a restart", async () => {
    await make().setSwitches({ brief: true, checkIns: true });
    cards = [{ id: "r1", label: "run npm publish", since: SEVEN - 10 * MIN }];
    assert.equal((await make().cycle()).wait, "quiet-hours");
    assert.equal(posts.length, 0);
    nowMs = SEVEN + MIN;
    assert.equal((await make().cycle()).sent, "brief");
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, "http://127.0.0.1:1/api/hooks/task-1/tok");
    assert.equal(posts[0].body.kind, "brief");
    assert.match(posts[0].body.facts, /Chief of Staff: approval "run npm publish" in Home/);
    assert.match(posts[0].body.facts, /This is the first brief\./);
    // A new process (a restart) reads the day back.
    nowMs = SEVEN + 30 * MIN;
    assert.equal((await make().cycle()).sent, null);
    assert.equal(posts.length, 1);
    const stored = await readProactive(paths);
    assert.equal(stored.everBriefed, true);
    assert.equal(stored.days.at(-1).brief.outcome, "sent");
  });

  it("a quiet day sends nothing; a card waiting over an hour makes one check-in", async () => {
    await make().setSwitches({ brief: true, checkIns: true });
    nowMs = SEVEN + MIN;
    await make().cycle();
    posts = [];
    nowMs = SEVEN + 3 * HOUR;
    assert.equal((await make().cycle()).wait, "nothing-meets-the-bar");
    cards = [{ id: "r2", label: "send the invoice", since: nowMs - 30 * MIN }];
    assert.equal((await make().cycle()).wait, "nothing-meets-the-bar");
    nowMs += 31 * MIN;
    assert.equal((await make().cycle()).sent, "check-in");
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, "http://127.0.0.1:1/api/hooks/task-2/tok");
    assert.match(posts[0].body.facts, /Chief of Staff waits on your approval "send the invoice"/);
    nowMs += 2 * HOUR;
    assert.equal((await make().cycle()).wait, "nothing-meets-the-bar");
    assert.equal(posts.length, 1);
  });

  it("waits for a pause while the owner types in the Bot's chat, and for the cap", async () => {
    await make().setSwitches({ brief: true });
    cards = [{ id: "r1", label: "x", since: SEVEN }];
    nowMs = SEVEN + MIN;
    const service = make();
    service.presence([{ slug: "chief", threadId: "home-chief", until: nowMs + 30_000, attentionAt: nowMs - 10_000 }]);
    assert.equal((await service.cycle()).wait, "busy");
    limitsStatus = { ...limitsStatus, pause: { cap: 48 } };
    service.presence([]);
    assert.equal((await service.cycle()).wait, "cap");
    limitsStatus = { ...limitsStatus, pause: null };
    // A card waiting in the primary Bot's own home chat: T3 would queue the run behind it, unseen.
    cards = [{ id: "r1", label: "x", since: SEVEN, chatId: "home-chief" }];
    assert.equal((await service.cycle()).wait, "busy");
    cards = [{ id: "r1", label: "x", since: SEVEN }];
    // A run at work in one of its chats holds it too, though its health word says "waiting" (qa-fresh Q-04's rule).
    working = true;
    assert.equal((await service.cycle()).wait, "busy");
    working = false;
    assert.equal((await service.cycle()).sent, "brief");
  });

  it("respects the owner: a paused routine isn't turned back on, a deleted one turns its switch off, off pauses both", async () => {
    const service = make();
    await service.setSwitches({ brief: true, checkIns: true });
    routines = routines.map((row) => (row.title === "Morning brief" ? { ...row, enabled: false } : row));
    cards = [{ id: "r1", label: "x", since: SEVEN }];
    nowMs = SEVEN + MIN;
    assert.notEqual((await service.cycle()).sent, "brief");
    assert.equal(routines.find((row) => row.title === "Morning brief").enabled, false);
    routines = routines.filter((row) => row.title !== "Check-ins");
    await service.cycle();
    assert.equal((await service.view()).settings.checkIns, false);
    await service.setSwitches({ brief: false });
    assert.ok(routines.every((row) => !row.enabled));
    nowMs = SEVEN + 26 * HOUR;
    assert.equal((await service.cycle()).wait, "off");
  });

  it("moves with the star", async () => {
    const service = make();
    await service.setSwitches({ brief: true });
    primary = "scout";
    nowMs = SEVEN + MIN;
    await service.cycle();
    assert.ok(calls.some(([kind, id]) => kind === "delete" && id === "task-1"));
    assert.deepEqual(calls.filter(([kind]) => kind === "upsert").at(-1), ["upsert", "Morning brief", false, "home-scout"]);
  });

  it("a phone may turn it off but not on; a look at another time is a dev launcher's", async () => {
    const service = make();
    const routes = proactiveRoutes({ service, readJson: async (request) => request.body, dev: false });
    const put = routes.find(([method, segments]) => method === "PUT" && segments.join("/") === "v1/proactive")[2];
    const look = routes.find(([method]) => method === "POST")[2];
    const phone = { can: (scope) => scope !== "admin" };
    await assert.rejects(put({ body: { brief: true } }, {}, phone), (error) => error.code === "local_only");
    await put({ body: { brief: true } }, {}, { can: () => true });
    assert.equal((await put({ body: { brief: false } }, {}, phone)).settings.brief, false);
    await assert.rejects(look({ body: { at: new Date(SEVEN).toISOString() } }), (error) => error.code === "dev_only");
    for (const [route, scope] of Object.entries(PROACTIVE_ROUTE_SCOPES)) assert.equal(ROUTE_SCOPES[route], scope, route);
  });

  it("finds the one primary Bot the way bot-kit does, and reads the dev interval only on a dev launcher", () => {
    const at = (botId, updatedAt) => ({ botId, state: { primary: true, projectId: "p", updatedAt } });
    assert.equal(primaryOf({ bots: [at("b", "2026-01-01T00:00:00Z"), at("a", "2026-01-02T00:00:00Z")] }).botId, "a");
    assert.equal(primaryOf({ bots: [at("b", "2026-01-01T00:00:00Z"), at("a", "2026-01-01T00:00:00Z")] }).botId, "a");
    assert.equal(primaryOf({ bots: [] }), null);
    assert.equal(devProactiveIntervalMs({ dev: true, env: { OPEN_BOTS_DEV_PROACTIVE_INTERVAL_MS: "5000" } }), 5000);
    assert.equal(devProactiveIntervalMs({ dev: false, env: { OPEN_BOTS_DEV_PROACTIVE_INTERVAL_MS: "5000" } }), null);
    assert.equal(devProactiveIntervalMs({ dev: true, env: { OPEN_BOTS_DEV_PROACTIVE_INTERVAL_MS: "100" } }), null);
  });
});
