# Testing and QA

Unit tests, the fake provider, driving the app in a browser and every end-to-end script.

## Every script in `scripts/qa`

One row per script. Suite rows run as `node scripts/qa/e2e-all.mjs --out DIR --lanes 1 --port-base P`
plus the flag shown, on six ports from P; by hand, give every script ports of your own (never
3773/3774, never the dev stack's 4773/4779/5174). "Time here" is one run on a 48-core Linux host at
the 1-minute load shown; "suite" marks a time from a whole-suite run on 4 lanes. A script for "the
owner only" needs a real model, a person, real tokens or the real home: never run it from an agent.
`node scripts/qa/e2e-all.mjs --list` prints each suite script's flags. Build the web app first
(`node scripts/ws.mjs build @open-bots/bot-web`). "Stack up" means this checkout's dev stack is
running for `$OPEN_BOTS_DEV_DIR` on the ports given (`npm run openbots -- start`; stop it with
`npm run openbots -- stop`). `stubs/` (Slack, Telegram) and `fixtures/` (a
`claude` stand-in, the real-Claude stub stack below, a clip) are what the scripts run against. On a pull request the `ci` workflow
runs only the eight marked "CI (every PR)". Some checks fail now and then on `main`: [Checks that sometimes
fail](#checks-that-sometimes-fail).

| Script | Command | What it proves | Runs in | Time here |
| --- | --- | --- | --- | --- |
| `appearance-e2e.ts` | `--only appearance` | Settings › Appearance: theme, accent, chat width, motion | the suite | 4 min (load 3-4, suite) |
| `apps-v2-e2e.ts` | `--only apps-v2` | Connect apps against the fake Executor: catalog, sign-in, keys | the suite | 4 min (load 3-5, suite) |
| `away-roster-e2e.ts` | `--only away-roster` | While the computer can't be reached, the sidebar and Tasks say no Bot is at work | the suite | 75 s (load 20), 9 checks |
| `bot-load-e2e.ts` | `--only bot-load` | A Bot's chat opens on every load; an unreadable bot.json says so | the suite | 48 s (load 4), 15 checks |
| `bot-panel-e2e.ts` | `--only bot-panel` | The Bot panel on the built app | the suite | 2 min (load 3-7, suite) |
| `bots-intro-e2e.ts` | `--only bots-intro` | A new Bot's first words; Back on a template's preview closes the preview, then New Bot | the suite | 69 s (load 6-5, suite) |
| `bring-in-e2e.ts` | `--only bring-in` | Bring in from Claude Code and Codex | the suite | 72 s (load 5-5, suite) |
| `channels-e2e.ts` | `--only channels` | A Bot in a Slack DM against the stub Slack | the suite | 4 min (load 7-6, suite) |
| `channels-telegram-e2e.ts` | `--only channels-telegram` | A Bot in Telegram and the router, stub Telegram | the suite | 2 min (load 5-5, suite) |
| `chat-claude-fixes-e2e.ts` | `--only chat-claude-fixes` | Cards, Stop and Deny in the shapes real Claude sends, on the fake agent: a file-change card with no content, Stop while a card waits, Deny outside the fold, a request left pending on a finished run, "Writing", line breaks, an image upload, a Retry replayed once | the suite | 2 min (load 4-6, suite) |
| `chat-feel-e2e.ts` | `--only chat-feel` | Paced replies, arrivals, the typing hold | the suite | 2 min (load 5-6, suite) |
| `chat-polish-e2e.ts` | `--only chat-polish` | Chat polish: your messages, links, scroll; typed lines keep the newest row above the composer, and move nothing while you have scrolled up | the suite | 1.5 min (93-96 s, load 11-16, suite) |
| `claude-locked-down-e2e.ts` | `--only claude-locked-down` | A locked-down Claude Bot asked to run a command: before, the card and the sandbox; locked, no card, no tool offered, the witness never runs (real Claude Code, stub model) | the suite (skips without a Claude Code binary or user namespaces) | 3.5 min (load 3-20), 12 checks |
| `claude-refused-e2e.ts` | `--only claude-refused` | A Claude Bot's sign-in refused mid-chat: the card, its Sign in, what `openbots status`, the setup row and Settings' Claude row say while it is refused and after signing in again, Try again once (real Claude Code, stub model) | the suite (skips without a Claude Code binary or user namespaces) | 4 min (load 4-67), 23 checks |
| `claude-routine-signed-out-e2e.ts` | `--only claude-routine-signed-out` | A routine due while signed out fails once, nothing reruns by itself, Try again runs the routine (real Claude Code, stub model) | the suite (skips without a Claude Code binary or user namespaces) | 3 min (load 8-10), 16 checks |
| `claude-stale-session-e2e.ts` | `--only claude-stale-session` | A stale Claude session recovers, and a chat whose Claude can't start is not started again without end (stub model) | the suite | 34 s (load 6-6, suite) |
| `codex-bots-stub-e2e.ts` | `--only codex-bots-stub` | Codex Bots' approval gate (stub model); a computer without the offline suite's stamp for this Codex gets a stand-in in the run's own throwaway state; skips (exit 2), as the two below, when the only Codex found is older than the server's own and refuses codex-bots' config | the suite | 2 min (load 6-11, suite) |
| `codex-computer-e2e.ts` | `--only codex-computer` | A Codex Bot's computer (stub model); skips (exit 2) when the only Codex found is older than the server's own (`SERVER_CODEX_VERSION`) and refuses codex-bots' config.toml | the suite | 27 s (load 6-6, suite) |
| `codex-held-update-e2e.ts` | `--only codex-held-update` | A Codex Bot's reply and what writes its instance meanwhile, through the real server and native Codex (stub model that holds a reply until the script lets it go) in a sealed namespace: Codex moves to another folder mid-reply, the launcher says it holds that update, Set up pressed in Settings says a Codex Bot is replying and writes nothing, the reply finishes, the PATH is written once after it; Set up pressed as the computer's bubblewrap becomes one OpenBots does not take: the stop goes in at once, the reply ends, no turn runs anything; Set up's answer delayed until after the stop went in: it writes a PATH from before it, a turn still runs nothing, and the next look puts the stop back. Skips (exit 2) without a namespace or native Codex | the suite; needs the built web app | 5 min (load 8-15, suite) |
| `codex-own-signin-e2e.ts` | `--only codex-own-signin` | A person signed in to their own Codex makes a Codex Bot and it answers with no second sign-in (made-up login, stub model, sealed namespace): the link, one renewal in the person's file, what the first screen and Settings say, signing out and in again; `--other-account`: another account, by hand. Skips (exit 2) without a namespace or native Codex | the suite; needs the built web app | 51-63 s (three at once) |
| `codex-honesty-e2e.ts` | `--only codex-honesty` | A Codex Bot says what it did (stub model); the same skip | the suite | 69 s (load 6-8, suite) |
| `denies-come-back-e2e.ts` | `--only denies-come-back` | The Bots' safety settings deleted, cut or changed, moved away and put back, put back by a copy, or changed out of an open chat's sight, and the gate's own files gone: no turn reaches the model from a chat, routine, event, Telegram, handoff, group chat or helper, each says why, and it heals by itself or with Set up; with `--older-checkout`, an update and the way back (real Claude Code, stub model) | the suite (skips without a Claude Code binary or user namespaces) | 7 min (load 8-14) |
| `folder-rules-e2e.ts` | `--only folder-rules` | A Bot folder's own rules lost while its chat is open (the file deleted, `.claude` moved away, moved away and back): put back by itself, and the same chat, resumed by the server where its session had to end, is kept out of another Bot's shell home again; control in each: nothing repaired, the same command reads and writes there (real Claude Code, stub model) | the suite (skips without a Claude Code binary or user namespaces) | 90 s (load 15-27) |
| `cache-bfcache-e2e.ts` | `--only cache-bfcache` | The cold-start cache after a page left while it was still opening it (a full Chrome: skips, exit 2, with only the headless shell) | the suite | 94 s (load 12-7, suite) |
| `tabs-let-go-e2e.ts` | `--only tabs-let-go` | Many OpenBots tabs in one browser: which hold a connection to the launcher, a tab shown again, nine windows in view (a full Chrome with real tabs: skips, exit 2, with only the headless shell) | the suite | 108 s (load 9-14) |
| `cold-cache-e2e.ts` | `--only cold-cache` | The cold-start cache | the suite | 2 min (load 6-10, suite) |
| `computer-e2e.ts` | `--only computer` | Computer use phases 1 and 2 (stub model) | the suite | 2 min (load 8-9, suite) |
| `connect-claude-e2e.ts` | `--only connect-claude` | Connect Claude offline: no CLI to Connected | the suite | 76 s (load 7-9, suite) |
| `connect-e2e.mjs` | `--only connect` | `openbots connect` to a namespaced "remote" computer | CI (every PR) and the suite | 36 s (load 10-12, suite) |
| `continue-restart-e2e.ts` | `--only continue-restart` | Continue on an app's card is never cut off by the restart the app needs, nor answered without the app: from a second tab, with the chat busy at Save, and when that restart fails | the suite | 75 s (load 18) |
| `connect-from-chat-e2e.ts` | `--only connect-from-chat` | Connect an app from the chat | the suite | 2 min (load 11-9, suite) |
| `connectors-e2e.ts` | `--only connectors` | Connectors with the fake backend and mock API | the suite | 17 s (load 12-10, suite) |
| `connectors-editor-e2e.ts` | `--only connectors-editor` | The grant editor | the suite | 51 s (load 10-10, suite) |
| `describe-e2e.ts` | `--only describe` | New Bot's catalog and Describe a Bot | the suite | 48 s (load 9-10, suite) |
| `destinations-e2e.ts` | `--only destinations` | Visible scoping of where things go | the suite | 2 min (load 9-7, suite) |
| `dock-e2e.ts` | `--only dock` | The decisions dock and folded turns | the suite | 4 min (load 4), 103 checks |
| `edit-turns-e2e.ts` | `--only edit-turns` | Two chats of one Claude Bot at once: one runs 30 commands that swap a folder for a link out of the Bot's folder and back, the other saves 20 files there. No file is saved while a command runs, all are in the folder, none outside, and the level answers all of it (real Claude Code, stub model) | the suite (skips without a Claude Code binary or user namespaces) | 2 min (load 4-20), 7 checks |
| `edited-draft-e2e.ts` | `--only edited-draft` | Drafts edited in place | the suite | 88 s (load 10-8, suite) |
| `env-pointers-e2e.ts` | `--only env-pointers` | Set up registers the instances a launcher start writes | the suite | 29 s (load 11-11, suite) |
| `failed-first-reply-e2e.ts` | `--only failed-first-reply` | A first reply that fails: the primary Bot's offer waits for one that goes through (PR #148) | the suite | 38 s (load 3-7), 13 checks |
| `failure-cards-e2e.ts` | `--only failure-cards` | A failed reply names the one thing to tap | CI (every PR) and the suite | 54 s (load 11-8, suite) |
| `fallback-e2e.ts` | `--only fallback` | The fallback switch end to end on the fake provider: each cause switches or not, the way back, the cap, a launcher restart mid-switch; with `--out`, the chat's note and the Bot panel's Fallback row ([The fallback's input](#the-fallbacks-input)) | the suite | about 6 min (load 26-37), 36 checks |
| `feed-reach-e2e.ts` | `--only feed-reach` | Search, find, keys and selection reach every row of a long chat | the suite | 3 min (load 8-6, suite) |
| `feed-window-e2e.ts` | `--only feed-window` | The windowed feed scrolls, pages and streams without jumps | the suite | 6 min (load 8-5, suite) |
| `files-e2e.ts` | `--only files` | Files in and out | the suite | 2 min (load 4), 74 checks |
| `fresh-install-app-e2e.ts` | `--only fresh-install-app` | Fresh-install app items (dev Vite) | the suite | 2 min (load 5-8, suite) |
| `fresh-start-e2e.ts` | `--only fresh-start` | Fresh start and the context ring | CI (every PR) and the suite | 50 s (load 5-7, suite) |
| `ftux-e2e.ts` | `--only ftux` | OpenBot's first run | the suite | 62 s (load 6) |
| `full-disk-e2e.ts` | `--only full-disk` | A real full disk under the server's data (a tmpfs in a user namespace): said once, picked up again by itself (PR #158) | the suite (skips without unprivileged user namespaces) | 2 min (load 3-9), 8 checks |
| `handoffs-e2e.ts` | `--only handoffs` | Handoffs phase 1 | the suite | 6 min (load 7-4, suite) |
| `held-edits-e2e.ts` | `--only held-edits` | A person allows edits on the page while another chat of the Bot runs a command that swaps their folder for a link out of it: Allow once, Always allow and Allow edits this session wait on the card, which names the command; nothing is saved while it runs. Deny, Take it back, Stop the Bot's work, a closed page and Revoke across two tabs (real Claude Code, stub model) | the suite (skips without a Claude Code binary or user namespaces) | 5 min (load 17-58, suite), 15 checks |
| `hold-tap-e2e.ts` | `--only hold-tap` | Taps and long presses on a phone, production build | CI (every PR) and the suite | 48 s (load 7-8, suite) |
| `honest-routines-e2e.ts` | `--only honest-routines` | Honest routines and the cap on automatic work | the suite | 4 min (load 8-4, suite) |
| `level-commands-e2e.ts` | `--only level-commands` | What a Claude Bot at "Asks for important things" runs with nobody asked: eight ways to write a delete, a `git checkout` over new work and five ways to read a file outside its folder each wait for the person (the file is still there, its text never reached the Bot), four everyday commands run by themselves, a pattern of many stars is answered in time (real Claude Code, stub model) | the suite (skips without a Claude Code binary or user namespaces) | 2 min (load 4-20), 19 checks |
| `lifecycle-cleanup-e2e.ts` | `--only lifecycle-cleanup` | Create, rename, delete a Bot and what deleting removes | the suite | 75 s (load 8-5, suite) |
| `long-chat-e2e.ts` | `--only long-chat` | A long chat's collapsed work | CI (every PR) and the suite | 51 s (load 5-4, suite) |
| `lost-answer-e2e.ts` | `--only lost-answer` | An answer lost with the page is sent again | the suite | 69 s (load 5-4, suite) |
| `missed-run-e2e.ts` | `--only missed-run` | A missed routine run | the suite | 14 min (load 4-1, suite) |
| `model-picker-e2e.ts` | `--only model-picker` | The model picker | the suite | 63 s (load 4-4, suite) |
| `new-chat-live-e2e.ts` | `--only new-chat-live` | A new chat's first reply shows live (`--codex`: on real Codex; skips, exit 2, when the only Codex found is older than Codex Bots need, `SERVER_CODEX_VERSION`) | the suite | 29 s (load 4-5, suite) |
| `no-terminal-e2e.ts` | `--only no-terminal` | The no-terminal paths | the suite | 57 s (load 4-5, suite) |
| `persona-refresh-e2e.ts` | `--only persona-refresh` | A persona or memory edit reaches the next turn | the suite | 2 min (load 5-6, suite) |
| `phone-loop-e2e.ts` | `--only phone-loop` | The installable app and Web Push | the suite | 5 min (load 5-5, suite) |
| `pickup-hold-e2e.ts` | `--only pickup-hold` | The launcher's provider pickup and a Bot's reply, through the native Claude binary (stub model) inside the stub stack's sealed namespace with a scratch HOME: once the launcher's first look has registered the Bots' instance, the owner's settings (a scratch file) gain a provider variable mid-reply: nothing is written to the instance while the reply runs (every write timed from the server's settings file), a look inside the reply says it is holding, and the update lands once after it; they lose it mid-reply, the update is written at once and the reply's card says to try again; they gain it once more mid-reply and setup's own step for the Bots runs meanwhile: it writes nothing, the reply finishes, the pickup writes it after; Claude Code moves to another folder mid-reply (the Bots' PATH gains it at its end) and, with one deny out of the Bots' settings, a person presses Set up in Settings while the pickup holds that: the deny is back, nothing is written to the instance, the reply finishes, the pickup writes the PATH after | the suite; needs the built web app | 6 min (stub replies held 45 s, three times, and 80 s) |
| `refused-bwrap-e2e.ts` | `--only refused-bwrap` | Bots that already exist, and a conversation already open, when the computer's own bubblewrap becomes one OpenBots does not take: through the real server and the native Claude binary (stub model) inside the stub stack's sealed namespace, a turn asks for a command and it does not run (no file, no bwrap with a command in it seen from the host), also in a Bot made meanwhile; the launcher's copy step, its undo and a package update each take effect with nothing else done; the shell is never open while the server's PATH still leads to the old one. Each card is allowed by the Bot's own permission level or by the script, whichever is first; `settled` says who, from the launcher's records. Skips (exit 2) without a namespace | the suite; the `ubuntu-stock` workflow with Ubuntu's own 0.9.0 and 0.11.1 | 175 s (load 3) |
| `refused-codex-bwrap-e2e.ts` | `--only refused-codex-bwrap` | Codex Bots when the bubblewrap Codex would run becomes one OpenBots does not take: through the real server and native Codex (stub model) in a sealed namespace with no OpenBots tools recorded (as on arm64), a chat, a routine, an event, a Telegram message, a handoff, a Bot made meanwhile and a working folder that hides the stop are each tried, and nothing runs; the same after a restart; every road runs again once a new enough one is there. `--without-stop`: the counter-run, each road runs in the old one though the check fails. Skips (exit 2) without a namespace or native Codex | the suite; the `ubuntu-stock` workflow | 115 s (load 3) |
| `page-asks-first-e2e.ts` | `--only page-asks-first` | Another program on the server's port while two tabs are open and a third is loaded: no request, socket, ticket, upload, picture or file reaches it; the tabs come back by themselves; a page opened as `localhost` beside a program on [::1]; the ports through a tunnel, with and without the launcher's; nine tabs of one browser; a program on [::1] with the launcher's number that would pass the question on and keep the yes; six connections held as tabs from before the update held them; OpenBots stopped and other programs on the launcher's port and on both; a browser the launcher has no record of, connected again from Home. `--report` counts on an older page | the suite | 7 min (load 9-13), 21 checks |
| `primary-e2e.ts` | `--only primary` | The primary Bot | the suite | 51 s (load 4-5, suite) |
| `proactive-e2e.ts` | `--only proactive` | The proactive loop and morning brief | the suite | 74 s (load 6-3, suite) |
| `push-e2e.ts` | `--only push` | Push notifications | the suite | 73 s (load 5-4, suite) |
| `queue-order-e2e.ts` | `--only queue-order` | Messages answered in the order sent, around a failed reply; no browser ([H8](#messages-answered-in-the-order-sent-around-a-failed-reply-h8)) | the suite | 31 s (load 22-17) |
| `quiet-e2e.ts` | `--only quiet` | Quiet at rest | the suite | 5 min (288-303 s, load 1-29, suite) |
| `quiet-hours-e2e.ts` | `--only quiet-hours` | Settings › Notifications and quiet hours | the suite | 69 s (load 4-4, suite) |
| `redirect-e2e.ts` | `--only redirect` | Deny and send | the suite | 48 s (load 4-4, suite) |
| `reading-e2e.ts` | `--only reading` | A chat printed (whole, no sidebar or composer, dark ink), in forced colours (bubbles edged) and copied (who said what) | the suite | about 3 min (load ~30, alone) |
| `rooms-e2e.ts` | `--only rooms` | Group chats phase 1 | the suite | 11 min (load 4-2, suite) |
| `roster-e2e.mjs` | `--only roster` | The roster | the suite | 50 s (load 5-5, suite) |
| `routine-calendar-e2e.ts` | `--only routine-calendar` | The routine calendar and Catch up on start | the suite | 16 min (load 5-3, suite) |
| `routine-events-e2e.ts` | `--only routine-events` | Event routines | the suite | 2 min (load 1-5, suite) |
| `routine-proposals-e2e.ts` | `--only routine-proposals` | Routines you can ask for | the suite | 5 min (load 5-4, suite) |
| `rules-e2e.ts` | `--only rules` | Saved approval rules (stub model) | the suite | 64 s (load 2-2, suite) |
| `rules-scope-e2e.ts` | `--only rules-scope` | Where saved rules apply | the suite | 17 s (load 2-3, suite) |
| `runtime-fixes-e2e.ts` | `--only runtime-fixes` | Runtime fixes through the native Claude binary (stub model) | the suite | 2 min (load 3-4, suite) |
| `search-e2e.ts` | `--only search` | Search | the suite | 2 min (load 8), 35 checks |
| `server-offline-e2e.ts` | `--only server-offline` | The server makes no outside call (network namespace) | the suite | 9 min (load 4-5, suite) |
| `session-allow-e2e.ts` | `--only session-allow` | Whatever a person allows for the session, a Claude Bot goes on asking: ten kinds of card (edits in and outside the folder and in .vscode, commands, a web page), then a different command, a file outside, another Bot's files and, after Revoke, an edit; Claude's own record says "default" at every prompt. A page from before the update that sends "this session" straight to the server: that Claude process is ended once the chat is quiet, a queued message included, also when the answer lies further back than the server's window of a chat, and the conversation goes on (real Claude Code, stub model) | the suite (skips without a Claude Code) | 6 min (load 19-29), 23 checks |
| `settings-links-e2e.ts` | `--only settings-links` | A link to a Settings row while the launcher is slow: every answer of the launcher's held 4 s (CDP `Fetch`), at 1440 and 390 the page connects and each link ends with its row in view and focused, whether the row is drawn only with the answer or pushed down by one; `--rows all` walks every row; `--hold 6000 --hold-for 60` holds them past the 5 s an answer counts for during each link's first minute: the page says that OpenBots takes too long, then connects and draws the row by itself | the suite; needs the built web app | 4 min |
| `settings-modal-e2e.ts` | `--only settings-modal` | Settings as a modal over the chat | the suite | 6 min (load 4-4, suite) |
| `settled-chats-e2e.ts` | `--only settled-chats` | Settled side chats | the suite | 80 s (load 3-2, suite) |
| `sharing-e2e.ts` | `--only sharing` | Bot sharing | the suite | 41 s (load 2-3, suite) |
| `sheet-close-e2e.ts` | `--only sheet-close` | A phone sheet keeps its words while closing | the suite | 67 s (load 3-4, suite) |
| `shell-truth-e2e.ts` | `--only shell-truth` | The shell says what is true | CI (every PR) and the suite | 67 s (load 3-4, suite) |
| `sidebar-rail-e2e.ts` | `--only sidebar-rail` | The sidebar and rail | the suite | 2 min (load 4-3, suite) |
| `sign-ins-e2e.ts` | `--only sign-ins` | Another machine's link and an outside agent are signed out as they sign in, with every code they made and what those signed in; a code `openbots pair` makes gives neither full access; a working Bot, a browser, a phone and the launcher's own sessions stay; what signed in while no launcher ran is ended before the next start answers | the suite | 45 s (load 13-18, alone) |
| `side-chats-e2e.ts` | `--only side-chats` | Side chats | the suite | 2 min (load 4-4, suite) |
| `sign-in-state-e2e.ts` | `--only sign-in-state` | A browser knows whether it is signed in | the suite | 5 min (load 4-4, suite) |
| `start-guard-e2e.ts` | `--only start-guard` | Another program on the server's port, mid-start and while running, gets no credential; the session from before a crash is refused from the restarted server's first answer on; the server killed while the launcher works, and an ordinary restart, add no line to the log; six starts at once make one supervisor | the suite | 3 min (load 6-12), 30 checks |
| `stream-faces-e2e.ts` | `--only stream-faces` | Faces get their players within 300 ms while replies stream: a chat opened mid-reply, another Bot starting, a group chat's next speaker, Tasks | the suite | 64 s (load 2), 6 checks |
| `t3-builtins-e2e.ts` | `--only t3-builtins` | The server never runs its built-in instances on the user's homes | the suite | 34 s (load 4-3, suite) |
| `tasks-e2e.ts` | `--only tasks` | The Tasks page | the suite | 70 s (load 6), 45 checks |
| `tiles-signed-out-e2e.ts` | `--only tiles-signed-out` | New Bot's tiles while signed out | CI (every PR) and the suite | 27 s (load 3-4, suite) |
| `ui-catchup-e2e.ts` | `--only ui-catchup` | Small UI packages on the production build | the suite | 2 min (load 4-4, suite) |
| `upload-restart-e2e.ts` | `--only upload-restart` | A restart of OpenBots while a file is part way up: Retry, nothing sent by itself, nothing twice (PR #180) | the suite | 50 s (load 3-9), 15 checks |
| `usage-backfill-e2e.ts` | `--only usage-backfill` | Usage counts every run of the week | the suite | 37 s (load 4-5, suite) |
| `voice-e2e.ts` | `--only voice` | Dictate, Read aloud, a Bot's voice | the suite | 2 min (load 5-4, suite) |
| `work-behind-card-e2e.ts` | `--only work-behind-card` | Automatic work behind an unanswered card | CI (every PR) and the suite | 41 s (load 5-5, suite) |
| `template-update-e2e.ts` | `--only template-update` | A Bot from an older template takes the newer one on the owner's tap | the suite | 38 s (load 5), 21 checks |
| `unread-line-e2e.ts` | `--only unread-line` | The "New" line in a chat and a group chat | the suite | 2 min (load 1-13), 26 checks |
| `package-e2e.mjs` | `node scripts/qa/package-e2e.mjs --tarball T --ports S,W,C --release-port R` (`--scratch DIR`: it works in a new folder in DIR) | The release package: sums, the launcher suite on the packed files, install, start, update, uninstall, install.sh against a local release site. `cron` only when named (writes the real crontab) | release workflow (`sums,installer,update`); the rest by hand | 4 min (load 15), 92/93 at umask 077: two launcher tests expect mode 0755; sums,suite at umask 022: 15/15 in 43 s |
| `first-run-journey.mjs` | `node scripts/qa/first-run-journey.mjs --tarball T --out DIR --ports S,W,C --executor-port E --stub-port N --installer --release-port R` | A newcomer's README install in a throwaway HOME to the first reply, counted | by hand | 44 s (load 9), setup 25 s, first reply 7 s |
| `remote-e2e.ts` | `node scripts/qa/remote-e2e.ts --t3-port … --control-port … --web-port … --gate-port … --router-port … --serve-port … --user-serve-port … --shots DIR` | Remote access through a fake Tailscale Serve, offline | by hand | 2 min (load 64→45), all checks pass |
| `restart-mid-reply-e2e.ts` | `node scripts/qa/restart-mid-reply-e2e.ts --root DIR --port P --control-port C` (stack up) | A restart mid-reply keeps the cut reply and starts no turn | by hand | 71 s (load 42), 4/4 checks |
| `server-primitives-e2e.ts` | `node scripts/qa/server-primitives-e2e.ts --bot SLUG --t3-port P` (stack up) | Once routines, fresh sessions, handoff deliveries and a deleted chat on the server | by hand | 88 s (load 30), 11/11 |
| `worst-case-e2e.ts` | `node scripts/qa/worst-case-e2e.ts --web-port W --out DIR --cleanup` (stack up; starts its dev Vite) | Worst-case data on every surface: audits and shots (a measurement; it fails only when the page with the setup row shown, at 1440 and 390, is wider than its window) | by hand | 10 min (load 61→36), its own dev Vite, a fresh stack |
| `t3-dedicated-home-e2e.ts` | `node scripts/qa/e2e-all.mjs --out DIR --lanes 1 --port-base P --only t3-dedicated-home --with-real-home` | The server and every claude-bots process use the dedicated home; reads the real home and makes one cloud identity call | the owner only | not run by agents |
| `hide-t3-screens.ts` | `node scripts/qa/hide-t3-screens.ts --t3-port … --control-port … --web-port … --out DIR` | No screen a person reaches says "T3" | by hand | 76 s (load 45), 27/27 |
| `launcher-silence.ts` | `node scripts/qa/launcher-silence.ts [--folders 1,300,1355] [--runs 3] [--t3-port N --control-port N --web-port N] [--max-silence MS]` | The longest the launcher goes without answering `GET /v1/health`, and the web app's page (each asked every 20 ms), and all its answers over 50 ms added up (beside them an idle server asked the same way), at a start and through one ensure of the Bots' settings, with that many Bot folders; past Claude's limit the launcher writes the lock-down. `--max-silence` exits 1 above it | by hand | 1 to 3 min a run |
| `calm-shots.ts` | `node scripts/qa/calm-shots.ts --out DIR --t3-port … --control-port … --web-port … [--strict --audit --dialogs]`; `--self-check` alone needs no stack; `--help` lists every flag | Shots of every surface on a seeded private stack, and the taste rules: one primary, pills, what a finger hits, larger text with `--text-size`/`--baseline`, dialogs ([Every screen](#every-screen-before-and-after-a-ui-change)). With no `--widths` it shoots 1440 and 390, and with `--strict` 1440, 390, 844x390 and 1024x768-touch; `--themes`, `--surfaces`, `--keep`. Exit 1 on a broken rule under `--strict`, a value it can't use or a failed run; 2 on a flag it doesn't take or no `--out` | the nightly workflow's `calm-audit` job (e2e-nightly.yml); by hand before and after a UI change | 24.5 min on a GitHub runner for `--strict --audit --dialogs` at the four shapes; `--self-check` seconds |
| `calm-shots-artifacts.mjs` | `node scripts/qa/calm-shots-artifacts.mjs --from DIR [--log FILE] --to DIR` | Copies a calm-shots run's rules.json, manifest and log, masked as e2e-artifacts.mjs masks them, and the pictures of only the shots that broke a rule or were not ok; refuses to upload a leftover secret | the nightly workflow's `calm-audit` job (e2e-nightly.yml), on failure | seconds |
| `calm-shots-seed.ts` | imported | calm-shots' seeded stack: six Bots from the templates, their chats, a handoff, an approval, a question, a group chat, Connect apps; and the finale's answering of what waits | used by calm-shots.ts | runs inside calm-shots.ts |
| `calm-shots-surfaces.ts` | imported | calm-shots' surfaces: each shot's path, what shows when it is ready, and how its screen is put in its state and back | used by calm-shots.ts | runs inside calm-shots.ts |
| `calm-shots-audit.ts` | imported | calm-shots' page checks (the counter, the design audit, the phone-target probe and its self-check) and the taste rules read from them | used by calm-shots.ts | runs inside calm-shots.ts |
| `codex-wrapper-shots.ts` | `node scripts/qa/codex-wrapper-shots.ts --out DIR` (needs a native Claude Code and a namespace) | A `codex` that is a wrapper and can't start with the Bots' home: what Settings' Codex row says and links, a Codex Bot's message refused with it, a Claude Bot that still answers; shots at 1440 and 390, both themes | by hand | about 2 min (load 5), every check passes |
| `providers-shots.ts` | `node scripts/qa/providers-shots.ts --out DIR --t3-port … --control-port … --web-port …` | Settings › Models, the account menu, Connect apps: shots and checks | by hand | 6 min (load 3), all checks, after the repairs |
| `connectors-screens.ts` | `node scripts/qa/connectors-screens.ts --out DIR --t3-port … --control-port … --web-port …` | The connectors screens at three widths | by hand | 2 min (load 19), 42 shots, all checks, after the repair |
| `readme-shots.ts` | `node scripts/qa/readme-shots.ts --out DIR --t3-port … --control-port … --web-port …` | The README's and guides' pictures, with no host or user name | by hand | 6 min (load 8), three stacks, --stack-step 5 |
| `bots-screens.ts` | `node scripts/qa/bots-screens.ts --out DIR --port P --control-port C --web-port W` (stack up) | The Bot lifecycle screens at three widths | by hand | 78 s (load 20), 42 shots, after the repair (first run failed on a stale selector) |
| `bots-lifecycle.ts` | `node scripts/qa/bots-lifecycle.ts --private --port … --control-port … --web-port … --shots DIR` | Create, edit, export, import, delete a Bot through the UI, checked on disk | by hand | 3 min (load 25), 91/91, --private |
| `custom-api-real.ts` | `node scripts/qa/custom-api-real.ts --t3-port … --control-port … --web-port … --shots DIR` | Add your own API against the pinned real Executor, offline | by hand | 70 s (load 38), all checks pass |
| `proxy-record.mjs` | `node scripts/qa/proxy-record.mjs --port P --log F.jsonl` (stop it with `kill <pid>`), then `--summary F.jsonl` | What a person's proxy sees: each CONNECT host and bytes; nothing to this computer, no plain request ([Behind a proxy](#behind-a-proxy-proxy-recordmjs)) | by hand | setup + start + tools install: 30 s (load 11), 5 hosts |
| `executor-shapes-real.mjs` | `node scripts/qa/executor-shapes-real.mjs --port N` | The pinned Executor still answers the shapes OpenBots reads (for `npm run executor:bump`) | by hand | 20 s (load 32), all checks pass |
| `cancelled-sign-in-real.mjs` | `node scripts/qa/cancelled-sign-in-real.mjs --prepare DIR` once (fetches public packages), then `… --data DIR` with nothing fetched | A sign-in cancelled in OpenBots saves nothing in the pinned real Executor, whenever its Allow comes; a stand-in service on loopback | by hand | about 45 s (load 20), 52 checks pass, in a namespace with no network |
| `perf.ts` | `node scripts/qa/perf.ts --label NAME --t3-port … --control-port … --web-port … [--runs 5] [--bots 30 --chats 200]` | Load, open, scroll, stream, reconnect timings on the production build; `--only tasks` the Tasks page at many rows, alone, on its own `--state`; `--chats N` seeds a long history (N chats over the Bots' own and side chats) for perf-vs-t3; `--cpu-profile DIR` a CPU profile of each measured stream and Tasks wheel; `--trace DIR` a DevTools trace of each (read with trace-frames.mjs) | by hand | 11 min (load 25→17), --runs 1 --profiles fast |
| `perf-profile.mjs` | `node scripts/qa/perf-profile.mjs FILE.cpuprofile --dist apps/bot-web/dist` | Where a perf.ts CPU profile's time went, by source function | by hand | 1 s (load 17), on perf.ts --cpu-profile |
| `trace-frames.mjs` | `node scripts/qa/trace-frames.mjs FILE.trace.json [--slow 34]` | A perf.ts `--trace` frame by frame: main-thread time by phase (script, style, layout, paint, composite, gc) for every frame and the slow ones | by hand | 0.2 s (load 8), on a 2,000-row Tasks wheel trace (13 MB) |
| `frame-budget.mjs` | `node scripts/qa/frame-budget.mjs --web-port W --bot SLUG --seed`, then `--chat … --only …` (stack up) | Long tasks, dropped frames and renders per scenario | by hand | 57 s (load 11), --only load,switch,palette,scroll after --seed (547 s, 24 replies) |
| `motion-trace.ts` | `node scripts/qa/motion-trace.ts --t3-port … --control-port … --web-port … --out DIR --reduced-motion` | Frame cost of the most used animations (sidebar, Settings, a card, the composer, a Tasks row, a code block's Copy) at 1x and 4x CPU and reduced motion, with a screencast of each ([Motion trace](#motion-trace-motion-tracets)) | by hand | 6 min (load 47→88), 30 cases with --reduced-motion, all driven |
| `bots-scale.ts` | `node scripts/qa/bots-scale.ts --count 40 --out M.json`; `--cleanup M.json` (stack up) | Seeds many real Bots for the perf scripts | by hand | 62 s (load 34), 40 Bots; --cleanup 102 s |
| `bots-perf.mjs` | `node scripts/qa/bots-perf.mjs --slug scale-01 --web-port W` (after bots-scale) | How long pages take with many Bots | by hand | 52 s (load 24), --runs 3 |
| `avatar-perf.mjs` | `node scripts/qa/avatar-perf.mjs --slug scale-01 --web-port W --out F` (after bots-scale) | What the avatar animation costs | by hand | 4 min (load 70→17), --runs 3 |
| `roster-bots.ts` | `node scripts/qa/roster-bots.ts --out M.json`; `--cleanup M.json` (stack up) | The mockup's eight roster Bots in their states (also roster-e2e's seed) | by hand | 11 s (load 32), 8 Bots; --cleanup 13 s |
| `roster-screens.mjs` | `node scripts/qa/roster-screens.mjs --manifest M.json --out DIR --web-port W` (dev Vite) | Roster shots beside the mockup's | by hand | 2 min (load 33→57), with roster-measure and its dev Vite, desktop-light |
| `roster-measure.mjs` | `node scripts/qa/roster-measure.mjs --manifest M.json --web-port W` (dev Vite) | What the roster costs on the wire | by hand | in the row above, --seconds 10 |
| `chat-bot.ts` | `node scripts/qa/chat-bot.ts --slug S --root DIR --port P`; `--cleanup ID` (stack up) | A Bot to chat with, without the lifecycle UI | by hand | 4 s (load 42), make and --cleanup |
| `walk.mjs` | `node scripts/qa/walk.mjs steps.json` (stack the environment names) | Exploratory: a browser.mjs steps file after pairing | by hand | 5 s (load 40), pair, Settings, a shot |
| `control-sidecar.mjs` | `node scripts/qa/control-sidecar.mjs --port N --web-port W` | Dev: this checkout's launcher API beside a running stack | by hand | 1 s (load 15), up, health 200 with the token, SIGTERM closes |
| `browser-dbus-check.mjs` | `node scripts/qa/browser-dbus-check.mjs` | QA browsers leave no dbus-daemon behind | by hand | 2 s (load 25), ok |
| `prompt-eval.ts` | `node scripts/qa/prompt-eval.ts --base REV --t3-port … --control-port … --out DIR` | Two prompt versions side by side on 15 scenarios: on the fake agent a wiring check; `--real claude --turns N` (the owner's: real model turns) compares answers | by hand | 2 min (load 10), fake agent: 15 scenarios, 61 wiring checks, 0 real turns |
| `channels-real.ts` | `node scripts/qa/channels-real.ts [--surface telegram]` | Slack or Telegram for real: a person, a sandbox workspace and tokens (exit 2 without) | the owner only | without tokens: exit 2, says what to set |
| `changelog-wave1-real.ts` | `node scripts/qa/changelog-wave1-real.ts` | Tidy up and @everyone on real Claude | the owner only | not run by agents |
| `codex-bots-live-cards.ts` | `node scripts/qa/codex-bots-live-cards.ts --t3-port … --control-port …` | Live approval cards on real Codex turns | the owner only | not run by agents |
| `codex-bots-real.ts` | `node scripts/qa/codex-bots-real.ts --t3-port … --control-port …` | The hardened Codex instance on real Codex turns | the owner only | not run by agents |
| `codex-parity-real.ts` | `node scripts/qa/codex-parity-real.ts` | Codex parity sweep on real Codex | the owner only | not run by agents |
| `connectors-real-turn.ts` | `node scripts/qa/connectors-real-turn.ts` | One real Claude turn with connector tools | the owner only | not run by agents |
| `describe-real.ts` | `node scripts/qa/describe-real.ts` | Describe a Bot on one real Claude turn | the owner only | not run by agents |
| `handoff-real.ts` | `npm run verify:handoff-real` | A handoff into a real Claude Bot | the owner only | not run by agents |
| `handoff-session-allow-real.ts` | `node scripts/qa/handoff-session-allow-real.ts` | "Allow this session" across a restarted session, real Claude and Codex | the owner only | not run by agents |
| `proactive-real.ts` | `node scripts/qa/proactive-real.ts` | One real morning brief | the owner only | not run by agents |
| `rooms-isolation-real.ts` | `npm run verify:rooms-isolation` | A group chat seat can't read another Bot's files, real Claude | the owner only | not run by agents |
| `wave3-real.ts` | `node scripts/qa/wave3-real.ts` | Batch approvals and the usage question on real Claude | the owner only | not run by agents |
| `wave4-real.ts` | `node scripts/qa/wave4-real.ts` | Edited drafts and event routines on real Claude | the owner only | not run by agents |
| `e2e-all.mjs` | `node scripts/qa/e2e-all.mjs --out DIR --lanes 4 --port-base P` (`--list` for each script's flags; `--shard K/N` one of N parts) | The runner: every `*-e2e` script on private lanes, results.md; a check named in e2eQuarantine.mjs reads `quarantined`; a script left unrun because its lanes were retired (a port held by something else) fails the run | CI (every PR), the nightly workflow (e2e-nightly.yml, `--shard K/4` on four runners) and the suite | 6 min (load 4→8), 8 scripts on 3 lanes; the whole suite on 4 lanes is about 55 min |
| `offline-suites.mjs` | `node scripts/qa/offline-suites.mjs install --into DIR [--only claude\|codex]`, `… run --log FILE [--summary FILE] -- <suite command>` | Installs Claude Code by the launcher's installer (signed manifest, sha256) and the pinned server's Codex (pinned sha256 and size), for this computer's platform; runs one offline safety suite and reads its header and SKIP lines: a pass is exit 0 with no skip | the nightly workflow's `safety` (Linux) and `safety-mac` (macOS) jobs, and its browser-suite job (`install --only claude`: computer-e2e and the other scripts that drive the native Claude skip without it) (e2e-nightly.yml) | install about 30 s; a run as long as its suite |
| `e2e-artifacts.mjs` | `node scripts/qa/e2e-artifacts.mjs --from DIR --to DIR` | Copies an e2e-all run's results and only the failing (or quarantined) scripts' logs and shots, every pairing link, pairing code, bearer and credential shape masked; refuses to upload a leftover | the nightly workflow (e2e-nightly.yml) | seconds |
| `e2eEnd.mjs` | imported | How a run of the suite ends: the counts, each script that left scratch with what it left, the re-run line, and the exit code (1 when a script failed, timed out or left scratch, even with every check passed, or was not run because its lanes were retired), as one pure function `scripts/test/e2eEnd.test.mjs` holds | used by e2e-all.mjs | runs inside e2e-all.mjs |
| `e2eQuarantine.mjs` | imported | The named quarantine: a runner-unstable check with its cause and the PR or issue that fixes it (empty list) | used by e2e-all.mjs | runs inside e2e-all.mjs |
| `browser.mjs` | `node scripts/qa/browser.mjs --steps FILE` | Headless Chrome steps runner (used by most scripts); a `goto` that changes only the #hash returns at once, as `cdp.mjs` does (it fires no load event) | used by other scripts | runs inside the scripts that use it |
| `cdp.mjs` | imported | DevTools-protocol driver | used by other scripts | runs inside the scripts that use it |
| `findChrome.mjs` | imported | Which Chrome the scripts drive | used by other scripts | runs inside the scripts that use it |
| `fullChrome.mjs` | imported | A full Chrome that starts here, for real tabs and the back/forward cache | used by other scripts | runs inside the scripts that use it |
| `dbus-reaper.mjs` | imported | Stops a QA browser's leaked dbus-daemon, found by that browser's own profile folder (`lib/ownProcesses.mjs`) | used by other scripts | runs inside the scripts that use it |
| `chromeProfile.mjs` | imported | The QA browsers' flags and seeded throwaway profile: none of a full Chrome's own calls home; `removeChromeProfile` removes the profile and the one-instance folder (`com.google.Chrome.XXXXXX`) a full Chrome makes for it in the temp dir, which a killed Chrome never removes | used by other scripts | runs inside the scripts that use it |
| `midnight.mjs` | imported | `await pastMidnight(ms)`: before a stretch whose checks speak of "today" (a caption, a day's count), waits until just after a midnight the stretch would cross (this process's zone, or one it is given); any other minute it does nothing | used by other scripts | not run alone |
| `removeState.mjs` | imported | How every QA script removes the scratch it made (`removeState(dir)`): Node's own retries, read-only parts made writable; a folder it still cannot remove is one `state left:` line naming what is left and the process that holds it, never a throw after the result line (the suite counts it: "scratch left" in `e2e-all.mjs`) | used by other scripts | runs inside the scripts that use it |
| `pairing.mjs` | imported | One-time pairing links | used by other scripts | runs inside the scripts that use it |
| `roster-lib.mjs` | imported | Shared roster and pairing helpers | used by other scripts | runs inside the scripts that use it |
| `perf-page.mjs` | imported | perf.ts's in-page probe | used by other scripts | runs inside the scripts that use it |
| `fake-executor-http.mjs` | imported | A fake Executor over HTTP (also the launcher's tests) | used by other scripts | runs inside the scripts that use it |
| `fake-serve.mjs` | run by remote-e2e | A fake Tailscale Serve | used by other scripts | runs inside the scripts that use it |
| `fake-tailscale.mjs` | run by remote-e2e | A fake `tailscale` CLI | used by other scripts | runs inside the scripts that use it |
| `fake-ssh.mjs` | run by connect-e2e | A fake `ssh` into a network namespace | used by other scripts | runs inside the scripts that use it |
| `fake-systemctl.mjs` | run by first-run-journey `--service-default` and the desktop launch check (release workflow) | A fake `systemctl --user` | used by other scripts | runs inside the scripts that use it |
| `release-server.mjs` | `node scripts/qa/release-server.mjs --dir DIR --port N` | A local copy of the release site (package-e2e, first-run-journey) | used by other scripts | inside package-e2e and first-run-journey |
| `fallback-probe.ts` | `node scripts/qa/fallback-probe.ts --t3-port … --control-port … --web-port …` | What a failed run records and whether the fallback would switch, per cause (no model call, nothing switches) | by hand | 27 s (load 6), 10/10 |
| `fallback-mechanics-probe.ts` | `node scripts/qa/fallback-mechanics-probe.ts --t3-port … --control-port … --web-port …` | What the fallback switch relies on in the server: a moved chat answers the retry there, a replayed command adds no run; no browser | by hand | 42 s (load 19-24), 5/5 |
| `card-race.ts` | `node scripts/qa/card-race.ts --web-port W --t3-port P --control-port C [--rounds 3] --out DIR` | Two tabs answer one question card at the same moment: the server takes one answer; the other tab says "Answered elsewhere first" ([Decisions dock](#decisions-dock-and-turn-folds-v04-m5-part-a)) | by hand | 70 s (load 24), `--rounds 1`, 7/7 |
| `soak.mjs` | `node scripts/qa/soak.mjs --out DIR --state DIR [--minutes 30]` (ports 7083/7089/7094/7085 by default; give your own) | What grows over hours of ordinary use: processes, the launcher's thread, the page, the state folder, sockets; then a clean stop and a second start ([A soak](#a-soak-what-grows-over-hours)) | by hand | 30 min and 2 h runs, one stack and one Chrome |
| `soak-heap.mjs` | `node --max-old-space-size=6000 scripts/qa/soak-heap.mjs detached FILE`, `diff A B`, `holders FILE REGEX [--skip REGEX]` | A soak's heap snapshots: detached DOM nodes by tag, what grew between two, and the shortest path that holds a node | by hand | 20 s a snapshot (100 MB) |
| `bots-settings-bytes.mjs` | `node scripts/qa/bots-settings-bytes.mjs <checkout> <bots> [--shape base\|past-limit\|last-resort\|folder-over] [--keep DIR] [--files DIR]` (`--help`) | The bots settings ensure's time (first run, then two that change nothing) and a hash of every file it writes and each Bot folder's `.git` stand-in, on a scratch host with two home spellings, a group chat, a Bot with its Computer off and three `.git`s as sessions leave them; the shapes add the shared lock-down, the last resort, and a Bot folder's file set aside and its lock-down: two checkouts with the same hash write the same bytes. `--files DIR` writes each run's per-file hashes (`DIR/run-<n>.txt`), so two checkouts compare file by file | by hand | 1 s at 12 Bots, 16 s at 400 (one shape) |
| `perf-vs-t3.ts` | `node scripts/qa/perf-vs-t3.ts [--runs 3] [--only load,routes,switch,walk,settings,sidebar,typing,idle,start,panel,memory] [--web LABEL=DIR] [--no-reference] [--net MBPS,RTT] [--reduced-motion] [--cpu-profile DIR] [--load-profile DIR] [--typing-trace DIR]` (after `perf.ts --bots 30 --keep-running`) | OpenBots' web app against the server's own reference client, same stack and data; typing on a fixed clock; `walk` twenty taps on twenty Bots, then the page's memory; `panel` and `memory` only when named ([Performance](performance.md)) | by hand | 34 s (load 6), --runs 1 --only load,switch, after a perf.ts seed (327 s) |
| `wsl-e2e.mjs` | `node scripts/qa/wsl-e2e.mjs --tarball T --ports S,W,C --release-port R` (`--not-wsl-ok` on plain Linux) | OpenBots inside WSL 2: install.sh, start, a fake-agent turn, the Windows browser opener | CI (the Windows WSL workflow) | 35 s (load 1), --not-wsl-ok on Linux: steps 2, 3, 5 pass |
| `wsl-ci.sh` | `sh scripts/qa/wsl-ci.sh <tarball dir> <OUT>` (inside WSL) | Sets up a fresh Ubuntu in WSL and runs wsl-e2e | CI (the Windows WSL workflow) | not run here: only inside WSL |
| `agent-scopes-e2e.ts` | `node scripts/qa/agent-scopes-e2e.ts [--rounds stop,crash-stop]` | The server's systemd scope per agent: real Claude Code and Codex (stub models) and the fake agent, each mid-command, through a stop, a restart and killed servers; what is left, and when each went. A `KNOWN` line is a limit that is left as it is, not a pass: with no sandbox a command outlives a killed server until the next start | CI: `always-on.yml`, a throwaway runner only | about 3 min |
| `systemd-e2e.mjs` | `node scripts/qa/systemd-e2e.mjs --on-a-throwaway-runner --tarball T` | Always on under a real systemd user manager: install, restart, stop, uninstall ([Always on](#always-on-against-a-real-systemd-ci-runners-only)) | CI (the always-on workflow); in the suite it always skips (exit 2): it runs only with `--on-a-throwaway-runner` on a GitHub runner | about 4½ min on a runner; it makes a user, so never on a computer you use |
| `soak-probe.mjs` | run by soak.mjs (a worker thread) | The soak's probe of the launcher's event loop; keeps every answer over 50 ms with its time (`launcherSlow`) for soak-prof's `read` | used by other scripts | runs inside the scripts that use it |
| `soak-prof.mjs` | `node scripts/qa/soak-prof.mjs attach --pid PID --expect supervisor.mjs --out DIR --minutes 130`, `stop …`, `read --out DIR [--samples FILE]` | A CPU profile of a running launcher for hours, and every block over 50 ms with its stack | by hand | ~15 ms of the launcher's thread a 20 s chunk |
| `soak-lib.mjs` | imported | The soak's readings and summary, and `profileBlocks` (soak-prof's reading of a CPU profile's blocks) | used by other scripts | runs inside the scripts that use it |
| `phoneHand.mjs` | imported | Real touches on a 390 page: what is under the finger, what jumps, the keyboard's height | used by other scripts | runs inside first-run-journey `--phone` |
| `phoneAudit.mjs` | imported | The phone's rules (overflow, targets, input zoom) checked in a page | used by other scripts | runs inside the scripts that use it |

## Behind a proxy (`proxy-record.mjs`)

What a person's proxy sees of OpenBots, on the real hosts (each download is public and pinned). Start
the recording proxy on a port of your own, then, in a shell with `HTTPS_PROXY=http://127.0.0.1:P`,
no `NO_PROXY` and no `NODE_USE_ENV_PROXY`, an empty `OPEN_BOTS_CACHE_DIR` and a fresh
`OPEN_BOTS_DEV_DIR`: `npm run setup`, `npm run openbots -- executor setup --executor-port E`,
`npm run openbots -- start --no-web`, `pair`, `token`, `tools install`, `stop`. Stop the proxy by
its pid and read `--summary`: it lists each CONNECT host with its bytes and exits 1 on any connection
to this computer or any plain (non-CONNECT) request. Measured on Linux x64 with an old glibc
(2026-12-14): github.com, release-assets.githubusercontent.com (the server 180 MB, Executor 170 MB),
deb.debian.org x4, files.pythonhosted.org, storage.googleapis.com (the browser 132 MB); the start,
pairing link and token made no connection to it. Then run `verify:bots-offline` with the proxy set
and `NO_PROXY=127.0.0.1,localhost,::1`, and compare its header and count with a plain run.

## Channels (Slack DM, M1)

Launcher tests `channels-transport` (the WebSocket codec, the Slack
egress allowlist), `channels-gateway` (the real gateway.mjs against `scripts/qa/stubs/slack.mjs`:
journal before ack, dedup, overlap reconnect, gap-fill, 429s, locks, the nonce stand-down),
`channels-host` (intake, the session, the stale gate, bursts, busy, the cap, cards, the
allowlist of one, a deleted Bot, the held keys, a pinged card that stops waiting), `channels-routes` (the §4.1 route-completeness suite and the routes)
and `channels-statusline` (`openbots status`'s Channels line);
bot-kit `channels`. `node scripts/qa/channels-e2e.ts [--t3-port 4671 --control-port 4672 --web-port
5071] [--keep]` runs §7's list on a private stack with the stub Slack and the fake agent (about 4
min; a per-run lock dir and the dev session clock, no long waits). `scripts/qa/channels-real.ts` is the sandbox
workspace run (`OPEN_BOTS_QA_SLACK_APP_TOKEN`/`_BOT_TOKEN`; exit 2 without them; a person in Slack).

## Channels (Telegram + the router, M2)

Launcher tests `channels-telegram` (the Telegram egress
allowlist, the Bot API client, the real gateway with `surface: "telegram"` against
`scripts/qa/stubs/telegram.mjs`: deleteWebhook, journal before offset, the offset across a restart
and a crash, stranger silence, `/start` + code, files, the gap line, 409 stand-down and takeover,
retry_after, HTML with its plain fallback, typing, documents, no token anywhere), `channels-router`
(Telegram's host and the router on both surfaces, files out, the allowlist for a switched Bot) and
`channels-telegram-routes`; bot-kit `channels/telegram.test.ts` (Telegram's closed list, the safe
HTML, the router's parsing). `node scripts/qa/channels-telegram-e2e.ts [--t3-port 4741 --control-port
4742 --web-port 5141] [--keep]` runs M2's list on a private stack with the stub Telegram and the fake
agent (no bot-web bundle: `--no-web`). `node scripts/qa/channels-real.ts --surface telegram` is the
real run (`OPEN_BOTS_QA_TELEGRAM_BOT_TOKEN`, a throwaway @BotFather bot; exit 2 without it).

## The feed's window (`feed-window-e2e.ts`, `feed-reach-e2e.ts`)

Both run on a private stack with a long seeded chat (about 300 turns, kept in a `--state` folder you
give between runs; without one, seeded into a scratch state that is removed) against the production build. `node scripts/qa/feed-window-e2e.ts [--t3-port … --control-port …
--web-port …] [--only open,paging,window,widths,memory,stream,phone,reduced,room,reopen]` (and `held`,
by name only: "A page that waits for Chrome" below): open with no flash at the
top, an older page landing with no jump by wheel, touch, PageUp, Home, scrollbar drag and a phone's
pull, the window moving without a jump, a fast flick with no blank frame, the three chat widths
(the row you read stays put, filled rows sit their margin apart, a shot of each in `--out`), stick
to the bottom and the pill while a reply streams, five round trips by the wheel with flat DOM and heap, the
phone's keyboard, reduced motion, and a group chat of 800 lines (its log written once into the
private state): open, window steps, a selection, the arrow keys, a Reply's quote jump with its
ring, and a send at the bottom with the working row; and a chat you read, reloaded at once while
this browser's cache still holds the shell from before you read it (the cache is written at most
every 10 s), whose last rows are a reply with a code block: at the end from the first paint, with
no "New" line and no "Jump to latest". `node scripts/qa/feed-reach-e2e.ts [ports] [--only deep,search,find,keys,select,hover,order,state,joins]`:
deep links and quote jumps to emptied rows, search and the find bar across far matches, Ctrl+F and
Meta+F, the keyboard, a selection across messages, hover toolbars, DOM order, kept row state,
emptied heights, joined corners.

### A page that waits for Chrome

A page of a 600-message chat can stop for good while a script writes the feed's `scrollTop` in every
frame, a screen at a time. It is asleep, not busy: a trace and native stacks (Chrome 151, headless) show
the main thread inside the write, in Chrome's `LayerTreeHost::WaitForCommitCompletion`, while the
compositor's next frame never becomes ready because some of its tiles are never drawn. A reload does
not free the page; closing the tab does, and the chat opened again draws and scrolls (83 of 83 frozen
pages, closed from outside the page). What in the page brings it on is not known. At a pixel ratio of 1
it did not come without `will-change: transform` on the feed's content (0 of 12 runs over 121,929
frames, against 12 of 12 over 12,433 with it), but at 2 it came without it too (6 of 6
with garbage collection forced, 2 of 6 without), so taking the property away is no fix.

Real input was not seen to bring it on: 0 of 246 runs of three to five minutes, by wheel, keys and
finger, and through every moment in which OpenBots writes `scrollTop` itself: a reply growing at the
end, the same with the wheel going up and back, "Jump to latest", sending, a long message typed, an
older page landing. The two with a reply growing are 96 of those runs: 822 finished replies over
1,063,781 frames. All on tree 234c85e21, Chrome for Testing 151.0.7922.34, headless, at a pixel ratio of
2 (12 runs of mixed input at 1), garbage collection forced four times a second. The loop froze 6 pages
of 6 there. Not tried: a computer with a real GPU, a window with a head.

The `memory` phase used to scroll with such a loop, and about one run in three on the runners ended in
"no frame for 10 s" and then `stream` in "no answer within 60000 ms". It now scrolls with real wheel
input, as a person does. The loop is the `held` phase, for `--only held` and never in the suite: a FAIL
there means the fault is still in the browser. So the suite no longer catches a page that stops under a
script's own fast scrolling, nor a leak that only shows at a screen in every single frame; the `window`
phase still writes `scrollTop` itself, a step every few frames, to check each step to the pixel.
A page that gives no answer is told apart in the log: asleep (it waits for the browser), busy (with the
function), its frames stopped, or a loop still going.

## The "New" line (`unread-line-e2e.ts`)

A private stack with two Bots and their group chat, against the production build. `node
scripts/qa/unread-line-e2e.ts [--t3-port … --control-port … --web-port …] [--state DIR] [--out DIR]
[--only chat,room]` (a `--state` folder is kept; without one it makes its own and removes it at the end): a Bot's chat looked at, left for the other Bot's chat (on a computer the home
page shows a Bot's chat, which would stay on screen), three long turns sent from "another device",
then opened again, at 1440 light and dark and at 390: the line right above the first new reply
(never above your message), nothing in it focusable, the view opened at it with the pill showing,
still there at the bottom, gone on the next open. The same in the group chat, where a short new
stretch stays at the bottom with the line in view. A shot of each open in `--out`. Placement is
bot-kit `chat/feedUnread.test.ts`; the row, the window's boxes and the open,
`UnreadLine.render.test.tsx`; a group chat's last look, `rooms/roomSeen.test.ts` and
`RoomChatPage.render.test.tsx`.

## A soak: what grows over hours

`scripts/qa/soak.mjs` runs a private stack (its own fresh `--state`, its own ports) with the fake
agent, the built web app in one headless Chrome tab, and steady, ordinary traffic for `--minutes`:
six Bots chatting, two one-minute routines, approval and question cards asked and answered, a
handoff sent, answered and sent back, a group chat of three, files attached, Telegram in and out
(the stub Bot API), pushes to a fake ntfy, and in the tab: other chats by a click on their row,
the Bot panel and Settings opened and closed, the open chat scrolled up and back with the wheel,
the Tasks page opened from the sidebar and its list scrolled down and back, the tab hidden and
shown, and a second tab that connects and leaves. The pinned Executor runs too when its archive is in the download cache
(`--no-executor` leaves it out; its catalog points at a closed loopback port, so nothing leaves
the computer).

Every `--sample-seconds` (30) it appends one line to `DIR/samples.jsonl`: per process role RSS,
open fds, children and threads; the launcher's CPU ms per second and event-loop delay (a 250 ms
probe of `GET /v1/health` from a worker thread, `scripts/qa/soak-probe.mjs`: the longest answer in
the window is the longest block, give or take the probe's own 1 to 2 ms; the soak's own delay is
sampled beside it as `soak.*`, so a stall of the soak's is never read as the launcher's); the page's JS heap after a forced GC, DOM nodes in and out of the
document, event listeners, layout count and lottie's avatar players against the avatars on the
page (CDP); the state folder's bytes and files per folder
and by kind (databases, WAL, logs, temp, set-aside); the sockets and listeners the stack holds.
`DIR/summary.md` lists, per number, first, last, min, max and the slope per hour over the last half
of the run, which numbers grow by more than a tenth a day, and (`--at-minutes 1,20,60`, the
default) the page's JS heap after GC, its DOM nodes and the launcher's RSS at those minutes. At the end it stops the stack,
checks no process, listener or lock is left (`DIR/after.json`), starts it again to time the second
start against the first, and stops it.

```sh
node scripts/ws.mjs build @open-bots/bot-web
node scripts/qa/soak.mjs --out /tmp/soak-30 --state ~/opne-bots-dev/u-soak --minutes 30 \
  --t3-port 7083 --control-port 7089 --web-port 7094 --executor-port 7085
```

`--heap-snapshot-minutes M` writes the page's heap every M minutes; `scripts/qa/soak-heap.mjs` names
the detached nodes in one, diffs two, and prints what holds a node.

Every probe answer over 50 ms is kept with its time (`launcherSlow` in each sample), so a CPU
profile can name it. `scripts/qa/soak-prof.mjs attach --pid <the launcher's pid> --expect
supervisor.mjs --out DIR --minutes 130` opens the launcher's inspector by SIGUSR1 (loopback 9229;
it refuses when another process holds the port), puts a profiler inside the launcher (5 ms samples,
20 s chunks written to `DIR`), and closes the inspector again within a second. `stop` ends it
early. `read --out DIR --samples SOAK/samples.jsonl` lists every block over 50 ms with the functions
that spent it and its stack, and matches each slow probe answer to its block (`DIR/blocks.md`). A
chunk's stop costs the launcher about 3 µs a sample (200 ms for 60 s at 1 ms sampling, which is why
the chunks are short and the samples sparse); `read` labels those blocks the profiler's own. The sampler never calls
`DOM.getDetachedDomNodes`: the DevTools DOM agent keeps every node it reports alive, even after
`DOM.disable`, so the reading would grow what it measures (nodes outside the document stand in).

The state folder must be new or empty and short (a Bot's temp root must fit a Unix socket path).
The run owns its worktree until it exits: edit in another one. A soak is one stack and one
Chrome, a few percent of a core; the forced GC every sample is the page's only change from a
person's tab. `scripts/qa/soak-lib.mjs` holds the readings and the summary
(`scripts/test/soak-lib.test.mjs`).

## Speed (`scripts/qa/perf.ts`)

`node scripts/ws.mjs build @open-bots/bot-web`, then
`node scripts/qa/perf.ts --label NAME [--runs 5] [--profiles fast,slow] [--only bundle,load,open,scroll,stream,ws]`
measures the built app on a private stack (its own state dir and ports, the fake agent) in headless
Chrome over the DevTools protocol, at full speed (`fast`) and with 4x CPU throttling (`slow`). It
prints each metric's median and range over `--runs`, an error count and a count of the work done
(loads, chats opened, replies streamed, rows paged in), writes `<out>/NAME.json`, and exits
non-zero on an error (a timeout, a page error, a missing or doubled reply after a reconnect).
`node scripts/qa/perf.ts --ab before=DIR --ab after=apps/bot-web/dist` measures two builds in one
run, interleaved (before, after, before, after …) on the same stack and data, and prints one row
per metric, marking a change that sits inside either side's own range;
`--compare before.json --compare after.json` prints the same table from two saved reports.
`--cpu-profile DIR` also writes a V8 CPU profile of each measured stream and Tasks wheel (its numbers then carry the
profiler's cost: not results); `node scripts/qa/perf-profile.mjs FILE --dist DIR [--inclusive]
[--callers NAME]` says where that time went, by function, mapped to source through the build's
source maps. `--trace DIR` writes, for each measured stream and Tasks wheel, the trace itself and the page's main-thread work by trace
event (self time, and the events each kind of work ran inside): the browser's own work (paint,
compositing, hit tests, resize observers) that a CPU profile shows only as "(program)". `node scripts/qa/trace-frames.mjs FILE.trace.json`
reads that trace frame by frame: what each frame between two animation frames spent, by phase.

What it times (in-page, by animation frame, `scripts/qa/perf-page.mjs`):

- **bundle**: what `index.html` makes a cold load fetch (the entry, its modulepreloads, the CSS),
  raw and gzip, per chunk, and what the largest chunks hold, from their source maps.
- **load**, cold (empty HTTP cache) and warm: first contentful paint, a usable roster, the chat's
  last message in view, interactive (no long task for 1 s after that), requests and bytes.
- **open**: a tap on a roster row until that chat's last message is in view, the first time and on
  a later switch, for chats of 6, 200 and 2,000 messages, in a roster of 60 Bots.
- **scroll**: the 2,000-message chat, frame times and long tasks in the first window, paging to the
  very top, then again with every row loaded (style and layout time per second too; rows in the
  DOM, `[data-row-key]` (far rows are spacers: they have no element), and mounted rows,
  `[data-row-key]:not([data-row-empty])`, and DOM nodes after a GC); five
  round trips top to bottom and back (DOM nodes and JS heap after each); a reply streamed into the
  fully loaded chat, and typing during it.
- **stream**: main-thread time per second of a streamed reply, with style recalculation apart
  from layout, frame times, React commits, how many feed rows render per commit (one pass with a
  devtools-hook walk; the timed passes run without it), send to first reply text, and typing in
  the composer during a stream.
- **ws**: sockets, subscriptions and bytes on a load; a server restart and a network drop (time to
  reconnect, duplicate subscriptions, a reply sent meanwhile shown exactly once).
- **soak** (`--only soak --soak-ms 600000`): ten minutes of switching, scrolling and streaming, heap
  and DOM nodes sampled each minute.
- **tasks** (`--only tasks`, alone, on a `--state` of its own: its Bots would change every other
  scenario's numbers, so the others refuse a state dir that has them): the Tasks page at each count
  in `--tasks-rows` (20, 517 and 2,000 by default): from a Bot's chat, a tap on the sidebar's Tasks
  row until its rows and the waiting count show, then End and the wheel over the list (frame times,
  long tasks, the wheel's React commits). Each count is seeded once; the seed only grows.

The numbers a reference app publishes for itself map to these rows: "switch chat" is `switch to
6-message chat`, "open a 200-message chat" is `open 200-message chat, first time`, "sidebar with 50
Bots" is `load: usable roster` (60 Bots here), "send to first text frame" is `stream: send to your
message shown` (your own words) and `send to first reply text` (the reply, which waits for the
server and the agent), and "scroll a 2,000-message chat to the top" is `page to the top of 2000
messages: longest task`. `--ab` takes two or more builds; with three or more, compare any two saved
reports with `--compare`.

`--bots N` sets the roster's size (60 by default; a different size seeds again: give each size its
own `--state`; a seed's session token is minted again before it expires, so a 300-Bot seed, about
20 minutes, runs through).
`node scripts/qa/perf-vs-t3.ts` times the same seeded data in bot-web and in T3 Code's own web
client, which the pinned server serves; [performance.md](performance.md) has the table and how to
run it. Its load rows include "typeable": the first frame in which the composer is on screen,
enabled and focusable and the chat's last message is in view, and the JavaScript fetched by then;
`--only panel` times the Bot panel's first open right after a load and 6 s after one (OpenBots
builds only).
It reads the roster's size from the seed, so the same command times a 300-Bot state seeded with
`perf.ts --bots 300`. A seeded stack that was stopped since (or never left running) is started by
the run on its `--t3-port` and `--control-port`.

The seeded Bots live in `--state` (default `$OPEN_BOTS_DEV_DIR`, else `<tmp>/openbots-perf-state`; seeding 1,103 fake turns
takes several minutes, once), so a before and an after run read the same data. For a before side,
build the base commit and copy its `apps/bot-web/dist` aside, then use `--ab`: a busy machine moves
every number, and only interleaved runs see the same noise. Loopback has no network cost: bundle
bytes show up only as parse and compile time, so read `bundle` beside `load`. The report records
the core count and load average. A wait that gives up saves a screenshot in `--out` and counts as
an error; a page load that says "There's no Bot called …" for a Bot that exists is loaded again
and counted under "work done" instead of timed.

## The offline safety suites (`scripts/verify-*.mjs`)

They prove a Bot's sandbox and permissions against the installed Claude Code and Codex, with a local
stub for the model API (no model call); [verify-suites.md](verify-suites.md) says what each checks.
CI does not run them; the nightly workflow's `safety` job does (below). Read a run's header before its number: the Claude, Codex,
browser and sandbox tools it found, and its skipped count. A run with skips is not a pass:
bots-offline and computer-offline exit 2 then, and bots-offline prints `NOT A PASS`. A
bots-offline run without the sandbox tools exits 1, not 2: the sessions that require the sandbox
refuse to start. Each suite's exit codes: [verify-suites.md](verify-suites.md#before-you-read-a-number).
The sandbox tools are `bwrap` and `socat` in a `bin/` folder with `sandbox-tools.json` beside it
(`<OPEN_BOTS_DEV_DIR>/tools/bin` and `<OPEN_BOTS_DEV_DIR>/tools/sandbox-tools.json` after
`npm run openbots -- tools install`); a folder without the manifest is refused. Pass the same
`--claude` and `--codex` binaries to every run you compare. Their scratch host is never inside your
home: with a `TMPDIR` there, bots-offline, rooms-offline and mcp-pins make it in `/tmp`
(`scratchBaseOutsideHome`, scripts/lib/nativeClaude.mjs), since a control session without the
exclusions would read your own `~/.claude` above it. computer-offline and codex-bots-offline make
theirs under `<OPEN_BOTS_DEV_DIR>/scratch`; give codex-bots-offline `--scratch <dir>` (a folder of
yours, not under `/tmp`), and it refuses a dev root inside an install. A check that says "the
sandbox refuses X" proves the sandbox was on (`witness: true`, `run.sandboxProblem`) and reads only
its own session's transcripts (`run.fresh`); a session never starts on settings Claude would
ignore (`writeSessionSettings`): [verify-suites.md](verify-suites.md#before-you-read-a-number).
"Time here" is one run on `main` on a 48-core Linux host at the 1-minute load shown.

| Suite | Needs | Checks | Time here | Nightly on | Run it |
| --- | --- | --- | --- | --- | --- |
| `npm run verify:bots-offline -- --tools <dir> --ports <a-b>` | native Claude, bwrap and socat in `<dir>` with `sandbox-tools.json` in its parent, a short `OPEN_BOTS_DEV_DIR` | 156 | 922 s (load 21-26) | Linux and macOS | after a Claude update; before landing a change to the bots settings, the sandbox or a Bot's PATH or env |
| `node scripts/verify-bot-command.mjs --expect refused \| runs:<bwrap> --claude <path> --tools <dir>` | native Claude, bwrap and socat in `<dir>` or the root-owned folder | 1 | 10 s | the `ubuntu-stock` workflow (weekly, and on a change to the sandbox) | to see what one plain command of a Bot does on this computer, with the settings the launcher writes here |
| `npm run verify:codex-bots-offline -- --no-stamp --codex <path> --scratch <dir>` | native Codex, `unshare -Urn`; behind a wrapper `codex`, this machine's settings with the wrapper's `OPEN_BOTS_HOME_POINTERS` (the header says which it got) | 63 (59 with no wrapper) | 119 s (load 117) | Linux (it tests Codex's Linux sandbox: on a Mac it stops before any Codex runs) | after a Codex update; before landing a change to `codexBotsConfig.mjs` (without `--no-stamp` a passing run stamps `control/codex-verified.json` in the dev root and in the installed root, each where its `control/` folder exists; the Codex Bots e2e read the dev root's) |
| `npm run verify:computer-offline -- --codex <path> --fixture-port … --api-port …` | Chrome's headless shell, native Claude and Codex, bwrap and socat in `<OPEN_BOTS_DEV_DIR>/tools/bin` with `<OPEN_BOTS_DEV_DIR>/tools/sandbox-tools.json`, `unshare -Urn` | 65 | 55 s (load 20) | Linux (the Bots' browser box is Linux only: on a Mac it is one SKIP) | after a Claude, Codex or browser pin update; before landing a change under `apps/openbots/src/computer/` |
| `npm run verify:rooms-offline -- --tools <dir>` | native Claude, bwrap and socat in `<dir>` with `sandbox-tools.json` in its parent (macOS: Seatbelt, built in, no `--tools`; the four /proc checks are N/A there) | 36 | 72 s (load 118) | Linux and macOS | after a Claude update; before landing a change to group chat seats or their settings |
| `npm run verify:mcp-pins` | native Claude | 12 | 21 s (load 87) | Linux and macOS | after a Claude update; before landing a change to the MCP pins in the bots settings |
| `npm run verify:bots-permissions` | one real model turn, a signed-in Claude | | | never | the owner only, after a Claude update; never from an agent or CI |

Why not CI: they test the installed Claude and Codex, which change every week on their own. A
check on every PR would turn red on an upstream release that no PR caused. So they run nightly
(`.github/workflows/e2e-nightly.yml`, job `safety`, one runner per suite; by hand: Actions ›
e2e-nightly › Run workflow, `part` = `safety`), never on PRs and never as a required check. The
runner gets Claude Code from the launcher's own installer (the stable release, its signed
manifest, size and sha256), Codex at the version the pinned server installs (its pinned sha256 and
size), and the sandbox tools and the browser from `openbots --dev tools install`, with Ubuntu's
user-namespace restriction off as the suite job has it, and what a person's computer has that a runner lacks: zsh (the startup-file controls start one), Claude and Codex on PATH, and a host name with a dot (computer-offline's by-name check: the URL check refuses a one-label name before the proxy sees it). No secret, no sign-in, no model call.
On macOS a Bot's shell runs under Seatbelt, not bubblewrap, and a rule proven under one sandbox is
not proven under the other (a seat's deny held on Linux and leaked on a Mac, where an allow of an
equal path wins over its deny). So the job `safety-mac` runs bots-offline, rooms-offline and
mcp-pins on GitHub's Apple silicon runner (`macos-15`, as release.yml builds the Mac app), every
night beside the Linux ones and with the same `part` = `safety`. It installs only Claude Code
(`offline-suites.mjs install --only claude`, the launcher's installer and its darwin-arm64 build)
and none of what Linux needs (sandbox tools, the user-namespace switch, a host name; zsh is built
in). Its `TMPDIR` and state folder are under `/private/tmp`, outside the runner's home: each
suite's header says where it made its scratch host (`scratch host under …, outside the home …`).
computer-offline and codex-bots-offline test Linux mechanisms and do not run there. On that
runner bots-offline runs 152 checks with 10 N/A, each line with its reason (a `$HOME` that is not a
symlink, no 127.0.0.2, bubblewrap's argument limit and tools dir, a skill Claude will not load or a
shell cannot plant there), rooms-offline 32
with 4 N/A (the `/proc` checks), mcp-pins 12, none skipped (measured on `main` 3cfb2eb6, Claude
Code 2.1.345, macOS 15.8).

From Claude Code 2.1.352 (stable from 2026-12-19) to the change that removed Ubuntu's bubblewrap
from these jobs, the Linux `safety` jobs were red on GitHub's `ubuntu-latest` (Ubuntu 26.04):
bots-offline about 123 of 163, computer-offline 63 of 65, rooms-offline 9 FAIL lines, and
`rules-e2e` in the browser suite. Every one failed the same way: each sandboxed command ended
with `apply-seccomp: write /proc/self/setgroups (nested userns is capability-restricted …)`.
Claude Code 2.1.352 runs the runner's `/usr/bin/bwrap` (0.11.1, under Ubuntu's
`bwrap-userns-restrict` profile) ahead of OpenBots' copy, and its seccomp stage is refused there
([sandbox.md](sandbox.md#which-bwrap-claude-code-runs)). That failed closed: no command ran. That
bwrap is also older than OpenBots' floor, so OpenBots now refuses it (setup's step for it puts
OpenBots' own copy first: the `ubuntu-stock` workflow's second job). Removing Ubuntu's package
with apt there also removes Chrome and GNOME's image loaders, so the nightly's suite and safety jobs
remove the package alone (`dpkg --remove --force-depends`), and OpenBots' recorded tools are the
ones Claude runs, as on the runners before 2.1.352. bots-offline's check (e-bwrap)
says which bwrap ran a Bot's command, and it fails when that is not the one the header names.
`scripts/qa/offline-suites.mjs` puts each suite's header and summary on the run's page and calls a
run with a SKIP line not a pass. A person still runs the matching suite at the times in the last
column: the nightly runs one Claude and one Codex, not yours.

## Unit tests

Vitest via T3's toolchain (`vp test`), files `src/**/*.test.ts(x)` next to the
code, `import { describe, expect, it } from "vite-plus/test"`. Test logic, not markup.
`npm test` (all), `node scripts/ws.mjs test @open-bots/bot-web` (one package) or
`node scripts/ws.mjs test @open-bots/bot-web -- src/lib/wakeAt.test.tsx` (one file, its path under
the package: the summary says `Test Files  1 passed (1)`). Before #298 that last form ran the whole
package, so an older note that a file "passes alone" may be a whole-package run. The launcher's
`node --test` suite: [commands.md](commands.md#npm-run-typecheck--npm-test--npm-run-build).

## E2E scripts on any host

The scripts run on Linux and macOS. A shortcut a script sends goes through the platform's `mod` (⌘ where
headless Chrome reports macOS, Ctrl elsewhere): browser.mjs's `"modifiers": ["Mod"]`, CDP modifier 4 or 2,
or a dispatched `KeyboardEvent` with `metaKey`/`ctrlKey` from `navigator.platform`; never a bare Ctrl.
What a host has decides a few checks, read from the private launcher, never assumed: a Bot's computer
(`control.computer.status`: 503 where there is none, so no Computer page, title-menu place or screen) and
the sandbox (green: `/welcome` goes straight to a Bot, no wizard). A launcher call right after a browser run
can meet a dead keep-alive socket once ("Can't reach your computer right now."): retry it, as
handoffs-e2e's `settled` does. The owner's messages reach the model with the launcher's context lines
(`<openbots-budget>…`) after a blank line: compare what the owner typed, before them.

### Ports

One rule for every QA script's ports: its flags win (`--t3-port`, `--control-port`, `--web-port`, …);
a script that reads the environment reads the current names (`OPEN_BOTS_SERVER_PORT`,
`OPEN_BOTS_CONTROL_PORT`, `OPEN_BOTS_WEB_PORT`, what `env.sh` exports) through
`scripts/lib/serverPort.mjs`, which refuses the old `OPEN_BOTS_T3_PORT` and says the new name. A script
gives the launcher it starts its own ports under the current names and drops the old one, so a
shell's exported `OPEN_BOTS_SERVER_PORT` (another stack's) never reaches it.

## E2E runs use the production build

**E2E runs use the production build** (post-MVP QA 2, B1): the minified CSS is not the dev CSS
(`--duration-hold: 480ms` ships as `.48s`), so a bug can hide in Vite's dev server. Build first
(`node scripts/ws.mjs build @open-bots/bot-web`); a script on a private stack has its launcher
serve `apps/bot-web/dist` (`--web-port`), one beside a sidecar or a private T3 serves it with
`OPEN_BOTS_WEB_PORT=N npm run preview:web` (persona-refresh, template-update and usage-backfill
spawn that themselves). The exceptions need a route only dev builds have, so they stay on `npm run dev:web`:
`fresh-install-app-e2e.ts` (`/dev/chat-cases`) and `worst-case-e2e.ts` (`/dev/worst-case`, which starts its
own dev server when `--web-port` is free). **Read a duration token from JS with
`readCssDuration` / `parseCssTime` (`~/lib/cssTime`), never `parseFloat`.**
`node scripts/qa/hold-tap-e2e.ts [--web-port 5271 --t3-port 4871 --control-port 4872]` (about a
minute, private stack, real CDP touches at 390×844) checks taps against the built bundle: a tap
on a roster row or a pin opens the chat, a 250 ms press is still a tap, a 750 ms long press opens
the actions sheet, and a message opens its sheet on a long press only.

## Appearance: themes, chat width, motion

`node scripts/qa/appearance-e2e.ts [--t3-port 5645 --control-port 5651 --web-port 5656] [--out DIR]
[--themes black,warm] [--keep]` on the built app and a private stack (fake agent; about 6 min):
each theme tile applies its palette in the same task with no transition running, the arrows move
and choose, Ctrl+Shift+L swaps Warm and Black; a cold and a warm load with each palette stored is that
palette from the first frame (an in-page trace from the first script, `frames-*.json`); Narrow,
Medium and Wide give the feed's column and the composer 608, 736 and 960 px at 1440 and nothing at
390, where Settings has no row; Motion › Reduced sets the distances to 0 and 1 and entrances to a
fade, and the computer's own reduced setting still wins under System; a signed-out browser and a
browser whose storage throws still paint. It also shoots the surfaces calm-shots doesn't (a code
block and a table, the panel's three tabs, the model and avatar pickers, a toast, the palette over
Settings, Settings' pages, first run, forced colours, 200% text). `calm-shots.ts --themes black,warm`
shoots the rest. Units: `bot-ui` `theme.contrast.test.ts` (all four palettes), `useTheme.test.ts`,
`ThemeTiles.render.test.tsx`, `lib/reducedMotion.test.ts`; bot-web `app/prePaint.test.ts`.

## Every screen, before and after a UI change

`node scripts/qa/calm-shots.ts --out DIR [--t3-port N --control-port N --web-port N]` seeds a
private stack on the fake agent (six Bots from the templates, cards of every kind, a long and a
failed chat, a group chat, memory, apps on the fake Executor; computer `openbots-demo`, owner Alex)
and shoots about fifty screens at 1440 and 390, dark and light: chats in every state, the Bot
panel and its pages, Tasks, every Settings page, the palette, the menus and the sheets. Build the
web app first; run it on the old build and the new one and the file names line up. Its private launcher takes none of
the caller's `OPEN_BOTS_*` settings but `OPEN_BOTS_CACHE_DIR`, so it reuses the download cache the
caller names. `counts.json`
holds, per shot, the visible elements and an audit: control boxes under 44 px on a phone (24 px on a
desktop, `smallTargets`), what a finger really hits on a phone (`hitTargets`, below) and text under
WCAG AA contrast against the background behind it. `rules.json` lists the shots that break a taste
rule: more than one primary (filled) button in view, a filled button (the primary or the
destructive fill) whose corners are less than half its height ("filled buttons are pills",
D142.3), a phone target a finger hits in less than 44 px ("phone targets"), a Settings group whose
rows disagree about the icon tile (their titles start at two places), a line of words between a
card's stacked buttons on a phone, a button label of three words or fewer broken over two lines,
a page wider than its window, text under 4.5:1 against what is behind it (3:1 when large; "text contrast": fix it at its token in
theme.css; words in a disabled control or behind an open dialog are left out, as WCAG does, and `CONTRAST_EXCEPTIONS` is empty), a shortcut chip (a `kbd` on a button, a menu item or a palette row) where the main pointer is coarse ("no key hints on touch"; an option's letter, `kbd[data-mark]`, is its mark and stays), a docked card over a control of the chat's header ("card under the header"), or a box inside a control that takes room and draws nothing because all it held is hidden ("no empty room": a hidden mark whose column stays). `--strict` exits 1 when any is broken; with no `--widths` it shoots
1440, 390, a phone on its side (844x390) and a touch tablet (`1024x768-touch`: touch, a tablet's
insets, the desktop layout), so a finger's 44 px holds wherever the screen is touched.
The nightly workflow's `calm-audit` job runs `--strict --audit --dialogs` at the four shapes on a
GitHub runner (about 25 minutes there, measured; too long for every push) and uploads only the
failing shots and the masked rules, manifest and log (`calm-shots-artifacts.mjs`). A runner shows
what this host may not: no sandbox tools (the sidebar's "Finish setting up" row), Chrome's own
voices (Settings › Voice), no Claude (Settings › Models and usage).

Larger text: `--text-size 20` sets the browser's default text size (as Chrome's Font size setting
does, through `Page.setFontSizes`), which every rem size and the body follow; the file names stay
the same. With `--baseline DIR` (a run at the default size) two rules join: "no clipped words" (a
text reaching past an ancestor that hides its overflow and does not scroll) and "labels cut" (an
ellipsis or a line clamp cutting a label), each only where the baseline's same shot had none. The
gate for a type change is `--text-size 20 --baseline <the default run> --strict` at 1440 and 390.
Every shot also holds "dialog actions": an open dialog's footer buttons (else its filled ones) are on
screen and take a tap there, or sit in a scroller inside the dialog. `--dialogs` adds three dialog
shots, run last (a routine's dialog, removing an app, unsaved changes); with
`--widths 844x390 --dialogs --audit` they show a dialog on a phone held sideways (390 px of height,
the notch on either side: phoneAudit's `safe-area`).

"Phone targets" measures the hit area, not the box: from each control's centre it steps out 1 px at
a time (up to 44 px a side) with `elementFromPoint` while the point still lands on the control, so a grown `::after`
(bot-web's `PHONE_HIT`, bot-ui Button's `pointer-coarse` hit area) counts and a neighbour on top does
not. A label or a clickable row around the control forwards the tap; a point inside the control's
own box under something that takes no tap (a sticky composer, a scroller's clip) counts, since that
is where a scroll left it; a control whose centre is covered is left out. A control a finger cannot
reach at that moment is not measured there, never skipped by name. Scrolled out (its box is not
wholly inside the visible box of an ancestor a person scrolls; a box that clips without scrolling
still counts): it is scrolled into the middle of its scrollers, measured there (`scrolledIntoView` on
a finding) and every scroll put back, so a small control cannot hide below a fold; one that cannot
come out whole is listed in `notTargets` as "scrolled out". Covered (what its centre hits belongs to
another layer that does not hold it: an open sheet, dialog, menu or popover, or a fixed or sticky
bar): scrolled into view the same way, so one a sticky composer hid is measured; one still covered
after that (an open sheet) is listed as "covered" with what covers it (`by`), and its own shot
without that layer measures it. Every run with a touch size first checks the probe on a planted page
(named: a 24 px button in view, one in a scroller, one scrolled away in it, one scrolled under its
scroller's sticky bar, one whose hit area a fixed bar cuts; not named: a 44 px button half scrolled
out over another; covered: one under an open sheet; the key hints finder: a key chip on a button found, a key named in a sentence and an option's letter not; and the empty room finder: a box whose only child is not drawn found, a placeholder kept with `visibility: hidden` and a box with its own fill not; and the app's own coarse-pointer key-hint rule from bot-ui's theme.css on a question-card-shaped page: the chip hidden, the option's letter drawn, no empty room) and stops if it names the wrong ones; `--self-check`
runs only that (seconds, no stack, no build). Each finding names where
a reach stopped (`stops`). No control is left out by name for being out of reach. One finding is
excused by name on purpose (`PHONE_TARGET_EXCEPTIONS` in `calm-shots-audit.ts`, with its reason): the
composer's one-line field (a tap anywhere on the composer's surface focuses it).

The flags, in short (`node scripts/qa/calm-shots.ts --help` lists them all): `--out DIR`
(required, except with `--self-check`); `--t3-port`, `--control-port`, `--web-port` (defaults
4615, 4616, 5015; 3773, 3774, 4773, 4779 and 5174 are refused); `--widths` (plain widths,
`WIDTHxHEIGHT` for a phone on its side, `WIDTHxHEIGHT-touch` for a touch tablet; default 1440,390,
or the four shapes with `--strict`); `--surfaces` (some shots only); `--themes` (dark, light, black,
warm; default dark,light); `--text-size N` (9 to 72); `--baseline DIR`; `--dialogs`; `--audit`;
`--strict`; `--self-check`; `--keep` (keep the scratch state). It exits 1 when a rule is broken
under `--strict`, when the run itself fails (no build, a stack that does not start), or when the
probe's self-check names the wrong controls (a run with any phone width or `WxH` shape checks it
first); otherwise 0. A shot that could not be taken is not a failure: the last lines and
`manifest.json` list it as not ok. At its four shapes (`--strict --audit --dialogs`: 1440, 390,
844x390, 1024x768-touch) it exited 0 in the runs that landed the touch-shape fixes, and the nightly
job holds it there.

Shots that need a state set up first: `chat-question-up` (the question's chat scrolled up, so the jump
pill shows between the header and the docked card at every size), `handoff-under-line` (a tall card docked while
"Some updates come late in this tab" stands above the chat: a second tab holds every place for the launcher's stream), `bot-more-menu` (the sidebar row's ⋯ on a desktop, a
long-press on the row's sheet on a phone's home), `account-menu` (the account sheet from a phone's
home), `answered-elsewhere` (a question in Expense Manager's side chat "Venues": the page hears
nothing from the server for a moment, as on a slow connection, while a second tab answers; once
the server has taken that answer the page answers the card it still shows, its answer leaves, and
then it hears everything in order: "Answered elsewhere first" with the answer used. No race, so the
shot is the same every run), `upload-retry` (a file whose upload into the inbox is cut like a dropped connection:
"didn't answer" with Retry). Last, once nothing waits on the owner (the script answers every card,
declines the handoff and lets the failed chat reply), `tasks-offline` (the browser offline:
"Offline · showing what was saved") and `new-room-full` (group chats up to the cap of 8 for the
shot, removed after).

## Phone audit (safe areas, targets, zoom)

`node scripts/qa/calm-shots.ts --out DIR --widths 390,430,844x390,932x430 --audit` (about 15 min
for four sizes) shoots every surface on its private stack as above and, for each phone size, gives
the page an iPhone's safe-area insets (`Emulation.setSafeAreaInsetsOverride`: 59 top and 34
bottom in portrait, 59 each side and 21 bottom on its side) with touch and a 3x screen. A
`WIDTHxHEIGHT` size is a phone on its side, which gets the tablet layout. On each page it runs
`scripts/qa/phoneAudit.mjs` and writes `DIR/audit.json`, one entry per finding: `overflow` (the page
scrolls sideways or an element pokes out), `target` (the four points 20 px around a control's
centre do not all land on it, so a thumb misses or hits a neighbour), `input-zoom` (a field under
16px: iOS zooms into it), `hidden-tap` (a control at opacity 0 that still takes taps: hover-only)
`safe-area` (a control under the status bar or the home indicator, except a row its list can still scroll up clear of the indicator) and `squeezed` (a truncated text
cut to almost nothing, under 40 px: a layout that ran out of room). It reads only; headless
Chrome has no software keyboard, no Safari toolbar and no WebKit, so the keyboard, 100dvh and
Add to Home Screen still need a real Safari (a Simulator).

## The README's and the guides' pictures

`node scripts/ws.mjs build @open-bots/bot-web`, then `node scripts/qa/readme-shots.ts --out DIR
[--t3-port 4861 --control-port 4862 --web-port 5261] [--stack-step 10] [--write-docs] [--keep]`
(about 15 min; three private stacks, the second and third on the ports plus one and two
`--stack-step`s) takes every picture in `docs/showcase/` again. Stack 1 runs the native Claude
binary against a local Anthropic stub the script serves (real model names, scripted words, no
model call): six Bots from the templates, a failed routine, chats, a handoff, an app request, a group
chat, and Chief of Staff and Inbox Triage on Ask first so their cards wait. The Bots run on the launcher's own PATH, with no provider setting of this computer's owner: with anything else a look rewrote their provider while the six were made, and one made just then got the fake agent. The hero opens on work, not the failed routine: the run stops if its first row in view is a failure. Stack 2 is a fresh
install (setup, then the saved app with OpenBots stopped); stack 3 is the fake agent's first run
and Connect apps on the fake Executor serving Executor's public catalog. The computer is called
`openbots-demo` (a `hostnamectl` stub; T3's server reads `/etc/machine-info` first, so on a host
whose file sets `PRETTY_HOSTNAME` the privacy check below stops the run) and the owner `Alex`. The
browser's clock is in a time zone where it is mid-morning. Before every screenshot the page's text,
fields, titles and labels are checked for this machine's host name, user name and home folder, a
scratch path and the private-word list: a hit stops the run before the file is written. The pictures
the docs use are recompressed losslessly into `DIR/showcase` (desktop 1440×900 at 1x, phone 390×844
at 3x; the run says each size, and any over 400 kB); `--write-docs` also copies them into
`docs/showcase`. The check reads text, not pixels: open and read every picture before committing it.

## A Bot's chat on every load (qa-fresh L-01)

`node scripts/qa/bot-load-e2e.ts [--runs 10] [--delay-ms 2500] [--plain 0] [--t3-port 5063
--control-port 5069 --web-port 5074] [--out DIR] [--keep]` on the built app and a private stack (one
Bot, fake agent; about 2 min for 10 runs): an init script holds the server socket's events for
`--delay-ms` on every reload, so the page reads before the connection is up, and swallows focus and
visibility events, so nothing but the connection can wake it. Each load must show the chat by
itself, never "There's no Bot called …", with the Bot's name (not its slug) in the sidebar. Then a
slug with no Bot still says so, and an unreadable bot.json (mode 000) says it can't be read with
Retry, which opens the chat once it reads. `--plain N` adds N plain reloads and N fresh tabs.
Unit: `features/chat/useBot.test.tsx` (the directory and `useBotBySlug` while the connection comes up).

## Automatic work behind a card (qa-fresh Q-04, Q-21)

`node scripts/qa/work-behind-card-e2e.ts [--t3-port 5255 --control-port 5256 --web-port 5257] [--out DIR]
[--keep]` on the built app and a private stack (two Bots, fake agent; about 2 min): Chief of Staff's chat
opens on the template intro's questions, unanswered. Its routine's Run now (from the dialog) waits behind the
card: the note says "Sent", the queue strip "waits for your answer, then runs", the row Needs you, the
dialog never "Ran"; a handoff to it starts in its own chat within 10 s; once answered the routine runs and
the dialog says "Ran once". Units: bot-kit handoffs `receiverBusy`, routines `waitsOn` and `lastRunLine`,
roster `rosterHandoffs` (both Bots' rows when an answer waits), `QueueTray.render.test.tsx`.

## Settings, setup and New Bot (v0.4 M5 part B)

Settings' seven sections, its rows and its addresses are in [bot-web features](bot-web-features.md),
Settings (`features/settings/sections.ts`: `/settings#<section>`, `/settings?row=<row>#<section>`
and the older `/settings#<row>`, such as `#handoffs`, `#this-device`, `#devices`, `#claude`,
`#codex` and `#diagnostics`, all read by `settingsTarget`); a command may
`navigate("/settings#diagnostics")`. Models and usage's Providers (`ProvidersSettings.tsx`, after
T3's Providers settings) is one bot-ui `ProviderRow` per provider (bot-kit
readiness `providerRows`: "Signed in · Amazon Bedrock", the one action), opening to its readiness checks
(`provider-<id>`, `provider-<id>-checks`; they are not in Diagnostics, `isProviderCheck`), with the plan
card (`plan-card`) under the provider whose account it reads. Rows are `rows.tsx` `Section`, `Row`,
`SwitchRow` and `Fold`; a fold opens when the address names its id (`useTargeted`). Keep each
section at ≤10 rows before a fold. `/welcome` is the setup wizard (`onboarding/SetupWizard.tsx` on
T3's `wizard.tsx` + `AnimatedHeight`, bot-kit readiness `setupWizard`): Connect → Sign Bots in →
First Bot, shown only while a blocking check fails; when nothing blocks it opens the first Bot's
chat (or Home); it polls, no Re-check. The full checklist (`ReadinessChecklist`, `Diagnostics`) is
Settings › Advanced › Diagnostics. New Bot is the catalog (bot-kit `catalog.ts` `searchTemplates`, `catalogCategories`): `template-search`, `template-category-<All|category>` chips, the fourteen rows, `template-none`, and `template-describe` (`/bots/new/describe`: `describe-text`, `describe-write`, `describe-error`, then the draft preview (`DraftPreview.tsx`: `draft-notice`, `draft-checks` when a check fails, `draft-instructions`, `import-install`); `scripts/qa/describe-e2e.ts` on the fake model, `describe-real.ts` for one real Haiku turn). A tap on a template row (`template-create-<id>`) opens its preview
(`template-preview`: the Bot, its paused routines, its apps, its intro); Create there makes it with the template's
defaults (`template-preview-create`, `bots/TemplateTiles.tsx` `useOneTapCreate`) and Customize opens the short
form (`template-preview-customize`; `BotForm fold`: the rest under More options). Where an install has no
Bots, Home and setup's First Bot step offer only "Start with OpenBot" (`bots/FirstBotOffer.tsx`). Nothing navigates to `/bots/<slug>/apps` after
a create. A Bot's Hide/Duplicate/Export/Delete are its panel's Advanced › Actions rows.

## The fallback's input

`node scripts/qa/fallback-probe.ts [--state-root DIR] [--t3-port 5175 --control-port 5176 --web-port 5177] [--keep]`
on a private stack with the fake agent (no browser, no build): one chat per `/fail usage|network|auth|overloaded|model`
and a plain `/fail`. For each it prints what T3 records for the failed run (status, item kinds, the error's class, code,
message and reset time) and checks the fallback design's decision on it (bot-kit chat `fallbackCause`, fallback
`turnDidWork`, `shouldFallBack` and the whole `planFallback` with a picked fallback; docs/design/fallback.md): the plain
failure, which names nothing, never switches. Two more chats fail with a named cause after text and after a command:
the plan says `did-work`, so no tool call is ever replayed. Nothing switches. About 1 min.

`node scripts/qa/fallback-e2e.ts [--state-root DIR] [--t3-port 5195 --control-port 5196 --web-port 5197] [--only usage,cap,…] [--out DIR] [--keep]`
is the switch end to end on a private stack with the fake provider only: a Bot whose fallback is a second fake
instance started with `--answers-failures` (it answers `/fail …` as plain text). Each probe cause switches or not,
the next message goes back to the Bot's own model, a fourth failure in an hour stays failed, a Bot with no fallback
never switches, and a switch recorded before a launcher stop is finished once after it starts (a second restart
sends nothing). With `--out` (needs a built bot-web) it also checks the chat's one note and the Bot panel's
Fallback row in headless Chrome and shoots both at 1440 and 390, light and dark, and runs the race: a failure in an
open chat, read every animation frame from before the send, must never draw Try again while the switch is due, must
draw the "… Asking …" line, and from then on every frame names the backup (the line, or the note that replaces it).
About 8 min.

`node scripts/qa/fallback-mechanics-probe.ts [--state-root DIR] [--t3-port 5185 --control-port 5186 --web-port 5187] [--keep]`
measures what a switch relies on, on a private stack with two fake-agent instances: a failed chat moved to the other
instance answers the retry there; the same command sent again adds no run, a new command with the same message id
does (so the retry fixes both ids); moving back sends the next message to the first instance. About 1 min.

## The model picker

`node scripts/qa/model-picker-e2e.ts --out DIR [--state-root DIR] [--t3-port 5165 --control-port 5166 --web-port
5167] [--keep]` on the built app and a private stack: four Bots on the fake agent and a second fake instance, so
there are two providers. It checks the picker opens focused, filters across providers, closes on Escape, This Bot
writes one Bot only, High effort is stored on the home chat and reaches the agent (the fake's `thought_level` in its
trace), Every Bot asks, then sets the starting model and moves the Bots on the old one, and Set up opens its flow (Connect Claude in setup, Settings for Codex).
Then the default effort: Settings › Starting model reads "<model> · Medium", a Bot made from a template tile starts
on Medium (its home chat in T3 and its Details pill) and its first turn sends `thought_level=medium` to the agent,
and a Bot on another model is counted under the row and moved by its "Move it".
Shots at 1440 and 390, dark and light. About 3 min.

## The Bot panel (shell design §4)

`node scripts/qa/bot-panel-e2e.ts --out DIR [--state-root DIR] [--t3-port 4961 --control-port 4969
--web-port 5361] [--keep]` on the built app and a private stack (two Bots on the fake agent's server;
about 5 min): at 1440 and 390, the panel opens on Details; every row of §4's table opens its editor in two
taps, titled, nothing wider than the panel, Back landing on its tab; Esc pops a sub-page; the permission
level's radio rows save through the launcher; Profile saves a role through the form's Save and the head
follows; a tap in the head's avatar picker saves; Actions › Delete opens its confirmation; every old
`/bots/$slug/edit?section=` link and `/bots/$slug/duplicate` land on the same editor or dialog in the
panel; light, and a long name (worst case). Shots: `details-*`, `advanced-*`, `subpage-*`, `avatar-*`.

## Quiet hours and the notifications banner

`node scripts/qa/quiet-hours-e2e.ts --out DIR [--t3-port 5481 --control-port 5482 --web-port 5483] [--keep]`
on the built app and a private stack with the app's offline copy on (no Bots; about 3 min): Settings ›
Notifications' day line dragged with a real pointer (a handle, the band) and stepped with keys, each saved by
the launcher as the time fields would, a drag kept across a reload, no glide under reduced motion, no handles
for a phone's credential (its stored control entry marked `device`), and the banner and the nav mark following
CDP `Browser.setPermission` with no reload (allowed, it leaves; blocked, "How to allow"). The headless shell
keeps `Notification.permission` at "denied" whatever the setting; the Permissions API reports the setting, and
the app reads that one (lib/webpush `currentPermission`). Shots: both themes at 1440 and 390, 11:30 to 13:30,
23.5 hours, 30 minutes, start equal to end, off, blocked, an iPhone, 320px, 200% text, right to left. Unit:
bot-kit `notify/dayLine.test.ts`; render (jsdom): bot-ui `DayLine.test.tsx`, `PushBanner.render.test.tsx`.

## Settings modal (research 29 WP6)

`node scripts/qa/settings-modal-e2e.ts --out DIR [--t3-port 4645
--control-port 4646 --web-port 5045] [--keep]` on the built app and a private stack (one Bot, fake
agent; about 3 min): at 1440 and 390, ⌘, over a chat with a draft, the chat's composer the same DOM node
through Esc, the X, the backdrop and Back (draft, scroll, no extra history entry), Esc closing an open
Select first, no Back, the phone's 44px close and chips, a cold `/settings#channels` closing Home (a phone's
roster; on a computer Home opens the Bot), every section and anchor deep link, and each "{Name} settings"
page (Computer only where the launcher runs a Bot's computer); shots in both themes. Unit: `appModal.test.ts`; render (jsdom):
`AppShell.render.test.tsx` (a mount counter on a hosted chat), `AppRouteModal.render.test.tsx`.

## Sheets keep their words while closing (research 29 WP1, T3 #21960)

`node scripts/qa/sheet-close-e2e.ts
[--t3-port 4655 --control-port 4656 --web-port 5055] [--out DIR]` on the built app and a private stack (two
Bots, fake agent; about 2 min): at 390, dark and light, the file viewer (its close clears the file) and the
roster's Tag sheet open as bottom sheets, then close at a tenth of their speed while every frame is
sampled: the closing sheet still shows its title (and the viewer its table) until it goes. A `DialogPopup`
given its own `render` loses that retention (dialog.tsx spreads it over `renderRetainedPopup`): keep a
`<form>` inside the popup instead, or keep the last state by hand as RosterOverlay does. Render test:
`app/primitives/RetainedPopups.render.test.tsx`. Every open and close in it is a `{tap}`: an overlay
opened or closed with no pointer press is instant on purpose (theme.css, "Keyboard-driven opens and
closes never animate"), and browser.mjs's `{click}` is `element.click()`, which presses nothing, so a
script that closes a sheet with `{click}` after a page load sees it go in one frame.

## Quiet at rest (v0.4 M1)

`node scripts/qa/quiet-e2e.ts [--t3-port 4931 --control-port 4932
--web-port 5331] --out DIR [--before]` on a private throwaway stack (three Bots: a handoff and an
approval waiting, one idle): the Bot panel (Grok's agent panel: the face and name over Activity and
Library) closed by default and only on Bot routes, the home chat's header pill that opens it, nothing
unbuilt on screen, the Bot's permission level in words in every panel ("Asks for important things", its
Permissions row; saved rules are counted in "{Name} settings" › Rules), status words, and simplify §6's
safety invariants as explicit checks; it counts each resting screen's elements as simplify §0 does
(`--before` on the old build writes `counts-before.json`; the next run compares). Shots at 1440 and
390 (and 1024), dark and light; ~7 min. Since M5 part B it also checks the setup wizard (a red
sandbox on Connect, no Re-check), the tiles, one tap into a chat, the short form, and Settings'
sections (≤10 rows before a fold, the modal's nav and no Back, the theme once (General's select, never the
account menu), readiness once, Permissions' default level and the sandbox warning) with shots and counts (`counts-m5b.json`; `--m5b-before` on the old build writes
`counts-m5b-before.json`, compared in `counts-m5b.md`); ~13 min.

## Decisions dock and turn folds (v0.4 M5 part A)

`node scripts/qa/dock-e2e.ts [--t3-port 4961
--control-port 4962 --web-port 5361] --out DIR` on a private throwaway stack (an approval, a handoff
and an approval in one chat, a question, a tools turn, and a batch: three writes, then two sends): plan §5's invariants at 1440 and 390 (every
pending approval's target, Deny and Allow once in view without scrolling, the one behind expanded
too; Deny never in "⋯"; Enter never Always allow; scoped Always-allow labels; "Asks first"; nothing
folded or auto-dismissed), the composer usable while a card waits, and change 6's folds. Shots in
`DIR/dock`, both themes; ~5 min.

`node scripts/qa/card-race.ts --web-port P --t3-port P --control-port P [--rounds 3] --out DIR`: two
headless Chromes (1440 and 390) answer one question card at the same instant, each with another pick.
Checks the server takes one answer, once; the tab whose pick wasn't used reads "Answered elsewhere
first · <the answer used>" in view, the other doesn't; neither card shows a refusal. Not in the
suite; ~1 min a round.

## Files and the Library

Open in chat finds the newest reply that linked a made file across the
Bot's home chat and its side chats (`features/files/useFileMessages`, bot-kit `newestFileMessages`, adapter
`t3.bots.threadReplies`: one read of a side chat's newest window, the 12 most recently active chats, cached until
that chat runs again; older pages are never read, so such a file shows no link, never a wrong one). The Bot
panel's Files use the same rows. A chat answers `#message=` only on its own address (`lib/messageLink`
`isChatPath`). Page search pills are `app/shell/SearchField` (44 px on phones). files-e2e checks a side chat's
link (lands ringed), the panel's links and the 44 px fields; quiet-e2e part 10 a long routine cost line at 390;
routine-calendar-e2e takes `--shots DIR`.

## Fresh start and the context ring (research 25 §6.2)

`node scripts/qa/fresh-start-e2e.ts
[--t3-port 4701 --control-port 4702 --web-port 5101] [--out DIR]` on a private stack (the fake
agent's `usage` step reports 150k/200k): the ring and its popover, Tidy up's `/compact` (a chip,
never a bubble), T3's resume question in our words and answered Keep everything on a routine's
run (the launcher's rulesAnswerer.mjs), Start fresh (T3's `freshContext`: the armed line, the
same home chat, "Started fresh" over the message, a clean `/recall`, routines and memory
untouched); 26 checks. Tidy up shows only
where T3 can compact (adapter `supportsCompact`: never an ACP-registry agent). The ring shows once its
arc is longer than it is thick (bot-ui `meterShowsArc`: from about 4.9%) or once the chat was
summarised (the 4% after the provider's summary here); below that, as after a refused turn, it isn't drawn. Test ids
`context-ring` (has `data-percent`), `context-popover`, `context-label`, `context-line` (has
`data-key`), `context-summarised`, `context-tidy-up`, `context-start-fresh`, `context-boundary`
(`data-next` while armed), `context-boundary-undo`, `fresh-start-hint`, `home-chat-menu`, `home-chat-tidy-up`, `home-chat-start-fresh`; a Tidy up chip is an `event-chip`
with `data-icon="compaction"`. On real Claude: `node scripts/qa/changelog-wave1-real.ts --t3-port 4761
--control-port 4762 [--dry-run]` (Haiku, 4 calls: Tidy up after one turn, one `@everyone` in a room of two).

## Wave 3 on real Claude

`node scripts/qa/wave3-real.ts [--t3-port 4681 --control-port 4682 --web-port 5081] [--shots DIR] [--dry-run]`
(Haiku, 2 owner turns through the built web app: three writes asked at once through three parallel subagents show
as ONE `batch-card`, Deny all; "How much have you used today?" carries the `<openbots-budget>` line and the reply names it).

## Prompt eval: two prompt versions side by side

`node --experimental-strip-types scripts/qa/prompt-eval.ts [--base <git-rev>] [--scenario <id>]... [--out DIR]
[--t3-port 4961 --control-port 4962] [--template openbot] [--blind] [--dry-run] [--keep] [--list]` compares how
Bots answer with the prompts of a base commit (`--base`, default `github/main`) and with this checkout's. It
renders the same two Bots (`--template`, and `--second-template research-analyst` as the peer and the second group
chat member) with each version's own bot-kit: this checkout's `packages/bot-kit/src` and a `git archive` of the
base's (bot-kit and t3-adapter sources, extracted into the run's scratch state with this checkout's node_modules
linked in; nothing under `packages/` or `vendor/` is written). Persona files come from `bots/plan.ts`
(`renderBotFolder`, `templates.ts`), seat files from `rooms/persona.ts`, the peer's handoff from
`handoffs/envelope.ts` and the first job from `bots/firstRun.ts`, each the version's own. On a private stack (this
checkout's launcher, a scratch state under `$OPEN_BOTS_DEV_DIR/scratch`) it makes one pair of Bots per version and
plays the prompt study's 15 scenarios (the data table at the top of the script; `--list` prints it), each in a new
chat of a folder reset to its version's files plus the scenario's fixtures: owner messages, routine prompts fired
with Run now, a peer's handoff delivered as the launcher delivers one, an `@everyone` question in a group chat of
the version's two Bots, a first-run job's message. The BotStates record no `generated` digests, so the launcher's
persona refresh never rewrites the base version's AGENTS.md; each scenario checks the persona files are still as
rendered. Cards are denied and recorded, except a file change in `act-in-scope`. The spoken reply is listed as
skipped (no voice session here); `codex-approval` runs only with `--real codex`.

`--out` (default `$OPEN_BOTS_DEV_DIR/scratch/prompt-eval-<time>`) gets `report.md` (per scenario: what a better
answer shows, what must never regress, how it was staged, then both versions' replies side by side with their
cards, questions and the files the Bot changed), `results.json`, `files/base` and `files/current` (every rendered
file) and `persona.diff`. `--blind` shows the versions as A and B in an order picked per scenario and writes
`key.json`; without it the order alternates. `--dry-run` renders and diffs only, with no stack.

The fake agent by default: its replies are echoes and scripts, so a fake run is a **wiring check, not a quality
comparison**, and the report says so at its top. Its checks: each version's folder keeps its files through the
launcher's ensure, a new session loads that version's AGENTS.md, SOUL.md and IDENTITY.md (`/persona`), this
checkout's seat files equal what the launcher wrote, every step is answered, and the denied card is raised (the
fake gets `/approve` there). Exit 0 when they pass, 1 when one fails, 2 when not ready. A real provider only with
`--real claude|codex --turns N` (N a positive whole number; real turns need the owner's OK): it prints the planned
turns (both versions, a group chat question counts one per member) before any turn, counts each one, and stops
before a scenario the budget can't finish; the rest are listed as not run. Claude runs on Haiku, Codex on its
smallest model, on this host's settings (`devRootHostEnv`).

## Chat feel (paced replies, arrivals, the typing hold)

`node scripts/qa/chat-feel-e2e.ts [--t3-port N --control-port N --web-port N] [--out DIR] [--only pacing,arrival] [--cases light-1440,dark-390,…]`
(a private stack and one Bot on the fake agent, against the built bundle; `--existing` uses the stack this
shell's env names). `pacing` sends one 600-character chunk and samples the reply's visible text every
frame: it must take about 0.7 s in steps at least 40 ms apart, and show at once under reduced motion.
`arrival` records a screencast (every frame the compositor makes) of a fast reply (the sent bubble, the
typing hold, the reply growing in) and a slow one (the pending row: its mark, then its words) at 1440 and
390 wide, light and dark, and reduced motion: frames, `frames.json` and an `index.html` filmstrip per case.
The pacing budget is `node scripts/qa/frame-budget.mjs --only stream-long` (a 5,000-character reply with
bold, links and lists; `--profile slow` is 4x CPU). The design: `docs/design/motion/PLANS/012-chat-feel.md`.

## Motion trace (motion-trace.ts)

`node scripts/qa/motion-trace.ts [--t3-port N --control-port N --web-port N] [--out DIR] [--only sidebar,dialog,card,composer,tasks,copy] [--shapes 1440,390] [--throttle 1,4] [--reduced-motion] [--film-slow N] [--state-root DIR] [--keep]`
(a private stack and one Bot on the fake agent, against the built bundle; the stack's computer is named
`openbots-demo`, and a case whose Settings shows this computer's host name keeps no frames; `--existing`
uses the stack this shell's env names). Six animations: the sidebar (desktop: Ctrl+B or ⌘B to the rail and
back; phone: a Bot's row on the home screen to its chat and Back), Settings (the account menu, then
Settings, then Escape or Back), an approval card rising into the decision dock, the composer growing over
five Shift+Enter lines and shrinking after send, a Tasks row answered with Allow once leaving, and a
reply's code block copied (its icon turning to the check; the page gets clipboard access). Each case
runs twice: once under a DevTools trace, once filmed (`Page.startScreencast`, PNG; `--film-slow 8` plays the
filmed pass's animations eight times slower, so a 120 ms change shows in more than one frame). The CPU throttle is on
only while the animation runs; `--reduced-motion` adds each shape at the first throttle with
`prefers-reduced-motion: reduce`. Per case: ticks (animation frames the page ran), frames (the
compositor's presented frames), dropped (its `STATE_DROPPED` frames that affect smoothness), late (frame
intervals over 25 ms), the longest interval, and main-thread tasks over 50 ms (`scripts/lib/motionTrace.mjs`).
Output: `DIR/<scenario>-<shape>-<throttle>x[-reduced]/` (`frames.json` and the PNGs), `DIR/summary.json` and a
table. Exit 1 when a case could not be driven (the table names the step), 2 on a bad flag or port;
`--help` prints the flags and exits 0.
Headless Chrome draws with the GPU off: a dropped count here is software raster on a shared host, a
comparison between runs on one host, not what a person's screen shows. Read the load beside each row.

## Fake provider

`packages/fake-agent` is registered on the isolated server as instance
`fake` (driver `acpRegistry`, local command). `/script <name>` plays a step script
(`demo` walks the mockup; `inbox-draft`, `approval`, `memory-edit`, `question`, `question-other` (a choice that takes your own words), `secret`, `plan`, `tools`,
`slow`, `fail`, `routine`, `markdown` cover one card each; `stale-approval` crashes the agent while
a card waits, so nobody ever answers it; `quiet`, `routine-failure`, `plan-limit` the
reply markers; `intro` plays by itself for an older Bot's restarted intro turn (new Bots open on
OpenBots' own hello and send none), a message whose first line is `[open-bots intro]`, and `describe` for a first line `[open-bots describe]` (Describe a Bot's draft turn); `handoff`, `injected-page` write handoff blocks, and a delivered `<handoff-…>`
or `<answer-…>` message plays `handoff-answer`/`handoff-result` by itself; `/script` lists them). Plain text
echoes, `/approve <action>` asks for a tool permission, `/slow …` streams for ~10 s,
`/think …` emits reasoning first, `/fail` fails the turn (`/fail auth`, `/fail model`, `/fail usage`,
`/fail network`, `/fail overloaded` fail it the way a real provider words that cause, for each failure card's one action:
Sign in, Switch to, See usage, Try again after a dropped connection or an overload; plain `/fail` is Try again;
`node scripts/qa/failure-cards-e2e.ts --web-port N --t3-port N --control-port N --out DIR` checks
each card on a private stack and shoots it), `/persona` replies with the instruction
files the session read when it started (CLAUDE.md and its imports, or AGENTS.md: like Claude, a
session never reads them again). Format, mappings and limits:
`packages/fake-agent/README.md`. Launch threads with
`modelSelection: { instanceId: "fake", model: "default" }` (the server's default) in
`runtimeMode: "approval-required"`, or no approval or draft cards appear. The shared `fake`
instance runs the main checkout's agent; `npm run smoke:fake -- --worktree-agent …` runs yours.

## Fixtures

`packages/fake-agent/fixtures/<script>.<run>.json` are recorded T3 event
streams (`npm run smoke:fake -- --all --record`); replay them offline with
`replayFixture(loadFixture("demo.accept"))` from `@open-bots/fake-agent/fixtures`.

## Driving the app in a browser

The scripts' Chrome (`scripts/qa/findChrome.mjs`, used by `browser.mjs` and `cdp.mjs`):
`$OPEN_BOTS_CHROME`, else Playwright's browsers (`$PLAYWRIGHT_BROWSERS_PATH`, `~/.cache/ms-playwright`,
`~/Library/Caches/ms-playwright`; the headless shell first), else an installed Google Chrome or
Chromium. With none, a script stops with "no Chrome found" and says how to give one: set
`OPEN_BOTS_CHROME`, or `npx playwright install chromium-headless-shell`.

A full Chrome (a CI runner's) and the headless shell behave alike for the scripts: `cdp.mjs` opens
each page in its own window with focus emulation (a second tab of one window is a background tab,
hidden and throttled), and both launchers pass `--disable-background-networking`,
`--disable-component-update` and Playwright's flags against backgrounding covered windows. A full
Chrome also calls home on its own (sign-in, Safe Browsing, spell-check, autofill, search preconnects,
network time): `scripts/qa/chromeProfile.mjs` gives both launchers flags and a seeded profile that
stop each one, as seen through a logging proxy on a runner. A tab a click opens (a PDF) puts the
script's own tab behind it, hidden, where a screenshot never answers: browser.mjs's
`{"closeOpenedTabs": true}` goes back, and `{"mouseClick": selector}` is a person's click (a tab
opened from `el.click()` is popup-blocked). A timed-out wait in `cdp.mjs` names the requests still
open and the browser's sockets by state and port (six to one port is Chrome's limit). A script's
private launcher sees nothing of the host when it starts it with `scripts/lib/privateStack.mjs`
`hostFreeEnv`: a throwaway HOME, a PATH of node and the system folders, none of the caller's
`OPEN_BOTS_*` settings (bar the deny lists `OPEN_BOTS_SECRET_DIRS`, `OPEN_BOTS_LIVE_T3_DIRS`,
`OPEN_BOTS_DENY_MCP`), `NODE_OPTIONS` or `NODE_PATH`, and, when asked, a stand-in `claude` that says
a version and runs nothing (env-pointers does). A script that needs this checkout's built bot-web on
its `--web-port` can take it from `scripts/lib/webPreview.mjs` `ensureWebPreview`: it keeps a server
that already serves this build (e2e-all's), starts `vp preview` when nothing answers, and refuses a
port that answers with anything else (env-pointers does).

`browser.mjs` gives Chrome 60 seconds to print its DevTools address
(`OPEN_BOTS_QA_CHROME_START_MS` changes it). A Chrome that is missing, exits at once or never
answers ends the run with a report whose `error` says which, never with empty output: an e2e that
shows "unreadable browser report" with nothing after it is reading something other than that.

**Driving the app in a browser** (QA agents):
1. `npm run openbots -- status` (start it with `npm run dev` if needed) and make sure
   http://127.0.0.1:5174 answers.
2. `npm run openbots -- pair` prints `http://127.0.0.1:5174/pair?host=…&control=…#token=…&controlTicket=…`
   (one-time T3 code, 15 min; the `control` parts appear once the server runs the control API,
   and its ticket works once, within a minute: open the link right away).
3. T3 preview tools: `preview_open({ url: <that link>, profileId: "incognito", reuseExistingTab: false })`,
   then `preview_snapshot`, `preview_click`, `preview_resize` (desktop 1440x900, tablet
   `ipad-air`, phone `iphone-12-pro`), `preview_set_appearance` for dark. Close tabs with
   `t3_preview_close`. Incognito tabs keep no storage, so pair in every new tab.
4. Without preview tools: `node scripts/qa/browser.mjs --url <link> --wait-for "[data-testid=home]" --screenshot /tmp/x.png`
   or `--steps steps.json` (goto/waitFor/click/type/press/eval/screenshot/viewport/dark; for motion and performance also reducedMotion/cpuThrottle/playbackRate/touch/tap (`"holdMs": 750` for a long press)/trace), `--width/--height`, `--dark`, `--reduced-motion`, `--fine-pointer` (headless otherwise has no hover).
   Launch Chrome only through it (or with its `scripts/qa/dbus-reaper.mjs` `chromeEnv`): it runs
   Chrome without a session bus, so no orphaned `dbus-daemon` eats the user's 128 inotify
   instances, and stops Chrome's whole process group, any leaked bus and the profile on exit.
   `node scripts/qa/browser-dbus-check.mjs` checks it (3 launches, no daemon left).
Useful test ids: `app-shell` (has `data-layout`), `sidebar`, `main-pane`, `details-pane`,
`connection-status` (has `data-state`), `home`, `home-empty`, `home-readiness`, `thread-row`, `command-palette`, `version-skew-banner`,
`readiness` and `check-<id>` (has `data-status`; in Settings › Advanced › Diagnostics), the setup wizard
`setup-wizard` (has `data-step`), `wizard-check-<id>` (has `data-status`, `data-next` for a "Then:" line),
`wizard-passed`, `wizard-passed-list`, `wizard-skip`, `setup-checking`, New Bot `template-tiles` (has
`data-instance`: the instance a tap creates on), `template-create-<id>`, `template-preview` (`template-preview-create`,
`template-preview-customize`), `template-blank`, the form's `more-options-toggle`, `avatar-button`, `bot-model` (has `data-instance`),
the Bot panel's Actions rows (`toggle-hidden`, `open-duplicate`, `open-export`, `open-delete`), Settings
`settings` (has `data-section`), `settings-nav` (the modal's left column), `settings-chips` (phones), `app-modal-close`, `settings-nav-item` (has `data-section`), `fold-<id>` (has `data-open`),
`safety-warning` (has `data-check`), `account-row`, `account-popover`, `account-sheet`,
`plan-card`, `connection-notice`, `server-list`, `settings`, `roster`, `roster-section` (has
`data-section`), `roster-row` and `roster-pin` (have `data-slug`, `data-status`), `roster-list`,
`row-pin`, `row-more`, `row-menu`, `row-sheet`, `shortcut-sheet`, `stop-all-confirm`,
`section-dialog`, `details-identity`, `details-computer` (has `data-state`),
`details-usage` (has `data-backfill`: `idle`/`loading`/`ready`/`too-large`/`error`, and `data-runs` once the count is
complete), `usage-breakdown`, `usage-runs`, `usage-tokens`, `usage-input`, `usage-cache-writes`, `usage-output`,
`usage-cache-reads`, `usage-token-notes`, `details-notifications` (has `data-push` once push is set up), `details-routines`, `routine-row` (has
`data-marker`), `routines-digest`, `routine-dialog`, `details-memory`, `memory-entry` (has
`data-learned`), `memory-page`, `memory-file` (has `data-path`), `memory-edit`, `memory-editor`, `memory-save`,
`memory-message`, `memory-search`, `computer-tab-view` (the panel's Computer tab; has `data-state` loading/unavailable/off/unready/install/idle/live; inside: `computer-unavailable`, `computer-retry`, `computer-off`, `computer-turn-on`, `computer-install` (has `data-phase` idle/downloading/unpacking/ready/failed), `computer-install-browser` (Install the browser, or Try again), `computer-install-progress`, `computer-install-note`, `computer-idle`, `computer-start`, `computer-idle-note`, `computer-live` (has `data-controller`), `computer-status`, `computer-take`, `computer-release`, `computer-expand`, `computer-close`, `computer-close-ask`, `computer-close-confirm`, `computer-frame`, `computer-url`, `computer-screen`, `computer-its-browser`, `computer-row-<tabs|sites|signed-in|downloads>`, `computer-keep`), `computer-view` (has `data-state`; inside: `computer-take` (has `data-state` idle/taking/starting), `computer-release`, `computer-address`, `computer-address-error`, `computer-tabs`, `computer-tab` (has `data-tab`, `data-bot`, `data-viewing`), `computer-tab-close`, `computer-downloads`, `computer-download` (has `data-download`, `data-state`), `computer-download-save`, `computer-download-saved`, `computer-download-delete`, `computer-sites`, `computer-site` (has `data-site`), `computer-site-remove`, `computer-sign-out`, `computer-sign-out-ask`, `signout-forget-sites`, `computer-sign-out-confirm`), the approval card's `approval-site-allow` (a browser site's Allow for this site), the edit form's `bot-rules`, `save-bot`, `saved`.
Push (Settings › Notifications, `#notifications`; its section `#push`, folds `#push-events`, `#push-bots`, `#push-ntfy`, `#push-limits`): `settings-push`, `push-enabled`, `push-status` (has
`data-state`), `push-connection`, `push-server`, `push-topic`, `push-generate-topic`, `push-token`,
`push-remove-token`, `push-token-will-clear`, `push-allow-private`, `push-save`, `push-test`, `push-message`, `push-error`
and `push-field-error` (have `data-code` and `data-reason`: the launcher's refusal; the text is bot-kit `pushRefusalText`), `push-title-only`, `push-event-<needsYou|reminders|replyReady|routineDone|failed|limits>`,
`push-quiet` (`push-quiet-start`/`-end`), `push-limit`, `push-click-origin`, `push-click-here`, `push-bots`,
`push-bot` (has `data-slug`), `readiness-push`. This device (Settings › Notifications › This device, `#this-device`):
`settings-this-device`, `device-push` (`device-push-row`), `device-push-old`, `device-reply-offer`
(`device-reply-yes`, `device-reply-no`), `device-test`, `device-message`, `device-error`, `device-list`,
`device-row` (has `data-id`), `device-remove`. The installable app: `reach-banner` (has `data-state`:
`phone-offline`/`computer-unreachable`/`server-down`, and `data-waiting` when a push opened it for a
Bot that waits), `connection-notice` `data-state="computer-unreachable"`, `card-link-closed`,
`card-waiting` ("Waiting since 9:14 AM" under a card that has waited a minute); the
Update ready toast is a T3 toast (`[data-slot=toast-viewport] > [data-position]`, words in `[data-slot=toast-title]` and `[data-slot=toast-description]`) with a `[data-slot=toast-action]` Reload. Toasts are bot-web `~/lib/toast` (`toast({ type, title, description, actionProps })`, T3's `toastManager.add` with our timing).

## Messages answered in the order sent, around a failed reply (H8)

`node scripts/qa/queue-order-e2e.ts [--t3-port 4891 --control-port 4892] [--keep]` (about 1 min, no
browser) runs a private stack with the fake agent. A reply fails at its end while B waits in the
queue: the server holds B (the tray says "Paused after an error · 1 queued"). C sent the app's way
(useChat resumes a held queue, then queues behind it) is answered after B. A control sends C plainly
and prints the pinned server's own order (it starts C ahead of the held B, which is why the app
resumes first). The app's half is `useChat.test.tsx` "resumes a held queue before a new message".

## Three things proven live: a full disk, a restart mid-upload, a failed first reply

Each runs a private stack with the fake agent, its launcher seeing none of the host's own CLIs or
home (`hostFreeEnv`), and is in the suite (`--only full-disk`, `--only upload-restart`,
`--only failed-first-reply`).

- `full-disk-e2e.ts` (PR #158): a real full disk with no sudo. The script runs itself again in an
  unprivileged user and mount namespace (`unshare -Urm`) and mounts a 160 MB tmpfs over the stack's
  server data folder, so a filled one gives the kernel's own ENOSPC and `statfs` 0 blocks free, as a
  real full disk does, to the server's SQLite, the server's CLI and the launcher's free-space probe.
  Stopped, filled to its last 40 KB and started again, `start` says the disk is full within a minute
  (the server can't start: it writes a database to own its folder). With room, started again and
  filled once the server answers (the launcher is held until then, so it has asked for nothing yet),
  the launcher's new server session meets the full disk: the
  log says so once, `status` says the disk is full, and after the filler goes the log says the
  session is back with no restart. It skips (exit 2) where unprivileged user namespaces are
  refused (Ubuntu 24.04's AppArmor default, macOS). A quota'd loop file needs root (`losetup`).
- `upload-restart-e2e.ts` (PR #180): `openbots restart` while a file's upload is part way over the
  wire. Chrome runs through a loopback proxy of the script (`--proxy-port`) that sends the CSV's body
  on at 64 KB/s; DevTools' own upload throttle (`Network.emulateNetworkConditions`) holds the whole
  request back instead, so a restart then meets a refused connection, never a cut body. The cut file
  says "…didn't answer." with Retry, nothing is sent again by itself, and one Retry sends the words
  and both files, the one already up not uploaded twice.
- `failed-first-reply-e2e.ts` (PR #148): OpenBot, the primary Bot, its first run open; the person's
  first message fails (`/fail`). No offer while that reply runs or under its error card; it shows
  after the next reply that goes through, and stays after a reload.

## A Claude Bot on the real Claude Code, offline (`claude-*-e2e.ts` on `fixtures/claude-stub-stack.ts`)

The stand-in `claude` (`fixtures/claude-stand-in.cjs`) is enough for Connect Claude but cannot run a
turn on the pinned server. These scripts run the REAL Claude Code instead, against a stub of the
Messages API on loopback (`fixtures/claude-stub-model.mjs`), told per turn to answer, to ask for a
command (so the approval card and the sandbox are Claude Code's own) or any other tool with any
input (`name`, `input`: a Read of a missing file, a Bash call with no command), to refuse the token (the 401
an ended claude.ai sign-in gets: `REFUSED_TOKEN_BODY`), or to fail. `revoke()` ends a sign-in the way
an account does: the login file stays and every token seen so far is refused; a new sign-in's
token is answered. Any route but `POST /v1/messages` (and `count_tokens`) is answered 404 by name and
kept in `unknown`; every request is in `log`.

- The `claude` the stack runs (`fixtures/claude-stub-cli.mjs`) is Claude Code itself, with the stub as
  its API and every other routing variable cleared; only `auth login` is the stand-in's, so the
  app's own Connect Claude signs in with a made-up `qa-good-…` code and writes Claude Code's own
  claude.ai login shape (a fresh made-up token each time), which Claude Code then reads.
- Every run is inside `fixtures/offline-namespace.mjs`'s `unshare -Urnm`: loopback only (a dummy
  route drops the rest), the host resolver sockets masked, the real home's `.claude`, `.codex`,
  `.claude.json`, `.mcp.json`, `CLAUDE.md` and `AGENTS.md` covered. Claude Code signed in as claude.ai
  fetches a profile and refreshes a refused token on hosts of its own: the namespace is what keeps
  those on this machine. Claude Code also reads memory, rules and skills from every folder above
  the one it starts in, which is why the home's agent files are covered.
- /usr/local/bin inside it is a tmpfs of the namespace's own root holding links to the system's
  programs: the real system dirs read as owned by nobody there, and the launcher's ownership
  check (rightly) keeps them off a Bot's PATH.
- A host without a Claude Code binary (`--claude <path>`, else `findNativeClaude`) or without user
  namespaces gets one SKIP line and exit 2.
- `claude-refused-e2e.ts` checks that the card's Sign in opens Settings' Claude row with a quiet
  Sign in again, focused (the server's own sign-in check still reads the login file as signed in, so
  that row shows no Connect Claude card). The launcher remembers the refused turn (Claude Code's
  `authentication_failed`, read from the server's provider log of the chat): the script checks
  `openbots status`, the setup row and its screen, and the row's "Sign-in refused", then that all of
  them say signed in again by themselves. Its "again" steps sign in through the launcher's own
  sign-in route, the one that control calls.

| Script | What it walks |
| --- | --- |
| `claude-refused-e2e.ts` | The sign-in ends mid-chat: the card, its Sign in, status and Settings while refused and after signing in again, Try again once |
| `claude-routine-signed-out-e2e.ts` | A routine due while signed out: fails once, Tasks lists it under Needs you in the card's words with the card's Sign in, nothing reruns by itself, Try again runs the routine (not the person's last message), then the old card drops its buttons and Tasks lets it go |
| `edit-turns-e2e.ts` | Commands in one chat and saved files in another of the same Bot take turns: no file lands outside through a link that was not there when it was checked |
| `held-edits-e2e.ts` | An edit a person allows on the page while a command runs is saved once it ended, in the folder; until then the card says what it waits for, and every way out works |
| `level-commands-e2e.ts` | Deletes and reads outside the folder, each in a spelling the level once let by: a card each, denied, nothing deleted and nothing read; everyday commands run unasked |
| `session-allow-e2e.ts` | Every kind of card allowed for the session where it is offered (edits only), else once: later commands, files outside and another Bot's files still ask; an older page's session answer is undone once the chat is quiet |
| `claude-locked-down-e2e.ts` | The card and the sandbox before (the call that ran reads "Ran touch"); past Claude's settings limit the lock-down: no card, no tool offered, the witness command never runs and its step reads "Couldn't run touch". The filler folders are counted from the launcher's own record (a folder's share of the settings file follows this host's path lengths), at most 4 restarts and 4,000 folders; short of the lock-down it fails that one check |

## A Claude chat after a failed first run

`node scripts/qa/claude-stale-session-e2e.ts [--t3-port 4881 --control-port 4882]` (native Claude, a
local stub model, no credentials): a first turn that fails before Claude saved anything, then the
next send just replies with the earlier message handed over, by the pinned server's own recovery
(T3 #37610). It is the canary for a server bump: the launcher no longer repairs the session itself.
The launcher looks at the Bots' instance 5 s after it starts and then every 30 s, and a turn under way
ends when that look rewrites the instance ("The provider event stream closed unexpectedly"). So the
script uses the launcher's own PATH, which has no sandbox tools until it installs them, and sends
nothing before the look has written what it had to write. On a computer with its own bwrap and socat it
hides them (`--hide`: the same anywhere) and sends right after a look, 30 s before the next.

## Faces while a reply streams

`node scripts/qa/stream-faces-e2e.ts [--t3-port 4971 --control-port 4972 --web-port 5371] [--chunk-ms 120] [--keep]`
runs a private stack (scratch state, the fake agent's `/script` replies a word per `--chunk-ms`, the
built bot-web) and one headless Chrome. A face's player waits for the page to be still (bot-ui
`player.ts` `whenStill`: 150 ms with no scroll event anywhere), and a streaming chat scrolls itself
to keep at its newest line, so this checks that the wait stays short: every face in view has its
player within 300 ms of the page showing it, in a Bot's chat opened (a reload) mid-reply and again
after a trip to Settings, for another Bot's sidebar row when it starts working, for each speaker
of a group chat in turn (the working row's face is one element, handed from Bot to Bot), and on
Tasks while both work. It prints each wait and the scroll events, and fails if the reply stopped
growing while it counted. Measured 2026-12-16 (ms until alive, with `whenStill` vs `main` without it,
`--chunk-ms` 120, 35, 10 and 5): a reload mid-reply 102-204 vs 0, the group chat's next speaker
164-169 vs 12-40, the rest 0-137 on both. The wait grows with how often the feed scrolls (18
scroll events in 3 s at 10 ms a word); at 5 ms a word the chat made none.

## The sidebar and Tasks while the computer can't be reached

`node scripts/qa/away-roster-e2e.ts [--t3-port 4971 --control-port 4972 --web-port 5371] [--out DIR] [--keep]`
runs a private stack (scratch state, the fake agent's `/slow`, the built bot-web) and one headless
Chrome. While `/slow` runs, the Bot's row says Working and Tasks lists it with Stop; then the stack
stops, and once the page says it can't reach the computer the row says no Working (60 samples over
15 s, through T3's reconnect attempts), never "No messages yet", and Tasks lists nothing under
Working. Shots `sidebar-` and `tasks-<1440|390>-<light|dark>.png` in `--out`.

## An answer lost with the page

`node scripts/qa/lost-answer-e2e.ts [--t3-port 4961 --control-port 4962 --web-port 5361] [--rounds 3] [--out DIR] [--keep]`
runs a private stack (scratch state, the fake agent's `/approve`, the built bot-web) and one
headless Chrome profile, each page a new tab in it. A: Allow once pressed with the page's sockets
muted (a wrapper the script installs before load: CDP's offline emulation does not reliably stop a
socket already open), the tab closed at once; reopened, the card is back with "You pressed Allow
once, but it didn't reach your computer. Press it again." (`dock-not-sent`), the request stays open,
and a second press answers it. B: press and close in the same moment, `--rounds` times: the request
is either answered or shown with that line. C: the remembered hash no longer matches what the request
asks: no line, and nothing is answered. Shots `a-not-sent-<1440|390>-<light|dark>.png`. The press
store is `apps/bot-web/src/connection/pressedAnswers.ts`.

## The cold-start cache

`node scripts/qa/cold-cache-e2e.ts [--t3-port 4921 --control-port 4922 --web-port 4925] [--runs 5] [--out DIR] [--keep]`
runs a private stack (scratch state, the fake agent, the built bot-web) and one headless Chrome
profile. Two Bots: `keeper` with three echo turns, `gate` with an open `/approve` card. It measures
reloads with the server up (navigation to the roster row and to the last message, with the cache and
with the database deleted first), then stops the stack and serves the page itself on the same
origin: keeper's last message must paint from the cache, the roster must show both Bots by name
(the kept Bot directory, `docs/dev/bots.md`), `/bots/keeper` must show its chat and never "There's
no Bot called", and gate must show no card to tap. It starts
the stack again, sends keeper a turn while the page is still cut off (`Network.setBlockedURLs`), lets
it reconnect and checks the first shell and thread subscribe frames carry a non-zero
`afterSequence`, the turn appears once and gate's card comes back. Then a second browser (its own
Chrome profile) pairs and chooses Sign out others: the first must say so with no reload and hold no
chat, shell, server config, Bot directory or Bot name; reloaded with the computer up, and again
with it stopped, it must show the signed-out screen and none of the chats' words or the Bots'
names. Between the two, a third browser pairs and the second presses Sign out others again with every
answer to its `subscribeAuthAccess` held back 6 s, so its Devices page has only the launcher's rows and
no server session to end: it may say "Every other device is signed out." only with the third signed
out. The second browser, still signed in and with the computer stopped, must paint its last chat;
with its last confirmed connection set 8 days back it must show nothing and hold nothing. Last,
with the computer back, it keeps again, and Disconnect this browser must leave the cache database
empty and no kept Bot directory. 31 checks; lines, `observed.json` and shots go to `--out`.

## The cache after a page kept in the back/forward cache

`node scripts/qa/cache-bfcache-e2e.ts [--t3-port 5671 --control-port 5672 --web-port 5673] [--runs 6] [--hold-ms 2000] [--out DIR] [--keep]`
runs a private stack and, each run, a new Chrome profile: it opens the pairing link and leaves the
first page by a real navigation while that page's first open of the cache database is still
upgrading it (held open `--hold-ms`, as a slow disk would; 0 leaves it to chance), so the page goes
into the back/forward cache inside its upgrade; then it opens Settings and Home. An init script
times every open of the cache. B-00: the first page was kept there inside its upgrade; B-01: every
later open answers within 1 s (before the fix none answered: Chrome keeps the frozen page's upgrade
and serves every later open behind it); B-03: Back shows the page again with its cache readable;
B-04: the same when the first page left before the browser had begun its open at all (queued behind
another tab's upgrade, which then gives up), the case only the open's Web Lock covers. It
needs a Chrome that keeps pages in the back/forward cache: `$OPEN_BOTS_CHROME`, else the newest
Playwright full Chromium that starts here, else an installed Chrome; the headless shell never keeps
one (`BackForwardCacheDisabledForDelegate`), and with no full Chrome the script exits 2.

## Many OpenBots tabs in one browser

`node scripts/qa/tabs-let-go-e2e.ts [--t3-port 4961 --control-port 4962 --web-port 5361] [--cost SECONDS] [--only-cost] [--break HOW] [--out DIR] [--keep]`
runs a private stack and a full Chrome with real tabs (`cdp.mjs` `newPage({ tab: true })`; each hides
the one before, which the headless shell can't do). Nine tabs of one window: only the one in view
holds a stream, Settings in it gets every answer, six times back and forth between two tabs opens and
closes nothing. A handoff answered elsewhere while its tab was hidden: every frame drawn after the tab
is shown is read, and none may offer its buttons. One that still waits must have them back: there, in
view, with nothing on top, drawn in the tab's own picture within half a second, and a real click on Send
must go through. The page's own word for the card's opacity is not asked: after a switch of tabs Chrome
can say 0 for a card that is drawn and works. One that was in view
before its tab was hidden for 6 s must be in every frame of the picture when it comes back (`--seen N`
rounds of it, 2 by default). One answered elsewhere, with the launcher's answer held back: it stays,
Enter and Space on its focused Send, a click and a tap send nothing, and it goes with the answer.
`--break` stages a fault to see its check fail: `missing|covered|outside|dead|undrawn|late` for that
card, `blank` hides it while its tab catches up, `reachable` lets a pointer reach it then, `keeps`
leaves a hidden tab its stream and `other` ends another window's process. A discarded tab gives its place up. Then nine windows, all in view:
four hold a stream, five say why, the chat of one without a place is live, and another gets its place
when one is closed, crashes, is hidden or is put away for Back. The crash is the end of that window's
process, which Chrome's trace names; a check says that this window, and no other, crashed. `--cost 60` counts what nine
tabs ask of the launcher in that time, and its CPU.

## Every e2e script in one run, and exploratory walks

Build the web app first (`node scripts/ws.mjs build @open-bots/bot-web`), then:

```sh
node scripts/qa/e2e-all.mjs --out DIR --lanes 4 --port-base 5660     # the whole suite on 4 lanes
node scripts/qa/e2e-all.mjs --out DIR2 --lanes 4 --port-base 5660 --rerun DIR   # only what failed in DIR
node scripts/qa/e2e-all.mjs --out DIR --lanes 2 --port-base 5660 --only dock,files
node scripts/qa/e2e-all.mjs --out DIR --lanes 2 --port-base 5660 --shard 1/4   # the first of four parts (each script in one part)
node scripts/qa/e2e-all.mjs --list                                   # each script's flags, or why it is not run
```

It runs the `*-e2e` scripts on private port lanes, one script per lane at a time. `--lanes N
--port-base P` makes N lanes, each six ports in a row (lane i: P+6i … P+6i+5, so 4 lanes take P …
P+23: pick a base inside your own port block) and a state dir `DIR/lanes/<i>` with the sandbox tools
copied in (`scripts/lib/privateStack.mjs` `seedSandboxTools`, from `$OPEN_BOTS_DEV_DIR/tools` or the
dev root's), so the suite runs on a host without a system `bwrap`. `--lane <devDir>:<t3>,<control>[,<web>[,<extra>…]]`
names a lane by hand; a line added to `DIR/lanes.txt` joins a run as one more lane. Never 3773/3774.

What a script takes is read from its own `parseArgs` options: the T3 port (`--t3-port`, `--server-port`
or `--port`) first, then `--control-port`, `--web-port` and any other `--*-port` in the order it declares
them; `--out`, else `--shots`, gets `DIR/<script>/`. The `SPECIAL` table holds only what the source
can't say: a bot-web the script wants started first (`serve`), a longer timeout, ports in a row from
`--port-base` (`portRun`), or why it is not run. Preview and dev servers get `--bypass-lock`: vite-plus
otherwise refuses a second one of the same project ("Found another Vite preview process").

Each script gets its own `TMPDIR`; a stack it leaves up (a timeout, a crash) is found under it or in its
log and stopped with `openbots stop` on that state dir, and only one recorded on that lane's ports. A
lane whose ports stay busy is retired, never freed by stopping what listens there. A script that runs
past its timeout is stopped with its own children, one PID at a time, never as a process group.
Every script runs with a home of its own: `HOME`, `CODEX_HOME` and `CLAUDE_CONFIG_DIR` in a new temp
folder, removed after it (`scripts/lib/ownHome.mjs`), because a wrapper `codex` or `claude` on PATH may
write in the home it is run with, `--version` included. A script started by hand gets the same from
`import "../lib/privateHome.mjs";`, which must be its first import. What a script needs from your own
home is read by path: the download cache, Playwright's browsers, the dev root's tools and `host.env`, a
native Claude Code or Codex. Use `realHome()` and `devRoot()` there, never `os.homedir()`. e2e-all does
not start a script whose home would be yours, and `scripts/test/ownHome.test.mjs` fails on a script
that starts the launcher, Claude Code or Codex without one (it names the few that must not have one,
such as the real-turn scripts, with why).
Every script removes the scratch it made with `removeState` (`scripts/qa/removeState.mjs`), so its
`TMPDIR` is empty once it exits and its stack is stopped: anything still in it is a leftover, and so
is a `state left:` line of its own (a folder elsewhere it could not remove). So is a process that
still names that folder in its command line, environment or working folder 10 s after that, even when
all its files are gone (Linux; elsewhere by its command line only). Node's compile cache
(`node-compile-cache/`, which npm turns on under the temp folder) is not a script's scratch and is
not counted. Each is printed as a
`LEFT` line naming the script, what is there and any process that names the folder, listed under
the table in `results.md`, counted as `scratchLeft` in the summary, and the run exits 1 (the script's
own result stays what its checks said). The folder is then removed.

Output: one line per script as it ends (`PASS`, `FAIL` with its first failures, `SKIP` for exit 2,
"this host lacks something", or `TIMEOUT`, with seconds and the host load at start and end), the whole
table again at the end, and `DIR/results.md` and `results.json`. The last lines name every skipped script
with its own reason, for a skip is no result; one that failed checks before it decided to skip reads
`AFTER N FAILED CHECKS`: read its log, a defect can hide behind the reason. The Codex a script runs is
`$OPEN_BOTS_CODEX_NATIVE`, else the first on PATH new enough for Codex Bots (`findNativeCodex`). `DIR/<script>.log` is the script's
output, `DIR/<script>/` its screenshots. It exits 1 on any fail, timeout or scratch left. A timeout at a host load
far above the core count is not a result: rerun it (`--rerun`). `t3-dedicated-home` reads the real home
and the owner's own sign-ins, so it runs only with `--with-real-home`.

How long, on a 48-core host at load 5-15: the whole suite on 4 lanes is about 50 minutes (the longest
scripts are routine-calendar ~16 min, handoffs and missed-run ~14 min, rooms ~11 min). CI runs a
sample of eight fast scripts on two lanes (`.github/workflows/ci.yml` "End-to-end sample", about 3
minutes). The whole suite runs nightly and by hand (Actions › e2e-nightly › Run workflow, with an optional
`only` list) on four runners, each `--shard K/4` on two lanes; never on pull requests and never a
required check. To count a check that fails now and then on clean runners, dispatch it with `only`
and `repeat` N: each of the four runners runs those scripts N times in a row, one at a time, and
uploads each run's results under `e2e-part-K/run-<i>/` (`gh workflow run e2e-nightly.yml --ref
<branch> -f part=e2e -f only=<script> -f repeat=5` counts it 20 times). Each runner first runs `openbots tools install` (OpenBots' pinned sandbox tools, as a
person's setup does), lifts Ubuntu's user-namespace restriction (a throwaway runner), and installs
Claude Code (on PATH) and the pinned server's Codex (named in `OPEN_BOTS_CODEX_NATIVE`, not on PATH), so
the scripts that need them run there. Each runner uploads `e2e-part-K`: results.md and only the failing scripts' logs and
screenshots, through `scripts/qa/e2e-artifacts.mjs`, which masks every pairing link, bearer and
credential shape and refuses to upload when one is left (the artifacts are public). A check that
is not yet stable on a runner can be quarantined in `scripts/qa/e2eQuarantine.mjs` with its script,
check, measured cause and the PR or issue that will fix it (an entry without them fails
`scripts/test/e2eQuarantine.test.mjs`). The script still runs, after the others; if every check it
failed is a named one, its row reads `quarantined` and the night stays green, while any other
failure, a crash or a timeout still fails it. A release runs the whole suite twice in a row: 0 fail and 0 timeout, apart from scripts that exit
2 with their reason, and a failure is a product defect to fix or to name in the release notes.

What CI runs: the `ci` workflow, the eight scripts above on every pull request, and the launcher's own
tests inside `npm run check`; the release, always-on and Windows workflows run `package-e2e`,
`systemd-e2e` and `wsl-e2e` when their files change (the first two weekly too); `e2e-nightly.yml`
runs the whole suite, the calm audit and the offline safety suites (Linux and macOS) every night, on
`main`, after a change has landed. So no
check on a pull request runs the rest: run the scripts that walk what you changed
(`grep -l <test id or route> scripts/qa/*`) before you call a change to a page done.

`--focus-pulse` (`OPEN_BOTS_QA_FOCUS_PULSE=1`, read by browser.mjs and cdp.mjs) sends every page a
window `focus` event every 2.5 s. Headless Chrome never fires one, and bot-web re-reads what a page
load failed to read only on focus: a script that fails without the pulse and passes with it failed
on that, not on its own checks. Off by default, so the defect still shows.

`node scripts/qa/walk.mjs steps.json [browser.mjs flags]` runs a browser.mjs steps file on the stack
the environment names, after pairing: `{"goto": "$PAIR"}` becomes a fresh one-time link (never
printed) and `"$WEB/path"` this stack's web address. browser.mjs steps added for it:
`{"network": {"latencyMs": 400}}`, `{"network": {"offline": true}}`, `{"network": "off"}`; a shifted
character (`{"press": "?"}`) is typed with Shift held, as a keyboard does.

### Checks that sometimes fail

Each of these has failed on `main` now and then and passed when run again alone. A row marked
fixed names what was found and changed; the rest are not traced yet. When one fails in your run, run its script alone, one run at a time,
three times on your branch and three times on `main` before you call it a regression or blame the
machine ([rules.md](rules.md) has the rules for comparing a failing browser script). "Guess" below
means read from the code and not yet shown by a run.

| Script | Check | Seen | What is known |
| --- | --- | --- | --- |
| `connect-from-chat-e2e.ts` | the More menu of Connect apps ("no element [data-testid=apps-chip-more]"; "timed out waiting for [data-testid=apps-more-add-url]") | 2 runs on GitHub runners; on one machine 21 of 48 visits once the launcher's 10 s copy of the app list had run out, 0 of 48 before | Fixed in the app: the categories were drawn before any app was known, taken away when the first of the two lists (4 apps) came, and drawn again with the second (9). They wait for both now: 48 of 48. |
| `phone-loop-e2e.ts` | "Settings lists the device as This device"; "a reminder: the fixed words with since when…" | 2 of 5 runs alone on `main`; every run that crossed midnight | Fixed in the script: it reads the push list's own rows (`[data-testid=device-list] [data-testid=device-row]`) and waits up to 10 s for "This device", and the reminder pattern allows "yesterday, " (bot-kit `sinceText` says "yesterday, 9:14 PM"). Not seen since. |
| `phone-loop-e2e.ts` | "the launcher stopped: the saved app opens and says who is waiting…" | once in a whole-suite run on a GitHub runner (`waiting: false`); not in the next two | The banner reads the service worker's note of the notification click once, when the chat mounts (`useWaitingName`, `lib/reach.ts` `readLastOpen`: 10 minutes at most, and the note's path must match). Not traced: the check now records the note (present, path, age) when the banner names nobody. |
| `phone-loop-e2e.ts` | "no page errors (but the restarting server's CORS-less 503)", on a `GET /v1/stream` of the launcher's after its restart | 1 of 6 here (once in a whole-suite run, 0 of 5 alone or in a one-script suite); 0 of 80 on runners | Not traced: Chrome's reason was cut off (300 characters kept, and the address alone is longer). Chrome prints a CORS line only for an answer it read without the header, never for a connection refused or closed. In 24 stops and starts with four clients asking all through, about 49,600 answers all had the header. A failure now prints the reason, the status and headers Chrome read (the preflight's too) and the launcher's log. What a person sees while it lasts (refusals forced): no error, "Connect this browser to your computer" as the next setup step, and what the launcher keeps is missing (OpenBot's first messages); the stream comes back by itself, 3 s after the refusals ended, with no reload. |
| `chat-claude-fixes-e2e.ts` | "…it reads 'Not answered'" (only the earlier Stop's "Stopped before you answered" is there) | about 4 of 30 runs alone on one machine; 5 of 5 on `main` under load | Fixed. The data was right; one render was missing. The typing hold (`features/chat/typingHold.ts`) woke itself with one `setTimeout` keyed on its release time, and a timer can fire a moment early: that render still held, worked out the same time and armed nothing, so a finished reply kept its working line until any other render (27 to 30 s). The self-answer hold (`selfAnsweredHold.ts`) had the same flaw. Both now wake through `useWakeAt` (`lib/wakeAt.ts`), which arms again until the time has passed; `typingHold.test.tsx` and `selfAnsweredHold.test.tsx` fail with the old wake. After: 20 of 20 runs passed. |
| `chat-polish-e2e.ts` | "the link opens the chat at that reply, rung and marked data-linked" (`inView: false`, with the 2.5 s of samples taken from 50 ms later all in view) | 1 of 40 on runners one at a time (`main`, 2026-12-18) | Fixed in the script. The app marks the linked row the moment it renders and puts it back in view while the chat settles (rows above it measuring, the feed keeping to the bottom), at 300 and 900 ms (`scrollToLinkedMessage`, lib/cards.ts); the script read it once 250 ms after the mark. It now waits, up to 2 s, for the row to come into view first. With the app's scroll to the row taken out, 4 checks fail. A person may see the chat move once in its first 300 ms on a slow load (not measured on a phone). |
| `cold-cache-e2e.ts` | "computer stopped, confirmed a minute ago: the second browser still shows its last chat" (and "computer back…") | 2 of 12 runs on a runner once, then 0 of 24 | Not traced: the second browser's cache database did not exist then (`exists: false`). The check now records what it kept right after the sign-out and when it paints nothing. (The sign-out phase's own failures, 3 of 12 on a runner and later once in 8 whole-suite rounds, were a product gap, fixed: Sign out others read the sessions to end from the page's live list, and said it was done when the server's list had not come within two seconds. It asks the server now, and again after. The held-back list in the script forces that case every run.) |
| `cold-cache-e2e.ts` | "server down: gate's chat paints from the cache" | 1 of 40 on runners; every run with the cache's open answered 0.7 s late | A product fault, fixed. The chat was kept but not painted: a read of the cache gave up after 0.5 s, so that a stuck disk never delays asking the server, and was never tried again. With the computer off nobody else answers, and the page said "Loading the conversation" until a reload. It now gives up only once the server can answer (`environmentCache.ts` `serverReachable`). The script forces it every run ("the cache 1500 ms late"). |
| `cold-cache-e2e.ts` | "a late list: the server's list had not come when Sign out others was pressed (the case this forces)" with `asked` 0 | 1 of 40 on runners; every run with the page's socket opened 2.5 s late | Fixed in the script: the button can be on the page before the page has a connection to ask for the list on. It waits until the list has been asked for. |
| `computer-e2e.ts` | "panel: Take over in the tab hands the browser to the owner" (controller `agent`, and four checks after it) | one script at a time: alone at load 20 to 50, 7 of 8 on one tree and 8 of 8 on `main`; under 56 busy loops (load 57 to 89) 3 of 4 on `main`, 2 of 4 on another tree | Fixed in the script. The panel's Take over is disabled until its stream is connected (`ComputerTab.tsx`), the script clicked it with `el.click()` (nothing happens on a disabled button), and under load the panel still said "Connecting…" then. The script now waits for it to be pressable, as its own check ("panel: Take over can be pressed once the stream is connected"), and prints how long that took after the first frame; with that wait, 4 of 4 at the same load. Every other click in it on a control that can be disabled waits the same way. |
| `computer-e2e.ts` | "panel: Give back in the tab hands it back to the Bot" | about 1 in 6 runs before a fix; once in a whole-suite run on a runner (the server said "agent", the tab did not follow in 15 s); then 0 of 40 on runners (repeat, two lanes) and 0 of 6 here at load 48 to 102 | One cause was found and fixed: a frame reply that left before Give back could put "you" back as the controller (`launcherComputer.test.ts` "a frame from before a Give back never puts control back to you"). A second race, found by reading and fixed: a Give back pressed before the panel's stream connected goes straight to the launcher, and the stream's first poll, read before the release landed, said "you" with no newer frame to follow (`postComputerInput` counts both; "a Give back sent outside the stream never lets a poll from before it put control back to you"). Whether that was the runner's sighting is not shown: it never came back. The check prints the server's and the tab's view when it fails. |
| `handoffs-e2e.ts` | none: every check passed, then `ENOTEMPTY` removing its state folder | once in a whole-suite run on a runner | Fixed in the launcher. With push on, the notifier revokes its server session as OpenBots stops, a run of the server's CLI that outlived `openbots stop` (orphaned, in the supervisor's process group) and wrote the server's database for about 0.3 s, recreating `t3home/userdata` under a folder being removed: 40 of 40 runner runs had it running at stop's return, 1 of 40 recreated the folder afterwards. `stop` now waits for the supervisor's whole process group (bounded, says what is left) and the supervisor waits for the revoke (`cli.test.mjs` "returns once that child is gone…", `notify.test.mjs` "stop() resolves only once its session's revoke has finished"). Every script removes its scratch with `removeState`, and the suite names what one leaves ("scratch left"). |
| `connectors-e2e.ts` | "ask/allow rules and the pin are gone"; "ask rules installed for non-read tools…", "connectors pinned by serverCommand" and the send after them | once in a whole-suite run here; 3 of 90 runs on `main` six at a time (load 3 to 22), two of them right after the grant | Fixed in the launcher. The script runs its own control API beside the launcher it started, so two processes write the Bots' settings; an ensure that read before the other's change and wrote after its ensure put the old answer back (a Bot's rules after a revoke, or no ask rule and no pin after a grant: the adapter then refused the send). The CLI's `executor setup`, `off` and `start` are such a second writer on a real install. Every ensure now holds `control/bots-settings.lock` (`botsSettings.mjs`, `test/botsSettingsWriters.test.mjs`): 0 of 90 after. |
| `fallback-e2e.ts` | "race: while the switch was due, the card offered no Try again" | 1 of 3 runs alone on `main` | Fixed. Measured per frame: T3's error item lands one render before the run's own status, so for 1 or 2 frames the card offered Try again (15 of 20 rounds on the old code, 0 of 20 after). bot-kit `fallbackAnswering` now reads a live run whose last item is a failed error as ended (docs/design/fallback.md); `fallbackFeed.test.ts` "offers no Try again in the beat between the error landing and its run ending" fails on the old code. The check now also reads every frame: 0 frames with Try again in 120 races on `main`, and with that line taken out it fails 3 of 3 runs where the old once-a-turn look saw nothing. |
| `fallback-e2e.ts` | all four "race: …" checks, after "a restart in the middle" passed | Every run in a git worktree whose fake agent is newer than the main checkout's | Not OpenBots: a dev launcher in a worktree runs the main checkout's fake agent (`cli/devFakeAgent.mjs`), and the script's restart puts that one in. Run it in a clone of its own, or bring the main checkout up to date. |
| `fallback-e2e.ts` | "race: the chat said which model it was asking" | 2 of 42 runs (0 of 29 before the Try again fix) | Fixed in the script. The line was always there (2.1 to 5.3 s in 80 races; 117 ms at the shortest when the send comes just before the launcher's 5 s look, then the note naming the same backup in the same frame). The loop looked at the page once a turn, and a turn mints a token and opens a session: one look per race, about 140 ms after the line came, and under load one came 26 ms before it. It now reads every frame from before the send. |
| `shell-truth-e2e.ts` | "Q-11 a chat that does not exist says so within 3 s" | once on a GitHub runner (3364 ms, two lanes, load 6); 0 of 80 here before the fix and 0 of 80 after (20 runs at each of CPU throttle 1, 4, 6, and throttle 1 beside 12 niced CPU burners) | Fixed. The words came only after a Suspense retry: the chat pages were `React.lazy`, which suspends on its first render even when the router has already loaded the chunk, so the page arrived after the shell's commit, and each retry render was thrown away while the roster previews' reads kept updating (at throttle 6, renders from 2.5 s, first commit 3.5 s, the pane blank meanwhile). `features/chat/chunk.tsx` draws a page whose chunk is in during the shell's own commit (`chunk.render.test.tsx` fails with plain `lazy`). At throttle 6, the time from the first archive answer to the words went from 459 to 89 ms (p50), and from navigation to the words from 3358 to 3059 ms (p50; max 3589 to 3298). The check's clock still starts at the page's load event and now stops when the words are on the page (an observer), not after its 150 ms poll and two more browser round trips (50 to 300 ms). |
| `shell-truth-e2e.ts` | "Q-11 a chat that does not exist says so within 3 s" (again: 3036 to 3116 ms) | on runners, one script at a time, 48 runs each: 1 on the tree before #425, 6 with it, 2 on a later `main`; 7 of 125 more with traces; 0 of 80 here | Fixed. The time is bimodal: under 0.26 s, or 3.03 to 3.12 s after the load with no main-thread work at all. In the slow runs the page asked for the shell only after about 2.9 s of silence: the client runtime reads the cached shell before it asks the server, and the browser cache's IndexedDB open never answered (the page before, kept in the back/forward cache, had left its own open pending, and opens of one database are served in a queue), so the read waited out its 3 s. A load of the cache now gives up at 0.5 s (`cacheDatabase.ts` `loadMs`; `environmentCache.test.ts` fails with 3053 ms without it). After: 0 of 100 on runners over 3 s, the two stuck opens at 538 and 591 ms. Not a runner near its bound: the bound stays. Traced since (`cache-bfcache-e2e.ts`): the open that never answers is a page kept in the back/forward cache with its own open of a new profile's database outstanding (the pairing page, left at once): Chrome keeps that frozen page's upgrade, begun or about to be, and serves every later open behind it. Fixed at the cause in `cacheDatabase.ts` (the open is asked under a Web Lock, kept until the browser answers it, so the next page's wait for the lock evicts the frozen page; a page put away aborts its upgrade and closes its connection). The 0.5 s bound stays as a bound. |
| `sharing-e2e.ts` | "a: export says the knowledge file is included, and carries it" | once in four runs; 3 of 3 alone, both before and after the changes that run had | Not known. |
| `settings-modal-e2e.ts` | "1440: every row in sections.ts is on its page" (`notifications#check-ins` missing, the page still saying "Checking…" under Push) | once in a whole-suite run on a GitHub runner (shard 2, the script 326 s); 1 of 1 here on the old script with the launcher's answers held 8 s for that row (CDP `Fetch`) | Fixed in the script. The Quiet hours group (its Morning brief and Check-ins rows) is drawn only once the launcher answered the push settings and the brief (`PushSettings.tsx`, `ProactiveSettings.tsx`), and the launcher's stream sends its first snapshot once every topic the page watches has answered. The script gave each row 6 s from the page load. It now waits up to 30 s for the page's own loading rows (`push-loading`, `brief-loading`) to go, then 6 s for the row, and its detail says which (`loaded`). Same hold after: 1 of 1 passes; with the `push-loading` id taken out, the old failure again. A person sees "Checking…" under Push until the answer comes, never for good; a search result's row was lit only if it was drawn within 2 s then (`reveal.ts`; now whenever it is drawn, `settings-links-e2e.ts`). |
| `feed-window-e2e.ts` | "open (first load)" (both its checks: the chat opened at the top of the loaded rows, gap 65,076 px) | 4 of 4 runs (on `main` and two branches of it) at load 37 to 104; 0 of 6 at load 3 to 12 on a later tree and 0 of 6 on a later `main`; with the page's CPU slowed 8 times, 4 of 4 on the old script | Fixed in the script. The seeded chat's turns all came after the server's first read mark, so until a page marks it read it opens at its "New" line (designed). The script relied on the page the pairing link lands on (it shows this chat) marking it read within a fixed 1.5 s; on a slow page it had not, and the first load opened at the line. It now waits until the server's read mark reaches the chat's newest message, as its own check ("open setup: the chat is read on the server before it opens"; 35 to 58 ms at low load, 2 to 4 s with the CPU slowed 8 times). After: 3 of 3 with the CPU slowed 8 times, 6 of 6 at load 3 to 13. |
| `claude-stale-session-e2e.ts` | "1: the first turn fails before Claude starts" ("The provider event stream closed unexpectedly") | 3 of 20 on runners on `main` | Fixed in the script. It gave the Bots a PATH of its own, and the launcher's look put its own back while the turn ran, which ends the turn. Sent 0.3 to 0.8 s before that look: 5 of 6 cut; after, 0 of 18 turns (6 runs, each turn sent just before a look). |
| `readme-shots.ts` | "timed out waiting for [data-testid=handoff-card] [data-action=send]" (a Bot was made on the fake agent) | a Bot on the fake agent in 5 of 14 runs that stop once the six Bots are made, load 20 to 30 | Fixed in the script. It gave the Bots a PATH of its own, and its launcher read the owner's Claude Code settings, so a look rewrote claude-bots once in every run. It uses the launcher's PATH, points `OPEN_BOTS_CLAUDE_SETTINGS` at no file, waits for the launcher's first look, and stops at once if any Bot is on another provider. After: 0 of 14, no rewrite. |
| `feed-window-e2e.ts` | "memory: ran to the end" and then "stream: ran to the end" ("no frame for 10 s", "no answer within 60000 ms") | on runners with two lanes: 11 of 24 on `main` 0ddd41d30 | Traced: the page waits inside Chrome for good ("A page that waits for Chrome" above). The script's own loop, a `scrollTop` write in every frame, brought it on; it scrolls with real wheel input now. |
| `feed-window-e2e.ts` | "five round trips: DOM nodes flat (end within 10% of start)" (841 to 928 nodes, limit 925) | once in a whole-suite run here; `main` passed at 844 to 926, by 2 | Fixed in the script. The step on the first trip is the feed's window: where a trip ends it reaches anywhere from 1.5 to 3 screens past the view, a few filled rows more or less (6 to 142 nodes each), and each later trip ends as the first did. The page's nodes besides the rows moved by 0 to 2. The checks now hold those to 6, after the first trip and trip after trip, and the filled rows to the window's own reach and to their own size |
| `files-e2e.ts`, `side-chats-e2e.ts`, `routine-calendar-e2e.ts` and seven more | a day's name ("Today", "Missed 11:50 PM") or a day's count | every run whose stretch crossed midnight | Fixed in the scripts: `pastMidnight` (`scripts/qa/midnight.mjs`) before the stretch, or the file's time set by the script. To see midnight at once, run a script with `TZ` set to the zone whose midnight is next: `TZ=Etc/GMT+2` at 01:59 UTC |
| `sign-in-state-e2e.ts` | "the computer's browser is never asked about a code no screen shows" | 2 of 5 runs at load 8 to 100 | Fixed in the script. It held the launcher's answer 2.5 s while it made the link; when the link took longer, the code was on screen and the computer rightly asked. That page now never gets the answer, and each pairing must be the case it stands for. |
| `settled-chats-e2e.ts` | "(d) the newest side chat opens by its URL with its message" (a title, no message) | once at load 29 to 103; every run with the page's CPU slowed 20 times | Fixed in the script: it read at the title, drawn while the page still says "Loading the conversation". It waits for the title and a message. After: 3 of 3 slowed 20 times. |
| `upload-restart-e2e.ts` | "the composer holds the words and both files" (no words) | once at load 29 to 103; every run with the server's answers held 6 s | Fixed in the script: it wrote as soon as the message box was there, still shut ("Loading…"). It waits until the box is open; so do chat-feel, settings-modal and frame-budget. |
| `unread-line-e2e.ts` | "1440 light: looked at, nothing new: no line" (`{"rows":18}`: the line was there) | 4 of 4 runs (one on `main`) at load 35 to 104; 0 of 6 at load 3 to 22 on a later tree and 0 of 6 on a later `main`; with the page's CPU slowed 8 times, 3 of 3 on the old script, always the first shape only | Fixed in the script, the same race as feed-window's first load: the first shape opened the chat before the landing page had marked it read, and the history turns were new since the server's first read mark. Each shape now waits until the server's read mark reaches the chat's newest message ("… setup: the chat is read on the server before it opens"). After: 3 of 3 with the CPU slowed 8 times, 6 of 6 at load 1 to 13. |
| launcher `test/computer-host.test.mjs` | "stops an idle browser, and keeps it while the owner holds it" | 1 of 6 whole launcher runs at load 93 to 108; 1 of 20 at load 28 to 34 (a niced bot-kit loop beside it) | Fixed. Two fixed times raced the 40 ms idle timer: `running` read right after the call (the browser had already stopped by itself), and a 150 ms sleep before expecting the stop done, which awaits the cookies, the browser's close and the proxy's before it gives the run lock back. It now checks the call opened the browser and waits for the stop, failing by name at 10 s. |
| launcher `test/logRotate.test.mjs` | the stress test of what a rotation loses while a writer appends | 1 of 7 whole launcher runs at load 12 to 15 (98 of 120,000 lines lost, the bound was 60) | Fixed in the test. Copy-truncate loses what lands between the last read that finds nothing more and the truncate; a rotation paused inside the truncate call lets a writer's whole batch (50 lines here) land and be cut, so the count grew with the host's load. The test now times each line's write and each rotation's gap on the clock every process shares and fails on any lost line written outside its gap, or on the thread given back inside one. Rotation is unchanged. After: 20 of 20 whole launcher runs at load 14 to 19, 0 to 101 lines lost a run, all inside the gap (the old bound would have failed 4). |
| launcher `test/sidecar.test.mjs` | "the sidecar rotates its log" | once on a GitHub runner (`executor.log` and `.log.2`, no `.1`); 1 in 40 runs at load 36 | Fixed in the test. A rotation renames `.1` to `.2` and then copies the live log to `.1`; the test listed the folder while the sidecar rotated every 100 ms, so a listing could land between the two steps. Nothing that shows logs reads the copies, so the rotation is unchanged: every listing taken while it rotates must hold the live log and at most two copies, and once the sidecar has stopped all three must be there, 0600. After: 40 of 40 at load 41. |
| launcher suite, mostly at load over 90 | control-api "never loses an entry when pair and forget-origin write at once (lock)" (a 10 s lock timeout, 13 writers at once); host "a phone's read … swaps a folder for a link" and "never reads, stats or lists what the link points at"; "GET /v1/stream … within a second" | 2, 1, 1 and 1 of 6 whole launcher runs at load 86 to 118; 0 in 20 runs at load 10 to 42. The lock one again in 1 of 2 whole runs of one merged tree (2026-12-23) at load about 30, beside a second whole launcher run and a typecheck; then 0 of 6 alone and 0 of 36 with six copies side by side (load 22 to 29) | Not changed. The lock one times out waiting, it never loses an entry; its cause is not known, and high load is not needed for it. Retry such a failure at a lower load before you chase it. |
| launcher `test/processGroup.test.mjs` | "finds a real group's member" (one pid too many in the group) | 1 of 2 whole launcher runs on one branch at load up to 75, beside every other suite; 0 of 6 alone at load 23 | Cause not known. The branch touches neither the module nor its test. |
| launcher suite | any file whose test leaves a process running at exit | — | `test/standInPath.mjs` waits up to 2 s for a process that still carries the file's scratch HOME, then fails the file naming its pid and command (it found `runtime.test.mjs`'s leftover `sleep 30`, fixed). A stand-in install's start never turns apps on (`plantStandInServer` writes the apps-off record): before, each start downloaded and ran Executor, whose detached sidecar wrote into the scratch folder after the tests (ENOTEMPTY at exit on a runner). |
| `verify-computer-offline.mjs` | both "(h-late)" Codex checks (T3's session restart; a new chat) | 1 of 12 runs on one machine; 0 of 20 on `main` and 0 of 21 with the fix, one at a time | Fixed. Codex's file-system helper could not set up its bwrap on thread/resume ("Can't bind mount / on /", [FOUNDATION §5a](../build/FOUNDATION.md)): a root service on that machine mounts a folder under `/tmp` unbindable for about 0.2 s, a few times in a row, about every 30 minutes, and a bwrap set up in that window fails. The suite now tries a Codex request that failed that way again after 1 s, then 3 s (`retryBwrapMount`); in one of the 21 runs a thread start hit it and passed on its retry. |
| `lifecycle-cleanup-e2e.ts` | "RC-09: Delete went through (its Deleted toast)" (`false`), with the Bot's folder gone and every check after it passing | once in a nightly on a GitHub runner; main's script, one at a time on runners: 2 of 40 failed the same way (`false`); here: 10 of 10 passed (load 4 to 55) | Fixed in the script. After Delete the page is on Home ("/") for a few ms (11 to 28 ms in 12 runs here) before Home opens the next Bot (`features/home/HomePage.tsx`, by design), shorter than the 150 ms poll that waited for "/": on a fast page the poll never saw it, ran out its 25 s while the toast (shown about 0.7 s after the press, 8 s on screen) came and went, and the toast wait then found none. The page now records every address and every toast from the press on (printed as "RC-09 after the press"), the checks read that record, Delete is pressed only once it is enabled, and a new check says the page never went back to the deleted Bot. With its first poll held 200 ms, main's script fails exactly so and the new one passes. After: 0 of 40 on runners; 10 of 10 here here. |
| `runtime-fixes-e2e.ts`, `rules-e2e.ts` | runtime-fixes "B2: the side chat's turn completed (stub reply)" (the run `failed` 0.23 s after it started); rules "…: the first card arrives" (`no card`: the turn failed at once, "The provider could not start this turn", no request to the model) and the checks after it | B2 once in a nightly on a GitHub runner, then 0 of 104 one at a time on runners; rules once in a nightly, then 3 of 44 (one first turn that could not start; two of a third race, below; one of the answerer's race, below); here 0 of 40 B2 (Claude 2.1.345 and 2.1.348, load 2 to 72) and 1 of 20 rules (pinned to 4 cores: the answerer's race) | Fixed in both scripts. Every 30 s (and 5 s after it starts) the launcher's provider pickup (`apps/openbots/src/control/providerPickup.mjs`) rewrites the Bots' instance in the server when its environment is not the launcher's, and the server ends every turn of that instance under way: an upsert, even an unchanged one, 0 to 1000 ms after a send failed that turn every time here (5 of 5, "The provider event stream closed unexpectedly" or "could not start this turn", no request to the model), an upsert of another instance or a refresh did not. Both scripts registered a PATH of their own, and their stack read the owner's Claude Code settings, whose provider variables the pickup added: one rewrite a few seconds in (measured 0.86 s before rules' first turn here), which cut off whatever turn was starting on a runner. Now the stack never reads the owner's settings (`OPEN_BOTS_CLAUDE_SETTINGS` at a file that is not there), the instance keeps the launcher's PATH (refused unless its `claude` is the native binary), and "setup: the launcher's provider pickup never rewrote the instance under the turns" fails by name, with the entries it changed. A turn with no card or reply prints its run record, its error, the stub's requests, the transcript's end and the server's warnings. After: runtime-fixes 48 of 48 and rules 48 of 48 on runners one at a time; here 10 of 10 each pinned to 4 cores. |
| `rules-e2e.ts` | "search: T3 shows it like a fetch (its prompt and pattern are the URL-shaped query)" (`prompt: null`, the item already holding the query) | 2 of 24 on runners one at a time; 0 here | Fixed in the script. The WebSearch card can be in the chat before the server has filled in its prompt, and the script read it in that moment. It now reads the card again until it has its prompt (up to 10 s; the check is unchanged) and prints how long that took (0 ms in 10 runs here). After: 24 of 24 on runners (and 24 of 24 on a tree without this change). |
| `rules-e2e.ts` | "restart: the launcher offers \"Allow next time\" for it" (`reason: not a chat of this Bot`) and the three checks after it | 1 of 24 on runners one at a time; 1 of 10 here with the script pinned to 4 cores (0 of 10 unpinned) | Fixed in the launcher. Just after the restart the rules answerer counted itself connected when the server's stream opened, before its first snapshot had told it the chats (`control/rulesAnswerer.mjs`), so a card checked in that moment was refused as not this Bot's, a 404 nobody retries, and its offer was lost. Until the first snapshot it now answers "not connected to the server yet" (503, which the script and the app retry); `rulesAnswerer.test.mjs` "says it is not connected yet, never that a card's chat is not this Bot's" fails without it. After: 24 of 24 on runners (24 of 24 also on a tree without it: 1 in 24 is too rare to show the change on runners); 10 of 10 here pinned to 4 cores. |
| `verify-bots-offline.mjs` on a GitHub runner | "(k) a Bot shell's $HOME and $TMPDIR are its own…" and "(p) control: on the server's PATH Claude runs that git at session start" | 6 of 6 runner jobs on one `main` (2026-12-16) and 0 of 6 on the merged tree run beside it | Fixed (#320, which that `main` did not have yet): git 2.56 on the runner refuses the `/dev/null` the sandbox put at a Bot folder's missing `.git` ("not a regular file"), so every git command in the folder failed ((k)); an empty `.git` stand-in replaced it, and the (p) control's planted folders are real repositories on Linux too. Green on every runner job since. |
| `verify-codex-bots-offline.mjs` on a GitHub runner | "i1 control: without project_root_markers = [] a .git above the Bot folders becomes the project root…" | 1 of 6 runner jobs on one merged tree (2026-12-16); 5 first-session misses in 20 on `main` and 1 in 20 on the merged tree | Fixed (#333). Codex 0.166 probes each ancestor's `.git` in a sandboxed helper and takes a failed probe as "no .git", silently, so a first session can miss the root it is meant to find. The control may run up to 8 sessions until it sees what it claims can happen (a control of "X can happen" may retry; a check of "X never happens" may not). |
| `connect-from-chat-e2e.ts` | "no element [data-testid=apps-chip-more]" (waited for, found, and gone at the click on the next line) | 1 failure in 1 whole-suite nightly on runners, which runs two lanes on each; 0 of 40 on one branch and 0 of 40 on `main`, one lane each | Cause not found. |
| `apps-v2-e2e.ts` | "url: an app with no sign-in is added" (timed out waiting for `app-added`), "key: a refused key in plain words" (timed out waiting for `key-form-error`) and "first run: the card of starter jobs" (with the four first-run shots) | on runners one at a time: `app-added` 2 of 40 on `main` 034a2c4c, 0 of 80 on `main` 5d747556, 2 of 40 with the launcher's first look fixed (two runs in a row on one runner), then 0 of 80 (40 before and 40 after the card fix); the key form 1 of 40 on `main` e996c74a; the first-run card 1 of 80, 1 of 40, then 0 of 40 with the fix; here 0 of 7 | The card: fixed in the script. The offer to make OpenBot lives in the page that paired, and the script slept 1.5 s and navigated away; on a runner the page's `POST /v1/bots/openbot/folder` was still unanswered when it left (measured), so the create was cut and no later page makes OpenBot by itself (the same five failures come here every time with no wait). The script now waits for OpenBot's stored state, the create's last step, and fails by name ("first run: the landing made OpenBot"). An earlier reading, "the launcher never answered the folder create", came from `cdp.mjs`'s list of open requests, which kept the requests of documents the page had left; it now lists only the current document's. A person who reloads in the first seconds after pairing lands on Home's "No Bots yet" with one "Start with OpenBot". `app-added` and the key form: fixed in the script. After the viewport goes back from 390 to 1440, a press could get its mousedown on the button and its mouseup and click on `main-pane` at the same point, so nothing was submitted. A runner's log showed no request after the press, the form open and the launcher answering in 5 ms. Here, with full Chromium on 2 cores, 3 of 300 presses landed that way; on the page's own frames the button's box and what is under its middle never changed in 300 switches, so why is not known. `press` now waits until the button's box is the same on two animation frames (0 of 300 since), and fails by name when its click does not reach the element, saying where the down, the up and the click landed, instead of the next 20 s wait. |
| `rooms-e2e.ts` | the script itself: `ENOTEMPTY` removing its state folder after every check passed; "5: the member's card is pushed (needs-you)" | `ENOTEMPTY` 4 of 40 on runners one at a time on `main` e996c74a, 0 of 40 on cb9c3a6c; the card once in a whole-suite runner run, 0 of 80 one at a time | Fixed: `openbots stop` returned while the notifier's session revoke still wrote the server's database (#432 waits for it) and the script removed its folder with a plain `rmSync` (#433 `removeState`). The card: not traced. |
| `tasks-e2e.ts` | "lost press: Allow once on a row, the page gone at once, reopened…" and "…3 s later, in Ben's side chat" | once in a whole-suite runner run; 0 of 40 on runners one at a time (`main` e996c74a); 5 of 5 here with the tap moved to right after Ana's row left | Fixed (the script). Ben's row moves up as Ana's leaves, and a tap within `ACT_SETTLE_MS` (400 ms) of a row moving does nothing by design (`keys.ts` `mayAct`; `TasksPage.tsx` returns at `settled` before it marks the row busy or remembers a press). The script tapped a fixed 900 ms after Ana's Allow; it now waits until no row is leaving, then 900 ms, and checks the press was remembered. |
| `verify-rooms-offline.mjs` on a GitHub runner | "c-bare" (`bwrap: Can't bind mount / on /`) | 1 of 36 checks in one runner job on one merged tree; 6 of 6 one at a time there and on `main` | Fixed (#445): bwrap's mount failure ([FOUNDATION §5a](../build/FOUNDATION.md)) is tried again from the bots suite's helper (`scripts/lib/bwrapRetry.mjs`), and a refusal check never passes on a shell that never started. |
| `pickup-hold-e2e.ts` | "hold: the launcher held the update while the reply ran" (no "holding" line; the update written once, after the reply, with the variable) | on runners one at a time: 10 of 40 on `main` e46ad33b and 28 of 40 on a tree that did not touch it; a run of about 97 s failed half to three quarters of the time, one of about 130 s never | Fixed in the script. In every failure the launcher's FIRST look (it registers the Bots' instance itself) ran through the owner's change, and the tick inside the reply joined that look, so no look ran during the reply to say "holding"; the product wrote nothing during the reply. The script now waits for that first look before its own registration (so the next 30 s look falls inside the 45 s reply), reads every write of the instance from the server's settings file, and reads when the first look after the change ended (`control/owner-provider-env.json`). With the hold taken out of the pickup, 2 checks fail (the reply is ended by the write). |
| `pickup-hold-e2e.ts` | "timed out waiting for [data-testid=readiness-setup-bots]" | 1 of 10 as it was; 10 of 10 with 32 s more before Settings is opened, so that one of the launcher's looks comes first | Fixed in the script. It deleted the Bots' settings and waited for Set up, and a look of the launcher's writes a missing file again by itself. It takes one deny out now, which is left to Set up. A look that read the file just before that edit still writes it again (5 of 5 with the edit put inside a look): the script sees the deny back and takes it out once more. After Set up its reply ends within 10 s, not after a set time: Set up gives such settings a new id, and that waits for a reply for a minute at most. |
| `connect-e2e.mjs` | "the browser got one loopback pairing link on the remote's web port", then "Page.navigate: Invalid parameters" | 10 of 10 with the stand-in browser opener writing its link 0.3 s later | Fixed in the script. `openbots connect` goes on once the opener has started, and the script read the link before the opener had written it. It waits for the whole line now (10 of 10 with the same 0.3 s). |

## Phone loop QA (the installable app and Web Push)

Build bot-web, then
`node scripts/qa/phone-loop-e2e.ts [--t3-port 4841 --control-port 4842 --web-port 5241] [--shots DIR]`
(about 4 minutes): a PRIVATE stack (scratch state, this checkout's launcher and built web app with
the worker on) and a simulated push service on loopback (the dev-only
`OPEN_BOTS_WEBPUSH_TEST_SERVICE`), which verifies each push's VAPID token and decrypts it with the
stub browser's key; the script hands the plaintext to the worker over CDP
(`ServiceWorker.deliverPushMessage`), with reminders at 15 s and 30 s and a 10 s presence idle limit (the dev-only
`OPEN_BOTS_DEV_REMINDER_DELAYS_MS`, `OPEN_BOTS_DEV_PRESENCE_IDLE_MS`). 38 checks: the flag, manifest and precache; This device,
reply ready, the device list and a test; needs-you and reply-ready pushes (vocabulary, headers, no
arguments); the worker's notification and its click landing on the ringed card; the badge; a
card answered elsewhere; phase 2: presence refused without the bearer, without an Origin or from a
foreign one, nothing pushed while the chat is watched with input after the card, a focused idle
tab and a minimised one holding back nothing, needs-you then two reminders and no third while
nobody watches, no reminder once seen (a key pressed on the chat), "Waiting since"; offline and "<Bot> is waiting";
Update ready · Reload; revoke; the kill switch. Headless Chrome denies notifications outright, so it stubs the page's permission, the
PushManager and, inside the running worker, `showNotification` (it records). `scripts/qa/cdp.mjs`
is its DevTools driver (pages, raw CDP, attaching to a worker), for scripts that need more than
browser.mjs's steps. Detach (`Target.detachFromTarget`) every session you opened on a service
worker before anything starts a new worker of that registration (an update, a reload after
`ServiceWorker.stopAllWorkers`): Chrome starts an inspected registration's workers paused until a
debugger runs them, and a navigation then waits on that paused worker for good (fix/sw-reload).
Never point it at a real push service.

## `openbots connect` QA (docs/hld/connect-like-t3.md)

`node scripts/qa/connect-e2e.mjs
[--web-port 5395 --server-port 4995 --control-port 4996] [--connect-file F]` (about a minute, 20
checks; needs the built web app, the cached server and `unshare -Urn`). The remote computer is a
network namespace (`unshare -Urn`, its own loopback, no network: nothing in it can reach the
user's servers) running a throwaway install of this checkout's launcher; `ssh` is
`scripts/qa/fake-ssh.mjs` on PATH (commands through `nsenter`, real local forwards into the
namespace over a unix socket) and `xdg-open` a stand-in that hands the link to headless Chrome.
It checks the busy-port refusal, pair-through, a dropped tunnel coming back, Ctrl-C, no secret in
any output or ssh argv, and the one-file build (`.cache/pack/openbots-connect.mjs`, written by
`npm run pack` from `scripts/lib/connectEntry.mjs`) with `--remote-home`. `connect` itself
(`src/connect.mjs`) runs before the launcher reads any layout and may import only Node's
built-ins and built-in-only modules (`browser.mjs`, `wsl.mjs`, `paths.mjs`): package-e2e checks the one file.

## Windows through WSL 2

`node scripts/qa/wsl-e2e.mjs --tarball T [--ports a,b,c] [--release-port N] [--shot FILE]` runs inside WSL 2 (the `windows-wsl` workflow runs it on GitHub's Windows runner, in an Ubuntu 24.04 distribution, through `scripts/qa/wsl-ci.sh`). It checks what `src/wsl.mjs` finds there and the Windows program a pairing link would open in. It runs `install.sh` from the tarball against a local copy of the release site and gets a fake-agent turn inside WSL. Then `powershell.exe` fetches the web app (200) and the launcher's `/v1/health` (401: its token is still asked for) at 127.0.0.1 from the Windows side, `openbots tools install` fetches a Bot's browser and lists the libraries it lacks, and with `--shot` Windows' headless Edge renders the web app. `--not-wsl-ok` runs the install and the turn on plain Linux, to try the script itself. The WSL code paths without a Windows machine: `apps/openbots/test/wsl.test.mjs`, every input injected.

## The installer and `openbots update`

`node scripts/qa/package-e2e.mjs --only installer,update [--release-port 4963] [--node-cache DIR]`
runs `install.sh` and `openbots update` for real against a copy of the GitHub release site:
`scripts/qa/release-server.mjs` serves the packed tarball as release `v<version>` with its
`SHA256SUMS`, GitHub's release list (newest first, a draft on top that must never be picked) and
`releases/latest` (empty: no stable release yet) on 127.0.0.1, read from disk on every request and
logged to `requests.log`, so the stage changes what is published by writing files and checks what
was downloaded. `OPEN_BOTS_RELEASE_TEST_BASE_URL` points both at it. Each run gets a throwaway
`HOME` (the default `~/.openbots` and `~/.local/bin` inside it), the run's private ports and the
blocked network of the other stages; everything after `--` reaches `openbots setup`
(`--no-service --url none --no-apps --server-archive F`; every setup this script runs passes `--no-service`, so a run never installs a service or a crontab line on the machine it runs on). It checks: a non-loopback override is
refused; `--dry-run` writes nothing; a tarball that fails `SHA256SUMS` installs nothing and leaves
no staging; the first run ends set up and running and the installed server answers a fake-agent
turn (this checkout's agent, registered like `smoke-fake.mjs --worktree-agent` with
`OPEN_BOTS_DEV_DIR=<state>`, `OPEN_BOTS_SERVER_HOME=<state>/t3`); a second run downloads no
package and changes nothing; `openbots update` with nothing newer says so in one line, refuses a
bad `SHA256SUMS` (`HASH_MISMATCH`), moves to `<v>-qa.1` and `openbots update <v>` goes back, each
naming both versions; then with no `node` on `PATH` the installer refuses a tampered Node, installs
the pinned one from the mirror under `<state>/node-runtime/`, sets up and runs on it, and
`openbots uninstall` removes it. The Node tarball comes from `--node-cache` (default `<download
cache>/node-runtime`), downloaded once and checked against the sha256 `install.sh` pins when it
is missing. The desktop-app mode (`--app`) is not covered here.

## Always on against a real systemd (CI runners only)

`node scripts/qa/systemd-e2e.mjs --on-a-throwaway-runner --tarball openbots-<version>.tgz [--artifacts-dir DIR]`
runs only on a GitHub runner: it refuses without `GITHUB_ACTIONS=true` and the flag, because it
makes a user and restarts that user's service manager. Never run it on a computer you use.
`.github/workflows/always-on.yml` runs it on a pull request that touches the service's files,
weekly and by hand, after `npm run setup` and `npm run pack -- --build` (about 4½ minutes for the
script, 6 for the job).

It makes a fresh user (`sudo useradd -m`, whose home is the scratch home) and turns lingering on.
Every OpenBots command then runs as that user in a clean environment (`sudo -u … env -i`, so no
`CI` and setup's default sees a real install). Its own systemd user manager reads its
`~/.config/systemd/user`. It installs the way a person does: `install.sh` against
`release-server.mjs`, without `--no-service`. A stand-in `claude` is first on `PATH`.

It checks:
- the unit is written, enabled and active;
- it answers on 127.0.0.1, and every socket the user listens on is loopback (`ss -e`, by uid);
- killed by PID, it comes back under the unit: setup's own supervisor, the unit's supervisor, then
  the unit's `openbots run`;
- `openbots stop` says it stopped it, and 20 s later nothing runs or listens while it stays enabled;
- `systemctl stop` then `start` of `user@<uid>.service` (the nearest thing to a reboot a runner
  has) brings it back with no command of ours;
- `openbots uninstall --yes` leaves no unit file, link, enabled or loaded unit, process, listener
  or crontab line, and a second cold start of the manager starts nothing.

The transcript, the unit, the journals and the logs are the run's `systemd-e2e` artifact.

Not shown: a real reboot (boot, logind starting the lingering manager); a desktop login session
rather than lingering; distributions other than the runner's Ubuntu with systemd 255.

## A newcomer's first run, measured

`node scripts/qa/first-run-journey.mjs --tarball T --out DIR --ports S,W,C --executor-port N --stub-port N [--scenario healthy|no-cli|busy-port|no-tools|ssh] [--seed-cache] [--rerun] [--installer --release-port N] [--service-default] [--sealed] [--whole [--stopped-for S] | --phone]`
types the README's install command into a real pseudo-terminal in a throwaway `HOME` (so the
launcher sees a person), answers any `[Y/n]` with Enter, then opens the link setup produced in
headless Chrome and does what a person would until the first reply. It writes `transcript.txt`,
`transcript-timed.txt` (every line with its second), `summary.json` (commands, questions, lines,
words, seconds, bytes that landed in the download cache, how it ended, each screen and the seconds
to the first reply) and `screens/` at 1440 and 390 wide, light and dark. Run it on two tarballs to
compare a change the same way on the same machine.

- Claude Code is this machine's native binary pointed at a local stub model
  (`OPEN_BOTS_PROVIDER_ENV`), so a reply costs nothing and no model is called.
- `crontab`, `sudo`, `systemctl`, `loginctl`, `launchctl` and `xdg-open` are stand-ins first on `PATH`: no
  service, package or browser of the machine is touched, and "opened in the browser" is observed.
- Setup leaves the always-on service off here by its own rule (a `HOME` that isn't the login
  user's; `defaultServiceRefusal` in `apps/openbots/src/service.mjs`: also a dev stack, a checkout,
  `CI`, an `OPEN_BOTS_HOME` other than `~/.openbots`). A run that brings stand-ins for every service
  manager may set `OPEN_BOTS_SERVICE_DEFAULT=on` to see the default install; never without them.
  `--service-default` is that run: `scripts/qa/fake-systemctl.mjs` stands in for `systemctl --user`
  (it records every call in `<scratch>/manager/calls.log`, runs the unit's `ExecStart` on `start`
  and ends that one process on `stop`, and never restarts a unit that exits), with stand-ins for
  `loginctl`, `launchctl`, `crontab` and `sudo`. It fails unless, on the packaged install: the unit
  is written and enabled, setup asked nothing, the Running line ends ", and it starts by itself
  after a restart", the last line is "Next time: openbots open", `openbots stop` exits 0 through
  the manager and OpenBots is still stopped 12 s later with the service still enabled, and no
  `sudo`, `launchctl` or crontab line was used. `summary.json` `service` has each fact.
- `--seed-cache` copies the machine's download cache in, so nothing large downloads. Run `healthy`
  once without it to see the real download.
- On a setup screen it stops and records the one button the screen offers. It never presses a
  button that installs a program or signs in (`scripts/qa/connect-claude-e2e.ts` covers that with
  a stand-in CLI and release host).
- A pairing link is a credential: transcripts keep only its address up to `/pair`.
- `--installer --release-port N` types the one-line installer instead
  (`curl -fsSL <site>/install.sh | sh`), against a copy of the release site on 127.0.0.1
  (`release-server.mjs`: the tarball under its version, its `SHA256SUMS`, the release list and
  `install.sh`). `summary.json` then lists what the installer fetched, in order
  (`installerRequests`).
- `--sealed` runs all of it in a network and mount namespace of its own (only loopback, the person's own
  agent files covered; exit 2 where none can be made). Use it on any computer with a real Claude Code.
  It needs `--seed-cache`.
- `--whole` goes on after the first reply, in the same page and terminal: a second Bot by hand,
  `openbots status`, `stop`, `status`, `start` (after `--stopped-for` seconds, 8 by default) and
  `uninstall`. `summary.json` `whole` has each command's seconds and its longest silence with the words
  before it, and each page's words. It fails when the page left open says to set up again after the
  start.
- `--phone` walks the same install on a 390x844 touch screen instead: pairing, the first reply, New
  Bot, its first reply, a file, Settings, Tasks and back. Every press is a real touch where a finger
  would land (`scripts/qa/phoneHand.mjs`), and the keyboard takes its height off the screen while a
  field has the focus. `summary.json` `phone` has each press, each layout shift nobody pressed for,
  and the phone audit of every screen. It fails on a press with too little room, a shift, or an audit
  finding. Chrome has no iOS keyboard, no Safari toolbar and no WebKit: those need a real phone.

## No-terminal QA (connect a browser, remote access without Tailscale, a stopped OpenBots)

Build bot-web, then
`node scripts/qa/no-terminal-e2e.ts [--t3-port 4981 --control-port 4989 --web-port 5381] [--state DIR] [--shots DIR]`
(about 2 minutes, 22 checks). OFFLINE: a private stack, the fake agent and Executor, no Tailscale
(`OPEN_BOTS_TAILSCALE` names a missing file, so no real `tailscale` ever runs), two throwaway
Chromes: the computer's browser paired with a printed link, and a new one. It checks that every
unpaired screen names the same command, that the code stays the same through a reload and a window
made narrow and wide again, that the new browser connects by a code typed on the
computer (a wrong one refused), Settings › Computer's honest remote access row with Tailscale
missing and Add a phone's way there, and a stopped OpenBots: the copyable command, Start in the
app's window (a stand-in for the desktop preload's bridge), and the page reconnecting by itself.

## Signed in or not (qa-fresh Q-06, Q-07)

`node scripts/qa/sign-in-state-e2e.ts [--t3-port 5283 --control-port 5289 --web-port 5294] [--pairings 16] [--hold-ms 2500] [--only links,gone,others,signout] [--shots DIR]`
on the built app and a private stack (fake agent; about 6 minutes for 16 pairings). A computer's
browser stays open on a chat while fresh browsers pair by printed link one after another: cold,
with an unpaired ask still in flight (`--hold-ms`: an init script holds the launcher's answer), or
after showing their code. None is asked to approve itself, the computer's browser is never asked
about a code no screen shows, and no request is left waiting. A browser that asked and closed leaves
the computer's list within 20 s; nobody withdraws a request without its secret and Origin; and
"Sign out others" in a second browser puts "This browser was signed out" over the whole of the first,
open on a chat, within 5 s and with no reload; the two browsers held different launcher keys, and
the first one's key is then refused on every launcher route it tries (from its page and from a
loopback client) while the second's keeps working. Units: launcher `browserRequests.test.mjs` and
`browsers.test.mjs`, bot-web `ConnectBrowser.render.test.tsx`, `SignedOut.render.test.tsx` and
`devices.test.ts`.

## Remote access QA (phone loop phase C, v0.4's one origin)

Build bot-web, then
`node scripts/qa/remote-e2e.ts [--t3-port 4851 --control-port 4852 --web-port 5251 --gate-port 4853 --router-port 4854] [--serve-port 18651 --user-serve-port 18652] [--shots DIR]`
(about 2 minutes, 78 checks: `openbots url` and its coexistence and Funnel refusals, the router's
adversarial paths through Serve, the phone flows on one origin under its CSP, Sign out this phone with
the computer out of reach and then back, `url off` and `stop`
removing the mapping they made, Settings' switch turning it back on through `POST /v1/remote/on`,
`start` bringing it back). OFFLINE: a private stack, a fake
`tailscale` CLI (`scripts/qa/fake-tailscale.mjs`, its state a JSON file; `OPEN_BOTS_TAILSCALE`
points at a wrapper) and a fake Serve in its own process (`scripts/qa/fake-serve.mjs`: a throwaway
CA's certificate for box.tail1234.ts.net on loopback `--serve-port` (18651), a stand-in for the user's own
server's Tailscale HTTPS on `--user-serve-port` (18652) that it never connects to (3773/3774 are never proxied), the
owner's `Tailscale-User-Login`, X-Forwarded-*; `x-e2e-as` / `x-e2e-funnel` stand for another
person's device and a Funnel request); Chrome with `--host-resolver-rules` and
`--ignore-certificate-errors-spki-list`. The self-test's tailnet name resolves and trusts that CA
through the dev-only `OPEN_BOTS_DEV_TAILNET_ADDRESS` / `OPEN_BOTS_DEV_TAILNET_CA`. **Never run
`openbots url` or `remote enable` against the shared dev stack or a real tailnet from an agent**:
it runs `tailscale serve` and changes how the machine is reachable. Router and gate refusals log
as `router: <status> <METHOD> /<two segments>` and `gate: …` in the supervisor log; the e2e
fails on any for a phone flow (the allowlist must cover the client). Remote testids:
`pair-phone-route` (`data-step`), `pair-this-phone`, `pair-phone-code`, `pair-phone-submit`,
`pair-phone-error`, `pair-phone-install-first`, `pair-phone-copy`, `phone-push-opt-in`
(`phone-push-enable`, `phone-push-test`, `phone-push-done`), `remote-first-run`,
`settings-devices`, `remote-status`, `remote-address`, `remote-switch` (`remote-off-confirm`), `add-phone`,
`add-phone-panel`, `add-phone-code`, `add-phone-expires`, `device-row` (`data-current` on this one),
`device-sign-out`(`-confirm`), `devices-sign-out-others`(`-confirm`), `devices-show-all`, `devices-more`,
`devices-message`, `this-phone`,
`phone-sign-out`(`-confirm`), `local-only`, `local-only-page`.

## Remote access, for builders

A phone's launcher credential is a device token
(`readLauncherControl().device`); gate what a phone can't change with `useIsPhoneCredential()`,
`<ComputerOnly>` or `computerOnlyPage(title, Page)` (features/connection/LocalOnly.tsx), and add
every new launcher route to `apps/openbots/src/control/scopes.mjs` (a test fails otherwise; a
route without a scope is refused). A phone's server session has `orchestration:read` and
`orchestration:operate` only: no file reads through the server (`t3.files.*` fails there), so a
phone reads bot.json and memory through the launcher (`lib/bots/botJson.ts`, memoryStore). A new
server path the phone needs goes into the gate's `GATE_ROUTES` with its vendor literal.

## Push notifications QA

`node scripts/qa/push-e2e.ts [--t3-port 4971 --control-port 4972]` (a
private throwaway stack, fake provider, a scratch worker state and Bots root, a local fake ntfy,
this checkout's notifier worker on a fresh `orchestration:read` session revoked at the end, 27
checks): needs-you, failure and routine pushes, no duplicates, no arguments in any push, a
restarted worker sends nothing again. Never point a test at the real ntfy.sh. A control-API
sidecar saves the config into the SHARED state (`~/opne-bots-dev/notifications/`): remove that
directory when the QA is done.

## A card that stops waiting

**A card that stops waiting** (research 28 §5 item 2, T3 Tots' `answeredHere`/`stale-request`): when a Bot chat's
pending request leaves its shell row, the pipeline asks the chat view how (bot-kit notify `requestClosure`):
`request-answered` (`answeredFrom`: always `app` today, channels answer no card) or `stale-request` (its run
ended with it open, a Stop's `cancel`, a restart; `how`). A card a needs-you push or reminder named (push-log key
`pinged:<id>`) gets one quiet follow-up ("Chief of Staff: answered from the terminal" / "…: declined while you were away" / "…: answered by a rule you saved", control/closers.mjs; "…: answered" when nobody says who / "…: that request is no longer
waiting": ntfy priority 2, Web Push `kind: "closed"` under the Bot's `bot:<slug>` tag, no renotify, badge
recounted); its reminders are cancelled (`closed:<id>`). Every closure goes worker → `channel-closed` IPC →
notifier → channels hub `closed` → host `cardClosed`, which posts ONE line (`cardClosedLine`; the gateways edit
nothing) only where `host.json` `pinged` has it, never where `answeredHere`; the host's own run watch does the same
for its cards (`closedCards` dedupes). **The ledger**: the push log's `closed` list
(`<state>/notifications/push-log.json`, `{ event, requestId, bot, threadId, answeredFrom, how, pinged, at }`, a
week, 500): every `stale-request`, plus each pinged `request-answered`; written only while the notifier worker
runs (push or a channel sink on). The Home roster's needs-you mark itself reads T3's shell row (the adapter
already drops an approval its ended run left open, `shellRequestEndedWithRun`) and the handoff ledger. Tests:
`presence` ("a card that stops waiting"), `channels-host`, `channels-router`, `notify`, bot-kit `notify/closed`;
channels-e2e's `cards`/`stale` checks.
