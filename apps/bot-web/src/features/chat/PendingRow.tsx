/**
 * The pending row with its pacing from theme.css (bot-ui FeedRows `PendingRow` stages itself: the
 * mark, then its words, each phrase kept --duration-typing-dwell, the old one fading out over
 * --duration-typing-swap). Read once per document.
 */
import { PendingRow } from "@open-bots/bot-ui/chat/FeedRows";
import type { ComponentProps } from "react";

import { readCssDuration } from "~/lib/cssTime";

let timing: { readonly dwellMs: number; readonly wordsAfterMs: number; readonly swapMs: number } | null = null;

const pacing = () => (timing ??= { dwellMs: readCssDuration("--duration-typing-dwell", 2400), wordsAfterMs: readCssDuration("--duration-typing-words", 2000), swapMs: readCssDuration("--duration-typing-swap", 360) });

/** How long a replaced label fades out (--duration-typing-swap), for a pending row without the dwell (a room's). */
export const typingSwapMs = () => pacing().swapMs;

export function LivePendingRow(props: Omit<ComponentProps<typeof PendingRow>, "dwellMs" | "wordsAfterMs" | "swapMs">) {
  const timing = pacing();
  return <PendingRow {...props} dwellMs={timing.dwellMs} swapMs={timing.swapMs} wordsAfterMs={timing.wordsAfterMs} />;
}
