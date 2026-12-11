# Avatars

Every Bot avatar is a character: one body in the Bot's colour and two white eyes, animated with
Lottie. Everything is in `packages/bot-ui/src/avatar/`; the look a Bot stores (`avatar.shape`,
`avatar.color`) and the palette are bot-kit's (`domain/primitives.ts`, `bots/avatar.ts`).

## Two families, one switch

| Family | Characters | Drawn as |
| --- | --- | --- |
| `pixel` (shipped) | 20 creatures and objects of our own | 12×12 grids of cells, eyes one cell wide and two tall, frame-stepped at 12 frames a second |
| `flat` | the 9 flat shapes of the first design | paths on a 40-unit grid, pill eyes, eased motion |

`AVATAR_FAMILY` in `packages/bot-kit/src/domain/primitives.ts` is the one switch. It picks the
family the picker offers and every avatar draws. A stored shape of the other family stays valid
forever and draws as its counterpart (`AVATAR_COUNTERPARTS`), so no Bot on disk needs rewriting.
After changing it, run the tests: nothing else needs editing.

## The files

| File | What it is |
| --- | --- |
| `characters.ts` | The art, as data: each pixel character's 12 rows, each flat character's path, and where the eyes are. The one source. |
| `motion.ts` | The motion, as data: each state's pose, intro, loop and beats, and the reactions, per family. |
| `still.ts` | A character in a pose as plain geometry. The still avatar, the sheet and the generator all use it. |
| `segments.ts`, `lottie.ts`, `files.ts` | The timeline (every clip of every state as a named segment) and the Lottie JSON built from it. |
| `generate.mjs` | Writes `generated/<id>.json` and `generated/index.ts`. Nobody edits those by hand. |
| `performer.ts` | Which frame to show at a given time: state changes, beats with seeded rests, loops. Pure. |
| `player.ts` | Draws frames with the vendored player (`../vendor/lottie-light.js`); one `requestAnimationFrame` loop for every avatar. |
| `machine.ts` | The state shown for the state asked (a finished run shows `done`, then `idle`). |
| `BotAvatar.tsx` | The component. Its props and ref are the public API. |
| `sheet.mjs` | The character sheet, as one HTML page. |

## Changing a character or its motion

1. Edit `characters.ts` or `motion.ts`.
2. `node packages/bot-ui/src/avatar/generate.mjs` (the web's animations) and
   `node apps/bot-mobile/scripts/sync-avatar-art.mjs` (the phone's still copy).
3. Look at it: `node packages/bot-ui/src/avatar/sheet.mjs --out /tmp/sheet.html`, then
   `node scripts/qa/browser.mjs --url file:///tmp/sheet.html --screenshot /tmp/sheet.png`.
   `--view families` puts both families side by side; `--view strips --shapes kit,squircle` lays
   every clip out frame by frame; `--view live` plays the generated Lottie files with the vendored
   player (`?segment=done/cheer&frame=3` holds one frame). In a dev build, `/dev/avatars` shows
   every state at every size in the app itself.
4. Measure it when the motion or the player changed: `node scripts/qa/avatar-perf.mjs --slug <bot>`
   against the production build, after `scripts/qa/bots-scale.ts` has made a roster. It compares
   the animation on and off in alternating runs.

`npm run check` fails when either generated output is stale (`scripts/check-avatars.mjs`), and a
bot-ui test compares the files on disk with what the generator writes.

## What the component does

- **API:** `shape`, `color`, `seed`, `size`, `state`, `label`, `className`, and `ref.react(name)`.
  States: `idle`, `working`, `needs-you`, `done`, `asleep`, `failed`. Reactions: `pop`, `nod`,
  `hop`, `wiggle`, `spin`.
- **Tiers by size:** under 20 px one still svg and never a player; 20 to 47 px still unless a
  `state` is given; from 48 px it idles unasked and a click pokes it.
- **Colour:** one animation per character, never one per colour. The body's fill carries a class
  and the player points it at `currentColor`.
- **Loading:** the player script and each character's animation are separate chunks, fetched when
  an avatar first comes into view. Until the player has drawn a frame, and whenever motion is off,
  the avatar is the still drawing of the same pose, so the first paint never waits.
- **Rest costs nothing:** between beats an avatar has one timer and no frame callback. Off screen
  or in a hidden tab it holds its pose. Reduced motion shows the state's still frame.
- **Pixel art stays crisp:** `shape-rendering: crispEdges` always, and where it costs under 15% of
  the box the art is drawn at a whole number of device pixels per cell (28 px draws at 24).
  To judge small sizes, screenshot at a true 1:1 scale: `scripts/qa/browser.mjs` emulates a phone
  for windows under 768 px wide, which scales a page with no viewport meta and blurs the result.
