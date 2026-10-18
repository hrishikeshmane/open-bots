# Motion review 1: all motion on build/v1

- **Commit**: `a654e6b` (build/v1), 2026-10-14. Plans 001–008, 010 and 011 have landed. Plan 009 is still TODO, so the surfaces it owns are reviewed as they stand today.
- **Standards**: `review-animations` (its SKILL.md and STANDARDS.md were used as the checklist and the source of values: the skill refuses tool invocation, `disable-model-invocation`), `emil-design-eng`, `animation-performance`, `apple-design`, `mobile-native`. T3's own motion (`vendor/t3code/apps/web/src`) is the reference.
- **Read-only**: no app code was changed. Frames, logs and traces are in `~/opne-bots-dev/qa/motion-review/`.

## Verdict: FIX

The vocabulary is right, and most of the motion now meets Emil's bar:
- ⌘K, the theme switch, route changes and the keyboard panel toggles are instant.
- Sheets are real sheets, toasts are Sonner-grade, the Connected moment is well judged, and reduced motion mostly does what the policy says.
- Under a 4× CPU throttle nothing that drops a frame comes from motion code.

What blocks it:

- **One layout jolt that the motion layer doesn't cover.** A resolved card throws the whole transcript 100+ px down and then back up, in any chat that is taller than the screen.
- **One plan feature that silently doesn't fire for most real runs** (the fold reveal).
- **The loops and travel that no plan took on.**
- **A long-press cue that front-loads its shrink.**
- **Exits as slow as entrances on the status dots.**
- **A streaming fade that replays when you come back to a chat.**
- **A handful of stray durations, and Tailwind's default curve.**

Each fix is small.

## How it was checked

- **Code.** Every transition, animation, `Element.animate()` and scroll behaviour in `apps/bot-web/src` and `packages/bot-ui/src` (T3 copies are judged as T3 parity). I also read the compiled CSS served by Vite to confirm what each utility resolves to.
- **Live.** bot-web Vite ran on :5246 against the shared T3 on :4773, paired with `npm run t3 -- pair --web-port 5246`.
  - I made three Bots through the create form: `mr-alpha` (pinned), `mr-bravo` and `mr-charlie`. Each picked "Fake agent (no model)" explicitly, and the code checked the choice twice before pressing Create.
  - Turns: `/script demo`, `/slow`, `/script approval`, `/script inbox-draft for Lilet`, and an inline slow `say` for the mid-stream checks.
  - A logger injected before page load recorded every `transitionrun`, every `animationstart` and every `Element.animate()` call, with the computed duration and curve. The per-moment logs are in `*/results.json`.
- **Chrome.** Chrome was launched exactly as `scripts/qa/browser.mjs` does it: headless shell, a fresh throwaway profile, no session bus, a process-group kill and dbus reaping. It ran from a scratch copy of that launch code (`qa/motion-review/tools/driver.mjs`), because browser.mjs's steps have no CPU throttle, tracing, touch input or animation playback rate.
  - Frames were taken at 10 % or 25 % speed with `Animation.setPlaybackRate`.
  - Touch used CDP touch events; flicks were stamped 8 ms apart.
  - Reduced motion came from media emulation, and the 4× CPU throttle from `Emulation.setCPUThrottlingRate`.
- **Connect apps.** The launcher's `/v1/executor*` endpoints were stubbed in that one browser (CDP Fetch). No Executor config was written to the shared launcher.

## Must-fix

### 1. A resolved card jolts the whole transcript

**Where:** `apps/bot-web/src/features/chat/Feed.tsx:238-261` (the anchoring effects). The card rows involved are the ones in `chat/rowMotion.ts:19` (`LIVE_SLOTS`).

**What happens.** When a card at the tail resolves (Allow, Send, Save or Answer), its row is replaced by a much shorter one: an outcome line, the pending row, or nothing at all when a plain approval folds into the log. In a chat taller than the screen, the browser then clamps `scrollTop`, so everything above jumps down in one frame. When the next row lands, the anchor pulls it back up.

