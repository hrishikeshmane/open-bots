# Provider instances

The two T3 provider instances Bots run on, `claude-bots` and `codex-bots`, and how the launcher keeps them apart from your own Claude and Codex.

## The bots provider instance

**The bots provider instance** Bots run on T3 instance `claude-bots` (driver `claudeAgent`)
whose `CLAUDE_CONFIG_DIR` is `<state>/claude-bots/`, never `~/.claude`. T3's own built-in `claudeAgent`
and `codex` stay off in OpenBots' T3 ([Rules](rules.md); FOUNDATION.md §11g). The control API owns the
directory and its settings (see FOUNDATION.md §11; the code is `apps/openbots/src/control/botsSettings.mjs`,
the writer, with its parts: `botsPolicy.mjs` the fixed lists, `botsRules.mjs` the rules, `botsSettingsMerge.mjs`
the merge into the file found, `botsSettingsState.mjs` its own files, `botsProviderInfo.mjs` what the API
shows); the adapter registers the instance with T3
(`server.updateSettings`, needs `providers:manage` and `orchestration:operate`). Whether it is
logged in is T3's call (`t3.bots.providerStatusAtom(env).authenticated`): the owner's own Claude
Code login, an API key, inherited Bedrock, or, for an owner with none of these, a sign-in made from
the app (below). The instance keeps its own `CLAUDE_CONFIG_DIR` (settings, rules, transcripts, MCP state)
and gets `CLAUDE_SECURESTORAGE_CONFIG_DIR` (`OWNER_LOGIN_ENV`, sandbox.mjs `ownerLoginStore`),
which Claude Code 2.1.319 reads for its sign-in alone: macOS, the empty value (the unsuffixed
keychain item `Claude Code-credentials` that plain `claude` and T3's own Claude use, reached through
the dedicated `$HOME`'s linked `Library/Keychains`); elsewhere `<user home>/.claude`, spelled out
because T3 may run with the dedicated `$HOME`; the owner's `$CLAUDE_CONFIG_DIR` (kept in
service.env) when set. One store, never a copy: a refresh by either side is the other's too.
**The app's sign-in** (Connect Claude, `claudeSignIn.mjs`, control-api.md): an owner with no
Claude Code sign-in signs in from the app, and Claude Code's own login stores it under
`<state>/claude-bots` (`.credentials.json` on Linux; on macOS the keychain item
`Claude Code-credentials-<sha256(dir)[0,8]>`, with `.openbots-sign-in.json` beside the config as the
marker). `ownerLoginStore` points the Bots at it only while the owner has none: on Linux while
that file is there and the owner's store has no `.credentials.json`; on macOS while the marker is
there (the owner's keychain item isn't looked at). Why there: OpenBots never writes `~/.claude`,
so a sign-in it makes can't go into the owner's store; the Bots' own config dir is already the
launcher's, is in `credentialFiles` (Read- and sandbox-denied to Bots, so their shells can't read
it) and goes with an uninstall. An owner who signs in to their own Claude Code later is used from
then on (Linux), as before. The
variable isn't in Claude's docs; a release that drops it leaves the Bots on their own empty store,
and readiness says they aren't signed in. Its `.credentials.json` is Read-denied (`credentialFiles`).
Never copy or symlink credentials. Bot threads are always Supervised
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
`tools/bin`, root-owned system dirs, node's own bin dir and the dir of the server's `claude` (on
the server's PATH, else in `CLI_INSTALL_DIRS`: `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`,
`~/.npm-global/bin`, `~/.bun/bin`, `~/.volta/bin`), never the rest of the server's PATH (Claude runs `git` and bwrap outside the sandbox, so a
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
every tool the pinned T3 defines is in exactly one of `T3_DENIED_TOOLS`, `T3_ASK_TOOLS` (empty),
`T3_ALLOWED_TOOLS` (`t3_environment_read`) and `T3_GUARDED_TOOLS`. **The T3 guard** opens the
guarded ones to Claude Bots (`control/t3Guard/`, docs/design/t3-tools-for-bots.md): routines
(`schedule_task`, `list_scheduled_tasks`, `delete_scheduled_task`), helpers (`delegate_task`,
`task_status`, `task_cancel`, `t3_background_wait`) and Pages (`html_render`, `html_preview`).
While the guard is ready (its PreToolUse hook entry written and its probe answered) no rule names
them, and the hook asks `POST /v1/t3-guard` about every `mcp__t3-code__*` call the settings don't
deny: the launcher denies
a call that would leave the Bot (another project, another Bot's task, a host path, an
`environmentId`, on `t3_environment_read` too) and answers the rest by the Bot's permission level.
Otherwise they are denied with the rest. `request_secret` stays denied (`secrets.mjs` opens nothing): every secret lives in
Executor. Codex Bots are offered none of T3's tools (`T3_CODEX_ENABLED_TOOLS` is empty): Codex has no
hook, and its config can approve, ask about or withhold a tool but not refuse one argument, so
`t3_environment_read` could be pointed at a linked machine. T3 attaches its server to
Codex a second time as `t3-code-direct`, for `delegate_task` and `t3_thread_wait`: that one is off too.

