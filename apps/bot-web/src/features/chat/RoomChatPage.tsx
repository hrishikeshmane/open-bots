/**
 * `/rooms/:slug`: a group chat (rooms phase 1, docs/hld/handoffs-rooms.md R10), drawn as a Bot's
 * chat is (ChatView, Feed): the DM's header with the members' faces in its pill (features/rooms/
 * RoomHeader), the DM's column and bubbles, the DM's composer. Your messages on the right; each
 * member's reply in the DM's soft bubble with its name above the first of a run (Grok) and the
 * members it names as face chips (PeerMarkdown's safe subset: never a link); the room's events as
 * chips; the DM's working row for the member at work; the members' cards docked above the
 * composer (RoomDock: from each seat's chat, Allow once and Deny only, every seat run is
 * handoff-class, R6). Members, budget and Delete live in the room's panel and settings. Everything
 * shown comes from the launcher's room log (its author is the seat the room host read); nothing is
 * read from a message's text.
 */
import { useAtomValue } from "@effect/atom-react";
import { createBotFeedDeriver, quotedMessageKey, replyBlocks, splitQuote, UNREAD_KEY, unreadIndex, unreadSpan, type UnreadSpan } from "@open-bots/bot-kit/chat";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { ChatCard, ChatCardBody, ChatCardButton, ChatCardFooter, ChatCardHeader } from "@open-bots/bot-ui/chat/ChatCard";
import { DayCaption, EventChip, PendingRow } from "@open-bots/bot-ui/chat/FeedRows";
import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import type { PeerMention } from "@open-bots/bot-ui/markdown/PeerMarkdown";
import { toast } from "~/lib/toast";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId, ThreadId } from "@open-bots/t3-adapter";
import { Link, useNavigate } from "@tanstack/react-router";
import { GaugeIcon, UsersIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useIsPhoneCredential } from "../../connection/control";
import { useActiveEnvironment } from "../../connection/hooks";
import { botName, useBotDirectory } from "../../lib/bots";
import { runCommand } from "../../lib/commands";
import { scrollToMessage } from "../../lib/cards";
import { postToRoom, refreshRoom, resumeRoom, roomMessageId, shortTokens, stopRoom, useRoom, useRooms, type RoomLine, type RoomMemberView, type RoomView } from "../../lib/rooms";
import { useDayTick } from "../../lib/dayTick";
import { PHONE_TAP } from "../connection/ui";
import { RoomFaces } from "../rooms/RoomFaces";
import { pauseLineInCard, roomFeedLayout } from "../rooms/roomFeed";
import { animateRoomRow, enteringKeys, type RoomRowKind } from "../rooms/roomMotion";
import { RoomHeader } from "../rooms/RoomHeader";
import { roomFaces, useMemberIdentities } from "../rooms/RoomPanel";
import { roomRowView } from "../rooms/roomRow";
import { newestLineAt, readRoomSeen, roomUnreadEntry, writeRoomSeen } from "../rooms/roomSeen";
import { Composer, type ComposerHandle } from "./Composer";
import { roveMessages, seatRovingRow } from "./messageRoving";
import { MessageActionsProvider, type MessageActions } from "./MessageRows";
import { typingSwapMs } from "./PendingRow";
import { RoomBotMessage, RoomOwnerMessage } from "./RoomMessages";
import { RoomDock, type RoomDecision, type SeatCardRow } from "./RoomDock";
import { useHeldCards } from "./heldCards";
import { roomSendLine, roomWaitLine } from "./roomSendLine";
import { readRowMotion } from "./rowMotion";
import { UnreadLine } from "./UnreadLine";
import { useOpenAtLine } from "./useUnreadLine";
import { useFeedWindow } from "./useFeedWindow";
import { identityOf, type ChatIdentity } from "./useBot";
import { useRoomMessageLink } from "./roomMessageLink";

/** The "New" line keeps its content: the group chat opens at it (useOpenAtLine), however far up it is (useFeedWindow draws far rows as spacers). */
const UNREAD_KEEP: ReadonlyArray<string> = [UNREAD_KEY];

const FALLBACK: ChatIdentity = { name: "", shape: null, color: null, description: null };

/**
 * What an event line looks like as a chip. `null`: shown as nothing: a pass, and a message sent to a
 * seat from outside the room (the launcher counts it; nothing of it is the room's to show).
 */
