import { readCssDuration } from "../../lib/cssTime";

/**
 * The desktop Bot panel opened or closed by a pointer (Grok's: the panel slides, the chat moves
 * aside with it). The frame's columns change once, at once; nothing animates a width. What moves
 * is drawn: the panel slides in from its edge and the chat pane glides from where its centre was
 * (transform only, a FLIP), together, in --duration-enter; closing, the panel leaves over the
 * chat, already full width, in --duration-exit. Both on --ease-out. A move cut short starts the
 * next from where things are drawn. The frame behind the pane is the pane's own flat colour, so
 * the pane's moving edges never show. When the chat column changes width (the text re-wraps:
 * narrower windows) a glide can't hide the reflow, so the pane takes its place at once and only
 * the panel slides. From the keyboard nothing moves (Emil's frequency rule); under reduced motion
 * an opening panel fades and a closing one goes at once.
 */
export interface PanelMove {
  readonly direction: "enter" | "exit";
  /** The chat pane's centre (layout px, no transform) before the columns change. */
  readonly mainCentre: number;
  /** The chat column's width before (the message box's; null: the pane has no chat). */
  readonly columnWidth: number | null;
  /** Where a cut-short move had drawn the chat and the panel (translateX px); null: at rest. */
  readonly carried: { readonly main: number; readonly panel: number | null };
}

export interface FrameMotions {
  main: Animation | null;
  panel: Animation | null;
}

/** Where a running animation draws an element along x (0 when none runs). */
function drawnX(element: Element | null, animation: Animation | null): number | null {
  if (element === null || animation === null || animation.playState !== "running") return null;
  const transform = getComputedStyle(element).transform;
  return transform === "none" || transform === "" ? 0 : new DOMMatrixReadOnly(transform).m41;
}

/** Stops the running glide and slide; where each had drawn its element. */
export function takeFrameMotions(motions: FrameMotions, main: HTMLElement | null, panel: HTMLElement | null): PanelMove["carried"] {
  const carried = { main: drawnX(main, motions.main) ?? 0, panel: drawnX(panel, motions.panel) };
  motions.main?.cancel();
  motions.panel?.cancel();
  motions.main = null;
  motions.panel = null;
  return carried;
}

const centreOf = (element: HTMLElement) => element.offsetLeft + element.offsetWidth / 2;
/** The chat column, as wide as its message box (layout px). */
const columnWidthOf = (main: HTMLElement) => main.querySelector<HTMLElement>("[data-testid=composer]")?.offsetWidth ?? null;

export function beginPanelMove(direction: PanelMove["direction"], main: HTMLElement, carried: PanelMove["carried"]): PanelMove {
  return { direction, mainCentre: centreOf(main), columnWidth: columnWidthOf(main), carried };
}

export const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Runs a move once the columns have changed (a layout effect). `onLeft`: the closing panel is gone. */
export function playPanelMove(move: PanelMove, motions: FrameMotions, main: HTMLElement | null, panel: HTMLElement | null, onLeft: () => void): void {
  const styles = getComputedStyle(document.documentElement);
  const easing = styles.getPropertyValue("--ease-out").trim() || "cubic-bezier(0.23, 1, 0.32, 1)";
  const entering = move.direction === "enter";
  if (prefersReducedMotion()) {
    if (entering && panel !== null) motions.panel = panel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: readCssDuration("--duration-color", 150, styles), easing });
    else onLeft();
    return;
  }
  const duration = entering ? readCssDuration("--duration-enter", 200, styles) : readCssDuration("--duration-exit", 150, styles);
  const rewrapped = main !== null && move.columnWidth !== null && Math.abs((columnWidthOf(main) ?? move.columnWidth) - move.columnWidth) >= 1;
  if (main !== null && !rewrapped) {
    const from = move.mainCentre - centreOf(main) + move.carried.main;
    if (Math.abs(from) >= 0.5) motions.main = main.animate([{ transform: `translateX(${from}px)` }, { transform: "none" }], { duration, easing });
  }
  if (panel === null) return onLeft();
  // Off its edge: the end side (the right, or the left in a right-to-left page).
  const away = panel.offsetWidth * (getComputedStyle(panel).direction === "rtl" ? -1 : 1);
  const from = move.carried.panel ?? (entering ? away : 0);
  const animation = panel.animate([{ transform: `translateX(${from}px)` }, { transform: entering ? "none" : `translateX(${away}px)` }], { duration, easing, fill: entering ? "none" : "forwards" });
  motions.panel = animation;
  if (!entering) animation.onfinish = onLeft;
}
