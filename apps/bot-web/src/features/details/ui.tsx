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
 * A group of the Bot panel (Grok's: a quiet label, an optional action at its right, then one
 * borderless card in the bubble grey, `bg-bot-bubble`: #f2f2f4 light, the surface dark), on T3's ThreadDetailsSection shape: a group whose card renders
 * nothing collapses, label and all. Its rows hover and press a step away from the card's own grey
 * (`--panel-row-hover`, `--panel-row-press`), whichever theme: the app's row greys sit below it in dark.
 */
export function PanelGroup(props: { readonly label: string; readonly hideLabel?: boolean; readonly action?: ReactNode; readonly children: ReactNode; readonly testId?: string; readonly ref?: Ref<HTMLElement> }) {
  return (
    <section aria-label={props.label} className="grid gap-1.5 has-[>div:last-child:empty]:hidden" data-testid={props.testId} ref={props.ref}>
      {props.hideLabel ? null : (
        <div className="flex min-h-7 items-center justify-between gap-2 ps-3 pe-1">
          <h3 className="truncate text-[13.5px] text-muted-foreground">{props.label}</h3>
          {props.action}
        </div>
      )}
      <div className="overflow-hidden rounded-[16px] bg-[var(--panel-card,var(--bot-bubble))] [--panel-row-hover:color-mix(in_srgb,var(--foreground)_6%,transparent)] [--panel-row-press:color-mix(in_srgb,var(--foreground)_10%,transparent)]">
        {props.children}
      </div>
    </section>
  );
}

/**
 * A panel row's box (PanelRow, the Routines and Computer rows): 36px as Grok's (44px on a phone),
 * full bleed in its card. The hover fades in; a press darkens at once and lets go on the same fade.
 */
export const PANEL_ROW =
  "flex min-h-9 w-full items-center gap-3 px-3.5 py-1.5 text-start outline-none transition-[background-color] duration-(--duration-color) hover:bg-(--panel-row-hover) focus-visible:bg-(--panel-row-hover) focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset active:bg-(--panel-row-press) active:duration-0 max-md:min-h-11";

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
      <span className={cn("block text-[15px] text-foreground", props.wrap ? "text-pretty" : "truncate")}>{props.heading}</span>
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
      {end === undefined ? <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /> : end}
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
