#!/usr/bin/env node
// A new Bot's first words (bot-kit bots/intro.ts introHello) end to end in a headless browser, on a
// PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, the server on --t3-port, its
// launcher API on --control-port, this checkout's production build served on --web-port; the
// shared :4773/:4779/:5174 and the user's 3773/3774 are never touched) with THIS checkout's fake
// agent (no model call). In one paired session:
//   0. the first visit lands in OpenBot's chat (an empty install; first-run UX): its scripted rows, no intro;
//      OpenBot is the primary Bot from the start (the star by its name, BotState.primary), with no
//      Look ahead offer while its first run asks;
//   1. a blank Bot: the create form's "First chat" row (Skip intro off) → Create → its chat opens on
//      OpenBots' own two-line hello ("Hi, I'm <name>." and how to start): no question card, the
//      sidebar row not waiting on you, BotState.intro "pending"; a reload shows the same; a message
//      typed then gets its reply under the hello;
//   2. Skip intro: the chat opens empty and BotState.intro is "skipped";
//   2b. Back on a template's preview closes the preview, a second Back New Bot; Forward reopens; Esc leaves no extra entry;
//   3. one tap on a template tile (Inbox Triage): its chat opens at once on the template's own
//      hello (no Connect apps detour), no card, the row previews the hello;
//   --shots DIR: three template Bots' first screen (Chief of Staff, Study Buddy, Travel Planner) at
//      1440×900 dark and 390×844 light.
// Then from here: T3 has no message in a template Bot's chat (zero model turns), only the owner's
// own message in the blank Bot's, and none in the skipped one. The private stack is stopped and its
// state (every Bot this run made) removed at the end (--keep keeps the state dir).
//
// Bots run on this checkout's fake agent ONLY: the form's provider is checked before every Create
// and the run stops otherwise; the stack's environment has no model variables (ANTHROPIC_*,
// CLAUDE_CODE_USE_*, AWS_*).
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   node scripts/qa/bots-intro-e2e.ts [--t3-port 4951 --control-port 4952 --web-port 5351] [--shots DIR] [--keep]
import "../lib/privateHome.mjs";

import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { INTRO_MARKER, INTRO_TITLE, isIntroMessage } from "../../packages/bot-kit/src/bots/intro.ts";
import { findTemplate } from "../../packages/bot-kit/src/bots/templates.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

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
// The sandbox tools (bwrap, socat and their manifest) from the dev install, as rules-e2e.ts copies
// them: on a host without a system bwrap, a stack without them opens on the setup screen instead.
const devTools = path.join(devRoot(), "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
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
/** The hello's two rows (FirstRun.tsx), as [bubble, text]. */
const helloRows = `[...document.querySelectorAll('[data-testid=first-run]')].map((el) => [el.dataset.bubble, el.textContent])`;
const hasHello = `document.querySelectorAll('[data-testid=first-run][data-bubble=hello], [data-testid=first-run][data-bubble=start]').length === 2`;
const questionCards = `document.querySelectorAll('[data-testid=question-card]').length`;
/** The sidebar row of the Bot whose page this is: its words. */
const rowText = `(() => { const slug = location.pathname.split('/')[2]; return document.querySelector('[data-testid=roster-row][data-slug="' + slug + '"]')?.innerText ?? null; })()`;
/** That row's avatar badge (rowView.ts avatarBadge): null for a bare face. */
const rowBadge = `(() => { const slug = location.pathname.split('/')[2]; return document.querySelector('[data-testid=roster-row][data-slug="' + slug + '"] [data-badge]')?.dataset.badge ?? null; })()`;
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
  // OpenBot is the primary Bot from the start (bots/primary.ts; BotState.primary, checked below),
  // with no Look ahead offer while its first run still waits.
  probe("z.offer", `!!${q("[data-testid=primary-offer]")}`),
  // A brand-new install's only Bot is calm: its card is no "waiting on you" badge (the primary's star instead).
  until("z.row", `!!${q("[data-testid=roster-row][data-slug=openbot] [data-badge]")}`, 10_000),
  probe("z.badge", `${q("[data-testid=roster-row][data-slug=openbot] [data-badge]")}?.dataset.badge ?? null`),
);

