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
node scripts/qa/perf.ts --bots 30 --only load --runs 1 --profiles fast --keep-running   # seeds once, ~9 min
node scripts/qa/perf-vs-t3.ts --runs 3                                  # ~15 min, every row but memory
node scripts/qa/perf-vs-t3.ts --runs 3 --only memory                    # 3 x 10 min, both apps at once
node scripts/qa/perf-vs-t3.ts --runs 3 --only load,routes --net 20,40   # over an emulated 20 Mbps / 40 ms link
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
- **settings** is a tap on Settings, until its page shows.
- **sidebar** checks that every row is in the DOM, then counts its DOM nodes and times its frames
  while it scrolls.
- **typing** is 40 keys into the composer: the time from each key to the next frame.
- **idle** is 30 s with the chat open: the page's main-thread time per second, and the CPU of the
  server's processes and of the rest of the launcher, from `/proc`.
- **start** is `openbots stop`, then `openbots start`.
- **memory** is ten minutes of switching chats, opening Settings and typing, then the JS heap and
  DOM nodes after a forced GC.

## The table (2026-12-13, `main` 748919ed, before this unit's changes)

48-core Linux host, shared with other work: load average 56 at the start, 43 at the end. Loopback
has no network cost, so bytes show up here only as parse and compile time; the link row below has
them over a network. "x" is OpenBots divided by the reference. "(overlap)" means the two ranges
overlap, so the two apps are not measurably different on that row.

| row | reference | OpenBots | x |
| --- | --- | --- | --- |
| cold load: first paint (FCP) | 32 ms (32–40) | 44 (40–56) | 1.4 (overlap) |
| cold load: sidebar's first row | 1406 (1384–1604) | 794 (734–1066) | 0.6 |
| cold load: chat's last message in view | 1690 (1595–1825) | 1308 (1128–1921) | 0.8 (overlap) |
| cold load: interactive | 1896 (1705–1979) | 1308 (1128–1921) | 0.7 (overlap) |
| cold load: long task time | 1177 (1047–1277) | 353 (297–510) | 0.3 |
| cold load: JS files / decoded | 126 files, 9030 kB | 24 files, 6505 kB | 0.7 |
| cold load: JS over the wire | 3027 kB | 6512 kB | **2.2** (fixed: PR #87) |
| cold load: script time | 1062 (953–1153) | 814 (703–1074) | 0.8 (overlap) |
| warm load: sidebar's first row | 1200 (1132–1234) | 745 (487–1160) | 0.6 (overlap) |
| warm load: chat's last message in view | 1200 (1132–1234) | 1435 (943–1864) | 1.2 (overlap) |
| warm load: interactive | 1644 (1587–1674) | 1435 (943–1864) | 0.9 (overlap) |
| cold route, home: content / JS decoded | 1316 ms, 8584 kB | 745 ms, 5505 kB | 0.6 |
| cold route, Settings: content / JS decoded | 984 ms, 9040 kB | 592 ms, 4999 kB | 0.6 |
| open the 6-message chat, first time | 201 (181–208) | 106 (106–151) | 0.5 |
| switch to the 200-message chat | 120 (114–186) | 77 (70–124) | 0.6 (overlap) |
| switch to the 6-message chat | 84 (80–106) | 47 (44–93) | 0.6 (overlap) |
| open the 2,000-message chat, first time | 367 (285–420) | 147 (133–202) | 0.4 |
| open Settings, first time | 209 (130–237) | 99 (87–128) | 0.5 |
| open Settings, again | 102 (91–119) | 62 (62–65) | 0.6 |
| sidebar, cold load: all 30 rows | 1391 (1385–1592) | 674 (659–701) | 0.5 |
| sidebar: DOM nodes | 1522 | 1062 | 0.7 |
| sidebar: scroll frame p95 | 17.4 (17.4–19.3) | 17.1 (17.1–25.2) | 1.0 (overlap) |
| typing: key to frame p50 / p95 | 4.3 / 17.6 ms | 5.8 / 16.1 ms | 1.3 / 0.9 (overlap) |
| idle, chat open: page main-thread time | 10.9 ms/s (8.8–19) | 43.8 (43.1–65.8) | **4.0** (below) |
| idle, chat open: server CPU | 79 ms/s (77–103) | 45 (36–132) | 0.6 (overlap) |
| idle, chat open: the rest of the launcher's CPU | 3.7 ms/s (3.3–4.7) | 13.7 (11.7–16) | **3.7** (below) |
| idle, no page open: server / rest of the launcher | 104 / 3.3 ms/s | (the same stack) | |
| `openbots start` until the server answers | 4899 ms (4805–4953) | | |
| of which, launcher work before the server process | 263 ms (233–274) | | |
| of which, server process start until it answers | 4636 ms (4572–4679) | | |
| memory after 10 minutes of use: JS heap | 74.8 MB (74.5–74.9) | 53.2 (53.2–53.9) | 0.7 |
| memory after 10 minutes of use: heap growth | 24.4 MB (24.2–24.9) | 14.4 (14.2–15.5) | 0.6 |
| memory after 10 minutes of use: DOM nodes | 4455 (4445–4455) | 1730 | 0.4 |

The server and the launcher are the same for both apps, so the start rows describe the stack.
The reference has no launcher: T3 Code's own start is the server process alone (4.6 s here).
OpenBots adds 0.26 s before it.

### Over a link: OpenBots before and after PR #87

The test is a cold load of the 200-message chat over an emulated 20 Mbps / 40 ms link, 3 runs,
alternating between the two builds in one session:

| | before | after |
| --- | --- | --- |
| bytes over the wire | 7329 kB | 2361 kB |
| sidebar's first row | 3198 ms (3194–3285) | 1353 ms (1343–1609) |
| chat's last message in view | 3711 ms (3612–3723) | 1748 ms (1740–2048) |

On loopback, over 5 runs, the two are not measurably different: 1132 ms (1098–1202) against
1168 ms (1110–1285).

## Where OpenBots is still behind, and why

- **Idle page main-thread time (1.12x to 1.55x the reference where the painter runs, "at the line"; unchanged where it does not, which is most GPUs).** The cost is the avatars. Every roster
  row asks its avatar for the `idle` state (`apps/bot-web/src/features/roster/parts.tsx`,
  `AVATAR_STATE`), so each row on screen has a live player that plays beats (blinks, glances).
  With 30 rows about 17 are on screen; together they change about 8 times a second.
  - Until 2026-12-14 a shared loop asked for a frame on every refresh while any of them was
    mid-beat. Now every avatar sleeps on one clock (`packages/bot-ui/src/avatar/clock.ts`) with one
    timer, set for the next frame whose drawing differs (`Performer.nextChange`) or the next beat,
    and beats start on the 24 fps grid. That took the page from 40.5 to 22.2 ms/s.
  - What was left was the frames themselves: every svg change (a path, a transform, even a fill or
    `visibility`) ran a full paint, a compositor update (`Layerize`, formerly
    `PaintArtifactCompositor::Update`) and a commit on the main thread: 0.8 to 3 ms each.
  - Now (`painter.ts`) a worker owns a canvas over each pixel avatar's stage and copies the frame
    from a sheet the browser rasterised once from the svg's own markup. The page sends one message
    per frame and paints nothing. The svg draws any frame not in a sheet yet, the flat family, and
    every frame on screens other than 1x and 2x, where the canvas is not proven identical.
    `node scripts/qa/avatar-paint-identity.mjs` compares every drawing of every pixel character
    both ways, pixel for pixel.
  - How each way of showing a frame measured (2026-12-14, the real sidebar with reduced motion so
    no other avatar moved, 120 changes 50 ms apart, 3 interleaved runs, main-thread ms per change
    over a no-op timer): a path's `d` 1.0 (today's blink), a group's transform 3.0 (a glance),
    two paths swapping fill 0.84, `visibility` 1.0, `display` 1.0, a group's opacity 3.0, a canvas
    drawn on the main thread 0.34 (no paint, still a frame and a commit), a sprite's
    `background-position` 0.92, an OffscreenCanvas in a worker 0.04.
  - Measured after, `perf-vs-t3.ts --only idle`, 3 interleaved runs each: at load 3 to 7 (the
    quietest) the reference 3.3 (3.2 to 3.6) ms/s, `main` 20.0 (18.1 to 21.1), now 5.1 (4.5 to
    5.2), 1.55x; at load 5 to 19 the reference 5.2 and 7.9, now 5.8 and 7.1. With no profiler over
    30 s: `main` 17.6 to 20.9, now 5.0 to 6.3, and with reduced motion (no players: the floor) 3.5
    to 4.6. A trace of 10 s: 66 to 102 compositor updates and about 138 paints on `main`, 0 to 1
    and 0 now. What is left over the floor is the player's own script (the clock, the performer,
    one message a frame: about 1 ms/s) and the timer tasks that wake it, about 8 a second.
  - Preparing an avatar's sheets waits for idle time, so a cold load costs what it did (3 runs:
    main-thread tasks 1224 ms on `main`, 1122 now, ranges overlapping).
  - Where the painter runs, and what is proven (2026-12-14, `avatar-paint-identity.mjs`,
    `avatar-paint-real.mjs`): it runs only in Chromium (its client hints), at 1x or 2x, when
    WebGL's renderer is software or absent, and while the avatar's box starts on a whole device
    pixel. There, every drawing of every pixel character matches the svg (48,720 drawings, 0
    pixels) and so does every canvas avatar in the running app (sidebar, a scroll, the Bot panel,
    its picker opening, the command palette). On a GPU raster path the sheet does NOT match the
    svg (every drawing differs, edges included), and a page cannot read back its own svg's pixels
    to check, so on GPU machines (most desktops, the desktop app, Macs) the svg draws every frame
    and the idle cost is as before (measured on the GPU path: about 15 ms/s with 30 Bots). Not
    proven, so off: Safari, Firefox, 1.25x, 1.5x, 3x, a page served over plain http to another
    machine (no client hints), avatars that inherit their colour. Known blind spot: Chrome forced
    to rasterise on SwiftShader with developer flags reports a software WebGL and would paint.
  - Memory where it runs (measured at 2x, Chrome's whole process tree, after a GC, 3 runs): 30
    Bots +25 to +31 MB, 100 Bots +42 to +47 MB over `main`. The sheets themselves are 4.2 MB
    (only avatars in view hold any: a row's at most 48 drawings of its stage size, about 37 kB
    each at 2x); the rest is the worker and decoding the sheets.
  - The reference has no animated avatars.
- **The launcher's CPU with a tab open (3.7x, about 10 ms a second).** The chat page's
  `/v1/stream` watches 13 topics. The launcher reads each topic again on its own interval
  (`apps/openbots/src/control/launcherEvents.mjs`, `WATCHABLE`): the two handoffs topics every
  2.5 s, channels and rooms every 3 s, pairing requests every 5 s, and so on. That is about 2.5
  handler runs a second. The reference has no launcher.
- **The server idles at about 100 ms of CPU a second with nothing open.** It is the same binary
  for both apps, so it is not attributed here.

## Guards

- `apps/openbots/test/static.test.mjs` "compressed answers": the bundle goes out compressed, and
  `/openbots.json`, images and tiny files do not.
- There is no bundle-size budget test yet. `perf.ts --only bundle` prints the initial JS by chunk.
  A timing gate cannot run on shared CI hosts, so these tables are re-taken by hand with the
  commands above.
