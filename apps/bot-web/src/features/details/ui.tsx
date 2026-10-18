/**
 * The details pane's building blocks, after docs/hld/mockup.html: `.blk-h` (a faint block
 * heading with actions on the right), `.list` / `.li` (icon · title over a muted line · end slot),
 * phone sizes from the mockup's phone sheet (15.5/13.5px, ≥44px rows).
 */
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useSyncExternalStore, type ComponentProps, type ReactNode } from "react";

export function BlockHeading(props: { readonly title: string; readonly id?: string; readonly children?: ReactNode }) {
  return (
    <div className="mb-1.5 flex min-h-6 items-center text-xs font-medium text-faint max-md:text-[13px]">
      <h2 id={props.id}>{props.title}</h2>
      {props.children ? <span className="ms-auto flex items-center gap-1.5 font-normal text-muted-foreground">{props.children}</span> : null}
    </div>
  );
}

/** The mockup's `.list`: rows bleed 8px into the pane's padding so their hover fills it. */
export function RowList(props: { readonly children: ReactNode; readonly className?: string; readonly label?: string }) {
  return (
    <div aria-label={props.label} className={cn("-mx-2 grid gap-0.5", props.className)} role={props.label ? "list" : undefined}>
      {props.children}
    </div>
  );
}

const ROW = "grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-[7px] text-start max-md:min-h-11 max-md:py-2.5";

/** `wrapSubtitle`: the muted line wraps instead of truncating (when it carries a link or must read in full). */
export function RowBody(props: { readonly icon: ReactNode; readonly heading: ReactNode; readonly subtitle?: ReactNode; readonly end?: ReactNode; readonly wrapSubtitle?: boolean }) {
  return (
    <>
      <span aria-hidden="true" className="grid place-items-center text-muted-foreground [&_svg]:size-3.5 max-md:[&_svg]:size-4">
        {props.icon}
      </span>
      <span className="min-w-0">
        <b className="block truncate text-[13px] font-medium text-strong max-md:text-[15.5px]">{props.heading}</b>
        {props.subtitle ? <span className={cn("block text-xs text-muted-foreground max-md:text-[13.5px]", props.wrapSubtitle ? "text-pretty" : "truncate")}>{props.subtitle}</span> : null}
      </span>
      {props.end === undefined ? <span /> : <span className="flex items-center">{props.end}</span>}
    </>
  );
}

/** A clickable `.li`. */
export function RowButton(props: ComponentProps<"button"> & { readonly icon: ReactNode; readonly heading: ReactNode; readonly subtitle?: ReactNode; readonly end?: ReactNode }) {
  const { icon, heading, subtitle, end, className, ...rest } = props;
  return (
    <button className={cn(ROW, "outline-none hover:bg-row-hover focus-visible:bg-row-hover focus-visible:ring-1 focus-visible:ring-ring", className)} type="button" {...rest}>
      <RowBody end={end} heading={heading} icon={icon} subtitle={subtitle} />
    </button>
  );
}

/** A static `.li` (its end slot may hold a control). */
export function RowStatic(props: ComponentProps<"div"> & { readonly icon: ReactNode; readonly heading: ReactNode; readonly subtitle?: ReactNode; readonly end?: ReactNode; readonly wrapSubtitle?: boolean }) {
  const { icon, heading, subtitle, end, className, wrapSubtitle, ...rest } = props;
  return (
    <div className={cn(ROW, className)} {...rest}>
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