function eventChip(line: RoomLine): { readonly icon: Parameters<typeof EventChip>[0]["icon"]; readonly tone: "default" | "warn" | "ok" | "fail" } | null {
  switch (line.event?.code) {
    case "passed":
    case "outside":
      return null;
    case "failed":
      return { icon: "fail", tone: "fail" };
    case "timeout":
    case "refused":
    case "skipped":
    case "members":
      return { icon: "notice", tone: "warn" };
    case "rounds":
      // The normal two-round limit: no warning.
      return { icon: "info", tone: "default" };
    case "stopped":
    case "not-sent":
      return { icon: "stopped", tone: "default" };
    case "budget":
      return { icon: "limit", tone: "warn" };
    case "resumed":
      return { icon: "ok", tone: "ok" };
    default:
      return { icon: "info", tone: "default" };
  }
}

/**
 * Reads a member's seat chat for the cards that wait on you (its pending approvals and questions)
 * and hands them up to the room's dock, each with what answers it. Renders nothing.
 */
function SeatWatcher(props: { readonly environmentId: EnvironmentId; readonly member: RoomMemberView; readonly roomName: string; readonly bot: ChatIdentity; readonly onDecisions: (slug: string, decisions: ReadonlyArray<RoomDecision>) => void }) {
  const threadId = props.member.threadId as ThreadId;
  const environmentId = props.environmentId;
  const chat = useAtomValue(t3.thread.chatAtom(environmentId, threadId));
  const derive = useMemo(() => createBotFeedDeriver(), []);
  const rows = useMemo(() => {
    if (chat === null) return [];
    const feed = derive(chat, {
      expandedRunIds: new Set(),
      now: Date.now(),
      handoffs: { delivered: new Map(), origin: () => "room", nameOf: (id) => id, answers: new Map(), roomName: props.roomName },
    });
    return feed.filter((row): row is SeatCardRow => (row.kind === "approval" && row.ended === null && row.approval.live) || (row.kind === "question" && row.answerable && row.request.live));
  }, [chat, derive, props.roomName]);
  const held = useHeldCards(environmentId, threadId);
  const { onDecisions } = props;
  const { name, shape, color, description } = props.bot;
  const slug = props.member.slug;
  const decisions = useMemo(
    (): ReadonlyArray<RoomDecision> =>
      rows.map((row) => ({
        slug,
        bot: { name, shape, color, description },
        row,
        respond: async (decision) => {
          if (row.kind !== "approval") return null;
          // Never "Allow this session" in a room: the card offers Allow once and Deny only, and the adapter refuses the rest (attended: false).
          const result = await runCommand(t3.thread.respondToApproval, { environmentId, threadId, requestId: row.approval.requestId, decision, toolName: row.toolName, connector: row.connector, attended: false });
          // Not sent, and the card says why: not said twice.
          return result.ok || held.of(row.approval.requestId) !== null ? null : result.error;
        },
        answer: async (answers) => {
          if (row.kind !== "question") return null;
          const result = await runCommand(t3.thread.answerQuestion, { environmentId, threadId, requestId: row.request.requestId, answers });
          return result.ok ? null : result.error;
        },
        held: row.kind === "approval" ? held.of(row.approval.requestId) : null,
        place: row.kind === "approval" ? held.place(row.approval.requestId) : null,
      })),
    [rows, slug, name, shape, color, description, environmentId, threadId, held],
  );
  useEffect(() => onDecisions(slug, decisions), [onDecisions, slug, decisions]);
  useEffect(() => () => onDecisions(slug, []), [onDecisions, slug]);
  return null;
}

/** The card a budget pause leaves in the feed: raise it in the room's settings (the computer's), or keep it paused. */
function BudgetCard(props: { readonly room: RoomView }) {
  const phone = useIsPhoneCredential();
  const navigate = useNavigate();
  return (
    <ChatCard data-testid="room-budget-card">
      <ChatCardHeader icon={<GaugeIcon />} subtitle={`${shortTokens(props.room.budget.spent)} used. The budget is ${shortTokens(props.room.budget.limit)}.`} title={`${props.room.name} used its budget for today`} />
      <ChatCardBody>
        <p className="text-13 text-muted-foreground max-md:text-15">Nothing more runs here today unless you raise it. It starts again tomorrow either way.</p>
      </ChatCardBody>
      <ChatCardFooter>
        {phone ? (
          <span className="text-xs text-muted-foreground">Raise it on your computer.</span>
        ) : (
          <ChatCardButton data-testid="room-raise" onClick={() => void navigate({ to: "/rooms/$slug/settings", params: { slug: props.room.slug }, search: { section: "usage" } })} tone="primary">
            Raise the budget
          </ChatCardButton>
        )}
        <span className="text-xs text-muted-foreground">Or leave it paused.</span>
      </ChatCardFooter>
    </ChatCard>
  );
}

