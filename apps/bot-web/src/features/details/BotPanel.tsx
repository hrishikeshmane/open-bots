/**
 * The Bot panel (shell design §4): everything about one Bot, in one place. Its face (a tap opens
 * the avatar picker under the name), its name and role, then three tabs. Details is what needs you
 * and what it works with: Waiting for you, its routines, Model and Apps, its chats and
 * files. Computer is its browser (unit S6's tab, ./mounts). Advanced is the settings, grouped: This
 * Bot, Access, Reach it from, In the sidebar, Actions. A row shows its value and opens its editor
 * one level deeper, a sub-page inside the panel (./panelPages) under Back and its title in the
 * panel's header row (app/shell/DetailsPane). Where the panel is lives in ./panelNav, so a
 * `/bots/$slug/edit?section=` link, the palette and the header all reach the same place.
 *
 * Motion: the tab's pill slides (transform, --duration-enter, --ease-in-out) and the page under it
 * rises in; a sub-page enters from 24px along the reading direction with a fade (--duration-enter,
 * --ease-out). From the keyboard nothing moves (<html data-modality>); reduced motion keeps the fades.
 */
import { PERMISSION_LEVEL_COPY } from "@open-bots/bot-kit/permissions";
import type { RosterStatus } from "@open-bots/bot-kit/roster";
import { voiceLabel } from "@open-bots/bot-kit/voice";
import { BotAvatar, type AvatarState } from "@open-bots/bot-ui/avatar/BotAvatar";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { PencilIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import type { ShellSelection } from "../../app/shell/selection";
import { appModalOf } from "../../app/shell/appModal";
import { useShell } from "../../app/shell/ShellContext";
import { useIsPhoneCredential } from "../../connection/control";
import { useComputerAvailable, useLauncherComputer } from "../../connection/launcherComputer";
import { useBotRecord } from "../../lib/bots";
import { useBotChats } from "../../lib/bots/chats";
import { useBotAccess } from "../../lib/connectors";
import { useBotFiles } from "../../lib/files";
import { usePermissions } from "../../lib/permissions";
import { levelOf } from "@open-bots/bot-kit/permissions";
import { useBotRules } from "../../lib/savedRules";
import { AvatarPicker } from "../bots/Avatar";
import { DeleteDialog, DuplicateDialog, useAvatarSave, useToggleHidden } from "../bots/EditBotPage";
import { boundSurfacesOf, useChannels } from "../channels/store";
import { AppMark } from "../connectors/parts";
import { useRosterSnapshot } from "../roster/useRoster";
import { useRoutineIntent } from "./intents";
import { BotModelPicker, ComputerTab, SHOW_FALLBACK_ROW } from "./mounts";
import {
  cancelPanelReset,
  clearPanelOpening,
  leavePanel,
  peekPanelPlace,
  schedulePanelReset,
  setPanelPlace,
  usePanelOpening,
  usePanelPlace,
  type PanelPageId,
  type PanelPlace,
  type PanelTab,
} from "./panelNav";
import { PANEL_PAGE_COMPONENTS, PANEL_PAGE_TITLES } from "./panelPages";
import { NeedsYouSection } from "./panelParts";
import { RoutinesSection } from "./RoutinesSection";
import { TemplateUpdateLine } from "./TemplateUpdate";
import { PageTitleContext, PanelGroup, PanelValueRow } from "./ui";
import type { DetailsBot } from "./useDetailsBot";
import { DetailsLoading, useSelectedBot } from "./useSelectedBot";

export function BotPanelSection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  const slug = props.selection.kind === "bot" ? props.selection.slug : "";
  const place = usePanelPlace(slug);
  // A bot.json that doesn't read: its repair view is the Profile page (features/bots/EditBotPage).
  if (state.status === "invalid" && place.page === "profile") return <SubPage bot={null} place={place} selection={props.selection} slug={slug} />;
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  return <BotPanel bot={state.bot} key={state.bot.slug} selection={props.selection} />;
}

const PANEL_TABS: ReadonlyArray<{ readonly id: PanelTab; readonly label: string }> = [
  { id: "details", label: "Details" },
  { id: "computer", label: "Computer" },
  { id: "advanced", label: "Advanced" },
];

/** What the face acts out, from the Bot's roster status (as its sidebar row does): a failure asks for you like a card. */
const HERO_STATE: Readonly<Record<RosterStatus, AvatarState>> = { "needs-you": "needs-you", error: "failed", unread: "idle", working: "working", idle: "idle" };

function BotPanel(props: { readonly bot: DetailsBot; readonly selection: ShellSelection }) {
  const { bot, selection } = props;
  const place = usePanelPlace(bot.slug);
  // Closed, it opens on Details next time (a deep link may land elsewhere).
  // Deferred: a remount at once (React's StrictMode, a sheet's handoff) keeps the place.
  useEffect(() => {
    cancelPanelReset(bot.slug);
    return () => schedulePanelReset(bot.slug);
  }, [bot.slug]);
  // The palette's "New routine…" / "Edit …" open their dialog from Details' Routines.
  const intent = useRoutineIntent(bot.slug);
  useEffect(() => {
    if (intent !== null && (place.tab !== "details" || place.page !== null)) setPanelPlace({ ...place, tab: "details", page: null });
  }, [intent, place]);
  // Computer mounts the first time it is shown, then stays (its frames keep).
  const [computerSeen, setComputerSeen] = useState(place.tab === "computer");
  useEffect(() => {
    if (place.tab === "computer") setComputerSeen(true);
  }, [place.tab]);
  const scroll = useScrollMemory(place);
  const pick = (tab: PanelTab) => {
    if (tab === place.tab) return;
    setPanelPlace({ ...place, tab, page: null });
  };
  // Esc pops the sub-page, ahead of the frame's own Esc (the column's closes the panel, a sheet's
  // dismisses itself at the document): only for a key in the panel, its header's Back or the page
  // itself, never one a popup or dialog over it owns. With no sub-page open, the frame closes the panel.
  const page = place.page;
  useEffect(() => {
    if (page === null) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      const inPanel = target === null || target === document.body || target.closest("[data-testid=bot-panel], [data-testid=panel-back]") !== null;
      if (!inPanel || document.querySelector("[data-slot=alert-dialog-popup], [data-slot=dialog-popup]") !== null) return;
      event.preventDefault();
      event.stopPropagation();
      leavePanel(() => setPanelPlace({ ...peekPanelPlace()!, page: null }));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [page]);
  const sheet = useShell().mode !== "desktop";
  return (
    <div
      className={cn("flex flex-col [--panel-bg:var(--canvas)]", sheet && "[--panel-bg:var(--surface)]")}
      data-testid="bot-panel"
      ref={scroll.root}
      style={bot.color ? ({ "--bot": bot.color } as CSSProperties) : undefined}
    >
      {place.page !== null ? <SubPage bot={bot} place={place} selection={selection} slug={bot.slug} /> : null}
      <div className="flex flex-col" data-testid="bot-panel-root" hidden={place.page !== null}>
        <Head bot={bot} />
        <PanelTabs label={`${bot.name}'s panel`} onPick={pick} tab={place.tab} />
        <TabPane hidden={place.tab !== "details"} tab="details">
          <DetailsTab bot={bot} selection={selection} />
        </TabPane>
        {computerSeen || place.tab === "computer" ? (
          <TabPane hidden={place.tab !== "computer"} tab="computer">
            <ComputerTab selection={selection} variant="panel" />
          </TabPane>
        ) : null}
        <TabPane hidden={place.tab !== "advanced"} tab="advanced">
          <AdvancedTab bot={bot} />
        </TabPane>
      </div>
      <ActionDialogs bot={bot} place={place} />
    </div>
  );
}

/** Each tab's and the root's place in the panel's scroller: a sub-page opens at its top, Back returns to the row. */
function useScrollMemory(place: PanelPlace) {
  const root = useRef<HTMLDivElement>(null);
  const saved = useRef(0);
  const opener = useRef<string | null>(null);
  const lastPage = useRef<PanelPageId | null>(place.page);
  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current);
    const was = lastPage.current;
    lastPage.current = place.page;
    if (scroller === null || was === place.page) return;
    if (was === null && place.page !== null) {
      scroller.scrollTop = 0;
    } else if (place.page === null) {
      scroller.scrollTop = saved.current;
      // Back lands on the row that opened the page (keyboard users keep their place).
      const row = opener.current === null ? null : root.current?.querySelector<HTMLElement>(`[data-page="${opener.current}"]`);
      if (row && document.activeElement?.closest("[data-testid=bot-panel]") !== null) row.focus({ preventScroll: true });
    }
  }, [place.page]);
  // Remember where the root was, and which row opened the page, just before a sub-page opens.
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const note = (event: Event) => {
      const row = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-page]");
      if (row === null || row === undefined) return;
      opener.current = row.dataset.page ?? null;
      saved.current = scrollerOf(element)?.scrollTop ?? 0;
    };
    element.addEventListener("click", note, true);
    return () => element.removeEventListener("click", note, true);
  }, []);
  return { root };
}

