# 006 — A real bottom sheet (Base UI Drawer) for the phone details sheet and the tablet drawer

- **Status**: DONE (2026-10-14). Deviations: keyboard closes of the tablet drawer are instant too (each change decides from its own input; a pointer press clears the flag); the pane hangs below a margin, not padding, so the strip above it drags with every pointer; transforms are written in Base UI's inline shape (`translateX() translateY() scale()`) so a tap starts no no-op transition; reduced motion keeps the released position and fades in 200/150 ms.
- **Commit**: `d928f3d`
- **Severity**: HIGH (the largest felt-quality change on phones)
- **Category**: Physicality & origin; Interruptibility (gestures); Performance; Accessibility
- **Estimated scope**: 3 files: new `packages/bot-ui/src/components/drawer.tsx` (~90 lines), `apps/bot-web/src/app/shell/AppShell.tsx` (~30 lines), `apps/bot-web/src/app/shell/DetailsPane.tsx` (1 class)
- **Depends on**: 001 (tokens `--ease-drawer`, `--duration-sheet*`, `--duration-panel*`)

## Problem

The phone details sheet and the tablet drawer are T3's Dialog-based `Sheet` (`packages/bot-ui/src/components/sheet.tsx`, a verbatim copy):

```ts
// packages/bot-ui/src/components/sheet.tsx:92-100 — current (copy)
"… transition-[opacity,translate] duration-200 ease-in-out will-change-transform … data-ending-style:opacity-0 data-starting-style:opacity-0 …",
side === "bottom" && "row-start-2 border-t data-ending-style:translate-y-8 data-starting-style:translate-y-8",
side === "right" && "col-start-2 w-[calc(100%-(--spacing(12)))] max-w-md border-s data-ending-style:translate-x-8 data-starting-style:translate-x-8",
```

```tsx
// apps/bot-web/src/app/shell/AppShell.tsx:139-164 — current
{mode === "desktop" ? null : (
  <Sheet onOpenChange={setDrawerOpen} open={drawerOpen}>
    <SheetPopup
      className={mode === "phone" ? "h-[92dvh] rounded-t-[22px] bg-surface pb-[env(safe-area-inset-bottom)]" : "w-(--drawer-width) max-w-(--drawer-width) bg-surface shadow-sheet"}
      data-testid="details-drawer"
      showCloseButton={false}
      side={mode === "phone" ? "bottom" : "right"}
    >
      {mode === "phone" ? <div aria-hidden="true" className="mx-auto mt-2 h-1.25 w-9.5 shrink-0 rounded-full bg-border" /> : null}
      <SheetTitle className="sr-only">Details</SheetTitle>
      <SheetDone … onDone={() => setDrawerOpen(false)} />
      <div className={mode === "phone" ? "min-h-0 flex-1 pt-[46px]" : "min-h-0 flex-1 pt-11"}>
        <DetailsPane />
      </div>
    </SheetPopup>
  </Sheet>
)}
```

- A 92dvh sheet that moves 32 px and fades does not read as a sheet: it should rise from the bottom edge (the mockup does: `docs/hld/mockup.html:351`, `transform: translateY(100%)`).
- The grabber promises a drag that does not exist: no 1:1 tracking, no flick to dismiss.
- `ease-in-out` on the enter; enter and exit take the same 200 ms.
- The backdrop (`sheet.tsx:21`) transitions `all` and blurs the whole screen (`backdrop-blur-xs`), the costliest frame on a phone.
- ⌘\ on a tablet (keyboard) animates the drawer.
- The details pane inside scrolls without `overscroll-contain` (`DetailsPane.tsx:14`), so its scroll chains to the page.

## Target

A bot-ui `drawer.tsx` built on Base UI's Drawer (`@base-ui/react/drawer`, already installed at 1.5.0 through bot-ui's `@base-ui/react ^1.4.1`; stable since 1.3.0), the Vaul-equivalent we have without a new dependency:

