/**
 * Thread: one thread's view and everything the chat does to it.
 *
 *   t3.thread.summaryAtom(env, id)   ThreadSummary from the shell stream
 *   t3.thread.viewAtom(env, id)      ThreadView (flat; scripts and fixtures share it)
 *   t3.thread.chatAtom(env, id)      ThreadChatView: typed items, pending requests, run state, queue
 *   t3.thread.chatOutlineAtom(…)     the same, minus a streaming reply's token-by-token growth
 *   send / interrupt / resumeQueue / cancelQueued / steerQueued
 *   respondToApproval / answerQuestion / dismissQuestion / answerSecret
 *   loadEarlier / getItem / setModel / setRuntimeMode / markVisited / markUnread
 *
 * Gotchas this file owns (docs/research/14 §3, docs/build/chat-fidelity-gaps.md):
 *   - runtime and interaction modes are not applied by a send; change them first (setRuntimeMode);
 *   - model changes go through thread metadata (`updateMetadata({ modelSelection })`);
 *   - Stop is `run.interrupt` with `holdQueue: true`, so queued follow-ups wait for resumeQueue;
 *     with helpers working it is `thread.stop`, which also ends every delegated task;
 *   - "Allow this session" is `acceptForSession`, never for connector tools, MCP elicitations or
 *     unlinked approvals (policy.ts); `acceptAlways` is never sent (Claude treats it as a deny);
 *   - secret values go to `secrets.answerRequest` only, and failures never echo them.
 */
import { secretRequestFailureMessage } from "@t3tools/client-runtime/secret-request";
import { assetUrlStateFromResult, createAssetEnvironmentAtoms } from "@t3tools/client-runtime/state/assets";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  getProviderAttachmentLimitError,
  ORCHESTRATION_V2_WS_METHODS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  UploadChatImageAttachment,
  type ChatFileAttachment,
  type EnvironmentId,
  type RunId,
  type ThreadId,
  type TurnItemId,
} from "@t3tools/contracts";
import { MessageId, ProviderInstanceId, RuntimeRequestId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";

import type { AtomRegistry } from "effect/reactivity";

import { createChatViewMapper, onlyStreamingTextChanged, toChatItem, toThreadChatView } from "./chatView.ts";
import { answersPersistPermission, isPermissionRequest, pendingApprovalTarget } from "./policy.ts";
import { botProviderRefusal } from "./botsInstance.ts";
import { BOTS_PROVIDER_INSTANCE_ID } from "./botsInstance.ts";
import { checkApprovalDecision, checkCodexApproval } from "./approvalGate.ts";
import { CODEX_BOTS_INSTANCE_ID, CODEX_BOT_RUNTIME_MODE, type CodexApprovalCheck } from "./codexBots.ts";

// The approval gate is pure and shared with the script client (approvalGate.ts): re-exported for the app and tests.
export { checkApprovalDecision, checkCodexApproval } from "./approvalGate.ts";
import { failure, newId, notSentFailure, wrapCommand, type T3Command } from "./commands.ts";
import { EditGrants, editGrantCandidate, editGrantEnded, editGrantStart, type EditGrant } from "./editGrant.ts";
import { CommandId } from "./ids.ts";
import { toT3RuntimeMode } from "./modes.ts";
import type { T3Runtime } from "./runtime.ts";
import { serverVisitMark, type Shell } from "./shell.ts";
import { isoOrNull } from "./time.ts";
import { latestRunCompletion, toThreadPreview, toThreadView, type ThreadView } from "./threadView.ts";
import {
  RUNTIME_MODES,
  type ApprovalDecision,
  type ChatAnswers,
  type ChatAttachmentRef,
  type ChatAttachmentUrl,
  type ChatItem,
  type ChatSendInput,
  type CommandResult,
  type ModelRef,
  type RuntimeModeName,
  type ThreadPreview,
  type ThreadChatView,
  type ThreadSummary,
} from "./types.ts";
import { toModelSelection } from "./modelSelection.ts";

const NO_THREAD = Atom.make<ThreadSummary | null>(null);
const NO_VIEW = Atom.make<ThreadView | null>(null);
const NO_CHAT = Atom.make<ThreadChatView | null>(null);
const NO_FOLDER = Atom.make<string | null>(null);
const NO_VISIT_MARK = Atom.make<string | null | undefined>(undefined);
const NO_URL = Atom.make<ChatAttachmentUrl>({ status: "loading" });

export interface ApprovalResponseInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: string;
  readonly decision: ApprovalDecision;
  /** The UI classified the tool as a connector tool: only ever refuses (the gate decides on its own). */
  readonly connector?: boolean;
  /**
   * The card's run is the owner's or a routine's, as the handoff ledger says (bot-kit handoffs
   * `runOrigin`): only then may "Allow this session" (or an edit grant) be given. Absent or false:
   * a handoff run, or one nobody can attribute: Allow once and Deny only (fail closed).
   */
  readonly attended?: boolean;
}

/**
 * Refuses answers that could remember a permission, for EVERY permission request (each ACP form
 * elicitation, recognized as an approval card or not, and any question that reads like one).
 */
export function checkQuestionAnswers(requestId: string, answers: ChatAnswers, chat: Pick<ThreadChatView, "items" | "pending"> | null): string | null {
  const pending = chat?.pending.questions.find((question) => question.requestId === requestId) ?? null;
  // Fail closed: an answer the gate cannot check is not sent.
  if (chat === null || pending === null) return "This question is not waiting for an answer";
  if (isPermissionRequest(pending) && answersPersistPermission(pending.questions, answers)) return "App permissions are granted one call at a time";
  return null;
}

