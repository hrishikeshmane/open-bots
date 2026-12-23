/**
 * Small roster pieces (mockup `.dot`, `.avw .badge`, `.st-word`): the desktop status dot, the
 * avatar with its badge for phones and pins, and the status word. The long press that opens the
 * phone action sheet is the shared hold, `~/lib/hold`.
 */
import type { RosterRow, RosterStatus } from "@open-bots/bot-kit/roster";
import { BotAvatar, type AvatarState } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { StarIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { avatarBadge } from "./rowView";
import { anySignedOut } from "../../connection/keptData";
import { LOOKS_KEY } from "../../lib/bots/knownNames";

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
 * nodes when the order changes, and a moved node would replay an entrance. `animate: false` (a
 * dot's first tone, `useDotMotion`) lands at once. Never a pulse or a loop.
 */
export function dotMotion(tone: string | null, animate = true): string {
  if (tone === null) return "scale-(--motion-pop-from) opacity-0";
  return animate
    ? cn("[transition:background-color_var(--duration-enter)_ease,opacity_var(--duration-enter)_var(--ease-out),scale_var(--duration-enter)_var(--ease-out)] motion-reduce:[transition-property:background-color,opacity]", tone)
    : tone;
}

/**
 * `dotMotion` for a mounted dot: its first tone arrives at once (statuses land a second or two
 * after a load, and that is not news), every change after it moves.
 */
export function useDotMotion(tone: string | null): string {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (tone !== null) setSettled(true);
  }, [tone]);
  return dotMotion(tone, settled);
}

/**
 * A row's 7px dot. Rows show it for unread only (simplify-v04 change 4: every other state is a word
 * beside it, colour alone isn't accessible); the other tones remain for callers that badge.
 */
export function StatusDot(props: { readonly status: RosterStatus; readonly className?: string }) {
  const tone = DOT[props.status];
  const motion = useDotMotion(tone);
  return <span aria-hidden="true" className={cn("block size-[7px] shrink-0 rounded-full", motion, props.className)} data-status-dot={tone === null ? undefined : props.status} />;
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
    <span className={cn("text-12 leading-normal font-medium whitespace-nowrap", WORD_TONE[row.status])} data-testid="roster-status-word">
      {row.statusWord}
    </span>
  ) : props.time ? (
    <time className="text-12 leading-normal whitespace-nowrap text-faint">{props.time}</time>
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

/** What a row's avatar acts out: a failure droops (the `failed` state); a card asks for you; unread is at rest. */
const AVATAR_STATE: Readonly<Record<RosterStatus, AvatarState>> = {
  "needs-you": "needs-you",
  error: "failed",
  unread: "idle",
  working: "working",
  idle: "idle",
};

type Look = { readonly shape: string | null; readonly color: string | null };
let looks: Record<string, Look> | null = null;

/** The looks rows last showed, per slug: a load draws each face from here until its bot.json is read. */
function storedLooks(): Record<string, Look> {
  if (looks !== null) return looks;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(LOOKS_KEY) ?? "{}");
    looks = parsed !== null && typeof parsed === "object" ? (parsed as Record<string, Look>) : {};
  } catch {
    looks = {}; // storage unavailable or unreadable: start empty
  }
  return looks;
}

function rememberLook(slug: string, look: Look): void {
  const all = storedLooks();
  if (all[slug]?.shape === look.shape && all[slug]?.color === look.color) return;
  all[slug] = look;
  // A signed-out browser writes nothing about its Bots down (lib/bots/knownNames.ts).
  if (anySignedOut()) return;
  try {
    window.localStorage.setItem(LOOKS_KEY, JSON.stringify(all));
  } catch {
    // storage full or unavailable: this tab still has it
  }
}

/**
 * The face a row draws: its bot.json's look, else the one it showed last time, else none yet (a
 * blank disc). Never the look the slug hashes to while bot.json is still on its way: that drew
 * another character for a moment on every load (avatars QA).
 */
