# Motion review 2: all motion on build/v1

- **Build reviewed**: `aa285b6` (build/v1; `d1f1011` on top is docs only), 2026-10-14.
- **What it contains**: all 11 plans, the REVIEW-1 fixes (`a295f59`: must-fixes 1–7 and should-fixes 1–3; the plan-009 merge `1373b1a`: should-fixes 4, 5, 6, 7, 9 and 10), and the R3 destination-card and phone-pill changes.
- **Standards**: same as round 1 (`review-animations` STANDARDS.md, `emil-design-eng`, `animation-performance`, `apple-design`, `mobile-native`).
- **Read-only**: no app code changed. Frames, logs and traces are in `~/opne-bots-dev/qa/motion-review-2/` (`*.report.json` per run).

## Verdict: FIX (two small must-fixes)

Every REVIEW-1 must-fix and should-fix 1–10 is fixed and measured (table below), with no regressions against the standards. The builders' deviations hold up, with one exception: the card-resolve hold's 1 s cap while the run is still working.

Two things block:

1. **That cap.** It still moves the transcript down and then snaps it back up whenever the next card takes longer than a second to arrive.
2. **A new disclosure that bypasses the conventions.** The quiet-run and plan-limit chip animates when opened from the keyboard. Separately, collapsing a fold at the tail of the feed glides the whole transcript, keyboard included.

Both fixes are a few lines.

## How it was checked

- **Code.** I read the diff `a654e6b..aa285b6` for every motion-bearing file, and grepped the tree for stray durations, curves and ungated loops.
- **Live.**
  - Setup: `scripts/qa/browser.mjs` with its built-in steps (`playbackRate`, `reducedMotion`, `cpuThrottle`, `touch`/`tap`, `trace`, `--fine-pointer`), one paired run per scenario. bot-web Vite ran on :5246 against the shared T3 on :4773.
  - Bots: three, `mr2-alpha` (pinned), `mr2-bravo` and `mr2-charlie`, made through the create form on "Fake agent (no model)". The form was checked before Create; every draft passed through the new destination confirm.
  - Turns: `/script demo`, `/script approval`, `/slow`, and inline scripts (a slow multi-paragraph reply; a `NO_REPLY` quiet run).
  - Logging: a motion logger injected per page recorded every `transitionrun`, every `animationstart` and every `Element.animate()` with its computed duration and curve.
- **Inputs.**
  - Pointer clicks are dispatched pointer and mouse events (`detail` 1).
  - "Keyboard" is `focus()` + `click()` (`detail` 0, what Enter and Space produce, and what the app keys on).
  - Taps use the `tap` step.
  - The 4× sheet drag sends TouchEvents through Base UI's touch handlers.
  - Hover is synthetic `pointerover`/`mouseover` under `--fine-pointer`.
  - Connect apps ran with the launcher's `/v1/executor*` answers stubbed by wrapping `window.fetch` in that page only (no Executor config written).
- **Limits.** Headless software compositing, no real phone, and no clipboard permission ("Copied" on Copy mine couldn't be shown).

## Must-fix

### 1. While the run is still working, the card-resolve hold lets go too early

**Where:** `apps/bot-web/src/features/chat/Feed.tsx:318-320` (`HOLD_MS` = 1000, `:25`).

**What happens.** After a card resolves, the old height is held until the next rows fill it, or for 1 s. When the run carries on and its next row takes longer than a second, the hold releases into a 200 ms glide down, and then the next row's arrival pulls the transcript back up. With a real model that is the normal case (Allow → the tool runs → model latency → the next approval card).

**Measured** (1440×900, long chat; positions are the last user bubble's top; demo run):
- Draft 1: held 1.0 s, then a 136 px glide down (295 → 429). About 200 ms later the next card landed and snapped it 197 px up (429 → 232).
- Draft 2: a 154 px (and, on the current build, 87 px) glide down while the run's 12 s step was still going.

It is better than round 1's two teleports, but it is still a down-and-up on the most common card flow.

**Fix:**
- While a `pending` row is present (the run hasn't settled), don't arm the 1 s timer.
- Keep the hold until the ResizeObserver sees the rows grow past it (`naturalHeight ≥ held`), or until the pending row leaves. Cap it at about 8 s.
- Then `release()` as today: one glide on `--duration-enter` / `--ease-out`, instant under reduced motion.
- Keep `HOLD_MS` only for a card whose run has already settled.

The reserved space sits under the pending row, where the next card or reply lands.

### 2. Keyboard-initiated motion on the new chip disclosure, and when a fold collapses at the tail

**a) The quiet-run and plan-limit chip toggle** (`packages/bot-ui/src/chat/FeedRows.tsx:210-226`, `EventChip`). This is new with honest routines ("Nothing new ›", "Show reply"). It misses the disclosure treatment `WorkedToggle` got:
- no `markInput` (`data-input`), so opening it from the keyboard still drops its step lists in (measured: `click()` with detail 0 produced the 150 ms drop);
- no `press`;
- its chevron snaps while the fold's chevron turns over 150 ms.

**Fix:**
- Call `markInput(event)` in its `onClick` and add `press` to its class.
- Give the chevron `transition-transform motion-reduce:transition-none group-data-[input=keyboard]/chip:transition-none`.
- In `rowMotion.ts:122-128`, find the toggle by `[aria-controls="steps-${runId}"]` (both toggles set it) instead of only `worked:` and pending.

**b) Collapsing a fold at the tail glides the transcript** (`Feed.tsx:314-321`).
- Closing a fold while you're at the bottom removes rows from the tail, so `departures` holds for a frame and `release()` glides the content. Measured: a 129 px glide on closing the quiet chip.
- It does the same on a keyboard close, and plan 003 says closing is instant.
- **Fix:** skip the glide (release instantly) when every departed row is a `steps` row or a revealed reply (the toggle's own rows), or at least when the toggle's `data-input` is `keyboard`.

## Should-fix

1. **Routine markers fade in on page load.** `RoutinesSection.tsx` (`Marker`, `in-data-[routines-ready]:enter-fade`). A marker whose run data lands after `data-routines-ready` fades in 200 ms on load (measured 1.6 s after navigation). Set `ready` only once the markers are resolved, or fade a marker only when its kind changes after it was first shown.
2. **Docs.**
   - `PLANS/README.md`: add `attention 1600` to the duration tokens and to the budget's "Allowed above" list, and list `animate-status-pulse` and `[data-attention]` among the utilities.
   - The headers of plans 001, 005 and 008 still say `Status: TODO` while the README says DONE.
3. **Performance (React, not motion code).**
   - At 4× CPU, React renders triggered by WebSocket messages run 45–160 ms in a long chat:
     - streaming `/slow`: 10 frames over 50 ms (round 1 had 5);
     - dragging the details sheet: 4 frames over 50 ms (round 1 had 0, only a GC).
   - Base UI writes the drag transform on the main thread, so the sheet stalls through those renders.
   - Motion code itself is negligible: `Feed.tsx` 1.2 ms over 9 s; Base UI `handleNativeTouchMove` 0.6 ms per move.
   - Worth a profile of what re-renders on a shell or thread update (feed rows, roster, details).
4. **Allowed lines.** Accepted (see below). In approval-heavy runs, consider folding three or more consecutive "Allowed" lines of a settled, older run into one line ("Allowed 4 actions ›"). That's a product call; nothing about it animates.
5. **One literal left.** `packages/bot-ui/src/chat/HtmlRenderFrame.tsx:91` `duration-150` (an adapted copy) → `duration-(--duration-color)`.
6. **Carried over from REVIEW-1 should-fix 8, still needs a phone.** The drawer's drag dead zone and its 0.5 px/ms flick threshold (Base UI), and touch `:active` for the pin hold cue. With synthetic touch, the sheet followed 195 of 200 px and returned to 0.

## The deviations, judged

| Deviation | Ruling | Why (measured) |
| --- | --- | --- |
| Card-resolve hold releases when the next rows fill the space, max 1 s | **Partly approved**: right when the run has settled or the next rows come fast; must-fix 1 while the run is still working | Allow followed within 0.8 s: no movement at all (483 → 405 is the reply's normal follow). Run done: one 66–67 px glide. Run still working: a 136 px glide, then a 197 px snap |
| The hold applies under reduced motion too, with an instant release | **Approved** | Holding is not motion and spares the jump. Reduced: the same no-drop hold, then one instant 67 px release with no glide |
| "Allowed" lines are shown in every run | **Approved** | Consistent with drafts, secrets and MCP forms (every run keeps its outcome). They animate only when they arrive live (4 px rise plus the spring check), never on history or first render. Density note in should-fix 4 |
| The toast stack spreads only for a fine pointer | **Approved** | Fine pointer: 738/728/726 → 738/691/646, full size, and back on leave. Phone tap: `data-expanded` is set but nothing moves, so no toast slides under the finger. iPad with trackpad (primary pointer coarse) won't spread; acceptable |
| The phone dialog cut-off is 768 px | **Approved** | It matches the app's phone mode. At 390 px: `backdrop-filter: none`, `rgba(0,0,0,.28)` scrim, fading by opacity. Tablets keep the blur |
| The jump-to-card ring is 1.6 s (over the 1.2 s highlight budget) | **Approved as a documented exception** (add it to the README budget) | It is opacity only, on a static `::after` ring, so it composites. It starts where the eye lands: 775 ms after a 1.8k px smooth scroll; under reduced motion the jump is instant and the ring starts at 13 ms. Full for 960 ms, then a 640 ms ease-out fade: perceived ~1.1 s, about the same as the highlight's 300 ms hold plus its front-loaded fade |

## REVIEW-1 items, re-checked

| # | Item | Status | Evidence |
| --- | --- | --- | --- |
| M1 | A card resolve jolts the transcript | **Fixed** (residual: new must-fix 1) | First Allow: no drop. Second: held 1 s, then one 67 px glide on `--duration-enter`/`--ease-out`. Reduced motion: hold, then an instant release |
| M2 | Fold skipped for runs with 5+ step lists | **Fixed** | The demo fold drops all 5 lists over 150 ms, plus a 150 ms chevron turn |
| M3 | Loops and travel under reduced motion | **Fixed** | Connection dot `motion-safe:animate-status-pulse` (steps(6)); Readiness `motion-safe:animate-spin`; jump under reduced motion is instant, ring at once |
| M4 | Long-press cue front-loaded | **Fixed** | `press-hold:active` is `linear` over `--duration-hold` (CSSOM), and `useLongPress` reads the same token. Builder's samples: 0.991/0.981/0.970/0.960 at 100–400 ms. Touch `:active` still needs a phone |
| M5 | Dots leave as slowly as they arrive | **Fixed** | The idle style has no transition. Arrivals still run opacity/scale/colour over 200 ms; no transition is logged on clears |
| M6 | Returning mid-reply re-fades the blocks | **Fixed** | Back with ⌥↑ while streaming: 3 blocks on screen, 0 fades. The next block fades over 600 ms |
| M7 | One vocabulary | **Fixed** | Untyped transitions now run 150 ms `cubic-bezier(0.23,1,0.32,1)` (measured on T3's Button, the chevrons, `destination-confirm`). Remaining literals: `HtmlRenderFrame` (should-fix 5) and the documented T3 streaming fade |
| S1 | Toasts travel through the composer | **Fixed** | In a phone chat `--toast-travel` is 8 px; the toast's bottom (744) stays above the composer's top (768) |
| S2 | Plain approvals leave nothing | **Fixed** | "Allowed once · Create note", "Allowed once · Run rm -rf ./tmp/exports", with the spring check |
| S3 | Keyboard fold toggles animate | **Fixed for "Worked for"** | Opened by keyboard (`data-input=keyboard`): zero motion. The new chip toggle missed it: must-fix 2 |
| S4 | Queue tray enters twice | **Fixed** | The first queued message makes one entrance (the tray's); the next one rises on its own; "Paused after Stop" drops in |
| S5 | Row sheet's top edge jumps between views | **Fixed** | Top edge 479 → 477 → 479 across actions → sections → back; the incoming view fades over 200 ms |
| S6 | Toast stack never spreads | **Fixed** | Spreads with a fine pointer (above) |
| S7 | Zero-distance transitions under reduced motion | **Fixed** | A reduced-motion Bot-pill tap starts no `scale` transition; the sheet only crossfades (200 in / 150 out) |
| S8 | Drawer drag feel | Unchanged (Base UI) | Should-fix 6 |
| S9 | Dialog blur on phones | **Fixed** | See the deviation table |
| S10 | `--composer-inset` on `<html>` | **Fixed** | `<html>` has no `--composer-inset` or `--toast-travel`; the toast viewport carries `--composer-inset: 110px; --toast-travel: var(--motion-rise-lg)` |
| S11 | T3 row FLIP | Unchanged (verbatim copy) | 150 ms rows (±54/108 px measured) |

## Approved (re-confirmed on this build)

- **Keyboard and navigation stay still.** ⌘K opens at opacity 1 / scale 1 on frame 0 and closes in the same frame; the theme switch, ⌘\ and ⌥↑/⌥↓ produce zero transitions. Phone home ↔ chat: zero motion.
- **First render.** No row or card entrances. Only late status lines fade (as designed), plus the routine marker in should-fix 1.
- **Chat arrivals.**
  - The user bubble rises 8 px over 200 ms; the pending row fades.
  - Cards rise 8 px from 0.98 scale; outcomes rise 4 px with a 440 ms spring check.
  - A live streaming reply fades as a row (opacity only), and its later blocks fade over 600 ms.
  - The Stop glyph sharpens over 150 ms.
  - The jump pill rises over 200 ms.
- **Sheets.** They rise in 420 ms and leave in 280 ms on `--ease-drawer`, the dim tracks, and they crossfade under reduced motion. The Bot pill and the new 44 px "Can access" target press over 140 ms. "Can access" opens the sheet with its content already scrolled to Apps on the first frame of the rise, so nothing jumps mid-rise (`phone/access-open.png`).
- **Plan 009, routines and memory.**
  - The routine dialog runs 200 in / 150 out. A new routine glows once (`fresh-highlight`, 1.2 s after 0.3 s, measured on its `::after`).
  - The memory conflict banner drops in over 150 ms (`enter-drop`).
  - The jump ring lands after the scroll.
- **Connected moment.** The landed row glows and the line fades in (`chat/sheet-connect.png`).
- **Dialogs.** 200 ms in, 150 ms out on `--ease-out`; the backdrop fades by opacity only.
- **Destination card (R3).** Its confirm and review controls use the default tokens (150 ms `--ease-out` colour). Opening the full request is an instant content change. The clamped outcome line is static.

## Measurements (390×844, 4× CPU, headless)

| Window | rAF fps | p95 / p99 | Frames > 50 ms | What the long frames were | Motion code |
| --- | --- | --- | --- | --- | --- |
| Streaming `/slow` in a long chat (9 s) | 54.7 | 16.8 / 83 ms | 10 | React render of the Enter send (135 ms), React work on socket messages (54–162 ms) | `Feed.tsx` 1.2 ms in total, `visibleAnimation` 0.1 ms |
| Dragging the details sheet, 0 → 200 → 0 px over 120 frames | 52.0 | 18.6 ms / max 158 | 4 | React work on socket messages (50–105 ms) | Base UI `handleNativeTouchMove` 72 ms over 120 moves |

Traces: `perf/trace-streaming.json`, `perf/trace-sheet-drag.json`. Round-1 numbers for comparison: 56.6 fps with 5 frames over 50 ms streaming; 59.4 fps with 0 over 50 ms (one GC) dragging. The shared server was busier this round, and `mr2-bravo`'s chat was longer.

## Cleanup

- Deleted `mr2-alpha`, `mr2-bravo` and `mr2-charlie`: T3 projects, the `mr2 morning scan` routine, folders, connector state and BotState.
- Revoked the 15 pairing sessions these runs created. They were matched to each run's window. Two windows also held other agents' sessions; mine were picked by their consistent 1.5–2.2 s issue offset, and the others were left alone.
- Origin 5246 forgotten; my Vite on :5246 stopped by its process group.
- The shared :5174 Vite serves the current code with no page errors, so it wasn't stale and wasn't restarted.
- No real-provider turns; :3773/:3774 and `~/.t3` untouched.
