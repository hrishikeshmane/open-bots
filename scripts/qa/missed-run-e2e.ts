#!/usr/bin/env node
// A real missed routine run, end to end. T3 skips a fixed-time run that is more than 10 minutes
// late (Schedule.ts MISSED_FIXED_TIME_GRACE_MS; ScheduledTaskService.rescheduleMissedRun moves
// next_run_at, logs "Skipping schedule task run" with reason "missed", and stamps the row's last
// run failed: "Missed a scheduled run because the server was not running at that time."), which
// needs a scheduler that was not running at the slot. The shared server (:4773) must never be stopped, so this run starts a
// PRIVATE, throwaway one (this checkout's launcher, a scratch state dir, T3 on --t3-port, its
// control API on --control-port, this checkout's built web app on --web-port, the fake provider) and:
//
//   1. makes Bot `hr-missed` there (folder, bot.json, pinned home thread, BotState) with a
//      routine at the next minute + 2 on the server's clock, every day;
//   2. stops the private server before the slot and starts it again 10.5 minutes after it;
//   3. checks that T3 skipped it (next run moved a day, nothing ran, the log line, the failed stamp)
//      and that bot-kit `missedRun` finds exactly that slot on the row T3 left;
//   4. in headless Chrome (the production build the launcher serves on --web-port): the row's "Missed …" marker
//      and the "missed · Run now" line, screenshots desktop and phone in light and dark, then
//      Run now (the marker clears);
//   5. stops the private server and deletes its state.
//
//   node scripts/qa/missed-run-e2e.ts --web-port 5191 [--t3-port 4797 --control-port 4798] --out /tmp/hr-missed-shots
//
// About 14 minutes, mostly waiting for T3's grace to pass.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { sinceAt } from "../../packages/bot-kit/src/routines/markers.ts";
import { missedRun } from "../../packages/bot-kit/src/routines/timing.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5191" },
    "t3-port": { type: "string", default: "4797" },
    "control-port": { type: "string", default: "4798" },
    out: { type: "string", default: path.join(os.tmpdir(), "hr-missed-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "hr-missed-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const pad = (value: number) => String(value).padStart(2, "0");
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const wallClock = (ms: number) => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms);
  return `${parts.find((part) => part.type === "hour")!.value}:${parts.find((part) => part.type === "minute")!.value}`;
};
const FAKE = { instanceId: "fake", model: "default" };
const startArgs = ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!];

