/**
 * The Bot panel (docs/design/grok-visual-gap.md §7, Grok's agent panel): the Bot's face and name,
 * then two tabs. Activity is what it does and what comes next: Needs you, Suggested, its Computer,
 * Routines, Recent (its app receipts), Voice and Permissions. Library is what it keeps: Memory,
 * Files and Chats. Every group is a quiet label over one borderless card, and a group with nothing
 * to say isn't there. The panel arrives with its content in place: nothing in it has an entrance
 * of its own. The tabs stick to the top of the panel once its hero scrolls away, and each tab keeps
 * its place there. A pointer switch slides the tab's pill (transform); the pane swaps at once, and
 * a key switches without the slide. The ⌄ by the Bot's name is the chats menu (the chat header's,
 * features/chat/ChatHeader `TitleMenu`), with the Bot's settings at its end.
 */
import { useAtomValue } from "@effect/atom-react";
import { auditRow } from "@open-bots/bot-kit/connectors";
import { levelOf, PERMISSION_LEVEL_COPY, PERMISSION_LEVELS, isPermissionLevel, type PermissionLevel } from "@open-bots/bot-kit/permissions";
import type { RosterStatus } from "@open-bots/bot-kit/roster";
import { botRoutines } from "@open-bots/bot-kit/routines";
import { voiceLabel } from "@open-bots/bot-kit/voice";
import { BotAvatar, type AvatarState } from "@open-bots/bot-ui/avatar/BotAvatar";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuRadioItemIndicator, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { lastInputWasPointer } from "@open-bots/bot-ui/lib/inputModality";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { chatIdOfSegment } from "@open-bots/bot-kit/bots";
import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { BlocksIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon, Settings2Icon, Volume2Icon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import type { ShellSelection } from "../../app/shell/selection";
import { appModalOf } from "../../app/shell/appModal";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { useComputerAvailable } from "../../connection/launcherComputer";
import { useBotRecord } from "../../lib/bots";
import { readCssDuration } from "../../lib/cssTime";
import { usePermissions } from "../../lib/permissions";
import { revealAppsSection, revealDetailsSection, useBotAccess, useBotAudit } from "../../lib/connectors";
import { boundSurfacesOf, useChannels } from "../channels/store";
import { SURFACE_ICONS } from "../channels/surfaceIcon";
import { formatAuditTime } from "../connectors/AppsDetails";
import { AppMark } from "../connectors/parts";
import { TitleMenu } from "../chat/ChatHeader";
import { FilesSection } from "../files/FilesSection";
import { ChatsSection } from "./ChatsSection";
import { clearPanelTab, requestRoutineDialog, usePanelTabIntent, useRoutineIntent } from "./intents";
import { MemorySection } from "./MemorySection";
import { useRosterSnapshot } from "../roster/useRoster";
import { NeedsYouSection } from "./panelParts";
import { RoutinesSection } from "./RoutinesSection";
import { ScreenSection } from "./ScreenPreview";
import { suggestedSteps, type Readiness, type SuggestionId } from "./suggested";
import { hideSuggestions, useSuggestionsHidden } from "./suggestedHidden";
import { PANEL_ROW, PanelGroup, PanelRow, PanelRowText, PanelTypeContext } from "./ui";
import type { DetailsBot } from "./useDetailsBot";
import { DetailsLoading, useSelectedBot } from "./useSelectedBot";

export type PanelTab = "activity" | "library";

export function BotPanelSection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  return <BotPanel bot={state.bot} key={state.bot.slug} selection={props.selection} />;
}

const PANEL_TABS: ReadonlyArray<{ readonly id: PanelTab; readonly label: string }> = [
  { id: "activity", label: "Activity" },
  { id: "library", label: "Library" },
];

/** What the hero acts out, from the Bot's roster status (as its sidebar row does): a failure asks for you like a card. */
const HERO_STATE: Readonly<Record<RosterStatus, AvatarState>> = { "needs-you": "needs-you", error: "failed", unread: "idle", working: "working", idle: "idle" };

