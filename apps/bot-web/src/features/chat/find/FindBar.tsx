/**
 * The chat's find bar (⌘F): a field, "2 of 7" (every match in the chat, counted from the newest),
 * older / newer and close.
 * Enter or ↑ goes older, Shift+Enter or ↓ newer, Esc closes. It sits under the chat's header at
 * the end of the chat's column (FLOW-WALK A21), and the feed makes room for it at the top (Feed).
 */
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import type { ChatFind } from "./useChatFind";

/** "2 of 7", "No matches", "Searching…". */
export function findCountLabel(find: Pick<ChatFind, "query" | "total" | "position" | "searching" | "note">): string {
  if (find.query.trim() === "") return "";
  if (find.searching && find.total === 0) return "Searching…";
  if (find.total === 0) return find.note ?? "No matches";
  const count = `${find.position} of ${find.total}`;
  return find.note ? `${count} · ${find.note}` : count;
}

export function FindBar(props: { readonly find: ChatFind; readonly phone: boolean }) {
  const { find, phone } = props;
  const input = useRef<HTMLInputElement>(null);
  // Where focus was when the bar opened (the composer, a message): Esc or Close puts it back there.
  const returnTo = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!find.open) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && !active.closest("[data-testid=chat-find]")) returnTo.current = active;
    input.current?.focus();
    input.current?.select();
  }, [find.open, find.focusKey]);
  const close = () => {
    const target = returnTo.current;
    returnTo.current = null;
    find.close();
    // Not one that went away meanwhile (a message the chat re-rendered): the browser's own place then.
    if (target?.isConnected) target.focus({ preventScroll: true });
  };
  if (!find.open) return null;
  const label = findCountLabel(find);
  const button = cn(
    "grid shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-row-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-40",
    phone ? "size-11 rounded-full" : "size-7",
  );
  const bar = (
    <div
      className={cn(
        "flex items-center gap-1 rounded-xl bg-surface shadow-float enter-drop",
        phone ? "absolute inset-x-3 top-[calc(env(safe-area-inset-top)+96px)] z-20 h-13 ps-3 pe-1" : "pointer-events-auto h-10 w-[min(26rem,100%)] ps-2.5 pe-1",
      )}
      // Drops in from a search result you clicked; from ⌘F it is there at once (theme.css).
      data-pointer-motion=""
      data-testid="chat-find"
      role="search"
    >
      <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <input
        aria-label="Find in chat"
        className={cn("min-w-0 flex-1 bg-transparent text-strong outline-none placeholder:text-faint", phone ? "text-base" : "text-[13.5px]")}
        data-testid="chat-find-input"
        enterKeyHint="search"
        onChange={(event) => find.setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          } else if (event.key === "Enter" || event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            if (event.key === "ArrowDown" || (event.key === "Enter" && event.shiftKey)) find.newer();
            else find.older();
          }
        }}
        placeholder="Find in chat"
        ref={input}
        spellCheck={false}
        // Not type="search": its own clear button would sit beside Close.
        type="text"
        value={find.query}
      />
      {label ? (
        <span aria-live="polite" className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums max-md:max-w-[40%] max-md:truncate" data-testid="chat-find-count">
          {find.searching ? <Spinner className="size-3" /> : null}
          {label}
        </span>
      ) : null}
      <button aria-label="Older match" className={button} data-testid="chat-find-older" disabled={find.total === 0} onClick={find.older} title="Older (Enter)" type="button">
        <ChevronUpIcon className="size-4" />
      </button>
      <button aria-label="Newer match" className={button} data-testid="chat-find-newer" disabled={find.total === 0} onClick={find.newer} title="Newer (Shift+Enter)" type="button">
        <ChevronDownIcon className="size-4" />
      </button>
      <button aria-label="Close find" className={button} data-testid="chat-find-close" onClick={close} title="Close (Esc)" type="button">
        <XIcon className="size-4" />
      </button>
    </div>
  );
  if (phone) return bar;
  // The chat's column (Feed's padding and --chat-max-width), its end edge.
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[60px] z-20 px-6">
      <div className="mx-auto flex max-w-(--chat-max-width) justify-end">{bar}</div>
    </div>
  );
}
