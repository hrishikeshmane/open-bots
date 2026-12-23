/**
 * The chat's inline cards, props only: draft (outbound connector call), approval, question,
 * secret, error and plan (docs/hld/mockup.html `.card`). bot-web passes the bot-kit row and the
 * commands; every card disables itself while its command is in flight and shows the error inline.
 */
import {
  assessDraftCard,
  shortDigest,
  shownApprovalTarget,
  buildAnswers,
  FULL_ACCESS_QUESTION,
  isQuestionAnswered,
  optionIndexForKey,
  optionLetter,
  questionTakesFocus,
  recommendedOption,
  seedDrafts,
  setCustomAnswer,
  toggleOption,
  type ApprovalAction,
  type BotFeedRow,
  type DestinationView,
  type FocusSite,
  type QuestionDraft,
} from "@open-bots/bot-kit/chat";
import type { ApprovalDecision, ChatAnswers } from "@open-bots/t3-adapter/types";
import {
  CheckIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FilePenIcon,
  FileTextIcon,
  GlobeIcon,
  HashIcon,
  KeyRoundIcon,
  ListChecksIcon,
  MailIcon,
  PowerIcon,
  SearchIcon,
  ShieldCheckIcon,
  TerminalIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { CheckboxMark } from "../components/checkbox";
import { InlineButton } from "../components/button";
import { Input } from "../components/input";
import { Kbd } from "../components/kbd";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/popover";
import { useCardMemory } from "../lib/cardMemory";
import { cn } from "../lib/utils";
import { BotMarkdown } from "../markdown/BotMarkdown";
import { appIcon, AppChip } from "./AppTile";
import { ChatCard, ChatCardBody, ChatCardButton, ChatCardFooter, ChatCardHeader, ChatCardMeta } from "./ChatCard";
import { DraftDestinationPanel } from "./Destination";
import { DiffText, DraftEditFields, EditedLine, editedInputText, useDraftEdit } from "./DraftEditor";

/** What a card shows of a target or a rule's scope: credentials masked (bot-kit `shownApprovalTarget`); the rule saved is the exact text. */
export const maskedText = (text: string): string => shownApprovalTarget(text).text;

/** A command the card runs; resolves to an error message, or null on success. */
export type CardCommand<A extends unknown[] = []> = (...args: A) => Promise<string | null>;

/** One command at a time per card: what runs (`busy`), and its error to show inline. */
export function useRunner() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (key: string, action: () => Promise<string | null>) => {
    if (busy !== null) return;
    setBusy(key);
    setError(null);
    try {
      const failure = await action();
      if (failure) setError(failure);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, run };
}

/**
 * A card the server closed with nobody's answer ("Interrupted: the server restarted", B13): what it
 * asked stays readable, the buttons go, and this line says nothing was decided.
 */
export function EndedLine(props: { readonly text: string; readonly detail: string }) {
  return (
    <p className="flex items-center gap-2 px-3.5 pt-2.5 pb-3 text-13 text-muted-foreground max-md:text-sm" data-testid="card-ended" role="status">
      <PowerIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>
        <span className="font-medium text-foreground">{props.text}</span> · {props.detail}
      </span>
    </p>
  );
}

export function CardError(props: { readonly error: string | null }) {
  if (!props.error) return null;
  return (
    <p className="px-3.5 pb-3 text-xs text-destructive-foreground max-md:text-13" role="alert">
      {props.error}
    </p>
  );
}

type DraftRow = Extract<BotFeedRow, { kind: "draft" }>;

/**
 * An outbound connector call as a draft (mockup "New email · Nothing sends until you approve"; one
 * that can't be approved any more drops that line).
 * Send = accept, Discard (⋯) = decline. Edit changes the text in place (DraftEditor; Send then
 * hands the edit over first, `onSendEdited`), "Ask for changes" (⋯) replies in chat instead; a
 * draft with no editable text keeps Edit = reply in chat. Where it goes sits right under the
 * header (DraftDestinationPanel): a risky destination needs a tap before Send works, one the app
 * doesn't show needs the full request opened first. An edit never changes where it goes.
 */
export const DraftCard = memo(function DraftCard(props: {
  readonly row: DraftRow;
  readonly onRespond: CardCommand<[ApprovalDecision]>;
  /** "Ask for changes": decline and say what to change in the composer (the card's Edit when its text can't be edited in place). */
  readonly onAskChanges?: (() => void) | undefined;
  /**
   * Send with the owner's edit (only the fields that differ): hands it over, then accepts. Without
   * it the text can't be edited in place.
   */
  readonly onSendEdited?: CardCommand<[Readonly<Record<string, string>>]> | undefined;
  /** True while the full tool input (over 16 KB) is being fetched. */
  readonly loadingFull?: boolean | undefined;
  /** The full input could not be fetched: offer Retry instead of a disabled Send. */
  readonly fullFailed?: boolean | undefined;
  readonly onRetryFull?: (() => void) | undefined;
  /** Kept for callers; the destination's "As" row names the account a post goes out as. */
  readonly botName?: string | undefined;
  /**
   * Where it goes with its flags (bot-kit `assessDestination` with the account and the Bot's
   * known destinations). Without it, the draft's own destination with no context: every
   * destination counts as new.
   */
  readonly destination?: DestinationView | undefined;
  /** "Always allow" for a send to this destination (a destination rule), or "Allow next time" (AlwaysAllowOffer). */
  readonly alwaysAllow?: AlwaysAllowOffer | null | undefined;
  /** Why this send never gets "Always allow" (the launcher's: a channel, a DM, an outside address…). */
  readonly ruleNote?: string | null | undefined;
  /** The chat it is in (`<environment>|<thread>`): what it remembers across remounts is kept under it, never by request id alone (ids may restart per session). Without it, nothing is remembered. */
  readonly memoryScope?: string | null | undefined;
}) {
  const { draft, approval } = props.row;
  const { busy, error, run } = useRunner();
  const titleId = useId();
  const requestId = useId();
  const AppIcon = draft.kind === "email" ? MailIcon : draft.kind === "message" ? HashIcon : appIcon(draft.app.icon);
  const disabled = busy !== null || !approval.live;
  const where = useMemo(() => props.destination ?? assessDraftCard(draft), [props.destination, draft]);
  // A confirmation holds for the destination it was given to: a changed input asks again.
  const whereKey = `${where.status}|${where.summary}|${where.keys.join(",")}`;
  // Kept per request across remounts (the dock remounts a card on a layout change): lib/cardMemory.
  const memoryKey = props.memoryScope ? `${props.memoryScope}|draft:${approval.requestId}` : null;
  const keyOf = (part: string) => (memoryKey === null ? null : `${memoryKey}:${part}`);
  const [confirmedFor, setConfirmedFor] = useCardMemory<string | null>(keyOf("confirmed"), null);
  const confirmed = confirmedFor === whereKey;
  const { request } = props.row;
  const [open, setOpen] = useCardMemory(keyOf("open"), false);
  // A review holds for the request it was given to (this destination, this input) and never for
  // a preview: when the full input arrives, it needs a look of its own (Fable r1).
  const reviewKey = request.inputTruncated ? null : `${whereKey}|${shortDigest(request.input ?? "")}`;
  const [reviewedFor, setReviewedFor] = useCardMemory<string | null>(keyOf("reviewed"), null);
  const reviewed = reviewKey !== null && reviewedFor === reviewKey;
  const showRequest = () => {
    setOpen(true);
    if (reviewKey !== null) setReviewedFor(reviewKey);
  };
  // Edited in place: only on a live card the feed found text to edit in, with a way to hand it over.
  const editable = props.onSendEdited && approval.live && !props.row.ended ? (props.row.editable ?? null) : null;
  const edit = useDraftEdit(editable, memoryKey);
  const changed = Object.keys(edit.changed).length > 0;
  const subjectField = editable?.fields.find((field) => !field.multiline) ?? null;
  const bodyField = editable?.fields.find((field) => field.multiline) ?? null;
  const subjectEdited = subjectField !== null && edit.changed[subjectField.key] !== undefined;
  const bodyEdited = bodyField !== null && edit.changed[bodyField.key] !== undefined;
  const blocked =
    where.needsReview && !reviewed
      ? where.status === "resolved"
        ? "Read the full request first: the card can't account for all of it"
        : "Open View full request first: this app doesn't show where it goes"
      : where.needsConfirm && !confirmed
        ? "Confirm the destination first"
        : null;
  return (
    <ChatCard aria-labelledby={titleId} data-testid="draft-card">
      <ChatCardHeader end={<AppChip app={draft.app} />} icon={<AppIcon />} subtitle={props.row.ended ? undefined : draft.subtitle} title={draft.title} titleId={titleId} />
      <DraftDestinationPanel
        confirmed={confirmed}
        disabled={disabled || Boolean(props.row.ended)}
        onConfirm={() => setConfirmedFor(confirmed ? null : whereKey)}
        onReview={showRequest}
        requestOpen={open}
        reviewed={reviewed}
        view={where}
      />
      <ChatCardBody data-edited={changed || undefined}>
        {editable !== null && edit.editing ? (
          <>
            <DraftEditFields disabled={disabled} editable={editable} state={edit} />
            {changed ? <EditedLine botName={props.botName} disabled={disabled} onReset={edit.reset} /> : null}
          </>
        ) : (
          <>
            {subjectEdited ? (
              <ChatCardMeta>
                <DiffText after={edit.values[subjectField!.key]!} before={subjectField!.value} testId="draft-diff-subject" />
              </ChatCardMeta>
            ) : draft.subject ? (
              <ChatCardMeta>{draft.subject}</ChatCardMeta>
            ) : null}
            {bodyEdited ? (
              // A tap on the text opens it again.
              <p className="cursor-text" data-testid="draft-diff" onClick={disabled ? undefined : () => edit.setEditing(true)}>
                <DiffText after={edit.values[bodyField!.key]!} before={bodyField!.value} />
              </p>
            ) : draft.body ? (
              <p
                className={cn("max-h-40 overflow-auto whitespace-pre-line [overflow-wrap:anywhere] [scrollbar-width:thin]", editable !== null && !disabled && "cursor-text")}
                data-testid="draft-body"
                dir="auto"
                onClick={editable !== null && !disabled ? () => edit.setEditing(true) : undefined}
              >
                {draft.body}
              </p>
            ) : props.fullFailed ? (
              <p className="text-muted-foreground" role="alert">
                Couldn't load the full draft.{" "}
                {props.onRetryFull ? (
                  <button className="font-medium text-foreground underline underline-offset-2 touch:min-h-11" onClick={props.onRetryFull} type="button">
                    Retry
                  </button>
                ) : null}
              </p>
            ) : (
              <p className="text-muted-foreground">{props.loadingFull ? "Loading the full draft…" : props.row.needsFullInput ? "The draft is too long to preview here." : "This card can't show its text."}</p>
            )}
            {changed ? <EditedLine botName={props.botName} disabled={disabled} onReset={edit.reset} /> : null}
          </>
        )}
      </ChatCardBody>
      {open ? (
        <ChatCardBody className="grid gap-1" data-testid="draft-request" id={requestId}>
          <div className="text-12 text-muted-foreground">
            {[request.tool, request.inputLabel, changed ? "with your edit" : null].filter(Boolean).join(" · ")}
            {request.inputTruncated ? (props.fullFailed ? " (preview: couldn't load the rest)" : " (preview, loading the rest…)") : null}
          </div>
          {request.input !== null ? (
            // Once edited: what will go, the Bot's arguments with your text in place.
            <pre className="max-h-72 overflow-auto rounded-lg bg-control px-2.5 py-2 font-mono text-12 leading-relaxed whitespace-pre-wrap break-all text-foreground">{changed && editable !== null ? editedInputText(editable, edit.changed) : request.input}</pre>
          ) : (
            <p className="text-12.5 text-muted-foreground">The provider sent no arguments with this request.</p>
          )}
        </ChatCardBody>
      ) : null}
      {props.row.ended ? (
        <EndedLine detail={`Nothing was ${draft.kind === "message" ? "posted" : "sent"}; ask ${props.botName ?? "the Bot"} again to send it.`} text={props.row.ended} />
      ) : (
      <ChatCardFooter note={approval.live ? null : "Asked in an earlier session"} stack>
        {/* Every size (an approval card's toggle hides on phones): an unshown destination needs it. */}
        <button
          aria-controls={open ? requestId : undefined}
          aria-expanded={open}
          className="me-auto text-xs text-muted-foreground hover:text-foreground touch:min-h-11 max-md:text-13"
          data-testid="draft-view-request"
          onClick={() => (open ? setOpen(false) : showRequest())}
          type="button"
        >
          {open ? "Hide request" : "View full request"}
        </button>
        <Menu>
          <MenuTrigger
            render={
              <ChatCardButton aria-label="More actions" disabled={disabled} icon>
                <EllipsisIcon className="size-4" />
              </ChatCardButton>
            }
          />
          <MenuPopup align="start">
            <MenuItem data-testid="draft-discard" onClick={() => void run("discard", () => props.onRespond("decline"))} variant="destructive">
              Discard {draft.kind === "email" ? "email" : draft.kind === "message" ? "post" : "draft"}
            </MenuItem>
            {/* Edited in place, the old Edit stays here: say what to change and let the Bot redo it. */}
            {editable !== null && props.onAskChanges ? (
              <MenuItem data-testid="draft-ask-changes" onClick={props.onAskChanges}>
                Ask for changes
              </MenuItem>
            ) : null}
            {/* A permanent rule is a deliberate act: in "⋯", its exact scope in its label (simplify §6 row 4). Not with an edit waiting: it would send the Bot's text. */}
            {props.alwaysAllow && !props.alwaysAllow.next ? (
              <AlwaysAllowItem disabled={busy !== null || blocked !== null || !approval.live || changed} offer={props.alwaysAllow} onSelect={() => void run("always", props.alwaysAllow!.onAlwaysAllow)} testId="draft-always-allow" />
            ) : null}
          </MenuPopup>
        </Menu>
        {editable !== null ? (
          <ChatCardButton aria-expanded={edit.editing} data-testid="draft-edit" disabled={disabled} onClick={() => edit.setEditing(!edit.editing)}>
            {edit.editing ? "Done" : "Edit"}
          </ChatCardButton>
        ) : props.onAskChanges ? (
          <ChatCardButton data-testid="draft-edit" disabled={disabled} onClick={props.onAskChanges}>
            Edit
          </ChatCardButton>
        ) : null}
        <ChatCardButton
          className="min-w-0"
          data-testid="draft-send"
          data-edited={changed || undefined}
          disabled={disabled || (props.row.needsFullInput && !draft.body) || blocked !== null}
          onClick={() => void run("send", () => (changed && props.onSendEdited ? props.onSendEdited(edit.changed) : props.onRespond("accept")))}
          title={blocked ?? (where.status === "resolved" ? where.sendTitle : undefined)}
          tone="primary"
        >
          <span className="truncate">{busy === "send" ? `${where.sending}…` : where.sendLabel}</span>
        </ChatCardButton>
      </ChatCardFooter>
      )}
      {/* It can't be answered any more (its session ended, or the server closed it): "Allow next time" can still save its rule. */}
      {props.alwaysAllow?.next && !approval.live ? <NextTimeOffer disabled={blocked !== null} disabledReason={blocked} inCard offer={props.alwaysAllow} /> : null}
      {!props.alwaysAllow && props.ruleNote && !props.row.ended ? (
        <p className="px-3.5 pb-3 text-xs text-muted-foreground" data-testid="draft-rule-note">
          No "Always allow" here. {props.ruleNote.charAt(0).toUpperCase()}{props.ruleNote.slice(1)}.
        </p>
      ) : null}
      <CardError error={error} />
    </ChatCard>
  );
});

export type ApprovalRow = Extract<BotFeedRow, { kind: "approval" }>;

/**
 * "Always allow" on a card (saved rules, docs/hld/saved-rules.md): offered by the launcher for
 * this card, with the exact bytes the rule would match (shown verbatim, monospace, never
 * summarized). `next`: the card can't be answered any more (its session ended, or the server
 * closed it with nobody's answer), so it offers "Allow next time" (NextTimeOffer: the rule only;
 * the card itself is not answered).
 */
export interface AlwaysAllowOffer {
  readonly exact: string;
  /** The item's label with its scope ("Always allow edits to notes/today.md", bot-kit `alwaysAllowLabel`). */
  readonly label?: string;
  readonly note?: string | null;
  readonly next?: boolean;
  /** "Allow next time" whose rule is saved already: the card says so instead of offering it again. */
  readonly saved?: boolean;
  /**
   * Offered as its own button beside Allow once (never in "⋯"), with this label and test id: a
   * browser site's "Allow for this site". Unset: "Always allow".
   */
  readonly button?: { readonly label: string; readonly testId: string };
  readonly onAlwaysAllow: CardCommand;
}

/**
 * Enter never means Always allow (simplify §6 tests): on that item Enter does nothing, so a rule
 * is saved only by a click, a tap or Space, never by the key that sends and answers elsewhere.
 */
export function refuseEnter(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Enter") return;
  event.preventDefault();
  (event as typeof event & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
}

/**
 * "Always allow" as a "⋯" item (T3's approval options with a warning): the scope in its label, the
 * exact bytes as its description with a warning icon. Never a default focus, never Enter's.
 */
export function AlwaysAllowItem(props: { readonly offer: AlwaysAllowOffer; readonly disabled: boolean; readonly onSelect: () => void; readonly testId: string }) {
  const { offer } = props;
  return (
    <MenuItem
      aria-description={`Saves a rule for exactly: ${maskedText(offer.exact)}`}
      className="items-start"
      data-decision="always"
      data-testid={props.testId}
      disabled={props.disabled}
      onClick={props.onSelect}
      onKeyDown={refuseEnter}
      title={`Saves a rule for exactly: ${maskedText(offer.exact)}`}
    >
      <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 text-warning" />
      <span className="grid min-w-0 gap-0.5">
        <span className="whitespace-normal [overflow-wrap:anywhere]" data-testid="always-allow-label">
          {offer.label ?? "Always allow"}
        </span>
        <span className="text-xs whitespace-normal text-muted-foreground" data-testid="approval-always-exact">
          Saves a rule for exactly <span className="font-mono break-all text-foreground">{maskedText(offer.exact)}</span>, and nothing else.
          {offer.note ? <> {offer.note}</> : null}
        </span>
      </span>
    </MenuItem>
  );
}

/** The line under a card that says what the rule is for, word for word. */
function AlwaysAllowLine(props: { readonly offer: AlwaysAllowOffer }) {
  const { offer } = props;
  return (
    <p className="px-3.5 pb-3 text-xs text-muted-foreground" data-testid="approval-always-exact">
      {offer.button?.label ?? "Always allow"} saves a rule for exactly <span className="font-mono break-all text-foreground">{maskedText(offer.exact)}</span>, and nothing else.
      {offer.note ? <> {offer.note}</> : null}
    </p>
  );
}

/**
 * "Allow next time" on a card the server closed with nobody's answer (a restart's read-only card,
 * or the line a Stop left where the card was): it saves the rule the card would have, for exactly
 * the bytes shown, and answers nothing. Once saved, it says so. `inCard`: inside a card's frame.
 */
export function NextTimeOffer(props: { readonly offer: AlwaysAllowOffer; readonly inCard?: boolean; readonly disabled?: boolean; readonly disabledReason?: string | null }) {
  const { offer } = props;
  const { busy, error, run } = useRunner();
  const frame = props.inCard ? "px-3.5 pb-3" : "mt-1.5";
  if (offer.saved) {
    return (
      <p className={cn("flex items-start gap-1.5 text-xs text-muted-foreground max-md:text-13", frame)} data-testid="next-time-saved" role="status">
        <CheckIcon aria-hidden="true" className="mt-px size-3.5 shrink-0 text-success" />
        <span>
          Rule saved: next time, exactly <span className="font-mono break-all text-foreground">{maskedText(offer.exact)}</span> is allowed without asking.
        </span>
      </p>
    );
  }
  return (
    <div className={cn("grid gap-1.5", frame)} data-testid="next-time-offer">
      <div className="flex items-center gap-2">
        <ChatCardButton
          className="max-md:flex-none"
          data-decision="always"
          data-testid="next-time-allow"
          disabled={busy !== null || props.disabled === true}
          onClick={() => void run("always", offer.onAlwaysAllow)}
          title={props.disabledReason ?? `Saves a rule for exactly: ${maskedText(offer.exact)}`}
          tone="secondary"
        >
          {busy === "always" ? "Allow next time…" : "Allow next time"}
        </ChatCardButton>
      </div>
      <p className="text-xs text-muted-foreground max-md:text-13" data-testid="approval-always-exact">
        Saves a rule for exactly <span className="font-mono break-all text-foreground">{maskedText(offer.exact)}</span>, and nothing else: the next time the Bot asks for it, it's allowed. Nothing runs now.
        {offer.note ? <> {offer.note}</> : null}
      </p>
      {error ? (
        <p className="text-xs text-destructive-foreground max-md:text-13" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const KIND_ICON: Readonly<Record<string, typeof TerminalIcon>> = {
  command: TerminalIcon,
  "file-change": FilePenIcon,
  "file-read": FileTextIcon,
};

/**
 * Why it asks, under the target: the request's own words, as the Bot put them (plain text, already
 * capped by bot-kit `approvalReason`). Never what the card is judged by: the target is.
 */
export function ApprovalReason(props: { readonly reason: string; readonly className?: string }) {
  return (
    <p className={cn("line-clamp-3 text-xs text-muted-foreground [overflow-wrap:anywhere] max-md:text-13", props.className)} data-testid="approval-reason" dir="auto">
      The Bot says: {props.reason}
    </p>
  );
}

/**
 * A full-access chat that still asks (T3 #22546, TimelinePendingApprovalRow.tsx @ 9e09926d97): the
 * provider's own reason, muted, and "Why am I being asked this?" with the plain answer in a
 * popover (hover or tap). The words come from bot-kit `fullAccessAsk`.
 */
export function FullAccessWhy(props: { readonly fullAccess: { readonly why: string; readonly reason: string | null }; readonly className?: string }) {
  return (
    <span className={cn("flex min-w-0 flex-col items-start gap-0.5 text-xs text-muted-foreground max-md:text-13", props.className)} data-testid="approval-full-access">
      {props.fullAccess.reason ? (
        <span className="select-text [overflow-wrap:anywhere]" data-testid="approval-full-access-reason" dir="auto">
          {props.fullAccess.reason}
        </span>
      ) : null}
      <Popover>
        <PopoverTrigger className="touch:min-h-11" data-testid="approval-full-access-why" openOnHover render={<InlineButton tone="muted" />}>
          {FULL_ACCESS_QUESTION}
        </PopoverTrigger>
        <PopoverPopup aria-label={FULL_ACCESS_QUESTION} className="max-w-[min(22rem,calc(100vw-2rem))] whitespace-normal" side="top" tooltipStyle>
          <span data-testid="approval-full-access-answer">{props.fullAccess.why}</span>
        </PopoverPopup>
      </Popover>
    </span>
  );
}

/** Where an edit is really written when a link leads its path elsewhere (the launcher looked): said whole, beside the path the Bot gave. */
export function LeadsTo(props: { readonly place: string; readonly className?: string }) {
  return (
    <p className={cn("text-xs text-warning-foreground [overflow-wrap:anywhere] max-md:text-13", props.className)} data-testid="approval-leads-to" dir="auto">
      A link in this path leads to <span className="font-mono">{shownApprovalTarget(props.place).text}</span>
    </p>
  );
}

/** Allow once / Always allow / Deny (Always allow never shows for connector tools). */
export const ApprovalCard = memo(function ApprovalCard(props: {
  readonly row: ApprovalRow;
  readonly onRespond: CardCommand<[ApprovalDecision]>;
  /** True while the call's full input (over 16 KB on the wire) is being fetched. */
  readonly loadingFull?: boolean | undefined;
  /** The full input could not be fetched: Allow stays off, with Retry. */
  readonly fullFailed?: boolean | undefined;
  readonly onRetryFull?: (() => void) | undefined;
  /** "Always allow" or, for a card whose session ended, "Allow next time" (AlwaysAllowOffer). */
  readonly alwaysAllow?: AlwaysAllowOffer | null | undefined;
  /** An edit's real place, when a link leads its path there (LeadsTo). */
  readonly leadsTo?: string | null | undefined;
}) {
  const { row } = props;
  const { request } = row;
  const { busy, error, run } = useRunner();
  const [full, setFull] = useState(false);
  const titleId = useId();
  const requestId = useId();
  const Icon = row.app ? appIcon(row.app.icon) : row.web === "search" ? SearchIcon : row.web !== null ? GlobeIcon : (KIND_ICON[row.approval.requestKind] ?? ShieldCheckIcon);
  const disabled = busy !== null || !row.approval.live;
  // Nothing is allowed unseen: while the arguments are only a preview, only Deny works.
  const unseen = row.needsFullInput;
  const label = (action: ApprovalAction) => (busy === action.decision ? `${action.label}…` : action.label);
  // One decision row (FLOW-WALK A9): Deny, then any session grant, the primary pill last.
  const actions = row.ended ? [] : row.actions;
  const primary = actions.filter((action) => action.tone === "primary");
  const secondary = actions.filter((action) => action.tone !== "primary").reverse();
  const shown = row.detail ? shownApprovalTarget(row.detail, { prose: row.connector }) : null;
  return (
    <ChatCard aria-labelledby={titleId} className="rounded-card max-md:rounded-card" data-request-id={row.approval.requestId} data-testid="approval-card">
      <ChatCardHeader end={row.app ? <AppChip app={row.app} /> : null} icon={<Icon />} subtitle={row.subtitle} title={row.title} titleId={titleId} />
      {row.detail || row.meta || row.reason || row.fullAccess ? (
        <ChatCardBody>
          {row.meta ? <ChatCardMeta>{row.meta}</ChatCardMeta> : null}
          {/* Whole and selectable, never cut: it scrolls after ~8 lines (T3 #26255); credentials masked. */}
          {shown ? (
            row.detailIsCommand ? (
              <pre className="max-h-40 overflow-auto rounded-lg bg-control px-2.5 py-2 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere select-text [scrollbar-width:thin]" data-testid="approval-target" tabIndex={0}>
                {shown.text}
              </pre>
            ) : (
              <p className="max-h-40 overflow-auto whitespace-pre-line [overflow-wrap:anywhere] [scrollbar-width:thin]" data-testid="approval-target" dir="auto" tabIndex={0}>
                {shown.text}
              </p>
            )
          ) : null}
          {shown !== null && shown.hidden > 0 ? (
            <p className="mt-1 text-xs text-muted-foreground" data-testid="approval-hidden">
              {shown.hidden === 1 ? "A key in it is hidden here." : `${shown.hidden} keys in it are hidden here.`} View full request shows the exact text.
            </p>
          ) : null}
          {props.leadsTo ? <LeadsTo className="mt-1" place={props.leadsTo} /> : null}
          {row.reason ? <ApprovalReason className="mt-1.5" reason={row.reason} /> : null}
          {row.fullAccess ? <FullAccessWhy className="mt-1.5" fullAccess={row.fullAccess} /> : null}
        </ChatCardBody>
      ) : null}
      {row.note ? (
        <p className="px-3.5 pt-1 pb-1 text-xs text-muted-foreground max-md:text-13" data-testid="approval-note">
          {row.note}
        </p>
      ) : null}
      {full ? (
        <ChatCardBody className="grid gap-2.5" data-testid="approval-request" id={requestId}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-12.5">
            {request.why ? (
              <>
                <dt className="text-muted-foreground">Why</dt>
                <dd className="text-foreground" data-testid="approval-why">
                  {request.why}
                </dd>
              </>
            ) : null}
            {request.tool ? (
              <>
                <dt className="text-muted-foreground">Tool</dt>
                <dd className="font-mono break-all text-foreground">{request.tool}</dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">Kind</dt>
            <dd className="font-mono text-foreground">{request.kind}</dd>
            {request.prompt ? (
              <>
                <dt className="text-muted-foreground">Prompt</dt>
                <dd className="whitespace-pre-wrap break-words text-foreground" dir="auto">
                  {request.prompt}
                </dd>
              </>
            ) : null}
          </dl>
          {request.input !== null ? (
            <div className="grid gap-1">
              <div className="text-12 text-muted-foreground">
                {request.inputLabel}
                {request.inputTruncated ? (props.fullFailed ? " (preview: couldn't load the rest)" : props.loadingFull ? " (preview, loading the rest…)" : " (preview)") : null}
              </div>
              <pre className="max-h-72 overflow-auto rounded-lg bg-control px-2.5 py-2 font-mono text-12 leading-relaxed whitespace-pre-wrap break-all text-foreground" data-testid="approval-input">
                {request.input}
              </pre>
            </div>
          ) : (
            <p className="text-12.5 text-muted-foreground">The provider sent no arguments with this request.</p>
          )}
        </ChatCardBody>
      ) : null}
      {unseen ? (
        <p className="px-3.5 pb-1 text-xs text-muted-foreground" data-testid="approval-unseen" role={props.fullFailed ? "alert" : undefined}>
          {props.fullFailed ? "Couldn't load the whole request, so it can't be allowed yet. " : "Loading the whole request before it can be allowed…"}
          {props.fullFailed && props.onRetryFull ? (
            <button className="font-medium text-foreground underline underline-offset-2 touch:min-h-11" onClick={props.onRetryFull} type="button">
              Retry
            </button>
          ) : null}
        </p>
      ) : null}
      {row.ended ? <EndedLine detail="nothing was allowed or denied" text={row.ended} /> : null}
      <ChatCardFooter stack>
        {/* Every size (RC-15: a note hides on phones); there, a 44px row of its own under the buttons. */}
        <button
          aria-controls={full ? requestId : undefined}
          aria-expanded={full}
          className="me-auto text-xs text-muted-foreground hover:text-foreground max-md:order-last touch:min-h-11 max-md:basis-full max-md:text-13"
          data-testid="approval-view-request"
          onClick={() => setFull((value) => !value)}
          type="button"
        >
          {full ? "Hide request" : "View full request"}
        </button>
        {secondary.map((action) => (
          <ChatCardButton
            data-decision={action.decision}
            disabled={disabled || (unseen && action.decision !== "decline" && action.decision !== "cancel")}
            key={action.decision}
            onClick={() => void run(action.decision, () => props.onRespond(action.decision))}
            title={action.warning ?? undefined}
            tone={action.tone}
          >
            {label(action)}
          </ChatCardButton>
        ))}
        {/* "Always allow" only on a live card; one that can't be answered gets "Allow next time" below. */}
        {props.alwaysAllow && !props.alwaysAllow.next && !row.ended ? (
          <ChatCardButton
            data-decision="always"
            data-testid={props.alwaysAllow.button?.testId ?? "approval-always-allow"}
            disabled={busy !== null || unseen || !row.approval.live}
            onClick={() => void run("always", props.alwaysAllow!.onAlwaysAllow)}
            onKeyDown={refuseEnter}
            title={`Saves a rule for exactly: ${maskedText(props.alwaysAllow.exact)}`}
            tone="secondary"
          >
            {`${props.alwaysAllow.button?.label ?? "Always allow"}${busy === "always" ? "…" : ""}`}
          </ChatCardButton>
        ) : null}
        {primary.map((action) => (
          <ChatCardButton
            data-decision={action.decision}
            disabled={disabled || unseen}
            key={action.decision}
            onClick={() => void run(action.decision, () => props.onRespond(action.decision))}
            title={action.warning ?? undefined}
            tone="primary"
          >
            {label(action)}
          </ChatCardButton>
        ))}
      </ChatCardFooter>
      {!row.approval.live && !row.ended ? <p className="px-3.5 pb-3 text-xs text-muted-foreground">This request belongs to a session that ended; it cannot be answered.</p> : null}
      {props.alwaysAllow && !props.alwaysAllow.next && !row.ended ? <AlwaysAllowLine offer={props.alwaysAllow} /> : null}
      {/* It can't be answered any more (its session ended, or the server closed it): "Allow next time" can still save its rule. */}
      {props.alwaysAllow?.next && !row.approval.live ? <NextTimeOffer disabled={unseen} inCard offer={props.alwaysAllow} /> : null}
      <CardError error={error} />
    </ChatCard>
  );
});

export type QuestionRow = Extract<BotFeedRow, { kind: "question" }>;

function focusSite(): FocusSite {
  const active = document.activeElement;
  if (active === null || active === document.body || active === document.documentElement) return { kind: "body" };
  if (active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && !["button", "checkbox", "radio", "submit", "reset"].includes(active.type))) {
    return { kind: "text-field", empty: active.value.length === 0 };
  }
  if (active instanceof HTMLElement && active.isContentEditable) return { kind: "text-field", empty: (active.textContent ?? "").length === 0 };
  return { kind: "other" };
}

/** True once `on` has held for `ms`: a busy label that shows only when it is slow (a quick answer never swaps it). */
export function useLater(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!on) return;
    const timer = window.setTimeout(() => setLate(true), ms);
    return () => window.clearTimeout(timer);
  }, [on, ms]);
  return on && late;
}

/** A half-answered question, kept in this browser so a reload brings it back as it was (QA Q-33). */
export interface KeptQuestion {
  readonly drafts: Readonly<Record<string, QuestionDraft>>;
  /** The docked card's step (one question at a time). */
  readonly step: number;
}
const KEPT_PREFIX = "openbots.question-draft.v1:";

/** The answers a question card had in this browser (by its request id), or null; never throws. */
export function keptQuestion(requestId: string): KeptQuestion | null {
  try {
    const raw = globalThis.localStorage?.getItem(KEPT_PREFIX + requestId);
    if (!raw) return null;
    const value = JSON.parse(raw) as { drafts?: unknown; step?: unknown };
    if (typeof value !== "object" || value === null || typeof value.drafts !== "object" || value.drafts === null) return null;
    const drafts: Record<string, QuestionDraft> = {};
    for (const [id, draft] of Object.entries(value.drafts as Record<string, { selected?: unknown; custom?: unknown }>)) {
      if (Array.isArray(draft?.selected) && draft.selected.every((item) => typeof item === "string") && typeof draft.custom === "string") drafts[id] = { selected: draft.selected as Array<string>, custom: draft.custom };
    }
    return { drafts, step: typeof value.step === "number" && Number.isInteger(value.step) && value.step >= 0 ? value.step : 0 };
  } catch {
    return null;
  }
}

/**
 * How many half-answered cards this browser keeps. A card closed elsewhere (answered on a phone,
 * expired, its chat deleted) is never told to this one, so the oldest beyond this go.
 */
export const KEPT_QUESTIONS_MAX = 20;

/** Keeps (or, with null, forgets) a question card's answers; storage that refuses is ignored. */
export function keepQuestion(requestId: string, value: KeptQuestion | null): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    if (value === null) return storage.removeItem(KEPT_PREFIX + requestId);
    storage.setItem(KEPT_PREFIX + requestId, JSON.stringify({ ...value, at: Date.now() }));
    const kept: Array<{ readonly key: string; readonly at: number }> = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key === null || !key.startsWith(KEPT_PREFIX)) continue;
      const at = (() => {
        try {
          const stamp = (JSON.parse(storage.getItem(key) ?? "{}") as { at?: unknown }).at;
          return typeof stamp === "number" ? stamp : 0;
        } catch {
          return 0;
        }
      })();
      kept.push({ key, at });
    }
    kept.sort((a, b) => b.at - a.at);
    for (const old of kept.slice(KEPT_QUESTIONS_MAX)) storage.removeItem(old.key);
  } catch {
    // Private mode or a full quota: the card still works, it just starts over on a reload.
  }
}

