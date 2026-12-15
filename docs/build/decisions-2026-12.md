# Decisions, December 2026

This record continues [PLAN.md](PLAN.md), which stops on 2026-11-09. It covers the work from
2026-12-11 to 2026-12-15, on `main` up to the merge of PR #252. Each entry says what was decided,
why, and the pull requests on `hrishikeshmane/open-bots` that carry it. Every PR named here is
merged unless it says "not merged".

Rules that bind later work (for contributors, not for people using OpenBots) are in
[docs/dev/rules.md](../dev/rules.md), "Rules from the December 2026 work". They are not repeated
here. No release was cut in this period: the next version, `0.6.0-alpha.13`, is not tagged.

## Install and first run

- **T3 Code is pinned to the stable tag `v0.1.15`, not the newest nightly.** A nightly three days
  later removes a setting the launcher pins off, so moving past it is a decision of its own.
  Executor moved to `2.0.0-beta.87` with it. #6
- **No npm package. OpenBots installs from GitHub Releases.** A one-line installer (`install.sh`),
  `openbots update`, and desktop builds for macOS arm64 and Linux x64 and arm64 (AppImage and deb).
  The release workflow drafts a release only for a pushed `v*` tag, and runs a dry run on any PR
  that changes what its package job reads, and once a week. #11, #58, #59, #61
- **Setup asks nothing on a healthy machine.** The first Bot opens with a hello, one line on what it
  noticed, and a card of three starter jobs plus "I'll type my own". A tap sends the pick as your
  first message. The name questions are gone. Onboarding says only what is true and asks one thing
  at a time. #12, #69, #126
- **A new Bot opens on a two-line hello that OpenBots writes from the template.** There is no model
  turn and no question card. The old intro turn left a card open, and routines and handoffs waited
  behind it. The answers those questions used to set live in the Bot's Memory page. #27
- **"Connect Claude" installs Claude Code into a folder OpenBots owns, from the app.** No terminal,
  and never into your own Claude config. The download is https only, checked by size and sha256, and
  the release manifest's signature is checked against a key pinned in the source. An independent
  review of both installers found no way for a network attacker to run code through them and fixed
  12 smaller defects, with test vectors made by real `gpg`. What is not checked is said in the
  safety guide. #12, #27, #33
- **The always-on service is installed by default.** `--no-service` opts out and is remembered, and
  Settings › Computer has a switch. A dev stack, CI and test installs never get it. This reverses an
  earlier default of off, which meant OpenBots stopped at every reboot. #37, #41, #63
- **The desktop app's first run leaves always-on for later, and records no "no".** A service that
  runs the app's own binary was not yet proven on real machines, and a wrong one would leave a
  broken login item. The switch in Settings turns it on, and refuses with a reason when the app runs
  from a place that goes away (a Mac disk image, an AppImage mount). #44
- **Bring in from Claude Code and Codex happens only on a tap, with counts shown first.** No
  credential comes over: an MCP server's tokens are dropped and the server is listed as off until
  connected. Imported Bots keep the default permission level, never full access. The answer to the
  offer is kept on the computer, so no other browser asks again. #4, #137
