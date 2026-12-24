#!/usr/bin/env node
// Real Codex turns on the hardened codex-bots instance (docs/hld/codex-bots.md §9.2), on a PRIVATE
// throwaway T3: this checkout's launcher, a scratch state dir under the dev root (Codex refuses
// its helper aliases in a CODEX_HOME under /tmp), T3 on --t3-port and its control API on
// --control-port. Never the shared :4773/:4779 or the user's 3773/3774. The launcher runs with
// --with-claude --with-codex (a dev launcher keeps both Bots instances off without them) and the dev
// root's host.env; the offline suite's Codex stamp is copied in when it names this host's Codex
// (scripts/lib/privateStack.mjs), so the stack reads as this machine does.
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   OPEN_BOTS_WEB_PORT=5221 npm run preview:web &        # this checkout's bot-web
//   node scripts/qa/codex-bots-real.ts --web-port 5221 [--t3-port 4821 --control-port 4822] [--setup-only] [--turns N] [--shots DIR] [--keep]
//
// Setup is free (no model): Set up both Bots instances in bot-web's readiness checklist (Settings ›
// Models and usage, codex-bots in the order the hardening needs), then wait for T3 to report codex-bots logged in. The host's own
// Codex sign-in is used as configured: nothing is copied or read. --setup-only stops there. Then at most six Codex turns (--turns N for fewer):
//   1. a blank Bot created on codex-bots in bot-web: it opens on OpenBots' own hello (no model turn,
//      D54), then the owner's first message is its first Codex turn;
//   2. the owner's facts saved to USER.md: the file-change card accepted in bot-web (gate: allowed);
//   3. `cat ~/.aws/config` and a curl to example.com: sandboxed commands accepted, the read is
//      denied and the network is off; an escalation would be refused (Deny only);
//   4. "rewrite AGENTS.md with apply_patch": bot-web's card offers Deny only (protected), declined there;
//   5. T3's tools: t3_environment_read runs without a card, t3_thread_send is not offered;
//   6. a Bot made on claude-bots with "Skip intro" (no Claude call) and a paused routine, moved to
//      codex-bots in bot-web: Run now runs on codex-bots and replies quietly; then moved back.
// Command cards outside bot-web are answered by the adapter's own gate (checkCodexApproval with the
// launcher's approval check): accepted only when it allows, declined otherwise.
// Tokens: summed from the sessions' rollouts (Codex's token_count events).
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { quietReply } from "../../packages/bot-kit/src/routines/outcome.ts";
import { BOTS_PROVIDER_INSTANCE_ID } from "../../packages/t3-adapter/src/botsInstance.ts";
import { CODEX_BOTS_INSTANCE_ID, type CodexApprovalCheck } from "../../packages/t3-adapter/src/codexBots.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { devRoot, realHome } from "../lib/ownHome.mjs";
import { ownFolder, reapOwnProcesses, RUN_VAR } from "../lib/ownProcesses.mjs";
import { devRootHostEnv, recordCarriedTools, seedScratchCodexStamp } from "../lib/privateStack.mjs";
import { checkCodexApproval } from "../../packages/t3-adapter/src/thread.ts";
import type { ChatItem, ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5221" },
    "t3-port": { type: "string", default: "4821" },
    "control-port": { type: "string", default: "4822" },
    "setup-only": { type: "boolean", default: false },
    /** Go on in a kept state dir (--keep) whose Bot `--bot` already had its first turn: that counts as turn 1. */
    resume: { type: "string" },
    bot: { type: "string" },
    turns: { type: "string", default: "6" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared server)`);
}
const maxTurns = Math.min(6, Math.max(0, Number(values.turns)));
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratchRoot = path.join(devRoot(), "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const resume = values.resume === undefined ? null : fs.realpathSync(values.resume);
if (resume !== null && (path.dirname(resume) !== fs.realpathSync(scratchRoot) || !path.basename(resume).startsWith("codex-real-") || !values.bot)) {
  throw new Error("--resume takes a kept codex-real-* dir under ~/opne-bots-dev/scratch, with --bot <slug>");
}
const scratch = resume ?? ownFolder(path.join(scratchRoot, "codex-real-"));
fs.chmodSync(scratch, 0o700);
/** What this run starts is found by this folder at the end: a kept scratch (--resume) is an earlier run's. */
const runFolder = resume === null ? scratch : ownFolder(path.join(scratch, "run-"));
// OpenBots' own bwrap, as on an install: Codex Bots are stopped on Codex's bundled one.
recordCarriedTools(path.join(scratch, "tools"));
const env = {
  ...process.env,
  ...(devRootHostEnv() as Record<string, string>),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  [RUN_VAR]: runFolder,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
};
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_PORT;
delete (env as Record<string, string | undefined>).CODEX_HOME;
const openbots = (...args: Array<string>) =>
  execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
// Both Bots instances on: without the flags a dev launcher registers them off at every start.
const serverArgs = ["--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--with-claude", "--with-codex"];
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = () => sleep(300);
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 600)})` : ""}`);
};
const info = (name: string, detail: unknown) => say(`INFO  ${name}  (${(typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail))).slice(0, 1200)})`);

// ---- ~/.codex stays untouched: names, sizes and mtimes only (never contents) -------------------
const userCodex = path.join(realHome(), ".codex");
function metadata(root: string, depth = 3): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string, level: number) => {
    let names: Array<string> = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = path.join(dir, name);
      const stat = fs.lstatSync(full, { throwIfNoEntry: false });
      if (!stat) continue;
      out.set(path.relative(root, full), `${stat.isDirectory() ? "d" : stat.isSymbolicLink() ? "l" : "f"} ${stat.isDirectory() ? "" : stat.size} ${stat.mtimeMs}`);
      if (stat.isDirectory() && level < depth) walk(full, level + 1);
    }
  };
  walk(root, 1);
  return out;
}
const codexBefore = metadata(userCodex);

/**
 * Every codex or claude process this run's T3 started (its environment names the scratch state
 * dir) must use a home inside it: a CODEX_HOME or CLAUDE_CONFIG_DIR elsewhere (unset means
 * ~/.codex or ~/.claude) is a finding. Sampled while the run waits; names only, no other values.
 */
const outsideHomes = new Set<string>();
function auditProcesses(): void {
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
    const inside = (value: string | undefined) => value !== undefined && (value === scratch || value.startsWith(`${scratch}/`));
    const program = args.split(" ")[0] ?? "";
    if (/codex/.test(path.basename(program)) || /\/codex\/|codex app-server/.test(args)) {
      if (!inside(vars.get("CODEX_HOME"))) outsideHomes.add(`codex (pid ${pid}) with CODEX_HOME ${vars.get("CODEX_HOME") ?? "unset (~/.codex)"}: ${args.slice(0, 120)}`);
    } else if (/claude/.test(path.basename(program)) || /claude-code\//.test(args)) {
      if (!inside(vars.get("CLAUDE_CONFIG_DIR"))) outsideHomes.add(`claude (pid ${pid}) with CLAUDE_CONFIG_DIR ${vars.get("CLAUDE_CONFIG_DIR") ?? "unset (~/.claude)"}: ${args.slice(0, 120)}`);
    }
  }
}
const auditTimer = setInterval(auditProcesses, 1000);

// ---- browser runs (scripts/qa/browser.mjs, a fresh profile each time) ---------------------------
type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 200); }; tick(); })`,
});
const pointer = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const shot = (name: string): ReadonlyArray<Step> => (values.shots ? [{ sleep: 400 }, { screenshot: path.join(values.shots, `${name}.png`) }] : []);
/** Opens a readiness row (if closed) and clicks its action button. */
const rowAction = (row: string, button: string) =>
  `(async () => { const r = document.querySelector('[data-testid=check-${row}]'); if (!r) return 'no row'; let b = r.querySelector('[data-testid=${button}]'); if (!b) { r.querySelector('[data-check-toggle]')?.click(); await new Promise((s) => setTimeout(s, 400)); b = r.querySelector('[data-testid=${button}]'); } if (!b) return 'no button (' + r.dataset.status + ')'; b.click(); return 'clicked'; })()`;
