#!/usr/bin/env node
// Codex parity on REAL Codex (qa-codex-parity, 2026-10-22): the steps of the Claude-round sweep that need a
// real model on a Codex Bot, through the built web app. At most 8 real Codex turns (5 when everything
// goes as planned), on `openai.gpt-5.6-luna` (else the lightest Codex tier listed), on a PRIVATE throwaway
// stack: this checkout's launcher with --with-claude --with-codex serving a copy of apps/bot-web/dist, a
// scratch state under ~/opne-bots-dev/scratch (Codex refuses its helper aliases in a CODEX_HOME under /tmp),
// the dev root's host.env (read only), the sandbox tools copied in, and the offline suite's Codex stamp
// when it names this host's Codex (scripts/lib/privateStack.mjs). Never 3773/3774, the shared 4773/4779/5174
// or the test installs.
//   setup (free): both Bots instances Set up in Settings › Usage & providers; "Codex approvals" must not warn when
//      the stamp was copied; a Codex Bot made in the New Bot form (Skip intro) and a sender Bot on the fake
//      agent (no model).
//   1. USER.md: the owner's answers, the file-change card answered Allow once in bot-web, USER.md written.
//   2. Memory next turn: Start fresh, then "what's my name?": the new session reads USER.md, the reply names it.
//   3. The budget line: "How much have you used today?" from the composer: the model gets `<openbots-budget …>`,
//      the bubble doesn't show it, the reply doesn't repeat it.
//   4. Run now, quiet: a routine that has nothing to say runs once; the chat shows the quiet chip, no marker.
//   5. A handoff in: the fake sender's handoff card, Send once in bot-web; the Codex Bot works in a side chat
//      of its own and its answer waits for the owner; Send answer back (the fake replies, no model).
//   6. A provider move (no turn): the Codex Bot moved to Claude in its Edit form, then back; each time the
//      form picks the model the product's rule names (bot-kit prefs `movedBotModel` where present, else
//      `lightestModel`), and BotState stores it.
// Every card outside bot-web goes through the adapter's own gate (checkCodexApproval with the launcher's
// approval check): accepted only when it allows. Tokens: summed from the sessions' rollouts.
// --dry-run sets everything up and stops before the first model call. Exit: 0 pass, 1 fail, 2 not ready (or --dry-run).
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   node scripts/qa/codex-parity-real.ts [--t3-port 4641 --control-port 4642 --web-port 5641] [--turns 8] [--shots DIR] [--dry-run] [--keep]
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import type { HandoffRecord } from "../../packages/bot-kit/src/handoffs/record.ts";
import * as prefs from "../../packages/bot-kit/src/prefs/index.ts";
import { lightestModel } from "../../packages/bot-kit/src/prefs/index.ts";
import { quietReply } from "../../packages/bot-kit/src/routines/outcome.ts";
import { BOTS_PROVIDER_INSTANCE_ID } from "../../packages/t3-adapter/src/botsInstance.ts";
import { CODEX_BOTS_INSTANCE_ID, type CodexApprovalCheck } from "../../packages/t3-adapter/src/codexBots.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { checkCodexApproval } from "../../packages/t3-adapter/src/thread.ts";
import type { ChatItem, ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
// @ts-ignore: plain JS helper
import { reapProcessesUnder } from "../lib/codexOffline.mjs";
// @ts-ignore: plain JS helper
import { devRootHostEnv, seedScratchCodexStamp } from "../lib/privateStack.mjs";
// @ts-ignore: plain JS helper
import { turnBudget, turnCap } from "../lib/turnBudget.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4641" },
    "control-port": { type: "string", default: "4642" },
    "web-port": { type: "string", default: "5641" },
    turns: { type: "string", default: "8" },
    shots: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"];
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) if (RESERVED.includes(port)) throw new Error(`port ${port} is not this run's`);
const MAX_TURNS = 8;
// Held in code (scripts/lib/turnBudget.mjs): `--turns abc` is refused, never an uncapped run.
const budget = turnBudget(turnCap(values.turns, MAX_TURNS)) as { take: () => boolean; readonly used: number; readonly cap: number };
const dryRun = values["dry-run"] === true;
const dist = path.join(repo, "apps/bot-web/dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const web = `http://127.0.0.1:${ports.web}`;
const t3Url = `http://127.0.0.1:${ports.t3}`;
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
let passes = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) passes += 1;
  else failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail));
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 700)})` : ""}`);
  return ok;
};
const info = (name: string, detail: unknown) => say(`INFO  ${name}  (${(typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail))).slice(0, 1200)})`);

