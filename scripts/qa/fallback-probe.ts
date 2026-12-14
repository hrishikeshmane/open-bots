#!/usr/bin/env node
// The fallback's input, measured (docs/design/fallback.md, "Failure classification"): on a PRIVATE
// throwaway stack with the fake agent, one chat per `/fail <cause>` (usage, network, model, auth,
// plain). For each it reads what T3 records for the failed run (its status, its items, the error
// item's class, code, message and reset time) and runs the design's decision on exactly that:
// bot-kit chat `fallbackCause` (named classes only), fallback `turnDidWork` and `shouldFallBack`.
// Prints one line per cause and checks the design's table: usage, network, auth and an overload
// switch; a refused model never does; a failure nothing names never does either (D128), though its
// card still offers Try again (`failureAction` reads it as `retry`). No model is called; nothing switches.
//
//   node scripts/qa/fallback-probe.ts [--state-root DIR] [--t3-port 5175 --control-port 5176 --web-port 5177] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { failureAction, fallbackCause } from "../../packages/bot-kit/src/chat/providerErrors.ts";
import { shouldFallBack, turnDidWork } from "../../packages/bot-kit/src/fallback/index.ts";
import { withRoutinesSession, withT3Script } from "../../packages/t3-adapter/src/script.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "state-root": { type: "string", default: path.join(os.homedir(), "opne-bots-dev", "scratch", "fallback-probe") },
    "t3-port": { type: "string", default: "5175" },
    "control-port": { type: "string", default: "5176" },
    "web-port": { type: "string", default: "5177" },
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
  say(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 600)}`}`);
};

const root = path.resolve(values["state-root"]!);
fs.mkdirSync(root, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(root, "run-")));
fs.chmodSync(scratch, 0o700);
const state = path.join(scratch, "dev");
fs.mkdirSync(state, { mode: 0o700 });
const env: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key)) delete env[key];
Object.assign(env, { OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web });
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${ports.t3}`;
const t3 = () => {
  const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
  return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
};

// The design's table (fallback.md): the reason each cause should switch for, or null for never.
const EXPECTED: ReadonlyArray<readonly [cause: string, reason: string | null]> = [
  ["usage", "usage-limit"],
  ["network", "provider-down"],
  ["auth", "signed-out"],
  ["overloaded", "provider-down"],
  ["model", null],
  // Nothing in its words names a cause: T3 records an ACP error as provider_error -32603. The card
  // reads that as `retry` (Try again), but a failure nobody named may meet every model, so it never switches.
  ["plain", null],
];

type Item = { readonly kind?: string; readonly type?: string; readonly text?: string | null; readonly failureClass?: string; readonly code?: string | null; readonly message?: string | null; readonly retryable?: boolean | null; readonly resetAt?: string | null };
type View = { readonly runs?: ReadonlyArray<{ readonly status: string }>; readonly items?: ReadonlyArray<Item> };

let up = false;
let exitCode = 0;
try {
  say(`private stack: server :${ports.t3}, launcher :${ports.control}; state ${state}`);
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, "--no-web");
  up = true;
  const fakeArgs = [path.join(repo, "packages/fake-agent/src/main.ts"), "--resume"];
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: fakeArgs }));
  const folder = path.join(scratch, "probe");
  fs.mkdirSync(folder);
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: "Fallback probe" }));
  for (const [cause, reason] of EXPECTED) {
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: `fail ${cause}`, model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.send(threadId, cause === "plain" ? "/fail" : `/fail ${cause}`));
    let view: View = {};
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      // The chat read model (the adapter's ThreadChatView), what the feed and the launcher read.
      view = (await withRoutinesSession(t3(), (session) => session.threadChat(threadId))) as unknown as View;
      if ((view.runs ?? []).some((run) => run.status !== "running" && run.status !== "pending" && run.status !== "starting")) break;
      await sleep(500);
    }
    const run = (view.runs ?? []).at(-1);
    const items = (view.items ?? []).map((item) => ({ ...item, kind: item.kind ?? item.type ?? "unknown" }));
    const error = items.find((item) => item.kind === "error");
    const failure = error ? { failureClass: error.failureClass ?? "unknown", code: error.code ?? null, message: error.message ?? null, retryable: error.retryable ?? null } : null;
    const action = failure ? failureAction(failure) : null;
    const named = failure ? fallbackCause(failure) : null;
    const didWork = turnDidWork(items as ReadonlyArray<{ readonly kind: string }>);
    const decision = shouldFallBack({ cause: named, didWork, cancelled: run?.status === "interrupted" || run?.status === "cancelled" });
    say(`  /fail ${cause}: run ${run?.status ?? "none"}; items [${items.map((item) => item.kind).join(", ")}]; error ${JSON.stringify(error ? { failureClass: error.failureClass, code: error.code, message: error.message, retryable: error.retryable, resetAt: error.resetAt } : null)}; action ${action}; cause ${named}; didWork ${didWork}; switch ${decision.switch} (${decision.reason})`);
    check(`/fail ${cause}: the run failed with an error item and no work`, run?.status === "failed" && error !== undefined && !didWork, { run, kinds: items.map((item) => item.kind) });
    check(`/fail ${cause}: the design's decision is ${reason === null ? "no switch" : `switch (${reason})`}`, decision.switch === (reason !== null) && decision.reason === reason, { action, cause: named, decision });
  }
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
  if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
}
say(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(exitCode !== 0 || results.some((ok) => !ok) ? 1 : 0);
