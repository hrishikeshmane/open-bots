/**
 * The scrolling conversation: rows from bot-kit rendered with bot-ui's pieces, anchored to the
 * bottom while you are there, a "Jump to latest" pill when you are not, and older history loaded
 * from a top sentinel without moving what you are reading.
 */
import { alwaysAllowLabel, assessDestination, folderRelativeTarget, isPlaceholderLabel, linkIdOf, memoryEditLine, reactionKey, UNREAD_KEY, waitingSince, waitingSinceChangesAt, type BotFeedRow, type DestinationView } from "@open-bots/bot-kit/chat";
import { RULE_DAILY_CAP, visibleRuleBytes } from "@open-bots/bot-kit/control";
import { DraftCard, ApprovalCard, NextTimeOffer, PlanCard, QuestionCard, SecretCard } from "@open-bots/bot-ui/chat/Cards";
import { AssistantBody, ContextBoundary, DayCaption, EventChip, PeerCaption, OutcomeLine, StepList, UserBubble, WorkedToggle, type BotIdentity } from "@open-bots/bot-ui/chat/FeedRows";
import { PendingApproval } from "@open-bots/bot-ui/chat/PendingApproval";
import { PendingUserInput } from "@open-bots/bot-ui/chat/PendingUserInput";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ArrowDownIcon, HourglassIcon } from "lucide-react";
import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";

import { summarizeWorkSteps, type ApprovalDecision, type EnvironmentId } from "@open-bots/t3-adapter";

import { browserTimeZone, installZone, useRoutineClock } from "~/lib/routineClock";

import { FirstRunRow, type FirstRunContext } from "./FirstRun";
import { jumpPillCovers } from "./jumpPill";
import { PrimaryOfferRow, type PrimaryOfferContext } from "./PrimaryOffer";
import { StarterOfferRow, type StarterOfferContext } from "./StarterOffer";
import { AttachmentStrip, HtmlArtifact } from "./Attachments";
import { ChatLinkRow } from "./ChatLinkRow";
import { ComputerShot } from "./ComputerShot";
import { ChatFilesProvider } from "./FileCards";
import { MessageActionsProvider, ReplyMessage, UserMessage, type MessageActions } from "./MessageRows";
import { roveMessages, seatRovingRow } from "./messageRoving";
import { FailureCard } from "./FailureCard";
import type { ModelSwitchAction } from "./ModelSwitch";
import { ProposalRow, type ProposalContext } from "./ProposalRow";
import { AppRequestRow } from "./AppRequestRow";
import { HandoffAnswerRow, HandoffRow, PeerRow, type HandoffChatContext } from "./handoffChat";
import type { AppChatContext } from "./appChat";
import { useReactions } from "./reactions";
import { useRowElements } from "./rowElements";
import { joinBelow, joinsAbove } from "./rowJoin";
import { createLastMatch, createMatches } from "./feedTail";
import { animateRowEntrance, departures, enteringRows, readRowMotion, snapshotRows, type RowSnapshot } from "./rowMotion";
import { LivePendingRow } from "./PendingRow";
import { UnreadLine } from "./UnreadLine";
import { onlyFirstRun, useFirstRunTop } from "./firstRunTop";
import { useOpenAtLine } from "./useUnreadLine";
import { useTypingHold } from "./typingHold";
import { holdAt, isPrinting, useFeedWindow, type HeldRow } from "./useFeedWindow";
import { copyWithSpeakers } from "./copyTranscript";
import { rowSpacing } from "./spacing";
import type { ChatController } from "./useChat";

import { appLocale } from "@open-bots/bot-kit/locale";
const BOTTOM_SLACK_PX = 48;
/** Away from the bottom this long before the jump pill shows (T3's delay): a nudge never flashes it. */
const JUMP_PILL_DELAY_MS = 150;
/** A resolved card's footprint is held at most this long for the rows after it to fill, once its run settled. */
const HOLD_MS = 1_000;
/** While its run still works (the pending row is there), the next card or reply is on its way: this long at
 *  most. Long, since a tool step can easily outlast 8 s (the demo's takes 12 s) and an earlier release
 *  glides down only for the reply to pull it back up; the space waits under the pending row. */
const WORKING_HOLD_MS = 30_000;
/** After the owner sends, the way down to the latest counts as the bottom this long (a glide's own scroll events). */
const FOLLOW_MS = 1_500;
/** A chat that just went live settles this long (the composer and the dock measure, a late re-measure on a phone) before the view glides. */
const OPEN_SETTLE_MS = 500;
/** A card left the decisions dock (DecisionDock): the dock's shrink that follows is held for the reply. */
export const DOCK_LEFT_EVENT = "openbots:dock-card-left";
/** How soon after a card left the dock's shrink still counts as its leaving (the composer re-measures a frame or two later). */
const DOCK_LEFT_MS = 500;

/**
 * The keys of the messages sent from this device: still sending from this composer, or a steer
 * into the run whose id this tab sent (`sentHere`). A new one means the owner sent here while
 * scrolled up (QA pass 2, B7); a steer typed on another device never moves this one.
 */
export function ownSendKeys(rows: ReadonlyArray<BotFeedRow>, sentHere: ReadonlySet<string>): ReadonlySet<string> {
  return new Set(rows.filter((row) => isOwnSend(row, sentHere)).map((row) => row.key));
}

const isOwnSend = (row: BotFeedRow, sentHere: ReadonlySet<string>) => row.kind === "user" && row.attribution === null && (row.local === "sending" || (row.steered && sentHere.has(row.messageId)));

/**
 * `ownSendKeys`, re-reading only the rows from where the list changed: a message this tab sends
 * joins `sentHere` before its row comes, so a row already read never turns into one (every row is
 * read again for another chat's set).
 */
function createOwnSendKeys() {
  let sentHere: ReadonlySet<string> | null = null;
  const matches = createMatches<BotFeedRow>((row) => isOwnSend(row, sentHere ?? new Set()));
  return (rows: ReadonlyArray<BotFeedRow>, sent: ReadonlySet<string>): ReadonlySet<string> => {
    const reset = sent !== sentHere;
    sentHere = sent;
    return new Set(matches(rows, reset).map((index) => rows[index]!.key));
  };
}

// The last row of a kind, found again only among the rows that changed (feedTail.ts).
const useLastMatch = (test: (row: BotFeedRow) => boolean) => useState(() => createLastMatch(test))[0];

/** How tall the rows are without any held min-height (layout values: entrances don't count). */
function naturalHeight(root: HTMLElement): number {
  const last = root.lastElementChild as HTMLElement | null;
  if (!last) return 0;
  // The root's will-change makes it the rows' offsetParent, so their offsets already start at its top.
  return last.offsetTop + last.offsetHeight - (last.offsetParent === root ? 0 : root.offsetTop);
}

export interface FeedActions {
  readonly onEditDraft: (row: Extract<BotFeedRow, { kind: "draft" }>) => void;
  readonly onRetryRun: () => void;
  /** For a run whose model isn't available here (FI-02): the switch the error card offers. */
  readonly modelSwitch?: ModelSwitchAction | null;
  /** A Bot's home chat: what its routine proposal cards create with; null elsewhere. */
  readonly proposals?: ProposalContext | null;
  /** The Bot whose chats its chat-link rows open (docs/hld/side-chats.md); null in a raw thread. */
  readonly botSlug?: string | null;
  /** A Bot's chat: what its app cards know and do (connect from the chat); null elsewhere. */
  readonly apps?: AppChatContext | null;
  /** A Bot's chat: its handoffs, from the launcher's ledger (cards, peer bubbles, answers); null elsewhere. */
  readonly handoffs?: HandoffChatContext | null;
  /** A Bot's chat: its folder, which approval targets show their paths relative to; null elsewhere. */
  readonly botFolder?: string | null;
  /** This chat (`<environment>|<thread>`): what a waiting card remembers across remounts is kept under it. */
  readonly chatScope?: string | null;
  /** OpenBot's home chat while its scripted first run shows (FirstRun.tsx); null elsewhere. */
  readonly firstRun?: FirstRunContext | null;
  /** The primary Bot's home chat while it offers Look ahead (PrimaryOffer.tsx); null elsewhere. */
  readonly primaryOffer?: PrimaryOfferContext | null;
  /** A template Bot's home chat while it offers its paused starter routine (StarterOffer.tsx); null elsewhere. */
  readonly starterOffer?: StarterOfferContext | null;
}

