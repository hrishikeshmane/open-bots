/**
 * The one status slot above the composer (v0.7 §0): what the chat says there (a problem that stops
 * it, the queue, an edit in progress, a card link, a paused rule…) shows one at a time, the most
 * important first, like the dock's "Also waiting" line. The rest wait behind "+N more", in order,
 * one tap away; nothing stacks up over the conversation.
 */
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

export interface StatusEntry {
  /** Stable per kind of item (its test id is the item's own). */
  readonly id: string;
  readonly node: ReactNode;
}

/** What shows: the first entry alone, or every one when opened; how many wait behind it. */
export function statusSlot<Entry>(entries: ReadonlyArray<Entry>, open: boolean): { readonly shown: ReadonlyArray<Entry>; readonly more: number } {
  if (entries.length <= 1 || open) return { shown: entries, more: 0 };
  return { shown: entries.slice(0, 1), more: entries.length - 1 };
}

/** `entries` in priority order (the caller's); empty: nothing at all. */
export function StatusSlot(props: { readonly entries: ReadonlyArray<StatusEntry> }) {
  const [open, setOpen] = useState(false);
  const { entries } = props;
  const { shown, more } = statusSlot(entries, open);
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-count={entries.length} data-open={(open && entries.length > 1) || undefined} data-testid="status-slot">
      {shown.map((entry) => (
        <div className="flex min-w-0 flex-col" data-status={entry.id} key={entry.id}>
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
