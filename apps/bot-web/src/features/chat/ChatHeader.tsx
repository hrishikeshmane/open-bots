/**
 * The chat's header (shell design §3; Grok's, docs/design/grok-visual-gap.md §2): 60px, no bar. A
 * Bot's home chat shows its face and name in a pill centred over the chat, which opens its panel
 * (also ⌘\\ and ⌘⇧I), and at the end one 36px circle that toggles the panel. Share lives in the
 * panel's top bar (`ChatShareMenu`, exported for it). The chats menu lives in the panel's header
 * (the ⌄ by the Bot's name, `TitleMenu` here). A side chat's header is a breadcrumb, `Sales Outbound › Draft
 * for Acme`: the Bot's name leads back to its home chat, the chat's own title opens the chats menu.
 * The menu lists the chats (docs/hld/side-chats.md): Home chat · the five newest side chats (title +
 * time) · Handoffs › (when there are some) · New chat · All chats… (the panel's Library) · Memory,
 * Files and Computer where Bots have one here · Export chat (the whole chat as Markdown, also under Share).
 *
 * Phones: Back | the face and name in a floating pill that opens the panel sheet, as on desktop (its
 * hero's ⌄ opens the menu as a bottom Drawer list), over the feed with the solid canvas fading out under them.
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
import { ArrowLeftRightIcon, BrainIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, FolderIcon, HouseIcon, LinkIcon, ListIcon, MessageCircleIcon, MonitorIcon, PlusIcon, Settings2Icon, Share2Icon, UploadIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { DetailsToggle } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { useActiveEnvironment } from "../../connection/hooks";
import { useComputerAvailable } from "../../connection/launcherComputer";
import { useLauncherTopic } from "../../connection/launcherEvents";
import { remoteTopic } from "../../connection/launcherTopics";
import { remoteConfig } from "../../connection/runtimeConfig";
import { useBotChats } from "../../lib/bots";
import { saveChatExport } from "../../lib/chatFind";
import { toast } from "../../lib/toast";
import { useNewChat } from "../details/useNewChat";
import { PillFace } from "./ChatPill";
import type { ChatStatus } from "./chatStatus";
import { usePhoneHeaderFit } from "./usePhoneHeaderFit";
import { preloadBotPanel, preloadBotPanelWhenIdle } from "../details/lazyPanel";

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

/** Export chat: the whole chat from the server (not only what is loaded), saved as `<title>.md`. */
function useExportChat(threadId: string, botName: string): () => void {
  const environmentId = useActiveEnvironment()?.environmentId ?? null;
  return () => {
    const failed = (description: string) => toast({ type: "error", title: "Couldn't export the chat", description });
    if (environmentId === null) return failed("OpenBots isn't connected to its server.");
    void saveChatExport(environmentId, threadId, { you: "You", bot: botName }).then((error) => (error === null ? undefined : failed(error)));
  };
}

/**
 * The desktop header's background: the canvas, then a fade over the feed's top 24px (the header's
 * `-mb-6`), eased so the fade has no visible edge (Emil's cheatsheet: extra stops on an ease curve).
 */
export const HEADER_FADE =
  "linear-gradient(to bottom, var(--canvas) calc(100% - 24px), color-mix(in srgb, var(--canvas) 82%, transparent) calc(100% - 17px), color-mix(in srgb, var(--canvas) 50%, transparent) calc(100% - 10px), color-mix(in srgb, var(--canvas) 18%, transparent) calc(100% - 4px), transparent)";

/** "Now" to the minute, as an epoch (T3's useNowMinute gives an ISO minute). */
const useNowMs = () => Date.parse(`${useNowMinute()}:00.000Z`);

