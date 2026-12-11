#!/usr/bin/env node
// The creation intro turn (bot-kit bots/intro.ts) end to end in a headless browser, on a PRIVATE
// throwaway stack (this checkout's launcher, a scratch state dir, the server on --t3-port, its
// launcher API on --control-port, this checkout's production build served on --web-port; the
// shared :4773/:4779/:5174 and the user's 3773/3774 are never touched) with THIS checkout's fake
// agent (no model call). In one paired session:
//   0. the first visit lands in OpenBot's chat (an empty install; first-run UX): its scripted rows, no intro;
//      OpenBot is the primary Bot from the start (the star by its name, BotState.primary), with no
//      Look ahead offer while its first run asks;
//   1. a blank Bot: the create form's "First chat" row (Skip intro off) → Create → its chat opens
//      on the intro's reply: the intro message itself shows nothing (no chip, never the owner's
//      bubble; simplify-v04 change 2), the role summary, a question card; BotState.intro is "sent";
//   2. reload: still nothing for the intro, the reply still there, the state unchanged;
//   3. answer the card → the Bot's USER.md edit asks first → Allow → "Noted: …";
//   4. Skip intro: the chat opens empty and BotState.intro is "skipped";
//   5. one tap on a template tile that suggests apps (Inbox Triage): the Bot is made and its chat
//      opens on the intro at once (no Connect apps detour; simplify-v04 change 8);
//   --shots DIR: create → intro → question card at 1440×900 and 390×844, light and dark (a fresh
//      Bot each).
// Then from here: T3 has exactly one intro message and run per Bot (and none for the skipped one),
// and sending the intro's command again with its fixed ids is replayed by T3, not a second turn.
// The private stack is stopped and its state (every Bot this run made) removed at the end (--keep
// keeps the state dir).
//
// Bots run on this checkout's fake agent ONLY: the form's provider is checked before every Create
// and the run stops otherwise; the stack's environment has no model variables (ANTHROPIC_*,
// CLAUDE_CODE_USE_*, AWS_*).
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   node scripts/qa/bots-intro-e2e.ts [--t3-port 4951 --control-port 4952 --web-port 5351] [--shots DIR] [--keep]
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { INTRO_MARKER, INTRO_TITLE, introIds, isIntroMessage } from "../../packages/bot-kit/src/bots/intro.ts";
import { appsHostProblem } from "../../packages/bot-kit/src/connectors/appsSetup.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4951" },
    "control-port": { type: "string", default: "4952" },
    "web-port": { type: "string", default: "5351" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const web = `http://127.0.0.1:${values["web-port"]}`;
// The private stack's state: everything the launcher, the control API, T3 and this run write goes here.
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-intro-e2e-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
// Never another install's server data or port; and no model routing: Bots run on the fake agent only.
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
// The launcher's cached script session (15 min), read again every 10 (scoped ones are fresh each time).
let cached: { readonly token: string; readonly at: number } | null = null;
const t3 = (...scopes: Array<string>) => {
  if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
  if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
  return { url: t3Url, token: cached.token };
};
/** This checkout's fake agent, registered on the private server as instance `fake` under this name. */
const instance = "fake";
const agentLabel = "Fake agent";
const stamp = randomBytes(2).toString("hex");

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 240)})` : ""}\n`);
};

