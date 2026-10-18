# 011 — Mobile-native baseline: no input zoom, no pull-to-refresh, safe areas on every page, controls that don't select

- **Status**: DONE in code, steps 1–5 and 7 (step 6, the pencil, had already landed with B14); the 📱 hardware checks below are still open. Step 2 as built: the four fields drop their size class instead of adding `max-md:text-base`. The copy's `sm:text-sm` already beat `text-[12px]`/`text-[12.5px]` from 640 px (desktop measured 14 px, not 12.5), so the small mono size only ever applied on phones, which was the bug; without it they get the copy's 16 px on phones and keep 14 px from `sm` (desktop pixel-identical). Beyond the steps: a 16 px floor for `input, textarea, select` on `(pointer: coarse)` in `theme.css` (a landscape phone gets the tablet layout, where T3's controls are `sm:text-sm` 14 px) and `pointer-coarse:text-base` on the tablet composer; `-webkit-touch-callout: none` with the `user-select` rule, which also covers T3 Buttons rendered as links (`[data-slot="button"]`: Back, Open in T3); `enterKeyHint="go"` on both pairing fields; the mobile bullets of plan 009 step 3 (memory editor 16 px the same way, `70dvh`, `40dvh` on phones only so desktop keeps its 50 % floor, memory search `enterKeyHint="search"`, the phone memory header's top inset); `press` on the tappables MOBILE.md #1 lists that no plan owned ("Worked for" and pending toggles, the phone account avatar, the row sheet's Back). Headless check (touch emulation, `Emulation.setSafeAreaInsetsOverride` 47/34 px) at 390×844, 320×640 and 844×390: every focusable field 16 px, headers below the inset, html/body `overscroll-behavior-y: none`, roster/page/feed/palette scrollers `contain`; desktop 1440 and tablet 1024 main panes pixel-identical to before.
- **Commit**: `d928f3d`
- **Severity**: MEDIUM (input zoom, safe area), LOW (the rest)
- **Category**: Mobile-native (MOBILE.md items 2, 3, 4, 5, 6, 7, 8, 9, 11)
- **Estimated scope**: 8 files, 1–6 lines each: `packages/bot-ui/src/styles/theme.css`, `apps/bot-web/src/features/bots/ImportPage.tsx`, `apps/bot-web/src/features/bots/BotForm.tsx`, `apps/bot-web/src/app/shell/CommandPalette.tsx`, `apps/bot-web/src/app/shell/PageHeader.tsx`, `apps/bot-web/src/app/shell/Sidebar.tsx`, `apps/bot-web/src/features/details/IdentitySection.tsx`, `apps/bot-web/src/features/connection/ConnectPage.tsx`
- **Depends on**: 001 and 002 (both edit `theme.css`; run after them). Independent of 003–010 (no shared files). The memory page's items are in plan 009; the sheets' in 006–007.

## Problem (all verified from code; see MOBILE.md for the table)

