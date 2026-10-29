/**
 * Chats (docs/hld/side-chats.md): the Bot's home chat, the owner's own side chats (newest activity
 * first), then one row per routine that runs in a fresh chat (its newest run, "7 runs · last 7:30 AM",
 * unfolding its runs), and, folded, the archived ones. "+" starts a new chat; each side chat has
 * Rename, Archive (or Unarchive, with Undo in a toast) and Delete (asked first: the chat and its
 * messages go for good), in its ⋯ menu, which a long press on the row opens on touch (the shared
 * hold, `~/lib/hold`). The home chat is the Bot's: none of those; its ⋯ has Tidy up and Start fresh…
 * (research 25 §6.2), and an earlier home chat ("Before 21 Oct") is never deleted alone. The persona, memory, apps and
 * rules are the Bot's, so they apply in every chat. On phones it is in the details sheet; opening
 * a chat closes the sheet.
 */
import { chatPathSegment, chatRunAt, chatRunStatus, groupChats, MAX_CHAT_TITLE, type BotChat, type HandoffChatGroup, type RoutineChatGroup } from "@open-bots/bot-kit/bots";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@open-bots/bot-ui/components/alert-dialog";
import { Button } from "@open-bots/bot-ui/components/button";
import { SettingsSection } from "@open-bots/bot-ui/components/settingsLayout";
import { Input } from "@open-bots/bot-ui/components/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { toast } from "~/lib/toast";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { ArchiveIcon, ArchiveRestoreIcon, ArrowLeftRightIcon, ChevronRightIcon, HistoryIcon, HouseIcon, MessageCircleIcon, Minimize2Icon, MoreHorizontalIcon, PencilIcon, PlusIcon, Repeat2Icon, RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useIsPhoneCredential } from "../../connection/control";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useServerInfo } from "../../connection/hooks";
import { SURFACE_NAMES } from "../channels/copy";
import { SURFACE_ICONS } from "../channels/surfaceIcon";
import { archiveBotChat, canTidyUp, deleteBotChat, renameBotChat, startBotChat, tidyUpChat, useBotChats } from "../../lib/bots";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { useFreshStart } from "../chat/FreshStart";
import { useBotHandoffs } from "../../lib/handoffs";
import { useHandoffBots } from "../chat/handoffChat";
import { useLongPress } from "../../lib/hold";
import { botChatOfPath } from "../../lib/presence";
import { draftKey, requestComposerFocus } from "../chat/composerDraft";
import { runHeadings } from "./runWhen";
import { useSelectedBot } from "./useSelectedBot";
import { RowBody, RowList, useMinuteNow } from "./ui";

/** The owner's side chats shown before "Show all". */
const FIRST_CHATS = 6;

/** ui.tsx's plain row, on the section header's inset (px-3, sm:px-4) so icons line up under "Chats". */
const ROW = "grid w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-3 py-1.5 text-start sm:px-4 max-md:min-h-11 max-md:py-2.5";

function whenText(iso: string, nowMs: number): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const today = new Date(nowMs);
  const sameDay = at.toDateString() === today.toDateString();
  return sameDay ? at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : at.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(at.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
}

const subtitleOf = (chat: BotChat, nowMs: number) => {
  const when = whenText(chat.activityAt, nowMs);
  if (chat.routineId !== null) return when ? `Routine run · ${when}` : "Routine run";
  // The Bot's Slack or Telegram chat: the owner's own DM, never a handoff (QA P3-3), named by its surface (QA M2 P2-1).
  if ((chat.channel ?? null) !== null) {
    const name = SURFACE_NAMES[chat.channel ?? "slack"];
    return when ? `${name} · ${when}` : name;
  }
  if (chat.handoffId !== null) return when ? `Handoff · ${when}` : "Handoff";
  return when;
};

