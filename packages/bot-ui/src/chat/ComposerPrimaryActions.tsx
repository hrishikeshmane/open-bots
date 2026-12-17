// Adapted from T3 Code apps/web/src/components/chat/ComposerPrimaryActions.tsx @ 295a0a7332 (SYNC.md).
// The send button (`sendButton`) and the stop button (`renderStopGenerationButton`) with their
// markup and classes as upstream. Dropped: the pending-action menu, the stage backdrop art, the
// compact-history toggle and the dispatch logic, which read T3's stores; the caller passes the
// label, the icon state and the handlers. The send arrow and the stop square are upstream's SVGs.
import { CornerUpRightIcon, ListPlusIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { Spinner } from "../components/spinner";
import { cn } from "../lib/utils";

/** Upstream's 12px rounded square. */
export function StopGlyph(props: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" className={props.className} fill="currentColor" height="12" viewBox="0 0 12 12" width="12">
      <rect height="8" rx="1.5" width="8" x="2" y="2" />
    </svg>
  );
}

/** The round stop button (upstream `renderStopGenerationButton`, not inside a pending action). */
export function ComposerStopButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-destructive/90 text-white shadow-xs shadow-destructive/24 inset-shadow-control-highlight transition-colors duration-(--duration-color) hover:bg-destructive active:inset-shadow-control-pressed active:shadow-none disabled:cursor-default disabled:opacity-64 disabled:hover:bg-destructive/90 sm:h-8 sm:w-8 [&_svg]:pointer-events-none",
        className,
      )}
      {...props}
    >
      {props.children ?? <StopGlyph />}
    </button>
  );
}

/**
 * The round send button (upstream `sendButton`): the arrow at rest; while a run goes, upstream's
 * steer (corner-up-right) or queue (list-plus) icon; a spinner while busy. Disabled, it turns
 * grey (upstream #25869) instead of fading the accent.
 */
export function ComposerSendButton({
  className,
  mode = "send",
  busy = false,
  ...props
}: ComponentProps<"button"> & { readonly mode?: "send" | "steer" | "queue"; readonly busy?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "relative isolate flex h-9 w-9 items-center justify-center overflow-hidden pointer-coarse:overflow-visible rounded-full shadow-xs transition-[scale,background-color,color,box-shadow] duration-(--duration-press) ease-(--ease-out) enabled:cursor-pointer enabled:inset-shadow-control-highlight hover:scale-105 active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:shadow-none disabled:hover:scale-100 sm:h-8 sm:w-8 [&_svg]:pointer-events-none",
        "bg-message-action text-message-action-foreground enabled:shadow-message-action/24 hover:bg-message-action-hover disabled:bg-foreground/12 disabled:text-muted-foreground",
        className,
      )}
      {...props}
    >
      {busy ? (
        <Spinner aria-hidden="true" className="size-4" />
      ) : mode === "steer" ? (
        <CornerUpRightIcon aria-hidden="true" className="size-4" />
      ) : mode === "queue" ? (
        <ListPlusIcon aria-hidden="true" className="size-4" />
      ) : (
        <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 14 14" width="14">
          <path d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
        </svg>
      )}
    </button>
  );
}
