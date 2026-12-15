/**
 * The chat for one thread: header, feed, queue tray and composer, over the adapter's chat read
 * model. Rendered by `/bots/:slug` (a Bot's home thread), `/bots/:slug/chats/:thread` (one of its
 * side chats, docs/hld/side-chats.md) and `/threads/:env/:thread`.
 */
import { useAtomValue } from "@effect/atom-react";
import { chatPathSegment, handoffChatLinks, introCutOff } from "@open-bots/bot-kit/bots";
import { plainSnippet } from "@open-bots/bot-kit/search";
import { chatSafetyLine, composerTurn, decisionAnnouncement, decisionLabel, draftChangedSince, draftDeliveries, heldArrivals, helperInDock, knownDestinationCheck, levelMayAnswer, quotedMessageKey, redirectsSend, shortBotName, splitDecisions, splitQuote, TIDY_UP_COMMAND, withCardsHeld, withUnreachablePending, type BotFeedRow } from "@open-bots/bot-kit/chat";
import { splitFileTrailers } from "@open-bots/bot-kit/files";
import type { PermissionLevel } from "@open-bots/bot-kit/permissions";
import { grantAccount } from "@open-bots/bot-kit/connectors";
import { RECOMMENDED_BOT_MODEL, modelUnavailableHere, modelsRanInChat, restrictBotsModels, switchTargetModel } from "@open-bots/bot-kit/prefs";
import { handoffTapsOwedIn } from "@open-bots/bot-kit/handoffs";
import { codexBotBlocker } from "@open-bots/bot-kit/readiness";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { BOTS_PROVIDER_INSTANCE_ID, CODEX_BOTS_INSTANCE_ID, FAKE_PROVIDER_INSTANCE_ID, RUNTIME_MODES, type EnvironmentId, type ProjectId, type ThreadId } from "@open-bots/t3-adapter";
import { useNavigate } from "@tanstack/react-router";
import { ArchiveRestoreIcon, PencilIcon, ShieldAlertIcon, ShieldCheckIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";

import { useInBackground } from "../../app/shell/BackgroundChat";
import { useShell } from "../../app/shell/ShellContext";
import { toast } from "~/lib/toast";
import { t3 } from "../../connection/client";
import { appAtomRegistry } from "../../lib/atomRegistry";
import { useConnectionStatus, useServerInfo } from "../../connection/hooks";
import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { decodeBotFallback, fallbackTryAgainIds } from "@open-bots/bot-kit/fallback";
import { archiveBotChat, botModelProblem, botProviderProblem, modelOf, rememberSentDestinations, startBotChat, switchBotModel, canTidyUp, tidyUpUnavailable, titleChatFromFirstMessage, useBotChats, useBotDirectory, useBotRecord } from "../../lib/bots";
import { uploadToInbox } from "../../lib/files";
import { usePrefs } from "../../lib/prefs";
import { useBotAccess, useBotConnectorCatalog, useBotConnectors, useConnectorCatalog } from "../../lib/connectors";
import { useLimitFeedEvents } from "../../lib/limits";
import { ChatAnnouncer } from "./ChatAnnouncer";
import { chatStatus } from "./chatStatus";
import { ChatHeader } from "./ChatHeader";
import { Composer, type ComposerHandle, type ModelChoice } from "./Composer";
import { ChatKeyGuard } from "./ChatKeyGuard";
import { draftKey, giveBackToDraft, requestComposerFocus } from "./composerDraft";
import { startFreshChat } from "./startFresh";
import { CardLinkNotice, useCardLink } from "./CardLink";
import { useMessageLink } from "./MessageLink";
import { DecisionDock } from "./DecisionDock";
import { HelperDock, HelpersChip, useHelpers } from "./Helpers";
import { Feed, type DraftDestinationContext, type FeedActions, type FeedHandle } from "./Feed";
import { useUnreadLine } from "./useUnreadLine";
import { useHandoffBots } from "./handoffBots";
import { handoffCardView, useHandoffContext } from "./handoffChat";
import { useBotHandoffs } from "../../lib/handoffs";
import { useChannelFeed } from "../channels/channelChat";
import { channelChatNote } from "../channels/copy";
import { useBotRules } from "../../lib/savedRules";
import { renderedText, type MessageActions } from "./MessageRows";
import { scrollToMessage } from "../../lib/cards";
import { messagePath } from "../../lib/messageLink";
import type { ProposalContext } from "./ProposalRow";
import { useAppChat } from "./appChat";
import { FindBar } from "./find/FindBar";
import { useFirstRun } from "./FirstRun";
import { offerAnchors, placeEachOffer, type OfferAnchor } from "./offerPlace";
import { offerHeldBy } from "./offerQueue";
import { usePrimaryOffer } from "./PrimaryOffer";
import { newestRunHoldsOffer } from "./primaryOfferPlan";
import { useStarterOffer } from "./StarterOffer";
import { useChatFind } from "./find/useChatFind";
import { IntroRestart, type IntroFailure } from "./IntroRestart";
import { ModelBlockedCard, type ModelSwitchAction } from "./ModelSwitch";
import { ProviderNotAllowed } from "./ProviderNotAllowed";
import { QueueTray, queueHeldAfter } from "./QueueTray";
import { STATUS_BANNER, STATUS_ICON, StatusSlot, type StatusEntry } from "./StatusSlot";
import { SafetyLineControl } from "./SafetyLine";
import type { ChatIdentity } from "./useBot";
import { useProvenModels } from "../account/usePlan";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { useComputerUnreachable } from "../connection/health";
import { useRunContext } from "../onboarding/useReadiness";
import { useChat, type ChatController } from "./useChat";
import { ContextRing } from "./ContextRing";
import { armFresh } from "./freshArms";
import { useBotPermissionLevel } from "../../lib/permissions";
import { useComposerExtras } from "./composerExtras";

function useDelayed(flag: boolean, ms: number): boolean {
  const [value, setValue] = useState(false);
  useEffect(() => {
    if (!flag) {
      setValue(false);
      return;
    }
    const id = window.setTimeout(() => setValue(true), ms);
    return () => window.clearTimeout(id);
  }, [flag, ms]);
  return value;
}


/**
 * A Bot's draft cards are judged against its grant's accounts (Executor's catalog labels) and
 * where it sent before (BotState `knownDestinations`); a Send that went through is remembered.
 * Null outside a Bot's home chat.
 */
const NO_IDS: ReadonlyArray<string> = [];
/** What every send path of a chat whose model can't run here gets (QA-2 B3): nothing sent. */
const refuseSend = async (): Promise<boolean> => false;
const NO_OFFER_ROWS: ReadonlyArray<BotFeedRow> = [];
const NO_ANCHORS: ReadonlyMap<string, OfferAnchor> = new Map();

/** A turn under way (not one still queued behind it): an offer keeps the rest of it before itself. */
const UNDER_WAY_RUN: ReadonlySet<string> = new Set(["starting", "running", "waiting"]);

/** A queued message's Resume or Send now while the chat's model can't run here (QA-2 B3 review): it stays queued. */
const refuseQueued = () => toast({ type: "error", title: "Not sent: switch to a model that works here first. It stays queued." });
function useDraftDestinations(slug: string | null, accepted: RefObject<Map<string, ReadonlyArray<string>>>): DraftDestinationContext | null {
  const connectors = useBotConnectors(slug);
  const catalog = useConnectorCatalog();
  const directory = useBotDirectory();
  const state = slug === null ? null : (directory.records.find((record) => record.slug === slug)?.state ?? null);
  const allowlist = "value" in connectors ? (connectors.value?.allowlist ?? null) : null;
  const apps = "value" in catalog ? (catalog.value?.apps ?? null) : null;
  // No stored state: nothing says where it sent before (every destination counts as new).
  const ids = state === null ? null : (state.knownDestinations ?? NO_IDS);
  const salt = directory.destinationSalt;
  return useMemo(() => {
    if (slug === null) return null;
    return {
      accountFor: (appSlug: string) => grantAccount(allowlist, apps, appSlug),
      known: knownDestinationCheck(ids, salt),
      onAccepted: (requestId: string, keys: ReadonlyArray<string>) => void accepted.current.set(requestId, keys),
    };
  }, [slug, allowlist, apps, ids, salt, accepted]);
}

type PendingFeedRow = Extract<BotFeedRow, { kind: "pending" }>;
type SelfAnswerCard = Extract<BotFeedRow, { kind: "approval" | "draft" }>;
const NO_HELD: { readonly held: ReadonlySet<string>; readonly pending: PendingFeedRow | null } = { held: new Set(), pending: null };

/**
 * Cards that arrive while the chat is open and that the Bot's permission level may answer by
 * itself, held out of sight up to SELF_ANSWER_GRACE_MS (bot-kit selfAnswer.ts), with the run's
 * working line to keep meanwhile. A card already open when the chat opens shows at once. A fake
 * agent's card is read by the words that started its run, as the launcher reads it.
 */
function useSelfAnsweredHold(rows: ReadonlyArray<BotFeedRow>, chat: ChatController["chat"], level: PermissionLevel | null): typeof NO_HELD {
  const arrivedAt = useRef(new Map<string, number>());
  const known = useRef<ReadonlySet<string> | null>(null);
  const lastPending = useRef<PendingFeedRow | null>(null);
  const [, setTick] = useState(0);
  const live = chat !== null && chat.sync.status === "live";
  const cards = rows.filter((row): row is SelfAnswerCard => (row.kind === "approval" || row.kind === "draft") && row.ended === null && row.approval.live);
  if (!live) known.current = null;
  else if (known.current === null) known.current = new Set(cards.map((card) => card.key));
  else for (const card of cards) if (!known.current.has(card.key) && !arrivedAt.current.has(card.key)) arrivedAt.current.set(card.key, performance.now());
  const fake = chat?.model.instanceId === FAKE_PROVIDER_INSTANCE_ID;
  const wordsOf = (card: SelfAnswerCard) => (fake ? (chat?.items.findLast((item): item is Extract<typeof item, { kind: "user" }> => item.kind === "user" && item.runId === card.approval.runId)?.text ?? "") : null);
  const may = cards.filter((card) => levelMayAnswer(card, level, wordsOf(card))).map((card) => card.key);
  const { held, nextAt } = heldArrivals(may, arrivedAt.current, performance.now());
  const pendingNow = rows.findLast((row): row is PendingFeedRow => row.kind === "pending") ?? null;
  useLayoutEffect(() => {
    if (pendingNow !== null) lastPending.current = pendingNow;
  });
  useEffect(() => {
    if (nextAt === null) return;
    const timer = window.setTimeout(() => setTick((tick) => tick + 1), Math.max(0, nextAt - performance.now()));
    return () => window.clearTimeout(timer);
  }, [nextAt]);
  const heldKey = [...held].join("\n");
  const runOf = cards.find((card) => held.has(card.key))?.approval.runId ?? null;
  const pending = lastPending.current !== null && lastPending.current.runId === runOf ? lastPending.current : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (held.size === 0 ? NO_HELD : { held, pending }), [heldKey, pending]);
}

