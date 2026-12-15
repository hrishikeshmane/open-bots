/**
 * The chat feed's rows, props only (docs/hld/mockup.html `.msg`, `.user`, `.event`, `.worked`,
 * `.pending`, `.caption`). Data comes from bot-kit's BotFeedRow; bot-web wires commands.
 */
import { clampMessage, peerCaptionParts, peerCaptionText, type ChipIcon, type StepRow } from "@open-bots/bot-kit/chat";
import {
  ArrowLeftRightIcon,
  BrainIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleSlashIcon,
  CircleXIcon,
  ClockIcon,
  FileSearchIcon,
  FilePenIcon,
  FileTextIcon,
  GaugeIcon,
  GitForkIcon,
  GlobeIcon,
  HandshakeIcon,
  InfoIcon,
  KeyRoundIcon,
  LightbulbIcon,
  ListIcon,
  type LucideIcon,
  MessageSquareReplyIcon,
  MessagesSquareIcon,
  MinimizeIcon,
  MoonIcon,
  PencilLineIcon,
  PowerIcon,
  Repeat2Icon,
  ShieldCheckIcon,
  CircleStopIcon,
  CornerDownRightIcon,
  TerminalIcon,
  TriangleAlertIcon,
  UsersIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { Fragment, memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { Spinner } from "../components/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/tooltip";
import { cn } from "../lib/utils";
import { textDirection } from "../lib/textDirection";
import { BotMarkdown, type MarkdownMention } from "../markdown/BotMarkdown";
import { AppTile } from "./AppTile";
import { FailureAction } from "./FailureAction";
import { BotAvatar } from "./BotAvatar";
import { EXPAND_EVENT } from "./events";
import { FoldedMessageHeader } from "./FoldedMessageHeader";
import { WorkLogButton, WorkLogDetails, WorkLogList, WorkLogRow } from "./WorkLog";

import { appLocale } from "@open-bots/bot-kit/locale";
export interface BotIdentity {
  readonly name: string;
  readonly shape?: string | null | undefined;
  readonly color?: string | null | undefined;
}

/**
 * A Bot's message in a group chat (Grok, grok-visual-gap §10): the first of a run carries the Bot's
 * name as a muted label above its bubble, coloured in the Bot's colour on hover; no avatar per
 * message, on any screen. `named` false: a later message of the same run.
 */
export function BotRow(props: {
  readonly bot: BotIdentity;
  readonly named: boolean;
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}) {
  return (
    <div className={cn("min-w-0", props.className)} data-testid={props.testId}>
      {props.named ? (
        <div
          // 4px in from the bubble's edge, as Grok's (roomsfix: ps-4 put it right of the reply text).
          className="mb-1 truncate ps-1 text-[13.5px] text-muted-foreground transition-colors duration-(--duration-color) hover:text-bot-text"
          data-testid="bot-row-name"
          dir="auto"
          style={props.bot.color ? ({ "--bot": props.bot.color } as CSSProperties) : undefined}
          title={props.bot.name}
        >
          {props.bot.name}
        </div>
      ) : null}
      {props.children}
    </div>
  );
}

/** A reply taller than this folds to COLLAPSED_PX with Show more (research 18 item 10). */
const COLLAPSE_AT_PX = 720;
const COLLAPSED_PX = 440;
/**
 * What a reply's fold was, by its text (`foldKey`): whether it was tall enough to fold the last time
 * it was measured, and whether it was opened (Show more, the chat's find, a focus inside). The
 * chat's window empties rows far from the view and fills them again as they come back, so a reply
 * mounts many times: from here it starts folded or open as it was, in the commit that mounts it.
 * Up to FOLD_MEMORY replies, more than a fully loaded chat holds, the least recently mounted
 * forgotten first.
 */
const FOLD_MEMORY = 5_000;
const foldedReplies = new Map<string, boolean>();
const openedReplies = new Map<string, true>();
function rememberFold<V>(memory: Map<string, V>, key: string, value: V): void {
  memory.delete(key);
  memory.set(key, value);
  if (memory.size > FOLD_MEMORY) memory.delete(memory.keys().next().value!);
}
/** A reply's text as a short key (its length and an FNV-1a hash): the memory never holds the texts. */
export function foldKey(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

/** A reply's type in its bubble (Grok: 15px on a tighter 1.38 leading; phones keep 16px). */
const REPLY_TYPE = "text-[15px] leading-[22px] max-md:text-[16px] max-md:leading-[1.45]";

/**
 * Assistant text, in the type of the reply bubble around it (bot-web MessageRows ReplyMessage).
 * `data-find-text`: the chat's find searches it.
 * `collapsible`: a long reply folds (the chat passes it for replies that weren't the newest when
 * they came, so the one you just got is never folded under you).
 */
export const AssistantBody = memo(function AssistantBody(props: {
  readonly text: string;
  readonly streaming: boolean;
  readonly collapsible?: boolean | undefined;
  /** The Bots of the "Messages from …" caption above: their names in their colour (BotMarkdown). */
  readonly mentions?: ReadonlyArray<MarkdownMention> | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Remembered per reply text: a chat opened again starts folded right, so the measure below
  // changes nothing and no reply re-renders inside the commit that opens it.
  const key = useMemo(() => foldKey(props.text), [props.text]);
  const [tall, setTall] = useState(() => foldedReplies.get(key) ?? false);
  const [expanded, setOpen] = useState(() => openedReplies.has(key));
  const setExpanded = useCallback(
    (next: boolean | ((value: boolean) => boolean)) =>
      setOpen((value) => {
        const open = typeof next === "function" ? next(value) : next;
        if (open) rememberFold(openedReplies, key, true);
        else openedReplies.delete(key);
        return open;
      }),
    [key],
  );
  const bodyId = useId();
  const collapsible = props.collapsible === true && !props.streaming;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!collapsible || element === null) return;
    const measure = () => {
      const next = element.scrollHeight > COLLAPSE_AT_PX;
      rememberFold(foldedReplies, key, next);
      setTall(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    // The fold only clips below the match, so it is where it was; no synchronous render needed.
    const expand = () => setExpanded(true);
    element.addEventListener(EXPAND_EVENT, expand);
    return () => {
      observer.disconnect();
      element.removeEventListener(EXPAND_EVENT, expand);
    };
  }, [collapsible, key, setExpanded]);
  if (!collapsible) {
    return (
      <div className="contents" data-find-text="">
        <BotMarkdown className={REPLY_TYPE} mentions={props.mentions} streaming={props.streaming} text={props.text} />
      </div>
    );
  }
  const folded = tall && !expanded;
  return (
    <>
      <div
        className={cn(folded && "overflow-hidden [mask-image:linear-gradient(to_bottom,#000_72%,transparent)]")}
        data-collapsible=""
        data-find-text=""
        data-folded={folded || undefined}
        id={bodyId}
        // A link or a control tabbed into inside the fold opens it.
        onFocus={folded ? () => setExpanded(true) : undefined}
        ref={ref}
        style={folded ? { maxHeight: COLLAPSED_PX } : undefined}
      >
        <BotMarkdown className={REPLY_TYPE} mentions={props.mentions} streaming={false} text={props.text} />
      </div>
      {tall ? (
        <button
          aria-controls={bodyId}
          aria-expanded={!folded}
          className="mt-1 flex items-center text-[13px] font-medium text-muted-foreground hover:text-foreground max-md:min-h-11 max-md:text-[14px]"
          data-testid="assistant-message-more"
          onClick={() => setExpanded((value) => !value)}
          type="button"
        >
          {folded ? "Show more" : "Show less"}
        </button>
      ) : null}
    </>
  );
});

/** A message the feed's arrow keys move between: out of the tab order (one row at a time is in it, Feed). */
export const ROW_FOCUS = { tabIndex: -1, "data-message-row": "" } as const;
/** Its focus ring, only from the keyboard. */
export const ROW_RING = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas";

/**
 * Who wrote a message, heard before its words and never seen: the feed's side and colour show it.
 * Generated content (`::before`), so a screen reader reads it but the bubble's text, a copy, a
 * selection and the chat's find never hold it.
 */
export function SpeakerLabel(props: { readonly speaker?: string | null | undefined }) {
  return props.speaker ? <span className="sr-only before:content-[attr(data-speaker)]" data-speaker={`${props.speaker}:`} data-testid="message-speaker" /> : null;
}

/**
 * The user's bubble (T3's `rounded-2xl` shape): Grok's accent fill (theme.css `bubble-accent`), the
 * primary inverted, or the Bot's own colour with the ink that reads on it when Settings asks.
 */
export const UserBubble = memo(function UserBubble(props: {
  readonly text: string;
  /** Draws the text (every character of it, in order), e.g. with a group chat's mention chips. */
  readonly renderText?: ((text: string) => ReactNode) | undefined;
  readonly attribution?: string | null | undefined;
  /**
   * Who wrote it, for a screen reader only ("You:"): the bubble's side and colour say it to the eye
   * (qa-4 a11y). Not in the bubble's text: never copied, quoted or found (SpeakerLabel).
   */
  readonly speaker?: string | null | undefined;
  readonly local?: "sending" | "failed" | null | undefined;
  readonly error?: string | null | undefined;
  readonly onRetry?: (() => void) | undefined;
  /** A failed send's Delete (beside Retry): the message leaves the chat. */
  readonly onDelete?: (() => void) | undefined;
  readonly attachments?: ReactNode | undefined;
  /** A quote-reply's quote, at the top of the bubble (QuoteCard). */
  readonly quote?: ReactNode | undefined;
  /** Beside the bubble, at its start: the message toolbar (desktop). */
  readonly aside?: ReactNode | undefined;
  /** Under the bubble. */
  readonly footer?: ReactNode | undefined;
  /** On the bubble's bottom corners: the Bot's acknowledgement (BotReactionPill) and your reaction (ReactionPill). */
  readonly badge?: ReactNode | undefined;
  /** On the bubble: the phone's long-press handlers. */
  readonly holdProps?: HTMLAttributes<HTMLDivElement> | undefined;
  /** The pointer or the focus came to the message (its tray mounts then: bot-web MessageRows). */
  readonly onIntent?: (() => void) | undefined;
  /** The bubble takes focus from the feed's arrow keys (`data-message-row`, bot-web Feed). */
  readonly focusable?: boolean | undefined;
  /**
   * Another agent's message nobody's ledger names (research 29 arena E, T3 #23135): one line,
   * "Another agent sent a message", its words on a tap. Replaces the attribution line.
   */
  readonly folded?: { readonly label: string; readonly summary: string; readonly prefix: string } | undefined;
}) {
  // A long paste shows its start, with Show more (QA-033): never a feed-long bubble.
  const preview = useMemo(() => clampMessage(props.text), [props.text]);
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const foldId = useId();
  const [open, setOpen] = useState(false);
  const fold = useRef<HTMLDivElement>(null);
  const folded = props.folded !== undefined;
  // Find opens the fold before it measures the match: synchronously, so the range has a real box.
  useEffect(() => {
    const element = fold.current;
    if (!folded || element === null) return;
    const reveal = () => flushSync(() => setOpen(true));
    element.addEventListener(EXPAND_EVENT, reveal);
    return () => element.removeEventListener(EXPAND_EVENT, reveal);
  }, [folded]);
  const body = (
    <>
      {props.quote ? <div className="-mx-1.5 mb-1.5 whitespace-normal" data-find-skip="">{props.quote}</div> : null}
      {props.renderText ? props.renderText(preview === null || expanded ? props.text : `${preview}…`) : preview === null || expanded ? props.text : `${preview}…`}
      {preview !== null ? (
        <button
          aria-controls={bodyId}
          aria-expanded={expanded}
          className="mt-1 flex items-center text-[13px] font-medium whitespace-normal text-muted-foreground hover:text-foreground max-md:min-h-11 max-md:text-[14px]"
          data-testid="user-message-more"
          onClick={() => setExpanded((value) => !value)}
          type="button"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      ) : null}
    </>
  );
  return (
    <div className="group/message relative flex flex-col items-end gap-1" data-local={props.local ?? undefined} data-testid="user-message" onFocus={props.onIntent} onPointerOver={props.onIntent}>
      {props.attribution && !folded ? <span className="text-[11.5px] text-faint max-md:text-[12.5px]">{props.attribution}</span> : null}
      {props.attachments}
      {/* Only files (their cards are `attachments`): no empty bubble. */}
      {props.text === "" && props.attachments && !props.quote && !folded ? null : props.folded ? (
      <div className="flex w-full items-start justify-end gap-2">
      {props.aside}
      <div
        {...props.holdProps}
        {...(props.focusable ? ROW_FOCUS : null)}
        className={cn("relative min-w-0 max-w-[75%] rounded-[20px] bubble-accent max-md:max-w-[82%]", ROW_RING, open && "w-full")}
        data-message-target=""
      >
        <SpeakerLabel speaker={props.speaker} />
        {props.badge}
        <FoldedMessageHeader controls={foldId} expanded={open} holdProps={props.holdProps as HTMLAttributes<HTMLButtonElement> | undefined} icon={MessagesSquareIcon} label={props.folded.label} onToggle={() => setOpen((value) => !value)} prefix={props.folded.prefix} summary={props.folded.summary} />
        {/* Mounted while closed, so the chat's find reads it (and opens it on a match). */}
        <div
          className="px-3.5 pb-2.5 text-sm leading-[1.6] break-words whitespace-pre-wrap max-md:text-base"
          data-find-text=""
          data-folded={open ? undefined : ""}
          dir={textDirection(props.text) ?? "auto"}
          hidden={!open}
          id={foldId}
          ref={fold}
        >
          <div id={bodyId}>{body}</div>
        </div>
      </div>
      </div>
      ) : (
      <div className="flex w-full items-start justify-end gap-2">
      {props.aside}
      <div
        {...props.holdProps}
        {...(props.focusable ? ROW_FOCUS : null)}
        className={cn(
          "relative max-w-[75%] rounded-bubble bubble-accent px-3.5 py-2.5 text-[15px] leading-[22px] break-words whitespace-pre-wrap max-md:max-w-[82%] max-md:text-base",
          ROW_RING,
          // Dimmed only once a send is slow, as "Sending…" shows (a quick one never flickers,
          // MOTION-REVIEW-2 N8): mounted at full, it dims after 600 ms and brightens back at once
          // the server has it.
          "transition-opacity duration-(--duration-color) ease-(--ease-out)",
          props.local === "sending" && "opacity-75 delay-600 starting:opacity-100",
        )}
        // The text reads in the direction of most of its words (an Arabic message right-to-left,
        // even one opening with an English term: T3 #22777; B7).
        dir={textDirection(props.text) ?? "auto"}
        // The chat's find searches it (its Show more button is skipped).
        data-find-text=""
        // A quote card's jump rings it (bot-web lib/cards scrollToMessage).
        data-message-target=""
        id={bodyId}
      >
        <SpeakerLabel speaker={props.speaker} />
        {body}
        {props.badge}
      </div>
      </div>
      )}
      {props.footer}
      {props.local === "failed" ? (
        <span className="flex items-center gap-1.5 text-xs text-destructive-foreground">
          <CircleAlertIcon aria-hidden="true" className="size-3.5" />
          {props.error ?? "Not sent"}
          {props.onRetry ? (
            <FailureAction onClick={props.onRetry} testId="user-message-retry">
              Retry
            </FailureAction>
          ) : null}
          {props.onDelete ? (
            <FailureAction onClick={props.onDelete} testId="user-message-delete">
              Delete
            </FailureAction>
          ) : null}
        </span>
      ) : props.local === "sending" ? (
        // Hung in the gap under the bubble (the next row's top margin), so it moves nothing when it
        // goes; it shows only once a send is slow (a quick one never flashes it).
        <span className="pointer-events-none absolute top-full end-0 mt-0.5 text-[11.5px] text-faint sending-late" data-testid="user-message-sending">
          Sending…
        </span>
      ) : null}
    </div>
  );
});

/**
 * The Bot's one-emoji acknowledgement on your message (DESIGN §6): T3's PullRequestReactions pill
 * shape (`h-6 rounded-full px-2 text-xs`) on the bubble's bottom corner, in the Bot's soft bubble
 * colour with a 2px canvas ring (Grok's pill, apart from your accent-coloured bubble). Not a button (you can't react back). `animate`: it just arrived (a live
 * turn, never a history load): it pops in once (`chip-pop`, Grok's small overshoot; reduced motion fades only).
 */
export function BotReactionPill(props: {
  readonly name: string;
  readonly emoji: string;
  readonly animate?: boolean | undefined;
  /**
   * Which bottom corner: the right one, or the left one where your own reaction sits under the
   * right. It hangs 16px under the bubble (clear of its last line), inside the next row's top
   * margin (20px, 16px on a phone), so it never moves anything when it lands.
   */
  readonly corner?: "right" | "left" | undefined;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            aria-label={`${props.name} reacted ${props.emoji}`}
            className={cn(
              "absolute -bottom-4 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-bot-bubble px-2 text-xs leading-none whitespace-nowrap ring-2 ring-canvas select-none",
              props.corner === "left" ? "start-2.5" : "end-2.5",
              props.animate && "chip-pop",
            )}
            data-corner={props.corner ?? "right"}
            // The chat's find reads the bubble's words, not this.
            data-find-skip=""
            data-pop={props.animate || undefined}
            data-testid="bot-reaction"
            role="img"
          />
        }
      >
        {props.emoji}
      </TooltipTrigger>
      <TooltipPopup>{`${props.name}: ${props.emoji}`}</TooltipPopup>
    </Tooltip>
  );
}

const CHIP_ICONS: Readonly<Record<ChipIcon, LucideIcon>> = {
  routine: Repeat2Icon,
  "routine-created": ClockIcon,
  memory: BrainIcon,
  notice: TriangleAlertIcon,
  stopped: CircleStopIcon,
  redirected: CornerDownRightIcon,
  ok: CircleCheckIcon,
  fail: CircleXIcon,
  switch: ArrowLeftRightIcon,
  thread: GitForkIcon,
  compaction: MinimizeIcon,
  info: InfoIcon,
  intro: HandshakeIcon,
  quiet: MoonIcon,
  limit: GaugeIcon,
};

/**
 * A centered event (mockup `.event`): "⟳ Morning scan 7:30 AM", "Created routine End-of-week recap
 * Fridays at 5:00 PM". With `onToggle` it is a disclosure (a quiet run's chip opens what it did).
 */
export const EventChip = memo(function EventChip(props: {
  readonly icon: ChipIcon;
  readonly text: string;
  readonly strong: string | null;
  readonly detail: string | null;
  readonly tone: "default" | "warn" | "ok" | "fail";
  readonly more: string | null;
  /** Plain text right after `strong` (": nothing new"). */
  readonly after?: string | null | undefined;
  readonly kind?: string | null | undefined;
  readonly onToggle?: (() => void) | undefined;
  readonly expanded?: boolean | undefined;
  readonly controls?: string | undefined;
  /** Words on the toggle ("Show reply"); without, a chevron only. */
  readonly toggleLabel?: string | null | undefined;
}) {
  const Icon = CHIP_ICONS[props.icon] ?? InfoIcon;
  const className = cn(
    "flex flex-wrap items-center justify-center gap-[7px] self-center text-center text-[12.5px] text-muted-foreground max-md:text-[13px]",
    props.tone === "warn" && "text-warning-foreground",
    props.tone === "fail" && "text-destructive-foreground",
  );
  const content = (
    <>
      <Icon aria-hidden="true" className={cn("size-3.5", props.tone === "default" || props.tone === "ok" ? "text-faint" : "")} strokeWidth={1.75} />
      {props.text ? <span>{props.text}</span> : null}
      {props.strong && props.after ? (
        <span>
          <span className="font-medium text-foreground">{props.strong}</span>
          {props.after}
        </span>
      ) : props.strong ? (
        <span className="font-medium text-foreground">{props.strong}</span>
      ) : null}
      {props.detail ? <span className="text-faint">{props.detail}</span> : null}
    </>
  );
  if (props.onToggle) {
    return (
      <button
        aria-controls={props.controls}
        aria-expanded={props.expanded === true}
        className={cn(className, "group/chip press rounded-md hover:text-foreground max-md:min-h-11")}
        data-chip={props.kind}
        data-icon={props.icon}
        data-testid="event-chip"
        // A disclosure like "Worked for Xs ›": the same press, chevron turn and keyboard rule.
        onClick={(event) => {
          markInput(event);
          props.onToggle?.();
        }}
        title={props.more ?? undefined}
        type="button"
      >
        {content}
        {props.toggleLabel ? <span className="text-faint underline decoration-border underline-offset-2 group-hover/chip:text-muted-foreground">{props.toggleLabel}</span> : null}
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            "size-3 text-faint transition-transform motion-reduce:transition-none group-hover/chip:text-muted-foreground group-data-[input=keyboard]/chip:transition-none",
            props.expanded && "rotate-90",
          )}
          strokeWidth={2.25}
        />
      </button>
    );
  }
  return (
    <div className={className} data-chip={props.kind} data-icon={props.icon} data-testid="event-chip" title={props.more ?? undefined}>
      {content}
    </div>
  );
});

