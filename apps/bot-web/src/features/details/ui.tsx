/**
 * The Bot panel's building blocks, on T3's settings markup (`settingsLayout`: SettingsSection's
 * header and card, SettingsRow's type: a `text-sm` title over a `text-xs` muted line). Rows keep
 * an icon column. In a card (`RowList variant="divided"`) they are full-bleed, divided like
 * SettingsGroup's rows; elsewhere (Chats, Settings › Rules) rounded hover rows. Touch rows ≥44px.
 */
import { SettingsSection } from "@open-bots/bot-ui/components/settingsLayout";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ChevronRightIcon } from "lucide-react";
import { createContext, useContext, useSyncExternalStore, type ComponentProps, type ReactNode, type Ref } from "react";

/** The title of the Bot settings page on screen (features/bots/BotSettingsPage), null elsewhere. */
export const PageTitleContext = createContext<string | null>(null);

/**
 * T3's SettingsSection; its card clips the rows' hover to its rounded corners. On a Bot settings
 * page that already says its title ("Apps" over "Apps"), the section doesn't say it again: with no
 * header action it has no heading (screen readers keep it); with one, its heading is the Bot's own
 * list ("Its routines" beside +), so the action isn't left unlabelled.
 */
export function PaneSection(props: ComponentProps<typeof SettingsSection>) {
  const page = useContext(PageTitleContext);
  const className = cn("[&>:last-child]:overflow-hidden", props.className);
  if (props.hideTitle || page === null || props.title !== page) return <SettingsSection {...props} className={className} />;
  if (props.headerAction === undefined || props.headerAction === null) return <SettingsSection {...props} className={className} hideTitle />;
  return <SettingsSection {...props} className={className} title={`Its ${page.toLocaleLowerCase()}`} />;
}

/** A line inside a card that isn't a row (an empty state, a note): SettingsRow's padding and type. */
export function PaneNote(props: ComponentProps<"p">) {
  const { className, ...rest } = props;
  return <p className={cn("px-3 py-3 text-xs text-muted-foreground sm:px-4", className)} {...rest} />;
}

type RowVariant = "plain" | "divided";
const RowVariantContext = createContext<RowVariant>("plain");
/** Inside the Bot panel (its Library tab): rows read in the panel's type, a 15px title over a 13px line. */
export const PanelTypeContext = createContext(false);

export function RowList(props: { readonly children: ReactNode; readonly className?: string; readonly label?: string; readonly variant?: RowVariant }) {
  const variant = props.variant ?? "plain";
  return (
    <RowVariantContext.Provider value={variant}>
      <div
        aria-label={props.label}
        className={cn(variant === "divided" ? "grid [&>*+*]:border-t [&>*+*]:border-border/50" : "-mx-2 grid gap-0.5", props.className)}
        role={props.label ? "list" : undefined}
      >
        {props.children}
      </div>
    </RowVariantContext.Provider>
  );
}

const ROW_BASE = "grid w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-3 text-start max-md:min-h-11";
const ROW: Readonly<Record<RowVariant, string>> = {
  plain: cn(ROW_BASE, "rounded-lg px-2 py-1.5 max-md:py-2.5"),
  divided: cn(ROW_BASE, "px-3 py-3 sm:px-4"),
};

/** `wrapSubtitle`: the muted line wraps instead of truncating (when it carries a link or must read in full). */
export function RowBody(props: { readonly icon: ReactNode; readonly heading: ReactNode; readonly subtitle?: ReactNode; readonly end?: ReactNode; readonly wrapSubtitle?: boolean }) {
  const panel = useContext(PanelTypeContext);
  return (
    <>
      <span aria-hidden="true" className="grid place-items-center text-muted-foreground [&_svg]:size-4">
        {props.icon}
      </span>
      <span className="min-w-0 space-y-0.5">
        <b className={cn("block truncate text-foreground", panel ? "text-[15px] font-normal" : "text-sm font-medium")}>{props.heading}</b>
        {props.subtitle ? <span className={cn("block text-muted-foreground", panel ? "text-[13px]" : "text-xs", props.wrapSubtitle ? "text-pretty" : "truncate")}>{props.subtitle}</span> : null}
      </span>
      {props.end === undefined ? <span /> : <span className="flex items-center">{props.end}</span>}
    </>
  );
}

