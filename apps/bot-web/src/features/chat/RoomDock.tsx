/**
 * A room's decisions dock (v0.5 QA bug 5): the members' cards sit above the composer, one at a time,
 * as a Bot's chat docks its own (DecisionDock: the same frame, the same "Also waiting … · Show"
 * line), so a card waiting is always in view, at 390 too, with the same Deny and Allow once, the
 * same settle guard and `1 of N`. Each card names
 * the member asking, with its face: a room has several Bots, and the card alone doesn't say whose
 * it is. Only Allow once and Deny (every seat run is handoff-class, R6); a member's question too.
 */
import { alsoWaitingText, decisionLabel, dockAnnouncement, withoutOnceOnly, type BotFeedRow } from "@open-bots/bot-kit/chat";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { DockedCard } from "@open-bots/bot-ui/chat/ChatCard";
import { DockAlsoWaiting } from "@open-bots/bot-ui/chat/DockAlsoWaiting";
import type { HeldOnCard } from "@open-bots/bot-ui/chat/HeldEditLine";
import { PendingApproval } from "@open-bots/bot-ui/chat/PendingApproval";
import { PendingUserInput } from "@open-bots/bot-ui/chat/PendingUserInput";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ChatAnswers } from "@open-bots/t3-adapter/types";
import { useMemo, useState, type ReactNode } from "react";

import { DockFrame, dockLeaving, dockRoom, useArrivedBehind, useDockExit, useSettlingFront, useVisualViewportHeight } from "./DecisionDock";
import { CardWaiting } from "./FeedRow";
import type { ChatIdentity } from "./useBot";

export type SeatCardRow = Extract<BotFeedRow, { kind: "approval" | "question" }>;

/** One card a member's seat waits on, with what answers it. */
export interface RoomDecision {
  readonly slug: string;
  readonly bot: ChatIdentity;
  readonly row: SeatCardRow;
  readonly respond: (decision: "accept" | "decline" | "cancel") => Promise<string | null>;
  readonly answer: (answers: ChatAnswers) => Promise<string | null>;
  /** What an edit's Allow waits for, or why it didn't go through; and where a link on its path leads, once known. */
  readonly held: HeldOnCard | null;
  readonly place: string | null;
}

export function RoomDock(props: {
  readonly decisions: ReadonlyArray<RoomDecision>;
  readonly roomSlug: string;
  readonly phone: boolean;
  /** Under the cards, outside their frame (the room's queued messages: they go after the card is answered, QA v0.5). */
  readonly after?: ReactNode;
}) {
  const { decisions } = props;
  const viewportHeight = useVisualViewportHeight();
  const [front, setFront] = useState<string | null>(null);
  const ordered = useMemo(() => {
    const first = decisions.find((decision) => decision.row.key === front);
    return first === undefined ? decisions : [first, ...decisions.filter((decision) => decision !== first)];
  }, [decisions, front]);
  const settling = useSettlingFront(ordered[0]?.row.key ?? null);
  const card = useMemo((): ReactNode => {
    const decision = ordered[0];
    if (decision === undefined) return null;
    const { row } = decision;
    const position = { index: decisions.indexOf(decision), count: ordered.length };
    const body =
      row.kind === "approval" ? (
        <PendingApproval
          onRespond={(choice) => decision.respond(choice === "acceptForSession" ? "accept" : choice)}
          held={decision.held}
          leadsTo={decision.place}
          position={position}
          // At 390 the note is only where it was asked: its two buttons already say "once" (v0.5 review).
          row={{ ...row, actions: row.actions.filter((action) => action.decision === "accept" || action.decision === "decline"), note: props.phone ? withoutOnceOnly(row.note) : row.note }}
          waiting={<CardWaiting createdAt={row.approval.createdAt} inline open={row.ended === null && row.approval.live} />}
        />
      ) : (
        <PendingUserInput onAnswer={decision.answer} position={position} row={row} waiting={<CardWaiting createdAt={row.request.createdAt} inline open={row.answerable && row.request.live} />} />
      );
    return (
      <div className="relative min-w-0 px-1.5 pt-1 pb-1.5" data-member={decision.slug} data-row={row.kind} data-row-key={row.key} data-testid="room-card">
        {/* Who asks: the member's face and name, as its replies show them. */}
        <p className="flex min-w-0 items-center gap-1.5 px-1.5 pb-1 text-xs font-medium text-strong max-md:text-13" data-testid="room-card-asker">
          <BotAvatar color={decision.bot.color} shape={decision.bot.shape} size={16} />
          <span className="min-w-0 truncate">{decision.bot.name}</span>
        </p>
        <fieldset className="m-0 min-w-0 border-0 p-0" data-settling={settling === row.key || undefined} inert={settling === row.key}>
          <DockedCard value>{body}</DockedCard>
        </fieldset>
      </div>
    );
  }, [ordered, decisions, settling, props.phone]);
  // The rest in words, each with who asks ("Run a command (Writer)"), from the one after the front
  // in the order they came; "Show" brings it forward.
  const rest = ordered.length < 2 ? [] : (() => {
    const at = decisions.indexOf(ordered[0]!);
    return [...decisions.slice(at + 1), ...decisions.slice(0, at)];
  })();
  const labelOf = (decision: RoomDecision) => `${decisionLabel(decision.row)} (${decision.bot.name})`;
  const next = rest[0];
  const also = alsoWaitingText(rest.map(labelOf));
  // The same live region as a Bot chat's dock: the front card with its place, a new one behind it by name.
  const spokenOf = (decision: RoomDecision) => `${decisionLabel(decision.row)}, from ${decision.bot.name}`;
  const arrived = useArrivedBehind(
    decisions.map((decision) => ({ key: decision.row.key, label: spokenOf(decision) })),
    ordered[0]?.row.key ?? null,
  );
  const inFront = ordered[0];
  const announcement = dockAnnouncement(inFront === undefined ? null : { label: spokenOf(inFront), position: { index: decisions.indexOf(inFront), count: decisions.length } }, arrived);
  // The last card answered: it leaves as a Bot chat's dock does (out of the layout at once, fading).
  // The queue below it is not part of the copy: the room shows it above the composer from now on.
  const present = decisions.length > 0;
  const leaving = useDockExit(present);
  if (!present) return leaving.last === null ? null : <div {...dockLeaving("room-dock-leaving")}>{leaving.last}</div>;
  const body = (
    <>
      <span aria-live="polite" className="sr-only" data-testid="dock-announcement">
        {announcement}
      </span>
      {next !== undefined && also !== null ? <DockAlsoWaiting next={labelOf(next)} onShow={() => setFront(next.row.key)} text={also} /> : null}
      <DockFrame cardKey={`${props.roomSlug}:${ordered[0]!.row.key}`} kind={ordered[0]!.row.kind}>
        {card}
      </DockFrame>
    </>
  );
  leaving.keep(body);
  return (
    <div
      aria-label={decisions.length === 1 ? "Waiting on you" : `${decisions.length} decisions waiting on you`}
      className={cn(
        "relative",
        // With the queue below it, the card is whole (rounded, no fade at its foot): nothing covers its tucked edge.
        props.after && "[&_[data-composer-banner-surface=attached]]:before:rounded-b-2xl [&_[data-composer-banner-surface=attached]]:before:mask-none",
      )}
      data-count={decisions.length}
      data-testid="room-dock"
      role="region"
      style={{ "--dock-room": `${dockRoom(viewportHeight, props.phone)}px` } as React.CSSProperties}
    >
      {body}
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
