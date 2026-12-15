/**
 * Settings' building blocks in the calm shell's shape (docs/design/shell/README.md §0, §7): a 12px
 * muted label over a rounded group of rows on `--group` (Section), a row with an optional 32px icon
 * tile, its title and one muted line at the left and the control at the right (Row), a row whose
 * whole area toggles its switch (SwitchRow), a segmented control for two or three choices
 * (Segmented), a group that opens (Fold) and a label over several (Folds). The row layout is T3's
 * SettingsRow (bot-ui settingsLayout): the control moves under the text below 32rem, except a switch's.
 * A block with an `id` is a deep-link target (./sections): focusable, and lit up when a link lands.
 */
import { AlertDialog, AlertDialogClose, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPopup, AlertDialogTitle } from "@open-bots/bot-ui/components/alert-dialog";
import { Button } from "@open-bots/bot-ui/components/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { ToggleGroup, ToggleGroupItem } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useLocation } from "@tanstack/react-router";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { Children, useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";

import { PHONE_HIT, PHONE_TAP } from "../connection/ui";
import { settingsSearch, settingsTarget, type SettingsTarget } from "./sections";

/** The shell's group (§0 habit 2): `--group` on the dialog, a hairline in dark only, the dialog's tone between rows. */
const CARD = "min-w-0 divide-y divide-dialog rounded-group border border-group-border bg-group text-foreground";
/** A section's label (§0 habit 3): 12px medium muted, above the group, never inside it. */
const LABEL = "px-1 pb-2 text-[12px] font-medium text-muted-foreground";
const TITLE = "text-[14px] leading-5 font-medium text-strong [overflow-wrap:anywhere]";
const DESCRIPTION = "max-w-2xl text-balance text-[13px] leading-[1.35] text-muted-foreground [overflow-wrap:anywhere]";
/**
 * A row's button: Grok's 32px pill ("Add account", "Update"; add `bg-control` to a ghost one). The `sm:` sizes
 * repeat the plain ones because bot-ui's Button sizes set `sm:h-7`/`sm:text-sm`, which would win
 * from 640px; a phone keeps PHONE_TAP's 44px. Its focus ring sits outside the pill: the Button's
 * own ring is drawn inside, in a tone a filled pill hides (QA a-08: "Yes, brief me" showed none).
 */
export const PILL =
  "h-8 rounded-full px-3.5 text-[13.5px] sm:h-8 sm:text-[13.5px] max-md:h-11 max-md:min-w-11 max-md:px-4 max-md:text-[15px] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
/** Said wherever a setting needs the computer's controls, and this browser was paired without them. */
export const NEEDS_CONTROLS = "Connect this browser again from your computer to change this.";
/** Said where OpenBots on the computer is older than a setting. */
export const NEEDS_UPDATE = "OpenBots on your computer is older than this. Update it, then try again.";

