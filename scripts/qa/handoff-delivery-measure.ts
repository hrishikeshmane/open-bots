#!/usr/bin/env node
// Handoffs phase 1, gating measurement (a): restart, verify, then start (docs/hld/handoffs-rooms.md
// "Phase 1 measurements", Fable r1 change 1). On a PRIVATE throwaway server (this checkout's launcher,
// a scratch state dir, its own ports; never 3773/3774 or the shared 4773/4779) with the fake agent
// (no model call). It records what T3 does, raw, so the delivery discipline can be built on facts:
//   1. a Bot's session reads its AGENTS.md (v1); the persona changes (v2); restart the session
//      (`restartIdleSession`), then deliver a message as the server (`creationSource: "server"`,
//      `start_immediately`, fixed ids): its run starts in a new agent session that read v2;
//   2. which projection fields say "a new session" (the session id T3 binds, its createdAt, the
//      provider thread), so the worker can verify it without the agent's help;
//   3. the staged race: restart, then the owner's message lands first, then the delivery:
//      T3 queues the delivery's `start` behind the owner's run (CommandPolicy: start_immediately
//      with an active run is queue_after_active), and without a counter it would run in the
//      owner's session. With the counter (cancel the queued run, wait, restart again, deliver
//      again) it starts fresh.
//   node scripts/qa/handoff-delivery-measure.ts [--t3-port 4891 --control-port 4892] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4891" },
    "control-port": { type: "string", default: "4892" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's`);
}
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "handoff-measure-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail)}`}`);
};
const info = (name: string, detail: unknown) => say(`INFO  ${name}  ${JSON.stringify(detail)}`);
const FAKE = { instanceId: "fake", model: "default" };

type Projection = {
  runs: Array<{ id: string; ordinal: number; status: string; userMessageId: string; providerThreadId: string | null; startedAt: string | null }>;
  attempts: Array<{ runId: string; providerThreadId: string }>;
  providerSessions: Array<{ id: string; status: string; createdAt: string; updatedAt: string }>;
  providerThreads: Array<{ id: string; providerSessionId: string | null; status: string; nativeThreadRef: { nativeId: string | null } | null }>;
  messages: Array<{ id: string; role: string; text: string }>;
};

