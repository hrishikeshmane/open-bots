/**
 * Settings' frame in Grok's shape (docs/design/grok-visual-gap.md §8; remeasured at the shots' real
 * 23pt scale, Grok's window is 900×665 with a 1px edge), for Settings and a Bot's settings alike: a
 * modal over the page that opened it, the pages down a 197px left column in the page's own tone
 * behind a hairline (icon and label, the current one on the row tone; T3's SettingsSidebarNav rows
 * without its sidebar kit and search), the page's title over the page and the close at the corner.
 * Phones: full screen, the modal's name and a 44px close, the pages as chips. The title and the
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
import { CLOSE_BUTTON_CLASS } from "@open-bots/bot-ui/components/dialog";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useRouter } from "@tanstack/react-router";
import { createContext, use, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BellIcon, CloudDownloadIcon, GaugeIcon, MonitorIcon, Settings2Icon, ShieldIcon, WrenchIcon, type LucideIcon } from "lucide-react";

import { closeAppModal, modalMayClose } from "../../app/shell/appModal";
import { useShell } from "../../app/shell/ShellContext";
import { SETTINGS_SECTIONS, type SettingsSectionId } from "./sections";

export interface FramePage {
  readonly id: string;
  readonly title: string;
  readonly icon: ComponentType<{ readonly className?: string; readonly strokeWidth?: number }>;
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
          className={cn("inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-[15px]", page.id === props.current ? "bg-strong text-canvas" : "bg-control text-foreground active:bg-row-hover")}
          id={page.id}
          key={page.id}
          link={props.link}
          testId={props.testIds.item}
        >
          {page.title}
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
  return (
    <AppRouteModal
      className="bg-canvas md:h-[min(665px,88vh)] md:max-h-none md:w-[min(900px,92vw)] md:max-w-none md:rounded-[14px] md:border-border-soft"
      label={props.label}
      onBeforeClose={modalMayClose}
      onClose={() => closeAppModal(router)}
    >
      <div className="relative flex min-h-0 flex-1">
        {phone ? null : (
          <nav aria-label={`${props.label} pages`} className="flex w-[197px] shrink-0 flex-col gap-2 overflow-y-auto border-e border-border-soft p-2 pt-3">
            {props.navLabel ? <div className="truncate px-2.5 pt-1 text-[13px] text-muted-foreground">{props.navLabel}</div> : null}
            <PageNav current={props.current} link={props.link} pages={props.pages} testIds={props.testIds} />
          </nav>
        )}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {phone ? (
            <>
              <header className="flex h-16 shrink-0 items-center gap-2.5 px-4" data-slot="page-header">
                <h1 className="min-w-0 flex-1 truncate text-[17px] font-medium text-strong">{props.label}</h1>
                <AppRouteModalClose className={cn(CLOSE, "size-11! sm:size-11!")} />
              </header>
              <PageChips current={props.current} label={`${props.label} pages`} link={props.link} pages={props.pages} testIds={props.testIds} />
            </>
          ) : (
            <header className="flex shrink-0 items-center gap-3 ps-8 pe-3 pt-3" data-slot="page-header">
              <h1 className="min-w-0 flex-1 truncate pt-4 pb-1 text-[19px] font-medium tracking-[-0.01em] text-strong" data-slot="page-title">
                {title}
              </h1>
              <AppRouteModalClose className={cn(CLOSE, "self-start")} />
            </header>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-settings-scroll="" onScroll={onScroll} ref={scroller}>
            <div className="flex min-w-0 flex-col gap-7 px-8 pt-5 pb-10 max-md:px-4 max-md:pt-1" data-section={props.shown} data-testid={props.testIds.page}>
              <FooterSlot value={footer}>{props.children}</FooterSlot>
            </div>
          </div>
          <div
            className="flex shrink-0 items-center justify-end gap-2 border-t border-border-soft px-8 py-3 empty:hidden max-md:px-4 max-md:pb-[calc(var(--safe-bottom,0px)+12px)]"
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
  general: Settings2Icon,
  computer: MonitorIcon,
  permissions: ShieldIcon,
  notifications: BellIcon,
  usage: GaugeIcon,
  updates: CloudDownloadIcon,
  advanced: WrenchIcon,
};

const SETTINGS_PAGES: ReadonlyArray<FramePage> = SETTINGS_SECTIONS.map((section) => ({ id: section.id, title: section.title, icon: ICONS[section.id] }));
const SETTINGS_TEST_IDS: FrameTestIds = { nav: "settings-nav", item: "settings-nav-item", chips: "settings-chips", page: "settings" };
const settingsPageLink = (id: string, link: FrameLinkProps) => <Link {...link} hash={id} replace to="/settings" />;

/** `/settings`'s modal (Grok's Settings): the sections as its pages. */
export function SettingsFrame(props: { readonly section: SettingsSectionId; readonly shown: SettingsSectionId; readonly children: ReactNode }) {
  return (
    <SettingsModalFrame current={props.section} label="Settings" link={settingsPageLink} pages={SETTINGS_PAGES} shown={props.shown} testIds={SETTINGS_TEST_IDS}>
      {props.children}
    </SettingsModalFrame>
  );
}
