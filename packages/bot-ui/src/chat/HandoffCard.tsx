/**
 * Handoffs between Bots (docs/hld/handoffs-rooms.md §2.1): the card in the sender's chat, the
 * answer's row under the receiver's reply, and the peer bubble a delivered handoff (or answer)
 * shows as. Props only: bot-web reads the launcher's ledger and decides the state; every word of
 * the task is shown as plain text, exactly the bytes the receiver gets (bot-kit `peerText`: hidden
 * characters and tag-like text are visible marks, drawn here as chips). Calm on purpose: no motion of their own (the feed's rows already enter),
 * one primary action at a time.
 */
import { ArrowRightIcon, CornerDownRightIcon, EllipsisIcon, FileIcon, TriangleAlertIcon, WaypointsIcon } from "lucide-react";
import { peerRuns, peerText } from "@open-bots/bot-kit/handoffs";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { BotAvatar } from "../avatar/BotAvatar";
import { PeerMarkChip, PeerMarkdown } from "../markdown/PeerMarkdown";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/menu";
import { Spinner } from "../components/spinner";
import { cn } from "../lib/utils";
import { refuseEnter } from "./Cards";
import { ChatCard, ChatCardBody, ChatCardButton, ChatCardFooter, ChatCardHeader } from "./ChatCard";
import type { BotIdentity } from "./FeedRows";

export type HandoffCardAction = "send" | "always" | "decline" | "stop" | "send-answer" | "keep-answer";

export interface HandoffCardView {
  readonly from: BotIdentity;
  readonly to: BotIdentity;
  /** The request, as the receiver gets it. */
  readonly task: string;
  readonly context: string | null;
  /** As the block named them (`out/…`), or the receiver's copies once delivered. */
  readonly files: ReadonlyArray<string>;
  /** "Its answer comes back here once you let it" / "No answer back". */
  readonly answerLine: string;
  /** The ledger's state, in words ("Waiting for you", "Inbox Concierge is on it"). */
  readonly status: string;
  readonly tone: "waiting" | "active" | "done" | "refused";
  /** Why it was refused or stopped. */
  readonly reason: string | null;
  /** A line about how it was sent ("Sent by your rule · 3:14 PM") or a note from the policy. */
  readonly note: string | null;
  /** Tag-like text was replaced in what it carries. */
  readonly removed: boolean;
  /** The first handoff of this pair and direction: the card says what handoffs mean. */
  readonly firstTime: boolean;
  /** The answer, while it waits for the owner (or once it went back). */
  readonly answer: { readonly text: string; readonly truncated: boolean; readonly apps: string | null } | null;
  /** A block that can't be used: the reason, and nothing else. */
  readonly invalid?: string | null;
  /** Finished: the title, the status and the task on two lines; the rest stays in the chats. */
  readonly compact?: boolean;
}

const ACTION_LABEL = (view: HandoffCardView): Readonly<Record<HandoffCardAction, string>> => ({
  send: "Send once",
  always: `Always allow ${view.from.name} → ${view.to.name}`,
  decline: "Don't send",
  stop: "Stop",
  "send-answer": `Send back to ${view.from.name}`,
  "keep-answer": "Keep here",
});

/**
 * Text from another Bot, run through `peerText` again (it changes nothing a record holds: the
 * shown bytes are the delivered bytes), with each mark it left, and each run of 4 or more spaces
 * or tabs, as a chip.
 */
export function PeerRuns(props: { readonly text: string }) {
  const segments = useMemo(() => peerRuns(peerText(props.text).text), [props.text]);
  return (
    <>
      {segments.map((segment, index) =>
        segment.mark ? (
          <PeerMarkChip gap={segment.gap} key={index} mark={segment.text} />
        ) : (
          segment.text
        ),
      )}
    </>
  );
}

