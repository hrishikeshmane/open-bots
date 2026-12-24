#!/usr/bin/env node
// Settings › Models and usage, the account menu and Connect apps (2026-10-20 tour), at 1440 and 390, dark
// and light, with checks: Providers between General and Notifications with Claude and Codex rows,
// the account menu without the plan card, Connect apps without diagnostics, and the Google sign-in
// key card (apps v2) saying how to make the key in the app itself, never through a link to a guide.
//
// On a PRIVATE throwaway stack: this checkout's launcher with a scratch state dir, the server on
// --t3-port, its launcher API on --control-port, this checkout's production build on --web-port,
// the fake agent and the fake Executor; never 3773/3774 or the shared 4773/4779/5174. No model call.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/providers-shots.ts --out DIR [--t3-port 4925 --control-port 4926 --web-port 5325] [--keep] [--providers]
//
// --providers: the stack starts with --with-claude --with-codex and Bots (Codex) is set up from its
// row (scratch homes; T3 probes the logins, no model turn), so Providers shows each signed-in
// provider's usage (review S1: a plan card only with a meter, else one muted line).
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { installFakeFixture, writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    "t3-port": { type: "string", default: "4925" },
    "control-port": { type: "string", default: "4926" },
    "web-port": { type: "string", default: "5325" },
    keep: { type: "boolean", default: false },
    providers: { type: "boolean", default: false },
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
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratchState, OPEN_BOTS_SERVER_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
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
  if (!values.keep) removeState(scratchState);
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
    removeState(scratch);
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
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, ...(values.providers ? ["--with-claude", "--with-codex"] : []));
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
  const manage = { url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token };
  await withT3Script(manage, (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`bots provider: ${ensured.error}`);
  // The fake Executor, Gmail not connected yet.
  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8"));
  const gmail = fixture.apps.find((app: { slug: string }) => app.slug === "gmail");
  delete gmail.accounts;
  gmail.failWith = "AccountRequired";
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fixture-"));
  fs.writeFileSync(path.join(scratch, "fixture.json"), JSON.stringify(fixture), { mode: 0o600 });
  writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installFakeFixture(paths, path.join(scratch, "fixture.json")) }, { dev: true });
  removeState(scratch);

  const accountMenu = (width: number) =>
    width > 500
      ? [{ goto: `${web}/` }, { waitFor: "[data-testid=account-button]" }, { sleep: 1500 }, { click: "[data-testid=account-button]" }, { waitFor: "[data-testid=account-popover]" }]
      : [{ goto: `${web}/` }, { waitFor: "[data-testid=account-sheet-button]" }, { sleep: 1500 }, { click: "[data-testid=account-sheet-button]" }, { waitFor: "[data-testid=account-sheet]" }];
  const connectApps = (width: number) =>
    width > 500
      ? [{ goto: `${web}/` }, { waitFor: "[data-testid=connect-apps]" }, { sleep: 1500 }, { click: "[data-testid=connect-apps]" }, { waitFor: "[data-testid=connect-apps-dialog] [data-testid=app-card]" }]
      : [{ goto: `${web}/apps` }, { waitFor: "[data-testid=app-card]" }];
  const report = browse([
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 2500 },
    { viewport: [1440, 900] },
    { goto: `${web}/settings#providers` },
    { waitFor: "[data-testid=provider-claude]" },
    { sleep: 1500 },
    {
      eval: `JSON.stringify({ providers: true, nav: [...document.querySelectorAll('[data-app-modal] [data-testid=settings-nav-item]')].map((e) => e.dataset.section), rows: [...document.querySelectorAll('[data-testid^=provider-][data-status]')].map((e) => e.dataset.testid + ': ' + (e.querySelector('[data-slot=provider-headline]')?.textContent ?? '')), text: document.querySelector('[data-testid=settings]')?.innerText ?? '' })`,
    },
    { goto: `${web}/settings#diagnostics` },
    { waitFor: "[data-testid=readiness]" },
    { sleep: 1200 },
    { eval: `JSON.stringify({ diagnostics: true, ids: [...document.querySelectorAll('[data-testid=readiness] [data-testid^=check-][data-status]')].map((e) => e.dataset.testid.slice(6)) })` },
    ...accountMenu(1440),
    { sleep: 800 },
    { eval: `JSON.stringify({ menu: true, plan: !!document.querySelector(':is([data-testid=account-popover], [data-testid=account-sheet]) [data-testid=plan-card]'), providers: document.querySelector('[data-testid=account-usage]')?.innerText ?? null, text: document.querySelector('[data-testid=account-popover], [data-testid=account-sheet]')?.innerText ?? '' })` },
    ...connectApps(1440),
    { sleep: 1200 },
    // The trust line sits behind the "?" beside the title (a popover, outside the dialog).
    { click: "[data-testid=apps-about]" },
    { waitFor: "[data-testid=apps-trust-line]" },
    { eval: `JSON.stringify({ dialog: true, problems: !!document.querySelector('[data-testid=connect-apps-dialog] [data-testid=executor-problems]'), google: !!document.querySelector('[data-testid=google-key-line]'), trust: document.querySelectorAll('[data-testid=apps-trust-line]').length, text: document.querySelector('[data-testid=connect-apps-dialog]')?.innerText ?? '' })` },
    // The Google sign-in key card (Settings › Advanced › Sign-in keys › Set up): Show me how opens its steps in place.
    { goto: `${web}/settings#sign-in-keys` },
    { waitFor: "[data-family=google] [data-testid=sign-in-key-replace]" },
    { click: "[data-family=google] [data-testid=sign-in-key-replace]" },
    { waitFor: "[data-testid=sign-in-key]" },
    { click: "[data-testid=sign-in-key-how]" },
    until("document.querySelector('[data-testid=sign-in-key] ol li')"),
    { eval: `JSON.stringify({ google: true, steps: document.querySelectorAll('[data-testid=sign-in-key] ol li').length, guide: [...document.querySelectorAll('[data-testid=sign-in-key] a')].filter((a) => /github\\.com|connectors\\.md/.test(a.getAttribute('href') ?? '')).length, lines: document.querySelectorAll('[data-testid=google-key-line]').length })` },
    { screenshot: path.join(values.out!, "connect-apps-google-key-1440-light.png") },
    // Close the key dialog: a hash change keeps it open over every shot after it (review S3).
    { press: "Escape" },
    until("!document.querySelector('[data-testid=sign-in-key]')"),
    ...(values.providers
      ? [
          { goto: `${web}/settings#providers` },
          { waitFor: "[data-testid=provider-codex]" },
          { sleep: 1500 },
          ...["claude", "codex"].flatMap((id) => [
            { eval: `(() => { const b = [...document.querySelectorAll('[data-testid=provider-${id}] button')].find((x) => x.innerText.trim() === 'Set up'); if (b) b.click(); return b ? 'clicked' : 'none'; })()` },
            { sleep: 6000 },
          ]),
          until("/Signed in/.test(document.querySelector('[data-testid=provider-codex]')?.innerText ?? '')", 45_000),
          { sleep: 4000 },
        ]
      : []),
    ...everywhere("settings-providers", () => [{ goto: `${web}/settings#providers` }, { waitFor: "[data-testid=provider-claude]" }, { sleep: values.providers ? 3000 : 0 }]),
    {
      eval: `JSON.stringify({ shots: true, dialog: !!document.querySelector('[role=dialog]:not([data-app-modal]), [role=alertdialog]'), cards: document.querySelectorAll('[data-testid=settings] [data-testid=plan-card]').length, lines: [...document.querySelectorAll('[data-testid^=provider-][data-testid$=-usage]')].map((e) => e.dataset.testid + ': ' + e.innerText), rows: [...document.querySelectorAll('[data-testid^=provider-][data-status]')].map((e) => e.dataset.testid + ': ' + (e.querySelector('[data-slot=provider-headline]')?.textContent ?? '')) })`,
    },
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
  // Words that were read and say none of these; nothing read is no answer.
  const never = (words: RegExp, text: unknown) => typeof text === "string" && text.trim() !== "" && !words.test(text);
  const find = (key: string) => parsed.find((value) => value[key] === true) as Record<string, unknown> | undefined;
  const providers = find("providers");
  check("Models and usage opens Your Bots, after General, Notifications and Voice", JSON.stringify((providers?.nav as Array<string> | undefined)?.slice(0, 4)) === '["general","notifications","voice","usage"]', providers?.nav);
  check("one row each for Claude and Codex", JSON.stringify((providers?.rows as Array<string> | undefined)?.map((row) => row.split(":")[0])) === '["provider-claude","provider-codex"]', providers?.rows);
  check("no T3, thread, seat or Executor in Providers' words", never(/\bT3\b|\bthread|\bseat|Executor/, providers?.text), providers?.text);
  const diagnostics = find("diagnostics");
  const ids = (diagnostics?.ids as Array<string> | undefined) ?? [];
  check("Diagnostics keeps the launcher, sandbox, MCP and apps, without the provider checks", ids.includes("sandbox") && ids.includes("mcp") && !ids.some((id) => /^(bots-instance|bots-login|codex-|provider)/.test(id)), ids);
  const menu = find("menu");
  // Since the account menu's redesign the plan is one Usage row (when a plan is known), never a card.
  check("the account menu opens with no plan card", menu?.menu === true && menu.plan === false, menu);
  check("the account menu doesn't say Amazon Bedrock", never(/Amazon Bedrock|plan windows/, menu?.text), menu?.text);
  const dialog = find("dialog");
  check("Connect apps: no diagnostics, one trust line, no Google \"How\" line", dialog?.problems === false && dialog.trust === 1 && dialog.google === false, dialog);
  check("Connect apps: no T3, thread, seat or Executor in its words", never(/\bT3\b|\bthread|\bseat|Executor/, dialog?.text), dialog?.text);
  const google = find("google");
  check("the Google sign-in key card shows how in place (no link to a guide)", Number(google?.steps ?? 0) > 0 && google?.guide === 0 && google?.lines === 0, google);
  const shots = find("shots");
  check("no dialog over the Providers shots (Settings itself is the modal)", shots?.dialog === false, shots);
  if (values.providers) {
    const lines = (shots?.lines as Array<string> | undefined) ?? [];
    const rows = (shots?.rows as Array<string> | undefined) ?? [];
    check("Codex is signed in after its Set up", rows.some((row) => /^provider-codex: Signed in/.test(row)), rows);
    check("each signed-in provider without a meter has one muted usage line, no card", Number(shots?.cards ?? -1) === 0 && lines.some((line) => line.startsWith("provider-codex-usage: ")) && !lines.some((line) => /launcher token/.test(line)), shots);
    check("an unsigned provider shows no usage", rows.filter((row) => !/: Signed in/.test(row)).every((row) => !lines.some((line) => line.startsWith(`${row.split(":")[0]}-usage`))), shots);
  }
  check("no page errors", report.pageErrors.length === 0 && !report.error, report.error ?? report.pageErrors.slice(0, 3));
  process.stdout.write(`${report.screenshots.length} screenshots in ${values.out}\n`);
} finally {
  teardown();
}
if (failures > 0) process.exit(1);
