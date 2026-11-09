#!/usr/bin/env node
/**
 * End-to-end fake-agent runs against a running T3 server (the isolated dev
 * server, never the user's 3773/3774): creates a non-git project, launches a
 * thread on the fake provider in `approval-required`, sends a prompt, answers
 * approvals, questions and secret cards headlessly, and checks the turn
 * items. No model is called. Talks to T3 only through the adapter's script
 * client (`@open-bots/t3-adapter/script`). Usually started through
 * scripts/smoke-fake.mjs, which issues short-lived bearers and passes them in
 * the environment (OPEN_BOTS_SMOKE_TOKEN; OPEN_BOTS_SMOKE_MANAGE_TOKEN for
 * --instance-op):
 *
 *   npm run smoke:fake                               one echo turn (the Phase 0 smoke)
 *   npm run smoke:fake -- --prompt "/approve send it" --decision decline
 *   npm run smoke:fake -- --script demo              the script's qa runs, with expectations
 *   npm run smoke:fake -- --all                      every bundled script's qa runs
 *   npm run smoke:fake -- --all --record             … and write fixtures/<script>.<run>.json
 *   npm run smoke:fake -- --worktree-agent --all     run *this* checkout's agent (see README)
 *   npm run smoke:fake -- --cleanup [--instance fake] stop idle agent processes of old smoke threads
 *
 * Direct: OPEN_BOTS_SMOKE_TOKEN=… node packages/fake-agent/src/smoke.ts --url http://127.0.0.1:4773 …
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { replayMismatch } from "@open-bots/t3-adapter/fixtures";
import { withT3Script, type ScriptClient } from "@open-bots/t3-adapter/script";
import { RUNTIME_MODES } from "@open-bots/t3-adapter/types";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { checkExpect } from "./dev/expect.ts";
import { assertWorktreeInstance, isWorktreeInstance, processAlive, staleInstances } from "./dev/instance.ts";
import { summarize, TERMINAL_RUN_STATUSES } from "./dev/projection.ts";
import { FAKE_SECRET_VALUE, Responder, type ResponseAction } from "./dev/respond.ts";
import {
  FIXTURE_DIR,
  FIXTURE_FORMAT,
  replayFixture,
  scrubStrings,
  serializeFixture,
  type FakeFixture,
} from "./fixtures.ts";
import { BUNDLED_SCRIPT_DIR, listScripts, loadScript } from "./script/catalog.ts";
import type { QaExpect, QaResponses } from "./script/types.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    url: { type: "string", default: "http://127.0.0.1:4773" },
    prompt: { type: "string" },
    script: { type: "string" },
    run: { type: "string" },
    all: { type: "boolean", default: false },
    record: { type: "boolean", default: false },
    fixtures: { type: "string", default: FIXTURE_DIR },
    instance: { type: "string", default: "fake" },
    model: { type: "string", default: "default" },
    workspace: {
      type: "string",
      default: NodePath.join(
        process.env.OPEN_BOTS_DEV_DIR ?? NodePath.join(NodeOS.homedir(), "opne-bots-dev"),
        "projects",
        "smoke",
      ),
    },
    decision: { type: "string" },
    "instance-op": { type: "string" },
    agent: { type: "string" },
    "keep-sessions": { type: "boolean", default: false },
    cleanup: { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
    timeout: { type: "string", default: "120" },
    // Session-lifecycle cases (also part of --all): first-message, burst, stop-send.
    case: { type: "string", multiple: true },
    sessions: { type: "string", default: "10" },
  },
});
// Bearers come from the environment so they never show up in `ps`.
const token = process.env.OPEN_BOTS_SMOKE_TOKEN;
if (!token) throw new Error("OPEN_BOTS_SMOKE_TOKEN is not set (run through `npm run smoke:fake`)");
const url = values.url.replace(/\/$/, "");
const port = Number(new URL(url).port || "80");
if (port === 3773 || port === 3774) {
  throw new Error(`port ${port} belongs to the user's live T3; use the isolated server (4773)`);
}
const log = (message: string) => process.stderr.write(`[smoke] ${message}\n`);
const verbose = (message: string) => {
  if (values.verbose) log(message);
};

/** One RPC session with `bearer` (default: the run's) for `body`. */
const script = <A, E>(body: (t3: ScriptClient) => Effect.Effect<A, E>, bearer: string = token): Promise<A> =>
  withT3Script({ url, token: bearer }, body);

