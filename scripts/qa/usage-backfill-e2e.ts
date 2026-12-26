#!/usr/bin/env node
// Bot settings › Usage counts EVERY run and turn of the week, not just T3's live window (real-Claude QA
// RC-06: "802k+" from the newest 14 turns against 1.44M real), with no model call. T3 sends a
// thread as a bounded window (runs and provider turns of the newest user turns only); bot-web reads
// T3's full record of the thread (`usage.backfillAtom`, `/api/orchestration/threads/:id`) when the
// week reaches past the window. On a PRIVATE, throwaway T3 (this checkout's launcher, a scratch
// state dir, its own ports; the shared :4773 is never touched) with this checkout's fake agent:
//
//   1. a Bot with 3 runs: the window covers them; Usage counts 3 and reads no full record;
//   2. 16 runs: T3's window holds fewer; the full record (the script client's
//      `threadRecordUsage`, the same decoder bot-web uses) has all 16 runs and their turns;
//   3. Bot settings › Notifications (/bots/<slug>/edit?section=usage, not the panel; this checkout's production build of bot-web, served by `vp preview`, in a headless
//      browser; `node scripts/ws.mjs build @open-bots/bot-web` first) reads it
//      (`data-backfill=ready`) and counts all 16, with no "at least".
// The fake agent reports no tokens (ACP has no per-turn usage), so tokens are checked by the unit
// tests (bot-kit usage, adapter usage.test.ts over a recorded T3 stream); this proves T3's real
// endpoint, its auth and CORS from bot-web, and the decoder against T3's real wire format.
//
//   node scripts/qa/usage-backfill-e2e.ts [--t3-port 4789 --control-port 4790 --web-port 5189] [--shots DIR] [--keep]
import "../lib/privateHome.mjs";

