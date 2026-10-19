/**
 * The decisions dock (simplify-v04 change 5): every card that waits on you (approval, draft,
 * question, secret, a handoff or its answer) sits above the composer in T3's banner stack
 * (`ComposerBannerStack`, copied): one in front with `1/N`, the others peeking behind it, a tap or
 * hover away. It can't scroll away and is never dismissed for you; answered, the card leaves and
 * the feed's one-line outcome takes its place. Unlike T3, the composer below stays usable, so you
 * can say "no, do X instead" while a card waits (§2.2).
 */
import { decisionAnnouncement, dockPositionLabel, type DockedRow } from "@open-bots/bot-kit/chat";
import { DockedCard } from "@open-bots/bot-ui/chat/ChatCard";
import { ComposerBanner } from "@open-bots/bot-ui/chat/ComposerBanner";
import { ComposerBannerStack, type ComposerBannerStackContent } from "@open-bots/bot-ui/chat/ComposerBannerStack";
import type { BotIdentity } from "@open-bots/bot-ui/chat/FeedRows";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { DOCK_FRONT_EVENT } from "../../lib/cards";
import { FeedRowView, NO_FETCH, type DraftDestinationContext, type FeedActions, type RowController } from "./Feed";
import type { ChatController } from "./useChat";

/**
 * How long a card that just came to the front can't be answered (review r1 MUST 1): a second tap
 * meant for the card that left must not answer the one that replaced it, unseen.
 */
export const DOCK_SETTLE_MS = 400;

/** Kinds that show their own "1/N". */
const SAYS_COUNT: ReadonlySet<DockedRow["kind"]> = new Set(["approval", "question", "handoff"]);

/**
 * Kinds that can be taller than the room left (a long draft, several questions): capped at
 * `--dock-room` and scrolling inside (a question scrolls its body only: its header and Answer stay).
 */
const TALL: ReadonlySet<DockedRow["kind"]> = new Set(["draft", "secret", "handoff", "handoff-answer", "question"]);

/**
 * The room a tall card may take: the VISUAL viewport (it shrinks when the keyboard opens; dvh
 * doesn't) less the chat header, the composer and the card's own lines, never under 96px or
 * over 24rem (review r1 MUST 3).
 */
export function dockRoom(viewportHeight: number, phone: boolean): number {
  return Math.round(Math.max(96, Math.min(384, viewportHeight - (phone ? 230 : 300))));
}