**Measured** (1440×900, `/script approval`, Allow twice; positions are the last user bubble's top):
- First Allow: 483 → 588 px (+105) in the first frame, then 433 (−155) about 800 ms later.
- Second Allow: +119, then −36.

That is two 100+ px teleports per approval, tens of times a day, next to entrances tuned to 4–8 px. See `chat/sheet-approval-allow.png` (frames 00→01→04).

**Fix: hold the footprint, then glide.**
1. When a `LIVE_SLOTS` key leaves `rows` while `atBottom`, read `content.offsetHeight` in the layout effect before the scroll effects run.
2. Set `content.style.minHeight = max(100%, <that>px)`.
3. Release it on the next commit that adds a tail row, or after 1000 ms, whichever comes first.
4. On release, if the scroller clamps (Δ = `scrollTop` before − after, Δ > 0), animate the content back: `content.animate([{ transform: "translateY(-Δpx)" }, { transform: "translateY(0)" }], { duration: --duration-enter (200), easing: --ease-out })`.
5. Under reduced motion, release instantly. Skip the glide when Δ > `clientHeight`.

The minimum acceptable fix is step 4 alone, applied to every anchored tail shrink.

### 2. The fold reveal is skipped for most real runs

**Where:** `apps/bot-web/src/features/chat/rowMotion.ts:48-55`.

**What happens.** `fresh` counts every new row, including the step lists that a fold has just revealed. `fresh > MAX_ENTERING_ROWS` (4) then returns nothing. So a run with five or more step groups (any run that interleaves text and tool calls) opens with no reveal, while a small run drops in over 150 ms: the same click behaves two ways.

**Measured:**
- Demo run: the fold added 5 `steps` rows and produced 0 animations.
- Approval run: the fold added 2 rows and produced 2 drops (`chat/sheet-fold-small.png`).

**Fix:**

```ts
if (!previous.keys.has(row.key)) { if (row.kind === "steps") opened += 1; else fresh += 1; }
...
if ((fresh === 0 && opened === 0) || fresh > MAX_ENTERING_ROWS) return [];
```

History prepends are already excluded at :47. Opening the fold is a user action, and each list is a cheap 150 ms opacity plus 4 px drop at any count.

### 3. Loops and travel that ignore reduced motion (no plan owned them)

AUDIT F12 assigned these to plans 001 and 010; neither took them.

**a) The connection dot pulses with no reduced-motion gate.** `apps/bot-web/src/features/connection/ui.tsx:87-88`
- It uses `animate-pulse`: Tailwind's 2 s `cubic-bezier(0.4,0,0.6,1)` opacity loop, repainting every vsync, with no `motion-safe` and no visibility pause.
- It sits in the account row and the phone avatar, and it showed up at load in every run.
- **Fix:** use T3's duty-cycled pulse. In `theme.css` `@theme inline`, add `--animate-status-pulse: status-pulse 2s infinite;` and its keyframes:

  ```css
  0%, 40% { opacity: 1; animation-timing-function: steps(6); }
  50%, 90% { opacity: .5; animation-timing-function: steps(6); }
  100% { opacity: 1; }
  ```

  Then use `bg-warning motion-safe:animate-status-pulse`.

**b) The Refresh icons spin under reduced motion.** `apps/bot-web/src/features/onboarding/ReadinessPage.tsx:87`, `:295`
- They use `animate-spin` with no gate. `ConnectAppsPage.tsx:40` already has the fix.
- **Fix:** `motion-safe:animate-spin`.

**c) Jump to card always smooth-scrolls.** `apps/bot-web/src/features/details/intents.ts:46-55`
- It calls `scrollIntoView({ behavior: "smooth" })` regardless of reduced motion, then runs a 1600 ms `box-shadow` keyframe (a repaint every frame) that plays while the card is still travelling.
- **Fix:** now, `behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"`. With plan 009, replace the shadow with the opacity ring and start it after `scrollend`.

### 4. The long-press cue does its shrink up front

**Where:** `packages/bot-ui/src/styles/theme.css:585-588` (`press-hold`).

**What happens.** I measured this with a mouse hold, because headless touch input never sets `:active`. The tile's scale went 1 → 0.974 at 100 ms, 0.955 at 200 ms and 0.951 at 300 ms. It then sits still until the 480 ms long press opens the sheet (`roster/parts.tsx:126`). On `--ease-out`, 85 % of the shrink is over in 150 ms, so it reads as an ordinary tap rather than a hold that is going somewhere.

**Fix:** Emil's hold pattern, a slow linear press with a fast release:

```css
&:active { transition-duration: var(--duration-hold), var(--duration-color); transition-timing-function: linear, ease; }
```

