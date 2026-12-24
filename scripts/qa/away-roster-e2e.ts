#!/usr/bin/env node
// While the page can't reach the computer, the sidebar and Tasks say nothing is at work (bot-kit
// chat `computerUnreachable`, roster and tasks `unreachable`), end to end on a PRIVATE throwaway
// server (this checkout's launcher, a scratch state dir, its own ports; the shared :4773 and the
// user's 3773/3774 are never touched) with the fake agent's `/slow` (no model call), in headless
// Chrome (scripts/qa/cdp.mjs) against the PRODUCTION build (`node scripts/ws.mjs build
// @open-bots/bot-web` first) the launcher serves on --web-port:
//
//   1. a Bot's row says Working… while `/slow` runs, and Tasks lists it under Working;
//   2. the server stops mid-reply: once the page says it can't reach the computer, the row says no
//      Working (no word, no working badge, its line not "Working…") and Tasks lists nothing under
//      Working and offers no Stop.
// Shots <sidebar|tasks>-<1440|390>-<light|dark>.png in --out, after the stop.
//
//   node scripts/qa/away-roster-e2e.ts --web-port 6574 --t3-port 6570 --control-port 6571 [--out /tmp/away-roster] [--keep]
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
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5371" },
    "t3-port": { type: "string", default: "4971" },
    "control-port": { type: "string", default: "4972" },
    out: { type: "string", default: path.join(os.tmpdir(), "away-roster") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "away-roster-e2e-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "away-desk";
const ROW = `[data-testid=roster-row][data-slug=${SLUG}]`;

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<boolean>;
  evaluate: (expression: string) => Promise<unknown>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  close: () => Promise<void>;
};
type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };

let chrome: Chrome | null = null;
let page: Page | null = null;
let running = false;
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

  const workspaceRoot = path.join(listing.value.root, SLUG);
  await control.createBotFolder(SLUG);
  const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "Away Desk", description: "Away roster QA.", avatar: { shape: "squircle", color: "#2f9e72" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa away roster" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(admin, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(admin, (client) => client.pinThread(threadId));
  const state = { ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(SLUG, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);

  chrome = (await launchChrome()) as Chrome;
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const pairing = await chrome.newPage({ width: 1440, height: 900 });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  await pairing.goto(link);
  await pairing.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  await sleep(1_000);
  await pairing.close();

  page = await chrome.newPage({ width: 1440, height: 900 });
  // Tasks first, so its code is in the page before the server goes; then the Bot's chat.
  await page.goto(`${web}/tasks`);
  await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  await sleep(1_500);
  await page.goto(`${web}/bots/${SLUG}`);
  await page.waitFor(ROW, { timeout: 60_000 });
  await sleep(1_000);
  /** Client-side navigation (the server is gone later): the router follows the history. */
  const go = (to: string) => page!.evaluate(`(history.pushState({}, "", ${JSON.stringify(to)}), window.dispatchEvent(new PopStateEvent("popstate")), "noop")`);
  const rowFacts = async () =>
    (await page!.evaluate(
      `(() => { const row = document.querySelector(${JSON.stringify(ROW)}); return row && { status: row.getAttribute("data-status"), text: row.textContent, badge: row.querySelector("[data-badge]")?.getAttribute("data-badge") ?? null }; })()`,
    )) as { status: string; text: string; badge: string | null } | null;
  const tasksFacts = async () => (await page!.evaluate(`({ working: document.querySelectorAll("[data-testid=tasks-working] [data-testid=task-row]").length, stop: document.querySelectorAll("[data-testid=task-stop]").length })`)) as { working: number; stop: number };

  await withT3Script(admin, (client) => client.send(threadId, "/slow the long one, word by word, for a while"));
  let working = null as Awaited<ReturnType<typeof rowFacts>>;
  for (const started = Date.now(); Date.now() - started < 30_000; await sleep(300)) {
    working = await rowFacts();
    if (working?.status === "working") break;
  }
  check("1. while /slow runs the row says Working (or Thinking)", working?.status === "working" && /Working|Thinking/.test(working.text) && working.badge === "working", working);
  await go("/tasks");
  await sleep(800);
  const tasksLive = await tasksFacts();
  check("1. Tasks lists it under Working, with Stop", tasksLive.working === 1 && tasksLive.stop === 1, tasksLive);
  await go(`/bots/${SLUG}`);
  await sleep(500);

  openbots("stop");
  running = false;
  let banner = false;
  for (const started = Date.now(); Date.now() - started < 45_000 && !banner; await sleep(500)) banner = (await page.evaluate("document.querySelector('[data-reach-banner]') !== null")) as boolean;
  check("2. the page says it can't reach the computer", banner);
  // Sampled through several of T3's reconnect attempts (each reads as "connecting" for a moment).
  const samples: Array<Awaited<ReturnType<typeof rowFacts>>> = [];
  for (const started = Date.now(); Date.now() - started < 15_000; await sleep(250)) samples.push(await rowFacts());
  const atWork = samples.filter((away) => away === null || away.status === "working" || /Working|Thinking/.test(away.text) || away.badge === "working");
  check(`2. the row says no Working: no word, no working badge (${samples.length} samples over 15 s)`, atWork.length === 0, { at: samples.flatMap((away, index) => (atWork.includes(away) ? [index] : [])), rows: atWork.slice(0, 3) });
  await go("/tasks");
  await sleep(800);
  const tasksAway = await tasksFacts();
  check("2. Tasks lists nothing under Working and offers no Stop", tasksAway.working === 0 && tasksAway.stop === 0, tasksAway);

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    for (const dark of [false, true]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
      // The phone's roster is its home; a computer's is the sidebar beside the chat.
      await go(width < 768 ? "/" : `/bots/${SLUG}`);
      await sleep(900);
      const shownAway = await rowFacts();
      check(`2. ${width} ${dark ? "dark" : "light"}: the row says no Working, nor No messages yet`, shownAway !== null && !/Working|Thinking|No messages yet/.test(shownAway.text), shownAway);
      await page.screenshot(path.join(out, `sidebar-${width}-${dark ? "dark" : "light"}.png`));
      await go("/tasks");
      await sleep(900);
      await page.screenshot(path.join(out, `tasks-${width}-${dark ? "dark" : "light"}.png`));
    }
  }
} catch (error) {
  check("the run", false, String((error as Error)?.stack ?? error));
  await page?.screenshot(path.join(path.resolve(values.out!), "failure.png")).catch(() => undefined);
} finally {
  chrome?.close();
  if (running) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
  if (!values.keep) removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(failed === 0 ? `away-roster: all ${checks.length} checks passed` : `away-roster: ${failed} of ${checks.length} failed`);
process.exit(failed === 0 ? 0 : 1);
