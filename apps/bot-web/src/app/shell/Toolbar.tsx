import { Button } from "@open-bots/bot-ui/components/button";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { SearchIcon, UserRoundIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useActiveEnvironment } from "../../connection/hooks";
import { registry } from "../../features";
import { BrandMark } from "./BrandMark";
import { formatChord } from "./shortcuts";
import type { LayoutMode } from "./layout";
import { useShell } from "./ShellContext";

/**
 * A roster-header button that follows the layout: a 28px icon button in the
 * desktop/tablet brand row, a 44px floating circle ("fab") in the phone home bar.
 */
export function ToolbarButton(props: {
  readonly label: string;
  /** The tooltip, when it says more than the label (a shortcut). */
  readonly title?: string;
  readonly mode: LayoutMode;
  readonly onClick?: () => void;
  readonly render?: React.ReactElement;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const phone = props.mode === "phone";
  return (
    <Button
      aria-label={props.label}
      // size-11! keeps 44px between Tailwind's sm (640px) and the phone cutoff (768px).
      // Desktop: Grok's round 32px buttons in T3's control colours (calm-ui §1.1).
      className={cn(phone ? "size-11! rounded-full bg-surface text-strong shadow-float [&_svg]:size-5" : "size-8 rounded-full bg-control text-muted-foreground hover:bg-row-hover hover:text-foreground", props.className)}
      onClick={props.onClick}
      size={phone ? "icon-xl" : "icon-sm"}
      title={props.title ?? props.label}
      variant={phone ? "ghost" : "ghost-muted"}
      {...(props.render ? { render: props.render } : {})}
    >
      {props.children}
    </Button>
  );
}

/**
 * Default phone home-bar start item: the account avatar. It opens the account
 * sheet, which holds the sidebar footer sections (connection, settings…) that
 * phones do not show inline. A feature registering a `start` toolbar item
 * (e.g. a real account/profile button) replaces this.
 */
function AccountButton({ mode }: { readonly mode: LayoutMode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ToolbarButton label="Account" mode={mode} onClick={() => setOpen(true)}>
        <UserRoundIcon />
      </ToolbarButton>
      <Drawer onOpenChange={setOpen} open={open} swipeDirection="down">
        <DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]" side="bottom">
          <DrawerHandle />
          <div className="flex items-center px-5 pt-4 pb-2">
            <DrawerTitle className="text-lg font-semibold text-strong">Account</DrawerTitle>
            <SheetDone className="ms-auto" mode={mode} onDone={() => setOpen(false)} />
          </div>
          <DrawerContent className="grid content-start gap-1 px-3 pb-2" data-testid="account-sheet" onClick={() => setOpen(false)}>
            {registry.sidebar.footer.map((section) => (
              <section.component key={section.id} />
            ))}
          </DrawerContent>
        </DrawerPopup>
      </Drawer>
    </>
  );
}

/** The mockup's "Done" pill that closes drawers and sheets. It dips on press, then the sheet goes. */
export function SheetDone(props: { readonly mode: LayoutMode; readonly onDone: () => void; readonly className?: string }) {
  return (
    <button
      className={cn(
        "press rounded-full font-semibold text-strong",
        props.mode === "phone" ? "h-11 px-3.5 text-[15px]" : "h-8 bg-control px-3 text-[13px]",
        props.className,
      )}
      data-testid="sheet-done"
      onClick={props.onDone}
      type="button"
    >
      Done
    </button>
  );
}

/** Brand row (desktop/tablet) or home bar (phone) at the top of the roster. */
export function SidebarHeader() {
  const { mode, openPalette } = useShell();
  const unpaired = useActiveEnvironment() === null;
  const start = registry.toolbar.start;
  const end = registry.toolbar.end;
  const search = (
    <ToolbarButton label="Search and commands" mode={mode} onClick={openPalette} title={`Search and commands (${formatChord("mod+k")})`}>
      <SearchIcon />
    </ToolbarButton>
  );
  if (mode === "phone") {
    return (
      <div className="flex h-13 shrink-0 items-center gap-2.5 px-4" data-testid="home-bar">
        {start.length > 0 ? start.map((item) => <item.component key={item.id} mode={mode} />) : <AccountButton mode={mode} />}
        {/* Before pairing, "+" leads nowhere: the home's first-run screen has the one action. Search
            is the home's own field ("Search Bots and messages"), so no second icon here (simplify-v04
            change 4). */}
        {unpaired ? null : (
          <div className="ms-auto flex items-center gap-2.5">
            {end.map((item) => (
              <item.component key={item.id} mode={mode} />
            ))}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 ps-2.5 pe-0.5" data-testid="brand-row">
      {start.map((item) => (
        <item.component key={item.id} mode={mode} />
      ))}
      <Link className="flex min-w-0 items-center gap-2" to="/">
        <BrandMark className="size-5" />
        <span className="truncate text-sm font-semibold tracking-tight text-strong">OpenBots</span>
      </Link>
      {/* Search, then New (Grok's order): two round buttons and nothing else. */}
      <div className="ms-auto flex items-center gap-1.5">
        {search}
        {end.map((item) => (
          <item.component key={item.id} mode={mode} />
        ))}
      </div>
    </div>
  );
}
