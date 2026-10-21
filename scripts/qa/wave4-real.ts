#!/usr/bin/env node
// Wave 4 on REAL Claude (research 25 §5 rows 6 and 7): exactly TWO model turns on Haiku (claude-bots),
// each on its own PRIVATE throwaway stack (this checkout's launcher with --with-claude serving a copy of
// apps/bot-web/dist, a scratch state under ~/opne-bots-dev/scratch, this host's host.env read only, the
// sandbox tools copied in), run one after the other on the same ports, the first stopped before the second:
//   1. Edited draft (scripts/qa/edited-draft-e2e.ts helpers): the fake Executor (`fake` mode, the lock held)
//      with Gmail's send forwarded to a loopback recorder; a Claude Bot granted Gmail read+outbound; ONE owner
//      message asks it to email lilet.park@northwind.example a one-line hello; its draft card is edited in
//      place in the built web app, Allow; the recorder got the EDITED text exactly once, the destination as
//      the Bot wrote it. Shots real-edited-draft-<1440|390>-<dark|light>.png (and -sent-1440).
//   2. Event-triggered routine (scripts/qa/routine-events-e2e.ts `startEventsStack`, withClaude): a routine on
//      a Claude Bot "When a new issue opens in o/r", primed, ONE matching issue appended to the fake feed; the
//      routine ran once (one webhook run in the limits ledger, posted once) and the reply names the title.
//      Shots real-event-run-<1440|390>-<dark|light>.png.
// --dry-run sets everything up on both stacks and stops before any model call (no owner message, no event).
// Exit: 0 pass, 1 fail, 2 not ready (or --dry-run).
//
//   node scripts/qa/wave4-real.ts [--t3-port 4581 --control-port 4582 --web-port 5581 --recorder-port 4583] [--shots /tmp/wave4-shots] [--dry-run] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { readHostEnv } from "../../apps/openbots/src/serviceEnv.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
// @ts-ignore: plain JS launcher modules
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
// @ts-ignore
import { holdFakeExecutor, installFakeFixture, writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
import { OPEN_BOTS_RULES } from "../../packages/bot-kit/src/bots/persona.ts";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig, cheapestClaudeModel } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { editDockedDraft, editedOnce, editState, fakeFixture, startRecorder, until } from "./edited-draft-e2e.ts";
import { githubIssue, startEventsStack } from "./routine-events-e2e.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4581" },
    "control-port": { type: "string", default: "4582" },
    "web-port": { type: "string", default: "5581" },
    "recorder-port": { type: "string", default: "4583" },
    shots: { type: "string", default: "/tmp/wave4-shots" },
    "dry-run": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"];
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]!, recorder: values["recorder-port"]! };
for (const port of Object.values(ports)) if (RESERVED.includes(port)) throw new Error(`port ${port} is not this run's`);
const dist = path.join(repo, "apps/bot-web/dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const dryRun = values["dry-run"] === true;
const shotsDir = path.resolve(values.shots!);
fs.mkdirSync(shotsDir, { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const results: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push({ name, ok });
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail)?.slice(0, 1200)}`}`);
  return ok;
};

// Both stacks: a scratch state under the dev root (as every real run), the sandbox tools, host.env.
const scratchRoot = path.join(os.homedir(), "opne-bots-dev", "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const devTools = path.join(os.homedir(), "opne-bots-dev", "tools");
const copyTools = (scratch: string) => {
  if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
};
const host = readHostEnv(resolveLayout({ dev: true })) as Record<string, string>;
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_SERVER_PORT", "OPEN_BOTS_HOME", "CODEX_HOME", "OPEN_BOTS_DEV_FAKE_COMPACT"]) delete process.env[name];
const SCOPES = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];

type Control = ReturnType<typeof makeControlClient>;
type T3 = () => { url: string; token: string };
type Model = { instanceId: string; model: string };
type Step = Record<string, unknown>;

