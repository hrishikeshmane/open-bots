# Grok Bot motion and visual-asset reference

Research note, 7 Nov 2026. It records what Grok Bot's motion **is** (numbers, formats, behaviour), so that
we can build **our own original** avatars and motion with a similar feel. Nothing here is a licence to reuse
Grok's art: no Grok asset, character, path, sprite or code is in this repo, and none should be. The only things
taken from the bundle are tiny numeric constants (durations, curve parameters, counts).

Sources:

- **A. Site:** `https://x.ai/bot`, loaded headless at 1440×900 and 390×844. The repo's
  `scripts/qa/browser.mjs` with chrome-headless-shell got a Cloudflare challenge page. A copy in `/tmp`
  that used Chrome for Testing (`--headless=new`, a normal desktop UA) got the real page. Screenshots are in
  `/tmp/grok-reference/site/`.
- **B. App:** the Grok Bot Electron bundle, read-only at `/tmp/grokbot-teardown/asar`. It was grepped
  and read, never run. Representative files are in `/tmp/grok-reference/app-assets/` (see `metadata.json` there).
- **C. OpenBots:** `packages/bot-ui/src/styles/theme.css`, `packages/bot-ui/src/avatar/BotAvatar.tsx`,
  `apps/bot-web/src/features/chat/rowMotion.ts`, `packages/bot-ui/src/lib/Sidebar.motion.ts`, and
  `docs/design/motion/` (AUDIT, PLANS).

## 1. Headline findings

1. **No Lottie. No Rive.** Neither the site nor the app ships a Lottie JSON, `.lottie`, `.riv`, bodymovin,
   lottie-web, dotLottie or Rive runtime. The page has no `window.lottie`, no `dotlottie-*` element and no Rive
   canvas. What the owner calls the "Lottie animation" is a **custom procedural avatar engine**. Grok calls the
   avatars "marks". Motion is authored as keyframes in seconds with a cubic-bezier per key, After Effects style
   (there is even a `workArea` field). JS evaluates them every frame and renders them as **inline SVG**,
   patching the existing nodes' `d`/`transform`/`cx`/`r`/`opacity` attributes in place rather than rebuilding
   the DOM.
2. **Frame rate.**
   - Engine default: `maxFrameRate` is **60**.
   - App: the mark wrapper passes **30 fps** unless the flag `sand_marks_60fps` is on (it is off by default).
     So most in-app marks tick at 30 fps.
   - Site: marks tick on every `requestAnimationFrame`. That was 117 frames in 2 s headless, which is the
     60 Hz cap there. At display rate this means 90/120 Hz on a fast display.
   - Clips are time-based, not frame-based, so any refresh rate plays them correctly.
3. **Tray avatars are sprites.** Each shape has a pre-rendered 29-frame face strip at 18 px (@2x 36 px):
   rest, blink, three glances. Frames are held for 18–75 ms.
4. **UI motion is CSS/WAAPI first.**
   - Durations come from a central token table, 90–320 ms for UI.
   - Springs are compiled to CSS `linear()` easings (32–48 samples) with a computed settle time, so they run as
     plain CSS/WAAPI animations.
   - In the main CSS, opacity and transform are animated far more than anything else. There is still a little
     height/width/grid animation.
   - The motion library (Motion/framer-motion) is used only for the sidebar pin grid's `layout` springs and inside
     xAI's design-system chunk.
5. **"Butter smooth" is restraint plus cheap frames, not a fancy runtime.** In the site trace, ~5 marks
   animating cost ≈0.8 ms of rAF JS + ≈0.6 ms of style, layout and paint per frame: a few percent of a 120 Hz
   (8.3 ms) frame. Everything else is short compositor-friendly transitions.

## 2. UI motion spec (app bundle)

### 2.1 Duration tokens

The app's JS token table:

