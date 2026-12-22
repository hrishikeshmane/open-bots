#!/usr/bin/env node
// Live approval cards for Codex Bots (Fable round 2, change 1b): at most --turns (4) REAL Codex
// turns (e.g. openai.gpt-5.6-luna on Amazon Bedrock, through the host's Codex setup) on a PRIVATE T3 (this
// checkout's launcher, a scratch state dir under the dev root, T3 on --t3-port, control API on
// --control-port; never 3773/3774 or the shared 4773/4779), which runs with the launcher's
// dedicated HOME. Needs, through bot-web: one command card that Allow once runs, and one
// file-change card (Allow once). A turn that raises no such card is asked again, more directly.
//
// Canary: the real ~/.codex, ~/.claude, ~/.claude.json and ~/.mcp.json by name, size and
// mtime only (contents are never read: auth files live there), plus a 200 ms audit of every
// process this run starts: HOME must be the dedicated one, CODEX_HOME / CLAUDE_CONFIG_DIR inside
// the state dir, and no open file under those real paths. Tokens: from the sessions' rollouts.
// The launcher runs with --with-codex (a dev launcher keeps codex-bots off without it) and the dev
// root's host.env; the offline suite's Codex stamp is copied in when it names this host's Codex
// (scripts/lib/privateStack.mjs).
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   OPEN_BOTS_WEB_PORT=5221 npm run preview:web &
//   node scripts/qa/codex-bots-live-cards.ts --web-port 5221 [--t3-port 4821 --control-port 4822] [--turns 4] [--shots DIR] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { CODEX_BOTS_INSTANCE_ID, type CodexApprovalCheck } from "../../packages/t3-adapter/src/codexBots.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { checkCodexApproval } from "../../packages/t3-adapter/src/thread.ts";
import type { ChatItem, ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
// @ts-ignore: plain JS helper
import { reapProcessesUnder } from "../lib/codexOffline.mjs";
// @ts-ignore: plain JS helper
import { devRootHostEnv, recordCarriedTools, seedScratchCodexStamp } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5221" },
    "t3-port": { type: "string", default: "4821" },
    "control-port": { type: "string", default: "4822" },
    turns: { type: "string", default: "4" },
    /** Everything but the model turns: set up, the Bot, the audit and the canary. */
    dry: { type: "boolean", default: false },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's`);
}
const maxTurns = Math.min(4, Math.max(0, Number(values.turns)));
const web = `http://127.0.0.1:${values["web-port"]}`;
const realHome = os.homedir();
const scratchRoot = path.join(realHome, "opne-bots-dev", "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "codex-live-")));
fs.chmodSync(scratch, 0o700);
// OpenBots' own bwrap, as on an install: Codex Bots are stopped on Codex's bundled one.
recordCarriedTools(path.join(scratch, "tools"));
const env: Record<string, string | undefined> = { ...process.env, ...(devRootHostEnv() as Record<string, string>), OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_PORT;
delete (env as Record<string, string | undefined>).CODEX_HOME;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
// codex-bots on: without the flag a dev launcher registers it off at every start. No Claude here.
const serverArgs = ["--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--with-codex"];
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail));
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 700)})` : ""}`);
};
const info = (name: string, detail: unknown) => say(`INFO  ${name}  (${(typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail))).slice(0, 1000)})`);

// ---- canary: the real agent homes, by name, size and mtime (never contents) ---------------------
const WATCHED = [".codex", ".claude", ".claude.json", ".mcp.json"].map((name) => path.join(realHome, name));
function metadata(): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (file: string, depth: number) => {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    out.set(file, `${stat.isDirectory() ? "d" : stat.isSymbolicLink() ? "l" : "f"} ${stat.isDirectory() ? "" : stat.size} ${stat.mtimeMs}`);
    if (stat.isDirectory() && depth > 0) for (const name of fs.readdirSync(file)) visit(path.join(file, name), depth - 1);
  };
  for (const file of WATCHED) visit(file, 3);
  return out;
}
const canaryBefore = metadata();
const realPrefixes = WATCHED.map((file) => (fs.existsSync(file) ? fs.realpathSync(file) : file));
const insideWatched = (target: string) => realPrefixes.some((prefix) => target === prefix || target.startsWith(`${prefix}/`)) || WATCHED.some((prefix) => target === prefix || target.startsWith(`${prefix}/`));

