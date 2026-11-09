# Motion review: every motion in OpenBots against Emil Kowalski's bar (UX wave 3)

- **Auditor**: `motionreview`. Read-only on app code. Nothing in any worktree was edited.
- **Tree**: the integration tree `.claude/worktrees/ux-improvement` (HEAD `23bf84d` plus its uncommitted wave work), served by its Vite dev build at http://127.0.0.1:5180.
- **Bar**: `review-animations` (+ STANDARDS.md), `improve-animations` (AUDIT.md categories, PLAN-TEMPLATE.md), `choreograph`, `animation-performance`, `remove-animations`, `find-animation-opportunities`, and our own `docs/design/grok-motion-reference.md` §2 and §6.
- **Tools you can rerun**: `/tmp/openbots-ux/motionreview/static.mjs` (static sweep), `logger.js` (init script: every `transitionrun`, `animationstart` and `Element.animate()` with the computed duration, curve and `transform-origin`, plus `layout-shift` and `longtask` observers, per named segment), `run.sh` + `inner.sh` (mints the pairing link inside the heavy slot, then drives `scripts/qa/browser.mjs`), `trace.py` (what the long tasks were), the step files `d1…d7.json`, `p1.json`, `p2.json`, and their raw output in `out/`. Screenshots: `/tmp/openbots-ux/shots/motionreview/`.

## How it was measured

- Desktop 1440×900 with `--fine-pointer`; tablet 1024×768; phone 390×844 with touch emulation and `tap` steps.
- "Pointer click" is a dispatched `pointerdown`/`mousedown`/`pointerup`/`mouseup`/`click` (`__pclick`), which also sets `<html data-modality="pointer">`. Keyboard is a real `press` step.
- Per-frame samplers (`__sample`, and inline probes) record `getBoundingClientRect`, opacity and transform on every animation frame, so a one-frame jump shows as one large step.
- Traces: DevTools traces around the panel toggle, Settings open, the streamed reply and a question step, read with `trace.py`.
- **Caveats that bound every number.** This is Vite's dev build of React (slower than production), on a machine shared with about 15 other agents (heavy-slot limiter at 4). Long-task numbers are therefore upper bounds. Other agents were sending to Level Check during my runs, so some segments contain their rows arriving; I only attribute an event to my action when its timing and target match. Compositor smoothness (transform and opacity) cannot be read from a main-thread sampler; where it matters I say so.
- Messages I sent: Level Check only (`/slow …`, `/approve send it`, `/approve save the notes`, `/script question`, one plain echo; the question was then answered with Lisbon and "none"). The scripted question card I opened in Level Check was answered and is gone. Research Analyst's card was looked at, never touched. No Bot, routine or setting was changed.

## Verdict

