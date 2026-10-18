# 002 — ⌘K opens instantly, dialogs ease out, the theme switch stops flashing

- **Status**: DONE, steps 1–4. Step 5 (crossfade) DROPPED by orchestrator decision: the switch stays an instant cut. Beyond the steps: the ⌘K popup left plan 001's ease-out pin; reduced motion makes dialogs crossfade in place (`scale: 1; translate: 0` on their starting/ending styles); `applyTheme` restyles once more inside the rAF before removing `.no-transitions`, because React commits the selected Appearance button after the first flush (with the steps' code exactly, that button and the one it replaces fade for 150 ms on every switch); `useTheme.test.ts` tests `applyTheme` on a stubbed DOM.
- **Commit**: `d928f3d`
- **Severity**: HIGH (⌘K), MEDIUM (theme switch, dialogs)
- **Category**: Purpose & frequency; Easing & duration; Cohesion
- **Estimated scope**: 3 files: `packages/bot-ui/src/styles/theme.css` (~40 lines), `packages/bot-ui/src/hooks/useTheme.ts` (~30 lines) + its test, `apps/bot-web/index.html` (2 lines)
- **Depends on**: 001 (tokens `--ease-out`, `--duration-enter`, `--duration-exit`)

## Problem

1. **⌘K animates.** The palette is T3's `CommandDialogPopup` (`packages/bot-ui/src/components/command.tsx:54-77`, verbatim copy), styled with the dialog classes:

   ```ts
   // packages/bot-ui/src/components/dialog-styles.ts:3-4, 9-10 — current (copy)
   const DIALOG_BACKDROP_BASE_CLASS =
     "fixed inset-0 z-50 transition-all duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0";
   const DIALOG_POPUP_BASE_CLASS =
     "… transition-[scale,opacity,translate] duration-200 ease-in-out will-change-transform … data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 …";
   ```

   `apps/bot-web/src/app/shell/CommandPalette.tsx:67-75` opens it on ⌘K. A keyboard-initiated surface used 100+ times a day must not animate (Raycast has no open/close animation): every open waits 200 ms behind a scale-and-fade, and the backdrop fades a full-screen 4 px `backdrop-filter` blur (`dialog-backdrop`, `theme.css:361-369`), the most expensive frame the app draws.

2. **Dialogs**: the same 200 ms for enter and exit (exit should be faster), and the backdrop transitions `all`.

3. **Theme switch flashes at mixed rates.** `packages/bot-ui/src/hooks/useTheme.ts:33-40` flips the class instantly:

   ```ts
   // packages/bot-ui/src/hooks/useTheme.ts:33-40 — current
   export function applyTheme(preference: ThemePreference): ResolvedTheme {
     const resolved = resolveTheme(preference);
     if (typeof document !== "undefined") {
       document.documentElement.classList.toggle("dark", resolved === "dark");
       document.documentElement.style.colorScheme = resolved;
     }
     return resolved;
   }
   ```

   Every element with `transition-colors`, `transition-shadow` or `transition-[…background-color]` (roster hovers, composer chips, inputs, switches, buttons) then fades for 150–200 ms while the rest of the page cuts: two speeds at once. T3 suppresses transitions for the switch (`vendor/t3code/apps/web/src/index.css:1078-1085`, `vendor/t3code/apps/web/src/hooks/useTheme.ts:344-364`).

4. **The status bar colour never follows the app** (mobile): `apps/bot-web/index.html` has no `theme-color`, and the theme is a class, not the OS scheme.

## Target

- ⌘K: appears and disappears in the next frame, backdrop included. Nothing about its layout changes.
- Dialogs and alert dialogs: centred `scale-98` + opacity as today; enter `var(--duration-enter)` (200ms) `var(--ease-out)`, exit `var(--duration-exit)` (150ms); backdrops transition `opacity` only.
- Theme switch: one clean cut, no element transitions during it (T3 parity), status bar colour updated.
- Optional (only if the feel check approves it): a 200 ms root crossfade through the View Transitions API.

## Repo conventions to follow

- Override T3 copies from `theme.css` by `[data-slot=…]` (unlayered rules beat Tailwind utilities). The slots exist: `command-dialog-popup`, `command-dialog-backdrop` (`command.tsx:35, 72`), `dialog-popup`, `dialog-backdrop` (`dialog.tsx:42, 92`), `alert-dialog-popup`, `alert-dialog-backdrop` (`alert-dialog.tsx:23, 64`).
- `useTheme.ts` is ours (not in `SYNC.md`); it has a test next to it (`useTheme.test.ts`). No hex colours in TypeScript: read the `--canvas` token from computed style.

## Steps