import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { signalGroup } from "../lib/ownProcesses.mjs";
import { onInterrupt } from "../lib/onInterrupt.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4789" },
    "control-port": { type: "string", default: "4790" },
    "web-port": { type: "string", default: "5189" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"]!, values["control-port"]!, values["web-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 600)}`}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "usage-backfill-state-"));
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const web = `http://127.0.0.1:${values["web-port"]}`;
const env = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
};
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const SCOPES = ["orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write", "providers:manage"];
let bearer: string | null = null;
const t3 = () => ({ url: t3Url, token: (bearer ??= (JSON.parse(openbots("token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope]))) as { token: string }).token) });
const instance = `fake-wt-${createHash("sha256").update(repo).digest("hex").slice(0, 8)}`;
const MODEL = { instanceId: instance, model: "default" };

async function ask(threadId: string, text: string, timeoutMs = 45_000): Promise<string> {
  const messageId = await withT3Script(t3(), (client) => client.send(threadId, text));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const view = await withT3Script(t3(), (client) => client.thread(threadId));
    const at = view.messages.findIndex((message) => message.id === messageId);
    if (at !== -1 && !view.running) {
      const reply = view.messages
        .slice(at + 1)
        .filter((message) => message.role === "assistant")
        .map((message) => message.text)
        .join("\n");
      if (reply) return reply;
    }
    await sleep(300);
  }
  throw new Error(`no reply to ${text.slice(0, 40)} within ${timeoutMs} ms`);
}
const quick = (n: number) => `/script ${JSON.stringify({ steps: [{ say: `Reply ${n}.` }] })}`;

type Step = Record<string, unknown>;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 30_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 200); }; tick(); })`,
});
function browse(name: string, steps: ReadonlyArray<Step>): Map<string, unknown> {
  const file = path.join(scratch, `${name}.steps.json`);
  fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
  let report: { evals: ReadonlyArray<unknown>; error?: string };
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", "30000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    report = stdout ? JSON.parse(stdout) : { evals: [], error: String(error) };
  }
  check(`browser run "${name}" finished`, report.error === undefined, report.error);
  const seen = new Map<string, unknown>();
  for (const value of report.evals) {
    if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
    const parsed = JSON.parse(value) as { name: string; value: unknown };
    seen.set(parsed.name, parsed.value);
  }
  return seen;
}
const pairLink = () => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return link;
};
const shots = values.shots ? path.resolve(values.shots) : null;
// The old Bot settings › Notifications link (`section=usage`) opens the Bot panel's Notifications sub-page.
const usageRow = "[data-testid=bot-panel-subpage][data-page=notifications] [data-testid=details-usage]";
const paneSteps = (slug: string, label: string, backfill: string): ReadonlyArray<Step> => [
  { goto: pairLink() },
  { waitFor: "[data-testid=app-shell]" },
  { sleep: 2_000 },
  { goto: `${web}/bots/${slug}/edit?section=usage` },
  { waitFor: usageRow },
  { sleep: 400 },
  until(`${label}.backfill`, `${q(usageRow)}?.dataset.backfill === ${JSON.stringify(backfill)} && ${q(usageRow)}?.dataset.runs !== undefined ? ${q(usageRow)}.dataset.backfill : false`),
  probe(`${label}.backfillSeen`, `${q(usageRow)}?.dataset.backfill ?? null`),
  probe(`${label}.runs`, `${q(usageRow)}?.dataset.runs ?? null`),
  probe(`${label}.text`, `${q(usageRow)}?.textContent ?? null`),
  { click: usageRow },
  until(`${label}.breakdown`, `${q("[data-testid=usage-runs]")}?.textContent ?? false`),
  ...(shots === null ? [] : [{ sleep: 400 }, { screenshot: path.join(shots, `${label}-usage.png`) }]),
];

let vite: ChildProcess | null = null;
let started = false;
onInterrupt(() => {
  if (vite !== null) signalGroup(vite);
  if (started) openbots("stop");
});
let exitCode = 0;
try {
  say(`private T3 on :${values["t3-port"]} (state ${scratch})`);
  openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  started = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3(), (client) =>
    client.upsertLocalAcpInstance({ instanceId: instance, displayName: "Fake agent (this checkout)", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")], environment: { OPEN_BOTS_FAKE_CHUNK_DELAY_MS: "0" } }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const now = new Date().toISOString();
  const draft = { ...draftFromTemplate(undefined, { model: MODEL, avatar: { shape: "circle", color: "#4b9cf5" } }), name: "Usage QA", description: "Counts every run.", rules: "- Be brief." };
  const plan = planNewBot({ draft, context: { root: listing.value.root, taken: listing.value.taken, now, createdWith: "OpenBots qa usage-backfill" } });
  if (!(await control.createBotFolder(plan.slug)).ok) throw new Error("Bot folder");
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
  for (const [relativePath, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, relativePath, contents));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: MODEL, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const stored = await control.putBotState(plan.slug, botStateJson(newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks: {}, now })), { create: true });
  check("the Bot exists", stored.ok, stored.ok ? undefined : stored.error);

  // The built bundle, not Vite's dev server: minified CSS and production code paths (B1).
  const viteLog = fs.openSync(path.join(scratch, "vite.log"), "a");
  vite = spawn(process.execPath, [path.join(repo, "scripts/ws.mjs"), "preview", "@open-bots/bot-web", "--", "--bypass-lock"], { cwd: repo, env: { ...env, OPEN_BOTS_DEFAULT_SERVER_URL: t3Url }, detached: true, stdio: ["ignore", viteLog, viteLog] });
  say(`bot-web (this checkout's build) on ${web}, pid ${vite.pid}`);
  for (const deadline = Date.now() + 120_000; Date.now() < deadline; await sleep(1_000)) {
    if (await fetch(web).then((response) => response.ok).catch(() => false)) break;
  }

  // ---- 1. inside T3's window -----------------------------------------------------------------------
  for (let n = 1; n <= 3; n += 1) await ask(threadId, quick(n));
  const small = browse("window-only", paneSteps(plan.slug, "small", "idle"));
  check("1 a thread inside T3's window: no full record is read", small.get("small.backfill") === "idle", small.get("small.backfill"));
  check("1 …and Usage counts its 3 runs", small.get("small.runs") === "3", small.get("small.runs"));

  // ---- 2. past T3's window -------------------------------------------------------------------------
  const TOTAL = 16;
  for (let n = 4; n <= TOTAL; n += 1) await ask(threadId, quick(n));
  const live = await withT3Script(t3(), (client) => client.liveWindow(threadId));
  check(`2 T3's live window (the bounded snapshot clients start from) holds fewer turns than the thread's ${TOTAL}, with older history`, live.turns < TOTAL && live.hasMoreHistory, live);
  const record = await withT3Script(t3(), (client) => client.threadRecordUsage(threadId));
  check(`2 T3's full record decodes with every run (${TOTAL})`, record.runs.length === TOTAL, record.runs.length);
  check("2 …and every run's provider turn", record.turns.length >= TOTAL && record.turns.every((turn) => turn.runId !== null), record.turns.length);

  // ---- 3. the pane reads it ------------------------------------------------------------------------
  const big = browse("full-record", paneSteps(plan.slug, "big", "ready"));
  check("3 Bot settings › Usage reads T3's full record (data-backfill=ready)", big.get("big.backfill") === "ready", { waited: big.get("big.backfill"), seen: big.get("big.backfillSeen"), runs: big.get("big.runs") });
  check(`3 …and counts all ${TOTAL} runs, complete`, big.get("big.runs") === String(TOTAL), big.get("big.runs"));
  check("3 …the row says so without \"at least\"", String(big.get("big.text")).includes(`${TOTAL} replies`) && !String(big.get("big.text")).includes("at least"), big.get("big.text"));
  check("3 …and so does the breakdown", String(big.get("big.breakdown")).includes(String(TOTAL)) && !String(big.get("big.breakdown")).includes("≥"), big.get("big.breakdown"));
} catch (error) {
  say(`FAIL ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  exitCode = 1;
} finally {
  if (vite !== null) signalGroup(vite);
  if (started) {
    try {
      openbots("stop");
    } catch (error) {
      say(`could not stop the private server: ${String(error)}`);
    }
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok);
say(`\n${checks.length - failed.length}/${checks.length} checks passed${shots ? `; screenshots in ${shots}` : ""}`);
process.exit(exitCode !== 0 || failed.length > 0 ? 1 : 0);
