/**
 * A small T3 client for Node scripts (smoke tests, verify:bots-permissions,
 * fake-agent and chat fixtures): bearer token, one WebSocket RPC session,
 * plain inputs and outputs, and one error type (T3ScriptError). Runs under
 * Node's type stripping, so it sticks to erasable TypeScript and imports no
 * client-runtime module that touches the browser.
 *
 *   await withT3Script({ url, token }, (t3) => Effect.gen(function* () {
 *     const projectId = yield* t3.ensureProject({ workspaceRoot, title });
 *     const threadId = yield* t3.launchThread({ projectId, title, model, text });
 *     ...
 *   }));
 */
import "./english.ts";
import { applyOrchestrationV2ProjectionEvent } from "@t3tools/client-runtime/state/orchestration-v2-projection";
import { CommandId, MessageId, ProjectId, ProviderSessionId, RunId, RuntimeRequestId, ScheduledTaskId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_HEADER, ORCHESTRATION_PROTOCOL_VERSION } from "@t3tools/contracts/environment";
import { OrchestrationV2ThreadProjection, OrchestrationV2ThreadStreamItem } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WsRpcGroup } from "@t3tools/contracts/rpc";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";

import { toChatItem, toThreadChatView } from "./chatView.ts";
import { requestOver, webSocketOver, type CreateConnection, type HttpAnswer, type HttpRequestInit } from "./checkedTransport.ts";
import { runDraftTurn, type DraftTurnInput, type DraftTurnResult } from "./draftTurn.ts";
import { toT3ProviderInstance, toT3RuntimeMode } from "./modes.ts";
import { userMessagesIn } from "./olderMessages.ts";
import { gatedRespond } from "./approvalGate.ts";
import { toSignInEvent, type SignInEvent, type SignInRecord } from "./signIns.ts";
import { modelRefOf } from "./modelSelection.ts";
import type { CodexApprovalCheck } from "./codexBots.ts";
import { pendingApprovalTarget } from "./policy.ts";
import { toProviderView } from "./providers.ts";
import { toRoutineView, toRoutineWebhook, toUpsertInput, toWebhookDelivery, toWebhookDeliverySummary, toWebhookUpsertInput } from "./routineMapping.ts";
import { toRoutineRuns } from "./routineRuns.ts";
import { scheduledTaskIdOfMessageId } from "./scheduledRuns.ts";
import { SESSION_ALLOWS_REASON, SESSION_RESTART_REASON, sessionAllowsPlan, sessionRestartPlan, type SessionRestartPlan } from "./sessionRestart.ts";
import { seatUsageOf, usageOfThreadRecord } from "./threadUsage.ts";
import { toShellItemView, toThreadSummary } from "./shell.ts";
import { toThreadView, type ThreadItemView, type ThreadView } from "./threadView.ts";
import {
  RUNTIME_MODES,
  type ApprovalDecision,
  type ChatItem,
  type ModelRef,
  type ProviderInstanceInput,
  type ProviderView,
  type RoutineInput,
  type RoutineRunView,
  type RoutineView,
  type RoutineWebhookView,
  type RuntimeModeName,
  type SessionRestartOutcome,
  type ShellItemView,
  type ThreadChatView,
  type ThreadPendingPreview,
  type ThreadSummary,
  type UserMessageOrigin,
  type WebhookDeliverySummaryView,
  type WebhookDeliveryView,
  type WebhookRoutineInput,
} from "./types.ts";
import { toModelSelection } from "./modelSelection.ts";
import { reservedServerReason } from "./reservedHosts.ts";
import { newId } from "./uuid.ts";

export { TERMINAL_RUN_STATUSES } from "./threadView.ts";
export { DraftTurnError, runDraftTurn, type DraftTurnIds, type DraftTurnInput, type DraftTurnOps, type DraftTurnResult } from "./draftTurn.ts";
export { keepEverythingAnswers, RESUME_COMPACTION_ANSWERS } from "./resumeCompaction.ts";
export { runFailureOfChat, codexTurnFailureReason, CODEX_TURN_FAILURE_CODES, runNativeTurnIds, startFailureReason, withRunFailure } from "./codexTurnFailure.ts";
export type { ThreadItemView, ThreadView } from "./threadView.ts";
/** @deprecated names kept for existing scripts: the same plain types as the live thread slice. */
export type ScriptThreadView = ThreadView;
export type ScriptTurnItem = ThreadItemView;

export interface ScriptOptions {
  /** The T3 server, e.g. http://127.0.0.1:4773 (never the user's 3773/3774). */
  readonly url: string;
  /**
   * A bearer from `openbots token` (default scopes: orchestration, filesystem). Provider
   * instance changes need `--scope orchestration:operate --scope providers:manage`.
   */
  readonly token: string;
  /** How long the session's WebSocket ticket may take (default 15 s: `TICKET_TIMEOUT_MS`). */
  readonly ticketTimeoutMs?: number;
  /**
   * The launcher's verdict on a codex-bots call (`POST /v1/codex-bots/approval-check`), as the app's
   * thread.ts gets it. Every accept this client sends goes through the same gate (approvalGate.ts);
   * without it a codex-bots command or file change is never accepted (fail closed).
   */
  readonly codexApprovalCheck?: CodexApprovalCheck;
  /**
   * Opens the connection each request and the session's socket go out on (checkedTransport.ts). The
   * launcher always gives one: it checks that its own server is at the other end before the bearer
   * or the ticket is written. Without it (QA scripts, tests): Node's own `fetch` and `WebSocket`.
   */
  readonly connection?: CreateConnection;
}

/** Every failure of the script client, T3's included (message only, the cause attached). */
export class T3ScriptError extends Schema.TaggedError<T3ScriptError>()("T3ScriptError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
  word: Schema.optional(Schema.String),
}) {}

const isT3ScriptError = Schema.is(T3ScriptError);

const scriptError = (cause: unknown) =>
  isT3ScriptError(cause)
    ? cause
    : new T3ScriptError({
        message:
          cause && typeof cause === "object" && "message" in cause && typeof (cause as { message: unknown }).message === "string"
            ? (cause as { message: string }).message
            : String((cause as { _tag?: unknown })?._tag ?? cause),
        cause,
      });

/** A recorded subscribeThread item: the wire JSON as T3 sent it, plus our view after applying it. */
export interface RecordedThreadItem {
  readonly raw: unknown;
  readonly view: ThreadView | null;
}

/** Plain HTTP against the server's REST surface (outside Effect, wrapped by `http`). */
/**
 * How long the WebSocket ticket may take. A server still starting can take the request and never
 * answer it (rules-e2e: the launcher's answerer asked 20 s into T3's start and waited for good), so
 * a long-lived watcher gets an error to retry on instead of hanging.
 */
const TICKET_TIMEOUT_MS = 15_000;

type Send = (url: string, init: HttpRequestInit) => Promise<HttpAnswer>;

const sendOver = (connection: CreateConnection | undefined): Send => (connection === undefined ? fetch : (url, init) => requestOver(connection, url, init));

const layerWebSocketOver = (connection: CreateConnection | undefined) =>
  connection === undefined
    ? Socket.layerWebSocketConstructorGlobal
    : Layer.succeed(Socket.WebSocketConstructor)((url, protocols) => {
        if (protocols !== undefined && typeof protocols !== "string" && !Array.isArray(protocols)) throw new TypeError("no handshake headers on a checked connection");
        return webSocketOver(connection, url, protocols) as unknown as ReturnType<Socket.WebSocketConstructor["Service"]>;
      });

