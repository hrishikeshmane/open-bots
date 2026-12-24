#!/usr/bin/env node
// The model picker (shell design §5) on the BUILT web app (`node scripts/ws.mjs build
// @open-bots/bot-web` first) and a PRIVATE throwaway stack with the fake agent: this checkout's
// launcher, a fresh state dir under --state-root, its own ports (never 3773/3774 or the shared
// 4773/4779/5174). Three Bots on the fake agent, a second fake instance so there are two providers.
// At 1440 (dark and light) and 390, on the first Bot's edit page:
//   - the picker opens from the Model row's pill, the search focused, both providers listed
//   - typing filters across providers (a word both providers' models share lists both)
//   - Escape closes it
//   - This Bot: the pick reaches the form and Save writes this Bot only; the starting model is untouched
//   - effort: the fake reports reasoning levels; picking High and saving stores it in T3's project
//     default and the home chat's model, and a turn sends it to the agent (its trace)
//   - Every Bot: asks first (two other Bots follow the starting model), then sets the starting model
//     and moves both
//   - the default effort (owner, 2026-12-13: medium for every Bot): Settings › Starting model reads
//     "<model> · Medium"; a Bot made from a template tile starts on Medium (T3's home chat model, its
//     Details pill) and its first turn sends thought_level=medium to the agent; a Bot on another
//     model is counted under the row and "Move it" moves it through the Bot's own model switch
// Shots in --out.
//
//   node scripts/qa/model-picker-e2e.ts --out DIR [--state-root DIR] [--t3-port 5165 --control-port 5166 --web-port 5167] [--keep]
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
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";

import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    "state-root": { type: "string", default: path.join(devRoot(), "scratch", "model-picker") },
    "t3-port": { type: "string", default: "5165" },
    "control-port": { type: "string", default: "5166" },
    "web-port": { type: "string", default: "5167" },
    keep: { type: "boolean", default: false },
  },
});
if (!values.out) throw new Error("--out <dir> is required");
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
// A second fake instance: a worktree fake id is one the launcher and the adapter let Bots run on.
const SECOND = "fake-wt-0000beef";

const results: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push({ name, ok });
  say(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 600)}`}`);
};

const root = path.resolve(values["state-root"]!);
fs.mkdirSync(root, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(root, "run-")));
fs.chmodSync(scratch, 0o700);
const state = path.join(scratch, "dev");
fs.mkdirSync(state, { mode: 0o700 });
const traceDir = path.join(scratch, "trace");
fs.mkdirSync(traceDir);
const env: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key) && key !== "OPEN_BOTS_CACHE_DIR") delete env[key];
Object.assign(env, { OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web, OPEN_BOTS_FAKE_TRACE_DIR: traceDir });
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${ports.t3}`;
const web = `http://127.0.0.1:${ports.web}`;
let cached: { readonly token: string; readonly at: number } | null = null;
const t3 = () => {
  if (cached === null || Date.now() - cached.at > 10 * 60_000) {
    const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
    cached = { token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
  }
  return { url: t3Url, token: cached.token };
};
const until = async <A>(label: string, read: () => Promise<A>, ok: (value: A) => boolean, ms = 60_000): Promise<A> => {
  const deadline = Date.now() + ms;
  let last: A | undefined;
  while (Date.now() < deadline) {
    try {
      last = await read();
      if (ok(last)) return last;
    } catch {
      // not yet
    }
    await sleep(400);
  }
  throw new Error(`timed out: ${label} (${JSON.stringify(last)?.slice(0, 300)})`);
};

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string | (() => unknown), options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  click: (selector: string) => Promise<void>;
  screenshot: (file: string) => Promise<string>;
  consoleErrors: Array<string>;
  close: () => Promise<void>;
};

