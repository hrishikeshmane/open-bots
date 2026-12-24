#!/usr/bin/env node
// A Claude Bot's routine falls due while its sign-in has ended, end to end on the REAL Claude Code
// against a loopback stub model (fixtures/claude-stub-stack.ts: a network namespace of its own,
// signed in through the app's own Connect Claude with a made-up code, never a real account):
//   due      the routine runs once and fails on the refused sign-in (never skipped silently,
//            never retried by itself); its chat shows the sign-in card; the sidebar says so, and
//            Tasks lists it under Needs you, naming the routine, with the card's Sign in and
//            Open to try again (the chat, where the card's Try again is);
//   again    signed in again (the launcher's own sign-in, what the app's Connect Claude calls):
//            nothing runs by itself;
//   retry    the card's Try again runs the ROUTINE again, once (its own prompt, as the routine),
//            and does not send the person's earlier message again; the old card keeps its words
//            and drops its buttons, and Tasks no longer lists it.
// Pictures at 1440 light and 390 dark in --shots.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/claude-routine-signed-out-e2e.ts --t3-port 4898 --control-port 4899 --web-port 4900 [--claude <native Claude Code>] [--state <dir>] [--shots <dir>]
import "../lib/privateHome.mjs";

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { botRecord, connectFirstBot, enterStubStack, errorCards, removeRoot, serverToken, sleep, startStubStack, textIn, until, VIEWS, writeInChat } from "./fixtures/claude-stub-stack.ts";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4898" },
    "control-port": { type: "string", default: "4899" },
    "web-port": { type: "string", default: "4900" },
    claude: { type: "string" },
    state: { type: "string" },
    shots: { type: "string", default: path.join(os.tmpdir(), "claude-routine-signed-out-shots") },
  },
});
const { sealed, native } = enterStubStack(self, values.claude);
const say = (text: string) => process.stdout.write(`${text}\n`);
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 1200)}`}`);
};
const shots = path.resolve(values.shots!);
fs.mkdirSync(shots, { recursive: true });
const root = values.state === undefined ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "claude-routine-"))) : path.resolve(values.state!);
say(`Claude Code ${native.version}; namespace: loopback only, resolvers masked ${JSON.stringify(sealed.resolvers)}, covered ${JSON.stringify(sealed.covered)}`);