| Token | ms | Token | ms |
| --- | --- | --- | --- |
| cursorFade, hintFade | 90 | rowEnter, cardToggle, reactionBump | 240 |
| menuRise, rowHoverReveal, hoverIntentDelay | 100 | paneCrossfade, sectionReveal | 260 |
| feedback, quickFade, cardToggleFadeIn | 120 | cardCollapse, reactionShift, motionSpringFast | 300 |
| rowReveal | 130 | widgetEnter | 320 |
| buttonHover, findBarEnter, hoverFade | 140 | cardStepEnterDelay | 380 |
| noticeFade, thumbHover | 150 | reactionPop | 500 |
| enter, fade, imageHover | 160 | spin | 700 |
| selectionSlide, imageLoadFade, trayEnter | 180 | glyphSpin, sendProgressSweep | 1000 |
| glyphSwap, noticeCollapse, revealDuration, reactionExit | 200 | runningSpin | 1200 |
| islandCollapse | 220 | bounce, shimmer / bounceReduced | 1400 / 1600 |
| cardToggleFade | 80 | sweep / breathe | 2200 / 2400 |

The CSS scale (`--cursor-duration-*`) is instant 50, fast 100, normal 150, slow 200, slower 300 and drawer 500 ms.
Under reduced motion, the fast spring easing (`motionSpringFastReducedDuration`) drops to 120 ms.

Durations seen in the CSS `transition`/`animation` declarations, by count:

| Duration | Count |
| --- | --- |
| .15s | 30 |
| .12s | 26 |
| .3s | 19 |
| .2s | 15 |
| .16s | 14 |
| .14s | 9 |
| .18s, .22s, .26s | 8 each |
| .38s | 5 |
| .5s, .7s, 90ms | 4 each |

Almost all UI motion is 100–300 ms.

### 2.2 Easings

Named CSS tokens:

| Token | Curve |
| --- | --- |
| `--panel-ease-out` | `cubic-bezier(.23,1,.32,1)` |
| `--ease-drawer` | `(.32,.72,0,1)` |
| `--ease-sharp` | `(.165,.84,.44,1)` |
| `--ease-heavy` | `(.645,.045,.355,1)` |
| `--ease`, `--ease-linear` | `ease`, `linear` |

`cubic-bezier` frequency in the app CSS (40 uses, 15 distinct):

| Curve | Uses | Character |
| --- | --- | --- |
| `(.2,0,0,1)` | 11 | emphasized decelerate (resize, reaction shift) |
| `(.22,1,.36,1)` | 8 | strong ease-out (glyph swap) |
| `(.23,1,.32,1)` | 5 | panel ease-out |
| `(.1,.9,.2,1)`, `(.16,1,.3,1)`, `(.4,0,1,1)`, `(.77,0,.175,1)` | 2 each | |
| `(.34,1.56,.64,1)` | 1 | the only CSS overshoot curve |

Named easings in CSS: `ease` ×38, `ease-out` ×18, `linear` ×12, `ease-in-out` ×2, `ease-in` ×1, and `steps(60,end)` ×1.

JS (WAAPI and Motion) adds Material/Tailwind's `(.4,0,.2,1)` ×27, `(.4,0,1,1)` ×12 (exits) and `(0,0,.2,1)` ×8,
plus `(.23,1,.32,1)` ×6, `(.22,1,.36,1)` ×5 and `(.32,.72,0,1)` ×5.

### 2.3 Springs

| Where | Config | Damping ratio | Settles (0.1%) |
| --- | --- | --- | --- |
| Sidebar pin grid (Motion `layout`, `y`) | stiffness 1000, damping 63, mass 1 | ≈1.0 (critical) | ≈220 ms |
| Onboarding flight | 175 / 26 | 0.98 | ≈530 ms |
| Onboarding, bouncy | 175 / 18.5 | 0.70 | ≈750 ms |
| Onboarding, soft | 100 / 20 | 1.0 | ≈690 ms |
| `motionSpringFast` (CSS `linear()`, 32 stops) | no overshoot | — | 300 ms |
| Reaction pop (`linear()`, 41 stops) | peaks 1.078 at 37.5% | ≈0.6 | 500 ms |
| Other pops (`{duration, bounce}` → `linear()`) | {.3, .15}, {.3, .3}, {.5, .3} | 0.85 / 0.7 / 0.7 | ≈390 / 470 / 790 ms |
| xds button icon (Motion) | visualDuration .25, bounce .25 | | |
| xds number roll | visualDuration = ms/1000, bounce .18 | | |

The pattern worth copying: a spring is described as `{duration, bounce}`, turned into stiffness and damping, sampled
into a CSS `linear()` easing, and given the settle time as its duration. It then runs as an ordinary transition or
WAAPI animation, which is compositor-eligible and interruptible. Only one surface (the pin grid) uses a JS spring.

### 2.4 Properties, keyframes, reduced motion, View Transitions

