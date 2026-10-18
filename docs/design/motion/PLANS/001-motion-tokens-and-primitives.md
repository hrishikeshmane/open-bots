# 001 — Motion tokens, reduced-motion switch and CSS primitives (and make spinners spin)

- **Status**: DONE (see the README's table; later refinements are in REVIEW-1 and REVIEW-2)
- **Commit**: `d928f3d`
- **Severity**: HIGH (spinners), then foundation for every other plan
- **Category**: Cohesion & tokens; Performance; Accessibility
- **Estimated scope**: 2 files: `packages/bot-ui/src/styles/theme.css` (~150 added lines), `packages/bot-ui/src/markdown/BotMarkdown.tsx` (one class)

## Problem

1. **No spinner in the app spins.** `packages/bot-ui/src/components/spinner.tsx:9` (a verbatim T3 copy) uses a utility our CSS never defines:

   ```ts
   // packages/bot-ui/src/components/spinner.tsx:9 — current (copy, do not edit)
   const spinnerVariants = cva("motion-safe:visible-animate-spin", {
   ```

   T3 defines it in its own stylesheet (`vendor/t3code/apps/web/src/index.css:550-554`); we never ported it, so the compiled CSS has no `.visible-animate-spin` rule and every `<Spinner>` (chat loading, history paging, running steps, Bots list, memory, connectors, pairing) is a static arc that reads as frozen.

2. **No motion vocabulary.** The only token is an unused `--ease-drawer` (`theme.css:315`). Everything else falls back to Tailwind's weak defaults (`--ease-out: cubic-bezier(0, 0, 0.2, 1)`, `--ease-in-out: cubic-bezier(0.4, 0, 0.2, 1)`, 150 ms). There is no duration scale, no spring, and no single reduced-motion switch, so later plans would each invent values.

3. **The pending-row bob never pauses** (`theme.css:453-458`): it runs off screen and in background tabs, unlike T3's looping indicators, which read `--visible-animation-state`.

   ```css
   /* packages/bot-ui/src/styles/theme.css:453-458 — current */
   @utility animate-bot-bob {
     animation: bot-bob 1.6s ease-in-out infinite;
     @media (prefers-reduced-motion: reduce) {
       animation: none;
     }
   }
   ```

## Target

One motion vocabulary in `theme.css`, used by every later plan:

- Easings as Tailwind theme tokens (so `ease-out`, `ease-in-out`, `ease-drawer`, `ease-spring` utilities exist and `var(--ease-…)` works in CSS): Emil Kowalski's strong curves replace Tailwind's weak `ease-out`/`ease-in-out`.
- Durations and distances as plain custom properties on `:root`, with a reduced-motion block that zeroes travel and scale but keeps every fade.
- A few `@utility` primitives: `press`, `press-hold`, `enter-rise`, `enter-rise-lg`, `enter-drop`, `enter-fade`, `enter-pop`, `fresh-highlight`; T3's `visible-animate-spin`; the bob reading the visibility state.
- No `@property` work for Base UI Drawer: it already registers its per-frame swipe variables as non-inheriting (`drawer/popup/DrawerPopup.js:36-72`).
- T3 copies that enter with `ease-in-out` keep a fast-start curve (`--ease-out`), and the streaming fade keeps T3's exact curve, so nothing regresses when the tokens change.

## Repo conventions to follow

- Tokens live only in `packages/bot-ui/src/styles/theme.css` (AGENTS.md "Design tokens"). Utilities are written with Tailwind 4 `@utility` blocks, like the existing `surface-glass` (`theme.css:335-339`) and `chat-scroll-fade` (`theme.css:461-468`).
- Copies listed in `packages/bot-ui/SYNC.md` stay verbatim; change their look from `theme.css` with a `[data-slot=…]` rule, never by editing them. Rules written outside any `@layer` beat Tailwind's layered utilities, so a plain selector is enough (no `!important`).
- T3's own pattern for looping indicators (copy it): `vendor/t3code/apps/web/src/index.css:550-554`.

## Steps

1. **Easing tokens.** In `theme.css`, directly after the existing `@theme { --font-sans: …; --font-mono: …; }` block (line 205-208), add a new block. `static` makes Tailwind always emit the variables, because later plans read them with `var()` and from JS:

   ```css
   /*
    * Motion vocabulary (docs/design/motion/OPPORTUNITIES.md). Easing tokens double as Tailwind
    * utilities: ease-out, ease-in-out, ease-drawer, ease-spring. They replace Tailwind's weak
    * defaults on purpose. T3 copies that entered with `ease-in-out` are pinned back to a
    * fast-start curve below ("T3 copies"); after a T3 bump, grep new copies for `ease-in-out`
    * on an entrance and pin them the same way.
    */
   @theme static {
     /* entering and leaving */
     --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
     /* moving on screen */
     --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
     /* sheets and drawers (iOS curve; T3's own token) */
     --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
     /* Apple spring, damping 0.7, response 0.3 s: settles in 440 ms, peaks at 1.046. Pops only. */
     --ease-spring: linear(0, 0.036, 0.126, 0.245, 0.375, 0.505, 0.625, 0.731, 0.82, 0.892, 0.947, 0.987, 1.015, 1.033, 1.042, 1.046, 1.045, 1.042, 1.036, 1.03, 1.024, 1.019, 1.014, 1.009, 1.006, 1.003, 1.001, 1, 0.999, 0.998, 0.998, 0.998, 1);
   }
   ```

   Then delete the now-duplicate line `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);` from the `@theme inline` block (line 315). Leave `--animate-skeleton` and its keyframes where they are.

2. **Durations, distances and the reduced-motion switch.** Inside the existing `:root { … }` block, after the `/* ---- app layout ---- */` group and before the tablet `@media (max-width: 1179px)` rule (around line 157), add:

   ```css
     /* ---- motion (docs/design/motion) ---- */
     --duration-press: 140ms;
     --duration-popover: 180ms;
     --duration-enter: 200ms;
     --duration-exit: 150ms;
     --duration-sheet: 420ms;
     --duration-sheet-exit: 280ms;
     --duration-panel: 300ms;
     --duration-panel-exit: 220ms;
     --duration-toast: 400ms;
     --duration-spring: 440ms;
     --duration-highlight: 1200ms;
     --motion-rise: 4px;
     --motion-rise-lg: 8px;
     --motion-press: 0.97;
     --motion-press-deep: 0.95;
     --motion-pop-from: 0.8;

     /* Reduced motion: fewer and gentler, not none. Fades stay; travel and scale go. */
     @media (prefers-reduced-motion: reduce) {
       --motion-rise: 0px;
       --motion-rise-lg: 0px;
       --motion-press: 1;
       --motion-press-deep: 1;
       --motion-pop-from: 1;
     }
   ```

   (The `:root` block already nests a `@media` the same way for `--roster-width`, so this nesting is the house style.)

3. **T3's spinner utility** (fixes every spinner). After the `@utility alert-glass { … }` block (ends line 405), add, verbatim from `vendor/t3code/apps/web/src/index.css:550-554`:

   ```css
   /* T3's spinner (components/spinner.tsx): spins only while visible (lib/visibleAnimation.ts). */
   @utility visible-animate-spin {
     animation: var(--animate-spin);
     animation-play-state: var(--visible-animation-state, paused);
     will-change: var(--visible-animation-will-change, auto);
   }
   ```

4. **The bob pauses when nobody can see it.** Replace the `@utility animate-bot-bob` block (lines 453-458) with:

   ```css
   @utility animate-bot-bob {
     animation: bot-bob 1.6s ease-in-out infinite;
     /* Running by default; paused off screen or in a hidden tab once the row attaches
        observeVisibleAnimation (plan 003). */
     animation-play-state: var(--visible-animation-state, running);
     will-change: var(--visible-animation-will-change, auto);
     @media (prefers-reduced-motion: reduce) {
       animation: none;
     }
   }
   ```

   Keep the `@keyframes bot-bob` block above it unchanged (the mockup's rhythm, approved by Fable). `ease-in-out` inside the `animation` shorthand is the CSS keyword, not the token, so step 1 does not change it.

5. **Primitives.** Append to the end of `theme.css`:

   ```css
   /* ---- motion primitives (docs/design/motion/PLANS) ----
      Each primitive owns transition-property/-duration/-timing-function, so never put two of
      them (e.g. `press` and an `enter-*`) on the same element: the later one in the CSS wins and
      the other silently loses its transition. Put the entrance on a wrapper instead. */

   /* Press feedback for raw buttons and tiles (T3's Button already has its own). Includes the
      colour transitions, so use it INSTEAD of transition-colors on that element. Uses the
      individual `scale` property, so it composes with Tailwind translate-* classes. */
   @utility press {
     transition-property: scale, color, background-color, border-color, opacity, box-shadow;
     transition-duration: var(--duration-press), 150ms, 150ms, 150ms, 150ms, 150ms;
     transition-timing-function: var(--ease-out), ease, ease, ease, ease, ease;
     &:active:not(:disabled, [aria-disabled="true"], [data-disabled]) {
       scale: var(--motion-press);
     }
   }

   /* Press-and-hold (long-press targets): slow shrink while held, 160 ms release. */
   @utility press-hold {
     transition-property: scale, background-color;
     transition-duration: 160ms, 150ms;
     transition-timing-function: var(--ease-out), ease;
     &:active {
       scale: var(--motion-press-deep);
       transition-duration: 480ms, 150ms;
     }
   }

   /* Entrances for elements that mount (Base UI-free, via @starting-style). Never combine with
      Tailwind translate-* or scale-* on the same element: they share the `translate`/`scale`
      properties. */
   @utility enter-rise {
     transition-property: opacity, translate;
     transition-duration: var(--duration-enter);
     transition-timing-function: var(--ease-out);
     @starting-style {
       opacity: 0;
       translate: 0 var(--motion-rise);
     }
   }
   @utility enter-rise-lg {
     transition-property: opacity, translate;
     transition-duration: var(--duration-enter);
     transition-timing-function: var(--ease-out);
     @starting-style {
       opacity: 0;
       translate: 0 var(--motion-rise-lg);
     }
   }
   /* From above (banners, a revealed log under its toggle). */
   @utility enter-drop {
     transition-property: opacity, translate;
     transition-duration: 150ms;
     transition-timing-function: var(--ease-out);
     @starting-style {
       opacity: 0;
       translate: 0 calc(var(--motion-rise) * -1);
     }
   }
   @utility enter-fade {
     transition-property: opacity;
     transition-duration: var(--duration-enter);
     transition-timing-function: var(--ease-out);
     @starting-style {
       opacity: 0;
     }
   }
   /* The rare "it worked" pop (a check icon). Spring on scale, plain fade on opacity. */
   @utility enter-pop {
     transition-property: opacity, scale;
     transition-duration: var(--duration-enter), var(--duration-spring);
     transition-timing-function: var(--ease-out), var(--ease-spring);
     @starting-style {
       opacity: 0;
       scale: var(--motion-pop-from);
     }
   }

   /* One-time "here it is" highlight for a row that just appeared. Opacity only, so it also runs
      under reduced motion. In-flow elements only (it sets position: relative). */
   @keyframes fresh-highlight {
     from {
       opacity: 1;
     }
     to {
       opacity: 0;
     }
   }
   @utility fresh-highlight {
     position: relative;
     &::after {
       content: "";
       position: absolute;
       inset: 0;
       border-radius: inherit;
       background: color-mix(in srgb, var(--bot) var(--bot-tint), transparent);
       pointer-events: none;
       animation: fresh-highlight var(--duration-highlight) var(--ease-out) 300ms both;
     }
   }

   /* (No @property rules for Base UI Drawer's swipe variables: Base UI 1.5 already registers
      them with inherits: false itself, drawer/popup/DrawerPopup.js:36-72, so a drag restyles the
      popup, not every row inside it.) */

   /* T3 copies that enter with Tailwind's ease-in-out: keep a fast start now that --ease-in-out
      is the strong on-screen curve. (Plan 002 tunes their durations.) */
   [data-slot="dialog-popup"],
   [data-slot="alert-dialog-popup"],
   [data-slot="command-dialog-popup"],
   [data-slot="sheet-popup"] {
     transition-timing-function: var(--ease-out);
   }
   ```

6. **Keep T3's streaming fade curve.** In `packages/bot-ui/src/markdown/BotMarkdown.tsx:263`, the class string currently reads:

   ```ts
   "motion-safe:[&[data-streaming]>*]:transition-opacity motion-safe:[&[data-streaming]>*]:duration-600 motion-safe:[&[data-streaming]>*]:ease-out motion-safe:[&[data-streaming]>*]:starting:opacity-0",
   ```

   Replace only `motion-safe:[&[data-streaming]>*]:ease-out` with `motion-safe:[&[data-streaming]>*]:ease-[cubic-bezier(0,0,0.2,1)]` and extend the comment above it (line 261-262) with: `Curve pinned to today's (Tailwind's former ease-out, cubic-bezier(0,0,0.2,1); T3 itself writes the CSS ease-out keyword): --ease-out is now the strong UI curve.` Nothing else in that file.

## Boundaries

- Do NOT edit any file listed in `packages/bot-ui/SYNC.md` (`spinner.tsx`, `sheet.tsx`, `dialog-styles.ts`, …). `npm run check` fails if you do.
- Do NOT change colours, spacing, the bob keyframes, `chat-scroll-fade`, or any existing utility other than `animate-bot-bob`.
- Do NOT apply the new utilities anywhere yet; plans 003–011 do that. This plan only defines them.
- Do NOT add dependencies.
- If a line number above no longer matches (drift since `d928f3d`), find the block by its content; if the content itself differs, STOP and report.

## Verification

- **Mechanical** (from the repo root, gently):
  - `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-ui` and `… @open-bots/bot-web`: pass.
  - `nice -n 10 node scripts/ws.mjs test @open-bots/bot-ui`: pass (`useTheme.test.ts` is unaffected).
  - `nice -n 10 npm run check`: passes (copies still verbatim).
  - With bot-web's Vite running, `curl -s http://127.0.0.1:<port>/src/styles/index.css | grep -c visible-animate-spin` prints ≥ 1, `grep -c "@keyframes spin"` prints ≥ 1, and the output contains `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`.
- **Feel check**: `OPEN_BOTS_WEB_PORT=<free port> nice -n 10 npm run dev:web`, pair with `nice -n 10 npm run t3 -- pair --web-port <port>`, open a Bot.
  - Reload a chat: "Loading the conversation" shows a spinning arc. Send `/slow write a haiku` (fake provider): the running step's spinner spins and the pending avatar bobs.
  - Scroll the pending row out of view (long chat), or switch to another tab and back: in DevTools → Animations, the bob shows as paused while invisible (needs plan 003's observer; until then it keeps running, which is today's behaviour).
  - DevTools → Rendering → "Emulate CSS prefers-reduced-motion: reduce": spinners stop (T3's `motion-safe`), the bob stops; nothing else changes yet.
  - Open any dialog (e.g. a Bot's Tag… from the row menu): it still opens in 200 ms, with a fast start (not a slow, syrupy one). Open ⌘K: unchanged for now (plan 002 removes its animation).
  - A streaming reply still fades its paragraphs in exactly as before (600 ms, gentle).
- **Done when**: spinners spin everywhere; the compiled CSS contains the tokens and utilities above; `npm run check` is green.
