#!/usr/bin/env node
// The T3 server primitives OpenBots uses for once routines, fresh sessions and handoffs, checked on the shared
// isolated server (:4773, the fake agent), in a throwaway chat of a Bot's project, removed after:
//   1. a once routine is T3's own one-time schedule: it fires once at its time and has no next run,
//      and the launcher's routine clock records it ran without touching the row (limits/clock.mjs);
//   2. a fresh-session routine (T3 `threadMode: "fresh_session"`) runs with fresh context;
//   3. a handoff delivery is T3's fresh-context send (freshDelivery.mjs `deliverFresh`): its run is
//      `freshContext` and runs in an agent conversation the chat's earlier run never had;
//   4. a deleted chat can't be read, whole or by its own record alone (what the approval gate reads
//      before an Allow once), so nothing is allowed in it.
//
//   node scripts/qa/server-primitives-e2e.ts [--bot openbot] [--t3-port 4773] [--keep]
// The stack is the one the environment names (OPEN_BOTS_DEV_DIR, and OPEN_BOTS_SERVER_PORT for --t3-port),
// already up, with the Bot --bot names (exit 2 and what to do when it has none).
import "../lib/privateHome.mjs";

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { deliverFresh } from "../../apps/openbots/src/control/freshDelivery.mjs";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { applyClock, readClock, writeClock } from "../../apps/openbots/src/limits/clock.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import type { RoutineClockEntry } from "../../packages/bot-kit/src/routines/clock.ts";
import * as delivery from "../../packages/t3-adapter/src/delivery.ts";
import { withT3Script, type ScriptClient } from "../../packages/t3-adapter/src/script.ts";
import { devRoot } from "../lib/ownHome.mjs";
import { serverPortFromEnv } from "../lib/serverPort.mjs";
import { removeState } from "./removeState.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({ options: { bot: { type: "string", default: "openbot" }, "t3-port": { type: "string", default: serverPortFromEnv(process.env, "4773") }, keep: { type: "boolean", default: false } } });
const port = Number(values["t3-port"]);
if ([3773, 3774].includes(port)) throw new Error("3773/3774 are the user's own T3");
const url = `http://127.0.0.1:${port}`;
const token = (JSON.parse(spawnSync(process.execPath, [path.join(ROOT, "apps/openbots/bin/openbots.mjs"), "token", "--json"], { encoding: "utf8", env: { ...process.env, OPEN_BOTS_DEV: "1" } }).stdout) as { token: string }).token;
const call = <A>(body: Parameters<typeof withT3Script<A, unknown>>[1]) => withT3Script({ url, token }, body);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const results: Array<{ check: string; ok: boolean; detail?: unknown }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  results.push({ check: name, ok, ...(detail === undefined ? {} : { detail }) });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}\n`);
};
const model = { instanceId: "fake", model: "default" };
const nativeOf = (projection: { attempts: ReadonlyArray<{ runId: unknown; nativeThreadId?: unknown }> }, runId: string) => projection.attempts.filter((attempt) => String(attempt.runId) === runId).at(-1)?.nativeThreadId ?? null;

const until = async <A>(what: string, read: () => Promise<A | null>, ms: number): Promise<A> => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== null) return value;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await sleep(500);
  }
};

const stateFile = path.join(process.env.OPEN_BOTS_DEV_DIR ?? devRoot(), "bots-state", values.bot!, "state.json");
if (!fs.existsSync(stateFile)) {
  // Exit 2: what it needs is missing (e2e-all's skip), said before anything is made.
  process.stderr.write(`server-primitives-e2e: this stack has no Bot "${values.bot}" (${stateFile}). Open its web app once (that makes OpenBot), or pass --bot <slug> of a Bot it has (\`node scripts/qa/bots-scale.ts --count 1\` makes one).\n`);
  process.exit(2);
}
const state = JSON.parse(fs.readFileSync(stateFile, "utf8")) as { projectId: string };
const threadId = await call((client) => client.launchThread({ projectId: state.projectId, title: "QA server primitives (delete me)", model, text: "first message" }));
const made: Array<string> = [];
const failure = (body: Parameters<typeof call>[0]) => call(body).then(() => null, (error: unknown) => String((error as Error)?.message ?? error));
try {
  // 4. A deleted chat, in one of its own.
  const gone = await call((client) => client.launchThread({ projectId: state.projectId, title: "QA deleted chat (delete me)", model, text: "hello" }));
  const items = await until("its run ends", async () => {
    const p = await call((client) => client.projection(gone));
    return p.runs[0]?.status === "completed" ? p.turnItems.map((item) => String(item.id)) : null;
  }, 60_000);
  // With the chat there, an Allow of a card it doesn't have gets past the read and is refused as a command.
  const READ_FAILED = /Failed to load orchestration V2 thread/;
  const there = await failure((client) => client.respond(gone, "no-such-card", "accept"));
  check("4: control: in a chat that is there, the read before an Allow passes", there !== null && !READ_FAILED.test(there), { there });
  await call((client) => client.deleteThread(gone));
  const whole = await failure((client) => client.projection(gone));
  const allow = await failure((client) => client.respond(gone, "no-such-card", "accept"));
  check("4: a deleted chat's whole read fails, and the record read before an Allow fails the same way", whole !== null && READ_FAILED.test(whole) && allow === whole, { whole, allow });
  const item = await call((client) => client.turnItem(gone, items.at(-1)!)).then((found) => found?.status ?? null, (error: unknown) => `failed: ${String((error as Error)?.message ?? error)}`);
  process.stdout.write(`INFO 4: one item of the deleted chat reads as ${JSON.stringify(item)}\n`);

  const firstRun = await until("the first run ends", async () => {
    const p = await call((client) => client.projection(threadId));
    const run = p.runs[0];
    return run !== undefined && run.status === "completed" ? String(run.id) : null;
  }, 60_000);

  // 3. A fresh-context delivery.
  const lookups = {
    projection: (id: string) => call((client) => client.projection(id)),
    deliver: (input: Parameters<ScriptClient["deliver"]>[0]) => call((client) => client.deliver(input)),
    cancelQueuedRun: (id: string, runId: string) => call((client) => client.cancelQueuedRun(id, runId)),
    interruptRun: (id: string, runId: string, reason?: string) => call((client) => client.interruptRun(id, runId, reason)),
  };
  const records: Array<unknown> = [];
  const sent = await deliverFresh({ lookups, delivery, timeoutMs: 30_000, sleep, threadId, senderThreadId: threadId, text: "a handoff, fresh", previous: { idBase: `qa-fresh-${Date.now()}`, attempt: 0, nonce: "0badc0de", files: [], withdrawn: [] }, persist: async (record: unknown) => void records.push(record) });
  check("3: deliverFresh starts a run with one send", sent.outcome === "started", sent);
  if (sent.outcome === "started") {
    const p = await until("the delivery's agent conversation is known", async () => {
      const read = await call((client) => client.projection(threadId));
      return nativeOf(read, sent.runId) === null ? null : read;
    }, 60_000);
    const run = p.runs.find((candidate) => String(candidate.id) === sent.runId);
    check("3: the server ran it with fresh context", run?.freshContext === true, { freshContext: run?.freshContext });
    check("3: in an agent conversation the chat's earlier run never had", nativeOf(p, sent.runId) !== nativeOf(p, firstRun), { before: nativeOf(p, firstRun), delivery: nativeOf(p, sent.runId) });
    check("3: the record was written before the send and again with its run", records.length === 2 && (records[1] as { runId: string }).runId === sent.runId);
    await until("the delivery ends", async () => ((await call((client) => client.projection(threadId))).runs.find((candidate) => String(candidate.id) === sent.runId)?.status === "completed" ? true : null), 60_000);
  }

  // 1. A once routine, a little over a minute ahead (T3 refuses a past time; the clock's lead is a minute).
  const runAt = new Date(Math.ceil((Date.now() + 75_000) / 1000) * 1000).toISOString();
  const once = await call((client) => client.upsertRoutine({ title: "QA once (delete me)", prompt: "once, at its time", enabled: true, schedule: { type: "once", runAt }, projectId: state.projectId as never, threadId: threadId as never, model }));
  made.push(once.id);
  check("1: T3 keeps it as a one-time schedule", once.schedule.type === "once" && once.nextRunAt !== null && Date.parse(once.nextRunAt) === Date.parse(runAt), { schedule: once.schedule, nextRunAt: once.nextRunAt });
  const ran = await until("the once routine runs", async () => {
    const row = (await call((client) => client.listScheduledTasks)).find((candidate) => candidate.id === once.id);
    return row !== undefined && row.runCount >= 1 && row.lastRunStatus !== "running" ? row : null;
  }, 180_000);
  check("1: it fired once, at its time, and has no next run", ran.runCount === 1 && ran.nextRunAt === null && Math.abs(Date.parse(ran.lastRunAt ?? "") - Date.parse(runAt)) < 60_000, { runCount: ran.runCount, lastRunAt: ran.lastRunAt, nextRunAt: ran.nextRunAt });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-qa-clock-"));
  try {
    const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(temp, "state") } }), { home: temp });
    fs.mkdirSync(paths.controlDir, { recursive: true });
    const zone = "UTC";
    const at = runAt.slice(0, 16);
    writeClock(paths, { version: 1, timeZone: zone, routines: { [once.id]: { botId: values.bot, timeZone: zone, when: { kind: "once", at }, source: null, baseRunCount: 0, wrote: null, state: "pending", savedAt: new Date().toISOString() } } });
    const calls: Array<unknown> = [];
    const session = { setEnabled: async (...args: Array<unknown>) => void calls.push(["setEnabled", ...args]), setSchedule: async (...args: Array<unknown>) => void calls.push(["setSchedule", ...args]) };
    const applied = await applyClock({ paths, t3: session, routines: await call((client) => client.listScheduledTasks), serverZone: zone, nowMs: Date.now() });
    check("1: the routine clock records it ran, and never touches the row", applied === 1 && ((await readClock(paths)).routines as Record<string, RoutineClockEntry>)[once.id]?.state === "done" && calls.length === 0, { applied, calls });
  } finally {
    removeState(temp);
  }

  // 2. A fresh-session routine, run now.
  const fresh = await call((client) => client.upsertRoutine({ title: "QA fresh session (delete me)", prompt: "fresh each time", enabled: false, schedule: { type: "interval", everyMs: 24 * 3_600_000 }, projectId: state.projectId as never, threadId: threadId as never, freshSession: true, model }));
  made.push(fresh.id);
  check("2: T3 keeps its thread mode", fresh.threadMode === "fresh_session" && fresh.threadId === threadId, { threadMode: fresh.threadMode });
  const before = (await call((client) => client.projection(threadId))).runs.length;
  await call((client) => client.runScheduledTaskNow(fresh.id));
  const freshRun = await until("the fresh-session run starts", async () => {
    const p = await call((client) => client.projection(threadId));
    return p.runs.length > before ? p.runs.at(-1)! : null;
  }, 60_000);
  check("2: its run has fresh context", freshRun.freshContext === true, { freshContext: freshRun.freshContext });
} finally {
  if (!values.keep) {
    for (const id of made) await call((client) => client.deleteScheduledTask(id)).catch(() => undefined);
    await sleep(3000);
    await call((client) => client.deleteThread(threadId)).catch(() => undefined);
  }
}
const failed = results.filter((result) => !result.ok).length;
process.stdout.write(`${results.length - failed}/${results.length} checks pass\n`);
process.exit(failed === 0 ? 0 : 1);
