/**
 * The chat's header (shell design §3, T3's ChatView header and ChatHeader): the Bot on the left (its
 * face, its name and ⌄: the title menu), the panel toggle on the right, nothing else. A side chat's
 * header is a breadcrumb, `Sales Outbound › Draft for Acme`: the Bot's name leads back to its home
 * chat, the chat's own title opens the menu. The title menu lists the chats (docs/hld/side-chats.md):
 * Home chat · the five newest side chats (title + time) · Handoffs › (when there are some) · New chat ·
 * All chats… (Bot settings › Chats) · Memory, Files and Computer where Bots have one here (their pages, one tap from the chat;
 * dogfood day one). Clicking the name no longer toggles the panel; the toggle does.
 *
 * Phones: Back | the face and name in a floating pill (the menu opens as a bottom Drawer list) | the
 * toggle, over the feed with the solid canvas fading out under them.
 */
import { chatPathSegment, groupChats, type BotChat } from "@open-bots/bot-kit/bots";
import { rowTime } from "@open-bots/bot-kit/roster";
import { Button } from "@open-bots/bot-ui/components/button";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuSub, MenuSubPopup, MenuSubTrigger, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem, WorkspaceBreadcrumbSeparator } from "@open-bots/bot-ui/components/WorkspaceBreadcrumb";
import { useNowMinute } from "@open-bots/bot-ui/hooks/useNowMinute";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeftRightIcon, BrainIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, FolderIcon, HouseIcon, LinkIcon, ListIcon, MessageCircleIcon, MonitorIcon, PlusIcon, Share2Icon, UploadIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { DetailsToggle } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { useComputerAvailable } from "../../connection/launcherComputer";
import { useBotChats } from "../../lib/bots";
import { toast } from "../../lib/toast";
import { useNewChat } from "../details/useNewChat";
import { PillFace } from "./ChatPill";
import type { ChatStatus } from "./chatStatus";
import { usePhoneHeaderFit } from "./usePhoneHeaderFit";

/** The side chats the menu lists before "All chats…". */
export const MENU_CHATS = 5;

export interface ChatHeaderBot {
  readonly name: string;
  readonly color: string | null;
  readonly shape: string | null;
}

/** The Bot's own pages the title menu opens after its chats (Bot settings' icons). */
export const TITLE_MENU_PLACES = [
  { id: "memory", label: "Memory", to: "/bots/$slug/memory", Icon: BrainIcon },
  { id: "files", label: "Files", to: "/bots/$slug/files", Icon: FolderIcon },
  { id: "computer", label: "Computer", to: "/bots/$slug/computer", Icon: MonitorIcon },
] as const;

/** The places to list: Computer only where Bots have one on this install (v0.7 §0: nothing unbuilt on offer). */
export function titleMenuPlaces(computer: boolean | null): ReadonlyArray<(typeof TITLE_MENU_PLACES)[number]> {
  return computer === true ? TITLE_MENU_PLACES : TITLE_MENU_PLACES.filter((place) => place.id !== "computer");
}

/** What the title menu lists, from the Bot's chats (bot-kit `groupChats`): newest first. */
export function titleMenuEntries(chats: { readonly chats: ReadonlyArray<BotChat>; readonly archived: ReadonlyArray<BotChat> }): { readonly recent: ReadonlyArray<BotChat>; readonly handoffs: ReadonlyArray<BotChat> } {
  const grouped = groupChats(chats.chats, [], chats.archived);
  return { recent: grouped.own.slice(0, MENU_CHATS), handoffs: grouped.handoffs?.runs ?? [] };
}

/** "Now" to the minute, as an epoch (T3's useNowMinute gives an ISO minute). */
const useNowMs = () => Date.parse(`${useNowMinute()}:00.000Z`);

export function ChatHeader(props: {
  readonly bot: ChatHeaderBot;
  /** The Bot's slug: a raw chat has none (no menu, no breadcrumb). */
  readonly slug: string | null;
  readonly threadId: string;
  readonly status: ChatStatus | null;
  /** One of the Bot's side chats. */
  readonly sideChat: { readonly title: string } | null;
  /** Before the toggle: a raw chat's safety line (it has no panel to say it in). */
  readonly end?: ReactNode;
}) {
  const shell = useShell();
  const phone = shell.mode === "phone";
  return phone ? <PhoneChatHeader {...props} /> : <DesktopChatHeader {...props} />;
}

