/**
 * Message actions (research 18 item 10): the hover toolbar beside a message (its time, react,
 * quote, copy, copy link, read aloud on a reply, and for your own messages send again and edit), your reaction under it, the quote
 * card in a bubble and above the composer. Props only; bot-web keeps the reactions and the quote.
 *
 * Motion: the toolbar fades in on a mouse's hover only (--duration-color, the hover tier: it
 * appears dozens of times a session) and shows at once on focus or a touch; a reaction pops in
 * (enter-pop, the rare "it worked"); nothing animates on the keyboard.
 */
import { CheckIcon, CopyIcon, LinkIcon, PencilIcon, QuoteIcon, RotateCcwIcon, SmilePlusIcon, SquareIcon, Volume2Icon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "../lib/utils";

export interface MessageTime {
  /** "2:14 PM" */
  readonly short: string;
  /** "Friday, October 16 at 2:14 PM" (the tooltip and the screen reader's). */
  readonly long: string;
}

function ToolButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly testId: string;
  readonly pressed?: boolean;
  readonly buttonRef?: React.Ref<HTMLButtonElement> | undefined;
}) {
  return (
    <button
      aria-label={props.label}
      aria-pressed={props.pressed}
      className={cn(
        "press grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-row-hover hover:text-foreground focus-visible:outline-2 [&_svg]:size-[15px]",
        props.pressed && "bg-row-hover text-foreground",
      )}
      data-testid={props.testId}
      onClick={props.onClick}
      ref={props.buttonRef}
      title={props.label}
      type="button"
    >
      {props.children}
    </button>
  );
}

