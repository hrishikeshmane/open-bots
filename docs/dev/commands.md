# Commands

Every root `npm run` command and its options, run from the repo root. The offline and real-model checks are in [verify-suites.md](verify-suites.md).

All from the repo root. A checkout needs Node 26.14.0, T3's development Node (pnpm 12.26.0 comes via
corepack; Node 26 ships without it: `npm install -g corepack`). With mise: `mise install node@26.14.0`, then
`mise exec node@26.14.0 -- npm run …` (don't change the global default). The installed package
(from the release file) still needs only Node 24.13.1 (`setup.mjs` `MIN_NODE`): the server archive brings its own runtime.
`.nvmrc` and `.node-version` name 26.14.0, so `nvm use` and `fnm use` pick it up.

## Commands

### `npm run setup`

Submodule checkout + overlay mount + filtered pnpm install + the pinned server (its release archive into the shared cache, once per machine; installed for the dev stack) + lockstep. Fresh clone or worktree: ~30 s.

### `npm run setup:mobile`

Installs the opt-in packages too (`apps/bot-mobile`'s Expo/React Native toolchain, from T3's lockfile; ~2 min the first time). Until then `typecheck`/`test` skip it and say so. The app's own commands: apps/bot-mobile/README.md.

### `npm run dev`

Starts the isolated T3 (if needed) and bot-web Vite on http://127.0.0.1:5174 (`OPEN_BOTS_WEB_PORT` for another port). Stopping it (Ctrl-C, SIGTERM, SIGHUP) stops Vite and every process under it, so stopping it is enough: from a script, `kill <npm's pid>` (npm exits 143) frees the web port within a second and leaves no `pnpm` or `vp dev` behind. pnpm runs `vp dev` in a process group of its own, so `scripts/dev.mjs` signals the whole process tree, read from one `ps` snapshot taken before anything is signalled (`scripts/lib/processTree.mjs`: one `-o` per column, which every procps, 3.3 included, and BSD `ps` read the same way). The shared server keeps running: `npm run openbots -- stop` stops it. When that server already runs on another web port (a worktree's own Vite), `npm run dev` skips `start`, which would refuse the port, and prints the `pair --web-port` command for this Vite.

### `npm run dev:web`

bot-web Vite only (`OPEN_BOTS_WEB_PORT=5175 npm run dev:web` picks the port). One per checkout: a second in the same checkout stops with "Found another Vite dev process for this project", so a second one runs from another worktree. Its `/openbots.json` names the server at `OPEN_BOTS_DEFAULT_SERVER_URL` (default `http://127.0.0.1:4773`): for a server on another port set it too, or `pair --web-port` refuses the link (`NOT_THIS_INSTALL`). It is a plain npm script, so a SIGTERM to npm leaves Vite running: stop Vite by its PID.

### `npm run preview:web`

bot-web's production build (`apps/bot-web/dist`; build it first) on `OPEN_BOTS_WEB_PORT`, `/openbots.json` as a dev launcher answers it (any provider, no service worker). What e2e runs use (see [Testing and QA](qa.md)). As with `dev:web`, a SIGTERM to npm leaves the preview server running: stop it by its PID.

### `npm run openbots -- executor setup [--external --url U --key-file F | --fake] | start | stop | status | off`

Executor, the connector vault (see [Connectors](connectors.md)). Managed by default: the launcher mints its keys and supervises `executor serve` beside T3. Apps are on by default: an install's launcher sets it up and starts it in the background as it starts (a dev launcher only starts one it has), and `stop` stops it. `off` turns apps off until `setup` (or Connect apps' Turn on) turns them on again.

### `npm run openbots -- start | stop | restart | status | logs | pair | token | reset`

