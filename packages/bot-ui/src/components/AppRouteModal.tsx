// Ported by hand from T3 Code apps/web/src/components/AppRouteModal.tsx @ 29f33af7d7 (adapted, see
// sync-manifest.json): `onClose` is a prop instead of `useCloseAppModal()`, the phone's full-screen
// layout uses env() safe areas (we have no `pt-safe` utility) and switches at `md` (our phone layout,
// < 768px) instead of `sm`, the popup's scale is skipped under reduced motion, Esc is ignored
// while another layer (a palette, a dialog) is open above it, it mounts closed and opens before
// paint so a pointer open animates in (the phone's rises 16px; keyboard: instant, theme.css), and a
// page may size the popup.
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { DialogBackdrop } from "./dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./tooltip";

/**
 * Another layer open above this modal: a sibling dialog (the command palette, a confirm) portaled
 * outside it. Esc belongs to that layer, even while it is still entering and focus is still here
 * (⌘K then Esc at once used to close Settings and leave the palette over the chat).
 */
function layerAbove(popup: HTMLElement | null): HTMLElement | null {
  if (popup === null) return null;
  const layers = [...document.querySelectorAll<HTMLElement>("[role=dialog], [role=alertdialog]")].filter(
    (layer) => layer !== popup && !popup.contains(layer) && !layer.contains(popup) && !layer.hasAttribute("data-ending-style"),
  );
  return layers.at(-1) ?? null;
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
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => setOpen(true), []);
  // Text selection that ends on the backdrop is not a dismissal.
  const backdropPressRef = useRef(false);
  // Focus the surface, not its first control: no stray focus ring, no phone keyboard.
  // On close, leave focus alone; returning it to the opener paints a focus ring.
  const popupRef = useRef<HTMLDivElement>(null);
  // The Esc handed to a layer above comes back here as it bubbles: it is never ours either.
  const forwarding = useRef(false);

  return (
    <DialogPrimitive.Root
      open={open}
      // Portaled layers outside this tree (toasts, Clerk, confirm dialogs) are not backdrop presses.
      disablePointerDismissal
      onOpenChange={(nextOpen, details) => {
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
        if (!nextOpen) setOpen(false);
      }}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogBackdrop />
        <DialogPrimitive.Viewport
          className="fixed inset-0 z-50 flex items-center justify-center md:p-6 lg:p-10"
          onPointerDown={(event) => {
            backdropPressRef.current = event.target === event.currentTarget;
          }}
          onClick={(event) => {
            if (backdropPressRef.current && event.target === event.currentTarget) setOpen(false);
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
              "relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-background max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)] text-foreground outline-none transition-[opacity,scale,translate] duration-150 ease-out [-webkit-app-region:no-drag] data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:scale-[0.985] motion-safe:data-starting-style:scale-[0.985] max-md:motion-safe:data-ending-style:scale-none max-md:motion-safe:data-starting-style:scale-none max-md:motion-safe:data-ending-style:translate-y-4 max-md:motion-safe:data-starting-style:translate-y-4 md:max-h-[60rem] md:max-w-[80rem] md:rounded-2xl md:border md:shadow-2xl/40",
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
    <Tooltip>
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
