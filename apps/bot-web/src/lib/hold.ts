/**
 * The shared hold: a long press (and right-click) that opens a thing's actions, timed by the
 * --duration-hold token that `press-hold`'s shrink uses (theme.css), read with `readCssDuration`
 * (the minified CSS says `.48s`: B1). The roster's rows and pins, a message's sheet and the Chats
 * list's rows use it.
 */
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

import { readCssDuration, type CssPropertyReader } from "./cssTime";

/** A React event Base UI merged into its own handlers: ours run first and may stop its own. */
type BaseUIEvent = { readonly preventBaseUIHandler?: () => void };

/**
 * Swallows what ends a long press, wherever it lands: the sheet or menu opened under the finger,
 * so the lift would otherwise hit a sheet row (or open the Bot), and the tap's compatibility
 * `mousedown` would read as a press outside a menu that just opened and close it (Base UI's
 * dismissal). The touch's `touchend` is cancelled, so the browser makes no mouse events or click
 * of it; any that come anyway stop here, before the document's later listeners. Off at the next
 * press, or after 5 s.
 */
function swallowClickUntilNextPress(): void {
  const mouse = ["mousedown", "mouseup", "click"] as const;
  const done = () => {
    for (const type of mouse) document.removeEventListener(type, swallow, true);
    document.removeEventListener("touchend", cancelTouchEnd, true);
    document.removeEventListener("pointerdown", done, true);
    clearTimeout(timeout);
  };
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "click") done();
  };
  const cancelTouchEnd = (event: TouchEvent) => {
    if (event.cancelable) event.preventDefault();
  };
  for (const type of mouse) document.addEventListener(type, swallow, true);
  document.addEventListener("touchend", cancelTouchEnd, { capture: true, passive: false });
  document.addEventListener("pointerdown", done, true);
  const timeout = setTimeout(done, 5_000);
}

/** theme.css's --duration-hold, for when it can't be read. */
const HOLD_MS = 480;

/**
 * The long press fires as `press-hold`'s held shrink ends: the same --duration-hold token (480 ms),
 * whichever way the CSS spells it (`480ms` in dev, `.48s` minified: B1).
 */
export function holdMs(styles?: CssPropertyReader): number {
  const value = readCssDuration("--duration-hold", HOLD_MS, styles);
  return value > 0 ? value : HOLD_MS;
}

/**
 * Whether a touch press that starts on `target` is the hold's, in `touchOnly` mode: a press on a
 * button inside the element is that button's (a row's Pin or ⋯), but the element itself may be a
 * button (a Chats row's open button carries the handlers).
 */
export function pressIsHolds(target: Element | null, owner: Element): boolean {
  const button = target?.closest?.("button") ?? null;
  return button === null || button === owner;
}

/**
 * Long-press (and right-click) opens the phone action sheet; the click that ends a long press
 * does nothing (not opening the Bot, nor a row of the sheet that opened under the finger). No
 * swipe gestures.
 *
 * `touchOnly` (desktop/tablet rows, QA-003): only a finger or pen long-press opens the sheet;
 * the mouse keeps its right-click context menu. Put the handlers on the row's
 * `ContextMenuTrigger`: they stop Base UI's own touch long-press and the contextmenu Android
 * fires after a long press, so one press never opens both. A press that starts on a button in
 * the row is the button's.
 *
 * The press is followed on the document, not on the element: inside a sheet (Base UI's Drawer
 * starts a swipe from any touch and takes pointer capture) the element would only hear the
 * pointer leave. A move past 10 px, a lift or a cancel of that pointer ends it.
 */
export function useLongPress(onLongPress: () => void, options: { readonly delayMs?: number; readonly touchOnly?: boolean } = {}) {
  const { delayMs, touchOnly = false } = options;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unfollow = useRef<(() => void) | null>(null);
  const lastPointer = useRef<string>("mouse");
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    unfollow.current?.();
    unfollow.current = null;
  };
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      unfollow.current?.();
    },
    [],
  );
  const touchHandlers = touchOnly
    ? {
        onTouchStart: (event: React.TouchEvent & BaseUIEvent) => event.preventBaseUIHandler?.(),
      }
    : {};
  return {
    ...touchHandlers,
    onPointerDown: (event: ReactPointerEvent) => {
      lastPointer.current = event.pointerType;
      if (event.button !== 0) return;
      if (touchOnly && (event.pointerType === "mouse" || !pressIsHolds(event.target as Element | null, event.currentTarget as Element))) return;
      clear();
      const origin = { x: event.clientX, y: event.clientY };
      const pointerId = event.pointerId;
      const onMove = (move: PointerEvent) => {
        if (move.pointerId === pointerId && Math.hypot(move.clientX - origin.x, move.clientY - origin.y) > 10) clear();
      };
      const onEnd = (end: PointerEvent) => {
        if (end.pointerId === pointerId) clear();
      };
      document.addEventListener("pointermove", onMove, true);
      document.addEventListener("pointerup", onEnd, true);
      document.addEventListener("pointercancel", onEnd, true);
      unfollow.current = () => {
        document.removeEventListener("pointermove", onMove, true);
        document.removeEventListener("pointerup", onEnd, true);
        document.removeEventListener("pointercancel", onEnd, true);
      };
      timer.current = setTimeout(() => {
        timer.current = null;
        unfollow.current?.();
        unfollow.current = null;
        swallowClickUntilNextPress();
        navigator.vibrate?.(8);
        onLongPress();
      }, delayMs ?? holdMs());
    },
    onContextMenu: (event: React.MouseEvent & BaseUIEvent) => {
      if (touchOnly) {
        // The mouse's right-click is the context menu's; a touch long-press already opened the sheet.
        if (lastPointer.current === "mouse") return;
        event.preventDefault();
        event.preventBaseUIHandler?.();
        return;
      }
      event.preventDefault();
      clear();
      onLongPress();
    },
  };
}