/**
 * Start fresh's line (T3's "New session" divider): where the Bot's new conversation begins. Armed
 * (`next`), it waits at the end with Undo until the message that starts it is sent.
 */
export function ContextBoundary(props: { readonly text: string; readonly note: string; readonly next: boolean; readonly onUndo?: (() => void) | undefined }) {
  return (
    // A centred faint caption like the day's: no hairlines (Grok draws none in a DM).
    <div className="flex w-full items-center justify-center text-xs text-faint max-md:text-[13px]" data-next={props.next || undefined} data-testid="context-boundary" role={props.onUndo ? undefined : "separator"} title={props.note}>
      <span className="flex shrink-0 items-center gap-2">
        <span>{props.text}</span>
        <span className="sr-only">{props.note}</span>
        {props.onUndo ? (
          <button className="press rounded-sm text-muted-foreground underline decoration-current/30 underline-offset-2 hover:text-foreground max-md:min-h-11" data-testid="context-boundary-undo" onClick={props.onUndo} type="button">
            Undo
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** The time stamp at the top of a run of messages, "Today 3:38 PM" (shell design §3: 12px faint, centred). */
export function DayCaption(props: { readonly text: string }) {
  return (
    <div className="self-center text-center text-xs leading-4 text-faint tabular-nums" data-testid="time-stamp" role="separator">
      {props.text}
    </div>
  );
}

/**
 * "Messages from A and B" (DESIGN §7) before messages other Bots sent: DayCaption's centered faint
 * line, each name a 14px face and the name in `text-strong`. Not T3's TimelineSystemDivider: its
 * hairlines are what Grok drops, and the feed's other captions have none.
 */
export function PeerCaption(props: { readonly senders: ReadonlyArray<BotIdentity> }) {
  const { named, others } = peerCaptionParts(props.senders);
  const parts: Array<ReactNode> = named.map((sender, index) => (
    <span className="inline-flex items-center gap-1 align-bottom font-medium text-strong" data-sender="" key={`${index}:${sender.name}`}>
      <BotAvatar color={sender.color} shape={sender.shape} size={14} />
      {sender.name}
    </span>
  ));
  if (others > 0) parts.push(<span key="others">{others} others</span>);
  return (
    <div
      aria-label={peerCaptionText(props.senders.map((sender) => sender.name))}
      className="self-center text-center text-xs text-faint max-md:text-[13px]"
      data-testid="peer-caption"
      role="separator"
    >
      {"Messages from "}
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index === 0 ? null : index === parts.length - 1 ? " and " : ", "}
          {part}
        </Fragment>
      ))}
    </div>
  );
}