/** A handoff chat's line: who it came from ("From Research Analyst · 3:14 PM", design r2), from the ledger. */
const handoffLine = (chat: BotChat, nowMs: number, from: string | null) => {
  const when = whenText(chat.activityAt, nowMs);
  return from === null ? subtitleOf(chat, nowMs) : `From ${from}${when ? ` · ${when}` : ""}`;
};

const RUN_STATUS: Readonly<Record<ReturnType<typeof chatRunStatus>, string>> = { done: "Done", failed: "Failed", running: "Running", waiting: "Waits for you" };

/** "7 runs · last 7:30 AM" ("4 · last 3:14 PM" for handoffs), or one run's own line. */
const groupLine = (group: Pick<RoutineChatGroup, "latest" | "runs">, nowMs: number, handoffs = false) => {
  const when = whenText(group.latest.activityAt, nowMs);
  // run-copy-ok: a routine's runs in a fresh chat ("7 runs · last 7:30 AM").
  return group.runs.length === 1 ? subtitleOf(group.latest, nowMs) : `${group.runs.length}${handoffs ? "" : " runs"}${when ? ` · last ${when}` : ""}`;
};

export interface RowActions {
  readonly onRename: (chat: BotChat, title: string) => Promise<string | null>;
  /** `channel`: a channel chat's Start fresh (archived; the next message from that surface opens a new one). */
  readonly onArchive: (chat: BotChat, archived: boolean, options?: { readonly channel?: boolean }) => Promise<string | null>;
  /** null on a phone: deleting a chat is the computer's. */
  readonly onDelete: ((chat: BotChat) => void) | null;
}