| | Phone bottom sheet | Tablet end drawer |
| --- | --- | --- |
| Enter | `translateY(100%)` → `0`, `--duration-sheet` (420ms) `--ease-drawer` | `translateX(100%)` → `0`, `--duration-panel` (300ms) `--ease-drawer` |
| Exit (Done, backdrop, Esc) | back to `translateY(100%)`, `--duration-sheet-exit` (280ms) | `translateX(100%)`, `--duration-panel-exit` (220ms) |
| Drag | follows the finger 1:1 (`[data-swiping]` → `transition-duration: 0ms`); Base UI damps over-drag and dismisses on a fast flick (velocity) or past half the height | same, horizontally (`swipeDirection="right"`) |
| Release | exit duration × `--drawer-swipe-strength` (Base UI's 0.1–1 scalar), so a hard flick leaves fast | same |
| Backdrop | `--scrim` (the mockup's dim, no blur); `opacity: calc(1 - var(--drawer-swipe-progress))` during the drag; fades with the popup | same |
| Opened by ⌘\ (keyboard) | n/a (phones have no ⌘\) | instant: no transition at all |
| Reduced motion | crossfade (opacity, no travel) for enter/exit; the drag still follows the finger | same |

No bounce: a bottom-anchored sheet that overshoots opens a gap under itself.

## Repo conventions to follow

- bot-ui owns UI primitives (AGENTS.md: "UI primitives come from `@open-bots/bot-ui/components/*` … don't add a parallel set"). T3 has no drawer, so this file is ours (not in `SYNC.md`), written like `components/context-menu.tsx` (also ours): thin wrappers that pass `className` through `cn` from `../lib/utils`.
- Base UI Drawer parts (see the `.d.ts` files under `vendor/t3code/node_modules/.pnpm/@base-ui+react@1.5.0*/node_modules/@base-ui/react/drawer/`): `Root` (`open`, `onOpenChange`, `swipeDirection: "down" | "up" | "left" | "right"`, `modal` default true), `Portal`, `Backdrop`, `Viewport`, `Popup`, `Content`, `Title`, `Close`. Popup data attributes: `data-open`, `data-starting-style`, `data-ending-style`, `data-swiping`, `data-swipe-dismiss`. Popup CSS vars: `--drawer-swipe-movement-x/-y`, `--drawer-snap-point-offset`, `--drawer-swipe-strength`, `--drawer-height`. The backdrop gets `--drawer-swipe-progress` and also `data-swiping` while dragging.
- `Drawer.Content` matters: mouse/pen drags that start inside it are ignored (so text stays selectable with a mouse), and touch drags inside it scroll first and only move the sheet when the content is at its top.
- Keep the test ids QA uses: `data-testid="details-drawer"` on the popup (`scripts/qa/roster-e2e.mjs:198`), `sheet-done` on the Done pill.

## Steps

1. **Create `packages/bot-ui/src/components/drawer.tsx`:**

   ```tsx
   /**
    * Bottom sheet (phones) and end-side drawer (tablets) on Base UI's Drawer: rises from its edge,
    * follows the finger 1:1, dismisses on a flick, leaves the way it came. Ours (T3 has no drawer).
    * Motion values: docs/design/motion (tokens in styles/theme.css).
    */
   "use client";

   import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
   import type { ComponentProps } from "react";

   import { cn } from "../lib/utils";

   const Drawer = DrawerPrimitive.Root;
   const DrawerTitle = DrawerPrimitive.Title;
   const DrawerClose = DrawerPrimitive.Close;

   const BACKDROP =
     "fixed inset-0 z-(--z-sheet) bg-scrim opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity ease-drawer data-starting-style:opacity-0 data-ending-style:opacity-0 data-swiping:duration-0";
   // The dim keeps the popup's tempo on each side.
   const BACKDROP_BOTTOM = "duration-(--duration-sheet) data-ending-style:duration-(--duration-sheet-exit)";
   const BACKDROP_END = "duration-(--duration-panel) data-ending-style:duration-(--duration-panel-exit)";

   const POPUP =
     "relative flex min-h-0 flex-col bg-surface text-popover-foreground outline-none will-change-transform transition-[transform,opacity] ease-drawer data-swiping:duration-0 motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:opacity-0";

   const BOTTOM =
     "w-full rounded-t-[22px] pb-[env(safe-area-inset-bottom)] shadow-sheet [transform:translateY(calc(var(--drawer-snap-point-offset)+var(--drawer-swipe-movement-y)))] duration-(--duration-sheet) data-starting-style:[transform:translateY(100%)] data-ending-style:[transform:translateY(100%)] data-ending-style:duration-[calc(var(--duration-sheet-exit)*var(--drawer-swipe-strength,1))] motion-reduce:data-starting-style:[transform:none] motion-reduce:data-ending-style:[transform:none]";

   const END =
     "h-full w-(--drawer-width) max-w-[calc(100vw-3rem)] shadow-sheet [transform:translateX(var(--drawer-swipe-movement-x))] duration-(--duration-panel) data-starting-style:[transform:translateX(100%)] data-ending-style:[transform:translateX(100%)] data-ending-style:duration-[calc(var(--duration-panel-exit)*var(--drawer-swipe-strength,1))] motion-reduce:data-starting-style:[transform:none] motion-reduce:data-ending-style:[transform:none]";

   function DrawerPopup({
     side = "bottom",
     instant = false,
     className,
     children,
     ...props
   }: DrawerPrimitive.Popup.Props & {
     readonly side?: "bottom" | "end";
     /** No transition (opened from the keyboard). */
     readonly instant?: boolean;
   }) {
     return (
       <DrawerPrimitive.Portal>
         <DrawerPrimitive.Backdrop className={cn(BACKDROP, side === "bottom" ? BACKDROP_BOTTOM : BACKDROP_END, instant && "transition-none")} data-slot="drawer-backdrop" />
         <DrawerPrimitive.Viewport
           className={cn("fixed inset-0 z-(--z-sheet) flex", side === "bottom" ? "flex-col justify-end" : "justify-end")}
           data-slot="drawer-viewport"
         >
           <DrawerPrimitive.Popup
             className={cn(POPUP, side === "bottom" ? BOTTOM : END, instant && "transition-none", className)}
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

   /** The scrollable body: scrolls first, drags the sheet only from its top (Base UI). */
   function DrawerContent({ className, ...props }: DrawerPrimitive.Content.Props) {
     return <DrawerPrimitive.Content className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", className)} data-slot="drawer-content" {...props} />;
   }

   /** The grabber (mockup .sheet::before): 38×5, centred. */
   function DrawerHandle({ className, ...props }: ComponentProps<"div">) {
     return <div aria-hidden="true" className={cn("mx-auto mt-2 h-1.25 w-9.5 shrink-0 rounded-full bg-border", className)} data-slot="drawer-handle" {...props} />;
   }

   export { Drawer, DrawerClose, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle };
   ```

   If a Base UI prop or type name differs from the above in the installed `.d.ts`, follow the `.d.ts` (names, not values) and note it in your report.

2. **Know when ⌘\ opened it.** In `AppShell.tsx`, add a ref that remembers whether the last input was a key press:

   ```ts
   // ⌘\ (keyboard) opens the tablet drawer without animation; a tap animates it.
   const keyboardInput = useRef(false);
   useEffect(() => {
     const onKey = () => { keyboardInput.current = true; };
     const onPointer = () => { keyboardInput.current = false; };
     window.addEventListener("keydown", onKey, true);
     window.addEventListener("pointerdown", onPointer, true);
     return () => {
       window.removeEventListener("keydown", onKey, true);
       window.removeEventListener("pointerdown", onPointer, true);
     };
   }, []);
   const [drawerInstant, setDrawerInstant] = useState(false);
   ```

   In `setDetailsOpen` (line 54-64), in the non-desktop branch, add `if (open) setDrawerInstant(keyboardInput.current);` before `setDrawerOpen(open)`. Only opening decides; closing keeps that choice, so ⌘\ or Esc after a ⌘\ open also closes instantly, and a tap-opened drawer animates out. Add `useEffect` and `useRef` to the React import (`AppShell.tsx:3`).

3. **Replace the Sheet in `AppShell.tsx:139-164`** with:

   ```tsx
   {mode === "desktop" ? null : (
     <Drawer onOpenChange={setDrawerOpen} open={drawerOpen} swipeDirection={mode === "phone" ? "down" : "right"}>
       <DrawerPopup className={mode === "phone" ? "h-[92dvh]" : undefined} data-testid="details-drawer" instant={mode !== "phone" && drawerInstant} side={mode === "phone" ? "bottom" : "end"}>
         {mode === "phone" ? <DrawerHandle /> : null}
         <DrawerTitle className="sr-only">Details</DrawerTitle>
         <SheetDone
           className={mode === "phone" ? "absolute end-3.5 top-3.5 z-10" : "absolute end-3.5 top-3 z-10"}
           mode={mode}
           onDone={() => setDrawerOpen(false)}
         />
         {/* The pane scrolls below the floating Done (phone: 14 px + 44 px tall, under the 13 px handle). */}
         <DrawerContent className={mode === "phone" ? "pt-[46px]" : "pt-11"}>
           <DetailsPane />
         </DrawerContent>
       </DrawerPopup>
     </Drawer>
   )}
   ```

   Remove the `Sheet, SheetPopup, SheetTitle` import if nothing else in the file uses it; import `Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle` from `@open-bots/bot-ui/components/drawer`.

4. **Stop scroll chaining in the pane.** `DetailsPane.tsx:14`: add `overscroll-contain` to the root `<div>` (it is also the desktop column's scroller).

## Boundaries

- Do NOT edit `sheet.tsx` or any `SYNC.md` copy. Do NOT migrate the row sheet or the account sheets here (plan 007 does, using this file).
- Do NOT add snap points or a half-height detent (a later experiment), and no bounce.
- Do NOT animate the desktop details column (it stays an instant grid change).
- LTR only: the end drawer assumes `dir="ltr"` (the app sets no RTL). Note it in a comment; don't build RTL now.
- No new dependencies.

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-ui`, `… typecheck @open-bots/bot-web`, `… test @open-bots/bot-web`, `nice -n 10 npm run check`; `node scripts/qa/roster-e2e.mjs --manifest <m.json>` still finds `details-drawer` on tablet.
- **Feel check** (phone 390×844 and tablet 820×1180 in Chrome's device toolbar, then a real phone, see MOBILE.md #15):
  - Phone: tap the Bot pill. The sheet rises from below the screen edge in ~420 ms and settles with the iOS curve (fast, then a long gentle stop). The dim fades in with it.
  - Grab the handle and drag down slowly: the sheet stays glued under the finger, the dim lightens as it goes; let go halfway with no speed: it settles back up. Flick down quickly from near the top: it leaves at once, faster than a slow release.
  - Scroll the details list, then drag down from inside it: it scrolls back to the top first, then the sheet follows.
  - Drag up past the top: it resists (damped), then springs back.
  - Tap Done: it slides back down (280 ms), not a fade. Esc on a keyboard: same.
  - Tablet: tap the Bot name in the header: the drawer slides in from the right edge (300 ms); drag it right to dismiss. Press ⌘\: it appears instantly; ⌘\ again: gone instantly.
  - DevTools → Performance, 4× CPU throttle, a Bot with many memory entries and routines: dragging stays at 60 fps; the style recalc per frame touches the popup, not the whole pane (Base UI registers its swipe variables with `inherits: false`, `drawer/popup/DrawerPopup.js:36-72`).
  - Reduced motion: open/close crossfade without travel; dragging still moves the sheet.
- **Done when**: both surfaces behave as the Target table, the e2e still passes, and `npm run check` is green.