- Add the tokens `--duration-hold: 480ms` and `--duration-color: 150ms`.
- `useLongPress` should read the same 480.
- Keep the 160 ms `--ease-out` release.

### 5. Status dots leave as slowly as they arrive

**Where:** `apps/bot-web/src/features/roster/parts.tsx:26-31` (`dotMotion`).

**What happens.** One transition serves both directions. A dot appearing fades and scales over 200 ms, and a dot clearing to idle also fades and scales over 200 ms; the logs show `opacity 0.2s` and `scale 0.2s` on every clear. Exits must be faster than entrances, and plan 005 R1 says "Disappearing: instant".

**Fix:** make the idle branch `"scale-(--motion-pop-from) opacity-0 transition-none"`. A transition takes its value from the new style, so dots still arrive animated and crossfade colour, but they leave at once.

### 6. Coming back to a chat mid-reply replays the block fade

**Where:** `packages/bot-ui/src/markdown/BotMarkdown.tsx:266-270`, `apps/bot-web/src/features/chat/rowMotion.ts:97`.

**What happens.** The `[data-streaming]>*` `@starting-style` fade applies to every block inserted while the reply streams, including the blocks already written when the chat mounts. Switching back to a Bot mid-reply with ⌥↑, or reloading, fades every streamed paragraph over 600 ms. I measured 3 blocks fading at once on return, and the same on the queue run. This breaks the "no animation on first render or cache" rule. T3 has the same gap.

**Fix:**
1. In `BotMarkdown`, set `data-streaming` one commit after mount:

   ```ts
   const [settled, setSettled] = useState(false); useEffect(() => setSettled(true), []);
   // data-streaming={streaming && settled ? "" : undefined}
   ```

   The feed's anchoring layout effect forces style before that, so blocks present at mount are never faded.
2. In `rowMotion.ts:97`, give a streaming assistant row that is a live arrival the opacity-only entrance (put it in `FADE_ONLY` instead of returning), so the first block of a live reply still fades.

### 7. One vocabulary: stray durations and Tailwind's default curve

**Where:**

| Site | Literal today | Token to use |
| --- | --- | --- |
| `theme.css:573-574` (`press` colour channels) | `150ms` and `ease`, ×5 | `--duration-color` |
| `theme.css:583-587` (`press-hold`) | `160ms`, `480ms` | `--duration-release`, `--duration-hold` |
| `theme.css:615` (`enter-drop`) | `150ms` | `--duration-reveal` |
| `rowMotion.ts:104` (step-list drop) | `150` | `--duration-reveal` |
| `Composer.tsx:316` (Stop glyph) | `duration-150` | `duration-(--duration-reveal)` |
| `RosterSection.tsx:269`, `:428`, `:506` | `duration-200` | `duration-(--duration-enter)` |
| `parts.tsx:28` | `200ms` ×3 | `var(--duration-enter)` |
| `toast.tsx:70` (exit) | `200ms` | new `--duration-toast-exit: 200ms` |

**Unspecified curves.** Every `transition-colors`, `-opacity`, `-transform` or `-shadow` in our code without an `ease-*` falls back to Tailwind's `--default-transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1)`, which has a slow start. That covers:
- `FeedRows.tsx:224`, `:378` (the chevrons)
- `Composer.tsx:60`, `:77`
- `ChatView.tsx:67`
- `NewBotPage.tsx:119`, `:146`
- `ImportPage.tsx:126`
- `Avatar.tsx:49`, `:77`
- `AccountPanel.tsx:52`
- `Cards.tsx:441`
- `IdentitySection.tsx:58`

T3's Button press, popovers, tooltips and switch fall back to it too. Measured: the draft Send and approval Allow presses run 150 ms on that curve, right next to our 140 ms `--ease-out` press.

**Fix:** in `@theme static` (theme.css:244) add:

```css
--default-transition-timing-function: var(--ease-out);
--default-transition-duration: 150ms;
```

This also gives T3's popover, tooltip and preview-card entrances a fast start.

## Should-fix

