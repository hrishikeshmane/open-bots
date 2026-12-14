/**
 * ⌘K's "Messages" group: T3's cross-chat matches for what is typed (a word of 3+ letters), always
 * after the Bots, commands and settings; a quoted query lists only these (bot-kit
 * `parsePaletteQuery`). Rows on screen hold their places while late matches arrive
 * (`useSearchOverview`, T3 #24343): at most PALETTE_MESSAGE_LIMIT (+3 late ones), every match
 * for a quoted query.
 */
import { useMemo } from "react";

import type { Command } from "../../app/registry/types";
import { openMessageResult, resultTime, resultTitle, ResultAvatar, Snippet, useResultTexts } from "./results";
import { useMessageSearch } from "./useMessageSearch";
import { useSearchOverview } from "./useSearchOverview";

/** T3's palette shows its 10 best message matches (`PALETTE_MESSAGE_LIMIT`). */
export const PALETTE_MESSAGE_LIMIT = 10;

export function useMessageCommands(text: string, options: { readonly messagesOnly: boolean }): ReadonlyArray<Command> {
  const { environmentId, messages, messageQuery: query } = useSearchOverview(text, { messageLimit: options.messagesOnly ? Number.MAX_SAFE_INTEGER : PALETTE_MESSAGE_LIMIT, bots: false, roomMessageLimit: 0 });
  const textOf = useResultTexts(messages);
  return useMemo(() => {
    const now = Date.now();
    return messages.map(
      (result): Command => ({
        id: result.key,
        title: resultTitle(result),
        group: "Messages",
        icon: <ResultAvatar result={result} size={20} />,
        description: (
          <>
            {textOf(result).speaker}
            <Snippet query={query} text={textOf(result).text} />
          </>
        ),
        detail: resultTime(result, now) ?? undefined,
        run: ({ navigate }) => openMessageResult(navigate, environmentId, result, query),
      }),
    );
  }, [messages, query, environmentId, textOf]);
}

/** The palette's footer line about the search: working, failed, or (quoted) nothing found. */
export function useMessageStatus(text: string, options: { readonly messagesOnly: boolean }): string | null {
  const search = useMessageSearch(text);
  if (search.status === "loading") return "Searching messages…";
  if (search.status === "error") return `Couldn't search messages: ${search.error ?? "the server didn't answer"}`;
  if (!options.messagesOnly) return null;
  if (search.status === "idle") return text.trim() === "" ? "Type to search every Bot's messages." : "Type a word of 3 or more letters to search messages.";
  return search.results.length === 0 ? `No messages match “${text.trim()}”.` : null;
}