function DesktopChatHeader(props: Parameters<typeof ChatHeader>[0]) {
  const { bot, slug, sideChat } = props;
  const face = <PillFace color={bot.color} shape={bot.shape} size={24} status={props.status} />;
  const trigger = (children: ReactNode, className?: string) =>
    slug === null ? (
      <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>{children}</span>
    ) : (
      <TitleMenu
        slug={slug}
        threadId={props.threadId}
        trigger={
          <MenuTrigger
            render={
              <button
                aria-label={`${bot.name} chats`}
                className={cn(
                  "group/title inline-flex min-w-0 max-w-full items-center gap-2 rounded-md py-1 ps-1 pe-1.5 text-start outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-row-hover",
                  className,
                )}
                data-testid="chat-title"
                type="button"
              />
            }
          >
            {children}
            <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          </MenuTrigger>
        }
      />
    );
  return (
    // No bar and no divider (Grok; docs/design/grok-visual-gap.md §2): the chat runs up to the pill.
    <header className="relative flex h-(--topbar-height) shrink-0 items-center gap-2 px-3 sm:ps-4 sm:pe-3" data-app-region="chat-header" data-testid="chat-header">
      {sideChat !== null && slug !== null ? (
        <WorkspaceBreadcrumb ariaLabel="Chat" className="min-w-0 flex-1">
          <WorkspaceBreadcrumbItem className="shrink-0">
            <Link
              className="inline-flex max-w-48 min-w-0 items-center gap-2 rounded-md py-1 ps-1 pe-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
              data-testid="side-chat-home"
              params={{ slug }}
              title={`${bot.name}: home chat`}
              to="/bots/$slug"
            >
              {face}
              <span className="truncate font-semibold" dir="auto">
                {bot.name}
              </span>
            </Link>
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator>
            <ChevronRightIcon className="size-3.5 text-faint" />
          </WorkspaceBreadcrumbSeparator>
          <WorkspaceBreadcrumbItem className="min-w-0 flex-1" current>
            <h1 className="flex min-w-0">
              {trigger(
                <span className="truncate text-[14.5px] font-semibold text-strong" data-testid="side-chat-title" dir="auto">
                  {sideChat.title}
                </span>,
              )}
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      ) : (
        <>
          {/* The Bot's face and name float centred in a pill (Grok) that opens its panel; the chats
              menu is the ⌄ beside it. Clear of the controls at the end. */}
          <div className="absolute inset-x-0 mx-auto flex w-fit max-w-[calc(100%-12rem)] min-w-0 items-center gap-0.5" data-testid="chat-header-pill">
            <h1 className="flex min-w-0">
              <PanelPill bot={bot} panel={slug !== null} status={props.status} />
            </h1>
            {slug === null ? null : (
              <TitleMenu
                slug={slug}
                threadId={props.threadId}
                trigger={
                  <MenuTrigger
                    render={
                      <button
                        aria-label={`${bot.name} chats`}
                        className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-row-hover"
                        data-testid="chat-title"
                        type="button"
                      />
                    }
                  >
                    <ChevronDownIcon aria-hidden="true" className="size-3.5" />
                  </MenuTrigger>
                }
              />
            )}
          </div>
          <span aria-hidden="true" className="flex-1" />
        </>
      )}
      {props.end}
      {slug === null ? null : sideChat !== null ? <DetailsToggle /> : <ShareMenu name={bot.name} slug={slug} />}
    </header>
  );
}