let exitCode = 0;
try {
  say(`private T3 on :${values["t3-port"]} (state ${scratch})`);
  openbots("start", ...startArgs);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const token = () => (JSON.parse(openbots("token", "--json")) as { token: string }).token;
  const t3 = () => ({ url: t3Url, token: token() });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });

  // ---- 1. a Bot and a routine at the next minute + 2 ---------------------------------------
  const slug = "hr-missed";
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Missed Bot", description: "QA Bot for a real missed routine run.", avatar: { shape: "circle", color: "#4b9cf5" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa missed-run" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })), { create: true });
  check("BotState saved", saved.ok, saved.ok ? undefined : saved.error);
  const slotMs = (Math.floor(Date.now() / 60_000) + 3) * 60_000;
  const timeOfDay = wallClock(slotMs);
  const routine = await withT3Script(t3(), (client) =>
    client.upsertScheduledTask({ title: "Morning scan", prompt: `/script ${JSON.stringify({ steps: [{ say: "NO_REPLY" }] })}`, enabled: true, schedule: { type: "daily", timeOfDay }, projectId: projectId as never, threadId: threadId as never, model: FAKE }),
  );
  check("the routine's next run is the slot", Date.parse(routine.nextRunAt ?? "") === slotMs, { nextRunAt: routine.nextRunAt, slot: new Date(slotMs).toISOString() });

  // ---- 2. the server is off at the slot ---------------------------------------------------
  await sleep(Math.max(0, slotMs - Date.now() - 45_000));
  openbots("stop");
  say(`stopped before the ${timeOfDay} slot; starting again 10.5 minutes after it`);
  await sleep(Math.max(0, slotMs + 10.5 * 60_000 - Date.now()));
  openbots("start", ...startArgs);

  // ---- 3. T3 skipped it, and the row says nothing else ------------------------------------
  const deadline = Date.now() + 90_000;
  let row = routine;
  while (Date.now() < deadline) {
    row = (await withT3Script(t3(), (client) => client.listScheduledTasks)).find((candidate) => candidate.id === routine.id) ?? row;
    if (Date.parse(row.nextRunAt ?? "") > slotMs) break;
    await sleep(2_000);
  }
  check("T3 moved the next run past the slot without running it", Date.parse(row.nextRunAt ?? "") === slotMs + 86_400_000 && row.runCount === 0 && row.lastRunAt === null, row);
  // The server's log: "[time] INFO (#pid): Skipping schedule task run", then its fields, one a line.
  const log = fs.readFileSync(path.join(scratch, "logs", "server.log"), "utf8");
  const skips = log.split(/\n(?=\[)/).filter((entry) => entry.includes("Skipping schedule task run") && entry.includes(routine.id));
  check('T3 logged "Skipping schedule task run" for it, reason "missed"', skips.some((entry) => /reason: ['"]missed['"]/.test(entry)), skips);
  // The server records the skip as a failed run with its reason; the app must still say Missed.
  check("T3 stamps the skipped slot as a failed run, saying the server was not running", row.lastRunStatus === "failed" && /server was not running/.test(row.lastRunError ?? ""), { lastRunStatus: row.lastRunStatus, lastRunError: row.lastRunError });
  const detected = missedRun(row, { nowMs: Date.now(), serverTimeZone: zone });
  check("bot-kit missedRun finds that slot on the row T3 left", detected?.dueAt === new Date(slotMs).toISOString() && detected.count === 1, detected);
  check("…and without the server's zone too (offset from the next run)", missedRun(row, { nowMs: Date.now() })?.dueAt === new Date(slotMs).toISOString());
  const limits = await control.botLimits(slug);
  check("the private launcher serves its zone for exact slots", limits.ok && limits.value.timeZone === zone, limits.ok ? limits.value.timeZone : limits.error);

  // ---- 4. the browser ----------------------------------------------------------------------
  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  const shots = (name: string) => [{ screenshot: path.join(out, `${name}-light.png`) }, ...theme(true), { sleep: 400 }, { screenshot: path.join(out, `${name}-dark.png`) }, ...theme(false), { sleep: 300 }];
  const read = "JSON.stringify({ marker: document.querySelector('[data-testid=routine-row]')?.dataset.marker ?? null, label: document.querySelector('[data-testid=routine-marker]')?.textContent ?? null, line: document.querySelector('[data-testid=routine-missed]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null })";
  // Routines are in the Bot panel itself (no More fold): bring them into view.
  const toRoutines = { eval: "(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); [...document.querySelectorAll('[data-testid=details-routines]')].find((section) => section.checkVisibility())?.scrollIntoView({ block: 'start' }); return 'noop'; })()" };
  const steps = [
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    // The desktop Bot panel is closed at rest (simplify-v04 change 1); a stored open opens it.
    { eval: "localStorage.setItem('openbots:details-open', 'true'), 'noop'" },
    { goto: `http://127.0.0.1:${values["web-port"]}/bots/${slug}` },
    { waitFor: "[data-testid=routine-missed]" },
    { sleep: 800 },
    toRoutines,
    { eval: read },
    ...shots("desktop"),
    { viewport: [390, 844] },
    // Load the chat again at 390, as a phone opens it (resized in place with the desktop panel open,
    // headless Chrome can keep the desktop layout), then the header's toggle opens the panel's sheet.
    { goto: `http://127.0.0.1:${values["web-port"]}/bots/${slug}` },
    { waitFor: "[data-testid=app-shell][data-layout=phone]" },
    { sleep: 600 },
    { click: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" },
    { waitFor: "[data-testid=details-drawer] [data-testid=routine-missed]" },
    { sleep: 600 },
    toRoutines,
    ...shots("phone-details"),
    { click: "[data-testid=details-drawer] [data-testid=routine-run-now]" },
    { sleep: 5_000 },
    { eval: read },
  ];
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string } = {};
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "45000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  } catch (error) {
    report = JSON.parse((error as { stdout?: string }).stdout ?? "{}");
  }
  check("the browser run finished", !report.error, report.error);
  const [before, after] = (report.evals ?? []).filter((value) => value !== "noop").map((value) => JSON.parse(value) as Record<string, string | null>);
  // "Missed 9:17 PM" the same day, "Missed yesterday at 11:50 PM" when the run crossed midnight.
  const clock = sinceAt(new Date(slotMs).toISOString(), { nowMs: Date.now(), timeZone: zone, locale: "en-US" });
  check(`the row says "Missed ${clock}"`, before?.marker === "missed" && before.label === `Missed ${clock}`, before);
  // No routine clock record: Catch up on start is off, so the line is the quiet chip.
  check("the missed line offers Run now (quietly: Catch up on start is off)", typeof before?.line === "string" && before.line.includes("Morning scan· Missed") && before.line.includes("Run now"), before?.line);
  check("Run now clears it (the slot is covered)", after?.marker === "today" && after.line === null, after);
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
