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
import { alsoWaitingText, ANSWERED_ELSEWHERE as ANSWERED_ELSEWHERE_FIRST, decisionLabel, dockAnnouncement, dockPositionLabel, groupDecisions, type DecisionBatch, type DockedRow, type DockEntry } from "@open-bots/bot-kit/chat";
import { BatchApproval } from "@open-bots/bot-ui/chat/BatchApproval";
import { DockedCard } from "@open-bots/bot-ui/chat/ChatCard";
import { ComposerBanner } from "@open-bots/bot-ui/chat/ComposerBanner";
import { DockAlsoWaiting } from "@open-bots/bot-ui/chat/DockAlsoWaiting";
import type { BotIdentity } from "@open-bots/bot-ui/chat/FeedRows";
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { fingerprint, lostPress, pressWaits, sendRemembered, type Press } from "../../connection/pressedAnswers";
import { DOCK_FRONT_EVENT } from "../../lib/cards";
import { readCssDuration } from "../../lib/cssTime";
import { toast } from "../../lib/toast";
import { batchItemViews, batchLook, useBatchAnswers, type HeldBatch } from "./DockBatch";
import { assessDraft, CardWaiting, FeedRowView, NO_FETCH, type DraftDestinationContext, type FeedActions, type RowController } from "./FeedRow";
import { DOCK_LEFT_EVENT } from "./Feed";
import { TAKEN_BACK } from "./heldCards";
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
 * `--dock-room` (useCardRoom) and scrolling inside (a question scrolls its body only: its header and Answer stay).
 */
const TALL: ReadonlySet<DockedRow["kind"]> = new Set(["draft", "secret", "handoff", "handoff-answer", "question"]);

/** A card's own scrollers stop here on a tall screen (24rem), and no room makes a card shorter than one button under a finger. */
const CARD_MAX_PX = 384;
const CARD_MIN_PX = 44;

/**
 * Keeps a docked card under the chat's header: `--dock-room`, what the card may take, is its height now
 * plus the gap between the header and all that is stacked on the composer (or less what of it lies over
 * the header). Nothing is listed: a line above the chat, a keyboard, a status over the card or a larger
 * text size each move one of the two edges, whose boxes are watched. The card's own scrollers take the
 * room first (a question's choices, a handoff's text); a card still too tall scrolls whole
 * (`data-tight`), so its buttons are always a scroll away. Written on the element, in the frame the size
 * changed in: a render would draw the card over the header first.
 */
function useCardRoom(cardKey: string) {
  const scroller = useRef<HTMLDivElement>(null);
  const measure = useCallback(() => {
    const element = scroller.current;
    const box = element?.closest("[data-composer-box]");
    const header = element?.closest("[data-testid=chat-view], [data-testid=room-view]")?.querySelector(":scope > header");
    const content = element?.firstElementChild;
    if (!element || !box || !header || !(content instanceof HTMLElement)) return;
    // The header's box ends in a fade under its pill: on a phone it is 18px, of which 8 stay as the gap.
    const top = header.getBoundingClientRect().bottom - (header.matches("[data-phone-header]") ? 10 : 0);
    const room = Math.max(CARD_MIN_PX, Math.floor(element.offsetHeight + box.getBoundingClientRect().top - top));
    element.style.setProperty("--dock-room", `${Math.min(CARD_MAX_PX, room)}px`);
    const tight = content.offsetHeight > room;
    element.toggleAttribute("data-tight", tight);
    element.style.maxHeight = tight ? `${room}px` : "";
    element.toggleAttribute("data-more", tight && element.scrollTop + element.clientHeight < element.scrollHeight - 1);
  }, []);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    measure();
    const view = element.closest("[data-testid=chat-view], [data-testid=room-view]");
    const observer = new ResizeObserver(measure);
    for (const watched of [view, view?.querySelector(":scope > header"), element.closest("[data-composer-box]"), element.firstElementChild]) if (watched) observer.observe(watched);
    return () => observer.disconnect();
  }, [cardKey, measure]);
  return { scroller, measure };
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