async function serverVersion(): Promise<string | null> {
  try {
    const response = await fetch(`${url}/.well-known/t3/environment`);
    return ((await response.json()) as { serverVersion?: string }).serverVersion ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Runs

interface Plan {
  readonly script: string;
  readonly run: string;
  readonly prompt: string;
  readonly respond: QaResponses;
  readonly expect: QaExpect;
}

function overrideDecision(respond: QaResponses): QaResponses {
  return values.decision === undefined
    ? respond
    : { ...respond, approvals: [values.decision === "decline" ? "decline" : "accept"] };
}

function plans(): ReadonlyArray<Plan> {
  const forScript = (name: string, only?: string): ReadonlyArray<Plan> => {
    const script = loadScript(name);
    const runs = script.qa.length > 0 ? script.qa : [{ name: "default", respond: {}, expect: {} }];
    const selected = only === undefined ? runs : runs.filter((run) => run.name === only);
    if (selected.length === 0) throw new Error(`${name} has no qa run "${only}"`);
    return selected.map((run) => ({
      script: name,
      run: run.name,
      prompt: `/script ${name}`,
      respond: overrideDecision(run.respond),
      expect: run.expect,
    }));
  };
  if (values.all) {
    return listScripts([BUNDLED_SCRIPT_DIR]).flatMap((listing) => {
      if (listing.error !== undefined) throw new Error(listing.error);
      return forScript(listing.name);
    });
  }
  if (values.script !== undefined) return forScript(values.script, values.run);
  const prompt = values.prompt ?? "hello from the open-bots smoke test";
  return [
    {
      script: "prompt",
      run: "default",
      prompt,
      respond: overrideDecision({}),
      expect: { run: "completed", items: ["assistant_message"] },
    },
  ];
}

interface TurnResult {
  readonly plan: Plan;
  readonly ok: boolean;
  readonly failures: ReadonlyArray<string>;
  readonly threadId: string;
  readonly runStatus: string | null;
  readonly itemTypes: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<string>;
  readonly approvals: number;
  readonly questions: number;
  readonly secrets: number;
  readonly streamingEvents: number;
  readonly finalText: string;
  readonly elapsedMs: number;
  readonly stream: ReadonlyArray<unknown>;
  readonly final: unknown;
}

/** Keep recording this long after the run settles, for trailing item updates. */
const SETTLE_GRACE_MS = 1_000;

/** The thread a turn is running in, for the signal handler. */
let activeThread: string | null = null;

const answer = (t3: ScriptClient, threadId: string, action: ResponseAction) => {
  verbose(`answer ${JSON.stringify(action.type === "secret" ? { ...action, answer: action.answer === "decline" ? "decline" : "save" } : action)}`);
  switch (action.type) {
    case "approval":
      return t3.respond(threadId, action.requestId, action.decision);
    case "answers":
      return t3.answer(threadId, action.requestId, action.answers);
    case "secret":
      return t3.answerSecret(threadId, action.turnItemId, action.answer);
  }
};

const runTurn = (t3: ScriptClient, projectId: string, plan: Plan) => {
  const threadId = NodeCrypto.randomUUID();
  return Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    log(`${plan.script}.${plan.run}: thread ${threadId}`);
    activeThread = threadId;
    // No first message: the recording starts from the empty thread's snapshot,
    // and the prompt goes out with `send` once that snapshot is in.
    yield* t3.launchThread({
      threadId,
      projectId,
      title: `Fake: ${plan.script}.${plan.run}`,
      model: { instanceId: values.instance, model: values.model },
      runtimeMode: RUNTIME_MODES.supervised,
    });
    const stream: Array<unknown> = [];
    const responder = new Responder(plan.respond);
    const settled = yield* Deferred.make<void>();
    let dispatched = false;
    let settling = false;
    let streamingEvents = 0;

    yield* t3.recordThread(threadId).pipe(
      Stream.interruptWhen(Deferred.await(settled)),
      Stream.runForEach(({ raw, view }) =>
        Effect.gen(function* () {
          stream.push(raw);
          const item = raw as { kind?: string; event?: { type?: string; payload?: { type?: string } } };
          if (item.kind === "event" && item.event?.type === "turn-item.updated" && item.event.payload?.type === "assistant_message") {
            streamingEvents += 1;
          }
          if (view === null || (item.kind !== "snapshot" && item.kind !== "event")) return;
          if (!dispatched) {
            dispatched = true;
            yield* t3.send(threadId, plan.prompt);
            const after = plan.respond.interruptAfterMs;
            if (after !== undefined) {
              yield* Effect.forkScoped(
                Effect.sleep(`${after} millis`).pipe(
                  Effect.andThen(Effect.sync(() => verbose("interrupt"))),
                  Effect.andThen(t3.interrupt(threadId)),
                ),
              );
            }
            return;
          }
          for (const action of responder.next(view)) yield* answer(t3, threadId, action);
          verbose(`${item.kind} run=${view.runStatus ?? "-"} items=${view.items.length}`);
          if (!settling && view.runStatus !== null && TERMINAL_RUN_STATUSES.includes(view.runStatus)) {
            settling = true;
            yield* Effect.forkScoped(
              Effect.sleep(`${SETTLE_GRACE_MS} millis`).pipe(Effect.andThen(Deferred.succeed(settled, undefined))),
            );
          }
        }),
      ),
      Effect.timeout(`${Number(values.timeout)} seconds`),
    );

    const view = yield* t3.thread(threadId);
    const summary = summarize(view);
    const stats = {
      streamingEvents,
      approvals: responder.approvals,
      questions: responder.questions,
      secrets: responder.secrets,
    };
    const failures = [...checkExpect(view, stats, plan.expect)];
    const result: TurnResult = {
      plan,
      ok: failures.length === 0,
      failures,
      threadId,
      runStatus: summary.runStatus,
      itemTypes: summary.itemTypes,
      tools: summary.tools,
      ...stats,
      finalText: summary.text,
      elapsedMs: (yield* Clock.currentTimeMillis) - started,
      stream,
      final: yield* t3.threadProjectionJson(threadId),
    };
    return result;
  }).pipe(
    Effect.scoped,
    // Also on failure or timeout: never leave the thread's agent process behind.
    Effect.ensuring(
      values["keep-sessions"] ? Effect.void : releaseThread(t3, threadId, { stopActive: true }).pipe(Effect.asVoid),
    ),
    Effect.ensuring(Effect.sync(() => (activeThread = null))),
  );
};

