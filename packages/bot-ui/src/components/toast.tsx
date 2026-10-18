/**
 * Toasts on Base UI's Toast: one bottom-centre stack that rises from the edge, swipes down to
 * dismiss and leaves the way it came (docs/design/motion/PLANS/008). Ours, not a T3 copy (T3's
 * toast.tsx imports its app stores).
 *
 *   enter   from below its own height + 16px (`--toast-travel` when the app sets it: a chat sets
 *           8px, so the path never crosses its composer): transform 400ms --ease-out, opacity 400ms ease
 *   stack   up to 3; the newest in front, older ones peek 8px above and shrink 5% per step;
 *           hovered or focused, they spread out 8px apart at full size
 *   exit    the same edge, 200ms; a swipe follows the finger (no transition while swiping)
 *   reduced motion: fades only (no travel or scaling, the stack re-settles at once), the swipe
 *           still tracks the finger
 *
 * Transitions only, never keyframes: toasts arrive rapidly and transitions retarget mid-motion.
 * Base UI pauses the timers while a toast is hovered or focused and while the tab is hidden, and
 * announces them through the viewport's live region (errors assertively, `priority: "high"`).
 * The viewport sits the lane's inset (`setToastLane`; or the app's `--toast-composer-gap`) above the bottom, so
 * a toast never covers a chat's composer, and spans `--toast-area-left` / `--toast-area-width`
 * when the app sets them (the main pane: centred over the chat, clear of the sidebar).
 */
"use client";

import { Toast } from "@base-ui/react/toast";
import { XIcon } from "lucide-react";

import { cn } from "../lib/utils";

export const toastManager = Toast.createToastManager();

/** Toasts on screen now (ids), so a chat can keep its last row clear of them (`useToastShown`). */
const shown = new Set<string>();
const shownListeners = new Set<() => void>();
const changed = () => {
  for (const listener of shownListeners) listener();
};
/** Subscribes to whether a toast is on screen (for `useSyncExternalStore`). */
export function subscribeToastShown(listener: () => void): () => void {
  shownListeners.add(listener);
  return () => shownListeners.delete(listener);
}
export const toastShown = (): boolean => shown.size > 0;

export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

/**
 * Shows a one-line toast. `tone: "error"` stays 6 s and is announced assertively; one with an
 * action (Undo) stays 5 s, so there is time to reach it (and any toast waits while hovered).
 * `description`: a quieter second line under a short title (a phone keeps the title on one line);
 * it adds 2 s to read it.
 */
export function showToast(text: string, tone: "info" | "error" = "info", action?: ToastAction, description?: string): string {
  const id: string = toastManager.add({
    title: text,
    ...(description ? { description } : {}),
    type: tone,
    timeout: (tone === "error" ? 6_000 : action ? 5_000 : 3_000) + (description ? 2_000 : 0),
    priority: tone === "error" ? "high" : "low",
    onClose: () => {
      shown.delete(id);
      changed();
    },
    ...(action
      ? {
          actionProps: {
            children: action.label,
            onClick: () => {
              toastManager.close(id);
              action.run();
            },
          },
        }
      : {}),
  });
  shown.add(id);
  changed();
  return id;
}

/** Closes one toast, or all of them. */
export function closeToast(id?: string): void {
  toastManager.close(id);
}

/**
 * Where toasts sit on the current screen when something occupies its bottom (a chat's composer):
 * `inset` px above the edge, and they travel only `travel` (a CSS length) in and out, so their
 * path never crosses it. Null: the bare window edge.
 */
export interface ToastLane {
  readonly inset: number;
  readonly travel: string;
}

let lane: ToastLane | null = null;
let viewport: HTMLElement | null = null;

// Written on the viewport, the one element that reads it: a variable on <html> would restyle the
// whole document on every composer resize (each wrapped line, the queue tray).
function applyLane(): void {
  if (viewport === null) return;
  if (lane === null) {
    viewport.style.removeProperty("--composer-inset");
    viewport.style.removeProperty("--toast-travel");
    return;
  }
  viewport.style.setProperty("--composer-inset", `${lane.inset}px`);
  viewport.style.setProperty("--toast-travel", lane.travel);
}

/** Sets (or clears, with null) the toast lane; applies once the viewport mounts if it hasn't. */
export function setToastLane(next: ToastLane | null): void {
  lane = next;
  applyLane();
}

/** The current lane, if a screen set one. */
export function toastLane(): ToastLane | null {
  return lane;
}

function attachViewport(element: HTMLElement | null): void {
  viewport = element;
  applyLane();
}