1. **Toasts travel through the composer.** `packages/bot-ui/src/components/toast.tsx:69-70`, with `ChatView.tsx:123`.
   - Toasts enter from, and exit to, `translateY(calc(100%+16px))` below their rest position. In a chat, the viewport sits `--composer-inset` + 16 px up, so that path runs through the composer.
   - Measured: a swiped toast slides over the composer's placeholder for about 4 frames, text over text (`phone/sheet-toast-swipe.png`). The entrance mirrors it.
   - **Fix:** use `translateY(var(--toast-travel, calc(100% + 16px)))` in both the starting and ending styles (plus the swipe offset), and have ChatView set `--toast-travel: var(--motion-rise-lg)` next to `--composer-inset`. The alternative is a viewport z-index under the composer's `z-10`, so toasts slide out from behind it.
2. **Plain approvals leave nothing behind.** `packages/bot-kit/src/chat/feed.ts` (`step`, around :456).
   - A resolved tool approval folds into the collapsed log: the card vanishes with no "Allowed" line, while drafts, secrets and MCP forms get an outcome line with a pop. These are the most common cards for a Supervised Claude Bot.
   - **Fix:** emit an outcome row ("Allowed once · Run `rm -rf ./tmp/exports`") for the latest run's approvals. The existing 4 px rise and spring check then apply.