function BotPanel(props: { readonly bot: DetailsBot; readonly selection: ShellSelection }) {
  const { bot, selection } = props;
  const navigate = useNavigate();
  const router = useRouter();
  // The settings modal's code loads while the pointer heads for its row, so it opens with its page drawn.
  const preloadSettings = () => void router.preloadRoute({ to: "/bots/$slug/edit", params: { slug: bot.slug } }).catch(() => {});
  // "All chats…" asks for the Library (./intents): the panel opens on it, or switches to it.
  const tabIntent = usePanelTabIntent();
  const askedTab = tabIntent?.slug === bot.slug ? tabIntent.tab : null;
  const [tab, setTab] = useState<PanelTab>(() => askedTab ?? "activity");
  const place = useTabPlaces(tab);
  // Library mounts ahead of the switch (the pointer heading for its tab, focus on it, or the first
  // idle moment after the panel opens) and stays mounted: its memory and files are read by the time
  // it shows, so it opens on them instead of on "Reading…", and a second visit is instant.
  const [library, setLibrary] = useState(askedTab === "library");
  useLayoutEffect(() => {
    if (askedTab === null) return;
    if (askedTab === "library") setLibrary(true);
    setTab(askedTab);
    clearPanelTab();
  }, [askedTab]);
  useEffect(() => {
    const idle = window.requestIdleCallback?.(() => setLibrary(true), { timeout: 4000 }) ?? window.setTimeout(() => setLibrary(true), 1000);
    return () => (window.cancelIdleCallback ? window.cancelIdleCallback(idle) : window.clearTimeout(idle));
  }, []);
  const pick = (next: PanelTab) => {
    if (next === tab) return;
    place.leave(tab, next);
    if (next === "library") setLibrary(true);
    setTab(next);
  };
  // The palette's "New routine…" / "Edit …" open their dialog from Activity's Routines.
  const intent = useRoutineIntent(bot.slug);
  useEffect(() => {
    if (intent) setTab("activity");
  }, [intent]);
  // A sheet (tablet, phone) is itself the dark surface: its cards go one step lighter to show.
  const sheet = useShell().mode !== "desktop";
  const status = useRosterSnapshot().view.order.find((row) => row.slug === bot.slug)?.status ?? "idle";
  const shownThread = useShownThread(bot);
  return (
    <div
      className={cn("flex flex-col px-1 [--panel-bg:var(--canvas)]", sheet && "[--panel-bg:var(--surface)] dark:[--panel-card:var(--control)]")}
      data-testid="bot-panel"
      style={bot.color ? ({ "--bot": bot.color } as CSSProperties) : undefined}
    >
      <div className="flex flex-col items-center gap-3 px-3 pt-5 pb-4 text-center" data-testid="bot-panel-hero">
        {/* The face opens its Profile (grok-visual-gap §7): where the name, the look and the persona change. */}
        <button
          aria-label={`${bot.name}'s profile`}
          className="press rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="bot-panel-face"
          onClick={() => revealDetailsSection(navigate, bot.slug, "profile")}
          type="button"
        >
          <BotAvatar color={bot.color} seed={bot.slug} shape={bot.shape} size={72} state={HERO_STATE[status]} />
        </button>
        {/* The name stays centred: the chats menu's ⌄ hangs off its end. */}
        <div className="relative max-w-[calc(100%-4rem)]">
          <h2 className="text-[18px] leading-tight font-medium text-balance break-words text-strong">{bot.name}</h2>
          <TitleMenu
            name={bot.name}
            settings
            slug={bot.slug}
            threadId={shownThread}
            trigger={
              <MenuTrigger
                render={
                  <button
                    aria-label={`${bot.name} chats`}
                    className="press absolute start-full top-1/2 ms-0.5 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground outline-none hover:bg-row-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-row-hover"
                    data-testid="bot-panel-chats"
                    type="button"
                  />
                }
              >
                <ChevronDownIcon aria-hidden="true" className="size-4" />
              </MenuTrigger>
            }
          />
        </div>
      </div>
      <div aria-hidden="true" ref={place.sentinel} />
      {/* Stuck at the top once the hero scrolls away; the content fades out under it. */}
      <div className="sticky top-0 z-10 mb-3 bg-(--panel-bg) py-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-(--panel-bg) after:to-transparent">
        <PanelTabs label={`${bot.name}'s panel`} onIntent={(next) => (next === "library" ? setLibrary(true) : undefined)} onPick={pick} tab={tab} />
      </div>
      <TabPane hidden={tab !== "activity"} pane={tab === "activity" ? place.pane : undefined} tab="activity">
        <Activity bot={bot} selection={selection} />
      </TabPane>
      {library ? (
        <TabPane hidden={tab !== "library"} pane={tab === "library" ? place.pane : undefined} tab="library">
          <Library selection={selection} />
        </TabPane>
      ) : null}
      {/* The panel's last row, under either tab: the Bot's settings (its rename lives in Profile). */}
      <div className="mt-6 pb-4">
        <PanelGroup hideLabel label={`${bot.name} settings`} testId="bot-panel-settings">
          <PanelRow
            data-testid="bot-panel-settings-row"
            heading={`${bot.name} settings`}
            icon={<Settings2Icon />}
            onClick={() => void navigate({ to: "/bots/$slug/edit", params: { slug: bot.slug } })}
            onFocus={preloadSettings}
            onPointerEnter={preloadSettings}
          />
        </PanelGroup>
      </div>
    </div>
  );
}

