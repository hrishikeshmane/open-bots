#!/usr/bin/env node
// A first reply that fails, live (PR #148: the primary Bot's offer waits for a reply that went
// through; apps/bot-web/src/features/chat/primaryOfferPlan.ts `replyFailed`), on a PRIVATE throwaway
// stack (this checkout's launcher, a scratch state dir, its own ports; the shared :4773 and the
// user's 3773/3774 are never touched) with the fake agent (no model call), in headless Chrome
// against this checkout's PRODUCTION build (`node scripts/ws.mjs build @open-bots/bot-web` first).
// The launcher sees none of this host's own CLIs or home (privateStack.mjs `hostFreeEnv`).
//
// OpenBot is the primary Bot with its first run open (the card of jobs shown, nothing written). The
// person writes first in the composer, and the fake agent fails that turn (`/fail`, worded the way a
// provider words a plain failure). Then:
//   - the error card shows, the first run is over (its state says so: the offer may show from here),
//     and the offer does NOT show under the failed reply (watched for 12 s and after a focus);
//   - the person writes again, the reply goes through; while the bring-in offer waits the brief
//     waits too (one offer at a time, D142.1); Not now on it, and the offer shows, after that reply;
//   - after a reload the offer is still there, and the failed reply's card is still above it.
// Screenshots: the failed reply (1440 light), the offer after the reply (1440 light and dark, 390 light).
//
//   node scripts/qa/failed-first-reply-e2e.ts --t3-port 4721 --control-port 4722 --web-port 5121 [--out /tmp/failed-first-reply] [--keep]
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
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { hostFreeEnv } from "../lib/privateStack.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5121" },
    "t3-port": { type: "string", default: "4721" },
    "control-port": { type: "string", default: "4722" },
    out: { type: "string", default: path.join(os.tmpdir(), "failed-first-reply") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "failed-reply-"));
const isolated = hostFreeEnv(scratch);
const env: Record<string, string | undefined> = { ...isolated.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "openbot";
const OFFER = "[data-testid=primary-offer]";

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<boolean>;
  evaluate: (expression: string) => Promise<unknown>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  consoleErrors: Array<string>;
  close: () => Promise<void>;
};
type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };

