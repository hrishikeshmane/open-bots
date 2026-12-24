#!/usr/bin/env node
// End to end: the Bot lifecycle through bot-web, against the isolated server (:4773) with the
// fake provider. Drives the real UI (scripts/qa/browser.mjs, headless, throwaway profile) and
// checks T3, the Bot folders and the launcher's BotState between steps:
//
//   1. create from the Chief of Staff template (Customize in its preview, which the row opens)
//      → project on <state>/projects/<slug>, pinned Supervised home thread with auto-settle off,
//        3 routines paused in it, bot.json + CLAUDE.md/AGENTS.md/SOUL.md/IDENTITY.md/USER.md/
//        MEMORY.md written, BotState in <state>/bots-state/<slug> (none in the folder)
//   2. edit it: rules and label → AGENTS.md and bot.json rewritten through T3, BotState label and
//      generated digests updated
//   3. export → the .openbots.json has no memory (a sentinel written into MEMORY.md), no state
//   4. import it as a copy → <slug>-2, imported, routines paused, fresh memory
//   5. duplicate the original → new slug, same persona, fresh memory, derivedFrom
//   6. rename and hide the duplicate → T3 titles follow, BotState hidden, under Hidden Bots
//   7. a create that fails (a disallowed file, an invalid schedule) leaves no folder, project,
//      routine or state, and frees the name
//   7b. bot.json changed outside open-bots (a memory sentinel put into its rules): Duplicate,
//      Export and a blind Save refuse it, in the pages and in ~/lib/bots; nothing is copied
//   8. delete all three (routines paused, no apps: no slug to type) → projects, threads and routines (by recorded id),
//      folders, state gone
//
// Everything it creates is removed again, also on failure (unless --keep).
//
//   node scripts/qa/bots-lifecycle.ts [--web-port 5176] [--control-port 4789] [--shots /tmp/dir] [--keep]
//   node scripts/qa/bots-lifecycle.ts --private [--port 4971 --control-port 4972 --web-port 5371]
//
// --private: a PRIVATE throwaway stack instead of the shared one (this checkout's launcher, a scratch
// state dir, the ports given, this checkout's fake agent, and this checkout's bot-web on Vite's dev
// server: the rollback step imports the app's own modules from /src, which only Vite serves),
// stopped and removed at the end.
//
// --control-port is the control API bot-web pairs with (the shared one is 4779; a worktree that
// changed it runs scripts/qa/control-sidecar.mjs). Never contacts 3773/3774.
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { devRoot } from "../lib/ownHome.mjs";
import { startAndEnd } from "../lib/startAndEnd.mjs";
import { makePairing } from "./pairing.mjs";
import { removeState } from "./removeState.mjs";
import { signalGroup } from "../lib/ownProcesses.mjs";
import { onInterrupt } from "../lib/onInterrupt.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values: parsed } = parseArgs({
  options: {
    "web-port": { type: "string", default: process.env.OPEN_BOTS_WEB_PORT ?? "5174" },
    "control-port": { type: "string", default: process.env.OPEN_BOTS_CONTROL_PORT ?? "4779" },
    port: { type: "string", default: "4773" },
    private: { type: "boolean", default: false },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const PRIVATE = parsed.private === true;
const values = PRIVATE
  ? {
      ...parsed,
      port: process.argv.includes("--port") ? parsed.port : "4971",
      "control-port": process.argv.includes("--control-port") ? parsed["control-port"] : "4972",
      "web-port": process.argv.includes("--web-port") ? parsed["web-port"] : "5371",
    }
  : parsed;
for (const port of [values.port, values["web-port"], values["control-port"]]) {
  if (["3773", "3774"].includes(port)) throw new Error("ports 3773/3774 belong to the user's live T3");
  if (PRIVATE && ["4773", "4779", "5174"].includes(port)) throw new Error(`--private never uses the shared stack's port ${port}`);
}
const privateState = PRIVATE ? fs.mkdtempSync(path.join(os.tmpdir(), "openbots-lifecycle-state-")) : null;
if (privateState !== null) {
  process.env.OPEN_BOTS_DEV = "1";
  process.env.OPEN_BOTS_DEV_DIR = privateState;
  // The private server's port under both names: an OPEN_BOTS_SERVER_PORT the shell exports for
  // another stack would otherwise disagree with --port, and the launcher refuses that.
  process.env.OPEN_BOTS_SERVER_PORT = values.port;
  process.env.OPEN_BOTS_SERVER_PORT = values.port;
  for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME"]) delete process.env[name];
}
const web = `http://127.0.0.1:${values["web-port"]}`;
const stateRoot = path.resolve(process.env.OPEN_BOTS_DEV_DIR ?? devRoot());
const openbots = path.join(repo, "apps/openbots/bin/openbots.mjs");
const env = { ...process.env, OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };

let vite: ReturnType<typeof spawn> | null = null;
onInterrupt(() => {
  if (vite !== null) signalGroup(vite);
  if (privateState !== null) execFileSync(process.execPath, [openbots, "--dev", "stop"], { encoding: "utf8", env });
});
if (privateState !== null) {
  execFileSync(process.execPath, [openbots, "--dev", "start", "--no-web", "--port", values.port, "--control-port", values["control-port"]], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
  // Its own process group, so the end stops Vite and its children by the PID started here.
  vite = spawn("npm", ["run", "dev:web"], { cwd: repo, detached: true, stdio: "ignore", env: { ...env, OPEN_BOTS_VITE_WATCH: "0", OPEN_BOTS_DEFAULT_SERVER_URL: `http://127.0.0.1:${values.port}` } });
  for (let tries = 0; ; tries += 1) {
    if (await fetch(`http://127.0.0.1:${values["web-port"]}/`).then((response) => response.ok, () => false)) break;
    if (tries > 120) throw new Error(`Vite never answered on :${values["web-port"]}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
const t3Options = {
  url: `http://127.0.0.1:${values.port}`,
  token: (JSON.parse(execFileSync(process.execPath, [openbots, "--dev", "token", "--json"], { encoding: "utf8", env })) as { token: string }).token,
};
const control = makeControlClient({
  url: `http://127.0.0.1:${values["control-port"]}`,
  token: fs.readFileSync(path.join(stateRoot, "control", "token"), "utf8").trim(),
  // Node's fetch can reuse a keep-alive socket the server just closed: retry such a connect once.
  fetch: (async (input: string, init?: RequestInit) => {
    try {
      return await fetch(input, init);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return fetch(input, init);
    }
  }) as typeof fetch,
});

if (privateState !== null) {
  // This checkout's fake agent as the private server's `fake` instance (no model call).
  const scoped = (JSON.parse(execFileSync(process.execPath, [openbots, "--dev", "token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read"], { encoding: "utf8", env })) as { token: string }).token;
  await withT3Script({ url: t3Options.url, token: scoped }, (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent (no model)", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
}

const failures: Array<string> = [];
const passes: Array<string> = [];
function check(ok: boolean, what: string): void {
  (ok ? passes : failures).push(what);
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${what}\n`);
}

/** A one-time pairing link for this bot-web and control API (never printed: it is a secret); bearer only when the origin is allowed. */
const pairing = makePairing({ webPort: values["web-port"]!, env, stateRoot });
function pairLink(): string {
  const out = pairing.link();
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(out)?.[0];
  if (!link || !link.includes("controlTicket=")) throw new Error("no pairing link with a control ticket (is the control API running?)");
  return link;
}

type Step = Record<string, unknown>;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-lifecycle-"));
let sessions = 0;

/** Runs steps in a fresh headless browser that pairs first; returns the eval results. */
function browser(steps: ReadonlyArray<Step>): ReadonlyArray<unknown> {
  sessions += 1;
  const file = path.join(scratch, `steps-${sessions}.json`);
  fs.writeFileSync(file, JSON.stringify([{ goto: pairLink() }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, ...steps]), { mode: 0o600 });
  let out: string;
  try {
    // Vite's dev server compiles a page's modules on first use: a private stack gets more time.
    out = execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", PRIVATE ? "60000" : "30000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    const stdout = String((error as { stdout?: unknown }).stdout ?? "");
    const reported = stdout.startsWith("{") ? (JSON.parse(stdout) as { error?: string }).error : null;
    throw new Error(`browser session ${sessions}: ${reported ?? String(error).slice(0, 300)}`);
  }
  fs.rmSync(file);
  const report = JSON.parse(out) as { evals: Array<unknown>; pageErrors: Array<unknown>; console: Array<string> };
  check(report.pageErrors.length === 0, `browser session ${sessions}: no page errors${report.pageErrors.length ? ` (${report.pageErrors.map((error) => startAndEnd(error)).join(" | ")})` : ""}`);
  // A helper's own evals (viaPanel's toggle) say SKIP: the callers count only theirs.
  return report.evals.filter((value) => value !== SKIP);
}
const SKIP = "qa:skip";

const shot = (name: string): ReadonlyArray<Step> => (values.shots ? [{ screenshot: path.join(values.shots, `${name}.png`) }] : []);
/** Resolves once location.pathname leaves `from` (or after 25 s), to the new pathname. */
const leave = (from: string): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => (location.pathname !== ${JSON.stringify(from)} || Date.now() - t0 > 25000 ? resolve(location.pathname) : setTimeout(tick, 200)); tick(); })`,
});
/** The delete's closing toast ("Deleted …", or "Couldn't delete …"), or null after 30 s: the delete runs in the page after the dialog closes. */
const deleteToast: Step = {
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { const text = [...document.querySelectorAll('[data-slot=toast-viewport] > [data-position]')].map((node) => node.textContent ?? '').find((text) => /Deleted|Couldn't delete/.test(text)); if (text || Date.now() - t0 > 30000) resolve(text ?? null); else setTimeout(tick, 200); }; tick(); })`,
};
const selectText = (selector: string): Step => ({ eval: `(document.querySelector(${JSON.stringify(selector)}).select(), "selected")` });
/** Base UI's Select opens on pointer events, not a bare click(). */
const press = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
/**
 * The form's provider set to the shared fake agent, and checked: the default here can be the real
 * claude-bots instance (logged in), and a Bot there would run real turns (its creation intro the
 * moment its chat opens). The run stops rather than create on anything else.
 */
const pickFakeProvider = (): ReadonlyArray<Step> => [
  // The create form folds the rest under More options (simplify-v04 change 8); the provider shows there when more than one is ready.
  { eval: `(() => { const toggle = document.querySelector('[data-testid=more-options-toggle]'); if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggle.click(); return !!toggle; })()` },
  { sleep: 500 },
  { eval: `document.querySelector('[data-testid=bot-provider]') ? ${press(`document.querySelector('[data-testid=bot-provider]')`)} : 'one provider'` },
  { sleep: 500 },
  { eval: `document.querySelector('[data-testid=bot-provider]') ? ${press(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith('Fake agent (no model)'))`)} : 'one provider'` },
  { sleep: 700 },
  { eval: `(() => { const t = document.querySelector('[data-testid=bot-model]')?.dataset.instance; if (t !== 'fake') throw new Error('refusing to create a Bot on ' + t); return t; })()` },
];
/**
 * A Bot's settings are its panel's Advanced tab (shell design §4): its chat, the header's pill (if
 * the panel is closed), Advanced, then a row (a sub-page's or an action's). Driven by taps, not the
 * old /edit?section=, /duplicate and /delete links: in Vite's dev build (StrictMode) those land on
 * the panel's Details tab instead (reported with this unit's QA).
 */
const viaPanel = (slug: string, row: string): ReadonlyArray<Step> => [
  { goto: `${web}/bots/${slug}` },
  { waitFor: "[data-testid=composer-input]" },
  { sleep: 800 },
  { eval: "(() => { if (!document.querySelector('[data-testid=bot-panel]')) document.querySelector('[data-testid=chat-pill-toggle]')?.click(); return SKIP; })()".replace("SKIP", JSON.stringify(SKIP)) },
  { waitFor: "[data-testid=bot-panel-tab-advanced]" },
  { click: "[data-testid=bot-panel-tab-advanced]" },
  { waitFor: `[data-testid=${row}]` },
  { sleep: 400 },
  { click: `[data-testid=${row}]` },
];
const until = (expression: string): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => (${expression} || Date.now() - t0 > 20000 ? resolve(Boolean(${expression})) : setTimeout(tick, 200)); tick(); })`,
});

const root = path.join(stateRoot, "projects");
const created = new Set<string>();
const stamp = new Date().toISOString().replace(/\D/g, "").slice(8, 14);
const name = `QA Lifecycle ${stamp}`;
const slug = `qa-lifecycle-${stamp}`;
const MEMORY_SENTINEL = `SENTINEL-${stamp}-the-owner-lives-in-Lisbon`;

/** One short T3 session per check; a transient connect failure is retried twice. */
async function t3Call<A>(body: Parameters<typeof withT3Script<A, unknown>>[1]): Promise<A> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await withT3Script(t3Options, body);
    } catch (error) {
      if (attempt >= 3 || !String((error as { message?: unknown })?.message ?? error).includes("fetch failed")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 750 * attempt));
    }
  }
}
const listProjects = () => t3Call((t3) => t3.listProjects);
const listThreads = () => t3Call((t3) => t3.listThreads);
const listTasks = () => t3Call((t3) => t3.listScheduledTasks);
const readFile = (folder: string, file: string) => t3Call((t3) => t3.readFile(folder, file)).catch(() => null);
/** A project's title, from T3's REST listing (the script client lists ids and roots only). */
async function projectTitleOf(projectId: string): Promise<string | null> {
  const response = await fetch(`${t3Options.url}/api/projects`, { headers: { authorization: `Bearer ${t3Options.token}` } });
  let found: string | null = null;
  const visit = (value: unknown): void => {
    if (found !== null || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach(visit);
    const record = value as Record<string, unknown>;
    if (record["id"] === projectId && typeof record["title"] === "string") found = record["title"];
    else Object.values(record).forEach(visit);
  };
  visit(await response.json());
  return found;
}
const stateOf = async (botSlug: string) => {
  const result = await control.botState(botSlug);
  return result.ok ? (result.value as Record<string, any>) : null;
};

/** The project, home thread and routines of a Bot folder, as T3 has them. */
async function inT3(botSlug: string) {
  const folder = path.join(root, botSlug);
  const project = (await listProjects()).find((candidate) => candidate.workspaceRoot === folder) ?? null;
  const threads = project ? (await listThreads()).filter((thread) => thread.projectId === project.id) : [];
  const tasks = project ? (await listTasks()).filter((task) => task.projectId === project.id) : [];
  return { folder, project, threads, tasks };
}

async function cleanup(botSlug: string): Promise<void> {
  const { project, tasks } = await inT3(botSlug);
  for (const task of tasks) await t3Call((t3) => t3.deleteScheduledTask(task.id)).catch(() => undefined);
  if (project) {
    await fetch(`${t3Options.url}/api/projects/mutate`, {
      method: "POST",
      headers: { authorization: `Bearer ${t3Options.token}`, "content-type": "application/json" },
      body: JSON.stringify({ type: "project.delete", commandId: crypto.randomUUID(), projectId: project.id, force: true }),
    }).catch(() => undefined);
  }
  await control.removeBotFolder(botSlug);
  await control.removeBotState(botSlug);
  await control.removeConnectors(botSlug);
}

try {
  // ---- 1. create from a template ------------------------------------------------------------
  const createdPath = browser([
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-gallery]" },
    ...shot("gallery"),
    // A row opens its preview; the preview's Customize opens the form (the row has no "⋯").
    { click: "[data-testid=template-create-chief-of-staff]" },
    { waitFor: "[data-testid=template-preview-customize]" },
    { click: "[data-testid=template-preview-customize]" },
    { waitFor: "[data-testid=new-bot-form]" },
    { sleep: 1200 },
    selectText("[data-testid=bot-name]"),
    { type: ["[data-testid=bot-name]", name] },
    ...pickFakeProvider(),
    // Skip intro: the create runs no intro turn.
    { eval: `(() => { const s = document.querySelector('[data-testid=skip-intro]'); if (s && s.getAttribute('aria-checked') !== 'true') s.click(); return s?.getAttribute('aria-checked') ?? null; })()` },
    { sleep: 300 },
    { click: "[data-testid=create-bot]" },
    leave("/bots/new/chief-of-staff"),
  ]).at(-1);
  created.add(slug);
  // Straight into its chat, even though Chief of Staff suggests apps (no Connect apps detour, simplify-v04 change 8).
  check(createdPath === `/bots/${slug}`, `create opens its chat /bots/${slug} (got ${String(createdPath)})`);
  const one = await inT3(slug);
  check(one.project !== null && one.project.workspaceRoot === path.join(root, slug), "a T3 project on the launcher-managed folder");
  const home = one.threads.find((thread) => thread.pinnedAt !== null);
  check(home !== undefined && one.threads.length === 1, "exactly one thread, pinned (the home thread)");
  check(home?.autoSettleDisabledAt !== null && home?.autoSettleDisabledAt !== undefined, "the home thread has auto-settle off");
  check(home?.runtimeMode === "approval-required", "the home thread is Supervised (approval-required)");
  check(home?.title === name, "the home thread is titled after the Bot (no titleSeed run)");
  check(one.tasks.length === 3 && one.tasks.every((task) => !task.enabled && task.threadId === home?.id && task.runtimeMode === "approval-required"), "3 starter routines, paused, Supervised, in the home thread");
  for (const file of ["bot.json", "CLAUDE.md", "AGENTS.md", "SOUL.md", "IDENTITY.md", "USER.md", "MEMORY.md"]) {
    check(fs.existsSync(path.join(one.folder, file)), `${file} written`);
  }
  check(!fs.existsSync(path.join(one.folder, ".openbots")), "no .openbots/ state in the Bot folder");
  const state1 = await stateOf(slug);
  check(state1?.homeThreadId === home?.id && state1?.placement?.pinned === true && state1?.placement?.section === "Daily", "BotState in the launcher: home thread, pinned, section Daily");
  check(Object.keys(state1?.routines ?? {}).length === 3 && state1?.install?.source?.kind === "template", "BotState binds the 3 routines and records the template");
  check(fs.statSync(path.join(stateRoot, "bots-state", slug, "state.json")).mode % 0o1000 === 0o600, "BotState file is 0600");
  // The Bot "learns" something private.
  fs.appendFileSync(path.join(one.folder, "MEMORY.md"), `\n- ${MEMORY_SENTINEL}\n`);
  fs.appendFileSync(path.join(one.folder, "USER.md"), `\n- Name: Ana ${stamp}\n`);

  // ---- 2-5. export, import as a copy, duplicate, hide ----------------------------------------
  const duplicateName = `QA Copy ${stamp}`;
  const duplicateSlug = `qa-copy-${stamp}`;
  const PASTE_EXPORT = `(() => {
    const field = document.querySelector('[data-testid=import-paste]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, sessionStorage.getItem('qa-export') ?? '');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return 'pasted';
  })()`;
  const EDIT_RULE = `- QA edit ${stamp}: answer in one line.`;
  const appendRule = `(() => {
    const field = document.querySelector('[data-testid=bot-rules]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, field.value + ${JSON.stringify(`\n${EDIT_RULE}`)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return 'edited';
  })()`;
  const renamed = `QA Copy Renamed ${stamp}`;
  const evals2 = browser([
    // The edit form is split across the Bot panel's sub-pages (shell design §4): the rules are
    // Advanced › Instructions, the tag Advanced › In the sidebar, each with its own Save.
    ...viaPanel(slug, "advanced-instructions"),
    { waitFor: "[data-testid=bot-panel-subpage][data-page=instructions] [data-testid=bot-rules]" },
    { sleep: 1000 },
    { eval: appendRule },
    { click: "[data-testid=save-bot]" },
    { waitFor: "[data-testid=saved]" },
    ...viaPanel(slug, "advanced-sidebar"),
    { waitFor: "[data-testid=bot-panel-subpage][data-page=sidebar] [data-testid=bot-tag]" },
    { sleep: 800 },
    { type: ["[data-testid=bot-tag]", "Lisbon"] },
    { click: "[data-testid=save-bot]" },
    until("document.querySelector('[data-testid=saved]')"),
    { goto: `${web}/bots/${slug}/export` },
    { waitFor: "[data-testid=export-json]" },
    { sleep: 800 },
    ...shot("export"),
    { eval: "(() => { const text = document.querySelector('[data-testid=export-json]').textContent; sessionStorage.setItem('qa-export', text); return text; })()" },
    { goto: `${web}/bots/import` },
    { waitFor: "[data-testid=import-paste]" },
    { eval: PASTE_EXPORT },
    { sleep: 300 },
    { click: "[data-testid=import-preview]" },
    { waitFor: "[data-testid=import-preview-view]" },
    { sleep: 800 },
    ...shot("import-preview"),
    { eval: "Boolean(document.querySelector('[data-testid=lint-clean]'))" },
    { eval: "document.querySelector('[data-testid=import-pinned]')?.textContent ?? ''" },
    { click: "[data-testid=import-install]" },
    leave("/bots/import"),
    ...viaPanel(slug, "open-duplicate"),
    { waitFor: "[data-testid=duplicate-name]" },
    { sleep: 800 },
    selectText("[data-testid=duplicate-name]"),
    { type: ["[data-testid=duplicate-name]", duplicateName] },
    { click: "[data-testid=confirm-duplicate]" },
    // Duplicate (Advanced › Actions) opens over the Bot's chat; its confirm goes to the copy's.
    leave(`/bots/${slug}`),
    ...viaPanel(duplicateSlug, "advanced-profile"),
    { waitFor: "[data-testid=bot-panel-subpage][data-page=profile] [data-testid=bot-name]" },
    { sleep: 800 },
    selectText("[data-testid=bot-name]"),
    { type: ["[data-testid=bot-name]", renamed] },
    { click: "[data-testid=save-bot]" },
    until("document.querySelector('[data-testid=saved]')"),
    // Hide is a row of the panel's Advanced › Actions (Back from Profile lands there).
    { click: "[data-testid=panel-back]" },
    { waitFor: "[data-testid=toggle-hidden]" },
    { click: "[data-testid=toggle-hidden]" },
    { sleep: 600 },
    until("document.querySelector('[data-testid=toggle-hidden]')?.textContent?.includes('Show')"),
    { goto: `${web}/bots/hidden` },
    { waitFor: "[data-testid=hidden-bot-row]" },
    { eval: "[...document.querySelectorAll('[data-testid=hidden-bot-row]')].map((row) => row.textContent).join('|')" },
    // The count is the account menu's Hidden Bots row (the owner row's popover, shell design §2).
    { eval: "(() => { [...document.querySelectorAll('[data-testid=account-button]')].find((button) => button.getClientRects().length > 0)?.click(); return null; })()" },
    { waitFor: "[data-testid=account-popover] [data-testid=hidden-bots-count]" },
    { eval: "document.querySelector('[data-testid=account-popover] [data-testid=hidden-bots-count]')?.textContent ?? ''" },
    { press: "Escape" },
  ]);
  const [, saved, exportedText, , lintClean, pinned, importedPath, , duplicatedPath, , renameSaved, , hiddenRows, , hiddenCount] = evals2;
  check(saved === true, "edit: saved");
  const agents = String(await readFile(one.folder, "AGENTS.md"));
  const botJson = JSON.parse(String(await readFile(one.folder, "bot.json"))) as Record<string, any>;
  const editedState = await stateOf(slug);
  check(agents.includes(EDIT_RULE) && String(botJson.persona?.rules).includes(EDIT_RULE), "edit: AGENTS.md and bot.json rewritten with the new rule (through T3)");
  check(editedState?.placement?.label === "Lisbon" && editedState?.placement?.pinned === true, "edit: the tag lands in BotState, placement kept");
  check(editedState?.generated?.["AGENTS.md"] === `sha256-${createHash("sha256").update(agents).digest("base64")}`, "edit: BotState records the new AGENTS.md digest");
  check(String(await readFile(one.folder, "MEMORY.md")).includes(MEMORY_SENTINEL), "edit: memory untouched");
  const exported = String(exportedText ?? "");
  let file: Record<string, any> = {};
  try {
    file = JSON.parse(exported) as Record<string, any>;
  } catch {
    check(false, "the export is JSON");
  }
  check(file.openbot === 1 && typeof file.integrity === "string" && file.spec?.name === name, "export: an .openbots.json of the Bot");
  for (const leak of [MEMORY_SENTINEL, `Ana ${stamp}`, home?.id ?? "-", one.project?.id ?? "-", one.folder, ...one.tasks.map((task) => task.id)]) {
    check(!exported.includes(leak), `export leaks nothing private (${leak.slice(0, 32)}…)`);
  }
  check(!/"(placement|grants|audiences|homeThreadId|projectId|environmentId)"/.test(exported), "export carries no BotState keys");
  check((file.spec?.starterRoutines ?? []).length === 3, "export carries the 3 routines as templates");

  const importedSlug = `${slug}-2`;
  created.add(importedSlug);
  created.add(duplicateSlug);
  check(lintClean === true, "import preview: the lint finds nothing in our own export");
  check(String(pinned).includes("integrity checked"), "import preview: the digest is checked");
  check(importedPath === `/bots/${importedSlug}`, `import navigates to /bots/${importedSlug} (got ${String(importedPath)})`);
  const imported = await inT3(importedSlug);
  const importedState = await stateOf(importedSlug);
  check(imported.project !== null && imported.tasks.length === 3 && imported.tasks.every((task) => !task.enabled), "import: a new project with 3 paused routines");
  check(importedState?.trust?.origin === "imported" && importedState?.install?.source?.kind === "file" && typeof importedState?.install?.planDigest === "string", "import: BotState says imported, with the consented plan digest");
  check(!String(await readFile(imported.folder, "MEMORY.md")).includes(MEMORY_SENTINEL), "import: fresh memory");
  const importedSpec = JSON.parse(String(await readFile(imported.folder, "bot.json"))) as Record<string, any>;
  check(importedSpec.id === slug && importedSpec.persona?.rules === file.spec?.persona?.rules, "import: keeps the author's spec id and the persona");

  check(duplicatedPath === `/bots/${duplicateSlug}`, `duplicate navigates to /bots/${duplicateSlug} (got ${String(duplicatedPath)})`);
  const duplicate = await inT3(duplicateSlug);
  const duplicateSpec = JSON.parse(String(await readFile(duplicate.folder, "bot.json"))) as Record<string, any>;
  check(duplicate.project !== null && duplicate.tasks.length === 3 && duplicate.tasks.every((task) => !task.enabled), "duplicate: a new project with 3 paused routines");
  check(duplicateSpec.persona?.soul === file.spec?.persona?.soul && duplicateSpec.provenance?.derivedFrom?.id === slug, "duplicate: same persona, derivedFrom the original");
  check(!String(await readFile(duplicate.folder, "MEMORY.md")).includes(MEMORY_SENTINEL) && !String(await readFile(duplicate.folder, "USER.md")).includes(`Ana ${stamp}`), "duplicate: no memory copied");
  check(renameSaved === true, "rename: saved");
  const renamedT3 = await inT3(duplicateSlug);
  const projectTitle = await projectTitleOf(renamedT3.project?.id ?? "");
  check(projectTitle === renamed && renamedT3.threads.every((thread) => thread.title === renamed), `rename: the T3 project and home thread take the new name (project ${JSON.stringify(projectTitle)}, threads ${JSON.stringify(renamedT3.threads.map((thread) => thread.title))})`);
  check((await stateOf(duplicateSlug))?.placement?.hidden === true, "hide: BotState hidden");
  check(String(hiddenRows).includes(renamed) && String(hiddenCount) !== "", "hide: listed under Hidden Bots, counted in the account menu");

  // ---- rollback: a create that fails leaves nothing behind -------------------------------------
  // Driven through the app's own lifecycle module (Vite serves it at /src/…), with a plan that
  // fails in the adapter (a file outside the allowlist) and one T3 refuses (an invalid schedule).
  const rollbackSlugs = [`qa-rollback-file-${stamp}`, `qa-rollback-schedule-${stamp}`];
  rollbackSlugs.forEach((target) => created.add(target));
  const environmentId = String(state1?.environmentId ?? "");
  const listingBefore = await control.listBots();
  const projectsRoot = listingBefore.ok ? listingBefore.value.root : root;
  const ROLLBACK = `(async () => {
    const { createBot } = await import("/src/lib/bots/lifecycle.ts");
    const { launcherControlClient } = await import("/src/connection/control.ts");
    const control = launcherControlClient();
    const plan = (slug, extra) => ({ slug, workspaceRoot: ${JSON.stringify(projectsRoot)} + "/" + slug, spec: { name: "QA Rollback" }, model: { instanceId: "fake", model: "default" }, files: { "bot.json": "{}" }, routines: [], ...extra });
    const badFile = await createBot({ environmentId: ${JSON.stringify(environmentId)}, control, plan: plan(${JSON.stringify(rollbackSlugs[0])}, { files: { "bot.json": "{}", ".claude/settings.json": "{}" } }) });
    const badSchedule = await createBot({ environmentId: ${JSON.stringify(environmentId)}, control, plan: plan(${JSON.stringify(rollbackSlugs[1])}, { routines: [{ key: "x", title: "QA rollback routine", prompt: "p", schedule: { type: "daily", timeOfDay: "25:99" } }] }) });
    return JSON.stringify({ badFile, badSchedule });
  })()`;
  const tasksBefore = new Set((await listTasks()).map((task) => task.id));
  const [rollbackJson] = browser([{ goto: `${web}/bots/hidden` }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1000 }, { eval: ROLLBACK }]);
  const rollback = JSON.parse(String(rollbackJson ?? "{}")) as Record<string, { ok: boolean; error?: string }>;
  check(rollback.badFile?.ok === false && String(rollback.badFile?.error).includes("not a file OpenBots writes"), `rollback: a disallowed file path is refused (${String(rollback.badFile?.error).slice(0, 80)})`);
  check(rollback.badSchedule?.ok === false, `rollback: an invalid schedule fails the create (${String(rollback.badSchedule?.error).slice(0, 80)})`);
  const listingAfter = await control.listBots();
  for (const target of rollbackSlugs) {
    const left = await inT3(target);
    check(!fs.existsSync(left.folder) && left.project === null, `${target}: no folder and no project left`);
    check(!fs.existsSync(path.join(stateRoot, "bots-state", target)), `${target}: no state or creation record left`);
    check(listingAfter.ok && !listingAfter.value.taken.includes(target), `${target}: the name is free again${listingAfter.ok ? (listingAfter.value.taken.includes(target) ? " (still taken)" : "") : ` (listing failed: ${listingAfter.error})`}`);
    created.delete(target);
  }
  const orphanTasks = (await listTasks()).filter((task) => !tasksBefore.has(task.id) && task.title === "QA rollback routine");
  check(orphanTasks.length === 0, "rollback: no routine left behind");

  // ---- bot.json changed outside open-bots: no copy, no export, no blind save ------------------
  // The reviewer's bypass: a memory sentinel put into bot.json (an approved agent write, a hand
  // edit), then Duplicate. The copy would record the doctored bot.json as its own clean baseline.
  const botJsonPath = path.join(one.folder, "bot.json");
  const pristine = fs.readFileSync(botJsonPath, "utf8");
  const doctored = JSON.parse(pristine) as Record<string, any>;
  doctored.persona.rules = `${doctored.persona.rules}\n- The owner: ${MEMORY_SENTINEL}`;
  fs.writeFileSync(botJsonPath, `${JSON.stringify(doctored, null, 2)}\n`);
  const driftCopySlug = `qa-drift-copy-${stamp}`;
  created.add(driftCopySlug);
  const IN_PAGE_GATES = `(async () => {
    const bots = await import("/src/lib/bots/index.ts");
    const { launcherControlClient } = await import("/src/connection/control.ts");
    const known = bots.lastBotRecord(${JSON.stringify(slug)});
    if (!known) return JSON.stringify({ missing: true });
    const control = launcherControlClient();
    const duplicate = await bots.duplicateBot({ environmentId: known.environmentId, control, record: known.record, name: ${JSON.stringify(`QA Drift Copy ${stamp}`)}, model: { instanceId: "fake", model: "default" }, context: { root: ${JSON.stringify(projectsRoot)}, taken: [], now: new Date().toISOString(), createdWith: "qa" } });
    const save = await bots.saveBot({ environmentId: known.environmentId, control, record: known.record, plan: { spec: known.record.spec, files: { "bot.json": "{}" }, title: null, model: null, placement: known.record.state.placement } });
    return JSON.stringify({ duplicate, save });
  })()`;
  const driftEvals = browser([
    ...viaPanel(slug, "open-duplicate"),
    { waitFor: "[data-testid=duplicate-dialog]" },
    until("document.querySelector('[data-testid=duplicate-blocked]')"),
    { eval: "document.querySelector('[data-testid=confirm-duplicate]')?.disabled === true" },
    { eval: IN_PAGE_GATES },
    { goto: `${web}/bots/${slug}/export` },
    { waitFor: "[data-testid=export-view]" },
    until("document.querySelector('[data-testid=export-drift]')"),
    { eval: "document.querySelector('[data-testid=export-json]') === null" },
    ...viaPanel(slug, "advanced-profile"),
    { waitFor: "[data-testid=edit-bot-form]" },
    until("document.querySelector('[data-testid=spec-drift]')"),
    { eval: "document.querySelector('[data-testid=save-bot]')?.disabled === true" },
  ]);
  const [dupBlocked, dupDisabled, gatesJson, exportBlocked, exportHidden, editBlocked, saveDisabled] = driftEvals;
  check(dupBlocked === true && dupDisabled === true, "drift: Duplicate says why and is disabled when bot.json was changed outside OpenBots");
  const gates = JSON.parse(String(gatesJson ?? "{}")) as { duplicate?: { ok: boolean; error?: string }; save?: { ok: boolean; error?: string } };
  check(gates.duplicate?.ok === false && String(gates.duplicate?.error).includes("changed outside OpenBots"), `drift: lib/bots duplicateBot refuses it too (${String(gates.duplicate?.error).slice(0, 80)})`);
  check(gates.save?.ok === false && String(gates.save?.error).includes("changed outside OpenBots"), `drift: lib/bots saveBot refuses it without the review (${String(gates.save?.error).slice(0, 80)})`);
  check(!fs.existsSync(path.join(root, driftCopySlug)) && (await stateOf(driftCopySlug)) === null, "drift: no copy was made (no folder, no state)");
  check(exportBlocked === true && exportHidden === true, "drift: Export refuses and shows no JSON");
  check(editBlocked === true && saveDisabled === true, "drift: Edit asks for the review before saving");
  check(fs.readFileSync(botJsonPath, "utf8").includes(MEMORY_SENTINEL) && !String(await readFile(one.folder, "AGENTS.md")).includes(MEMORY_SENTINEL), "drift: nothing was regenerated from the doctored bot.json");
  created.delete(driftCopySlug);

  // ---- 6. delete all three --------------------------------------------------------------------
  // Recorded now: once a project is gone, "its threads and routines" can't be found through it.
  const recorded = new Map<string, { threads: ReadonlyArray<string>; tasks: ReadonlyArray<string> }>();
  for (const target of [importedSlug, duplicateSlug, slug]) {
    const before = await inT3(target);
    recorded.set(target, { threads: before.threads.map((thread) => thread.id), tasks: before.tasks.map((task) => task.id) });
    check(before.threads.length >= 1 && before.tasks.length === 3, `${target}: has its home thread and 3 routines before the delete`);
  }
  const deletions: Array<Step> = [];
  for (const target of [importedSlug, duplicateSlug, slug]) {
    deletions.push(
      ...viaPanel(target, "open-delete"),
      { click: "[data-testid=delete-details-toggle]" },
      { waitFor: "[data-testid=delete-summary]" },
      { sleep: 800 },
      ...(target === slug ? shot("delete-confirm") : []),
      { eval: "JSON.stringify({ asked: !!document.querySelector('[data-testid=delete-confirm-input]'), disabled: document.querySelector('[data-testid=confirm-delete]').disabled })" },
      { click: "[data-testid=confirm-delete]" },
      // Delete (Advanced › Actions) opens over the Bot's chat; its confirm leaves it.
      leave(`/bots/${target}`),
      deleteToast,
    );
  }
  const evals3 = browser(deletions);
  check(evals3.filter((value) => value === JSON.stringify({ asked: false, disabled: false })).length === 3, "with its routines paused and no apps, Delete asks for no slug and is enabled at once (the slug guards only a Bot with work under way)");
  const landed = evals3.filter((value): value is string => typeof value === "string" && value.startsWith("/"));
  const deleted = [importedSlug, duplicateSlug, slug];
  check(landed.length === 3 && landed.every((where, index) => where === "/" || (where.startsWith("/bots/") && where.split("/")[2] !== deleted[index])), `each delete lands on Home at once (/, or the Bot Home opens), never on the deleted Bot (${landed.join(", ")})`);
  check(evals3.filter((value) => typeof value === "string" && value.startsWith("Deleted")).length === 3, "each delete ends with its Deleted toast");
  const threadsAfter = new Set<string>((await listThreads()).map((thread) => thread.id));
  const tasksAfter = new Set((await listTasks()).map((task) => task.id));
  for (const target of [importedSlug, duplicateSlug, slug]) {
    const gone = await inT3(target);
    const ids = recorded.get(target)!;
    check(gone.project === null, `${target}: project gone from T3`);
    check(ids.threads.every((id) => !threadsAfter.has(id)), `${target}: its ${ids.threads.length} thread(s) gone (by id)`);
    check(ids.tasks.every((id) => !tasksAfter.has(id)), `${target}: its ${ids.tasks.length} routines gone (by id)`);
    check(!fs.existsSync(gone.folder), `${target}: folder gone`);
    check((await stateOf(target)) === null && !fs.existsSync(path.join(stateRoot, "bots-state", target)), `${target}: BotState gone`);
    created.delete(target);
  }
} catch (error) {
  check(false, `unexpected error: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  if (!values.keep) {
    for (const leftover of created) {
      await cleanup(leftover);
      process.stdout.write(`cleaned up ${leftover}\n`);
    }
  }
  removeState(scratch);
  if (vite !== null) signalGroup(vite);
  if (privateState !== null) {
    let stopped = true;
    try {
      execFileSync(process.execPath, [openbots, "--dev", "stop"], { encoding: "utf8", env });
    } catch {
      stopped = false; // its own words are on stderr
      process.exitCode = 1;
    }
    if (stopped && !values.keep) removeState(privateState);
  }
  process.stdout.write(`\n${passes.length} passed, ${failures.length} failed, ${sessions} browser sessions\n`);
  if (failures.length > 0) process.exitCode = 1;
}