async function httpJson(send: Send, origin: string, headers: Record<string, string>, method: string, path: string, body?: unknown, timeoutMs?: number): Promise<unknown> {
  const response = await send(`${origin}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
  });
  if (!response.ok) throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
  return response.json();
}

async function httpText(send: Send, origin: string, headers: Record<string, string>, path: string): Promise<string> {
  const response = await send(`${origin}${path}`, { headers });
  if (!response.ok) throw new Error(`GET ${path} failed: ${response.status} ${await response.text()}`);
  return response.text();
}

const decodeTicket = Schema.decodeUnknownEffect(Schema.Struct({ ticket: Schema.String }));
// The JSON codec is what the RPC wire uses (DateTime as ISO strings, …).
const encodeStreamItem = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadStreamItem));
const encodeProjection = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadProjection));

function projectsIn(document: unknown): Array<{ id: string; workspaceRoot: string }> {
  const found: Array<{ id: string; workspaceRoot: string }> = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value !== null && typeof value === "object") {
      const record = value as Record<string, unknown>;
      if (typeof record.id === "string" && typeof record.workspaceRoot === "string") {
        found.push({ id: record.id, workspaceRoot: record.workspaceRoot });
      }
      Object.values(record).forEach(visit);
    }
  };
  visit(document);
  return found;
}

/**
 * `thread.settle` for one thread (QA: settled side chats, scripts/qa/settled-chats-e2e.ts);
 * `settledAtMs` back-dates it, else the server settles it now.
 */
export function settleThreadCommand(threadId: string, settledAtMs?: number) {
  return {
    type: "thread.settle",
    commandId: CommandId.make(newId()),
    threadId: ThreadId.make(threadId),
    ...(settledAtMs === undefined ? {} : { settledAt: DateTime.makeUnsafe(settledAtMs) }),
  } as const;
}

const SEND_MODES = {
  start: { type: "start_immediately" },
  queue: { type: "queue_after_active" },
} as const;

function makeClient(options: ScriptOptions) {
  const origin = options.url.replace(/\/$/, "");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.token}`,
    "Content-Type": "application/json",
    [ORCHESTRATION_PROTOCOL_HEADER]: String(ORCHESTRATION_PROTOCOL_VERSION),
  };
  const send = sendOver(options.connection);
  const http = (method: string, path: string, body?: unknown, timeoutMs?: number) =>
    Effect.tryPromise({ try: () => httpJson(send, origin, headers, method, path, body, timeoutMs), catch: scriptError });
  return Effect.gen(function* () {
    const ticket = yield* http("POST", "/api/auth/websocket-ticket", undefined, options.ticketTimeoutMs ?? TICKET_TIMEOUT_MS).pipe(Effect.flatMap(decodeTicket), Effect.mapError(scriptError));
    const socketUrl = `${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL_VERSION}&wsTicket=${encodeURIComponent(ticket.ticket)}`;
    // Same ping budget as T3's client-runtime (packages/client-runtime/src/rpc/protocol.ts).
    const layerProtocol = Layer.effect(
      RpcClient.Protocol,
      RpcClient.makeProtocolSocket({ pingTimeout: "15 seconds", retryTransientErrors: false }),
    ).pipe(
      Layer.provide(Socket.layerWebSocket(socketUrl).pipe(Layer.provide(layerWebSocketOver(options.connection)))),
      Layer.provide(RpcSerialization.layerJson),
    );
    // Built into the caller's scope, so the socket stays open until withT3Script returns.
    const protocol = yield* Layer.build(layerProtocol);
    const rpc = yield* RpcClient.make(WsRpcGroup).pipe(Effect.provide(protocol));
    const dispatch = (command: Parameters<(typeof rpc)["orchestration.dispatchCommand"]>[0]) =>
      rpc["orchestration.dispatchCommand"](command).pipe(Effect.asVoid, Effect.mapError(scriptError));
    const projection = (threadId: string) =>
      rpc["orchestration.getThreadProjection"]({ threadId: ThreadId.make(threadId) }).pipe(Effect.mapError(scriptError));
    /** The thread's own record alone, without its runs, items or messages. */
    const threadRecord = (threadId: string) =>
      rpc["orchestration.getThreadProjection"]({ threadId: ThreadId.make(threadId), fields: [] }).pipe(Effect.mapError(scriptError));
    // T3 removed `scheduledTasks.list` (#26238): the live list's first value is the current one.
    const scheduledTasks = rpc["scheduledTasks.subscribe"]({}).pipe(
      Stream.runHead,
      Effect.mapError(scriptError),
      Effect.flatMap(Option.match({
        onNone: () => Effect.fail(new T3ScriptError({ message: "the server closed its routine list without one" })),
        onSome: Effect.succeed,
      })),
    );
    const upsertInstance = (instanceId: string, instance: ProviderInstanceInput) =>
      rpc["server.updateSettings"]({
        patch: {},
        providerInstanceMutation: { operation: "upsert", instanceId: ProviderInstanceId.make(instanceId), instance: toT3ProviderInstance(instance) },
      }).pipe(Effect.asVoid, Effect.mapError(scriptError));

    const listProjects = http("GET", "/api/projects").pipe(Effect.map(projectsIn));
    /** Detaches the sessions a plan names: the provider process goes, the thread and its conversation stay. */
    const carryOut = (threadId: string, plan: SessionRestartPlan, reason: string): Effect.Effect<SessionRestartOutcome, T3ScriptError> =>
      plan.kind !== "detach"
        ? Effect.succeed(plan.kind)
        : Effect.forEach(
            plan.sessionIds,
            (sessionId) => dispatch({ type: "provider-session.detach", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId), providerSessionId: ProviderSessionId.make(sessionId), reason }),
            { discard: true },
          ).pipe(Effect.as("restarted" as const));
    /** Requests this session accepted through the gate (a second accept of one is refused, as in the app). */
    const accepted = new Set<string>();

    return {
      listProjects,
      /** The project registered for this folder, else a new one (folder created if missing). */
      ensureProject: Effect.fn("ensureProject")(function* (input: { readonly workspaceRoot: string; readonly title: string }) {
          const existing = (yield* listProjects).find((project) => project.workspaceRoot === input.workspaceRoot);
          if (existing) return ProjectId.make(existing.id);
          const projectId = ProjectId.make(newId());
          yield* http("POST", "/api/projects/mutate", {
            type: "project.create",
            commandId: newId(),
            projectId,
            title: input.title,
            workspaceRoot: input.workspaceRoot,
            createWorkspaceRootIfMissing: true,
          });
          return projectId;
        }),
      /**
       * Creates a thread (one RPC); with `text` its first message starts a run. Defaults to
       * Supervised. Without `text` nothing runs until `send`.
       */
      launchThread: Effect.fn("launchThread")(function* (input: {
        readonly projectId: string;
        readonly title: string;
        readonly model: ModelRef;
        readonly runtimeMode?: RuntimeModeName;
        readonly text?: string;
        readonly threadId?: string;
      }) {
          const runtimeMode = yield* Effect.try({ try: () => toT3RuntimeMode(input.runtimeMode ?? RUNTIME_MODES.supervised), catch: scriptError });
          const threadId = ThreadId.make(input.threadId ?? newId());
          yield* rpc["orchestration.launchThread"]({
            commandId: CommandId.make(newId()),
            threadId,
            projectId: ProjectId.make(input.projectId),
            title: input.title,
            modelSelection: toModelSelection(input.model),
            runtimeMode,
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            ...(input.text === undefined ? {} : { initialMessage: { text: input.text, attachments: [] } }),
          }).pipe(Effect.mapError(scriptError));
          return threadId;
        }),
      /** Pins a thread (a Bot's home thread is its pinned thread). */
      pinThread: (threadId: string) => dispatch({ type: "thread.pin", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId) }),
      /** Settles a thread (`thread.settle`), at `settledAtMs` if given (QA). */
      settleThread: (threadId: string, settledAtMs?: number) => dispatch(settleThreadCommand(threadId, settledAtMs)),
      /**
       * The shell as a client that opts in to `shellOlderSettled` sees it (bot-web's runtime does):
       * the thread ids its first snapshot holds and its `olderSettled` cut and per-project counts.
       */
      olderSettledShell: rpc["orchestration.subscribeShell"]({ omitOlderSettled: true }).pipe(
        Stream.filter((item) => item.kind === "snapshot"),
        Stream.take(1),
        Stream.runCollect,
        Effect.map((items) => {
          const first = [...items][0] as { snapshot?: { threads: ReadonlyArray<{ id: unknown; deletedAt?: unknown }>; olderSettled?: { before: string; counts: ReadonlyArray<{ projectId: unknown; count: number }> } } } | undefined;
          const olderSettled = first?.snapshot?.olderSettled;
          return {
            threadIds: (first?.snapshot?.threads ?? []).filter((thread) => !thread.deletedAt).map((thread) => String(thread.id)),
            olderSettled: olderSettled === undefined ? null : { before: olderSettled.before, counts: olderSettled.counts.map((entry) => ({ projectId: String(entry.projectId), count: entry.count })) },
          };
        }),
        Effect.mapError(scriptError),
      ),
      /** A home chat never settles away on its own (`thread.auto-settle.set`). */
      setAutoSettle: (threadId: string, enabled: boolean) => dispatch({ type: "thread.auto-settle.set", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId), enabled }),
      /** Moves a thread to another model (QA: a chat's earlier turn on the fake agent, the next on a real one). */
      setThreadModel: (threadId: string, model: ModelRef) =>
        dispatch({ type: "thread.model-selection.set", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId), modelSelection: toModelSelection(model) }),
      /** Archives a thread (the handoff worker's: a closed handoff's chat, out of the way). */
      archiveThread: (threadId: string) => dispatch({ type: "thread.archive", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId) }),
      /** Deletes one thread (QA cleanup: a smoke or test thread left behind). Its project stays. */
      deleteThread: (threadId: string) => dispatch({ type: "thread.delete", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId) }),
      /** Deletes a project and its threads (QA cleanup). The folder on disk stays. */
      deleteProject: (projectId: string) =>
        http("POST", "/api/projects/mutate", { type: "project.delete", commandId: newId(), projectId, force: true }).pipe(Effect.asVoid),
      /**
       * Sends a user message: `start` a run now, `queue` it after the active run, or `steer` the
       * active run. Fixed `commandId`/`messageId` replay a command T3 already accepted (QA of
       * idempotent sends such as the creation intro).
       */
      send: Effect.fn("send")(function* (
        threadId: string,
        text: string,
        { mode = "start", commandId, messageId: fixedMessageId }: { readonly mode?: "start" | "queue" | "steer"; readonly commandId?: string; readonly messageId?: string } = {},
      ) {
          const run = mode === "steer" ? (yield* projection(threadId)).runs.at(-1) : undefined;
          if (mode === "steer" && !run) return yield* new T3ScriptError({ message: "nothing to steer: the chat has nothing running" });
          const dispatchMode = mode === "steer" && run ? { type: "steer_active" as const, targetRunId: run.id } : SEND_MODES[mode === "steer" ? "start" : mode];
          const messageId = MessageId.make(fixedMessageId ?? newId());
          yield* dispatch({
            type: "message.dispatch",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make(commandId ?? newId()),
            threadId: ThreadId.make(threadId),
            messageId,
            text,
            attachments: [],
            dispatchMode,
          });
          return messageId;
        }),
      /**
       * The launcher's handoff delivery (docs/hld/handoffs-rooms.md §2.4, Fable r1 change 1): a
       * message dispatched by the server on another thread's behalf (`creationSource: "server"`,
       * `senderThreadId`), always `start_immediately`, with the worker's fixed message and command
       * ids so a retry replays it. T3 still stores it as `createdBy: "user"` (ws.ts forces it) and
       * queues a start behind a run that intervened (delivery.ts `runOfMessage` says which).
       * Without `senderThreadId` it is no other chat's (the channels host: the owner's message from
       * Slack, docs/hld/channels.md §3.5): still `creationSource: "server"`, so it is never read as
       * the owner's own in-app message.
       */
      deliver: (input: {
        readonly threadId: string;
        readonly messageId: string;
        readonly commandId: string;
        readonly text: string;
        readonly senderThreadId?: string;
        /**
         * T3's `freshContext` (capability `freshContext`): the run starts in a new agent session with
         * none of the chat's earlier context, and the chat's sessions end (a handoff or a room wake).
         */
        readonly freshContext?: boolean;
        /**
         * `auto`: T3's own choice for automatic input (`deliveryIntent: "auto"`, CommandPolicy): steer
         * the active run when its provider can, else queue behind it, else start. The launcher's note
         * after a card it declined while nobody was there (bot-kit routines/away.ts).
         */
        readonly intent?: "auto";
      }) =>
        dispatch({
          ...(input.intent === "auto" && input.freshContext !== true ? { deliveryIntent: "auto" as const } : {}),
          ...(input.freshContext === true ? { freshContext: true } : {}),
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "server",
          ...(input.senderThreadId === undefined ? {} : { senderThreadId: ThreadId.make(input.senderThreadId) }),
          commandId: CommandId.make(input.commandId),
          threadId: ThreadId.make(input.threadId),
          messageId: MessageId.make(input.messageId),
          text: input.text,
          attachments: [],
          dispatchMode: SEND_MODES.start,
        }),
      /** Releases the queued messages T3 held (after a Stop or a provider failure) and starts the first (T3 `queue.resume`): the app's Resume queue. */
      resumeQueue: (threadId: string) => dispatch({ type: "queue.resume", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId) }),
      /** Cancels one queued run (T3 `queued-run.cancel`): a delivery T3 queued behind a run that intervened. */
      cancelQueuedRun: (threadId: string, runId: string) =>
        dispatch({ type: "queued-run.cancel", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId), runId: RunId.make(runId) }),
      /** Interrupts one run (Stop on a handoff, or a delivery that didn't start fresh). Holds the queue, like Stop; `holdQueue: false`: what the person queued goes out. */
      interruptRun: (threadId: string, runId: string, reason?: string, { holdQueue = true }: { readonly holdQueue?: boolean } = {}) =>
        dispatch({ type: "run.interrupt", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId), runId: RunId.make(runId), ...(holdQueue ? { holdQueue } : {}), ...(reason === undefined ? {} : { reason }) }),
      /** The thread's raw projection (pure helpers such as delivery.ts read it). */
      projection: (threadId: string) => projection(threadId),
      thread: (threadId: string) => projection(threadId).pipe(Effect.map(toThreadView)),
      /** The thread's view after every change (snapshot first). */
      follow: (threadId: string) =>
        rpc["orchestration.subscribeThread"]({ threadId: ThreadId.make(threadId) }).pipe(
          Stream.mapEffect((item) => (item.kind === "snapshot" ? Effect.succeed(item.projection) : projection(threadId))),
          Stream.map(toThreadView),
          Stream.mapError(scriptError),
        ),
      /**
       * The raw subscribeThread wire items (JSON, as T3 sent them) with our view after each,
       * built with T3's own projection reducer, the same way `fixtures.replayThreadStream` replays them.
       */
      recordThread: (threadId: string) => {
        let current: OrchestrationV2ThreadProjection | null = null;
        let latestLocalTurnOrdinal: number | null | undefined;
        return rpc["orchestration.subscribeThread"]({ threadId: ThreadId.make(threadId) }).pipe(
          Stream.map((item): RecordedThreadItem => {
            if (item.kind === "snapshot") {
              current = item.projection;
              latestLocalTurnOrdinal = item.latestLocalTurnOrdinal;
            } else if (item.kind === "event") {
              current = applyOrchestrationV2ProjectionEvent(current, item.event, latestLocalTurnOrdinal === undefined ? undefined : { latestLocalTurnOrdinal });
            }
            return { raw: JSON.parse(JSON.stringify(encodeStreamItem(item))), view: current === null ? null : toThreadView(current) };
          }),
          Stream.mapError(scriptError),
        );
      },
      /** The thread's projection as JSON (what `fixtures.replayMismatch` compares a replay against). */
      threadProjectionJson: (threadId: string) =>
        projection(threadId).pipe(Effect.map((current): unknown => JSON.parse(JSON.stringify(encodeProjection(current))))),
      /**
       * Answers an approval card, through the app's gate (approvalGate.ts): an accept is checked
       * against the thread's own state and, on a codex-bots card, the launcher's verdict, so no
       * script (the rules answerer, `openbots answer`) can allow what the app's card can't. A refusal
       * fails with word REFUSED and the gate's reason; nothing is sent.
       */
      respond: gatedRespond({
        instance: (threadId) => threadRecord(threadId).pipe(Effect.map((current) => modelRefOf(current.thread.modelSelection).instanceId)),
        chat: (threadId) => projection(threadId).pipe(Effect.map((current) => toThreadChatView(current))),
        folder: Effect.fn("folder")(function* (threadId: string) {
          const projectId = (encodeProjection(yield* projection(threadId)) as { readonly thread?: { readonly projectId?: unknown } }).thread?.projectId;
          return (yield* listProjects).find((project) => project.id === projectId)?.workspaceRoot ?? null;
        }),
        send: (threadId, requestId, decision) =>
          dispatch({
            type: "runtime-request.respond",
            commandId: CommandId.make(newId()),
            threadId: ThreadId.make(threadId),
            requestId: RuntimeRequestId.make(requestId),
            decision,
          }),
        check: options.codexApprovalCheck,
        accepted,
        refused: (reason) => new T3ScriptError({ message: reason, word: "REFUSED" }),
      }),
      /** Declines an approval card with words the agent reads as the reason (T3 `feedback`; a decline needs no gate). */
      declineWithFeedback: (threadId: string, requestId: string, feedback: string) =>
        dispatch({
          type: "runtime-request.respond",
          commandId: CommandId.make(newId()),
          threadId: ThreadId.make(threadId),
          requestId: RuntimeRequestId.make(requestId),
          decision: "decline",
          feedback,
        }),
      /** Answers a question card: question id to the option value(s) or custom text. */
      answer: (threadId: string, requestId: string, answers: Readonly<Record<string, string | ReadonlyArray<string>>>) =>
        dispatch({
          type: "runtime-request.respond",
          commandId: CommandId.make(newId()),
          threadId: ThreadId.make(threadId),
          requestId: RuntimeRequestId.make(requestId),
          answers: { ...answers },
        }),
      /** Answers a secret_request item: save a value (it never enters orchestration) or decline. */
      answerSecret: (threadId: string, turnItemId: string, answer: { readonly save: string } | "decline") =>
        rpc["secrets.answerRequest"]({
          threadId: ThreadId.make(threadId),
          turnItemId: TurnItemId.make(turnItemId),
          answer: answer === "decline" ? { type: "decline" } : { type: "save", secret: answer.save },
        }).pipe(Effect.asVoid, Effect.mapError(scriptError)),
      interrupt: (threadId: string) =>
        projection(threadId).pipe(
          Effect.flatMap((current) => {
            const run = current.runs.at(-1);
            if (!run || ["completed", "failed", "cancelled", "interrupted", "rolled_back"].includes(run.status)) return Effect.void;
            return dispatch({ type: "run.interrupt", commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId), runId: run.id, holdQueue: true });
          }),
        ),
      /** Detaches the thread's provider sessions (the provider process goes; the thread stays), like T3's stopThreadSession. */
      detachSessions: (threadId: string) =>
        projection(threadId).pipe(
          Effect.flatMap((current) =>
            Effect.forEach(
              current.providerSessions,
              (session) =>
                dispatch({
                  type: "provider-session.detach",
                  commandId: CommandId.make(newId()),
                  threadId: ThreadId.make(threadId),
                  providerSessionId: ProviderSessionId.make(session.id),
                  reason: "client-requested",
                }),
              { discard: true },
            ),
          ),
        ),
      /**
       * bot-web's `t3.bots.restartIdleSession` for scripts: detaches the thread's provider sessions
       * only when it is quiet (sessionRestart.ts), so its next turn starts a new session.
       */
      restartIdleSession: (threadId: string) => projection(threadId).pipe(Effect.flatMap((current) => carryOut(threadId, sessionRestartPlan(current), SESSION_RESTART_REASON))),
      /** Ends a Claude Bot's session that was told "Allow this session" (sessionRestart.ts `sessionAllowsPlan`), when the chat is quiet. */
      endSessionAllows: (threadId: string) =>
        // Asked after every turn of a chat: only what the plan reads, never the messages.
        rpc["orchestration.getThreadProjection"]({ threadId: ThreadId.make(threadId), fields: ["runs", "providerSessions", "providerThreads", "runtimeRequests"] }).pipe(
          Effect.mapError(scriptError),
          Effect.flatMap((current): Effect.Effect<SessionAllowsOutcome, T3ScriptError> => {
            const plan = sessionAllowsPlan(current);
            return plan.kind === "asks" ? Effect.succeed("asks") : carryOut(threadId, plan, SESSION_ALLOWS_REASON);
          }),
        ),
      /**
       * What a client's live window of a thread holds (T3's bounded snapshot, the one bot-web's
       * chat and usage start from): how many runs and provider turns, and whether older history exists.
       */
      liveWindow: (threadId: string) =>
        http("GET", `/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded`).pipe(
          Effect.map((body) => {
            const snapshot = body as { projection?: { runs?: ReadonlyArray<unknown>; providerTurns?: ReadonlyArray<unknown> }; hasMoreHistory?: boolean };
            return { runs: snapshot.projection?.runs?.length ?? 0, turns: snapshot.projection?.providerTurns?.length ?? 0, hasMoreHistory: snapshot.hasMoreHistory === true };
          }),
        ),
      /**
       * Every run and provider turn (with tokens) of a thread from T3's full record over HTTP, the
       * way bot-web's `usage.backfillAtom` reads it (QA of the usage count beyond T3's live window).
       */
      threadRecordUsage: (threadId: string) =>
        Effect.tryPromise({ try: () => httpText(send, origin, headers, `/api/orchestration/threads/${encodeURIComponent(threadId)}`), catch: scriptError }).pipe(
          Effect.flatMap((text) => usageOfThreadRecord(text).pipe(Effect.mapError(scriptError))),
        ),
      /**
       * Who made these user messages of a thread, read from T3's older history pages (the live
       * window's cursor back, at most `maxPages` pages of up to 20 user turns); ids it didn't reach
       * are absent. The handoff worker's backstop before it counts a run it never saw in view.
       */
      olderUserMessages: Effect.fn("olderUserMessages")(function* (threadId: string, messageIds: ReadonlyArray<string>, maxPages = 5) {
          const wanted = new Set(messageIds);
          const path = `/api/orchestration/threads/${encodeURIComponent(threadId)}`;
          const snapshot = (yield* http("GET", `${path}/bounded`)) as { projection?: { messages?: ReadonlyArray<unknown>; turnItems?: ReadonlyArray<unknown> }; historyCursor?: string | null; hasMoreHistory?: boolean };
          const found = userMessagesIn([...(snapshot.projection?.turnItems ?? []), ...(snapshot.projection?.messages ?? [])], wanted);
          let cursor = snapshot.hasMoreHistory === true && typeof snapshot.historyCursor === "string" ? snapshot.historyCursor : null;
          for (let pages = 0; cursor !== null && found.size < wanted.size && pages < maxPages; pages += 1) {
            const page = (yield* http("GET", `${path}/history?cursor=${encodeURIComponent(cursor)}&view=conversation`)) as { items?: ReadonlyArray<unknown>; nextCursor?: string | null; hasMoreHistory?: boolean };
            userMessagesIn(page.items ?? [], wanted, found);
            cursor = page.hasMoreHistory === true && typeof page.nextCursor === "string" ? page.nextCursor : null;
          }
          return found as ReadonlyMap<string, UserMessageOrigin>;
        }),
      /** Everyone signed in and every open pairing code, then each change (`access:read`), until the socket closes. */
      signIns: rpc.subscribeAuthAccess({}).pipe(Stream.map(toSignInEvent), Stream.filter((event) => event !== null), Stream.mapError(scriptError)),
      /** Ends a sign-in or voids a pairing code (`access:write`); false when it was gone already, or the code was used. */
      endSignIn: (kind: SignInRecord["kind"], id: string) =>
        (kind === "session" ? http("POST", "/api/auth/clients/revoke", { sessionId: id }) : http("POST", "/api/auth/pairing-links/revoke", { id })).pipe(
          Effect.map((answer) => (answer as { readonly revoked?: unknown } | null)?.revoked === true),
        ),
      /** The live shell: a snapshot, then every project and thread change (plain views), until the socket closes. */
      shell: rpc["orchestration.subscribeShell"]({}).pipe(Stream.map(toShellItemView), Stream.mapError(scriptError)),
      /**
       * What a pending request is about (the tool's name and kind, the request kind), linked the
       * way the chat links it (policy `pendingApprovalTarget`); null when the thread does not show
       * that request (yet: its item lags the request by an event).
       */
      pendingPreview: (threadId: string, requestId: string) =>
        projection(threadId).pipe(
          Effect.map((current): ThreadPendingPreview | null => {
            const target = pendingApprovalTarget(toThreadChatView(current), requestId);
            return target?.requestId === requestId ? target : null;
          }),
        ),
      /** The routine (scheduled task id) whose fire sent the message that started this run, or null (the user, a wake). */
      runRoutineId: (threadId: string, runId: string) =>
        projection(threadId).pipe(Effect.map((current) => scheduledTaskIdOfMessageId(current.runs.find((run) => run.id === runId)?.userMessageId ?? null))),
      /**
       * The thread's chat read model (the window T3 sends: recent runs and items), the one the chat
       * and the routines pane read run outcomes from (bot-kit routines `runReplies`/`outcomeOfRun`).
       */
      threadChat: (threadId: string) => projection(threadId).pipe(Effect.map((current): ThreadChatView => toThreadChatView(current))),
      /** One item of a thread as the chat shows it, or null when the server has none by that id. */
      turnItem: (threadId: string, itemId: string) =>
        rpc["orchestration.getTurnItem"]({ threadId: ThreadId.make(threadId), itemId: TurnItemId.make(itemId) }).pipe(
          Effect.mapError(scriptError),
          Effect.map(({ item }): ChatItem | null => (item === null ? null : toChatItem({ position: 0, visibility: "local", sourceThreadId: item.threadId, sourceItemId: item.id, item }))),
        ),
      /** Every archived (non-deleted) thread on the server (T3 lists them apart from the shell). */
      listArchivedThreads: rpc["orchestration.getArchivedShellSnapshot"]({}).pipe(
        Effect.map((snapshot): ReadonlyArray<{ readonly id: string; readonly projectId: string }> =>
          snapshot.threads.filter((thread) => !thread.deletedAt).map((thread) => ({ id: String(thread.id), projectId: String(thread.projectId) })),
        ),
        Effect.mapError(scriptError),
      ),
      /** Every (non-deleted) thread on the server, from the shell snapshot. */
      listThreads: rpc["orchestration.subscribeShell"]({}).pipe(
        Stream.filter((item) => item.kind === "snapshot"),
        Stream.take(1),
        Stream.runCollect,
        Effect.map((items): ReadonlyArray<ThreadSummary> => {
          const first = [...items][0] as { snapshot?: { threads: ReadonlyArray<Parameters<typeof toThreadSummary>[0]> } } | undefined;
          return (first?.snapshot?.threads ?? []).filter((thread) => !thread.deletedAt).map(toThreadSummary);
        }),
        Effect.mapError(scriptError),
      ),
      /**
       * A server-browser tab for a thread (T3's `preview.open`, `runtime: "server"`), e.g. to QA a
       * Bot's computer view. Needs `preview:operate`. Close it with `closePreview`.
       */
      openPreview: (threadId: string, url?: string) =>
        rpc["preview.open"]({ threadId: ThreadId.make(threadId), runtime: "server", ...(url === undefined ? {} : { url }) }).pipe(
          Effect.map((session) => ({ tabId: session.tabId })),
          Effect.mapError(scriptError),
        ),
      /** Closes one preview tab of a thread, or all of them. Needs `preview:operate`. */
      closePreview: (threadId: string, tabId?: string) =>
        rpc["preview.close"]({ threadId: ThreadId.make(threadId), ...(tabId === undefined ? {} : { tabId }) }).pipe(Effect.asVoid, Effect.mapError(scriptError)),
      /** Every routine (scheduled task) on the server, as ids and owners (QA cleanup checks). */
      listRoutines: scheduledTasks.pipe(
        Effect.map((result) => result.tasks.map((task) => ({ id: task.id, title: task.title, projectId: task.projectId, threadId: task.threadId, enabled: task.enabled }))),
        Effect.mapError(scriptError),
      ),
      /** A thread's preview tabs (ids and runtime). */
      listPreviews: (threadId: string) =>
        rpc["preview.list"]({ threadId: ThreadId.make(threadId) }).pipe(
          Effect.map((result) => result.sessions.map((session) => ({ tabId: session.tabId, runtime: session.runtime ?? "desktop", status: session.navStatus._tag }))),
          Effect.mapError(scriptError),
        ),
      /** Project files through T3 (workspace-relative paths). */
      writeFile: (workspaceRoot: string, relativePath: string, contents: string) =>
        rpc["projects.writeFile"]({ cwd: workspaceRoot, relativePath, contents }).pipe(Effect.asVoid, Effect.mapError(scriptError)),
      readFile: (workspaceRoot: string, relativePath: string) =>
        rpc["projects.readFile"]({ cwd: workspaceRoot, relativePath }).pipe(
          Effect.map((result) => result.contents),
          Effect.mapError(scriptError),
        ),
      providers: rpc["server.getConfig"]({}).pipe(
        Effect.map((config): ReadonlyArray<ProviderView> => config.providers.map(toProviderView)),
        Effect.mapError(scriptError),
      ),
      refreshProvider: (instanceId: string) =>
        rpc["server.refreshProviders"]({ instanceId: ProviderInstanceId.make(instanceId) }).pipe(Effect.asVoid, Effect.mapError(scriptError)),
      /** One provider instance as T3's settings hold it (null: none), e.g. its `environment`. */
      providerInstanceSettings: (instanceId: string) =>
        rpc["server.getConfig"]({}).pipe(
          Effect.map(({ settings }) => settings.providerInstances[ProviderInstanceId.make(instanceId)] ?? null),
          Effect.mapError(scriptError),
        ),
      /** Needs `providers:manage` (and `orchestration:operate`). */
      upsertProviderInstance: upsertInstance,
      /** An ACP agent run from a local command, e.g. the fake agent (`acpRegistry`, `source: "local"`). */
      upsertLocalAcpInstance: (input: {
        readonly instanceId: string;
        readonly displayName?: string;
        readonly commandPath: string;
        readonly commandArgs?: ReadonlyArray<string>;
        readonly environment?: Readonly<Record<string, string>>;
        readonly enabled?: boolean;
      }) =>
        upsertInstance(input.instanceId, {
          driver: "acpRegistry",
          ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
          enabled: input.enabled ?? true,
          environment: Object.entries(input.environment ?? {}).map(([name, value]) => ({ name, value })),
          config: { source: "local", commandPath: input.commandPath, commandArgs: [...(input.commandArgs ?? [])] },
        }),
      removeProviderInstance: (instanceId: string) =>
        rpc["server.updateSettings"]({
          patch: {},
          providerInstanceMutation: { operation: "remove", instanceId: ProviderInstanceId.make(instanceId) },
        }).pipe(Effect.asVoid, Effect.mapError(scriptError)),
      /** Every scheduled task (routine) on the server, as RoutineViews. */
      listScheduledTasks: scheduledTasks.pipe(
        Effect.map(({ tasks }): ReadonlyArray<RoutineView> => tasks.map(toRoutineView)),
        Effect.mapError(scriptError),
      ),
      deleteScheduledTask: (id: string) =>
        rpc["scheduledTasks.delete"]({ id: ScheduledTaskId.make(id) }).pipe(Effect.asVoid, Effect.mapError(scriptError)),
      /** Pauses or resumes a routine (T3 `setEnabled`: resuming re-aims its next run from now). */
      setScheduledTaskEnabled: (id: string, enabled: boolean) =>
        rpc["scheduledTasks.setEnabled"]({ id: ScheduledTaskId.make(id), enabled }).pipe(
          Effect.map((result) => toRoutineView(result.task)),
          Effect.mapError(scriptError),
        ),
      /** Creates (no `id`) or updates a routine, Supervised, like bot-web's routine form (QA). */
      upsertScheduledTask: (input: Omit<RoutineInput, "environmentId">) =>
        rpc["scheduledTasks.upsert"](toUpsertInput({ ...input, environmentId: "" as RoutineInput["environmentId"] })).pipe(
          Effect.map((result) => toRoutineView(result.task)),
          Effect.mapError(scriptError),
        ),
      /** Fires a routine now (its message id says `manual`: never automatic work). */
      runScheduledTaskNow: (id: string) =>
        rpc["scheduledTasks.runNow"]({ id: ScheduledTaskId.make(id) }).pipe(
          Effect.map((result) => toRoutineView(result.task)),
          Effect.mapError(scriptError),
        ),
      /** The routine runs in a thread's window: trigger, fire time, status and turn tokens. */
      routineRuns: (threadId: string) => projection(threadId).pipe(Effect.map(toRoutineRuns)),
      /** Creates (or, with `id`, updates) a routine bound to a thread, Supervised, like bot-web's (QA). Needs `orchestration:operate`. */
      upsertRoutine: (input: Omit<RoutineInput, "environmentId">) =>
        rpc["scheduledTasks.upsert"](toUpsertInput({ ...input, environmentId: "" as RoutineInput["environmentId"] })).pipe(
          Effect.map((result): RoutineView => toRoutineView(result.task)),
          Effect.mapError(scriptError),
        ),
      /** Every routine's webhook endpoint (the launcher's event worker posts to it on loopback). */
      listRoutineWebhooks: scheduledTasks.pipe(
        Effect.map(({ tasks }): ReadonlyArray<RoutineWebhookView> => tasks.map(toRoutineWebhook)),
        Effect.mapError(scriptError),
      ),
      /** Creates (no `id`) or updates a signed webhook routine (the launcher's event triggers). Needs `orchestration:operate`. */
      upsertWebhookRoutine: (input: WebhookRoutineInput) =>
        rpc["scheduledTasks.upsert"](toWebhookUpsertInput(input)).pipe(
          Effect.map((result) => ({ routine: toRoutineView(result.task), webhook: toRoutineWebhook(result.task) })),
          Effect.mapError(scriptError),
        ),
      /** A webhook routine's recent requests (T3's deliveries log). Needs `orchestration:operate`. */
      webhookDeliveries: (id: string) =>
        rpc["scheduledTasks.listWebhookDeliveries"]({ id: ScheduledTaskId.make(id) }).pipe(
          Effect.map(({ deliveries }): ReadonlyArray<WebhookDeliverySummaryView> => deliveries.map(toWebhookDeliverySummary)),
          Effect.mapError(scriptError),
        ),
      /** One request with what it carried and the prompt it made. Needs `orchestration:operate`. */
      webhookDelivery: (id: string, deliveryId: string) =>
        rpc["scheduledTasks.getWebhookDelivery"]({ id: ScheduledTaskId.make(id), deliveryId: deliveryId as never }).pipe(
          Effect.map(({ delivery }): WebhookDeliveryView => toWebhookDelivery(delivery)),
          Effect.mapError(scriptError),
        ),
      /** Fires a routine now (T3 sends its prompt into its thread as a scheduled-task message). */
      runRoutineNow: (id: string) => rpc["scheduledTasks.runNow"]({ id: ScheduledTaskId.make(id) }).pipe(Effect.asVoid, Effect.mapError(scriptError)),
    };
  }).pipe(Effect.mapError(scriptError));
}