/** Settings' one secondary button (with `variant="ghost"`): on a group in light the surface with a hairline (settings-plus §4 #7), the control tone in dark; disabled, it dims. */
export const SECONDARY = cn(PILL, "bg-surface ring-1 ring-border-soft focus-visible:ring-1 focus-visible:ring-border-soft dark:bg-control dark:ring-0 dark:focus-visible:ring-0");
/** A row's select (with `variant="ghost"`): Grok's plain "Follow system ⌄", sized to its value; under the text (a narrow row) its value lines up with the title. */
export const SELECT = "w-auto min-w-0 max-w-72 justify-end text-foreground max-md:min-h-11 @max-[32rem]/settings-row:-ms-2.5";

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
  /** A 16px mark in a 32px tile before the title (§7 "an optional 32px icon tile"). */
  readonly icon?: ComponentType<{ readonly className?: string; readonly strokeWidth?: number }>;
  /**
   * Fields that sit before an `inline` control on its row where the row is wide (36rem), and on a
   * line of their own under the text where it isn't (quiet hours' two times beside their switch).
   * A container query on the row, so the dialog's width decides, not the window's.
   */
  readonly beside?: ReactNode;
}) {
  const Icon = props.icon;
  const below = Children.toArray(props.children).length > 0;
  const beside = props.inline && props.beside !== undefined && props.beside !== null && props.beside !== false;
  return (
    <div
      className={cn("@container/settings-row min-w-0 scroll-mt-4 px-4 outline-none", below ? "pt-2.5 pb-2" : beside ? "pt-[9px] pb-3.5 @min-[36rem]/settings-row:pb-[9px]" : props.description ? "py-[9px]" : "py-2.5", props.className)}
      data-slot="settings-row"
      data-testid={props.testId}
      id={props.id}
      tabIndex={props.id ? -1 : undefined}
    >
      <div
        className={cn(
          // Grok's rows: 50px with a label alone, ~57 with a line under it.
          "min-h-[30px]",
          beside
            ? "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 @min-[36rem]/settings-row:grid-cols-[minmax(0,1fr)_auto_auto]"
            : props.inline
              ? "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4"
              : "flex flex-col gap-3 @min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]/settings-row:items-center @min-[32rem]/settings-row:gap-8",
        )}
      >
        <div className={cn("flex min-w-0 items-center gap-3", beside && "col-start-1 row-start-1")}>
          {Icon ? (
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[10px] text-muted-foreground dark:bg-pill" data-slot="settings-row-icon">
              <Icon className="size-4" strokeWidth={1.75} />
            </span>
          ) : null}
          <div className="min-w-0 flex-1 space-y-0.5">
            <h3 className={TITLE} dir="auto">{props.title}</h3>
            {props.description ? <p className={DESCRIPTION} dir="auto">{props.description}</p> : null}
          </div>
        </div>
        {beside ? (
          <div className="col-span-2 row-start-2 min-w-0 @min-[36rem]/settings-row:col-span-1 @min-[36rem]/settings-row:col-start-2 @min-[36rem]/settings-row:row-start-1 @min-[36rem]/settings-row:max-w-80 @min-[36rem]/settings-row:justify-self-end" data-slot="settings-row-beside">
            {props.beside}
          </div>
        ) : null}
        {props.control ? <div className={cn("flex min-w-0 shrink-0 items-center gap-2 @min-[32rem]/settings-row:justify-end", beside && "col-start-2 row-start-1 @min-[36rem]/settings-row:col-start-3")}>{props.control}</div> : null}
      </div>
      {below ? <div className="mt-3 min-w-0 pb-1.5">{props.children}</div> : null}
    </div>
  );
}

/**
 * Two or three choices as one segmented control (§7): the chosen one on its own fill, the rest
 * muted; arrows move between them (bot-ui toggle-group, T3's). Changes apply at once, no motion.
 */
