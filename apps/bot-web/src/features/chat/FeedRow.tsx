/**
 * One row of the chat feed: a bot-kit row drawn with bot-ui's pieces (bubbles, replies, chips,
 * cards, drafts, the worked fold and its steps), and what a card's buttons do. Feed.tsx scrolls
 * and windows these; the decisions dock and a group chat's dock draw the same rows.
 */
import { alwaysAllowLabel, assessDraftCard, folderRelativeTarget, isPlaceholderLabel, memoryEditLine, waitingSince, waitingSinceChangesAt, type BotFeedRow, type DestinationView } from "@open-bots/bot-kit/chat";
import { RULE_DAILY_CAP, visibleRuleBytes } from "@open-bots/bot-kit/control";
import { DraftCard, ApprovalCard, NextTimeOffer, PlanCard, QuestionCard, SecretCard } from "@open-bots/bot-ui/chat/Cards";
import { ContextBoundary, DayCaption, EventChip, PeerCaption, OutcomeLine, StepList, WorkedToggle, type BotIdentity } from "@open-bots/bot-ui/chat/FeedRows";
import { PendingApproval } from "@open-bots/bot-ui/chat/PendingApproval";
import { PendingUserInput } from "@open-bots/bot-ui/chat/PendingUserInput";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { HourglassIcon } from "lucide-react";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { summarizeWorkSteps, type ApprovalDecision, type EnvironmentId } from "@open-bots/t3-adapter";
import { browserTimeZone, installZone, useRoutineClock } from "~/lib/routineClock";
import { FirstRunRow, type FirstRunContext } from "./FirstRun";
import { PrimaryOfferRow, type PrimaryOfferContext } from "./PrimaryOffer";
import { StarterOfferRow, type StarterOfferContext } from "./StarterOffer";
import { HtmlArtifact } from "./Attachments";
import { ChatLinkRow } from "./ChatLinkRow";
import { ComputerShot } from "./ComputerShot";
import { ReplyMessage, UserMessage } from "./MessageRows";
import { FailureCard } from "./FailureCard";
import type { ModelSwitchAction } from "./ModelSwitch";
import { ProposalRow, type ProposalContext } from "./ProposalRow";
import { AppRequestRow } from "./AppRequestRow";
import { HandoffAnswerRow, HandoffRow, PeerRow, type HandoffChatContext } from "./handoffChat";
import type { AppChatContext } from "./appChat";
import { LivePendingRow } from "./PendingRow";
import { UnreadLine } from "./UnreadLine";
import type { HeldCards } from "./heldCards";
import type { ChatController } from "./useChat";
import { appLocale } from "@open-bots/bot-kit/locale";

export interface FeedActions {
  readonly onEditDraft: (row: Extract<BotFeedRow, { kind: "draft" }>) => void;
  /** Try again on the failed run `runId`'s card (bot-kit `tryAgainOf` says what it does). */
  readonly onRetryRun: (runId: string | null) => void | Promise<void>;
  /** For a run whose model isn't available here (FI-02): the switch the error card offers. */
  readonly modelSwitch?: ModelSwitchAction | null;
  /** The Settings row of the provider this chat runs on: where a sign-in refusal's Sign in lands. */
  readonly signInRow?: "claude" | "codex";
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

/** A draft's destination with its flags (bot-kit `assessDraftCard`): the account it goes out as and where the Bot sent before. */
export function assessDraft(row: DraftFeedRow, drafts: DraftDestinationContext | null): DestinationView {
  const account = drafts?.accountFor(row.draft.app.slug) ?? null;
  return assessDraftCard(row.draft, { account: account?.account ?? null, accounts: account?.accounts ?? 0, known: drafts?.known ?? null });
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

/** A draft card with its destination assessed (bot-kit `assessDraftCard`). */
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
  return summarizeWorkSteps(steps.map((step) => ({ id: step.key, kind: step.icon, label: step.label, mono: step.mono, failed: step.status === "fail", app: step.app ? { slug: step.app.slug, label: step.app.label } : null, ...(step.files ? { files: step.files } : {}), declined: step.declined ?? (step.refused ? "refused" : null) }))).summary;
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
  /** Only a docked approval gets it: what its Allow waits for, and where its file goes now. */
  readonly held?: HeldCards | undefined;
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
            leadsTo={props.held === undefined ? props.ruleOffers?.get(row.approval.requestId)?.leadsTo : props.held.place(row.approval.requestId, props.ruleOffers?.get(row.approval.requestId)?.leadsTo)}
            held={props.held?.of(row.approval.requestId)}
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
            leadsTo={props.ruleOffers?.get(row.approval.requestId)?.leadsTo}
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
      return inBot(<FailureCard modelSwitch={props.actions.modelSwitch} onRetry={() => props.actions.onRetryRun(row.runId)} row={row} settled={props.settled} signInRow={props.actions.signInRow} />);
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