export function ChatRow(props: {
  readonly chat: BotChat;
  readonly current: boolean;
  readonly nowMs: number;
  readonly onOpen: () => void;
  /** Absent: the chat's own (title, its line). */
  readonly heading?: ReactNode;
  readonly subtitle?: ReactNode;
  readonly icon?: ReactNode;
  /** Before the menu (a group's fold toggle). */
  readonly extra?: ReactNode;
  /** No menu: the home chat, a group of runs. */
  readonly actions: RowActions | null;
  readonly testId?: string;
  /** A group of runs: the row unfolds them (its button says whether they show). */
  readonly expanded?: boolean;
}) {
  const { chat, actions } = props;
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(chat.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const save = useRef<HTMLButtonElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  // The ⋯ menu; on touch, a long press on the row opens the same one (the shared hold), and the
  // lift that ends it doesn't open the chat. The mouse keeps its click; no menu, no hold.
  const [menuOpen, setMenuOpen] = useState(false);
  const hold = useLongPress(() => setMenuOpen(true), { touchOnly: true });
  // After Save or Esc (or a click away), focus goes back to the row.
  const wasRenaming = useRef(false);
  useEffect(() => {
    if (renaming) input.current?.select();
    else if (wasRenaming.current) openButton.current?.focus({ preventScroll: true });
    wasRenaming.current = renaming;
  }, [renaming]);
  const act = async (action: () => Promise<string | null>) => {
    setBusy(true);
    const problem = await action();
    setBusy(false);
    setError(problem);
    return problem;
  };
  const cancel = () => {
    setDraft(chat.title);
    setError(null);
    setRenaming(false);
  };
  const submit = async () => {
    if (actions === null || draft.trim() === chat.title) return setRenaming(false);
    if ((await act(() => actions.onRename(chat, draft))) === null) setRenaming(false);
  };
  const surface = chat.channel ?? null;
  const SurfaceIcon = surface === null ? null : SURFACE_ICONS[surface];
  const icon = props.icon ?? (chat.home ? <HouseIcon /> : chat.earlier ? <HistoryIcon /> : SurfaceIcon !== null ? <SurfaceIcon data-surface={surface} /> : chat.routineId !== null ? <Repeat2Icon /> : <MessageCircleIcon />);
  const channelChat = surface !== null && !chat.archived;
  const heading = props.heading ?? <span className={cn(chat.archived && "text-muted-foreground")}>{chat.title}</span>;
  return (
    <div data-archived={chat.archived || undefined} data-home={chat.home || undefined} data-testid={props.testId ?? "chat-row"} data-thread={chat.threadId} role="listitem">
      {renaming ? (
        <form
          className={cn(ROW, "bg-row-hover")}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <span aria-hidden="true" className="grid place-items-center text-muted-foreground [&_svg]:size-4">
            {icon}
          </span>
          <Input
            aria-label="Chat name"
            data-testid="chat-rename-input"
            disabled={busy}
            maxLength={MAX_CHAT_TITLE + 20}
            // Clicking away cancels (Save keeps the focus here: its press never takes it).
            onBlur={(event) => {
              if (!busy && event.relatedTarget !== save.current) cancel();
            }}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                cancel();
              }
            }}
            ref={input}
            size="sm"
            value={draft}
          />
          <Button data-testid="chat-rename-save" disabled={busy} onPointerDown={(event) => event.preventDefault()} ref={save} size="compact" type="submit" variant="ghost">
            Save
          </Button>
        </form>
      ) : (
        <div className={cn("relative rounded-lg", props.current ? "bg-row-active shadow-row" : "hover:bg-row-hover active:bg-row-hover")}>
          <button
            aria-current={props.current ? "page" : undefined}
            aria-expanded={props.expanded}
            className={cn(
              ROW,
              actions !== null || props.extra ? "pe-10" : "",
              "outline-none focus-visible:ring-1 focus-visible:ring-ring",
              props.extra && actions !== null && "pe-19",
              // A long press here is the menu's: no text selection or callout under the finger.
              actions !== null && "touch-manipulation select-none [-webkit-touch-callout:none]",
            )}
            data-testid="chat-open"
            dir="auto"
            onClick={props.onOpen}
            ref={openButton}
            type="button"
            {...(actions !== null && !busy ? hold : {})}
          >
            <RowBody end={<span />} heading={heading} icon={icon} subtitle={props.subtitle ?? subtitleOf(chat, props.nowMs)} />
          </button>
          <span className="absolute end-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
            {props.extra}
            {actions === null ? null : (
              <Menu onOpenChange={(open) => setMenuOpen(open)} open={menuOpen}>
                <MenuTrigger
                  aria-label={`More for ${chat.title}`}
                  className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-control hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-popup-open:bg-control max-md:size-11"
                  data-testid="chat-menu"
                  disabled={busy}
                >
                  <MoreHorizontalIcon className="size-4" />
                </MenuTrigger>
                <MenuPopup align="end">
                  {chat.archived ? null : (
                    <MenuItem
                      data-testid="chat-rename"
                      onClick={() => {
                        setDraft(chat.title);
                        setRenaming(true);
                      }}
                    >
                      <PencilIcon /> Rename
                    </MenuItem>
                  )}
                  {/* A channel chat's Start fresh: it is archived, and the next message from its surface opens a new chat there (the host makes one). */}
                  {channelChat ? (
                    <MenuItem data-testid={`chat-start-fresh-${surface}`} onClick={() => void act(() => actions.onArchive(chat, true, { channel: true }))}>
                      <RotateCcwIcon /> Start fresh
                    </MenuItem>
                  ) : (
                    <MenuItem data-testid={chat.archived ? "chat-unarchive" : "chat-archive"} onClick={() => void act(() => actions.onArchive(chat, !chat.archived))}>
                      {chat.archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />} {chat.archived ? "Unarchive" : "Archive"}
                    </MenuItem>
                  )}
                  {/* An earlier home chat goes with the Bot, never alone (the launcher refuses it too). */}
                  {chat.earlier ? null : <MenuSeparator />}
                  {chat.earlier ? null : actions.onDelete === null ? (
                    <MenuItem data-testid="chat-delete-computer" disabled>
                      <Trash2Icon /> Delete from a computer
                    </MenuItem>
                  ) : (
                    <MenuItem data-testid="chat-delete" onClick={() => actions.onDelete?.(chat)} variant="destructive">
                      <Trash2Icon /> Delete…
                    </MenuItem>
                  )}
                </MenuPopup>
              </Menu>
            )}
          </span>
        </div>
      )}
      {error ? (
        <p className="px-2 pb-1 text-xs text-error-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** A routine that runs in fresh chats (or the handoffs' chats, `handoffs`): its newest run, and its runs when unfolded. */
function RoutineGroup(props: {
  readonly group: RoutineChatGroup | (HandoffChatGroup & { readonly routineId: "handoffs"; readonly title: "Handoffs" });
  readonly handoffs?: boolean;
  /** A handoff chat's other Bot, by name (the ledger's), or null. */
  readonly fromOf?: (chat: BotChat) => string | null;
  readonly currentId: string | null;
  readonly nowMs: number;
  readonly open: (chat: BotChat) => void;
  readonly actions: RowActions;
}) {
  const { group } = props;
  const holdsCurrent = group.runs.some((chat) => chat.threadId === props.currentId);
  const [unfolded, setUnfolded] = useState(false);
  useEffect(() => {
    if (holdsCurrent) setUnfolded(true);
  }, [holdsCurrent]);
  const single = group.runs.length === 1;
  // Each run by when it ran (seconds, or which run, only where two would read alike).
  const headings = useMemo(() => runHeadings(group.runs.map((chat) => chatRunAt(chat.thread)), props.nowMs), [group.runs, props.nowMs]);
  // The whole row unfolds the runs (the home chat's chip opens the newest); the chevron only shows it.
  const chevron = single ? null : (
    <span aria-hidden="true" className="pointer-events-none grid size-7 place-items-center text-muted-foreground max-md:size-11" data-testid="chat-group-toggle">
      <ChevronRightIcon className={cn("size-3.5 transition-transform duration-150 ease-out motion-reduce:transition-none", unfolded && "rotate-90")} />
    </span>
  );
  return (
    <div data-routine={group.routineId} data-runs={group.runs.length} data-testid="chat-group">
      <ChatRow
        actions={single ? props.actions : null}
        chat={group.latest}
        current={single && props.currentId === group.latest.threadId}
        {...(single ? {} : { expanded: unfolded })}
        extra={chevron}
        heading={single && props.handoffs ? group.latest.title : group.title}
        icon={props.handoffs ? <ArrowLeftRightIcon /> : <Repeat2Icon />}
        nowMs={props.nowMs}
        onOpen={() => (single ? props.open(group.latest) : setUnfolded(!unfolded))}
        subtitle={single && props.handoffs ? handoffLine(group.latest, props.nowMs, props.fromOf?.(group.latest) ?? null) : groupLine(group, props.nowMs, props.handoffs === true)}
        testId={single ? "chat-row" : "chat-group-row"}
      />
      {unfolded && !single ? (
        <RowList className="mx-0 ms-4 mt-0.5 mb-1" label={`${group.title} runs` /* run-copy-ok: a routine's runs ("Morning brief runs") */}>
          {group.runs.map((chat, index) => (
            <ChatRow
              actions={props.actions}
              chat={chat}
              current={props.currentId === chat.threadId}
              heading={props.handoffs ? chat.title : headings[index]}
              key={chat.threadId}
              nowMs={props.nowMs}
              onOpen={() => props.open(chat)}
              subtitle={props.handoffs ? handoffLine(chat, props.nowMs, props.fromOf?.(chat) ?? null) : RUN_STATUS[chatRunStatus(chat.thread)]}
            />
          ))}
        </RowList>
      ) : null}
    </div>
  );
}

/** The home chat's ⋯: Tidy up (T3's own `/compact`, when its model offers it) and Start fresh…. */
function HomeChatMenu(props: { readonly chat: BotChat; readonly environmentId: EnvironmentId | null; readonly onStartFresh: (() => void) | null; readonly onNote: (text: string) => void }) {
  const info = useServerInfo(props.environmentId);
  const devInstances = launcherInfo(useLauncher())?.devCompactInstances;
  const provider = info?.providers.find((candidate) => candidate.instanceId === props.chat.thread.model.instanceId) ?? null;
  const canTidy = canTidyUp(provider, devInstances) && props.environmentId !== null;
  if (!canTidy && props.onStartFresh === null) return null;
  const tidy = async () => {
    if (props.environmentId === null) return;
    const done = await tidyUpChat(props.environmentId, props.chat.threadId);
    if (done.ok) toast({ title: "Tidying up the home chat" });
    else props.onNote(done.error);
  };
  return (
    <Menu>
      <MenuTrigger
        aria-label="More for the home chat"
        className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-control hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-popup-open:bg-control max-md:size-11"
        data-testid="home-chat-menu"
      >
        <MoreHorizontalIcon className="size-4" />
      </MenuTrigger>
      <MenuPopup align="end">
        {canTidy ? (
          <MenuItem data-testid="home-chat-tidy-up" onClick={() => void tidy()}>
            <Minimize2Icon /> Tidy up
          </MenuItem>
        ) : null}
        {props.onStartFresh !== null ? (
          <MenuItem data-testid="home-chat-start-fresh" onClick={props.onStartFresh}>
            <RotateCcwIcon /> Start fresh…
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

export function ChatsSection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  const slug = state.status === "ready" ? state.bot.slug : null;
  const botName = state.status === "ready" ? state.bot.name : "the Bot";
  const chats = useBotChats(slug, { archived: true });
  const handoffLedger = useBotHandoffs(slug);
  const handoffBots = useHandoffBots();
  // A phone (a device token) starts, renames and archives chats; deleting one is the computer's.
  const phoneCredential = useIsPhoneCredential();
  const routines = useAtomValue(t3.routines.listAtom(chats.environmentId));
  const shell = useShell();
  const { mode, setDetailsOpen } = shell;
  const navigate = useNavigate();
  // The page the shell shows: the side chat behind a Settings modal keeps its row lit.
  const pathname = shell.pathname;
  const nowMs = useMinuteNow();
  const [all, setAll] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<{ readonly text: string; readonly tone: "error" | "muted"; readonly detail?: ReadonlyArray<string> } | null>(null);
  const [showKept, setShowKept] = useState(false);
  const [confirm, setConfirm] = useState<BotChat | null>(null);
  const [deleting, setDeleting] = useState(false);
  const freshStart = useFreshStart({ slug, name: botName });
  // A chat just made opens once the server lists it (its page shows only the Bot's own chats).
  const [opening, setOpening] = useState<string | null>(null);
  const listed = chats.chats.some((chat) => chat.threadId === opening);
  useEffect(() => {
    if (opening === null || slug === null) return;
    const go = () => {
      setOpening(null);
      if (mode !== "desktop") setDetailsOpen(false);
      void navigate({ to: "/bots/$slug/chats/$threadId", params: { slug, threadId: chatPathSegment(opening) } });
    };
    if (listed) {
      go();
      return;
    }
    const timer = window.setTimeout(go, 4000);
    return () => window.clearTimeout(timer);
  }, [opening, listed, slug, mode, setDetailsOpen, navigate]);
  const shown = slug === null ? null : botChatOfPath(pathname, slug);
  const currentId = shown === null || chats.home === null ? null : (shown.threadId ?? chats.home.threadId);
  // The chat on screen is an archived one: its fold opens, so it shows where it is.
  const currentArchived = currentId !== null && chats.archived.some((chat) => chat.threadId === currentId && chat.handoffId === null);
  useEffect(() => {
    if (currentArchived) setShowArchived(true);
  }, [currentArchived]);

  if (slug === null || chats.home === null) return null;
  const home = chats.home;
  const open = (chat: BotChat) => {
    if (mode !== "desktop") setDetailsOpen(false);
    if (chat.home) void navigate({ to: "/bots/$slug", params: { slug } });
    else void navigate({ to: "/bots/$slug/chats/$threadId", params: { slug, threadId: chatPathSegment(chat.threadId) } });
  };
  const start = async () => {
    setStarting(true);
    setNote(null);
    const made = await startBotChat(slug, [home, ...chats.chats, ...chats.archived].map((chat) => chat.title));
    setStarting(false);
    if (made.ok) {
      // The new chat opens ready to type in (QA pass 2, shot 52).
      if (chats.environmentId !== null) requestComposerFocus(draftKey(chats.environmentId, made.value.threadId));
      setOpening(made.value.threadId);
    } else setNote({ text: made.error, tone: "error" });
  };
  const remove = async (chat: BotChat) => {
    setDeleting(true);
    const done = await deleteBotChat(slug, chat.threadId);
    setDeleting(false);
    setConfirm(null);
    if (!done.ok) return setNote({ text: done.error, tone: "error" });
    // What couldn't be removed outside the Bot folder is said plainly, never as a failure.
    const kept = done.value.kept.length;
    setNote(kept > 0 ? { text: `Deleted. ${kept === 1 ? "One of its files" : `${kept} of its files`} outside the Bot folder stayed.`, tone: "muted", detail: done.value.kept } : null);
    setShowKept(false);
    if (currentId === chat.threadId) void navigate({ to: "/bots/$slug", params: { slug }, replace: true });
  };
  const actions: RowActions = {
    onRename: async (chat, title) => {
      const done = await renameBotChat(slug, chat.threadId, title);
      return done.ok ? null : done.error;
    },
    onArchive: async (chat, archived, options) => {
      const done = await archiveBotChat(slug, chat.threadId, archived);
      if (!done.ok) return done.error;
      if (archived && options?.channel) {
        const name = SURFACE_NAMES[chat.channel ?? "slack"];
        toast({ title: `Starting fresh in ${name}`, description: `This chat is archived. Your next message from ${name} starts a new one.`, actionProps: { children: "Undo", onClick: () => void archiveBotChat(slug, chat.threadId, false) } });
      } else if (archived) toast({ title: `${chat.title} is archived.`, actionProps: { children: "Undo", onClick: () => void archiveBotChat(slug, chat.threadId, false) } });
      return null;
    },
    onDelete: phoneCredential ? null : (chat) => setConfirm(chat),
  };
  const grouped = groupChats(chats.chats, routines.routines, chats.archived);
  // Who a handoff chat's words came from: the record's other Bot.
  const fromOf = (chat: BotChat): string | null => {
    const record = handoffLedger.records.find((candidate) => candidate.id === chat.handoffId);
    if (record === undefined) return null;
    return handoffBots.identityOf(record.target.botId === slug ? record.source.botId : record.target.botId).name;
  };
  const own = all ? grouped.own : grouped.own.slice(0, FIRST_CHATS);
  const row = (chat: BotChat) => <ChatRow actions={actions} chat={chat} current={currentId === chat.threadId} key={chat.threadId} nowMs={nowMs} onOpen={() => open(chat)} />;
  return (
    <SettingsSection
      data-testid="details-chats"
      headerAction={
        <Button aria-label="New chat" className="-me-1.5 text-muted-foreground" data-testid="chat-new" disabled={starting || opening !== null} onClick={() => void start()} size="icon-xs" variant="ghost">
          <PlusIcon />
        </Button>
      }
      title="Chats"
      variant="plain"
    >
      <RowList className="mx-0" label="Chats">
        <ChatRow
          actions={null}
          chat={home}
          current={currentId === home.threadId}
          extra={<HomeChatMenu chat={home} environmentId={chats.environmentId} onNote={(text) => setNote({ text, tone: "error" })} onStartFresh={freshStart.open} />}
          heading="Home chat"
          nowMs={nowMs}
          onOpen={() => open(home)}
          subtitle={whenText(home.activityAt, nowMs)}
        />
        {starting || opening !== null ? (
          // At once: the chat appears here while the server makes it.
          <div aria-live="polite" className={cn(ROW, "text-muted-foreground")} data-testid="chat-pending" role="listitem">
            <span className="grid place-items-center">
              <Spinner className="size-3.5" />
            </span>
            <span className="text-sm">New chat…</span>
            <span />
          </div>
        ) : null}
        {own.map(row)}
        {grouped.groups.map((group) => (
          <RoutineGroup actions={actions} currentId={currentId} group={group} key={group.routineId} nowMs={nowMs} open={open} />
        ))}
        {/* The chats handoffs ran in, one row (Fable side chats change 2): archived ones too. */}
        {grouped.handoffs !== null ? <RoutineGroup actions={actions} currentId={currentId} fromOf={fromOf} group={{ ...grouped.handoffs, routineId: "handoffs", title: "Handoffs" }} handoffs key="handoffs" nowMs={nowMs} open={open} /> : null}
      </RowList>
      {grouped.own.length > FIRST_CHATS ? (
        <button className="px-3 text-xs text-muted-foreground hover:text-foreground sm:px-4 max-md:min-h-11" data-testid="chats-all" onClick={() => setAll(!all)} type="button">
          {all ? "Show fewer" : `Show all ${grouped.own.length}`}
        </button>
      ) : null}
      {/* No explainer under the list (simplify-v04 change 2): "+" starts one, and a new side chat says what it is. */}
      {grouped.archived.length > 0 ? (
        <div className="pt-1">
          <button
            aria-expanded={showArchived}
            className="flex items-center gap-1 px-3 text-xs text-muted-foreground hover:text-foreground sm:px-4 max-md:min-h-11"
            data-testid="chats-archived-toggle"
            onClick={() => setShowArchived(!showArchived)}
            type="button"
          >
            <ChevronRightIcon aria-hidden="true" className={cn("size-3 transition-transform duration-150 ease-out motion-reduce:transition-none", showArchived && "rotate-90")} />
            Archived ({grouped.archived.length})
          </button>
          {showArchived ? <RowList className="mx-0" label="Archived chats">{grouped.archived.map(row)}</RowList> : null}
        </div>
      ) : null}
      {note ? (
        <div className={cn("px-3 text-xs sm:px-4", note.tone === "error" ? "text-error-foreground" : "text-muted-foreground")} data-testid="chats-note" role={note.tone === "error" ? "alert" : "status"}>
          <p>
            {note.text}
            {note.detail ? (
              <>
                {" "}
                <button
                  aria-expanded={showKept}
                  className="underline decoration-border underline-offset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:min-h-11"
                  data-testid="chats-note-which"
                  onClick={() => setShowKept(!showKept)}
                  type="button"
                >
                  {showKept ? "Hide" : "Show which"}
                </button>
              </>
            ) : null}
          </p>
          {note.detail && showKept ? (
            <ul className="mt-1 grid gap-0.5 ps-3 break-words text-muted-foreground/80" data-testid="chats-note-kept">
              {note.detail.map((line) => (
                <li className="list-disc" key={line}>
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {freshStart.dialog}
      <AlertDialog onOpenChange={(next) => (next ? undefined : setConfirm(null))} open={confirm !== null}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{confirm?.title}”?</AlertDialogTitle>
            <AlertDialogDescription data-testid="chat-delete-copy">
              The chat and its messages are deleted for good. What {botName} saved to memory or files stays.
              {confirm?.archived ? null : " Archive keeps it out of the way instead."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button className="max-md:h-11" variant="ghost" />}>Cancel</AlertDialogClose>
            <Button className="max-md:h-11" data-testid="chat-delete-confirm" disabled={deleting} onClick={() => (confirm ? void remove(confirm) : undefined)} variant="destructive">
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsSection>
  );
}
