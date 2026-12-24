#!/usr/bin/env node
// The switch's mechanics, measured before a worker is built on them (docs/design/fallback.md step 4):
// on a PRIVATE throwaway stack with two fake-agent instances ("fake" and "fake-backup"), no browser:
//   1. a chat on "fake" fails (`/fail usage`); the chat is moved to "fake-backup" (`setThreadModel`)
//      and the failed message is sent again with the fixed id `fallback:<id>`: who answers?
//   2. the same retry sent again with the same message id and command id (a launcher restart that
//      replays the exact command): no new run; then with the same message id and a new command id:
//      a second run (T3 replays by command id only), which is why both ids are fixed.
//   3. the chat is moved back and the next message goes to "fake" again.
// Prints what it saw and checks the facts the worker would rely on. No model is called.
//
//   node scripts/qa/fallback-mechanics-probe.ts [--state-root DIR] [--t3-port N --control-port N --web-port N] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { fallbackRetryCommandId, fallbackRetryId } from "../../packages/bot-kit/src/fallback/index.ts";
import { withRoutinesSession, withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "state-root": { type: "string", default: path.join(devRoot(), "scratch", "fallback-mechanics") },
    "t3-port": { type: "string", default: "5185" },
    "control-port": { type: "string", default: "5186" },
    "web-port": { type: "string", default: "5187" },
    keep: { type: "boolean", default: false },
  },
});
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's`);

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const results: Array<boolean> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push(ok);
  say(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 800)}`}`);
};

const root = path.resolve(values["state-root"]!);
fs.mkdirSync(root, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(root, "run-")));
fs.chmodSync(scratch, 0o700);
const state = path.join(scratch, "dev");
fs.mkdirSync(state, { mode: 0o700 });
const env: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key) && key !== "OPEN_BOTS_CACHE_DIR") delete env[key];
Object.assign(env, { OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web });
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${ports.t3}`;
const t3 = () => {
  const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
  return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
};

type Run = { readonly id: string; readonly status: string; readonly userMessageId: string; readonly instanceId?: string | null };
type Item = { readonly kind: string; readonly id?: string; readonly text?: string | null; readonly runId?: string | null; readonly messageId?: string | null };
type View = { readonly runs: ReadonlyArray<Run>; readonly items: ReadonlyArray<Item> };
const chat = async (threadId: string) => (await withRoutinesSession(t3(), (session) => session.threadChat(threadId))) as unknown as View;
const settled = (run: Run) => !["running", "pending", "starting", "queued", "preparing", "waiting"].includes(run.status);
async function waitRuns(threadId: string, count: number, ms = 60_000): Promise<View> {
  const deadline = Date.now() + ms;
  let view = await chat(threadId);
  while (Date.now() < deadline) {
    if (view.runs.length >= count && view.runs.every(settled)) return view;
    await sleep(500);
    view = await chat(threadId);
  }
  return view;
}
const summary = (view: View) => ({ runs: view.runs.map((run) => `${run.status}@${run.instanceId ?? "?"}:${run.userMessageId}`), kinds: view.items.map((item) => item.kind) });

let up = false;
let exitCode = 0;
try {
  say(`private stack: server :${ports.t3}, launcher :${ports.control}; state ${state}`);
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, "--no-web");
  up = true;
  const fakeArgs = [path.join(repo, "packages/fake-agent/src/main.ts"), "--resume"];
  for (const [instanceId, displayName] of [["fake", "Fake agent"], ["fake-backup", "Fake backup"]] as const) {
    await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId, displayName, commandPath: process.execPath, commandArgs: fakeArgs }));
  }
  const folder = path.join(scratch, "bot");
  fs.mkdirSync(folder);
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: "Fallback mechanics" }));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "mechanics", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));

  // 1. the failure, then the switch and the retry.
  const failedId = String(await withT3Script(t3(), (client) => client.send(threadId, "/fail usage")));
  let view = await waitRuns(threadId, 1);
  say(`  after the failure: ${JSON.stringify(summary(view))}`);
  check("1a. the first message failed on fake", view.runs[0]?.status === "failed" && view.runs[0]?.instanceId === "fake", summary(view));
  await withT3Script(t3(), (client) => client.setThreadModel(threadId, { instanceId: "fake-backup", model: "default" }));
  const retryId = fallbackRetryId(failedId);
  const commandId = fallbackRetryCommandId(failedId);
  // What the retry carries: the failed message's words. The fake echoes, so the answer names them.
  await withT3Script(t3(), (client) => client.send(threadId, "Say hello again.", { messageId: retryId, commandId }));
  view = await waitRuns(threadId, 2);
  say(`  after the retry: ${JSON.stringify(summary(view))}`);
  const retryRun = view.runs.find((run) => run.userMessageId === retryId);
  check("1b. the retry ran on fake-backup and answered", retryRun?.status === "completed" && retryRun.instanceId === "fake-backup", summary(view));

  // 2. the same retry again: same message id and command id, then same message id and a new command id.
  const runsBefore = view.runs.length;
  let replayError: string | null = null;
  try {
    await withT3Script(t3(), (client) => client.send(threadId, "Say hello again.", { messageId: retryId, commandId }));
  } catch (error) {
    replayError = error instanceof Error ? error.message : String(error);
  }
  await sleep(3000);
  view = await waitRuns(threadId, runsBefore);
  say(`  after replaying the exact command: error ${JSON.stringify(replayError)}; ${JSON.stringify(summary(view))}`);
  check("2a. replaying the exact command (same command and message id) adds no run", view.runs.length === runsBefore, summary(view));
  let rebuildError: string | null = null;
  try {
    await withT3Script(t3(), (client) => client.send(threadId, "Say hello again.", { messageId: retryId, commandId: `${commandId}:again` }));
  } catch (error) {
    rebuildError = error instanceof Error ? error.message : String(error);
  }
  await sleep(3000);
  view = await waitRuns(threadId, runsBefore);
  const users = view.items.filter((item) => item.kind === "user").length;
  say(`  after a new command with the same message id: error ${JSON.stringify(rebuildError)}; ${JSON.stringify(summary(view))}; user items ${users}`);
  // Measured 2026-12-14: T3 replays by command id only. A new command with the same message id is a
  // second run, so the message would be answered twice: the worker must fix the command id too
  // (bot-kit fallback `fallbackRetryCommandId`), and this check keeps that fact true.
  check("2b. a new command with the same message id DOES add a run: only a fixed command id makes a replay safe", view.runs.length === runsBefore + 1, { rebuildError, ...summary(view) });

  // 3. back: the next message goes to fake again.
  await withT3Script(t3(), (client) => client.setThreadModel(threadId, { instanceId: "fake", model: "default" }));
  await withT3Script(t3(), (client) => client.send(threadId, "And now?"));
  view = await waitRuns(threadId, view.runs.length + 1);
  const last = view.runs.at(-1);
  say(`  after going back: ${JSON.stringify(summary(view))}`);
  check("3. after going back, the next message runs on fake", last?.status === "completed" && last.instanceId === "fake", summary(view));
} catch (cause) {
  exitCode = 1;
  say(`ERROR ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}`);
} finally {
  if (up && !values.keep) {
    try {
      openbots("stop");
    } catch {
      // already down
    }
  }
  if (!values.keep) removeState(scratch);
}
say(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(exitCode !== 0 || results.some((ok) => !ok) ? 1 : 0);
