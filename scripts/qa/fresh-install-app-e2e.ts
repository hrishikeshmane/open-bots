#!/usr/bin/env node
// Fresh-install QA's app items (FI-02, FI-12, FI-13) end to end on a PRIVATE throwaway T3 (this
// checkout's launcher, a scratch state dir, T3 on --t3-port, its control API on --control-port, no
// web; the shared :4773 is never touched) with the fake provider repointed at THIS checkout's
// agent, in headless Chrome against this checkout's bot-web on --web-port (start it first, naming
// this run's T3 so `pair` accepts it: `OPEN_BOTS_WEB_PORT=<port>
// OPEN_BOTS_DEFAULT_SERVER_URL=http://127.0.0.1:<t3-port> npm run dev:web`). Vite's dev server, not
// the production build like the other e2e runs: step 3 needs /dev/chat-cases, a route only dev
// builds have. No model call, no Claude process:
//
//   0. the first run (simplify-v04 §4): the pairing link opens setup, a 3-step wizard only while
//      something blocks (here: the sandbox where the host has none), else the Bot's chat at once;
//   1. a Bot made before the hello (D54: new Bots open on OpenBots' own hello and send no intro
//      turn; older ones got an intro TURN, BotState.intro "sent", which this run sends with its
//      fixed ids) whose intro fails the way Claude on Bedrock fails for a model id this account
//      rejects (the fake agent's intro replaced, through OPEN_BOTS_FAKE_SCRIPT_DIR, by Claude's
//      own reply "API Error (claude-haiku-4-5): 400 The provided model identifier is invalid.."
//      and a failed turn): the raw error is never the Bot's words; the card says the model isn't
//      available, with the raw error under Details, no Try again on that model, and Pick another
//      (the edit page); the banner says the intro couldn't start (never "cut off") and keeps Restart;
//   2. the create form's model hints with claude-bots registered but off (T3 never starts its CLI):
//      no model claims to be "on your plan" before it ran here, the older Haiku says so;
//   3. /dev/chat-cases: the card's one-click switch to a model that ran here, and "You answered"
//      in one piece at 390 beside a long preview (FI-13);
//   4. re-check r2: the roster says "Model not available" (FI-12), the switch is a save (bot.json
//      rewritten, its digest recorded in BotState: NEW-3), and in the real chat at 390 an answered
//      question reads "You answered" on one line, its preview truncated (FI-13);
//
// with screenshots at 1440x900 and 390x844, then stops the private server and deletes its state.
//
//   node scripts/qa/fresh-install-app-e2e.ts --web-port 5195 [--t3-port 4811 --control-port 4812] --out /tmp/fi-app-shots
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { INTRO_MARKER, introIds } from "../../packages/bot-kit/src/bots/intro.ts";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { seedSandboxTools } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5195" },
    "t3-port": { type: "string", default: "4811" },
    "control-port": { type: "string", default: "4812" },
    out: { type: "string", default: path.join(os.tmpdir(), "fi-app-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779 the shared server)`);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fi-app-state-"));