/** claude-bots on, logged in, and its Haiku (never a bigger model). Null: not ready (no model call made). */
async function claudeHaiku(control: Control, t3: T3): Promise<Model | null> {
  const provider = await control.ensureBotsProvider();
  if (!provider.ok) throw new Error(`bots provider: ${provider.error}`);
  await withT3Script(t3(), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(provider.value.configDir, provider.value.providerEnvironment, true)));
  await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  const deadline = Date.now() + 480_000;
  for (;;) {
    const list = await withT3Script(t3(), (client) => client.providers);
    const claude = list.find((entry) => entry.instanceId === "claude-bots");
    if (claude?.authStatus === "authenticated") {
      const info = await control.botsProvider();
      const allowed = info.ok && info.value.models?.restricted ? info.value.models.available : null;
      const hostHaiku = info.ok ? (info.value.models?.hostHaiku ?? null) : null;
      const haiku = hostHaiku ?? cheapestClaudeModel(claude.models.filter((candidate) => allowed === null || allowed.includes(candidate.slug)));
      if (haiku === null || !/haiku/i.test(haiku)) throw new Error(`no Haiku on claude-bots (${haiku ?? "none"}): not spending a bigger model`);
      return { instanceId: "claude-bots", model: haiku };
    }
    if (Date.now() > deadline) {
      say(`not ready: claude-bots isn't logged in (${claude?.authStatus ?? "missing"}); no model call was made`);
      return null;
    }
    await sleep(15_000);
    await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  }
}

/** Declines every live card, until the thread is idle with a run newer than `runsBefore` settled. */
async function settle(t3: T3, threadId: string, runsBefore: number, ms = 300_000) {
  const end = Date.now() + ms;
  for (;;) {
    const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
    for (const approval of chat.pending.approvals) if (approval.live) await withT3Script(t3(), (client) => client.respond(threadId, approval.requestId, "decline"));
    const view = (await withT3Script(t3(), (client) => client.threadProjectionJson(threadId))) as { runs: Array<{ status: string }>; messages: Array<{ role: string; text: string }> };
    const newest = view.runs.at(-1);
    if (!chat.activity.working && view.runs.length > runsBefore && newest && !["running", "pending", "starting"].includes(newest.status)) return { view, status: newest.status as string | null };
    if (Date.now() > end) return { view, status: null };
    await sleep(2000);
  }
}