The isolated T3 server (dev mode) and its control API (:4779). `npm run t3 --` is its older name and still works; README, the CLI's dev hints and bot-web's dev copy say `npm run openbots --` (no "t3" in anything a person reads), and Bots are denied both. The server's log is `logs/server.log` (`t3.log` before 0.2.0; `start` renames it). `logs` shows its lines in OpenBots' words (logRedact.mjs `serverLogText`: no engine names, no desktop-app pairing link, the migration list, the start header and the QR code one line each); `logs --raw` shows them as written; both redact secrets. `pair [--web-port N]` prints a one-time bot-web pairing link (the server code 15 min) with the control API's URL and a one-time 60-second ticket for its token, never the token itself (a link rides in a browser opener's argv, readable by any local user: `control/tickets.mjs`, `POST /v1/pairing/tickets` mints, bot-web's `/pair` redeems it at `POST /v1/pairing/redeem`) (`pair --json`: its parts as one JSON line on stdout, progress on stderr, the same `verifyPairTargets` first; `open` mints one and opens it with `src/browser.mjs` (T3's `open`/`xdg-open` choice, never from an SSH session), printing it with a QR code where it can't; `start` and `setup` open it only at a desktop with a TTY, so scripts still read `open: <link>`) (`--no-origins`: bearer only, the origin is already allowed; `pair --forget-origin N` removes a bot-web origin a QA run left in `control/origins.json`); `token [--json]` prints a scoped bearer for scripts (one cached 15-min session per state root, reused; `--ttl`, `--fresh`, `--revoke <id>`, `--prune` revokes stale `openbots-scripts` sessions only; `--scope S`... issues a fresh, uncached session with exactly those scopes).

### `npm run install-cli [-- --dir DIR] [--force] [--uninstall]`

Puts `openbots` (a sh shim running this checkout's launcher) in `~/.local/bin`; never replaces a file it did not write. Normal use (README); `npm run openbots --` stays the dev path. `openbots --help` lists the launcher's commands (`openbots <command> --help`, `help <command>` or `<command> help`: only that command's entries of it; a typo gets the nearest command or option, words a command doesn't take are refused, `COMMAND_WORDS`; in dev every hint and status word says `npm run openbots -- …`): `tools status | install [--from <dir | file:// | https:// URL>] [--force] | record --bwrap F --socat F` (no-root sandbox tools: `install` takes OpenBots' prebuilt static bwrap and socat only when they hash to `prebuiltTools.mjs` `PREBUILT_SANDBOX_TOOLS` (the trust root) and pass their trials where they were downloaded, replacing recorded tools that don't work, and counts the system's own pair only with nothing recorded; without `--from` its source is the copy the package carries, `apps/openbots/sandbox-tools/linux-x64/` (committed: build.mjs's output with its manifest and SHA256SUMS; `npm run pack` refuses a copy that misses the pin; other architectures get the build guide, `UNSUPPORTED`), so it works offline; `toolsCli.mjs` `ensureSandboxTools` is that decision as a function, which `openbots setup` calls too; a recorded bwrap older than 0.12.0 (CVE-2026-87766, `sandbox.mjs` `BWRAP_MIN_VERSION`) keeps Bots from starting unless the system's own bwrap is 0.12.0 or newer, and an older system bwrap is a readiness warning; `node scripts/sandbox-tools/build.mjs --out DIR [--twice]` builds them in an Alpine container pinned by digest from `scripts/sandbox-tools/sources.json` (sources by sha256, packages by name), writing a SELF-REPORTED `sandbox-tools-build.json`; when its bytes stop matching the pin: rebuild with `--twice`, compare the manifests, update the pin, `prebuiltTools.test.mjs` checks the pin and `sources.json` agree), `reset` (asks for the T3 home's path, `--confirm <path>`), and every command uses the ports the last `start` recorded (`run/ports.json`; a disagreeing flag is refused while it runs, except dev's web and control ports, which `pair` checks; a disagreeing `OPEN_BOTS_*_PORT` variable is set aside for the recorded port while it runs, and always by `restart` (`setAsideVariables`), and `status` names it; a `start` that moves recorded ports says `moving this install: …`). `restart` mints no pairing link (open tabs reconnect; it says so and that `pair` gives one), except after moving the install to other ports, where it prints the link as before (lifecycle.mjs `afterRestart`; `restartLink.test.mjs`). `start` binds-tests every port it needs first (ports.mjs `busyPorts`; dev lets this checkout's bot-web Vite hold the web port) and dies naming one another program holds; one taken while it starts (the server's log, the supervisor's `state.json` `listeners`) stops everything it started and restores `ports.json`.

### `npm run openbots -- status --bots [--json] | answer <card> --decision allow|decline [--user-approved] [--bot S] | routines [--bot S] [--json] | routines run <id> | receipts --bot S [--limit N] [--json] | skills install --to DIR [--dry-run] [--force]`

