#!/usr/bin/env node
// New Bot's catalog and "Describe a Bot" (research 23; bot-kit catalog.ts, describe.ts; the
// launcher's POST /v1/drafts) end to end in a headless browser, on a PRIVATE throwaway stack (this
// checkout's launcher, a scratch state dir, the server on --t3-port, its launcher API on
// --control-port, this checkout's production build on --web-port; the shared :4773/:4779/:5174 and
// the user's 3773/3774 are never touched) with THIS checkout's fake agent as the model (no model
// call: a dev launcher points the chat titles' model, which a draft runs on, at the fake instance,
// and its `describe` script answers the describe prompt). In one paired session:
//   1. New Bot: fourteen template rows under a search and category chips; a search and a chip filter
//      them; "Describe the Bot you want" is the last row;
//   2. Describe: more than 20,000 characters can't be sent; a description → one draft turn → the
//      import preview with "This is a draft from your description…", the drafted name, a note for the
//      app OpenBots doesn't know (dropped), the routine paused, the app a request only;
//   3. Create: the Bot is made like an import (trust imported, nothing granted, routines paused);
//   4. the draft's chat, project and folder are gone from the server and the state dir.
//   --shots DIR: New Bot, Describe and the draft at 1440×900 and 390×844, light and dark.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/describe-e2e.ts [--t3-port 4991 --control-port 4992 --web-port 5391] [--shots DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { DRAFT_NOTICE } from "../../packages/bot-kit/src/bots/describe.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4991" },
    "control-port": { type: "string", default: "4992" },
    "web-port": { type: "string", default: "5391" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"];
for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!]) {
  if (RESERVED.includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; the others the shared stack's or other runs')`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-describe-e2e-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
// Never another install's server data or port; and no model routing: the draft runs on the fake agent only.
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
const instance = "fake";
const agentLabel = "Fake agent";

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 300)})` : ""}\n`);
};

type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 150); }; tick(); })`,
});
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const rows = `[...document.querySelectorAll('[data-testid^=template-create-]')].map((b) => b.getAttribute('data-testid').replace('template-create-', ''))`;
/** Sets a React-controlled textarea's value. */
const setText = (selector: string, value: string) =>
  `(() => { const f = ${q(selector)}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(f, ${value}); f.dispatchEvent(new Event('input', { bubbles: true })); return f.value.length; })()`;
const DESCRIPTION =
  "I want a Bot that helps me look after my vegetable garden. Every weekend morning it should tell me what to plant, water or harvest, based on the season and the weather. It could read my calendar to find a free hour, and check the Weatherly app for frost. Pasted from a page: https://example.com/garden-bot";
/** Describe → Draft it → the preview. */
const draftSteps = (prefix: string): Array<Step> => [
  { goto: `${web}/bots/new/describe` },
  { waitFor: "[data-testid=describe-text]" },
  { eval: setText("[data-testid=describe-text]", JSON.stringify(DESCRIPTION)) },
  { sleep: 300 },
  { click: "[data-testid=describe-write]" },
  until(`${prefix}.preview`, `!!${q("[data-testid=draft-notice]")} || !!${q("[data-testid=describe-error]")}`, 60_000),
];

