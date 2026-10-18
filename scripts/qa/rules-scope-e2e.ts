#!/usr/bin/env node
// (sr-scope) Saved approval rules, Fable round 1 answer to Q1: the rules answerer replies to cards
// through the launcher's OWN T3 session (limits/t3.mjs LAUNCHER_SESSION_SCOPES: orchestration:read
// + orchestration:operate), because `runtime-request.respond` is an `orchestration.dispatchCommand`
// payload and dispatchCommand needs `orchestration:operate` on the pinned T3. This proves it on the
// pinned T3 on a PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, T3 on
// --t3-port, its control API on --control-port, no web; never the shared :4773 or 3773/3774), with a control: a session holding only
// `orchestration:read` is refused the same respond. No model call: the fake agent's `/approve`
// raises the card. Rerun on every T3 bump.
//
//   node scripts/qa/rules-scope-e2e.ts [--t3-port 4975 --control-port 4976] [--instance fake] [--model default] [--keep]
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";


// @ts-ignore: plain JS helpers
import { cleanEnv } from "../../apps/openbots/src/env.mjs";
// @ts-ignore: plain JS helpers
import { LAUNCHER_SESSION_SCOPES } from "../../apps/openbots/src/limits/t3.mjs";
// @ts-ignore: plain JS helpers
import { assertIsolated, resolveLayout } from "../../apps/openbots/src/paths.mjs";
// @ts-ignore: plain JS helpers
import { resolveT3 } from "../../apps/openbots/src/runtime.mjs";
// @ts-ignore: plain JS helpers
import { parseIssuedSession } from "../../apps/openbots/src/scriptToken.mjs";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";

const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4975" },
    "control-port": { type: "string", default: "4976" },
    instance: { type: "string", default: "fake" },
    model: { type: "string", default: "default" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"]!, values["control-port"]!]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-rules-scope-")));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_SERVER_PORT"]) delete (env as Record<string, string | undefined>)[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
process.stdout.write(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]} (state ${scratch})\n`);
openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
const layout = resolveLayout({ dev: true, env });
assertIsolated(layout, [Number(values["t3-port"])]);
const t3 = resolveT3(layout);
const url = `http://127.0.0.1:${values["t3-port"]}`;
const say = (text: string) => process.stdout.write(`${text}\n`);
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail.slice(0, 600)})` : ""}`);
};

const t3Cli = (args: ReadonlyArray<string>) => {
  const result = spawnSync(t3.command, [...args, "--base-dir", layout.t3Home], { cwd: layout.t3Home, env: cleanEnv({ ...t3.env, T3CODE_TELEMETRY_ENABLED: "false" }), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`t3 ${args.slice(0, 3).join(" ")} failed: ${(result.stderr || result.stdout).trim().slice(0, 400)}`);
  return result.stdout;
};
const issue = (label: string, scopes: ReadonlyArray<string>) =>
  parseIssuedSession(t3Cli(["auth", "session", "issue", "--json", "--ttl", "10m", "--label", label, ...scopes.flatMap((scope) => ["--scope", scope])])) as { token: string; sessionId: string; scopes: ReadonlyArray<string> };
const sessions: Array<string> = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const workspaceRoot = path.join(layout.root, "scratch", `rules-scope-${process.pid}`);
fs.mkdirSync(workspaceRoot, { recursive: true });
let projectId: string | null = null;
let threadId: string | null = null;
let operate: { token: string; sessionId: string } | null = null;
try {
  operate = issue("openbots-rules-scope-operate", LAUNCHER_SESSION_SCOPES);
  sessions.push(operate.sessionId);
  const readOnly = issue("openbots-rules-scope-read", ["orchestration:read"]);
  sessions.push(readOnly.sessionId);
  const asOperate = { url, token: operate.token };
  projectId = await withT3Script(asOperate, (c) => c.ensureProject({ workspaceRoot, title: "Rules scope check" }));
  threadId = await withT3Script(asOperate, (c) =>
    c.launchThread({ projectId: projectId!, title: "Rules scope check", model: { instanceId: values.instance!, model: values.model! }, text: "/approve rules scope check" }),
  );
  // The card the fake agent raises.
  let requestId: string | null = null;
  for (let i = 0; i < 60 && requestId === null; i += 1) {
    const chat = await withT3Script(asOperate, (c) => c.threadChat(threadId!));
    requestId = chat.pending.approvals.find((approval) => approval.live)?.requestId ?? null;
    if (requestId === null) await sleep(500);
  }
  check("sr-scope: the fake agent raised a live approval card", requestId !== null);
  if (requestId !== null) {
    // Control first: a read-only session cannot answer it, and the card stays open.
    let refused = "";
    try {
      await withT3Script({ url, token: readOnly.token }, (c) => c.respond(threadId!, requestId!, "accept"));
    } catch (error) {
      refused = String((error as { message?: string }).message ?? error);
    }
    const stillOpen = (await withT3Script(asOperate, (c) => c.threadChat(threadId!))).pending.approvals.some((approval) => approval.requestId === requestId);
    check("sr-scope control: a session with only orchestration:read is refused the respond, and the card stays open", refused !== "" && stillOpen, refused || "the respond went through");
    // The launcher's own scopes answer it.
    let answered = "";
    try {
      await withT3Script(asOperate, (c) => c.respond(threadId!, requestId!, "accept"));
    } catch (error) {
      answered = String((error as { message?: string }).message ?? error);
    }
    let closed = false;
    for (let i = 0; i < 40 && !closed; i += 1) {
      closed = !(await withT3Script(asOperate, (c) => c.threadChat(threadId!))).pending.approvals.some((approval) => approval.requestId === requestId);
      if (!closed) await sleep(250);
    }
    check(`sr-scope: the launcher's session scopes (${LAUNCHER_SESSION_SCOPES.join(" + ")}) answer the card (Allow once) and it closes`, answered === "" && closed, answered || (closed ? "" : "still open"));
  }
} finally {
  if (operate !== null) {
    const asOperate = { url, token: operate.token };
    if (threadId !== null) await withT3Script(asOperate, (c) => c.interrupt(threadId!)).catch(() => undefined);
    if (threadId !== null) await withT3Script(asOperate, (c) => c.deleteThread(threadId!)).catch(() => undefined);
    if (projectId !== null) await withT3Script(asOperate, (c) => c.deleteProject(projectId!)).catch(() => undefined);
  }
  for (const id of sessions) {
    try {
      t3Cli(["auth", "session", "revoke", id]);
    } catch {
      // expired anyway in 10 minutes
    }
  }
  fs.rmSync(workspaceRoot, { recursive: true, force: true });
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
}
say(failures === 0 ? "sr-scope: all checks passed" : `sr-scope: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
