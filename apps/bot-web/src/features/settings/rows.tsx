/** Settings page building blocks: a titled card of rows (T3's SettingsGroup), a row, a whole-row switch. */
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { PHONE_HIT } from "../connection/ui";

export function Section(props: {
  readonly id: string;
  readonly title: string;
  readonly description?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <section className={cn("grid scroll-mt-4 gap-2", props.className)} data-testid={`settings-${props.id}`} id={props.id}>
      <div className="flex items-end gap-3 px-1 max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-semibold text-strong max-md:text-[15px]">{props.title}</h2>
          {props.description ? <p className="text-[12px] text-muted-foreground max-md:text-[13.5px]">{props.description}</p> : null}
        </div>
        {props.actions}
      </div>
      <SettingsGroup className="grid grid-cols-[minmax(0,1fr)] overflow-hidden" data-settings-group="">
        {props.children}
      </SettingsGroup>
    </section>
  );
}

export function Row(props: { readonly title: ReactNode; readonly description?: ReactNode; readonly control?: ReactNode; readonly children?: ReactNode; readonly className?: string | undefined; readonly testId?: string }) {
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-2.5 px-4 py-3 max-md:py-3.5", props.className)} data-testid={props.testId}>
      <div className="flex min-w-0 items-center gap-4 max-sm:flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-strong max-md:text-[15px]">{props.title}</div>
          {props.description ? <div className="text-[12px] text-muted-foreground max-md:text-[13.5px]">{props.description}</div> : null}
        </div>
        {props.control}
      </div>
      {props.children}
    </div>
  );
}

/** A settings row whose whole area toggles the switch (a <label>), so the phone tap target is the row. */
export function SwitchRow(props: {
  readonly title: string;
  readonly description: ReactNode;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly size?: "default" | "sm";
  readonly testId?: string;
}) {
  return (
    <label
      className={cn(
        "flex min-w-0 cursor-pointer items-center gap-4 px-4 py-3 hover:bg-row-hover max-md:min-h-14 max-md:py-3.5",
        props.disabled && "cursor-not-allowed opacity-56 hover:bg-transparent",
      )}
      data-testid={props.testId ? `${props.testId}-row` : undefined}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium text-strong max-md:text-[15px]">{props.title}</span>
        <span className="block text-[12px] text-muted-foreground max-md:text-[13.5px]">{props.description}</span>
      </span>
      <Switch
        aria-label={props.title}
        checked={props.checked}
        className={PHONE_HIT}
        data-testid={props.testId}
        disabled={props.disabled}
        onCheckedChange={props.onCheckedChange}
        size={props.size ?? "default"}
      />
    </label>
  );
}

/** The page was opened on this anchor (`/settings#id`): a fold with this id opens. */
export function useTargeted(id: string): boolean {
  return useLocation({ select: (location) => location.hash.replace(/^#/, "") === id });
}