export function useVisualViewportHeight(): number {
  const read = () => (typeof window === "undefined" ? 900 : (window.visualViewport?.height ?? window.innerHeight));
  const [height, setHeight] = useState(read);
  useEffect(() => {
    const update = () => setHeight(read());
    window.visualViewport?.addEventListener("resize", update);
    window.addEventListener("resize", update);
    return () => {
      window.visualViewport?.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return height;
}

/**
 * The card in front that can't be answered yet (DOCK_SETTLE_MS), set before paint so no tap reaches
 * it live. Only a card that comes while the dock is on screen settles: the one there when the dock
 * mounts (the chat opened, the layout changed) replaced nothing under a finger, and a guard there
 * ate the first tap on it (QA v0.4 bug 1).
 */
export function useSettlingFront(frontKey: string | null): string | null {
  const shownFront = useRef<string | null | undefined>(undefined);
  const [settling, setSettling] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (frontKey === shownFront.current) return;
    const mounting = shownFront.current === undefined;
    shownFront.current = frontKey;
    if (frontKey === null || mounting) return;
    setSettling(frontKey);
    const timer = window.setTimeout(() => setSettling(null), DOCK_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [frontKey]);
  return settling;
}

/** The copied stack names its parts "notices": here they are decisions (review r1 SHOULD 8), set over the copy after each render. */
export function useDecisionLabels(root: React.RefObject<HTMLElement | null>, behind: number): void {
  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    element.querySelector("[data-slot=composer-banner-peek]")?.setAttribute("aria-label", behind === 1 ? "Show 1 more decision" : `Show ${behind} more decisions`);
    element.querySelector("[data-composer-banner-stack-expanded-items]")?.setAttribute("aria-label", "Other decisions");
  });
}

export function DecisionDock(props: {
  readonly rows: ReadonlyArray<DockedRow>;
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly bot: BotIdentity;
  readonly controller: ChatController;
  readonly actions: FeedActions;
  readonly drafts: DraftDestinationContext | null;
  readonly phone: boolean;
  /** One quiet line above the cards ("Sent. It reads this after you answer."), or null. */
  readonly note?: string | null;
  /** The note's test id (default `dock-sent-note`). */
  readonly noteTestId?: string | undefined;
}) {
  const { rows, controller } = props;
  const viewportHeight = useVisualViewportHeight();
  // The room measured where it is: from the chat header's bottom to the composer's top, less what
  // sits above the dock (the queue tray, notices), its note and the peeking edge (review r1 MUST 3).
  const root = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = root.current;
    const frame = element?.parentElement ?? null;
    const column = frame?.parentElement ?? null;
    if (!element || !frame || !column) return;
    const header = document.querySelector("[data-testid=chat-phone-header]") ?? document.querySelector("[data-testid=chat-view] > header");
    const top = header ? header.getBoundingClientRect().bottom - (props.phone ? 18 : 0) : 0;
    const bottom = element.getBoundingClientRect().bottom;
    const above = frame.getBoundingClientRect().top - column.getBoundingClientRect().top;
    const note = element.querySelector("[data-testid=dock-sent-note]")?.getBoundingClientRect().height ?? 0;
    const peek = rows.length > 1 ? 14 : 0;
    const space = Math.round(bottom - top - above - note - peek - 24);
    setMeasured((current) => (current === space ? current : space));
  });
  const room = measured === null ? dockRoom(viewportHeight, props.phone) : Math.max(96, Math.min(384, measured));
  // Oldest first, as T3 answers them; a card link or a tap on one behind brings it to the front.
  const [front, setFront] = useState<string | null>(null);
  useEffect(() => {
    const onFront = (event: Event) => {
      const key = (event as CustomEvent<string>).detail;
      if (typeof key === "string") setFront(key);
    };
    window.addEventListener(DOCK_FRONT_EVENT, onFront);
    return () => window.removeEventListener(DOCK_FRONT_EVENT, onFront);
  }, []);
  const { respond, answer, dismiss, answerSecret, toggleRun, retryLocal, retryFullInput, stop, alwaysAllow, fullFetch, ruleOffers } = controller;
  const handlers: RowController = useMemo(
    () => ({ respond, answer, dismiss, answerSecret, toggleRun, retryLocal, retryFullInput, stop, alwaysAllow }),
    [respond, answer, dismiss, answerSecret, toggleRun, retryLocal, retryFullInput, stop, alwaysAllow],
  );
  const ordered = useMemo(() => {
    const first = rows.find((row) => row.key === front);
    return first === undefined ? rows : [first, ...rows.filter((row) => row !== first)];
  }, [rows, front]);
  // A new card in front: its buttons wait DOCK_SETTLE_MS, and the live region says what came.
  const settling = useSettlingFront(ordered[0]?.key ?? null);
  const announcement = decisionAnnouncement(ordered);
  // Each card's number is its place in the order they came (oldest first), whichever is in front.
  const arrival = (row: DockedRow) => rows.indexOf(row);
  const items = useMemo(
    (): ReadonlyArray<ComposerBannerStackContent> =>
      ordered.map((row) => {
        const view = (
          <FeedRowView
            actions={props.actions}
            bot={props.bot}
            controller={handlers}
            docked={{ index: arrival(row), count: ordered.length }}
            drafts={row.kind === "draft" ? props.drafts : null}
            environmentId={props.environmentId}
            fullFetch={row.kind === "draft" || row.kind === "approval" ? fullFetch : NO_FETCH}
            row={row}
            ruleOffers={row.kind === "approval" || row.kind === "draft" ? ruleOffers : undefined}
            sentAt={null}
          />
        );
        return {
          id: row.key,
          variant: "warning",
          priority: "urgent",
          content: (
            // `data-row-key`: a card link finds (and rings) it here as it would in the feed.
            <div className="relative min-w-0 px-1.5 pt-1 pb-1.5" data-dock-item={row.kind} data-row={row.kind} data-row-key={row.key}>
              {/* Approvals, questions and handoffs say "1/N" in their own header line; the others here. */}
              {ordered.length > 1 && !SAYS_COUNT.has(row.kind) ? (
                <span className="pointer-events-none absolute end-2 top-0 z-10 text-xs text-muted-foreground tabular-nums" data-testid="dock-count">
                  {dockPositionLabel({ index: arrival(row), count: ordered.length })}
                </span>
              ) : null}
              {/* A disabled fieldset turns off every control of the card at once, whatever its kind. */}
              <fieldset className="m-0 min-w-0 border-0 p-0" data-settling={settling === row.key || undefined} disabled={settling === row.key}>
                <DockedCard value>{TALL.has(row.kind) && row.kind !== "question" ? <ComposerBanner.Scroll className="max-h-(--dock-room)">{view}</ComposerBanner.Scroll> : view}</DockedCard>
              </fieldset>
            </div>
          ),
        };
      }),
    [ordered, props.actions, props.bot, props.drafts, props.environmentId, handlers, fullFetch, ruleOffers, settling],
  );
  // One card at a time where room is short: a tap on the peeking edge brings the next card to the
  // front (T3's stack would open them all above it, which a phone's height can't hold). A pointer
  // hovering a desktop still opens the stack, capped at the room.
  const next = ordered[1]?.key ?? null;
  useDecisionLabels(root, ordered.length - 1);
  if (rows.length === 0) return null;
  return (
    <div
      aria-label={rows.length === 1 ? "Waiting on you" : `${rows.length} decisions waiting on you`}
      className="relative [&_[data-composer-banner-stack-expanded-items]>div]:max-h-(--dock-room) [&_[data-composer-banner-stack-expanded-items]>div]:overflow-y-auto"
      data-count={rows.length}
      data-testid="decision-dock"
      ref={root}
      onClickCapture={(event) => {
        if (next === null || !(event.target as Element).closest("[data-slot=composer-banner-peek]")) return;
        event.preventDefault();
        event.stopPropagation();
        setFront(next);
      }}
      role="region"
      style={{ "--dock-room": `${room}px` } as React.CSSProperties}
    >
      <span aria-live="polite" className="sr-only" data-testid="dock-announcement">
        {announcement === null ? "" : `Waiting on you: ${announcement}`}
      </span>
      {props.note ? (
        <p className="mb-1.5 px-3 text-xs text-muted-foreground max-md:text-[13px]" data-testid={props.noteTestId ?? "dock-sent-note"} role="status">
          {props.note}
        </p>
      ) : null}
      <ComposerBannerStack items={items} key={props.threadId} />
    </div>
  );
}
