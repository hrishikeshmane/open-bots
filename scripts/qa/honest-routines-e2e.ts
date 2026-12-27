#!/usr/bin/env node
// Honest routines and the cap on automatic work, end to end on a PRIVATE throwaway stack (this
// checkout's launcher, a scratch state dir, the server on --t3-port, its launcher API on
// --control-port, this checkout's built web app on --web-port; the shared :4773/:4779/:5174 and
// the user's 3773/3774 are never touched) with the fake agent (no model call). The launcher's own
// limits worker (the supervisor's, every 30 s) enforces the cap, for this stack's one Bot.
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   node scripts/qa/honest-routines-e2e.ts [--t3-port 4911 --control-port 4912 --web-port 5311] --out /tmp/hr-shots [--keep]
//
//   1. makes Bot `hr-honest` in the launcher's Bot root: bot.json, a pinned Supervised home
//      thread on the fake provider (this checkout's packages/fake-agent), BotState;
//   2. fires three routines with Run now (manual: never counted as automatic): one replies
//      NO_REPLY, one `[ROUTINE_FAILURE] Gmail is disconnected`, one Claude's limit notice
//      "You've hit your session limit · resets 4:10pm" (inline fake-agent scripts);
//   3. caps the Bot at 2 automatic runs a day and starts a 1-minute routine: after its second
//      scheduled fire the launcher's limits worker pauses the Bot's enabled routines with T3
//      setEnabled(false), never the one the owner had paused;
//   4. in headless Chrome: the quiet chip, the failure card, the plan-limit notice, the pause
//      chip, the routine rows' markers (the panel's and Bot settings › Routines'), the "Paused
//      automatic work" card, the day's count (Bot settings); screenshots at desktop
//      and phone, light and dark; then "Raise to 26 and resume" (today's 2 plus 24, R3-010; T3 enables them again);
//   5. a routine's command card nobody answers: declined after the dev wait (3 s), the one note
//      sent into the run, and the routine's outcome names it;
//   6. the terminal (research 28 §1, §9): `openbots status --bots --json` names the Bot, its
//      routines and today's runs; an owner-chat command card shows in it, `openbots answer … allow`
//      without --user-approved sends nothing (NEEDS_USER_APPROVAL), `… decline` declines it;
//   7. stops the private stack and deletes its state (--keep keeps the state dir).
//
// About 4 minutes, mostly waiting for two scheduled fires.
import "../lib/privateHome.mjs";

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { AWAY_REDIRECT_TEXT, isAwayMessageId } from "../../packages/bot-kit/src/routines/away.ts";
import { routineRunOutcomes } from "../../packages/bot-kit/src/routines/runs.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { resolveT3 } from "../../apps/openbots/src/runtime.mjs";
import { pastMidnight } from "./midnight.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4911" },
    "control-port": { type: "string", default: "4912" },
    "web-port": { type: "string", default: "5311" },
    out: { type: "string", default: path.join(os.tmpdir(), "hr-honest-shots") },
    slug: { type: "string", default: "hr-honest" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const slug = values.slug!;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "hr-honest-state-"));
// A routine's card is declined after 3 s here (OPEN_BOTS_DEV_AWAY_DECLINE_MS; 10 minutes by default).
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_DEV_AWAY_DECLINE_MS: "3000" };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
/** A command that may fail: its exit code and both outputs (a failure's status word is on stderr). */
const openbotsTry = (...args: Array<string>) => spawnSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
/**
 * The owner at this computer's terminal: the command in a pseudo-terminal of its own (util-linux
 * `script`), `typed` sent to it as keystrokes. Allow reads its typed yes from /dev/tty (botsCli
 * `ttyConfirm`), never stdin; the terminal's output (stdout and stderr) comes back as `stdout`.
 */
