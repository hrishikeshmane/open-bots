#!/usr/bin/env node
// The fallback switch end to end (docs/design/fallback.md), on a PRIVATE throwaway stack with the
// fake provider only (no model is called): a Bot on the fake agent whose fallback is a second fake
// instance that answers what the first one fails (`--answers-failures`). For each case, in its own
// chat of the Bot:
//   - each probe cause: usage, network, auth, overloaded switch (the retry answers on the second
//     instance, then the chat is back on the first); a refused model, a failure nothing names, and
//     a named cause after text never switch;
//   - the way back: the next message after a switch runs on the Bot's own model;
//   - the cap: a fourth failure in one chat within the hour stays failed;
//   - a launcher restart in the middle: a switch recorded and not sent when the launcher went
//     down is finished once after it starts, and a second restart sends nothing more;
//   - off: a Bot with no fallback picked never switches;
//   - with --out DIR (needs a built bot-web): the usage chat in headless Chrome shows the message once,
//     one note and no error card; the Bot panel's Fallback row names the backup; a pick and No fallback
//     save BotState.fallback. Shots at 1440 and 390, light and dark, in DIR.
// Each check reads the chat from the server and the launcher's ledger.
//
//   node scripts/qa/fallback-e2e.ts [--state-root DIR] [--t3-port N --control-port N --web-port N] [--keep] [--only usage,cap,…] [--out DIR]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/plan.ts";
import { findTemplate } from "../../packages/bot-kit/src/bots/templates.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { fallbackRetryCommandId, fallbackRetryId } from "../../packages/bot-kit/src/fallback/index.ts";
import { withRoutinesSession, withT3Script } from "../../packages/t3-adapter/src/script.ts";

import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "state-root": { type: "string", default: path.join(devRoot(), "scratch", "fallback-e2e") },
    "t3-port": { type: "string", default: "5195" },
    "control-port": { type: "string", default: "5196" },
    "web-port": { type: "string", default: "5197" },
    keep: { type: "boolean", default: false },
    only: { type: "string" },
    out: { type: "string" },
  },
});
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's`);
const only = values.only ? new Set(values.only.split(",")) : null;
const wanted = (name: string) => only === null || only.has(name);

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const results: Array<boolean> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push(ok);
  say(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 900)}`}`);
};

const root = path.resolve(values["state-root"]!);
fs.mkdirSync(root, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(root, "run-")));
fs.chmodSync(scratch, 0o700);
const state = path.join(scratch, "dev");
fs.mkdirSync(state, { mode: 0o700 });
const env: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key) && key !== "OPEN_BOTS_CACHE_DIR") delete env[key];
Object.assign(env, { OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web });
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const out = values.out ? path.resolve(values.out) : null;
const start = () => openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, ...(out === null ? ["--no-web"] : []));
const t3Url = `http://127.0.0.1:${ports.t3}`;
const t3 = () => {
  const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
  return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
};

const FAKE = { instanceId: "fake", model: "default" };
/** A worktree-style fake id: a Bots instance on a dev launcher (botState.mjs WORKTREE_FAKE_INSTANCE). */
const BACKUP = { instanceId: "fake-wt-fa11bac0", model: "default" };
const LEDGER = path.join(state, "control", "limits", "fallback.json");
/** The worker looks every 5 s; a case waits this long for what it should (or should not) do. */
const SETTLE_MS = 60_000;
const QUIET_MS = 16_000;

