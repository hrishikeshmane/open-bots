/**
 * The chat feed's shapes: the rows `createBotFeedDeriver` (feed.ts) makes, the options it reads, the
 * messages and events it is given. Types and the acknowledgement emoji; no derive logic.
 */
import type {
  ChatAnswers,
  ChatAttachmentView,
  ChatHtmlRender,
  ChatItem,
  ChatPendingApproval,
  ChatPendingQuestion,
  ChatToolInput,
} from "@open-bots/t3-adapter/types";

import type { FirstRunBubble } from "../bots/firstRun.ts";
import type { ApprovalAction, ApprovalRequestView } from "./approvals.ts";
import type { ConnectorApp, ConnectorCatalog, ConnectorClass } from "./connectors.ts";
import type { CodexCallResult } from "../control/codexBots.ts";
import type { DraftEditable } from "./draftEdit.ts";
import type { OutboundDraft } from "./drafts.ts";
import type { RunOrigin } from "../handoffs/origin.ts";
import type { DeliveredKind, HandoffRecord } from "../handoffs/record.ts";
import type { MessageSender } from "./sender.ts";
import type { RunBlocker } from "../readiness/runFailure.ts";
import type { FailureAction } from "./providerErrors.ts";
import type { BotFallback } from "../fallback/index.ts";
import type { StepRow } from "./steps.ts";

/** How a bot-owned row sits in its group: the first one of a turn carries the header. */
export interface BotRowLayout {
  /** Show the avatar, the Bot's name and this time (mockup `.by`): the first bot row of a turn. */
  readonly header: { readonly at: string | null } | null;
  /** The row directly continues the bot row above it (tighter spacing). */
  readonly continues: boolean;
}

/**
 * The one-emoji acknowledgements a Bot may answer with instead of its "I'll …" sentence (the
 * persona's acknowledge rule, bots/persona.ts): folded onto the owner's message, never a bubble.
 */
export const ACK_EMOJI = ["👍", "✅", "👀"] as const;
export type AckEmoji = (typeof ACK_EMOJI)[number];

/** A Bot's acknowledgement on the owner's message (DESIGN §6): which emoji, the reply that said it, when. */
export interface BotReaction {
  readonly emoji: AckEmoji;
  /** The reply item that was only the emoji (the chat's Bot wrote it; its name comes from the chat). */
  readonly by: string;
  readonly at: string | null;
}

/** Another Bot named in a "Messages from …" caption: its id (for the face) and display name. */
export interface PeerSender {
  readonly id: string;
  readonly name: string;
}

export type ChipIcon = "routine" | "routine-created" | "memory" | "notice" | "stopped" | "redirected" | "ok" | "fail" | "switch" | "thread" | "compaction" | "info" | "intro" | "quiet" | "limit";