const shellWord = (word: string) => `'${word.replace(/'/g, "'\\''")}'`;
const openbotsAtTerminal = (typed: string, ...args: Array<string>) =>
  spawnSync("script", ["-qec", [process.execPath, path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args].map(shellWord).join(" "), "/dev/null"], { encoding: "utf8", env, input: typed, maxBuffer: 16 * 1024 * 1024 });
// The launcher's cached script session (15 min), read again every 10 (scoped ones are fresh each time).
let cached: { readonly token: string; readonly at: number } | null = null;
const t3 = (...scopes: Array<string>) => {
  if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
  if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
  return { url: t3Url, token: cached.token };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean; readonly detail?: unknown }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok, ...(detail === undefined ? {} : { detail }) });
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}\n`);
};
const script = (steps: ReadonlyArray<unknown>) => `/script ${JSON.stringify({ steps })}`;
const FAKE = { instanceId: "fake", model: "default" };

async function waitUntil<A>(what: string, probe: () => Promise<A | null | undefined | false>, timeoutMs = 60_000, everyMs = 1_000): Promise<A> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await sleep(everyMs);
  }
  throw new Error(`timed out: ${what}`);
}

let exitCode = 0;
try {
  process.stdout.write(`private stack: T3 :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})\n`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  // The fake agent from this checkout (the inline `/script {…}` prompts below play on it).
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );

  // ---- 1. the Bot -----------------------------------------------------------------------------
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const workspaceRoot = path.join(listing.value.root, slug);
  const folder = await control.createBotFolder(slug);
  if (!folder.ok) throw new Error(`create folder: ${folder.error}`);
  const spec = {
    specVersion: 1,
    id: slug,
    version: "1.0.0",
    name: "Honest Bot",
    description: "QA Bot for honest routines and the automatic-work cap.",
    avatar: { shape: "squircle", color: "#3fb68b" },
    persona: { soul: "", rules: "Be brief." },
    provenance: { createdWith: "open-bots qa honest-routines" },
  };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const state = adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() });
  const saved = await control.putBotState(slug, botStateJson(state), { create: true });
  check("BotState saved", saved.ok, saved.ok ? undefined : saved.error);

  const upsert = (input: { readonly title: string; readonly prompt: string; readonly enabled: boolean; readonly schedule: { readonly type: "interval"; readonly everyMs: number } | { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> } }) =>
    withT3Script(t3(), (client) => client.upsertScheduledTask({ ...input, projectId: projectId as never, threadId: threadId as never, model: FAKE }));
  const settledRun = (routineId: string, after: number) =>
    waitUntil(`a settled run of ${routineId}`, async () => {
      const runs = await withT3Script(t3(), (client) => client.routineRuns(threadId));
      return runs.find((run) => run.routineId === routineId && run.settled && Date.parse(run.firedAt ?? "") >= after - 1_000) ?? null;
    });

  // The day's counts from here to the browser's reads: the runs by hand, the two automatic ones and the
  // limit's pause (which midnight lifts) are one day's.
  await pastMidnight(6 * 60_000);
  // ---- 2. three runs, by hand ------------------------------------------------------------------
  const morning = await upsert({ title: "Morning scan", prompt: script([{ think: "Checking the inbox for anything new." }, { read: "MEMORY.md", output: "(no open loops)" }, { say: "NO_REPLY" }]), enabled: true, schedule: { type: "daily", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] } });
  const gmail = await upsert({ title: "Gmail check", prompt: script([{ say: "[ROUTINE_FAILURE] Gmail is disconnected\n\nI couldn't read your inbox: reconnect Gmail in Connect apps." }]), enabled: false, schedule: { type: "daily", timeOfDay: "08:00" } });
  const digest = await upsert({ title: "Weekly digest", prompt: script([{ say: "You've hit your session limit · resets 4:10pm" }]), enabled: false, schedule: { type: "daily", timeOfDay: "17:00", weekdays: [5] } });
  // Paused by the owner before any limit: the limit must never touch it.
  const recap = await upsert({ title: "Evening recap", prompt: script([{ say: "Recap: nothing pending." }]), enabled: false, schedule: { type: "daily", timeOfDay: "18:00" } });
  for (const routine of [morning, gmail, digest]) {
    const started = Date.now();
    await withT3Script(t3(), (client) => client.runScheduledTaskNow(routine.id));
    const run = await settledRun(routine.id, started);
    check(`${routine.title}: Run now ran and is manual (not automatic work)`, run.trigger === "manual", run);
  }

  // ---- 3. the cap: 2 automatic runs, a 1-minute routine ----------------------------------------
  const limits = await control.putBotLimits(slug, { runsPerDay: 2 });
  check("PUT /v1/bots/:botId/limits sets the cap", limits.ok && limits.value.limits.runsPerDay === 2, limits.ok ? limits.value.limits : limits.error);
  const heartbeat = await upsert({ title: "Heartbeat", prompt: script([{ say: "NO_REPLY - all quiet" }]), enabled: true, schedule: { type: "interval", everyMs: 60_000 } });
  process.stdout.write("… waiting for two scheduled fires of Heartbeat (about 2 minutes)\n");
  const paused = await waitUntil(
    "the limit's pause",
    async () => {
      const status = await control.botLimits(slug);
      return status.ok && status.value.pause ? status.value : null;
    },
    240_000,
    3_000,
  );
  check("the worker paused at 2 automatic runs", paused.pause!.count === 2 && paused.today.automaticRuns === 2 && paused.today.manualRuns === 3, { pause: paused.pause, today: paused.today });
  const rows = await withT3Script(t3(), (client) => client.listScheduledTasks);
  const enabled = (id: string) => rows.find((row) => row.id === id)?.enabled;
  check("T3 shows the Bot's enabled routines paused", enabled(heartbeat.id) === false && enabled(morning.id) === false, rows.map((row) => [row.title, row.enabled]));
  check("the owner's own pause was left alone", enabled(recap.id) === false && !paused.pause!.routines.some((routine) => routine.id === recap.id));
  check("the pause names what it paused", paused.pause!.routines.map((routine) => routine.title).toSorted().join(",") === "Heartbeat,Morning scan", paused.pause!.routines);
  const overview = await control.limits();
  check("GET /v1/limits lists the Bot with the launcher's zone", overview.ok && overview.value.bots.some((bot) => bot.botId === slug && bot.pause !== null) && typeof overview.value.timeZone === "string");
  const tooLow = await control.putBotLimits(slug, { runsPerDay: 2, resume: true });
  check("Raise and resume below today's count is refused (409 still_over_cap)", !tooLow.ok && tooLow.status === 409 && tooLow.code === "still_over_cap", tooLow);
  // The owner turns the failing and the limited routine on (their slots are hours away), so their
  // rows show how their last runs really ended instead of "Paused".
  await withT3Script(t3(), (client) => client.setScheduledTaskEnabled(gmail.id, true));
  await withT3Script(t3(), (client) => client.setScheduledTaskEnabled(digest.id, true));

  // ---- 4. the browser ------------------------------------------------------------------------
  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const web = `http://127.0.0.1:${values["web-port"]}`;
  // The panel's compact rows (the name in a span) and Bot settings › Routines' full rows (the name in <b>).
  const rowsOf = (scope: string) =>
    `[...document.querySelectorAll('${scope} [data-testid=routine-row]')].map((row) => [(row.querySelector('b') ?? row.querySelector('span.truncate'))?.textContent, row.dataset.marker, row.querySelector('[data-testid=routine-marker]')?.textContent ?? null])`;
  const read = (scope: string) => `JSON.stringify({
    rows: ${rowsOf(scope)},
    chips: [...document.querySelectorAll('[data-testid=event-chip]')].map((chip) => [chip.dataset.chip ?? null, chip.textContent.replace(/\\s+/g, ' ').trim()]),
    errors: [...document.querySelectorAll('[data-testid=error-card]')].map((card) => card.textContent.replace(/\\s+/g, ' ').trim()),
    assistant: [...document.querySelectorAll('[data-testid=assistant-message]')].map((row) => row.textContent.trim()),
    card: document.querySelector('${scope} [data-testid=limit-card]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
    usage: document.querySelector('${scope} [data-testid=limits-usage]')?.textContent ?? null,
  })`;
  const PANE = "[data-testid=details-pane]";
  const DRAWER = "[data-testid=details-drawer]";
  // The old Bot settings › Routines link opens the Bot panel's Details tab (shell design §4: "{Name}
  // settings" is gone), so its reads are scoped to that tab.
  const SETTINGS = "[data-testid=details-pane] [data-testid=bot-panel-subpage][data-page=routines]";
  const ready = `${PANE} [data-testid=limit-card]`;
  // Routines are in the Bot panel itself (no More fold); the day's count was Bot settings › Routines' (now the old link's Details tab).
  const toRoutines = { eval: "(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); [...document.querySelectorAll('[data-testid=details-routines]')].find((section) => section.checkVisibility())?.scrollIntoView({ block: 'start' }); return 'noop'; })()" };
  // The .dark class too: after a switch to the phone viewport the emulated color scheme alone didn't take.
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  const shots = (name: string) => [{ screenshot: path.join(out, `${name}-light.png`) }, ...theme(true), { sleep: 400 }, { screenshot: path.join(out, `${name}-dark.png`) }, ...theme(false), { sleep: 300 }];
  const steps = [
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    // The desktop Bot panel is closed at rest (simplify-v04 change 1); a stored open opens it.
    { eval: "localStorage.setItem('openbots:details-open', 'true'), 'noop'" },
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-chip=quiet]" },
    { waitFor: "[data-testid=error-card]" },
    { waitFor: "[data-chip=plan-limit]" },
    { waitFor: ready },
    { waitFor: "[data-chip=limit]" },
    { sleep: 1_000 },
    toRoutines,
    { eval: read(PANE) },
    ...shots("desktop"),
    { click: "[data-chip=quiet]" },
    { sleep: 500 },
    { eval: "JSON.stringify({ opened: document.querySelector('[data-chip=quiet]')?.getAttribute('aria-expanded'), steps: document.querySelectorAll('[data-testid=worked-toggle]').length })" },
    { click: "[data-chip=quiet]" },
    // The failed routine's dialog says why, though T3 called the run a success.
    { click: `${PANE} [data-testid=routine-row][data-routine-id='${gmail.id}']` },
    { waitFor: "[data-testid=routine-honest]" },
    { sleep: 400 },
    { eval: "JSON.stringify({ honest: document.querySelector('[data-testid=routine-honest]')?.textContent ?? null })" },
    { screenshot: path.join(out, "desktop-dialog-light.png") },
    { press: "Escape" },
    { sleep: 400 },
    // The old Bot settings › Routines link (the panel's Details tab): the rows, the card and the day's count.
    { goto: `${web}/bots/${slug}/edit?section=routines` },
    { waitFor: `${SETTINGS} [data-testid=limit-card]` },
    { waitFor: `${SETTINGS} [data-testid=limits-usage]` },
    { sleep: 800 },
    { eval: read(SETTINGS) },
    ...shots("desktop-settings-routines"),
    { viewport: [390, 844] },
    // Load the chat again at 390, as a phone opens it (resized in place, headless Chrome can keep the desktop layout).
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=app-shell][data-layout=phone]" },
    { waitFor: "[data-chip=limit]" },
    { sleep: 800 },
    ...shots("phone-chat"),
    { click: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" },
    { waitFor: `${DRAWER} [data-testid=limit-card]` },
    { sleep: 800 },
    toRoutines,
    { sleep: 300 },
    ...shots("phone-details"),
    { eval: read(DRAWER) },
    { click: `${DRAWER} [data-testid=limit-raise]` },
    { sleep: 3_000 },
    { eval: "JSON.stringify({ card: !!document.querySelector('[data-testid=limit-card]'), error: document.querySelector('[data-testid=limit-error]')?.textContent ?? null })" },
  ];
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  let report: { readonly evals: ReadonlyArray<string>; readonly error?: string; readonly consoleErrors?: ReadonlyArray<unknown> };
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "45000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  } catch (error) {
    report = JSON.parse((error as { stdout?: string }).stdout ?? "{}");
  } finally {
    fs.rmSync(stepsFile, { force: true });
  }
  check("the browser run finished", !report.error, report.error);
  const [desktop, opened, dialog, settings, phone, raised] = (report.evals ?? []).filter((value) => value !== "noop").map((value) => JSON.parse(value) as Record<string, unknown>);
  const markersOf = (view: Record<string, unknown> | undefined) => Object.fromEntries(((view?.rows as Array<[string, string, string | null]>) ?? []).map(([title, marker, label]) => [title, `${marker}:${label}`]));
  for (const [where, view] of [["panel rows", desktop], ["Bot settings rows", settings]] as const) {
    const rowMarkers = markersOf(view);
    check(`${where}: Morning scan paused by the limit`, rowMarkers["Morning scan"]?.startsWith("limit-paused:") === true, rowMarkers);
    check(`${where}: Gmail check Failed (T3 said succeeded)`, rowMarkers["Gmail check"] === "failed:Failed", rowMarkers);
    check(`${where}: Weekly digest hit the plan limit`, rowMarkers["Weekly digest"] === "limit:Plan limit", rowMarkers);
    check(`${where}: Evening recap stays the owner's Paused`, rowMarkers["Evening recap"] === "paused:Paused", rowMarkers);
    check(`${where}: Heartbeat paused by the limit`, rowMarkers["Heartbeat"]?.startsWith("limit-paused:") === true, rowMarkers);
  }
  const chips = (desktop?.chips as Array<[string | null, string]>) ?? [];
  check("chat: a quiet chip, not the NO_REPLY text", chips.some(([tag, text]) => tag === "quiet" && /Morning scan: nothing new/.test(text)) && !((desktop?.assistant as Array<string>) ?? []).some((text) => text.includes("NO_REPLY")), chips);
  check("chat: the plan-limit notice is a neutral chip, never the Bot's answer", chips.some(([tag, text]) => tag === "plan-limit" && text.includes("Hit plan limit · resets 4:10pm")) && !((desktop?.assistant as Array<string>) ?? []).some((text) => text.includes("You've hit your session limit")), chips);
  check("chat: the failure card with its reason", ((desktop?.errors as Array<string>) ?? []).some((text) => text.includes("Gmail check failed") && text.includes("Gmail is disconnected")), desktop?.errors);
  check("chat: the pause chip", chips.some(([tag, text]) => tag === "limit" && text.startsWith("Paused automatic work:") && text.includes("2 runs today")), chips);
  check("panel: the limit card", typeof desktop?.card === "string" && (desktop.card as string).includes("Paused automatic work: 2 runs today") && (desktop.card as string).includes("Raise to 26 and resume"), desktop?.card);
  check("Bot settings › Routines: the same limit card", typeof settings?.card === "string" && settings.card === desktop?.card, settings?.card);
  // The private launcher's own worker did the pausing, so the line has no "not enforced right now".
  const worker = overview.ok ? overview.value.worker.state : "unknown";
  check(`Bot settings › Routines: the day's count (the launcher's worker ${worker})`, worker === "running" && settings?.usage === "2 of 2 automatic runs today", settings?.usage);
  check("panel: no day's count line (it is Bot settings')", desktop?.usage === null, desktop?.usage);
  check("the quiet chip opens the run", opened?.opened === "true", opened);
  check("the failed routine's dialog says why", dialog?.honest === "Failed last time: Gmail is disconnected", dialog);
  check("phone details show the same card", typeof phone?.card === "string", phone?.card);
  check("Raise to 26 and resume clears the card", raised?.card === false && raised?.error === null, raised);
  const after = await withT3Script(t3(), (client) => client.listScheduledTasks);
  const status = await control.botLimits(slug);
  check("T3 enabled the paused routines again, and only those", after.find((row) => row.id === morning.id)?.enabled === true && after.find((row) => row.id === recap.id)?.enabled === false, after.map((row) => [row.title, row.enabled]));
  check("the Bot's cap is 26 now, and the pause is gone", status.ok && status.value.limits.runsPerDay === 26 && (status.value.pause === null || status.value.pause.cap === 26), status.ok ? { limits: status.value.limits, pause: status.value.pause } : status.error);
  // Stop the 1-minute routine before it fires again.
  await withT3Script(t3(), (client) => client.setScheduledTaskEnabled(heartbeat.id, false));

  // ---- 5. declined while you were away (control/awayDecline.mjs; the dev wait is 3 s) -----------
  const cleanup = await upsert({ title: "Nightly clean-up", prompt: script([{ run: "rm -rf build", ask: true, onDecline: [{ say: "Skipped the clean-up; the rest is done." }] }]), enabled: false, schedule: { type: "daily", timeOfDay: "03:00" } });
  const cleanupAt = Date.now();
  await withT3Script(t3(), (client) => client.runScheduledTaskNow(cleanup.id));
  await settledRun(cleanup.id, cleanupAt);
  const awayChat = await waitUntil("the note after the declined card", async () => {
    const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
    return chat.items.some((item) => item.kind === "user" && isAwayMessageId(item.messageId)) ? chat : null;
  });
  const awayNotes = awayChat.items.filter((item) => item.kind === "user" && isAwayMessageId(item.messageId));
  check(
    "away: the routine's command card was declined at its deadline and the run got the one note",
    awayNotes.length === 1 && awayNotes[0]!.kind === "user" && awayNotes[0]!.text === AWAY_REDIRECT_TEXT && awayChat.requests.some((request) => request.decision === "decline"),
    { notes: awayNotes.length, requests: awayChat.requests.map((request) => [request.kind, request.decision]) },
  );
  const awayOutcome = routineRunOutcomes(awayChat).get(cleanup.id);
  check("away: the routine's outcome names it", awayOutcome?.declinedAway === "Declined while you were away: run `rm -rf build` (command)", awayOutcome?.declinedAway);
  // In the chat its line says who declined it, not the owner's "Denied" (QA design note; closers.mjs through …/rules/closers).
  const awayLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  const awaySteps = path.join(scratch, "away-steps.json");
  fs.writeFileSync(
    awaySteps,
    JSON.stringify([
      { goto: awayLink },
      { waitFor: "[data-testid=app-shell]" },
      { sleep: 1_500 },
      { goto: `http://127.0.0.1:${values["web-port"]}/bots/${slug}` },
      { waitFor: "[data-testid=outcome-line]" },
      { sleep: 3_000 },
      { eval: "JSON.stringify([...document.querySelectorAll('[data-testid=outcome-line]')].map((line) => line.textContent.replace(/\\s+/g, ' ').trim()))" },
      { screenshot: path.join(path.resolve(values.out!), "away-declined-light.png") },
    ]),
    { mode: 0o600 },
  );
  let awayReport: { readonly evals?: ReadonlyArray<string>; readonly error?: string } = {};
  try {
    awayReport = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", awaySteps, "--timeout", "45000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  } catch (error) {
    awayReport = JSON.parse((error as { stdout?: string }).stdout ?? "{}");
  } finally {
    fs.rmSync(awaySteps, { force: true });
  }
  const awayLines = JSON.parse(awayReport.evals?.at(-1) ?? "[]") as Array<string>;
  check("away: the chat says \"Declined while you were away\", not \"Denied\"", awayLines.some((line) => line.startsWith("Declined while you were away")), { lines: awayLines, error: awayReport.error });

  // ---- 6. the terminal: status --bots and answer (botsCli.mjs, the openbots skill pack) ---------
  type Digest = { bots: Array<{ slug: string; health: string; runsToday: { cap: number } | null; routines: Array<{ title: string }>; waiting: { cards: Array<{ requestId: string; label: string; kind: string; target: { kind: string; text: string; cut: boolean } | null }> } }> };
  const digestNow = () => JSON.parse(openbots("status", "--bots", "--json")) as Digest;
  const first = digestNow().bots.find((bot) => bot.slug === slug);
  check("terminal: status --bots names the Bot, its routines and today's cap", first !== undefined && first.runsToday?.cap === 26 && first.routines.some((routine) => routine.title === "Nightly clean-up"), first);
  await withT3Script(t3(), (client) => client.send(threadId, script([{ run: "./deploy.sh --dry-run", ask: true }])));
  const card = await waitUntil("the owner's card in the digest", async () => digestNow().bots.find((bot) => bot.slug === slug)?.waiting.cards.find((entry) => entry.kind === "approval") ?? null);
  check("terminal: the owner's command card is in the digest with its words", typeof card.requestId === "string" && card.label.length > 0, card);
  // The scripts' sessions live now (`answer` mints one, label openbots-scripts, and must revoke it).
  const liveActionSessions = () => {
    const layout = resolveLayout({ dev: true, env: { ...process.env, OPEN_BOTS_DEV_DIR: scratch } });
    const t3cli = resolveT3(layout);
    const raw = execFileSync(t3cli.command, ["auth", "session", "list", "--json", "--base-dir", layout.t3Home], { cwd: layout.t3Home, encoding: "utf8", env: { ...t3cli.env, T3CODE_TELEMETRY_ENABLED: "false" } });
    const listed = JSON.parse(raw.slice(raw.search(/[[{]/))) as unknown;
    const sessions = (Array.isArray(listed) ? listed : ((listed as { sessions?: Array<unknown> }).sessions ?? [])) as Array<{ client?: { label?: string }; revokedAt?: string | null; expiresAt?: string | null }>;
    return sessions.filter((entry) => entry.client?.label === "openbots-scripts" && !entry.revokedAt && (!entry.expiresAt || Date.parse(entry.expiresAt) > Date.now())).length;
  };
  const sessionsBefore = liveActionSessions();
  const refused = openbotsTry("answer", card.requestId, "--decision", "allow");
  check("terminal: allow without --user-approved sends nothing (NEEDS_USER_APPROVAL)", refused.status === 1 && / \(NEEDS_USER_APPROVAL\)$/m.test(refused.stderr) && refused.stdout === "", refused.stderr);
  const still = digestNow().bots.find((bot) => bot.slug === slug)?.waiting.cards.some((entry) => entry.requestId === card.requestId);
  check("terminal: the card still waits after the refusal", still === true);
  const declined = openbotsTry("answer", card.requestId, "--decision", "decline");
  check("terminal: decline answers it", declined.status === 0, declined.stderr);
  // QA design note "terminal allow is blind": the card names what it would allow, and answer says it before it acts.
  check("terminal: the digest's card shows its target (the command, files or app action)", card.target !== null && card.target.text.length > 0, card.target);
  check("terminal: answer prints the target before it acts", card.target !== null && declined.stdout.includes(`declining: `) && declined.stdout.includes(card.target.text.split("\n")[0]!), declined.stdout);
  check("terminal: answer's short session is revoked (no new live one)", liveActionSessions() === sessionsBefore, { before: sessionsBefore, after: liveActionSessions() });
  const closed = await waitUntil("the declined card", async () => {
    const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
    return chat.requests.find((request) => request.id === card.requestId && request.decision === "decline") ?? null;
  });
  check("terminal: the server says declined", closed.decision === "decline", closed);
  // Allow once with the owner's yes (--user-approved): sent, and it says what it allowed first.
  await withT3Script(t3(), (client) => client.send(threadId, script([{ run: "./deploy.sh --env prod", ask: true }])));
  const second = await waitUntil("the second card in the digest", async () => digestNow().bots.find((bot) => bot.slug === slug)?.waiting.cards.find((entry) => entry.kind === "approval" && entry.requestId !== card.requestId) ?? null);
  // The owner sees the preview (the exact target, its hash), says yes to THAT, and the send passes the hash back.
  const preview = JSON.parse(openbots("answer", second.requestId, "--preview", "--json")) as { expect: string; allowable: boolean; target: { text: string } | null };
  check("terminal: --preview shows the exact target and its hash, and sends nothing", preview.allowable === true && preview.target?.text === second.target?.text && /^[0-9a-f]{16}$/.test(preview.expect) && digestNow().bots.find((bot) => bot.slug === slug)?.waiting.cards.some((entry) => entry.requestId === second.requestId) === true, preview);
  // The agent's flag alone, with no terminal to type on: nothing is sent (the owner types the yes).
  const untyped = openbotsTry("answer", second.requestId, "--decision", "allow", "--user-approved", "--expect", preview.expect);
  check("terminal: allow with no terminal to type on sends nothing (REFUSED)", untyped.status === 1 && / \(REFUSED\)$/m.test(untyped.stderr) && untyped.stdout === "", untyped.stderr);
  const allowed = openbotsAtTerminal("allow\n", "answer", second.requestId, "--decision", "allow", "--user-approved", "--expect", preview.expect);
  check("terminal: allow with --user-approved, typed at the terminal, allows once after printing its target", allowed.status === 0 && second.target !== null && allowed.stdout.indexOf(second.target.text.split("\n")[0]!) < allowed.stdout.indexOf("allowed once"), { stdout: allowed.stdout, stderr: allowed.stderr });
  const accepted = await waitUntil("the allowed card", async () => {
    const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
    return chat.requests.find((request) => request.id === second.requestId && request.decision === "accept") ?? null;
  });
  check("terminal: the server says allowed", accepted.decision === "accept", accepted);
  // A card with the agent's own words for the step and no command line (the fake agent's /approve): never allowed from here.
  await waitUntil("the allowed run's end", async () => ((await withT3Script(t3(), (client) => client.threadChat(threadId))).activity.working === false ? true : null));
  await withT3Script(t3(), (client) => client.send(threadId, "/approve run the deploy"));
  const blind = await waitUntil("the blind card in the digest", async () => digestNow().bots.find((bot) => bot.slug === slug)?.waiting.cards.find((entry) => entry.kind === "approval" && entry.requestId !== card.requestId && entry.requestId !== second.requestId) ?? null);
  const blindPreview = JSON.parse(openbots("answer", blind.requestId, "--preview", "--json")) as { expect: string; allowable: boolean };
  const blindAllow = openbotsTry("answer", blind.requestId, "--decision", "allow", "--user-approved", "--expect", blindPreview.expect);
  check("terminal: a card with no command line is never allowed from the terminal (REFUSED, nothing sent)", blind.target?.kind === "request" && blindPreview.allowable === false && blindAllow.status === 1 && / \(REFUSED\)$/m.test(blindAllow.stderr) && digestNow().bots.find((bot) => bot.slug === slug)?.waiting.cards.some((entry) => entry.requestId === blind.requestId) === true, { target: blind.target, stderr: blindAllow.stderr });
  openbotsTry("answer", blind.requestId, "--decision", "decline");
  process.stdout.write(`screenshots in ${out}\n`);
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
process.stdout.write(`${JSON.stringify({ checks: checks.length, failed })}\n`);
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