/**
 * What a draft's destination is judged against (a Bot's home chat): the account each app acts
 * as, where the Bot sent before, and what to do once Send was accepted (remember where, once
 * the call went through: `draftDeliveries`).
 */
export interface DraftDestinationContext {
  readonly accountFor: (appSlug: string) => { readonly account: string | null; readonly accounts: number };
  readonly known: ((key: string) => boolean) | null;
  readonly onAccepted: (requestId: string, keys: ReadonlyArray<string>) => void;
}

type DraftFeedRow = Extract<BotFeedRow, { kind: "draft" }>;
/** Every row's commands: stable for the life of the chat, so a row never re-renders for them. */
/** Now, and again at `next(now)` (null: never): "Waiting since" re-renders only when it would read differently. */
function useNowUntil(next: (now: number) => number | null): number {
  const [now, setNow] = useState(() => Date.now());
  const at = next(now);
  useEffect(() => {
    if (at === null) return;
    const timer = window.setTimeout(() => setNow(Math.max(Date.now(), at)), Math.max(1_000, at - Date.now()));
    return () => window.clearTimeout(timer);
  }, [at]);
  return now;
}

/**
 * "Waiting since 9:14 AM" under a card that still waits (docs/hld/phone-loop.md §8.3): the server
 * never expires a pending approval, so a card can wait for hours and the Bot with it. Nothing for a
 * card under a minute old, or one the server already closed. On the install's clock (Settings ›
 * Routines, the owner's zone; the pushes use it too), named when this browser's is another.
 */
export function CardWaiting(props: { readonly createdAt: string | null | undefined; readonly open: boolean; readonly inline?: boolean | undefined }) {
  // Only a card that still waits keeps a minute timer and reads the install's clock.
  return props.open ? <WaitingLine createdAt={props.createdAt} inline={props.inline} /> : null;
}

function WaitingLine(props: { readonly createdAt: string | null | undefined; readonly inline?: boolean | undefined }) {
  const clock = useRoutineClock();
  const info = "value" in clock ? clock.value : null;
  const zone = installZone(info);
  const now = useNowUntil((at) => waitingSinceChangesAt(props.createdAt, at, { timeZone: zone }));
  // Until the launcher's clock is read the line keeps its room unseen (this browser's time would
  // show, then move): a card that already waits is its full height in the chat's first frame, and
  // nothing shifts when the clock comes (MOTION-REVIEW-2 N13: the dock grew 16px a moment later).
  const reading = clock.status === "loading" && info === null;
  const since = waitingSince(props.createdAt, now, { timeZone: zone });
  const text = since === null ? null : zone === browserTimeZone() ? since : `${since} (${zone})`;
  if (text === null) return null;
  return (
    <p aria-hidden={reading || undefined} className={cn("flex items-center gap-1.5 text-12 text-muted-foreground max-md:text-13", !props.inline && "mt-1.5", reading && "invisible")} data-testid="card-waiting">
      <HourglassIcon aria-hidden className="size-3 shrink-0" />
      {text}
    </p>
  );
}

export type RowController = Pick<ChatController, "respond" | "respondEdited" | "answer" | "dismiss" | "answerSecret" | "toggleRun" | "loadWork" | "retryLocal" | "discardLocal" | "retryFullInput" | "stop" | "alwaysAllow" | "undoFresh">;
type FullFetch = ChatController["fullFetch"];
export const NO_FETCH: FullFetch = new Map();

/**
 * The launcher's "Always allow" (or "Allow next time") offer for a card, as the card shows it: the
 * exact bytes with hidden and control characters spelled out (visibleRuleBytes; the raw bytes go
 * back to the launcher), and what the rule's kind leaves open, said on the card.
 */
function ruleOfferFor(offers: ChatController["ruleOffers"] | undefined, requestId: string, onAlwaysAllow: () => Promise<string | null>, botName: string) {
  const offer = offers?.get(requestId);
  if (!offer?.offered || offer.exact === null) return null;
  // A host rule covers every page there, a destination rule every message (Fable round 1 changes 7 and 8): the card says so.
  const note =
    offer.kind === "web-host"
      ? "Any page on this host: anything the Bot puts in the URL goes there."
      : offer.kind === "command"
        ? "The files it names may change before it runs again."
        : offer.kind === "destination"
          ? `${botName} can then send anything there without asking, up to ${RULE_DAILY_CAP} times a day; each send in a routine is pushed to you.`
          : offer.kind === "browser-site"
            ? `${botName} can then open pages there without asking; sending data still asks each time.`
            : null;
  // In a routine nobody watches the URL: fetches there are capped and pushed (step 4 review).
  const webNote = offer.kind === "web-host" ? ` In a routine, at most ${RULE_DAILY_CAP} fetches a day, each pushed to you.` : "";
  const exact = visibleRuleBytes(offer.exact);
  // A browser site (computer use): its own button beside Allow once, "Allow for this site", never "Always allow".
  const button = offer.kind === "browser-site" ? { label: "Allow for this site", testId: "approval-site-allow" } : undefined;
  return {
    exact,
    label: button ? button.label : alwaysAllowLabel({ kind: offer.kind, summary: offer.summary, exact }),
    note: note === null ? null : `${note}${webNote}`,
    next: offer.next,
    saved: offer.saved,
    ...(button ? { button } : {}),
    onAlwaysAllow,
  };
}

/** A draft's destination with its flags (bot-kit `assessDestination`): the account it goes out as and where the Bot sent before. */
export function assessDraft(row: DraftFeedRow, drafts: DraftDestinationContext | null): DestinationView {
  const account = drafts?.accountFor(row.draft.app.slug) ?? null;
  return assessDestination(row.draft.destination, row.draft.app, { account: account?.account ?? null, accounts: account?.accounts ?? 0, known: drafts?.known ?? null });
}

/** What Send or Discard on a draft runs (its card, or a batch's row): the answer, then a send's destination becomes known. */
export async function respondToDraft(controller: Pick<RowController, "respond">, drafts: DraftDestinationContext | null, row: DraftFeedRow, keys: ReadonlyArray<string>, decision: ApprovalDecision): Promise<string | null> {
  const failure = await controller.respond(row.approval.requestId, decision, { toolName: row.toolName, connector: true });
  // Accepted: once the call goes through, the next draft there is no longer a first send.
  if (failure === null && decision === "accept") drafts?.onAccepted(row.approval.requestId, keys);
  return failure;
}

/**
 * Send on a draft whose text the owner edited in place: the edit is handed over, then the Allow
 * (useChat `respondEdited`); a send's destination becomes known as for any Send.
 */
export async function sendEditedDraft(controller: Pick<RowController, "respondEdited">, drafts: DraftDestinationContext | null, row: DraftFeedRow, keys: ReadonlyArray<string>, fields: Readonly<Record<string, string>>): Promise<string | null> {
  const editable = row.editable;
  if (!editable) return "This draft can't be edited here.";
  const failure = await controller.respondEdited(row.approval.requestId, { toolName: row.toolName, connector: true }, { tool: editable.tool, input: editable.input, fields });
  if (failure === null) drafts?.onAccepted(row.approval.requestId, keys);
  return failure;
}

/** What Deny or Allow once on an approval runs (its card, or a batch's row). */
export function respondToApproval(controller: Pick<RowController, "respond" | "answer" | "stop">, row: Extract<BotFeedRow, { kind: "approval" }>, decision: ApprovalDecision): Promise<string | null> {
  if (row.via === "question" && row.answers) {
    // An MCP approval that came as a form (codex-acp): allow once, or deny (or stop when the form
    // has no way to say no). Never a persist choice; a form with no one-time answer has no Allow button at all.
    if (decision === "accept") return row.answers.allow ? controller.answer(row.approval.requestId, row.answers.allow) : controller.stop();
    return row.answers.deny ? controller.answer(row.approval.requestId, row.answers.deny) : controller.stop();
  }
  return controller.respond(row.approval.requestId, decision, { toolName: row.toolName, connector: row.connector });
}

