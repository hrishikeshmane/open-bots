# Launcher events: one stream instead of polls

Status: built in wave 2 (worker "events").

## Problem

bot-web read the launcher's control API by polling. Each resource had its own module store and
timer: the launcher probe every 30 s, push every 30 s, the routine clock every 60 s, a Bot's
computer every 2 s or 15 s (plus 3 s for a pending ask), devices every 3 s or 15 s, the setup
wizard every 4 s, the channel list every 30 s in every Bot chat and a channel chat's messages
every 5 s. An idle tab sent a request every few seconds; a phone did the same through remote
access. A change made in one tab reached the others only at their next tick.

T3's own client already does this right: one socket, typed pushes, atoms that hold the latest
value. The launcher's control API is a separate HTTP server, so it needs its own stream.

## The domain

A **topic** is a GET path of the control API that may be watched, for example `/v1/health`,
`/v1/bots/openbot/computer` or `/v1/channels/slack/messages?bot=openbot`. Its value is exactly
what that GET answers for the caller, as a `ControlResult` (`{ ok: true, value }` or
`{ ok: false, status, error, code? }`). Using the GET path as the topic means:

- the value is computed by the route's own handler, so the stream and the GET never disagree;
- scopes come from the same table (`scopes.mjs`): a phone watching `/v1/devices` gets the same
  403 `local_only` its GET would get, and `GET /v1/notifications` is filtered to the phone's own
  subscriptions the same way;
- the fallback poll is just that GET.

Only the routes in `WATCHABLE` (`apps/openbots/src/control/launcherEvents.mjs`) can be topics. Each one
says how often the launcher re-reads it by itself, or `null`: only when it changes.

## The wire

`GET /v1/stream?topic=<path>&topic=<path>…` (scope `read`, at most 32 topics) answers
`text/event-stream`:

```
event: snapshot
data: {"seq":1,"topics":{"/v1/health":{"ok":true,"value":{…}}, …}}

event: change
data: {"seq":2,"topic":"/v1/health","result":{"ok":true,"value":{…}}}
```

- A `snapshot` comes first and replaces everything the client held.
- A `change` carries one topic's whole new value (never a delta), only when its JSON changed.
- A page that wants another topic opens one new stream for all of them, but not before the open one has said
  its first word: closing it sooner starts a slow launcher's whole answer over (18 s became 37 s with every
  answer 6 s late).
- `seq` counts events on this connection. A client that sees a gap reconnects, and the new
  connection starts with a snapshot (resync). The launcher also sends a fresh snapshot when a slow
  client's socket drains after it had to skip changes.
- A comment heartbeat every 20 s keeps proxies from cutting an idle stream; the client
  reconnects when it hears nothing for 50 s.

## Where changes come from (launcher)

`createEventHub` keeps one **group** per topic and caller view (the master token, or one phone).
Many tabs on the same topic share one group, so a topic is read once however many tabs watch.