1. **iOS zooms into these fields and stays zoomed** (font under 16 px on phones, because a `className` size overrides the copy's `text-base`): `ImportPage.tsx:151` (`className="font-mono text-[12px]"`), `BotForm.tsx:149` and `:162` (`className="font-mono text-[12.5px]"`).
2. **Page headers sit under the status bar** wherever iOS reports a top inset (home-screen mode, landscape): `PageHeader.tsx:28-31` is `max-md:h-16` with no `env(safe-area-inset-top)`, though the page uses `viewport-fit=cover` (`index.html:5`). Every phone page but the chat and home has it (Settings, New/Edit/Import/Export Bot, Connect apps, Account).
3. **Pull-to-refresh and page rubber-band** chain from inner scrollers: no `overscroll-behavior` on `html, body`; the phone roster scroller (`Sidebar.tsx:31`) and page bodies (`PageHeader.tsx:67`) lack `overscroll-contain`.
4. **`vh` on phones**: the palette's `max-h-[min(34rem,85vh)]` and `max-h-[min(30rem,72vh)]` (`CommandPalette.tsx:75, 83`).
5. **Long-press selects control labels**; no `touch-action: manipulation` outside the roster; no `-webkit-text-size-adjust`.
6. **The identity edit pencil is invisible on touch tablets** (`IdentitySection.tsx:46`: `opacity-0 … group-hover/ident:opacity-100`, hover never happens on touch).
7. **Pairing fields auto-capitalize/correct** (`ConnectPage.tsx:88, 108`).

## Target

The `mobile-native` baseline, applied where each "why" applies: 16 px fields on phones, safe-area top padding on page headers, no scroll chaining, `dvh`, non-selectable controls (content stays selectable), visible pencil on coarse pointers, the right keyboards. No zoom lock, ever.

## Repo conventions to follow

- Base styles live in `theme.css`'s `@layer base` (lines 407-440). Phones are `max-md:` (< 768 px), coarse pointers `pointer-coarse:` (used in the T3 copies, e.g. `HtmlRenderFrame.tsx:91`).
- The chat header is the model for the safe area: `ChatView.tsx:234` `pt-[calc(env(safe-area-inset-top)+10px)]`.

## Steps

1. **`theme.css`, `@layer base`.** Replace the `body { … -webkit-tap-highlight-color: transparent; }` line (424) by moving that declaration to a new `html` rule, and add the baseline:

   ```css
   html {
     -webkit-tap-highlight-color: transparent;
     -webkit-text-size-adjust: 100%;
   }
   /* Vertical only: `none` on both axes would also kill desktop trackpad swipe back/forward. */
   html,
   body {
     overscroll-behavior-y: none;
   }
   button,
   a,
   [role="button"] {
     touch-action: manipulation;
   }
   button,
   [role="button"] {
     -webkit-user-select: none;
     user-select: none;
   }
   ```

   Keep the existing `html, body { height: 100%; }` and the phone `body { font-size: 16px; }` rules. Never put `user-select: none` on `body` or `a`.

2. **16 px fields on phones.**
   - `ImportPage.tsx:151`: `className="font-mono text-[12px] max-md:text-base"`.
   - `BotForm.tsx:149` and `:162`: `className="font-mono text-[12.5px] max-md:text-base"`.

3. **Safe area on page headers.** `PageHeader.tsx:28-31`: in the header's class list, replace `max-md:h-16` with `max-md:h-[calc(4rem+env(safe-area-inset-top))] max-md:pt-[env(safe-area-inset-top)]`.

4. **No scroll chaining.** Add `overscroll-contain` to `Sidebar.tsx:31` (`"min-h-0 flex-1 overflow-y-auto"`) and `PageHeader.tsx:67` (`"min-h-0 flex-1 overflow-y-auto"`).

5. **`dvh` in the palette.** `CommandPalette.tsx:75`: `max-h-[min(34rem,85dvh)]`; `:83`: `max-h-[min(30rem,72dvh)]`. (Comment above line 75 stays.)

6. **Pencil on touch.** `IdentitySection.tsx:46`: append `pointer-coarse:opacity-100` to the Button's className.

7. **Pairing keyboards.** `ConnectPage.tsx`: on the pairing field (line 88-99) add `autoCapitalize="none" autoCorrect="off"`; on the server URL field (line 108-116) add `autoCapitalize="none" autoCorrect="off" inputMode="url"`.

## Boundaries

- Do NOT add `maximum-scale` or `user-scalable=no` to the viewport meta; do not change `index.html` (plan 002 owns its metas).
- Do NOT touch `MemoryPage.tsx` (plan 009), the sheets (006–007), the chat (003–004), or any T3 copy.
- Do NOT change desktop sizes (every change is `max-md:`/`pointer-coarse:` scoped, except the base rules in step 1; of those, only `overscroll-behavior-y` has a desktop effect: no vertical page bounce, which an app shell doesn't want anyway. Horizontal swipe back/forward keeps working).

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-web`, `… test @open-bots/bot-web`, `nice -n 10 npm run check`; `node scripts/qa/bots-screens.ts --out <dir>` (phone shots of the create form and import page) renders as before apart from the field text size.
- **On a real iPhone** (Safari, then "Add to Home Screen"): focus the import paste field and the persona fields: no zoom. Open Settings in home-screen mode: the back button is below the status bar. Pull down at the top of the roster: no page bounce/refresh. Long-press a sheet row or a card button: no text selection. Rotate to landscape: no font inflation.
- **On Android Chrome**: pull down on the roster at the top: no pull-to-refresh.
- **Tablet (iPad)**: the identity pencil is visible.
- **Done when**: each item in MOBILE.md marked 🔧 for these files is fixed and confirmed on hardware where it says 📱.
