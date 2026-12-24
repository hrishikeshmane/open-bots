#!/usr/bin/env node
// Automatic work behind a card nobody has answered (qa-fresh Q-04, Q-21), end to end on a PRIVATE
// throwaway stack (this checkout's launcher, a scratch state dir, the server on --t3-port, its
// launcher API on --control-port, this checkout's built web app on --web-port; never 3773/3774 or
// the shared 4773/4779/5174) with this checkout's fake agent (no model call):
//   1. Chief of Staff's home chat waits on a question card, unanswered (its run stays open, the
//      card waits on the owner). New Bots no longer ask anything when they are made (their chat
//      opens on OpenBots' own hello, bots/intro.ts introHello), so the card is a scripted question
//      the fake agent asks, as any Bot may ask one in the middle of its work;
//   2. its routine's Run now, from the routine dialog: the note never says "Ran", the fire waits in
//      the chat behind the card, the queue strip says it waits for your answer (never "after the
//      current reply"), the row's marker is Needs you (never Running), and the dialog's last-run
//      line never says "Ran";
//   3. a handoff from Research Analyst to Chief of Staff, sent with one tap: it starts in a chat of
//      its own within 10 s (never "Chief of Staff is busy; it's next"), and the questions still wait;
//   4. answering the questions lets the routine's fire run: then "Ran once".
// Screenshots at 1440x900, light, in --out.
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   node scripts/qa/work-behind-card-e2e.ts [--t3-port 5255 --control-port 5256 --web-port 5257] [--out /tmp/wbc-shots] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import type { HandoffRecord } from "../../packages/bot-kit/src/handoffs/record.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "5255" },
    "control-port": { type: "string", default: "5256" },
    "web-port": { type: "string", default: "5257" },
    out: { type: "string", default: path.join(os.tmpdir(), "wbc-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "wbc-e2e-state-")));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const web = `http://127.0.0.1:${values["web-port"]}`;
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}\n`);
};
const FAKE = { instanceId: "fake", model: "default" };
const COS = "chief-of-staff";
const RA = "research-analyst";
const script = (steps: ReadonlyArray<unknown>) => `/script ${JSON.stringify({ steps })}`;
// A Bot's question card, left unanswered: the old intro's two questions, asked by a scripted turn.
const QUESTIONS = {
  question: "A few quick questions so I can do this well.",
  fields: [
    { id: "updates", title: "Updates", description: "How do you like updates?", options: ["Short bullets", "A short paragraph", "Only when it needs me"] },
    { id: "hours", title: "Hours", description: "When should I reach you?", options: ["Weekdays 9–5", "Mornings", "Any time"] },
  ],
};

async function waitUntil<A>(what: string, probe: () => Promise<A | null | undefined | false>, timeoutMs = 60_000, everyMs = 500): Promise<A> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await sleep(everyMs);
  }
  throw new Error(`timed out: ${what}`);
}

function browse(name: string, steps: ReadonlyArray<unknown>): ReadonlyArray<Record<string, unknown>> {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const file = path.join(scratch, `${name}-steps.json`);
  fs.writeFileSync(file, JSON.stringify([{ viewport: [1440, 900] }, { goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1_500 }, { eval: "localStorage.setItem('openbots:details-open', 'true'), 'noop'" }, ...steps]), { mode: 0o600 });
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string };
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "60000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  } catch (error) {
    report = JSON.parse((error as { stdout?: string }).stdout ?? "{}");
  } finally {
    fs.rmSync(file, { force: true });
  }
  check(`${name}: the browser run finished`, !report.error, report.error);
  return (report.evals ?? []).filter((value) => value !== "noop").map((value) => JSON.parse(value) as Record<string, unknown>);
}

let exitCode = 0;
try {
  process.stdout.write(`private stack: T3 :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})\n`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = () => {
    if (cached === null || Date.now() - cached.at > 10 * 60_000) {
      const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
      cached = { token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
    }
    return { url: t3Url, token: cached.token };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  // ---- the two Bots -------------------------------------------------------------------------------
  const homes: Record<string, string> = {};
  const projects: Record<string, string> = {};
  for (const [slug, name, color] of [
    [COS, "Chief of Staff", "#7c6cf2"],
    [RA, "Research Analyst", "#2f9e8f"],
  ] as const) {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: name, avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa work-behind-card" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    homes[slug] = threadId;
    projects[slug] = projectId;
  }
  await control.ensureBotsProvider();
  const settingsFile = path.join(scratch, "control", "handoffs", "settings.json");
  for (let tries = 0; tries < 60 && !fs.existsSync(settingsFile); tries += 1) await sleep(500);
  await sleep(1_200);

  // ---- 1. the questions, unanswered ---------------------------------------------------------------
  await withT3Script(t3(), (client) => client.send(homes[COS]!, script([{ say: "Hi, I'm your Chief of Staff." }, QUESTIONS])));
  const asking = await waitUntil("the question card", async () => {
    const chat = await withT3Script(t3(), (client) => client.threadChat(homes[COS]!));
    return chat.pending.questions[0] ?? null;
  });
  check("1: Chief of Staff's chat waits on its questions (its run open)", asking.live === true);

  // ---- 2. Run now behind the card -----------------------------------------------------------------
  const routine = await withT3Script(t3(), (client) => client.upsertScheduledTask({ title: "Daily plan", prompt: script([{ say: "Here's today's plan." }]), enabled: true, schedule: { type: "daily", timeOfDay: "07:30" }, projectId: projects[COS] as never, threadId: homes[COS] as never, model: FAKE }));
  const PANE = "[data-testid=details-pane]";
  const ROW = `${PANE} [data-testid=routine-row][data-routine-id="${routine.id}"]`;
  const read = `JSON.stringify({
    note: document.querySelector('${PANE} [data-testid=routines-note]')?.textContent ?? null,
    tray: document.querySelector('[data-testid=queue-tray]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    marker: document.querySelector('${ROW}')?.dataset.marker ?? null,
    label: document.querySelector('${ROW} [data-testid=routine-marker]')?.textContent ?? null,
  })`;
  const [noted, afterRun, dialog] = browse("run-now", [
    { goto: `${web}/bots/${COS}` },
    { waitFor: "[data-testid=question-card], [data-testid=decisions-dock]" },
    { waitFor: ROW },
    { sleep: 800 },
    { click: ROW },
    { waitFor: "[data-testid=routine-run]" },
    { click: "[data-testid=routine-run]" },
    { waitFor: `${PANE} [data-testid=routines-note]` },
    { eval: `JSON.stringify({ note: document.querySelector('${PANE} [data-testid=routines-note]')?.textContent ?? null })` },
    { waitFor: "[data-testid=queue-tray]" },
    { sleep: 4_000 },
    { eval: read },
    { screenshot: path.join(out, "run-now-behind-card-1440-light.png") },
    { click: ROW },
    { waitFor: "[data-testid=routine-status]" },
    { sleep: 600 },
    { eval: "JSON.stringify({ status: document.querySelector('[data-testid=routine-status]')?.textContent ?? null })" },
    { screenshot: path.join(out, "routine-dialog-behind-card-1440-light.png") },
  ]);
  const chatAfter = await withT3Script(t3(), (client) => client.threadChat(homes[COS]!));
  const fired = chatAfter.runs.find((run) => run.scheduledTaskId === routine.id) ?? null;
  check("2: Run now's fire waits in the chat behind the card (T3 queued it)", fired !== null && ["queued", "preparing"].includes(fired.status) && chatAfter.pending.questions.length > 0, fired);
  check("2: Run now's note never says it ran", typeof noted?.note === "string" && !/\bRan\b/.test(noted.note as string), noted?.note);
  check("2: the queue strip says the routine waits for your answer", typeof afterRun?.tray === "string" && /waits for your answer/.test(afterRun.tray as string) && !/current reply/.test(afterRun.tray as string), afterRun?.tray);
  check("2: the routine's row says Needs you, never Running", afterRun?.marker === "needs-you" && afterRun.label !== "Running", afterRun);
  check("2: the routine's dialog never says Ran for the queued run", typeof dialog?.status === "string" && !/Ran (once|\d)/.test(dialog.status as string), dialog?.status);

  // ---- 3. a handoff to Chief of Staff -------------------------------------------------------------
  const block = { to: COS, task: "Put the Lisbon trip on next week's plan.", reply: true };
  await withT3Script(t3(), (client) => client.send(homes[RA]!, script([{ say: `Asking Chief of Staff.\n\n\`\`\`openbots-handoff\n${JSON.stringify(block)}\n\`\`\`` }])));
  const records = async (): Promise<ReadonlyArray<HandoffRecord>> => {
    const list = await control.handoffs.list(RA);
    return list.ok ? list.value.records : [];
  };
  const card = await waitUntil("the handoff card", async () => (await records()).find((record) => record.state === "awaiting-owner") ?? null);
  const sent = await control.handoffs.send(card.id);
  check("3: Send once is accepted", sent.ok, sent.ok ? undefined : sent.error);
  const tapped = Date.now();
  let started: HandoffRecord | null = null;
  let last: HandoffRecord | null = null;
  while (Date.now() - tapped < 10_000) {
    last = (await records()).find((record) => record.id === card.id) ?? null;
    if (last !== null && last.state !== "queued") {
      started = last;
      break;
    }
    await sleep(400);
  }
  check("3: the handoff starts within 10 s, in a chat of its own", started !== null && started.state === "working" && started.delivery?.threadId !== homes[COS], { state: last?.state, busySince: last?.busySince ?? null, ms: Date.now() - tapped });
  check("3: it was never called busy", (started ?? last)?.busySince == null, (started ?? last)?.busySince);
  const stillAsking = await withT3Script(t3(), (client) => client.threadChat(homes[COS]!));
  check("3: the questions still wait for you", stillAsking.pending.questions.length > 0);

  // ---- 4. answer the questions: the routine runs --------------------------------------------------
  await withT3Script(t3(), (client) => client.answer(homes[COS]!, asking.requestId, { updates: "Short bullets", hours: "Mornings" }));
  const ran = await waitUntil(
    "the routine's run after the answer",
    async () => {
      const chat = await withT3Script(t3(), (client) => client.threadChat(homes[COS]!));
      return chat.runs.find((run) => run.scheduledTaskId === routine.id && run.status === "completed") ?? null;
    },
    90_000,
  );
  check("4: once answered, the routine's fire runs", ran !== null);
  const [finished] = browse("after-answer", [
    { goto: `${web}/bots/${COS}` },
    { waitFor: ROW },
    { sleep: 1_500 },
    { click: ROW },
    { waitFor: "[data-testid=routine-status]" },
    { sleep: 600 },
    { eval: "JSON.stringify({ status: document.querySelector('[data-testid=routine-status]')?.textContent ?? null })" },
  ]);
  check("4: then the dialog says Ran once", typeof finished?.status === "string" && /Ran once/.test(finished.status as string), finished?.status);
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
