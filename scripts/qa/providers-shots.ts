#!/usr/bin/env node
// Settings › Providers, the account menu and Connect apps (2026-10-20 tour), at 1440 and 390, dark
// and light, with checks: Providers between General and Notifications with Claude and Codex rows,
// the account menu without the plan card, Connect apps without diagnostics, and a Google tile whose
// sign-in failed its OAuth setup saying how to make the key (the fake Executor's `connectFailure`).
//
// On a PRIVATE throwaway stack: this checkout's launcher with a scratch state dir, the server on
// --t3-port, its launcher API on --control-port, this checkout's production build on --web-port,
// the fake agent and the fake Executor; never 3773/3774 or the shared 4773/4779/5174. No model call.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/providers-shots.ts --out DIR [--t3-port 4925 --control-port 4926 --web-port 5325] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS launcher modules
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
// @ts-ignore
import { installFakeFixture, writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
// @ts-ignore
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    "t3-port": { type: "string", default: "4925" },
    "control-port": { type: "string", default: "4926" },
    "web-port": { type: "string", default: "5325" },
    keep: { type: "boolean", default: false },
  },
});
if (!values.out) throw new Error("--out <dir> is required");
for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
fs.mkdirSync(values.out, { recursive: true });
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratchState = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-providers-shots-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratchState, OPEN_BOTS_T3_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const layout = resolveLayout({ dev: true, env });
const paths = controlPaths(layout, { env });
const openbotsBin = path.join(repo, "apps/openbots/bin/openbots.mjs");
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [openbotsBin, "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const teardown = () => {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) fs.rmSync(scratchState, { recursive: true, force: true });
};
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === undefined ? "" : `\n     ${JSON.stringify(detail).slice(0, 600)}`}\n`);
  if (!ok) failures += 1;
};

function browse(steps: ReadonlyArray<Record<string, unknown>>) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-providers-shots-"));
  const file = path.join(scratch, "steps.json");
  fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
  try {
    return JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", "30000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as {
      screenshots: Array<string>;
      pageErrors: Array<unknown>;
      evals: Array<unknown>;
      error?: string;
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
const until = (expression: string, ms = 20_000) => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } (v || Date.now() - t0 > ${ms}) ? resolve(String(v)) : setTimeout(tick, 200); }; tick(); })`,
});
const shot = (name: string, width: number, dark: boolean) => ({ screenshot: path.join(values.out!, `${name}-${width}-${dark ? "dark" : "light"}.png`) });
const VIEWPORTS: ReadonlyArray<readonly [number, number]> = [
  [1440, 900],
  [390, 844],
];
const everywhere = (name: string, body: (width: number) => ReadonlyArray<Record<string, unknown>>) =>
  [false, true].flatMap((dark) => VIEWPORTS.flatMap(([width, height]) => [{ dark }, { viewport: [width, height] }, ...body(width), { sleep: 900 }, shot(name, width, dark)]));

