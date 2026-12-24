#!/usr/bin/env node
// The routine calendar and "Catch up on start" (v0.5 I3), end to end on a PRIVATE throwaway stack
// (this checkout's launcher, a scratch state dir, its own ports; the shared :4773 is never touched),
// the fake agent (no model call), and the production web app the launcher serves from this
// checkout's build (`node scripts/ws.mjs build @open-bots/bot-web` first) on --web-port:
//
//   1. a Bot with 20 routines (daily at various times and days, repeating ones, a paused one), two of
//      them daily at the next minutes + 4: "Morning brief" with Catch up on start ON and "Evening
//      wrap" with it OFF;
//   2. the stack stops before that slot and starts again 10.5 minutes after it (T3 skips both);
//   3. the launcher's worker runs Morning brief ONCE at its start (counted as automatic work, a
//      catch-up), never Evening wrap, and not again at its next look;
//   4. in headless Chrome, in the Bot panel's Routines sub-page (/bots/<slug>/edit?section=routines, or
//      Details › Routines › This week and costs; the Details rows stay compact, checked too): Evening wrap's quiet "missed … while off" chip, none
//      for Morning brief; the week (from the Routines heading) at 1440 and 390 in both themes: seven columns on the wide
//      screen and one on the phone, every block inside its column, every routine's first block at
//      T3's next run, and a tapped block opens its routine, whose next three runs are T3's (its next
//      run, then its rule); Evening wrap's dialog shows the switch off, turning it on saves it;
//   5. cost per routine (wave 3 C): runs kept in the launcher's ledger (the fake agent reports no
//      tokens, so a routine's earlier runs are written into it; one past its eight days is dropped)
//      show on the routine's row ("12.4k tokens · avg 10.5k"), its calendar blocks and dialog, and
//      "This week" sums them; a message sent from the Bot's chat carries the budget line to the agent
//      (its echo has it) while the bubble shows the owner's words only.
// "More than 12 hours behind" is shortened to a minute for these fresh routines (the dev-only
// OPEN_BOTS_DEV_CATCH_UP_AFTER_MS). About 16 minutes, mostly waiting for T3's grace to pass.
//
//   node scripts/qa/routine-calendar-e2e.ts [--t3-port 4921 --control-port 4922 --web-port 5321] --out /tmp/v05-calendar-shots
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { costLine, costShort, weekLine } from "../../packages/bot-kit/src/limits/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { serverScheduleFor, t3NextRun } from "../../packages/bot-kit/src/routines/clock.ts";
import { sinceAt } from "../../packages/bot-kit/src/routines/markers.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5321" },
    "t3-port": { type: "string", default: "4921" },
    "control-port": { type: "string", default: "4922" },
    out: { type: "string", default: "/tmp/v05-calendar-shots" },
    // Where the cost shots go (c-routine-cost-*): wave 3's folder unless told.
    shots: { type: "string", default: "/tmp/wave3-shots" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "calendar-e2e-state-"));
const env = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_DEV_CATCH_UP_AFTER_MS: "60000",
};
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const QUIET = `/script ${JSON.stringify({ steps: [{ say: "NO_REPLY" }] })}`;
const BUDGET_ASK = "How much have you used today?";
const startArgs = ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!];
const pad = (value: number) => String(value).padStart(2, "0");
const wall = (ms: number) => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms);
  return `${parts.find((part) => part.type === "hour")!.value}:${parts.find((part) => part.type === "minute")!.value}`;
};
const iso = (ms: number) => new Date(ms).toISOString();

