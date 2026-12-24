/**
 * The quiet-hours day line (docs/design/shell/settings-plus.md §1.5): one rounded track that runs a
 * whole day, the quiet band on `--night`, the rest on `--day`, two handles at the band's ends, and
 * the times under it. The numbers are bot-kit `notify/dayLine` (pure); this file draws them and
 * turns pointer and keys into a new window.
 *
 * - Drag a handle to move one end, the band to move both (its length kept). The handle follows the
 *   pointer 1:1 while it moves; on release it settles onto the 15-minute step over
 *   `--duration-color` with `--ease-out` (the one layout transition here, never during a drag,
 *   never from keys, none under reduced motion). Pointer capture on the track, one pointer at a
 *   time; `touch-action: none` on the handles and the band only, so the page still scrolls from the
 *   rest of the line.
 * - Each handle is a `slider` ("Quiet hours start", value text "10:30 PM", in the app's own clock): arrows 15 minutes, Page Up
 *   / Page Down an hour, Home / End the line's two ends.
 * - The line starts where the band is one piece (noon, midnight, or the middle of the day), picked
 *   again only when nothing is being dragged, so it never moves under a finger.
 * - `editable: false` (a phone, which may only make things quieter): the band, no handles.
 *
 * The caller owns the window: `onPreview` while a drag moves (the fields under it follow), and
 * `onCommit` on release or a key, with the same window the two time fields would write.
 */