/** The nearest ancestor that scrolls (the desktop pane's, a sheet's content). */
function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement ?? null; node !== null; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

/** The face, its name and its role. On the computer the face opens the avatar picker card in its place; a tap applies, Done or Esc closes it. */
function Head(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const phone = useIsPhoneCredential();
  const status = useRosterSnapshot().view.order.find((row) => row.slug === bot.slug)?.status ?? "idle";
  const [picking, setPicking] = useState(false);
  // The look on screen leads the save (a tap applies at once); the record catches up.
  const [shown, setShown] = useState<{ readonly shape: string; readonly color: string } | null>(null);
  const { record } = useBotRecord(bot.slug);
  const save = useAvatarSave(bot.slug);
  const shape = shown?.shape ?? bot.shape;
  const color = shown?.color ?? bot.color;
  const face = <BotAvatar color={color} seed={bot.slug} shape={shape} size={80} state={HERO_STATE[status]} />;
  const done = () => {
    setPicking(false);
    // Back on the face it came from (the card's own controls are gone).
    requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-testid=bot-panel-face]")?.focus({ preventScroll: true }));
  };
  // The picker card (the avatars unit's) takes the face's place: its avatar on top is the preview.
  const card =
    picking && record?.spec ? (
      <div
        className="enter-rise w-full rounded-card border border-group-border bg-group p-4"
        data-testid="bot-panel-avatar"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          done();
        }}
      >
        <AvatarPicker
          color={color ?? record.spec.avatar.color}
          onChange={(avatar) => {
            setShown(avatar);
            save({ ...record.spec!.avatar, ...avatar });
          }}
          shape={(shape ?? record.spec.avatar.shape) as Parameters<typeof AvatarPicker>[0]["shape"]}
        />
        <button
          className="press mx-auto mt-3 flex h-8 items-center rounded-full bg-pill px-4 text-[13px] font-medium text-foreground outline-none hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring max-md:h-11"
          data-testid="bot-panel-avatar-done"
          onClick={done}
          type="button"
        >
          Done
        </button>
      </div>
    ) : null;
  return (
    <div className="flex flex-col items-center px-3 pt-1 pb-5 text-center" data-testid="bot-panel-hero">
      {card ?? (phone ? (
        <span data-testid="bot-panel-face">{face}</span>
      ) : (
        <button
          aria-expanded={false}
          aria-label={`Change ${bot.name}'s look`}
          className="group/face press relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="bot-panel-face"
          onClick={() => setPicking(true)}
          title="Change its look"
          type="button"
        >
          {face}
          {/* The pencil mark shows on hover and on keyboard focus, and always under a finger (no hover there). */}
          <span
            aria-hidden="true"
            className="absolute -end-1 -bottom-1 grid size-[30px] place-items-center rounded-full bg-strong text-background opacity-0 shadow-popover transition-opacity duration-(--duration-color) group-hover/face:opacity-100 group-focus-visible/face:opacity-100 pointer-coarse:opacity-100"
            data-testid="bot-panel-face-edit"
          >
            <PencilIcon className="size-3.5" />
          </span>
        </button>
      ))}
      <h2 className="mt-3 w-full truncate text-[18px] leading-6 font-semibold text-strong" data-testid="bot-panel-name" title={bot.name}>
        {bot.name}
      </h2>
      {bot.role ? (
        <p className="mt-0.5 w-full truncate text-[13px] text-muted-foreground" data-testid="bot-panel-role" title={bot.role}>
          {bot.role}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Details · Computer · Advanced as one segmented control (bot-ui toggle-group): the three are equal,
 * so the active fill slides between them on `transform` (--duration-enter, --ease-in-out). A key
 * (the group's arrows) switches at once ([data-pointer-motion]); reduced motion jumps.
 */
function PanelTabs(props: { readonly tab: PanelTab; readonly label: string; readonly onPick: (tab: PanelTab) => void }) {
  const index = PANEL_TABS.findIndex((entry) => entry.id === props.tab);
  return (
    <div className="sticky top-0 z-10 mb-4 bg-(--panel-bg) px-2 py-1.5">
      <ToggleGroup
        aria-label={props.label}
        className="relative mx-auto grid w-full max-w-[16.5rem] grid-cols-3 gap-0 rtl:[--tab-dir:-1]"
        data-testid="bot-panel-tabs"
        variant="default"
        onValueChange={(value) => {
          const next = PANEL_TABS.find((entry) => entry.id === value[0]);
          if (next) leavePanel(() => props.onPick(next.id));
        }}
        value={[props.tab]}
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-0 start-0 w-1/3 rounded-[10px] bg-control transition-transform duration-(--duration-enter) ease-(--ease-in-out) motion-reduce:transition-none"
          data-pointer-motion=""
          data-testid="bot-panel-tab-indicator"
          style={{ transform: `translateX(calc(var(--tab-dir, 1) * ${index * 100}%))` }}
        />
        {PANEL_TABS.map((entry) => (
          <Toggle
            className="relative h-8 min-w-0 rounded-[10px]! bg-transparent px-2 text-[14px] font-medium text-muted-foreground transition-colors duration-(--duration-color) hover:bg-transparent hover:text-foreground data-pressed:bg-transparent data-pressed:text-strong max-md:h-11"
            data-pointer-motion=""
            data-testid={`bot-panel-tab-${entry.id}`}
            key={entry.id}
            value={entry.id}
          >
            {entry.label}
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** One tab's content, kept mounted while hidden. Shown, it rises in (the pointer's switch only). */
function TabPane(props: { readonly tab: PanelTab; readonly hidden: boolean; readonly children: ReactNode }) {
  return (
    <div className="enter-rise flex flex-col gap-6 px-2 pb-6" data-pointer-motion="" data-tab={props.tab} data-testid="bot-panel-pane" hidden={props.hidden}>
      {props.children}
    </div>
  );
}

/** A sub-page: its editor, one level deeper (Back and its title are the header row's). */
function SubPage(props: { readonly bot: DetailsBot | null; readonly place: PanelPlace; readonly selection: ShellSelection; readonly slug: string }) {
  const { place } = props;
  const page = place.page!;
  const Page = PANEL_PAGE_COMPONENTS[page];
  const back = () => leavePanel(() => setPanelPlace({ ...place, page: null }));
  const fallback: DetailsBot | null = props.bot;
  // The row that opened it is hidden now: the focus moves into the page, so Esc and Tab start here.
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body || element.current?.closest("[data-testid=bot-panel]")?.contains(active)) element.current?.focus({ preventScroll: true });
  }, [page]);
  return (
    <div
      ref={element}
      tabIndex={-1}
      className="flex flex-col gap-6 px-2 pt-2 pb-6 outline-none transition-[opacity,translate] duration-(--duration-enter) ease-(--ease-out) starting:translate-x-6 starting:opacity-0 motion-reduce:transition-opacity rtl:starting:-translate-x-6 [&_[data-settings-scroll-target]_h2]:text-[12px] [&_[data-settings-scroll-target]_h2]:font-medium [&_[data-settings-scroll-target]_h2]:text-muted-foreground [&_[data-slot=settings-group]]:rounded-group [&_[data-slot=settings-group]]:border-group-border [&_[data-slot=settings-group]]:bg-group [&_[data-slot=settings-group]]:shadow-none [&_[data-testid=bot-voice-select]]:min-w-0 [&_[data-testid=bot-voice-select]]:flex-1"
      data-page={page}
      data-pointer-motion=""
      data-testid="bot-panel-subpage"
      key={page}
    >
      {/* The header says the title: a section of the same name doesn't say it again (./ui PaneSection). */}
      <PageTitleContext value={PANEL_PAGE_TITLES[page]}>
        {fallback === null ? (
          PANEL_PAGE_COMPONENTS.profile === Page ? <ProfileRepair back={back} slug={props.slug} /> : null
        ) : (
          <Page back={back} bot={fallback} selection={props.selection} />
        )}
      </PageTitleContext>
    </div>
  );
}

/** The repair view of a Bot whose bot.json doesn't read (no DetailsBot to hand). */
function ProfileRepair(props: { readonly slug: string; readonly back: () => void }) {
  const Profile = PANEL_PAGE_COMPONENTS.profile;
  // The form parts read only the slug; the rest of DetailsBot isn't there for an unreadable Bot.
  return <Profile back={props.back} bot={{ slug: props.slug } as DetailsBot} selection={{ kind: "bot", slug: props.slug }} />;
}

const open = (slug: string, tab: PanelTab, page: PanelPageId) => setPanelPlace({ slug, tab, page, dialog: null });

/** Details: what needs you, its routines, what it works with, what it keeps, and a newer template when there is one. */
function DetailsTab(props: { readonly bot: DetailsBot; readonly selection: ShellSelection }) {
  const { bot, selection } = props;
  return (
    <>
      <NeedsYouSection selection={selection} />
      <RoutinesSection selection={selection} variant="panel" />
      <WorksWith bot={bot} />
      <Library bot={bot} />
      <TemplateUpdateLine slug={bot.slug} />
    </>
  );
}

function WorksWith(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const access = useBotAccess(bot.slug);
  const apps = access?.apps ?? [];
  return (
    <PanelGroup label="Works with" testId="details-works-with">
      <PanelValueRow control={<BotModelPicker bot={bot} />} label="Model" testId="works-with-model" />
      {SHOW_FALLBACK_ROW ? <PanelValueRow control={<BotModelPicker bot={bot} role="fallback" />} label="Fallback" testId="works-with-fallback" /> : null}
      <div data-page="apps">
        <PanelValueRow
          label="Apps"
          onClick={() => open(bot.slug, "details", "apps")}
          testId="works-with-apps"
          title={access?.line}
          value={
            apps.length === 0 ? (
              access?.state === "paused" ? "Paused" : "None yet"
            ) : (
              <span className="flex items-center gap-1" data-testid="works-with-app-marks">
                {apps.slice(0, 4).map((app) => (
                  <AppMark key={app.slug} size={16} slug={app.slug} />
                ))}
                {apps.length > 4 ? <span className="tabular-nums">+{apps.length - 4}</span> : null}
              </span>
            )
          }
        />
      </div>
    </PanelGroup>
  );
}

/** What it keeps: Chats (with New chat) and Files. */
function Library(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const chats = useBotChats(bot.slug, { archived: true });
  const phone = useIsPhoneCredential();
  const out = useBotFiles(bot.slug, "out");
  const inbox = useBotFiles(bot.slug, "inbox", { enabled: !phone });
  const chatCount = chats.chats.length + chats.archived.length;
  const fileCount = (out.list.status === "ready" ? out.list.files.length : 0) + (inbox.list.status === "ready" ? inbox.list.files.length : 0);
  const filesKnown = out.list.status === "ready";
  return (
    <PanelGroup label="Library" testId="details-library">
      {/* Always there: with one chat it is where a new one starts (the header's chats menu is a side chat's). */}
      <div data-page="chats">
        <PanelValueRow label="Chats" onClick={() => open(bot.slug, "details", "chats")} testId="library-chats" value={chatCount >= 2 ? <span className="tabular-nums">{chatCount}</span> : "New chat"} />
      </div>
      <div data-page="files">
        <PanelValueRow label="Files" onClick={() => open(bot.slug, "details", "files")} testId="library-files" value={filesKnown ? <span className="tabular-nums">{fileCount === 0 ? "None yet" : fileCount}</span> : null} />
      </div>
    </PanelGroup>
  );
}

/** A row of the Advanced tab that opens one of its sub-pages. */
function PageRow(props: { readonly slug: string; readonly page: PanelPageId; readonly label: string; readonly value?: ReactNode }) {
  return (
    <div data-page={props.page}>
      <PanelValueRow label={props.label} onClick={() => open(props.slug, "advanced", props.page)} testId={`advanced-${props.page}`} value={props.value} />
    </div>
  );
}

/** Advanced: every setting, grouped, each row with its value. */
function AdvancedTab(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const { slug } = bot;
  const phone = useIsPhoneCredential();
  const { record } = useBotRecord(slug);
  const { view: permissions } = usePermissions();
  const level = permissions === null ? null : levelOf(permissions, slug);
  const rules = useBotRules(slug);
  const activeRules = rules.view?.status === "ok" ? rules.view.rules.filter((rule) => rule.suspended === null).length : null;
  const computerAvailable = useComputerAvailable(slug) === true;
  const voice = record?.state?.voice ?? null;
  const placement = record?.state?.placement;
  const sidebarValue = [placement?.section, placement?.pinned ? "Pinned" : null].filter(Boolean).join(" · ") || "No section";
  return (
    <>
      <PanelGroup label="This Bot" testId="advanced-group-this-bot">
        <PageRow label="Profile" page="profile" slug={slug} />
        <PageRow label="Instructions" page="instructions" slug={slug} />
        <PageRow label="Memory" page="memory" slug={slug} />
        <PageRow label="Skills" page="skills" slug={slug} />
        <PageRow label="Helpers" page="helpers" slug={slug} />
        <PageRow label="Pages" page="pages" slug={slug} />
      </PanelGroup>
      <PanelGroup label="Access" testId="advanced-group-access">
        <PageRow label="Permissions" page="permissions" slug={slug} value={level === null ? null : PERMISSION_LEVEL_COPY[level].line} />
        <PageRow label="Saved rules" page="rules" slug={slug} value={activeRules === null ? null : activeRules === 0 ? "None" : <span className="tabular-nums">{activeRules}</span>} />
        <PageRow label="Its folder" page="folder" slug={slug} value="Its own folder" />
        {computerAvailable ? <ComputerRow slug={slug} /> : null}
      </PanelGroup>
      <PanelGroup label="Reach it from" testId="advanced-group-reach">
        <ChannelRows slug={slug} />
        <PageRow label="Notifications" page="notifications" slug={slug} />
        <PageRow label="Read replies aloud" page="voice" slug={slug} value={voice === null ? "Same as Settings" : voiceLabel(voice)} />
      </PanelGroup>
      <PanelGroup label="In the sidebar" testId="advanced-group-sidebar">
        <PageRow label="Section, tag and pin" page="sidebar" slug={slug} value={sidebarValue} />
      </PanelGroup>
      {phone ? null : <Actions bot={bot} />}
    </>
  );
}

function ComputerRow(props: { readonly slug: string }) {
  const computer = useLauncherComputer(props.slug);
  const info = computer.status === "ready" || computer.status === "error" ? computer.info : null;
  return <PageRow label="Computer" page="computer" slug={props.slug} value={info === null ? null : info.enabled ? "On" : "Off"} />;
}

/** Slack and Telegram: whether this Bot answers there; both are set up in Settings › Channels. */
function ChannelRows(props: { readonly slug: string }) {
  const navigate = useNavigate();
  const channels = useChannels();
  const bound = channels.status === "ready" ? boundSurfacesOf(channels, props.slug) : null;
  const value = (surface: "slack" | "telegram") => (bound === null ? null : bound.includes(surface) ? "Added" : "Not added");
  return (
    <>
      <PanelValueRow label="Slack" onClick={() => void navigate({ to: "/settings", hash: "slack" })} testId="advanced-slack" value={value("slack")} />
      <PanelValueRow label="Telegram" onClick={() => void navigate({ to: "/settings", hash: "telegram" })} testId="advanced-telegram" value={value("telegram")} />
    </>
  );
}

/** Duplicate, Export, Hide and Delete (the roster's row menu has them too). */
function Actions(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const navigate = useNavigate();
  const { directory, record } = useBotRecord(bot.slug);
  const hidden = useToggleHidden(directory, record);
  const dialog = (which: "duplicate" | "delete") => setPanelPlace({ slug: bot.slug, tab: "advanced", page: null, dialog: which });
  return (
    <PanelGroup label="Actions" testId="advanced-group-actions">
      <PanelValueRow chevron={false} label="Duplicate…" onClick={() => dialog("duplicate")} testId="open-duplicate" />
      <PanelValueRow chevron={false} label="Export…" onClick={() => void navigate({ to: "/bots/$slug/export", params: { slug: bot.slug } })} testId="open-export" />
      <PanelValueRow chevron={false} label={hidden.hidden ? "Show in the sidebar" : "Hide from the sidebar"} onClick={() => void hidden.toggle()} testId="toggle-hidden" />
      <PanelValueRow chevron={false} label={`Delete ${bot.name}…`} onClick={() => dialog("delete")} testId="open-delete" title={`Delete ${bot.name}`} tone="danger" />
    </PanelGroup>
  );
}

/** Duplicate and Delete, open while the place says so (Actions, Share, `/bots/$slug/duplicate`, `/delete`). */
function ActionDialogs(props: { readonly bot: DetailsBot; readonly place: PanelPlace }) {
  const { directory, record } = useBotRecord(props.bot.slug);
  if (record === null) return null;
  const set = (dialog: "duplicate" | "delete" | null) => setPanelPlace({ ...props.place, dialog });
  return (
    <>
      <DuplicateDialog directory={directory} onOpenChange={(next) => set(next ? "duplicate" : null)} open={props.place.dialog === "duplicate"} record={record} />
      <DeleteDialog directory={directory} onOpenChange={(next) => set(next ? "delete" : null)} open={props.place.dialog === "delete"} record={record} />
    </>
  );
}

/** Opens the panel for a pending request once its Bot's chat is on screen (no modal over it): the panel then shows the place. */
export function PanelOpener() {
  const opening = usePanelOpening();
  const { selection, setDetailsOpen } = useShell();
  // A route modal (Settings, New Bot) over the chat: the panel waits until it closes (app/shell/appModal).
  const modalOpen = useRouterState({ select: (state) => state.matches.some((match) => appModalOf(match) !== null) });
  const settled = opening !== null && !modalOpen;
  const onScreen = settled && selection.kind === "bot" && selection.slug === opening;
  useEffect(() => {
    if (!settled) return;
    // Another page took over before the panel could open: the ask is stale.
    if (onScreen) setDetailsOpen(true);
    clearPanelOpening();
  }, [settled, onScreen, setDetailsOpen]);
  return null;
}
