/**
 * Settings' building blocks in Grok's shape (docs/design/grok-visual-gap.md §8): a small muted
 * label over a borderless grouped card (Section), a row with its control at the right (Row), a row
 * whose whole area toggles its switch (SwitchRow), a card that opens (Fold) and a label over
 * several (Folds). The row layout is T3's SettingsRow (bot-ui settingsLayout): the control moves
 * under the text below 32rem, except a switch's.
 * A block with an `id` is a deep-link target (./sections): focusable, and lit up when a link lands.
 */
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useLocation } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { Children, useState, type ReactNode } from "react";

import { PHONE_HIT } from "../connection/ui";
import { settingsSearch, settingsTarget, type SettingsTarget } from "./sections";

/** Grok's grouped card: the surface step, no border in dark (a hairline keeps it off the light canvas). */
const CARD = "min-w-0 rounded-2xl border border-border-soft bg-surface text-foreground dark:border-transparent";
const LABEL = "px-4 pb-2 text-[13.5px] font-normal text-muted-foreground";
const TITLE = "text-[15px] leading-5 text-foreground";
const DESCRIPTION = "max-w-2xl text-balance text-[13.5px] leading-[1.35] text-muted-foreground";
/** A row's select (with `variant="ghost"`): Grok's plain "Follow System ⌄", sized to its value. */
export const SELECT = "w-auto min-w-0 max-w-72 justify-end text-foreground max-md:min-h-11";

/** A section: its label, then one card of rows. `data-settings-section`: QA counts the card's rows. */
export function Section(props: { readonly id: string; readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="min-w-0 scroll-mt-4 outline-none" data-settings-section="" data-testid={`settings-${props.id}`} id={props.id} tabIndex={-1}>
      <h2 className={LABEL}>{props.title}</h2>
      <div className={CARD} data-slot="settings-group">
        {props.children}
      </div>
    </section>
  );
}

/** A row: title and a line under it at the left, the control at the right; `children` go below. */
export function Row(props: {
  readonly id?: string;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly control?: ReactNode;
  readonly children?: ReactNode;
  readonly className?: string | undefined;
  readonly testId?: string;
  /** The control stays at the right at any width (a switch); else it goes under the text below 32rem. */
  readonly inline?: boolean;
}) {
  const below = Children.toArray(props.children).length > 0;
  return (
    <div
      className={cn("@container/settings-row min-w-0 scroll-mt-4 px-4 outline-none", below ? "pt-3.5 pb-2" : "py-3.5", props.className)}
      data-slot="settings-row"
      data-testid={props.testId}
      id={props.id}
      tabIndex={props.id ? -1 : undefined}
    >
      <div
        className={cn(
          "min-h-7",
          props.inline
            ? "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4"
            : "flex flex-col gap-3 @min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]/settings-row:items-center @min-[32rem]/settings-row:gap-8",
        )}
      >
        <div className="min-w-0 space-y-0.5">
          <h3 className={TITLE}>{props.title}</h3>
          {props.description ? <p className={DESCRIPTION}>{props.description}</p> : null}
        </div>
        {props.control ? <div className="flex min-w-0 shrink-0 items-center gap-2 @min-[32rem]/settings-row:justify-end">{props.control}</div> : null}
      </div>
      {below ? <div className="mt-3 min-w-0 pb-1.5">{props.children}</div> : null}
    </div>
  );
}

/** A row whose whole area toggles the switch (a <label>), so the phone tap target is the row. */
export function SwitchRow(props: {
  readonly id?: string;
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
      className={cn("block cursor-pointer scroll-mt-4 outline-none first:rounded-t-2xl last:rounded-b-2xl hover:bg-row-hover", props.disabled && "cursor-not-allowed opacity-56 hover:bg-transparent")}
      data-testid={props.testId ? `${props.testId}-row` : undefined}
      id={props.id}
      tabIndex={props.id ? -1 : undefined}
    >
      <Row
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
        inline
        title={props.title}
      />
    </label>
  );
}

/**
 * A card that starts closed: its title and a one-line summary of what is set inside (T3's
 * FoldedSettingsSection, in Grok's card). A link that lands on it opens it.
 */
export function Fold(props: {
  readonly id: string;
  readonly title: string;
  readonly summary?: string | null;
  readonly control?: ReactNode;
  readonly children: ReactNode;
}) {
  const targeted = useTargeted(props.id);
  const [open, setOpen] = useState(targeted);
  const [openedFor, setOpenedFor] = useState(targeted);
  if (targeted !== openedFor) {
    setOpenedFor(targeted);
    if (targeted && !open) setOpen(true);
  }
  return (
    <section className="min-w-0 scroll-mt-4 outline-none" data-open={open || undefined} data-testid={`fold-${props.id}`} id={props.id} tabIndex={-1}>
      <Collapsible onOpenChange={setOpen} open={open} render={<div className={CARD} data-slot="settings-group" />}>
        <div className="flex items-center gap-4 pe-4">
          <CollapsibleTrigger className="flex min-h-14 min-w-0 flex-1 items-center gap-2.5 rounded-2xl ps-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
            <ChevronRightIcon aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none", open && "rotate-90")} />
            <span className={cn("shrink-0", TITLE)}>{props.title}</span>
            {props.summary ? <span className="min-w-0 flex-1 truncate text-[13.5px] text-muted-foreground">{props.summary}</span> : null}
          </CollapsibleTrigger>
          {props.control ? <div className="flex shrink-0 items-center">{props.control}</div> : null}
        </div>
        <CollapsiblePanel>
          <div className="pb-1.5">{props.children}</div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

/** A label over several Folds, each its own card. */
export function Folds(props: { readonly id?: string; readonly title: string; readonly testId?: string; readonly children: ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5 scroll-mt-4 outline-none" data-testid={props.testId} id={props.id} tabIndex={props.id ? -1 : undefined}>
      <h2 className={cn(LABEL, "pb-0")}>{props.title}</h2>
      {props.children}
    </section>
  );
}

/** Where the address points (./sections): the section, and the row to bring into view. */
export function useSettingsTarget(): SettingsTarget {
  const hash = useLocation({ select: (location) => location.hash });
  const row = useLocation({ select: (location) => settingsSearch(location.search).row ?? null });
  return settingsTarget(hash, row);
}

/** The address points at this row, group or fold (`?row=<id>`, or the older `#<id>`). */
export function useTargeted(id: string): boolean {
  return useSettingsTarget().row === id;
}