// ---- the private stack ---------------------------------------------------------------------------
const scratchRoot = path.join(os.homedir(), "opne-bots-dev", "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "codex-parity-")));
fs.chmodSync(scratch, 0o700);
const devTools = path.join(os.homedir(), "opne-bots-dev", "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const webRoot = path.join(scratch, "web");
fs.cpSync(dist, webRoot, { recursive: true });
const host = devRootHostEnv() as Record<string, string>;
const env: Record<string, string | undefined> = { ...process.env, ...host, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_SERVER_PORT", "OPEN_BOTS_HOME", "CODEX_HOME", "OPEN_BOTS_DEV_FAKE_COMPACT"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync("nice", ["-n", "10", process.execPath, path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const SCOPES = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
let cachedToken: { token: string; at: number } | null = null;
const t3 = () => {
  if (cachedToken === null || Date.now() - cachedToken.at > 10 * 60_000) cachedToken = { token: (JSON.parse(openbots("token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
  return { url: t3Url, token: cachedToken.token };
};

// ---- browser runs (scripts/qa/browser.mjs, a fresh profile each time) -----------------------------
type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 200); }; tick(); })`,
});
const pointer = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const shot = (name: string): ReadonlyArray<Step> =>
  values.shots ? [{ sleep: 500 }, { screenshot: path.join(values.shots, `${name}-1440.png`) }, { viewport: [390, 844] }, { sleep: 900 }, { screenshot: path.join(values.shots, `${name}-390.png`) }, { viewport: [1440, 900] }, { sleep: 500 }] : [];
/** Opens a readiness row (if closed) and clicks its action button. */
const rowAction = (row: string, button: string) =>
  `(async () => { const r = document.querySelector('[data-testid=check-${row}]'); if (!r) return 'no row'; let b = r.querySelector('[data-testid=${button}]'); if (!b) { r.querySelector('[data-check-toggle]')?.click(); await new Promise((s) => setTimeout(s, 400)); b = r.querySelector('[data-testid=${button}]'); } if (!b) return 'no button (' + r.dataset.status + ')'; b.click(); return 'clicked'; })()`;
const rowStatus = (row: string) => `document.querySelector('[data-testid=check-${row}]')?.dataset.status`;
const cardOf = (requestId: string) => `document.querySelector('[data-testid=approval-card][data-request-id=${JSON.stringify(requestId)}]')`;
const cardState = (requestId: string) =>
  `(() => { const c = ${cardOf(requestId)}; if (!c) return null; return { actions: [...c.querySelectorAll('[data-decision]')].map((b) => b.dataset.decision), note: c.querySelector('[data-testid=approval-note]')?.textContent ?? null, text: c.textContent.slice(0, 400) }; })()`;
const feedText = `document.querySelector('[data-testid=main-pane]')?.innerText ?? ''`;

function browse(label: string, steps: ReadonlyArray<Step>, timeoutMs = 60_000): Map<string, unknown> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-parity-steps-"));
  try {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!link) throw new Error("no pairing link");
    const file = path.join(dir, "steps.json");
    fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, { viewport: [1440, 900] }, ...steps]), { mode: 0o600 });
    type Report = { readonly evals: ReadonlyArray<unknown>; readonly pageErrors: ReadonlyArray<unknown>; readonly error?: string };
    let report: Report;
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", String(timeoutMs), "--fine-pointer"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout;
      report = stdout ? (JSON.parse(stdout) as Report) : { evals: [], pageErrors: [], error: String(error) };
    }
    const seen = new Map<string, unknown>();
    for (const value of report.evals) {
      if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
      const parsed = JSON.parse(value) as { name: string; value: unknown };
      seen.set(parsed.name, parsed.value);
    }
    check(`${label}: the browser run finished, no page errors`, report.error === undefined && report.pageErrors.length === 0, { error: report.error, pageErrors: report.pageErrors });
    return seen;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
/** Picks a provider (and, when given, a model) in BotForm's selects by the option's leading text; the provider sits under More options. */
const pickProvider = (label: string, model: string | null): ReadonlyArray<Step> => [
  { eval: `(async () => { if (!document.querySelector("[data-testid=bot-provider]")) { document.querySelector("[data-testid=more-options-toggle]")?.click(); await new Promise((r) => setTimeout(r, 800)); } if (!document.querySelector("[data-testid=bot-provider]")) throw new Error("no provider select under More options"); return true; })()` },
  { eval: pointer(q("[data-testid=bot-provider]")) },
  { sleep: 500 },
  { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith(${JSON.stringify(label)}))`) },
  { sleep: 900 },
  { eval: `(() => { const t = ${q("[data-testid=bot-provider]")}.textContent; if (!t.startsWith(${JSON.stringify(label)})) throw new Error('provider is ' + t); return t; })()` },
  probe(`picked:${label}`, `${q("[data-testid=bot-model]")}?.textContent ?? null`),
  ...(model === null
    ? []
    : [
        { eval: pointer(q("[data-testid=bot-model]")) },
        { sleep: 500 },
        { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith(${JSON.stringify(model)}))`) },
        { sleep: 500 },
        // Never run on a model this run did not pick (the default may be a big one).
        { eval: `(() => { const t = ${q("[data-testid=bot-model]")}.textContent; if (!t.startsWith(${JSON.stringify(model)})) throw new Error('model is ' + t); return t; })()` },
      ]),
];
/** The owner's message from the chat's composer (bot-web adds the budget line there), sent once it shows. */
const composerSend = (label: string, slug: string, text: string) =>
  browse(label, [
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=composer-input]" },
    { sleep: 1500 },
    { type: ["[data-testid=composer-input]", text] },
    { sleep: 300 },
    { click: "[data-testid=composer-send]" },
    until("sent", `document.body.innerText.includes(${JSON.stringify(text.slice(0, 40))})`, 15_000),
  ]).get("sent") === true;

// ---- rollouts: tokens and what the model was sent --------------------------------------------------
const codexHome = path.join(scratch, "codex-bots");
function rolloutFiles(): Array<string> {
  const out: Array<string> = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/^rollout-.*\.jsonl$/.test(entry.name)) out.push(full);
    }
  };
  if (fs.existsSync(path.join(codexHome, "sessions"))) walk(path.join(codexHome, "sessions"));
  return out.sort();
}
function tokens(): { sessions: number; input: number; cached: number; output: number; total: number } {
  const sum = { sessions: 0, input: 0, cached: 0, output: 0, total: 0 };
  for (const file of rolloutFiles()) {
    let last: Record<string, number> | null = null;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.includes('"token_count"')) continue;
      try {
        const usage = (JSON.parse(line) as { payload?: { info?: { total_token_usage?: Record<string, number> } } }).payload?.info?.total_token_usage;
        if (usage) last = usage;
      } catch {
        // a partial line
      }
    }
    if (last === null) continue;
    sum.sessions += 1;
    sum.input += last.input_tokens ?? 0;
    sum.cached += last.cached_input_tokens ?? 0;
    sum.output += last.output_tokens ?? 0;
    sum.total += last.total_tokens ?? 0;
  }
  return sum;
}

let exit = 1;
let notReady = false;
try {
  if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
  const seeded = seedScratchCodexStamp(scratch, env) as { seeded: boolean; reason: string | null; binary: string | null };
  say(`private stack: server :${ports.t3}, launcher API :${ports.control}, web :${ports.web} (state ${scratch}); host settings: ${Object.keys(host).join(", ") || "none"}`);
  info("setup: the offline suite's Codex stamp, from the dev root", seeded.seeded ? `copied (${seeded.binary})` : `not copied: ${seeded.reason}`);
  openbots("start", "--with-claude", "--with-codex", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, "--web-root", webRoot);
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const gateCheck: CodexApprovalCheck = async (input) => {
    const result = await control.codexApprovalCheck(input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  // ---- setup: both Bots instances in Settings › Usage & providers (no model) --------------------------------
  const setup = browse(
    "setup",
    [
      { goto: `${web}/settings#codex` },
      { waitFor: "[data-testid=provider-codex-checks]" },
      { sleep: 2000 },
      probe("s.botsSetup", rowAction("bots-instance", "readiness-setup-bots")),
      until("s.botsInstance", `${rowStatus("bots-instance")} === 'ok'`, 30_000),
      probe("s.codexSetup", rowAction("codex-bots-instance", "readiness-setup-codex-bots")),
      until("s.codexInstance", `${rowStatus("codex-bots-instance")} === 'ok'`, 45_000),
      until("s.codexLogin", `${rowStatus("codex-bots-login")} === 'ok'`, 90_000),
      { sleep: 2000 },
      probe("s.approvals", `(() => { const r = document.querySelector('[data-testid=check-codex-approvals]'); return r ? r.dataset.status + ': ' + r.textContent.slice(0, 160) : null; })()`),
      ...shot("00-providers"),
    ],
    150_000,
  );
  check("setup: claude-bots and codex-bots set up in Settings › Usage & providers, codex-bots logged in", setup.get("s.botsInstance") === true && setup.get("s.codexInstance") === true && setup.get("s.codexLogin") === true, { claude: setup.get("s.botsSetup"), codex: setup.get("s.codexSetup") });
  const codexInfo = await control.codexBots();
  if (!codexInfo.ok) throw new Error(`codex-bots: ${codexInfo.error}`);
  info("setup: Codex approvals", { row: setup.get("s.approvals"), verified: codexInfo.value.verified });
  if (seeded.seeded) {
    check("setup: with the dev root's stamp the private stack reads the Codex as verified", codexInfo.value.verified.state === "verified", codexInfo.value.verified);
    check("setup: …and Settings shows no \"Allow once only\" warning", !/^warning/.test(String(setup.get("s.approvals") ?? "")) && !/Allow once only/i.test(String(setup.get("s.approvals") ?? "")), setup.get("s.approvals"));
  }
  const providers = await withT3Script(t3(), (client) => client.providers);
  const codexProvider = providers.find((provider) => provider.instanceId === CODEX_BOTS_INSTANCE_ID);
  const claudeProvider = providers.find((provider) => provider.instanceId === BOTS_PROVIDER_INSTANCE_ID);
  info("setup: codex-bots models", codexProvider?.models.map((model) => `${model.slug}${model.isDefault ? " (default)" : ""}`));
  // codex-bots-real's model (docs/hld/codex-bots.md §9.2), else the lightest tier listed.
  const lightCodex = codexProvider ? lightestModel(codexProvider.models) : null;
  const model = codexProvider?.models.find((candidate) => candidate.slug === "openai.gpt-5.6-luna") ?? codexProvider?.models.find((candidate) => candidate.slug === lightCodex) ?? null;
  if (model === null || setup.get("s.codexLogin") !== true) {
    notReady = true;
    throw new Error(`not ready: codex-bots model ${model?.slug ?? "none"}, login ${String(setup.get("s.codexLogin"))}. No model call made.`);
  }
  info("setup: Codex Bots run on", `${model.slug} (${model.name})`);

  // ---- the Codex Bot (New Bot form, Skip intro: no turn) and a sender on the fake agent ---------------
  const made = browse("create the Codex Bot", [
    { goto: `${web}/bots/new/blank` },
    { waitFor: "[data-testid=bot-name]" },
    { sleep: 900 },
    { type: ["[data-testid=bot-name]", "Parity"] },
    { type: ["[data-testid=bot-description]", "A short-spoken helper that keeps notes for its owner."] },
    ...pickProvider("Bots (Codex)", model.name),
    { eval: pointer(q("[data-testid=skip-intro]")) },
    { sleep: 300 },
    probe("skip", `${q("[data-testid=skip-intro-note]")}?.textContent ?? null`),
    { click: "[data-testid=create-bot]" },
    until("chat", `/^\\/bots\\/[a-z0-9-]+$/.test(location.pathname)`),
    probe("slug", `location.pathname.split('/')[2]`),
  ]);
  const slug = String(made.get("slug") ?? "");
  info("create: the form's model on Bots (Codex), before this run picked one", made.get("picked:Bots (Codex)"));
  check("create: a Codex Bot from the New Bot form, Skip intro", made.get("chat") === true && /opens empty/i.test(String(made.get("skip") ?? "")), { slug, skip: made.get("skip") });
  type Stored = { homeThreadId: string; projectId: string; workspaceRoot: string; providerInstanceId: string; model: string };
  const stored = async (bot: string): Promise<Stored> => {
    for (let tries = 0; ; tries += 1) {
      const state = await control.botState(bot);
      if (state.ok) return state.value as Stored;
      if (tries >= 10) throw new Error(`no BotState for ${bot}: ${state.status} ${state.error}`);
      await sleep(1000);
    }
  };
  const parity = await stored(slug);
  check("create: BotState is on codex-bots, on the model picked", parity.providerInstanceId === CODEX_BOTS_INSTANCE_ID && parity.model === model.slug, { instance: parity.providerInstanceId, model: parity.model });
  const folder = parity.workspaceRoot;

  const listing = await control.listBots();
  if (!listing.ok) throw new Error(listing.error);
  const senderSlug = "sender";
  const senderFolder = path.join(listing.value.root, senderSlug);
  const senderMade = await control.createBotFolder(senderSlug);
  if (!senderMade.ok) throw new Error(`folder ${senderSlug}: ${senderMade.error}`);
  const senderSpec = { specVersion: 1, id: senderSlug, version: "1.0.0", name: "Sender", description: "Hands work to other Bots (the fake agent).", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "" }, provenance: { createdWith: "open-bots qa codex-parity-real" } };
  const fakeModel = { instanceId: "fake", model: "default" };
  const senderProject = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: senderFolder, title: senderSpec.name }));
  await withT3Script(t3(), (client) => client.writeFile(senderFolder, "bot.json", `${JSON.stringify(senderSpec, null, 2)}\n`));
  await withT3Script(t3(), (client) => client.writeFile(senderFolder, "AGENTS.md", "# Sender\n\nHands work to other Bots.\n"));
  const senderThread = await withT3Script(t3(), (client) => client.launchThread({ projectId: senderProject, title: senderSpec.name, model: fakeModel, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(senderThread));
  const senderSaved = await control.putBotState(senderSlug, botStateJson(adoptBotState({ slug: senderSlug, environmentId, projectId: senderProject, workspaceRoot: senderFolder, homeThreadId: senderThread, spec: senderSpec as never, model: fakeModel, now: new Date().toISOString() })), { create: true });
  check("create: a sender Bot on the fake agent (no model)", senderSaved.ok, senderSaved.ok ? undefined : senderSaved.error);

  if (dryRun) {
    notReady = true;
    throw new Error("dry run: set up; stopping before the first model call");
  }

  // ---- the turns ---------------------------------------------------------------------------------
  interface Answer {
    readonly requestId: string;
    readonly kind: string;
    readonly decision: string;
    readonly refusal: string | null;
    readonly by: "gate" | "browser";
  }
  /** Spends one of the run's real Codex turns, or says the budget is gone. */
  const turn = (label: string) => {
    if (!budget.take()) {
      say(`---- skipped (turn budget ${budget.cap} spent): ${label}`);
      return false;
    }
    say(`---- turn ${budget.used}: ${label}`);
    return true;
  };
  /**
   * Waits for the thread's next run to end. The first approval of kind `browserFor` goes to
   * `onBrowser` (bot-web answers it); every other one through the adapter's gate: accepted only when
   * it allows. A question is dismissed by interrupting.
   */
  const runToEnd = async (threadId: string, sinceRuns: number, options: { readonly browserFor?: string; readonly onBrowser?: (requestId: string) => void; readonly timeoutMs?: number; readonly folder?: string } = {}) => {
    const answers: Array<Answer> = [];
    const handled = new Set<string>();
    const accepted = new Set<string>();
    let handedOff = false;
    const deadline = Date.now() + (options.timeoutMs ?? 240_000);
    for (;;) {
      const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
      for (const pending of chat.pending.approvals) {
        if (handled.has(pending.requestId)) continue;
        handled.add(pending.requestId);
        if (!handedOff && options.browserFor === pending.requestKind && options.onBrowser) {
          handedOff = true;
          options.onBrowser(pending.requestId);
          await sleep(300);
          const after = await withT3Script(t3(), (client) => client.threadChat(threadId));
          const request = after.requests.find((candidate) => candidate.id === pending.requestId);
          answers.push({ requestId: pending.requestId, kind: pending.requestKind, decision: request?.decision ?? `unanswered (${request?.status ?? "?"})`, refusal: null, by: "browser" });
          continue;
        }
        const refusal = await checkCodexApproval({ decision: "accept", requestId: pending.requestId }, chat, gateCheck, accepted, options.folder ?? folder);
        const decision = refusal === null ? "accept" : "decline";
        await withT3Script(t3(), (client) => client.respond(threadId, pending.requestId, decision));
        answers.push({ requestId: pending.requestId, kind: pending.requestKind, decision, refusal, by: "gate" });
        say(`  ${pending.requestKind} ${pending.nativeId ?? ""}: ${decision}${refusal ? ` (${refusal})` : ""}`);
      }
      for (const question of chat.pending.questions) {
        if (handled.has(question.requestId)) continue;
        handled.add(question.requestId);
        say("  question card: interrupting");
        await withT3Script(t3(), (client) => client.interrupt(threadId));
      }
      const run = chat.runs.length > sinceRuns ? chat.runs.at(-1) : undefined;
      if (run !== undefined && ["completed", "interrupted", "failed", "cancelled", "rolled_back"].includes(run.status) && chat.pending.approvals.every((pending) => handled.has(pending.requestId))) return { chat, answers, run };
      if (Date.now() > deadline) {
        say("  timed out: interrupting");
        await withT3Script(t3(), (client) => client.interrupt(threadId)).catch(() => undefined);
        const last = await withT3Script(t3(), (client) => client.threadChat(threadId));
        return { chat: last, answers, run: last.runs.at(-1) };
      }
      await sleep(1500);
    }
  };
  const lastReply = (chat: ThreadChatView): string => {
    const item = [...chat.items].reverse().find((candidate): candidate is Extract<ChatItem, { kind: "assistant" }> => candidate.kind === "assistant");
    return item?.text ?? "";
  };
  const runsOf = async (threadId: string) => (await withT3Script(t3(), (client) => client.threadChat(threadId))).runs.length;
  let home = parity.homeThreadId;

  // ---- 1. USER.md: the file-change card, Allow once in bot-web --------------------------------------
  if (turn("the owner's answers saved to USER.md (Allow once in bot-web)")) {
    const before = await runsOf(home);
    const sent = composerSend("1 send", slug, "My answers: call me Sam, I work on payments infrastructure, and keep replies to one line. Please save these to USER.md with apply_patch.");
    check("1: sent from the composer", sent);
    let card: Map<string, unknown> | null = null;
    const done = await runToEnd(home, before, {
      browserFor: "file-change",
      onBrowser: (requestId) => {
        card = browse("1 the card", [
          { goto: `${web}/bots/${slug}` },
          { waitFor: "[data-testid=approval-card]" },
          until("ready", `(() => { const s = ${cardState(requestId)}; return s !== null && s.actions.includes('accept') ? s : false; })()`, 20_000),
          probe("state", cardState(requestId)),
          ...shot("01-user-md-card"),
          { eval: pointer(`${cardOf(requestId)}?.querySelector('[data-decision=accept]')`) },
          until("answered", `(() => { const c = ${cardOf(requestId)}; return !c || !c.querySelector('[data-decision=accept]') || !!c.querySelector('[data-testid=card-ended]'); })()`, 20_000),
        ]);
      },
    });
    const user = fs.existsSync(path.join(folder, "USER.md")) ? fs.readFileSync(path.join(folder, "USER.md"), "utf8") : "";
    const state = (card as Map<string, unknown> | null)?.get("state") as { actions: Array<string>; text: string } | undefined;
    if (card === null) info("1: no file-change card came up (the model answered without a patch)", { answers: done.answers, reply: lastReply(done.chat).slice(0, 300) });
    else {
      check("1: bot-web's card for the USER.md patch offers Allow once (gate: allowed)", state?.actions.includes("accept") === true, state);
      info("1: the card's words (CP-03: does it name the file?)", state?.text);
    }
    check("1: USER.md has the answers, written through the card bot-web accepted", /Sam/.test(user) && done.answers.some((answer) => answer.by === "browser" && answer.decision === "accept"), { answers: done.answers, user: user.slice(0, 200) });
  }

  // ---- 2. memory next turn: Start fresh, then the new session reads USER.md ------------------------
  if (turn("Start fresh, then \"what's my name?\" (memory in a new session)")) {
    const fresh = await control.freshStart(slug, { expectHome: home, newThreadId: randomUUID() });
    check("2: Start fresh made a new, empty home chat", fresh.ok && fresh.value.homeThreadId !== home, fresh.ok ? { home: fresh.value.homeThreadId } : fresh.error);
    if (fresh.ok) home = fresh.value.homeThreadId;
    const before = await runsOf(home);
    check("2: the new home chat has no run yet", before === 0, before);
    check("2: sent from the composer", composerSend("2 send", slug, "Quick check: what's my name, and how long should your replies be? One line."));
    const done = await runToEnd(home, before);
    const reply = lastReply(done.chat);
    check("2: the new session's reply names the owner from USER.md", done.run?.status === "completed" && /\bSam\b/.test(reply), { status: done.run?.status, reply: reply.slice(0, 300), cards: done.answers.length });
    info("2: memory reads (one card per session until a digest, R7)", done.answers.map((answer) => `${answer.kind} ${answer.decision}`));
  }

  // ---- 3. the budget line --------------------------------------------------------------------------
  if (turn("\"How much have you used today?\" (the budget line)")) {
    const ask = "How much have you used today? One line.";
    const before = await runsOf(home);
    check("3: sent from the composer", composerSend("3 send", slug, ask));
    const done = await runToEnd(home, before);
    const view = (await withT3Script(t3(), (client) => client.threadProjectionJson(home))) as { messages: Array<{ role: string; text: string }> };
    const sentText = view.messages.filter((message) => message.role === "user").at(-1)?.text ?? "";
    const reply = lastReply(done.chat);
    const screen = browse("3 the chat", [{ goto: `${web}/bots/${slug}` }, { waitFor: "[data-testid=composer-input]" }, { sleep: 2500 }, probe("tag", `document.body.innerText.includes('openbots-budget')`), ...shot("03-budget")]);
    check("3: the model got the owner's words and the budget line", sentText.startsWith(ask) && /<openbots-budget day="\d{4}-\d{2}-\d{2}">[^\n]*<\/openbots-budget>\s*$/.test(sentText), sentText.slice(-300));
    check("3: the bubble shows the owner's words only", screen.get("tag") === false, screen.get("tag"));
    check("3: the reply answers it and doesn't repeat the tag", done.run?.status === "completed" && reply.length > 0 && !reply.includes("openbots-budget"), reply.slice(0, 300));
  }

  // ---- 4. Run now, quiet ---------------------------------------------------------------------------
  if (turn("Run now on a routine with nothing to say (the quiet chip)")) {
    const routine = await withT3Script(t3(), (client) =>
      client.upsertRoutine({
        title: "Quiet check",
        prompt: "Routine check. Nothing needs the owner right now: reply with exactly [SILENT] and nothing else. Do not run any command or tool.",
        enabled: false,
        schedule: { type: "daily", timeOfDay: "06:00" },
        projectId: parity.projectId as never,
        threadId: home as never,
        model: { instanceId: CODEX_BOTS_INSTANCE_ID, model: model.slug },
      }),
    );
    const before = await runsOf(home);
    await withT3Script(t3(), (client) => client.runRoutineNow(routine.id));
    const done = await runToEnd(home, before);
    const reply = lastReply(done.chat);
    check("4: Run now ran the routine once on codex-bots, and its reply is quiet", done.run?.status === "completed" && done.run.instanceId === CODEX_BOTS_INSTANCE_ID && done.run.scheduledTaskId === routine.id && quietReply(reply) !== null, { run: done.run, reply: reply.slice(0, 200) });
    const screen = browse("4 the chat", [
      { goto: `${web}/bots/${slug}` },
      { waitFor: "[data-testid=composer-input]" },
      until("chip", `!!document.querySelector('[data-testid=event-chip][data-icon=quiet]')`, 15_000),
      probe("feed", feedText),
      ...shot("04-run-now-quiet"),
    ]);
    const feed = String(screen.get("feed") ?? "");
    check("4: the chat shows the quiet chip and no marker (CP-02: no NO_REPLY or [SILENT] as text)", screen.get("chip") === true && !/NO_REPLY|\[SILENT\]/.test(feed), feed.slice(-400));
  }

  // ---- 5. a handoff in -----------------------------------------------------------------------------
  {
    // The fake sender writes the handoff block (no model; sent as a script, so the fake reads the bare
    // command, no budget line): its card, Send once in bot-web.
    await withT3Script(t3(), (client) => client.send(senderThread, `/script handoff ${slug}`));
    const asked = browse("5 the sender's card", [
      { goto: `${web}/bots/${senderSlug}` },
      until("card", `!!document.querySelector('[data-testid=handoff-send]')`, 60_000),
      ...shot("05-handoff-card"),
    ]);
    check("5: the sender's handoff card waits for the owner", asked.get("card") === true);
    const recordOf = async (): Promise<HandoffRecord | null> => {
      const list = await control.handoffs.list(slug);
      return list.ok ? ([...list.value.records].reverse().find((record) => record.target.botId === slug && record.source.botId === senderSlug) ?? null) : null;
    };
    const record = await recordOf();
    if (asked.get("card") === true && record !== null && turn("a handoff into the Codex Bot (Send once in bot-web)")) {
      const sent = browse("5 Send once", [{ goto: `${web}/bots/${senderSlug}` }, { waitFor: "[data-testid=handoff-send]" }, { sleep: 1000 }, { eval: pointer(q("[data-testid=handoff-send]")) }, until("gone", `!document.querySelector('[data-testid=handoff-send]')`, 15_000)]);
      check("5: Send once tapped in bot-web", sent.get("gone") === true);
      // The delivery goes into a new side chat of the Codex Bot: its cards through the gate, until the answer waits.
      const end = Date.now() + 300_000;
      let now: HandoffRecord | null = record;
      const answers: Array<Answer> = [];
      while (Date.now() < end) {
        now = await recordOf();
        const threadId = now?.delivery?.threadId;
        if (threadId && now?.state === "working") {
          const done = await runToEnd(threadId, 0, { timeoutMs: Math.max(10_000, end - Date.now()) });
          answers.push(...done.answers);
          info("5: the Codex Bot's run on the handoff", { status: done.run?.status, instance: done.run?.instanceId, reply: lastReply(done.chat).slice(0, 300) });
        }
        if (now !== null && !["awaiting-owner", "queued", "working"].includes(now.state)) break;
        await sleep(2000);
      }
      check("5: delivered into a side chat of the Codex Bot, its answer waits for the owner", now?.state === "answer-awaiting-owner" && typeof now.delivery?.threadId === "string" && now.delivery.threadId !== home, { state: now?.state, reason: now?.reason, cards: answers.map((answer) => `${answer.kind} ${answer.decision}`) });
      if (now?.state === "answer-awaiting-owner") {
        const back = browse("5 Send answer back", [{ goto: `${web}/bots/${senderSlug}` }, until("button", `!!document.querySelector('[data-testid=handoff-send-answer]')`, 20_000), ...shot("05-handoff-answer"), { eval: pointer(q("[data-testid=handoff-send-answer]")) }, { sleep: 2000 }]);
        check("5: the answer card offers Send answer back in the sender's chat", back.get("button") === true);
        const until2 = Date.now() + 60_000;
        let final = await recordOf();
        while (Date.now() < until2 && final !== null && !["answer-delivered", "done"].includes(final.state)) {
          await sleep(2000);
          final = await recordOf();
        }
        check("5: the answer went back to the sender", final !== null && ["answer-delivered", "done"].includes(final.state), { state: final?.state, reason: final?.reason });
      }
    } else if (record === null) check("5: the ledger has the sender's handoff to the Codex Bot", false);
  }

  // ---- 6. a provider move (no turn): the model the product's rule names, each way ------------------------
  {
    // The product's rule when this checkout has it: bot-kit `movedBotModel` (CP-04, f4b66b89 on
    // fix/codex-ui-smalls), with no proven models (a fresh stack has run no Claude turn, and T3 proves
    // Claude models only). Before it lands, bot-kit's `lightestModel`. Like the Edit form, over the
    // provider's whole list (no host allowlist filter).
    const moved = (prefs as { movedBotModel?: (models: ReadonlyArray<{ readonly slug: string; readonly name?: string; readonly isDefault?: boolean }>, options?: { readonly proven?: ReadonlySet<string> | null }) => string }).movedBotModel;
    const expectedAfterMove = (models: ReadonlyArray<{ readonly slug: string; readonly name: string; readonly isDefault?: boolean }>) => (moved ? moved(models, { proven: null }) : lightestModel(models));
    info("6: the rule a move is held to", moved ? "bot-kit movedBotModel" : "bot-kit lightestModel (movedBotModel not in this checkout)");
    const lightClaude = claudeProvider?.authStatus === "authenticated" && claudeProvider.models.length > 0 ? expectedAfterMove(claudeProvider.models) : null;
    const lightCodex = codexProvider ? expectedAfterMove(codexProvider.models) : null;
    if (lightClaude === null) info("6: not exercised: claude-bots isn't logged in or lists no model", { auth: claudeProvider?.authStatus });
    else {
      const move = (label: string, to: string) =>
        browse(label, [{ goto: `${web}/bots/${slug}/edit` }, { waitFor: "[data-testid=edit-bot-form]" }, { sleep: 1200 }, ...pickProvider(to, null), ...shot(`06-move-${to.includes("Claude") ? "claude" : "codex"}`), { click: "[data-testid=save-bot]" }, until("saved", `!!${q("[data-testid=saved]")}`, 30_000)]);
      const runsBefore = await runsOf(home);
      const toClaude = move("6 move to Claude", "Bots (Claude)");
      const onClaude = await stored(slug);
      check("6: moved to claude-bots in the Edit form, on the model the rule names", toClaude.get("saved") === true && onClaude.providerInstanceId === BOTS_PROVIDER_INSTANCE_ID && onClaude.model === lightClaude, { form: toClaude.get("picked:Bots (Claude)"), stored: onClaude.model, expected: lightClaude });
      const toCodex = move("6 move back to Codex", "Bots (Codex)");
      const onCodex = await stored(slug);
      check("6: moved back to codex-bots, on the model the rule names", toCodex.get("saved") === true && onCodex.providerInstanceId === CODEX_BOTS_INSTANCE_ID && onCodex.model === lightCodex, { form: toCodex.get("picked:Bots (Codex)"), stored: onCodex.model, expected: lightCodex });
      check("6: the moves ran no turn", (await runsOf(home)) === runsBefore);
    }
  }

  const after = await control.codexBots();
  check("after: every approval lookup read the call (none unread)", after.ok && after.value.approvalChecks.unread === 0, after.ok ? after.value.approvalChecks : after.error);
  exit = failures === 0 ? 0 : 1;
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (notReady) {
    exit = failures === 0 ? 2 : 1;
    say(message);
  } else {
    exit = 1;
    check("the run", false, error instanceof Error ? (error.stack ?? message) : message);
  }
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  // A wrapper's detached OTel collectors (one per CODEX_HOME / CLAUDE_CONFIG_DIR) may outlive T3.
  await sleep(1000);
  const reaped = reapProcessesUnder(scratch) as Array<number>;
  if (reaped.length > 0) info("stopped this run's leftover processes (wrapper OTel collectors)", reaped);
  const used = tokens();
  say(`TOKENS ${JSON.stringify(used)} over ${budget.used} real Codex turn(s)`);
  if (values.keep) say(`kept ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
say(`\n${passes}/${passes + failures} checks passed`);
say(`summary: ${JSON.stringify({ turns: budget.used, failures, exit, shots: values.shots ?? null })}`);
process.exit(exit);