/** The banner as a card of its own: no overlap under the composer, all four corners round (`--radius-card`), no seam mask. */
const DETACHED = "[--chat-composer-attachment-overlap:0px] before:rounded-card before:mask-none";
/**
 * A question sits like a Bot's bubble (shell design §3): the bubble's tint in light, the surface in
 * dark with the group hairline, 12px in from the sides so its rows' fill lines up with the title.
 */
const BUBBLE =
  "px-1.5 [--composer-banner-padding-block:--spacing(2)] [--chat-composer-glass-surface:var(--bot-bubble)] [--chat-composer-outline:var(--group-border)] dark:[--chat-composer-glass-surface:var(--surface)]";

/**
 * The one docked card's frame: T3's attached banner (as its composer's question drawer, ChatComposer
 * `ComposerBanner.Attachment > Root`), neutral as T3's drawer. Keyed by the card,
 * so a new card in front rises in (opacity and translate: composited), once the chat is open (a
 * card there when it opens just appears). Reduced motion: the fade only.
 */
export function DockFrame(props: { readonly cardKey: string; readonly kind?: string | undefined; readonly children: ReactNode }) {
  const { scroller, measure } = useCardRoom(props.cardKey);
  return (
    // Detached from the composer (v0.7 §0): the whole card, its bottom edge too, sits above the
    // composer with a gap; T3's drawer tucks its last 17px under the composer, which hid the card's foot.
    <ComposerBanner.Attachment className="mb-2" data-chat-composer-collapsed-controls="true" data-composer-banner-drawer="true">
      <div
        className="relative z-10 transition-[opacity,translate] duration-(--duration-enter) ease-(--ease-out) in-data-[chat-ready]:starting:translate-y-(--motion-rise) in-data-[chat-ready]:starting:opacity-0 motion-reduce:transition-opacity"
        key={props.cardKey}
      >
        {/* T3's neutral drawer for every card: the amber is the approval's icon only (FLOW-WALK Polish 12). */}
        <ComposerBanner.Root className={cn(DETACHED, props.kind === "question" && BUBBLE)} density="comfortable" variant="default">
          {/* A box to scroll only while the card has too little room: at other times it clips nothing (a fold's glide, a focus ring). */}
          <div className="data-tight:overflow-y-auto data-tight:overscroll-contain data-more:mask-b-from-[calc(100%-1.5rem)]" data-testid="dock-card-room" onScroll={measure} ref={scroller}>
            <div>{props.children}</div>
          </div>
        </ComposerBanner.Root>
      </div>
    </ComposerBanner.Attachment>
  );
}

const NO_ANSWERS: ReadonlySet<string> = new Set();

/**
 * How long a failed Allow once or Deny waits for the server to say the card closed before it calls
 * the answer lost: another tab (or a rule) that answered first closes the card a moment before or
 * after this page's answer is refused, and the refusal is no reason to say "Try again".
 */
export const ANSWERED_ELSEWHERE_WAIT_MS = 1500;

/** The request a docked card answers, for a remembered press (connection/pressedAnswers.ts). */
export function requestIdOf(row: DockedRow): string | null {
  return row.kind === "approval" || row.kind === "draft" ? row.approval.requestId : row.kind === "question" ? row.request.requestId : null;
}

/** What a docked card asks, as the person saw it: a press is only ever said again on a card that asks exactly this. */
export function askedOf(row: DockedRow): string {
  if (row.kind === "approval") return fingerprint([row.kind, row.title, row.detail, row.request]);
  if (row.kind === "draft") return fingerprint([row.kind, row.draft, row.request]);
  if (row.kind === "question") return fingerprint([row.kind, row.request.questions]);
  return fingerprint([row.kind, row.key]);
}

/** The card's own label for a decision ("Allow once", "Not now"; a draft's Send or Discard), as pressed. */
function choiceOf(row: DockedRow | undefined, decision: string): string | null {
  if (row?.kind === "draft") return decision === "accept" ? "Send" : decision === "decline" ? "Discard" : null;
  return row?.kind === "approval" ? (row.actions.find((action) => action.decision === decision)?.label ?? null) : null;
}