/** "Worked for 48s ›" (mockup `.worked`). */
/**
 * Marks how a disclosure toggle was pressed (`data-input`: a click with no pointer, Enter or
 * Space, has `detail` 0). Keyboard actions never animate: the chevron turns at once, and the
 * feed (bot-web rowMotion) skips the reveal of the log it opens.
 */
function markInput(event: MouseEvent<HTMLElement>): void {
  event.currentTarget.dataset.input = event.detail === 0 ? "keyboard" : "pointer";
  // When: two toggles can open the same log (a quiet chip and the fold it reveals); the feed
  // goes by the one pressed last.
  event.currentTarget.dataset.inputAt = String(Math.round(event.timeStamp));
}

/**
 * "Worked for 48s ›": a finished turn folded into one line (simplify-v04 change 6), on T3's work-log
 * row (WorkLog.tsx's geometry, focus ring and hover). Phones: a 44px target.
 */
export const WorkedToggle = memo(function WorkedToggle(props: {
  readonly label: string;
  readonly expanded: boolean;
  readonly failed?: boolean | undefined;
  readonly onToggle: () => void;
  readonly controls?: string | undefined;
  /** What ran, after the time ("Edited MEMORY.md"): a folded turn never hides what it did. */
  readonly summary?: string | null | undefined;
}) {
  return (
    <div className="mb-2 w-fit max-w-full max-md:mb-0 max-md:[&>button]:min-h-11">
      <WorkLogButton
        aria-controls={props.controls}
        aria-expanded={props.expanded}
        data-testid="worked-toggle"
        label={
          <span className="text-[12.5px] text-faint group-hover/timeline-row:text-muted-foreground max-md:text-[13.5px]">
            {props.label}
            {props.summary ? <span data-testid="worked-summary"> · {props.summary}</span> : null}
          </span>
        }
        onClick={(event) => {
          markInput(event);
          props.onToggle();
        }}
        trailing={
          <>
            {props.failed ? <span aria-label="with a failure" className="size-1.5 shrink-0 rounded-full bg-destructive" role="img" /> : null}
            <ChevronRightIcon
              aria-hidden="true"
              className={cn(
                "size-3 shrink-0 text-faint transition-transform motion-reduce:transition-none group-hover/timeline-row:text-muted-foreground group-data-[input=keyboard]/timeline-row:transition-none",
                props.expanded && "rotate-90",
              )}
              strokeWidth={2.25}
            />
          </>
        }
      />
    </div>
  );
});