// 1. A blank Bot with the hello.
steps.push(
  { goto: `${web}/bots/new/blank` },
  ...fillForm(`Intro QA ${stamp}`, "Checks a new Bot's hello.", false),
  probe("form.skipIntro", `${q("[data-testid=skip-intro]")}.getAttribute('aria-checked')`),
  probe("form.note", `${q("[data-testid=skip-intro-note]")}.textContent`),
  { click: "[data-testid=create-bot]" },
  probe("a.path", pathAfter("/bots/new/blank")),
  slugOfPath("a.slug"),
  until("a.hello", hasHello),
  probe("a.rows", helloRows),
  { sleep: 2500 },
  probe("a.cards", questionCards),
  probe("a.chips", introChips),
  probe("a.bubbles", userBubbles),
  probe("a.hidden", introHidden),
  probe("a.composer", `!${q("[data-testid=composer-input]")}.disabled`),
  until("a.row", `(${rowText} ?? '').includes("Tell me what you'd like me to take on first.")`),
  probe("a.rowText", rowText),
  probe("a.badge", rowBadge),
  probe("a.state", inPageIntro()),
  // Reload: the same two lines, nothing sent.
  { eval: "location.reload(), 'reloaded'" },
  { waitFor: "[data-testid=app-shell]" },
  until("a.reload.hello", hasHello),
  { sleep: 2500 },
  probe("a.reload.rows", helloRows),
  probe("a.reload.cards", questionCards),
  probe("a.reload.bubbles", userBubbles),
  probe("a.reload.state", inPageIntro()),
  // The owner writes first: an ordinary reply under the hello.
  { type: ["[data-testid=composer-input]", "Say hello back"] },
  { press: "Enter" },
  until("a.sent", `${userBubbles} === 1`),
  // The fake agent echoes it: the words twice on screen, the owner's bubble and the reply.
  until("a.replied", `${mainText}.split("Say hello back").length > 2`, 30_000),
  probe("a.sent.hello", hasHello),
);

// 2. Skip intro.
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
  probe("b.hello", `document.querySelectorAll('[data-testid=first-run]').length`),
  probe("b.empty.after", `!!${q("[data-testid=chat-empty]")}`),
  probe("b.state", inPageIntro()),
);

/** One tap on a template's tile: the guard, then Create, then the new Bot's path. */
const tapTemplate = (id: string, key: string): Array<Step> => [
  { goto: `${web}/bots/new` },
  { waitFor: `[data-testid=template-create-${id}]` },
  { sleep: 1200 },
  // The guard: the tiles create on the default model's instance; never on anything but the fake agent.
  { eval: `(() => { const t = ${q("[data-testid=template-tiles]")}.dataset.instance; if (t !== ${JSON.stringify(instance)}) throw new Error('refusing to create a Bot on ' + t); return t; })()` },
  probe(`${key}.rows`, `document.querySelectorAll('[data-testid^=template-create-]').length`),
  // A tap opens its preview (what Create makes); Create there makes it.
  { click: `[data-testid=template-create-${id}]` },
  { waitFor: "[data-testid=template-preview-create]" },
  { sleep: 400 },
  { click: "[data-testid=template-preview-create]" },
  probe(`${key}.path`, pathAfter("/bots/new")),
  slugOfPath(`${key}.slug`),
  probe(`${key}.search`, "location.search"),
  until(`${key}.hello`, hasHello),
];

// 2b. Back on a template's preview (QA h-13): New Bot opened from the chat above, a tile's preview,
//    then Back closes the preview and New Bot stays; a second Back closes New Bot (the chat again);
//    Forward twice opens the preview again; Esc closes it without leaving an extra entry (one Back
//    then closes New Bot).
const preview = `document.querySelector('[data-testid=template-preview]')`;
const gallery = `(location.pathname === '/bots/new' && location.search === '' && !!${q("[data-testid=template-gallery]")})`;
const backAtChat = `(location.pathname === window.__h13from && !${q("[data-testid=new-bot]")})`;
steps.push(
  { eval: "(window.__h13from = location.pathname)" },
  { eval: pointer(`document.querySelector('[data-testid=toolbar-new-bot], [data-testid=rail-new-bot]')`) },
  until("h13.gallery", `${gallery} && !!${q("[data-testid=template-create-inbox-triage]")} && !${q("[data-testid=template-create-inbox-triage]")}.disabled`),
  { sleep: 600 },
  { click: "[data-testid=template-create-inbox-triage]" },
  until("h13.open", `location.search === '?preview=inbox-triage' && !!${q("[data-testid=template-preview-create]")}`, 10_000),
  { sleep: 400 },
  { eval: "history.back()" },
  until("h13.back1", `${gallery} && !${preview}`, 10_000),
  { eval: "history.back()" },
  until("h13.back2", backAtChat, 10_000),
  { eval: "history.forward()" },
  until("h13.fwd1", `${gallery} && !${preview}`, 10_000),
  { eval: "history.forward()" },
  until("h13.fwd2", `location.search === '?preview=inbox-triage' && !!${q("[data-testid=template-preview-create]")}`, 10_000),
  { sleep: 400 },
  { press: "Escape" },
  until("h13.esc", `${gallery} && !${preview}`, 10_000),
  { eval: "history.back()" },
  until("h13.esc.back", backAtChat, 10_000),
);