/** On a card whose answer never left this browser (a press remembered from a page that went away): what was pressed, and what to do. */
export function lostPressNote(press: Pick<Press, "choice" | "edited" | "waited">): string {
  if (press.waited === true) return `You pressed ${press.choice ?? "Allow once"}, but this page closed while it waited for a command to finish, so nothing was allowed. Press it again.`;
  if (press.edited) return `You pressed ${press.choice ?? "Send"} with your edit, but it didn't reach your computer, and the edit wasn't kept. Edit it again, then send.`;
  if (press.choice === null) return "Your answer didn't reach your computer. Answer it again.";
  return `You pressed ${press.choice}, but it didn't reach your computer. Press it again.`;
}

/**
 * Allow once, Deny or Send leave the dock on the press (MOTION-REVIEW F7: the card used to sit
 * unchanged for the server's round trip): the answer goes on behind the leaving card, and a failure
 * brings the card back, said once in a toast in plain words (adversary O4: never the transport's
 * own text, and not again on the card: its caller gets "", a failure that shows nothing). The
 * answered request ids, until the server closes them.
 *
 * The answer goes over the app's socket, which nothing keeps alive past the page: a tab that closes
 * or a phone that sleeps right after the press can lose it. So every press is remembered first
 * (pressedAnswers.ts) and forgotten once the answer has left or failed here; one still remembered
 * on the next load is a lost press, said on its card (`lost`). Never sent again on its own.
 */