const QUESTION = "What is on my calendar today?";
const ROUTINE_PROMPT = "Look at what came in today and tell me what needs me.";
const stack = await startStubStack({ repo, root, ports: { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! }, native: native.path });
try {
  const page = await stack.open(VIEWS.wide);
  for (const line of await connectFirstBot(stack, page)) say(`     ${line}`);
  const slug = (await page.evaluate("location.pathname.split('/')[2]")) as string;
  const bot = botRecord(stack, slug);
  const t3 = serverToken(stack);
  const chatNow = () => withT3Script(t3, (client) => client.threadChat(bot.homeThreadId)) as Promise<ThreadChatView>;
  const askedQuestion = async () => (await chatNow()).items.filter((item) => item.kind === "user" && !item.scheduledTaskId && item.text.startsWith(QUESTION)).length;

  // The person's own question first, answered while signed in.
  check("setup: the person's question sends", await writeInChat(page, QUESTION));
  check("setup: Claude Code answers it through the stub", await until(async () => (await textIn(page, "[data-testid=chat-feed]")).includes("Hello from the stub model."), 120_000));

  // due: the sign-in ends; a routine falls due a minute or two later.
  stack.stub.revoke();
  const at = new Date(Date.now() + 75_000);
  const timeOfDay = `${String(at.getUTCHours()).padStart(2, "0")}:${String(at.getUTCMinutes()).padStart(2, "0")}`;
  const zone = await stack.control.routineClock();
  check("setup: the server's clock is UTC (the routine's time is written in it)", zone.ok && zone.value.serverTimeZone === "UTC", zone.ok ? zone.value.serverTimeZone : zone.error);
  const routine = await withT3Script(t3, (client) =>
    client.upsertScheduledTask({ title: "Inbox check", prompt: ROUTINE_PROMPT, enabled: true, schedule: { type: "daily", timeOfDay }, projectId: bot.projectId as never, threadId: bot.homeThreadId as never, model: { instanceId: bot.providerInstanceId, model: bot.model } as never }),
  );
  const rowOf = async () => (await withT3Script(t3, (client) => client.listScheduledTasks)).find((task) => task.id === routine.id);
  const fell = await until(async () => (await rowOf())?.lastRunStatus === "failed", 240_000);
  const row = await rowOf();
  check("due: the routine ran once and failed on the ended sign-in (not skipped, not queued)", fell && row?.runCount === 1, { status: row?.lastRunStatus, runs: row?.runCount, next: row?.nextRunAt });
  check("due: Claude Code's requests were refused (401), none answered", stack.stub.log.some((entry) => entry.why === "revoked") && !stack.stub.log.some((entry) => entry.answer === 200 && entry.at > at.toISOString()), stack.stub.log.slice(-4));
  await page.goto(`${stack.web}/bots/${slug}`);
  await page.waitFor("[data-testid=error-card]", { timeout: 60_000 });
  await sleep(1500);
  const cards = await errorCards(page);
  say(`     the chat's cards: ${JSON.stringify(cards)}`);
  check("due: the routine's chat says to sign in again, with Try again", cards.at(-1)?.action === "sign-in" && (cards.at(-1)?.buttons.some((button) => button.testid === "error-retry") ?? false), cards.at(-1));
  // The row follows the chat's own state a moment after a page load ("Working…" until it has read it).
  await until(async () => (await textIn(page, "nav")).includes("Sign in to Claude again"), 30_000);
  const side = (await textIn(page, "nav")).replace(/\n+/g, " | ");
  say(`     sidebar: ${side}`);
  check("due: the sidebar's row says to sign in again", side.includes("Sign in to Claude again"), side);
  await page.screenshot(path.join(shots, "01-routine-refused-1440-light.png"));
  const phone = await stack.open(VIEWS.phone);
  await phone.goto(`${stack.web}/bots/${slug}`);
  await phone.waitFor("[data-testid=error-card]", { timeout: 60_000 });
  await sleep(1200);
  await phone.screenshot(path.join(shots, "02-routine-refused-390-dark.png"));
  await page.goto(`${stack.web}/tasks`);
  await sleep(3000);
  const tasks = (await textIn(page, "main")).replace(/\n+/g, " | ");
  say(`     Tasks: ${tasks}`);
  // A run that failed on the sign-in needs the person: under Needs you, naming the routine, with the card's Sign in and the way to its Try again.
  const signedOutRow = (await page.evaluate("(() => { const row = document.querySelector('[data-testid=task-row][data-kind=signed-out]'); return row ? { line: row.querySelector('[data-testid=task-line]')?.textContent ?? '', signIn: !!row.querySelector('[data-testid=task-sign-in]'), retry: row.querySelector('[data-testid=task-retry]')?.textContent ?? null } : null; })()")) as { line: string; signIn: boolean; retry: string | null } | null;
  check("due: Tasks lists the run under Needs you, naming the routine, with its Sign in and Open to try again (never \"Nothing needs you\")", signedOutRow?.line === "Inbox check couldn't run: sign in to Claude again." && signedOutRow.signIn && signedOutRow.retry === "Open to try again" && !tasks.includes("Nothing needs you"), { row: signedOutRow, tasks });
  await page.screenshot(path.join(shots, "03-tasks-1440-light.png"));
  const phoneTasks = await stack.open(VIEWS.phone);
  await phoneTasks.goto(`${stack.web}/tasks`);
  await sleep(3000);
  await phoneTasks.screenshot(path.join(shots, "03-tasks-390-dark.png"));
  await page.evaluate("document.querySelector('[data-testid=task-sign-in]').click(), 'noop'");
  const landed = await until(async () => (await page.evaluate("location.pathname + location.search + location.hash")) === "/settings?row=claude#usage", 10_000);
  check("due: its Sign in lands where the chat card's does (the Claude row in Settings)", landed, await page.evaluate("location.pathname + location.search + location.hash"));

  // again: signed in again; nothing runs by itself.
  const started = await stack.control.claudeSetup.signIn();
  await until(async () => (await stack.control.claudeSetup.get()).ok, 5_000);
  await sleep(1000);
  const coded = await stack.control.claudeSetup.code(`qa-good-again-${Date.now()}`);
  const connected = await until(async () => {
    const setup = await stack.control.claudeSetup.get();
    return setup.ok && setup.value.signIn.phase === "connected";
  }, 30_000);
  check("again: signed in again (the launcher's own sign-in, a new made-up token)", started.ok && coded.ok && connected);
  const before = stack.stub.log.length;
  await sleep(60_000);
  check("again: nothing ran by itself in the minute after signing in (never twice)", stack.stub.log.length === before && (await rowOf())?.runCount === 1, stack.stub.log.slice(before));

  // retry: Try again runs the routine, once, and never the person's question again.
  await page.goto(`${stack.web}/bots/${slug}`);
  await page.waitFor("[data-testid=error-card] [data-testid=error-retry]:not([disabled])", { timeout: 60_000 });
  const questionBefore = await askedQuestion();
  const turnsBefore = stack.stub.turns.length;
  await page.evaluate("[...document.querySelectorAll('[data-testid=error-card]')].at(-1).querySelector('[data-testid=error-retry]').click(), 'noop'");
  const reran = await until(async () => (await rowOf())?.lastRunStatus === "succeeded", 120_000);
  await sleep(4000);
  const after = await rowOf();
  const turns = stack.stub.turns.slice(turnsBefore);
  say(`     after Try again: routine ${after?.lastRunStatus}, runs ${after?.runCount}; model turns ${JSON.stringify(turns.map((turn) => turn.prompt.slice(-160)))}`);
  check("retry: Try again ran the routine again, once, and it answered", reran && after?.runCount === 2 && turns.length === 1 && turns[0]!.prompt.includes(ROUTINE_PROMPT), { status: after?.lastRunStatus, runs: after?.runCount, turns: turns.length });
  check("retry: the person's earlier question was not sent again", (await askedQuestion()) === questionBefore, { before: questionBefore, after: await askedQuestion() });
  // The old card is history now: its words stay, its Try again and Sign in go.
  // (Details, the card's own disclosure of the provider's words, stays.)
  const actionsOf = (card: { buttons: Array<{ testid: string | null }> }) => card.buttons.filter((button) => button.testid === "error-retry" || button.testid === "error-sign-in");
  await until(async () => (await errorCards(page)).every((card) => actionsOf(card).length === 0), 15_000);
  const old = await errorCards(page);
  check("retry: the old card keeps its words and drops Try again and Sign in", old.length > 0 && old.every((card) => actionsOf(card).length === 0 && card.text.includes("Sign in to Claude again")), old);
  await page.screenshot(path.join(shots, "04-after-try-again-1440-light.png"));
  await page.goto(`${stack.web}/tasks`);
  await sleep(3000);
  const tasksAfter = (await textIn(page, "main")).replace(/\n+/g, " | ");
  check("retry: Tasks no longer lists it under Needs you (a later run answered)", !tasksAfter.includes("Sign in to Claude again") && (await page.evaluate("!document.querySelector('[data-testid=task-row][data-kind=signed-out]')")) === true, tasksAfter);
  check("nothing but the stub's two routes was asked for", stack.stub.unknown.length === 0, stack.stub.unknown);
  say(`     stub model requests: ${stack.stub.log.length} (POST /v1/messages and count_tokens only; the namespace has no other network)`);
} catch (error) {
  check("the run finished", false, String(error instanceof Error ? error.stack : error));
} finally {
  await stack.stop();
  if (values.state === undefined) removeRoot(root);
}
say(failed === 0 ? "PASS" : `FAIL (${failed})`);
process.exit(failed === 0 ? 0 : 1);