// ---- browser steps ------------------------------------------------------------------------------
type Step = Record<string, unknown>;
/** An eval whose result is reported under `name` (async expressions are awaited). */
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
/** Waits (up to `ms`) for `expression` to be truthy; reported under `name` (false on timeout). */
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 150); }; tick(); })`,
});
/** Base UI opens on pointer events, not a bare click(). */
const pointer = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const mainText = `document.querySelector('[data-testid=main-pane]').innerText`;
/** The intro's chip from before simplify-v04 change 2: there must be none. */
const introChips = `document.querySelectorAll('[data-testid=event-chip][data-icon=intro]').length`;
const userBubbles = `document.querySelectorAll('[data-testid=user-message]').length`;
/** The intro's reply: the Bot's role summary (packages/fake-agent/scripts/intro.json). */
const introReply = `${mainText}.includes("I'm your new Bot")`;
/** Nothing of the intro message in the chat: not its old chip title, its marker or its prompt. */
const introHidden = `(() => { const t = ${mainText}; return ![${JSON.stringify(INTRO_TITLE)}, ${JSON.stringify(INTRO_MARKER)}, "This message is from OpenBots"].some((s) => t.includes(s)); })()`;
/** BotState.intro of the Bot whose page this is, read with the page's own launcher pairing (the private stack's). */
const inPageIntro = () =>
  `(async () => { const slug = location.pathname.split('/')[2]; const entries = JSON.parse(localStorage.getItem('openbots:launcher-control:v2') || '{}'); const c = Object.values(entries)[0]; const r = await fetch(c.url + '/v1/bots/' + slug + '/state', { headers: { authorization: 'Bearer ' + c.token } }); return r.ok ? ((await r.json()).intro ?? null) : 'HTTP ' + r.status; })()`;
const pathAfter = (from: string) => `new Promise((resolve) => { const t0 = Date.now(); const tick = () => (location.pathname !== ${JSON.stringify(from)} || Date.now() - t0 > 25000 ? resolve(location.pathname) : setTimeout(tick, 150)); tick(); })`;
const slugOfPath = (name: string) => probe(name, `location.pathname.split('/')[2]`);

/** The create form: a name, this checkout's fake agent (checked: the run stops on anything else). */
function fillForm(name: string, description: string, skip: boolean): Array<Step> {
  return [
    { waitFor: "[data-testid=bot-name]" },
    { sleep: 900 },
    { eval: `(() => { const f = ${q("[data-testid=bot-name]")}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(f, ''); f.dispatchEvent(new Event('input', { bubbles: true })); return 'cleared'; })()` },
    { type: ["[data-testid=bot-name]", name] },
    { type: ["[data-testid=bot-description]", description] },
    // The rest of the form folds under More options (simplify-v04 change 8); the provider shows there when more than one is ready.
    { click: "[data-testid=more-options-toggle]" },
    { sleep: 500 },
    { eval: `(() => { const select = document.querySelector('[data-testid=bot-provider]'); if (select) ${pointer("select")}; return !!select; })()` },
    { sleep: 500 },
    { eval: `(() => { if (!document.querySelector('[data-testid=bot-provider]')) return 'one provider'; ${pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith(${JSON.stringify(agentLabel)}))`)}; return 'picked'; })()` },
    { sleep: 700 },
    // The guard: never Create on another instance (a real model).
    { eval: `(() => { const t = ${q("[data-testid=bot-model]")}.dataset.instance; if (t !== ${JSON.stringify(instance)}) throw new Error('refusing to create a Bot on ' + t); return t; })()` },
    ...(skip ? [{ click: "[data-testid=skip-intro]" }, { sleep: 200 }] : []),
    { eval: `${q("[data-testid=bot-intro]")}.scrollIntoView({ block: 'center' })` },
    { sleep: 300 },
  ];
}

// The pairing link goes in front once the stack runs.
const steps: Array<Step> = [];

// 0. An empty install's first visit lands in OpenBot's chat (first-run UX): its scripted bubbles, no intro turn.
steps.push(
  probe("z.landed", `new Promise((resolve) => { const t0 = Date.now(); const tick = () => (location.pathname.startsWith('/bots/') || Date.now() - t0 > 30000 ? resolve(location.pathname) : setTimeout(tick, 100)); tick(); })`),
  until("z.script", `!!${q("[data-testid=first-run][data-bubble=jobs]")}`),
  probe("z.card", `!!${q("[data-testid=question-card]")} || !!${q("[data-testid=approval-card]")}`),
  // OpenBot is the primary Bot from the start (bots/primary.ts): the star by its name, and no
  // Look ahead offer while its first run still waits.
  until("z.star", `!!${q("[data-testid=roster-row][data-slug=openbot] [data-testid=roster-primary-star]")}`),
  probe("z.offer", `!!${q("[data-testid=primary-offer]")}`),
);

