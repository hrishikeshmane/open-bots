// Adapted from T3 Code apps/web/src/components/settings/settingsLayout.tsx @ 295a0a7332 (SYNC.md).
// SettingsSection, SettingsRow and SettingsUnavailableGroup with their markup and classes as
// upstream. Dropped: the settings-search targets, the project/environment scope (inheritance,
// reset-to-inherited, the inert "lacks permission" control) and the server-settings keys, which
// read T3's stores. OpenBots passes `disabled` for a row whose control can't change anything now.
import { InfoIcon } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "../lib/utils";
import { SettingsGroup } from "./SettingsGroup";

export function SettingsSection({
  title,
  hideTitle = false,
  icon,
  titleAction,
  headerAction,
  description,
  variant = "grouped",
  children,
  className,
  ...sectionProps
}: Omit<ComponentPropsWithoutRef<"section">, "title"> & {
  title: ReactNode;
  hideTitle?: boolean;
  icon?: ReactNode;
  titleAction?: ReactNode;
  headerAction?: ReactNode;
  /** A line under the title on what the section is for, when its rows don't say (upstream #47948). */
  description?: ReactNode;
  variant?: "grouped" | "plain";
  children: ReactNode;
}) {
  return (
    <section {...sectionProps} tabIndex={sectionProps.id ? -1 : sectionProps.tabIndex} className={cn(!hideTitle && "space-y-2.5", className)}>
      {hideTitle ? (
        <h2 className="sr-only">{title}</h2>
      ) : (
        <div data-settings-scroll-target className="flex min-h-7 flex-wrap items-start justify-between gap-x-4 gap-y-1 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-1">
            <h2 className="flex min-h-7 items-center gap-2 text-base font-semibold text-foreground">
              {icon}
              {title}
            </h2>
            {titleAction}
          </div>
          {headerAction ? <div className="flex min-h-7 min-w-7 items-center justify-end">{headerAction}</div> : null}
          {description ? <p className="w-full text-xs text-muted-foreground">{description}</p> : null}
        </div>
      )}
      <SettingsGroup data-settings-scroll-target={hideTitle ? "" : undefined} variant={variant}>
        {children}
      </SettingsGroup>
    </section>
  );
}

export function SettingsUnavailableGroup({ children, message }: { children: ReactNode; message?: ReactNode }) {
  if (message === undefined) return children;

  return (
    <div className="border-border/60 bg-muted/20 py-1.5">
      <div className="flex items-start gap-2 px-3 py-2 text-xs leading-relaxed text-muted-foreground sm:px-4">
        <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
        <p>{message}</p>
      </div>
      <div className="[&_h3]:opacity-64 [&_p]:opacity-64">{children}</div>
    </div>
  );
}

export function SettingsRow({
  title,
  description,
  status,
  control,
  disabled = false,
  children,
  className,
  ...rowProps
}: Omit<ComponentPropsWithoutRef<"div">, "title"> & {
  title: ReactNode;
  description?: ReactNode;
  status?: ReactNode;
  control?: ReactNode;
  /** The row reads as unavailable (upstream: aria-disabled on a row the user can't change). */
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      {...rowProps}
      tabIndex={rowProps.id ? -1 : rowProps.tabIndex}
      aria-disabled={disabled || undefined}
      data-slot="settings-row"
      className={cn(
        "group/settings-row @container/settings-row rounded-xl px-3 sm:px-4 aria-disabled:opacity-64 aria-disabled:[&_*]:text-muted-foreground",
        children ? "pt-3 pb-1" : "py-3",
        className,
      )}
    >
      <div className="flex flex-col gap-3 @min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]/settings-row:items-center @min-[32rem]/settings-row:gap-8">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-h-5 items-center gap-1.5">
            <h3 className="text-sm font-medium text-foreground">{title}</h3>
          </div>
          {description ? <p className="max-w-2xl text-pretty text-xs leading-normal text-muted-foreground">{description}</p> : null}
          {status ? <div className="pt-0.5 text-xs text-muted-foreground">{status}</div> : null}
        </div>
        {control ? (
          <div className="flex w-full min-w-0 shrink-0 items-center gap-2 @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:justify-end @min-[32rem]/settings-row:[&_[data-slot=select-trigger]]:min-w-40">{control}</div>
        ) : null}
      </div>
      {children}
    </div>
  );
}