function useRowLook(slug: string | undefined, avatar: RosterRow["avatar"]): Look | null {
  const known = avatar === null ? null : { shape: avatar.shape, color: avatar.color };
  useEffect(() => {
    if (slug !== undefined && known !== null) rememberLook(slug, known);
  }, [slug, known?.shape, known?.color]); // eslint-disable-line react-hooks/exhaustive-deps
  return known ?? (slug === undefined ? null : (storedLooks()[slug] ?? null));
}

/**
 * A Bot's avatar with its one corner badge (Fable round 3, Grok: the state lives on the face;
 * `avatarBadge` picks it): a card, work or a failure as a solid dot, a reply that hands back as a
 * quiet ring, else the primary Bot's star. Unread is the row's weight, or a pin's bold name.
 * `fluid`: at most `size`, else the cell's width (the phone grid at 320px). Badged avatars (rows and
 * pins) act out the Bot's status; unbadged ones (palette, overlay, sheet) stay still.
 */
export function RosterAvatar(props: {
  readonly row: Pick<RosterRow, "avatar" | "status" | "name"> & Partial<Pick<RosterRow, "waitingOnYou" | "primary" | "slug" | "workUnknown" | "handoffWaiting">>;
  readonly size: number;
  readonly badge: "pin" | "list" | "none";
  readonly className?: string;
  readonly fluid?: boolean;
}) {
  const { row, size } = props;
  const kind = props.badge === "none" ? null : avatarBadge(row);
  const asks = kind === "waiting-on-you";
  const tone = kind === null || asks ? null : kind === "primary" ? "bg-warning" : BADGE[kind];
  const box = props.fluid ? { width: `min(${size}px, 100%)`, aspectRatio: "1 / 1" } : { width: size, height: size };
  // The quiet ring's hollow is what the face sits on too (the row's grey, else the canvas).
  const badgeMotion = useDotMotion(asks ? "bg-[var(--row-surface,var(--canvas))]" : tone);
  const look = useRowLook(row.slug, row.avatar);
  return (
    <span className={cn("relative block shrink-0", props.className)} style={box}>
      {look === null ? (
        <span aria-hidden="true" className="block size-full rounded-full bg-control" data-avatar-shape="pending" />
      ) : (
        <BotAvatar
          className={props.fluid ? "size-full" : undefined}
          color={look.color}
          seed={row.slug}
          shape={look.shape}
          size={size}
          state={props.badge === "none" ? undefined : row.workUnknown === true ? null : AVATAR_STATE[row.status]}
        />
      )}
      {props.badge === "none" ? null : (
        <span
          aria-hidden="true"
          className={cn(
            "absolute grid place-items-center rounded-full",
            // One badge that changes in place: its colour crossfades (dotMotion), never a jump.
            badgeMotion,
            asks && "border-[1.5px] border-warning",
            // Grok's corner badge at row size (its stylesheet: ~10px in the face's corner, a ~1.6px
            // cutout), the ring cut from what the face sits on: the row's grey, else the canvas.
            props.badge === "pin"
              ? "end-1.5 bottom-1.5 size-4 shadow-[0_0_0_3px_var(--canvas)]"
              : size >= 44
                ? "end-0 bottom-0 size-3 shadow-[0_0_0_2px_var(--row-surface,var(--canvas))]"
                : "end-0 bottom-0 size-2.5 shadow-[0_0_0_1.5px_var(--row-surface,var(--canvas))]",
          )}
          data-badge={kind ?? undefined}
          data-launcher-fed={row.handoffWaiting === true ? "" : undefined}
        >
          {kind === "primary" ? (
            <StarIcon
              // The star is who the Bot is, not news: it never fades in (it showed on every ⌘K and ⌘B).
              className={cn("fill-current text-canvas", props.badge === "pin" ? "size-2.5" : size >= 44 ? "size-2" : "size-[7px]")}
              data-testid="roster-primary-star"
              strokeWidth={0}
            />
          ) : null}
        </span>
      )}
    </span>
  );
}
