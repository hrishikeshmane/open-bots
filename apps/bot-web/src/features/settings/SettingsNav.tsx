/**
 * Settings' frame (docs/design/shell/README.md §7, settings-plus.md §1.1), for Settings and a Bot's
 * or room's settings alike: one dialog over the page that opened it (920 × 640 at most, the
 * dialog's radius and shadow on `--dialog`), the pages down a 220px left column behind a hairline,
 * the page's title (18 semibold) and its one-line state over the page, the close at the corner.
 * Settings' column is bot-ui's SettingsSidebarNav (T3's, adapted): a search field over the three
 * groups (You, Your Bots, This app), an item's status mark. A Bot's settings keep the plain list.
 * Phones: full screen, a 44px close, the search, then the pages as a row of chips that scrolls. The title and the
 * chips stay put; only the page scrolls, and each page keeps its own scroll while the modal is
 * open. Every page link replaces the entry, so one visit is one history entry and Back closes it.
 *
 * A page change shows the page that was there until the next one has rendered (`shown` trails
 * `current`): the nav answers the click at once, and the page never flashes empty.
 *
 * A page that saves with a button (a Bot's profile) puts it in the frame's footer with
 * `SettingsFrameFooter`: a bar under the page, never over it, shown only while a page has one.
 */
import { AppRouteModal, AppRouteModalClose } from "@open-bots/bot-ui/components/AppRouteModal";
import { SettingsNavStatusDot, SettingsSidebarNav, type SettingsNavGroup, type SettingsNavSearch } from "@open-bots/bot-ui/components/SettingsSidebarNav";
import { CLOSE_BUTTON_CLASS } from "@open-bots/bot-ui/components/dialog";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { createContext, use, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AudioLinesIcon, BellIcon, CpuIcon, DownloadIcon, LaptopIcon, SendIcon, ShieldIcon, UserIcon, WrenchIcon, type LucideIcon } from "lucide-react";

import { closeAppModal, modalMayClose } from "../../app/shell/appModal";
import { useShell } from "../../app/shell/ShellContext";
import { useSettingsStatus } from "./pushAttention";
import { useSettingsTarget } from "./rows";
import { revealRow } from "./reveal";
import { searchSettings, sectionTitle, SETTINGS_GROUPS, SETTINGS_SECTIONS, type SettingsResult, type SettingsSectionId } from "./sections";
import { useShownSections } from "./shown";

export interface FramePage {
  readonly id: string;
  readonly title: string;
  readonly icon: ComponentType<{ readonly className?: string; readonly strokeWidth?: number }>;
  /** A state the owner can fix: the nav's amber mark and line (a chip shows only the dot). */
  readonly status?: string | null;
}

/** What every page link carries; the caller adds where it goes (`to`, `hash`, `search`). */
export interface FrameLinkProps {
  readonly className: string;
  readonly children: ReactNode;
  readonly "aria-current": "page" | undefined;
  readonly "data-current": true | undefined;
  readonly "data-section": string;
  readonly "data-testid": string;
}

export interface FrameTestIds {
  /** The desktop nav, each page link, the phone chips, the page's container. */
  readonly nav: string;
  readonly item: string;
  readonly chips: string;
  readonly page: string;
}

function PageNav(props: { readonly pages: ReadonlyArray<FramePage>; readonly current: string; readonly link: (id: string, link: FrameLinkProps) => ReactElement; readonly testIds: FrameTestIds }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-0.5" data-testid={props.testIds.nav}>
      {props.pages.map((page) => {
        const Icon = page.icon;
        const active = page.id === props.current;
        return (
          <PageLink
            active={active}
            className={cn(
              "flex h-8 items-center gap-2.5 rounded-[10px] px-2.5 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-control text-strong dark:bg-row-active" : "text-foreground hover:bg-row-hover",
            )}
            id={page.id}
            key={page.id}
            link={props.link}
            testId={props.testIds.item}
          >
            <Icon aria-hidden className={cn("size-4 shrink-0", active ? "text-strong" : "text-muted-foreground")} strokeWidth={1.75} />
            <span className="truncate">{page.title}</span>
          </PageLink>
        );
      })}
    </div>
  );
}

