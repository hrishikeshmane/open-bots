/**
 * Message actions (research 18 item 10): the hover tray beside a message (Grok's: react, reply and
 * "⋯"; inside "⋯" its time, copy, copy link, read aloud on a reply, and for your own messages send
 * again and edit), your reaction under it, the quote card in a bubble and above the composer.
 * Props only; bot-web keeps the reactions and the quote.
 *
 * Motion: the tray shows at once, on a mouse's hover (hover-capable pointers only), on focus or
 * a touch: it appears dozens of times a session (T3 #25251, Grok's hover reveal). A reaction pops
 * in (chip-pop, Grok's small overshoot); nothing animates on the keyboard.
 */
import { CheckIcon, CopyIcon, EllipsisIcon, LinkIcon, PencilIcon, ReplyIcon, RotateCcwIcon, SmilePlusIcon, SquareIcon, Volume2Icon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../components/menu";
import { cn } from "../lib/utils";
import { SwapIcon } from "../components/SwapIcon";

export interface MessageTime {
  /** "2:14 PM" */
  readonly short: string;
  /** "Friday, October 16 at 2:14 PM" (the tooltip and the screen reader's). */
  readonly long: string;
}

/** A tray button: out of the tab order (the arrow keys reach it from its message, `rove`). */
const TOOL = "press grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-row-hover hover:text-foreground focus-visible:outline-2 data-popup-open:bg-row-hover data-popup-open:text-foreground [&_svg]:size-[15px]";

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
      className={cn(TOOL, props.pressed && "bg-row-hover text-foreground")}
      data-testid={props.testId}
      onClick={props.onClick}
      ref={props.buttonRef}
      tabIndex={-1}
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
            large ? "size-12 text-24" : "size-7 text-16",
            props.current === emoji && "bg-bot-tint",
          )}
          data-testid="reaction-pick"
          key={emoji}
          onClick={() => props.onPick(emoji)}
          // In the tray: the arrow keys move along it, as along its buttons.
          tabIndex={large ? undefined : -1}
          type="button"
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}

/**
 * ← and → along the tray's buttons (Home and End to its ends), from one of them; ← past the first
 * and Esc go back to the message (`[data-message-row]`, bot-web's message rows).
 */
function rove(event: KeyboardEvent<HTMLDivElement>, bar: HTMLDivElement | null): void {
  if (bar === null || event.altKey || event.metaKey || event.ctrlKey) return;
  const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const next = event.key === "ArrowRight" ? at + 1 : event.key === "ArrowLeft" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : event.key === "Escape" ? -1 : null;
  if (next === null) return;
  event.preventDefault();
  event.stopPropagation();
  if (next < 0) bar.closest("[data-row-key]")?.querySelector<HTMLElement>("[data-message-row]")?.focus();
  else buttons[Math.min(next, buttons.length - 1)]!.focus();
}

/**
 * The tray beside a message: visible while the message is hovered or holds focus (its row is a
 * `group/message`), or while its picker or "⋯" is open; it shows and hides at once.
 */