/** Opens the panel for a pending tab intent once its Bot's chat is on screen (no modal over it): the panel then takes the intent. */
export function PanelTabOpener() {
  const intent = usePanelTabIntent();
  const { selection, setDetailsOpen } = useShell();
  // A route modal (Settings, New Bot) over the chat: the panel waits until it closes (app/shell/appModal).
  const modalOpen = useRouterState({ select: (state) => state.matches.some((match) => appModalOf(match) !== null) });
  const settled = intent !== null && !modalOpen;
  const onScreen = settled && selection.kind === "bot" && selection.slug === intent.slug;
  useEffect(() => {
    // Another page took over before the panel could open: the ask is stale.
    if (settled && !onScreen) clearPanelTab();
    else if (onScreen) setDetailsOpen(true);
  }, [settled, onScreen, setDetailsOpen]);
  return null;
}

/** One tab's content, kept mounted while hidden. It swaps in at once: switched tens of times a day, only the tab's pill moves. */
function TabPane(props: { readonly tab: PanelTab; readonly hidden: boolean; readonly pane: RefObject<HTMLDivElement | null> | undefined; readonly children: ReactNode }) {
  return (
    <div
      className="flex flex-col gap-6"
      data-tab={props.tab}
      data-testid="bot-panel-pane"
      hidden={props.hidden}
      ref={props.pane}
    >
      {props.children}
    </div>
  );
}

/**
 * Activity | Library as one segmented pill (Grok's): the two halves are equal, so the selected
 * pill slides between them on `transform` alone, in 180ms (`--duration-popover`, Grok's
 * selection slide) on `--ease-in-out` (it moves on screen). A key
 * (the group's arrows) switches at once ([data-pointer-motion]); reduced motion jumps.
 */
