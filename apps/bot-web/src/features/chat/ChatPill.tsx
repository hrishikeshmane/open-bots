/**
 * The chat header's face (features/chat/ChatHeader.tsx): the Bot's avatar carrying the chat's state
 * as a badge, in the roster's badge colours: amber while a decision waits on you, green while it
 * works. The word stays the badge's accessible name and tooltip, so the state is never colour alone;
 * the dock shows the decision itself. The avatar acts the state out too, and hops once when a run ends.
 */
import { BotAvatar, type AvatarState } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";

import { useDotMotion } from "../roster/parts";
import type { ChatStatus } from "./chatStatus";

const BADGE: Readonly<Record<ChatStatus["tone"], string>> = { needs: "bg-warning", working: "bg-success" };
const AVATAR_STATE: Readonly<Record<ChatStatus["tone"], AvatarState>> = { needs: "needs-you", working: "working" };

/**
 * A face with the chat's state as a badge (`chat-status`: `data-tone`, the word for screen readers).
 * `seed`: the Bot's slug, so the face is the sidebar's (the look a Bot didn't choose, its timing).
 * The badge's first tone lands at once (opening a chat is not news); a change after it moves.
 */
export function PillFace(props: { readonly color: string | null | undefined; readonly shape: string | null | undefined; readonly seed?: string | undefined; readonly size: number; readonly status: ChatStatus | null }) {
  const tone = props.status === null ? null : BADGE[props.status.tone];
  const motion = useDotMotion(tone);
  return (
    <span className="relative block shrink-0" style={{ width: props.size, height: props.size }}>
      <BotAvatar color={props.color ?? null} seed={props.seed} shape={props.shape ?? null} size={props.size} state={props.status === null ? "idle" : AVATAR_STATE[props.status.tone]} />
      <span
        className={cn("absolute -end-0.5 -bottom-0.5 block size-2.5 rounded-full shadow-[0_0_0_2px_var(--surface)]", motion)}
        data-testid="chat-status"
        data-tone={props.status?.tone}
        title={props.status?.word}
      >
        {props.status ? <span className="sr-only">{props.status.word}</span> : null}
      </span>
    </span>
  );
}
