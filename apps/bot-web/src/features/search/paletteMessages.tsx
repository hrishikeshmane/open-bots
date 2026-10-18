/**
 * ⌘K's "Messages" group: T3's cross-chat matches for what is typed (2 characters or more), after
 * the Bots, commands and settings; a quoted query lists only these (bot-kit `parsePaletteQuery`).
 */
import { useMemo } from "react";

import type { Command } from "../../app/registry/types";
import { openMessageResult, resultTime, resultTitle, ResultAvatar, Snippet, useResultTexts } from "./results";
import { useMessageSearch } from "./useMessageSearch";

export function useMessageCommands(text: string): ReadonlyArray<Command> {
  const search = useMessageSearch(text);
  const { environmentId, results, query } = search;
  const textOf = useResultTexts(results);
  return useMemo(() => {
    const now = Date.now();
    return results.map(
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
  }, [results, query, environmentId, textOf]);
}

/** The palette's line about the search: working, failed, or (quoted) nothing found. */
export function useMessageStatus(text: string, options: { readonly messagesOnly: boolean }): string | null {
  const search = useMessageSearch(text);
  if (search.status === "loading") return "Searching messages…";
  if (search.status === "error") return `Couldn't search messages: ${search.error ?? "the server didn't answer"}`;
  if (!options.messagesOnly) return null;
  if (search.status === "idle") return text.trim() === "" ? "Type to search every Bot's messages." : "Type at least 2 characters to search messages.";
  return search.results.length === 0 ? "No messages match." : null;
}