let exitCode = 0;
try {
  say(`private stack on :${values["t3-port"]} (state ${scratch})`);
  openbots("start", ...startArgs);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = (...scopes: Array<string>) => {
    if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const forget = () => (cached = null);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  // This checkout's fake agent (the shared instance would run the main checkout's).
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const zoneSet = await control.setRoutineZone(ZONE);
  if (!zoneSet.ok) throw new Error(`routine clock: ${zoneSet.error}`);
  const serverZone = zoneSet.value.serverTimeZone;

  // ---- 1. a Bot and twenty routines ----------------------------------------------------------
  const slug = "planner";
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Planner", description: "Keeps the week's routines.", avatar: { shape: "circle", color: "#3fa98b" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa calendar" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: iso(Date.now()) })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, state as never, { create: true });
  check("BotState saved", saved.ok, saved.ok ? undefined : saved.error);

  const slotMs = (Math.floor(Date.now() / 60_000) + 4) * 60_000;
  const slot = wall(slotMs);
  // Daily times at least two hours from now (none falls inside the run), on various days.
  const hourFromNow = (hours: number, minute: number) => {
    const at = wall(Date.now() + hours * 3_600_000);
    return `${at.slice(0, 2)}:${pad(minute)}`;
  };
  type Planned = { readonly title: string; readonly when: { readonly kind: "daily"; readonly time: string; readonly weekdays: ReadonlyArray<number> | null } | { readonly kind: "every"; readonly minutes: number }; readonly catchUp?: boolean; readonly paused?: boolean };
  const planned: Array<Planned> = [
    { title: "Morning brief", when: { kind: "daily", time: slot, weekdays: null }, catchUp: true },
    { title: "Evening wrap", when: { kind: "daily", time: slot, weekdays: null }, catchUp: false },
    { title: "Inbox sweep", when: { kind: "every", minutes: 60 } },
    { title: "Price watch", when: { kind: "every", minutes: 180 } },
    { title: "Backup check", when: { kind: "every", minutes: 480 } },
    { title: "News digest", when: { kind: "every", minutes: 720 } },
    { title: "Standup notes", when: { kind: "daily", time: hourFromNow(2, 0), weekdays: [1, 2, 3, 4, 5] } },
    { title: "Lunch reminder", when: { kind: "daily", time: hourFromNow(3, 30), weekdays: null } },
    { title: "Team update draft", when: { kind: "daily", time: hourFromNow(4, 0), weekdays: [5] } },
    { title: "Expense roundup", when: { kind: "daily", time: hourFromNow(5, 15), weekdays: [1] } },
    { title: "Reading list", when: { kind: "daily", time: hourFromNow(6, 0), weekdays: [0, 6] } },
    { title: "Calendar prep", when: { kind: "daily", time: hourFromNow(7, 45), weekdays: [1, 2, 3, 4, 5] } },
    { title: "Plant watering", when: { kind: "daily", time: hourFromNow(8, 0), weekdays: [2, 4, 6] } },
    { title: "Weekly review", when: { kind: "daily", time: hourFromNow(9, 0), weekdays: [0] } },
    { title: "Bill reminders", when: { kind: "daily", time: hourFromNow(10, 30), weekdays: [1, 4] } },
    { title: "Follow-ups", when: { kind: "daily", time: hourFromNow(12, 0), weekdays: null } },
    { title: "Travel watch", when: { kind: "daily", time: hourFromNow(14, 0), weekdays: [3, 6] } },
    { title: "Gym nudge", when: { kind: "daily", time: hourFromNow(16, 30), weekdays: [1, 3, 5] } },
    { title: "Journal prompt", when: { kind: "daily", time: hourFromNow(20, 0), weekdays: null } },
    { title: "Old project check", when: { kind: "daily", time: hourFromNow(18, 0), weekdays: null }, paused: true },
  ];
  const ids = new Map<string, string>();
  for (const item of planned) {
    const nowMs = Date.now();
    const schedule = item.when.kind === "every" ? { type: "interval" as const, everyMs: item.when.minutes * 60_000 } : serverScheduleFor(item.when, ZONE, serverZone, nowMs)!;
    const row = await withT3Script(t3(), (client) => client.upsertRoutine({ title: item.title, prompt: QUIET, enabled: false, schedule, projectId: projectId as never, threadId: threadId as never, model: FAKE }));
    const wrote = schedule.type === "daily" ? { timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null } : { everyMs: schedule.everyMs };
    const record = await control.putRoutineClock(row.id, { botId: slug, timeZone: ZONE, when: item.when, source: null, baseRunCount: 0, wrote, catchUp: item.catchUp === true });
    if (!record.ok) throw new Error(`routine clock for ${item.title}: ${record.error}`);
    if (!item.paused) await withT3Script(t3(), (client) => client.setScheduledTaskEnabled(row.id, true));
    ids.set(item.title, row.id);
  }
  const briefId = ids.get("Morning brief")!;
  const wrapId = ids.get("Evening wrap")!;
  const rowsBefore = await withT3Script(t3(), (client) => client.listScheduledTasks);
  check("twenty routines, nineteen on", rowsBefore.length === 20 && rowsBefore.filter((row) => row.enabled).length === 19, rowsBefore.length);
  const clockBefore = await control.routineClock();
  check("the launcher keeps Catch up on start: on for Morning brief, off for Evening wrap", clockBefore.ok && clockBefore.value.routines[briefId]?.catchUp === true && clockBefore.value.routines[wrapId]?.catchUp === false);
  check("both run at the slot", rowsBefore.filter((row) => row.id === briefId || row.id === wrapId).every((row) => Date.parse(row.nextRunAt ?? "") === slotMs), { slot: iso(slotMs) });

  // The worker sees them armed before the computer goes off (its look every 30 s).
  for (let tries = 0; tries < 30; tries += 1) {
    const limits = await control.botLimits(slug);
    if (limits.ok && typeof limits.value.armedSince[briefId] === "string" && typeof limits.value.armedSince[wrapId] === "string") break;
    await sleep(3_000);
  }
  const armed = await control.botLimits(slug);
  check("the launcher saw both armed before the slot", armed.ok && typeof armed.value.armedSince[briefId] === "string" && Date.parse(armed.value.armedSince[briefId]!) < slotMs);

  // ---- 2. the computer is off at the slot ----------------------------------------------------
  await sleep(Math.max(0, slotMs - Date.now() - 45_000));
  openbots("stop");
  say(`stopped before the ${slot} slot; starting again 10.5 minutes after it`);
  await sleep(Math.max(0, slotMs + 10.5 * 60_000 - Date.now()));
  // Before the call: the worker's first look (5 s in) can catch up before `start` returns.
  const startedMs = Date.now();
  openbots("start", ...startArgs);
  forget();

  // ---- 3. the catch-up -----------------------------------------------------------------------
  const deadline = Date.now() + 150_000;
  let brief = rowsBefore.find((row) => row.id === briefId)!;
  let wrap = rowsBefore.find((row) => row.id === wrapId)!;
  while (Date.now() < deadline) {
    const rows = await withT3Script(t3(), (client) => client.listScheduledTasks);
    brief = rows.find((row) => row.id === briefId) ?? brief;
    wrap = rows.find((row) => row.id === wrapId) ?? wrap;
    if (brief.runCount > 0 && Date.parse(wrap.nextRunAt ?? "") > slotMs) break;
    await sleep(3_000);
  }
  check("T3 skipped Evening wrap's slot (catch-up off): its next run is tomorrow's, it never ran", Date.parse(wrap.nextRunAt ?? "") === slotMs + 86_400_000 && wrap.runCount === 0 && wrap.lastRunAt === null, { nextRunAt: wrap.nextRunAt, runCount: wrap.runCount });
  check("the launcher ran Morning brief once at its start (catch-up on)", brief.runCount === 1 && Date.parse(brief.lastRunAt ?? "") >= startedMs, { runCount: brief.runCount, lastRunAt: brief.lastRunAt, started: iso(startedMs) });
  check("…and T3 keeps its schedule (its next run is tomorrow's slot)", Date.parse(brief.nextRunAt ?? "") === slotMs + 86_400_000, brief.nextRunAt);
  const log = fs.readFileSync(path.join(scratch, "logs", "supervisor.log"), "utf8");
  check('the launcher logged "caught up"', log.includes(`caught up ${briefId}`));
  let limits = await control.botLimits(slug);
  // The run's look may still be settling: read until the worker has seen it.
  for (let tries = 0; tries < 20 && !(limits.ok && limits.value.caughtUp?.[briefId]); tries += 1) {
    await sleep(2_000);
    limits = await control.botLimits(slug);
  }
  check("counted against the daily cap as automatic work (1 automatic, 0 by hand)", limits.ok && limits.value.today.automaticRuns === 1 && limits.value.today.manualRuns === 0, limits.ok ? limits.value.today : limits.error);
  check("the Bot's limits name the catch-up", limits.ok && typeof limits.value.caughtUp?.[briefId] === "string" && !(wrapId in (limits.value.caughtUp ?? {})), limits.ok ? limits.value.caughtUp : null);
  await sleep(40_000);
  const again = (await withT3Script(t3(), (client) => client.listScheduledTasks)).find((row) => row.id === briefId);
  check("at most once per start: the next look doesn't run it again", again?.runCount === 1, again?.runCount);
  const view = await withT3Script(t3(), (client) => client.thread(threadId));
  check("its prompt reached the chat once", view.messages.filter((message) => message.role === "user" && message.text === QUIET).length === 1);

  // ---- 3b. cost per routine -------------------------------------------------------------------
  // The fake agent reports no tokens: Lunch reminder's earlier runs go into the launcher's ledger as
  // a real Claude Bot's would be kept (one 9 days back, past the eight days the ledger keeps).
  const lunchId = ids.get("Lunch reminder")!;
  const ledgerFile = path.join(scratch, "control", "limits", "ledger.json");
  const seededAt = Math.floor(Date.now() / 1000) * 1000;
  const seeds = [
    { back: 9, weighted: 50_000 },
    { back: 5, weighted: 8_000 },
    { back: 2, weighted: 11_000 },
    { back: 1, weighted: 12_400 },
  ].map(({ back, weighted }) => {
    const at = iso(seededAt - back * 86_400_000);
    return { key: `${lunchId}:${Date.parse(at)}`, routineId: lunchId, runId: `seed-${back}`, at, trigger: "scheduled", weighted, settled: true };
  });
  const seed = () => {
    const ledger = JSON.parse(fs.readFileSync(ledgerFile, "utf8")) as { bots: Record<string, { runs: Array<{ routineId: string }> }> };
    const bot = ledger.bots[slug]!;
    bot.runs = [...bot.runs.filter((run) => run.routineId !== lunchId), ...seeds];
    const temp = `${ledgerFile}.seed`;
    fs.writeFileSync(temp, `${JSON.stringify(ledger)}\n`, { mode: 0o600 });
    fs.renameSync(temp, ledgerFile);
  };
  const keptRuns = () => (JSON.parse(fs.readFileSync(ledgerFile, "utf8")) as { bots: Record<string, { runs: Array<{ runId: string | null }> }> }).bots[slug]!.runs.map((run) => run.runId);
  let costRead = await control.botLimits(slug);
  // The worker writes the ledger every look: seed again if a look in flight wrote over it, until a look kept it.
  for (let round = 0; round < 4; round += 1) {
    seed();
    const until = Date.now() + 75_000;
    while (Date.now() < until) {
      await sleep(5_000);
      costRead = await control.botLimits(slug);
      const kept = keptRuns();
      if (!kept.includes("seed-1")) break;
      if (!kept.includes("seed-9") && costRead.ok && costRead.value.routineCosts?.[lunchId]?.last === 12_400) break;
    }
    if (keptRuns().includes("seed-1") && !keptRuns().includes("seed-9")) break;
  }
  const lunchCost = costRead.ok ? costRead.value.routineCosts?.[lunchId] : undefined;
  check("the ledger keeps eight days of runs: the 9-day-old one dropped, the 5-day-old kept", !keptRuns().includes("seed-9") && keptRuns().includes("seed-5"), keptRuns());
  check("GET /v1/bots/:botId/limits: Lunch reminder's last run 12,400, its 7-day average 10,467 over 3 runs", lunchCost?.last === 12_400 && lunchCost.average === 10_467 && lunchCost.measured === 3, lunchCost);
  const weekRead0 = costRead.ok ? costRead.value.week : undefined;
  check("…and the week: every routine run of the last 7 days (the catch-up too), 31,400 tokens, on the owner's clock", weekRead0?.weightedTokens === 31_400 && weekRead0.runs >= 4 && weekRead0.timeZone === ZONE, weekRead0);
  const costText = costLine(lunchCost);
  const weekText = weekLine(weekRead0);

  // ---- 4. the browser ------------------------------------------------------------------------
  const browserAt = Date.now();
  const rows = await withT3Script(t3(), (client) => client.listScheduledTasks);
  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const json = (label: string, body: string) => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  const shots = (name: string) => [...theme(false), { sleep: 400 }, { screenshot: path.join(out, `${name}-light.png`) }, ...theme(true), { sleep: 400 }, { screenshot: path.join(out, `${name}-dark.png`) }];
  const waitFor = (expression: string, ms = 20_000) => ({
    eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { if (${expression}) resolve('noop'); else if (Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 200); }; tick(); })`,
  });
  // The old Bot settings › Routines link opens the panel's Routines sub-page (shell design §4): the full
  // section (week, zones, costs), so every read is scoped to it.
  const S = "[data-testid=details-pane] [data-testid=bot-panel-subpage][data-page=routines]";
  const settingsRoutines = `${web}/bots/${slug}/edit?section=routines`;
  const chips = (label: string) => json(label, "return [...document.querySelectorAll('" + S + " [data-testid=routine-missed]')].map((el) => ({ id: el.dataset.routineId, quiet: el.hasAttribute('data-quiet'), text: el.textContent.replace(/\\s+/g, ' ').trim(), inside: (() => { const pane = el.closest('[data-testid=details-routines]').getBoundingClientRect(); const button = el.querySelector('[data-testid=routine-run-now]').getBoundingClientRect(); return button.right <= pane.right + 1 && button.left >= pane.left - 1; })(), fits: [...el.querySelectorAll('span.shrink-0')].every((span) => span.scrollWidth <= span.clientWidth + 1), nameCut: (() => { const name = el.querySelector('span.truncate'); return name === null || name.scrollWidth > name.clientWidth + 1; })() }));");
  const markers = (label: string) => json(label, "return [...document.querySelectorAll('" + S + " [data-testid=routine-row]')].map((row) => { const marker = row.querySelector('[data-testid=routine-marker]'); return { id: row.dataset.routineId, label: marker?.textContent ?? null, dot: Boolean(marker?.querySelector('.bg-warning')), warn: marker?.classList.contains('text-warning-foreground') ?? null }; });");
  const weekRead = (label: string) =>
    json(
      label,
      `const week = document.querySelector('[data-testid=routine-week]');
       const list = week?.querySelector('ol');
       const blocks = [...week.querySelectorAll('[data-testid=week-run], [data-testid=week-repeat]')];
       const days = [...week.querySelectorAll('[data-testid=week-day]')];
       const sizes = blocks.flatMap((block) => [...block.querySelectorAll('span')].map((span) => parseFloat(getComputedStyle(span).fontSize)));
       return {
         total: Number(week?.dataset.total ?? -1),
         columns: list ? getComputedStyle(list).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
         days: days.map((day) => day.dataset.day),
         runs: [...week.querySelectorAll('[data-testid=week-run]')].map((el) => ({ id: el.dataset.routineId, at: el.dataset.at })),
         repeats: [...week.querySelectorAll('[data-testid=week-repeat]')].map((el) => el.dataset.routineId),
         // Every block inside its day's column, and no column wider than the screen.
         outside: blocks.filter((block) => { const day = block.closest('[data-testid=week-day]').getBoundingClientRect(); const box = block.getBoundingClientRect(); return box.left < day.left - 1 || box.right > day.right + 1; }).length,
         overflowX: days.filter((day) => day.getBoundingClientRect().right > innerWidth + 1).length,
         minFont: Math.min(...sizes),
         // A repeating line's period reads in full (titles may truncate; the period must not).
         cutPeriods: [...week.querySelectorAll('[data-testid=week-repeat] > span:first-child')].filter((span) => span.offsetParent !== null && span.scrollWidth > span.clientWidth + 1).length,
         minHeight: Math.min(...blocks.map((block) => block.getBoundingClientRect().height)),
         off: week.querySelector('[data-testid=week-off]')?.textContent ?? null,
       };`,
    );
  const nextRuns = (label: string) => json(label, "const el = document.querySelector('[data-testid=routine-next-runs]'); return { title: document.querySelector('[data-testid=routine-dialog] h2')?.textContent ?? null, runs: el?.dataset.runs?.split(' ') ?? [], text: el?.textContent ?? null, status: document.querySelector('[data-testid=routine-status]')?.textContent ?? null };");
  const switchRead = (label: string) => json(label, "const el = document.querySelector('[data-testid=routine-catch-up]'); return { checked: el?.getAttribute('aria-checked') ?? el?.dataset.checked ?? null, hint: document.querySelector('[data-testid=routine-catch-up-hint]')?.textContent ?? null };");
  const costsRead = (label: string) =>
    json(label, `return { rows: [...document.querySelectorAll('${S} [data-testid=routine-row]')].map((row) => ({ id: row.dataset.routineId, cost: row.querySelector('[data-testid=routine-cost]')?.textContent ?? null, title: row.getAttribute('title') })), week: document.querySelector('${S} [data-testid=routines-week-total]')?.textContent ?? null };`);
  // The panel's Routines (G2): compact rows (the name, the when or today's marker), no week button,
  // zone, week total, limits line or cost line (the full section with them was Bot settings › Routines, gone: see the checks below).
  const panelRead = (label: string, scope: string) =>
    json(label, `const section = document.querySelector('${scope} [data-testid=details-routines]'); return section ? { rows: section.querySelectorAll('[data-testid=routine-row]').length, ends: [...section.querySelectorAll('[data-testid=routine-row]')].filter((row) => row.querySelector('[data-testid=routine-when], [data-testid=routine-marker], [data-testid=routine-model-unavailable]')).length, extras: ['routines-week-open', 'routines-week-total', 'limits-usage', 'routines-zone', 'routine-cost'].filter((id) => section.querySelector('[data-testid=' + id + ']')), wrapMarker: section.querySelector('[data-testid=routine-row][data-routine-id="${wrapId}"] [data-testid=routine-marker]')?.textContent ?? null } : null;`);
  const weekCostRead = (label: string) =>
    json(label, `return [...document.querySelectorAll('[data-testid=week-run][data-routine-id="${lunchId}"]')].map((el) => ({ cost: el.dataset.cost ?? null, title: el.title, inline: el.querySelector('[data-testid=week-run-cost]')?.textContent ?? null, shown: (() => { const span = el.querySelector('[data-testid=week-run-cost]'); return span !== null && span.offsetParent !== null; })(), fits: (() => { const span = el.querySelector('[data-testid=week-run-cost]'); if (span === null || span.offsetParent === null) return null; const box = span.getBoundingClientRect(); const block = el.getBoundingClientRect(); return { whole: span.scrollWidth <= span.clientWidth + 1, inside: box.right <= block.right + 1 && box.right <= innerWidth, tooltip: span.title }; })() }));`);
  // The wave's shots: Details › Routines with the costs, both themes (scrolled to Lunch reminder's row).
  fs.mkdirSync(values.shots!, { recursive: true });
  const toLunch = { eval: `document.querySelector('${S} [data-testid=routine-row][data-routine-id="${lunchId}"]')?.scrollIntoView({ block: 'center' }), 'noop'` };
  const costShots = (width: string) => [toLunch, ...theme(false), { sleep: 400 }, { screenshot: path.join(values.shots!, `c-routine-cost-${width}-light.png`) }, ...theme(true), { sleep: 400 }, { screenshot: path.join(values.shots!, `c-routine-cost-${width}-dark.png`) }];
  const sampleDaily = ids.get("Standup notes")!;
  const sampleEvery = ids.get("Price watch")!;
  const tap = (id: string, label: string) => [
    // Its first block, or its folded line when it runs more than three times a day (a repeating one late in the evening).
    { click: `:is([data-testid=week-run], [data-testid=week-repeat])[data-routine-id="${id}"]` },
    { waitFor: "[data-testid=routine-next-runs]" },
    { sleep: 500 },
    nextRuns(label),
    { press: "Escape" },
    { sleep: 600 },
    { click: `${S} [data-testid=routines-week-open]` },
    { waitFor: "[data-testid=week-run]" },
    { sleep: 500 },
  ];
  const toRoutines = { eval: `document.querySelector('${S} [data-testid=details-routines]')?.scrollIntoView({ block: 'start' }), 'noop'` };
  const steps: Array<Record<string, unknown>> = [
    { timezone: ZONE },
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_200 },
    { viewport: [1440, 900] },
    // The panel first (the header's toggle): its compact Routines.
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=chat-header] [data-testid=chat-pill-toggle]" },
    { sleep: 800 },
    { click: "[data-testid=chat-header] [data-testid=chat-pill-toggle]" },
    { waitFor: "[data-testid=details-pane] [data-testid=details-routines]" },
    waitFor("document.querySelectorAll('[data-testid=details-pane] [data-testid=routine-row]').length >= 20"),
    { sleep: 800 },
    panelRead("panel-1440", "[data-testid=details-pane]"),
    { screenshot: path.join(out, "00-panel-routines-1440-dark.png") },
    // The old Bot settings › Routines link: now the panel's Details tab, the same compact Routines.
    { goto: settingsRoutines },
    { waitFor: `${S} [data-testid=details-routines]` },
    waitFor("document.querySelectorAll('" + S + " [data-testid=routine-row]').length >= 20"),
    waitFor("document.querySelector('" + S + " [data-testid=routine-missed]')"),
    { sleep: 1_000 },
    toRoutines,
    chips("chips"),
    markers("markers"),
    costsRead("costs-1440"),
    ...shots("01-routines-1440"),
    ...costShots("1440"),
    // The quiet chip on a phone, before Evening wrap's switch is turned on below (that re-arms it: no chip after).
    { viewport: [390, 844] },
    { goto: settingsRoutines },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_200 },
    { waitFor: `${S} [data-testid=routine-missed]` },
    { sleep: 800 },
    chips("chips-390"),
    { eval: `document.querySelector('${S} [data-testid=routine-missed]')?.scrollIntoView({ block: 'center' }), 'noop'` },
    ...shots("05b-quiet-chip-390"),
    { viewport: [1440, 900] },
    { goto: settingsRoutines },
    { waitFor: `${S} [data-testid=details-routines]` },
    waitFor("document.querySelectorAll('" + S + " [data-testid=routine-row]').length >= 20"),
    { sleep: 1_000 },
    { click: `${S} [data-testid=routines-week-open]` },
    { waitFor: "[data-testid=week-run]" },
    { sleep: 800 },
    weekRead("week-1440"),
    weekCostRead("week-cost-1440"),
    ...shots("02-week-1440"),
    ...tap(sampleDaily, "next-daily"),
    ...tap(sampleEvery, "next-every"),
    ...tap(briefId, "next-brief"),
    // Lunch reminder's block opens its dialog, which says what its runs cost.
    { click: `[data-testid=week-run][data-routine-id="${lunchId}"]` },
    { waitFor: "[data-testid=routine-dialog-cost]" },
    { sleep: 500 },
    json("dialog-cost", "return document.querySelector('[data-testid=routine-dialog-cost]')?.textContent ?? null;"),
    ...theme(false),
    { sleep: 400 },
    { screenshot: path.join(values.shots!, "c-routine-cost-calendar-1440-light.png") },
    ...theme(true),
    { sleep: 400 },
    { screenshot: path.join(values.shots!, "c-routine-cost-calendar-1440-dark.png") },
    { press: "Escape" },
    { sleep: 600 },
    { click: `${S} [data-testid=routines-week-open]` },
    { waitFor: "[data-testid=week-run]" },
    { sleep: 500 },
    { press: "Escape" },
    { sleep: 600 },
    { click: `${S} [data-testid=routine-row][data-routine-id="${wrapId}"]` },
    { waitFor: "[data-testid=routine-catch-up]" },
    { sleep: 500 },
    switchRead("switch-off"),
    ...shots("03-dialog-catch-up-off-1440"),
    { click: "[data-testid=routine-catch-up]" },
    { sleep: 300 },
    switchRead("switch-on"),
    { screenshot: path.join(out, "04-dialog-catch-up-on-1440-dark.png") },
    { click: "[data-testid=routine-save]" },
    waitFor("!document.querySelector('[data-testid=routine-dialog]')", 15_000),
    { sleep: 800 },
    { viewport: [390, 844] },
    // The phone's Bot sheet (the header's toggle): the same compact rows.
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" },
    { sleep: 1_200 },
    { click: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" },
    { waitFor: "[data-testid=details-drawer] [data-testid=details-routines]" },
    waitFor("document.querySelectorAll('[data-testid=details-drawer] [data-testid=routine-row]').length >= 20"),
    { sleep: 900 },
    panelRead("panel-390", "[data-testid=details-drawer]"),
    { goto: settingsRoutines },
    { waitFor: `${S} [data-testid=details-routines]` },
    waitFor("document.querySelectorAll('" + S + " [data-testid=routine-row]').length >= 20"),
    { sleep: 1_000 },
    toRoutines,
    costsRead("costs-390"),
    ...shots("05-routines-390"),
    ...costShots("390"),
    { click: `${S} [data-testid=routines-week-open]` },
    { waitFor: "[data-testid=week-run]" },
    { sleep: 800 },
    weekRead("week-390"),
    weekCostRead("week-cost-390"),
    ...shots("06-week-390"),
    { eval: `document.querySelector('[data-testid=week-run][data-routine-id="${lunchId}"]')?.scrollIntoView({ block: 'center' }), 'noop'` },
    ...theme(false),
    { sleep: 400 },
    { screenshot: path.join(values.shots!, "c-routine-cost-calendar-390-light.png") },
    ...theme(true),
    { sleep: 400 },
    { screenshot: path.join(values.shots!, "c-routine-cost-calendar-390-dark.png") },
    { press: "Escape" },
    { sleep: 600 },
    // The budget line: a message from the Bot's chat carries it to the agent; the bubble shows the words only.
    { viewport: [1440, 900] },
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=composer-input]" },
    { sleep: 1_500 },
    { type: ["[data-testid=composer-input]", BUDGET_ASK] },
    { sleep: 300 },
    { click: "[data-testid=composer-send]" },
    waitFor(`[...document.querySelectorAll('[data-testid=assistant-message]')].some((el) => el.textContent.includes(${JSON.stringify(BUDGET_ASK)}))`, 30_000),
    { sleep: 800 },
    json("budget-bubble", `const bubbles = [...document.querySelectorAll('[data-testid=user-message]')]; const mine = bubbles.filter((el) => el.textContent.includes(${JSON.stringify(BUDGET_ASK)})); return { count: mine.length, text: mine.at(-1)?.textContent ?? null, leaks: bubbles.some((el) => /openbots-budget|Automatic work today/.test(el.textContent)) };`),
    { eval: "document.querySelector('[data-testid=week-day]:nth-child(3)')?.scrollIntoView({ block: 'start' }), 'noop'" },
    { sleep: 400 },
    { screenshot: path.join(out, "07-week-390-later-dark.png") },
  ];
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  const stdout = await new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "60000"], { stdio: ["ignore", "pipe", "inherit"] });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.on("close", () => resolve(text));
  });
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> } = {};
  try {
    report = JSON.parse(stdout);
  } catch {
    report = { error: `unreadable browser report: ${stdout.slice(0, 400)}` };
  }
  check("the browser run finished", !report.error, report.error);
  check("no page errors", (report.pageErrors ?? []).length === 0, report.pageErrors);
  const seen = new Map(
    (report.evals ?? [])
      .filter((value) => value !== "noop")
      .map((value) => {
        const parsed = JSON.parse(value) as { label: string; value: unknown };
        return [parsed.label, parsed.value] as const;
      }),
  );
  fs.writeFileSync(path.join(out, "seen.json"), JSON.stringify(Object.fromEntries(seen), null, 2));

  // "Missed 9:17 PM" the same day, "Missed yesterday at 11:50 PM" once midnight has passed since the
  // slot: as the page's day was when the browser started, or is now (midnight can fall in between).
  const missedTexts = [...new Set([browserAt, Date.now()].map((nowMs) => `Missed ${sinceAt(iso(slotMs), { nowMs, timeZone: ZONE, locale: "en-US" })}`))];
  const missedText = missedTexts.join('" or "');
  type Chip = { id: string; quiet: boolean; text: string; inside: boolean; fits: boolean; nameCut: boolean };
  const shown = (seen.get("chips") as Array<Chip> | undefined) ?? [];
  const phoneChip = ((seen.get("chips-390") as Array<Chip> | undefined) ?? []).find((chip) => chip.id === wrapId);
  const wrapMarker = ((seen.get("markers") as Array<{ id: string; label: string | null; dot: boolean; warn: boolean | null }> | undefined) ?? []).find((row) => row.id === wrapId);
  const wrapChip = shown.find((chip) => chip.id === wrapId);
  check('1440: Evening wrap (catch-up off) shows a quiet "Evening wrap · Missed · Run now" chip, its name in full, Run now in the pane', wrapChip?.quiet === true && wrapChip.text.includes("Evening wrap· Missed") && wrapChip.text.includes("Run now") && wrapChip.inside && wrapChip.fits && !wrapChip.nameCut, shown);
  check("390: the same quiet chip, its name in full, Run now on screen", phoneChip?.quiet === true && phoneChip.text.includes("Evening wrap· Missed") && phoneChip.inside && phoneChip.fits && !phoneChip.nameCut, phoneChip);
  check(`…and its row's "${missedText}" marker is muted (no warning dot)`, wrapMarker !== undefined && missedTexts.includes(wrapMarker.label ?? "") && wrapMarker.dot === false && wrapMarker.warn === false, wrapMarker);
  check("Morning brief (caught up) shows no missed chip", !shown.some((chip) => chip.id === briefId), shown);
  type PanelRead = { rows: number; ends: number; extras: Array<string>; wrapMarker: string | null } | null;
  for (const width of ["1440", "390"]) {
    const read = seen.get(`panel-${width}`) as PanelRead | undefined;
    check(`${width}: the panel's Routines are compact rows (each with its when or marker; no week button, zone, week total, limits or cost line)`, read !== null && read !== undefined && read.rows === 20 && read.ends === 20 && read.extras.length === 0, read);
  }
  const panelWide = seen.get("panel-1440") as PanelRead | undefined;
  check(`…and the panel's Evening wrap row says "${missedText}" after its when`, missedTexts.includes(panelWide?.wrapMarker ?? ""), panelWide?.wrapMarker);

  type Week = { cutPeriods: number; total: number; columns: number; days: Array<string>; runs: Array<{ id: string; at: string }>; repeats: Array<string>; outside: number; overflowX: number; minFont: number; minHeight: number; off: string | null };
  const wide = seen.get("week-1440") as Week | undefined;
  const phone = seen.get("week-390") as Week | undefined;
  check("1440: seven day columns, every block inside its column, nothing past the screen", wide?.columns === 7 && wide.days.length === 7 && wide.outside === 0 && wide.overflowX === 0, wide && { columns: wide.columns, outside: wide.outside, overflowX: wide.overflowX });
  check("390: one day under another, every block inside, nothing past the screen, phone-size taps", phone?.columns === 1 && phone.days.length === 7 && phone.outside === 0 && phone.overflowX === 0 && phone.minHeight >= 43.5, phone && { columns: phone.columns, outside: phone.outside, overflowX: phone.overflowX, minHeight: phone.minHeight });
  check("a repeating routine's period reads in full at both sizes (\"Every 3 h\" on the phone)", wide?.cutPeriods === 0 && phone?.cutPeriods === 0, { wide: wide?.cutPeriods, phone: phone?.cutPeriods });
  check("legible: no text under 11 px at 1440, 13 px at 390", (wide?.minFont ?? 0) >= 11 && (phone?.minFont ?? 0) >= 13, { wide: wide?.minFont, phone: phone?.minFont });
  // Only today's last hours may hold three runs or fewer (late in the evening): those show as blocks there, nowhere else.
  const dayKeyOf = (at: string) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.parse(at));
  const sweepBlocks = (wide?.runs ?? []).filter((run) => run.id === ids.get("Inbox sweep"));
  check(
    "the busiest routine folds into one line a day (Inbox sweep, every hour); blocks only today, three at most",
    (wide?.repeats ?? []).filter((id) => id === ids.get("Inbox sweep")).length >= 6 && sweepBlocks.length <= 3 && sweepBlocks.every((run) => dayKeyOf(run.at) === wide?.days[0]),
    { repeats: wide?.repeats.length, blocks: sweepBlocks },
  );
  check("the paused routine is named apart, not on the calendar", (wide?.off ?? "").includes("Old project check") && !(wide?.runs ?? []).some((run) => run.id === ids.get("Old project check")), wide?.off);
  // Each routine's first block is T3's next run.
  const firsts = new Map<string, string>();
  for (const run of wide?.runs ?? []) if (!firsts.has(run.id)) firsts.set(run.id, run.at);
  // Those whose next run falls in the seven days shown (a Sunday-only routine on a Sunday evening is next week's).
  const dayOf = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
  const shownDays = new Set(wide?.days ?? []);
  const sparse = rows.filter((row) => row.enabled && !(row.schedule.type === "interval" && row.schedule.everyMs < 6 * 3_600_000) && shownDays.has(dayOf(Date.parse(row.nextRunAt ?? ""))));
  const mismatched = sparse.filter((row) => firsts.get(row.id) !== iso(Date.parse(row.nextRunAt ?? ""))).map((row) => ({ title: row.title, t3: row.nextRunAt, shown: firsts.get(row.id) ?? null }));
  check(`every routine's first block is T3's next run (${sparse.length} routines)`, sparse.length >= 14 && mismatched.length === 0, mismatched);
  // A tapped block opens its routine, and its next three runs are T3's: its next run, then T3's rule.
  const t3Three = (id: string) => {
    const row = rows.find((candidate) => candidate.id === id)!;
    const first = Date.parse(row.nextRunAt!);
    if (row.schedule.type === "interval") return [first, first + row.schedule.everyMs, first + 2 * row.schedule.everyMs].map(iso);
    const schedule = { timeOfDay: (row.schedule as { timeOfDay: string }).timeOfDay, weekdays: (row.schedule as { weekdays: ReadonlyArray<number> | null }).weekdays };
    const second = t3NextRun(schedule, serverZone, first)!;
    return [first, second, t3NextRun(schedule, serverZone, second)!].map(iso);
  };
  for (const [label, id, title] of [
    ["next-daily", sampleDaily, "Standup notes"],
    ["next-every", sampleEvery, "Price watch"],
    ["next-brief", briefId, "Morning brief"],
  ] as const) {
    const got = seen.get(label) as { title: string | null; runs: Array<string>; text: string | null } | undefined;
    check(`tapping ${title}'s block opens it, and its next three runs are T3's`, got?.title === title && JSON.stringify(got.runs) === JSON.stringify(t3Three(id)), { got, t3: t3Three(id) });
  }
  const off = seen.get("switch-off") as { checked: string | null; hint: string | null } | undefined;
  const on = seen.get("switch-on") as { checked: string | null; hint: string | null } | undefined;
  check("Evening wrap's dialog shows Catch up on start off, and says a slot while off is skipped", off?.checked === "false" && off.hint === "If the computer is off at its time, that run is skipped, unless OpenBots is back within 10 minutes: then it runs late.", off);
  check("turned on, it says it runs once at start and counts toward the day's automatic runs", on?.checked === "true" && (on.hint ?? "").includes("runs once when OpenBots starts") && (on.hint ?? "").includes("automatic runs"), on);
  const clockAfter = await control.routineClock();
  check("Save keeps the switch with the launcher (on), its time unchanged", clockAfter.ok && clockAfter.value.routines[wrapId]?.catchUp === true && clockAfter.value.routines[wrapId]?.when.kind === "daily", clockAfter.ok ? clockAfter.value.routines[wrapId] : clockAfter.error);
  type CostRows = { rows: Array<{ id: string; cost: string | null; title: string | null }>; week: string | null };
  // Another routine may have run while the browser looked (Inbox sweep, hourly): the week then has one more.
  const laterWeek = await control.botLimits(slug);
  const weekTexts = new Set([weekText, laterWeek.ok ? weekLine(laterWeek.value.week) : null].filter((text): text is string => text !== null));
  for (const width of ["1440", "390"]) {
    const read = seen.get(`costs-${width}`) as CostRows | undefined;
    const lunch = read?.rows.find((row) => row.id === lunchId);
    check(`${width}: Lunch reminder's row says its cost quietly ("${costText}"), the tooltip in words`, costText === "12.4k tokens · avg 10.5k" && lunch?.cost === costText && (lunch.title ?? "").includes("Last run: 12,400 weighted tokens. 7-day average: 10,467 over 3 runs."), lunch);
    check(`${width}: Morning brief (caught up, no tokens reported) says so; a routine that never ran says nothing`, read?.rows.find((row) => row.id === briefId)?.cost === "Tokens not reported" && read.rows.find((row) => row.id === ids.get("Standup notes"))?.cost === null, read?.rows.filter((row) => row.id === briefId || row.id === ids.get("Standup notes")));
    check(`${width}: "This week" sums the last 7 days ("${weekText}")`, weekText !== null && read?.week !== null && read?.week !== undefined && weekTexts.has(read.week), { shown: read?.week, api: [...weekTexts] });
  }
  const wideCost = (seen.get("week-cost-1440") as Array<{ cost: string | null; title: string; inline: string | null; shown: boolean; fits: { whole: boolean; inside: boolean; tooltip: string } | null }> | undefined) ?? [];
  const phoneCost = (seen.get("week-cost-390") as Array<{ cost: string | null; title: string; inline: string | null; shown: boolean; fits: { whole: boolean; inside: boolean; tooltip: string } | null }> | undefined) ?? [];
  check("1440: Lunch reminder's calendar blocks carry its cost in their tooltip (not on the block)", wideCost.length > 0 && wideCost.every((block) => block.cost === costText && block.title.endsWith(` · ${costText}`) && !block.shown), wideCost);
  check("390: the same blocks say it under the name (a phone has no hover)", phoneCost.length > 0 && phoneCost.every((block) => block.shown && block.inline === costShort(lunchCost)), phoneCost);
  // Wave 4 C: the phone's cost line reads in full (wave 3 cut it, "avg 10…"), inside its block, with the words as a tooltip.
  check("390: the cost line reads in full inside its block, the tooltip in words", phoneCost.length > 0 && phoneCost.every((block) => block.fits?.whole === true && block.fits.inside && block.fits.tooltip.includes("Last run: 12,400 weighted tokens.")), phoneCost.map((block) => block.fits));
  check("its dialog (from a block) says what its runs cost", seen.get("dialog-cost") === "Last run: 12,400 weighted tokens. 7-day average: 10,467 over 3 runs.", seen.get("dialog-cost"));
  const bubble = seen.get("budget-bubble") as { count: number; text: string | null; leaks: boolean } | undefined;
  check("the chat's bubble shows the owner's words only, no budget line anywhere in the bubbles", bubble?.count === 1 && (bubble.text ?? "").includes(BUDGET_ASK) && !bubble.leaks, bubble);
  const afterSend = await withT3Script(t3(), (client) => client.thread(threadId));
  const asked = afterSend.messages.filter((message) => message.role === "user" && message.text.startsWith(BUDGET_ASK)).at(-1);
  const line = /\n\n(<openbots-budget day="\d{4}-\d{2}-\d{2}">[^<>\n]+<\/openbots-budget>)$/.exec(asked?.text ?? "")?.[1] ?? null;
  check("…while the message T3 got ends with the budget line (today's runs of 48, the clock it resets on)", line !== null && /Automatic work today: \d+ of 48 runs \(\d+ left\)/.test(line) && line.includes(`Resets at midnight (${ZONE})`), asked?.text);
  const echo = afterSend.messages.filter((message) => message.role === "assistant" && message.text.includes(BUDGET_ASK)).at(-1);
  check("…and reached the agent (the fake agent's echo has it)", line !== null && (echo?.text ?? "").includes(line), echo?.text);
  say(`budget line: ${line}`);
  say(`screenshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
