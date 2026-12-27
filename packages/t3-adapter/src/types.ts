/**
 * Our own plain view types. Everything the adapter hands to bot-web, bot-kit
 * or a script is one of these: copies of T3 data, never T3 objects. Strings
 * that come from a T3 union (statuses, modes, kinds) stay `string` so a new
 * value from a newer T3 flows through as "unknown" instead of breaking a
 * switch; timestamps are ISO strings.
 *
 * This file must not import T3 runtime code: bot-kit (lib ESNext, no DOM)
 * imports it. Only the ID brand types come from ./ids.ts.
 */
import type { EnvironmentId, ProjectId, ThreadId } from "./ids.ts";

export type { EnvironmentId, ProjectId, ThreadId } from "./ids.ts";

/**
 * Minimal synchronous key/value storage (window.localStorage, or a Map in tests). The
 * connection catalog keys are prefixed `openbots:`; bot-kit's prefs use `openbots.prefs.v1`.
 */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * One cross-chat message match (T3 `orchestration.searchThreads`, which scans the finished user and
 * assistant messages of active threads in active projects): at most ONE per thread, ranked by T3
 * (#24343: whole words first, then the person's messages, how often the chat uses the words, the
 * newest).
 */
export interface MessageSearchMatch {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  /** Who wrote the message: "user" | "assistant" today. */
  readonly source: string;
  /** At most 240 characters around the first match, whitespace collapsed, "…" where T3 cut it. */
  readonly snippet: string;
  /** When the message was written (ISO), when T3 knows. */
  readonly messageCreatedAt: string | null;
  /** The message the snippet is from (a feed row's `messageId`); null from servers before #24343. */
  readonly messageId: string | null;
  /**
   * How well it matches: 1 whole words, 0.8 a word start, 0.3 inside words, plus 0.25 when the words
   * are written together as typed, else 0.1 when near. Null from older servers.
   */
  readonly quality: number | null;
  /** How many of the chat's newest messages match as well; null from older servers. */
  readonly hits: number | null;
}

/** `t3.search.messagesAtom`: "idle" for a query too short (or long) to send, else the request's state. */
export interface MessageSearchState {
  readonly status: "idle" | "loading" | "ready" | "error";
  /** The query the matches are for (trimmed). */
  readonly query: string;
  readonly matches: ReadonlyArray<MessageSearchMatch>;
  readonly error: string | null;
}

/**
 * Find in one chat (T3 `orchestration.searchThread`): how many places in the chat's entries match,
 * which one is active, and where it is (`entryId`: the timeline entry; `occurrence`: the match's
 * index inside it). `index` asks for another match (Next / Previous).
 */
export interface ChatFindState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly query: string;
  readonly total: number;
  readonly activeIndex: number;
  readonly match: { readonly entryId: string; readonly runId: string | null; readonly occurrence: number } | null;
  readonly error: string | null;
}

/** A chat's whole conversation for export (T3 `GET /api/orchestration/threads/:id/transcript`): its messages in order. */
export interface ChatTranscript {
  readonly threadId: string;
  readonly title: string;
  readonly updatedAt: string | null;
  readonly messages: ReadonlyArray<{ readonly role: "user" | "assistant"; readonly text: string; readonly at: string | null }>;
}

/**
 * One of a model's own options as T3 sends it (`ModelSelection.options`): the reasoning effort is
 * `{ id: "effort", value: "high" }` on Claude and `{ id: "reasoningEffort", value: "high" }` on Codex.
 */
export interface ModelOptionView {
  readonly id: string;
  readonly value: string | boolean;
}

/**
 * A model choice: provider instance plus model slug, and the model's own options (its reasoning
 * effort) when the owner picked any. No options: the provider's defaults ("Default effort").
 */
export interface ModelRef {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: ReadonlyArray<ModelOptionView>;
}

/**
 * A T3 runtime mode. A string, because T3 adds modes; the known ones are in RUNTIME_MODES
 * ("approval-required" is what the UI calls Supervised). Commands refuse unknown modes.
 */
export type RuntimeModeName = string;

/**
 * A command or tool item's status in OpenBots' view once its run ended with nothing having
 * reported how it ended (chatView `itemEndedUnreported`; T3 itself still says "running").
 */
export const UNREPORTED_STATUS = "unreported";

export const RUNTIME_MODES = Object.freeze({
  supervised: "approval-required",
  autoAcceptEdits: "auto-accept-edits",
  auto: "auto",
  fullAccess: "full-access",
} as const);

/** How to answer an approval card. Never offer `acceptForSession` for connector tools (decision 3). */
export type ApprovalDecision = "accept" | "acceptForSession" | "decline" | "cancel";

/**
 * What the launcher answers when it is asked to allow a Claude Bot's edit (heldEdits.ts; its route's
 * states, docs/dev/control-api.md). `refused`: nothing was allowed, `why` for a person. `unknown`:
 * no answer came back, so it may have been.
 */
export type AllowEditAnswer =
  | { readonly state: "sent"; readonly session: boolean }
  | { readonly state: "waiting"; readonly command: { readonly command: string | null; readonly threadId: string | null } | null }
  | { readonly state: "changed"; readonly place: string | null }
  | { readonly state: "gone" | "direct" | "unknown" }
  | { readonly state: "refused"; readonly why: string };

/** What a card says of an Allow that didn't go through at once. */
export type HeldEdit =
  /** A command runs: which, and the chat to stop for it to end (nulls when not known). */
  | { readonly kind: "waiting"; readonly command: string | null; readonly threadId: string | null }
  /** The file goes somewhere else than the card said: `place` through a link, null where its path says. */
  | { readonly kind: "moved"; readonly place: string | null }
  | { readonly kind: "refused"; readonly why: string }
  | { readonly kind: "unsure" };

/** What an answer to an approval came to. `session`: whether "this session" was given (null: not asked, or not the launcher's to say). */
export interface ApprovalAnswered {
  readonly outcome: "sent" | "taken-back" | "superseded";
  readonly session: boolean | null;
}

/** A secret T3 reads from one of its secret providers (T3's SecretReference); never the secret itself. */
export interface InstanceSecretReference {
  readonly provider: string;
  readonly reference: string;
}

/** One T3 provider-instance environment variable. A user's own entry may name a secret instead of a value; ours are always strings. */
export interface InstanceEnvironmentEntry {
  readonly name: string;
  readonly value: string | InstanceSecretReference;
  readonly sensitive?: boolean;
  readonly valueRedacted?: boolean;
}

/** A T3 provider instance as settings hold it (driver-specific `config`). */
export interface ProviderInstanceInput {
  readonly driver: string;
  readonly displayName?: string;
  readonly enabled?: boolean;
  /** Variables T3 sets for the instance's processes (no `$VAR` expansion). `valueRedacted`: a stored secret T3 keeps as is. */
  readonly environment?: ReadonlyArray<InstanceEnvironmentEntry>;
  readonly config?: Readonly<Record<string, unknown>>;
}

// ---------------------------------------------------------------- servers

/** A saved T3 server (environment). */
export interface ServerView {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly httpBaseUrl: string | null;
  readonly enabled: boolean;
}

export interface ServersState {
  /** False until the saved catalog has been read. */
  readonly isReady: boolean;
  readonly servers: ReadonlyArray<ServerView>;
}