export function ChatHeader(props: {
  readonly bot: ChatHeaderBot;
  /** The Bot's slug: a raw chat has none (no menu, no breadcrumb). */
  readonly slug: string | null;
  readonly threadId: string;
  readonly status: ChatStatus | null;
  /** The chat's rows are in and its composer takes typing (ChatView `loaded`). */
  readonly loaded: boolean;
  /** One of the Bot's side chats. */
  readonly sideChat: { readonly title: string } | null;
  /** Before the toggle: a raw chat's safety line (it has no panel to say it in). */
  readonly end?: ReactNode;
}) {
  const shell = useShell();
  const phone = shell.mode === "phone";
  // A Bot's chat that a person can type in asks for its panel's code at the next idle moment, so
  // the first press of the pill draws the panel at once (a slow computer showed loading lines for
  // up to 2 s when the fetch waited for the shell's 5 s fallback, ../details/panelOpener).
  const panel = props.slug !== null;
  useEffect(() => {
    if (props.loaded && panel) preloadBotPanelWhenIdle();
  }, [props.loaded, panel]);
  return phone ? <PhoneChatHeader {...props} /> : <DesktopChatHeader {...props} />;
}

function DesktopChatHeader(props: Parameters<typeof ChatHeader>[0]) {
  const { bot, slug, sideChat } = props;
  const breadcrumb = sideChat !== null && slug !== null;
  const face = <PillFace color={bot.color} shape={bot.shape} size={24} status={props.status} />;
  const trigger = (children: ReactNode, className?: string) =>
    slug === null ? (
      <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>{children}</span>
    ) : (
      <TitleMenu
        name={bot.name}
        slug={slug}
        threadId={props.threadId}
        trigger={
          <MenuTrigger
            render={
              <button
                aria-label={`${bot.name} chats`}
                className={cn(
                  "group/title finger-hit relative inline-flex min-w-0 max-w-full items-center gap-2 rounded-md py-1 ps-1 pe-1.5 text-start outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-row-hover",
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
    // No bar and no divider (Grok; docs/design/grok-visual-gap.md §2): the feed runs 24px up under
    // the header (`-mb-6`) and fades out there. The fade is the header's own background, which stays
    // still while the feed scrolls under it, so nothing repaints per frame (a mask on the scroller
    // would). Clicks in the fade fall through to the feed; only the controls take them.
    // A home chat's header is RoomHeader's three columns: the pill centred while it fits, and when the
    // row is short (a large text size, a narrow pane) it takes the empty start column's room before
    // its name is cut; the end keeps its own. A side chat's breadcrumb runs from the start instead.
    <header
      className={cn(
        "pointer-events-none relative z-10 -mb-6 h-15 shrink-0 items-center gap-2 px-3 sm:ps-4 sm:pe-3",
        breadcrumb ? "flex" : "grid grid-cols-[minmax(0,1fr)_auto_1fr]",
      )}
      data-app-region="chat-header"
      data-testid="chat-header"
      style={{ backgroundImage: HEADER_FADE }}
    >
      {breadcrumb ? (
        <WorkspaceBreadcrumb ariaLabel="Chat" className="pointer-events-auto min-w-0 flex-1">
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
                <span className="truncate text-14.5 font-semibold text-strong" data-testid="side-chat-title" dir="auto">
                  {sideChat.title}
                </span>,
              )}
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      ) : (
        <>
          {/* The Bot's face and name float in a pill (Grok) centred over the chat; a press opens its
              panel, whose header holds the chats menu (features/details/BotPanel). */}
          <span aria-hidden="true" />
          <div className="pointer-events-auto flex min-w-0" data-one-line="" data-testid="chat-header-pill">
            <h1 className="flex min-w-0">
              <PanelPill bot={bot} panel={slug !== null} status={props.status} />
            </h1>
          </div>
        </>
      )}
      {/* One box at the end (the grid's last column): the controls take clicks, the fade does not. */}
      <span className="pointer-events-auto flex items-center justify-end gap-2">
        {props.end}
        {slug === null ? null : <DetailsToggle className={PANEL_CIRCLE} />}
      </span>
    </header>
  );
}

/** The home chat's pill: the face and name, a press toggles the Bot's panel (Grok; also ⌘\\ and ⌘⇧I). */
function PanelPill(props: { readonly bot: ChatHeaderBot; readonly status: ChatStatus | null; readonly panel: boolean }) {
  const shell = useShell();
  const body = (
    <>
      <PillFace color={props.bot.color} shape={props.bot.shape} size={24} status={props.status} />
      <span className="block min-w-0 truncate text-15 font-medium text-strong" data-testid="chat-header-name" dir="auto" title={props.bot.name}>
        {props.bot.name}
      </span>
    </>
  );
  const pill = "inline-flex h-10 min-w-0 items-center gap-2 rounded-full bg-pill ps-2 pe-4";
  if (!props.panel) return <span className={pill}>{body}</span>;
  return (
    <button
      aria-label={`${props.bot.name}: ${shell.detailsOpen ? "hide" : "show"} panel`}
      aria-pressed={shell.detailsOpen}
      className={cn(pill, "press finger-hit relative outline-none transition-colors duration-(--duration-color) hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring")}
      data-testid="chat-pill-toggle"
      onClick={shell.toggleDetails}
      onFocus={preloadBotPanel}
      onPointerEnter={preloadBotPanel}
      onPointerDown={preloadBotPanel}
      type="button"
    >
      {body}
    </button>
  );
}

/**
 * "Copy link to this chat" (FLOW-WALK A20): the address your other devices open it at (remote
 * access's, read while the menu is open), else this one, which works on this computer only, and
 * the toast says so.
 */
function CopyLinkItem() {
  const remote = useLauncherTopic(remoteTopic, true);
  const status = remote.status === "ready" ? remote.value : null;
  // The chat's own path, as the shell shows it (never the router's location: shownPathname.test).
  const path = useShell().pathname;
  const copy = () => {
    const here = new URL(path, window.location.origin).href;
    const away = remoteConfig() !== null ? here : status?.state === "on" && status.urls !== null ? new URL(path, status.urls.web).href : null;
    void navigator.clipboard.writeText(away ?? here).then(
      () => toast(away === null ? { id: "share-link", title: "Link copied", description: "Link works on this computer." } : { id: "share-link", title: "Link copied" }),
      () => toast({ id: "share-link", type: "error", title: "Couldn't copy the link" }),
    );
  };
  return (
    <MenuItem data-testid="chat-share-link" onClick={copy}>
      <LinkIcon />
      Copy link to this chat
    </MenuItem>
  );
}

/** The header's round controls (shell design §3): 36px circles on the pill tint. */
export const PANEL_CIRCLE = "size-9 rounded-full bg-pill text-foreground hover:bg-pill-hover data-pressed:bg-pill-hover [&_svg]:size-4";

/**
 * Share: copy the chat's link, or export the chat or the Bot, as a 36px circle. The Bot panel's top
 * bar mounts it (shell design §4: Share moved out of the chat header); `extra` adds the panel's own
 * items (Duplicate) after these.
 */
export function ChatShareMenu(props: { readonly slug: string; readonly name: string; readonly threadId: string; readonly extra?: ReactNode; readonly className?: string }) {
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            aria-label="Share"
            className={cn(
              "press inline-flex shrink-0 items-center justify-center outline-none transition-colors duration-(--duration-color) focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-pill-hover",
              PANEL_CIRCLE,
              // The 36px circle keeps its look; on a phone an invisible ::after makes it 44px to a finger.
              "relative touch:after:absolute touch:after:-inset-1",
              props.className,
            )}
            data-testid="chat-share"
            type="button"
          />
        }
      >
        <Share2Icon aria-hidden="true" />
      </MenuTrigger>
      <MenuPopup align="end" className="w-60">
        <ShareItems name={props.name} slug={props.slug} threadId={props.threadId} />
        {props.extra}
      </MenuPopup>
    </Menu>
  );
}