/**
 * The approvals a Stop of `runId` leaves open: the live ones of that run (of the run Stop picks,
 * when no run is named). T3's Claude adapter never closes a permission request its interrupt cuts
 * off, so the interrupt command answers these `cancel` itself (chatView `requestEndedWithRun`).
 */
export function approvalsStopLeavesOpen(chat: Pick<ThreadChatView, "pending" | "activity"> | null, runId: string | null | undefined): ReadonlyArray<string> {
  if (chat === null) return [];
  const run = runId ?? chat.activity.interruptibleRunId ?? chat.activity.activeRunId;
  if (run === null) return [];
  return chat.pending.approvals.filter((approval) => approval.live && approval.runId === run).map((approval) => approval.requestId);
}

/** Turn item statuses of work still going (T3's own Stop reads the same three). */
const LIVE_ITEM_STATUSES: ReadonlySet<string> = new Set(["pending", "running", "waiting"]);

/** Whether a chat has a helper still working: a `delegate_task` child (a subagent item with its own chat) not yet done. */
export function hasLiveHelpers(chat: Pick<ThreadChatView, "items"> | null): boolean {
  return (chat?.items ?? []).some((item) => item.kind === "subagent" && item.childThreadId !== null && LIVE_ITEM_STATUSES.has(item.status));
}

/**
 * What a Stop sends, from the chat when it is on screen, else from the shell row (roster Stop /
 * Stop all, so stopping never opens a thread subscription): the run to name, and the approvals it
 * leaves open (`approvalsStopLeavesOpen`). With helpers working (or, from the row, any background
 * work) no run is named: T3's Stop is then `thread.stop`, which ends every delegated task under
 * the thread even when the run that started them has finished. A `run.interrupt` of a run that
 * can no longer be interrupted fails and leaves them running.
 */
export function stopPlan(
  from: { readonly chat: Pick<ThreadChatView, "items" | "pending" | "activity"> | null } | { readonly row: Pick<ThreadSummary, "pendingRuntimeRequest" | "activeRunId" | "backgroundTasks"> | null },
  runId: string | null | undefined,
): { readonly runId: string | null; readonly open: ReadonlyArray<string> } {
  if ("chat" in from) return { runId: hasLiveHelpers(from.chat) ? null : (runId ?? null), open: approvalsStopLeavesOpen(from.chat, runId) };
  const { row } = from;
  const request = row?.pendingRuntimeRequest ?? null;
  const open = request && request.kind !== "user_input" && row?.activeRunId && (!runId || row.activeRunId === runId) ? [request.id] : [];
  return { runId: (row?.backgroundTasks ?? 0) > 0 ? null : (runId ?? null), open };
}

/** What "Deny and send" denies before it steers the message in (`redirectPlan`). */
export interface RedirectPlan {
  /** The cards it declines, in the dock's order: live approvals no edit grant would allow. */
  readonly deny: ReadonlyArray<{ readonly requestId: string; readonly requestKind: string }>;
  /** A live card was left for the edit grant: the turn stays held by it, so the message queues instead of steering. */
  readonly held: boolean;
}

/**
 * The owner typed while approvals wait (T3 #21503 "decline and redirect", hand-ported): which
 * cards a send denies before it steers the message into the waiting turn. Only live approvals
 * (a card whose session is gone can't be answered: skipped, as upstream does), never one the
 * thread's edit grant would allow by itself (the same `editGrantCandidate` `autoAllowEdit` checks:
 * its claim lands a moment after the card renders, so the predicate, not the claim, keeps it from
 * a Deny). Such a card sets `held`. It only ever denies; questions and secret requests are the
 * caller's to keep on the queue path. Exported for tests and bot-web's composer.
 */
export function redirectPlan(
  chat: (Pick<ThreadChatView, "pending" | "items" | "model"> & { readonly providerSession?: ThreadChatView["providerSession"] }) | null,
  grant: EditGrant | null,
  attended: (runId: string | null) => boolean = () => false,
): RedirectPlan {
  if (chat === null) return { deny: [], held: false };
  let held = false;
  const deny = chat.pending.approvals.flatMap((approval) => {
    if (!approval.live) return [];
    if (grant !== null && typeof editGrantCandidate(grant, chat, approval, { attended: attended(approval.runId ?? null) }) !== "string") {
      held = true;
      return [];
    }
    return [{ requestId: approval.requestId, requestKind: approval.requestKind }];
  });
  return { deny, held };
}

/**
 * Why `closeLeftOpen` may not cancel `requestId`, or null: only a request the thread's own state
 * says T3 left open on a run that already ended (`requests[].leftOpen`). Never one of a run that
 * still works, an answered one, or one the app can't see (fail closed). Exported for tests.
 */
export function leftOpenRefusal(requestId: string, chat: Pick<ThreadChatView, "requests"> | null): string | null {
  if (chat === null) return "This chat isn't loaded";
  const request = chat.requests.find((candidate) => candidate.id === requestId);
  if (request === undefined) return "No such request in this chat";
  return request.leftOpen === true ? null : "This request is not one the server left open";
}

/** A send's images as T3's upload attachments (data URLs; T3 stores them inside the send). */
function uploadImages(images: ChatSendInput["images"]): Array<UploadChatImageAttachment> {
  return (images ?? []).map((image) => ({ type: "image" as const, name: image.name, mimeType: image.mimeType, sizeBytes: image.sizeBytes, dataUrl: image.dataUrl }));
}