// 3. One tap on a template tile that suggests apps (simplify-v04 change 8): the Bot is made and its
//    chat opens on its hello, no Connect apps detour (a Bot that needs an app asks in the chat).
steps.push(
  ...tapTemplate("inbox-triage", "c"),
  probe("c.rows.hello", helloRows),
  { sleep: 2500 },
  probe("c.cards", questionCards),
  probe("c.chips", introChips),
  probe("c.bubbles", userBubbles),
  until("c.row", `(${rowText} ?? '').includes(${JSON.stringify(findTemplate("inbox-triage")!.start)})`),
  probe("c.rowText", rowText),
  probe("c.badge", rowBadge),
  probe("c.state", inPageIntro()),
);

// Screenshots: three template Bots' first screen, 1440 dark and 390 light.
const SHOT_TEMPLATES = ["chief-of-staff", "study-buddy", "travel-planner"] as const;
if (values.shots) {
  fs.mkdirSync(values.shots, { recursive: true });
  for (const id of SHOT_TEMPLATES) {
    steps.push(
      { viewport: [1440, 900] },
      { dark: false },
      ...tapTemplate(id, `shot.${id}`),
      { sleep: 1500 },
      probe(`shot.${id}.rowsShown`, helloRows),
      probe(`shot.${id}.badge`, rowBadge),
      // The "Created …" toast would cover the hello on a phone: dismissed, as a person would.
      { eval: `(() => { for (const close of document.querySelectorAll('[data-slot=toast-close]')) close.click(); return true; })()` },
      { sleep: 700 },
      { dark: true },
      { sleep: 600 },
      { screenshot: path.join(values.shots, `${id}-1440-dark.png`) },
      { viewport: [390, 844] },
      { dark: false },
      { sleep: 900 },
      { screenshot: path.join(values.shots, `${id}-390-light.png`) },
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
  check("…and offers no Look ahead while its first run asks", got("z.offer") === false, got("z.offer"));
  check("…and its row is not marked as waiting on you (the primary's star)", got("z.badge") === "primary", got("z.badge"));
  check("create form: Skip intro is off by default", got("form.skipIntro") === "false", got("form.skipIntro"));
  check("create form: says what the first chat does", got("form.note") === "It opens with a short hello: what it does and how to start.", got("form.note"));
  const a = String(got("a.slug") ?? "");
  const blankHello = [
    ["hello", `Hi, I'm Intro QA ${stamp}.`],
    ["start", "Tell me what you'd like me to take on first."],
  ];
  check("blank Bot: Create opens its chat", got("a.path") === `/bots/${a}`, got("a.path"));
  check("…on its two-line hello, by its name", JSON.stringify(got("a.rows")) === JSON.stringify(blankHello), got("a.rows"));
  check("…and no question card", got("a.cards") === 0, got("a.cards"));
  check("nothing of an intro turn shows (no chip, no user bubble, no prompt)", got("a.chips") === 0 && got("a.bubbles") === 0 && got("a.hidden") === true, [got("a.chips"), got("a.bubbles"), got("a.hidden")]);
  check("the composer is ready", got("a.composer") === true);
  check("its sidebar row previews the hello, not a question", got("a.row") === true && !/Has a question/.test(String(got("a.rowText"))), got("a.rowText"));
  check("…and no badge that says it waits on you", got("a.badge") === null, got("a.badge"));
  check("BotState.intro is pending (the hello: nothing sent)", JSON.stringify(got("a.state")) === JSON.stringify({ status: "pending" }), got("a.state"));
  check("reload: the same hello, still no card or user bubble", JSON.stringify(got("a.reload.rows")) === JSON.stringify(blankHello) && got("a.reload.cards") === 0 && got("a.reload.bubbles") === 0, [got("a.reload.rows"), got("a.reload.cards"), got("a.reload.bubbles")]);
  check("reload: BotState unchanged", JSON.stringify(got("a.reload.state")) === JSON.stringify(got("a.state")), got("a.reload.state"));
  check("the owner's first message gets its reply, under the hello", got("a.sent") === true && got("a.replied") === true && got("a.sent.hello") === true, [got("a.sent"), got("a.replied"), got("a.sent.hello")]);

  const b = String(got("b.slug") ?? "");
  check("Skip intro: switched on", got("b.skipIntro") === "true", got("b.skipIntro"));
  check("Skip intro: the note says the chat opens empty", got("b.note") === "Its chat opens empty.", got("b.note"));
  check("Skip intro: the chat opens empty and stays empty", got("b.empty") === true && got("b.empty.after") === true && got("b.chips") === 0 && got("b.hello") === 0, [got("b.empty"), got("b.empty.after"), got("b.hello")]);
  check("Skip intro: BotState.intro is skipped", (got("b.state") as { status?: string } | null)?.status === "skipped", got("b.state"));

  check("Back on a template's preview closes the preview; New Bot stays on its gallery (QA h-13)", got("h13.gallery") === true && got("h13.open") === true && got("h13.back1") === true, [got("h13.gallery"), got("h13.open"), got("h13.back1")]);
  check("…a second Back closes New Bot, Forward twice opens the preview again", got("h13.back2") === true && got("h13.fwd1") === true && got("h13.fwd2") === true, [got("h13.back2"), got("h13.fwd1"), got("h13.fwd2")]);
  check("…Esc closes the preview without an extra entry: one Back then closes New Bot", got("h13.esc") === true && got("h13.esc.back") === true, [got("h13.esc"), got("h13.esc.back")]);

  const c = String(got("c.slug") ?? "");
  const triage = findTemplate("inbox-triage")!;
  check("New Bot lists the catalog's fourteen templates", got("c.rows") === 14, got("c.rows"));
  check("one tap on a template that suggests apps, then Create: its chat opens, no Connect apps detour", c !== "" && got("c.path") === `/bots/${c}` && got("c.search") === "", [got("c.path"), got("c.search")]);
  check(
    "template Bot: its hello names what it does, in the template's words",
    JSON.stringify(got("c.rows.hello")) ===
      JSON.stringify([
        ["hello", `Hi, I'm Inbox Triage. ${triage.hello}`],
        ["start", triage.start],
      ]),
    got("c.rows.hello"),
  );
  check("template Bot: no question card, chip or user bubble", got("c.cards") === 0 && got("c.chips") === 0 && got("c.bubbles") === 0, [got("c.cards"), got("c.chips"), got("c.bubbles")]);
  check("template Bot: its sidebar row previews the hello, not \"Has a question\"", got("c.row") === true && !/Has a question/.test(String(got("c.rowText"))), got("c.rowText"));
  check("template Bot: no badge that says it waits on you", got("c.badge") === null, got("c.badge"));
  check("template Bot: BotState.intro is pending", JSON.stringify(got("c.state")) === JSON.stringify({ status: "pending" }), got("c.state"));

  if (values.shots) {
    for (const id of SHOT_TEMPLATES) {
      const template = findTemplate(id)!;
      const rows = got(`shot.${id}.rowsShown`) as ReadonlyArray<readonly [string, string]> | undefined;
      check(`screenshots ${id}: its own hello on screen`, got(`shot.${id}.hello`) === true && rows?.[0]?.[1]?.endsWith(template.hello) === true, rows);
      check(`screenshots ${id}: its row has no waiting badge`, got(`shot.${id}.badge`) === null, got(`shot.${id}.badge`));
    }
    process.stdout.write(`${report.screenshots.length} screenshots in ${values.shots}\n`);
  }
  check("no page errors", report.pageErrors.length === 0, report.pageErrors);

  // T3's side: no intro message anywhere; the blank Bot has only the owner's message; the template Bot none (zero model turns).
  const threadOf = async (slug: string) => {
    const state = await control.botState(slug);
    return state.ok ? ((state.value as { homeThreadId?: string }).homeThreadId ?? null) : null;
  };
  const usersOf = async (slug: string) => {
    const threadId = slug ? await threadOf(slug) : null;
    if (threadId === null) return null;
    const view = await withT3Script(t3(), (client) => client.thread(threadId));
    return view.messages.filter((message) => message.role === "user").map((message) => message.text);
  };
  const blankUsers = await usersOf(a);
  check("blank Bot: T3 has only the owner's own message, no intro", blankUsers !== null && blankUsers.length === 1 && blankUsers[0]!.startsWith("Say hello back") && !blankUsers.some(isIntroMessage), blankUsers);
  const templateThread = c ? await threadOf(c) : null;
  const templateView = templateThread ? await withT3Script(t3(), (client) => client.thread(templateThread)) : null;
  check("template Bot: T3 has no message in its chat (zero model turns)", templateView !== null && templateView.messages.length === 0, templateView?.messages.length);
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
  if (!values.keep) {
    // The copied sandbox tools and the launcher's zdotdir are read-only: writable first, then gone.
    execFileSync("chmod", ["-R", "u+w", scratch]);
    removeState(scratch);
  }
}
process.stdout.write(failures === 0 ? "all checks passed\n" : `${failures} check(s) failed\n`);
process.exit(failures === 0 ? 0 : 1);
