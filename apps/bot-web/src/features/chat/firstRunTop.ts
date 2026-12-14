/**
 * A chat whose rows are only a Bot's scripted hello (FirstRun.tsx: OpenBot's first run, or a new
 * Bot's two lines) reads from its top: the feed follows its rows down as they arrive, but never so
 * far that the hello leaves the view (QA a-07: on a short phone the first run opened scrolled past
 * "Hi, I'm OpenBot"). What doesn't fit waits below, a scroll away. Once the owner writes, the chat
 * is a chat again and keeps to its bottom.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { useLayoutEffect, useRef, type RefObject } from "react";

/** The rows are only the scripted hello (nothing the owner or a model wrote yet). */
export function onlyFirstRun(rows: ReadonlyArray<BotFeedRow>): boolean {
  return rows.length > 0 && rows.every((row) => row.kind === "first-run");
}

/**
 * Keeps the first row (the hello leads the feed) in view while the rows are only the hello. Acts on a commit of a chat in
 * sync whose rows changed, and only while the feed still follows the bottom (`following`): a reader who scrolled
 * stays where they are. `away` tells the feed to stop following. Call it after the feed's own
 * bottom-follow effects, as `useOpenAtLine`.
 */
export function useFirstRunTop(options: {
  readonly scroller: RefObject<HTMLElement | null>;
  readonly rows: ReadonlyArray<BotFeedRow>;
  /** The chat is in sync: rows that are only the hello mean there is nothing else (not yet loaded). */
  readonly ready: boolean;
  readonly following: () => boolean;
  readonly away: () => void;
}): void {
  const keys = !options.ready ? undefined : onlyFirstRun(options.rows) ? options.rows.map((row) => row.key).join("\n") : null;
  const seen = useRef<string | null | undefined>(undefined);
  const latest = useRef(options);
  latest.current = options;
  useLayoutEffect(() => {
    if (keys === seen.current) return;
    seen.current = keys;
    const { scroller, following, away } = latest.current;
    const element = scroller.current;
    if (keys === null || keys === undefined || element === null || !following()) return;
    // The hello is the feed's first row: the view's top is where it shows, under the feed's padding.
    if (element.scrollTop <= 0.5) return;
    away();
    // A glide the follow just started on the content would draw it from the bottom: it ends here instead.
    const content = element.firstElementChild;
    if (content !== null && typeof content.getAnimations === "function") for (const animation of content.getAnimations()) animation.cancel();
    element.scrollTop = 0;
  });
}
