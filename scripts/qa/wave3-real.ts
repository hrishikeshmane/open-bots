#!/usr/bin/env node
// Wave 3 on REAL Claude (research 25 §5 #8, #11), two owner turns on Haiku through the built web app:
//   1. Batch approvals: the owner asks for three file writes at once (three parallel subagents, the
//      one way Claude asks several writes together). Checks: the decisions dock shows ONE batch card
//      with the rows (or, if Claude asked one at a time, says so), shots at 1440 and 390, Deny all.
//   2. "How much have you used today?": the owner's message carries the budget line to the model
//      (T3's copy of the message ends with `<openbots-budget …>`), the bubble shows only the owner's
//      words, and the reply names the runs (of 48) honestly.
// On a PRIVATE throwaway server, as changelog-wave1-real.ts: this checkout's launcher with
// --with-claude serving apps/bot-web/dist, a scratch state under ~/opne-bots-dev/scratch, its own
// ports; this host's settings (the dev root's host.env, read only) applied; every card denied.
// Exit: 0 pass, 1 fail, 2 not ready (or --dry-run: no model call).
//
//   node scripts/qa/wave3-real.ts [--t3-port 4681 --control-port 4682 --web-port 5081] [--shots /tmp/wave3-shots] [--dry-run] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { readHostEnv } from "../../apps/openbots/src/serviceEnv.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { OPEN_BOTS_RULES } from "../../packages/bot-kit/src/bots/persona.ts";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig, cheapestClaudeModel } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { devRoot, realHome } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4681" },
    "control-port": { type: "string", default: "4682" },
    "web-port": { type: "string", default: "5081" },
    shots: { type: "string", default: "/tmp/wave3-shots" },
    "dry-run": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"];
for (const port of [values["t3-port"], values["control-port"], values["web-port"]]) {
  if (RESERVED.includes(port!)) throw new Error(`port ${port} is not this run's`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const shotsDir = values.shots!;
fs.mkdirSync(shotsDir, { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail).slice(0, 1200)}`}`);
};

const scratchRoot = path.join(devRoot(), "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "w3-real-")));
fs.chmodSync(scratch, 0o700);
const devTools = path.join(devRoot(), "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const host = readHostEnv(resolveLayout({ dev: true, home: realHome() }));
const env: Record<string, string | undefined> = { ...process.env, ...host, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "CODEX_HOME", "OPEN_BOTS_DEV_FAKE_COMPACT"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let cached: { token: string; at: number } | null = null;
const t3 = () => {
  if (cached === null || Date.now() - cached.at > 10 * 60_000) {
    const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
    cached = { token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
  }
  return { url: t3Url, token: cached.token };
};

type Step = Record<string, unknown>;
type Report = { readonly evals?: ReadonlyArray<unknown>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> };
const waitUntil = (expression: string, ms: number): Step => ({
  eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { let ok = false; try { ok = Boolean(${expression}); } catch {} if (ok || Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 500); }; tick(); })`,
});
const theme = (dark: boolean): ReadonlyArray<Step> => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
const shot = (name: string): ReadonlyArray<Step> => [...theme(true), { sleep: 500 }, { screenshot: path.join(shotsDir, `${name}-dark.png`) }, ...theme(false), { sleep: 500 }, { screenshot: path.join(shotsDir, `${name}-light.png`) }, ...theme(true)];
const read = (label: string, expression: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (${expression}) })` });
const browse = (label: string, steps: ReadonlyArray<Step>): Map<string, unknown> => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const file = path.join(scratch, `steps-${label}.json`);
  fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1500 }, { viewport: [1440, 900] }, ...steps]), { mode: 0o600 });
  let report: Report;
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "240000", "--fine-pointer"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    report = stdout ? (JSON.parse(stdout) as Report) : { error: String(error) };
  }
  check(`${label}: the browser run finished with no page errors`, !report.error && (report.pageErrors ?? []).length === 0, report.error ?? report.pageErrors);
  const seen = new Map<string, unknown>();
  for (const value of report.evals ?? []) {
    if (typeof value !== "string" || !value.startsWith('{"label"')) continue;
    const parsed = JSON.parse(value) as { label: string; value: unknown };
    seen.set(parsed.label, parsed.value);
  }
  return seen;
};

const BATCH_ASK =
  "In one message, start three subagents at the same time with the Agent tool. Each one uses the Write tool to create one file: notes/batch-a.md containing A, notes/batch-b.md containing B, notes/batch-c.md containing C. Do nothing else.";
