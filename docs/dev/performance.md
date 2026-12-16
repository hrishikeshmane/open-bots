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

## The table (2026-12-14, `main` 854996ed)

48-core Linux host shared with other work: load average 19 at the start, 18 at the end (not a
quiet machine; ranges are wide). 30 Bots, 3 interleaved runs, the median with the range in
brackets. "x" is OpenBots divided by the reference; "(ranges overlap)" means the two apps are not
measurably different on that row. Raw output of `perf-vs-t3.ts --runs 3`:

| metric | reference | main | main / reference |
| --- | --- | --- | --- |
| load cold, 200-message chat: first contentful paint (ms) | 48 (36–140) | 36 (28–80) | 0.8x (ranges overlap) |
| load cold, 200-message chat: sidebar's first row (ms) | 1534 (1270–3295) | 721 (714–1957) | 0.5x (ranges overlap) |
| load cold, 200-message chat: last message in view (ms) | 1785 (1552–3718) | 1299 (1225–2856) | 0.7x (ranges overlap) |
| load cold, 200-message chat: interactive (ms) | 1985 (1742–3984) | 1299 (1225–2856) | 0.7x (ranges overlap) |
| load cold, 200-message chat: long task time (ms) | 1173 (1065–1905) | 360 (304–1224) | 0.3x (ranges overlap) |
| load cold, 200-message chat: JS files fetched (count) | 126 (126–126) | 24 (24–24) | 0.2x |
| load cold, 200-message chat: JS decoded (kB) | 9030 (9030–9030) | 6636 (6636–6636) | 0.7x |
| load cold, 200-message chat: JS transferred (kB) | 3027 (3027–3027) | 1938 (1938–1938) | 0.6x |
| load cold, 200-message chat: script (ms) | 1016 (977–1701) | 798 (750–1898) | 0.8x (ranges overlap) |
| load cold, 200-message chat: main-thread tasks (ms) | 1608 (1481–2609) | 1162 (1100–2696) | 0.7x (ranges overlap) |
| load warm, 200-message chat: first contentful paint (ms) | 20 (20–52) | 16 (16–60) | 0.8x (ranges overlap) |
| load warm, 200-message chat: sidebar's first row (ms) | 1284 (1027–2453) | 722 (712–1332) | 0.6x (ranges overlap) |
| load warm, 200-message chat: last message in view (ms) | 1284 (1027–2453) | 1278 (1166–2088) | 1x (ranges overlap) |
| load warm, 200-message chat: interactive (ms) | 1670 (1413–3141) | 1278 (1166–2088) | 0.8x (ranges overlap) |
| load warm, 200-message chat: long task time (ms) | 1352 (1089–2433) | 502 (362–888) | 0.4x |
| load warm, 200-message chat: JS files fetched (count) | 126 (126–126) | 24 (24–24) | 0.2x |
| load warm, 200-message chat: JS decoded (kB) | 9030 (9030–9030) | 6636 (6636–6636) | 0.7x |
| load warm, 200-message chat: JS transferred (kB) | 0 (0–0) | 0 (0–0) |  |
| load warm, 200-message chat: script (ms) | 1022 (853–1890) | 732 (674–1160) | 0.7x (ranges overlap) |
| load warm, 200-message chat: main-thread tasks (ms) | 1676 (1466–3047) | 1235 (1074–1940) | 0.7x (ranges overlap) |
| route home, cold: content (ms) | 1174 (1049–2685) | 689 (666–992) | 0.6x |
| route home, cold: interactive (ms) | 1174 (1049–2771) | 689 (666–1339) | 0.6x (ranges overlap) |
| route home, cold: JS files fetched (count) | 124 (124–124) | 17 (17–17) | 0.1x |
| route home, cold: JS decoded (kB) | 8584 (8584–8584) | 5636 (5636–5636) | 0.7x |
| route home, cold: script (ms) | 711 (651–1313) | 618 (603–864) | 0.9x (ranges overlap) |
| route Settings, cold: content (ms) | 1069 (891–2083) | 604 (564–1189) | 0.6x (ranges overlap) |
| route Settings, cold: interactive (ms) | 1243 (1059–2549) | 797 (755–1773) | 0.6x (ranges overlap) |
| route Settings, cold: JS files fetched (count) | 149 (149–149) | 11 (11–11) | 0.1x |
| route Settings, cold: JS decoded (kB) | 9040 (9040–9040) | 5111 (5111–5111) | 0.6x |
| route Settings, cold: script (ms) | 656 (603–1058) | 578 (535–1180) | 0.9x (ranges overlap) |
| open 6-message chat, first time (ms) | 302 (180–400) | 131 (109–157) | 0.4x |
| switch to the 200-message chat (ms) | 145 (99.5–157) | 78.8 (76.6–96) | 0.5x |
| switch to the 6-message chat (ms) | 71.8 (63.6–105) | 49.2 (48.3–61.6) | 0.7x |
| open 2,000-message chat, first time (ms) | 249 (228–490) | 172 (132–174) | 0.7x |
| open 2,000-message chat, first time: long task time (ms) | 166 (153–246) | 0 (0–0) | 0x |
| open Settings, first time (ms) | 120 (119–250) | 91.5 (83.6–119) | 0.8x (ranges overlap) |
| open Settings, first time: long task time (ms) | 104 (102–188) | 91 (83–119) | 0.9x (ranges overlap) |
| open Settings, again (ms) | 94.7 (81.4–129) | 79.3 (58.5–87.9) | 0.8x (ranges overlap) |
| open Settings, again: long task time (ms) | 91 (79–125) | 79 (58–87) | 0.9x (ranges overlap) |
| sidebar, cold load: all 30 rows in the DOM (ms) | 1369 (1145–2224) | 770 (685–953) | 0.6x |
| sidebar: DOM nodes | 1522 (1522–1522) | 1071 (1071–1071) | 0.7x |
| sidebar: scroll frame p95 (ms) | 17.4 (17.2–26.2) | 17.1 (17.1–17.6) | 1x (ranges overlap) |
| sidebar: scroll frames over 25 ms (count) | 0 (0–10) | 0 (0–1) |  |
| typing in the composer: key to frame p50 (ms) | 5.9 (3.9–10) | 6.6 (5.3–7.8) | 1.1x (ranges overlap) |
| typing in the composer: key to frame p95 (ms) | 17.9 (13.9–22.2) | 16.9 (16.1–17.2) | 0.9x (ranges overlap) |
| typing in the composer: keys seen (count) | 40 (40–40) | 40 (40–40) | 1x (ranges overlap) |
| idle, chat open: page main-thread time (ms per s) | 11.5 (8.6–25.4) | 23.3 (22–28) | 2x (ranges overlap) |
| idle, chat open: page script (ms per s) | 1.4 (1.1–4.7) | 2.1 (1.9–2.2) | 1.5x (ranges overlap) |
| idle, chat open: page style and layout (ms per s) | 0.1 (0–0.1) | 1.4 (1.4–1.7) | 22.8x |
| idle, chat open: server CPU (ms per s) | 53.7 (43.3–75.3) | 2.7 (2.3–34) | 0x |
| idle, chat open: rest of the launcher CPU (ms per s) | 6 (5.7–8) | 18 (17.3–28.7) | 3x |
| start: `openbots start` returns, server answering (ms) | 5025 (4442–5037) (the stack) | | |
| start: launcher work before the server process (ms) | 483 (283–658) (the stack) | | |
| start: server process start to answering (ms) | 4379 (4159–4542) (the stack) | | |
| idle, no page open: server CPU (ms per s) | 30.7 (28–35.3) (the stack) | | |
| idle, no page open: rest of the launcher CPU (ms per s) | 10.7 (10.3–11) (the stack) | | |

