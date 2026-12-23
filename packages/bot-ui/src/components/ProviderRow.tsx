// Adapted from T3 Code apps/web/src/components/settings/ProviderInstanceCard.tsx (its "list" row)
// and settings/providerStatus.ts (PROVIDER_STATUS_STYLES) @ 9e09926d97. See ../../SYNC.md.
// The row's markup and classes are upstream's: the provider icon, the name, the status dot and the
// "headline · detail" line. The instance editor, the enable switch, version advisories and accent
// colours are dropped; `action` sits where the switch was, and `children` open under the row. The
// line is the whole muted tier, not upstream's 80% of it: that is 3.61:1 on our light group, and the
// line is the only place the state is written.
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";

export const PROVIDER_STATUS_STYLES = {
  disabled: {
    dot: "bg-muted-foreground/50",
  },
  error: {
    dot: "bg-destructive",
  },
  // A check that hasn't run yet: a grey dot and no detail, as upstream's sign-in-not-checked state.
  neutral: {
    dot: "bg-muted-foreground",
  },
  ready: {
    dot: "bg-success",
  },
  warning: {
    dot: "bg-warning",
  },
} as const;

export type ProviderStatusKey = keyof typeof PROVIDER_STATUS_STYLES;

export function ProviderRow(props: {
  readonly icon: ReactNode;
  readonly displayName: string;
  readonly status: ProviderStatusKey;
  readonly headline: string;
  readonly detail?: string | null;
  /** The one button that moves it on (T3: the enable switch). */
  readonly action?: ReactNode;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** What the row opens to. */
  readonly children?: ReactNode;
  readonly className?: string;
  readonly "data-testid"?: string;
}) {
  const { status } = props;
  const statusDotNode =
    status === "warning" || status === "error" ? <span className={cn("size-1.5 shrink-0 rounded-full", PROVIDER_STATUS_STYLES[status].dot)} aria-hidden /> : null;
  const needsAttention = status === "warning" || status === "error";
  const expandable = props.children !== undefined && props.children !== null && props.onOpenChange !== undefined;
  return (
    <div data-open={expandable ? props.open === true : undefined} data-status={status} data-testid={props["data-testid"]} className={props.className}>
      <div data-slot="settings-row" className="group flex min-h-18 items-center gap-3 px-3 py-3 transition-colors hover:bg-muted/25 sm:px-4">
        <div className="pointer-events-none relative flex min-w-0 flex-1 items-start gap-3 rounded-md text-left transition-opacity">
          {expandable ? (
            <button
              type="button"
              // On a phone an invisible ::after takes the row's padding too: the whole 72px row opens it.
              className="pointer-events-auto absolute inset-0 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-3"
              onClick={() => props.onOpenChange?.(!props.open)}
              aria-label={`${props.displayName}: ${props.headline}`}
              aria-expanded={props.open === true}
            />
          ) : null}
          {props.icon}
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate text-sm font-medium text-foreground">{props.displayName}</span>
            </span>
            <span className="mt-0.5 flex items-start gap-1.5 text-xs leading-normal text-muted-foreground">
              {statusDotNode ? <span className="flex h-[1.45em] shrink-0 items-center">{statusDotNode}</span> : null}
              <span aria-live="polite" className="line-clamp-2 [overflow-wrap:anywhere]" data-slot="provider-headline">
                {props.headline}
                {needsAttention && props.detail ? ` · ${props.detail}` : null}
              </span>
            </span>
          </span>
        </div>
        <span className="flex shrink-0 items-center gap-1">
          {props.action}
          {expandable ? <ChevronRightIcon aria-hidden className={cn("size-3.5 text-muted-foreground transition-transform motion-reduce:transition-none", props.open && "rotate-90")} /> : null}
        </span>
      </div>
      {expandable && props.open ? <div className="grid min-w-0 gap-3 px-3 pb-3.5 sm:px-4">{props.children}</div> : null}
    </div>
  );
}
