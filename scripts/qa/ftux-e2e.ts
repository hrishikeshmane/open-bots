#!/usr/bin/env node
// OpenBot's first run (bot-kit bots/firstRun.ts, bot-web OpenBotStarter and
// features/chat/FirstRun.tsx) end to end in a headless browser, on a PRIVATE throwaway stack (this
// checkout's launcher, a scratch state dir, the server on --t3-port, its launcher API on
// --control-port, this checkout's production build on --web-port; the shared :4773/:4779/:5174 and
// the user's 3773/3774 are never touched) with THIS checkout's fake agent (no model call). Two
// fresh stacks, one after the other:
//   pick: 1. the first visit after pairing lands in OpenBot's chat (made then), not Home;
//         2. the hello, then what it sees, then the card of starter jobs, paced; no name question,
//            no field, nothing sent; BotState.firstRun moves to the card shown;
//         3. opened again: everything at once, nothing animating;
//         4. the job that needs Gmail says so and opens Connect apps; the last choice (by tap, and
//            by its key D) puts the cursor in the composer and sends nothing;
//         5. one tap on a job: exactly one user message with that job's words, and one reply; the
//            card goes; BotState.firstRun is done (picked);
//         6. opened again: the hello and what it saw, the message and the reply, no card.
//   type: a message typed before any pick ends the script (done, skipped) and is the one turn.
// "Opened again" leaves the chat for Home and comes back from the sidebar, so the chat mounts
// afresh from the stored state. Not location.reload(), and not a second browser: on this pin either
// loses a just-made Bot's chat ("There's no Bot called …") for minutes, on main too and first run
// or not (a known bug outside the first run).
//   --shots DIR: the first run at 1440×900 and 390×844, light and dark, before the pick and after
//   the first reply.
// Each stack is stopped and its state removed at the end (--keep keeps the state dirs).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/ftux-e2e.ts [--t3-port 4971 --control-port 4972 --web-port 5371] [--shots DIR] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { FIRST_RUN_COPY } from "../../packages/bot-kit/src/bots/firstRun.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4971" },
    "control-port": { type: "string", default: "4972" },
    "web-port": { type: "string", default: "5371" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; the others other stacks')`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const instance = "fake";
const agentLabel = "Fake agent";

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 240)})` : ""}\n`);
};