- **Keyframes:** 169 `@keyframes` in the main CSS. Of these, 114 animate opacity and 113 transform. Far fewer
  animate anything else: filter 8, background-position 5 (shimmer), height 5, clip-path 4, grid-template-* 7.
- **Transitioned properties:** opacity 53, background-color 51, transform 37, color 26, border-color 24 and
  box-shadow 12. Layout properties are still transitioned in a few places (width 12, height 9, padding 8,
  grid-template-rows 5, margin/top 6).
- **Common entrances:**
  - fade + `translateY(4px | 8px | -4px | -6px)`;
  - modal `scale(.97)` + fade, centred;
  - a pop that exits to `scale(.92)`;
  - blur-in `blur(2px)→0` with fade;
  - a typing-dots bounce of `-2px`.
- **Press:** `--ui-press-scale: .98`, which is 1 under reduced motion.
- **`will-change`** appears only 12 times, always as transform/opacity. It is used sparingly.
- **Reduced motion:** 13 `prefers-reduced-motion` blocks in the CSS, plus JS checks before every
  `element.animate`. Reduced motion keeps fades and removes travel and scale (`transform:none`), sets durations to
  `.01ms`, or uses a gentler variant (`bounceReduced` 1600 ms). Marks render one static pose.
- **View Transitions:** no `::view-transition` rules in the main app. They appear only in the xds commerce
  (top-up/checkout) flow: `document.startViewTransition`, skipped under reduced motion. Grok's own bundled React
  is 19.3.0.
- **Flags:**
  - `sand_transcript_compositor_layer` gates a compositor layer for the virtual transcript.
  - `glass_fps_monitor_config` (`min_fps`, `max_drops_per_interval`) is a runtime FPS monitor that reports
    dropped frames.
  - `renderer_slow_interaction_sentry_config` reports slow interactions.
  - Hardware acceleration is on by default on macOS and Windows, and the user can turn it off.

### 2.5 Surfaces

| Surface | How it moves |
| --- | --- |
| **Desktop-mount panel** (floating mark + composer) | Composer opens with opacity 180 ms, transform 260 ms, clip-path 260 ms and border-radius 160 ms, all `--panel-ease-out`, from `translateX(-28px)`. It closes faster: 140 / 160 / 160 ms with `visibility` delayed. The bot menu runs opacity 120 / transform 160 ms with origin bottom-left. Hover preview scales `.96→1` with a fade in 140 ms. History list slides with a height transition. The mark itself has transform 220 ms and filter 140 ms (drop-target lift). Send/capture buttons have transform 120 ms. Under reduced motion clip-path and transform are dropped. |
| **Sidebar** | The width variable animates (200 ms) only while `data-sidebar-animating` is set, and is 0 s otherwise. Pinned-bot grid uses Motion `layout` with the 1000/63 spring, plus opacity at 300 ms `(.1,.9,.2,1)` and a stagger of 300 ms. Rows reveal in 100–130 ms. |
| **Transcript / feed** | Rows enter in 240 ms. Card height changes are WAAPI `height` from→to, 200 ms `(.2,0,0,1)`, with `overflow: clip` during the animation. Section reveal is 260 ms on the fast spring. Reactions: pop 500 ms (overshoot 1.078), bump 240 ms, exit 200 ms `(.4,0,1,1)`, neighbours shift with `translate` FLIP 300 ms `(.2,0,0,1)`. Particle burst is 360 ms `(.23,1,.32,1)` with a 40 ms delay. |
| **Modals / dialogs** | Centred `scale(.97)` + fade; exit is a reversed, shorter animation. |
| **Menus, tooltips** (site, Tailwind) | Tooltip `scale(.96) translateY(2px)`; context menu `scale(.95) translateY(-4px)`. |
| **Loading** | Spinners at 700 / 1000 / 1200 ms linear, shimmer 1400 ms, "breathe" 2400 ms, typing-dots opacity `.35↔1` with a 2 px lift. |
| **Command palette** | No palette-specific motion was found in the hashed StyleX classes. It most likely uses the shared quick-fade / menu-rise tokens (100–120 ms). Not verified. |

## 3. The avatar ("mark") system

### 3.1 Shapes, colours, sizes