/** The six quick reactions as buttons (the toolbar's picker and the phone sheet's row). */
export function ReactionRow(props: {
  readonly reactions: ReadonlyArray<string>;
  readonly current: string | null;
  readonly onPick: (emoji: string) => void;
  readonly size?: "sm" | "lg";
}) {
  const large = props.size === "lg";
  return (
    <div className={cn("flex items-center", large ? "justify-between gap-1" : "gap-0.5")} data-testid="reaction-row" role="group" aria-label="React">
      {props.reactions.map((emoji) => (
        <button
          aria-label={`React ${emoji}`}
          aria-pressed={props.current === emoji}
          className={cn(
            "press grid place-items-center rounded-full leading-none hover:bg-row-hover",
            large ? "size-12 text-[24px]" : "size-7 text-[16px]",
            props.current === emoji && "bg-bot-tint",
          )}
          data-testid="reaction-pick"
          key={emoji}
          onClick={() => props.onPick(emoji)}
          type="button"
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}

/**
 * The toolbar beside a message: visible while the message is hovered or holds focus (its row is
 * a `group/message`), always in the layout so nothing moves when it shows.
 */
export function MessageToolbar(props: {
  readonly time: MessageTime | null;
  readonly reactions: ReadonlyArray<string>;
  readonly reaction: string | null;
  readonly onReact: (emoji: string) => void;
  readonly onQuote: () => void;
  /** "Quote in reply" (a room says "Reply": it wakes the Bot it quotes). */
  readonly quoteLabel?: string | undefined;
  readonly onCopy: () => Promise<boolean> | boolean;
  /** Copy a link to this message (its chat opens scrolled to it). */
  readonly onCopyLink?: (() => void) | undefined;
  readonly onSendAgain?: (() => void) | undefined;
  readonly onEdit?: (() => void) | undefined;
  /** Read aloud (a reply, where the browser can speak); a second tap stops it. */
  readonly onReadAloud?: (() => void) | undefined;
  /** It is being read now: the button says "Stop reading" and is pressed. */
  readonly readingAloud?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const [picking, setPicking] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const reactButton = useRef<HTMLButtonElement>(null);
  // Focus follows the picker: into it on open (your reaction, else the first), back to React on close.
  const returnFocus = useRef(false);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (picking) {
      const picks = [...(bar.current?.querySelectorAll<HTMLButtonElement>("[data-testid=reaction-pick]") ?? [])];
      (picks.find((button) => button.getAttribute("aria-pressed") === "true") ?? picks[0])?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      reactButton.current?.focus();
    }
  }, [picking]);
  const closePicker = () => {
    returnFocus.current = bar.current?.contains(document.activeElement) === true;
    setPicking(false);
  };
  return (
    <div
      aria-label="Message actions"
      className={cn(
        // Kept in place by the layout. The fade is the hover's alone (a fine pointer): focus shows it at once, and leaving hides it at once.
        "pointer-events-none flex items-center gap-0.5 rounded-lg border border-border-soft bg-popover p-0.5 opacity-0 shadow-float",
        "group-hover/message:pointer-events-auto group-hover/message:opacity-100 group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100",
        "pointer-fine:group-hover/message:transition-opacity pointer-fine:group-hover/message:duration-(--duration-color) pointer-fine:group-hover/message:ease-out",
        (picking || props.readingAloud) && "pointer-events-auto opacity-100",
        props.className,
      )}
      data-testid="message-toolbar"
      onKeyDown={(event) => {
        if (event.key === "Escape" && picking) {
          event.stopPropagation();
          closePicker();
        }
      }}
      ref={bar}
      role="toolbar"
    >
      {props.time ? (
        <time className="px-1.5 text-[11.5px] whitespace-nowrap text-faint tabular-nums" data-testid="message-time" title={props.time.long}>
          {props.time.short}
        </time>
      ) : null}
      {picking ? (
        <>
          <ReactionRow
            current={props.reaction}
            onPick={(emoji) => {
              closePicker();
              props.onReact(emoji);
            }}
            reactions={props.reactions}
          />
          <ToolButton label="Close reactions" onClick={closePicker} testId="message-react-close">
            <XIcon />
          </ToolButton>
        </>
      ) : (
        <>
          <ToolButton buttonRef={reactButton} label="React" onClick={() => setPicking(true)} testId="message-react">
            <SmilePlusIcon />
          </ToolButton>
          <ToolButton label={props.quoteLabel ?? "Quote in reply"} onClick={props.onQuote} testId="message-quote">
            <QuoteIcon />
          </ToolButton>
          <ToolButton
            label={copied ? "Copied" : "Copy"}
            onClick={() => {
              void Promise.resolve(props.onCopy()).then((ok) => {
                if (!ok) return;
                setCopied(true);
                if (timer.current) clearTimeout(timer.current);
                timer.current = setTimeout(() => setCopied(false), 1200);
              });
            }}
            testId="message-copy"
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </ToolButton>
          {props.onCopyLink ? (
            <ToolButton label="Copy link" onClick={props.onCopyLink} testId="message-copy-link">
              <LinkIcon />
            </ToolButton>
          ) : null}
          {props.onReadAloud ? (
            <ToolButton label={props.readingAloud ? "Stop reading" : "Read aloud"} onClick={props.onReadAloud} pressed={props.readingAloud === true} testId="message-read-aloud">
              {props.readingAloud ? <SquareIcon /> : <Volume2Icon />}
            </ToolButton>
          ) : null}
          {props.onSendAgain ? (
            <ToolButton label="Send again" onClick={props.onSendAgain} testId="message-send-again">
              <RotateCcwIcon />
            </ToolButton>
          ) : null}
          {props.onEdit ? (
            <ToolButton label="Edit as a new message" onClick={props.onEdit} testId="message-edit">
              <PencilIcon />
            </ToolButton>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * Your reaction, hanging off the message's bottom corner (Grok's pill; the message is its
 * positioned parent): 16px under it (clear of its last line), inside the next row's top margin,
 * so it moves nothing when it lands. `animate` pops it in (only when you just reacted); a tap
 * takes it back, on a 44px target.
 */
export function ReactionPill(props: { readonly emoji: string; readonly onRemove: () => void; readonly align: "start" | "end"; readonly animate?: boolean | undefined }) {
  return (
    <button
      aria-label={`Your reaction ${props.emoji}. Remove it`}
      className={cn(
        props.animate && "enter-pop",
        "absolute -bottom-4 z-[1] inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-bot-bubble px-2 text-[13px] leading-none ring-2 ring-canvas select-none hover:bg-row-hover",
        "before:absolute before:-inset-x-2 before:-inset-y-2.5 before:content-['']",
        props.align === "end" ? "end-2.5" : "start-2.5",
      )}
      data-find-skip=""
      data-pop={props.animate || undefined}
      data-testid="reaction-pill"
      onClick={props.onRemove}
      title="Remove your reaction"
      type="button"
    >
      {props.emoji}
    </button>
  );
}

/**
 * A quote: in a bubble (a button that jumps to the quoted message, when it is found) or above the
 * composer (with Remove). The text is shown as text, never Markdown.
 */
export function QuoteCard(props: {
  readonly text: string;
  /** "Chief of Staff" or "You". */
  readonly author?: string | null | undefined;
  readonly onOpen?: (() => void) | undefined;
  readonly onRemove?: (() => void) | undefined;
  readonly variant: "bubble" | "composer";
}) {
  const body = (
    <>
      <span aria-hidden="true" className="w-[3px] shrink-0 self-stretch rounded-full bg-[color-mix(in_srgb,var(--bot)_70%,transparent)]" />
      <span className="grid min-w-0 gap-0.5 text-start">
        {props.author ? <span className="truncate text-[11.5px] font-medium text-muted-foreground max-md:text-[12.5px]">{props.author}</span> : null}
        <span className={cn("text-[13px] leading-[1.45] text-foreground/85 max-md:text-[14px]", props.variant === "composer" ? "line-clamp-2" : "line-clamp-3")} dir="auto">
          {props.text}
        </span>
      </span>
    </>
  );
  if (props.variant === "composer") {
    return (
      <div className="flex items-start gap-2 rounded-xl bg-control/70 py-1.5 ps-2 pe-1" data-testid="composer-quote">
        <span className="flex min-w-0 flex-1 gap-2">{body}</span>
        {props.onRemove ? (
          <button
            aria-label="Remove the quote"
            className="press grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:size-11 [&_svg]:size-3.5"
            data-testid="composer-quote-remove"
            onClick={props.onRemove}
            type="button"
          >
            <XIcon />
          </button>
        ) : null}
      </div>
    );
  }
  const className = "flex w-full min-w-0 gap-2 rounded-lg py-1 ps-1 pe-2 text-start";
  return props.onOpen ? (
    <button aria-label={`Go to the quoted message: ${props.text}`} className={cn(className, "press hover:bg-black/5 dark:hover:bg-white/5")} data-testid="bubble-quote" onClick={props.onOpen} type="button">
      {body}
    </button>
  ) : (
    <div className={className} data-testid="bubble-quote">
      {body}
    </div>
  );
}
