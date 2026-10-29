/**
 * The decisions dock (simplify-v04 change 5): every card that waits on you (approval, draft,
 * question, secret, a handoff or its answer) sits above the composer on T3's banner parts
 * (`ComposerBanner.Attachment > Root`, copied): ONE card, with `1 of N`, and the rest said in words
 * on a line above it ("Also waiting: Edit notes.md · Show", research 29 WP4: T3 deleted the peeking
 * stack, #25401). No hover-expand, nothing floats over the chat. It can't scroll away and is never dismissed for you; answered, the card leaves and
 * the feed's one-line outcome takes its place. Unlike T3, the composer below stays usable, so you
 * can say "no, do X instead" while a card waits (§2.2): with only approvals waiting, Enter denies
 * them and steers the message in ("Deny and send", useChat `redirect`, research 29 WP7).
 */
import { alsoWaitingText, decisionLabel, dockAnnouncement, dockPositionLabel, groupDecisions, type DecisionBatch, type DockedRow, type DockEntry } from "@open-bots/bot-kit/chat";
import { BatchApproval } from "@open-bots/bot-ui/chat/BatchApproval";
import { DockedCard } from "@open-bots/bot-ui/chat/ChatCard";
import { ComposerBanner } from "@open-bots/bot-ui/chat/ComposerBanner";
import { DockAlsoWaiting } from "@open-bots/bot-ui/chat/DockAlsoWaiting";
import type { BotIdentity } from "@open-bots/bot-ui/chat/FeedRows";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { DOCK_FRONT_EVENT } from "../../lib/cards";
import { batchItemViews, batchLook, useBatchAnswers, type HeldBatch } from "./DockBatch";
import { assessDraft, CardWaiting, FeedRowView, NO_FETCH, type DraftDestinationContext, type FeedActions, type RowController } from "./Feed";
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

/**
 * A card that came while the dock was on screen and went behind the front one (review WP4 r1): its
 * label, for the live region, while it still waits behind that same front card; null otherwise.
 * Nothing counts as arrived when the dock mounts (the chat opened), as with `useSettlingFront`.
 */
export function useArrivedBehind(items: ReadonlyArray<{ readonly key: string; readonly label: string }>, frontKey: string | null): string | null {
  const seen = useRef<ReadonlySet<string> | null>(null);
  const [arrived, setArrived] = useState<{ readonly key: string; readonly label: string; readonly front: string | null } | null>(null);
  const keys = items.map((item) => item.key).join("\n");
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = new Set(items.map((item) => item.key));
    if (before === null) return;
    const fresh = items.filter((item) => !before.has(item.key) && item.key !== frontKey);
    if (fresh.length > 0) setArrived({ ...fresh.at(-1)!, front: frontKey });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  return arrived !== null && arrived.front === frontKey && arrived.key !== frontKey && items.some((item) => item.key === arrived.key) ? arrived.label : null;
}

/**
 * The one docked card's frame: T3's attached banner (as its composer's question drawer, ChatComposer
 * `ComposerBanner.Attachment > Root`), in our warning tint (T3's drawer is `info`). Keyed by the card,
 * so a new card in front fades in (only fades: styles/index.css under reduced motion).
 */
