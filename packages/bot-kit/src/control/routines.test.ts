import { describe, it } from "vite-plus/test";

import { checkDecodeCase, type DecodeCase, without } from "./decode.fixtures.ts";

const at = "2026-12-14T09:00:00.000Z";
const worker = { state: "running", lastCycleAt: at, error: null };
const pause = { at, day: "2026-12-14", metric: "runs", count: 5, cap: 5, routines: [{ id: "r1", title: "Brief", updatedAt: at }], enforcedAt: at, acknowledgedAt: null };
const bot = {
  botId: "scout",
  limits: { runsPerDay: 5, weightedTokensPerDay: null },
  override: { runsPerDay: 5 },
  today: { day: "2026-12-14", automaticRuns: 5, manualRuns: 1, weightedTokens: 1200.5, runsWithoutTokens: 0 },
  pause,
  resetsAt: at,
  events: [
    { key: "k1", type: "paused", at, metric: "runs", count: 5, cap: 5, routines: ["r1"] },
    { key: "k2", type: "resumed", at, reason: "raised", cap: 8, routines: ["r1"], kept: [] },
  ],
  armedSince: { r1: at, r2: null },
  caughtUp: {},
  routineCosts: { r1: { lastRunAt: at, last: 300, average: 250.5, runs: 4, measured: 4 } },
  week: { from: "2026-12-08", to: "2026-12-14", timeZone: "UTC", runs: 12, weightedTokens: 3000, runsWithoutTokens: 1 },
};
const overview = { version: 1, timeZone: "UTC", day: "2026-12-14", resetsAt: at, defaults: { runsPerDay: 10, weightedTokensPerDay: 50000, awayDeclineMinutes: 30 }, worker, problem: null, bots: [bot] };
const botLimits = { ...bot, timeZone: "UTC", worker, problem: null };
const summary = { id: "r1", enabled: true, cost: { last: 300, average: 250, runs: 4 } };
const proactive = {
  settings: { brief: true, checkIns: false, checkInHours: 2, updatedAt: null },
  window: { start: "08:00", end: "22:00", zone: "UTC", quietHoursOn: false },
  primary: { slug: "openbot" },
  routines: { brief: summary, checkIns: null },
  today: { date: "2026-12-14", phase: "day", brief: { outcome: "sent", at }, checkIns: 0, maxCheckIns: 4, nextBriefAt: at, runsAtMost: 5 },
  last: { at, wait: "too-soon", sent: null, error: null },
  worker: { state: "running", intervalMs: 60000, error: null },
};
const entry = { botId: "scout", timeZone: "UTC", when: { kind: "daily", time: "08:00", weekdays: [1, 2, 3] }, source: "proposal:1", baseRunCount: 0, wrote: { timeOfDay: "08:00", weekdays: null }, state: "pending", catchUp: false, savedAt: at };
const clock = { version: 1, serverTimeZone: "UTC", timeZone: "Europe/Paris", routines: { "scheduled-task:a1": entry, "scheduled-task:a2": { ...entry, when: { kind: "every", minutes: 30 }, wrote: { everyMs: 1800000 } } } };
const trigger = {
  routineId: "scheduled-task:a1",
  botId: "scout",
  filter: { app: "github", repo: "o/r", kind: "issue", label: null },
  appId: "app_1",
  appName: "GitHub",
  prompt: "P",
  line: "When an issue opens in o/r",
  primed: true,
  lastPollAt: null,
  lastError: null,
  posted: [{ event: "e1", title: "Bug", at, status: 202, deliveryId: null }],
  createdAt: at,
  updatedAt: at,
};
const delivery = { id: "d-1", receivedAt: at, method: "POST", contentType: "application/json", bodyBytes: 12, outcome: "accepted", signatureVerified: true, missingFields: [], error: null };
const input = { title: "T", prompt: "P", enabled: true, model: { instanceId: "fake", model: "default" }, appId: "app_1", filter: { app: "github", repo: "o/r", kind: "issue", label: null } } as const;