export type ScriptClient = Effect.Success<ReturnType<typeof makeClient>>;

/** What `endSessionAllows` found or did. */
export type SessionAllowsOutcome = SessionRestartOutcome | "asks";

/** Reads a long-lived `watchShell` makes while its session is open (they reject once it closed). */
export interface ShellLookups {
  readonly pendingPreview: (threadId: string, requestId: string) => Promise<ThreadPendingPreview | null>;
  readonly runRoutineId: (threadId: string, runId: string) => Promise<string | null>;
  /** The thread's chat read model (recent runs and items), for run outcomes. */
  readonly threadChat: (threadId: string) => Promise<ThreadChatView>;
  /** One item of a thread as its chat shows it, or null (the client's `turnItem`): for one item's status, not the whole chat. */
  readonly turnItem: (threadId: string, itemId: string) => Promise<ChatItem | null>;
  /** Who made these older user messages (the client's `olderUserMessages`: T3's history pages). */
  readonly olderUserMessages: (threadId: string, messageIds: ReadonlyArray<string>) => Promise<ReadonlyMap<string, UserMessageOrigin>>;
  readonly routines: () => Promise<ReadonlyArray<RoutineView>>;
  /**
   * Answers an approval card over the same session (the launcher's saved-rules answerer: only ever
   * `accept`, Allow once; it needs a session with `orchestration:operate`).
   */
  readonly respond: (threadId: string, requestId: string, decision: ApprovalDecision) => Promise<void>;
  /**
   * Answers a question card (question id → option value). The launcher answers only T3's own resume
   * question, Keep everything, on a routine's run (resumeCompaction.ts `keepEverythingAnswers`).
   */
  readonly answer: (threadId: string, requestId: string, answers: Readonly<Record<string, string | ReadonlyArray<string>>>) => Promise<void>;
  /**
   * The launcher's handoff worker (docs/hld/handoffs-rooms.md): a thread's raw projection for
   * delivery.ts, and the delivery's commands over the same session (a server-made message, fresh
   * or not; cancel a queued run; interrupt a run). Only the launcher's own session makes these; Bots
   * have no T3 thread, queue or run tool (T3_DENIED_TOOLS).
   */
  readonly projection: (threadId: string) => Promise<OrchestrationV2ThreadProjection>;
  readonly deliver: (input: { readonly threadId: string; readonly messageId: string; readonly commandId: string; readonly text: string; readonly senderThreadId?: string; readonly freshContext?: boolean; readonly intent?: "auto" }) => Promise<void>;
  readonly cancelQueuedRun: (threadId: string, runId: string) => Promise<void>;
  readonly interruptRun: (threadId: string, runId: string, reason?: string, options?: { readonly holdQueue?: boolean }) => Promise<void>;
  /**
   * Declines an approval card with words for the agent (T3's `feedback`: the provider reads them as
   * the denial's reason, in the same turn). Only a live card whose provider takes feedback
   * (the chat view's `feedback`); else T3 refuses it.
   */
  readonly declineWithFeedback: (threadId: string, requestId: string, feedback: string) => Promise<void>;
  /**
   * Ends the chat's Claude session when it was told "Allow this session" and the chat is quiet:
   * "restarted" (asked for; only a new live session shows it happened), "busy" (it was, and works),
   * "asks" (the live session was told nothing), "none" (no live session).
   */
  readonly endSessionAllows: (threadId: string) => Promise<SessionAllowsOutcome>;
}

