import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronLeftIcon, PanelRightIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { hasBotPanel } from "./panel";
import { useShell } from "./ShellContext";
import { formatChord } from "./shortcuts";

/**
 * The desktop toggle that was focused when it was pressed from the keyboard unmounts (the other one
 * takes the corner): the one that mounts next takes the focus (design review of M1).
 */
let focusNextToggle = false;

/**
 * The Bot panel's toggle (⌘\). It sits at the end of the page header while the panel is closed and
 * in the panel's own header row while the desktop panel is open, so it stays in the window's
 * corner (T3's layout controls do the same).
 */
export function DetailsToggle(props: { readonly className?: string }) {
  const shell = useShell();
  const phone = shell.mode === "phone";
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focusNextToggle) return;
    focusNextToggle = false;
    ref.current?.focus();
  }, []);
  return (
    <Button
      aria-label="Toggle details"
      aria-pressed={shell.detailsOpen}
      // icon-xl shrinks to 40px from Tailwind's sm (640px); phones run to 767px, so pin 44px.
      className={cn("max-md:rounded-full", phone && "size-11!", props.className)}
      onClick={(event) => {
        // A keyboard press (Enter or Space) clicks with detail 0; on a desktop this button then goes away.
        focusNextToggle = shell.mode === "desktop" && event.detail === 0 && document.activeElement === event.currentTarget;
        shell.toggleDetails();
      }}
      ref={ref}
      size={phone ? "icon-xl" : "icon-sm"}
      title={`Details (${formatChord("mod+\\")})`}
      variant="ghost"
    >
      <PanelRightIcon />
    </Button>
  );
}

/**
 * The 52px top bar every shell page starts with. On phones it shows a back
 * button to the home roster. Put page actions in `actions`. The Bot panel's toggle
 * shows only on a Bot's routes (simplify-v04 change 1).
 */
export function PageHeader(props: {
  readonly title: ReactNode;
  readonly subtitle?: ReactNode;
  readonly leading?: ReactNode;
  readonly actions?: ReactNode;
  /** Hide the details-pane toggle (pages without details). */
  readonly noDetailsToggle?: boolean;
  readonly className?: string;
}) {
  const shell = useShell();
  // Phones get 44px targets (mockup: floating circular buttons).
  const iconSize = shell.mode === "phone" ? "icon-xl" : "icon-sm";
  // icon-xl shrinks to 40px from Tailwind's sm (640px); phones run to 767px, so pin 44px.
  const phoneTarget = shell.mode === "phone" ? "size-11!" : undefined;
  // While the desktop panel is open its header holds the toggle.
  const toggle = !props.noDetailsToggle && hasBotPanel(shell.selection) && !(shell.mode === "desktop" && shell.detailsOpen);
  return (
    <header
      className={cn(
        // Phones: below the status bar / notch wherever iOS reports a top inset (home-screen
        // mode, landscape), like the chat header; viewport-fit=cover puts the page under it.
        "flex h-(--topbar-height) shrink-0 items-center gap-2.5 border-b border-border-soft px-3 sm:ps-5 max-md:h-[calc(4rem+env(safe-area-inset-top))] max-md:border-b-0 max-md:px-4 max-md:pt-[env(safe-area-inset-top)]",
        props.className,
      )}
      data-slot="page-header"
    >
      {shell.mode === "phone" ? (
        <Button aria-label="Back" className={cn("max-md:rounded-full max-md:bg-surface max-md:shadow-float", phoneTarget)} render={<Link to="/" />} size={iconSize} variant="ghost">
          <ChevronLeftIcon />
        </Button>
      ) : null}
      {props.leading}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-sm font-semibold text-strong">{props.title}</h1>
        {props.subtitle ? <div className="truncate text-xs text-muted-foreground">{props.subtitle}</div> : null}
      </div>
      <div className="flex items-center gap-1">
        {props.actions}
        {toggle ? <DetailsToggle /> : null}
      </div>
    </header>
  );
}

/** Scrollable page body under a PageHeader. `narrow` caps width at the chat column (46rem). */
export function PageBody(props: { readonly children: ReactNode; readonly narrow?: boolean; readonly className?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className={cn("mx-auto w-full px-4 py-6 sm:px-6", props.narrow && "max-w-(--chat-max-width)", props.className)}>
        {props.children}
      </div>
    </div>
  );
}
