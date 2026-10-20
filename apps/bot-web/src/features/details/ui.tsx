/**
 * The Bot panel's building blocks, on T3's settings markup (`settingsLayout`: SettingsSection's
 * header and card, SettingsRow's type: a `text-sm` title over a `text-xs` muted line). Rows keep
 * an icon column. In a card (`RowList variant="divided"`) they are full-bleed, divided like
 * SettingsGroup's rows; elsewhere (Chats, Settings › Rules) rounded hover rows. Touch rows ≥44px.
 */
import { SettingsSection } from "@open-bots/bot-ui/components/settingsLayout";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { createContext, useContext, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";

/** T3's SettingsSection; its card clips the rows' hover to its rounded corners. */
export function PaneSection(props: ComponentProps<typeof SettingsSection>) {
  return <SettingsSection {...props} className={cn("[&>:last-child]:overflow-hidden", props.className)} />;
}

/** A line inside a card that isn't a row (an empty state, a note): SettingsRow's padding and type. */
export function PaneNote(props: ComponentProps<"p">) {
  const { className, ...rest } = props;
  return <p className={cn("px-3 py-3 text-xs text-muted-foreground sm:px-4", className)} {...rest} />;
}

type RowVariant = "plain" | "divided";
const RowVariantContext = createContext<RowVariant>("plain");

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
  return (
    <>
      <span aria-hidden="true" className="grid place-items-center text-muted-foreground [&_svg]:size-4">
        {props.icon}
      </span>
      <span className="min-w-0 space-y-0.5">
        <b className="block truncate text-sm font-medium text-foreground">{props.heading}</b>
        {props.subtitle ? <span className={cn("block text-xs text-muted-foreground", props.wrapSubtitle ? "text-pretty" : "truncate")}>{props.subtitle}</span> : null}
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