export function DockFrame(props: { readonly cardKey: string; readonly children: ReactNode }) {
  return (
    <ComposerBanner.Attachment data-chat-composer-collapsed-controls="true" data-composer-banner-drawer="true">
      <div className="relative z-10 transition-opacity duration-150 ease-out starting:opacity-0" key={props.cardKey}>
        <ComposerBanner.Root density="comfortable" variant="warning">
          {props.children}
        </ComposerBanner.Root>
      </div>
    </ComposerBanner.Attachment>
  );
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
  // sits above the dock (the queue tray, notices), its note and the "Also waiting" line (review r1 MUST 3).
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
    const also = element.querySelector("[data-testid=dock-also-waiting]")?.getBoundingClientRect().height ?? 0;
    const space = Math.round(bottom - top - above - note - also - 24);
    setMeasured((current) => (current === space ? current : space));
  });
  const room = measured === null ? dockRoom(viewportHeight, props.phone) : Math.max(96, Math.min(384, measured));
  // Oldest first, as T3 answers them; a card link or "Show" brings another to the front.
  const [front, setFront] = useState<string | null>(null);
  useEffect(() => {
    const onFront = (event: Event) => {
      const key = (event as CustomEvent<string>).detail;
      if (typeof key === "string") setFront(key);
    };
    window.addEventListener(DOCK_FRONT_EVENT, onFront);
    return () => window.removeEventListener(DOCK_FRONT_EVENT, onFront);
  }, []);
  const { respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, alwaysAllow, fullFetch, ruleOffers } = controller;
  const handlers: RowController = useMemo(
    () => ({ respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, alwaysAllow }),
    [respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, alwaysAllow],
  );
  // Several asks of one kind in a row are one batch card (research 25 §5 #8); a batch being answered
  // or answered stays as it was (`held`) until Done, its items out of the regrouping.
  const batches = useBatchAnswers(controller, props.drafts);
  const entries = useMemo((): ReadonlyArray<DockEntry | { readonly kind: "held"; readonly key: string; readonly held: HeldBatch }> => {
    const heldKeys = new Set(batches.held.flatMap((entry) => entry.batch.rows.map((row) => row.key)));
    const grouped = groupDecisions(
      rows.filter((row) => !heldKeys.has(row.key)),
      // A draft whose destination needs its full request read stays a card of its own (DraftCard's View full request gate).
      { batchable: (row) => row.kind !== "draft" || !assessDraft(row, props.drafts).needsReview, scopeOf: () => props.threadId },
    );
    return [...batches.held.map((held) => ({ kind: "held" as const, key: held.batch.key, held })), ...grouped];
  }, [rows, batches.held, props.drafts, props.threadId]);
  const ordered = useMemo(() => {
    const has = (entry: (typeof entries)[number], key: string | null) => key !== null && (entry.key === key || (entry.kind !== "single" && (entry.kind === "held" ? entry.held.batch : entry).rows.some((row) => row.key === key)));
    const first = entries.find((entry) => has(entry, front));
    return first === undefined ? entries : [first, ...entries.filter((entry) => entry !== first)];
  }, [entries, front]);
  // A new card in front: its buttons wait DOCK_SETTLE_MS, and the live region says what came. A
  // batch that grows or shrinks in front settles again: Allow all never covers a row that just came.
  const frontKey = (() => {
    const first = ordered[0];
    if (first === undefined) return null;
    return first.kind === "batch" ? `${first.key}|${first.rows.map((row) => row.key).join(",")}` : first.key;
  })();
  const settling = useSettlingFront(frontKey);
  const labelOf = (entry: (typeof entries)[number]) => (entry.kind === "single" ? decisionLabel(entry.row) : batchLook(entry.kind === "held" ? entry.held.batch : entry).title.replace(/\?$/, ""));
  // Each card's number is its place in the order they came (oldest first), whichever is in front.
  const arrival = (entry: (typeof entries)[number]) => entries.indexOf(entry);
  // What the live region says: the card in front (or, past a batch that is done, the first that
  // waits) with the same "2 of 3" the card shows, so Show is heard as the card reads (review WP4 r1).
  const spoken = ordered.find((entry) => entry.kind !== "held" || entry.held.phase.kind !== "done");
  const arrived = useArrivedBehind(
    entries.map((entry) => ({ key: entry.key, label: labelOf(entry) })),
    ordered[0]?.key ?? null,
  );
  const announcement = dockAnnouncement(spoken === undefined ? null : { label: labelOf(spoken), position: { index: arrival(spoken), count: ordered.length } }, arrived);
  const memoryScope = props.actions.chatScope ?? null;
  const botFolder = props.actions.botFolder ?? null;
  const card = useMemo((): ReactNode => {
    const entry = ordered[0];
    if (entry === undefined) return null;
    if (entry.kind !== "single") {
      const batch: DecisionBatch = entry.kind === "held" ? entry.held.batch : entry;
      const look = batchLook(batch);
      const held = entry.kind === "held" ? entry.held : null;
      const settlingNow = settling !== null && settling.startsWith(`${batch.key}|`);
      return (
        <div className="relative min-w-0 px-1.5 pt-1 pb-1.5" data-dock-item="batch" data-row="batch" data-row-key={batch.key}>
          <fieldset className="m-0 min-w-0 border-0 p-0" data-settling={settlingNow || undefined} disabled={settlingNow}>
            <DockedCard value>
              <BatchApproval
                app={look.app}
                batchKey={batch.key}
                icon={look.icon}
                items={batchItemViews(batch, { drafts: props.drafts, botFolder })}
                memoryScope={memoryScope}
                onAllowAll={(included) => void batches.answer(batch, included)}
                onDenyAll={() => void batches.answer(batch, null)}
                onDone={() => batches.dismiss(batch.key)}
                phase={held?.phase ?? { kind: "waiting" }}
                position={{ index: arrival(entry), count: ordered.length }}
                results={held?.results ?? {}}
                title={look.title}
                waiting={held === null ? <CardWaiting createdAt={batch.rows[0]?.approval.createdAt} inline open /> : null}
              />
            </DockedCard>
          </fieldset>
        </div>
      );
    }
    const { row } = entry;
    const view = (
      <FeedRowView
        actions={props.actions}
        bot={props.bot}
        controller={handlers}
        docked={{ index: arrival(entry), count: ordered.length }}
        drafts={row.kind === "draft" ? props.drafts : null}
        environmentId={props.environmentId}
        fullFetch={row.kind === "draft" || row.kind === "approval" ? fullFetch : NO_FETCH}
        row={row}
        ruleOffers={row.kind === "approval" || row.kind === "draft" ? ruleOffers : undefined}
        sentAt={null}
      />
    );
    return (
      // `data-row-key`: a card link finds (and rings) it here as it would in the feed.
      <div className="relative min-w-0 px-1.5 pt-1 pb-1.5" data-dock-item={row.kind} data-row={row.kind} data-row-key={row.key}>
        {/* Approvals, questions and handoffs say "1 of N" in their own header line; the others here. */}
        {ordered.length > 1 && !SAYS_COUNT.has(row.kind) ? (
          <span className="pointer-events-none absolute end-2 top-0 z-10 text-xs text-muted-foreground tabular-nums" data-testid="dock-count">
            {dockPositionLabel({ index: arrival(entry), count: ordered.length })}
          </span>
        ) : null}
        {/* A disabled fieldset turns off every control of the card at once, whatever its kind. */}
        <fieldset className="m-0 min-w-0 border-0 p-0" data-settling={settling === row.key || undefined} disabled={settling === row.key}>
          <DockedCard value>{TALL.has(row.kind) && row.kind !== "question" ? <ComposerBanner.Scroll className="max-h-(--dock-room)">{view}</ComposerBanner.Scroll> : view}</DockedCard>
        </fieldset>
      </div>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordered, props.actions, props.bot, props.drafts, props.environmentId, handlers, fullFetch, ruleOffers, settling, batches.answer, batches.dismiss, memoryScope, botFolder]);
  // The rest, in words, from the one after the front in the order they came, round to the first:
  // "Show" brings it forward (and it settles, as any new front card), so each card is reached in turn.
  const rest = ordered.length < 2 ? [] : (() => {
    const at = entries.indexOf(ordered[0]!);
    return [...entries.slice(at + 1), ...entries.slice(0, at)];
  })();
  const next = rest[0];
  const also = alsoWaitingText(rest.map(labelOf));
  if (ordered.length === 0) return null;
  return (
    <div
      // Cards, as "1 of N" counts them (a batch is one decision; review WP4 r1); `data-count` stays the rows.
      aria-label={ordered.length === 1 ? "Waiting on you" : `${ordered.length} decisions waiting on you`}
      className="relative"
      data-cards={ordered.length}
      data-count={rows.length}
      data-testid="decision-dock"
      ref={root}
      role="region"
      style={{ "--dock-room": `${room}px` } as React.CSSProperties}
    >
      <span aria-live="polite" className="sr-only" data-testid="dock-announcement">
        {announcement}
      </span>
      {props.note ? (
        <p className="mb-1.5 px-3 text-xs text-muted-foreground max-md:text-[13px]" data-testid={props.noteTestId ?? "dock-sent-note"} role="status">
          {props.note}
        </p>
      ) : null}
      {next !== undefined && also !== null ? <DockAlsoWaiting next={labelOf(next)} onShow={() => setFront(next.key)} text={also} /> : null}
      <DockFrame cardKey={`${props.threadId}:${ordered[0]!.key}`}>{card}</DockFrame>
    </div>
  );
}
