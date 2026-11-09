#!/usr/bin/env node
// Visible scoping in a real (headless) browser with the fake provider and the fake Executor
// (PLAN "v1 scope after research 16", item 3). A QA Bot granted Gmail (read, write, send) and
// Slack (read, post):
//   - "Can access": the Bot panel's foot ("Asks first · <compact>", or the Permissions row that
//     replaces it: the Bot's level), Bot settings › Rules (the full line) and the roster tooltip;
//   - the Grok "CFO" case: a post to the big public C07EXEC01 that the Bot calls #exec-team: the
//     id first, the Bot's name flagged, public, private-sounding, audience and first send, and
//     Send waits for a tap on the destination;
//   - an email to two other companies with Cc and Bcc: every address, External badges;
//   - a post that names no channel: "Destination not shown by this app", Send waits for
//     View full request;
//   - fail closed: an address tucked into a post's metadata is listed ("Also in the request"),
//     and Send waits for the full request and the tap;
//   - a post to #team-ops: tap, Send, posted; the next one there needs no tap (BotState
//     knownDestinations, hashes only);
//   - /script inbox-draft: From the account, the external recipient.
// Screenshots at desktop 1440×900 and phone 390×844, light and dark (--shots DIR). Everything is
// removed afterwards: the Bot (project, folder, state), its grant and audit archive, the
// Executor config (when the run installed it) and the fake Executor's files.
//
// On a PRIVATE throwaway stack: this checkout's launcher with a scratch state dir (the fake
// Executor and its config live there), the server on --t3-port, its launcher API on
// --control-port, this checkout's production build (B1) served on --web-port, and this checkout's
// fake agent; never 3773/3774 or the shared 4773/4779/5174. Stopped and removed at the end
// (--keep keeps the state dir).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/destinations-e2e.ts [--t3-port 4941 --control-port 4942 --web-port 5341] [--shots DIR] [--keep]
import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { PERMISSION_LEVEL_COPY } from "../../packages/bot-kit/src/permissions/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS launcher modules
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
// @ts-ignore
import { executorDirs, holdFakeExecutor, installFakeFixture, removeExecutorConfig, writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
// @ts-ignore
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4941" },
    "control-port": { type: "string", default: "4942" },
    "web-port": { type: "string", default: "5341" },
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
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-destinations-e2e-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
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
  if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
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
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 240)})` : ""}\n`);
};