type Released = { readonly released: boolean; readonly active: boolean };

/**
 * Ends a thread's provider sessions. T3 keeps an ACP agent process per thread
 * alive after its run settles (~110 MB each), so smoke threads detach theirs;
 * a later message on the thread attaches a fresh one. A thread with a running
 * turn is interrupted first (`stopActive`, for our own threads) or left alone.
 */
const releaseThreadOn = Effect.fn("releaseThreadOn")(function* (t3: ScriptClient, threadId: string, options: { readonly stopActive: boolean }) {
    let view = yield* t3.thread(threadId);
    if (view.running) {
      if (!options.stopActive) return { released: false, active: true } satisfies Released;
      yield* t3.interrupt(threadId);
      for (let attempt = 0; attempt < 25 && view.running; attempt += 1) {
        yield* Effect.sleep("200 millis");
        view = yield* t3.thread(threadId);
      }
    }
    yield* t3.detachSessions(threadId);
    return { released: true, active: false } satisfies Released;
  }, Effect.timeout("20 seconds"));

/** `releaseThreadOn` with this run's socket, or a fresh one if that socket is gone. */
const releaseThread = (t3: ScriptClient, threadId: string, options: { readonly stopActive: boolean }): Effect.Effect<Released> =>
  releaseThreadOn(t3, threadId, options).pipe(
    Effect.catchCause(() =>
      Effect.tryPromise({
        try: () => script((fresh) => releaseThreadOn(fresh, threadId, options)),
        catch: (cause) => new CaseError({ message: `a fresh connection could not release it either: ${String(cause)}` }),
      }),
    ),
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        log(`could not release thread ${threadId}: ${String(cause).split("\n")[0]}`);
        return { released: false, active: false };
      }),
    ),
  );

