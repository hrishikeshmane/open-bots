#!/usr/bin/env node
// Push notifications end to end on a PRIVATE throwaway stack (this checkout's launcher, a scratch
// state dir, T3 on --t3-port, its control API on --control-port, no web, the fake provider; the
// shared :4773 is never touched), with THIS checkout's notifier worker
// (apps/openbots/src/notify/worker.mjs) and a local fake ntfy. Never the real ntfy.sh, never a real
// model: the worker's notifications config and push log live in a scratch state dir of their own
// (not the stack's, so the stack's own notifier stays unconfigured), the Bot in a scratch Bots root.
//
//   node scripts/qa/push-e2e.ts [--t3-port 4971 --control-port 4972] [--keep]
//
// Checks (exit 1 on the first failure, everything cleaned up either way):
//   1. `/script approval` → exactly one "needs you" push (fixed vocabulary, no arguments), then
//      no duplicate while the request stays pending; a Stop leaves the card unanswered, so one quiet
//      "no longer waiting" push replaces it (research 28 §5 item 2), and nothing more;
//   2. `/script fail` → exactly one failure push (no error text);
//   3. a routine's Run now → one "finished a routine" push with its title; then routines whose reply
//      reports `[ROUTINE_FAILURE]` ("a routine failed" with a category, never the reason), is quiet
//      (nothing) or is a plan-limit notice ("hit your plan limit · resets 4:10pm"), and a limits pause
//      handed to the worker as the supervisor's notifier does ("paused automatic work: 48 runs today");
//   4. a restarted worker (same push log) sends nothing again;
// and every push carries the bearer, the Bot's name and a link to `/bots/<slug>` on bot-web.
import "../lib/privateHome.mjs";

import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { normalizeConfig, writeNotifications } from "../../apps/openbots/src/notify/config.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({ options: { "t3-port": { type: "string", default: "4971" }, "control-port": { type: "string", default: "4972" }, keep: { type: "boolean", default: false } } });
for (const port of [values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-push-e2e-"));
fs.chmodSync(scratch, 0o700);
const stackRoot = path.join(scratch, "stack");
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: stackRoot, OPEN_BOTS_SERVER_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"] };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const BATCH_MS = 1500;
const QUIET_MS = 5000;
const NTFY_TOKEN = `tk_e2e${randomBytes(6).toString("hex")}`;
/** Words of the fake scripts' arguments, outputs and errors: none may ever reach a push. */
const NEVER = ["Vendor sync", "Northwind", "18.4k", "DPA", "rm -rf", "exports", "Gmail is unavailable", "503", "meeting notes", "Say good morning"];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(ok: boolean, label: string, detail?: unknown) {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${label}${!ok && detail !== undefined ? `\n     ${JSON.stringify(detail)}` : ""}\n`);
  if (!ok) failures += 1;
  return ok;
}

interface Push {
  readonly headers: http.IncomingHttpHeaders;
  readonly body: { topic: string; title?: string; message: string; priority: number; tags: Array<string>; click?: string };
}

// ---- the fake ntfy -------------------------------------------------------------------------
const pushes: Array<Push> = [];
const ntfy = http.createServer((request, response) => {
  const chunks: Array<Buffer> = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    try {
      pushes.push({ headers: request.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    } catch {
      // a malformed body counts as a failure below (no push recorded)
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"id":"e2e","event":"message"}');
  });
});
await new Promise<void>((resolve) => ntfy.listen(0, "127.0.0.1", resolve));
const ntfyPort = (ntfy.address() as { port: number }).port;

async function waitForPushes(count: number, timeoutMs = 30_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pushes.length >= count) return true;
    await sleep(200);
  }
  return pushes.length >= count;
}

// ---- scratch state, the Bot ------------------------------------------------------------------
const stateRoot = path.join(scratch, "state");
const botsRoot = path.join(scratch, "projects");
fs.mkdirSync(botsRoot, { recursive: true });
const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: stateRoot } });
const paths = { ...controlPaths(layout), projectsDir: botsRoot };
const slug = `push-qa-${randomBytes(3).toString("hex")}`;
const name = "Push QA";
const topic = `openbots-e2e-${randomBytes(8).toString("hex")}`;

process.stdout.write(`private stack: T3 :${values["t3-port"]}, launcher API :${values["control-port"]} (state ${stackRoot})\n`);
openbots("start", "--no-web", "--port", values["t3-port"], "--control-port", values["control-port"]);
const qaToken = (JSON.parse(openbots("token", "--json")) as { token: string }).token;
const options = { url: t3Url, token: qaToken };
// The worker's own session: read-only, fresh (never the shared cache), revoked at the end.
const workerSession = JSON.parse(openbots("token", "--json", "--scope", "orchestration:read")) as { token: string; sessionId: string; expiresAt: string };

let projectId: string | null = null;
let threadId: string | null = null;
let routineId: string | null = null;
const extraRoutines: Array<string> = [];
let worker = null as ChildProcess | null;
const workerLog = path.join(scratch, "worker.log");

/** The private stack's server: the only process the worker sends its bearer to. */
const serverPid = () => (JSON.parse(fs.readFileSync(path.join(stackRoot, "run", "state.json"), "utf8")) as { t3Pid: number }).t3Pid;

function startWorker(): Promise<void> {
  const configFile = path.join(scratch, "worker.json");
  fs.writeFileSync(configFile, `${JSON.stringify({ paths, t3Url, defaultClickOrigin: "http://127.0.0.1:5174", batchMs: BATCH_MS }, null, 2)}\n`, { mode: 0o600 });
  const log = fs.openSync(workerLog, "a", 0o600);
  const child = fork(path.join(repo, "apps/openbots/src/notify/worker.mjs"), [configFile], { stdio: ["ignore", log, log, "ipc"] });
  fs.closeSync(log);
  worker = child;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the worker did not connect; see ${workerLog}`)), 30_000);
    child.on("message", (message: { type?: string; state?: string }) => {
      if (message?.type === "need-token") child.send({ type: "token", token: workerSession.token, expiresAt: workerSession.expiresAt, serverPids: [serverPid()] });
      if (message?.type === "status" && message.state === "running") {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`the worker exited (${code}); see ${workerLog}`));
    });
  });
}

