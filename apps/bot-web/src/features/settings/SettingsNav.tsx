/**
 * Settings' frame and its sections as navigation, in Grok's shape (docs/design/grok-visual-gap.md
 * §8): an 820×600 modal over the page that opened it, the sections down a 188px left column (icon
 * and label, the current one on the row tone; T3's SettingsSidebarNav rows without its sidebar kit
 * and search), the section's title at the top of the page and the close at the corner. Phones: full
 * screen, "Settings" and a 44px close, the sections as chips over the page. Every section link
 * replaces the entry, so one visit is one history entry and Back closes the modal.
 */
import { AppRouteModal, AppRouteModalClose } from "@open-bots/bot-ui/components/AppRouteModal";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { BellIcon, CloudDownloadIcon, GaugeIcon, MonitorIcon, Settings2Icon, ShieldIcon, WrenchIcon, type LucideIcon } from "lucide-react";

import { closeAppModal, modalMayClose } from "../../app/shell/appModal";
import { useShell } from "../../app/shell/ShellContext";
import { SETTINGS_SECTIONS, type SettingsSectionId } from "./sections";

const ICONS: Readonly<Record<SettingsSectionId, LucideIcon>> = {
  general: Settings2Icon,
  computer: MonitorIcon,
  permissions: ShieldIcon,
  notifications: BellIcon,
  usage: GaugeIcon,
  updates: CloudDownloadIcon,
  advanced: WrenchIcon,
};

function SettingsNav(props: { readonly current: SettingsSectionId }) {
  return (
    <div className="grid gap-0.5" data-testid="settings-nav">
      {SETTINGS_SECTIONS.map((section) => {
        const Icon = ICONS[section.id];
        const active = section.id === props.current;
        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-control text-strong dark:bg-row-active" : "text-foreground hover:bg-row-hover",
            )}
            data-section={section.id}
            data-testid="settings-nav-item"
            hash={section.id}
            key={section.id}
            replace
            to="/settings"
          >
            <Icon aria-hidden className={cn("size-[18px] shrink-0", active ? "text-strong" : "text-muted-foreground")} strokeWidth={1.75} />
            <span className="truncate">{section.title}</span>
          </Link>
        );
      })}
    </div>
  );
}

function SectionChips(props: { readonly current: SettingsSectionId }) {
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
    <nav aria-label="Settings sections" ref={row} className="relative -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" data-testid="settings-chips">
      {SETTINGS_SECTIONS.map((section) => (
        <Link
          aria-current={section.id === props.current ? "page" : undefined}
          // The router marks every /settings link current (it ignores the hash): ours says which.
          data-current={section.id === props.current || undefined}
          className={cn(
            "inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-[15px]",
            section.id === props.current ? "bg-strong text-canvas" : "bg-control text-foreground active:bg-row-hover",
          )}
          data-section={section.id}
          data-testid="settings-nav-item"
          hash={section.id}
          key={section.id}
          replace
          to="/settings"
        >
          {section.title}
        </Link>
      ))}
    </nav>
  );
}

/** `/settings`'s modal: the route's component renders it (its route has `staticData.modal`, app/shell/appModal). */
export function SettingsFrame(props: { readonly section: SettingsSectionId; readonly children: ReactNode }) {
  const router = useRouter();
  const phone = useShell().mode === "phone";
  const title = SETTINGS_SECTIONS.find((entry) => entry.id === props.section)?.title ?? "Settings";
  // Another section starts at its top (a row link then scrolls to the row: ./reveal.ts). The
  // router's scroll restoration carries a scroller's offset into the next page unless it is named
  // per section: then only Back brings a section's offset back.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [props.section]);
  return (
    <AppRouteModal
      className="bg-canvas md:h-[min(600px,88vh)] md:max-h-none md:w-[min(820px,92vw)] md:max-w-none md:rounded-[22px] md:border-border-soft dark:md:border-transparent"
      label="Settings"
      onBeforeClose={modalMayClose}
      onClose={() => closeAppModal(router)}
    >
      <div className="relative flex min-h-0 flex-1">
        {phone ? null : (
          <nav aria-label="Settings sections" className="flex w-[188px] shrink-0 flex-col overflow-y-auto bg-sidebar p-2 pt-3">
            <SettingsNav current={props.section} />
          </nav>
        )}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {phone ? (
            <header className="flex h-16 shrink-0 items-center gap-2.5 px-4" data-slot="page-header">
              <h1 className="min-w-0 flex-1 truncate text-[17px] font-medium text-strong">Settings</h1>
              <AppRouteModalClose className="size-11! rounded-full bg-surface" />
            </header>
          ) : (
            <AppRouteModalClose className="absolute end-3 top-3 z-10 size-9! rounded-full text-muted-foreground hover:text-foreground" />
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-scroll-restoration-id={`settings-${props.section}`} data-settings-scroll="" ref={scroller}>
            <div className="flex min-w-0 flex-col gap-7 px-8 pt-7 pb-10 max-md:px-4 max-md:pt-1" data-section={props.section} data-testid="settings">
              {phone ? <SectionChips current={props.section} /> : <h1 className="pe-10 text-[19px] font-medium tracking-[-0.01em] text-strong" data-slot="page-title">{title}</h1>}
              {props.children}
            </div>
          </div>
        </div>
      </div>
    </AppRouteModal>
  );
}