/**
 * Follows the server's shell for a long-lived Node process (the launcher's notifier worker):
 * `onOpen` gets promise lookups for the open session, `onItem` every shell item (the snapshot
 * first). Resolves when `signal` aborts or the server ends the stream, rejects (T3ScriptError)
 * when the session fails; the caller reconnects. Needs only `orchestration:read`.
 */
export function watchShell(
  options: ScriptOptions,
  handlers: { readonly onItem: (item: ShellItemView) => void; readonly onOpen?: (lookups: ShellLookups) => void; readonly signal?: AbortSignal },
): Promise<void> {
  const refusal = reservedServerReason(options.url);
  if (refusal !== null) return Promise.reject(new T3ScriptError({ message: refusal }));
  if (handlers.signal?.aborted) return Promise.resolve();
  const program = makeClient(options).pipe(
    Effect.flatMap((client) => {
      // Promise lookups for callbacks outside this fiber, over the same open session.
      const run = <A>(effect: Effect.Effect<A, T3ScriptError>): Promise<A> => Effect.runPromise(effect);
      handlers.onOpen?.({
        pendingPreview: (threadId, requestId) => run(client.pendingPreview(threadId, requestId)),
        runRoutineId: (threadId, runId) => run(client.runRoutineId(threadId, runId)),
        threadChat: (threadId) => run(client.threadChat(threadId)),
        turnItem: (threadId, itemId) => run(client.turnItem(threadId, itemId)),
        olderUserMessages: (threadId, messageIds) => run(client.olderUserMessages(threadId, messageIds)),
        routines: () => run(client.listScheduledTasks),
        respond: (threadId, requestId, decision) => run(client.respond(threadId, requestId, decision)).then(() => undefined),
        answer: (threadId, requestId, answers) => run(client.answer(threadId, requestId, answers)).then(() => undefined),
        projection: (threadId) => run(client.projection(threadId)),
        deliver: (input) => run(client.deliver(input)).then(() => undefined),
        cancelQueuedRun: (threadId, runId) => run(client.cancelQueuedRun(threadId, runId)).then(() => undefined),
        interruptRun: (threadId, runId, reason, options) => run(client.interruptRun(threadId, runId, reason, options)).then(() => undefined),
        endSessionAllows: (threadId) => run(client.endSessionAllows(threadId)),
        declineWithFeedback: (threadId, requestId, feedback) => run(client.declineWithFeedback(threadId, requestId, feedback)).then(() => undefined),
      });
      return client.shell.pipe(Stream.runForEach((item) => Effect.sync(() => handlers.onItem(item))));
    }),
    Effect.scoped,
  );
  return Effect.runPromise(program, handlers.signal ? { signal: handlers.signal } : undefined).catch((error: unknown) => {
    if (handlers.signal?.aborted) return;
    throw scriptError(error);
  });
}

