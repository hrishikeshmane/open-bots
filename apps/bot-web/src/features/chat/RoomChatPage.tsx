/**
 * `/rooms/:slug`: a room (rooms phase 1, docs/hld/handoffs-rooms.md R10). One feed, the chat's own
 * parts: the owner's messages on the right, members on the left with face, name and time, their
 * replies in PeerMarkdown's safe subset (a Bot's `@Name` is plain text, never a link), the room's
 * events as chips, a pending row for the member working, and the members' cards docked above the
 * composer as a chat docks its own (RoomDock: from each seat's chat, Allow once and Deny only, every
 * seat run is handoff-class, R6). The composer is the chat's, with `@` mentions and a cost line. Everything shown comes from the launcher's room log
 * (its author is the seat the room host read); nothing is read from a message's text.
 */
import { useAtomValue } from "@effect/atom-react";
import { createBotFeedDeriver, quotedMessageKey, replyBlocks, roomCaptionRuns, splitQuote } from "@open-bots/bot-kit/chat";
import { budgetLabel, MAX_ROOM_BUDGET, MIN_ROOM_BUDGET } from "@open-bots/bot-kit/rooms";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { ChatCard, ChatCardBody, ChatCardFooter, ChatCardHeader } from "@open-bots/bot-ui/chat/ChatCard";
import { BotRow, EventChip, PeerCaption } from "@open-bots/bot-ui/chat/FeedRows";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import type { PeerMention } from "@open-bots/bot-ui/markdown/PeerMarkdown";
import { toast } from "~/lib/toast";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId, ThreadId } from "@open-bots/t3-adapter";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeftIcon, CircleStopIcon, EllipsisIcon, GaugeIcon, PlayIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { DetailsToggle, PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useIsPhoneCredential } from "../../connection/control";
import { useActiveEnvironment } from "../../connection/hooks";
import { useBotDirectory } from "../../lib/bots";
import { runCommand } from "../../lib/commands";
import { scrollToMessage } from "../../lib/cards";
import { deleteRoom, postToRoom, resumeRoom, roomMessageId, roomSendLine, roomWaitLine, setRoomBudget, shortTokens, stopRoom, useRoom, type RoomLine, type RoomMemberView, type RoomView } from "../../lib/rooms";
import { PHONE_DIALOG, PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { Composer, type ComposerHandle } from "./Composer";
import { MessageActionsProvider, type MessageActions } from "./MessageRows";
import { RoomBotMessage, RoomOwnerMessage } from "./RoomMessages";
import { RoomDock, type RoomDecision, type SeatCardRow } from "./RoomDock";
import { identityOf, type ChatIdentity } from "./useBot";

const FALLBACK: ChatIdentity = { name: "", shape: null, color: null, description: null };

/** Each member's face and name: its Bot's bot.json (the directory), else the room's name for it. */
function useMemberIdentities(room: RoomView | null): ReadonlyMap<string, ChatIdentity> {
  const directory = useBotDirectory();
  return useMemo(() => {
    const out = new Map<string, ChatIdentity>();
    for (const member of room?.members ?? []) {
      const spec = directory.records.find((record) => record.slug === member.slug)?.spec ?? null;
      out.set(member.slug, spec ? identityOf(spec) : { ...FALLBACK, name: member.name });
    }
    return out;
  }, [room, directory.records]);
}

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
          return result.ok ? null : result.error;
        },
        answer: async (answers) => {
          if (row.kind !== "question") return null;
          const result = await runCommand(t3.thread.answerQuestion, { environmentId, threadId, requestId: row.request.requestId, answers });
          return result.ok ? null : result.error;
        },
      })),
    [rows, slug, name, shape, color, description, environmentId, threadId],
  );
  useEffect(() => onDecisions(slug, decisions), [onDecisions, slug, decisions]);
  useEffect(() => () => onDecisions(slug, []), [onDecisions, slug]);
  return null;
}