1. **Writes.** After any successful write route (and a phone's claim), every watched topic whose
   path is a prefix of the write's path, or the other way round, is re-read at once. `PUT
   /v1/notifications` updates `/v1/notifications`; `POST /v1/bots/x/computer/input` updates
   `/v1/bots/x/computer`. Writes reach every tab and phone in well under a second.
2. **The launcher's own writers.** State the launcher changes without a write route (the handoff
   worker's ledger, the channels host and gateway, the room host, the routine clock, the limits
   worker's cycle, the server starting or exiting) is marked by its writer with one line,
   `markChanged(segments)` (`apps/openbots/src/control/changed.mjs`). The control API re-reads
   every watched topic under those segments, once. A read that marks its own topic while it runs
   (Executor's catalog) does not schedule itself again.
3. **Time.** An answer that changes with time alone names when (`DEADLINES`: a channel session's
   or pairing code's end, the quarter hour that a "today" in any time zone rolls over on, the old
   browser key's end), and is read again a second after that.
4. **Outside the launcher.** Only a topic whose answer something else changes keeps an interval
   (`WATCHABLE`, each with what changes it: the Bots' Claude Code sign-in, the pinned server's own
   settings, Executor, Tailscale, the `openbots` CLI in its own process, a Bot's browser, the push
   worker's own status file, a pairing code or request lapsing with no write). Every other topic
   has none (`null`).

Writes whose path is not the topic's but change it are listed in `RELATED` (a Bot's state or
folder written: the channels' Bot list, a room's names and the handoffs' names; the routine clock:
handoffs, rooms and every Bot's limits; `/v1/limits`: every Bot's limits). Nothing goes on the wire
unless the value changed.

The chat page's topics used to be re-read about 2.5 times a second by their intervals; the
channels list alone cost about 16 ms of the launcher's CPU a second with 30 Bots
(`docs/dev/performance.md`).

A phone's stream ends when its device token stops authenticating (revoked, signed out), checked
after every write under `/v1/devices` and on every heartbeat.

## Client (bot-web)

`apps/bot-web/src/connection/launcherEvents.ts`:

- a pure reducer `reduceEvents(state, event)` over `{ status, seq, topics }` with events
  `snapshot`, `change`, `lost` (stream down: every topic reads as that failure, keeping its last
  good value) and `local` (a value a write or a refresh returned);
- one hub per launcher (its control record): the watched topics are ref-counted; the stream
  opens with their union and reopens when the set changes (a short linger absorbs route changes);
- one Effect atom family per resource (`launcherTopic(def)`), read with `useAtomValue` from the
  app's registry. An atom watches its topic while it has readers, and stops when it has none, so
  the stream follows what is on screen;
- the fallback: when the stream can't connect (an older launcher answers 404), one slow poll
  (60 s) re-reads every watched topic with plain GETs. While the launcher is unreachable the hub
  retries the stream with backoff (1 s to 30 s) and on `online`/`visibilitychange`.

### Many tabs in one browser

A browser opens six connections to one address, for all its tabs together, and each open stream is
one of them. Six tabs held all six, and then every other call to the launcher waited: Settings, the
Bots, the seventh tab. So `connection/launcherPlaces.ts` says which tabs may hold one:

- **A hidden tab holds none.** It lets go 5 s after it was hidden, so going from tab to tab opens
  and closes nothing, and at once when a tab in view waits for a place. It then opens the stream
  once a minute for its snapshot and closes it: one short call for everything it watches, the first
  at a random point 15 to 60 s after, so tabs hidden together don't all ask at once. The count in a
  hidden tab's title can therefore be a minute old.
- **A tab in view needs one of four places,** each a Web Lock, which the browser takes back from a
  tab that is closed, crashed or discarded (a crashed one once its process has ended). With none free it waits its turn, reads once a minute,
  and says so in one line above the page (`app/shell/LiveUpdatesNotice.tsx`) after 3 s.
- **A Bot's live screen and the apps feed take a place too,** and give it up when another tab's
  stream waits. A screen without one shows the frame there is every 2 s.
- **`localhost` has one place, beside the four of 127.0.0.1.** Locks belong to the origin, but
  Chrome and WebKit count both spellings against the same six (measured: four held by one and two by
  the other, then nothing got through; Firefox gives each its own six).
- **A page put away for Back** lets go at once and asks nothing until it is shown.
- **Not limited:** a phone or another computer (its launcher is reached over HTTPS, where one
  connection carries many calls) and the desktop app's main window, which shows notices while hidden.
- **Without Web Locks** each tab in view holds its stream and a hidden one doesn't.

A tab shown again may hold old state for a frame or two. The hub says so from the moment it lets go
(`useCatchingUp`), the root element carries it (`data-catching-up`), and what only the launcher knows
(`data-launcher-fed`: a handoff's card, its marks in the sidebar and on Tasks, a group chat's line)
stays as it was and can't be pressed until the first snapshot. It is not hidden meanwhile: the browser
first shows the tab's old picture, so hiding it was a blank flash of 20 to 80 ms. Two guards, each
enough for a click: the stylesheet lets no pointer reach it, and a handoff's card refuses every press
(a key too). Every other marked place only opens a page. After a second a card has no buttons. A Bot's chat, its questions and approvals come over the server's own connection and stay live.

A tab whose place brings no answer for 8 s says that OpenBots tabs from before the last update may be
in the way: those hold their stream hidden or not.

`scripts/qa/tabs-let-go-e2e.ts` checks this with real tabs. What nine tabs ask of the launcher in a
minute, one in view: 11 requests, 3 before (the presence reports), with 1 connection open instead of
15 (six streams, and nine calls that waited).

Writes keep their direct answers (`apply`), so the screen never waits for the stream to echo a
change it caused.

## Topics bot-web watches

`connection/launcherTopics.ts`, one atom family each: health and the bots provider (the launcher
probe, readiness, the setup wizard), the routine clock, push (`/v1/notifications`), the channel
list and a channel chat's messages, devices and remote access (Settings › Devices), a Bot's
computer, a Bot's limits, its event triggers and the event sources, and a sign-in's connection
(Connect apps).

Stores with their own shape follow a topic with `followTopic(topic, onResult, fallback)` instead
of an atom: the handoff ledger (`/v1/handoffs?bot=…`, `/v1/handoffs?open=1`,
`/v1/handoffs/settings`, `lib/handoffs`), the rooms list (`/v1/rooms`, `lib/rooms`) and
Executor's status (`/v1/executor`, `lib/connectors`; its own changes re-read it at once). An
older launcher answers `not_watchable` for a topic its table lacks; the store then reads it on its
old beat. An idle tab then sends only its presence report (`PUT /v1/presence`, every 30 s) besides
the stream (measured with `scripts/qa/frame-budget.mjs --only idle`: 34 requests a minute before, 2 after).

## Not covered

- The computer's frames stay a long-poll: they are bytes at up to 2 a second, not state. It takes a
  place like a stream ("Many tabs in one browser").
- Connect apps' sign-in waits on `/v1/executor/connections/:id` as a topic; the Executor live
  feed (`/v1/executor/live`) stays as it is.
- Clocks that only re-render relative times ("3 minutes ago") are not network polls and stay.
- Still polled: the sign-in probe on the setup wizard's sign-in step (an action that asks T3 to
  probe the Bots' login, 12 s), presence (`PUT /v1/presence`, a write, every 30 s: the launcher
  forgets a report after 45 s), reachability (`lib/reach`), a Bot's connector audit page
  (`lib/connectors`), an open room's page and log (1.5 s), and a phone's token renewal (6 h).