/** A draft card with its destination assessed (bot-kit `assessDestination`). */
function DraftRow(props: {
  readonly row: DraftFeedRow;
  readonly bot: BotIdentity;
  readonly controller: RowController;
  readonly fullFetch: FullFetch;
  readonly actions: FeedActions;
  readonly drafts: DraftDestinationContext | null;
  readonly ruleOffers?: ChatController["ruleOffers"] | undefined;
}) {
  const { row, controller, drafts } = props;
  const destination = useMemo(() => assessDraft(row, drafts), [row, drafts]);
  return (
    <DraftCard
      memoryScope={props.actions.chatScope ?? null}
      alwaysAllow={ruleOfferFor(props.ruleOffers, row.approval.requestId, () => controller.alwaysAllow(row.approval.requestId), props.bot.name)}
      botName={props.bot.name}
      // Why this send never gets a rule (a channel, a DM, an outside address), said plainly.
      ruleNote={(() => {
        const offer = props.ruleOffers?.get(row.approval.requestId);
        return offer && !offer.offered && offer.kind === "destination" ? offer.note : null;
      })()}
      destination={destination}
      fullFailed={row.toolItemId !== null && props.fullFetch.get(row.toolItemId) === "failed"}
      loadingFull={row.needsFullInput && row.toolItemId !== null && props.fullFetch.get(row.toolItemId) === "loading"}
      onAskChanges={() => props.actions.onEditDraft(row)}
      // Edited in place: only in a Bot's chat (the launcher keeps the edit for its connectors).
      onSendEdited={row.editable && props.actions.botSlug ? (fields) => sendEditedDraft(controller, drafts, row, destination.keys, fields) : undefined}
      onRetryFull={row.toolItemId ? () => controller.retryFullInput(row.toolItemId!) : undefined}
      onRespond={(decision) => respondToDraft(controller, drafts, row, destination.keys, decision)}
      row={row}
    />
  );
}

/** A step group's one summary line, T3's (`summarizeWorkSteps` through the adapter). */
function stepSummary(steps: Extract<BotFeedRow, { kind: "steps" }>["steps"]): string | null {
  if (steps.length < 2) return null;
  return summarizeWorkSteps(steps.map((step) => ({ id: step.key, kind: step.icon, label: step.label, mono: step.mono, failed: step.status === "fail", app: step.app ? { slug: step.app.slug, label: step.app.label } : null, ...(step.files ? { files: step.files } : {}), declined: step.declined ?? null }))).summary;
}

/**
 * What a folded turn did, after its time (review r1 SHOULD 4): one step in its own words ("Edited
 * notes.md"; an edit of its memory in plain words, bot-kit `memoryEditLine`), several in T3's
 * summary ("Read 3 files and ran 2 commands"); thoughts alone say nothing.
 */
export function foldSummary(steps: Extract<BotFeedRow, { kind: "worked" }>["steps"]): string | null {
  const work = steps.filter((step) => step.icon !== "thought");
  if (work.length === 0) return null;
  const only = work.length === 1 ? work[0]! : null;
  const memory = only !== null && only.icon === "edit" && only.label === "Edited" ? memoryEditLine(only.files ?? []) : null;
  const said = only === null ? stepSummary(work) : (memory ?? [only.app?.label, only.label, only.mono].filter(Boolean).join(" "));
  // A long chat's collapsed group (#26240) shows only its first step until loaded: say the rest.
  const more = work.reduce((sum, step) => sum + (step.deferred?.more ?? 0), 0);
  if (more === 0) return said;
  const rest = `${more.toLocaleString(appLocale())} more ${more === 1 ? "step" : "steps"}`;
  return said ? `${said} and ${rest}` : rest;
}

export const FeedRowView = memo(function FeedRowView(props: {
  readonly environmentId: EnvironmentId;
  readonly row: BotFeedRow;
  readonly bot: BotIdentity;
  readonly controller: RowController;
  readonly actions: FeedActions;
  /** Only draft rows get it (other rows never re-render when it changes). */
  readonly drafts: DraftDestinationContext | null;
  /** Only draft and approval rows get it: full-input fetches by tool item id. */
  readonly fullFetch: FullFetch;
  /** Only the pending row gets it: when this browser sent (its timer before the server answers). */
  readonly sentAt: number | null;
  /** Only approval and draft rows (and the line a closed card left) get it: the launcher's "Always allow" offers by request id (saved rules). */
  readonly ruleOffers?: ChatController["ruleOffers"] | undefined;
  /** Only user rows get it: your newest message (Edit). */
  readonly lastUser?: boolean | undefined;
  /** Only reply rows get it: the newest reply (never folded). */
  readonly newestReply?: boolean | undefined;
  /** Only error rows get it: a later failure or message came, so it offers no Try again. */
  readonly settled?: boolean | undefined;
  /** In the decisions dock (DecisionDock): its place among the waiting decisions, and no Bot gutter. */
  readonly docked?: { readonly index: number; readonly count: number } | undefined;
}) {
  const { row, bot, controller, fullFetch } = props;
  const docked = props.docked;
  // A 1:1 chat's replies stand bare, T3's assistant rows (calm-ui §1.4): no face, name or time over
  // each one. The pill names the Bot; the time is the hover toolbar's and the phone's long press.
  const inBot = (children: ReactNode, testId?: string) =>
    docked === undefined && "header" in row ? (
      <div className="min-w-0" data-testid={testId}>
        {children}
      </div>
    ) : (
      children
    );
  switch (row.kind) {
    case "caption":
      return <DayCaption text={row.text} />;
    case "unread":
      return <UnreadLine text={row.text} />;
    case "boundary":
      return <ContextBoundary next={row.next} note={row.note} onUndo={row.next ? controller.undoFresh : undefined} text={row.text} />;
    case "peers":
      return <PeerCaption senders={row.senders.map((sender) => ({ ...(props.actions.handoffs?.identityOf(sender.id) ?? { shape: null, color: null }), name: sender.name }))} />;
    case "first-run":
      return <FirstRunRow bubble={row.bubble} context={props.actions.firstRun ?? null} />;
    case "offer":
      return row.offer === "starter" ? (
        <StarterOfferRow context={props.actions.starterOffer ?? null} environmentId={props.environmentId} proposals={props.actions.proposals ?? null} />
      ) : (
        <PrimaryOfferRow context={props.actions.primaryOffer ?? null} environmentId={props.environmentId} proposals={props.actions.proposals ?? null} />
      );
    case "user":
      return (
        <UserMessage botName={bot.name} environmentId={props.environmentId} last={props.lastUser === true} onDelete={row.local === "failed" ? () => controller.discardLocal(row.messageId) : undefined} onRetry={row.local === "failed" ? () => controller.retryLocal(row.messageId) : undefined} row={row} />
      );
    case "assistant":
      return inBot(
        <ReplyMessage
          environmentId={props.environmentId}
          mentions={row.mentions?.map((sender) => ({ ...(props.actions.handoffs?.identityOf(sender.id) ?? { shape: null, color: null }), name: sender.name }))}
          newest={props.newestReply === true}
          row={row}
        />,
        "assistant-message",
      );
    case "worked":
      return inBot(<WorkedToggle controls={`steps-${row.runId}`} expanded={row.expanded} failed={row.failed} label={row.label} onToggle={() => controller.toggleRun(row.runId)} summary={foldSummary(row.steps)} />);
    case "steps":
      // A run's whole step list under its "Worked for" line shows as it is: a second summary would repeat that line (QA v0.4 bug 8).
      return inBot(
        <StepList
          id={row.runId ? `steps-${row.runId}` : undefined}
          // A browser step's screenshot, from the Bot's computer (only a Bot's chat has one).
          renderShot={props.actions.botSlug ? (shot) => <ComputerShot botSlug={props.actions.botSlug!} name={shot} /> : undefined}
          onLoadMore={controller.loadWork}
          steps={row.steps}
          summary={row.inFold ? null : stepSummary(row.steps)}
        />,
      );
    case "plan":
      return inBot(<PlanCard row={row} />);
    case "chip":
      return (
        <EventChip
          after={row.after}
          controls={row.toggleRunId && !row.toggleRunId.startsWith("reply:") ? `steps-${row.toggleRunId}` : undefined}
          detail={row.detail}
          expanded={row.expanded}
          icon={row.icon}
          kind={row.tag}
          more={row.more}
          onToggle={row.toggleRunId ? () => controller.toggleRun(row.toggleRunId!) : undefined}
          strong={row.strong}
          text={row.text}
          toggleLabel={row.toggleLabel}
          tone={row.tone}
        />
      );
    case "outcome": {
      // A card a Stop (or its run's end) closed unanswered: "Allow next time" can still save its rule.
      const closed = row.closedRequestId ?? null;
      const nextTime = closed === null ? null : ruleOfferFor(props.ruleOffers, closed, () => controller.alwaysAllow(closed), bot.name);
      return inBot(
        <>
          <OutcomeLine app={row.app} detail={row.detail} icon={row.icon} text={row.text} />
          {nextTime?.next ? <NextTimeOffer offer={nextTime} /> : null}
        </>,
      );
    }
    case "draft":
      return inBot(
        <>
          <DraftRow actions={props.actions} bot={bot} controller={controller} drafts={props.drafts} fullFetch={fullFetch} row={row} ruleOffers={props.ruleOffers} />
          <CardWaiting createdAt={row.approval.createdAt} open={row.ended === null && row.approval.live} />
        </>,
      );
    case "approval": {
      // Paths in the Bot's folder read relative to it ("MEMORY.md"); the full request keeps them whole.
      const folder = props.actions.botFolder ?? null;
      const shown = folder !== null && row.detail !== null && !row.detailIsCommand ? { ...row, detail: folderRelativeTarget(row.detail, folder) } : row;
      if (docked !== undefined) {
        return (
          <PendingApproval
            memoryScope={props.actions.chatScope ?? null}
            alwaysAllow={ruleOfferFor(props.ruleOffers, row.approval.requestId, () => controller.alwaysAllow(row.approval.requestId), bot.name)}
            fullFailed={row.toolItemId !== null && fullFetch.get(row.toolItemId) === "failed"}
            loadingFull={row.needsFullInput && row.toolItemId !== null && fullFetch.get(row.toolItemId) === "loading"}
            onRespond={(decision) => respondToApproval(controller, row, decision)}
            // An app write's text edited in place (a Bot's chat only): the edit goes first, then Allow once.
            onAllowEdited={
              row.editable && props.actions.botSlug
                ? (fields) => controller.respondEdited(row.approval.requestId, { toolName: row.toolName, connector: row.connector }, { tool: row.editable!.tool, input: row.editable!.input, fields })
                : undefined
            }
            onRetryFull={row.toolItemId ? () => controller.retryFullInput(row.toolItemId!) : undefined}
            position={docked}
            row={shown}
            waiting={<CardWaiting createdAt={row.approval.createdAt} inline open={row.ended === null && row.approval.live} />}
          />
        );
      }
      return inBot(
        <>
          <ApprovalCard
            fullFailed={row.toolItemId !== null && fullFetch.get(row.toolItemId) === "failed"}
            loadingFull={row.needsFullInput && row.toolItemId !== null && fullFetch.get(row.toolItemId) === "loading"}
            onRetryFull={row.toolItemId ? () => controller.retryFullInput(row.toolItemId!) : undefined}
            alwaysAllow={ruleOfferFor(props.ruleOffers, row.approval.requestId, () => controller.alwaysAllow(row.approval.requestId), bot.name)}
            onRespond={(decision) => respondToApproval(controller, row, decision)}
            row={shown}
          />
          <CardWaiting createdAt={row.approval.createdAt} open={row.ended === null && row.approval.live} />
        </>,
      );
    }
    case "question":
      if (docked !== undefined) {
        return (
          <PendingUserInput
            onAnswer={(answers) => controller.answer(row.request.requestId, answers)}
            onDismiss={row.request.dismissible ? () => controller.dismiss(row.request.requestId) : undefined}
            position={docked}
            row={row}
            waiting={<CardWaiting createdAt={row.request.createdAt} inline open={row.answerable && row.request.live} />}
          />
        );
      }
      return inBot(
        <>
          <QuestionCard
            onAnswer={(answers) => controller.answer(row.request.requestId, answers)}
            onDismiss={row.request.dismissible ? () => controller.dismiss(row.request.requestId) : undefined}
            row={row}
          />
          <CardWaiting createdAt={row.request.createdAt} open={row.answerable && row.request.live} />
        </>,
      );
    case "secret":
      return inBot(
        <SecretCard
          onDecline={() => controller.answerSecret(row.itemId, { type: "decline" })}
          onSave={(secret) => controller.answerSecret(row.itemId, { type: "save", secret })}
          row={row}
        />,
      );
    case "error":
      return inBot(<FailureCard modelSwitch={props.actions.modelSwitch} onRetry={props.actions.onRetryRun} row={row} settled={props.settled} />);
    case "artifact":
      return inBot(<HtmlArtifact environmentId={props.environmentId} html={row.html} />);
    case "chat-link":
      return <ChatLinkRow row={row} slug={props.actions.botSlug ?? null} />;
    case "proposal":
      return inBot(<ProposalRow context={props.actions.proposals ?? null} environmentId={props.environmentId} row={row} />, "proposal-row");
    case "app-request":
    case "app-attention":
      return inBot(<AppRequestRow context={props.actions.apps ?? null} row={row} />, "app-request-row");
    case "handoff":
      return inBot(<HandoffRow context={props.actions.handoffs ?? null} position={docked} row={row} />, "handoff-row");
    case "handoff-answer":
      return inBot(<HandoffAnswerRow context={props.actions.handoffs ?? null} row={row} />);
    case "peer":
      return <PeerRow context={props.actions.handoffs ?? null} row={row} />;
    case "pending":
      return (
        <LivePendingRow
          bot={bot}
          expanded={row.expanded}
          fallbackStartMs={props.sentAt}
          label={row.label}
          onToggle={row.runId ? () => controller.toggleRun(row.runId!) : undefined}
          progress={row.progress}
          startedAt={row.startedAt}
          placeholder={isPlaceholderLabel(row.label)}
          stepCount={row.stepCount}
          waitedMs={row.waitedMs}
        />
      );
  }
});

