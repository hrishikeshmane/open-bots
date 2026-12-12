/**
 * A streaming reply as steady typing (docs/design/motion/PLANS/012-chat-feel.md).
 *
 *   usePacedText  the Markdown to render: bot-kit chat/reveal's prefix, stepped on animation frames
 *                 (a render per step, at most one every --duration-stream-step), on top of the
 *                 chat's frame batching (useFrameAtomValue); the whole text once the stream ends
 *   useWordFade   each newly shown word fades in over --duration-word-fade: a veil in the bubble's
 *                 colour lies over the words a step added and fades out (opacity, on the
 *                 compositor); a few boxes per step at most, gone when they finish, outside the
 *                 text and its layout
 *
 * Under reduced motion neither runs: the text shows as it comes, a frame at a time.
 */
import { REVEAL_PACE, revealedText, startReveal, stepReveal, type Reveal, type RevealPace } from "@open-bots/bot-kit/chat";
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { readCssDuration } from "~/lib/cssTime";
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";

const reducedMotion = () => typeof window === "undefined" || prefersReducedMotion();

/** The pace, from theme.css once per document (it never changes them at runtime). */
let pace: RevealPace | null = null;
function readPace(): RevealPace {
  pace ??= {
    ...REVEAL_PACE,
    stepMs: readCssDuration("--duration-stream-step", REVEAL_PACE.stepMs),
    longStepMs: readCssDuration("--duration-stream-step-long", REVEAL_PACE.longStepMs),
    catchUpMs: readCssDuration("--duration-stream-catch-up", REVEAL_PACE.catchUpMs),
  };
  return pace;
}

/**
 * How much slower than the pace this device steps (1: at the pace, up to 8). Each long task (over
 * 50 ms, the browser's own `longtask` entries) while a reply is paced doubles it; each second
 * without one halves it. Measured: at 4x CPU a step's render and style pass on a long chat is a
 * long task by itself, and stepping at the pace there added more than one long task a second.
 */
let slowdown = 1;
let lastLong = 0;
let watching = false;
function watchLongTasks() {
  if (watching || typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes("longtask")) return;
  watching = true;
  new PerformanceObserver((list) => {
    if (list.getEntries().length === 0) return;
    slowdown = Math.min(8, slowdown * 2);
    lastLong = performance.now();
  }).observe({ type: "longtask" });
}
function easeSlowdown(now: number) {
  if (slowdown > 1 && now - lastLong > 1_000) {
    slowdown = Math.max(1, slowdown / 2);
    lastLong = now;
  }
}
/** The device is behind: steps are spread out, and new words skip their fade (its rects cost a layout). */
export const pacingStrained = () => slowdown > 1;
const slowed = (pace: RevealPace): RevealPace => (slowdown === 1 ? pace : { ...pace, stepMs: pace.stepMs * slowdown, longStepMs: pace.longStepMs * slowdown });

/**
 * The reply's Markdown to render now. Decided when it mounts: a reply that is streaming then is
 * paced (from its first word when `live`, it arrived while you watched; else from what it already
 * says), and one that mounts finished never is.
 */