export type BotFeedRow =
  | { readonly kind: "caption"; readonly key: string; readonly text: string }
  /** Where the messages since you last looked begin (feedUnread.ts): the chat puts it in; the deriver never makes one. */
  | { readonly kind: "unread"; readonly key: string; readonly text: string }
  | {
      /**
       * Start fresh (T3's `freshContext`): the line where the Bot's new conversation begins. Above it
       * stays on screen, but the Bot no longer sees it. `next`: armed, before the message that starts it.
       */
      readonly kind: "boundary";
      readonly key: string;
      readonly text: string;
      readonly note: string;
      readonly next: boolean;
    }
  | {
      /**
       * "Messages from A and B" (DESIGN §7): before a run of messages other Bots sent into this
       * chat (peer rows, with the handoff rows between them), the senders in order of first
       * appearance (`peerCaptionParts` words it).
       */
      readonly kind: "peers";
      readonly key: string;
      readonly senders: ReadonlyArray<PeerSender>;
    }
  | ({
      /**
       * OpenBot's scripted first run (bots/firstRun.ts): OpenBots' own words, never the model's.
       * The deriver never makes one; the chat puts them before the thread's rows.
       */
      readonly kind: "first-run";
      readonly key: string;
      readonly bubble: FirstRunBubble;
      /** It arrives as the script plays (the feed's entrance motion); false when it shows at once (a reload). */
      readonly entrance: boolean;
    } & BotRowLayout)
  | ({
      /**
       * An offer OpenBots makes in a Bot's home chat (bots/primary.ts: the primary Bot's Look ahead;
       * bots/starter.ts: a template Bot's paused starter routine):
       * its own words and an existing card, never a model turn. The deriver never makes one; the
       * chat places it once in the flow (bot-web offerPlace.ts).
       */
      readonly kind: "offer";
      readonly key: string;
      readonly offer: "look-ahead" | "starter";
    } & BotRowLayout)
  | {
      readonly kind: "user";
      readonly key: string;
      readonly messageId: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<ChatAttachmentView>;
      readonly at: string | null;
      readonly steered: boolean;
      /** Someone other than the user sent it ("Sent by another agent"), or "via Slack". */
      readonly attribution: string | null;
      /** Who wrote it when not the owner (sender.ts): the sheet and a quote name them, never "You". */
      readonly sender: MessageSender;
      /** An optimistic row not yet echoed by the server. */
      readonly local: "sending" | "failed" | null;
      readonly error: string | null;
      /**
       * The owner wrote it in a channel (`FeedOptions.channel`): `text` is their own words from the
       * launcher, not the delivered envelope, and `attribution` says "via Slack".
       */
      readonly channel?: ChannelSurfaceName;
      /**
       * A channel chat's delivered message whose words the launcher's map doesn't have (not read
       * yet, or an old one): `text` is CHANNEL_PLACEHOLDER's quiet line, never the frame.
       */
      readonly placeholder?: true;
      /**
       * The Bot acknowledged this message with one emoji as its turn's first output (DESIGN §6):
       * a pill on the bubble, and that reply is not a row of its own.
       */
      readonly reaction?: BotReaction;
    }
  | ({
      readonly kind: "worked";
      readonly key: string;
      readonly runId: string;
      readonly label: string;
      readonly durationMs: number | null;
      readonly expanded: boolean;
      readonly stepCount: number;
      readonly failed: boolean;
      /** Every step of the run, folded or not: the line says what ran ("Worked for 1s · Memory updated"). */
      readonly steps: ReadonlyArray<StepRow>;
    } & BotRowLayout)
  | ({
      readonly kind: "steps";
      readonly key: string;
      readonly runId: string | null;
      readonly steps: ReadonlyArray<StepRow>;
      /** Every step of a run under its own "Worked for" line, which already sums them up: no second summary line. */
      readonly inFold?: boolean;
    } & BotRowLayout)
  | ({
      readonly kind: "assistant";
      readonly key: string;
      readonly itemId: string;
      /** T3's id for the reply's message (what a message link names: `#message=<id>`). */
      readonly messageId?: string | undefined;
      readonly runId: string | null;
      readonly text: string;
      readonly streaming: boolean;
      readonly attachments: ReadonlyArray<ChatAttachmentView>;
      /** When the reply came (ISO), for its hover time; every part of a reply has it. */
      readonly at?: string | null;
      /**
       * The Bots of the "Messages from …" caption just above this turn: the reply colours whole-word
       * mentions of these names (and only these), with their face (DESIGN §7).
       */
      readonly mentions?: ReadonlyArray<PeerSender>;
    } & BotRowLayout)
  | ({ readonly kind: "plan"; readonly key: string; readonly itemId: string; readonly markdown: string; readonly streaming: boolean } & BotRowLayout)
  | ({
      /**
       * An app the Bot asked for in its reply (connectors/appRequest.ts): a card that opens the
       * owner's own grant editor for it; the block grants nothing.
       */
      readonly kind: "app-request";
      readonly key: string;
      readonly itemId: string;
      readonly runId: string | null;
      /** Its place among the reply's app blocks: `app:<itemId>:<index>`. */
      readonly index: number;
      /** The block's JSON as the Bot wrote it (null: not closed); the card checks it (`parseAppRequest`). */
      readonly json: string | null;
      /** Why this card can't be used: it came from a run that is neither the owner's nor a routine's (`cardRefusal`). */
      readonly refused: string | null;
    } & BotRowLayout)
  | ({
      /**
       * A connector call of this run failed (one row per app per run). The chat's compact tool
       * output has no error code, so bot-web shows a Reconnect card only when Executor's catalog
       * says the app needs signing in (again); otherwise nothing.
       */
      readonly kind: "app-attention";
      readonly key: string;
      /** The app's slug (the connector tool's). */
      readonly app: string;
      readonly itemId: string;
      readonly runId: string | null;
    } & BotRowLayout)
  | ({
      /**
       * A handoff the reply carried (bot-kit handoffs): a card. Its state comes ONLY from the
       * launcher's ledger (`handoff:<itemId>:<index>`); the block itself sends nothing.
       */
      readonly kind: "handoff";
      readonly key: string;
      readonly itemId: string;
      readonly runId: string | null;
      /** Its place among the reply's handoff blocks (a second one is unusable). */
      readonly index: number;
      readonly json: string | null;
      /** Written inside another fence (a code block, another card's block): never used (`parseHandoffBlock` says so). */
      readonly nested: boolean;
    } & BotRowLayout)
  | ({
      /** Under the reply that answered a handoff (the receiver's chat): what became of the answer. */
      readonly kind: "handoff-answer";
      readonly key: string;
      readonly itemId: string;
      readonly record: HandoffRecord;
    } & BotRowLayout)
  | {
      /**
       * A message another of the owner's Bots handed over (`handoff`), or the answer to one
       * (`answer`): a left-side bubble with that Bot's identity, rendered ONLY because the ledger
       * names this message id as its delivery (never from the text, `senderThreadId` or
       * `creationSource`). Its text is the request as the owner approved it, not the envelope.
       */
      readonly kind: "peer";
      readonly key: string;
      readonly messageId: string;
      readonly role: "handoff" | "answer";
      readonly record: HandoffRecord;
      /** The Bot that wrote it (its id and display name). */
      readonly from: string;
      readonly fromName: string;
      readonly at: string | null;
    }
  | ({
      /** A routine proposal the reply carried (routines/proposal.ts): a card, nothing until the owner's tap. */
      readonly kind: "proposal";
      readonly key: string;
      readonly itemId: string;
      readonly runId: string | null;
      /** Its place among the reply's blocks: `proposal:<itemId>:<index>` names the card's routine. */
      readonly index: number;
      /** The block's JSON as the Bot wrote it (null: not closed); the card checks it (`parseProposal`). */
      readonly json: string | null;
      /** Why this card can't be used: it came from a run that is neither the owner's nor a routine's (`cardRefusal`). */
      readonly refused: string | null;
    } & BotRowLayout)
  | {
      readonly kind: "chip";
      readonly key: string;
      readonly icon: ChipIcon;
      /** Leading plain text ("Created routine"). */
      readonly text: string;
      /** Emphasised part ("End-of-week recap"). */
      readonly strong: string | null;
      /** Trailing faint part ("Fridays at 5:00 PM", "7:30 AM"). */
      readonly detail: string | null;
      readonly tone: "default" | "warn" | "ok" | "fail";
      /** Longer text on expand / hover (a routine's prompt). */
      readonly more: string | null;
      /** Plain text right after `strong`, no gap (": nothing new"). */
      readonly after?: string | null;
      /**
       * The chip is a disclosure: toggle this key like a "Worked for" fold. A quiet run's chip opens
       * the run it folds (its run id); a plan-limit chip opens the reply as it came (`reply:<itemId>`).
       */
      readonly toggleRunId?: string | null;
      readonly expanded?: boolean;
      /** Words on the toggle ("Show reply"), else a chevron only. */
      readonly toggleLabel?: string | null;
      /** What the chip is, for tests and styles: "quiet", "plan-limit", "limit", "plan-warning". */
      readonly tag?: string | null;
    }
  | {
      /**
       * A routine run in a fresh chat (docs/hld/side-chats.md), in the home chat where it would
       * have been: its title, when, how it ended, and a way to it. Back-to-back runs of one routine
       * (nothing between them) are one row: `count` runs, the newest's chat, time and status.
       */
      readonly kind: "chat-link";
      readonly key: string;
      readonly threadId: string;
      readonly title: string;
      readonly at: string;
      readonly status: "running" | "waiting" | "failed" | "done";
      readonly count: number;
    }
  | ({ readonly kind: "question"; readonly key: string; readonly request: ChatPendingQuestion; readonly answerable: boolean } & BotRowLayout)
  | ({
      readonly kind: "approval";
      readonly key: string;
      readonly approval: ChatPendingApproval;
      readonly title: string;
      readonly subtitle: string;
      /** What is asked: the command, or the connector call's main field, or the provider's prompt. */
      readonly detail: string | null;
      /** `detail` is the real command line (mono block); otherwise plain text. */
      readonly detailIsCommand: boolean;
      /**
       * Why it asks, under the target: the request's own words when they add to it (bot-kit
       * `approvalReason`: untrusted, capped, plain), never on a connector's or the browser's card.
       */
      readonly reason?: string | null;
      /** A full-access chat that still asks (T3 #22546): why, in plain words, and the provider's own reason; absent otherwise. */
      readonly fullAccess?: { readonly why: string; readonly reason: string | null } | null;
      readonly meta: string | null;
      readonly app: ConnectorApp | null;
      readonly toolName: string | null;
      readonly connector: boolean;
      readonly toolClass: ConnectorClass | null;
      /** A WebFetch ("fetch"), WebSearch ("search") or other web call (policy `webCallOf`), else null: its icon. */
      readonly web: "fetch" | "search" | "web" | null;
      readonly actions: ReadonlyArray<ApprovalAction>;
      /**
       * "question": an MCP tool approval that arrived as a form (codex-acp). Answer it with
       * `answers.allow` (null: the form cannot be answered one-time, so only Deny shows), or
       * `answers.deny` (null: Deny stops the run). Never a persist choice.
       */
      readonly via: "approval" | "question";
      readonly answers: { readonly allow: ChatAnswers | null; readonly deny: ChatAnswers | null } | null;
      /** Why the card offers less than usual ("…can't be allowed from here"), or null. */
      readonly note: string | null;
      /** Everything asked, for "View full request" (the linked call's arguments in full). */
      readonly request: ApprovalRequestView;
      /** Closed by the server with nobody's answer (B13): read-only, no buttons; null otherwise. */
      readonly ended: string | null;
      /** The linked tool item, for `thread.getItem` when its input is trimmed. */
      readonly toolItemId: string | null;
      readonly needsFullInput: boolean;
      /** A connector write whose text the owner may edit in place before Allow (draftEdit.ts); null or absent otherwise. */
      readonly editable?: DraftEditable | null;
    } & BotRowLayout)
  | ({
      readonly kind: "draft";
      readonly key: string;
      readonly approval: ChatPendingApproval;
      readonly draft: OutboundDraft;
      /** Everything asked, for the draft's "View full request" (the call's arguments in full). */
      readonly request: ApprovalRequestView;
      readonly toolItemId: string | null;
      readonly toolName: string | null;
      /** The tool input was cut on the wire: fetch the full item before Send. */
      readonly needsFullInput: boolean;
      /**
       * Closed by the server with nobody's answer ("Interrupted: the server restarted", B13): the
       * card stays, read-only, with what it asked; null for a live or pending card.
       */
      readonly ended: string | null;
      /** What the owner may edit in place before Send (draftEdit.ts); null or absent: the card as it is. */
      readonly editable?: DraftEditable | null;
    } & BotRowLayout)
  | ({
      readonly kind: "outcome";
      readonly key: string;
      readonly icon: "sent" | "discarded" | "edited" | "allowed" | "denied" | "answered" | "secret-saved" | "secret-declined" | "ended" | "interrupted";
      readonly text: string;
      readonly detail: string | null;
      readonly app: ConnectorApp | null;
      /**
       * An approved draft's call: its request, and whether the call went through (true), failed
       * (false) or still runs (null). Only a call that went through makes a destination known.
       */
      readonly delivery?: { readonly requestId: string; readonly succeeded: boolean | null } | undefined;
      /**
       * The card this line stands for closed with nobody's yes or no (a Stop, its run's end): its
       * request id, so a saved rule can still be offered for it ("Allow next time"); absent otherwise.
       */
      readonly closedRequestId?: string | undefined;
    } & BotRowLayout)
  | ({
      readonly kind: "secret";
      readonly key: string;
      readonly itemId: string;
      readonly label: string;
      readonly reason: string;
      readonly placeholder: string | null;
      /** False for a request inherited from another thread (answer it there). */
      readonly answerable: boolean;
    } & BotRowLayout)
  | ({ readonly kind: "artifact"; readonly key: string; readonly itemId: string; readonly html: ChatHtmlRender } & BotRowLayout)
  | ({
      readonly kind: "error";
      readonly key: string;
      readonly runId: string | null;
      readonly title: string;
      readonly message: string;
      readonly failureClass: string;
      readonly resetAt: string | null;
      readonly canRetry: boolean;
      /**
       * The provider's own words, folded under the card (the raw API error Claude records as its
       * reply, or T3's message when the card says it plainly), or null (fresh-install QA FI-12).
       */
      readonly details: string | null;
      /**
       * The one thing the card asks for (providerErrors `failureAction`): sign in, switch model (the
       * model isn't offered to this account here, FI-02), see usage, check the connection, try
       * again; null when nothing helps (the card only says why).
       */
      readonly action: FailureAction | null;
      /** The model the run ran on (its slug), when known. */
      readonly model: string | null;
    } & BotRowLayout)
  | {
      readonly kind: "pending";
      readonly key: "pending";
      readonly label: string;
      /** The run's work start (ISO); null before the server answers a send (count from `sentAt`). */
      readonly startedAt: string | null;
      /** Time already spent waiting on you, left out of the timer like the fold leaves it out. */
      readonly waitedMs: number;
      readonly runId: string | null;
      readonly expanded: boolean;
      readonly stepCount: number;
      readonly progress: string | null;
      /** The page can't reach the computer (feedReach.ts): no timer, and nothing counts from `sentAt`. */
      readonly unreachable?: boolean;
    };