export function MessageToolbar(props: {
  readonly time: MessageTime | null;
  readonly reactions: ReadonlyArray<string>;
  readonly reaction: string | null;
  readonly onReact: (emoji: string) => void;
  readonly onQuote: () => void;
  /** The reply action's words ("Reply", Grok's, by default). */
  readonly quoteLabel?: string | undefined;
  /** False when the browser refused: the ⋯ shows no check, and the caller says it couldn't. */
  readonly onCopy: () => Promise<boolean> | boolean;
  /** Copy a link to this message (its chat opens scrolled to it). */
  readonly onCopyLink?: (() => void) | undefined;
  readonly onSendAgain?: (() => void) | undefined;
  readonly onEdit?: (() => void) | undefined;
  /** Read aloud (a reply, where the browser can speak); a second tap stops it. */
  readonly onReadAloud?: (() => void) | undefined;
  /** It is being read now: the item says "Stop reading", and the tray stays. */
  readonly readingAloud?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const [picking, setPicking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const reactButton = useRef<HTMLButtonElement>(null);
  // Focus follows the picker: into it on open (your reaction, else the first), back to React on close.
  const returnFocus = useRef(false);
  // An item that hands focus elsewhere (Edit puts the caret in the composer): the menu's close
  // takes it back there, not to ⋯ (Base UI's default).
  const focusAfter = useRef<HTMLElement | null>(null);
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
  const copy = () => {
    void Promise.resolve(props.onCopy()).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1200);
    });
  };
  return (
    <div
      aria-label="Message actions"
      className={cn(
        // Bare icons on the canvas (Grok), kept in place by the layout; it shows and hides at once.
        "pointer-events-none flex items-center gap-0.5 opacity-0",
        "group-hover/message:pointer-events-auto group-hover/message:opacity-100 group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100",
        (picking || menuOpen || props.readingAloud) && "pointer-events-auto opacity-100",
        props.className,
      )}
      data-testid="message-toolbar"
      onKeyDown={(event) => {
        if (event.key === "Escape" && picking) {
          event.stopPropagation();
          closePicker();
          return;
        }
        rove(event, bar.current);
      }}
      ref={bar}
      role="toolbar"
    >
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
          <ToolButton label={props.quoteLabel ?? "Reply"} onClick={props.onQuote} testId="message-quote">
            <ReplyIcon />
          </ToolButton>
          <Menu onOpenChange={setMenuOpen}>
            <MenuTrigger
              render={
                <button aria-label="More actions" className={TOOL} data-testid="message-more" tabIndex={-1} title="More actions" type="button">
                  <SwapIcon first={<EllipsisIcon />} second={<CheckIcon />} shown={copied ? "second" : "first"} />
                </button>
              }
            />
            <MenuPopup
              align="end"
              data-testid="message-menu"
              finalFocus={() => {
                const target = focusAfter.current;
                focusAfter.current = null;
                return target?.isConnected ? target : true;
              }}
              side="top"
            >
              {props.time ? (
                <MenuGroup>
                  <MenuGroupLabel className="font-normal tabular-nums" data-testid="message-time">
                    {props.time.long}
                  </MenuGroupLabel>
                </MenuGroup>
              ) : null}
              <MenuItem data-testid="message-copy" onClick={copy}>
                <CopyIcon /> Copy
              </MenuItem>
              {props.onCopyLink ? (
                <MenuItem data-testid="message-copy-link" onClick={props.onCopyLink}>
                  <LinkIcon /> Copy link
                </MenuItem>
              ) : null}
              {props.onReadAloud ? (
                <MenuItem data-testid="message-read-aloud" onClick={props.onReadAloud}>
                  {props.readingAloud ? <SquareIcon /> : <Volume2Icon />} {props.readingAloud ? "Stop reading" : "Read aloud"}
                </MenuItem>
              ) : null}
              {props.onSendAgain ? (
                <MenuItem data-testid="message-send-again" onClick={props.onSendAgain}>
                  <RotateCcwIcon /> Send again
                </MenuItem>
              ) : null}
              {props.onEdit ? (
                <MenuItem
                  data-testid="message-edit"
                  onClick={(event) => {
                    props.onEdit?.();
                    const focused = document.activeElement;
                    const menu = event.currentTarget.closest("[data-testid=message-menu]");
                    focusAfter.current = focused instanceof HTMLElement && focused !== document.body && !menu?.contains(focused) ? focused : null;
                  }}
                >
                  <PencilIcon /> Edit as a new message
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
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
        props.animate && "chip-pop",
        "absolute -bottom-4 z-[1] inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-bot-bubble px-2 text-13 leading-none ring-2 ring-canvas select-none hover:bg-row-hover",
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
        {props.author ? <span className="truncate text-11.5 font-medium text-muted-foreground max-md:text-12.5">{props.author}</span> : null}
        <span className={cn("text-13 leading-[1.45] text-foreground/85 max-md:text-14", props.variant === "composer" ? "line-clamp-2" : "line-clamp-3")} dir="auto">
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
            className="press grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-row-hover hover:text-foreground touch:size-11 [&_svg]:size-3.5"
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