function PanelTabs(props: { readonly tab: PanelTab; readonly label: string; readonly onPick: (tab: PanelTab) => void; readonly onIntent: (tab: PanelTab) => void }) {
  const index = PANEL_TABS.findIndex((entry) => entry.id === props.tab);
  return (
    <ToggleGroup
      aria-label={props.label}
      className="relative mx-auto grid grid-cols-2 gap-0 rtl:[--tab-dir:-1]"
      data-testid="bot-panel-tabs"
      onValueChange={(value) => {
        const next = PANEL_TABS.find((entry) => entry.id === value[0]);
        if (next) props.onPick(next.id);
      }}
      value={[props.tab]}
      variant="pill"
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 start-0 w-1/2 rounded-full bg-control transition-transform duration-(--duration-popover) ease-(--ease-in-out) motion-reduce:transition-none"
        data-pointer-motion=""
        data-testid="bot-panel-tab-indicator"
        style={{ transform: `translateX(calc(var(--tab-dir, 1) * ${index * 100}%))` }}
      />
      {PANEL_TABS.map((entry) => (
        <Toggle
          className="h-[26px] min-w-0 rounded-full! bg-transparent px-2 text-[14px] max-md:h-11 transition-colors duration-(--duration-color) hover:bg-transparent hover:text-foreground data-pressed:bg-transparent"
          data-pointer-motion=""
          data-testid={`bot-panel-tab-${entry.id}`}
          key={entry.id}
          onFocus={() => props.onIntent(entry.id)}
          onPointerDown={() => props.onIntent(entry.id)}
          onPointerEnter={() => props.onIntent(entry.id)}
          value={entry.id}
        >
          {entry.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

/** The chat on screen (the shell's shown page, so the one behind a route modal): the side chat its path names, else the Bot's home chat. */
function useShownThread(bot: DetailsBot): string | null {
  const parts = useShell().pathname.split("/");
  const segment = parts[1] === "bots" && parts[3] === "chats" && parts[4] ? parts[4] : null;
  if (segment === null) return bot.homeThread?.id ?? null;
  try {
    return chatIdOfSegment(decodeURIComponent(segment));
  } catch {
    return null;
  }
}

/** The nearest ancestor that scrolls (the desktop pane's, a sheet's content). */
function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement ?? null; node !== null; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

/**
 * Each tab's place in the panel's scroller. Above the point where the tabs stick, a switch leaves
 * the view where it is (the tabs never jump from under the pointer); once they are stuck, each tab
 * comes back to where it was, or to its top. The new pane is at least the scroller's height there,
 * so the stuck place is always reachable.
 */
function useTabPlaces(tab: PanelTab): { readonly sentinel: RefObject<HTMLDivElement | null>; readonly pane: RefObject<HTMLDivElement | null>; readonly leave: (from: PanelTab, to: PanelTab) => void } {
  const sentinel = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const places = useRef<Partial<Record<PanelTab, number>>>({});
  const target = useRef<{ readonly top: number; readonly stuck: boolean } | null>(null);
  const leave = (from: PanelTab, to: PanelTab) => {
    const scroller = scrollerOf(sentinel.current);
    if (scroller === null || sentinel.current === null) return;
    const top = scroller.scrollTop;
    const stickAt = sentinel.current.getBoundingClientRect().top - scroller.getBoundingClientRect().top + top;
    places.current[from] = top;
    const stuck = top >= stickAt - 1;
    target.current = { top: stuck ? Math.max(stickAt, places.current[to] ?? stickAt) : top, stuck };
  };
  useLayoutEffect(() => {
    const next = target.current;
    target.current = null;
    const scroller = scrollerOf(sentinel.current);
    if (next === null || scroller === null) return;
    if (next.stuck && pane.current !== null) pane.current.style.minHeight = `${scroller.clientHeight}px`;
    scroller.scrollTop = next.top;
  }, [tab]);
  return { sentinel, pane, leave };
}

function Activity(props: { readonly bot: DetailsBot; readonly selection: ShellSelection }) {
  const { bot, selection } = props;
  const computer = useComputerAvailable(bot.slug);
  return (
    <>
      <NeedsYouSection selection={selection} />
      <Suggested bot={bot} />
      {/* Only where this install has a computer for Bots (not macOS today): no "Computer is off" tile. */}
      {computer === true ? (
        <PanelGroup label="Computer">
          <ScreenSection selection={selection} variant="panel" />
        </PanelGroup>
      ) : null}
      <RoutinesSection selection={selection} variant="panel" />
      <Recent slug={bot.slug} />
      <Voice slug={bot.slug} />
      <Permissions slug={bot.slug} />
    </>
  );
}

/** Reads what Suggested decides on: apps, routines and channels, each null until known. */
function useReadiness(bot: DetailsBot): Readiness {
  const onComputer = !useIsPhoneCredential();
  const access = useBotAccess(bot.slug);
  const list = useAtomValue(t3.routines.listAtom(bot.environmentId));
  const channels = useChannels();
  return {
    onComputer,
    apps: access === null ? null : access.apps.length,
    routines: list.status === "loading" || list.status === "error" ? null : botRoutines(list.routines, bot.projectId).length,
    channels:
      channels.status === "ready" && channels.list !== null
        ? { bound: boundSurfacesOf(channels, bot.slug).length > 0, connected: channels.list.surfaces.filter((view) => view.connected).map((view) => view.surface) }
        : null,
  };
}

const SUGGESTION_ICON: Readonly<Record<SuggestionId, ReactNode>> = {
  "connect-apps": <BlocksIcon />,
  "create-routine": <ClockIcon />,
  "add-to-slack": <SURFACE_ICONS.slack />,
  "add-to-telegram": <SURFACE_ICONS.telegram />,
};

function Suggested(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const navigate = useNavigate();
  const readiness = useReadiness(bot);
  const hidden = useSuggestionsHidden(bot.slug);
  const group = useRef<HTMLElement>(null);
  const steps = hidden ? [] : suggestedSteps(readiness);
  if (steps.length === 0) return null;
  const run = (id: SuggestionId) => {
    if (id === "connect-apps") revealAppsSection(navigate, bot.slug);
    else if (id === "create-routine") requestRoutineDialog({ slug: bot.slug, routineId: "new" });
    else void navigate({ to: "/settings", hash: id === "add-to-telegram" ? "telegram" : "slack" });
  };
  return (
    <PanelGroup
      action={
        <button
          // A phone gets a 44px tall hit area around the same 28px label.
          className="press relative h-7 rounded-full px-2 text-[13.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:after:absolute max-md:after:inset-x-0 max-md:after:top-1/2 max-md:after:h-11 max-md:after:-translate-y-1/2"
          data-testid="suggested-hide"
          onClick={() => collapseThen(group.current, () => hideSuggestions(bot.slug))}
          type="button"
        >
          Hide
        </button>
      }
      label="Suggested"
      ref={group}
      testId="details-suggested"
    >
      {steps.map((step) => (
        <PanelRow data-suggestion={step.id} data-testid="suggested-row" heading={step.title} icon={SUGGESTION_ICON[step.id]} key={step.id} onClick={() => run(step.id)} />
      ))}
    </PanelGroup>
  );
}

/**
 * A group leaving the panel steps out of the layout where it is drawn and fades (--duration-exit),
 * while everything under it in the panel glides up into its place (transform, --duration-enter,
 * --ease-out): the leaveRow pattern, nothing animates a height. Then `done` removes it. A key press,
 * reduced motion or no element: `done` at once.
 */
function collapseThen(element: HTMLElement | null, done: () => void): void {
  const root = element?.closest<HTMLElement>("[data-testid=bot-panel]") ?? null;
  if (element === null || root === null || !lastInputWasPointer() || window.matchMedia("(prefers-reduced-motion: reduce)").matches || typeof element.animate !== "function") return done();
  const below: Array<{ readonly element: HTMLElement; readonly top: number }> = [];
  for (let level: HTMLElement | null = element; level !== null && level !== root; level = level.parentElement) {
    for (let next = level.nextElementSibling; next instanceof HTMLElement; next = next.nextElementSibling) below.push({ element: next, top: next.getBoundingClientRect().top });
  }
  const styles = getComputedStyle(document.documentElement);
  const easing = styles.getPropertyValue("--ease-out").trim() || "cubic-bezier(0.23, 1, 0.32, 1)";
  const exitMs = readCssDuration("--duration-exit", 150, styles);
  Object.assign(element.style, { position: "absolute", top: `${element.offsetTop}px`, left: `${element.offsetLeft}px`, width: `${element.offsetWidth}px`, pointerEvents: "none" });
  element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: exitMs, easing, fill: "forwards" });
  for (const { element: moved, top } of below) {
    const offset = top - moved.getBoundingClientRect().top;
    if (Math.abs(offset) >= 0.5) moved.animate([{ transform: `translateY(${offset}px)` }, { transform: "none" }], { duration: readCssDuration("--duration-enter", 200, styles), easing });
  }
  window.setTimeout(done, exitMs);
}

/** What it did through its apps lately (the connectors audit: its receipts), newest first. */
function Recent(props: { readonly slug: string }) {
  const navigate = useNavigate();
  const audit = useBotAudit(props.slug, 3, 30_000);
  const entries = "value" in audit ? (audit.value?.entries ?? []) : [];
  if (entries.length === 0) return null;
  const open = () => void navigate({ to: "/bots/$slug/apps/activity", params: { slug: props.slug } });
  return (
    <PanelGroup label="Recent" testId="details-recent">
      {entries.map((entry, index) => {
        const row = auditRow(entry, index);
        return (
          <PanelRow
            data-testid="recent-row"
            end={<span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{formatAuditTime(row.at)}</span>}
            heading={`${row.app}: ${row.action}`}
            icon={<AppMark size={16} slug={row.appSlug ?? "other"} />}
            key={row.key}
            onClick={open}
            subtitle={<span className={row.tone === "bad" ? "text-error-foreground" : row.tone === "warning" ? "text-warning-foreground" : undefined}>{row.label}</span>}
          />
        );
      })}
    </PanelGroup>
  );
}

/** The voice it reads its replies in (BotState `voice`), set in Bot settings › Profile. */
function Voice(props: { readonly slug: string }) {
  const navigate = useNavigate();
  const { record } = useBotRecord(props.slug);
  if (record === null) return null;
  const voice = record.state?.voice ?? null;
  return (
    <PanelGroup label="Voice" testId="details-voice">
      <PanelRow
        data-testid="voice-row"
        end={
          <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
            <span className="truncate">{voice === null ? "Default" : voiceLabel(voice)}</span>
            <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0" />
          </span>
        }
        heading="Read aloud"
        icon={<Volume2Icon />}
        onClick={() => revealDetailsSection(navigate, props.slug, "profile")}
      />
    </PanelGroup>
  );
}

/** How long the row says it saved before the ⌄ comes back. */
const SAVED_MS = 1600;

/**
 * How much it does without asking (bot-kit permissions; the launcher keeps it): the row opens the
 * three levels, and a change says so in place, the ⌄ becoming a check for a moment. Read from the
 * tab's one permissions store (lib/permissions), so the panel opens on the level it already knows
 * and the chat's safety line follows the change. A phone's token can't change it: the row opens
 * Settings › Permissions there.
 */
function Permissions(props: { readonly slug: string }) {
  const navigate = useNavigate();
  const phone = useIsPhoneCredential();
  const { view, error, save } = usePermissions();
  const [pending, setPending] = useState<PermissionLevel | null>(null);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), SAVED_MS);
    return () => clearTimeout(timer);
  }, [saved]);
  if (view === null) return null;
  const level = pending ?? levelOf(view, props.slug);
  const control = phone ? null : launcherControlClient();
  const heading = PERMISSION_LEVEL_COPY[level].line;
  if (control === null) {
    return (
      <PanelGroup label="Permissions" testId="details-permissions">
        <PanelRow data-level={level} data-testid="permissions-row" heading={heading} onClick={() => void navigate({ to: "/settings", hash: "bot-permissions" })} title={PERMISSION_LEVEL_COPY[level].summary} />
      </PanelGroup>
    );
  }
  const choose = (next: PermissionLevel) => {
    if (next === levelOf(view, props.slug)) return;
    setPending(next);
    setSaved(false);
    setFailed(false);
    void (async () => {
      const result = await control.permissions.setBot(props.slug, next);
      await save(Promise.resolve(result));
      setPending(null);
      if (result.ok) setSaved(true);
      else setFailed(true);
    })();
  };
  return (
    <PanelGroup label="Permissions" testId="details-permissions">
      <Menu>
        <MenuTrigger
          render={<button className={PANEL_ROW} data-level={level} data-saved={saved || undefined} data-testid="permissions-row" title={PERMISSION_LEVEL_COPY[level].summary} type="button" />}
        >
          <PanelRowText heading={heading} subtitle={failed ? <span className="text-error-foreground">{`Couldn't save that${error ? ` (${error})` : ""}`}</span> : undefined} />
          {/* The ⌄ and the check share one spot and crossfade: nothing moves when it saves. */}
          <span aria-hidden="true" className="grid size-4 shrink-0 *:col-start-1 *:row-start-1 *:transition-opacity *:duration-(--duration-color)">
            <ChevronDownIcon className={cn("size-4 text-muted-foreground", saved && "opacity-0")} />
            <CheckIcon className={cn("size-4 text-success-foreground", !saved && "opacity-0")} data-testid="permissions-saved" />
          </span>
          <span aria-live="polite" className="sr-only">
            {saved ? "Saved" : ""}
          </span>
        </MenuTrigger>
        <MenuPopup align="end" className="w-64" data-testid="permissions-menu">
          <MenuRadioGroup
            onValueChange={(next) => {
              if (isPermissionLevel(next)) choose(next);
            }}
            value={level}
          >
            {PERMISSION_LEVELS.map((option) => (
              <MenuRadioItem closeOnClick data-testid={`permissions-level-${option}`} key={option} value={option}>
                <span className="flex items-center gap-2">
                  {/* The row's own words: one name for each level, in the row and in its menu. */}
                  <span className="min-w-0 flex-1">{PERMISSION_LEVEL_COPY[option].line}</span>
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
    </PanelGroup>
  );
}

/** What it keeps: its memory, the files it made and got, and its chats (each section's own rows). */
function Library(props: { readonly selection: ShellSelection }) {
  return (
    // The sections are T3's settings markup: in the panel their headings read as group labels, their
    // cards lose the border and the hairlines between their rows (the grey card is the edge), and
    // their rows take the panel's type.
    <PanelTypeContext value={true}>
      <div className="flex flex-col gap-6 [--panel-row-hover:color-mix(in_srgb,var(--foreground)_6%,transparent)] [--panel-row-press:color-mix(in_srgb,var(--foreground)_10%,transparent)] [&_[data-settings-scroll-target]_h2]:text-[13.5px] [&_[data-settings-scroll-target]_h2]:font-normal [&_[data-settings-scroll-target]_h2]:text-muted-foreground [&_[data-slot=settings-group]]:rounded-[16px] [&_[data-slot=settings-group]]:border-0 [&_[data-slot=settings-group]]:bg-[var(--panel-card,var(--bot-bubble))] [&_[data-slot=settings-group]]:shadow-none [&_[data-slot=settings-group]>*+*]:border-t-0 [&_[data-testid=memory-featured]>*+*]:border-t-0">
        <MemorySection selection={props.selection} variant="panel" />
        <FilesSection selection={props.selection} variant="panel" />
        <ChatsSection selection={props.selection} variant="panel" />
      </div>
    </PanelTypeContext>
  );
}