type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };
let chrome = null as Chrome | null;
let up = false;
let exitCode = 0;
try {
  say(`private stack: server :${ports.t3}, launcher :${ports.control}, web :${ports.web}; state ${state}`);
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  up = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  const fakeArgs = [path.join(repo, "packages/fake-agent/src/main.ts"), "--resume"];
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: fakeArgs }));
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: SECOND, displayName: "Second fake", commandPath: process.execPath, commandArgs: fakeArgs }));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  // The fake's models with their reasoning levels (the probe reads its thought_level option).
  const providers = await until(
    "both fakes list models with effort",
    () => withT3Script(t3(), (client) => client.providers),
    (list) => [FAKE.instanceId, SECOND].every((id) => list.find((provider) => provider.instanceId === id)?.models.some((model) => model.effort)),
    90_000,
  ).catch(() => withT3Script(t3(), (client) => client.providers));
  const fakeModels = providers.find((provider) => provider.instanceId === FAKE.instanceId)?.models ?? [];
  check("the fake reports reasoning levels (T3's thought_level option)", fakeModels.some((model) => (model.effort?.levels.length ?? 0) > 0), fakeModels);

  const seed = async (templateSlug: string, taken: Array<string>) => {
    const template = findTemplate(templateSlug);
    if (!template) throw new Error(`no template ${templateSlug}`);
    const now = new Date().toISOString();
    const plan = planNewBot({ draft: draftFromTemplate(template, { model: FAKE, avatar: template.avatar }), template, context: { root: listing.value.root, taken, now, createdWith: "OpenBots@qa-model-picker", driver: "acpRegistry" } });
    const folder = await control.createBotFolder(plan.slug);
    if (!folder.ok) throw new Error(`folder: ${folder.error}`);
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
    for (const [file, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, file, contents));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: FAKE, runtimeMode: "approval-required" }));
    const saved = await control.putBotState(plan.slug, botStateJson(newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks: {}, now, intro: false })), { create: true });
    if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
    return { slug: plan.slug, threadId, projectId, name: plan.spec.name };
  };
  const chief = await seed("chief-of-staff", []);
  const inbox = await seed("inbox-triage", [chief.slug]);
  const scout = await seed("research-analyst", [chief.slug, inbox.slug]);
  const fourth = await seed("inbox-triage", [chief.slug, inbox.slug, scout.slug]);
  say(`seeded: ${chief.slug}, ${inbox.slug}, ${scout.slug} (all on the fake agent)`);
  const modelOfBot = async (slug: string) => {
    const read = await control.botState(slug);
    const value = read.ok ? (read.value as { providerInstanceId?: string; model?: string }) : null;
    return value ? `${value.providerInstanceId}/${value.model}` : null;
  };

  chrome = (await launchChrome()) as Chrome;
  const pairLink = () => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!link) throw new Error("no pairing link");
    return link;
  };
  const open = async (width: number) => {
    const page = await chrome!.newPage({ width, height: width < 768 ? 844 : 900 });
    await page.goto(pairLink());
    await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    await sleep(2000);
    return page;
  };
  const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
  const press = (expr: string) =>
    `(() => { const el = ${expr}; if (!el) throw new Error('missing'); const r = el.getBoundingClientRect(); const o = { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, pointerType: 'mouse', button: 0 }; el.dispatchEvent(new PointerEvent('pointerdown', o)); el.dispatchEvent(new MouseEvent('mousedown', o)); el.dispatchEvent(new PointerEvent('pointerup', o)); el.dispatchEvent(new MouseEvent('mouseup', o)); el.click(); return true; })()`;
  const key = async (page: Page, keyName: string) => {
    const codes: Record<string, number> = { Escape: 27, Enter: 13, ArrowDown: 40 };
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: keyName, code: keyName, windowsVirtualKeyCode: codes[keyName] });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: keyName, code: keyName, windowsVirtualKeyCode: codes[keyName] });
  };
  const type = async (page: Page, text: string) => page.send("Input.insertText", { text });
  const rows = (page: Page) => page.evaluate(`[...document.querySelectorAll('[data-testid=model-picker-model]')].map((el) => el.dataset.instance + '/' + el.dataset.model)`) as Promise<Array<string>>;
  const openPicker = async (page: Page) => {
    await page.waitFor("[data-testid=bot-model]", { timeout: 20_000 });
    await page.evaluate(press(q("[data-testid=works-with-model] [data-testid=bot-model]")));
    await page.waitFor("[data-testid=model-picker]", { timeout: 5000 });
    await sleep(400);
  };
  // The Bot panel's Details › Model row (shell design §4): the picker in place; a pick saves at once.
  const editPage = async (page: Page, slug: string) => {
    await page.goto(`${web}/bots/${slug}`);
    await page.waitFor("[data-testid=composer-input]", { timeout: 30_000 }).catch(() => undefined);
    await sleep(800);
    if (!((await page.evaluate(`!!document.querySelector('[data-testid=bot-panel]')`)) as boolean)) await page.click("[data-testid=chat-pill-toggle]");
    await page.waitFor("[data-testid=works-with-model] [data-testid=bot-model]", { timeout: 30_000 });
    await sleep(800);
  };
  // The panel's picker writes the Bot's model on the pick (no Save): wait for it to land.
  const save = async (_page: Page) => {
    await sleep(2500);
  };
  const theme = (page: Page, dark: boolean) => page.evaluate(`document.documentElement.classList.toggle('dark', ${dark}), 'ok'`);

  const desk = await open(1440);
  await editPage(desk, chief.slug);
  await openPicker(desk);
  const focused = (await desk.evaluate(`document.activeElement?.closest('[data-testid=model-picker]') !== null && document.activeElement?.tagName === 'INPUT'`)) as boolean;
  check("the picker opens from the Model pill with the search focused", focused);
  // The Fallback row (docs/design/fallback.md): there, reading None until the owner picks one (fallback-e2e drives it).
  check("the Fallback row reads None until a fallback is picked", ((await desk.evaluate(`${q("[data-testid=works-with-fallback] [data-testid=bot-fallback]")}?.textContent?.trim() ?? null`)) as string | null) === "None");
  const groups = (await desk.evaluate(`[...document.querySelectorAll('[data-testid=model-picker-group]')].map((el) => el.textContent)`)) as Array<string>;
  check("both providers are listed, each with its state", groups.length >= 2 && groups.some((text) => text.includes("Second fake")), groups);
  check("the current row names the Bot's model", ((await desk.evaluate(`${q("[data-testid=model-picker-current]")}?.textContent ?? ''`)) as string).includes("model"));
  for (const dark of [true, false]) {
    await theme(desk, dark);
    await sleep(300);
    await desk.screenshot(path.join(out, `picker-1440-${dark ? "dark" : "light"}.png`));
  }
  await theme(desk, true);
  await type(desk, "slow");
  await sleep(500);
  const filtered = await rows(desk);
  check("typing filters across providers", filtered.length === 2 && filtered.some((row) => row.startsWith(`${FAKE.instanceId}/`)) && filtered.some((row) => row.startsWith(`${SECOND}/`)), filtered);
  await desk.screenshot(path.join(out, "picker-1440-dark-search.png"));
  await key(desk, "Escape");
  await sleep(500);
  check("Escape closes it", !((await desk.evaluate(`!!${q("[data-testid=model-picker]")}`)) as boolean));

  // This Bot: pick the second fake's slow model, save; only this Bot moves, the starting model stays.
  const prefsBefore = await desk.evaluate(`localStorage.getItem('openbots.prefs.v1')`);
  await openPicker(desk);
  await desk.evaluate(press(`document.querySelector('[data-testid=model-picker-model][data-instance=${SECOND}][data-model=fake-slow]') ?? [...document.querySelectorAll('[data-testid=model-picker-more]')].pop()`));
  await sleep(400);
  if ((await desk.evaluate(`!!${q("[data-testid=model-picker]")}`)) as boolean) {
    await desk.evaluate(press(q(`[data-testid=model-picker-model][data-instance=${SECOND}][data-model=fake-slow]`)));
    await sleep(400);
  }
  check("This Bot: the pill shows the pick", ((await desk.evaluate(`${q("[data-testid=bot-model]")}?.dataset.instance`)) as string) === SECOND);
  await save(desk);
  const chiefModel = await until("chief moved", () => modelOfBot(chief.slug), (value) => value === `${SECOND}/fake-slow`, 15_000).catch(() => modelOfBot(chief.slug));
  check("This Bot writes this Bot's model", chiefModel === `${SECOND}/fake-slow`, chiefModel);
  check("This Bot leaves the other Bots and the starting model alone", (await modelOfBot(inbox.slug)) === "fake/default" && (await desk.evaluate(`localStorage.getItem('openbots.prefs.v1')`)) === prefsBefore);

  // Effort: High, saved; T3's project default and the home chat carry it; a turn sends it to the agent.
  await openPicker(desk);
  await desk.evaluate(press(q("[data-testid=model-picker-effort]")));
  await sleep(500);
  await desk.evaluate(press(q("[data-testid=model-picker-effort-high]")));
  await sleep(500);
  await key(desk, "Escape");
  await sleep(300);
  if ((await desk.evaluate(`!!${q("[data-testid=model-picker]")}`)) as boolean) await key(desk, "Escape");
  check("the pill shows the effort", ((await desk.evaluate(`${q("[data-testid=bot-model]")}?.textContent ?? ''`)) as string).includes("High"));
  await save(desk);
  const thread = await until(
    "home chat on High",
    () => withT3Script(t3(), (client) => client.thread(chief.threadId)),
    (view) => JSON.stringify((view as { model?: unknown }).model ?? null).includes("high"),
    15_000,
  ).catch(() => withT3Script(t3(), (client) => client.thread(chief.threadId)));
  check("the effort is stored on the Bot's home chat (T3's model options)", JSON.stringify((thread as { model?: unknown }).model ?? null).includes("high"), (thread as { model?: unknown }).model);
  await withT3Script(t3(), (client) => client.send(chief.threadId, "hello"));
  const traced = await until(
    "agent got thought_level=high",
    async () => fs.readdirSync(traceDir).flatMap((file) => fs.readFileSync(path.join(traceDir, file), "utf8").split("\n")).filter((line) => line.includes('"configId":"thought_level"')),
    (lines) => lines.some((line) => line.includes('"value":"high"')),
    45_000,
  ).catch(() => [] as Array<string>);
  check("a turn sends the effort to the agent", traced.some((line) => line.includes('"value":"high"')), traced);

  // Every Bot from Scout: asks first (Chief moved off the starting model; Inbox follows it... and so does Scout itself).
  await editPage(desk, inbox.slug);
  await openPicker(desk);
  await desk.evaluate(press(q("[data-testid=model-picker-scope-every]")));
  await sleep(300);
  await desk.evaluate(press(q(`[data-testid=model-picker-model][data-instance=fake][data-model=fake-slow]`) + ` ?? [...document.querySelectorAll('[data-testid=model-picker-more]')][0]`));
  await sleep(400);
  if (!((await desk.evaluate(`!!${q("[data-testid=model-picker-notice]")}`)) as boolean) && ((await desk.evaluate(`!!${q("[data-testid=model-picker]")}`)) as boolean)) {
    await desk.evaluate(press(q(`[data-testid=model-picker-model][data-instance=fake][data-model=fake-slow]`)));
    await sleep(400);
  }
  const notice = (await desk.evaluate(`${q("[data-testid=model-picker-notice]")}?.textContent ?? null`)) as string | null;
  const asked = notice !== null;
  check("Every Bot asks before moving two other Bots", asked && notice!.includes("2 other Bots"), notice);
  say(`  every-bot notice: ${notice}`);
  await desk.screenshot(path.join(out, "picker-1440-dark-every.png"));
  const inView = (await desk.evaluate(`(() => { const r = document.querySelector('[data-testid=model-picker]').getBoundingClientRect(); return r.bottom <= innerHeight; })()`)) as boolean;
  check("with the confirmation showing it still ends inside the window", inView);
  if (asked) await desk.evaluate(press(q("[data-testid=model-picker-confirm-every]")));
  await sleep(4000);
  const prefs = JSON.parse(((await desk.evaluate(`localStorage.getItem('openbots.prefs.v1')`)) as string | null) ?? "{}") as { defaultModel?: { instanceId: string; model: string } | null };
  check("Every Bot sets the starting model", prefs.defaultModel?.instanceId === "fake" && prefs.defaultModel.model === "fake-slow", prefs.defaultModel);
  const scoutModel = await until("scout moved", () => modelOfBot(scout.slug), (value) => value === "fake/fake-slow", 20_000).catch(() => modelOfBot(scout.slug));
  check("Every Bot moves the Bots on the old starting model", scoutModel === "fake/fake-slow" && (await modelOfBot(fourth.slug)) === "fake/fake-slow", scoutModel);
  check("Every Bot leaves a Bot set on purpose alone", (await modelOfBot(chief.slug)) === `${SECOND}/fake-slow`);
  await save(desk);
  check("Every Bot moves this Bot too (after Save)", (await until("inbox", () => modelOfBot(inbox.slug), (value) => value === "fake/fake-slow", 15_000).catch(() => modelOfBot(inbox.slug))) === "fake/fake-slow");

  // Set up (claude-bots is off on a dev stack): goes where Settings sends people today.
  await editPage(desk, chief.slug);
  await openPicker(desk);
  const setUp = (await desk.evaluate(`[...document.querySelectorAll('[data-testid=model-picker-set-up]')].map((el) => el.textContent)`)) as Array<string>;
  if (setUp.length > 0) {
    await desk.evaluate(press(q("[data-testid=model-picker-set-up]")));
    await sleep(1500);
    const where = (await desk.evaluate("location.pathname + location.hash")) as string;
    // claude-bots is the one off here: its Set up is setup's Connect Claude card.
    check("Set up opens today's flow (Connect Claude in setup, or Settings for Codex)", where.startsWith("/welcome") || (where.startsWith("/settings") && where.includes("usage")), { setUp, where });
  } else say("  (no provider to set up on this stack)");

  // The default effort. The starting model is now Every Bot's pick (fake-slow, no effort stored):
  // Settings shows it at Medium, a new Bot starts there, and its first turn sends the level.
  const settings = async () => {
    await desk.goto(`${web}/settings?row=default-model#general`);
    await desk.waitFor("[data-testid=default-model]", { timeout: 30_000 });
    await sleep(1200);
  };
  await settings();
  const startingText = (await desk.evaluate(`${q("[data-testid=default-model]")}?.textContent ?? ''`)) as string;
  check("Settings shows the starting model with its effort", /· Medium$/.test(startingText.trim()), startingText);
  check("no Bot is counted while they all run on it", !((await desk.evaluate(`!!${q("[data-testid=default-model-others]")}`)) as boolean));
  for (const dark of [true, false]) {
    await theme(desk, dark);
    await sleep(300);
    await desk.screenshot(path.join(out, `settings-starting-1440-${dark ? "dark" : "light"}.png`));
  }
  await theme(desk, true);

  await desk.goto(`${web}/bots/new`);
  await desk.waitFor("[data-testid=template-create-inbox-triage]", { timeout: 30_000 });
  await sleep(1200);
  const tileInstance = (await desk.evaluate(`${q("[data-testid=template-tiles]")}?.dataset.instance ?? null`)) as string | null;
  if (tileInstance !== "fake") throw new Error(`refusing to create a Bot on ${tileInstance}`);
  await desk.evaluate(press(q("[data-testid=template-create-inbox-triage]")));
  await desk.waitFor("[data-testid=template-preview-create]", { timeout: 10_000 });
  await sleep(400);
  await desk.evaluate(press(q("[data-testid=template-preview-create]")));
  const made = await until("the new Bot's chat", () => desk.evaluate("location.pathname") as Promise<string>, (where) => /^\/bots\/[^/]+$/.test(where) && !where.endsWith("/new"), 30_000);
  const madeSlug = decodeURIComponent(made.split("/")[2]!);
  const madeState = await until("its BotState", async () => {
    const read = await control.botState(madeSlug);
    return read.ok ? (read.value as { homeThreadId?: string; providerInstanceId?: string; model?: string }) : null;
  }, (value) => typeof value?.homeThreadId === "string", 20_000);
  const madeThread = (await withT3Script(t3(), (client) => client.thread(madeState!.homeThreadId!))) as { model?: { instanceId: string; model: string; options?: ReadonlyArray<{ id: string; value: unknown }> } };
  check(
    "a new Bot starts on the starting model at Medium (its home chat in T3)",
    madeThread.model?.instanceId === "fake" && madeThread.model.model === "fake-slow" && (madeThread.model.options ?? []).some((option) => option.id === "thought_level" && option.value === "medium"),
    madeThread.model,
  );
  await editPage(desk, madeSlug);
  const madePill = await until("its Details pill", () => desk.evaluate(`${q("[data-testid=works-with-model] [data-testid=bot-model]")}?.textContent ?? ''`) as Promise<string>, (text) => text.includes("Medium"), 15_000).catch(
    () => desk.evaluate(`${q("[data-testid=works-with-model] [data-testid=bot-model]")}?.textContent ?? ''`) as Promise<string>,
  );
  check("its Details panel agrees: the model at Medium", madePill.includes("Medium"), madePill);
  await desk.screenshot(path.join(out, "new-bot-details-1440-dark.png"));
  const mediumLines = () => fs.readdirSync(traceDir).flatMap((file) => fs.readFileSync(path.join(traceDir, file), "utf8").split("\n")).filter((line) => line.includes('"configId":"thought_level"') && line.includes('"value":"medium"'));
  const mediumBefore = mediumLines().length;
  await withT3Script(t3(), (client) => client.send(madeState!.homeThreadId!, "hello"));
  const mediumAfter = await until("agent got thought_level=medium", async () => mediumLines().length, (count) => count > mediumBefore, 45_000).catch(() => mediumLines().length);
  check("its first turn sends Medium to the agent", mediumAfter > mediumBefore, { mediumBefore, mediumAfter });

  // A Bot on another model (seeded on fake/default, no effort): counted under the row, moved on a tap.
  const taken = [chief.slug, inbox.slug, scout.slug, fourth.slug, madeSlug];
  const stray = await seed("research-analyst", taken);
  await settings();
  const others = await until("the count under the row", () => desk.evaluate(`${q("[data-testid=default-model-others]")}?.textContent ?? null`) as Promise<string | null>, (text) => text !== null, 20_000).catch(() => null);
  check("Settings counts the Bot on another model", others !== null && others.startsWith("1 Bot uses another model or effort."), others);
  await desk.screenshot(path.join(out, "settings-starting-others-1440-dark.png"));
  await desk.evaluate(press(q("[data-testid=default-model-move]")));
  const strayModel = await until("the stray Bot moved", () => modelOfBot(stray.slug), (value) => value === "fake/fake-slow", 30_000).catch(() => modelOfBot(stray.slug));
  check("Move it moves that Bot to the starting model", strayModel === "fake/fake-slow", strayModel);
  const strayThread = (await until(
    "its home chat at Medium",
    () => withT3Script(t3(), (client) => client.thread(stray.threadId)),
    (view) => JSON.stringify((view as { model?: unknown }).model ?? null).includes("medium"),
    15_000,
  ).catch(() => withT3Script(t3(), (client) => client.thread(stray.threadId)))) as { model?: unknown };
  check("...at Medium (its home chat in T3)", JSON.stringify(strayThread.model ?? null).includes('"medium"'), strayThread.model);
  const gone = await until("the count goes", () => desk.evaluate(`!!${q("[data-testid=default-model-others]")}`) as Promise<boolean>, (shown) => !shown, 20_000).then(
    () => true,
    () => false,
  );
  check("then the line goes", gone);

  const phone = await open(390);
  await editPage(phone, chief.slug);
  await openPicker(phone);
  for (const dark of [true, false]) {
    await theme(phone, dark);
    await sleep(300);
    await phone.screenshot(path.join(out, `picker-390-${dark ? "dark" : "light"}.png`));
  }
  const fits = (await phone.evaluate(`(() => { const r = ${q("[data-testid=model-picker]")}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()`)) as boolean;
  check("on a phone it fits the screen", fits);
  const errors = [...desk.consoleErrors, ...phone.consoleErrors].filter((line) => !/favicon|ERR_CONNECTION_REFUSED/.test(line));
  check("no console errors", errors.length === 0, errors.slice(0, 5));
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
const failed = results.filter((result) => !result.ok);
say(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(exitCode !== 0 || failed.length > 0 ? 1 : 0);
