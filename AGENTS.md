# OpenBots: agent guide

OpenBots is a self-hosted "AI teammates" web app (Grok Bot style) built on top of an
**unmodified, pinned T3 Code**. T3 is the backend (its server, from T3's own release archive pinned
by sha256 in `t3-pin.json`); we build the UI
(`apps/bot-web`) and small pure-TS packages. T3's own client packages are imported in exactly
one place, `packages/t3-adapter` (see "The T3 adapter").
Design: `docs/hld/open-bots-hld.html`, `docs/hld/mockup.html`. Build plan: `docs/build/PLAN.md`.
Foundation decisions and gotchas: `docs/build/FOUNDATION.md`.

**The name** (PLAN "Name: OpenBots"): every string a person reads says **OpenBots** (bot-web's
`APP_NAME`, specs record `CREATED_WITH` = `OpenBots@<version>`). Identifiers keep their
spellings: the CLI `openbots`, `~/.openbots`, `~/opne-bots-dev`, the `@open-bots/*` packages,
`OPEN_BOTS_*`, storage keys, test ids, the intro marker `[open-bots intro]`, the MCP server
identity `open-bots-connectors` and its `open-bots/*` `_meta` keys, and code comments. Share
files export as `.openbots.json`; `.openbot.json` still imports.

## Don't disrupt the user's T3

The user runs two live T3 servers on this machine and is working in them (they also run you).

1. **Ports 3773 and 3774 belong to the user.** Never connect to them, stop them or change them.
   Our isolated server is **4773**, its launcher control API **4779**; bot-web dev is **5174**.
   The launcher (every command, including `status`), bot-web's pairing, its "Open in T3" links and
   the script client refuse ports 3773/3774 on ANY host (`reservedServerReason`, `pairingRefusal`
   in the adapter: hostname checks cannot be complete).
2. **All dev state lives in `~/opne-bots-dev/`** (`$OPEN_BOTS_DEV_DIR`), never in `~/.t3`. The
   launcher refuses any state directory inside (or containing) `~/.t3` or any dir in
   `$OPEN_BOTS_LIVE_T3_DIRS` (other live T3 installs' state dirs, ":"-separated, relative to `$HOME`
   or absolute), under every spelling of `$HOME`, before creating anything. `~/.t3` is the live
   T3's home and scratch area. Never write to any of them, and never read from them either: on an old glibc the launcher
   fetches its own pinned Debian glibc and patchelf (`src/compatFetch.mjs`; FOUNDATION.md).
3. **Never run the user's installed `t3`** (`~/.local/bin/t3`) for anything stateful: no
   `update`, `service`, `auth`, `pair`. Only the `t3` our launcher runs from its own runtime copy
   (`<state>/runtime/`, from the pinned release archive), pointed at the isolated home and port.
4. **Leave T3's git data in this repo alone.** The live T3 keeps checkpoint refs here
   (`refs/t3/*`). Never delete or rewrite `refs/t3/*`; never `git gc`/`git prune`;
   never `git clean -fdx` at the repo root; never `reset --hard` on `build/v1`; no force
   operations on `main`. Agent worktrees go in `.claude/worktrees/` (gitignored).
