# Motion wave 2: audit and plans (Grok-level smoothness)

> **2026-11-09:** These plans ran in UX wave 3, so a plan's `Status: TODO` below predates that.
> `../ux-wave3/motion-review.md` "WAVE-2 plans P1–P12: status on the integration tree" grades
> each one. P1 to P10 are done, P11 is done in code but partial in its choreography, and P12 is
> not done (the owner's call).

- **Skills**: `improve-animations` (procedure, AUDIT.md categories, PLAN-TEMPLATE.md), checked against `find-animation-opportunities`, `review-animations` STANDARDS.md, `choreograph`, `animation-performance`, `emil-design-eng`, `apple-design`, `remove-animations`, the UI and performance cheatsheets.
- **Commit**: `23bf84d` (0.6.0-alpha.13, "a Grok-simple shell"), 2026-11-07. The working tree had uncommitted edits by other agents in `DecisionDock.tsx`, `RoomDock.tsx`, `ChatView.tsx`, `AppShell.tsx`, `RosterSection.tsx`, `StarterOffer.tsx`, `PrimaryOffer.tsx` and others. **Every plan cites code by content. If the cited content isn't there, stop and report. Don't improvise.**
- **Read-only**: no app code changed and no message sent. Research Analyst's pending question was left unanswered. OpenBot was in use by another agent during the run.
- **Builds on**: `AUDIT.md`, `OPPORTUNITIES.md`, `REVIEW-1.md`, `REVIEW-2.md` and `PLANS/001–011` (all DONE). The vocabulary in `PLANS/README.md` is used unchanged, and **no new tokens are needed**. Settled decisions are respected, and the two places this wave reopens one are marked **(reopens)** with the reason.
- **Dependencies**: **none of the 12 plans needs a new dependency.** `vendor/t3code/pnpm-lock.yaml` has no `motion`, `framer-motion`, `vaul`, `sonner`, `@react-spring/*` or `gsap` (only `morphicons@1.7.1` and the RN-only `react-native-reanimated@4.7.1`). Base UI resolves to **1.9.0** (`vendor/t3code/node_modules/.pnpm/@base-ui+react@1.9.0_*`). Everything below is CSS transitions, `@starting-style`, Base UI data attributes or WAAPI.

## How it was measured

`scripts/qa/browser.mjs` was used with an init script that logs every `transitionrun`, every `animationstart` and every `Element.animate()` (target, property, computed duration and curve), plus a per-frame sampler of `getBoundingClientRect`, opacity and transform. Both are in `/tmp/wave2qa/logger.js`; copy it if you need it, and use the same runner pattern as `/tmp/wave2qa/run.sh`. Runs were at 1440×900 with `--fine-pointer`, and at 390×844 with touch. "Pointer click" means dispatched `pointerdown`/`mousedown`/`pointerup`/`mouseup`/`click` with `detail: 1`. Keyboard means `press` steps. Two runs simulated growth locally in the DOM: lines appended to the last reply, and a 220 px block prepended to the composer box. They show the scroll-follow mechanism without sending anything.

Measured facts the plans rely on:

| # | What | Measured |
| --- | --- | --- |
| M1 | Streaming growth while at the bottom (OpenBot, 6 lines appended 90 ms apart) | The last user bubble's top went 663 → 631 → 608 → 584 → 560 → 536 → 512 px: each line is a **one-frame jump** of 23–32 px, with no glide |
| M2 | Composer box grows by 220 px (what a docked card does), then shrinks | The transcript jumped **220 px up in one frame** (663 → 443), then **220 px down in one frame** when the block was removed |
| M3 | Opening a chat that has a waiting question (Research Analyst), by route click, direct load and phone tap | The dock card frame fades in over 150 ms and the question body slides 12 px from the right through a 2 px blur over 200 ms, **on every open**. On the phone the card's height also tweens over 200 ms about 350 ms after open |
| M4 | Settings by pointer (account popover → Settings) and by ⌘, | **Opens with zero transitions** either way (Base UI doesn't animate a dialog that mounts open), but **closes with a 150 ms fade/scale** from both the close button and Esc |
| M5 | Menus (chat-header ▾, roster row "…") vs the account popover and tooltips | Menu popups: `transition: all 0s`, **no motion**. Account popover and tooltips: opacity + scale 150 ms `--ease-out` from `--transform-origin` |
| M6 | Phone sheets (details, title menu, row actions) | In 420 ms and out 280 ms on `--ease-drawer`, backdrop tracking. **Correct, left alone** |
| M7 | ⌘K open/close, details column by ⌘\\, phone home ↔ chat | Zero motion. **Correct, left alone** |
| M8 | Worked-for fold by pointer | Steps drop 4 px over 150 ms (WAAPI) and the chevron turns over 150 ms. **Correct** |

## Prioritized table (leverage = felt impact ÷ effort)

Tokens: `--ease-out` = `cubic-bezier(0.23, 1, 0.32, 1)`, `--ease-drawer` = `cubic-bezier(0.32, 0.72, 0, 1)`. Durations: enter 200, exit 150, popover 180, color 150, press 140, toast 400 / toast-exit 200 (ms). Distances: `--motion-rise` 4px, `--motion-rise-lg` 8px, `--motion-press` 0.97; all zero or one under reduced motion.

| # | Sev | Surface | Today | Problem | Fix (property · duration · easing · origin · interruptible · reduced motion) | Plan |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | HIGH | Transcript while anchored: streaming growth, new rows, composer/dock/queue height | `scrollTo({top: scrollHeight, behavior: "auto"})` on every growth (M1, M2) | The text you are reading steps up by 23–32 px per line while a reply streams, and by 100–300 px when a card docks or leaves. This is the biggest felt difference from Grok | WAAPI `transform: translateY(Δ → 0)` on the feed content root · `--duration-enter` · `--ease-out` · n/a · **retargets from the presentation value** (one running animation, new Δ added to the current offset) · instant (no glide) | P1 |
| 2 | HIGH | The dock leaving (last card answered) | Leaving copy fades 150 ms **in flow**, then unmounts, then the transcript jumps | Two-step queue (fade, then a 150–300 px jump). Choreography: whatever leaves stops taking space at once | Leaving copy `position: absolute; inset-inline: 0; bottom: 100%` over the composer while it fades (`opacity` + `translate` `--motion-rise` · `--duration-exit` · `--ease-out`); the transcript glide (P1) runs **together** with the fade · interruptible (P1) · fade only | P2 |
| 3 | HIGH | Waiting cards when a chat opens (route change, 100+/day) | DockFrame, "Also waiting" line and banner stack `starting:opacity-0` ungated; the question body `starting:translate-x-3 blur-[2px]` ungated; the question height tween arms at mount (M3) | Motion on route change breaks the standing rule. A slide from the right reads as "the next question" when nothing changed | Gate DockFrame, DockAlsoWaiting and ComposerBannerStack with `in-data-[chat-ready]:`. Apply the step slide and the height transition only after the first step change (`touched`) | P3 |
| 4 | MED | Dock card → next card (answer 1 of N, "Show") | The old card vanishes in one frame; the new one fades 150 ms from 0; the buttons sit at `opacity: .4` (`disabled`) for `DOCK_SETTLE_MS` 400 ms, then snap to 1 | A dim-then-pop flash on every multi-card flow. The swap reads as a blink | Incoming card `opacity 0→1`, `translate 0 var(--motion-rise) → 0`, `filter blur(2px) → 0` · `--duration-enter` · `--ease-out` · n/a · CSS transition (retargets) · opacity only. The settle uses `inert` (no visual change) instead of `disabled` | P4 |
| 5 | MED | Route modals (Settings, Bot/Room settings, Usage) | Open: no motion. Close: 150 ms fade + 0.985 scale (M4) | It pops in, then fades out, and Esc (keyboard) animates. Grok's settings fade and scale in | Pointer open: `opacity 0→1` + `scale 0.985→1` · `--duration-enter` (theme.css rule already applies) · `--ease-out` · **center** (modal exempt) · transition. Phone (< 768): `opacity` + `translate 0 16px → 0`. ⌘, / palette open and Esc close: instant. Reduced motion: fade only (existing rule) | P5 |
| 6 | MED | Menus and selects (header ▾, row "…", More, context menus, Select) | No motion (M5); popovers 150 ms | Two families of anchored popups; menus snap in and out. Reopens OPPORTUNITIES Part 3 ("menus instant, T3 parity") for **pointer opens only**, per the Grok direction | `opacity 0→1` + `scale 0.98→1` · enter `--duration-popover`, exit `--duration-exit` (opacity + scale) · `--ease-out` · `transform-origin: var(--transform-origin)` (already set) · transition · `[data-instant]` (Base UI: keyboard click, Esc dismiss) → `transition: none`; reduced motion: opacity only. Popovers join the same timing. Combobox/autocomplete stay instant (they open while typing) | P6 |
| 7 | LOW-MED | Toasts (T3 copy) | `transition: transform .5s cubic-bezier(.22,1,.36,1), opacity .5s, height .15s`, in and out alike | Off the token scale (`--duration-toast*` are unused); the exit is as slow as the entrance | Enter `transform`/`opacity` `--duration-toast` · exit `--duration-toast-exit` · `--ease-out` · edge-anchored (as is) · transitions (Base UI writes `transition: none` while swiping) · opacity only | P7 |
| 8 | LOW-MED | Pending row label ("Thinking" → "Running a command" → progress) | The text swaps in one frame | The one live indicator teleports its words several times a run | Key the label span by its text: `opacity 0→1` + `filter blur(2px)→0` · `--duration-reveal` · `--ease-out` · in place · transition · opacity only; never the timer digits | P8 |
| 9 | LOW-MED | Composer Send (T3 copy `ComposerSendButton`) | `transition-all duration-150`, `hover:scale-105`, no `:active` scale | The most pressed control on a phone gives no press feedback. `transition: all` | `scale: var(--motion-press)` on `:active` · `--duration-press` · `--ease-out` · center · transition · colour only. List the exact properties | P9 |
| 10 | LOW | Find bar (⌘F) | `enter-rise`: rises 4 px from below over 200 ms | Keyboard-initiated motion, travelling the wrong way for a bar at the top | Pointer-opened (a search result): `enter-drop` (from above, `--duration-reveal`). ⌘F: none | P10 |
| 11 | LOW | Starter / primary offer row: Turn on, Not now | State swaps in one frame; Not now removes the row and the feed jumps | A rare, first-time "it's on" moment rendered flat | Turn on: the row content crossfades (`opacity` + `blur 2px` · `--duration-enter`) and a check `enter-pop` (`--ease-spring`). Not now: row `opacity → 0` over `--duration-exit`, then removal; the gap closes with the P1 glide | P11 |
| 12 | MED (owner call) | Streaming cadence | Text lands in whatever bursts the socket delivers (whole sentences at once, then nothing) | Grok, ChatGPT and Claude reveal at an even pace; bursts read as stutter even with P1. **(Reopens** OPPORTUNITIES Part 3 "typewriter" — this is not a caret or a typewriter, it evens out the arrival.) | Client-side reveal pacer for the live last block: characters shown at an adaptive rate, word boundaries, catch-up when > 1.5 s behind, done = full text at once · rAF writes text (no per-frame React state) · off under reduced motion | P12 |
| 13 | LOW | Chat header status dot, roster status lines on app load | 200 ms opacity/scale/colour fades 0.3–1.5 s after load | First-render motion (REVIEW-2 should-fix 1, same pattern) | Mark "ready" only once the first status has resolved, or animate only a change after the first value | — |
| 14 | LOW | `BatchApproval.tsx:211` answering spinner | `animate-spin` | Ignores reduced motion and visibility (plan 001 policy) | `motion-safe:visible-animate-spin` | — |
| 15 | LOW | `ContextWindowMeter.tsx:164` usage bar | `transition-[width] duration-500` | Animates layout; 500 ms is over budget | `scaleX` with `origin-left`, `--duration-enter`; or no motion (data) | — |
| 16 | LOW | Account popover first item | Focus ring painted on open by pointer (screenshot `b3`) | Not motion: Base UI focuses the first item; ring should be keyboard-only | Check `focus-visible` on the popover's items | — |

### Rejected and kept (the gate)

- **⌘K, ⌘B (sidebar ↔ rail; there is no pointer toggle), ⌘\\, ⌥↑/⌥↓**: keyboard. Measured zero motion; keep.
- **Desktop details column, by pointer**: today the content fades 150 ms and the chat re-wraps in one frame. A width or grid-template-columns tween re-lays-out the whole chat every frame (`animation-performance`: layout tier). Keep.
- **Phone home ↔ chat push**: still rejected (100+/day, no edge-swipe back in a PWA). Revisit only with a native shell or View Transitions plus a real swipe-back.
- **Phone sheets, tablet panel, toasts' swipe, the fold, row entrances, the jump pill, the bob, roster glide**: measured correct (M6, M8; REVIEW-2). Keep.
- **Dock height morph between cards**: rejected. Animating the composer box's height fires its ResizeObserver every frame, which sets `composerHeight` state in ChatView: a React render per frame. P1 smooths what that height change does to the transcript instead.
- **Hover reveals (row pin/"…", message toolbar)**: tens to hundreds a day; instant is right.

## Plans

Paths: `bot-ui/` = `packages/bot-ui/src/`, `chat/` = `apps/bot-web/src/features/chat/`. Run checks with `export PATH="$HOME/.nvm/versions/node/v26.12.1/bin:$PATH"`. Typecheck: `npm run typecheck`. Tests: `node scripts/ws.mjs test @open-bots/bot-web` and `node scripts/ws.mjs test @open-bots/bot-ui`. These are gentle (AGENTS.md rule 5); don't run T3's suites.

**Browser checks** (every plan): pair with `cd /Users/ihrishi/code/openbots && npm run --silent openbots -- pair --json | tail -1` (JSON, `link` field). Prepend `[{"initScript": <contents of the logger>}, {"goto": link}, {"sleep": 2500}]` to your steps. Run `OPEN_BOTS_CHROME="$HOME/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell" node scripts/qa/browser.mjs --steps <file> [--fine-pointer] [--width 390 --height 844]`. The logger defines `__motionTake()` (returns and clears the log), `__pclick(selector|element)` and `__sample(selector, ms)` (per-frame `[t, top, height, left, opacity, transform, scale, translate]`). **Never answer Research Analyst's question, and never send messages in the shared server's chats.** Use a scratch Bot on "Fake agent (no model)" for flows that need turns (`/script approval`, `/slow`), delete it afterwards, and count the pairing sessions you create.

### Execution order and conflicts

| Wave | Plans | Why |
| --- | --- | --- |
| A (serial) | P1 → P2 | P2's fade relies on P1's glide; both touch the feed/composer seam |
| A' (parallel with A) | P3 → P4 (serial: same lines in `DecisionDock.tsx`) | Waiting-card fixes |
| B (parallel) | P5, P6 + P7 (both `theme.css`: do P6 then P7, or one agent), P8, P9, P10 | No shared files except `theme.css` |
| C | P11, then P12 (owner sign-off first) | P11 uses P1's glide; P12 is the riskiest |

File map: `Feed.tsx` P1, P12 · `Composer.tsx` P2 (one class), P9 (one call site) · `DecisionDock.tsx` P2, P3, P4 · `RoomDock.tsx` P2, P4 · `bot-ui/chat/PendingUserInput.tsx` P3 · `bot-ui/chat/DockAlsoWaiting.tsx`, `ComposerBannerStack.tsx` P3 · `bot-ui/components/AppRouteModal.tsx` + new `bot-ui/lib/inputModality.ts` P5 · `bot-ui/styles/theme.css` P6, P7, P9 · `bot-ui/chat/FeedRows.tsx` P8 · `chat/find/FindBar.tsx`, `find/useChatFind.ts` P10 · `chat/StarterOffer.tsx`, `PrimaryOffer.tsx` P11 · `bot-ui/markdown/BotMarkdown.tsx` P12.

---

### P1 — The anchored transcript glides instead of jumping

- **Status**: TODO · **Commit**: 23bf84d · **Severity**: HIGH · **Category**: missed opportunity / interruptibility · **Scope**: 1 file (`chat/Feed.tsx`), about 40 lines

**Problem.** `chat/Feed.tsx`, `scrollToBottom`:

```ts
const scrollToBottom = useCallback((smooth: boolean) => {
  ...
  element.scrollTo({ top: element.scrollHeight, behavior: glide ? "smooth" : "auto" });
}, []);
```

It is called with `false` from three places, and each one jumps:
- the content ResizeObserver ("Streaming growth (same rows, taller content)");
- the `[props.bottomInset]` effect ("The floating composer grew or shrank");
- the `[lastKey, rows.length]` effect ("A new last row: follow it while anchored").

Measured: M1 (a 23–32 px step per streamed line) and M2 (220 px in one frame when the dock arrives or leaves). `release()` already glides with `root.animate([{transform: translateY(-delta)}, {transform: "translateY(0)"}], {duration: motion.enterMs, easing: motion.easeOut})`. Generalise it.

**Target.**
- Every scroll position change the feed makes **for you** while anchored becomes: set `scrollTop` instantly (layout is final at once), then animate the content root's `transform` from `translateY(scrollTopAfter − scrollTopBefore + currentOffset)` to `translateY(0)`.
- Timing: `--duration-enter` (200 ms) on `--ease-out`.
- Only one Animation runs. A new change cancels it after reading the live offset (`new DOMMatrixReadOnly(getComputedStyle(root).transform).m42`; `"none"` means 0), so a glide retargets and never restarts from zero.
- The glide is skipped in these cases:
  - under reduced motion;
  - when |start| < 0.5 px or > `clientHeight`;
  - while a send's smooth scroll runs (`following.current > performance.now()`);
  - while `hold.current !== null`;
  - before the first live commit (`known.current === null`: first render and route changes stay still);
  - for a `bottomInset` change of under 64 px while the composer's own input is focused (typing a new line never moves the transcript with motion; a card docking while you type does glide).

**Repo conventions.** Use `readRowMotion(root)` from `chat/rowMotion.ts` (`reduced`, `enterMs`, `easeOut`) for the token values. Never `parseFloat` a duration (`lib/cssTime.ts`). The exemplar is the existing `release()`.

**Steps.**
1. Beside the `hold` ref, add `const glideAnim = useRef<Animation | null>(null);` and a `glideBy` callback:

   ```ts
   // The content was drawn `offset` px lower (positive) or higher than where it now sits: glide it home.
   const glideBy = useCallback((offset: number) => {
     const root = content.current;
     const element = scroller.current;
     if (!root || !element || typeof root.animate !== "function") return;
     const motion = readRowMotion(root);
     if (motion.reduced) return;
     let current = 0;
     const running = glideAnim.current;
     if (running && running.playState === "running") {
       const transform = getComputedStyle(root).transform;
       current = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
       running.cancel();
     }
     const from = current + offset;
     if (Math.abs(from) < 0.5 || Math.abs(from) > element.clientHeight) return;
     glideAnim.current = root.animate([{ transform: `translateY(${from}px)` }, { transform: "translateY(0)" }], { duration: motion.enterMs, easing: motion.easeOut });
   }, []);
   ```

2. In `release()`, replace its `root.animate(...)` line with `glideBy(-delta);`. Keep the `delta <= 0 || delta > element.clientHeight` guard, and drop its own `motion` read.
3. Change `scrollToBottom` to `(smooth: boolean, glide = false)`. In the non-smooth branch, when `glide && following.current <= performance.now() && hold.current === null`: read `before = measured.current?.top ?? element.scrollTop` (the clamp on a shrink has already happened by the time a layout effect reads `scrollTop`; `measured` holds the previous commit's resting top), scroll with `behavior: "auto"`, then `glideBy(element.scrollTop - before)`.
4. Call sites:
   - In the ResizeObserver: `if (atBottom.current) scrollToBottom(false, known.current !== null);`.
   - In the `[lastKey, rows.length]` effect: `scrollToBottom(false, known.current !== null)`.
   - In the `[props.bottomInset]` effect: keep a `prevInset` ref and compute `delta = props.bottomInset - prevInset.current`, then `typing = document.activeElement?.closest('[data-testid="composer"]') != null && Math.abs(delta) < 64`, then `scrollToBottom(false, known.current !== null && !typing)`, and update the ref.
5. Unmount cleanup: `glideAnim.current?.cancel()` in the existing unmount effect.

**Boundaries.**
- Don't touch `rowMotion.ts`, the hold timings or the jump pill.
- No React state per frame; no rAF loops.
- Don't animate `scrollTop` (only the transform moves).
- Smooth scroll stays only for sends.

**Verification.**
- Mechanical: typecheck; `Feed.render.test.tsx` passes. If a test spies on `animate`, it may need the new call shape.
- Feel:
  1. Re-run the M1 step on a long chat:
     ```js
     new Promise(res=>{const f=document.querySelector('[data-testid=chat-feed]');const md=[...document.querySelectorAll('[data-testid=assistant-message] [data-testid=bot-markdown]')].at(-1);const probe=[...document.querySelectorAll('[data-testid=user-message]')].at(-1);const out=[];let i=0;const t0=performance.now();const add=setInterval(()=>{const p=document.createElement('p');p.textContent='line '+i++;md.appendChild(p);if(i>=6)clearInterval(add)},90);const tick=()=>{out.push([Math.round(performance.now()-t0),Math.round(probe.getBoundingClientRect().top)]);if(performance.now()-t0<900)requestAnimationFrame(tick);else res(JSON.stringify(out))};requestAnimationFrame(tick)})
     ```
     Expect no frame-to-frame move larger than ~45% of a line, and the probe settled within ~250 ms of the last line.
  2. Re-run M2 (prepend a `div` of `height:220px` to `document.querySelector('[data-testid=composer]').closest('.pointer-events-auto')`, remove it 400 ms later). Expect a glide both ways with the largest single-frame step < 80 px (at 60 fps with the strong ease-out the first frame covers about a third), and no `transitionrun` for any element other than the root.
  3. Add `{"playbackRate": 0.1}`: the glide must be continuous while lines keep arriving (it never snaps back and re-starts).
  4. With `{"reducedMotion": true}`: one-frame steps, as today.
  5. Typing a multi-line message in the composer: zero `waapi` entries on `chat-feed`'s child.
  6. Optional, with a scratch fake-agent Bot: `/slow` at 4× CPU (`{"cpuThrottle": 4}`) with a `trace`. Motion code under 2 ms in total, and no new long tasks.
- Done when: steps 1–5 hold on desktop and at 390×844.

---

### P2 — The leaving dock steps out of the layout at once

- **Status**: TODO · **Commit**: 23bf84d · **Severity**: HIGH · **Category**: choreography · **Depends on**: P1 · **Scope**: `chat/DecisionDock.tsx`, `chat/Composer.tsx` (one class), `chat/RoomDock.tsx`

**Problem.**
- In `DecisionDock.tsx`, when the last card goes, the component returns the leaving copy in flow:

  ```tsx
  <div aria-hidden="true" className="pointer-events-none relative" data-testid="decision-dock-leaving" inert style={{ ...dockExit, ...(reduce ? {} : { translate: "0 var(--motion-rise)" }) }}>
  ```

  It only unmounts after `readCssDuration("--duration-exit", 150)`. The composer box keeps the dock's height for those 150 ms; then the transcript moves. That's a queue: fade, then move.
- `RoomDock.tsx` has no exit at all (`if (decisions.length === 0) return null;`).

**Target.**
- The leaving copy is `position: absolute; inset-inline: 0; bottom: 100%`, relative to the dock frame (`DOCK_FRAME` in `Composer.tsx`), so the composer box shrinks in the same commit.
- P1 glides the transcript down while the copy fades and drops `--motion-rise` over `--duration-exit` on `--ease-out`. Both start together.
- Reduced motion: fade only, and P1 makes the move instant.
- RoomDock gets the same exit.

**Steps.**
1. In `Composer.tsx`, prefix `DOCK_FRAME` with `relative ` (`"relative flex flex-col [--chat-composer-drawer-inset:..."`).
2. In `DecisionDock.tsx`, change the leaving wrapper's class to `pointer-events-none absolute inset-x-0 bottom-full`. Keep `inert`, `aria-hidden`, `data-testid` and `dockExit`.
3. In `RoomDock.tsx`, copy DecisionDock's exit pattern: the `lastBody` ref, the `present` flag, the layout effect with the `--duration-exit` timer, and the leaving wrapper from step 2 with the same `dockExit` style. Extract the shared bits as an exported `useDockExit(body, present)` hook in `DecisionDock.tsx` if that is cleaner; both files use it.

**Boundaries.** No change to the dock's entrance, card swap (P4) or settle logic.

**Verification.**
- Mechanical: typecheck, and the bot-web tests for DecisionDock and RoomDock.
- Feel (a scratch fake-agent Bot, `/script approval`, scroll a long chat to the bottom first):
  - Allow the card. `__sample('[data-testid=decision-dock-leaving]', 300)` shows it fading in place, its top unchanged.
  - The last user bubble's top glides down starting in the same frame (sample it too). It does not wait 150 ms.
  - At `playbackRate` 0.1, the fade and the glide overlap as one gesture.
  - Reduced motion: the copy fades; the transcript moves in one frame.

---

### P3 — Waiting cards don't replay their entrance when a chat opens

- **Status**: TODO · **Commit**: 23bf84d · **Severity**: HIGH · **Category**: purpose & frequency · **Scope**: `chat/DecisionDock.tsx`, `bot-ui/chat/DockAlsoWaiting.tsx`, `bot-ui/chat/ComposerBannerStack.tsx`, `bot-ui/chat/PendingUserInput.tsx`

**Problem (M3).** Every open of a chat with a waiting card runs:
- `DecisionDock.tsx` `DockFrame`: `<div className="relative z-10 transition-opacity duration-150 ease-out starting:opacity-0" key={props.cardKey}>`, a 150 ms fade.
- `DockAlsoWaiting.tsx` `lineClassName`: `"transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none"`.
- `ComposerBannerStack.tsx`: `className="transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none"`.
- `PendingUserInput.tsx` `ComposerBanner.Body`: `"transition-[opacity,translate,filter] duration-(--duration-enter) ease-(--ease-out)"`, `direction === 1 ? "starting:translate-x-3" : "starting:-translate-x-3"`, `"starting:opacity-0 starting:blur-[2px] ..."`. A 12 px slide from the right on open.
- `PendingUserInput.tsx` height wrapper: `"overflow-hidden transition-[height] duration-(--duration-enter) ease-(--ease-out) motion-reduce:transition-none"`. It tweens after a late re-measure (phone: 350 ms after open).

The dock's own `in-data-[chat-ready]:enter-rise` is correctly gated. That is the convention to follow (ChatView sets `data-chat-ready` one commit after the chat loads).

**Target.**
- On open, all of the above just appear.
- Inside an open chat they keep their current motion: a new card fades in, "Also waiting" appears, the question steps slide.
- The question's step slide and height follow apply only once you have moved between steps.

**Steps.**
1. `DockFrame`: replace `starting:opacity-0` with `in-data-[chat-ready]:starting:opacity-0`. P4 later replaces this whole class.
2. `DockAlsoWaiting.tsx`: replace `starting:opacity-0` with `in-data-[chat-ready]:starting:opacity-0`.
3. `ComposerBannerStack.tsx`: the same replacement.
4. `PendingUserInput.tsx`: `go()` already calls `setTouched(true)`. Use `touched` as the gate:
   - Body: wrap the three motion strings in `touched && cn(...)`. Without `touched`, no transition and no starting styles.
   - Height wrapper: `touched ? "overflow-hidden transition-[height] duration-(--duration-enter) ease-(--ease-out) motion-reduce:transition-none" : "overflow-hidden"`.
5. Check that the room chat page renders `data-chat-ready` on an ancestor (`grep -n "data-chat-ready" apps/bot-web/src/features/chat/RoomChatPage.tsx`). If it doesn't, the dock lines there simply never fade. That's acceptable; note it in the PR.

**Boundaries.** Don't change durations or values (P4 does). Don't touch the picked-radio `enter-pop`.

**Verification.**
- Mechanical: typecheck; `PendingUserInput.render.test.tsx` and the FeedRows tests pass.
- Browser: desktop and phone. Click (or tap) `a[href="/bots/research-analyst"]` from another chat, then `__motionTake()`. Expect **no** entries for `div.min-w-0.ps-8…` (filter/opacity/translate), for `div.relative.z-10…` (opacity), or for a `height` transition in the next 800 ms. Do **not** click options.
- With a scratch fake-agent Bot running a multi-question script: Next or Back still slides 12 px through the blur, and the height still follows.

---

### P4 — A card swap rises in, and the settle guard doesn't dim the buttons

- **Status**: TODO · **Commit**: 23bf84d · **Severity**: MEDIUM · **Category**: cohesion / feedback · **Depends on**: P3 · **Scope**: `chat/DecisionDock.tsx`, `chat/RoomDock.tsx`, their tests

**Problem.**
- The new front card fades from 0 over 150 ms with no travel; the old one vanished the frame before.
- The `<fieldset ... data-settling={...} disabled={...}>` (DecisionDock, both the batch and the row versions; RoomDock) puts `ChatCardButton`'s `disabled:opacity-40` on the buttons for `DOCK_SETTLE_MS` (400 ms). The buttons sit dim, then snap to full: a flash on every multi-card flow.

**Target.**
- The incoming card (DockFrame's keyed div): `opacity 0→1`, `translate: 0 var(--motion-rise) → 0`, `filter: blur(2px) → none`, all `--duration-enter` on `--ease-out`, gated `in-data-[chat-ready]:`.
- Reduced motion: opacity only. The existing `styles/index.css` rule forces `transition-property: opacity` inside `[data-testid=decision-dock]`.
- The settle guard stays (no tap or key reaches the new card for 400 ms) but is invisible: `inert` instead of `disabled`.

**Steps.**
1. Change DockFrame's keyed div class to:

   ```
   relative z-10 transition-[opacity,translate,filter] duration-(--duration-enter) ease-(--ease-out) in-data-[chat-ready]:starting:opacity-0 in-data-[chat-ready]:starting:translate-y-(--motion-rise) in-data-[chat-ready]:starting:blur-[2px] motion-reduce:transition-opacity
   ```

2. On each settle `fieldset` (two in DecisionDock, one in RoomDock): replace `disabled={X}` with `inert={X}`. React 19 takes a boolean. Keep `data-settling`.
3. `grep -rn "data-settling\|settling" apps/bot-web/src --include='*.test.*'` and update assertions from `disabled` to `inert` (`toHaveAttribute("inert")`).

**Boundaries.** No height animation on the dock (see the rejected list). Don't change `DOCK_SETTLE_MS`.

**Verification.**
- Scratch Bot, three approvals (`/script approval` three times, or a batch).
- Allow the first. In `__sample` of the Allow button (`[data-row-key] button`) over 500 ms, opacity never sits at 0.4.
- The card's top travels 4 → 0 px over ~200 ms.
- A second tap within 400 ms does nothing (the run log shows one answer).
- Reduced motion: fade only.

---

### P5 — Route modals open with motion from a pointer and instantly from the keyboard

- **Status**: DONE (adapted: the modal always mounts closed and opens before paint; `<html data-modality>` from `bot-ui/lib/inputModality.ts`, read by a theme.css rule, makes ⌘,, Enter in ⌘K, Esc and a page load instant, so no Esc state in the modal) · **Commit**: 23bf84d · **Severity**: MEDIUM · **Category**: easing / frequency / asymmetry · **Scope**: new `bot-ui/lib/inputModality.ts`, `bot-ui/components/AppRouteModal.tsx`, `bot-ui/sync-manifest.json` (its note)

**Problem (M4).** `AppRouteModal` mounts its `DialogPrimitive.Root` with `useState(true)`. Base UI 1.9's `useTransitionStatus` doesn't animate a popup that mounts open (`animateInitialOpen` isn't exposed on Dialog). So the 80rem modal pops in with its dim backdrop, then fades out on close, including on Esc.

The popup class is `transition-[opacity,scale] duration-150 ease-out ... data-starting-style:opacity-0 ... motion-safe:data-starting-style:scale-[0.985]`. `theme.css` (unlayered) sets the dialog-popup duration to `--duration-enter` and its ending to `--duration-exit`.

**Target.**
- Opened by a pointer: mount closed and open in a layout effect, so Base UI runs `data-starting-style`. Desktop: opacity + scale 0.985 → 1, 200 ms in / 150 ms out, `--ease-out`, centred.
- Phone (< 768 px, full screen): opacity + `translate: 0 16px → 0` (T3's phone dialog rise), same timings.
- Opened by the keyboard (⌘,, Enter in ⌘K): mounted open, so instant.
- Closed by Esc: instant.
- Reduced motion: the existing theme.css rule zeroes scale and translate, so it fades.

**Steps.**
1. Create `packages/bot-ui/src/lib/inputModality.ts`:

   ```ts
   /** The last input was a key (true) or a pointer (false): keyboard-initiated surfaces open without motion. */
   let keyboard = false;
   if (typeof window !== "undefined") {
     window.addEventListener("keydown", () => { keyboard = true; }, true);
     window.addEventListener("pointerdown", () => { keyboard = false; }, true);
   }
   export function lastInputWasKeyboard(): boolean {
     return keyboard;
   }
   ```

2. In `AppRouteModal.tsx`:

   ```ts
   const [instantOpen] = useState(lastInputWasKeyboard);
   const [open, setOpen] = useState(instantOpen);
   const [instantClose, setInstantClose] = useState(false);
   useLayoutEffect(() => {
     if (!instantOpen) setOpen(true);
     // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);
   ```

   Then:
   - In `onOpenChange`, just before `if (!nextOpen) setOpen(false);`, add `if (!nextOpen && details.reason === "escape-key") setInstantClose(true);`.
   - Pass `style={instantClose ? { transition: "none" } : undefined}` to the Popup, and the same to `<DialogBackdrop />`. If `DialogBackdrop` doesn't take `style`, add `data-instant` and an unlayered theme.css rule `[data-slot="dialog-backdrop"][data-instant] { transition: none; }`. Inline or unlayered is required: theme.css's unlayered dialog rules beat a utility.
   - Popup class: change `transition-[opacity,scale]` to `transition-[opacity,scale,translate]` and append `max-md:motion-safe:data-starting-style:scale-100 max-md:motion-safe:data-ending-style:scale-100 max-md:motion-safe:data-starting-style:translate-y-4 max-md:motion-safe:data-ending-style:translate-y-4`.
3. Update the file's header comment and its `sync-manifest.json` note: "animates a pointer-initiated open (Base UI doesn't animate a mount-open dialog); keyboard open and Esc close are instant".

**Boundaries.**
- Don't change `onOpenChangeComplete`, the Esc forwarding (`layerAbove`) or focus.
- `initialFocus` must still land on the popup.

**Verification.**
- Mechanical: typecheck; `AppRouteModal.render.test.tsx` passes. If a test expects the modal in the first render, it now arrives after a layout effect; wrap the assertion in `act`.
- Browser, desktop with `--fine-pointer`:
  - `__pclick('[data-testid=account-button]')`, then click the "Settings" item. `__motionTake()` shows `dialog-popup` opacity and scale **and** `dialog-backdrop` opacity at 0.2s `cubic-bezier(0.23, 1, 0.32, 1)`. `location.pathname === "/settings"` after 600 ms (it didn't close itself).
  - `{"press": ",", "modifiers": ["Meta"]}` from a chat: zero transitions on open.
  - `{"press": "Escape"}`: zero transitions.
  - `app-modal-close` by pointer: 0.15 s exit.
- Phone 390×844: the popup's `translate` runs 16px → 0.
- Reduced motion: opacity only.

---

### P6 — One anchored-popup family: menus and selects animate from their trigger

- **Status**: DONE (plus the same `data-modality` rule: a keyboard open or close of a select, menu or popover is instant too) · **Commit**: 23bf84d · **Severity**: MEDIUM · **Category**: cohesion · **(reopens)** OPPORTUNITIES Part 3 "Menus… instant (T3 parity)" for pointer opens; the keyboard stays instant · **Scope**: `bot-ui/styles/theme.css` only (the copies stay verbatim)

**Problem (M5).**
- `menu.tsx` `MenuPrimitive.Popup` (`data-slot="menu-popup"`, `origin-(--transform-origin)`) and `select.tsx` (`data-slot="select-popup"`) have no transition.
- `popover.tsx` (`data-slot="popover-popup"`) animates opacity and scale-98 at the 150 ms default.
- Base UI 1.9 sets `data-instant` on menu popups opened by a keyboard click (`instantType: 'click'`) or closed by Esc (`'dismiss'`).

**Target (append to the end of theme.css, after the dialog rules, unlayered like them).**

```css
/* Anchored popups (WAVE-2 P6): menus and selects join the popovers, opened from their trigger.
   In --duration-popover, out --duration-exit, both --ease-out, from 98%. A keyboard open or an
   Esc close is instant (Base UI's [data-instant]). Combobox and autocomplete open while typing:
   left instant. Reduced motion: opacity only. */
[data-slot="menu-popup"],
[data-slot="select-popup"] {
  transition-property: opacity, scale;
  transition-duration: var(--duration-popover);
  transition-timing-function: var(--ease-out);
}
[data-slot="popover-popup"] {
  transition-duration: var(--duration-popover);
  transition-timing-function: var(--ease-out);
}
:is([data-slot="menu-popup"], [data-slot="select-popup"]):is([data-starting-style], [data-ending-style]) {
  opacity: 0;
  scale: 0.98;
}
:is([data-slot="menu-popup"], [data-slot="select-popup"], [data-slot="popover-popup"])[data-ending-style] {
  transition-duration: var(--duration-exit);
}
:is([data-slot="menu-popup"], [data-slot="select-popup"], [data-slot="popover-popup"])[data-instant] {
  transition: none;
}
@media (prefers-reduced-motion: reduce) {
  :is([data-slot="menu-popup"], [data-slot="select-popup"], [data-slot="popover-popup"]):is([data-starting-style], [data-ending-style]) {
    scale: 1;
  }
}
```

**Steps.**
1. Append the block above.
2. Check that context menus render `MenuPopup` (`context-menu.tsx` says it shares `menu.tsx`'s popup), so they inherit the rule.
3. Check that the variant `popover-popup` with `variant="panel"` (the details panel popover) still looks right. If its width/height morph lost its timing, add `transition-property: opacity, scale, width, height` to the popover rule.

**Boundaries.** Don't edit the copied `menu.tsx`, `select.tsx` or `popover.tsx`. Tooltips and the ⌘K dialog are untouched.

**Verification.**
- `--fine-pointer`, desktop:
  - `__pclick('[data-testid=chat-header-name]')`: `__motionTake()` shows `menu-popup` opacity and scale at 0.18s; `getComputedStyle(popup).transformOrigin` is near the trigger (≈ `0px -4px`).
  - Esc: zero transitions.
  - Focus the trigger and `{"press": "Enter"}`: zero transitions (`data-instant="click"`).
  - Row `[data-testid=row-more]` by pointer: animates from `-6px 0px`.
- At `playbackRate` 0.1 it grows from the trigger, not the centre.
- Reduced motion: opacity only.

---

### P7 — Toasts on the toast tokens, leaving faster than they come

- **Status**: DONE · **Commit**: 23bf84d · **Severity**: LOW-MED · **Category**: easing & duration / tokens · **Depends on**: P6 if run by the same agent (same file) · **Scope**: `bot-ui/styles/theme.css`

**Problem.** `bot-ui/components/toast.tsx` (T3 copy) `Toast.Root`: `[transition:transform_.5s_cubic-bezier(.22,1,.36,1),opacity_.5s,height_.15s]` for enter, exit and stack reflow alike. `--duration-toast` (400ms) and `--duration-toast-exit` (200ms) are unused.

**Target (append to theme.css).**

```css
/* Toasts (T3 copy; WAVE-2 P7): in and restacking on --duration-toast, out on --duration-toast-exit,
   --ease-out. Base UI writes transition: none inline while a toast is swiped. Reduced motion: they
   fade in place (no travel); leaving is then instant. */
[data-slot="toast-viewport"] > [data-position] {
  transition-property: transform, opacity, height;
  transition-duration: var(--duration-toast), var(--duration-toast), var(--duration-color);
  transition-timing-function: var(--ease-out);
}
[data-slot="toast-viewport"] > [data-position][data-ending-style] {
  transition-duration: var(--duration-toast-exit), var(--duration-toast-exit), var(--duration-color);
}
@media (prefers-reduced-motion: reduce) {
  [data-slot="toast-viewport"] > [data-position] {
    transition-property: opacity;
    transition-duration: var(--duration-enter);
  }
}
```

**Steps.** Append the block. No component edits.

**Verification.**
- In a dev page eval: `import("/src/lib/toast.ts").then(m => m.toast({ title: "Test", type: "info" }))` (Vite serves the same module instance).
- `__motionTake()` shows the root's transform and opacity at 0.4s `cubic-bezier(0.23, 1, 0.32, 1)`.
- Dismiss through `[data-slot=toast-close]` with `__pclick`: 0.2s.
- Two toasts: the restack runs at 0.4s.
- `{"touch": true}` and a swipe (Input.dispatchTouchEvent, if you script it): the toast follows 1:1 (inline `transition: none`).

---

### P8 — The working label crossfades when it changes

- **Status**: TODO · **Commit**: 23bf84d · **Severity**: LOW-MED · **Category**: missed opportunity · **Scope**: `bot-ui/chat/FeedRows.tsx` (`PendingRow`)

**Problem.** `PendingRow`'s `content` renders `<span>{props.label}</span>`. Label changes ("Thinking", "Running a command", "Searching the web"…) swap in one frame.

**Target.**
- The label span is keyed by its text, so each new label is a new element.
- `opacity 0→1` and `filter blur(2px) → none` over `--duration-reveal` (150 ms) on `--ease-out`, in place (no travel), only after the chat is ready.
- The timer `<time>` and `progress` never animate.
- Reduced motion: opacity only.

**Steps.** Replace `<span>{props.label}</span>` with:

```tsx
<span className="inline-block transition-[opacity,filter] duration-(--duration-reveal) ease-(--ease-out) in-data-[chat-ready]:starting:opacity-0 in-data-[chat-ready]:motion-safe:starting:blur-[2px]" key={props.label}>{props.label}</span>
```

**Boundaries.** One element animates. No shimmer or loop: the bob is the only loop allowed (PLANS/README performance budget 3).

**Verification.**
- Scratch fake-agent Bot, `/script demo` (several steps). `__motionTake()` shows one opacity/filter `transitionrun` per label change at 0.15s, and none for `time`.
- Opening a chat whose run is already working: none.

---

### P9 — Send presses like every other button

- **Status**: DONE by the composer pill (no change here: `cn` merges its `transition-[opacity,scale]` over the copy's `transition-all`, and it already has `active:scale-(--motion-press)`) · **Commit**: 23bf84d · **Severity**: LOW-MED · **Category**: physicality / performance · **Scope**: `bot-ui/styles/theme.css` (the copy `ComposerPrimaryActions.tsx` stays verbatim)

**Problem.** `ComposerSendButton`: `transition-all duration-150 ... hover:scale-105 ... active:inset-shadow-control-pressed active:shadow-none`. There is no `:active` scale (T3's `Button` has `[&:active]:scale-[0.97]`, the Stop button has our `press`), and `transition: all` is used.

**Target.** `:active` scale `var(--motion-press)` over `--duration-press` on `--ease-out`. Listed properties only: `scale, background-color, color, box-shadow`. The hover scale stays, gated by Tailwind 4's `hover:` media query (which already gates on `(hover: hover)`), but pressing wins.

**Steps.**
1. Mark the button: in `chat/Composer.tsx`, at the `<ComposerSendButton` call (≈ line 682, `data-testid="composer-send"`), add `data-press=""`.
2. Append to theme.css:

   ```css
   /* The composer's Send (T3 copy, WAVE-2 P9): a press like every other button, no transition: all. */
   [data-press][data-testid="composer-send"] {
     transition-property: scale, background-color, color, box-shadow;
     transition-duration: var(--duration-press), var(--duration-color), var(--duration-color), var(--duration-color);
     transition-timing-function: var(--ease-out);
   }
   [data-press][data-testid="composer-send"]:active:not(:disabled) {
     scale: var(--motion-press);
   }
   ```

**Verification.**
- `{"touch": true}` at 390×844, type text in the composer, then `{"tap": "[data-testid=composer-send]", "holdMs": 120}` **in a scratch Bot only**. The log shows `scale` at 0.14s.
- Reduced motion: no `scale` transition (the press token is 1).

---

### P10 — Find stays still from ⌘F and drops in from above from a search result

- **Status**: DONE (adapted: `enter-drop` plus `data-pointer-motion`, so the theme.css modality rule keeps ⌘F still; `useChatFind.ts` unchanged) · **Commit**: 23bf84d · **Severity**: LOW · **Category**: frequency / origin · **Scope**: `chat/find/FindBar.tsx`, `chat/find/useChatFind.ts`

**Problem.** `FindBar.tsx`: `"absolute z-20 flex items-center gap-1 rounded-xl bg-surface shadow-float enter-rise"`. It rises 4 px from below on every open, including ⌘F, though it sits at the top.

**Target.** ⌘F: no motion. Opened from a search result (pointer): `enter-drop` (`--duration-reveal`, from 4 px above).

**Steps.**
1. In `useChatFind.ts`, where the request is taken (`takeChatFind(request); setOpen(true);`), also record `setAnimated(!lastInputWasKeyboard())` (import from `@open-bots/bot-ui/lib/inputModality`, created in P5; if P5 hasn't landed, create the file as P5 step 1 describes). Expose `animated` on the returned object.
2. In `FindBar.tsx`, replace `enter-rise` with `find.animated && "enter-drop"` inside the `cn(...)`.

**Verification.**
- ⌘F in a chat: zero transitions.
- A sidebar search result that opens a chat with a query: the bar's `translate` runs `0 -4px → 0` at 0.15s.

---

### P11 — Turn on lands; Not now leaves

- **Status**: TODO · **Commit**: 23bf84d · **Severity**: LOW · **Category**: missed opportunity (rare, first-time; delight budget) · **Depends on**: P1 · **Scope**: `chat/StarterOffer.tsx` (and `PrimaryOffer.tsx` if it has the same Not now/Turn on pair)

**Problem.**
- `StarterOffer.tsx`'s row (`data-testid="starter-offer"`, `data-state={context.on ? "on" : "offered"}`) swaps its content in one frame when it turns on.
- Not now (`context.notNow`) removes it in one frame.

**Target.**
- Turn on: the inner row (the `rounded-2xl border` div) is keyed by `data-state`, so the "on" content enters with `transition-[opacity,filter] duration-(--duration-enter) ease-(--ease-out) starting:opacity-0 motion-safe:starting:blur-[2px]`. The "on" check icon gets `enter-pop`.
- Not now: the row gets a `leaving` state that applies `opacity-0 transition-opacity duration-(--duration-exit) ease-(--ease-out)` and calls `context.notNow()` after `readCssDuration("--duration-exit", 150)`. P1 glides the gap closed.
- Reduced motion: opacity only, and no pop (the tokens handle it).

**Steps.**
1. Add the key and classes as above.
2. Add a `leaving` state guarding the Not now click: no double call, and the buttons are disabled while leaving.

**Verification.** Scratch template Bot with a starter offer:
- Turn on shows one opacity/filter run and one `enter-pop` (spring 0.44s).
- Not now fades over 0.15s, then the row is gone; the content below glides (P1).
- Never on Research Analyst (its offer is the owner's to answer).

---

### P12 — Even out the streaming reveal (owner call)

- **Status**: TODO (needs the owner's yes) · **Commit**: 23bf84d · **Severity**: MEDIUM · **Category**: missed opportunity · **(reopens)** OPPORTUNITIES Part 3 "Streaming tokens (typewriter, caret)": no caret, no per-character typing look. It only smooths uneven arrival · **Scope**: new `chat/streamPacer.ts`, `bot-ui/markdown/BotMarkdown.tsx` (one optional prop), the live reply's call site in `chat/MessageRows.tsx` or `Feed.tsx`

**Problem.** A live reply renders whatever text has arrived. Socket batches land as bursts (a sentence, then a pause). T3's block fade (`BotMarkdown.tsx`, `duration-600` on `[data-streaming]>*` `starting:opacity-0`) smooths only new blocks. The last block grows in jumps, which reads as stutter next to Grok's even reveal.

**Target.**
- A `useStreamPacer(text, streaming)` hook returns `shown`, a prefix of `text` that advances on `requestAnimationFrame`.
- Rate: `max(40, backlog / 0.6 s)` characters per second, always ending on a word boundary.
- If the backlog exceeds 1.5 s of text, it jumps to `text.length − 0.3 s` worth.
- When `streaming` turns false, `shown = text` at once.
- It renders through `BotMarkdown`'s existing incremental parse, so React renders at most once per frame, only while behind.
- Off under reduced motion (`shown = text`), when the tab is hidden, and for replies that mount already finished (history).
- No caret, no per-word spans.

**Steps.**
1. Write `streamPacer.ts`:
   - Refs for `shownLength`, `lastFrame` and the `text`.
   - One rAF loop that runs only while `shownLength < text.length && streaming`.
   - Each frame: compute the step from the backlog, snap forward to the next whitespace, and call `setShown` once.
   - Cancel the loop on unmount and on `streaming=false`.
2. Unit-test the rate, the snap and the catch-up as pure functions (`nextLength(backlog, dtMs)`), so the hook stays thin.
3. Use it only for the one live assistant row (where `streaming` is passed to `BotMarkdown`).
4. Measure before shipping: `/slow` in a scratch Bot at 4× CPU with a `trace`. Rendering must stay under the REVIEW-2 baseline (≤ 10 frames over 50 ms in 9 s). If it doesn't, stop: the cost is React re-parsing the last block per frame, and the plan needs a cheaper text sink.

**Boundaries.** No change to T3's block fade or to the Markdown parser.

**Verification.**
- Scratch Bot `/slow`: the per-frame sampler of the reply's height shows growth in small steps every frame or two, instead of 20–60 px jumps every few hundred ms. Combined with P1 the transcript moves continuously.
- Reduced motion: identical to today.
- Opening a finished chat: no pacing.

---

## Sessions created by this audit

This audit minted 9 pairing links. The first failed before redeeming, so **8 headless sessions were redeemed**, between epoch 1794121390 and 1794122059 (about 7 minutes; runs `s1, a, b, c, d, e, f, g`). They were **not signed out**: telling them apart from other agents' sessions in the same window would mean guessing. The owner (or an agent with the session list) can revoke them by that window. No origin was added (port 5174 was already allowed). No Bot, message or routine was created.