/** The card a budget pause leaves in the feed: Raise and resume (the computer's), or Keep paused. */
function BudgetCard(props: { readonly room: RoomView; readonly onRaise: () => void }) {
  const phone = useIsPhoneCredential();
  return (
    <ChatCard data-testid="room-budget-card">
      <ChatCardHeader icon={<GaugeIcon />} subtitle={`${shortTokens(props.room.budget.spent)} used. The budget is ${shortTokens(props.room.budget.limit)}.`} title={`${props.room.name} used its budget for today`} />
      <ChatCardBody>
        <p className="text-[13px] text-muted-foreground max-md:text-[15px]">Nothing more runs here today unless you raise it. It starts again tomorrow either way.</p>
      </ChatCardBody>
      <ChatCardFooter>
        {phone ? (
          <span className="text-xs text-muted-foreground">Raise it on your computer.</span>
        ) : (
          <Button className={PHONE_TAP} data-testid="room-raise" onClick={props.onRaise} size="sm">
            Raise and resume
          </Button>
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
      <ChatCardHeader icon={<GaugeIcon />} title="OpenBots couldn't read what this room spent" />
      <ChatCardBody>
        <p className="text-[13px] text-muted-foreground max-md:text-[15px]">So it paused instead of guessing. Resume when you want it to go on.</p>
      </ChatCardBody>
      <ChatCardFooter>
        <Button className={PHONE_TAP} data-testid="room-usage-resume" onClick={() => void resumeRoom(props.room.slug).then((result) => (result.ok ? undefined : toast({ type: "error", title: result.error })))} size="sm">
          Resume
        </Button>
      </ChatCardFooter>
    </ChatCard>
  );
}

function BudgetDialog(props: { readonly room: RoomView; readonly open: boolean; readonly onOpenChange: (open: boolean) => void; readonly resume: boolean }) {
  // Raise and resume offers twice the budget, never past the most a room takes.
  const raised = (limit: number) => Math.min(limit * 2, MAX_ROOM_BUDGET);
  const [value, setValue] = useState(String(Math.round(raised(props.room.budget.limit) / 1000)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (props.open) setValue(String(Math.round((props.resume ? raised(props.room.budget.limit) : props.room.budget.limit) / 1000)));
  }, [props.open, props.resume, props.room.budget.limit]);
  const save = async () => {
    const thousands = Number(value);
    if (!Number.isFinite(thousands) || thousands * 1000 < MIN_ROOM_BUDGET || thousands * 1000 > MAX_ROOM_BUDGET) {
      setError(`From ${budgetLabel(MIN_ROOM_BUDGET)} to ${budgetLabel(MAX_ROOM_BUDGET)} tokens a day.`);
      return;
    }
    setBusy(true);
    const saved = await setRoomBudget(props.room.slug, Math.round(thousands) * 1000);
    if (saved.ok && props.resume) {
      const resumed = await resumeRoom(props.room.slug);
      if (!resumed.ok) toast({ type: "error", title: resumed.error });
    }
    setBusy(false);
    if (!saved.ok) setError(saved.error);
    else props.onOpenChange(false);
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup className={PHONE_DIALOG} data-testid="room-budget-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">Daily budget for {props.room.name}</DialogTitle>
          <DialogDescription>Every member's turn here counts. At the budget the room pauses until tomorrow, or until you raise it.</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label className="grid gap-1.5 text-[13px] text-muted-foreground">
            Thousands of tokens a day
            <Input className={PHONE_INPUT} data-testid="room-budget-input" inputMode="numeric" onChange={(event) => setValue(event.currentTarget.value)} value={value} />
          </label>
          {error ? <p className="mt-2 text-xs text-destructive-foreground">{error}</p> : null}
        </DialogPanel>
        <DialogFooter>
          <Button className={PHONE_TAP} onClick={() => props.onOpenChange(false)} variant="ghost">
            Cancel
          </Button>
          <Button className={PHONE_TAP} data-testid="room-budget-save" disabled={busy} onClick={() => void save()}>
            {busy ? <Spinner className="size-4" /> : null}
            {props.resume ? "Raise and resume" : "Save"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function DeleteDialog(props: { readonly room: RoomView; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    const result = await deleteRoom(props.room.slug);
    setBusy(false);
    if (!result.ok) {
      toast({ type: "error", title: result.error });
      return;
    }
    props.onOpenChange(false);
    void navigate({ to: "/" });
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup className={PHONE_DIALOG} data-testid="room-delete-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">Delete {props.room.name}?</DialogTitle>
          <DialogDescription>Its messages, the members' room notes and their chats here go. The Bots, their memory and their own chats stay.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button className={PHONE_TAP} onClick={() => props.onOpenChange(false)} variant="ghost">
            Cancel
          </Button>
          <Button className={PHONE_TAP} data-testid="room-delete-confirm" disabled={busy} onClick={() => void remove()} variant="destructive">
            {busy ? <Spinner className="size-4" /> : null}
            Delete room
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** The room's menu (the header's): members, the budget, Stop or Resume, Delete. */
function RoomMenu(props: { readonly room: RoomView; readonly faces: ReadonlyMap<string, ChatIdentity>; readonly onBudget: () => void; readonly onDelete: () => void }) {
  const phone = useIsPhoneCredential();
  const { room } = props;
  const working = room.working !== null || room.pending.length > 0;
  return (
    <Menu>
      <MenuTrigger render={<Button aria-label="Room" className="rounded-full max-md:size-10" data-testid="room-menu" size="icon-sm" variant="ghost" />}>
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-64">
        <MenuGroup>
          <MenuGroupLabel>Members</MenuGroupLabel>
          {room.members.map((member) => {
            const face = props.faces.get(member.slug) ?? FALLBACK;
            return (
              <div className="flex items-center gap-2 px-2 py-1.5 text-[13px]" data-testid="room-member" key={member.slug}>
                <BotAvatar color={face.color} shape={face.shape} size={18} />
                <span className="min-w-0 truncate text-foreground">{face.name || member.name}</span>
                <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                  @{member.mentionName}
                  {member.role === "lead" ? " · lead" : ""}
                </span>
              </div>
            );
          })}
        </MenuGroup>
        <MenuSeparator />
        <MenuItem data-testid="room-budget" disabled={phone} onClick={props.onBudget}>
          <GaugeIcon /> Budget: {shortTokens(room.budget.spent)} of {shortTokens(room.budget.limit)} today
        </MenuItem>
        {room.state === "paused" && room.pausedReason === "stopped" ? (
          <MenuItem data-testid="room-resume" onClick={() => void resumeRoom(room.slug).then((result) => (result.ok ? undefined : toast({ type: "error", title: result.error })))}>
            <PlayIcon /> Resume
          </MenuItem>
        ) : (
          <MenuItem data-testid="room-stop" disabled={!working && room.state !== "active"} onClick={() => void stopRoom(room.slug).then((result) => (result.ok ? undefined : toast({ type: "error", title: result.error })))}>
            <CircleStopIcon /> Stop room
          </MenuItem>
        )}
        {phone ? null : (
          <>
            <MenuSeparator />
            <MenuItem data-testid="room-delete" onClick={props.onDelete} variant="destructive">
              <Trash2Icon /> Delete room…
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

/**
 * The owner's messages waiting for the member working (v0.5 QA bug 10): out of the feed, so a card
 * never reads as the answer to them; under the card in the dock when one waits (they go after it
 * is answered), else just above the composer, as a chat's queue sits. The newest three, one line each.
 */
/** The room's queued messages in a quiet frame of their own: above the composer, or under a waiting card (never inside its frame, QA v0.5). */
function RoomQueue(props: { readonly texts: ReadonlyArray<string>; readonly after: string; readonly paused?: boolean }) {
  const shown = props.texts.slice(-3);
  const more = props.texts.length - shown.length;
  return (
    <div className="grid gap-1 rounded-2xl border border-border-soft bg-surface px-3 py-2 text-[13px] shadow-float max-md:text-[14px]" data-testid="room-queued">
      <p className="text-xs text-muted-foreground max-md:text-[13px]">
        {props.texts.length === 1 ? "Your next message goes" : `${props.texts.length} messages go`} {props.paused ? "when you raise the budget" : `after ${props.after} answers`}.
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

/** A Reply: what it quotes (above the composer), and the member's line it answers (null: your own). */
interface RoomQuote {
  readonly text: string;
  readonly author: string;
  readonly lineId: string;
  readonly slug: string | null;
}

export function RoomChatPage(props: { readonly slug: string }) {
  const { slug } = props;
  const page = useRoom(slug);
  const environmentId = (useActiveEnvironment()?.environmentId ?? null) as EnvironmentId | null;
  const shell = useShell();
  const phone = shell.mode === "phone";
  const room = page.room;
  const faces = useMemberIdentities(room);
  // Who each member's reply may name as a chip: the room's other members.
  const mentionsBy = useMemo(() => {
    const all: ReadonlyArray<PeerMention> = (room?.members ?? []).map((member) => {
      const face = faces.get(member.slug) ?? FALLBACK;
      return { slug: member.slug, name: face.name || member.name, mentionName: member.mentionName, color: face.color, shape: face.shape };
    });
    return new Map(all.map((member) => [member.slug, all.filter((other) => other.slug !== member.slug)] as const));
  }, [room?.members, faces]);
  const composer = useRef<ComposerHandle>(null);
  const feed = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const [quote, setQuote] = useState<RoomQuote | null>(null);
  const quoteRef = useRef<RoomQuote | null>(null);
  quoteRef.current = quote;
  const [budgetOpen, setBudgetOpen] = useState<null | "change" | "resume">(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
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
  const [composerHeight, setComposerHeight] = useState(120);
  useEffect(() => {
    const element = composerBox.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setComposerHeight(Math.round(entry.contentRect.height));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [page.status]);
  // A pause is said once, in the subtitle and its card (design review 1): its own chip gives way to the card.
  const pauseCard = room?.state === "paused" && (room.pausedReason === "budget" || room.pausedReason === "usage") ? room.pausedReason : null;
  // The owner's queued messages wait under the card (RoomQueue), not in the feed above it.
  const queuedIds = useMemo(() => new Set<string>(room?.queued ?? []), [room?.queued]);
  const shown = useMemo(() => page.lines.filter((line) => (line.kind === "owner" ? !queuedIds.has(line.id) : line.kind !== "event" || (eventChip(line) !== null && line.event?.code !== pauseCard))), [page.lines, pauseCard, queuedIds]);
  // "Messages from A and B" (DESIGN §7) before a stretch where two or more Bots spoke between your messages.
  const captions = useMemo(() => roomCaptionRuns(shown, (line) => (line.kind === "reply" && line.author.kind === "bot" ? line.author.slug : line.kind === "handoff" && line.handoff ? line.handoff.from : null)), [shown]);

  // Stays at the newest line while it was there (a new reply, a member starting).
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const element = feed.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [shown.length, room?.working?.slug]);

  const onSend = useCallback(
    async (text: string) => {
      if (room === null) return false;
      // A Reply to a member's message wakes only that Bot unless you mention others (the room host decides).
      const result = await postToRoom(room.slug, roomMessageId(), text, quoteRef.current?.slug ? quoteRef.current.lineId : null);
      if (!result.ok) {
        toast({ type: "error", title: result.error });
        requestAnimationFrame(() => composer.current?.setText(text));
        return false;
      }
      for (const entry of result.value.unknown) toast({ title: entry.reason });
      pinned.current = true;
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

  if (page.status !== "ready" || room === null) {
    return (
      <>
        <PageHeader noDetailsToggle title={room?.name ?? "Room"} />
        <PageBody narrow>
          {page.status === "loading" ? (
            <p className="inline-flex items-center gap-2 text-sm text-muted-foreground" data-testid="room-loading">
              <Spinner className="size-4" /> Loading
            </p>
          ) : (
            <div className="grid justify-items-start gap-3" data-testid="room-missing">
              <p className="text-sm text-muted-foreground">{page.status === "missing" ? "There's no room here. It may have been deleted." : page.status === "off" ? "Pair with the launcher to open rooms." : (page.problem ?? "This room can't be read right now.")}</p>
              <Button render={<Link to="/" />} size="sm" variant="outline">
                Back home
              </Button>
            </div>
          )}
        </PageBody>
      </>
    );
  }

  const working = room.working;
  const lastBudget = pauseCard === "budget";
  const disabledReason =
    room.problem !== null
      ? "This room can't be read right now"
      : pauseCard !== null
        ? `Message ${room.name}`
        : room.pausedReason === "members"
          ? "Add a Bot to keep this room going"
          : null;
  const workingName = working ? faces.get(working.slug)?.name || working.slug : null;
  const nameOf = (member: string) => faces.get(member)?.name || room.members.find((candidate) => candidate.slug === member)?.name || member;
  const needsYou = working !== null && (working.needsYou || (seatCards.get(working.slug) ?? []).length > 0);
  // Where the message goes (design review 5, 9): after the member working, else to who it mentions,
  // everyone, a Reply's Bot or the lead; with text, about what today comes to with it (research 25
  // §6.5: the cost before you send). Nothing typed: who it goes to only (calm-ui §1.9).
  const footer = pauseCard !== null ? null : working ? roomWaitLine(room, workingName ?? working.slug) : roomSendLine(room, draft, { replyTo: quote?.slug ?? null, nameOf });
  const owners = page.lines.filter((line) => line.kind === "owner").map((line) => line.text);
  const queuedTexts = page.lines.filter((line) => line.kind === "owner" && queuedIds.has(line.id)).map((line) => line.text);
  const queue = queuedTexts.length > 0 ? <RoomQueue after={workingName ?? "this one"} paused={lastBudget} texts={queuedTexts} /> : null;

  // One line of the room's feed (what the caption, when one goes first, sits above).
  const roomLine = (line: RoomLine, index: number): ReactNode => {
    if (line.kind === "owner") return <RoomOwnerMessage key={line.id} line={line} phone={phone} />;
    if (line.kind === "reply" && line.author.kind === "bot") {
      const face = faces.get(line.author.slug) ?? { ...FALLBACK, name: line.author.slug };
      const previous = shown[index - 1];
      const continued = previous?.kind === "reply" && previous.author.kind === "bot" && previous.author.slug === line.author.slug;
      // The reply without its card blocks (a handoff shows as its own line below).
      return <RoomBotMessage continued={continued} face={face} key={line.id} line={line} mentions={mentionsBy.get(line.author.slug)} phone={phone} text={replyBlocks(line.text, { streaming: false }).text} />;
    }
    if (line.kind === "handoff" && line.handoff) {
      const from = faces.get(line.handoff.from)?.name || line.handoff.from;
      const to = faces.get(line.handoff.to)?.name || line.handoff.to;
      return (
        <div data-line={line.id} data-testid="room-handoff" key={line.id}>
          <EventChip detail={line.handoff.task} icon="switch" more={null} strong={`${from} → ${to}`} text="" tone="default" />
        </div>
      );
    }
    const chip = eventChip(line);
    if (chip === null) return null;
    return (
      <div data-code={line.event?.code ?? ""} data-line={line.id} data-testid="room-event" key={line.id}>
        <EventChip detail={null} icon={chip.icon} more={null} strong={null} text={line.text} tone={chip.tone} />
      </div>
    );
  };

  return (
    <MessageActionsProvider value={messageActions}>
    <div className="relative flex min-h-0 flex-1 flex-col" data-room={room.slug} data-room-state={room.state} data-testid="room-view">
      {/* The chat header's layout (shell design §3): the members' faces, the room's name, its paused
          state and its menu (members, budget, Stop) on the left, the panel toggle on the right (its
          Members and the safety foot). Phones: Back, the pill, the toggle. */}
      <header
        className={cn("flex shrink-0 items-center gap-2.5", phone ? "px-4 pt-[calc(env(safe-area-inset-top)+10px)] pb-1.5" : "h-(--topbar-height) border-b border-border-soft px-3 sm:ps-4 sm:pe-3")}
        data-testid="room-header"
      >
        {phone ? (
          <Button aria-label="Back" className="size-11! rounded-full bg-surface text-strong shadow-float [&_svg]:size-5" render={<Link to="/" />} size="icon-xl" variant="ghost">
            <ChevronLeftIcon />
          </Button>
        ) : null}
        <span className={cn("flex min-w-0 items-center", phone ? "me-auto h-11 rounded-full bg-surface pe-1 shadow-float" : "flex-1")}>
          <span className="flex -space-x-1.5 ps-1.5" data-testid="room-faces">
            {room.members.slice(0, 4).map((member) => {
              const face = faces.get(member.slug) ?? FALLBACK;
              return <BotAvatar className="rounded-full ring-2 ring-surface" color={face.color} key={member.slug} shape={face.shape} size={phone ? 24 : 22} />;
            })}
          </span>
          <span className="flex min-w-0 items-baseline gap-1.5 ps-2 pe-1">
            <h1 className={cn("truncate font-semibold text-strong", phone ? "text-base" : "text-[14.5px]")}>{room.name}</h1>
            {room.state === "paused" ? (
              <span className="shrink-0 text-xs text-warning-foreground" data-testid="room-paused">
                {room.pausedReason === "stopped" ? "Stopped" : room.pausedReason === "budget" ? "Paused for today" : "Paused"}
              </span>
            ) : null}
          </span>
          <RoomMenu faces={faces} onBudget={() => setBudgetOpen("change")} onDelete={() => setDeleteOpen(true)} room={room} />
        </span>
        <DetailsToggle />
      </header>
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        data-testid="room-feed"
        onScroll={(event) => {
          const element = event.currentTarget;
          pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        }}
        ref={feed}
      >
        <div className={cn("mx-auto flex w-full max-w-(--chat-max-width) flex-col gap-5 px-4 sm:px-6", phone ? "pt-3" : "pt-6")} style={{ paddingBottom: composerHeight + (phone ? 40 : 68) }}>
          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center" data-testid="room-empty">
              <span className="flex gap-1">
                {room.members.map((member) => {
                  const face = faces.get(member.slug) ?? FALLBACK;
                  return <BotAvatar color={face.color} key={member.slug} shape={face.shape} size={40} />;
                })}
              </span>
              <p className="text-base font-semibold text-strong">{room.name}</p>
              {room.purpose ? <p className="max-w-sm text-[13px] text-muted-foreground">{room.purpose}</p> : null}
              <p className="max-w-sm text-xs text-faint">{faces.get(room.members.find((member) => member.role === "lead")?.slug ?? "")?.name || "The lead"} answers unless you @mention someone. Nobody here has apps, and each one asks before it acts.</p>
            </div>
          ) : null}
          {shown.map((line, index) => {
            const caption = captions.get(index);
            const row = roomLine(line, index);
            if (caption === undefined || row === null) return row;
            return (
              <Fragment key={line.id}>
                <PeerCaption senders={caption.map((slug) => faces.get(slug) ?? { ...FALLBACK, name: slug })} />
                {row}
              </Fragment>
            );
          })}
          {lastBudget ? <BudgetCard onRaise={() => setBudgetOpen("resume")} room={room} /> : null}
          {room.state === "paused" && room.pausedReason === "usage" ? <UsageCard room={room} /> : null}
          {environmentId !== null
            ? room.members
                .filter((member) => member.threadId !== null)
                .map((member) => <SeatWatcher bot={faces.get(member.slug) ?? { ...FALLBACK, name: member.name }} environmentId={environmentId} key={member.slug} member={member} onDecisions={onDecisions} roomName={room.name} />)
            : null}
          {working && !needsYou ? (
            <BotRow bot={faces.get(working.slug) ?? { ...FALLBACK, name: working.slug }} named testId="room-pending">
              <p className="inline-flex items-center gap-2 text-[13px] text-muted-foreground" data-member={working.slug}>
                <Spinner className="size-3.5" /> {phone ? `${workingName} is working` : "Working"}
              </p>
            </BotRow>
          ) : null}
        </div>
      </div>
      <div className={cn("pointer-events-none absolute inset-x-0 bottom-0 z-10", phone ? "bg-gradient-to-b from-transparent to-canvas to-30% px-3 pt-4 pb-[calc(env(safe-area-inset-bottom)+10px)]" : "bg-gradient-to-b from-transparent to-canvas to-40% px-6 pt-7 pb-5")}>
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
            footer={
              footer === null ? null : (
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <UsersIcon aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{footer}</span>
                </span>
              )
            }
            mentions={[
              // Everyone first: every member, the lead last (bot-kit rooms scanMentions).
              { mention: "everyone", name: "Everyone", face: <UsersIcon aria-hidden="true" className="size-5 text-muted-foreground" /> },
              ...room.members.map((member) => {
                const face = faces.get(member.slug) ?? FALLBACK;
                return { mention: member.mentionName, name: face.name || member.name, face: <BotAvatar color={face.color} shape={face.shape} size={20} /> };
              }),
            ]}
            onSend={(text) => onSend(text)}
            onStop={onStop}
            onQuoteRemove={() => setQuote(null)}
            onTextChange={setDraft}
            phone={phone}
            placeholder={`Message ${room.name}`}
            quote={quote === null ? null : { text: quote.text, author: quote.author }}
            ref={composer}
            running={working !== null}
            runtimeLocked
            runtimeMode="approval-required"
            userTexts={owners}
          />
        </div>
      </div>
      <BudgetDialog onOpenChange={(open) => setBudgetOpen(open ? (budgetOpen ?? "change") : null)} open={budgetOpen !== null} resume={budgetOpen === "resume"} room={room} />
      <DeleteDialog onOpenChange={setDeleteOpen} open={deleteOpen} room={room} />
    </div>
    </MessageActionsProvider>
  );
}
