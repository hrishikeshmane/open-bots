# The launcher control API

The loopback HTTP API the `openbots` supervisor serves for writes bot-web can't do through T3.

The `openbots` supervisor serves a tiny HTTP API on **127.0.0.1:4779** (`--control-port`,
`OPEN_BOTS_CONTROL_PORT`) for writes bot-web cannot do through T3 because they live outside
project roots. Code: `apps/openbots/src/control/`; typed client: `@open-bots/bot-kit/control`.

The client decodes every answer before a caller sees it: `transport.call` answers `unknown`, and
each route hands it to `decoded(pending, decode)` with a guard from `control/decode.ts` next to its
area's types (`shape<T>()` takes a guard for every field of `T`, so the compiler names one a decoder
forgets), or to `mapped` with a `normalize*` that fills defaults (bots provider, channels, rooms,
Codex, health). An answer of the wrong shape, or a body that is not JSON, is
`{ ok: false, status: 502, error: "Couldn't read what your computer sent." }`. A new route gets its
decoder and a test in its area's `*.test.ts` (`decode.fixtures.ts`: a good answer, then a missing
field and a wrong type, each the 502).

### Auth

`Authorization: Bearer <token>` on every request (bar CORS preflights, the challenge,
a phone's claim, a ticket's redeem, a browser's request to connect and its collect, its question
about the server's port, and the upgrade below). Three kinds of bearer:

- **The master token**, minted by the first `openbots start` into `<state>/control/token` (0600)
  and reused across restarts: the computer's own, for the CLI and scripts that read the file. No
  route hands it to a browser.
- **A browser's own token** (`control/browsers.mjs`): `obb_<brw_id>.<secret>`, local only, bound
  to the Origin it was redeemed from (none for a client without one), the master token's scopes.
  `<state>/control/browsers.json` (0600) keeps its SHA-256, a label from its User-Agent ("Chrome on
  Linux"), `createdAt` and `lastSeenAt` (written at most every 5 minutes); one unseen for 60 days opens nothing and
  is dropped, and past 256 the least recently seen goes.
- **A phone's device token** (`control/devices.mjs`, below).

`openbots pair`/`open`/`connect` put the API's URL in the link's query (`control=`) and
a one-time ticket in its fragment (`controlTicket=`, `control/tickets.mjs`: minted over the bearer
at `POST /v1/pairing/tickets`, memory only, 60 s, one use), never a token: the link sits in
`xdg-open`'s argv. The ticket names the browser it will sign in (`browserId` in the mint's
answer), and the server pairing minted beside it is labelled `bot-web:<browserId>`, so the server
session and the launcher token of one browser share a name (Settings joins them; the adapter's
`AccessClientView.launcherBrowserId`). bot-web's `/pair` strips both from the address bar, swaps
the ticket for that browser's token (`POST /v1/pairing/redeem {ticket}`, no bearer, local only,
an allowed Origin or none: `{ controlToken, browser }`; 410 `ticket_used`/`ticket_expired`, 401
`bad_ticket`, which the page turns into "run `openbots open` again") and, once the pairing
succeeds, saves the token for that server (`~/connection/control`, keyed by environment id): a
token is used only while its server is active, and Forget drops it. Rotate the master token:
delete the file, restart.