/**
 * Detaches the sessions of every smoke-project thread on exactly `instance`.
 * Threads with a running turn are skipped unless `stopActive` (only for an
 * instance this invocation owns and is about to remove).
 */
const releaseInstanceThreads = Effect.fn("releaseInstanceThreads")(function* (t3: ScriptClient, projectId: string, instance: string, stopActive: boolean) {
    const threads = (yield* t3.listThreads).filter(
      (thread) => thread.projectId === projectId && thread.providerInstanceId === instance,
    );
    let released = 0;
    let active = 0;
    for (const thread of threads) {
      if (!stopActive && thread.activeRunId !== null) {
        active += 1;
        continue;
      }
      const result = yield* releaseThread(t3, thread.id, { stopActive });
      if (result.released) released += 1;
      if (result.active) active += 1;
    }
    log(
      `${instance}: ${threads.length} smoke threads, ${released} released` +
        (active > 0 ? `, ${active} with a running turn left alone` : ""),
    );
  });

// ---------------------------------------------------------------------------
// Session-lifecycle cases: how bot-web and QA scripts drive the fake agent
// (a thread's first message, many sessions at once, Stop then a new message).

const CASES = ["first-message", "burst", "stop-send", "restart"] as const;
type CaseName = (typeof CASES)[number];

interface CaseResult {
  readonly name: CaseName;
  readonly ok: boolean;
  readonly failures: ReadonlyArray<string>;
  readonly threads: ReadonlyArray<string>;
  readonly elapsedMs: number;
}

class CaseError extends Schema.TaggedError<CaseError>()("CaseError", { message: Schema.String }) {}

const inline = (steps: ReadonlyArray<Record<string, unknown>>) => `/script ${JSON.stringify({ steps })}`;

/** Sends `text` and waits for the turn it starts to settle; fails if it never does. */
const sendAndSettle = Effect.fn("sendAndSettle")(function* (t3: ScriptClient, threadId: string, text: string, timeoutMs = 20_000) {
    const before = (yield* t3.thread(threadId)).userMessages;
    yield* t3.send(threadId, text);
    for (let waited = 0; waited < timeoutMs; waited += 250) {
      yield* Effect.sleep("250 millis");
      const view = yield* t3.thread(threadId);
      if (view.userMessages > before && !view.running) return view;
    }
    const view = yield* t3.thread(threadId);
    return yield* new CaseError({ message: `no settled turn after ${timeoutMs} ms (run ${view.runStatus ?? "none"})` });
  });

/** Checks that the latest turn completed and its reply carries `marker`. */
type CaseView = {
  readonly runStatus: string | null;
  readonly items: ReadonlyArray<{ readonly type: string; readonly text: string | null }>;
};

/** Assistant messages after the thread's last user message (the latest turn's replies). */
function latestReplies(view: CaseView): ReadonlyArray<string> {
  const lastUser = view.items.findLastIndex((item) => item.type === "user_message");
  return view.items
    .slice(lastUser + 1)
    .filter((item) => item.type === "assistant_message")
    .map((item) => (item.text ?? "").trim());
}

/** True if a reply in the thread starts with `marker` (an echo that merely quotes it does not count). */
const hasReply = (view: CaseView, marker: string) =>
  view.items.some((item) => item.type === "assistant_message" && (item.text ?? "").trim().startsWith(marker));

/** Checks that the latest turn completed and one of its replies starts with `marker`. */
function replied(view: CaseView, marker: string): ReadonlyArray<string> {
  const failures: Array<string> = [];
  if (view.runStatus !== "completed") failures.push(`run ended ${view.runStatus ?? "never"}`);
  const replies = latestReplies(view);
  if (!replies.some((reply) => reply.startsWith(marker))) {
    failures.push(`no reply starting with ${JSON.stringify(marker)} (got ${JSON.stringify(replies.join(" | ").slice(0, 120))})`);
  }
  return failures;
}

