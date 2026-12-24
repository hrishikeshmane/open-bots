#!/usr/bin/env node
// The proactive loop (docs/design/proactive.md; apps/openbots/src/proactive, bot-kit proactive) end
// to end on a PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, its own ports;
// the shared :4773 and the user's 3773/3774 are never touched) with the fake agent (no model call)
// and a local fake ntfy (never the real ntfy.sh). The owner is in New York.
//
// The worker's own timer is slowed to 10 minutes; every look is driven by POST /v1/proactive/look,
// whose `at` (a dev launcher only) shifts the worker's clock. T3's own timestamps stay real, so quiet
// hours are set relative to the real now: they end 5 minutes ago and start again 14 hours later.
//   1. GET /v1/proactive before: both switches off, no routines, the starred Bot speaks;
//   2. PUT on → two webhook routines in T3 ("Morning brief", "Check-ins"), on, in the primary
//      Bot's home chat;
//   3. a look in quiet hours → quiet-hours, no run in T3;
//   4. a look just after quiet hours end → the brief is sent; the home chat gets one reply from the
//      fake agent, made from the facts (another Bot's waiting card, a routine later today); exactly
//      one push for it;
//   5. a second look the same day sends nothing, also after `openbots restart`;
//   6. past the check-in gap (set to an hour), nothing waiting → nothing-meets-the-bar, no message;
//   7. a card waits in Scout's chat (`/approve deploy`); a look 61+ minutes after it → one check-in in
//      the primary Bot's chat naming it, one push; looks after that send nothing (too soon, then told
//      already). Then (NOTE lines, not gated) the same with the card in the primary Bot's own home
//      chat, where the check-in routine itself runs;
//   8. PUT off → both routines paused in T3; a look → off, nothing sent.
// Screenshots of the brief in the primary Bot's chat at 1440x900 and 390x844, light and dark.
//
//   node scripts/qa/proactive-e2e.ts --t3-port 4731 --control-port 4732 --web-port 5131 --ntfy-port 4733 [--out /tmp/proactive-shots] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5131" },
    "t3-port": { type: "string", default: "4731" },
    "control-port": { type: "string", default: "4732" },
    "ntfy-port": { type: "string", default: "4733" },
    out: { type: "string", default: path.join(os.tmpdir(), "proactive-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"], values["ntfy-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const OWNER_ZONE = "America/New_York";
const MIN = 60_000;
/** Check-ins every hour (Settings' shortest gap, `checkInHours: 1`): the looks below step past it. */
const GAP = 60 * MIN;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "proactive-e2e-state-"));
const startArgs = ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!];
// The worker's own timer at its slowest (10 min): the looks below are the clock.
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_DEV_PROACTIVE_INTERVAL_MS: "600000" };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
  return ok;
};
const FAKE = { instanceId: "fake", model: "default" };
const started = Date.now();

// ---- the fake ntfy ------------------------------------------------------------------------------
interface Push {
  readonly at: number;
  readonly body: { topic: string; title?: string; message: string; priority: number; click?: string };
}
const pushes: Array<Push> = [];
const ntfy = http.createServer((request, response) => {
  const chunks: Array<Buffer> = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    try {
      pushes.push({ at: Date.now(), body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    } catch {
      // not counted
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"id":"e2e","event":"message"}');
  });
});
await new Promise<void>((resolve) => ntfy.listen(Number(values["ntfy-port"]), "127.0.0.1", resolve));
const topic = `openbots-e2e-${randomBytes(8).toString("hex")}`;

/** "HH:MM" on the owner's wall clock. */
const wallClock = (at: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: OWNER_ZONE }).format(at);

