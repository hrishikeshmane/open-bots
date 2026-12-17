/**
 * The decisions dock's "Also waiting" line (research 29 WP4, arena A): T3 deleted the peeking 1/N
 * stack (#25401), so what waits behind the card in front is said in words, one line above it, with
 * a "Show" that brings the next one forward. Adapted by hand from T3's ThreadNow.tsx: its line style
 * only (text-xs, muted, an icon, the text cut before the action, the finger-sized hit area on touch).
 * Props only; bot-web's DecisionDock and RoomDock render it.
 */
import { HourglassIcon } from "lucide-react";

import { InlineButton } from "../components/button";
import { cn } from "../lib/utils";

/** As upstream's `lineClassName`, less its centring in the timeline's column. */
const lineClassName = cn(
  "flex w-full min-w-0 items-center gap-1.5 px-3 pb-1.5 text-xs text-muted-foreground max-md:text-13 [&_svg]:size-3.5 [&_svg]:shrink-0",
  // Inline actions keep their text size but get a finger-sized hit area on touch.
  "pointer-coarse:[&_[data-slot=inline-button]]:relative pointer-coarse:[&_[data-slot=inline-button]]:after:absolute pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-x-1.5 pointer-coarse:[&_[data-slot=inline-button]]:after:-inset-y-3.5",
  "transition-opacity duration-(--duration-reveal) ease-out in-data-[chat-ready]:starting:opacity-0 motion-reduce:transition-none",
);

export function DockAlsoWaiting(props: {
  /** What waits behind the front card (bot-kit `alsoWaitingText`). */
  readonly text: string;
  /** The next card's label, for the button's accessible name. */
  readonly next: string;
  readonly onShow: () => void;
}) {
  return (
    <div className={cn(lineClassName, "items-baseline")} data-testid="dock-also-waiting">
      <span aria-hidden className="flex size-3.5 shrink-0 self-center items-center justify-center">
        <HourglassIcon />
      </span>
      <span className="min-w-0 truncate" data-testid="dock-also-waiting-text">
        Also waiting: {props.text}
      </span>
      <span aria-hidden className="shrink-0">
        ·
      </span>
      <InlineButton aria-label={`Show next decision: ${props.next}`} className="shrink-0" data-testid="dock-also-waiting-show" onClick={props.onShow} tone="default">
        Show
      </InlineButton>
    </div>
  );
}