/** The card a usage pause leaves (security review M3): what it spent can't be read, so nothing more runs until Resume. */
function UsageCard(props: { readonly room: RoomView }) {
  return (
    <ChatCard data-testid="room-usage-card">
      <ChatCardHeader icon={<GaugeIcon />} title="This group chat paused" />
      <ChatCardBody>
        <p className="text-13 text-muted-foreground max-md:text-15">It couldn't count what the last reply used. Resume to go on.</p>
      </ChatCardBody>
      <ChatCardFooter>
        <ChatCardButton data-testid="room-usage-resume" onClick={() => void resumeRoom(props.room.slug).then((result) => (result.ok ? undefined : toast({ type: "error", title: result.error })))} tone="primary">
          Resume
        </ChatCardButton>
      </ChatCardFooter>
    </ChatCard>
  );
}

/** What queued messages wait for in a paused room (its way out); otherwise the reply at work. */
const QUEUE_WAITS_FOR: Partial<Record<NonNullable<RoomView["pausedReason"]>, string>> = { budget: "you raise the budget", usage: "you resume", members: "you add a Bot" };

/** The room's queued messages in a quiet frame of their own: above the composer, or under a waiting card (never inside its frame, QA v0.5). The newest three, one line each. */
function RoomQueue(props: { readonly texts: ReadonlyArray<string>; readonly room: RoomView }) {
  const shown = props.texts.slice(-3);
  const more = props.texts.length - shown.length;
  const waitsFor = (props.room.state === "paused" && props.room.pausedReason !== null ? QUEUE_WAITS_FOR[props.room.pausedReason] : undefined) ?? "this reply ends";
  return (
    <div className="grid gap-1 rounded-2xl border border-border-soft bg-surface px-3 py-2 text-13 shadow-float max-md:text-14" data-testid="room-queued">
      <p className="text-xs text-muted-foreground max-md:text-13">
        {props.texts.length === 1 ? "1 message waits" : `${props.texts.length} messages wait`} until {waitsFor}.
      </p>
      {more > 0 ? <p className="text-xs text-faint">+{more} more</p> : null}
      {shown.map((text, index) => (
        <p className="truncate text-foreground" data-testid="room-queued-message" dir="auto" key={index}>
          {text}
        </p>
      ))}
    </div>
  );
}

/** A message you sent that the room's log doesn't have yet: shown at once (the DM's own bubble does), in the feed or, behind a member at work, in the queue. */
interface Outgoing {
  readonly line: RoomLine;
  readonly queued: boolean;
}

const outgoingLine = (id: string, text: string): RoomLine => ({ id, kind: "owner", author: { kind: "owner" }, createdAt: new Date().toISOString(), text, mentions: [], rootId: id, round: 0, parentId: null, handoff: null, event: null });

/** Whether a line draws anything in the feed (a handoff without its record, a pass: nothing). */
const linePaints = (line: RoomLine): boolean => line.kind === "owner" || (line.kind === "reply" && line.author.kind === "bot") || (line.kind === "handoff" && line.handoff !== null && line.handoff !== undefined) || eventChip(line) !== null;

const rowKind = (line: RoomLine): RoomRowKind => (line.kind === "owner" ? "owner" : line.kind === "reply" ? "reply" : "event");

/** A Reply: what it quotes (above the composer), and the member's line it answers (null: your own). */
interface RoomQuote {
  readonly text: string;
  readonly author: string;
  readonly lineId: string;
  readonly slug: string | null;
}