function useAnsweredOnPress(controller: DockController, rows: ReadonlyArray<DockedRow>, environmentId: string) {
  const [answered, setAnswered] = useState(NO_ANSWERS);
  // Denied ones leave on the press whatever an Allow of them waits for, and a Deny that fails is said in a toast.
  const denied = useRef(new Set<string>());
  // Pressed on this page: its own press is in flight or settled here, never a lost one.
  const pressedHere = useRef(new Set<string>());
  const latestRows = useRef(rows);
  latestRows.current = rows;
  // Failed answers waiting to learn whether the card closed meanwhile (answered elsewhere first).
  const closing = useRef(new Set<() => void>());
  useEffect(() => {
    for (const check of [...closing.current]) check();
  }, [rows]);
  /** Resolves true once the request no longer waits here (the server closed it), false after the wait. */
  const closedMeanwhile = useCallback(
    (requestId: string) =>
      new Promise<boolean>((resolve) => {
        const open = () => latestRows.current.some((row) => requestIdOf(row) === requestId && (row.kind !== "approval" && row.kind !== "draft" ? true : row.approval.live));
        if (!open()) return resolve(true);
        const timer = setTimeout(() => {
          closing.current.delete(check);
          resolve(false);
        }, ANSWERED_ELSEWHERE_WAIT_MS);
        const check = () => {
          if (open()) return;
          clearTimeout(timer);
          closing.current.delete(check);
          resolve(true);
        };
        closing.current.add(check);
      }),
    [],
  );
  const { respond, respondEdited, answer, dismiss, alwaysAllow, held } = controller;
  const latestHeld = useRef(held);
  latestHeld.current = held;
  const remembered = useCallback(
    async (requestId: string, choice: (row: DockedRow | undefined) => string | null, edited: boolean, send: () => Promise<string | null>): Promise<string | null> => {
      const row = latestRows.current.find((candidate) => requestIdOf(candidate) === requestId);
      pressedHere.current.add(requestId);
      return row === undefined ? send() : sendRemembered({ environmentId, requestId, choice: choice(row), edited, what: askedOf(row), at: Date.now() }, send);
    },
    [environmentId],
  );
  const optimistic = useCallback(
    async (requestId: string, choice: (row: DockedRow | undefined) => string | null, edited: boolean, send: () => Promise<string | null>, deny = false): Promise<string | null> => {
      if (deny) denied.current.add(requestId);
      setAnswered((current) => new Set(current).add(requestId));
      const failure = await remembered(requestId, choice, edited, send);
      if (failure === null) return null;
      const back = () => {
        if (deny) denied.current.delete(requestId);
        setAnswered((current) => new Set([...current].filter((id) => id !== requestId)));
      };
      // Taken back, or the card itself says why nothing was allowed: no toast besides.
      if (failure === TAKEN_BACK || (!deny && latestHeld.current.of(requestId) !== null)) {
        back();
        return "";
      }
      // Another tab or a rule answered first: the card is closed, so there is nothing to try again.
      if (await closedMeanwhile(requestId)) {
        toast({ title: ANSWERED_ELSEWHERE_FIRST, description: "The chat shows what was decided." });
        return "";
      }
      back();
      toast({ type: "error", title: "Couldn't send your answer. Try again." });
      return "";
    },
    [remembered, closedMeanwhile],
  );
  const handlers = useMemo(
    () => ({
      respond: (...args: Parameters<ChatController["respond"]>) => optimistic(args[0], (row) => choiceOf(row, args[1]), false, () => respond(...args), args[1] === "decline"),
      respondEdited: (...args: Parameters<ChatController["respondEdited"]>) => optimistic(args[0], (row) => choiceOf(row, "accept"), true, () => respondEdited(...args)),
      answer: (...args: Parameters<ChatController["answer"]>) => remembered(args[0], () => null, false, () => answer(...args)),
      dismiss: (...args: Parameters<ChatController["dismiss"]>) => remembered(args[0], () => "Not now", false, () => dismiss(...args)),
      // Its card stays while it is sent: what holds it up, or why nothing was allowed, is said there.
      alwaysAllow: async (...args: Parameters<ChatController["alwaysAllow"]>) => {
        const failure = await remembered(args[0], () => "Always allow", false, () => alwaysAllow(...args));
        return failure === TAKEN_BACK || latestHeld.current.of(args[0]) !== null ? "" : failure;
      },
    }),
    [optimistic, remembered, respond, respondEdited, answer, dismiss, alwaysAllow],
  );
  // A press that waits for a command to end is lost with its page: the next load says that, not that it never arrived.
  useEffect(() => {
    for (const row of rows) if (row.kind === "approval" && held.waits(row.approval.requestId)) pressWaits(environmentId, row.approval.requestId);
  }, [rows, held, environmentId]);
  const waiting = useMemo(() => new Set(rows.flatMap((row) => (row.kind === "approval" || row.kind === "draft" ? [row.approval.requestId] : []))), [rows]);
  // The server closed them: forgotten (a request id never comes back).
  useEffect(() => {
    if ([...answered].some((id) => !waiting.has(id))) setAnswered((current) => new Set([...current].filter((id) => waiting.has(id))));
  }, [answered, waiting]);
  const shown = useMemo(() => (answered.size === 0 ? rows : rows.filter((row) => !((row.kind === "approval" || row.kind === "draft") && answered.has(row.approval.requestId) && (denied.current.has(row.approval.requestId) || held.of(row.approval.requestId) === null)))), [rows, answered, held]);
  /** A lost press on this card, or null: another page's, on a request that still asks what it asked then. */
  const lost = useCallback(
    (row: DockedRow): Press | null => {
      const requestId = requestIdOf(row);
      return requestId === null || pressedHere.current.has(requestId) ? null : lostPress(environmentId, requestId, askedOf(row));
    },
    [environmentId],
  );
  return { shown, lost, ...handlers };
}

/** What the dock reads of the chat's controller (a dev page's stand-in gives exactly this). */
export type DockController = RowController & Pick<ChatController, "chat" | "fullFetch" | "ruleOffers" | "dropEdit" | "held">;