/** A send's uploaded files, by id (`t3.attachments.upload` stored them already). */
function storedFiles(files: ChatSendInput["files"]): Array<ChatFileAttachment> {
  return (files ?? []).map((file) => ({ type: "file" as const, id: file.id, name: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes }));
}

// Not a type guard here: the values are typed as uploads already, the check is what T3 validates.
const isUploadImage: (value: unknown) => boolean = Schema.is(UploadChatImageAttachment);

/**
 * Why T3 would refuse a send's images, or null: too many, too large together
 * (`getProviderAttachmentLimitError`), or one it can't take (`UploadChatImageAttachment`: a name
 * up to 255 characters, an image MIME type, at most 10 MiB). Checked before the send, so a bad
 * payload is a plain reason (not a defect) and 100 MiB is never uploaded only to be refused.
 * Exported for tests.
 */
export function imagesRefusal(images: ChatSendInput["images"]): string | null {
  const uploads = uploadImages(images);
  if (uploads.length === 0) return null;
  const limit = getProviderAttachmentLimitError(uploads);
  if (limit !== undefined) return limit;
  const bad = uploads.find((upload) => !isUploadImage(upload));
  if (bad === undefined) return null;
  const name = bad.name.trim() || "An image";
  if (bad.sizeBytes > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return `${name} is too large to send: images can be up to ${PROVIDER_SEND_TURN_MAX_IMAGE_BYTES / (1024 * 1024)} MiB each.`;
  if (!/^image\//i.test(bad.mimeType.trim())) return `${name} can't be sent: only images can be attached.`;
  return `${name} can't be sent as an image attachment.`;
}

/** The T3 dispatch mode for a send; "auto" lets the server and provider pick steer or queue. */
const DISPATCH = { auto: "auto", queue: "queue", steer: "steer", start: "start" } as const;

/** Why a thread on `instanceId` may not switch to `runtimeMode`, or null (Bots stay Supervised). Exported for tests. */
export function botRuntimeModeRefusal(instanceId: string | null, runtimeMode: RuntimeModeName): string | null {
  if (instanceId !== BOTS_PROVIDER_INSTANCE_ID && instanceId !== CODEX_BOTS_INSTANCE_ID) return null;
  return runtimeMode === CODEX_BOT_RUNTIME_MODE ? null : "A Bot's chat can't switch to another mode: its permission level (Settings › Permissions) says what runs without asking";
}


/**
 * Answers an approval through the gate: `checkCodexApproval`, then `send`. When T3 does not take
 * the answer (transport, a refusal) it was never given, so the request is no longer counted as
 * accepted here and may be answered again (Fable round 2). Exported for tests.
 */
export async function answerApproval<A>(
  input: Pick<ApprovalResponseInput, "decision" | "requestId" | "connector">,
  chat: Parameters<typeof checkCodexApproval>[1],
  check: CodexApprovalCheck | undefined,
  accepted: Set<string>,
  folder: string | null,
  send: () => Promise<CommandResult<A>>,
): Promise<CommandResult<A>> {
  const problem = await checkCodexApproval(input, chat, check, accepted, folder);
  if (problem !== null) return failure(new Error(problem));
  const result = await send();
  if (!result.ok) accepted.delete(input.requestId);
  return result;
}

export interface ThreadOptions {
  readonly devBotProvider?: boolean | (() => boolean);
  /**
   * What a codex-bots approval would do (bot-web: the launcher's POST /v1/codex-bots/approval-check).
   * Without it no codex-bots command or file change can be approved (codexBots.ts).
   */
  readonly codexApprovalCheck?: CodexApprovalCheck;
  /**
   * May a Claude Bot's session edit grant allow these files (bot-web: the launcher's POST
   * /v1/bots/edit-check: resolved inside the Bot folder, no persona or protected path)? Without it
   * no grant starts and none answers a card (editGrant.ts).
   */
  readonly editCheck?: EditCheck;
}

/** The launcher's verdict on a file edit a session grant would allow (`allowed` false: the card asks). */
export type EditCheck = (input: { readonly folder: string; readonly files: ReadonlyArray<string> }) => Promise<{ readonly allowed: boolean; readonly reason: string | null }>;

export function makeThread(rt: T3Runtime, shell: Shell, options: ThreadOptions = {}) {
  const devBots = () => (typeof options.devBotProvider === "function" ? options.devBotProvider() : options.devBotProvider === true);
  const { atomRuntime, threads, threadState, server, catalog } = rt.core;
  /** Before a command's own checks: one that waits for the first connection must not go on what was true before the wait. */
  const firstConnection = wrapCommand(rt.core.firstConnection, (environmentId: EnvironmentId) => ({ environmentId, input: null }), () => undefined);
  const keyOf = (environmentId: EnvironmentId, threadId: ThreadId) => JSON.stringify([environmentId, threadId]);

  const summaryFamily = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
    return Atom.make((get) => get(shell.atom(environmentId)).threads.find((thread) => thread.id === threadId) ?? null);
  });
  // When you last looked, as the server has it (serverVisitMark): a string, so a shell change elsewhere re-renders nothing.
  const visitMarkFamily = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
    return Atom.make((get): string | null | undefined => serverVisitMark(get(shell.atom(environmentId)), threadId));
  });
  // The thread's project folder (workspace root): a string, so a shell change elsewhere re-renders nothing.
  const folderFamily = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
    return Atom.make((get): string | null => {
      const view = get(shell.atom(environmentId));
      const projectId = view.threads.find((thread) => thread.id === threadId)?.projectId ?? null;
      return projectId === null ? null : (view.projects.find((project) => project.id === projectId)?.workspaceRoot ?? null);
    });
  });
  const viewFamily = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
    return Atom.make((get): ThreadView | null => {
      const state = Option.getOrNull(AsyncResult.value(get(threadState.stateAtom(environmentId, threadId))));
      const projection = state === null ? null : Option.getOrNull(state.data);
      return projection === null ? null : toThreadView(projection);
    }).pipe(Atom.withLabel(`t3-adapter:thread-view:${key}`));
  });
  const chatFamily = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
    // One mapper per thread: its row caches keep unchanged items stable while one streams.
    const mapper = createChatViewMapper();
    return Atom.make((get): ThreadChatView | null => {
      const state = Option.getOrNull(AsyncResult.value(get(threadState.stateAtom(environmentId, threadId))));
      const projection = state === null ? null : Option.getOrNull(state.data);
      if (state === null || projection === null) return null;
      return mapper(projection, {
        status: state.status,
        error: Option.getOrNull(state.error),
        history: { hasMoreHistory: state.history.hasMoreHistory, loading: state.history.loading, error: state.history.error },
      });
    }).pipe(Atom.withLabel(`t3-adapter:thread-chat:${key}`));
  });
  // The chat without a reply's token-by-token growth (see `chatOutlineAtom`).
  const outlineFamily = Atom.family((key: string) => {
    let previous: ThreadChatView | null = null;
    return Atom.make((get): ThreadChatView | null => {
      const next = get(chatFamily(key));
      if (previous !== null && next !== null && onlyStreamingTextChanged(previous, next)) return previous;
      previous = next;
      return next;
    }).pipe(Atom.withLabel(`t3-adapter:thread-chat-outline:${key}`));
  });

  /**
   * A thread's newest visible message, once (roster previews; T3's shell rows carry no message
   * text). Mounts the thread state (the bounded snapshot, or T3's 5-minute resume cache plus the
   * events since), waits until it is live, reads the message and unmounts at once: the state atom
   * has an idle TTL of 0, so the subscription closes. A thread the chat already shows is read from
   * that live state and stays open for the chat.
   */
  const fetchPreview: T3Command<
    {
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      /**
       * The run completion (ISO) the caller saw in the shell: wait until the projection has it, so
       * a cached snapshot from before that run is never read as the answer.
       */
      readonly notBefore?: string | null;
      /**
       * The pending request the shell names: wait until the projection has it, and say what it
       * is about in `pending` (policy `pendingApprovalTarget`).
       */
      readonly pendingRequestId?: string | null;
      readonly timeoutMs?: number;
    },
    ThreadPreview | null
  > = {
    label: "t3-adapter:thread:fetch-preview",
    run: (registry, input) =>
      new Promise((resolve) => {
        const atom = threadState.stateAtom(input.environmentId, input.threadId);
        const notBefore = input.notBefore ? Date.parse(input.notBefore) : null;
        let done = false;
        let release: () => void = () => {};
        const finish = (result: CommandResult<ThreadPreview | null>) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          // Not from inside the registry's own notification.
          setTimeout(() => release(), 0);
          resolve(result);
        };
        const check = () => {
          const state = Option.getOrNull(AsyncResult.value(registry.get(atom)));
          if (state === null) return;
          if (state.status === "deleted") return finish({ ok: true, value: null });
          if (state.status !== "live") return;
          const projection = Option.getOrNull(state.data);
          if (projection !== null && notBefore !== null) {
            if (!(latestRunCompletion(projection.runs) >= notBefore)) return; // the replay has not reached that run yet
          }
          const asked = input.pendingRequestId ?? null;
          if (projection !== null && asked !== null && !projection.runtimeRequests.some((request) => request.id === asked)) return; // nor that request
          const preview = projection === null ? null : toThreadPreview(projection);
          if (preview === null || asked === null) return finish({ ok: true, value: preview });
          finish({ ok: true, value: { ...preview, pending: pendingApprovalTarget(toThreadChatView(projection!), asked) } });
        };
        const timer = setTimeout(() => finish(failure(new Error("The chat did not load in time."))), input.timeoutMs ?? 10_000);
        release = registry.subscribe(atom, check);
        check();
      }),
  };

  // Signed attachment URLs (images, HTML render pages): T3 refreshes them while they are watched.
  const assets = createAssetEnvironmentAtoms(atomRuntime);
  const attachmentFamily = Atom.family((key: string) => {
    const [environmentId, ref] = JSON.parse(key) as [EnvironmentId, ChatAttachmentRef];
    return Atom.make((get): ChatAttachmentUrl => {
      const entry = get(catalog.catalogValueAtom).entries.get(environmentId);
      const profile = entry ? Option.getOrNull(entry.profile) : null;
      const httpBaseUrl = profile && "httpBaseUrl" in profile ? String(profile.httpBaseUrl) : null;
      const result = get(
        assets.createUrl({
          environmentId,
          input: {
            resource: {
              _tag: "attachment",
              attachmentId: ref.attachmentId,
              ...(ref.fileName ? { fileName: ref.fileName } : {}),
              ...(ref.mimeType ? { mimeType: ref.mimeType } : {}),
              disposition: ref.inline ? "inline" : "attachment",
            },
          },
        }),
      );
      const state = assetUrlStateFromResult(result, httpBaseUrl);
      if (state._tag === "Success") return { status: "ready", url: state.url, expiresAt: state.expiresAt };
      return state._tag === "Failure" ? { status: "failed" } : { status: "loading" };
    }).pipe(Atom.withLabel(`t3-adapter:attachment-url:${key}`));
  });

  const getTurnItem = createEnvironmentRpcCommand(atomRuntime, {
    label: "t3-adapter:thread:get-turn-item",
    tag: ORCHESTRATION_V2_WS_METHODS.getTurnItem,
  });

  /** Answers a secret request; the error copy never echoes the value (T3's secretRequestFailureMessage). */
  const answerSecret: T3Command<
    {
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly itemId: string;
      readonly answer: { readonly type: "save"; readonly secret: string } | { readonly type: "decline" };
    },
    void
  > = {
    label: server.answerSecretRequest.label,
    run: async (registry, input) => {
      const answer =
        input.answer.type === "decline" ? ({ type: "decline" } as const) : ({ type: "save", secret: input.answer.secret.trim() } as const);
      if (answer.type === "save" && answer.secret.length === 0) return failure(new Error("Paste the secret first"));
      const wrapped = wrapCommand(
        server.answerSecretRequest,
        () => ({ environmentId: input.environmentId, input: { threadId: input.threadId, turnItemId: input.itemId as TurnItemId, answer } }),
        () => undefined,
      );
      const result = await wrapped.run(registry, input);
      return result.ok ? result : { ok: false, error: secretRequestFailureMessage(result.cause), cause: result.cause };
    },
  };

  /** The chat view of a thread as the registry holds it right now (null when not loaded). */
  /** The thread's project folder (its workspace root) from the shell, or null while unknown. */
  const folderNow = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId, threadId: ThreadId): string | null => {
    const view = registry.get(shell.atom(environmentId));
    const projectId = view.threads.find((thread) => thread.id === threadId)?.projectId ?? null;
    return projectId === null ? null : (view.projects.find((project) => project.id === projectId)?.workspaceRoot ?? null);
  };
  const chatNow = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId, threadId: ThreadId): ThreadChatView | null => {
    const state = Option.getOrNull(AsyncResult.value(registry.get(threadState.stateAtom(environmentId, threadId))));
    const projection = state === null ? null : Option.getOrNull(state.data);
    return projection === null ? null : toThreadChatView(projection);
  };
  /** A command that first asks `check` (with the registry); a refusal never reaches T3. */
  const gated = <I extends { readonly environmentId: EnvironmentId }, A>(command: T3Command<I, A>, check: (registry: AtomRegistry.AtomRegistry, input: I) => string | null): T3Command<I, A> => ({
    label: command.label,
    run: async (registry, input) => {
      await firstConnection.run(registry, input.environmentId);
      const problem = check(registry, input);
      return problem === null ? command.run(registry, input) : failure(new Error(problem));
    },
  });
  /** codex-bots requests accepted through this client (a second accept of one request is refused). */
  const codexAccepted = new Set<string>();
  /** Claude Bots' "Allow edits this session" grants, per thread, in memory only (editGrant.ts). */
  const editGrants = new EditGrants();
  /** Requests being answered through this client right now (`<thread key> <request id>`): never answered twice at once. */
  const answering = new Set<string>();
  /** The thread's grant while it holds (one that no longer does ends here). */
  const liveGrant = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId, threadId: ThreadId): EditGrant | null => {
    const key = keyOf(environmentId, threadId);
    const grant = editGrants.get(key);
    if (grant === null) return null;
    if (editGrantEnded(grant, chatNow(registry, environmentId, threadId)) === null) return grant;
    editGrants.revoke(key);
    return null;
  };
  const editVerdict = async (folder: string | null, files: ReadonlyArray<string>): Promise<{ readonly allowed: boolean; readonly reason: string | null }> => {
    if (options.editCheck === undefined) return { allowed: false, reason: "no launcher to check the files" };
    if (folder === null) return { allowed: false, reason: "the chat's Bot folder is not known" };
    try {
      return await options.editCheck({ folder, files });
    } catch {
      return { allowed: false, reason: "the launcher did not answer" };
    }
  };
  const respondToApproval = wrapCommand(
    threads.respondToApproval,
    (input: ApprovalResponseInput) => ({
      environmentId: input.environmentId,
      input: {
        threadId: input.threadId,
        requestId: RuntimeRequestId.make(input.requestId),
        decision: input.decision,
        commandId: CommandId.make(newId()),
      },
    }),
    () => undefined,
  );
  // One T3 command for the whole send, images (data URLs) included: T3 runs a thread's commands
  // first in, first out (client-runtime threadCommands), so a Stop pressed during an upload is
  // ordered after this message, as T3 orders it. An upload failure is its own typed error
  // (`PersistChatAttachmentsError`: `sendFailure` "not-sent").
  const startTurn = wrapCommand(
    threads.startTurn,
    (input: ChatSendInput & { readonly messageId: string }) => ({
      environmentId: input.environmentId,
      input: {
        threadId: input.threadId,
        commandId: CommandId.make(input.commandId ?? newId()),
        message: { messageId: MessageId.make(input.messageId), role: "user" as const, text: input.text, attachments: [...uploadImages(input.images), ...storedFiles(input.files)] },
        // Required by the type, not sent on this path (research 14 §3.2); setRuntimeMode changes it.
        runtimeMode: toT3RuntimeMode(RUNTIME_MODES.supervised),
        interactionMode: "default" as const,
        // A fresh start never steers into the old conversation: it waits for the run, as T3's composer does.
        dispatchMode: input.freshContext === true && input.dispatchMode !== "start" ? "queue" : DISPATCH[input.dispatchMode ?? "auto"],
        ...(input.freshContext === true ? { freshContext: true } : {}),
      },
    }),
    (_result, input) => ({ messageId: input.messageId }),
  );
  /**
   * Sends a message. With no active run it starts one; while a run is active `dispatchMode` picks
   * steer (into the running turn) or queue (after it). Modes are not part of a send. Images T3
   * would refuse (`imagesRefusal`) fail here, before anything is uploaded (`sendFailure` "not-sent").
   */
  const send: T3Command<ChatSendInput, { readonly messageId: string }> = {
    label: startTurn.label,
    run: async (registry, input) => {
      const refused = imagesRefusal(input.images);
      if (refused !== null) return notSentFailure(new Error(refused));
      return startTurn.run(registry, { ...input, messageId: input.messageId ?? newId() });
    },
  };
  const interruptRun = wrapCommand(
    threads.interruptTurn,
    (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly runId?: string | null }) => ({
      environmentId: input.environmentId,
      input: {
        threadId: input.threadId,
        commandId: CommandId.make(newId()),
        ...(input.runId ? { runId: input.runId as RunId } : {}),
      },
    }),
    () => undefined,
  );
  /**
   * Stop, then close what the stopped run still asks: T3's Claude adapter leaves a permission
   * request its interrupt cut off pending and live (real-Claude QA RC-05), so the card stayed
   * clickable and the roster said "Needs you". Each one is answered `cancel` (nothing allowed,
   * nothing denied); T3 records that even when the adapter no longer waits for it. Best effort:
   * the chat view already reads a request whose run ended as closed (`requestEndedWithRun`).
   * Providers that close their own requests on Stop (ACP) just refuse the second answer.
   */
  const interrupt: T3Command<{ readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly runId?: string | null }, void> = {
    label: interruptRun.label,
    run: async (registry, input) => {
      const key = keyOf(input.environmentId, input.threadId);
      const plan = stopPlan(registry.getNodes().has(chatFamily(key)) ? { chat: chatNow(registry, input.environmentId, input.threadId) } : { row: registry.get(summaryFamily(key)) }, input.runId);
      // Stop ends the thread's edit grant (editGrant.ts): later edits ask again.
      editGrants.revoke(key);
      const result = await interruptRun.run(registry, { ...input, runId: plan.runId });
      const open = plan.open;
      if (!result.ok) return result;
      for (const requestId of open) {
        await respondToApproval.run(registry, { environmentId: input.environmentId, threadId: input.threadId, requestId, decision: "cancel" });
      }
      return result;
    },
  };
  const answerQuestion = wrapCommand(
    threads.respondToUserInput,
    (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly requestId: string; readonly answers: ChatAnswers }) => ({
      environmentId: input.environmentId,
      input: {
        threadId: input.threadId,
        requestId: RuntimeRequestId.make(input.requestId),
        answers: Object.fromEntries(Object.entries(input.answers).map(([id, answer]) => [id, typeof answer === "string" ? answer : [...answer]])),
        commandId: CommandId.make(newId()),
      },
    }),
    () => undefined,
  );

  return {
    /** The thread's summary from the shell stream, or null while unknown. */
    summaryAtom: (environmentId: EnvironmentId | null, threadId: ThreadId | null) =>
      environmentId === null || threadId === null ? NO_THREAD : summaryFamily(keyOf(environmentId, threadId)),
    /** When you last looked at the thread, as the server has it now (null: never), or undefined while the shell is only this browser's cache or still catching up. */
    visitMarkAtom: (environmentId: EnvironmentId | null, threadId: ThreadId | null) =>
      environmentId === null || threadId === null ? NO_VISIT_MARK : visitMarkFamily(keyOf(environmentId, threadId)),
    /** The thread's project folder (its workspace root), or null while unknown (the codex gate's `folder`). */
    folderAtom: (environmentId: EnvironmentId | null, threadId: ThreadId | null) =>
      environmentId === null || threadId === null ? NO_FOLDER : folderFamily(keyOf(environmentId, threadId)),
    /** The thread's live flat view (subscribes to the thread while mounted), or null while loading. */
    viewAtom: (environmentId: EnvironmentId | null, threadId: ThreadId | null) =>
      environmentId === null || threadId === null ? NO_VIEW : viewFamily(keyOf(environmentId, threadId)),
    /** The chat read model (subscribes while mounted), or null until the first snapshot. */
    chatAtom: (environmentId: EnvironmentId | null, threadId: ThreadId | null) =>
      environmentId === null || threadId === null ? NO_CHAT : chatFamily(keyOf(environmentId, threadId)),
    /**
     * The same read model for readers that never show a reply as it streams (the details pane:
     * memory writes, routine markers, the computer's steps): an update that only grows the text
     * of a streaming item keeps the previous value, so they don't re-render per token. Anything
     * else (a new item, a status, the stream ending) comes through as in `chatAtom`.
     */
    chatOutlineAtom: (environmentId: EnvironmentId | null, threadId: ThreadId | null) =>
      environmentId === null || threadId === null ? NO_CHAT : outlineFamily(keyOf(environmentId, threadId)),

    /** The newest visible message of a thread, fetched once (see `fetchPreview` above). */
    fetchPreview,

    /** A signed URL for a stored attachment (user images, HTML render pages, files). */
    attachmentUrlAtom: (environmentId: EnvironmentId | null, ref: ChatAttachmentRef | null) =>
      environmentId === null || ref === null ? NO_URL : attachmentFamily(JSON.stringify([environmentId, ref])),

    /** Sends a message (see `send` above; a failure reads with `sendFailure`). */
    send,
    /**
     * Stop: interrupts the active run and holds the queue (`holdQueue: true`), then cancels the
     * approvals the stopped run still has open (see `interrupt` above). With helpers working it
     * stops the whole thread, helpers included (`thread.stop`).
     */
    interrupt,
    /** Releases queued messages a Stop held. */
    resumeQueue: wrapCommand(
      threads.resumeThreadQueue,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId, commandId: CommandId.make(newId()) },
      }),
      () => undefined,
    ),
    cancelQueued: wrapCommand(
      threads.cancelQueuedRun,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly runId: string }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId, runId: input.runId as RunId, commandId: CommandId.make(newId()) },
      }),
      () => undefined,
    ),
    /** Sends a queued message into the running turn now. */
    steerQueued: wrapCommand(
      threads.promoteQueuedRun,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly queuedRunId: string; readonly targetRunId: string }) => ({
        environmentId: input.environmentId,
        input: {
          threadId: input.threadId,
          queuedRunId: input.queuedRunId as RunId,
          targetRunId: input.targetRunId as RunId,
          commandId: CommandId.make(newId()),
        },
      }),
      () => undefined,
    ),

    /**
     * Allow once = accept, Allow this session = acceptForSession (only for a native-linked,
     * non-connector tool: checked against the thread's own state), Deny = decline.
     */
    respondToApproval: {
      label: respondToApproval.label,
      run: async (registry: AtomRegistry.AtomRegistry, input: ApprovalResponseInput) => {
        const key = keyOf(input.environmentId, input.threadId);
        const slot = `${key} ${input.requestId}`;
        if (answering.has(slot)) return failure(new Error("This card is already being answered"));
        answering.add(slot);
        try {
          await firstConnection.run(registry, input.environmentId);
          const chat = chatNow(registry, input.environmentId, input.threadId);
          const folder = folderNow(registry, input.environmentId, input.threadId);
          // "Allow edits this session" on a Claude file change: kept for the session (editGrant.ts), when the launcher allows its files.
          const start = editGrantStart({ decision: input.decision, requestId: input.requestId, chat, attended: input.attended === true });
          const result = await answerApproval(input, chat, options.codexApprovalCheck, codexAccepted, folder, () => respondToApproval.run(registry, input));
          if (!result.ok) return result;
          editGrants.answered(key, input.requestId, null);
          if (typeof start !== "string" && (await editVerdict(folder, start.files)).allowed) {
            editGrants.start(key, { providerSessionId: start.providerSessionId, sessionCreatedAt: start.sessionCreatedAt, requestId: input.requestId });
          }
          return result;
        } finally {
          answering.delete(slot);
        }
      },
    },
    /**
     * Answers one file-change card of a Claude Bot thread by its session grant (editGrant.ts), when
     * the grant still holds, the card is that session's and linked to its call, nobody is answering
     * it, and the launcher allows its files: `{ answered, reason }` (not answered: the card asks).
     * The caller claims the card across tabs first (bot-web), so it is answered once.
     */
    autoAllowEdit: {
      label: "t3-adapter:thread:auto-allow-edit",
      run: async (
        registry: AtomRegistry.AtomRegistry,
        input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly requestId: string; readonly attended?: boolean },
      ): Promise<CommandResult<{ readonly answered: boolean; readonly reason: string | null }>> => {
        const no = (reason: string) => ({ ok: true as const, value: { answered: false, reason } });
        await firstConnection.run(registry, input.environmentId);
        const key = keyOf(input.environmentId, input.threadId);
        const grant = liveGrant(registry, input.environmentId, input.threadId);
        if (grant === null) return no("no edit grant for this session");
        const chat = chatNow(registry, input.environmentId, input.threadId);
        const approval = chat?.pending.approvals.find((candidate) => candidate.requestId === input.requestId) ?? null;
        if (approval === null) return no("the request is not open");
        const candidate = editGrantCandidate(grant, chat, approval, { attended: input.attended === true });
        if (typeof candidate === "string") return no(candidate);
        const slot = `${key} ${input.requestId}`;
        if (answering.has(slot)) return no("it is being answered");
        answering.add(slot);
        try {
          const folder = folderNow(registry, input.environmentId, input.threadId);
          const verdict = await editVerdict(folder, candidate.files);
          if (!verdict.allowed) return no(verdict.reason ?? "the launcher refused the files");
          // Revoked, restarted or answered while the launcher was asked: nothing is sent.
          const still = liveGrant(registry, input.environmentId, input.threadId);
          if (still === null || still.providerSessionId !== grant.providerSessionId || still.answered.includes(input.requestId)) return no("the grant changed meanwhile");
          editGrants.answered(key, input.requestId, candidate.files);
          // Allow once, never acceptForSession: no mode, rule or dir is added (editGrant.ts).
          const answer = { environmentId: input.environmentId, threadId: input.threadId, requestId: input.requestId, decision: "accept" as const };
          const result = await answerApproval(answer, chatNow(registry, input.environmentId, input.threadId), options.codexApprovalCheck, codexAccepted, folder, () => respondToApproval.run(registry, answer));
          return result.ok ? { ok: true as const, value: { answered: true, reason: null } } : result;
        } finally {
          answering.delete(slot);
        }
      },
    },
    /**
     * The threads' edit grants in this client (memory only): `get` the one that holds (null when
     * none or it ended), `autoAllowed` what grants answered by themselves (request id -> files, for
     * the feed), `revoke` (the chip's Revoke), `subscribe` for the chip.
     */
    editGrants: {
      get: (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId, threadId: ThreadId): EditGrant | null => liveGrant(registry, environmentId, threadId),
      /** The grant while it holds, without ending one that no longer does (a render's snapshot: no side effects). */
      peek: (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId, threadId: ThreadId): EditGrant | null => {
        const grant = editGrants.get(keyOf(environmentId, threadId));
        return grant !== null && editGrantEnded(grant, chatNow(registry, environmentId, threadId)) === null ? grant : null;
      },
      autoAllowed: (environmentId: EnvironmentId, threadId: ThreadId) => editGrants.autoAllowed(keyOf(environmentId, threadId)),
      revoke: (environmentId: EnvironmentId, threadId: ThreadId): boolean => editGrants.revoke(keyOf(environmentId, threadId)),
      subscribe: (listener: () => void) => editGrants.subscribe(listener),
    },
    /**
     * Answers `cancel` to a request T3 left pending on a run that already ended
     * (`requests[].leftOpen`: a Stop from the roster, T3 web or a provider crash), so T3 stops
     * treating it as open: it refuses snooze, usage-limit recovery and resume while one is
     * pending (Orchestrator.ts:2794, 4531, 4558) and its web shows a dead card. Refused for any
     * other request (`leftOpenRefusal`). Nothing is allowed or denied by it.
     */
    closeLeftOpen: gated(
      {
        label: respondToApproval.label,
        run: (registry, input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly requestId: string }) =>
          respondToApproval.run(registry, { ...input, decision: "cancel" }),
      },
      (registry, input) => leftOpenRefusal(input.requestId, chatNow(registry, input.environmentId, input.threadId)),
    ),
    /** Answers a question card: one string (or several, multi-select) per question id. */
    answerQuestion: gated(answerQuestion, (registry, input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly requestId: string; readonly answers: ChatAnswers }) =>
      checkQuestionAnswers(input.requestId, input.answers, chatNow(registry, input.environmentId, input.threadId)),
    ),
    /** Dismisses a question the provider marked dismissible. */
    dismissQuestion: wrapCommand(
      threads.dismissUserInput,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly requestId: string }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId, requestId: RuntimeRequestId.make(input.requestId), commandId: CommandId.make(newId()) },
      }),
      () => undefined,
    ),
    answerSecret,

    /**
     * Loads the previous page of history: "loaded" | "noop" (nothing older) | "busy" | "error". With
     * `workAnchorId` (a ChatItem's `deferredWork.anchorId`) it loads that collapsed work group instead.
     */
    loadEarlier: wrapCommand(
      threads.loadEarlierHistory,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly workAnchorId?: string | undefined }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId, ...(input.workAnchorId === undefined ? {} : { workAnchorId: input.workAnchorId }) },
      }),
      (result) => ({ outcome: result._tag, message: result._tag === "error" ? result.message : null }),
    ),
    /**
     * One item with its full input and output (T3 trims tool inputs over 16 KB on the wire), or
     * null when the server no longer has it.
     */
    getItem: wrapCommand(
      getTurnItem,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly itemId: string; readonly revision?: string | null }) => ({
        environmentId: input.environmentId,
        input: {
          threadId: input.threadId,
          itemId: input.itemId as TurnItemId,
          ...(input.revision ? { revision: input.revision } : {}),
        },
      }),
      (result): ChatItem | null =>
        result.item === null
          ? null
          : toChatItem({ position: 0, visibility: "local", sourceThreadId: result.item.threadId, sourceItemId: result.item.id, item: result.item }),
    ),
    /** Changes the thread's model (thread metadata; there is no dedicated model command). */
    /** `bot`: a Bot's thread, which may only move to an allowed instance (`botProviderRefusal`). */
    setModel: wrapCommand(
      threads.updateMetadata,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly model: ModelRef; readonly bot?: boolean }) => {
        const refused = input.bot === true ? botProviderRefusal(input.model.instanceId, { dev: devBots() }) : null;
        if (refused !== null) throw new Error(refused);
        // A model or instance change ends the thread's edit grant (editGrant.ts).
        editGrants.revoke(keyOf(input.environmentId, input.threadId));
        return {
        environmentId: input.environmentId,
        input: {
          threadId: input.threadId,
          modelSelection: toModelSelection(input.model),
          commandId: CommandId.make(newId()),
        },
        };
      },
      () => undefined,
    ),
    /** Supervised is RUNTIME_MODES.supervised; see bots.ts for Bot threads. Unknown modes are refused. */
    /** A thread on a Bots instance (claude-bots, codex-bots) stays Supervised: any other mode is refused. */
    setRuntimeMode: gated(
      wrapCommand(
        threads.setRuntimeMode,
        (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly runtimeMode: RuntimeModeName }) => ({
          environmentId: input.environmentId,
          input: { threadId: input.threadId, runtimeMode: toT3RuntimeMode(input.runtimeMode), commandId: CommandId.make(newId()) },
        }),
        () => undefined,
      ),
      (registry, input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly runtimeMode: RuntimeModeName }) =>
        botRuntimeModeRefusal(chatNow(registry, input.environmentId, input.threadId)?.model.instanceId ?? null, input.runtimeMode),
    ),
    /** Marks the thread read up to `visitedAt` (ISO; the newest item the viewer saw), for roster unread state. */
    markVisited: wrapCommand(
      threads.visit,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly visitedAt: string }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId, visitedAt: input.visitedAt, commandId: CommandId.make(newId()) },
      }),
      () => undefined,
    ),
    /**
     * Marks the thread unread again (T3 `thread.mark-unread`: its last visit moves to just before
     * the latest completed run). T3 refuses a thread with no completed run.
     */
    markUnread: wrapCommand(
      threads.markUnread,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId, commandId: CommandId.make(newId()) },
      }),
      () => undefined,
    ),
  };
}

export type Thread = ReturnType<typeof makeThread>;