const runCase = (t3: ScriptClient, projectId: string, name: CaseName) => {
  const threads: Array<string> = [];
  /** Replies that must still be in their thread when the case ends (ids colliding across threads move items). */
  const expected: Array<{ readonly threadId: string; readonly marker: string; readonly label: string }> = [];
  const launch = Effect.fn("launch")(function* (title: string) {
      const threadId = NodeCrypto.randomUUID();
      threads.push(threadId);
      yield* t3.launchThread({
        threadId,
        projectId,
        title: `Fake case: ${title}`,
        model: { instanceId: values.instance, model: values.model },
        runtimeMode: RUNTIME_MODES.supervised,
      });
      return threadId;
    });
  const body = Effect.gen(function* () {
    const failures: Array<string> = [];
    switch (name) {
      case "first-message": {
        // A thread's first message is an inline script that opens with `say`
        // (F1's roster QA), sent right after the launch, three times over.
        for (let round = 1; round <= 3; round += 1) {
          const threadId = yield* launch(`first message ${round}`);
          const marker = `First reply ${round}.`;
          const view = yield* sendAndSettle(t3, threadId, inline([{ say: marker }]));
          failures.push(...replied(view, marker).map((failure) => `round ${round}: ${failure}`));
          expected.push({ threadId, marker, label: `round ${round}` });
        }
        break;
      }
      case "burst": {
        // N sessions start at once; every one must answer its own first message.
        const count = Math.max(1, Number(values.sessions) || 10);
        const threadIds = yield* Effect.forEach(Array.from({ length: count }, (_, index) => index + 1), (index) => launch(`burst ${index}`));
        const outcomes = yield* Effect.forEach(
          threadIds,
          (threadId, index) =>
            sendAndSettle(t3, threadId, inline([{ say: `Burst reply ${index + 1}.` }, { slow: "Checking", ms: 300, as: "tool" }, { say: "Done." }]), 45_000).pipe(
              Effect.map((view) => replied(view, `Burst reply ${index + 1}.`)),
              Effect.catchCause((cause) => Effect.succeed([String(cause).split("\n")[0] ?? "failed"])),
            ),
          { concurrency: "unbounded" },
        );
        outcomes.forEach((outcome, index) => failures.push(...outcome.map((failure) => `session ${index + 1}: ${failure}`)));
        threadIds.forEach((threadId, index) => expected.push({ threadId, marker: `Burst reply ${index + 1}.`, label: `session ${index + 1}` }));
        break;
      }
      case "stop-send": {
        // Stop a long step, then the next message must start and answer: three rounds in each
        // of two threads, interleaved like a QA script driving several Bots (turn N of every
        // thread is where ids collided). Rounds 2 and 3 also detach the session after the
        // Stop, as T3's Direct Stop and QA scripts do, so the next turn runs in a new process.
        const pair = [yield* launch("stop then send A"), yield* launch("stop then send B")];
        for (let step = 0; step < 6; step += 1) {
          const round = Math.floor(step / 2) + 1;
          const threadId = pair[step % 2]!;
          const tag = step % 2 === 0 ? "A" : "B";
          const longSteps = (current: { readonly items: ReadonlyArray<{ readonly type: string; readonly text: string | null }> }) =>
            current.items.filter((item) => item.type === "reasoning" && item.text?.includes("Long step")).length;
          const earlier = longSteps(yield* t3.thread(threadId));
          yield* t3.send(threadId, inline([{ say: `Working ${round}${tag}.` }, { slow: "Long step", ms: 60_000 }]));
          let view = yield* t3.thread(threadId);
          // Stop once this turn's long step is visible (earlier rounds left one each).
          for (let waited = 0; waited < 10_000 && longSteps(view) <= earlier; waited += 200) {
            yield* Effect.sleep("200 millis");
            view = yield* t3.thread(threadId);
          }
          yield* t3.interrupt(threadId);
          for (let waited = 0; waited < 10_000 && view.running; waited += 200) {
            yield* Effect.sleep("200 millis");
            view = yield* t3.thread(threadId);
          }
          if (view.runStatus !== "interrupted") failures.push(`${tag} round ${round}: Stop left the run ${view.runStatus ?? "none"}`);
          if (round > 1) yield* t3.detachSessions(threadId);
          const marker = `Back after stop ${round}${tag}.`;
          const after = yield* sendAndSettle(t3, threadId, inline([{ say: marker }])).pipe(
            Effect.catchCause((cause) => Effect.succeed(null as null | CaseView).pipe(
              Effect.tap(() => Effect.sync(() => failures.push(`round ${round}: ${String(cause).split("\n")[0]}`))),
            )),
          );
          if (after !== null) failures.push(...replied(after, marker).map((failure) => `round ${round}: ${failure}`));
          expected.push({ threadId, marker: `Working ${round}${tag}.`, label: `${tag} round ${round} (stopped turn)` });
          expected.push({ threadId, marker, label: `${tag} round ${round}` });
        }
        break;
      }
      case "restart": {
        // QA-028: after T3 drops a thread's agent process (idle reaping, detach,
        // Stop's restart) the next prompt carries the thread's history before
        // "User message:". The command must still be the latest message.
        const threadId = yield* launch("restart");
        const first = yield* sendAndSettle(t3, threadId, inline([{ say: "Before the restart." }]));
        failures.push(...replied(first, "Before the restart.").map((failure) => `before: ${failure}`));
        expected.push({ threadId, marker: "Before the restart.", label: "before" });
        const rounds = [
          { label: "after restart 1 (/script markdown)", text: "/script markdown", marker: "## Offsite options" },
          { label: "after restart 2 (inline)", text: inline([{ say: "After the second restart." }]), marker: "After the second restart." },
        ];
        for (const round of rounds) {
          yield* t3.detachSessions(threadId);
          const view = yield* sendAndSettle(t3, threadId, round.text);
          failures.push(...replied(view, round.marker).map((failure) => `${round.label}: ${failure}`));
          if (latestReplies(view).some((reply) => reply.includes("[Historical") || reply.includes("You said"))) {
            failures.push(`${round.label}: the reply echoes the history instead of running the command`);
          }
          expected.push({ threadId, marker: round.marker, label: round.label });
        }
        break;
      }
    }
    for (const { threadId, marker, label } of expected) {
      const view = yield* t3.thread(threadId);
      if (!hasReply(view, marker)) failures.push(`${label}: "${marker}" is gone from its thread by the end of the case`);
    }
    return failures;
  });
  return Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    log(`case ${name}: started`);
    const failures = yield* body.pipe(Effect.catchCause((cause) => Effect.succeed([`case failed: ${String(cause).split("\n")[0]}`])));
    const result: CaseResult = {
      name,
      ok: failures.length === 0,
      failures,
      threads,
      elapsedMs: (yield* Clock.currentTimeMillis) - started,
    };
    return result;
  }).pipe(
    Effect.ensuring(
      values["keep-sessions"]
        ? Effect.void
        : Effect.forEach(threads, (threadId) => releaseThread(t3, threadId, { stopActive: true }), { discard: true, concurrency: 4 }),
    ),
  );
};