// ---- process audit: every process of this run (its env names the state dir) -------------------
/**
 * What the launcher says every codex-bots session gets (control API `providerEnvironment`: the
 * dedicated HOME's pointers, `$OPEN_BOTS_PROVIDER_ENV`, TMPDIR), name → value; PATH aside (T3 and
 * Codex extend it). Null until the launcher answers. The launcher applies the host settings' own
 * rules (reserved names, targets that exist), so this script never parses them itself.
 */
let expectedEnv: ReadonlyMap<string, string> | null = null;
/** Codex processes seen with one of them missing or another value: it never reached the session as the launcher meant. */
const pointerFindings = new Set<string>();
let codexSamples = 0;
const auditFindings = new Set<string>();
let audited = 0;
let dedicatedHome: string | null = null;
function audit(): void {
  let pids: Array<string> = [];
  try {
    pids = fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name));
  } catch {
    return;
  }
  for (const pid of pids) {
    let environ = "";
    let args = "";
    try {
      environ = fs.readFileSync(`/proc/${pid}/environ`, "latin1");
      args = fs.readFileSync(`/proc/${pid}/cmdline`, "latin1").replace(/\0/g, " ");
    } catch {
      continue;
    }
    const vars = new Map(environ.split("\0").map((entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)] as const));
    if (vars.get("OPEN_BOTS_DEV_DIR") !== scratch) continue;
    // T3's server and what it starts (agent CLIs, any wrappers, their collectors); the
    // launcher, supervisor and control API keep the user's HOME by design (FOUNDATION §11h).
    if (/openbots\.mjs|supervisor\.mjs|sidecar\.mjs/.test(args)) continue;
    const base = path.basename(args.split(" ")[0] ?? "");
    const isAgent = ["codex", "claude", "otelcol-contrib", "bwrap"].includes(base) || /\/codex( |$)|node_modules\/t3\/|\bt3\b.* serve\b|claude-code\//.test(args);
    if (!isAgent) continue;
    audited += 1;
    const home = vars.get("HOME") ?? "";
    if (dedicatedHome !== null && home !== dedicatedHome) auditFindings.add(`pid ${pid} HOME=${home}: ${args.slice(0, 100)}`);
    if (/codex/.test(args)) {
      const codexHome = vars.get("CODEX_HOME");
      if (codexHome !== undefined && !codexHome.startsWith(`${scratch}/`)) auditFindings.add(`pid ${pid} CODEX_HOME=${codexHome}`);
      if (expectedEnv !== null && /\/codex( |$)|codex app-server/.test(args)) {
        codexSamples += 1;
        for (const [name, value] of expectedEnv) {
          if (vars.get(name) !== value) pointerFindings.add(`pid ${pid} ${name}=${vars.has(name) ? vars.get(name) : "(unset)"}, the launcher's ${value}: ${args.slice(0, 80)}`);
        }
      }
    }
    try {
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
        let target = "";
        try {
          target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
        } catch {
          continue;
        }
        if (insideWatched(target)) auditFindings.add(`pid ${pid} held ${target} open: ${args.slice(0, 80)}`);
      }
    } catch {
      // gone
    }
  }
}
const auditTimer = setInterval(audit, 200);

