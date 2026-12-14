import { SidebarFooter, SidebarHeader as SidebarTop } from "@open-bots/bot-ui/components/sidebar";
import { TooltipProvider } from "@open-bots/bot-ui/components/tooltip";
import { attachSidebarTree, SIDEBAR_TREE_PROPS } from "@open-bots/bot-ui/lib/sidebarTree";
import { cn } from "@open-bots/bot-ui/lib/utils";

import { registry } from "../../features";
import { useShell } from "./ShellContext";
import { SidebarHeader } from "./Toolbar";

/**
 * Left column (the roster on desktop/tablet, the home screen on phones; docs/design/shell §2).
 * On phones the header is the home bar (toolbar items, see Toolbar.tsx); desktop
 * and tablet have no brand row. Everything else comes from registered sidebar sections:
 *   top     the header's place (three round controls: this computer, Search, New Bot; the phone's search entry)
 *   main    the scrolling list (roster sections, T3 threads…)
 *   footer  pinned to the bottom (your face and Connect apps)
 * Settings opens as a modal over it (its nav is the modal's), so the roster never swaps out.
 *
 * The rail (shell design §4, `sidebarForm` "rail"): the same sections in their rail form (each
 * reads `useShell().sidebarForm`: avatars only, the "+" and your avatar at the bottom), the list a
 * tree with roving focus (T3's sidebarTree: ↑/↓, Home/End, one Tab stop), and the open form's
 * header kept mounted but `inert` and hidden (T3's collapsed sidebar), so a query survives.
 */
export function Sidebar() {
  const { mode, sidebarForm } = useShell();
  const phone = mode === "phone";
  const rail = sidebarForm === "rail";
  return (
    <nav
      aria-label="Bots"
      className={cn(
        "group/sidebar flex h-full min-h-0 flex-col text-sidebar-foreground",
        phone
          ? "bg-canvas pt-[calc(env(safe-area-inset-top)+10px)] pb-[calc(env(safe-area-inset-bottom)+16px)]"
          : // The calm frame: 12px down and up, 10px in; rows add their own 12px inset. A phone on its
            // side (the tablet layout) keeps its footer above the home indicator (theme.css --safe-bottom).
            cn("bg-sidebar", rail ? "px-2 pt-3 pb-[calc(var(--safe-bottom,0px)+0.625rem)]" : "px-2.5 pt-3 pb-[calc(var(--safe-bottom,0px)+0.75rem)]"),
      )}
      data-form={sidebarForm}
      data-testid="sidebar"
    >
      <SidebarHeader />
      {/* In the rail the header stays mounted (a query and its caret survive ⌘B) but out of reach. */}
      {/* data-app-region: a stable hook for a desktop app's title bar (its rows sit under the window controls). */}
      <SidebarTop className={rail ? "hidden" : "contents"} data-app-region="sidebar-top" hidden={rail} inert={rail}>
        {registry.sidebar.top.map((section) => (
          <section.component key={section.id} />
        ))}
      </SidebarTop>
      {rail ? (
        // T3's tooltip timing for its sidebar rows: a quick first one, the next at once.
        <TooltipProvider closeDelay={0} delay={150} timeout={400}>
          <div
            {...SIDEBAR_TREE_PROPS}
            className="-mx-2 flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto overscroll-contain px-2 pt-0.5 outline-none [scrollbar-width:none]"
            data-testid="rail"
            ref={attachSidebarTree}
          >
            {registry.sidebar.main.map((section) => (
              <section.component key={section.id} />
            ))}
          </div>
          <div className="mt-auto flex flex-col items-center gap-2 pt-2">
            {registry.sidebar.footer.map((section) => (
              <section.component key={section.id} />
            ))}
          </div>
        </TooltipProvider>
      ) : (
        <>
          {/* The first heading 22px under the round controls (14 here, 8 its own), a flat list's
              first row 14px. The rail is another tree, so this list remounts on ⌘B: it comes back
              where it was. */}
          <div
            className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", phone ? "mt-2 px-2" : "mt-3.5")}
            onScroll={(event) => {
              openListScroll = event.currentTarget.scrollTop;
            }}
            ref={restoreOpenListScroll}
            // Never a Tab stop of its own: Chrome makes a scroller focusable, with no ring, when it holds
            // nothing focusable (QA b-16); its rows take the focus and scroll it.
            tabIndex={-1}
          >
            {registry.sidebar.main.map((section) => (
              <section.component key={section.id} />
            ))}
          </div>
          {/* Phones show these in the account sheet (Toolbar.tsx) instead. */}
          {phone ? null : (
            // No rule above it: your face and Connect apps sit on the sidebar itself.
            <SidebarFooter className="mt-auto grid min-w-0 grid-cols-1 gap-0.5 px-0 pt-2 pb-0">
              {registry.sidebar.footer.map((section) => (
                <section.component key={section.id} />
              ))}
            </SidebarFooter>
          )}
        </>
      )}
    </nav>
  );
}

/** The open list's scroll offset, kept across the rail (⌘B) and back. */
let openListScroll = 0;
function restoreOpenListScroll(node: HTMLDivElement | null) {
  if (node !== null) node.scrollTop = openListScroll;
}

/** The section label every sidebar list uses (its own file: rows import it without the registry). */
export { SidebarSectionHeading } from "./SidebarSectionHeading";