// 1–3. A blank Bot with the intro.
steps.push(
  { goto: `${web}/bots/new/blank` },
  ...fillForm(`Intro QA ${stamp}`, "Checks the creation intro.", false),
  probe("form.skipIntro", `${q("[data-testid=skip-intro]")}.getAttribute('aria-checked')`),
  probe("form.note", `${q("[data-testid=skip-intro-note]")}.textContent`),
  { click: "[data-testid=create-bot]" },
  probe("a.path", pathAfter("/bots/new/blank")),
  slugOfPath("a.slug"),
  until("a.summary", introReply),
  probe("a.chips", introChips),
  probe("a.bubbles", userBubbles),
  probe("a.hidden", introHidden),
  until("a.card", `!!${q("[data-testid=question-card]")}`),
  probe("a.composer", `!${q("[data-testid=composer-input]")}.disabled`),
  { sleep: 1200 },
  probe("a.state", inPageIntro()),
  // Reload: nothing new.
  { eval: "location.reload(), 'reloaded'" },
  { waitFor: "[data-testid=app-shell]" },
  until("a.reload.card", `!!${q("[data-testid=question-card]")}`),
  { sleep: 3500 },
  probe("a.reload.reply", introReply),
  probe("a.reload.chips", introChips),
  probe("a.reload.bubbles", userBubbles),
  probe("a.reload.hidden", introHidden),
  probe("a.reload.state", inPageIntro()),
  // Answer: two picks and a note, then the USER.md edit asks.
  { click: "[data-testid=question-card] fieldset:nth-of-type(1) [data-testid=question-option]" },
  { click: "[data-testid=question-card] fieldset:nth-of-type(2) [data-testid=question-option]" },
  { type: ["[data-testid=question-card] fieldset:nth-of-type(3) [data-testid=question-custom]", "My calendar"] },
  { sleep: 200 },
  { click: "[data-testid=question-submit]" },
  // The docked card just came to the front: its buttons wait 400 ms (DecisionDock DOCK_SETTLE_MS).
  until("a.approval", `${q("[data-testid=approval-card] [data-decision=accept]")}?.matches(":enabled") === true`),
  { click: "[data-testid=approval-card] [data-decision=accept]" },
  until("a.saved", `document.querySelector('[data-testid=main-pane]').innerText.includes('Noted: updates as Short bullets, reach you Weekdays 9–5.')`),
  probe("a.saved.chips", introChips),
  probe("a.saved.hidden", introHidden),
);

// 4. Skip intro.
steps.push(
  { goto: `${web}/bots/new/blank` },
  ...fillForm(`Intro Skip ${stamp}`, "Checks Skip intro.", true),
  probe("b.skipIntro", `${q("[data-testid=skip-intro]")}.getAttribute('aria-checked')`),
  probe("b.note", `${q("[data-testid=skip-intro-note]")}.textContent`),
  { click: "[data-testid=create-bot]" },
  probe("b.path", pathAfter("/bots/new/blank")),
  slugOfPath("b.slug"),
  until("b.empty", `!!${q("[data-testid=chat-empty]")}`),
  { sleep: 4000 },
  probe("b.chips", introChips),
  probe("b.empty.after", `!!${q("[data-testid=chat-empty]")}`),
  probe("b.state", inPageIntro()),
);

// 5. One tap on a template tile that suggests apps (simplify-v04 change 8): the Bot is made and its
//    chat opens on the intro, no Connect apps detour (a Bot that needs an app asks in the chat).
steps.push(
  { goto: `${web}/bots/new` },
  { waitFor: "[data-testid=template-create-inbox-triage]" },
  { sleep: 1200 },
  // The guard: the tiles create on the default model's instance; never on anything but the fake agent.
  { eval: `(() => { const t = ${q("[data-testid=template-tiles]")}.dataset.instance; if (t !== ${JSON.stringify(instance)}) throw new Error('refusing to create a Bot on ' + t); return t; })()` },
  probe("c.rows", `document.querySelectorAll('[data-testid^=template-create-]').length`),
  { click: "[data-testid=template-create-inbox-triage]" },
  probe("c.path", pathAfter("/bots/new")),
  slugOfPath("c.slug"),
  probe("c.search", "location.search"),
  until("c.reply", introReply),
  until("c.card", `!!${q("[data-testid=question-card]")}`),
  probe("c.chips", introChips),
  probe("c.bubbles", userBubbles),
  probe("c.hidden", introHidden),
  { sleep: 1200 },
  probe("c.state", inPageIntro()),
);