/** Live connection state of one server. `unknown` is a phase this build does not know. */
export interface ServerConnectionView {
  readonly phase: "idle" | "connecting" | "connected" | "offline" | "retrying" | "blocked" | "unknown";
  /** Connected and synchronized: data on screen is live. */
  readonly ready: boolean;
  readonly error: string | null;
  /**
   * Why the last attempt failed, when it did: "authentication" | "permission" | "configuration" |
   * "unsupported" (blocked) or "network" | "timeout" | "transport" | "endpoint-unavailable" |
   * "remote-unavailable" (transient) today; any string from a newer T3.
   */
  readonly errorReason?: string | null;
  /** Epoch ms of the next automatic retry, if one is scheduled. */
  readonly retryAt: number | null;
}

/** Pair with a server: a pairing link (`…/pair#token=…`) or a host plus one-time code. */
export type PairInput = { readonly pairingUrl: string } | { readonly host: string; readonly pairingCode: string };

export interface VersionSkew {
  readonly kind: "server-older" | "server-newer" | "different";
  readonly serverVersion: string;
  readonly expectedVersion: string;
  readonly message: string;
}

export interface ProviderModelView {
  readonly slug: string;
  readonly name: string;
  readonly isDefault: boolean;
  /** Its reasoning levels (T3's reasoning option for this model), or null when it has none. */
  readonly effort?: ModelEffortView | null;
}

/**
 * A model's reasoning control as T3 describes it (`capabilities.optionDescriptors`, the one
 * `isReasoningSelect` picks): its option id and the levels it takes, lowest first. "Default" is
 * not a level: choosing it sends no option and the provider decides.
 */
export interface ModelEffortView {
  /** The option id T3 sends: "effort" (Claude), "reasoningEffort" (Codex), an ACP agent's own. */
  readonly id: string;
  readonly levels: ReadonlyArray<{ readonly id: string; readonly label: string }>;
}

/** One provider instance as the server reports it (server config `providers`). */
export interface ProviderView {
  readonly instanceId: string;
  readonly driver: string;
  readonly displayName: string | null;
  readonly enabled: boolean;
  readonly installed: boolean;
  /** "ready" | "warning" | "error" | "disabled" today; any string from a newer T3. */
  readonly status: string;
  /** "authenticated" | "unauthenticated" | "unknown" today. */
  readonly authStatus: string;
  /** The login's email, else T3's label for it ("Claude Max Subscription", "Amazon Bedrock"). */
  readonly authLabel: string | null;
  /** How it is logged in, when T3 says: "bedrock", "apiKey", a subscription type ("max"), "oauth-personal"… */
  readonly authType?: string | null;
  readonly message: string | null;
  /** When the server last checked this provider (ISO; its refresh moves it). */
  readonly checkedAt?: string | null;
  /** CLAUDE_CONFIG_DIR / CODEX_HOME the server resolved for this instance, if reported. */
  readonly homePath: string | null;
  readonly models: ReadonlyArray<ProviderModelView>;
  /** Its turns take image attachments (known drivers only; see providers.ts). */
  readonly imageAttachments: boolean;
  /**
   * It can compact (providers.ts `supportsCompact`: it lists T3's `compact` command and isn't an
   * ACP-registry agent): "Tidy up" sends `/compact` as a turn of its own. Claude and Codex can.
   */
  readonly supportsCompact?: boolean;
  /** What the provider takes as a slash prompt at a message's start (`/compact`, `/review`…), its own list. */
  readonly slashCommands?: ReadonlyArray<ProviderPromptView>;
  /** Its skills a person may run (`/name`): enabled, and not agent-only (T3's `userInvocable: false`). */
  readonly skills?: ReadonlyArray<ProviderPromptView>;
}

/** A slash command or skill a provider lists. */
export interface ProviderPromptView {
  readonly name: string;
  readonly description: string | null;
}

/** What bot-web shows about a connected server. */
export interface ServerInfo {
  readonly serverVersion: string | null;
  readonly providers: ReadonlyArray<ProviderView>;
  /**
   * It stores file attachments a message references (T3's `capabilities.fileAttachments`): the
   * largest it takes, never over what a turn may carry (50 MB). Null: images only.
   */
  readonly fileAttachments?: { readonly maxUploadBytes: number } | null;
  /** It starts a send in a new agent conversation when asked ("Start fresh": T3's `freshContext`). */
  readonly freshContext?: boolean;
}

// ---------------------------------------------------------------- shell

/** The facts bot-kit's attention model needs about a thread (see bot-kit roster/attention). */
export interface AttentionInput {
  readonly status: string;
  /** `createdAt`: when it was asked (ISO), when the server says. */
  readonly pendingRuntimeRequest: { readonly id: string; readonly kind: string; readonly createdAt?: string | null } | null;
  readonly lastError: string | null;
  /**
   * T3's class and code for that failure (the shell's `lastErrorClass`, `lastErrorCode`: "transport_error",
   * "api_error_401"), when the server sent them; null when the error is only words (a session error).
   * Optional for older fixtures.
   */
  readonly lastErrorClass?: string | null;
  readonly lastErrorCode?: string | null;
  readonly latestRunCompletedAt: string | null;
  readonly lastVisitedAt: string | null;
  readonly activityRunStatus: string | null;
  /**
   * Background work the agent left running after its run (T3's `pendingBackgroundTasks`: a
   * subagent, a background command, a monitor), counted. Optional for older fixtures.
   */
  readonly backgroundTasks?: number;
  /** Which of them are helpers with a chat of their own: those chats' ids. */
  readonly backgroundHelpers?: ReadonlyArray<string>;
  /** The run waits on another chat it started (T3's `blockedOnThreadWait`). Optional for older fixtures. */
  readonly blockedOnThreadWait?: boolean;
}

export interface ThreadSummary extends AttentionInput {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  /**
   * The parent chat when this thread is a helper (a T3 subagent: threadView `helperParentOf`),
   * else null. Helpers belong inside their parent's chat, never in a list. Optional for older fixtures.
   */
  readonly helperOf?: string | null;
  readonly title: string;
  readonly model: ModelRef;
  readonly providerInstanceId: string;
  readonly runtimeMode: string;
  readonly interactionMode: string;
  readonly activeRunId: string | null;
  /** The thread's latest run (finished or not), or null before the first; optional for older fixtures. */
  readonly latestRunId?: string | null;
  readonly lastMessage: { readonly role: string; readonly text: string } | null;
  /** When the latest run started (ISO), or null. */
  readonly latestRunStartedAt: string | null;
  /** The newest user-role message (the person, a routine or a wake; ISO), or null. */
  readonly latestUserMessageAt: string | null;
  readonly createdAt: string;
  /**
   * T3's row time: it also moves for bookkeeping nobody sees (reaping an idle agent 30 minutes
   * after a run, settings), so it is no activity time (bot-kit roster `activityAt`).
   */
  readonly updatedAt: string;
  readonly pinnedAt: string | null;
  readonly settledAt: string | null;
  readonly snoozedUntil: string | null;
  readonly archivedAt: string | null;
  /** Set when auto-settle is off for this thread (Bot home threads). */
  readonly autoSettleDisabledAt: string | null;
}

/** One reply of a chat as `t3.bots.threadReplies` reads it: the T3 message id, its text, its place and time (ISO or null). */
export interface ChatReplyText {
  readonly id: string;
  readonly text: string;
  readonly streaming: boolean;
  readonly position: number;
  readonly at: string | null;
}

/**
 * What `t3.bots.restartIdleSession` did to a thread's provider session: restarted it (the next
 * turn starts a new session, which reads the Bot folder's files again), found none live (the next
 * turn starts one anyway), or found the thread busy (nothing changed; try again once it is quiet).
 */
export type SessionRestartOutcome = "restarted" | "none" | "busy";

/** `t3.bots.restartIdleSession`'s answer: the outcome, and what keeps a busy thread busy. */
export interface SessionRestartResult {
  readonly outcome: SessionRestartOutcome;
  /** "run" (preparing, starting, running, settling), "queued" (about to start), "background" (work the agent left running); null unless busy. */
  readonly busy: "run" | "queued" | "background" | null;
}

export interface ProjectSummary {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly defaultModel: ModelRef | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** One change of the live shell, for Node watchers (script `watchShell`). */
export type ShellItemView =
  | { readonly kind: "snapshot"; readonly projects: ReadonlyArray<ProjectSummary>; readonly threads: ReadonlyArray<ThreadSummary> }
  | { readonly kind: "project"; readonly project: ProjectSummary }
  | { readonly kind: "project-removed"; readonly projectId: string }
  | { readonly kind: "thread"; readonly thread: ThreadSummary }
  | { readonly kind: "thread-removed"; readonly threadId: string }
  | { readonly kind: "synchronized" }
  /** Project metadata only (repository identity): replaces nothing a watcher keeps. */
  | { readonly kind: "enrichment" }
  | { readonly kind: "unknown" };

/** Projects and threads of one server. Deleted threads never appear; archived ones are listed apart. */
export interface ShellView {
  /** "empty" | "cached" | "synchronizing" | "live" today. */
  readonly status: string;
  /** True once any snapshot (cached or live) has arrived. */
  readonly loaded: boolean;
  readonly error: string | null;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly threads: ReadonlyArray<ThreadSummary>;
  readonly archivedThreads: ReadonlyArray<ThreadSummary>;
}

/** A server's archived threads (`t3.shell.archivedAtom`): T3 lists them apart from the shell. */
export interface ArchivedShellView {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly threads: ReadonlyArray<ThreadSummary>;
}

/**
 * One project's settled threads older than the shell's cut (`t3.shell.olderChatsAtom`): the shell
 * keeps only the newest 25 settled threads of the whole server (T3 #24723), so a Bot's older side
 * chats are read here, in pages, only when the shell counts some. `count`: how many the shell left out.
 */
export interface OlderChatsView {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly count: number;
  readonly threads: ReadonlyArray<ThreadSummary>;
}

/**
 * A thread's newest visible message, for roster previews (`t3.thread.previewsAtom`). T3's shell
 * rows never carry message text (`latestVisibleMessage` is always null there: thread detail owns
 * bodies), so previews come from the thread subscription.
 */
export interface ThreadPreview {
  /** The message's T3 id (e.g. to recognize the creation intro by its fixed id). */
  readonly messageId: string;
  /** "user" or "assistant" today (kept a string). */
  readonly role: string;
  /** The message text, cut to 2,000 characters. */
  readonly text: string;
  /** ISO time of its last update. */
  readonly at: string | null;
  /** Written by the person (not a routine, a wake or another agent). */
  readonly fromUser: boolean;
  /** Still streaming. */
  readonly streaming: boolean;
  /**
   * What the thread's pending request is about, when `fetchPreview` was asked for it
   * (`pendingRequestId`): the roster says "Wants to use Notes", not T3's kind "command".
   */
  readonly pending?: ThreadPendingPreview | null;
  /**
   * The thread's latest run when it failed and the shell can't say so: the launcher stopped it for a
   * Codex failure T3 couldn't read (codexTurnFailure.ts; the shell: "interrupted"), or the Bots' gate
   * stopped it (gateStop.ts, with its `code`; "completed"). The roster says what failed.
   */
  readonly runFailure?: { readonly runId: string; readonly message: string; readonly code?: string } | null;
}

/** A pending request and the call it is about (policy `pendingApprovalTarget`). */
export interface ThreadPendingPreview {
  readonly requestId: string;
  /** T3's request kind; an ACP form that is an MCP tool approval counts as "mcp-elicitation". */
  readonly requestKind: string;
  /** The app T3 names on an app request, or null. */
  readonly appName: string | null;
  /** The tool call, command or file change it is about (policy `linkApprovalTool`), or null. */
  readonly tool: Extract<ChatItem, { readonly kind: "tool" | "command" | "file_change" }> | null;
  /** A WebFetch ("fetch") or WebSearch ("search") it is about (policy `webCallOf`; "web" when it names neither), else null or absent. */
  readonly web?: "fetch" | "search" | "web" | null;
  /** How many approvals of its run ask for that same call, this one included (2 for the chat's "Send 2 emails?"); absent means 1. */
  readonly alike?: number;
  /** A question card's questions (the Tasks page answers a simple one in place); absent for approvals. */
  readonly questions?: ReadonlyArray<ChatQuestion>;
  /** The run it belongs to, when T3 names one. */
  readonly runId?: string | null;
}

// ---------------------------------------------------------------- files

export interface FileRef {
  readonly environmentId: EnvironmentId;
  /** The project's workspace root (absolute path on the server). */
  readonly workspaceRoot: string;
  /** Workspace-relative path. */
  readonly path: string;
}

export interface FileContents {
  readonly path: string;
  readonly contents: string;
  readonly byteLength: number;
  readonly truncated: boolean;
}

export interface FileSearchInput {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
  readonly query: string;
  readonly limit?: number;
  readonly caseSensitive?: boolean;
  readonly wholeWord?: boolean;
  readonly regex?: boolean;
}

/** A directory's immediate children (`projects.listEntries` with a directory). */
export interface FileListInput {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
  /** Workspace-relative directory; "" is the root. */
  readonly directory: string;
}

export interface FileEntryView {
  /** Workspace-relative path. */
  readonly path: string;
  /** "file" | "directory" today. */
  readonly kind: string;
}

export interface FileListResult {
  readonly entries: ReadonlyArray<FileEntryView>;
  readonly truncated: boolean;
}

export interface FileSearchResult {
  readonly matches: ReadonlyArray<{
    readonly path: string;
    readonly line: number;
    readonly text: string;
    readonly ranges: ReadonlyArray<{ readonly start: number; readonly end: number }>;
  }>;
  readonly truncated: boolean;
}

// ---------------------------------------------------------------- routines

/** A routine's trigger. `unknown` covers trigger types this build cannot edit. */
export type RoutineSchedule =
  | { readonly type: "interval"; readonly everyMs: number }
  | { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays: ReadonlyArray<number> | null }
  /** One run at an instant (ISO with its offset; T3 stores UTC). After it ran, or once its time passed paused, `nextRunAt` is null. */
  | { readonly type: "once"; readonly runAt: string }
  | { readonly type: "webhook" }
  | { readonly type: "unknown"; readonly raw: string };

/**
 * Where a routine's runs go (T3's `threadMode`): `continue` in its thread with everything said there,
 * `fresh_session` in its thread but each run in a new agent session (a short context: cheaper), or
 * `new_thread`, a new chat per run (a thread-less task).
 */
export type RoutineThreadMode = "continue" | "fresh_session" | "new_thread";

/** A T3 scheduled task, as a Bot routine. */
export interface RoutineView {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly schedule: RoutineSchedule;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | null;
  readonly threadMode: RoutineThreadMode;
  readonly model: ModelRef;
  readonly runtimeMode: string;
  readonly nextRunAt: string | null;
  readonly lastRunAt: string | null;
  /** "never" | "running" | "succeeded" | "failed" today. */
  readonly lastRunStatus: string;
  readonly lastRunError: string | null;
  readonly runCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** "user" | "agent" | "system" today: an agent's own `schedule_task` already shows a chip in its chat. */
  readonly createdBy: string;
  /** "web" | "mobile" | "mcp" | "provider" | "server" today. */
  readonly creationSource: string;
}

/** A webhook routine's endpoint as T3 lists it (the path carries its URL token: launcher only). */
export interface RoutineWebhookView {
  readonly id: string;
  readonly projectId: ProjectId;
  readonly enabled: boolean;
  /** `/api/hooks/<id>/<token>`, or null (not a webhook routine). */
  readonly path: string | null;
  readonly hasSecret: boolean;
}

/** One request a webhook routine received (T3's deliveries list). Outcome strings are T3's. */
export interface WebhookDeliverySummaryView {
  readonly id: string;
  readonly receivedAt: string;
  readonly method: string;
  readonly contentType: string | null;
  readonly bodyBytes: number;
  readonly outcome: string;
  readonly signatureVerified: boolean;
  readonly missingFields: ReadonlyArray<string>;
  readonly error: string | null;
}

/** One request with its headers (credentials redacted by T3), body and the prompt it rendered. */
export interface WebhookDeliveryView extends WebhookDeliverySummaryView {
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly bodyTruncated: boolean;
  readonly renderedPrompt: string | null;
}

/**
 * A routine that runs on each signed request to its webhook (the launcher's event triggers):
 * Supervised, like every Bot routine. `secret` signs requests (HMAC-SHA256 over the body, hex,
 * `sha256=` prefixed in `header`); omit it on an update to keep the stored one.
 */
export interface WebhookRoutineInput {
  readonly id?: string;
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | null;
  readonly model: ModelRef;
  readonly signature: { readonly header: string; readonly secret?: string };
}

export interface RoutinesState {
  readonly status: "loading" | "ready" | "error";
  readonly error: string | null;
  readonly routines: ReadonlyArray<RoutineView>;
}

/** Create (no `id`) or update a routine. Bot routines always run Supervised in the Bot's home thread. */
export interface RoutineInput {
  readonly environmentId: EnvironmentId;
  readonly id?: string;
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly schedule:
    | { readonly type: "interval"; readonly everyMs: number }
    | { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> }
    | { readonly type: "once"; readonly runAt: string };
  readonly projectId: ProjectId;
  /** Null: a new chat per run (`new_thread`). */
  readonly threadId: ThreadId | null;
  /** With a thread: `fresh_session` starts each run in a new agent session there. Absent: `continue`. */
  readonly freshSession?: boolean;
  readonly model: ModelRef;
}

// ---------------------------------------------------------------- bots

export interface CreateBotWorkspaceInput {
  readonly environmentId: EnvironmentId;
  /** The project's id, when the caller chose it (noted before it is sent: bot-web `cutCreates`); fresh otherwise. */
  readonly projectId?: string;
  /** Absolute folder for the Bot (created if missing). */
  readonly workspaceRoot: string;
  /** Project title, and the home thread's title. */
  readonly title: string;
  /** Files to write into the folder, workspace-relative path to contents (AGENTS.md, bot.json, …). */
  readonly files: Readonly<Record<string, string>>;
  readonly model: ModelRef;
  /** Starter routines, created PAUSED in the home thread (Supervised, the Bot's model). */
  readonly routines?: ReadonlyArray<BotRoutineInput>;
}

/** A starter routine for `bots.createWorkspace`: there is no `enabled`, they always start paused. */
export interface BotRoutineInput {
  /** The caller's key for it (BotSpec routine id); the result maps it to the T3 task id. */
  readonly key: string;
  readonly title: string;
  readonly prompt: string;
  readonly schedule: RoutineInput["schedule"];
}

export interface BotWorkspace {
  readonly projectId: ProjectId;
  readonly homeThreadId: ThreadId;
  /** BotRoutineInput.key → the created (paused) T3 scheduled task id. */
  readonly routines: Readonly<Record<string, string>>;
}

/** An edit to an existing Bot (`bots.update`). Omitted parts stay as they are. */
export interface UpdateBotInput {
  readonly projectId: string;
  readonly homeThreadId: string | null;
  readonly workspaceRoot: string;
  /** Files to (re)write, workspace-relative: bot.json and the generated persona files. */
  readonly files?: Readonly<Record<string, string>>;
  /** New project and home thread title. */
  readonly title?: string;
  /** New model for the project and its home thread. */
  readonly model?: ModelRef;
  /** The Bot's side chats: a new model applies to them too (docs/hld/side-chats.md). */
  readonly chatThreadIds?: ReadonlyArray<string>;
  /**
   * Routine id → its new prompt (a template update, bot-kit bots/templateUpdate.ts): each stored
   * task is saved again with only its prompt changed (trigger, thread, model and pause state kept).
   */
  readonly routinePrompts?: Readonly<Record<string, string>>;
}

/** Where the "bots" provider instance stands on a server. */
export interface BotsProviderStatus {
  readonly instanceId: string;
  /** The instance exists in the server's settings (it may still be probing). */
  readonly configured: boolean;
  readonly enabled: boolean;
  /** The server reports a login for this instance. */
  readonly authenticated: boolean;
  /** T3's auth status ("authenticated" | "unauthenticated" | "unknown" today); null without the instance. */
  readonly authStatus?: string | null;
  /** e.g. "bedrock" for inherited Amazon Bedrock, "apiKey", a subscription type. */
  readonly authType?: string | null;
  readonly authLabel?: string | null;
  /** The server found the CLI (false: not installed where it looks); null without the instance or before a probe. */
  readonly installed?: boolean | null;
  readonly status: string | null;
  readonly message: string | null;
  readonly homePath: string | null;
}

// ---------------------------------------------------------------- chat (thread.chatAtom)

/** A stored attachment on a message (image or file). */
/** A file T3 holds for the next message (`t3.attachments.upload`), referenced by id when it is sent. */
export interface ChatFileAttachmentRef {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface ChatAttachmentView {
  readonly id: string;
  /** "image" | "file" today. */
  readonly type: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number | null;
}

export interface ChatQuestionOption {
  readonly label: string;
  readonly description: string;
  /** What the answer carries; the label when the provider sent no value. */
  readonly value: string;
}

export interface ChatQuestion {
  readonly id: string;
  readonly header: string;
  readonly question: string;
  readonly options: ReadonlyArray<ChatQuestionOption>;
  readonly multiSelect: boolean;
  /** Free text is allowed unless the provider said no (T3: `allowCustomAnswer !== false`). */
  readonly allowCustomAnswer: boolean;
  readonly required: boolean;
  readonly initialAnswer: string | null;
  /**
   * A question T3 itself asks rather than the Bot: "resume-compaction" is Claude's "Compact it
   * before continuing?" when an idle chat of 100k+ tokens resumes (ClaudeAdapterV2 onUserDialog),
   * shown in OpenBots' words (resumeCompaction.ts); its option values stay T3's labels.
   */
  readonly kind?: "resume-compaction";
}

/** One answer per question id: a string, or several for multi-select. */
export type ChatAnswers = Readonly<Record<string, string | ReadonlyArray<string>>>;

export interface ChatApprovalOption {
  /** T3's ProviderApprovalDecision ("accept", "acceptForSession", "acceptAlways", "decline", "cancel"). */
  readonly decision: string;
  readonly label: string;
  readonly warning: string | null;
}

/**
 * A dynamic tool's input as it arrived. T3 cuts inputs over 16 KB to a one-line preview on the
 * wire; fetch the full item with `thread.getItem` before rendering a draft from it.
 */
export type ChatToolInput =
  | { readonly kind: "none" }
  | { readonly kind: "object"; readonly value: Readonly<Record<string, unknown>> }
  | { readonly kind: "truncated"; readonly preview: string }
  | { readonly kind: "other"; readonly text: string };

/** A page an `html_render` tool call published (T3's HtmlRenderReference). */
export interface ChatHtmlRender {
  readonly attachmentId: string;
  readonly title: string;
  /** The raw reference, for HtmlRenderFrame's height math. */
  readonly reference: Readonly<Record<string, unknown>>;
}

interface ChatItemCommon {
  readonly id: string;
  /** T3's item type (`assistant_message`, …), kept for every kind, including `unknown`. */
  readonly type: string;
  /** Item status: idle | pending | running | waiting | completed | failed | cancelled | interrupted today. */
  readonly status: string;
  readonly title: string | null;
  readonly runId: string | null;
  readonly providerTurnId: string | null;
  /** The provider's id for the item (`nativeItemRef.nativeId`): tool-call ids link approvals to tools. */
  readonly nativeId: string | null;
  readonly parentItemId: string | null;
  /** Order in the visible timeline. */
  readonly position: number;
  /** "local" | "inherited" | "synthetic": inherited requests can only be answered where they were asked. */
  readonly visibility: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly updatedAt: string | null;
  /**
   * T3 sent a big finished work group as its first step only (#26240: over 150 steps in one run):
   * `more` steps follow it, loaded with `thread.loadEarlier({ workAnchorId: anchorId })`. Absent otherwise.
   */
  readonly deferredWork?: { readonly more: number; readonly anchorId: string };
}

/**
 * One visible turn item, typed by `kind` (ours, stable) with T3's `type` alongside. Item types
 * this build does not map arrive as `kind: "unknown"` so the feed can still show them.
 */
export type ChatItem = ChatItemCommon &
  (
    | {
        readonly kind: "user";
        readonly messageId: string;
        readonly text: string;
        readonly attachments: ReadonlyArray<ChatAttachmentView>;
        /** turn_start | queued_turn | steer | promoted_queued_to_steer today. */
        readonly inputIntent: string;
        readonly createdBy: string | null;
        readonly creationSource: string | null;
        /** Set when a routine (T3 scheduled task) sent the message. */
        readonly scheduledTaskId: string | null;
        readonly senderThreadId: string | null;
        /** The server's own `/compact` of a quiet chat: why (`beforeCacheExpires` | `onReturn` today). Absent otherwise. */
        readonly idleCompaction?: string;
        /** Sent with "Start fresh" (T3's `freshContext`): its run began a new agent conversation. Absent otherwise. */
        readonly freshContext?: true;
      }
    | {
        readonly kind: "assistant";
        readonly messageId: string;
        readonly text: string;
        readonly streaming: boolean;
        readonly attachments: ReadonlyArray<ChatAttachmentView>;
      }
    | { readonly kind: "reasoning"; readonly text: string; readonly streaming: boolean }
    | { readonly kind: "plan"; readonly planId: string; readonly markdown: string; readonly streaming: boolean }
    | {
        readonly kind: "todo";
        readonly steps: ReadonlyArray<{ readonly id: string; readonly text: string; readonly status: string }>;
        readonly explanation: string | null;
      }
    | {
        readonly kind: "question";
        readonly requestId: string;
        readonly questions: ReadonlyArray<ChatQuestion>;
        /** Filled once answered (back-filled from the request for older items). */
        readonly answers: ChatAnswers | null;
      }
    | {
        readonly kind: "approval";
        readonly requestId: string;
        readonly requestKind: string;
        readonly prompt: string | null;
        readonly appName: string | null;
        readonly options: ReadonlyArray<ChatApprovalOption> | null;
      }
    | {
        readonly kind: "secret";
        readonly label: string;
        readonly reason: string;
        readonly placeholder: string | null;
        /** pending | saved | declined | cancelled today. */
        readonly secretStatus: string;
      }
    | {
        readonly kind: "command";
        readonly command: string;
        /** The program a command runs (`npm`, `git`), for "Ran npm". */
        readonly program: string | null;
        readonly exitCode: number | null;
        readonly failed: boolean;
        readonly outputOmitted: boolean;
        /** It failed before it started (Claude Code refused it: callOutcome.ts). Only a full item (`thread.getItem`) can say. */
        readonly neverRan?: true;
        /** T3's synthetic "Preparing workspace" step (hidden). */
        readonly workspacePreparation: boolean;
      }
    | {
        readonly kind: "file_change";
        readonly fileName: string;
        readonly paths: ReadonlyArray<string>;
        readonly additions: number | null;
        readonly deletions: number | null;
      }
    | { readonly kind: "file_search"; readonly pattern: string | null; readonly resultCount: number | null }
    | {
        readonly kind: "web_search";
        readonly patterns: ReadonlyArray<string>;
        readonly results: ReadonlyArray<{ readonly title: string | null; readonly url: string | null }>;
      }
    | {
        readonly kind: "tool";
        /** Raw: `mcp__<server>__<tool>` (Claude), `<server>.<tool>` (ACP/Codex) or a bare name. */
        readonly toolName: string | null;
        /** T3's own MCP tool (`schedule_task`, `request_secret`, `html_render`…), any spelling. */
        readonly t3Tool: string | null;
        /** T3's display name for its own tool, e.g. "Schedule task". */
        readonly t3ToolLabel: string | null;
        readonly toolSource: { readonly key: string; readonly name: string; readonly kind: string } | null;
        readonly input: ChatToolInput;
        readonly outputFailed: boolean;
        readonly outputOmitted: boolean;
        /** It failed before it started (Claude Code refused it: callOutcome.ts). Only a full item (`thread.getItem`) can say. */
        readonly neverRan?: true;
        /** Ids the compact output keeps (`scheduledTaskId`, `threadId`, …). */
        readonly outputIds: Readonly<Record<string, string>>;
        readonly htmlRender: ChatHtmlRender | null;
      }
    | {
        readonly kind: "subagent";
        readonly prompt: string;
        readonly progress: string | null;
        readonly result: string | null;
        readonly childThreadId: string | null;
      }
    | {
        readonly kind: "notification";
        /** The message it stands in for: its run's `userMessageId` when it opened the turn. Null for a note inside a turn. */
        readonly standsForMessageId?: string | null;
        /** delegated_task | subagent | command | monitor | background_task | system today. */
        readonly source: string;
        readonly outcome: string;
        readonly summary: string;
        readonly detail: string | null;
      }
    | {
        readonly kind: "error";
        /** usage_limit | provider_error | transport_error | permission_error | validation_error | unknown today. */
        readonly failureClass: string;
        readonly message: string;
        readonly code: string | null;
        readonly retryable: boolean | null;
        readonly resetAt: string | null;
        readonly retry: { readonly attempt: number; readonly maxAttempts: number | null } | null;
      }
    | { readonly kind: "notice"; readonly message: string }
    | { readonly kind: "interrupt_request"; readonly message: string }
    | { readonly kind: "interrupt_result"; readonly message: string }
    | { readonly kind: "compaction"; readonly summary: string | null }
    | {
        readonly kind: "handoff";
        readonly toModel: string | null;
        readonly toProviderInstanceId: string;
        /** Where it came from: the same instance and model as `to*` is no switch (a session picked up again after a restart). */
        readonly fromProviderInstanceIds: ReadonlyArray<string>;
        readonly fromModels: ReadonlyArray<string>;
      }
    | { readonly kind: "fork"; readonly targetThreadId: string }
    | { readonly kind: "thread_created"; readonly targetThreadId: string; readonly targetModel: string }
    | { readonly kind: "checkpoint" }
    | { readonly kind: "unknown" }
  );

export type ChatItemKind = ChatItem["kind"];
export type ChatItemOf<K extends ChatItemKind> = Extract<ChatItem, { readonly kind: K }>;

/** One run (a user turn and the work it caused). */
export interface ChatRun {
  readonly id: string;
  readonly ordinal: number;
  /** preparing | queued | starting | running | waiting | completed | interrupted | failed | cancelled | rolled_back today. */
  readonly status: string;
  readonly userMessageId: string;
  readonly requestedAt: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  /**
   * When the work this run continues started (wake runs); else its first attempt's start (a steer
   * restarts the run and moves `startedAt` to the new attempt); else its own start.
   */
  readonly workStartedAt: string | null;
  readonly queueHeld: boolean;
  /** The provider instance the run ran on (T3 keeps it per run: a thread can switch). */
  readonly instanceId?: string | null;
  /** The model it ran on (its slug), likewise per run. */
  readonly model?: string | null;
  /** The routine (T3 scheduled task) whose prompt started this run, when one did. */
  readonly scheduledTaskId?: string | null;
}

/**
 * A pending approval, from the runtime request (it arrives before its turn item). `nativeId` and
 * `runId` let the feed find the tool call it is about.
 */
export interface ChatPendingApproval {
  readonly requestId: string;
  readonly requestKind: string;
  readonly createdAt: string;
  readonly prompt: string | null;
  readonly appName: string | null;
  readonly options: ReadonlyArray<ChatApprovalOption> | null;
  readonly nativeId: string | null;
  readonly providerTurnId: string | null;
  readonly runId: string | null;
  /** False when the provider session that asked is gone: the card can only explain, not answer. */
  readonly live: boolean;
  /** The provider session that asked (live requests only; null otherwise): a Claude edit grant is that session's alone. */
  readonly providerSessionId?: string | null;
  /** The provider's own reason for asking (Claude's decision reason), when it gave one other than the prompt; untrusted text. */
  readonly reason?: string | null;
  /**
   * Why a full-access chat still asks (T3 #22546): "ask_rule" (an ask rule in the agent's settings
   * matched), "provider_check" (the agent's own safety check), or another value T3 adds; null when
   * the chat isn't on full access.
   */
  readonly fullAccessOverride?: string | null;
  /** A decline may carry words for the agent (T3's `feedback`: Claude takes them; Codex and ACP agents don't). */
  readonly feedback?: boolean;
}

export interface ChatPendingQuestion {
  readonly requestId: string;
  readonly createdAt: string;
  readonly questions: ReadonlyArray<ChatQuestion>;
  readonly dismissible: boolean;
  readonly nativeId: string | null;
  readonly runId: string | null;
  readonly live: boolean;
}

export interface ChatQueuedMessage {
  readonly runId: string;
  readonly messageId: string;
  readonly text: string;
  /** A routine's run waiting its turn (T3 queues scheduled prompts behind active work). */
  readonly scheduledTaskId?: string | null;
  /** Who made the message, as T3 records it (the user, an agent; the client or the server; the sending agent's thread). */
  readonly createdBy?: string | null;
  readonly creationSource?: string | null;
  readonly senderThreadId?: string | null;
}

/** Who made a user message, as T3 records it (`olderMessages.ts`: read from its history pages). */
export interface UserMessageOrigin {
  readonly createdBy: string | null;
  readonly creationSource: string | null;
  readonly senderThreadId: string | null;
  readonly scheduledTaskId: string | null;
}

/** Everything the chat view needs for one thread, as plain data. */
/**
 * How full a chat's context is (contextWindow.ts, T3's snapshot math): what the provider last
 * reported, and how often the chat was summarised. The ring in the composer reads it.
 */
export interface ContextWindowView {
  readonly usedTokens: number;
  /** The provider's window; null when it doesn't say (the ring shows tokens only, as T3). */
  readonly maxTokens: number | null;
  readonly usedPercentage: number | null;
  readonly remainingTokens: number | null;
  readonly totalProcessedTokens: number | null;
  /** The provider summarises the chat by itself when it fills up. */
  readonly compactsAutomatically: boolean;
  readonly autoCompactThreshold: number | null;
  readonly cost: { readonly amount: number; readonly currency: string } | null;
  /** When the provider reported it (ISO). */
  readonly updatedAt: string;
  /** Completed summaries in the loaded window (the owner's Tidy up or the provider's own). */
  readonly compactions: number;
  readonly lastCompactedAt: string | null;
}

export interface ThreadChatView {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  /** The parent chat when this chat is a helper (threadView `helperParentOf`), else null. Optional for older fixtures. */
  readonly helperOf?: string | null;
  readonly title: string;
  readonly model: ModelRef;
  readonly runtimeMode: string;
  readonly interactionMode: string;
  /** "empty" | "cached" | "synchronizing" | "live" | "deleted" today; plus the stream's last error. */
  readonly sync: { readonly status: string; readonly error: string | null };
  readonly history: { readonly hasMore: boolean; readonly loading: boolean; readonly error: string | null };
  readonly runs: ReadonlyArray<ChatRun>;
  readonly activity: {
    /** A run (or provider-native work) is active. */
    readonly working: boolean;
    /** When the working timer started counting (ISO), null when idle. */
    readonly workStartedAt: string | null;
    /** Status of the run that owns live work (else the latest run). */
    readonly runStatus: string | null;
    readonly activeRunId: string | null;
    /** The run Stop interrupts, when there is one. */
    readonly interruptibleRunId: string | null;
    readonly lastError: string | null;
    /**
     * When the provider last reported the working run's token usage (ISO), else null. Claude
     * reports it with every content block it completes, an empty thought included (Bedrock sends
     * thinking blocks with no text, so T3 shows no thought): a report newer than every item of
     * the run says a block just ended without showing anything, and the next one is being written.
     */
    readonly providerReportedAt?: string | null;
  };
  /** Visible items in timeline order. Unchanged items keep their identity between updates. */
  readonly items: ReadonlyArray<ChatItem>;
  /** How full the context is (null until the provider reports it). Optional: fixtures predate it. */
  readonly context?: ContextWindowView | null;
  readonly pending: {
    readonly approvals: ReadonlyArray<ChatPendingApproval>;
    readonly questions: ReadonlyArray<ChatPendingQuestion>;
  };
  /** Every runtime request's outcome, for "Allowed" / "Denied" log lines (a denied item ends `cancelled`). */
  readonly requests: ReadonlyArray<{
    readonly id: string;
    readonly kind: string;
    readonly status: string;
    /** The provider's id for what it asks about (`nativeRequestRef.nativeId`), when it gives one. */
    readonly nativeId?: string | null;
    readonly decision: string | null;
    /**
     * Why T3 closed it unanswered, when it did: "restart" / "shutdown" (the server went down
     * with it open), "stop" (the run was interrupted), "session" (its provider session ended),
     * "deleted"; null when it was answered or is still open. A request T3 left pending on a run
     * that already ended is reported closed here (`status` "cancelled", "stop" or "run-ended"),
     * and is never in `pending`.
     */
    readonly interruption?: RequestInterruption | null;
    /** When T3 closed it (ISO), null while open. */
    readonly resolvedAt?: string | null;
    /**
     * T3 itself still lists it pending and live although its run ended (`requestEndedWithRun`):
     * read closed here, but T3 refuses snooze, resume and usage-limit recovery while it exists and
     * its own clients show a live card. `t3.thread.closeLeftOpen` answers it `cancel` in T3.
     */
    readonly leftOpen?: boolean;
  }>;
  readonly queue: {
    readonly messages: ReadonlyArray<ChatQueuedMessage>;
    /** Stop held the queue (`holdQueue: true`): offer "Resume queue". */
    readonly held: boolean;
    readonly canPromoteToSteer: boolean;
  };
  readonly capabilities: {
    /** The provider can take a message into the running turn (natively or by interrupt + restart). */
    readonly steer: boolean;
    readonly queue: boolean;
  };
  /**
   * The thread's current provider session (T3's latest one for the thread's instance), null before
   * one starts: a new id is a new process (a restart, a persona save, a model or instance change).
   */
  /**
   * The thread's current provider session. T3 keeps a session's `id` across a restart (detach, then
   * a new session record under the same id: docs/hld/handoffs-rooms.md "Phase 1 measurements"), so
   * `createdAt` (when that record started) is what tells one session from the next.
   */
  readonly providerSession?: { readonly id: string; readonly instanceId: string; readonly status: string; readonly createdAt?: string | null } | null;
}

/** A stored attachment to show (image thumbnail, HTML render page, file download). */
export interface ChatAttachmentRef {
  readonly attachmentId: string;
  readonly fileName?: string;
  readonly mimeType?: string;
  /** Inline for images and HTML pages; files download. */
  readonly inline: boolean;
}

/** A signed, expiring URL for an attachment (refreshed by the adapter while mounted). */
export type ChatAttachmentUrl =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly url: string; readonly expiresAt: number };

/** How a message goes out while a run is active. */
export type ChatDispatchMode = "auto" | "queue" | "steer" | "start";

export interface ChatSendInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly text: string;
  /** Inline images (data URLs, ≤10 MiB each). */
  readonly images?: ReadonlyArray<{ readonly name: string; readonly mimeType: string; readonly sizeBytes: number; readonly dataUrl: string }>;
  /** Files already uploaded (`t3.attachments.upload`): a PDF reaches Claude as a document, any other file as its path. */
  readonly files?: ReadonlyArray<ChatFileAttachmentRef>;
  readonly dispatchMode?: ChatDispatchMode;
  /** Pass a fresh id to dedupe the optimistic row against the server's echo. */
  readonly messageId?: string;
  /**
   * A fixed command id makes the send idempotent: T3 replays the receipt of a command it already
   * accepted instead of starting a second turn (the creation intro uses one per home thread).
   * Fresh by default.
   */
  readonly commandId?: string;
  /**
   * "Start fresh" (T3's `freshContext`, capability `freshContext`): the run starts a new agent
   * conversation in the same chat. The earlier messages stay on screen; the agent no longer sees them.
   */
  readonly freshContext?: boolean;
}

// ---------------------------------------------------------------- usage

/** One rolling quota window of a subscription: Claude's five-hour session or its week, Codex's weekly allowance… */
export interface PlanWindowView {
  /** Stable per provider ("five_hour", "seven_day", "primary"). */
  readonly id: string;
  /** "session" | "weekly" | "monthly" | "other" today. */
  readonly kind: string;
  readonly label: string;
  /** 0-100. */
  readonly usedPercent: number;
  readonly resetsAt: string | null;
  readonly windowDurationMins: number | null;
}

/**
 * One account's plan usage as T3 reports it: a provider instance's login (`instanceId`), or an
 * account a configured usage-limit source (a hub) reports (`sourceLabel`). No windows and
 * `unavailable` set means the account cannot report them (API key, Bedrock: "unsupported") or
 * the probe failed this time ("probeFailed").
 */
export interface PlanAccountView {
  /** `instance:<instanceId>` or `source:<sourceId>:<accountId>`. */
  readonly key: string;
  readonly instanceId: string | null;
  readonly driver: string;
  readonly displayName: string | null;
  /** The plan as T3 labels the login, without a trailing "Subscription": "Claude Max", "ChatGPT Pro". */
  readonly plan: string | null;
  readonly email: string | null;
  readonly authType: string | null;
  readonly sourceLabel: string | null;
  readonly checkedAt: string;
  /** Sorted session, weekly, monthly, other. */
  readonly windows: ReadonlyArray<PlanWindowView>;
  readonly unavailable: { readonly reason: string; readonly message: string | null } | null;
  /** Where the provider shows usage itself when it cannot report windows. */
  readonly externalUsage: { readonly label: string; readonly url: string } | null;
}

export interface PlanUsageView {
  readonly accounts: ReadonlyArray<PlanAccountView>;
  /** Usage-limit sources that are configured but failed to read. */
  readonly sourceErrors: ReadonlyArray<{ readonly label: string; readonly error: string }>;
}

/** A day range for T3's usage summary (inclusive `YYYY-MM-DD` days in an IANA time zone). */
export interface UsageRange {
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly timeZone: string;
}

/** Token counts. `reasoning` is a subset of `output` (never add it on top). */
export interface UsageTokensView {
  readonly uncachedInput: number;
  readonly cachedInput: number;
  readonly cacheCreation: number;
  readonly output: number;
  readonly reasoning: number;
}

/** One `(day, provider, model, source)` cell of T3's usage scan (native transcripts, not only T3 runs). */
export interface UsageBucketView {
  readonly day: string;
  readonly hourStart: string | null;
  /** "claude" | "codex" | … (T3's UsageProviderKind). */
  readonly provider: string;
  readonly model: string;
  /** The transcript directory the bucket came from (e.g. a CLAUDE_CONFIG_DIR), when reported. */
  readonly sourcePath: string | null;
  readonly tokens: UsageTokensView;
  /** API-equivalent cost of the tokens, not money spent (plans bill separately). */
  readonly costUsd: number;
  /** "providerReported" | "modelPriced" | "unpriced". */
  readonly costSource: string;
  readonly records: number;
  readonly sessions: number;
}