The terminal side of a person's Bots (research 28 §6, `botsCli.mjs`, `skillsCli.mjs`) and the `openbots` skill pack that drives it (`apps/openbots/src/skills/openbots/<skill>/SKILL.md`: status, waiting, approve, routines, receipts; ≤80 lines each, no "T3"/"thread", `test/skills.test.mjs`). Reads go through the launcher API (`GET /v1/status/bots`, `GET /v1/connectors/:bot/audit`) with `controlCall.mjs`; `answer` and `routines run` act through a fresh 5-minute read+operate server session the CLI mints, uses through the adapter's `withRoutinesSession` (`respond`, `runNow`) and revokes at once, so an agent never holds a token. `--bot S` is `botsCli.mjs` `pickBot`: the slug, else the name the digest shows in any case (two Bots with one name: `AMBIGUOUS_BOT`, listing their slugs); a card is its whole id or the last 6+ characters, with or without the `…` that `status --bots` prints (`pickCard`), and a person reads only that short form (`shortCardId`). `answer --decision allow` refuses with `NEEDS_USER_APPROVAL` before reading or sending anything unless `--user-approved` (the owner's yes for THAT card; the skill forbids passing it on the agent's own); decline needs nothing; only `accept`/`decline` are ever sent, never for a question or sign-in (`REFUSED`). Each approval card carries its `target` (bot-kit status `cardTarget`: the command, files or app action the app's card shows, printed terminal-safe, masked and capped, with `exact` when that is the raw text itself; this computer only, never in a push or channel): `status --bots` lists it, `answer <card> --preview` prints it and its hash (nothing sent), and allow needs `--expect <hash>` and is `REFUSED` unless the target is an exact, uncut command or file edit (an app's action, a cut, stripped or masked target, or none: allow it in the app). The script client's `respond` runs the app's gate (t3-adapter `approvalGate.ts` `gatedRespond`): a codex-bots accept needs the launcher's approval-check verdict, so an escalated command or a protected patch is `REFUSED` from the terminal too. `token --scope read|operate` are aliases (`scriptToken.mjs` `SCOPE_ALIASES`); `token` sends only the scopes in `TOKEN_SCOPES` (those two, the default token's own and `providers:manage`) and a `--ttl` the server reads the same way (`15m`, `1h`, `30d`, `15 minutes`; not zero), and says anything else on a `USAGE` line itself (`tokenOptionsProblem`). `skills install` checks every file against the pack's `manifest.json` (sha256 and `targets`, the systems it is for, per file: `PACK_TARGETS` linux and darwin, or the pack's `targets.json` narrowing one; a file for another system is skipped, an unknown target is `BAD_MANIFEST`; written by `npm run pack` into the package only; gitignored in the checkout, so a checkout refuses with `BAD_MANIFEST`), keeps files edited since the last install (`<dir>/.openbots-skills.json`) unless `--force`, which backs them up to `<state>/skills-backup/<time>/` first. Docs: docs/guide/skills.md.

### `npm run pack [-- --build] [--publishable] [--version V]`