- **Shapes.** There are 25 shapes: blob, pebble, bean, egg, squircle, tablet, capsule, cylinder, hex, gem,
  crystal, wedge, shield, dome, arch, cloud, teardrop, leaf, square, sparkle, clover, flower, heart, house and
  star. A seasonal "pumpkin" is gated by `sand_pumpkin_2026`.
  - The pickers show subsets of 8 and 13, in rows of 5.
  - Internally the engine renders "bodies": blob→sphere, flower→starFlower, heart→heartChubby, star→star6.
  - Each body has its own eye layout (eye width/height/gap/vertical shift as fractions of the body).
- **Colours.** 11 saturated hues: black, brown, red, orange, yellow, green, cyan, blue, violet, magenta and gray.
  The default colour and shape are chosen by hashing the bot id (FNV-1a), so every bot looks distinct without
  any setup. A custom photo replaces the mark.
- **Look.** A solid body. The face is drawn as **cutouts or "ink"** (eyes are holes or dark strokes), not white
  eyes. The body is treated as a **3D object**: it has pitch/yaw/roll, and the eyes are projected onto it, so a
  turn moves the eyes across and around the silhouette. Shiny highlights appear in the tray sprites.
- **Sizes.** Seen in the app, by frequency: 24, 20, 32, 36, 16 and 64 px, then 10–80 px. Below **48 px** the
  engine switches to "compact" mode: idle uses a single calm clip.

### 3.2 Faces and states

- **Faces.** There are 9 faces: neutral, happy, surprised, inspecting (asymmetric eyes), sad, sleepy, squinted,
  calm and confused. Recipes also key `blink`. Timings:
  - face morph 280 ms;
  - lid morph 350 ms;
  - blink 260 ms on `cubic-bezier(.4,.06,.18,1)`.

  Face changes wait for a blink in progress to finish.
- **States.** There are 53 states in 5 groups:

  | Group | Count | States |
  | --- | --- | --- |
  | Lifecycle | 17 | idle, listening, thinking, streaming, searching, reading, working, coding, running, computing, controlling, waiting, blocked, finished, failed, sleeping, waking |
  | Reactions | 17 | happy, excited, laughing, proud, curious, playful, shy, surprised, suspicious, angry, confused, sad, drowsy, bored, scared, celebrate, approving |
  | Morphs | 13 | orbit, radar, progress, spawning, loading, dictating, sending, receiving, uploading, writing, alerting, bouncing, powering-down |
  | Product | 3 | humming, notifying, dragging |
  | Brand | 3 | logo, showcase, turntable |

- **How the states map:**
  - Each state picks a clip pool, an optional held face and an optional morph overlay.
  - `thinking` → idle body + "thinking" morph; `searching` → "radar"; `waiting` → "orbit".
  - All work states (reading, coding, running…) share one 6-clip "Working" pool.
  - `streaming` → 3 "Streaming" clips.
  - `blocked` holds for 120 s, then becomes drowsy.
  - `finished` plays a Done clip with a happy face, then returns to idle.
  - `waking` shows a surprised face for 1.6 s, then idle.
  - Clip pools are shuffled with a seed per bot, so two bots in the same state never move in sync.
  - A state or shape change keeps the mark animating for 1400 ms (1 ms under reduced motion) before it may settle.
- **Recipes.** There are 28 motion recipes, 1.4–10 s each. A summary is at
  `/tmp/grok-reference/app-assets/motion-recipes/_summary.json`.

  | Family | Count | Length | Movement |
  | --- | --- | --- | --- |
  | Idle | 3 | 4–6 s | yaw ±9–40°, occasional 360° turn, 2–3 blinks |
  | Working | 6 | 4–8 s | 360° flips on yaw or pitch, ±0.25 drift |
  | Streaming | 3 | 2.4–2.6 s | ±15–33° wobble |
  | Done | 3 | 1.8–3.7 s | squash .88–1.12, hops |
  | Blocked | 3 | 1.4–3 s | |
  | Rotation | 3 | 4–10 s | |
  | Logo | 2 | 4 s | |
  | Marketing | 4 | 4 s | |
  | Bodymoves | 1 | 5 s | |

  Across them there are 350 eased keys. The most common ease is `(.42,0,.58,1)`, After Effects' "easy ease"
  (105 of 350). The rest are bespoke overshoot curves (y2 up to 1.36).
