/**
 * A streaming reply as steady typing (docs/design/motion/PLANS/012-chat-feel.md).
 *
 *   usePacedText  the Markdown to render: bot-kit chat/reveal's prefix, stepped on animation frames
 *                 (a render per step, at most one every --duration-stream-step), on top of the
 *                 chat's frame batching (useFrameAtomValue); the whole text once the stream ends
 *   useWordFade   each newly shown word fades in over --duration-word-fade, painted through CSS
 *                 highlights: no element per word, nothing in the layout, colour only
 *
 * Under reduced motion neither runs: the text shows as it comes, a frame at a time.
 */
import { REVEAL_PACE, revealedText, startReveal, stepReveal, type Reveal, type RevealPace } from "@open-bots/bot-kit/chat";
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { readCssDuration } from "~/lib/cssTime";

const reducedMotion = () => typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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
    const steps = readPace();
    let frame = 0;
    const tick = (now: number) => {
      const current = state.current ?? startReveal(latest.current, now, false, steps);
      const next = stepReveal(latest.current, current, now, false, steps);
      state.current = next;
      if (next.shown !== current.shown) {
        const value = revealedText(latest.current, next);
        // A transition, as the chat's frames are: a long reply's render yields to a scroll or typing.
        startTransition(() => setShown(value));
      }
      // Waiting on the next word to arrive: the next text wakes this up again.
      const interval = latest.current.length > steps.longAfter ? steps.longStepMs : steps.stepMs;
      const stuck = next.shown === current.shown && now - current.at >= interval;
      if (!stuck) frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [text, active]);
  return active && shown !== null ? shown : text;
}

// ---- the word fade -------------------------------------------------------------------------------

/** Steps of the fade; each is one highlight per text colour. Enough that 240 ms reads as smooth. */
const LEVELS = 8;

interface Chunk {
  readonly from: number;
  readonly to: number;
  readonly at: number;
}

interface Fader {
  /** The reply's text nodes at the last commit, and where each starts in its text. */
  nodes: ReadonlyArray<Text>;
  starts: ReadonlyArray<number>;
  length: number;
  chunks: Array<Chunk>;
  colors: WeakMap<Element, number>;
}

const faders = new Set<Fader>();
/** Highlight per colour and level (`ob-word-<colour>-<level>`), with its rule in one sheet. */
const highlights: Array<Array<Highlight>> = [];
const colorIndex = new Map<string, number>();
let sheet: CSSStyleSheet | null = null;
let frame = 0;
let fadeMs = 240;

const supported = () => typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight === "function" && typeof CSSStyleSheet === "function";

/** The highlights for one computed colour: each level a step of its opacity (color-mix: any colour space). */
function colorSlot(color: string): number {
  let index = colorIndex.get(color);
  if (index !== undefined) return index;
  index = colorIndex.size;
  colorIndex.set(color, index);
  if (sheet === null) {
    sheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  const levels: Array<Highlight> = [];
  for (let level = 0; level < LEVELS; level += 1) {
    const name = `ob-word-${index}-${level}`;
    const highlight = new Highlight();
    CSS.highlights.set(name, highlight);
    levels.push(highlight);
    sheet.insertRule(`::highlight(${name}) { color: color-mix(in srgb, ${color} ${Math.round((level / LEVELS) * 100)}%, transparent); }`, sheet.cssRules.length);
  }
  highlights[index] = levels;
  return index;
}

/** --ease-out's shape (cubic-bezier(0.23, 1, 0.32, 1)), closely enough for eight steps. */
const easeOut = (progress: number) => 1 - (1 - progress) ** 4;

function paint(now: number) {
  frame = 0;
  for (const levels of highlights) for (const highlight of levels) highlight.clear();
  let running = false;
  for (const fader of faders) {
    fader.chunks = fader.chunks.filter((chunk) => now - chunk.at < fadeMs);
    for (const chunk of fader.chunks) {
      const level = Math.min(LEVELS - 1, Math.floor(easeOut(Math.max(0, now - chunk.at) / fadeMs) * LEVELS));
      addRanges(fader, chunk, level);
      running = true;
    }
  }
  if (running) frame = window.requestAnimationFrame(paint);
}

function addRanges(fader: Fader, chunk: Chunk, level: number) {
  const { nodes, starts } = fader;
  // The first node the chunk touches (binary search on where each starts).
  let low = 0;
  let high = nodes.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= chunk.from) low = middle;
    else high = middle - 1;
  }
  for (let index = low; index < nodes.length && starts[index]! < chunk.to; index += 1) {
    const node = nodes[index]!;
    const start = Math.max(0, chunk.from - starts[index]!);
    const end = Math.min(node.length, chunk.to - starts[index]!);
    const parent = node.parentElement;
    if (end <= start || parent === null) continue;
    let slot = fader.colors.get(parent);
    if (slot === undefined) {
      slot = colorSlot(getComputedStyle(parent).color);
      fader.colors.set(parent, slot);
    }
    const range = new Range();
    range.setStart(node, start);
    range.setEnd(node, end);
    highlights[slot]![level]!.add(range);
  }
}

/**
 * Fades in what each commit adds to the reply under `ref` (its `[data-find-text]`). `live`: the
 * first commit's text fades too (a reply arriving), else it is already there.
 */
export function useWordFade(ref: RefObject<HTMLElement | null>, text: string, enabled: boolean, live: boolean): void {
  const fader = useRef<Fader | null>(null);
  const [on] = useState(() => enabled && supported() && !reducedMotion());
  useLayoutEffect(() => {
    const host = ref.current?.querySelector<HTMLElement>("[data-find-text]") ?? null;
    if (!on || host === null) return;
    const nodes: Array<Text> = [];
    const starts: Array<number> = [];
    let length = 0;
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
      nodes.push(node);
      starts.push(length);
      length += node.length;
    }
    const now = performance.now();
    let current = fader.current;
    if (current === null) {
      fadeMs = readCssDuration("--duration-word-fade", fadeMs);
      current = { nodes, starts, length: live ? 0 : length, chunks: [], colors: new WeakMap() };
      fader.current = current;
      faders.add(current);
    }
    if (length > current.length) current.chunks.push({ from: current.length, to: length, at: now });
    else if (length < current.length) current.chunks = current.chunks.filter((chunk) => chunk.from < length).map((chunk) => ({ ...chunk, to: Math.min(chunk.to, length) }));
    current.nodes = nodes;
    current.starts = starts;
    current.length = length;
    current.colors = new WeakMap();
    // Before this commit paints: the new words start invisible, never a frame at full colour.
    if (frame !== 0) window.cancelAnimationFrame(frame);
    paint(now);
  }, [ref, text, on, live]);
  useEffect(
    () => () => {
      if (fader.current === null) return;
      faders.delete(fader.current);
      fader.current = null;
      if (frame === 0) frame = window.requestAnimationFrame(paint);
    },
    [],
  );
}
