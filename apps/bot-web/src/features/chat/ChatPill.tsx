/**
 * The chat's title, Grok's small floating pill (docs/design/calm-ui.md §1.3): the Bot's face and
 * name, nothing else at rest. The face carries the chat's state as a badge, in the roster's badge
 * colours: amber while a decision waits on you, green while it works. The word stays the badge's
 * accessible name and tooltip, so the state is never colour alone; the dock shows the decision
 * itself. Rooms and Bot chats share it; the phone puts its back button beside it.
 */
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ReactNode } from "react";

import { dotMotion } from "../roster/parts";
import type { ChatStatus } from "./chatStatus";

const BADGE: Readonly<Record<ChatStatus["tone"], string>> = { needs: "bg-warning", working: "bg-success" };

/** A face with the chat's state as a badge (`chat-status`: `data-tone`, the word for screen readers). */
export function PillFace(props: { readonly color: string | null | undefined; readonly shape: string | null | undefined; readonly size: number; readonly status: ChatStatus | null }) {
  const tone = props.status === null ? null : BADGE[props.status.tone];
  return (
    <span className="relative block shrink-0" style={{ width: props.size, height: props.size }}>
      <BotAvatar color={props.color ?? null} shape={props.shape ?? null} size={props.size} />
      <span
        className={cn("absolute -end-0.5 -bottom-0.5 block size-2.5 rounded-full shadow-[0_0_0_2px_var(--surface)]", dotMotion(tone))}
        data-testid="chat-status"
        data-tone={props.status?.tone}
        title={props.status?.word}
      >
        {props.status ? <span className="sr-only">{props.status.word}</span> : null}
      </span>
    </span>
  );
}

/** The pill's surface: a 36px (phone 44px) rounded-full chip that floats over the feed. */
export function ChatPillFrame(props: { readonly children: ReactNode; readonly phone: boolean; readonly className?: string | undefined; readonly pillRef?: React.Ref<HTMLSpanElement> | undefined }) {
  return (
    <span
      className={cn(
        "pointer-events-auto inline-flex max-w-full min-w-0 items-center rounded-full bg-surface shadow-float",
        props.phone ? "h-11 pe-1" : "h-9 pe-0.5",
        props.className,
      )}
      data-testid="chat-pill"
      ref={props.pillRef}
    >
      {props.children}
    </span>
  );
}
