/**
 * The one status slot above the composer (v0.7 §0): what the chat says there (a problem that stops
 * it, the queue, an edit in progress, a card link, a paused rule…) shows one at a time, the most
 * important first, like the dock's "Also waiting" line. The rest wait behind "+N more", in order,
 * one tap away; nothing stacks up over the conversation.
 *
 * One family (grok-visual-gap §4): every banner here is STATUS_BANNER's surface. Motion: an entry
 * rises in once the chat is open (one there when it opens just appears); one that goes steps out
 * of the layout at once, hanging up from the slot's top while it fades and drops a little (the
 * dock's exit), so the composer and the chat move in the same frame. Reduced motion: fades only.
 */
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { readCssDuration } from "../../lib/cssTime";

/** The banner surface every status entry shares (Grok's banner above the composer). */
export const STATUS_BANNER = "mx-auto flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-[16px] bg-surface px-4 py-3 text-[14px] text-foreground shadow-float max-md:text-[15px]";
/** Its leading status icon. */
export const STATUS_ICON = "size-5 shrink-0 text-muted-foreground";

export interface StatusEntry {
  /** Stable per kind of item (its test id is the item's own). */
  readonly id: string;
  readonly node: ReactNode;
  /** The entry animates its own entrance (the queue tray): the slot adds none. */
  readonly ownEntrance?: boolean;
}

/** What shows: the first entry alone, or every one when opened; how many wait behind it. */
export function statusSlot<Entry>(entries: ReadonlyArray<Entry>, open: boolean): { readonly shown: ReadonlyArray<Entry>; readonly more: number } {
  if (entries.length <= 1 || open) return { shown: entries, more: 0 };
  return { shown: entries.slice(0, 1), more: entries.length - 1 };
}

/** The entries that just left, kept for their exit (--duration-exit), as they last showed. */
function useLeaving(shown: ReadonlyArray<StatusEntry>): ReadonlyArray<StatusEntry> {
  const committed = useRef(new Map<string, ReactNode>());
  const [leaving, setLeaving] = useState<ReadonlyArray<StatusEntry>>([]);
  useLayoutEffect(() => {
    const before = committed.current;
    const now = new Map(shown.map((entry) => [entry.id, entry.node]));
    committed.current = now;
    const gone = [...before].filter(([id]) => !now.has(id)).map(([id, node]) => ({ id, node }));
    if (gone.length > 0) setLeaving((current) => [...current.filter((entry) => !now.has(entry.id) && !gone.some((left) => left.id === entry.id)), ...gone]);
  });
  useEffect(() => {
    if (leaving.length === 0) return;
    const timer = window.setTimeout(() => setLeaving([]), readCssDuration("--duration-exit", 150));
    return () => window.clearTimeout(timer);
  }, [leaving]);
  return leaving;
}

/** `entries` in priority order (the caller's); empty: nothing at all. */
export function StatusSlot(props: { readonly entries: ReadonlyArray<StatusEntry> }) {
  const [open, setOpen] = useState(false);
  const { entries } = props;
  const { shown, more } = statusSlot(entries, open);
  const leaving = useLeaving(shown);
  if (entries.length === 0 && leaving.length === 0) return null;
  return (
    // What leaves takes no room at once, its 8px gap too (the composer's, or the one before what
    // stays): the transcript glides once, not again 8px when the copy goes.
    <div className={cn("flex flex-col gap-2", entries.length === 0 && "-mb-2")} data-count={entries.length} data-open={(open && entries.length > 1) || undefined} data-testid="status-slot">
      {leaving.length > 0 ? (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none flex h-0 translate-y-(--motion-rise) flex-col justify-end gap-2 overflow-visible opacity-0 transition-[opacity,translate] duration-(--duration-exit) ease-(--ease-out) *:shrink-0 starting:translate-y-0 starting:opacity-100 motion-reduce:transition-opacity",
            entries.length > 0 && "-mb-2",
          )}
          data-testid="status-slot-leaving"
          inert
        >
          {leaving.map((entry) => (
            <div className="flex min-w-0 flex-col" key={entry.id}>
              {entry.node}
            </div>
          ))}
        </div>
      ) : null}
      {shown.map((entry) => (
        <div className={cn("flex min-w-0 flex-col", !entry.ownEntrance && "in-data-[chat-ready]:enter-rise")} data-status={entry.id} key={entry.id}>
          {entry.node}
        </div>
      ))}
      {entries.length > 1 ? (
        <button
          aria-expanded={open}
          className="inline-flex items-center gap-1 self-start rounded-full px-2 py-0.5 text-xs text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:min-h-11 max-md:text-[13px]"
          data-testid="status-slot-more"
          onClick={() => setOpen(!open)}
          type="button"
        >
          {open ? "Show less" : `+${more} more`}
          {open ? <ChevronUpIcon aria-hidden="true" className="size-3" /> : <ChevronDownIcon aria-hidden="true" className="size-3" />}
        </button>
      ) : null}
    </div>
  );
}