export interface UsageSourceView {
  readonly provider: string;
  readonly homePath: string;
  /** "ok" | "missing" | "partial" | "failed". */
  readonly status: string;
  readonly message: string | null;
  readonly distinctSessions: number;
  readonly scannedFiles: number;
}

export interface UsageSummaryView {
  readonly readAt: string;
  readonly timeZone: string;
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly buckets: ReadonlyArray<UsageBucketView>;
  readonly sources: ReadonlyArray<UsageSourceView>;
  /** How good the cost figures are: "fresh" | "cached" | "unavailable" rate table. */
  readonly pricing: { readonly status: string; readonly source: string; readonly fetchedAt: string | null };
  readonly totals: {
    readonly tokens: UsageTokensView & { readonly total: number };
    readonly costUsd: number;
    readonly records: number;
    /** Distinct sessions per source, summed (bucket session counts overcount). */
    readonly sessions: number;
  };
}

/**
 * One provider turn's token usage, as T3 recorded it on the turn (`turnTokenUsage`, the main
 * agent only). `tokens` is null when the provider reported none (ACP agents, older turns).
 */
export interface TurnUsageView {
  readonly id: string;
  readonly runId: string | null;
  readonly status: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  /** "complete" | "partial" | "unavailable" today. */
  readonly usageStatus: string | null;
  /**
   * The provider's total when it reported one, else (a stopped, failed or running turn) the last
   * API call's usage T3 kept; null when T3 has neither.
   */
  readonly tokens: UsageTokensView | null;
  /** `tokens` is a lower bound: no final total for this turn (stopped, failed, running), or a partial one. */
  readonly tokensPartial: boolean;
  /** Subagents ran in this turn; their tokens are not in `tokens`. */
  readonly hasSubagents: boolean;
}

