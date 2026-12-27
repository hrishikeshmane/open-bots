/**
 * One thread's chat: the adapter's read model (batched per frame), the bot-kit feed, disclosure
 * and optimistic messages, and every command the view runs. All T3 access goes through `t3`.
 */
import { useAtomValue } from "@effect/atom-react";
import {
  answeredInChat,
  computerToolOfItem,
  createBotFeedDeriver,
  draftEditMessageId,
  feedDisclosureReducer,
  INITIAL_DISCLOSURE,
  isComputerConfirmApproval,
  isMaintenanceCommand,
  modelNameKey,
  resolveDispatch,
  routineChipSources,
  routineFeedEvents,
  routinesInChat,
  signInName,
  type BotFeedRow,
  type ConnectorCatalog,
  type FeedEvent,
  type FeedOptions,
  type LocalMessage,
} from "@open-bots/bot-kit/chat";
import type { ChatLink } from "@open-bots/bot-kit/bots";
import { fallbackAnswering, type BotFallback } from "@open-bots/bot-kit/fallback";
import { appendBudgetLine, stripBudgetLine } from "@open-bots/bot-kit/limits";
import { proactiveWhenOf } from "@open-bots/bot-kit/proactive";
import { visitWatermark } from "@open-bots/bot-kit/roster";
import { routineClock } from "@open-bots/bot-kit/routines";
import type { RunBlocker } from "@open-bots/bot-kit/readiness";
import {
  BOTS_PROVIDER_INSTANCE_ID,
  answeredAlready,
  CODEX_BOTS_INSTANCE_ID,
  heldGrant,
  redirectPlan,
  sendFailure,
  type SendFailure,
  type ApprovalDecision,
  type ChatAnswers,
  type ChatFileAttachmentRef,
  type ChatToolInput,
  type EnvironmentId,
  type ModelRef,
  type ThreadChatView,
  type ThreadId,
} from "@open-bots/t3-adapter";
import { toast } from "~/lib/toast";
import { randomUUID } from "@open-bots/bot-ui/lib/utils";
import { startTransition, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { t3 } from "../../connection/client";
import { useServerInfo } from "../../connection/hooks";
import { useComputerOffSince, useComputerPendingSummary } from "../../connection/launcherComputer";
import { appAtomRegistry } from "../../lib/atomRegistry";
import { modelPickLanded } from "../../lib/bots/pickHolds";
import { runCommand } from "../../lib/commands";
import { currentBudgetLine } from "../../lib/limits";
import { useProactive } from "../../lib/proactive";
import { chipsOnOwnClock } from "../../lib/routineChips";
import { browserTimeZone, useRoutineClock } from "../../lib/routineClock";
import { observeRoutines, useRoutineLog } from "../../lib/routineLog";
import { claudeSendRefusal } from "../../lib/claudeBots";
import { codexFolderProblem, codexSendRefusal } from "../../lib/codexBots";
import { claimLeftOpen, leftOpenKey } from "./leftOpen";
import { launcherClaims, useAwayDeclined, useThreadRules } from "~/lib/savedRules";
import { dropDraftEdit, handOverDraftEdit } from "~/lib/connectors";

import { claimForUserEverywhere, heldByGrant } from "./approvalClaims";
import { useCodexCalls } from "./useCodexCalls";
import { useNeverRan } from "./useNeverRan";
import { useCodexApprovalGate } from "./useCodexApprovalGate";
import { TAKEN_BACK, useHeldCards } from "./heldCards";
import { useEditGrant } from "./useEditGrant";
import { handoffFeedOption } from "./handoffChat";
import { originView, ownerAttended, runOrigin, type OriginChat, type RunOrigin } from "@open-bots/bot-kit/handoffs";
import type { BotHandoffs } from "../../lib/handoffs";
import { useDayTick } from "../../lib/dayTick";
import { useFrameAtomValue } from "./useFrameValue";
import { armFresh, disarmFresh, readFreshArm, useFreshArmed } from "./freshArms";
import { dropUnsent, holdUnsent, readUnsent, unsentKey } from "./composerDraft";

export interface SendOptions {
  /** ⌘↵: the other dispatch (queue instead of steer, or the reverse). */
  readonly alternate?: boolean;
  readonly images?: ReadonlyArray<{ readonly name: string; readonly mimeType: string; readonly sizeBytes: number; readonly dataUrl: string }>;
  /** Files T3 already holds for this message (`t3.attachments.upload`): a PDF reaches Claude as a document. */
  readonly files?: ReadonlyArray<ChatFileAttachmentRef>;
  /** Force the dispatch (e.g. "queue" for a draft edit, so the Bot finishes its reply first). */
  readonly dispatch?: "start" | "steer" | "queue";
  /** The note is an Edit of the draft whose approval is this request (bot-kit `draftEditMessageId`). */
  readonly editOf?: string;
  /** Fixed ids (a Try again a fallback may also send: bot-kit fallback `fallbackTryAgainIds`), so the server keeps one. */
  readonly ids?: { readonly messageId: string; readonly commandId: string };
}

/** A new message that failed: what its Retry sends (the same message and, unless refused, the same command). */
interface FailedSend {
  readonly text: string;
  readonly images: NonNullable<SendOptions["images"]>;
  readonly files: NonNullable<SendOptions["files"]>;
  readonly commandId: string;
  readonly dispatch: "start" | "steer" | "queue";
  readonly failure: SendFailure;
  /** It was the Start fresh message: a Retry starts the new conversation too. */
  readonly freshContext: boolean;
}

/** What "Deny and send" needs from the view (research 29 WP7). */
export interface RedirectOptions extends SendOptions {
  /** The composer holds new words since the send: then nothing more is denied and nothing is sent (T3 #21503). */
  readonly draftChanged?: () => boolean;
  /** The dock's draft cards: denied ones read "Asked for changes", like Edit's. */
  readonly drafts?: ReadonlySet<string>;
}

/** Why a redirect sent nothing (the composer keeps the words). */
export const REDIRECT_NOT_SENT = {
  changed: "Your message changed, so it wasn't sent.",
  denyFailed: "Couldn't deny it, so your message wasn't sent.",
  answering: "That card is already being answered, so your message wasn't sent.",
  newCard: "Another card came in, so your message wasn't sent. Send again to deny it too.",
  newQuestion: "A question came in, so your message wasn't sent. Answer it, then send again.",
} as const;

/**
 * Providers whose redirect queues the message after the Deny instead of steering it in: none.
 * The fallback for a provider whose steer would race its decline (real-run QA, research 29 WP7).
 */
export const REDIRECT_QUEUES_ON: ReadonlySet<string> = new Set();

const newId = () => randomUUID();
/** A message this page held back itself, as the adapter's `sendFailure` reads one that never left. */
const notSent = (error: string) => ({ ok: false as const, error, cause: { _tag: "OpenBotsSendNotSent" } });
/** A card's quiet error when its edit could not be handed over: nothing was allowed. */
export const EDIT_NOT_SENT = "Couldn't hand over your edit, so nothing was sent. Try again.";
const NO_EVENTS: ReadonlyArray<FeedEvent> = [];

/** Two flat records with the same fields and values. */
function sameFields(left: object, right: object): boolean {
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

/** New messages this page is sending now, also from a chat it no longer shows: their words are not given back. */
const onTheirWay = new Set<string>();
/** Tests only: what a reload does. */
export const forgetOnTheirWay = () => onTheirWay.clear();
const NO_LINKS: ReadonlyArray<ChatLink> = [];

export function useChat(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  options: {
    readonly connectorCatalog?: ConnectorCatalog | null;
    readonly isBot?: boolean;
    readonly runBlocker?: RunBlocker | null;
    /** What stops this Codex Bot's sessions (its folder, or codex-bots as a whole), used on a codex-bots thread. */
    readonly codexRunBlocker?: RunBlocker | null;
    /** The Bot's slug: a codex-bots Bot's folder is checked before every send. */
    readonly botSlug?: string | null;
    /** A dev launcher's QA instances whose cards get "Always allow" offers too (`useThreadRules`). */
    readonly ruleOfferInstances?: ReadonlyArray<string>;
    readonly serverStartedAt?: string | null;
    readonly extraEvents?: ReadonlyArray<FeedEvent>;
    /** A Bot's home chat: its routine runs in a fresh chat, as chips (docs/hld/side-chats.md). */
    readonly chatLinks?: ReadonlyArray<ChatLink>;
    /**
     * A Bot's chat: the launcher's handoff ledger for it (`~/lib/handoffs`) and Bot names. Peer
     * bubbles come only from it, and a card of a run it doesn't attribute to the owner or a routine
     * gets no "Allow this session" and no edit grant (fail closed while it can't be read).
     */
    readonly handoffs?: { readonly ledger: BotHandoffs; readonly nameOf: (botId: string) => string } | null;
    /** A Bot's channel chat (features/channels `useChannelFeed`): the owner's words "via Slack". */
    readonly channel?: FeedOptions["channel"];
    /** The Bot's fallback (BotState.fallback): while its switch is due, the failure card waits (docs/design/fallback.md). */
    readonly fallback?: BotFallback | null;
    /**
     * The chat's composer: the words of a failed new message an earlier page held (a reload, a
     * switch of Bots: `composerDraft` `holdUnsent`) come back to its field, never to a send.
     * Without it (a docked helper's feed) they wait for the chat's own page.
     */
    readonly giveBack?: (text: string) => void;
  } = {},
) {
  const connectorCatalog = options.connectorCatalog ?? null;
  const isBot = options.isBot === true;
  const claudeRunBlocker = options.runBlocker ?? null;
  const codexBlocker = options.codexRunBlocker ?? null;
  const botSlug = options.botSlug ?? null;
  const serverStartedAt = options.serverStartedAt ?? null;
  const extraEvents = options.extraEvents ?? NO_EVENTS;
  const chatLinks = options.chatLinks ?? NO_LINKS;
  const handoffLedger = options.handoffs?.ledger ?? null;
  const handoffNameOf = options.handoffs?.nameOf ?? null;
  const channel = options.channel ?? null;
  // At most one render per frame, and none for socket messages that change nothing we show.
  const chat = useFrameAtomValue(t3.thread.chatAtom(environmentId, threadId));
  // codex-bots: which pending approvals OpenBots allows (the escalation gate; null elsewhere).
  const threadFolder = useAtomValue(t3.thread.folderAtom(environmentId, threadId));
  const approvalGate = useCodexApprovalGate(chat, threadFolder);
  // codex-bots: what T3's items leave out (a patch's files, a refused command's exit code), from the rollout.
  const codexCalls = useCodexCalls(chat, threadFolder);
  // Calls Claude Code refused before they started: "Couldn't run touch", never "Ran touch".
  const neverRan = useNeverRan(chat, environmentId, threadId);
  // A Claude Bot's "Allow edits this session" (RC3-08): the grant, its auto-answers and what they allowed.
  // Handoffs: the feed's ledger view, and who started each run. Never "the owner's" by default
  // (security r1 HIGH-1): a Bot's chat without its ledger (its Bot not known here) says unknown for
  // every run; a chat that is no Bot's has no ledger, and its runs are the owner's only when their
  // own message says so (a server-made message never is).
  // Who started a run reads only each run's message and routine, your messages, and the chat's id
  // and parent (bot-kit handoffs/origin.ts `runOrigin`): the option keeps its identity while those
  // stay (a streamed word, a run's status, the queue), so the feed's deriver sees the same options.
  const lastOrigin = useRef<OriginChat | null>(null);
  const originChat = useMemo(() => {
    const next = originView(chat, lastOrigin.current);
    lastOrigin.current = next;
    return next;
  }, [chat]);
  const handoffs = useMemo((): NonNullable<FeedOptions["handoffs"]> | null => {
    if (handoffLedger !== null && handoffNameOf !== null) return handoffFeedOption(originChat, handoffLedger, handoffNameOf, threadId);
    if (isBot) return { delivered: new Map(), origin: () => "unknown", readable: false, nameOf: (botId) => botId, answers: new Map() };
    return null;
  }, [originChat, handoffLedger, handoffNameOf, threadId, isBot]);
  const handoffsRef = useRef(handoffs);
  handoffsRef.current = handoffs;
  const chatRef = useRef(chat);
  chatRef.current = chat;
  /** Whether a card of `runId` may be given "Allow this session" or the edit grant: the owner's or a routine's run. */
  const attendedRun = useCallback((runId: string | null) => {
    const origin: RunOrigin = handoffsRef.current ? handoffsRef.current.origin(runId) : runOrigin(chatRef.current, runId, { readable: true, delivered: new Set() });
    return ownerAttended(origin);
  }, []);
  const editGrant = useEditGrant(botSlug, threadId, chat);
  const editGrantRef = useRef(editGrant.state);
  editGrantRef.current = editGrant.state;
  const heldEdits = useHeldCards(environmentId, threadId, editGrant.state.waiting);
  // Saved approval rules ("Always allow"): the launcher's offers for open cards, and what rules allowed.
  const threadRules = useThreadRules(threadId, chat, botSlug, options.ruleOfferInstances);
  // Cards the launcher declined while nobody was there: "Declined while you were away", not "Denied".
  const awayDeclined = useAwayDeclined(threadId, chat, botSlug);
  // The Bot's computer asking to go ahead on Codex: the card's summary comes from the launcher.
  const computerAsks = isBot && (chat?.pending.approvals.some((approval) => approval.requestKind === "mcp-elicitation" && isComputerConfirmApproval(approval, null)) ?? false);
  const computerPendingSummary = useComputerPendingSummary(botSlug, computerAsks);
  // A browser call that failed: was the computer off (the launcher's offSince)? Asked again for each new one.
  const failedComputerCalls = isBot ? (chat?.items.filter((item) => item.kind === "tool" && computerToolOfItem(item) !== null && (item.status === "failed" || item.outputFailed)).length ?? 0) : 0;
  const computerOffSince = useComputerOffSince(botSlug, failedComputerCalls);
  const onCodex = chat?.model.instanceId === CODEX_BOTS_INSTANCE_ID;
  const runBlocker = onCodex ? codexBlocker : claudeRunBlocker;
  const codexBlockerRef = useRef(codexBlocker);
  codexBlockerRef.current = codexBlocker;
  const claudeBlockerRef = useRef(claudeRunBlocker);
  claudeBlockerRef.current = claudeRunBlocker;
  const routines = useAtomValue(t3.routines.listAtom(environmentId));
  // Who a sign-in error says to sign in to again: the thread's provider's login (Amazon Bedrock, Claude…).
  const serverProviders = useServerInfo(environmentId)?.providers;
  const signInTo = signInName(serverProviders?.find((provider) => provider.instanceId === chat?.model.instanceId) ?? null);
  // The models' names, for "Switched to GPT-5.6 Luna" (never the slug, CP-08).
  const modelNames = useMemo(() => new Map((serverProviders ?? []).flatMap((provider) => provider.models.map((model) => [modelNameKey(provider.instanceId, model.slug), model.name] as const))), [serverProviders]);
  const deriver = useMemo(() => createBotFeedDeriver(), [threadId]);
  const [disclosure, dispatchDisclosure] = useReducer(feedDisclosureReducer, INITIAL_DISCLOSURE);
  const [localMessages, setLocalMessages] = useState<ReadonlyArray<LocalMessage>>([]);
  const freshArmed = useFreshArmed(threadId);
  const undoFresh = useCallback(() => disarmFresh(threadId), [threadId]);
  // New messages that failed, by message id: what Retry sends again, the same message (`retryLocal`).
  // Until it goes through or T3's copy arrives.
  const failedSends = useRef(new Map<string, FailedSend>());
  // Their words, kept for a page that no longer shows the bubble (a reload): `holdUnsent`.
  const unsent = unsentKey(environmentId, threadId);
  // Retries in flight (a second click on Retry is ignored).
  const retrying = useRef(new Set<string>());
  // Counts Stops sent here: a steer T3 refused isn't queued after a Stop.
  const stops = useRef(0);
  // Every message sent from this tab, by id: the feed follows a steer down only when it was typed here (B7).
  const sentHere = useRef(new Set<string>());
  // Full tool inputs (over 16 KB on the wire) and their fetch state, by tool item id.
  const [fullInputs, setFullInputs] = useState<ReadonlyMap<string, ChatToolInput>>(() => new Map());
  const [fullFetch, setFullFetch] = useState<ReadonlyMap<string, "loading" | "failed">>(() => new Map());
  const [sentAt, setSentAt] = useState<number | null>(null);
  // Drafts declined through Edit here, so the outcome says "Asked for changes" before the note's
  // own message (which says so on every device) arrives.
  const [editedRequests, setEditedRequests] = useState<ReadonlySet<string>>(() => new Set());
  // Sends and writes this tab allowed with the owner's edit in place (request id -> what changed): their line says so.
  const [ownerEdits, setOwnerEdits] = useState<ReadonlyMap<string, Readonly<Record<string, string>>>>(() => new Map());
  // Question cards answered from this tab (request id -> what it sent): when another tab or device
  // answered first, the server keeps that answer, and this tab's line says so.
  const [answersSentHere, setAnswersSentHere] = useState<ReadonlyMap<string, ChatAnswers>>(() => new Map());
  const fetching = useRef(new Set<string>());

  useEffect(() => {
    if (chat) dispatchDisclosure({ type: "sync", chat });
  }, [chat]);

  const routineTitles = useMemo(() => new Map(routines.routines.map((routine) => [routine.id, routine.title])), [routines.routines]);
  // Routine chips keep what each routine and run was when first seen (this browser's log), so a
  // rename or delete never rewrites the chat (QA-016).
  const routineLog = useRoutineLog(environmentId, threadId);
  const routineRuns = useMemo(
    () => (chat?.runs ?? []).flatMap((run) => (run.scheduledTaskId ? [{ runId: run.id, routineId: run.scheduledTaskId }] : [])),
    [chat?.runs],
  );
  // The home chat (the one given `chatLinks`: where a fresh-chat routine's runs show) also gets
  // that routine's "Created routine" chip (bot-kit routinesInChat).
  const homeProjectId = options.chatLinks !== undefined ? (chat?.projectId ?? null) : null;
  const chatRoutines = useMemo(() => routinesInChat(routines.routines, homeProjectId === null ? null : { threadId, projectId: homeProjectId }), [routines.routines, homeProjectId, threadId]);
  useEffect(() => {
    if (routines.status === "ready") observeRoutines(environmentId, threadId, chatRoutines, routineRuns);
  }, [environmentId, threadId, routines.status, chatRoutines, routineRuns]);
  // Fixed times are on the server's clock: say so when it isn't this browser's (QA-017). With no
  // routine showing the clock any more (deleted, paused, intervals), the thread's last known one.
  const routineZone = useMemo(() => {
    const clock = routineClock(routines.routines, { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, nowMs: Date.now() });
    return clock.basis === "server" ? clock.label : clock.basis === "local" ? null : (routineLog.serverZone ?? null);
  }, [routines.routines, routineLog.serverZone]);
  // "Created routine" chips for routines made outside the agent (details pane, starter routines),
  // never for one made before this chat began (Start fresh moved it from the earlier home chat).
  const chatCreatedAt = useAtomValue(t3.thread.summaryAtom(environmentId, threadId))?.createdAt ?? null;
  // A routine the launcher keeps on the owner's clock says that time, here and after a reload.
  const routineClockState = useRoutineClock();
  const clockEntries = "value" in routineClockState ? (routineClockState.value?.routines ?? null) : null;
  // The morning brief and check-ins are webhook routines the launcher fires: their chips say when they run.
  const proactive = useProactive();
  const proactiveView = proactive.status === "ready" ? proactive.view : null;
  const chipSources = useMemo(
    () =>
      chipsOnOwnClock(routineChipSources(routineLog, chatRoutines, threadId), clockEntries, browserTimeZone()).map((routine) => {
        const when = proactiveWhenOf(proactiveView, routine.id);
        return when === null ? routine : { ...routine, when };
      }),
    [routineLog, chatRoutines, threadId, clockEntries, proactiveView],
  );
  // The chips read the chat only for the Bot's hello, so most updates (a streamed word) leave
  // them as they were: the same array then, so the feed's deriver sees nothing new in its options.
  const lastEvents = useRef<ReadonlyArray<FeedEvent>>(NO_EVENTS);
  const events = useMemo(() => {
    const next = [
      // The chat: a chip made before the Bot's hello sits after it (FLOW-WALK-2 P9).
      ...routineFeedEvents(chipSources, threadId, undefined, routineZone, chatCreatedAt, chat),
      ...extraEvents,
    ];
    const previous = lastEvents.current;
    const same = next.length === previous.length && next.every((event, index) => sameFields(event, previous[index]!));
    lastEvents.current = same ? previous : next;
    return lastEvents.current;
  }, [chipSources, threadId, routineZone, extraEvents, chatCreatedAt, chat]);
  const runTitles = routineLog.runTitles;
  const fallback = options.fallback ?? null;
  // The fallback's wait ends on a clock, not on a change in the chat: derive once more when it does.
  const [fallbackTick, bumpFallbackTick] = useReducer((n: number) => n + 1, 0);
  const fallbackDueUntil = chat === null ? null : (fallbackAnswering(chat, fallback, Date.now())?.until ?? null);
  useEffect(() => {
    if (fallbackDueUntil === null) return;
    const timer = setTimeout(bumpFallbackTick, Math.max(0, fallbackDueUntil - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [fallbackDueUntil]);
  // "Today 11:06 PM" over a run of messages says "Yesterday" once midnight passes, without a reload.
  const dayTick = useDayTick();
  const rows: ReadonlyArray<BotFeedRow> = useMemo(
    () =>
      chat === null
        ? []
        : deriver(chat, {
            expandedRunIds: disclosure.expandedRunIds,
            localMessages,
            freshArmed,
            now: Date.now(),
            routineTitles,
            runTitles,
            routineZone,
            fullInputs,
            events,
            connectorCatalog,
            editedRequests,
            ownerEdits,
            answersSentHere,
            runBlocker,
            botsInstanceId: chat.model.instanceId === CODEX_BOTS_INSTANCE_ID ? CODEX_BOTS_INSTANCE_ID : BOTS_PROVIDER_INSTANCE_ID,
            serverStartedAt,
            approvalGate,
            codexCalls,
            neverRan,
            autoAllowedEdits: editGrant.state.allowed,
            ruleAllowed: threadRules.uses,
            ruleDenyLost: threadRules.denyLost,
            awayDeclined,
            ruleSavedFrom: threadRules.savedFrom,
            ruleSavedSites: threadRules.savedSites,
            webTools: threadRules.webTools,
            chatLinks,
            handoffs,
            channel,
            signInTo,
            computerPendingSummary,
            computerOffSince,
            modelNames,
            fallback,
          }),
    // fallbackTick: only there to derive again when the fallback's wait ends; dayTick, when the day does.
    [fallback, fallbackTick, dayTick, modelNames, computerPendingSummary, computerOffSince, chat, deriver, disclosure.expandedRunIds, localMessages, freshArmed, routineTitles, runTitles, routineZone, fullInputs, events, connectorCatalog, editedRequests, ownerEdits, answersSentHere, runBlocker, serverStartedAt, approvalGate, codexCalls, neverRan, editGrant.state.allowed, threadRules.uses, threadRules.denyLost, awayDeclined, threadRules.savedFrom, threadRules.savedSites, threadRules.webTools, chatLinks, handoffs, channel, signInTo],
  );

  // Drop optimistic rows the server echoed (or queued).
  useEffect(() => {
    if (!chat || localMessages.length === 0) return;
    const echoed = new Set<string>([
      ...chat.items.flatMap((item) => (item.kind === "user" ? [item.messageId] : [])),
      ...chat.queue.messages.map((message) => message.messageId),
    ]);
    if (localMessages.some((message) => echoed.has(message.messageId))) {
      for (const message of localMessages) if (echoed.has(message.messageId)) failedSends.current.delete(message.messageId);
      dropUnsent(unsent, localMessages.flatMap((message) => (echoed.has(message.messageId) ? [message.messageId] : [])));
      setLocalMessages((current) => current.filter((message) => !echoed.has(message.messageId)));
    }
  }, [chat, localMessages, unsent]);

  // Drafts and approvals over 16 KB arrive as a preview: fetch the full input once (research 14
  // §1.4), so nothing is sent or allowed unseen. Only the input is kept; the live item's status
  // and output keep updating (review round 1, item 6).
  useEffect(() => {
    for (const row of rows) {
      if ((row.kind !== "draft" && row.kind !== "approval") || !row.needsFullInput || !row.toolItemId) continue;
      const itemId = row.toolItemId;
      if (fetching.current.has(itemId) || fullInputs.has(itemId) || fullFetch.get(itemId) === "failed") continue;
      fetching.current.add(itemId);
      setFullFetch((current) => new Map(current).set(itemId, "loading"));
      void runCommand(t3.thread.getItem, { environmentId, threadId, itemId }).then((result) => {
        fetching.current.delete(itemId);
        const item = result.ok ? result.value : null;
        if (item && item.kind === "tool" && item.input.kind === "object") {
          setFullInputs((current) => new Map(current).set(itemId, item.input));
          setFullFetch((current) => {
            const next = new Map(current);
            next.delete(itemId);
            return next;
          });
        } else {
          setFullFetch((current) => new Map(current).set(itemId, "failed"));
        }
      });
    }
  }, [rows, environmentId, threadId, fullInputs, fullFetch]);
  const retryFullInput = useCallback((itemId: string) => {
    setFullFetch((current) => {
      const next = new Map(current);
      next.delete(itemId);
      return next;
    });
  }, []);

  const running = chat?.activity.working === true;
  const canSteer = chat?.capabilities.steer === true;

  // Commands stay stable (memoized rows skip renders) and decide from the registry's view, not the
  // committed `chat`: streamed frames commit as transitions, so a run that started a frame ago may
  // not be rendered yet, and Enter must steer it, Stop stop it, a queued message go into it.
  const latestChat = useCallback(() => appAtomRegistry.get(t3.thread.chatAtom(environmentId, threadId)), [environmentId, threadId]);
  const localRef = useRef(localMessages);
  localRef.current = localMessages;

  // Words an earlier page held for a failed message it showed (a reload, a switch of Bots) come
  // back to the composer's field: never a second copy of a message the chat has (it was sent: they
  // are dropped), and never sent by themselves. One the server may have taken ("Couldn't tell", a
  // Retry on its way) comes back only once the live chat shows it isn't there.
  const giveBackRef = useRef(options.giveBack);
  giveBackRef.current = options.giveBack;
  const syncStatus = chat?.sync.status ?? null;
  useEffect(() => {
    const giveBack = giveBackRef.current;
    if (giveBack === undefined) return;
    // This page's own failed bubbles keep their words (no second copy beside them).
    const shown = new Set(localRef.current.map((message) => message.messageId));
    const earlier = readUnsent(unsent).filter((message) => !shown.has(message.messageId) && !failedSends.current.has(message.messageId) && !onTheirWay.has(message.messageId));
    if (earlier.length === 0) return;
    const current = latestChat();
    const inChat = new Set(current === null ? [] : [...current.items.flatMap((item) => (item.kind === "user" ? [item.messageId] : [])), ...current.queue.messages.map((message) => message.messageId)]);
    const live = current?.sync.status === "live";
    const back = earlier.filter((message) => !inChat.has(message.messageId) && (message.sure || live));
    if (back.length > 0) giveBack(back.map((message) => message.text).join("\n"));
    dropUnsent(unsent, [...earlier.filter((message) => inChat.has(message.messageId)), ...back].map((message) => message.messageId));
  }, [unsent, syncStatus, latestChat]);

  /** This Bot's model pick on its way (lib/bots/pickHolds.ts), or null. */
  const pickLanding = useCallback(() => (isBot && botSlug !== null ? modelPickLanded(environmentId, botSlug) : null), [isBot, botSlug, environmentId]);
  /** Why a message may not start a turn on Codex now, or null. */
  const codexRefusal = useCallback(async (): Promise<string | null> => {
    if (!isBot) return null;
    // Before the checks: the send would wait for the first connection, and they'd be old by then.
    await runCommand(t3.servers.firstConnection, environmentId);
    // T3's codex-bots entry drifted from the managed one (another home, launch args…) or the
    // sandbox is gone: a turn would run outside what OpenBots checked, so it doesn't start
    // (Fable round 2). Readiness says what to do.
    const refusal = codexSendRefusal(codexBlockerRef.current);
    if (refusal !== null || botSlug === null) return refusal;
    // A Codex Bot's folder must not hold what Codex would load by itself (.codex/ and the like):
    // checked right before the send, not only at the launcher's last scan.
    const planted = await codexFolderProblem(botSlug);
    return planted === null ? null : `This Bot can't run on Codex right now: ${planted}`;
  }, [isBot, botSlug, environmentId]);
  /** Why a message may not start a turn on the models it may run on; null with nothing to ask (it leaves at once). */
  const refusalOn = useCallback(
    (instances: ReadonlyArray<string | undefined>): Promise<string | null> | null => {
      if (instances.includes(CODEX_BOTS_INSTANCE_ID)) return codexRefusal();
      return isBot && instances.includes(BOTS_PROVIDER_INSTANCE_ID) ? claudeSendRefusal(claudeBlockerRef.current) : null;
    },
    [isBot, codexRefusal],
  );
  /**
   * A message sent while the Bot's model is being saved leaves once it is, so it runs on the model
   * the pill names (or on the old one when the save failed: the pill says that again). Then the
   * checks (`refusalOn`), for the model it really runs on. Why it may not leave, or null.
   */
  const afterPick = useCallback(
    async (picking: Promise<ModelRef | null>): Promise<string | null> => {
      const models = [await picking, latestChat()?.model];
      // Either one: the chat's copy can be behind the pick, or a change elsewhere ahead of it.
      return refusalOn(models.map((model) => model?.instanceId));
    },
    [latestChat, refusalOn],
  );

  const send = useCallback(
    async (text: string, options: SendOptions = {}): Promise<boolean> => {
      const trimmed = text.trim();
      if (!trimmed && !options.images?.length && !options.files?.length) return false;
      // A model pick on its way: the message waits for it below, and is checked for the model it lands on.
      const picking = pickLanding();
      if (picking === null) {
        const asked = refusalOn([latestChat()?.model.instanceId]);
        const refusal = asked === null ? null : await asked;
        if (refusal !== null) {
          toast({ type: "error", title: refusal });
          return false;
        }
      }
      const current = latestChat();
      // Start fresh: this message begins a new conversation (T3's freshContext). Read once and
      // cleared now, so an arm made while it is on its way belongs to the next message. Never a
      // Tidy up: compacting the old conversation is not the new one.
      const freshArm = isMaintenanceCommand(trimmed) ? undefined : readFreshArm(threadId);
      const fresh = freshArm !== undefined;
      if (fresh) disarmFresh(threadId, freshArm);
      const running = current?.activity.working === true;
      // A fresh start never steers into the old conversation: it waits for the reply, as T3's composer does.
      let dispatch = fresh && options.dispatch === undefined ? (running ? "queue" : "start") : (options.dispatch ?? resolveDispatch({ running, alternate: options.alternate === true, canSteer: current?.capabilities.steer === true }));
      // Messages a Stop or a failed reply left held go first (H8): T3 starts a new message ahead of a
      // held queue and runs the held ones after it, so the Bot would answer the person out of order.
      // Resume the queue (its first message starts now), then this one queues behind it.
      if (dispatch === "start" && current?.queue.held === true && current.queue.messages.length > 0) {
        await picking;
        const resumed = await runCommand(t3.thread.resumeQueue, { environmentId, threadId });
        if (resumed.ok) dispatch = "queue";
      }
      const messageId = options.ids?.messageId ?? (options.editOf ? draftEditMessageId(options.editOf, newId()) : newId());
      sentHere.current.add(messageId);
      const optimistic = dispatch === "start";
      if (optimistic) {
        // A transition: the keypress paints the cleared composer at once, and the chat (the
        // bubble, the pending row: a render of the whole feed) follows in slices.
        const createdAt = new Date().toISOString();
        const at = Date.now();
        startTransition(() => {
          setLocalMessages((current) => [...current, { messageId, text: trimmed, createdAt, status: "sending", ...(fresh ? { freshContext: true } : {}) }]);
          setSentAt(at);
        });
      }
      const stopsAtStart = stops.current;
      // A Bot's chat: the message ends with today's budget line for the Bot (bot-kit limits/budgetLine.ts),
      // from the launcher's count; without it when that can't be read. Never on a slash command
      // (Tidy up's `/compact`, the fake agent's `/script`): the line would change what it is.
      const budgeted = isBot && botSlug !== null && !trimmed.startsWith("/") && !isMaintenanceCommand(trimmed);
      // Kept from now: the send can wait for the page's first connection, and a reload then would lose the words.
      if (optimistic) {
        onTheirWay.add(messageId);
        holdUnsent(unsent, { messageId, text: trimmed, sure: false });
      }
      // What T3 gets (and a Retry sends again); the bubble keeps the owner's words.
      const sent = budgeted ? appendBudgetLine(trimmed, await currentBudgetLine(botSlug)) : trimmed;
      // Every dispatch names its command: a Retry of a new message sends the same one again.
      const dispatchAs = (mode: typeof dispatch, id: string, commandId: string = newId()) =>
        runCommand(t3.thread.send, {
          environmentId,
          threadId,
          text: sent,
          messageId: id,
          commandId,
          dispatchMode: mode,
          ...(options.images?.length ? { images: options.images } : {}),
          ...(options.files?.length ? { files: options.files } : {}),
          ...(fresh ? { freshContext: true } : {}),
        });
      const commandId = options.ids?.commandId ?? newId();
      const held = picking === null ? null : await afterPick(picking);
      const result = held === null ? await dispatchAs(dispatch, messageId, commandId) : notSent(held);
      onTheirWay.delete(messageId);
      if (result.ok) {
        if (optimistic) dropUnsent(unsent, [messageId]);
        return true;
      }
      if (optimistic) {
        const failure = sendFailure(result) ?? "unknown";
        failedSends.current.set(messageId, { text: sent, images: options.images ?? [], files: options.files ?? [], commandId, dispatch, failure, freshContext: fresh });
        holdUnsent(unsent, { messageId, text: trimmed, sure: failure !== "unknown" });
        setLocalMessages((current) => current.map((message) => (message.messageId === messageId ? { ...message, status: "failed", error: result.error } : message)));
        return false;
      }
      // After a timeout or a dropped socket T3 may have taken it: never send a copy (T3 upserts a
      // message by id, so a second dispatch would not be refused). Say so; the text comes back.
      const failure = sendFailure(result);
      if (failure === "unknown") {
        toast({ type: "error", title: `Couldn't tell whether it reached the Bot (${result.error}). Check the chat before you send it again.` });
        return false;
      }
      // A steer T3 refused (the run is still starting, or its session is being replaced after a
      // model change: real-Claude QA RC-11) goes to the queue, so the words reach the Bot after
      // this reply; the queue tray offers "Send now" once the run can take it. Only a refusal:
      // that alone makes a second dispatch safe. A failure before sending (an image upload, the
      // connection) would fail the same way: its reason is shown below.
      let reason = result.error;
      // Not after a Stop sent meanwhile: the queue would start the words as a new run right after it.
      if (dispatch === "steer" && failure === "refused" && current?.capabilities.queue !== false && stops.current === stopsAtStart) {
        const queued = await dispatchAs("queue", messageId);
        if (queued.ok) {
          toast({ title: "Couldn't steer it in yet, so it's queued for after this reply" });
          return true;
        }
        if (sendFailure(queued) === "unknown") {
          toast({ type: "error", title: `Couldn't tell whether it reached the Bot (${queued.error}). Check the chat before you send it again.` });
          return false;
        }
        reason = queued.error;
      }
      // Never silent: the composer gives the text back, this says why (and its next send still starts fresh).
      if (fresh) armFresh(threadId);
      toast({ type: "error", title: `Couldn't ${dispatch === "queue" ? "queue" : "send"} it: ${reason}` });
      return false;
    },
    [environmentId, threadId, latestChat, isBot, botSlug, unsent, pickLanding, refusalOn, afterPick],
  );

  /**
   * Retry of a new message that failed: the same message again, never a copy. The same bubble goes
   * back to "sending", with the same message id and, unless T3 refused it, the same command id:
   * if T3 had taken the first try (an answer lost on the way, "unknown"), it replays that receipt
   * without a second run, re-uploading the images over the same files (their ids come from the
   * message id), and its copy of the message then replaces the bubble. T3 refuses a refused command
   * id for good, so after "refused" the command id is new. A second click while it runs is ignored.
   */
  const retryLocal = useCallback(
    (messageId: string) => {
      const failed = failedSends.current.get(messageId);
      if (failed === undefined || retrying.current.has(messageId) || !localRef.current.some((candidate) => candidate.messageId === messageId)) return;
      retrying.current.add(messageId);
      const commandId = failed.failure === "refused" ? newId() : failed.commandId;
      // While it is on its way the server may take it: a reload now never gives its words back unasked.
      const words = readUnsent(unsent).find((message) => message.messageId === messageId);
      if (words !== undefined) holdUnsent(unsent, { ...words, sure: false });
      const at = Date.now();
      startTransition(() => {
        setLocalMessages((current) => current.map((message) => (message.messageId === messageId ? { ...message, status: "sending", error: null } : message)));
        setSentAt(at);
      });
      const again = () =>
        runCommand(t3.thread.send, {
          environmentId,
          threadId,
          text: failed.text,
          messageId,
          commandId,
          dispatchMode: failed.dispatch,
          ...(failed.images.length > 0 ? { images: failed.images } : {}),
          ...(failed.files.length > 0 ? { files: failed.files } : {}),
          ...(failed.freshContext ? { freshContext: true } : {}),
        });
      const picking = pickLanding();
      void (picking === null ? again() : afterPick(picking).then((held) => (held === null ? again() : notSent(held))))
        .then((result) => {
          if (result.ok) {
            failedSends.current.delete(messageId);
            dropUnsent(unsent, [messageId]);
            return;
          }
          const failure = sendFailure(result) ?? "unknown";
          failedSends.current.set(messageId, { ...failed, commandId, failure });
          // Sure again only if no try may have reached it (an earlier lost answer still may have),
          // and only while its bubble shows (the server's copy may have replaced it meanwhile).
          if (words !== undefined && localRef.current.some((message) => message.messageId === messageId)) holdUnsent(unsent, { ...words, sure: words.sure && failure !== "unknown" });
          setLocalMessages((current) => current.map((message) => (message.messageId === messageId ? { ...message, status: "failed", error: result.error } : message)));
        })
        .finally(() => retrying.current.delete(messageId));
    },
    [environmentId, threadId, unsent, pickLanding, afterPick],
  );

  const stop = useCallback(async () => {
    const current = latestChat();
    if (!current?.activity.interruptibleRunId && !current?.activity.working) return null;
    stops.current += 1;
    const result = await runCommand(t3.thread.interrupt, { environmentId, threadId, runId: current?.activity.interruptibleRunId ?? null });
    return result.ok ? null : result.error;
  }, [environmentId, threadId, latestChat]);

  const respond = useCallback(
    async (requestId: string, decision: ApprovalDecision, tool: { readonly toolName: string | null; readonly connector: boolean }) => {
      // The user is answering it: no edit grant and no saved rule takes this card (approvalClaims.ts).
      claimForUserEverywhere(environmentId, threadId, requestId, launcherClaims());
      // The adapter refuses "Allow this session" unless the ledger says the card's run is the owner's or a routine's.
      const runId = latestChat()?.pending.approvals.find((approval) => approval.requestId === requestId)?.runId ?? null;
      // Where the card said an edit's file goes: the launcher allows it only while it still goes there.
      const place = heldEdits.place(requestId, threadRules.offers.get(requestId)?.leadsTo);
      const result = await runCommand(t3.thread.respondToApproval, { environmentId, threadId, requestId, decision, toolName: tool.toolName, connector: tool.connector, attended: attendedRun(runId), place });
      // A Deny a rule beat to the card suspends that rule ("Allowed by rule before your Deny").
      void threadRules.afterUserAnswer(requestId, decision);
      if (!result.ok) return result.error;
      if (result.value.outcome === "taken-back") return TAKEN_BACK;
      if (result.value.session === false) toast({ title: "Allowed once", description: "Later edits in this chat still ask." });
      return null;
    },
    [environmentId, threadId, threadRules.afterUserAnswer, threadRules.offers, heldEdits, attendedRun, latestChat],
  );

  /** "Always allow": the rule, and Allow once for the card; an edit's goes on as `respond`'s while a command runs. */
  const alwaysAllow = useCallback(
    (requestId: string) => threadRules.alwaysAllow(requestId, { place: heldEdits.place(requestId, threadRules.offers.get(requestId)?.leadsTo), allow: () => respond(requestId, "accept", { toolName: null, connector: false }) }),
    [threadRules.alwaysAllow, threadRules.offers, heldEdits, respond],
  );

  /**
   * Allow once (Send) with the owner's text edited in place: the edit goes to the launcher first,
   * bound to this call's exact arguments, and only then the Allow; the Bot's connectors adapter
   * sends the edited text through the same single call. A failed hand-off allows nothing (fail
   * closed); a failed Allow drops the edit again.
   */
  const respondEdited = useCallback(
    async (requestId: string, tool: { readonly toolName: string | null; readonly connector: boolean }, edit: { readonly tool: string; readonly input: Readonly<Record<string, unknown>>; readonly fields: Readonly<Record<string, string>> }): Promise<string | null> => {
      if (botSlug === null) return EDIT_NOT_SENT;
      const handed = await handOverDraftEdit(botSlug, edit);
      if (!handed.ok) return EDIT_NOT_SENT;
      const failure = await respond(requestId, "accept", tool);
      if (failure !== null) {
        void dropDraftEdit(botSlug, { tool: edit.tool, input: edit.input });
        return failure;
      }
      setOwnerEdits((current) => new Map(current).set(requestId, edit.fields));
      return null;
    },
    [botSlug, respond],
  );

  /**
   * Withdraws an edit the launcher may still hold for this exact call (a page that died between the
   * hand-off and the Allow): the next Send then goes as the card shows it (DecisionDock, a lost press).
   */
  const dropEdit = useCallback(
    (edit: { readonly tool: string; readonly input: Readonly<Record<string, unknown>> }) => {
      if (botSlug !== null) void dropDraftEdit(botSlug, edit);
    },
    [botSlug],
  );

  /**
   * "Edit" on a draft: decline it, then send the note (queued while the Bot is still replying, so
   * it finishes saying what happened first). The note's message id names the draft.
   */
  const editDraft = useCallback(
    async (requestId: string, toolName: string | null, text: string, options: SendOptions = {}): Promise<boolean> => {
      const mark = (on: boolean) =>
        setEditedRequests((current) => {
          const next = new Set(current);
          if (on) next.add(requestId);
          else next.delete(requestId);
          return next;
        });
      mark(true);
      const failure = await respond(requestId, "decline", { toolName, connector: true });
      if (failure) {
        mark(false);
        return false;
      }
      const sent = await send(text, { ...options, dispatch: latestChat()?.activity.working === true ? "queue" : "start", editOf: requestId });
      // Declined but the note never left: that is a discard after all.
      if (!sent) mark(false);
      return sent;
    },
    [respond, send, latestChat],
  );

  /**
   * "Deny and send" (T3 #21503, research 29 WP7): the owner, present, typed while only approvals
   * hold the turn. Every card `redirectPlan` names is declined through `respond` (the user's claim,
   * the adapter's gates, the saved rules' after-answer), one at a time, then the message steers into
   * the waiting turn. It only ever denies: never a card an edit grant would allow or has claimed
   * (then the message queues instead: the turn still waits on that card), never a question or a
   * secret request (those keep the queue). It stops, sending nothing more, when a Deny fails, the
   * draft changed, or a new card came in meanwhile. The launcher's away decliner (routines and
   * channel chats nobody watches, control/awayDecline.mjs) is a separate path.
   */
  const redirect = useCallback(
    async (text: string, options: RedirectOptions = {}): Promise<boolean> => {
      const { draftChanged, drafts, alternate: _alternate, ...sendOptions } = options;
      if (!text.trim() && !sendOptions.images?.length && !sendOptions.files?.length) return false;
      const current = latestChat();
      // A question waits too: a typed line is no answer to it, so the message queues behind it.
      if (current === null || current.pending.questions.length > 0) return send(text, { ...sendOptions, dispatch: "queue" });
      const plan = redirectPlan(current, heldGrant(current, editGrantRef.current.grantedAt), attendedRun, heldEdits.waits);
      // A grant in this tab or another already claimed it: it is being allowed, not ours to deny.
      const deny = plan.deny.filter((card) => !heldByGrant(environmentId, card.requestId));
      let held = plan.held || deny.length < plan.deny.length;
      if (deny.length === 0) return send(text, { ...sendOptions, dispatch: "queue" });
      const before = new Set(current.pending.approvals.map((approval) => approval.requestId));
      const questionsBefore = new Set(current.pending.questions.map((question) => question.requestId));
      const draftIds = deny.flatMap((card) => (drafts?.has(card.requestId) === true ? [card.requestId] : []));
      const markDrafts = (on: boolean) => {
        if (draftIds.length === 0) return;
        setEditedRequests((existing) => {
          const next = new Set(existing);
          for (const id of draftIds) if (on) next.add(id);
          else next.delete(id);
          return next;
        });
      };
      const notSent = (title: string) => {
        markDrafts(false);
        toast({ type: "error", title });
        return false;
      };
      markDrafts(true);
      for (const [index, card] of deny.entries()) {
        // Not before the first Deny: the field's clearing may not be on screen yet in this tick.
        if (index > 0 && draftChanged?.() === true) return notSent(REDIRECT_NOT_SENT.changed);
        // A grant (any tab) claimed it while an earlier card was denied: it is being allowed, so leave it.
        if (index > 0 && heldByGrant(environmentId, card.requestId)) {
          held = true;
          continue;
        }
        const failure = await respond(card.requestId, "decline", { toolName: null, connector: drafts?.has(card.requestId) === true });
        if (failure !== null) return notSent(/already being answered/iu.test(failure) ? REDIRECT_NOT_SENT.answering : REDIRECT_NOT_SENT.denyFailed);
      }
      if (draftChanged?.() === true) return notSent(REDIRECT_NOT_SENT.changed);
      const after = latestChat();
      // A steer now would cut a card nobody has seen yet off unanswered.
      if (after?.pending.approvals.some((approval) => approval.live && !before.has(approval.requestId)) === true) return notSent(REDIRECT_NOT_SENT.newCard);
      // So would a question the resumed turn asked meanwhile (an AskUserQuestion after the Deny).
      if (after?.pending.questions.some((question) => question.live && !questionsBefore.has(question.requestId)) === true) return notSent(REDIRECT_NOT_SENT.newQuestion);
      const steer = !held && after?.capabilities.steer === true && !REDIRECT_QUEUES_ON.has(after.model.instanceId);
      const dispatch = after?.activity.working !== true ? "start" : steer ? "steer" : "queue";
      // A denied draft: the message is its edit note (bot-kit draftEditMessageId), so every device
      // and every reload reads "Asked for changes", not a discard. The first draft when several.
      const editOf = draftIds[0];
      const sent = await send(text, { ...sendOptions, dispatch, ...(editOf === undefined ? {} : { editOf }) });
      if (!sent) markDrafts(false);
      return sent;
    },
    [environmentId, latestChat, send, respond, attendedRun, heldEdits],
  );

  // The dock's approvals a send would deny now (the composer's "Deny and redirect" hint): their
  // request ids, and how many (0: none).
  const redirectDenies = useMemo(() => redirectPlan(chat, heldGrant(chat, editGrant.state.grantedAt), attendedRun, heldEdits.waits).deny.map((entry) => entry.requestId), [chat, editGrant.state.grantedAt, attendedRun, heldEdits]);
  const redirectable = redirectDenies.length;

  const answer = useCallback(
    async (requestId: string, answers: ChatAnswers) => {
      setAnswersSentHere((current) => new Map(current).set(requestId, answers));
      const result = await runCommand(t3.thread.answerQuestion, { environmentId, threadId, requestId, answers });
      if (result.ok) return null;
      // Refused because it was answered already (another tab or device first): the card's line says
      // so with the answer used, not the server's refusal, whichever of the two reaches this tab first.
      return answeredAlready(result) || answeredInChat(latestChat()?.items ?? [], requestId) ? null : result.error;
    },
    [environmentId, threadId, latestChat],
  );

  const dismiss = useCallback(
    async (requestId: string) => {
      const result = await runCommand(t3.thread.dismissQuestion, { environmentId, threadId, requestId });
      return result.ok ? null : result.error;
    },
    [environmentId, threadId],
  );

  const answerSecret = useCallback(
    async (itemId: string, answer: { readonly type: "save"; readonly secret: string } | { readonly type: "decline" }) => {
      const result = await runCommand(t3.thread.answerSecret, { environmentId, threadId, itemId, answer });
      return result.ok ? null : result.error;
    },
    [environmentId, threadId],
  );

  const loadEarlier = useCallback(async () => {
    const result = await runCommand(t3.thread.loadEarlier, { environmentId, threadId });
    return result.ok ? result.value.outcome : "error";
  }, [environmentId, threadId]);

  /** A collapsed work group's steps ("N more steps", #26240): null once loaded, else why not. */
  const loadWork = useCallback(
    async (anchorId: string) => {
      const result = await runCommand(t3.thread.loadEarlier, { environmentId, threadId, workAnchorId: anchorId });
      if (!result.ok) return result.error;
      return result.value.outcome === "error" ? (result.value.message ?? "Couldn't load them") : null;
    },
    [environmentId, threadId],
  );

  const resumeQueue = useCallback(() => void runCommand(t3.thread.resumeQueue, { environmentId, threadId }), [environmentId, threadId]);
  const cancelQueued = useCallback((runId: string) => void runCommand(t3.thread.cancelQueued, { environmentId, threadId, runId }), [environmentId, threadId]);
  const steerQueued = useCallback(
    (queuedRunId: string) => {
      const targetRunId = latestChat()?.activity.activeRunId;
      if (!targetRunId) return;
      void runCommand(t3.thread.steerQueued, { environmentId, threadId, queuedRunId, targetRunId }).then((result) => {
        if (!result.ok) toast({ type: "error", title: `Couldn't send it now: ${result.error}` });
      });
    },
    [environmentId, threadId, latestChat],
  );
  const setModel = useCallback(
    async (model: ModelRef) => {
      // A Bot's thread may only move to an allowed instance (the adapter refuses the rest).
      const result = await runCommand(t3.thread.setModel, { environmentId, threadId, model, bot: isBot });
      return result.ok ? null : result.error;
    },
    [environmentId, threadId, isBot],
  );
  const setRuntimeMode = useCallback(
    async (runtimeMode: string) => {
      const result = await runCommand(t3.thread.setRuntimeMode, { environmentId, threadId, runtimeMode });
      return result.ok ? null : result.error;
    },
    [environmentId, threadId],
  );
  const toggleRun = useCallback((runId: string) => dispatchDisclosure({ type: "toggle", runId }), []);

  // Mark the thread read (roster unread state) when it opens, when a run settles while it is on
  // screen, and when the tab comes back; not on every streamed update.
  const latestRun = chat?.runs.at(-1);
  const settledKey = latestRun ? `${latestRun.id}:${latestRun.status}` : "none";
  const loaded = chat !== null;
  // visitedAt is the shell row's own time (T3 web does the same), never this browser's clock; the
  // row's completion time is a dependency so a run that settles here is covered once the shell
  // has it.
  const shellRow = useAtomValue(t3.thread.summaryAtom(environmentId, threadId));
  const shellCompletedAt = shellRow?.latestRunCompletedAt ?? null;
  // Not before the server's own mark has been read (a live shell): the chat's "New" line reads it as
  // this open's "when you last looked" (useUnreadLine.ts), and a mark sent from a cached shell could
  // come back in the live one and take the line away.
  const markKnown = useAtomValue(t3.thread.visitMarkAtom(environmentId, threadId)) !== undefined;
  useEffect(() => {
    if (!loaded || !markKnown) return;
    const visit = () => {
      const visitedAt = visitWatermark(appAtomRegistry.get(t3.thread.summaryAtom(environmentId, threadId)));
      if (visitedAt !== null && document.visibilityState === "visible") void runCommand(t3.thread.markVisited, { environmentId, threadId, visitedAt });
    };
    // In its own task: running a T3 command costs a frame's worth of time, and this effect runs
    // in the commit of the update that settled the run.
    const timer = window.setTimeout(visit, 0);
    document.addEventListener("visibilitychange", visit);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visit);
    };
  }, [loaded, markKnown, settledKey, shellCompletedAt, environmentId, threadId]);

  // Requests T3 left pending on a run that already ended: closed in T3 once (`leftOpen.ts`), from
  // live data only (a cached snapshot may be older than T3's own answer).
  const leftOpen = chat !== null && chat.sync.status === "live" ? leftOpenKey(chat.requests) : "";
  useEffect(() => {
    if (leftOpen === "") return;
    for (const requestId of leftOpen.split("\n")) {
      if (claimLeftOpen(environmentId, requestId)) void runCommand(t3.thread.closeLeftOpen, { environmentId, threadId, requestId });
    }
  }, [leftOpen, environmentId, threadId]);

  // The composer's history recall: the same array until a message is added (not per streamed token).
  /** Delete beside Retry: a new message that failed leaves the chat (it never reached T3, so nothing else holds it). */
  const discardLocal = useCallback((messageId: string) => {
    if (!failedSends.current.has(messageId) || retrying.current.has(messageId)) return;
    failedSends.current.delete(messageId);
    dropUnsent(unsent, [messageId]);
    setLocalMessages((current) => current.filter((message) => message.messageId !== messageId));
  }, [unsent]);

  const userTextsRef = useRef<ReadonlyArray<string>>([]);
  const userTexts = useMemo(() => {
    const next = (chat?.items ?? []).flatMap((item) => (item.kind === "user" && !item.scheduledTaskId && item.createdBy !== "agent" ? [stripBudgetLine(item.text)] : []));
    const previous = userTextsRef.current;
    if (next.length === previous.length && next.every((text, index) => text === previous[index])) return previous;
    userTextsRef.current = next;
    return next;
  }, [chat?.items]);

  return {
    chat: chat as ThreadChatView | null,
    rows,
    running,
    canSteer,
    sentAt: localMessages.some((message) => message.status === "sending") ? sentAt : null,
    /** Ids of the messages sent from this tab (one Set for the chat's life; read, never rendered). */
    sentHere: sentHere.current as ReadonlySet<string>,
    fullFetch,
    retryFullInput,
    userTexts,
    send,
    retryLocal,
    discardLocal,
    stop,
    respond,
    respondEdited,
    dropEdit,
    editDraft,
    redirect,
    redirectable,
    redirectDenies,
    answer,
    dismiss,
    answerSecret,
    loadEarlier,
    loadWork,
    resumeQueue,
    cancelQueued,
    steerQueued,
    setModel,
    setRuntimeMode,
    toggleRun,
    /** Routine titles by id (the queue tray names a routine's queued fire). */
    routineTitles,
    /** Whether the chat's edits are allowed for this session (the launcher keeps it), and its Revoke (RC3-08). */
    editsAllowed: editGrant.state.grantedAt !== null,
    revokeEditGrant: editGrant.revoke,
    /** What an edit's card says of an Allow that waits for a command to end, or didn't go through. */
    held: heldEdits,
    /** Saved rules for this chat: offers per open card, Always allow, rules a lost Deny suspended. */
    ruleOffers: threadRules.offers,
    alwaysAllow,
    rulesSuspendedByDeny: threadRules.suspendedByDeny,
    revokeRule: threadRules.revokeRule,
    resumeRule: threadRules.resumeRule,
    /** Start fresh is armed here (the next message starts a new conversation), and its Undo. */
    freshArmed,
    undoFresh,
  };
}

export type ChatController = ReturnType<typeof useChat>;
