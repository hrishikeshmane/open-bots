/**
 * Message results, shared by the ⌘K palette and the search page: the Bot (or the other chat's
 * project), the snippet with the query marked, the time; opening one opens its chat scrolled to
 * the message with the chat's find bar on the query (chat/find/intent.ts).
 */
import { withoutQuoteMarks } from "@open-bots/bot-kit/chat";
import { highlightSegments, matchTime, plainSnippet, type MessageResult } from "@open-bots/bot-kit/search";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { MessagesSquareIcon } from "lucide-react";

import { requestChatFind } from "../chat/find/intent";
import type { SearchBotEntry } from "./useMessageSearch";

/**
 * The snippet as plain text (a quote-reply's quote marks off its lines, then its Markdown taken
 * out: bot-kit `plainSnippet`), with every occurrence of the query marked.
 */
export function Snippet(props: { readonly text: string; readonly query: string }) {
  return (
    <>
      {highlightSegments(plainSnippet(withoutQuoteMarks(props.text), props.query), props.query).map((segment, index) =>
        segment.match ? (
          <mark className="rounded-[3px] bg-warning/25 px-px text-strong" key={index}>
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

export function resultTitle(result: MessageResult<SearchBotEntry>): string {
  return result.bot?.name ?? result.projectTitle ?? "Chat";
}

/** Who wrote it, before the snippet: "You: …" for the person's own messages. */
export const resultSpeaker = (result: MessageResult<SearchBotEntry>): string => (result.source === "user" ? "You: " : "");

export function ResultAvatar(props: { readonly result: MessageResult<SearchBotEntry>; readonly size: number }) {
  const avatar = props.result.bot?.record.spec?.avatar ?? null;
  if (props.result.bot === null) {
    return (
      <span className="grid shrink-0 place-items-center rounded-md bg-control text-muted-foreground" style={{ width: props.size, height: props.size }}>
        <MessagesSquareIcon className="size-3.5" />
      </span>
    );
  }
  return <BotAvatar color={avatar?.color ?? null} shape={avatar?.shape ?? null} size={props.size} />;
}

export const resultTime = (result: MessageResult<SearchBotEntry>, nowMs: number): string | null => matchTime(result.at, nowMs);

/** Opens the result's chat (the Bot's home chat, else the thread) on its message. */
export function openMessageResult(navigate: (to: string) => void, environmentId: EnvironmentId | null, result: MessageResult<SearchBotEntry>, query: string): void {
  requestChatFind({ threadId: result.threadId, query, target: { source: result.source, snippet: result.snippet } });
  if (result.bot !== null && result.home) navigate(`/bots/${encodeURIComponent(result.bot.slug)}`);
  else if (environmentId !== null) navigate(`/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(result.threadId)}`);
}
