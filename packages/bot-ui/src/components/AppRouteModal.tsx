// Ported by hand from T3 Code apps/web/src/components/AppRouteModal.tsx @ 295a0a7332 (adapted, see
// sync-manifest.json): `onClose` is a prop instead of `useCloseAppModal()`, the phone's full-screen
// layout uses env() safe areas (we have no `pt-safe` utility) and switches at `md` (our phone layout,
// < 768px) instead of `sm`, the popup's scale is skipped under reduced motion, Esc is ignored
// while another layer (a palette, a dialog; never a toast) is open above it, it mounts closed and opens before
// paint so a pointer open animates in (the phone's rises 16px; keyboard: instant, theme.css), a
// page may size the popup, closing gives the focus back to where it was when it opened (a menu's
// item: its menu's button; a modal in another's place: where that one would have), and one
// Esc on the focused X closes its tooltip and the modal together, and an Esc a text field inside
// used (a search clearing its query) is not a close.
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { DialogBackdrop, isSecondPress } from "./dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./tooltip";

/** A text field (an input that takes text, a textarea, an editable region). */
function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !["button", "checkbox", "radio", "range", "submit", "reset", "file", "color", "image"].includes(target.type);
}

/**
 * Another layer open above this modal: a sibling dialog (the command palette, a confirm) portaled
 * outside it. Esc belongs to that layer, even while it is still entering and focus is still here
 * (otherwise ⌘K then Esc at once closes Settings and leaves the palette over the chat). A toast is
 * a `dialog` too but never a layer: it takes Esc only while focused (and stops it there), so one
 * up ("Budget saved") must not keep the modal open.
 */
function layerAbove(popup: HTMLElement | null): HTMLElement | null {
  if (popup === null) return null;
  const layers = [...document.querySelectorAll<HTMLElement>("[role=dialog], [role=alertdialog]")].filter(
    (layer) =>
      layer !== popup &&
      !popup.contains(layer) &&
      !layer.contains(popup) &&
      !layer.hasAttribute("data-ending-style") &&
      layer.closest("[data-slot=toast-viewport], [data-slot=toast-positioner]") === null,
  );
  return layers.at(-1) ?? null;
}

/** Route modals on screen: one taking another's place (New Bot → Import) is already open, never a second entrance. */
let mounted = 0;

/**
 * Where the route modal that just went would have given the focus back, and when: a dialog that
 * opens in its place (New Bot → Import, or → New group chat, a lazy route that mounts a moment
 * later) gives it there instead, since what had the focus as it opened (the tile) left with the first.
 */
let handedOn: { readonly element: HTMLElement; readonly at: number } | null = null;
const HANDED_ON_MS = 3_000;

/**
 * What to give the focus back to: the element that had it, or for a menu's item (the account
 * menu's Settings), which is gone once the menu closes, the button that opened that menu.
 */
function focusToReturn(active: Element | null): HTMLElement | null {
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  const menu = active.closest("[role=menu]");
  if (menu === null) return active;
  const trigger = document.getElementById(menu.getAttribute("aria-labelledby") ?? "");
  return trigger instanceof HTMLElement && trigger.closest("[role=menu]") === null ? trigger : null;
}

/**
 * For a route's dialog as it opens (this modal, or a page's own Dialog such as New group chat, as
 * its `finalFocus`): where to give the focus back when it closes.
 */
export function focusToGiveBack(): HTMLElement | null {
  const own = focusToReturn(document.activeElement);
  if (own !== null) return own;
  const handed = handedOn;
  handedOn = null;
  return handed !== null && performance.now() - handed.at < HANDED_ON_MS && handed.element.isConnected ? handed.element : null;
}

/**
 * Large modal for the Settings and Usage routes. Esc, the close button, or a press on the
 * backdrop returns to the page that opened it. Keyboard guards that skip dialogs exempt
 * `[data-app-modal]`, because these pages own their shortcuts.
 */

