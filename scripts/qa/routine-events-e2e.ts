#!/usr/bin/env node
// Event routines end to end (wave 4 track A; research 25 §5 row 6): "When something happens in…"
// on a PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, its own ports; never
// 3773/3774 or the shared stack), the fake agent (no model call), the fake Executor over HTTP
// (scripts/qa/fake-executor-http.mjs, `external` mode, so the launcher's real app path runs) with
// GitHub connected, and the production web app (`node scripts/ws.mjs build @open-bots/bot-web` first).
// The events worker looks every 3 s (the dev-only OPEN_BOTS_DEV_EVENTS_INTERVAL_MS).
//
//   picker    the routine dialog offers "When something happens" (GitHub is connected); the
//             fields; Create makes the routine from the dialog in the built web app
//   cursor    the launcher records the cursor first: the issue already there never runs
//   match     a matching issue appended to the fake feed: the worker posts it, signed, to T3's own
//             webhook routine on loopback; the routine runs ONCE; the event shows in the chat,
//             framed as untrusted
//   nomatch   an issue in another repo: no run
//   row       the routine's row says "When a new issue opens in o/r"
//   received  "Events received" lists the delivery (T3's log, copied dialog), and its detail
//   limits    the limits ledger counts the run as automatic work (a webhook fire)
//   reads     the worker called read tools only (never the app's write tool), and the Bot got no grant
//   copy      no "T3", "webhook" or "thread" in what the owner sees
// Shots: a-trigger-picker-*, a-events-received-* at 1440 and 390, dark and light (--shots DIR,
// default /tmp/wave4-shots).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/routine-events-e2e.ts [--t3-port 4601 --control-port 4611 --web-port 5001] [--shots DIR] [--keep]
//
// For one real event routine on real Claude (the lead's scripts/qa/wave4-real.ts), import the stack:
//
//   import { startEventsStack, githubIssue } from "./routine-events-e2e.ts";
//   const stack = await startEventsStack({ t3Port: 4602, controlPort: 4612, webPort: 5002, withClaude: true });
//   const bot = await stack.makeBot("scout", "Scout", { model: { instanceId: "claude-bots", model: "claude-haiku-4-5" } });
//   const saved = await stack.control.events.save("scout", { title, prompt, enabled: true, model, appId: stack.github.id, filter: { app: "github", repo: "o/r", kind: "issue", label: null } });
//   await stack.waitPrimed("scout", saved.value.routineId);
//   stack.fake.appendEvent("github", githubIssue({ number: 7, repo: "o/r", title: "…" }));
//   … then read the chat; finally `await stack.stop()`.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { READ_TOOLS } from "../../packages/bot-kit/src/events/reads.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS modules
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
// @ts-ignore
import { writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
// @ts-ignore
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
// @ts-ignore
import { launchChrome } from "./cdp.mjs";
// @ts-ignore
import { startFakeExecutorHttp } from "./fake-executor-http.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A GitHub REST issue record for the fake feed (created now). */
export function githubIssue(input: { readonly number: number; readonly repo: string; readonly title: string; readonly labels?: ReadonlyArray<string>; readonly author?: string }) {
  return {
    url: `https://api.github.com/repos/${input.repo}/issues/${input.number}`,
    repository_url: `https://api.github.com/repos/${input.repo}`,
    html_url: `https://github.com/${input.repo}/issues/${input.number}`,
    number: input.number,
    title: input.title,
    user: { login: input.author ?? "pat" },
    labels: (input.labels ?? []).map((name) => ({ name })),
    state: "open",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export interface EventsStackOptions {
  readonly t3Port: number;
  readonly controlPort: number;
  readonly webPort: number;
  /** How often the events worker looks (a dev launcher only; default 3 s). */
  readonly eventsIntervalMs?: number;
  /** Start with real Claude (`--with-claude`): only for the lead's real run. */
  readonly withClaude?: boolean;
  readonly say?: (line: string) => void;
  /** Where the scratch state goes (default the OS temp dir; a real run uses ~/opne-bots-dev/scratch). */
  readonly scratchRoot?: string;
  /** Extra environment for the launcher (a real run: this host's host.env). */
  readonly env?: Readonly<Record<string, string>>;
  /** Runs on the scratch state before the launcher starts (a real run copies the sandbox tools in). */
  readonly prepare?: (scratch: string) => void;
}

/**
 * A private stack with the fake Executor (GitHub connected), the launcher serving this checkout's
 * built web app, and this checkout's fake agent registered. `stop()` stops it and removes its state
 * (unless `keep`).
 */
export async function startEventsStack(options: EventsStackOptions) {
  const say = options.say ?? ((line: string) => process.stdout.write(`${line}\n`));
  for (const port of [options.t3Port, options.controlPort, options.webPort]) if (RESERVED.includes(String(port))) throw new Error(`port ${port} is not this run's`);
  const dist = path.join(repo, "apps/bot-web/dist");
  if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(options.scratchRoot ?? os.tmpdir(), "openbots-events-e2e-")));
  fs.chmodSync(scratch, 0o700);
  options.prepare?.(scratch);
  const webRoot = path.join(scratch, "web");
  fs.cpSync(dist, webRoot, { recursive: true });
  const web = `http://127.0.0.1:${options.webPort}`;
  const KEY = `k${"e".repeat(42)}`;
  const keyFile = path.join(scratch, "fake-executor.key");
  fs.writeFileSync(keyFile, KEY, { mode: 0o600 });
  const fake = await startFakeExecutorHttp({ key: KEY, allowHttpOrigins: [web] });
  const github = fake.connect("github", "octo@example.com") as { id: string; slug: string; name: string };
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...options.env,
    OPEN_BOTS_DEV: "1",
    OPEN_BOTS_DEV_DIR: scratch,
    OPEN_BOTS_T3_PORT: String(options.t3Port),
    OPEN_BOTS_CONTROL_PORT: String(options.controlPort),
    OPEN_BOTS_WEB_PORT: String(options.webPort),
    OPEN_BOTS_DEV_APP_ICONS_URL: fake.iconsUrl,
    OPEN_BOTS_DEV_EVENTS_INTERVAL_MS: String(options.eventsIntervalMs ?? 3_000),
  };
  for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$)/.test(key) || (!options.withClaude && /^(ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key))) delete env[key];
  const layout = resolveLayout({ dev: true, env });
  const paths = controlPaths(layout, { env });
  const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
  say(`private stack: server :${options.t3Port}, launcher API :${options.controlPort}, web :${options.webPort}; fake Executor ${fake.url} (state ${scratch})`);
  writeExecutorConfig(paths, { version: 1, mode: "external", url: fake.url, keyFile, dataDir: path.join(scratch, "fake-executor-data") }, { dev: true });
  openbots("start", "--port", String(options.t3Port), "--control-port", String(options.controlPort), "--web-port", String(options.webPort), "--web-root", webRoot, ...(options.withClaude ? ["--with-claude"] : []));
  const t3Url = `http://127.0.0.1:${options.t3Port}`;
  let cached: { token: string; at: number } | null = null;
  const t3 = () => {
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${options.controlPort}`, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
  const manage = { url: t3Url, token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token };
  await withT3Script(manage, (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
  await control.ensureBotsProvider();
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;

  /** A Bot as the create flow makes one: folder, project, bot.json, pinned home chat, stored state. */
  const makeBot = async (slug: string, name: string, { model = { instanceId: "fake", model: "default" } }: { model?: { instanceId: string; model: string } } = {}) => {
    const made = await control.createBotFolder(slug);
    if (!made.ok) throw new Error(`folder ${slug}: ${made.error}`);
    const folder = made.value.path;
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "Event routines QA.", avatar: { shape: "squircle", color: "#3f8fd2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa routine-events" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() });
    const stored = await control.putBotState(slug, botStateJson(state), { create: true });
    if (!stored.ok) throw new Error(`state ${slug}: ${stored.error}`);
    return { slug, name, threadId, projectId, folder };
  };

  /** Until the launcher recorded the trigger's cursor (its first look). */
  const waitPrimed = async (slug: string, routineId: string, timeoutMs = 30_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const listed = await control.events.list(slug);
      if (listed.ok && listed.value.triggers.some((trigger) => trigger.routineId === routineId && trigger.primed)) return;
      await sleep(500);
    }
    throw new Error(`the trigger of ${routineId} never recorded its cursor`);
  };

  const pairLink = () => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", String(options.webPort)))?.[0];
    if (!link) throw new Error("no pairing link");
    return link;
  };

  const stop = async ({ keep = false }: { keep?: boolean } = {}) => {
    try {
      openbots("stop");
    } catch (error) {
      say(`stop: ${(error as Error).message}`);
    }
    await fake.close();
    if (!keep) fs.rmSync(scratch, { recursive: true, force: true });
    else say(`kept ${scratch}`);
  };

  return { scratch, paths, env, web, t3Url, t3, openbots, control, environmentId, fake, github, makeBot, waitPrimed, pairLink, stop };
}

// ---------------------------------------------------------------- the e2e

async function main() {
  const { values } = parseArgs({
    options: {
      "t3-port": { type: "string", default: "4601" },
      "control-port": { type: "string", default: "4611" },
      "web-port": { type: "string", default: "5001" },
      shots: { type: "string", default: "/tmp/wave4-shots" },
      keep: { type: "boolean", default: false },
    },
  });
  const shots = path.resolve(values.shots!);
  fs.mkdirSync(shots, { recursive: true });
  let failures = 0;
  let count = 0;
  const check = (label: string, ok: boolean, detail?: unknown) => {
    count += 1;
    process.stdout.write(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === undefined ? "" : `\n     ${JSON.stringify(detail)?.slice(0, 700)}`}\n`);
    if (!ok) failures += 1;
    return ok;
  };
  const stack = await startEventsStack({ t3Port: Number(values["t3-port"]), controlPort: Number(values["control-port"]), webPort: Number(values["web-port"]) });
  const chrome = await launchChrome();
  try {
    const bot = await stack.makeBot("scout", "Scout");
    // The issue already there when the routine is made: never run (the cursor).
    stack.fake.appendEvent("github", githubIssue({ number: 1, repo: "o/r", title: "Old issue from before" }));
    const sources = await stack.control.events.sources();
    check("sources: the connected GitHub app only", sources.ok && sources.value.sources.length === 1 && sources.value.sources[0]!.app === "github", sources);

    const page = await chrome.newPage({ width: 1440, height: 900 });
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.goto(stack.pairLink());
    await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    await sleep(1_200);
    await page.evaluate("localStorage.setItem('openbots:details-open', 'true'), 'noop'");
    const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
    const until = async (expression: string, timeout = 20_000) => {
      try {
        await page.waitFor(new Function(`return !!(${expression});`) as () => boolean, { timeout });
        return true;
      } catch {
        return false;
      }
    };
    const typeInto = async (selector: string, text: string) => {
      await page.evaluate(`(() => { const el = ${q(selector)}; el.focus(); const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      await page.send("Input.insertText", { text });
    };
    const openRoutines = async () => {
      await page.goto(`${stack.web}/bots/${bot.slug}`);
      await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
      await sleep(1_000);
      const phone = (await page.evaluate("window.innerWidth")) < 768;
      if (phone) {
        await page.click("button[aria-label='Scout profile']");
        await sleep(800);
      }
      await page.waitFor("[data-testid=details-routines]", { timeout: 20_000 });
      await page.evaluate("(async () => { document.querySelectorAll('[data-testid=details-more]:not([data-open]) [data-testid=details-more-toggle]').forEach((toggle) => toggle.click()); await new Promise((resolve) => setTimeout(resolve, 500)); document.querySelector('[data-testid=details-routines]')?.scrollIntoView({ block: 'start' }); return 'noop'; })()");
      await sleep(400);
    };
    const viewport = async (width: number, height: number, dark: boolean) => {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
      await sleep(500);
    };
    /** The dialog open with its event fields (and a repo typed), at each size and theme. */
    const pickerShots = async () => {
      for (const [width, height, size] of [[1440, 900, "1440"], [390, 844, "390"]] as const) {
        for (const dark of [false, true]) {
          await viewport(width, height, dark);
          await openRoutines();
          await page.click("[data-testid=routine-new]");
          await page.waitFor("[data-testid=routine-cadence-event]");
          await page.click("[data-testid=routine-cadence-event]");
          await page.waitFor("[data-testid=routine-event-repo]");
          await typeInto("[data-testid=routine-event-repo]", "o/r");
          await sleep(500);
          await page.screenshot(path.join(shots, `a-trigger-picker-${size}-${dark ? "dark" : "light"}.png`));
          await page.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), 'noop'");
          await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
          await sleep(600);
        }
      }
      await viewport(1440, 900, false);
    };

    /** "Events received" (the list, then one delivery), opened afresh at each size and theme. */
    const receivedShots = async (routineId: string) => {
      for (const [width, height, size] of [[1440, 900, "1440"], [390, 844, "390"]] as const) {
        for (const dark of [false, true]) {
          await viewport(width, height, dark);
          await openRoutines();
          await page.click(`[data-testid=routine-row][data-routine-id="${routineId}"]`);
          await page.waitFor("[data-testid=routine-events-received]");
          await page.click("[data-testid=routine-events-received]");
          await page.waitFor("[data-testid=delivery-row]");
          await sleep(500);
          await page.screenshot(path.join(shots, `a-events-received-${size}-${dark ? "dark" : "light"}.png`));
          await page.click("[data-testid=delivery-row]");
          await page.waitFor("[data-testid=delivery-detail]");
          await sleep(500);
          await page.screenshot(path.join(shots, `a-events-received-detail-${size}-${dark ? "dark" : "light"}.png`));
        }
      }
      await viewport(1440, 900, false);
    };

    // ---- picker: the option, the fields, Create from the dialog --------------------------------
    await openRoutines();
    await page.click("[data-testid=routine-new]");
    await page.waitFor("[data-testid=routine-dialog]");
    check("picker: the dialog offers \"When something happens\"", await until(`${q("[data-testid=routine-cadence-event]")}?.textContent === "When something happens"`));
    await page.click("[data-testid=routine-cadence-event]");
    check("picker: GitHub's fields (In, Repository, When, Label)", await until(`${q("[data-testid=routine-event]")}?.dataset.app === "github" && ${q("[data-testid=routine-event-repo]")} && ${q("[data-testid=routine-event-kind]")} && ${q("[data-testid=routine-event-label]")} && ${q("[data-testid=routine-event-app]")}?.textContent.includes("GitHub")`));
    await typeInto("[data-testid=routine-title]", "Issue triage");
    await typeInto("[data-testid=routine-prompt]", "Read the new issue and suggest a label. Change nothing.");
    await typeInto("[data-testid=routine-event-repo]", "o/r");
    check("picker: the sentence says the trigger", await until(`${q("[data-testid=routine-sentence]")}?.textContent === "When a new issue opens in o/r"`));
    const dialogText = (await page.evaluate(`${q("[data-testid=routine-dialog]")}?.innerText ?? ""`)) as string;
    check("copy: the dialog never says T3, webhook or thread", !/\bT3\b|webhook|\bthread\b/i.test(dialogText), dialogText);
    await page.click("[data-testid=routine-save]");
    check("picker: Create closes the dialog", await until(`!${q("[data-testid=routine-dialog]")}`, 30_000));
    const listed = await stack.control.events.list(bot.slug);
    const trigger = listed.ok ? listed.value.triggers[0] : undefined;
    check("picker: the launcher keeps one trigger for the routine", listed.ok && listed.value.triggers.length === 1 && trigger?.filter.app === "github" && (trigger.filter as { repo: string }).repo === "o/r", listed);
    if (trigger === undefined) throw new Error("no trigger");
    const routineId = trigger.routineId;
    await stack.waitPrimed(bot.slug, routineId);
    const routineRow = async () => (await withT3Script(stack.t3(), (client) => client.listScheduledTasks)).find((routine) => routine.id === routineId);
    const first = await routineRow();
    check("picker: a Supervised routine on events, on, in the home chat", first?.schedule.type === "webhook" && first.enabled && first.runtimeMode === "approval-required" && first.threadId === bot.threadId, first);

    // ---- cursor: nothing from before ----------------------------------------------------------
    await sleep(8_000);
    check("cursor: the issue that was there before never ran", (await routineRow())?.runCount === 0);

    // ---- match: one new matching issue, one run --------------------------------------------------
    stack.fake.appendEvent("github", githubIssue({ number: 2, repo: "o/r", title: "Crash on start", labels: ["bug"] }));
    const deadline = Date.now() + 40_000;
    while (Date.now() < deadline && ((await routineRow())?.runCount ?? 0) < 1) await sleep(500);
    check("match: the routine ran", (await routineRow())?.runCount === 1);
    const posted = await stack.control.events.list(bot.slug);
    check("match: the worker posted it once, accepted", posted.ok && posted.value.triggers[0]!.posted.length === 1 && posted.value.triggers[0]!.posted[0]!.status === 202 && posted.value.triggers[0]!.posted[0]!.event === "github:issue:o/r#2", posted.ok ? posted.value.triggers[0] : posted);
    await sleep(9_000);
    check("match: ONCE (three more looks, no second run)", (await routineRow())?.runCount === 1);
    await page.goto(`${stack.web}/bots/${bot.slug}`);
    check("match: the event shows in the chat", await until(`document.querySelector("[data-testid=main-pane]")?.innerText.includes("Crash on start")`, 40_000));
    const chat = (await page.evaluate(`document.querySelector("[data-testid=main-pane]")?.innerText ?? ""`)) as string;
    check("match: the chat says what happened, framed as untrusted", chat.includes("New issue #2 in o/r: Crash on start") && /untrusted/i.test(chat), chat.slice(-800));

    // ---- nomatch: another repo, no run ---------------------------------------------------------
    stack.fake.appendEvent("github", githubIssue({ number: 3, repo: "o/other", title: "Elsewhere" }));
    stack.fake.appendEvent("github", githubIssue({ number: 4, repo: "x/r", title: "Also elsewhere" }));
    await sleep(10_000);
    const after = await stack.control.events.list(bot.slug);
    check("nomatch: no run for issues in other repos", (await routineRow())?.runCount === 1 && after.ok && after.value.triggers[0]!.posted.length === 1, after.ok ? after.value.triggers[0]!.posted : after);

    // ---- row ---------------------------------------------------------------------------------
    await openRoutines();
    check("row: \"When a new issue opens in o/r\"", await until(`${q(`[data-testid=routine-row][data-routine-id="${routineId}"]`)}?.innerText.includes("When a new issue opens in o/r")`));

    // ---- received: T3's deliveries, in our words ------------------------------------------------
    const deliveries = await stack.control.events.deliveries(bot.slug, routineId);
    check("received: T3 logged one signed delivery", deliveries.ok && deliveries.value.deliveries.length === 1 && deliveries.value.deliveries[0]!.outcome === "accepted" && deliveries.value.deliveries[0]!.signatureVerified, deliveries);
    await page.click(`[data-testid=routine-row][data-routine-id="${routineId}"]`);
    await page.waitFor("[data-testid=routine-events-received]");
    const status = (await page.evaluate(`${q("[data-testid=routine-status]")}?.innerText ?? ""`)) as string;
    check("received: the dialog's status line is the trigger", status.includes("When a new issue opens in o/r"), status);
    check("received: an event routine edits as one (its fields filled)", await until(`${q("[data-testid=routine-event-repo]")}?.value === "o/r" && ${q("[data-testid=routine-prompt]")}?.value === "Read the new issue and suggest a label. Change nothing."`));
    await page.click("[data-testid=routine-events-received]");
    check("received: \"Events received\" lists the delivery", await until(`document.querySelectorAll("[data-testid=delivery-row]").length === 1 && ${q("[data-testid=delivery-row]")}.dataset.outcome === "accepted" && ${q("[data-testid=delivery-row]")}.innerText.includes("Crash on start") && ${q("[data-testid=events-received]")}?.innerText.includes("Events received")`));
    await page.click("[data-testid=delivery-row]");
    check("received: a delivery's detail shows what the Bot got and the event", await until(`${q("[data-testid=delivery-detail]")}?.innerText.includes("What the Bot got") && ${q("[data-testid=delivery-detail]")}?.innerText.includes("New issue #2 in o/r: Crash on start")`));
    const receivedText = (await page.evaluate(`${q("[data-testid=events-received]")}?.innerText ?? ""`)) as string;
    check("copy: Events received never says T3 or thread", !/\bT3\b|\bthread\b/i.test(receivedText.replace(/<\/?webhook-data-[^>]*>/g, "").replace(/copied from the webhook request/g, "")), receivedText);

    // ---- limits: the run is automatic work ------------------------------------------------------
    const limitsDeadline = Date.now() + 75_000;
    let automatic = 0;
    while (Date.now() < limitsDeadline) {
      const limits = await stack.control.botLimits(bot.slug);
      automatic = limits.ok ? limits.value.today.automaticRuns : 0;
      if (automatic >= 1) break;
      await sleep(2_000);
    }
    check("limits: today's automatic runs count the event run", automatic === 1, automatic);
    const ledger = JSON.parse(fs.readFileSync(path.join(stack.paths.controlDir, "limits", "ledger.json"), "utf8")) as { bots: Record<string, { runs: Array<{ routineId: string; trigger: string }> }> };
    check("limits: the ledger has it as a webhook fire of the routine", (ledger.bots[bot.slug]?.runs ?? []).some((run) => run.routineId === routineId && run.trigger === "webhook"), ledger.bots[bot.slug]?.runs);

    // ---- reads: read tools only, no grant --------------------------------------------------------
    const calls = (stack.fake.seen as Array<{ method: string; path: string; body: { tool?: string } | null }>).filter((seen) => seen.path === "/v1/tools/call");
    const reads = new Set(Object.values(READ_TOOLS).flat());
    check("reads: the worker called read tools only", calls.length > 0 && calls.every((call) => reads.has(call.body?.tool ?? "")), calls.map((call) => call.body?.tool));
    const grants = await stack.control.connectors(bot.slug);
    check("reads: the Bot got no app grant", grants.ok && (grants.value.allowlist === null || grants.value.allowlist.apps.length === 0), grants.ok ? grants.value.allowlist : grants);
    const secretFile = path.join(stack.paths.controlDir, "events", "triggers.json");
    check("secret: kept 0600 under control/ (denied to Bots)", (fs.statSync(secretFile).mode & 0o777) === 0o600);

    // ---- shots: the picker -----------------------------------------------------------------
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(400);
    await pickerShots();
    await receivedShots(routineId);
    check("shots written", fs.readdirSync(shots).filter((name) => name.startsWith("a-")).length >= 12);
  } catch (error) {
    check(`run: ${(error as Error).message}`, false);
  } finally {
    await chrome.close();
    await stack.stop({ keep: values.keep === true });
  }
  process.stdout.write(`\n${count - failures}/${count} checks passed\n`);
  process.exit(failures === 0 ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
