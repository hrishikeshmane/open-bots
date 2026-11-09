/**
 * The scrolling conversation: rows from bot-kit rendered with bot-ui's pieces, anchored to the
 * bottom while you are there, a "Jump to latest" pill when you are not, and older history loaded
 * from a top sentinel without moving what you are reading.
 */
import { alwaysAllowLabel, assessDestination, folderRelativeTarget, linkIdOf, waitingSince, type BotFeedRow, type DestinationView } from "@open-bots/bot-kit/chat";
import { RULE_DAILY_CAP, visibleRuleBytes } from "@open-bots/bot-kit/control";
import { DraftCard, ApprovalCard, ErrorCard, NextTimeOffer, PlanCard, QuestionCard, SecretCard } from "@open-bots/bot-ui/chat/Cards";
import { AssistantBody, DayCaption, EventChip, PeerCaption, OutcomeLine, PendingRow, StepList, UserBubble, WorkedToggle, type BotIdentity } from "@open-bots/bot-ui/chat/FeedRows";
import { PendingApproval } from "@open-bots/bot-ui/chat/PendingApproval";
import { PendingUserInput } from "@open-bots/bot-ui/chat/PendingUserInput";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ArrowDownIcon, HourglassIcon } from "lucide-react";
import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { summarizeWorkSteps, type ApprovalDecision, type EnvironmentId } from "@open-bots/t3-adapter";

import { browserTimeZone, installZone, useRoutineClock } from "~/lib/routineClock";

import { FirstRunRow, type FirstRunContext } from "./FirstRun";
import { PrimaryOfferRow, type PrimaryOfferContext } from "./PrimaryOffer";
import { StarterOfferRow, type StarterOfferContext } from "./StarterOffer";
import { AttachmentStrip, HtmlArtifact } from "./Attachments";
import { ChatLinkRow } from "./ChatLinkRow";
import { ComputerShot } from "./ComputerShot";
import { ChatFilesProvider } from "./FileCards";
import { MessageActionsProvider, ReplyMessage, UserMessage, type MessageActions } from "./MessageRows";
import { ModelUnavailableCard, type ModelSwitchAction } from "./ModelSwitch";
import { ProposalRow, type ProposalContext } from "./ProposalRow";
import { AppRequestRow } from "./AppRequestRow";
import { HandoffAnswerRow, HandoffRow, PeerRow, type HandoffChatContext } from "./handoffChat";
import type { AppChatContext } from "./appChat";
import { useRowElements } from "./rowElements";
import { animateRowEntrance, departures, enteringRows, readRowMotion, snapshotRows, type RowSnapshot } from "./rowMotion";
import { rowSpacing } from "./spacing";
import type { ChatController } from "./useChat";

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
/** A composer change this small while you type in it is your own new line: the view keeps still. */
const TYPING_INSET_PX = 64;

/**
 * The keys of the messages sent from this device: still sending from this composer, or a steer
 * into the run whose id this tab sent (`sentHere`). A new one means the owner sent here while
 * scrolled up (QA pass 2, B7); a steer typed on another device never moves this one.
 */
export function ownSendKeys(rows: ReadonlyArray<BotFeedRow>, sentHere: ReadonlySet<string>): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.kind !== "user" || row.attribution !== null) continue;
    if (row.local === "sending" || (row.steered && sentHere.has(row.messageId))) keys.add(row.key);
  }
  return keys;
}

/** How tall the rows are without any held min-height (layout values: entrances don't count). */
function naturalHeight(root: HTMLElement): number {
  const last = root.lastElementChild as HTMLElement | null;
  return last ? last.offsetTop + last.offsetHeight - root.offsetTop : 0;
}
const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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
/** The minute, for "Waiting since" (re-renders once every 30 s, only the cards that show it). */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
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
  const now = useMinute();
  const clock = useRoutineClock();
  const info = "value" in clock ? clock.value : null;
  const zone = installZone(info);
  // Not before the launcher's clock is read (it would show this browser's time, then move).
  const since = clock.status === "loading" && info === null ? null : waitingSince(props.createdAt, now, { timeZone: zone });
  const text = since === null ? null : zone === browserTimeZone() ? since : `${since} (${zone})`;
  if (text === null) return null;
  return (
    <p className={cn("flex items-center gap-1.5 text-[12px] text-muted-foreground max-md:text-[13px]", !props.inline && "mt-1.5")} data-testid="card-waiting">
      <HourglassIcon aria-hidden className="size-3 shrink-0" />
      {text}
    </p>
  );
}

