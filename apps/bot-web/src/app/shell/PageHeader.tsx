import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronLeftIcon, PanelRightIcon } from "lucide-react";
import { Toggle } from "@open-bots/bot-ui/components/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { type ReactNode } from "react";

import { WorkspacePageContainer, type WorkspacePageWidth } from "@open-bots/bot-ui/components/WorkspacePageContainer";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem, WorkspaceBreadcrumbSeparator, WorkspaceBreadcrumbText } from "@open-bots/bot-ui/components/WorkspaceBreadcrumb";

import { hasBotPanel } from "./panel";
import { useShell } from "./ShellContext";
import { formatChord } from "./shortcuts";

/**
 * The Bot panel's toggle (⌘\, shell design §3: T3's PanelLayoutControls toggle, `Toggle variant="ghost"
 * size="sm"`): at the end of the chat header and of every page header on a Bot's routes, pressed
 * while the panel is open. Phones: a 44px floating circle.
 */
export function DetailsToggle(props: { readonly className?: string }) {
  const shell = useShell();
  const phone = shell.mode === "phone";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            aria-label="Toggle details"
            className={cn("shrink-0", phone && "size-11 rounded-full bg-surface text-strong shadow-float [&_svg]:size-5", props.className)}
            data-testid="details-toggle"
            onPressedChange={() => shell.toggleDetails()}
            pressed={shell.detailsOpen}
            size="sm"
            variant="ghost"
          />
        }
      >
        <PanelRightIcon className={phone ? undefined : "size-4"} />
      </TooltipTrigger>
      <TooltipPopup side="bottom">Details ({formatChord("mod+\\")})</TooltipPopup>
    </Tooltip>
  );
}

/**
 * The top row every shell page starts with: T3's borderless breadcrumb header (its ChatHeader's
 * WorkspaceBreadcrumb, calm-ui §1.11), one line: `parent / title`, then the subtitle as a quiet
 * last crumb, the actions at the end. On phones a back button to the home roster leads. The Bot
 * panel's toggle shows only on a Bot's routes (simplify-v04 change 1).
 */
export function PageHeader(props: {
  readonly title: ReactNode;
  /** The crumb before the title ("Settings" before "General"); a link when it has one. */
  readonly parent?: ReactNode;
  /** One quiet crumb after the title (a template's name, a source); never a second line. */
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
  const toggle = !props.noDetailsToggle && hasBotPanel(shell.selection);
  return (
    <header
      className={cn(
        // Phones: below the status bar / notch wherever iOS reports a top inset (home-screen
        // mode, landscape), like the chat header; viewport-fit=cover puts the page under it.
        "flex h-(--topbar-height) shrink-0 items-center gap-2.5 px-3 sm:ps-5 max-md:h-[calc(4rem+env(safe-area-inset-top))] max-md:px-4 max-md:pt-[env(safe-area-inset-top)]",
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
      <WorkspaceBreadcrumb ariaLabel="Page" className="flex-1">
        {props.parent ? (
          <>
            <WorkspaceBreadcrumbItem className="shrink">
              <WorkspaceBreadcrumbText className="max-w-40">{props.parent}</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
          </>
        ) : null}
        <WorkspaceBreadcrumbItem className="min-w-10 flex-1" current>
          {/* One line by design, at any text size: the page below says the rest (type-scale). */}
          <h1 className="flex min-w-0 items-baseline gap-2 text-sm font-medium text-strong" data-one-line="">
            <WorkspaceBreadcrumbText className="shrink-0 max-w-full">{props.title}</WorkspaceBreadcrumbText>
            {props.subtitle ? <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">{props.subtitle}</span> : null}
          </h1>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      <div className="flex items-center gap-1">
        {props.actions}
        {toggle ? <DetailsToggle /> : null}
      </div>
    </header>
  );
}

/**
 * Scrollable page body under a PageHeader: T3's WorkspacePageContainer (its readable lane,
 * max-w-4xl px-5 pt-6 pb-12), so every page's content starts and ends at the same place.
 * `narrow` caps it at the chat column (46rem); `width` takes T3's wider lanes.
 */
export function PageBody(props: { readonly children: ReactNode; readonly narrow?: boolean; readonly width?: WorkspacePageWidth; readonly className?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <WorkspacePageContainer className={cn(props.narrow && "max-w-(--chat-max-width)", props.className)} width={props.width ?? "readable"}>
        {props.children}
      </WorkspacePageContainer>
    </div>
  );
}
