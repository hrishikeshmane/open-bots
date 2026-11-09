import { TooltipProvider } from "@open-bots/bot-ui/components/tooltip";
import { attachSidebarTree, SIDEBAR_TREE_PROPS } from "@open-bots/bot-ui/lib/sidebarTree";
import { cn } from "@open-bots/bot-ui/lib/utils";

import { registry } from "../../features";
import { useShell } from "./ShellContext";
import { SidebarHeader } from "./Toolbar";

/**
 * Left column (the roster on desktop/tablet, the home screen on phones).
 * On phones the header is the home bar (toolbar items, see Toolbar.tsx); desktop
 * and tablet have no brand row (shell design §1). Everything else comes from
 * registered sidebar sections:
 *   top     the header's place (the Search field and "+", the phone's search entry)
 *   main    the scrolling list (roster sections, T3 threads…)
 *   footer  pinned to the bottom (the owner row)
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
          : // Grok's frame: rows 12px in from each edge, the header and footer controls 16px in (and 16px up).
            cn("bg-sidebar", rail ? "px-2 pt-3 pb-2.5" : "px-3 pt-[13px] pb-4"),
      )}
      data-form={sidebarForm}
      data-testid="sidebar"
    >
      <SidebarHeader />
      {/* In the rail the header stays mounted (a query and its caret survive ⌘B) but out of reach. */}
      {/* data-app-region: a stable hook for a desktop app's title bar (its rows sit under the window controls). */}
      <div className={rail ? "hidden" : "contents"} data-app-region="sidebar-top" hidden={rail} inert={rail}>
        {registry.sidebar.top.map((section) => (
          <section.component key={section.id} />
        ))}
      </div>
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
          {/* The first row 16px under the header's buttons (Grok: 65px from the window's top). The
              rail is another tree, so this list remounts on ⌘B: it comes back where it was. */}
          <div
            className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", phone ? "mt-2 px-2" : "mt-4")}
            onScroll={(event) => {
              openListScroll = event.currentTarget.scrollTop;
            }}
            ref={restoreOpenListScroll}
          >
            {registry.sidebar.main.map((section) => (
              <section.component key={section.id} />
            ))}
          </div>
          {/* Phones show these in the account sheet (Toolbar.tsx) instead. */}
          {phone ? null : (
            // No rule above it (Grok): the owner row sits on the sidebar itself.
            <div className="mt-auto grid min-w-0 grid-cols-1 gap-0.5 pt-3">
              {registry.sidebar.footer.map((section) => (
                <section.component key={section.id} />
              ))}
            </div>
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

/**
 * A sidebar section's label ("Daily", "Projects"…, T3's threads): 13px in the muted colour with
 * 8px above it, inset to the faces; none above the first. The roster labels its sections only
 * once the user named one (bot-kit `showsSectionHeadings`): without, one flat list, as Grok's.
 */
export function SidebarSectionHeading(props: { readonly children: React.ReactNode; readonly action?: React.ReactNode; readonly first?: boolean; readonly phone?: boolean }) {
  return (
    <div className={cn("flex min-w-0 items-center", props.phone ? "px-5 pt-3 pb-0.5" : "px-2 pt-2 pb-0.5", props.first && "pt-0")} data-testid="sidebar-section-label">
      <h2 className={cn("min-w-0 truncate font-normal text-muted-foreground", props.phone ? "text-[14px] leading-5" : "text-[13px] leading-[18px]")}>{props.children}</h2>
      {props.action ? <div className="ms-auto">{props.action}</div> : null}
    </div>
  );
}