const ROOT = cn(
  // One width for the whole stack, so an older, wider toast never sticks out sideways behind a newer one.
  // A pill on one line; a longer text wraps inside a rounded box (the radius is half a one-line
  // toast's height, not "full", which would round a tall toast's text out of view: QA v0.2 H5).
  "pointer-events-auto absolute inset-x-0 bottom-0 mx-auto flex w-[min(26rem,calc(100%-2rem))] origin-bottom items-center justify-between gap-2 rounded-[18px] py-1.5 ps-4 pe-1.5 text-[13px] shadow-float select-none max-md:rounded-[22px] max-md:text-[15px]",
  // Stack: newest in front, older ones peek 8px and shrink 5% per step. Swipe movement rides on top.
  "z-[calc(100-var(--toast-index))] [transform:translateY(calc(var(--toast-swipe-movement-y)-var(--toast-index)*8px))_scale(calc(1-var(--toast-index)*0.05))]",
  "[transition:transform_var(--duration-toast)_var(--ease-out),opacity_var(--duration-toast)_ease] data-swiping:[transition-duration:0ms]",
  // Hovered or focused, the stack spreads out (Base UI's data-expanded, Sonner's behaviour): each
  // toast sits above the ones in front of it with an 8px gap, at full size, so older ones and
  // their Undo can be read and reached. The ::after bridges the gap below each toast, so moving
  // between them keeps the stack spread. Fine pointers only: touch fires mouseenter on a tap, and
  // the older toasts would move under the finger.
  "[@media(hover:hover)_and_(pointer:fine)]:data-expanded:[transform:translateY(calc(var(--toast-swipe-movement-y)-var(--toast-offset-y)-var(--toast-index)*8px))]",
  "after:absolute after:inset-x-0 after:top-full after:h-2 after:content-['']",
  // From and back to below the screen edge; `--toast-travel` shortens that where something sits
  // under the toast (a chat's composer: the path must not cross it).
  "data-starting-style:opacity-0 data-starting-style:[transform:translateY(var(--toast-travel,calc(100%+16px)))]",
  "data-ending-style:opacity-0 data-ending-style:[transform:translateY(calc(var(--toast-travel,calc(100%+16px))+var(--toast-swipe-movement-y)))] data-ending-style:[transition-duration:var(--duration-toast-exit)]",
  "data-limited:opacity-0",
  // Reduced motion: fades in and out in place, and the stack re-settles without travel (only
  // opacity transitions; a swipe still tracks the finger).
  "motion-reduce:data-starting-style:[transform:none] motion-reduce:data-ending-style:[transform:none] motion-reduce:[transition-property:opacity]",
);

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((toast) => (
    <Toast.Root
      className={cn(ROOT, toast.description ? "max-md:flex-wrap max-md:pt-2.5" : null, toast.type === "error" ? "border border-destructive/30 bg-surface text-destructive-foreground" : "bg-primary text-primary-foreground")}
      data-testid="roster-notice"
      data-tone={toast.type}
      key={toast.id}
      swipeDirection="down"
      toast={toast}
    >
      {/* With a description, a phone gives the words the whole width and the actions a row under
          them, so the short title stays one line (beside "Turn back on" it wrapped at 390). */}
      <div className={cn("min-w-0 py-0.5", toast.description ? "max-md:basis-full max-md:pe-2.5" : null)}>
        <Toast.Title className="leading-snug [overflow-wrap:anywhere]" />
        <Toast.Description className="mt-0.5 text-[12px] leading-snug opacity-80 [overflow-wrap:anywhere] max-md:text-[13.5px]" />
      </div>
      <span className={cn("flex shrink-0 items-center gap-1", toast.description ? "max-md:-mt-1 max-md:ms-auto" : null)}>
        <Toast.Action className="press rounded-full px-2.5 py-1 font-semibold underline-offset-4 hover:underline max-md:min-h-8" data-testid="toast-action" />
        <Toast.Close aria-label="Dismiss" className="press grid size-6 shrink-0 place-items-center rounded-full opacity-70 hover:opacity-100 max-md:size-8">
          <XIcon className="size-3.5" />
        </Toast.Close>
      </span>
    </Toast.Root>
  ));
}

/** Mount once (bot-web mounts it from the roster overlay). The roots render inside the Viewport. */
export function Toaster() {
  return (
    <Toast.Provider limit={3} toastManager={toastManager}>
      <Toast.Portal>
        <Toast.Viewport ref={attachViewport} className="pointer-events-none fixed start-[var(--toast-area-left,0px)] bottom-[calc(env(safe-area-inset-bottom)+16px+var(--composer-inset,var(--toast-composer-gap,0px)))] z-[140] h-0 w-[var(--toast-area-width,100%)]">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}