**Links to other machines, and outside agents, are signed out** (`src/signIns.mjs`). From server
v0.1.16 nothing in the server's settings turns links off (its one switch is an administrator's policy
file outside the person's home, which OpenBots never writes), and any version takes an outside agent
with an ordinary pairing code. Left alone, read-only reads every chat, Supervised also starts chats,
and full access also writes in the person's; a full-access link can pair more devices too. So:

- **Codes hold less.** Every code OpenBots hands out leaves out `source-control:write`
  (`remote/deviceSessions.mjs` `BROWSER_SERVER_SCOPES`; a phone's holds two scopes). The server wants
  that scope for full access, so it refuses such a link or agent and leaves the code unused. A code a
  browser paired before this makes on the server directly can still hold it.
- **The rest is ended.** Before each server start, in the server's database; while it runs, as each
  sign-in appears on the server's live list (about 30 ms). A session a link's code made can make codes
  under any label, and the server doesn't keep who made one, so whatever was made while such a session
  was signed in goes too, a browser paired in those moments included. The log says each one
  (`sign-ins: …`). The watch has a session of its own (`openbots-sign-ins`, `access:read` and
  `access:write`), so the other workers' can't end sign-ins.
- **It is not a guarantee.** A sign-in is known by the subject the server gives it (`mcp-client`), which
  follows from the route the code was spent on. A program with a pairing code can spend it as a browser
  does, and is one from then on: a pairing code is the key. What a link did in the moment before it was
  ended stays done. The remote-access gate forwards none of these routes (`gate.mjs`), so a link needs
  this computer or a forwarded port.
- **A Bot is never touched.** Its server tools use a credential the server keeps in memory
  (`McpSessionRegistry.ts`), which is no session and is in neither list. The launcher's own sessions
  have subjects only the server's command line sets.

`node scripts/qa/sign-ins-e2e.ts` shows all of it on a real server.

**Bots get none of T3's browser tools:** every `preview_*`/`t3_preview_*` tool is denied (`T3_BROWSER_TOOLS`) and the launcher sets
T3's `enableAgentBrowserAccess: false`, because an agent tab opens in the user's persistent T3
browser profile (their sign-ins) and reaches every loopback port (FOUNDATION.md §11e;
`GET /v1/bots-provider` `agentBrowser.allowed: false`). A Bot's own browser is the Computer
(`src/computer/`, docs/hld/computer-use.md). And
`npm test` fails when a T3 bump adds or drops one (`test/t3Tools.test.mjs`): classify it there (deny unless a
Bot needs it; a tool whose arguments T3's server resolves as host paths, like `preview_act` (its
`upload` action), stays denied unless a guard group checks those paths, as `pages.mjs` does for
`html_render` and `html_preview`: T3 reads them outside the sandbox and every read deny). The settings' `env` turns background tasks, workflows and background MCP tasks off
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
`signInProblem`, `signInName`, feed option `signInTo`; QA-2 B4). Every failure card asks for ONE thing,
the error row's `action` (bot-kit chat `failureAction`, an ordered table: a model this account can't
use, a usage or plan limit, a sign-in (a 401/403, ACP's `auth_required` -32000, the words), the
connection (T3's `transport_error`, the network's words), else Try again where `retryCanHelp`), in one
sentence of ours (`failureWords`; a limit says when it resets) with the provider's words under
Details. bot-web's `FailureCard` gives it one primary button: Sign in (Settings › Usage & providers,
`#providers`, with Try again as a quiet second), the model switch, See usage (`#plan-usage`) or Try
again; the card carries `data-action`. `/fail auth|model|usage|network` on the fake agent produces each. T3's own text generation (thread titles, title regeneration, git texts)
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

**A Codex too old for Codex Bots** (`control/codexFloor.mjs`): an older Codex than the server's
own refuses codex-bots' `config.toml` ("unknown configuration field"), so every turn fails. Each
ensure reads the native binary's `--version` (`codexVerify.mjs installedCodexVersion`) and records
it with the binary's identity; `GET /v1/codex-bots` reports `tooOld: { version, floor }` while
that same binary is installed (bot-kit readiness: the **Codex Bots setup** check is an error and
`codexRunBlocker` stops their sessions with it), `openbots status` lists it under "needs you"
(`statusBlockers.mjs`, id `codex`), and `openbots setup` says it in place of "and Codex".

