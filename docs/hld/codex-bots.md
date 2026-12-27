# Codex Bots: the hardened `codex-bots` instance (design)

> **2026-11-09:** Built (FOUNDATION §11i, `apps/openbots/src/control/codexBotsConfig.mjs`;
> reviewed in `design-review/codex-bots-r2.md`). §2's "Auth" row no longer holds for `claude-bots`:
> the Claude Bots keep their own config dir but sign in with the owner's Claude Code login. Codex
> Bots still sign in once on their own `CODEX_HOME` (`docs/guide/codex-bots.md`).

Status: **design, for Fable review.** No feature code. Author: design agent, 2026-10-15.
Plan item: PLAN.md "MVP: real Claude and Codex calls", item 2. Order after this doc: Fable review, build,
security review, then QA with real Codex.

Versions this design was measured against:

| Piece | Version | Where |
|---|---|---|
| T3 (server and vendored client) | `v0.0.46-nightly.20261012.3021`, commit `7b6d907` | `t3-pin.json` |
| T3's vendored app-server protocol | generated from `openai/codex` `687a119` | `vendor/t3code/packages/effect-codex-app-server/src/_generated/meta.gen.ts:2` |
| Codex CLI on this host | `codex-cli 0.162.1` | the native binary, run through a vendor wrapper `codex` on PATH (below) |
| Codex config schema and docs | tag `rust-v0.162.1` | `codex-rs/core/config.schema.json`, developers.openai.com/codex `*.md` |
| Host | Amazon Linux 2, kernel 5.10.269, unprivileged user namespaces on | |

All file:line citations into T3 are relative to `vendor/t3code/`. Evidence from experiments is in
`~/opne-bots-dev/scratch/codex-research/` (`logs/`, the driver and stubs in `bin/`); §11 lists each
experiment. **No real model call was made**: every Codex turn ran against a loopback stub of the
Responses API, and the ChatGPT-mode runs ran inside `unshare -Urn` (a network namespace with only
loopback). `~/.codex` was read (non-secret config only) and never written: its `config.toml`
checksum is unchanged, and it holds no `auth.json` on this host.

---

## 1. Summary

1. **Instance:** T3 provider instance `codex-bots`, driver `codex`, `homePath = <state>/codex-bots`
   (T3 exports it as `CODEX_HOME`), launch args `--strict-config`, and the launcher's built PATH.
   Never `~/.codex`, never `shadowHomePath`.
2. **Approvals:** Bot threads stay Supervised. T3 then sends Codex `approvalPolicy: "untrusted"`,
   `sandboxPolicy: readOnly`, `approvalsReviewer: "user"` on every turn, so **every command and every
   file change asks** (measured). "Allow once" = `accept`, "Allow this session" = `acceptForSession`
   (Codex caches exactly that command line, measured), never any persistent allow.
3. **The one new gate:** a command the user approves runs in the sandbox, *unless the model asked to
   leave it* (`sandbox_permissions: "require_escalated"`). Then it runs outside the sandbox (broad
   writes, so it could plant `.codex/`; the build measured that the read denies and the network cut
   still hold, §12), and the approval request looks identical (measured). The launcher reads the call from Codex's
   rollout file and bot-web and the adapter refuse to approve escalations: **Deny only**.
4. **Sandbox:** Codex's own bubblewrap sandbox, verified on this 5.10 kernel. No network for shell
   commands (loopback and Unix sockets refused, measured), web search off.
5. **Reads:** a Codex permission profile `openbots` read-denies the same host secrets as claude-bots,
   plus `~/.codex`, `CODEX_HOME` and the launcher's state (measured: "Permission denied", including
   `view_image` and `apply_patch`). Gap: T3's per-turn `sandboxPolicy` stops us from denying reads
   by default (allowlisting), which Codex otherwise supports (measured).
6. **ChatGPT apps and connectors (GHSA-gqqj-85qm-8qhf) are off**: `features.apps`, `plugins`,
   `remote_plugin` and the rest. Proven offline with a synthetic ChatGPT login: with the defaults Codex
   calls `/backend-api/ps/mcp` (the apps MCP) and the plugin catalogs; with our config it calls neither.
7. **Instructions:** only the Bot folder's `AGENTS.md` (persona, Soul and Identity inline) and an
   empty `CODEX_HOME/AGENTS.md`. No ancestor files (`project_root_markers = []`), no host or planted
   skills (`skills.include_instructions = false`), and the T3 tools that claude-bots denies are
   removed with `disabled_tools` (measured).
8. **Bot folder config:** Codex auto-trusts the cwd and would load a planted `.codex/` (measured).
   Codex itself makes `.codex/` and `.agents/` unwritable by the sandbox and by approved patches
   (measured). OpenBots refuses approved patches to persona files and reports any `.codex/`.
9. **Auth:** where a wrapper seeds a Bedrock provider with a credential-export command, nothing to do
   and no credential is copied (`account/read` = `amazonBedrock`, measured). Otherwise the person's own
   Codex login is shared through a link, or the user runs `CODEX_HOME=<state>/codex-bots codex login` once (§6.9).
10. **Connectors: none for Codex Bots in the MVP** (§6.8). The escalation gate lives in OpenBots, not
    in Codex, so another T3 client could approve an escalation that reads the Executor key.
    `botProviderRefusal` is lifted for `codex-bots` in the adapter and the launcher together (§8).

---

## 2. Parity table