const cases: ReadonlyArray<DecodeCase> = [
  { route: "GET /v1/limits", run: (c) => c.limits(), good: overview, bad: [without(overview, "bots"), { ...overview, worker: { state: "busy" } }, { ...overview, bots: [{ ...bot, events: [{ key: "k", type: "skipped", at }] }] }, { ...overview, bots: [{ ...bot, today: without(bot.today, "manualRuns") }] }] },
  { route: "PUT /v1/limits", run: (c) => c.putLimits({ defaults: { runsPerDay: 10 } }), good: overview, bad: [{ ...overview, defaults: { runsPerDay: "10", weightedTokensPerDay: null } }] },
  { route: "GET /v1/proactive", run: (c) => c.proactive(), good: proactive, bad: [without(proactive, "today"), { ...proactive, settings: { ...proactive.settings, checkInHours: 3 } }, { ...proactive, last: { ...proactive.last, wait: "sleeping" } }] },
  { route: "PUT /v1/proactive", run: (c) => c.putProactive({ brief: true }), good: proactive, bad: [{ ...proactive, routines: { brief: { id: "r1" }, checkIns: null } }] },
  { route: "GET /v1/bots/:bot/limits", run: (c) => c.botLimits("scout"), good: botLimits, bad: [bot, { ...botLimits, pause: { ...pause, metric: "minutes" } }, { ...botLimits, armedSince: { r1: 1 } }] },
  { route: "PUT /v1/bots/:bot/limits", run: (c) => c.putBotLimits("scout", { resume: true }), good: botLimits, bad: [{ ...botLimits, week: { from: "x" } }] },
  { route: "GET /v1/routines/clock", run: (c) => c.routineClock(), good: clock, bad: [without(clock, "serverTimeZone"), { ...clock, routines: { a: { ...entry, when: { kind: "hourly" } } } }, { ...clock, routines: { a: without(entry, "savedAt") } }] },
  { route: "PUT /v1/routines/clock", run: (c) => c.setRoutineZone("Europe/Paris"), good: clock, bad: [{ ...clock, version: 2 }] },
  { route: "PUT /v1/routines/clock/:task", run: (c) => c.putRoutineClock("scheduled-task:a1", { botId: "scout", timeZone: "UTC", when: { kind: "daily", time: "08:00", weekdays: null }, source: null, baseRunCount: 0, wrote: null }), good: clock, bad: [{ ...clock, routines: { a: { ...entry, state: "late" } } }] },
  { route: "DELETE /v1/routines/clock/:task", run: (c) => c.deleteRoutineClock("scheduled-task:a1"), good: { ...clock, routines: {} }, bad: [{ ...clock, routines: [] }] },
  { route: "POST /v1/routines/clock/claims", run: (c) => c.claimProposal("proposal:1"), good: { claimed: true, expiresInMs: 60000 }, bad: [{ claimed: false, expiresInMs: 1 }, { claimed: true }] },
  { route: "POST /v1/routines/clock/claims/release", run: (c) => c.releaseProposal("proposal:1"), good: { released: true }, bad: [{}] },
  { route: "DELETE /v1/bots/:bot/limits", run: (c) => c.removeBotLimits("scout"), good: { removed: { config: true, ledger: false } }, bad: [{ removed: true }, { removed: { config: true } }] },
  { route: "GET /v1/events/sources", run: (c) => c.events.sources(), good: { configured: true, sources: [{ app: "github", appId: "app_1", name: "GitHub" }] }, bad: [{ configured: true }, { configured: true, sources: [{ app: "jira", appId: "a", name: "Jira" }] }] },
  { route: "GET /v1/bots/:bot/events", run: (c) => c.events.list("scout"), good: { triggers: [trigger], worker: { state: "running", intervalMs: 60000, lastCycleAt: null, error: null } }, bad: [{ triggers: [trigger] }, { triggers: [{ ...trigger, filter: { app: "github", repo: "o/r" } }], worker: { state: "off", intervalMs: 1, lastCycleAt: null, error: null } }] },
  { route: "PUT /v1/bots/:bot/events", run: (c) => c.events.save("scout", input), good: { routineId: trigger.routineId, trigger }, bad: [{ routineId: trigger.routineId }, { routineId: 1, trigger }] },
  { route: "DELETE /v1/bots/:bot/events/:routine", run: (c) => c.events.remove("scout", "scheduled-task:a1"), good: { removed: "scheduled-task:a1" }, bad: [{ removed: true }] },
  { route: "GET …/events/:routine/deliveries", run: (c) => c.events.deliveries("scout", "scheduled-task:a1"), good: { deliveries: [delivery] }, bad: [{}, { deliveries: [without(delivery, "signatureVerified")] }] },
  { route: "GET …/deliveries/:delivery", run: (c) => c.events.delivery("scout", "scheduled-task:a1", "d-1"), good: { delivery: { ...delivery, query: "", headers: { "content-type": "application/json" }, body: "{}", bodyTruncated: false, renderedPrompt: null } }, bad: [{ delivery }, { delivery: { ...delivery, query: "", headers: { n: 1 }, body: "", bodyTruncated: false, renderedPrompt: null } }] },
];

describe("automatic work (limits, proactive, routine clocks, event routines): every answer decoded", () => {
  for (const c of cases) it(c.route, () => checkDecodeCase(c));
});
