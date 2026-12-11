/**
 * The pending row with its pacing from theme.css (bot-ui FeedRows `PendingRow` stages itself: the
 * mark, then its words, each phrase kept --duration-typing-dwell). Read once per document.
 */
import { PendingRow } from "@open-bots/bot-ui/chat/FeedRows";
import type { ComponentProps } from "react";

import { readCssDuration } from "~/lib/cssTime";

let timing: { readonly dwellMs: number; readonly wordsAfterMs: number } | null = null;

export function LivePendingRow(props: Omit<ComponentProps<typeof PendingRow>, "dwellMs" | "wordsAfterMs">) {
  timing ??= { dwellMs: readCssDuration("--duration-typing-dwell", 2400), wordsAfterMs: readCssDuration("--duration-typing-words", 2000) };
  return <PendingRow {...props} dwellMs={timing.dwellMs} wordsAfterMs={timing.wordsAfterMs} />;
}
