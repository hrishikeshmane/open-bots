#!/usr/bin/env node
// OpenBot's first run (first-run UX: bot-kit bots/firstRun.ts, bot-web OpenBotStarter and
// features/chat/FirstRun.tsx) end to end in a headless browser, on a PRIVATE throwaway stack (this
// checkout's launcher, a scratch state dir, the server on --t3-port, its launcher API on
// --control-port, this checkout's production build on --web-port; the shared :4773/:4779/:5174 and
// the user's 3773/3774 are never touched) with THIS checkout's fake agent (no model call):
//   1. the first visit after pairing lands in OpenBot's chat (made then), not Home; the sidebar lists it;
//   2. hello and "What should I call you?" with a field, paced; nothing sent to the model;
//   3. reload: it resumes at the same question;
//   4. a name + Enter: USER.md's Name line says it; "Nice to meet you, <name>…" offering OpenBot as row A (one tap
//      keeps it; Grok's lettered choice), the field below it empty for something else;
//      then "A little about me" with its bullets, the Connect line and the Gmail and Google Calendar cards;
//   5. a new name + Enter renames the Bot (bot.json, the chat header's name); BotState.firstRun is done;
//   6. Connect on the Gmail card opens the Connect apps dialog;
//   7. a typed message starts exactly one turn (the fake agent's reply), and T3 has that one message;
//   8. reload: everything shows at once (no replay), the fields answered, nothing waits.
//   --shots DIR: the first run at 1440×900 and 390×844, light and dark (a fresh stack's OpenBot each
//   is not needed: the same chat, before and after the answers).
// The private stack is stopped and its state removed at the end (--keep keeps the state dir).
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
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-ftux-e2e-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let cached: { readonly token: string; readonly at: number } | null = null;
const t3 = (...scopes: Array<string>) => {
  if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
  if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
  return { url: t3Url, token: cached.token };
};
const instance = "fake";
const agentLabel = "Fake agent";
const OWNER = "Ada";
const RENAMED = "Penny";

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
const bubbleText = (id: string) => `(${q(`[data-testid=first-run][data-bubble=${id}]`)}?.innerText ?? null)`;
const fieldIn = (id: string) => `[data-testid=first-run][data-bubble=${id}] [data-testid=first-run-field]`;
const answerIn = (id: string) => `(${q(`[data-testid=first-run][data-bubble=${id}] [data-testid=first-run-answer]`)}?.innerText.trim() ?? null)`;
/** The page's own launcher pairing (the private stack's): BotState and USER.md of the Bot on screen. */
const inPage = (what: "state" | "user") =>
  `(async () => { const slug = location.pathname.split('/')[2]; const entries = JSON.parse(localStorage.getItem('openbots:launcher-control:v2') || '{}'); const c = Object.values(entries)[0]; const r = await fetch(c.url + '/v1/bots/' + slug + ${what === "state" ? "'/state'" : "'/memory/USER.md'"}, { headers: { authorization: 'Bearer ' + c.token } }); if (!r.ok) return 'HTTP ' + r.status; const v = await r.json(); return ${what === "state" ? "v.firstRun ?? null" : "v.contents"}; })()`;
// The chat header's name (the title menu's button since the G2 header; the pill before).
const pill = `(${q("[data-testid=chat-header-name]")}?.innerText.trim() ?? document.title)`;
const rosterNames = `[...document.querySelectorAll('[data-testid=roster-row]')].map((el) => el.innerText.split('\\n')[0])`;