export function AppRouteModal({
  label,
  onClose,
  onBeforeClose,
  className,
  children,
}: {
  label: string;
  onClose: () => void;
  onBeforeClose?: () => boolean;
  /** The popup's size and surface from `md` up (Settings is Grok's 820px; the default is T3's 80rem). */
  className?: string;
  children: ReactNode;
}) {
  // Base UI doesn't animate a dialog that mounts open: mount it closed and open it before paint, so
  // its starting style runs. theme.css moves it only after a pointer (⌘,, Esc, a page load: at once).
  // In place of another route modal it mounts open: the backdrop stays, nothing fades in again.
  const [open, setOpen] = useState(() => mounted > 0);
  // What had the focus as it opened (the composer under ⌘,), before the popup takes it; for a menu's
  // item, gone by then, its menu's button; in another route modal's place, where that one would have.
  const returnFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    mounted += 1;
    returnFocus.current = focusToGiveBack();
    setOpen(true);
    return () => {
      mounted -= 1;
      // Before a dialog that takes this one's place reads it (its layout effect runs after this one).
      handedOn = returnFocus.current === null ? null : { element: returnFocus.current, at: performance.now() };
    };
  }, []);
  // Closed (Esc, the X, the backdrop, Back), the focus that went with the popup goes back: Esc and
  // you type on. After the commit, so the page behind is no longer inert.
  useEffect(
    () => () => {
      const target = returnFocus.current;
      const lost = document.activeElement === null || document.activeElement === document.body;
      if (lost && target?.isConnected && target.closest("[inert]") === null) target.focus({ preventScroll: true });
    },
    [],
  );
  // Text selection that ends on the backdrop is not a dismissal.
  const backdropPressRef = useRef(false);
  // Focus the surface, not its first control: no stray focus ring, no phone keyboard. On close
  // Base UI leaves the focus alone (its opener, a menu's item, would paint a ring): see returnFocus.
  const popupRef = useRef<HTMLDivElement>(null);
  // The Esc handed to a layer above comes back here as it bubbles: it is never ours either.
  const forwarding = useRef(false);

  return (
    <DialogPrimitive.Root
      open={open}
      // Portaled layers outside this tree (toasts, Clerk, confirm dialogs) are not backdrop presses.
      disablePointerDismissal
      onOpenChange={(nextOpen, details) => {
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes (upstream #42224).
        if (!nextOpen && details.reason === "escape-key" && details.event.repeat) {
          details.cancel();
          return;
        }
        // A text field inside already used this Esc (a search clearing its query): it is not a
        // close. Only fields: a focused control's tooltip takes the same Esc and the modal closes too.
        if (!nextOpen && details.reason === "escape-key" && details.event.defaultPrevented && isTextField(details.event.target)) {
          details.cancel();
          return;
        }
        const above = !nextOpen && details.reason === "escape-key" ? layerAbove(popupRef.current) : null;
        if (above !== null) {
          // Not ours: hand the key to the layer on top, which closes instead.
          details.cancel();
          if (forwarding.current) return;
          forwarding.current = true;
          try {
            above.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
          } finally {
            forwarding.current = false;
          }
          return;
        }
        // The page may hold the close (unsaved edits: it asks first); the modal stays open meanwhile.
        if (!nextOpen && onBeforeClose?.() === false) {
          details.cancel();
          return;
        }
        if (nextOpen) return;
        // Closing unmounts a focused field without a blur, so commit-on-blur rows would
        // drop what was typed. Blur first so they commit.
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && popupRef.current?.contains(focused)) focused.blur();
        setOpen(false);
      }}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogBackdrop />
        <DialogPrimitive.Viewport
          // Electron hit-tests drag regions under the backdrop regardless of z-index; without
          // this, presses above the modal move the window instead of dismissing it.
          // A phone on its side gets this layout: its margins clear the camera side and the home indicator.
          className="fixed inset-0 z-50 flex items-center justify-center [-webkit-app-region:no-drag] md:p-6 md:ps-[max(1.5rem,env(safe-area-inset-left))] md:pe-[max(1.5rem,env(safe-area-inset-right))] md:pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:p-10"
          onPointerDown={(event) => {
            backdropPressRef.current = event.target === event.currentTarget;
          }}
          // A press released inside the popup still clicks the viewport, their common ancestor (upstream #45032).
          onPointerUp={(event) => {
            if (event.target !== event.currentTarget) backdropPressRef.current = false;
          }}
          onClick={(event) => {
            // A double-click on what opened it: its second press lands here.
            if (backdropPressRef.current && event.target === event.currentTarget && !isSecondPress(event.nativeEvent)) setOpen(false);
            backdropPressRef.current = false;
          }}
        >
          <DialogPrimitive.Popup
            ref={popupRef}
            initialFocus={popupRef}
            finalFocus={false}
            aria-label={label}
            data-slot="dialog-popup"
            data-app-modal=""
            className={cn(
              "relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-background max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)] text-foreground outline-none transition-[opacity,scale,translate] duration-(--duration-enter) ease-out data-ending-style:duration-(--duration-exit) [-webkit-app-region:no-drag] data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:scale-[0.985] motion-safe:data-starting-style:scale-[0.985] max-md:motion-safe:data-ending-style:scale-none max-md:motion-safe:data-starting-style:scale-none max-md:motion-safe:data-ending-style:translate-y-4 max-md:motion-safe:data-starting-style:translate-y-4 md:max-h-[60rem] md:max-w-[80rem] md:rounded-2xl md:border md:shadow-2xl/40",
              className,
            )}
          >
            {children}
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function AppRouteModalClose({ className }: { className?: string } = {}) {
  return (
    // Focused, the X shows its tooltip; Esc then closes the tooltip and the modal together (one Esc, not two).
    <Tooltip
      onOpenChange={(open, details) => {
        if (!open && details.reason === "escape-key") details.allowPropagation();
      }}
    >
      <TooltipTrigger
        render={
          <DialogPrimitive.Close
            aria-label="Close"
            data-testid="app-modal-close"
            render={<Button className={className} size="icon-sm" variant="ghost" />}
          />
        }
      >
        <XIcon />
      </TooltipTrigger>
      <TooltipPopup side="bottom">Close (Esc)</TooltipPopup>
    </Tooltip>
  );
}