const STEP_ICONS: Readonly<Record<StepRow["icon"], LucideIcon>> = {
  thought: LightbulbIcon,
  command: TerminalIcon,
  edit: FilePenIcon,
  search: FileSearchIcon,
  web: GlobeIcon,
  browser: GlobeIcon,
  read: FileTextIcon,
  tool: WrenchIcon,
  app: WrenchIcon,
  t3: ShieldCheckIcon,
  helper: UsersIcon,
  approval: ShieldCheckIcon,
  question: MessageSquareReplyIcon,
  compaction: MinimizeIcon,
  unknown: InfoIcon,
};

/**
 * The steps of a run, in place (the log under "Worked for Xs ›"). Each line expands to its detail.
 * Several consecutive steps sit behind T3's one summary line ("Read 3 files and ran 2 commands",
 * `summary`: the adapter's `summarizeWorkSteps`), as T3's work groups do.
 */
export const StepList = memo(function StepList(props: {
  readonly steps: ReadonlyArray<StepRow>;
  readonly id?: string | undefined;
  readonly summary?: string | null | undefined;
  /** A browser step's screenshot (`step.shot`), drawn under its line: the app fetches it (null: none). */
  readonly renderShot?: ((shot: string) => ReactNode) | undefined;
  /** Loads a collapsed group's steps (`step.deferred`): null when it worked, else what went wrong. */
  readonly onLoadMore?: ((anchorId: string) => Promise<string | null>) | undefined;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const grouped = props.summary !== null && props.summary !== undefined && props.steps.length >= 2;
  const [groupOpen, setGroupOpen] = useState(false);
  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div
      // Phones: every expandable line is a 44px target (WorkLog rows are 24px and take no className).
      className="mb-1 border-s border-border-soft ps-3 text-[13px] max-md:ps-2.5 max-md:[&_[role=button]]:flex max-md:[&_[role=button]]:min-h-11 max-md:[&_[role=button]]:flex-col max-md:[&_[role=button]]:justify-center"
      data-testid="step-list"
      id={props.id}
    >
      <WorkLogList>
        {grouped ? (
          <WorkLogButton
            aria-expanded={groupOpen}
            data-testid="step-group"
            icon={<ListIcon aria-hidden="true" className="size-3.5 text-faint" strokeWidth={1.75} />}
            label={<span className="text-[13px] text-muted-foreground max-md:text-[14px]">{props.summary}</span>}
            onClick={() => setGroupOpen((value) => !value)}
            trailing={<ChevronRightIcon aria-hidden="true" className={cn("size-3 shrink-0 text-faint transition-transform motion-reduce:transition-none", groupOpen && "rotate-90")} strokeWidth={2.25} />}
          />
        ) : null}
        {/* A failed step never folds: a closed group still shows it (simplify §6 row 7). */}
        {(grouped && !groupOpen ? props.steps.filter((step) => step.status === "fail") : props.steps).map((step) => {
          const Icon = STEP_ICONS[step.icon] ?? WrenchIcon;
          const expanded = open.has(step.key);
          const hasDetail = step.detail !== null && step.detail.trim().length > 0;
          const more = step.deferred && props.onLoadMore ? <MoreStepsRow anchorId={step.deferred.anchorId} count={step.deferred.more} key={`${step.key}:more`} onLoad={props.onLoadMore} /> : null;
          return [
            <WorkLogRow
              aria-expanded={hasDetail ? expanded : undefined}
              data-status={step.status}
              icon={step.app ? <AppTile app={step.app} /> : <Icon aria-hidden="true" className="size-3.5 text-faint" strokeWidth={1.75} />}
              key={step.key}
              label={
                <span className="text-[13px] text-muted-foreground max-md:text-[14px]">
                  {step.app ? <span className="me-1.5 font-medium text-foreground">{step.app.label}</span> : null}
                  {step.label}
                  {step.mono ? <code className="ms-1.5 font-mono text-[12px] text-foreground">{step.mono}</code> : null}
                </span>
              }
              onClick={hasDetail ? () => toggle(step.key) : undefined}
              onKeyDown={
                hasDetail
                  ? (event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        toggle(step.key);
                      }
                    }
                  : undefined
              }
              role={hasDetail ? "button" : undefined}
              tabIndex={hasDetail ? 0 : undefined}
              trailing={
                step.status === "fail" ? (
                  <XIcon aria-label="Failed" className="size-3.5 shrink-0 text-destructive-foreground" />
                ) : step.status === "running" ? (
                  <Spinner className="size-3.5 shrink-0 text-faint" />
                ) : step.durationMs !== null && step.durationMs >= 1_000 ? (
                  <span className="shrink-0 font-mono text-[11px] text-faint tabular-nums">{formatStepDuration(step.durationMs)}</span>
                ) : step.status === "ok" && step.icon === "app" ? (
                  <CheckIcon aria-label="Done" className="size-3.5 shrink-0 text-faint" />
                ) : null
              }
            >
              {step.shot && props.renderShot ? <WorkLogDetails kind="media">{props.renderShot(step.shot)}</WorkLogDetails> : null}
              {expanded && hasDetail ? (
                <WorkLogDetails>
                  {step.markdown ? (
                    <BotMarkdown text={step.detail!} variant="muted" />
                  ) : (
                    <pre className="font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">{step.detail}</pre>
                  )}
                </WorkLogDetails>
              ) : null}
            </WorkLogRow>,
            more,
          ];
        })}
      </WorkLogList>
    </div>
  );
});