/** A clickable row. */
export function RowButton(props: ComponentProps<"button"> & { readonly icon: ReactNode; readonly heading: ReactNode; readonly subtitle?: ReactNode; readonly end?: ReactNode }) {
  const { icon, heading, subtitle, end, className, ...rest } = props;
  const variant = useContext(RowVariantContext);
  return (
    <button className={cn(ROW[variant], "outline-none hover:bg-row-hover focus-visible:bg-row-hover focus-visible:ring-1 focus-visible:ring-ring", variant === "divided" && "focus-visible:ring-inset", className)} type="button" {...rest}>
      <RowBody end={end} heading={heading} icon={icon} subtitle={subtitle} />
    </button>
  );
}

/** A static row (its end slot may hold a control). */
export function RowStatic(props: ComponentProps<"div"> & { readonly icon: ReactNode; readonly heading: ReactNode; readonly subtitle?: ReactNode; readonly end?: ReactNode; readonly wrapSubtitle?: boolean }) {
  const { icon, heading, subtitle, end, className, wrapSubtitle, ...rest } = props;
  const variant = useContext(RowVariantContext);
  return (
    <div className={cn(ROW[variant], className)} {...rest}>
      <RowBody end={end} heading={heading} icon={icon} subtitle={subtitle} wrapSubtitle={wrapSubtitle ?? false} />
    </div>
  );
}

/**
 * A group of the Bot panel (shell design §0): a 12px medium muted label above it, never inside it
 * (an optional action at its right), then one rounded group on the `--group` tint with its
 * hairline in dark only. A group whose card renders nothing collapses, label and all. Its rows
 * hover and press a step away from the group's own tint (`--panel-row-hover`, `--panel-row-press`).
 */
export function PanelGroup(props: { readonly label: string; readonly hideLabel?: boolean; readonly action?: ReactNode; readonly children: ReactNode; readonly testId?: string; readonly ref?: Ref<HTMLElement> }) {
  return (
    <section aria-label={props.label} className="grid gap-2 has-[>div:last-child:empty]:hidden" data-testid={props.testId} ref={props.ref}>
      {props.hideLabel ? null : (
        <div className="flex min-h-5 items-center justify-between gap-2 ps-1 pe-0.5">
          <h3 className="truncate text-[12px] font-medium text-muted-foreground">{props.label}</h3>
          {props.action}
        </div>
      )}
      <div className="overflow-hidden rounded-group border border-group-border bg-group [--panel-row-hover:color-mix(in_srgb,var(--foreground)_5%,transparent)] [--panel-row-press:color-mix(in_srgb,var(--foreground)_9%,transparent)]">
        {props.children}
      </div>
    </section>
  );
}

/**
 * A panel row's box (PanelRow, the Routines and Computer rows): 40px (44px on a phone), full bleed
 * in its group. The hover fades in; a press darkens at once and lets go on the same fade.
 */
export const PANEL_ROW =
  "flex min-h-10 w-full items-center gap-3 px-3.5 py-1.5 text-start outline-none transition-[background-color] duration-(--duration-color) hover:bg-(--panel-row-hover) focus-visible:bg-(--panel-row-hover) focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset active:bg-(--panel-row-press) active:duration-0 max-md:min-h-11";

/** A row's leading icon in the panel: 18px, muted. */
export function PanelRowIcon(props: { readonly children: ReactNode }) {
  return (
    <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center text-muted-foreground [&_svg]:size-[18px]">
      {props.children}
    </span>
  );
}

/** A row's title over its muted line. `wrap`: the title wraps instead of being cut (a sentence that must read whole). */
export function PanelRowText(props: { readonly heading: ReactNode; readonly subtitle?: ReactNode; readonly wrap?: boolean | undefined }) {
  return (
    <span className="min-w-0 flex-1">
      <span className={cn("block text-[14px] text-foreground", props.wrap ? "text-pretty" : "truncate")}>{props.heading}</span>
      {props.subtitle ? <span className="block truncate text-[13px] text-muted-foreground">{props.subtitle}</span> : null}
    </span>
  );
}