/** Another Bot's answer in the chat's Markdown (links, images and HTML off: `PeerMarkdown`), folded when long. */
function FoldedMarkdown(props: { readonly text: string; readonly testId: string; readonly note?: string | null }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const long = props.text.split("\n").length > 8 || props.text.length > 600;
  return (
    <div>
      <div className={cn("rounded-lg bg-control px-3 py-2", long && !open && "max-h-44 overflow-hidden [mask-image:linear-gradient(to_bottom,black_75%,transparent)]")} id={id}>
        <PeerMarkdown className="text-13 leading-relaxed max-md:text-sm" testId={props.testId} text={props.text} />
        {props.note ? <p className="mt-1 text-xs text-muted-foreground">{props.note}</p> : null}
      </div>
      {long ? (
        <button aria-controls={id} aria-expanded={open} className="mt-1 text-xs font-medium text-muted-foreground hover:text-foreground touch:min-h-11 max-md:text-13" onClick={() => setOpen((value) => !value)} type="button">
          {open ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}

/**
 * After a tap settles (busy → idle), focus moves to the card's status line, so a keyboard or
 * screen-reader user hears what the tap did (design review r1).
 */
function useFocusAfterTap(busy: HandoffCardAction | null | undefined) {
  const status = useRef<HTMLElement>(null);
  const was = useRef(busy ?? null);
  useEffect(() => {
    if (was.current !== null && (busy ?? null) === null) status.current?.focus({ preventScroll: true });
    was.current = busy ?? null;
  }, [busy]);
  return status;
}

/** Text kept as text (never Markdown), folded after six lines. */
function PlainText(props: { readonly text: string; readonly testId: string; readonly fold?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const long = props.fold === true && (props.text.split("\n").length > 6 || props.text.length > 480);
  return (
    <div>
      <p
        className={cn("rounded-lg bg-control px-3 py-2 text-13 leading-relaxed break-words whitespace-pre-wrap text-strong max-md:text-sm", long && !open && "line-clamp-6")}
        data-testid={props.testId}
        dir="auto"
        id={id}
      >
        <PeerRuns text={props.text} />
      </p>
      {long ? (
        <button aria-controls={id} aria-expanded={open} className="mt-1 text-xs font-medium text-muted-foreground hover:text-foreground touch:min-h-11 max-md:text-13" onClick={() => setOpen((value) => !value)} type="button">
          {open ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}

function Pair(props: { readonly from: BotIdentity; readonly to: BotIdentity }) {
  return (
    <span className="inline-flex items-center gap-1.5 align-middle" data-testid="handoff-pair">
      <BotAvatar color={props.from.color} label={props.from.name} shape={props.from.shape} size={16} />
      <ArrowRightIcon aria-label="to" className="size-3 text-faint" />
      <BotAvatar color={props.to.color} label={props.to.name} shape={props.to.shape} size={16} />
    </span>
  );
}

function Files(props: { readonly files: ReadonlyArray<string> }) {
  if (props.files.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5" data-testid="handoff-files">
      {props.files.map((file) => (
        <li className="inline-flex max-w-full items-center gap-1 rounded-md border border-border-soft px-2 py-0.5 text-xs text-muted-foreground" key={file}>
          <FileIcon aria-hidden className="size-3 shrink-0" />
          <span className="truncate font-mono text-11.5">{file}</span>
        </li>
      ))}
    </ul>
  );
}

/** The card in the sender's chat, where the Bot wrote the block. */
export function HandoffCard(props: {
  readonly view: HandoffCardView;
  readonly actions: ReadonlyArray<HandoffCardAction>;
  readonly busy?: HandoffCardAction | null;
  readonly error?: string | null;
  /** A quiet line where the actions would be ("Answer handoffs on your computer."): not an error. */
  readonly hint?: string | null;
  /** While handoffs are paused: where to turn them back on (a link to Settings › Handoffs). */
  readonly pausedLink?: ReactNode;
  readonly onAction?: (action: HandoffCardAction) => void;
  /** e.g. "Open Inbox Concierge's chat" */
  readonly link?: ReactNode;
  /** In the decisions dock with others waiting: its place, "1/2" (after the status). */
  readonly count?: string | null;
  /** It may still change elsewhere: no pointer reaches it while the tab catches up (bot-web styles/index.css). */
  readonly launcherFed?: boolean;
}) {
  const { view } = props;
  const labels = ACTION_LABEL(view);
  const status = useFocusAfterTap(props.busy);
  if (view.invalid) {
    return (
      <ChatCard data-state="invalid" data-testid="handoff-card" tone="error">
        <ChatCardHeader icon={<CornerDownRightIcon />} subtitle="Nothing was sent" title="This handoff can't be used" tone="error" />
        <ChatCardBody className="pb-3">
          <p className="text-13 text-muted-foreground max-md:text-sm" data-testid="handoff-problem">
            {view.invalid}
          </p>
        </ChatCardBody>
      </ChatCard>
    );
  }
  const waitingForTap = props.actions.includes("send");
  const answerWaits = props.actions.includes("send-answer");
  const compact = view.compact === true;
  // One line for where the answer goes and who still asks (simplify §6 row 9), on every handoff
  // card, sent ones too (QA v0.4 B5). Above the buttons it sits in their pinned row, so a card that
  // scrolls in the dock never hides it under them (QA v0.4 bug 10).
  const trustLine =
    compact || view.tone === "refused" ? null : (
      <p className={cn("text-xs text-muted-foreground max-md:text-13", props.actions.length > 0 ? "basis-full" : "mt-2")} data-testid="handoff-answer-line">
        {view.answerLine}
        <span data-testid="handoff-trust">
          {view.answerLine ? " " : ""}
          {view.to.name} keeps its own permissions.
        </span>
      </p>
    );
  const trustInFooter = trustLine !== null && props.actions.length > 0;
  // One decision row (FLOW-WALK A9): "⋯" and Don't send first, Send once (the primary) last.
  const isPrimary = (action: HandoffCardAction) => action === "send" || action === "send-answer";
  const shownActions = props.actions.filter((action) => action !== "always");
  const footerActions = [...shownActions.filter((action) => !isPrimary(action)), ...shownActions.filter(isPrimary)];
  return (
    <ChatCard data-launcher-fed={props.launcherFed ? "" : undefined} data-state={view.tone} data-testid="handoff-card" tone={view.tone === "refused" ? "error" : "default"}>
      <ChatCardHeader
        icon={<WaypointsIcon />}
        subtitle={
          <>
            <span className="outline-none" data-testid="handoff-status" ref={status} role="status" tabIndex={-1}>
              {view.status}
            </span>
            {props.count ? (
              <>
                {" · "}
                <span className="tabular-nums" data-testid="dock-count">
                  {props.count}
                </span>
              </>
            ) : null}
          </>
        }
        title={<span data-testid="handoff-title">Hand off to {view.to.name}</span>}
        end={<Pair from={view.from} to={view.to} />}
      />
      <ChatCardBody className={compact ? "pb-3" : undefined}>
        {view.task === "" ? null : compact ? (
          <p className="line-clamp-2 text-13 break-words text-muted-foreground max-md:text-sm" data-testid="handoff-task" dir="auto" title={peerText(view.task).text}>
            <PeerRuns text={view.task} />
          </p>
        ) : (
          <PlainText testId="handoff-task" text={view.task} />
        )}
        {/* The context's quote block explains itself (simplify-v04 §1.7: no "With this context:"). */}
        {view.context && !compact ? (
          <div className="mt-2">
            <PlainText fold testId="handoff-context" text={view.context} />
          </div>
        ) : null}
        {compact ? null : <Files files={view.files} />}
        {trustInFooter ? null : trustLine}
        {view.removed && !compact ? (
          <p className="mt-1 text-xs text-warning-foreground max-md:text-13" data-testid="handoff-removed">
            Hidden characters and text that looked like OpenBots' own markers are shown as marks: you see exactly what {view.to.name} gets.
          </p>
        ) : null}
        {view.answer ? (
          <div className="mt-3" data-testid="handoff-answer">
            <p className="mb-1 text-xs text-muted-foreground max-md:text-13">
              {view.answer.apps ? `${view.to.name} used ${view.answer.apps} while working on this. ` : ""}
              {answerWaits ? `Its answer, before it goes back to ${view.from.name}:` : `${view.to.name}'s answer:`}
            </p>
            <FoldedMarkdown note={view.answer.truncated ? `… the rest stays in ${view.to.name}'s chat.` : null} testId="handoff-answer-text" text={view.answer.text} />
          </div>
        ) : null}
        {view.reason ? (
          <p className={cn("mt-2 text-xs max-md:text-13", view.tone === "refused" ? "text-error-foreground" : "text-muted-foreground")} data-testid="handoff-reason">
            {view.reason}
          </p>
        ) : null}
        {view.note && !compact ? (
          <p className="mt-2 text-xs text-muted-foreground max-md:text-13" data-testid="handoff-note">
            {view.note}
          </p>
        ) : null}

        {props.hint ? (
          <p className="mt-2 text-xs text-muted-foreground max-md:text-13" data-testid="handoff-hint">
            {props.hint}
          </p>
        ) : null}
        {props.pausedLink ? (
          <p className="mt-2 text-xs text-muted-foreground max-md:text-13" data-testid="handoff-paused-link">
            {props.pausedLink}
          </p>
        ) : null}
        {props.error ? (
          <p className="mt-2 text-xs text-error-foreground max-md:text-13" data-testid="handoff-error" role="alert">
            {props.error}
          </p>
        ) : null}
      </ChatCardBody>
      {props.actions.length > 0 || (props.link && !compact) ? (
        <ChatCardFooter note={waitingForTap ? undefined : props.link} stack>
          {trustInFooter ? trustLine : null}
          {/* A standing rule for the pair is a deliberate act (simplify §6 row 4): in "⋯", both Bots
              named in its label. Send once and Don't send stay visible. */}
          {props.actions.includes("always") ? (
            <Menu>
              <MenuTrigger
                disabled={props.busy !== null && props.busy !== undefined}
                render={
                  <ChatCardButton aria-label="More handoff options" data-testid="handoff-more" icon>
                    {props.busy === "always" ? <Spinner className="size-3.5" /> : <EllipsisIcon className="size-4" />}
                  </ChatCardButton>
                }
              />
              <MenuPopup align="start" className="max-w-[min(22rem,calc(100vw-2rem))]" side="top">
                <MenuItem
                  aria-description={`Saves a rule: ${view.from.name}'s handoffs to ${view.to.name} go without asking you`}
                  className="items-start"
                  data-action="always"
                  data-testid="handoff-always"
                  onClick={() => props.onAction?.("always")}
                  onKeyDown={refuseEnter}
                >
                  <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 text-warning" />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="whitespace-normal [overflow-wrap:anywhere]">{labels.always}</span>
                    <span className="text-xs whitespace-normal text-muted-foreground">
                      Saves a rule: {view.from.name}'s handoffs to {view.to.name} go without asking you. {view.to.name} keeps its own permissions.
                    </span>
                  </span>
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : null}
          {footerActions.map((action) => (
            <ChatCardButton
              data-action={action}
              data-testid={`handoff-${action}`}
              disabled={props.busy !== null && props.busy !== undefined}
              key={action}
              onClick={() => props.onAction?.(action)}
              // Don't send is as easy as Send once: outlined, the same height (simplify §6 row 2).
              tone={isPrimary(action) ? "primary" : "secondary"}
            >
              {props.busy === action ? <Spinner className="size-3.5" /> : null}
              {labels[action]}
            </ChatCardButton>
          ))}
        </ChatCardFooter>
      ) : compact ? null : (
        <div className="h-3" />
      )}
    </ChatCard>
  );
}

/**
 * A message another of the owner's Bots handed over (or its answer to one), on the left with that
 * Bot's identity: rendered only for a message the launcher's ledger names as a delivery.
 */
export function PeerBubble(props: {
  readonly from: BotIdentity;
  /** "Handed off by Research Analyst" / "Answer to your handoff". */
  readonly label: string;
  readonly at: string | null;
  readonly task: string;
  readonly context: string | null;
  readonly files: ReadonlyArray<string>;
  /** "Allowed by you · 3:14 PM" / "Sent back by you". */
  readonly consent: string | null;
  readonly link?: ReactNode;
  readonly role: "handoff" | "answer";
  /** An answer: its text is Markdown (`PeerMarkdown`); a handoff's task stays plain text. */
  readonly markdown?: boolean;
  /** A line under the text (an answer cut at 4,000 characters: where the rest is). */
  readonly note?: string | null;
}) {
  return (
    <div className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 max-md:block" data-role={props.role} data-testid="peer-message">
      <div className="max-md:hidden">
        <BotAvatar color={props.from.color} label={props.from.name} shape={props.from.shape} size={28} />
      </div>
      <div className="min-w-0">
        <div className="mt-[3px] mb-1 flex min-w-0 items-baseline gap-2 max-md:items-center">
          <span className="hidden max-md:inline-flex">
            <BotAvatar color={props.from.color} label={props.from.name} shape={props.from.shape} size={18} />
          </span>
          {/* The sender's name in its own colour (DESIGN §7), as the caption above and the reply below name it. */}
          <span
            // No colour of its own: the chat's --bot would be another Bot's, so the plain strong text.
            className={cn("min-w-0 truncate text-13.5 font-semibold", props.from.color ? "text-bot-text" : "text-strong")}
            data-testid="peer-name"
            style={props.from.color ? ({ "--bot": props.from.color } as CSSProperties) : undefined}
            title={props.from.name}
          >
            {props.from.name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground" data-testid="peer-label">
            {props.label}
          </span>
          {props.at ? <time className="shrink-0 text-xs whitespace-nowrap text-faint tabular-nums">{props.at}</time> : null}
        </div>
        <div className="max-w-[85%] rounded-[6px_18px_18px_18px] surface-edge bg-surface px-3.5 py-2.5 text-14.5 leading-[1.55] max-md:max-w-full max-md:text-base">
          {props.markdown ? (
            <div data-find-text="">
              <PeerMarkdown testId="peer-text" text={props.task} />
            </div>
          ) : (
            <p className="break-words whitespace-pre-wrap text-strong" data-find-text="" data-testid="peer-text" dir="auto">
              <PeerRuns text={props.task} />
            </p>
          )}
          {props.note ? <p className="mt-1 text-xs text-muted-foreground max-md:text-13">{props.note}</p> : null}
          {props.context ? (
            <div className="mt-2 border-t border-border-soft pt-2 text-13 max-md:text-sm">
              <PlainContext text={props.context} />
            </div>
          ) : null}
          <Files files={props.files} />
        </div>
        {props.consent || props.link ? (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground max-md:text-13" data-testid="peer-consent">
            {props.consent ? <span>{props.consent}</span> : null}
            {props.link}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function PlainContext(props: { readonly text: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const long = props.text.split("\n").length > 6 || props.text.length > 480;
  return (
    <>
      <p className={cn("break-words whitespace-pre-wrap text-muted-foreground", long && !open && "line-clamp-6")} data-testid="peer-context" dir="auto" id={id}>
        <PeerRuns text={props.text} />
      </p>
      {long ? (
        <button aria-controls={id} aria-expanded={open} className="mt-1 text-xs font-medium text-muted-foreground hover:text-foreground touch:min-h-11" onClick={() => setOpen((value) => !value)} type="button">
          {open ? "Show less" : "Show all"}
        </button>
      ) : null}
    </>
  );
}

/** Under the receiver's reply that answers a handoff: what became of that answer. */
export function HandoffAnswerLine(props: {
  readonly text: string;
  readonly actions: ReadonlyArray<HandoffCardAction>;
  readonly busy?: HandoffCardAction | null;
  readonly error?: string | null;
  /** A quiet line where the actions would be ("Answer handoffs on your computer."). */
  readonly hint?: string | null;
  readonly fromName: string;
  /** As the card's. */
  readonly launcherFed?: boolean;
  readonly onAction?: (action: HandoffCardAction) => void;
}) {
  const status = useFocusAfterTap(props.busy);
  return (
    // Phones: Send back takes its own row, so a long Bot name never makes it taller than Keep here (QA v0.4 B15).
    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground max-md:text-13 max-md:[&>[data-tone]]:basis-full" data-launcher-fed={props.launcherFed ? "" : undefined} data-testid="handoff-answer-row">
      <CornerDownRightIcon aria-hidden className="size-3.5 text-faint" />
      <span className="outline-none" data-testid="handoff-answer-status" ref={status} role="status" tabIndex={-1}>
        {props.text}
      </span>
      {props.hint ? <span data-testid="handoff-answer-hint">{props.hint}</span> : null}
      {props.actions.map((action) => (
        <ChatCardButton
          className="min-h-6.5 px-2 py-0.5 text-xs sm:min-h-6.5 touch:min-h-11"
          data-testid={`handoff-row-${action}`}
          disabled={props.busy !== null && props.busy !== undefined}
          key={action}
          onClick={() => props.onAction?.(action)}
          tone={action === "send-answer" ? "primary" : "ghost"}
        >
          {props.busy === action ? <Spinner className="size-3" /> : null}
          {action === "send-answer" ? `Send back to ${props.fromName}` : action === "keep-answer" ? "Keep here" : "Stop"}
        </ChatCardButton>
      ))}
      {props.error ? (
        <span className="text-error-foreground" role="alert">
          {props.error}
        </span>
      ) : null}
    </div>
  );
}
