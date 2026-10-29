/**
 * Message results, shared by the ⌘K palette and the search page: the Bot (or the other chat's
 * project), the snippet with the query marked, the time; opening one opens its chat scrolled to
 * the message with the chat's find bar on the query (chat/find/intent.ts).
 */
import { withoutQuoteMarks } from "@open-bots/bot-kit/chat";
import { envelopeSnippet, handoffBlockSnippet, highlightSegments, matchTime, plainSnippet, snippetWindow, type MessageResult } from "@open-bots/bot-kit/search";
import { envelopeRecord } from "@open-bots/bot-kit/handoffs";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { MessagesSquareIcon } from "lucide-react";
import { useCallback, useMemo } from "react";

import { useHandoffsOf } from "../../lib/handoffs";
import { requestChatFind } from "../chat/find/intent";
import { messageResultPath } from "./resultPath";
import { useSearchBots, type SearchBotEntry } from "./useMessageSearch";

/**
 * The snippet as plain text (a quote-reply's quote marks off its lines, then its Markdown taken
 * out: bot-kit `plainSnippet`), with every occurrence of the query marked.
 */
export function Snippet(props: { readonly text: string; readonly query: string; readonly lead?: number }) {
  const plain = plainSnippet(withoutQuoteMarks(props.text), props.query);
  // One line (the sidebar's hits): start near the match so it shows (bot-kit `snippetWindow`).
  const shown = props.lead === undefined ? plain : snippetWindow(plain, props.query, props.lead);
  return (
    <>
      {highlightSegments(shown, props.query).map((segment, index) =>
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

/** What a result shows: who wrote it ("You: ", "Note Taker: " or nothing) and the snippet. */
export interface ResultText {
  readonly speaker: string;
  readonly text: string;
}

/**
 * Who wrote each result, and its words (QA v0.4 bug 9). A handoff or an answer OpenBots delivered
 * is the person's message to T3, so it shows without its envelope (bot-kit `envelopeSnippet`) and
 * is never "You:": the sending Bot by the ledger's delivery (the only source of who spoke), else
 * no name at all. Reads the ledger only of Bots whose results look handed over. A Bot's reply
 * shows its handoff block as the card it is in the chat (bot-kit `handoffBlockSnippet`).
 */
export function useResultTexts(results: ReadonlyArray<MessageResult<SearchBotEntry>>): (result: MessageResult<SearchBotEntry>) => ResultText {
  const bots = useSearchBots();
  const envelopes = useMemo(() => new Map(results.flatMap((result) => (result.source === "user" ? [[result.key, envelopeSnippet(result.snippet)] as const] : [])).filter(([, envelope]) => envelope !== null)), [results]);
  const slugs = useMemo(() => results.filter((result) => envelopes.has(result.key) && result.bot !== null).map((result) => result.bot!.slug), [results, envelopes]);
  const ledgers = useHandoffsOf(slugs);
  const nameOf = useCallback((to: string) => bots.find((bot) => bot.slug === to || bot.name.toLowerCase() === to.toLowerCase())?.name ?? to, [bots]);
  return useCallback(
    (result) => {
      // A Bot's own reply: its handoff block as the chat's card says it, never the JSON.
      if (result.source !== "user") return { speaker: "", text: handoffBlockSnippet(result.snippet, nameOf) ?? result.snippet };
      const envelope = envelopes.get(result.key);
      if (!envelope) return { speaker: "You: ", text: result.snippet };
      const records = result.bot === null ? [] : (ledgers.get(result.bot.slug)?.records ?? []);
      const from = result.bot === null ? null : (envelopeRecord(records, { nonce: envelope.nonce, botId: result.bot.slug, threadId: result.threadId })?.from ?? null);
      const name = from === null ? null : (bots.find((bot) => bot.slug === from)?.name ?? from);
      return { speaker: name === null ? "" : `${name}: `, text: envelope.text };
    },
    [envelopes, ledgers, bots, nameOf],
  );
}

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

/** Opens the result's chat on its message (by its id, else by the snippet: bot-kit `locateMatchRow`). */
export function openMessageResult(navigate: (to: string) => void, environmentId: EnvironmentId | null, result: MessageResult<SearchBotEntry>, query: string): void {
  requestChatFind({ threadId: result.threadId, query, target: { source: result.source, snippet: result.snippet, messageId: result.messageId } });
  const path = messageResultPath(environmentId, result);
  if (path !== null) navigate(path);
}