/** A row of a panel group: an optional icon, a title over a muted line, then its end (a chevron by default). */
export function PanelRow(props: Omit<ComponentProps<"button">, "children"> & { readonly icon?: ReactNode; readonly heading: ReactNode; readonly subtitle?: ReactNode; readonly end?: ReactNode; readonly wrap?: boolean }) {
  const { icon, heading, subtitle, end, wrap, className, ...rest } = props;
  return (
    <button className={cn(PANEL_ROW, className)} type="button" {...rest}>
      {icon ? <PanelRowIcon>{icon}</PanelRowIcon> : null}
      <PanelRowText heading={heading} subtitle={subtitle} wrap={wrap} />
      {end === undefined ? <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-faint rtl:-scale-x-100" /> : end}
    </button>
  );
}

/**
 * One setting as a row (shell design §0): its label, its current value (13px muted, the first to
 * yield to a long label), and a chevron. The editor is one tap deeper. `control`: the value is a
 * control of its own (the Model row's picker pill) and the row itself isn't a button.
 */
export function PanelValueRow(props: {
  readonly label: ReactNode;
  readonly value?: ReactNode;
  readonly onClick?: () => void;
  readonly control?: ReactNode;
  readonly tone?: "danger";
  readonly testId?: string;
  readonly chevron?: boolean;
  readonly title?: string | undefined;
}) {
  const labelClass = cn("min-w-0 shrink-0 truncate text-[14px]", props.tone === "danger" ? "text-error-foreground" : "text-foreground");
  if (props.control !== undefined) {
    return (
      <div className={cn(PANEL_ROW, "hover:bg-transparent active:bg-transparent")} data-testid={props.testId}>
        <span className={labelClass}>{props.label}</span>
        <span className="ms-auto flex min-w-0 justify-end">{props.control}</span>
      </div>
    );
  }
  return (
    <button className={PANEL_ROW} data-testid={props.testId} onClick={props.onClick} title={props.title} type="button">
      <span className={cn(labelClass, "max-w-[70%]")}>{props.label}</span>
      <span className="ms-auto flex min-w-0 items-center justify-end gap-1.5 text-[13px] text-muted-foreground">
        {props.value === undefined || props.value === null ? null : <span className="min-w-0 truncate">{props.value}</span>}
        {props.chevron === false ? null : <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-faint rtl:-scale-x-100" />}
      </span>
    </button>
  );
}

/** The mockup's `.usage` meter: 44×4, Bot-tinted fill. */
export function UsageMeter(props: { readonly fraction: number; readonly label: string }) {
  return (
    <span aria-label={props.label} className="block h-1 w-11 overflow-hidden rounded-xs bg-border" role="img">
      <i className="block h-full rounded-xs bg-[color-mix(in_srgb,var(--bot)_70%,var(--muted-text))]" style={{ width: `${Math.round(Math.min(1, Math.max(0.04, props.fraction)) * 100)}%` }} />
    </span>
  );
}

/** The browser's IANA time zone (routine clocks and "today" are the user's). */
export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const nowListeners = new Set<() => void>();
let minuteNow = Math.floor(Date.now() / 60_000) * 60_000;
let nowTimer: ReturnType<typeof setInterval> | null = null;
const subscribeNow = (listener: () => void) => {
  nowListeners.add(listener);
  nowTimer ??= setInterval(() => {
    minuteNow = Math.floor(Date.now() / 60_000) * 60_000;
    for (const notify of nowListeners) notify();
  }, 30_000);
  return () => {
    nowListeners.delete(listener);
    if (nowListeners.size === 0 && nowTimer !== null) {
      clearInterval(nowTimer);
      nowTimer = null;
    }
  };
};

/** "Now" to the minute, shared by every row ("Today", "Idle since", next runs stay fresh). */
export function useMinuteNow(): number {
  return useSyncExternalStore(subscribeNow, () => minuteNow, () => minuteNow);
}