/**
 * One long-lived session that follows who is signed in and which pairing codes are open. Resolves
 * and rejects as `watchShell` does. Needs `access:read`, and `access:write` for `end`.
 */
export function watchSignIns(
  options: ScriptOptions,
  handlers: { readonly onEvent: (event: SignInEvent) => void; readonly onOpen?: (end: (kind: SignInRecord["kind"], id: string) => Promise<boolean>) => void; readonly signal?: AbortSignal },
): Promise<void> {
  const refusal = reservedServerReason(options.url);
  if (refusal !== null) return Promise.reject(new T3ScriptError({ message: refusal }));
  if (handlers.signal?.aborted) return Promise.resolve();
  const program = makeClient(options).pipe(
    Effect.flatMap((client) => {
      handlers.onOpen?.((kind, id) => Effect.runPromise(client.endSignIn(kind, id)));
      return client.signIns.pipe(Stream.runForEach((event) => Effect.sync(() => handlers.onEvent(event))));
    }),
    Effect.scoped,
  );
  return Effect.runPromise(program, handlers.signal ? { signal: handlers.signal } : undefined).catch((error: unknown) => {
    if (handlers.signal?.aborted) return;
    throw scriptError(error);
  });
}

/** Opens one RPC session, runs `body`, closes the session. Rejects with the first failure. */
export function withT3Script<A, E>(options: ScriptOptions, body: (client: ScriptClient) => Effect.Effect<A, E>): Promise<A> {
  const refusal = reservedServerReason(options.url);
  if (refusal !== null) return Promise.reject(new T3ScriptError({ message: refusal }));
  return Effect.runPromise(makeClient(options).pipe(Effect.flatMap(body), Effect.scoped));
}

