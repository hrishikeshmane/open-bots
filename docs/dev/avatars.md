# Avatars

Every Bot avatar is a character: one body in the Bot's colour and two eyes, animated with Lottie. Everything is in `packages/bot-ui/src/avatar/`; the look a Bot stores (`avatar.shape`,
`avatar.color`) and the palette are bot-kit's (`domain/primitives.ts`, `bots/avatar.ts`).

## Two families, one switch

| Family | Characters | Drawn as |
| --- | --- | --- |
| `pixel` (shipped) | 20 creatures and objects of our own | a few shapes each, filled cell by cell on a 24×24 grid; a shadow side, a highlight band and a fine grain over the body; ink eyes two cells wide and three tall, each with a white glint; eased motion at 24 frames a second, every frame snapped to whole cells |
| `flat` | the 9 flat shapes of the first design | paths on a 40-unit grid, white pill eyes, eased motion at 60 |

`AVATAR_FAMILY` in `packages/bot-kit/src/domain/primitives.ts` is the one switch. It picks the
family the picker offers and every avatar draws. A stored shape of the other family stays valid
forever and draws as its counterpart (`AVATAR_COUNTERPARTS`), so no Bot on disk needs rewriting.
After changing it, run the tests: nothing else needs editing.

## The files

| File | What it is |
| --- | --- |
| `art.ts` | The pixel drawings, as data: each character's shapes (ellipses, rounded rectangles, polygons) in grid units and where its eyes are, plus how they are filled and shaded. Only the generator runs it. |
| `characters.ts` | Every character as the app reads it: the pixel bodies and form from `generated/pixel.ts`, each flat character's path, the eyes, and the grain (made per character on first use). |
| `motion.ts` | The motion, as data: each state's pose, intro, loop, beats and leave, and the reactions, per family. |
| `still.ts` | A character in a pose as plain geometry. The still avatar, the sheet and the generator all use it. |
| `segments.ts`, `lottie.ts`, `files.ts` | The timeline (every clip of every state as a named segment) and the Lottie JSON built from it. |
| `generate.mjs` | Writes `generated/pixel.ts` (each pixel character's cells, body and form), `generated/<id>.json` and `generated/index.ts`. Nobody edits those by hand. |
| `performer.ts` | Which frame to show at a given time: state changes, beats with seeded rests, loops. Pure. |
| `player.ts`, `clock.ts` | Plays an avatar with the vendored player (`../vendor/lottie-light.js`): every avatar sleeps on one clock with one timer, and wakes only when its drawing changes or its next beat starts. |
| `painter.ts` | How a pixel avatar's frame reaches the screen: a worker copies it into a canvas from a sheet the browser drew once from the svg, so a frame costs the page's main thread one message. It runs only where its pixels are proven (`provenHere`: Chromium, 1x or 2x, a software raster, a box on whole device pixels, a colour of the avatar's own); elsewhere, and for any frame not in a sheet yet, the svg draws. |
| `machine.ts` | The state shown for the state asked (a finished run shows `done`, then `idle`). |
| `BotAvatar.tsx` | The component. Its props and ref are the public API. |
| `sheet.mjs` | The character sheet, as one HTML page. |

## Changing a character or its motion

1. Edit `art.ts` (a pixel drawing), `characters.ts` (a flat one) or `motion.ts`.
2. `node packages/bot-ui/src/avatar/generate.mjs` (the web's animations), then
   `node apps/bot-mobile/scripts/sync-avatar-art.mjs` (the phone's copy, compiled from those files).
3. Look at it: `node packages/bot-ui/src/avatar/sheet.mjs --out /tmp/sheet.html`, then
   `node scripts/qa/browser.mjs --url file:///tmp/sheet.html --screenshot /tmp/sheet.png`.
   `--view families` puts both families side by side; `--view strips --shapes kit,squircle` lays
   every clip out frame by frame (`--states idle,done` for fewer); `--view live` plays the generated Lottie files with the vendored
   player (`?segment=done/cheer&frame=3` holds one frame). In a dev build, `/dev/avatars` shows
   every state at every size in the app itself.
4. Measure it when the motion or the player changed: `node scripts/qa/avatar-perf.mjs --slug <bot>`
   against the production build, after `scripts/qa/bots-scale.ts` has made a roster. It compares
   the animation on and off in alternating runs.
5. After a change to the player, `painter.ts` or the stage's markup in `BotAvatar.tsx`, prove the
   canvas still draws the svg's pixels: `node scripts/qa/avatar-paint-identity.mjs` (exit 0 means
   every drawing matched; the worst pair's image is written when one does not), and in the running
   app with `node scripts/qa/avatar-paint-real.mjs` (a build made with `OPEN_BOTS_AVATAR_PROBE=1`).
   Both take `--gpu` for the GPU raster path, where the painter is off because the pixels differ.

`npm run check` fails when either generated output is stale (`scripts/check-avatars.mjs`), and a
bot-ui test compares the files on disk with what the generator writes.

## What the component does

- **API:** `shape`, `color`, `seed`, `size`, `state`, `label`, `className`, and `ref.react(name)`.
  States: `idle`, `working`, `needs-you`, `done`, `asleep`, `failed`. Reactions: `pop`, `nod`,
  `hop`, `wiggle`, `spin`.
- **Tiers by size:** under 20 px one still svg and never a player; 20 to 47 px still unless a
  `state` is given; from 48 px it idles unasked and a click pokes it.
- **Colour:** one animation per character, never one per colour. The body's fill carries a class
  and the player points it at `currentColor`. A pixel body's form is black and white at low alpha
  over it (`PAINT` in `still.ts`: shadow 18%, light 20%, grain 7%), so it suits all 12 colours in
  both themes. The eyes are ink (`EYE_INK`) with white glints, at least 3.5:1 against every colour
  (a test checks).
- **Form and grain:** the Lottie files carry the body and the eyes only. After loading, the player
  lays the form (shadow, light, grain) into the body's own group (`dressAnimation` in `lottie.ts`).
  It moves with the body, never animates, and no frame touches it. The grain is static: half-cell
  flecks from a noise seeded by the character's id, the same on every screen.
- **Detail by size:** `detailOf` in `still.ts` keeps the grain from 2 device pixels a cell (48 px
  on a 1x screen, 24 on a 2x), where a half-cell fleck covers a whole device pixel: smaller, it
  reads as dirt and still costs raster time. Glints show from 48 px (`GLINT_FROM`).
  On a row avatar a glint would show and hide with every blink for a pixel or two, and with a
  sidebar of them that doubled what the page repaints (measured with
  `scripts/qa/avatar-perf.mjs --paint`). For the same reason a row's blink shuts and opens in one
  step each (`blink-small`); from 48 px it closes in two.
- **Loading:** the player script and each character's animation are separate chunks, fetched when
  an avatar first comes into view. Until the player has drawn a frame, and whenever motion is off,
  the avatar is the still drawing of the same pose, so the first paint never waits.
- **Rest costs nothing:** between beats an avatar has one timer and no frame callback. Off screen
  or in a hidden tab it holds its pose.
- **A frame costs almost nothing:** an svg change makes the browser repaint and re-layer the page
  (1 to 3 ms each). For the pixel family, where it is proven (Chromium rasterising in software at 1x or 2x; not on a GPU raster path, where the pixels differ), `painter.ts` copies each drawing
  the avatar shows into a sheet once, when the page is idle (the svg's own markup, rasterised by the browser at the
  stage's exact size) and a worker draws frames from it into a canvas over the stage. The svg
  shows a frame until its drawing is in a sheet, and the canvas takes over only after the worker
  has drawn it, so a frame is never late or different. Proven pixel for pixel by
  `node scripts/qa/avatar-paint-identity.mjs` (every drawing of every pixel character, 20 to 96 px,
  1x and 2x, light and dark); run it after changing the player, the painter or the stage's markup. Reduced motion (Settings ›
  Motion, or the computer's own setting) shows the state's still frame.
- **Motion stays on the grid:** the pixel family's keys ease (`motion.ts`). The generator samples
  every frame at 24 a second and snaps it: moves and looks to whole cells, a squash to whole
  steps of 1/24, a turn to a quarter. Each frame is a hold, and each animation lists the frames
  where anything changes (`changes`), so the player draws only those. A blink closes in two frames
  and snaps open; the working loop bobs a cell with no squash, because it runs as long as a Bot
  works. A change of state is one blink: the old face closes (`leave`), the look moves behind the
  closed lids, and the new face opens (`enter`).
- **Pixel art stays crisp:** `shape-rendering: crispEdges` always, and where it costs under 15% of
  the box the art is drawn at a whole number of device pixels per cell (28 px draws at 24, 52 at 48).
  To judge small sizes, screenshot at a true 1:1 scale: `scripts/qa/browser.mjs` emulates a phone
  for windows under 768 px wide, which scales a page with no viewport meta and blurs the result.

## On the phone

The phone app (`apps/bot-mobile`) plays the same animations with no Lottie player and no new
dependency: the Lottie files move only a few properties (the spin's and the rig's turn, the rig's
position and scale, the look, each eye's rect, the opacity of the open, happy and glint groups),
so `apps/bot-mobile/scripts/sync-avatar-art.mjs` compiles them and the phone evaluates them itself.

| File (in `apps/bot-mobile/src/avatar/`) | What it is |
| --- | --- |
| `tracks.ts` | Written by the sync script from `generated/<id>.json`: each family's key times and eases once (one timeline per family), each property's values as a palette and an index per key (shared where every character has the same), the markers as the segment table, `changes`, and each character's still drawing (body, form, eyes) from `still.ts`. About 33 kB of motion plus the art the phone already carried. |
| `evaluate.ts` | (character, frame) to the matrices, eye rects and opacities the svg draws, by lottie-web's rules (holds, cubic-bezier eases, translate · rotate · scale · anchor). Pure. |
| `motion.ts`, `segments.ts`, `performer.ts`, `machine.ts` | bot-ui's, copied by the sync script as they are: the same states, beats with seeded rests and loops with per-Bot phase. bot-mobile does not depend on bot-ui: that package brings web dependencies (Base UI, KaTeX, react-markdown, lucide) that `setup:mobile` would then install, and its avatar folder also holds the web player and the vendored lottie-web. A copy with a staleness check keeps the phone's install as it is. |
| `clock.ts` | One clock for every avatar: one frame loop while any avatar is mid-clip, one timer for the earliest resting avatar's next beat (none per avatar), a draw only when the shown frame changes (`changes` for the pixel family). Paused while the app is not in front. Pure; `runtime.ts` gives it React Native's frames, timers and AppState. |
| `preference.ts`, `viewport.ts` | Reduce Motion (`AccessibilityInfo`) and which rows a list has in view, as stores. |

`components/Avatar.tsx` draws a frame with react-native-svg on the animation's canvas (the grid plus
its margin, reaching past the avatar's box as the web's stage does). Tiers are the web's: under
20 pt still, 20 to 47 pt still unless a `state` is given (every roster row gives one), from 48 pt
(the pinned faces) idle with the fuller beats. Unlike the web, glints show at every size: on a 2x or
3x phone a row's cell is 4 to 6 device pixels, and the web dropped them for repaint cost in a
browser, which does not apply. A row scrolled out of view, a screen under another (navigation
blur), the app in the background, and Reduce Motion all hold the state's still pose.
`components/avatarArt.ts` (every state's still, from `still.ts`) is the tests' reference only: a
test holds each state's pose frame to it, another holds every compiled value to the Lottie files
for all characters, and `--check` keeps all of it current (`npm run check` runs it).
