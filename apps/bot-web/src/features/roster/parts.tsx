/**
 * Small roster pieces (mockup `.dot`, `.avw .badge`, `.st-word`): the desktop status dot, the
 * avatar with its badge for phones and pins, and the status word. The long press that opens the
 * phone action sheet is the shared hold, `~/lib/hold`.
 */
import type { RosterRow, RosterStatus } from "@open-bots/bot-kit/roster";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";

const DOT: Readonly<Record<RosterStatus, string | null>> = {
  "needs-you": "bg-warning",
  error: "bg-destructive",
  unread: "bg-strong",
  working: "bg-success ring-[3px] ring-success/20",
  idle: null,
};

/**
 * Dots and badges stay mounted and change in place: a colour change crossfades (200ms ease), one
 * that appears fades and scales in from 0.8 (no scale under reduced motion), one that clears goes
 * at once: a transition takes its values from the new style, and the idle style has none (exits
 * faster than entrances). Plain transitions on purpose, not @starting-style: React moves row
 * nodes when the order changes, and a moved node would replay an entrance. Nothing animates on
 * first render. Never a pulse or a loop.
 */
export function dotMotion(tone: string | null): string {
  return tone === null
    ? "scale-(--motion-pop-from) opacity-0"
    : cn("[transition:background-color_var(--duration-enter)_ease,opacity_var(--duration-enter)_var(--ease-out),scale_var(--duration-enter)_var(--ease-out)] motion-reduce:[transition-property:background-color,opacity]", tone);
}

/**
 * A row's 7px dot. Rows show it for unread only (simplify-v04 change 4: every other state is a word
 * beside it, colour alone isn't accessible); the other tones remain for callers that badge.
 */
export function StatusDot(props: { readonly status: RosterStatus; readonly className?: string }) {
  const tone = DOT[props.status];
  return <span aria-hidden="true" className={cn("block size-[7px] shrink-0 rounded-full", dotMotion(tone), props.className)} data-status-dot={tone === null ? undefined : props.status} />;
}

/**
 * The desktop row's status slot on its name line (T3's P3, simplify-v04 change 4): the status word
 * when the row needs a glance (Approval, Question, Sign-in, Working, Failed, Handoff), else its
 * time. On the name line only, so the status line under it keeps the row's whole width (design
 * review of M1). Colour is never the only signal; the unread dot is `rowDot`'s, on the status line.
 */
export function StatusSlot(props: { readonly row: Pick<RosterRow, "status" | "statusWord">; readonly time: string | null }) {
  const { row } = props;
  return row.statusWord ? (
    <span className={cn("text-[12px] leading-normal font-medium whitespace-nowrap", WORD_TONE[row.status])} data-testid="roster-status-word">
      {row.statusWord}
    </span>
  ) : props.time ? (
    <time className="text-[12px] leading-normal whitespace-nowrap text-faint">{props.time}</time>
  ) : null;
}

/** The row's dot: unread only, and only when no word says more. */
export const rowDot = (row: Pick<RosterRow, "statusWord" | "unread">): RosterStatus => (!row.statusWord && row.unread ? "unread" : "idle");

/** Status word colors: the token's readable foreground (the mockup's amber on white is 2.6:1). */
export const WORD_TONE: Readonly<Record<RosterStatus, string>> = {
  "needs-you": "text-warning-foreground",
  error: "text-destructive-foreground",
  unread: "text-foreground",
  working: "text-success-foreground",
  idle: "text-muted-foreground",
};

export const BADGE: Readonly<Record<RosterStatus, string | null>> = {
  "needs-you": "bg-warning",
  error: "bg-destructive",
  unread: "bg-strong",
  working: "bg-success",
  idle: null,
};

/**
 * A Bot's avatar with the phone badge on it (Fable round 3: the state lives on the avatar). Pins
 * and list rows badge needs-you, working and failed; unread is the row's dot, or a pin's bold
 * name (Fable's pins decision: a black badge read as "off" beside the three real states).
 * `fluid`: at most `size`, else the cell's width (the phone grid at 320px).
 */
export function RosterAvatar(props: {
  readonly row: Pick<RosterRow, "avatar" | "status" | "name"> & Partial<Pick<RosterRow, "waitingOnYou">>;
  readonly size: number;
  readonly badge: "pin" | "list" | "none";
  readonly className?: string;
  readonly fluid?: boolean;
}) {
  const { row, size } = props;
  const shown = props.badge !== "none" && (row.status === "needs-you" || row.status === "working" || row.status === "error");
  const tone = shown ? BADGE[row.status] : null;
  // Its last reply hands back (no card open): a quiet ring in the needs-you colour, never the solid badge.
  const asks = props.badge !== "none" && !shown && row.waitingOnYou === true;
  const box = props.fluid ? { width: `min(${size}px, 100%)`, aspectRatio: "1 / 1" } : { width: size, height: size };
  return (
    <span className={cn("relative block shrink-0", props.className)} style={box}>
      <BotAvatar className={props.fluid ? "size-full" : undefined} color={row.avatar?.color ?? null} shape={row.avatar?.shape ?? null} size={size} />
      {props.badge === "none" ? null : (
        <span
          aria-hidden="true"
          className={cn(
            "absolute block rounded-full",
            dotMotion(asks ? "bg-canvas" : tone),
            asks && "border-[1.5px] border-warning",
            props.badge === "pin" ? "end-1.5 bottom-1.5 size-4 shadow-[0_0_0_3px_var(--canvas)]" : "-end-px -bottom-px size-3 shadow-[0_0_0_2.5px_var(--canvas)]",
          )}
          data-badge={asks ? "waiting-on-you" : tone === null ? undefined : row.status}
        />
      )}
    </span>
  );
}