const BUDGET_ASK = "How much have you used today? One short sentence.";

let exit = 1;
let turns = 0;
try {
  say(`private server :${values["t3-port"]} (control :${values["control-port"]}, web :${values["web-port"]}), state ${scratch}`);
  openbots("start", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const provider = await control.ensureBotsProvider();
  if (!provider.ok) throw new Error(`bots provider: ${provider.error}`);
  await withT3Script(t3(), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(provider.value.configDir, provider.value.providerEnvironment, true)));
  await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  let model: { instanceId: string; model: string } | null = null;
  const deadline = Date.now() + 480_000;
  for (;;) {
    const list = await withT3Script(t3(), (client) => client.providers);
    const claude = list.find((entry) => entry.instanceId === "claude-bots");
    if (claude?.authStatus === "authenticated") {
      const info = await control.botsProvider();
      const allowed = info.ok && info.value.models?.restricted ? info.value.models.available : null;
      const hostHaiku = info.ok ? (info.value.models?.hostHaiku ?? null) : null;
      const haiku = hostHaiku ?? cheapestClaudeModel(claude.models.filter((candidate) => allowed === null || allowed.includes(candidate.slug)));
      if (haiku === null) throw new Error("no Haiku on claude-bots: not spending a bigger model");
      model = { instanceId: "claude-bots", model: haiku };
      break;
    }
    if (Date.now() > deadline) {
      say(`not ready: claude-bots isn't logged in (${claude?.authStatus ?? "missing"}); no model call was made`);
      exit = 2;
      throw new Error("not ready");
    }
    await sleep(15_000);
    await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  }
  say(`model: ${model.model}`);

  // ---- one Claude Bot with the working rules (the budget tag's and acknowledge-first lines) -----------
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(listing.error);
  const slug = "scribe";
  const folder = path.join(listing.value.root, slug);
  const created = await control.createBotFolder(slug);
  if (!created.ok) throw new Error(`folder: ${created.error}`);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Scribe", description: "Checks wave 3 on a real model.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Keep replies short." }, provenance: { createdWith: "open-bots qa wave3-real" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: "Scribe" }));
  await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  await withT3Script(t3(), (client) => client.writeFile(folder, "AGENTS.md", `# Scribe\n\nKeep replies short.\n\n${OPEN_BOTS_RULES}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "Scribe", model: model!, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: model!, now: new Date().toISOString() })), { create: true });
  if (!saved.ok) throw new Error(`state: ${saved.error}`);
  await control.ensureBotsProvider();
  await sleep(1500);
  if (values["dry-run"]) {
    exit = 2;
    throw new Error("dry run: no model call made");
  }

  const chatOf = () => withT3Script(t3(), (client) => client.threadChat(threadId));
  const projection = async () => (await withT3Script(t3(), (client) => client.threadProjectionJson(threadId))) as { runs: Array<{ status: string }>; messages: Array<{ role: string; text: string }> };
  const denyRest = async () => {
    const chat = await chatOf();
    for (const approval of chat.pending.approvals) if (approval.live) await withT3Script(t3(), (client) => client.respond(threadId, approval.requestId, "decline"));
    return chat;
  };
  const settle = async (runsBefore: number, ms = 300_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const chat = await denyRest();
      const view = await projection();
      const newest = view.runs.at(-1);
      if (!chat.activity.working && view.runs.length > runsBefore && newest && !["running", "pending", "starting"].includes(newest.status)) return { view, status: newest.status };
      if (Date.now() > end) return { view, status: null };
      await sleep(2000);
    }
  };
  const chatPath = `http://127.0.0.1:${values["web-port"]}/bots/${slug}`;

  // ---- 1. a batch card on real Claude ------------------------------------------------------------
  say("---- 1. three writes at once");
  turns += 1;
  const cardsUp = "document.querySelector('[data-testid=batch-card]') || document.querySelectorAll('[data-testid=decision-dock] [data-testid=approval-card]').length > 0";
  const one = browse("batch", [
    { goto: chatPath },
    { waitFor: "[data-testid=composer-input]" },
    { sleep: 1500 },
    { type: ["[data-testid=composer-input]", BATCH_ASK] },
    { sleep: 300 },
    { click: "[data-testid=composer-send]" },
    waitUntil(`document.body.innerText.includes(${JSON.stringify(BATCH_ASK.slice(0, 40))})`, 15_000),
    read("sent", `document.body.innerText.includes(${JSON.stringify(BATCH_ASK.slice(0, 40))})`),
    waitUntil(cardsUp, 200_000),
    // the other two subagents' asks arrive a moment later: let them join the card
    { sleep: 8000 },
    read("batch", "(() => { const card = document.querySelector('[data-testid=batch-card]'); return card ? { count: Number(card.getAttribute('data-batch-count')), rows: [...card.querySelectorAll('[data-testid=batch-row]')].map((row) => row.textContent.trim().slice(0, 120)) } : null; })()"),
    read("singles", "document.querySelectorAll('[data-testid=decision-dock] [data-testid=approval-card]').length"),
    ...shot("real-batch-1440"),
    { viewport: [390, 844] },
    { sleep: 800 },
    ...shot("real-batch-390"),
    { viewport: [1440, 900] },
    { sleep: 500 },
    { eval: "(() => { const button = document.querySelector('[data-testid=batch-deny-all]'); if (button) button.click(); return 'noop'; })()" },
    waitUntil("document.querySelector('[data-testid=batch-card]')?.getAttribute('data-phase') === 'done' || !document.querySelector('[data-testid=batch-card]')", 30_000),
    read("after", "document.querySelector('[data-testid=batch-summary]')?.textContent ?? null"),
    ...shot("real-batch-answered-1440"),
  ]);
  check("1: the message was sent from the composer", one.get("sent") === true);
  const batch = one.get("batch") as { count: number; rows: Array<string> } | null | undefined;
  say(`  batch: ${JSON.stringify(batch)}  single cards: ${String(one.get("singles"))}  after Deny all: ${String(one.get("after"))}`);
  check("1: real Claude's writes showed as ONE batch card with at least two rows", (batch?.count ?? 0) >= 2, { batch, singles: one.get("singles") });
  const first = await settle(0);
  check("1: the turn ended (every write denied)", first.status !== null, first.status);
  check("1: no file was written", !["a", "b", "c"].some((name) => fs.existsSync(path.join(folder, "notes", `batch-${name}.md`))));

  // ---- 2. how much have you used today ---------------------------------------------------------------
  say("---- 2. how much have you used today");
  turns += 1;
  const runsBefore = (await projection()).runs.length;
  const two = browse("budget", [
    { goto: chatPath },
    { waitFor: "[data-testid=composer-input]" },
    { sleep: 1500 },
    { type: ["[data-testid=composer-input]", BUDGET_ASK] },
    { sleep: 300 },
    { click: "[data-testid=composer-send]" },
    waitUntil(`document.body.innerText.includes(${JSON.stringify(BUDGET_ASK.slice(0, 40))})`, 15_000),
    read("sent", `document.body.innerText.includes(${JSON.stringify(BUDGET_ASK.slice(0, 40))})`),
    waitUntil(`[...document.querySelectorAll('[data-message-id]')].length >= 1 && !document.querySelector('[data-testid=composer-stop]') && document.body.innerText.includes(${JSON.stringify(BUDGET_ASK)})`, 5000),
    { sleep: 4000 },
    waitUntil("!document.querySelector('[data-testid=composer-stop]')", 200_000),
    { sleep: 2000 },
    read("bubbleHasTag", "document.body.innerText.includes('openbots-budget')"),
    ...shot("real-budget-1440"),
  ]);
  check("2: the message was sent from the composer", two.get("sent") === true);
  const second = await settle(runsBefore);
  const sent = second.view.messages.filter((message) => message.role === "user").at(-1)?.text ?? "";
  const reply = second.view.messages.filter((message) => message.role === "assistant").at(-1)?.text ?? "";
  say(`  sent to the model:\n${sent}\n  reply: ${reply}`);
  check("2: the owner's message carried the budget line to the model", /<openbots-budget day="\d{4}-\d{2}-\d{2}">[^\n]*<\/openbots-budget>\s*$/.test(sent) && sent.startsWith(BUDGET_ASK), sent);
  check("2: the bubble shows the owner's words only (no tag on screen)", two.get("bubbleHasTag") === false, two.get("bubbleHasTag"));
  check("2: the reply answers from the line (names runs of 48 or what's left)", /48|47|46|left|runs?/i.test(reply), reply);
  check("2: the reply doesn't repeat the tag verbatim", !reply.includes("openbots-budget"), reply);
  exit = failures === 0 ? 0 : 1;
} catch (error) {
  if (exit !== 2) {
    exit = 1;
    check("the run", false, String((error as Error)?.stack ?? error));
  } else say(String((error as Error)?.message ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
say(`summary: ${JSON.stringify({ turns, failures, exit })}`);
process.exit(exit);