/**
 * "212 more steps" under a big finished group's first step (T3 sends such a group as its first
 * step, #26240): a tap loads the rest in place; a failure says so and can be tapped again.
 */
function MoreStepsRow(props: { readonly anchorId: string; readonly count: number; readonly onLoad: (anchorId: string) => Promise<string | null> }) {
  const [state, setState] = useState<{ readonly loading: boolean; readonly error: string | null }>({ loading: false, error: null });
  const steps = `${props.count.toLocaleString(appLocale())} more ${props.count === 1 ? "step" : "steps"}`;
  const load = () => {
    if (state.loading) return;
    setState({ loading: true, error: null });
    void props.onLoad(props.anchorId).then(
      // Loaded: the row stays "Loading…" until the steps replace it (no flash of the count).
      (error) => setState({ loading: error === null, error }),
      () => setState({ loading: false, error: "Couldn't load them" }),
    );
  };
  return (
    <WorkLogButton
      aria-busy={state.loading || undefined}
      data-state={state.loading ? "loading" : state.error ? "error" : "idle"}
      data-testid="more-steps"
      icon={<ListIcon aria-hidden="true" className="size-3.5 text-faint" strokeWidth={1.75} />}
      label={<span className="text-[13px] text-muted-foreground max-md:text-[14px]">{state.loading ? `Loading ${steps}…` : state.error ? `Couldn't load ${steps} · Try again` : steps}</span>}
      onClick={load}
      trailing={state.loading ? <Spinner className="size-3.5 shrink-0 text-faint" /> : <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0 text-faint" strokeWidth={2} />}
    />
  );
}

/** "0.7s", "12s", "1m 4s" for a finished step. */
function formatStepDuration(ms: number): string {
  if (ms < 10_000) return `${(Math.round(ms / 100) / 10).toFixed(1)}s`;
  const seconds = Math.round(ms / 1_000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** A once-a-second clock for live timers (only the row that shows it re-renders). */
export function useNowSecond(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

function formatTimer(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1_000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/**
 * The label to show, held at least `dwellMs` once shown so each phrase can be read (a run can go
 * through "Thinking", "Reading 3 files" and "Running a command" in a second); the newest one
 * takes over when the current one's time is up. The first one's time starts when the words show
 * (`firstAfterMs` after the row arrives; at once when `wordsNow` says they showed with it).
 * Two labels give way at once, as there is nothing in them to read: one replaced before its words
 * showed (nobody read it: the row arriving as a run started read "Starting 2s" while the reply's
 * first words were already up), and one that names no step (`placeholder`: "Starting", "Working"),
 * which only says nothing more is known yet. The one it replaced (`previous`, fading out) is
 * dropped once `swapMs` is over: kept, the row read "WorkingWriting 3s" to find-in-page and a
 * selection for the rest of the run (H6).
 */
function useDwellLabel(
  label: string,
  placeholder: boolean,
  dwellMs: number,
  firstAfterMs: number,
  swapMs: number,
  wordsNow: () => boolean,
): { readonly current: string; readonly previous: string | null } {
  const [shown, setShown] = useState<{ readonly current: string; readonly placeholder: boolean; readonly previous: string | null; readonly at: number }>(() => ({ current: label, placeholder, previous: null, at: Date.now() + firstAfterMs }));
  // Words that showed with the row (it was there when the chat opened): their time starts now.
  useLayoutEffect(() => {
    if (firstAfterMs > 0 && wordsNow()) setShown((was) => ({ ...was, at: Math.min(was.at, Date.now()) }));
    // Once, as the row arrives: later, the words have shown either way.
  }, []);
  useEffect(() => {
    if (label === shown.current) return;
    const wait = Date.now() < shown.at || shown.placeholder ? 0 : Math.max(0, shown.at + dwellMs - Date.now());
    const timer = window.setTimeout(
      () =>
        setShown((was) => {
          if (was.current === label) return was;
          // Not shown yet: the new label takes its place, and its time still starts when the words show.
          if (Date.now() < was.at) return { current: label, placeholder, previous: null, at: was.at };
          return { current: label, placeholder, previous: was.current, at: Date.now() };
        }),
      wait,
    );
    return () => window.clearTimeout(timer);
  }, [label, placeholder, shown, dwellMs]);
  useEffect(() => {
    if (shown.previous === null) return;
    const timer = window.setTimeout(() => setShown((was) => (was === shown ? { ...was, previous: null } : was)), swapMs);
    return () => window.clearTimeout(timer);
  }, [shown, swapMs]);
  return shown;
}

/**
 * The single live row (mockup `.pending`): the bobbing avatar, what the Bot is doing, a timer. It
 * stages itself when it arrives while you watch (docs/design/motion/PLANS/012-chat-feel.md): the
 * mark alone, the words after --duration-typing-words; a new label cross-fades over the old one
 * (--duration-typing-swap, opacity only) once the old one has been up `dwellMs`.
 */
export const PendingRow = memo(function PendingRow(props: {
  readonly bot: BotIdentity;
  readonly label: string;
  /** The run's work start (ISO); `fallbackStartMs` until the server answers a send. */
  readonly startedAt: string | null;
  /** Time already spent waiting on you, left out like the fold leaves it out. */
  readonly waitedMs?: number | undefined;
  readonly fallbackStartMs?: number | null | undefined;
  readonly progress?: string | null | undefined;
  readonly expanded?: boolean | undefined;
  readonly stepCount?: number | undefined;
  readonly onToggle?: (() => void) | undefined;
  /** The label names no step ("Starting", "Working"): the next replaces it at once. */
  readonly placeholder?: boolean | undefined;
  /** How long a label stays before the next replaces it (--duration-typing-dwell); 0: at once. */
  readonly dwellMs?: number | undefined;
  /** When its words show after it arrives (--duration-typing-words), for the first label's dwell. */
  readonly wordsAfterMs?: number | undefined;
  /** How long the replaced label fades out (--duration-typing-swap) before it leaves the row. */
  readonly swapMs?: number | undefined;
}) {
  const now = useNowSecond(true);
  const start = props.startedAt ? Date.parse(props.startedAt) : (props.fallbackStartMs ?? null);
  // The same number the fold will show: the run's work time, minus waiting on you.
  const elapsed = start !== null && Number.isFinite(start) ? now - start - (props.waitedMs ?? 0) : null;
  const canToggle = props.onToggle !== undefined && (props.stepCount ?? 0) > 0;
  const rowRef = useRef<HTMLDivElement>(null);
  // The words wait only in a chat that was ready when the row arrived (the class below).
  const label = useDwellLabel(props.label, props.placeholder === true, props.dwellMs ?? 0, props.wordsAfterMs ?? 0, props.swapMs ?? 0, () => rowRef.current?.closest("[data-chat-ready]") == null);
  // The words wait --duration-typing-words after the row arrives in a live chat, then fade in: the
  // mark first, alone (a row there when the chat opens shows its words at once). Counted from the
  // row's arrival, not the words' element: it is made again when the row becomes a toggle (span to
  // button), and replaying the whole wait there blanked the words for 2 s as the first step came.
  const [arrivedAt] = useState(() => Date.now());
  const wordsLeftMs = props.wordsAfterMs === undefined ? null : Math.max(0, arrivedAt + props.wordsAfterMs - Date.now());
  const content = (
    <span
      className={cn(
        "transition-opacity duration-(--duration-enter) ease-(--ease-out)",
        wordsLeftMs === null ? "delay-(--duration-typing-words) in-data-[chat-ready]:starting:opacity-0" : wordsLeftMs > 0 && "in-data-[chat-ready]:starting:opacity-0",
      )}
      data-pending-words=""
      style={wordsLeftMs ? { transitionDelay: `${wordsLeftMs}ms` } : undefined}
    >
      {/* The old label fades out where it was while the new one fades in; only the new one takes room. */}
      <span className="relative inline-block">
        {label.previous !== null ? (
          <span aria-hidden="true" className="absolute inset-y-0 start-0 whitespace-nowrap opacity-0 transition-opacity duration-(--duration-typing-swap) ease-(--ease-out)" key={label.previous}>
            {label.previous}
          </span>
        ) : null}
        {/* Fades in only over the label it replaces (the first one comes with the words). */}
        <span className={cn("inline-block transition-opacity duration-(--duration-typing-swap) ease-(--ease-out)", label.previous !== null && "in-data-[chat-ready]:starting:opacity-0")} key={label.current}>
          {label.current}
        </span>
      </span>
      {props.progress ? <span className="ms-1.5 text-faint tabular-nums">{props.progress}</span> : null}
      {elapsed !== null ? <time className="ms-1.5 text-xs text-faint tabular-nums">{formatTimer(elapsed)}</time> : null}
      {canToggle ? (
        <ChevronRightIcon aria-hidden="true" className={cn("ms-0.5 inline size-3 text-faint transition-transform motion-reduce:transition-none group-data-[input=keyboard]/pending:transition-none", props.expanded && "rotate-90")} strokeWidth={2.25} />
      ) : null}
    </span>
  );
  return (
    <div className="grid grid-cols-[28px_1fr] items-center gap-3 text-[13px] text-muted-foreground max-md:grid-cols-[20px_1fr] max-md:gap-2.5 max-md:text-[14.5px]" data-testid="pending-row" ref={rowRef}>
      <BotAvatar className="ms-1 max-md:ms-0" color={props.bot.color} shape={props.bot.shape} size={20} state="working" />
      {canToggle ? (
        <button
          aria-expanded={props.expanded}
          className="group/pending press justify-self-start text-start hover:text-foreground max-md:min-h-11"
          onClick={(event) => {
            markInput(event);
            props.onToggle?.();
          }}
          type="button"
        >
          {content}
        </button>
      ) : (
        <span>{content}</span>
      )}
    </div>
  );
});

/** A resolved card, one line (what was sent, answered, saved). */
export const OutcomeLine = memo(function OutcomeLine(props: {
  readonly icon: "sent" | "discarded" | "edited" | "allowed" | "denied" | "answered" | "secret-saved" | "secret-declined" | "ended" | "interrupted";
  readonly text: string;
  readonly detail: string | null;
  readonly app: { readonly slug: string; readonly label: string; readonly icon: string } | null;
}) {
  const positive = props.icon === "sent" || props.icon === "allowed" || props.icon === "secret-saved";
  const Icon =
    props.icon === "answered"
      ? MessageSquareReplyIcon
      : props.icon === "edited"
        ? PencilLineIcon
        : props.icon === "interrupted"
          ? PowerIcon
      : props.icon === "secret-saved"
        ? KeyRoundIcon
        : positive
          ? CircleCheckIcon
          : props.icon === "ended"
            ? CircleSlashIcon
            : CircleXIcon;
  return (
    <div className="flex min-w-0 items-center gap-2 text-[13px] max-md:text-[14px]" data-testid="outcome-line">
      <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", positive ? "text-success" : "text-faint")} data-outcome-icon="" strokeWidth={2.25} />
      {props.app ? <AppTile app={props.app} /> : null}
      {/* The label never shrinks: beside a long preview it stays on one line ("You answered") and the
          preview truncates to the rest, even to nothing (fresh-install QA FI-13; a shrink weight still
          took a fraction of a pixel from the label, enough to wrap it). Only a label longer than the
          row itself (an address) wraps, never wider than the feed, which would scroll sideways (QA R3-006). */}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className={cn("max-w-full shrink-0 [overflow-wrap:anywhere]", positive ? "text-foreground" : "text-muted-foreground")} data-outcome-label="" dir="auto">
          {props.text}
        </span>
        {props.detail ? (
          <span className="min-w-0 truncate text-faint" data-outcome-detail="">
            · <bdi>{props.detail}</bdi>
          </span>
        ) : null}
      </span>
    </div>
  );
});