let exitCode = 0;
try {
  openbots("start", ...startArgs);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const controlUrl = `http://127.0.0.1:${values["control-port"]}`;
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = (...scopes: Array<string>) => {
    if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
    if (cached === null || Date.now() - cached.at > 10 * MIN) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const controlToken = fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim();
  const control = makeControlClient({ url: controlUrl, token: controlToken });
  const raw = async (method: string, route: string, body?: unknown) => {
    const response = await fetch(`${controlUrl}${route}`, { method, headers: { authorization: `Bearer ${controlToken}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    let value: unknown = text;
    try {
      value = JSON.parse(text);
    } catch {
      // keep the text
    }
    return { status: response.status, value };
  };
  type Look = { wait: string | null; sent: string | null; error: string | null };
  const look = async (at: number) => {
    const result = await raw("POST", "/v1/proactive/look", { at: new Date(at).toISOString() });
    const day = (JSON.parse(fs.readFileSync(path.join(scratch, "control", "proactive", "state.json"), "utf8")) as { days: Array<{ date: string; brief: unknown; checkIns: unknown; told: Array<string> }> }).days.at(-1);
    say(`     look at ${wallClock(at)} New York (${result.status}): ${JSON.stringify(result.value)} · day ${JSON.stringify({ date: day?.date, brief: day?.brief, checkIns: day?.checkIns, told: day?.told.length })}`);
    return (result.status === 200 ? result.value : { wait: null, sent: null, error: `HTTP ${result.status}: ${JSON.stringify(result.value)}` }) as Look;
  };

  // This checkout's fake agent (a dev launcher points "fake" at the main checkout's copy on every start).
  const useThisFakeAgent = () =>
    withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
      client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
    );
  await useThisFakeAgent();
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const zoneSet = await control.setRoutineZone(OWNER_ZONE);
  if (!zoneSet.ok) throw new Error(`routine clock: ${zoneSet.error}`);

  // Quiet hours relative to the real now: they ended 5 minutes ago, they start again in 14 hours.
  const REAL = Date.now();
  const quietEnd = wallClock(REAL - 5 * MIN);
  const quietStart = wallClock(REAL - 5 * MIN + 14 * 60 * MIN);
  const saved = await control.saveNotifications({ enabled: true, server: `http://127.0.0.1:${values["ntfy-port"]}`, allowPrivateNetwork: true, topic, privacy: "summary", quietHours: { enabled: true, start: quietStart, end: quietEnd, timeZone: OWNER_ZONE } } as never);
  if (!saved.ok) throw new Error(`notifications: ${saved.error}`);
  say(`     quiet hours ${quietStart}–${quietEnd} New York; real now ${wallClock(REAL)}`);

  // Two Bots on the fake agent; the Chief of Staff is primary.
  const homes = new Map<string, string>();
  const projects = new Map<string, string>();
  for (const [slug, name] of [["chief", "Chief of Staff"], ["scout", "Scout"]] as const) {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "Keeps the week in order.", avatar: { shape: "squircle", color: slug === "chief" ? "#7c6cf2" : "#4b9cf5" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa proactive" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    homes.set(slug, threadId);
    projects.set(slug, projectId);
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), primary: slug === "chief", generated: { "bot.json": integrityOf(botJson) } };
    const put = await control.putBotState(slug, state as never, { create: true });
    if (!put.ok) throw new Error(`BotState ${slug}: ${put.error}`);
  }
  const chief = homes.get("chief")!;
  const scout = homes.get("scout")!;

  const view = (threadId: string) => withT3Script(t3(), (client) => client.thread(threadId));
  const replies = async (threadId: string) => (await view(threadId)).messages.filter((message) => message.role === "assistant");
  const settled = (status: string | null) => status !== null && !["preparing", "queued", "starting", "running"].includes(status);
  async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, ms = 60_000): Promise<T> {
    const deadline = Date.now() + ms;
    let value = await read();
    while (!done(value) && Date.now() < deadline) {
      await sleep(400);
      value = await read();
    }
    return value;
  }
  const pendingCard = async (threadId: string) => (await view(threadId)).requests.find((request) => request.status === "pending") ?? null;
  // A push about `name`'s routine: its own, or one line of a batched "Updates from 2 Bots".
  const pushesFor = (name: string, since: number, routine?: string) =>
    pushes.filter((push) => {
      const text = `${push.body.title ?? ""}\n${push.body.message}`;
      return push.at >= since && (routine === undefined ? text.split("\n").some((line) => line.startsWith(name)) : text.includes(`${name} finished a routine`) && text.includes(`“${routine}”`));
    });
  const ownRoutines = async () => (await withT3Script(t3(), (client) => client.listScheduledTasks)).filter((task) => task.title === "Morning brief" || task.title === "Check-ins");

  // Something worth a brief: Scout waits on an approval, and has a routine later today.
  await withT3Script(t3(), (client) => client.send(scout, "/approve send the weekly numbers"));
  const scoutCard = await waitFor(() => pendingCard(scout), (card) => card !== null, 30_000);
  if (scoutCard === null) throw new Error("Scout's card never came");
  await withT3Script(t3(), (client) =>
    client.upsertRoutine({ title: "Weekly report", prompt: "/script quiet", enabled: true, schedule: { type: "once", runAt: new Date(REAL + 5 * 60 * MIN).toISOString() }, projectId: projects.get("scout") as never, threadId: scout as never, model: FAKE }),
  );

  // ---- 1. before ---------------------------------------------------------------------------------
  const before = await control.proactive();
  check("1. GET before: both switches off, no routines, the starred Bot speaks", before.ok && before.value.settings.brief === false && before.value.settings.checkIns === false && before.value.routines.brief === null && before.value.routines.checkIns === null && before.value.primary?.slug === "chief", before.ok ? before.value : before);
  check("   …the day window is the notifications' quiet hours on the owner's zone", before.ok && before.value.window.start === quietStart && before.value.window.end === quietEnd && before.value.window.zone === OWNER_ZONE && before.value.today.phase === "day", before.ok ? before.value.window : null);

  // ---- 2. on -------------------------------------------------------------------------------------
  const on = await control.putProactive({ brief: true, checkIns: true, checkInHours: 1 } as never);
  check("2. PUT on (check-ins every hour) answers with both switches on and both routines on", on.ok && on.value.settings.brief && on.value.settings.checkIns && (on.value.settings as { checkInHours?: number }).checkInHours === 1 && on.value.routines.brief?.enabled === true && on.value.routines.checkIns?.enabled === true, on.ok ? on.value : on);
  const made = await ownRoutines();
  const brief = made.find((task) => task.title === "Morning brief");
  const checkInRoutine = made.find((task) => task.title === "Check-ins");
  check(
    "   …T3 has two routines, Morning brief and Check-ins, webhook-triggered, enabled, in the primary Bot's home chat",
    made.length === 2 && [brief, checkInRoutine].every((task) => task?.enabled === true && task.threadId === chief && task.schedule.type === "webhook"),
    made.map((task) => ({ title: task.title, enabled: task.enabled, threadId: task.threadId === chief ? "chief-home" : task.threadId, schedule: task.schedule.type })),
  );
  check("   …with the brief and check-in prompts", (brief?.prompt ?? "").startsWith("Write my morning brief") && (checkInRoutine?.prompt ?? "").startsWith("Something can't wait."));

  // ---- 3. quiet hours ----------------------------------------------------------------------------
  const quiet = await look(REAL - 10 * MIN);
  await sleep(3_000);
  const afterQuiet = await ownRoutines();
  check("3. a look in quiet hours waits: quiet-hours, nothing sent", quiet.wait === "quiet-hours" && quiet.sent === null, quiet);
  check("   …no run in T3, no message in the home chat", afterQuiet.every((task) => task.runCount === 0) && (await view(chief)).messages.length === 0, afterQuiet.map((task) => [task.title, task.runCount]));

  // ---- 4. the brief ------------------------------------------------------------------------------
  const briefFrom = Date.now();
  const sent = await look(REAL);
  check("4. a look just after quiet hours end sends the brief", sent.sent === "brief" && sent.error === null, sent);
  const briefView = await waitFor(() => view(chief), (thread) => thread.messages.some((message) => message.role === "assistant") && settled(thread.runStatus), 90_000);
  const briefReplies = briefView.messages.filter((message) => message.role === "assistant");
  const briefText = briefReplies[0]?.text ?? "";
  say(`     the brief:\n${briefText.replace(/^/gm, "       | ")}`);
  check("   …the home chat gets exactly one reply from the fake agent", briefReplies.length === 1, briefReplies.map((message) => message.text));
  check("   …made from the facts: Scout's waiting card and its routine later today", briefText.startsWith("Morning.") && briefText.includes("Scout") && briefText.includes("Weekly report"), briefText);
  check("   …the routine's message carries the facts inside T3's webhook frame", briefView.messages.some((message) => message.role === "user" && /<webhook-data-/.test(message.text) && message.text.includes("Waiting on you:")), briefView.messages.filter((message) => message.role === "user").map((message) => message.text.slice(0, 300)));
  await sleep(8_000);
  const briefPushes = pushesFor("Chief of Staff", briefFrom);
  const briefRoutinePushes = pushesFor("Chief of Staff", briefFrom, "Morning brief");
  check("   …exactly one push for it (and none other about the primary Bot)", briefPushes.length === 1 && briefRoutinePushes.length === 1, pushes.map((push) => push.body));
  say(`     push: ${JSON.stringify(briefPushes.map((push) => ({ title: push.body.title, message: push.body.message, click: push.body.click })))}`);
  const today = await control.proactive();
  check("   …GET shows today's brief sent", today.ok && today.value.today.brief?.outcome === "sent", today.ok ? today.value.today : today);

  // Screenshots of the brief.
  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  const toBottom = { eval: `(() => { const feed = document.querySelector('[data-testid=chat-feed]'); const rows = feed ? [...feed.querySelectorAll('[data-row-key]')] : []; rows.at(-1)?.scrollIntoView({ block: 'end' }); return 'noop'; })()` };
  // Waits for `text` in the chat, sending a focus event every 2 s: before the bot-load fix (qa-fresh
  // L-01) a load could read "There's no Bot called …" until a focus re-read the Bot.
  const waitText = (text: string, ms = 20_000) => ({
    eval: `new Promise((resolve) => { const started = Date.now(); let nudged = Date.now(); const tick = () => { if ((document.querySelector('[data-testid=chat-feed]')?.textContent ?? '').includes(${JSON.stringify(text)}) || Date.now() - started > ${ms}) resolve('noop'); else { if (Date.now() - nudged > 2000) { nudged = Date.now(); window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); } setTimeout(tick, 200); } }; tick(); })`,
  });
  const seenText = { eval: `JSON.stringify({ label: 'feed', value: document.querySelector('[data-testid=chat-feed]')?.textContent ?? ('NO FEED: ' + location.pathname + ' ' + document.body.innerText.slice(0, 300)) })` };
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const shots = [
    { timezone: OWNER_ZONE },
    { viewport: [1440, 900] },
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_200 },
    { waitFor: "[data-testid=roster-row][data-slug=chief]" },
    { click: "[data-testid=roster-row][data-slug=chief]" },
    waitText("Morning.", 30_000),
    { sleep: 1_500 },
    seenText,
    ...theme(false),
    toBottom,
    { sleep: 600 },
    { screenshot: path.join(out, "brief-1440-light.png") },
    ...theme(true),
    { sleep: 500 },
    { screenshot: path.join(out, "brief-1440-dark.png") },
    { viewport: [390, 844] },
    waitText("Morning.", 30_000),
    { sleep: 1_500 },
    ...theme(true),
    toBottom,
    { sleep: 600 },
    { screenshot: path.join(out, "brief-390-dark.png") },
    ...theme(false),
    { sleep: 500 },
    { screenshot: path.join(out, "brief-390-light.png") },
  ];
  const stepsFile = path.join(scratch, "shots.json");
  fs.writeFileSync(stepsFile, JSON.stringify(shots), { mode: 0o600 });
  const stdout = await new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "90000"], { stdio: ["ignore", "pipe", "inherit"] });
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
  check("   shots: the browser run finished with no page errors", !report.error && (report.pageErrors ?? []).length === 0, { error: report.error, pageErrors: report.pageErrors });
  const feed = (report.evals ?? []).map((value) => (value === "noop" ? null : (JSON.parse(value) as { label: string; value: string | null }))).find((entry) => entry?.label === "feed")?.value ?? "";
  check("   shots: the brief shows in the primary Bot's chat", feed.includes("Morning.") && feed.includes("Weekly report"), feed.slice(-400));

  // ---- 5. once a day -----------------------------------------------------------------------------
  const messagesAfterBrief = (await view(chief)).messages.length;
  const again = await look(REAL + 1 * MIN);
  check("5. a second look the same day sends nothing", again.sent === null && again.error === null, again);
  openbots("restart", ...startArgs);
  cached = null;
  await useThisFakeAgent();
  const restarted = await waitFor(() => control.proactive(), (result) => result.ok, 60_000);
  check("   …after `openbots restart` the launcher still knows today's brief went", restarted.ok && restarted.value.today.brief?.outcome === "sent" && restarted.value.settings.brief === true, restarted.ok ? restarted.value.today : restarted);
  const afterRestart = await look(REAL + 2 * MIN);
  await sleep(4_000);
  check("   …and a look after it sends nothing either", afterRestart.sent === null && afterRestart.error === null, afterRestart);
  check("   …no new message in the home chat", (await view(chief)).messages.length === messagesAfterBrief, (await view(chief)).messages.length);

  // ---- 6. a quiet day stays quiet ------------------------------------------------------------------
  // Scout's card goes (Stop), so nothing waits on the owner.
  await withT3Script(t3(), (client) => client.interrupt(scout));
  await waitFor(() => pendingCard(scout), (card) => card === null, 30_000);
  await waitFor(() => view(scout), (thread) => settled(thread.runStatus), 30_000);
  const calm = await look(REAL + GAP + 5 * MIN);
  await sleep(4_000);
  check("6. 65 minutes on, nothing waiting: nothing-meets-the-bar, nothing sent", calm.wait === "nothing-meets-the-bar" && calm.sent === null, calm);
  check("   …no new message in the home chat", (await view(chief)).messages.length === messagesAfterBrief);

  // ---- 7. a card waits over an hour → one check-in -----------------------------------------------
  // 7a. In another Bot's chat: the primary Bot's check-in names it.
  const cardOf = async (slug: string) => {
    const digest = await raw("GET", "/v1/status/bots");
    return ((digest.value as { bots?: Array<{ slug: string; waiting: { cards: Array<{ label: string; since: string | null }> } }> }).bots ?? []).find((bot) => bot.slug === slug)?.waiting.cards[0] ?? null;
  };
  await withT3Script(t3(), (client) => client.send(scout, "/approve deploy"));
  const card = await waitFor(() => pendingCard(scout), (found) => found !== null, 30_000);
  const cardAt = Date.now();
  check("7. `/approve deploy` leaves a card waiting in Scout's chat", card !== null, (await view(scout)).requests);
  const scoutDigestCard = await cardOf("scout");
  say(`     the card as the status digest names it: ${JSON.stringify(scoutDigestCard)}`);
  const repliesBefore = (await replies(chief)).length;
  const checkInFrom = Date.now();
  const checkInAt = Math.max(cardAt + 61 * MIN, REAL + GAP + 10 * MIN);
  const nudge = await look(checkInAt);
  check("   …a look 61+ minutes after it sends one check-in", nudge.sent === "check-in" && nudge.error === null, nudge);
  const checkInView = await waitFor(() => view(chief), (thread) => thread.messages.filter((message) => message.role === "assistant").length > repliesBefore && settled(thread.runStatus), 90_000);
  const newReplies = checkInView.messages.filter((message) => message.role === "assistant").slice(repliesBefore);
  const checkInText = newReplies.map((message) => message.text).join("\n");
  say(`     the check-in:\n${checkInText.replace(/^/gm, "       | ")}`);
  check("   …the primary Bot's home chat gets one reply naming the card, its Bot and its wait", newReplies.length === 1 && !checkInText.includes("Fake agent") && checkInText.startsWith("Scout waits on your approval") && checkInText.includes(scoutDigestCard?.label ?? "?") && /\(\d+ min\)/.test(checkInText), { newReplies: newReplies.map((message) => message.text), runStatus: checkInView.runStatus });
  await waitFor(async () => pushesFor("Chief of Staff", checkInFrom, "Check-ins").length, (count) => count > 0, 30_000);
  await sleep(3_000);
  const checkInPushes = pushesFor("Chief of Staff", checkInFrom, "Check-ins");
  if (checkInPushes.length !== 1) say(`     notifier: ${JSON.stringify((await control.notifications()) as unknown).slice(0, 1500)}`);
  check("   …and one push for it (on its own or in a batch)", checkInPushes.length === 1, checkInPushes.map((push) => push.body));
  say(`     push: ${JSON.stringify(checkInPushes.map((push) => ({ title: push.body.title, message: push.body.message })))}`);
  const soon = await look(checkInAt + 5 * MIN);
  check("   …a second look right after sends nothing (too soon)", soon.sent === null && soon.wait === "too-soon", soon);
  const told = await look(checkInAt + GAP + 5 * MIN);
  check("   …nor 65 minutes later, the card still waiting: it was told today already", told.sent === null && told.wait === "nothing-meets-the-bar", told);
  await sleep(3_000);
  check("   …still one check-in reply", (await replies(chief)).length === repliesBefore + 1);
  await withT3Script(t3(), (client) => client.interrupt(scout));
  await waitFor(() => view(scout), (thread) => settled(thread.runStatus), 30_000);

  // 7b. A card in the primary Bot's OWN home chat (where the routines run): T3 would queue a run behind it, so the worker waits.
  await withT3Script(t3(), (client) => client.send(chief, "/approve deploy to production"));
  const ownCard = await waitFor(() => pendingCard(chief), (found) => found !== null, 30_000);
  const ownAt = Math.max(Date.now() + 61 * MIN, checkInAt + GAP + 10 * MIN);
  const ownLook = await look(ownAt);
  check("7b. a card waiting in the primary Bot's own chat holds the check-in (busy), nothing posted", ownCard !== null && ownLook.sent === null && ownLook.wait === "busy", ownLook);
  await withT3Script(t3(), (client) => client.interrupt(chief)).catch(() => undefined);
  await waitFor(() => view(chief), (thread) => settled(thread.runStatus), 30_000);

  // ---- 8. off ------------------------------------------------------------------------------------
  const off = await control.putProactive({ brief: false, checkIns: false });
  check("8. PUT off answers with both switches off and both routines paused", off.ok && !off.value.settings.brief && !off.value.settings.checkIns && off.value.routines.brief?.enabled === false && off.value.routines.checkIns?.enabled === false, off.ok ? off.value : off);
  const paused = await ownRoutines();
  check("   …T3's two routines are disabled, not deleted", paused.length === 2 && paused.every((task) => !task.enabled), paused.map((task) => [task.title, task.enabled]));
  const repliesOff = (await replies(chief)).length;
  const runsOff = paused.reduce((sum, task) => sum + task.runCount, 0);
  const offLook = await look(ownAt + GAP + 10 * MIN);
  await sleep(4_000);
  check("   …a look answers off and sends nothing", offLook.wait === "off" && offLook.sent === null, offLook);
  check("   …no run, no message", (await replies(chief)).length === repliesOff && (await ownRoutines()).reduce((sum, task) => sum + task.runCount, 0) === runsOff);

  await withT3Script(t3(), (client) => client.interrupt(chief)).catch(() => undefined);
  say(`     every push: ${JSON.stringify(pushes.map((push) => `${new Date(push.at).toISOString().slice(11, 19)} ${push.body.title} · ${push.body.message}`))}`);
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
  ntfy.closeAllConnections();
  ntfy.close();
  if (!values.keep) removeState(scratch);
  else say(`state kept in ${scratch}`);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed, seconds: Math.round((Date.now() - started) / 1000) }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