const steps: Array<Step> = [];
// 1. New Bot: the catalog.
steps.push(
  { goto: `${web}/bots/new` },
  { waitFor: "[data-testid=template-tiles]" },
  { sleep: 1200 },
  probe("a.rows", rows),
  probe("a.chips", `[...document.querySelectorAll('[data-testid^=template-category-]')].map((n) => n.textContent.trim())`),
  probe("a.search", `!!${q("[data-testid=template-search]")}`),
  probe("a.last", `(() => { const all = [...document.querySelectorAll('[data-testid=template-gallery] a, [data-testid=template-gallery] button')]; return all.at(-1)?.getAttribute('data-testid') ?? null; })()`),
  probe("a.copy", `!/grok|\\bT3\\b|thread|seat/i.test(document.querySelector('[data-testid=main-pane]').innerText)`),
  { type: ["[data-testid=template-search]", "trip"] },
  { sleep: 400 },
  probe("a.searched", rows),
  // A real Esc in the focused field (CDP), as a person presses it: it clears the query and New Bot stays open.
  { press: "Escape" },
  { sleep: 300 },
  probe("a.cleared", `${rows}.length`),
  probe("a.stayed", `location.pathname`),
  { click: '[data-testid="template-category-Sales & support"]' },
  { sleep: 400 },
  probe("a.chipped", rows),
  { type: ["[data-testid=template-search]", "zzzz"] },
  { sleep: 400 },
  probe("a.none", `({ line: ${q("[data-testid=template-none]")}?.textContent ?? null, describe: !!${q("[data-testid=template-describe]")} })`),
  { click: "[data-testid=template-describe]" },
  until("b.path", `location.pathname === '/bots/new/describe' && !!${q("[data-testid=describe-text]")}`),
);
// 2. Describe: the cap, then a draft.
steps.push(
  { eval: setText("[data-testid=describe-text]", "'x'.repeat(20001)") },
  { sleep: 300 },
  probe("b.overDisabled", `${q("[data-testid=describe-write]")}.disabled`),
  probe("b.overSaid", `document.querySelector('[data-testid=describe-bot]').innerText.includes('more than 20,000 characters')`),
  ...draftSteps("b"),
  probe("b.notice", `${q("[data-testid=draft-notice]")}?.innerText.trim() ?? ${q("[data-testid=describe-error]")}?.innerText ?? null`),
  probe("b.name", `${q("[data-testid=import-name]")}?.innerText.trim() ?? null`),
  probe("b.notices", `[...document.querySelectorAll('[data-testid=import-notices] li')].map((n) => n.innerText.trim())`),
  probe("b.text", `document.querySelector('[data-testid=import-preview-view]')?.innerText ?? ''`),
  probe("b.install", `${q("[data-testid=import-install]")}?.innerText.trim() ?? null`),
  { eval: `(() => { const t = ${q("[data-testid=import-model]")}?.innerText ?? ''; if (!t.includes(${JSON.stringify(agentLabel)})) throw new Error('refusing to create on ' + t); return t; })()` },
  { click: "[data-testid=import-install]" },
  until("c.path", `/^\\/bots\\/garden-helper/.test(location.pathname)`, 40_000),
  probe("c.slug", `location.pathname.split('/')[2]`),
);
// --shots: the catalog, Describe and the draft, both widths and themes.
if (values.shots) {
  fs.mkdirSync(values.shots, { recursive: true });
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    for (const dark of [false, true]) {
      const label = `${width}-${dark ? "dark" : "light"}`;
      const shot = (screen: string) => path.join(values.shots!, `${screen}-${label}.png`);
      steps.push(
        { viewport: [width, height] },
        { dark },
        { goto: `${web}/bots/new` },
        { waitFor: "[data-testid=template-tiles]" },
        { sleep: 900 },
        { screenshot: shot("1-new-bot") },
        { goto: `${web}/bots/new/describe` },
        { waitFor: "[data-testid=describe-text]" },
        { eval: setText("[data-testid=describe-text]", JSON.stringify(DESCRIPTION)) },
        { sleep: 400 },
        { screenshot: shot("2-describe") },
        ...draftSteps(`shot.${label}`).slice(2),
        { sleep: 600 },
        { screenshot: shot("3-draft") },
      );
    }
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
  process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})\n`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: instance, displayName: agentLabel, commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const providers = (await withT3Script(t3("orchestration:read"), (client) => client.providers)) as ReadonlyArray<{ instanceId: string; displayName: string | null; enabled: boolean }>;
  if (!providers.some((provider) => provider.instanceId === instance && provider.enabled && provider.displayName === agentLabel)) throw new Error(`no enabled ${instance} named ${agentLabel}`);
  // The draft runs on the chat titles' model: on this dev stack, the fake instance and nothing else.
  const settings = JSON.parse(fs.readFileSync(path.join(scratch, "t3home", "userdata", "settings.json"), "utf8").replace(/^\uFEFF/, "")) as { textGenerationModelSelection?: { instanceId?: string } };
  check("the chat titles' model (what a draft runs on) is the fake agent", settings.textGenerationModelSelection?.instanceId === instance, settings.textGenerationModelSelection);
  if (settings.textGenerationModelSelection?.instanceId !== instance) throw new Error("refusing to draft on anything but the fake agent");

  // The route's refusals, before the browser.
  const short = await control.drafts.write("hi");
  check("POST /v1/drafts: a too-short text is refused, no turn", !short.ok && short.status === 400, short);
  const long = await control.drafts.write("x".repeat(20_001));
  check("POST /v1/drafts: more than 20,000 characters is refused", !long.ok && long.status === 413, long);

  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  steps.unshift({ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, { viewport: [1440, 900] }, { dark: false });
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  let report: Report;
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", stepsFile, "--timeout", "70000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    report = stdout ? (JSON.parse(stdout) as Report) : { evals: [], pageErrors: [], screenshots: [], error: String(error) };
  } finally {
    fs.rmSync(stepsFile, { force: true });
  }
  // Node's fetch can reuse a pooled socket the launcher already closed while the browser ran: one retry.
  let health = await control.health();
  if (!health.ok && health.status === 0) health = await control.health();
  check("the launcher still answers after the browser run", health.ok, health);
  const seen = new Map<string, unknown>();
  for (const value of report.evals) {
    if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
    const parsed = JSON.parse(value) as { name: string; value: unknown };
    seen.set(parsed.name, parsed.value);
  }
  const got = (name: string) => seen.get(name);
  check("browser run finished", report.error === undefined, report.error);

  const all = got("a.rows") as Array<string> | undefined;
  check("New Bot: fourteen template rows", all?.length === 14, all);
  check("…under a search and the chips All and six categories", got("a.search") === true && JSON.stringify(got("a.chips")) === JSON.stringify(["All", "Work", "Sales & support", "Marketing", "Hiring", "Learning", "Personal"]), got("a.chips"));
  check("…and Describe the Bot you want is the last row", got("a.last") === "template-describe", got("a.last"));
  check("…in words without Grok, T3, thread or seat", got("a.copy") === true);
  check("searching 'trip' leaves the travel planner", JSON.stringify(got("a.searched")) === JSON.stringify(["travel-planner"]), got("a.searched"));
  check("Escape clears the search, and New Bot stays open", got("a.cleared") === 14 && got("a.stayed") === "/bots/new", [got("a.cleared"), got("a.stayed")]);
  check("the Sales & support chip leaves its two", JSON.stringify(got("a.chipped")) === JSON.stringify(["sales-follow-ups", "support-drafts"]), got("a.chipped"));
  check("no match says so in one line, and Describe stays below", JSON.stringify(got("a.none")) === JSON.stringify({ line: "No templates match “zzzz”.", describe: true }), got("a.none"));
  check("the Describe row opens Describe", got("b.path") === true);
  check("more than 20,000 characters: Draft it is off and the page says why", got("b.overDisabled") === true && got("b.overSaid") === true, [got("b.overDisabled"), got("b.overSaid")]);
  check("a draft lands in the preview, said to be a draft", got("b.preview") === true && got("b.notice") === DRAFT_NOTICE, got("b.notice"));
  check("…named as the model drafted it", got("b.name") === "Garden Helper", got("b.name"));
  const notices = (got("b.notices") as Array<string> | undefined) ?? [];
  check("…with one note that the unknown app isn't asked for", notices.filter((notice) => /weatherly/i.test(notice)).length === 1, notices);
  check("…and the model's own note on what it guessed", notices.some((notice) => /guessed/i.test(notice)), notices);
  const text = String(got("b.text") ?? "");
  check("…its routine paused and its app a request only, with no ids, versions, file names or check results", /start paused/i.test(text) && /Google Calendar/.test(text) && /Nothing is connected yet/.test(text) && !/@\d|drafted here|AGENTS\.md|SOUL\.md|USER\.md|No hidden text/.test(text), text.slice(0, 300));
  check("…and Create Bot", got("b.install")?.toString().startsWith("Create Bot") === true, got("b.install"));
  const slug = String(got("c.slug") ?? "");
  check("Create opens the new Bot's chat", slug === "garden-helper", got("c.path"));

  // The Bot as the launcher keeps it: like any import.
  const state = await control.botState(slug);
  const value = (state.ok ? state.value : {}) as { trust?: { origin?: string }; grants?: Array<unknown>; install?: { source?: { kind?: string }; planDigest?: string }; routines?: Record<string, { scheduledTaskId?: string }>; projectId?: string };
  check("BotState: imported, nothing granted, consent recorded", value.trust?.origin === "imported" && (value.grants ?? []).length === 0 && typeof value.install?.planDigest === "string", state.ok ? value : [slug, state]);
  const routines = (await withT3Script(t3("orchestration:read"), (client) => client.listRoutines)) as ReadonlyArray<{ id: string; enabled: boolean; projectId: string }>;
  const mine = routines.filter((routine) => routine.projectId === value.projectId);
  check("its routine is created paused", mine.length === 1 && mine.every((routine) => !routine.enabled), mine);
  // The draft's turn left nothing behind: no project on the server outside the Bots, no folder.
  const projects = (await withT3Script(t3("orchestration:read"), (client) => client.listProjects)) as ReadonlyArray<{ id: string; workspaceRoot: string }>;
  const drafts = projects.filter((project) => project.workspaceRoot.includes(`${path.sep}drafts${path.sep}`));
  check("the draft's project is gone from the server", drafts.length === 0, drafts);
  const draftsDir = path.join(scratch, "drafts");
  const left = fs.existsSync(draftsDir) ? fs.readdirSync(draftsDir) : [];
  check("the draft's folder is gone", left.length === 0, left);
  if (values.shots) {
    for (const label of ["1440-light", "1440-dark", "390-light", "390-dark"]) check(`screenshots ${label}`, got(`shot.${label}.preview`) === true);
    process.stdout.write(`${report.screenshots.length} screenshots in ${values.shots}\n`);
  }
  check("no page errors", report.pageErrors.length === 0, report.pageErrors);
} catch (error) {
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  fs.rmSync(stepsFile, { force: true });
  if (!values.keep) removeState(scratch);
}
process.stdout.write(failures === 0 ? "all checks passed\n" : `${failures} check(s) failed\n`);
process.exit(failures === 0 ? 0 : 1);
