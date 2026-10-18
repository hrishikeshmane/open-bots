# 007 — The row-actions sheet and the account sheets become real sheets too; Done presses

- **Status**: DONE (2026-10-14). The fallback account sheet (Toolbar) also wraps its rows in `DrawerContent`; `components/sheet.tsx` has no importer left and stays in bot-ui for T3 copies.
- **Commit**: `d928f3d`
- **Severity**: MEDIUM
- **Category**: Physicality & origin; Interruptibility (gestures); Cohesion (one sheet behaviour everywhere)
- **Estimated scope**: 3 files: `apps/bot-web/src/features/roster/RowSheet.tsx`, `apps/bot-web/src/features/account/AccountEntry.tsx`, `apps/bot-web/src/app/shell/Toolbar.tsx` (~15 lines each)
- **Depends on**: 001, 006 (`@open-bots/bot-ui/components/drawer`)

## Problem

Three more phone sheets use T3's Dialog-based `Sheet` (32 px fade-slide, `ease-in-out`, no drag, a grabber that does nothing; see plan 006 for the copy's classes):

```tsx
// apps/bot-web/src/features/roster/RowSheet.tsx:70-72 — current
<Sheet onOpenChange={(open) => (open ? undefined : props.onClose())} open={props.row !== null}>
  <SheetPopup className="max-h-[92dvh] rounded-t-[22px] bg-surface pb-[calc(env(safe-area-inset-bottom)+12px)]" data-testid="row-sheet" showCloseButton={false} side="bottom">
    <div aria-hidden="true" className="mx-auto mt-2 h-1.25 w-9.5 shrink-0 rounded-full bg-border" />
```

```tsx
// apps/bot-web/src/features/account/AccountEntry.tsx:98-108 — current
<Sheet onOpenChange={setOpen} open={open}>
  <SheetPopup
    className="max-h-[92dvh] rounded-t-[22px] bg-surface pb-[calc(env(safe-area-inset-bottom)+12px)] shadow-sheet"
    data-testid="account-sheet"
    showCloseButton={false}
    side="bottom"
  >
    <div aria-hidden="true" className="mx-auto mt-2 h-1.25 w-9.5 shrink-0 rounded-full bg-border" />
    <SheetTitle className="sr-only">Account</SheetTitle>
    <SheetDone className="absolute end-3.5 top-3.5 z-10" mode={mode} onDone={() => setOpen(false)} />
    <div className="min-h-0 overflow-y-auto px-5 pt-6 pb-3">
```

```tsx
// apps/bot-web/src/app/shell/Toolbar.tsx:55-57 — current (the shell's fallback account sheet)
<Sheet onOpenChange={setOpen} open={open}>
  <SheetPopup className="max-h-[92dvh] rounded-t-[22px] pb-[calc(env(safe-area-inset-bottom)+12px)]" showCloseButton={false} side="bottom">
    <div aria-hidden="true" className="mx-auto mt-2 h-1.25 w-9.5 rounded-full bg-border" />
```

And the "Done" pill that closes every sheet is a raw button with no press state (`Toolbar.tsx:76-88`).

## Target

Same behaviour as plan 006's phone sheet everywhere: rises from the bottom edge in 420 ms `--ease-drawer`, follows the finger, flick to dismiss, leaves the same way in 280 ms (× swipe strength), `--scrim` dim tied to the drag, crossfade under reduced motion. Auto height (these sheets are content-sized, capped at 92dvh). Done: `press`.

## Repo conventions to follow

- Use plan 006's primitive exactly: `Drawer` (Root), `DrawerPopup side="bottom"`, `DrawerHandle`, `DrawerContent`, `DrawerTitle` from `@open-bots/bot-ui/components/drawer`. `DrawerPopup` already carries `w-full rounded-t-[22px] pb-[env(safe-area-inset-bottom)] shadow-sheet bg-surface`; pass only what differs (`max-h-[92dvh]`, the extra bottom padding). `cn` (tailwind-merge) lets a later `pb-…` win.
- Keep every test id: `row-sheet` (used by `scripts/qa/roster-e2e.mjs:211`, `roster-screens.mjs:113`), `account-sheet`, `sheet-done`.

## Steps

1. **`RowSheet.tsx`** (line 70-72 and the matching closing tags):

   ```tsx
   <Drawer onOpenChange={(open) => (open ? undefined : props.onClose())} open={props.row !== null} swipeDirection="down">
     <DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]" data-testid="row-sheet" side="bottom">
       <DrawerHandle />
       {/* … unchanged header and rows … */}
   ```

   Replace `SheetTitle` with `DrawerTitle` (same props). Wrap the block that lists the actions or the sections (everything below the header row) in `<DrawerContent className="px-…">` using the padding the wrapper has today, so a long section list scrolls before the sheet drags. Remove the `Sheet` import. Keep the existing "show the last Bot while it animates closed" logic (`shown`, line 55-64) as is: the drawer also animates out.
2. **`AccountEntry.tsx`** (line 98-131): same swap. `<DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]" data-testid="account-sheet" side="bottom">`, `<DrawerHandle />`, `<DrawerTitle className="sr-only">Account</DrawerTitle>`, keep `SheetDone`, and turn `<div className="min-h-0 overflow-y-auto px-5 pt-6 pb-3">` into `<DrawerContent className="px-5 pt-6 pb-3">`.
3. **`Toolbar.tsx` `AccountButton`** (line 55-67): same swap (`DrawerPopup className="max-h-[92dvh] pb-[calc(env(safe-area-inset-bottom)+12px)]"`, `DrawerHandle`, `DrawerTitle`).
4. **Done presses.** `SheetDone` (`Toolbar.tsx:76-88`): append `press` to its className list.

## Boundaries

- Do NOT change what the sheets contain, their order, copy or tap targets.
- Do NOT touch `RosterSection.tsx` (plan 005) or `AppShell.tsx` (plan 006).
- Do NOT edit `sheet.tsx`; once this plan lands, check `grep -rn "components/sheet" apps/bot-web/src`: if nothing imports it any more, leave the copy in bot-ui anyway (other T3 copies may need it after a bump) and say so in the report.

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-web`, `… test @open-bots/bot-web`, `nice -n 10 npm run check`, `node scripts/qa/roster-e2e.mjs --manifest <m.json>` (the long-press → `row-sheet` check) and `node scripts/qa/roster-screens.mjs --manifest <m.json> --out <dir>` (the row-sheet shot) both pass.
- **Feel check** (390×844, then a real phone):
  - Long-press a roster row: the sheet rises from the bottom edge; drag it down by the handle: it follows; flick: it's gone. Tap "Move to section…": the view swaps inside the sheet; the sheet's height snaps to the new content (acceptable; no height tween).
  - Tap the account avatar: same sheet behaviour; tap Done: it dips, then the sheet slides down.
  - With the section list long enough to scroll: drag inside it scrolls; at the top, the drag moves the sheet.
  - Reduced motion: crossfades, drag still follows.
- **Done when**: no phone surface uses the Dialog-based `Sheet` any more, all three behave like the details sheet, and the roster e2e passes.
