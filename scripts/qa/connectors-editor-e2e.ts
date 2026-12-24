#!/usr/bin/env node
// The grant editor in a real (headless) browser, end to end, with the fake Executor (F5 review
// round 1, item 15). A QA Bot on the fake provider; on its Apps page:
//   - Bash runs without the sandbox (this host, or forced with sandbox "optional" for the run):
//     the notice says apps are read-only, send switches are off limits, read is a plain check;
//   - add Gmail → Save (read) → `grant-saved`;
//   - "Allow anyway…" → its dialog (the warning) → allowed → toggle send → the row carries its
//     weight → Save → `grant-saved`;
//   - the opt-in goes away behind the page's back (another tab) with an unsaved change on: the page
//     says it is paused by itself, keeps the change, offers both ways out and can't save; an acting
//     grant that reaches the launcher all the same is refused (`sandbox_required`);
//   - reload: the Bot is paused (its saved grant acts), "Make it read-only" → Save → saved;
//   - add Calendar → Save → Remove it alone (one click) → only Gmail is left (checked through
//     the control API) → "Remove all apps" → `grant-revoked`.
// Everything is removed afterwards (Bot project, folder, state, connector state and archive),
// the sandbox option, the opt-in and the Executor config restored.
//
// On a PRIVATE throwaway stack: this checkout's launcher with a scratch state dir (the fake
// Executor and its config live there), the server on --t3-port, its launcher API on
// --control-port, this checkout's production build served on --web-port, and this checkout's
// fake agent; never 3773/3774 or the shared 4773/4779/5174. Stopped and removed at the end
// (--keep keeps the state dir).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/connectors-editor-e2e.ts [--t3-port 4943 --control-port 4944 --web-port 5343] [--shots DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { forgetHeads } from "../../apps/openbots/src/control/auditChain.mjs";
import { executorDirs, holdFakeExecutor, installFakeFixture, removeExecutorConfig, writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4943" },
    "control-port": { type: "string", default: "4944" },
    "web-port": { type: "string", default: "5343" },
    /** Also photograph the opt-in dialog and the paused state (1440×900 light and dark, 390×844). */
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const web = `http://127.0.0.1:${values["web-port"]}`;
// The private stack's state: everything the launcher, the control API and this run write goes here.
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-editor-e2e-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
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
  if (!values.keep) removeState(scratch);
};
const controlUrl = `http://127.0.0.1:${values["control-port"]}`;
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let control: ReturnType<typeof makeControlClient>;
// The launcher's cached script session (15 min), read again every 10.
let cached: { readonly token: string; readonly at: number } | null = null;
const t3 = {
  url: t3Url,
  get token() {
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return cached.token;
  },
};

type Check = { readonly check: string; readonly ok: boolean; readonly detail?: string };
const results: Check[] = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  const text = detail === undefined ? undefined : typeof detail === "string" ? detail : JSON.stringify(detail);
  results.push({ check: name, ok, ...(text === undefined ? {} : { detail: text }) });
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 220)})` : ""}\n`);
};