/**
 * The routines slice of the script client as plain promises, for callers without Effect (the
 * launcher's limits worker, plain `.mjs`). The session stays open until `body` settles.
 */
export interface RoutinesSession {
  readonly listRoutines: () => Promise<ReadonlyArray<RoutineView>>;
  readonly routineRuns: (threadId: string) => Promise<ReadonlyArray<RoutineRunView>>;
  readonly setEnabled: (id: string, enabled: boolean) => Promise<RoutineView>;
  /**
   * Fires a routine now (T3's Run now: its message id says `manual`). The launcher's "Catch up on
   * start" uses it and records the run as a catch-up, automatic work (bot-kit routines/catchUp.ts).
   */
  readonly runNow: (id: string) => Promise<RoutineView>;
  /**
   * One routine's schedule changed, everything else as T3 has it (the launcher's routine clock:
   * a daily routine re-timed across DST, a once routine's interval corrected). Supervised, like bot-web's.
   */
  readonly setSchedule: (routine: RoutineView, schedule: RoutineInput["schedule"]) => Promise<RoutineView>;
  /** The launcher's persona refresh: a thread's sessions detached when it is quiet (bot-web's `t3.bots.restartIdleSession`). */
  readonly restartIdleSession: (threadId: string) => Promise<SessionRestartOutcome>;
  /** Every (non-deleted) thread of a project, from T3's shell. */
  readonly projectThreadIds: (projectId: string) => Promise<ReadonlyArray<string>>;
  /** Every (non-deleted) thread on the server as the shell's snapshot lists it (the launcher's status digest). */
  readonly listThreads: () => Promise<ReadonlyArray<ThreadSummary>>;
  /** What a pending request is about (the shell names only its kind): the status digest's card line. */
  readonly pendingPreview: (threadId: string, requestId: string) => Promise<ThreadPendingPreview | null>;
  /**
   * Answers an approval card from the terminal (`openbots answer`): the owner's Deny, or Allow once
   * only after the owner's yes for that card (`--user-approved`). Needs `orchestration:operate`.
   */
  readonly respond: (threadId: string, requestId: string, decision: "accept" | "decline") => Promise<void>;
  /** A project's archived threads (T3 lists them apart from the shell). */
  readonly archivedThreadIds: (projectId: string) => Promise<ReadonlyArray<string>>;
  /** Every project on the server, with its folder (a room's delete finds its seats' projects: security review A2). */
  readonly listProjects: () => Promise<ReadonlyArray<{ readonly id: string; readonly workspaceRoot: string }>>;
  /**
   * One thread as T3 records it, for the launcher's side-chat delete (docs/hld/side-chats.md) and its
   * sweep of chats deleted on the server directly (control/chatSweep.mjs): its project and that
   * project's folder, the native session ids of its runs (each provider thread's native ref, each
   * attempt's native thread), and when T3 deleted it (`deletedAt`: T3 keeps a deleted thread's
   * record). Null only when T3 has no such thread; any other failure (T3 down, a read error, a
   * record without a project) throws.
   */
  readonly chatRecord: (threadId: string) => Promise<ChatRecord | null>;
  /** Deletes a thread in T3 (`thread.delete`). Needs `orchestration:operate`. */
  readonly deleteThread: (threadId: string) => Promise<void>;
  /** Archives a thread in T3 (`thread.archive`): a closed handoff's chat (the handoff worker). */
  readonly archiveThread: (threadId: string) => Promise<void>;
  /**
   * The launcher's room host (docs/hld/handoffs-rooms.md "Rooms phase 1", R2): a room seat's T3
   * project on its folder (made once; the folder exists), its one Supervised thread, the project's
   * delete with its threads (a room's or a Bot's delete), and a thread's runs and turns with tokens
   * from T3's full record (the room's budget).
   */
  readonly ensureProject: (input: { readonly workspaceRoot: string; readonly title: string }) => Promise<string>;
  readonly launchThread: (input: { readonly projectId: string; readonly title: string; readonly model: ModelRef }) => Promise<string>;
  readonly deleteProject: (projectId: string) => Promise<void>;
  readonly threadUsage: (threadId: string) => Promise<{ readonly runs: ReadonlyArray<{ readonly id: string }>; readonly turns: ReadonlyArray<{ readonly runId: string | null; readonly tokens: number | null; readonly partial: boolean }> }>;
  /**
   * The launcher's "Describe a Bot" turn (`POST /v1/drafts`, draftTurn.ts): a project on the given
   * fresh folder, one Supervised chat on `model` with `prompt` as its first message, every approval
   * declined and every question or secret turned down, the final reply read once the run is final;
   * the run interrupted at `timeoutMs`. The chat and the project are deleted in every case. Rejects
   * with a `DraftTurnError` (its `draft`: the ids, for the caller's transcript cleanup).
   */
  readonly draftTurn: (input: DraftTurnInput) => Promise<DraftTurnResult>;
  /** A thread's chat read model (is it busy, what it asks), pinning one, and its auto-settle. */
  readonly threadChat: (threadId: string) => Promise<ThreadChatView>;
  /**
   * The launcher's fallback switch (docs/design/fallback.md): the server's providers (who is
   * signed in and ready), a chat moved to another model, and the failed message sent again with
   * fixed ids (T3 replays an accepted command by its command id, so a second send adds nothing).
   */
  readonly providers: () => Promise<ReadonlyArray<ProviderView>>;
  readonly setThreadModel: (threadId: string, model: ModelRef) => Promise<void>;
  readonly resend: (threadId: string, text: string, ids: { readonly messageId: string; readonly commandId: string }) => Promise<void>;
  readonly pinThread: (threadId: string) => Promise<void>;
  readonly setAutoSettle: (threadId: string, enabled: boolean) => Promise<void>;
  /**
   * The launcher's event triggers (apps/openbots/src/events/): every routine's webhook endpoint,
   * a signed webhook routine made or changed (Supervised), and a routine's received requests.
   */
  readonly listRoutineWebhooks: () => Promise<ReadonlyArray<RoutineWebhookView>>;
  readonly upsertWebhookRoutine: (input: WebhookRoutineInput) => Promise<{ readonly routine: RoutineView; readonly webhook: RoutineWebhookView }>;
  readonly webhookDeliveries: (id: string) => Promise<ReadonlyArray<WebhookDeliverySummaryView>>;
  readonly webhookDelivery: (id: string, deliveryId: string) => Promise<WebhookDeliveryView>;
  /** Deletes a routine (an event routine whose trigger couldn't be saved). */
  readonly deleteRoutine: (id: string) => Promise<void>;
}