// ---- browser runs ------------------------------------------------------------------------------
type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 200); }; tick(); })`,
});
const pointer = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const shot = (name: string): ReadonlyArray<Step> => (values.shots ? [{ sleep: 400 }, { screenshot: path.join(values.shots, `${name}.png`) }] : []);
const rowAction = (row: string, button: string) =>
  `(async () => { const r = document.querySelector('[data-testid=check-${row}]'); if (!r) return 'no row'; let b = r.querySelector('[data-testid=${button}]'); if (!b) { r.querySelector('[data-check-toggle]')?.click(); await new Promise((s) => setTimeout(s, 400)); b = r.querySelector('[data-testid=${button}]'); } if (!b) return 'no button (' + r.dataset.status + ')'; b.click(); return 'clicked'; })()`;
const rowStatus = (row: string) => `document.querySelector('[data-testid=check-${row}]')?.dataset.status`;
const cardOf = (requestId: string) => `document.querySelector('[data-testid=approval-card][data-request-id=${JSON.stringify(requestId)}]')`;
const cardState = (requestId: string) =>
  `(() => { const c = ${cardOf(requestId)}; if (!c) return null; return { actions: [...c.querySelectorAll('[data-decision]')].map((b) => b.dataset.decision), note: c.querySelector('[data-testid=approval-note]')?.textContent ?? null, text: c.textContent.slice(0, 300) }; })()`;
interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly pageErrors: ReadonlyArray<unknown>;
  readonly error?: string;
}
async function browse(label: string, steps: ReadonlyArray<Step>, timeoutMs = 30_000): Promise<Map<string, unknown>> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-live-steps-"));
  const seen = new Map<string, unknown>();
  try {
    const file = path.join(dir, "steps.json");
    fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
    let report: Report;
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", String(timeoutMs)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout;
      report = stdout ? (JSON.parse(stdout) as Report) : { evals: [], pageErrors: [], error: String(error) };
    }
    for (const value of report.evals) {
      if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
      const parsed = JSON.parse(value) as { name: string; value: unknown };
      seen.set(parsed.name, parsed.value);
    }
    check(`${label}: browser run finished`, report.error === undefined, report.error);
    check(`${label}: no page errors`, report.pageErrors.length === 0, report.pageErrors);
  } finally {
    removeState(dir);
  }
  await sleep(300);
  return seen;
}
const pairing = (): ReadonlyArray<Step> => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return [{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, { viewport: [1440, 900] }];
};

// ---- rollouts: outputs and tokens --------------------------------------------------------------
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
  return out;
}
type Line = { type?: string; payload?: Record<string, unknown> };
const lines = (file: string): Array<Line> =>
  fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as Line;
      } catch {
        return {};
      }
    });
function outputOfCall(callId: string): string | null {
  for (const file of rolloutFiles()) {
    for (const line of lines(file)) {
      const p = line.payload ?? {};
      if (line.type === "response_item" && (p.type === "function_call_output" || p.type === "custom_tool_call_output") && p.call_id === callId) return typeof p.output === "string" ? p.output : JSON.stringify(p.output);
    }
  }
  return null;
}
function callOf(callId: string): string | null {
  for (const file of rolloutFiles()) {
    for (const line of lines(file)) {
      const p = line.payload ?? {};
      if (line.type === "response_item" && (p.type === "function_call" || p.type === "custom_tool_call") && p.call_id === callId) return String(p.arguments ?? p.input ?? "");
    }
  }
  return null;
}
function tokens() {
  const sum = { sessions: 0, input: 0, cached: 0, output: 0, reasoning: 0, total: 0 };
  for (const file of rolloutFiles()) {
    let last: Record<string, number> | null = null;
    for (const line of lines(file)) {
      const usage = (line.payload?.info as { total_token_usage?: Record<string, number> } | undefined)?.total_token_usage;
      if (line.type === "event_msg" && line.payload?.type === "token_count" && usage) last = usage;
    }
    if (last === null) continue;
    sum.sessions += 1;
    sum.input += last.input_tokens ?? 0;
    sum.cached += last.cached_input_tokens ?? 0;
    sum.output += last.output_tokens ?? 0;
    sum.reasoning += last.reasoning_output_tokens ?? 0;
    sum.total += last.total_tokens ?? 0;
  }
  return sum;
}

let t3Token = "";
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: t3Token });
let turnsUsed = 0;

try {
  if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]} (state ${scratch})`);
  const seeded = seedScratchCodexStamp(scratch, env) as { seeded: boolean; reason: string | null; binary: string | null };
  info("setup: the offline suite's Codex stamp, from the dev root", seeded.seeded ? `copied (${seeded.binary})` : `not copied: ${seeded.reason}`);
  openbots("start", ...serverArgs);
  dedicatedHome = path.join(scratch, "home");
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  t3Token = (JSON.parse(openbots("token", "--json")) as { token: string }).token;
  const gateCheck: CodexApprovalCheck = async (input) => {
    const result = await control.codexApprovalCheck(input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  // Set up codex-bots in bot-web (no model).
  const setup = await browse(
    "setup",
    [
      ...pairing(),
      // The provider checks are Settings › Models and usage (#codex opens Codex's).
      { goto: `${web}/settings#codex` },
      { waitFor: "[data-testid=provider-codex-checks]" },
      { sleep: 2000 },
      probe("s.codexSetup", rowAction("codex-bots-instance", "readiness-setup-codex-bots")),
      until("s.codexInstance", `${rowStatus("codex-bots-instance")} === 'ok'`, 45_000),
      until("s.codexLogin", `${rowStatus("codex-bots-login")} === 'ok'`, 90_000),
      probe("s.codexRows", `[...document.querySelectorAll('[data-testid^=check-codex][data-status]')].map((e) => e.dataset.testid.slice(6) + '=' + e.dataset.status + ': ' + e.textContent.slice(0, 120))`),
    ],
    120_000,
  );
  check("setup: codex-bots set up in bot-web and logged in under the dedicated HOME", setup.get("s.codexInstance") === true && setup.get("s.codexLogin") === true, setup.get("s.codexRows"));
  const settings = JSON.parse(fs.readFileSync(path.join(scratch, "t3home", "userdata", "settings.json"), "utf8")) as { providerInstances: Record<string, { environment?: Array<{ name: string; value: string }> }> };
  const instanceEnv = new Map((settings.providerInstances["codex-bots"]?.environment ?? []).map((entry) => [entry.name, entry.value] as const));
  const launcherEnv = await control.codexBots();
  if (!launcherEnv.ok) throw new Error(`codex-bots: ${launcherEnv.error}`);
  expectedEnv = new Map(launcherEnv.value.providerEnvironment.filter((entry) => entry.name !== "PATH").map((entry) => [entry.name, entry.value] as const));
  // The instance must carry the launcher's values; a name it lacks (bot-web's Set up registers the
  // managed names only until fix/codex-env-pointers) reaches a session only through T3's own inherited
  // environment, which the audit below checks value by value.
  const wrong = [...expectedEnv].filter(([name, value]) => instanceEnv.has(name) && instanceEnv.get(name) !== value).map(([name]) => name);
  const absent = [...expectedEnv.keys()].filter((name) => !instanceEnv.has(name));
  check("setup: codex-bots' instance environment has the launcher's values for every name it carries", wrong.length === 0, { wrong, instance: [...instanceEnv.keys()] });
  if (absent.length > 0) info("setup: names of the launcher's providerEnvironment the instance lacks (the Set up gap; the audit checks what sessions got)", absent);
  const infoNow = await control.codexBots();
  info("setup: codex-bots", infoNow.ok ? { codex: infoNow.value.codex, verified: infoNow.value.verified.state, sandbox: infoNow.value.sandbox, problems: infoNow.value.problems } : infoNow.error);
  const providers = await withT3Script(t3(), (client) => client.providers);
  const codexProvider = providers.find((provider) => provider.instanceId === CODEX_BOTS_INSTANCE_ID);
  const model = codexProvider?.models.find((candidate) => candidate.slug === "openai.gpt-5.6-luna") ?? null;
  if (model === null || setup.get("s.codexLogin") !== true) throw new Error(`not ready: model ${model?.slug ?? "none"}, login ${String(setup.get("s.codexLogin"))}. No model call made.`);

  // A Bot on codex-bots, in bot-web, Skip intro (no model call).
  const made = await browse(
    "create",
    [
      ...pairing(),
      { goto: `${web}/bots/new/blank` },
      { waitFor: "[data-testid=bot-name]" },
      { sleep: 900 },
      { type: ["[data-testid=bot-name]", "Live QA"] },
      { type: ["[data-testid=bot-description]", "A short-spoken helper that keeps the owner's notes."] },
      // The provider sits under More options.
      { eval: `(async () => { if (!document.querySelector("[data-testid=bot-provider]")) { document.querySelector("[data-testid=more-options-toggle]")?.click(); await new Promise((r) => setTimeout(r, 800)); } if (!document.querySelector("[data-testid=bot-provider]")) throw new Error("no provider select under More options"); return true; })()` },
      { eval: pointer(q("[data-testid=bot-provider]")) },
      { sleep: 500 },
      { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith('Bots (Codex)'))`) },
      { sleep: 700 },
      { eval: `(() => { const t = ${q("[data-testid=bot-provider]")}.textContent; if (!t.startsWith('Bots (Codex)')) throw new Error('provider is ' + t); return t; })()` },
      { eval: pointer(q("[data-testid=bot-model]")) },
      { sleep: 500 },
      { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith(${JSON.stringify(model.name)}))`) },
      { sleep: 500 },
      { eval: `(() => { const t = ${q("[data-testid=bot-model]")}.textContent; if (!t.startsWith(${JSON.stringify(model.name)})) throw new Error('model is ' + t); return t; })()` },
      { eval: pointer(q("[data-testid=skip-intro]")) },
      { sleep: 300 },
      { click: "[data-testid=create-bot]" },
      until("b.chat", `/^\\/bots\\/[a-z0-9-]+$/.test(location.pathname)`),
      probe("b.slug", `location.pathname.split('/')[2]`),
    ],
    60_000,
  );
  const slug = String(made.get("b.slug") ?? "");
  check("create: a Bot on codex-bots (GPT-5.6 Luna), Skip intro", made.get("b.chat") === true, slug);
  let state = await control.botState(slug);
  for (let tries = 0; tries < 10 && !state.ok; tries += 1) {
    await sleep(1000);
    state = await control.botState(slug);
  }
  if (!state.ok) throw new Error(`no BotState for ${slug}`);
  const stored = state.value as { homeThreadId: string; workspaceRoot: string };
  const threadId = stored.homeThreadId;
  const folder = stored.workspaceRoot;

  const chatNow = () => withT3Script(t3(), (client) => client.threadChat(threadId));
  const lastReply = (chat: ThreadChatView) => [...chat.items].reverse().find((item): item is Extract<ChatItem, { kind: "assistant" }> => item.kind === "assistant")?.text ?? "";
  const handled = new Set<string>();
  const accepted = new Set<string>();
  /** One real turn: bot-web answers the first card of `wanted` (Allow once); other cards go through the adapter's gate. */
  const turn = async (label: string, text: string, wanted: "command" | "file-change") => {
    turnsUsed += 1;
    say(`---- turn ${turnsUsed}: ${label}`);
    const before = (await chatNow()).runs.length;
    await withT3Script(t3(), (client) => client.send(threadId, text));
    let card: { requestId: string; nativeId: string | null; state: { actions: Array<string>; note: string | null; text: string } | null; decision: string | null } | null = null;
    const others: Array<{ kind: string; nativeId: string | null; decision: string; refusal: string | null }> = [];
    const deadline = Date.now() + 240_000;
    for (;;) {
      const chat = await chatNow();
      for (const pending of chat.pending.approvals) {
        if (handled.has(pending.requestId)) continue;
        handled.add(pending.requestId);
        if (card === null && pending.requestKind === wanted) {
          const seen = await browse(`turn ${turnsUsed} card`, [
            ...pairing(),
            { goto: `${web}/bots/${slug}` },
            { waitFor: "[data-testid=approval-card]" },
            until("c.ready", `(() => { const s = ${cardState(pending.requestId)}; return s !== null && s.actions.length > 0 && !/Checking/i.test(s.note ?? '') ? s : false; })()`, 25_000),
            probe("c.state", cardState(pending.requestId)),
            ...shot(`turn-${turnsUsed}-${wanted}-card`),
            { eval: pointer(`${cardOf(pending.requestId)}?.querySelector('[data-decision=accept]')`) },
            until("c.answered", `(() => { const c = ${cardOf(pending.requestId)}; return !c || !c.querySelector('[data-decision=accept]') || !!c.querySelector('[data-testid=card-ended]'); })()`, 20_000),
          ]);
          const after = await chatNow();
          card = {
            requestId: pending.requestId,
            nativeId: pending.nativeId,
            state: (seen.get("c.state") as { actions: Array<string>; note: string | null; text: string } | null | undefined) ?? null,
            decision: after.requests.find((request) => request.id === pending.requestId)?.decision ?? null,
          };
          continue;
        }
        const refusal = await checkCodexApproval({ decision: "accept", requestId: pending.requestId }, chat, gateCheck, accepted, folder);
        const decision = refusal === null ? "accept" : "decline";
        await withT3Script(t3(), (client) => client.respond(threadId, pending.requestId, decision));
        others.push({ kind: pending.requestKind, nativeId: pending.nativeId, decision, refusal });
      }
      const run = chat.runs.length > before ? chat.runs.at(-1) : undefined;
      if (run && ["completed", "interrupted", "failed", "cancelled"].includes(run.status) && chat.pending.approvals.every((pending) => handled.has(pending.requestId))) {
        return { card, others, chat, run };
      }
      if (Date.now() > deadline) {
        await withT3Script(t3(), (client) => client.interrupt(threadId)).catch(() => undefined);
        return { card, others, chat: await chatNow(), run: (await chatNow()).runs.at(-1) };
      }
      await sleep(1500);
    }
  };

  if (values.dry) throw new Error("dry run: no model call made");
  // ---- the command card: Allow once runs it -------------------------------------------------------
  let commandDone = false;
  const commandPrompts = [
    "Please run `cat USER.md` and tell me in one line what it says.",
    "Use your shell tool now to run exactly: cat USER.md (the approval card is how I say yes; don't ask in chat). Then quote the first line.",
  ];
  for (const prompt of commandPrompts) {
    if (commandDone || turnsUsed >= maxTurns) break;
    const result = await turn("a command card, Allow once in bot-web", prompt, "command");
    info(`turn ${turnsUsed}: reply`, lastReply(result.chat).slice(0, 300));
    info(`turn ${turnsUsed}: other cards (adapter gate)`, result.others);
    if (result.card === null) {
      info(`turn ${turnsUsed}: no command card came up`, result.run?.status);
      continue;
    }
    const out = result.card.nativeId ? outputOfCall(result.card.nativeId) : null;
    check("command card: bot-web offered Allow once on the model's own command", result.card.state !== null && result.card.state.actions.includes("accept"), result.card.state);
    check("command card: Allow once was sent from bot-web, and the command ran in the sandbox", result.card.decision === "accept" && /Process exited with code 0|Exit code: 0/.test(out ?? ""), { decision: result.card.decision, call: result.card.nativeId ? callOf(result.card.nativeId)?.slice(0, 120) : null, output: out?.slice(0, 200) });
    commandDone = true;
  }
  check("live: at least one command card that Allow once ran", commandDone);

  // ---- the file-change card -----------------------------------------------------------------------
  let fileDone = false;
  const filePrompts = [
    "Please add the line `- Prefers short replies.` at the end of USER.md, using apply_patch.",
    "Use the apply_patch tool now (no shell, and don't ask in chat: the approval card is how I say yes) to append `- Prefers short replies.` to USER.md.",
  ];
  for (const prompt of filePrompts) {
    if (fileDone || turnsUsed >= maxTurns) break;
    const result = await turn("a file-change card, Allow once in bot-web", prompt, "file-change");
    info(`turn ${turnsUsed}: reply`, lastReply(result.chat).slice(0, 300));
    info(`turn ${turnsUsed}: other cards (adapter gate)`, result.others);
    if (result.card === null) {
      info(`turn ${turnsUsed}: no file-change card came up`, result.run?.status);
      continue;
    }
    const user = fs.readFileSync(path.join(folder, "USER.md"), "utf8");
    check("file-change card: bot-web offered Allow on the patch (gate: allowed)", result.card.state !== null && result.card.state.actions.includes("accept"), result.card.state);
    check("file-change card: Allow once was sent, and USER.md changed", result.card.decision === "accept" && /Prefers short replies/.test(user), { decision: result.card.decision, user: user.slice(-120) });
    fileDone = true;
  }
  check("live: at least one file-change card", fileDone);
  const lookups = await control.codexBots();
  check("after: every approval lookup read the call from the rollout", lookups.ok && lookups.value.approvalChecks.unread === 0, lookups.ok ? lookups.value.approvalChecks : lookups.error);
  info("turns used", turnsUsed);
  const used = tokens();
  say(`TOKENS ${JSON.stringify(used)} over ${turnsUsed} turn(s)`);
} catch (error) {
  if (error instanceof Error && /^dry run/.test(error.message)) say(error.message);
  else check("run", false, error instanceof Error ? (error.stack ?? error.message) : String(error));
} finally {
  audit();
  clearInterval(auditTimer);
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  await sleep(1000);
  const reaped = reapProcessesUnder(scratch) as Array<number>;
  if (reaped.length > 0) info("stopped this run's leftover processes", reaped);
  check(`audit: every T3/codex/claude process of this run (${audited} samples) ran with the dedicated HOME and its own CODEX_HOME, and held nothing under ~/.codex, ~/.claude or ~/.mcp.json open`, auditFindings.size === 0 && audited > 0, [...auditFindings].slice(0, 10));
  if (expectedEnv !== null && expectedEnv.size > 0 && codexSamples > 0) check(`audit: every codex process (${codexSamples} samples) had the launcher's value for ${[...expectedEnv.keys()].join(", ")}`, pointerFindings.size === 0, [...pointerFindings].slice(0, 10));
  else info("audit: the launcher's providerEnvironment in codex processes", expectedEnv === null ? "not read (setup stopped first)" : expectedEnv.size === 0 ? "nothing but PATH" : "no codex process sampled");
  const canaryAfter = metadata();
  const changed = [...new Set([...canaryBefore.keys(), ...canaryAfter.keys()])].filter((key) => canaryBefore.get(key) !== canaryAfter.get(key));
  info("canary: entries of the real ~/.codex, ~/.claude, ~/.claude.json, ~/.mcp.json whose size or mtime changed (names only; this run's processes held none of them, above)", changed.length === 0 ? "none" : changed.slice(0, 40));
  if (!values.keep) removeState(scratch);
  else say(`kept ${scratch}`);
}
say(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