// Screenshots: a fresh Bot per size and theme.
const SHOTS: ReadonlyArray<readonly [label: string, width: number, height: number, dark: boolean, name: string]> = [
  ["desktop-1440x900-light", 1440, 900, false, "Trip Planner"],
  ["desktop-1440x900-dark", 1440, 900, true, "Reading Coach"],
  ["phone-390x844-light", 390, 844, false, "Garden Helper"],
  ["phone-390x844-dark", 390, 844, true, "Gift Finder"],
];
if (values.shots) {
  fs.mkdirSync(values.shots, { recursive: true });
  for (const [label, width, height, dark, name] of SHOTS) {
    const shot = (screen: string) => path.join(values.shots!, `${screen}-${label}.png`);
    steps.push(
      { viewport: [width, height] },
      { dark },
      { goto: `${web}/bots/new/blank` },
      ...fillForm(name, "Keeps a running list and checks in when it matters.", false),
      { sleep: 500 },
      { screenshot: shot("1-create") },
      { click: "[data-testid=create-bot]" },
      probe(`shot.${label}.path`, pathAfter("/bots/new/blank")),
      until(`shot.${label}.reply`, introReply),
      { sleep: 350 },
      { screenshot: shot("2-intro") },
      until(`shot.${label}.card`, `!!${q("[data-testid=question-card]")}`),
      { sleep: 900 },
      // The feed's own scroller to the bottom (as "Jump to latest" does): the card's Answer sits above the composer.
      {
        eval: `(() => { let el = ${q("[data-testid=question-card]")}; while (el && !(el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement; if (el) el.scrollTop = el.scrollHeight; return !!el; })()`,
      },
      { sleep: 600 },
      { screenshot: shot("3-question") },
    );
  }
}