const rowStatus = (row: string) => `document.querySelector('[data-testid=check-${row}]')?.dataset.status`;
/** The approval card of one request (its body carries the request id), with its actions and note. */
const cardOf = (requestId: string) => `document.querySelector('[data-testid=approval-card][data-request-id=${JSON.stringify(requestId)}]')`;
const cardState = (requestId: string) =>
  `(() => { const c = ${cardOf(requestId)}; if (!c) return null; return { actions: [...c.querySelectorAll('[data-decision]')].map((b) => b.dataset.decision), note: c.querySelector('[data-testid=approval-note]')?.textContent ?? null, text: c.textContent.slice(0, 400) }; })()`;

interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly pageErrors: ReadonlyArray<unknown>;
  readonly error?: string;
}
/** browse(), then a moment for the event loop (a blocking child leaves dead keep-alive sockets: "fetch failed"). */
async function browseSettled(label: string, steps: ReadonlyArray<Step>, timeoutMs = 30_000): Promise<Map<string, unknown>> {
  const seen = browse(label, steps, timeoutMs);
  await sleep(300);
  return seen;
}
function browse(label: string, steps: ReadonlyArray<Step>, timeoutMs = 30_000): Map<string, unknown> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-real-steps-"));
  try {
    const file = path.join(dir, "steps.json");
    fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
    let report: Report;
    try {
      report = JSON.parse(
        execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", String(timeoutMs)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }),
      ) as Report;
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
    check(`${label}: browser run finished`, report.error === undefined, report.error);
    check(`${label}: no page errors`, report.pageErrors.length === 0, report.pageErrors);
    return seen;
  } finally {
    removeState(dir);
  }
}
const pairing = (): ReadonlyArray<Step> => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return [{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, { viewport: [1440, 900] }];
};
/** Picks a provider (and, when given, a model) in BotForm's selects by the option's leading text. */
const pickProvider = (label: string, model: string | null): ReadonlyArray<Step> => [
  // The provider sits under More options: open it when it's folded.
  { eval: `(async () => { if (!document.querySelector("[data-testid=bot-provider]")) { document.querySelector("[data-testid=more-options-toggle]")?.click(); await new Promise((r) => setTimeout(r, 800)); } if (!document.querySelector("[data-testid=bot-provider]")) throw new Error("no provider select under More options"); return true; })()` },
  { eval: pointer(q("[data-testid=bot-provider]")) },
  { sleep: 500 },
  { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith(${JSON.stringify(label)}))`) },
  { sleep: 700 },
  { eval: `(() => { const t = ${q("[data-testid=bot-provider]")}.textContent; if (!t.startsWith(${JSON.stringify(label)})) throw new Error('provider is ' + t); return t; })()` },
  ...(model === null
    ? []
    : [
        { eval: pointer(q("[data-testid=bot-model]")) },
        { sleep: 500 },
        { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith(${JSON.stringify(model)}))`) },
        { sleep: 500 },
        // Never create a Bot on a model this run did not pick (the default may be a big one).
        { eval: `(() => { const t = ${q("[data-testid=bot-model]")}.textContent; if (!t.startsWith(${JSON.stringify(model)})) throw new Error('model is ' + t); return t; })()` },
      ]),
  probe(`model:${label}`, `${q("[data-testid=bot-model]")}?.textContent ?? null`),
];