/** The home chat's pill: the face and name, a press toggles the Bot's panel (Grok; also ⌘\\ and ⌘⇧I). */
function PanelPill(props: { readonly bot: ChatHeaderBot; readonly status: ChatStatus | null; readonly panel: boolean }) {
  const shell = useShell();
  const body = (
    <>
      <PillFace color={props.bot.color} shape={props.bot.shape} size={22} status={props.status} />
      <span className="block min-w-0 truncate text-[15px] font-medium text-strong" data-testid="chat-header-name" dir="auto">
        {props.bot.name}
      </span>
    </>
  );
  const pill = "inline-flex h-9 min-w-0 items-center gap-2 rounded-full bg-surface ps-1.5 pe-3";
  if (!props.panel) return <span className={pill}>{body}</span>;
  return (
    <button
      aria-label={`${props.bot.name}: ${shell.detailsOpen ? "hide" : "show"} panel`}
      aria-pressed={shell.detailsOpen}
      className={cn(pill, "press outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring")}
      data-testid="chat-pill-toggle"
      onClick={shell.toggleDetails}
      type="button"
    >
      {body}
    </button>
  );
}

/** Share at the end (Grok's pill, a round icon while the panel is open): copy the chat's link, or export the Bot. */
function ShareMenu(props: { readonly slug: string; readonly name: string }) {
  const shell = useShell();
  const navigate = useNavigate();
  const copy = () => {
    void navigator.clipboard.writeText(window.location.href).then(
      () => toast({ title: "Link copied" }),
      () => toast({ type: "error", title: "Couldn't copy the link" }),
    );
  };
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            aria-label={shell.detailsOpen ? "Share" : undefined}
            className={cn(
              "press inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-surface text-[14px] text-foreground outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-row-hover",
              shell.detailsOpen ? "w-9" : "px-4",
            )}
            data-testid="chat-share"
            type="button"
          />
        }
      >
        {shell.detailsOpen ? <Share2Icon aria-hidden="true" className="size-4" /> : "Share"}
      </MenuTrigger>
      <MenuPopup align="end" className="w-60">
        <MenuItem data-testid="chat-share-link" onClick={copy}>
          <LinkIcon />
          Copy link to this chat
        </MenuItem>
        <MenuItem data-testid="chat-share-export" onClick={() => void navigate({ to: "/bots/$slug/export", params: { slug: props.slug } })}>
          <UploadIcon />
          Export {props.name}…
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** The title menu on desktop and tablet (T3's Menu): the chats, then New chat and All chats…. */
function TitleMenu(props: { readonly slug: string; readonly threadId: string; readonly trigger: ReactNode }) {
  const chats = useBotChats(props.slug, { archived: true });
  const places = titleMenuPlaces(useComputerAvailable(props.slug));
  const navigate = useNavigate();
  const nowMs = useNowMs();
  const { start, busy } = useNewChat(props.slug, chats, { onError: (error) => toast({ type: "error", title: "Couldn't start a chat", description: error }) });
  const { recent, handoffs } = titleMenuEntries(chats);
  const open = (chat: BotChat) =>
    chat.home ? void navigate({ to: "/bots/$slug", params: { slug: props.slug } }) : void navigate({ to: "/bots/$slug/chats/$threadId", params: { slug: props.slug, threadId: chatPathSegment(chat.threadId) } });
  const item = (chat: BotChat, label: string, icon: ReactNode) => (
    <MenuItem className="min-w-0" data-current={chat.threadId === props.threadId || undefined} data-home={chat.home || undefined} data-testid="title-menu-chat" data-thread={chat.threadId} key={chat.threadId} onClick={() => open(chat)}>
      {icon}
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {label}
      </span>
      {chat.home ? null : <span className="ms-3 shrink-0 text-xs text-muted-foreground tabular-nums">{rowTime(Date.parse(chat.activityAt), nowMs)}</span>}
    </MenuItem>
  );
  return (
    <Menu>
      {props.trigger}
      <MenuPopup align="start" className="w-72" data-testid="title-menu">
        {chats.home ? item(chats.home, "Home chat", <HouseIcon />) : null}
        {recent.map((chat) => item(chat, chat.title, <MessageCircleIcon />))}
        {handoffs.length > 0 ? (
          <MenuSub>
            <MenuSubTrigger data-testid="title-menu-handoffs">
              <ArrowLeftRightIcon /> Handoffs
            </MenuSubTrigger>
            <MenuSubPopup className="w-72">{handoffs.slice(0, 8).map((chat) => item(chat, chat.title, <ArrowLeftRightIcon />))}</MenuSubPopup>
          </MenuSub>
        ) : null}
        <MenuSeparator />
        <MenuItem data-testid="title-menu-new" disabled={busy} onClick={() => void start()}>
          <PlusIcon /> New chat
        </MenuItem>
        <MenuItem data-testid="title-menu-all" onClick={() => void navigate({ to: "/bots/$slug/edit", params: { slug: props.slug }, search: { section: "chats" } })}>
          <ListIcon /> All chats…
        </MenuItem>
        <MenuSeparator />
        {places.map((place) => (
          <MenuItem data-testid={`title-menu-${place.id}`} key={place.id} onClick={() => void navigate({ to: place.to, params: { slug: props.slug } })}>
            <place.Icon /> {place.label}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** The phone header: Back, the pill (its menu a bottom Drawer list), the toggle. */
function PhoneChatHeader(props: Parameters<typeof ChatHeader>[0]) {
  const { bot, slug, sideChat } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const fit = usePhoneHeaderFit(true, { name: bot.name, title: sideChat?.title ?? null, access: null });
  const face = <PillFace color={bot.color} shape={bot.shape} size={26} status={props.status} />;
  return (
    // Solid canvas down to the pill's bottom, then an 18px fade (a fixed length, so a taller safe-area
    // inset never moves the fade onto the pill: design review of M1).
    <header
      className="pointer-events-none absolute inset-x-0 top-0 z-10 bg-[linear-gradient(to_bottom,var(--canvas)_calc(100%_-_18px),transparent)] px-4 pt-[calc(env(safe-area-inset-top)+10px)] pb-[18px]"
      data-testid="chat-phone-header"
    >
      <div className="flex items-center gap-2">
        <Button
          aria-label={sideChat !== null && slug ? "Back to the home chat" : "Back"}
          className="pointer-events-auto size-11! rounded-full bg-surface text-strong shadow-float [--control-icon-color:currentColor] [&_svg]:size-5"
          data-testid="chat-back"
          render={sideChat !== null && slug ? <Link params={{ slug }} to="/bots/$slug" /> : <Link to="/" />}
          size="icon-xl"
          variant="ghost"
        >
          <ChevronLeftIcon />
        </Button>
        {/* The Bot's name has priority: a side chat's title goes second, on its own line, cut or dropped when there is no room. */}
        <span className="flex min-w-0 flex-1" data-testid="chat-header-room" ref={fit.refs.room}>
          <span className="pointer-events-auto inline-flex h-11 max-w-full min-w-0 items-center rounded-full bg-surface shadow-float" ref={fit.refs.pill}>
            <button
              aria-haspopup={slug === null ? undefined : "dialog"}
              aria-label={sideChat !== null ? `${bot.name} chats, ${sideChat.title}` : `${bot.name} chats`}
              className="press inline-flex h-full min-w-0 items-center gap-1.5 rounded-full ps-1.5 pe-2.5 text-[15px] font-semibold text-strong"
              data-testid="chat-title"
              disabled={slug === null}
              onClick={() => setMenuOpen(true)}
              type="button"
            >
              {face}
              {sideChat !== null ? (
                <span className="grid min-w-0 text-start leading-tight" ref={fit.refs.column}>
                  <span className="truncate text-sm" data-testid="chat-header-name" dir="auto" ref={fit.refs.name}>
                    {bot.name}
                  </span>
                  <span className={cn("truncate text-xs font-normal text-muted-foreground", !fit.fit.title && "sr-only")} data-shown={fit.fit.title || undefined} data-testid="side-chat-title" dir="auto" ref={fit.refs.title}>
                    {sideChat.title}
                  </span>
                </span>
              ) : (
                <span className="truncate" data-testid="chat-header-name" dir="auto" ref={fit.refs.name}>
                  {bot.name}
                </span>
              )}
              {slug === null ? null : <ChevronDownIcon aria-hidden="true" className="-ms-0.5 size-3.5 shrink-0 text-muted-foreground" />}
            </button>
          </span>
        </span>
        {props.end ? <span className="pointer-events-auto flex min-w-0 shrink">{props.end}</span> : null}
        {slug === null ? null : (
          <span className="pointer-events-auto shrink-0">
            <DetailsToggle />
          </span>
        )}
      </div>
      {slug === null ? null : <PhoneTitleMenu onOpenChange={setMenuOpen} open={menuOpen} slug={slug} threadId={props.threadId} title={bot.name} />}
    </header>
  );
}

/** The title menu on a phone: the same list as a bottom sheet (rows ≥44px), Handoffs as a group of its own. */
function PhoneTitleMenu(props: { readonly slug: string; readonly threadId: string; readonly title: string; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const chats = useBotChats(props.open ? props.slug : null, { archived: true });
  const places = titleMenuPlaces(useComputerAvailable(props.slug));
  const navigate = useNavigate();
  const nowMs = useNowMs();
  const close = () => props.onOpenChange(false);
  const { start, busy } = useNewChat(props.slug, chats, { onOpen: close, onError: (error) => toast({ type: "error", title: "Couldn't start a chat", description: error }) });
  const { recent, handoffs } = titleMenuEntries(chats);
  const open = (chat: BotChat) => {
    close();
    if (chat.home) void navigate({ to: "/bots/$slug", params: { slug: props.slug } });
    else void navigate({ to: "/bots/$slug/chats/$threadId", params: { slug: props.slug, threadId: chatPathSegment(chat.threadId) } });
  };
  const ROW = "flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-start text-base text-foreground active:bg-row-hover disabled:opacity-50 [&_svg]:size-5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";
  const row = (chat: BotChat, label: string, icon: ReactNode) => (
    <button className={cn(ROW, chat.threadId === props.threadId && "bg-row-active")} data-current={chat.threadId === props.threadId || undefined} data-home={chat.home || undefined} data-testid="title-menu-chat" data-thread={chat.threadId} key={chat.threadId} onClick={() => open(chat)} type="button">
      {icon}
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {label}
      </span>
      {chat.home ? null : <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{rowTime(Date.parse(chat.activityAt), nowMs)}</span>}
    </button>
  );
  return (
    <Drawer onOpenChange={props.onOpenChange} open={props.open} swipeDirection="down">
      <DrawerPopup className="max-h-[92dvh]" data-testid="title-menu" side="bottom">
        <DrawerHandle />
        <DrawerTitle className="px-5 pt-3 pb-1 text-base font-semibold text-strong">{props.title}</DrawerTitle>
        <DrawerContent className="grid gap-0.5 px-2 pb-[calc(env(safe-area-inset-bottom)+12px)]">
          {chats.home ? row(chats.home, "Home chat", <HouseIcon />) : null}
          {recent.map((chat) => row(chat, chat.title, <MessageCircleIcon />))}
          {handoffs.length > 0 ? (
            <div className="grid gap-0.5" data-testid="title-menu-handoffs" role="group" aria-label="Handoffs">
              <p className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">Handoffs</p>
              {handoffs.slice(0, 8).map((chat) => row(chat, chat.title, <ArrowLeftRightIcon />))}
            </div>
          ) : null}
          <div aria-hidden="true" className="mx-3 my-1.5 h-px bg-border-soft" />
          <button className={ROW} data-testid="title-menu-new" disabled={busy} onClick={() => void start()} type="button">
            <PlusIcon /> New chat
          </button>
          <button
            className={ROW}
            data-testid="title-menu-all"
            onClick={() => {
              close();
              void navigate({ to: "/bots/$slug/edit", params: { slug: props.slug }, search: { section: "chats" } });
            }}
            type="button"
          >
            <ListIcon /> All chats…
          </button>
          <div aria-hidden="true" className="mx-3 my-1.5 h-px bg-border-soft" />
          {places.map((place) => (
            <button
              className={ROW}
              data-testid={`title-menu-${place.id}`}
              key={place.id}
              onClick={() => {
                close();
                void navigate({ to: place.to, params: { slug: props.slug } });
              }}
              type="button"
            >
              <place.Icon /> {place.label}
            </button>
          ))}
        </DrawerContent>
      </DrawerPopup>
    </Drawer>
  );
}