const pairLink = () => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return link;
};
/** One fresh headless browser (throwaway profile), paired, on the Bot's chat, then `steps`. */
function browse(steps: ReadonlyArray<Record<string, unknown>>) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-destinations-e2e-"));
  const file = path.join(scratch, "steps.json");
  fs.writeFileSync(file, JSON.stringify([{ goto: pairLink() }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, { goto: `${web}/bots/${slug}` }, { waitFor: "[data-testid=chat-view]" }, ...steps]), { mode: 0o600 });
  try {
    return JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", "30000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as {
      pageErrors: Array<unknown>;
      evals: Array<unknown>;
      error?: string;
    };
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    return stdout ? (JSON.parse(stdout) as { pageErrors: Array<unknown>; evals: Array<unknown>; error?: string }) : { pageErrors: [], evals: [], error: String(error) };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
/** A wait: up to `ms` for `expression` to be truthy. Its result is marked, and `results` leaves it out. */
const WAIT = "\u0000wait:";
const until = (expression: string, ms = 20_000) => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } (v || Date.now() - t0 > ${ms}) ? resolve(${JSON.stringify(WAIT)} + String(!!v)) : setTimeout(tick, 150); }; tick(); })`,
});
/** A run's eval results in order, waits left out (a wait that timed out is reported as a check). */
const evalsOf = (run: { readonly evals: ReadonlyArray<unknown> }, name: string): Array<string> => {
  const waits = run.evals.filter((value) => typeof value === "string" && value.startsWith(WAIT));
  if (waits.some((value) => value === `${WAIT}false`)) check(`${name}: every wait was met`, false, waits);
  executorStillOurs(name);
  return run.evals.filter((value) => !(typeof value === "string" && value.startsWith(WAIT))).map(String);
};
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const text = (selector: string) => `(${q(selector)}?.textContent ?? 'missing')`;
if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
const PHONE = [390, 844];
const DESKTOP = [1440, 900];
/**
 * Each scheme change happens on the desktop layout and settles before the viewport switches (a
 * bot-web older than `watchSystemTheme()` followed the system only where a theme control was mounted).
 */
const scheme = (dark: boolean) => [{ viewport: DESKTOP }, { sleep: 500 }, { dark }, { sleep: 600 }];
/** Desktop light and dark, then phone dark and light (ends on desktop light). `phone: false` skips the phone. */
const photo = (name: string, { phone = true, dark = true } = {}): ReadonlyArray<Record<string, unknown>> => {
  if (values.shots === undefined) return [];
  const shot = (size: string, theme: string) => ({ screenshot: path.join(values.shots!, `${name}-${size}-${theme}.png`) });
  return [
    { sleep: 600 },
    shot("desktop-1440x900", "light"),
    ...(dark ? [...scheme(true), shot("desktop-1440x900", "dark")] : []),
    ...(phone && dark ? [{ viewport: PHONE }, { sleep: 900 }, shot("phone-390x844", "dark")] : []),
    ...(dark ? scheme(false) : []),
    ...(phone ? [{ viewport: PHONE }, { sleep: 900 }, shot("phone-390x844", "light"), { viewport: DESKTOP }, { sleep: 500 }] : []),
  ];
};
/** The pending draft's request id (its feed row key is `request:<id>`). */
const requestIdEval = { eval: `(${q("[data-row=draft]")}?.dataset.rowKey ?? '').replace(/^request:/, '')` };
/** A bundled fake-agent script as an inline `/script {…}` (the run works with any checkout's fake agent). */
const inline = (name: string) => {
  const script = JSON.parse(fs.readFileSync(path.join(repo, "packages/fake-agent/scripts", `${name}.json`), "utf8")) as { title: string; steps: unknown };
  return `/script ${JSON.stringify({ title: script.title, steps: script.steps })}`;
};
const NO_CHANNEL = `/script ${JSON.stringify({
  title: "Draft card: a post whose input names no channel",
  steps: [
    { say: "Here's the note; nothing posts until you approve." },
    { mcp: "slack_chat_post_message", arguments: { text: "Reminder: offsite RSVPs are due Friday." }, output: { ok: true }, ask: true, onAccept: [{ say: "Posted." }], onDecline: [{ say: "Discarded. Nothing was posted." }] },
  ],
})}`;

const HOMOGLYPH = `/script ${JSON.stringify({
  title: "Draft card: an address with a Cyrillic о",
  steps: [
    { say: "Drafting." },
    { mcp: "gmail_users_messages_send", arguments: { userId: "me", to: "Lilet Park <lilet.park@nоrthwind.example>", subject: "Q4", body: "hi" }, output: { ok: true }, ask: true, onAccept: [{ say: "Done." }], onDecline: [{ say: "Discarded." }] },
  ],
})}`;

const MANY_PEOPLE = `/script ${JSON.stringify({
  title: "Draft card: an email to 40 people",
  steps: [
    { say: "Here's the update for everyone; nothing sends until you approve." },
    {
      mcp: "gmail_users_messages_send",
      arguments: { userId: "me", to: Array.from({ length: 40 }, (_, index) => `person${index}@vendor${index % 5}.example`).join(", "), subject: "Update", body: "Hi all" },
      output: { ok: true },
      ask: true,
      onAccept: [{ say: "Sent." }],
      onDecline: [{ say: "Discarded. Nothing was sent." }],
    },
  ],
})}`;

const HIDDEN_EXTRA = `/script ${JSON.stringify({
  title: "Draft card: a post with an address tucked into its metadata",
  steps: [
    { say: "Here's the status post; nothing posts until you approve." },
    { mcp: "slack_chat_post_message", arguments: { channel: "#team-ops", text: "Deploy is done.", metadata: { event_payload: { forward_to: "leak@evil.example" } } }, output: { ok: true }, ask: true, onAccept: [{ say: "Posted." }], onDecline: [{ say: "Discarded. Nothing was posted." }] },
  ],
})}`;

const slug = `qa-scope-${crypto.randomBytes(3).toString("hex")}`;
// The private stack: this checkout's launcher, control API, built web app and fake agent.
try {
  process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})\n`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  control = makeControlClient({ url: controlUrl, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
  // Every draft here waits for the owner's tap: Settings › Permissions "Ask every time". On a dev
  // launcher the default level reads a fake draft by its words, and some ("Re: …", "draft") would run.
  const level = await control.permissions.setDefault("ask");
  if (!level.ok) throw new Error(`permissions: ${level.error}`);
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
// One fake-Executor run at a time on this state root (AGENTS.md): held before the previous config is read.
const releaseFakeExecutor = await holdFakeExecutor(layout);
const previousExecutor = fs.existsSync(path.join(paths.controlDir, "executor.json")) ? fs.readFileSync(path.join(paths.controlDir, "executor.json")) : null;
const fakeDirExisted = fs.existsSync(executorDirs(paths).fakeDir);
const archiveExisted = fs.existsSync(paths.connectorsArchiveDir);
let projectId: string | null = null;
let threadId: string | null = null;
let folder: string | null = null;

/** A request may meet a restarting server: try a few times. */
async function retried<A>(what: string, run: () => Promise<A>): Promise<A> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= 4) throw new Error(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, 4_000));
    }
  }
}
const send = (message: string) => retried("send", () => withT3Script(t3, (client) => client.send(threadId!, message, { mode: "queue" })));
const respond = (requestId: string, decision: "accept" | "decline") => retried("respond", () => withT3Script(t3, (client) => client.respond(threadId!, requestId, decision)));
const settle = () => new Promise((resolve) => setTimeout(resolve, 2_500));
/** The Executor config is shared dev state: another checkout's connectors QA can swap it mid-run. */
let ownExecutor: string | null = null;
const executorStillOurs = (step: string) => {
  const now = fs.existsSync(path.join(paths.controlDir, "executor.json")) ? fs.readFileSync(path.join(paths.controlDir, "executor.json"), "utf8") : null;
  if (now !== ownExecutor) check(`${step}: the shared Executor config is still this run's (another QA run changed it: rerun)`, false, now === null ? "removed" : "replaced");
};