/** What `chatRecord` reads. */
export interface ChatRecord {
  readonly threadId: string;
  readonly projectId: string;
  readonly workspaceRoot: string | null;
  readonly nativeIds: ReadonlyArray<string>;
  /** When T3 deleted the thread (its record stays), or null. */
  readonly deletedAt: string | null;
  /** Its provider threads' native sessions, by provider instance (the session a next turn resumes). */
  readonly providerThreads?: ReadonlyArray<{ readonly instanceId: string | null; readonly nativeId: string }>;
  /** A run of it is not over (preparing, queued, starting, running, waiting): its session may be starting now. */
  readonly busy?: boolean;
}

/** Run statuses after which nothing more runs (T3's terminal ones). */
const OVER_RUN = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);

/** A projection's provider threads with a native session, and whether a run is not over (ChatRecord). */
export function providerThreadSessions(projection: unknown): Pick<ChatRecord, "providerThreads" | "busy"> {
  const record = (projection ?? {}) as { providerThreads?: ReadonlyArray<{ providerInstanceId?: unknown; nativeThreadRef?: { nativeId?: unknown } | null }>; runs?: ReadonlyArray<{ status?: unknown }> };
  const providerThreads = (record.providerThreads ?? []).flatMap((thread) =>
    typeof thread?.nativeThreadRef?.nativeId === "string" ? [{ instanceId: typeof thread.providerInstanceId === "string" ? thread.providerInstanceId : null, nativeId: thread.nativeThreadRef.nativeId }] : [],
  );
  return { providerThreads, busy: (record.runs ?? []).some((run) => !OVER_RUN.has(String(run?.status))) };
}

