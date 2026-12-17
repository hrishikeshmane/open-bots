// Adapted from T3 Code apps/web/src/components/settings/FoldedSettingsSection.tsx (see ../../SYNC.md).
// The fold opens when `targeted` (our Settings opens the fold a link's #hash names) instead of
// through T3's settings-search context, and its summary truncates in a narrow column; otherwise as upstream.
import { SettingsGroup } from "./SettingsGroup";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "../lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./collapsible";

/**
 * A grouped settings section that starts closed. The header carries the title,
 * a one line summary of what is set inside, and an optional control such as
 * the section's own switch. A link that targets the section opens it.
 */
export function FoldedSettingsSection({
  id,
  title,
  summary,
  control,
  targeted = false,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly summary?: string | null;
  readonly control?: ReactNode;
  /** The page was opened on this fold (`#id`): open it before the scroll runs. */
  readonly targeted?: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(targeted);
  const [openedForTarget, setOpenedForTarget] = useState(targeted);
  if (targeted && !openedForTarget) {
    setOpenedForTarget(true);
    if (!open) setOpen(true);
  } else if (!targeted && openedForTarget) setOpenedForTarget(false);

  return (
    <section id={id} tabIndex={-1} className="min-w-0 scroll-mt-4 outline-none" data-testid={`fold-${id}`} data-open={open || undefined}>
      <Collapsible open={open} onOpenChange={setOpen} render={<SettingsGroup className="min-w-0" divided={false} />}>
        {/* On a narrow screen the controls drop below the title instead of covering it. */}
        <div className="flex flex-wrap items-center gap-x-4 px-3 sm:px-4">
          <CollapsibleTrigger className="flex min-h-11 min-w-0 flex-1 basis-40 items-center gap-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring rounded-md">
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-reveal) ease-(--ease-out) motion-reduce:transition-none",
                open && "rotate-90",
              )}
            />
            <span className="shrink-0 text-sm font-medium">{title}</span>
            {summary ? (
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{summary}</span>
            ) : null}
          </CollapsibleTrigger>
          {control ? <div className="ms-auto flex max-w-full items-center py-1.5">{control}</div> : null}
        </div>
        <CollapsiblePanel>
          <div className="border-t border-border/50 *:not-first:border-t *:not-first:border-border/50">
            {children}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}