/** Answerable question cards on screen, newest last: letters typed with nothing focused go to the newest. */
const keyTargets: Array<symbol> = [];

/** What a question card and the dock's question panel share: the drafts, the keys and the answer. */
export function useQuestionForm(props: {
  readonly row: QuestionRow;
  readonly onAnswer: CardCommand<[ChatAnswers]>;
  readonly autoFocus?: boolean;
  /** One question at a time (the dock's stepper): its keys pick for this question. */
  readonly activeIndex?: number;
}) {
  const { request } = props.row;
  // What this browser kept of a half-answered card comes back first (QA Q-33), for the questions it still asks.
  const [drafts, setDraftsState] = useState<Readonly<Record<string, QuestionDraft>>>(() => {
    const kept = keptQuestion(request.requestId)?.drafts ?? {};
    return seedDrafts(request.questions, Object.fromEntries(request.questions.flatMap((question) => (kept[question.id] ? [[question.id, kept[question.id]!]] : []))));
  });
  // Every change reads the newest drafts, not the render's: two picks before React renders again
  // (a quick double tap across questions) both count. A render-time copy kept only the last one,
  // so the first question lost its pick and Answer stayed off (the docked intro card, d8c8e24).
  const latest = useRef(drafts);
  const setDrafts = (change: Readonly<Record<string, QuestionDraft>> | ((current: Readonly<Record<string, QuestionDraft>>) => Readonly<Record<string, QuestionDraft>>)) => {
    const next = typeof change === "function" ? change(latest.current) : change;
    latest.current = next;
    setDraftsState(next);
    return next;
  };
  const { busy, error, run } = useRunner();
  const titleId = useId();
  const answers = useMemo(() => buildAnswers(request.questions, drafts), [request.questions, drafts]);
  const disabled = busy !== null || !props.row.answerable;
  const single = request.questions.length === 1 ? request.questions[0]! : null;
  const submit = (ready: ChatAnswers | null = answers) => {
    if (ready) void run("answer", () => props.onAnswer(ready).then((failure) => (failure === null ? (keepQuestion(request.requestId, null), failure) : failure)));
  };
  // Kept while it waits, so a reload doesn't lose a half-answered card; forgotten once it is answered.
  const touchedDrafts = useRef(false);
  useEffect(() => {
    if (!touchedDrafts.current) {
      touchedDrafts.current = true;
      return;
    }
    if (props.row.answerable && request.live) keepQuestion(request.requestId, { drafts, step: props.activeIndex ?? 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts, props.activeIndex]);
  const cardRef = useRef<HTMLElement>(null);
  // "Something else" opened (its field shows): per question; one seeded with a typed answer is open.
  const [others, setOthers] = useState<ReadonlySet<string>>(() => new Set(request.questions.filter((question) => (drafts[question.id]?.custom ?? "") !== "").map((question) => question.id)));
  const openOther = (questionId: string) => setOthers((current) => (current.has(questionId) ? current : new Set(current).add(questionId)));
  const pick = (questionIndex: number, optionIndex: number) => {
    const question = request.questions[questionIndex];
    if (!question) return;
    // The letter after the options is "Something else": it opens the field.
    if (optionIndex === question.options.length) return openOther(question.id);
    const value = question.options[optionIndex]!.value;
    // One question at a time, the picked single choice again means "that one" (it moves on), not "none".
    if (props.activeIndex !== undefined && !question.multiSelect && latest.current[question.id]?.selected.includes(value)) return;
    setDrafts((current) => ({ ...current, [question.id]: toggleOption(question, current[question.id], value) }));
  };
  // A card that appears while nothing is being typed takes focus, so A, B, C… pick at once and
  // Enter answers (QA-008). No scroll: the feed already shows it above the composer.
  const answerable = props.row.answerable && !disabled;
  const hasOptions = request.questions.some((question) => question.options.length > 0);
  useEffect(() => {
    if (props.autoFocus === false || !props.row.answerable || !hasOptions || !questionTakesFocus(focusSite())) return;
    cardRef.current?.querySelector<HTMLElement>("[data-testid=question-option]")?.focus({ preventScroll: true });
    // Once per request: a re-render never pulls focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.requestId]);
  // With nothing focused (Esc, a click on empty space), letters still go to the newest card.
  const answerRef = useRef({ answerable, pick, questions: request.questions, activeIndex: props.activeIndex });
  answerRef.current = { answerable, pick, questions: request.questions, activeIndex: props.activeIndex };
  useEffect(() => {
    if (!props.row.answerable || !hasOptions) return;
    const token = Symbol("question-card");
    keyTargets.push(token);
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (keyTargets.at(-1) !== token || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (focusSite().kind !== "body") return;
      const current = answerRef.current;
      if (!current.answerable) return;
      const questionIndex = current.activeIndex ?? current.questions.findIndex((question) => question.options.length > 0);
      const question = current.questions[questionIndex];
      const index = question ? optionIndexForKey(event.key, keyCount(question)) : -1;
      if (index < 0) return;
      event.preventDefault();
      current.pick(questionIndex, index);
      // Focus the picked option, so Enter answers from here ("Something else" focuses its field itself).
      if (index < question!.options.length) cardRef.current?.querySelectorAll<HTMLElement>(`fieldset:nth-of-type(${current.activeIndex === undefined ? questionIndex + 1 : 1}) [data-testid=question-option]`)[index]?.focus({ preventScroll: true });
    };
    // On document, not window: the app's type-to-the-message-box listener sits on window, so the
    // card always hears a letter typed on the page first, whichever mounted first (QA b-06).
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      keyTargets.splice(keyTargets.indexOf(token), 1);
    };
  }, [props.row.answerable, hasOptions]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, questionId: string) => {
    if (disabled || event.metaKey || event.ctrlKey || event.altKey) return;
    if ((event.target as HTMLElement).tagName === "INPUT") {
      if (event.key === "Enter" && answers) {
        event.preventDefault();
        submit();
      }
      return;
    }
    const question = request.questions.find((candidate) => candidate.id === questionId);
    if (!question) return;
    const index = optionIndexForKey(event.key, keyCount(question));
    if (index === question.options.length) {
      event.preventDefault();
      openOther(question.id);
    } else if (index >= 0) {
      event.preventDefault();
      setDrafts((current) => ({ ...current, [question.id]: toggleOption(question, current[question.id], question.options[index]!.value) }));
    } else if (event.key === "Enter" && answers) {
      event.preventDefault();
      submit();
    }
  };
  return { request, drafts, setDrafts, answers, disabled, single, submit, cardRef, onKeyDown, busy, error, run, titleId, others, openOther };
}

/** Whether a question ends with a "Something else" row (options to pick, and free text allowed). */
const hasOther = (question: QuestionRow["request"]["questions"][number]): boolean => question.allowCustomAnswer && question.options.length > 0;
/** How many rows its letters reach: the options, then "Something else". */
const keyCount = (question: QuestionRow["request"]["questions"][number]): number => question.options.length + (hasOther(question) ? 1 : 0);

/**
 * The question card's look (shell design §3), shared by the docked card, the feed's card and the
 * first run's starter card: 44px option rows (wrapping, the key top-aligned), a 26px key chip, the
 * fill on hover and keyboard focus.
 */
export const QUESTION_ROW =
  "group/option grid min-h-11 w-full items-start gap-3 rounded-row px-2 py-[9px] text-start text-15 leading-5.5 text-foreground transition-colors duration-(--duration-color) outline-none hover:bg-pill-hover focus-visible:bg-pill-hover focus-visible:ring-1 focus-visible:ring-ring/40 focus-visible:ring-inset dark:hover:bg-row-hover dark:focus-visible:bg-row-hover";
export const QUESTION_KEY = "size-[26px] shrink-0 rounded-lg text-xs font-semibold transition-colors duration-(--duration-color)";
const QUESTION_KEY_IDLE = "bg-border text-muted-foreground dark:bg-control";
const QUESTION_KEY_PICKED = "bg-primary text-primary-foreground";

/**
 * The card's head: the question as its title (15/22 semibold), then one faint line with what used
 * to be its small header ("Offsite venue · 1/2 · Waiting since 7:15 PM"). `meta` items are joined by dots.
 */
export function QuestionHead(props: { readonly title: ReactNode; readonly titleId: string; readonly meta: ReactNode; readonly truncate?: boolean; readonly className?: string }) {
  return (
    <span className={cn("grid min-w-0 gap-0.5", props.className)}>
      <span className={cn("text-15 leading-5.5 font-semibold text-strong", props.truncate ? "truncate" : "wrap-anywhere")} dir="auto" id={props.titleId}>
        {props.title}
      </span>
      <span
        className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs leading-4 text-faint tabular-nums empty:hidden [&>*:not(:first-child)]:before:me-1.5 [&>*:not(:first-child)]:before:content-['·'] [&_[data-testid=card-waiting]]:gap-0 [&_[data-testid=card-waiting]]:text-xs [&_[data-testid=card-waiting]]:text-faint [&_[data-testid=card-waiting]_svg]:hidden"
        data-testid="question-meta"
      >
        {props.meta}
      </span>
    </span>
  );
}

/**
 * The questions' fields: options led by their key (A, B, C…), which is the option's mark (Grok's
 * question card: no radio; the picked key fills), a checkbox at the end when several can be
 * picked; free text when allowed. `onPicked`: a
 * single-choice option was tapped (the dock answers a one-question, one-choice card at once,
 * as T3's panel advances on a tap).
 */
export function QuestionFields(props: {
  readonly form: ReturnType<typeof useQuestionForm>;
  readonly onPicked?: ((drafts: Readonly<Record<string, QuestionDraft>>) => void) | undefined;
  /** Only this question, without its legend (the dock's stepper says it above). */
  readonly only?: number;
  /** Focus the free-text field when it shows (a step reached by the person, not by a new card). */
  readonly focusText?: boolean;
}) {
  const { form } = props;
  const { request, drafts, disabled, titleId } = form;
  const single = props.only === undefined ? form.single : request.questions[props.only]!;
  const questions = props.only === undefined ? request.questions : [request.questions[props.only]!];
  return (
    <>
      {questions.map((question) => {
        const draft = drafts[question.id];
        const groupId = `${titleId}-${question.id}`;
        return (
          <fieldset className="grid gap-0.5" disabled={disabled} key={question.id} onKeyDown={(event) => form.onKeyDown(event, question.id)}>
            {single ? null : (
              <legend className="mb-1 px-2 text-15 leading-5.5 font-semibold text-strong" dir="auto">
                {question.question}
                {question.header && question.header !== question.question ? <span className="ms-1.5 text-xs font-normal text-faint">{question.header}</span> : null}
              </legend>
            )}
            {question.options.length > 0 ? (
              <div aria-label={question.question} className="grid" id={groupId} role={question.multiSelect ? "group" : "radiogroup"}>
                {question.options.map((option, index) => {
                  const selected = draft?.selected.includes(option.value) === true;
                  const shown = recommendedOption(option.label);
                  return (
                    <button
                      aria-checked={selected}
                      // The key first, as the option's mark, then the label (and a checkbox when several can be picked).
                      className={cn(
                        QUESTION_ROW,
                        question.multiSelect ? "grid-cols-[26px_1fr_auto]" : "grid-cols-[26px_1fr]",
                        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                      )}
                      data-testid="question-option"
                      key={option.value}
                      onClick={() => {
                        // One question at a time (`only`): the picked single choice again keeps it, and moves on.
                        const keep = props.only !== undefined && !question.multiSelect && selected;
                        const next = keep ? form.drafts : form.setDrafts((current) => ({ ...current, [question.id]: toggleOption(question, current[question.id], option.value) }));
                        if (!question.multiSelect) props.onPicked?.(next);
                      }}
                      role={question.multiSelect ? "checkbox" : "radio"}
                      type="button"
                    >
                      {/* Letters, not digits (digits are the composer's). Hidden from a screen reader: it reads the option, not "Tea A". */}
                      <span aria-hidden="true" className="-my-0.5 flex size-[26px] items-center justify-center" data-testid="question-mark">
                        <Kbd className={cn(QUESTION_KEY, selected ? QUESTION_KEY_PICKED : QUESTION_KEY_IDLE)} data-mark="" data-testid="question-key">
                          {index < 26 ? optionLetter(index) : "·"}
                        </Kbd>
                      </span>
                      <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
                        <span dir="auto">
                          {shown.label}
                          {shown.recommended ? (
                            <span className="ms-2 text-xs font-medium text-muted-foreground" data-testid="question-recommended">
                              Recommended
                            </span>
                          ) : null}
                        </span>
                        {option.description && option.description !== option.label ? (
                          <span className="text-xs text-muted-foreground max-md:text-13" dir="auto">
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                      {question.multiSelect ? (
                        <span className="pointer-events-none flex h-[22px] items-center" data-testid="question-check">
                          <CheckboxMark checked={selected} variant="contrast" />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
                {/* The last row, faint: "Something else" opens a field for your own answer (its key follows the options'). */}
                {hasOther(question) && !form.others.has(question.id) ? (
                  <button
                    className={cn(QUESTION_ROW, "grid-cols-[26px_1fr] text-faint", disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer")}
                    data-testid="question-other"
                    onClick={() => form.openOther(question.id)}
                    type="button"
                  >
                    <span aria-hidden="true" className="-my-0.5 flex size-[26px] items-center justify-center">
                      <Kbd className={cn(QUESTION_KEY, QUESTION_KEY_IDLE)} data-mark="" data-testid="question-key">
                        {question.options.length < 26 ? optionLetter(question.options.length) : "·"}
                      </Kbd>
                    </span>
                    <span>Something else</span>
                  </button>
                ) : null}
              </div>
            ) : null}
            {question.allowCustomAnswer && (!hasOther(question) || form.others.has(question.id)) ? (
              <Input
                aria-label={question.options.length > 0 ? `${question.header}: something else` : question.question}
                // A field "Something else" opened takes the focus; a free-text question's, once you reached it.
                autoFocus={hasOther(question) ? (draft?.custom ?? "") === "" : props.focusText === true}
                className="mt-1 touch:[&_input]:h-11 max-md:[&_input]:text-base"
                data-testid="question-custom"
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  form.setDrafts((current) => ({ ...current, [question.id]: setCustomAnswer(question, current[question.id], value) }));
                }}
                placeholder={question.options.length > 0 ? "Your answer" : "Type your answer"}
                value={draft?.custom ?? ""}
              />
            ) : null}
            {props.only === undefined && !question.required && !isQuestionAnswered(question, draft) ? <span className="px-2 text-xs text-faint">Optional</span> : null}
          </fieldset>
        );
      })}
    </>
  );
}

/**
 * The question in the feed (shell design §3): the docked card's look, full column width, lettered
 * options (A, B, C…), "Something else" for your own words, multi-select when the provider asks.
 * Its answer is the dock's: the same drafts, the same `buildAnswers`.
 */
export const QuestionCard = memo(function QuestionCard(props: {
  readonly row: QuestionRow;
  readonly onAnswer: CardCommand<[ChatAnswers]>;
  readonly onDismiss?: CardCommand | undefined;
}) {
  const form = useQuestionForm(props);
  const { request, single, disabled, answers, busy, run, titleId } = form;
  const slow = useLater(busy === "answer", 600);
  return (
    <ChatCard aria-labelledby={titleId} className={QUESTION_CARD} data-testid="question-card" ref={form.cardRef}>
      <QuestionHead
        className="px-2 pb-2.5"
        meta={single ? (single.header && single.header !== single.question ? <span>{single.header}</span> : null) : <span>{request.questions.length} questions</span>}
        title={single ? single.question : "Answer to continue"}
        titleId={titleId}
      />
      <div className="grid gap-4">
        <QuestionFields form={form} />
      </div>
      <ChatCardFooter className="px-0 pt-2 pb-0" note={props.row.answerable ? null : "Answer it in the chat that asked"}>
        {request.dismissible && props.onDismiss ? (
          <ChatCardButton disabled={disabled} onClick={() => void run("dismiss", props.onDismiss!)} tone="ghost">
            Skip
          </ChatCardButton>
        ) : null}
        <ChatCardButton data-testid="question-submit" disabled={disabled || answers === null} onClick={() => form.submit()} tone="primary">
          {slow ? "Sending…" : "Answer"}
        </ChatCardButton>
      </ChatCardFooter>
      <CardError error={form.error} />
    </ChatCard>
  );
});

/** The question card's own box in the feed: `--radius-card`, the bubble's tint in light, the surface in dark. */
export const QUESTION_CARD = "w-full rounded-card bg-bot-bubble px-3 pt-[18px] pb-2.5 shadow-none ring-1 ring-group-border max-md:rounded-card dark:bg-surface";

type SecretRow = Extract<BotFeedRow, { kind: "secret" }>;

/** A secret the Bot asked for. The value goes to T3's secret store, never to the chat. */
export const SecretCard = memo(function SecretCard(props: {
  readonly row: SecretRow;
  readonly onSave: CardCommand<[string]>;
  readonly onDecline: CardCommand;
}) {
  const [value, setValue] = useState("");
  const { busy, error, run } = useRunner();
  const titleId = useId();
  const disabled = busy !== null || !props.row.answerable;
  const save = () => {
    if (!value.trim()) return;
    void run("save", async () => {
      const failure = await props.onSave(value);
      if (failure === null) setValue("");
      return failure;
    });
  };
  return (
    <ChatCard aria-labelledby={titleId} data-testid="secret-card">
      <ChatCardHeader icon={<KeyRoundIcon />} subtitle={props.row.reason || "The Bot asked for a secret"} title={props.row.label} titleId={titleId} />
      <ChatCardBody>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Input
            aria-label={props.row.label}
            autoComplete="off"
            className="touch:[&_input]:h-11 max-md:[&_input]:text-base"
            data-testid="secret-input"
            disabled={disabled}
            onChange={(event) => setValue(event.currentTarget.value)}
            placeholder={props.row.placeholder ?? "Paste the secret"}
            spellCheck={false}
            type="password"
            value={value}
          />
        </form>
        <p className="mt-1.5 text-xs text-muted-foreground max-md:text-13">
          {props.row.answerable ? "Stored securely. The Bot never sees it." : "Waiting for an answer in the chat that asked"}
        </p>
      </ChatCardBody>
      <ChatCardFooter>
        <ChatCardButton disabled={disabled} onClick={() => void run("decline", props.onDecline)} tone="ghost">
          Decline
        </ChatCardButton>
        <ChatCardButton data-testid="secret-save" disabled={disabled || !value.trim()} onClick={save} tone="primary">
          {busy === "save" ? "Saving…" : "Save"}
        </ChatCardButton>
      </ChatCardFooter>
      <CardError error={error} />
    </ChatCard>
  );
});

type ErrorRow = Extract<BotFeedRow, { kind: "error" }>;

/**
 * A failed run (mockup: a red inline card under the run). The provider's own words (`row.details`:
 * the raw API error) stay folded under "Details" (fresh-install QA FI-12). `actions` is the footer:
 * the one thing to tap for the row's `action` (bot-web FailureCard, the model switch FI-02), or
 * nothing; `message` replaces the row's sentence.
 */
export const ErrorCard = memo(function ErrorCard(props: { readonly row: ErrorRow; readonly message?: ReactNode; readonly actions?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const footer = props.actions ?? null;
  return (
    <ChatCard data-action={props.row.action ?? undefined} data-testid="error-card" role="alert" tone="error">
      <ChatCardHeader icon={<TriangleAlertIcon />} title={props.row.title} tone="error" />
      <ChatCardBody>
        <p className="text-muted-foreground">{props.message ?? props.row.message}</p>
        {props.row.details ? (
          <div className="mt-1.5">
            <button
              aria-controls={detailsId}
              aria-expanded={open}
              className="press inline-flex items-center gap-0.5 text-xs text-faint hover:text-muted-foreground touch:min-h-11 max-md:text-13"
              data-testid="error-details-toggle"
              onClick={() => setOpen((value) => !value)}
              type="button"
            >
              {open ? "Hide details" : "Details"}
              <ChevronRightIcon aria-hidden="true" className={cn("size-3 transition-transform motion-reduce:transition-none", open && "rotate-90")} strokeWidth={2.25} />
            </button>
            {open ? (
              <p className="mt-1 font-mono text-xs break-words whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]" data-testid="error-details" dir="auto" id={detailsId}>
                {props.row.details}
              </p>
            ) : null}
          </div>
        ) : null}
      </ChatCardBody>
      {/* On phones the primary takes the full row. */}
      {footer ? <ChatCardFooter stack>{footer}</ChatCardFooter> : <div className="h-3" />}
    </ChatCard>
  );
});

type PlanRow = Extract<BotFeedRow, { kind: "plan" }>;

export const PlanCard = memo(function PlanCard(props: { readonly row: PlanRow }) {
  return (
    <ChatCard data-testid="plan-card">
      <ChatCardHeader icon={<ListChecksIcon />} title="Plan" />
      <ChatCardBody className="pb-3">
        <BotMarkdown streaming={props.row.streaming} text={props.row.markdown} />
      </ChatCardBody>
    </ChatCard>
  );
});
