# Motion plans

Self-contained implementation plans from the motion audit (`../AUDIT.md`, `../OPPORTUNITIES.md`, `../MOBILE.md`), in `improve-animations`' plan format. Each is one agent, one sitting. All are stamped at `d928f3d`; if a cited line has drifted, find it by content, and stop if the content itself changed.

## Plans

| # | Plan | Severity | Files (scope) | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| 001 | [Motion tokens, reduced-motion switch, CSS primitives; spinners spin](001-motion-tokens-and-primitives.md) | HIGH | `bot-ui/src/styles/theme.css`, `bot-ui/src/markdown/BotMarkdown.tsx` (1 class) | — | DONE |
| 002 | [⌘K instant, dialogs ease out, theme switch without the flash](002-palette-dialogs-theme-switch.md) | HIGH | `theme.css`, `bot-ui/src/hooks/useTheme.ts`, `apps/bot-web/index.html` | 001 | DONE |
| 003 | [Chat feed: live rows arrive, cards land, fold reveals, jump pill](003-chat-feed-arrivals.md) | MEDIUM | new `bot-web/src/features/chat/rowMotion.ts`, `chat/Feed.tsx`, `chat/Feed.render.test.tsx` (fixture), `bot-ui/src/chat/FeedRows.tsx` (+ optional `bot-ui/src/markdown/CodeBlock.tsx`, `BotMarkdown.tsx`) | 001 | DONE |
| 004 | [Composer: Send/Stop press and swap, queue tray, no loading flash](004-composer-stop-queue.md) | LOW–MED | `chat/Composer.tsx`, `chat/ChatView.tsx` | 001 | DONE |
| 005 | [Roster: T3's FLIP glide, held order, dots, pin press](005-roster-glide-and-press.md) | MEDIUM | `bot-ui/sync-manifest.json` (+ new copy `bot-ui/src/lib/Sidebar.motion.ts`, `SYNC.md`), `roster/RosterSection.tsx`, `roster/parts.tsx` | 001 | DONE |
| 006 | [A real bottom sheet (Base UI Drawer): details sheet and tablet drawer](006-bottom-sheet-primitive-and-details.md) | HIGH | new `bot-ui/src/components/drawer.tsx`, `app/shell/AppShell.tsx`, `app/shell/DetailsPane.tsx` | 001 | DONE |
| 007 | [Row-actions and account sheets on the new drawer; Done presses](007-migrate-row-and-account-sheets.md) | MEDIUM | `roster/RowSheet.tsx`, `account/AccountEntry.tsx`, `app/shell/Toolbar.tsx` | 001, 006 | DONE |
| 008 | [Toasts on Base UI Toast](008-toasts.md) | LOW–MED | new `bot-ui/src/components/toast.tsx`, `roster/ui.ts`, `roster/RosterOverlay.tsx` | 001 (reads 004's `--composer-inset` if present) | DONE |
| 009 | [Details, routines, memory: jump lands, new routine glows, merge banner, Copy](009-details-routines-memory.md) | MEDIUM | `details/intents.ts`, `details/RoutinesSection.tsx`, `details/MemoryPage.tsx` | 001 | DONE |
| 010 | [Connect apps: the "Connected" moment survives (bug B3) and lands](010-connect-apps-moment.md) | LOW | `lib/connectors/index.ts`, `connectors/useConnectFlow.ts`, `connectors/ConnectAppsPage.tsx` | 001 | DONE |
| 011 | [Mobile-native baseline](011-mobile-native-baseline.md) | MEDIUM | `theme.css`, `bots/ImportPage.tsx`, `bots/BotForm.tsx`, `app/shell/CommandPalette.tsx`, `app/shell/PageHeader.tsx`, `app/shell/Sidebar.tsx`, `details/IdentitySection.tsx`, `connection/ConnectPage.tsx` | 001, 002 | DONE |
| 012 | [Chat feel: paced replies, arrivals, the typing hold, failed replies that name the fix](012-chat-feel.md) | HIGH | new `bot-kit/src/chat/reveal.ts`, `chat/pacedReply.ts`, `chat/typingHold.ts`, `chat/PendingRow.tsx`, `chat/FailureCard.tsx`; `chat/rowMotion.ts`, `chat/MessageRows.tsx`, `chat/Feed.tsx` (3 lines), `bot-ui/src/chat/FeedRows.tsx`, `theme.css` | 001, 003 | DONE (no unread divider) |

Paths are under `apps/bot-web/src/features/` unless they start with `bot-ui/` (= `packages/bot-ui/`), `app/` (= `apps/bot-web/src/app/`) or `lib/` (= `apps/bot-web/src/lib/`).

## Execution order (felt impact ÷ risk)

1. **Wave 1 (serial):** 001. Everything else consumes its tokens and utilities. Small, mostly CSS; fixes every spinner on its own.
2. **Wave 2 (in parallel, no shared files):** 002 · 003 · 004 · 005 · 006 · 008 · 009 · 010.
   Recommended attention order inside the wave: **002** (⌘K, the most-used surface; trivial), **006** (phone sheets, the biggest felt change), **003** (chat arrivals and card resolve), **005** (roster), **004**, **009**, **008**, **010**.
3. **Wave 3 (in parallel):** 007 (needs 006's `drawer.tsx`) · 011 (needs 001 and 002 done in `theme.css`).

File-conflict check: `theme.css` is touched by 001 → 002 → 011 only, strictly in that order. `BotMarkdown.tsx` by 001 (one class) and 003's optional step 7, in that order. `ChatView.tsx` only by 004; `Feed.tsx` only by 003; `AppShell.tsx` only by 006; `RosterSection.tsx`/`parts.tsx` only by 005; `RowSheet.tsx` only by 007; `MemoryPage.tsx` only by 009; `Toolbar.tsx` only by 007.

## The motion vocabulary (defined in 001)

| Token | Value |
| --- | --- |
| `--ease-out` (overrides Tailwind's) | `cubic-bezier(0.23, 1, 0.32, 1)` |
| `--ease-in-out` (overrides Tailwind's) | `cubic-bezier(0.77, 0, 0.175, 1)` |
| `--ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` |
| `--ease-spring` | `linear(…)`: Apple spring, damping 0.7, response 0.3 s; settles in 440 ms, peak 1.046 |
| durations | press 140 · hold 480 / release 160 · popover 180 · enter 200 · exit 150 · color 150 · reveal 150 · sheet 420 / exit 280 · panel 300 / exit 220 · toast 400 / exit 200 · spring 440 · highlight 1200 · attention 1600 (ms) |
| defaults | `--default-transition-timing-function: var(--ease-out)`, `--default-transition-duration: var(--duration-color)`: untyped `transition-*` (and T3's copies) start fast |
| distances | rise 4px · rise-lg 8px · press 0.97 · press-deep 0.95 · pop-from 0.8 |
| utilities | `press`, `press-hold`, `enter-rise`, `enter-rise-lg`, `enter-drop`, `enter-fade`, `enter-pop`, `fresh-highlight`, `visible-animate-spin`, `animate-bot-bob` (visibility-aware), `animate-status-pulse` (T3's stepped pulse, behind `motion-safe:`); the `[data-attention]` ring (a jumped-to card) |

T3 copies keep T3's look; where Tailwind's `ease-in-out` was their entrance curve, 001 pins them to `--ease-out` by `data-slot`, and the streaming fade keeps T3's exact curve. After a T3 bump, grep new copies for `ease-in-out` on an entrance and pin them the same way.

## Reduced motion (one policy)

`prefers-reduced-motion: reduce` means fewer and gentler, not none:
- Kept: every opacity fade, colour change, the one-time highlight glow, the streaming block fade (T3 already gates it with `motion-safe`, so it goes too), drag tracking under the finger.
- Dropped: travel (`--motion-rise*` → 0), scale (`--motion-press*`, `--motion-pop-from` → 1), the spring pop, row glides (T3's FLIP checks the media query), sheet slides (they crossfade), smooth scrolling (instant), the pending bob, spinners (T3's `motion-safe`; the label next to each spinner says "Loading…").
- JS (WAAPI) checks `matchMedia("(prefers-reduced-motion: reduce)")` at the moment it animates.

## Performance budget

Every plan's feel check includes the relevant line; reviewers should block on these:

1. **Properties**: only `transform`/`translate`/`scale`, `opacity`, and (sparingly) `filter: blur(≤ 2px)` animate. Exceptions that already exist and stay: T3's tooltip/popover width/height morph and the Collapsible's height (copies). No `transition: all` in our code; the T3 backdrops that use it are overridden (002) or replaced (006–007).
2. **Frequency**: nothing animates on a keyboard action, on route changes, on first render, on history paging, or while typing.
3. **Looping**: at most one endless animation on screen (the pending bob), paused off screen, in hidden tabs and under reduced motion. No looping indicator in lists (T3: "No continuously repainting animations; they peg the GPU on high-refresh displays").
4. **Durations**: UI ≤ 300 ms. Allowed above: sheets 420 ms, toasts 400 ms, the spring settle 440 ms (it reads finished at ~150 ms), the streaming fade 600 ms (T3), the highlight glow 1.2 s (opacity only, one-shot), the jumped-to card's attention ring 1.6 s (opacity only on a static `::after` ring, one-shot, starting once the scroll lands: full for 960 ms, then a 640 ms fade).
5. **Main thread**: CSS transitions/`@starting-style` for predetermined motion; WAAPI for the few JS-decided ones (feed arrivals, T3's FLIP); no React state per frame; no `requestAnimationFrame` animation loops. Drags are Base UI's, which registers its per-frame CSS variables with `inherits: false` itself, so a drag restyles one element, not the pane.
6. **Measured**: Chrome DevTools Performance at 390×844 with 4× CPU throttle: dragging a sheet over a full details pane and streaming a `/slow` reply both hold 60 fps with no long task > 50 ms caused by motion code; with a working Bot's pending row scrolled off screen, the Animations panel shows no running animation. On a 120 Hz device, re-check the bob's cost; if it is visible in the GPU track, test the duty-cycle variant described in OPPORTUNITIES C3 (A/B, Fable's rhythm stays the default).
7. **Big lists**: T3's FLIP skips animation above 40 fading rows; the feed skips entrances above 4 new rows per commit.

## Status

Update the Status column as plans land (TODO → IN PROGRESS → DONE, or DROPPED with a reason). `improve-animations reconcile` re-checks this folder against the code.