/** What the chat's find bar needs of the feed: its scroller, and older history loaded without moving the view. */
export interface FeedHandle {
  readonly scroller: HTMLDivElement | null;
  readonly loadEarlier: () => Promise<string>;
  /** The rows as drawn, in order, and whether each has its content in the DOM (a far row may sit in a spacer, with no element). */
  readonly rows: () => ReadonlyArray<{ readonly key: string; readonly filled: boolean }>;
}

export function Feed(props: {
  /** Filled while mounted (the find bar). */
  readonly handle?: RefObject<FeedHandle | null> | undefined;
  readonly environmentId: EnvironmentId;
  readonly controller: ChatController;
  readonly bot: BotIdentity;
  readonly actions: FeedActions;
  /** Space reserved under the last row for the floating composer. */
  readonly bottomInset: number;
  /** Of bottomInset, the px that are the composer's own field lines beyond the first (ComposerHandle.fieldGrowth). */
  readonly fieldGrowth?: number;
  readonly empty: ReactNode;
  /** A Bot's account and send history for its draft cards; null in a raw thread. */
  readonly drafts?: DraftDestinationContext | null | undefined;
  /** The Bot (its launcher id) whose inbox/ and out/ the chat's file cards open; null in a raw thread. */
  readonly filesSlug?: string | null | undefined;
  /** What a message's actions do (quote, send again, edit); null: no actions. */
  readonly messageActions?: MessageActions | null | undefined;
  /** The rows to show (the chat's, without the decisions the dock holds); default the controller's. */
  readonly rows?: ReadonlyArray<BotFeedRow> | undefined;
  /** Rows that keep their content however far from the view (the find bar's match). */
  readonly keep?: ReadonlyArray<string> | undefined;
  /** False while the "New" line is not placed yet (useUnreadLine `settled`): the open waits to look for it. */
  readonly lineSettled?: boolean;
}) {
  const { controller } = props;
  // A new reply waits behind the pending row a moment, so nothing pops in (typingHold.ts).
  const sourceRows = useTypingHold(props.rows ?? controller.rows, controller.chat?.sync.status === "live");
  const { chat } = controller;
  // A failed connector call's row shows only when its app needs signing in (connect from the chat),
  // and stays once shown: after Reconnect it says the app is signed in again.
  const apps = props.actions.apps ?? null;
  const shownAttention = useRef(new Set<string>());
  const lastAttention = useLastMatch((row) => row.kind === "app-attention");
  const rows = useMemo(() => {
    if (lastAttention(sourceRows) === -1) return sourceRows;
    return sourceRows.filter((row) => {
      if (row.kind !== "app-attention") return true;
      if (shownAttention.current.has(row.key)) return true;
      if (!(apps?.needsAttention(row.app) ?? false)) return false;
      shownAttention.current.add(row.key);
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceRows, apps]);
  const { respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, sentAt, sentHere, fullFetch, retryFullInput, stop, alwaysAllow, undoFresh, ruleOffers } = controller;
  const handlers = useMemo(
    () => ({ respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, alwaysAllow, undoFresh }),
    [respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, alwaysAllow, undoFresh],
  );
  const approvalInputs = useMemo(() => [fullFetch, ruleOffers] as const, [fullFetch, ruleOffers]);
  // One element per row object, made only for rows drawn (rowElements.ts): a streamed update makes only the changed row's.
  const draftInputs = useMemo(() => [props.drafts, fullFetch, ruleOffers] as const, [props.drafts, fullFetch, ruleOffers]);
  // Your newest sent message (Edit): its row and the one before re-render when you send. A reply
  // that was the newest when it first showed never folds (decided once per row key, so a new reply
  // re-renders no other row).
  const lastUserAt = useLastMatch((row) => row.kind === "user" && row.local === null)(rows);
  const lastUserKey = lastUserAt === -1 ? null : rows[lastUserAt]!.key;
  const newestReplyAt = useLastMatch((row) => row.kind === "assistant")(rows);
  const newestReplyKey = newestReplyAt === -1 ? null : rows[newestReplyAt]!.key;
  // Try again resends your newest message: only the newest failure after it offers it (b-02).
  const lastErrorAt = useLastMatch((row) => row.kind === "error")(rows);
  const lastAnyUserAt = useLastMatch((row) => row.kind === "user")(rows);
  const retryErrorKey = lastErrorAt > lastAnyUserAt ? rows[lastErrorAt]!.key : null;
  const openReplies = useRef(new Map<string, boolean>());
  const openReply = (key: string) => {
    let open = openReplies.current.get(key);
    if (open === undefined) {
      open = key === newestReplyKey;
      openReplies.current.set(key, open);
    }
    return open;
  };
  // Which bubbles the row under them joins, and which of those have a reaction hanging under
  // them (rowJoin.ts): written on the row, so the stylesheet never asks a row what it has.
  const reactions = useReactions();
  const reactionThread = props.messageActions?.threadId ?? "";
  const hasReaction = (row: BotFeedRow) => (row.kind === "user" && row.reaction !== undefined) || reactions[reactionKey(props.environmentId, reactionThread, row.key)] !== undefined;
  // 1: the row under it joins it. 2: and a reaction hangs under it. A row's element is made again when this changes.
  // Read for the rows drawn only (a far row in a spacer is never asked).
  const joinOf = (index: number) => joinBelow(rows, index, hasReaction);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  // Only the rows near the view render their content; the rest keep their wrapper at its height (feedWindow.ts).
  // The "New" line keeps its content: the chat opens at it (useOpenAtLine), however far up it is.
  const keep = useMemo(() => [...(props.keep ?? []), UNREAD_KEY], [props.keep]);
  const view = useFeedWindow({ rows, scroller, content, keep, anchored: () => atBottom.current, joinedAbove: (index) => joinsAbove(rows[index]!, index === 0 ? null : rows[index - 1]!) });
  // A row's wrapper: the same with its content or without it, so a row emptying or filling again is the same element.
  const wrapperOf = (row: BotFeedRow, above: BotFeedRow | null, join: number) => ({
    className: cn("flex flex-col", rowSpacing(row, above)),
    // A reply right under another of the same turn, your message under yours, a first-run line under one: the two bubbles join (theme.css, Grok's run).
    "data-joined": joinsAbove(row, above) || undefined,
    "data-joins-next": join > 0 || undefined,
    "data-reacted": join === 2 || undefined,
    "data-message-id": linkIdOf(row) ?? undefined,
    "data-row": row.kind,
    "data-row-key": row.key,
    ref: view.rowRef,
  });
  const elementAt = useRowElements(
    rows,
    [props.actions, props.bot, handlers, props.environmentId],
    (row, index) =>
      row.kind === "pending"
        ? row.unreachable === true ? null : sentAt
        : row.kind === "draft"
          ? draftInputs
          : row.kind === "approval" || (row.kind === "outcome" && row.closedRequestId)
            ? approvalInputs
            : row.kind === "user"
              ? (row.key === lastUserKey ? 4 : 0) + joinOf(index)
              : row.kind === "assistant"
                ? (openReply(row.key) ? 4 : 0) + joinOf(index)
                : row.kind === "first-run"
                  ? joinOf(index)
                  : row.kind === "error"
                    ? row.key === retryErrorKey
                    : null,
    (row, above, index) => (
      <div {...wrapperOf(row, above, joinOf(index))} key={row.key}>
        <FeedRowView
          actions={props.actions}
          bot={props.bot}
          controller={handlers}
          drafts={row.kind === "draft" ? (props.drafts ?? null) : null}
          environmentId={props.environmentId}
          fullFetch={row.kind === "draft" || row.kind === "approval" ? fullFetch : NO_FETCH}
          row={row}
          lastUser={row.kind === "user" ? row.key === lastUserKey : undefined}
          newestReply={row.kind === "assistant" ? openReply(row.key) : undefined}
          settled={row.kind === "error" ? row.key !== retryErrorKey : undefined}
          ruleOffers={row.kind === "approval" || row.kind === "draft" || (row.kind === "outcome" && row.closedRequestId) ? ruleOffers : undefined}
          sentAt={row.kind === "pending" && row.unreachable !== true ? sentAt : null}
        />
      </div>
    ),
  );
  // Rows far from the view: the wrapper alone, at the row's height, made again only when that or its marks change.
  // Compared field by field, and only for the empty rows drawn: a row inside a spacer is never asked for.
  const placeholders = useRef(new WeakMap<BotFeedRow, { readonly above: BotFeedRow | null; readonly join: number; readonly height: number; readonly element: ReactElement }>());
  const drawnAt = (index: number): ReactElement => {
    if (view.mounted[index] === 1) return elementAt(index);
    const row = rows[index]!;
    const above = index === 0 ? null : rows[index - 1]!;
    const height = view.heightOf(row.key);
    const join = joinOf(index);
    const kept = placeholders.current.get(row);
    if (kept !== undefined && kept.above === above && kept.join === join && kept.height === height) return kept.element;
    const element = <div {...wrapperOf(row, above, join)} data-row-empty="" key={row.key} style={{ height }} />;
    placeholders.current.set(row, { above, join, height, element });
    return element;
  };
  const sentinel = useRef<HTMLDivElement>(null);
  // After the owner sends: until then (performance.now()), the way down to the latest is the bottom.
  const following = useRef(0);
  const lastTop = useRef(0);
  const [showJump, setShowJump] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const firstKey = rows.find((row) => row.kind !== "caption")?.key ?? null;
  const lastKey = rows.at(-1)?.key ?? null;
  const prepend = useRef<{ readonly height: number; readonly top: number; readonly firstKey: string | null } | null>(null);
  const loadingEarlier = useRef(false);
  const jumpTimer = useRef<number | null>(null);

  // A tail that shrinks while you are at the bottom (a card resolving into a one-line outcome,
  // the pending row going) would clamp scrollTop and throw the transcript down in one frame,
  // and the next row would pull it back up. Instead the old height is held: after a card, until
  // the rows that follow fill it, or, while the run still works, until it moves on (the pending
  // row leaves; WORKING_HOLD_MS at most), else HOLD_MS; any other tail shrink just for this
  // frame. Whatever clamp is left then glides (--duration-enter, --ease-out; under reduced motion
  // it is instant). Closing a fold or a quiet chip is instant (plan 003): nothing is held.
  // `height` is the rows' own height (or the room already held), never a short chat stretched to
  // fill the view: holding that would scroll the chat away once the composer grows (adversary F1).
  const measured = useRef<{ readonly height: number; readonly top: number } | null>(null);
  // `endedAt`: the room a finished run's working line left, kept until a row comes after this last one.
  const hold = useRef<{ readonly timer: number; readonly height: number; readonly working: boolean; readonly endedAt?: string | null } | null>(null);
  const remember = useCallback(() => {
    const element = scroller.current;
    const root = content.current;
    // Not on a send's way down: that position is a moment of a glide, not where the reader rests.
    if (element && root && atBottom.current && following.current <= performance.now()) measured.current = { height: Math.max(naturalHeight(root), hold.current?.height ?? 0), top: element.scrollTop };
  }, []);
  // Every move the feed makes for you while anchored is instant in layout and glides on screen: the
  // content root is drawn where it was and eases home (transform only, --duration-enter,
  // --ease-out). One glide at a time: a new move starts from where the running one has got to,
  // so lines that keep coming retarget it and it never restarts from zero.
  const glideAnim = useRef<{ readonly animation: Animation; readonly from: number } | null>(null);
  /** Stops the running glide; how far (px) the content is still drawn from where it sits. */
  const takeGlide = useCallback((): number => {
    const running = glideAnim.current;
    const root = content.current;
    glideAnim.current = null;
    if (running === null || root === null || running.animation.playState !== "running") return 0;
    // One that hasn't drawn a frame yet (two moves in one frame) is still at its start.
    const transform = running.animation.pending ? null : getComputedStyle(root).transform;
    running.animation.cancel();
    return transform === null ? running.from : transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
  }, []);
  /**
   * Draws the content `from` px lower (positive) or higher than where it now sits, and glides it home.
   * Never lower than the scroller's bottom padding: a transform past it grows the scroll range, and
   * the view would no longer read as at the bottom (the jump pill showed mid-stream). A faster
   * stream lands that excess at once.
   */
  // The working line (the pending row, always last) under a reply that grows: the glide draws the
  // whole content where it was, so the line would dip by every streamed line and rise back. When
  // the growth is above it (`pin`), it is drawn against the glide on the same timing and holds
  // still; a move for anything else (the composer, a card docking) carries it along. Where no glide
  // runs (a chat shorter than the screen), followTail eases it from where it was instead.
  const tail = useRef<number | null>(null);
  const tailAnim = useRef<{ readonly animation: Animation; readonly from: number } | null>(null);
  const tailFrame = useRef<number | null>(null);
  /** The working line's own ease so far (px), and its row. */
  const tailNow = (): { readonly node: HTMLElement | null; readonly current: number } => {
    // The newest rows are never in a box (useFeedWindow `group`): a child of the root, found without walking every row.
    const node = content.current?.querySelector<HTMLElement>(':scope > [data-row-key="pending"]') ?? null;
    const running = tailAnim.current;
    if (node === null || running === null || running.animation.playState !== "running") return { node, current: 0 };
    const transform = running.animation.pending ? null : getComputedStyle(node).transform;
    return { node, current: transform === null ? running.from : transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42 };
  };
  const easeTail = (node: HTMLElement, from: number, motion: ReturnType<typeof readRowMotion>) => {
    tailAnim.current?.animation.cancel();
    tailAnim.current = null;
    if (Math.abs(from) < 0.5 || Math.abs(from) > (scroller.current?.clientHeight ?? 0)) return;
    tailAnim.current = { animation: node.animate([{ transform: `translateY(${from}px)` }, { transform: "translateY(0)" }], { duration: motion.enterMs, easing: motion.easeOut }), from };
  };
  /** `pinned`: the growth was above the working line, and this is how far the content was still drawn from its place (the glide carried over). */
  const glideFrom = useCallback((offset: number, pinned: number | null = null) => {
    const root = content.current;
    const element = scroller.current;
    if (!root || !element || typeof root.animate !== "function") return;
    const from = Math.min(offset, Number.parseFloat(getComputedStyle(element).paddingBottom) || 0);
    if (Math.abs(from) < 0.5 || Math.abs(from) > element.clientHeight) return;
    const motion = readRowMotion(root);
    if (motion.reduced) return;
    glideAnim.current = { animation: root.animate([{ transform: `translateY(${from}px)` }, { transform: "translateY(0)" }], { duration: motion.enterMs, easing: motion.easeOut }), from };
    // Created in the same call, so both start on the same frame and cancel out exactly: the line is
    // drawn where it was (its ease so far, plus the content's) less the content's new start.
    const { node, current } = tailNow();
    // A move for anything else carries it, its own ease restarted alongside so the two stay in step.
    if (node !== null && tail.current !== null && (pinned !== null || tailAnim.current !== null)) {
      easeTail(node, pinned === null ? current : current + pinned - from, motion);
      tailFrame.current = document.timeline.currentTime as number | null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Where the working line sits in the content now (box to box, its own ease left out); eases it there where no glide did. */
  const followTail = useCallback(() => {
    const root = content.current;
    const { node, current } = tailNow();
    if (root === null || node === null) {
      tail.current = null;
      return;
    }
    const offset = node.getBoundingClientRect().top - root.getBoundingClientRect().top - current;
    const before = tail.current;
    tail.current = offset;
    // A glide this frame already placed it, or one will: an anchored chat that scrolls follows its
    // growth with a glide (the observer, after this commit), and that glide pins the line.
    if (tailFrame.current !== null && tailFrame.current === document.timeline.currentTime) return;
    const element = scroller.current;
    const scrolls = element !== null && element.scrollHeight > element.clientHeight + 1 && hold.current === null;
    const shift = before === null ? 0 : offset - before;
    if (Math.abs(shift) < 0.5 || scrolls || !atBottom.current || !settled() || typeof node.animate !== "function") return;
    const motion = readRowMotion(root);
    if (!motion.reduced) easeTail(node, current - shift, motion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // From the first live commit, OPEN_SETTLE_MS before anything glides: opening a chat stays still.
  const liveSince = useRef<number | null>(null);
  const settled = () => liveSince.current !== null && performance.now() - liveSince.current >= OPEN_SETTLE_MS;

  const release = useCallback(() => {
    const element = scroller.current;
    const root = content.current;
    if (hold.current !== null) window.clearTimeout(hold.current.timer);
    hold.current = null;
    if (!element || !root || !root.style.minHeight) return;
    const before = element.scrollTop;
    const carried = takeGlide();
    root.style.minHeight = "";
    const delta = before - element.scrollTop;
    glideFrom(carried - (delta > 0 && delta <= element.clientHeight ? delta : 0));
    // Where the view now rests: a follow in the same callback measures from here, not from the held place.
    remember();
  }, [takeGlide, glideFrom, remember]);
  useEffect(
    () => () => {
      if (hold.current !== null) window.clearTimeout(hold.current.timer);
      glideAnim.current?.animation.cancel();
      tailAnim.current?.animation.cancel();
    },
    [],
  );

  // Glide only when the latest is close (≤ 1.5 screens); from far up, jump there at once. While a
  // send's glide runs, rows that grow under it retarget it instead of cutting it short.
  // `glide`: an anchored move made for you (P1 above); never during a send's glide.
  const scrollToBottom = useCallback((smooth: boolean, glide = false, pin = false) => {
    const element = scroller.current;
    if (!element) return;
    const sending = following.current > performance.now();
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const smoothly = (smooth || sending) && !prefersReducedMotion() && distance <= element.clientHeight * 1.5;
    if (smoothly || !glide || sending) {
      element.scrollTo({ top: element.scrollHeight, behavior: smoothly ? "smooth" : "auto" });
      return;
    }
    // Where the reader rested: a shrink has already clamped scrollTop by the time a layout effect runs.
    const before = measured.current?.top ?? element.scrollTop;
    const carried = takeGlide();
    element.scrollTo({ top: element.scrollHeight, behavior: "auto" });
    glideFrom(carried + element.scrollTop - before, pin ? carried : null);
    // A second move in this commit (the composer's, below) starts from here, its glide carried.
    remember();
  }, [takeGlide, glideFrom, remember]);

  // The pill never covers a card's buttons or its accounts (jumpPill.ts): while one is under it,
  // it steps aside (fades, takes no taps) until the next scroll moves it clear.
  const jumpPill = useRef<HTMLDivElement>(null);
  const [jumpAside, setJumpAside] = useState(false);
  const checkUnderJump = useCallback(() => {
    const pill = jumpPill.current;
    const feed = scroller.current;
    if (!pill || !feed || typeof document.elementsFromPoint !== "function") return;
    setJumpAside(jumpPillCovers(pill, feed, (x, y) => document.elementsFromPoint(x, y)));
  }, []);
  const onScroll = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    view.onScroll();
    requestAnimationFrame(checkUnderJump);
    const reached = element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK_PX;
    // On the way down after a send (never once the reader scrolls back up): still the bottom.
    const onTheWay = !reached && following.current > performance.now() && element.scrollTop >= lastTop.current - 1;
    if (reached || !onTheWay) following.current = 0;
    lastTop.current = element.scrollTop;
    const bottom = reached || onTheWay;
    atBottom.current = bottom;
    if (bottom) {
      if (jumpTimer.current !== null) window.clearTimeout(jumpTimer.current);
      jumpTimer.current = null;
      setShowJump(false);
      setUnseen(false);
      if (reached) remember();
    } else if (jumpTimer.current === null) {
      jumpTimer.current = window.setTimeout(() => {
        jumpTimer.current = null;
        if (!atBottom.current) setShowJump(true);
      }, JUMP_PILL_DELAY_MS);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remember, checkUnderJump]);
  useEffect(
    () => () => {
      if (jumpTimer.current !== null) window.clearTimeout(jumpTimer.current);
    },
    [],
  );
  useLayoutEffect(() => {
    if (showJump) checkUnderJump();
  }, [showJump, checkUnderJump]);

  // Rows that arrive while you watch rise or fade in (rowMotion.ts). The baseline is the first
  // live commit, so nothing animates on first render, from the cache or after a reconnect;
  // history paging and sync bursts are left out there. Runs before the effect below scrolls, so
  // it reads where you were.
  const known = useRef<RowSnapshot | null>(null);
  const live = chat?.sync.status === "live";
  // Only the scripted hello: read from the top, and no jump pill (there is nothing newer to jump to).
  const firstRunOnly = onlyFirstRun(rows);
  useLayoutEffect(() => {
    const previous = known.current;
    const next = live ? snapshotRows(rows, previous) : null;
    known.current = next;
    if (next === null) liveSince.current = null;
    else liveSince.current ??= performance.now();
    const root = content.current;
    if (previous === null || next === null || root === null) return;
    const element = scroller.current;
    const before = measured.current;
    if (element !== null && before !== null && atBottom.current) {
      const gone = departures(previous, next);
      const working = next.keys.has("pending");
      // The run ended: its working line goes a moment after the reply's last rows came (T3 says the
      // turn is over in a later message), and the chat would glide up for the reply, then back down
      // for the line. Its room stays instead, until the next rows fill it (the next send).
      const ended = previous.keys.has("pending") && !working && !gone.card;
      if (gone.any && !gone.disclosure) {
        root.style.minHeight = `max(100%, ${before.height}px)`;
        element.scrollTop = before.top;
        if (gone.card) {
          if (hold.current !== null) window.clearTimeout(hold.current.timer);
          hold.current = { timer: window.setTimeout(release, working ? WORKING_HOLD_MS : HOLD_MS), height: before.height, working };
        } else if (ended) {
          if (hold.current !== null) window.clearTimeout(hold.current.timer);
          hold.current = { timer: 0, height: before.height, working: false, endedAt: lastKey };
        } else if (hold.current === null || (hold.current.working && !working)) release();
      }
      // The run is going again under a held room (the answer to a card went in): it waits for the reply.
      if (working && hold.current !== null && !hold.current.working && hold.current.endedAt === undefined) {
        window.clearTimeout(hold.current.timer);
        hold.current = { timer: window.setTimeout(release, WORKING_HOLD_MS), height: hold.current.height, working: true };
      }
    }
    const entering = enteringRows(rows, previous, atBottom.current);
    if (entering.length === 0) return;
    const motion = readRowMotion(root);
    for (const row of entering) {
      const node = root.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(row.key)}"]`);
      if (node) animateRowEntrance(node, row, motion);
    }
  }, [rows, live, release]);

  // The owner sent while scrolled up (QA pass 2, B7): the chat goes down to the message and stays
  // there, so the reply and any card that follows show (a glide when close and motion is allowed,
  // else at once; the effect below then follows the new last row).
  const ownKeys = useRef<ReadonlySet<string> | null>(null);
  const ownSends = useState(createOwnSendKeys)[0];
  useLayoutEffect(() => {
    const keys = ownSends(rows, sentHere);
    const before = ownKeys.current;
    ownKeys.current = keys;
    if (before === null || atBottom.current || ![...keys].some((key) => !before.has(key))) return;
    following.current = performance.now() + FOLLOW_MS;
    lastTop.current = scroller.current?.scrollTop ?? 0;
    measured.current = null;
    atBottom.current = true;
    if (jumpTimer.current !== null) window.clearTimeout(jumpTimer.current);
    jumpTimer.current = null;
    setShowJump(false);
    setUnseen(false);
    scrollToBottom(true);
  }, [rows, sentHere, scrollToBottom]);

  // Older rows were prepended: keep the reader's position. The row in view is read as the page
  // renders, before the commit adds it (a scroll that went on after the load was asked for, by
  // keyboard, a phone's pull or momentum, is where the reader is now), and held there after.
  const committedRows = useRef(rows);
  const prependFrom = useRef<{ readonly firstKey: string | null; readonly anchor: ReadonlyArray<HeldRow> | null } | null>(null);
  if (prepend.current !== null && prepend.current.firstKey !== firstKey && prependFrom.current?.firstKey !== firstKey) {
    prependFrom.current = { firstKey, anchor: view.anchorIn(committedRows.current) };
  }
  useLayoutEffect(() => {
    committedRows.current = rows;
  });
  useLayoutEffect(() => {
    const element = scroller.current;
    const saved = prepend.current;
    if (!element || !saved || saved.firstKey === firstKey) return;
    const anchor = prependFrom.current?.firstKey === firstKey ? prependFrom.current.anchor : null;
    // By the window's model: a held row may sit in a spacer, with no element of its own.
    if (anchor === null || !holdAt(anchor, element, view.topOf)) element.scrollTop = saved.top + (element.scrollHeight - saved.height);
    prepend.current = null;
    prependFrom.current = null;
  }, [firstKey]);

  // A new last row: follow it while anchored, else badge the jump pill. (Older rows arriving at
  // the top change the count, not the last key, and never badge.)
  const seenLastKey = useRef(lastKey);
  useLayoutEffect(() => {
    // New rows take the room a finished run left; what they don't fill stays held for the reply
    // (a send never glides the chat down first), until the rows fill it or WORKING_HOLD_MS.
    const room = hold.current;
    if (room?.endedAt !== undefined && room.endedAt !== lastKey) {
      window.clearTimeout(room.timer);
      if (content.current === null || naturalHeight(content.current) >= room.height - 0.5) release();
      else hold.current = { timer: window.setTimeout(release, WORKING_HOLD_MS), height: room.height, working: true };
    }
    if (atBottom.current) scrollToBottom(false, settled(), true);
    else if (seenLastKey.current !== null && lastKey !== seenLastKey.current) setUnseen(true);
    seenLastKey.current = lastKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastKey, rows.length, scrollToBottom]);

  // The floating composer grew or shrank (a card docking or leaving, the queue tray, a note):
  // stay anchored, whatever else runs (a held room, a send's glide). Taller: the composer takes
  // the room held under the last row first (the working line's, the last card's), and the chat
  // glides up by the rest, only as far as it overflows (a short chat stays in view). Shorter
  // because a card left (DOCK_LEFT_EVENT): its room is held like a card's in the feed, so the reply
  // lands in it and nothing moves down and back up; shorter otherwise (a card folded): the chat
  // glides down with it. The composer's own lines (you typing, pasting, deleting:
  // ComposerHandle.fieldGrowth) keep you at the newest row too, never with a glide: taller, the
  // held room takes them first and the chat moves up by the rest in the same frame (the field
  // grows at once, so the newest row rides on its top edge); shorter, the browser's own clamp
  // keeps the bottom. Scrolled up, nothing here moves you.
  const shownInset = useRef(props.bottomInset);
  const shownGrowth = useRef(props.fieldGrowth ?? 0);
  const cardLeftAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    const onLeft = () => {
      cardLeftAt.current = performance.now();
    };
    window.addEventListener(DOCK_LEFT_EVENT, onLeft);
    return () => window.removeEventListener(DOCK_LEFT_EVENT, onLeft);
  }, []);
  useLayoutEffect(() => {
    const change = props.bottomInset - shownInset.current;
    const own = (props.fieldGrowth ?? 0) - shownGrowth.current;
    shownInset.current = props.bottomInset;
    shownGrowth.current = props.fieldGrowth ?? 0;
    const element = scroller.current;
    const root = content.current;
    if (change === 0 || element === null || root === null || !atBottom.current) return;
    const typing = Math.abs(change - own) <= 1;
    if (!settled()) {
      element.scrollTo({ top: element.scrollHeight });
      return;
    }
    const before = measured.current?.top ?? element.scrollTop;
    // A glide under way (a reply streaming in) carries on from where it is: typing adds no motion.
    const carried = typing ? 0 : takeGlide();
    const natural = naturalHeight(root);
    const room = hold.current;
    if (change < 0 && performance.now() - cardLeftAt.current < DOCK_LEFT_MS) {
      if (room !== null) window.clearTimeout(room.timer);
      const working = known.current?.keys.has("pending") === true;
      const height = Math.max(natural, room?.height ?? 0) - change;
      hold.current = { timer: window.setTimeout(release, working ? WORKING_HOLD_MS : HOLD_MS), height, working };
      root.style.minHeight = `max(100%, ${height}px)`;
    } else if (change > 0 && room !== null) {
      const left = room.height - change;
      if (left > natural + 0.5) {
        hold.current = { ...room, height: left };
        root.style.minHeight = `max(100%, ${left}px)`;
      } else {
        window.clearTimeout(room.timer);
        hold.current = null;
        root.style.minHeight = "";
      }
    }
    element.scrollTo({ top: element.scrollHeight });
    if (!typing) glideFrom(carried + element.scrollTop - before);
    remember();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.bottomInset, props.fieldGrowth, takeGlide, glideFrom, remember, release]);

  // Streaming growth (same rows, taller content). A held footprint the rows have grown past is
  // let go (nothing clamps then). The view itself getting shorter (a phone keyboard, a rotation)
  // keeps the latest in sight in the same frame, without a glide: border-box, so the composer's
  // padding is left to the effect above. Only growth of the rows pins the working line.
  useEffect(() => {
    const element = content.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const viewResized = entries.some((entry) => entry.target === scroller.current);
      if (hold.current !== null && naturalHeight(element) >= hold.current.height - 0.5) release();
      if (atBottom.current) scrollToBottom(false, settled() && !viewResized, !viewResized);
      followTail();
      remember();
    });
    observer.observe(element);
    if (scroller.current) observer.observe(scroller.current, { box: "border-box" });
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToBottom, release, remember, followTail]);

  // A chat that opens with new messages above the fold opens at the "New" line (useUnreadLine.ts).
  useOpenAtLine({ scroller, scope: props.actions.chatScope, ready: live && props.lineSettled !== false, away: () => void (atBottom.current = false) });
  // A chat that is only the scripted hello reads from its top: the hello never leaves the view (firstRunTop.ts).
  useFirstRunTop({ scroller, rows, ready: live, following: () => atBottom.current, away: () => void (atBottom.current = false) });

  // Where the content ended after this commit, for the next one's tail-shrink check. First, the
  // window: held where you read, and moved if the view needs it (after the feed's own scroll work).
  useLayoutEffect(() => {
    view.afterCommit();
    followTail();
    remember();
  });

  // Older pages for the find bar: like the sentinel's, the reader's place is kept.
  useImperativeHandle(
    props.handle,
    () => ({
      get scroller() {
        return scroller.current;
      },
      rows: view.shown,
      loadEarlier: async () => {
        const root = scroller.current;
        if (root === null || loadingEarlier.current) return "busy";
        loadingEarlier.current = true;
        prepend.current = { height: root.scrollHeight, top: root.scrollTop, firstKey };
        try {
          return await controller.loadEarlier();
        } finally {
          loadingEarlier.current = false;
        }
      },
    }),
    [controller, firstKey, view.shown],
  );

  // History paging from the top sentinel.
  const hasMore = chat?.history.hasMore === true;
  const historyLoading = chat?.history.loading === true;
  useEffect(() => {
    const target = sentinel.current;
    const root = scroller.current;
    if (!target || !root || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting) || loadingEarlier.current || isPrinting()) return;
        loadingEarlier.current = true;
        prepend.current = { height: root.scrollHeight, top: root.scrollTop, firstKey };
        void controller.loadEarlier().finally(() => {
          loadingEarlier.current = false;
        });
      },
      { root, rootMargin: "200px 0px 0px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, controller, firstKey]);

  // One message in the tab order, the arrow keys between them (messageRoving).
  useLayoutEffect(() => {
    if (scroller.current) seatRovingRow(scroller.current);
  }, [rows, view.version]);

  return (
    <ChatFilesProvider rows={rows} slug={props.filesSlug ?? null}>
    <MessageActionsProvider value={props.messageActions ?? null}>
    {/* On a computer the reach banner's room (ReachBanner --reach-banner-room) comes off the top of the scroll area: no row sits under it. */}
    <div className="relative min-h-0 flex-1 md:pt-[var(--reach-banner-room,0px)]" onKeyDown={(event) => scroller.current !== null && roveMessages(event.nativeEvent, scroller.current)}>
      <div
        aria-busy={historyLoading || undefined}
        aria-label="Conversation"
        // Under T3's header row on desktop (shell design §3); the phone header floats, with its solid canvas.
        className="relative h-full overflow-y-auto overscroll-contain px-6 pt-6 max-md:px-4 max-md:pt-[calc(env(safe-area-inset-top)+80px)] md:in-data-[reach-banner]:[mask-image:linear-gradient(to_bottom,transparent,black_24px)]"
        data-testid="chat-feed"
        onBlurCapture={view.onBlur}
        // A copy across messages says who said what (copyTranscript.ts).
        onCopyCapture={copyWithSpeakers}
        onFocusCapture={view.onFocus}
        onClickCapture={view.onPress}
        onKeyDownCapture={view.onPress}
        onPointerDownCapture={view.onPointerDown}
        onScroll={onScroll}
        ref={scroller}
        role="log"
        // The composer sits above the home indicator (theme.css --safe-bottom; 0 off phones).
        style={{ paddingBottom: `calc(${props.bottomInset}px + var(--safe-bottom, 0px))` }}
        tabIndex={-1}
      >
        {/* Its own layer for good: the anchored glide (transform) no longer repaints the whole feed as it starts and ends (frame-budget: paint -42% while streaming). */}
        <div className="mx-auto flex min-h-full w-full max-w-(--chat-max-width) flex-col will-change-transform" ref={content}>
          {/* Room for the reach banner on phones (ReachBanner's --reach-banner-h): inside the rows, so the bottom stays anchored when it comes and goes. */}
          <div aria-hidden="true" className="hidden shrink-0 max-md:block max-md:h-[var(--reach-banner-h,0px)]" />
          {/* Room for the find bar while it is open (FindBar): it covers no message at the top. */}
          <div aria-hidden="true" className="hidden h-12 shrink-0 in-data-[finding]:block max-md:h-16" />
          <div ref={sentinel} />
          {hasMore || historyLoading || chat?.history.error ? (
            <div className="mb-4 flex justify-center text-xs text-faint">
              {chat?.history.error ? (
                <button className="underline underline-offset-2 touch:min-h-11" onClick={() => void controller.loadEarlier()} type="button">
                  Couldn't load earlier messages · Retry
                </button>
              ) : historyLoading ? (
                <span className="inline-flex items-center gap-1.5">
                  <Spinner className="size-3.5" /> Loading earlier messages
                </span>
              ) : (
                <button className="hover:text-muted-foreground touch:min-h-11" onClick={() => void controller.loadEarlier()} type="button">
                  Load earlier messages
                </button>
              )}
            </div>
          ) : null}
          {rows.length === 0 ? props.empty : null}
          {view.group(drawnAt)}
        </div>
      </div>
      {showJump && !firstRunOnly ? (
        // The wrapper rises in, the inner one fades aside, the button presses (one motion
        // primitive per element: a transition-opacity beside enter-rise-lg replaced its rise,
        // MOTION-REVIEW F16). Centred with auto margins, which also holds in RTL.
        // Above the composer, but never above the feed's own top (a tall card docked on a short
        // screen, a large text size): --jump-room is the pill's height and a gap, and on a phone
        // the floating header's room too (the feed's top padding).
        <div
          className="absolute inset-x-0 z-10 mx-auto w-fit enter-rise-lg [--jump-room:3.25rem] max-md:[--jump-room:calc(env(safe-area-inset-top)+80px+3.25rem)]"
          data-aside={jumpAside || undefined}
          ref={jumpPill}
          style={{ bottom: `min(calc(${props.bottomInset + 12}px + var(--safe-bottom, 0px)), calc(100% - var(--jump-room)))` }}
        >
          <div className={cn("transition-opacity duration-(--duration-color) ease-(--ease-out)", jumpAside && "pointer-events-none opacity-0")}>
          <button
            className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-surface ps-2.5 pe-3 text-12.5 font-medium text-foreground shadow-float touch:h-11 max-md:text-sm"
            data-testid="jump-to-latest"
            tabIndex={jumpAside ? -1 : undefined}
            onClick={() => {
              scrollToBottom(true);
              setUnseen(false);
            }}
            type="button"
          >
            <ArrowDownIcon aria-hidden="true" className="size-3.5" />
            {unseen ? "New messages" : "Jump to latest"}
          </button>
          </div>
        </div>
      ) : null}
    </div>
    </MessageActionsProvider>
    </ChatFilesProvider>
  );
}
