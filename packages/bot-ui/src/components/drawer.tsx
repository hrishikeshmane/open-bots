/**
 * Bottom sheet (phones) and end-side drawer (tablets) on Base UI's Drawer: rises from its edge,
 * follows the finger 1:1, dismisses on a flick, leaves the way it came. Ours (T3 has no drawer).
 * Motion values: docs/design/motion (PLANS/006; tokens in styles/theme.css).
 *
 * - Enter: from 100% off its edge, sheet 420 ms / drawer 300 ms on --ease-drawer. No bounce: a
 *   bottom-anchored sheet that overshoots opens a gap under itself.
 * - Drag: Base UI writes the transform while the finger is down (no transition), damps
 *   over-drag, and dismisses on a fast flick or past half the size; otherwise the release
 *   settles back on the enter tempo. A dismissing release leaves in the exit time scaled by
 *   --drawer-swipe-strength (0.1-1), so a hard flick leaves at once.
 * - Exit (Done, Esc, the dim): back off its edge, sheet 280 ms / drawer 220 ms.
 * - The dim (--scrim, no blur) lightens with the drag (--drawer-swipe-progress).
 * - Reduced motion: no travel. It crossfades (200 ms in, 150 ms out) where it rests, or where
 *   the finger let go; the drag itself still follows the finger.
 * - `instant`: no transition at all (opened or closed from the keyboard).
 *
 * The end drawer assumes dir="ltr" (it sits on the right and swipes right); the app sets no RTL.
 * Snap points: none today. Root passes Base UI's `snapPoints` through and the bottom transform
 * already adds --drawer-snap-point-offset, so a detent is a prop away when we want one.
 */
"use client";

import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import type { ComponentProps } from "react";

import { cn } from "../lib/utils";

const Drawer = DrawerPrimitive.Root;
const DrawerTitle = DrawerPrimitive.Title;
const DrawerClose = DrawerPrimitive.Close;

const BACKDROP =
  "fixed inset-0 z-(--z-sheet) bg-scrim opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity ease-drawer data-starting-style:opacity-0 data-ending-style:opacity-0 data-swiping:duration-0 motion-reduce:duration-(--duration-enter) motion-reduce:data-ending-style:duration-(--duration-exit)";
// The dim keeps the popup's tempo on each side.
const BACKDROP_BOTTOM = "duration-(--duration-sheet) data-ending-style:duration-(--duration-sheet-exit)";
const BACKDROP_END = "duration-(--duration-panel) data-ending-style:duration-(--duration-panel-exit)";

// Travel only under motion-safe; reduced motion fades instead (opacity below) and, ending, keeps
// the resting/released transform, so a swipe-dismissed sheet fades where the finger left it.
const POPUP =
  "relative flex min-h-0 flex-col bg-surface text-popover-foreground outline-none will-change-transform transition-[transform,opacity] ease-drawer data-swiping:duration-0 motion-reduce:duration-(--duration-enter) motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:opacity-0 motion-reduce:data-ending-style:duration-(--duration-exit)";

// Every transform here has the shape Base UI writes inline while a finger is down,
// `translateX() translateY() scale()`, with the same swipe variables: a tap (a swipe that never
// moved) then leaves an equal computed value behind and starts no transition, and a release
// interpolates function by function from where the finger let go.
const BOTTOM =
  "w-full rounded-t-[22px] pb-[env(safe-area-inset-bottom)] shadow-sheet [transform:translateX(var(--drawer-swipe-movement-x))_translateY(calc(var(--drawer-snap-point-offset)+var(--drawer-swipe-movement-y)))_scale(1)] duration-(--duration-sheet) data-ending-style:duration-[calc(var(--duration-sheet-exit)*var(--drawer-swipe-strength,1))] motion-safe:data-starting-style:[transform:translateX(0px)_translateY(100%)_scale(1)] motion-safe:data-ending-style:[transform:translateX(0px)_translateY(100%)_scale(1)]";

// Mockup .details (tablet): 340px, a start border and the sheet shadow.
const END =
  "h-full w-(--drawer-width) max-w-[calc(100vw-3rem)] border-s border-border shadow-sheet [transform:translateX(var(--drawer-swipe-movement-x))_translateY(var(--drawer-swipe-movement-y))_scale(1)] duration-(--duration-panel) data-ending-style:duration-[calc(var(--duration-panel-exit)*var(--drawer-swipe-strength,1))] motion-safe:data-starting-style:[transform:translateX(100%)_translateY(0px)_scale(1)] motion-safe:data-ending-style:[transform:translateX(100%)_translateY(0px)_scale(1)]";

// `instant` (end drawer): no transition, and no hidden first frame either (the starting style
// is the resting one). cn (tailwind-merge) drops the classes these replace.
const INSTANT_BACKDROP = "transition-none data-starting-style:opacity-100";
const INSTANT_END =
  "transition-none motion-safe:data-starting-style:[transform:translateX(var(--drawer-swipe-movement-x))_translateY(var(--drawer-swipe-movement-y))_scale(1)] motion-reduce:data-starting-style:opacity-100";

function DrawerPopup({
  side = "bottom",
  instant = false,
  className,
  children,
  ...props
}: DrawerPrimitive.Popup.Props & {
  readonly side?: "bottom" | "end";
  /** No transition (opened or closed from the keyboard). End drawer only. */
  readonly instant?: boolean;
}) {
  const now = instant && side === "end";
  return (
    <DrawerPrimitive.Portal>
      <DrawerPrimitive.Backdrop
        className={cn(BACKDROP, side === "bottom" ? BACKDROP_BOTTOM : BACKDROP_END, now && INSTANT_BACKDROP)}
        data-slot="drawer-backdrop"
      />
      <DrawerPrimitive.Viewport
        // Phones: as tall as the visible viewport (bot-web PhoneViewport's --app-height while an iOS
        // keyboard is up), so a field in a bottom sheet sits above the keyboard, not behind it.
        className={cn("fixed inset-0 z-(--z-sheet) flex max-md:bottom-auto max-md:h-[var(--app-height,100dvh)]", side === "bottom" ? "flex-col justify-end" : "justify-end")}
        data-slot="drawer-viewport"
      >
        <DrawerPrimitive.Popup
          className={cn(POPUP, side === "bottom" ? BOTTOM : END, now && INSTANT_END, className)}
          data-side={side}
          data-slot="drawer-popup"
          {...props}
        >
          {children}
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  );
}

/**
 * The scrollable body. Touch scrolls it first and moves the sheet only from its top; mouse and
 * pen drags that start inside it are ignored, so text stays selectable (Base UI).
 */
function DrawerContent({ className, ...props }: DrawerPrimitive.Content.Props) {
  return (
    <DrawerPrimitive.Content
      className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", className)}
      data-slot="drawer-content"
      {...props}
    />
  );
}

/** The grabber (mockup .sheet::before / .acct-sheet .grab): 38×5, centred. */
function DrawerHandle({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      aria-hidden="true"
      className={cn("mx-auto mt-2 h-1.25 w-9.5 shrink-0 rounded-full bg-border", className)}
      data-slot="drawer-handle"
      {...props}
    />
  );
}

export { Drawer, DrawerClose, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle };
