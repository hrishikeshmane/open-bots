import { cn } from "@open-bots/bot-ui/lib/utils";

import { registry } from "../../features";
import { useShell } from "./ShellContext";
import { SidebarHeader } from "./Toolbar";

/**
 * Left column (the roster on desktop/tablet, the home screen on phones).
 * The header is the brand row, or the phone home bar (toolbar items, see
 * Toolbar.tsx). Everything else comes from registered sidebar sections:
 *   top     under the brand row (e.g. "new Bot")
 *   main    the scrolling list (roster sections, T3 threads…)
 *   footer  pinned to the bottom (connection, account, settings)
 */
export function Sidebar() {
  const { mode } = useShell();
  const phone = mode === "phone";
  return (
    <nav
      aria-label="Roster"
      className={cn(
        "flex h-full min-h-0 flex-col text-sidebar-foreground",
        phone ? "bg-canvas pt-[calc(env(safe-area-inset-top)+10px)] pb-[calc(env(safe-area-inset-bottom)+16px)]" : "bg-sidebar px-2 pt-3 pb-2.5",
      )}
      data-testid="sidebar"
    >
      <SidebarHeader />
      {registry.sidebar.top.map((section) => (
        <section.component key={section.id} />
      ))}
      <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", phone ? "mt-2 px-2" : "mt-3")}>
        {registry.sidebar.main.map((section) => (
          <section.component key={section.id} />
        ))}
      </div>
      {/* Phones show these in the account sheet (Toolbar.tsx) instead. */}
      {phone ? null : (
        <div className="mt-auto grid min-w-0 grid-cols-1 gap-0.5 border-t border-border-soft pt-2">
          {registry.sidebar.footer.map((section) => (
            <section.component key={section.id} />
          ))}
        </div>
      )}
    </nav>
  );
}

/** Small reusable section heading for sidebar sections ("Pinned", "Bots"…). */
export function SidebarSectionHeading(props: { readonly children: React.ReactNode; readonly action?: React.ReactNode }) {
  return (
    <div className="mt-4 flex items-center px-2.5 pb-1 first:mt-0 max-md:hidden">
      <h2 className="text-[11.5px] font-medium text-faint">{props.children}</h2>
      {props.action ? <div className="ms-auto">{props.action}</div> : null}
    </div>
  );
}
