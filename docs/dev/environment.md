# Environment variables

Every `OPEN_BOTS_*` variable the launcher, the scripts and bot-web read, and the per-host settings file.

## Environment variables

**Environment variables** all use the `OPEN_BOTS_` prefix: `OPEN_BOTS_WEB_PORT`,
`OPEN_BOTS_SERVER_PORT` (older name `OPEN_BOTS_T3_PORT`), `OPEN_BOTS_CONTROL_PORT`, `OPEN_BOTS_DEV_DIR`, `OPEN_BOTS_HOME`,
`OPEN_BOTS_SERVER_HOME` (the server's data; older name `OPEN_BOTS_T3_HOME`: both old names keep
working, help and errors say the new ones, and an old and a new one set to different values are
refused, env.mjs `ENV_ALIASES`; a QA script that clears one clears both), `OPEN_BOTS_GLIBC_DIR`, `OPEN_BOTS_PATCHELF`, `OPEN_BOTS_GLIBC_COMPAT`,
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
`serviceEnv.mjs` `HOST_LAYOUT_VARIABLES`, e.g. `OPEN_BOTS_DEDICATED_HOME`, re-resolve the layout); `openbots status` prints `host settings: N`. The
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