**The Codex Bots instance** (docs/hld/codex-bots.md, FOUNDATION.md §11i): T3 instance `codex-bots`
(driver `codex`, `homePath` = `<state>/codex-bots`, so `CODEX_HOME` is never `~/.codex`; no
`shadowHomePath`, no `binaryPath`, launch args `CODEX_LAUNCH_ARGS`: our permission profile by name (without it in `config.toml` no session starts), `--strict-config`, prompt logging
off, every OTel exporter `"none"` and `approvals_reviewer="user"`, pinned above config.toml; the managed env
`PATH`, the `$OPEN_BOTS_PROVIDER_ENV` variables, and `TMPDIR=<state>/codex-bots-tmp`, so
Codex's own and an approved command's temp files never go to `/tmp`; the profile also denies the
user's Claude temp dirs and `<state>/bot-tmp` when they exist, FOUNDATION.md §11j).
Set up runs `POST /v1/codex-bots/ensure` first, then `t3.bots.ensureCodexProviderInstance`, then a
provider refresh (`lib/codexBots.ts` `setUpCodexBots`); never register it before the config exists.
The launcher does the same by itself once `codex` is found (below), so Set up is only a repair.
Codex Bots sign in with the person's own Codex login (the owner's call, 2026-12-27;
`control/codexSignIn.mjs`): Codex has no setting that moves only its login, so
`<state>/codex-bots/auth.json` is a symbolic link to theirs (`paths.codexSignInDir`: `$CODEX_HOME`,
kept in service.env, else `~/.codex`). A refresh is written through it: 0.166.0 rewrites the target
in place, 0.180.0 replaces the target, and the link stays (measured; the offline suite's l1). A copy,
or a hard link on 0.180.0, would split one ChatGPT login in two: its refresh tokens work once. Each
ensure makes the link, after `config.toml`, only while the profile denies the whole folder the file is
really in: a deny on the file alone lets a command already running read the file Codex replaces it
with (r3-swap-control). The deny on `~/.codex` is dropped when the running Codex is installed inside
it (Codex's own `install.sh` does: `$CODEX_HOME/packages/standalone`), so nothing is shared then
(`signInUnshareable`), and each other entry of that folder is denied by itself instead. A file there (the Bots' own login) or somebody
else's link is never replaced. The link goes when the person signs out; the pickup looks every 30 s.
`codex login` and `codex logout` with the Bots' `CODEX_HOME` revoke the login the link names, so
`loginCommand` is the person's own while it is shared (`sharedSignIn`). OpenBots only stats the file.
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
OpenBots: T3's own web UI can answer them directly, past the gate (only the user, with their
pairing). The approval check is bound to the asking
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
Saved approval rules ("Always allow", docs/hld/saved-rules.md §16) keep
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

## Picked up while running

`control/providerPickup.mjs`: OpenBots installs Claude Code only when the owner asks (Connect
Claude, into `<state>/cli/bin`, control-api.md) and never installs Codex. Every 30 seconds, and at
once after such an install or sign-in, the control API looks for both the way the Bots' PATH does
(the launcher's PATH, then `CLI_INSTALL_DIRS`, then `<state>/cli/bin`: `cliInstallDirs()`, set
from the state root by `useOwnedStateRoot`), and compares each binary's path, real path, size and mtime with the last look.
T3 re-probes a provider by itself (every 5 minutes while a client watches, and on
`server.refreshProviders`), but it runs the CLI from the instance's own `PATH`, which the launcher
built before the install, so a CLI installed later would stay "not found". On a change the
launcher, in this order:

1. ensures the claude-bots settings (`ensure()`: their write denies name the new dir) or the
   codex-bots `config.toml` (`ensureCodexBotsConfig`), before any session can run from there;
2. upserts each Bots instance whose managed environment T3's settings.json doesn't hold
   (`pickupUpserts`, pure: an existing entry keeps its on/off and the owner's own variables), and
   registers claude-bots or codex-bots once its CLI is found and T3 has no entry (off on a dev
   launcher without `--with-claude`/`--with-codex`);
3. asks T3 to probe the instances whose CLI changed.

The same look asks which bwrap Claude Code would run on the Bots' PATH (sandbox.md "Which bwrap
Claude Code runs"): when that became one OpenBots does not take, step 1 runs (the settings then
deny the shell) before step 2; when it stopped being one, the ensure that gives the shell back runs
only after step 2 went through.

T3 ends every turn of an instance it rewrites ("The provider event stream closed unexpectedly",
even for an unchanged entry). So step 2 holds ONE kind of update while that instance is busy (the
launcher's live view of the server, the rules answerer's shell, shows a chat on it with a run or
background work: `instanceBusy`): one that only adds the owner's own provider variables (a name
`isProviderEnvName` accepts that the owner's Claude Code settings carry on this look) and at most
appends folders to the END of PATH (the old PATH an exact prefix of the new one: the server runs the
Bots' `claude` by its bare name on this PATH, so a folder in front could run another one). It is
written at the first look after the instance is quiet, planned again from what is wanted then (the
newest, once), or after `PICKUP_HOLD_MAX_MS` (10 minutes) whatever still runs. The first
registration and a look while the launcher can't see the server are never held.

The instance has two other writers, Set up in the web app and `openbots setup`, and the rule stays in
the launcher: both ask for the ensure first, whose answer says `instanceWaits` when a look now would
hold the update (`waits(id)`, false when no look will come). Then they leave the environment to the
launcher (`botsInstanceUpsert`, `codexInstanceUpsert`: `waits`); an instance that is off, missing or
otherwise not the managed one is written at once.

The two safety changes a refused bubblewrap makes (sandbox.md) never wait. The Bots' shell is shut in
their settings file, before any instance is written. Codex's stop is a PATH of its own folder alone,
a change and not an addition, so the look writes it whatever runs, and `waits("codex-bots")` is false
while Codex must be stopped. Coming out of the stop, that PATH only grows at its end; it isn't held
either, because no Codex can be running on the stop's folder.

Everything else is written at once and STILL ENDS a reply under way (its card reads "Something went
wrong · It stopped before it finished. Trying again usually works.", with Try again): any variable
removed, any value changed (a rotated or revoked token), any variable the launcher adds itself (a
new guard, even one with a provider's name such as `CLAUDE_CODE_USE_BEDROCK=0`), and any PATH
change that is not an append (a folder in front, in between, taken off, or the folders reordered).
A new turn never runs on an old value the Bots must no longer have, nor without a guard.

T3 is written only through its RPC, with a 10-minute `openbots-providers` session
(`PICKUP_SESSION`: `orchestration:read`, `orchestration:operate`, `providers:manage`) minted by the
pinned CLI while this install's server holds the port (serverGuard.mjs), and revoked after. An
unreadable settings.json skips the look; a failed one is tried again on the next.


## The owner's provider variables and the credential scrub

The Bots reach Claude the way the owner's Claude Code does. Besides the login store
(`CLAUDE_SECURESTORAGE_CONFIG_DIR`), the launcher reads the `env` block of the owner's Claude Code
settings (`$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`), provider names only
(`sandbox.mjs isProviderEnvName`: the `CLAUDE_CODE_USE_*` switches, `AWS_*`, `ANTHROPIC_*`, the
Vertex names), at every start (`t3Settings.mjs launcherT3Settings`) and every provider look
(`pickupUpserts`). They go on the claude-bots instance only (`botsLauncherEnvironment`), the
credentials among them marked sensitive; the control API's `providerEnvironment` never carries
them, so no browser sees them. A name the settings drop is removed from the instance. Nothing is
copied into `service.env` or the desktop app's files, so a rotated token is the one the next
session gets. They win over the shell's, as in Claude Code.

On macOS the instance also sets `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`. Measured against Claude
Code 2.1.325 with a stub Messages API, a scratch `HOME` and fake values:

- Bash and hooks start without `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and
  `AWS_BEARER_TOKEN_BEDROCK` (the binary's list also has `ANTHROPIC_CUSTOM_HEADERS`, the Foundry
  keys, `ANTHROPIC_AWS_API_KEY` and the OAuth tokens); without the flag both see all three.
- The model calls still send them: `x-api-key` and `Authorization: Bearer` on the Messages API,
  and `Authorization: Bearer <AWS_BEARER_TOKEN_BEDROCK>` on Bedrock's `invoke`.
- It forces the permission mode to `default` (a stderr warning for `acceptEdits` or
  `--dangerously-skip-permissions`). Bot threads run Supervised, which is `default` already.
  Not measured: whether a session's later `setMode acceptEdits` (an edit grant) still takes.
- Claude ignores the flag turned on from a settings file (read in the binary, not measured): it has to be in the process environment.
- On Linux it also turns on Claude's own subprocess sandbox, not yet tried beside the Bots'
  bubblewrap, so Linux doesn't set it yet.

Off macOS, where the scrub isn't set, settings that carry a credential give the Bots nothing at
all (`ownerProviderEnvironment`): a Bot's shell would see the credential, and a provider switch
without its key would break the Bots. There a key reaches the Bots only through setup's own
question (`service.env`). A custom-headers value counts as a credential; an address with a user
name or password in it is never carried. A settings file that is there but can't be read is not
"nothing set": that look changes nothing. Only names the launcher wrote from the owner's settings
(`<control>/owner-provider-env.json`) are ever taken off the instance again; a provider-named
variable the owner set on the instance themselves stays.