5. **Keep heavy work gentle.** Our scripts already run installs, builds, typechecks and tests
   under `nice -n 10 ionice -c3` with one package at a time. Never run T3's full monorepo
   build or test suite (`vp run -r …`, T3's root `build`/`test`); build only our packages.
6. **Browser checks use a throwaway profile.** With T3's preview tools, always
   `preview_open({ …, profileId: "incognito" })` and close your tabs when done. Or use
   `scripts/qa/browser.mjs` (headless Chrome, fresh profile each run).
7. **Kill only what you started**, by the PID you captured (`npm run openbots -- status` prints
   ours). Never `pkill`/`killall` by name.

## Repo layout

```
apps/bot-web/          our web app (React 19, TanStack Router, Tailwind 4, Effect atoms)
apps/bot-mobile/       the OpenBots app for iPhone/Android (Expo 58, RN 0.88: T3 mobile's versions; README.md, SYNC.md);
                       mounted like every package, installed only by `npm run setup:mobile` (`openBots.overlay: "opt-in"`)
  src/app/             shell frame, registry, router (core: rarely edited)
  src/connection/      client.ts (the one adapter instance `t3`), hooks, control.ts (launcher API)
  src/features/<id>/   one folder per feature; register.ts plugs it in (see below)
  src/lib/             tiny app helpers (atom registry, runCommand)
apps/openbots/         the launcher (bin `openbots`): runs the pinned T3 server (serverFetch.mjs, runtime.mjs), serves bot-web
  src/control/         the launcher control API (loopback, bearer): handoffs between Bots (handoffs.mjs the
                       ledger, handoffWorker.mjs, handoffsApi.mjs; freshDelivery.mjs the delivery both use), rooms
                       (roomHost.mjs, roomStore.mjs, roomSeats.mjs, roomsApi.mjs), bots config dir, connector state,
                       BotState, Bot folder deletion, Executor (executor.mjs) and per-Bot grants (grants.mjs)
  src/limits/          the cap on automatic work: its worker (service.mjs), routes (api.mjs), T3
                       session (t3.mjs), files (store.mjs); the math is bot-kit `limits`, loaded by kit.mjs
  src/events/          event triggers (research 25 §5 #6): its worker polls connected GitHub/Linear/Sentry read-only and posts
                       a match to the routine's own webhook task on loopback (service.mjs, store.mjs, reads.mjs, api.mjs)
  src/channels/        a Bot in a Slack DM or a Telegram chat (docs/hld/channels.md, FOUNDATION.md §17), split on trust: a
                       gateway child per surface (gateway.mjs: Socket Mode over our own DNS-pinned wsClient.mjs, slack.mjs;
                       for Telegram telegramGateway.mjs on telegram.mjs's Bot API long poll; egress.mjs, journal.mjs
                       journal-before-ack/offset and dedup, gatewayLock.mjs) holds only its platform's tokens; a host per
                       surface (host.mjs, in the launcher, its guarded T3 session) reads the journal, routes (`switch to`
                       among the app's `reachable` Bots) and delivers into each Bot's "Slack"/"Telegram" chat; service.mjs
                       runs them (`createChannelsHub`: one service per surface); api.mjs the routes; pairing/principals/
                       session/config the state under <state>/channels/ (Bot-denied; every surface but Slack has its own
                       files, journal.mjs `surfaceFile`); pure halves in bot-kit `channels` (telegram.ts, router.ts)
  src/notify/          push notifications through ntfy and Web Push (FOUNDATION.md §13): the supervisor's
                       notifier, its worker (T3's shell through the adapter), the SSRF-guarded senders
                       (webpush.mjs: VAPID, RFC 8291), the browsers' subscriptions, the config
packages/t3-adapter/   THE ONLY importer of @t3tools/*: runtime wiring + our plain view types
packages/bot-kit/      pure TS domain logic (no React/DOM): BotSpec/BotState/Room, roster, attention,
                       control (typed client for the launcher control API), bots (lifecycle: templates,
                       persona files, plans, .openbots.json export/import, lint)
packages/bot-ui/       UI primitives copied from T3 + theme tokens (styles/theme.css) + SYNC.md
packages/connectors-mcp/ per-Bot MCP adapter in front of Executor (docs/build/CONNECTORS.md)
packages/fake-agent/   scripted ACP agent = the dev/test provider (no model calls) + smoke test
scripts/               setup, overlay, dev, check, check-t3-imports, scan-private, t3-bump, sync-ui, lockstep,
                       verify-bots-permissions, qa/browser, qa/control-sidecar
vendor/t3code/         T3 Code submodule, pinned (t3-pin.json). NEVER EDIT.
docs/                  research, HLD, mockup, build plan, FOUNDATION.md
```

How it fits together: `apps/*` and `packages/*` (except the launcher) are **mounted into T3's
pnpm workspace** by `scripts/overlay.mjs` (untracked per-entry symlinks under
`vendor/t3code/apps|packages/<name>/`, excluded via the submodule's `info/exclude`), so they can
depend on T3's workspace packages with `workspace:*` (only `t3-adapter` may depend on
`@t3tools/*`; the fake agent also uses `effect-acp`). Their `node_modules` live inside
`vendor/t3code/…` and are symlinked back.

## Commands

All from the repo root. A checkout needs Node 26.12.1, T3's development Node (pnpm 12.14.0 comes via
corepack; Node 26 ships without it: `npm install -g corepack`). With mise: `mise install node@26.12.1`, then
`mise exec node@26.12.1 -- npm run …` (don't change the global default). The installed package
(from the release file) still needs only Node 24.13.1 (`setup.mjs` `MIN_NODE`): the server archive brings its own runtime.

| Command | What it does |
| --- | --- |
| `npm run setup` | Submodule checkout + overlay mount + filtered pnpm install + the pinned server (its release archive into the shared cache, once per machine; installed for the dev stack) + lockstep. Fresh clone or worktree: ~30 s. |
| `npm run setup:mobile` | Installs the opt-in packages too (`apps/bot-mobile`'s Expo/React Native toolchain, from T3's lockfile; ~2 min the first time). Until then `typecheck`/`test` skip it and say so. The app's own commands: apps/bot-mobile/README.md |
| `npm run dev` | Starts the isolated T3 (if needed) and bot-web Vite on http://127.0.0.1:5174 |
| `npm run dev:web` | bot-web Vite only (`OPEN_BOTS_WEB_PORT=5175 npm run dev:web` for a second one) |
| `npm run preview:web` | bot-web's production build (`apps/bot-web/dist`; build it first) on `OPEN_BOTS_WEB_PORT`, `/openbots.json` as a dev launcher answers it (any provider, no service worker). What e2e runs use (see "Testing and QA") |
| `npm run openbots -- executor setup [--external --url U --key-file F \| --fake] \| start \| stop \| status \| off` | Executor, the connector vault (see "Connectors"). Managed by default: the launcher mints its keys and supervises `executor serve` beside T3 (`start`/`stop` include it). |
| `npm run openbots -- start \| stop \| restart \| status \| logs \| pair \| token \| reset` | The isolated T3 server (dev mode) and its control API (:4779). `npm run t3 --` is its older name and still works; README, the CLI's dev hints and bot-web's dev copy say `npm run openbots --` (no "t3" in anything a person reads), and Bots are denied both. The server's log is `logs/server.log` (`t3.log` before 0.2.0; `start` renames it). `pair [--web-port N]` prints a one-time bot-web pairing link (the server code 15 min) with the control API's URL and a one-time 60-second ticket for its token, never the token itself (a link rides in a browser opener's argv, readable by any local user: `control/tickets.mjs`, `POST /v1/pairing/tickets` mints, bot-web's `/pair` redeems it at `POST /v1/pairing/redeem`) (`pair --json`: its parts as one JSON line on stdout, progress on stderr, the same `verifyPairTargets` first; `open` mints one and opens it with `src/browser.mjs` (T3's `open`/`xdg-open` choice, never from an SSH session), printing it with a QR code where it can't; `start` and `setup` open it only at a desktop with a TTY, so scripts still read `open: <link>`) (`--no-origins`: bearer only, the origin is already allowed; `pair --forget-origin N` removes a bot-web origin a QA run left in `control/origins.json`); `token [--json]` prints a scoped bearer for scripts (one cached 15-min session per state root, reused; `--ttl`, `--fresh`, `--revoke <id>`, `--prune` revokes stale `openbots-scripts` sessions only; `--scope S`... issues a fresh, uncached session with exactly those scopes). |
| `npm run install-cli [-- --dir DIR] [--force] [--uninstall]` | Puts `openbots` (a sh shim running this checkout's launcher) in `~/.local/bin`; never replaces a file it did not write. Normal use (README); `npm run openbots --` stays the dev path. `openbots --help` lists the launcher's commands: `tools status \| install [--from <dir \| file:// \| https:// URL>] [--force] \| record --bwrap F --socat F` (no-root sandbox tools: `install` takes OpenBots' prebuilt static bwrap and socat only when they hash to `prebuiltTools.mjs` `PREBUILT_SANDBOX_TOOLS` (the trust root) and pass their trials where they were downloaded, replacing recorded tools that don't work, and counts the system's own pair only with nothing recorded; without `--from` its source is the copy the package carries, `apps/openbots/sandbox-tools/linux-x64/` (committed: build.mjs's output with its manifest and SHA256SUMS; `npm run pack` refuses a copy that misses the pin; other architectures get the build guide, `UNSUPPORTED`), so it works offline; `toolsCli.mjs` `ensureSandboxTools` is that decision as a function, which `openbots setup` calls too; a recorded bwrap older than 0.12.0 (CVE-2026-87766, `sandbox.mjs` `BWRAP_MIN_VERSION`) keeps Bots from starting unless the system's own bwrap is 0.12.0 or newer, and an older system bwrap is a readiness warning; `node scripts/sandbox-tools/build.mjs --out DIR [--twice]` builds them in an Alpine container pinned by digest from `scripts/sandbox-tools/sources.json` (sources by sha256, packages by name), writing a SELF-REPORTED `sandbox-tools-build.json`; when its bytes stop matching the pin: rebuild with `--twice`, compare the manifests, update the pin, `prebuiltTools.test.mjs` checks the pin and `sources.json` agree), `reset` (asks for the T3 home's path, `--confirm <path>`), and every command uses the ports the last `start` recorded (`run/ports.json`; a disagreeing flag is refused while it runs, except dev's web and control ports, which `pair` checks). `start` binds-tests every port it needs first (ports.mjs `busyPorts`; dev lets this checkout's bot-web Vite hold the web port) and dies naming one another program holds; one taken while it starts (the server's log, the supervisor's `state.json` `listeners`) stops everything it started and restores `ports.json`. |
| `npm run openbots -- status --bots [--json] \| answer <card> --decision allow\|decline [--user-approved] [--bot S] \| routines [--bot S] [--json] \| routines run <id> \| receipts --bot S [--limit N] [--json] \| skills install --to DIR [--dry-run] [--force]` | The terminal side of a person's Bots (research 28 §6, `botsCli.mjs`, `skillsCli.mjs`) and the `openbots` skill pack that drives it (`apps/openbots/src/skills/openbots/<skill>/SKILL.md`: status, waiting, approve, routines, receipts; ≤80 lines each, no "T3"/"thread", `test/skills.test.mjs`). Reads go through the launcher API (`GET /v1/status/bots`, `GET /v1/connectors/:bot/audit`) with `controlCall.mjs`; `answer` and `routines run` act through a fresh 5-minute read+operate server session the CLI mints, uses through the adapter's `withRoutinesSession` (`respond`, `runNow`) and revokes at once, so an agent never holds a token. `answer --decision allow` refuses with `NEEDS_USER_APPROVAL` before reading or sending anything unless `--user-approved` (the owner's yes for THAT card; the skill forbids passing it on the agent's own); decline needs nothing; only `accept`/`decline` are ever sent, never for a question or sign-in (`REFUSED`). Each approval card carries its `target` (bot-kit status `cardTarget`: the command, files or app action the app's card shows, printed terminal-safe, masked and capped, with `exact` when that is the raw text itself; this computer only, never in a push or channel): `status --bots` lists it, `answer <card> --preview` prints it and its hash (nothing sent), and allow needs `--expect <hash>` and is `REFUSED` unless the target is an exact, uncut command or file edit (an app's action, a cut, stripped or masked target, or none: allow it in the app). The script client's `respond` runs the app's gate (t3-adapter `approvalGate.ts` `gatedRespond`): a codex-bots accept needs the launcher's approval-check verdict, so an escalated command or a protected patch is `REFUSED` from the terminal too. `token --scope read\|operate` are aliases (`scriptToken.mjs` `SCOPE_ALIASES`). `skills install` checks every file against the pack's `manifest.json` (sha256 and `targets`, the systems it is for, per file: `PACK_TARGETS` linux and darwin, or the pack's `targets.json` narrowing one; a file for another system is skipped, an unknown target is `BAD_MANIFEST`; written by `npm run pack` into the package only; gitignored in the checkout, so a checkout refuses with `BAD_MANIFEST`), keeps files edited since the last install (`<dir>/.openbots-skills.json`) unless `--force`, which backs them up to `<state>/skills-backup/<time>/` first. Docs: docs/guide/skills.md. |
| `npm run pack [-- --build] [--publishable] [--version V]` | The installable npm package (`.cache/pack/openbots-<v>.tgz`; private unless `--publishable`; never publish from an agent). The launcher loads bot-kit/adapter/connectors-mcp only through `apps/openbots/src/kit.mjs` (sources in a checkout, `dist/kit` bundles in the package): a new launcher import of those packages goes into its `KIT_ENTRIES` (`test/kit.test.mjs` fails otherwise). `node scripts/qa/package-e2e.mjs [--only sums,suite,server,lifecycle,setup,run,cron,update,uninstall] [--server-archive F]` checks the tarball end to end on a throwaway home, its own download cache and private ports 4961/5361/4962 (the server stage installs the pinned chat server from a local archive, by default the one `npm run setup` cached, with downloads blocked) (a stand-in `claude`; its cron stage adds two crontab lines tagged `# openbots-e2e-<pid> state=<id>` and removes them: check `crontab -l` if a run was killed). The installed release's commands (`setup`, `run`, `service`, `update`, `uninstall`) refuse the dev stack. Crontab changes go only through service.mjs `updateCrontab` (lock, strict read, 0600 backup, line-exact merge, read back); `openbots update` takes only a file, folder or https URL with `--sha256` until the npm name is published. |
| `npm run typecheck` / `npm test` / `npm run build` | Per package, all `@open-bots/*` (`node scripts/ws.mjs <script> @open-bots/bot-kit` for one); `npm test` also runs the launcher's `node --test` suite |
| `npm run check` | The pre-handoff gate: vendor clean, every package mounted, lockstep, the T3 import boundary, bot-ui copies, the private-word scan, typecheck, tests (`-- --build --smoke` for more) |
| `node scripts/scan-private.mjs [--release]` | The private-word scan (`npm run check` and `npm run pack` run it): any term of `<dev root>/config/private-words.txt` (0600, never committed; one per line, `#` comments, plain = case-insensitive substring, `/regex/flags` for whole-word or exact-case) in a git-tracked file's text or path outside vendor/ fails it with `file:line` and the term (`PRIVATE_WORDS_FOUND`); a missing or empty list fails (`PRIVATE_WORDS_MISSING`). Fix a hit by generalising the text, never by weakening the list. CI has no list: only ci.yml sets `OPEN_BOTS_PRIVATE_SCAN=skip` (prints SKIPPED); `--release` (`npm run pack -- --publishable`) refuses it (`PRIVATE_SCAN_SKIP_REFUSED`). Tests use made-up words only. |
| `npm run smoke:fake` | One fake-agent turn end to end against :4773 (`-- --prompt "/approve send it"`; `-- --script demo` or `-- --all` asserts the scripted runs, `--record` rewrites fixtures) |
| `npm run verify:bots-permissions` | ONE real Haiku turn on the bots provider instance proving its deny/ask rules bind and that only allowlisted MCP servers reach the session (check d, from the session transcript), that Bash runs in the sandbox (e: it accepts exactly one card, `ps -e -o pid,comm`) and that no host rules load and no skill is listed (f). Runs `verify:bots-offline` first (a failure stops it before the model call; it settles a (b) the model skipped). Runs only when T3 reports the instance authenticated (login, API key or inherited Bedrock) and the required sandbox is available (`-- --allow-unsandboxed` opts out for that run); otherwise exits 2 without a model call. |
| `npm run verify:bots-offline [-- --claude <native binary>] [--tools <dir>] [--keep]` | OFFLINE (the native Claude binary, a local stub API that streams tool calls, a scratch host whose `$HOME` is a symlink): a plain sandboxed Bash command exits 0 with no error in a T3-style session with the temp root under the user's home (control: the typed spelling of a symlinked home ends every command "Exit code 1 … cwd-<id>") (a), "Allow edits this session" holds across T3's mode reset between turns (later writes in the folder allowed by the grant, a write outside asks, a persona file denied, Revoke asks again, a write outside asks right after the grant answered a sensitive in-folder card; controls: without the grant it asks every turn, and a grant answering Allow this session lets outside writes through) (h), an Edit of AGENTS.md is denied over a blanket allow, and so is a Write to a case variant (`agents.md`, `.CLAUDE/…`: Claude's rules ignore case), in any letter case (b-case: `agents.md`, `.CLAUDE/`), Bash runs in bubblewrap with `<state>/tools/bin` first on PATH (a required sandbox refuses to start without it), only the Bot folder's memory and no host skill load (and they do leak without the two keys), a planted `git` never runs, a sandboxed shell can't write or plant a Bot folder's persona files, `CLAUDE.local.md`, `.mcp.json`, the other files Claude loads from a project folder, `.claude/`, `.openbots/` or `.git/` (literal paths per folder) but can write an ordinary file, memory and skills planted in a subfolder don't load, a skill a shell plants in a subfolder mid-session (with `allowed-tools` and a hook) can't make Bash skip its approval card or run the hook (controls: with the Skill tool on it does both) while "Allow this session" still works for Bash and file edits (control: bare asks break it), nested agents, commands, output styles, workflows, settings and `.mcp.json` planted below the root don't load (control: at the root they do), the host's agent definitions are denied by name (deep, through links; an unnameable one or an unreadable frontmatter turns the Agent and Workflow tools off, checked against Claude's own listing), no Cron, wakeup or cross-session message tool exists in a session (a message cannot reach another Bot's session or another config dir's), and this machine (127.0.0.1, localhost, 0.0.0.0, [::1], [::]) is refused to a sandboxed `curl`, by the sandbox's proxy and to WebFetch; no background Bash, background subagent, over-long command or workflow gives a Bot a turn of its own (g); of a stub `t3-code` with every pinned T3 tool only the allowed and asked ones are offered and a denied read never reaches it (c); a wrapper's model keys and output style are owned and an unlisted model is shown to be silently replaced (o); a fake `~/.codex/auth.json`, `$CODEX_HOME`, `~/.git-credentials`, gcloud, cargo and Azure credentials, the dirs in `$OPEN_BOTS_SECRET_DIRS` and Claude's per-project cache are unreadable to a sandboxed shell and the Read tool under both `$HOME` spellings of the user's home and of the dedicated `$HOME` every session runs with (r); with the dedicated `$HOME` the user's whole home stays hidden from a sandboxed shell while the Bot folder works (r-home); each Bot shell has its own writable `$HOME` and `$TMPDIR` under `<state>/bot-tmp`, node/npm/npx/git run with the home hidden, and neither another Bot's temp dir nor the user's Claude temp dir (a task output in each) reads or lists, and a delete removes its temp dir, and it cannot write into another Bot's shell home (k); a Bot command's shells (the next command, a zsh, bash or sh it starts) source no startup file the Bot planted in its shell home, and an approved `dangerouslyDisableSandbox` command still runs sandboxed (rc, control: without the ZDOTDIR, BASH_ENV and ENV pins a nested zsh runs the planted `.zshenv`); every Bash command starts in the Bot folder, so an approved `cd notes` doesn't move a later relative write (sr-cwd, control: without CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR it does); with 5,200 transcripts and more temp entries than the per-Bot cap a Bot command still runs, the transcript globs back or no cap and it fails on bwrap's argument limit (q); no placeholder appears at an absent denied path (z); each with controls. A call or session that bwrap could not mount (FOUNDATION §5a) is tried again after 1 s, then 3 s, and named in a NOTE line; when it still fails, every check on that session fails. `--keep` keeps the scratch host with a debug log and the sandbox's output per session. |
| `npm run verify:codex-bots-offline` | OFFLINE (the native Codex binary (`$OPEN_BOTS_CODEX_NATIVE` as a hint: stale, its newest sibling version or what the wrapper runs, said on stderr; else the one a wrapper `codex` on PATH is seen to run: paths.mjs `wrappedNativeBinary` follows a `#!` script's last `exec` or a tool manager's `<prefix>/bin/codex` → `<prefix>/tools/codex/<version>/codex`, newest first; the launcher's `resolveCodex` and verify gate find it the same way), loopback stubs for the Responses API, ChatGPT backend and T3's MCP, a scratch host under `<state>/scratch` (the dev root with `OPEN_BOTS_DEV=1`, else whichever of `~/.openbots` and the dev root exists; removed after the run), every Codex process inside `unshare -Urn`): the generated `codex-bots` config end to end, each check with a control: read denies (both `$HOME` spellings, `view_image`, `apply_patch`; browser profiles and shell histories too), another Bot's folder denied (x1-sibling: each Bot folder's own `.codex/config.toml`), resolved deny spellings, no network or Unix sockets, a clean env (no `~/.zshenv` export), only the Bot's AGENTS.md (no host skills, no ancestor), trust, `--strict-config`, a wrapper's rewrites beaten by the launch args, no ChatGPT apps, the built PATH, a hand-added MCP server dropped, a planted `.codex/` caught, the escalation gate (e1, e2: the session cache keeps the escalation bit), writeStdin Deny only, file-change paths from the rollout (w2; w3: a new folder made by the launcher on the accept, RC4-01; and w2-link: the Bot folder through a symlinked home, typed and resolved spellings), which approved commands Codex closes (c3, info: not one its read-only sandbox refused), what the launcher reads back for them (c4: the refused write's exit code and error, both files of a two-file patch), T3's own tools (m1), and a command's own `$TMPDIR` with the user's Claude temp dir and the claude-bots' temp root unreadable (k1). A session Codex could not start because bwrap failed to mount is tried once more. 62 checks, about a minute. Rerun after a Codex update. |
| `npm run verify:mcp-pins [-- --claude <native binary>]` | OFFLINE (no model call: a scratch config dir, a local stub instead of the Anthropic API, Bedrock and Vertex off, stub MCP servers): the native Claude binary (`--claude`, else PATH or Claude's installer under `~/.local/share/claude/versions`; a wrapper `claude` is refused) against the pins the bots settings write while connectors are installed. `t3-code` (http) connects; a remote or differently-launched `connectors` does not; Claude passes `CLAUDE_CONFIG_DIR` to stdio servers; with every pin dropped nothing starts by name. Rerun after a Claude update. |
| `npm run sync-ui` | Upstream changes to the copied T3 UI files (`-- update`, `-- add components/ui/tabs.tsx`; `-- add --at <T3 commit> <path>` copies a file newer than the pin, a "post-pin" entry that `check` verifies against its own commit and `update` keeps) |
| `npm run t3:bump` | Move the T3 pin to the newest nightly and rerun everything (see "Bumping T3") |
| `npm run overlay -- status` | Show mounts and whether `vendor/t3code` is clean |

After adding a top-level file or folder to one of our packages (e.g. `apps/bot-web/public2`),
run `npm run overlay` (or `npm run setup`) so it gets mounted. New dependencies: see rules.

## Rules

- **Reuse T3 first.** Before designing or building anything, ask what T3 Code already has for it
  (`vendor/t3code`): server features (remote link, pairing, auth, streaming, scheduled tasks,
  queue), web UI components and patterns (`apps/web`, copied via `sync-ui`), the client runtime,
  the CLI and install flow. Use it unmodified over writing our own; a custom parallel needs a
  written reason in the design note. Reviewers flag reinvented pieces.
- **Never edit, commit or `pnpm install` inside `vendor/`.** Use our scripts; they restore T3's
  `pnpm-lock.yaml` after installing. `npm run check` fails if the submodule is dirty.
- **Only `packages/t3-adapter` imports `@t3tools/*`** (client-runtime, contracts, shared) or
  lists them in a package.json. Everything else uses the adapter's plain types; `npm run check`
  fails otherwise (`scripts/check-t3-imports.mjs`). See "The T3 adapter".
- **Never import T3's `apps/web`.** If you need a T3 web component, copy it into
  `packages/bot-ui` with `npm run sync-ui -- add <path under apps/web/src>`; copies stay verbatim
  (wrap them, don't edit them). The copy rewrites `@t3tools/shared/<x>` to
  `@open-bots/t3-adapter/shared/<x>` (add a one-line re-export there if it is missing). Hand ports
  are `adapted` entries in `sync-manifest.json`.
- **Dependencies must already exist in T3's lockfile or catalog** (same version ranges T3
  uses, `catalog:` where T3 does). That keeps installs deterministic after we restore T3's
  lockfile. A genuinely new dependency needs the orchestrator's OK and a note in FOUNDATION.md.
- **Tests and QA use the fake provider.** The isolated server's default provider is the fake
  agent; real Claude/Codex are off: without `--with-claude` the dev launcher also turns
  `claude-bots` off (the create form then defaults to the fake agent), points T3's thread titles at
  the fake instance (which writes none: T3 runs a title on a disabled instance), and bot-web's Set up
  registers `claude-bots` off instead of turning it on (`GET /v1/bots-provider` `devWithClaude:
  false`; readiness says to restart with `--with-claude`); without `--with-codex` it turns off a
  set-up `codex-bots`, and Set up registers it off too (`GET /v1/codex-bots` `devWithCodex: false`). Real-model turns: only when asked, tiny, cheap model (`npm run openbots --
  restart --with-claude` or `--with-codex`, then restart without it).
- **OpenBots never modifies the agent config homes (`~/.claude`, `~/.codex`, `~/.mcp.json`).** OpenBots' T3 runs
  with the real `HOME`, and T3 runs its built-in `codex` and `claudeAgent` instances on `~/.codex` and
  `~/.claude` unless settings say otherwise, so the launcher writes both OFF at every start, dev and
  prod, each on an empty home of its own (`<t3Home>/builtin-homes/<id>`), and turns off project
  overrides that turn one back on; `--with-claude` enables only `claude-bots` (FOUNDATION.md §11g).
  Never re-enable them, and start every T3 (private QA ones too) through the launcher, never with
  `t3 serve` by hand. `node scripts/qa/t3-builtins-e2e.ts` proves it on a private T3 with a canary
  `HOME` (`scripts/lib/homeCanary.mjs`; by default stand-ins, no real CLI; `--real-cli` probes the PATH `claude`/`codex`).
- **OpenBots' T3 runs with a dedicated `HOME`: `<state>/home`** (dev `~/opne-bots-dev/home`, prod
  `~/.openbots/home`; 0700, `resolveT3`'s env, so every T3 process and every claude-bots session,
  wrapper and probe it starts), never the user's (FOUNDATION.md §11h). The wrappers' state,
  caches, telemetry and first-run setup land there. Off by default on macOS only (Claude's keychain
  login lives under `$HOME`); `OPEN_BOTS_DEDICATED_HOME=1|0` forces it. The bots instance gets the
  user's AWS profiles by env pointers only (`AWS_CONFIG_FILE`, `AWS_SHARED_CREDENTIALS_FILE`, plus any
  `NAME=path` in `$OPEN_BOTS_HOME_POINTERS` whose target exists, from `providerEnvironment`); never copy or link a credential into the
  dedicated home. With it on, the bots settings hide the user's whole home from sandboxed shells
  (`blockReadsOutsideWorkingDirectories` only hides `$HOME`) and re-allow node's install folder
  read-only. `node scripts/qa/t3-dedicated-home-e2e.ts` checks it against the REAL home (size and
  mtime only, no model call).
- **A started, idle OpenBots sends nothing.** Every server the launcher starts runs with
  `runtime.mjs` `SERVER_ENV` (T3's telemetry, its built-in relay trace exporter and OTLP off; the
  supervisor refuses a config without every one), and `t3Settings.mjs` writes
  `enableProviderUpdateChecks: false`. What T3 can't switch off is in docs/guide/safety.md "What leaves
  your computer". `node scripts/qa/server-offline-e2e.ts` proves it in a network namespace of its own
  (a logging proxy and a socket sampler, with controls); rerun it after a T3 bump.
- **Bot sessions keep their temp files under `<state>/bot-tmp`, never the user's `/tmp/claude-<uid>`**
  (the instance's `TMPDIR` and `CLAUDE_CODE_TMPDIR`, always the resolved path: through a symlinked home
  spelling every Bash command ends "Exit code 1 … cwd-<id>", FOUNDATION.md §11j): Claude puts every session's
  task outputs in `<tmp>/claude-<uid>/<cwd key>/` and lets a sandboxed shell write that whole dir. Each
  Bot folder's settings deny the other Bots' key dirs there, and `CLAUDE_ENV_FILE`
  (`<state>/control/bot-shell/<slug>.env`) gives each Bot shell its own `$HOME` and `$TMPDIR`
  (`<key>/home`, `<key>/tmp`: writable, nothing of the host's in them); the user's `claude-<uid>` is
  denied to every Bot. A delete removes the Bot's key dir and env file. Any script that runs a Bot
  session by hand to check this must pass the instance's `TMPDIR`/`CLAUDE_CODE_TMPDIR` too (verify:bots-offline
  does; the other offline scripts still use the system temp, scratch keys only).
- **Design tokens live in `packages/bot-ui/src/styles/theme.css`.** No hex colors in features;
  use the token utilities (`bg-canvas`, `bg-surface`, `text-strong`, `text-muted-foreground`,
  `text-faint`, `border-border-soft`, `shadow-float`, `bg-bot`, …). Add a token there if missing.
  Light/dark is the `.dark` class on `<html>`; check both. JS reads a duration token with
  `readCssDuration` (`~/lib/cssTime`), never `parseFloat`: the minified CSS says `.48s` (B1).
- **UI primitives come from `@open-bots/bot-ui/components/*`** (Button, Dialog, Sheet, Menu,
  Popover, Tooltip, Command, Input, Select, Switch, ToggleGroup, ScrollArea, Kbd, Empty…).
  Don't add a parallel set. Right-click menus: `ContextMenu` + `ContextMenuTrigger` from
  `components/context-menu` (our own; T3 has none) with menu.tsx's `MenuPopup`/`MenuItem` inside.
  Phone bottom sheets: `components/drawer` (our own, on Base UI Drawer:
  `Drawer` with `swipeDirection`, `DrawerPopup side="bottom" | "end"`, `DrawerHandle`,
  `DrawerTitle`, scrolling body in `DrawerContent`; drag, flick, motion tokens built in), not the
  Dialog-based `Sheet` copy. The tablet's Bot panel is T3's own right panel (simplify-v04 change 1):
  `components/RightPanelSheet` with `components/DiffPanelShell` (`mode="sheet"`) inside; the
  desktop column uses `DiffPanelShell` too (`mode="sidebar"`, its header row holds the toggle).
- **Shared logic goes to `packages/bot-kit/src/<area>/`** (pure TS, effect/Schema, tests next to
  it; exported as `@open-bots/bot-kit/<area>` via `src/<area>/index.ts`). It compiles with
  `lib: ["ESNext"]`, so DOM APIs fail there by design. React, DOM and atoms stay in bot-web.
- **Every owner-facing failure says a status word** (`apps/openbots/src/statusWords.mjs`
  `STATUS_WORDS`: word → one next step; research 28 §5 item 6). The CLI's `die(message, WORD)`
  prints `[openbots] error: …` then `[openbots] WORD: <next step>` on stderr (stdout stays empty,
  `--json` too), never a stack unless `--verbose` (an uncaught error is `INTERNAL`); a module
  throws `new StatusError(WORD, …)` (or sets `error.word`) and the caller passes
  `wordOf(error, FALLBACK)`. The control API adds `word` to every error body (`httpWord`: the
  error's own, a known `code`, else its HTTP status's). docs/guide/troubleshooting.md "Status
  words" is the ONE table (same words, order and next steps); `scripts/check-status-words.mjs`
  (`npm run check`) fails on a word missing there, a guide that differs, or a launcher `die()`
  without a word.
- **Credential patterns live in ONE place, bot-kit `secrets`** (`packages/bot-kit/src/secrets/`:
  `SECRET_RULES` (T3 Tots' `SECRET_KEYS` shapes, ours, the Telegram token, secret-file and OpenBots
  state paths), `maskSecrets` (channel replies), `findSecretKinds` (a shared Bot), `redactSecrets`,
  the Slack/Telegram token checks and their redaction, `looksLikeCredential`). A new mask, check or
  redaction imports it (the launcher through kit.mjs `bot-kit/secrets`, `channels/kit.mjs`
  `secrets`); `scripts/check-secret-patterns.mjs` (script tests, so `npm run check`) fails on a
  credential regex anywhere else (`secret-pattern-ok: <why>` for one that only looks like it).
- **Environment variables** all use the `OPEN_BOTS_` prefix: `OPEN_BOTS_WEB_PORT`,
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
  channel chat's card is declined while nobody is there, "Honest routines"),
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
- **Local preferences** (this browser): `usePrefs()`, `readPrefs()`, `writePrefs(patch)` from
  `~/lib/prefs` (bot-kit `prefs`, key `openbots.prefs.v1`): `defaultModel` for new Bots (resolve it
  with `resolveDefaultBotModel(prefs, providers, { botsInstanceId, allowAnyProvider })`),
  `newBotIntro` (new Bots start with the creation intro; the create form's Skip intro default),
  `welcome.seenAt`, `roster` (`showRawT3Projects`, `sectionOrder`, `pinOrder`: the sidebar's local
  layout; which Bots are pinned and in which section is BotState). The theme stays in bot-ui's
  `useTheme`. No notification prefs: the in-browser switches never fired and are gone (research 18
  bug 1); notifications are the launcher's pushes (Web Push "This device" is docs/hld/phone-loop.md
  §5.5). Their old `notifications`/`bots` keys stay in storage, unread.
- **Push notifications** (ntfy and Web Push, sent by the launcher; FOUNDATION.md §13) are not local prefs:
  `usePush()`, `savePush(patch)`, `setBotPush(slug, on)`, `sendTestPush()` from `~/lib/push`
  (bot-kit `notify` for the types and pure helpers). Per-Bot push is the launcher's `mutedBots`:
  the details pane's switch, kept while push isn't set up too. The page never calls `new Notification()`:
  every notification is the service worker's, from a push. This browser's Web Push subscription
  ("This device") is `~/lib/webpush` (`enableDevicePush()` from a tap, `disableDevicePush()`,
  `removeDevice(id)`, `testDevicePush(id)`, `syncDevicePush(info)`; which launcher entry is this
  browser's: localStorage `openbots:webpush:v1`).
- **The installable app** (docs/hld/phone-loop.md §5; feature `pwa`): `public/manifest.webmanifest`
  and icons (`node scripts/make-icons.mjs` renders them from the favicon's face), and a hand-written
  service worker, `src/sw/sw.ts` (wiring) over `src/sw/routes.ts` (pure decisions, tested), built by
  vite.config.ts's `openbots:service-worker` plugin as `dist/sw.js` with its precache list (the
  ~3.4 MB shell) and `openbots-build.json`'s build id injected. Rules: it never intercepts another
  origin's request (the server, the launcher API, attachments) and never caches an API answer;
  pages are network-first (2.5 s) with the saved shell as the fallback; `/assets/*` cache-first. The
  worker must stay ONE file (a classic script): the build fails if it imports a chunk, so never
  import from `src/sw/` in app code (copy a constant, with a test that they agree, as `lib/reach.ts`
  does). `~/lib/pwa` registers it only in a production build, in a secure context, and when
  `/openbots.json` says `serviceWorker: true` (Fable r1 change 8: the shared dev stack serves a built
  bundle, so a dev launcher keeps it off unless `--service-worker`); otherwise it unregisters this
  origin's worker and deletes its `openbots-*` caches. A waiting build shows the lasting "Update
  ready · Reload" toast. `--no-service-worker` makes the launcher serve a self-removing worker
  (static.mjs `KILL_SWITCH_WORKER`). `~/lib/reach` says which hop failed offline (this device, the
  computer, the server on it; the `reach-banner` on chat screens, `connection-notice` elsewhere);
  nothing is answerable or queued offline. A push's `?card=<request id>` opens the chat at that card
  (features/chat/CardLink.tsx: ringed, or "Answered already…" when it closed). The needs-you count
  sits on the tab title, the favicon and the app badge (features/pwa/badge.ts).
- **Server data comes from the adapter's atoms** through `t3` in `~/connection/client` and the
  hooks in `~/connection/hooks` (`useActiveEnvironment`, `useShellState`, `useServerInfo`, …).
  Don't build Effect layers or open sockets in features. Run adapter commands with
  `runCommand(t3.<area>.<command>, input)` from `~/lib/commands`.
- **Writes outside project roots go through the launcher control API** (`~/connection/control`),
  never through T3 or the browser. Inside a project, use `t3.files.*` (T3's file RPCs).
- **No credential goes to the server's port unless this install's server holds it**
  (`apps/openbots/src/serverGuard.mjs`; review of fix/cli-polish: while T3 is down or restarting,
  another program, another user's on a shared host, can take the port). In the supervisor every
  bearer comes from the guarded launcher session (`limitsSession.token()`: limits, session
  restarts, saved rules, chat deletes) or the notifier's guarded need-token; the remote gate
  forwards a phone's request only while the guard passes. A new worker that connects to T3 with a
  credential takes its token from one of those, never from a cached copy across a lost connection.
  On Linux the guard fails closed when /proc can't tell; with another program on the port it
  revokes the issued session. `start` counts the server as up only when its process group holds
  the socket.
- Effect language-service rules from T3's tsconfig apply (e.g. no `new Date()` in Effect code).
  bot-web relaxes the browser-global ones like T3's apps/web does.

## The T3 adapter

T3 lands ~50 commits a day; its client packages are an internal API. `packages/t3-adapter` is
the one place that knows them, so a T3 bump is fixed there and nowhere else ("make the adapter's
typecheck and tests pass"). It owns the Effect layer wiring and maps T3 objects to **our plain
types** (`src/types.ts`: copies, ISO timestamps, T3 union values kept as `string` so new values
flow through instead of breaking a switch, `unknown` fallbacks like `RoutineSchedule`).

| Import | For |
| --- | --- |
| `@open-bots/t3-adapter` | `makeT3Client(host)`, `runT3Command`, plain types, `resolveVersionSkew`, `stripPairingSecretsFromUrl`, constants |
| `@open-bots/t3-adapter/types` | the plain types only (safe in bot-kit: no runtime code) |
| `@open-bots/t3-adapter/ids` | T3's ID brands (`EnvironmentId`, `ThreadId`, …), e.g. for bot-kit schemas |
| `@open-bots/t3-adapter/checks` | T3 limits/validators for contract tests (e.g. routine schedules) |
| `@open-bots/t3-adapter/script` | a Node client for scripts (`withT3Script`): launch/send, follow/`recordThread`, approvals (`accept`/`acceptForSession`/`decline`/`cancel`), answers, secrets, `detachSessions`, `restartIdleSession` (bot-web's, below), `threadRecordUsage` (T3's full thread record, as `usage.backfillAtom` reads it), `liveWindow` (what a client's bounded snapshot holds), `listThreads`, `deleteThread` (QA cleanup), provider instances (`upsertLocalAcpInstance`), QA routines (`upsertRoutine`, `runRoutineNow`); and `watchShell(options, { onItem, onOpen, signal })` for long-lived watchers (the launcher's push notifier): the live shell as `ShellItemView`s with promise lookups (`pendingPreview`, `runRoutineId`, `routines`), `orchestration:read` only |
| `@open-bots/t3-adapter/fixtures` | `replayThreadStream(stream, upTo?)` and `replayMismatch(stream, finalJson)` over a `recordThread` recording; same `ThreadView` as `t3.thread.viewAtom` |
| `@open-bots/t3-adapter/shared/<x>` | re-exports of `@t3tools/shared/<x>` for bot-ui's T3 copies |

One file per area, each a `make<Area>(rt)` factory composed by `makeT3Client` (`src/client.ts`):
`runtime.ts` (layers, platform, persistence over a tiny `T3Host`), `servers.ts` (list, pair,
retry, remove, server info, version skew), `shell.ts` (`ProjectSummary`/`ThreadSummary`,
attention inputs), `thread.ts` (summary, `viewAtom`, the chat read model `chatAtom` via `chatView.ts`, and the chat commands), `files.ts`, `routines.ts`,
`bots.ts` (Bot workspaces, the bots instance, `restartIdleSession`: a quiet thread's next turn starts a new session), `usage.ts` (plan windows `planAtom`, usage summary `summaryAtom`, one thread's runs and turn tokens `threadAtom`, its older runs paged from history `historyAtom`, every run and turn with tokens from T3's full thread record `backfillAtom`; the pure parts in `threadUsage.ts`), `computer.ts` (a thread's server-browser tabs `computerAtom`, `streamAccessAtom`, `connectStream`, `framePainter`), `search.ts` (T3's cross-chat message search `messagesAtom(env, query)`: a word of 3+ letters (T3 searches nothing shorter), cut to 200 characters, at most 50 matches, ONE per thread in T3's rank (whole words, then the person's messages), each with its `messageId` (the chat opens on that row), `quality` and `hits`; `messageSearchQuery`), `commands.ts`. bot-web makes one client, `t3` in `~/connection/client.ts`:

```ts
const shell = useAtomValue(t3.shell.atom(environmentId));          // ShellView
const result = await runCommand(t3.routines.upsert, { environmentId, title, prompt, … });
if (!result.ok) toast(result.error);
```

**Adding a slice** (F2/F3 and the chat builder do this):
1. Add our plain types to `src/types.ts` (never re-export a T3 type; brands come from `ids.ts`).
2. In the area file, map client-runtime atoms with `Atom.make((get) => toView(get(…)))` (use
   `Atom.family` per environment, and a constant atom for `null`), and wrap commands with
   `wrapCommand(atomCommand, toT3Input, fromT3Result)` so callers get `CommandResult`. Shared
   client-runtime families live in `rt.core` (create new ones there, once).
3. Expose it from `makeT3Client`, export new names from `src/index.ts`, and add a test of the
   mapping next to it (`src/*.test.ts`, fixtures cast `as never`).
4. Pure helpers a Node script needs go in a file without client-runtime imports (like
   `providers.ts`, `botsInstance.ts`), because scripts run under Node's type stripping.

## The launcher control API

The `openbots` supervisor serves a tiny HTTP API on **127.0.0.1:4779** (`--control-port`,
`OPEN_BOTS_CONTROL_PORT`) for writes bot-web cannot do through T3 because they live outside
project roots. Code: `apps/openbots/src/control/`; typed client: `@open-bots/bot-kit/control`.

- **Auth:** `Authorization: Bearer <token>` on every request (bar CORS preflights, the challenge,
  a phone's claim and a ticket's redeem). The token is
  minted by the first `openbots start` into `<state>/control/token` (0600) and reused across
  restarts. `openbots pair`/`open`/`connect` put the API's URL in the link's query (`control=`) and
  a one-time ticket in its fragment (`controlTicket=`, `control/tickets.mjs`: minted over the bearer
  at `POST /v1/pairing/tickets`, memory only, 60 s, one use), never the token: the link sits in
  `xdg-open`'s argv. bot-web's `/pair` strips both from the address bar, swaps the ticket for the
  token (`POST /v1/pairing/redeem {ticket}`, no bearer, local only, an allowed Origin or none:
  410 `ticket_used`/`ticket_expired`, 401 `bad_ticket`, which the page turns into "run `openbots
  open` again") and, once the pairing succeeds, saves the token for that server (`~/connection/control`, keyed by environment id):
  a token is used only while its server is active, and Forget drops it. Rotate: delete the file,
  restart, pair again.
- **Loopback only:** bound to 127.0.0.1, loopback peers, `Host` must be the loopback address
  (DNS rebinding). **CORS** answers only bot-web origins the launcher registered: `start` adds its
  own web port, `pair --web-port N` adds `http://127.0.0.1:N` and `http://localhost:N`.
- **Writes only in launcher-managed roots** under the state dir: `claude-bots/`, `codex-bots/`, `codex-bots-zdotdir/`, `connectors/`,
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
- **AGENTS.md refresh on ensure** (`personaRefresh.mjs`, bot-kit `planAgentsRefresh`): at start
  and on each `POST …/ensure`, a Bot's `AGENTS.md` is rendered again from its `bot.json` (with this
  launcher's working rules, Codex's form on `codex-bots`) and rewritten only when `bot.json` and
  `AGENTS.md` still match the digests in its `BotState.generated` and the render differs. A hand
  edit (drift, which the edit page reports) or an edited `bot.json` is left alone. The new digest
  is written with If-Match; the file keeps its mode. After a `POST` ensure the Bot's quiet threads
  get their provider sessions restarted (`sessionRestarts.mjs`: the adapter's `restartIdleSession`
  through the launcher's T3 session, busy ones asked again later), so the next turn reads it; at
  start none is needed (T3 starts with the API).

| Endpoint | What |
| --- | --- |
| `GET /v1/health` | `{ ok, api: 1, launcher, t3Version, dev, t3StartedAt }` (`t3StartedAt`: when the supervisor last started T3, ISO, or null) |
| `GET /v1/bots-provider` | the bots `CLAUDE_CONFIG_DIR`, whether settings and a login exist, the login command, `mcpServers` (allowed, denied, `configuredElsewhere`, `widening`, `unsafeNames`, `unexpected`: servers a Bot session got anyway), `problems`, `droppedSettings` (permanent), `unvalidatedSettingsKeys` (nothing shows these yet; F4 will), `sandbox` (`available`, `missing`, `binaries`, `toolsBin`), `providerEnvironment` (the instance's managed variables: `PATH`, with the dedicated `$HOME` the AWS and `$OPEN_BOTS_HOME_POINTERS` pointers, the `$OPEN_BOTS_PROVIDER_ENV` variables, the Bots' `TMPDIR`/`CLAUDE_CODE_TMPDIR`), `devWithClaude` (a dev launcher's `--with-claude`, null in prod: false and Set up registers claude-bots off), `tempIsolation` (`{ cap, notDenied }`: past `cap` Bots' temp dirs some stay open to other Bots, a readiness error), `hostContext` (counts of excluded memory globs and hidden host skills), `textGeneration` (where T3 writes thread titles and git texts, from its settings.json: `instanceId`, `model`, `pinned`, `projectOverrides`, `warning` when it is not a bots instance, and its `reason`, which readiness titles it by), `models` (`{ restricted, available, hostHaiku }`: the model slugs that resolve on this host, from the bots settings' `modelOverrides`; pickers offer only these; `hostHaiku`: the host's own default Haiku, which titles run on), `agentBrowser` (`{ allowed: false, t3Enabled, projectOverrides, warning }`: Bots get no browser in the MVP, and T3's own `enableAgentBrowserAccess` as its settings.json has it), `pinnedOff` (`{ on, warning, lastTurnedOffAt, lastKeys, turnedOffLastHour, pinFailingSince }`: T3's `linkedEnvironmentsEnabled` and `guestSharingEnabled`, which every start writes off and the supervisor writes back off within a minute when T3's settings page turns one on (t3Settings.mjs `PINNED_OFF_SETTINGS`, `pinSettingsOff`), noting each time in `<control>/pinned-off.json` (`recordPinnedOff`, a day; a pin that throws is `pinFailing`, `pinSettingsTick`: readiness says restart OpenBots, Home after 2 minutes); readiness check `server-links` (group server, never blocking, a safety check: Diagnostics and Safety on every install, whatever the provider) is an error while one is on and for a day after the last turn-back-off, with its time; Home says so only from 3 in an hour (`serverLinksHomeNotice`)), `builtInInstances` (`{ instances: [{ instanceId, enabled, configured, isolated }], projectOverrides, warning }`: T3's built-in `codex` and `claudeAgent`, which the launcher keeps off on empty homes of their own; `warning` once one is back on), `serverHome` (`{ path, dedicated }`: the `$HOME` T3 and every Bot session run with) |
| `POST /v1/bots-provider/ensure` | create that dir and (re)write its `settings.json` (idempotent); then the AGENTS.md refresh, above |
| `GET /v1/codex-bots` | the `codex-bots` instance (docs/hld/codex-bots.md): its `CODEX_HOME`, whether `config.toml` and an `auth.json` exist (never read), the login command, managed `launchArgs` and `providerEnvironment`, the `codex` found (`wrapper`), the sandbox trial, `readDenies`, `codexConfigInFolder` (Bot folders holding `.codex/`, `.agents/`, `AGENTS.override.md` or `.git`), kept and dropped config keys, `problems`, and `approvalChecks` (rollout lookups that found or missed the call) |
| `POST /v1/codex-bots/ensure` | create `CODEX_HOME` and (re)write its `config.toml` (idempotent; runs before the instance is registered, and again after Bot folder changes); then the AGENTS.md refresh, above |
| `GET /v1/codex-bots/folder/:botId` | lstat the Bot folder for what Codex would load by itself: `{ folder, names }` (bot-web checks it before every send to a Codex Bot) |
| `POST /v1/codex-bots/call-result` `{ callId, folder }` | what a Codex Bot's call did, read from its rollout and bound to the asking Bot folder (codexRollout.mjs `codexCallResult`): a patch's files (`paths`, in the folder's spelling: T3 keeps only the first, and has no item while the patch asks, CP-03/CP-06) or a command's `exitCode` and the end of its `output` (Codex never closes an approved command its read-only sandbox refused, RC3-03); bot-web's `useCodexCalls` feeds them to the feed (`FeedOptions.codexCalls`, bot-kit `codexCalls.ts`) |
| `POST /v1/codex-bots/approval-check` `{ callId, kind }` | what accepting a Codex approval would do, read from the session's rollout (tail first): `sandboxed`, `escalated`, `stdin`, `allowed`, `protected` or `unknown`, with a `reason` (and `paths` for a file change). Only `sandboxed` and `allowed` may be accepted |
| `POST /v1/bots/edit-check` `{ folder, files }` | may a Claude Bot's "Allow edits this session" grant answer a file-change card for these files (FOUNDATION.md §11k): `{ allowed, reason, paths }`; `allowed` only when the folder is a Bot folder and every file is an absolute path that resolves (`canonicalPath`, links followed) inside it and is no persona or protected path (any letter case) |
| `GET /v1/bots/:bot/rules`, `POST /v1/bots/:bot/rules/check` `{ threadId, requestId }`, `POST /v1/bots/:bot/rules` `{ threadId, requestId, exact, nextTime? }`, `DELETE /v1/bots/:bot/rules/:rule`, `POST …/:rule/suspend` `{ reason, requestId? }`, `POST …/:rule/resume`, `GET /v1/bots/:bot/rules/uses?thread=` | saved approval rules ("Always allow", docs/hld/saved-rules.md §16, `rulesApi.mjs`): the Rules section's list (`status: "broken"` with `problem` answers nothing), whether a card may be a rule (`{ offered, kind, summary, exact, next, saved, tool, note, reason }`, `exact` the bytes it would match, `tool` for a web card the tool Claude's own record names (WebFetch or WebSearch: T3 shows both alike; the card's title comes from it), `next` it can't be answered any more: its session ended, or T3 closed it with nobody's answer (a Stop, a restart: `closedApproval` reads it back from T3's request and item), `saved` that Allow next time's rule exists already and its store answers (the audit verifies; its `created` line says `nextTime: true`), `note` why this tool and place never get a rule), "Always allow" (the launcher reads the card from T3 itself, saves the rule, answers the card Allow once; `nextTime: true` is "Allow next time" on an ended card: the same qualifier and raw-call check, the rule only), revoke, suspend (a Deny that lost the race: `deny-race`) and resume, and the cards rules allowed (the feed's "Allowed by rule"). Kinds: edit, command (only while the sandbox is required and available and the cwd and shell pins hold), web-host (one host for WebFetch, the URL from Claude's record) and destination (one known email address, your own or in your account's domain, of one outbound connector tool, at most 20 a day, each routine send pushed; never a channel, DM or repo), web-host fetches in routines capped at 20 a day and pushed. Settings → Rules lists every Bot's |
| `POST /v1/rules/claims` `{ threadId, requestId, owner }`, `DELETE /v1/rules/claims` | who answers a card (`ruleClaims.mjs`): bot-web claims a card the user answers (`user`, never refused) and its edit grant's (`grant`); the launcher's rules answerer leaves a claimed card alone |
| `PUT /v1/bots-provider/ask-rules` `{ rules }` | the launcher-managed connector `ask` rules (`mcp__<server>__<tool>`); the user's own rules stay |
| `PUT /v1/bots-provider/options` `{ sandbox?, userMcpServers?, unsandboxedConnectors?, confirm? }` | super-user choices: `sandbox: "optional"` lets Bots run where the sandbox cannot (show a warning), `userMcpServers` adds names (`[A-Za-z0-9_-]`) to the MCP allowlist, `unsandboxedConnectors: true` allows connector grants that write, send or delete while Bash runs unsandboxed (needs `confirm: "full-access-to-every-connected-app"`, else 409 `confirm_required`) |
| `GET /v1/executor` | Executor status: mode (managed/external/fake), reachable with the key, key file sound, its key and data dir denied to Bots (`protection`), sidecar, check-host findings. Never the key |
| `GET /v1/executor/catalog[?fresh=1]` | grantable apps (management app left out): requirements (provider, auth methods), linked accounts, tools with connectors-mcp names and classes; without Executor a 200 with `configured: false`, `mode: null`, no apps (connect, disconnect and grants are 409 then) |
| `POST /v1/executor/sign-in` `{ app, requirement, method?, account?, label? }` | sign in inside OpenBots (apps v2, `executorSignIn.mjs`): Executor's account-connection API with `redirectUri` = the tab's own (allowed, loopback) origin + `/apps/callback`; answers `redirect` (open `authorizationUrl` in the popup), `completed`, `fields` (the key form: a method's fields from its JSON schema) or `client-required` (Google/Microsoft: the sign-in key card, `family`, the exact `redirectUri`). `account`: sign that account in again. A phone: 409 `phone`. A managed Executor gets every registered bot-web origin in `EXECUTOR_URL_ALLOW_HTTP_ORIGINS` (a new one is recorded in executor.json `callbackOrigins` and Executor restarts once); an external one's owner adds them (`executor setup --external` prints what). Refusals carry a plain `code` and Executor's words only in `detail.raw` |
| `POST /v1/executor/sign-in/complete` `{ callbackUrl }` / `…/submit` `{ connection, method, fields, check? }` | our return page's URL → `oauth/find` + `oauth/complete` (an `error=` is cancelled: `cancelled`, `redirect_mismatch`…) / a key: `credential-checks` first (`key_rejected` 422, `check_failed` 409; `check: false` is Connect anyway), then `submit`. Both refresh the Bots granted the app |
| `GET /v1/executor/sign-in-keys`, `PUT`/`DELETE …/:family` `{ clientId, clientSecret }` | the owner's one sign-in key per family (`google`: `https://accounts.google.com`; `microsoft`: both of its issuers) as Executor oauth-clients; never the secret |
| `POST /v1/executor/accounts/:id/rename` `{ label }` | rename an account (`PATCH /v1/accounts/:id`) |
| `GET /v1/executor/connections/:id` / `POST …/:id/cancel` | a sign-in's connection (the fallback poll while the popup is open; a completed one regenerates the Bots it unlocks) / cancel it |
| `GET /v1/executor/icons/:file` | an app icon from our origin: `<16 hex>.(svg\|png\|webp)` from catalog.executor.sh, fetched once into `<state>/executor/icon-cache` (0600), served with its type and `default-src 'none'`; bot-web reads it with the bearer and shows it from a blob (`~/lib/connectors/icons`). A DEV launcher's QA points it at a stand-in (`OPEN_BOTS_DEV_APP_ICONS_URL`) |
| `GET /v1/executor/live` | SSE (`executorLive.mjs`): ONE launcher-held stream on Executor's `/dashboard/api/live/overview` while any tab listens, fanned out as `apps` (each app's status, research 22 §5) and `change` (OpenBots' own changes); bot-web re-reads the catalog on either (`useAppsLive`) |
| `POST /v1/executor/disconnect` `{ app, requirement, account }` | unlink, and delete the account when no other app uses it (`revocation: "manual"`: revoke at the service too) |
| `POST /v1/executor/turn-on` `{}` | Set up apps (the first Connect; one tap): `executorCli.mjs` `turnOnExecutor` (the `executor setup` + `start` path, installing the pinned release; managed unless one is set up) in the background, one at a time; `GET /v1/executor` adds `turnOn` (`{ state: idle\|starting\|on\|failed, error, at, progress, reason: host\|install\|start }`). A DEV launcher with `OPEN_BOTS_DEV_EXECUTOR=fake` turns on the fake (QA), `unsupported` answers as an old glibc |
| `POST /v1/executor/remote` `{host}` | Use another computer (user@host): `executorRemote.mjs` checks the host and answers `{ state: "coming_soon", host, message }`; contacts nothing |
| `GET /v1/executor/available` | Executor's catalog (`/dashboard/api/catalog`; a managed Executor reads the public feed `https://catalog.executor.sh/index.json` unless `executor setup --catalog-url` names another): `{ entries: [{ id, package, name, description, category, rank, auth: [{ method, kind, label }], icons: [{ url: "/v1/executor/icons/<file>", theme }], added }], custom: ["mcp"] }` (`executorApps.mjs`); `GET /v1/executor/catalog`'s apps add `status` (connected, not_signed_in, signed_out, down, not_deployed, no_sign_in), `icons` (their own `data:` images), `copiedFrom`, requirements' `cardinality` and `methods` (a key's `fields`, an OAuth `family`), accounts' `signIn` and `health` (`executorShape.mjs`) |
| `POST /v1/executor/apps` `{ entry, name? }`, `POST /v1/executor/apps/custom` `{ name, url }` | add a catalog entry (`/dashboard/api/catalog/import`) or an MCP server URL (`/dashboard/api/apps/import`; https, or http on loopback; no credentials, query, fragment, link-local/metadata address or OpenBots/Executor port, also after one DNS lookup; 4 KiB). Grants nothing: a slug a Bot's saved grant names is refused (`slug_granted`) and an app Executor slugged onto one is deleted again. Codes `name_taken`, `import_failed`, `https_required`, `blocked_address`, `launcher_port`, `bad_url`; `app_held` (502) when Executor slugged it onto a granted name and the delete failed: the slug goes into `control/app-quarantine.json` (`appQuarantine.mjs`), every grant is installed without it and every ensure pauses an entry that carries it (`paused: "app_held"`). A local app (`http://` loopback) adds its exact origin to executor.json `localOrigins` and restarts the managed Executor: it runs with `EXECUTOR_URL_ALLOW_LOOPBACK_HTTP=false` and `EXECUTOR_URL_ALLOW_HTTP_ORIGINS` (those origins and bot-web's own only). Executor's import codes become ours: `url_unreachable`, `not_an_app`, `timeout`, `needs_key` |
| `POST /v1/executor/held/release` `{ slug }` | a held-back slug back, once Executor no longer lists that app (409 `still_there` before); `GET /v1/executor` `heldApps` lists them |
| `GET /v1/connectors` | every Bot's grant, whether it is installed and `paused` (`sandbox`, `mcp_json_changed`), and `policy` (`nonReadAllowed`, `sandboxed`, `unsandboxedOptIn`, `warning`, `confirm`) |
| `PUT /v1/connectors/:botId/grants` `{ version: 1, apps: [{ slug, account?, classes }] }` | apply a grant end to end (grants.mjs): a saved Claude Bot only (409 for Codex), read always, financial never, write/outbound/destructive only with the sandbox or the opt-in (409 `code: "sandbox_required"`); `rules --out` bundle, the Bot's `.mcp.json` `connectors` entry (exactly the launcher's own command line), then allowlist, manifest, install record, managed ask/allow rules and the pins. A failure leaves the previous grant as it was. Empty `apps` revokes. `PUT …/allowlist` is the same |
| `DELETE /v1/connectors/:botId` | revoke: `.mcp.json` entry, bundle, allowlist, manifest, install record; the audit is archived (`<state>/connectors-archive/<botId>/<ts>--<identity>.jsonl`, served only to that same Bot, never to a new one with the slug); rules recomputed |
| `POST /v1/connectors/refresh` `{ app? }` | regenerate installed Bots (after an account changed) |
| `GET /v1/connectors/:botId` / `…/allowlist` / `…/manifest` / `GET`/`DELETE …/bundle/:file` | the state as stored; `PUT …/manifest` and `PUT …/bundle/:file` answer 405 (the launcher generates them) |
| `GET /v1/connectors/:botId/audit?limit=N` | the connectors-mcp audit tail, newest first (no inputs, only hashes); a revoked Bot's newest archive (`archived: true`); `chain` verifies the hash-chained log against the heads recorded on ensure (`verified` / `altered` / `unchained`) |
| `GET /v1/bots` | `{ root, roots, taken, bots: [{ botId, folder, state, problem, revision }] }`: Bot folders live at `<root>/<slug>`; a new slug must avoid `taken` (folders, states and connector state) |
| `GET`/`PUT`/`DELETE /v1/bots/:botId/state` | BotState (never in the Bot folder: `<state>/bots-state/<botId>/state.json`; a `.openbots/state.json` in a folder is ignored and reported). ETag = revision; PUT checks shape, size (64 KiB), `slug === botId` and one-line section/tag. Over a stored state PUT needs `If-Match: "<revision>"` (428 without, 412 stale or `*`); with none, any `If-Match` is 412; `If-None-Match: *` = create only |
| `POST`/`GET`/`DELETE /v1/bots/:botId/folder` | create `<root>/<botId>` exclusively (409 if the name is in use, or connector state by that name exists), with a creation record (inode + nonce) and the nonce in `.openbots-creation` until the state is saved (an earlier Bot's Claude transcripts and Codex session logs filed under that path go: `leftovers`; 409 `transcripts_kept`, nothing made, when some Claude ones can't, since the new Bot would see them) / what deleting it removes (`checkouts`, `unreadable`, `transcripts`: sessions, files, provider logs, Codex sessions, bytes, `kept`) / delete it: a plain dir with a `bot.json` (or made by POST for a create that failed: inode AND nonce match), no `.git` anywhere, nothing it can't read, no symlink; then, with no folder left there, its conversation outside it (`control/transcripts.mjs`: Claude's `<claude-bots>/projects/<key>` for both spellings, the key exactly as Claude 2.1.296 names it, and those sessions' `tasks/`, `debug/`, `file-history/`, `session-env/`, `todos/`; T3's `events.<thread>.log[.N]` of the threads the stored state names, only under the state root; Codex's `<codex-bots>/sessions/**` and `archived_sessions/` `rollout-*.jsonl` whose session_meta `cwd` is exactly the Bot folder, `codexSessions`; Codex's own SQLite copy stays, and the dialog says so), exact names only, and a session only when the `cwd` Claude recorded at its start is exactly the Bot folder (`foo/notes` and `foo-notes` share a project dir: the other folder's sessions and the shared `memory/` stay), symlinks refused, each item's real path checked again right before it goes, reported in `transcripts` (`kept`: what stayed, never a failure), swept again 3 s, 10 s, 60 s, 3 min and 10 min later (T3 logs the sessions closing, a Codex thread just after the minute: `RESWEEP_MS`; a session the first sweep found the Bot's goes then even when its close wrote the transcript back with no `cwd`, QA-2 B2). Call it before removing the state. A permission error answers 403 with a reason |
| `DELETE /v1/bots/:bot/chats/:thread` | deletes one side chat (docs/hld/side-chats.md, `chatsApi.mjs`): the launcher reads the thread from T3 with its own session (its project must be the stored state's, in the Bot folder; never the stored home thread or an earlier one: 409), takes its runs' native session ids from T3's record, deletes the thread, then removes only those sessions' transcripts and per-session files (each only when it ran in the Bot folder), their Codex rollouts and T3's log of the thread (`planChatTranscripts`); the same sessions and log are swept again at 3 s, 15 s and 2 min (a Claude session T3 closes after the delete writes its transcript back within a second with no `cwd`; named by the chat's own session id from T3's record, in the Bot's project dir, it goes too, while one recording another folder, a link or a non-file stays: `knownSessions`, QA-2 B2): `{ deleted, transcripts }`. 503 without the launcher's T3 session (a sidecar) or when T3 doesn't answer (only T3's not-found is a 404). A chat a phone's server session deletes itself skips this route: the supervisor's chat sweep (`chatSweep.mjs`, a minute after start, then hourly, the same guarded session) keeps the native session ids of every listed chat of each Bot's project (active and archived, never the home chats) in `control/chat-sweep.json`, and once T3's record of a kept chat (or of a recorded `chatThreadIds` one, in the Bot folder) is deleted in this project (`deletedAt`) removes its sessions and log the same way (`removeChatTranscripts`; none of a session a home or listed chat uses), again at each sweep for a day. T3 never hard-deletes a thread, so "no such thread" for a home, listed or kept chat means another database (a reset or restored home, a migration): then, and while the current home chat doesn't read as present in the project, nothing of that Bot's is removed. A failed list, an unreadable record or an unreachable server removes nothing either. `chatRecord` reads the project list once per session |
| `POST /v1/bots/:bot/chats/:thread/claude-session` `{}` | CP-05: bot-web calls it before a send to a Claude Bot's chat whose newest Claude run failed (bot-kit `claudeSessionMayBeStale`). A run that failed before Claude saved its first prompt (no sandbox tools, the CLI stopping at start) leaves T3 resuming a native session Claude never made ("No conversation found with session ID …", a move to Codex and back included). For each claude-bots session of the quiet chat with no `<id>.jsonl` in any `<claude-bots>/projects/*/`, the launcher writes an empty one (0600, the Bot folder's project dir) and restarts the chat's session: T3's own recovery (ClaudeAdapterV2 `hasEmptyClaudeTranscript`: the resume is refused, a fresh session starts with a context handoff) then runs. Both halves are needed (the failed query keeps T3 from checking): `{ repaired, restarted }`, `state` scope. `node scripts/qa/claude-stale-session-e2e.ts` proves it on a private T3, native Claude and a stub model |
| `POST /v1/bots/:bot/chats/capture` `{}` | right before a Bot's delete (bot-web, before removing its project): the launcher lists every thread of the stored state's project from T3 (active and archived) into `<bots-state>/<bot>/threads.json` (6 h), so the folder delete sweeps their logs too (side chats, routines' fresh-chat runs); recorded `chatThreadIds` never name what is swept: `{ threads }`. Phone scopes: `CHAT_ROUTE_SCOPES` (admin), and a BotState write that changes `chatThreadIds` is admin (`chatThreadIdsChanged`) |
| `POST /v1/drafts` `{text}` | New Bot › Describe (research 23, `draftsApi.mjs`): ONE turn on T3's `textGenerationModelSelection` (the chat titles' model: claude-bots on Haiku, the `fake` instance on a dev launcher without `--with-claude`; any other instance is a 503), never a Bot's chat: bot-kit `describePrompt(text)` (≤20,000 characters: 400/413) in a throwaway project and Supervised chat in `<state>/drafts/<id>/` (adapter `draftTurn`: every approval and question declined, 150 s), then the chat, project, folder and its transcripts go (swept again at 3 s, 15 s, 2 min). One at a time (409). `{ reply, model }`; bot-web turns the reply into a draft with `parseDescribeReply` → `parseImport` (the import preview, `draft-notice`). Admin scope. The fake agent answers the describe marker with `scripts/describe.json` |
| `GET /v1/status/bots` | the status and waiting digest (research 28 §5 item 1, `statusDigest.mjs`, bot-kit `status` `buildDigest`): per Bot `{ health, lastRun, waiting: { count, cards, byKind, handoffs, heldMessages, asksYou }, nextRoutine, runsToday }` plus `totals` and the install's `timeZone`, read through the launcher's own server session (shell snapshot, projects, routines, the newest message of a Bot's 4 most recent chats, each card's detail: the adapter's `RoutinesSession` `listThreads`/`pendingPreview`) and its own state (limits, the handoff ledger, the channel hosts' held records, the notifier's `stale-request` entries of the last day: `staleToday`); never a database. `openbots status --bots [--json]` prints it (`controlCall.mjs`: the master token after the API's proof). `asksYou` is bot-kit roster `asksYou` (a closing question or a hand-back phrase in the reply's own prose; code, quoted lines and quoted text don't count): the Home row's quiet ring (`waitingOnYou`, `data-waiting-on-you`) and a reply-ready or routine push's "is waiting on you" (counted in "N Bots need you") use the same rule. 503 `UNAVAILABLE` without a server session. Scope `read` |
| `POST /v1/bots/:bot/fresh-start` `{ expectHome, newThreadId }` | Start fresh (research 25 §6.2, `freshStart.mjs`, bot-kit `planFreshStart`): both chats must be the Bot's and the home quiet (409), the new chat made empty, pinned, auto-settle off, the state written over the revision read (412), home-bound routines moved (a paused one stays paused), then the old chat unpinned and renamed "Before 21 Oct"; nothing deleted. Idempotent per `newThreadId` (a retry finishes what a failure left). Scope `state` (a phone may) |
| `GET`/`PUT /v1/bots/:botId/memory/<path>` | a memory file of a Bot folder (`MEMORY.md`, `USER.md` or `memory/…/<name>.md`, up to 4 segments, never an instruction name such as AGENTS.md): `{ path, contents, size, revision }` / `{ contents }` written atomically (512 KiB cap, mode kept). No symlink on the way (403), regular single-link files only (409; also 409 when it vanishes mid-save); missing: 404 `no such memory file`. ETag = content-hash revision; over an existing file PUT needs `If-Match` (428 without, 412 stale); a new file takes none |
| `GET /v1/notifications` | push through ntfy (FOUNDATION.md §13): `{ config, tokenSet, configured, worker: { state, detail, since }, lastSent, counts, protection, server, defaultClickOrigin, problems }`. `config`: `enabled`, `server`, `topic`, `allowPrivateNetwork`, `privacy` (`summary`/`title-only`), `events` (`needsYou`, `routineDone`, `failed`, `limits`), `quietHours` (`enabled`, `start`, `end`, `timeZone`), `maxPerBotPerHour`, `clickOrigin`, `mutedBots`. Never the token. Off until enabled with a topic |
| `PUT /v1/notifications` | a patch of `config` plus `token` (a string sets it, `null`/`""` removes it, absent keeps it, except that a new server origin removes it: `tokenCleared`); 16 KiB; unknown fields and wrong types 400. The server is SSRF-checked when it, `allowPrivateNetwork` or `enabled` changes: 400 `private_address` (needs `allowPrivateNetwork`), `blocked_address` (link-local, metadata, reserved: always; the launcher's own ports on loopback: always), `https_required`, `bad_url`; `no_topic` when enabling without one; an unresolvable name saves with `warning`. Then the notifier starts, reloads or stops |
| `POST /v1/notifications/webpush/key` `{}` | Web Push (docs/hld/phone-loop.md §6): `{ vapidPublicKey }`, the browser's `applicationServerKey`; the key pair (`notifications/secrets/vapid.json`, 0600, Bot-denied) is minted on first use |
| `PUT /v1/notifications/webpush/subscriptions` `{ endpoint, keys: { p256dh, auth }, label?, expirationTime? }` | register a browser (the same endpoint keeps its id): `WebPushSubscriptionView` `{ id, label, endpointHost, createdAt, lastOkAt, lastError }`. Endpoints only on a known push service (`fcm.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`; 400 `push_service_unknown`), https, ≤ 1 KiB; keys a P-256 point and 16 bytes (400 `bad_subscription`); 409 `no_key` before the key, `too_many` past 20. Stored in `notifications/secrets/webpush.json` (0600, Bot-denied); no route ever returns an endpoint or keys. `GET /v1/notifications` adds `webPush: { vapidPublicKey, subscriptions }`, and `events.replyReady` (opt-in, default off) |
| `DELETE /v1/notifications/webpush/subscriptions/:id` | revoke one device's pushes: `{ removed }` |
| `POST /v1/notifications/webpush/subscriptions/:id/test` `{}` | one test push to that device (5 a minute); 410 when its push service says it's gone (the entry is removed), 502 for other refusals |
| `PUT /v1/presence` `{ clientId, view: { kind: "bot", slug } \| null, visible, focused, idleMs }` | phone loop phase 2: which Bot's chat this tab shows (`~/lib/presence` sends it on a change, every 20 s while visible, and a last "not visible" on pagehide). The bearer is the control; an allowed Origin is also required (no Origin: 403 `browser_only`), which keeps scripts from reporting by mistake; the OpenBots app (apps/bot-mobile) reports with no Origin as a native client (devices.mjs `isNativeClient`: `X-OpenBots-Client: native`, no Origin, no `Sec-Fetch-*`). Memory only; a report lapses after 45 s. Watching = visible with input within 2 min, focused or not: the notifier holds back that Bot's push of the moment. Attention = a visible, focused tab's last input (`attentionAt`): only attention after a card arrived marks it seen (`seen:<id>` in the push log), and a seen card gets no reminder. A phone's report (a device token) holds a push back but is never attention; a page with no input yet reports a day idle. `{ ok, ttlMs }` |
| `POST /v1/notifications/test` `{}` | one test push with the saved config (also while off); 409 `no_topic`, 429 after 5 a minute, 400 for the SSRF codes, 502 `ntfy_status`/`network`/`timeout` (the server's body is never echoed). Every refusal here and on PUT has `{ error, code, reason }`: `reason` says which one (e.g. `blocked_address` + `metadata` or `launcher_port`), for bot-kit `pushRefusalText` |
| `GET /v1/handoffs?bot=<slug>`, `POST /v1/handoffs/:id/send` `{ always? }`, `…/decline`, `…/answer`, `…/stop`, `GET`/`PUT /v1/handoffs/settings` `{ paused?, caps? }`, `POST /v1/handoffs/pause` | handoffs between Bots (docs/hld/handoffs-rooms.md "Phase 1 as built"; `handoffsApi.mjs`, the worker `handoffWorker.mjs`): a Bot's records sent and received (`{ status, problem, records, settings, timeZone }`; `?open=1` only the open ones, of every Bot without `bot`: the roster's and the badge's one read; the launcher reuses the ledger's parse while the file is the same one, its checks run on every read; `status: "broken"` while the ledger can't be read: nothing is delivered and every run counts as a handoff run), Send once or Always allow (the pair's rule: this direction, owner-started chains, bound to both Bots' identities), Don't send or Keep here, Send back the held answer, Stop, the pause and the daily caps (1-50); `pause` is Stop all's (and a roster Stop's): handoffs pause until Settings turns them back on (`settings.pausedBy: "stop"`). 409 when a tap doesn't apply now (a cap, one still open, a Bot made again on the slug, Always allow on a handoff whose text OpenBots marked), 503 without the worker. Phone scopes: the reads `read`, `pause` `limits` (it only narrows), every tap and the settings `admin` |
| `GET`/`PUT /v1/owner` `{ name }` | the owner's name, Settings › General › Your name (`ownerApi.mjs`, `<state>/control/owner.json` 0600; bot-web `~/lib/owner`): `{ name: string \| null }`, one for the install so the phone and the computer agree; PUT trims, collapses whitespace, makes blank null, refuses over 60 characters or a control character (400 `BAD_REQUEST`). Unset, the app shows the computer's short name. Phone scopes: GET `read`, PUT `admin` |
| `GET /v1/routines/clock` / `PUT /v1/routines/clock` `{ timeZone }` / `PUT|DELETE /v1/routines/clock/:taskId` | the routine clock (`src/limits/clock.mjs`, docs/hld/routine-proposals.md): the server's zone, the install's (the owner's; the first browser that sees none sets it), and each routine's record (bot-kit `RoutineClockEntry`: its wall time and zone, a once routine's state, the proposal card it came from). bot-web saves a record with every routine it saves (`~/lib/routineClock` `saveRoutine`) |
| `GET /v1/limits` / `PUT /v1/limits` `{ defaults: { runsPerDay?, weightedTokensPerDay? } }` | the cap on automatic work (bot-kit `limits` `LimitsOverview`): the launcher's `timeZone`, `day`, `resetsAt` (next local midnight), `defaults` (48 runs, no token cap), `worker` (`running`/`starting`/`error`/`off`), and every Bot's status |
| `GET /v1/bots/:botId/limits` / `PUT …` `{ runsPerDay?: n\|null, weightedTokensPerDay?: n\|null\|"default", resume?, acknowledge? }` | one Bot (`BotLimitsResponse`): `limits`, `override`, `today` (automatic and manual runs, weighted tokens), today's `pause` (which routines, T3 `updatedAt`), `events`, `armedSince` per routine (for missed slots). `acknowledge` = Keep paused; `resume` = Raise and resume (409 `still_over_cap` while the cap is at or below today's count, 409 with nothing paused, 503 without T3, 404 for a Bot the launcher has no state for). Entries carry the Bot's `identity` (bots.mjs `botIdentity`, as connector archives), so a new Bot on a deleted one's slug never inherits them |
| `DELETE /v1/bots/:botId/limits` | `{ removed: { config, ledger } }`: drops a deleted Bot's caps and counts (bot-web's `deleteBot`, after its connector state; a failure doesn't stop the delete) |
| `POST /v1/pairing/tickets` `{}` / `POST /v1/pairing/redeem` `{ ticket }` | a pairing link's one-time ticket (`control/tickets.mjs`): minted with the master token (local only, `device:mint`) as `{ ticket: "obt_…", expiresAt }` (60 s, memory only, a restart voids it); redeemed with no bearer (a local request, JSON, an allowed Origin or none) once for `{ controlToken }`. 410 `ticket_used` / `ticket_expired`, 401 `bad_ticket` |
| `POST /v1/devices/codes` `{ label? }` | remote access (docs/hld/phone-loop.md §7.6, §7.10): a phone claim code `{ code, expiresAt, link }` (12 Crockford characters, one use, 10 minutes, ≤ 5 open, memory only; 5 wrong tries void all). The master token on a local request only; 409 `remote_off` while remote access is off |
| `POST /v1/devices/claim` `{ code, label }` | no bearer: a remote request (the owner's login) with the remote web Origin (or, from the OpenBots app, none: a native client, `X-OpenBots-Client: native` and no `Sec-Fetch-*`, makes a `kind: "native"` device with `origin: null`, whose token then works only from a native client, devices.mjs `deviceMayCall`, test/nativeDevices.test.mjs), JSON, 10 a minute in total: `{ device, controlToken: "obd_<id>.<secret>", server: { url, pairingCode } }` (a 2-minute pairing with `orchestration:read` and `orchestration:operate` only, labelled `openbots-device:<id>`). 401 `bad_code` / `codes_voided` |
| `GET`/`DELETE /v1/devices/self`, `POST …/self/renew`, `POST …/self/renewed` | this credential: `{ device, scopes, local, remote, renewDueAt }` (the master token: `device: null`, every scope) / Sign out this phone / a fresh pairing and a rotated token (the old one works 2 minutes or until the new one is used) / revoke the sessions from before the renewal |
| `GET /v1/devices`, `DELETE /v1/devices`, `DELETE /v1/devices/:id` | `admin`: the phones; Revoke all phones (voids codes); Revoke one. A revoke removes the record, its Web Push subscriptions and its server sessions (by label): `{ revoked, sessionsRevoked, sessionsProblem }` |
| `GET /v1/remote`, `POST /v1/remote/check`, `POST /v1/remote/off` | `admin`: `{ state, host, ports, owner, urls, verifiedAt, off, problem, devices, gate, router, layout }`; a check now (the supervisor's re-verification); off (never on: `openbots url` / `remote enable` only) |
| `GET`/`PUT /v1/bots/:bot/computer`, `GET …/computer/frame?after=N`, `POST …/computer/input`, `GET …/computer/shots/:name`, `DELETE …/computer/profile` | a Bot's own browser (docs/hld/computer-use.md, `computerApi.mjs` on the supervisor's host; 503 without one): status `{ enabled, running, url, site, title, controller, signedIn, pending (never a token), steps (last 50) }` / On-Off `{ enabled }` through `computer/enable.mjs` (`admin`) / a ≤25 s frame long-poll: 200 `image/jpeg` with `x-frame-seq`, `-width`, `-height`, `x-controller`, 204 nothing newer, 409 off or not open; it ends when the client goes or the API closes / a strict `ComputerStreamInput` (Take over, Give back, pointer, keys, text: `computer` scope; 409 `not_in_control`) / a chat screenshot `<id>.jpg` (`image/jpeg`, nosniff, CSP sandbox) / Sign out of every site (`computer`) |
| `GET /v1/bots/:botId/spec`, `GET /v1/bots/:botId/memory` | `read`: bot.json `{ contents }` and the memory files `{ files: [{ path, size }] }` of a Bot folder, regular files only, never through a link (a phone's server session can't read files) |
| `GET /v1/channels`, `GET /v1/channels/:surface/manifest?profile=&name=`, `PUT …/:surface/tokens` `{ appToken, botToken }`, `PUT /v1/channels/:surface` `{ enabled?, botId?, profile?, notify?, session?, disclaimer?, transitAccepted? }`, `POST`/`GET`/`DELETE …/pairing`, `POST …/pairing/confirm` `{ userId }`, `GET …/held?link=`, `POST …/session` `{ link?, held?, keys? }`, `POST …/test`, `POST …/takeover`, `DELETE /v1/channels/:surface`, `GET …/messages?bot=` | Channels (docs/hld/channels.md, `channels/api.mjs`; surfaces `slack` and `telegram` (M2: `PUT …/telegram/tokens` `{ botToken }` checked with `getMe`, saved to `secrets/telegram.json`, fingerprint `<bot id>:…3f9a`; no manifest (404); the view adds `files`, `startLink` (`https://t.me/<bot>`) and the principal's `userName`; `POST …/pairing` adds `startLink` with the code; Disconnect is `revoked: "skipped"` with BotFather's /revoke step; `profile` is Slack's only (400 `one_profile`), `files` Telegram's only); both views add `reachable` (the router's list: `PUT … { reachable: [botId…] }`, ≤ 20 saved Bots, 404 `no_bot`; set here only, a message can switch among it, never add), `active` (who the router points at, when not the bound Bot) and `chats` (one per Bot))): the Slack view (`SlackView`: fingerprints `xoxb-…3f9a`, never a token; the bound Bot (`gone` once it was deleted: what the DM sends is then held for the next Bot, one line says so, and deleting a Bot removes its `chats.json` binding and `words.json` words), the principal, pairing, `workspaceMismatch`, session, gateway state, counts), the two manifests (`createUrl` = Slack's one-click link), tokens checked with Slack (`auth.test`, `apps.connections.open`) then saved to `channels/secrets/slack.json` (0600; 422 `bad_app_token`/`bad_bot_token`, 502 `network`), settings (409 `no_tokens`/`transit_required`/`no_bot`/`not_paired` to turn on; 400 `never_locked_down`), a 6-digit pairing code (10 min, one use, 5 wrong burn it, only from the tokens' own workspace (or its Enterprise Grid organization; a code from another one is a `foreign-code` journal line the pairing step names as `pairing.foreignAt`, never counted); the code is in the POST's answer alone: only its salted hash is stored), Confirm (the candidate becomes the owner, the session arms, Slack turns on when the Bot and the box are set), re-arm (a signed one-use 10-min link from the DM with the caller's own bearer, or without one from this computer only: 403 `link_required`, 400 `bad_link`; re-arming voids every unused link; what waited is listed first by `GET …/held` (`{ messages, defaultChoice }`, the link not spent) and runs only with `held: "send"` (with `keys`, the ones the owner was shown: only those move, `remaining` the rest); `discard` drops it, no choice discards on the workspace-approved profile and is 409 `held_choice_required` on the full one), a test line, "Use this computer" (a stood-down gateway takes over), Disconnect (`auth.revoke` through the gateway, the surface's state wiped, `steps` at Slack; `audit.jsonl` stays), and the channel chat's delivered message ids with the owner's words (bot-web's "via Slack"). Scopes: reads `read`, the re-arm and the held list `approve`, the rest `admin`; every route is in the §4.1 route-completeness table (`test/channels-routes.test.mjs` fails on an unclassified one) |

**Remote requests and scopes:** a request is remote when its Host is the remote launcher name or it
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

**The bots provider instance:** Bots run on T3 instance `claude-bots` (driver `claudeAgent`)
whose `CLAUDE_CONFIG_DIR` is `<state>/claude-bots/`, never `~/.claude`. T3's own built-in `claudeAgent`
and `codex` stay off in OpenBots' T3 (Rules; FOUNDATION.md §11g). The control API owns the
directory and its settings (see FOUNDATION.md §11); the adapter registers the instance with T3
(`server.updateSettings`, needs `providers:manage` and `orchestration:operate`). Whether it is
logged in is T3's call (`t3.bots.providerStatusAtom(env).authenticated`): a one-time
`CLAUDE_CONFIG_DIR=<state>/claude-bots claude` then `/login`, an API key, or inherited Bedrock
(as on the AL2 dev host). Never copy or symlink credentials. Bot threads are always Supervised
(`RUNTIME_MODES.supervised`). **Bots run ONLY on `claude-bots` or `codex-bots`** (plus `fake` in dev builds):
`botProviderRefusal` in the adapter refuses anything else in `t3.bots.createWorkspace`/`update` and a Bot
thread's `setModel`, the launcher refuses it in BotState writes (409 `provider_not_allowed`), and a client
built with `allowAnyProvider` (dev) may add only the fake agent (`fake`, or a worktree's own
`fake-wt-<hash>[-pid]` from `smoke:fake --worktree-agent`, `isFakeAgentInstance`). bot-web turns that on in Vite dev builds
(`npm run dev`, `npm run dev:web`), in `npm run preview:web` (its `/openbots.json`) and for a launcher-served bundle when the launcher runs in dev
mode (`--dev`, `OPEN_BOTS_DEV=1`: its `/openbots.json` carries `allowAnyBotProvider: true`), so QA
can create Bots on the `fake` instance either way; a prod launcher never sets it.
Bots get **only** the MCP servers `t3-code` and `connectors` plus the opt-in list in the options,
whoever adds others: a vendor wrapper `claude` may seed its own server into every new config dir,
and Claude reads `.mcp.json` from every ancestor of a Bot folder (so a server in `~/.mcp.json`
joins every Bot under `$HOME`). The bots `settings.json` carries Claude's own
`allowedMcpServers` (fail-closed for every source) plus name denies for every other server seen
(`mcpPolicy.mjs`, FOUNDATION.md §11a). While any Bot has connectors installed, it also pins every
stdio server by its exact command line (`serverCommand`: each installed `connectors` entry whose
`.mcp.json` entry still equals `installed.json`, env included, and the opted-in stdio servers'
configured commands) and every remote one by URL (`serverUrl`: T3's own `t3-code` at
`<t3>/mcp` from `<state>/control/endpoints.json`, and opted-in remote servers), so a `connectors` in a
parent folder's `.mcp.json`, or a remote one, cannot start. `npm run verify:mcp-pins` checks this
offline against the installed `claude`. Never add an MCP server to Bots by editing that file or a
Bot folder's `.claude/settings.json`; use `PUT /v1/bots-provider/options {userMcpServers}`. The
Bash sandbox is required unless the user opts out. On hosts without system `bwrap`/`socat` the
launcher's own live in `<state>/tools/bin` (this AL2 host: bubblewrap 0.12.0 built from the AL2023
SRPM, socat from AL2; 0555, sha256-checked against `<state>/tools/sandbox-tools.json` on every
probe, "sandbox tools changed" fails closed; FOUNDATION.md §5a) and reach only `claude-bots`: the
instance's T3 `environment` sets a `PATH` the launcher BUILDS (T3 does not expand `$PATH`):
`tools/bin`, root-owned system dirs, node's own bin dir and the dir of the server's `claude`,
never the rest of the server's PATH (Claude runs `git` and bwrap outside the sandbox, so a
program planted in a PATH dir would run with the user's rights); those non-system dirs and their
install prefixes are write-denied to Bots. `GET /v1/bots-provider` hands it out as
`providerEnvironment` (with the dedicated `HOME` also the `AWS_CONFIG_FILE`/
`AWS_SHARED_CREDENTIALS_FILE` pointers and those in `$OPEN_BOTS_HOME_POINTERS`, the `NAME=value`
pairs in `$OPEN_BOTS_PROVIDER_ENV` (e.g. a wrapper's own switches), and `TMPDIR`/`CLAUDE_CODE_TMPDIR` =
`<state>/bot-tmp`: the managed names are
`MANAGED_BOTS_ENVIRONMENT`, the same list in sandbox.mjs and the adapter, plus every other name the
list sends: the adapter registers each name and value of it, never one from the browser's environment)
and `t3.bots.ensureProviderInstance({ …, environment })` applies it (bot-web's Set up; keep passing it
from any script that upserts the instance; the launcher also refreshes it at every start). Claude's
`sandbox.bwrapPath` is honored from managed settings only, so it is not an option. The host's
secrets (`~/.claude`, `~/.codex`, `~/.aws`, `~/.ssh`, `~/.config/gh`, `~/.config/gcloud`,
`~/.config/op`, `~/.azure`, `~/.docker`, `~/.kube`, `~/.gnupg`, `~/.password-store`,
`~/.local/share/keyrings`, `~/.t3/userdata`, Claude's `~/.cache/claude-cli-nodejs` (every
project's MCP logs), the dirs in `$OPEN_BOTS_SECRET_DIRS` (":"-separated, relative to `$HOME` or
absolute: e.g. a wrapper's telemetry or credential cache), `~/.netrc`, `~/.npmrc`, `~/.git-credentials`,
`~/.config/git/credentials`, `~/.cargo/credentials{,.toml}`, and `$CODEX_HOME` when set; `config.mjs`
`HOST_SECRET_DIRS`/`HOST_SECRET_FILES`, the one list to extend) are Read- and sandbox-read-denied
under the user's home and the dedicated one, in both spellings of each (`verify:bots-offline` (r),
(r-home)). One Bot cannot read another's Claude data in the
shared bots config dir: the shared per-session dirs
(`CLAUDE_SHARED_DATA_DIRS`/`_FILES`: todos, file-history, session-env, shell-snapshots, …) are Read-denied
(literal paths only: **never write a `Read()` or sandbox read glob**, Claude's Linux sandbox expands it into one
bwrap mount per matching file and past 9000 arguments every Bot command fails; `verify:bots-offline` (q)),
the whole dir is sandbox-denyRead, and each Bot folder's root `.claude/settings.json` denies every other
project dir under `projects/` (other Bots', leftovers; their tool outputs and memory); `projects/` itself
stays readable because a session reads its own large tool outputs back from it (FOUNDATION.md §11f,
`verify:bots-offline` (x)). T3's own `t3-code` tools are denied by default:
every tool the pinned T3 defines is in exactly one of `T3_DENIED_TOOLS`, `T3_ASK_TOOLS` (empty in
the MVP) and `T3_ALLOWED_TOOLS` (`t3_environment_read`; `request_secret` is denied: only the denied
`schedule_task` takes its secretRef). **Bots get no browser in
the MVP:** every `preview_*`/`t3_preview_*` tool is denied (`T3_BROWSER_TOOLS`) and the launcher sets
T3's `enableAgentBrowserAccess: false`, because an agent tab opens in the user's persistent T3
browser profile (their sign-ins) and reaches every loopback port (FOUNDATION.md §11e); the Computer
row says "Not available yet" (`GET /v1/bots-provider` `agentBrowser.allowed: false`). And
`npm test` fails when a T3 bump adds one (`test/t3Tools.test.mjs`): classify it there (deny unless a
Bot needs it; always deny one whose arguments T3's server resolves as host paths, like
`preview_act` (its `upload` action) and `html_preview`/`html_render`: T3 reads them outside the sandbox and every
read deny). The settings' `env` turns background tasks, workflows and background MCP tasks off
(`MANAGED_ENV`: a background `sleep && echo` gave a Bot a turn of its own, RC-01), and every
`ensure` drops a wrapper's `model`/`fallbackModel` and sets `outputStyle: "default"` (the Bedrock
`modelOverrides` stay; `GET /v1/bots-provider` `models` lists what resolves, and bot-web's pickers
offer only that: Claude silently runs Opus for any other; a chat already on another one sends
nothing: a calm card above its disabled composer, "<model> isn't available on this computer", offers
the same switch, and readiness's Your Bots flags the Bot or a routine on its own such model:
prefs `modelUnavailableHere`, bot-web `ModelBlockedCard`; the intro, Restart intro, queued
Resume/Steer now, a routine proposal's Create and Run now refuse too (`~/lib/bots`
`botModelProblem`/`botSendProblem` as their provider problem, `useHostModels()`), and the routine
row says "model unavailable" (`routine-model-unavailable`); scheduled ones fire in T3 by themselves,
so the launcher's limits worker pauses every enabled routine on such a model at its next look
(`limits/models.mjs`: owner-paused ones untouched, never resumed by the launcher, the cap's resumes
skip them, one needs-you push per routine and model, a `model-paused` limit event), its row then
says "Paused: <model> isn't available on this computer" and Resume refuses until it's on a model
that works; test ids `model-blocked`,
`model-blocked-title`, `model-blocked-switch`, `model-blocked-pick`, QA-2 B3; `node scripts/qa/runtime-fixes-e2e.ts` checks it on a stub model). A listed model is no proof it runs
(fresh-install QA FI-02: a wrapper mapped Haiku 4.5 to a Bedrock profile the account could not use), so
the pickers say "on your plan" only for a model that completed a turn here (T3's usage summary under
the bots dir, bot-kit usage `provenModels`), and a run that fails with "model not available" shows
a plain card with the raw error folded and a one-click switch (bot-kit chat `modelUnavailable`,
prefs `switchTargetModel`). What Claude records for a failed API call (its "API Error …" or, for a
404, its own "There's an issue with the selected model…") is never shown as the Bot's words: the
feed folds a failed run's last reply into its card by T3's signal first (`apiFailure`: the run
failed with an `api_error[_<status>]` code and nothing came after the reply), a 404 is the model's
card, and Try again shows only where it can help (`retryCanHelp`: never after a 4xx but 401/403/408/409/429,
a too-long prompt, a bad image or a spent budget; those say "The provider refused this message"; a
401 or 403 is an expired sign-in, "Sign in to <provider> again, then try again." with Try again kept,
`signInProblem`, `signInName`, feed option `signInTo`; QA-2 B4). T3's own text generation (thread titles, title regeneration, git texts)
runs on `claude-bots` with the host's own default Haiku (`ANTHROPIC_DEFAULT_HAIKU_MODEL`, `models.hostHaiku`)
when it resolves, else the newest cheapest model that does (Haiku 5.5 before Haiku 4.5): the
launcher pins `textGenerationModelSelection` in its T3's settings.json at every start
(`src/t3Settings.mjs`, FOUNDATION.md §11d), never the user's `codex`. The host's own instructions and skills stay out of Bot
sessions: the settings carry `claudeMdExcludes` (every CLAUDE.md/AGENTS.md/`.claude/rules/**` from
the Bots root up to `/`, and the bots dir's own `rules/`) and `skillOverrides` "off" for every
skill in those folders' `.claude/skills|commands` (FOUNDATION.md §11b); the Bot folder's own
CLAUDE.md/AGENTS.md always load. **The Skill tool is denied** (`permissions.deny: ["Skill"]`,
`SKILL_TOOL_DENY`): a skill's `allowed-tools` pre-approve tool calls once its launch is approved,
its `hooks` run outside the sandbox, and a shell can write `notes/.claude/skills/x/SKILL.md`
which Claude lists in the same session, too soon for any `ensure`. Do NOT close that with bare
`ask` rules on Bash/WebFetch/Write/Edit: Claude evaluates ask before allow, and T3 sends "Allow
this session" as a session `allow` rule, so every later call would ask again. Do not add any
allow rule for those tools either. When Bot-side skills ship (none do in v1), replace the blanket
deny with a plugin-only route (FOUNDATION.md §11c "When skills ship"). Agent definitions
(`.claude/agents`, with `permissionMode`/`hooks`/`mcpServers`) are the same kind of risk: below a
Bot folder's root Claude 2.1.296 does not load them or any other nested `.claude` tree but skills
(`verify:bots-offline` (t), with root controls), so the Agent tool stays; the host's own
`.claude/agents` do load into Bots on a symlinked `$HOME` (at any depth, links followed), so every
`ensure` denies them by name (`Agent(<name>)`), and denies the `Agent` and `Workflow` tools outright
while any of them cannot be named, read or bounded (`hostContext.agentTool`; FOUNDATION.md §11c).
The scan reads a frontmatter only as far as it can vouch for it (a BOM, blanks, one plain or quoted
`name:` line) and treats everything else YAML can say (two `name` keys, anchors, merge keys, JSON, a
nested name ...) as a reason to turn the tools off; `verify:bots-offline` checks it against Claude
itself. Claude's cron and wakeup tools, `SendMessage`/`ListAgents` (cross-session messaging, which
reached another config dir's sessions) and `Workflow` (it only runs in the background) are denied by
name (`SELF_DRIVING_TOOLS`). `npm run
verify:bots-offline` proves the persona deny, the sandbox, the exclusions, the built PATH (a
planted `git` never runs) and the skill gap with no model.

**The Codex Bots instance** (docs/hld/codex-bots.md, FOUNDATION.md §11i): T3 instance `codex-bots`
(driver `codex`, `homePath` = `<state>/codex-bots`, so `CODEX_HOME` is never `~/.codex`; no
`shadowHomePath`, no `binaryPath`, launch args `CODEX_LAUNCH_ARGS`: `--strict-config`, prompt logging
off, every OTel exporter `"none"` and `approvals_reviewer="user"`, pinned above config.toml; the managed env
`PATH`, the `$OPEN_BOTS_PROVIDER_ENV` variables, and `TMPDIR=<state>/codex-bots-tmp`, so
Codex's own and an approved command's temp files never go to `/tmp`; the profile also denies the
user's Claude temp dirs and `<state>/bot-tmp` when they exist, FOUNDATION.md §11j).
Set up runs `POST /v1/codex-bots/ensure` first, then `t3.bots.ensureCodexProviderInstance`, then a
provider refresh (`lib/codexBots.ts` `setUpCodexBots`); never register it before the config exists.
The launcher's `config.toml` (`codexBotsConfig.mjs`) selects the `openbots` permission profile (the
same host-secret read denies, resolved spellings, plus the user's browser profiles and shell histories
by name, config.mjs `hostPrivatePaths`: Codex can't hide the whole home as the dedicated `$HOME` does
for Claude, a deny there would cover the Bot folders). One profile serves every Codex Bot and its
denies beat every allow, so the other Bots' folders are denied per Bot: each Bot folder gets the
launcher's `.codex/config.toml` (`ensureFolderConfigs`: a deny of every other entry of the Bots
folder, rewritten each ensure; Codex merges a trusted folder's file over CODEX_HOME's). Only that
exact shape is not a plant (`isManagedFolderConfig`); anything else in `.codex/` still blocks the
Bot. The profile also turns off ChatGPT apps, plugins, memories, skills
and the ancestor walk, filters the env, and gives T3's `t3-code` tools the claude-bots policy. A Codex
approval request cannot say whether the command leaves the sandbox, so the adapter's
`respondToApproval` asks the launcher's `approval-check` (`ThreadOptions.codexApprovalCheck`) and
refuses everything but `sandboxed` commands and `allowed` file changes, a repeated `nativeId`, a
second answer, and any runtime mode but Supervised on a Bot thread. bot-web shows the same verdict on
the card (Deny only otherwise) and a Codex run blocker (sandbox, instance, login, T3's entry drifting
from the managed one, a Bot folder holding `.codex/` and the rest). Answer Codex Bot approvals only in
OpenBots: T3's own web UI can answer them directly, past the gate (only the user, with their pairing;
`CODEX_T3_WARNING`, readiness `codex-t3-approvals`). The approval check is bound to the asking
thread's Bot folder (`folder`), and the config is ensured again every 12 minutes. Codex Bots get no connectors.
The Computer switch (`PUT /v1/bots/:bot/computer`) ensures `config.toml` too and then restarts the Bot's quiet
sessions (T3 keeps one Codex app-server per instance, and a loaded thread keeps its MCP set; its resume reads the
config again): `node scripts/qa/codex-computer-e2e.ts` proves it through a private T3 with a stub model (CP-01).
`npm run verify:codex-bots-offline` proves all of it with no model, and stamps the Codex binary
it passed on (`<state>/control/codex-verified.json`; when the `codex` on PATH is a wrapper, set
`OPEN_BOTS_CODEX_NATIVE` to the native binary's absolute path: the launcher then treats `codex` as a
wrapper, pins the verified binary to that file and re-renders `config.toml` after its sandbox trial): while the installed Codex is another one,
command cards offer Allow once only (`npm run codex:check`, a notice at the end of `npm run
check`, the readiness "Codex approvals" warning, also in Settings; `t3:bump` reruns the suite). `node scripts/qa/codex-bots-stub-e2e.ts
--web-port N [--fake-home]` runs the gate end to end through a private T3 with a loopback stub as
the model (no model call): nativeId = call_id per kind, verdicts, bot-web's buttons, refused
injected accepts. `node scripts/qa/codex-honesty-e2e.ts --web-port N [--shots DIR] [--dump DIR] [--real]`
(v0.6 V5) does the same for a Codex Bot's tokens in the details pane and a run on a model the stub
refuses (404 `model_not_found`): the model card, its switch offering the model that replied in the
chat; `--real` is two tiny real turns (the second on `openai.gpt-6-luna`, which Bedrock refuses).
An e2e whose stub model answers from its own process must run the browser as an awaited child
(`scripts/lib/browserRun.mjs` `runBrowser`), never `execFileSync`: a blocked loop holds every model
request until the browser run ends, so no tab sees a reply live. `node scripts/qa/new-chat-live-e2e.ts
[--codex] --web-port N` checks that a home chat's and a new side chat's replies show live in the tab that sent them.
Saved approval rules ("Always allow", docs/hld/saved-rules.md §16, in progress) keep
each Bot's rules in `<state>/rules/<botId>.json` (0600, `rules.mjs`, denied to every Bot), matched
byte for byte (`ruleMatch.mjs`), and are answered through the launcher's own T3 session:
`node scripts/qa/rules-scope-e2e.ts [--t3-port 4975 --control-port 4976]` (a private throwaway stack) proves that session can answer a card and that
`orchestration:read` alone can't (rerun on every T3 bump). `node scripts/qa/rules-e2e.ts` runs saved rules end to end through a private T3 with a stub model (no model call): "Always allow" on an edit, a command and a WebFetch (`.invalid` hosts), then the next matching card answered by the launcher through T3; "Allow next time" on a card a Stop closed (the next turn's same command answered by it) and on one a restart closed. bot-web asks about the newest few closed cards of a chat (`ruleCandidates`; with a phone credential no card at all, which never saves a rule; never a card its owner denied in this browser, `rememberOwnerNo`) and offers it on a restart's read-only card and under the line a Stop leaves (bot-ui `NextTimeOffer`, test ids `next-time-offer`, `next-time-allow`, `next-time-saved`); every Rules list on screen reads again after a rule is made, used, revoked, suspended or resumed in the tab (`notifyRulesChanged`). Destination rules (`ruleDestination.mjs`) use bot-kit's own draft-card logic; `verify:bots-offline` (sr-dest) and (sr-web) measure them on real Claude. `scripts/qa/codex-bots-real.ts` is the real-model run (Bedrock; turns only
when asked). `node scripts/qa/codex-parity-real.ts [--t3-port 4641 --control-port 4642 --web-port 5641] [--turns 8] [--shots DIR] [--dry-run] [--keep]`
is the Codex parity sweep's real-model half (≤8 turns, 5 planned, on a private stack serving the built bot-web): USER.md through bot-web's
Allow once, memory in a new session after Start fresh, the budget line, Run now's quiet chip, a handoff in from a fake-agent Bot, and a
provider move each way picking the lightest model (no turn); exit 0/1/2. Private real-run stacks take the dev root's host.env and copy its
`codex-verified.json` in only while it names this host's native Codex by path, inode, size and sha256 (`scripts/lib/privateStack.mjs`,
codexVerify.mjs `seedCodexVerifyStamp`; the private launcher's own check still decides, an install never reads it). Codex denies name only existing paths: its bwrap creates a missing
deny target as an empty 0444 file on the host (FOUNDATION.md §11i). Approval cards carry
`data-request-id`.

## bot-web: adding a feature

Each feature owns `apps/bot-web/src/features/<id>/` and default-exports its definition from
`register.ts`. `src/features/index.ts` collects every `*/register.ts` with `import.meta.glob`,
so **adding a feature never edits a shared file**. Ids must be unique (checked at startup) and
the feature id must equal the folder name.

```ts
// apps/bot-web/src/features/roster/register.tsx  (register.ts or .tsx)
import { createRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { defineFeature } from "../../app/registry/types";
import { ToolbarButton } from "../../app/shell/Toolbar";
import { BotProfile } from "./BotProfile";
import { NewBotPage } from "./NewBotPage";
import { RosterSection } from "./RosterSection";
import { useBotJumpCommands } from "./useBotJumpCommands";

export default defineFeature({
  id: "roster",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/bots/new", component: NewBotPage })],
  sidebar: [{ id: "roster.bots", order: 100, slot: "main", component: RosterSection }],
  toolbar: [
    {
      id: "roster.new-bot",
      order: 100,
      area: "end",
      component: ({ mode }) => (
        <ToolbarButton label="New Bot" mode={mode} render={<Link to="/bots/new" />}><PlusIcon /></ToolbarButton>
      ),
    },
  ],
  details: [
    { id: "roster.profile", order: 10, title: "Profile", when: (s) => s.kind === "bot", component: BotProfile },
  ],
  commands: [
    { id: "roster.new-bot", title: "New Bot…", group: "Bots", shortcut: "mod+shift+n", run: ({ navigate }) => navigate("/bots/new") },
  ],
  paletteSources: [{ id: "roster.jump", group: "Bots", useCommands: useBotJumpCommands }],
});
```

- **Routes**: code-based TanStack routes. Parent on `shell` (inside the 3-pane frame) or `root`
  (full screen, e.g. `/pair`). Never import `app/router` from a feature (import cycle).
  Pages start with `<PageHeader title=… actions=…/>` and `<PageBody>` from `~/app/shell/PageHeader`
  (52px top bar; on phones a floating 44px back button and details toggle).
- **Route ownership**: every path has one owner; two features registering the same path fail
  at startup. `/bots/$slug` belongs to the **chat core** (Bot home chat), `/rooms/$slug` to group
  chats. System pages under them use reserved segments (`RESERVED_SEGMENTS` in
  `app/shell/selection.ts`: `new`, `import`, `export`, `templates`, `archived`, `hidden`,
  `settings`, `search`, `pinned`), e.g. `/bots/new` for the Bot lifecycle feature; Bot/Room slugs must not
  use them (`isReservedSegment`). To add a page "under" a route you do not own, register a
  flat shell route with the full path (`/bots/$slug/memory`); never nest into another feature's
  route object.
- **URL conventions** (the shell derives its selection from them):
  `/bots/:slug` a Bot, `/rooms/:slug` a Room, `/threads/:environmentId/:threadId` a raw T3 thread.
  `useShell().selection` gives `{ kind: "bot" | "room" | "thread" | "none", … }`.
- **Sidebar sections**: `slot` `top` (under the header), `main` (the scrolling roster),
  `footer` (desktop/tablet bottom; on phones they move into the account sheet). The roster never
  swaps out: Settings is a modal with its own nav (below). `order` 0-99 is
  reserved for core; features use 100+. Use `SidebarSectionHeading` (hidden on phones, like the
  mockup); the roster shows its headings only once the user made a section (bot-kit roster
  `showsSectionHeadings`). Footer rows must be ≥44px on phones (`max-md:min-h-11`). Footer order (mockup):
  100-119 Hidden Bots (Bot lifecycle), 120 `account.connect-apps`, 900 `account.row` (host, the
  plan meter once reported, a Settings gear `account-settings-gear`; opens the account popover).
  Quiet at rest (simplify-v04 change 4): a footer row renders only when it has something (Hidden
  Bots once one is hidden, Connect apps while an app needs attention), so the footer is usually
  the one account row. The theme is in the account menu and Settings, not the footer. On phones
  the account sheet lists the other features' footer rows.
- **Toolbar items** (`toolbar`): buttons in the roster header. `area: "end"` sits by the
  search button (brand row on desktop/tablet, right side of the phone home bar); `area:
  "start"` is the phone home bar's left slot, where the account feature's avatar
  (`account.sheet`, phones only) replaces the shell's default account button. Render them with `<ToolbarButton mode=…>` so they are
  28px icon buttons on desktop and 44px floating circles on phones.
- **Details sections** (the panel, shell design §5): rendered in the right column (desktop), T3's right sheet
  (tablet) or a bottom sheet (phone: `{Name}`, the gear, Done), each with `variant="panel"`; `when(selection)`
  filters them. The panel holds what the Bot is doing now and next: Needs you (`details-needs-you`, from the
  sections' reports, `features/details/fold.tsx` `useDetailsAttention`), Screen (`details-screen`,
  `screen-frame` with `data-state` live/paused/idle/off and `data-frames`; ≤2 fps only while seen, on the one
  stream per Bot `features/details/screenHub.ts` shares with the Computer page; phones never stream),
  Routines (its panel rows) and the safety foot (`details-safety`). A room's panel: Members and the foot.
  The panel exists only on a Bot's routes and in a room, closed until opened (`app/shell/panel.ts`): the
  desktop column remembers an open choice (`openbots:details-open`), ⌘\ shows it at once, a click fades it
  in (150 ms), and pages without one have no toggle. Its header: the gear (`details-settings`) and Close
  (`details-close`). Anything that opens it calls `setDetailsOpen(true)` (e2es: the toggle,
  `[aria-label="Toggle details"]`, or ⌘\).
- **Bot settings** (`botSettings`, shell design §5): "{Name} settings" is the route modal at
  `/bots/$slug/edit?section=<id>` (`features/bots/BotSettingsPage.tsx`, on `ModalPage`; a cold link closes to
  the Bot's chat; `/bots/$slug/duplicate` and `/delete` are the same modal at Profile). Its pages register
  `{ id, order, title, icon, component }`: profile 10, rules 20, apps 30, computer 40, routines 50, memory 60,
  files 70, chats 80, usage 90, each today's section component. `revealDetailsSection(navigate, slug, id)`
  (lib/connectors) opens it at a page (an old panel id like `details.rules` maps to its page). Test ids
  `bot-settings` (`data-section`), `bot-settings-nav-item`, `bot-settings-chips`. A room's gear opens
  `/rooms/$slug/settings` (`room-settings`).
- **Commands** appear in the ⌘K palette and may declare one chord: `mod+k`, `mod+shift+l`,
  `alt+h`, `?`, `mod+\`. `mod` = ⌘ on macOS, Ctrl elsewhere. Chords match the physical key
  (`KeyboardEvent.code`), so Option/Shift layers work; plain-key chords (`?`) never fire while
  typing. A shortcut may also be a short sequence of plain keys, `"g h"` (each next key within
  1.2 s). Duplicate chords, and a sequence overlapping another shortcut (`g` vs `g h`), fail at
  startup. Taken: `mod+k` palette, `mod+b` roster sidebar, `mod+\` details, `mod+,` settings,
  `mod+shift+l` theme, `alt+h` and `g h` home, `alt+arrowup`/`alt+arrowdown` previous/next Bot,
  `mod+1`…`mod+9` pinned Bots, `?` shortcut sheet, `mod+n` New Bot (bots), `mod+f` find in chat
  (only while a chat is on screen, else the browser's find). Reserved for chat:
  `mod+.` Stop, Enter/Shift+Enter in the composer. Browser tabs never deliver `mod+1`…`9`,
  `mod+n`, `mod+t`, `mod+w` (an app window does); the `?` sheet notes it (roster `browserReserved`).
  Optional `icon`/`detail` render before/after the palette title and `description` under it (a
  message's snippet); `palette: false` keeps a
  shortcut out of the palette (a second key for a listed command); `whileTyping: false` keeps
  even a mod/alt chord from firing in a text field (⌥↑/⌥↓ and ⌘1…9 do this). The `?` sheet and
  the `?` sheet renders `app/shell/ShortcutList` (Settings no longer lists shortcuts) (`shortcutSheet.ts`: one row per
  title, numbered series collapse to "1–9").
- **Dynamic palette entries** (`paletteSources`): `useCommands` is a hook the palette calls on
  each render (read atoms, return a memoized array), e.g. "Jump to <Bot>" per Bot or "Run
  <routine>". Their ids are namespaced `<source>:<id>`; they cannot have shortcuts.
  `placement: "top"` lists them before the registered commands while nothing is typed (the
  roster's Bot jumps) and `emptyLimit` caps them until the user types (5 jumps); with a query
  everything ranks by bot-kit `search` (`fuzzyScore`). A source with `matchesQuery: true` (the
  search feature's Messages) gets the query in `useCommands(query)` and returns only what matches:
  never fuzzy-filtered, listed after everything ranked; `useStatus(query, { messagesOnly })` adds
  a line ("Searching messages…"). A quoted query (`"invoice"`) lists only those sources (bot-kit
  `parsePaletteQuery`).
- **Overlays** (`overlays`): components mounted once in the shell outside every pane, for
  dialogs that commands open and small live stores commands read (the roster's shortcut sheet,
  Stop all confirmation, `currentRoster()`). Render nothing until needed.
- **Route modals** (research 29 WP6, T3 #24847): a route opens as a large modal over the page that
  opened it when it says `staticData: { modal: { behind } }` (`app/shell/appModal.ts`; no path list).
  `behind(params)` names the page behind it when it is opened cold (Settings: `{ path: "/" }`; a Bot's
  settings: `{ path: "/bots/$slug", params }`), which is also where closing lands then. Its component
  renders `app/shell/ModalPage` (bot-ui `AppRouteModal`, adapted from T3, `[data-app-modal]`): the
  sections' nav in the left column, the crumb header ("Settings › General") with the close; phones
  full screen with the modal's name, a 44px close and the chips, no Back. Esc, the X, the backdrop and
  Back land on the opener (a history step, no new entry). Section links `replace`. Esc closes only the
  top layer (a palette opened over the modal closes first, even while still entering).
  The shell keeps the page behind: **`mainHosts`** (registry) are pages the shell renders itself in
  the main pane, in place of the Outlet, so they stay mounted under the modal (Home, the Bot chats,
  side chats, rooms, raw chats); their routes keep path and params with
  `component: hostedPage(preload)` (`app/shell/mainHost.ts`) and the host gets `params` as props
  (never `useParams`). Under the modal the frame is `inert`, the selection and panel are the page
  behind's, and `useInBackground()` (`app/shell/BackgroundChat.ts`) is true: a hosted page's window
  keys (⌘. Stop, ⌘F's registration), message links and `<Navigate>` redirects stand down. **"Which
  page am I on" reads `useShell().pathname`** (the shown page: the chat behind a modal), never the
  router's location (active rows, the voice stopper, presence's watched chat `features/pwa/watchedChat`,
  the reach banner, the intro sender); `app/shell/shownPathname.test.ts` fails on a new router read
  until it is listed with its reason. Other pages unmount (an empty main pane behind the modal).
  Global shortcuts fire there only with **`inModal: true`** (the palette, the theme, the `?` sheet):
  an allowlist, so a new command stays off the page behind it by default.
- **Shell controls** for components and commands: `useShell()` → `mode`, `selection`, `pathname` (the shown page's), `modalOpen`,
  `openPalette`, `toggleDetails`/`setDetailsOpen`, `toggleSidebar`.
- **The chat** (`features/chat/`) owns `/bots/:slug` (the Bot's pinned home thread; the Bot is
  the project whose folder is named by the slug, identity from its `bot.json`) and renders the
  same `ChatView` at `/threads/:environmentId/:threadId`. Three layers, keep them apart:
  - adapter `t3.thread.chatAtom(env, thread)` → `ThreadChatView` (typed `ChatItem`s with an
    `unknown` fallback, pending approvals/questions from runtime requests, run activity, queue)
    plus the commands: `send` (dispatch `start`/`steer`/`queue`; one T3 start-turn with the
    images inside, so T3 orders it with a Stop; images T3 would refuse fail first,
    `imagesRefusal`; `sendFailure` reads a failure as "refused" by T3, "not-sent" (failed before
    the dispatch: storing images, connecting) or "unknown" (the answer was lost; T3 upserts
    messages by id, so a copy is never refused). bot-web queues only a steer T3 refused, keeps
    the text with the real reason for "not-sent", only says it can't tell for "unknown", and a
    new message's Retry sends the same message again, images included (its message id, and its
    command id unless T3 refused it, so T3 replays a try it took; one try at a time); only for
    sends, never for commands T3 can fail after saving), `interrupt` (holds the queue, then answers `cancel` to the stopped run's live
    approvals: T3's Claude adapter leaves them pending; the view also reads a live request still
    pending on an ended run as closed, `requestEndedWithRun`, flagged `requests[].leftOpen`, and
    the chat closes each in T3 once with `closeLeftOpen`, per tab and across tabs: `leftOpen.ts`),
    `resumeQueue`, `cancelQueued`, `steerQueued`, `respondToApproval` (refuses `acceptAlways`,
    and `acceptForSession` unless `@open-bots/t3-adapter/policy` allows it: an allowlist of
    native-linked commands, file edits, Claude built-ins and T3's own tools that say what they
    run; "Allow edits this session" on a Claude Bot's file change also starts a session grant that
    `autoAllowEdit` uses for that session's later file-change cards, answering each Allow once, in memory only, `editGrants`
    for the chip and feed, FOUNDATION.md §11k), `answerQuestion` (refuses answers that remember a permission, for every ACP form
    elicitation), `dismissQuestion`,
    `answerSecret`, `loadEarlier`, `getItem` (full tool input over 16 KB), `setModel`,
    `setRuntimeMode`, `markVisited`, `markUnread` (T3 `thread.mark-unread`; needs a finished
    run), `attachmentUrlAtom`, and `fetchPreview` (a thread's newest visible message, once: it
    mounts the thread state, waits until live, reads it and unmounts; T3's shell rows never carry
    message text, so roster status lines of idle/unread Bots on screen use it, cached per
    `latestRunCompletedAt`; with `pendingRequestId` it also says what a waiting Bot's request is
    about, `pending`, via policy `pendingApprovalTarget`, for "Wants to use Notes"; visitedAt for `markVisited` is the shell row's time, bot-kit
    `visitWatermark`, never the browser clock);
  - `@open-bots/bot-kit/chat`: `createBotFeedDeriver()` turns it into `BotFeedRow`s (bubbles,
    "Worked for Xs ›" folds, chips, cards, drafts, the one pending row), plus pure helpers
    (connector tool names/classes, drafts, approval buttons, question drafts, composer keys);
  - `@open-bots/bot-ui/chat/*`: props-only renderers (`FeedRows`, `Cards`, `BotAvatar`,
    `AppTile`, `ChatCard`, `DockAlsoWaiting`) and T3 copies (`WorkLog`, `HtmlRenderFrame`, `ComposerBanner(Stack)`;
    `markdown/BotMarkdown`, where a single newline is a line break unless `softBreaks={false}`).
  - The decisions dock (simplify-v04 change 5, `features/chat/DecisionDock.tsx`): bot-kit
    `splitDecisions` takes every card that waits on you (a live approval or draft, an answerable
    question or secret, a handoff or answer the ledger says waits for the owner) out of the feed and
    onto the composer's top edge as ONE card on T3's banner parts (`DockFrame`:
    `ComposerBanner.Attachment > Root`; research 29 WP4: T3 deleted the peeking stack, #25401), with
    `1 of N` and the rest in words on a line above it ("Also waiting: Edit notes.md and 1 more · Show",
    bot-kit `alsoWaitingText`, bot-ui `DockAlsoWaiting`, test ids `dock-also-waiting`,
    `dock-also-waiting-show`; RoomDock names the asker, "Run a command (Writer)"); no hover-expand;
    Show and a card link bring a card to the front (`DOCK_FRONT_EVENT`). Never import
    `ComposerBannerStack` in bot-web (`dockImports.test.ts`): use a copy's parts, not its layout. Approvals render
    bot-ui `PendingApproval` and questions `PendingUserInput` (hand ports of T3's composer panels);
    the other cards render as in the feed without their frame (`DockedCard`). Deny and Allow once
    stay visible (bot-kit `splitApprovalActions`); the session grant and Always allow (its scope in
    its label, `alwaysAllowLabel`; Enter on it does nothing, `refuseEnter`) go into "⋯". A card that
    just came to the front can't be answered for `DOCK_SETTLE_MS` (400 ms: a double tap never answers
    the next one unseen); Show walks the cards in the order they came; tall cards scroll within the
    room the dock measures (header to composer, the visual viewport). Unlike T3, the composer stays
    usable while a card waits. **Deny and send** (research 29 WP7, T3 #21503): while a running turn
    waits only on approvals and drafts, the composer says "Deny and redirect <Bot>…" ("Deny all 3 …",
    or "Deny 1 of 2 …" when a send leaves another card, a handoff, waiting; the typed-words line then
    names it on any width: "Sending denies Run a command", `RedirectTargets`, `redirectDeniesLine`) and its send
    button "Deny and send" (bot-kit `redirectPlaceholder`, `REDIRECT_SEND_LABEL`, `redirectsSend`);
    Enter runs useChat `redirect()`: it declines each card the adapter's `redirectPlan` names (live
    cards minus any the edit grant would allow, `editGrantCandidate`, or a grant has claimed,
    approvalClaims `heldByGrant`) through `respond` (the user's claim, the adapter's gates, the codex
    gate unchanged, rules' `afterUserAnswer`), one at a time, then steers the message in (queues when
    a grant still holds a card; `REDIRECT_QUEUES_ON` is the per-provider fallback, empty). It only
    ever denies; a failed Deny, a draft changed meanwhile ("Your message changed, so it wasn't sent.")
    or a new card or question sends nothing (cards already denied stay denied) and the composer
    keeps the words; a denied draft's message carries its edit id (`editOf`, "Asked for changes" on
    every device). On a phone, once words are typed, `composer-redirect-hint` says "Sending denies the
    waiting request" (no ⌘↵ there: Deny-only by design). A question or a secret request in
    the dock, Edit, and ⌘↵ keep the old path: the message queues (a steer would close the card
    unanswered) and the dock says "Sent. It reads this after you answer." This is the owner, present,
    choosing to say no; the launcher's away decliner (below, "Declined while you were away") is the
    separate path for cards nobody is there to answer. A finished turn folds behind "Worked for" on
    T3's WorkLog row (bot-kit `foldsWithTurn`: "Allowed once", your answers, memory updates and the
    server's restart note fold; a failed step, a deny, anything a rule or grant allowed, routines and
    provenance never do), and consecutive steps sit behind T3's summary line (adapter
    `summarizeWorkSteps`). Batch approvals (research 25 §5 #8): bot-kit `groupDecisions`
    (batches.ts) makes consecutive file changes, or sends through one app, of one run and chat one
    `BatchApproval` card (bot-ui; ≤ `BATCH_MAX` 20 each, a lone item stays its own card; never
    commands, deletes, app writes, a Deny-only or still-loading item, or a draft whose destination
    needs View full request). DockBatch.tsx answers its items one by one through Feed.tsx
    `respondToApproval` / `respondToDraft` (the single cards' path), unticked rows denied; a draft a
    single card would make you confirm starts unticked with its warning; the answered card stays
    with each row's result until Done. Fake agent: `/script batch` (`together` steps ask at once).
    Test ids: `decision-dock` (`data-count` decisions, `data-cards` cards), `[data-dock-item]` (its row's
    `data-row-key`; `batch` for a batch), `dock-count`, `approval-target`, `approval-more`, `always-allow-label`,
    `handoff-more`, `handoff-always`, `step-group`; `batch-card` (`data-batch-count`, `data-phase`
    waiting/running/done), `batch-row` (`data-request-id`, `data-included`, `data-result`),
    `batch-row-include`, `batch-row-toggle`, `batch-row-target`, `batch-row-flags`,
    `batch-row-result`, `batch-plan`, `batch-summary`, `batch-allow-all`, `batch-deny-all`, `batch-done`.
    Why it asks: an approval row's `reason` (bot-kit `approvalReason`: T3's prompt when it adds to the
    target; plain, capped 280, never for connectors or the browser) shows under the target on the chat
    card and in the dock as "The Bot says: …" (bot-ui `ApprovalReason`, `approval-reason`). Never judge
    a card safe from its text: T3 often shows a description, not the command (codex-bots.md §6.1);
    pushes and channel pings keep to the kind of thing only.
  Real Claude through the pinned T3 (FOUNDATION "Upstream asks" 3-5): reply text arrives whole per
  block (the pending row says "Working" until something shows, "Thinking" only for a real thought,
  and "Writing" once a thought ends or, on Bedrock where thoughts arrive empty, once the provider
  reports a block that showed nothing: `activity.providerReportedAt`), a Stop leaves approvals pending (see
  `interrupt`), and a file-change card has only the path (it says the server sent no content). The fake
  scripts `memory-edit` and `stale-approval` (`ask.leaveOpen`) cover the cards;
  `node scripts/qa/chat-claude-fixes-e2e.ts --web-port N [--t3-port 4801 --control-port 4802 --dev-port 5197] --out DIR`
  checks them in headless Chrome on a private throwaway T3 running this checkout's agent (shots at
  1440 and 390 in both themes; build bot-web and start `OPEN_BOTS_WEB_PORT=N
  OPEN_BOTS_DEFAULT_SERVER_URL=http://127.0.0.1:4801 npm run preview:web`
  first). Its image-send and Retry checks drive the app's own client from the page, which only Vite
  dev serves: the script starts a dev server of this checkout on `--dev-port` for them and stops it.
  QA without the lifecycle UI: `node scripts/qa/chat-bot.ts --root <scratch> [--slug … --name …]`
  makes a Bot on :4773 (`--cleanup <projectId>` removes it, `--fill <threadId>` adds history).
  Rendering guide: `docs/research/14-t3-chat-implementation-guide.md`.
- **The Bot details pane** (`features/details/`, F3) registers the panel's sections (Needs you, Screen,
  Routines, the safety foot) and Bot settings' Rules, Computer, Routines, Memory, Chats and Notifications
  and usage pages; plus `/bots/:slug/memory` (files, search, edit) and `/bots/:slug/computer` (the Bot's
  live browser). Its pure parts are bot-kit `routines`, `memory`, `usage` (`botWeekUsage`) and
  `chat` (`routineFeedEvents`, `computerSteps`). Hooks for other features: feed rows carry
  `data-row-key` (`request:<id>` scrolls to a card), `requestRoutineDialog({ slug, routineId })`
  opens the routine dialog, per-Bot prefs are `prefs.bots[botPrefsKey(env, slug)]`. Real vs
  estimated usage, learned-today and the memory write rule: FOUNDATION.md §12. Usage counts every
  turn of the week (older ones from T3's full thread record, stopped ones by their last call) and
  shows tokens without cache reads, with input, cache writes, output and cache reads apart in the
  breakdown (RC-06); `node scripts/qa/usage-backfill-e2e.ts` checks the full-record path on a
  private T3.
- **The roster** (`features/roster/`, sidebar main 100): status as words, never colour alone (a row's
  slot, `parts.tsx` `StatusSlot`: the word, else the time; a dot only for unread). Bot sections on desktop/tablet, the phone
  home (a grid of six pins, the sixth a "+N" tile to `/bots/pinned` past that, then the recency
  list), row actions, the palette's Bot jumps and the navigation shortcuts.
  Pure derivation is bot-kit `roster` (`buildRosterView`: sections, pins, `pinnedShown` /
  `pinnedMore` with `phonePinLimit`, recent, keyboard `order`; `displayName`; `rosterStatus`, `statusLine`, `statusWord`; `stepRoster`). Commands read the live
  roster with `currentRoster()`. Bot data comes from `~/lib/bots` (re-exported by
  `features/roster/botData.ts`); pin, hide, section and tag are `updateBotState`, the pin
  *order* and section *order* are local prefs. QA: `node scripts/qa/roster-bots.ts --out
  <scratch>/manifest.json` makes the mockup's eight Bots in the launcher's Bot root in mixed
  states (`--again <manifest> --work a,b` starts long runs, `--cleanup <manifest>` deletes
  projects, folders and BotState); `node scripts/qa/roster-e2e.mjs [--t3-port 4881 --control-port
  4882 --web-port 5281]` (build bot-web first) makes them on a private stack (scratch state, the
  built web app; `roster-bots.ts --placed` stores their placement as BotState) and runs the
  keyboard and row-action checks;
  `scripts/qa/roster-screens.mjs --manifest … --out <dir>` shoots 3 layouts × 2 themes beside the
  mockup; `scripts/qa/roster-measure.mjs --manifest …` counts the wire cost (WebSocket bytes and
  thread subscriptions over 30 s while an unseen Bot replies; browser.mjs `{"wsStats": …}` step).
- **Search** (`features/search/`): ⌘K's Messages group (a `matchesQuery` palette source over the
  adapter's `t3.search`, Bots mapped by project with bot-kit `messageResults`; other projects' chats
  only with "Show other chats"), `/bots/search?q=` (the phone home's search field, a sidebar `top`
  section, opens it), and results that open the chat on their message through `requestChatFind`
  (`features/chat/find/intent.ts`). The chat's find bar (`features/chat/find/`, ⌘F) searches the
  DOM of the loaded messages (`data-find-text` on user bubbles and replies, buttons skipped), paints
  CSS Custom Highlights (`::highlight(chat-find)`, `chat-find-active` in `styles/index.css`; a row
  ring where the browser has none), counts newest first, and pages back through the Feed's
  `handle.loadEarlier` (the reader's place is kept) until it finds one or the chat's start: 25 pages
  per search, step or opened result, and a search that ran out remembers its query and pages no
  further on later scans (new rows, streamed tokens) until the query changes or ↑ (the pure
  `find/findDecision.ts`). A result's message is found by bot-kit `locateMatchRow` (T3's snippet, "…" cuts off); results show the snippet as plain text (bot-kit `plainSnippet`: T3 cuts it from the Markdown source).
  QA: `node scripts/qa/search-e2e.ts --web-port N [--t3-port … --control-port …] --out DIR` on a
  private server with the fake agent (build bot-web first; shots at 1440 and 390, both themes).
- **Message actions** (research 18 item 10, `features/chat/MessageRows.tsx`, bot-ui
  `chat/MessageActions.tsx`, bot-kit `chat/messageActions.ts`): on a desktop each message has a
  toolbar beside it while hovered or focused (its time, React, Quote, Copy, Copy link; your own messages Send
  again, the last one Edit as a new message), never animated; a finger's or a pen's long press (the
  shared hold, `~/lib/hold` `useLongPress` touch-only, timed by `holdMs()`: phones and touch tablets) opens the same in a sheet, with Select text
  (which lifts the press on that message: `data-hold` blocks selection on touch screens) and Copy
  of the text as it reads. Send again is only on your own messages without images, sends once per
  click, and queues while the Bot works; Edit never writes over what the composer holds. Reactions are this browser's only
  (`openbots.reactions.v1`, one per message, never sent). A quote-reply waits above the composer
  and goes out as Markdown quote lines above the text (`withQuote`; the reply as it reads on
  screen, `renderedText`); the bubble shows it as a card (`splitQuote`) that jumps to the newest
  message before it holding the quote and rings it (`lib/cards` `scrollToMessage`). A long reply
  (over 720px) folds to 440px with Show more unless it was the newest when it first showed (decided
  once per row key, so a new reply re-renders no other row); find opens a folded one
  (`EXPAND_EVENT`). Settings › Appearance › Colored bubbles (`prefs.chat.tintedBubbles`): the chat
  view is a `data-bot-scope`, where theme.css computes the Bot-derived surfaces again (at :root they
  kept the default color). T3 can't rewind a Bot's chat (no checkpoints without git; only its
  Claude and Codex adapters roll back), so Send again and Edit always add a message.
  **Message links** (`lib/messageLink.ts`): `/bots/<slug>#message=<id>` (a side chat:
  `/bots/<slug>/chats/<thread>#message=<id>`). The id is your message's id or a reply's T3 message
  id (the assistant item's `messageId`; feed rows carry it as `messageId`, and the reply's item id
  also resolves). Every message row has `data-message-id` (bot-kit `linkIdOf`). Copy link
  (`message-copy-link`, the sheet's `sheet-message-copy-link`; a Bot's chats only) copies
  `location.origin + messagePath(…)` with a "Link copied" toast. Opening one
  (`features/chat/MessageLink.tsx` `useMessageLink`, like CardLink: the router's hash, hashchange,
  popstate, `openbots:navigated`) waits for the chat to be live, loads older pages until the row is
  there (at most `MESSAGE_LINK_MAX_PAGES`, bot-kit `messageJumpStep`), jumps to it with no travel,
  rings it (`lib/cards` `scrollToLinkedMessage`: `[data-attention]`, and `data-linked` on the row
  until the next link), then drops the hash; not found: `message-link-missing` ("That message isn't
  in this chat any more."). Rooms have no links. A failed new message shows Retry
  (`user-message-retry`) and Delete (`user-message-delete`: useChat `discardLocal`, nothing sent).
  QA: `node scripts/qa/chat-polish-e2e.ts --web-port N [--t3-port … --control-port …] --out DIR
  [--shots DIR]` (fake script `long-reply`; 36 checks; a failed send is a page-side WebSocket
  failure for one text; headless Chrome here has no colour emoji font).
- **Files** (`features/files/`, docs/hld/files.md): a Bot's chat attaches any file (25 MB; up to 20 a
  message, bot-kit files `MAX_FILES_PER_MESSAGE`, tested ≤ T3's 100 through `@open-bots/t3-adapter/checks`;
  where each goes is `attachmentRoute`, the same for pick, paste and drop; past 20 a toast, first 20 kept;
  a video (mp4/mov/webm) always goes to inbox/: composer `composer-image`, `composer-file` with
  `data-kind` image/video/file, `composer-video` the poster; the viewer's `file-viewer-video`): the
  composer uploads it into the Bot's `inbox/` on send (launcher `control/files.mjs`, the name the
  server makes) and the message names it (`[file] inbox/<name> · <kind> · <size>`, bot-kit `files`
  `withFileTrailers`); the bubble shows cards instead (`features/chat/FileCards.tsx`,
  `splitFileTrailers`). A reply's links into `out/` (`outFileRefs`) get cards under it from one
  lookup by path per chat (`?path=`, never the capped listing). Listings and the upload quota run
  under one work budget in the launcher (5,000 entries, 500 folders; `truncated`), so a Bot's
  folder of 100k entries can't hold the event loop. Every card, row and page opens the shell's one viewer
  (`previewBotFile`; raster images, PDF in a new tab, text, Markdown, CSV) or downloads
  (`downloadFile`); `/bots/:slug/files` (the Library) lists out/ and inbox/ by day, newest first
  (bot-kit files `groupFilesByDay`, the chat's `dayCaption`: `files-day` with `data-day`
  YYYY-MM-DD, `files-day-caption`), one search for both (`files-search`, `filterFilesByName`;
  `files-none`), and on a made file "Open in chat" (`file-row-chat`, `href` = lib/messageLink
  `messagePath`, `data-message-id` = the reply's T3 `messageId`, as the feed rows' `data-message-id`):
  the newest reply that links it (`outFileMessages`, the cards' parser; home chat only), none when
  no reply does; the details pane has a Files section (the newest three, no days). Bytes only through the launcher (`lib/files.ts`), never a URL a file controls. Phone
  scopes for phase C: `FILE_ROUTE_SCOPES`. QA: `node scripts/qa/files-e2e.ts --web-port N
  [--t3-port … --control-port …] --out DIR` (build bot-web first; 56 checks, shots at 1440 dark and
  light, 390 dark; `attachments-<w>-<theme>.png` the mixed composer; the mp4 is
  `scripts/qa/fixtures/clip.mp4`, 3 KB, recorded by Chrome's MediaRecorder).
- **Handoffs** (docs/hld/handoffs-rooms.md "Phase 1 measurements" and "Phase 1 as built"; Fable r1): a
  Bot hands a request to another of the owner's Bots by ending a reply with one `openbots-handoff`
  block (bot-kit `handoffs`: `parseHandoffBlock`, strict; the persona's working rule teaches it).
  The launcher's worker (`control/handoffWorker.mjs`, the launcher's T3 session) reads blocks only
  from finished replies of a Bot's HOME chat after this install enabled handoffs, with the feed's
  own reading of a reply (bot-kit chat/fenced.ts `replyBlocks`: fence-aware; a handoff fence inside
  another fence is refused, never recorded), admits them
  (depth 1: a run a handoff or an answer started can't hand off; caps; the pair-loop guard; one open
  per pair; the sender's identity-bound `handoff` rule, owner-started chains only, 10 a day), and the
  owner taps Send once, Always allow or Don't send on the card. Delivery is reserve (T3 `defer_start`),
  restart (detach every live session while it holds the chat), verify, release, verify by run order
  (adapter `delivery.ts`; script client `deliver`/`releasePreparedRun`/`cancelQueuedRun`/`interruptRun`):
  T3 keeps the session id across a restart and queues a start behind an intervening run, so a
  session id proves nothing. A reservation T3 queued is cancelled (busy, later), one not released in
  30 s or any failed check is interrupted and refused ("OpenBots couldn't give <B> a clean start for
  this"); the sweep interrupts reservations the ledger doesn't hold; recovery without a baseline
  withdraws. Every answer waits for the owner's Send back (`answer-awaiting-owner`), and goes back
  the same way as an `<answer-…>` envelope. Text from another Bot (task, context, answer) goes
  through bot-kit `peerText` where it is stored, sent and shown: hidden, control and bidi characters
  become visible marks the cards draw as chips (in words: "hidden text ×22: …", "flips text
  direction"; the exact mark in the title and `data-peer-mark`), tag-like text a placeholder; an
  answer renders in bot-ui `markdown/PeerMarkdown` with bot-kit `peerMarkdown`'s SAFE SUBSET
  (paragraphs, bold, italic, inline code, fences with their info string as text, lists keeping
  their numbers, quotes, ATX headings, links as "text (address)"; everything else shown as its
  source, `data-peer-literal`; plain text, `data-peer-plain`, if any token wouldn't be drawn in
  order). Every character is drawn or is a syntax marker of a supported construct. The ledger stays small: refused blocks
  keep no task, at most 100 records a Bot a day, the writer keeps 2,000 records and 4 MiB. Stop all
  (and a roster Stop) pauses handoffs first (`pauseHandoffs`), for every Bot, and says so in those
  words: the toast and the roster's note (`handoffs-paused-note`, `handoffs-paused-text`) read bot-kit
  `HANDOFFS_PAUSED_FOR_ALL` ("Handoffs are paused for all Bots until you turn them back on"; the
  toast's words are roster `stopNotice`), with Turn back on on a computer ("…from your computer" on
  a phone), and the Stop all confirmation says it before. A waiting handoff or answer is
  pushed as needs-you (`control/handoffEvents.mjs` → the notifier → `handleHandoffEvent`), and the
  roster says so: the Bot whose chat holds the tap (a handoff's sender, an answer's writer, as the
  push) needs you, "Waits for you · Handoff to <B>" / "Waits for you · Answer for <A>" (the state first), word "Handoff",
  and counts in the badge (bot-web's and the launcher's push badge, bot-kit handoffs
  `botsWaitingOnOwner`); a sender whose handoff's answer is still to come reads "Waiting for <B>'s
  answer" instead of idle (bot-kit handoffs `rosterHandoffs` → roster `RosterBotInput.handoffs`;
  bot-web reads every Bot's open records in one call, `useOpenHandoffs`: `GET /v1/handoffs?open=1`, 15 s, 5 s while one is open). Nothing
  is delivered into a chat whose model this host can't run (limits/models.mjs `modelBlocked`:
  refused, or the answer kept, "<B>'s model isn't available on this computer"). A routine
  proposal or an app request in a run that is neither the owner's nor a routine's is refused on its
  card (feed rows' `refused`); without a ledger a run is the owner's only by its own message, and
  `/threads/:env/:thread` sends a Bot's chat to its Bot's page. The ledger
  (`<state>/control/handoffs/`, 0600, in every deny) is the ONLY source of provenance: bot-kit feed
  rows `peer` render only for message ids it names (never from text, `senderThreadId` or
  `creationSource`), and bot-kit `runOrigin` (owner, routine, handoff, unknown) decides that a
  card of a handoff run (or of one nobody can attribute, e.g. a broken ledger) offers Allow once
  and Deny only (adapter: `respondToApproval`/`autoAllowEdit` need `attended`), no saved rule
  answers it, and no edit grant does. Handoff and result runs count as the receiver's automatic
  work. bot-web: `~/lib/handoffs` (`useBotHandoffs`, `tapHandoff`, `saveHandoffSettings`),
  `features/chat/handoffChat.tsx` (the card, the peer bubble, the answer row, the feed option),
  bot-ui `chat/HandoffCard.tsx`, the queue tray's "Waiting for <A>'s handoff to start" (or "<B>'s answer to come in"), handoff
  rules in Rules and Settings › Safety, which also has Handoffs (`#handoffs`: pause; `#handoff-limits`: the caps, folded). Fake scripts:
  `handoff <target>` (a reply with a block), `handoff-answer` and `handoff-result` (run by
  themselves for a delivered `<handoff-…>`/`<answer-…>`; a delivered task that is a fake command
  runs that command), `injected-page <target>`. QA: `node scripts/qa/handoffs-e2e.ts [--t3-port 4893
  --control-port 4894 --web-port 5293] [--out DIR]` (a private stack with a fake ntfy, build bot-web
  first; 79 checks, ~9 min, shots at 1440 and 390 dark, the roster's handoff lines, the pause and
  the phone chat header (also at 340) in light too: also the chips of a hidden-character answer,
  the pause after Stop all, the pushes); the gating measurements: `node scripts/qa/handoff-delivery-measure.ts`
  (fake agent, private stack: what T3 does on a restart, a race, a reservation) and
  `node scripts/qa/handoff-session-allow-real.ts [--provider claude|codex|both] [--dry-run]` (REAL
  turns, at most 6: only when asked). Test ids: `handoff-card` (`data-state`
  waiting/active/done/refused/invalid), `handoff-title`, `handoff-status`, `handoff-task`,
  `handoff-context`, `handoff-files`, `handoff-answer-line`, `handoff-removed`, `handoff-answer`,
  `handoff-answer-text` (a `peer-markdown`), `handoff-reason`, `handoff-note`, `handoff-trust`, `handoff-error`,
  `handoff-hint` (a phone's quiet line), `handoff-paused-link` (`handoff-turn-on`, to `/settings#handoffs`),
  `handoff-problem`, `handoff-pair`, `handoff-<send|always|decline|stop|send-answer|keep-answer>`
  (buttons, with `data-action`), `handoff-open-other`, `handoff-row`, `handoff-answer-row`
  (`handoff-answer-status`, `handoff-answer-hint`, `handoff-row-<action>`), marks as `[data-peer-mark]`
  chips, an answer's links `[data-peer-link]` and images `[data-peer-image]`, `peer-message` (`data-role` handoff/answer:
  `peer-label`, `peer-text`, `peer-context`, `peer-consent`, `peer-open`), `queue-handoff`,
  `rule-handoff` (`rule-handoff-scope`: what it covers), `settings-handoffs` (`handoffs-paused`, `handoffs-cap-<sentPerBot|receivedPerBot|perPair>`,
  `handoffs-settings-error`); a withdrawn attempt is an `event-chip` (`kind` `handoff-withdrawn`).
- **Side chats** (docs/hld/side-chats.md): more chats with a Bot besides its pinned home chat, at
  `/bots/:slug/chats/:threadId` (`BotSideChatPage`: only a thread of the Bot's project, archived
  ones included; the home chat's id opens the home chat; a server-made id is spelled cleanly in the
  URL, `thread:` dropped and `:` as `~`, by bot-kit `chatPathSegment`, read back by
  `chatIdOfSegment`, which also reads an old link's raw id). The details pane's Chats section
  (`features/details/ChatsSection.tsx`, a sheet on phones) lists the Home chat, the owner's chats
  newest first, one row per fresh-chat routine (bot-kit `groupChats`: "7 runs · last 7:30 AM";
  tapping it unfolds the runs, named by when they ran, with Done, Failed or Running) and, folded, Archived; "+" starts one (a "New chat…" row at once), each side
  chat has Rename, Archive/Unarchive (a toast with Undo) and Delete (asked first) in its ⋯ menu,
  which a long press on the row opens on touch (the shared hold; the lift opens no chat). A new chat is
  "New chat" until its first message goes, then takes a title from that message's first line
  (bot-kit `firstMessageTitle`/`chatTitleFromMessage`: plain text, about 40 characters cut on a word
  with "…", no model call; `titleChatFromFirstMessage` after the chat's send); one the owner renamed
  never does (Rename is remembered in this browser, `openbots.renamedChats.v1`). `~/lib/bots`
  `useBotChats` (bot-kit `botChats`; T3 lists archived threads apart: `t3.shell.archivedAtom`; which
  routine started a thread: its first run's message, `t3.bots.threadRoutine`, title and time until
  read) and `startBotChat`/`renameBotChat`/`archiveBotChat`/`deleteBotChat` (`chatsCore.ts`): a new
  chat's id goes into BotState `chatThreadIds` first, then `t3.bots.createChat` (Supervised, the
  Bot's model, unpinned); a model move takes every thread of the project along (shell and archived:
  `t3.bots.archivedThreadIds`). A routine may run in a fresh chat each time (the dialog's "Run in a
  fresh chat each time": T3's thread-less task, a new thread per run named after it); the home chat
  shows a `chat-link` row where each ran (bot-kit `routineChatLinks`, feed `chatLinks`; back-to-back
  runs of one routine are one row with `count`), and a push opens the chat its headline is about
  (`/bots/<slug>/chats/<thread>`, an allowed push path). On a phone (a device token) chats are
  started, renamed and archived through its server session, unrecorded (`chatThreadIds` is the
  computer's: stateScope.mjs, like the home thread and earlier ones), and Delete says "Delete from a
  computer". A Bot's delete sweeps a stored home thread's log only when the capture lists it, and a
  server-made id's (`thread:project:<uuid>:<uuid>`) only for the stored project; an id spelled like
  such a log name (T3 cuts names at 80) never.
  The chat header (shell design §3, `features/chat/ChatHeader.tsx`): the Bot on the left as the title menu
  (`chat-title`, "{Name} chats": Home chat, the five newest side chats, Handoffs ›, New chat, All chats… =
  Bot settings › Chats; `title-menu`, `title-menu-chat`, `title-menu-new`, `title-menu-all`), a side chat as
  `Bot › chat` (`side-chat-home`, `side-chat-title`), the panel toggle on the right. On a phone the pill gives
  the Bot's name priority (`features/chat/headerFit.ts` `phoneHeaderFit`, measured by `usePhoneHeaderFit`):
  a side chat's title on the line under it; the back button and the toggle always stay; its menu is a
  bottom Drawer list. "Asks first · <apps>" (bot-kit chat `chatSafetyLine`) sits at the panel's foot and
  heads Bot settings › Rules; only a raw chat (no panel) states its mode in the header (`chat-access`). It
  never overclaims: a Bot's line counts what answers without asking ("Asks first · 2 rules · No apps").
  One vocabulary: "Asks first" as a label, "asks before it acts" in sentences, never "Supervised".
  Presence names the chat (`view.threadId`); the notifier, reminders, the badge and the limits
  worker's cap look at every thread of the Bot's project. QA: `node scripts/qa/side-chats-e2e.ts
  --web-port N [--t3-port 4835 --control-port 4836] --out DIR` (a private server, the fake agent;
  50 checks, dark shots at 1440 and 390; the titled chat, the long press (touch and pen) and the phone headers in
  light too). Test ids: `details-chats`, `chat-row` (`data-thread`,
  `data-home`, `data-archived`), `chat-group` (`data-routine`, `data-runs`), `chat-group-row`,
  `chat-group-toggle` (the chevron only: the row unfolds), `chat-pending`, `chats-note` (`chats-note-which`, `chats-note-kept`), `routine-own-chat`, `chat-delete-copy`, `side-chat-hint`,
  `chat-open`, `chat-menu`, `chat-new`, `chat-rename`,
  `chat-rename-input`, `chat-archive`, `chat-unarchive`, `chat-delete`, `chat-delete-confirm`,
  `chats-archived-toggle`, `side-chat-title` (on a phone `data-shown` while it shows), `side-chat-home`, `side-chat-archived`, `chat-back`,
  `chat-header`, `chat-title`, `chat-header-name`, `chat-header-room`, `chat-link` (`data-status`, `data-count`), `routine-fresh-chat`.
- Responsive modes come from `useShell().mode` (`desktop` ≥980, `tablet` 768-979, `phone`
  <768). On phones `/` shows the roster with the home bar, every other route is full screen,
  and body text is 16px. Tap targets ≥44px on phones.
- Add `data-testid`s to things QA must find.

## Bots: folders, state and lifecycle

- **A Bot** = a T3 project on its folder `<state>/projects/<slug>/` (dev `~/opne-bots-dev/projects`,
  prod `~/.openbots/projects`; the control API's `GET /v1/bots` `root`) + a pinned, Supervised home
  thread with auto-settle off + `bot.json` (BotSpec only). The folder name is the slug and the URL
  segment (`/bots/<slug>`). That root is outside every git checkout (T3 would checkpoint a repo),
  it is the root the bots settings already guard (persona and `.openbots/**` write denies, MCP
  discovery), and the control API may delete a folder there, nowhere else.
- **Folder files:** `bot.json` is the source of truth; `CLAUDE.md` (only `@`-imports),
  `AGENTS.md` (rules + the OpenBots working rules), `SOUL.md`, `IDENTITY.md` are generated from it
  and stamped (digests in `BotState.generated`, so hand edits show as drift); `USER.md` and
  `MEMORY.md` are seeded once and are memory (never regenerated, copied or exported). Persona text
  is written with every `@` that doesn't follow a letter or digit escaped as `\@` (bot-kit
  `importSites`/`escapeImports`, no Markdown parsing: Claude would load any `@path`; the at-import
  lint checks the same sites), and the agent can't write any of the spec or persona files (bots
  settings). **Every path that makes `bot.json` a new baseline goes through bot-kit `specGate`**:
  when it no longer matches the digest this install recorded (`specDrift`), duplicate and export
  are refused (save first), and saving needs the review tick (`saveBot({ …, reviewed })`). The
  gate is enforced in `~/lib/bots` (`duplicateBot`, `saveBot`) and `planDuplicate`, not only in
  the pages. Imports start from the previewed, linted bundle, not from a folder's `bot.json`.
- **A persona or memory edit restarts the Bot's sessions** (FOUNDATION.md §15, RC-02): Claude
  reads CLAUDE.md and its imports only when a session starts and T3 keeps sessions alive, so
  `saveBot` (when a session-start file changed: bot-kit `changedSessionFiles`) and a USER.md or
  MEMORY.md save on the memory page (`restartSessionsForEdit`) call `restartBotSessions`: every
  thread of the Bot restarts its session through `t3.bots.restartIdleSession` when quiet, and a busy
  one is kept in this browser (`openbots.sessionRestarts.v1`) for the bots feature's
  `SessionRestarter` overlay, which restarts it once T3's shell says it is quiet (bot-kit
  `threadBusyReason`: a run, a queued run, or background work, `ThreadSummary.backgroundTasks`;
  busy answers back off from 3 s to 5 minutes). The Saved line says when (`saved` has
  `data-restart`: `applied`, `waiting`, `background`, `retrying` or `none`). Never detach a Bot
  session yourself while it runs: it interrupts the turn. QA: `node scripts/qa/persona-refresh-e2e.ts`
  (a private T3; 35 checks).
- **BotState** (placement: pinned, hidden, section, the Tag chip; T3 refs; routine bindings; grants;
  audiences; the creation intro's status) lives in the launcher (`/v1/bots/:slug/state`), out of the agent's reach. "Role" is the
  portable `spec.label`; "Tag" is the local chip (`placement.label`).
- **A project is a Bot's** only when its folder is exactly `<root>/<slug>` (or the folder its state
  names, if that is directly under the root): never by folder name alone.
- **Every feature reads and changes Bots through `~/lib/bots`** (`apps/bot-web/src/lib/bots/`; features
  never import each other): `useBotDirectory()` / `useBotRecord(slug)` / `useBotCount()` give
  `BotRecord`s (slug, project, home thread, spec, BotState, revision), joined by bot-kit
  `joinBotRecords` (`toRosterEntry` makes roster entries, slug included even without a state);
  `updateBotState(slug, { pinned?, hidden?, section?, tag? })` and `markBotRead(slug)` are the
  roster's row actions (they never throw; a section or tag with a line break or bidi control is
  `{ ok: false }`); `createBot` / `duplicateBot` / `saveBot` / `placeBot` / `deleteBot` run bot-kit
  plans through `t3.bots.createWorkspace` / `update` / `remove` and the control API. The chat
  resolves `/bots/:slug` with `useBotRecord` too; without a launcher token its fallback only takes
  the one project on a folder named exactly `slug` (under the Bots root this browser last saw,
  `knownBotRoots`), with a decodable `bot.json` and a pinned home thread, else "Pair with the
  launcher to open this Bot".
- **The directory is computed once per change, for everyone (QA-042):** a derived atom per server
  over the listing, the shell and the bot.json cache; every `useBotDirectory()` reads the same
  object, which keeps its identity (and each unchanged record's, bot-kit `reuseRecords`) when no
  Bot changed, so an update to an unrelated thread re-renders none of its readers. The join is
  linear (projects indexed by folder, threads by project, once per array; each stored state and
  bot.json text decoded and digested once), and the adapter's shell keeps the summary of every
  row T3 didn't touch. Memoize on `directory.records` / a record, not on the shell. Readers'
  side effects (focus refresh, bot.json reads, folder-key refresh) run once for all of them.
- **Routes (feature `bots`):** `/bots/new`, `/bots/new/<template|blank>`, `/bots/import`,
  `/bots/hidden`, and flat `/bots/$slug/{edit,duplicate,delete,export}` beside the chat core's
  `/bots/$slug`. Routines from templates and imports are always created paused.
- **The creation intro turn** (bot-kit `bots/intro.ts`): a Bot made in the create form (template
  or blank; not duplicates or imports) gets ONE first message from OpenBots asking it to restate
  its role and red lines, list the apps it was given (the launcher's allowlist, or its own
  `connectors` tools) and ask 2–3 questions (Claude: through `AskUserQuestion`, i.e. T3's question
  card; other drivers: a numbered list), with per-template topics (`BotTemplate.introTopics`,
  `BLANK_INTRO_TOPICS`) and no owner-written text in it. Its apps ask is honest per install:
  `sendIntro` reads what Connect apps reads (`/v1/executor`, the feed, the apps added; bot-kit
  connectors `appsListedHere`) into `IntroInput.appsHere`, so it names only suggested apps Connect
  apps lists here (`introAppListed`); where apps can't run (`appsHostProblem`) or none is listed it
  promises none and says what the Bot does without them (`BotTemplate.withoutApps`,
  `BLANK_WITHOUT_APPS`) and how apps get added later. The fake agent's `intro` echoes that line
  (`{{intro.apps}}`). `createBot({ …, intro })` records
  `BotState.intro` `pending` (or `skipped`: the form's "Skip intro", default from Settings ›
  Intro chat, prefs `newBotIntro`); the bots feature's `IntroSender` overlay sends it with
  `sendIntro` the first time the Bot's home chat itself (`/bots/<slug>`, never `/apps?setup=1`)
  is open, so a template's Connect apps step comes first and the session starts with those
  grants. Once: the T3 command and message ids are `introIds(homeThreadId)` (T3 replays a repeated
  command, no second turn; the adapter's `send` takes a `commandId`), the outcome goes into
  BotState (`sent`), and a chat that already started is `skipped`. Its first line is
  `INTRO_MARKER` (`[open-bots intro]`): the chat deriver shows an unattributed user message with
  it as a centered "Getting to know you" chip (icon `intro`, the prompt on hover) and the roster
  never says "You: …" for it. The persona tells the Bot to record the answers in USER.md and
  MEMORY.md. A launcher that refuses the field (`intro: unknown key`) still gets the Bot, without one.
  An intro a server restart or Stop cut off (bot-kit `introCutOff`: the chat's last run is an intro
  attempt's and ended unfinished, nothing running, waiting or queued) gets "Restart intro" above the
  composer (`~/lib/bots` `restartIntro`): the intro again, saying it is a restart, with the next
  attempt's fixed ids (`introIds(thread, 2…)`); a completed intro is never offered again. T3
  refuses a rejected command id for good, so a send T3 certainly didn't run (adapter
  `sendFailure` "refused" or "not-sent") records its attempt in `BotState.intro.attempt`, and
  the next send takes the attempt past both that and the last intro run's (a send that may not have
  reached T3 keeps its ids); a refused first send isn't resent by itself until the chat is opened
  again (or the toast's Retry), so a refusal never loops.
- **OpenBot, the first Bot (first-run UX)** (bot-kit `OPENBOT_TEMPLATE`, `bots/firstRun.ts`; bot-web
  `features/bots/OpenBotStarter.tsx`, `features/chat/FirstRun.tsx`): the first time a computer's browser
  lands on `/` or `/welcome` with the directory read, no Bots and a default model, it makes OpenBot
  (template `openbot`: a general assistant, no apps required, no routines; not in the New Bot gallery)
  and opens its chat; once per browser (prefs `welcome.openBotAt`), so a deleted OpenBot is not made
  again. Home and setup wait quietly meanwhile ("Setting up OpenBot…"). It gets no intro turn: its
  first messages are OpenBots' own feed rows (`first-run`, before the thread's rows), paced 600 ms
  (`FIRST_RUN_PACE_MS`): hello → "What should I call you?" (Enter writes USER.md's `- Name:` line,
  `withOwnerName`) → "Nice to meet you, <name>…" with a field prefilled OpenBot (Enter renames it
  through the edit save, `renameBot`; it may be left) → "A little about me" → the Connect line → Gmail
  and Google Calendar cards (Connect opens the Connect apps dialog; a host that can't run apps,
  `appsHostProblem`, says so in one line). Progress is `BotState.firstRun` (`name` → `bot-name` →
  `done`, `skipped` when the owner wrote first; a phone may change it), so a reload resumes and a done
  one never replays. Zero model turns: the owner's first message is the first turn. Template Bots
  keep their intro, under 60 words before its AskUserQuestion card (`INTRO_WORDS_BEFORE_QUESTIONS`).
  A Bot's question is the question card unless it is an ACP form elicitation or its options would
  remember a permission (t3-adapter `isPermissionRequest`: T3 ids an AskUserQuestion field by its
  question text, so words in it are no evidence). QA: `node scripts/qa/ftux-e2e.ts [--t3-port 4971
  --control-port 4972 --web-port 5371] [--shots DIR]` (private stack, fake agent and fake Executor:
  landing, pacing, reload, USER.md, rename, Connect, one turn, no replay). Test ids `first-run`
  (`data-bubble`), `first-run-field`, `first-run-answer`, `first-run-app` (`data-app`),
  `first-run-connect`, `home-openbot`, `wizard-openbot`.
- **The primary Bot** (research 25 §6.4 M1; bot-kit `bots/primary.ts`, bot-web `lib/bots/primary.ts`,
  `features/chat/PrimaryOffer.tsx`): the roster row menu's Make primary / Remove primary (T3's
  favourite star, computer only; a phone's state write can't change `primary`) writes
  `BotState.primary` through `setPrimaryBySlug` (If-Match; every other star cleared first;
  `primaryBotSlug` reads two the same everywhere). OpenBot is made starred (`newBotState`). A
  primary Bot's home chat ends with OpenBots' own `offer` feed row (zero model turns, after OpenBot's
  first run): the existing routine card for "Look ahead" (weekdays 08:30, source
  `proposal:primary-look-ahead:<slug>`); Not now / the bubble's ✕ write `BotState.offers` (the offer
  ledger: `not-now` until starred again, `dismissed` for good). Remove primary turns that routine off
  with `setEnabled(false)`; starring again turns nothing on: the offer comes back and its Create turns
  that same routine on (`setEnabled`, no second task, blocked while the cap's pause holds). QA: `node
  scripts/qa/primary-e2e.ts [--t3-port 4711 --control-port 4712 --web-port 5111] [--out DIR]`
  (private stack, fake agent, 33 checks). Test ids `row-action-primary`, `sheet-action-primary`, `roster-primary-star`,
  `primary-offer`, `primary-offer-bubble`, `primary-offer-dismiss`, `proposal-not-now`.
- **Memory, Files and Computer from the chat** (dogfood day one): the chat header's title menu (desktop Menu and the
  phone's Drawer) ends with the Bot's own pages after All chats… (`ChatHeader.tsx` `TITLE_MENU_PLACES`, Bot settings'
  icons; test ids `title-menu-memory`, `title-menu-files`, `title-menu-computer`; quiet-e2e part 1 checks both). The
  panel's routine rows grow the name to its full width first and cut the when instead, never under 4.5rem (`routine-name`).
- **The starter routine offer** (dogfood day one; bot-kit `bots/starter.ts`, bot-web
  `features/chat/StarterOffer.tsx`, `lib/starterRoutine.ts`): a Bot made from a template
  (`install.source.kind` `template`) whose `suggestEnable` routine is still paused ends its home chat with
  one `offer` row of OpenBots' own (zero model turns): "Morning brief is ready · Weekdays at 7:30 AM",
  Turn on / Not now. Turn on saves the existing routine through `saveRoutine` (the dialog's path: the
  template's time on the owner's clock, `checkDraft`, then `starterTurnOnBlock`'s checks: phone, model,
  clock, the cap's pause, an interval past the cap) and the row says "… is on" with Open; Not now (and a
  Turn on) write `starter-<routine id>` `dismissed` into `BotState.offers`, so it never comes back. QA:
  quiet-e2e part 8 (Not now on Research Analyst survives a reload; Turn on on Deal Watcher, T3 enabled,
  the launcher's clock record). Test ids `starter-offer` (`data-routine`, `data-state` offered|on),
  `starter-offer-on`, `starter-offer-not-now`, `starter-offer-open`, `starter-offer-note`.
- **Handoff deliveries go into a NEW side chat** of the receiving Bot (an answer into a new chat of
  the sender; `handoffWorker.mjs` `deliveryChat`, with the launcher's T3 session): after a detach T3
  resumes a chat's earlier conversation, which the delivery's start check refuses. The home chat
  shows a chip to that chat. Those chats are classified from the ledger (one folded Handoffs row in
  Chats), every run in one is handoff-class whoever typed it (`runOrigin` with the ledger's named
  `chats` list, which outlives the records' trim until the worker deletes the chat), a Bot takes
  one handoff at a time across all its chats, a closed record's chats are archived once and pruned
  past the newest 20 per Bot (or 29 days) through `chatsApi.mjs` `deleteBotChat` (one the owner
  typed in is only archived), and Stop all interrupts their runs (`POST /v1/handoffs/pause {stopRuns:true}`).
  The fake agent's `--resume` resumes like Claude and `/recall` shows what carried over (the
  handoffs e2e uses it). Real check: `npm run verify:handoff-real [-- --home-turn fake]` (private stack, Haiku).
- **Rooms** (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)" and its as-built): a room's files are
  in `<state>/control/rooms/<slug>/` (the room host, `control/roomHost.mjs`, is their only writer);
  each member has a seat, `<state>/rooms/<room>/<bot>/`, its own T3 project with persona copies,
  ROOM.md and NOTES.md and NO `.mcp.json`, denied the projects dir, its siblings and other rooms in
  its own `.claude/settings.json` and sandbox. Every wake after a seat's first goes into a NEW chat of
  the seat (T3 resumes a chat's native conversation after a detach). A seat's CLAUDE.md imports
  nothing the seat can write: the room host reads NOTES.md into each wake's envelope, and a link in a
  seat's folder refuses the wake. Two turns in a row whose tokens can't be read pause the room; T3
  records none for ACP providers (the fake agent included), so QA's launcher sets
  `OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW` (dev mode only). The handoff worker and the rules
  answerer never touch a thread under the rooms root. Claude Bots only. QA: `npm run verify:rooms-offline` (its Bots temp root, the sandbox's sockets, in a short private dir of its own; Ctrl-C cleans up),
  `npm run verify:rooms-isolation` (one real Haiku turn, a private stack),
  `node scripts/qa/rooms-e2e.ts [--t3-port 4987 --control-port 4988 --web-port 5387] [--out DIR]` (the
  production build first; the fake agent runs `[@Name] /command` lines of a room message).
  As a team (research 25 §6.5): 2-6 Bots (`MAX_ROOM_BOTS` in bot-kit `rooms/router.ts` and
  `roomSeats.mjs`, `maxBots` in `GET /v1/rooms`); `@everyone`/`@all` wakes every member, the lead last
  (`scanMentions`); bot-kit `roomWakes` is the one rule for who a message wakes (a leading quote's
  `@Name` never routes; `replyTo`, a member's reply, wakes only its Bot unless the owner mentions
  someone); Settings' Pause handoffs refuses members' blocks too (read fail closed); each wake's
  envelope has `<since-N>`, what the room said after the seat's `seenThrough` (8,000 characters, oldest
  cut first). Room rows carry the chat's `message-toolbar` (`message-quote` says Reply) and your bubble
  a `bubble-quote`; the composer footer is `roomSendLine` ("Goes to all 5 · about 95k of 1M today");
  New room's legend is `new-room-bots-legend`. The fake agent's `/since` echoes its catch-up.
- **QA:** `node scripts/qa/bots-lifecycle.ts [--web-port N] [--control-port N]` runs create →
  edit → export → import → duplicate → rename/hide → a failed create's rollback → a doctored
  bot.json (no copy, export or blind save) → delete through the UI on :4773 with the fake
  provider and checks T3, folders and state (cleans up after itself);
  Sharing (v0.5 I4): `node scripts/qa/sharing-e2e.ts [--web-port 5281 --t3-port 4881 --control-port 4882] [--shots DIR]`
  on a private stack with the built web app (27 checks, GitHub's key API stubbed in the browser
  over CDP: never a real request): knowledge files (bundle `files{}`, digests in `spec.files`,
  installed under `knowledge/`, BotState `install.baseFiles`, exported again only while they match),
  SSH signatures (bot-kit `bots/signature.ts`; "Key listed on @x's GitHub" only when GitHub's list of
  x's signing keys has the key; `install.signer`; `openbots sign <file> [--key] [--github]` needs
  OpenSSH 8.0+), the outcome template cards, and a BotMRR / OpenMausBot team (bot-kit
  `bots/mausbot.ts`: one ordinary share file per member through `parseImport`). The adapter's
  `createBotFlow` takes plain `knowledge/…` files on create only (`isKnowledgeFile`). Test ids:
  `import-signature` (`data-status`, `data-github`), `import-signer`, `import-knowledge(-file)`,
  `import-team`, `import-team-member`, `import-not-imported`, `template-does|runs|apps|waits`.
  `node scripts/qa/bots-screens.ts --out DIR` screenshots the gallery, create form, import preview
  and delete dialog at the three sizes in both themes in one paired session.
  Scale: `node scripts/qa/bots-scale.ts --count N --extra-threads K --out <scratch>/scale.json`
  seeds real Bots without turns (`--cleanup <manifest>` removes them);
  `node scripts/qa/bots-perf.mjs --slug <bot>` times the new-Bot form and a chat (full load and
  in-app) until shown and until the main thread is quiet.
  Intro: `node scripts/qa/bots-intro-e2e.ts [--t3-port 4951 --control-port 4952 --web-port 5351] [--shots DIR]`
  runs the creation intro end to end on a private throwaway stack with this checkout's fake agent: the
  intro shows no chip and never the owner's bubble (simplify-v04 change 2: its reply says it), question
  card, reload, answers, Skip intro, a template through Connect apps, T3 replaying the repeated command,
  OpenBot starred at creation, 42 checks, and create → intro → question card at 1440×900 and 390×844 in both themes. It checks the
  form's provider before every Create (the default may be the real `claude-bots`). Restart intro and the delete cleanup:
  `node scripts/qa/lifecycle-cleanup-e2e.ts [--web-port 5211 --t3-port 4811 --control-port 4812]` on a
  private throwaway stack whose launcher serves the built web app (40 checks; the intro shows no chip
  since simplify-v04 change 2, so a restarted intro is told by its new question card). Test ids: `intro-cut-off` (`data-attempt`), `intro-restart`,
  `delete-transcripts`, `delete-kept`, `bot-intro`, `skip-intro`,
  `skip-intro-note`, Settings `new-bot-intro`, chips `event-chip` (`data-icon`, `intro` for the
  intro); a failed send is an error toast (T3's: `[data-slot=toast-viewport] > [data-position][data-type=error]`) with Retry (`[data-slot=toast-action]`).

## Honest routines and the cap on automatic work

T3's `succeeded` means a routine's prompt was delivered, T3 skips a fixed-time run more than 10
minutes late without a trace, and Claude reports a plan-limit hit as an ordinary reply. Design and
evidence: FOUNDATION.md §14.

- **Reply markers** (bot-kit `routines/outcome.ts`, dependency-free, so the launcher and pushes can
  use them): a reply that is `[SILENT]`/`NO_REPLY` plus at most one short line is quiet (one chip
  "Morning scan: nothing new" that opens the run; never pushes; a success), unless a line starts with
  `[ROUTINE_FAILURE]` or a step failed; a line `[ROUTINE_FAILURE] <reason>` fails the run (a failure
  card; the row reads Failed); a one-line reply that is a provider limit notice in its exact wording
  ("You've hit your session limit · resets 4:10pm") is a neutral "Hit plan limit" chip (Show reply), never
  the Bot's answer, in every run. The persona's working rules (`OPEN_BOTS_RULES`) teach both tokens.
- **Routine rows** (`routineMarker` with `routineRunOutcomes`, `missedRun`, `overdueRun`): Missed (a
  slot T3 skipped, with Run now), Overdue (a next run 15 minutes past, or a run past its window),
  Failed, Plan limit, Limit (paused by the cap), on top of T3's own states.
- **The cap**: the launcher's limits worker (`src/limits/`, every 30 s, its own T3 session
  `openbots-launcher`) counts routine fires per Bot per local day (Run now is not automatic) and
  weighted tokens; at the cap (48 by default) it pauses the Bot's enabled routines with T3
  `setEnabled(false)`, and at local midnight resumes only those nobody touched. Caps and counts
  belong to one Bot (its `identity`), not the slug: deleting a Bot drops them, and a leftover never
  applies to a new Bot made on the slug. bot-web shows the
  "Paused automatic work" card (Keep paused / Raise and resume), chips and the day's count
  (`~/lib/limits`); the owner's messages are never blocked. `service.subscribe(listener)` hands
  `{ botId, type: "paused" | "resumed", …, text }` to the push code, and so does `onLimitEvent(listener)`
  (`src/limits/events.mjs`) for any module in the launcher process. The 80% plan-window warning
  (`planNotice`) is on Home, in readiness and as a chat chip; Bedrock and API keys say "not reported".
- **Routines you can ask for** (docs/hld/routine-proposals.md): a Bot can't schedule anything, so
  it proposes: a fenced `openbots-routine` JSON block in its reply (the working rule in
  `OPEN_BOTS_RULES` shows the format) that the feed takes out as a `proposal` row (bot-kit
  `splitProposals`) and the chat shows as a card (bot-ui `ProposalCard`, bot-web
  `features/chat/ProposalRow.tsx`). The card checks the block strictly on the owner's clock
  (`parseProposal`: only title, prompt and a daily/every/once schedule, then the form's own
  `checkDraft`, hidden characters refused), shows the exact prompt as text, the next runs and the runs
  a day against the cap (one over the cap can't be created), and Create routine saves it through
  the dialog's path with the card as its source (`proposal:<itemId>:<n>`: one routine per card,
  remembered across reloads by the routine clock). Nothing is ever applied from the text.
- **Connect an app from the chat** (docs/hld/connect-from-chat.md): a Bot that needs an app it
  can't use ends its reply with an `openbots-app` block (`{app, why, access?}`, the working rule
  shows it; bot-kit `chat/fenced.ts` `splitAppRequests`, `connectors/appRequest.ts`
  `parseAppRequest`, strict). The feed makes it an `app-request` row, and a failed connector call
  an `app-attention` row (one per app per run). bot-web `features/chat/AppRequestRow.tsx` shows a
  card whose state comes only from facts (`appRequestState`: a Claude Bot, Executor set up, its
  catalog, the saved grant, the imported Bot's ceiling, the sandbox), never from the block. "Give
  <Bot> <App>…" opens `AppGrantDialog` (Bot settings' `GrantCard` for that app, read only to
  start whatever the Bot asked for, Sign in in the same dialog (the apps v2 popup, key form or sign-in key card)), Save is
  `saveBotGrants` (the launcher's checks as ever), then `restartBotSessions` (RC-02), then
  Continue sends one plain message. An attention row shows (and stays) only when Executor's
  catalog says the app needs a sign-in (read fresh once after a failure: `refreshCatalogFresh`);
  T3's compact tool output carries no error code. QA: `node scripts/qa/connect-from-chat-e2e.ts
  [--t3-port 4861 --control-port 4862 --web-port 5261] [--shots DIR]` (a private stack, fake agent
  and fake Executor, build bot-web first).
- **Time zones and once**: T3 runs fixed-time routines on the server's wall clock and has no zone
  or one-shot schedule. Each routine keeps its wall time and zone in the launcher's routine clock;
  bot-kit `routines/clock.ts` gives T3 the server's `fixed_time` for the next occurrence
  (`t3ScheduleFor`), and the limits worker re-times the row when DST (either zone's) moves it
  (`clockActions`, only enabled rows: re-timing a paused one would change the `updatedAt` the
  midnight resume reads), and only once T3's own next run for the new time is the routine's next
  occurrence (T3 recomputes from now: on the day DST ends it would run twice). A once routine is a
  T3 interval of the time left; the worker pauses it after it ran (again if anything resumes it),
  marks it missed when its time passed, and corrects a drifted interval. `saveRoutine` writes the
  row paused, saves the record, then resumes it (a failed create deletes the row), and a card is
  claimed with the launcher first (`claimProposal`). The pane and the
  dialog show times on the routine's own clock (older routines read from the server's zone exactly,
  `whenOfSchedule`), never the server's "UTC"; Settings › Routines sets the install's zone.
- **The week and Catch up on start** (v0.5 I3): bot-kit `routines/week.ts` `upcomingRuns` (T3's
  `nextRunAt`, then T3's rule: `t3NextRun`, or the routine's own clock where the launcher keeps a
  daily record; t3-adapter `scheduleParity.test.ts` runs T3's own `Schedule.ts` against it) and
  `routineWeek` (seven days on the viewer's clock, a routine with more than three runs a day folded
  into one line); bot-web `features/details/RoutineWeek.tsx` is a read-only dialog from the Routines
  heading (no route), a block opens its routine; the dialog shows the next three runs. Catch up on
  start is the routine clock's `catchUp` (daily only, off unless sent; `saveRoutine` sends the
  dialog's switch). The limits worker (`service.mjs` `catchUpBot`), in the first 10 minutes after it
  starts, runs once per start (in memory) each routine `catchUpsDue` names (switch on, the newest slot
  skipped on the launcher's word, more than 12 hours behind, its next slot over 2 hours off, room under the cap, not paused by it),
  with T3's Run now through the adapter's `runNow`, skipping a model this host lacks and a Codex
  Bot's planted folder, and records it with `recordCatchUp` (trigger `catch-up`: automatic, kept when
  the window later says `manual`) before the cap decides; `caughtUp` in the Bot's limits status. With
  the switch off a missed slot is a quiet chip (`MissedLine quiet`, `data-quiet`: "Morning brief ·
  Missed · Run now", why in its tooltip) and the row's "Missed 7:30 AM" marker is muted (`missedQuietly`).
- **The budget line and cost per routine** (research 25 §5 #11; bot-kit `limits/budgetLine.ts`,
  `limits/costs.ts`): every owner message sent from a Bot's chat (useChat `send`: home and side
  chats, not a slash command, not rooms or handoffs) ends with one final line
  `<openbots-budget day="…">Automatic work today: 3 of 48 runs (45 left); …</openbots-budget>` from
  the launcher's limits (`currentBudgetLine`; none when it can't be read or isn't counting), the
  owner's own `<openbots-budget` text neutralised to `‹`; `OPEN_BOTS_RULES` explains it. Strip it
  (`stripBudgetLine`, exactly our final line; `stripBudgetSnippet` for search snippets and previews)
  wherever owner text is shown or reused: the feed's user rows (so copy, quote, edit and Send
  again), up-arrow recall, the queue tray, roster previews, search results. The ledger keeps eight
  days of runs (`KEEP_RUNS_MS`; ledger file cap 32 MB); `GET /v1/bots/:botId/limits` adds
  `routineCosts` (by routine: `last`, `average`, `runs`, `measured`, `lastRunAt`; settled runs that
  reported tokens only) and `week` (the last 7 calendar days on the owner's zone, the routine
  clock's). Test ids: `routine-cost` (a row's "12.4k tokens · avg 9.8k"), `routines-week-total`
  (`data-runs`, `data-tokens`), `week-run` `data-cost` (its tooltip; `week-run-cost` on a phone),
  `routine-dialog-cost`.
- **Event triggers** (research 25 §5 #6; `apps/openbots/src/events/`, bot-kit `events`): a routine's trigger
  "When something happens in…" GitHub (new issue / new PR / review requested on a repo, optional label), Linear
  (assigned / changed in a team) or Sentry (new issue in a project), offered only for connected apps. Each trigger
  is T3's own webhook scheduled task, unchanged: the worker (a lock, one per state; the launcher's own Executor key,
  never the Bot's grant) polls every 2 minutes through `executorRequest`, every call checked by `assertReadCall`
  (bot-kit `events/reads.ts`: listed read tools only; a write word, a catalog mutation or an approval answer is
  refused before anything is sent), records a cursor on the first look (no backfill), dedupes by event id, matches
  the owner's filter without a model, and only then POSTs the event signed (`x-openbots-signature: sha256=<hex>`)
  to T3's `/api/hooks/<id>/<token>` on loopback after `serverGuard.check()`. So the event arrives in T3's
  `<webhook-data-ID>` framing (untrusted), T3's rate limits and deliveries log apply, and the 48-run cap counts it
  (trigger `webhook`). Nothing new listens. Secrets: `<state>/control/events/triggers.json` (0600; Bots are denied
  `control/`). Routes `/v1/events/sources`, `/v1/bots/:bot/events[/:routine[/deliveries[/:delivery]]]`
  (`EVENT_ROUTE_SCOPES`: making or removing a trigger is `admin`, reading `read`). bot-web: the routine dialog's
  "When something happens" (`RoutineEventFields.tsx`), "Events received" (`EventsReceived.tsx`, T3's deliveries
  dialog as an `adapted` bot-ui entry, every word passed in). A trigger goes with its routine (deleted, or back to
  a time schedule); a deleted Bot's at the next look. The real Executor's GitHub/Linear/Sentry read tool names are
  listed as likely spellings (unverified on a real account). QA: `node scripts/qa/routine-events-e2e.ts
  [--t3-port 4601 --control-port 4611 --web-port 5001] [--shots DIR]` (private stack, fake Executor over HTTP with
  GitHub connected, ~5 min, 28 checks; dev-only `OPEN_BOTS_DEV_EVENTS_INTERVAL_MS`, 2 s to 10 min; the fake
  Executor's feed: `fake.appendEvent(app, record)` or `POST /fake-admin/events/<app>`). Test ids:
  `routine-cadence-event`, `routine-event` (`data-app`), `routine-event-app`, `routine-event-repo`,
  `routine-event-kind`, `routine-event-label`, `routine-event-team`, `routine-event-project`,
  `routine-event-disconnected`, `routine-events-received`, `events-received`, `delivery-row` (`data-outcome`),
  `delivery-detail`, `deliveries-none`; `routine-row` has `data-trigger`.
- **Declined while you were away** (research 28 §5 item 3; `control/awayDecline.mjs`, run by the saved-rules
  answerer over its watch and session; bot-kit `routines/away.ts`): a card in a routine's run (ledger origin
  `routine`, or a run the note started) waits `defaults.awayDeclineMinutes` of the limits config (`PUT /v1/limits`,
  10 by default, 0 = off); one in a channel chat waits that surface's session idle limit ("Never expire": off). Then
  the launcher answers it `decline` (the only decision that module sends; a card someone claims, the owner's on
  screen, waits on) and dispatches ONE fixed note into the thread (`AWAY_REDIRECT_TEXT`, message id
  `awayMessageId(requestId)`, `deliver` with `intent: "auto"`: T3's `deliveryIntent: "auto"`, steer or queue). Never
  an owner's home or side chat, a handoff, a room, a run nobody can attribute. Ledger: the Bot's rules audit,
  `away-declined` (`class`, `kind`, `what`) written once the decline went through (a refused one is tried again,
  `DECLINE_RETRY_MS`, at most `MAX_DECLINE_TRIES`, never recorded), then `away-note` (`delivered`, or `code:
  "REDIRECT_NOT_DELIVERED"` and `error`, or `skipped: "run-ended"`: no note into an ended run, it would start a new
  one); a card the audit names is never declined or noted again. Its claim is its own (`AWAY_CLAIM`, `by: "away"`),
  never the rules answerer's. Report:
  `routineRunOutcomes` `declinedAway` ("Declined while you were away: run `rm -rf build` (command)") in the
  routine row's marker title; the channel reply's line, kinds only (`awayDeclinesOf` handed to the host by the
  supervisor, so channels/ still reaches no rules module). Tests: launcher `awayDecline`, `channels-host`. Not the
  composer's "Deny and send" (bot-web `redirect()`, the owner on screen answering for themselves): the two never share
  a claim or a path.
- **QA**: `node scripts/qa/control-sidecar.mjs --port 4796 --web-port N --limits-worker
  --limits-only <botId> [--limits-interval 5000]` runs this checkout's worker for one Bot only (a
  lock keeps a second worker off a state); `node scripts/qa/honest-routines-e2e.ts [--t3-port 4911
  --control-port 4912 --web-port 5311] --out DIR` (a private throwaway stack whose own launcher's
  limits worker pauses the Bot, then declines a routine's card while nobody is there, ~4 min, 31 checks, screenshots);
  `node scripts/qa/missed-run-e2e.ts [--t3-port 4797 --control-port 4798 --web-port 5191] --out DIR`
  (a private throwaway stack, its launcher serving the built web app, stopped across a slot: a real
  T3 skip, ~14 min, 11 checks); `node scripts/qa/routine-proposals-e2e.ts
  --web-port N [--t3-port 4831 --control-port 4832] --out DIR` (a private server, the owner in New
  York: cards, Create, the server's wall clock, a once reminder run and paused, markup, the cap;
  ~8 min, dark shots at 1440 and 390); `node scripts/qa/routine-calendar-e2e.ts [--t3-port 4921
  --control-port 4922 --web-port 5321] --out DIR` (a private stack with 20 routines, stopped across a
  slot: the switch on runs once at start and counts, off is the quiet chip; the week at 1440 and 390
  in both themes, first blocks at T3's next runs, a tapped block's next three runs T3's; the cost per
  routine from a seeded ledger, and the budget line reaching the fake agent's echo; ~18 min).
  Fake scripts: `quiet`, `routine-failure`, `routine-proposal`,
  `plan-limit` (the shared `fake` instance runs the main checkout's agent: use inline `/script {…}`
  there until they merge). Test ids: `limit-card` (`limit-card-title`, `limit-keep`, `limit-raise`,
  `limit-error`), `limits-usage` (has `data-worker`), `routine-missed`, `routine-run-now`,
  `routine-honest` (has `data-marker`), `routines-week-open`, `routine-week` (has `data-total`),
  `week-day` (has `data-day`), `week-run` (has `data-routine-id`, `data-at`), `week-repeat`, `week-off`,
  `routine-next-runs` (has `data-runs`), `routine-caught-up`, `routine-catch-up`,
  `routine-catch-up-hint`, `home-plan` (has `data-state`), `event-chip` (has `data-chip`:
  `quiet`, `plan-limit`, `limit`, `plan-warning`).

## Connectors (apps through Executor)

- **Pieces:** Executor (the vault and app runtime, a sidecar) → `packages/connectors-mcp` (one stdio
  adapter per Bot, from the Bot folder's `.mcp.json`) → Claude. The launcher fronts Executor
  (`/v1/executor/*`) and applies grants (`/v1/connectors/:botId/grants`); bot-web never talks to
  Executor or sees its key. Design: `docs/build/CONNECTORS.md` §6.
- **Executor lifecycle:** `openbots executor setup` (managed: keys minted in `<state>/executor/secrets`
  0600 and written once into a new data dir's `keys.json`, which Executor reads with
  `EXECUTOR_KEY_STORAGE=file`, never from its environment; the pinned release (`executor-pin.json`) supervised by
  `src/sidecar.mjs` on loopback, dev port 4399, prod 4312,
  started and stopped with `openbots start`/`stop`, never by a T3 restart), `--external --url U
  --key-file F` (you run it, e.g. as its own Unix user), `--fake` (dev QA: connectors-mcp's
  FakeBackend over `packages/connectors-mcp/integration/fake-executor.json`, the fake vault). Config:
  `<state>/control/executor.json`. The key file and data dir are read- and write-denied to Bots in the
  bots settings (`GET /v1/executor` `protection` checks the written file).
- **Grants:** an allowlist per Bot (`slug[@account]:classes`), read always on, write / outbound /
  destructive opt-in, financial off in v1, Claude Bots only. The launcher writes the bundle and the
  Bot's `.mcp.json` entry, and every `ensure` recomputes from the installed Bots: `permissions.ask`
  for non-read tools, `permissions.allow` for reads by exact name (any other `mcp__connectors…`
  allow is dropped), and `allowedMcpServers` pins (`serverCommand` per installed entry, `serverUrl`
  for T3's `t3-code`). Imported Bots are capped at their spec's `requiredConnectors` (the launcher reads `bot.json` and refuses more: 409 `above_ceiling`; every `ensure` pauses an installed grant above its current cap, `paused: "above_ceiling"`). BotState.grants
  stays empty: the launcher's allowlist is the one source.
- **The sandbox rule:** a grant that writes, sends or deletes needs Bash in the required sandbox, or
  the explicit opt-in (`unsandboxedConnectors`, its own confirm). Kept settings that run commands
  outside the sandbox (`sandbox.excludedCommands`, `…allowUnixSockets`, `…allowAllUnixSockets`,
  `sandbox.enableWeakerNestedSandbox`) make it count as off (`policy.escapes`). Without either, such grants are
  refused and installed ones paused at every `ensure` (no pin, no rules) until fixed. The line every
  surface shows: "Without the sandbox, approving any shell command can give this Bot full access to
  every connected app." connectors-mcp `serve` runs only under the `CLAUDE_CONFIG_DIR` it was
  installed for (the bots config dir) and refuses `.mcp.json` env keys it never generates.
- **Revoke** is one call; new sessions get no apps, and a running adapter refuses every call from its
  next one (its manifest changed: `rules_changed`). A session picks up a new grant when T3 restarts
  it (30 idle minutes, or a server restart).
- **bot-web:** `~/lib/connectors` (`useExecutor`, `useConnectorCatalog`, `useConnectorsOverview`,
  `useBotConnectors`, `useBotConnectorCatalog`, `useBotAudit`; `saveBotGrants`, `revokeBotGrants`,
  `startSignIn`/`completeSignIn`/`submitSignIn`, `pollConnection`, `saveSignInKey`, `renameAccount`, `disconnectAccount`,
  `useAppsLive`, `useRawErrors`); feature `connectors`: `/apps` (Connect apps), `/apps/callback` (our sign-in return page, no shell),
  `/bots/$slug/apps` (`?setup=1` after creating from a template with suggested apps),
  `/bots/$slug/apps/activity`, details section "Apps" (order 60, after F3's Memory). The chat passes the Bot's manifest
  (`connectorCatalog`) so draft vs approval cards follow connectors-mcp's own classes.
- **Visible scoping** (PLAN "v1 scope after research 16" item 3): bot-kit `connectors` `botAccess` is the "Can access"
  line (`useBotAccess(slug)` in `~/lib/connectors`; details identity, chat header, roster row tooltip;
  `revealAppsSection` opens the Apps section). bot-kit `chat` `extractDestination` / `assessDestination` resolve and
  flag where a draft goes (bot-ui `chat/Destination.tsx` under the draft's header: a risky one needs a tap, an
  unshown one needs View full request). Cards fail closed (PLAN principle): Gmail `raw` is always read, every
  spelling of a role is used (`pickRole`), a whole-input catch-all lists what the rows don't show ("Also in the
  request"), and any of that, a channel name only the Bot gave (shown as the id, flagged), or a look-alike makes
  the full request required. A call that went through (draft outcome rows' `delivery`) adds the destination to
  BotState `knownDestinations` (16-hex SHA-256 of the launcher's per-install salt, `GET /v1/bots`
  `destinationSalt`, and the key; no addresses; `rememberSentDestinations` in `~/lib/bots`).
  `roomSendNeedsOwnerTap` is the rooms hook (TODO M3).
- **Connect apps as OpenBots' own (apps v2, docs/design/apps-v2.md, research 22 §11):** one dialog for the
  whole app (`features/connectors/dialogStore.ts` `openConnectApps(view)`: the sidebar pill, OpenBot's first-run
  cards, the palette, a sign-in that needs a key; the connectors feature's overlay mounts it); `/apps` is the same
  body as a page. Views: the grid (search, a pasted URL → Add from a URL; chips from the feed's categories, bot-kit
  `appsCatalog` `appGroup`; Recommended ≤ 6, `recommendedCards`; all apps A–Z, 40 per scroll), Your apps, an app's
  detail (`AppDetail.tsx`), Add from a URL (MCP; OpenAPI/GraphQL "soon"), the key form and the sign-in key card
  (`SignInViews.tsx`). Cards are bot-kit `buildAppCards` over the feed, the added apps and `MCP_PRESETS` (a preset
  stands in for its namesake); icons are the apps' own (`AppMark icons`). Signing in (`useConnectFlow.ts`): a
  520×680 popup opened during the click, the service's page, back to `/apps/callback`, which completes it and tells
  the dialog over `BroadcastChannel("openbots:apps")` and closes after 1.5 s; the live feed and a poll are the
  fallbacks, 10 minutes the limit; a blocked popup sends the tab itself (`openbots.apps.return`). Nothing of the
  runtime shows (no address, version, dashboard or its words) and no diagnostics (the keys file, the launcher's
  findings: parts.tsx `appsProblems`): Settings › Advanced › Apps runtime (`#apps-runtime`, also `#apps`; test id
  `settings-apps`) and Sign-in keys have them (`AppsRuntime.tsx`), errors are bot-kit `appsCopy` lines. A Google or
  Microsoft app's "how to make the key" is the sign-in key card's own Show me how, never a link to a guide. QA: `node scripts/qa/apps-v2-e2e.ts
  [--t3-port 4957 --control-port 4958 --web-port 5357] [--shots DIR]` (a private stack against
  `scripts/qa/fake-executor-http.mjs`, a fake Executor over HTTP with a fake authorization server, in `external`
  mode; ~40 checks, shots at 1440 and 390 in both themes). Test ids: `connect-apps-dialog` (`data-view`),
  `apps-search`, `apps-chip` (`data-group`), `apps-chip-more`, `apps-recommended`, `apps-all`, `app-card`
  (`data-card` `entry:<id>`/`app:<id>`/`preset:<id>`, `data-state`), `app-card-line`, `card-connect`, `card-add`,
  `card-sign-in-again`, `card-connecting`, `card-show-window`, `card-cancel`, `card-try-again`, `app-connected`,
  `apps-connected-summary`, `your-apps`, `apps-back`, `apps-url-row`, `add-from-url`, `url-address`, `url-name`,
  `url-kind-*`, `url-add`, `url-field-error`, `app-added`, `app-detail`, `detail-capability`, `detail-all-actions`,
  `detail-bots`, `detail-give`, `detail-accounts`, `detail-account` (`detail-account-more`, `-again`, `-rename`,
  `-disconnect`), `detail-add-account`, `detail-remove`, `rename-account-*`, `disconnect-dialog`, `disconnect-line`,
  `key-form` (`key-field` `data-field`, `key-form-connect`, `key-form-error`, `key-form-anyway`), `sign-in-key`
  (`sign-in-key-step` `data-step`, `sign-in-key-redirect`, `sign-in-key-copy`, `sign-in-key-client-id`,
  `sign-in-key-client-secret`, `sign-in-key-save`, `sign-in-key-mismatch`), `apps-callback` (`data-state`),
  `apps-stopped`, `apps-start`, `apps-runtime`, `sign-in-keys`.
- **Apps in one tap (2026-10-20; was v0.4 M10's Turn on apps):** Connect apps (`features/connectors/ConnectAppsPage.tsx`,
  `AppsSetup.tsx`) is always the grid. The first Connect (a one-tap preset, bot-kit `MCP_PRESETS`: Notion, Linear,
  Atlassian, each URL from the vendor's docs) or Add calls `ensureAppsOn()` (`~/lib/connectors`): the launcher's
  `POST /v1/executor/turn-on` sets up a managed Executor and installs the pinned release in the background
  (`executorFetch.mjs` `ensureExecutorRuntime`: `executor-pin.json` at the repo root, packaged beside `t3-pin.json`;
  the release's SHA256SUMS must hash to `sumsSha256` and list the pinned archive sha256, the archive is checked
  (size, sha256) before tar reads it from the same fd, no links, `executor --version` must say the pinned version,
  then it is renamed into `<state>/executor/runtime/<version>-<platform>/`; anything failing installs nothing;
  cache `$OPEN_BOTS_CACHE_DIR/executor/<sha256>.tgz`; offline `OPEN_BOTS_EXECUTOR_ARCHIVE`), then the connect goes on
  (`connectCard`: one set up just now needs a second tap, so its window opens during a click). `GET /v1/executor` `turnOn`
  carries `progress` (download 0-90) and `reason` (`host`, `install`, `start`); bot-kit `appsSetupLine` is the one
  quiet line, `appsElsewhere` the "Apps need another computer" line with Use another computer
  (`POST /v1/executor/remote {host}`, `executorRemote.mjs`: checks user@host, answers `coming_soon`, contacts nothing).
  On Linux with glibc < 2.35 (`executor.mjs` `executorCompat`; `OPEN_BOTS_EXECUTOR_COMPAT=0` off, `=1` forced) the
  checked release's interpreter-bearing executables (executor, workerd, git) are patched in staging to the pinned
  bookworm glibc the server's compat uses (`executorCompat.mjs`, `executorCli.mjs` `managedRuntime`; its own runtime dir
  `…-glibc-compat`, stamp names the glibc), then `executor --version` and `workerd --version` must pass; setup says
  `compatLine`, `status` "apps: running with OpenBots' own system libraries", `GET /v1/executor` `compat`. Executor
  binds 127.0.0.1 itself (hard-coded) and checks the Host header, so a container route would need a forwarder.
  The sidecar runs the release's binary (`managedCommand` needs `runtime`, else the last start's; never npx). A managed Executor that is down
  starts again when Connect apps opens. No shell command and no "Executor" in the apps UI's words (only the sign-in
  page is named); `openbots executor setup` stays the CLI path. Dev QA: `OPEN_BOTS_DEV_EXECUTOR=fake` (the fake,
  its progress walked over `OPEN_BOTS_DEV_EXECUTOR_SETUP_MS`, default 2400) or `unsupported` (answers as glibc 2.26).
  `openbots setup` asks "Turn on connected apps?" (`--no-apps`). Test ids: `apps-setting-up` (`data-progress`),
  `apps-elsewhere` (`data-kind` host/install), `apps-retry`, `use-another-computer`, `remote-computer-dialog`,
  `remote-host`, `remote-host-error`, `remote-connect`, `remote-result`, `bot-apps-none`, `app-request-turn-on` (the card's Set up apps).
- **Drafts edited in place** (research 25 §5 #7): T3's approval answer carries only a decision, so the owner's
  text never rides it. bot-kit `draftEditable` decides what is editable (text fields only: subject, title, body,
  text, message, content…; never a destination; not Gmail `raw`, base64 content, a truncated preview, or a draft
  without a body; not Claude's built-in Write, which T3 can't change), bot-ui `DraftEditor.tsx` shows T3's textarea,
  the word diff (`draft-diff`: `ins[data-diff=added]`, `del[data-diff=removed]`) and Reset. On Send/Allow once,
  `useChat.respondEdited` first hands the edit to the launcher (`POST/DELETE /v1/connectors/:bot/edits`,
  draftEdits.mjs, scope `approve`; stored in `<state>/connectors/<bot>/edits/`, Bots can neither read nor write it;
  one-shot, 2 minutes), then answers Allow; a failed hand-off allows nothing. connectors-mcp `edits.ts`
  (`FileEditStore`) takes the edit bound to (Bot, tool, hash of the ORIGINAL arguments), the gateway removes it,
  substitutes only the text fields, calls Executor once, audits `editedFrom`, and tells the Bot in the tool result
  what went. No edit: the original arguments. Always allow is off while an edit waits; destination review and View
  full request still apply (to the edited request). "Ask for changes" (⋯) is the old decline-and-note. Kit entry
  `connectors-mcp/edits`. Fake agent: an `mcp` step with `"live": true` calls the folder's `.mcp.json` server
  once after Allow (`src/bot-mcp.ts`). QA: `node scripts/qa/edited-draft-e2e.ts [--t3-port 4621 --control-port
  4631 --web-port 5021 --recorder-port 4681] [--shots DIR]` (22 checks, ~3 min: the fake app got the edited text
  once). Test ids: `draft-edit`, `draft-editor`, `draft-edit-body`, `draft-edit-subject`, `draft-body`,
  `draft-diff`, `draft-diff-subject`, `draft-edited`, `draft-reset`, `draft-ask-changes`; `data-edited` on the
  card body and on Send/Allow.
- **QA:** `node scripts/qa/connectors-e2e.ts [--t3-port 4981 --control-port 4982]` (a private throwaway
  stack, fake backend + mock API, 28 checks, cleans up);
  `node scripts/qa/connectors-editor-e2e.ts [--t3-port 4943 --control-port 4944 --web-port 5343]`
  (a private throwaway stack with the fake Executor in its scratch state; the grant editor in a
  headless browser: Save, the opt-in dialog, the launcher's sandbox refusal, paused → read-only,
  Remove one, Remove all; 29 checks); `npm run verify:mcp-pins [-- --claude <path>]` (offline, the
  real `claude` against our generated pins);
  `node scripts/qa/connectors-screens.ts --out DIR [--t3-port 4945 --control-port 4946 --web-port
  5345]` (a private throwaway stack, the fake agent picked in the create form); `node scripts/qa/connectors-real-turn.ts [--dry-run]
  [--allow-unsandboxed] [--allow-unverified-login]` makes ONE real Haiku turn on `claude-bots` with a
  Gmail read+outbound grant (fake Executor, mock API), declines every card, and restores everything
  (`--dry-run` stops before the model call). The fake Executor's config and fixture are one per
  state root, shared by the shared server and every sidecar: a script that installs it holds
  `<state>/run/fake-executor.lock` first (`await holdFakeExecutor(layout)` from `control/executor.mjs`,
  released after it restores the previous config), so runs from several agents queue ("waiting for
  another fake-Executor run (pid N)…", 10 minutes at most) instead of restoring each other's config.
  Test ids: `connect-apps-page`, `grant-editor`, `grant-card`, `grant-<class>`,
  `save-grants`, `remove-app`, `revoke-all`, `suggested-app`, `apps-details`, `apps-activity-row`,
  `activity-row`, `executor-problems`, `check-executor`, `sandbox-notice` (`data-state`
  `read-only`/`allowed`), `sandbox-warning`, `allow-unsandboxed`, `allow-unsandboxed-dialog`,
  `confirm-allow-unsandboxed`, `disallow-unsandboxed`, `needs-sandbox`, `make-read-only`,
  `grant-error` (`data-code`), `grant-saved`, `grant-dirty`, `add-app-item` (`data-app`).
  `node scripts/qa/destinations-e2e.ts [--t3-port 4941 --control-port 4942 --web-port 5341] [--shots DIR]`
  checks Can access and the draft destinations in a headless browser on a private throwaway stack (fake
  provider, the fake Executor in its scratch state, model variables stripped from its environment; 33 checks). Test ids: `chat-access`, `details-access` (`data-state`
  none/apps/paused), `draft-destination` (`data-state` confirm/confirmed/clear/review/reviewed/loading,
  `data-review` required/reviewed), `destination-flag` (`data-kind`), `destination-confirm`,
  `destination-review`, `destination-review-box`, `destination-review-reasons`, `destination-external`,
  `destination-new`, `draft-view-request`, `draft-request`.

## Testing and QA

- **Channels (Slack DM, M1)**: launcher tests `channels-transport` (the WebSocket codec, the Slack
  egress allowlist), `channels-gateway` (the real gateway.mjs against `scripts/qa/stubs/slack.mjs`:
  journal before ack, dedup, overlap reconnect, gap-fill, 429s, locks, the nonce stand-down),
  `channels-host` (intake, the session, the stale gate, bursts, busy, the cap, cards, the
  allowlist of one, a deleted Bot, the held keys, a pinged card that stops waiting), `channels-routes` (the §4.1 route-completeness suite and the routes)
  and `channels-statusline` (`openbots status`'s Channels line);
  bot-kit `channels`. `node scripts/qa/channels-e2e.ts [--t3-port 4671 --control-port 4672 --web-port
  5071] [--keep]` runs §7's list on a private stack with the stub Slack and the fake agent (about 4
  min; a per-run lock dir and the dev session clock, no long waits). `scripts/qa/channels-real.ts` is the sandbox
  workspace run (`OPEN_BOTS_QA_SLACK_APP_TOKEN`/`_BOT_TOKEN`; exit 2 without them; a person in Slack).
- **Channels (Telegram + the router, M2)**: launcher tests `channels-telegram` (the Telegram egress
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
- **Unit tests**: Vitest via T3's toolchain (`vp test`), files `src/**/*.test.ts(x)` next to the
  code, `import { describe, expect, it } from "vite-plus/test"`. Test logic, not markup.
  `npm test` (all) or `node scripts/ws.mjs test @open-bots/bot-web`.
- **E2E runs use the production build** (post-MVP QA 2, B1): the minified CSS is not the dev CSS
  (`--duration-hold: 480ms` ships as `.48s`), so a bug can hide in Vite's dev server. Build first
  (`node scripts/ws.mjs build @open-bots/bot-web`); a script on a private stack has its launcher
  serve `apps/bot-web/dist` (`--web-port`), one beside a sidecar or a private T3 serves it with
  `OPEN_BOTS_WEB_PORT=N npm run preview:web` (persona-refresh and usage-backfill spawn that
  themselves). The one exception is `fresh-install-app-e2e.ts`: it needs `/dev/chat-cases`, a route
  only dev builds have, so it stays on `npm run dev:web`. **Read a duration token from JS with
  `readCssDuration` / `parseCssTime` (`~/lib/cssTime`), never `parseFloat`.**
  `node scripts/qa/hold-tap-e2e.ts [--web-port 5271 --t3-port 4871 --control-port 4872]` (about a
  minute, private stack, real CDP touches at 390×844) checks taps against the built bundle: a tap
  on a roster row or a pin opens the chat, a 250 ms press is still a tap, a 750 ms long press opens
  the actions sheet, and a message opens its sheet on a long press only.
- **Settings, setup and New Bot (v0.4 M5 part B)**: Settings is seven sections (General · Providers ·
  Notifications · Phone · Safety · Advanced · About, `features/settings/sections.ts`) picked by the URL hash:
  `/settings#<section>` or any anchor inside one (`#handoffs`, `#this-device`, `#devices`, `#claude`, `#codex`,
  `#diagnostics`…, `settingsSectionOf`); a command may `navigate("/settings#diagnostics")`. Providers
  (`ProvidersSettings.tsx`, after T3's Providers settings) is one bot-ui `ProviderRow` per provider (bot-kit
  readiness `providerRows`: "Signed in · Amazon Bedrock", the one action), opening to its readiness checks
  (`provider-<id>`, `provider-<id>-checks`; they are not in Diagnostics, `isProviderCheck`), with the plan
  card (`plan-card`) under the provider whose account it reads. Rows sit
  in T3's `SettingsGroup` (copy) through `rows.tsx` `Section`; the long tail folds in
  `FoldedSettingsSection` (adapted: opens when the hash names its id, `useTargeted`). Keep each
  section at ≤10 rows before a fold. `/welcome` is the setup wizard (`onboarding/SetupWizard.tsx` on
  T3's `wizard.tsx` + `AnimatedHeight`, bot-kit readiness `setupWizard`): Connect → Sign Bots in →
  First Bot, shown only while a blocking check fails; when nothing blocks it opens the first Bot's
  chat (or Home); it polls, no Re-check. The full checklist (`ReadinessChecklist`, `Diagnostics`) is
  Settings › Advanced › Diagnostics. New Bot is the catalog (bot-kit `catalog.ts` `searchTemplates`, `catalogCategories`): `template-search`, `template-category-<All|category>` chips, the fourteen rows (Home and setup show the first four, `compact`), `template-none` / `template-none-describe`, and `template-describe` (`/bots/new/describe`: `describe-text`, `describe-write`, `describe-error`, then the import preview with `draft-notice`; `scripts/qa/describe-e2e.ts` on the fake model, `describe-real.ts` for one real Haiku turn). New Bot's tiles create in one tap (`bots/TemplateTiles.tsx`
  `useOneTapCreate`; also on the empty Home and in the wizard's step 3); Customize opens the short
  form (`BotForm fold`: the rest under More options). Nothing navigates to `/bots/<slug>/apps` after
  a create. Edit's Hide/Duplicate/Export/Delete are the header's "⋯" (`edit-more`).
- **Settings modal (research 29 WP6)**: `node scripts/qa/settings-modal-e2e.ts --out DIR [--t3-port 4645
  --control-port 4646 --web-port 5045] [--keep]` on the built app and a private stack (one Bot, fake
  agent; about 3 min): at 1440 and 390, ⌘, over a chat with a draft, the chat's composer the same DOM node
  through Esc, the X, the backdrop and Back (draft, scroll, no extra history entry), Esc closing an open
  Select first, no Back, the phone's 44px close and chips, a cold `/settings#channels` closing to `/`, and
  every section and anchor deep link; shots in both themes. Unit: `appModal.test.ts`; render (jsdom):
  `AppShell.render.test.tsx` (a mount counter on a hosted chat), `AppRouteModal.render.test.tsx`.
- **Sheets keep their words while closing (research 29 WP1, T3 #21960)**: `node scripts/qa/sheet-close-e2e.ts
  [--t3-port 4655 --control-port 4656 --web-port 5055] [--out DIR]` on the built app and a private stack (two
  Bots, fake agent; about 2 min): at 390, dark and light, the file viewer (its close clears the file) and the
  roster's Tag sheet open as bottom sheets, then close at a tenth of their speed while every frame is
  sampled: the closing sheet still shows its title (and the viewer its table) until it goes. A `DialogPopup`
  given its own `render` loses that retention (dialog.tsx spreads it over `renderRetainedPopup`): keep a
  `<form>` inside the popup instead, or keep the last state by hand as RosterOverlay does. Render test:
  `app/primitives/RetainedPopups.render.test.tsx`.
- **Quiet at rest (v0.4 M1)**: `node scripts/qa/quiet-e2e.ts [--t3-port 4931 --control-port 4932
  --web-port 5331] --out DIR [--before]` on a private throwaway stack (three Bots: a handoff and an
  approval waiting, one idle): the Bot panel closed by default and only on Bot routes, nothing unbuilt
  on screen, "Asks first" at every Bot panel's foot (counting saved rules), status words, and simplify §6's
  safety invariants as explicit checks; it counts each resting screen's elements as simplify §0 does
  (`--before` on the old build writes `counts-before.json`; the next run compares). Shots at 1440 and
  390 (and 1024), dark and light; ~7 min. Since M5 part B it also checks the setup wizard (a red
  sandbox on Connect, no Re-check), the tiles, one tap into a chat, the short form, and Settings'
  six sections (≤10 rows before a fold, the modal's nav and no Back, theme and readiness once, Safety's line and
  sandbox) with shots and counts (`counts-m5b.json`; `--m5b-before` on the old build writes
  `counts-m5b-before.json`, compared in `counts-m5b.md`); ~13 min.
- **Decisions dock and turn folds (v0.4 M5 part A)**: `node scripts/qa/dock-e2e.ts [--t3-port 4961
  --control-port 4962 --web-port 5361] --out DIR` on a private throwaway stack (an approval, a handoff
  and an approval in one chat, a question, a tools turn, and a batch: three writes, then two sends): plan §5's invariants at 1440 and 390 (every
  pending approval's target, Deny and Allow once in view without scrolling, the one behind expanded
  too; Deny never in "⋯"; Enter never Always allow; scoped Always-allow labels; "Asks first"; nothing
  folded or auto-dismissed), the composer usable while a card waits, and change 6's folds. Shots in
  `DIR/dock`, both themes; ~5 min.
- **Files and the Library (wave 4)**: Open in chat finds the newest reply that linked a made file across the
  Bot's home chat and its side chats (`features/files/useFileMessages`, bot-kit `newestFileMessages`, adapter
  `t3.bots.threadReplies`: one read of a side chat's newest window, the 12 most recently active chats, cached until
  that chat runs again; older pages are never read, so such a file shows no link, never a wrong one). The Bot
  panel's Files use the same rows. A chat answers `#message=` only on its own address (`lib/messageLink`
  `isChatPath`). Page search pills are `app/shell/SearchField` (44 px on phones). files-e2e checks a side chat's
  link (lands ringed), the panel's links and the 44 px fields; quiet-e2e part 10 a long routine cost line at 390;
  routine-calendar-e2e takes `--shots DIR`.
- **Fresh start and the context ring (research 25 §6.2)**: `node scripts/qa/fresh-start-e2e.ts
  [--t3-port 4701 --control-port 4702 --web-port 5101] [--out DIR]` on a private stack (the fake
  agent's `usage` step reports 150k/200k): the ring and its popover, Tidy up's `/compact` (a chip,
  never a bubble), T3's resume question in our words and answered Keep everything on a routine's
  run (the launcher's rulesAnswerer.mjs), Start fresh (state, pins, "Before <day>", routines,
  memory, a clean `/recall`) and the route's idempotency; 35 checks, ~3 min. Tidy up shows only
  where T3 can compact (adapter `supportsCompact`: never an ACP-registry agent). Test ids
  `context-ring` (has `data-percent`), `context-popover`, `context-label`, `context-line` (has
  `data-key`), `context-summarised`, `context-tidy-up`, `context-start-fresh`, `fresh-start-dialog`,
  `fresh-start-copy`, `fresh-start-confirm`, `fresh-start-error`, `fresh-start-hint`,
  `home-chat-menu`, `home-chat-tidy-up`, `home-chat-start-fresh`; a Tidy up chip is an `event-chip`
  with `data-icon="compaction"`. On real Claude: `node scripts/qa/changelog-wave1-real.ts --t3-port 4761
  --control-port 4762 [--dry-run]` (Haiku, 4 calls: Tidy up after one turn, one `@everyone` in a room of two).
- **Wave 3 on real Claude**: `node scripts/qa/wave3-real.ts [--t3-port 4681 --control-port 4682 --web-port 5081] [--shots DIR] [--dry-run]`
  (Haiku, 2 owner turns through the built web app: three writes asked at once through three parallel subagents show
  as ONE `batch-card`, Deny all; "How much have you used today?" carries the `<openbots-budget>` line and the reply names it).
- **Fake provider**: `packages/fake-agent` is registered on the isolated server as instance
  `fake` (driver `acpRegistry`, local command). `/script <name>` plays a step script
  (`demo` walks the mockup; `inbox-draft`, `approval`, `memory-edit`, `question`, `secret`, `plan`, `tools`,
  `slow`, `fail`, `routine`, `markdown` cover one card each; `stale-approval` leaves a card pending
  on a finished run, as real Claude does after a Stop; `quiet`, `routine-failure`, `plan-limit` the
  reply markers; `intro` plays by itself for bot-web's creation intro, a message whose first line is
  `[open-bots intro]`, and `describe` for a first line `[open-bots describe]` (Describe a Bot's draft turn); `handoff`, `injected-page` write handoff blocks, and a delivered `<handoff-…>`
  or `<answer-…>` message plays `handoff-answer`/`handoff-result` by itself; `/script` lists them). Plain text
  echoes, `/approve <action>` asks for a tool permission, `/slow …` streams for ~10 s,
  `/think …` emits reasoning first, `/fail` fails the turn, `/persona` replies with the instruction
  files the session read when it started (CLAUDE.md and its imports, or AGENTS.md: like Claude, a
  session never reads them again). Format, mappings and limits:
  `packages/fake-agent/README.md`. Launch threads with
  `modelSelection: { instanceId: "fake", model: "default" }` (the server's default) in
  `runtimeMode: "approval-required"`, or no approval or draft cards appear. The shared `fake`
  instance runs the main checkout's agent; `npm run smoke:fake -- --worktree-agent …` runs yours.
- **Fixtures**: `packages/fake-agent/fixtures/<script>.<run>.json` are recorded T3 event
  streams (`npm run smoke:fake -- --all --record`); replay them offline with
  `replayFixture(loadFixture("demo.accept"))` from `@open-bots/fake-agent/fixtures`.
- **Driving the app in a browser** (QA agents):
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
  `data-instance`: the instance a tap creates on), `template-create-<id>`, `template-customize-<id>`,
  `template-blank`, the form's `more-options-toggle`, `avatar-button`, `bot-model` (has `data-instance`),
  Edit's `edit-more` (`toggle-hidden`, `open-duplicate`, `open-export`, `open-delete` inside), Settings
  `settings` (has `data-section`), `settings-nav` (the modal's left column), `settings-chips` (phones), `app-modal-close`, `settings-nav-item` (has `data-section`), `fold-<id>` (has `data-open`),
  `safety-line`, `safety-warning` (has `data-check`), `account-row`, `account-popover`, `account-sheet`,
  `plan-card`, `connection-notice`, `server-list`, `settings`, `roster`, `roster-section` (has
  `data-section`), `roster-row` and `roster-pin` (have `data-slug`, `data-status`), `roster-list`,
  `row-pin`, `row-more`, `row-menu`, `row-sheet`, `shortcut-sheet`, `stop-all-confirm`,
  `section-dialog`, `details-identity`, `details-computer` (has `data-state`),
  `details-usage` (has `data-backfill`: `idle`/`loading`/`ready`/`too-large`/`error`, and `data-runs` once the count is
  complete), `usage-breakdown`, `usage-runs`, `usage-tokens`, `usage-input`, `usage-cache-writes`, `usage-output`,
  `usage-cache-reads`, `usage-token-notes`, `details-notifications` (has `data-push` once push is set up), `details-routines`, `routine-row` (has
  `data-marker`), `routines-digest`, `routine-dialog`, `details-memory`, `memory-entry` (has
  `data-learned`), `memory-page`, `memory-file` (has `data-path`), `memory-edit`, `memory-editor`, `memory-save`,
  `memory-message`, `memory-search`, `computer-view` (has `data-state`; inside: `computer-take` (has `data-state` idle/taking/starting), `computer-release`, `computer-address`, `computer-address-error`, `computer-tabs`, `computer-tab` (has `data-tab`, `data-bot`, `data-viewing`), `computer-tab-close`, `computer-downloads`, `computer-download` (has `data-download`, `data-state`), `computer-download-save`, `computer-download-saved`, `computer-download-delete`, `computer-sites`, `computer-site` (has `data-site`), `computer-site-remove`, `computer-sign-out`, `computer-sign-out-ask`, `signout-forget-sites`, `computer-sign-out-confirm`), the approval card's `approval-site-allow` (a browser site's Allow for this site), the edit form's `bot-rules`, `save-bot`, `saved`.
  Push (Settings › Notifications, `#notifications`; folds `#push-events`, `#push-bots`, `#push-ntfy`, `#push-limits`): `settings-notifications`, `push-enabled`, `push-status` (has
  `data-state`), `push-connection`, `push-server`, `push-topic`, `push-generate-topic`, `push-token`,
  `push-remove-token`, `push-token-will-clear`, `push-allow-private`, `push-save`, `push-test`, `push-message`, `push-error`
  and `push-field-error` (have `data-code` and `data-reason`: the launcher's refusal; the text is bot-kit `pushRefusalText`), `push-title-only`, `push-event-<needsYou|reminders|replyReady|routineDone|failed|limits>`,
  `push-quiet` (`push-quiet-start`/`-end`), `push-limit`, `push-click-origin`, `push-click-here`, `push-bots`,
  `push-bot` (has `data-slug`), `readiness-push`. This device (Settings › This device, `#this-device`):
  `settings-this-device`, `device-push` (`device-push-row`), `device-push-old`, `device-reply-offer`
  (`device-reply-yes`, `device-reply-no`), `device-test`, `device-message`, `device-error`, `device-list`,
  `device-row` (has `data-id`), `device-remove`. The installable app: `reach-banner` (has `data-state`:
  `phone-offline`/`computer-unreachable`/`server-down`, and `data-waiting` when a push opened it for a
  Bot that waits), `connection-notice` `data-state="computer-unreachable"`, `card-link-closed`,
  `card-waiting` ("Waiting since 9:14 AM" under a card that has waited a minute); the
  Update ready toast is a T3 toast (`[data-slot=toast-viewport] > [data-position]`, words in `[data-slot=toast-title]` and `[data-slot=toast-description]`) with a `[data-slot=toast-action]` Reload. Toasts are bot-web `~/lib/toast` (`toast({ type, title, description, actionProps })`, T3's `toastManager.add` with our timing).
- **Phone loop QA (the installable app and Web Push):** build bot-web, then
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
- **`openbots connect` QA (docs/hld/connect-like-t3.md):** `node scripts/qa/connect-e2e.mjs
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
  built-ins and built-in-only modules (`browser.mjs`, `paths.mjs`): package-e2e checks the one file.
- **Remote access QA (phone loop phase C, v0.4's one origin):** build bot-web, then
  `node scripts/qa/remote-e2e.ts [--t3-port 4851 --control-port 4852 --web-port 5251 --gate-port 4853 --router-port 4854] [--shots DIR]`
  (about 2 minutes, 69 checks: `openbots url` and its coexistence and Funnel refusals, the router's
  adversarial paths through Serve, the phone flows on one origin under its CSP, `url off` and `stop`
  removing the mapping they made, `start` bringing it back). OFFLINE: a private stack, a fake
  `tailscale` CLI (`scripts/qa/fake-tailscale.mjs`, its state a JSON file; `OPEN_BOTS_TAILSCALE`
  points at a wrapper) and a fake Serve in its own process (`scripts/qa/fake-serve.mjs`: a throwaway
  CA's certificate for box.tail1234.ts.net on loopback port 18651, a stand-in for the user's own
  server's Tailscale HTTPS on 18652 that it never connects to (3773/3774 are never proxied), the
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
  `settings-devices`, `remote-status`, `remote-address`, `remote-off`, `add-phone`,
  `add-phone-panel`, `add-phone-code`, `add-phone-expires`, `phone-row` (`data-device`),
  `phone-revoke`(`-confirm`), `phones-revoke-all`(`-confirm`), `devices-message`, `this-phone`,
  `phone-sign-out`(`-confirm`), `local-only`, `local-only-page`.
- **Remote access, for builders:** a phone's launcher credential is a device token
  (`readLauncherControl().device`); gate what a phone can't change with `useIsPhoneCredential()`,
  `<ComputerOnly>` or `computerOnlyPage(title, Page)` (features/connection/LocalOnly.tsx), and add
  every new launcher route to `apps/openbots/src/control/scopes.mjs` (a test fails otherwise; a
  route without a scope is refused). A phone's server session has `orchestration:read` and
  `orchestration:operate` only: no file reads through the server (`t3.files.*` fails there), so a
  phone reads bot.json and memory through the launcher (`lib/bots/botJson.ts`, memoryStore). A new
  server path the phone needs goes into the gate's `GATE_ROUTES` with its vendor literal.
- **Push notifications QA:** `node scripts/qa/push-e2e.ts [--t3-port 4971 --control-port 4972]` (a
  private throwaway stack, fake provider, a scratch worker state and Bots root, a local fake ntfy,
  this checkout's notifier worker on a fresh `orchestration:read` session revoked at the end, 27
  checks): needs-you, failure and routine pushes, no duplicates, no arguments in any push, a
  restarted worker sends nothing again. Never point a test at the real ntfy.sh. A control-API
  sidecar saves the config into the SHARED state (`~/opne-bots-dev/notifications/`): remove that
  directory when the QA is done.
- **A card that stops waiting** (research 28 §5 item 2, T3 Tots' `answeredHere`/`stale-request`): when a Bot chat's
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

## Worktrees

Every git worktree gets its own `vendor/t3code` checkout and install; the pnpm store and npm
cache are shared, so it is fast:

```sh
git worktree add .claude/worktrees/<name> -b <branch>   # or let your harness create it
cd .claude/worktrees/<name> && npm run setup            # ~30 s: local submodule clone (no network) + install
npm run check
OPEN_BOTS_WEB_PORT=5175 npm run dev:web                 # pick a free port per worktree
```

All worktrees share **one** isolated T3 server (:4773, `~/opne-bots-dev`). Any checkout can run
`npm run openbots -- start | restart | stop`: a lockfile serializes them, a running (or booting)
server is reused instead of duplicated, and the server runs from a self-contained runtime copy
in `~/opne-bots-dev/runtime/` (keyed by T3 version, never by checkout), so deleting a worktree
never breaks it. The fake provider points at the main checkout.

Each worktree runs its own Vite on its own port and pairs with a link for that port:

```sh
export OPEN_BOTS_WEB_PORT=5175        # used by both Vite and the launcher
npm run dev:web                       # http://127.0.0.1:5175
npm run openbots -- pair                    # link for :5175 (or: npm run openbots -- pair --web-port 5175)
```

A worktree that changes the control API tests it with `node scripts/qa/control-sidecar.mjs
[--port 4789] [--web-port 5175]` (this checkout's API on its own port, same state and token, no
restart of :4779), then pairs with `OPEN_BOTS_CONTROL_PORT=4789 npm run openbots -- pair --web-port 5175 --no-origins`.
The sidecar allows its bot-web origin in memory only; `--no-origins` keeps `pair` from writing it
into the shared `<state>/control/origins.json` too. QA scripts against a sidecar pair that way, and
tests use a temp state dir: never add origins to the shared file.

Footprint per worktree: ~500 MB checkout + ~850 MB `vendor/t3code/node_modules` (hard links
into the pnpm store); the server's archive (~94 MB) is one shared cache entry per machine.

## Bumping T3

`npm run t3:bump` (newest nightly) or `npm run t3:bump -- <tag>`: moves the submodule and
`t3-pin.json` together, pins the release's server archives (below), installs this host's as the dev
stack's runtime, reinstalls, runs lockstep,
typecheck, tests, build and `verify:codex-bots-offline`, and lists changed bot-ui copies. Then
`npm run sync-ui -- update`, re-run `npm run check -- --build --smoke`, run the two Codex e2es it
prints against a fresh `preview:web` (`scripts/qa/codex-bots-stub-e2e.ts`: the approval gate;
`scripts/qa/codex-honesty-e2e.ts`: a Codex turn's tokens in the details pane and the model card; both
on a stub model, private ports), and commit what it prints. Weekly by default; CI runs
a daily compile canary against T3 main (`.github/workflows/t3-canary.yml`). The bump stages the
`vendor/t3code` gitlink (lockstep and setup read the index) and runs the launcher's suite too
(`t3Tools.test.mjs`).

**The server is T3's release archive, pinned in `t3-pin.json`** (from `.3203` npm `t3` ships no
platform package; docs/hld/t3-runtime-fetch.md). The bump downloads the release's SHA256SUMS once,
records its sha256 and the linux-x64, linux-arm64 and darwin-arm64 archive lines in a `server`
block (darwin-x64 when the release has one; a missing required platform fails the bump), downloads
this host's archive into the shared cache (`~/.cache/openbots/server/<sha256>.tar.gz`), records its
size and checks it against the pin it wrote. `apps/openbots` has no npm dependency. Only
`npm run setup`, `openbots setup` and `openbots update` download it (`serverFetch.mjs`
`ensureServerArchive`; `OPEN_BOTS_SERVER_ARCHIVE` / `--server-archive <file>` instead, checked
against the same pin); `resolveT3` never downloads: it installs a missing runtime from the cached
archive (a private QA stack's scratch state dir does this, offline) or names `npm run setup`.
`package-e2e`'s `server` stage installs from a local `--server-archive` with downloads blocked.

## Commits

- Small, logical commits on your branch; Conventional Commit titles
  (`feat(bot-web): …`, `fix(bot-kit): …`, `build: …`, `docs: …`, `test: …`, `chore(t3): …`).
- End messages with `Co-Authored-By: Claude <noreply@anthropic.com>`.
- Never commit `node_modules`, `dist`, `.cache`, `~/opne-bots-dev` content, tokens or pairing links.
- Don't push unless asked.