1. **Palette: no motion.** Append to `theme.css` (after plan 001's "T3 copies" rule):

   ```css
   /* ⌘K is keyboard-initiated and opened 100+ times a day: no animation, open or close
      (docs/design/motion/OPPORTUNITIES.md K1). Overrides the T3 dialog classes it shares. */
   [data-slot="command-dialog-popup"],
   [data-slot="command-dialog-backdrop"] {
     transition: none;
   }
   [data-slot="command-dialog-popup"][data-starting-style],
   [data-slot="command-dialog-popup"][data-ending-style] {
     opacity: 1;
     scale: 1;
   }
   [data-slot="command-dialog-backdrop"][data-starting-style],
   [data-slot="command-dialog-backdrop"][data-ending-style] {
     opacity: 1;
   }
   ```

2. **Dialogs: ease out, leave faster, fade only the backdrop.** Append:

   ```css
   [data-slot="dialog-popup"],
   [data-slot="alert-dialog-popup"] {
     transition-duration: var(--duration-enter);
   }
   [data-slot="dialog-popup"][data-ending-style],
   [data-slot="alert-dialog-popup"][data-ending-style],
   [data-slot="dialog-backdrop"][data-ending-style],
   [data-slot="alert-dialog-backdrop"][data-ending-style] {
     transition-duration: var(--duration-exit);
   }
   [data-slot="dialog-backdrop"],
   [data-slot="alert-dialog-backdrop"] {
     transition-property: opacity;
     transition-timing-function: var(--ease-out);
   }
   ```

   (Plan 001 already set `transition-timing-function: var(--ease-out)` on the popups.)

3. **Theme switch: suppress transitions.** Append the class T3 uses:

   ```css
   /* Theme switches cut cleanly: no element fades on its own clock (T3 index.css:1078-1085). */
   .no-transitions,
   .no-transitions *,
   .no-transitions *::before,
   .no-transitions *::after {
     transition-duration: 0s !important;
     animation-duration: 0s !important;
   }
   ```

   Then change `applyTheme` in `packages/bot-ui/src/hooks/useTheme.ts` to:

   ```ts
   export function applyTheme(preference: ThemePreference, options: { readonly suppressTransitions?: boolean } = {}): ResolvedTheme {
     const resolved = resolveTheme(preference);
     if (typeof document !== "undefined") {
       const root = document.documentElement;
       const changing = root.classList.contains("dark") !== (resolved === "dark");
       const suppress = options.suppressTransitions === true && changing;
       if (suppress) root.classList.add("no-transitions");
       root.classList.toggle("dark", resolved === "dark");
       root.style.colorScheme = resolved;
       syncThemeColor();
       if (suppress) {
         // Restyle now, while transitions are off, then let them back on next frame.
         void root.offsetHeight;
         requestAnimationFrame(() => root.classList.remove("no-transitions"));
       }
     }
     return resolved;
   }

   /** Points the browser chrome (`<meta name="theme-color">`) at the page's canvas colour. */
   function syncThemeColor(): void {
     const canvas = getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim();
     if (!canvas) return;
     for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = canvas;
   }
   ```

   and pass the option from the two runtime paths (not from `applyStoredTheme`, which runs before first paint):
   - in `setThemePreference` (line 46-54): `applyTheme(preference, { suppressTransitions: true });`
   - in `subscribe`'s `onSystemChange` (line 59-62): `applyTheme("system", { suppressTransitions: true });`

   Extend `useTheme.test.ts` only if it already runs with a DOM; otherwise leave it (the function is DOM-guarded).

4. **Status bar colour.** In `apps/bot-web/index.html`, after `<meta name="color-scheme" content="light dark" />` (line 6), add:

   ```html
   <meta name="theme-color" media="(prefers-color-scheme: light)" content="#fcfcfc" />
   <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0a0a0a" />
   ```

   (These are `--canvas` light/dark from `theme.css:36, 166`, the phone home's top colour. HTML cannot read CSS variables before first paint; `syncThemeColor` takes over at runtime.)

5. **Optional, only after the feel check below is done and someone approves it**: a 200 ms crossfade. In `setThemePreference`, when `document.startViewTransition` exists and `matchMedia("(prefers-reduced-motion: reduce)").matches` is false, wrap the `applyTheme(...)` call in `document.startViewTransition(() => applyTheme(preference, { suppressTransitions: true }))`, and add to `theme.css`:

   ```css
   ::view-transition-old(root),
   ::view-transition-new(root) {
     animation-duration: 200ms;
     animation-timing-function: ease;
   }
   ```

   If anything looks off (glass surfaces flicker, the palette or a sheet is open), drop this step: the clean cut from step 3 is the required result.

## Boundaries

- Do NOT edit `command.tsx`, `dialog.tsx`, `alert-dialog.tsx`, `dialog-styles.ts` (verbatim copies).
- Do NOT change `apps/bot-web/src/app/shell/CommandPalette.tsx` (its height classes are plan 011's).
- Do NOT touch sheets here (plans 006–007 replace them).
- Do NOT change the inline theme script in `index.html` (it must stay before first paint).

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-ui`, `… test @open-bots/bot-ui`, `nice -n 10 npm run check`: all pass.
- **Feel check** (Vite on a free port, paired):
  - Press ⌘K (Ctrl+K on Linux) ten times quickly, alternating with Esc: the palette is there the instant the key goes down and gone the instant Esc does; never a half-transparent frame. DevTools → Animations panel records nothing for it.
  - Open a dialog (row menu → Tag…): it still scales in from 98 %, centred, starts fast; closing is visibly quicker than opening. Slow the Animations panel to 10 %: the backdrop only fades (no other property moves).
  - Toggle the theme five times from the account row and with ⌘⇧L: every surface changes in the same frame; no button or input lags behind the page. Hover a roster row afterwards: its hover fade still works (transitions came back).
  - On a phone (or Chrome's device toolbar with a "light" OS and the app set to dark): the browser's top bar matches the app's canvas after each switch.
- **Done when**: ⌘K has no transition at all, dialogs exit faster than they enter, theme switches cut cleanly in one frame, and `npm run check` is green.
