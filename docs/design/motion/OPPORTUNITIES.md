# Motion opportunities, and what must never move

- **Skill**: `find-animation-opportunities` (the four-question gate: frequency, purpose, speed, function), with `apple-design` for sheets and gestures and `emil-design-eng` for the values.
- **Commit**: `d928f3d`. Read-only.
- **Premise**: this is a power-user tool on T3's language, where T3's own default is *no* panel motion and *no* endless indicators. Most candidates below are rejected; the ones that pass are short, transform/opacity only, and never fire on a keyboard action.

## Vocabulary (every recipe below uses these; exact CSS in `PLANS/001`)

| Token | Value | For |
| --- | --- | --- |
| `--ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | anything entering or leaving |
| `--ease-in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` | something moving on screen |
| `--ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` (already in `theme.css:315`, T3's own) | sheets and drawers |
| `--ease-spring` | CSS `linear()` of an Apple spring, damping 0.7, response 0.3 s (settles in 440 ms, peak 1.046) | the rare "it worked" pop only |
| `--duration-press` | 140ms | press feedback |
| `--duration-enter` / `--duration-exit` | 200ms / 150ms | rows, chips, banners, dialogs |
| `--duration-popover` | 180ms | small anchored surfaces |
| `--duration-sheet` / `--duration-sheet-exit` | 420ms / 280ms | phone bottom sheets |
| `--duration-panel` / `--duration-panel-exit` | 300ms / 220ms | tablet side drawer |
| `--duration-toast` | 400ms | toasts (Sonner's tempo) |
| `--duration-spring` | 440ms | `--ease-spring` settle time |
| `--duration-highlight` | 1200ms | one-time "here it is" highlight (opacity only) |
| `--motion-rise` / `--motion-rise-lg` | 4px / 8px | entrance travel (0 under reduced motion) |
| `--motion-press` / `--motion-press-deep` | 0.97 / 0.95 | press scale (1 under reduced motion) |
| `--motion-pop-from` | 0.8 | spring pop start scale (1 under reduced motion) |

Reduced motion keeps every opacity and colour change and drops travel and scale by zeroing the distance tokens; sheets crossfade instead of sliding (drag still follows the finger).

## Part 1: the opportunities that pass, by leverage

| # | Location | Today | Purpose | Frequency | Suggested motion |
| --- | --- | --- | --- | --- | --- |
| 1 | Phone sheets: `app/shell/AppShell.tsx:139-164`, `roster/RowSheet.tsx:70`, `account/AccountEntry.tsx:98`, `app/shell/Toolbar.tsx:55` (T3 `sheet.tsx` copy) | Fades in 32 px above its rest, `ease-in-out` 200 ms; grabber drawn but not draggable | Spatial consistency, feedback (direct manipulation) | Tens/day on phone | Base UI Drawer (installed): enter `translateY(100%)` → `0`, `--duration-sheet` `--ease-drawer`; 1:1 drag (`[data-swiping]` → `transition-duration: 0ms`); flick to dismiss (Base UI's velocity check); exit the same edge, `--duration-sheet-exit × --drawer-swipe-strength`; backdrop `opacity: calc(1 - var(--drawer-swipe-progress))`. No bounce (the sheet is bottom-anchored, overshoot would open a gap). |
| 2 | Chat live rows: `chat/Feed.tsx:273-282` | Every arriving row teleports | Preventing a jarring change | Tens/day | Only rows that arrive after the feed mounted (never first render, never history paging): `opacity 0 → 1` and `translate: 0 var(--motion-rise)` → `0`, `--duration-enter` `--ease-out`. The user's own bubble rises `--motion-rise-lg` with `transform-origin: bottom right` (it comes from the composer). |
| 3 | Card resolve: card `request:<id>` → outcome `outcome:<id>` for drafts, secrets and MCP approval forms (`bot-ui/src/chat/FeedRows.tsx:369-394`; a plain approval becomes a log step) | A ~180 px card collapses to a 20 px line in one frame | State indication, feedback | Tens/day | Outcome line enters like #2 (opacity + 4 px rise, 200 ms). For Sent / Allowed / Saved only, the check icon pops: `scale var(--motion-pop-from) → 1` over `--duration-spring` with `--ease-spring`, opacity 0 → 1 over 200 ms `--ease-out`. Denied / Discarded: fade only (no celebration for a no). |
| 4 | Roster order: `roster/RosterSection.tsx:76-89` | Rows teleport when a Bot starts working, finishes, or is pinned | Spatial consistency | Tens/day | T3's own FLIP, copied verbatim (`vendor/t3code/apps/web/src/components/Sidebar.motion.ts`): displaced rows `translateY(offset) → 0`, entering rows fade + travel ≤ 40 px, `150ms ease-out` (its own constants), skipped above 40 fading rows and under reduced motion. Also hold the order while the pointer is inside the roster (apply on `pointerleave`): a row must not jump out from under a click. |
| 5 | Press feedback: pins `roster/RosterSection.tsx:231`, Send/Stop `chat/Composer.tsx:270-306`, Done `app/shell/Toolbar.tsx:76`, jump pill `chat/Feed.tsx:286`, fold toggles `bot-ui/src/chat/FeedRows.tsx:184, 358` | Raw buttons give no response on press (T3's `Button` does: `active:scale-[0.97]`) | Feedback | Tens/day | `scale: var(--motion-press)` on `:active`, `transition: scale var(--duration-press) var(--ease-out)`. Pin tiles: `--motion-press-deep` with a 480 ms `--ease-out` press (it doubles as the long-press cue) and a 160 ms release (asymmetric: slow where the user decides, fast where the system answers). Pointer only: Enter/Space never trigger `:active` on these. |
| 6 | Theme switch: `bot-ui/src/hooks/useTheme.ts:33-40` | Surfaces with `transition-colors` fade 150–200 ms while the rest cut: a mixed-rate flash | Preventing a jarring change | Occasional | No per-element transitions during the switch (T3's `.no-transitions` trick: add, flip `.dark`, force a reflow, remove next frame). Optional, behind a feel check: a 200 ms root crossfade through `document.startViewTransition` (`ease`), skipped under reduced motion (Apple: ease dark↔light, avoid brightness jumps). |
| 7 | Toasts: `roster/RosterOverlay.tsx:160-184` | The notice pill teleports and sits on the composer (QA-010) | Spatial consistency | Occasional | Base UI Toast (installed) in bot-ui: enter from the bottom edge `translateY(100%)` + opacity → 0 over `--duration-toast` (`--ease-out` transform, `ease` opacity); swipe down to dismiss; exit the same edge in 200 ms; offset above the composer (`--composer-inset`). Reduced motion: opacity only. |

## Part 2: surface by surface (everything the brief asked about)

Each entry: the gate answers, then the ruling with exact values. "No motion" is a ruling, not an omission.

### Chat

- **C1 Streaming text** (tokens many times a second; 100+/day). Keep T3's block fade exactly: `@starting-style { opacity: 0 }`, `transition: opacity 600ms` with T3's curve `cubic-bezier(0, 0, 0.2, 1)` (pin it in `BotMarkdown.tsx:263` when `--ease-out` becomes the strong curve), gated on `[data-streaming]` and `motion-safe`. Add T3's second selector: also fade the highlighted code layer when it swaps in while streaming (T3 `index.css:2022`). No typewriter, no fake caret, no per-token motion.
- **C2 New rows** (tens/day): Part 1 #2. Never on initial render, never on prepended history, never stagger (rows arrive one at a time on their own).
- **C3 Pending row's bobbing avatar** (approved by Fable; on screen whenever a Bot works). Keep the mockup's `bot-bob 1.6s ease-in-out infinite`, `translateY(-2px)`. Add T3's visibility pause: `animation-play-state: var(--visible-animation-state, running)` and `observeVisibleAnimation` on the avatar (paused off screen, in a hidden tab, and under reduced motion, where the ticking timer still shows life). The pending row itself appears with an opacity-only fade (200 ms), since it sits where the Bot's reply will land. If a GPU recording on a 120 Hz display shows the endless bob costs real frames inside the masked scroller, test T3's duty-cycle idea (a hop then a rest: travel during 0–40 % of the cycle, still for 40–100 %) as an A/B, and only ship it if it still reads as alive.
- **C4 Card enter / exit / resolve**. Enter (a card appears when the Bot needs you; tens/day): like C2 with `--motion-rise-lg` and `scale: 0.98 → 1` from `transform-origin: top left` (it grows from the Bot's column). Busy state: the button label already says "Sending…" (keep). Resolve: Part 1 #3. Exit: none; the card unmounts and the outcome line is the bridge (an exit animation would need a JS library we don't have, and would delay the Bot's next row).
- **C5 "Worked for Xs ›" fold** (tens/day). Chevron rotation stays (150 ms). The step list, on open only: `opacity 0 → 1`, `translate: 0 calc(var(--motion-rise) * -1) → 0`, 150 ms `--ease-out`. No height animation: the feed is bottom-anchored, and a height tween would re-layout and re-anchor every frame. Close: instant.
- **C6 Jump to latest** (tens/day). Show the pill only after the reader has been away from the bottom for 150 ms (T3's debounce, `ChatView.tsx:6369-6373`), enter `opacity` + `translate: 0 var(--motion-rise-lg)` → 0 over 200 ms `--ease-out` (`enter-rise-lg`), hide instantly. On click: smooth scroll only if the distance is ≤ 1.5 viewports, otherwise jump instantly (a smooth scroll through 40 screens is slow and renders every row). Reduced motion: always instant (already). Centre the pill with `inset-x-0 mx-auto w-fit` instead of `start-1/2 -translate-x-1/2` (also correct in RTL, and frees `translate` for the entrance).
- **C7 Queue tray** (occasional). The tray rises out of the composer: `opacity` + `translate: 0 var(--motion-rise-lg)` → 0, 200 ms `--ease-out`. Each queued row: C2's 4 px rise. Removal (cancel, steer, sent): instant. "Paused after Stop": same entrance. The editing chip ("Changes to the email to …"): same.
- **C8 Composer growing** (every keystroke): **no motion.** Instant height (as today and as T3).
- **C9 Stop** (tens/day). When a run starts the Stop button replaces Send: the incoming button enters with `opacity 0 → 1`, `scale 0.9 → 1`, `filter: blur(2px) → blur(0)`, 150 ms `--ease-out` (the blur hides the identity swap). Press: `--motion-press`. ⌘. adds nothing (keyboard). The "Stopped" chip then arrives like C2.

### Roster

- **R1 Attention-state changes** (tens/day, glanceable). Dot and badge colour: `transition: background-color 200ms ease`. A dot appearing (idle → unread / working / needs you): `opacity 0 → 1`, `scale 0.8 → 1`, 200 ms `--ease-out`. Disappearing: instant. **Never** pulse, ping or shimmer a working dot (T3 `Sidebar.tsx:1305`: "a label that animates forever is noise in a sidebar full of them").
- **R2 Reorder on activity**: Part 1 #4.
- **R3 Pin / unpin** (occasional). Desktop: the row glides via R2. Phone: the new pin tile enters `opacity` + `scale 0.95 → 1`, 200 ms `--ease-out`; the recency list glides via R2. Long-press on a tile or row (480 ms): Part 1 #5 (the slow press shrink is the cue; Android keeps its 8 ms vibration).
- **R4 Unread dot**: R1. Mark read: instant.
- **R5 Status lines that fill late** (with many Bots the previews arrive one by one; BREAK-UI row 14): the line fades in over 200 ms the first time it goes from empty to filled after the roster loaded; later text changes swap in place. The reserved line height stays (Fable F1).

### ⌘K palette

- **K1 Open, close, highlight, filtering**: **no motion at all.** Keyboard-initiated, 100+/day; Raycast has none. Remove the inherited 200 ms scale/fade and the blurred backdrop fade (override the T3 copy by `data-slot`).

### Dialogs, sheets, drawers

- **D1 Dialogs** (occasional). Keep T3's centred `scale-98` + opacity; enter 200 ms `--ease-out`, exit 150 ms `--ease-out` (exit faster than enter); backdrop transitions `opacity` only (not `all`). Modals stay `transform-origin: center`.
- **D2 Phone bottom sheets** (details, row actions, account): Part 1 #1. Grabber 36×5 px stays and becomes real; "Done" stays (Fable round 3 item 3). Content inside scrolls first, then drags (Base UI handles scroll-vs-swipe). Snap points: none for now (the details sheet opens at 92dvh); a half-height detent is a later experiment.
- **D3 Tablet details drawer** (tablet, touch-initiated mostly). Base UI Drawer with `swipeDirection="right"`: `translateX(100%)` → 0, `--duration-panel` `--ease-drawer`; exit `--duration-panel-exit`; drag right to dismiss. Opened by ⌘\ (keyboard): instant (`transition-duration: 0ms`).
- **D4 Desktop details column (⌘\) and roster (⌘B)**: **no motion** (keyboard, and it re-wraps the chat column; T3's panel default is 0 ms).

### Toasts

- **T1**: Part 1 #7. Error toasts stay 6 s, info 3 s (today's timings, `roster/ui.ts:72`); timers pause while hovered or the tab is hidden (Base UI does this).

### Details pane, routines, memory

- **X0 Details pane open/close (⌘\)**: D3/D4 above; phone D2.
- **X1 Routine chip arrival**. In the chat: C2. In the details Routines list, a routine that appears while the pane is open (just created, from the dialog or the palette): one-time highlight, a `::after` overlay in `--color-bot-tint` going `opacity 1 → 0` over `--duration-highlight` `--ease-out` after a 300 ms hold. Opacity only, so it also runs under reduced motion.
- **X2 Memory save**. "Saved" status text fades in (150 ms); the Save button's "Saving…" label stays. **Merge / conflict banner** (rare, important): enters with `opacity` + `translate: 0 calc(var(--motion-rise) * -1)` → 0, 200 ms `--ease-out`; it stays until resolved. **Load the merge**: the textarea swaps instantly (moving text the user edits is wrong); the "The Bot added: n lines" list carries the explanation. **Copy mine**: no feedback today; flip the label to "Copied" for 1.5 s (`bot-ui/src/hooks/useCopyToClipboard.ts`), crossfade 150 ms.
- **X3 Jump to a waiting card** (`details/intents.ts:39-63`). Scroll with `behavior` from `prefers-reduced-motion`; start the amber ring flash on `scrollend` (fallback 450 ms), so it plays where the eye lands.

### Connect apps

- **A1 An app connects** (rare, high emotion: the delight budget). The confirmation must first survive the row moving sections (bug B3). Then: the row's status line crossfades to "Connected" (150 ms) with the check icon popping like Part 1 #3, and the row (now in Connected) gets X1's one-time highlight. Waiting: the spinner (fixed by F1). Disconnect: instant. The refresh icon: `motion-safe:` (or the Spinner). No section-to-section glide (a short list, a rare event; the highlight already says where it went).

### Theme switch

- **TH1**: Part 1 #6.

### Skeletons and loading

- **L1 Spinners**: make them spin (F1: T3's `visible-animate-spin`, `spin 1s linear`, paused off screen). Spin is constant motion: `linear` is correct.
- **L2 Loading flashes**: show "Loading the conversation" / "Loading Bots…" only after 300 ms (the 400 ms `useDelayed` pattern already in `ChatView.tsx:26-37`), then fade in 150 ms. A load that finishes first never flashes a spinner.
- **L3 Skeleton** (`details/useSelectedBot.tsx:16-18`): keep T3's stepped 2.4 s pulse. Skeleton shapes already match the final identity block.
- **L4 Connection dot** (`connection/ui.tsx:71-72`): replace `animate-pulse` with T3's duty-cycled `status-pulse` (opacity 1 → 0.5, `steps(6)`, 2 s) under `motion-safe`.

## Part 3: rejected candidates, and the must-NOT-animate list

| Surface | Why not (the gate question that killed it) |
| --- | --- |
| ⌘K palette open/close, its highlight, its results | **Frequency**: keyboard, 100+/day. Never. |
| ⌥↑/⌥↓, ⌘1…9, `g h`, any route change, Bot switching in the main pane | **Frequency**: core navigation, keyboard. The new chat appears in the next frame. |
| Phone home ↔ chat push/pop slide | **Frequency** (the main phone navigation, 100+/day) and **function** (without an edge-swipe back gesture a slide is decoration). Revisit only together with a real swipe-back, through View Transitions. |
| Desktop details column (⌘\), roster sidebar (⌘B) | **Frequency** (keyboard) and **performance** (a width tween re-wraps the chat column every frame). T3's default is 0 ms. |
| Composer height while typing; the phone pill → box shape | **Frequency**: every keystroke. |
| Streaming tokens (typewriter, caret), the live timer digits ("47s") | **Function**: text being read must not move; tabular numbers already stop jitter. |
| Working/needs-you indicators in the roster (pulse, ping, shimmer) | **Function + performance**: T3's explicit rule; endless motion in a list is noise and repaints every vsync. |
| Roster row hover, hover action reveal, palette and menu highlights | **Frequency**: hundreds of hovers a day; instant is right. |
| Menus, context menus, selects | **Frequency** + T3 parity (instant). |
| Plan meter, usage bars, counts | **Function**: data the user reads. If ever animated, `scaleX` with `transform-origin: left`, never `width`. |
| History paging (older rows prepended), the first render of a chat | **Frequency + function**: replaying entrances on every visit is noise; the reader's position must stay still. |
| The Worked-for fold's height | **Performance**: height animation in a bottom-anchored feed re-lays-out and re-anchors per frame. Fade only. |
| Card exit animation | **Speed**: needs a kept-alive exit (no library); the outcome line bridges it. |
| Keyboard focus rings | **Frequency**: keyboard navigation; rings should snap (our `bots/Avatar.tsx:77`; T3's copies left alone). |
| Template gallery stagger on /bots/new | **Purpose**: occasional page, nothing to explain; the tiles are already the hero. Not worth the code. |

## Part 4: verdict

The interface needs little new motion; it needs its existing motion corrected. The single highest-leverage change is the phone bottom sheet becoming a real sheet (Part 1 #1): it touches every phone session and Base UI already ships the physics. The cheapest high-impact changes come before it: make the spinners spin and take the animation off ⌘K. Every row in Part 1 is turned into a self-contained plan in `PLANS/` (see `PLANS/README.md`); `improve-animations plan <row>` can add more.