// ---------------------------------------------------------------------------
// Fixtures

function writeFixture(result: TurnResult, version: string | null): string {
  const home = NodeOS.homedir();
  const replacements: Array<readonly [string, string]> = [
    [values.workspace, "/workspace/fake-smoke"],
    [NodeFS.realpathSync(home), "/home/user"],
    [home, "/home/user"],
    // A --worktree-agent instance id reads as the standard `fake` instance.
    ...(values.instance === "fake" ? [] : ([[values.instance, "fake"]] as const)),
  ];
  const fixture = scrubStrings(
    {
      format: FIXTURE_FORMAT,
      script: result.plan.script,
      run: result.plan.run,
      prompt: result.plan.prompt,
      respond: result.plan.respond,
      t3Version: version,
      recordedAt: new Date().toISOString(),
      summary: {
        runStatus: result.runStatus,
        itemTypes: result.itemTypes,
        tools: result.tools,
        linkedApprovals: summarize(replayFixture({ stream: result.stream })).linkedApprovals,
        approvals: result.approvals,
        questions: result.questions,
        secrets: result.secrets,
        streamingEvents: result.streamingEvents,
      },
      stream: result.stream,
    } satisfies FakeFixture,
    replacements,
  ) as FakeFixture;
  const text = serializeFixture(fixture);
  if (text.includes(FAKE_SECRET_VALUE)) throw new Error("refusing to write a fixture that contains the secret value");
  // Check the file as tests will read it: parsed from JSON and replayed by the
  // adapter, against the server's own final projection.
  const mismatch = replayMismatch((JSON.parse(text) as FakeFixture).stream, scrubStrings(result.final, replacements));
  if (mismatch !== null) throw new Error(`the replayed stream differs from the server's final state at ${mismatch}`);
  NodeFS.mkdirSync(values.fixtures, { recursive: true });
  const file = NodePath.join(values.fixtures, `${result.plan.script}.${result.plan.run}.json`);
  NodeFS.writeFileSync(file, text);
  return file;
}