export function DecisionDock(props: {
  readonly rows: ReadonlyArray<DockedRow>;
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly bot: BotIdentity;
  readonly controller: DockController;
  readonly actions: FeedActions;
  readonly drafts: DraftDestinationContext | null;
  readonly phone: boolean;
  /** One quiet line above the cards ("Sent. It reads this after you answer."), or null. */
  readonly note?: string | null;
  /** The note's test id (default `dock-sent-note`). */
  readonly noteTestId?: string | undefined;
}) {
  const { controller } = props;
  const { shown: rows, lost, respond, respondEdited, answer, dismiss, alwaysAllow } = useAnsweredOnPress(controller, props.rows, props.environmentId);
  const root = useRef<HTMLDivElement>(null);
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
  const { answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, undoFresh, fullFetch, ruleOffers, dropEdit, held: heldNow } = controller;
  const handlers: RowController = useMemo(
    () => ({ respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, alwaysAllow, undoFresh }),
    [respond, respondEdited, answer, dismiss, answerSecret, toggleRun, loadWork, retryLocal, discardLocal, retryFullInput, stop, alwaysAllow, undoFresh],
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
  // A question that came while you watch took the focus as it mounted, and its settle (inert) took
  // it away again, to the page: once it settles it takes it back, so its letters and Enter work as
  // after a reload (QA b-06). Not if the focus went anywhere else meanwhile.
  const settled = useRef<string | null>(null);
  useEffect(() => {
    const was = settled.current;
    settled.current = settling;
    if (settling !== null || was === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active !== root.current) return;
    const card = [...(root.current?.querySelectorAll<HTMLElement>("[data-dock-item=question]") ?? [])].find((item) => item.dataset.rowKey === was);
    card?.querySelector<HTMLElement>("[data-testid=question-option]")?.focus({ preventScroll: true });
  }, [settling]);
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
          <fieldset className="m-0 min-w-0 border-0 p-0" data-settling={settlingNow || undefined} inert={settlingNow}>
            <DockedCard value>
              <BatchApproval
                app={look.app}
                batchKey={batch.key}
                icon={look.icon}
                items={batchItemViews(batch, { drafts: props.drafts, botFolder, leadsTo: (requestId) => heldNow.place(requestId, ruleOffers.get(requestId)?.leadsTo) })}
                memoryScope={memoryScope}
                onAllowAll={(included) => void batches.answer(batch, included)}
                onDenyAll={() => void batches.answer(batch, null)}
                onDone={() => batches.dismiss(batch.key)}
                phase={held?.phase ?? { kind: "waiting" }}
                position={{ index: arrival(entry), count: ordered.length }}
                held={held?.phase.kind === "running" ? heldNow.of(batch.rows.find((row) => held.phase.kind === "running" && row.key === held.phase.current)?.approval.requestId ?? "") : null}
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
        held={row.kind === "approval" ? heldNow : undefined}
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
        {/* An inert fieldset takes no tap or key for the whole card at once, whatever its kind, and looks the same. */}
        <fieldset className="m-0 min-w-0 border-0 p-0" data-settling={settling === row.key || undefined} inert={settling === row.key}>
          <DockedCard value>{TALL.has(row.kind) && row.kind !== "question" ? <ComposerBanner.Scroll chainVerticalScroll className="max-h-[calc(var(--dock-room,24rem)-0.625rem)]">{view}</ComposerBanner.Scroll> : view}</DockedCard>
        </fieldset>
      </div>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordered, props.actions, props.bot, props.drafts, props.environmentId, handlers, fullFetch, ruleOffers, heldNow, settling, batches.answer, batches.dismiss, memoryScope, botFolder]);
  // The rest, in words, from the one after the front in the order they came, round to the first:
  // "Show" brings it forward (and it settles, as any new front card), so each card is reached in turn.
  const rest = ordered.length < 2 ? [] : (() => {
    const at = entries.indexOf(ordered[0]!);
    return [...entries.slice(at + 1), ...entries.slice(0, at)];
  })();
  const next = rest[0];
  const also = alsoWaitingText(rest.map(labelOf));
  const present = ordered.length > 0;
  // The front card's lost press (pressed on a page that went away before the answer left), said above it.
  const frontRow = ordered[0]?.kind === "single" ? ordered[0].row : null;
  const lostHere = frontRow === null ? null : lost(frontRow);
  const lostEdit = lostHere?.edited === true && frontRow !== null && (frontRow.kind === "draft" || frontRow.kind === "approval") ? (frontRow.editable ?? null) : null;
  // Its edit may still be held by the launcher for this exact call: withdrawn, so the next Send goes as the card shows it.
  const editsDropped = useRef(new Set<string>());
  useEffect(() => {
    if (lostEdit === null || lostHere === null || editsDropped.current.has(lostHere.requestId)) return;
    editsDropped.current.add(lostHere.requestId);
    dropEdit({ tool: lostEdit.tool, input: lostEdit.input });
  }, [lostEdit, lostHere, dropEdit]);
  const leaving = useDockExit(present);
  const carry = useDockFocusCarry(root, present, frontKey);
  // A card that left (answered here, or closed by the server) tells the feed a reply is on its way,
  // so it holds the room the card leaves; any other change in size (folding a card) just glides.
  const shownKeys = useRef<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => {
    const keys = new Set(entries.map((entry) => entry.key));
    if ([...shownKeys.current].some((key) => !keys.has(key))) window.dispatchEvent(new Event(DOCK_LEFT_EVENT));
    shownKeys.current = keys;
  }, [entries]);
  if (!present) return leaving.last === null ? null : <div {...dockLeaving("decision-dock-leaving")}>{leaving.last}</div>;
  const body = (
    <>
      <span aria-live="polite" className="sr-only" data-testid="dock-announcement">
        {announcement}
      </span>
      {props.note ? (
        <p className="mb-1.5 px-3 text-xs text-muted-foreground max-md:text-13" data-testid={props.noteTestId ?? "dock-sent-note"} role="status">
          {props.note}
        </p>
      ) : null}
      {lostHere !== null ? (
        <p className="mb-1.5 px-3 text-xs text-foreground max-md:text-13" data-testid="dock-not-sent" role="status">
          {lostPressNote(lostHere)}
        </p>
      ) : null}
      {next !== undefined && also !== null ? <DockAlsoWaiting next={labelOf(next)} onShow={() => setFront(next.key)} text={also} /> : null}
      <DockFrame cardKey={`${props.threadId}:${ordered[0]!.key}`} kind={"row" in ordered[0]! ? ordered[0]!.row.kind : undefined}>
        {card}
      </DockFrame>
    </>
  );
  leaving.keep(body);
  return (
    <div
      // A key a card doesn't take (not one of its letters, not in a field) is the start of a message:
      // the composer gets it, so nothing typed while a card holds the focus is lost (QA Q-10).
      onKeyDown={(event) => forwardTyping(event, root.current)}
      onBlur={carry.onBlur}
      onFocus={carry.onFocus}
      // Cards, as "1 of N" counts them (a batch is one decision; review WP4 r1); `data-count` stays the rows.
      aria-label={ordered.length === 1 ? "Waiting on you" : `${ordered.length} decisions waiting on you`}
      // One entrance: the card frame rises in (DockFrame), the dock around it doesn't. Focusable by
      // script only: the focus a card took with it when it left comes here (useDockFocusCarry).
      className="relative rounded-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
      tabIndex={-1}
      data-cards={ordered.length}
      data-count={rows.length}
      data-testid="decision-dock"
      ref={root}
      role="region"
    >
      {body}
    </div>
  );
}