let chrome: Chrome | null = null;
let running = false;
let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  running = true;
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const admin = t3();
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  // OpenBot, the primary Bot, its first run open: the card of jobs shown, the person hasn't written.
  const workspaceRoot = path.join(listing.value.root, SLUG);
  await control.createBotFolder(SLUG);
  const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "OpenBot", description: "Your first Bot.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa failed first reply" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(admin, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(admin, (client) => client.pinThread(threadId));
  const state = {
    ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>),
    primary: true,
    firstRun: { script: "openbot", step: "bot-name" },
    generated: { "bot.json": integrityOf(botJson) },
  };
  const saved = await control.putBotState(SLUG, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  chrome = (await launchChrome()) as Chrome;
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const page = await chrome.newPage({ width: 1440, height: 900 });
  await page.goto(link);
  await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  await page.goto(`${web}/bots/${SLUG}`);
  await page.waitFor("[data-testid=composer-input]", { timeout: 60_000 });

  const offerFacts = async () =>
    (await page.evaluate(
      `(() => { const node = document.querySelector(${JSON.stringify(OFFER)}); if (!node) return null; const rows = [...document.querySelectorAll('[data-testid=chat-feed] [data-row-key]')]; const at = rows.findIndex((row) => row.contains(node)); const replies = rows.map((row, index) => ({ index, key: row.getAttribute('data-row-key') })).filter((row) => row.key?.startsWith('assistant:')); return { kind: node.getAttribute('data-offer'), row: at, rows: rows.length, lastReplyRow: replies.at(-1)?.index ?? -1, errorRow: rows.findIndex((row) => row.querySelector('[data-testid=error-card]')) }; })()`,
    )) as { kind: string | null; row: number; rows: number; lastReplyRow: number; errorRow: number } | null;
  const write = async (text: string) => {
    // As a person: they type once the composer takes the caret (it is disabled while the chat is
    // getting ready, and focus() on a disabled field does nothing, so the words went nowhere).
    const asked = Date.now();
    let disabledAtFirst: boolean | null = null;
    for (; Date.now() - asked < 30_000; await sleep(100)) {
      const state = (await page.evaluate(`(() => { const input = document.querySelector('[data-testid=composer-input]'); if (!input) return 'missing'; if (input.disabled) return 'disabled'; input.focus(); return document.activeElement === input ? 'focused' : 'unfocused'; })()`)) as string;
      disabledAtFirst ??= state === "disabled";
      if (state === "focused") break;
    }
    say(`composer took the caret after ${Date.now() - asked} ms (disabled at first: ${disabledAtFirst})`);
    await page.send("Input.insertText", { text });
    await sleep(300);
    const typed = await page.evaluate(`(() => { const input = document.querySelector('[data-testid=composer-input]'); return { value: input?.value ?? input?.textContent ?? null, focused: document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null, hasFocus: document.hasFocus() }; })()`);
    // Escape closes the composer's slash menu ("/fail" opens it); the words stay.
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(200);
    const facts = (await page.evaluate(`(() => { const input = document.querySelector('[data-testid=composer-input]'); const button = document.querySelector('[data-testid=composer-send]'); const value = input?.value ?? input?.textContent ?? null; if (!button || button.disabled) return { sent: false, value, button: button ? 'disabled' : 'none' }; button.click(); return { sent: true, value }; })()`)) as { sent: boolean };
    if (!facts.sent) say(`composer: ${JSON.stringify(facts)}; right after typing: ${JSON.stringify(typed)}`);
    return facts.sent;
  };
  const settled = async (count: number, label: string) => {
    for (const started = Date.now(); Date.now() - started < 120_000; await sleep(400)) {
      const view = await withT3Script(admin, (client) => client.thread(threadId));
      if (!view.running && view.messages.filter((message) => message.role === "user").length >= count) return view;
    }
    throw new Error(`${label}: the turn did not end in 2 min`);
  };

  check("before the person writes, no offer (the first run is open)", (await offerFacts()) === null);

  // 1. The person writes first; the fake agent fails the turn.
  check("1. the composer sends the first message", (await write("/fail")) === true);
  // While that reply runs, and until its error card is up: the offer never shows (it waits for a reply that went through).
  let whileRunning: unknown = null;
  for (const started = Date.now(); Date.now() - started < 60_000 && whileRunning === null; await sleep(100)) {
    const facts = await offerFacts();
    if (facts !== null) whileRunning = { ...facts, msAfterSend: Date.now() - started };
    else if ((await page.evaluate("!!document.querySelector('[data-testid=error-card]')")) === true) break;
  }
  check("1. no offer while the first reply runs", whileRunning === null, whileRunning);
  const failed = await settled(1, "the failing first reply");
  say(`first turn: run ${failed.runStatus}`);
  check("1. the first reply failed on the server", failed.runStatus === "failed", failed.runStatus);
  check("1. the error card shows", await page.waitFor("[data-testid=error-card]", { timeout: 30_000 }));
  // The first run is over (the person wrote first): from here the offer is eligible, so only the gate holds it.
  let firstRun: unknown = null;
  for (const started = Date.now(); Date.now() - started < 15_000; await sleep(300)) {
    const read = await control.botState(SLUG);
    firstRun = read.ok ? (read.value as { firstRun?: { step?: string } }).firstRun : read.error;
    if ((firstRun as { step?: string } | null)?.step === "done") break;
  }
  check("1. the first run is over (step done), so the offer may show from here", (firstRun as { step?: string } | null)?.step === "done", firstRun);
  let seenUnderFailure: unknown = null;
  for (const started = Date.now(); Date.now() - started < 12_000 && seenUnderFailure === null; await sleep(250)) {
    if (Date.now() - started > 6_000) await page.evaluate("window.dispatchEvent(new Event('focus')), 'noop'");
    seenUnderFailure = await offerFacts();
  }
  check("1. no offer under the failed reply (watched 12 s)", seenUnderFailure === null, seenUnderFailure);
  await page.screenshot(path.join(out, "failed-1440-light.png"));

  // 2. The person writes again; this reply goes through, and the offer shows after it.
  check("2. the composer sends the second message", (await write("Thanks, what can you do?")) === true);
  const good = await settled(2, "the second reply");
  check("2. the second reply went through", good.runStatus !== "failed", good.runStatus);
  // One offer at a time (D142.1, features/chat/offerQueue.ts): while the bring-in offer waits for its
  // answer, the brief waits too, so two offers never stack under one reply.
  const bringInShown = (await page.evaluate("!!document.querySelector('[data-testid=first-run-bring-in] [data-testid=bring-in-offer]')")) === true;
  if (bringInShown) {
    let early: unknown = null;
    for (const started = Date.now(); Date.now() - started < 8_000 && early === null; await sleep(250)) early = await offerFacts();
    check("2. while the bring-in offer is unanswered, the brief waits (watched 8 s)", early === null, early);
    await page.evaluate("document.querySelector('[data-testid=first-run-bring-in] [data-testid=bring-in-offer-not-now]')?.click(), 'noop'");
  } else say("2. no bring-in offer on this stack: the one-offer step has nothing to hold");
  let shown = null as Awaited<ReturnType<typeof offerFacts>>;
  for (const started = Date.now(); Date.now() - started < 30_000 && shown === null; await sleep(250)) shown = await offerFacts();
  if (bringInShown) check("2. Not now on the bring-in offer: it goes, and the brief comes in its turn", (await page.evaluate("!!document.querySelector('[data-testid=first-run-bring-in]')")) === false && shown !== null);
  check("2. the offer shows once a reply went through", shown !== null, shown);
  check("2. it sits after that reply, below the failed one", shown !== null && shown.row > shown.lastReplyRow && shown.lastReplyRow > shown.errorRow && shown.errorRow >= 0, shown);
  say(`offer: ${JSON.stringify(shown)}`);
  await page.evaluate(`document.querySelector(${JSON.stringify(OFFER)})?.scrollIntoView({ block: 'center' }), 'noop'`);
  await sleep(600);
  await page.screenshot(path.join(out, "offer-1440-light.png"));
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await page.evaluate("document.documentElement.classList.toggle('dark', true), 'noop'");
  await sleep(600);
  await page.screenshot(path.join(out, "offer-1440-dark.png"));
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await page.evaluate("document.documentElement.classList.toggle('dark', false), 'noop'");

  // 3. After a reload: the offer stays, the failed reply's card is still above it.
  await page.goto(`${web}/bots/${SLUG}`);
  await page.waitFor("[data-testid=error-card]", { timeout: 60_000 });
  let again = null as Awaited<ReturnType<typeof offerFacts>>;
  for (const started = Date.now(); Date.now() - started < 30_000 && again === null; await sleep(250)) again = await offerFacts();
  check("3. after a reload the offer is still there, the error card above it", again !== null && again.errorRow >= 0 && again.row > again.errorRow, again);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  await page.evaluate(`document.querySelector(${JSON.stringify(OFFER)})?.scrollIntoView({ block: 'center' }), 'noop'`);
  await sleep(800);
  await page.screenshot(path.join(out, "offer-390-light.png"));
  check("no page errors", page.consoleErrors.length === 0, page.consoleErrors);
  say(`screenshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  chrome?.close();
  if (running) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
  if (!values.keep) for (const dir of [scratch, isolated.home, isolated.bin]) removeState(dir);
}
const failedCount = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed: failedCount }));
process.exit(failedCount > 0 || exitCode !== 0 ? 1 : 0);