export type BotFeedRowKind = BotFeedRow["kind"];

/** A message the user sent that the server has not echoed yet. */
export interface LocalMessage {
  readonly messageId: string;
  readonly text: string;
  readonly createdAt: string;
  readonly status: "sending" | "failed";
  readonly error?: string | null;
  /** Sent with Start fresh: the boundary shows above it before the server's copy arrives. */
  readonly freshContext?: boolean;
}

/** A channel a Bot's chat can be the owner's DM of (docs/hld/channels.md). */
export type ChannelSurfaceName = "slack" | "telegram";

export interface FeedOptions {
  readonly expandedRunIds: ReadonlySet<string>;
  readonly localMessages?: ReadonlyArray<LocalMessage>;
  /** Start fresh is armed: the next message starts a new conversation (a boundary waits at the end). */
  readonly freshArmed?: boolean;
  /** Day captions are relative to this (epoch ms). */
  readonly now: number;
  readonly locale?: string;
  readonly timeZone?: string;
  /** Routine titles by scheduled task id, for "Routine ran" chips. */
  readonly routineTitles?: ReadonlyMap<string, string>;
  /**
   * The home chat's chips for routine runs in a fresh chat (bot-kit bots `routineChatLinks`), placed
   * by time. One older than the loaded history waits until that history is loaded.
   */
  readonly chatLinks?: ReadonlyArray<{ readonly threadId: string; readonly routineId?: string; readonly title: string; readonly at: string; readonly status: "running" | "waiting" | "failed" | "done" }>;
  /** A routine run's title as first seen (bot-kit `RoutineLog.runTitles`), by run id: wins over `routineTitles`. */
  readonly runTitles?: Readonly<Record<string, string>>;
  /**
   * The server clock's label when it differs from this browser's ("UTC"), appended to fixed-time
   * schedules in routine chips like the details pane does; null when the clocks match or it isn't known.
   */
  readonly routineZone?: string | null;
  /** Paths (as items report them) that are the Bot's memory: MEMORY.md, USER.md, memory/**. */
  readonly isMemoryPath?: (path: string) => boolean;
  /** Full tool inputs fetched with `thread.getItem` (over 16 KB on the wire), by item id. Only the input is used. */
  readonly fullInputs?: ReadonlyMap<string, ChatToolInput>;
  /**
   * The Bot's connector tools as its rules manifest describes them (`connectorCatalogFromManifest`):
   * with it, draft vs approval cards follow connectors-mcp's own classes, and labels its tool names.
   */
  readonly connectorCatalog?: ConnectorCatalog | null;
  /**
   * Chips for things the thread itself doesn't record, placed by time (never inside a run's rows):
   * e.g. routines created from the details pane (`routineFeedEvents`).
   */
  readonly events?: ReadonlyArray<FeedEvent>;
  /**
   * Drafts this browser just declined through Edit (approval request ids), until the note's own
   * message (`draftEditMessageId`) arrives and says so for every device.
   */
  readonly editedRequests?: ReadonlySet<string>;
  /**
   * Sends and writes the owner edited in place before Allow (request id -> the edited fields, as
   * this browser handed them over): their line says so and shows the subject that went.
   */
  readonly ownerEdits?: ReadonlyMap<string, Readonly<Record<string, string>>>;
  /**
   * File-change cards this tab's edit grant answered by itself (request id -> files: the adapter's
   * the launcher's edit grant, RC3-08): their line reads "Allowed (this session) · Edited X".
   */
  readonly autoAllowedEdits?: Readonly<Record<string, ReadonlyArray<string>>>;
  /**
   * Cards the launcher's saved rules answered (request id -> the use: docs/hld/saved-rules.md):
   * their line reads "Allowed by rule · <the rule's summary>"; one the Bot's permission level
   * answered (`ruleId` "level:<level>") reads "Allowed by its permissions".
   */
  readonly ruleAllowed?: Readonly<Record<string, { readonly summary: string | null; readonly ruleId?: string }>>;
  /**
   * Question cards this tab sent an answer to (request id -> what it sent). Answered with other
   * words (two tabs answered at once and the server took the other's), the line reads
   * "Answered elsewhere first" with the answer that was used, and stays in view.
   */
  readonly answersSentHere?: ReadonlyMap<string, ChatAnswers>;
  /** Of those, the ones the user denied too late (the rule won the race and is suspended now). */
  readonly ruleDenyLost?: ReadonlySet<string>;
  /**
   * Cards the launcher's away decliner closed (closers.mjs, `GET …/rules/closers`): their line reads
   * "Declined while you were away", never the owner's own "Denied" (QA design note on 0.6.0-alpha.10).
   */
  readonly awayDeclined?: ReadonlySet<string>;
  /**
   * Cards a saved rule was made from ("Always allow": the rule's `origin`), the launcher's Allow
   * once on them included: their line reads "Always allowed", not "Allowed once" (QA pass 2, shot 35).
   */
  readonly ruleSavedFrom?: ReadonlySet<string>;
  /** Of those, the cards a browser-site rule came from ("Allow for this site"): request id → the site. Their line reads "Allowed for this site · <site>". */
  readonly ruleSavedSites?: Readonly<Record<string, string>>;
  /**
   * Request id -> the tool Claude's own record names for a web card's call ("WebFetch",
   * "WebSearch": the launcher's rules check `tool`). T3 shows both alike, so without it a web card
   * reads "Use the web?".
   */
  readonly webTools?: Readonly<Record<string, string>>;
  /**
   * What stops Bot sessions right now (bot-kit readiness `botRunBlocker`), and the bots instance:
   * a failed run there reads as that cause, not as T3's start error (QA-045).
   */
  readonly runBlocker?: RunBlocker | null;
  readonly botsInstanceId?: string;
  /** Who a sign-in error says to sign in to again (providerErrors `signInName`: "Amazon Bedrock"…). */
  readonly signInTo?: string | null;
  /**
   * codex-bots (docs/hld/codex-bots.md §6.2): what OpenBots' gate says about each pending approval,
   * by request id: null = it may be allowed, a string = why only Deny is offered. With the option
   * set, an approval that has no entry yet is shown Deny only ("checking"), never allowable early.
   */
  /**
   * The Bot's computer (docs/hld/computer-use.md): the host's newest pending ask's summary (`GET
   * …/computer` `pending.at(-1).summary`), for a confirm card whose call carries none (Codex drops it).
   */
  readonly computerPendingSummary?: string | null;
  /**
   * When the Bot's computer was turned off (`GET …/computer` `offSince`), null while it is on: a
   * browser call that failed since reads "Tried to use its computer, which is off" (computer.ts
   * computerCallWhileOff), never a bare failed step.
   */
  readonly computerOffSince?: string | null;
  /**
   * A Codex Bot's calls as the launcher read them from the rollout (`POST /v1/codex-bots/call-result`),
   * by native call id: every file of a patch (cards and steps), how a command T3 never heard back
   * about ended (codexCalls.ts).
   */
  readonly codexCalls?: ReadonlyMap<string, CodexCallResult> | null;
  /**
   * The failed calls (item ids) whose full item says Claude Code refused them before they started
   * (the adapter's `neverRan`, read with `thread.getItem`: the wire leaves the result out). Their
   * steps read "Couldn't run touch", never "Ran touch".
   */
  readonly neverRan?: ReadonlySet<string> | null;
  /**
   * A provider's model (`modelNameKey`) → its name as the server lists it ("GPT-5.6 Luna"), for the
   * switch chip. By instance too: two providers can share a slug ("default"), Q-31.
   */
  readonly modelNames?: ReadonlyMap<string, string>;
  /** The Bot's fallback (BotState.fallback, bot-kit fallback): while the switch is due, its failure card waits (`fallbackAnswering`). */
  readonly fallback?: BotFallback | null;
  readonly approvalGate?: {
    readonly verdicts: ReadonlyMap<string, string | null>;
    /** Requests whose "Allow this session" the gate refuses (Allow once only). */
    readonly sessionRefused?: ReadonlySet<string>;
  } | null;
  /**
   * When the server last started (launcher health `t3StartedAt`): T3 cancels open requests while
   * it shuts down, so one closed just before this was cut off by a restart (B13).
   */
  readonly serverStartedAt?: string | null;
  /**
   * Handoffs (docs/hld/handoffs-rooms.md): the launcher's ledger as this chat needs it. Peer
   * bubbles render ONLY for message ids it names; `origin` says who started a run (a card of a
   * run that is neither the owner's nor a routine's offers Allow once and Deny only, and says it
   * was asked during a handoff); `answers`: records whose answer is a reply of this chat, by the
   * reply's item id. Bot-web passes it for every Bot chat (with `origin` unknown while the ledger
   * can't be read, or when the chat's Bot isn't known: fail closed). Without it (a chat that is no
   * Bot's), a run is the owner's only when its own message says so (`runOrigin` with an empty
   * ledger: a server-made message is never the owner's), never by default (security r1 HIGH-1).
   */
  readonly handoffs?: {
    readonly delivered: ReadonlyMap<string, { readonly record: HandoffRecord; readonly kind: DeliveredKind }>;
    readonly origin: (runId: string | null) => RunOrigin;
    /** False while the ledger can't be read (`origin` says unknown for every run then). Absent: readable. */
    readonly readable?: boolean;
    readonly nameOf: (botId: string) => string;
    readonly answers: ReadonlyMap<string, HandoffRecord>;
    /** A room seat's chat (rooms phase 1): the room's name, for its cards' "Asked in <room>". */
    readonly roomName?: string;
  } | null;
  /**
   * A Bot's channel chat (docs/hld/channels.md §5.2): the launcher's delivered message ids → the
   * owner's own words (`GET /v1/channels/<surface>/messages`). A user item whose `messageId` is in
   * `messages` is the owner's bubble with that text and "via Slack" (or "via Telegram"); never from the item's text or
   * fields. A server-made message shaped like a channel frame that the map doesn't name (not read
   * yet, or an old one) shows CHANNEL_PLACEHOLDER's quiet line instead of the raw tags, with no
   * "via Slack"; any other message not in the map stays as it is.
   */
  readonly channel?: {
    readonly surface: ChannelSurfaceName;
    readonly messages: ReadonlyMap<string, { readonly text: string; readonly at: string }>;
    /**
     * The words aren't known yet (whether this is a channel chat, or its first read, is on its
     * way): a frame-shaped server message renders nothing until then (no frame, no placeholder flash).
     */
    readonly pending?: boolean;
    /** Not known yet whether this chat is a channel's at all (`pending` too): nothing is attributed or noted as the channel's. */
    readonly unconfirmed?: boolean;
  } | null;
}

/** A centered chip from outside the thread's items (see `FeedOptions.events`). */
export interface FeedEvent {
  /** Unique among events; the row key is `event:<key>`. */
  readonly key: string;
  /** When it happened (ISO): where it sits in the timeline. */
  readonly at: string;
  readonly icon: ChipIcon;
  readonly text: string;
  readonly strong: string | null;
  readonly detail: string | null;
  readonly more: string | null;
  /** Default "default"; "warn" for a limit that paused work. */
  readonly tone?: "default" | "warn" | "ok" | "fail";
  /** The chip's `tag` ("limit", "plan-warning"). */
  readonly tag?: string;
}

export type AssistantItem = Extract<ChatItem, { readonly kind: "assistant" }>;