/** The composer's text as it is typed, outside React state: the line under the composer reads it, the page doesn't re-render per key. */
function draftStore() {
  let text = "";
  const listeners = new Set<() => void>();
  return {
    set: (next: string) => {
      if (next === text) return;
      text = next;
      for (const listener of listeners) listener();
    },
    read: () => text,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Under the composer: who a message goes to and what today comes to with it (roomSendLine), or what it waits for. One quiet line. */
function SendLine(props: { readonly room: RoomView; readonly draft: ReturnType<typeof draftStore>; readonly replyTo: string | null; readonly workingName: string | null; readonly nameOf: (slug: string) => string }) {
  const text = useSyncExternalStore(props.draft.subscribe, props.draft.read, props.draft.read);
  const line = props.workingName !== null ? roomWaitLine(props.room, props.workingName) : roomSendLine(props.room, text, { replyTo: props.replyTo, nameOf: props.nameOf });
  return (
    <p className="mt-2 px-3 text-center text-xs leading-4 text-balance [overflow-wrap:anywhere] text-muted-foreground tabular-nums" data-testid="room-send-line">
      {line}
    </p>
  );
}

/**
 * One page per group chat: the shell keeps a hosted page mounted from one room to the next, and
 * the composer's draft, quote and reply are that room's (as a Bot's ChatView is keyed by its chat).
 */
export function RoomChatPage(props: { readonly slug: string }) {
  return <RoomChat key={props.slug} slug={props.slug} />;
}

function RoomChat(props: { readonly slug: string }) {
  const { slug } = props;
  const page = useRoom(slug);
  // The header and the composer draw at once from the list's read; the feed's lines follow.
  const listed = useRooms().rooms.find((candidate) => candidate.slug === slug) ?? null;
  const room = page.room ?? listed;
  const environmentId = (useActiveEnvironment()?.environmentId ?? null) as EnvironmentId | null;
  const shell = useShell();
  const phone = shell.mode === "phone";
  const directory = useBotDirectory();
  const faces = useMemberIdentities(room);
  // The members a reply names as chips (itself too: "Here's my take as @LevelCheck").
  const mentions = useMemo(
    (): ReadonlyArray<PeerMention> =>
      (room?.members ?? []).map((member) => {
        const face = faces.get(member.slug) ?? FALLBACK;
        return { slug: member.slug, name: face.name || member.name, mentionName: member.mentionName, color: face.color, shape: face.shape };
      }),
    [room?.members, faces],
  );
  const composer = useRef<ComposerHandle>(null);
  const [draft] = useState(draftStore);
  const feed = useRef<HTMLDivElement>(null);
  const [quote, setQuote] = useState<RoomQuote | null>(null);
  const quoteRef = useRef<RoomQuote | null>(null);
  quoteRef.current = quote;
  // The cards each member's seat waits on (the dock shows them; their "Working" row gives way to them).
  const [seatCards, setSeatCards] = useState<ReadonlyMap<string, ReadonlyArray<RoomDecision>>>(new Map());
  const onDecisions = useCallback((member: string, decisions: ReadonlyArray<RoomDecision>) => {
    setSeatCards((current) => {
      if ((current.get(member) ?? []).length === 0 && decisions.length === 0) return current;
      const next = new Map(current);
      next.set(member, decisions);
      return next;
    });
  }, []);
  const decisions = useMemo(() => (room?.members ?? []).flatMap((member) => seatCards.get(member.slug) ?? []), [room?.members, seatCards]);
  // The feed leaves room for the composer and its dock (the chat's way: measured, not guessed).
  const composerBox = useRef<HTMLDivElement>(null);
  const [composerHeight, setComposerHeight] = useState(phone ? 56 : 46);
  const hasRoom = room !== null;
  useEffect(() => {
    const element = composerBox.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setComposerHeight(Math.round(entry.contentRect.height));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasRoom]);
  // A pause is said once, in its card: its own chip gives way to the card (only this pause's: earlier ones stay in the history).
  const pauseCard = room?.state === "paused" && (room.pausedReason === "budget" || room.pausedReason === "usage") ? room.pausedReason : null;
  const pauseLine = useMemo(() => pauseLineInCard(page.lines, pauseCard), [page.lines, pauseCard]);
  // The owner's queued messages wait under the card (RoomQueue), not in the feed above it.
  const queuedIds = useMemo(() => new Set<string>(room?.queued ?? []), [room?.queued]);
  // What you sent, until the log has it (then the same key carries on: nothing enters twice).
  const [outgoing, setOutgoing] = useState<ReadonlyArray<Outgoing>>([]);
  const logged = useMemo(() => new Set(page.lines.map((line) => line.id)), [page.lines]);
  const pendingOut = useMemo(() => outgoing.filter((entry) => !logged.has(entry.line.id)), [outgoing, logged]);
  if (pendingOut.length !== outgoing.length) setOutgoing(pendingOut);
  const shown = useMemo(
    () => [
      ...page.lines.filter((line) => (line.kind === "owner" ? !queuedIds.has(line.id) : line.kind !== "event" || (eventChip(line) !== null && line.id !== pauseLine))),
      ...pendingOut.filter((entry) => !entry.queued).map((entry) => entry.line),
    ],
    [page.lines, pauseLine, queuedIds, pendingOut],
  );
  const sendingIds = useMemo(() => new Set(pendingOut.map((entry) => entry.line.id)), [pendingOut]);
  // Your messages a Stop dropped before any Bot read them (named on the stop's line).
  const droppedIds = useMemo(() => new Set(page.lines.flatMap((line) => (line.kind === "event" && line.event?.code === "stopped" ? (line.event.dropped ?? []) : []))), [page.lines]);
  // The DM's rhythm and time captions (bot-kit feed): 20px between blocks, 4px within a run.
  // Derived again just after local midnight, so "Today" turns "Yesterday" without a reload.
  const dayTick = useDayTick();
  const layout = useMemo(() => roomFeedLayout(shown, Date.now()), [shown, dayTick]);
  // The feed's rows: the lines that draw something, each with its place in `shown` (the layout's index).
  const lineRows = useMemo(() => shown.flatMap((line, index) => (linePaints(line) ? [{ key: line.id, line, index }] : [])), [shown]);
  // Where the lines since you last looked begin (this browser's last look: rooms/roomSeen.ts): read
  // as the room opens, the span fixed once the room's log has been read again on this open, so the
  // "New" line stays put for the visit (chat/useUnreadLine.ts has the rules).
  const [freshSlug, setFreshSlug] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const done = () => {
      if (current) setFreshSlug(slug);
    };
    void refreshRoom(slug).then(done, done);
    return () => {
      current = false;
    };
  }, [slug]);
  const fresh = freshSlug === slug && page.status === "ready" && page.room !== null;
  const seen = useRef<{ readonly slug: string; readonly since: string | null; span: UnreadSpan | null | undefined } | null>(null);
  if (seen.current === null || seen.current.slug !== slug) seen.current = { slug, since: readRoomSeen(slug), span: undefined };
  if (seen.current.span === undefined && fresh) seen.current.span = unreadSpan(lineRows.map((row) => roomUnreadEntry(row.line)), seen.current.since);
  const unreadSpanNow = seen.current.span ?? null;
  const unreadAt = useMemo(() => (unreadSpanNow === null ? null : unreadIndex(lineRows.map((row) => roomUnreadEntry(row.line)), unreadSpanNow)), [lineRows, unreadSpanNow]);
  const rows = useMemo(
    (): ReadonlyArray<{ readonly key: string; readonly line: RoomLine | null; readonly index: number }> => (unreadAt === null ? lineRows : [...lineRows.slice(0, unreadAt), { key: UNREAD_KEY, line: null, index: -1 }, ...lineRows.slice(unreadAt)]),
    [lineRows, unreadAt],
  );
  // You have looked at what is there while the room is open and on screen (the log's own times).
  const newestAt = fresh ? newestLineAt(page.lines) : null;
  useEffect(() => {
    if (newestAt === null) return;
    const look = () => {
      if (document.visibilityState === "visible") writeRoomSeen(slug, newestAt);
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [slug, newestAt]);

  // Stays at the newest line while it was there (a new reply, a member starting).
  const pinned = useRef(true);
  // A search hit's link (`#message=<id>`) opens the room at that message once its log is read again (roomMessageLink.ts).
  const shownIds = useMemo(() => new Set(shown.map((line) => line.id)), [shown]);
  const letGo = useCallback(() => void (pinned.current = false), []);
  useRoomMessageLink({ slug, ready: fresh, ids: shownIds, onJump: letGo });
  // A long group chat renders only the lines near the view, as a Bot's chat does (Feed.tsx, feedWindow.ts).
  const content = useRef<HTMLDivElement>(null);
  const view = useFeedWindow({ rows, scroller: feed, content, keep: UNREAD_KEEP, anchored: () => pinned.current });
  // A card of the member at work waits on you: the dock shows it instead of its "Working" row, and
  // the turn is held there (the composer's Stop stands down, as a Bot's chat does: ChatView `held`).
  const waitingOnYou = room?.working ? room.working.needsYou || (seatCards.get(room.working.slug) ?? []).length > 0 : false;
  const shownWorking = room?.working && !waitingOnYou ? room.working.slug : null;
  useLayoutEffect(() => {
    const element = feed.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [shown.length, shownWorking, composerHeight]);
  // Rows that fill or change height under the newest line (a line measured as the view reaches it): still at the newest.
  useEffect(() => {
    const root = content.current;
    const element = feed.current;
    if (root === null || element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [hasRoom]);
  // One message in the tab order, the arrow keys between them (messageRoving, as a Bot's chat).
  useLayoutEffect(() => {
    if (feed.current) seatRovingRow(feed.current);
  }, [shown, view.version]);

  // Rows that land while you watch from the bottom rise in, as a DM's do (../rooms/roomMotion).
  // The baseline is the first ready commit, so what is there when the room opens just appears.
  const rowKeys = useMemo(() => [...shown.map((line) => line.id), ...(shownWorking ? [`pending:${shownWorking}`] : [])], [shown, shownWorking]);
  const knownKeys = useRef<ReadonlySet<string> | null>(null);
  const feedReady = page.status === "ready";
  useLayoutEffect(() => {
    const previous = knownKeys.current;
    knownKeys.current = feedReady ? new Set(rowKeys) : null;
    const root = feed.current;
    const entering = enteringKeys(previous, rowKeys, pinned.current);
    if (root === null || entering.length === 0) return;
    const motion = readRowMotion(root);
    const kinds = new Map(shown.map((line) => [line.id, rowKind(line)]));
    for (const key of entering) {
      const node = root.querySelector<HTMLElement>(`[data-feed-line="${CSS.escape(key)}"]`);
      if (node) animateRoomRow(node, kinds.get(key) ?? "pending", motion);
    }
  }, [rowKeys, feedReady, shown]);

  const onSend = useCallback(
    async (text: string) => {
      if (room === null) return false;
      const id = roomMessageId();
      pinned.current = true;
      setOutgoing((current) => [...current, { line: outgoingLine(id, text), queued: room.working !== null }]);
      // A Reply to a member's message wakes only that Bot unless you mention others (the room host decides).
      const result = await postToRoom(room.slug, id, text, quoteRef.current?.slug ? quoteRef.current.lineId : null);
      if (!result.ok) {
        setOutgoing((current) => current.filter((entry) => entry.line.id !== id));
        toast({ type: "error", title: result.error });
        // The words come back to the field, before anything typed since (never over it).
        requestAnimationFrame(() => composer.current?.giveBack(text));
        return false;
      }
      for (const entry of result.value.unknown) toast({ title: entry.reason });
      return true;
    },
    [room],
  );
  // The chat's message actions (MessageRows): Reply instead of Quote; reactions kept under `room:<slug>`.
  const linesRef = useRef(page.lines);
  linesRef.current = page.lines;
  const messageActions = useMemo<MessageActions | null>(
    () =>
      room === null || environmentId === null
        ? null
        : {
            environmentId,
            threadId: `room:${room.slug}`,
            botName: room.name,
            phone,
            canSend: false,
            quoteLabel: "Reply",
            onQuote: (next) => {
              const line = linesRef.current.find((candidate) => candidate.id === next.rowKey);
              setQuote({ text: next.text, author: next.author, lineId: next.rowKey ?? "", slug: line?.kind === "reply" && line.author.kind === "bot" ? line.author.slug : null });
              composer.current?.focus();
            },
            onSendAgain: () => undefined,
            onEdit: () => undefined,
            onOpenQuote: (text, fromRowKey) => {
              const current = linesRef.current;
              const at = current.findIndex((line) => line.id === fromRowKey);
              const before = (at === -1 ? current : current.slice(0, at)).filter((line) => line.kind === "owner" || line.kind === "reply");
              const key = quotedMessageKey(text, before.map((line) => ({ key: line.id, text: line.kind === "owner" ? splitQuote(line.text).text : replyBlocks(line.text, { streaming: false }).text })));
              return key !== null && scrollToMessage(key);
            },
          },
    [room?.slug, room?.name, environmentId, phone],
  );
  const onStop = useCallback(() => {
    if (room !== null) void stopRoom(room.slug).then((result) => (result.ok ? undefined : toast({ type: "error", title: result.error })));
  }, [room]);

  // Entrances (the dock's cards, chips) wait until the room has rendered loaded, as a Bot's chat
  // does (ChatView): whatever is there when it opens, or when another room opens here, just
  // appears (`in-data-[chat-ready]:`).
  const loadedSlug = page.status === "ready" && page.room !== null ? page.room.slug : null;
  const [readySlug, setReadySlug] = useState<string | null>(null);
  useEffect(() => {
    if (loadedSlug !== null) setReadySlug(loadedSlug);
  }, [loadedSlug]);
  const ready = loadedSlug !== null && readySlug === loadedSlug;
  // A room that opens with new lines above the fold opens at the "New" line.
  useOpenAtLine({ scroller: feed, scope: fresh ? slug : null, ready: fresh, away: () => void (pinned.current = false) });
  // The window: held where you read, and moved if the view needs it (after this commit's own scroll).
  useLayoutEffect(() => {
    view.afterCommit();
  });

  if (room === null) {
    // Nothing known about it yet: the empty frame (the list's read comes within a moment), never another header.
    if (page.status === "loading") return <div className="relative flex min-h-0 flex-1 flex-col" data-testid="room-loading" />;
    return (
      <div className="grid min-h-0 flex-1 place-items-center" data-testid="room-missing">
        <EmptyState
          action={
            <Button className={cn("rounded-full", PHONE_TAP)} render={<Link to="/" />} size="sm" variant="outline">
              Back home
            </Button>
          }
          line={page.status === "missing" ? "This group chat isn't here. It may have been deleted." : page.status === "off" ? "Connect to your computer to open group chats." : (page.problem ?? "This group chat can't be read right now.")}
        />
      </div>
    );
  }

  const working = room.working;
  const lastBudget = pauseCard === "budget";
  const disabledReason =
    room.problem !== null
      ? "This group chat can't be read right now"
      : pauseCard !== null
        ? `Message ${room.name}`
        : room.pausedReason === "members"
          ? "Add a Bot to keep this group chat going"
          : null;
  const workingName = working ? faces.get(working.slug)?.name || working.slug : null;
  const owners = page.lines.filter((line) => line.kind === "owner").map((line) => line.text);
  const queuedTexts = [...page.lines.filter((line) => line.kind === "owner" && queuedIds.has(line.id)), ...pendingOut.filter((entry) => entry.queued).map((entry) => entry.line)].map((line) => line.text);
  const queue = queuedTexts.length > 0 ? <RoomQueue room={room} texts={queuedTexts} /> : null;
  const nameOf = (member: string) => botName(directory.records.find((record) => record.slug === member) ?? null, member);
  // A member by its Bot's name; one the directory doesn't have yet by the room's name for it, never its folder.
  const memberName = (member: string) => {
    const record = directory.records.find((candidate) => candidate.slug === member) ?? null;
    return record?.spec ? botName(record) : room.members.find((candidate) => candidate.slug === member)?.name || botName(null, member);
  };
  const lead = faces.get(room.members.find((member) => member.role === "lead")?.slug ?? "")?.name || "The lead";
  // Who wrote a line: a member's face; a Bot that has since left keeps its own (the directory's), never its slug.
  const authorFace = (member: string): ChatIdentity => {
    const face = faces.get(member);
    if (face !== undefined) return face;
    const record = directory.records.find((candidate) => candidate.slug === member) ?? null;
    return record?.spec ? identityOf(record.spec) : { ...FALLBACK, name: botName(record, member) };
  };
  // The composer floats over the feed (ChatView's inset: its height plus breathing room).
  const bottomInset = composerHeight + (phone ? 40 : 62);

  // One line of the room's feed, in the DM's parts.
  const roomLine = (line: RoomLine, index: number, afterLine = false): ReactNode => {
    if (line.kind === "owner") return <RoomOwnerMessage line={line} mentions={mentions} notSent={droppedIds.has(line.id) ? { onSendAgain: () => void onSend(line.text) } : null} phone={phone} sending={sendingIds.has(line.id)} />;
    if (line.kind === "reply" && line.author.kind === "bot") {
      const face = authorFace(line.author.slug);
      // The reply without its card blocks (a handoff shows as its own line below).
      return <RoomBotMessage continued={layout.continued.has(index) && !afterLine} face={face} line={line} mentions={mentions} phone={phone} text={replyBlocks(line.text, { streaming: false }).text} />;
    }
    if (line.kind === "handoff" && line.handoff) {
      const from = authorFace(line.handoff.from).name || line.handoff.from;
      const to = authorFace(line.handoff.to).name || line.handoff.to;
      return (
        <div data-line={line.id} data-testid="room-handoff">
          <EventChip detail={line.handoff.task} icon="switch" more={null} strong={`${from} → ${to}`} text="" tone="default" />
        </div>
      );
    }
    const chip = eventChip(line);
    if (chip === null) return null;
    return (
      <div data-code={line.event?.code ?? ""} data-line={line.id} data-testid="room-event">
        <EventChip detail={null} icon={chip.icon} more={null} strong={null} text={line.text} tone={chip.tone} />
      </div>
    );
  };

  return (
    <MessageActionsProvider value={messageActions}>
    <div className="relative flex min-h-0 flex-1 flex-col" data-chat-ready={ready || undefined} data-room={room.slug} data-room-state={room.state} data-testid="room-view">
      <RoomHeader badge={roomRowView(room, nameOf, null).badge} faces={roomFaces(room, faces)} name={room.name} />
      <div
        aria-label="Conversation"
        // The DM's scroller (Feed): its padding, under the header's fade; the phone header floats.
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 max-md:px-4 max-md:pt-[calc(env(safe-area-inset-top)+80px)]"
        data-testid="room-feed"
        onBlurCapture={view.onBlur}
        onClickCapture={view.onPress}
        onFocusCapture={view.onFocus}
        onKeyDown={(event) => feed.current !== null && roveMessages(event.nativeEvent, feed.current)}
        onKeyDownCapture={view.onPress}
        onPointerDownCapture={view.onPointerDown}
        onScroll={(event) => {
          const element = event.currentTarget;
          pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          view.onScroll();
        }}
        ref={feed}
        role="log"
        style={{ paddingBottom: `calc(${bottomInset}px + var(--safe-bottom, 0px))` }}
        tabIndex={-1}
      >
        <div className="mx-auto flex min-h-full w-full max-w-(--chat-max-width) flex-col" ref={content}>
          {page.status === "ready" && shown.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-2 pb-10 text-center" data-testid="room-empty">
              <RoomFaces faces={roomFaces(room, faces)} size={52} />
              <div className="w-full max-w-sm min-w-0">
                <p className="text-base font-semibold [overflow-wrap:anywhere] text-strong" dir="auto">
                  {room.name}
                </p>
                {room.purpose ? <p className="mt-1 text-13 leading-relaxed [overflow-wrap:anywhere] text-muted-foreground">{room.purpose}</p> : null}
              </div>
              <p className="text-xs text-faint">{lead} answers unless you @mention someone.</p>
            </div>
          ) : null}
          {view.group(rows.map(({ key, line, index }, at) => {
            // Under the "New" line a member's reply names itself again, a block apart.
            const afterLine = at > 0 && rows[at - 1]!.line === null;
            const spacing = line === null ? "mt-5 max-md:mt-4" : afterLine && index > 0 ? "mt-5 max-md:mt-4" : layout.spacing[index];
            // A line far from the view: its wrapper alone, at its height (feedWindow.ts).
            if (view.mounted[at] !== 1) return <div className={cn("flex flex-col", spacing)} data-feed-line={key} data-row-empty="" data-row-key={key} key={key} ref={view.rowRef} style={{ height: view.heightOf(key) }} />;
            if (line === null) {
              return (
                <div className={cn("flex flex-col", spacing)} data-row="unread" data-row-key={key} key={key} ref={view.rowRef}>
                  <UnreadLine />
                </div>
              );
            }
            const row = roomLine(line, index, afterLine);
            const caption = layout.captions.get(index);
            return (
              <div className={cn("flex flex-col", layout.spacing[index])} data-feed-line={key} data-row-key={key} key={key} ref={view.rowRef}>
                {caption ? (
                  <div className="mb-5 flex flex-col max-md:mb-4">
                    <DayCaption text={caption} />
                  </div>
                ) : null}
                {row}
              </div>
            );
          }))}
          {lastBudget ? (
            <div className="mt-5 max-md:mt-4">
              <BudgetCard room={room} />
            </div>
          ) : null}
          {room.state === "paused" && room.pausedReason === "usage" ? (
            <div className="mt-5 max-md:mt-4">
              <UsageCard room={room} />
            </div>
          ) : null}
          {environmentId !== null
            ? room.members
                .filter((member) => member.threadId !== null)
                .map((member) => <SeatWatcher bot={faces.get(member.slug) ?? { ...FALLBACK, name: member.name }} environmentId={environmentId} key={member.slug} member={member} onDecisions={onDecisions} roomName={room.name} />)
            : null}
          {shownWorking ? (
            <div className="mt-5 max-md:mt-4" data-feed-line={`pending:${shownWorking}`} data-member={shownWorking} data-testid="room-pending">
              <PendingRow bot={faces.get(shownWorking) ?? { ...FALLBACK, name: shownWorking }} label={`${workingName} is working`} startedAt={null} swapMs={typingSwapMs()} />
            </div>
          ) : null}
        </div>
      </div>
      <div className={cn("pointer-events-none absolute inset-x-0 bottom-0 z-10", phone ? "bg-gradient-to-b from-transparent to-canvas to-30% px-3 pt-4 pb-[calc(var(--safe-bottom)+10px)]" : "bg-gradient-to-b from-transparent to-canvas to-40% px-6 pt-7 pb-[calc(var(--safe-bottom,0px)+0.875rem)]")}>
        <div className="pointer-events-auto mx-auto max-w-(--chat-max-width)" ref={composerBox}>
          <Composer
            botName={room.name}
            above={decisions.length === 0 ? queue : null}
            dock={<RoomDock after={queue} decisions={decisions} phone={phone} roomSlug={room.slug} />}
            canAttachImages={false}
            canSteer={false}
            disabled={disabledReason !== null}
            disabledReason={disabledReason}
            draftKey={`room:${room.slug}`}
            mentions={[
              // Everyone first: every member, the lead last (bot-kit rooms scanMentions).
              { mention: "everyone", name: "Everyone", face: <UsersIcon aria-hidden="true" className="size-5 text-muted-foreground" /> },
              ...room.members.map((member) => {
                const face = faces.get(member.slug) ?? FALLBACK;
                return { mention: member.mentionName, name: face.name || member.name, face: <BotAvatar color={face.color} shape={face.shape} size={20} /> };
              }),
            ]}
            onSend={(text) => onSend(text)}
            onTextChange={draft.set}
            onStop={onStop}
            onQuoteRemove={() => setQuote(null)}
            phone={phone}
            placeholder={`Message ${room.name}`}
            quote={quote === null ? null : { text: quote.text, author: quote.author }}
            ref={composer}
            held={waitingOnYou}
            running={working !== null}
            runtimeLocked
            runtimeMode="approval-required"
            userTexts={owners}
          />
          {pauseCard === null && disabledReason === null ? <SendLine draft={draft} nameOf={memberName} replyTo={quote?.slug ?? null} room={room} workingName={working ? memberName(working.slug) : null} /> : null}
        </div>
      </div>
    </div>
    </MessageActionsProvider>
  );
}
