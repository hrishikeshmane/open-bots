/**
 * Settings page building blocks on T3's settings layout (bot-ui `settingsLayout`, an adapted copy of
 * T3's): a titled group of rows (SettingsSection over SettingsGroup), a row (SettingsRow), and a row
 * whose whole area toggles its switch.
 */
import { SettingsRow, SettingsSection } from "@open-bots/bot-ui/components/settingsLayout";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useLocation } from "@tanstack/react-router";
import { Children, type ReactNode } from "react";

import { PHONE_HIT } from "../connection/ui";

/**
 * A section: T3's title (`text-sm text-foreground/70`) over one group of rows. No paragraph under
 * the title (T3 has none): what a row does is its own one line. `data-settings-section`: the
 * group is the section's last child (QA counts its rows).
 */
export function Section(props: {
  readonly id: string;
  readonly title: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <SettingsSection
      className={cn("min-w-0 scroll-mt-4 outline-none", props.className)}
      data-settings-section=""
      data-testid={`settings-${props.id}`}
      headerAction={props.actions}
      id={props.id}
      title={props.title}
    >
      {props.children}
    </SettingsSection>
  );
}

/** T3's SettingsRow; `children` go under the title and control (a form, a list), padded as T3's are. */
export function Row(props: { readonly title: ReactNode; readonly description?: ReactNode; readonly control?: ReactNode; readonly children?: ReactNode; readonly className?: string | undefined; readonly testId?: string }) {
  return (
    <SettingsRow className={cn("min-w-0", props.className)} control={props.control} data-testid={props.testId} description={props.description} title={props.title}>
      {Children.toArray(props.children).length > 0 ? <div className="mt-3 min-w-0 pb-2.5">{props.children}</div> : null}
    </SettingsRow>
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
      className={cn("block cursor-pointer first:rounded-t-xl last:rounded-b-xl hover:bg-row-hover", props.disabled && "cursor-not-allowed opacity-56 hover:bg-transparent")}
      data-testid={props.testId ? `${props.testId}-row` : undefined}
    >
      <SettingsRow
        className="rounded-none"
        control={
          <Switch
            aria-label={props.title}
            checked={props.checked}
            className={PHONE_HIT}
            data-testid={props.testId}
            disabled={props.disabled}
            onCheckedChange={props.onCheckedChange}
            size={props.size ?? "default"}
          />
        }
        description={props.description}
        title={props.title}
      />
    </label>
  );
}

/** The page was opened on this anchor (`/settings#id`): a fold with this id opens. */
export function useTargeted(id: string): boolean {
  return useLocation({ select: (location) => location.hash.replace(/^#/, "") === id });
}