/** One run of a thread (a user turn and the work it caused), for counting. */
export interface RunUsageView {
  readonly id: string;
  /** T3's run status; "unknown" for a run known only from its message (history pages carry no runs). */
  readonly status: string;
  readonly requestedAt: string | null;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  /** The routine (scheduled task) that sent the run's message, when one did. */
  readonly scheduledTaskId: string | null;
  /** Null for a run known only from its message. */
  readonly model: ModelRef | null;
  /**
   * T3 sent this run's record with its provider turns, so its tokens are counted; false for a run
   * known only from its message (older history), whose tokens T3 doesn't page.
   */
  readonly turnsKnown: boolean;
}

/**
 * A routine's run in a thread's window, for the launcher's automatic-work count: what fired it
 * (from T3's `scheduled-task-message:<taskId>:<epochMs>:<trigger>` id), when, and its turns' tokens.
 */
export interface RoutineRunView {
  readonly runId: string;
  readonly routineId: string;
  /** "scheduled" | "manual" (Run now) | "webhook" | "unknown". */
  readonly trigger: "scheduled" | "manual" | "webhook" | "unknown";
  /** When the routine fired (the id's epoch, = the row's `lastRunAt`), else when the run was asked for. */
  readonly firedAt: string | null;
  readonly status: string;
  /** The run reached a terminal status: its tokens are final. */
  readonly settled: boolean;
  /** Its provider turns' main-agent tokens (null where none were reported). */
  readonly turns: ReadonlyArray<{ readonly tokens: UsageTokensView | null }>;
}