// ---------------------------------------------------------------------------

const ensureProject = () =>
  script((t3) => t3.ensureProject({ workspaceRoot: values.workspace, title: "Fake-agent smoke" }));

/** Stops and detaches what is left on `instance`, then removes it (own instances only). */
async function removeInstance(instance: string, manageToken: string): Promise<void> {
  assertWorktreeInstance(instance);
  const projectId = await ensureProject();
  await script((t3) => releaseInstanceThreads(t3, projectId, instance, true));
  await script((t3) => t3.removeProviderInstance(instance), manageToken);
  log(`removed provider instance "${instance}"`);
}

const instanceOp = values["instance-op"];
if (instanceOp !== undefined && instanceOp !== "sweep" && !isWorktreeInstance(values.instance)) {
  // Never register over or remove a shared instance (`fake`, `claude-bots`, …).
  try {
    assertWorktreeInstance(values.instance);
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
  }
  process.exit(2);
}
if (instanceOp !== undefined) {
  // Used by scripts/smoke-fake.mjs --worktree-agent around a run. A cleanup
  // must finish once started: a second Ctrl-C would otherwise leave the
  // instance registered (the wrapper also spawns these in their own process
  // group and stops forwarding signals). A stuck call is cut off after 2 min.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => log(`${signal} ignored: finishing the provider-instance ${instanceOp} first`));
  }
  setTimeout(() => {
    log(`--instance-op ${instanceOp} did not finish in 2 minutes`);
    process.exit(1);
  }, 120_000).unref();
  const manageToken = process.env.OPEN_BOTS_SMOKE_MANAGE_TOKEN;
  if (!manageToken) throw new Error("--instance-op needs OPEN_BOTS_SMOKE_MANAGE_TOKEN");
  if (instanceOp === "sweep") {
    // Instances whose wrapper died without cleaning up (SIGKILL, a crash, a
    // closed laptop); a live wrapper's instance is left alone.
    const providers = await script((t3) => t3.providers);
    const stale = staleInstances(
      providers.map((provider) => provider.instanceId),
      processAlive,
    );
    for (const instance of stale) await removeInstance(instance, manageToken);
    log(`sweep: ${stale.length} stale worktree instance(s) removed`);
  } else if (instanceOp === "upsert") {
    const agent = values.agent;
    if (agent === undefined) throw new Error("--instance-op upsert needs --agent <main.ts>");
    assertWorktreeInstance(values.instance);
    log(`registering provider instance "${values.instance}" → ${agent}`);
    await script(
      (t3) =>
        t3.upsertLocalAcpInstance({
          instanceId: values.instance,
          displayName: `Fake agent (${NodePath.basename(NodePath.resolve(agent, "../../../.."))})`,
          commandPath: process.execPath,
          commandArgs: [agent],
          environment: {
            OPEN_BOTS_FAKE_CHUNK_DELAY_MS: "35",
            // `OPEN_BOTS_FAKE_TRACE_DIR=/tmp/x npm run smoke:fake -- --worktree-agent …` traces the agent.
            ...(process.env.OPEN_BOTS_FAKE_TRACE_DIR ? { OPEN_BOTS_FAKE_TRACE_DIR: process.env.OPEN_BOTS_FAKE_TRACE_DIR } : {}),
          },
        }),
      manageToken,
    );
  } else if (instanceOp === "remove") {
    await removeInstance(values.instance, manageToken);
  } else {
    throw new Error(`--instance-op must be sweep, upsert or remove, not ${instanceOp}`);
  }
  process.exit(0);
}

const projectId = await ensureProject();
if (values.cleanup) {
  await script((t3) => releaseInstanceThreads(t3, projectId, values.instance, false));
  process.exit(0);
}

