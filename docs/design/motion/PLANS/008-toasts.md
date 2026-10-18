# 008 — Toasts: the roster notice becomes a Base UI toast that rises, stacks and swipes away

- **Status**: DONE (see the README's table; later refinements are in REVIEW-1 and REVIEW-2)
- **Commit**: `d928f3d`
- **Severity**: LOW–MEDIUM
- **Category**: Missed opportunities (spatial consistency); Interruptibility; Accessibility
- **Estimated scope**: 3 files: new `packages/bot-ui/src/components/toast.tsx` (~90 lines), `apps/bot-web/src/features/roster/ui.ts` (~10 lines), `apps/bot-web/src/features/roster/RosterOverlay.tsx` (~25 lines removed, 3 added)
- **Depends on**: 001 (tokens). Reads `--composer-inset` from plan 004 if present (falls back to 0).

## Problem

Action results ("Inbox Triage is hidden. Hidden Bots lists it.", "Stopped 2 Bots.", errors) show as a pill that mounts and unmounts with no motion, remounting per notice (`key={notice.id}`), and sits over the composer's controls (known QA-010):

```tsx
// apps/bot-web/src/features/roster/RosterOverlay.tsx:160-184 — current
function RosterNotice() {
  const notice = useNotice();
  if (notice === null) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+16px)] z-[140] flex justify-center px-4" data-testid="roster-notice" data-tone={notice.tone} key={notice.id}>
      <div className={cn("pointer-events-auto flex max-w-md items-center gap-2 rounded-full py-1.5 ps-4 pe-1.5 text-[13px] shadow-float max-md:text-[15px]", notice.tone === "error" ? "border border-destructive/30 bg-surface text-destructive-foreground" : "bg-primary text-primary-foreground")} role={notice.tone === "error" ? "alert" : "status"}>
        <span className="min-w-0">{notice.text}</span>
        <button aria-label="Dismiss" … onClick={dismissNotice} type="button"><XIcon className="size-3.5" /></button>
      </div>
    </div>
  );
}
```

```ts
// apps/bot-web/src/features/roster/ui.ts:68-77 — current
export function notify(text: string, tone: Notice["tone"] = "info"): void {
  noticeId += 1;
  notice.set({ id: noticeId, text, tone });
  if (noticeTimer !== null) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.set(null), tone === "error" ? 6_000 : 3_000);
}
export function dismissNotice(): void {
  notice.set(null);
}
```

## Target

- Same pill look (keep its classes), now a Base UI Toast (`@base-ui/react/toast`, installed; Sonner is not in T3's lockfile and Base UI's Toast is what T3 uses, `vendor/t3code/apps/web/src/components/ui/toast.tsx`).
- Enter from the bottom edge: `translateY(calc(100% + 16px))` + `opacity 0` → rest, transform `--duration-toast` (400ms) `--ease-out`, opacity 400ms `ease` (Sonner's tempo: a touch slower and softer than UI). Exit the same edge, 200 ms. Swipe down to dismiss (follows the finger, `[data-swiping]` → no transition). Reduced motion: opacity only.
- Up to 3 visible; newer in front; older ones peek 8 px behind and scale by 0.05 per step (Sonner's stack), all transitions (interruptible, never keyframes).
- Sits above the composer on chat routes: `bottom: calc(env(safe-area-inset-bottom) + 16px + var(--composer-inset, 0px))`.
- Timers: info 3 s, error 6 s (today's); Base UI pauses them on hover and while the tab is hidden.
- Announced through Base UI's viewport live region: politely for info, assertively for errors (`priority: "high"`). (Base UI gives each `Toast.Root` `role="dialog"`/`"alertdialog"` itself; the announcement comes from the region, not the root's role.)

## Repo conventions to follow

- bot-ui primitive, ours (T3's `toast.tsx` imports app stores and can't be a verbatim copy): written like `components/context-menu.tsx`, classes through `cn`.
- Base UI Toast API (check names in `vendor/t3code/node_modules/.pnpm/@base-ui+react@1.5.0*/node_modules/@base-ui/react/toast/*.d.ts`): `Toast.createToastManager()`, `Toast.Provider` (`toastManager`, `timeout`, `limit`), `Toast.useToastManager()` (`toasts`), `Toast.Portal`, `Toast.Viewport`, `Toast.Root` (`toast`, `swipeDirection`), `Toast.Title`, `Toast.Description`, `Toast.Close`. Root CSS vars: `--toast-index`, `--toast-offset-y`, `--toast-swipe-movement-x/-y`; data attributes: `data-starting-style`, `data-ending-style`, `data-swiping`, `data-expanded`, `data-limited`, `data-type`.
- T3's toast transform recipe is the reference for the stack math (`vendor/t3code/apps/web/src/components/ui/toast.tsx:595-629`); ours is simpler (bottom-center only, no expand-on-hover).

## Steps

1. **Create `packages/bot-ui/src/components/toast.tsx`:**

   ```tsx
   /**
    * Toasts on Base UI's Toast: one bottom-centre stack that rises from the edge, swipes down to
    * dismiss and leaves the way it came (docs/design/motion/PLANS/008). Ours, not a T3 copy.
    */
   "use client";

   import { Toast } from "@base-ui/react/toast";
   import { XIcon } from "lucide-react";

   import { cn } from "../lib/utils";

   export const toastManager = Toast.createToastManager();

   /** Show a one-line toast. `tone: "error"` stays 6 s and is announced assertively. */
   export function showToast(text: string, tone: "info" | "error" = "info"): void {
     toastManager.add({ title: text, type: tone, timeout: tone === "error" ? 6_000 : 3_000, priority: tone === "error" ? "high" : "low" });
   }

   function ToastList() {
     const { toasts } = Toast.useToastManager();
     return toasts.map((toast) => (
       <Toast.Root
         className={cn(
           // One width for the whole stack, so an older, wider toast never sticks out sideways behind a newer one.
           "pointer-events-auto absolute inset-x-0 bottom-0 mx-auto flex w-[min(26rem,calc(100vw-2rem))] items-center justify-between gap-2 rounded-full py-1.5 ps-4 pe-1.5 text-[13px] shadow-float select-none max-md:text-[15px]",
           toast.type === "error" ? "border border-destructive/30 bg-surface text-destructive-foreground" : "bg-primary text-primary-foreground",
           // Stack: newest in front, older ones peek 8 px and shrink 5 % per step.
           "z-[calc(100-var(--toast-index))] [transform:translateY(calc(var(--toast-swipe-movement-y)-var(--toast-index)*8px))_scale(calc(1-var(--toast-index)*0.05))]",
           "[transition:transform_var(--duration-toast)_var(--ease-out),opacity_var(--duration-toast)_ease] data-swiping:[transition-duration:0ms]",
           "data-starting-style:[transform:translateY(calc(100%+16px))] data-starting-style:opacity-0",
           "data-ending-style:[transform:translateY(calc(100%+16px+var(--toast-swipe-movement-y)))] data-ending-style:opacity-0 data-ending-style:[transition-duration:200ms]",
           "data-limited:opacity-0",
           "motion-reduce:data-starting-style:[transform:none] motion-reduce:data-ending-style:[transform:none]",
         )}
         data-testid="roster-notice"
         data-tone={toast.type}
         key={toast.id}
         swipeDirection="down"
         toast={toast}
       >
         <Toast.Title className="min-w-0" />
         <Toast.Close aria-label="Dismiss" className="grid size-6 shrink-0 place-items-center rounded-full opacity-70 hover:opacity-100 max-md:size-8">
           <XIcon className="size-3.5" />
         </Toast.Close>
       </Toast.Root>
     ));
   }

   /** Mount once (bot-web mounts it from an overlay). The roots render inside the Viewport. */
   export function Toaster() {
     return (
       <Toast.Provider limit={3} toastManager={toastManager}>
         <Toast.Portal>
           <Toast.Viewport className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+16px+var(--composer-inset,0px))] z-[140] h-0 px-4">
             <ToastList />
           </Toast.Viewport>
         </Toast.Portal>
       </Toast.Provider>
     );
   }
   ```

   If a prop name differs in the installed `.d.ts`, follow the `.d.ts` (names, not values). Keep `data-testid="roster-notice"` and `data-tone` on each root (QA reads them; `roster-e2e.mjs` reads the first one's `textContent`, and Base UI puts the newest first in the DOM). Errors must be announced assertively: Base UI derives the live-region politeness from `priority`; verify it in the accessibility tree rather than adding roles to the root.

2. **Route `notify` to it.** In `apps/bot-web/src/features/roster/ui.ts`, make `notify(text, tone)` call `showToast(text, tone === "error" ? "error" : "info")` (import from `@open-bots/bot-ui/components/toast`) and make `dismissNotice()` call `toastManager.close()` (no id = all, if the installed API supports it; otherwise keep a module-level last id). Remove the `notice` store, `noticeId`, `noticeTimer` and `useNotice` once nothing imports them. The function signatures stay, so `actions.ts` doesn't change.

3. **Mount it.** In `RosterOverlay.tsx`, replace the `RosterNotice` component (line 160-184) and its use with `<Toaster />` from `@open-bots/bot-ui/components/toast`. Remove imports that become unused (`useNotice`, `dismissNotice`, `XIcon` if unused).

4. **Optional (orchestrator's call):** "Undo" on the hide toast. `hideBot` (`roster/actions.ts:33`) could pass an action that calls `updateBotState(slug, { hidden: false })`. Only if asked.

## Boundaries

- Do NOT change any notice text or when notices fire.
- Do NOT add a second toaster or toasts in other features in this plan.
- Do NOT use CSS keyframes for toasts (they are added rapidly; transitions retarget, keyframes restart).
- No new dependencies (no `sonner`).

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-ui`, `… typecheck @open-bots/bot-web`, `… test @open-bots/bot-web`, `nice -n 10 npm run check`; `node scripts/qa/roster-e2e.mjs --manifest <m.json>` (it reads `roster-notice`) passes.
- **Feel check**:
  - Hide a Bot from the row menu: the pill rises from the bottom edge (400 ms) and leaves downwards after 3 s. On a chat page it sits above the composer, not on it.
  - Mark-all-read three times quickly: the new toast slides in front; the older ones peek behind, shrinking; nothing restarts from zero mid-motion (slow the Animations panel to 10 %).
  - Phone: swipe a toast down: it follows the finger and goes; a small drag and release: it springs back.
  - Hover a toast (desktop) for 5 s: it doesn't time out until you leave. Switch tabs for 5 s and back: still there.
  - Reduced motion: toasts fade in and out without travel.
  - Screen reader (VoiceOver/NVDA, or the Accessibility tree's live regions): info toasts are announced politely, errors assertively.
- **Done when**: the notice pill is a Base UI toast with the motion above, QA-010 no longer reproduces, and the roster e2e passes.