- **The launcher installs a Bot's browser itself.** One button in the Computer tab, or `openbots
  tools install`, fetches the same pinned headless browser the server already pins, instead of a
  second pin. Setup fetches it only when a Bot already has its computer on (it is 132 MB). A driver
  pin that drifted from the server's runtime had stopped every Bot's browser; a test now ties the
  two together. #19, #30
- **New Bots start on Claude Sonnet 5.5 at Medium effort.** Your own choice in Settings or on a Bot
  wins. Bots on another model are counted and moved only on your tap. A Bot's effort now also
  carries to its Slack and Telegram chats, handoffs, group-chat seats and routines. #67, #77
- **A reload while a Bot is being made, or deleted, leaves nothing half done.** A cut-off create
  leaves no half Bot. A cut-off delete is finished by itself only while the confirmation is fresh
  (15 minutes); after that, you are asked again. #95, #127
- **An old Codex says it is too old, and nothing is marked ready that cannot reply.** Setup,
  `openbots status`, Settings and a Codex Bot's chat name the Codex found, the oldest one Codex Bots
  work with (the one the pinned server installs) and how to update. Why: with an older Codex, setup
  said ok and every reply failed with a generic error, because that Codex refuses the settings
  OpenBots writes for Codex Bots. The floor is spelled in one place, and a test keeps it equal to the
  server's pin. #194
- **OpenBots' own downloads honour `HTTPS_PROXY` and `NO_PROXY` by themselves, and calls to this
  computer never use a proxy.** Why: behind a proxy a person could not install without knowing
  Node's own proxy switch. The downloads are public, pinned and hashed, so a proxy sees nothing a
  network does not, and a proxy that answers with a page of its own fails the size and sha256 checks
  with a sentence that says the proxy may be in the way. The other half is a tightening: with Node's
  switch on, the launcher's calls to its own server went through the proxy with their keys, in clear
  text, so loopback is now always kept off the proxy for the launcher and every program it starts.
  #170, #208
- **Upgrading from 0.5 keeps every saved choice that has one clear meaning.** "Colored bubbles: off"
  reads as the Neutral accent. Why: the person's choice wins. That switch was ignored because a
  `false` was as often a default as a choice; reading the defaults of every release showed that in a
  document a release wrote it can only be a choice. Anything still unclear reads as before. #196
- **A settings file cut mid-write is set aside, never deleted, and named until the person deletes
  it.** Every file another process or the next start reads is replaced whole. A server
  `settings.json` cut anyway is kept as `settings.json.cut-<time>`, the start goes on with the
  server's defaults, and `openbots status` and Settings › Advanced › Diagnostics name the file. Why: a full disk
  mid-write left a cut file that stopped every later start, and under the always-on service a
  one-time warning reached only the log. The file itself is the record, so nothing can go stale.
  #195, #225
- **Setup survives being interrupted or run twice.** A stop during setup carries on when the same
  command runs again, and a second setup beside a first only removes half-made copies whose process
  is gone. Why: a second setup's start deleted the copy the first one was still making, and a
  stopped setup left an install that counted as done. #179, #230, #234
- **From a clone, every next step names the command that works.** Why: `npm run setup` ended by
  naming `openbots start`, which fails before setup, and setup ended with the dev stack's spelling.
  #186, #202, #250

## Safety

- **New and imported Bots keep the default level, "asks for important things".** Nothing in the
  product needs an account, a cloud service or billing. #4
- **After a restart the server never continues a reply by itself.** A continued reply was a paid
  turn nobody sent, on a model that cannot know which words reached the screen. The cut reply keeps
  its words and gets a "Cut short by a restart" card with Try again. The page says "Restarting…"
  only when the launcher says a restart is under way, so `openbots stop` reads as stopped at once.
  #26
- **Each browser has its own launcher key, so "Sign out others" really signs them out.** Before,
  every browser on the computer shared one launcher token. Wrong guesses are slowed per key, and the
  computer's own key is never refused. #71
- **An approval offered outside the chat's own card shows the whole thing approved.** The Tasks page
  offers Allow once only for a short, one-line command (36 characters at most) or a few short file
  paths; anything longer opens the card to review. A tap or key acts only on a row that has stood
  still for 400 ms. #40
- **An answer that did not reach the computer is never sent again by itself.** If the page goes away
  just after you press Allow, the card comes back and says the press did not arrive, so you press
  again on what is on screen. #41
- **What a browser keeps to paint while the computer is asleep has limits.** The Bot list, recent
  chats and the shell are kept on disk. They are deleted when that browser is signed out, forgotten
  or refused, dropped after 7 days without a confirmed connection, and listed in the safety guide
  under "What a paired browser keeps". #10
- **A Mac Bot is contained as the guide says, and differs from Linux on the network.** From a Bot's
  shell on a Mac nothing on the computer's loopback is reachable. But after you approve a host on a
  card, the shell reaches it; on Linux nothing gets out. The guide and the release notes say so, and
  no sandbox code changed (see Open). The offline safety suite now checks the Mac's sandbox and
  listens on loopback only. #54, #60
- **On macOS, `stop` checks a stale pid's command line before it signals.** The system can reuse a
  process number, and the old check could stop another program. #52
- **The desktop app's bridge to the page is narrow.** The preload exposes named functions only. The
  main process checks a strict shortcut grammar and the sender's frame and origin. The login item's
  command is built from the app's own path, never from the page. #45
- **Templates' red lines only grow.** Updating a Bot to its template's newer version keeps a
  reworded red line beside the new wording, because nobody had checked that the new wording still
  said "ask first". #70
- **Apps on this computer (desktop apps through Cua Driver) is designed, not shipped.** It would
  always run the driver in bounded mode, with a manifest per Bot written by OpenBots, a wrapper that
  asks before send, delete or pay, and 15 of the driver's 68 tools. Browsers, terminals, password
  managers, file managers and system settings are never offered. The first slice is not merged
  (#31): it waits for a spike on a real Mac.
- **A browser or phone key unseen for 60 days opens nothing.** Why: the guide said such a browser
  is dropped, but its key still opened every route while the list hid it, so a person could neither
  see it nor sign it out. #146
- **Every commit pushed to the public repo carries a GitHub noreply address.** The private scan
  that gates a push reads every new commit's author, committer and message, and refuses any address
  but a GitHub noreply one (or an `example.com` / `example.org` one); with a private-word list it
  checks names and messages too. A failure names the commit and the field, never the address or the
  word. Why: the repository is public, a commit's author and message are as public as its files, and
  once pushed they cannot be changed without rewriting history. Contributors set their noreply address
  before they commit (CONTRIBUTING.md). #219

## Chat and feed

- **Replies stream at a reading pace, with a per-word fade, arrival motion and a typing hold.** The
  fade stayed on after frame budgets were measured against `main`; it is one constant (`WORD_FADE`).
  A failed reply says what to do in one action, and a retry that got through leaves no row. #13, #48
- **Automatic work no longer waits silently behind a card you have not answered.** A handoff to a
  Bot whose only open work is a card waiting on you starts in its own chat. A routine cannot (the
  server queues it in the same chat), so the app says it waits for your answer. One rule decides
  whether a Bot is at work, read by every worker. #22
- **The feed draws only the rows near the view, with our own window.** The upstream list component
  was not used: setup does not install it, and it reorders rows, which breaks the feed's row rules
  and lookups. Every message keeps a wrapper, far rows are drawn as one spacer per box, and group
  chats use the same window. Ctrl+F in a chat is the app's own find and reaches every message. #39,
  #49, #123
- **Streaming into a long chat does less work per word.** A streamed word re-derives only its
  reply's rows, checked by a property test against the full derive (which found and fixed a stale
  step-duration bug). A chunk reads only the rows it draws. The target, a 2,000-message chat costing
  at most 1.25 times a short one, is not met yet (measured 1.34 to 1.72 times after #145). #56, #88,
  #123, #145
- **A "New" line marks where the messages since you last looked begin.** #76
- **A message that could not be sent keeps its words.** While the computer is away the composer
  still knows a reply is under way, so a failed steer or queue gives the words back, and they
  survive a reload as a draft. Nothing is re-sent by itself. #120, #134
- **People read "group chat", never "room".** Routes, file names and what Bots read keep "room".
  Group chats are searchable from the sidebar and the Search page. The line under a group chat's
  composer saying who a message goes to and what it costs came back: it had been dropped without a
  decision. #48, #96, #109, #114, #128, #133
- **A card's letter keys pick from that card.** #93
- **One offer at a time.** On the first run the morning brief offer waits until the bring-in offer
  is answered or dismissed, and any offer waits until the chat's newest reply has gone through. An
  unanswered offer still stays where it is. Why: two offers stacked under the first reply, and a
  first message that failed showed "Want a morning brief?" under its error card. #148, #213, #220
- **An offer never outshouts a card that waits on you.** Offers are quiet pills, so the one filled
  button on screen is the decision. Why: a chat with an approval waiting showed two filled buttons,
  the decision's and an optional offer's. #197
- **Dates, times and numbers are written in the app's language.** An English locale keeps its own
  clock and date order; any other gets plain English. Why: under an Arabic browser a chat's time
  read Arabic digits and an Arabic "AM" beside English words. #239

## Bots and routines

- **A morning brief and daytime check-ins, both off until you turn them on.** They are two ordinary
  routines on the primary Bot. A launcher worker decides in code whether anything is worth sending,
  so a quiet day makes no model call. #21, #99
- **A Tasks page answers "what are my Bots doing and what do they need".** Waiting on you, Working,
  and Done today, with one quiet row in the sidebar. The app badge counts Bots; the page counts
  rows. A side chat's card marks the Bot's sidebar row, and a tap opens that chat. #40, #46, #73,
  #94
- **A one-time routine stays "Ran once" after the server removes it.** A skipped slot reads Missed
  with Run now, not "Failed last time". #29
- **A fallback model answers a message the Bot's own model could not.** Only a model you picked,
  only before any output or tool call, only for a named cause (a usage or rate limit, a sign-out, an
  overload, a dropped connection), never twice for one message, at most 3 times an hour per chat.
  The API's status decides the cause when there is one. Routines, Slack and Telegram, handoffs,
  group chats and attachments are left out for now. #80, #107, #110, #124
- **What every Bot reads was rewritten.** It opens with who decides, then the reply you need, how to
  work and finish, and memory. A routine ends one of three ways: a result, a checked quiet, or an
  honest failure. All 14 templates and OpenBot got souls in one house style, and every red line is
  pinned by a test. Existing Bots get the new standing rules; the new soul only through the template
  update, on a tap with Undo. #55, #70
- **Making, hiding and deleting a Bot says what happened.** A second Bot from a template is named
  before the tap, Hide has Undo, and Delete lands on Home with a toast. #35
- **A paused routine's row in the Bot panel says "Paused" without its time.** The time stays in the
  row's title and in the routine's dialog; a routine that will run keeps its time beside its
  marker. Why: at 1440 px the name, the time and the marker cut each other off ("End-of-day …",
  "Weekd…"), and a paused routine will not run at that time anyway. #216
- **A routine edit cut off by a stop says "Unsaved" on its row, and is not finished by itself.** Why:
  the edit's new time was never written anywhere, and resuming a routine nobody saw resume is the
  wrong side to err on. #235
- **Slack and Telegram's files are trimmed to stay readable, and nothing unfinished is trimmed.**
  Each file is kept under three quarters of what its reader takes, oldest finished entries first; a
  post still waiting, a delivery under way and a queued message always stay. Why: the files were
  pruned only by age, and once one passed its reader's 1 MB cap the channel stopped delivering:
  within a week at about a hundred messages a day. #233

## Avatars

- **Our own pixel family is the default avatar, drawn by us.** About 20 characters, generated from
  one source with a flat family one constant away (`AVATAR_FAMILY`). No asset, code or drawing of a
  reference app was used. The player is lottie-web's light build vendored as one file (MIT, its
  sha256 equal to the npm tarball's), not a new dependency. #20
- **The pixel family was redrawn finer: 24×24, a shadow side, a highlight and a slight grain.**
  Motion runs at 24 frames a second with easing. Below 48 px the glint and the long blink are
  dropped and grain shows only where it covers a whole screen pixel, to keep the sidebar cheap. #38
- **Sidebar avatars wake only when a frame changes, and share one clock.** The phone app plays the
  same animations as the web. Drawing avatars off the main thread is not merged (#142): its pixels
  differ on a GPU raster path, which headless Chrome cannot show. #79, #125

## Performance

- **A first frame at once, and a cold-start cache.** A boot shell paints in about 68 ms instead of
  840 ms on a cold load, the sidebar skips off-screen rows, and the browser keeps the last state to
  paint before the server answers (measured on the build of that time). Six `:has()` rules on feed
  rows were three quarters of the style time of a streamed reply; the feed now marks rows itself.
  #7, #10
- **Speed is measured against T3 Code's own web app, on one stack.** `scripts/qa/perf-vs-t3.ts` and
  `docs/dev/performance.md` hold the table. OpenBots was faster or equal on loads, switches,
  Settings and the sidebar, and behind on bytes over the wire. #89
- **The launcher compresses the web app.** Brotli or gzip, once per file and version, off the event
  loop. A first visit over a slow link downloads 2.4 MB instead of 7.3 MB. #87
- **Group chat search gives the launcher's event loop back.** It read and matched up to 64 MiB in
  one pass (893 ms blocked, measured); it now pauses every 8 ms (18 ms worst). #128
- **The launcher reads a watched topic when it changes, not on a timer.** Why: one topic cost 31 to
  49 ms per read every 3 s on the launcher's one thread; with a chat open the launcher's CPU went
  from about 25 to about 8 ms a second. #178
- **Tasks draws only the rows near the view once it has more than 80.** Why: 517 rows was a 222 ms
  task on open, and 2,000 froze the tab. #241
- **What grows when OpenBots runs for hours was measured, and each growth found was fixed.** The
  Slack and Telegram files, an open tab's presence reports, the handoff worker's maps, the connected
  apps' log, and a 430 ms block the first time a Bot's panel opened (now 24 ms). #226, #228, #233,
  #236, #238, #242

## Architecture

- **The layer rules are enforced in `npm run check`.** `scripts/check-layers.mjs` holds the table,
  the two known breaks were cleared, and import cycles are kept at zero. #62, #106, #108
- **The CLI is one module per command group.** What it prints was snapshotted byte for byte first,
  then `bin/openbots.mjs` went from 2,223 lines to 464 with output unchanged. #132, #135, #141
- **The app decodes every launcher answer before it reads it.** A launcher one version off, or
  something else on the port, now shows "Couldn't read what your computer sent." instead of a blank
  list or a crash later. The control client and the launcher's route handlers are split by area.
  #81, #115, #116, #118
- **Files that other processes read are replaced whole, by rename.** A pid or state file rewritten
  in place could be read empty, which made a starting sidecar (and the launcher's own start) look
  absent. An empty `/proc/<pid>/cmdline` during exec is read again before it counts. #28
- **Code nothing reaches is removed.** #83, #140
- **The largest files were split along named seams.** The chat feed, the Bots' settings writer, the
  handoff worker, the channels and browser hosts, readiness and the sandbox each lost their leaf
  parts to their own files, with tests unchanged. `docs/dev/architecture.md` names each package's
  seams and the checks that hold them. #203, #204, #205, #206, #210, #211, #212, #214

## Platforms

- **macOS: the terminal install works on a real Mac.** The one-line installer, launchd always-on and
  uninstall were run there. On a Mac, always-on Off moves the plist out of `~/Library/LaunchAgents`,
  uninstall asks (default No) before deleting your Bots, and the guide says which Gatekeeper button
  to press. The Mac app is unsigned. #52, #53, #60
- **A Bot's computer (its own browser) runs on Linux only for now.** The plan for a Mac is a browser
  host in the Mac's own sandbox, then Apps on this computer. #30
- **The phone app is the web app for the first release.** The native app builds, but is not ready to
  hand out: it had no push, voice, attachments, group chats, Tasks or settings when last checked.
  Phone web fixes: no zoom into fields, taps that land, a phone on its side clear of the home
  indicator. #51, #84, #86
- **Windows runs through WSL 2.** Inside WSL 2 OpenBots installs and runs as on Linux, with the same
  sandbox, and opens in the Windows browser. WSL 1 and a state folder on a Windows drive are refused
  with a sentence that says what to do. A native build would have no shell sandbox and no box for a
  Bot's browser, so it would be a weaker product. #66
- **Stock Ubuntu 24.04 needs one AppArmor step for Bots' commands.** Setup names the step. OpenBots
  never turns the restriction off itself and never runs sudo. #105, #130, #131

## Settings and look

- **The shell was redesigned in six parts from one design note and mockup.** The sidebar and its
  tokens, the chat surface, the Bot panel (which now holds every Bot setting), the model picker with
  reasoning effort, the account menu with Settings as one dialog, and the Computer tab with a Bot's
  browser live in its panel. `docs/design/shell/` has the note. #3, #7, #14, #15, #16, #18, #19
- **Settings gained appearance, notifications, voice and usage.** Five themes (Light, Warm, System,
  Dark, Black), a chat width and a motion choice; quiet hours set by dragging a line of the day, and
  a live notification-permission banner; reading voices you can hear, speed and dictation; and one
  sentence saying whether this week's routines fit, worded as an estimate. #9, #34, #36, #42, #45,
  #46
- **A control that does nothing is not shown.** The Fallback row stayed hidden until the switch
  behind it was built (#124). #15
- **The app starts with site data blocked.** Two storage reads at load threw and left it on its boot
  shell. #42
- **Calm fixes across the app.** Instant palette changes, one sentence said once, phone panel
  titles, the approval card's hierarchy, readable text on a Bot's colour, and System following the
  computer while a page is open. `calm-shots` sweeps every screen for hit targets and contrast. #72,
  #74, #78, #122
- **Pictures in the README and guides were retaken on the current app,** from a demo stack with
  invented names. #47, #48
- **One primary button shape app-wide: the pill.** One rule in bot-ui's `theme.css`; quiet buttons
  keep their shape, and heights and the 44 px phone hit area are unchanged. `calm-shots --audit
  --strict` fails on a square filled button, two primaries in view, a phone target a finger hits in
  under 44 px, or a sideways scroll. Why: the chat cards and Settings drew pills while Connect
  Claude, the Bot panel's Save and dialogs drew rounded rectangles, two shapes for one job. #200,
  #217, #231
- **No Connect apps pill beside the Connect Claude screen.** Why: nothing can run yet, so it only
  competed with the one button that matters. #218
- **OpenBot's second hello line is ten words: "No apps are connected yet. Connect one whenever you
  like."** Other Bots are still counted when there are some. A line a Bot already said is never
  rewritten. Why: it was 25 words with two ideas, and on a first run being the only Bot is no news.
  The pictures that show it were retaken. #222, #240

## Testing

- **The end-to-end suite is a signal again.** It went from 36 passing and 35 failing to the whole
  suite green twice in a row on four lanes, with every real defect fixed and no check loosened. A
  sample of the scripts runs in CI on every PR. The rest run by hand, and a by-hand run on the last
  `main` of this period found scripts that had gone red unseen; they were fixed. #43, #57, #68,
  #102, #175, #189, #193
- **The launcher's tests run as on a stranger's computer.** A scratch home with the temp folder
  inside it, stand-ins for host tools, and live ports refused, so no test reads the real home, a
  host tool or the machine's umask. #64, #75, #82
- **Load-sensitive tests are deterministic.** They wait for the thing they need, not a clock.
  `scripts/qa/browser.mjs` gives Chrome a minute to start and always reports why it did not. #104,
  #112, #129, #138, #144
- **The offline safety suite's controls fire again on today's Claude.** A control that never fires
  proves nothing. #85
- **The daily canary against T3 Code's main branch is green again,** so a red canary means a new
  upstream change, seen before a bump. #92

## Open

These are questions about the product that are still to be decided.

- Whether a Mac Bot's shell gets network after an approved card, or none, as on Linux.
- Whether OpenBots gets a native Windows build, and whether setup may add a Windows login item that
  keeps WSL running.
- Whether the desktop app installs the always-on service by itself, once a real Mac and a real Linux
  desktop pass. Two cases come first: a deleted Mac app must not leave launchd restarting it, and a
  removed deb must not leave a failed systemd unit.
- Whether Stop on one Tasks row keeps pausing handoffs for every Bot, or only for that Bot.
- Whether the newer red-line wording of Chief of Staff and OpenBot ("unless asked") replaces the
  older one ("without asking first") for existing Bots.
- Whether Apps on this computer goes ahead, after a day's spike on a real Mac (#31, not merged).
- Whether the new prompts answer better on a real model, and whether a routine run on a real model
  keeps the Bot's conversation. Every test so far used the fake agent.
- Whether resting sidebar avatars are drawn off the main thread (#142, not merged): its pixels
  differ on a GPU raster path, which headless Chrome cannot show.
- Whether `openbots start` gets faster. That changes how its pairing code is made, so it waits until
  after the first release.
- When to publish the first release, `0.6.0-alpha.13`, and everything about releasing.