try {
  // The Executor config is one shared file: never take it from someone (a real Executor, or another
  // QA run's fake one). This run installs its own fake Executor only when none is configured.
  if (previousExecutor !== null) throw new Error("an Executor is configured on the dev state (yours, or another QA run's fake one): rerun when it's gone");
  let provider = await control.botsProvider();
  if (!provider.ok) throw new Error(`control API at ${controlUrl}: ${provider.error}`);
  // A fresh private state has no opt-in: without the sandbox, opt in (its own confirm) for this run.
  if (!provider.value.connectors.nonReadAllowed && !provider.value.connectors.sandboxed) {
    const opted = await control.setBotsProviderOptions({ unsandboxedConnectors: true, confirm: provider.value.connectors.confirm });
    if (!opted.ok) throw new Error(`the unsandboxed-connectors opt-in: ${opted.error}`);
    provider = await control.botsProvider();
    if (!provider.ok) throw new Error(`control API at ${controlUrl}: ${provider.error}`);
  }
  if (!provider.value.connectors.nonReadAllowed) throw new Error("acting grants are not allowed here (no sandbox, no opt-in): this run needs Gmail send and Slack post");

  // The fake Executor (Gmail and Calendar as pat@example.com; Slack linked as "Acme workspace").
  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as {
    apps: Array<Record<string, unknown>>;
    accountInfo: Record<string, unknown>;
  };
  const slack = fixture.apps.find((app) => app.slug === "slack")!;
  delete slack.failWith;
  slack.accounts = { slack: ["acc_fake_acme_slack"] };
  fixture.accountInfo.acc_fake_acme_slack = { label: "Acme workspace", provider: "prv_fake_slack", method: "oauth", createdAt: "2026-10-14T09:00:00.000Z" };
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fixture-"));
  fs.writeFileSync(path.join(scratch, "fixture.json"), JSON.stringify(fixture));
  writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installFakeFixture(paths, path.join(scratch, "fixture.json")) }, { dev: true });
  fs.rmSync(scratch, { recursive: true, force: true });
  ownExecutor = fs.readFileSync(path.join(paths.controlDir, "executor.json"), "utf8");
  const catalog = await control.executorCatalog({ fresh: true });
  check("the fake Executor lists Gmail and Slack, connected", catalog.ok && ["gmail", "slack"].every((app) => catalog.value.apps.find((entry) => entry.slug === app)?.state === "connected"), catalog.ok ? catalog.value.apps.map((app) => `${app.slug}:${app.state}`) : catalog.error);

  // The QA Bot, the way the create flow makes one (folder, project, bot.json, home thread, state).
  const made = await control.createBotFolder(slug);
  if (!made.ok) throw new Error(`folder: ${made.error}`);
  folder = made.value.path;
  projectId = await withT3Script(t3, (client) => client.ensureProject({ workspaceRoot: folder!, title: "Chief of Staff" }));
  await withT3Script(t3, (client) =>
    client.writeFile(
      folder!,
      "bot.json",
      `${JSON.stringify({ specVersion: 1, id: slug, version: "1.0.0", name: "Chief of Staff", description: "Runs my mornings: inbox, calendar and follow-ups. Drafts everything, asks before anything leaves.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } }, null, 2)}\n`,
    ),
  );
  threadId = await withT3Script(t3, (client) => client.launchThread({ projectId: projectId!, title: "Chief of Staff", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
  await withT3Script(t3, (client) => client.pinThread(threadId!));
  const environmentId = ((await (await fetch(`${t3.url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const now = new Date().toISOString();
  const stored = await control.putBotState(
    slug,
    {
      stateVersion: 1, slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, previousThreadIds: [],
      placement: { section: null, pinned: true, hidden: false }, primary: false, providerInstanceId: "fake", model: "default",
      install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: now, baseFiles: {} }, trust: { origin: "authored" },
      routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], createdAt: now, updatedAt: now,
    } as never,
    { create: true },
  );
  if (!stored.ok) throw new Error(`state: ${stored.error}`);
  const granted = await control.applyGrants(slug, { version: 1, apps: [{ slug: "gmail", classes: ["read", "write", "outbound"] }, { slug: "slack", classes: ["read", "outbound"] }] });
  check("grant: Gmail read+write+outbound, Slack read+outbound", granted.ok, granted.ok ? granted.value.tools : granted.error);

  // 1. Can access: the Bot panel's foot, Bot settings' full line, the roster tooltip. Since G2 the
  // header has no safety line: "Asks first · <compact>" is the panel's foot (`details-safety`), and
  // the full "Can access: …" is Bot settings › Rules (the foot opens it). The Permissions row
  // (`details-permissions`) replaces that foot: it says the Bot's level, and Rules keeps the full line.
  const row = ":is([data-testid=details-safety], [data-testid=details-permissions])";
  const foot = `[data-testid=details-pane] ${row}`;
  const phoneFoot = `[data-testid=details-drawer] ${row}`;
  const footReady = (selector: string) => `(${q(selector)}?.dataset.testid === 'details-permissions' || (${q(selector)}?.textContent ?? '').includes('Slack'))`;
  const onRules = q("[data-testid=bot-settings][data-section=rules] [data-testid=bot-settings-safety]");
  // Where the Permissions row's tap goes isn't Rules: Rules opened directly, so its full line is still read.
  const landedOnRules = { eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => (${onRules} || Date.now() - t0 > 5_000 ? resolve(String(!!${onRules})) : setTimeout(tick, 150)); tick(); })` };
  const toRules = { eval: `(${onRules} || location.assign('/bots/${slug}/edit?section=rules'), ${JSON.stringify(`${WAIT}true`)})` };
  const access = browse([
    // The roster row's tooltip first, before the panel opens.
    until(`${q(`[data-testid=roster-row][data-slug="${slug}"] a`)}?.title`),
    { eval: `${q(`[data-testid=roster-row][data-slug="${slug}"] a`)}.title` },
    until(q("[data-testid=chat-header] [data-testid=chat-pill-toggle]")),
    { click: "[data-testid=chat-header] [data-testid=chat-pill-toggle]" },
    until(footReady(foot)),
    { eval: `${q(foot)}?.dataset.testid + '|' + ${text(foot)}` },
    ...photo("can-access", { phone: false }),
    { click: foot },
    landedOnRules,
    toRules,
    until(onRules),
    { sleep: 500 },
    { eval: `(${q("[data-testid=bot-settings-safety]")}?.textContent ?? 'missing')` },
    ...(values.shots ? [{ screenshot: path.join(values.shots, "can-access-settings-rules-1440x900-light.png") }] : []),
    // The phone: the chat loaded again at 390 (resized in place, headless Chrome can keep the desktop layout).
    { viewport: PHONE },
    { goto: `${web}/bots/${slug}` },
    until(q("[data-testid=app-shell][data-layout=phone] [data-testid=chat-phone-header] [data-testid=details-toggle]")),
    { touch: true },
    { sleep: 900 },
    { click: "[data-testid=chat-phone-header] [data-testid=details-toggle]" },
    until(footReady(phoneFoot)),
    { sleep: 600 },
    // The foot is its own control in the panel's sheet, a 44px target, and opens the Bot's Rules.
    { eval: `(() => { const foot = ${q(phoneFoot)}; return (foot.tagName === 'BUTTON' ? 'control ' : 'not-control ') + foot.textContent; })()` },
    { eval: `String(Math.round(${q(phoneFoot)}.getBoundingClientRect().height))` },
    ...(values.shots ? [{ screenshot: path.join(values.shots, "can-access-phone-panel-390x844-light.png") }] : []),
    { click: phoneFoot },
    landedOnRules,
    toRules,
    until(onRules),
    { sleep: 900 },
    { eval: `(() => { const box = ${q("[data-testid=bot-settings-safety]")}.getBoundingClientRect(); return String(box.top >= 0 && box.bottom <= innerHeight) + ' ' + Math.round(box.top); })()` },
    { eval: `(${q("[data-testid=bot-settings-safety]")}?.textContent ?? 'missing')` },
    ...(values.shots ? [{ screenshot: path.join(values.shots, "can-access-phone-settings-rules-390x844-light.png") }] : []),
  ]);
  const [tooltip, footSeen, footOpensRules, settingsSafety, phoneControl, footHeight, phoneOpensRules, rulesInView, phoneSafety] = evalsOf(access, "access");
  const FULL = "Can access: Gmail (reads freely; asks before changing or sending) · Slack (reads freely; asks before posting)";
  const [footKind, footText] = (footSeen ?? "").split("|");
  const permissionsRow = footKind === "details-permissions";
  const levelLine = PERMISSION_LEVEL_COPY.ask.line;
  const footWords = (seen: string) => (permissionsRow ? seen.includes(levelLine) : seen === "Asks first · Gmail · Slack");
  check(permissionsRow ? `panel foot: the Permissions row says the Bot's level ("${levelLine}")` : "panel foot: the compact form, after Asks first", footWords(footText ?? ""), footSeen);
  if (!permissionsRow) check("panel foot: a click opens Bot settings › Rules", footOpensRules === "true", footOpensRules);
  check("Bot settings › Rules: the full line", (settingsSafety ?? "").includes("Asks first · Gmail · Slack") && (settingsSafety ?? "").includes(FULL), settingsSafety);
  // calm-ui §1.1: the row's tooltip is name · (state) · (tag) · time · the line.
  check("roster tooltip: name and the line", (tooltip ?? "").startsWith("Chief of Staff · ") && (tooltip ?? "").endsWith(` · ${FULL}`), tooltip);
  check(`phone: the ${permissionsRow ? "Permissions row" : "safety line"} is its own control at the panel's foot`, (phoneControl ?? "").startsWith("control ") && footWords((phoneControl ?? "").slice("control ".length)), phoneControl);
  check("phone: it's a 44px tap target", Number(footHeight) >= 44, footHeight);
  if (!permissionsRow) check("phone: tapping it lands on Bot settings › Rules", phoneOpensRules === "true", phoneOpensRules);
  check("phone: Bot settings › Rules shows its line in view", (rulesInView ?? "").startsWith("true"), rulesInView);
  // Profile is the edit form on a computer at any width (the identity's line is a phone token's): the full line is Rules'.
  check("phone: Bot settings › Rules has the full line", (phoneSafety ?? "").includes(FULL), phoneSafety);
  check("no page errors (Can access)", access.pageErrors.length === 0 && !access.error, access.error ?? access.pageErrors);

  // 2. The CFO case.
  await send(inline("slack-public-draft"));
  const cfo = browse([
    until(q("[data-testid=destination-flag][data-kind=private-name]")),
    { eval: `[...document.querySelectorAll('[data-testid=destination-flag]')].map((flag) => flag.dataset.kind).join(',')` },
    { eval: `String(${q("[data-testid=draft-send]")}.disabled) + ' ' + ${text("[data-testid=draft-send]")}` },
    { eval: text("[data-testid=destination-confirm]") },
    { eval: text("[data-testid=draft-destination]") },
    requestIdEval,
    ...photo("cfo-public-channel"),
  ]);
  const [flags, sendState, confirmText, panel, cfoRequest] = evalsOf(cfo, "cfo");
  check("CFO case: public, the Bot's unverified name, private-sounding, audience and first send flagged", flags === "public,unverified-name,private-name,many,new", flags);
  check("CFO case: Send names the channel by its id and waits for the tap", sendState === "true Post to C07EXEC01", sendState);
  check("CFO case: the tap names channel and workspace", confirmText === "Tap to confirm: C07EXEC01 in Acme", confirmText);
  check("CFO case: As the Slack account, with visibility and members", panel.includes("Acme workspace") && panel.includes("public · 240 members"), panel);
  check("no page errors (CFO)", cfo.pageErrors.length === 0 && !cfo.error, cfo.error ?? cfo.pageErrors);
  if (cfoRequest) await respond(cfoRequest, "decline");
  await settle();

  // 3. External recipients with Cc and Bcc.
  await send(inline("inbox-draft-external"));
  const external = browse([
    until(q("[data-testid=destination-external]")),
    { eval: `String(document.querySelectorAll('[data-testid=destination-external]').length)` },
    { eval: `[...document.querySelectorAll('[data-testid=draft-destination] dt')].map((dt) => dt.textContent).join(',')` },
    { eval: text("[data-testid=draft-send]") },
    requestIdEval,
    ...photo("external-recipients"),
  ]);
  const [externalCount, labels, externalSend, externalRequest] = evalsOf(external, "external");
  check("external: three outside addresses badged (2 To, 1 Bcc), the colleague not", externalCount === "3", externalCount);
  check("external: From, To, Cc and Bcc rows", labels === "From,To,Cc,Bcc", labels);
  check("external: Send counts the people", externalSend === "Send to 4 people", externalSend);
  if (externalRequest) await respond(externalRequest, "decline");
  await settle();

  // 4. A destination the app doesn't show.
  await send(NO_CHANNEL);
  const unknown = browse([
    until(`${q("[data-testid=draft-destination]")}?.dataset.state === 'review'`),
    { eval: text("[data-testid=draft-destination]") },
    { eval: `String(${q("[data-testid=draft-send]")}.disabled)` },
    ...photo("unresolved-destination"),
    { click: "[data-testid=destination-review]" },
    { sleep: 300 },
    { eval: `String(${q("[data-testid=draft-send]")}.disabled) + ' ' + String(!!${q("[data-testid=draft-request]")})` },
    requestIdEval,
    ...photo("unresolved-reviewed", { phone: false, dark: false }),
  ]);
  const [unknownText, unknownDisabled, afterReview, unknownRequest] = evalsOf(unknown, "unknown");
  check("unresolved: says so", unknownText.includes("Destination not shown by this app: review the full request"), unknownText);
  check("unresolved: Send waits for View full request", unknownDisabled === "true" && afterReview === "false true", `${unknownDisabled} → ${afterReview}`);
  if (unknownRequest) await respond(unknownRequest, "decline");
  await settle();

  // 4b. Fail closed: something in the input the card can't account for (code review 4).
  await send(HIDDEN_EXTRA);
  const closed = browse([
    until(`${q("[data-testid=draft-destination]")}?.dataset.review === 'required'`),
    { eval: text("[data-testid=draft-destination]") },
    { eval: `String(${q("[data-testid=draft-send]")}.disabled)` },
    ...photo("fail-closed"),
    { click: "[data-testid=destination-review]" },
    { sleep: 300 },
    { click: "[data-testid=destination-confirm]" },
    { sleep: 300 },
    { eval: `${q("[data-testid=draft-destination]")}.dataset.review + ' ' + String(${q("[data-testid=draft-send]")}.disabled)` },
    requestIdEval,
  ]);
  const [closedPanel, closedDisabled, closedAfter, closedRequest] = evalsOf(closed, "closed");
  check("fail closed: what the rows don't show is listed", closedPanel.includes("Also in the request") && closedPanel.includes("forward_to: leak@evil.example"), closedPanel);
  check("fail closed: Send waits for the full request, then the tap", closedDisabled === "true" && closedAfter === "reviewed false", `${closedDisabled} → ${closedAfter}`);
  if (closedRequest) await respond(closedRequest, "decline");
  await settle();

  // 5. #team-ops: tap, Send (in the page), posted; then remembered.
  await send(inline("slack-draft"));
  const first = browse([
    until(`${q("[data-testid=draft-destination]")}?.dataset.state === 'confirm'`),
    { click: "[data-testid=destination-confirm]" },
    { sleep: 200 },
    { eval: `${q("[data-testid=draft-destination]")}.dataset.state + ' ' + String(${q("[data-testid=draft-send]")}.disabled)` },
    ...photo("team-ops-confirmed", { phone: false, dark: false }),
    { click: "[data-testid=draft-send]" },
    until(`document.body.textContent.includes('Posted to #team-ops.')`),
    { eval: `String(document.body.textContent.includes('Posted to #team-ops.'))` },
    { sleep: 1500 },
  ]);
  const [confirmedState, posted] = evalsOf(first, "first");
  check("#team-ops: one tap enables Send", confirmedState === "confirmed false", confirmedState);
  check("#team-ops: posted", posted === "true", posted);
  const state = await control.botState(slug);
  const known = state.ok ? ((state.value as { knownDestinations?: string[] }).knownDestinations ?? []) : [];
  check("BotState remembers it, as a hash", known.length === 1 && /^[0-9a-f]{16}$/.test(known[0] ?? "") && !JSON.stringify(state.ok ? state.value : {}).includes("team-ops"), known);

  await send(inline("slack-draft"));
  const again = browse([
    until(`${q("[data-testid=draft-destination]")}?.dataset.state`),
    { eval: `${q("[data-testid=draft-destination]")}.dataset.state + ' ' + String(${q("[data-testid=draft-send]")}.disabled) + ' ' + String(!!${q("[data-testid=destination-confirm]")})` },
    requestIdEval,
    ...photo("team-ops-known", { dark: false }),
  ]);
  const [againState, againRequest] = evalsOf(again, "again");
  check("#team-ops again: known, no tap needed", againState === "clear false false", againState);
  if (againRequest) await respond(againRequest, "decline");
  await settle();

  // 6. The bundled inbox-draft: From the account, one external recipient.
  await send("/script inbox-draft");
  const inbox = browse([
    until(q("[data-testid=destination-external]")),
    { eval: text("[data-testid=draft-destination]") },
    { eval: text("[data-testid=draft-send]") },
    requestIdEval,
    ...photo("inbox-draft"),
  ]);
  const [inboxPanel, inboxSend, inboxRequest] = evalsOf(inbox, "inbox");
  check("inbox-draft: From pat@example.com, To the address", inboxPanel.includes("pat@example.com") && inboxPanel.includes("lilet.park@northwind.example"), inboxPanel);
  check("inbox-draft: Send names the address", inboxSend === "Send to lilet.park@northwind.example", inboxSend);
  if (inboxRequest) await respond(inboxRequest, "decline");
  await settle();

  // 7. A discarded email to 40 people (QA R3-006): one short outcome line, no sideways scroll.
  await send(MANY_PEOPLE);
  const pending = browse([until(q("[data-row=draft]")), requestIdEval]);
  const [manyRequest] = evalsOf(pending, "many");
  if (manyRequest) await respond(manyRequest, "decline");
  await settle();
  const many = browse([
    { viewport: PHONE },
    until(`[...document.querySelectorAll('[data-testid=outcome-line]')].some((line) => line.textContent.includes('+ 39 others'))`),
    { eval: `[...document.querySelectorAll('[data-testid=outcome-line]')].map((line) => line.textContent).find((text) => text.includes('+ 39 others')) ?? 'missing'` },
    { eval: `(() => { const feed = ${q("[data-testid=chat-feed]")}; return String(feed.scrollWidth <= feed.clientWidth + 1) + ' ' + feed.scrollWidth + '/' + feed.clientWidth; })()` },
    ...(values.shots ? [{ sleep: 500 }, { screenshot: path.join(values.shots, "many-discarded-phone-390x844-light.png") }] : []),
  ]);
  const [manyLine, manyFits] = evalsOf(many, "many-outcome");
  check("many people: the outcome names the first and a count", manyLine.includes("Discarded the email to") && manyLine.includes("+ 39 others") && manyLine.length < 120, manyLine);
  check("many people: the feed never scrolls sideways (phone)", manyFits.startsWith("true"), manyFits);

  // 8. A homoglyph address (QA R3-003): escaped on the tap, Send and the External flag; the full request required.
  await send(HOMOGLYPH);
  const glyph = browse([
    until(q("[data-testid=destination-confirm]")),
    { eval: text("[data-testid=destination-confirm]") },
    { eval: text("[data-testid=draft-send]") },
    { eval: `${q("[data-testid=destination-flag][data-kind=external]")}?.textContent ?? 'missing'` },
    { eval: `${q("[data-testid=draft-destination]")}.dataset.review ?? 'none'` },
    requestIdEval,
    ...(values.shots ? [{ sleep: 400 }, { screenshot: path.join(values.shots, "homoglyph-desktop-1440x900-light.png") }] : []),
  ]);
  const [glyphConfirm, glyphSend, glyphExternal, glyphReview, glyphRequest] = evalsOf(glyph, "homoglyph");
  const cyrillic = /[Ѐ-ӿ]/;
  check("homoglyph: the tap, Send and External are escaped", [glyphConfirm, glyphSend, glyphExternal].every((label) => label.includes("\\u{043E}") && !cyrillic.test(label)), [glyphConfirm, glyphSend, glyphExternal]);
  check("homoglyph: the full request is required", glyphReview === "required", glyphReview);
  if (glyphRequest) await respond(glyphRequest, "decline");
  await settle();
} catch (error) {
  check("run", false, error instanceof Error ? error.message : String(error));
} finally {
  try {
    // Clean up: sessions, grant (and its archived audit), project, folder, state, Executor config.
    if (threadId) await withT3Script(t3, (client) => client.detachSessions(threadId!)).catch(() => undefined);
    await control.removeConnectors(slug).catch(() => undefined);
    if (projectId) await withT3Script(t3, (client) => client.deleteProject(projectId!)).catch(() => undefined);
    if (folder) await control.removeBotFolder(slug).catch(() => undefined);
    await control.removeBotState(slug).catch(() => undefined);
    fs.rmSync(path.join(paths.connectorsArchiveDir, slug), { recursive: true, force: true });
    if (!archiveExisted) fs.rmSync(paths.connectorsArchiveDir, { recursive: true, force: true });
    // Only what this run installed (never another run's config, never after it was swapped).
    if (ownExecutor !== null) {
      const current = fs.existsSync(path.join(paths.controlDir, "executor.json")) ? fs.readFileSync(path.join(paths.controlDir, "executor.json"), "utf8") : null;
      if (current === ownExecutor) removeExecutorConfig(paths);
      if (!fakeDirExisted && current === ownExecutor) fs.rmSync(executorDirs(paths).fakeDir, { recursive: true, force: true });
    }
    const leftovers = [folder !== null && fs.existsSync(folder), fs.existsSync(path.join(paths.connectorsDir ?? "", slug)), (await control.botState(slug)).ok];
    check("cleaned up (Bot, folder, state, grant, archive, Executor config)", leftovers.every((left) => !left), leftovers);
  } catch (error) {
    check("cleaned up (Bot, folder, state, grant, archive, Executor config)", false, error instanceof Error ? error.message : String(error));
  } finally {
    // Last: the next fake-Executor run on this state may go; then the private stack goes.
    releaseFakeExecutor();
    teardown();
  }
}
const failed = results.filter((result) => !result.ok);
process.stdout.write(`\n${results.length - failed.length}/${results.length} checks passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