import {
  bands,
  clockWords,
  dayMiddle,
  dragBand,
  dragHandle,
  handlePositions,
  labelRoom,
  lineOrigin,
  minutesToClock,
  roundSpan,
  spanOf,
  stepKey,
  ticks,
  timeLabels,
  type QuietSpan,
} from "@open-bots/bot-kit/notify";
import { MoonIcon, SunIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { cn } from "../lib/utils";

export interface DayLineProps {
  /** Minutes of the day: the window runs from start up to end (it may wrap midnight). */
  readonly start: number;
  readonly end: number;
  /** Quiet hours on: off, the line is all day and has no handles. */
  readonly enabled: boolean;
  /** False on a credential that may only make things quieter: no handles, the band can't be moved. */
  readonly editable: boolean;
  /** A "Brief" chip just after the band's end (the morning brief is on). */
  readonly brief?: boolean;
  /** "Check-ins" in the day's larger piece (check-ins are on). */
  readonly checkIns?: boolean;
  /** While a drag moves: the window it would save (whole minutes, on the step); null when it ends. */
  readonly onPreview?: (next: QuietSpan | null) => void;
  /** A release or a key: the new window, in whole minutes. `via` says which, so keys can be batched. */
  readonly onCommit: (next: QuietSpan, via: "pointer" | "key") => void;
  readonly className?: string;
}

type Part = "start" | "end" | "band";

interface Drag {
  readonly pointerId: number;
  readonly part: Part;
  readonly left: number;
  readonly width: number;
  readonly x0: number;
  readonly from: QuietSpan;
  readonly origin: number;
}

const LABEL: Readonly<Record<"start" | "end", string>> = { start: "Quiet hours start", end: "Quiet hours end" };
/** Below this (in 16px-text pixels) the line is a phone's: a mark every 6 hours, not 3 (and 12 under 260). */
const NARROW = 480;
/** Room the Brief chip takes, to keep it inside the line. */
const BRIEF_PX = 60;
const SETTLE = "transition-[left,width] duration-(--duration-color) ease-(--ease-out) motion-reduce:transition-none";

const same = (a: QuietSpan, b: QuietSpan) => a.start === b.start && a.end === b.end;

export function DayLine(props: DayLineProps) {
  const track = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  // The page's text size against 16px: at 200% text, labels need twice the room.
  const [scale, setScale] = useState(1);
  // The drag lives in a ref (pointer events read it at once) and in state (what is drawn).
  const dragging = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // A drag's live window: `raw` follows the pointer 1:1, `step` is what a release would save.
  const [live, setLive] = useState<{ readonly raw: QuietSpan; readonly step: QuietSpan } | null>(null);
  // After a release the band glides onto its step; any new move turns that off.
  const [settle, setSettle] = useState(false);

  useLayoutEffect(() => {
    const element = track.current;
    if (element === null) return;
    const measure = () => {
      setWidth(element.getBoundingClientRect().width);
      const root = Number.parseFloat(getComputedStyle(element.ownerDocument.documentElement).fontSize);
      setScale(Number.isFinite(root) && root > 0 ? root / 16 : 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const saved: QuietSpan = { start: props.start, end: props.end };
  const shown = live?.raw ?? saved;
  // What the strong times and the value text say: whole minutes, on the step while dragging.
  const words = live?.step ?? saved;
  const origin = drag?.origin ?? lineOrigin(saved);
  const w = width > 0 ? width : 600;
  const on = props.enabled;
  const handles = on && props.editable;

  const snapped = (part: Part, clientX: number, d: Drag): QuietSpan =>
    part === "band" ? dragBand(d.from, (clientX - d.x0) / d.width, true) : dragHandle(d.from, part, (clientX - d.left) / d.width, d.origin, true);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!handles || dragging.current !== null || event.button !== 0) return;
    const target = (event.target as Element).closest<HTMLElement>("[data-part]");
    const part = target?.dataset.part as Part | undefined;
    if (part === undefined || track.current === null) return;
    event.preventDefault();
    const rect = track.current.getBoundingClientRect();
    try {
      track.current.setPointerCapture(event.pointerId);
    } catch {
      // a synthetic pointer (a scripted check) can't be captured
    }
    if (part !== "band") target?.focus({ preventScroll: true });
    setSettle(false);
    const next: Drag = { pointerId: event.pointerId, part, left: rect.left, width: rect.width || w, x0: event.clientX, from: saved, origin };
    dragging.current = next;
    setDrag(next);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragging.current;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    const raw =
      drag.part === "band"
        ? dragBand(drag.from, (event.clientX - drag.x0) / drag.width, false)
        : dragHandle(drag.from, drag.part, (event.clientX - drag.left) / drag.width, drag.origin, false);
    const step = roundSpan(snapped(drag.part, event.clientX, drag));
    setLive({ raw, step });
    props.onPreview?.(step);
  };
  const finish = (event: PointerEvent<HTMLDivElement>, keep: boolean) => {
    const drag = dragging.current;
    if (drag === null || event.pointerId !== drag.pointerId) return;
    dragging.current = null;
    const next = roundSpan(snapped(drag.part, event.clientX, drag));
    setDrag(null);
    setLive(null);
    // Glide onto the step only if the line keeps its start; a new start redraws everything at once.
    setSettle(keep && lineOrigin(next) === drag.origin);
    props.onPreview?.(null);
    if (keep && !same(next, drag.from)) props.onCommit(next, "pointer");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, part: "start" | "end") => {
    const next = stepKey(saved, part, event.key, origin);
    if (next === null) return;
    event.preventDefault();
    setSettle(false);
    const whole = roundSpan(next);
    if (!same(whole, saved)) props.onCommit(whole, "key");
  };

  const pieces = on ? bands(shown, origin) : [];
  const at = handlePositions(shown, origin);
  // Labels are laid out in text-sized pixels (the line's width over the text scale), then drawn back.
  const ew = w / scale;
  const every = ew >= NARROW ? 180 : ew >= 260 ? 360 : 720;
  // The strong times follow the handles; their words are what a release would save.
  const labels = on
    ? timeLabels(shown, origin, ew).map((label) => ({
        ...label,
        x: label.x * scale,
        text: label.key === "start" ? clockWords(words.start) : label.key === "end" ? clockWords(words.end) : `${clockWords(words.start)}–${clockWords(words.end)}`,
      }))
    : [];
  const room = labelRoom();
  const marks = ticks(
    origin,
    ew,
    every,
    labels.map((label) => ({ x: label.x / scale, room: label.key === "both" ? room.clearBoth : room.clear })),
  ).map((mark) => ({ ...mark, x: mark.x * scale, labelX: mark.labelX * scale }));
  const middle = dayMiddle(on ? shown : null, origin, w);
  // The day's larger piece, in px: too thin for the sun (or the Check-ins label) and they stay off.
  const dayPx = on ? (pieces.length === 1 ? Math.max(at.start, 1 - at.end) : 1 - spanOf(shown) / 1440) * w : w;
  const empty = on && spanOf(shown) === 0;
  const briefLeft = Math.min(at.end * w + 12, w - BRIEF_PX - 4) >= at.end * w + 4 ? at.end * w + 12 : at.end * w - BRIEF_PX - 12;

  return (
    <div className={cn("min-w-0 px-4 pt-3.5 pb-1.5", props.className)} data-dragging={drag?.part} data-slot="day-line" data-testid="day-line" dir="ltr">
      <div
        aria-label={`Your day, from ${clockWords(origin)}`}
        className={cn("relative h-[92px] touch-pan-y overflow-hidden rounded-[12px] bg-day select-none max-md:h-[84px]", !on && "grid place-items-center")}
        data-origin={minutesToClock(origin)}
        data-state={on ? "on" : "off"}
        onLostPointerCapture={(event) => finish(event, true)}
        onPointerCancel={(event) => finish(event, false)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => finish(event, true)}
        ref={track}
        role="group"
      >
        {pieces.map((piece, index) => (
          <div
            className={cn("absolute inset-y-0 bg-night text-night-fg", handles && "cursor-grab touch-none active:cursor-grabbing", settle && SETTLE)}
            data-part={handles ? "band" : undefined}
            data-testid="day-line-band"
            key={index}
            style={{ left: `${piece.left * 100}%`, width: `${piece.width * 100}%` }}
          >
            {piece.width * w > 40 ? <MoonIcon aria-hidden className="absolute top-3.5 left-1/2 size-[18px] -translate-x-1/2" strokeWidth={1.75} /> : null}
            {piece.width * w > 64 ? <span className="absolute inset-x-0 bottom-2.5 truncate px-1.5 text-center text-xs font-medium">Quiet</span> : null}
          </div>
        ))}
        {on ? (
          dayPx < 40 ? null : <SunIcon aria-hidden className="absolute top-3.5 size-[18px] -translate-x-1/2 text-warning" strokeWidth={1.75} style={{ left: `${middle * 100}%` }} />
        ) : (
          <>
            <SunIcon aria-hidden className="size-[18px] text-warning" strokeWidth={1.75} />
            {/* Said once on screen: by the page's line and the switch under the band (design-2). */}
            <p className="sr-only" data-testid="day-line-off" dir="auto">
              Quiet hours are off. Pushes arrive any time.
            </p>
          </>
        )}
        {empty ? (
          <p className="absolute inset-x-0 bottom-2.5 px-4 text-center text-xs text-muted-foreground" dir="auto">
            Start and end are the same, so nothing is held.
          </p>
        ) : on && props.checkIns && dayPx >= 88 * scale ? (
          <span className="absolute bottom-2.5 -translate-x-1/2 text-xs font-medium whitespace-nowrap text-muted-foreground" data-testid="day-line-check-ins" style={{ left: `${middle * 100}%` }}>
            Check-ins
          </span>
        ) : null}
        {on && props.brief && !empty ? (
          <span
            className={cn("absolute top-2.5 flex h-[22px] items-center gap-1 rounded-full bg-surface ps-1.5 pe-2 text-11 font-semibold whitespace-nowrap text-strong shadow-sm", settle && SETTLE)}
            data-testid="day-line-brief"
            style={{ left: briefLeft }}
          >
            <i aria-hidden className="size-1.5 rounded-full bg-warning" />
            Brief
          </span>
        ) : null}
        {handles
          ? (["start", "end"] as const).map((part) => (
              <div
                aria-label={LABEL[part]}
                aria-orientation="horizontal"
                aria-valuemax={1439}
                aria-valuemin={0}
                aria-valuenow={part === "start" ? words.start : words.end}
                aria-valuetext={clockWords(part === "start" ? words.start : words.end)}
                className={cn("group absolute inset-y-0 z-[2] -ml-[22px] grid w-11 cursor-ew-resize touch-none place-items-center outline-none", settle && SETTLE)}
                data-part={part}
                data-testid={`day-line-${part}`}
                key={part}
                onKeyDown={(event) => onKeyDown(event, part)}
                role="slider"
                style={{ left: `${(part === "start" ? at.start : at.end) * 100}%` }}
                tabIndex={0}
              >
                <span className="grid h-10 w-3.5 place-items-center rounded-full bg-surface shadow-md ring-1 ring-border group-focus-visible:ring-2 group-focus-visible:ring-strong">
                  <span className="h-3.5 w-0.5 rounded-sm bg-faint" />
                </span>
              </div>
            ))
          : null}
      </div>
      <div aria-hidden className="relative mt-1.5 h-[26px] tabular-nums" data-testid="day-line-ticks">
        {marks.map((mark) => (
          <span key={`${mark.text}-${mark.x}`}>
            <i className="absolute -top-1.5 h-1 w-px bg-border" style={{ left: mark.x }} />
            <span className="absolute -translate-x-1/2 text-xs whitespace-nowrap text-faint" style={{ left: mark.labelX }}>
              {mark.text}
            </span>
          </span>
        ))}
        {labels.map((label) => (
          <span
            className={cn("absolute -translate-x-1/2 text-[0.8125rem] font-semibold whitespace-nowrap text-strong", settle && SETTLE)}
            data-testid={`day-line-time-${label.key}`}
            key={label.key}
            style={{ left: label.x }}
          >
            {label.text}
          </span>
        ))}
      </div>
    </div>
  );
}
