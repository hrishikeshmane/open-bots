/**
 * The live waveform while you dictate (T3 web's VoiceWaveform, VoiceInputPill.tsx, redrawn): a row
 * of rounded bars that scrolls right to left, the newest bar the current microphone level.
 *
 * Motion (Emil, animation-performance): one canvas, painted in a requestAnimationFrame loop at the
 * display's rate (60, 90 or 120 Hz). The level is read through `readLevel` each frame, never React
 * state, so nothing re-renders while it plays. The capture's level arrives at about 20 Hz; each
 * frame eases toward it (frame-rate independent) and the row slides by a fraction of a bar between
 * samples, so it flows instead of stepping. The left edge fades out with a static CSS mask.
 * Reduced motion: the bars hold still and only their opacity follows your voice.
 */
import { useEffect, useRef } from "react";

import { cn } from "../lib/utils";

const BAR_WIDTH = 2;
const BAR_GAP = 2;
/** A new bar every this many ms (the capture meters every 50 ms). */
const BAR_INTERVAL_MS = 50;
/** How quickly the drawn level follows the measured one (ms to close ~63% of the gap). */
const RISE_MS = 35;
const FALL_MS = 90;
/** The quietest bar, as a fraction of the height (a dot, so the row reads as live). */
const FLOOR = 0.12;

export function VoiceWaveform(props: { readonly readLevel: () => number; readonly className?: string }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const readLevel = useRef(props.readLevel);
  readLevel.current = props.readLevel;

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let width = 0;
    let height = 0;
    let color = "currentColor";
    let bars: Array<number> = [];
    const pitch = BAR_WIDTH + BAR_GAP;

    const measure = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      const box = element.getBoundingClientRect();
      width = box.width;
      height = box.height;
      element.width = Math.max(1, Math.round(width * ratio));
      element.height = Math.max(1, Math.round(height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      color = getComputedStyle(element).color;
      const count = Math.ceil(width / pitch) + 2;
      bars = bars.length >= count ? bars.slice(bars.length - count) : [...Array<number>(count - bars.length).fill(0), ...bars];
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);

    let frame = 0;
    let last = performance.now();
    let sinceBar = 0;
    let drawn = 0;
    const paint = (now: number) => {
      const elapsed = Math.min(100, now - last);
      last = now;
      const target = Math.max(0, Math.min(1, readLevel.current()));
      drawn += (target - drawn) * (1 - Math.exp(-elapsed / (target > drawn ? RISE_MS : FALL_MS)));
      const still = reduced?.matches === true;
      sinceBar += elapsed;
      while (sinceBar >= BAR_INTERVAL_MS) {
        sinceBar -= BAR_INTERVAL_MS;
        bars.shift();
        bars.push(drawn);
      }
      // Each new bar slides in from just past the right edge over one interval.
      const start = width - BAR_WIDTH + (still ? 0 : pitch - (sinceBar / BAR_INTERVAL_MS) * pitch);
      context.clearRect(0, 0, width, height);
      context.fillStyle = color;
      const middle = height / 2;
      // Right-aligned: the newest (live) bar at the right edge, the row sliding left.
      for (let index = bars.length - 1, x = start; index >= 0 && x > -pitch; index -= 1, x -= pitch) {
        const live = index === bars.length - 1;
        const level = live ? drawn : bars[index]!;
        const barHeight = Math.max(BAR_WIDTH, height * (still ? 0.35 : FLOOR + (1 - FLOOR) * level));
        context.globalAlpha = still ? 0.3 + 0.7 * drawn : 0.35 + 0.65 * Math.min(1, level * 1.6);
        context.beginPath();
        if (typeof context.roundRect === "function") context.roundRect(x, middle - barHeight / 2, BAR_WIDTH, barHeight, BAR_WIDTH / 2);
        else context.rect(x, middle - barHeight / 2, BAR_WIDTH, barHeight);
        context.fill();
      }
      context.globalAlpha = 1;
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, []);

  return (
    <canvas
      aria-hidden="true"
      className={cn("block h-5 min-w-0 flex-1 text-foreground [mask-image:linear-gradient(to_right,transparent,black_28px)]", props.className)}
      data-testid="voice-waveform"
      ref={canvas}
    />
  );
}