const steps: Array<Step> = [];
// 1–2. The first visit after pairing: OpenBot's chat, the first two bubbles paced.
steps.push(
  probe("a.landed", `new Promise((resolve) => { const t0 = Date.now(); const tick = () => (location.pathname.startsWith('/bots/') || Date.now() - t0 > 30000 ? resolve(location.pathname) : setTimeout(tick, 100)); tick(); })`),
  until("a.hello", `${bubbles}.includes('hello')`),
  probe("a.hello.only", bubbles),
  until("a.ask", `${bubbles}.includes('ask-name')`, 5000),
  probe("a.texts", `[${bubbleText("hello")}, ${bubbleText("ask-name")}]`),
  probe("a.field", `!!${q(fieldIn("ask-name"))}`),
  probe("a.composer", `!${q("[data-testid=composer-input]")}?.disabled`),
  probe("a.empty", `!!${q("[data-testid=chat-empty]")}`),
  probe("a.userBubbles", `document.querySelectorAll('[data-testid=user-message]').length`),
  probe("a.roster", rosterNames),
  probe("a.state", inPage("state")),
);
if (values.shots) steps.push({ sleep: 400 }, { screenshot: path.join(values.shots, "1-hello-desktop-1440x900-light.png") });
// 3. Reload: the same question.
steps.push(
  { eval: "location.reload(), 'reloaded'" },
  { waitFor: "[data-testid=app-shell]" },
  until("b.ask", `${bubbles}.includes('ask-name') && !!${q(fieldIn("ask-name"))}`),
  probe("b.bubbles", bubbles),
);
// 4. The owner's name.
steps.push(
  { type: [fieldIn("ask-name"), OWNER] },
  { press: "Enter" },
  until("c.askBot", `${bubbles}.includes('ask-bot-name')`),
  probe("c.error", `[...document.querySelectorAll('[data-testid=first-run] [role=alert]')].map((el) => el.textContent)`),
  probe("c.focus", `document.activeElement?.dataset?.testid ?? document.activeElement?.tagName`),
  probe("c.answer", answerIn("ask-name")),
  probe("c.askBot.text", bubbleText("ask-bot-name")),
  probe("c.prefill", `({ suggestion: ${q("[data-testid=first-run][data-bubble=ask-bot-name] [data-testid=first-run-suggestion]")}?.textContent ?? null, value: ${q(fieldIn("ask-bot-name"))}?.value ?? null, placeholder: ${q(fieldIn("ask-bot-name"))}?.placeholder ?? null })`),
  until("c.apps", `${bubbles}.includes('apps')`, 8000),
  probe("c.about", bubbleText("about")),
  probe("c.connect", bubbleText("connect")),
  probe("c.cards", `[...document.querySelectorAll('[data-testid=first-run-app]')].map((el) => el.dataset.app + ':' + el.innerText.replace(/\\s+/g, ' ').trim())`),
  probe("c.user", inPage("user")),
  probe("c.state", inPage("state")),
);
if (values.shots) steps.push({ sleep: 500 }, { screenshot: path.join(values.shots, "2-script-desktop-1440x900-light.png") });
// 5. The Bot's new name.
steps.push(
  { eval: `(() => { const f = ${q(fieldIn("ask-bot-name"))}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(f, ''); f.dispatchEvent(new Event('input', { bubbles: true })); return 'cleared'; })()` },
  { type: [fieldIn("ask-bot-name"), RENAMED] },
  { press: "Enter" },
  until("d.answer", `${answerIn("ask-bot-name")} === ${JSON.stringify(RENAMED)}`, 20_000),
  until("d.pill", `${pill}.includes(${JSON.stringify(RENAMED)})`, 15_000),
  probe("d.state", `new Promise((resolve) => { const t0 = Date.now(); const tick = async () => { const v = await ${inPage("state")}; if ((v && v.step === 'done') || Date.now() - t0 > 15000) resolve(v); else setTimeout(tick, 300); }; tick(); })`),
  probe("d.roster", rosterNames),
);
// 6. Connect opens the Connect apps dialog.
steps.push(
  { click: "[data-testid=first-run-app][data-app=gmail] [data-testid=first-run-connect]" },
  until("e.dialog", `!!${q("[data-testid=connect-apps-dialog]")}`, 10_000),
  { press: "Escape" },
  until("e.closed", `!${q("[data-testid=connect-apps-dialog]")}`, 5000),
);
// 7. A typed message starts one turn.
steps.push(
  { type: ["[data-testid=composer-input]", "Hello! What can you do?"] },
  { press: "Enter" },
  until("f.bubble", `document.querySelectorAll('[data-testid=user-message]').length === 1`),
  until("f.reply", `document.querySelectorAll('[data-testid=assistant-message]').length >= 1`, 30_000),
  { sleep: 1500 },
  probe("f.bubbles", bubbles),
);
// 8. Reload: no replay, nothing waits.
steps.push(
  { eval: "location.reload(), 'reloaded'" },
  { waitFor: "[data-testid=app-shell]" },
  until("g.all", `${bubbles}.length === 6`),
  probe("g.fields", `document.querySelectorAll('[data-testid=first-run-field]').length`),
  probe("g.answers", `[${answerIn("ask-name")}, ${answerIn("ask-bot-name")}]`),
  probe("g.reply", `document.querySelectorAll('[data-testid=assistant-message]').length`),
);
if (values.shots) {
  for (const [label, width, height, dark] of [
    ["desktop-1440x900-light", 1440, 900, false],
    ["desktop-1440x900-dark", 1440, 900, true],
    ["phone-390x844-light", 390, 844, false],
    ["phone-390x844-dark", 390, 844, true],
  ] as const) {
    steps.push(
      { viewport: [width, height] },
      { dark },
      { eval: "location.reload(), 'reloaded'" },
      { waitFor: "[data-testid=app-shell]" },
      until(`shot.${label}`, `${bubbles}.length === 6`),
      { sleep: 900 },
      // The top of the chat: the script itself.
      { eval: `(() => { const el = ${q("[data-testid=chat-feed]")}; if (el) el.scrollTop = 0; return !!el; })()` },
      { sleep: 400 },
      { screenshot: path.join(values.shots, `3-done-top-${label}.png`) },
      { eval: `(() => { const el = ${q("[data-testid=chat-feed]")}; if (el) el.scrollTop = el.scrollHeight; return !!el; })()` },
      { sleep: 400 },
      { screenshot: path.join(values.shots, `4-done-bottom-${label}.png`) },
    );
  }
}

interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly pageErrors: ReadonlyArray<unknown>;
  readonly screenshots: ReadonlyArray<string>;
  readonly error?: string;
}
const stepsFile = path.join(scratch, "steps.json");
try {
  if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
  process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})\n`);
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
  // A fake Executor (Gmail not signed in): the cards offer Connect on any host. (A host that can't
  // run apps shows one line instead: FirstRun.render.test.tsx.)
  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as { apps: Array<Record<string, unknown>> };
  const gmail = fixture.apps.find((app) => app.slug === "gmail");
  if (gmail) {
    gmail.failWith = "AccountRequired";
    gmail.accounts = {};
  }
  const fixtureFile = path.join(scratch, "fixture.json");
  fs.writeFileSync(fixtureFile, JSON.stringify(fixture));
  openbots("executor", "setup", "--fake", "--fixture", fixtureFile);
  const before = await control.listBots();
  check("an install with no Bots", before.ok && before.value.bots.length === 0, before.ok ? before.value.bots.map((bot) => bot.slug) : before.error);

  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  steps.unshift({ viewport: [1440, 900] }, { dark: false }, { goto: link }, { waitFor: "[data-testid=app-shell]" });
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  let report: Report;
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", stepsFile, "--timeout", "40000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    report = stdout ? (JSON.parse(stdout) as Report) : { evals: [], pageErrors: [], screenshots: [], error: String(error) };
  } finally {
    fs.rmSync(stepsFile, { force: true });
  }
  const seen = new Map<string, unknown>();
  const timing = new Map<string, number>();
  for (const value of report.evals) {
    if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
    const parsed = JSON.parse(value) as { name: string; value: unknown; ms?: number };
    seen.set(parsed.name, parsed.value);
    if (parsed.ms !== undefined) timing.set(parsed.name, parsed.ms);
  }
  const got = (name: string) => seen.get(name);
  const json = (name: string) => JSON.stringify(got(name));
  check("browser run finished", report.error === undefined, report.error);

  check("first visit after pairing lands in OpenBot's chat, not Home", got("a.landed") === "/bots/openbot", got("a.landed"));
  check("the sidebar lists OpenBot", (got("a.roster") as Array<string> | undefined)?.includes("OpenBot") === true, got("a.roster"));
  check("bubble 1 first, alone", json("a.hello.only") === JSON.stringify(["hello"]), got("a.hello.only"));
  check("bubble 2 ~600 ms later", (timing.get("a.ask") ?? 0) >= 300 && (timing.get("a.ask") ?? 9999) <= 2000, timing.get("a.ask"));
  check("the words of bubbles 1 and 2", json("a.texts") === JSON.stringify([FIRST_RUN_COPY.hello, `${FIRST_RUN_COPY.askName}`]) || (got("a.texts") as Array<string>)?.[1]?.startsWith(FIRST_RUN_COPY.askName) === true, got("a.texts"));
  check("bubble 2 has its field", got("a.field") === true);
  check("the composer is live", got("a.composer") === true);
  check("no empty-chat placeholder under the script, no user bubble", got("a.empty") === false && got("a.userBubbles") === 0, [got("a.empty"), got("a.userBubbles")]);
  check("BotState.firstRun starts at the name", json("a.state") === JSON.stringify({ script: "openbot", step: "name" }), got("a.state"));
  check("reload: resumes at the same question", got("b.ask") === true && json("b.bubbles") === JSON.stringify(["hello", "ask-name"]), got("b.bubbles"));
  check("no error saving the name", json("c.error") === "[]", [got("c.error"), got("c.focus")]);
  check("the name is shown as saved", got("c.answer") === OWNER, got("c.answer"));
  check("bubble 3 greets by name", got("c.askBot.text") !== null && String(got("c.askBot.text")).startsWith(FIRST_RUN_COPY.askBotName(OWNER)), got("c.askBot.text"));
  const prefill = got("c.prefill") as { suggestion: string | null; value: string | null; placeholder: string | null } | undefined;
  check('bubble 3 offers "A OpenBot" (one tap keeps it), its field empty, "Something else"', prefill?.suggestion === "AOpenBot" && prefill.value === "" && prefill.placeholder === "Something else", prefill);
  check("bubble 4: a little about me, two bullets", String(got("c.about")).includes(FIRST_RUN_COPY.about) && FIRST_RUN_COPY.aboutBullets.every((line) => String(got("c.about")).includes(line)), got("c.about"));
  check("then the Connect line", got("c.connect") === FIRST_RUN_COPY.connect, got("c.connect"));
  const cards = (got("c.cards") as Array<string> | undefined) ?? [];
  check("bubble 5: Gmail and Google Calendar cards", cards.length === 2 && /^gmail:(\S )?Gmail\b/.test(cards[0]!) && /^google-calendar:(\S )?Google Calendar\b/.test(cards[1]!), cards);
  check("the name is in USER.md", /^- Name: Ada$/m.test(String(got("c.user"))), String(got("c.user")).slice(0, 200));
  check("BotState.firstRun is at the Bot's name", json("c.state") === JSON.stringify({ script: "openbot", step: "bot-name", ownerName: OWNER }), got("c.state"));
  check("the rename shows as saved", got("d.answer") === true);
  check("the chat header says the new name", got("d.pill") === true);
  const done = got("d.state") as { step?: string; botName?: string; ownerName?: string } | null;
  check("BotState.firstRun is done", done?.step === "done" && done.botName === RENAMED && done.ownerName === OWNER, done);
  check("Connect opens the Connect apps dialog", got("e.dialog") === true && got("e.closed") === true, [got("e.dialog"), got("e.closed")]);
  check("a typed message: one bubble and a reply", got("f.bubble") === true && got("f.reply") === true);
  check("the script stays at the top", (got("f.bubbles") as Array<string> | undefined)?.length === 6, got("f.bubbles"));
  check("reload: all six at once, nothing waits", got("g.all") === true && got("g.fields") === 0 && (timing.get("g.all") ?? 9999) < 8000, [got("g.fields"), timing.get("g.all")]);
  check("reload: the answers", json("g.answers") === JSON.stringify([OWNER, RENAMED]), got("g.answers"));
  if (values.shots) {
    for (const label of ["desktop-1440x900-light", "desktop-1440x900-dark", "phone-390x844-light", "phone-390x844-dark"]) check(`screenshots ${label}`, got(`shot.${label}`) === true);
    process.stdout.write(`${report.screenshots.length} screenshots in ${values.shots}\n`);
  }
  check("no page errors", report.pageErrors.length === 0, report.pageErrors);

  // T3's side: the renamed Bot, its one message and one turn (nothing before the owner wrote).
  const bots = await control.listBots();
  const listed = bots.ok ? bots.value.bots : [];
  check("one Bot, openbot", listed.length === 1 && listed[0]!.botId === "openbot", listed.map((bot) => bot.botId));
  const state = await control.botState("openbot");
  const threadId = state.ok ? ((state.value as { homeThreadId?: string }).homeThreadId ?? null) : null;
  check("no intro turn recorded", state.ok && (state.value as { intro?: unknown }).intro === undefined, state.ok ? (state.value as { intro?: unknown }).intro : state.error);
  if (threadId !== null) {
    const view = await withT3Script(t3(), (client) => client.thread(threadId));
    const users = view.messages.filter((message) => message.role === "user");
    check("T3 has exactly the owner's one message", users.length === 1 && users[0]!.text.startsWith("Hello! What can you do?"), users.map((message) => message.text.slice(0, 60)));
    check("…and one turn", view.items.filter((item) => item.type === "user_message").length === 1 && !view.running, { running: view.running });
  } else check("T3 has the home thread", false);
  const root = state.ok ? (state.value as { workspaceRoot?: string }).workspaceRoot : undefined;
  const botJson = root ? fs.readFileSync(path.join(root, "bot.json"), "utf8") : null;
  check("bot.json has the new name", typeof botJson === "string" && (JSON.parse(botJson) as { name?: string }).name === RENAMED, typeof botJson === "string" ? (JSON.parse(botJson) as { name?: string }).name : botJson);
} catch (error) {
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  fs.rmSync(stepsFile, { force: true });
  if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
}
process.stdout.write(failures === 0 ? "all checks passed\n" : `${failures} check(s) failed\n`);
process.exit(failures === 0 ? 0 : 1);
