#!/usr/bin/env node
// A person's messages are answered in the order they sent them, also around a failed reply.
// A PRIVATE throwaway stack (this checkout's launcher, a scratch state, its own ports;
// never 3773/3774 or the shared 4773/4779), the fake agent (no model call), the server pinned.
//   1. A's reply fails at its end; B is sent while it is still working (the app queues it): the
//      server holds B after the failure (the tray says "Paused after an error · 1 queued");
//   2. C is sent the app's way (bot-web useChat: a held queue is resumed, then C queues behind
//      it): B is answered before C;
//   3. control, the same with C sent plainly (start): the pinned server starts C ahead of the held
//      B, which is why the app resumes first. Printed, never a failure (a server that keeps the
//      order by itself would be fine).
//   node scripts/qa/queue-order-e2e.ts [--t3-port 4891 --control-port 4892] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({ options: { "t3-port": { type: "string", default: "4891" }, "control-port": { type: "string", default: "4892" }, keep: { type: "boolean", default: false } } });
for (const port of [values["t3-port"], values["control-port"]]) if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779 the shared server)`);
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  (${JSON.stringify(detail).slice(0, 600)})`}`);
};
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-queue-order-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
delete env.OPEN_BOTS_T3_HOME;
delete env.OPEN_BOTS_SERVER_HOME;
delete env.OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });

try {
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}; state ${scratch}`);
  openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const auth = { url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json", "--scope", "orchestration:operate", "--scope", "orchestration:read", "--scope", "providers:manage")) as { token: string }).token };
  await withT3Script(auth, (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
  const folder = path.join(scratch, "work");
  fs.mkdirSync(folder);
  const projectId = await withT3Script(auth, (client) => client.ensureProject({ workspaceRoot: folder, title: "Queue order" }));
  const FAILING = `/script {"steps":[{"say":"Working on A."},{"wait":2500},{"fail":"The connection dropped."}]}`;
  const ENDED = ["completed", "failed", "interrupted", "cancelled"];

  /** One chat through steps 1-2 (C sent the app's way) or the control (C started plainly). */
  const scenario = async (appWay: boolean) => {
    const threadId = await withT3Script(auth, (client) => client.launchThread({ projectId, title: appWay ? "Queue order" : "Queue order control", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
    const chat = () => withT3Script(auth, (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
    const runOf = (view: ThreadChatView, messageId: string) => view.runs.find((run) => run.userMessageId === messageId) ?? null;
    const until = async (predicate: (view: ThreadChatView) => boolean, ms: number) => {
      const deadline = Date.now() + ms;
      let view = await chat();
      while (!predicate(view) && Date.now() < deadline) {
        await sleep(100);
        view = await chat();
      }
      return view;
    };
    const a = await withT3Script(auth, (client) => client.send(threadId, FAILING));
    await until((view) => view.items.some((item) => item.kind === "assistant" && item.text.includes("Working on A")), 30_000);
    // While A still works the app queues (useChat resolveDispatch: running → queue).
    const b = await withT3Script(auth, (client) => client.send(threadId, "echo B", { mode: "queue" }));
    let view = await until((current) => runOf(current, a)?.status === "failed", 30_000);
    await sleep(2_000);
    view = await chat();
    const heldB = runOf(view, b);
    if (appWay) check("1: after A fails, the server holds B (the tray offers Resume queue)", runOf(view, a)?.status === "failed" && heldB?.status === "queued" && heldB.queueHeld && view.queue.held && !view.activity.working, { a: runOf(view, a)?.status, b: heldB, held: view.queue.held });
    // The app's send with a held queue: resume it, then queue behind it.
    if (appWay) await withT3Script(auth, (client) => client.resumeQueue(threadId));
    const c = await withT3Script(auth, (client) => client.send(threadId, "echo C", { mode: appWay ? "queue" : "start" }));
    view = await until((current) => [b, c].every((id) => ENDED.includes(runOf(current, id)?.status ?? "")), 60_000);
    const [rb, rc] = [runOf(view, b), runOf(view, c)];
    const order = rb?.startedAt && rc?.startedAt ? (rb.startedAt < rc.startedAt ? "B, then C" : "C, then B") : "not both started";
    return { rb, rc, order, replies: view.items.filter((item) => item.kind === "assistant").map((item) => (item.kind === "assistant" ? item.text : "")) };
  };

  const app = await scenario(true);
  check("2: sent the app's way, B is answered before C", app.order === "B, then C" && app.rb?.status === "completed" && app.rc?.status === "completed", { order: app.order, b: app.rb?.status, c: app.rc?.status });
  const control = await scenario(false);
  say(`INFO  3 control: C started plainly beside the held B: ${control.order} (the pinned server ${control.order === "C, then B" ? "starts a new message ahead of a held queue" : "kept the order by itself"})`);
} catch (error) {
  failures += 1;
  say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  try {
    openbots("stop");
  } catch {
    // not running
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
say(failures === 0 ? "queue order e2e: all checks passed" : `queue order e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
