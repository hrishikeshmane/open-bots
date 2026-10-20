/**
 * A room's decisions dock (v0.5 QA bug 5): the members' cards sit above the composer in the chat's
 * banner stack, as a Bot's chat docks its own (DecisionDock), so a card waiting is always in view,
 * at 390 too, with the same Deny and Allow once, the same settle guard and `1/N`. Each card names
 * the member asking, with its face: a room has several Bots, and the card alone doesn't say whose
 * it is. Only Allow once and Deny (every seat run is handoff-class, R6); a member's question too.
 */
import { withoutOnceOnly, type BotFeedRow } from "@open-bots/bot-kit/chat";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { DockedCard } from "@open-bots/bot-ui/chat/ChatCard";
import { ComposerBannerStack, type ComposerBannerStackContent } from "@open-bots/bot-ui/chat/ComposerBannerStack";
import { PendingApproval } from "@open-bots/bot-ui/chat/PendingApproval";
import { PendingUserInput } from "@open-bots/bot-ui/chat/PendingUserInput";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ChatAnswers } from "@open-bots/t3-adapter/types";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { dockRoom, useDecisionLabels, useSettlingFront, useVisualViewportHeight } from "./DecisionDock";
import { CardWaiting } from "./Feed";
import type { ChatIdentity } from "./useBot";

export type SeatCardRow = Extract<BotFeedRow, { kind: "approval" | "question" }>;

/** One card a member's seat waits on, with what answers it. */
export interface RoomDecision {
  readonly slug: string;
  readonly bot: ChatIdentity;
  readonly row: SeatCardRow;
  readonly respond: (decision: "accept" | "decline" | "cancel") => Promise<string | null>;
  readonly answer: (answers: ChatAnswers) => Promise<string | null>;
}

export function RoomDock(props: {
  readonly decisions: ReadonlyArray<RoomDecision>;
  readonly roomSlug: string;
  readonly phone: boolean;
  /** Under the cards, outside their frame (the room's queued messages: they go after the card is answered, QA v0.5). */
  readonly after?: ReactNode;
}) {
  const { decisions } = props;
  const root = useRef<HTMLDivElement>(null);
  const viewportHeight = useVisualViewportHeight();
  const [front, setFront] = useState<string | null>(null);
  const ordered = useMemo(() => {
    const first = decisions.find((decision) => decision.row.key === front);
    return first === undefined ? decisions : [first, ...decisions.filter((decision) => decision !== first)];
  }, [decisions, front]);
  const settling = useSettlingFront(ordered[0]?.row.key ?? null);
  useDecisionLabels(root, ordered.length - 1);
  const items = useMemo(
    (): ReadonlyArray<ComposerBannerStackContent> =>
      ordered.map((decision) => {
        const { row } = decision;
        const position = { index: decisions.indexOf(decision), count: ordered.length };
        const card =
          row.kind === "approval" ? (
            <PendingApproval
              onRespond={(choice) => decision.respond(choice === "acceptForSession" ? "accept" : choice)}
              position={position}
              // At 390 the note is only where it was asked: its two buttons already say "once" (v0.5 review).
              row={{ ...row, actions: row.actions.filter((action) => action.decision === "accept" || action.decision === "decline"), note: props.phone ? withoutOnceOnly(row.note) : row.note }}
              waiting={<CardWaiting createdAt={row.approval.createdAt} inline open={row.ended === null && row.approval.live} />}
            />
          ) : (
            <PendingUserInput onAnswer={decision.answer} position={position} row={row} waiting={<CardWaiting createdAt={row.request.createdAt} inline open={row.answerable && row.request.live} />} />
          );
        return {
          id: row.key,
          variant: "warning",
          priority: "urgent",
          content: (
            <div className="relative min-w-0 px-1.5 pt-1 pb-1.5" data-member={decision.slug} data-row={row.kind} data-row-key={row.key} data-testid="room-card">
              {/* Who asks: the member's face and name, as its replies show them. */}
              <p className="flex min-w-0 items-center gap-1.5 px-1.5 pb-1 text-xs font-medium text-strong max-md:text-[13px]" data-testid="room-card-asker">
                <BotAvatar color={decision.bot.color} shape={decision.bot.shape} size={16} />
                <span className="min-w-0 truncate">{decision.bot.name}</span>
              </p>
              <fieldset className="m-0 min-w-0 border-0 p-0" data-settling={settling === row.key || undefined} disabled={settling === row.key}>
                <DockedCard value>{card}</DockedCard>
              </fieldset>
            </div>
          ),
        };
      }),
    [ordered, decisions, settling, props.phone],
  );
  const next = ordered[1]?.row.key ?? null;
  if (decisions.length === 0) return null;
  return (
    <div
      aria-label={decisions.length === 1 ? "Waiting on you" : `${decisions.length} decisions waiting on you`}
      className={cn(
        "relative [&_[data-composer-banner-stack-expanded-items]>div]:max-h-(--dock-room) [&_[data-composer-banner-stack-expanded-items]>div]:overflow-y-auto",
        // With the queue below it, the card is whole (rounded, no fade at its foot): nothing covers its tucked edge.
        props.after && "[&_[data-composer-banner-surface=attached]]:before:rounded-b-2xl [&_[data-composer-banner-surface=attached]]:before:mask-none",
      )}
      data-count={decisions.length}
      data-testid="room-dock"
      onClickCapture={(event) => {
        if (next === null || !(event.target as Element).closest("[data-slot=composer-banner-peek]")) return;
        event.preventDefault();
        event.stopPropagation();
        setFront(next);
      }}
      ref={root}
      role="region"
      style={{ "--dock-room": `${dockRoom(viewportHeight, props.phone)}px` } as React.CSSProperties}
    >
      <ComposerBannerStack items={items} key={props.roomSlug} />
      {/* Below the card, whole, after a small gap (QA MVP: over the card's tucked edge it hid the
          card's bottom), then a gap to the composer (QA v0.6). */}
      {props.after ? (
        <div className="relative z-20 mt-[calc(1.5rem+1px)] mb-2" data-testid="room-dock-after">
          {props.after}
        </div>
      ) : null}
    </div>
  );
}