Memory (`--only memory`, 3 runs of ten minutes of use, both apps at once, load 13 to 14):

| metric | reference | main | main / reference |
| --- | --- | --- | --- |
| memory after use: JS heap (MB) | 75.6 (75.5–75.9) | 54.8 (54.7–54.9) | 0.7x |
| memory after use: JS heap growth (MB) | 25.7 (25.2–25.8) | 15.2 (14–15.2) | 0.6x |
| memory after use: DOM nodes | 4494 (4493–4515) | 1742 (1742–1742) | 0.4x |
| memory after use: rounds of use (count) | 263 (261–264) | 260 (257–260) | 1x |

Read with care:

- The **server CPU with a chat open** is the reference's own page talking to the server (53.7
  ms/s) against OpenBots' page (2.7): the same server binary.
- The **start** rows include work the launcher does after the server answers (see "The start",
  below): the server itself listens about 2 s after it is spawned.
- The **"idle, no page open"** rows are measured 3 s after `openbots start` (the harness runs
  them right after the start scenario), so they show the server's work after a start, not a
  steady idle (see "The server's CPU", below).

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

## Where OpenBots is still behind, and why

- **Idle page main-thread time (2x).** The cause is the avatars. Every roster row asks its avatar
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
- There is no bundle-size budget test yet. `perf.ts --only bundle` prints the initial JS by chunk.
  A timing gate cannot run on shared CI hosts, so these tables are re-taken by hand with the
  commands above.