/**
 * The focus was in the dock (a card's button, from the keyboard or a tap) and the card took it
 * with it: answered, it left, or the card that came to the front can't hold it while it settles
 * (inert). It never drops to the page, where the next Tab starts again at the top of the sidebar
 * and a screen reader is left on nothing: it goes to the dock itself while a card waits
 * (never one of the card's buttons: a second Enter must not answer a card unseen; the next Tab
 * reaches its buttons), and to the composer when none is left. Focus put anywhere else stays.
 */
export function useDockFocusCarry(root: React.RefObject<HTMLElement | null>, present: boolean, frontKey: string | null) {
  const held = useRef(false);
  const composer = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    if (!held.current) return;
    const active = document.activeElement;
    // A focused button the dock unmounted leaves the page focused; one it turned inert (the leaving copy) keeps it until the browser notices.
    if (active !== null && active !== document.body && active.closest("[inert]") === null) return;
    const dock = root.current;
    if (present && dock !== null) dock.focus({ preventScroll: true });
    else {
      held.current = false;
      const field = composer.current;
      if (field?.isConnected && !field.disabled) field.focus({ preventScroll: true });
    }
  }, [present, frontKey, root]);
  const onFocus = useCallback(() => {
    held.current = true;
    // The composer the dock sits on, found while the dock is there to start from.
    let field: HTMLTextAreaElement | null = null;
    for (let node = root.current?.parentElement ?? null; node !== null && field === null; node = node.parentElement) field = node.querySelector<HTMLTextAreaElement>("[data-testid=composer-input]");
    composer.current = field;
  }, [root]);
  const onBlur = useCallback(
    (event: React.FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Node && root.current?.contains(next)) return;
      if (next !== null) {
        held.current = false;
        return;
      }
      // To the page: a press outside lets go (what had the focus is still there); a card that left took it.
      const left = event.target as HTMLElement;
      window.requestAnimationFrame(() => {
        if (left.isConnected && left.closest("[inert]") === null && document.activeElement === document.body) held.current = false;
      });
    },
    [root],
  );
  return { onFocus, onBlur };
}

