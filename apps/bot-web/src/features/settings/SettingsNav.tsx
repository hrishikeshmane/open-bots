/**
 * The Settings sections as navigation. Desktop and tablet: the sidebar shows them in place of
 * the roster on /settings (the `settings` sidebar slot), as T3's AppSidebarLayout swaps in its
 * SettingsSidebarNav. Ours follows that nav's rows (icon, label, the current one filled) but is
 * written here: T3's imports its `ui/sidebar` kit, settings search and scope stores, none of which
 * we copy. Phones: the same list as a row of chips at the top of the page.
 */
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { ArrowLeftIcon, BellIcon, BotIcon, InfoIcon, MessagesSquareIcon, Settings2Icon, ShieldIcon, SmartphoneIcon, WrenchIcon, type LucideIcon } from "lucide-react";

import { SETTINGS_SECTIONS, settingsSectionOf, type SettingsSectionId } from "./sections";

const ICONS: Readonly<Record<SettingsSectionId, LucideIcon>> = {
  general: Settings2Icon,
  providers: BotIcon,
  notifications: BellIcon,
  channels: MessagesSquareIcon,
  phone: SmartphoneIcon,
  safety: ShieldIcon,
  advanced: WrenchIcon,
  about: InfoIcon,
};

export function SettingsSidebarNav() {
  const current = settingsSectionOf(useLocation({ select: (location) => location.hash }));
  return (
    <div className="grid gap-0.5" data-testid="settings-nav">
      <Link className="mb-2 flex h-8 items-center gap-2 rounded-lg px-2.5 text-sm text-muted-foreground hover:bg-row-hover hover:text-foreground" data-testid="settings-nav-back" to="/">
        <ArrowLeftIcon className="size-4" />
        Back
      </Link>
      {SETTINGS_SECTIONS.map((section) => {
        const Icon = ICONS[section.id];
        const active = section.id === current;
        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-row-active font-medium text-strong shadow-row" : "text-foreground hover:bg-row-hover",
            )}
            data-section={section.id}
            data-testid="settings-nav-item"
            activeOptions={{ includeHash: true }}
          hash={section.id}
            key={section.id}
            to="/settings"
          >
            <Icon className={cn("size-4 shrink-0", active ? "text-strong" : "text-muted-foreground")} />
            {section.title}
          </Link>
        );
      })}
    </div>
  );
}

export function SectionChips(props: { readonly current: SettingsSectionId }) {
  const row = useRef<HTMLElement>(null);
  // The current chip in view (Safety, Advanced and About start off the 390px row).
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const nav = row.current;
      const chip = nav?.querySelector<HTMLElement>("[data-current]");
      if (nav && chip) nav.scrollLeft = chip.offsetLeft - (nav.clientWidth - chip.offsetWidth) / 2;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [props.current]);
  return (
    <nav aria-label="Settings sections" ref={row} className="relative -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" data-testid="settings-chips">
      {SETTINGS_SECTIONS.map((section) => (
        <Link
          aria-current={section.id === props.current ? "page" : undefined}
          // The router marks every /settings link current (it ignores the hash): ours says which.
          data-current={section.id === props.current || undefined}
          className={cn(
            "inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm",
            section.id === props.current ? "bg-strong text-canvas" : "bg-control text-foreground active:bg-row-hover",
          )}
          data-section={section.id}
          data-testid="settings-nav-item"
          activeOptions={{ includeHash: true }}
          hash={section.id}
          key={section.id}
          to="/settings"
        >
          {section.title}
        </Link>
      ))}
    </nav>
  );
}