**Block** (review-animations' rule: motion on a keyboard action, and a visible jump on the most frequent action). Most of the motion system is now right: P1–P10 hold on the running app, the tokens match Emil's and Grok's curves, overlays grow from their triggers, the keyboard opens nothing with motion, and nothing animates a layout property on a hot path except the dock's question card. What still breaks the Grok bar is not easing or duration. It is **things that jump** (F1 your message, F3 the sidebar on load, F4 the chat column, F8 the end of a turn, F14 the phone sheet) and **two keyboard paths that still move** (F2 the slash menu and the transcript behind it, F11 the star in ⌘K). Fix F1–F4 and the app stops jumping where people look.

By tier:

1. **Feel-breaking**: F1, F2, F3.
2. **Missed simplifications** (delete): F2 (menu entrance), F6 (height tween), F9 (double entrance), F10, F11, F13 (first-value pops), F20 (tab fade).
3. **Performance**: F6 (per-frame layout → ResizeObserver → React → WAAPI restart), F15 (`width` 500 ms).
4. **Interruptibility and timing**: F7 (exit waits for the server), F8 (reversal), F17 (queue).
5. **Origin, physicality, cohesion**: F4, F12 (600 ms on a weak curve), F16, F18.
6. **Accessibility**: F19 (reduced motion is visually right, but runs zero-distance transitions). Hover motion is gated (`pointer-fine:` on the toolbar; Tailwind 4 `hover:` is `(hover: hover)`). Under reduced motion, `document.getAnimations()` was empty at rest.

## Ranked findings

Severity follows `improve-animations`: **HIGH** is feel-breaking (motion on a keyboard or 100+-a-day action, a visible jump where the eye is), **MED** is noticeably off, **LOW** is polish. Ranked by felt impact over effort. "Today" is what the logger and samplers measured on :5180 unless it says "code".

| # | Sev | Surface | Trigger (frequency) | Today (measured) | Problem | Fix: property · duration · easing · origin · interruptible · reduced motion | file:line |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | HIGH | Your message just after Send | Send (100+ a day) | The user block mounts with a "Sending…" line under the bubble (62 px tall). When the server confirms, the line unmounts in one commit: height 62 → 41 px, top 687 → 706 px in one frame, 136 ms after Enter (plain echo). On a fast ack (`/slow …`) the line lives two frames: a flash | The thing you just sent jumps 19–21 px, right where you are looking, on the most frequent action in the app. P1's glide cannot cover it (an in-place shrink, not a scroll move) | Delete its layout cost: render the label out of flow (`absolute end-0 top-full mt-1` in the `relative` block, inside the row gap) and show it only when the send is slow: `opacity 0 → 1` · 150 ms · `--ease-out` · in place · transition with `transition-delay: 600ms` (or mount it after 600 ms) · same under reduced motion (opacity only). Its removal then changes nothing | `packages/bot-ui/src/chat/FeedRows.tsx:306-307` |
| F2 | HIGH | Slash and mention menu in the composer | Typing `/` or `@` (keyboard, many a day) | The menu enters with opacity + `translateY(8px)` + `scaleY(.97)` · 180 ms · `--ease-out` · origin bottom. It also grows the composer box 96 → 268 px, so the transcript glides **172 px up**, and **169 px back down** on Esc (CLS 0.028 each way) | Keyboard-initiated motion twice over: the menu itself, and the whole transcript moving because of a keystroke. P1's typing guard only skips bottom-inset changes under 64 px | (1) Delete the menu's entrance: remove `transition-[opacity,translate,scale] duration-(--duration-popover) ease-out starting:opacity-0 motion-safe:starting:translate-y-2 motion-safe:starting:scale-y-[0.97]` and `origin-bottom` (instant, as P6 already rules for combobox/autocomplete). (2) Stop the transcript moving: make the menu overlay the transcript (exclude `[data-testid=composer-menu]` from the measured bottom inset), or extend P1's guard to any inset change while the composer has focus and the change came from its menu | `packages/bot-ui/src/chat/ComposerCommandMenu.tsx:44`; `apps/bot-web/src/features/chat/Feed.tsx:836-847` (the `[props.bottomInset]` effect, `TYPING_INSET_PX`) |
| F3 | HIGH | Sidebar on every app load | Page load (several a day; the phone home is the app's front door) | The Rooms section paints first and drops when the Bot rows arrive: 87 → 320 px (desktop, 5 loads; 87 → 378 px once), 117 → 404 px on the phone home (CLS 0.054, the largest shift measured anywhere) | A 233–291 px teleport of a row you may be reaching for. Not a motion problem, a reserved-space problem | No animation. Reserve the roster's height before the first roster arrives: render the cached row count (`localStorage`, last known length) as fixed-height placeholders (56 px rows, the real gap), or hold the Rooms section until the roster resolves so both land in one commit | `apps/bot-web/src/features/rooms/RoomsSection.tsx:89`; roster list in `apps/bot-web/src/features/roster/RosterSection.tsx` |
| F4 | MED | Desktop details panel | Pointer on the pill or the Bot's name (tens a day). ⌘\\ is instant and stays so | The chat column (feed, composer, header pill) moves 498 → 358 px in one frame on open and back on close (CLS 0.086 / 0.094); only the panel content fades (150 ms). At 1024 px the column also re-wraps (CLS 0.195 / 0.239) | The whole reading column teleports 140 px. WAVE-2 kept it to avoid a width tween; a FLIP has no layout cost **(reopens the WAVE-2 "kept" row with a compositor-only method)** | Pointer only, ≥ 1280 px: commit the layout, then `animate([{transform: translateX(Δ)}, {transform: none}])` on the chat column wrapper · 200 ms · `--ease-out` · n/a · one running animation, retarget from the live matrix (P1's `takeGlide` pattern) · reduced motion: no travel. The panel: `opacity 0→1` + `translateX(12px→0)` · 200 in / 150 out · `--ease-out` · from its leading edge. Below 1280 px (re-wrap) keep it instant | `apps/bot-web/src/app/shell/AppShell.tsx:351` (the column and its fade); the toggle in `apps/bot-web/src/app/shell/panel.ts` |
| F5 | MED | Connect apps (sidebar pill) | Pointer, first open after each page load (occasional; often a new user's first click) | First open: **zero transitions**, it pops in. Esc close: none (right). Second open: 200 ms opacity + scale, centred; pointer close 150 ms | The P5 bug again: the dialog chunk is lazy, so the first open mounts Base UI's Dialog already open, which never animates | Mount closed, open one frame later: in `ConnectAppsOverlay`, render `<ConnectAppsDialog />` with `open={mounted && dialog.open}` where `mounted` flips in a `useLayoutEffect` (AppRouteModal's pattern), so `data-starting-style` runs: opacity + scale .98 · 200 in / 150 out · `--ease-out` · centre (modal) · transition · fade only. Or preload the chunk on idle so it is mounted closed before the first click. Keyboard opens stay instant (the modality rule) | `apps/bot-web/src/features/connectors/register.tsx:24-36`; `ConnectAppsPage.tsx:90` |
| F6 | MED | Question card in the dock | Moving between steps (occasional) | The step body slides (kept), and the card's **height** tweens 200 ms (`collapsible-panel`), and the step dots tween **width** 200 ms. The composer box resizes every frame (580/320 → 600/300 → … → 638/262), the feed starts a new glide each frame (−20, −37, −48, −54, −58, −60, −61, −62 px), the card settles at ~350 ms, and the transcript moves 62 px **after** it, between 400 and 534 ms. Trace: 41 layouts and three 16–17 ms tasks in 0.93 s | A queue (card, then transcript) of ~530 ms for one tap, built from a layout-tier tween that drives a ResizeObserver, a React render and a WAAPI restart every frame. It is the "dock height morph" WAVE-2 rejected, back inside the card | Delete the height tween (`touched && "transition-[height] …"`): the card takes its new height in one commit, P1 glides the transcript once (200 ms `--ease-out`) together with the step slide. Dots: keep `w-4` on every dot and draw the inactive state as `scale-x-[.375] origin-left` (`scale` · 200 ms · `--ease-out` · reduced: colour only), or drop the size change. Same for the card's collapse chevron (`CollapsiblePanel` height inside the dock) | `packages/bot-ui/src/chat/PendingUserInput.tsx:203` and `:57` |
| F7 | MED | Approval card, "Allow once" / "Deny" | Pointer (tens a day) | After the click the card is unchanged for ~200 ms (top 746, height 86, opacity 1 through 167 ms); at 206 ms the leaving copy appears and fades out by 334 ms. A 96 ms long task sits at the leave | 200 ms of nothing after the product's most important decision; only the press scale answers. Measured under load: the delay is the server round trip (inferred: the card leaves when the pending request clears) | Start the exit on the press: mark the card answered locally (so `present` is false in the same commit) and let the request finish in the background; on failure the card returns with its error. Exit unchanged: `opacity` + `translate var(--motion-rise)` · 150 ms · `--ease-out` · in place · transition · fade only | `apps/bot-web/src/features/chat/DecisionDock.tsx:339-355` (`useDockExit`) and the `respond` call site |
| F8 | MED | End of a reply | Every finished turn (100+ a day) | Plain echo in Level Check: the user bubble glides up 86 px as the reply lands (971–1067 ms), up 66 px more (1868–1934 ms), then **down** 36 px (1984–2134 ms) | A yo-yo: the transcript reverses within ~250 ms at the end of most turns. Inferred cause: the live "Thinking" row leaves one commit after the final rows land, so the content grows, then shrinks | Land the end of a turn in one commit: remove the pending row in the same render as the final assistant row and outcome line (bot-kit's feed rows), or keep the content's `min-height` (P1's hold) until the next growth. No new motion: one 200 ms glide is the target. Feel check at `playbackRate 0.1`: one upward glide, no reversal | `apps/bot-web/src/features/chat/Feed.tsx` (hold/release), `packages/bot-ui/src/chat/FeedRows.tsx:755-800` (`PendingRow`) |
| F9 | LOW-MED | First approval card arriving | A card docks (tens a day) | Two entrances start together: the dock root `enter-rise` (opacity + 4 px, 200 ms) and the inner frame (opacity + 4 px + blur 2px, 200 ms) | Two layers of entrance (choreograph rule 1): opacities multiply, so the card reaches half opacity later; travel adds to 8 px | Delete `in-data-[chat-ready]:enter-rise` on the dock root; the frame carries the entrance: `opacity` + `translate 0 var(--motion-rise) → 0` + `blur(2px) → 0` · 200 ms · `--ease-out` · in place · transition · opacity only | `apps/bot-web/src/features/chat/DecisionDock.tsx:321` (keep `:124`) |
| F10 | LOW-MED | Sidebar footer | Every desktop load I logged (6 of 6 show the pill fading; 5 of 6 the name) and every ⌘B back to the sidebar | The account name fades in (200 ms), then is replaced by the Connect apps pill which fades in (200 ms) while the account button shrinks 44 → 36 px (`pill ? "shrink-0" : "flex-1 py-1 …"`) | A load-time swap with two fades and a height change; the second fade also runs on a keyboard shortcut | Decide `pill` before first paint (from the cached connectors state) so the footer renders once; delete both `enter-fade`s | `apps/bot-web/src/features/account/AccountEntry.tsx:140-153, 210` |
| F11 | LOW-MED | Primary star on OpenBot's row | Every load, every ⌘K, every ⌘B | `opacity` 200 ms `--ease-out` from `starting:opacity-0` on each mount, including inside the ⌘K list and the rail | Motion on keyboard surfaces opened 100+ a day; the star is identity, it never "arrives" | Delete `transition-opacity duration-(--duration-enter) ease-out starting:opacity-0` | `apps/bot-web/src/features/roster/parts.tsx:133` |
| F12 | LOW-MED | Streaming reply blocks | Every new paragraph (100+ a day) | T3's block fade: `opacity` **600 ms** `cubic-bezier(0, 0, .2, 1)` on each new block (measured on `/slow`) | Twice the UI budget on a weak curve: a paragraph is still translucent when the next lands, which reads as lag next to Grok's even reveal | `opacity 0→1` · 200 ms (`--duration-enter`) · `--ease-out` · in place · transition · already `motion-safe`. Owner call with P12, which keeps this boundary | `packages/bot-ui/src/markdown/BotMarkdown.tsx:520-522` |
| F13 | LOW | Status dots (chat header, roster badges) | Every load and chat open | The dot pops (background 200 `ease`, opacity + scale 200 `--ease-out` from `--motion-pop-from`) ~1–2 s after load, when the first tone arrives | First-render motion (WAVE-2 #13, still open). The comment at `parts.tsx:26` says "Nothing animates on first render"; the first value does | Render the first non-null tone with no transition (a `data-ready` attribute set one frame after the first tone; transitions behind `data-[ready]:`). Keep the 200 ms change between two tones | `apps/bot-web/src/features/roster/parts.tsx:29-33`; `apps/bot-web/src/features/chat/ChatPill.tsx` |
| F14 | LOW | Phone title menu sheet | Closing it (tens a day on a phone) | During the 280 ms exit the "Home chat" and recent-chat rows vanish and the rest jumps up 100 px (layout-shift sources `title-menu-new 654 → 554`, CLS 0.038; frame `crops/p2-close-0300.png`) | Content changing inside a leaving sheet. Cause in code: `useBotChats(props.open ? props.slug : null)` drops the list the moment `open` turns false | Keep the query until the exit completes: `useBotChats(present ? slug : null)`, with `present` cleared in `onOpenChangeComplete(false)` | `apps/bot-web/src/features/chat/ChatHeader.tsx:393` |
| F15 | LOW | Context meter, batch spinner | Occasional | `ContextWindowMeter`: `width` + colour 500 ms and `stroke-dashoffset` 500 ms. `BatchApproval`: `animate-spin` with no `motion-safe` or visibility gate | WAVE-2 #14 and #15, still open: a layout property, twice the budget, an ungated loop | Bar: `scaleX` · 200 ms · `--ease-out` · `origin-left` (or none: it is data). Ring: 200 ms. Spinner: `motion-safe:visible-animate-spin` | `packages/bot-ui/src/chat/ContextWindowMeter.tsx:131, 164`; `packages/bot-ui/src/chat/BatchApproval.tsx:211` |
| F16 | LOW | Jump-to-latest pill | Scrolling up in a long chat (tens a day) | Computed `transition-property: opacity` only, 150 ms: `transition-opacity` overrides `enter-rise-lg`, so the pill fades but never rises | Two motion utilities on one element (theme.css's own warning at :780-783); the code comment says it rises | Put `enter-rise-lg` on the wrapper and the aside fade (`transition-opacity duration-150`) on an inner element | `apps/bot-web/src/features/chat/Feed.tsx:955` |
| F17 | LOW | Starter offer, "Not now" | Rare | Fade 150 ms, then the row is removed and the rows below FLIP up 200 ms (code) | A queue: the gap closes only after the fade (choreograph: what leaves stops taking space at once) | Take the row out of flow at its current box (`position: absolute`, measured top/width) and fade it while the rows below FLIP in the same frame · both `--ease-out`, 150 / 200 ms | `apps/bot-web/src/features/chat/StarterOffer.tsx:93-96, 184-205` |
| F18 | LOW | Message hover toolbar | Fine-pointer hover over a bubble (100+ a day) | `opacity` 150 ms `ease-out` in, instant out | Fine as built; Grok's row hover reveal is 100 ms | 100 ms, or instant. Keep the fine-pointer gating and the instant hide | `packages/bot-ui/src/chat/MessageActions.tsx:133` |
| F19 | LOW | Reduced motion on dialogs and menus | Any open under `prefers-reduced-motion` | Settings under reduced motion logs `scale` and `translate` transitions (200 / 150 ms) next to opacity; the account menu logs `scale` 180 ms | Invisible but real: `scale: 1` and `translate: 0` are not the resting `none`, so the overrides create zero-distance transitions (the comment at theme.css:1020-1021 says they don't) | In the reduced-motion blocks set `transition-property: opacity` instead of overriding the values | `packages/bot-ui/src/styles/theme.css:1022-1027, 1055-1059` |
| F20 | LOW | Small leftovers | Various | Tablet sheet backdrop `transition-all duration-200` over a blur; sidebar search field `enter-fade` not modality-gated; panel tab swap `enter-fade` 150 ms | `transition: all`; keyboard-opened fade; tab content fading tens of times a day | Append `[data-slot="sheet-backdrop"] { transition-property: opacity; transition-timing-function: var(--ease-out); }`; add `data-pointer-motion` to the search field; delete the tab fade | `packages/bot-ui/src/components/sheet.tsx:24`; `apps/bot-web/src/features/search/SidebarSearch.tsx:89`; `apps/bot-web/src/features/details/BotPanel.tsx:95` |

Outside motion, seen on the way: on Project Tracker 2 the waiting card docks ~1.8 s after the chat paints (composer box 96 → 340 px, CLS 0.051). It enters without motion, as P3 wants; the lateness is data, not animation.

## Missed opportunities (find-animation-opportunities: the ones that pass the gate)

| # | Location | Today | Purpose | Frequency | Suggested motion |
| --- | --- | --- | --- | --- | --- |
| O1 | Details panel by pointer (`AppShell.tsx`, the chat column) | The chat column teleports 140 px; only the panel content fades | Spatial consistency, preventing a jarring change | Tens a day | F4: a transform FLIP of the column, 200 ms `--ease-out`, and the panel `opacity` + `translateX(12px → 0)` 200 in / 150 out. Pointer only |
| O2 | First open of Connect apps (`register.tsx:25-35`) | Pops in, then fades out on close | Preventing a jarring change (asymmetry) | Occasional, often the first thing a new user opens | F5: the dialog's own 200 ms opacity + scale .98, centred, by mounting it closed for one frame |
| O3 | "Allow once" / "Deny" (`DecisionDock.tsx`) | Nothing moves for ~200 ms after the press | Feedback | Tens a day | F7: start the existing 150 ms exit on the press (optimistic), not on the server's answer |
| O4 | "Sending…" (`FeedRows.tsx:306-307`) | A line mounts, then unmounts, moving your message | Preventing a jarring change | 100+ a day | F1: the label out of flow, shown only after 600 ms, fading 150 ms |

### Rejected (the gate said no)

- **⌘K open and close.** Keyboard, 100+ a day. Measured zero motion on the popup and backdrop: right, keep.
- **Phone home ↔ chat push.** 100+ a day, no edge-swipe back in a PWA. Measured instant: keep (WAVE-2 settled).
- **Sidebar row hover (10 rows).** Measured zero transitions on the rows: instant is right for a list swept by the cursor.
- **⌘\\ and ⌘2.** Keyboard. Measured zero motion on the column and on the chat switch: keep.
- **A height tween for docked cards.** Animating the composer box's height drives a ResizeObserver, a React render and a new glide every frame (measured on the question step, F6). P1's glide is the cheaper bridge.

## Keep list (measured right; leave alone)

- **Anchored transcript glide** (`Feed.tsx:638-681`, P1). WAAPI transform, 200 ms `--ease-out`, retargets, still on open. The single biggest step toward Grok's feel.
- **Leaving dock** (`DecisionDock.tsx:358-381`, P2). Out of layout at once, 150 ms fade with a 4 px drop, the transcript gliding in the same frame.
- **Route modals and dialogs** (`AppRouteModal.tsx`, theme.css:1000-1027, P5). Pointer: 200 in / 150 out, centred scale .985/.98 + fade. Keyboard: none. Phone: a 16 px rise.
- **Anchored popups** (theme.css:1029-1060, P6). 180 in / 150 out, from `--transform-origin`, `[data-instant]` and keyboard instant.
- **The modality rule** (theme.css:1061-1076). It is what makes ⌘, and Esc instant everywhere. Measured.
- **⌘K has no motion** (theme.css:986-998).
- **Toasts** (theme.css:1080-1097, P7). 400 in, 200 out, `--ease-out`, Base UI swipe untouched.
- **Phone drawers** (`drawer.tsx`). Title menu, details, row sheet, account sheet: 420 in / 280 out on `--ease-drawer`, backdrop tracking, origin bottom centre. Measured on all four.
- **`press` and `press-hold`** (theme.css:780-829). Pointer-only press scale 140 ms; hold 480 ms linear, release 160 ms.
- **Feed row arrivals** (`rowMotion.ts`). 4–8 px rise + fade 200 ms, outcome check pop on the spring, never on open.
- **Question step slide** (`PendingUserInput.tsx:214-219`, P3). ±12 px through a 2 px blur, 200 ms, only after you move.
- **Working label crossfade** (`FeedRows.tsx:782`, P8) and **Stop glyph** (`Composer.tsx:967`).
- **Dictation pill** (`DictateControl.tsx:33-39`). From the mic's end (`origin-right`), 200 in / 150 out.
- **Sidebar resize** (`PaneResizer.tsx`). The drag follows the pointer 1:1 with no transition (measured 291 → 371 → 291 px).
- **Avatar idle and state motion** (`avatar/rig.ts`, `motion.ts`). Compositor-only WAAPI, seeded, paused off screen, still under reduced motion, calmer under 40 px. It is the Grok reference design (§6 "Avatar idle"), not decoration to cut.
- **Highlights** (`fresh-highlight`, `[data-attention]`, `settings-target`). Rare, opacity-only "here it is" cues.
- **Image lightbox** (`ExpandedImageDialog.tsx`). 280 / 240 ms clip-path + transform morph from the thumbnail; modal-sized.
- **T3 copies kept verbatim** (`Sidebar.motion.ts` 150 ms `ease-out` FLIP, `switch.tsx`, tooltip and popover positioners). Their small deviations are not worth forking a copy.

## Delete these (remove-animations: subtract, nothing added)

| # | Location | Was | Deciding branch | Hazard to handle |
| --- | --- | --- | --- | --- |
| D1 | `U/chat/ComposerCommandMenu.tsx:44` | `transition-[opacity,translate,scale] duration-(--duration-popover) ease-out starting:opacity-0 motion-safe:starting:translate-y-2 motion-safe:starting:scale-y-[0.97]` and `origin-bottom` | Keyboard (opens on `/` or `@`) | None: no start state outside `@starting-style` |
| D2 | `W/features/roster/parts.tsx:133` | `transition-opacity duration-(--duration-enter) ease-out starting:opacity-0` on the primary star | 100+ a day (every load, every ⌘K) | None |
| D3 | `W/features/account/AccountEntry.tsx:153` and `:210` | `enter-fade` on the account name and the Connect apps pill | First render on every load | Fix the swap underneath (F10), or the pop just becomes visible |
| D4 | `U/chat/PendingUserInput.tsx:203` | `transition-[height] duration-(--duration-enter) ease-(--ease-out)` on the step height follow | Layout tier, per-frame chain (F6) | The step body's own slide (kept) carries the change; P1 moves the transcript |
| D5 | `W/features/chat/DecisionDock.tsx:321` | `in-data-[chat-ready]:enter-rise` on the dock root | One entrance per container (F9) | Keep the frame's entrance at `:124` |
| D6 | `W/features/roster/parts.tsx:32` (first value only) | the dot's pop from `--motion-pop-from` when the first tone arrives | First render | Keep the transition for a tone change after the first |
| D7 | `U/chat/ContextWindowMeter.tsx:164` | `transition-[width,background-color] duration-500` | Functional data, layout property | None (or `scaleX` 200 ms if a change should read) |
| D8 | `W/features/details/BotPanel.tsx:95` (optional) | `enter-fade` at 150 on a tab swap | Tens a day, tab content | `switched` ref becomes unused |

## WAVE-2 plans P1–P12: status on the integration tree

Measured on http://127.0.0.1:5180 (the integration tree's Vite dev build) with the logger, unless a row says "code".

| Plan | Status | Evidence |
| --- | --- | --- |
| P1 Anchored transcript glides | **DONE** | `Feed.tsx:638-681` (`takeGlide`/`glideFrom`, one animation, retargets from the live matrix or the pending start). Measured on `/slow` in Level Check: the new turn arrives as one glide (41, 34, 21, 13, 7, 4 px frame steps, then rest), and the user bubble never steps a line at a time while the reply streams (M1 was a 23–32 px one-frame step per line). A docked card and its exit glide 80–116 px over 200 ms `--ease-out`. Open stays still (`OPEN_SETTLE_MS`). Regression risk: a height tween in the dock now restarts the glide every frame (F6) |
| P2 Leaving dock steps out at once | **DONE (adapted)** | `DecisionDock.tsx:358-375`: the leaving copy is `relative h-0` with its content hanging upward instead of `absolute`. Measured: the dock box drops to 0 px in the same frame it starts to fade (opacity 1 → 0.56 → 0.12 → 0 over ~130 ms), and the transcript glide (80 px) runs in the same segment. RoomDock not exercised |
| P3 Waiting cards don't replay on open | **DONE** | Opening Research Analyst and Project Tracker 2 by click and by ⌘2: zero transitions on the dock, the "also waiting" line and the question body. `PendingUserInput.tsx:203, 214-219` gate the slide and height on `touched`. Measured: the first step move slides 12 px through a 2 px blur, 200 ms |
| P4 Card swap rises; settle guard invisible | **DONE** | `DecisionDock.tsx:124` (opacity + 4 px + blur 2px, 200 ms `--ease-out`, gated) and `inert` on the three settle fieldsets (`DecisionDock.tsx:234, 281`, `RoomDock.tsx:73`). Measured on `/approve send it`. New issue: on the first card it runs together with the dock root's own rise (F9) |
| P5 Route modals: pointer animates, keyboard instant | **DONE** | Settings by pointer: popup opacity + scale 200 ms `--ease-out`, origin centre (`410px 300px`), backdrop opacity 200 ms; close 150 ms. ⌘, open and Esc close: zero transitions. Phone: opacity + translate 200 / 150 ms. Not covered: the lazily loaded Connect apps dialog, which pops on its first open (F5) |
| P6 Menus and selects from their trigger | **DONE** | Account popover: opacity + scale 180 ms in, 150 ms out, `--ease-out`, origin `0px 211px` (bottom-left, its trigger). Row "…" menu: same timings, origin `-6px 0px`. Esc close: zero transitions. Account popover first item shows no focus ring on a pointer open (WAVE-2 #16 holds). Not exercised: Enter on a focused trigger, selects |
| P7 Toasts on the toast tokens | **DONE** | Desktop and phone: root `transform` 0.4 s `--ease-out` in; close by pointer: opacity + transform 0.2 s. Origin top centre |
| P8 Working label crossfades | **DONE** | `FeedRows.tsx:782`, gated `in-data-[chat-ready]`. Measured 2–3 crossfades per run (opacity + blur, 150 ms `--ease-out`); the timer never animates |
| P9 Send presses | **DONE (code)** | The copy's `transition-all` is merged away: Send measured transitioning `opacity` and `scale` only (the mount swap, 150 ms). The `:active` press was not measured with touch |
| P10 Find: still from ⌘F, drops from a result | **DONE (code)** | `FindBar.tsx:50` `enter-drop` + `data-pointer-motion`, so the modality rule keeps ⌘F still. Not exercised in the app |
| P11 Turn on lands; Not now leaves | **DONE (code), PARTIAL in choreography** | `StarterOffer.tsx:130-150` crossfade + `enter-pop`; Not now fades 150 ms, then `closeGap` FLIPs the rows below. Not exercised (the only offers are the owner's). Not now is still a queue: fade, then the gap closes (F17) |
| P12 Even out the streaming reveal | **NOT DONE** (owner call) | No `streamPacer.ts`. `/slow` delivers a paragraph at a time; each new block fades on T3's 600 ms curve (F12) |
| WAVE-2 #13 status dots on load | **NOT DONE** | Measured on every load: chat-status and roster badges pop 200 ms ~1–2 s after load (F13) |
| WAVE-2 #14 BatchApproval spinner | **NOT DONE** | `BatchApproval.tsx:211` still `animate-spin` (F15) |
| WAVE-2 #15 ContextWindowMeter width | **NOT DONE** | `ContextWindowMeter.tsx:164` still `transition-[width,background-color] duration-500` (F15) |
| WAVE-2 #16 account popover focus ring | **DONE** | Pointer open, screenshot `d1-account-menu.png`: no ring on the first item |

No plan is REGRESSED. P1 and P4 hold, and the two new problems around them (F6, F9) are interactions with other code, not breakage of the plans.

## Traces (main-thread tasks over 50 ms; dev build on a shared machine, so upper bounds)

| Interaction | longTasksMs | What the long task was (`trace.py`) | Animated properties | Verdict |
| --- | --- | --- | --- | --- |
| Details panel open by pointer | `[71]` | 70 ms of React (`react-dom_client` FunctionCall); layout 1.6 ms, style 3.3 ms | opacity (panel content) | The commit delays the first frame by ~70 ms; nothing animates during it. The column jump (F4) is the felt problem, not the task |
| Settings open by pointer | `[109]` | 79 ms React + 22 ms click dispatch, style 10.6 ms; 44 `DroppedFrame` reports in the 0.9 s window | opacity, scale (compositor) | Over the 50 ms bar. Most of it is mounting the 80 rem settings page in the modal commit. The 200 ms fade/scale starts after it. Worth a production-build check before acting |
| `/slow` reply streaming (7 s) | `[74, 50]` | React commits for the arriving rows (FunctionCall 71.6 / 48.6 ms, minor GC 4.5 ms) | transform (glide), opacity (rows, blocks) | Within the budget for compositor motion: the glide and fades are WAAPI/CSS on transform and opacity, so they keep running through these tasks. 14 dropped-frame reports in 7 s |
| Question step change | `[]` | 41 layouts and 342 JS calls (206 ms of JS) in 0.93 s; three 16–17 ms tasks | **height**, **width**, plus a glide restarted each frame | No long task, but three frames over a 120 Hz budget, all from the height chain (F6) |
| Approve ("Allow once") | observer: 96 ms | React commit of the leaving copy + outcome row | opacity, transform | The 150 ms exit and the glide are compositor-driven; the commit sits right at their start (F7) |
| App load | observer: 262–301 ms, then 50–100 ms tasks | first React render, chunk evaluation | n/a | Load is not motion; the jumps it causes are F3 and F10 |

## Appendix A. Static inventory (every motion in `apps/bot-web/src` and `packages/bot-ui/src`)

Built by `/tmp/openbots-ux/motionreview/static.mjs` (400 lines matched; raw list in `/tmp/openbots-ux/motionreview/static.tsv`). Rows with the same utility, timing and verdict are grouped. `W/` = `apps/bot-web/src/`, `U/` = `packages/bot-ui/src/`. Frequency per Emil's table: K = keyboard, 100+ = hundreds a day, 10s = tens a day, Occ = occasional, Rare = rare/first-time. "Measured" = seen in the logger on the running app (port 5180).

### A1. Tokens and primitives (`U/styles/theme.css`)

| Location | What | Property · duration · easing | Verdict |
| --- | --- | --- | --- |
| theme.css:191-216 | duration tokens | press 140, hold 480, release 160, popover 180, enter 200, exit 150, color 150, reveal 150, sheet 420/280, panel 300/220, toast 400/200, spring 440, highlight 1200, attention 1600 | Keep. All UI tokens are at or under 300 ms except sheet 420 (drawer, in Emil's 200-500 band), toast 400 (Sonner-like), spring 440 (settle time of a pop) and the two highlight cues |
| theme.css:334-344 | `--ease-out (.23,1,.32,1)`, `--ease-in-out (.77,0,.175,1)`, `--ease-drawer (.32,.72,0,1)`, `--ease-spring linear(…)`, Tailwind default transition = `--ease-out` 150 ms | curves | Keep. Same curves as Emil's STANDARDS and Grok's `--panel-ease-out` |
| theme.css:479-506 | `status-pulse` 2 s, `skeleton` 2.4 s | opacity, `steps()` duty cycle, infinite | Keep (T3's duty-cycled pulse). The `health-dot` pulses only while connecting or syncing (`connection/ui.tsx:104-105`), which is what it showed during each load |
| theme.css:640-644 | `visible-animate-spin` | rotate 1 s linear, paused off screen | Keep |
| theme.css:780-801 | `press` | scale 140 `--ease-out` + colours 150 `ease`; skips `:focus-visible` (keyboard Space) | Keep. Correct press feedback, keyboard-free |
| theme.css:806-829 | `press-hold` | scale 480 linear while held, 160 `--ease-out` on release | Keep. Asymmetric, as Emil asks |
| theme.css:833-892 | `enter-rise` / `enter-rise-lg` / `enter-drop` / `enter-fade` / `enter-pop` | opacity + translate 4 / 8 / −4 px or scale from `--motion-pop-from`, 200 (drop 150) `--ease-out`, `@starting-style`; reduced motion keeps opacity | Keep. These are interruptible transitions, right values. The problems are where they run ungated (F10, F11) |
| theme.css:895-920 | `bubble-accent`, `reaction-pop` | opacity + scale 160 `--ease-out` | Keep |
| theme.css:926-944 | `fresh-highlight` | opacity 1200 `--ease-out`, 300 ms delay | Keep (rare "here it is") |
| theme.css:951-971 | `[data-attention]` ring | opacity 1600 `--ease-out` | Keep (rare jump target) |
| theme.css:981-998 | dialog/sheet `ease-in-out` → `--ease-out`; ⌘K `transition: none` | | Keep. ⌘K measured: zero popup/backdrop motion |
| theme.css:1000-1027 | dialogs: in 200 / out 150 `--ease-out`, backdrop opacity only, centred; reduced motion = fade | | Keep. Measured on Settings (pointer) and phone Settings. The reduced-motion block runs invisible `scale`/`translate` transitions (F19) |
| theme.css:1029-1060 | menus, selects, popovers: opacity + scale .98, in 180 / out 150 `--ease-out`, `--transform-origin`, `[data-instant]` none | | Keep. Measured: account popover origin `0px 211px`, row menu `-6px 0px`. Reduced motion: same note as dialogs (F19) |
| theme.css:1061-1076 | `:root:not([data-modality=pointer])` → `transition: none` on overlays and `[data-pointer-motion]` | | Keep. Measured: ⌘, open and Esc close have zero transitions |
| theme.css:1080-1097 | toasts: transform/opacity 400 in, 200 out `--ease-out`, height 150 | | Keep (P7). `height` is Base UI's stack height, on absolutely placed toasts |
| theme.css:1099-1105 | `.no-transitions` during theme flips | | Keep |

### A2. Overlays and copies (`U/components`)

| Location | What | Property · duration · easing | Frequency | Verdict |
| --- | --- | --- | --- | --- |
| dialog-styles.ts:4 | T3 dialog backdrop `transition-all duration-200` | overridden to opacity by theme.css:1009 | Occ | Keep (override holds: measured opacity only) |
| dialog-styles.ts:10 | T3 popup scale/opacity/translate 200 `ease-in-out` | overridden to `--ease-out` | Occ | Keep |
| sheet.tsx:24 | T3 sheet backdrop `transition-all duration-200` + `backdrop-blur-xs` | `all` | Occ (tablet panel only) | Change: append `[data-slot="sheet-backdrop"] { transition-property: opacity; }` to theme.css (F20) |
| sheet.tsx:95 | sheet popup opacity/translate 200 `ease-in-out` | overridden to `--ease-out` | Occ | Keep |
| drawer.tsx:34-59 | phone drawers: transform/opacity 420 in / 280 out `--ease-drawer`, swipe 0 ms, reduced = 200/150 fade | | Occ | Keep. Measured on title menu, details, row sheet, account sheet |
| menu.tsx:55, select.tsx:133, popover.tsx:92, autocomplete.tsx:107, combobox.tsx:169, preview-card.tsx:35, tooltip.tsx:143 | `origin-(--transform-origin)` | from the trigger | | Keep |
| popover.tsx:83, tooltip.tsx:109 | positioner `transition-[top]` / `[top,left,right,bottom,transform]` 150 | layout props on a fixed positioner | 10s (tooltip groups) | Keep (T3 copy; a fixed element, small). Not worth a fork |
| popover.tsx:92, tooltip.tsx:143 | `transition-[width,height,scale,opacity]` | the panel/tooltip size morph | Occ | Keep (Base UI morph between triggers) |
| toast.tsx:598-603, 674, 733 | toast root, its content 250 opacity, close button | | Occ | Keep (theme.css P7 owns the root) |
| switch.tsx:16, 31 | track colour 200; thumb `translate .15s`, `scale .1s .1s` (`ease`) | | 10s | Keep (T3 copy, small) |
| collapsible.tsx:31 | `transition-[height] duration-200` | height (layout) | Occ | Keep for settings and Markdown `<details>`; **change for the dock's question card** (F6) |
| AnimatedHeight.tsx:88 | `transition-[height] duration-200 ease-out` | height | Rare (wizard only) | Keep |
| sidebar.tsx:27 | T3 `transition-[width,height,padding]` | layout | not mounted by OpenBots' shell | Keep (dead in our tree) |
| scroll-area.tsx:89 | scrollbar fade, 300 delay, 100 on hover | opacity | 10s | Keep |
| input.tsx:24, number-field.tsx:88 | autofill colour hack | | n/a | Keep |
| AppRouteModal.tsx:112 | route modal popup opacity/scale/translate | 200 / 150 via theme.css; phone translate 16 px | Occ | Keep (P5) |
| MorphIcon.tsx:25, AppRequestCard.tsx:73, 200 | `enter-pop` | spring 440 | Rare | Keep |
| RightPanelSheet.tsx:23 | sheet `transition` | panel timing | Occ | Keep |
| button.tsx:11 | T3 Button `transition-[box-shadow,scale]`, `will-change-[scale]` | press | 100+ | Keep |
| badge, checkbox, input-group, radio-group, textarea, toggle, table, number-field, menu.tsx:81/187, autocomplete:55/67/211, combobox:86/98/112, select:15, toast:134/193/261 | colour or ring transitions | 150 `--ease-out` (theme default) | 10s-100+ | Keep |
| spinner.tsx:9, skeleton.tsx:7 | `motion-safe:visible-animate-spin`, `motion-safe:animate-skeleton` | | | Keep |

### A3. Chat (`W/features/chat`, `U/chat`, `U/markdown`)

| Location | What | Property · duration · easing | Frequency | Verdict |
| --- | --- | --- | --- | --- |
| Feed.tsx:638-681 | anchored transcript glide (P1) | WAAPI transform `translateY(Δ→0)` 200 `--ease-out`, retargets, reduced = none | 100+ (every growth) | Keep. Measured: the stream reply's arrival glides in 41/34/21/13 px frames; no frame-sized jumps during `/slow` |
| Feed.tsx:955 | jump pill | `enter-rise-lg` + `transition-opacity duration-150` on one element | 10s | See F16 (two motion utilities on one element) |
| rowMotion.ts:122-181 | new-row rise | WAAPI opacity + `translateY(4/8px)` 200 `--ease-out`; outcome check scale .8→1 440 spring | 100+ | Keep. Measured; never on open |
| DecisionDock.tsx:124 | card frame (P4) | opacity + translate 4 px + blur 2px 200 `--ease-out`, gated `in-data-[chat-ready]` | Occ | Keep, but see F9 (it stacks on the dock's own rise) |
| DecisionDock.tsx:321 | dock root `in-data-[chat-ready]:enter-rise` | opacity + translate 4 px 200 | Occ | Change (F9) |
| DecisionDock.tsx:347-381 | leaving copy (P2) | opacity + translate 150 `--ease-out`, `h-0`, out of layout at once | Occ | Keep. Measured: fades 1→0 in ~130 ms while the transcript glides 80 px |
| Composer.tsx:132 | chip exit `exitThen` | WAAPI opacity + scale .9, 120 `--ease-out` | 10s | Keep (literal 120 ms: could be `--duration-exit`) |
| Composer.tsx:137 | chip enter | opacity + scale .9 → 1, 200 `ease-out` | 10s | Keep |
| Composer.tsx:967 | Stop glyph | opacity + scale .9 + blur 2px, 150 `ease-out`, after chat-ready | 100+ | Keep (state change you can see; measured once per run) |
| Composer.tsx:978 | Send/mic swap `SWAP_IN` | opacity + scale .9, 150 | 100+ (first keystroke) | Keep. Measured once per draft, not per key |
| ChatView.tsx:733, 767 | `in-data-[chat-ready]:enter-rise` | 200 | Occ | Keep |
| ChatView.tsx:851, 862 | reconnect pill, "Loading the conversation" | `enter-fade` 200 | Occ | Keep |
| QueueTray.tsx:61, 71, 104, IntroRestart.tsx:63 | `in-data-[chat-ready]:enter-rise(-lg)` | 200 | Occ | Keep |
| CardLink.tsx:83 | closed-card notice | `enter-rise` ungated | Rare | Keep |
| StarterOffer.tsx:95-205 | Turn on crossfade + `enter-pop`; Not now fade 150, then FLIP close-gap 200 | | Rare | Keep Turn on. Not now: see F17 |
| find/FindBar.tsx:50 | `enter-drop` + `data-pointer-motion` | 150 | K / Occ | Keep (P10) |
| ChatHeader.tsx:131, find/FindBar.tsx:44 | colours | 150 | 10s | Keep |
| U/chat/FeedRows.tsx:782 | working label crossfade (P8) | opacity + blur 2px 150 `--ease-out`, gated | 10s | Keep (measured 2-3 per run) |
| U/chat/FeedRows.tsx:79, 437, 563, 632, 790 | colours, chevrons | 150 | 10s | Keep |
| U/chat/MessageActions.tsx:133 | hover toolbar fade-in (fine pointer only), instant out | opacity 150 `ease-out` | 100+ | Reduce to 100 ms (F18) or keep |
| U/chat/MessageActions.tsx:225 | `enter-pop` (copied check) | spring | 10s | Keep |
| U/chat/PendingUserInput.tsx:57 | step dots | **width** + bg 200 `--ease-out` | Occ | Change (F6) |
| U/chat/PendingUserInput.tsx:203 | step height follow | **height** 200 `--ease-out` after the first step move | Occ | Remove (F6) |
| U/chat/PendingUserInput.tsx:216-218 | step body slide | opacity + translate ±12 px + blur 2px 200 | Occ | Keep (P3 gating holds) |
| U/chat/PendingUserInput.tsx:189 | option press | colour + scale 140 | Occ | Keep |
| U/chat/ComposerBannerStack.tsx:47, DockAlsoWaiting.tsx:18 | gated `starting:opacity-0` 150 `ease-out` | | Occ | Keep (P3) |
| U/chat/ComposerCommandMenu.tsx:44 | slash and mention menu | opacity + translateY 8 px + scaleY .97, 180 `ease-out`, origin bottom | **K** (opens as you type `/` or `@`) | Remove (F2) |
| U/chat/ComposerPrimaryActions.tsx:52 | T3 Send `transition-all duration-150` | merged to `transition-[opacity,scale]` by our class (P9) | 100+ | Keep (measured: opacity + scale only) |
| U/chat/ContextWindowMeter.tsx:131 | ring | `stroke-dashoffset` 500 `ease-out` | Occ | Change (F15) |
| U/chat/ContextWindowMeter.tsx:164 | usage bar | **width** + bg 500 `ease-out` | Occ | Change (F15) |
| U/chat/BatchApproval.tsx:211 | answering spinner | `animate-spin`, no `motion-safe`, no visibility gate | Occ | Change (F15) |
| U/chat/Cards.tsx:808, 828, 1012, Destination.tsx:153, FileCard.tsx:40, WorkLog.tsx:91, FoldedMessageHeader.tsx:46, HtmlRenderFrame.tsx:91 | colours, chevrons, hover reveal | 150 | 10s | Keep |
| U/markdown/BotMarkdown.tsx:520-522 | T3 streaming block fade | opacity **600** `cubic-bezier(0,0,.2,1)` on each new block | 100+ while streaming | Change (F12) |
| U/markdown/MarkdownDetails.tsx:51 | chevron | 150 | Occ | Keep |
| U/media/ExpandedImageDialog.tsx:32-186 | image lightbox morph | WAAPI transform + clip-path 280 in / 240 out (`--ease-drawer` / `--ease-out`), fade layers | Occ | Keep (modal-sized; reduced motion falls back to fade) |

### A4. Shell, roster, account, details, settings, onboarding

| Location | What | Property · duration · easing | Frequency | Verdict |
| --- | --- | --- | --- | --- |
| W/app/shell/AppShell.tsx:351 | desktop details column content | `enter-fade` at 150, pointer only | 10s | Keep, plus F4 for the column jump |
| W/app/shell/AppShell.tsx:444-452 | tablet panel sheet 300 / 220 | transform | Occ | Keep |
| W/app/shell/PaneResizer.tsx:68 | resizer line colour | 150 | 10s | Keep. Measured: the drag follows 1:1, no transition |
| W/features/account/AccountEntry.tsx:153, 210 | account name and Connect apps pill | `enter-fade` 200, **ungated** | every load and every ⌘B | Change (F10) |
| W/features/account/AccountPanel.tsx:70 | colours | 150 | | Keep |
| W/features/roster/parts.tsx:32 | status dot | bg 200 `ease` + opacity/scale 200 from `--motion-pop-from` when the tone first arrives | every load | Change (F13) |
| W/features/roster/parts.tsx:133 | primary star | `starting:opacity-0` 200, ungated | every load, every ⌘K | Change (F11) |
| W/features/roster/RosterSection.tsx:470 | pin avatar entrance | gated `in-data-[roster-ready]` | Occ | Keep |
| W/features/roster/RosterSection.tsx:546, RowBody.tsx:35 | late status line fade | opacity 200 | load | Keep (settled in REVIEW-2: late text fades) |
| W/features/roster/RowSheet.tsx:118, 180 | sheet view swap | `enter-fade` | Occ | Keep |
| U/lib/Sidebar.motion.ts:3 | T3 roster FLIP | WAAPI transform 150 built-in `ease-out` | 10s | Keep (T3 copy, verbatim) |
| U/avatar/rig.ts:105, motion.ts | avatar idle and state loops | WAAPI transform: breathe 3.3-3.9 s, blink 23-33 s, glance 3.2-3.4 s, all infinite; state poses 520 `--ease-in-out`; off under reduced motion, paused off screen, compact under 40 px | always on screen | Keep (the Grok-reference design, §6 "Avatar idle"; compositor only) |
| W/features/bots/Avatar.tsx:51, 79, 114, BotForm.tsx:364, ImportPage.tsx:181, 684, NewBotPage.tsx:157 | colours, shadow, chevron | 150 | Occ | Keep |
| W/features/details/BotPanel.tsx:95 | panel tab swap | `enter-fade` 150 | 10s | Reduce candidate (F20) |
| W/features/details/ChatsSection.tsx:302, 522, IdentitySection.tsx:67, FileRows.tsx:34, SearchPage.tsx:36 | chevrons, colours | 150 | | Keep |
| W/features/details/MemoryPage.tsx:330, 373, 448, RoutineNotices.tsx:38-102, RoutinesSection.tsx:80-404 | `enter-fade` / `enter-drop`, routines gated `in-data-[routines-ready]` | | Occ | Keep |
| W/features/details/ScreenPreview.tsx:159, connection/ui.tsx:104-105, voice/DictateControl.tsx:123 | `motion-safe:animate-status-pulse` | 2 s duty cycle | while live | Keep |
| W/features/voice/DictateControl.tsx:35, 39 | dictation pill from the mic's end | opacity + scale .97, 200 in / 150 out, origin right | Occ | Keep (correct origin, asymmetric) |
| W/features/voice/ConsentSheet.tsx:75 | progress fill | `scaleX` 200 `--ease-out` | Rare | Keep (compositor) |
| W/features/search/SidebarSearch.tsx:89 | search field open | `enter-fade` 200, not modality-gated | K / 10s | Change: add `data-pointer-motion` (F10) |
| W/features/settings/settings.css:23-48 | deep-link ring | opacity 650 × 2 `--ease-in-out`; reduced: one 1300 | Rare | Keep |
| W/features/settings/rows.tsx:140, DevicesSettings.tsx:84-85, DevicePush.tsx:110 | chevrons, `enter-rise` | | Occ | Keep |
| W/features/channels/*, connection/PairThisPhone.tsx:125, pwa/ReachBanner.tsx:73, onboarding/* | `enter-rise`, `enter-drop`, spinners, chevrons | 150-200 | Rare / Occ | Keep (onboarding spinners `motion-safe:animate-spin`: could be `visible-animate-spin`) |
| W/features/connectors/AppCard.tsx:98-99, AppsCallbackPage.tsx:100, ConnectAppsPage.tsx:159, 352, AppDetail.tsx:193, SignInViews.tsx:232 | "Connected" fade + check pop, view fades, chevrons | | Rare / Occ | Keep |
| W/features/rooms/NewRoomPage.tsx:126, 157, 160 | shadow, chevron, `enter-fade` | 150-200 | Occ | Keep |
| W/styles/index.css:36 | dock reduced-motion override (opacity only) | | | Keep |
| W/lib/hold.ts:52 | reads `--duration-hold` | | | Keep |

## Sessions created by this audit

`/tmp/openbots-ux/motionreview/sessions.log` lists every pairing link minted (one per browser run, against the shared server via `--web-port 5180`). Several early links expired before the browser used them, because they were minted before `heavy.sh` granted a slot; `inner.sh` now mints inside the slot. None of these sessions were signed out: telling them apart from other workers' sessions would mean guessing, and the brief forbids signing out other devices. The owner can revoke them by the timestamps in that log. No Bot, routine, setting or origin was created or changed.
