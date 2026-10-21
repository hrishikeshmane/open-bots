#!/usr/bin/env node
// Screenshots of the connectors screens (F5) at 1440×900, 820×1180 and 390×844, light and dark,
// in one paired headless session (scripts/qa/browser.mjs), with the fake Executor:
//   elsewhere /apps                       before apps are set up, as a computer that can't run them sees
//                                         it (OPEN_BOTS_DEV_EXECUTOR=unsupported): the grid, one plain
//                                         line and Use another computer; its dialog says coming soon
//   setup     /bots/<slug>/apps?setup=1   right after creating a Bot from the Chief of Staff template
//                                         (without the sandbox: the read-only notice, what Add gives)
//   editor    /bots/<slug>/apps           the grant editor after granting Gmail read+outbound, Calendar read
//                                         (without the sandbox: opted in through its dialog first)
//   apps      /apps                       Connect apps (Slack not connected, the Bot shown under Gmail)
//   details   /bots/<slug> + details      the Bot's "Apps" section with recent activity
//   audit     /bots/<slug>/apps/activity  the full log (a read, an approved send, a refusal)
// The Bot is created (on the fake agent: the run stops on any other provider) and the grant saved
// through the UI; the audit lines come from the installed .mcp.json entry run as Claude runs it.
// Everything is removed afterwards and the previous Executor config restored.
//
// On a PRIVATE throwaway stack: this checkout's launcher with a scratch state dir (the fake
// Executor and its config live there), the server on --t3-port, its launcher API on
// --control-port, this checkout's production build served on --web-port, and this checkout's
// fake agent; never 3773/3774 or the shared 4773/4779/5174. Stopped and removed at the end
// (--keep keeps the state dir).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/connectors-screens.ts --out DIR [--t3-port 4945 --control-port 4946 --web-port 5345] [--keep]
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { startMockApi } from "../../packages/connectors-mcp/integration/mock-api.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS launcher modules
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
// @ts-ignore
import { forgetHeads } from "../../apps/openbots/src/control/auditChain.mjs";
// @ts-ignore
import { executorDirs, holdFakeExecutor, installFakeFixture, removeExecutorConfig, writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
// @ts-ignore
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    "t3-port": { type: "string", default: "4945" },
    "control-port": { type: "string", default: "4946" },
    "web-port": { type: "string", default: "5345" },
    only: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
if (!values.out) throw new Error("--out <dir> is required");
for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
fs.mkdirSync(values.out, { recursive: true });
const web = `http://127.0.0.1:${values["web-port"]}`;
// The private stack's state: everything the launcher, the control API and this run write goes here.
const scratchState = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-connectors-screens-state-")));
// `unsupported`: this dev launcher answers as a computer that can't run apps until the fake is installed.
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV_EXECUTOR: "unsupported", OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratchState, OPEN_BOTS_T3_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
// Never another install's server data or port; and no model routing: Bots run on the fake agent only.
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const layout = resolveLayout({ dev: true, env });
const paths = controlPaths(layout, { env });
const openbotsBin = path.join(repo, "apps/openbots/bin/openbots.mjs");
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [openbotsBin, "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
/** Stops the private stack and removes its state (unless --keep). */
const teardown = () => {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) fs.rmSync(scratchState, { recursive: true, force: true });
};
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let control: ReturnType<typeof makeControlClient>;
// The launcher's cached script session (15 min), read again every 10.
let cached: { readonly token: string; readonly at: number } | null = null;
const t3Options = {
  url: t3Url,
  get token() {
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return cached.token;
  },
};

const stamp = new Date().toISOString().replace(/\D/g, "").slice(8, 14);
const botName = `Chief ${stamp}`;
const slug = `chief-${stamp}`;
const VIEWPORTS: ReadonlyArray<readonly [string, number, number]> = [
  ["desktop", 1440, 900],
  ["tablet", 820, 1180],
  ["phone", 390, 844],
];

/** Runs browser.mjs over `steps`; returns its report. */
function browse(steps: ReadonlyArray<Record<string, unknown>>) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-connectors-screens-"));
  const file = path.join(scratch, "steps.json");
  fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
  try {
    return JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", "30000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as {
      screenshots: Array<string>;
      pageErrors: Array<unknown>;
      evals: Array<unknown>;
    };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

const pairLink = () => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return link;
};
const until = (expression: string, ms = 25_000) => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } (v || Date.now() - t0 > ${ms}) ? resolve(String(v)) : setTimeout(tick, 200); }; tick(); })`,
});
/** A real pointer press on `target` (an element expression): base-ui's Select opens on pointerdown. */
const pointer = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
const shot = (screen: string, label: string, width: number, height: number, theme: string) => ({ screenshot: path.join(values.out!, `${screen}-${label}-${width}x${height}-${theme}.png`) });
/** Every viewport and theme: `body(label, width, height, theme)` returns the steps before one screenshot. */
const everywhere = (screen: string, body: (label: string) => ReadonlyArray<Record<string, unknown>>) =>
  [false, true].flatMap((dark) =>
    VIEWPORTS.flatMap(([label, width, height]) => [{ dark }, { viewport: [width, height] }, ...body(label), { sleep: 900 }, shot(screen, label, width, height, dark ? "dark" : "light")]),
  );

// The private stack: this checkout's launcher, control API, built web app and fake agent.
try {
  process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratchState})\n`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
  const manage = { url: t3Url, token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token };
  await withT3Script(manage, (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`bots provider: ${ensured.error}`);
} catch (error) {
  teardown();
  throw error;
}
// One fake-Executor run at a time on this state root (another agent's run would restore ours).
const releaseFakeExecutor = await holdFakeExecutor(layout);
const previous = fs.existsSync(path.join(paths.controlDir, "executor.json")) ? fs.readFileSync(path.join(paths.controlDir, "executor.json")) : null;
const fakeDirExisted = fs.existsSync(executorDirs(paths).fakeDir);
const archiveExisted = fs.existsSync(paths.connectorsArchiveDir);
const before = await control.botsProvider();
const previousOptIn = before.ok && before.value.options.unsandboxedConnectors;
const mock = await startMockApi();
let report = { screenshots: [] as Array<string>, pageErrors: [] as Array<unknown>, evals: [] as Array<unknown> };
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === undefined ? "" : `\n     ${JSON.stringify(detail).slice(0, 600)}`}\n`);
  if (!ok) failures += 1;
};
try {
  // 0. Before apps are set up, on a computer that can't run them: the grid still shows, one plain
  //    line says apps need another computer, and its dialog (user@host) answers coming soon.
  const remote = () => [
    { goto: `${web}/apps` },
    { waitFor: "[data-testid=use-another-computer]" },
    { click: "[data-testid=use-another-computer]" },
    { waitFor: "[data-testid=remote-host]" },
    { type: ["[data-testid=remote-host]", "me@desktop.local"] },
    { click: "[data-testid=remote-connect]" },
    until("document.querySelector('[data-testid=remote-result]')"),
  ];
  const zero = browse([
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 2500 },
    { goto: `${web}/apps` },
    { waitFor: "[data-testid=apps-elsewhere]" },
    {
      eval: `JSON.stringify({ line: document.querySelector('[data-testid=apps-elsewhere]')?.textContent, presets: [...document.querySelectorAll('[data-testid=app-card]')].map((el) => el.dataset.card).filter((key, i, all) => key.startsWith('preset:') && all.indexOf(key) === i).map((key) => key.slice(7)), text: document.querySelector('[data-testid=connect-apps-page]')?.innerText ?? '' })`,
    },
    ...everywhere("elsewhere", () => [{ goto: `${web}/apps` }, { waitFor: "[data-testid=apps-elsewhere]" }]),
    ...everywhere("remote-dialog", remote),
    { eval: "document.querySelector('[data-testid=remote-result]')?.textContent ?? ''" },
  ]);
  const seen = JSON.parse(String(zero.evals[0] ?? "{}")) as { line?: string; presets?: Array<string>; text?: string };
  check("elsewhere: the grid shows (Notion, Linear, Atlassian) with one plain line: apps need another computer", JSON.stringify(seen.presets) === '["notion","linear","atlassian"]' && /Apps need another computer/.test(seen.line ?? ""), seen);
  check("elsewhere: no command and no Executor or T3 in the page's words", !/openbots |executor setup|--external|Executor|\bT3\b/.test(seen.text ?? ""), seen.text);
  check("elsewhere: Use another computer's Connect answers coming soon", /coming soon/.test(String(zero.evals.at(-1) ?? "")), zero.evals.at(-1));
  report = { screenshots: [...zero.screenshots], pageErrors: [...zero.pageErrors], evals: [...zero.evals] };

  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8"));
  for (const app of fixture.apps) for (const tool of app.tools) if (tool.name === "users.messages.send") tool.forward = `${mock.origin}/messages/send`;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fixture-"));
  fs.writeFileSync(path.join(scratch, "fixture.json"), JSON.stringify(fixture), { mode: 0o600 });
  writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installFakeFixture(paths, path.join(scratch, "fixture.json")) }, { dev: true });
  fs.rmSync(scratch, { recursive: true, force: true });

  // 1. Create the Bot from the template (lands on the Connect apps step), photograph the step,
  //    then grant through the editor.
  const first = browse([
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 2500 },
    { goto: `${web}/bots/new/chief-of-staff` },
    { waitFor: "[data-testid=bot-name]" },
    { sleep: 1200 },
    { eval: "(() => { const f = document.querySelector('[data-testid=bot-name]'); f.select(); return 'ok'; })()" },
    { type: ["[data-testid=bot-name]", botName] },
    // The fake agent, checked: never Create on another instance (a real model). The provider folds
    // under More options (simplify-v04 change 8) and shows only when more than one is ready.
    { click: "[data-testid=more-options-toggle]" },
    { sleep: 500 },
    { eval: `(() => { const select = document.querySelector('[data-testid=bot-provider]'); if (select) ${pointer("select")}; return !!select; })()` },
    { sleep: 500 },
    { eval: `(() => { if (!document.querySelector('[data-testid=bot-provider]')) return 'one provider'; ${pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith('Fake agent'))`)}; return 'picked'; })()` },
    { sleep: 700 },
    { eval: "(() => { const t = document.querySelector('[data-testid=bot-model]')?.dataset.instance; if (t !== 'fake') throw new Error('refusing to create a Bot on ' + t); return t; })()" },
    { click: "[data-testid=create-bot]" },
    // Create opens the new Bot's chat (simplify-v04 §4: nothing navigates to its Apps page); go there.
    until(`location.pathname === '/bots/${slug}' || location.pathname.endsWith('/apps')`),
    { goto: `${web}/bots/${slug}/apps?setup=1` },
    until("document.querySelector('[data-testid=suggested-apps]')"),
    { sleep: 1500 },
    { eval: "location.pathname + location.search" },
    ...everywhere("setup", () => [{ goto: `${web}/bots/${slug}/apps?setup=1` }, { waitFor: "[data-testid=suggested-apps]" }]),
    { dark: false },
    { viewport: [1440, 900] },
    { goto: `${web}/bots/${slug}/apps` },
    { waitFor: "[data-testid=suggested-apps]" },
    { sleep: 800 },
    // Without the sandbox (this host) a send needs the opt-in: through the editor's own dialog.
    {
      eval: `(async () => {
        const wait = async (check) => { for (let i = 0; i < 100 && !check(); i += 1) await new Promise((r) => setTimeout(r, 150)); return check(); };
        const allow = document.querySelector('[data-testid=allow-unsandboxed]');
        if (!allow) return 'sandboxed';
        allow.click();
        await wait(() => document.querySelector('[data-testid=confirm-allow-unsandboxed]'));
        document.querySelector('[data-testid=confirm-allow-unsandboxed]').click();
        return (await wait(() => document.querySelector('[data-testid=sandbox-notice]')?.dataset.state === 'allowed')) ? 'opted in' : 'opt-in failed';
      })()`,
    },
    { click: "[data-testid=suggested-app][data-app=gmail] [data-testid=add-suggested]" },
    { click: "[data-testid=suggested-app][data-app=google-calendar] [data-testid=add-suggested]" },
    { sleep: 300 },
    // Gmail: the template asks for read + write (drafts); this QA grant is read + send instead.
    { click: "[data-testid=grant-card][data-app=gmail] [data-testid=grant-write]" },
    { click: "[data-testid=grant-card][data-app=gmail] [data-testid=grant-outbound]" },
    { sleep: 300 },
    { click: "[data-testid=save-grants]" },
    until("document.querySelector('[data-testid=grant-saved]')"),
    { eval: "document.querySelector('[data-testid=grant-saved]')?.textContent ?? 'not saved'" },
  ]);
  process.stdout.write(`create + grant: ${JSON.stringify(first.evals.slice(-2))}; ${first.screenshots.length} screenshots; page errors ${first.pageErrors.length}\n`);

  // 2. Audit lines: run the installed entry as Claude does (a read, an approved send, a refusal).
  const folder = path.join(paths.projectsDir, slug);
  const entry = JSON.parse(fs.readFileSync(path.join(folder, ".mcp.json"), "utf8")).mcpServers.connectors;
  // As Claude starts it: the Bot folder, the bots config dir (serve refuses any other).
  const child = spawn(entry.command, entry.args, { cwd: folder, stdio: ["pipe", "pipe", "inherit"], env: { PATH: process.env.PATH ?? "", CLAUDE_CONFIG_DIR: paths.claudeBotsDir, ...entry.env } });
  const lines = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", clientInfo: { name: "claude-code", version: "qa" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "gmail_users_messages_list", arguments: { q: "is:unread" } } },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "google_calendar_events_list", arguments: {} } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "gmail_users_messages_send", arguments: { to: "lilet@northwind.example", subject: "Re: Q4 renewal", body: "Thursday works." } } },
    { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "gmail_users_messages_trash", arguments: { id: "m1" } } },
  ];
  let received = 0;
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (received += chunk.split("\n").filter(Boolean).length));
  for (const line of lines) {
    child.stdin.write(`${JSON.stringify(line)}\n`);
    const target = line.id;
    const deadline = Date.now() + 15_000;
    while (received < target && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  child.stdin.end();
  await new Promise((resolve) => child.once("exit", resolve));

  // 3. The four screens everywhere. The desktop Bot panel is closed at rest (simplify-v04 change 1):
  //    a stored open opens it.
  const details = (label: string) =>
    label === "desktop"
      ? [{ eval: "localStorage.setItem('openbots:details-open', 'true'), 'noop'" }, { goto: `${web}/bots/${slug}` }, { waitFor: "[data-testid=apps-details]" }, { sleep: 600 }, { eval: "document.querySelector('[data-testid=apps-details]')?.closest('section')?.scrollIntoView({ block: 'start' }) ?? 'none'" }]
      : [
          { goto: `${web}/bots/${slug}` },
          // The chat's pill opens the Bot panel (calm-ui §1.3: no header bar).
          { waitFor: "[data-testid=bot-pill]" },
          { sleep: 800 },
          { click: "[data-testid=bot-pill]" },
          { waitFor: "[data-testid=apps-details]" },
          { sleep: 600 },
          { eval: "document.querySelector('[data-testid=apps-details]')?.closest('section')?.scrollIntoView({ block: 'start' }) ?? 'none'" },
        ];
  const second = browse([
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 2500 },
    ...everywhere("editor", () => [{ goto: `${web}/bots/${slug}/apps` }, { waitFor: "[data-testid=grant-card]" }]),
    ...everywhere("apps", () => [{ goto: `${web}/apps` }, { waitFor: "[data-testid=app-card]" }]),
    // Connect apps shows the grid, the search and one trust line, never diagnostics (they are Settings › Advanced › Apps runtime).
    { goto: `${web}/apps` },
    { waitFor: "[data-testid=app-card]" },
    { eval: `JSON.stringify({ calm: true, problems: !!document.querySelector('[data-testid=connect-apps-page] [data-testid=executor-problems]'), search: !!document.querySelector('[data-testid=apps-search]'), trust: document.querySelectorAll('[data-testid=apps-trust-line]').length })` },
    { goto: `${web}/settings#apps` },
    { waitFor: "[data-testid=settings-apps]" },
    { eval: `JSON.stringify({ advanced: true, line: document.querySelector('[data-testid=fold-apps-runtime]')?.textContent ?? null })` },
    ...everywhere("details", details),
    ...everywhere("audit", () => [{ goto: `${web}/bots/${slug}/apps/activity` }, { waitFor: "[data-testid=activity-row]" }]),
  ]);
  const parsed = second.evals.flatMap((value) => {
    try {
      return [JSON.parse(String(value)) as Record<string, unknown>];
    } catch {
      return [];
    }
  });
  const calm = parsed.find((value) => value.calm === true);
  check("apps: Connect apps has the search and one trust line, and no diagnostics", calm?.problems === false && calm.search === true && calm.trust === 1, calm);
  const advanced = parsed.find((value) => value.advanced === true);
  check("apps: Settings › Advanced › Apps runtime says where apps run", typeof advanced?.line === "string" && advanced.line.length > 0, advanced);
  report = { screenshots: [...report.screenshots, ...first.screenshots, ...second.screenshots], pageErrors: [...report.pageErrors, ...first.pageErrors, ...second.pageErrors], evals: [...report.evals, ...first.evals, ...second.evals] };
} finally {
  try {
    // Revoke, then the Bot (its project, folder and state), then the Executor config this run set.
    await control.removeConnectors(slug);
    const folder = path.join(paths.projectsDir, slug);
    const project = (await withT3Script(t3Options, (t3) => t3.listProjects)).find((candidate) => candidate.workspaceRoot === folder);
    if (project) {
      for (const task of (await withT3Script(t3Options, (t3) => t3.listScheduledTasks)).filter((candidate) => candidate.projectId === project.id)) {
        await withT3Script(t3Options, (t3) => t3.deleteScheduledTask(task.id));
      }
      await withT3Script(t3Options, (t3) => t3.deleteProject(project.id));
    }
    await control.removeBotFolder(slug);
    await control.removeBotState(slug);
    // The revoke archived the QA Bot's audit; the opt-in (if this run set it) goes too.
    fs.rmSync(path.join(paths.connectorsArchiveDir, slug), { recursive: true, force: true });
    forgetHeads(paths, slug);
    if (!archiveExisted) fs.rmSync(paths.connectorsArchiveDir, { recursive: true, force: true });
    if (!previousOptIn) await control.setBotsProviderOptions({ unsandboxedConnectors: false });
    if (previous === null) removeExecutorConfig(paths);
    else fs.writeFileSync(path.join(paths.controlDir, "executor.json"), previous, { mode: 0o600 });
    if (!fakeDirExisted) fs.rmSync(executorDirs(paths).fakeDir, { recursive: true, force: true });
    await mock.close();
    process.stdout.write(`cleaned up ${slug}: folder ${fs.existsSync(folder) ? "LEFT" : "gone"}, connectors ${fs.existsSync(path.join(paths.connectorsDir, slug)) ? "LEFT" : "gone"}\n`);
  } finally {
    releaseFakeExecutor();
    teardown();
  }
}
process.stdout.write(`${report.screenshots.length} screenshots in ${values.out}; page errors: ${report.pageErrors.length}${report.pageErrors.length ? ` ${JSON.stringify(report.pageErrors.slice(0, 3))}` : ""}\n`);
if (failures > 0) process.exit(1);
