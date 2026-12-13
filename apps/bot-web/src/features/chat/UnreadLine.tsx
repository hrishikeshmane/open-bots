/**
 * The line where the messages since you last looked begin (bot-kit feedUnread.ts places it), in a
 * Bot's chat and a group chat alike: a hairline across the column with "New" at its end. The feed's
 * other captions have no hairline (Grok draws none); this one does, so it never reads as a time.
 * In the info colour, quiet: 12px, the line at a third. It is not a message: never focusable, no
 * `data-message-row`, so the arrow keys and Tab pass it by (messageRoving.ts). No motion: it is
 * there from the chat's first frame and stays for the visit.
 */
import { UNREAD_TEXT } from "@open-bots/bot-kit/chat";

export function UnreadLine(props: { readonly text?: string }) {
  return (
    <div aria-label="New messages" className="flex w-full items-center gap-2 text-info-foreground" data-testid="unread-line" role="separator">
      <span aria-hidden="true" className="h-px min-w-0 flex-1 bg-current opacity-30" />
      <span aria-hidden="true" className="shrink-0 text-xs leading-4 font-medium max-md:text-[13px]">
        {props.text ?? UNREAD_TEXT}
      </span>
    </div>
  );
}