/** Share's items: Copy link to this chat, Export chat, Export {Bot}…. */
function ShareItems(props: { readonly slug: string; readonly name: string; readonly threadId: string }) {
  const navigate = useNavigate();
  const exportChat = useExportChat(props.threadId, props.name);
  return (
    <>
      <CopyLinkItem />
      <MenuItem data-testid="chat-share-export-chat" onClick={exportChat}>
        <DownloadIcon />
        Export chat
      </MenuItem>
      <MenuItem data-testid="chat-share-export" onClick={() => void navigate({ to: "/bots/$slug/export", params: { slug: props.slug } })}>
        <UploadIcon />
        Export {props.name}…
      </MenuItem>
    </>
  );
}

type TitleMenuProps = { readonly slug: string; readonly name: string; readonly threadId: string | null; readonly trigger: ReactNode; readonly settings?: boolean };

/**
 * The chats menu: the chats, then New chat and All chats…, the Bot's places and Export chat. A side
 * chat's title opens it; so does the ⌄ by the name in the Bot panel's header, which adds the Bot's
 * settings (`settings`, the panel's old gear). T3's Menu on desktop and tablet; a bottom sheet on a phone.
 */
export function TitleMenu(props: TitleMenuProps) {
  return useShell().mode === "phone" ? <PhoneTitleMenuTrigger {...props} /> : <DesktopTitleMenu {...props} />;
}

