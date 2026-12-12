import { cn } from "@open-bots/bot-ui/lib/utils";

/**
 * A sidebar section's label ("Work", "Bots", "Group chats", T3's threads; shell design §2): on the desktop
 * 12px medium in the faint tier, 22px above it (8px for the first, under the controls' 14px) and
 * 8px below, inset to the row's text; the phone home keeps its 14px label. The roster labels its
 * sections once the sidebar holds more than one group (bot-kit `showsSectionHeadings`).
 */
export function SidebarSectionHeading(props: { readonly children: React.ReactNode; readonly action?: React.ReactNode; readonly first?: boolean; readonly phone?: boolean }) {
  return (
    <div
      className={cn("flex min-w-0 items-center", props.phone ? cn("px-5 pt-3 pb-0.5", props.first && "pt-0") : cn("px-3 pt-[22px] pb-2", props.first && "pt-2"))}
      data-testid="sidebar-section-label"
    >
      <h2 className={cn("min-w-0 truncate", props.phone ? "text-[14px] leading-5 font-normal text-muted-foreground" : "text-[12px] leading-4 font-medium text-faint")}>{props.children}</h2>
      {props.action ? <div className="ms-auto">{props.action}</div> : null}
    </div>
  );
}