function PageLink(props: { readonly id: string; readonly active: boolean; readonly className: string; readonly testId: string; readonly link: (id: string, link: FrameLinkProps) => ReactElement; readonly children: ReactNode }) {
  // The router marks every link to the same path current (it ignores the hash): ours says which.
  return props.link(props.id, {
    "aria-current": props.active ? "page" : undefined,
    "data-current": props.active || undefined,
    "data-section": props.id,
    "data-testid": props.testId,
    className: props.className,
    children: props.children,
  });
}

function PageChips(props: { readonly pages: ReadonlyArray<FramePage>; readonly current: string; readonly label: string; readonly link: (id: string, link: FrameLinkProps) => ReactElement; readonly testIds: FrameTestIds }) {
  const row = useRef<HTMLElement>(null);
  // The current chip in view (the last ones start off the 390px row).
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const nav = row.current;
      const chip = nav?.querySelector<HTMLElement>("[data-current]");
      if (nav && chip) nav.scrollLeft = chip.offsetLeft - (nav.clientWidth - chip.offsetWidth) / 2;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [props.current]);
  return (
    <nav aria-label={props.label} className="flex shrink-0 gap-1.5 overflow-x-auto px-4 pb-3 [scrollbar-width:none]" data-testid={props.testIds.chips} ref={row}>
      {props.pages.map((page) => (
        <PageLink
          active={page.id === props.current}
          className={cn("inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-[15px]", page.id === props.current ? "bg-strong text-canvas" : "bg-pill text-foreground active:bg-pill-hover")}
          id={page.id}
          key={page.id}
          link={props.link}
          testId={props.testIds.item}
        >
          {page.title}
          {page.status ? <SettingsNavStatusDot className="ms-2" /> : null}
        </PageLink>
      ))}
    </nav>
  );
}

/**
 * Each page's scroll while the modal is open: a page you come back to is where you left it, a page
 * you haven't seen starts at its top. Keyed by the page on screen (`shown`), so the offset is put
 * back in the same commit that draws the page.
 */
function usePageScroll(shown: string) {
  const scroller = useRef<HTMLDivElement>(null);
  const offsets = useRef(new Map<string, number>());
  const onScreen = useRef(shown);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element === null || onScreen.current === shown) return;
    onScreen.current = shown;
    element.scrollTop = offsets.current.get(shown) ?? 0;
  }, [shown]);
  const onScroll = () => {
    const element = scroller.current;
    if (element !== null) offsets.current.set(onScreen.current, element.scrollTop);
  };
  return { scroller, onScroll };
}

/** The open frame's footer bar, for SettingsFrameFooter; null outside a frame. */
const FooterSlot = createContext<HTMLElement | null>(null);

/**
 * A page's footer (Cancel, Save): drawn in the frame's bar under the page, so it never covers the
 * page. Outside a frame it stays where it is. A submit button here sits outside its <form> in the
 * DOM: give it `form={formId}` (React's events still reach the form's handlers through the portal).
 */
export function SettingsFrameFooter(props: { readonly children: ReactNode }) {
  const slot = use(FooterSlot);
  return slot === null ? <>{props.children}</> : createPortal(props.children, slot);
}

/** The 36px round close every modal and panel shares (bot-ui dialog.tsx CLOSE_BUTTON_CLASS). */
const CLOSE = CLOSE_BUTTON_CLASS;