// ---- the private stack, the run, then the checks from here --------------------------------------
interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly pageErrors: ReadonlyArray<unknown>;
  readonly screenshots: ReadonlyArray<string>;
  readonly error?: string;
}
const stepsFile = path.join(scratch, "steps.json");
try {
  process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})\n`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  // The fake agent from this checkout (its intro script plays by itself for the intro message).
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: instance, displayName: agentLabel, commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  // ---- the provider the Bots run on: this checkout's fake agent, nothing else --------------------
  const providers = (await withT3Script(t3(), (client) => client.providers)) as ReadonlyArray<{ instanceId: string; displayName: string | null; enabled: boolean }>;
  const agent = providers.find((provider) => provider.instanceId === instance && provider.enabled);
  if (!agent || (agent.displayName ?? "") !== agentLabel) throw new Error(`no enabled provider instance ${instance} named ${agentLabel}: ${JSON.stringify(providers.map((provider) => [provider.instanceId, provider.displayName, provider.enabled]))}`);
  const probeHealth = await control.health();
  if (!probeHealth.ok) throw new Error(`control API on :${values["control-port"]}: ${probeHealth.error}`);

  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  steps.unshift({ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, { viewport: [1440, 900] }, { dark: false });
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  let report: Report;
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", stepsFile, "--timeout", "30000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    report = stdout ? (JSON.parse(stdout) as Report) : { evals: [], pageErrors: [], screenshots: [], error: String(error) };
  } finally {
    // The steps hold the pairing secret.
    fs.rmSync(stepsFile, { force: true });
  }
  const seen = new Map<string, unknown>();
  for (const value of report.evals) {
    if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
    const parsed = JSON.parse(value) as { name: string; value: unknown };
    seen.set(parsed.name, parsed.value);
  }
  const got = (name: string) => seen.get(name);
  check("browser run finished", report.error === undefined, report.error);

  check("an empty install's first visit lands in OpenBot's chat", got("z.landed") === "/bots/openbot", got("z.landed"));
  check("…on its scripted first run, with no card", got("z.script") === true && got("z.card") === false, [got("z.script"), got("z.card")]);
  check("OpenBot is starred at creation: the star by its name", got("z.star") === true, got("z.star"));
  check("…and offers no Look ahead while its first run asks", got("z.offer") === false, got("z.offer"));
  check("create form: Skip intro is off by default", got("form.skipIntro") === "false", got("form.skipIntro"));
  check("create form: says what the intro does", String(got("form.note")).includes("asks you 2–3 questions"), got("form.note"));
  const a = String(got("a.slug") ?? "");
  check("blank Bot: Create opens its chat", got("a.path") === `/bots/${a}`, got("a.path"));
  check("the Bot answers the intro with its role summary", got("a.summary") === true);
  check("the intro shows no chip", got("a.chips") === 0, got("a.chips"));
  check("the intro is not a user bubble", got("a.bubbles") === 0, got("a.bubbles"));
  check("nothing of the intro message shows (no title, marker or prompt)", got("a.hidden") === true, got("a.hidden"));
  check("then a question card", got("a.card") === true);
  check("the composer is ready", got("a.composer") === true);
  check("BotState.intro is sent", (got("a.state") as { status?: string } | null)?.status === "sent", got("a.state"));
  check("reload: the reply is still there", got("a.reload.reply") === true, got("a.reload.reply"));
  check("reload: still no intro chip and nothing of the intro", got("a.reload.chips") === 0 && got("a.reload.hidden") === true, [got("a.reload.chips"), got("a.reload.hidden")]);
  check("reload: still no user bubble", got("a.reload.bubbles") === 0, got("a.reload.bubbles"));
  check("reload: BotState unchanged", JSON.stringify(got("a.reload.state")) === JSON.stringify(got("a.state")), got("a.reload.state"));
  check("answering the card: the USER.md edit asks first", got("a.approval") === true);
  check("allowed: Noted: updates as …", got("a.saved") === true);
  check("still no intro chip after the answers", got("a.saved.chips") === 0 && got("a.saved.hidden") === true, [got("a.saved.chips"), got("a.saved.hidden")]);

  const b = String(got("b.slug") ?? "");
  check("Skip intro: switched on", got("b.skipIntro") === "true", got("b.skipIntro"));
  check("Skip intro: the note says the chat opens empty", got("b.note") === "Its chat opens empty.", got("b.note"));
  check("Skip intro: the chat opens empty and stays empty", got("b.empty") === true && got("b.empty.after") === true && got("b.chips") === 0);
  check("Skip intro: BotState.intro is skipped", (got("b.state") as { status?: string } | null)?.status === "skipped", got("b.state"));

  const c = String(got("c.slug") ?? "");
  check("New Bot lists the catalog's fourteen templates", got("c.rows") === 14, got("c.rows"));
  check("one tap on a template that suggests apps: its chat opens, no Connect apps detour", got("c.path") === `/bots/${c}` && got("c.search") === "", [got("c.path"), got("c.search")]);
  check("…on the intro's reply and card", got("c.reply") === true && got("c.card") === true);
  check("template Bot: no intro chip or bubble, nothing of the intro", got("c.chips") === 0 && got("c.bubbles") === 0 && got("c.hidden") === true, [got("c.chips"), got("c.bubbles"), got("c.hidden")]);
  check("template Bot: BotState.intro is sent", (got("c.state") as { status?: string } | null)?.status === "sent", got("c.state"));

  if (values.shots) {
    for (const [label] of SHOTS) check(`screenshots ${label}`, got(`shot.${label}.reply`) === true && got(`shot.${label}.card`) === true);
    process.stdout.write(`${report.screenshots.length} screenshots in ${values.shots}\n`);
  }
  check("no page errors", report.pageErrors.length === 0, report.pageErrors);

  // T3's side: exactly one intro message and one run per Bot that got one, none for the skipped one.
  const threadOf = async (slug: string) => {
    const state = await control.botState(slug);
    return state.ok ? ((state.value as { homeThreadId?: string }).homeThreadId ?? null) : null;
  };
  for (const [label, slug, template] of [["blank Bot", a, null], ["template Bot", c, "Inbox Triage"]] as const) {
    const threadId = slug ? await threadOf(slug) : null;
    if (threadId === null) {
      check(`${label}: T3 has one intro`, false, "no home thread");
      continue;
    }
    const view = await withT3Script(t3(), (client) => client.thread(threadId));
    const users = view.messages.filter((message) => message.role === "user");
    check(`${label}: T3 has exactly one user message, the intro`, users.length === 1 && isIntroMessage(users[0]!.text), users.map((message) => message.text.slice(0, 40)));
    check(`${label}: its message id is the fixed one`, users[0]?.id === introIds(threadId).messageId, users[0]?.id);
    if (template) {
      // Honest per install: Gmail only where Connect apps can list it; where apps can't run, no app at all.
      const executor = await control.executor();
      const oldHost = executor.ok && appsHostProblem(executor.value) !== null;
      const text = users[0]!.text;
      if (oldHost) {
        check(`${label}: the intro names its template and, apps can't run here, promises no app`, text.includes("from the Inbox Triage template") && text.includes("Apps can't run on this computer, so promise none") && !text.includes("(Gmail)"), text.slice(0, 900));
      } else {
        check(`${label}: the intro names its template and its suggested app (or says it isn't listed here)`, text.includes("from the Inbox Triage template") && (text.includes("(Gmail)") || text.includes("aren't in Connect apps here")), text.slice(0, 900));
      }
    } else {
      check(`${label}: the intro asks through the question card's wording for its driver`, users[0]!.text.includes("Ask them as a short numbered list") || users[0]!.text.includes("AskUserQuestion"));
    }
    if (label === "blank Bot") {
      // The same command again, as a second tab or a lost reply would: T3 replays it.
      const ids = introIds(threadId);
      try {
        await withT3Script(t3(), (client) => client.send(threadId, users[0]!.text, { commandId: ids.commandId, messageId: ids.messageId }));
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const again = await withT3Script(t3(), (client) => client.thread(threadId));
        check("the same intro command again: replayed by T3, no second message or turn", again.messages.filter((message) => message.role === "user").length === 1 && again.items.filter((item) => item.type === "user_message").length === 1 && !again.running, {
          users: again.userMessages,
          running: again.running,
        });
      } catch (error) {
        check("the same intro command again: replayed by T3, no second message or turn", false, String(error));
      }
    }
  }
  // OpenBot: no intro recorded, nothing sent (its first messages are OpenBots' own rows).
  const openBot = await control.botState("openbot");
  const openBotThread = openBot.ok ? ((openBot.value as { homeThreadId?: string }).homeThreadId ?? null) : null;
  check("OpenBot: BotState.primary is set when it's made", openBot.ok && (openBot.value as { primary?: boolean }).primary === true, openBot.ok ? (openBot.value as { primary?: boolean }).primary : openBot.error);
  check("OpenBot: no intro in its state, a first run instead", openBot.ok && (openBot.value as { intro?: unknown }).intro === undefined && ["name", "bot-name"].includes((openBot.value as { firstRun?: { step?: string } }).firstRun?.step ?? ""), openBot.ok ? openBot.value : openBot.error);
  const openBotView = openBotThread ? await withT3Script(t3(), (client) => client.thread(openBotThread)) : null;
  check("OpenBot: T3 has no message in its chat (zero model turns)", openBotView !== null && openBotView.messages.length === 0, openBotView?.messages.length);
  const skippedThread = b ? await threadOf(b) : null;
  const skippedView = skippedThread ? await withT3Script(t3(), (client) => client.thread(skippedThread)) : null;
  check("Skip intro: T3 has no message in its chat", skippedView !== null && skippedView.messages.length === 0, skippedView?.messages.length);
} catch (error) {
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  // The private stack and its state: every Bot this run made goes with it.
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
