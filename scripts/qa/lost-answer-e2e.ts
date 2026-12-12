#!/usr/bin/env node
// An answer pressed on a card in the dock and lost with the page (the tab closed, the phone slept)
// is never taken for sent (features/chat/DecisionDock.tsx, connection/pressedAnswers.ts), end to end
// on a PRIVATE throwaway server (this checkout's launcher, a scratch state dir, its own ports; the
// shared :4773 and the user's 3773/3774 are never touched) with the fake agent's `/approve` (no model
// call), in headless Chrome (one profile, scripts/qa/cdp.mjs) against the PRODUCTION build
// (`node scripts/ws.mjs build @open-bots/bot-web` first) the launcher serves on --web-port:
//
//   A. Allow once pressed while the page's socket sends nothing (it died with the tab), the tab closed at once.
//      Reopened: the card is back saying "You pressed Allow once, but it didn't reach your
//      computer. Press it again."; the request stays open (nothing sent by itself); pressed again, it closes.
//   B. Allow once and the tab closed in the same moment, network on (as a phone that sleeps right
//      after the tap), several times: reopened, the request is either answered (the card gone, the
//      server closed it) or shown with that line while the server still holds it. Never gone while
//      still open, never the line on an answered one.
//   C. a press on a request that asks something else now (the remembered hash no longer matches):
//      reopened, no line, and the request is NOT answered by itself.
// Shots a-not-sent-<1440|390>-<light|dark>.png in --out.
//
//   node scripts/qa/lost-answer-e2e.ts --web-port 5614 --t3-port 5603 --control-port 5609 [--out /tmp/lost-answer] [--rounds 3] [--keep]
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
// @ts-ignore: plain JS helper
import { launchChrome } from "./cdp.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5361" },
    "t3-port": { type: "string", default: "4961" },
    "control-port": { type: "string", default: "4962" },
    out: { type: "string", default: path.join(os.tmpdir(), "lost-answer") },
    rounds: { type: "string", default: "3" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lost-answer-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_T3_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "lost-answer";
const LINE = "You pressed Allow once, but it didn't reach your computer. Press it again.";
const ALLOW = "[data-testid=decision-dock] button[data-decision=accept]";
const NOTE = "[data-testid=decision-dock] [data-testid=dock-not-sent]";
const PRESSED = "openbots:pressed:v1";

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<boolean>;
  evaluate: (expression: string) => Promise<unknown>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  close: () => Promise<void>;
  consoleErrors: Array<string>;
};
type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };

let exitCode = 0;
let chrome: Chrome | null = null;
let lastPage: Page | null = null;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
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

  // One Bot whose home chat asks for approvals.
  const workspaceRoot = path.join(listing.value.root, SLUG);
  await control.createBotFolder(SLUG);
  const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "Ops Desk", description: "Lost answer QA.", avatar: { shape: "squircle", color: "#2f9e72" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa lost answer" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(admin, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(admin, (client) => client.pinThread(threadId));
  const state = { ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(SLUG, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);

  const live = async () => (await withT3Script(admin, (client) => client.threadChat(threadId))).pending.approvals.filter((approval) => approval.live).map((approval) => approval.requestId);
  /** A fresh card from the fake agent: its request id, once the server holds it live. */
  const ask = async (what: string): Promise<string> => {
    // The last turn first ends (an answered card's turn goes on a moment), so this one starts rather than queues.
    for (const started = Date.now(); Date.now() - started < 60_000 && (await withT3Script(admin, (client) => client.thread(threadId))).running; ) await sleep(400);
    const before = new Set(await live());
    await withT3Script(admin, (client) => client.send(threadId, `/approve ${what}`));
    for (const started = Date.now(); Date.now() - started < 60_000; await sleep(400)) {
      const fresh = (await live()).find((id) => !before.has(id));
      if (fresh !== undefined) return fresh;
    }
    const view = await withT3Script(admin, (client) => client.thread(threadId));
    const chat = await withT3Script(admin, (client) => client.threadChat(threadId));
    throw new Error(`no approval card for "${what}" after 60 s: running ${view.running} ${view.runStatus}; approvals ${JSON.stringify(chat.pending.approvals.map((a) => [a.requestId.slice(0, 8), a.live]))}; last ${JSON.stringify(view.messages.slice(-3).map((m) => [m.role, String((m as { text?: string }).text ?? "").slice(0, 60)]))}`);
  };
  const isLive = async (requestId: string) => (await live()).includes(requestId);
  /** Whether the server closes the request within `ms`. */
  const closesWithin = async (requestId: string, ms: number) => {
    for (const started = Date.now(); Date.now() - started < ms; await sleep(300)) if (!(await isLive(requestId))) return true;
    return false;
  };

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const web = `http://127.0.0.1:${values["web-port"]}`;
  chrome = (await launchChrome()) as Chrome;
  // Paired once: every later page is a new tab in the same browser profile (its storage kept).
  const pairing = await chrome.newPage({ width: 1440, height: 900 });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  await pairing.goto(link);
  await pairing.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  await sleep(1_000);
  await pairing.close();

  const open = async (options: Record<string, unknown> = {}) => {
    const page = await chrome!.newPage({ width: 1440, height: 900, ...options });
    lastPage = page;
    // Every socket the page opens can be muted later (muteSocket): the app's own captures its send at open.
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "(() => { const Native = window.WebSocket; window.WebSocket = class extends Native { send(data) { if (window.__muteSocket) return; return super.send(data); } }; })();" });
    await page.goto(`${web}/bots/${SLUG}`);
    await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
    // As failure-cards: a focus after the load, for a bot.json read that failed before the socket was up.
    await sleep(1_200);
    await page.evaluate("window.dispatchEvent(new Event('focus')), 'noop'");
    return page;
  };
  const noteOf = async (page: Page) => (await page.evaluate(`document.querySelector(${JSON.stringify(NOTE)})?.textContent ?? null`)) as string | null;
  const pressed = async (page: Page) => (await page.evaluate(`localStorage.getItem(${JSON.stringify(PRESSED)})`)) as string | null;
  // The page's sockets send nothing more from here, as when the tab closes or the phone sleeps before
  // the answer's frame leaves (network emulation proved unreliable for a socket already open).
  const muteSocket = (page: Page) => page.evaluate("window.__muteSocket = true, 'noop'");

  // ---- A. a press whose answer never leaves, tab closed -------------------------------------------------------------
  {
    const requestId = await ask("publish the notes");
    const page = await open();
    await page.waitFor(ALLOW, { timeout: 30_000 });
    await sleep(600);
    await muteSocket(page);
    await page.evaluate(`document.querySelector(${JSON.stringify(ALLOW)}).click(), 'noop'`);
    const kept = await pressed(page);
    await page.close();
    check("A: the press is remembered before its answer leaves (id, label, hash; no words of the card)", kept !== null && kept.includes(requestId) && kept.includes('"choice":"Allow once"') && !kept.includes("publish the notes"), kept);
    check("A: the server still holds the request (the answer never left)", await isLive(requestId));
    const again = await open();
    await again.waitFor(ALLOW, { timeout: 30_000 });
    await sleep(800);
    check("A: reopened, the card is back saying what was pressed and what to do", (await noteOf(again)) === LINE, await noteOf(again));
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      for (const dark of [false, true]) {
        await again.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
        await again.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
        await again.evaluate(`document.documentElement.classList.toggle('dark', ${dark}), 'noop'`);
        await sleep(600);
        await again.screenshot(path.join(out, `a-not-sent-${width}-${dark ? "dark" : "light"}.png`));
      }
    }
    await again.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    check("A: nothing is sent by itself (the request is still open 4 s later)", !(await closesWithin(requestId, 4_000)));
    await again.evaluate(`document.querySelector(${JSON.stringify(ALLOW)}).click(), 'noop'`);
    check("A: pressed again, the request is answered", await closesWithin(requestId, 15_000));
    await sleep(500);
    check("A: and nothing stays remembered", (await pressed(again)) === null, await pressed(again));
    await again.close();
  }

  // ---- B. pressed and closed in the same moment, network on ---------------------------------------
  const rounds = Math.max(1, Number(values.rounds));
  const seen: Array<string> = [];
  for (let round = 1; round <= rounds; round += 1) {
    const requestId = await ask(`rotate the logs ${round}`);
    const page = await open();
    await page.waitFor(ALLOW, { timeout: 30_000 });
    await sleep(600);
    // The click and the close are sent back to back: no wait for the answer.
    void page.evaluate(`document.querySelector(${JSON.stringify(ALLOW)}).click(), 'noop'`).catch(() => undefined);
    await page.close();
    await sleep(1_500);
    const answered = !(await isLive(requestId));
    const again = await open();
    let note: string | null = null;
    let card = false;
    for (const started = Date.now(); Date.now() - started < 15_000; await sleep(400)) {
      card = (await again.evaluate(`!!document.querySelector(${JSON.stringify(ALLOW)})`)) as boolean;
      note = await noteOf(again);
      if (answered ? true : card) break;
    }
    await sleep(800);
    card = (await again.evaluate(`!!document.querySelector(${JSON.stringify(ALLOW)})`)) as boolean;
    note = await noteOf(again);
    const liveNow = await isLive(requestId);
    const outcome = !liveNow ? (card ? "answered but still shown" : "answered") : note === LINE ? "shown as not sent" : card ? "shown with no line" : "open but not shown";
    seen.push(outcome);
    check(`B${round}: reopened, the request is answered or honestly shown as not sent (${outcome})`, outcome === "answered" || outcome === "shown as not sent", { answered, card, note, liveNow });
    if (liveNow) {
      await again.evaluate(`document.querySelector(${JSON.stringify(ALLOW)})?.click(), 'noop'`);
      await closesWithin(requestId, 15_000);
    }
    await again.close();
  }
  say(`B outcomes: ${seen.join(", ")}`);

  // ---- C. the request asks something else than what was pressed -----------------------------------
  {
    const requestId = await ask("publish the weekly summary");
    const page = await open();
    await page.waitFor(ALLOW, { timeout: 30_000 });
    await sleep(600);
    await muteSocket(page);
    await page.evaluate(`document.querySelector(${JSON.stringify(ALLOW)}).click(), 'noop'`);
    // As if the request now asked something else than what the person saw: the hash no longer matches.
    await page.evaluate(`localStorage.setItem(${JSON.stringify(PRESSED)}, JSON.stringify(JSON.parse(localStorage.getItem(${JSON.stringify(PRESSED)})).map((press) => (press.requestId === ${JSON.stringify(requestId)} ? { ...press, what: "something-else" } : press)))), 'noop'`);
    await page.close();
    const again = await open();
    await again.waitFor(ALLOW, { timeout: 30_000 });
    await sleep(800);
    check("C: reopened, a press on a request that asks something else is never said on it", (await noteOf(again)) === null, await noteOf(again));
    check("C: and it is not answered by itself (still open 4 s later)", !(await closesWithin(requestId, 4_000)));
    check("C: the mismatched press is dropped", !((await pressed(again)) ?? "").includes(requestId), await pressed(again));
    await again.evaluate(`document.querySelector('[data-testid=decision-dock] button[data-decision=decline]')?.click(), 'noop'`);
    await closesWithin(requestId, 15_000);
    await again.close();
  }
} catch (error) {
  exitCode = 1;
  await lastPage?.screenshot(path.join(path.resolve(values.out!), "failure.png")).catch(() => undefined);
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  chrome?.close();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
}
const failed = checks.filter((entry) => !entry.ok).length;
say(failed === 0 && exitCode === 0 ? `lost-answer: all ${checks.length} checks passed` : `lost-answer: ${failed} of ${checks.length} failed`);
process.exit(failed === 0 && exitCode === 0 ? 0 : 1);