/** A settings modal (Settings, a Bot's settings, a room's settings): the route's component renders it (`staticData.modal`, app/shell/appModal). */
export function SettingsModalFrame(props: {
  /** The modal's name: its accessible label and the phone's header ("Settings", "Level Check settings"). */
  readonly label: string;
  /** A line over the nav (desktop): whose settings these are. */
  readonly navLabel?: ReactNode;
  readonly pages: ReadonlyArray<FramePage>;
  /** The pages under headings (Settings' three groups); without it, `pages` as one plain list. */
  readonly groups?: ReadonlyArray<{ readonly id: string; readonly heading: string; readonly pages: ReadonlyArray<FramePage> }>;
  /** A search field over the nav, its results in place of the pages while there is a query. */
  readonly search?: SettingsNavSearch;
  /** The page on screen's one line under its title. */
  readonly subtitle?: ReactNode;
  /** The page the address names (the nav shows it at once) … */
  readonly current: string;
  /** … and the page on screen (its title, its scroll), which trails it until the next one has rendered. */
  readonly shown: string;
  readonly link: (id: string, link: FrameLinkProps) => ReactElement;
  readonly testIds: FrameTestIds;
  readonly children: ReactNode;
}) {
  const router = useRouter();
  const phone = useShell().mode === "phone";
  const title = props.pages.find((page) => page.id === props.shown)?.title ?? props.label;
  const { scroller, onScroll } = usePageScroll(props.shown);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const navGroups: ReadonlyArray<SettingsNavGroup> | null =
    props.groups?.map((group) => ({ id: group.id, heading: group.heading, items: group.pages.map((page) => ({ id: page.id, title: page.title, icon: page.icon, status: page.status ?? null })) })) ?? null;
  const subtitle = props.subtitle ? (
    <p className="text-[13px] text-muted-foreground md:truncate" data-testid={`${props.testIds.page}-subtitle`} title={typeof props.subtitle === "string" ? props.subtitle : undefined}>
      {props.subtitle}
    </p>
  ) : null;
  return (
    <AppRouteModal
      className="bg-dialog md:h-[min(640px,88vh)] md:max-h-none md:w-[min(920px,92vw)] md:max-w-none md:rounded-dialog md:border-transparent md:shadow-dialog"
      label={props.label}
      onBeforeClose={modalMayClose}
      onClose={() => closeAppModal(router)}
    >
      <div className="relative flex min-h-0 flex-1">
        {phone ? null : (
          // The search field is 13px (bot-ui SettingsSidebarNav), and iOS zooms the page into a focused
          // field under 16px: on a touch screen (an iPad, a landscape phone) it reads 16px. The input's own
          // text-[13px] beats theme.css's coarse-pointer floor, so the floor is set here, one level up.
          <nav aria-label={`${props.label} pages`} className="flex w-[220px] shrink-0 flex-col gap-2 overflow-y-auto border-e border-border-soft p-3 pointer-coarse:[&_a]:min-h-11 pointer-coarse:[&_input]:text-base">
            {props.navLabel ? <div className="truncate px-2.5 pt-1 text-[13px] text-muted-foreground">{props.navLabel}</div> : null}
            {navGroups ? (
              <SettingsSidebarNav
                current={props.current}
                groups={navGroups}
                label={`${props.label} pages`}
                link={props.link}
                {...(props.search ? { search: props.search } : {})}
                testIds={{ nav: props.testIds.nav, item: props.testIds.item }}
              />
            ) : (
              <PageNav current={props.current} link={props.link} pages={props.pages} testIds={props.testIds} />
            )}
          </nav>
        )}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {phone ? (
            <>
              <header className="flex h-14 shrink-0 items-center gap-2.5 px-4" data-slot="page-header">
                <h1 className={cn("min-w-0 flex-1 truncate text-[17px] font-medium text-strong", navGroups && "sr-only")}>{props.label}</h1>
                <AppRouteModalClose className={cn(CLOSE, "ms-auto size-11! sm:size-11!")} />
              </header>
              {navGroups && props.search ? (
                // 16px, or iOS zooms the page into the focused search field (the nav above says why here);
                // a 44px pill and clear button under a thumb, as the pages' SearchField (bot-ui's are 34 and 24).
                <div className="shrink-0 px-4 pb-3 [&_div:has(>input)]:h-11 [&_div:has(>input)>button]:-me-3 [&_div:has(>input)>button]:size-11 [&_input]:text-base" data-testid="settings-search-phone">
                  <SettingsSidebarNav current={props.current} groups={[]} label={`${props.label} search`} link={props.link} search={props.search} testIds={{ nav: `${props.testIds.nav}-phone`, item: `${props.testIds.item}-result` }} />
                </div>
              ) : null}
              {props.search && props.search.query.trim() !== "" ? null : (
                <PageChips current={props.current} label={`${props.label} pages`} link={props.link} pages={props.pages} testIds={props.testIds} />
              )}
            </>
          ) : (
            <header className="flex shrink-0 items-start gap-3 ps-7 pe-3 pt-3" data-slot="page-header">
              <div className="min-w-0 flex-1 pt-3 pb-1">
                <h1 className="truncate text-[18px] leading-6 font-semibold tracking-[-0.01em] text-strong" data-slot="page-title">
                  {title}
                </h1>
                {subtitle}
              </div>
              <AppRouteModalClose className={cn(CLOSE, "self-start")} />
            </header>
          )}
          <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", phone && "border-t border-border-soft")} data-settings-scroll="" onScroll={onScroll} ref={scroller}>
            <div className="flex min-w-0 flex-col gap-6 px-7 pt-4 pb-10 max-md:px-4 max-md:pt-4" data-section={props.shown} data-testid={props.testIds.page}>
              {phone && navGroups ? (
                <div className="min-w-0">
                  <h2 className="truncate text-[20px] leading-7 font-semibold text-strong" data-slot="page-title">
                    {title}
                  </h2>
                  {subtitle}
                </div>
              ) : null}
              <FooterSlot value={footer}>{props.children}</FooterSlot>
            </div>
          </div>
          <div
            className="flex shrink-0 items-center justify-end gap-2 border-t border-border-soft px-7 py-3 empty:hidden max-md:px-4 max-md:pb-[calc(var(--safe-bottom,0px)+12px)]"
            data-slot="settings-footer"
            data-testid={`${props.testIds.page}-footer`}
            ref={setFooter}
          />
        </div>
      </div>
    </AppRouteModal>
  );
}