try {
  process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratchState})\n`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
  const manage = { url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token };
  await withT3Script(manage, (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`bots provider: ${ensured.error}`);
  // The fake Executor, Gmail not connected yet and its sign-in failing its OAuth setup (a missing Google key).
  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8"));
  const gmail = fixture.apps.find((app: { slug: string }) => app.slug === "gmail");
  delete gmail.accounts;
  gmail.failWith = "AccountRequired";
  gmail.connectFailure = "OAuthSetupFailed";
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fixture-"));
  fs.writeFileSync(path.join(scratch, "fixture.json"), JSON.stringify(fixture), { mode: 0o600 });
  writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installFakeFixture(paths, path.join(scratch, "fixture.json")) }, { dev: true });
  fs.rmSync(scratch, { recursive: true, force: true });

  const accountMenu = (width: number) =>
    width > 500
      ? [{ goto: `${web}/` }, { waitFor: "[data-testid=account-button]" }, { sleep: 1500 }, { click: "[data-testid=account-button]" }, { waitFor: "[data-testid=account-panel]" }]
      : [{ goto: `${web}/` }, { waitFor: "[data-testid=account-sheet-button]" }, { sleep: 1500 }, { click: "[data-testid=account-sheet-button]" }, { waitFor: "[data-testid=account-panel]" }];
  const connectApps = (width: number) =>
    width > 500
      ? [{ goto: `${web}/` }, { waitFor: "[data-testid=connect-apps]" }, { sleep: 1500 }, { click: "[data-testid=connect-apps]" }, { waitFor: "[data-testid=connect-apps-dialog] [data-testid=app-row]" }]
      : [{ goto: `${web}/apps` }, { waitFor: "[data-testid=app-row]" }];
  const report = browse([
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 2500 },
    { viewport: [1440, 900] },
    { goto: `${web}/settings#providers` },
    { waitFor: "[data-testid=provider-claude]" },
    { sleep: 1500 },
    {
      eval: `JSON.stringify({ providers: true, nav: [...document.querySelectorAll('[data-testid=sidebar] [data-testid=settings-nav-item]')].map((e) => e.dataset.section), rows: [...document.querySelectorAll('[data-testid^=provider-][data-status]')].map((e) => e.dataset.testid + ': ' + (e.querySelector('[data-slot=provider-headline]')?.textContent ?? '')), text: document.querySelector('[data-testid=settings]')?.innerText ?? '' })`,
    },
    { goto: `${web}/settings#diagnostics` },
    { waitFor: "[data-testid=readiness]" },
    { sleep: 1200 },
    { eval: `JSON.stringify({ diagnostics: true, ids: [...document.querySelectorAll('[data-testid=readiness] [data-testid^=check-][data-status]')].map((e) => e.dataset.testid.slice(6)) })` },
    ...accountMenu(1440),
    { sleep: 800 },
    { eval: `JSON.stringify({ menu: true, plan: !!document.querySelector('[data-testid=account-panel] [data-testid=plan-card]'), providers: document.querySelector('[data-testid=account-providers]')?.innerText ?? null, text: document.querySelector('[data-testid=account-panel]')?.innerText ?? '' })` },
    ...connectApps(1440),
    { sleep: 1200 },
    { eval: `JSON.stringify({ dialog: true, problems: !!document.querySelector('[data-testid=connect-apps-dialog] [data-testid=executor-problems]'), google: !!document.querySelector('[data-testid=google-key-line]'), trust: document.querySelectorAll('[data-testid=connect-apps-dialog] [data-testid=apps-trust-line]').length, text: document.querySelector('[data-testid=connect-apps-dialog]')?.innerText ?? '' })` },
    // Connect Gmail: its sign-in fails its OAuth setup, so the tile says how to make the key (and keeps it past Cancel).
    { eval: "(() => { const row = document.querySelector('[data-testid=connect-apps-dialog] [data-testid=app-row][data-app=gmail]'); row?.querySelector('[data-testid=connect-app]')?.click(); return !!row; })()" },
    until("document.querySelector('[data-testid=google-key-line]')"),
    { eval: "(() => { const row = document.querySelector('[data-testid=app-row][data-app=gmail]'); [...(row?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Cancel')?.click(); return 'cancelled'; })()" },
    { sleep: 800 },
    { eval: `JSON.stringify({ google: true, line: document.querySelector('[data-testid=app-row][data-app=gmail] [data-testid=google-key-line]')?.innerText ?? null, href: document.querySelector('[data-testid=google-key-line] a')?.getAttribute('href') ?? null, others: document.querySelectorAll('[data-testid=google-key-line]').length })` },
    { screenshot: path.join(values.out!, "connect-apps-google-key-1440-light.png") },
    ...everywhere("settings-providers", () => [{ goto: `${web}/settings#providers` }, { waitFor: "[data-testid=provider-claude]" }]),
    ...everywhere("settings-advanced", () => [{ goto: `${web}/settings#apps` }, { waitFor: "[data-testid=settings]" }]),
    ...everywhere("account-menu", accountMenu),
    ...everywhere("connect-apps", connectApps),
  ]);
  const parsed = report.evals.flatMap((value) => {
    try {
      return [JSON.parse(String(value)) as Record<string, unknown>];
    } catch {
      return [];
    }
  });
  const find = (key: string) => parsed.find((value) => value[key] === true) as Record<string, unknown> | undefined;
  const providers = find("providers");
  check("Providers sits between General and Notifications", JSON.stringify((providers?.nav as Array<string> | undefined)?.slice(0, 3)) === '["general","providers","notifications"]', providers?.nav);
  check("one row each for Claude and Codex", JSON.stringify((providers?.rows as Array<string> | undefined)?.map((row) => row.split(":")[0])) === '["provider-claude","provider-codex"]', providers?.rows);
  check("no T3, thread, seat or Executor in Providers' words", !/\bT3\b|\bthread|\bseat|Executor/.test(String(providers?.text ?? "")), providers?.text);
  const diagnostics = find("diagnostics");
  const ids = (diagnostics?.ids as Array<string> | undefined) ?? [];
  check("Diagnostics keeps the launcher, sandbox, MCP and apps, without the provider checks", ids.includes("sandbox") && ids.includes("mcp") && !ids.some((id) => /^(bots-instance|bots-login|codex-|provider)/.test(id)), ids);
  const menu = find("menu");
  check("the account menu has no plan card and one Providers line", menu?.plan === false && /^Providers/.test(String(menu?.providers ?? "")), menu);
  check("the account menu doesn't say Amazon Bedrock", !/Amazon Bedrock|plan windows/.test(String(menu?.text ?? "")), menu?.text);
  const dialog = find("dialog");
  check("Connect apps: no diagnostics, one trust line, no Google line before a failed sign-in", dialog?.problems === false && dialog.trust === 1 && dialog.google === false, dialog);
  check("Connect apps: no T3, thread, seat or Executor in its words", !/\bT3\b|\bthread|\bseat|Executor/.test(String(dialog?.text ?? "")), dialog?.text);
  const google = find("google");
  check("a failed Gmail sign-in: its tile says Google apps need a sign-in key, with How to the guide", /Google apps need a Google sign-in key you create once\. How/.test(String(google?.line ?? "")) && String(google?.href ?? "").endsWith("connectors.md#google") && google?.others === 1, google);
  check("no page errors", report.pageErrors.length === 0 && !report.error, report.error ?? report.pageErrors.slice(0, 3));
  process.stdout.write(`${report.screenshots.length} screenshots in ${values.out}\n`);
} finally {
  teardown();
}
if (failures > 0) process.exit(1);