/**
 * A thread's own usage record from its live projection, per thread, so per Bot, unlike T3's
 * usage summary. T3 sends a bounded window: runs (with their provider turns) for the newest
 * turns only, plus the user messages of any older pages the chat loaded (`turnsKnown: false`).
 * `history` says whether older runs exist beyond it; `usage.historyAtom` pages them.
 */
export interface ThreadUsageView {
  readonly threadId: ThreadId;
  readonly runs: ReadonlyArray<RunUsageView>;
  readonly turns: ReadonlyArray<TurnUsageView>;
  /** The window's paging cursor (opaque, T3's) and whether older history exists. */
  readonly history: { readonly cursor: string | null; readonly hasMore: boolean };
}

/**
 * A thread's runs older than its live window, from T3's history pages (`usage.historyAtom`):
 * one per run whose message was sent at or after `since`, `turnsKnown: false`. `complete`: the
 * paging reached `since` or the thread's start; false when it stopped at its page cap.
 */
export interface ThreadRunHistoryView {
  readonly threadId: ThreadId;
  readonly since: string;
  readonly runs: ReadonlyArray<RunUsageView>;
  readonly complete: boolean;
  readonly pages: number;
}

/**
 * Every run and provider turn of a thread, with tokens (`usage.backfillAtom`), from T3's full
 * thread record: the live window has only the newest turns, history pages have none.
 */
export interface ThreadUsageBackfillView {
  readonly threadId: ThreadId;
  readonly runs: ReadonlyArray<RunUsageView>;
  readonly turns: ReadonlyArray<TurnUsageView>;
}

export interface ThreadUsageBackfillState {
  /** "too-large": the record is past the adapter's cap; tokens then cover the live window only. */
  readonly status: "idle" | "loading" | "ready" | "too-large" | "error";
  readonly error: string | null;
  /** While refreshing: the last one read. */
  readonly backfill: ThreadUsageBackfillView | null;
}

export interface ThreadRunHistoryState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly error: string | null;
  /** While loading: what the pages read so far showed. */
  readonly history: ThreadRunHistoryView | null;
}

export interface UsageSummaryState {
  readonly status: "loading" | "ready" | "error";
  /** A cached summary is shown while slow sources refresh. */
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly summary: UsageSummaryView | null;
}

// ---------------------------------------------------------------- computer (a Bot's screen stream)

export interface ComputerStreamControl {
  readonly canOperate: boolean;
  /** "agent" | "you" | "another-viewer" | "unclaimed". */
  readonly controller: string;
  readonly generation: number;
  readonly dialog: { readonly type: string; readonly message: string; readonly defaultValue: string } | null;
}

/** What a viewer sends once it has control (page CSS px; modifiers: Alt 1, Ctrl 2, Meta 4, Shift 8). */
export type ComputerStreamInput =
  | { readonly type: "takeControl" }
  | { readonly type: "releaseControl" }
  | {
      readonly type: "mouse";
      readonly action: "move" | "down" | "up";
      readonly x: number;
      readonly y: number;
      readonly button: "none" | "left" | "middle" | "right";
      readonly buttons: number;
      readonly clickCount: number;
      readonly modifiers: number;
    }
  | { readonly type: "wheel"; readonly x: number; readonly y: number; readonly deltaX: number; readonly deltaY: number; readonly modifiers: number }
  | { readonly type: "key"; readonly action: "down" | "up"; readonly key: string; readonly code: string; readonly keyCode?: number; readonly text?: string; readonly modifiers: number }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "dialog"; readonly accept: boolean; readonly promptText?: string };

export interface ComputerStreamEvents {
  /** One complete JPEG frame. */
  readonly onFrame: (jpeg: ArrayBuffer) => void;
  readonly onViewport: (viewport: { readonly width: number; readonly height: number }) => void;
  readonly onControl?: (control: ComputerStreamControl) => void;
  /** The agent's cursor moved to or clicked at a page point. */
  readonly onPointer?: (pointer: { readonly phase: "move" | "click"; readonly x: number; readonly y: number }) => void;
  readonly onConnectedChange: (connected: boolean) => void;
  /** The ticket was refused: refresh access and connect again. */
  readonly onUnauthorized: () => void;
  /** The tab closed on the server. */
  readonly onGone?: () => void;
  /** The server's browser needs host setup (`command` fixes it). */
  readonly onHostSetup?: (setup: { readonly need: string; readonly command: string; readonly message: string }) => void;
}

export interface ComputerStreamClient {
  /** False when dropped (not connected, or not in control). */
  readonly send: (input: ComputerStreamInput) => boolean;
  readonly stop: () => void;
}

// ---------------------------------------------------------------- commands

/** What every adapter command resolves to. `error` is human-readable. */
export type CommandResult<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: string; readonly cause: unknown };

/**
 * How T3 closed a runtime request nobody answered (`ThreadChatView.requests[].interruption`):
 * "restart" / "shutdown" (startup recovery, its own words), "session-closed" (its provider
 * session was closed: a server shutdown or restart, a provider that quit, a login change; or
 * expired with an idle release), "session-failed" (the session crashed), "stop" (the run was
 * interrupted: Stop), "deleted" (the thread), "session" (any other reason), "unexplained"
 * (cancelled or expired with no reason at all). A request T3 still lists as pending on a run that
 * already ended (its Claude adapter leaves a Stop-cut approval open) reads cancelled, with "stop"
 * when that run was interrupted and "run-ended" otherwise (chatView `requestEndedWithRun`).
 */
export type RequestInterruption = "restart" | "shutdown" | "session-closed" | "session-failed" | "stop" | "run-ended" | "session" | "deleted" | "unexplained";