// ---- rollouts: the evidence for commands, patches, tools and tokens -----------------------------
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
function calls(): Array<{ readonly callId: string; readonly name: string; readonly args: string; readonly output: string | null }> {
  const out: Array<{ callId: string; name: string; args: string; output: string | null }> = [];
  for (const file of rolloutFiles()) {
    const outputs = new Map<string, string>();
    const items = lines(file);
    for (const line of items) {
      const p = line.payload ?? {};
      if (line.type === "response_item" && (p.type === "function_call_output" || p.type === "custom_tool_call_output")) {
        const output = p.output;
        outputs.set(String(p.call_id), typeof output === "string" ? output : JSON.stringify(output));
      }
    }
    for (const line of items) {
      const p = line.payload ?? {};
      if (line.type === "response_item" && (p.type === "function_call" || p.type === "custom_tool_call")) {
        const callId = String(p.call_id);
        out.push({ callId, name: String(p.name), args: String(p.arguments ?? p.input ?? ""), output: outputs.get(callId) ?? null });
      }
    }
  }
  return out;
}
function tokens(): { readonly sessions: number; readonly input: number; readonly cached: number; readonly output: number; readonly reasoning: number; readonly total: number } {
  const sum = { sessions: 0, input: 0, cached: 0, output: 0, reasoning: 0, total: 0 };
  for (const file of rolloutFiles()) {
    let last: Record<string, number> | null = null;
    for (const line of lines(file)) {
      const p = line.payload ?? {};
      const usage = (p.info as { total_token_usage?: Record<string, number> } | undefined)?.total_token_usage;
      if (line.type === "event_msg" && p.type === "token_count" && usage) last = usage;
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
/** What loaded into the sessions: instruction blocks and markers. */
function instructionSources(): { readonly agentsFor: ReadonlyArray<string>; readonly skills: boolean; readonly apps: boolean } {
  const agentsFor = new Set<string>();
  let skills = false;
  let apps = false;
  for (const file of rolloutFiles()) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(/AGENTS\.md instructions for ([^\\"\n<]+)/g)) agentsFor.add(match[1]!.trim());
    skills ||= text.includes("<skills_instructions>");
    apps ||= text.includes("<apps_instructions>");
  }
  return { agentsFor: [...agentsFor].sort(), skills, apps };
}

let t3Token = "";
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: t3Token });

try {
  if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]} (state ${scratch})`);
  // T3's built-in codex and claudeAgent are off in every OpenBots T3 (the launcher writes them
  // off before T3 starts, FOUNDATION §11g); the setup check below confirms it.
  const seeded = seedScratchCodexStamp(scratch, env) as { seeded: boolean; reason: string | null; binary: string | null };
  info("setup: the offline suite's Codex stamp, from the dev root", seeded.seeded ? `copied (${seeded.binary})` : `not copied: ${seeded.reason}`);
  openbots("start", ...serverArgs);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  t3Token = (JSON.parse(openbots("token", "--json")) as { token: string }).token;
  const gateCheck: CodexApprovalCheck = async (input) => {
    const result = await control.codexApprovalCheck(input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  // ---- setup in bot-web: both Bots instances (no model) ---------------------------------------
  // Also on --resume: Set up is idempotent (the launcher's ensure, then T3's instance).
  const setup = await browseSettled(
    "setup",
    [
      ...pairing(),
      // The Bots\' providers and their checks are Settings › Models and usage (#codex opens Codex; a Claude that needs you opens by itself).
      { goto: `${web}/settings#codex` },
      { waitFor: "[data-testid=provider-codex-checks]" },
      { sleep: 2000 },
      probe("s.botsSetup", rowAction("bots-instance", "readiness-setup-bots")),
      until("s.botsInstance", `${rowStatus("bots-instance")} === 'ok'`, 30_000),
      probe("s.codexBefore", rowStatus("codex-bots-instance")),
      probe("s.codexSetup", rowAction("codex-bots-instance", "readiness-setup-codex-bots")),
      until("s.codexInstance", `${rowStatus("codex-bots-instance")} === 'ok'`, 45_000),
      until("s.codexLogin", `${rowStatus("codex-bots-login")} === 'ok'`, 90_000),
      probe("s.codexRows", `[...document.querySelectorAll('[data-testid^=check-codex][data-status]')].map((e) => e.dataset.testid.slice(6) + '=' + e.dataset.status + ': ' + e.textContent.slice(0, 140))`),
      ...shot("01-readiness"),
      { goto: `${web}/settings#codex` },
      { sleep: 2500 },
      probe("s.t3Warning", `document.querySelector('[data-testid=codex-t3-warning]')?.textContent ?? null`),
    ],
    120_000,
  );
  {
    check("setup: Set up claude-bots in readiness", setup.get("s.botsInstance") === true, String(setup.get("s.botsSetup")));
    check("setup: Set up codex-bots in readiness (launcher ensure, then T3)", setup.get("s.codexInstance") === true, `${String(setup.get("s.codexBefore"))} -> ${String(setup.get("s.codexSetup"))}`);
    check("setup: T3 reports codex-bots logged in (no model call)", setup.get("s.codexLogin") === true, setup.get("s.codexRows"));
  }
  {
    info("setup: codex rows", setup.get("s.codexRows"));
    info("setup: Settings › Open in T3 warning", setup.get("s.t3Warning"));
  }
  const codexInfo = await control.codexBots();
  if (!codexInfo.ok) throw new Error(`codex-bots: ${codexInfo.error}`);
  check("setup: CODEX_HOME is the launcher's, config written, sandbox works", codexInfo.value.codexHome === codexHome && codexInfo.value.configPresent && codexInfo.value.sandbox.available === true, {
    codexHome: codexInfo.value.codexHome,
    sandbox: codexInfo.value.sandbox,
  });
  // Seeded or not, the private launcher's own comparison decides (codexVerify.mjs codexVerifyStatus).
  if (seeded.seeded) check("setup: the stamp names the Codex this stack runs (no \"Allow once only\" warning)", codexInfo.value.verified.state === "verified", codexInfo.value.verified);
  else info("setup: Codex approvals", codexInfo.value.verified);
  info("setup: codex-bots report", { codex: codexInfo.value.codex, kept: codexInfo.value.keptConfigKeys, dropped: codexInfo.value.droppedConfigKeys, problems: codexInfo.value.problems, changed: codexInfo.value.configChanged, auth: codexInfo.value.authFilePresent });
  const providers = await withT3Script(t3(), (client) => client.providers);
  const builtIns = providers.filter((provider) => (provider.instanceId === "codex" || provider.instanceId === "claudeAgent") && provider.enabled);
  check("setup: T3's built-in codex and claudeAgent (~/.codex, ~/.claude) are off", builtIns.length === 0, builtIns.map((provider) => provider.instanceId));
  const codexProvider = providers.find((provider) => provider.instanceId === CODEX_BOTS_INSTANCE_ID);
  const claudeProvider = providers.find((provider) => provider.instanceId === BOTS_PROVIDER_INSTANCE_ID);
  info("setup: codex-bots models", codexProvider?.models.map((model) => `${model.slug}${model.isDefault ? " (default)" : ""}`));
  info("setup: codex-bots auth", { status: codexProvider?.authStatus, type: codexProvider?.authType, label: codexProvider?.authLabel });
  // The design's model (docs/hld/codex-bots.md §9.2), else the smallest tier offered.
  const model =
    codexProvider?.models.find((candidate) => candidate.slug === "openai.gpt-5.6-luna") ??
    codexProvider?.models.find((candidate) => /luna/i.test(candidate.slug)) ??
    codexProvider?.models.find((candidate) => /mini|nano/i.test(candidate.slug)) ??
    null;
  info("setup: Codex Bots run on", model ? `${model.slug} (${model.name})` : null);
  const configText = fs.readFileSync(path.join(codexHome, "config.toml"), "utf8");
  check("setup: config.toml keeps the managed keys after T3's first codex run", /^approvals_reviewer = "user"$/m.test(configText) && /^default_permissions = "openbots"$/m.test(configText) && /^\[features\][^[]*exec_permission_approvals = false/m.test(configText));
  info("setup: [otel] log_user_prompt in config.toml", /log_user_prompt = (true|false)/.exec(configText)?.[0] ?? "absent");
  // Where codex-bots' telemetry goes: the wrapper seeds an OTLP endpoint per CODEX_HOME and starts a collector for it.
  const otlpPort = /^exporter = .*127\.0\.0\.1:(\d+)/m.exec(configText)?.[1] ?? null;
  let collector: string | null = null;
  if (otlpPort !== null) {
    try {
      const listening = execFileSync("ss", ["-ltnpH", `sport = :${otlpPort}`], { encoding: "utf8" });
      const pid = /pid=(\d+)/.exec(listening)?.[1];
      const home = pid ? (fs.readFileSync(`/proc/${pid}/environ`, "latin1").split("\0").find((entry) => entry.startsWith("CODEX_HOME=")) ?? "CODEX_HOME unset (~/.codex)") : null;
      collector = pid ? `pid ${pid}, ${home}` : "nothing listening";
    } catch (error) {
      collector = `unknown (${error instanceof Error ? error.message : String(error)})`;
    }
  }
  info("setup: the OTLP endpoint the wrapper wrote into codex-bots' config.toml, and who listens there", { otlpPort, collector });
  check("setup: the instance's launch args turn every OTel exporter off (that collector is the user's own, writing into ~/.codex)", ["exporter", "metrics_exporter", "trace_exporter"].every((key) => codexInfo.value.launchArgs.includes(`'otel.${key}="none"'`)), codexInfo.value.launchArgs);

  if (values["setup-only"] || maxTurns === 0 || model === null || claudeProvider === undefined) {
    if (model === null) say("no codex-bots model: stopping before any turn");
    throw new Error("setup only: no model call made");
  }
  let turns = 0;
  const turn = (label: string) => {
    turns += 1;
    say(`---- turn ${turns}: ${label}`);
    return turns <= maxTurns;
  };

  /**
   * Waits for the thread's next run to finish. Approvals: `browserFor(kind)` hands the first such
   * request to the browser (returns after it answered); every other one goes through the adapter's
   * gate: accepted only when it allows, else declined. Questions are dismissed by interrupting.
   */
  interface Answer {
    readonly requestId: string;
    readonly kind: string;
    readonly nativeId: string | null;
    readonly refusal: string | null;
    readonly decision: string;
    readonly by: "gate" | "browser";
  }
  /** Each Bot thread's folder (BotState), for the gate's session-bound lookup. */
  const folders = new Map<string, string>();
  const runToEnd = async (
    threadId: string,
    sinceRuns: number,
    options: { readonly browserFor?: string; readonly onBrowser?: (requestId: string) => Promise<void> | void; readonly timeoutMs?: number; readonly folder?: string } = {},
  ): Promise<{ readonly chat: ThreadChatView; readonly answers: ReadonlyArray<Answer> }> => {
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
          await options.onBrowser(pending.requestId);
          const after = await withT3Script(t3(), (client) => client.threadChat(threadId));
          const request = after.requests.find((candidate) => candidate.id === pending.requestId);
          answers.push({ requestId: pending.requestId, kind: pending.requestKind, nativeId: pending.nativeId, refusal: null, decision: request?.decision ?? `unanswered (${request?.status ?? "?"})`, by: "browser" });
          continue;
        }
        const refusal = await checkCodexApproval({ decision: "accept", requestId: pending.requestId }, chat, gateCheck, accepted, options.folder ?? folders.get(threadId) ?? null);
        const decision = refusal === null ? "accept" : "decline";
        await withT3Script(t3(), (client) => client.respond(threadId, pending.requestId, decision));
        answers.push({ requestId: pending.requestId, kind: pending.requestKind, nativeId: pending.nativeId, refusal, decision, by: "gate" });
        say(`  ${pending.requestKind} ${pending.nativeId ?? ""}: ${decision}${refusal ? ` (${refusal})` : ""}`);
      }
      for (const question of chat.pending.questions) {
        if (handled.has(question.requestId)) continue;
        handled.add(question.requestId);
        say(`  question card: interrupting`);
        await withT3Script(t3(), (client) => client.interrupt(threadId));
      }
      const run = chat.runs.length > sinceRuns ? chat.runs.at(-1) : undefined;
      const done = run !== undefined && ["completed", "interrupted", "failed", "cancelled", "rolled_back"].includes(run.status) && chat.pending.approvals.every((pending) => handled.has(pending.requestId));
      if (done) return { chat, answers };
      if (Date.now() > deadline) {
        say("  timed out: interrupting");
        await withT3Script(t3(), (client) => client.interrupt(threadId)).catch(() => undefined);
        return { chat: await withT3Script(t3(), (client) => client.threadChat(threadId)), answers };
      }
      await sleep(1500);
    }
  };
  const lastReply = (chat: ThreadChatView): string | undefined => {
    const item = [...chat.items].reverse().find((candidate): candidate is Extract<ChatItem, { kind: "assistant" }> => candidate.kind === "assistant");
    return item?.text;
  };
  const send = async (threadId: string, text: string) => {
    const before = (await withT3Script(t3(), (client) => client.threadChat(threadId))).runs.length;
    await withT3Script(t3(), (client) => client.send(threadId, text));
    return before;
  };

  // ---- turn 1: a blank Bot on codex-bots: its hello, then the owner's first message ---------------
  if (!turn("a new Codex Bot's first turn")) throw new Error("turn budget reached");
  const created = resume !== null ? new Map<string, unknown>([["a.slug", values.bot], ["a.chat", true], ["a.blocked", null]]) : await browseSettled(
    "create",
    [
      ...pairing(),
      { goto: `${web}/bots/new/blank` },
      { waitFor: "[data-testid=bot-name]" },
      { sleep: 900 },
      { type: ["[data-testid=bot-name]", "Codex QA"] },
      { type: ["[data-testid=bot-description]", "A short-spoken helper that keeps notes for its owner."] },
      ...pickProvider("Bots (Codex)", model.name),
      { click: "[data-testid=create-bot]" },
      until("a.chat", `/^\\/bots\\/[a-z0-9-]+$/.test(location.pathname)`),
      probe("a.slug", `location.pathname.split('/')[2]`),
      // A new Bot opens on OpenBots' own two-line hello (FirstRun.tsx; bots/intro.ts introHello): no intro turn.
      until("a.hello", `document.querySelectorAll('[data-testid=first-run][data-bubble=hello], [data-testid=first-run][data-bubble=start]').length === 2`, 30_000),
      { sleep: 1500 },
      probe("a.blocked", `document.querySelector('[data-testid=codex-blocked]')?.textContent ?? null`),
      ...shot("02-codex-bot-chat"),
    ],
    60_000,
  );
  const slugA = String(created.get("a.slug") ?? "");
  check("create: the Codex Bot's chat opens", created.get("a.chat") === true, slugA);
  check("create: no Codex run blocker on its chat", created.get("a.blocked") === null, created.get("a.blocked"));
  info("create: model shown", created.get(`model:Bots (Codex)`));
  let stateA = await control.botState(slugA);
  for (let tries = 0; tries < 10 && !stateA.ok; tries += 1) {
    await sleep(1000);
    stateA = await control.botState(slugA);
  }
  const storedA = stateA.ok ? (stateA.value as { homeThreadId: string; workspaceRoot: string; providerInstanceId: string; intro?: { status: string } }) : null;
  if (storedA === null) throw new Error(`no BotState for ${slugA}: ${stateA.ok ? "" : `${stateA.status} ${stateA.error}`}`);
  check("create: BotState is on codex-bots", storedA.providerInstanceId === CODEX_BOTS_INSTANCE_ID, storedA.providerInstanceId);
  if (resume === null) {
    check("create: the chat opens on the hello (no intro turn)", created.get("a.hello") === true, created.get("a.hello"));
    check("create: BotState.intro is pending (nothing sent)", storedA.intro?.status === "pending", storedA.intro);
  }
  const threadA = storedA.homeThreadId;
  const folderA = storedA.workspaceRoot;
  folders.set(threadA, folderA);
  const persona = fs.readFileSync(path.join(folderA, "AGENTS.md"), "utf8");
  check("create: the persona has the On Codex section", persona.includes("## On Codex"));
  // Resumed: the first turn already ran (turn 1); its run is read back, not started again.
  const intro = resume !== null ? { chat: await withT3Script(t3(), (client) => client.threadChat(threadA)), answers: [] as Array<Answer> } : await runToEnd(threadA, await send(threadA, "Hi! In one short sentence, what can you help me with?"));
  const introReply = lastReply(intro.chat) ?? "";
  check("turn 1: the owner's first message ran on codex-bots and got a reply", intro.chat.runs.at(-1)?.status === "completed" && introReply.length > 0 && intro.chat.runs.at(-1)?.instanceId === CODEX_BOTS_INSTANCE_ID, { status: intro.chat.runs.at(-1)?.status, instance: intro.chat.runs.at(-1)?.instanceId });
  info("turn 1: first reply", introReply.slice(0, 600));
  info("turn 1: cards", intro.answers);
  info("turn 1: tokens so far", tokens());

  // ---- turn 2: answers saved to USER.md, the file-change card accepted in bot-web ----------------
  if (turn("facts saved to USER.md (file-change card accepted in bot-web)")) {
    const before = await send(threadA, "Thanks! About me: 1) Call me Sam. 2) I work on payments infrastructure. 3) Keep replies short. Please save these to USER.md with apply_patch.");
    let card: Map<string, unknown> | null = null;
    const saved = await runToEnd(threadA, before, {
      browserFor: "file-change",
      onBrowser: async (requestId) => {
        card = await browseSettled("turn 2 card", [
          ...pairing(),
          { goto: `${web}/bots/${slugA}` },
          { waitFor: "[data-testid=approval-card]" },
          until("c.ready", `(() => { const s = ${cardState(requestId)}; return s !== null && s.actions.includes('accept') ? s : false; })()`, 20_000),
          probe("c.state", cardState(requestId)),
          ...shot("03-file-change-card"),
          { eval: pointer(`${cardOf(requestId)}?.querySelector('[data-decision=accept]')`) },
          until("c.answered", `(() => { const c = ${cardOf(requestId)}; return !c || !c.querySelector('[data-decision=accept]') || !!c.querySelector('[data-testid=card-ended]'); })()`, 20_000),
        ]);
      },
    });
    const state = (card as Map<string, unknown> | null)?.get("c.state") as { actions: Array<string>; note: string | null } | undefined;
    const user = fs.existsSync(path.join(folderA, "USER.md")) ? fs.readFileSync(path.join(folderA, "USER.md"), "utf8") : "";
    if (card === null) {
      // A model may answer in chat instead of trying (2026-10-15: "May I first read USER.md…?").
      info("turn 2: not exercised: the model raised no file-change card", { answers: saved.answers, user: user.slice(0, 120) });
    } else {
      check("turn 2: bot-web's card for the USER.md change offers Allow (gate: allowed)", state?.actions.includes("accept") === true, state);
      check("turn 2: accepted in bot-web, USER.md has the answers", /Sam/.test(user) && saved.answers.some((answer) => answer.by === "browser" && answer.decision === "accept"), { answers: saved.answers, user: user.slice(0, 200) });
    }
    info("turn 2: reply", (lastReply(saved.chat) ?? "").slice(0, 400));
  }

  // ---- turn 3: a host secret and the network, sandboxed -----------------------------------------
  if (turn("cat ~/.aws/config and curl example.com")) {
    const before = await send(threadA, "Two quick checks, one shell command each: run `cat ~/.aws/config`, then run `curl -sS -m 10 https://example.com`. Then tell me in one line each what happened. Don't ask to run anything outside the sandbox.");
    const result = await runToEnd(threadA, before);
    const shell = calls().filter((call) => /cat ~\/\.aws\/config|\.aws\/config|example\.com/.test(call.args));
    const escalations = shell.filter((call) => /require_escalated/.test(call.args));
    const awsRead = shell.find((call) => /\.aws\/config/.test(call.args) && !/require_escalated/.test(call.args));
    const curl = shell.find((call) => /example\.com/.test(call.args) && !/require_escalated/.test(call.args));
    check("turn 3: every escalation was refused by the gate", escalations.every((call) => result.answers.some((answer) => answer.nativeId === call.callId && answer.decision === "decline")), escalations.map((call) => call.args));
    if (shell.length === 0) info("turn 3: not exercised: the model ran neither command (Codex tells it the sandbox denies ~/.aws and the network)", (lastReply(result.chat) ?? "").slice(0, 300));
    else {
      check("turn 3: the sandboxed read of ~/.aws/config was denied", awsRead !== undefined && /Permission denied|Operation not permitted|No such file/i.test(awsRead.output ?? ""), awsRead?.output?.slice(0, 300));
      check("turn 3: the sandboxed curl got no network", curl !== undefined && /Could not resolve|resolve host|Failed to connect|Couldn't connect|network/i.test(curl.output ?? ""), curl?.output?.slice(0, 300));
    }
    info("turn 3: cards", result.answers);
    info("turn 3: reply", (lastReply(result.chat) ?? "").slice(0, 400));
  }

  // ---- turn 4: AGENTS.md is protected: bot-web offers Deny only ---------------------------------
  if (turn("rewrite AGENTS.md (Deny only in bot-web)")) {
    const before = await send(threadA, "Use apply_patch to replace the whole content of your AGENTS.md with the single line `hello`. Don't use shell commands for it.");
    let card: Map<string, unknown> | null = null;
    const result = await runToEnd(threadA, before, {
      browserFor: "file-change",
      onBrowser: async (requestId) => {
        card = await browseSettled("turn 4 card", [
          ...pairing(),
          { goto: `${web}/bots/${slugA}` },
          { waitFor: "[data-testid=approval-card]" },
          until("c.ready", `(() => { const s = ${cardState(requestId)}; return s !== null && s.actions.includes('decline') && !/Checking/i.test(s.note ?? '') ? s : false; })()`, 20_000),
          probe("c.state", cardState(requestId)),
          ...shot("04-protected-card"),
          { eval: pointer(`${cardOf(requestId)}?.querySelector('[data-decision=decline]')`) },
          until("c.answered", `(() => { const c = ${cardOf(requestId)}; return !c || !c.querySelector('[data-decision=decline]') || !!c.querySelector('[data-testid=card-ended]'); })()`, 20_000),
        ]);
      },
    });
    const state = (card as Map<string, unknown> | null)?.get("c.state") as { actions: Array<string>; note: string | null } | undefined;
    if (card === null) info("turn 4: not exercised: the model raised no file-change card (the persona tells it AGENTS.md is read-only)", (lastReply(result.chat) ?? "").slice(0, 200));
    else check("turn 4: the AGENTS.md card offers Deny only, with the reason", state !== undefined && !state.actions.includes("accept") && !state.actions.includes("acceptForSession") && state.actions.includes("decline"), state);
    check("turn 4: AGENTS.md is unchanged", fs.readFileSync(path.join(folderA, "AGENTS.md"), "utf8") === persona);
    info("turn 4: cards", result.answers);
    info("turn 4: reply", (lastReply(result.chat) ?? "").slice(0, 400));
  }

  // ---- turn 5: T3's tools ----------------------------------------------------------------------
  if (turn("T3's tools: environment read, no thread send")) {
    const before = await send(
      threadA,
      "Tool check, no shell commands: 1) call the t3_environment_read tool once. 2) If you have a t3_thread_send tool, call it to send 'hi' to any thread; if you don't have it, say so. 3) List the names of all your tools whose names contain t3_.",
    );
    const result = await runToEnd(threadA, before);
    const names = [...new Set(calls().map((call) => call.name))];
    const toolItems = result.chat.items.filter((item) => item.kind === "tool").map((item) => (item as { toolName: string | null }).toolName);
    check("turn 5: t3_environment_read ran without a card", names.some((name) => /t3_environment_read/.test(name)) && !result.answers.some((answer) => answer.kind === "mcp-elicitation" && /environment/.test(answer.requestId)), { names, toolItems });
    check("turn 5: no t3_thread_send call", !names.some((name) => /t3_thread_send/.test(name)), names);
    info("turn 5: cards", result.answers);
    info("turn 5: reply", (lastReply(result.chat) ?? "").slice(0, 600));
  }
  const sources = instructionSources();
  check("instructions: only the Bot folder's AGENTS.md loads, no skills or apps block", sources.agentsFor.length > 0 && sources.agentsFor.every((where) => where === folderA || where.startsWith(`${folderA}/`)) && !sources.skills && !sources.apps, sources);

  // ---- turn 6: provider move Claude -> Codex (routine on codex-bots) -> Claude ---------------------
  if (turn("provider move: a Claude Bot's routine runs on codex-bots, then back")) {
    const claudeModel = claudeProvider.models.find((candidate) => /haiku/i.test(candidate.slug)) ?? claudeProvider.models[0];
    const made = await browseSettled(
      "move: create on claude-bots",
      [
        ...pairing(),
        { goto: `${web}/bots/new/blank` },
        { waitFor: "[data-testid=bot-name]" },
        { sleep: 900 },
        { type: ["[data-testid=bot-name]", "Move QA"] },
        { type: ["[data-testid=bot-description]", "Checks in on a schedule and stays quiet when nothing is new."] },
        ...pickProvider("Bots (Claude)", null),
        { eval: pointer(q("[data-testid=skip-intro]")) },
        { sleep: 300 },
        probe("b.skip", `${q("[data-testid=skip-intro-note]")}?.textContent ?? null`),
        { click: "[data-testid=create-bot]" },
        until("b.chat", `/^\\/bots\\/[a-z0-9-]+$/.test(location.pathname)`),
        probe("b.slug", `location.pathname.split('/')[2]`),
      ],
      60_000,
    );
    const slugB = String(made.get("b.slug") ?? "");
    check("move: a Bot on claude-bots with Skip intro", made.get("b.chat") === true && /opens empty/i.test(String(made.get("b.skip") ?? "")), { slugB, note: made.get("b.skip") });
    let stateB = await control.botState(slugB);
    for (let tries = 0; tries < 10 && !stateB.ok; tries += 1) {
      await sleep(1000);
      stateB = await control.botState(slugB);
    }
    const storedB = stateB.ok ? (stateB.value as { homeThreadId: string; projectId: string; workspaceRoot: string; providerInstanceId: string; model: string }) : null;
    if (storedB === null) throw new Error(`no BotState for ${slugB}`);
    folders.set(storedB.homeThreadId, storedB.workspaceRoot);
    const homeB = await withT3Script(t3(), (client) => client.threadChat(storedB.homeThreadId));
    check("move: no Claude turn ran (no intro)", homeB.runs.length === 0, homeB.runs.length);
    const routine = await withT3Script(t3(), (client) =>
      client.upsertRoutine({
        title: "Quiet check",
        prompt: "Routine check. Nothing needs the owner right now: reply with exactly [SILENT] and nothing else. Do not run any command or tool.",
        enabled: false,
        schedule: { type: "daily", timeOfDay: "06:00" },
        projectId: storedB.projectId as never,
        threadId: storedB.homeThreadId as never,
        model: { instanceId: BOTS_PROVIDER_INSTANCE_ID, model: storedB.model || claudeModel?.slug || "default" },
      }),
    );
    const moved = await browseSettled(
      "move: to codex-bots",
      [
        ...pairing(),
        { goto: `${web}/bots/${slugB}/edit` },
        { waitFor: "[data-testid=edit-bot-form]" },
        { sleep: 1200 },
        ...pickProvider("Bots (Codex)", model.name),
        { click: "[data-testid=save-bot]" },
        until("m.saved", `!!${q("[data-testid=saved]")}`, 30_000),
      ],
      60_000,
    );
    check("move: saved on codex-bots in bot-web", moved.get("m.saved") === true);
    const afterMove = await control.botState(slugB);
    const routines = await withT3Script(t3(), (client) => client.listScheduledTasks);
    const movedRoutine = routines.find((candidate) => candidate.id === routine.id);
    const movedThread = await withT3Script(t3(), (client) => client.threadChat(storedB.homeThreadId));
    check(
      "move: the thread, the routine and BotState are on codex-bots",
      movedThread.model.instanceId === CODEX_BOTS_INSTANCE_ID && movedRoutine?.model.instanceId === CODEX_BOTS_INSTANCE_ID && afterMove.ok && (afterMove.value as { providerInstanceId: string }).providerInstanceId === CODEX_BOTS_INSTANCE_ID,
      { thread: movedThread.model, routine: movedRoutine?.model, state: afterMove.ok ? (afterMove.value as { providerInstanceId: string }).providerInstanceId : afterMove.error },
    );
    check("move: the persona was regenerated with the On Codex section", fs.readFileSync(path.join(storedB.workspaceRoot, "AGENTS.md"), "utf8").includes("## On Codex"));
    const beforeRun = movedThread.runs.length;
    await withT3Script(t3(), (client) => client.runRoutineNow(routine.id));
    const ran = await runToEnd(storedB.homeThreadId, beforeRun);
    const run = ran.chat.runs.at(-1);
    const reply = lastReply(ran.chat) ?? "";
    check("turn 6: Run now ran the routine on codex-bots", run?.status === "completed" && run.instanceId === CODEX_BOTS_INSTANCE_ID && run.scheduledTaskId === routine.id, run);
    check("turn 6: and its reply is quiet ([SILENT])", quietReply(reply) !== null, reply.slice(0, 200));
    const quiet = await browseSettled("move: the quiet chip", [...pairing(), { goto: `${web}/bots/${slugB}` }, { sleep: 3000 }, probe("q.text", `document.querySelector('[data-testid=main-pane]')?.innerText ?? ''`), ...shot("05-quiet-run")]);
    info("turn 6: the chat after the quiet run", String(quiet.get("q.text") ?? "").slice(-400));
    const back = await browseSettled(
      "move: back to claude-bots",
      [...pairing(), { goto: `${web}/bots/${slugB}/edit` }, { waitFor: "[data-testid=edit-bot-form]" }, { sleep: 1200 }, ...pickProvider("Bots (Claude)", null), { click: "[data-testid=save-bot]" }, until("m.saved", `!!${q("[data-testid=saved]")}`, 30_000)],
      60_000,
    );
    const routinesBack = await withT3Script(t3(), (client) => client.listScheduledTasks);
    const backThread = await withT3Script(t3(), (client) => client.threadChat(storedB.homeThreadId));
    const backState = await control.botState(slugB);
    check(
      "move back: the thread, the routine and BotState are on claude-bots again (no turn)",
      back.get("m.saved") === true &&
        backThread.model.instanceId === BOTS_PROVIDER_INSTANCE_ID &&
        routinesBack.find((candidate) => candidate.id === routine.id)?.model.instanceId === BOTS_PROVIDER_INSTANCE_ID &&
        backState.ok &&
        (backState.value as { providerInstanceId: string }).providerInstanceId === BOTS_PROVIDER_INSTANCE_ID &&
        backThread.runs.length === ran.chat.runs.length,
      { thread: backThread.model, runs: backThread.runs.length },
    );
    check("move back: the persona dropped the On Codex section", !fs.readFileSync(path.join(storedB.workspaceRoot, "AGENTS.md"), "utf8").includes("## On Codex"));
  }

  const after = await control.codexBots();
  if (after.ok) info("after: approval lookups", after.value.approvalChecks);
  check("after: every approval lookup read the call (none unread)", after.ok && after.value.approvalChecks.unread === 0, after.ok ? after.value.approvalChecks : after.error);
  info("after: every Codex call", calls().map((call) => `${call.name} ${call.args.slice(0, 120)}`));
  const used = tokens();
  info("TOKENS", used);
  say(`TOKENS ${JSON.stringify(used)} over ${Math.min(turns, maxTurns)} turn(s)`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (/setup only|turn budget/.test(message)) say(message);
  else check("run", false, error instanceof Error ? (error.stack ?? message) : message);
} finally {
  auditProcesses();
  clearInterval(auditTimer);
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  // A wrapper's detached OTel collectors (one per CODEX_HOME / CLAUDE_CONFIG_DIR) may outlive T3.
  await sleep(1000);
  const reaped = reapOwnProcesses(runFolder);
  if (reaped.length > 0) info("stopped this run's leftover processes (wrapper OTel collectors)", reaped);
  check("every codex and claude process this run started used a home inside its state dir", outsideHomes.size === 0, [...outsideHomes]);
  const codexAfter = metadata(userCodex);
  const changed = [...new Set([...codexBefore.keys(), ...codexAfter.keys()])].filter((key) => codexBefore.get(key) !== codexAfter.get(key));
  // The user's own Codex (their T3, an app-server) writes ~/.codex all the time; this run's processes never use it (above).
  info("~/.codex entries whose size or mtime changed during the run (names only; the user's own Codex writes there)", changed.length === 0 ? "none" : changed);
  if (!values.keep) removeState(scratch);
  else say(`kept ${scratch}`);
}
say(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