`GET /v1/browsers` lists this computer's browsers (`current`: the caller; `legacyUntil`, below);
`DELETE /v1/browsers` is Sign out others (every browser token but the caller's, and the old
shared token for good: `{ revoked, legacyEnded }`; it also voids every ticket not redeemed yet, 410
`ticket_expired`, and every browser's ask not collected yet, 403 `request_declined`); `DELETE /v1/browsers/self` and
`DELETE /v1/browsers/:id` end one. All `admin`, local only. A revoked browser gets 401 on every
route at once, its streams end (`reauth`), and a restart keeps it out (the file is the record).

**The upgrade from one shared token.** Before per-browser tokens every browser held the master
token. The first `start` with `browsers.json` absent (`token.mjs` `ensureControlToken`,
`browsers.mjs` `migrateSharedToken`) writes `browsers.json` with `legacy: { hash, until }` (the
old token's SHA-256, 14 days) and then a new master token. The old token opens no route (401
`token_replaced`) except `POST /v1/browsers/upgrade` (no other bearer, a local browser request
with an allowed Origin, JSON), which answers that browser's own `{ controlToken, browser }`. The
same route swaps the current master token if a browser holds it (a QA link with
`#controlToken=`). bot-web swaps a saved token that is not `obb_`/`obd_` once on load (`connection/control.ts`
`upgradeLauncherToken`, one tab at a time under a Web Lock). Reads the page sent with the old token
before the swap answered come back 401: the stream hubs then use the token saved now
(`launcherEvents.ts`), and the Bot directory reads its listing again with it
(`lib/bots/directory.ts` `rereadAfterTokenChange`), so the first visit after an update shows the
Bots without a reload. The window ends at `until` or at the first Sign out others; then 401
`upgrade_refused`.

#### Does OpenBots' own server hold its port?

`POST /v1/browsers/proof {id, nonce, since?}` → `{ proof, mark }` (`control/browserProof.mjs`; the page's side is
bot-kit `control/serverProof.ts`). A page on this computer asks before it sends the server anything
([rules.md](rules.md#the-page-on-this-computer-asks-first)). No bearer, because the launcher's port could be another
program's too: `id` is the browser's (`brw_…`, no secret), `nonce` 32 random bytes in base64url. A
local request, JSON, from an allowed Origin; a phone's gets 403 `local_only`, one without an Origin
403 `browser_only`.

- **The key** is HKDF-SHA256 (no salt, info `openbots-browser-proof/v1`) of the SHA-256 of the
  browser's own secret, which both sides have. The stored hash is never itself a key.
- **The proof** is base64url HMAC-SHA256 over ten lines: that label, the Origin, the id, the
  launcher's port, the server's port, the nonce, the nonce and the mark of the `since` it answers (empty
  without one), the `mark` it gives, and the answer. The answer is not sent beside it: the
  page tries each of `yes`, `still` (below), `no` (nobody holds the port: the server is down or starting), `taken`
  (another program does) and `ended` (this browser was signed out). A proof that fits none is no yes.
- **`mark` and `since`:** `mark` stands for the server process that runs now, as an HMAC with a key of
  the launcher's own over the id, the Origin and the nonce, so nobody but the launcher can read it.
  Sent back later as `since: {nonce, mark}`, it turns a `yes` into `still` when that same process has
  run all along.
- **`about: "launcher"`** asks about the launcher itself, before the page sends it this browser's key:
  `yes`, `still` (the same launcher process) or `ended`. The word is signed where the server's port is,
  and is part of the mark, so no answer about the one is good for the other. It starts no look at the
  port and has its own 600 a minute.
- **Nothing else is told**, to anyone: no pid and no program's name. An id nobody has, or one asked
  about from another Origin, gets a proof made with a key of the launcher's own, in the same shape and
  time. The one thing it can learn: the same nonce asked about twice gets another `mark` once the
  server has started again.
- 600 questions a minute about one id, known or not, and 6,000 about all of them together, then 429
  `rate_limited`. The page reads that as no answer, and keeps what it knew.
- Those who ask while a look at the port is still to come share it. The system's tables are read off
  the launcher's thread and only a yes is taken from them; anything else is looked at again on the
  thread, which takes a fifth of it at most, however many ask.

A browser signed out is remembered for 30 days (its hash only), so its page can be told `ended`. After
that it is an id nobody has, like one unseen for 60 days: its page gets no proof it can use, says that
OpenBots doesn't recognize this browser, and offers to connect it again.

**Wrong bearers are rate-limited** (`control/bearerLimit.mjs`): each wrong bearer counts against
the browser or phone it names when that one exists, else one shared bucket (the master, the T3
guard's, anything else); a browser's or phone's token whose id is gone counts nowhere (it can't
succeed, and a signed-out tab that keeps polling must not lock the master out); the upgrade route
counts in a bucket of its own for the same reason. 10 wrong tries in 60 s make that bucket refuse every bearer unchecked
(429 `rate_limited`, `Retry-After`) until the window moves on. A request without a bearer never
counts (a web page can send one, but can't set `Authorization` past CORS). The shared bucket never
refuses the right master token or the right guard token: both are 256-bit random and compared in
constant time, so a guess gains nothing, and refusing them would let any wrong bearer (a signed-out
tab that keeps calling, any local process) stop the CLI and the guard's hook, which fails closed.

The T3 guard's hook (`control/t3GuardHook.mjs`, run by every claude-bots session on each
`mcp__t3-code__*` call) presents a token of its own, `<state>/control/t3-guard-token` (0600).
It holds the `t3-guard` scope and nothing else: only `POST /v1/t3-guard`, never from a browser or
a remote request. The master token can't use that route, and no phone or device ever holds the
scope (`control/t3Guard/api.mjs`).

### Loopback only

Bound to 127.0.0.1, loopback peers, `Host` must be the loopback address
(DNS rebinding). **CORS** answers only bot-web origins the launcher registered: `start` adds its
own web port, `pair --web-port N` adds `http://127.0.0.1:N` and `http://localhost:N`.

### The private door

The API also listens on a Unix socket, `<state>/control/door-<port>` (0600, in a 0700 folder Bots are
denied), for OpenBots' own programs (`control/door.mjs`). While the launcher is down any account on the
computer can take its port, and nobody else can take the door. It is an address, not a permission: the same
handler answers, so every key, scope and limit is as on the port.

Whoever sends the API a key connects with `launcherConnection({ controlDir, port })`, passed to `freshFetch` as
`createConnection`: the `openbots` command (`controlCall.mjs`), its pairing ticket (`launcher.mjs`), setup and
the T3 guard's hook. Never `fetch` a key to the API's port. It takes the door, else a connection to the port whose
other end is known to be this install's launcher before a byte is written (`serverGuard.mjs`
`checkedConnection`): the process that recorded itself in `door-<port>.json`, or the supervisor of a
launcher from before the door. It never sends anything unchecked.

Both sides refuse the door, and the API says so in its log, where a folder above it can be changed by anyone
but this user and root (a sticky one such as `/tmp` counts), or where its path is longer than a socket's may
be (103 bytes on macOS, 107 on Linux). It is removed before the port is let go, by the next `stop` or `start` after a
crash, and with the state folder.

### Writes only in launcher-managed roots

**Writes only in launcher-managed roots** under the state dir: `claude-bots/`, `codex-bots/`, `codex-bots-zdotdir/`, `connectors/`,
`control/`, `bots-state/`, `executor/`, `notifications/`, `channels/`. Never `~/.t3`, the repo, or T3 projects (those go through T3; the
exceptions are creating an empty Bot folder exclusively, deleting a whole one, writing the
`connectors` server of a Bot folder's `.mcp.json` for a grant, below, and every `ensure` keeping
the Read denies in each Bot folder's root `.claude/settings.json` that hide the OTHER Bots'
Claude transcripts and tool outputs from it, `botFolderSettings.mjs`, FOUNDATION.md §11f, and
every `ensure` rewriting an untouched Bot's generated `AGENTS.md`, below). Path segments are
validated, symlinks are never followed, files are written 0600 by atomic rename. A write into
a Bot folder (AGENTS.md, `.mcp.json`) makes its temp file outside it, in `control/tmp/` or, on
another filesystem, `<projects>/.openbots-tmp/` (both denied to Bots), and reads the file back
after the rename (FOUNDATION.md §10).

Connect Claude also writes `cli/` (Claude Code it installed, `bin/` and `tmp/`), and Claude Code's own login writes the Bots' sign-in into `claude-bots/`.

### AGENTS.md refresh on ensure

**AGENTS.md refresh on ensure** (`personaRefresh.mjs`, bot-kit `planAgentsRefresh`): at start
and on each `POST …/ensure`, a Bot's `AGENTS.md` is rendered again from its `bot.json` (with this
launcher's working rules, Codex's form on `codex-bots`) and rewritten only when `bot.json` and
`AGENTS.md` still match the digests in its `BotState.generated` and the render differs. A hand
edit (drift, which the edit page reports) or an edited `bot.json` is left alone. The new digest
is written with If-Match; the file keeps its mode. After a `POST` ensure the Bot's quiet threads
get their provider sessions restarted (`sessionRestarts.mjs`: the adapter's `restartIdleSession`
through the launcher's T3 session, busy ones asked again later), so the next turn reads it; at
start none is needed (T3 starts with the API).

### Where the code lives

`control/server.mjs` holds the route table (first match wins, so its order matters) and every
check that runs before a handler: loopback peer, Host, remote access's owner, Origin and CORS, the
calls without a bearer, the bearer and its rate limit, then the route's scope (`scopes.mjs`). The
handlers live with their area, each module exporting `<area>Routes(deps)` that the table spreads
in where the area's routes sit (`botsApi`, `botsProviderApi`, `executorApi`, `connectorsApi`,
`notifyApi`, `pairingApi`, `remoteApi`, `rulesApi`, `roomsApi`, `../channels/api`, …). A check a
handler makes itself (a phone's quieter-only patch, the computer-only pairing routes) moves with it.
`test/controlRouteAreas.test.mjs` proves each area's routes still refuse no bearer (401) and the
wrong scope (403).

The complete list of routes, each with its scope, is `control/scopes.mjs` and the `*_ROUTE_SCOPES`
tables it imports (`test/devices.test.mjs` fails when a route the server answers has no entry, or
an entry names no route). The endpoints below are the ones with rules worth explaining; a route
missing here (a room's members, a channel's test message, the computer's frames) is listed with
its body and answer in the header comment of its area's file (`roomsApi.mjs`, `channels/api.mjs`,
`computerApi.mjs`, …).

## Endpoints

### `GET /v1/stream?topic=<GET path>&topic=…`

SSE (`launcherEvents.mjs`, docs/design/launcher-events.md): one stream per tab or phone of the
watched GET paths in `WATCHABLE` (1 to 32). A `snapshot` `{ seq, topics: { [path]: result } }`
comes first, then a `change` `{ seq, topic, result }` whenever a topic's answer changed; `result`
is exactly that GET's answer for the caller (`{ ok: true, value }` or `{ ok: false, status, error,
code? }`, with the route's own scope: a phone watching `/v1/devices` gets 403 `local_only`). A
write re-reads every topic under its path at once, and so does a launcher writer's mark
(`control/changed.mjs` `markChanged`); a topic is also re-read at its answer's own deadline
(`DEADLINES`), and on an interval only when something outside the launcher changes it (`WATCHABLE`). A gap in `seq` means reconnect (the new stream starts with a snapshot); a phone's
stream ends once its token stops signing in. bot-web reads it in `connection/launcherEvents.ts`.

### `GET /v1/health`

`{ ok, api: 1, launcher, t3Version, dev, t3StartedAt, stopping, disk }` (`t3StartedAt`: when the supervisor last started T3, ISO, or null;
`stopping`: `{ for: "restart" | "stop", at }` as it stops, else null; `disk`: the disk holding the server's data, `"full"`,
`"almost-full"` (under 64 MB free) or null, re-read every 10 s on the stream). A write that finds the disk full answers 507 with
`word: "DISK_FULL"`.

### `GET /v1/bots-provider`

The bots `CLAUDE_CONFIG_DIR`, whether settings and a login exist, the login command, `t3Guard` (`ok` while the T3 guard's tools are open to Bots, else `missing`, with `t3GuardProblem` saying why), `mcpServers` (allowed, denied, `configuredElsewhere`, `widening`, `unsafeNames`, `unexpected`: servers a Bot session got anyway), `problems`, `droppedSettings` (permanent), `setAside` (`[{ file, at }]`: the server's settings a start found cut and kept as `settings.json.cut-<time>`, `~/` for the home, until they are deleted; readiness check `set-aside`, the Diagnostics row "Server settings", a warning), `unvalidatedSettingsKeys` (no screen shows these), `sandbox` (`available`, `missing`, `binaries`, `toolsBin`), `providerEnvironment` (the instance's managed variables: `PATH`, with the dedicated `$HOME` the AWS and `$OPEN_BOTS_HOME_POINTERS` pointers, the `$OPEN_BOTS_PROVIDER_ENV` variables, the Bots' `TMPDIR`/`CLAUDE_CODE_TMPDIR`), `devWithClaude` (a dev launcher's `--with-claude`, null in prod: false and Set up registers claude-bots off), `tempIsolation` (`{ cap, notDenied }`: past `cap` Bots' temp dirs some stay open to other Bots, a readiness error), `hostContext` (counts of excluded memory globs and hidden host skills), `textGeneration` (where T3 writes thread titles and git texts, from its settings.json: `instanceId`, `model`, `pinned`, `projectOverrides`, `warning` when it is not a bots instance, and its `reason`, which readiness titles it by), `models` (`{ restricted, available, hostHaiku }`: the model slugs that resolve on this host, from the bots settings' `modelOverrides`; pickers offer only these; `hostHaiku`: the host's own default Haiku, which titles run on), `agentBrowser` (`{ allowed: false, t3Enabled, projectOverrides, warning }`: Bots get none of T3's browser tools, and T3's own `enableAgentBrowserAccess` as its settings.json has it; a Bot's own browser is the Computer, below), `pinnedOff` (`{ on, warning, lastTurnedOffAt, lastKeys, turnedOffLastHour, pinFailingSince }`: T3's `linkedEnvironmentsEnabled` and `guestSharingEnabled`, which every start writes off and the supervisor writes back off within a minute when T3's settings page turns one on (t3Settings.mjs `PINNED_OFF_SETTINGS`, `pinSettingsOff`), noting each time in `<control>/pinned-off.json` (`recordPinnedOff`, a day; a pin that throws is `pinFailing`, `pinSettingsTick`: readiness says restart OpenBots, and where you land after 2 minutes); readiness check `server-links` (group server, never blocking, a safety check: Diagnostics and Safety on every install, whatever the provider) is an error while one is on and for a day after the last turn-back-off, with its time; where you land says so only from 3 in an hour (`serverLinksHomeNotice`: a line above every page on a computer, atop the roster on a phone)), `builtInInstances` (`{ instances: [{ instanceId, enabled, configured, isolated }], projectOverrides, warning }`: T3's built-in `codex` and `claudeAgent`, which the launcher keeps off on empty homes of their own; `warning` once one is back on), `serverHome` (`{ path, dedicated }`: the `$HOME` T3 and every Bot session run with)

### `POST /v1/bots-provider/ensure`

Create that dir and (re)write its `settings.json` (idempotent); then the AGENTS.md refresh, above.
Answers the GET's object and `instanceWaits`: the launcher holds the claude-bots instance's update
until its replies are done (provider-instances.md, "Picked up while running"), so Set up leaves the
instance's environment to it. `POST /v1/codex-bots/ensure` answers it for codex-bots

### `POST /v1/t3-guard`

One `mcp__t3-code__*` call of a claude-bots session, from the T3 guard's hook with the guard's own token (above; `control/t3Guard/api.mjs`, the policy in `t3Guard/index.mjs` and its groups). The launcher finds the calling Bot, chat and run (`t3Guard/context.mjs`) and answers `{ decision, reason, mac }`: `deny` (the call would leave the Bot, or its group refuses it), `ask` (T3's own card goes to the owner) or `none` (T3 runs it), by the Bot's permission level. `mac` signs the verdict over the hook's nonce. Only claude-bots sessions call it; Codex Bots get no guarded tools

### `GET /v1/service`, `PUT /v1/service` `{ on }`

Settings › Computer › **Keeps running after a restart** (`apps/openbots/src/control/serviceApi.mjs`),
both `admin`: a phone gets 403 `local_only`. The answer is read from the service manager on every
call (`systemctl --user is-enabled`, the plist in `~/Library/LaunchAgents` and `launchctl print-disabled`, the crontab's two lines), never
assumed: `{ on, available, reason, kind: "systemd-user" | "launchd" | "cron" | null, installed, installedAt,
notes: [{ id, text, command }], command, failure }`. `on`: OpenBots starts by itself after a
restart; `available`: this computer has a manager OpenBots can use, and a service could run this
OpenBots; `reason` (with `available: false`): why one couldn't, from `serviceCli.mjs`
`serviceNodeProblem`: the desktop app run from its disk image, from the copy macOS makes of a
downloaded app, or from an AppImage's mount, all gone after a restart (a PUT `on` then changes
nothing and answers that as `failure`, with no command); `notes`: what is left, as text
with a command (`linger`: `sudo loginctl enable-linger <you>`; `secret`: a key the service won't
keep, `openbots setup --service`). The PUT body is exactly `{ on: true | false }` (400 otherwise;
the kind, name and every path come from the install). Neither way stops OpenBots: on starts the
service beside the running process, whose `openbots run` watches it; off disables it for the next
restart. A change that failed answers 200 with what is true and `failure: { message, command }`, the
command that does it in a terminal. A dev stack answers `dev: true` and its PUT 409 `dev_stack`.

### `GET /v1/providers/claude`, `POST …/install` `{}`, `POST …/sign-in` `{}`, `POST …/sign-in/code` `{ code }`, `POST …/sign-in/cancel` `{}`

Connect Claude (`providerSetupApi.mjs`, all `admin`: a phone gets 403 `local_only`; no bearer: 401).
The GET answers `{ installed, install, signIn }`: `installed` says the launcher finds a `claude`
(PATH, `CLI_INSTALL_DIRS`, then `<state>/cli/bin`); `install` is `{ phase: idle | downloading |
checking | ready | failed, receivedBytes, totalBytes, version, failure }` and `signIn` is `{ phase:
idle | starting | waiting | checking | connected | failed | cancelled, url, needsCode, failure,
startedAt }`, each `failure` `{ reason, message, next }` (one sentence, one next step). The POSTs
answer the same object.

- **Install** (`../providerInstall.mjs`, one at a time: a second POST joins the first). It reads
  `https://downloads.claude.ai/claude-code-releases/stable` (the version),
  `…/<version>/manifest.json` (`platforms[<platform>].checksum` and `size`, the same host and files
  Claude Code's own `install.sh` reads), checks `…/<version>/manifest.json.sig` (OpenPGP, by the
  release key pinned in `providerInstall.mjs`, and the manifest must name that version) before it
  uses the manifest, and streams `…/<version>/<platform>/claude` into
  `<state>/cli/tmp/<random>/` (0700, `O_EXCL|O_NOFOLLOW`), hashing as it arrives. The size and
  sha256 from the signed manifest are checked BEFORE anything runs the file; then `claude --version` runs once in a scratch
  `HOME` with auto-update off and must say that version; only then is it renamed to
  `<state>/cli/bin/claude`. A failure or an interrupted run leaves `bin/` as it was and removes its
  temp folder (a crash's is swept after an hour). It never runs `claude install` (that writes
  `~/.local` and the shell's rc). https only; a redirect may not leave https. A dev launcher alone
  takes a stand-in host on 127.0.0.1 (`OPEN_BOTS_DEV_CLAUDE_RELEASES`, QA). After a success the
  provider pickup looks at once.
- **Sign-in** (`claudeSignIn.mjs`): `claude auth login --claudeai` as the launcher's child, with
  `CLAUDE_CONFIG_DIR` and `CLAUDE_SECURESTORAGE_CONFIG_DIR` = `<state>/claude-bots`, the dedicated
  `HOME`, `BROWSER` a no-op (the app opens the page), no provider variables of the owner's. The
  first https link on Claude's own hosts in its output becomes `url`; "paste code" in it sets
  `needsCode`. `…/code` writes the code (letters, digits, `-_#.~`, 6-512) to its stdin. When it
  exits 0, `claude auth status --json` with the same store must say `loggedIn`; then `connected`, a
  marker beside it (`.openbots-sign-in.json`), and the pickup looks at once so the Bots' instance
  reads it. A sign-in left waiting 10 minutes is stopped (`cancelled`, reason `timeout`). The link,
  the code and the CLI's output are never logged; the browser keeps none of them.

### `GET /v1/codex-bots`

The `codex-bots` instance (docs/hld/codex-bots.md): its `CODEX_HOME`, whether `config.toml` and an `auth.json` exist (never read), `sharedSignIn` (it is a link to the person's own, codexSignIn.mjs), `signInUnshareable` (theirs is there and its folder can't be denied), the login command (the person's own while shared), managed `launchArgs` and `providerEnvironment`, the `codex` found (`wrapper`), the sandbox trial (`problem`: what Codex or its wrapper said, with no secret of its environment in it; `wrapperStuck`: a wrapper that doesn't start with the Bots' `HOME`), `readDenies`, `codexConfigInFolder` (Bot folders holding `.codex/`, `.agents/`, `AGENTS.override.md` or `.git`), kept and dropped config keys, `problems`, and `approvalChecks` (rollout lookups that found or missed the call)

### `POST /v1/codex-bots/ensure`

Create `CODEX_HOME` and (re)write its `config.toml` (idempotent; runs before the instance is registered, and again after Bot folder changes); then the AGENTS.md refresh, above

### `GET /v1/codex-bots/folder/:botId`

Lstat the Bot folder for what Codex would load by itself: `{ folder, names }` (bot-web checks it before every send to a Codex Bot)

### `POST /v1/codex-bots/call-result` `{ callId, folder }`

What a Codex Bot's call did, read from its rollout and bound to the asking Bot folder (codexRollout.mjs `codexCallResult`): a patch's files (`paths`, in the folder's spelling: T3 keeps only the first, and has no item while the patch asks, CP-03/CP-06) or a command's `exitCode` and the end of its `output` (Codex never closes an approved command its read-only sandbox refused, RC3-03); bot-web's `useCodexCalls` feeds them to the feed (`FeedOptions.codexCalls`, bot-kit `codexCalls.ts`)

### `POST /v1/codex-bots/approval-check` `{ callId, kind }`

What accepting a Codex approval would do, read from the session's rollout (tail first): `sandboxed`, `escalated`, `stdin`, `allowed`, `protected` or `unknown`, with a `reason` (and `paths` for a file change). Only `sandboxed` and `allowed` may be accepted

### `POST /v1/bots/edit-check` `{ folder, files }`

May a Claude Bot's "Allow edits this session" grant answer a file-change card for these files (FOUNDATION.md §11k): `{ allowed, reason, paths }`; `allowed` only when the folder is a Bot folder and every file is an absolute path that resolves (`canonicalPath`, links followed) inside it and is no persona or protected path (any letter case)

### `GET /v1/bots/:bot/rules`, `POST /v1/bots/:bot/rules/check` `{ threadId, requestId }`, `POST /v1/bots/:bot/rules` `{ threadId, requestId, exact, nextTime? }`, `DELETE /v1/bots/:bot/rules/:rule`, `POST …/:rule/suspend` `{ reason, requestId? }`, `POST …/:rule/resume`, `GET /v1/bots/:bot/rules/uses?thread=`

Saved approval rules ("Always allow", docs/hld/saved-rules.md §16, `rulesApi.mjs`): the Rules section's list (`status: "broken"` with `problem` answers nothing), whether a card may be a rule (`{ offered, kind, summary, exact, next, saved, tool, note, reason }`, `exact` the bytes it would match, `tool` for a web card the tool Claude's own record names (WebFetch or WebSearch: T3 shows both alike; the card's title comes from it), `next` it can't be answered any more: its session ended, or T3 closed it with nobody's answer (a Stop, a restart: `closedApproval` reads it back from T3's request and item), `saved` that Allow next time's rule exists already and its store answers (the audit verifies; its `created` line says `nextTime: true`), `note` why this tool and place never get a rule), "Always allow" (the launcher reads the card from T3 itself, saves the rule, answers the card Allow once; `nextTime: true` is "Allow next time" on an ended card: the same qualifier and raw-call check, the rule only), revoke, suspend (a Deny that lost the race: `deny-race`) and resume, and the cards rules allowed (the feed's "Allowed by rule"). Kinds: edit, command (only while the sandbox is required and available and the cwd and shell pins hold), web-host (one host for WebFetch, the URL from Claude's record) and destination (one known email address, your own or in your account's domain, of one outbound connector tool, at most 20 a day, each routine send pushed; never a channel, DM or repo), web-host fetches in routines capped at 20 a day and pushed. Settings → Rules lists every Bot's

### `POST /v1/bots/:bot/allow-edit` `{ threadId, requestId, place, session?, waitMs? }`

A person's Allow of a Claude Bot's edit, sent by the launcher as Allow once when no command runs in the Bot's folder (`handAllows.mjs`). `place`: where the card said the file really goes (`leadsTo` of `rules/check`), else `null`. `session: true`: every later edit of this chat's session too. `waitMs`: how long this request may wait, ten seconds at most. Answers `{ state }`: `sent` (`session`: whether later edits are allowed too), `waiting` (`command: { command, threadId }`, what is in the way and the chat to stop, nulls when not known: ask again), `changed` (`place`: where the file goes now; nothing was sent), `gone`, `direct` (not a Claude Bot's edit: answer it through the server), `unavailable`, `failed` (`reason`: the server refused it), `unknown` (`reason`: sent, and the server's answer never came). This ask allowed nothing when it answers `waiting`, `changed`, `gone`, `direct`, `unavailable` or `failed`. No answer at all, a cut one or HTTP 500 is as `unknown`: the edit may have been allowed; read the card again. Two asks for one card share one send and hear the same. `POST …/rules` with a `place` answers its card this way and returns it as `allowed`

### `GET /v1/bots/:bot/edit-grant?thread=<id>`, `DELETE` the same

"Allow edits this session" in that chat: `{ granted: { at } | null, allowed: { [requestId]: files }, waiting: { [requestId]: { command, threadId } } }`. `DELETE` takes it back (`{ ended }`)

### `GET /v1/bots/:bot/rules/closers?thread=<id>`

Who closed a chat's cards when the launcher knows (`closers.mjs`): `{ closers: { [requestId]: "away" | "rule" | "terminal" } }`, from the away decliner, a saved rule, or `openbots answer`. The feed says "Declined while you were away" for those, never the owner's "Denied"

### `GET /v1/permissions`, `PUT /v1/permissions` `{ defaultLevel }` | `{ bot, level }`

Settings › Permissions (`permissions.mjs`, `<state>/control/permissions.json` 0600): `{ defaultLevel, bots: { [slug]: level } }`; PUT sets the default, or one Bot's own level (`level: null` puts it back on the default). The T3 guard answers by these levels

### `POST /v1/rules/claims` `{ threadId, requestId, owner }`, `DELETE /v1/rules/claims`

Who answers a card (`ruleClaims.mjs`): bot-web claims a card the user answers (`user`, never refused); the launcher's rules answerer and its edit grant leave a claimed card alone (`grant`: also what a page from before an update claims for its own)

### `PUT /v1/bots-provider/ask-rules` `{ rules }`

The launcher-managed connector `ask` rules (`mcp__<server>__<tool>`); the user's own rules stay

### `PUT /v1/bots-provider/options` `{ sandbox?, userMcpServers?, unsandboxedConnectors?, confirm? }`

Super-user choices: `sandbox: "optional"` lets Bots run where the sandbox cannot (show a warning), `userMcpServers` adds names (`[A-Za-z0-9_-]`) to the MCP allowlist, `unsandboxedConnectors: true` allows connector grants that write, send or delete while Bash runs unsandboxed (needs `confirm: "full-access-to-every-connected-app"`, else 409 `confirm_required`)

### `GET /v1/executor`

Executor status: mode (managed/external/fake), reachable with the key, key file sound, its key and data dir denied to Bots (`protection`), sidecar, check-host findings, `off` (not set up because the owner turned apps off). Never the key

### `GET /v1/executor/catalog[?fresh=1]`

Grantable apps (management app left out): requirements (provider, auth methods), linked accounts, tools with connectors-mcp names and classes; without Executor a 200 with `configured: false`, `mode: null`, no apps (connect, disconnect and grants are 409 then)

### `POST /v1/executor/sign-in` `{ app, requirement, method?, account?, label? }`

Sign in inside OpenBots (apps v2, `executorSignIn.mjs`): Executor's account-connection API with `redirectUri` = the tab's own (allowed, loopback) origin + `/apps/callback`; answers `redirect` (open `authorizationUrl` in the popup), `completed`, `fields` (the key form: a method's fields from its JSON schema) or `client-required` (Google/Microsoft: the sign-in key card, `family`, the exact `redirectUri`). `account`: sign that account in again. A phone: 409 `phone`. A managed Executor gets every registered bot-web origin in `EXECUTOR_URL_ALLOW_HTTP_ORIGINS` (a new one is recorded in executor.json `callbackOrigins` and Executor restarts once); an external one's owner adds them (`executor setup --external` prints what). Refusals carry a plain `code` and Executor's words only in `detail.raw`

### `POST /v1/executor/sign-in/complete` `{ callbackUrl }` / `…/submit` `{ connection, method, fields, check? }`

Our return page's URL → `oauth/find` + `oauth/complete` (an `error=` is cancelled: `cancelled`, `redirect_mismatch`…) / a key: `credential-checks` first (`key_rejected` 422, `check_failed` 409; `check: false` is Connect anyway), then `submit`. Both refresh the Bots granted the app

### `GET /v1/executor/sign-in-keys`, `PUT`/`DELETE …/:family` `{ clientId, clientSecret }`

The owner's one sign-in key per family (`google`: `https://accounts.google.com`; `microsoft`: both of its issuers) as Executor oauth-clients; never the secret

### `POST /v1/executor/accounts/:id/rename` `{ label }`

Rename an account (`PATCH /v1/accounts/:id`)

### `GET /v1/executor/connections/:id` / `POST …/:id/cancel`

A sign-in's connection (a stream topic while the popup is open; a completed one regenerates the Bots it unlocks) / cancel it

### `GET /v1/executor/icons/:file`

An app icon from our origin: `<16 hex>.(svg|png|webp)` from catalog.executor.sh, fetched once into `<state>/executor/icon-cache` (0600; its name looked up by `boundedLookup.mjs`, so a lookup DNS never answers cannot hold a stop), served with its type and `default-src 'none'`; bot-web reads it with the bearer and shows it from a blob (`~/lib/connectors/icons`). A DEV launcher's QA points it at a stand-in (`OPEN_BOTS_DEV_APP_ICONS_URL`)

### `GET /v1/executor/live`

SSE (`executorLive.mjs`): ONE launcher-held stream on Executor's `/dashboard/api/live/overview` while any tab listens, fanned out as `apps` (each app's status, research 22 §5) and `change` (OpenBots' own changes); bot-web re-reads the catalog on either (`useAppsLive`)

### `POST /v1/executor/disconnect` `{ app, requirement, account }`

Unlink, and delete the account when no other app uses it (`revocation: "manual"`: revoke at the service too)

### `POST /v1/executor/turn-on` `{}`

Set up apps (the launcher runs it by itself as it starts unless the owner turned apps off, `executorCli.mjs` `appsStartPlan`; the first Connect and Turn on call it too): `executorCli.mjs` `turnOnExecutor` (the `executor setup` + `start` path, installing the pinned release; managed unless one is set up) in the background, one at a time; `GET /v1/executor` adds `turnOn` (`{ state: idle|starting|on|failed, error, at, progress, reason: host|install|start|port }`; `port`: another program holds the managed Executor's recorded port, and `error` names it with no command; a first setup never hits it, it takes the next free port up, `freeExecutorPort`). A DEV launcher with `OPEN_BOTS_DEV_EXECUTOR=fake` turns on the fake (QA), `unsupported` answers as an old glibc

### `POST /v1/executor/remote` `{host}`

Use another computer (user@host): `executorRemote.mjs` checks the host and answers `{ state: "coming_soon", host, message }`; contacts nothing

### `GET /v1/executor/available`

Executor's catalog (`/dashboard/api/catalog`; a managed Executor reads the public feed `https://catalog.executor.sh/index.json` unless `executor setup --catalog-url` names another): `{ entries: [{ id, package, name, description, category, rank, auth: [{ method, kind, label }], icons: [{ url: "/v1/executor/icons/<file>", theme }], added }], custom: ["mcp", "openapi"], allowLocal }` (`allowLocal`: the launcher runs with `OPEN_BOTS_APPS_ALLOW_LOCAL=1`, below) (`executorApps.mjs`); `GET /v1/executor/catalog`'s apps add `status` (connected, not_signed_in, signed_out, down, not_deployed, no_sign_in), `icons` (their own `data:` images), `copiedFrom`, requirements' `cardinality` and `methods` (a key's `fields`, an OAuth `family`), accounts' `signIn` and `health` (`executorShape.mjs`)

### `POST /v1/executor/apps` `{ entry, name? }`, `POST /v1/executor/apps/custom` `{ name, url, kind?, key?, keyHost? }`

Add a catalog entry (`/dashboard/api/catalog/import`) or an MCP server URL (`/dashboard/api/apps/import`; https, or http on loopback; no credentials, query, fragment, link-local/metadata address or OpenBots/Executor port, also after one DNS lookup; 4 KiB). Grants nothing: a slug a Bot's saved grant names is refused (`slug_granted`) and an app Executor slugged onto one is deleted again. Codes `name_taken`, `import_failed`, `https_required`, `blocked_address`, `launcher_port`, `bad_url`, `dns_failed` (the lookup gave no answer in 15 s: `childLookup.mjs`); `app_held` (502) when Executor slugged it onto a granted name and the delete failed: the slug goes into `control/app-quarantine.json` (`appQuarantine.mjs`), every grant is installed without it and every ensure pauses an entry that carries it (`paused: "app_held"`). A local app (`http://` loopback) adds its exact origin to executor.json `localOrigins` and restarts the managed Executor: it runs with `EXECUTOR_URL_ALLOW_LOOPBACK_HTTP=false` and `EXECUTOR_URL_ALLOW_HTTP_ORIGINS` (those origins and bot-web's own only). Executor's import codes become ours: `url_unreachable`, `not_an_app`, `timeout`; an import that needs a static key (`agent_setup_required` with `detection._tag: "CredentialsRequired"`) is 422 `key_required`, and the page asks for it An OpenAPI spec may name one address only, its top-level server: `servers` on a path or an operation, a path that isn't `/…`, and a `$ref` outside the document are refused (`spec_unsupported`; `customApps.mjs refuseOtherAddresses`). When that server is another host than the spec's own and a key is given, the add is refused 409 `key_host` with the host in `reason`; the same request with `keyHost` equal to it is the owner's yes (the form's second Add). `keySent` carries the `host` the key goes to.

Add your own API (`customApps.mjs`, the deploy steps in `executorApps.mjs`). `kind` is `mcp` (the default) or `openapi` (anything else 400 `kind_unsupported`); `key` is optional, trimmed, 1-4096 characters with no whitespace or hidden characters (400 `key_invalid`); the body is at most 8 KiB. An MCP server without a key is the import above. An OpenAPI spec (with or without a key) and an MCP server with a key are app source OpenBots writes and Executor builds (`POST /v1/apps/deploy {owner, name, files}`; `customApps.mjs` `SOURCES`, one template per variant: `openapi-key`, `openapi-public`, `mcp-key`). The key goes into the vault with Executor's connection, credential check and submit routes (`POST /v1/account-connections`, `POST /v1/apps/:app/credential-checks`, `POST /v1/account-connections/submit`) and nowhere else: it is in no file, answer, error or log line (`scrubKey` on every error that leaves).

- **Addresses.** Deployed app code isn't held to Executor's URL policy (beta.37 reached loopback and private addresses with no allow-list), so for the spec URL, the API address from its `servers` and a keyed MCP URL the launcher's check is the only guard: notify/egress.mjs's classification of every address the name resolves to (`checkRemoteUrl`). Refused: anything but https (`https_required`), credentials, a query or fragment (`bad_url`), link-local, metadata and reserved addresses (`blocked_address`), and loopback or private-network addresses (`private_address`, `reason` `loopback` or `private`) unless the launcher runs with `OPEN_BOTS_APPS_ALLOW_LOCAL=1`; then http works for those addresses too, but OpenBots' own ports (recorded and default, Executor's, this control API's) stay refused (`launcher_port`), as do 3773/3774 on any host. A name that doesn't resolve, or whose lookup gives no answer in 15 s, is `dns_failed` (the system's answer, asked in a child process: `childLookup.mjs`).
- **The spec.** One GET of the checked address only (DNS pinned, no redirects, 10 s, 4 MiB, `accept: application/json`, never a credential), JSON only (the launcher has no YAML parser): `spec_unreachable` (`reason` redirect, status, timeout or network), `spec_too_large`, `spec_not_json`, `spec_unsupported` (not OpenAPI 3, or a server variable with no default), `no_operations`, all 422. It is embedded in the app's source (`source: { document }`), so Executor never fetches the spec address itself. The key binds to the spec's own scheme when it has one Executor can bind (`apiKey` in a header or the query, or `http` bearer), else to OpenBots' `openbots_key` bearer scheme (`fallbackSecurity`). A spec that requires security with no key given is 400 `key_required` before anything reaches Executor.
- **After the build.** The app must list a tool (`GET /v1/tools?app=`); none is 422 `no_tools` with Executor's router errors in `detail.raw`. A keyed MCP server's token is checked first (`credentials_rejected` or `forbidden`: 422 `key_rejected`); an OpenAPI app answers the check `null` (it can't check), never a refusal. Any failure after the build deletes what it made, the account first (`detail.leftover` names what couldn't be). Executor's `AppNameTaken`/`AppSlugTaken` are `name_taken`, `VersionBuildFailed`/`BuildMemoryExceeded` `build_failed`, unreachable `apps_down`, anything else 502 `import_failed`; a record that can't be written is 500 `record_failed`, rolled back.
- **Answer.** `{ app: { id, slug, name, needsAccount }, granted: [], kind, tools, keySent, keyChecked, localOrigin? }`: `tools` how many Executor listed (null for an MCP import), `keySent` `{ in: header|query, name }` or null, `keyChecked` true only when the service confirmed the key.
- **The record.** `<control>/custom-apps.json` `{ version: 1, apps: { <appId>: { slug, name, kind, address, provider, keySent, at } } }` (every app OpenBots deployed; never a key), which Remove reads. An MCP import isn't recorded: its sign-ins stay after a Remove, as a catalog app's do, so adding it back is one tap.

### `POST /v1/executor/held/release` `{ slug }`

A held-back slug back, once Executor no longer lists that app (409 `still_there` before); `GET /v1/executor` `heldApps` lists them

### `POST /v1/executor/apps/remove` `{ id }`

Remove an app from Executor (`executorApps.mjs`); every Bot granted it loses it first. A custom app (`custom-apps.json`) also loses every account Executor lists for its provider, its saved keys (unless another app still names that provider; Executor keeps accounts when an app goes), then its record; the answer adds `accounts` (how many, 0 for any other app). Accounts that couldn't be deleted are 502 `accounts_left` with `detail { removed, bots, failed, accounts, left, raw }` and the record stays, so Remove again on that id retries them

### `GET /v1/connectors`

Every Bot's grant, whether it is installed and `paused` (`sandbox`, `mcp_json_changed`), `policy` (`nonReadAllowed`, `sandboxed`, `unsandboxedOptIn`, `warning`, `confirm`), and `toolsOff` (`{ <slug>: [<tool>…] }`, the tools turned off for every Bot)

### `PUT /v1/connectors/:botId/grants` `{ version: 1, apps: [{ slug, account?, classes, off? }] }`

Apply a grant end to end (grants.mjs): a saved Claude Bot only (409 for Codex), read always, financial never, write/outbound/destructive only with the sandbox or the opt-in (409 `code: "sandbox_required"`); `rules --out` bundle, the Bot's `.mcp.json` `connectors` entry (exactly the launcher's own command line), then allowlist, manifest, install record, managed ask/allow rules and the pins. A failure leaves the previous grant as it was. Empty `apps` revokes. `PUT …/allowlist` is the same. `off`: Executor tool names (`users.messages.send`) turned off for this Bot, never listed to it (no `*`; sorted and unique)

### `DELETE /v1/connectors/:botId`

Revoke: `.mcp.json` entry, bundle, allowlist, manifest, install record; the audit is archived (`<state>/connectors-archive/<botId>/<ts>--<identity>.jsonl`, served only to that same Bot, never to a new one with the slug); rules recomputed

### `POST /v1/connectors/refresh` `{ app? }`

Regenerate installed Bots (after an account changed)

### `PUT /v1/connectors/tools-off` `{ slug, off }` (`admin`)

The app's tools turned off for every Bot (`<state>/connectors/tools-off.json`; `off: []` turns them all back on), then every installed Bot granted the app regenerated → `{ slug, off, refreshed, failed }`. A Bot whose regeneration fails keeps the tools it had

### `GET /v1/connectors/:botId` / `…/allowlist` / `…/manifest` / `GET`/`DELETE …/bundle/:file`

The state as stored; `PUT …/manifest` and `PUT …/bundle/:file` answer 405 (the launcher generates them)

### `GET /v1/connectors/:botId/audit?limit=N`

The connectors-mcp audit tail, newest first (no inputs, only hashes); a revoked Bot's newest archive (`archived: true`); `chain` verifies the hash-chained log against the heads recorded on ensure (`verified` / `altered` / `unchained`)

### `GET /v1/bots`

`{ root, roots, taken, bots: [{ botId, folder, state, problem, revision, deleting? }], creating }`: Bot folders live at `<root>/<slug>`; a new slug must avoid `taken` (folders, states and connector state). A Bot whose delete started (`<bots-state>/<bot>/deleting.json`, or a `threads.json` capture from before it) is `deleting: true` while its folder is there and the delete started within the last 15 minutes (bot-web finishes it once T3 has no project for it; an older mark is a stale confirmation, so the Bot is listed whole and nothing deletes its folder until the owner asks again), and once the folder is gone (or only a sandbox placeholder is left) it is never listed: the listing first finishes that delete (connectors, caps, state, level, channel links; QA a-01, a page reloaded or closed between the delete's steps). `creating`: the slugs whose folder is a create still in progress (the creation record matches the folder's inode and its `.openbots-creation` nonce, and no state is stored); only these may the tab whose create a reload cut off undo (h-09, `docs/dev/bots.md`)

### `GET`/`PUT`/`DELETE /v1/bots/:botId/state`

BotState (never in the Bot folder: `<state>/bots-state/<botId>/state.json`; a `.openbots/state.json` in a folder is ignored and reported). ETag = revision; PUT checks shape, size (64 KiB), `slug === botId` and one-line section/tag. Over a stored state PUT needs `If-Match: "<revision>"` (428 without, 412 stale or `*`); with none, any `If-Match` is 412; `If-None-Match: *` = create only. DELETE is a delete's last step: the Bot's own permission level goes with it (`permissions.mjs` `forgetBotLevel`), so a Bot made again on the slug starts on the default

### `POST`/`GET`/`DELETE /v1/bots/:botId/folder`

Create `<root>/<botId>` exclusively (409 if the name is in use, or connector state by that name exists), with a creation record (inode + nonce) and the nonce in `.openbots-creation` until the state is saved (an earlier Bot's Claude transcripts and Codex session logs filed under that path go: `leftovers`; 409 `transcripts_kept`, nothing made, when some Claude ones can't, since the new Bot would see them) / what deleting it removes (`checkouts`, `unreadable`, `transcripts`: sessions, files, provider logs, Codex sessions, bytes, `kept`) / delete it: a plain dir with a `bot.json` (or made by POST for a create that failed: inode AND nonce match), no `.git` anywhere (but the launcher's own empty one at its root, `ensureGitStandIn`), nothing it can't read, no symlink; then, with no folder left there, its conversation outside it (`control/transcripts.mjs`: Claude's `<claude-bots>/projects/<key>` for both spellings, the key exactly as Claude 2.1.296 names it, and those sessions' `tasks/`, `debug/`, `file-history/`, `session-env/`, `todos/`; T3's `events.<thread>.log[.N]` of the threads the stored state names, only under the state root; Codex's `<codex-bots>/sessions/**` and `archived_sessions/` `rollout-*.jsonl` whose session_meta `cwd` is exactly the Bot folder, `codexSessions`; Codex's own SQLite copy stays, and the dialog says so), exact names only, and a session only when the `cwd` Claude recorded at its start is exactly the Bot folder (`foo/notes` and `foo-notes` share a project dir: the other folder's sessions and the shared `memory/` stay), symlinks refused, each item's real path checked again right before it goes, reported in `transcripts` (`kept`: what stayed, never a failure), swept again 3 s, 10 s, 60 s, 3 min and 10 min later (T3 logs the sessions closing, a Codex thread just after the minute: `RESWEEP_MS`; a session the first sweep found the Bot's goes then even when its close wrote the transcript back with no `cwd`, QA-2 B2). It records the delete as started before removing the folder, and once the folder is gone it takes the rest of the delete in the same request (connector settings and their audit, caps and counts, the state, the level, channel links), so bot-web's later steps find nothing left. A permission error answers 403 with a reason

### `DELETE /v1/bots/:bot/chats/:thread`

Deletes one side chat (docs/hld/side-chats.md, `chatsApi.mjs`): the launcher reads the thread from T3 with its own session (its project must be the stored state's, in the Bot folder; never the stored home thread or an earlier one: 409), takes its runs' native session ids from T3's record, deletes the thread, then removes only those sessions' transcripts and per-session files (each only when it ran in the Bot folder), their Codex rollouts and T3's log of the thread (`planChatTranscripts`); the same sessions and log are swept again at 3 s, 15 s and 2 min (a Claude session T3 closes after the delete writes its transcript back within a second with no `cwd`; named by the chat's own session id from T3's record, in the Bot's project dir, it goes too, while one recording another folder, a link or a non-file stays: `knownSessions`, QA-2 B2): `{ deleted, transcripts }`. 503 without the launcher's T3 session (a sidecar) or when T3 doesn't answer (only T3's not-found is a 404). A chat a phone's server session deletes itself skips this route: the supervisor's chat sweep (`chatSweep.mjs`, a minute after start, then hourly, the same guarded session) keeps the native session ids of every listed chat of each Bot's project (active and archived, never the home chats) in `control/chat-sweep.json`, and once T3's record of a kept chat (or of a recorded `chatThreadIds` one, in the Bot folder) is deleted in this project (`deletedAt`) removes its sessions and log the same way (`removeChatTranscripts`; none of a session a home or listed chat uses), again at each sweep for a day. T3 never hard-deletes a thread, so "no such thread" for a home, listed or kept chat means another database (a reset or restored home, a migration): then, and while the current home chat doesn't read as present in the project, nothing of that Bot's is removed. A failed list, an unreadable record or an unreachable server removes nothing either. `chatRecord` reads the project list once per session

### `POST /v1/bots/:bot/chats/capture` `{}`

Right before a Bot's delete (bot-web, before removing its project): the launcher records that the delete started (`deleting.json`), then lists every thread of the stored state's project from T3 (active and archived) into `<bots-state>/<bot>/threads.json` (6 h), so the folder delete sweeps their logs too (side chats, routines' fresh-chat runs); recorded `chatThreadIds` never name what is swept: `{ threads }`. Phone scopes: `CHAT_ROUTE_SCOPES` (admin), and a BotState write that changes `chatThreadIds` is admin (`chatThreadIdsChanged`)

### `POST /v1/drafts` `{text}`

New Bot › Describe (research 23, `draftsApi.mjs`): ONE turn on T3's `textGenerationModelSelection` (the chat titles' model: claude-bots on Haiku, the `fake` instance on a dev launcher without `--with-claude`; any other instance is a 503), never a Bot's chat: bot-kit `describePrompt(text)` (≤20,000 characters: 400/413) in a throwaway project and Supervised chat in `<state>/drafts/<id>/` (adapter `draftTurn`: every approval and question declined, 150 s), then the chat, project, folder and its transcripts go (swept again at 3 s, 15 s, 2 min). One at a time (409). `{ reply, model }`; bot-web turns the reply into a draft with `parseDescribeReply` → `parseImport` (the import's checks and consent in a simple preview, bot-web `DraftPreview.tsx`: `draft-notice`, `draft-checks`, `draft-instructions`). Admin scope. The fake agent answers the describe marker with `scripts/describe.json`

### `GET /v1/status/bots`

The status and waiting digest (research 28 §5 item 1, `statusDigest.mjs`, bot-kit `status` `buildDigest`): per Bot `{ health, working, lastRun, waiting: { count, cards, byKind, handoffs, heldMessages, asksYou }, nextRoutine, runsToday }` (`working`: a run at work in some chat, bot-kit bots `chatWorks`: one that only waits on your answer is not; the proactive worker and the handoff worker hold automatic work by that one rule) plus `totals` and the install's `timeZone`, read through the launcher's own server session (shell snapshot, projects, routines, the newest message of a Bot's 4 most recent chats, each card's detail: the adapter's `RoutinesSession` `listThreads`/`pendingPreview`) and its own state (limits, the handoff ledger, the channel hosts' held records, the notifier's `stale-request` entries of the last day: `staleToday`); never a database. `openbots status --bots [--json]` prints it (`controlCall.mjs`: the master token after the API's proof). `asksYou` is bot-kit roster `asksYou` (a closing question or a hand-back phrase in the reply's own prose; code, quoted lines and quoted text don't count): the Home row's quiet ring (`waitingOnYou`, `data-waiting-on-you`) and a reply-ready or routine push's "is waiting on you" (counted in "N Bots need you") use the same rule. 503 `UNAVAILABLE` without a server session. Scope `read`

### `GET /v1/proactive`, `PUT /v1/proactive` `{ brief?, checkIns?, checkInHours? }`, `POST /v1/proactive/look` `{ at? }`

The morning brief and check-ins (docs/design/proactive.md; `proactive/api.mjs`, `proactive/service.mjs`, bot-kit `proactive`). GET answers `ProactiveView`: the switches, the day window (the notifications' quiet hours on their zone, `quietHoursOn`), the primary Bot, today (`date`, `phase`, the brief's outcome, check-ins sent, `nextBriefAt`), the two routines with `enabled` and their cost (the limits worker's `routineCosts`), the last look and the worker. PUT changes the switches: turning one on makes its webhook routine on the primary Bot's home chat (paused, then on) or turns it back on; off pauses it. 409 `no_primary` when no Bot is primary. Scope `limits`, and the handler refuses anything that makes OpenBots louder (a switch on, a shorter check-in interval) without `admin` (403 `local_only`): a phone may only turn them down. POST runs one look now (`{ wait, sent, error }`); `at` (ISO) is honoured only on a dev launcher (QA's clock; 403 `dev_only` otherwise). Scope `admin`.

### `GET`/`PUT /v1/bots/:botId/memory/<path>`

A memory file of a Bot folder (`MEMORY.md`, `USER.md` or `memory/…/<name>.md`, up to 4 segments, never an instruction name such as AGENTS.md): `{ path, contents, size, revision }` / `{ contents }` written atomically (512 KiB cap, mode kept). No symlink on the way (403), regular single-link files only (409; also 409 when it vanishes mid-save); missing: 404 `no such memory file`. ETag = content-hash revision; over an existing file PUT needs `If-Match` (428 without, 412 stale); a new file takes none

### `PUT /v1/bots/:bot/files/inbox/:name`, `GET …/files/inbox|out[/<path>]`, `DELETE …/files/inbox/:name`

Files in and out of a Bot folder (docs/hld/files.md, `files.mjs`): an upload (octet-stream, 25 MB) into `inbox/` under a name the server makes → the `FileEntry` (`name`, `path`, `size`, `mime`); a listing `{ files, truncated }`, newest first, under one work budget (`?path=out/a.pdf&path=…` looks up those files only, at most 50); a file's bytes as an attachment (nosniff, a sandbox CSP, the sniffed type in `X-OpenBots-Mime`); an upload removed. No link is followed on the way, and a file is read only when it is a regular file with one link. Phone scopes: `out/` reads `files`, an upload `upload`, the rest of `inbox/` `admin` (`FILE_ROUTE_SCOPES`)

### `GET /v1/bots/:bot/pages`, `POST …/pages/:page/view`, `GET /v1/page-view/<ticket>`

A Bot's Pages (`pages.mjs`): the `html_render` pages in its own chats, the latest per title, newest first (`{ pages }`); a one-page view link (`{ path }`, a short-lived ticket); the ticket's frame (no bearer: a browser tab opens it) and, inside it only, the page with no network (a no-script frame, the page sandboxed under a CSP that fetches and connects nothing). Scope `files`

### `GET /v1/notifications`

Push through ntfy (FOUNDATION.md §13): `{ config, tokenSet, configured, worker: { state, detail, since }, lastSent, counts, protection, server, defaultClickOrigin, problems }`. `config`: `enabled`, `server`, `topic`, `allowPrivateNetwork`, `privacy` (`summary`/`title-only`), `events` (`needsYou`, `routineDone`, `failed`, `limits`), `quietHours` (`enabled`, `start`, `end`, `timeZone`), `maxPerBotPerHour`, `clickOrigin`, `mutedBots`. Never the token. Off until enabled with a topic

### `PUT /v1/notifications`

A patch of `config` plus `token` (a string sets it, `null`/`""` removes it, absent keeps it, except that a new server origin removes it: `tokenCleared`); 16 KiB; unknown fields and wrong types 400. The server is SSRF-checked when it, `allowPrivateNetwork` or `enabled` changes: 400 `private_address` (needs `allowPrivateNetwork`), `blocked_address` (link-local, metadata, reserved: always; the launcher's own ports on loopback: always), `https_required`, `bad_url`; `no_topic` when enabling without one; an unresolvable name saves with `warning`. Then the notifier starts, reloads or stops

### `POST /v1/notifications/webpush/key` `{}`

Web Push (docs/hld/phone-loop.md §6): `{ vapidPublicKey }`, the browser's `applicationServerKey`; the key pair (`notifications/secrets/vapid.json`, 0600, Bot-denied) is minted on first use

### `PUT /v1/notifications/webpush/subscriptions` `{ endpoint, keys: { p256dh, auth }, label?, expirationTime? }`

Register a browser (the same endpoint keeps its id): `WebPushSubscriptionView` `{ id, label, endpointHost, createdAt, lastOkAt, lastError }`. Endpoints only on a known push service (`fcm.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`; 400 `push_service_unknown`), https, ≤ 1 KiB; keys a P-256 point and 16 bytes (400 `bad_subscription`); 409 `no_key` before the key, `too_many` past 20. Stored in `notifications/secrets/webpush.json` (0600, Bot-denied); no route ever returns an endpoint or keys. `GET /v1/notifications` adds `webPush: { vapidPublicKey, subscriptions }`, and `events.replyReady` (opt-in, default off)

### `DELETE /v1/notifications/webpush/subscriptions/:id`

Revoke one device's pushes: `{ removed }`

### `POST /v1/notifications/webpush/subscriptions/:id/test` `{}`

One test push to that device (5 a minute); 410 when its push service says it's gone (the entry is removed), 502 for other refusals

### `PUT /v1/presence` `{ clientId, view: { kind: "bot", slug } | null, visible, focused, idleMs }`

Phone loop phase 2: which Bot's chat this tab shows (`~/lib/presence` sends it on a change, every 20 s while visible, and a last "not visible" on pagehide). The bearer is the control; an allowed Origin is also required (no Origin: 403 `browser_only`), which keeps scripts from reporting by mistake; the OpenBots app (apps/bot-mobile) reports with no Origin as a native client (devices.mjs `isNativeClient`: `X-OpenBots-Client: native`, no Origin, no `Sec-Fetch-*`). Memory only; a report lapses after 45 s. Watching = visible with input within 2 min, focused or not: the notifier holds back that Bot's push of the moment. Attention = a visible, focused tab's last input (`attentionAt`): only attention after a card arrived marks it seen (`seen:<id>` in the push log), and a seen card gets no reminder. A phone's report (a device token) holds a push back but is never attention; a page with no input yet reports a day idle. `{ ok, ttlMs }`

### `POST /v1/notifications/test` `{}`

One test push with the saved config (also while off); 409 `no_topic`, 429 after 5 a minute, 400 for the SSRF codes, 502 `ntfy_status`/`network`/`timeout` (the server's body is never echoed). Every refusal here and on PUT has `{ error, code, reason }`: `reason` says which one (e.g. `blocked_address` + `metadata` or `launcher_port`), for bot-kit `pushRefusalText`

### `GET /v1/handoffs?bot=<slug>`, `POST /v1/handoffs/:id/send` `{ always? }`, `…/decline`, `…/answer`, `…/stop`, `GET`/`PUT /v1/handoffs/settings` `{ paused?, caps? }`, `POST /v1/handoffs/pause`

Handoffs between Bots (docs/hld/handoffs-rooms.md "Phase 1 as built"; `handoffsApi.mjs`, the worker `handoffWorker.mjs`): a Bot's records sent and received (`{ status, problem, records, settings, timeZone }`; `?open=1` only the open ones, of every Bot without `bot`: the roster's and the badge's one read; the launcher reuses the ledger's parse while the file is the same one, its checks run on every read; `status: "broken"` while the ledger can't be read: nothing is delivered and every run counts as a handoff run), Send once or Always allow (the pair's rule: this direction, owner-started chains, bound to both Bots' identities), Don't send or Keep here, Send back the held answer, Stop, the pause and the daily caps (1-50); `pause` is Stop all's (and a roster Stop's): handoffs pause until Settings turns them back on (`settings.pausedBy: "stop"`). 409 when a tap doesn't apply now (a cap, one still open, a Bot made again on the slug, Always allow on a handoff whose text OpenBots marked), 503 without the worker. Phone scopes: the reads `read`, `pause` `limits` (it only narrows), every tap and the settings `admin`

### `GET /v1/search/rooms?q=<text>&limit=<1-50>`

Message search in the group chats (`roomsApi.mjs`; `roomStore.mjs` `searchRoomLogs`): their lines live in the room logs (`<state>/control/rooms/<slug>/log/*.jsonl`), not on the server, so the Bot-chat search can't see them. Answers `{ results, truncated }`: each hit `{ room, roomName, id, kind, author, at, snippet }`, newest first, `kind` `owner` | `reply` | `handoff` (events are the room's own words and never match), `author` `{ kind: "owner" }` | `{ kind: "bot", slug }` | `{ kind: "person", name }` (bridged) | `{ kind: "system" }` from the log line's author, and `snippet` about 160 characters around the first match, whitespace folded, `…` where cut. The match is plain text in any case: the query is never a pattern. Bounded: `q` 2-200 characters after trimming (400 otherwise), `limit` 1-50 (default 20), the newest 60 day files of each room and 64 MiB read in all (`truncated: true` when the budget stopped it). It reads only the rooms' own log files through fsguard (a link, a hard-linked file or a file that isn't regular is skipped), and a room whose files don't read is left out. Not under `/v1/rooms/`: a room named "Search" has the slug `search`, and `GET /v1/rooms/:room` would be shadowed. 503 without the room host. Phone scope `read`, the room log's: a phone may search what it may read. bot-web: `features/search/useRoomSearch.ts`.

### `GET`/`PUT /v1/owner` `{ name }`

The owner's name, Settings › General › Your name (`ownerApi.mjs`, `<state>/control/owner.json` 0600; bot-web `~/lib/owner`): `{ name: string | null }` (plus `openBotMade: true` once this install's first Bot was made: a state saved with `firstRun` writes `<state>/control/openbot-made.json`, so a new browser never makes OpenBot by itself again after it is deleted), one for the install so the phone and the computer agree; PUT trims, collapses whitespace, makes blank null, refuses over 60 characters or a control character (400 `BAD_REQUEST`). Unset, the app shows the computer's short name. Phone scopes: GET `read`, PUT `admin`

### `GET`/`PUT /v1/owner/bring-in` `{ answer }`

The answer to the first run's offer to bring in from Claude Code and Codex (`ownerApi.mjs`, `<state>/control/bring-in.json` 0600; bot-web `features/chat/firstRunImport.ts`): `{ answer: "not_now" | "brought" | null }`, one for the install, so a second browser, or one whose storage was cleared, isn't asked again. PUT takes `"not_now"` or `"brought"` only (400 `BAD_REQUEST` for anything else, null included: nothing clears it), and `"brought"` stays once given (a later `"not_now"` answers `"brought"`). A browser's own answer from before this route (localStorage, per Bot) still counts while the launcher has none, and the computer then records it here once. Phone scopes: GET `read`, PUT `admin`, as the name's

### `POST /v1/import/scan` `{}`, `GET /v1/import/ledger`, `POST /v1/import/runs` `{ id, at, made }`, `DELETE /v1/import/runs/:id[/made]` `{ keys }`, `POST /v1/import/notes` `{ slug, path, contents, line }`, `POST /v1/import/notes/remove` `{ slug, path, integrity, line }`

Bring in from Claude Code and Codex (docs/design/import.md; `importApi.mjs`, the reader `importReader.mjs`). The scan reads the owner's agent homes once, read-only (`importHomes`: `~/.claude` or `$CLAUDE_CONFIG_DIR`, `~/.claude.json`, `~/.mcp.json`, `~/.codex` or `$CODEX_HOME`, `~/.agents/skills`; 409 `NOT_ISOLATED` for one inside OpenBots' state or a live T3 home), only the places the design's table names, each file by its real path inside the home, a regular file under its cap, never a secret place; and answers bot-kit `readSources`' `ImportScan`: no raw file, `~/.claude.json` and `config.toml` only as the names and kinds parsed out of them. The ledger (`<state>/control/import.json`, 0600, atomic) keeps each run's `made` entries (bot-kit `MadeEntry`, checked strictly: 400 `BAD_REQUEST`); a POST with an id already there adds its entries (one per key and slug), at most 50 runs (the oldest go) of 400 entries; a DELETE answers the ledger (404 for an unknown id). `notes` writes a memory note into a Bot's folder (`memory/imported/<name>.md`; 409 when the file is there, 403 through a link) and adds its line to MEMORY.md → `{ path, integrity }`; `notes/remove` removes it only while its contents still match `integrity` (`{ removed: false, reason: "changed" | "missing" }` otherwise) and removes the line either way. Phone scopes: all `admin`, and every handler refuses a phone or a remote request (403 `local_only`). A dev launcher reads `OPEN_BOTS_TEST_IMPORT_HOME` instead of the owner's home ([Environment](environment.md)).

### `GET /v1/routines/clock` / `PUT /v1/routines/clock` `{ timeZone }` / `PUT|DELETE /v1/routines/clock/:taskId`

The routine clock (`src/limits/clock.mjs`, docs/hld/routine-proposals.md): the server's zone, the install's (the owner's; the first browser that sees none sets it), and each routine's record (bot-kit `RoutineClockEntry`: its wall time and zone, a once routine's state, the proposal card it came from). bot-web saves a record with every routine it saves (`~/lib/routineClock` `saveRoutine`)

### `POST /v1/routines/clock/claims` `{ source }`, `POST /v1/routines/clock/claims/release` `{ source }`

Claim a proposal card before creating its routine: one tab at a time (409 `claimed`), never twice (409 `created`); a failed create gives the card back

### `GET /v1/limits` / `PUT /v1/limits` `{ defaults: { runsPerDay?, weightedTokensPerDay? } }`

The cap on automatic work (bot-kit `limits` `LimitsOverview`): the launcher's `timeZone`, `day`, `resetsAt` (next local midnight), `defaults` (48 runs, no token cap), `worker` (`running`/`starting`/`error`/`off`), and every Bot's status

### `GET /v1/bots/:botId/limits` / `PUT …` `{ runsPerDay?: n|null, weightedTokensPerDay?: n|null|"default", resume?, acknowledge? }`

One Bot (`BotLimitsResponse`): `limits`, `override`, `today` (automatic and manual runs, weighted tokens), today's `pause` (which routines, T3 `updatedAt`), `events`, `armedSince` per routine (for missed slots). `acknowledge` = Keep paused; `resume` = Raise and resume (409 `still_over_cap` while the cap is at or below today's count, 409 with nothing paused, 503 without T3, 404 for a Bot the launcher has no state for). Entries carry the Bot's `identity` (bots.mjs `botIdentity`, as connector archives), so a new Bot on a deleted one's slug never inherits them

### `DELETE /v1/bots/:botId/limits`

`{ removed: { config, ledger } }`: drops a deleted Bot's caps and counts (bot-web's `deleteBot`, after its connector state; a failure doesn't stop the delete)

### `POST /v1/pairing/tickets` `{}` / `POST /v1/pairing/redeem` `{ ticket }`

A pairing link's one-time ticket (`control/tickets.mjs`): minted with the master token (local only, `device:mint`) as `{ ticket: "obt_…", expiresAt }` (60 s, memory only, a restart voids it); redeemed with no bearer (a local request, JSON, an allowed Origin or none) once for `{ controlToken }`. 410 `ticket_used` / `ticket_expired`, 401 `bad_ticket`

### `POST /v1/pairing/browser-requests` `{}`, `POST /v1/pairing/browser-requests/collect` `{ id, secret }`, `POST /v1/pairing/browser-requests/withdraw` `{ id, secret }`, `GET`/`DELETE /v1/pairing/browser-requests`, `POST /v1/pairing/browser-requests/approve` `{ code }`

Connect this browser without a terminal (`control/pairingRequests.mjs`; bot-web `ConnectBrowser.tsx` and `BrowserRequests.tsx`). An unpaired browser on this computer asks with no bearer: a local request, an allowed bot-web Origin (no Origin: 403 `browser_only`; through remote access: 403 `local_only`), JSON. It gets `{ id, secret, code, expiresAt }`: a 6-character code (`K7Q-2M4`, 30 bits) to show, 5 minutes, memory only, at most 3 waiting and 10 asks a minute in total (429 `too_many` / `rate_limited`). Its page finds the launcher in this origin's `/openbots.json` `controlUrl` (loopback answers only; Vite reads `OPEN_BOTS_CONTROL_PORT`). The computer's own token (`device:mint`: never a phone, never a remote request) lists the waiting requests (`{ requests: [{ id, origin, agent, createdAt, expiresAt }] }`, never a code; a stream topic), approves the one whose code the owner typed (409 `bad_code`; 5 wrong codes void every waiting request, `codes_voided`), or says Not now to all (`{ declined }`). The asking page collects with its secret from the Origin it asked from: 202 `{ state: "waiting" }`, then once approved `{ state: "approved", link }`, a `/pair?host=…&control=…#token=…&controlTicket=…` path on its own origin with a 2-minute server pairing (`auth pairing create --label bot-web`, minted then, only while this install's server holds its port: 503 `pairing_failed` otherwise, the approval kept) and a 60-second ticket, redeemed as a printed link's is. The request ends there: a replay is 401 `request_unknown` (also another secret or Origin), 410 `request_expired`, 403 `request_declined`. The computer's list names a request only once its page has collected it (it shows the code and polls every 1.5 s), and a waiting request whose page has not collected for 20 s (`ALIVE_MS`: closed, navigated away, or never got the answer) ends as expired, so nobody is asked to type a code no screen shows; this never lengthens the 5 minutes. The asking page withdraws its own request with the same proof as a collect (its secret, from the Origin it asked from; no bearer, local, JSON): `{ withdrawn }` (false when it had ended), 401 `request_unknown` for any other secret, id or Origin, so no browser withdraws another's. bot-web does it when this tab is signed in another way (a printed link, another tab), when its code screen goes away for good, and when an ask comes back after its screen went.

Why it holds: anyone who can reach 127.0.0.1 can ask (another local program can forge an Origin), so an ask grants nothing; another site's page is refused by the Origin check and a rebinding page by the Host check. Only the code typed where OpenBots is already signed in on the computer approves, typed rather than compared and clicked, so a request nobody there made isn't approved by a stray click. Only the asker holds the secret that collects. What it doesn't stop: a person tricked into typing a code that another local user's program asked for and shows them (phishing with a foothold on the same machine; the printed link has a like risk, its ticket readable in an opener's argv).

### `POST /v1/devices/codes` `{ label? }`

Remote access (docs/hld/phone-loop.md §7.6, §7.10): a phone claim code `{ code, expiresAt, link }` (12 Crockford characters, one use, 10 minutes, ≤ 5 open, memory only; 5 wrong tries void all). The master token on a local request only; 409 `remote_off` while remote access is off

### `POST /v1/devices/claim` `{ code, label }`

No bearer: a remote request (the owner's login) with the remote web Origin (or, from the OpenBots app, none: a native client, `X-OpenBots-Client: native` and no `Sec-Fetch-*`, makes a `kind: "native"` device with `origin: null`, whose token then works only from a native client, devices.mjs `deviceMayCall`, test/nativeDevices.test.mjs), JSON, 10 a minute in total: `{ device, controlToken: "obd_<id>.<secret>", server: { url, pairingCode } }` (a 2-minute pairing with `orchestration:read` and `orchestration:operate` only, labelled `openbots-device:<id>`). 401 `bad_code` / `codes_voided` / `device_gone` (signed out while its pairing was being made)

### `GET`/`DELETE /v1/devices/self`, `POST …/self/renew`, `POST …/self/renewed`

This credential: `{ device, scopes, local, remote, renewDueAt }` (the master token: `device: null`, every scope) / Sign out this phone / a fresh pairing and a rotated token (the old one works 2 minutes or until the new one is used) / revoke the sessions from before the renewal

### `GET /v1/devices`, `DELETE /v1/devices`, `DELETE /v1/devices/:id`

`admin`: the phones; Revoke all phones (voids codes); Revoke one. A revoke removes the record, its Web Push subscriptions and its server sessions (by label): `{ revoked, sessionsRevoked, sessionsProblem }`

### `GET /v1/remote`, `GET /v1/remote/setup`, `POST /v1/remote/check`, `POST /v1/remote/on`, `POST /v1/remote/off`

`admin`: `{ state, host, ports, owner, urls, verifiedAt, off, problem, devices, gate, router, layout, turnOn }`; what Tailscale still needs, read without changing it (`remote/tailscale.mjs` `tailscaleReadiness`: `{ ready, code, problem, host, owner, others }`, `code` one of `not_installed`, `not_running`, `no_json`, `logged_out`, `no_magicdns`, `no_https`, `tagged`, `no_owner`, `serve_denied`, `serve_unreadable`; a stream topic, read at most every 3 s); a check now (the supervisor's re-verification); off. **On** (`device:mint`: the computer's own token on a local request, never a phone's) runs `openbots url`'s own flow in the supervisor (`remoteCli.mjs` `turnOn` in process, `remote/turnOn.mjs`): read Tailscale, the one `tailscale serve --bg` mapping, the self-test through the tailnet name, then `on`. One at a time (409 `turning_on`); `turnOn` `{ state: idle|running|done|failed, phase: tailscale|serve|check, error: { message, word }, warning }` follows it. A record from before keeps its loopback ports and, when still free, its address. The switch in Settings › Computer shows `state` only, never what was tapped

### `GET`/`PUT /v1/bots/:bot/computer`, `GET …/computer/frame?after=N`, `POST …/computer/input`, `GET …/computer/shots/:name`, `DELETE …/computer/profile`

A Bot's own browser (docs/hld/computer-use.md, `computerApi.mjs` on the supervisor's host; 503 without one): status `{ enabled, running, url, site, title, controller, signedIn, pending (never a token), steps (last 50), unready }` (`unready`: while it isn't running, the first part a browser lacks here, `{ code: no_sandbox_tools|no_browser|no_driver, message }` naming the next step, else null; `no_browser` also carries `install: { phase: idle|downloading|unpacking|ready|failed, receivedBytes, totalBytes, failure: { reason, message, next } | null }`) / On-Off `{ enabled }` through `computer/enable.mjs` (`admin`) / a ≤25 s frame long-poll: 200 `image/jpeg` with `x-frame-seq`, `-width`, `-height`, `x-controller`, 204 nothing newer, 409 off or not open; it ends when the client goes or the API closes / a strict `ComputerStreamInput` (Take over, Give back, pointer, keys, text, and the owner's navigate, back, forward, reload, viewTab, closeTab, closeBrowser: `computer` scope; 409 `not_in_control`) / a chat screenshot `<id>.jpg` (`image/jpeg`, nosniff, CSP sandbox) / Sign out of every site (`computer`)

### `POST /v1/computer/browser/install`

Installs the browser every Bot's computer runs (`computer/browserInstall.mjs`: T3's pinned headless shell, one https GET from storage.googleapis.com, size and sha256 checked before the archive is read, unpacked safely into `<t3Home>/tools/chrome-headless-shell/<platform>/<version>/`), or joins the install under way. Body `{}` (any field is a 400: the address is the pin's, never the caller's). Answers `{ install }` as above; progress then comes with each Bot's computer status, and readiness is read again at once when it is in place. Scope `admin`: 403 `local_only` to a phone. 503 without a computer host.

### `POST /v1/bots/:bot/computer/downloads/:id/save`, `DELETE /v1/bots/:bot/computer/downloads/:id`

A download from the Bot's browser waits in its quarantine (`<state>/computer/<bot>/downloads/<id>`, listed in the status's `downloads`): Save copies it into the Bot folder's `downloads/` under a unique name, 0600 (`{ saved: "downloads/<name>" }`); Delete removes it from the quarantine. Scope `computer`

### `GET /v1/bots/:botId/spec`, `GET /v1/bots/:botId/memory`

`read`: bot.json `{ contents }` and the memory files `{ files: [{ path, size }] }` of a Bot folder, regular files only, never through a link (a phone's server session can't read files)

### `GET /v1/channels`, `GET /v1/channels/:surface/manifest?profile=&name=`, `PUT …/:surface/tokens` `{ appToken, botToken }`, `PUT /v1/channels/:surface` `{ enabled?, botId?, profile?, notify?, session?, disclaimer?, transitAccepted? }`, `POST`/`GET`/`DELETE …/pairing`, `POST …/pairing/confirm` `{ userId }`, `GET …/held?link=`, `POST …/session` `{ link?, held?, keys? }`, `POST …/test`, `POST …/takeover`, `DELETE /v1/channels/:surface`, `GET …/messages?bot=`

Channels (docs/hld/channels.md, `channels/api.mjs`; surfaces `slack` and `telegram` (M2: `PUT …/telegram/tokens` `{ botToken }` checked with `getMe`, saved to `secrets/telegram.json`, fingerprint `<bot id>:…3f9a`; no manifest (404); the view adds `files`, `startLink` (`https://t.me/<bot>`) and the principal's `userName`; `POST …/pairing` adds `startLink` with the code; Disconnect is `revoked: "skipped"` with BotFather's /revoke step; `profile` is Slack's only (400 `one_profile`), `files` Telegram's only); both views add `reachable` (the router's list: `PUT … { reachable: [botId…] }`, ≤ 20 saved Bots, 404 `no_bot`; set here only, a message can switch among it, never add), `active` (who the router points at, when not the bound Bot) and `chats` (one per Bot))): the Slack view (`SlackView`: fingerprints `xoxb-…3f9a`, never a token; the bound Bot (`gone` once it was deleted: what the DM sends is then held for the next Bot, one line says so, and deleting a Bot removes its `chats.json` binding and `words.json` words), the principal, pairing, `workspaceMismatch`, session, gateway state, counts), the two manifests (`createUrl` = Slack's one-click link), tokens checked with Slack (`auth.test`, `apps.connections.open`) then saved to `channels/secrets/slack.json` (0600; 422 `bad_app_token`/`bad_bot_token`, 502 `network`), settings (409 `no_tokens`/`transit_required`/`no_bot`/`not_paired` to turn on; 400 `never_locked_down`), a 6-digit pairing code (10 min, one use, 5 wrong burn it, only from the tokens' own workspace (or its Enterprise Grid organization; a code from another one is a `foreign-code` journal line the pairing step names as `pairing.foreignAt`, never counted); the code is in the POST's answer alone: only its salted hash is stored), Confirm (the candidate becomes the owner, the session arms, Slack turns on when the Bot and the box are set), re-arm (a signed one-use 10-min link from the DM with the caller's own bearer, or without one from this computer only: 403 `link_required`, 400 `bad_link`; re-arming voids every unused link; what waited is listed first by `GET …/held` (`{ messages, defaultChoice }`, the link not spent) and runs only with `held: "send"` (with `keys`, the ones the owner was shown: only those move, `remaining` the rest); `discard` drops it, no choice discards on the workspace-approved profile and is 409 `held_choice_required` on the full one), a test line, "Use this computer" (a stood-down gateway takes over), Disconnect (`auth.revoke` through the gateway, the surface's state wiped, `steps` at Slack; `audit.jsonl` stays), and the channel chat's delivered message ids with the owner's words (bot-web's "via Slack"). Scopes: reads `read`, the re-arm and the held list `approve`, the rest `admin`; every route is in the §4.1 route-completeness table (`test/channels-routes.test.mjs` fails on an unclassified one). `DELETE /v1/channels/:surface` answers 500 `not_wiped` when the tokens or the pairing are still on disk afterwards.

### Remote requests and scopes

**Remote requests and scopes** a request is remote when its Host is the remote launcher name or it
carries a Tailscale or X-Forwarded header; it needs remote access on, the owner's
`Tailscale-User-Login` (absent: 403), the remote web Origin only, and a device token bound to that
Origin (the master token: 403 `local_only`). Every route's scope is in `control/scopes.mjs`; a
phone (every scope but `admin` and `device:mint`) gets 403 `{ code: "local_only", error: "Change
this on your computer." }` for the rest, and field rules on `PUT …/state`, `PUT /v1/notifications`
and `PUT …/limits`. **One origin (v0.4 M4, remote.json `layout: "one-origin"`):** Tailscale Serve
maps one port to the router (`src/remote/router.mjs`, 127.0.0.1:4778, held by the remote manager
like the gate), which hands `/v1/*` to this API, the server's paths (`/.well-known`, `/oauth`,
`/api`, `/ws`, `/mcp`, any case or encoding) to the gate and the rest to the static server, in
process, after the gate's own `canonicalTarget` (it refuses what the gate refuses, and adds no
authority). `ports.web/server/launcher` are then one port, so every URL a reader builds is the one
origin. A browser sends no Origin on a same-origin GET: there only (one origin, the remote name),
`Sec-Fetch-Site: same-origin` stands for the remote web Origin a device token is bound to.

```ts
const control = launcherControlClient();             // the active server's launcher; null without a token for it
const info = await control?.ensureBotsProvider();     // { configDir, sandbox, mcpServers, loginCommand, … }
if (info?.ok) await runCommand(t3.bots.ensureProviderInstance, { environmentId, configDir: info.value.configDir });
```