async function stopWorker() {
  const child = worker;
  worker = null;
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.send({ type: "stop" });
  await Promise.race([exited, sleep(3000)]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

async function waitForRun(predicate: (status: string | null) => boolean, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const view = await withT3Script(options, (t3) => t3.thread(threadId!));
    if (predicate(view.runStatus)) return view;
    await sleep(300);
  }
  throw new Error("timed out waiting for the run");
}

const content = (push: Push | undefined) => JSON.stringify(push?.body ?? {});
const clean = (push: Push | undefined) => NEVER.every((word) => !content(push).includes(word));

try {
  // A Bot the way chat-bot.ts makes one: a folder with bot.json, a pinned Supervised home thread on the fake.
  const workspaceRoot = path.join(botsRoot, slug);
  const bot = { specVersion: 1, id: slug, version: "1.0.0", name, description: "Push QA", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } };
  projectId = await withT3Script(options, (t3) => t3.ensureProject({ workspaceRoot, title: name }));
  await withT3Script(options, (t3) => t3.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(bot, null, 2)}\n`));
  threadId = await withT3Script(options, (t3) => t3.launchThread({ projectId: projectId!, title: name, model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
  await withT3Script(options, (t3) => t3.pinThread(threadId!));

  writeNotifications(paths, normalizeConfig({ enabled: true, server: `http://127.0.0.1:${ntfyPort}`, allowPrivateNetwork: true, topic, privacy: "summary" }), NTFY_TOKEN);
  await startWorker();
  check(true, "the worker connected with an orchestration:read session");
  await sleep(1000);

  // 1. needs you
  await withT3Script(options, (t3) => t3.send(threadId!, "/script approval"));
  const gotAsk = await waitForPushes(1);
  check(gotAsk, "/script approval → a push", { pushes: pushes.length });
  const ask = pushes[0];
  check(ask?.body.topic === topic, "to the configured topic");
  check(ask?.headers.authorization === `Bearer ${NTFY_TOKEN}`, "with the access token as bearer");
  check(ask?.body.title === `${name} needs you`, "title: the Bot's name and the event", ask?.body);
  check(ask?.body.message === "Wants to use Notes", "detail from the fixed vocabulary (the tool's app, not its arguments)", ask?.body);
  check(ask?.body.click === `http://127.0.0.1:5174/bots/${slug}`, "links to the Bot's chat on bot-web", ask?.body);
  check(clean(ask), "no arguments, outputs or message text", ask?.body);
  await sleep(QUIET_MS);
  check(pushes.length === 1, "no duplicate while the request stays pending", pushes.map((push) => push.body.title));
  await withT3Script(options, (t3) => t3.interrupt(threadId!));
  await waitForRun((status) => status !== null && !["running", "starting", "preparing", "queued", "waiting"].includes(status));
  const gotStale = await waitForPushes(2);
  const stale = pushes[1];
  check(gotStale && stale?.body.title === name && stale?.body.message === "That request is no longer waiting" && stale?.body.priority === 2, "stopping the run: one quiet \"no longer waiting\" push replaces the needs-you one", stale?.body);
  check(clean(stale), "no arguments in the follow-up", stale?.body);
  await sleep(QUIET_MS);
  check(pushes.length === 2, "stopping the run pushes nothing more (no second needs-you)", pushes.map((push) => push.body.title));

  // 2. failed
  await withT3Script(options, (t3) => t3.send(threadId!, "/script fail"));
  await waitForRun((status) => status === "failed");
  const gotFail = await waitForPushes(3);
  const fail = pushes[2];
  check(gotFail && fail?.body.title === `${name}: couldn't reply`, "/script fail → one failure push", fail?.body);
  check(fail?.body.priority === 4, "failures are high priority");
  check(clean(fail), "no error text", fail?.body);
  await sleep(QUIET_MS);
  check(pushes.length === 3, "no duplicate failure push", pushes.map((push) => push.body.title));

  // 3. a routine finished
  const routine = await withT3Script(options, (t3) =>
    t3.upsertRoutine({ title: "Morning brief", prompt: "Say good morning", enabled: false, schedule: { type: "interval", everyMs: 24 * 60 * 60_000 }, projectId: projectId as never, threadId: threadId as never, model: { instanceId: "fake", model: "default" } }),
  );
  routineId = routine.id;
  await withT3Script(options, (t3) => t3.runRoutineNow(routineId!));
  const gotRoutine = await waitForPushes(4, 40_000);
  const done = pushes[3];
  check(gotRoutine && done?.body.title === `${name} finished a routine` && done?.body.message === "“Morning brief”", "a routine's Run now → one 'finished a routine' push with its title", done?.body);
  check(clean(done), "no prompt or reply text", done?.body);
  await sleep(QUIET_MS);
  check(pushes.length === 4, "no duplicate routine push", pushes.map((push) => push.body.title));

  // 3b. what a routine's reply says decides the push (bot-kit runOutcome via classifyRun)
  const fire = async (title: string, prompt: string) => {
    const created = await withT3Script(options, (t3) =>
      t3.upsertRoutine({ title, prompt, enabled: false, schedule: { type: "interval", everyMs: 24 * 60 * 60_000 }, projectId: projectId as never, threadId: threadId as never, model: { instanceId: "fake", model: "default" } }),
    );
    extraRoutines.push(created.id);
    const before = (await withT3Script(options, (t3) => t3.thread(threadId!))).userMessages;
    await withT3Script(options, (t3) => t3.runRoutineNow(created.id));
    // Its prompt arrives as a new message, then its run settles.
    const deadline = Date.now() + 40_000;
    while (Date.now() < deadline) {
      const view = await withT3Script(options, (t3) => t3.thread(threadId!));
      if (view.userMessages > before && view.runStatus !== null && !["preparing", "queued", "starting", "running", "waiting"].includes(view.runStatus)) break;
      await sleep(300);
    }
  };
  await fire("Inbox check", "/script routine-failure");
  const gotFailure = await waitForPushes(5);
  const failure = pushes[4];
  check(gotFailure && failure?.body.title === `${name}: a routine failed`, "a routine replying [ROUTINE_FAILURE] → 'a routine failed', not 'finished a routine'", failure?.body);
  check(failure?.body.message === "“Inbox check” didn't finish: an app needs reconnecting", "the failure names its category, never the Bot's words", failure?.body);
  check(clean(failure) && !content(failure).includes("Gmail is disconnected") && !content(failure).includes("Connect apps"), "no reason or reply text", failure?.body);
  await fire("Quiet check", "/script quiet");
  await sleep(QUIET_MS);
  check(pushes.length === 5, "a quiet routine (NO_REPLY) pushes nothing", pushes.map((push) => push.body.title));
  await fire("Limit check", "/script plan-limit");
  const gotLimit = await waitForPushes(6);
  check(gotLimit && pushes[5]?.body.title === `${name} hit your plan limit · resets 4:10pm`, "a plan-limit reply → '<Bot> hit your plan limit · resets 4:10pm'", pushes[5]?.body);
  // 3c. the limits worker's pause, as the supervisor's notifier forwards it over IPC
  worker?.send({ type: "limit-event", event: { botId: slug, key: "e2e:runs", type: "paused", at: new Date().toISOString(), metric: "runs", count: 48 } });
  const gotPause = await waitForPushes(7);
  check(gotPause && pushes[6]?.body.title === `${name} paused automatic work` && pushes[6]?.body.message === "48 runs today · routines resume at midnight", "a limits pause → '<Bot> paused automatic work: 48 runs today'", pushes[6]?.body);
  worker?.send({ type: "limit-event", event: { botId: slug, key: "e2e:runs", type: "paused", at: new Date().toISOString(), metric: "runs", count: 48 } });
  await sleep(QUIET_MS);
  check(pushes.length === 7, "no duplicate for the same pause, nor for any of these runs", pushes.map((push) => push.body.title));

  // 4. a restart remembers what it sent
  await stopWorker();
  await startWorker();
  await sleep(QUIET_MS);
  check(pushes.length === 7, "a restarted worker sends nothing again (the push log dedupes)", pushes.map((push) => push.body.title));
  const logFile = path.join(paths.notificationsDir, "push-log.json");
  check((fs.statSync(logFile).mode & 0o777) === 0o600, "the push log is owner-only");
  check(!fs.readFileSync(path.join(paths.notificationsDir, "config.json"), "utf8").includes(NTFY_TOKEN), "the token is not in config.json");
} catch (error) {
  failures += 1;
  process.stdout.write(`FAIL ${(error as Error)?.stack ?? error}\n`);
} finally {
  await stopWorker();
  if (failures > 0 && fs.existsSync(workerLog)) process.stdout.write(`--- worker log ---\n${fs.readFileSync(workerLog, "utf8").split("\n").slice(-40).join("\n")}\n`);
  for (const id of [routineId, ...extraRoutines]) if (id) await withT3Script(options, (t3) => t3.deleteScheduledTask(id)).catch(() => undefined);
  if (threadId) {
    await withT3Script(options, (t3) => t3.interrupt(threadId!)).catch(() => undefined);
    await withT3Script(options, (t3) => t3.detachSessions(threadId!)).catch(() => undefined);
  }
  if (projectId && !values.keep) await withT3Script(options, (t3) => t3.deleteProject(projectId!)).catch(() => undefined);
  try {
    openbots("token", "--revoke", workerSession.sessionId);
  } catch {
    process.stdout.write(`could not revoke the worker's session ${workerSession.sessionId}\n`);
  }
  try {
    openbots("stop");
  } catch {
    process.stdout.write("could not stop the private stack\n");
  }
  ntfy.closeAllConnections();
  ntfy.close();
  if (!values.keep) removeState(scratch);
  process.stdout.write(failures === 0 ? `push e2e: all checks passed (${pushes.length} pushes)\n` : `push e2e: ${failures} check(s) failed\n`);
  process.exit(failures === 0 ? 0 : 1);
}