The installable npm package (`.cache/pack/openbots-<v>.tgz`; private unless `--publishable`; never publish from an agent). The launcher loads bot-kit/adapter/connectors-mcp only through `apps/openbots/src/kit.mjs` (sources in a checkout, `dist/kit` bundles in the package): a new launcher import of those packages goes into its `KIT_ENTRIES` (`test/kit.test.mjs` fails otherwise). `node scripts/qa/package-e2e.mjs [--only sums,suite,server,lifecycle,setup,run,cron,update,uninstall,installer] [--server-archive F] [--release-port N] [--node-cache DIR]` checks the tarball end to end on a throwaway home, its own download cache and private ports 4961/5361/4962 (its `installer` stage runs `install.sh` and `openbots update` against a copy of the release site on 127.0.0.1:4963, `--release-port`, in a throwaway `HOME`: [QA](qa.md#the-installer-and-openbots-update)) (the server stage installs the pinned chat server from a local archive, by default the one `npm run setup` cached, with downloads blocked) (a stand-in `claude`; its cron stage adds two crontab lines tagged `# openbots-e2e-<pid> state=<id>` and removes them: check `crontab -l` if a run was killed). The installed release's commands (`setup`, `run`, `service`, `update`, `uninstall`) refuse the dev stack. Crontab changes go only through service.mjs `updateCrontab` (lock, strict read, 0600 backup, line-exact merge, read back); `openbots update` with no argument takes the newest GitHub release (stable ones only while the installed version is stable), `openbots update <version>` exactly that one (an older one goes back), each checked against the release's `SHA256SUMS`; a file, folder or https URL with `--sha256` still works. `install.sh` (the repo root) installs a release with one command: `sh install.sh [--version X] [--app] [--yes] [--no-setup] [--dry-run] [-- <setup arguments>]`.

### `node scripts/release/tag.mjs [--dry-run] [--remote github]` / `--verify <tag>`

Cuts a release's tag: on a clean checkout at `<remote>/main` it checks the three apps share one version, runs the private-word scan in release mode (no list, or `OPEN_BOTS_PRIVATE_SCAN=skip`, fails it) and makes the annotated tag `v<version>` whose message records the scan and its commit. It never pushes. `--verify` is the release workflow's first step on a tag. `node scripts/release/assets.mjs --version` prints that one version; `--dir DIR [--notes F]` checks a folder holds exactly the release's files and writes its `SHA256SUMS`. The whole flow: [Releases](release.md).

### `cd apps/desktop && npm run dist [-- --release | --tarball F | --arch A | --no-server | --skip-pack]` / `npm run launch-check -- --executable F`

The desktop app for this computer's OS (an AppImage and a deb on Linux, a dmg and a zip on macOS), around the launcher package and the chat server archive it pins; and the check that opens a packaged app on a throwaway state dir. [Releases](release.md), "The desktop app".

### `npm run typecheck` / `npm test` / `npm run build`

Per package, all `@open-bots/*` (`node scripts/ws.mjs <script> @open-bots/bot-kit` for one; `node scripts/ws.mjs test @open-bots/bot-web -- src/features/chat/wordFade.render.test.tsx` for one test file, its summary says `Test Files  1`); `npm test` also runs the launcher's `node --test` suite. The launcher's tests run as on a stranger's host (`apps/openbots/test/standInPath.mjs`, which every runner of them loads with `--import`): a scratch `$HOME` with the temp folder inside it and planted host context, stand-ins first on PATH for the providers, `bwrap`, `socat`, `crontab`, `systemctl`, `launchctl` and browsers, and ports 3773, 3774, 4773, 4779 and 5174 refused; a test that changes the scratch home's `.claude`, `.codex` or `.mcp.json` fails its file. A test that needs a real tool names it (`OPEN_BOTS_TEST_TOOLS_BIN`, `$OPEN_BOTS_DEV_DIR`) and skips with its reason without it; `OPEN_BOTS_TEST_HOST_LOG=<file>` records every stand-in call and fixed port a run touches. At exit, a process a test started that still runs with the file's scratch `$HOME` gets up to 2 s to end; after that the file fails, naming its pid, its command and the newest files it wrote. Wait for what a test starts, or stop it by its pid. A test's stand-in install (`test/standInServer.mjs` `plantStandInServer`) has apps off, as `openbots executor off` leaves them, so its `start` never downloads or runs Executor (`executorTraces` lists anything of Executor a test left). Run the suite from a shell with no `OPEN_BOTS_*_PORT` set: tests that set up a managed Executor (`executorPort.test.mjs` and others) read the shell's `OPEN_BOTS_EXECUTOR_PORT` (`control/executor.mjs` `envExecutorPort`) and fail on another port than the one they expect. Run one file from `apps/openbots`: `node --import ./test/standInPath.mjs --test test/<file>.test.mjs`

`test/cliOutput.test.mjs` holds what `openbots` prints, byte for byte: every help text, the typo suggestions and each command's refusal on an install that never started (stdout, stderr and the exit code), one file per case in `test/fixtures/cli-output/`. A change people see changes those files on purpose: rewrite them with `node --import ./test/standInPath.mjs test/cliOutput.test.mjs --update` and commit them with it.

bot-kit's `chat/feed.incremental.test.ts` checks the streamed-reply patch on eight of its 60 generated chats; `OPEN_BOTS_FEED_SEEDS=all node scripts/ws.mjs test @open-bots/bot-kit` checks all of them (about 20 s more): run it after a change to `chat/feed.ts` or one of its parts (`feedRows.ts`, `feedRules.ts`, `feedChanges.ts`, `feedParts.ts`, `feedOutcomes.ts`).

### `npm run check`

The pre-handoff gate (`scripts/check.mjs`), in this order, stopping at the first failure: `vendor/t3code` clean and every package mounted; lockstep (`check-lockstep.mjs`); the T3 import boundary (`check-t3-imports.mjs`); the layer rules and import cycles (`check-layers.mjs`, [Architecture](architecture.md)); no "T3", "thread" or a Bot's "run" in what a person reads (`check-no-t3-copy.mjs`); every status word in the troubleshooting table (`check-status-words.mjs`); no `npx openbots` (`check-no-npx.mjs`); every environment variable read is in [environment.md](environment.md) and every one there is read (`check-env-docs.mjs`); bot-ui copies not hand-edited (`sync-ui.mjs check`); the avatars' generated files current (`check-avatars.mjs`); the private-word scan; typecheck and the unit tests of every `@open-bots/*` package (`ws.mjs`); the launcher's `node --test` suite; the desktop app's tests; every `scripts/test/*.test.mjs` (the folder is listed, so a new file runs without a list entry; `check-secret-patterns.mjs` runs through its test there). Last, a notice (never a failure) when the installed Codex is not the one `verify:codex-bots-offline` passed on. `-- --build` also builds every package, `-- --smoke` runs a fake turn against the dev server.

Each `check-*.mjs` also runs alone (`node scripts/check-layers.mjs`) and exits 1 on a failure, saying what to fix.

### CI

`.github/workflows/`, every action pinned to a full commit (`scripts/test/ci-permissions.test.mjs`):

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | every pull request; pushes to `main` and `build/**` | `npm run setup`, `npm run check -- --build` (with `OPEN_BOTS_FEED_SEEDS=all`, and `OPEN_BOTS_PRIVATE_SCAN=skip`: CI has no word list), two fake-agent smoke turns against the pinned server, and a sample of eight e2e scripts on two lanes ([QA](qa.md)) |
| `e2e-nightly.yml` | nightly (04:29 UTC); by hand (Actions › e2e-nightly › Run workflow, optional `only` and `lanes`); never on a pull request, never a required check | `suite`: four `ubuntu-latest` runners, each `npm run setup`, `openbots tools install`, the web app's build and `e2e-all.mjs --shard K/4` on two lanes (the named quarantine applies), uploading `e2e-part-K` (masked by `e2e-artifacts.mjs`, kept 14 days); `calm-audit`: one runner, `calm-shots.ts --strict --audit --dialogs` at its four shapes, uploading `calm-audit` only on a failure (masked by `calm-shots-artifacts.mjs`, kept 7 days) ([QA](qa.md#every-e2e-script-in-one-run-and-exploratory-walks)) |
| `release.yml` | a `v*` tag; a pull request touching packaging; weekly; by hand | every release file, a draft release only on a tag ([Releases](release.md)) |
| `always-on.yml` | a pull request touching the service's files; weekly | the always-on service under a real systemd, and the desktop app's Linux builds |
| `ubuntu-stock.yml` | a pull request touching the sandbox's files; weekly | `openbots setup` on a stock Ubuntu 24.04, its AppArmor step run as printed, and the undo ([Sandbox](sandbox.md)) |
| `windows-wsl.yml` | a pull request touching the launcher or installer; pushes to `main` touching WSL's files | install and a fake turn inside WSL 2 on GitHub's Windows runner |
| `t3-canary.yml` | daily; Mondays | daily, our typecheck and tests against T3's `main` (no pin change); Mondays, `npm run t3:bump` to the newest nightly tag end to end ([Bumping T3](t3-bump.md)) |

### `node scripts/scan-private.mjs [--release]`

The private-word scan (`npm run check` and `npm run pack` run it): any term of `<dev root>/config/private-words.txt` (0600, never committed; one per line, `#` comments, plain = case-insensitive substring, `/regex/flags` for whole-word or exact-case) in a git-tracked file's text or path outside vendor/ fails it with `file:line` and the term (`PRIVATE_WORDS_FOUND`); with no list file the scan prints `private-word scan SKIPPED` and passes, so an outside contributor's `npm run check` runs; an empty list fails (`PRIVATE_WORDS_MISSING`), and with `--release` a missing list fails too. Fix a hit by generalising the text, never by weakening the list. CI has no list: only ci.yml sets `OPEN_BOTS_PRIVATE_SCAN=skip` (prints SKIPPED); `--release` (`npm run pack -- --publishable`) refuses it (`PRIVATE_SCAN_SKIP_REFUSED`). Tests use made-up words only.

It reads commits too: every commit on HEAD that `github/main` doesn't have (`git log github/main..HEAD`; else `origin/main..HEAD`; with neither it says so and reads the last 50, or the commits a shallow clone has). Each one's author and committer address must be a GitHub noreply address (`…@users.noreply.github.com`, or GitHub's own `noreply@github.com` on a web merge) or end in `@example.com` / `@example.org`; with a list, the names, addresses and every line of the message are checked against its terms as well. It reads the raw commit objects (`git cat-file`), so no mailmap or git config changes what is read, and a message is read whole in its own encoding. A failure (`PRIVATE_COMMITS_FOUND`) names the short sha, the subject (left out when it holds a term) and the field, never an address, a name or a term; make those commits again with the noreply address before pushing; a commit it cannot read is `PRIVATE_COMMITS_UNREADABLE`, a failure too. The address rule needs no list, so it runs when the term part is SKIPPED, CI included; outside a git checkout the commit part prints `commit check SKIPPED`. Nothing already on `github/main` is read or rewritten. In CI (a depth-1 checkout): a push to `main` has nothing new (`origin/main` is HEAD), and a pull request has only GitHub's merge commit of the PR, which is read.

### `npm run smoke:fake`

One fake-agent turn end to end against this checkout's dev server on :4773 (`-- --prompt "/approve send it"`; `-- --script demo` or `-- --all` asserts the scripted runs, `--record` rewrites fixtures). Start the dev server first (`npm run openbots -- start`); with nothing answering it says so and stops. It never uses an install made with `openbots setup`.

### `npm run sync-ui`

Upstream changes to the copied T3 UI files (`-- update`, `-- add components/ui/tabs.tsx`; `-- add --at <T3 commit> <path>` copies a file newer than the pin, a "post-pin" entry that `check` verifies against its own commit and `update` keeps)

### `npm run t3:bump`

Move the T3 pin to the newest nightly (`-- <tag>` for a named one: today's pin is a stable tag) and rerun everything (see [Bumping T3](t3-bump.md))

### `npm run executor:bump`

Move the Executor pin (`executor-pin.json` and `EXECUTOR_VERSION`) to the newest `executor@*` release, try this host's runtime in a scratch dir, and rerun typecheck and the tests (`scripts/executor-bump.mjs`; `-- --dry-run` prints the target, `-- <version>` picks one). It never commits. The `update-deps` skill (`.claude/skills/update-deps/`) runs both bumps, fixes what breaks and pushes to main.

### `npm run lockstep`

`scripts/check-lockstep.mjs`: fails unless the `vendor/t3code` commit the superproject records, `t3-pin.json` and the cached server archive for this host agree. `npm run setup` and `npm run check` run it.

### `node scripts/check-avatars.mjs`

`scripts/check-avatars.mjs`: fails when the avatars' generated files are stale: the Lottie animations (`packages/bot-ui/src/avatar/generated`, written by `generate.mjs`) or the phone's copy compiled from them (`apps/bot-mobile/src/avatar/tracks.ts`, the copied sequencer and `src/components/avatarArt.ts`, written by its `sync-avatar-art.mjs`). `npm run check` runs it. See [avatars.md](avatars.md).

### `npm run codex:check [-- --strict]`

`scripts/check-codex-pin.mjs`: whether the installed Codex is the binary `verify:codex-bots-offline` last passed on. While it isn't, Codex Bots' command cards offer Allow once only. `npm run check` prints it as a notice; `--strict` exits 1 on a mismatch.

### `npm run overlay -- status`

Show mounts and whether `vendor/t3code` is clean

After adding a top-level file or folder to one of our packages (e.g. `apps/bot-web/public2`),
run `npm run overlay` (or `npm run setup`) so it gets mounted. New dependencies: see [Rules](rules.md).
