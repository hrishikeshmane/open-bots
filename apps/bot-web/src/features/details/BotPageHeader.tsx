/**
 * The header of a page under a Bot (its Memory, its Files), in a side chat's shape
 * (features/chat/ChatHeader): `face Name › Memory`, the Bot's face and name leading back to its
 * chat, the page's title, its actions and the panel's toggle at the end. 60px, no bar. Phones: Back
 * to the chat and the face, the name over the title, in the floating pill.
 */
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import { Button } from "@open-bots/bot-ui/components/button";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem, WorkspaceBreadcrumbSeparator } from "@open-bots/bot-ui/components/WorkspaceBreadcrumb";
import { Link } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { DetailsToggle } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import type { DetailsBot } from "./useDetailsBot";

export function BotPageHeader(props: { readonly slug: string; readonly bot: DetailsBot | null; readonly title: string; readonly actions?: ReactNode }) {
  const phone = useShell().mode === "phone";
  const name = props.bot?.name ?? props.slug;
  const face = (size: number) => <BotAvatar color={props.bot?.color ?? null} seed={props.slug} shape={props.bot?.shape ?? null} size={size} state={null} />;
  if (phone) {
    return (
      <header className="flex h-[calc(4rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 px-4 pt-[env(safe-area-inset-top)]" data-slot="page-header" data-testid="bot-page-header">
        <Button aria-label="Back to the chat" className="size-11! rounded-full bg-surface text-strong shadow-float [&_svg]:size-5" render={<Link params={{ slug: props.slug }} to="/bots/$slug" />} size="icon-xl" variant="ghost">
          <ChevronLeftIcon />
        </Button>
        <span className="flex min-w-0 flex-1">
          <span className="inline-flex h-11 max-w-full min-w-0 items-center gap-1.5 rounded-full bg-surface ps-1.5 pe-3.5 shadow-float" data-one-line="">
            {face(26)}
            <span className="grid min-w-0 text-start leading-tight">
              <span className="truncate text-sm font-semibold text-strong" dir="auto">
                {name}
              </span>
              <h1 className="truncate text-xs text-muted-foreground">{props.title}</h1>
            </span>
          </span>
        </span>
        {props.actions}
        <DetailsToggle />
      </header>
    );
  }
  return (
    <header className="flex h-15 shrink-0 items-center gap-2 px-3 sm:ps-4 sm:pe-3" data-slot="page-header" data-testid="bot-page-header">
      {/* When the row is short (a large text size, a narrow pane), the Bot's name gives way first:
          the page's own name is what this page is, and the Bot is in the face, the link's title and the chat. */}
      <WorkspaceBreadcrumb ariaLabel="Page" className="min-w-0 flex-1">
        <WorkspaceBreadcrumbItem className="min-w-0 shrink">
          <Link
            className="inline-flex max-w-48 min-w-0 items-center gap-2 rounded-md py-1 ps-1 pe-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
            data-testid="bot-page-home"
            params={{ slug: props.slug }}
            title={`${name}: home chat`}
            to="/bots/$slug"
          >
            <span className="shrink-0">{face(24)}</span>
            <span className="truncate font-semibold" dir="auto">
              {name}
            </span>
          </Link>
        </WorkspaceBreadcrumbItem>
        <WorkspaceBreadcrumbSeparator>
          <ChevronRightIcon className="size-3.5 text-faint" />
        </WorkspaceBreadcrumbSeparator>
        <WorkspaceBreadcrumbItem className="min-w-0 shrink-0" current>
          <h1 className="truncate px-1 text-14.5 font-semibold text-strong">{props.title}</h1>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      <div className="flex items-center gap-1">
        {props.actions}
        <DetailsToggle />
      </div>
    </header>
  );
}