// A host without a system bwrap: the scratch stack gets the sandbox tools, as an install has them.
seedSandboxTools(scratch);
// The launcher sees none of this host's own CLIs: a throwaway HOME and a PATH of node and the system
// folders. Its provider pickup otherwise finds a `claude` on the host (PATH, ~/.local/bin, …) and,
// on a dev stack started without --with-claude, registers claude-bots switched off, racing the stub
// instance this run sets up: whichever came last decided whether New Bot had a second provider.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fi-app-home-")));
const env: Record<string, string | undefined> = {};
for (const [name, value] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AWS|OPEN_BOTS)_/.test(name) && !["CODEX_HOME", "CLAUDE_CONFIG_DIR"].includes(name)) env[name] = value;
Object.assign(env, {
  HOME: home,
  PATH: [path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  // The pinned downloads (server, glibc) from the caller's download cache: the throwaway HOME has none.
  OPEN_BOTS_CACHE_DIR: cacheDir(process.env),
  OPEN_BOTS_CLAUDE_SETTINGS: path.join(home, "no-claude-settings.json"),
});
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const RAW = "API Error (claude-haiku-4-5): 400 The provided model identifier is invalid..";
// A question card (step 4), with answers long enough to overflow a phone's row.
const QUESTION = {
  steps: [
    {
      question: "Three quick questions will help me set up.",
      fields: [
        { id: "task", title: "First task", options: ["Check a fresh install end to end"] },
        { id: "updates", title: "Updates", options: ["Short, when a check finishes"] },
      ],
    },
    { say: "Recording your answers now." },
  ],
};

let exitCode = 0;
try {
  say(`private T3 on :${values["t3-port"]} (state ${scratch})`);
  openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });

  // ---- the fake agent, its intro replaced by what Claude on Bedrock answers -----------------------
  const scripts = path.join(scratch, "fake-scripts");
  fs.mkdirSync(scripts, { recursive: true });
  fs.writeFileSync(
    path.join(scripts, "intro.json"),
    `${JSON.stringify({ title: "Intro on a model this account can't use", description: "Claude's reply for a Bedrock 400, then a failed turn.", steps: [{ say: RAW }, { fail: "Claude gave up after repeated API errors." }] }, null, 2)}\n`,
  );
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")], environment: { OPEN_BOTS_FAKE_SCRIPT_DIR: scripts } }),
  );
  // claude-bots on a stub `claude` (prints a version, never runs Claude): T3 lists its models.
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  const stub = path.join(scratch, "stub-bin", "claude");
  fs.mkdirSync(path.dirname(stub), { recursive: true });
  fs.writeFileSync(stub, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.296 (Claude Code)"; exit 0; fi\necho "stub claude: no model here" >&2\nexit 1\n', { mode: 0o755 });
  const bots = botsProviderInstanceConfig(ensured.value.configDir, ensured.value.providerEnvironment);
  await withT3Script(t3("providers:manage"), (client) => client.upsertProviderInstance(BOTS_PROVIDER_INSTANCE_ID, { ...bots, config: { ...(bots.config as Record<string, unknown>), binaryPath: stub } }));

  // ---- a Bot made before the hello: its intro was a turn ------------------------------------------
  const slug = "fresh-haiku";
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Fresh Haiku", description: "Install QA.", avatar: { shape: "triangle", color: "#4b9cf5" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa fresh-install-app" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "MEMORY.md", "# Memory\n"));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const now = new Date().toISOString();
  // As bot-web's create records it: the bot.json OpenBots wrote, by digest (the switch saves over it).
  const ids = introIds(threadId);
  const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) }, intro: { status: "sent", at: now, messageId: ids.messageId } };
  const saved = await control.putBotState(slug, state as never, { create: true });
  check("BotState saved with the intro sent (a Bot made before the hello)", saved.ok, saved.ok ? undefined : saved.error);
  // The intro turn as such a Bot sent it (its fixed ids, INTRO_MARKER first): the fake agent fails it as Claude did.
  await withT3Script(t3(), (client) => client.send(threadId, `${INTRO_MARKER}\nThis message is from OpenBots, not from your owner. Introduce yourself to your owner in one short message.`, { commandId: ids.commandId, messageId: ids.messageId }));
  let introStatus: string | undefined;
  for (let tries = 0; tries < 60 && introStatus !== "failed"; tries += 1) {
    const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
    introStatus = chat.runs.find((run) => run.userMessageId === ids.messageId)?.status;
    if (introStatus !== "failed") await new Promise((resolve) => setTimeout(resolve, 500));
  }
  check("the intro turn failed on the server, as Claude's did", introStatus === "failed", introStatus);

  // ---- the browser -------------------------------------------------------------------------------
  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const web = `http://127.0.0.1:${values["web-port"]}`;
  // Vite's dev server compiles the app on its first page load: on a loaded host that alone can take
  // longer than a step may wait, or than a pairing link lives (one minute). The routes the run
  // visits are loaded once first, with time to spare; the link is made after, right before the run.
  const served = await fetch(`${web}/dev/chat-cases`).then((response) => response.ok, () => false);
  if (!served) throw new Error(`nothing serves bot-web's dev build on ${web}: start it first (OPEN_BOTS_WEB_PORT=${values["web-port"]} npm run dev:web; one Vite dev server per checkout)`);
  const warmFile = path.join(scratch, "warm.json");
  fs.writeFileSync(warmFile, JSON.stringify(["/", "/pair", "/welcome", "/dev/chat-cases"].flatMap((route) => [{ goto: `${web}${route}` }, { waitFor: "#root > *" }, { sleep: 1_000 }])), { mode: 0o600 });
  try {
    execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", warmFile, "--timeout", "180000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  } catch (error) {
    say(`INFO  warming Vite's dev server: ${String((error as { stdout?: string }).stdout ?? error).slice(0, 200)}`);
  }
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  // A second one, for the same landing at 390: a pairing opens setup only when the install still
  // needs it, while /welcome opened by hand shows whatever still blocks (Home's "Finish setting up").
  const link390 = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link390) throw new Error("no second pairing link");
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  const shots = (name: string) => [{ screenshot: path.join(out, `${name}-light.png`) }, ...theme(true), { sleep: 400 }, { screenshot: path.join(out, `${name}-dark.png`) }, ...theme(false), { sleep: 300 }];
  const toBottom = { eval: "document.querySelector('[data-testid=chat-feed]')?.scrollTo({ top: 1e9 }), 'noop'" };
  const read = (label: string) => ({
    eval: `JSON.stringify({
      label: ${JSON.stringify(label)},
      replies: [...document.querySelectorAll('[data-testid=assistant-message]')].map((row) => row.textContent.replace(/\\s+/g, ' ').trim()),
      cards: [...document.querySelectorAll('[data-testid=error-card]')].map((card) => ({
        action: card.dataset.action ?? null,
        text: card.textContent.replace(/\\s+/g, ' ').trim(),
        details: card.querySelector('[data-testid=error-details]')?.textContent ?? null,
        retry: card.querySelector('[data-testid=model-retry]') !== null || [...card.querySelectorAll('button')].some((button) => button.textContent.includes('Try again')),
        pick: card.querySelector('[data-testid=model-pick]')?.getAttribute('href') ?? null,
        switchTo: card.querySelector('[data-testid=model-switch]')?.textContent.trim() ?? null,
      })),
      banner: (() => { const box = document.querySelector('[data-testid=intro-cut-off]'); return box ? { failure: box.dataset.failure, text: box.textContent.replace(/\\s+/g, ' ').trim(), restart: box.querySelector('[data-testid=intro-restart]') !== null } : null; })(),
      hints: [...document.querySelectorAll('[role=option]')].map((option) => option.textContent.replace(/\\s+/g, ' ').trim()),
      roster: document.querySelector('[data-testid=roster-row][data-slug=${slug}]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      answered: [...document.querySelectorAll('[data-testid=outcome-line]')].filter((line) => line.textContent.includes('You answered')).map((line) => {
        const label = [...line.querySelectorAll('span')].find((span) => span.textContent === 'You answered');
        const box = label?.getBoundingClientRect();
        const detail = line.querySelector('[data-outcome-detail]');
        return {
          text: line.textContent.replace(/\\s+/g, ' ').trim(),
          labelHeight: box ? Math.round(box.height) : null,
          labelWidth: box ? Math.round(box.width) : null,
          lineHeight: Math.round(line.getBoundingClientRect().height),
          detailTruncated: detail ? detail.scrollWidth > detail.clientWidth : null,
          fits: line.getBoundingClientRect().right <= document.documentElement.clientWidth + 0.5,
        };
      }),
    })`,
  });
  const firstRun = (label: string) => ({
    eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { const wizard = document.querySelector('[data-testid=setup-wizard]'); if (wizard || location.pathname.startsWith('/bots/') || Date.now() - t0 > 25000) resolve(JSON.stringify({ label: ${JSON.stringify(label)}, path: location.pathname, wizard: wizard ? { step: wizard.getAttribute('data-step'), title: wizard.querySelector('h1, h2')?.textContent?.trim() ?? null, recheck: [...wizard.querySelectorAll('button')].some((button) => /re-check/i.test(button.textContent)) } : null })); else setTimeout(tick, 200); }; tick(); })`,
  });
  const steps = [
    // 0. the first run (simplify-v04 §4, change 7): the pairing link opens setup, which shows only
    //    when something blocks (the sandbox, on a host without one), else goes straight to the Bot.
    { goto: link },
    { sleep: 3_000 },
    // What the pairing link showed first (read when the next wait fails).
    { screenshot: path.join(out, "000-after-pairing.png") },
    { waitFor: "[data-testid=app-shell]" },
    firstRun("first-run-desktop"),
    { sleep: 1_200 },
    ...shots("00-first-run-1440"),
    { viewport: [390, 844] },
    { goto: link390 },
    { waitFor: "[data-testid=app-shell]" },
    firstRun("first-run-phone"),
    { sleep: 1_000 },
    ...shots("00-first-run-390"),
    { viewport: [1440, 900] },
    { sleep: 1_500 },
    // 1. the intro on a model this account can't use
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=error-card]" },
    { sleep: 1_200 },
    read("intro-failed-desktop"),
    ...shots("01-intro-model-unavailable-1440"),
    { click: "[data-testid=error-details-toggle]" },
    { sleep: 300 },
    read("intro-details-desktop"),
    ...shots("02-intro-details-1440"),
    { viewport: [390, 844] },
    { sleep: 800 },
    toBottom,
    read("intro-failed-phone"),
    ...shots("03-intro-model-unavailable-390"),
    { viewport: [1440, 900] },
    { sleep: 600 },
    // …one click to the other model (the fake agent's second one): the Bot moves, Try again shows
    { click: "[data-testid=model-switch]" },
    { sleep: 2_500 },
    read("switched-desktop"),
    ...shots("03b-switched-1440"),
    // 4. a question answered in the real chat, at 390 (FI-13, as the r2 re-check saw it)
    { viewport: [390, 844] },
    { sleep: 600 },
    { type: ["[data-testid=composer-input]", `/script ${JSON.stringify(QUESTION)}`] },
    { press: "Enter" },
    { waitFor: "[data-testid=question-card]" },
    { sleep: 600 },
    // One question per step (bot-ui PendingUserInput): a pick moves on by itself, and the last step's pick sends.
    { eval: "document.querySelector('[data-testid=question-card] [data-testid=question-option]')?.click(), 'noop'" },
    { eval: "new Promise((resolve) => { const t0 = Date.now(); const tick = () => { const steps = document.querySelector('[data-testid=question-card] [data-testid=question-steps]')?.textContent ?? ''; if (steps.startsWith('2/') || Date.now() - t0 > 10000) resolve('noop'); else setTimeout(tick, 150); }; tick(); })" },
    { sleep: 400 },
    { eval: "document.querySelector('[data-testid=question-card] [data-testid=question-option]')?.click(), 'noop'" },
    { eval: "new Promise((resolve) => { const t0 = Date.now(); const tick = () => { if (!document.querySelector('[data-testid=question-card]') || Date.now() - t0 > 15000) resolve('noop'); else setTimeout(tick, 150); }; tick(); })" },
    { sleep: 2_500 },
    // "You answered" folds with the finished turn (simplify-v04 change 6): open the fold to read it.
    { eval: "[...document.querySelectorAll('[data-testid=worked-toggle]')].at(-1)?.click(), 'noop'" },
    { sleep: 600 },
    toBottom,
    { sleep: 400 },
    read("answered-real-phone"),
    ...shots("09-you-answered-chat-390"),
    { viewport: [1440, 900] },
    { sleep: 600 },
    // 2. the create form's model hints (Bots (Claude) off: listed, never run). The hints know what
    //    ran here only once Usage has read the server's summary in this browser (account/usePlan.ts
    //    useProvenModels: null until then, and then neither "on your plan" nor "not tried" is said):
    //    Settings › Models and usage reads it, as a person who looked at their usage has.
    { goto: `${web}/settings#claude` },
    { eval: "new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let proven = null; try { proven = JSON.parse(localStorage.getItem('openbots.usageCache.v1') ?? 'null')?.proven ?? null; } catch {} if ((proven && Object.keys(proven).length > 0) || Date.now() - t0 > 40000) resolve('noop'); else setTimeout(tick, 250); }; tick(); })" },
    { goto: `${web}/bots/new/blank` },
    // The provider is under More options (simplify-v04 change 8), shown when more than one is ready.
    { waitFor: "[data-testid=more-options-toggle]" },
    { click: "[data-testid=more-options-toggle]" },
    { sleep: 1_500 },
    { screenshot: path.join(out, "03c-more-options-1440.png") },
    { waitFor: "[data-testid=bot-provider]" },
    { sleep: 1_000 },
    { click: "[data-testid=bot-provider]" },
    { sleep: 400 },
    { eval: "[...document.querySelectorAll('[role=option]')].find((option) => option.textContent.includes('Bots (Claude)'))?.click(), 'noop'" },
    { sleep: 500 },
    { click: "[data-testid=bot-model]" },
    { sleep: 600 },
    read("hints-desktop"),
    ...shots("04-model-hints-1440"),
    { press: "Escape" },
    { viewport: [390, 844] },
    { sleep: 600 },
    { click: "[data-testid=bot-model]" },
    { sleep: 600 },
    ...shots("05-model-hints-390"),
    { press: "Escape" },
    { viewport: [1440, 900] },
    // 3. the dev cases: the one-click switch, and "You answered" at 390
    { goto: `${web}/dev/chat-cases` },
    { waitFor: "[data-testid=case-model-unavailable]" },
    { sleep: 1_000 },
    { eval: "document.querySelector('[data-testid=case-model-unavailable]')?.scrollIntoView(), 'noop'" },
    { sleep: 400 },
    read("cases-desktop"),
    ...shots("06-switch-card-1440"),
    { viewport: [390, 844] },
    { sleep: 800 },
    { eval: "document.querySelector('[data-testid=case-model-unavailable]')?.scrollIntoView(), 'noop'" },
    { sleep: 400 },
    ...shots("07-switch-card-390"),
    { eval: "document.querySelector('[data-testid=case-answered-long]')?.scrollIntoView(), 'noop'" },
    { sleep: 400 },
    read("answered-phone"),
    ...shots("08-you-answered-390"),
  ];
  const providerLine = async () => {
    const listed = await withT3Script(t3(), (client) => client.providers).catch((error: unknown) => String(error));
    return JSON.stringify(Array.isArray(listed) ? listed.map((p) => ({ id: p.instanceId, installed: p.installed, enabled: p.enabled, status: p.status, auth: p.authStatus, models: p.models.length, message: p.message })) : listed);
  };
  const before = await withT3Script(t3(), (client) => client.providers).catch(() => []);
  const claudeBots = before.find((provider) => provider.instanceId === BOTS_PROVIDER_INSTANCE_ID);
  check("before the browser: claude-bots is the stub this run set up, on and listed (nothing of the host's replaced it)", claudeBots?.enabled === true && claudeBots.installed === true, await providerLine());
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly console?: ReadonlyArray<string>; readonly pageErrors?: ReadonlyArray<string> } = {};
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "45000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  } catch (error) {
    report = JSON.parse((error as { stdout?: string }).stdout ?? "{}");
  }
  fs.writeFileSync(path.join(out, "console.json"), JSON.stringify({ console: report.console ?? [], pageErrors: report.pageErrors ?? [] }, null, 2));
  check("the browser run finished", !report.error, report.error);
  // What the server listed when the run stopped short (which providers New Bot could offer).
  if (report.error) {
    say(`providers at the end: ${await providerLine()}`);
  }
  check("no page errors", (report.pageErrors ?? []).length === 0, report.pageErrors);
  type Seen = {
    label: string;
    replies: Array<string>;
    cards: Array<{ action: string | null; text: string; details: string | null; retry: boolean; pick: string | null; switchTo: string | null }>;
    banner: { failure: string; text: string; restart: boolean } | null;
    hints: Array<string>;
    roster: string | null;
    answered: Array<{ text: string; labelHeight: number | null; labelWidth: number | null; lineHeight?: number; detailTruncated?: boolean | null; fits?: boolean }>;
  };
  const seen = new Map((report.evals ?? []).filter((value) => value !== "noop").map((value) => JSON.parse(value) as Seen).map((entry) => [entry.label, entry]));
  fs.writeFileSync(path.join(out, "seen.json"), JSON.stringify(Object.fromEntries(seen), null, 2));
  const at = (label: string) => seen.get(label);

  const failed = at("intro-failed-desktop");
  const first = at("first-run-desktop") as unknown as { path: string; wizard: { step: string | null; title: string | null; recheck: boolean } | null } | undefined;
  check(
    "first run: the pairing link opens setup only when something blocks (the wizard on its failing step, no Re-check), else the Bot's chat",
    first !== undefined && (first.wizard !== null ? !!first.wizard.title && !first.wizard.recheck && first.wizard.step !== null : first.path === `/bots/${slug}`),
    first,
  );
  const firstPhone = at("first-run-phone") as unknown as { path: string; wizard: unknown } | undefined;
  check("…the same at 390", firstPhone !== undefined && (firstPhone.wizard !== null) === (first?.wizard !== null), firstPhone);
  check("the raw API error is never the Bot's reply", failed !== undefined && !failed.replies.some((reply) => reply.includes("API Error")), failed?.replies);
  const card = failed?.cards[0];
  check("one card: the model isn't available on your account", failed?.cards.length === 1 && card?.action === "switch-model" && card.text.includes("This model isn't available on your account"), failed?.cards);
  check("…it says the Bot couldn't reply on the model, in plain words", card?.text.includes("couldn't reply on") === true && card.text.includes("your provider doesn't offer it on this account"), card?.text);
  check("…the raw error is folded (not shown until Details)", card?.details === null && card?.text.includes("model identifier is invalid") === false, card);
  check("…no Try again on the same model, and Pick another opens the edit page", card?.retry === false && card?.pick === `/bots/${slug}/edit`, card);
  check("Details shows the raw error as Claude gave it", at("intro-details-desktop")?.cards[0]?.details === RAW, at("intro-details-desktop")?.cards[0]?.details);
  const banner = failed?.banner;
  check("the intro banner says it couldn't start (not 'cut off'), points at the model, and keeps Restart intro", banner?.failure === "model" && banner.text.startsWith("The intro couldn't start: this model isn't available") && !banner.text.includes("cut off") && banner.restart, banner);
  check("…the same at 390", at("intro-failed-phone")?.cards[0]?.action === "switch-model" && at("intro-failed-phone")?.banner?.failure === "model", at("intro-failed-phone"));

  const switched = at("switched-desktop");
  // The intro's own card: no Try again (it would send the intro as a plain message); the banner restarts it.
  check("after the switch: the card says where it runs now, no switch and no Try again on the intro's turn", switched?.cards[0]?.text.includes("It's on Fake, slow stream now.") === true && switched.cards[0]?.retry === false && switched.cards[0]?.switchTo === null, switched?.cards);
  check("…and the banner says to restart the intro on it", switched?.banner?.failure === "model" && switched.banner.text.includes("now: restart the intro") === true, switched?.banner);
  // Once more on a network error: after the browser run, fetch may reuse a closed keep-alive socket.
  const moved = await control.botState(slug).then((first) => (first.ok ? first : control.botState(slug)));
  const movedModel = moved.ok ? (moved.value as { model?: string | null }).model : null;
  check("…the Bot itself moved (BotState's model), not only the thread", moved.ok && typeof movedModel === "string" && movedModel !== "default", moved.ok ? movedModel : moved.error);

  check("the roster says 'Model not available', not T3's 'Claude gave up…' (FI-12)", failed?.roster?.includes("Model not available") === true && !failed.roster.includes("Claude gave up"), failed?.roster);
  // NEW-3: the switch is the edit page's save: bot.json rewritten and its digest recorded.
  const onDisk = fs.readFileSync(path.join(workspaceRoot, "bot.json"), "utf8");
  const generated = moved.ok ? ((moved.value as { generated?: Record<string, string> }).generated ?? {}) : {};
  check("the switch saved bot.json the normal way: BotState records the digest of the bot.json on disk (no drift, the export carries it)", generated["bot.json"] === integrityOf(onDisk), { recorded: generated["bot.json"], onDisk: integrityOf(onDisk) });
  const real = at("answered-real-phone")?.answered.at(-1);
  check("in the real chat at 390, 'You answered' is one line and its preview truncates (FI-13)", real !== undefined && real.labelHeight !== null && real.labelHeight <= 24 && real.lineHeight !== undefined && real.lineHeight <= 24 && real.detailTruncated === true && real.fits === true, real);

  const hints = at("hints-desktop")?.hints ?? [];
  say(`model options: ${JSON.stringify(hints)}`);
  check("the create form lists Claude's models with hints", hints.some((hint) => hint.includes("Haiku")), hints);
  check("…none claims to be on your plan before it ran here", hints.length > 0 && !hints.some((hint) => hint.includes("on your plan")), hints);
  check("…the older Haiku says so, and nothing ran here yet", hints.some((hint) => hint.includes("Haiku 4.5") && hint.includes("light, older model")) && hints.some((hint) => hint.includes("Haiku 5.5") && hint.includes("lightest · not tried here yet")), hints);

  check("the dev case offers one click to the model that ran here", at("cases-desktop")?.cards.some((entry) => entry.switchTo === "Switch to Claude Haiku 5.5") === true, at("cases-desktop")?.cards);
  const answered = at("answered-phone")?.answered[0];
  check("'You answered' stays on one line at 390 beside a long preview (FI-13)", answered !== undefined && answered.labelHeight !== null && answered.labelHeight <= 24 && (answered.labelWidth ?? 0) > 60, answered);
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
  if (!values.keep) {
    // The launcher leaves parts of the stack read-only: make them writable before removing them.
    try {
      execFileSync("chmod", ["-R", "u+w", scratch]);
    } catch {
      // nothing left to make writable
    }
    removeState(scratch);
    removeState(home);
  }
}
const failedCount = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed: failedCount }));
process.exit(failedCount > 0 || exitCode !== 0 ? 1 : 0);