export type RowController = Pick<ChatController, "respond" | "respondEdited" | "answer" | "dismiss" | "answerSecret" | "toggleRun" | "loadWork" | "retryLocal" | "discardLocal" | "retryFullInput" | "stop" | "alwaysAllow">;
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
  return summarizeWorkSteps(steps.map((step) => ({ id: step.key, kind: step.icon, label: step.label, mono: step.mono, failed: step.status === "fail", app: step.app ? { slug: step.app.slug, label: step.app.label } : null, ...(step.files ? { files: step.files } : {}) }))).summary;
}

/**
 * What a folded turn did, after its time (review r1 SHOULD 4): one step in its own words ("Edited
 * MEMORY.md"), several in T3's summary ("Read 3 files and ran 2 commands"); thoughts alone say nothing.
 */
export function foldSummary(steps: Extract<BotFeedRow, { kind: "worked" }>["steps"]): string | null {
  const work = steps.filter((step) => step.icon !== "thought");
  if (work.length === 0) return null;
  const said = work.length === 1 ? [work[0]!.app?.label, work[0]!.label, work[0]!.mono].filter(Boolean).join(" ") : stepSummary(work);
  // A long chat's collapsed group (#26240) shows only its first step until loaded: say the rest.
  const more = work.reduce((sum, step) => sum + (step.deferred?.more ?? 0), 0);
  if (more === 0) return said;
  const rest = `${more.toLocaleString()} more ${more === 1 ? "step" : "steps"}`;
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
      if (row.cause === "model-unavailable") return inBot(<ModelUnavailableCard action={props.actions.modelSwitch} onRetry={props.actions.onRetryRun} row={row} />);
      return inBot(
        <ErrorCard
          onRetry={props.actions.onRetryRun}
          resetLabel={row.resetAt ? `Resets ${new Date(row.resetAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}` : null}
          row={row}
        />,
      );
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
        <PendingRow
          bot={bot}
          expanded={row.expanded}
          fallbackStartMs={props.sentAt}
          label={row.label}
          onToggle={row.runId ? () => controller.toggleRun(row.runId!) : undefined}
          progress={row.progress}
          startedAt={row.startedAt}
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
  readonly empty: ReactNode;
  /** A Bot's account and send history for its draft cards; null in a raw thread. */
  readonly drafts?: DraftDestinationContext | null | undefined;
  /** The Bot (its launcher id) whose inbox/ and out/ the chat's file cards open; null in a raw thread. */
  readonly filesSlug?: string | null | undefined;
  /** What a message's actions do (quote, send again, edit); null: no actions. */
  readonly messageActions?: MessageActions | null | undefined;
  /** The rows to show (the chat's, without the decisions the dock holds); default the controller's. */
  readonly rows?: ReadonlyArray<BotFeedRow> | undefined;
}) {
  const { controller } = props;
  const sourceRows = props.rows ?? controller.rows;
  const { chat } = controller;
  // A failed connector call's row shows only when its app needs signing in (connect from the chat),
  // and stays once shown: after Reconnect it says the app is signed in again.
  const apps = props.actions.apps ?? null;
  const shownAttention = useRef(new Set<string>());
  const rows = useMemo(() => {
    if (!sourceRows.some((row) => row.kind === "app-attention")) return sourceRows;
    return sourceRows.filter((row) => {
      if (row.kind !== "app-attention") return true;
      if (shownAttention.current.has(row.key)) return true;
      if (!(apps?.needsAttention(row.app) ?? false)) return false;
      shownAttention.current.add(row.key);
      return true;
    });
  }, [sourceRows, apps]);
  const { respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, sentAt, sentHere, fullFetch, retryFullInput, stop, alwaysAllow, ruleOffers } = controller;
  const handlers = useMemo(
    () => ({ respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, alwaysAllow }),
    [respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, alwaysAllow],
  );
  const approvalInputs = useMemo(() => [fullFetch, ruleOffers] as const, [fullFetch, ruleOffers]);
  // One element per row object (rowElements.ts): a streamed update makes only the changed row's.
  const draftInputs = useMemo(() => [props.drafts, fullFetch, ruleOffers] as const, [props.drafts, fullFetch, ruleOffers]);
  // Your newest sent message (Edit): its row and the one before re-render when you send. A reply
  // that was the newest when it first showed never folds (decided once per row key, so a new reply
  // re-renders no other row).
  const lastUserKey = rows.findLast((row) => row.kind === "user" && row.local === null)?.key ?? null;
  const newestReplyKey = rows.findLast((row) => row.kind === "assistant")?.key ?? null;
  const openReplies = useRef(new Map<string, boolean>());
  const openReply = (key: string) => {
    let open = openReplies.current.get(key);
    if (open === undefined) {
      open = key === newestReplyKey;
      openReplies.current.set(key, open);
    }
    return open;
  };
  const rowElements = useRowElements(
    rows,
    [props.actions, props.bot, handlers, props.environmentId],
    (row) =>
      row.kind === "pending"
        ? sentAt
        : row.kind === "draft"
          ? draftInputs
          : row.kind === "approval" || (row.kind === "outcome" && row.closedRequestId)
            ? approvalInputs
            : row.kind === "user"
              ? row.key === lastUserKey
              : row.kind === "assistant"
                ? openReply(row.key)
                : null,
    (row, above) => (
      <div className={cn("flex flex-col", rowSpacing(row, above))} data-message-id={linkIdOf(row) ?? undefined} data-row={row.kind} data-row-key={row.key} key={row.key}>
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
          ruleOffers={row.kind === "approval" || row.kind === "draft" || (row.kind === "outcome" && row.closedRequestId) ? ruleOffers : undefined}
          sentAt={row.kind === "pending" ? sentAt : null}
        />
      </div>
    ),
  );
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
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
  const measured = useRef<{ readonly height: number; readonly top: number } | null>(null);
  const hold = useRef<{ readonly timer: number; readonly height: number; readonly working: boolean } | null>(null);
  const remember = useCallback(() => {
    const element = scroller.current;
    const root = content.current;
    // Not on a send's way down: that position is a moment of a glide, not where the reader rests.
    if (element && root && atBottom.current && following.current <= performance.now()) measured.current = { height: root.getBoundingClientRect().height, top: element.scrollTop };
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
  const glideFrom = useCallback((offset: number) => {
    const root = content.current;
    const element = scroller.current;
    if (!root || !element || typeof root.animate !== "function") return;
    const from = Math.min(offset, Number.parseFloat(getComputedStyle(element).paddingBottom) || 0);
    if (Math.abs(from) < 0.5 || Math.abs(from) > element.clientHeight) return;
    const motion = readRowMotion(root);
    if (motion.reduced) return;
    glideAnim.current = { animation: root.animate([{ transform: `translateY(${from}px)` }, { transform: "translateY(0)" }], { duration: motion.enterMs, easing: motion.easeOut }), from };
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
    },
    [],
  );

  // Glide only when the latest is close (≤ 1.5 screens); from far up, jump there at once. While a
  // send's glide runs, rows that grow under it retarget it instead of cutting it short.
  // `glide`: an anchored move made for you (P1 above); never during a send's glide or a held footprint.
  const scrollToBottom = useCallback((smooth: boolean, glide = false) => {
    const element = scroller.current;
    if (!element) return;
    const sending = following.current > performance.now();
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const smoothly = (smooth || sending) && !prefersReducedMotion() && distance <= element.clientHeight * 1.5;
    if (smoothly || !glide || sending || hold.current !== null) {
      element.scrollTo({ top: element.scrollHeight, behavior: smoothly ? "smooth" : "auto" });
      return;
    }
    // Where the reader rested: a shrink has already clamped scrollTop by the time a layout effect runs.
    const before = measured.current?.top ?? element.scrollTop;
    const carried = takeGlide();
    element.scrollTo({ top: element.scrollHeight, behavior: "auto" });
    glideFrom(carried + element.scrollTop - before);
  }, [takeGlide, glideFrom]);

  // The pill never covers a card's buttons (design review r1, 390 wide): while a control of the
  // feed is under it, it steps aside (fades, takes no taps) until the next scroll moves it clear.
  const jumpPill = useRef<HTMLDivElement>(null);
  const [jumpAside, setJumpAside] = useState(false);
  const checkUnderJump = useCallback(() => {
    const pill = jumpPill.current;
    const feed = scroller.current;
    if (!pill || !feed || typeof document.elementsFromPoint !== "function") return;
    const rect = pill.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    const covered = [rect.left + 2, rect.left + rect.width / 2, rect.right - 2].some((x) =>
      document.elementsFromPoint(x, y).some((element) => !pill.contains(element) && feed.contains(element) && element.closest("button, a[href], [role=button], input, textarea, select") !== null),
    );
    setJumpAside(covered);
  }, []);
  const onScroll = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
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
      if (gone.any && !gone.disclosure) {
        root.style.minHeight = `max(100%, ${before.height}px)`;
        element.scrollTop = before.top;
        if (gone.card) {
          if (hold.current !== null) window.clearTimeout(hold.current.timer);
          hold.current = { timer: window.setTimeout(release, working ? WORKING_HOLD_MS : HOLD_MS), height: before.height, working };
        } else if (hold.current === null || (hold.current.working && !working)) release();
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
  useLayoutEffect(() => {
    const keys = ownSendKeys(rows, sentHere);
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

  // Older rows were prepended: keep the reader's position.
  useLayoutEffect(() => {
    const element = scroller.current;
    const saved = prepend.current;
    if (!element || !saved || saved.firstKey === firstKey) return;
    element.scrollTop = saved.top + (element.scrollHeight - saved.height);
    prepend.current = null;
  }, [firstKey]);

  // A new last row: follow it while anchored, else badge the jump pill. (Older rows arriving at
  // the top change the count, not the last key, and never badge.)
  const seenLastKey = useRef(lastKey);
  useLayoutEffect(() => {
    if (atBottom.current) scrollToBottom(false, settled());
    else if (seenLastKey.current !== null && lastKey !== seenLastKey.current) setUnseen(true);
    seenLastKey.current = lastKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastKey, rows.length, scrollToBottom]);

  // The floating composer grew or shrank (a card docking or leaving, the queue tray, multi-line
  // text): stay anchored. A new line you type moves the view at once; a card docking while you type glides.
  const shownInset = useRef(props.bottomInset);
  useLayoutEffect(() => {
    const change = props.bottomInset - shownInset.current;
    shownInset.current = props.bottomInset;
    if (!atBottom.current) return;
    const typing = document.activeElement?.closest("[data-testid=composer]") != null && Math.abs(change) < TYPING_INSET_PX;
    scrollToBottom(false, settled() && !typing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.bottomInset, scrollToBottom]);

  // Streaming growth (same rows, taller content). A held footprint the rows have grown past is
  // let go (nothing clamps then).
  useEffect(() => {
    const element = content.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (hold.current !== null && naturalHeight(element) >= hold.current.height - 0.5) release();
      if (atBottom.current) scrollToBottom(false, settled());
      remember();
    });
    observer.observe(element);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToBottom, release, remember]);

  // Where the content ended after this commit, for the next one's tail-shrink check.
  useLayoutEffect(() => remember());

  // Older pages for the find bar: like the sentinel's, the reader's place is kept.
  useImperativeHandle(
    props.handle,
    () => ({
      get scroller() {
        return scroller.current;
      },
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
    [controller, firstKey],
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
        if (!entries.some((entry) => entry.isIntersecting) || loadingEarlier.current) return;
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

  return (
    <ChatFilesProvider rows={rows} slug={props.filesSlug ?? null}>
    <MessageActionsProvider value={props.messageActions ?? null}>
    <div className="relative min-h-0 flex-1">
      <div
        aria-busy={historyLoading || undefined}
        aria-label="Conversation"
        // Under T3's header row on desktop (shell design §3); the phone header floats, with its solid canvas.
        className="h-full overflow-y-auto overscroll-contain px-6 pt-6 max-md:px-4 max-md:pt-[calc(env(safe-area-inset-top)+80px)]"
        data-testid="chat-feed"
        onScroll={onScroll}
        ref={scroller}
        role="log"
        style={{ paddingBottom: props.bottomInset }}
        tabIndex={-1}
      >
        <div className="mx-auto flex min-h-full w-full max-w-(--chat-max-width) flex-col" ref={content}>
          {/* Room for the reach banner on phones (ReachBanner's --reach-banner-h): inside the rows, so the bottom stays anchored when it comes and goes. */}
          <div aria-hidden="true" className="hidden shrink-0 max-md:block max-md:h-[var(--reach-banner-h,0px)]" />
          <div ref={sentinel} />
          {hasMore || historyLoading || chat?.history.error ? (
            <div className="mb-4 flex justify-center text-xs text-faint">
              {chat?.history.error ? (
                <button className="underline underline-offset-2 max-md:min-h-11" onClick={() => void controller.loadEarlier()} type="button">
                  Couldn't load earlier messages · Retry
                </button>
              ) : historyLoading ? (
                <span className="inline-flex items-center gap-1.5">
                  <Spinner className="size-3.5" /> Loading earlier messages
                </span>
              ) : (
                <button className="hover:text-muted-foreground max-md:min-h-11" onClick={() => void controller.loadEarlier()} type="button">
                  Load earlier messages
                </button>
              )}
            </div>
          ) : null}
          {rows.length === 0 ? props.empty : null}
          {rowElements}
        </div>
      </div>
      {showJump ? (
        // The wrapper rises in, the button presses (one motion primitive per element). Centred
        // with auto margins, which also holds in RTL.
        <div
          className={cn("absolute inset-x-0 z-10 mx-auto w-fit enter-rise-lg transition-opacity duration-150 ease-out", jumpAside && "pointer-events-none opacity-0")}
          data-aside={jumpAside || undefined}
          ref={jumpPill}
          style={{ bottom: props.bottomInset + 12 }}
        >
          <button
            className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-surface ps-2.5 pe-3 text-[12.5px] font-medium text-foreground shadow-float max-md:h-11 max-md:text-sm"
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
      ) : null}
    </div>
    </MessageActionsProvider>
    </ChatFilesProvider>
  );
}