const ICONS: Readonly<Record<SettingsSectionId, LucideIcon>> = {
  general: UserIcon,
  notifications: BellIcon,
  voice: AudioLinesIcon,
  usage: CpuIcon,
  permissions: ShieldIcon,
  channels: SendIcon,
  computer: LaptopIcon,
  updates: DownloadIcon,
  advanced: WrenchIcon,
};

const SETTINGS_TEST_IDS: FrameTestIds = { nav: "settings-nav", item: "settings-nav-item", chips: "settings-chips", page: "settings" };
const settingsPageLink = (id: string, link: FrameLinkProps) => <Link {...link} hash={id} replace to="/settings" />;

/**
 * `/settings`'s dialog: the pages this device shows, in their three groups, with Settings' search
 * (./sections `searchSettings`) and each page's status mark (./pushAttention).
 */
export function SettingsFrame(props: { readonly section: SettingsSectionId; readonly shown: SettingsSectionId; readonly subtitle?: ReactNode; readonly children: ReactNode }) {
  const navigate = useNavigate();
  const sections = useShownSections();
  const status = useSettingsStatus();
  const [query, setQuery] = useState("");
  const target = useSettingsTarget();
  const pages: ReadonlyArray<FramePage> = SETTINGS_SECTIONS.filter((section) => sections.includes(section.id)).map((section) => ({
    id: section.id,
    title: section.title,
    icon: ICONS[section.id],
    status: status[section.id] ?? null,
  }));
  const groups = SETTINGS_GROUPS.map((group) => ({
    id: group.id,
    heading: group.title,
    pages: pages.filter((page) => SETTINGS_SECTIONS.find((section) => section.id === page.id)?.group === group.id),
  })).filter((group) => group.pages.length > 0);
  const results: ReadonlyArray<SettingsResult> = searchSettings(query, sections);
  const pick = (id: string) => {
    const result = results.find((candidate) => candidate.id === id);
    if (result === undefined) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const row = result.kind === "row" ? result.id : null;
    void navigate({ to: "/settings", hash: result.section, search: row === null ? {} : { row }, replace: true, hashScrollIntoView: false });
    // The same row again: the address doesn't change, so light it from here.
    if (row !== null && target.row === row) revealRow(row);
  };
  return (
    <SettingsModalFrame
      current={props.section}
      groups={groups}
      label="Settings"
      link={settingsPageLink}
      pages={pages}
      search={{
        query,
        onQueryChange: setQuery,
        results: results.map((result) => ({ id: result.id, title: result.title, description: result.kind === "page" ? "Page" : sectionTitle(result.section) })),
        onPick: (result) => pick(result.id),
      }}
      shown={props.shown}
      subtitle={props.subtitle}
      testIds={SETTINGS_TEST_IDS}
    >
      {props.children}
    </SettingsModalFrame>
  );
}