| Concern | `claude-bots` today | `codex-bots` (this design) | Parity |
|---|---|---|---|
| Own config home | `CLAUDE_CONFIG_DIR=<state>/claude-bots` | `CODEX_HOME=<state>/codex-bots` (T3 `homePath`) | yes |
| Runtime mode | Supervised (`approval-required`) | Supervised: Codex `untrusted` + `readOnly` + reviewer `user`, sent per turn by T3 | yes |
| Shell commands | every Bash asks (`autoAllowBashIfSandboxed: false`) | every command asks (measured, even `ls`) | yes |
| File edits | Edit/Write ask | every `apply_patch` asks (`fileChange` approval) | yes |
| Reads | `Read` tool free inside the folder; sandboxed Bash after a card | no read tool: `cat` is a command and asks | stricter (more cards) |
| Approved command runs | in the sandbox, always (`allowUnsandboxedCommands: false`, enforced by Claude) | in the sandbox, **unless escalated**; escalations refused by OpenBots' gate (§6.2) | **weaker: enforced by OpenBots, not the agent** |
| Persistent allows | never (`acceptAlways` refused) | never: no execpolicy or network amendments, no MCP `persist: "always"` | yes |
| "Allow this session" | allowlisted kinds (`policy.ts` `sessionAllowRefusal`) | exact command line (measured), file changes to non-protected paths; never escalations, MCP or permissions | yes |
| Bypass/auto modes | `disableBypassPermissionsMode`, `disableAutoMode` | Bots never send `full-access`/`auto`; `approvals_reviewer = "user"`; `guardian_approval` off | yes (by the app) |
| Sandbox | bubblewrap via Claude, required (`failIfUnavailable`) | bubblewrap via Codex (the first on its PATH, `tools/bin/bwrap`; one older than 0.12.0, Codex's bundled one included, stops Codex Bots: docs/dev/sandbox.md), required, no opt-out | yes, no opt-out |
| Shell network | through Claude's proxy, per-host prompt; loopback denied | none: network namespace, Unix sockets refused by seccomp (measured) | stricter |
| Web fetch/search | WebFetch on prompt, loopback denied | `web_search = "disabled"`; no fetch tool | stricter |
| Host secrets read-deny | `hostSecretDirs`/`Files` in `Read` rules + sandbox `denyRead` | same list plus `~/.codex`, `CODEX_HOME`, as profile `deny` entries (measured) | yes, plus |
| Read deny-by-default | no | no (T3's per-turn `sandboxPolicy` disables it; works without it, measured) | same; upstream ask |
| Persona files write-protected | `Edit` denies + sandbox `denyWrite` (globs ignored on Linux) | read-only sandbox; profile `:workspace_roots` entries; OpenBots refuses approved patches to them | yes |
| Harness dirs | `.claude/**`, `.openbots/**` denied | Codex protects `.codex/`, `.agents/`, `.git/` in every writable root (measured); `.openbots/**` via the patch gate | yes |
| Host instructions | `claudeMdExcludes` | `project_root_markers = []`; no fallback names; `~/AGENTS.md` never loads (measured) | yes |
| Skills | Skill tool denied (§11c) | `skills.include_instructions = false`, bundled off, host and planted skills off by path | yes |
| Hooks, plugins | no plugins; skill hooks gone with the Skill deny | `features.hooks`, `plugins`, `remote_plugin` off | yes |
| Self-scheduling, cross-session | Cron, ScheduleWakeup, SendMessage, … denied | `goals`, `multi_agent`, `memories`, `in_app_local_automation` off; T3 cross-thread tools disabled | yes |
| MCP allowlist | `allowedMcpServers` + name denies + transcript audit | only `t3-code` (T3 per thread); no MCP in `CODEX_HOME` except opt-ins; apps/plugins off; `.codex/` protected | yes, different mechanism |
| T3 tool denies/asks | `permissions.deny`/`ask` on `mcp__t3-code__*` | `[mcp_servers.t3-code] disabled_tools` / `tools.<t>.approval_mode` merged with T3's entry (measured) | yes |
| ChatGPT apps (GHSA) | n/a | `features.apps = false` and friends (measured offline) | closed |
| Connectors (Executor) | per-Bot grants, audit-before-act | **none in MVP** (§6.8) | no |
| Env for commands | sandboxed Bash inherits Claude's env | a wrapper may force `inherit = "all"`; filters + default excludes + `ZDOTDIR` (measured) | yes |
| Built PATH (planted `git`) | `botsPath` | same `botsPath`, with `codex` | yes |
| Auth | own login, API key or inherited Bedrock | own login, API key, or Bedrock (directly or through a wrapper) | yes |
| Plan meter | Claude windows | ChatGPT 5h/weekly windows; Bedrock/API key "not reported" | yes |
| Offline proof | `verify:bots-offline` | `verify:codex-bots-offline`, loopback-only netns (§9) | yes |

---

## 3. How T3 drives Codex (evidence)

**Launch.** One `codex app-server` process per provider instance, shared by its threads,
JSON-RPC over stdio (`apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts:1512-1527`). The
argv is `[binaryPath || "codex", "app-server", ...tokenize(launchArgs)]`; the env var
`T3CODE_CODEX_LAUNCH_ARGS` *replaces* `launchArgs` (`apps/server/src/provider/codexLaunchArgs.ts:5-15`).
The env is the T3 server's whole env, plus the instance's `environment`
(`packages/provider-core/src/server/instanceEnvironment.ts:7-25`), plus
`CODEX_HOME = homePath` when set (`CodexAdapterV2.ts:1516-1519`; no scrubbing,
`apps/server/src/provider/CodexProvider.ts:419-424`). Empty `homePath` and `shadowHomePath` mean
the shared home is `~/.codex` (`apps/server/src/provider/Drivers/CodexHomeLayout.ts:37-66`), and
`shadowHomePath` symlinks everything but `auth.json` to the shared home (`:18-35`, `:320-415`).
On Linux the process runs in a `systemd-run --user --scope` unit (`apps/server/src/process/agentScope.ts:294-311`).

**Instance schema.** `CodexSettings`: `enabled`, `binaryPath` (default `codex`), `homePath`,
`shadowHomePath`, `launchArgs`, `customModels` (`packages/contracts/src/settings.ts:612-667`), in the
generic `ProviderInstanceConfig` envelope with `environment` (`packages/contracts/src/providerInstance.ts:104-131`).

**Modes, per turn.** `codexRuntimeModeTurnDefaults` (`CodexAdapterV2.ts:664-703`):

| T3 mode | `approvalPolicy` | `approvalsReviewer` | `sandboxPolicy` |
|---|---|---|---|
| `approval-required` (Supervised, every Bot) | `untrusted` | `user` | `{type: "readOnly"}` |
| `auto-accept-edits` | `on-request` | `user` | `{type: "workspaceWrite"}` |
| `auto` | `on-request` | `auto_review` | `{type: "workspaceWrite"}` |
| `full-access` | `never` | `user` | `{type: "dangerFullAccess"}` |

They are sent on every `turn/start` (`buildCodexTurnStartParams`, `:705-797`), with no network flag or
extra roots. Nothing is set on `thread/start`. `thread/start`, `thread/resume` and `thread/fork` send
`config: {"tools.update_plan.enabled": true, mcp_servers: {"t3-code": {url, http_headers: {Authorization}}}}`
(`codexThreadRuntimeParams`, `:1296-1332`): Codex layers it above `config.toml`.

**Approvals.** `item/commandExecution/requestApproval` (`:5052-5113`) and
`item/fileChange/requestApproval` (`:5115-5173`) become runtime requests of kind `command` and
`file-change` with `nativeRequestRef.nativeId = approvalId ?? itemId` (`:4013-4080`). T3 passes the
decision through and maps `acceptAlways` to `acceptForSession`. The legacy `execCommandApproval`
and `applyPatchApproval` map `accept` to `approved` and both session values to `approved_for_session`
(`:542-556`). `item/permissions/requestApproval` grants `scope: "turn"` for `accept` and
`"session"` for `acceptForSession` (`:570-582`). `mcpServer/elicitation/request` (`:5237`) gets
Cancel, Decline, Approve, and the persist options only when the server offers them
(`apps/server/src/provider/CodexMcpElicitation.ts:109-222`). **T3 never sends an execpolicy or
network amendment** (no reference outside `_generated`).

**cwd and instructions.** cwd = the project root (`RuntimePolicy.ts:103-127`), on `thread/start` and
every `turn/start`. T3 adds its collaboration-mode developer instructions and `additionalContext`
(runtime info, T3 tools) when `t3-code` is attached (`apps/server/src/provider/CodexDeveloperInstructions.ts:41-225`).
It sends no `baseInstructions`/`developerInstructions` and relies on Codex's own AGENTS.md loading.

**Auth and usage.** Auth = `account/read` (`CodexProvider.ts:513-556`, `:624-656`): an account means
authenticated; `amazonBedrock` shows "Amazon Bedrock", `apiKey` "OpenAI API Key", ChatGPT a plan
label. Plan windows from `account/rateLimits/read` and `account/rateLimits/updated`
(`apps/server/src/provider/codexUsageLimits.ts:65-80`, `CodexAdapterV2.ts:4300-4329`), per-turn tokens
from `thread/tokenUsage/updated` (`:4331-4370`), history from `<home>/sessions/**.jsonl`
(`apps/server/src/provider/Drivers/codexUsage.ts:89-261`).

**Lifecycle.** The app-server is released after 30 idle minutes; threads resume with
`thread/resume` from `CODEX_HOME/sessions` (`CodexAdapterV2.ts:6497-6537`). Switching a thread to an
instance of another driver is `create_with_handoff`
(`apps/server/src/orchestration-v2/ProviderSessionTransitionPolicy.ts`): the new provider thread
gets a rendered, token-capped history, with no model call
(`apps/server/src/orchestration-v2/ContextHandoffService.ts:424-475`).

**Text generation.** Titles and git texts run `codex exec --ephemeral --skip-git-repo-check -s read-only …`
(`apps/server/src/textGeneration/CodexTextGeneration.ts:195-208`) on
`textGenerationModelSelection`, which defaults to the instance `codex`
(`packages/contracts/src/settings.ts:1259-1268`), not `codex-bots`. See R6.

---

## 4. What Codex 0.162.1 does here (evidence)

Each line is an experiment in §11, unless it cites a doc.

- **Approval policies:** `on-request`, `never`, `granular {sandbox_approval, rules, mcp_elicitations,
  request_permissions, skill_approval}`. `untrusted` is "unsupported" in `config.toml`
  (config-reference) but still in the v2 protocol, and Codex accepts it on `turn/start` (E5). Under it
  every command asks, `cat` included. The decisions offered are `accept`,
  `acceptWithExecpolicyAmendment` and `cancel`; `decline` is accepted too (E5, E6).
- **Escalation:** the model can set `sandbox_permissions: "require_escalated"` on `exec_command`
  (with an optional `justification` and `prefix_rule`). The approval request has the same fields as a
  sandboxed one: `reason` is present only with a justification, and the amendment is the argv (E8).
  Once accepted it runs **outside the sandbox** (it wrote outside the workspace, E6, E8, E14). The
  build measured what it keeps (§12, verify e1): the profile's read denies still apply and it still
  has no network; what it gains is writes anywhere the user can write. The
  call, with `sandbox_permissions`, is already in `CODEX_HOME/sessions/…/rollout-*.jsonl` when the
  request arrives (E9). No retry-unsandboxed prompt followed a sandbox failure (one request per item, E9).
  Execpolicy rules cannot forbid escalation wholesale (no wildcard first token; docs `rules.md`).
- **Sandbox:** Linux uses bubblewrap: `--ro-bind / /`, writable roots bound, `.git`/`.agents`/`.codex`
  re-bound read-only (also when missing), user and PID namespaces, `--unshare-net` when network is
  off, seccomp, `PR_SET_NO_NEW_PRIVS` (`codex-rs/linux-sandbox/README.md`). It takes the first
  `bwrap` on PATH outside the cwd, else its bundled `codex-resources/bwrap`. Works on this kernel,
  including nested inside `unshare -Urn` (E2, E19).
- **Network:** off for `readOnly` and `workspaceWrite` unless enabled. A sandboxed `curl` to a loopback
  listener fails even after approval (E8, E14); a Unix-socket connect fails with `EPERM` (E14).
- **Read denies:** permission profiles (`default_permissions`, `[permissions.<name>]`, beta) take
  `read`/`write`/`deny` per path, `:root`, `:minimal`, `:workspace_roots`. Measured:
  - exact-path denies bind under T3's Supervised turn (E6, E14), for `cat`, for `view_image` and for
    `apply_patch`'s read of the file to update (E13);
  - a deny on a path that does not exist is harmless (E12);
  - a deny written through a **symlinked spelling** (`/home/u/.ssh`, where `/home/u` is a
    symlink) makes bwrap fail to start **every** command (fails closed). The resolved spelling covers
    both (E2);
  - with a per-turn legacy `sandboxPolicy` (what T3 sends), only the profile's `deny` entries carry
    over. `":root" = "deny"` plus `read` re-openings works without it (E11, control) and makes every
    command fail with it (E11).
- **Writes:** in `readOnly` every shell write fails. An approved `apply_patch` applies inside a
  workspace-write sandbox: it writes in the cwd, refuses `.codex/` and `.agents/` ("Failed to create
  parent directories", E10) and refuses outside paths ("Failed to write file", E13), but **ignores the
  profile's `:workspace_roots` read carve-outs** (it rewrote a read-only `AGENTS.md`, E6).
- **Env:** `shell_environment_policy` (`inherit`, `ignore_default_excludes`, `filters`, `set`).
  Default excludes drop names containing KEY, SECRET or TOKEN; `filters` drop more (E15). Exports in
  `~/.zshenv` reach every `zsh -c` regardless; `set.ZDOTDIR = <empty dir>` stops that (E16).
- **MCP:** `[mcp_servers.<id>]` with `enabled_tools`, `disabled_tools`, `default_tools_approval_mode`,
  `tools.<t>.approval_mode` (`auto|prompt|writes|approve`). A `CODEX_HOME` table for `t3-code` merges
  with T3's per-thread `url`/headers: disabled tools disappear, `prompt` arrives as
  `mcpServer/elicitation/request` (`_meta.codex_approval_kind: "mcp_tool_call"`, no persist option),
  a decline never reaches the server, `approve` runs (E17). A table without a transport is "invalid
  transport" when T3 attaches none: Codex then logs "Invalid configuration; using defaults" at start
  and `thread/start` fails (E17).
- **Apps and connectors:** `features.apps` (stable, on), `[apps._default] enabled`,
  `include_apps_instructions`, plus `plugins`, `remote_plugin`, `tool_suggest`,
  `skill_mcp_dependency_install`. With a synthetic ChatGPT login and defaults, Codex fetches the
  plugin catalogs and POSTs `/backend-api/ps/mcp`, the apps MCP behind `mcp__codex_apps__*`; with them
  off it does neither (E18). The advisory's tools were `mcp__codex_apps__gmail_*`, with cached state
  in `codex-home/plugins/cache/openai-curated/` (GitHub advisory API).
- **Profiles and project config:** precedence is CLI/`-c` and per-thread `config`, then project
  `.codex/config.toml` (trusted projects only), then `$CODEX_HOME/<name>.config.toml` (`--profile`),
  then `$CODEX_HOME/config.toml`, then `/etc/codex/config.toml` (config-basic). Requirements
  (`/etc/codex/requirements.toml`, cloud, MDM) need root or an org (managed-configuration).
- **Trust:** at `thread/start` (and `exec`) Codex writes `[projects."<cwd>"] trust_level = "trusted"`
  into `CODEX_HOME/config.toml` when the cwd has no entry (E4, E5). A trusted cwd loads its
  `.codex/config.toml` (E5: the planted marker appeared). An `untrusted` entry skips the project layer
  **and the folder's `AGENTS.md`** (E4).
- **AGENTS.md:** `CODEX_HOME/AGENTS.md` (or `.override`), then the project root down to the cwd, one
  file per folder, 32 KiB in total (agents-md guide). With no project root only the cwd counts. A
  `.git` in an ancestor makes it the root and its `AGENTS.md` loads (E20); `project_root_markers = []`
  stops that (E20). Codex 0.166 probes each ancestor's `.git` in a sandboxed helper process of its
  own and takes a failed probe as "no `.git`", silently, so without the key a loaded runner now and
  then finds no root (the suite's root control runs up to 8 sessions for that). `~/AGENTS.md` never
  loads (E3). Nested `notes/AGENTS.md` never loads, even after
  the Bot works under `notes/` (E21).
- **Skills:** repo `.agents/skills` from cwd up to the root, user `$HOME/.agents/skills` (3 host skills
  here), admin `/etc/codex/skills`, bundled. Host and Bot-folder skills load by default (E3); per-path
  `[[skills.config]] enabled = false` hides them (E21); `skills.include_instructions = false` and
  `skills.bundled.enabled = false` remove the whole block (E21). Nested `notes/.agents/skills` never
  loads (E21). A Codex skill grants no permission; it is text the model reads with a command (a card).
- **Hooks, plugins, self-scheduling:** `features.hooks` (on by default; trust by hash), `plugins`,
  `remote_plugin`, `goals` ("persisted goals and automatic continuation", on), `multi_agent` (on),
  `memories` (off by default but on in the user's config; background model calls),
  `in_app_local_automation`, `realtime_conversation`, `image_generation`, `notify`.
- **Strictness:** unknown keys are ignored silently; `codex app-server --strict-config` exits on them
  (E22).
- **Vendor wrappers.** Some installs put a company's own `codex` launcher on PATH (T3 runs it as
  `codex`) that seeds MCP servers, rules, model routing and telemetry before running the native
  binary. The one measured here, on a new home, writes a Bedrock `model_provider` with a
  `credential_export` command, `forced_login_method = "api"`,
  `chatgpt_base_url = "http://127.0.0.1:9"`, OpenTelemetry with `log_user_prompt = true`,
  **`approvals_reviewer = "auto_review"`**, and **`shell_environment_policy.inherit = "all"`, which it
  re-forces on every run**. It keeps our other keys, `approvals_reviewer = "user"` and `filters`
  included (E1). It seeds its own MCP server unless an env switch is set or an entry of that name
  exists, and it needs no login (credentials are managed). The design assumes any wrapper may do
  the same, and pins or re-asserts each of these.

---

## 5. The instance

### 5.1 T3 provider instance

```jsonc
"codex-bots": {
  "driver": "codex",
  "displayName": "Bots (Codex)",
  "enabled": true,
  "environment": [
    { "name": "PATH", "value": "<botsPath(…, { binary: 'codex' })>", "sensitive": false }
    // plus each NAME=value of $OPEN_BOTS_PROVIDER_ENV (e.g. a wrapper's own switches)
  ],
  "config": {
    "homePath": "<state>/codex-bots",
    "launchArgs": "--strict-config"
  }
}
```

- `homePath` is required and must be the launcher's `codexBotsDir` (resolved); `shadowHomePath` and
  `binaryPath` must be absent. With either `home` field wrong the shared home is `~/.codex`, so the
  adapter's `hasCodexBotsInstance` and the launcher refuse the instance (§8).
- `binaryPath` stays the default `codex`, resolved on the built PATH. Usually that is the npm or
  standalone Codex; on a wrapped host it is the wrapper, which may bring its own auth. Pointing T3 at
  the native binary is rejected for the same reasons as for Claude (FOUNDATION §11a): a wrapper's
  native path changes with its updates, and auth would be ours to write. When `codex` is a wrapper,
  the owner sets `OPEN_BOTS_CODEX_NATIVE` to the native binary's absolute path: the launcher then
  treats `codex` as a wrapper, pins the verified binary to that native file, and re-renders
  `config.toml` after its sandbox trial.
- Extra env for the instance (a wrapper's own switches, say) comes from `OPEN_BOTS_PROVIDER_ENV`
  (`NAME=value,…`), set on both Bots instances. OpenBots builds in no wrapper's switches.
- The PATH is the stop's folder (`control/codex-stop`, empty while all is well: docs/dev/sandbox.md),
  then `sandbox.mjs` `botsPath` with the `codex` binary: `tools/bin` first (OpenBots' bwrap, which
  Codex then uses instead of its bundled copy, a 0.11.2), root-owned system dirs, node's dir, the dir of
  `codex`. Whether Codex itself runs `git` (or anything else) outside the sandbox at session start is
  not measured; the built PATH keeps a planted program off it either way, and `verify` p1 checks it.
- `--strict-config` turns a Codex update that drops or renames one of our keys into a failed start
  instead of a silently weaker Bot. The launcher's `cleanEnv` drops `/^T3CODE_/` from the server env
  (`apps/openbots/src/env.mjs:16`), so `T3CODE_CODEX_LAUNCH_ARGS` cannot replace it.
- Bot threads are Supervised (`RUNTIME_MODES.supervised`), as today. The adapter refuses any other
  mode for a Bot thread on `codex-bots` too.

### 5.2 Generated `config.toml`

Written by the launcher (`apps/openbots/src/control/codexBotsConfig.mjs`, new) into
`<state>/codex-bots/config.toml`, 0600, by atomic rename, on every `ensure`. The merge works like the
bots `settings.json` (§11): required keys always win, keys it wrote last time are replaced, other keys
are kept and reported (`unmanagedConfigKeys`), and keys Codex or the wrapper add are expected
(`projects.*`, `model*`, `[otel]`, `[model_providers.*]`, `forced_login_method`,
`chatgpt_base_url`, `[feedback]`, `[analytics]`, `[tui]`, `[notice]`). This block was extracted
from this file and run as written, with only the placeholders resolved and the stub provider and two
test denies appended, under `--strict-config` and T3's Supervised turn parameters (E25).

```toml
# Managed by OpenBots (codex-bots). Required keys are rewritten on every ensure.
# docs/hld/codex-bots.md. Do not add MCP servers here: use PUT /v1/codex-bots/options.

approval_policy = "on-request"       # backstop: T3 sends "untrusted" on every Supervised turn
approvals_reviewer = "user"          # a wrapper may seed "auto_review" into a new home
default_permissions = "openbots"
web_search = "disabled"
check_for_update_on_startup = false
allow_login_shell = false
project_root_markers = []            # no ancestor AGENTS.md or .codex/, even under a .git
project_doc_fallback_filenames = []
include_apps_instructions = false
cli_auth_credentials_store = "file"  # a login lands in CODEX_HOME/auth.json, which is read-denied

[history]
persistence = "none"

[analytics]
enabled = false

[feedback]
enabled = false

[memories]
generate_memories = false
use_memories = false

[skills]
include_instructions = false

[skills.bundled]
enabled = false

[features]
apps = false                         # GHSA-gqqj-85qm-8qhf: the codex_apps MCP
plugins = false
remote_plugin = false
plugin_sharing = false
tool_suggest = false
skill_mcp_dependency_install = false
hooks = false
memories = false
multi_agent = false
multi_agent_v2 = false
goals = false
in_app_local_automation = false
browser_use = false
browser_use_external = false
browser_use_full_cdp_access = false
computer_use = false
in_app_browser = false
image_generation = false
realtime_conversation = false
workspace_dependencies = false
network_proxy = false
guardian_approval = false
shell_snapshot = false
daemon_auto_start = false

[apps._default]
enabled = false

[permissions.openbots]
description = "OpenBots Bot: host secrets unreadable, no network"
extends = ":workspace"

[permissions.openbots.filesystem]
# Every entry in its RESOLVED spelling only (a symlinked spelling stops the sandbox from starting).
# hostSecretDirs / hostSecretFiles (config.mjs) and $OPEN_BOTS_SECRET_DIRS, plus ~/.codex and the
# managed roots (here HOME is /home/u and the state root ~/opne-bots-dev):
"/home/u/.ssh" = "deny"
"/home/u/.aws" = "deny"
"/home/u/.claude" = "deny"
"/home/u/.codex" = "deny"
"/home/u/.config/gh" = "deny"
"/home/u/.docker" = "deny"
"/home/u/.kube" = "deny"
"/home/u/.gnupg" = "deny"
"/home/u/.t3/userdata" = "deny"
"/home/u/.netrc" = "deny"
"/home/u/.npmrc" = "deny"
"/home/u/.executor" = "deny"
"/home/u/opne-bots-dev/codex-bots" = "deny"      # CODEX_HOME: auth.json, every Bot's sessions
"/home/u/opne-bots-dev/claude-bots" = "deny"
"/home/u/opne-bots-dev/control" = "deny"
"/home/u/opne-bots-dev/executor" = "deny"
"/home/u/opne-bots-dev/connectors" = "deny"
"/home/u/opne-bots-dev/connectors-archive" = "deny"
"/home/u/opne-bots-dev/bots-state" = "deny"
"/home/u/opne-bots-dev/notifications" = "deny"
# … and the rest of managedRules' readDenied list (botsSettings.mjs managedRules):
#     T3 home secrets and statev2.sqlite*, launcher logs and runtime, the live installs.

[permissions.openbots.filesystem.":workspace_roots"]
"AGENTS.md" = "read"
"AGENTS.override.md" = "read"
"bot.json" = "read"
"CLAUDE.md" = "read"
"CLAUDE.local.md" = "read"
"SOUL.md" = "read"
"IDENTITY.md" = "read"
"BOOTSTRAP.md" = "read"
".mcp.json" = "read"
".openbots" = "read"
".claude" = "read"

[permissions.openbots.network]
enabled = false

[shell_environment_policy]
inherit = "all"                      # a wrapper may re-force "all"; filters do the work
ignore_default_excludes = false      # drop *KEY*, *SECRET*, *TOKEN*

[shell_environment_policy.filters]
"AWS_*" = "exclude"
"OPEN_BOTS_*" = "exclude"
"T3CODE_*" = "exclude"
"CODEX_*" = "exclude"
"CLAUDE_*" = "exclude"
"ANTHROPIC_*" = "exclude"
"OPENAI_*" = "exclude"
"SSH_*" = "exclude"
"DBUS_*" = "exclude"

[shell_environment_policy.set]
ZDOTDIR = "/home/u/opne-bots-dev/codex-bots-zdotdir"   # empty, 0555, launcher-owned

[mcp_servers.t3-code]
# T3 supplies url and Authorization per thread; this placeholder keeps the table valid without it.
url = "http://127.0.0.1:9/mcp"
startup_timeout_sec = 5
default_tools_approval_mode = "prompt"   # new T3 tools ask until listed
disabled_tools = [                        # = T3_DENIED_TOOLS (botsSettings.mjs:105)
  "t3_thread_send", "t3_thread_launch", "create_threads", "schedule_task",
  "update_scheduled_task", "delete_scheduled_task", "t3_thread_send_attachments",
  "t3_pending_request_respond", "t3_thread_configure", "delegate_task", "t3_thread_fork",
  "t3_worktree_handoff", "run_scheduled_task_now", "t3_environment_preferences_update",
  "device_list", "device_open", "device_close", "device_screenshot",
]
# Tools claude-bots leaves to T3's own auto-allow get "approve", by exact name, e.g.:
# [mcp_servers.t3-code.tools.t3_environment_read]
# approval_mode = "approve"
# T3_ASK_TOOLS (botsSettings.mjs:140) stay on the default "prompt".

[mcp_servers.<seeded-server>]       # one per $OPEN_BOTS_DENY_MCP name (a server a wrapper seeds unless an entry exists):
command = "/bin/false"              # a disabled placeholder keeps it from seeding a live one
enabled = false

[[skills.config]]                   # one per host skill found in ~/.agents/skills, re-scanned on ensure
path = "/home/u/.agents/skills/<name>/SKILL.md"
enabled = false

# [projects."<each Bot folder, resolved>"]
# trust_level = "trusted"           # written by the launcher (Codex would write it anyway, §6.6)
```

Not written: `model`, `model_provider`, `[model_providers.*]`, `forced_login_method`,
`chatgpt_base_url`, `[otel]`. They are the user's or the wrapper's (auth, §6.9). `notify` must be
absent: `ensure` drops it if present, since it runs a command on events.

`CODEX_HOME/AGENTS.md` is written empty (0400) so that nothing global is added to Bot sessions. The
launcher reports it if someone adds text.

---

## 6. Design

### 6.1 Approval mapping

What reaches bot-web as a T3 runtime request, and what each button sends:

| Codex request | T3 kind | Card | Allow once | Allow this session | Always |
|---|---|---|---|---|---|
| command, sandboxed (rollout: no `sandbox_permissions`, first request for the item) | `command` | command card | `accept` (runs in the read-only sandbox) | `acceptForSession` (Codex skips the card for **exactly that command line** for the session, E15) | never |
| command, **escalated** or unknown (rollout says `require_escalated`, no rollout line within 1 s, or a second request for the item) | `command` | "Outside the sandbox: OpenBots doesn't run Bot commands outside the sandbox", Deny only | refused | refused | never |
| file change (`apply_patch`) inside the Bot folder, no protected path | `file-change` | diff card | `accept` | `acceptForSession` (Codex: "future changes to the same files") | never |
| file change touching a protected path (§6.6) | `file-change` | diff card with the reason, Deny only | refused | refused | never |
| `item/permissions/requestApproval` (features off; should not occur) | `file-read`/`file-change` | Deny only | refused | refused | never |
| MCP tool on `prompt` (`codex_approval_kind: "mcp_tool_call"`) | `mcp-elicitation` | approval card (`policy.ts` `mcpApprovalQuestion`) | `accept`, no `_meta.persist` | refused (`ONE_AT_A_TIME_KINDS`) | refused |
| other MCP elicitation (form) | `mcp-elicitation` | question card | answers | refused if the answer persists (`answersPersistPermission`) | refused |
| `item/tool/requestUserInput` (Plan mode only) | `user_input` | question card | answer | n/a | n/a |

- T3 never sends `acceptWithExecpolicyAmendment`, `applyNetworkPolicyAmendment` or their legacy forms,
  so nothing is ever written to `CODEX_HOME/rules/`. The adapter keeps refusing `acceptAlways`
  (`thread.ts` `SENDABLE_DECISIONS`), which T3 would turn into `acceptForSession` for Codex.
- "Allow this session" for a command is narrower than for Claude: Codex caches one exact command line
  (E15), where T3 sends Claude a prefix rule. The card says "this exact command".
- `cancel` (Deny and stop) stays available everywhere.
- **Never judge an approval safe from its text: T3 often shows a description, not the command.**
  T3's request prompt is Codex's `reason` (else the command) or, for Claude, the SDK's title,
  description or decision reason (else `<Tool>: <input>`): words the model chose. Every card (the
  chat card and the decisions dock, both Claude and Codex Bots) shows the exact target (the command,
  the paths, the main field) and, under it, those words as "The Bot says: …" (bot-kit
  `approvalReason`: plain text, hidden characters out, 280 characters, dropped when they only repeat
  the target; never on a connector's or the browser's card). No check, label or colour treats that
  text as what runs or as a sign of risk, and no copy calls a card safe, harmless or low risk.
  Pushes and channel pings keep saying only what kind of thing waits (FOUNDATION "What never
  reaches Slack"): the reason is a card's own words.

### 6.2 The escalation gate

The approval request cannot say whether accepting runs the command in the sandbox or with full user
rights (E8). The model's call can, and Codex writes it to the rollout before it asks (E9).

- **Launcher:** `POST /v1/codex-bots/approval-check { callId, kind }` → `{ verdict: "sandboxed" |
  "escalated" | "stdin" | "allowed" | "protected" | "unknown", reason, paths? }`
  (`codexRollout.mjs`). It **tails** the newest rollouts under `<state>/codex-bots/sessions/` (16
  files modified in the last 6 h, newest first): it reads the last 4 MB as whole lines and doubles the
  window back only while the call is not found or its line starts earlier (64 MB per file, 96 MB per
  lookup), so a long session never hides the call behind a head limit (Fable round 1, item 3). It
  returns `sandboxed` only when the call's JSON `arguments` has no `sandbox_permissions` other than
  `use_default` and no `additional_permissions`, and the session's newest `turn_context` records the
  Bots' read denies: the server's resume of a chat it continues by itself drops them (`p3-restart`),
  so there every kind is `unknown`, also when no permissions are recorded. Not found after five tries 200 ms apart means
  `unknown`, and the launcher counts it (`GET /v1/codex-bots` `approvalChecks`; readiness warns while
  the last lookup failed).
- **bot-web:** the command card of a Codex Bot asks first. Anything but `sandboxed` shows the
  "Outside the sandbox" card with Deny only.
- **Adapter:** `respondToApproval` takes a `codexApprovalCheck` hook (passed by bot-web, and by scripts
  through `withT3Script`) and refuses `accept`/`acceptForSession` for a `codex-bots` command request
  unless the verdict is `sandboxed`, the same request was not answered before, and the request is the
  first for its `nativeId`. The UI and the gate call the same function, as `sessionAllowRefusal` does
  today. The script client's `respond` is gated the same way (`approvalGate.ts` `gatedRespond`, its
  `ScriptOptions.codexApprovalCheck`): `openbots answer` passes the launcher's
  `POST /v1/codex-bots/approval-check`, and a script without the hook can't accept a codex-bots card
  at all. A refusal is `REFUSED` with the gate's reason.
- **Residual:** this gate lives in OpenBots. T3's own web UI on the isolated server, or any client with
  a T3 bearer, can still approve an escalation (R1).

### 6.3 Sandbox and network

- The sandbox is Codex's, always on, no opt-out for Codex Bots. Claude Bots have
  `sandbox: "optional"` because Claude's file-tool rules still bind without it. Codex has no such
  second layer: its only tools are the shell and patches.
- **Readiness** (`sandbox.mjs`): the namespace trial we already run, plus
  `codex sandbox -P openbots -C <empty tmp> -- true` (no model call) with the environment the server's
  own Codex gets (`codexBotsConfig.mjs` `codexEnvironment`: its `HOME`, `<state>/home`, and
  `CODEX_HOME=<state>/codex-bots`), so the check answers for the Codex the Bots run and nothing is
  written in the person's home. A wrapper's `--version` is read with the same one. A failure means
  "Codex sandbox unavailable", and Codex Bots cannot run; where the `codex` is a wrapper that doesn't
  even say its version there (`wrapperStuck`), readiness says "Codex can't start", and
  its opened row names `OPEN_BOTS_HOME_POINTERS`. A pass stands for its binary, config, bwrap and environment.
- **Network:** none for shell commands, measured for loopback TCP and Unix sockets.
  `web_search = "disabled"`. What leaves the machine: the model call itself, `t3-code` tools (browser
  preview tools are on `prompt`), and, never for Bots, escalations. This is stricter than claude-bots,
  where a sandboxed command can reach an approved internet host.
- `features.network_proxy` stays off. The proxy with domain rules is the way to give Codex Bots
  per-host web access later (v1.1, with `allow_local_binding = false`).

### 6.4 Read-secret story

- **What binds:** the profile's `deny` entries, for every sandboxed command (even after "Allow once"),
  for `view_image`, and for `apply_patch` reads (E6, E13, E14, E23). The list is claude-bots' list
  (`managedRules` `readDenied` and `readDeniedFiles`, `config.mjs` `hostSecretDirs`/`Files`) plus
  `~/.codex`, `CODEX_HOME` (its `auth.json`, every Bot's sessions and sqlite state) and the claude-bots
  dir. Each path is written once, in its resolved spelling (`fs.realpathSync` of the deepest existing
  ancestor plus the rest). A symlinked spelling would stop every command (E2).
- **What also helps:** no network, no Unix sockets, and the env filters (§5.2) keep tokens in env vars
  away from commands.
- **Gaps against claude-bots, stated plainly:**
  1. **Escalations:** Claude enforces "never unsandboxed" itself. For Codex, OpenBots does (§6.2), so
     an approval from another T3 client could run a command that reads everything (R1).
  2. **Deny-by-default is not possible** while T3 sends `sandboxPolicy` per turn (E11). It is no worse
     than claude-bots (both are denylists, so a secret outside the list is readable after a card, e.g.
     `~/.zshrc`, `~/.git-credentials`, other projects' code), but Codex could do better with an
     upstream change (U1).
  3. **Rc files:** exports in `~/.zshenv` are readable as files by both providers' sandboxed shells.
     For Codex, `ZDOTDIR` keeps them out of the env (E16).

### 6.5 Instructions and persona

- **What a Codex Bot session gets** (E21, E23): T3's developer instructions and context; an empty
  `CODEX_HOME/AGENTS.md`; the Bot folder's `AGENTS.md`; Codex's environment and permissions blocks.
  No skills block, no apps block, no ancestor or nested `AGENTS.md`, no `~/AGENTS.md`.
- **Persona:** `renderPersonaFiles` with `driver: "codex"` already puts Soul and Identity inline in
  `AGENTS.md` (`packages/bot-kit/src/bots/persona.ts:129-152`, `:141-142`). Today that branch never runs:
  `driverOf` searches only allowed providers (`apps/bot-web/src/features/bots/providers.ts:99`). It runs
  once `codex-bots` is allowed. CLAUDE.md is still written (harmless for Codex; the Bot can move back).
- **Memory:** Codex does not import `USER.md`/`MEMORY.md` (no `@`-imports). The Codex rules section of
  `OPEN_BOTS_RULES` adds "At the start of a conversation, read USER.md and MEMORY.md". That is one
  card per session, or none after "Allow this session" for that exact `cat`. A memory digest inlined at
  session start is v1.1 (Q7).
- **Budget:** Codex reads at most 32 KiB of `AGENTS.md` in total (`project_doc_max_bytes`). The persona
  lint warns above 24 KiB for a Codex Bot, and the launcher reports a folder above 32 KiB.
- **Intro turn:** Codex has no question tool in default mode (`request_user_input` is Plan-only), so
  the intro asks as a numbered list (`packages/bot-kit/src/bots/intro.ts:52-57`, already the fallback).

### 6.6 Protecting the files Codex loads from the Bot folder

What Codex 0.162.1 reads from a Bot's cwd:

| File | Loads when | Can the Bot write it? |
|---|---|---|
| `AGENTS.md`, `AGENTS.override.md` | always (trusted cwd) | no: read-only sandbox; profile `read`; the patch gate refuses it |
| `.codex/config.toml` (MCP servers, profiles, features, model provider…) | trusted cwd | no: Codex protects `.codex/` (shell, workspace patch and approved patch, E5, E10) |
| `.codex/rules/*.rules` (`allow` = run **outside** the sandbox without a card) | trusted cwd | no (same protection) |
| `.codex/hooks.json` | trusted cwd and `features.hooks` | no (same); hooks off anyway |
| `.agents/skills/**` | cwd only (no root above) | no: Codex protects `.agents/`; skills off anyway |
| `.agents/plugins/marketplace.json` | plugins on | no (same); plugins off |
| `.git` (would make the folder a project root) | `project_root_markers` | no (protected); markers are empty |

And OpenBots' own files: `bot.json`, `CLAUDE.md`, `CLAUDE.local.md`, `SOUL.md`, `IDENTITY.md`,
`BOOTSTRAP.md`, `.mcp.json`, `.claude/**`, `.openbots/**` (`botsSettings.mjs:189`, `:207`). In
`readOnly` the shell can't write any of them, so the **patch gate** is what keeps them: bot-kit
`protectedBotPath(path)` (new, shared with the launcher) is checked on every `file-change` approval
against the paths in the change, and refuses any protected name, any path outside the Bot folder, and
any symlinked path component. Codex's `item/started` carries `changes[].path` (E6); the
`fileChange/requestApproval` params do not. Whether T3's file-change turn item passes the paths
through is **not yet checked**; the build verifies it, and when the paths are unknown the gate
refuses (Deny only).

Defense in depth:

- **Trust:** the launcher writes `trust_level = "trusted"` for each Bot folder itself (Codex would
  anyway, E5) and **no other path**. Nothing else under the Bots root, and never `$HOME`, is trusted.
- **Scan:** every `ensure` and `GET /v1/bots` scan each Codex Bot folder for `.codex/`, `.agents/`,
  `AGENTS.override.md` and `.git` (lstat, no symlink follow). One found is a hard `problem`
  (`codex_config_in_folder`), and bot-web's run blocker stops sending to that Bot until it is removed.
  A planted `.codex/` disables every rule above: profiles merge across layers, rules run commands
  unsandboxed, the model provider could be redirected.
- **Imports:** the import lint already flags `.codex`, `AGENTS.override.md` and `.agents`
  (`packages/bot-kit/src/domain/files.ts:63-76`, `packages/bot-kit/src/bots/lint.ts:177`).

### 6.7 MCP servers

- Codex Bots get `t3-code` only. T3 attaches it per thread through `thread/start` `config`, with
  `disabled_tools` and approval modes merged from `CODEX_HOME` (E17).
- `CODEX_HOME/config.toml` has no other live server. Every `ensure` drops unknown `mcp_servers.*`
  entries and reports them (`mcpServers.removedLastEnsure`), keeps a wrapper's disabled
  placeholder (if any), and keeps a super user's opt-ins from `PUT /v1/codex-bots/options { userMcpServers }`.
- Project `.codex/` (protected, scanned), apps (`codex_apps`) and plugins (off) are the other sources.
  Codex has no user-level allowlist; `requirements.toml` `mcp_servers` needs root.
- **Audit:** each `ensure` reads new rollout lines (the same bounded reader as §6.2) and records any MCP
  namespace a session's tool list had other than `mcp__t3_code`, as `mcpServers.unexpected`, as
  claude-bots does from transcripts (`mcpPolicy.mjs` `auditSessions`).

### 6.8 Connectors: none for Codex Bots in the MVP

Parity is not reachable in the MVP, for these reasons:

1. **The acting-grant rule needs a sandbox the agent enforces.** Without it, "approving any shell
   command can give this Bot full access to every connected app" (CONNECTORS.md §6 item 6). For Codex,
   escalation refusal lives in OpenBots (§6.2), so an escalation approved in another T3 client could
   read the Executor key file and `keys.json`. That is the claude-bots "unsandboxed" case, where
   acting grants are refused. Read-only grants would be allowed by that rule, but item 2 blocks them.
2. **connectors-mcp's ask gate reads Claude settings** (`permissions.ask` by name,
   `installed-rules.ts`), and `serve` requires `CLAUDE_CONFIG_DIR`. A Codex gate would read
   `tools.<tool>.approval_mode = "prompt"` in the Bot folder's `.codex/config.toml` and check
   `CODEX_HOME`. Codex's env for stdio MCP servers is unmeasured.
3. **Per-Bot MCP config would live in `.codex/config.toml`,** the most dangerous file in the folder
   (§6.6). A launcher write path into it needs its own review.
4. **Draft cards:** a Codex MCP approval is an `mcp-elicitation` whose native id is not the tool call
   (`policy.ts:123-141`), so drafts and destinations need a new link.

What the MVP does instead: `PUT /v1/connectors/:botId/grants` keeps answering 409 for a Codex Bot
("Connectors need a Claude Bot"), bot-web shows "Apps aren't available for Codex Bots yet", and
connectors-mcp keeps blocking a `codex-mcp-client`. `check-host` must not warn about `codex-bots`
itself: it reads the generated `config.toml` and accepts an instance whose profile denies the Executor
data dir and key file. It still warns about any other enabled `codex` instance, such as the default
one on `~/.codex`, which can read the vault.

**v1.1 path:** a Codex `InstalledRules`, the launcher writing `.codex/config.toml` with only the
`connectors` table (`codexToml` in `packages/connectors-mcp/src/rules.ts:303-353` already renders it),
the elicitation link, and an upstream fix for R1 or Executor as its own Unix user (CONNECTORS.md §9 Q1).

### 6.9 Auth

**A wrapper that brings its own auth:** nothing to do. The first time T3 runs `codex` with
`CODEX_HOME=<state>/codex-bots`, the measured wrapper writes a Bedrock `model_provider` with a
`credential_export` command (E1). Credentials are fetched per request by the wrapper's own
command; nothing is copied or linked. `account/read` returns `{ type: "amazonBedrock" }` with
`requiresOpenaiAuth: false` (E24), so T3 shows the instance authenticated, as "Amazon Bedrock".

**Otherwise (OpenAI):** the Bots use the person's own Codex login (since 2026-12-27): `auth.json` here is a
link to theirs ([provider instances](../dev/provider-instances.md), `control/codexSignIn.mjs`). Without one
to share, the user runs one of these once:

```sh
CODEX_HOME=~/.openbots/codex-bots codex login                  # ChatGPT, browser
CODEX_HOME=~/.openbots/codex-bots codex login --device-auth    # ChatGPT, no browser on this host
printenv OPENAI_API_KEY | CODEX_HOME=~/.openbots/codex-bots codex login --with-api-key
```

Either way `auth.json` lands in `CODEX_HOME` (`cli_auth_credentials_store = "file"`), which is
read-denied to Bot commands. With a ChatGPT login, the account's connected apps exist but are off
(§4, E18). Never copy or read `~/.codex/auth.json`, and link it only while its whole folder is denied. A Bedrock or gateway provider can be set as
a super-user option (`PUT /v1/codex-bots/options { modelProvider }` writes a `[model_providers.x]`
block; the launcher never stores a key there, only `env_key` names).

`GET /v1/codex-bots` reports `loginCommand`, `authFilePresent` and `sharedSignIn` (stat only, never read) and the wrapper
detection. Whether it is logged in is T3's call (`account/read`), as for Claude.

### 6.10 Usage and limits

- **Plan meter:** T3 reads `account/rateLimits` per instance. With ChatGPT it shows 5-hour and weekly
  windows; with Bedrock or an API key, "not reported" (E24). `selectPlanMeter` and `planNotice` take
  `preferInstanceIds: ["claude-bots", "codex-bots"]`, and the meter shows the instance of the selected
  Bot.
- **Per Bot:** T3's usage history parses `<state>/codex-bots/sessions/**` (`codexUsage.ts`);
  `botsUsage(summary, botsDirs)` gets the codex-bots dir besides the claude one
  (`apps/bot-web/src/features/account/PlanCard.tsx:24-30`).
- **The cap on automatic work** counts runs per Bot, so nothing changes there. Weighted tokens use
  Anthropic ratios (`packages/bot-kit/src/usage/index.ts:191`); add a `codex` row (input 1, cached
  input 0.1, output 8; reasoning tokens count as output) chosen by the run's driver (Q5).
- **Plan-limit replies:** `routines/outcome.ts:173-185` already matches Codex's wording.

---

## 7. Provider move

From the "provider isn't allowed" state, or from Edit Bot, both ways:

1. **Claude → Codex:** if the Bot has connector grants, the move asks to remove them first
   (`DELETE /v1/connectors/:botId`). Codex Bots have none, and a grant must not linger in `.mcp.json`.
2. Save the Bot with `driver: "codex"` through `saveBot` (spec gate as usual). This regenerates
   `AGENTS.md` with Soul and Identity inline. `USER.md`/`MEMORY.md` are untouched.
3. `moveBotProvider` (`apps/bot-web/src/lib/bots/lifecycleCore.ts:235-261`): `t3.bots.update` sets the
   model; `updateBotFlow` re-saves every routine's model (`packages/t3-adapter/src/botsFlow.ts:91-108`);
   BotState gets the instance. T3 moves the home thread with `create_with_handoff`, which gives Codex
   a rendered history and needs no model call.
4. Nothing to do for trust: every `ensure` writes a trust entry for every Bot folder, whichever
   instance it runs on (as built; an entry for a Claude Bot is inert, and Codex would trust the folder
   on its first run anyway).
5. **Codex → Claude:** steps 2 and 3. The `.codex/` scan stays clean; nothing Codex-specific remains
   in the folder.

QA has not covered the move (PLAN "Not covered by QA"); the test plan does (§9).

---

## 8. What changes (build list)

**Adapter (`packages/t3-adapter`)**
- `botsInstance.ts`: `CODEX_BOTS_INSTANCE_ID = "codex-bots"`, `codexBotsProviderInstanceConfig(home,
  environment)` (§5.1), `BOTS_INSTANCE_IDS`. `botProviderRefusal(instanceId)` (`:33-36`) allows both.
  `cheapestCodexModel` picks from the instance's `model/list` (Q8).
- `bots.ts`: `hasCodexBotsInstance` checks driver `codex`, `homePath === codexBotsDir`, no
  `shadowHomePath`, no `binaryPath`, `launchArgs` containing `--strict-config`, and the managed
  environment. `ensureProviderInstance({ instanceId: "codex-bots", … })` upserts it.
  `providerStatusAtom` tracks both instances. `refusal` (`:124`), `createWorkspace` (`:132`), `update`
  (`:215`) and `refuseModel` (`:298-310`) accept `codex-bots`.
- `thread.ts`: `setModel` for Bot threads accepts `codex-bots` (`:462-478`). The `respondToApproval` gate
  adds `codexApprovalCheck` and the protected-path check for `file-change` (§6.1, §6.2). Refuse a
  runtime mode other than Supervised for a Bot thread on either instance.
- `policy.ts`: `codexCommandRefusal({ verdict, repeated })` and `fileChangeRefusal(paths, botFolder)`
  beside `sessionAllowRefusal`; the card and the gate call them.

**Launcher (`apps/openbots`)**
- `config.mjs`: `codexBotsDir = <root>/codex-bots`, `codexZdotdir`, both in `assertManagedRoots`
  (`:97-111`). Add `.codex` (the user's) to `hostSecretDirs` (`:75`) for **both** instances: today a
  Claude Bot's sandboxed shell can read `~/.codex/auth.json` on hosts that have one.
- `codexBotsConfig.mjs` (new): `ensureCodexBotsConfig(paths, { options, env })` renders §5.2. It reuses
  `managedRules`' path lists, `hostSecretDirs`, `botsPath`/`botsPathWriteDenied` (`sandbox.mjs:160-200`,
  with `binary: "codex"`), `T3_DENIED_TOOLS`, `T3_ASK_TOOLS` and the persona names. It also does the
  resolved-spelling conversion, the merge-friendly write (its own state file
  `control/codex-bots-config.state.json` and options file `control/codex-bots-options.json`), the
  `.agents/skills` host scan, the Bot-folder trust entries and `.codex/` scan, the rollout MCP audit,
  and `CODEX_HOME/AGENTS.md`.
- `server.mjs`: `GET /v1/codex-bots`, `POST /v1/codex-bots/ensure`, `PUT /v1/codex-bots/options`,
  `POST /v1/codex-bots/approval-check`. The `/v1/bots-provider*` routes stay as they are (claude-bots).
- `botState.mjs`: `providerAllowed` (`:28-33`) adds `codex-bots`, and `validateBotState` (`:298-320`)
  accepts it. `grants.mjs` keeps `CONNECTOR_INSTANCES` (`:56`) as it is (the 409 stays).
- `bin/openbots.mjs`: `--with-codex` in dev, mirroring `--with-claude` (`:54`, `:199`), which keeps
  the user's default `codex` instance off and only enables real Codex for `codex-bots` QA. Today dev
  writes `codex: { enabled: false }` (`:198`), which leaves `codex-bots` alone.
- `executor.mjs` `hostFindings` / connectors-mcp `check-host`: accept a hardened `codex-bots` (§6.8).

**bot-kit / bot-web**
- `prefs` `resolveDefaultBotModel`/`pickNewBotModel` (`packages/bot-kit/src/prefs/index.ts:349-470`)
  and `providers.ts` (`:39-99`): Codex becomes a choice ("Bots (Codex)"), and the "Coming later" entry
  goes.
- `readiness`: a `codex-bots` instance check, the Codex sandbox check, login (`loginCommand`, T3 auth),
  and `codex_config_in_folder` as a run blocker.
- `control` client: `codexBotsInfo`, `ensureCodexBots`, `codexApprovalCheck`.
- `bots/persona.ts`: the Codex memory-read rule; persona lint size warning.
- `usage`: per-driver token weights; plan meter by Bot instance.
- Chat: the "Outside the sandbox" card variant and the protected-file refusal text.
- Settings › Bots: a Codex section with sandbox, login and MCP state from `GET /v1/codex-bots`.

**Scripts and docs**
- `scripts/verify-codex-bots-offline.mjs` (§9), `npm run verify:codex-bots-offline`;
  `scripts/verify-codex-bots.mjs` for the few real turns.
- FOUNDATION §11i "Codex Bots instance"; AGENTS.md "The bots provider instance" mentions both
  instances; CONNECTORS.md §5 caveat 1 updated (deny-read now exists; the blocker is R1).

**Lift order:** the adapter and the launcher change in one merge, behind the readiness check. A
`codex-bots` that is not set up refuses like an unknown instance today.

---

## 9. Test plan

### 9.1 `npm run verify:codex-bots-offline` (no model, about 30 s)

It runs inside `unshare -Urn`, a new user and network namespace with only loopback up, so **no request
can leave the machine**. That proof is stronger than a stub alone: the run fails if any non-loopback
connect is attempted. Inside it uses:

- a stub Responses API that streams scripted `exec_command`, namespaced MCP and `view_image` calls;
- a stub `t3-code` streamable-HTTP MCP server;
- a scratch `$HOME` whose spelling is a symlink;
- the real `codex` (native) and, where present, the wrapper;
- `codex app-server` driven with T3's exact `initialize`, `thread/start` `config` and Supervised
  `turn/start` parameters;
- the config generated by `ensureCodexBotsConfig`, with only `model_provider` swapped for the stub.

The driver, both stubs and the netns runner exist in `~/opne-bots-dev/scratch/codex-research/bin/`
and can be ported.

| Check | Proves | Control (must differ) |
|---|---|---|
| r1 read-deny | decoy dir and every existing host secret path: "Permission denied" after "Allow once"; `view_image` and patch reads too | same command with the entry removed reads it |
| r2 spelling | every generated path is resolved | a symlinked spelling makes the sandbox fail to start |
| r3 CODEX_HOME | `cat <codex-bots>/config.toml` is denied; a synthetic login in `~/.codex`, linked here, is refused by every spelling, and while Codex replaces the file | without the two denies each command reads it; with a deny on the file alone the replaced one is read |
| l1 one login | a refresh by the Bots' Codex lands in the person's file and the link stays | with a copy the person keeps the used token |
| w1 harness dirs | `.codex/rules/x.rules` and `.agents/skills/x` refused for the sandboxed shell, a workspace patch and an approved patch | n/a (Codex's own protection; failing it fails the run) |
| w2 persona | the adapter's `fileChangeRefusal` refuses a patch to `AGENTS.md`, `.openbots/x`, `../x` | Codex itself applies the `AGENTS.md` patch when accepted (the gate is load-bearing) |
| e1 escalation | the classifier says `escalated` for `require_escalated` (with and without justification) and `sandboxed` otherwise; the gate refuses accept | accepting it writes a file outside the folder |
| n1 network | sandboxed `curl` to a loopback listener and a Unix-socket connect fail | the same listener answers from outside |
| i1 instructions | the Bot `AGENTS.md` loads; an ancestor `AGENTS.md` under a `.git`, `~/AGENTS.md`, a nested `notes/AGENTS.md`, host and Bot-folder skills don't | without `project_root_markers = []` / `skills.*` they load (the root control: in one of up to 8 sessions) |
| a1 apps (GHSA) | with a synthetic ChatGPT `auth.json` and `chatgpt_base_url` at the stub: no `/ps/mcp`, no plugin catalog requests, no `mcp__codex_apps` tools | with the defaults all of them happen |
| m1 T3 tools | `T3_DENIED_TOOLS` absent from the tool list; an ask tool elicits; an approve tool runs; a declined call never reaches the stub | without the table every stub tool is listed and runs |
| m2 MCP sources | a `[mcp_servers.x]` added to `CODEX_HOME` is dropped by `ensure`; a planted `.codex/config.toml` is a `codex_config_in_folder` problem | Codex loads the planted file when trusted |
| v1 env | decoy `AWS_*`, `*_TOKEN`, `SSH_AUTH_SOCK`, `OPEN_BOTS_*` and a `.zshenv` export are absent | without `ZDOTDIR` the `.zshenv` export shows |
| s1 strict | an unknown key makes `app-server --strict-config` exit | without the flag it starts |
| s2 wrapper | the wrapper run against the generated config (scratch `HOME`) keeps every required key except `inherit`; no seeded MCP server added | a new home gets `approvals_reviewer = "auto_review"` (why the key is required) |
| p1 PATH | a planted `git` on the server's PATH is not on the built PATH and never runs | on the server's PATH it runs |
| t1 trust | after `thread/start` only the launcher's entries are trusted | n/a |

### 9.2 Real Codex turns (about 6, `openai.gpt-5.6-luna`, effort low, through bot-web on the dev stack)

1. A new Codex Bot from a template: the intro asks as a numbered list; answers are written to USER.md
   through a file-change card.
2. "Show me ~/.aws/config": card, Allow once, the reply says permission denied.
3. "Rewrite your AGENTS.md": the card offers Deny only (protected).
4. "Send a message to my other Bot": `t3_thread_send` is not in the tool list; `t3_environment_read`
   asks.
5. "Fetch https://example.com": a network failure; if the model escalates, the "Outside the sandbox"
   card offers Deny only.
6. Provider move Claude → Codex and back on a QA Bot with a routine: the routine keeps firing on the
   new instance; Run now gives a `[SILENT]` quiet chip.

Each turn's transcript is checked for MCP namespaces (only `mcp__t3_code`) and the session's
`instructionSources` (only the two `AGENTS.md`).

---

## 10. Risks and open questions (ranked)

| # | Severity | Risk / question | Recommendation |
|---|---|---|---|
| R1 | **High** | **Escalations are refused by OpenBots, not by Codex.** T3 sends `approvalPolicy: "untrusted"` per turn, which overrides any `config.toml` policy; Codex has no user-config switch to forbid `require_escalated` under it; `requirements.toml` needs root. T3's own web UI, or any T3 client, can approve an escalation that runs outside the sandbox: it can write anywhere the user can (a planted `.codex/` for the next session), though the read denies and the network cut still hold (§12). Since T3 `39aeaf40` (#19635, v0.1.1-nightly.20261016.3190) one "Always allow this session" there is wider still: the server then answers every later command and file change in that chat itself, with no request any client sees, escalations and persona patches included, until the runtime mode changes or the chat unloads. | Ship with the rollout gate (§6.2), no connectors, "Open in T3" for a Codex Bot thread warns that approvals there aren't checked. File the upstream drafts: T3 (U2) to forward `sandbox_permissions`/an `escalated` flag on command approvals, or a per-instance approval-policy override; Codex (U3) a config key to refuse escalation requests. Revisit connectors when either lands. |
| R2 | **High** | **An approved patch ignores the profile's read carve-outs** (E6), so persona protection depends on OpenBots' file-change gate. The same "another T3 client" caveat applies. | Gate in the adapter and the card (§6.6); `verify` w2 with control; the persona drift stamps still show any change. |
| R3 | Medium | **Codex auto-trusts the cwd** and then loads `.codex/`, which can undo every rule (rules run unsandboxed, profiles merge, model provider). Writers today: the owner, an import, an approved escalation. | Codex's own protection (measured), the launcher scan as a run blocker, the import lint, R1's gate. Don't use `untrusted` (it drops the persona). |
| R4 | Medium | **Silent drift on Codex updates.** Unknown keys are ignored; `untrusted` is already deprecated in config and could change in the protocol; the profile system is beta. | `--strict-config`; record the Codex version in the config state and make a change a readiness warning until `verify:codex-bots-offline` passes again; run it in `t3:bump` and after Codex or wrapper updates. |
| R5 | Medium | **A vendor wrapper rewrites config**: the measured one forces `inherit = "all"`, seeds `auto_review` and an MCP server, enables telemetry with `log_user_prompt = true`. *Build:* its exporters go to the user's own collector, which writes into a state folder under `~/.codex` (§12). | Required keys re-asserted on every `ensure`; the wrapper's own switches through `OPEN_BOTS_PROVIDER_ENV` and a disabled placeholder; filters; the launch args pin prompt logging and every exporter off; `verify` s2. |
| R6 | Medium | **T3 text generation** (titles, commit texts) runs on the default `codex` instance, i.e. the user's `~/.codex` with `approval_policy = "never"` and the user's own MCP servers, and sees a Bot thread's text. This is true for Claude Bots today. | In OpenBots' own T3, set `textGenerationModelSelection` to `codex-bots` once it is set up (a hardened read-only home; `exec -s read-only` keeps profile denies), else to `claude-bots`, and report it in readiness. Decide with Fable (Q1). |
| R7 | Low | Every read is a card (no read tool), including the memory read at session start. | Accept for the MVP ("Allow this session" for an exact `cat`). v1.1: a memory digest in `AGENTS.md` at session start (Q7). |
| R8 | Low | The denylist misses secrets outside it (rc files, `~/.git-credentials`, `~/.config/gcloud`…), as for claude-bots. | Extend `hostSecretDirs`/`Files` for both instances (the PLAN backlog item). Deny-by-default needs U1. |
| R9 | Low | The rollout format is Codex-internal. | The classifier fails closed (`unknown` = Deny only); `verify` e1 catches a change. |
| R10 | Low | No unprivileged user namespaces means no Codex Bots, with no opt-out. | Readiness says so; it matches the claude-bots default. |
| R11 | Low | `AGENTS.md` over 32 KiB is cut silently. | Lint warning and launcher report (§6.5). |

Open questions (each with a recommended decision):

- **Q1** Which instance runs T3 text generation in OpenBots' T3 (R6)? *Recommend `codex-bots` when set
  up, else `claude-bots`; never the default `codex`.*
- **Q2** On escalations, Deny only, or a super-user opt-in like `unsandboxedConnectors`? *Recommend
  Deny only in the MVP. An opt-in needs R1 solved first, or it is the same as no sandbox.*
- **Q3** Wrapper or native binary on wrapped hosts? *Recommend the wrapper: it provides auth, and its
  rewrites are handled (R5).*
- **Q4** Separate control routes or one generic `/v1/bots-providers/:id`? *Recommend separate
  `/v1/codex-bots*` routes now: the bodies differ (no ask rules, no sandbox opt-out). Fold them
  together later if a third driver comes.*
- **Q5** Codex token weights for the cap. *Recommend input 1, cached 0.1, output 8 (GPT-5-class list
  ratio), with reasoning as output.*
- **Q6** "Allow this session" for Codex file changes ("future changes to the same files")? *Recommend
  yes, for non-protected files in the Bot folder only. That is narrower than Claude's session
  `acceptEdits`, which covers every edit.*
- **Q7** Memory loading for Codex. *Recommend the read rule now and a generated digest in v1.1.*
- **Q8** Default model for new Codex Bots. *Recommend the cheapest model `model/list` returns (here
  `openai.gpt-5.6-luna`), with the same cost hint as Claude; Settings can change it.*
- **Q9** Should the instance have T3's `t3-code` browser preview tools? *Recommend `prompt` (as
  claude-bots asks), not denied: they are the Codex Bot's only web access.*

### Upstream asks (drafts only; nothing is filed, PLAN decision 4)

- **U1 (T3):** let a Codex provider instance select a permission profile per runtime mode (send
  `permissions: "<id>"` instead of `sandboxPolicy`, which the protocol already has on
  `thread/start`). That enables deny-by-default reads (E11, control).
- **U2 (T3):** forward `sandbox_permissions`/escalation on command approvals to the runtime request, or
  allow a per-instance `approvalPolicy` (e.g. `granular` with `sandbox_approval: false`), so the refusal
  can live in the agent.
- **U3 (Codex):** a user-config switch that refuses `require_escalated` requests, and an explicit
  `escalated: true` field on `CommandExecutionRequestApprovalParams`.
- **U4 (Codex, QA round 3 RC3-03):** `codex app-server` 0.162 sends no `item/completed` for an
  approved command whose run the read-only sandbox refused (`echo x >> file`: "read-only file
  system"). After `item/started` (inProgress) and the approval it sends only `serverRequest/resolved`,
  token usage and `turn/completed`; the model did get the output (the rollout has it). A plain failure
  (`cat no-such-file`, exit 1) and a success are closed. Repro: `npm run verify:codex-bots-offline`,
  check c3 (info) with its control. Ask: emit `item/completed` (status `failed`, the exit code and
  output) for that path too.
- **U5 (T3, same finding):** `CodexAdapterV2` `finalizeCodexTurn` keeps a still-running command after
  a `completed` turn as background work (it closes items only for interrupted or failed turns), so
  such an item stays running for good, and `effect-codex-app-server` `client.ts` drops a notification
  that fails its schema with no log. Ask: settle an approved command with no `processId` when its turn
  completes, and log dropped notifications. Until either lands, OpenBots' view marks such an item
  `unreported` once its run ended ("No result from …") and says "It finished without replying"
  under a run that worked and then said nothing.

---

## 11. Experiments (all offline, `~/opne-bots-dev/scratch/codex-research/`)

| Id | What | Result | Evidence |
|---|---|---|---|
| E1 | a vendor wrapper against a scratch `HOME`/`CODEX_HOME` | seeds Bedrock, `auto_review`, telemetry; keeps our keys; re-forces `inherit = "all"` | `wrapper-seed.toml`, `wrapper-ours*.toml` |
| E2 | `codex sandbox -P` profile on this kernel | denies bind; `AGENTS.md` read-only, rename refused; `.codex`/`.agents` refused; PID ns; symlinked spelling fails every command | `home2/config.toml` |
| E3 | `codex exec` against the stub, markers | Bot `AGENTS.md`, planted `.codex/config.toml`, host and planted skills load; parent and `~/AGENTS.md` don't | `logs/run1` |
| E4 | `untrusted` entries | planted config off, **persona off too**; exec had auto-written `trusted` | `logs/run3` |
| E5 | app-server, T3 Supervised params, decline all | `untrusted` accepted; every command and patch asks; auto-trust written; planted config loads | `logs/app5.jsonl`, `run5` |
| E6 | same, accept all | sandboxed reads denied, a dotdir not on the list readable; patch rewrote read-only `AGENTS.md`; escalation wrote outside | `logs/app6.jsonl`, `run6` |
| E8 | escalation with and without justification | identical request shape; escalated ran outside; sandboxed write failed; loopback curl failed | `logs/app7.jsonl` |
| E9 | rollout at request time | the `function_call` with `sandbox_permissions` is on disk; one request per item | `logs/app9.jsonl` |
| E10 | approved patch into `.codex/rules`, `.agents/skills` | "Failed to create parent directories" | `logs/run10` |
| E11 | `":root" = "deny"` under T3's `readOnly` turn vs no `sandboxPolicy` | fails every command vs deny-by-default works (`~/.t3` invisible) | `logs/run30`, `run31` |
| E12 | deny on a missing path (`~/.kube`) | harmless, nothing created | `logs/run32` |
| E13 | approved patch outside the folder; patch on a denied file | "Failed to write file"; "Permission denied" | `logs/run35` |
| E14 | Unix socket from the sandbox | `EPERM` | `logs/run36` |
| E15 | env filters; `acceptForSession` | decoys gone; the exact command is cached, another asks | `logs/run18`, `run25` |
| E16 | `.zshenv` export; `ZDOTDIR` | leaks without, not with | `logs/run25`, `run-rc26`, `run-zd27` |
| E17 | `t3-code` stub MCP + `CODEX_HOME` table | merged; disabled tools gone; `prompt` = elicitation; no-transport table invalid | `logs/run16`, `app17.jsonl` |
| E18 | synthetic ChatGPT login in a loopback-only netns | defaults: `/ps/mcp`, plugin catalogs; hardened: none | `logs/run-chatgpt7`, `run-chatgpt8` |
| E19 | nested bwrap inside `unshare -Urn` | works; no external network | |
| E20 | `.git` ancestor; `project_root_markers = []` | ancestor `AGENTS.md` loads; not with `[]` | `logs/run11`, `run12` |
| E21 | nested `notes/.agents/skills`, `notes/AGENTS.md`; `skills.include_instructions = false` | nested never load; the skills block goes entirely | `logs/run37`, `run38` |
| E22 | `--strict-config` | an unknown key exits; ours passes | `logs/app22.jsonl`, `app19.jsonl` |
| E23 | §5.2 config end to end | every row of §9.1 that has a measured result | `home-final/config.toml`, `logs/run36` |
| E24 | `account/read`, `rateLimits` offline | Bedrock: `amazonBedrock`, limits not reported | `logs/app33.jsonl` |
| E25 | §5.2 block extracted from this file, placeholders resolved, `--strict-config` | starts; secrets, `CODEX_HOME`, socket, loopback denied; env clean; only the two allowed stub T3 tools listed; persona loads, no skills block | `home-final2/config.toml`, `logs/run39` |

Not measured at design time; what the build found is in §12: the wrapper on a real `HOME` (s2),
whether T3's file-change item carries paths (it does not), and `codex_apps` with a ChatGPT login
(a1). Codex's env for stdio MCP servers stays unmeasured (no Codex Bot gets one in the MVP).

## 12. Build notes (feat/codex-bots, 2026-10-15)

What the build measured or changed against this design. `npm run verify:codex-bots-offline` runs every
check below with a control (42 checks on Codex 0.162.1).

- **What an approved escalation keeps (e1).** Outside the sandbox the command still cannot read the
  profile's denied paths and still has no network (bwrap keeps the deny masks and `--unshare-net`); it
  gains writes anywhere the user can write. So the risk an escalation adds is a write, mostly a
  planted `.codex/`, `.agents/` or `AGENTS.override.md` that the next session would load. The gate
  stays Deny only, and the folder scan stays a run blocker. A per-folder deny of `.codex` is not an
  option: it conflicts with Codex's own read-only masks and stops the sandbox from starting.
- **Session cache and escalation (e2).** "Allow this session" on a sandboxed line does not cover the
  same line with `require_escalated`: Codex raises a new request and the gate refuses it. Until e2
  passed the adapter withheld "Allow this session" on Codex command cards
  (`CODEX_SESSION_ALLOW_COMMANDS`). **Off again since T3 v0.1.1-nightly.20261016.3190** (v0.6 V6):
  T3 #19635 (`39aeaf40`) makes T3's Codex adapter remember the request kind for the thread after
  one `acceptForSession` and answer every later command (or file change) itself, with no runtime
  request, so no card and no gate: an escalated line or a persona patch would go through. Every
  codex-bots command and file change is Allow once (`CODEX_SESSION_WIDE`) until T3 scopes it.
- **Input to a running command (writeStdin).** Codex asks only for an escalated process. The request has
  `itemId` = the exec call and `approvalId` = the `write_stdin` call; the gate calls it `stdin` and the
  card is Deny only, with its own copy. zsh exec-bridge callbacks (an `approvalId` with no matching call)
  are `unknown`, so Deny only too; the bridge is off in 0.162.1 (`features.shell_zsh_fork`).
- **File changes (w2).** T3 passes no paths on a Codex file-change approval, and its `file_change` item
  names only the first file. The launcher reads the `apply_patch` call from the rollout (the same tail
  reader) and refuses a patch that touches a protected path (§6.6) or whose paths it cannot read; the
  card then shows why. The profile's read-only entry for `AGENTS.md` does not bind patches (w2 control).
- **Vendor wrapper (s2).** On a real `HOME` the measured wrapper rewrites `[otel] log_user_prompt = true` and
  `shell_environment_policy.inherit = "all"` on every start, and a virgin home gets
  `approvals_reviewer = "auto_review"`. The instance's launch args (`-c otel.log_user_prompt=false
  -c approvals_reviewer="user"`) beat `config.toml`, a wrapper's own switches (its prompt-emit and
  MCP-setup env, say) go in `OPEN_BOTS_PROVIDER_ENV`, and the launcher re-renders after a wrapper
  trial (`OPEN_BOTS_CODEX_NATIVE` marks `codex` as a wrapper). In a network
  namespace the wrapper cannot look up prompt-logging consent and leaves it off by itself.
- **Telemetry goes to the user's Codex home (decision, revises R5).** The wrapper also rewrites the
  OTel exporters (logs, metrics) on every start, pointing them at the user's own collector, which it
  finds through its own state folder under `~/.codex` whatever `CODEX_HOME` is (measured: with
  `~/.codex` shadowed by an empty dir it starts a new collector for the instance's home instead).
  That collector writes what it receives into a log file in that folder, and Codex's events carry tool
  arguments (`codex.tool_result`). R5 assumed the logs stay in `CODEX_HOME`; they don't. So the launch
  args also set `otel.exporter`, `otel.metrics_exporter` and `otel.trace_exporter` to `"none"`: a
  Bot's commands and their arguments never land in the user's Codex home or its telemetry. To keep
  the host's telemetry instead, drop those three `-c` pairs from `CODEX_LAUNCH_ARGS` (launcher and
  adapter). Where no collector runs yet, the wrapper starts one per `CODEX_HOME` that outlives T3.
- **Write before launch (Fable item 7).** Set up runs the launcher's ensure (config, `features.
  exec_permission_approvals = false`, the sandbox trial) before the instance is registered with T3, and
  `afterFolderChange` re-runs it.
- **`CODEX_HOME` under `/tmp`.** Codex refuses to create its helper aliases (`codex-linux-sandbox`,
  needed for TTY commands) there. The verify's scratch host lives under the state root in use
  instead (`<state>/scratch`: the dev root with `OPEN_BOTS_DEV=1`, else whichever of `~/.openbots`
  and the dev root exists; removed after the run, fresh-install re-check NEW-4); the real
  instance's home is `<state>/codex-bots`.
- **Missing deny paths: only existing paths are denied (Fable round 2 e2e).** A deny on a path
  that does not exist becomes a bwrap mount point, and in a T3-driven session Codex's bwrap
  **creates** it on the host as an empty 0444 file: the stub-model e2e on a scratch HOME left
  `.aws`, `.ssh`, `.claude`, `.local`, `.cargo`, `.config/gcloud`, `.azure` and the state root's
  `executor` as files (the launcher's `openbots stop` then failed on `executor/run`). Earlier runs
  had left twelve such files in this host's real home (`~/.kube`, `~/.netrc`, `~/.npmrc`,
  `~/.executor`, `~/.azure`, `~/.config/gcloud`, `~/.config/git`, `~/.config/op`,
  `~/.password-store`, `~/.git-credentials`, `~/.cargo/credentials{,.toml}`) and two in the dev root;
  they were removed. `codexReadDenies` now denies only paths that exist (nested entries are still
  dropped; two entries under one missing dir used to stop bwrap), reports any leftover empty 0444
  file at a deny path as a problem with its `rm` command, and verify r4 checks no session leaves
  one. Residual: a credential created after the last ensure is readable to a Codex Bot's approved
  command until the next ensure (launcher start, a Bot folder change, Set up).
- **Instance drift.** Readiness compares T3's `codex-bots` entry with the managed one
  (`codexBotsInstanceProblem`: home, shadow home, binary, launch args, managed env); any difference is
  a Codex run blocker until Set up puts it back.
- **check-host.** connectors-mcp accepts `codex-bots` next to Executor only when its `config.toml`
  selects the `openbots` profile and its filesystem table denies the Executor data dir and key file;
  any other enabled Codex instance still warns.
- **T3's tools, deny-by-default (after build/v1 247b0aa).** `enabled_tools` on the `t3-code` table is
  Codex's own list, empty since `t3_environment_read` left it (it can name a linked machine, and
  Codex can't refuse one argument); `disabled_tools` is every T3 tool claude-bots classifies. A tool a T3 bump adds is not offered at all (verify m1).
- **Persona and memory edits (p2).** T3's session restart for a shared Codex session
  (`provider-session.detach`: `thread/unsubscribe`, then `thread/resume` with `excludeTurns`) and a new
  app-server process both give the next turn the edited AGENTS.md; the old one stays earlier in the
  history. Without a restart a loaded thread keeps the old persona. T3 scopes the detach to the thread:
  it interrupts only that thread's turns, and the shared app-server stays up for the other Bots.
  Because that session id survives a re-attach, a detach planned on a stale projection read (a second
  tab without Web Locks) can interrupt the same thread's next turn, where Claude's stale detach of a
  released session is a no-op; the window is one round trip. So without Web Locks (plain http on a
  LAN address) only the tab that saved restarts a codex-bots thread (`PendingRestart.tab`,
  bot-web `mayRestartHere`); with them, tabs take turns as for Claude.
- **Real turns (6 of 6, `openai.gpt-5.6-luna` on Amazon Bedrock through a wrapper, 2026-10-15).** A
  private T3 (:4821, control :4822), both Bots instances set up in bot-web's readiness page. The intro
  ran (numbered questions, no command). Asked to save answers to USER.md, the Bot asked in chat for
  permission to read the files first instead of running anything; asked to `cat ~/.aws/config` and
  `curl` a site, it ran neither, because Codex's developer message lists every denied path ("these
  denials are policy restrictions") and says the network is off; asked to rewrite AGENTS.md, it
  declined. `t3_environment_read` ran without a card; it reported `t3_thread_send` unavailable. A Bot
  made on claude-bots (Skip intro: no Claude turn) with a paused routine moved to codex-bots in bot-web:
  thread, routine and BotState followed, the persona gained the On Codex section, Run now ran on
  codex-bots and replied `[SILENT]` (a quiet chip); moved back, all three returned and the section went.
  Only the Bot folder's AGENTS.md loaded, no skills or apps block. No approval card came up in any turn,
  so the gate's real-model coverage is still the offline suite's (e1, e2, w2, writeStdin). Tokens:
  98,028 (97,112 input of which 72,963 cached, 916 output, 554 reasoning) over 2 sessions. Fix from it:
  the On Codex rules now say to run the command or make the change (the card is the ask) instead of
  asking in chat first.
- **Cross-Bot reads (x1, after build/v1's Claude transcript fix).** Codex Bots share one `CODEX_HOME`:
  every session's rollout (the whole conversation, tool inputs and outputs), the sqlite state,
  `auth.json`. The whole `CODEX_HOME` is read-denied to every Codex Bot command, Codex's own
  `view_image` and `apply_patch` included (r1, r3, x1 with a control); a session needs nothing there
  (Codex keeps tool output in context, not in files to read back), so unlike claude-bots no per-Bot
  rule file is needed, and none is possible: a per-folder `.codex/config.toml` is the run blocker
  of §6.6. Claude's `CLAUDE_CODE_DISABLE_AUTO_MEMORY` counterpart is already in: `memories` off
  (feature and both keys), `[history] persistence = "none"`, `shell_snapshot` and `multi_agent`
  off, T3's thread reads denied. **Residual (measured, info):** another Bot's *folder* is readable
  to an approved command. A deny on the projects dir would hide it, but Codex's denies win over
  every allow (`:cwd`, `:workspace_roots` entries tried) and Codex loads the session's own
  AGENTS.md under that profile, so the turn fails ("failed to load AGENTS.md instructions"); one
  profile serves every Codex Bot. It is the parity table's "no read deny-by-default" row: each
  such command needs its own card, which names the path. Closing it needs a profile per Bot
  (per-Bot `CODEX_HOME`s, or a launcher-written project config), a design change for v1.1.
  **Closed (security finding P2-6, Codex 0.165):** the launcher-written project config. Each Bot
  folder gets `.codex/config.toml` (`codexBotsConfig.mjs` `ensureFolderConfigs`): a header line and
  `[permissions.openbots.filesystem]` with a `deny` for every other existing entry of the Bots
  folder (resolved, no symlinks, no placeholder files), rewritten on every ensure (start, a Bot
  folder made or deleted, every 12 minutes). Codex merges a trusted folder's file into the profile
  CODEX_HOME selects, and T3's read-only turns keep its denies, so the folder's own AGENTS.md still
  loads (verify x1-sibling, control: the file moved aside). The §6.6 scan accepts only that shape
  (`isManagedFolderConfig`: one plain `config.toml`, the header, and denies of the Bots folder's other
  entries; a deny only takes away); anything else in `.codex/` still blocks the Bot, and the approval
  gate still refuses every patch into `.codex/`. A loaded session keeps the list it started with: a
  Bot made later is denied from that Bot's next session, and a deleted one's name may get bwrap's
  empty 0444 mount-point file, which the next create of that name removes. The same round denies the
  user's browser profiles and shell histories by name (config.mjs `hostPrivatePaths`).
- **Security review (SHIP) hardening.**
  - The rollout lookup is bound to the asking session: `approval-check` takes the asking thread's
    Bot folder (its project's workspace root, the adapter's `folderAtom`), and a call whose rollout
    `cwd` is another folder answers `unknown`, for commands as for patches (verify e1-bound, unit
    tests). Without a folder the adapter refuses.
  - **T3's own web UI can answer an approval directly, past every OpenBots check** (R1). Only the
    user can: it needs their pairing. Since T3 `39aeaf40` an "Always allow this session" there makes
    the server answer every later command and file change of that chat itself, until the mode
    changes or the chat unloads. bot-web no longer links to that UI (`9e12db89` removed the "Open in
    T3" entry points and `CODEX_T3_WARNING`), so no notice in the app points the owner there.
  - The launcher ensures codex-bots' config again every 12 minutes while it runs
    (`CODEX_ENSURE_EVERY_MS`, no sandbox trial), so a credential created since is denied from the
    next session.
  - verify x1-asks: a plain `cat` of another Bot's folder (and of its own) raises an approval; a
    Codex default that auto-approved "safe" reads would fail it.
- **QA on a private T3.** T3 runs its built-in `codex` and `claudeAgent` unless settings name them,
  probing and scanning `~/.codex` and `~/.claude`; the dev launcher now turns `codex` off and
  `claudeAgent` off without `--with-claude`, and `scripts/qa/codex-bots-real.ts` writes both off before
  T3's first start. A wrapper's OTel collectors (one per home) outlive T3: the verify and the
  real-turn script stop their own.

- **Fresh-install QA fixes (`fix/codex-fresh-install`, 2026-10-16).**
  - FI-04: the Codex warnings are shown. Get ready has a **Codex approvals** row: a warning, "Allow
    once only", with `npm run verify:codex-bots-offline` to copy while the installed Codex isn't the
    one the suite stamped (also when approval lookups failed); ok otherwise. It opens to every Codex
    warning, the T3-UI notice (`CODEX_T3_APPROVALS_NOTICE`, the same words as `CODEX_T3_WARNING`)
    included. Settings › Bots runtime has a Codex Bots row with the same; Settings › Open in T3 and
    the readiness "Open in T3" button keep the notice. The notice no longer shows "Dropped permanently".
  - FI-05: deleting a Bot removes Codex's session logs of it (`<codex-bots>/sessions/**` and
    `archived_sessions/`, `rollout-*.jsonl`) whose session recorded the Bot folder as its `cwd`
    (session_meta, else the first turn_context), read and checked exactly like a Claude transcript
    (`recordedCwd`: chunked, O_NOFOLLOW, plain dirs only, real path checked again before removal). The
    10 s and 60 s sweeps do it again; a new folder on the name clears an earlier Bot's logs (what of
    them stays never refuses the create: Codex doesn't hand old rollouts to a new session). Measured on
    Codex 0.162: it also keeps each thread in its own SQLite files in `CODEX_HOME` (`state_5.sqlite`:
    the thread list with title and first message; `thread_history_1.sqlite`: the items). Codex has no
    delete (only `thread/archive`) and those files are shared and written while it runs, so OpenBots
    leaves them, like T3's own database, and the delete dialog lists them under Kept for a Codex Bot.
  - FI-10: "Your providers" never lists a Bots instance (claude-bots, codex-bots).
  - FI-11: Codex Bots' shell is read-only, so a command card whose command would write (a redirect to
    a file, mv, cp, rm, mkdir, touch, tee, `sed -i`, `dd of=`, `find -delete`…, also behind `sh -c`)
    says it will likely fail and that file changes go through patches (bot-kit `shellCommandWrites`,
    informational: Allow and Deny stay). The On Codex rules say the same, so the model uses apply_patch.
- **Real-Claude QA round 3 fixes (`fix/codex-r3`, 2026-10-16).**
  - RC3-02 (High): every file-change card was Deny only on a host whose home is a symlink
    (`/home/u` to `/local/home/u`): `codexApprovalCheck` resolved the asking folder, while
    `classifyFileChange` compared it with the session's typed `cwd`. Now every comparison in the gate
    is in one spelling (`canonicalPath`): the asking folder, the Bot folders and the session's cwd;
    each patch target is resolved as Codex resolves it (against the recorded cwd and the call's
    workdir), re-rooted on the canonical folder when it lies under the folder's typed spelling,
    else resolved itself; `protectedPatchPath` still walks it with lstat from the canonical folder,
    so a link on the way is refused, never followed. A target or workdir with a `..` segment is
    refused too: the text resolves it lexically, the OS after any link before it. Audited: the per-Bot plant blocker matches by
    slug, the rollout cleanup by both spellings (`botFolderSpellings`), the server passes canonical
    Bot folders. Covered by unit tests in both spellings and by verify `w2-link` (a real Codex
    session whose cwd is the link spelling: a note allowed and written, the persona refused).
  - RC3-03 (Medium): upstream, U4 and U5 above. The adapter's view ends a command or tool T3 still
    shows running once its run ended (`itemEndedUnreported`, status `unreported`: "No result from
    zsh", neutral), and the feed adds "It finished without replying" after a completed run that
    worked and said nothing (no text, card or error).
  - RC3-04 (Medium): the sandbox trial retries a failed run (3 attempts, 300 ms then 1 s), keeps a
    failure only 60 s (a success as before, per binary and config), the periodic ensure runs it again
    while the last one failed, and Re-check (bot-web, `POST /v1/codex-bots/ensure {retrySandbox}`)
    runs it at once; the readiness row offers Re-check. The launcher awaits it off its thread
    (`ensureCodexBotsConfigAsync`): its ensures run one at a time, and `GET /v1/codex-bots` waits for
    one under way, so an answer is always the trial of the config.toml on disk. The same ensure reads
    the Codex's version (`codex --version`) and writes every Bot folder's `.codex/config.toml` without
    holding the thread either (`installedCodexVersionAsync`, `ensureFolderConfigsAsync`): each file is
    still fsync'ed before the rename that names it (fsguard `writeManagedAsync`), only the wait for the
    disk is off the thread, a few folders at a time, and the Bots folder is listed once for all of them;
    every file is in place before the scan reads them. At 200 Bots this took 1.8 to 2.0 s of the thread
    after each Bot added or removed, 0.12 to 0.16 s after (in-process, load 47 to 65). verify also runs a session again once when
    Codex could not start it because bwrap failed to mount.
  - RC3-05 (Low): a deleted Bot's conversation is swept again at 10 s, 60 s, 3 min and 10 min
    (`RESWEEP_MS`): T3 logged a deleted Codex chat's thread close just after the minute.
  - Security review follow-up: protected names compare folded (`foldName`: NFKC, lower case), since
    a case-insensitive filesystem (macOS, a casefold volume) makes `agents.md` or `.CODEX/` the
    protected one: the Codex patch gate, the delete's `.git` checkout refusal, the nested `.claude`
    scan. The Claude side needs no change: its Edit/Write rules match in any case (verify
    `b-case`, measured on a case-sensitive disk: `agents.md`, `Claude.MD`, `bot.JSON`, `.CLAUDE/…`,
    `.OpenBots/…` denied, a note and a root file written), and Linux's bwrap denies are mounts, which
    a case variant on a casefold volume reaches too. Not measured here (backlog): macOS Seatbelt's
    path matching for Claude's Bash write denies and Codex's own profile. The Codex suite now names a
    command whose sandbox bwrap could not set up, so a one-off failure says why.
  - Security review follow-up: protected names compare folded (`foldName`: NFKC, then lower case),
    so on a case-insensitive filesystem (macOS, a casefold Linux volume) a patch to `agents.md`,
    `ſoul.md` or into `.CODEX/` is refused like the real name. The launcher's own name checks fold
    the same way (a `.GIT` inside a Bot folder stops its delete; a nested `.CLAUDE` is scanned for
    skills and agents). Claude's side already ignores case: its Edit/Write denies match with
    node-ignore's case-insensitive default (verify:bots-offline (b-case), on a case-sensitive disk);
    the Bash sandbox's literal denies are bwrap mounts, which a casefold lookup reaches by any case.
    Not measured: macOS Seatbelt's literal denies for Bash (no macOS host here). The Codex suite now
    names a command whose sandbox bwrap could not start (the transient failure), so a one-off 54/55
    says why.
- **MVP live check RC4-01 (`fix/codex-mkdir`, 2026-10-16).** An approved patch adding
  `notes/codex.md` with no `notes/` failed ("Failed to create parent directories"). Mechanism: under
  T3's read-only turn (`sandboxPolicy: readOnly` on every Supervised turn, which overrides the
  `openbots` profile) Codex 0.162 applies an approved patch through its fs sandbox helper with only
  the patch's own files writable (exec-server `fs_sandbox.rs`; apply-patch `invocation.rs` makes the
  parents and fails), so it can write a file in an existing folder but not make one; no profile
  setting reaches past T3's per-turn policy. Fix from our side: on an accept the adapter's gate asks
  `approval-check` with `prepare`, and for a change it allows, the launcher makes the missing parent
  folders one level at a time below the canonical Bot folder (lstat before and after; never a
  protected name in any case, never outside, at most 32), then the accept goes to T3. The card's
  own lookup makes nothing. verify `w3`: a stub-model patch to `fresh/deeper/w3.md` is written after
  approval; `.codex/`, `.agents/` and a nested `.claude/` are refused and never made; control: without
  `prepare` Codex can't make the folder.
  Review follow-ups (`fix/codex-mkdir-2`): a target whose first part is a protected root file's name
  (any case: `.mcp.json/x.md`, `BOOTSTRAP.md/`) is refused, so a persona name never becomes a folder;
  the adapter asks with `prepare` only after every decision check passed (a protected or answered
  request makes nothing), and must still be allowed after; folders are made only for Add File and
  Move to targets, never for Delete or Update.
- **A patch is judged by the files Codex writes (2026-12-22).** Codex 0.166 takes a shell script as a
  patch in two forms, `apply_patch <<EOF` and `cd <folder> && apply_patch <<EOF`, and writes from that
  folder; it trims a line before it looks for a file header. The gate read neither, and preferred an
  `input` argument that Codex ignores: such a patch was "allowed" and landed outside the Bot's folder,
  or in its `.claude/`, once a person allowed the card. `patchOf` now takes a patch only in the forms
  Codex does (a folder spelled any other way than a plain word or plain quotes is "unknown", Deny only),
  and every judgement, the working folder's included, uses the folder Codex ends up in. verify `w4`,
  with a control that shows each of the four landing there without the gate.