// ---- browser steps ------------------------------------------------------------------------------
type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false, ms: Date.now() - t0 })); else setTimeout(tick, 50); }; tick(); })`,
});
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const bubbles = `[...document.querySelectorAll('[data-testid=first-run]')].map((el) => el.dataset.bubble)`;
const bubbleText = (id: string) => `(${q(`[data-testid=first-run][data-bubble=${id}]`)}?.innerText.trim() ?? null)`;
const jobs = `[...document.querySelectorAll('[data-testid=first-run-job]')].map((el) => el.dataset.job + ':' + el.innerText.replace(/\\s+/g, ' ').replace(/^[A-D] /, '').trim())`;
const users = `[...document.querySelectorAll('[data-testid=user-message]')].map((el) => el.innerText.trim())`;
const replies = `document.querySelectorAll('[data-testid=assistant-message]').length`;
const focused = `(document.activeElement?.dataset?.testid ?? document.activeElement?.tagName ?? null)`;
/** The page's own launcher pairing (the private stack's): BotState.firstRun of the Bot on screen. */
const storedFirstRun = `(async () => { const slug = location.pathname.split('/')[2]; const entries = JSON.parse(localStorage.getItem('openbots:launcher-control:v2') || '{}'); const c = Object.values(entries)[0]; const r = await fetch(c.url + '/v1/bots/' + slug + '/state', { headers: { authorization: 'Bearer ' + c.token } }); if (!r.ok) return 'HTTP ' + r.status; const v = await r.json(); return v.firstRun ?? null; })()`;
const storedUntil = (name: string, test: string) =>
  probe(name, `new Promise((resolve) => { const t0 = Date.now(); const tick = async () => { const v = await ${storedFirstRun}; if ((v && (${test})) || Date.now() - t0 > 15000) resolve(v); else setTimeout(tick, 300); }; tick(); })`);
const rosterNames = `[...document.querySelectorAll('[data-testid=roster-row]')].map((el) => el.innerText.split('\\n')[0])`;
const NAME_QUESTION = /call you|call me|your name|my name/i;
const SHOT_SIZES = [
  ["1440x900-light", 1440, 900, false],
  ["1440x900-dark", 1440, 900, true],
  ["390x844-light", 390, 844, false],
  ["390x844-dark", 390, 844, true],
] as const;
const shots = (prefix: string, ready: string): Array<Step> =>
  values.shots
    ? SHOT_SIZES.flatMap(([label, width, height, dark]) => [
        { viewport: [width, height] },
        { dark },
        until(`shot.${prefix}.${label}`, ready),
        { sleep: 900 },
        { screenshot: path.join(values.shots!, `${prefix}-${label}.png`) },
      ])
    : [];

/** Where one browser ends and the next (a fresh profile, paired again) begins (unused while reloads lose the chat). */
const REOPEN: Step = { reopen: true };
/** Leaves OpenBot's chat for Home, then opens it again from the sidebar (see the header): a new chat view each time. */
const reopened: ReadonlyArray<Step> = [
  { eval: `(${q("[data-testid=chat-feed]")} && (${q("[data-testid=chat-feed]")}.dataset.qaOld = '1'), history.pushState({}, '', '/'), dispatchEvent(new PopStateEvent('popstate')), 'away')` },
  until("away", `!${q("[data-testid=chat-feed][data-qa-old]")}`, 10_000),
  { sleep: 500 },
  { eval: `(location.pathname.startsWith('/bots/openbot') ? 'there' : (${q("[data-testid=roster-row][data-slug=openbot]")}?.click(), 'clicked'))` },
  until("back", `location.pathname === '/bots/openbot' && !!${q("[data-testid=chat-feed]")}`, 15_000),
];

const pickSteps: Array<Step> = [];
// 1–2. The first visit after pairing: OpenBot's chat, its bubbles paced.
// Setup (onboarding's, not the first run's) shows first when something blocks the Bots on this
// host, such as a sign-in the fake stack doesn't have: it is skipped as a person would, with Esc.
const pastSetup: ReadonlyArray<Step> = [
  until("a.route", `location.pathname.startsWith('/bots/') || !!${q("[data-testid=setup-wizard]")}`, 30_000),
  probe("a.setup", `${q("[data-testid=setup-wizard]")}?.dataset.step ?? null`),
  { eval: `(${q("[data-testid=setup-wizard]")} ? (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) : false, 'ok')` },
];
pickSteps.push(
  ...pastSetup,
  probe("a.landed", `new Promise((resolve) => { const t0 = Date.now(); const tick = () => (location.pathname.startsWith('/bots/') || Date.now() - t0 > 30000 ? resolve(location.pathname) : setTimeout(tick, 100)); tick(); })`),
  until("a.hello", `${bubbles}.includes('hello')`),
  probe("a.hello.only", bubbles),
  until("a.noticed", `${bubbles}.includes('noticed')`, 8000),
  probe("a.noticed.before.card", `!${bubbles}.includes('jobs')`),
  until("a.jobs", `${bubbles}.includes('jobs')`, 5000),
  probe("a.texts", `[${bubbleText("hello")}, ${bubbleText("noticed")}, ${bubbleText("jobs")}]`),
  probe("a.jobs.list", jobs),
  probe("a.group", `(() => { const g = ${q("[data-testid=first-run][data-bubble=jobs]")}; return g ? { role: g.getAttribute('role'), label: document.getElementById(g.getAttribute('aria-labelledby'))?.textContent ?? null, buttons: g.querySelectorAll('button[data-testid=first-run-job]').length } : null; })()`),
  probe("a.names", `new RegExp(${JSON.stringify(NAME_QUESTION.source)}, 'i').test(document.querySelector('[data-testid=chat-feed]')?.innerText ?? '')`),
  probe("a.fields", `document.querySelectorAll('[data-testid=first-run] input, [data-testid=first-run] textarea').length`),
  probe("a.composer", `!${q("[data-testid=composer-input]")}?.disabled`),
  probe("a.empty", `!!${q("[data-testid=chat-empty]")}`),
  probe("a.userBubbles", `document.querySelectorAll('[data-testid=user-message]').length`),
  probe("a.roster", rosterNames),
  storedUntil("a.state", "v.step === 'bot-name'"),
  // A name set in Settings (the first run asks none): the account row then shows it, not the computer's name.
  probe("a.owner", `(async () => { const c = Object.values(JSON.parse(localStorage.getItem('openbots:launcher-control:v2') || '{}'))[0]; const r = await fetch(c.url + '/v1/owner', { method: 'PUT', headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Sam Rivera' }) }); return r.status; })()`),
);
// 3. Opened again: everything at once, nothing moving.
pickSteps.push(
  ...reopened,
  // The chat shows late here (the server's bug in the header); from the moment it shows, the script is all there.
  until("b.chat", `!!${q("[data-testid=first-run]")}`, 150_000),
  probe("b.all", `${bubbles}.join() === 'hello,noticed,jobs'`),
  probe("b.moving", `document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('[data-row-key^="first-run:"]')).length`),
);
pickSteps.push(...shots("before-pick", `${bubbles}.join() === 'hello,noticed,jobs'`), { viewport: [1440, 900] }, { dark: false }, { sleep: 500 });
// 4. The job that needs an app opens Connect apps; the last choice gives the composer, by tap and by key.
pickSteps.push(
  probe("c.needs", `${q("[data-testid=first-run-job][data-job=inbox]")}?.innerText.includes(${JSON.stringify(FIRST_RUN_COPY.needs("Gmail"))}) ?? null`),
  { eval: `(${q("[data-testid=first-run-job][data-job=inbox]")}?.click(), 'clicked')` },
  until("c.dialog", `!!${q("[data-testid=connect-apps-dialog]")}`, 10_000),
  { press: "Escape" },
  until("c.closed", `!${q("[data-testid=connect-apps-dialog]")}`, 5000),
  probe("c.where", `location.pathname + location.search + location.hash`),
  { click: "[data-testid=first-run-job][data-job=other]" },
  { sleep: 300 },
  probe("c.active", `(() => { const a = document.activeElement; return a ? a.tagName + ' ' + (a.dataset?.testid ?? '') + ' ' + (a.getAttribute('aria-label') ?? '') : null; })()`),
  until("c.other.tap", `${focused} === 'composer-input'`, 3000),
  { eval: "(document.activeElement?.blur(), 'blurred')" },
  { press: "d" },
  until("c.other.key", `${focused} === 'composer-input'`, 3000),
  { sleep: 600 },
  probe("c.sent", `document.querySelectorAll('[data-testid=user-message]').length`),
  probe("c.still", bubbles),
  { eval: "(document.activeElement?.blur(), 'blurred')" },
);
// 5. One tap on a job: one message, one reply.
pickSteps.push(
  probe("d.job", `(() => { const el = ${q("[data-testid=first-run-job][data-job=research]")}; return el ? el.dataset.job : null; })()`),
  { click: "[data-testid=first-run-job][data-job=research]" },
  until("d.user", `${users}.length === 1`),
  until("d.reply", `${replies} >= 1`, 30_000),
  { sleep: 1500 },
  probe("d.users", users),
  probe("d.bubbles", bubbles),
  storedUntil("d.state", "v.step === 'done'"),
);
// 6. Opened again: no replay, no card.
pickSteps.push(
  ...reopened,
  until("e.all", `${bubbles}.join() === 'hello,noticed' && ${replies} >= 1`, 150_000),
  probe("e.users", users),
  ...shots("after-reply", `${bubbles}.join() === 'hello,noticed' && ${replies} >= 1`),
);

const TYPED = "Hello. What can you do?";
const typeSteps: Array<Step> = [
  ...pastSetup,
  until("t.jobs", `${bubbles}.includes('jobs')`, 30_000),
  { type: ["[data-testid=composer-input]", TYPED] },
  { press: "Enter" },
  until("t.user", `${users}.length === 1`),
  until("t.reply", `${replies} >= 1`, 30_000),
  until("t.gone", `!${bubbles}.includes('jobs')`, 5000),
  probe("t.users", users),
  storedUntil("t.state", "v.step === 'done'"),
  ...reopened,
  until("t.reload", `${bubbles}.join() === 'hello,noticed' && ${replies} >= 1`, 150_000),
];

interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly pageErrors: ReadonlyArray<unknown>;
  readonly screenshots: ReadonlyArray<string>;
  readonly error?: string;
}
interface Run {
  readonly got: (name: string) => unknown;
  readonly ms: (name: string) => number | undefined;
  readonly report: Report;
  /** OpenBot's home chat as the server has it: the owner's messages and whether a turn runs. */
  readonly thread: { readonly users: ReadonlyArray<string>; readonly turns: number; readonly running: boolean } | null;
  readonly bots: ReadonlyArray<string>;
  readonly intro: unknown;
}

/** A fresh private stack with no Bots, `steps` after pairing, then the server's side; always stopped. */
async function onFreshStack(label: string, steps: ReadonlyArray<Step>): Promise<Run> {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `openbots-ftux-e2e-${label}-`)));
  const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
  for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
  const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = (...scopes: Array<string>) => {
    if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const stepsFile = path.join(scratch, "steps.json");
  try {
    process.stdout.write(`[${label}] private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})\n`);
    openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
    const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
    await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
      client.upsertLocalAcpInstance({ instanceId: instance, displayName: agentLabel, commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
    );
    const providers = (await withT3Script(t3(), (client) => client.providers)) as ReadonlyArray<{ instanceId: string; displayName: string | null; enabled: boolean }>;
    const agent = providers.find((provider) => provider.instanceId === instance && provider.enabled);
    if (!agent || (agent.displayName ?? "") !== agentLabel) throw new Error(`no enabled provider instance ${instance} named ${agentLabel}`);
    // The guard: OpenBot is made on the default model's instance; only the fake agent may be one here.
    const enabled = providers.filter((provider) => provider.enabled).map((provider) => provider.instanceId);
    if (enabled.some((id) => id !== instance && id !== "codex-bots" && id !== "claude-bots")) process.stdout.write(`note: other enabled instances ${JSON.stringify(enabled)}\n`);
    // A fake Executor with Gmail and Google Calendar not signed in (Stripe is): the card's inbox
    // job says it needs Gmail. (A host that can't run apps offers no app job: firstRun.test.ts.)
    const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as { apps: Array<Record<string, unknown>> };
    for (const app of fixture.apps.filter((candidate) => candidate.slug === "gmail" || candidate.slug === "google-calendar")) {
      app.failWith = "AccountRequired";
      app.accounts = {};
    }
    const fixtureFile = path.join(scratch, "fixture.json");
    fs.writeFileSync(fixtureFile, JSON.stringify(fixture));
    openbots("executor", "setup", "--fake", "--fixture", fixtureFile);
    const before = await control.listBots();
    check(`[${label}] an install with no Bots`, before.ok && before.value.bots.length === 0, before.ok ? before.value.bots.map((bot) => bot.slug) : before.error);

    const pairLink = () => {
      const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
      if (!link) throw new Error("no pairing link");
      return link;
    };
    // One browser per session (split at REOPEN), each paired with its own link just before it runs.
    const sessions: Array<Array<Step>> = [[]];
    for (const step of steps) {
      if (step === REOPEN) sessions.push([]);
      else sessions.at(-1)!.push(step);
    }
    const report: { evals: Array<unknown>; pageErrors: Array<unknown>; screenshots: Array<string>; error?: string } = { evals: [], pageErrors: [], screenshots: [] };
    for (const [index, session] of sessions.entries()) {
      const opening = index === 0 ? [] : pastSetup;
      fs.writeFileSync(stepsFile, JSON.stringify([{ viewport: [1440, 900] }, { dark: false }, { goto: pairLink() }, { waitFor: "[data-testid=app-shell]" }, ...opening, ...session]), { mode: 0o600 });
      let part: Report;
      try {
        part = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", stepsFile, "--timeout", "180000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
      } catch (error) {
        const stdout = (error as { stdout?: string }).stdout;
        part = stdout ? (JSON.parse(stdout) as Report) : { evals: [], pageErrors: [], screenshots: [], error: String(error) };
      } finally {
        fs.rmSync(stepsFile, { force: true });
      }
      report.evals.push(...part.evals);
      report.pageErrors.push(...part.pageErrors);
      report.screenshots.push(...part.screenshots);
      if (part.error !== undefined) report.error = `${report.error ?? ""}[browser ${index + 1}] ${part.error} `;
    }
    const seen = new Map<string, unknown>();
    const timing = new Map<string, number>();
    for (const value of report.evals) {
      if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
      const parsed = JSON.parse(value) as { name: string; value: unknown; ms?: number };
      seen.set(parsed.name, parsed.value);
      if (parsed.ms !== undefined) timing.set(parsed.name, parsed.ms);
    }
    // The server's side: OpenBot's one chat, what the owner sent and how many turns ran.
    const bots = await control.listBots();
    const listed = bots.ok ? bots.value.bots.map((bot) => bot.botId) : [];
    const state = await control.botState("openbot");
    const threadId = state.ok ? ((state.value as { homeThreadId?: string }).homeThreadId ?? null) : null;
    const view = threadId === null ? null : await withT3Script(t3(), (client) => client.thread(threadId));
    return {
      got: (name) => seen.get(name),
      ms: (name) => timing.get(name),
      report,
      thread:
        view === null
          ? null
          : { users: view.messages.filter((message) => message.role === "user").map((message) => message.text), turns: view.items.filter((item) => item.type === "user_message").length, running: view.running },
      bots: listed,
      intro: state.ok ? (state.value as { intro?: unknown }).intro : state.error,
    };
  } finally {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
    fs.rmSync(stepsFile, { force: true });
    if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
  const pick = await onFreshStack("pick", pickSteps);
  const got = pick.got;
  const json = (name: string) => JSON.stringify(got(name));
  check("browser run finished", pick.report.error === undefined, pick.report.error);
  if (got("a.setup") !== null) process.stdout.write(`note: setup showed first (step ${String(got("a.setup"))}) and was skipped\n`);
  check("first visit after pairing lands in OpenBot's chat, not Home", got("a.landed") === "/bots/openbot", got("a.landed"));
  check("the sidebar lists OpenBot", (got("a.roster") as Array<string> | undefined)?.includes("OpenBot") === true, got("a.roster"));
  check("the hello first, alone", json("a.hello.only") === JSON.stringify(["hello"]), got("a.hello.only"));
  check("what it sees next, before the card, paced", got("a.noticed.before.card") === true && (pick.ms("a.noticed") ?? 0) >= 300 && (pick.ms("a.noticed") ?? 9999) <= 6000, [got("a.noticed.before.card"), pick.ms("a.noticed")]);
  check("then the card, paced", got("a.jobs") === true && (pick.ms("a.jobs") ?? 0) >= 300 && (pick.ms("a.jobs") ?? 9999) <= 2500, pick.ms("a.jobs"));
  const texts = (got("a.texts") as Array<string | null> | undefined) ?? [];
  check("the hello says who it is", texts[0] === FIRST_RUN_COPY.hello("OpenBot"), texts[0]);
  check("what it sees: true for this install (one Bot, Stripe connected)", texts[1] === "I'm your only Bot so far, and I can already use Stripe.", texts[1]);
  const group = got("a.group") as { role: string; label: string; buttons: number } | null;
  check("the card is a group named by its question, four buttons", group?.role === "group" && group.label === FIRST_RUN_COPY.question && group.buttons === 4, group);
  const list = (got("a.jobs.list") as Array<string> | undefined) ?? [];
  check("three jobs then the last choice: inbox (needs Gmail), research, planning", list.length === 4 && list[0]!.startsWith("inbox:") && list[1]!.startsWith("research:") && list[2]!.startsWith("plan:") && list[3] === `other:${FIRST_RUN_COPY.other}`, list);
  check("no name question anywhere, no field in the script", got("a.names") === false && got("a.fields") === 0, [got("a.names"), got("a.fields")]);
  check("the composer is live; no empty-chat placeholder; nothing sent", got("a.composer") === true && got("a.empty") === false && got("a.userBubbles") === 0, [got("a.composer"), got("a.empty"), got("a.userBubbles")]);
  check("BotState.firstRun: the card has shown", JSON.stringify(got("a.state")) === JSON.stringify({ script: "openbot", step: "bot-name" }), got("a.state"));
  check("opened again: everything at once, nothing moving", got("b.chat") === true && got("b.all") === true && got("b.moving") === 0, [pick.ms("b.chat"), got("b.all"), got("b.moving")]);
  check("the inbox job says it needs Gmail, and opens Connect apps", got("c.needs") === true && got("c.dialog") === true && got("c.closed") === true, [got("c.needs"), got("c.dialog"), got("c.closed")]);
  check("the last choice puts the cursor in the composer, by tap and by its key", got("c.other.tap") === true && got("c.other.key") === true, [got("c.other.tap"), got("c.other.key"), got("c.where"), got("c.active")]);
  check("…and sends nothing; the card stays", got("c.sent") === 0 && JSON.stringify(got("c.still")) === JSON.stringify(["hello", "noticed", "jobs"]), [got("c.sent"), got("c.still")]);
  const research = "I'd like you to research something for me. Ask me what it is, then come back with a short summary and your sources.";
  check("one tap on a job: exactly one message with its words, and a reply", got("d.user") === true && got("d.reply") === true && JSON.stringify(got("d.users")) === JSON.stringify([research]), got("d.users"));
  check("the card goes once it's sent", JSON.stringify(got("d.bubbles")) === JSON.stringify(["hello", "noticed"]), got("d.bubbles"));
  const done = got("d.state") as { step?: string; skipped?: boolean; at?: string } | null;
  check("BotState.firstRun is done (picked, not skipped)", done?.step === "done" && done.skipped === undefined && typeof done.at === "string", done);
  check("opened again: no replay, no card, the one message", got("e.all") === true && JSON.stringify(got("e.users")) === JSON.stringify([research]), [got("e.all"), got("e.users")]);
  check("the server has exactly that one message and one turn", pick.thread !== null && pick.thread.users.length === 1 && pick.thread.users[0]!.startsWith(research) && pick.thread.turns === 1 && !pick.thread.running, pick.thread);
  check("one Bot, openbot, no intro turn", pick.bots.length === 1 && pick.bots[0] === "openbot" && pick.intro === undefined, [pick.bots, pick.intro]);
  if (values.shots) {
    for (const prefix of ["before-pick", "after-reply"]) for (const [label] of SHOT_SIZES) check(`screenshot ${prefix} ${label}`, got(`shot.${prefix}.${label}`) === true);
    process.stdout.write(`${pick.report.screenshots.length} screenshots in ${values.shots}\n`);
  }
  check("no page errors (pick)", pick.report.pageErrors.length === 0, pick.report.pageErrors);

  const typed = await onFreshStack("type", typeSteps);
  check("browser run finished (type)", typed.report.error === undefined, typed.report.error);
  check("a typed message first: one message and a reply, the card goes", typed.got("t.user") === true && typed.got("t.reply") === true && typed.got("t.gone") === true && JSON.stringify(typed.got("t.users")) === JSON.stringify([TYPED]), [typed.got("t.gone"), typed.got("t.users")]);
  const skipped = typed.got("t.state") as { step?: string; skipped?: boolean } | null;
  check("BotState.firstRun is done (skipped)", skipped?.step === "done" && skipped.skipped === true, skipped);
  check("opened again: the hello and what it saw, no card", typed.got("t.reload") === true);
  check("the server has exactly the typed message and one turn", typed.thread !== null && typed.thread.users.length === 1 && typed.thread.users[0]!.startsWith(TYPED) && typed.thread.turns === 1, typed.thread);
  check("no page errors (type)", typed.report.pageErrors.length === 0, typed.report.pageErrors);
} catch (error) {
  check("the run", false, String((error as Error)?.stack ?? error));
}
process.stdout.write(failures === 0 ? "all checks passed\n" : `${failures} check(s) failed\n`);
process.exit(failures === 0 ? 0 : 1);