const onlyCases = values.case !== undefined && !values.all && values.script === undefined && values.prompt === undefined;
const todo = onlyCases ? [] : plans();
const cases: ReadonlyArray<CaseName> = values.all ? CASES : (values.case ?? []).map((name) => {
  if (!(CASES as ReadonlyArray<string>).includes(name)) throw new Error(`--case must be one of ${CASES.join(", ")}, not ${name}`);
  return name as CaseName;
});
const version = await serverVersion();

// Ctrl-C / SIGTERM: release the turn's thread on a fresh socket (interrupt,
// then detach) and exit; no further run starts. Repeats (the terminal and the
// wrapper both send one) are ignored; a stuck release is cut off after 30 s.
let stoppedBy: NodeJS.Signals | null = null;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    if (stoppedBy !== null) return;
    stoppedBy = signal;
    const code = signal === "SIGINT" ? 130 : 143;
    setTimeout(() => process.exit(code), 30_000).unref();
    const thread = activeThread;
    log(`${signal}: stopping${thread === null ? "" : ` and releasing thread ${thread}`}…`);
    const release = thread === null ? Promise.resolve() : script((t3) => releaseThread(t3, thread, { stopActive: true }));
    void release.finally(() => process.exit(code));
  });
}

const results: Array<TurnResult> = [];
const caseResults: Array<CaseResult> = [];
await script((t3) =>
  Effect.gen(function* () {
    for (const plan of todo) {
      if (stoppedBy !== null) break;
      const result = yield* runTurn(t3, projectId, plan).pipe(
        Effect.catchCause((cause) =>
          Effect.succeed({
            plan,
            ok: false,
            failures: [`run failed: ${String(cause).split("\n")[0]}`],
            threadId: "",
            runStatus: null,
            itemTypes: [],
            tools: [],
            approvals: 0,
            questions: 0,
            secrets: 0,
            streamingEvents: 0,
            finalText: "",
            elapsedMs: 0,
            stream: [],
            final: null,
          } satisfies TurnResult),
        ),
      );
      results.push(result);
      log(`${plan.script}.${plan.run}: ${result.ok ? "ok" : `FAILED\n  - ${result.failures.join("\n  - ")}`}`);
    }
    for (const name of cases) {
      if (stoppedBy !== null) break;
      const result = yield* runCase(t3, projectId, name);
      caseResults.push(result);
      log(`case ${name}: ${result.ok ? "ok" : `FAILED\n  - ${result.failures.join("\n  - ")}`}`);
    }
  }),
).catch((error: unknown) => {
  if (stoppedBy === null) throw error;
});
// A signal's release ends the process; don't report a half-finished run.
if (stoppedBy !== null) await new Promise(() => undefined);

const written: Array<string> = [];
if (values.record) {
  for (const [index, result] of results.entries()) {
    if (!result.ok) continue;
    try {
      written.push(writeFixture(result, version));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results[index] = { ...result, ok: false, failures: [`not recorded: ${message}`] };
      log(`${result.plan.script}.${result.plan.run}: not recorded: ${message}`);
    }
  }
}

const report = {
  ok: results.every((result) => result.ok) && caseResults.every((result) => result.ok),
  t3Version: version,
  instance: values.instance,
  runs: results.map((result) => ({
    run: `${result.plan.script}.${result.plan.run}`,
    ok: result.ok,
    ...(result.failures.length > 0 ? { failures: result.failures } : {}),
    runStatus: result.runStatus,
    itemTypes: result.itemTypes,
    tools: result.tools,
    approvals: result.approvals,
    questions: result.questions,
    secrets: result.secrets,
    streamingEvents: result.streamingEvents,
    threadId: result.threadId,
    elapsedMs: result.elapsedMs,
    ...(todo.length === 1 ? { finalText: result.finalText } : {}),
  })),
  ...(caseResults.length > 0
    ? {
        cases: caseResults.map((result) => ({
          case: result.name,
          ok: result.ok,
          ...(result.failures.length > 0 ? { failures: result.failures } : {}),
          threads: result.threads.length,
          elapsedMs: result.elapsedMs,
        })),
      }
    : {}),
  ...(written.length > 0 ? { fixtures: written } : {}),
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(report.ok ? 0 : 1);