/**
 * Remembers where this browser's accepted drafts went once their calls went through, never a
 * failed one (a 404'd channel isn't "sent before"). A reload in between forgets the pending
 * ones: the next draft there just asks again.
 */
function useRememberDelivered(slug: string | null, rows: ReadonlyArray<BotFeedRow>, accepted: RefObject<Map<string, ReadonlyArray<string>>>): void {
  const salt = useBotDirectory().destinationSalt;
  useEffect(() => {
    if (slug === null || accepted.current.size === 0) return;
    for (const [requestId, succeeded] of draftDeliveries(rows)) {
      const keys = accepted.current.get(requestId);
      if (keys === undefined || succeeded === null) continue;
      accepted.current.delete(requestId);
      if (succeeded) void rememberSentDestinations(slug, keys, salt);
    }
  }, [slug, rows, accepted, salt]);
}


/**
 * What the Bot is doing, as a word in a fixed slot (T3's P3): "Working" or "Needs you", nothing at
 * rest (simplify-v04 change 2: no "Idle", and no Computer link while Bots have no computer). The
 * phone header leaves it out: the pending row and the cards say it there.
 */
export function ChatView(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly bot: ChatIdentity;
  /** Bot home threads always run Supervised and keep their provider instance. */
  readonly isBot: boolean;
  /** The Bot's slug (its home chat): connector cards then follow its rules manifest (`~/lib/connectors`). */
  readonly botSlug?: string | null;
  /**
   * One of the Bot's side chats (not its home chat): its name, whether it is archived, and whether
   * a routine made it (a run in a fresh chat: it keeps the routine's name).
   */
  readonly sideChat?: { readonly title: string; readonly archived: boolean; readonly routine?: boolean; readonly handoff?: boolean } | null;
}) {
  const { environmentId, threadId, bot } = props;
  const shell = useShell();
  const phone = shell.mode === "phone";
  const connectorCatalog = useBotConnectorCatalog(props.botSlug ?? null);
  // "Can access", on a Bot's home chat (a raw thread has no grant of its own).
  const access = useBotAccess(props.isBot ? (props.botSlug ?? null) : null);
  const navigate = useNavigate();
  const settingsSlug = props.isBot ? (props.botSlug ?? null) : null;
  // Saved rules answer cards for it: the safety line counts them (design review of M1).
  const botRules = useBotRules(props.isBot ? (props.botSlug ?? null) : null);
  const activeRules = botRules.view?.status === "ok" ? botRules.view.rules.filter((rule) => rule.suspended === null).length : 0;
  const draftSlug = props.isBot ? (props.botSlug ?? null) : null;
  const acceptedDrafts = useRef(new Map<string, ReadonlyArray<string>>());
  const drafts = useDraftDestinations(draftSlug, acceptedDrafts);
  // The launcher's automatic-work pauses and the 80% plan warning, as chips (`~/lib/limits`).
  const extraEvents = useLimitFeedEvents(environmentId, props.botSlug ?? null);
  // What stops Bot sessions now (the sandbox missing…): a failed run says so (QA-045).
  // …and when the server last started: requests it closed just before were cut off by it (B13).
  const { runBlocker, codexRunBlocker: codexBlocker, codexInfo, serverStartedAt } = useRunContext();
  // A Codex Bot: its own folder's plants first (bot-kit codexBotBlocker), then codex-bots as a whole.
  const slugOfBot = props.botSlug ?? null;
  const codexFolder = slugOfBot === null ? null : (codexInfo?.codexConfigInFolder.find((entry) => entry.folder.split("/").at(-1) === slugOfBot)?.folder ?? null);
  const codexRunBlocker = (props.isBot ? codexBotBlocker(codexInfo, codexFolder) : null) ?? codexBlocker;
  // The home chat shows a chip for each routine run in a fresh chat (docs/hld/side-chats.md).
  const sideChat = props.sideChat ?? null;
  // Archived ones too: a closed handoff's chat is archived, and its chip stays (Fable side chats change 3).
  const botChats = useBotChats(props.isBot && sideChat === null ? slugOfBot : null, { archived: true });
  // Handoffs (docs/hld/handoffs-rooms.md): the launcher's ledger for this Bot, the only source of who spoke.
  const handoffLedger = useBotHandoffs(props.isBot ? slugOfBot : null);
  // …and a chip for each handoff (or answer) that ran in a chat of its own (as built: every delivery does).
  const onHome = botChats.home !== null && botChats.home.threadId === threadId;
  const handoffLinks = useMemo(() => (onHome && slugOfBot !== null ? handoffChatLinks(handoffLedger.records, slugOfBot, [...botChats.chats, ...botChats.archived]) : []), [onHome, slugOfBot, handoffLedger.records, botChats.chats, botChats.archived]);
  const chatLinks = useMemo(() => (onHome ? (handoffLinks.length === 0 ? botChats.links : [...botChats.links, ...handoffLinks].toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) : undefined), [onHome, botChats.links, handoffLinks]);
  const handoffBots = useHandoffBots();
  // Keyed by the names alone: the directory's records change with every Bot's activity, and a new
  // function here would make the feed derive every row again on each streamed word.
  const handoffNames = handoffBots.bots.map((entry) => `${entry.botId}\u0000${entry.name}`).join("\u0001");
  const handoffIdentityOf = useRef(handoffBots.identityOf);
  handoffIdentityOf.current = handoffBots.identityOf;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handoffNameOf = useCallback((botId: string) => handoffIdentityOf.current(botId).name, [handoffNames]);
  const handoffOption = useMemo(() => (props.isBot && slugOfBot !== null ? { ledger: handoffLedger, nameOf: handoffNameOf } : null), [props.isBot, slugOfBot, handoffLedger, handoffNameOf]);
  const ruleOfferInstances = launcherInfo(useLauncher())?.devRuleOfferInstances;
  // A Bot's Slack chat (docs/hld/channels.md §5.2): the owner's own words, "via Slack", from the launcher.
  const channel = useChannelFeed(props.isBot ? slugOfBot : null, threadId, handoffLedger.chats);
  const { record: botRecord } = useBotRecord(props.isBot ? (props.botSlug ?? "") : "");
  // The fallback the owner picked (docs/design/fallback.md): its failure card waits while the switch is due.
  const botFallback = useMemo(() => (botRecord?.state?.fallback === undefined ? null : decodeBotFallback(botRecord.state.fallback)), [botRecord?.state?.fallback]);
  // A failed message's words an earlier page held (a reload) come back to this chat's field.
  const composer = useRef<ComposerHandle>(null);
  const giveBack = useCallback((text: string) => (composer.current ? composer.current.giveBack(text) : giveBackToDraft(draftKey(environmentId, threadId), text)), [environmentId, threadId]);
  const controller = useChat(environmentId, threadId, { giveBack, connectorCatalog, ...(ruleOfferInstances ? { ruleOfferInstances } : {}), isBot: props.isBot, runBlocker, codexRunBlocker, botSlug: slugOfBot, serverStartedAt, extraEvents, ...(chatLinks ? { chatLinks } : {}), handoffs: handoffOption, channel, fallback: botFallback });
  const { chat, rows: chatRows, running } = controller;
  const level = useBotPermissionLevel(props.isBot ? slugOfBot : null);
  // A card the Bot's level answers by itself waits out of sight a moment (bot-kit selfAnswer.ts):
  // the launcher allows it before the dock would flash it.
  const heldCards = useSelfAnsweredHold(chatRows, chat, level);
  const rows = useMemo(() => withCardsHeld(chatRows, heldCards.held, heldCards.pending), [chatRows, heldCards]);
  useRememberDelivered(draftSlug, rows, acceptedDrafts);
  // A push that opened this chat at a card: jump to it, or say why it isn't open any more.
  const cardLink = useCardLink(chat);
  // ⌘F, and a message search result opened here (find/intent.ts).
  const feedHandle = useRef<FeedHandle | null>(null);
  const find = useChatFind({ threadId, rows, history: chat?.history ?? null, feed: feedHandle });
  // A link to one message (`#message=<id>`, lib/messageLink): jump there, loading older pages if needed.
  // Only on this chat's own address (a Bot panel link to a side chat must not be taken by the chat on screen).
  const onSideChat = sideChat !== null;
  const messageLinkOwn = useMemo(() => (props.isBot && slugOfBot !== null ? { slug: slugOfBot, threadId: onSideChat ? threadId : null } : null), [props.isBot, slugOfBot, onSideChat, threadId]);
  const messageLink = useMessageLink({ chat, rows, feed: feedHandle, own: messageLinkOwn });
  const connection = useConnectionStatus();
  // The coarse status or the server's health says the computer can't be reached (qa-2 b-13; the
  // sidebar and Tasks use the same test): then no clock counts, no Stop.
  const unreachable = useComputerUnreachable();
  // A Stop needs the computer: while it can't be reached the Bot isn't shown at work here.
  const working = running && !unreachable;
  const info = useServerInfo(environmentId);
  const summary = useAtomValue(t3.thread.summaryAtom(environmentId, threadId));
  const [editing, setEditing] = useState<{ readonly requestId: string; readonly toolName: string | null; readonly label: string } | null>(null);
  const composerBox = useRef<HTMLDivElement>(null);
  const [composerHeight, setComposerHeight] = useState(120);
  const [fieldGrowth, setFieldGrowth] = useState(0);

  // Bot threads ask before acting, whatever moved them (plan-gate decision 3).
  const runtimeMode = chat?.runtimeMode ?? summary?.runtimeMode ?? RUNTIME_MODES.supervised;
  const chatRuntimeMode = chat?.runtimeMode ?? null;
  const enforceSupervised = controller.setRuntimeMode;
  useEffect(() => {
    if (props.isBot && chatRuntimeMode !== null && chatRuntimeMode !== RUNTIME_MODES.supervised) void enforceSupervised(RUNTIME_MODES.supervised);
  }, [props.isBot, chatRuntimeMode, enforceSupervised]);

  // The composer's real height before the first paint (the 120 above is a guess): otherwise the
  // transcript is laid out for the guess and jumps (72px on a Bot switch) when the observer reports.
  // The composer box mounts with the loaded chat, so it is read again once it is there.
  const composerMounted = chat !== null;
  useLayoutEffect(() => {
    const element = composerBox.current;
    if (element) setComposerHeight(Math.round(element.getBoundingClientRect().height));
  }, [composerMounted]);
  useEffect(() => {
    const element = composerBox.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const height = Math.round(entry.contentRect.height);
      // In this frame, before it paints: a card docking or folding and the transcript making room
      // for it move together (a later render left the card over the chat for a frame and started
      // the chat's glide a frame behind the card's own).
      flushSync(() => {
        setComposerHeight(height);
        // The composer's own field lines beyond the first (ComposerHandle.fieldGrowth, Composer.tsx).
        setFieldGrowth((composer.current as { readonly fieldGrowth?: () => number } | null)?.fieldGrowth?.() ?? 0);
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Entrances (queue tray, chips, the Stop glyph) wait until the chat has rendered loaded:
  // whatever is there when it opens just appears (`in-data-[chat-ready]:`).
  const loaded = chat !== null;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (loaded) setReady(true);
  }, [loaded]);

  // ⌘. stops the run from anywhere in the chat (AGENTS.md reserves it for chat); not from the
  // Settings modal over it (T3's background thread: its shortcuts stand down).
  const stop = controller.stop;
  const background = useInBackground();
  useEffect(() => {
    if (background) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "." && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && working) {
        event.preventDefault();
        void stop();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [working, stop, background]);

  // A handoff or an answer waiting on the owner's tap needs you too; its card is in the home chat.
  const handoffTaps = props.isBot && slugOfBot !== null && sideChat === null ? handoffTapsOwedIn(handoffLedger.records, slugOfBot) : 0;
  const pendingCards = (chat?.pending.approvals.length ?? 0) - heldCards.held.size + (chat?.pending.questions.length ?? 0) + rows.filter((row) => row.kind === "secret").length + handoffTaps;
  const offline = connection.status === "offline" || connection.status === "error";
  const syncing = useDelayed(!offline && (chat === null || chat.sync.status === "cached" || chat.sync.status === "synchronizing") && connection.status !== "none", 400);
  // A fast load never flashes the spinner.
  const showLoading = useDelayed(chat === null, 300);
  const status = chatStatus({ offline: unreachable, pendingCards, running });


  // Model chip: the thread's provider instance and its models (on the bots instance, only those that
  // resolve on this host: any other would silently run Claude's default, RC-03).
  const hostModels = launcherInfo(useLauncher())?.models ?? null;
  const listed = info?.providers.find((candidate) => candidate.instanceId === chat?.model.instanceId) ?? null;
  const provider = useMemo(() => (listed === null ? null : (restrictBotsModels([listed], BOTS_PROVIDER_INSTANCE_ID, hostModels)[0] ?? null)), [listed, hostModels]);
  const modelSlug = chat?.model.model ?? summary?.model.model ?? "";
  const modelName = provider?.models.find((model) => model.slug === modelSlug)?.name ?? modelSlug;
  // QA-2 B3: where the host's models are restricted, a model outside them never fails (Claude
  // quietly runs its own default instead): such a chat sends nothing until it moves to one that runs.
  const modelBlocked = chat !== null && modelUnavailableHere({ instanceId: chat.model.instanceId, model: modelSlug }, BOTS_PROVIDER_INSTANCE_ID, hostModels);
  const blockedName = listed?.models.find((entry) => entry.slug === modelSlug)?.name ?? modelSlug;
  const model = useMemo(
    () => ({
      label: modelName === "default" ? (provider?.displayName ?? "Default") : modelName || "Model",
      provider: provider?.displayName ?? chat?.model.instanceId ?? null,
      current: `${chat?.model.instanceId ?? ""}/${modelSlug}`,
      choices: (provider?.models ?? []).map((entry): ModelChoice => ({ instanceId: provider!.instanceId, slug: entry.slug, name: entry.name })),
    }),
    [provider, modelName, modelSlug, chat?.model.instanceId],
  );

  // Stable for the whole view (the controller object is new every render; refs keep the latest).
  // Written after commit, not during render: the React Compiler then memoizes this component's
  // elements, so a streamed frame re-creates only what changed.
  const sendRef = useRef(controller.send);
  const userTextsRef = useRef(controller.userTexts);
  // Try again on a failure the fallback may answer sends with the switch's own ids: one message, whichever comes first.
  const tryAgainIdsRef = useRef<ReturnType<typeof fallbackTryAgainIds>>(null);
  const latestUserTexts = controller.userTexts;
  const latestSend = modelBlocked ? refuseSend : controller.send;
  const latestTryAgainIds = chat === null ? null : fallbackTryAgainIds(chat, botFallback);
  useLayoutEffect(() => {
    sendRef.current = latestSend;
    userTextsRef.current = latestUserTexts;
    tryAgainIdsRef.current = latestTryAgainIds;
  }, [latestSend, latestUserTexts, latestTryAgainIds]);
  const actions: FeedActions = useMemo(
    () => ({
      onEditDraft: (row: Extract<BotFeedRow, { kind: "draft" }>) => {
        const to = row.draft.to ? ` to ${row.draft.to.replace(/\s*<[^>]+>/g, "")}` : "";
        setEditing({ requestId: row.approval.requestId, toolName: row.toolName, label: `Changes to the ${row.draft.kind === "message" ? "post" : row.draft.kind === "email" ? "email" : "draft"}${to}` });
        composer.current?.focus();
      },
      onRetryRun: () => {
        const last = userTextsRef.current.at(-1);
        const ids = tryAgainIdsRef.current;
        if (last) void sendRef.current(last, ids === null ? {} : { ids });
      },
    }),
    [],
  );

  // A new side chat takes its title from its first message once it went (docs/hld/side-chats.md):
  // what it is called now, and whether anything came before (unknown until the chat loaded: yes).
  const firstTitle = useRef<{ readonly title: string; readonly routine: boolean; readonly handoff: boolean; readonly hadMessages: boolean } | null>(null);
  const titleTried = useRef(false);
  const sideTitle = sideChat?.title ?? null;
  const sideRoutine = sideChat?.routine === true;
  const sideHandoff = sideChat?.handoff === true;
  // Whose words this handoff chat holds, from the ledger: "Research Analyst's request is in this chat…" (design r2).
  const channelSurface = channel && channel.unconfirmed !== true ? channel.surface : null;
  const handoffNote = useMemo(() => {
    // The Bot's Slack chat: the owner's own words, from their DM (not another Bot's).
    if (channelSurface !== null) return channelChatNote(channelSurface);
    if (!sideHandoff || slugOfBot === null) return null;
    const handed = handoffLedger.records.find((record) => record.target.botId === slugOfBot && record.delivery?.threadId === threadId);
    const answered = handoffLedger.records.find((record) => record.source.botId === slugOfBot && record.answer?.delivery?.threadId === threadId);
    const words = handed ? `${handoffNameOf(handed.source.botId)}'s request is in this chat` : answered ? `${handoffNameOf(answered.target.botId)}'s answer is in this chat` : "Another Bot's words are in this chat";
    return `${words}, so ${bot.name} asks before each step.`;
  }, [channelSurface, sideHandoff, slugOfBot, handoffLedger.records, threadId, handoffNameOf, bot.name]);
  const hadMessages = chat === null || chat.history.hasMore || (summary?.latestUserMessageAt ?? null) !== null || chat.items.some((item) => item.kind === "user");
  useLayoutEffect(() => {
    firstTitle.current = sideTitle === null ? null : { title: sideTitle, routine: sideRoutine, handoff: sideHandoff, hadMessages };
  }, [sideTitle, sideRoutine, sideHandoff, hadMessages]);

  // OpenBot's first run ends when the owner writes to it (set once the script's hook is below).
  const endFirstRun = useRef<() => void>(() => undefined);
  // The composer is memoized: its callbacks and `above` keep their identity across streamed frames.
  const { editDraft, redirect, send, setModel, setRuntimeMode, cancelQueued, resumeQueue, steerQueued, routineTitles, editGrant, revokeEditGrant, rulesSuspendedByDeny, revokeRule, resumeRule } = controller;
  const onSend = useCallback(
    async (text: string, options: { readonly alternate: boolean; readonly images: ReadonlyArray<{ name: string; mimeType: string; sizeBytes: number; dataUrl: string }> }) => {
      if (modelBlocked) return false;
      if (editing) {
        // "Edit" = say what to change: the draft is declined and the Bot gets your note.
        const sent = await editDraft(editing.requestId, editing.toolName, text, options);
        if (sent) setEditing(null);
        return sent;
      }
      const side = firstTitle.current;
      // Once per view: a second message sent before the server shows the first is never the first.
      const first = side !== null && !side.hadMessages && !titleTried.current;
      if (first) titleTried.current = true;
      // Only approvals hold the turn: Enter denies them and steers the message in ("Deny and send",
      // research 29 WP7); ⌘↵ queues it behind them as before. A draft changed meanwhile sends nothing.
      const redirecting = redirectingRef.current && runningRef.current && !options.alternate;
      // Otherwise, while a card waits, a message queues: a steer would restart the turn and close the
      // card with nobody's answer. So the Bot reads it once the card is answered (a "no" typed here is no Deny).
      const waiting = !redirecting && waitingCards.current > 0 && runningRef.current;
      const sent = redirecting
        ? await redirect(text, { ...options, drafts: dockDrafts.current, draftChanged: () => draftChangedSince(composer.current?.getText() ?? "", text) })
        : await send(text, waiting ? { ...options, dispatch: "queue" } : options);
      if (sent) endFirstRun.current();
      if (sent && waiting) setSentWhileWaiting(true);
      // A command ("/script {…}") names nothing: the chat keeps its name (FLOW-WALK A20).
      if (first && sent && slugOfBot !== null && !text.trimStart().startsWith("/")) void titleChatFromFirstMessage(slugOfBot, { threadId, ...side, text });
      if (first && !sent) titleTried.current = false;
      return sent;
    },
    [editDraft, redirect, send, editing, modelBlocked, slugOfBot, threadId],
  );
  const onStop = useCallback(() => void stop(), [stop]);
  // A Bot's chat takes any file into its inbox/ (docs/hld/files.md), with this browser paired to the launcher.
  const pairedControl = useLauncherControl(environmentId);
  const uploadFile = useMemo(() => (draftSlug !== null && pairedControl !== null ? (file: File) => uploadToInbox(draftSlug, file) : undefined), [draftSlug, pairedControl]);
  const onRuntimeMode = useCallback((mode: string) => void setRuntimeMode(mode), [setRuntimeMode]);
  const onModel = useCallback((choice: ModelChoice) => void setModel({ instanceId: choice.instanceId, model: choice.slug }), [setModel]);

  const queue = chat?.queue;
  // A Bot on an instance Bots may not use (any but claude-bots, codex-bots and, in dev, the fake agent): no sends. The
  // thread's model is what runs; its BotState's says where it was put (either one counts).
  const threadInstance = chat?.model.instanceId ?? summary?.model.instanceId ?? null;
  const stateInstance = botRecord ? (modelOf(botRecord)?.instanceId ?? null) : null;
  const botInstance = botProviderProblem(threadInstance) !== null ? threadInstance : botProviderProblem(stateInstance) !== null ? stateInstance : threadInstance;
  const providerProblem = props.isBot ? botProviderProblem(botInstance) : null;
  const providers = info?.providers;

  // Message actions (research 18 item 10): a quote waits above the composer until it is sent.
  const [quote, setQuote] = useState<{ readonly text: string; readonly author: string | null } | null>(null);
  const clearQuote = useCallback(() => setQuote(null), []);
  const rowsRef = useRef(rows);
  const quoteRef = useRef(quote);
  const runningRef = useRef(running);
  useLayoutEffect(() => {
    rowsRef.current = rows;
    quoteRef.current = quote;
    runningRef.current = running;
  }, [rows, quote, running]);
  // One Send again at a time: a second click while the first is on its way does nothing.
  const sendingAgain = useRef(false);
  const canSendNow = !offline && chat !== null && providerProblem === null && !modelBlocked;
  const botName = bot.name;
  const voiceName = props.isBot ? (botRecord?.state?.voice?.name ?? null) : null;
  const voiceLang = botRecord?.state?.voice?.lang ?? "";
  const botVoice = useMemo(() => (voiceName === null ? null : { name: voiceName, lang: voiceLang }), [voiceName, voiceLang]);
  const messageLinkSlug = props.isBot ? slugOfBot : null;
  const linkThread = props.sideChat ? threadId : null;
  const messageActions = useMemo<MessageActions>(
    () => ({
      environmentId,
      threadId,
      botName,
      phone,
      canSend: canSendNow,
      // Read aloud in the Bot's voice (BotState voice), else the browser's default.
      voice: botVoice,
      // Copy link: a Bot's chats only (a raw thread has no Bot address).
      ...(messageLinkSlug !== null ? { linkTo: (messageId: string) => messagePath({ slug: messageLinkSlug, messageId, threadId: linkThread }) } : {}),
      onQuote: (next) => {
        setQuote(next);
        composer.current?.focus();
      },
      onSendAgain: (text) => {
        if (sendingAgain.current) return;
        sendingAgain.current = true;
        // While the Bot works it waits its turn (a queue, never a steer into the reply).
        const busy = runningRef.current;
        void sendRef
          .current(text, busy ? { dispatch: "queue" } : {})
          .then((sent) => {
            if (sent && busy) toast({ title: "Queued for after this reply" });
          })
          .finally(() => {
            sendingAgain.current = false;
          });
      },
      onEdit: (message) => {
        // Never over what you're writing: send or clear it first.
        if ((composer.current?.getText() ?? "").trim() !== "" || quoteRef.current !== null) {
          toast({ title: "Send or clear what you're writing first" });
          composer.current?.focus();
          return;
        }
        setQuote(message.quote ? { text: message.quote, author: null } : null);
        composer.current?.setText(message.text);
        composer.current?.focus();
      },
      onOpenQuote: (text, fromRowKey) => {
        const current = rowsRef.current;
        const at = current.findIndex((row) => row.key === fromRowKey);
        const before = at === -1 ? current : current.slice(0, at);
        // Replies as they read on screen (a quote is of the rendered text); your messages without their own quote.
        const messages = before.flatMap((row) =>
          row.kind === "user"
            ? [{ key: row.key, text: splitQuote(splitFileTrailers(row.text).text).text }]
            : row.kind === "assistant"
              ? // A reply far from the view has no text on screen (the feed's window): its Markdown as it reads.
                [{ key: row.key, text: renderedText(row.key, plainSnippet(row.text)) }]
              : [],
        );
        const key = quotedMessageKey(text, messages);
        return key !== null && scrollToMessage(key);
      },
    }),
    [environmentId, threadId, botName, phone, canSendNow, botVoice, messageLinkSlug, linkThread],
  );
  const botSlug = props.botSlug;
  // A creation intro a restart or Stop cut off, with nothing after it (RC-17): offer to start it again.
  const introBusy = running || pendingCards > 0 || (queue?.messages.length ?? 0) > 0;
  const introRecord = props.isBot && botRecord?.state?.intro?.status === "sent" && botRecord.homeThread?.id === threadId ? botRecord : null;
  const introRuns = chat?.runs;
  const introCut = useMemo(
    () => (introRecord === null || introRuns === undefined ? null : introCutOff({ threadId, runs: introRuns, busy: introBusy, storedAttempt: introRecord.state?.intro?.attempt })),
    [introRecord, introRuns, introBusy, threadId],
  );
  const introAttempt = introCut?.attempt ?? null;
  const driver = provider?.driver ?? null;

  // A run that failed because its model isn't offered on this account (FI-02): the error card's
  // one-click switch (prefs `switchTargetModel`: a model that ran here first). Which models ran
  // here comes from T3's usage summary, a transcript scan: read only while such a card shows.
  const unavailableRow = useMemo(() => rows.findLast((row): row is Extract<BotFeedRow, { kind: "error" }> => row.kind === "error" && row.action === "switch-model") ?? null, [rows]);
  const unavailableModel = unavailableRow?.model ?? (modelBlocked ? modelSlug : null);
  // The Bot's model as BotState stores it (a move writes it last, after the routines).
  const storedModel = props.isBot && botRecord?.state ? (botRecord.state.model ?? null) : null;
  const scanned = useProvenModels(unavailableModel !== null ? environmentId : null);
  // T3's scan proves Claude's models only: a model that replied in this chat is proof too (Codex, V5).
  const chatRuns = chat?.runs;
  const proven = useMemo(() => {
    const ran = chatRuns && provider ? modelsRanInChat(chatRuns, provider.instanceId) : new Set<string>();
    return ran.size === 0 ? scanned : new Set([...(scanned ?? []), ...ran]);
  }, [scanned, chatRuns, provider]);
  const prefs = usePrefs();
  const preferredModel = prefs.defaultModel !== null && prefs.defaultModel.instanceId === provider?.instanceId ? prefs.defaultModel.model : null;
  const hostHaiku = hostModels?.hostHaiku ?? null;
  const switchModel = useCallback(
    async (slug: string): Promise<string | null> => {
      const instanceId = provider?.instanceId ?? chat?.model.instanceId ?? null;
      if (instanceId === null) return "This chat's provider isn't known yet.";
      const model = { instanceId, model: slug };
      // A Bot is saved as the edit page saves it, with only the model changed: bot.json (an export
      // carries what runs, r2 NEW-3), BotState, the project, the home thread and every routine.
      if (botRecord !== null) {
        const control = launcherControlClient();
        if (control === null) return "Connect this browser again to switch it.";
        const switched = await switchBotModel({ environmentId, control, record: botRecord, model, driver: provider?.driver ?? null });
        return switched.ok ? null : switched.error;
      }
      return setModel(model);
    },
    [provider?.instanceId, provider?.driver, chat?.model.instanceId, botRecord, environmentId, setModel],
  );
  // A Codex Bot's chat can't change models (Codex compacts on the refused one first): the card starts
  // a fresh chat on the model instead, the failed message in its composer (startFresh.ts).
  const failedText = useMemo(() => {
    if (unavailableRow === null) return null;
    const asked = chat?.items.findLast((item) => item.kind === "user" && item.runId === unavailableRow.runId);
    return asked?.kind === "user" ? asked.text : null;
  }, [unavailableRow, chat?.items]);
  const freshTitles = useMemo(() => [botChats.home, ...botChats.chats, ...botChats.archived].flatMap((entry) => (entry ? [entry.title] : [])), [botChats.home, botChats.chats, botChats.archived]);
  const freshInstance = provider?.driver === "codex" && props.isBot && botRecord !== null && slugOfBot !== null ? provider.instanceId : null;
  const whenShellLists = useCallback(async (env: EnvironmentId, id: string) => {
    for (let waited = 0; waited < 4000; waited += 200) {
      if (appAtomRegistry.get(t3.shell.atom(env)).threads.some((entry) => entry.id === id)) return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }, []);
  const startFresh = useCallback(
    async (slug: string) => {
      if (freshInstance === null || slugOfBot === null) return "This chat's Bot isn't known yet.";
      return startFreshChat({
        environmentId,
        model: { instanceId: freshInstance, model: slug },
        text: failedText,
        deps: {
          switchBot: (model) => switchModel(model.model),
          startChat: (model) => startBotChat(slugOfBot, freshTitles, { model }),
          // Once the server lists it, as Chats' New chat opens one (else at 4 s): a chat page opened
          // before that never sees its runs end live.
          open: (id) => void whenShellLists(environmentId, id).then(() => navigate({ to: "/bots/$slug/chats/$threadId", params: { slug: slugOfBot, threadId: chatPathSegment(id) } })),
        },
      });
    },
    [freshInstance, slugOfBot, environmentId, failedText, switchModel, freshTitles, navigate, whenShellLists],
  );
  const modelSwitch = useMemo((): ModelSwitchAction | null => {
    if (unavailableModel === null || provider === null) return null;
    const models = provider.models.map((entry) => ({ slug: entry.slug, name: entry.name }));
    return {
      current: modelSlug,
      nameOf: (slug: string) => provider.models.find((entry) => entry.slug === slug)?.name ?? slug,
      target: switchTargetModel({ failed: unavailableModel, models, proven, preferred: [preferredModel, hostHaiku, RECOMMENDED_BOT_MODEL] }),
      onSwitch: switchModel,
      botSlug: props.isBot ? (props.botSlug ?? null) : null,
      botName: props.isBot ? bot.name : null,
      botModel: storedModel,
      ...(freshInstance !== null ? { onStartFresh: startFresh } : {}),
    };
  }, [unavailableModel, provider, modelSlug, proven, preferredModel, hostHaiku, switchModel, props.isBot, props.botSlug, storedModel, bot.name, freshInstance, startFresh]);
  // Routine proposal cards create in the Bot's home chat, on its model (docs/hld/routine-proposals.md),
  // from a side chat too (a routine is the Bot's: it runs in the home chat or a fresh one).
  const proposalProjectId = props.isBot && botRecord?.project ? botRecord.project.id : null;
  const proposalHome = props.isBot && botRecord?.homeThread && (botRecord.homeThread.id === threadId || sideChat !== null) ? botRecord.homeThread.id : null;
  const proposalModel = botRecord ? modelOf(botRecord) : null;
  // A routine on a model this host lacks would quietly run on Claude's default (QA-2 B3 review): none is made.
  const proposalModelProblem = botModelProblem(proposalModel, hostModels);
  const proposals = useMemo((): ProposalContext | null => {
    if (!props.isBot || !props.botSlug || proposalProjectId === null) return null;
    const target = proposalHome !== null && proposalModel !== null ? { environmentId, projectId: proposalProjectId as ProjectId, homeThreadId: proposalHome, model: proposalModel } : null;
    return { slug: props.botSlug, botName: bot.name, projectId: proposalProjectId, target, modelProblem: proposalModelProblem };
    // proposalModel is compared by value below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.isBot, props.botSlug, proposalProjectId, proposalHome, proposalModel?.instanceId, proposalModel?.model, environmentId, bot.name, proposalModelProblem]);
  const linkSlug = props.isBot ? (props.botSlug ?? null) : null;
  // App cards (connect from the chat): in any chat of the Bot; Continue speaks as the owner, in this chat.
  const sendFromCard = useCallback((text: string) => sendRef.current(text), []);
  const apps = useAppChat({ slug: props.isBot ? (props.botSlug ?? null) : null, botName: bot.name, environmentId, record: props.isBot ? botRecord : null, send: sendFromCard });
  // A handoff (or an answer) reserved this chat while OpenBots restarts its session: whose (the queue tray says so).
  const handoffHolding = useMemo(() => {
    const reserved = chat?.runs.find((run) => run.status === "preparing") ?? null;
    if (reserved === null) return null;
    const record = handoffLedger.records.find((candidate) => candidate.delivery?.messageId === reserved.userMessageId || candidate.answer?.delivery?.messageId === reserved.userMessageId) ?? null;
    if (record === null) return null;
    // A handoff into this chat is the sender's; an answer coming back is the receiver's (design review r1).
    const handoff = record.delivery?.messageId === reserved.userMessageId;
    return { name: handoffBots.identityOf(handoff ? record.source.botId : record.target.botId).name, role: handoff ? ("handoff" as const) : ("answer" as const) };
  }, [chat?.runs, handoffLedger.records, handoffBots]);
  const handoffs = useHandoffContext({ slug: props.isBot ? slugOfBot : null, threadId, homeThreadId: props.isBot ? (botRecord?.homeThread?.id ?? null) : null, handoffs: handoffLedger, chat });
  const chatScope = `${environmentId}|${threadId}`;
  const botFolder = props.isBot ? (botRecord?.workspaceRoot ?? null) : null;
  // OpenBot's scripted first run (FirstRun.tsx): its bubbles lead the home chat's rows.
  // A picked job goes out as the owner's own first message, through the composer's send.
  const sendFirstRunJob = useCallback((text: string) => onSend(text, { alternate: false, images: [] }), [onSend]);
  const focusComposer = useCallback(() => composer.current?.focus(), []);
  const firstRun = useFirstRun({ record: props.isBot && sideChat === null ? botRecord : null, threadId, send: sendFirstRunJob, focusComposer });
  const firstRunContext = firstRun.context;
  const firstRunEnd = firstRun.end;
  useLayoutEffect(() => {
    endFirstRun.current = firstRunEnd;
  }, [firstRunEnd]);
  // The primary Bot's Look ahead offer (PrimaryOffer.tsx): once in the home chat's flow, zero model turns.
  // Not fresh while a reply is under way or failed (primaryOfferPlan.ts): the chat's newest run, by its ordinal.
  const replyHeld = useMemo(() => newestRunHoldsOffer(chat?.runs ?? []), [chat?.runs]);
  // A template Bot's paused starter routine (StarterOffer.tsx): "Morning brief is ready · Turn on", zero model turns.
  const starterOffer = useStarterOffer({ record: props.isBot && sideChat === null ? botRecord : null, threadId, environmentId });
  // One offer at a time (offerQueue.ts): a later offer waits while an earlier one is read or unanswered.
  const offerStates = { "bring-in": firstRun.bringIn, starter: starterOffer.state } as const;
  const starterHeld = offerHeldBy(offerStates, "starter") !== null;
  const primaryHeld = offerHeldBy(offerStates, "primary") !== null;
  const primaryOffer = usePrimaryOffer({ record: props.isBot && sideChat === null ? botRecord : null, threadId, environmentId, replyHeld, offerHeld: primaryHeld });
  const primaryOfferContext = primaryOffer.context;
  const starterOfferContext = starterHeld ? null : starterOffer.context;
  const feedActions = useMemo(
    (): FeedActions => ({ ...actions, ...(modelSwitch === null ? {} : { modelSwitch }), proposals, apps, botSlug: linkSlug, handoffs, botFolder, chatScope, firstRun: firstRunContext, primaryOffer: primaryOfferContext, starterOffer: starterOfferContext }),
    [actions, modelSwitch, proposals, apps, linkSlug, handoffs, botFolder, chatScope, firstRunContext, primaryOfferContext, starterOfferContext],
  );
  // The decisions dock (simplify-v04 change 5): what waits on you leaves the feed for the dock above
  // the composer. A handoff waits while its card offers a tap (on a phone too: the dock says where
  // to answer), an answer while it waits to be sent back.
  const handoffWaits = useCallback(
    (row: Extract<BotFeedRow, { kind: "handoff" | "handoff-answer" }>) => {
      if (handoffs === null) return false;
      const record = handoffs.byKey.get(row.kind === "handoff" ? row.key : row.record.key) ?? null;
      if (record === null) return false;
      return row.kind === "handoff" ? record.state === "awaiting-owner" && handoffCardView(record, handoffs, Date.now()).actions.includes("send") : record.state === "answer-awaiting-owner";
    },
    [handoffs],
  );
  const decisions = useMemo(() => splitDecisions(rows, handoffWaits), [rows, handoffWaits]);
  const helpers = useHelpers(environmentId, chat, summary?.latestRunId ?? null);
  const helperDocked = helperInDock(decisions.dock.length, helpers.rows);
  const firstRunRows = firstRun.rows;
  const primaryRows = primaryOffer.rows;
  const starterRows = starterHeld ? NO_OFFER_ROWS : starterOffer.rows;
  const offerRows = useMemo(() => (starterRows.length === 0 ? primaryRows : primaryRows.length === 0 ? starterRows : [...starterRows, ...primaryRows]), [primaryRows, starterRows]);
  // An offer shows once in the flow (offerPlace.ts): after what was there when it first showed (and
  // the rest of a turn then under way), once the chat is in sync, so later messages come after it
  // and it scrolls away, never pinned under them.
  // Each offer keeps its own place: one that waited for another comes where the chat is then (offerPlace.ts).
  const [offerSeen, setOfferSeen] = useState<{ readonly scope: string; readonly anchors: ReadonlyMap<string, OfferAnchor> } | null>(null);
  const chatSynced = chat !== null && chat.sync.status !== "cached" && chat.sync.status !== "synchronizing";
  const settledFeed = decisions.feed;
  const offerRuns = chat?.runs;
  useLayoutEffect(() => {
    if (offerRows.length === 0 || !chatSynced) return;
    const known = offerSeen?.scope === chatScope ? offerSeen.anchors : NO_ANCHORS;
    const active = (offerRuns ?? []).filter((run) => UNDER_WAY_RUN.has(run.status)).map((run) => run.id);
    const anchors = offerAnchors(settledFeed, offerRows, known, active);
    if (anchors !== known || offerSeen?.scope !== chatScope) setOfferSeen({ scope: chatScope, anchors });
  }, [offerRows, chatSynced, offerSeen, chatScope, settledFeed, offerRuns]);
  const offerKeys = offerSeen?.scope === chatScope ? offerSeen.anchors : null;
  const feedRows = useMemo(
    () => (firstRunRows.length === 0 && offerRows.length === 0 ? decisions.feed : [...firstRunRows, ...placeEachOffer(decisions.feed, offerRows, offerKeys)]),
    [firstRunRows, decisions.feed, offerRows, offerKeys],
  );
  // Where the messages since you last looked begin: one "New" line, fixed for this visit (useUnreadLine.ts).
  const unreadRows = useUnreadLine({
    scope: chatScope,
    rows: feedRows,
    all: rows,
    live: chat !== null && chat.sync.status === "live",
    known: summary !== null && summary !== undefined,
    lastVisitedAt: summary?.lastVisitedAt,
    earlier: chat?.history.hasMore === true,
  });
  // The pending row says the computer can't be reached, with no timer (bot-kit feedReach.ts).
  const shownRows = useMemo(() => (unreachable ? withUnreachablePending(unreadRows) : unreadRows), [unreachable, unreadRows]);
  // Cards that hold the turn (a handoff's doesn't: its run is over): while one waits a steer would
  // restart the turn and close it with nobody's answer, so messages queue and nothing offers to steer.
  const blocking = decisions.dock.filter((row) => row.kind === "approval" || row.kind === "draft" || row.kind === "question" || row.kind === "secret").length;
  // The composer still knows a reply is under way while the computer can't be reached: a message
  // that doesn't get through then comes back into the field (bot-kit feedReach.ts). No Stop there.
  const turn = composerTurn({ running, unreachable, cardsHolding: blocking });
  // What waits, and how many, for the live region (review r1 NIT 10): "Scout needs you: Change files (1 of 2)".
  const waitingOn = decisionAnnouncement(decisions.dock);
  // "Sent. It reads this after you answer." (review r1 SHOULD 6): until nothing waits any more.
  const [sentWhileWaiting, setSentWhileWaiting] = useState(false);
  const waitingCards = useRef(0);
  useLayoutEffect(() => {
    waitingCards.current = blocking;
    if (blocking === 0) setSentWhileWaiting(false);
  }, [blocking]);
  // "Deny and send" (research 29 WP7): only approvals and drafts wait, and a send would deny at least
  // one. A question or a secret request in the dock keeps the queue (and its note); so does Edit.
  const redirectDecision = useMemo(() => redirectsSend(decisions.dock, { running, editing: editing !== null, denies: controller.redirectable }), [decisions.dock, running, editing, controller.redirectable]);
  const redirecting = redirectDecision.redirect;
  // What a send would deny, by name, and what it leaves waiting (a handoff in front, say): the
  // composer's hint says it (review WP4 r1), so the card in view never reads as the one denied.
  const redirectTargets = useMemo(() => {
    const denied = new Set(controller.redirectDenies);
    const denies = decisions.dock.flatMap((row) => ((row.kind === "approval" || row.kind === "draft") && denied.has(row.approval.requestId) ? [decisionLabel(row)] : []));
    return { denies, leaves: decisions.dock.length - denies.length };
  }, [decisions.dock, controller.redirectDenies]);
  const redirectingRef = useRef(false);
  const dockDrafts = useRef<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => {
    redirectingRef.current = redirecting;
    dockDrafts.current = redirectDecision.drafts;
  }, [redirecting, redirectDecision.drafts]);
  // An archived side chat can't take messages (the server refuses them): Unarchive first.
  const archived = sideChat?.archived === true;
  const [unarchiving, setUnarchiving] = useState<string | null>(null);
  const unarchive = useCallback(async () => {
    if (!botSlug) return;
    setUnarchiving("…");
    const done = await archiveBotChat(botSlug, threadId, false);
    setUnarchiving(done.ok ? null : done.error);
  }, [botSlug, threadId]);
  // The intro's own failure, as its error card reads (the banner then says what to do first).
  const introFailure = useMemo((): IntroFailure => {
    if (introCut === null || !introCut.failed) return null;
    const card = rows.find((row): row is Extract<BotFeedRow, { kind: "error" }> => row.kind === "error" && row.runId !== null && row.runId === introCut.runId);
    if (card?.action === "switch-model") return { kind: "model", stillOn: card.model !== null && (card.model === modelSlug || card.model === storedModel), model: modelName };
    return { kind: "error", stillOn: false, model: modelName };
  }, [introCut, rows, modelSlug, modelName, storedModel]);
  // One status slot (StatusSlot.tsx, v0.7 §0): the most important line shows, the rest wait behind
  // "+N more" in this order: what stops the chat, what you are doing (an edit, the queue), the intro,
  // links you followed, paused rules and grants, then the quiet notes.
  const above = useMemo(() => {
    const entries: Array<StatusEntry> = [];
    const add = (id: string, node: ReactNode, options?: { readonly ownEntrance?: boolean }) => entries.push({ id, node, ...options });
    if (providerProblem !== null && botInstance !== null && botSlug) add("provider", <ProviderNotAllowed environmentId={environmentId} instanceId={botInstance} providers={providers ?? []} slug={botSlug} />);
    if (archived)
      add(
        "archived",
        <div className={STATUS_BANNER} data-testid="side-chat-archived" role="status">
          <ArchiveRestoreIcon aria-hidden="true" className={STATUS_ICON} />
          <span className="min-w-0 flex-1">{unarchiving !== null && unarchiving !== "…" ? unarchiving : "This chat is archived. Unarchive it to continue."}</span>
          <Button className="max-md:h-11" disabled={unarchiving === "…"} onClick={() => void unarchive()} size="sm" variant="outline">
            <ArchiveRestoreIcon /> Unarchive
          </Button>
        </div>,
      );
    if (modelBlocked && providerProblem === null && !archived) add("model", <ModelBlockedCard action={modelSwitch} botName={bot.name} modelName={blockedName} />);
    if (props.isBot && providerProblem === null && botInstance === CODEX_BOTS_INSTANCE_ID && codexRunBlocker !== null)
      add(
        "codex",
        <div className={cn(STATUS_BANNER, "flex-nowrap items-start")} data-check={codexRunBlocker.checkId} data-testid="codex-blocked" role="status">
          <ShieldAlertIcon aria-hidden="true" className={cn(STATUS_ICON, "text-warning")} />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-strong">{codexRunBlocker.title}</p>
            <p className="text-muted-foreground">{codexRunBlocker.message}</p>
          </div>
        </div>,
      );
    if (editing)
      add(
        "editing",
        <div className={cn(STATUS_BANNER, "flex-nowrap py-2 pe-2")} data-testid="editing-chip">
          <PencilIcon aria-hidden="true" className={STATUS_ICON} />
          <span className="min-w-0 flex-1">{editing.label}</span>
          <button aria-label="Cancel editing" className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:size-11" onClick={() => setEditing(null)} type="button">
            <XIcon className="size-3.5" />
          </button>
        </div>,
      );
    if (queue && (queue.held || queue.messages.length > 0))
      add("queue", <QueueTray explained={sentWhileWaiting && blocking > 0} heldAfter={queueHeldAfter(chat?.runs ?? [])} steerBlocked={blocking > 0} onCancel={cancelQueued} onResume={modelBlocked ? refuseQueued : resumeQueue} onSteer={modelBlocked ? refuseQueued : steerQueued} queue={queue} routineTitles={routineTitles} waitingFor={handoffHolding} />, { ownEntrance: true });
    if (helpers.chip !== null) add("helpers", <HelpersChip botName={bot.name} environmentId={environmentId} rows={helpers.rows} text={helpers.chip} threadId={threadId} />);
    if (introAttempt !== null && introRecord !== null && providerProblem === null && !modelBlocked && !(botInstance === CODEX_BOTS_INSTANCE_ID && codexRunBlocker !== null))
      add("intro", <IntroRestart attempt={introAttempt} driver={driver} environmentId={environmentId} failure={introFailure} record={introRecord} />);
    if (cardLink !== null) add("card-link", <CardLinkNotice onDismiss={cardLink.dismiss} text={cardLink.text} />);
    if (messageLink !== null) add("message-link", <CardLinkNotice kind="message" onDismiss={messageLink.dismiss} text={messageLink.text} />);
    for (const entry of rulesSuspendedByDeny)
      // A saved rule answered a card before the user's Deny reached it (saved rules, Fable round 1
      // change 5): the rule is suspended until the user chooses.
      add(
        `rule:${entry.ruleId}`,
        <div className={cn(STATUS_BANNER, "py-2 pe-2")} data-testid="rule-deny-race-chip">
          <ShieldCheckIcon aria-hidden="true" className={STATUS_ICON} />
          <span className="min-w-0 flex-1">Allowed by rule before your Deny{entry.summary ? ` (${entry.summary})` : ""}. The rule is paused.</span>
          <button className="rounded-full px-2 py-0.5 font-medium text-strong hover:bg-row-hover max-md:py-2" data-testid="rule-deny-race-revoke" onClick={() => void revokeRule(entry.ruleId)} type="button">
            Revoke
          </button>
          <button className="rounded-full px-2 py-0.5 hover:bg-row-hover max-md:py-2" data-testid="rule-deny-race-resume" onClick={() => void resumeRule(entry.ruleId)} type="button">
            Keep it
          </button>
        </div>,
      );
    if (editGrant !== null)
      // "Allow edits this session" holds for this Claude session (RC3-08): said, and revocable at once.
      add(
        "edit-grant",
        <div className={cn(STATUS_BANNER, "flex-nowrap py-2 pe-2")} data-testid="edit-grant-chip">
          <ShieldCheckIcon aria-hidden="true" className={STATUS_ICON} />
          <span className="min-w-0 flex-1">Edits allowed this session</span>
          <button className="rounded-full px-2 py-0.5 font-medium text-strong hover:bg-row-hover max-md:py-2" data-testid="edit-grant-revoke" onClick={revokeEditGrant} type="button">
            Revoke
          </button>
        </div>,
      );
    if (handoffNote !== null && !archived && !(phone && decisions.dock.length > 0))
      // Every run here is handoff-class, the owner's own too (security review M1): said once, quietly
      // (on a phone with cards waiting, inside the dock instead: design r2).
      add(
        "handoff-note",
        <p className="px-1 text-xs text-muted-foreground max-md:text-[13px]" data-testid="handoff-chat-note">
          {handoffNote}
        </p>,
      );
    return <StatusSlot entries={entries} />;
  }, [providerProblem, botInstance, botSlug, environmentId, providers, queue, cancelQueued, resumeQueue, steerQueued, routineTitles, editing, props.isBot, codexRunBlocker, introAttempt, introRecord, driver, introFailure, archived, handoffNote, phone, decisions.dock.length, unarchiving, unarchive, modelBlocked, modelSwitch, bot.name, blockedName, blocking, cardLink, messageLink, handoffHolding, editGrant, revokeEditGrant, rulesSuspendedByDeny, revokeRule, resumeRule, sentWhileWaiting, helpers, threadId]);

  // "Asks first" (simplify-v04 change 3): a Bot's chat says it at the panel's foot and in Bot
  // settings › Rules (shell design §5); a raw chat, which has no panel, states its mode in the header.
  const editsThisSession = editGrant !== null;
  const safety = useMemo(
    () => chatSafetyLine({ runtimeMode, bot: props.isBot, access: props.isBot ? access : null, rules: activeRules, editsThisSession, level }),
    [props.isBot, runtimeMode, access, activeRules, editsThisSession, level],
  );
  const header = (
    <ChatHeader
      bot={{ name: bot.name, color: bot.color ?? null, shape: bot.shape ?? null }}
      end={props.isBot ? null : <SafetyLineControl className="max-w-[55%] shrink-0 rounded-full" line={safety} />}
      sideChat={sideChat}
      slug={settingsSlug}
      status={status}
      threadId={threadId}
    />
  );

  // The context ring (research 25 §6.2): Tidy up sends T3's own `/compact` through the same send;
  // Start fresh arms this chat, so the next message starts a new conversation in it (T3's freshContext).
  const canStartFresh = info?.freshContext === true && !archived && (chat?.items.some((item) => item.kind === "user") ?? false);
  const armStartFresh = useCallback(() => {
    armFresh(threadId);
    requestComposerFocus(draftKey(environmentId, threadId));
  }, [environmentId, threadId]);
  const tidyUp = canTidyUp(listed, launcherInfo(useLauncher())?.devCompactInstances);
  const tidyUpReason = offline ? "Offline" : tidyUpUnavailable(chat, tidyUp);
  const onTidyUp = useCallback(() => void send(TIDY_UP_COMMAND, { dispatch: "start" }), [send]);
  const composerExtras = useComposerExtras({ environmentId, botSlug: props.isBot ? slugOfBot : null, provider, onStartFresh: canStartFresh ? armStartFresh : null, onTidyUp: tidyUp && !archived && tidyUpReason === null ? onTidyUp : null });
  const context = chat?.context ?? null;
  const ring =
    context === null ? null : (
      <ContextRing
        botSlug={props.isBot ? slugOfBot : null}
        context={context}
        modelName={modelName && modelName !== "default" ? modelName : (provider?.displayName ?? null)}
        onStartFresh={canStartFresh ? armStartFresh : undefined}
        onTidyUp={tidyUp && !archived ? onTidyUp : undefined}
        spec={props.isBot ? (botRecord?.spec ?? null) : null}
        tidyUpReason={tidyUpReason}
      />
    );
  // A home chat after Start fresh opens empty: one quiet line says where the earlier one went.
  const startedFresh = props.isBot && sideChat === null && (botRecord?.state?.previousThreadIds?.length ?? 0) > 0;

  const botStyle = bot.color ? ({ "--bot": bot.color } as React.CSSProperties) : undefined;
  // The composer floats over the feed (mockup .composer-wrap): leave its height plus breathing room.
  // (Grok: the composer sits 12-14px off the window's bottom edge.)
  const bottomInset = composerHeight + (phone ? 40 : 62);

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      data-bot-scope=""
      data-bubbles={prefs.accent === "bot" ? "tinted" : "plain"}
      data-chat-ready={ready || undefined}
      data-finding={find.open || undefined}
      data-testid="chat-view"
      style={botStyle}
    >
      {header}
      <FindBar find={find} phone={phone} />
      {syncing || offline ? (
        <div className="pointer-events-none absolute inset-x-0 top-14 z-10 flex justify-center max-md:top-[calc(env(safe-area-inset-top)+100px)]" data-testid="reconnect-banner">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-3 py-1 text-xs text-muted-foreground shadow-float enter-fade">
            {offline ? null : <Spinner className="size-3" />}
            {offline ? "Offline · showing what was saved" : connection.status === "connecting" ? "Reconnecting…" : "Syncing…"}
          </span>
        </div>
      ) : null}
      {/* A quiet live region: one announcement per state change, never the timer. */}
      <ChatAnnouncer chatKey={threadId} name={bot.name} ready={chat !== null} state={pendingCards > 0 ? "needs-you" : running ? "working" : "idle"} waitingOn={pendingCards > 0 ? waitingOn : null} />
      {chat === null ? (
        <div className="grid flex-1 place-items-center text-sm text-muted-foreground" data-testid="chat-loading">
          {showLoading ? (
            <span className="inline-flex items-center gap-2 enter-fade">
              <Spinner className="size-4" /> Loading the conversation
            </span>
          ) : null}
        </div>
      ) : (
        <Feed
          handle={feedHandle}
          keep={find.keep}
          rows={shownRows}
          actions={feedActions}
          environmentId={environmentId}
          bot={bot}
          bottomInset={bottomInset}
          fieldGrowth={fieldGrowth}
          controller={controller}
          drafts={drafts}
          filesSlug={draftSlug}
          messageActions={messageActions}
          empty={
            firstRun.active ? null : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-2 pb-10 text-center" data-testid="chat-empty">
              <BotAvatar color={bot.color} shape={bot.shape} size={52} />
              {/* A long name or an unbreakable URL wraps instead of clipping at both edges (QA-038). */}
              <div className="w-full max-w-sm min-w-0">
                <p className="text-base font-semibold [overflow-wrap:anywhere] text-strong" dir="auto">{bot.name}</p>
                {bot.description ? <p className="mt-1 text-[13px] leading-relaxed [overflow-wrap:anywhere] text-muted-foreground">{bot.description}</p> : null}
              </div>
              {sideChat !== null && !archived ? (
                <p className="max-w-sm text-[13px] text-muted-foreground" data-testid="side-chat-hint">
                  A separate chat. Same instructions, memory, apps and rules; it doesn't see the home chat.
                </p>
              ) : null}
              {startedFresh ? (
                <p className="max-w-sm text-[13px] text-muted-foreground" data-testid="fresh-start-hint">
                  A fresh start. Memory, routines and apps carried over; the earlier chat is in Chats.
                </p>
              ) : null}
              {archived ? null : <p className="text-xs text-faint">Ask for anything.</p>}
            </div>
            )
          }
        />
      )}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 z-10",
          phone ? "bg-gradient-to-b from-transparent to-canvas to-30% px-3 pt-4 pb-[calc(var(--safe-bottom)+10px)]" : "bg-gradient-to-b from-transparent to-canvas to-40% px-6 pt-7 pb-[calc(var(--safe-bottom,0px)+0.875rem)]",
        )}
      >
        <ChatKeyGuard className="pointer-events-auto mx-auto max-w-(--chat-max-width)" ref={composerBox} threadId={threadId}>
          <Composer
            above={above}
            beforeSend={ring}
            dock={
              chat === null ? null : (
                <>
                  <DecisionDock actions={feedActions} bot={bot} controller={controller} drafts={drafts} environmentId={environmentId} note={sentWhileWaiting ? "Sent. It reads this after you answer." : phone && handoffNote !== null && !archived ? handoffNote : null} noteTestId={sentWhileWaiting || !phone || handoffNote === null ? undefined : "handoff-chat-note"} phone={phone} rows={decisions.dock} threadId={threadId} />
                  {helperDocked === null ? null : (
                    <HelperDock actions={feedActions} bot={bot} drafts={drafts} environmentId={environmentId} helper={helperDocked} key={helperDocked.threadId} options={{ connectorCatalog, ...(ruleOfferInstances ? { ruleOfferInstances } : {}), isBot: props.isBot, runBlocker, codexRunBlocker, botSlug: slugOfBot, serverStartedAt, handoffs: handoffOption }} phone={phone} />
                  )}
                </>
              )
            }
            botName={bot.name}
            {...composerExtras}
            canAttachImages={provider?.imageAttachments === true}
            onUploadFile={uploadFile}
            onQuoteRemove={clearQuote}
            quote={quote}
            canSteer={controller.canSteer && blocking === 0}
            disabled={offline || chat === null || providerProblem !== null || archived || modelBlocked}
            disabledReason={providerProblem !== null ? "Move it to Bots (Claude) to chat" : archived ? "Archived" : offline ? "Offline" : modelBlocked ? "Switch to a model that works here" : "Loading…"}
            draftKey={draftKey(props.environmentId, props.threadId)}
            held={turn.held}
            model={model}
            onModel={props.isBot ? undefined : onModel}
            onRuntimeMode={onRuntimeMode}
            onSend={onSend}
            onStop={onStop}
            phone={phone}
            placeholder={editing ? `Tell ${shortBotName(bot.name, phone ? 10 : 40)} what to change…` : undefined}
            redirecting={redirecting}
            redirectTargets={redirectTargets}
            ref={composer}
            running={turn.running}
            runtimeLocked={props.isBot}
            runtimeMode={runtimeMode}
            userTexts={controller.userTexts}
          />
        </ChatKeyGuard>
      </div>
    </div>
  );
}