- **Tracks.** position [x, y], rotation [pitch, yaw, roll] in degrees, squash or scale, zoom, lids and expression.
- **"Pokes"** are one-shot additive gestures layered on any clip:
  - spin: 0.9 s, +0.4 s per extra turn;
  - bounce: 0.62 s, lift 0.3, squash ±8–10%;
  - nod: 0.5 s, 16° pitch.

  On "happy", the mark spins 2 turns and bounces.
- **Gaze.** Optional pointer-follow gaze: a window `pointermove` listener aims the eyes.

### 3.3 Runtime

- Each mark runs its own rAF loop, throttled to `1000/maxFrameRate`.
- It **stops** when it is off screen (IntersectionObserver), when the tab is hidden, or when it has settled and is
  not playing.
- Under **reduced motion** or `isStatic`, it simulates 6 s and freezes that pose: a still, not a blank.
- Rendering writes SVG attributes in place through cached Attr nodes. Each frame costs style, layout and paint,
  but they are tiny.

### 3.4 Tray (menu bar)

- **Images.**
  - Static template glyph per shape: 16 / 32 px.
  - `working` glyph.
  - Face strip per shape: 29 frames of 18 px.
- **Blink:**
  - close 4 frames × 18 ms, closed 35 ms;
  - open 3 frames × 75 ms, with a 1.08 lid overshoot;
  - rest 2.8–5.5 s;
  - 14% chance of a double blink.
- **Glance** (left/right/up, 50% of cycles): rest 1.8–3.2 s, in 3 × 45 ms (smoothstep), hold 0.5–0.9 s, out 3 × 45 ms.

## 4. Site asset types (`x.ai/bot`)

| Type | What | Notes |
| --- | --- | --- |
| Inline SVG marks | 91 `<svg>`; `.grok-bot-mark` at 18–1061 px | Same engine as the app: path `d` rewritten every rAF. Measured 469 `d` writes and 113 circle/group writes per 2 s; 911 rAF callbacks and 180 frames in 3 s (≈5 marks). |
| CSS keyframes | `baby-grok-bot-*` mock-UI animations | Entry `translateY(8px) scale(.97)→0/1` in 280 ms `(.2,.9,.3,1.15)` (slight overshoot). Feature pop-in 420 ms. Mount fade 1000 ms `(.22,1,.36,1)`. Spinner 2400 ms linear. Receipt check 280 ms. Agent cursor 2600 ms. |
| Transitions | Tailwind defaults | 95 elements on `150ms (.4,0,.2,1)` colour transitions. |
| Video | One MP4 launch trailer, 1920×1080, **23.98 fps**, 106 s, loop | Below the fold, not autoplay; JPG poster. Media host blocks non-browser fetches, so it was not downloaded. |
| Images | WebP 1920×1280 (`cloud-agents-*.webp`) | Sample in `/tmp/grok-reference/site-assets/`. |
| Fonts | `XVF_Variable` woff2 (200–800), GeistMono Variable, `cursor-icons-16.woff2` icon font | |
| Not present | Lottie JSON, `.lottie`, `.riv`, `.webm`, canvas players, WASM | |

## 5. OpenBots today (for the same surfaces)