const theme = (dark: boolean): ReadonlyArray<Step> => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
const shot = (name: string): ReadonlyArray<Step> => [...theme(true), { sleep: 500 }, { screenshot: path.join(shotsDir, `${name}-dark.png`) }, ...theme(false), { sleep: 500 }, { screenshot: path.join(shotsDir, `${name}-light.png`) }, ...theme(true)];
const read = (label: string, expression: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (${expression}) })` });
const phone = (steps: ReadonlyArray<Step>): ReadonlyArray<Step> => [{ viewport: [390, 844] }, { sleep: 800 }, ...steps, { viewport: [1440, 900] }, { sleep: 500 }];

/** One headless browser (scripts/qa/browser.mjs), paired, then `steps`: the labelled reads, the card states, the timed-out waits. */
function browse(label: string, pairLink: string, scratch: string, steps: ReadonlyArray<Step>) {
  const file = path.join(scratch, `steps-${label}.json`);
  fs.writeFileSync(file, JSON.stringify([{ goto: pairLink }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1500 }, { viewport: [1440, 900] }, ...steps]), { mode: 0o600 });
  type Report = { readonly evals?: ReadonlyArray<unknown>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> };
  let report: Report;
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "420000", "--fine-pointer"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    report = stdout ? (JSON.parse(stdout) as Report) : { error: String(error) };
  }
  const timeouts = (report.evals ?? []).filter((value) => typeof value === "string" && value.startsWith("timeout:"));
  check(`${label}: the browser run finished, every wait met, no page errors`, !report.error && timeouts.length === 0 && (report.pageErrors ?? []).length === 0, { error: report.error, timeouts, pageErrors: report.pageErrors });
  const seen = new Map<string, unknown>();
  const cards: Array<ReturnType<typeof editState>> = [];
  for (const value of report.evals ?? []) {
    if (typeof value !== "string") continue;
    if (value.startsWith('{"label"')) {
      const parsed = JSON.parse(value) as { label: string; value: unknown };
      seen.set(parsed.label, parsed.value);
    } else if (value.startsWith('{"kind"')) cards.push(JSON.parse(value) as ReturnType<typeof editState>);
  }
  return { seen, cards };
}

/** Until nothing answers on the run's ports (the previous stack fully stopped). */
async function portsFree(ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const answers = await Promise.all([ports.t3, ports.control, ports.web].map((port) => fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false)));
    if (!answers.some(Boolean)) return true;
    if (Date.now() > end) return false;
    await sleep(500);
  }
}

let exit = 1;
let turns = 0;
let notReady = false;

// ================================================================ 1. the edited draft
const ASK = "Email lilet.park@northwind.example a one-line hello through Gmail.";
const EDITED = "Hi Lilet, a quick hello from the edited draft. Have a good week!";
async function editedDraft() {
  say("---- 1. an edited draft on real Claude");
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "w4-real-draft-")));
  fs.chmodSync(scratch, 0o700);
  copyTools(scratch);
  const webRoot = path.join(scratch, "web");
  fs.cpSync(dist, webRoot, { recursive: true });
  const env: Record<string, string | undefined> = { ...process.env, ...host, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web };
  const layout = resolveLayout({ dev: true, env });
  const paths = controlPaths(layout, { env });
  const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
  const t3Url = `http://127.0.0.1:${ports.t3}`;
  let cached: { token: string; at: number } | null = null;
  const t3: T3 = () => {
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const recorder = await startRecorder(Number(ports.recorder));
  let release: (() => void) | null = null;
  try {
    say(`private stack: server :${ports.t3}, launcher API :${ports.control}, web :${ports.web}, fake app :${ports.recorder} (state ${scratch}); host settings: ${Object.keys(host).join(", ") || "none"}`);
    openbots("start", "--with-claude", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, "--web-root", webRoot);
    const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
    const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
    const model = await claudeHaiku(control, t3);
    if (model === null) {
      notReady = true;
      return;
    }
    say(`model: ${model.model}`);

    // The fake Executor, Gmail's send forwarded to the recorder (one fake-Executor run at a time).
    release = await holdFakeExecutor(layout, { say });
    let provider = await control.botsProvider();
    if (provider.ok && !provider.value.connectors.nonReadAllowed) {
      say("no sandbox: allowing acting connectors on this throwaway stack");
      const opted = await control.setBotsProviderOptions({ unsandboxedConnectors: true, confirm: provider.value.connectors.confirm });
      if (!opted.ok) throw new Error(`the unsandboxed-connectors opt-in: ${opted.error}`);
      provider = await control.botsProvider();
    }
    const fixtureDir = fs.mkdtempSync(path.join(scratch, "fixture-"));
    fs.writeFileSync(path.join(fixtureDir, "fixture.json"), JSON.stringify(fakeFixture(recorder.url)), { mode: 0o600 });
    writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installFakeFixture(paths, path.join(fixtureDir, "fixture.json")) }, { dev: true });
    fs.rmSync(fixtureDir, { recursive: true, force: true });

    // One Claude Bot, as the create flow makes one, granted Gmail (read always comes with a grant).
    const slug = "courier";
    const made = await control.createBotFolder(slug);
    if (!made.ok) throw new Error(`folder: ${made.error}`);
    const folder = made.value.path;
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Courier", description: "Checks edited drafts on a real model.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Keep replies short." }, provenance: { createdWith: "open-bots qa wave4-real" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: "Courier" }));
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
    await withT3Script(t3(), (client) => client.writeFile(folder, "AGENTS.md", `# Courier\n\nKeep replies short. Send email with the Gmail connector tools.\n\n${OPEN_BOTS_RULES}\n`));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "Courier", model, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })), { create: true });
    if (!saved.ok) throw new Error(`state: ${saved.error}`);
    const granted = await control.applyGrants(slug, { version: 1, apps: [{ slug: "gmail", classes: ["read", "outbound"] }] });
    check("1: a Claude Bot with Gmail send granted (its connectors adapter in .mcp.json)", granted.ok && fs.existsSync(path.join(folder, ".mcp.json")), granted.ok ? undefined : granted.error);
    await control.ensureBotsProvider();
    await sleep(1500);
    if (dryRun) {
      say("dry run: stack 1 ready; stopping before the owner message (no model call)");
      return;
    }

    turns += 1;
    const pairLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!pairLink) throw new Error("no pairing link");
    const dock = "[data-testid=decision-dock] [data-testid=draft-card]";
    const reCenter: Step = { eval: `(() => { document.querySelector('[data-testid=decision-dock] [data-testid=draft-diff]')?.scrollIntoView({ block: "center" }); return 'noop'; })()` };
    const run = browse("1 edit and allow", pairLink, scratch, [
      { goto: `http://127.0.0.1:${ports.web}/bots/${slug}` },
      { waitFor: "[data-testid=composer-input]" },
      { sleep: 1500 },
      { type: ["[data-testid=composer-input]", ASK] },
      { sleep: 300 },
      { click: "[data-testid=composer-send]" },
      until(`document.body.innerText.includes(${JSON.stringify(ASK.slice(0, 40))})`, 15_000),
      until(`document.querySelector(${JSON.stringify(dock)})`, 240_000),
      { sleep: 1000 },
      read("card", `document.querySelector(${JSON.stringify(dock)})?.innerText ?? null`),
      ...editDockedDraft(EDITED, [...shot("real-edited-draft-1440"), ...phone([reCenter, { sleep: 300 }, ...shot("real-edited-draft-390")]), reCenter]),
      until("[...document.querySelectorAll('[data-row=outcome]')].some((row) => /as you edited it/.test(row.textContent))", 60_000),
      read("outcome", "[...document.querySelectorAll('[data-row=outcome]')].map((row) => row.textContent.replace(/\\s+/g, ' ').trim()).at(-1) ?? null"),
      until("!document.querySelector('[data-testid=composer-stop]')", 300_000),
      { sleep: 1500 },
      ...shot("real-edited-draft-sent-1440"),
    ]);
    const card = String(run.seen.get("card") ?? "");
    say(`  card: ${card.replace(/\s+/g, " ").slice(0, 300)}`);
    check("1: Claude's send showed as a draft card in the dock, to Lilet", /lilet\.park@northwind\.example|Lilet/i.test(card), card.slice(0, 300));
    const edited = run.cards[0];
    check("1: edited in place: the words added are highlighted", edited !== undefined && edited.added.length > 0 && edited.edited.startsWith("You edited this."), edited);
    check("1: the outcome line says it went as you edited it", /as you edited it/.test(String(run.seen.get("outcome") ?? "")), run.seen.get("outcome"));
    const done = await settle(t3, threadId, 0);
    check("1: the turn ended", done.status !== null, done.status);
    // The destination as the Bot wrote it: the send call's own input in the chat.
    const view = await withT3Script(t3(), (client) => client.thread(threadId));
    const call = view.items.find((item) => (item.toolName ?? "").endsWith("gmail_users_messages_send") && item.input);
    let original: Record<string, unknown> | null = null;
    try {
      original = call?.input ? (JSON.parse(call.input) as Record<string, unknown>) : null;
    } catch {
      original = null;
    }
    const hits = recorder.calls.filter((entry) => entry.path === "/send");
    const to = String(hits[0]?.body.to ?? "");
    const same = original && typeof original.to === "string" ? { to: original.to, ...(typeof original.subject === "string" ? { subject: original.subject } : {}) } : {};
    const once = editedOnce(recorder, "send", EDITED, same);
    check("1: the fake app got the EDITED text exactly once", once.ok, { detail: once.detail, original });
    check("1: …to the destination the Bot wrote (lilet.park@northwind.example, unchanged)", /lilet\.park@northwind\.example/i.test(to) && (original === null || original.to === undefined || original.to === hits[0]?.body.to), { to, original: original?.to ?? null });
    const reply = done.view.messages.filter((message) => message.role === "assistant").at(-1)?.text ?? "";
    say(`  reply: ${reply.slice(0, 300)}`);
  } finally {
    await recorder.close();
    release?.();
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
    if (values.keep) say(`kept ${scratch}`);
    else fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// ================================================================ 2. the event-triggered routine
const PROMPT = "Reply with one short sentence naming the issue title.";
const TITLE = "Search results flicker on Safari";
async function eventRun() {
  say("---- 2. an event routine on real Claude");
  const stack = await startEventsStack({ t3Port: Number(ports.t3), controlPort: Number(ports.control), webPort: Number(ports.web), withClaude: true, say, scratchRoot, env: host, prepare: copyTools });
  try {
    let cached: { token: string; at: number } | null = null;
    const t3: T3 = () => {
      if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(stack.openbots("token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
      return { url: stack.t3Url, token: cached.token };
    };
    const model = await claudeHaiku(stack.control, t3);
    if (model === null) {
      notReady = true;
      return;
    }
    say(`model: ${model.model}`);
    const bot = await stack.makeBot("scout", "Scout", { model });
    const saved = await stack.control.events.save(bot.slug, { title: "New issues", prompt: PROMPT, enabled: true, model, appId: stack.github.id, filter: { app: "github", repo: "o/r", kind: "issue", label: null } });
    if (!saved.ok) throw new Error(`routine: ${saved.error}`);
    const routineId = saved.value.routineId;
    const routineRow = async () => (await withT3Script(stack.t3(), (client) => client.listScheduledTasks)).find((routine) => routine.id === routineId);
    const first = await routineRow();
    check("2: a Supervised routine on events, on, in the Claude Bot's home chat", first?.schedule.type === "webhook" && first.enabled && first.runtimeMode === "approval-required" && first.threadId === bot.threadId, first);
    await stack.waitPrimed(bot.slug, routineId);
    const listed = await stack.control.events.list(bot.slug);
    check("2: the trigger recorded its cursor (primed)", listed.ok && listed.value.triggers.some((trigger) => trigger.routineId === routineId && trigger.primed), listed.ok ? listed.value.triggers : listed);
    if (dryRun) {
      say("dry run: stack 2 primed; stopping before the event (no model call)");
      return;
    }

    turns += 1;
    stack.fake.appendEvent("github", githubIssue({ number: 7, repo: "o/r", title: TITLE }));
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && ((await routineRow())?.runCount ?? 0) < 1) await sleep(500);
    check("2: the routine ran", (await routineRow())?.runCount === 1);
    const done = await settle(stack.t3, bot.threadId, 0);
    check("2: the run ended", done.status !== null, done.status);
    await sleep(9_000);
    check("2: ONCE (three more looks, no second run)", (await routineRow())?.runCount === 1);
    const posted = await stack.control.events.list(bot.slug);
    const trigger = posted.ok ? posted.value.triggers.find((entry) => entry.routineId === routineId) : undefined;
    check("2: the worker posted the event once, accepted", trigger?.posted.length === 1 && trigger.posted[0]!.status === 202 && trigger.posted[0]!.event === "github:issue:o/r#7", trigger ?? posted);
    const ledgerFile = path.join(stack.paths.controlDir, "limits", "ledger.json");
    let runs: Array<{ routineId: string; trigger: string }> = [];
    const ledgerDeadline = Date.now() + 90_000;
    while (Date.now() < ledgerDeadline) {
      if (fs.existsSync(ledgerFile)) runs = ((JSON.parse(fs.readFileSync(ledgerFile, "utf8")) as { bots: Record<string, { runs: Array<{ routineId: string; trigger: string }> }> }).bots[bot.slug]?.runs ?? []).filter((run) => run.routineId === routineId);
      if (runs.length >= 1) break;
      await sleep(2000);
    }
    check("2: the limits ledger has ONE run of the routine, a webhook fire", runs.length === 1 && runs[0]!.trigger === "webhook", runs);
    const reply = done.view.messages.filter((message) => message.role === "assistant").at(-1)?.text ?? "";
    say(`  reply: ${reply.slice(0, 300)}`);
    check("2: the reply in the chat names the issue title", reply.toLowerCase().includes(TITLE.toLowerCase()) || /search results flicker/i.test(reply), reply);
    const chatPath = `${stack.web}/bots/${bot.slug}`;
    const seen = browse("2 the run in the chat", stack.pairLink(), stack.scratch, [
      { goto: chatPath },
      { waitFor: "[data-testid=main-pane]" },
      until(`document.querySelector("[data-testid=main-pane]")?.innerText.includes(${JSON.stringify(TITLE)})`, 40_000),
      { sleep: 1500 },
      read("chat", `document.querySelector("[data-testid=main-pane]")?.innerText ?? ""`),
      ...shot("real-event-run-1440"),
      ...phone([...shot("real-event-run-390")]),
    ]);
    const chat = String(seen.seen.get("chat") ?? "");
    // A routine's run shows as its run row (the event stays inside the run, in T3's framing), then the reply.
    check("2: the chat shows the routine's run and the reply naming the event", chat.includes("When something happens") && chat.includes(TITLE), chat.slice(-800));
  } finally {
    await stack.stop({ keep: values.keep === true });
  }
}

try {
  await editedDraft();
  if (!notReady) {
    if (!(await portsFree())) throw new Error(`the first stack still answers on :${ports.t3}/:${ports.control}/:${ports.web}`);
    await eventRun();
  }
  const passed = results.every((result) => result.ok);
  exit = !passed ? 1 : notReady || dryRun ? 2 : 0;
} catch (error) {
  exit = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
}
if (dryRun && exit === 2) say("dry run: no model call made");
const failures = results.filter((result) => !result.ok).length;
say(`\n${results.length - failures}/${results.length} checks passed`);
say(`summary: ${JSON.stringify({ turns, failures, exit, shots: dryRun ? null : shotsDir })}`);
process.exit(exit);