export function usePacedText(text: string, streaming: boolean, live: boolean): string {
  const [paced] = useState(() => streaming && !reducedMotion());
  const active = paced && streaming;
  const state = useRef<Reveal | null>(null);
  const [shown, setShown] = useState<string | null>(() => {
    if (!active) return null;
    const now = performance.now();
    // The first step at once: a live reply never mounts as an empty bubble.
    state.current = stepReveal(text, startReveal(text, now, live, readPace()), now, false, readPace());
    return revealedText(text, state.current);
  });
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => {
    if (!active) return;
    watchLongTasks();
    let frame = 0;
    const tick = (now: number) => {
      easeSlowdown(now);
      const steps = slowed(readPace());
      const current = state.current ?? startReveal(latest.current, now, false, steps);
      const next = stepReveal(latest.current, current, now, false, steps);
      state.current = next;
      const stepped = next.shown !== current.shown;
      if (stepped) {
        const value = revealedText(latest.current, next);
        // A transition, as the chat's frames are: a long reply's render yields to a scroll or typing.
        startTransition(() => setShown(value));
      }
      // Waiting on the next word to arrive: the next text wakes this up again.
      const interval = latest.current.length > steps.longAfter ? steps.longStepMs : steps.stepMs;
      const stuck = !stepped && now - current.at >= interval;
      if (!stuck) frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [text, active]);
  return active && shown !== null ? shown : text;
}

// ---- the word fade -------------------------------------------------------------------------------
//
// Not CSS highlights: changing `CSS.highlights` every frame forced a full-document style pass per
// frame (about 45 ms at 1x CPU on a long chat, measured with frame-budget's stream-long), and a
// highlight can't take a link's own colour. A veil only adds and removes a few boxes in its layer.

/** Words on their own background (code, a table, a mention's face) show at once: a veil would show as a box there. */
const OWN_BACKGROUND = "pre, code, table, button, [data-mention], [data-find-skip]";
const plain = new WeakMap<Element, boolean>();
const veilable = (parent: Element) => {
  let yes = plain.get(parent);
  if (yes === undefined) {
    yes = parent.closest(OWN_BACKGROUND) === null;
    plain.set(parent, yes);
  }
  return yes;
};

/**
 * Whether new words fade in at all. The pacing, the hold and the arrivals never depend on it: off,
 * a reply gets no veil layer and its words show as each step lands.
 */
export const WORD_FADE = true;

let timing: { readonly fadeMs: number; readonly easing: string } | null = null;

/**
 * Fades in what each commit adds to the reply: `ref` is the bubble, `layer` an empty, absolutely
 * placed layer over it that only this hook writes. `live`: the first commit's words fade too (a
 * reply arriving), else they are already there.
 */
export function useWordFade(ref: RefObject<HTMLElement | null>, layer: RefObject<HTMLElement | null>, text: string, enabled: boolean, live: boolean): void {
  const shown = useRef<number | null>(null);
  /** The bubble's own fill, read once when its first words fade: the veil is the bubble, whatever its class. */
  const fill = useRef<string | null>(null);
  const turn = useRef(0);
  const [on] = useState(() => enabled && !reducedMotion());
  useLayoutEffect(() => {
    const host = ref.current?.querySelector<HTMLElement>("[data-find-text]") ?? null;
    const veils = layer.current;
    if (!on || host === null || veils === null || typeof veils.animate !== "function") return;
    // Where the text stood after the last commit, in characters of its rendered text.
    const nodes: Array<Text> = [];
    const starts: Array<number> = [];
    let length = 0;
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
      nodes.push(node);
      starts.push(length);
      length += node.length;
    }
    const from = shown.current ?? (live ? 0 : length);
    shown.current = length;
    if (length <= from || pacingStrained()) return;
    timing ??= { fadeMs: readCssDuration("--duration-word-fade", 240), easing: getComputedStyle(document.documentElement).getPropertyValue("--ease-out").trim() || "ease-out" };
    if (fill.current === null) {
      const styles = getComputedStyle(ref.current!);
      fill.current = `${styles.backgroundColor}|${styles.direction}`;
    }
    const [background, direction] = fill.current.split("|") as [string, string];
    const box = veils.getBoundingClientRect();
    const rtl = direction === "rtl";
    // Every read first, then every write: a box appended between two reads made the next read a
    // full style pass (measured: seconds per step at 4x CPU).
    const rects: Array<DOMRect> = [];
    for (let index = nodes.length - 1; index >= 0 && starts[index]! + nodes[index]!.length > from; index -= 1) {
      const node = nodes[index]!;
      if (node.parentElement === null || !veilable(node.parentElement)) continue;
      const range = document.createRange();
      range.setStart(node, Math.max(0, from - starts[index]!));
      range.setEnd(node, node.length);
      for (const rect of range.getClientRects()) if (rect.width >= 0.5 && rect.height >= 0.5) rects.push(rect);
    }
    if (rects.length === 0) return;
    // One of the layer's few veils, in turn (never a new element: an element added or removed in a
    // long chat costs a style pass of the whole page, from the app's many :has() rules), painted as
    // one box per line of the step's new words and faded out on the compositor.
    const veil = veils.children[turn.current % veils.children.length] as HTMLElement | undefined;
    turn.current += 1;
    if (veil === undefined) return;
    const left = (rect: DOMRect) => (rtl ? box.right - rect.right : rect.left - box.left);
    veil.style.backgroundImage = rects.map(() => `linear-gradient(${background}, ${background})`).join(",");
    veil.style.backgroundSize = rects.map((rect) => `${rect.width + 1}px ${rect.height}px`).join(",");
    veil.style.backgroundPosition = rects.map((rect) => `${rtl ? "right" : "left"} ${left(rect)}px top ${rect.top - box.top}px`).join(",");
    veil.getAnimations().forEach((animation) => animation.cancel());
    veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: timing.fadeMs, easing: timing.easing, fill: "forwards" });
  }, [ref, layer, text, on, live]);
}