/** T3's answer for a thread or projection it doesn't have (any other failure is not this). */
export function isNotFoundError(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (let current = error; current !== null && typeof current === "object" && !seen.has(current); current = (current as { cause?: unknown }).cause) {
    seen.add(current);
    const tag = (current as { _tag?: unknown })._tag;
    const message = (current as { message?: unknown }).message;
    if (typeof tag === "string" && /NotFound/.test(tag)) return true;
    if (typeof message === "string" && /\bnot found\b|no orchestration projection exists/i.test(message)) return true;
  }
  return false;
}

/** A thread projection's native session ids (as JSON: providerThreads' native refs and attempts' native threads). */
export function nativeSessionIds(projection: unknown): ReadonlyArray<string> {
  const record = (projection ?? {}) as { providerThreads?: ReadonlyArray<{ nativeThreadRef?: { nativeId?: unknown } | null }>; attempts?: ReadonlyArray<{ nativeThreadId?: unknown }> };
  const ids = new Set<string>();
  for (const thread of record.providerThreads ?? []) if (typeof thread?.nativeThreadRef?.nativeId === "string") ids.add(thread.nativeThreadRef.nativeId);
  for (const attempt of record.attempts ?? []) if (typeof attempt?.nativeThreadId === "string") ids.add(attempt.nativeThreadId);
  return [...ids];
}

export function withRoutinesSession<A>(options: ScriptOptions, body: (session: RoutinesSession) => Promise<A>): Promise<A> {
  return withT3Script(options, (client) => {
    // The project list `chatRecord` reads, once per session (the chat sweep reads many chats in one); a failed read is tried again.
    let projectList: Promise<ReadonlyArray<{ readonly id: string; readonly workspaceRoot: string }>> | null = null;
    const projectsOnce = () =>
      (projectList ??= Effect.runPromise(client.listProjects).catch((error: unknown) => {
        projectList = null;
        throw error;
      }));
    return Effect.tryPromise({
      try: () =>
        body({
          listRoutines: () => Effect.runPromise(client.listScheduledTasks),
          routineRuns: (threadId) => Effect.runPromise(client.routineRuns(threadId).pipe(Effect.mapError(scriptError))),
          setEnabled: (id, enabled) => Effect.runPromise(client.setScheduledTaskEnabled(id, enabled)),
          runNow: (id) => Effect.runPromise(client.runScheduledTaskNow(id)),
          setSchedule: (routine, schedule) =>
            Effect.runPromise(
              client.upsertRoutine({
                id: routine.id,
                title: routine.title,
                prompt: routine.prompt,
                enabled: routine.enabled,
                schedule,
                projectId: routine.projectId,
                threadId: routine.threadId,
                freshSession: routine.threadMode === "fresh_session",
                model: routine.model,
              }),
            ),
          restartIdleSession: (threadId) => Effect.runPromise(client.restartIdleSession(threadId)),
          projectThreadIds: (projectId) =>
            Effect.runPromise(client.listThreads.pipe(Effect.map((threads) => threads.filter((thread) => thread.projectId === projectId).map((thread) => String(thread.id))))),
          listThreads: () => Effect.runPromise(client.listThreads),
          pendingPreview: (threadId, requestId) => Effect.runPromise(client.pendingPreview(threadId, requestId)),
          respond: (threadId, requestId, decision) => Effect.runPromise(client.respond(threadId, requestId, decision)).then(() => undefined),
          listProjects: () => projectsOnce(),
          archivedThreadIds: (projectId) =>
            Effect.runPromise(client.listArchivedThreads.pipe(Effect.map((threads) => threads.filter((thread) => thread.projectId === projectId).map((thread) => String(thread.id))))),
          chatRecord: async (threadId) => {
            let projection: { thread?: { id?: unknown; projectId?: unknown; deletedAt?: unknown } } | null;
            try {
              projection = (await Effect.runPromise(client.threadProjectionJson(threadId))) as { thread?: { id?: unknown; projectId?: unknown; deletedAt?: unknown } } | null;
            } catch (error) {
              // Only "no such thread" is no chat; T3 down or a read error is the caller's 503.
              if (isNotFoundError(error)) return null;
              throw error;
            }
            // A record that names no project says nothing about the chat (never "no such chat").
            if (projection === null || typeof projection.thread?.projectId !== "string") throw new T3ScriptError({ message: `the server's record of chat ${threadId} names no project` });
            const projectId = projection.thread.projectId;
            const deletedAt = typeof projection.thread.deletedAt === "string" ? projection.thread.deletedAt : null;
            const projects = await projectsOnce();
            return { threadId, projectId, workspaceRoot: projects.find((project) => project.id === projectId)?.workspaceRoot ?? null, nativeIds: nativeSessionIds(projection), deletedAt, ...providerThreadSessions(projection) };
          },
          deleteThread: (threadId) => Effect.runPromise(client.deleteThread(threadId).pipe(Effect.asVoid, Effect.mapError(scriptError))),
          archiveThread: (threadId) => Effect.runPromise(client.archiveThread(threadId).pipe(Effect.asVoid, Effect.mapError(scriptError))),
          ensureProject: (input) => Effect.runPromise(client.ensureProject(input).pipe(Effect.map(String), Effect.mapError(scriptError))),
          launchThread: (input) => Effect.runPromise(client.launchThread(input).pipe(Effect.map(String))),
          deleteProject: (projectId) => Effect.runPromise(client.deleteProject(projectId).pipe(Effect.mapError(scriptError))),
          threadUsage: (threadId) =>
            Effect.runPromise(
              client.threadRecordUsage(threadId).pipe(Effect.map(seatUsageOf)),
            ),
          draftTurn: (input) =>
            runDraftTurn(
              {
                ensureProject: (project) => Effect.runPromise(client.ensureProject(project).pipe(Effect.map(String), Effect.mapError(scriptError))),
                launchThread: (thread) => Effect.runPromise(client.launchThread({ ...thread, runtimeMode: RUNTIME_MODES.supervised }).pipe(Effect.map(String))),
                thread: (threadId) => Effect.runPromise(client.thread(threadId).pipe(Effect.mapError(scriptError))),
                respond: (threadId, requestId, decision) => Effect.runPromise(client.respond(threadId, requestId, decision)),
                declineSecret: (threadId, turnItemId) => Effect.runPromise(client.answerSecret(threadId, turnItemId, "decline")),
                interrupt: (threadId) => Effect.runPromise(client.interrupt(threadId)),
                nativeIds: (threadId) => Effect.runPromise(client.threadProjectionJson(threadId).pipe(Effect.map(nativeSessionIds), Effect.mapError(scriptError))),
                deleteThread: (threadId) => Effect.runPromise(client.deleteThread(threadId)),
                deleteProject: (projectId) => Effect.runPromise(client.deleteProject(projectId).pipe(Effect.mapError(scriptError))),
              },
              input,
            ),
          threadChat: (threadId) => Effect.runPromise(client.threadChat(threadId)),
          providers: () => Effect.runPromise(client.providers),
          setThreadModel: (threadId, model) => Effect.runPromise(client.setThreadModel(threadId, model).pipe(Effect.asVoid)),
          resend: (threadId, text, ids) => Effect.runPromise(client.send(threadId, text, { messageId: ids.messageId, commandId: ids.commandId }).pipe(Effect.asVoid)),
          pinThread: (threadId) => Effect.runPromise(client.pinThread(threadId)),
          setAutoSettle: (threadId, enabled) => Effect.runPromise(client.setAutoSettle(threadId, enabled)),
          listRoutineWebhooks: () => Effect.runPromise(client.listRoutineWebhooks),
          upsertWebhookRoutine: (input) => Effect.runPromise(client.upsertWebhookRoutine(input)),
          webhookDeliveries: (id) => Effect.runPromise(client.webhookDeliveries(id)),
          webhookDelivery: (id, deliveryId) => Effect.runPromise(client.webhookDelivery(id, deliveryId)),
          deleteRoutine: (id) => Effect.runPromise(client.deleteScheduledTask(id)),
        }),
      catch: scriptError,
    });
  });
}