type Run = { readonly id: string; readonly status: string; readonly userMessageId: string; readonly instanceId?: string | null };
type Item = { readonly kind: string; readonly runId?: string | null; readonly text?: string | null };
type Chat = { readonly model: { readonly instanceId: string; readonly model: string }; readonly runs: ReadonlyArray<Run>; readonly items: ReadonlyArray<Item> };
type Record_ = { readonly threadId: string; readonly messageId: string; readonly backAt: number | null; readonly cause: string; readonly to: { readonly instanceId: string } };
const chat = async (threadId: string) => (await withRoutinesSession(t3(), (session) => session.threadChat(threadId))) as unknown as Chat;
const ledger = (): ReadonlyArray<Record_> => {
  try {
    return (JSON.parse(fs.readFileSync(LEDGER, "utf8")) as { switches: ReadonlyArray<Record_> }).switches;
  } catch {
    return [];
  }
};
const over = (run: Run) => ["completed", "failed", "interrupted", "cancelled", "rolled_back"].includes(run.status);
async function until<T>(label: string, read: () => Promise<T>, ok: (value: T) => boolean, ms = SETTLE_MS): Promise<T> {
  const deadline = Date.now() + ms;
  let last = await read();
  while (!ok(last) && Date.now() < deadline) {
    await sleep(700);
    last = await read();
  }
  if (!ok(last)) say(`  (timed out after ${ms} ms: ${label})`);
  return last;
}
const brief = (view: Chat) => ({ model: `${view.model.instanceId}/${view.model.model}`, runs: view.runs.map((run) => `${run.status}@${run.instanceId}:${run.userMessageId.slice(0, 18)}`) });

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  close: () => Promise<void>;
};
type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };
let chrome = null as Chrome | null;
let usageChat: string | null = null;
let up = false;
let exitCode = 0;
try {
  say(`private stack: server :${ports.t3}, launcher :${ports.control}; state ${state}`);
  start();
  up = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  const fakeMain = path.join(repo, "packages/fake-agent/src/main.ts");
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: FAKE.instanceId, displayName: "Fake agent", commandPath: process.execPath, commandArgs: [fakeMain, "--resume"] }));
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: BACKUP.instanceId, displayName: "Fake backup", commandPath: process.execPath, commandArgs: [fakeMain, "--resume", "--answers-failures"] }));
  const providers = await until(
    "both fakes ready",
    () => withT3Script(t3(), (client) => client.providers),
    (list) => [FAKE.instanceId, BACKUP.instanceId].every((id) => list.find((provider) => provider.instanceId === id)?.status === "ready"),
    90_000,
  );
  say(`  providers: ${providers.map((provider) => `${provider.instanceId} ${provider.status}/${provider.authStatus}`).join(", ")}`);
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  const seed = async (templateSlug: string, taken: Array<string>) => {
    const template = findTemplate(templateSlug);
    if (!template) throw new Error(`no template ${templateSlug}`);
    const now = new Date().toISOString();
    const plan = planNewBot({ draft: draftFromTemplate(template, { model: FAKE, avatar: template.avatar }), template, context: { root: listing.value.root, taken, now, createdWith: "OpenBots@qa-fallback", driver: "acpRegistry" } });
    const folder = await control.createBotFolder(plan.slug);
    if (!folder.ok) throw new Error(`folder: ${folder.error}`);
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
    for (const [file, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, file, contents));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: FAKE, runtimeMode: "approval-required" }));
    const saved = await control.putBotState(plan.slug, botStateJson(newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks: {}, now, intro: false })), { create: true });
    if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
    return { slug: plan.slug, projectId, homeThreadId: threadId };
  };
  /** Changes the Bot's stored state through the control API (the computer's token, as Settings saves it). */
  const editState = async (slug: string, change: (value: Record<string, unknown>) => Record<string, unknown>) => {
    const bots = await control.listBots();
    if (!bots.ok) throw new Error(bots.error);
    const bot = bots.value.bots.find((entry) => entry.botId === slug);
    if (!bot || !bot.state) throw new Error(`no state for ${slug}`);
    const saved = await control.putBotState(slug, { ...change(bot.state as Record<string, unknown>), updatedAt: new Date().toISOString() }, { ifMatch: bot.revision });
    if (!saved.ok) throw new Error(`state: ${saved.error}`);
  };
  const scout = await seed("research-analyst", []);
  await editState(scout.slug, (value) => ({ ...value, fallback: { kind: "list", models: [BACKUP] } }));
  const plain = await seed("inbox-triage", [scout.slug]);
  say(`seeded: ${scout.slug} (fallback: the backup fake), ${plain.slug} (no fallback)`);

  /** A new chat of the Bot, recorded as one of its own (the state's side chats). */
  const newChat = async (bot: { slug: string; projectId: string }, title: string) => {
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId: bot.projectId, title, model: FAKE, runtimeMode: "full-access" }));
    await editState(bot.slug, (value) => ({ ...value, chatThreadIds: [...((value.chatThreadIds as Array<string> | undefined) ?? []), threadId] }));
    return threadId;
  };
  const send = async (threadId: string, text: string) => String(await withT3Script(t3(), (client) => client.send(threadId, text)));
  const settledAfter = (threadId: string, count: number) => until(`${count} runs over`, () => chat(threadId), (view) => view.runs.length >= count && view.runs.every(over));

  /** Sends `prompt`; returns the failed message id and the chat once its fate is known. */
  const failAndWatch = async (threadId: string, prompt: string, { switches }: { switches: boolean }) => {
    const before = (await chat(threadId)).runs.length;
    const messageId = await send(threadId, prompt);
    await settledAfter(threadId, before + 1);
    const retryId = fallbackRetryId(messageId);
    const view = switches
      ? await until("the retry answered and the chat went back", () => chat(threadId), (current) => current.runs.some((run) => run.userMessageId === retryId && run.status === "completed") && current.model.instanceId === FAKE.instanceId && ledger().some((entry) => entry.messageId === messageId && entry.backAt !== null))
      : (await sleep(QUIET_MS), await chat(threadId));
    return { messageId, retryId, view };
  };

  const causes: ReadonlyArray<readonly [name: string, prompt: string, switches: boolean]> = [
    ["usage", "/fail usage", true],
    ["network", "/fail network", true],
    ["auth", "/fail auth", true],
    ["overloaded", "/fail overloaded", true],
    ["model", "/fail model", false],
    ["plain", "/fail", false],
    ["text-then-usage", `/script ${JSON.stringify({ title: "e2e", steps: [{ say: "Here is half an answer." }, { fail: "Claude AI usage limit reached." }] })}`, false],
  ];
  for (const [name, prompt, switches] of causes) {
    if (!wanted(name) && !wanted("causes")) continue;
    const threadId = await newChat(scout, `fallback ${name}`);
    const { messageId, retryId, view } = await failAndWatch(threadId, prompt, { switches });
    const failed = view.runs.find((run) => run.userMessageId === messageId);
    const retries = view.runs.filter((run) => run.userMessageId === retryId);
    const record = ledger().find((entry) => entry.messageId === messageId);
    say(`  ${name}: ${JSON.stringify(brief(view))}; ledger ${JSON.stringify(record ?? null)}`);
    check(`${name}: the message failed on the Bot's own model`, failed?.status === "failed" && failed.instanceId === FAKE.instanceId, brief(view));
    if (switches) {
      check(`${name}: the backup answered it, once`, retries.length === 1 && retries[0]?.status === "completed" && retries[0]?.instanceId === BACKUP.instanceId, brief(view));
      check(`${name}: the chat is back on its own model, and the ledger says so`, view.model.instanceId === FAKE.instanceId && record?.backAt != null && record.to.instanceId === BACKUP.instanceId, { model: view.model, record });
      if (name === "usage") {
        usageChat = threadId;
        // The way back: the next message runs on the Bot's own model.
        const before = view.runs.length;
        const next = await send(threadId, "And the next one?");
        const after = await settledAfter(threadId, before + 1);
        const run = after.runs.find((entry) => entry.userMessageId === next);
        check("the way back: the next message runs on the Bot's own model", run?.status === "completed" && run.instanceId === FAKE.instanceId, brief(after));
      }
    } else {
      check(`${name}: nothing switched (no retry, no record)`, retries.length === 0 && record === undefined && view.model.instanceId === FAKE.instanceId, { ...brief(view), record });
    }
  }

  if (wanted("cap")) {
    const threadId = await newChat(scout, "fallback cap");
    const outcomes: Array<boolean> = [];
    for (let index = 0; index < 4; index += 1) {
      const { retryId, view } = await failAndWatch(threadId, "/fail usage", { switches: index < 3 });
      outcomes.push(view.runs.some((run) => run.userMessageId === retryId));
    }
    say(`  cap: switched ${JSON.stringify(outcomes)}`);
    check("the cap: three switches in an hour, the fourth failure stays failed", JSON.stringify(outcomes) === "[true,true,true,false]", outcomes);
  }

  if (wanted("off")) {
    const threadId = await newChat(plain, "no fallback");
    const { retryId, view } = await failAndWatch(threadId, "/fail usage", { switches: false });
    check("off: a Bot with no fallback picked never switches", !view.runs.some((run) => run.userMessageId === retryId) && view.model.instanceId === FAKE.instanceId, brief(view));
  }

  if (wanted("restart")) {
    // A failure the worker can't see yet (its chat isn't the Bot's own until the state says so).
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId: scout.projectId, title: "fallback restart", model: FAKE, runtimeMode: "full-access" }));
    const messageId = await send(threadId, "/fail usage");
    await settledAfter(threadId, 1);
    openbots("stop");
    up = false;
    // What a launcher that died between the record and the send leaves: the record, the chat, no retry.
    const stateFile = path.join(state, "bots-state", scout.slug, "state.json");
    const stored = JSON.parse(fs.readFileSync(stateFile, "utf8")) as Record<string, unknown>;
    fs.writeFileSync(stateFile, `${JSON.stringify({ ...stored, chatThreadIds: [...((stored.chatThreadIds as Array<string>) ?? []), threadId] })}\n`, { mode: 0o600 });
    const book = JSON.parse(fs.readFileSync(LEDGER, "utf8")) as { version: 1; switches: Array<unknown> };
    book.switches.push({ botId: scout.slug, threadId, messageId, retryMessageId: fallbackRetryId(messageId), retryCommandId: fallbackRetryCommandId(messageId), from: FAKE, to: BACKUP, reason: "usage-limit", cause: "usage-limit", at: Date.now(), until: null, backAt: null });
    fs.writeFileSync(LEDGER, `${JSON.stringify(book)}\n`, { mode: 0o600 });
    start();
    up = true;
    const view = await until("the cut switch finished", () => chat(threadId), (current) => current.runs.some((run) => run.userMessageId === fallbackRetryId(messageId) && run.status === "completed") && current.model.instanceId === FAKE.instanceId);
    const retries = view.runs.filter((run) => run.userMessageId === fallbackRetryId(messageId));
    say(`  restart: ${JSON.stringify(brief(view))}`);
    check("a restart in the middle: the switch is finished once after the launcher starts", retries.length === 1 && retries[0]?.instanceId === BACKUP.instanceId && view.runs.length === 2, brief(view));
    // A second restart after it is over sends nothing more.
    openbots("restart", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, ...(out === null ? ["--no-web"] : []));
    await sleep(QUIET_MS);
    const again = await chat(threadId);
    check("a second restart sends nothing more (never answered twice)", again.runs.length === 2, brief(again));
    check("the ledger holds one record for the message", ledger().filter((entry) => entry.messageId === messageId).length === 1, ledger());
  }
  if (out !== null && usageChat !== null) {
    fs.mkdirSync(out, { recursive: true });
    const web = `http://127.0.0.1:${ports.web}`;
    chrome = (await launchChrome()) as Chrome;
    const pairLink = () => {
      const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
      if (!link) throw new Error("no pairing link");
      return link;
    };
    const theme = (page: Page, dark: boolean) => page.evaluate(`document.documentElement.classList.toggle('dark', ${dark}), 'ok'`);
    const text = (page: Page, selector: string) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((el) => el.textContent.trim())`) as Promise<Array<string>>;
    // The race (coordinator review): for the wait after a named failure the card offers no Try again,
    // so nothing can be pressed while the switch is due, and the message gets exactly one answer.
    {
      const threadId = await newChat(scout, "fallback race");
      const page = await chrome!.newPage({ width: 1440, height: 900 });
      await page.goto(pairLink());
      await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
      await page.goto(`${web}/bots/${scout.slug}/chats/${threadId}`);
      await page.waitFor("[data-testid=composer-input]", { timeout: 60_000 });
      await sleep(1500);
      // What the page draws, read every frame from before the send. The loop below polls the server and
      // each turn mints a token and opens a session: about one turn per race, so its one look at the page
      // could come before the line was drawn and the loop end before a second (2 misses in 42 runs).
      // Once the line is drawn, every frame after it names the backup: the line, or the note that replaces it.
      await page.evaluate(
        "(() => { const seen = (window.__raceSeen = { frames: 0, asking: 0, unnamed: 0, retry: 0 }); const tick = () => { seen.frames += 1; const text = document.body.innerText; if (text.includes('Asking ')) seen.asking += 1; else if (seen.asking > 0 && !text.includes('answered this one')) seen.unnamed += 1; if (document.querySelector('[data-testid=error-retry]')) seen.retry += 1; requestAnimationFrame(tick); }; requestAnimationFrame(tick); return 'ok'; })()",
      );
      const messageId = await send(threadId, "/fail network");
      const retryId = fallbackRetryId(messageId);
      let offered = 0;
      const deadline = Date.now() + SETTLE_MS;
      let view = await chat(threadId);
      while (Date.now() < deadline && !view.runs.some((run) => run.userMessageId === retryId && over(run))) {
        offered += (await page.evaluate("document.querySelectorAll('[data-testid=error-retry]').length")) as number;
        await sleep(250);
        view = await chat(threadId);
      }
      await sleep(1500);
      view = await chat(threadId);
      const answers = view.runs.filter((run) => run.userMessageId === retryId);
      const seen = JSON.parse((await page.evaluate("JSON.stringify(window.__raceSeen)")) as string) as { frames: number; asking: number; unnamed: number; retry: number };
      check("race: while the switch was due, the card offered no Try again", offered === 0 && seen.retry === 0, { offered, framesWithTryAgain: seen.retry });
      check("race: the chat said which model it was asking", seen.frames > 0 && seen.asking > 0 && seen.unnamed === 0, seen);
      check("race: the message got exactly one answer, from the fallback", answers.length === 1 && answers[0]?.status === "completed" && answers[0]?.instanceId === BACKUP.instanceId, brief(view));
      // A press that comes late (another tab still showing the card) sends Try again's ids: the
      // switch's own. The server keeps one message, though the text differs (the budget line).
      const before = view.runs.length;
      await withT3Script(t3(), (client) => client.send(threadId, "/fail network\n\n[today: 1 run]", { messageId: retryId, commandId: fallbackRetryCommandId(messageId) }));
      await sleep(QUIET_MS);
      const after = await chat(threadId);
      check("race: a late Try again with the switch's ids adds no second answer", after.runs.length === before, brief(after));
      await page.close();
    }
    for (const width of [1440, 390]) {
      const page = await chrome!.newPage({ width, height: width < 768 ? 844 : 900 });
      await page.goto(pairLink());
      await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
      await page.goto(`${web}/bots/${scout.slug}/chats/${usageChat}`);
      await page.waitFor("[data-testid=composer-input]", { timeout: 60_000 });
      await sleep(2500);
      const body = (await page.evaluate("document.querySelector('main')?.innerText ?? document.body.innerText")) as string;
      const notes = body.split("\n").filter((line) => /could not answer \(usage limit\)\. .* answered this one\./.test(line));
      const asked = body.split("\n").filter((line) => line.trim() === "/fail usage").length;
      if (width === 1440) {
        check("browser: the chat shows one note where it switched", notes.length === 1, body.slice(0, 1500));
        check("browser: the message shows once, with no error card", asked === 1 && !body.includes("Usage limit reached") && !/Switched to/.test(body), { asked, body: body.slice(0, 1500) });
        check("browser: the note has no word people must not read", notes.every((line) => !/\bT3\b|\bthread\b|\brun\b/i.test(line)), notes);
      }
      for (const dark of [false, true]) {
        await theme(page, dark);
        await sleep(400);
        await page.screenshot(path.join(out, `chat-${width}-${dark ? "dark" : "light"}.png`));
      }
      // The Bot panel's Fallback row.
      await page.goto(`${web}/bots/${scout.slug}`);
      await page.waitFor("[data-testid=composer-input]", { timeout: 60_000 });
      await sleep(1500);
      if (!((await page.evaluate("!!document.querySelector('[data-testid=bot-panel]')")) as boolean)) await page.evaluate("document.querySelector('[data-testid=chat-pill-toggle]')?.click(), 'ok'");
      await page.waitFor("[data-testid=works-with-fallback]", { timeout: 30_000 });
      await sleep(800);
      const row = await text(page, "[data-testid=works-with-fallback] [data-testid=bot-fallback]");
      if (width === 1440) check("browser: the Bot panel's Fallback row names the picked model", row.length === 1 && row[0] !== "None" && row[0] !== "", row);
      for (const dark of [false, true]) {
        await theme(page, dark);
        await sleep(400);
        await page.screenshot(path.join(out, `panel-${width}-${dark ? "dark" : "light"}.png`));
      }
      if (width === 1440) {
        // Open it: the Bot's own model is not offered; No fallback turns it off and saves.
        await page.evaluate("document.querySelector('[data-testid=works-with-fallback] [data-testid=bot-fallback]').click(), 'ok'");
        await page.waitFor("[data-testid=fallback-none]", { timeout: 10_000 });
        await sleep(600);
        const offered = (await page.evaluate("[...document.querySelectorAll('[data-testid=model-picker-model]')].map((el) => el.dataset.instance + '/' + el.dataset.model)")) as Array<string>;
        check("browser: the picker never offers the Bot's own model", !offered.includes(`${FAKE.instanceId}/${FAKE.model}`) && offered.includes(`${BACKUP.instanceId}/${BACKUP.model}`), offered);
        await page.screenshot(path.join(out, "picker-1440-dark.png"));
        await page.evaluate("document.querySelector('[data-testid=fallback-none]').click(), 'ok'");
        const cleared = await until("the state lost its fallback", async () => (await control.botState(scout.slug)) as { ok: boolean; value?: { fallback?: unknown } }, (read) => read.ok && read.value?.fallback === undefined, 15_000);
        check("browser: No fallback saves None (the key leaves the state)", cleared.ok && cleared.value?.fallback === undefined, cleared);
        await sleep(800);
        const after = await text(page, "[data-testid=works-with-fallback] [data-testid=bot-fallback]");
        check("browser: the row reads None after", after[0] === "None", after);
        // And back: a pick saves a one-model list.
        await page.evaluate("document.querySelector('[data-testid=works-with-fallback] [data-testid=bot-fallback]').click(), 'ok'");
        await page.waitFor("[data-testid=model-picker-model]", { timeout: 10_000 });
        await sleep(400);
        await page.evaluate(`document.querySelector('[data-testid=model-picker-model][data-instance=${JSON.stringify(BACKUP.instanceId)}]').click(), 'ok'`);
        const picked = await until("the state got its fallback back", async () => (await control.botState(scout.slug)) as { ok: boolean; value?: { fallback?: { models?: Array<{ instanceId: string }> } } }, (read) => read.ok && read.value?.fallback?.models?.[0]?.instanceId === BACKUP.instanceId, 15_000);
        check("browser: a pick saves it as the Bot's fallback", picked.ok && picked.value?.fallback?.models?.length === 1, picked);
      }
      await page.close();
    }
  }
} catch (cause) {
  exitCode = 1;
  say(`ERROR ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}`);
} finally {
  chrome?.close();
  if (up && !values.keep) {
    try {
      openbots("stop");
    } catch {
      // already down
    }
  }
  if (!values.keep) removeState(scratch);
}
say(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(exitCode !== 0 || results.some((ok) => !ok) ? 1 : 0);