try {
  openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const operate = t3("orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write");
  await withT3Script(operate, (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(listing.error);
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;

  // Bot B: AGENTS.md alone (the fake agent reads it when a session starts, like Codex).
  const slug = "inbox-concierge";
  const folder = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Inbox Concierge", description: "Drafts emails.", avatar: { shape: "squircle", color: "#3b82f6" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa handoff-measure" } };
  const projectId = await withT3Script(operate, (client) => client.ensureProject({ workspaceRoot: folder, title: spec.name }));
  await withT3Script(operate, (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  await withT3Script(operate, (client) => client.writeFile(folder, "AGENTS.md", "# Inbox Concierge\n\nRules: version 1\n"));
  const threadId = await withT3Script(operate, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(operate, (client) => client.pinThread(threadId));
  await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })), { create: true });

  const projection = async () => (await withT3Script(operate, (client) => client.threadProjectionJson(threadId))) as Projection;
  const liveSessions = (p: Projection) => p.providerSessions.filter((session) => session.status !== "stopped" && session.status !== "error");
  const runOf = (p: Projection, messageId: string) => p.runs.find((run) => run.userMessageId === messageId) ?? null;
  const sessionOfRun = (p: Projection, runId: string) => {
    const attempt = p.attempts.find((candidate) => candidate.runId === runId);
    const thread = p.providerThreads.find((candidate) => candidate.id === attempt?.providerThreadId);
    const session = p.providerSessions.find((candidate) => candidate.id === thread?.providerSessionId) ?? null;
    return { providerThreadId: thread?.id ?? null, nativeThread: thread?.nativeThreadRef?.nativeId ?? null, providerSessionId: thread?.providerSessionId ?? null, session: session === null ? null : { id: session.id, status: session.status, createdAt: session.createdAt, updatedAt: session.updatedAt } };
  };
  const replyTo = (p: Projection, messageId: string) => {
    const run = runOf(p, messageId);
    if (run === null) return null;
    const index = p.messages.findIndex((message) => message.id === messageId);
    return p.messages.slice(index + 1).find((message) => message.role === "assistant")?.text ?? null;
  };
  const tokenOf = (reply: string | null) => /this session \(([0-9a-f]{8})\)/.exec(reply ?? "")?.[1] ?? null;
  const until = async <A>(label: string, read: () => Promise<A | null | undefined | false>, ms = 30_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = await read();
      if (value) return value;
      if (Date.now() > deadline) throw new Error(`timed out: ${label}`);
      await sleep(250);
    }
  };
  const ownerSend = async (text: string) => withT3Script(operate, (client) => client.send(threadId, text));
  const done = (messageId: string) => until(`run of ${messageId} done`, async () => {
    const p = await projection();
    const run = runOf(p, messageId);
    return run !== null && ["completed", "failed", "cancelled", "interrupted"].includes(run.status) ? p : null;
  }, 60_000);
  const restart = async () => {
    const outcome = await withT3Script(operate, (client) => client.restartIdleSession(threadId));
    const after = await until("no live session after the restart", async () => {
      const p = await projection();
      return liveSessions(p).length === 0 ? p : null;
    });
    return { outcome, after };
  };
  let deliveries = 0;
  const deliver = async (text: string) => {
    deliveries += 1;
    const messageId = `handoff-measure-msg-${deliveries}-${Date.now()}`;
    await withT3Script(operate, (client) => client.deliver({ threadId, messageId, commandId: `handoff-measure-cmd-${deliveries}-${Date.now()}`, text, senderThreadId: threadId }));
    return messageId;
  };

  // ---- 1. a session, a persona change, restart, verify, start --------------------------------
  const first = await ownerSend("/persona");
  const p1 = await done(first);
  const token1 = tokenOf(replyTo(p1, first));
  const s1 = sessionOfRun(p1, runOf(p1, first)!.id);
  check("1: the owner's first run read AGENTS.md v1", (replyTo(p1, first) ?? "").includes("Rules: version 1"));
  info("1: session of the owner's run", { token: token1, ...s1, sessions: p1.providerSessions.map((session) => ({ id: session.id, status: session.status, createdAt: session.createdAt })) });

  await withT3Script(operate, (client) => client.writeFile(folder, "AGENTS.md", "# Inbox Concierge\n\nRules: version 2\n"));
  const { outcome, after: p2 } = await restart();
  check("1: restartIdleSession restarted the quiet thread", outcome === "restarted", outcome);
  info("1: after the restart (detach)", { bound: p2.providerSessions.map((session) => ({ id: session.id, status: session.status })), providerThreads: p2.providerThreads.map((thread) => ({ id: thread.id, providerSessionId: thread.providerSessionId, status: thread.status })) });
  const baselineOrdinal = Math.max(0, ...p2.runs.map((run) => run.ordinal));

  const m1 = await deliver("/persona");
  const p3 = await done(m1);
  const r1 = runOf(p3, m1)!;
  const s3 = sessionOfRun(p3, r1.id);
  const token3 = tokenOf(replyTo(p3, m1));
  check("1: the delivery's run started (start_immediately on a quiet thread), next in order", r1.ordinal === baselineOrdinal + 1 && r1.status === "completed", { ordinal: r1.ordinal, baselineOrdinal, status: r1.status });
  check("1: the delivered run read AGENTS.md v2 (the restarted session reads the current persona)", (replyTo(p3, m1) ?? "").includes("Rules: version 2"));
  check("1: the delivered run ran in a new agent session (fake agent's session token)", token3 !== null && token3 !== token1, { token1, token3 });
  info("1: session of the delivered run", { ...s3 });
  info("2: does T3 bind a new provider session id after a detach? (no: the provider thread keeps its id)", { before: s1.providerSessionId, after: s3.providerSessionId, same: s3.providerSessionId === s1.providerSessionId });
  check("2: the session record T3 binds is new: created after the delivery was dispatched (run requestedAt)", s3.session !== null && Date.parse(s3.session.createdAt) >= Date.parse((r1 as unknown as { requestedAt: string }).requestedAt), { requestedAt: (r1 as unknown as { requestedAt: string }).requestedAt, sessionCreatedAt: s3.session?.createdAt, before: s1.session?.createdAt });
  check("2: the native thread changed (the fake agent's own session id)", s3.nativeThread !== s1.nativeThread, { before: s1.nativeThread, after: s3.nativeThread });
  info("2: the delivered message as T3 stored it", (p3 as unknown as { messages: Array<Record<string, unknown>> }).messages.find((message) => message.id === m1));

  // ---- 3. the staged race ---------------------------------------------------------------------
  // (a) without a counter: restart; the owner's message lands; the delivery lands next.
  await restart();
  const owner = await ownerSend(`/script ${JSON.stringify({ steps: [{ wait: 2500 }, { say: "owner run done" }] })}`);
  const m2 = await deliver("/persona");
  const p4 = await projection();
  const r2 = runOf(p4, m2);
  check("3a: T3 queues the delivery's start behind the owner's run (no refusal)", r2?.status === "queued", r2);
  const pOwner = await done(owner);
  const ownerSession = sessionOfRun(pOwner, runOf(pOwner, owner)!.id);
  const p5 = await done(m2);
  const r2done = runOf(p5, m2)!;
  const s5 = sessionOfRun(p5, r2done.id);
  check("3a (the race is real): without a counter the delivery runs in the owner's session (same native session)", s5.nativeThread === ownerSession.nativeThread, { owner: ownerSession.nativeThread, delivery: s5.nativeThread });
  info("3a: the session's createdAt vs the delivery's requestedAt (no use as a check: the owner's session started after both dispatches)", { sessionCreatedAt: s5.session?.createdAt, requestedAt: (r2done as unknown as { requestedAt: string }).requestedAt });
  check("3a: the verification by run order sees it: a run came between the restart and the delivery", p5.runs.some((run) => run.userMessageId === owner && run.ordinal < r2done.ordinal));
  info("3a: tokens", { delivery: tokenOf(replyTo(p5, m2)) });

  // (b) with the counter: restart; owner lands; delivery is queued -> cancel it; wait idle; restart; deliver again.
  await restart();
  const owner2 = await ownerSend(`/script ${JSON.stringify({ steps: [{ wait: 2500 }, { say: "owner run 2 done" }] })}`);
  const m3 = await deliver("/persona");
  const p6 = await projection();
  const r3 = runOf(p6, m3);
  check("3b: the delivery is seen queued right after its dispatch", r3?.status === "queued", r3);
  if (r3) await withT3Script(operate, (client) => client.cancelQueuedRun(threadId, r3.id));
  const p7 = await until("the queued delivery cancelled", async () => {
    const p = await projection();
    const run = runOf(p, m3);
    return run === null || run.status !== "queued" ? p : null;
  });
  info("3b: the cancelled delivery's run (null: T3 removed it)", runOf(p7, m3));
  info("3b: the cancelled delivery's message stays in the thread?", { inMessages: p7.messages.some((message) => message.id === m3) });
  const pOwner2 = await done(owner2);
  const ownerSession2 = sessionOfRun(pOwner2, runOf(pOwner2, owner2)!.id);
  await restart();
  const baseline2 = Math.max(0, ...(await projection()).runs.map((run) => run.ordinal));
  const m4 = await deliver("/persona");
  const p8 = await done(m4);
  const r4 = runOf(p8, m4)!;
  const s8 = sessionOfRun(p8, r4.id);
  check("3b: the second delivery starts next in order, in a session that is not the owner's", r4.ordinal > baseline2 && p8.runs.every((run) => run.ordinal <= baseline2 || run.ordinal >= r4.ordinal) && s8.nativeThread !== ownerSession2.nativeThread && s8.session !== null && Date.parse(s8.session.createdAt) >= Date.parse((r4 as unknown as { requestedAt: string }).requestedAt), { ordinal: r4.ordinal, baseline2, owner: ownerSession2.nativeThread, delivery: s8.nativeThread, sessionCreatedAt: s8.session?.createdAt });
  check("3b: and the agent says it is a new session", tokenOf(replyTo(p8, m4)) !== null);

  // (c) the same message id again after a cancel: does T3 take it (replay) or refuse it?
  let reused: string;
  try {
    await withT3Script(operate, (client) => client.deliver({ threadId, messageId: m3, commandId: `handoff-measure-reuse-${Date.now()}`, text: "/persona", senderThreadId: threadId }));
    const p9 = await projection();
    reused = `accepted: runs for that message ${p9.runs.filter((run) => run.userMessageId === m3).map((run) => run.status).join(",")}`;
  } catch (error) {
    reused = `refused: ${error instanceof Error ? error.message : String(error)}`;
  }
  info("3c: re-dispatching a cancelled delivery's message id", reused);
  await done(m3).catch(() => null);

  // ---- 4. reserve, restart, verify, release: T3's defer_start holds the thread while the session restarts.
  // The owner's message lands AFTER the reservation and BEFORE the restart: it must queue behind the delivery.
  const before4 = await projection();
  const lastNative = sessionOfRun(before4, before4.runs.at(-1)!.id).nativeThread;
  const baseline4 = Math.max(0, ...before4.runs.map((run) => run.ordinal));
  deliveries += 1;
  const m5 = `handoff-measure-msg-${deliveries}-${Date.now()}`;
  await withT3Script(operate, (client) => client.deliver({ threadId, messageId: m5, commandId: `handoff-measure-cmd-${deliveries}-${Date.now()}`, text: "/persona", senderThreadId: threadId, mode: "reserve" }));
  const p10 = await projection();
  const r5 = runOf(p10, m5);
  check("4: a reserve delivery on a quiet thread waits, preparing, next in order", r5?.status === "preparing" && r5.ordinal > baseline4 && p10.runs.every((run) => run.ordinal <= baseline4 || run.userMessageId === m5), r5);
  info("4: live sessions while reserved (before the detach)", liveSessions(p10).map((session) => session.id));
  const owner3 = await ownerSend("/persona");
  const p11 = await projection();
  check("4: the owner's message that lands now queues behind the reserved delivery", runOf(p11, owner3)?.status === "queued", runOf(p11, owner3));
  await withT3Script(operate, (client) => client.detachSessions(threadId));
  const p12 = await until("no live session while reserved", async () => {
    const p = await projection();
    return liveSessions(p).length === 0 ? p : null;
  });
  check("4: the detach leaves the reserved run preparing (nothing started)", runOf(p12, m5)?.status === "preparing", runOf(p12, m5));
  await withT3Script(operate, (client) => client.releasePreparedRun(threadId, r5!.id));
  const p13 = await done(m5);
  const s13 = sessionOfRun(p13, r5!.id);
  const reply5 = replyTo(p13, m5);
  check("4: release starts the delivery; it completes in a new agent session", runOf(p13, m5)?.status === "completed" && s13.nativeThread !== lastNative && tokenOf(reply5) !== null, { status: runOf(p13, m5)?.status, before: lastNative, after: s13.nativeThread });
  const p14 = await done(owner3);
  const ownerRun3 = runOf(p14, owner3)!;
  check("4: the owner's queued message runs after the delivery, in the delivery's session", ownerRun3.ordinal > r5!.ordinal && sessionOfRun(p14, ownerRun3.id).nativeThread === s13.nativeThread, { ownerOrdinal: ownerRun3.ordinal, delivery: r5!.ordinal });
  info("4: the synthetic preparation item T3 adds to a reserved run", (p13 as unknown as { turnItems: Array<{ runId: string; type: string; title: string | null; input?: string }> }).turnItems.filter((item) => item.runId === r5!.id && item.type === "command_execution").map((item) => ({ title: item.title, input: item.input })));

  // ---- 5. a reserve delivery while a run is active: T3 queues it (like start) -------------------
  const owner4 = await ownerSend(`/script ${JSON.stringify({ steps: [{ wait: 2500 }, { say: "owner run 4 done" }] })}`);
  deliveries += 1;
  const m6 = `handoff-measure-msg-${deliveries}-${Date.now()}`;
  await withT3Script(operate, (client) => client.deliver({ threadId, messageId: m6, commandId: `handoff-measure-cmd-${deliveries}-${Date.now()}`, text: "/persona", senderThreadId: threadId, mode: "reserve" }));
  const p15 = await projection();
  check("5: a reserve delivery behind an active run is queued, so the worker cancels it and tries later", runOf(p15, m6)?.status === "queued", runOf(p15, m6));
  if (runOf(p15, m6)) await withT3Script(operate, (client) => client.cancelQueuedRun(threadId, runOf(p15, m6)!.id));
  await done(owner4);
  const p16 = await projection();
  check("5: the cancelled reservation never ran", runOf(p16, m6) === null || runOf(p16, m6)?.status === "cancelled", runOf(p16, m6));

  // ---- 6. ending a reservation that must not start: interrupt a preparing run --------------------
  deliveries += 1;
  const m7 = `handoff-measure-msg-${deliveries}-${Date.now()}`;
  await withT3Script(operate, (client) => client.deliver({ threadId, messageId: m7, commandId: `handoff-measure-cmd-${deliveries}-${Date.now()}`, text: "/persona", senderThreadId: threadId, mode: "reserve" }));
  const r7 = runOf(await projection(), m7);
  check("6: reserved", r7?.status === "preparing", r7);
  let interrupted: string;
  try {
    await withT3Script(operate, (client) => client.interruptRun(threadId, r7!.id, "OpenBots: the handoff couldn't start fresh"));
    interrupted = "accepted";
  } catch (error) {
    interrupted = `refused: ${error instanceof Error ? error.message : String(error)}`;
  }
  info("6: run.interrupt on a reserved (preparing) run", interrupted);
  const p17 = await until("the reserved run ended", async () => {
    const p = await projection();
    const run = runOf(p, m7);
    return run === null || run.status !== "preparing" ? p : null;
  }, 15_000).catch(() => null);
  info("6: the reserved run after the interrupt", p17 === null ? "still preparing after 15 s" : runOf(p17, m7));
  check("6: an interrupted reservation never ran (no reply)", p17 !== null && replyTo(p17, m7) === null);
  // The queue: does the hold (Stop holds the queue) leave the thread usable? An owner message now.
  const after6 = await ownerSend("/persona");
  const p18 = await done(after6).catch(() => null);
  info("6: an owner message after that interrupt", p18 === null ? "did not finish" : runOf(p18, after6));
  check("6: the chat is usable after the interrupted reservation", p18 !== null && runOf(p18, after6)?.status === "completed");

  // ---- 7. a reservation across a server restart (the launcher stops mid-reservation) -------------
  deliveries += 1;
  const m8 = `handoff-measure-msg-${deliveries}-${Date.now()}`;
  await withT3Script(operate, (client) => client.deliver({ threadId, messageId: m8, commandId: `handoff-measure-cmd-${deliveries}-${Date.now()}`, text: "/persona", senderThreadId: threadId, mode: "reserve" }));
  check("7: reserved", runOf(await projection(), m8)?.status === "preparing");
  openbots("stop");
  openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const operate2 = t3("orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write");
  const projection2 = async () => (await withT3Script(operate2, (client) => client.threadProjectionJson(threadId))) as Projection;
  await sleep(3000);
  const p19 = await projection2();
  info("7: the reservation after the server restarted", runOf(p19, m8));
  const r8 = runOf(p19, m8);
  if (r8 !== null && r8.status === "preparing") {
    let cancelled: string;
    try {
      await withT3Script(operate2, (client) => client.interruptRun(threadId, r8.id, "OpenBots: a handoff reservation the launcher no longer holds"));
      cancelled = "interrupt accepted";
    } catch (error) {
      cancelled = `interrupt refused: ${error instanceof Error ? error.message : String(error)}`;
    }
    await sleep(2000);
    info("7: the sweep's interrupt of a leftover reservation", { cancelled, run: runOf(await projection2(), m8) });
  }
  check("7: a leftover reservation never ran", replyTo(await projection2(), m8) === null);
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
  else fs.rmSync(scratch, { recursive: true, force: true });
}
say(failures === 0 ? "handoff delivery measurement: all checks passed" : `handoff delivery measurement: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
