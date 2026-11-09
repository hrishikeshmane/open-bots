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
import { BotRow, UserBubble } from "@open-bots/bot-ui/chat/FeedRows";
import { MessageToolbar, QuoteCard } from "@open-bots/bot-ui/chat/MessageActions";
import { PeerMarkdown, type PeerMention } from "@open-bots/bot-ui/markdown/PeerMarkdown";
import { toast } from "~/lib/toast";

import type { RoomLine } from "../../lib/rooms";
import { copyText, selectionIn, useHold, useMessageActions, YourReaction } from "./MessageRows";
import { messageTime } from "./messageTime";
import { toggleMessageReaction, useReaction } from "./reactions";
import type { ChatIdentity } from "./useBot";

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * A member's reply: its name above the first bubble of a run (no face per message: Grok), the safe
 * Markdown subset with the other members it names as chips (`mentions`), its actions.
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
  return (
    <div data-row-key={line.id}>
      <BotRow bot={face} named={!props.continued} testId="room-reply">
        {/* The Bot's soft bubble, as in a 1:1 chat (MessageRows ReplyMessage); the toolbar over its top corner. */}
        <div {...hold} className="group/message relative w-fit max-w-[min(100%,40rem)] rounded-[20px] bg-bot-bubble px-4 py-3" data-author={line.author.kind === "bot" ? line.author.slug : undefined} data-line={line.id} data-message-target="" title={time(line.createdAt)}>
          <PeerMarkdown className="text-[15px] leading-[1.38] max-md:text-[16px] max-md:leading-[1.45]" mentions={props.mentions} testId="room-reply-text" text={props.text} />
          {reaction ? <YourReaction align="start" emoji={reaction} reactionKey={key} /> : null}
          {actions && !props.phone ? (
            <MessageToolbar
              className="absolute end-2.5 -top-4 z-10"
              onCopy={() => copyText(props.text)}
              onQuote={() => actions.onQuote({ text: quoteOf(props.text, selectionIn(line.id)), author, rowKey: line.id })}
              onReact={(emoji) => toggleMessageReaction(key, emoji as Reaction)}
              quoteLabel={actions.quoteLabel}
              reaction={reaction}
              reactions={REACTIONS}
              time={at}
            />
          ) : null}
        </div>
      </BotRow>
    </div>
  );
}

/** Your message: a Reply's quote (a jump to what it quotes), the text, your reaction and its actions. */
export function RoomOwnerMessage(props: { readonly line: RoomLine; readonly phone: boolean }) {
  const { line } = props;
  const actions = useMessageActions();
  const split = splitQuote(line.text);
  const key = reactionKey(actions?.environmentId ?? "", actions?.threadId ?? "", line.id);
  const reaction = useReaction(key);
  const at = messageTime(line.createdAt);
  const hold = useHold(line.id, () => (actions ? { rowKey: line.id, author: "You", time: at, reactionKey: key, copyText: split.text, quoteText: quoteOf(split.text), sendAgain: null, edit: null } : null));
  return (
    <div data-line={line.id} data-row-key={line.id} data-testid="room-owner">
      <UserBubble
        aside={
          actions && !props.phone ? (
            <MessageToolbar
              className="mt-1 shrink-0"
              onCopy={() => copyText(split.text)}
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
        holdProps={hold}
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
        text={split.text}
      />
    </div>
  );
}