export function Segmented<T extends string>(props: {
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<readonly [T, string]>;
  readonly onChange: (value: T) => void;
  readonly testId?: string;
}) {
  return (
    <ToggleGroup
      aria-label={props.label}
      className="w-auto gap-0.5 rounded-full bg-dialog p-[3px] max-md:w-full"
      data-testid={props.testId}
      // Tab lands on the chosen segment, as in a radio group (qa-2 e-10): the toggle group's roving
      // focus always starts at the first one. Entering from outside moves focus to the pressed one;
      // arrows inside the group are left alone.
      onFocus={(event) => {
        const from = event.relatedTarget;
        if (from instanceof Node && event.currentTarget.contains(from)) return;
        const pressed = event.currentTarget.querySelector<HTMLElement>('[aria-pressed="true"]');
        if (pressed !== null && pressed !== event.target) pressed.focus();
      }}
      onValueChange={(next) => {
        const picked = next[0];
        if (typeof picked === "string" && picked !== props.value) props.onChange(picked as T);
      }}
      value={[props.value]}
    >
      {props.options.map(([value, label]) => (
        <ToggleGroupItem
          className="h-7 min-w-14 rounded-full border-0 px-3 text-[13px] text-muted-foreground shadow-none before:hidden hover:bg-transparent hover:text-foreground data-pressed:bg-surface data-pressed:font-medium data-pressed:text-strong data-pressed:shadow-(--shadow-composer) dark:data-pressed:bg-control dark:data-pressed:shadow-none max-md:h-9 max-md:flex-1 forced-colors:data-pressed:outline-2 forced-colors:data-pressed:-outline-offset-2 forced-colors:data-pressed:outline-[Highlight]"
          data-value={value}
          key={value}
          value={value}
        >
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/**
 * A row whose whole area toggles the switch (a <label>), so the phone tap target is the row.
 * Disabled, its title and icon dim (the switch dims itself) and its line stays readable: that
 * line is usually what says how to turn it on ("Star a Bot as primary…" read 2.3:1 when the
 * whole row was dimmed; design-2).
 */
export function SwitchRow(props: {
  readonly id?: string;
  readonly title: string;
  readonly description?: ReactNode;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly size?: "default" | "sm";
  readonly testId?: string;
  readonly icon?: ComponentType<{ readonly className?: string; readonly strokeWidth?: number }>;
}) {
  return (
    <label
      className={cn("block cursor-pointer scroll-mt-4 outline-none first:rounded-t-group last:rounded-b-group hover:bg-row-hover", props.disabled && "cursor-not-allowed hover:bg-transparent [&_[data-slot=settings-row]_h3]:opacity-56 [&_[data-slot=settings-row]_span[aria-hidden]]:opacity-56")}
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
        {...(props.icon === undefined ? {} : { icon: props.icon })}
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
          <CollapsibleTrigger className="flex min-h-[50px] min-w-0 flex-1 items-center gap-2.5 rounded-group ps-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
            <span className={cn("shrink-0", TITLE)}>{props.title}</span>
            <span className="min-w-0 flex-1 text-[13px] text-muted-foreground md:truncate" data-testid={`fold-${props.id}-summary`}>{props.summary}</span>
            <ChevronRightIcon aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-reveal) ease-(--ease-out) motion-reduce:transition-none", open && "rotate-90")} />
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

/**
 * A label over several Folds, each its own card. A link to the first Fold brings its label into
 * view with it: scrolled to the Fold alone, the label's last line sat cut under the page's title,
 * and the "g" of "Troubleshooting" read as a stray chevron.
 */
export function Folds(props: { readonly id?: string; readonly title: string; readonly testId?: string; readonly children: ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5 scroll-mt-4 outline-none [&>h2+section]:scroll-mt-12" data-testid={props.testId} id={props.id} tabIndex={props.id ? -1 : undefined}>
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

/** Pills in a dialog (it portals outside the Settings page, so settings.css's rounding misses it). */
const DIALOG_PILL = "rounded-full before:rounded-full";

/**
 * A destructive action's confirm (Grok's red "Reset"): what goes and what it costs, Cancel, and the
 * action as a red pill. Controlled, so a list shares one dialog; keep its copy while it fades out.
 */
export function ConfirmDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description: ReactNode;
  readonly confirm: string;
  readonly onConfirm: () => void;
  readonly busy?: boolean;
  readonly testId?: string;
  /** `default`: a confirm that adds something (Turn on), not one that takes away. */
  readonly tone?: "destructive" | "default";
}) {
  return (
    <AlertDialog onOpenChange={props.onOpenChange} open={props.open}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription>{props.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button className={cn(DIALOG_PILL, PHONE_TAP)} variant="ghost" />}>Cancel</AlertDialogClose>
          <Button className={cn(DIALOG_PILL, PHONE_TAP)} data-testid={props.testId} disabled={props.busy === true} onClick={props.onConfirm} variant={props.tone ?? "destructive"}>
            {props.confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

const SAVED_MS = 1_600;

/** A text field's quiet "saved": `flash()` after a save shows the check for a moment (no toast). */
export function useSavedFlash(): readonly [boolean, () => void] {
  const [shown, setShown] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flash = useCallback(() => {
    window.clearTimeout(timer.current);
    setShown(true);
    timer.current = window.setTimeout(() => setShown(false), SAVED_MS);
  }, []);
  return [shown, flash];
}

/** The check itself: its slot is always there, so the row never moves; only its opacity changes. */
export function SavedMark(props: { readonly shown: boolean; readonly testId?: string; readonly className?: string }) {
  return (
    <span aria-live="polite" className={cn("grid size-4 shrink-0 place-items-center", props.className)} data-testid={props.testId}>
      <CheckIcon aria-hidden className={cn("size-4 text-success transition-opacity duration-(--duration-enter) ease-(--ease-out)", props.shown ? "opacity-100" : "opacity-0")} />
      <span className="sr-only">{props.shown ? "Saved" : ""}</span>
    </span>
  );
}