/** A printable key typed on a card's button goes to the composer under the dock (focus moves before the key lands). */
export function forwardTyping(event: React.KeyboardEvent, dock: HTMLElement | null): void {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1 || event.nativeEvent.isComposing) return;
  const target = event.target as HTMLElement;
  if (target.closest("input, textarea, [contenteditable=true]") !== null) return;
  // A space presses the focused button, as a click would.
  if (event.key === " " && target.closest("button") !== null) return;
  // The composer the dock sits on: the nearest one around it.
  let field: HTMLTextAreaElement | null = null;
  for (let node = dock?.parentElement ?? null; node !== null && field === null; node = node.parentElement) field = node.querySelector<HTMLTextAreaElement>("[data-testid=composer-input]");
  if (field === null || field.disabled || field.readOnly) return;
  field.focus({ preventScroll: true });
}

/**
 * The dock leaves on the tokens (v0.7 §0 motion): what it last showed stays, inert, while it fades
 * and drops a little, faster than it came (--duration-exit; reduced motion: the fade only). Then it
 * unmounts, so the next card rises in again. `keep` what the dock shows while present.
 */
export function useDockExit(present: boolean): { readonly last: ReactNode; readonly keep: (body: ReactNode) => void } {
  // `keep` runs while rendering; only a body that reached the screen becomes the leaving copy (a
  // render React set aside, a card that came and went inside it, is never shown on its way out).
  const rendered = useRef<ReactNode>(null);
  const last = useRef<ReactNode>(null);
  const [, setLeft] = useState(0);
  useLayoutEffect(() => {
    if (present) last.current = rendered.current;
  });
  useLayoutEffect(() => {
    if (present || last.current === null) return;
    const timer = window.setTimeout(() => {
      last.current = null;
      setLeft((count) => count + 1);
    }, readCssDuration("--duration-exit", 150));
    return () => window.clearTimeout(timer);
  }, [present]);
  return {
    last: present ? null : last.current,
    keep: (body) => {
      rendered.current = body;
    },
  };
}

/**
 * The leaving copy's root: spread on the dock's own root `div` (the same element in the same
 * place), so its opacity transitions from the shown card. It steps out of the layout at once
 * (choreography: what leaves stops taking space): no height, its content hanging upward from the
 * composer's top edge, so the composer box shrinks in this commit and the transcript glides down
 * (Feed) while it fades.
 */
export function dockLeaving(testId: string) {
  const reduce = prefersReducedMotion();
  return {
    "aria-hidden": true,
    className: "pointer-events-none relative flex h-0 flex-col justify-end *:shrink-0",
    "data-testid": testId,
    inert: true,
    style: { ...dockExit, ...(reduce ? {} : { translate: "0 var(--motion-rise)" }) },
  } as const;
}

/** The dock's exit: opacity (and, with motion, a small drop), on --duration-exit and --ease-out. */
const dockExit: React.CSSProperties = {
  opacity: 0,
  transitionProperty: "opacity, translate",
  transitionDuration: "var(--duration-exit)",
  transitionTimingFunction: "var(--ease-out)",
};
