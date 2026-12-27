# Environment variables

Every `OPEN_BOTS_*` variable the launcher, the scripts and bot-web read, and the per-host settings file.
`node scripts/check-env-docs.mjs` (part of `npm run check`) fails when the code reads a variable this
page doesn't name, or this page names one no code has any more.

## Environment variables

**Environment variables** all use the `OPEN_BOTS_` prefix: `OPEN_BOTS_WEB_PORT`,
`OPEN_BOTS_SERVER_PORT` (older name `OPEN_BOTS_T3_PORT`), `OPEN_BOTS_CONTROL_PORT`, `OPEN_BOTS_DEV_DIR`, `OPEN_BOTS_HOME`,
`OPEN_BOTS_SERVER_HOME` (the server's data; older name `OPEN_BOTS_T3_HOME`: both old names keep
working, help and errors say the new ones, and an old and a new one set to different values are
refused, env.mjs `ENV_ALIASES`; a QA script that clears one clears both). `OPEN_BOTS_DEV_DIR` and
`OPEN_BOTS_HOME` take a full path only (a relative one is refused with BAD_SETTING, paths.mjs
`resolveLayout`), and a folder that can't be the state folder (a file, or one the user can't
write in) is said as BAD_SETTING before anything reads it (paths.mjs `assertUsableRoot`). `OPEN_BOTS_GLIBC_DIR`, `OPEN_BOTS_PATCHELF`, `OPEN_BOTS_GLIBC_COMPAT`,
`OPEN_BOTS_GENTLE`, `OPEN_BOTS_EXPECTED_T3_VERSION` (QA: a Vite dev build pretends another
pinned T3, to see the version-skew states), `OPEN_BOTS_SERVICE_WORKER=0|1` (the installable app's
worker; default on for `openbots start`, off for a dev stack), `OPEN_BOTS_WEBPUSH_TEST_SERVICE`
(a DEV launcher only: QA's simulated push service, `http://127.0.0.1:<port>`, never a launcher port
or 3773/3774; never set it on the shared stack), `OPEN_BOTS_DEV_REMINDER_DELAYS_MS` (a DEV launcher
only: QA's short reminder delays, e.g. `15000,30000`, instead of 15 min and 2 h),
`OPEN_BOTS_DEV_PRESENCE_IDLE_MS` (a DEV launcher only: the presence idle limit, 5 s to 2 min),
`OPEN_BOTS_DEV_CATCH_UP_AFTER_MS` (a DEV launcher only: Catch up on start's "more than 12 hours
behind", 1 min to 12 h, for routine-calendar-e2e's fresh routines),
`OPEN_BOTS_DEV_FAKE_RULE_OFFERS=1` (a DEV launcher only: dock-e2e's "Always allow" offers on the
fake agent's cards; offers only, a rule is still made from claude-bots cards alone),
`OPEN_BOTS_DEV_FAKE_COMPACT=1` (a DEV launcher only: fresh-start-e2e's Tidy up on the fake agent;
T3 can't compact on an ACP agent, so that turn fails in the server, only the send is tested),
`OPEN_BOTS_DEV_SLACK_TEST_SERVICE` (a DEV launcher only: the stub Slack's origin, exactly
`http://127.0.0.1:<port>`, scripts/qa/stubs/slack.mjs; the channels gateway's only non-Slack host),
`OPEN_BOTS_DEV_TELEGRAM_TEST_SERVICE` (the same for the stub Telegram Bot API, scripts/qa/stubs/telegram.mjs;
the Telegram gateway's only host but `api.telegram.org`),
`OPEN_BOTS_DEV_CHANNEL_FAULTS=crash-before-ack` (a DEV launcher only: a gateway exits once after a
journal write and before its ack (Telegram: before the offset moves), the e2es' crash checks),
`OPEN_BOTS_DEV_CHANNEL_SESSION_MIN_MS` (a DEV launcher only: the channel session's shortest limit,
1000-60000 ms instead of a minute, channels-e2e's session clock), `OPEN_BOTS_DEV_CHANNEL_LOOPBACK_LINKS=1`
(a DEV launcher only: continue and card links to this computer's loopback web app; a prod launcher
never posts one),
`OPEN_BOTS_DEV_AWAY_DECLINE_MS` (a DEV launcher only: 1 s to 1 h, the wait before a routine's or a
channel chat's card is declined while nobody is there, [Honest routines](routines.md)),
`OPEN_BOTS_VITE_WATCH=0` (bot-web's Vite dev server without a file watcher: an e2e that serves the
sources once, on a host whose inotify instances are all taken). Host-specific settings
(FOUNDATION.md §11l; path lists `:`-separated, relative to `$HOME` or absolute):
`OPEN_BOTS_HOME_POINTERS` (`NAME=path,…`: extra env pointers on Bot sessions under the dedicated
`$HOME`, set only when the target exists and the server's env lacks `NAME`),
`OPEN_BOTS_PROVIDER_ENV` (`NAME=value,…`: extra env for `claude-bots` and `codex-bots`, e.g. a
wrapper's own switches), `OPEN_BOTS_SECRET_DIRS` (extra host secret dirs read-denied to Bots),
`OPEN_BOTS_LIVE_T3_DIRS` (other live T3 installs the launcher refuses and Bots never write; `~/.t3`
always), `OPEN_BOTS_CODEX_NATIVE` (the native Codex binary when the `codex` on PATH is a wrapper whose binary the launcher can't see by itself; it overrides what is seen while it runs),
`OPEN_BOTS_DENY_MCP` (comma-separated MCP server names the host slips into every session: denied
by name, and a disabled placeholder in codex-bots' config.toml), `OPEN_BOTS_CLAUDE_NATIVE` (the
offline verify scripts' native Claude binary when the `claude` on PATH is a wrapper). A host keeps
its own in `<root>/config/host.env` (0600, `NAME=value` lines, never committed): applied on every
launcher command, over the shell's values (any name but `OPEN_BOTS_HOME`/`OPEN_BOTS_DEV_DIR`;
`serviceEnv.mjs` `HOST_LAYOUT_VARIABLES`, e.g. `OPEN_BOTS_DEDICATED_HOME`, re-resolve the layout); `openbots status` prints how many it applied and from which file, `status --verbose` `settings from <file>: <names>` (only when it applied some). The
offline verify scripts take `OPEN_BOTS_CLAUDE_NATIVE` and `OPEN_BOTS_CODEX_NATIVE` from it when
the shell lacks them (`scripts/lib/hostSettings.mjs`; the dev root's file, else the installed one's).
**The two `*_NATIVE` names are hints, never the only truth** (a version manager keeps
`…/tools/<name>/<version>/<binary>` and deletes the old version on every update): paths.mjs
`resolveNativeBinary` uses the hint while it is a trusted executable, else the same name in the
newest sibling version dir (numeric compare), else what the PATH wrapper is seen to run, else the
provider's installer (Claude's `~/.local/share/claude/versions`); never a `#!` script, a file
not named as the provider's own, or one in a dir others can write. Launcher and verify scripts
share it (codexVerify.mjs `codexNativeResolution`, nativeHints.mjs); `openbots status`, the
launcher's `/v1/codex-bots` `native` and readiness (`codex-native`, the Codex approvals row:
warning while one was found, error naming the setting when none was) say "Codex: using 0.166.0
(the configured 0.165.0 is gone)"; the Codex stamp follows the binary used (a fallback version is
"not verified yet" until its suite passes). OpenBots never writes host.env.

## The rest, by what reads them

The variables above are the ones a person sets most. These are every other `OPEN_BOTS_*` name in
`apps/`, `packages/` and `scripts/`. A name marked internal is set by one of our programs for its
own child: never set it yourself.

The launcher:

- `OPEN_BOTS_DEV=1`: the same as `--dev` (`bin/openbots.mjs`). The desktop app's dev build sets it.
- `OPEN_BOTS_SERVER_MARK` (internal): a random value each supervisor gives the server it starts, so that everything
  under that server carries it. `openbots stop`, `restart` and `uninstall` end a sandbox helper that waits for good,
  or the sleep an agent's systemd scope was held with, only when it carries the value recorded in `<state>/run/server-marks.json` (`stuckHelpers.mjs`). One set in your shell is dropped.
- `OPEN_BOTS_DEDICATED_HOME=0`: T3 and every Bot session run with the user's own `$HOME` instead of `<state>/home` (paths.mjs `dedicatedHomeEnabled`; [Rules](rules.md)).
- `OPEN_BOTS_BIN_DIR`: where `openbots setup` puts the `openbots` command (default `~/.local/bin`, install.mjs `defaultBinDir`). `install.sh` reads it and `OPEN_BOTS_HOME` too, and refuses either outside `$HOME`.
- `OPEN_BOTS_RELEASE_TEST_BASE_URL`: tests only. A copy of the GitHub release site on this computer, exactly `http://127.0.0.1:<port>` (anything else is refused: `install.sh` exits 1, `openbots update` says `BAD_SETTING`), with GitHub's URL shapes: `<base>/releases/latest`, `<base>/api/releases?per_page=30`, `<base>/releases/download/v<version>/<asset>`, and `<base>/node/<tarball>` for install.sh's pinned Node (still checked against the sha256 it pins). Unset, both use https to GitHub (update.mjs `releaseSource`; `scripts/qa/release-server.mjs` serves one).
- `OPEN_BOTS_CACHE_DIR`: the download cache for the server archive, Executor and the glibc compat (else `$XDG_CACHE_HOME/openbots`, else `~/.cache/openbots`; compatFetch.mjs `cacheDir`).
- `OPEN_BOTS_SERVER_ARCHIVE`: the chat server's release archive from a file, as `--server-archive`, checked against `t3-pin.json` (serverFetch.mjs).
- `OPEN_BOTS_EXECUTOR_ARCHIVE`: Executor's release archive from a file, checked against `executor-pin.json` (executorFetch.mjs).
- `OPEN_BOTS_EXECUTOR_PORT`: the managed Executor's port, read by a first setup only (the launcher's start or the web app getting apps ready, `openbots setup`, `openbots executor setup`): exactly that port on 127.0.0.1, refused when taken or not a port, as `--executor-port` (which wins). Unset, a launcher on the default server port 4773 takes 4399 (dev) or 4312 (prod), and one on another server port that default moved by as much (a dev stack on 6175: 5801), or the next free port up (control/executor.mjs `executorFirstPort`). The port is then kept in `<state>/control/executor.json`: only `openbots executor setup --executor-port N` moves it.
- `OPEN_BOTS_EXECUTOR_COMPAT=0|1`: run Executor on OpenBots' own glibc never or always (default: only on a glibc too old for it; control/executor.mjs).
- `OPEN_BOTS_APPS_ALLOW_LOCAL=1`: Add your own API may use addresses on this computer and on private networks (loopback, 10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7), and `http://` for them, for an API you're developing. Off by default; OpenBots' own ports stay refused. Read by the launcher's control API on each add (control/customApps.mjs `localAppsAllowed`; [Connectors](connectors.md)).
- `OPEN_BOTS_TAILSCALE`: the `tailscale` command when it isn't on `PATH`.
- `OPEN_BOTS_SHORT_TMP_DIR`: on macOS, the folder for the short Bot temp root when `<root>/bot-tmp` is too long for Claude (default `/private/tmp`, paths.mjs `botTmpRoot`). The launcher's tests set it.
- `OPEN_BOTS_NODE` (internal): the `node` the launcher hands to programs it doesn't start itself (an MCP server's or a hook's command, the service, the Bots' `node`) when it runs on the desktop app's Electron: `<state>/node/bin/node`, a script that sets `ELECTRON_RUN_AS_NODE` itself (env.mjs `nodeCommand`, install.mjs `writeNodeShim`). Unset on a plain Node install.
- `OPEN_BOTS_CLAUDE_SETTINGS`: the Claude Code settings file whose `env` provider variables the Bots get (default `$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`; sandbox.mjs `ownerProviderEnvironment`). The launcher's tests point it at none, so they never read the owner's.
- `OPEN_BOTS_SETUP_CHANGES` (internal): `openbots setup` hands the installed copy the list of what it changed, as JSON.
- `OPEN_BOTS_SERVICE_DEFAULT=on`: tests only. `openbots setup` turns the always-on service on without being asked only for an installed copy in the login user's own `~/.openbots`; this lets a test that brings a fake service manager on PATH count as one (a checkout, a throwaway `HOME`, a state dir of its own). A dev stack and CI still never get it (service.mjs `defaultServiceRefusal`).

A dev launcher only (QA):

- `OPEN_BOTS_DEV_CLAUDE_RELEASES=http://127.0.0.1:<port>`: a dev launcher's Connect Claude downloads from this stand-in release host (Claude Code's layout: `/stable`, `/<version>/manifest.json`, its signature `manifest.json.sig`, `/<version>/<platform>/claude`) instead of `downloads.claude.ai`. Only on 127.0.0.1; a release launcher ignores it (`scripts/qa/connect-claude-e2e.ts`).
- `OPEN_BOTS_DEV_CLAUDE_RELEASE_KEY=<file>`: the armored OpenPGP public key that stand-in host's manifests are signed with (`providerInstall.mjs` `releaseKey`). Only for a host on 127.0.0.1; Claude Code's own host always uses the key pinned in the source.
- `OPEN_BOTS_DEV_EXECUTOR=fake|unsupported` and `OPEN_BOTS_DEV_EXECUTOR_SETUP_MS` (default 2400): Turn on apps sets up the fake Executor, or answers as an old glibc ([Connectors](connectors.md)).
- `OPEN_BOTS_DEV_APP_ICONS_URL`: app icons from a local stand-in (`scripts/qa/fake-executor-http.mjs` `iconsUrl`) instead of the catalog's host.
- `OPEN_BOTS_DEV_EVENTS_INTERVAL_MS`: how often event triggers look, 2 s to 10 min ([Routines](routines.md)).
- `OPEN_BOTS_DEV_PROACTIVE_INTERVAL_MS`: how often the morning brief and check-ins look, 2 s to 10 min, the first look one interval after start (docs/design/proactive.md). Its clock is `POST /v1/proactive/look {at}`, a dev launcher only.
- `OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW`: how many room turns in a row may carry no token counts before the room pauses. The fake agent's ACP turns report none ([Bots](bots.md), Rooms).
- `OPEN_BOTS_DEV_TAILNET_ADDRESS`, `OPEN_BOTS_DEV_TAILNET_CA`: where remote access's self-test resolves the tailnet name, and a PEM file it trusts (remoteCli.mjs; remote-e2e's fake Serve).
- `OPEN_BOTS_TEST_IMPORT_HOME`: an absolute folder that Bring in from Claude Code and Codex reads as the home instead of the owner's, ignoring `CLAUDE_CONFIG_DIR` and `CODEX_HOME` (control/importReader.mjs `importHomes`). Tests and QA point it at a fixture home (`node scripts/lib/importFixtures.mjs <dir>`, outside the state dir: a home inside it is refused). A prod launcher ignores it.
- `OPEN_BOTS_TEST_DEFAULT_PORTS=<server>,<web>,<control>`: tests only. The ports an install uses when nothing else names them, instead of 4773, 5174 and 4779 (ports.mjs `defaultPorts`), so a test of a first start on a machine whose usual ports are taken holds ports of its own, never another stack's (`apps/openbots/test/firstStartPorts.test.mjs`). They are still defaults: a first start moves a taken one, and 3773 and 3774 are refused as every port is (NOT_ISOLATED). A value that isn't three ports is BAD_SETTING.
- `OPEN_BOTS_COMPUTER_TEST_ALLOW`: lets a test's fixture servers on loopback through a Bot computer's proxy (computer/proxy.mjs `effectiveTestAllow`).

Processes the launcher starts:

- `OPEN_BOTS_COMPUTER_SOCKET`: the computer MCP server's host socket, as `--socket` (computer/mcp.mjs).
- The fake agent (`packages/fake-agent/src/main.ts`): `OPEN_BOTS_FAKE_CHUNK_DELAY_MS` (between streamed chunks, default 35), `OPEN_BOTS_FAKE_DEFAULT_SCRIPT` (the script for plain prompts, default echo), `OPEN_BOTS_FAKE_SCRIPT_DIR` (more script folders, path-delimited), `OPEN_BOTS_FAKE_STATE_DIR` (where it keeps each session's history: a dev stack's server gets `<state>/fake-agent` unless the launcher's own environment names one; alone, the temp dir), `OPEN_BOTS_FAKE_TRACE_DIR` (one JSON line per ACP message in and out) and `OPEN_BOTS_FAKE_RESUME=1` (as `--resume`).

bot-web, the phone app and the desktop app:

- `OPEN_BOTS_DEFAULT_SERVER_URL`: the server Vite's `/openbots.json` names (default `http://127.0.0.1:4773`, `apps/bot-web/vite.config.ts`).
- `OPEN_BOTS_CONTROL_PORT` (the launcher's, above) also sets the `controlUrl` Vite's `/openbots.json` names (default 4779): where an unpaired browser asks to connect with a code.
- `OPEN_BOTS_WEB_VERSION`: the version `npm run pack` bakes into the build and `openbots-build.json` (`scripts/lib/webVersion.mjs`).
- `apps/bot-mobile`: `EXPO_PUBLIC_OPENBOTS_QA_DRIVER=http://127.0.0.1:<port>` (Expo inlines only `EXPO_PUBLIC_*` names, so this one breaks the prefix rule): Metro bundles the simulator QA driver (`src/dev/qa.ts`, steps from `scripts/qa-driver.mjs`) only when it is set; a release build never has it (apps/bot-mobile/README.md, "QA in the simulator").
- `apps/desktop`: `OPEN_BOTS_DESKTOP_WEB_PORT` (the dev build's bot-web Vite, default 5174), `OPEN_BOTS_DESKTOP_NODE` (the Node that runs the dev launcher), `OPEN_BOTS_DESKTOP_USER_DATA` (Electron's user data folder), `OPEN_BOTS_DESKTOP_QUICK_ASK` (Quick Ask's shortcut until one is set in Settings, which `desktop.json` in the user data folder keeps; default `Alt+Shift+Space`; a value `src/settings.mjs` `parseAccelerator` refuses is ignored) and `OPEN_BOTS_DESKTOP_QA=1` (a dev build's QA hooks for `apps/desktop/scripts/qa.mjs`). A packaged app reads `OPEN_BOTS_DESKTOP_USER_DATA` too (`scripts/launchCheck.mjs` sets it) and `OPEN_BOTS_DESKTOP_NO_URL_SCHEME=1` (it does not make itself the `openbots://` handler: a launch check on macOS sets it, since LaunchServices keeps that choice in the account's own preferences whatever `HOME` says; `src/deepLink.mjs` `registersUrlScheme`), and on Linux `APPIMAGE` (set by an AppImage's runtime: the app then unpacks its launcher runtime under `$XDG_DATA_HOME/openbots/runtime/`, `src/appImage.mjs`). `npm run dist` reads `OPEN_BOTS_SERVER_ARCHIVE` for the chat server it bundles, and on macOS `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` ([Releases](release.md)).

Scripts and tests:

- `OPEN_BOTS_CALLER_PROXY_RERUN` (internal): set on the second run of an offline safety suite (`verify:bots-offline`, `verify:codex-bots-offline`, `verify:computer-offline`, `verify:rooms-offline`) that was started with a proxy variable or Node's proxy switch: the first run says in its header which it removed and runs the suite again without them; the second never runs again (`scripts/lib/callerProxy.mjs`).
- `OPEN_BOTS_PRIVATE_SCAN=skip`: the private-word scan says SKIPPED and passes; `--release` refuses it ([Commands](commands.md)).
- `OPEN_BOTS_CHROME`: the Chrome `scripts/qa/browser.mjs` runs. `OPEN_BOTS_QA_USERNS=1`: browser.mjs as root inside a user namespace (server-offline-e2e sets it).
- `OPEN_BOTS_QA_CHROME_START_MS`: how long browser.mjs waits for Chrome to print its DevTools address (default 60000; a busy runner has taken more than 15 s).
- `OPEN_BOTS_QA_FOCUS_PULSE=1`: browser.mjs and `scripts/qa/cdp.mjs` send every page a window `focus` event every 2.5 s, as a person switching back to the tab does (`e2e-all.mjs --focus-pulse` sets it). Off by default, so a read that only a refocus retries still shows as a failure.
- `OPEN_BOTS_QA_CLAUDE_VERSION`: the version the stand-in `claude` (`scripts/qa/fixtures/claude-stand-in.cjs`, connect-claude-e2e's) reports (default 2.1.332).
- `OPEN_BOTS_QA_OFFLINE_INSIDE=1`, `OPEN_BOTS_QA_NATIVE_CLAUDE` (internal): set by `scripts/qa/fixtures/offline-namespace.mjs` and `claude-stub-stack.ts` on the copy of a real-Claude browser script they run inside its own network namespace: that it is the copy inside, and the Claude Code binary it runs (it covers the agent files of `OPEN_BOTS_QA_REAL_HOME`) ([Testing and QA](qa.md)).
- `OPEN_BOTS_QA_OWN_HOME`, `OPEN_BOTS_QA_REAL_HOME`, `OPEN_BOTS_QA_REAL_PATH` (internal): set by `scripts/lib/ownHome.mjs` for a script that runs with a home of its own: that home, and the person's home and `PATH`, which are only read ([Testing and QA](qa.md)).
- `OPENBOTS_PHONE_PARSERS` (internal): `scripts/lib/phoneParsers.mjs` hands the phone library's copy step the files it already checked, by address (`scripts/phone-parsers/pinned-fetch.mjs`).
- `OPEN_BOTS_QA_NATIVE_CODEX` (internal): the same for `scripts/qa/refused-codex-bwrap-e2e.ts`: the native Codex binary its copy inside the namespace runs.
- `OPEN_BOTS_QA_RUN` (internal): a folder a QA script made for its run, set for what it starts, so what outlives it can be found by that folder and stopped (`scripts/lib/ownProcesses.mjs`).
- `OPEN_BOTS_QA_SLACK_APP_TOKEN`, `OPEN_BOTS_QA_SLACK_BOT_TOKEN`, `OPEN_BOTS_QA_TELEGRAM_BOT_TOKEN`: `scripts/qa/channels-real.ts` ([Testing and QA](qa.md)).
- `OPEN_BOTS_QA_MAX_TURNS`: `scripts/qa/handoff-session-allow-real.ts`'s real turns (default 6).
- `OPEN_BOTS_SMOKE_TOKEN`, `OPEN_BOTS_SMOKE_MANAGE_TOKEN`: the bearers `npm run smoke:fake` mints for `packages/fake-agent/src/smoke.ts`.
- `OPEN_BOTS_SYNC_UI_T3_ROOT`, `OPEN_BOTS_SYNC_UI_PACKAGE_DIR`: the T3 checkout and the bot-ui folder `scripts/sync-ui.mjs` works on (its tests point them at scratch copies).
- `OPEN_BOTS_FAKE_FIXTURES`: the fake agent's recorded fixtures bot-kit's feed tests replay (default `packages/fake-agent/fixtures`).
- `OPEN_BOTS_FEED_SEEDS=all`: bot-kit's `chat/feed.incremental.test.ts` checks all 60 generated chats, not its eight (about 20 s more; CI sets it, so every push checks all 60; run it yourself after a change to `chat/feed.ts` or one of its parts, `feedRows.ts`, `feedRules.ts`, `feedChanges.ts`, `feedParts.ts`, `feedOutcomes.ts`).
- `OPEN_BOTS_TEST_CHATS_SCHEMA=<file>`: a JSON list of `CREATE TABLE` statements `apps/openbots/test/chatsDatabase.mjs` makes its database from; `scripts/check-chats-copy.mjs` puts the pinned server's own there.
- `OPEN_BOTS_TEST_TOOLS_BIN`: a real bwrap and socat for `test/sandbox.test.mjs`.
- `OPEN_BOTS_TEST_HOST_LOG=<file>`: `apps/openbots/test/standInPath.mjs` appends every stand-in call and every fixed port a launcher test listens on or connects to (a survey aid; `scripts/test/hostIsolation.test.mjs` proves it).
- Internal: `OPEN_BOTS_TEST_STAND_INS` (`test/standInPath.mjs`'s folder of stand-in `claude` and `codex`), `OPEN_BOTS_TEST_HOME` (its scratch home: `test/cliOutput.test.mjs` plants a person's files there only when it is the process's own home), `OPEN_BOTS_OFFLINE_E2E_INSIDE` (server-offline-e2e inside its network namespace), `OPEN_BOTS_CODEX_VERIFY_RETRY` (verify:codex-bots-offline's one retry run).
