// Adapted from T3 Code apps/web/src/components/chat/TimelineUserMessageRow.tsx (FoldedMessageHeader)
// @ f054d1b801 (#23135). See ../../SYNC.md. The button's markup and classes are upstream's: the
// icon, the muted label, the one-line summary and the turning chevron. Added: `controls` (the
// folded body's id, for aria-controls), an sr-only `prefix` read before the label, a space between
// label and summary in the name, a test id, a 44px target on phones, and `holdProps` (the phone's
// long-press handlers: a press that starts on a button is that button's). `data-scroll-anchor-ignore`
// is dropped (our feed has no LegendList).
import { ChevronDownIcon, type LucideIcon } from "lucide-react";
import type { HTMLAttributes } from "react";

import { cn } from "../lib/utils";

export function FoldedMessageHeader(props: {
  icon: LucideIcon;
  label: string;
  summary: string;
  expanded: boolean;
  onToggle: () => void;
  /** The id of the body it opens. */
  controls: string;
  /** Read first by a screen reader ("Sent by another agent: "). */
  prefix?: string | undefined;
  /** The message's long-press handlers (the fold is most of the bubble). */
  holdProps?: HTMLAttributes<HTMLButtonElement> | undefined;
}) {
  const Icon = props.icon;
  return (
    <button
      {...props.holdProps}
      type="button"
      aria-controls={props.controls}
      aria-expanded={props.expanded}
      data-testid="folded-message-header"
      onClick={props.onToggle}
      className="flex w-full min-w-0 items-center gap-1.5 rounded-2xl px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring touch:min-h-11"
    >
      {props.prefix ? <span className="sr-only">{props.prefix}</span> : null}
      <Icon aria-hidden="true" className="size-4 shrink-0 stroke-2 text-muted-foreground" />
      <span className="max-w-1/2 shrink-0 truncate text-muted-foreground">{props.label}</span>
      {/* A space for the accessible name ("Another agent sent a message"); flex lays it out as nothing. */}
      {" "}
      {/* Mentioned macOS paths can be NFD; compose them (upstream #39610). */}
      <span className="min-w-0 flex-1 truncate">{props.summary.normalize("NFC")}</span>
      <ChevronDownIcon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
          props.expanded && "rotate-180",
        )}
      />
    </button>
  );
}