- **Tokens** (`theme.css`):
  - durations: press 140, hold 480, release 160, popover 180, enter 200, exit 150, color 150, reveal 150,
    sheet 420/280, panel 300/220, toast 400/200, spring 440, highlight 1200, attention 1600 ms;
  - travel 4 / 8 px; press scale .97 / .95; pop from .8;
  - easings: `--ease-out (.23,1,.32,1)` (the same curve as Grok's panel ease-out), `--ease-in-out (.77,0,.175,1)`,
    `--ease-drawer (.32,.72,0,1)`, and `--ease-spring` as `linear()` (damping 0.7, 440 ms, peak 1.046);
  - reduced motion zeroes travel and scale but keeps fades.
- **Primitives:**
  - `press` / `press-hold` (≈40 uses);
  - `enter-rise`, `enter-rise-lg`, `enter-drop`, `enter-fade`, `enter-pop`;
  - `fresh-highlight`, `attention-ring`;
  - `visible-animate-spin`, paused off screen through `observeVisibleAnimation`.
- **Feed:** arrivals use WAAPI (`apps/bot-web/src/features/chat/rowMotion.ts`): fade + rise, the outcome icon pops
  on the spring, and the list shifts with a translate FLIP (`Feed.tsx`). Streamed markdown blocks fade in at
  600 ms (T3 port).
- **Sidebar/roster:** T3's `Sidebar.motion.ts` FLIP glide. Roster rows run `opacity,scale` on `--duration-enter`.
- **Dialogs / palette:** T3 dialogs use centred `scale(.98)` + fade, 200 ms in and 150 ms out on `--ease-out`.
  The ⌘K palette was made instant (OPPORTUNITIES/PLANS 002).
- **Avatar:** `packages/bot-ui/src/avatar/BotAvatar.tsx`.
  - A static 40×40 SVG: 9 shapes (squircle, circle, arch, pill, flower, drop, hexagon, triangle, blob), white
    capsule or dot eyes, filled with the bot colour.
  - It has no states, blink, gaze, turn or reaction.
  - The only motion is `animate-bot-bob` (translateY -2 px, 1.6 s ease-in-out, infinite) on the 20 px avatar of
    the pending row.
  - **Note:** the file's own comment says the shapes come from "docs/hld/mockup.html's character set (Grok
    Bot's)". Several overlap Grok's set (blob, squircle, hex, arch, flower, drop/teardrop) and use similar
    capsule eyes. For the original-avatar goal, this set should be **redesigned**, not extended.
- **Tray:** none yet (no menubar app).

## 6. Gap table

| Surface | Grok | OpenBots today | What we should build |
| --- | --- | --- | --- |
| Avatar identity | 25 shapes × 11 colours, 3D-feeling body, face as cutouts, 9 faces | 9 static shapes, white eyes; derived from a Grok-referenced mockup | An **original** character system: our own silhouettes, face language and colours. Keep the idea of deterministic defaults from a hash of the bot id. |
| Avatar idle | Seeded clip pool, 4–6 s loops, 2–3 blinks per loop, occasional turn; 30 fps in app | none | Blink every 2.8–5.5 s (14% doubles), a slow 4–6 s sway of a few degrees, seeded phase per bot. Only for avatars ≥ 24 px in view. |
| Working / thinking / streaming | Distinct clip pools and morph overlays (radar, orbit, progress) | 2 px bob on the pending-row avatar only | 3–4 states (idle, thinking, working, done/blocked) with clearly different rhythm: working is a faster loop, done is a squash-hop + happy face, blocked droops. One "poke" API (bounce/spin/nod) for reactions. |
| Faces | 9 faces, morph 280 ms, blink 260 ms | none | 5–6 original faces with 250–300 ms morphs and a 250 ms blink with a slight overshoot on reopening. |
| Tray / menubar | 29-frame sprite strips, 18 px, blink + glance | none | If we ship a Mac menubar: pre-render our avatar into a small sprite strip at build time; drive it with timed frame holds, no live renderer. |
| Feed arrivals | 240 ms rows, height WAAPI 200 ms `(.2,0,0,1)`, reaction pop 500 ms | WAAPI rise/fade, outcome pop, FLIP shift | At parity. Optional: an emphasized-decelerate token `(.2,0,0,1)` for resize and shift; pop overshoot ≤1.08. |
| Composer / panel | Clip-path + transform reveal, 160–260 ms, faster close | instant grow (correct), Send/Stop swap | Optional: a clip-path reveal for the expanded composer on desktop. Keep typing growth instant. |
| Sidebar | Width animates only while toggling; Motion layout spring (≈220 ms, critical) for pins | T3 FLIP glide; panel toggles instant | At parity. If pins get a grid: a FLIP with a critically damped `linear()` spring of ≈220 ms. |
| Modals | `scale(.97)` + fade | `scale(.98)` + fade, 200/150 ms | At parity. |
| Spring tooling | `{duration, bounce}` → `linear()` + settle duration | one hand-made `--ease-spring` | A tiny TS helper that generates `linear()` springs + durations (build time or module init), so we can tune by duration and bounce. |
| Perf telemetry | runtime FPS monitor, slow-interaction reports, compositor-layer flag | trace via `scripts/qa/browser.mjs` | A dev-only FPS/long-frame meter during streaming; a trace check in QA. |
| Reduced motion | Fades kept, travel/scale dropped; marks freeze on a natural pose | same policy for UI | Avatars: a static "resting" pose (eyes open, no sway); state still readable through face and colour. |

## 7. Recommendation for OpenBots

### 7.1 Format and library

- **Lockfile status.** `vendor/t3code/pnpm-lock.yaml` has **no** `lottie-web`, `@lottiefiles/*`,
  `@rive-app/*`, `motion` or `framer-motion`. T3 web's only animation-related dependency is `canvas-confetti@1.9.4`
  (plus `react-native-reanimated@4.7.1` for mobile). React is 19.3.0. Under the rule that we only use
  dependency versions already in T3's lockfile, **Lottie, dotLottie, Rive and Motion are all out**.
- **They are also the wrong fit on merit:**
  - lottie-web is a ~250 KB-minified JS player that runs the same main-thread SVG/canvas work, one instance per
    avatar.
  - dotLottie and Rive add a WASM runtime of hundreds of KB plus a canvas per instance. A roster shows dozens of
    avatars.
  - Grok itself, with an animation team authoring in After Effects, **chose not to ship Lottie**. It converts the
    motion into compact keyframe data and renders it with ~1 ms of JS per frame.
- **Recommended: CSS/SVG + WAAPI, with our own small avatar module in bot-ui** (pure TypeScript, no dependency):
  1. Original avatar art as SVG. Ideally the body is one path and the eyes are separate groups.
  2. State motion as data: per state, a few keyframe tracks in seconds with a cubic-bezier per key. Designers can
     still author in After Effects or Figma and export the numbers.
  3. Playback:
     - **Default path:** run the cheap layers as WAAPI/CSS animations on HTML wrappers:
       - whole-body sway/hop/squash as `transform` on a `<span>` wrapper;
       - blink as `transform: scaleY` on the eye group;
       - state crossfades as `opacity`.

       WAAPI and CSS animations of `transform`/`opacity` on HTML elements run on the compositor, so they stay
       smooth even when the main thread is busy rendering a stream.
     - **Rich path (optional, later):** for large avatars (≥ 48 px: details header, onboarding, empty states), a rAF
       renderer like Grok's that writes SVG attributes in place. Cap it at 30–60 fps, stop it off screen, in hidden
       tabs and once settled, and run it for one or two avatars at a time.
  4. Defaults from a hash of the bot id: shape, colour, idle phase and clip order, so bots never sync up.
  5. Reduced motion: a static resting pose; state is shown by face and badge.

  The existing tokens (`--ease-out`, `--ease-spring`, `enter-*`, `observeVisibleAnimation`) already cover the UI
  side. Add a `linear()` spring generator rather than a motion library.

### 7.2 What "90/120 Hz smooth" requires in practice

- **Only compositor properties move:** `transform` (translate, scale, rotate), `opacity`, and sparingly `filter`.
  Do not animate width, height, top, margin, padding, grid-template or box-shadow per frame. For size changes use
  FLIP (measure, then animate `transform`) or a one-shot WAAPI height with `overflow: clip`, as Grok does for cards.
  Keep that to rare, short (≤ 200 ms) cases.
- **Declare the animation, don't drive it.** CSS transitions and WAAPI with `linear()` springs let the compositor
  interpolate at the display's refresh rate (60, 90 or 120 Hz) with no JS per frame. Durations are in ms, never in
  frames, so a 120 Hz display gets twice the frames for free.
- **Keep the main thread free while streaming:**
  - batch token and markdown updates to at most one commit per frame (we already rAF-batch rows);
  - no rAF-driven avatar animation in the chat while a reply streams: use the compositor-only avatar layers;
  - no `transition: all`;
  - no animated `backdrop-filter` over large areas;
  - no endless repainting pulses: duty-cycle them (`steps()`) or pause them off screen.
- **Use few layers.** `will-change: transform` only on elements that are about to animate, removed afterwards (Grok
  has 12 in all its CSS). One compositor layer for the scroller is fine (Grok gates one behind a flag).
- **Measure.** A `scripts/qa/browser.mjs` trace during a streamed reply should show no long tasks over 50 ms and
  ≈1 frame per vsync. Add a dev FPS meter (like Grok's `glass_fps_monitor`) that logs dropped frames during
  streaming. On Electron, keep hardware acceleration on.
- **Restraint is most of the feel.** UI motion is 100–300 ms with a fast ease-out start. Closing is faster than
  opening. Overshoot is at most ~1.08, and only on pops. Rare moments get personality (reactions, done-hop), and
  frequent actions (menus, palette, typing) get little or none.