/** The phone's trigger: its Menu never opens (`open` stays false); the press opens the bottom sheet instead. */
function PhoneTitleMenuTrigger(props: TitleMenuProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Menu onOpenChange={(next) => (next ? setOpen(true) : undefined)} open={false}>
        {props.trigger}
      </Menu>
      <PhoneTitleMenu onOpenChange={setOpen} open={open} settings={props.settings === true} slug={props.slug} threadId={props.threadId} title={props.name} />
    </>
  );
}

function DesktopTitleMenu(props: TitleMenuProps) {
  const chats = useBotChats(props.slug, { archived: true });
  const exportChat = useExportChat(props.threadId ?? "", props.name);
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
        <MenuSeparator />
        {/* Share's items are the panel's top bar (ChatShareMenu); a side chat's own menu keeps Export chat. */}
        {props.threadId === null ? null : (
          <MenuItem data-testid="title-menu-export" onClick={exportChat}>
            <DownloadIcon /> Export chat
          </MenuItem>
        )}
        {props.settings ? (
          <MenuItem data-testid="title-menu-settings" onClick={() => void navigate({ to: "/bots/$slug/edit", params: { slug: props.slug } })}>
            <Settings2Icon /> {props.name} settings
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

/**
 * The phone header: Back, then the face and name in a pill that opens the Bot's panel sheet (the
 * desktop pill's meaning, Grok's on both); the chats menu is the ⌄ by the name in the sheet's hero.
 */
function PhoneChatHeader(props: Parameters<typeof ChatHeader>[0]) {
  const { bot, slug, sideChat } = props;
  const shell = useShell();
  const fit = usePhoneHeaderFit(true, { name: bot.name, title: sideChat?.title ?? null, access: null });
  const face = <PillFace color={bot.color} shape={bot.shape} size={26} status={props.status} />;
  const named = sideChat !== null ? `${bot.name}, ${sideChat.title}` : bot.name;
  return (
    // Solid canvas down to the pill's bottom, then an 18px fade (a fixed length, so a taller safe-area
    // inset never moves the fade onto the pill: design review of M1).
    <header
      className="pointer-events-none absolute inset-x-0 top-0 z-10 bg-[linear-gradient(to_bottom,var(--canvas)_calc(100%_-_18px),transparent)] px-4 pt-[calc(env(safe-area-inset-top)+10px)] pb-[18px]"
      data-phone-header=""
      data-testid="chat-phone-header"
    >
      <div className="flex items-center gap-2">
        <Button
          aria-label={sideChat !== null && slug ? "Back to the home chat" : "Back"}
          className="pointer-events-auto size-11! rounded-full bg-pill text-strong [--control-icon-color:currentColor] [&_svg]:size-5"
          data-testid="chat-back"
          render={sideChat !== null && slug ? <Link params={{ slug }} to="/bots/$slug" /> : <Link to="/" />}
          size="icon-xl"
          variant="ghost"
        >
          <ChevronLeftIcon />
        </Button>
        {/* The Bot's name has priority: a side chat's title goes second, on its own line, cut or dropped when there is no room. */}
        <span className="flex min-w-0 flex-1" data-testid="chat-header-room" ref={fit.refs.room}>
          <span className="pointer-events-auto inline-flex h-11 max-w-full min-w-0 items-center rounded-full bg-pill" ref={fit.refs.pill}>
            <button
              aria-haspopup={slug === null ? undefined : "dialog"}
              aria-label={slug === null ? named : `${named}: ${shell.detailsOpen ? "hide" : "show"} panel`}
              aria-pressed={slug === null ? undefined : shell.detailsOpen}
              className="press finger-hit relative inline-flex h-full min-w-0 items-center gap-1.5 rounded-full ps-1.5 pe-3.5 text-15 font-semibold text-strong"
              data-one-line=""
              data-testid="chat-pill-toggle"
              disabled={slug === null}
              onClick={shell.toggleDetails}
              onFocus={preloadBotPanel}
              onPointerEnter={preloadBotPanel}
              onPointerDown={preloadBotPanel}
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
            </button>
          </span>
        </span>
        {props.end ? <span className="pointer-events-auto flex min-w-0 shrink">{props.end}</span> : null}
      </div>
    </header>
  );
}

/**
 * The title menu on a phone: the same list as a bottom sheet (rows ≥44px), Handoffs as a group of
 * its own, Export chat kept (a phone header has no Share). A row that goes somewhere closes the
 * panel sheet under it too, so the place it opens is what you see.
 */
function PhoneTitleMenu(props: { readonly slug: string; readonly threadId: string | null; readonly title: string; readonly settings: boolean; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  // The chats are read while the sheet shows, its exit included: dropped as it starts closing, the
  // rows below them would jump up mid-exit.
  const [shown, setShown] = useState(false);
  const chats = useBotChats(props.open || shown ? props.slug : null, { archived: true });
  const places = titleMenuPlaces(useComputerAvailable(props.slug));
  const navigate = useNavigate();
  const shell = useShell();
  const nowMs = useNowMs();
  const close = () => {
    props.onOpenChange(false);
    shell.setDetailsOpen(false);
  };
  const exportChat = useExportChat(props.threadId ?? "", props.title);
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
    <Drawer onOpenChange={props.onOpenChange} onOpenChangeComplete={setShown} open={props.open} swipeDirection="down">
      <DrawerPopup className="max-h-[92dvh]" data-testid="title-menu" side="bottom">
        <DrawerHandle />
        <DrawerTitle className="px-5 pt-3 pb-1 text-base font-semibold text-strong">{props.title}</DrawerTitle>
        {/* One column at most the sheet's width: a long title ("/script {…}") truncates instead of widening every row (FLOW-WALK Polish 10). */}
        <DrawerContent className="grid grid-cols-1 gap-0.5 px-2 pb-[calc(env(safe-area-inset-bottom)+12px)]">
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
          <div aria-hidden="true" className="mx-3 my-1.5 h-px bg-border-soft" />
          {props.threadId === null ? null : (
            <button
              className={ROW}
              data-testid="title-menu-export"
              onClick={() => {
                props.onOpenChange(false);
                exportChat();
              }}
              type="button"
            >
              <DownloadIcon /> Export chat
            </button>
          )}
          {props.settings ? (
            <button
              className={ROW}
              data-testid="title-menu-settings"
              onClick={() => {
                close();
                void navigate({ to: "/bots/$slug/edit", params: { slug: props.slug } });
              }}
              type="button"
            >
              <Settings2Icon /> {props.title} settings
            </button>
          ) : null}
        </DrawerContent>
      </DrawerPopup>
    </Drawer>
  );
}

