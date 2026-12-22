# Performance: OpenBots against T3 Code's own web app

The owner's bar: "performance like T3 Code". This page has the measured table, the reasons for
each gap that is left, and how to measure again. `scripts/qa/perf.ts` (described in
[qa.md](qa.md#speed-scriptsqaperfts)) times bot-web builds against each other.
`scripts/qa/perf-vs-t3.ts` times bot-web against the reference.

## What is compared

- **The reference** is T3 Code's own web client, the `client/` folder of the pinned server's
  release archive (`t3-pin.json`, the same tag as `vendor/t3code`). The pinned server serves it on
  its own port, the way a person running T3 Code gets it. We do not build `vendor/t3code/apps/web`
  from source: that would need a `pnpm install` inside `vendor/`, which the rules forbid. The
  archive's client is T3's production build of the same commit.
- **OpenBots** is a bot-web build (`apps/bot-web/dist`), served by the launcher's own static
  handler (`apps/openbots/src/static.mjs`).
- **Both run on one private stack with the same data.** The stack is one launcher and one server,
  with its own state dir and ports, and the fake agent. The data is 30 Bots (30 projects and their
  pinned home chats in the reference's sidebar), with chats of 6, 200 and 2,000 messages. Each app
  gets its own headless Chrome at 1440x900, paired once. Runs alternate between the apps, so the
  machine's noise favours neither. Each row is the median of 3 runs, with the range in brackets.

## How to run it

```sh
. <your env>                                   # OPEN_BOTS_DEV_DIR and a private port block
node scripts/ws.mjs build @open-bots/bot-web
node scripts/qa/perf.ts --bots 30 --only load --runs 1 --profiles fast --keep-running --state "$OPEN_BOTS_DEV_DIR"   # seeds once, ~9 min
node scripts/qa/perf.ts --bots 30 --chats 200 --only load --runs 1 --profiles fast --keep-running --state DIR   # or: a long history, ~12 min
node scripts/qa/perf-vs-t3.ts --runs 3                                  # ~15 min, every row but panel and memory
node scripts/qa/perf-vs-t3.ts --runs 3 --only panel                     # the Bot panel's first open (OpenBots builds only)
node scripts/qa/perf-vs-t3.ts --runs 3 --only memory                    # 3 x 10 min, both apps at once
node scripts/qa/perf-vs-t3.ts --runs 3 --only load,routes --net 20,40   # over an emulated 20 Mbps / 40 ms link
node scripts/qa/perf-vs-t3.ts --runs 3 --only typing --typing-trace DIR  # and a style-invalidation trace per app
                                       # (also --typing-mutations, --cpu-profile DIR, --reduced-motion)
node scripts/qa/perf-vs-t3.ts --runs 2 --only load --load-profile DIR    # a CPU profile of each chat load (read with perf-profile.mjs)
```

`--web label=DIR` (repeatable) measures other bot-web builds beside the reference, for example
`--web main=/tmp/main-dist --web branch=apps/bot-web/dist`. `--no-reference` leaves the reference
out. The script reads `perf-seed.json` from the state dir and writes no turn, so both apps see the
same chats. It prints a Markdown table, and writes `perf-vs-t3.json` to `--out`. It never touches
ports 3773/3774 or the shared dev stack. A stopped run still closes its Chromes.

What each row times is listed in the header of `scripts/qa/perf-vs-t3.ts`. In short:

- **load** is a cold load (no HTTP cache, Cache Storage, service worker or IndexedDB: a first
  visit after pairing) and a warm load (a reload) of the 200-message chat.
- **routes** are cold loads of home and Settings.
- **switch** is a tap on the sidebar row of another chat, until that chat's last message is in
  view.
- **walk** is a tap on each of twenty Bots in turn, until that chat's last message is in view, then
  the JS heap and DOM nodes after a forced GC (needs a state seeded with `--chats`).
- **settings** is a tap on Settings, until its page shows.
- **sidebar** checks that every row is in the DOM, then counts its DOM nodes and times its frames
  while it scrolls.
- **typing** is 40 keys into the composer, 35 to 55 ms apart on a fixed clock (the same for every
  app): the time from each key to the next frame.
- **panel** (OpenBots builds only: the reference has no Bot panel) is a tap on the chat's panel
  pill until the panel shows the Bot's name: 300 ms after a cold load, the same with a mouse
  resting on the pill first, and 6 s after a load.
- **idle** is 30 s (`--idle-ms`) with the chat open: the page's main-thread time per second, and the CPU of the
  server's processes and of the rest of the launcher, from `/proc`.
- **start** is `openbots stop`, then `openbots start`.
- **memory** is ten minutes of switching chats, opening Settings and typing, then the JS heap and
  DOM nodes after a forced GC.

## The table (2026-12-16, `main` 3cfb2eb6)

48-core Linux host shared with other work: load average 14 at the start, 9 at the end. 30 Bots, 3
interleaved runs, the median with the range in brackets. "x" is OpenBots divided by the reference;
"(ranges overlap)" means the two apps are not measurably different on that row. Raw output of
`perf-vs-t3.ts --runs 3`:

| metric | reference | main | main / reference |
| --- | --- | --- | --- |
| load cold, 200-message chat: first contentful paint (ms) | 32 (24–36) | 36 (32–36) | 1.1x (ranges overlap) |
| load cold, 200-message chat: sidebar's first row (ms) | 1277 (1263–1313) | 742 (741–836) | 0.6x |
| load cold, 200-message chat: last message in view (ms) | 1534 (1500–1574) | 1284 (1244–1361) | 0.8x |
| load cold, 200-message chat: interactive (ms) | 1679 (1646–1752) | 1284 (1244–1361) | 0.8x |
| load cold, 200-message chat: long task time (ms) | 986 (947–1065) | 351 (295–406) | 0.4x |
| load cold, 200-message chat: JS files fetched (count) | 126 (126–126) | 24 (24–24) | 0.2x |
| load cold, 200-message chat: JS decoded (kB) | 9030 (9030–9030) | 6652 (6652–6652) | 0.7x |
| load cold, 200-message chat: JS transferred (kB) | 3027 (3027–3027) | 1945 (1945–1945) | 0.6x |
| load cold, 200-message chat: script (ms) | 902 (883–979) | 774 (752–840) | 0.9x |
| load cold, 200-message chat: main-thread tasks (ms) | 1377 (1371–1482) | 1149 (1102–1228) | 0.8x |
| load warm, 200-message chat: first contentful paint (ms) | 20 (20–24) | 16 (16–20) | 0.8x (ranges overlap) |
| load warm, 200-message chat: sidebar's first row (ms) | 1092 (1087–1112) | 730 (540–774) | 0.7x |
| load warm, 200-message chat: last message in view (ms) | 1092 (1087–1112) | 1336 (972–1353) | 1.2x (ranges overlap) |
| load warm, 200-message chat: interactive (ms) | 1493 (1485–1547) | 1336 (972–1353) | 0.9x |
| load warm, 200-message chat: long task time (ms) | 1143 (1121–1194) | 392 (383–416) | 0.3x |
| load warm, 200-message chat: JS files fetched (count) | 126 (126–126) | 24 (24–24) | 0.2x |
| load warm, 200-message chat: JS decoded (kB) | 9030 (9030–9030) | 6652 (6652–6652) | 0.7x |
| load warm, 200-message chat: JS transferred (kB) | 0 (0–0) | 0 (0–0) |  |
| load warm, 200-message chat: script (ms) | 899 (887–907) | 758 (677–768) | 0.8x |
| load warm, 200-message chat: main-thread tasks (ms) | 1552 (1487–1565) | 1201 (1124–1257) | 0.8x |
| route home, cold: content (ms) | 1145 (1109–1195) | 717 (667–725) | 0.6x |
| route home, cold: interactive (ms) | 1145 (1109–1195) | 717 (667–725) | 0.6x |
| route home, cold: JS files fetched (count) | 124 (124–124) | 17 (17–17) | 0.1x |
| route home, cold: JS decoded (kB) | 8584 (8584–8584) | 5652 (5652–5652) | 0.7x |
| route home, cold: script (ms) | 689 (689–699) | 597 (580–627) | 0.9x |
| route Settings, cold: content (ms) | 920 (900–950) | 567 (545–603) | 0.6x |
| route Settings, cold: interactive (ms) | 1088 (1066–1148) | 756 (722–793) | 0.7x |
| route Settings, cold: JS files fetched (count) | 149 (149–149) | 11 (11–11) | 0.1x |
| route Settings, cold: JS decoded (kB) | 9040 (9040–9040) | 5121 (5121–5121) | 0.6x |
| route Settings, cold: script (ms) | 634 (609–641) | 533 (526–568) | 0.8x |
| open 6-message chat, first time (ms) | 181 (176–181) | 107 (104–122) | 0.6x |
| switch to the 200-message chat (ms) | 104 (103–107) | 79 (76.9–81.6) | 0.8x |
| switch to the 6-message chat (ms) | 64.5 (63.5–68.5) | 45.7 (45–54.6) | 0.7x |
| open 2,000-message chat, first time (ms) | 243 (235–243) | 138 (134–145) | 0.6x |
| open 2,000-message chat, first time: long task time (ms) | 157 (152–162) | 0 (0–0) | 0x |
| open Settings, first time (ms) | 120 (118–125) | 99.4 (95.7–103) | 0.8x |
| open Settings, first time: long task time (ms) | 104 (102–106) | 99 (95–102) | 1x (ranges overlap) |
| open Settings, again (ms) | 90.4 (82.2–121) | 69.8 (69–100) | 0.8x (ranges overlap) |
| open Settings, again: long task time (ms) | 88 (80–118) | 69 (69–100) | 0.8x (ranges overlap) |
| sidebar, cold load: all 30 rows in the DOM (ms) | 1115 (1062–1175) | 687 (677–693) | 0.6x |
| sidebar: DOM nodes | 1522 (1522–1522) | 1071 (1071–1071) | 0.7x |
| sidebar: scroll frame p95 (ms) | 17.2 (17.2–17.3) | 17.2 (17.1–17.2) | 1x |
| sidebar: scroll frames over 25 ms (count) | 0 (0–0) | 0 (0–0) |  |
| typing in the composer: key to frame p50 (ms) | 5.2 (5.1–6.3) | 4.7 (4.2–5.3) | 0.9x (ranges overlap) |
| typing in the composer: key to frame p95 (ms) | 17.5 (17.4–18.3) | 17.3 (17.2–17.4) | 1x (ranges overlap) |
| typing in the composer: keys seen (count) | 40 (40–40) | 40 (40–40) | 1x (ranges overlap) |
| idle, chat open: page main-thread time (ms per s) | 10.1 (9.5–10.2) | 26.6 (25.5–28.7) | 2.6x |
| idle, chat open: page script (ms per s) | 1.5 (1.1–1.5) | 2.4 (1.9–2.5) | 1.7x |
| idle, chat open: page style and layout (ms per s) | 0.1 (0–0.1) | 1.5 (1.5–1.5) | 26x |
| idle, chat open: server CPU (ms per s) | 52.7 (40.3–62.7) | 2.3 (2–13.3) | 0x |
| idle, chat open: rest of the launcher CPU (ms per s) | 5.3 (4.3–5.3) | 6 (5.3–7) | 1.1x (ranges overlap) |
| start: `openbots start` returns, server answering (ms) | 4548 (4446–4619) (the stack) | | |
| start: launcher work before the server process (ms) | 363 (352–389) (the stack) | | |
| start: server process start to answering (ms) | 4159 (4083–4267) (the stack) | | |
| idle, no page open: server CPU (ms per s) | 27 (26.7–30.3) (the stack) | | |
| idle, no page open: rest of the launcher CPU (ms per s) | 5 (5–10.7) (the stack) | | |

Memory (`--only memory`, 2 runs of ten minutes of use, both apps at once, load 5 to 7, 2026-12-16):

| metric | reference | main | main / reference |
| --- | --- | --- | --- |
| memory after use: JS heap (MB) | 75.3 (75.2–75.3) | 54.6 (54.6–54.6) | 0.7x |
| memory after use: JS heap growth (MB) | 25.2 (24.6–25.2) | 15.3 (15–15.3) | 0.6x |
| memory after use: DOM nodes | 4507 (4500–4507) | 1782 (1782–1782) | 0.4x |
| memory after use: rounds of use (count) | 265 (264–265) | 276 (275–276) | 1x |

Read with care:

- The **server CPU with a chat open** is the reference's own page talking to the server (52.7
  ms/s) against OpenBots' page (2.3): the same server binary.
- The **start** rows include work the launcher does after the server answers (see "The start",
  below): the server itself listens about 2 s after it is spawned.
- The three **typing** rows were taken again on 2026-12-16 with PR #342 and keys on a fixed clock
  (one of three sessions, load 11 to 10; all three are under "Typing", below). The rest of the
  table is the run above.
- The **"idle, no page open"** rows are measured 3 s after `openbots start` (the harness runs
  them right after the start scenario), so they show the server's work after a start, not a
  steady idle (see "The server's CPU", below).

### Typing (PR #342, 2026-12-16)

Typing in the composer was the one row behind the reference: key to frame p50 1.3x to 1.6x, and
style work per key 2.5 to 2.8 ms against 0.3. It is no longer behind.

- **The cause** (an invalidation trace, `--typing-trace`, 40 keys). The composer's surface is T3's
  `ComposerSurface`, and its classes use `:has()`. The reference wraps its editor in the same
  surface, so the rules alone were not the cause. What differed is what each key changed under
  them. The text field was a React-controlled textarea, and React rewrote its default value (its
  text child) on every render. A child-list change under a `:has()` anchor makes Chrome restyle
  the anchor's whole subtree. The reference's editor changes a text node's characters, never the
  child list.

  | 40 keys | style recalcs | elements restyled | `:has()` subtree invalidations |
  | --- | --- | --- | --- |
  | reference | 16 | 239 | 2 |
  | before #342 | 149 | 5,036 | 39 (one per key) |
  | after #342 | 136 | 657 | 2 |

- **The fix** (`apps/bot-web/src/features/chat/Composer.tsx`). The field keeps its own text while
  you type. Text the app writes in (a send, a menu pick, a draft, dictation) is copied in by a
  layout effect, before the auto-grow and the caret read it.
- **The key clock.** The harness used to send a key, wait for Chrome to take it, then sleep 30 ms.
  So each key came a fixed time after the page's previous frame. For a page that handles a key in
  2 to 3 ms, that is about 1.5 ms before a 60 Hz display tick, so the key's frame waited for the
  tick after. Our slow keys all came 31.5 to 32.4 ms after the frame before them. The p95 was set
  by how long the page took over the key before: cutting work per key made it worse. Keys now go
  down 35 to 55 ms apart on a fixed, seeded clock, the same for every app. On that clock the p95
  is one display tick for every build, the reference too.
- **Measured**: three sessions of 3 interleaved runs, load 9.6 to 14.2. The median, with the range
  in brackets:

  | session | | reference | before #342 | after #342 |
  | --- | --- | --- | --- | --- |
  | 1 | p50 (ms) | 5.2 (5–5.9) | 6.2 (5.9–7.9) | 5 (4.1–5.5) |
  | | p95 (ms) | 18.2 (16.8–18.6) | 16.3 (15.9–16.8) | 16.8 (15.8–17.4) |
  | 2 | p50 (ms) | 5.2 (5.1–6.3) | 6.1 (5.6–7.1) | 4.7 (4.2–5.3) |
  | | p95 (ms) | 17.5 (17.4–18.3) | 16.8 (16.7–17.4) | 17.3 (17.2–17.4) |
  | 3 | p50 (ms) | 6.2 (5.2–6.2) | 6.6 (6.4–7.2) | 4.6 (4–6.4) |
  | | p95 (ms) | 16.8 (16.3–17.2) | 16.7 (15.9–17.9) | 17.2 (17.1–17.3) |
  | all | style per key (ms) | 0.3 | 2.7 to 2.8 | 0.7 |
  | all | main thread per key (ms) | 10.9 to 12.3 | 8.8 to 9.4 | 6.7 to 7 |

  After #342, p50 and p95 are inside the reference's range in 3 of 3 sessions. On the old clock,
  three sessions at load 2 to 11, p50 was inside it in 3 of 3 too (4.9, 4.7 and 4.1 against 6.1, 5.1
  and 4.7). p95 was inside it in 1 of 3 (the resonance above).
- **Tried and left out**: `field-sizing: content` as well, as T3's own textareas size, with no
  style write or layout read per key. On top of the fix, style per key went down to the
  reference's 0.3 ms, but p50 was worse in 4 of 5 sessions (7.7, 5.4, 7.5 and 6.1 against 4.7,
  4.1, 4.7 and 4.6; better once, 3.9 against 5), with wide ranges, and it moved nothing else.
- What is left per key: the auto-grow's two inline style writes and one layout read, Chrome's own
  textarea editor, and React setting the hidden file input's `type` and `name` again. Each is a
  small restyle (a median of 4 elements).

### What changed since 2026-12-14 (`main` 854996ed)

The page-load, route, switch, Settings and sidebar rows are where they were, or a little faster (the
host was quieter: the reference moved the same way). Two rows moved on their own:

- The launcher's CPU with a tab open: 18 (17.3–28.7) to 6 (5.3–7) ms/s, 1.1x the reference's,
  ranges overlapping (PR #178, below).
- Typing in the composer, key to frame: p50 6.6 (6.5–6.8) against the reference's 4.1 (4–4.4),
  p95 17.1 against 11.6 (7–13.4). PR #342 closed it (see "Typing (PR #342)", above).

### What changed since 2026-12-13 (`main` 748919ed)

- The bundle goes out compressed (PR #87): JS over the wire 6512 to 1938 kB.
- Avatars sleep on one clock: idle page main-thread time 43.8 to 23.3 ms/s.
- The windowed feed's per-chunk passes read only what changed (#123, #145).
- REGRESSION, found and fixed in PR #178: the launcher's CPU with a tab open went from 13.7
  (11.7–16) to 18 (17.3–28.7) ms/s. Cause: d9f043a0 made the Bots listing (`listBots`) read every
  saved Bot's state a second time (10.3–11.1 ms against 6.9–7.8 ms for 30 Bots), and the channels
  list, read every 3 s by the stream, lists the Bots twice per answer.
- PR #178: the stream reads a topic when it changes, not on a timer (below).

#### Over a link: OpenBots before and after PR #87

The test is a cold load of the 200-message chat over an emulated 20 Mbps / 40 ms link, 3 runs,
alternating between the two builds in one session:

| | before | after |
| --- | --- | --- |
| bytes over the wire | 7329 kB | 2361 kB |
| sidebar's first row | 3198 ms (3194–3285) | 1353 ms (1343–1609) |
| chat's last message in view | 3711 ms (3612–3723) | 1748 ms (1740–2048) |

On loopback, over 5 runs, the two are not measurably different: 1132 ms (1098–1202) against
1168 ms (1110–1285).

## The first chat you can type in (2026-12-17)

The load rows' "typeable" mark is the first frame in which the composer is on screen, enabled and
focusable and the chat's last message is in view. In every app and every run so far, the composer
was ready before the messages, so typeable is the same as "last message in view". "JS by typeable"
counts the JavaScript that had arrived by then (Resource Timing).

**What the first page needed, and what was in it that it did not use.** The entry chunk was
4,571 kB raw (1,440 kB gzip). Its source map, read per package: effect 348 kB, Base UI 283,
react-dom 174, T3's client state 160, bot-ui's components 157, and parse5 and entities 154 (the
markdown's raw-HTML path). It also held 195 kB of `features/details`, the Bot panel, which is closed
until a person opens it (`app/shell/panel.ts`), and with it the panel's editors, routines and
computer views: about 400 kB of repo code in all.

**The Bot panel's code is a chunk of its own** (`features/details/lazyPanel.tsx`, through
`chunk(load)`). A Bot's chat asks for it at the first idle moment after its rows are in and its
composer takes typing (`ChatHeader`'s `loaded`, then `preloadBotPanelWhenIdle`: one idle callback
per page load, never in the chat's own task). On any other first page (Settings, Tasks, home) it is
fetched 5 s after the shell's first draw, once the page is idle (`panelOpener.tsx`). A pointer
resting on the chat's panel pill, pressing it or the pill taking the focus fetches it at once.

Measured with a small CDP script (a frame sampler for `details-loading`, the pill pressed by a
script's click with no pointer before it; 30 Bots, the 200-message chat, 3 runs, load 2 to 3): a
press 300 ms after the chat could take typing showed the loading lines for 283 ms (150 ms on a 4x
slower CPU) when the fetch waited for the 5 s fallback, and for 0 ms with the chat asking at idle,
cold and warm, at both speeds. The chunk's request starts 150 to 230 ms after the chat takes typing,
never before. Time to typeable did not move (perf-vs-t3 `--only load`, ranges overlap). Two cases
the trigger cannot change: a press in the very frame the composer shows still sees about 270 ms of
the chunk's Suspense fallback (the idle moment has not come yet).

**A page that opens with the panel already open** (a desktop window, the column left open) fetches
the panel's code together with the chat's: `withOpenPanel` (in `lazyPanel.tsx`) adds it to the Bot
route's chunk load, the one the router waits for before the route first draws, so the panel is in
the shell's first commit as an ordinary component. Fetched after, the panel was drawn by React's
Suspense retry, the lowest-priority render there is: every update of the chat loading beside it (a
transition per frame, `useFrameValue.ts`) interrupted it, and it finished only once the chat had
drawn its rows, then waited React's fallback throttle (about 300 ms). An instrumented build showed
the panel rendered 5 times (22 on the 4x CPU) without a commit, though its chunk was in at 0.5 s
(1.6 s). Its tab contents still wait for the moment the chat asks for the panel's code at idle
(`usePanelContentsWait`): mounted with the loading chat they made it take typing about 100 ms later
on a warm reload (the time from the chat's header to typeable, four sessions), while its face, name
and tabs cost nothing measurable; those draw at once.

The Settings chunk is fetched at that same moment (`afterChatPreload`, from `App.tsx`), or at
`panelOpener.tsx`'s fallback on a page that is not a chat. At the app's own first idle moment its
request started at about 0.48 s on a cold load, before the chat could be typed in (about 1.1 s),
in 3 of 3 runs; now it starts 160 to 240 ms after. Opening Settings the first time did not move
(perf-vs-t3 `--only settings`: 92 against 87 ms).

Same harness, 30 Bots, 3 runs, load 2 to 3; ms of loading lines, median (runs), before and after:

| reload with the panel left open | 1x | 4x CPU |
| --- | --- | --- |
| warm | 626 (660, 626, 610) → 111 (111, 111, 111) | 3,177 (3,177, 3,413, 3,159) → 438 (479, 378, 438) |
| cold | 572 (606, 572, 348) → 156 (156, 175, 125) | 476 (495, 476, 476) → 525 (581, 495, 525) |

The cold 4x case already showed the panel with the chat's header (the lines there wait for the Bot's
data, as the chat does). Time to typeable with the panel open: ranges overlap in every case (warm 1x
780–1,063 against 966–1,082 ms); with it closed (perf-vs-t3 `--only load`, 3 runs, load 2 to 3):
cold 1,024 (979–1,044) against 1,004 (988–1,059) ms, warm 882 (874–1,081) against 887 (884–891).
JS files by typeable on a cold load 39 → 34. JS decoded by typeable swings by 550 kB in both builds:
that is the chat's own highlighter chunk (shiki's), which lands before or after typeable by chance.

| | main | after |
| --- | --- | --- |
| entry, raw / gzip (kB, `perf.ts --only bundle`) | 4,571 / 1,440 | 4,110 / 1,296 |
| entry + the chat page's static imports, raw / gzip (kB) | 5,208 / 1,657 | 4,849 / 1,552 |
| cold load, 200-message chat: JS decoded by typeable (kB) | 5,657 | 5,361 |
| the same: JS transferred by typeable (kB) | 1,627 | 1,570 |
| the same: JS files by typeable | 18 | 38 |

The byte rows are the same in every run. The timings were taken at load 19 to 85 on this shared
host, and none of them separates the two builds:

- **30 Bots** (3 runs, load 85 to 75; reference / main / after): cold typeable 2,086 / 2,054
  (1,474–2,086) / 1,641 (1,461–2,153) ms; warm 1,734 / 1,791 / 2,035 ms. The ranges overlap.
- **300 Bots** (5 runs, load 21 to 19): cold typeable 2,664 / 2,368 (2,150–2,484) / 2,181
  (2,044–2,543) ms; warm 1,872 / 2,097 / 2,150 ms. The ranges overlap.
- **Over a 20 Mbps / 40 ms link** (30 Bots, load 40 to 70): one session of 3 runs had the change
  slower (2,658 against 2,366 ms) and one of 5 had it faster (2,374 against 2,683). The 20 more
  small files (the code shared by the chat page and the panel, now in common chunks) cost round
  trips. The 57 kB less transfer saves about 23 ms at 20 Mbps. Re-take this at low load.
- **Opening the Bot panel** (300 Bots, 5 runs). A script's click 300 ms after the chat could take
  typing, with no pointer before it, took 97 ms on main and 335 ms after the change: the chunk is
  fetched then. With a mouse resting 150 ms on the pill first it was 102 against 111 ms, and 6 s
  after a load 96 against 94 ms.

What else could leave the entry, measured the same way (repo code only): onboarding's setup screens
50 kB, the phone pairing dialog's devices list 28.5 kB, Apps details 11 kB. Each is under 1.2% of
the entry and was left in. The markdown's raw-HTML path (parse5, entities, hast-util-raw, about
165 kB) and DOMPurify (29 kB, the Mermaid diagram's static import) are in bot-ui files copied from
T3 by `sync-ui`, so they are not edited here. The code highlighter (`@pierre/diffs` 525 kB and its
highlights 432 kB) already loads only when a message has a code block.

### At 300 Bots: the kept bot.json copies (2026-12-18)

A page load starts from the directory the last one kept (`lib/bots/directorySnapshot.ts`), and
each kept bot.json is read again once the server's connection is up. At 300 Bots that was 300
file reads sent in the one task the connection came up in, beside the open chat's own first load
(`perf-vs-t3 --load-profile`: 113 to 205 ms of main thread issuing them, cold and warm). perf-vs-t3's
cold load clears IndexedDB, Cache Storage and the service worker but not the kept directory, so
both loads restore it. Now they are read 20 at a time, each batch at an idle moment
(`revalidateInSteps` in `lib/bots/directory.ts`), none in the connection's own task.

perf-vs-t3 `--only load`, 300 Bots, interleaved with the reference; time to typeable, median
(range), before → after:

| session | warm | cold | reference warm / cold |
| --- | --- | --- | --- |
| 5 runs, load 10 to 12 | 1,891 (1,830–1,990) → 1,697 (1,662–1,922) | 1,941 (1,863–2,610) → 1,814 (1,633–1,932) | 1,647 / 2,128 |
| 5 runs, load 11 to 14 | 2,087 (1,697–2,263) → 1,815 (1,720–2,061) | 1,969 (1,778–2,376) → 1,923 (1,825–2,149) | 1,813 / 2,141 |
| 8 runs, load 12 to 18 | 2,080 (1,927–2,404) → 1,921 (1,685–2,227) | 2,037 (1,923–2,113) → 2,002 (1,759–2,171) | 1,825 / 2,139 |

The median is lower in all six, by 160 to 270 ms warm and 35 to 130 ms cold, but the ranges
overlap in every session, so the timing win is not proven at this host's load. At 30 Bots (5 runs,
load 13 to 16) nothing moved: warm 1,008 → 933, cold 1,070 → 1,059, ranges overlapping. Before the
change a warm load at 300 Bots took typing about 1.15 times as long as the reference's; after, 1.0
to 1.05 times.

### With a long history: 30 Bots and 200 chats (2026-12-22)

`perf.ts --bots 30 --chats N` seeds it, `perf-vs-t3.ts --only start,load,routes,switch,walk,settings,sidebar,typing,idle
--no-reference` times it: two passes of 3 runs at 30 chats and at 200, in turn. The median of each pass:

| metric | 30 chats | 200 chats |
| --- | --- | --- |
| first paint, cold / warm (ms) | 44, 40 / 20, 20 | 40, 32 / 28, 28 |
| cold load: the sidebar's first row (ms) | 847, 822 | 905, 940 |
| cold load: a chat you can type in (ms) | 1202, 1214 | 1250, 1330 |
| warm load: a chat you can type in (ms) | 1043, 1072 | 943, 903 |
| switch to a chat opened before (ms) | 74, 73 | 73, 76 |
| switch to one of 20 not opened yet, median / slowest (ms) | 111, 122 / 175, 187 | 114, 113 / 184, 189 |
| key to frame, p95 (ms) | 16.1, 16.4 | 16.7, 15.8 |
| JS heap after 20 switches (MB) / its growth | 46.8, 47.0 / 3.9, 3.9 | 47.3, 47.3 / 4.0, 4.0 |
| DOM nodes after 20 switches | 1760, 1760 | 1760, 1760 |
| launcher CPU at rest, no page open, from 2 minutes after a start (ms per s) | 2.7 to 10.7 | 2.7 to 8.7 |

The page hardly notices: only the sidebar's first row moves (60 to 120 ms, most of it decoding a longer
list of chats). The launcher did: for 2 s after every start it answered nothing. The handoff worker looks
once at each chat with a finished run, and listed the Bots (every Bot's files, in one block) for each of
them. It lists them once for all the side chats now (`passSideChats` in
`apps/openbots/src/control/handoffWorker.mjs`). `/v1/health` asked every 20 ms for 25 s from
`openbots start`, 3 starts each:

| | 30 chats | 200 chats |
| --- | --- | --- |
| longest wait before (ms) | 187 to 194 | 2009 to 2072 |
| longest wait after (ms) | 179 to 199 | 161 to 194 |
| launcher CPU in those 25 s, before (s) | 5.6 to 5.9 | 7.6 to 7.9 |
| launcher CPU in those 25 s, after (s) | 5.6 to 5.8 | 5.6 to 5.7 |

Left: the hourly sweep of deleted chats (`control/chatSweep.mjs`) reads every chat's record, about 2 s of
launcher CPU spread over 9 s at 200 chats, a minute after a start and then once an hour.

### Memory over an hour (2026-12-16, `scripts/qa/soak.mjs`, 65 min)

Six Bots, a message every 20 s, cards, handoffs, a group chat, Telegram and files, as the soak always
runs. In the tab: chats opened by their rows, the open chat scrolled every minute, Tasks opened and
its list scrolled every 2 minutes, the Bot panel and Settings, a hidden tab and a second tab. Load
19 to 106.

| minute | 1 | 20 | 40 | 60 |
| --- | --- | --- | --- | --- |
| page JS heap after GC (MB) | 36.0 | 47.2 | 51.9 | 54.3 |
| page DOM nodes | 700 | 1,115 | 1,039 | 1,337 |
| event listeners | 811 | 821 | 835 | 836 |
| launcher RSS (MB) | 218 | 239 | 243 | 295 |

The heap grows by 11.2, 4.7 and 2.4 MB in successive 20-minute stretches: it flattens. A heap
snapshot diff (minute 1 to 43) shows the growth: compiled code (about 10 MB) and the chats' messages.
The snapshot at minute 43 has 15 detached nodes, the same set as the earlier soak's. The launcher's
RSS moves between 226 and 298 MB with its GC, with no steady climb. Nothing grows without bound.

## Where OpenBots is still behind, and why

- **Idle page main-thread time (2.6x).** The cause is the avatars. Every roster row asks its avatar
  for the `idle` state (`apps/bot-web/src/features/roster/parts.tsx`, `AVATAR_STATE`), so each row
  on screen has a live player that plays beats (blinks, glances). With 30 rows about 17 are on
  screen.
  - Every avatar sleeps on one clock (`packages/bot-ui/src/avatar/clock.ts`) with one timer, set
    for the next frame whose drawing differs (`Performer.nextChange`) or the next beat. The old
    loop cost 40.5 ms/s; this one 22 to 23. With reduced motion (no players) the same page costs
    what the reference does (3.9 against 3.8).
  - What is left is the real repaints, about 8 a second; each one that moves or reshapes the
    drawing redoes the page's compositor update (about 2.5 ms). Getting to the reference needs an
    avatar drawn so a frame changes only paint, or resting rows that hold still, which changes
    the look the owner accepted. That is the owner's call; the reference has no animated avatars.

### The launcher's CPU with a tab open (PR #178)

The chat page's `/v1/stream` watches 13 topics. Each was read again on its own interval
(`apps/openbots/src/control/launcherEvents.mjs`, `WATCHABLE`), about 2.5 reads a second. One read
of `/v1/channels` cost 31 to 49 ms of launcher CPU in one synchronous block with 30 Bots, every 3 s:
about 16 of the stream's 20 ms/s. Now writers mark what they write (`control/changed.mjs`); a topic
only the launcher writes is read on a mark, at its own deadline, or by a 60 s backstop. The channels
answer reads the Bot list once, in turns.

Measured with `perf-vs-t3.ts --only idle` (3 runs), two sessions alternating main's launcher with
the branch's, load 15 to 20:

| | main | PR #178 |
| --- | --- | --- |
| the rest of the launcher's CPU, chat open | 26 (19.7–27.7), 25 (25–27.3) ms/s | 7.7 (7–8.3), 8 (8–9.7) ms/s |
| the same, no page open (the floor) | 6, 6.3 ms/s | 6, 6 ms/s |

The stream itself now costs about 2 ms/s over the launcher's floor. The floor was 3.3 ms/s on
2026-12-13 at load 43 to 56, and 6 ms/s here. With it, the 5 ms/s target is met over the floor
but not in absolute terms on this host today.

Time from a change to the stream that shows it, `fresh.mjs`, 3 rounds a session:

| change | main | PR #178 |
| --- | --- | --- |
| handoffs paused (the roster's paused note) | 27.9–29.3 s | 67–69 ms |
| a group chat after its Bot answers | 2.7–2.9 s | 34–78 ms |
| the owner's group chat message | 98 ms | 55 ms |
| a browser asking to connect | 64 ms | 62–65 ms |
| a Bot's computer turned on or off | about 1 s | about 1 s (its 2 s read is kept: its browser changes by itself) |

### Streaming a reply into a long chat

`perf.ts --ab main=… --runs 3 --only scroll,stream` on `main` 854996ed, load 12 to 18. Main-thread
time per second of streaming:

| chat | ms/s |
| --- | --- |
| 2,000 messages, fully loaded | 258 (248–275) |
| 2,000 messages, first window | 207 (189–209) |
| 6 messages | 210 (185–250) |

That is 1.23x the 6-message chat, against a 1.25x target, in this one session. #145 measured
1.34x to 1.72x in three sessions at load 1.5 to 6.6, so the ratio moves with the session; a
single session is not proof.

Is it worth taking the remaining full derives? One profiled run (`--cpu-profile`, profiler on,
so every number is about twice the real one) answers no.

- Main-thread JS in the loaded stream is 343 ms/s, against 283 in the 6-message chat: +60.
- The bot-kit deriver is 16.3 ms/s of that. Its full derives (`feed.ts` `derive`) are 12.1.
  These are a run starting, a run completing, your own message and the checkpoint.
- The same deriver costs under 1 ms/s in the 6-message chat.
- Taking all four would save about 6 ms/s for real: 258 to about 252, or 1.23x to 1.20x.
- That is a tenth of the 6-message chat's own run-to-run spread (185 to 250).
- The rest of the gap is the adapter's mapping (8.9 ms/s, `packages/t3-adapter/src/chatView.ts`),
  layout reads (`getBoundingClientRect` 14.9 against 11.3), GC (7.2) and `(program)`.
- So: call it good. Scrolling, typing and opening already meet their targets.

### The start

`openbots start` takes 4.5 to 4.8 s at load 10. Measured by watching one start
(`startwatch.sh`, every 50 ms):

| ms after the command begins | |
| --- | --- |
| about 0.75 s | the server is spawned (the launcher's own checks, settings and the supervisor's start) |
| +1.9 s | its port is open |
| +2.7 s | its environment answers and the control API is up |
| 4.5 to 4.8 s | the command returns |

The last 1.5 to 1.7 s is ours. After the server answers, the command makes and opens a pairing
link (`deliverPairing`), which mints a pairing code by starting the server's own binary a second
time. With `--quiet` (no link) the same start returns in 3.1 to 3.3 s. T3 Code's own start prints
its pairing URL from the server process and pays nothing for it. Not changed here: a pairing
credential is minted that way on purpose (the CLI holds no server token), and a faster path (the
supervisor minting through its own session, in parallel with the control API's start) touches
the pairing code's custody, so it needs a design first. The start's polling (`waitForStart`,
every 500 ms) adds up to 0.5 s more.

### The server's CPU

It is the same binary for both apps, so this is attribution only, for an upstream report.

- Steady idle (30 Bots, no page open, 30 minutes after a start): 1.7 ms/s on the main thread,
  0.4 on the rest (per thread, from `/proc`).
- The "100 ms/s" rows are from the minutes after a start. In its first minute and a half: 44 to
  48 ms/s on the main thread, and 37 to 46 ms/s on V8's helper threads (GC and compiling).
- A CPU profile of the main thread for those 30 s (inspector on 127.0.0.1, closed after) shows:
  - GC: 217 ms
  - `(program)`: 300 ms
  - messages from the server's worker thread (`binCli` `resume`): 252 ms
  - Effect `Schema` decoding and encoding (`makeExit`, `makePrimitive`, `parseChecks`): about
    380 ms, mostly under the websocket reads of its six clients. Those are the launcher's own
    shell watchers (rooms, handoffs, channels, limits).
- It settles within about two minutes: sampled every 30 s from `/proc`, the server was at 2 ms/s 120 s after its start.

### The Tasks page with many rows

The Tasks page drew every row it listed and asked a preview for each one, two fetches at a time
shared with the sidebar. It now draws the rows near the view and a screen each side (every row of a
list of 80 or fewer), keeps the focused row drawn so ↑/↓/Home/End reach every row, and asks previews
only for the rows it draws; a sidebar row on screen asks ahead of everything queued
(`features/tasks/window.ts`, `features/roster/previews.ts`).

`perf.ts --only tasks --tasks-rows 20,517,2000 --runs 3 --profiles fast --ab before=… --ab after=…`
on a state dir of its own (a tenth of the rows waiting on you, the rest done today, 10 Bots), from a
Bot's chat, a tap on the sidebar's Tasks row. Before is `main` 2f05009f, after is the change;
medians of 3 interleaved runs. Load 16 to 18 at 20 rows, 8 to 12 at 517, 28 to 32 at 2,000 (after
only: see below).

| rows | metric | before | after |
| --- | --- | --- | --- |
| 20 | longest main-thread task on open | 0 ms | 0 ms |
| 20 | rows in the DOM | 20 | 20 |
| 517 | rows shown after the tap | 374 ms (364–597) | 67 ms (65–170) |
| 517 | longest main-thread task on open | 222 ms (219–225) | 0 ms (no task over 50 ms) |
| 517 | main-thread busy while opening | 1,499 ms | 671 ms |
| 517 | rows in the DOM / DOM nodes | 517 / 13,727 | 30 / 1,576 |
| 517 | End until the last row has the focus | 25.5 ms | 11.9 ms |
| 517 | wheel, frame p95 | 95 ms | 59 ms |
| 2,000 | rows shown after the tap | never went quiet in 120 s, then did not answer for 200 s | 80 ms (71–99) |
| 2,000 | longest main-thread task on open | (no answer) | 0 ms |
| 2,000 | rows in the DOM / DOM nodes | (no answer) | 30 / 1,576 |
| 2,000 | wheel, frame p95 / rows in the DOM after | (no answer) | 92 ms / 50 |

At 2,000 rows the build before froze the tab: its watch never saw a quiet second in 120 s and the
page then answered no evaluation for 200 s, so the run stopped there (one run, load 9 to 12). The
cause is inferred, not profiled: every preview that arrives re-renders all 2,000 rows, and it had
asked for 2,000 previews. Still behind: scrolling a long list costs 59 to 92 ms a frame at p95
against 17 ms with 20 rows. Each new row drawn asks its preview and each answer rebuilds the
page's lists from every chat (`useTasks`), guessed and not yet profiled.

Scrolling it, profiled and traced (`perf.ts --cpu-profile`, `--trace`, read with
`scripts/qa/trace-frames.mjs`): at 2,000 rows the main thread was 82 to 88% busy under the wheel,
and 23% of it was making avatar players (each face that came into view built its animation: a copy
of its data and an svg, more than the 4 ms a frame its queue allows). While the page scrolls a face
now keeps its still drawing, the same pose, and gets its player once nothing has scrolled for 150 ms
(bot-ui `player.ts` `whenStill`); at rest a second after the wheel every face in view is alive, as
before (16 of 16 on both builds). That alone left one missed frame in twelve, each where the list's
window moved and drew its new rows, so the window now moves a quarter screen at a time
(`window.ts` `MARGIN_SCREENS`). Main thread under the wheel: 36 to 42% busy. Wheel frame p95,
before (`main` 3cfb2eb6) and after, medians of 5 interleaved runs, fast profile: 517 rows 31.6 ms
(29.2–32.6) to 19.4 ms (17.8–27.1) at load 13 to 17, and 30.3 (24.9–30.6) to 21.7 (17.5–22.8) in 3
runs at load 4 to 8; 2,000 rows 23.3 (20.1–27.8) to 18.7 (17.4–33.1) at load 5 to 8, and 30.8 to
24.3 in another 5 at load 5 to 6. React commits during the wheel 185 to 98. Still behind: a run is
either about 18 ms or about 33 ms at p95, because each window move's frame (the new rows' render,
the list's layout read and the browser's style and compositing) sometimes misses its refresh; at
2,000 rows one run in five still reached 33 ms.

## Guards

- `apps/openbots/test/static.test.mjs` "compressed answers": the bundle goes out compressed, and
  `/openbots.json`, images and tiny files do not.
- `scripts/test/web-entry.test.mjs`: bot-web's entry (`main.tsx` and every file it imports at load
  time, the feature registry's glob included; `scripts/lib/entryImports.mjs`) does not load the Bot
  panel's code, which is a chunk of its own (`features/details/lazyPanel.tsx`). The failure names
  the import chain that brought it back.
- There is no bundle-size budget test yet. `perf.ts --only bundle` prints the initial JS by chunk.
  A timing gate cannot run on shared CI hosts, so these tables are re-taken by hand with the
  commands above.