function browse(steps: ReadonlyArray<Record<string, unknown>>) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-editor-e2e-"));
  const file = path.join(scratch, "steps.json");
  fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
  try {
    return JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", "30000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as {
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
/** An eval that waits (up to `ms`) for `expression` to be truthy and returns it as a string. */
const until = (expression: string, ms = 20_000) => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } (v || Date.now() - t0 > ${ms}) ? resolve(String(v)) : setTimeout(tick, 150); }; tick(); })`,
});
const card = (app: string) => `[data-testid=grant-card][data-app=${app}]`;
if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
/** Screenshot steps (none without --shots): desktop light, desktop dark, then phone light, back to desktop light. */
const photo = (name: string, { phone = true } = {}): ReadonlyArray<Record<string, unknown>> =>
  values.shots === undefined
    ? []
    : [
        { sleep: 500 },
        { screenshot: path.join(values.shots, `${name}-desktop-1440x900-light.png`) },
        { dark: true },
        { sleep: 400 },
        { screenshot: path.join(values.shots, `${name}-desktop-1440x900-dark.png`) },
        { dark: false },
        ...(phone ? [{ viewport: [390, 844] }, { sleep: 600 }, { screenshot: path.join(values.shots, `${name}-phone-390x844-light.png`) }, { dark: true }, { sleep: 400 }, { screenshot: path.join(values.shots, `${name}-phone-390x844-dark.png`) }, { dark: false }, { viewport: [1440, 900] }, { sleep: 400 }] : []),
      ];
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
/** A Switch (base-ui) is off limits when disabled. */
const isDisabled = (selector: string) => `(() => { const el = ${q(selector)}; return el ? String(el.hasAttribute('data-disabled') || el.disabled === true || el.getAttribute('aria-disabled') === 'true') : 'missing'; })()`;
const isChecked = (selector: string) => `(() => { const el = ${q(selector)}; return el ? String(el.hasAttribute('data-checked') || el.getAttribute('aria-checked') === 'true') : 'missing'; })()`;
/** The page's own launcher pairing, used behind the editor's back (as another tab would). */
const inPageControl = (method: string, route: string, body?: unknown) =>
  `(async () => { const entries = JSON.parse(localStorage.getItem('openbots:launcher-control:v2') || '{}'); const c = Object.values(entries)[0]; const r = await fetch(c.url + ${JSON.stringify(route)}, { method: ${JSON.stringify(method)}, headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' }${body === undefined ? "" : `, body: ${JSON.stringify(JSON.stringify(body))}`} }); return r.status + ' ' + (await r.text()).slice(0, 400); })()`;

const slug = `qa-editor-${crypto.randomBytes(3).toString("hex")}`;
// The private stack: this checkout's launcher, control API, built web app and fake agent.
try {
  process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})\n`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  control = makeControlClient({ url: controlUrl, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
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
const previousExecutor = fs.existsSync(path.join(paths.controlDir, "executor.json")) ? fs.readFileSync(path.join(paths.controlDir, "executor.json")) : null;
const fakeDirExisted = fs.existsSync(executorDirs(paths).fakeDir);
const archiveExisted = fs.existsSync(paths.connectorsArchiveDir);
let previousOptions: { sandbox: "required" | "optional"; unsandboxedConnectors: boolean } | null = null;
let projectId: string | null = null;
let folder: string | null = null;
try {
  const provider = await control.botsProvider();
  if (!provider.ok) throw new Error(`control API at ${controlUrl}: ${provider.error}`);
  previousOptions = { sandbox: provider.value.options.sandbox, unsandboxedConnectors: provider.value.options.unsandboxedConnectors };
  // Start without the opt-in, and without a usable sandbox (forced on a host that has one).
  if (provider.value.connectors.sandboxed || provider.value.options.unsandboxedConnectors) {
    await control.setBotsProviderOptions({ ...(provider.value.connectors.sandboxed ? { sandbox: "optional" as const } : {}), unsandboxedConnectors: false });
  }

  // The fake Executor (Gmail, Calendar connected) for this run.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fixture-"));
  fs.copyFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), path.join(scratch, "fixture.json"));
  writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installFakeFixture(paths, path.join(scratch, "fixture.json")) }, { dev: true });
  removeState(scratch);

  // The QA Bot, the way the create flow makes one (folder, project, bot.json, home thread, state).
  const made = await control.createBotFolder(slug);
  if (!made.ok) throw new Error(`folder: ${made.error}`);
  folder = made.value.path;
  projectId = await withT3Script(t3, (client) => client.ensureProject({ workspaceRoot: folder!, title: "QA Editor" }));
  await withT3Script(t3, (client) =>
    client.writeFile(folder!, "bot.json", `${JSON.stringify({ specVersion: 1, id: slug, version: "1.0.0", name: "QA Editor", description: "QA", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } }, null, 2)}\n`),
  );
  const threadId = await withT3Script(t3, (client) => client.launchThread({ projectId: projectId!, title: "QA Editor", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
  await withT3Script(t3, (client) => client.pinThread(threadId));
  const environmentId = ((await (await fetch(`${t3.url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const now = new Date().toISOString();
  const stored = await control.putBotState(
    slug,
    {
      stateVersion: 1, slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, previousThreadIds: [],
      placement: { section: null, pinned: false, hidden: false }, primary: false, providerInstanceId: "fake", model: "default",
      install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: now, baseFiles: {} }, trust: { origin: "authored" },
      routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], createdAt: now, updatedAt: now,
    } as never,
    { create: true },
  );
  if (!stored.ok) throw new Error(`state: ${stored.error}`);

  const page = `${web}/bots/${slug}/apps`;
  const run = browse([
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 2500 },
    { goto: page },
    { waitFor: "[data-testid=grant-editor]" },
    until(`${q("[data-testid=sandbox-notice]")}?.dataset.state`), // 0
    { eval: `${q("[data-testid=sandbox-warning]")}?.textContent ?? 'none'` }, // 1
    { click: "[data-testid=add-app]" },
    { waitFor: "[data-testid=add-app-item][data-app=gmail]" },
    { click: "[data-testid=add-app-item][data-app=gmail]" },
    { waitFor: card("gmail") },
    { eval: `${q(`${card("gmail")} [data-testid=grant-read]`)}?.tagName.toLowerCase() ?? 'missing'` }, // 2
    { eval: isDisabled(`${card("gmail")} [data-testid=grant-outbound]`) }, // 3
    { eval: `${q(`${card("gmail")} [data-testid=grant-financial]`)} === null ? 'no switch' : 'switch'` }, // 4
    { eval: `${q("[data-testid=grant-dirty]")}?.textContent ?? 'none'` }, // 5
    { click: "[data-testid=save-grants]" },
    until(`${q("[data-testid=grant-saved]")}?.textContent`), // 6
    // The opt-in, through its own dialog.
    { click: "[data-testid=allow-unsandboxed]" },
    { waitFor: "[data-testid=allow-unsandboxed-dialog]" },
    ...photo("dialog"),
    { eval: `${q("[data-testid=allow-unsandboxed-dialog]")}?.textContent ?? 'none'` }, // 7
    { click: "[data-testid=confirm-allow-unsandboxed]" },
    until(`${q("[data-testid=sandbox-notice]")}?.dataset.state === 'allowed' && ${isDisabled(`${card("gmail")} [data-testid=grant-outbound]`)} === 'false'`), // 8
    { click: `${card("gmail")} [data-testid=grant-outbound]` },
    until(`${isChecked(`${card("gmail")} [data-testid=grant-outbound]`)} === 'true'`), // 9
    { eval: `(() => { const row = ${q(`${card("gmail")} [data-testid=grant-class][data-class=outbound]`)}; return String(row.className.includes('bg-warning-surface/40') && !!row.querySelector('[data-testid=class-chips] [data-class=outbound]')); })()` }, // 10
    { click: "[data-testid=save-grants]" },
    until(`${q("[data-testid=grant-saved]")}?.textContent`), // 11
    // Another tab stops allowing it while a change waits here to be saved: this page hears of it.
    { click: `${card("gmail")} [data-testid=grant-write]` },
    { waitFor: "[data-testid=grant-dirty]" },
    { eval: inPageControl("PUT", "/v1/bots-provider/options", { unsandboxedConnectors: false }) }, // 12
    until(`${q("[data-testid=sandbox-notice]")}?.textContent.includes('Apps are paused') && ${q("[data-testid=allow-unsandboxed]")} !== null && ${q("[data-testid=make-read-only]")} !== null && ${isChecked(`${card("gmail")} [data-testid=grant-write]`)} === 'true' && ${isDisabled("[data-testid=save-grants]")} === 'true'`), // 13
    ...photo("withdrawn"),
    // One that reaches the launcher all the same (a page that hasn't heard yet).
    { eval: inPageControl("PUT", `/v1/connectors/${slug}/grants`, { version: 1, apps: [{ slug: "gmail", classes: ["read", "write", "outbound"] }] }) }, // 14
    // Reloaded: paused (its saved grant can send), and the way out.
    { goto: page },
    { waitFor: "[data-testid=grant-editor]" },
    until(`${q("[data-testid=sandbox-notice]")}?.textContent.includes('paused') && ${q("[data-testid=needs-sandbox]")} !== null`), // 15
    { eval: `${q(`${card("gmail")} [data-testid=grant-class][data-class=read] [data-testid=class-consequence]`)}?.textContent ?? 'none'` }, // 16
    ...photo("paused"),
    // The Bot's apps summary is the Bot panel's Details › Apps (the old Bot settings › Apps link opens it; shell design §4).
    ...(values.shots === undefined ? [] : [{ goto: `${web}/bots/${slug}/edit?section=apps` }, { waitFor: "[data-testid=bot-panel-subpage][data-page=apps]" }, { waitFor: "[data-testid=apps-details-paused]" }, { eval: "document.querySelector('[data-testid=apps-details]')?.scrollIntoView({ block: 'start' }) ?? 'none'" }, ...photo("paused-details", { phone: false }), { goto: page }, { waitFor: "[data-testid=grant-editor]" }, { waitFor: "[data-testid=needs-sandbox]" }]),
    { click: "[data-testid=make-read-only]" },
    { sleep: 300 },
    { click: "[data-testid=save-grants]" },
    until(`${q("[data-testid=grant-saved]")}?.textContent`), // 17
    // Two apps, then one removed in one click.
    { click: "[data-testid=add-app]" },
    { waitFor: "[data-testid=add-app-item][data-app=google-calendar]" },
    { click: "[data-testid=add-app-item][data-app=google-calendar]" },
    { waitFor: card("google-calendar") },
    { click: "[data-testid=save-grants]" },
    until(`${q("[data-testid=grant-saved]")} && document.querySelectorAll('[data-testid=grant-card]').length === 2 && !${q("[data-testid=grant-dirty]")}`), // 18
    { click: `${card("google-calendar")} [data-testid=remove-app]` },
    until(`${q(card("google-calendar"))} === null && ${q("[data-testid=grant-saved]")}`), // 19
    { eval: inPageControl("GET", `/v1/connectors/${slug}/allowlist`) }, // 20
    { click: "[data-testid=revoke-all]" },
    // It asks first (C-006).
    { waitFor: "[data-testid=revoke-all-dialog]" },
    { click: "[data-testid=confirm-revoke-all]" },
    until(`${q("[data-testid=grant-revoked]")}?.textContent`), // 21
  ]);
  const raw = run.evals.map((value) => String(value));
  // With --shots one more eval (the details scroll) runs after #16: later ones move by one.
  const e = values.shots === undefined ? raw : [...raw.slice(0, 17), ...raw.slice(18)];
  check("the browser run finished", run.error === undefined, run.error);
  check("no page errors", run.pageErrors.length === 0, run.pageErrors);
  check("without the sandbox the notice says apps are read-only", e[0] === "read-only", e[0]);
  check("…with the warning, word for word", e[1] === "Without the sandbox, approving any shell command can give this Bot full access to every connected app.", e[1]);
  check("read is a plain check, not a disabled switch", e[2] === "svg", e[2]);
  check("send is off limits without the sandbox", e[3] === "true", e[3]);
  check("moving money has no switch (the lock only)", e[4] === "no switch", e[4]);
  check("unsaved: a running conversation loses its apps until restart", /one already running loses its apps until its session restarts/.test(e[5] ?? ""), e[5]);
  check("Save (read only) → saved", /^Saved: \d+ read tool/.test(e[6] ?? ""), e[6]);
  check("the opt-in dialog carries the warning", (e[7] ?? "").includes("Without the sandbox, approving any shell command can give this Bot full access to every connected app."), e[7]);
  check("allowed anyway: the notice says so and send can be turned on", e[8] === "true", e[8]);
  check("send toggled on", e[9] === "true", e[9]);
  check("an on send row carries its weight (tint and chip)", e[10] === "true", e[10]);
  check("Save (read + send) → saved", /^Saved: /.test(e[11] ?? ""), e[11]);
  check("the opt-in is withdrawn behind the page's back", (e[12] ?? "").startsWith("200"), e[12]?.slice(0, 40));
  check("…the page says it is paused by itself, keeps the unsaved change, offers both ways out, and can't save", e[13] === "true", e[13]);
  check("an acting save that reaches the launcher is refused (sandbox_required)", /^409 .*"code":"sandbox_required"/.test(e[14] ?? ""), e[14]);
  check("reloaded: paused, with 'Make it read-only'", e[15] === "true", e[15]);
  check("paused: the Read row says it waits with the rest (no apps run, reads included)", e[16] === "Paused with the rest of this grant.", e[16]);
  check("made read-only → saved", /^Saved: /.test(e[17] ?? ""), e[17]);
  check("two apps saved", e[18] !== "false" && e[18] !== "null", e[18]);
  check("Remove takes one app away at once", e[19] !== "false" && e[19] !== "null", e[19]);
  const allowlist = (() => {
    try {
      return JSON.parse((e[20] ?? "").replace(/^\d+ /, "")) as { apps: Array<{ slug: string; classes: string[] }> };
    } catch {
      return null;
    }
  })();
  check("…the launcher keeps only Gmail (read)", JSON.stringify(allowlist?.apps) === JSON.stringify([{ slug: "gmail", classes: ["read"] }]), e[20]);
  check("Remove all apps → revoked", (e[21] ?? "").startsWith("Revoked."), e[21]);
  // Once more on a network error: after the long browser run Node may reuse a socket the server closed.
  const after = await control.connectors(slug).then((first) => (first.ok || first.status !== 0 ? first : control.connectors(slug)));
  check("nothing installed afterwards", after.ok && after.value.allowlist === null && after.value.bundle.length === 0, after.ok ? after.value : after.status);

  // Connect apps (the production build; C-001 was first seen under a StrictMode dev build): Connect
  // on a not-connected app finishes (the fake Executor completes on the first poll) instead of
  // sticking at "Connecting…".
  const connect = browse([
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 2500 },
    { goto: `${web}/apps` },
    { waitFor: "[data-testid=app-card][data-card='app:app_fake_slack'] [data-testid=card-connect]" },
    { click: "[data-testid=app-card][data-card='app:app_fake_slack'] [data-testid=card-connect]" },
    until(`document.querySelector("[data-testid=app-card][data-card='app:app_fake_slack']")?.dataset.state === 'connected'`),
    // The card (re-sorted, remounted) still says who it is connected as (B3).
    until(`document.querySelector("[data-testid=app-card][data-card='app:app_fake_slack'] [data-testid=app-card-line]")?.textContent`),
  ]);
  check("Connect finishes: Slack is connected (C-001)", connect.evals[0] === "true", connect.error ?? connect.evals[0]);
  // Phone tap targets (C-002): every button and link on the F5 pages is at least 44 px.
  await control.applyGrants(slug, { version: 1, apps: [{ slug: "gmail", classes: ["read"] }] });
  const measure = (selectors: ReadonlyArray<string>) => ({
    eval: `JSON.stringify(Object.fromEntries(${JSON.stringify(selectors)}.map((s) => { const el = document.querySelector(s); if (!el) return [s, null]; const r = el.getBoundingClientRect(); return [s, [Math.round(r.width), Math.round(r.height)]]; })))`,
  });
  const phone = browse([
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 2500 },
    { viewport: [390, 844] },
    { goto: `${web}/apps` },
    { waitFor: "[data-testid=card-connect]" },
    { sleep: 600 },
    // The grid's own controls, then an app's detail (Bots with access, an account's "⋯", Remove).
    measure(["[data-testid=card-connect]", "[data-testid=apps-connected-summary]", "[data-testid=add-from-url]"]),
    { click: "[data-testid=app-card][data-card='app:app_fake_gmail'] button" },
    { waitFor: "[data-testid=app-detail] [data-testid=detail-bot]" },
    { sleep: 600 },
    measure(["[data-testid=detail-bot]", "[data-testid=detail-account-more]", "[data-testid=detail-add-account]", "[data-testid=detail-remove]"]),
    { goto: page },
    { waitFor: card("gmail") },
    { sleep: 600 },
    measure(["[data-testid=apps-back]", "[data-testid=save-grants]", "[data-testid=revoke-all]", "[data-testid=remove-app]", "[data-testid=add-app]", "[data-testid=grant-account]"]),
    { goto: `${page}/activity` },
    { waitFor: "[data-testid=activity-apps]" },
    { sleep: 600 },
    measure(["button[aria-label=Refresh]", "[data-testid=activity-apps]"]),
  ]);
  const sizes = phone.evals.flatMap((value) => Object.entries(JSON.parse(String(value)) as Record<string, [number, number] | null>));
  const small = sizes.filter(([, size]) => size !== null && (size[0] < 44 || size[1] < 44));
  check("phone: every F5 button and link is a 44 px target (C-002)", phone.error === undefined && sizes.length > 0 && small.length === 0, small.length > 0 ? small : (phone.error ?? `${sizes.length} measured`));
  await control.removeConnectors(slug);
  check("…and the moved card shows the account it is connected as (B3)", /Slack \(fake\)|fake/.test(String(connect.evals[1] ?? "")), connect.evals[1]);
} catch (error) {
  check("no unexpected error", false, error instanceof Error ? error.message : String(error));
} finally {
  try {
    await control.removeConnectors(slug).catch(() => undefined);
    if (projectId) await withT3Script(t3, (client) => client.deleteProject(projectId!)).catch(() => undefined);
    if (folder) await control.removeBotFolder(slug).catch(() => undefined);
    await control.removeBotState(slug).catch(() => undefined);
    fs.rmSync(path.join(paths.connectorsArchiveDir, slug), { recursive: true, force: true });
    forgetHeads(paths, slug);
    if (!archiveExisted) fs.rmSync(paths.connectorsArchiveDir, { recursive: true, force: true });
    if (previousOptions !== null) await control.setBotsProviderOptions({ sandbox: previousOptions.sandbox, unsandboxedConnectors: false }).catch(() => undefined);
    if (previousOptions?.unsandboxedConnectors) {
      const confirm = await control.botsProvider();
      if (confirm.ok) await control.setBotsProviderOptions({ unsandboxedConnectors: true, confirm: confirm.value.connectors.confirm });
    }
    if (previousExecutor === null) removeExecutorConfig(paths);
    else fs.writeFileSync(path.join(paths.controlDir, "executor.json"), previousExecutor, { mode: 0o600 });
    if (!fakeDirExisted) fs.rmSync(executorDirs(paths).fakeDir, { recursive: true, force: true });
    const restored = await control.botsProvider();
    const leftovers = [
      fs.existsSync(path.join(paths.connectorsDir, slug)),
      fs.existsSync(path.join(paths.connectorsArchiveDir, slug)),
      folder !== null && fs.existsSync(folder),
      fs.existsSync(path.join(paths.botsStateDir, slug)),
      previousOptions !== null && (!restored.ok || restored.value.options.sandbox !== previousOptions.sandbox || restored.value.options.unsandboxedConnectors !== previousOptions.unsandboxedConnectors),
    ];
    check("cleaned up (Bot, folder, state, connector state, archive, options, Executor config)", leftovers.every((left) => !left), leftovers);
  } catch (error) {
    check("cleaned up (Bot, folder, state, connector state, archive, options, Executor config)", false, error instanceof Error ? error.message : String(error));
  } finally {
    releaseFakeExecutor();
    teardown();
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`\n${results.length - failed.length}/${results.length} checks passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
