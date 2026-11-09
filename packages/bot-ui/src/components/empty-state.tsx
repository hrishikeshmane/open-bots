// OpenBots' own wrapper over the copied Empty (empty.tsx, T3's ui/empty): the one empty state.
// Grok's empty states are a sentence in the place the content would be: no illustration, no box,
// no entrance motion, at most one action (docs/design/grok-visual-gap.md §11).
import type { ComponentProps, ReactNode } from "react";

import { cn } from "../lib/utils";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "./empty";

export interface EmptyStateProps extends Omit<ComponentProps<"div">, "title"> {
  /** The one sentence: what is missing and who can fill it. */
  readonly line: ReactNode;
  /** A full page's few words above the line ("No Bots yet"); a list's empty state has none. */
  readonly title?: ReactNode;
  /** The one action, a pill (`Button` with `rounded-full`). */
  readonly action?: ReactNode;
  /**
   * `page`: centred in the space the page would fill. `inline`: in the list or card it would
   * fill, left-aligned, the action after the line.
   */
  readonly variant?: "page" | "inline";
}

export function EmptyState({ line, title, action, variant = "page", className, ...props }: EmptyStateProps) {
  if (variant === "inline") {
    return (
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 px-1 py-2 text-[14px] text-muted-foreground", className)} data-empty="" data-slot="empty-state" {...props}>
        <p className="min-w-0 text-pretty">{line}</p>
        {action}
      </div>
    );
  }
  return (
    <Empty className={cn("gap-5 p-6", className)} data-empty="" data-slot="empty-state" {...props}>
      <EmptyHeader>
        {title ? <EmptyTitle className="text-[17px] font-medium tracking-[-0.01em] text-strong">{title}</EmptyTitle> : null}
        <EmptyDescription className={cn("max-w-[40ch] text-[15px] leading-normal text-pretty", title ? "text-muted-foreground" : "text-foreground")}>{line}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent className="w-auto">{action}</EmptyContent> : null}
    </Empty>
  );
}