3. **Keyboard toggles of the fold animate.**
   - The chevron rotation (150 ms on Tailwind's curve) and the step-list drop also run on Enter and Space (measured).
   - **Fix:** skip both when `event.detail === 0`: pass a keyboard flag through `toggleRun` and skip it in `rowMotion`, and give the chevron `transition-none` through a data attribute.
4. **The queue tray enters twice.** `chat/QueueTray.tsx:39`, `:72`.
   - When the tray mounts with its first message, the tray rises 8 px and that row rises another 4 px with its own fade: two transitions in the same frame (measured).
   - **Fix:** start `enterFrom` at the message count present when the tray mounts.
5. **The row sheet's top edge jumps when its view switches.** `roster/RowSheet.tsx:57-90`.
   - Section › and Back swap the content in place, so the top edge of the bottom-anchored sheet jumps 104 px (365 → 261 px measured).
   - **Fix:** hold the actions view's height (`min-h` measured on open) while in the sub-view, and `enter-fade` the incoming view.
6. **The toast stack never spreads out.**
   - Older toasts peek 8 px at 95 % scale and stay unreadable, and their Undo stays out of reach, until the front one leaves.
   - **Fix:** spread them on hover or focus with Base UI's `data-expanded` and `--toast-offset-y` (Sonner behaviour).
7. **Zero-distance transitions under reduced motion.**
   - `press` (`scale: 1` against a resting `none`, theme.css:575-577) and the dots (`scale-(--motion-pop-from)` = 1) still start 140–200 ms `scale` transitions under reduced motion. Measured on the Bot pill, Done and the roster dots.
   - **Fix:** the same as `enter-pop`: under `prefers-reduced-motion: reduce`, drop `scale` from their `transition-property`.
8. **The drawer's drag feel needs a phone check** (Base UI 1.5 internals, `drawer/viewport/DrawerViewport.js:31-37`):
   - The sheet trails the finger by a constant ~20 px once a drag starts (finger 60 → sheet 40; 220 → 200).
   - A flick needs ≥ 0.5 px/ms (`FAST_SWIPE_VELOCITY`; Emil's bar is ~0.11): a 30 px flick at 1.25 px/ms didn't dismiss, a 60 px one did.
   - A settle-back starts at the curve's speed, not the finger's (CSS transitions don't hand over velocity).

   Nothing to change in `drawer.tsx` now. Raise it upstream if it feels slippery on hardware.
9. **Dialog backdrop blur on phones.** `theme.css:405-413` (`dialog-backdrop`) fades a full-screen `backdrop-filter: blur(4px)`, the most expensive fade we draw, and on phones alert dialogs dock there. **Fix:** `max-sm:` blur none, or keep the blur static and fade a solid scrim.
10. **`--composer-inset` lives on `<html>`** (`ChatView.tsx:123`). An inherited custom property on the root restyles the whole document on every composer resize: each wrapped line, the tray, the editing chip. **Fix:** write it to the toast viewport, the one element that reads it.
11. **T3's row FLIP** (`bot-ui/src/lib/Sidebar.motion.ts:3`, verbatim) glides on the CSS keyword `ease-out` (0, 0, 0.58, 1). Two swapping rows superimpose their text for about 4 frames, because only the selected row has an opaque background (`misc/sheet-glide.png`). Keep the copy verbatim; this is a note for the next T3 bump.

## Approved

- **Tokens** (theme.css:158-183, :244-253): strong curves; durations by role; travel and scale zeroed under reduced motion; a `linear()` spring that settles in 440 ms with a 1.046 peak.
- **⌘K**: no animation open or close, backdrop included. Measured at frame 0: opacity 1, scale 1, zero transitions; Escape gone in the same frame.
- **Theme switch**: one clean cut both ways (zero transitions measured) and `theme-color` synced. Dropping the crossfade was right for ⌘⇧L.
- **Keyboard panels and route changes**: ⌘\ on desktop is instant. The tablet drawer opened by keyboard is instant and Esc closes it at once, while a pointer opens it in 300 ms and closes it in 220 ms on `--ease-drawer`. ⌥↑/⌥↓ and phone home ↔ chat produced zero motion events.
- **First render, reload, cache**: zero row, card or tray entrances on load, reload, Bot switch or reopening a queued chat. History paging and reconnect are excluded in code (`rowMotion.ts:47`, `Feed.tsx:214-219`); neither could be exercised on the shared server.
- **Chat arrivals**:
  - The user bubble rises 8 px over 200 ms on `--ease-out`, other rows 4 px, and the pending row only fades.
  - Cards rise 8 px from 0.98 scale out of their top-start corner, which is correct in RTL too.
  - The spring check pops only on positive outcomes.
  - All of this is WAAPI on transform and opacity, with no re-render; reduced motion leaves opacity only (all measured).
- **Stop glyph**: a 2 px blur bridges the swap; Send comes back instantly; nothing plays on first render.
- **Jump pill**: a 150 ms delay, `enter-rise-lg`, an instant hide, and a smooth scroll only within 1.5 screens (measured: 290 px in about 300 ms); centred with auto margins, so it works in RTL.
- **Pending bob**: pauses off screen (measured paused, then running again) and is off under reduced motion; still the only endless loop on screen.
- **Spinners**: visibility-aware, `motion-safe`, linear.
- **Roster glide**: T3's FLIP verbatim, 150 ms, order held while the pointer is in the roster; no pulse on working rows; status lines that fill late fade once.
- **Sheets**:
  - Base UI drawer: rises from `translateY(100%)` in 420 ms and leaves in 280 ms on `--ease-drawer`.
  - It follows the finger 1:1 and damps over-drag (finger −120 px moved the sheet −9.8 px).
  - A flick or a drag past half dismisses; the dim tracks the drag progress; under reduced motion it crossfades in 200 ms and out in 150 ms (all measured).
- **Toasts**: transitions, not keyframes; 400 ms in and 200 ms out; the stack retargets; a swipe follows 1:1 and exits by the same edge; reduced motion fades only; timers pause.
- **Dialogs**: 200 ms in and 150 ms out on `--ease-out`, centred, with the backdrop fading opacity only. The copy's `transition: all` is neutralised.
- **Connected moment**:
  - A 1200 ms glow after a 300 ms hold, a 200 ms line fade and a 440 ms spring check, only on the row that landed.
  - Reduced motion keeps the glow and the fade but drops the scale (measured with the stubbed Executor).
  - It spends the delight budget on a rare moment, which is exactly where it belongs.
- **Press feedback**: `press` gives 0.97 over 140 ms on `--ease-out` to every raw tappable; T3 Buttons keep theirs.
- **Properties and `will-change`**: everything is transform and opacity except colour fades, the ≤ 2 px blur, T3's tooltip size morph and the 009 shadow. `will-change` appears only on the open drawer, T3's dialog, and running visible animations.
- **Mobile baseline (011)**: tap highlight, `touch-action`, control `user-select`, 16 px fields and overscroll containment (from code).

## Findings table

| Before | After | Why |
| --- | --- | --- |
| A card resolves, the transcript jumps +105/−155 px | Hold the content `min-height`, then a FLIP of `translateY(-Δ)` → 0 over 200 ms `--ease-out` | Preventing a jarring change on a tens-a-day action |
| `fresh > 4` counts revealed step lists | Count only non-`steps` rows toward the burst cap | The fold should reveal the same way every time |
| `bg-warning animate-pulse` | `bg-warning motion-safe:animate-status-pulse` (steps(6), 2 s) | No ungated loop that repaints every vsync |
| `animate-spin` (Readiness) | `motion-safe:animate-spin` | Reduced-motion policy: spinners stop |
| `scrollIntoView({ behavior: "smooth" })` | `behavior: reduce ? "auto" : "smooth"` | No travel under reduced motion |
| `press-hold` `:active` 480 ms `--ease-out` | 480 ms `linear` (`--duration-hold`) | The hold cue should track the timer; the release stays fast |
| Dot leaves over 200 ms | `transition-none` on idle | Exits faster than entrances (instant) |
| Streamed blocks re-fade on remount | `data-streaming` one commit after mount | No animation on first render or cache |
| `duration-150`, `duration-200`, `200ms`, `150ms` literals | `--duration-enter` / `-reveal` / `-color` / `-toast-exit` | One vocabulary |
| Tailwind default `cubic-bezier(0.4,0,0.2,1)` | `--default-transition-timing-function: var(--ease-out)` | No slow-start curve; one press feel |
| Toast enter/exit `translateY(100%+16px)` over the composer | `--toast-travel: var(--motion-rise-lg)` in chats | The path must not cross another surface |

## Measurements (390×844, 4× CPU, headless, software compositing)

| Window | rAF fps (avg) | p95 / p99 interval | Frames > 50 ms | Long tasks | From motion code |
| --- | --- | --- | --- | --- | --- |
| Streaming a `/slow` reply (10 s) | 56.6 | 16.8 / 50 ms | 5 | 85, 65, 57, 50, 57 ms: React render of the Enter send and of socket updates | none (rowMotion and Sidebar.motion never in a long frame; only `visibleAnimation` at ~0 ms) |
| Dragging the details sheet over a full details pane (5 s) | 59.4 | 16.8 / 16.8 ms | 1 | 84 ms Major GC | Base UI `handleNativeTouchMove` 8.7 ms over 60 moves (0.15 ms each); no React render per move |

Traces: `perf/trace-streaming.json`, `perf/trace-sheet-drag.json`. The DevTools "DroppedFrame" counts are not meaningful in headless software compositing, so the rAF intervals and long-animation-frame entries are the measure. A real GPU, a mid-range phone and a 120 Hz screen (for the bob's cost) are still unmeasured.

## Frame sequences (`~/opne-bots-dev/qa/motion-review/`)

- `chat/`
  - `sheet-arrival-long.png`: user bubble and pending row at the bottom of a long chat, 10 %.
  - `sheet-post.png`: draft Post → outcome line and pop.
  - `sheet-card-land.png`, `sheet-approval-allow.png`: a card landing, then Allow and the transcript jump.
  - `sheet-fold-small.png`: the fold, 10 %.
  - `sheet-theme-palette.png`: frame 0 of ⌘K open and close, and of the theme switch.
  - `jump-*.png`, `pill-*.png`, `bob-*.png`: the jump pill and the bob.
- `misc/sheet-glide.png`: roster glide, 10 %.
- `phone/`
  - `sheet-row-open.png`: row sheet rising, 10 %.
  - `sheet-details-open.png`: details sheet rising.
  - `sheet-drag.png`: the sheet under a finger, then the release.
  - `sheet-toast.png`, `toast-stack.png`: a stack of three.
  - `sheet-toast-swipe.png`: a swipe, crossing the composer.
- `connect/sheet-connect.png`: the Connected moment, 25 %.
- `queue/tray-*.png`: queue tray.
- `tablet/drawer-kbd-f0.png`: the tablet drawer opened by keyboard, frame 0.

## Needs a phone

- Touch `:active` (the pin hold cue and the press states): headless touch input never sets it.
- The drawer's drag feel and flick threshold (should-fix 8).
- iOS rubber-banding under sheets, and safe areas.
- The bob on a 120 Hz screen.

These are still open from MOBILE.md #15.

## Cleanup

- Deleted the Bots `mr-alpha`, `mr-bravo` and `mr-charlie`: their T3 projects, folders, connector state and BotState. They had no routines; the demo's routine chip is scripted.
- Revoked the 17 bot-web pairing sessions this review created; they were matched by a user-agent marker, and no other session was touched.
- Origin 5246 was forgotten after each run (`npm run t3 -- pair --forget-origin 5246` confirms it is gone).
- Stopped the Vite server on :5246 (by its process group).
- Never touched :3773/:3774 or `~/.t3`; no real-provider turns.
