/**
 * A room's messages with the chat's own actions (research 25 §6.5): the hover toolbar beside each
 * one on a computer (its time, react, Reply, copy), the same in the long-press sheet on a phone
 * (MessageRows' MessageActionsProvider), your reaction under it, and a Reply's quote at the top of
 * your bubble (QuoteCard, a jump to the message it quotes). Reply on a member's message quotes it
 * above the composer and wakes only that Bot unless you mention others (the room host's rule:
 * bot-kit rooms `roomWakes`). Who wrote a line comes from the room's log, never from its text. The
 * actions' `threadId` is `room:<slug>` (this browser's reactions are kept under it).
 */
import { quoteOf, REACTIONS, reactionKey, splitQuote, type Reaction } from "@open-bots/bot-kit/chat";
import { BotRow, ROW_FOCUS, ROW_RING, UserBubble } from "@open-bots/bot-ui/chat/FeedRows";
import { MessageToolbar, QuoteCard } from "@open-bots/bot-ui/chat/MessageActions";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { MentionedText, PeerMarkdown, type PeerMention } from "@open-bots/bot-ui/markdown/PeerMarkdown";
import { toast } from "~/lib/toast";
import { useCallback, useMemo } from "react";

import type { RoomLine } from "../../lib/rooms";
import { copyMessageText, REPLY_TRAY, selectionIn, useHold, useMessageActions, WIDE_TABLE_BUBBLE, YourReaction } from "./MessageRows";
import { messageTime } from "./messageTime";
import { toggleMessageReaction, useReaction } from "./reactions";
import type { ChatIdentity } from "./useBot";

import { appLocale } from "@open-bots/bot-kit/locale";
const time = (iso: string) => new Date(iso).toLocaleTimeString(appLocale(), { hour: "numeric", minute: "2-digit" });

/**
 * A member's reply: its name above the first bubble of a run (no face per message: Grok), the safe
 * Markdown subset with the members it names as chips (`mentions`), its actions.
 */
export function RoomBotMessage(props: {
  readonly line: RoomLine;
  readonly text: string;
  readonly face: ChatIdentity;
  readonly continued: boolean;
  readonly phone: boolean;
  readonly mentions?: ReadonlyArray<PeerMention> | undefined;
}) {
  const { line, face } = props;
  const actions = useMessageActions();
  const key = reactionKey(actions?.environmentId ?? "", actions?.threadId ?? "", line.id);
  const reaction = useReaction(key);
  const at = messageTime(line.createdAt);
  const author = face.name || (line.author.kind === "bot" ? line.author.slug : "");
  const hold = useHold(line.id, () => (actions ? { rowKey: line.id, author, time: at, reactionKey: key, copyText: props.text, quoteText: quoteOf(props.text), sendAgain: null, edit: null } : null));
  const tray = actions !== null && !props.phone;
  return (
    <BotRow bot={face} named={!props.continued} testId="room-reply">
      {/* The DM's reply bubble and toolbar (MessageRows ReplyMessage): its shape, type, widths and arrow-key stop. */}
      <div className="group/message @container/reply flex flex-col items-start">
        <div
          {...hold}
          {...(tray ? ROW_FOCUS : null)}
          className={cn("relative w-fit max-w-[min(80%,35rem)] rounded-bubble bg-bot-bubble px-3.5 py-2.5 max-md:max-w-[88%] @2xl/reply:max-w-[min(calc(100%-12rem),35rem)]", WIDE_TABLE_BUBBLE, ROW_RING)}
          data-author={line.author.kind === "bot" ? line.author.slug : undefined}
          data-line={line.id}
          data-message-target=""
          title={time(line.createdAt)}
        >
          <PeerMarkdown className="text-[15px] leading-[22px] max-md:text-[16px] max-md:leading-[1.45]" mentions={props.mentions} testId="room-reply-text" text={props.text} />
          {reaction ? <YourReaction align="start" emoji={reaction} reactionKey={key} /> : null}
          {actions && tray ? (
            <MessageToolbar
              className={REPLY_TRAY}
              onCopy={() => copyMessageText(props.text)}
              onQuote={() => actions.onQuote({ text: quoteOf(props.text, selectionIn(line.id)), author, rowKey: line.id })}
              onReact={(emoji) => toggleMessageReaction(key, emoji as Reaction)}
              quoteLabel={actions.quoteLabel}
              reaction={reaction}
              reactions={REACTIONS}
              time={at}
            />
          ) : null}
        </div>
      </div>
    </BotRow>
  );
}

/**
 * Your message: a Reply's quote (a jump to what it quotes), the text, your reaction and its actions.
 * `sending`: shown the moment you send, dimmed until the room's log has it (UserBubble's `local`).
 */
export function RoomOwnerMessage(props: { readonly line: RoomLine; readonly phone: boolean; readonly sending?: boolean; readonly notSent?: { readonly onSendAgain: () => void } | null | undefined; readonly mentions?: ReadonlyArray<PeerMention> | undefined }) {
  const { line } = props;
  const actions = useMessageActions();
  const split = splitQuote(line.text);
  const key = reactionKey(actions?.environmentId ?? "", actions?.threadId ?? "", line.id);
  const reaction = useReaction(key);
  const at = messageTime(line.createdAt);
  // The members it woke (the log's own record of who it named), as chips.
  const woke = useMemo(() => (props.mentions ?? []).filter((mention) => line.mentions.includes(mention.slug)), [props.mentions, line.mentions]);
  const renderText = useCallback((text: string) => <MentionedText mentions={woke} text={text} />, [woke]);
  const hold = useHold(line.id, () => (actions && !props.sending ? { rowKey: line.id, author: "You", time: at, reactionKey: key, copyText: split.text, quoteText: quoteOf(split.text), sendAgain: null, edit: null } : null));
  return (
    <div data-line={line.id} data-testid="room-owner">
      <UserBubble
        aside={
          actions && !props.phone && !props.sending ? (
            <MessageToolbar
              className="mt-1 shrink-0"
              onCopy={() => copyMessageText(split.text)}
              onQuote={() => actions.onQuote({ text: quoteOf(split.text, selectionIn(line.id)), author: "You", rowKey: line.id })}
              onReact={(emoji) => toggleMessageReaction(key, emoji as Reaction)}
              quoteLabel={actions.quoteLabel}
              reaction={reaction}
              reactions={REACTIONS}
              time={at}
            />
          ) : undefined
        }
        badge={reaction ? <YourReaction align="end" emoji={reaction} reactionKey={key} /> : undefined}
        focusable={actions !== null && !props.phone && !props.sending}
        holdProps={hold}
        // A Stop dropped it before any Bot read it (its stop line names it): it says so, with a way to send it again (qa-2 c-06).
        error={props.notSent ? "Not sent: you stopped the group chat" : null}
        local={props.sending ? "sending" : props.notSent ? "failed" : null}
        onRetry={props.notSent?.onSendAgain}
        quote={
          split.quote !== null ? (
            <QuoteCard
              onOpen={
                actions
                  ? () => {
                      if (!actions.onOpenQuote(split.quote!, line.id)) toast({ title: "That message isn't loaded here. Scroll up to find it." });
                    }
                  : undefined
              }
              text={split.quote}
              variant="bubble"
            />
          ) : undefined
        }
        renderText={woke.length > 0 ? renderText : undefined}
        text={split.text}
      />
    </div>
  );
}
