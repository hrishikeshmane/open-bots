# 04 - T3 Code server core: running it headless as a bot backend

Research date: 2026-10-14. Source: `pingdotgg/t3code` at commit `85272ee` (MIT), cloned read-only at
`~/.t3/scratch/opne-bots-src/t3code`. All paths below are relative to that clone.
Nothing was installed, built, or run. All findings come from reading the source.

> **2026-11-09:** OpenBots took option (B) of §6, but not through the user's installed `t3`. The launcher runs its own copy of an unmodified T3 release, pinned by sha256 in `t3-pin.json`, on its own port (4773) and home; see AGENTS.md "Don't disrupt the user's T3".

Scope: the server core (`apps/server`, `packages/contracts`, provider packages), plus enough of the
auth and remote layer to explain how a bot client reaches it. Scheduling, MCP, secrets, and
notifications (teammate a) and web, client-runtime, and mobile (teammate b) are covered only where
the core depends on them.

---

## TL;DR

- **T3 Code is a headless-capable Node 24 server.** It is Effect v4 and TypeScript, stores state in
  SQLite through `node:sqlite`, and serves the web client from its own origin. `t3 serve` runs it
  with no browser and prints a pairing URL plus a QR code. It runs as-is on a Linux VM. Electron is
  optional; the desktop app only wraps the same server.
- **The domain is event-sourced.** Projects contain threads, threads contain runs (turns), and runs
  contain an execution-node tree. The orchestrator is pure and commits events, projections,
  receipts, and outbox effects in one SQLite transaction. An effect worker then starts provider
  turns. Turns are owned by the server, run concurrently across threads, and survive browser
  disconnects. After a server restart they auto-continue, up to 3 times in a row.
- **A project is just a directory; Git is optional.** A built-in **Scratch ("No project")** project
  already gives each thread its own non-Git folder under `~/.t3/scratch/`. Checkpoints become no-ops
  outside Git. That is about 80% of an "assistant workspace".
- **Providers use the user's own CLI login.** Claude goes through `@anthropic-ai/claude-agent-sdk`
  running the user's installed `claude` binary; Codex goes through `codex app-server` JSON-RPC. T3
  already appends its own instructions to every session and injects its own MCP server (`t3-code`)
  into every session. There is **no user-facing per-thread or per-project system prompt or persona
  setting today**. The cheapest persona and memory mechanism needs zero server changes: put
  `CLAUDE.md` / `AGENTS.md` / skills in the project directory.
- **Clients have three ways to drive it:**
  1. WebSocket Effect-RPC (`/ws`; `orchestration.dispatchCommand`, `launchThread`,
     `subscribeThread`, ...).
  2. An HTTP snapshot API.
  3. A full **MCP endpoint (`/mcp`, OAuth)** with roughly 80 tools: `t3_thread_launch`,
     `t3_thread_send`, `t3_thread_wait`, `t3_pending_request_respond`, `schedule_task`, ...
  `t3 auth session issue` mints scoped bearer tokens for headless clients.
- **Recommendation:**
  - **Now: option B.** Run the stock `t3` as a sidecar, connect a separate `open-bots` gateway and
    bot UI through scoped bearer and WebSocket, or through MCP, and build the assistant workspace
    from files on disk.
  - **Later: option A, a thin fork.** Fork only when there is a real gap, keep the patch set small,
    and rebase often. Candidate gaps: a persona field, channel-origin metadata, and hiding coding
    UI.
  - **Option C does not exist yet.** There is no plugin system, but an upstream-friendly
    instructions field is a reasonable PR to propose.
  - **Churn is extreme.** About 50 commits land per day (the shallow clone holds only the last 50,
    all within roughly 24 hours, and PR numbers have passed #19,200), so a deep fork would rot
    within weeks.

---

## 1. Monorepo map, runtime, startup, packaging

### 1.1 Apps and packages

| Path | npm name | One-liner |
| --- | --- | --- |
| `apps/server` | **`t3`** (the only non-private package) | The product. Node HTTP/WebSocket server: orchestration, providers, auth, MCP, Git, terminals, preview browser, scheduled tasks. The `t3` CLI binary. |
| `apps/web` | `@t3tools/web` (private) | React/Vite UI. Bundled into `apps/server/dist/client` and served by the server. Also hosted at app.t3.codes. |
| `apps/desktop` | `@t3tools/desktop` | Electron shell around web; launches a bundled server; SSH remotes. |
| `apps/mobile` | `@t3tools/mobile` | React Native (iOS/Android) client for any T3 server. |
| `apps/marketing` | `@t3tools/marketing` | t3.codes site. |
| `packages/contracts` | `@t3tools/contracts` | Effect `Schema` contracts: RPC (`rpc.ts`, about 2,000 lines), orchestration V2 (`orchestrationV2.ts`, about 3,850 lines), settings, auth, MCP. Exports raw `.ts` (`package.json` `exports` point at `src/`). |
| `packages/shared` | `@t3tools/shared` | Runtime utilities with subpath exports: `node:sqlite` Effect client, DPoP, relay client, net. |
| `packages/client-runtime` | `@t3tools/client-runtime` | Connection, auth, RPC, and state logic shared by web and mobile. |
| `packages/provider-core` | `@t3tools/provider-core` | Provider adapter/driver interfaces, `IdAllocator`, MCP session plumbing, runtime/orchestration instruction text. |
| `packages/provider-{cursor,grok,opencode,pi,muse,acp,acp-registry}` | | Per-provider drivers and adapters (Claude, Codex, and Antigravity live in `apps/server/src/provider` + `orchestration-v2/Adapters`). |
| `packages/effect-codex-app-server` | `effect-codex-app-server` | Effect client for Codex's `app-server` JSON-RPC protocol. |
| `packages/effect-acp` | `effect-acp` | Effect client for the Agent Client Protocol (ACP). |
| `packages/source-control-*` | | GitHub, GitLab, Bitbucket, Azure DevOps, Forgejo, and GitCafe PR integrations. |
| `packages/ssh`, `packages/tailscale` | | Desktop SSH tunnel launcher; `tailscale serve` helper. |
| `infra/relay` | | T3 Connect relay (Cloudflare Worker + Tunnels + Clerk + PlanetScale), deployed with Alchemy. |
| `native/*` | | Optional Rust/C helpers (resource monitor, screen-capture "snap-shot", libghostty-vt). |

Dependency direction:
`contracts <- shared <- provider-core <- provider-* / source-control-* <- apps/server`, and
`contracts <- shared <- client-runtime <- web / mobile / desktop`. The server lists `contracts`,
`shared`, and `web` as **devDependencies** because they are bundled into `dist/bin.mjs`
(`apps/server/package.json`, `apps/server/vite.config.ts:7-18`).

### 1.2 Runtime and storage

- **Node.js**
  - Server `engines.node` is `^22.16 || ^23.11 || >=24.10` (`apps/server/package.json`); the
    monorepo pins `^24.13.1`.
  - The packaged CLI is a **Node single-executable (SEA)** that embeds Node 26.8.2
    (`apps/server/vite.config.ts:41`). Bun is used only by two fixture-recording scripts.
- **Effect v4.0.2** (`pnpm-workspace.yaml:56`); `effect/rpc`, `effect/http`, `effect/sql`, `effect/cli`.
- **SQLite through the built-in `node:sqlite` `DatabaseSync`** (`packages/shared/src/nodeSqliteClient.ts:1-7,116`)
  - WAL, `synchronous=NORMAL`, `busy_timeout=5000` because the CLI and server write from separate
    processes (`apps/server/src/persistence/Sqlite.ts:15-37`).
  - 62 migrations (`apps/server/src/persistence/Migrations/`).
- **Data directory ("T3 home")**: `~/.t3` by default (`apps/server/src/os-jank.ts:105-111`), or
  `--base-dir` / `T3CODE_HOME`. Derived paths (`apps/server/src/config.ts:134-169`):

  | Path | What it holds |
  | --- | --- |
  | `~/.t3/userdata/statev2.sqlite` | The database |
  | `~/.t3/userdata/settings.json` | Server settings and provider instances |
  | `~/.t3/userdata/secrets/` | Secrets: 0700 directory, 0600 files, signing key |
  | `~/.t3/userdata/attachments/` | Attachments |
  | `~/.t3/userdata/logs/` | Server trace, provider events NDJSON, terminals |
  | `~/.t3/userdata/server-runtime.json` | PID and origin of the running server |
  | `~/.t3/worktrees/` | Worktrees |
  | `~/.t3/caches/` | Caches |
  | `~/.t3/scratch/` | Scratch threads |
  | `~/.t3/projects/<slug>` | Named projects |

  Dev mode uses `dev/` instead of `userdata/`.

### 1.3 How the server starts

1. `apps/server/src/bin.ts` is a thin entry. It fast-paths `acp-mcp-bridge` / `acp-mcp-call`
   (spawned by ACP agents per tool call) and otherwise imports `binCli.ts`.
   `entrypoint.ts` handles `import.meta.main` on older Node versions and npm symlinks.
2. `apps/server/src/binCli.ts:57-94` builds the `effect/cli` command tree: `t3` (default = run
   server), `start`, `serve`, `pair`, `auth`, `project`, `service`, `update`, `uninstall`, `connect`,
   `trace`, `triage`, `theme`, `browser`, `app`, ...
3. `apps/server/src/cli/server.ts` handles three ways to start:
   - `t3 [cwd]` / `t3 start`: browser presentation, refuses to start if a server is already running.
   - `t3 serve`: `startupPresentation: "headless"`, `noBrowser` forced, no auto-project from cwd
     (`cli/server.ts:60-70`).
4. `apps/server/src/cli/config.ts:253-485` (`resolveServerConfig`) merges CLI flags, environment
   variables, and the desktop bootstrap file descriptor. The precedence is:
   flags > env > desktop bootstrap > defaults.
5. `apps/server/src/server.ts` is about 1,100 lines of Effect `Layer` wiring:
   - It composes persistence, auth, VCS, terminal, preview, providers, the orchestration V2
     runtime, workers (thread settlement, PR sync, storage cleanup, usage), and routes: the HTTP
     API, `/ws`, `/mcp`, static files, attachments, and webhooks (`server.ts:696-744`).
   - `NodeHttpServer` binds `config.host ?? "127.0.0.1"` (`server.ts:286-301`). It speaks
     **plain HTTP only** (no TLS anywhere in `apps/server/src`).
6. `apps/server/src/serverRuntimeStartup.ts` handles readiness:
   - Runs `ProviderRuntimeRecovery.recover` and recovers delegated tasks (`:518-521`).
   - Optionally auto-bootstraps a project from the cwd (`:270`, `:531`).
   - In headless mode, prints the access info: `T3 Code server is ready.`, connection string,
     token, pairing URL, and a QR code (`startupAccess.ts:122-131`, `serverRuntimeStartup.ts:588-594`).
   - HTTP routes wait on `awaitCommandReady` (`server.ts:688-694`).

**Flags and environment variables** (`apps/server/src/cli/config.ts:28-200`):

| Flag | Environment variable | Default / notes |
| --- | --- | --- |
| `--mode web\|desktop` | `T3CODE_MODE` | |
| `--port` | `T3CODE_PORT` | First free port from 3773 |
| `--host` | `T3CODE_HOST` | Unset, so loopback |
| `--base-dir` | `T3CODE_HOME` | `~/.t3` |
| `--no-browser` | `T3CODE_NO_BROWSER` | |
| `--auto-bootstrap-project-from-cwd` | `T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD` | |
| `--tailscale-serve`, `--tailscale-serve-port` | `T3CODE_TAILSCALE_SERVE`, `T3CODE_TAILSCALE_SERVE_PORT` | |
| `--log-websocket-events` | `T3CODE_LOG_WS_EVENTS` | |
| `--dev-url` | `VITE_DEV_SERVER_URL` | |
| `--bootstrap-fd` | `T3CODE_BOOTSTRAP_FD` | Desktop bootstrap |

Other environment variables:
- Logging, tracing, and OTLP: `T3CODE_LOG_LEVEL`, `T3CODE_TRACE_*`, `T3CODE_OTLP_*`.
- `T3CODE_TELEMETRY_ENABLED`: PostHog, **on by default**
  (`apps/server/src/telemetry/AnalyticsService.ts:76`).

### 1.4 Packaging and install

- **CLI install**: `curl -fsSL https://t3.codes/install.sh | sh` puts a `t3` SEA binary in
  `~/.local/bin` (`docs/user/install.md`). The binary ships for darwin-arm64, linux-x64,
  linux-arm64, win32-x64, and win32-arm64 (`packages/shared/src/cliRelease.ts:22-28`); there is no
  Intel Mac binary.
- **npm**: `npx t3@latest` / `npm i -g t3` installs a **launcher** package `t3` whose
  `optionalDependencies` are per-platform `@t3code/t3-<platform>` packages holding the same SEA
  archive (`scripts/build-npm-platform-packages.ts:1-21`, `.github/workflows/release.yml:695-757`).
- **Nothing else is published.** `@t3tools/contracts`, `client-runtime`, `shared`, and
  `provider-*` are all `"private": true`, and contracts exports raw `.ts`. **There is no published
  SDK.**
- The web client is staged into the archive under `client/` (`scripts/build-cli-archive.ts:488-510`)
  and resolved at runtime by `resolveStaticDir` (`apps/server/src/config.ts:255-274`).
- **Background service**: `t3 service install` creates a systemd **user** unit `t3code.service`
  with `Restart=always` and enables lingering (`apps/server/src/cloud/bootService.ts:91-131,707-741`).
  It runs `t3 __service-launcher`, which runs `t3 serve` bound to loopback. Use a systemd drop-in
  to set `T3CODE_TAILSCALE_SERVE=true` or `T3CODE_HOST`.
- **From source**: `vp i && vp run build:desktop && node apps/server/dist/bin.mjs`
  (`docs/user/install.md`).

### 1.5 Headless on a Linux VM, web client only?

**Yes, fully supported.** Run `t3 serve` (or `t3 service install`) on the VM. The same process
serves the SPA (`ServerHttp.layerStaticAndDevRoute`), the HTTP API, `/ws`, and `/mcp`. Electron is
not involved.

You need the following on the VM:
- `claude` and/or `codex` installed and logged in as the same Unix user.
- `git` (optional; Scratch works without it, see `ManagedProjectFolders.ts:274-292`).
- Network egress to GitHub only for optional features: the model manifest refresh from
  `raw.githubusercontent.com` (`provider/ModelManifest.ts:40`), `t3 update`, and the headless
  Chrome download used by the preview tools.

---

## 2. Domain model

### 2.1 Entities (`packages/contracts/src/orchestrationV2.ts`, `project.ts`)

| Entity | Contract | Notes |
| --- | --- | --- |
| **Environment** | `ServerEnvironment`, descriptor at `GET /.well-known/t3/environment` (`environmentHttp.ts:450`) | One running server and the machine, credentials, and state it owns. Has a stable `environment-id` file. |
| **Project** | `Project` / `OrchestrationProjectShell` (`project.ts:165-181`, `orchestrationProject.ts:9-27`) | `{id, title, workspaceRoot, repositoryIdentity?, defaultModelSelection, scripts[], icon, autoPull, ...}`. Created via `project.create` (`project.ts:199-238`) with `createWorkspaceRootIfMissing`. **No Git requirement**: `repositoryIdentity` is optional enrichment. |
| **AppThread** | `OrchestrationV2AppThread` (`orchestrationV2.ts:364-442`) | `{projectId, title, providerInstanceId, modelSelection, runtimeMode, interactionMode, branch, worktreePath, activeProviderThreadId, lineage, forkedFrom, archived/settled/snoozed/pinned..., deletedAt}`. |
| **Run** (= turn) | `OrchestrationV2Run` (`:543-589`) | Counted user-visible turn. Status: queued, starting, running, waiting, completed, interrupted, failed, cancelled, rolled_back. |
| RunAttempt | `:601-624` | Retries, steering restarts, provider recovery. |
| ExecutionNode | `:626-665` | Tree inside a run: root_turn, assistant_message, reasoning, tool_call, approval_request, user_input_request, subagent, ... |
| ProviderSession / ProviderThread / ProviderTurn | `:812-1093` | Provider-native handles. **App IDs are primary; provider IDs are references.** |
| RuntimeRequest | `:1114-1134` | Pending approval or user-input callback. `responseCapability` says whether it is still answerable after a restart. |
| ConversationMessage | `:1204-1229` | Message projection, with `createdBy` (`user`/`agent`/`system`) and `creationSource`. |
| TurnItem | `:1463-1669` | Ordered render stream: `user_message`, `assistant_message`, `reasoning`, `proposed_plan`, `todo_list`, `user_input_request`, `file_change`, `command_execution`, `file_search`, `web_search`, `approval_request`, `checkpoint`, `error`, `compaction`, `handoff`, `fork`, `subagent`, `dynamic_tool`, `notification`, `secret_request`, ... |
| Checkpoint / CheckpointScope | `:797-810`, `:1293-1307` | Hidden Git refs per run; used for diffs and rollback. |
| ContextTransfer / ContextHandoff | `:166-191`, `:1009-1054` | Forks, provider switching, merge-back, subagent transfer. |

Domain events (`:1736-1874`) are mostly **whole-entity upserts**. Examples: `thread.created`,
`thread.*`, `run.created` / `run.updated`, `node.updated`, `message.updated`, `turn-item.updated`,
`runtime-request.updated`, `checkpoint.captured`, `context-transfer.*`. A third-party client can
therefore maintain state with "replace by ID".

Commands (`OrchestrationV2Command`, `:2703-3156`) number about 60. The ones that matter for a bot:
- **Thread lifecycle**: `thread.create`, `thread.archive`, `thread.delete`, `thread.settle`,
  `thread.snooze`, `thread.pin`, `thread.visit`, `thread.mark-unread`.
- **Thread settings**: `thread.runtime-mode.set`, `thread.model-selection.set`.
- **Messages and runs**:
  - `message.dispatch` (`:2929-2967`) takes `dispatchMode`, one of `start_immediately`,
    `queue_after_active`, `steer_active`, `restart_active`, or `defer_start`. It also takes
    optional `scheduledTaskId`, `notification`, and `senderThreadId`.
  - `run.interrupt` (`:3011-3022`)
  - `queued-run.*`
  - `runtime-request.respond` (`:3059-3067`), with `decision` or `answers`
  - `thread.user-input.dismiss`
- **History**: `checkpoint.rollback`, `thread.fork`, `thread.merge_back`.
- **Delegation and providers**: `delegated_task.request`, `provider.switch`.

### 2.2 How orchestration-v2 processes commands (`apps/server/src/orchestration-v2/`)

```
client RPC / MCP tool / scheduled task / CLI
   -> ThreadMessageIntake / ThreadManagementService (shared app boundary for WS + MCP)
   -> OrchestratorV2.dispatch   (Orchestrator.ts, ~11.7k lines; pure decide, per-thread command lock)
        CommandPolicy (CommandPolicy.ts): resolves message dispatch -> start_run | steer_active |
          restart_active | queue_after_active | switch_provider, gated by provider capabilities
        DispatchModeLimit (DispatchModeLimit.ts): MCP callers can't touch threads above their mode
   -> EventSinkV2.writeWithEffects (EventSink.ts): ONE SQLite txn =
        orchestration_v2_events (+sequence) + orchestration_v2_projection_* + command receipt
        + orchestration_v2_effect_outbox rows
   -> post-commit PubSub -> ShellStream / ThreadStream subscribers (snapshot + cursor)
   -> OrchestrationEffectWorkerV2 (EffectWorker.ts; 4 concurrent claim loops, :839)
        provider-turn.start | .interrupt | .steer | .restart | provider-thread.rollback |
        provider-session.detach | provider-runtime.continue | checkpoint.capture (EffectOutbox.ts:33-139)
   -> ProviderTurnStartService -> ProviderSessionManager (open/reuse session, inject MCP creds)
        -> RunExecutionService.startRootRun: forkDetach a fiber that ingests provider events
           (RunExecutionService.ts:1382) -> ProviderEventIngestor -> EventSink (more events)
   -> RunFinalizationService / CheckpointCaptureService (post-turn work, separate milestone)
```

- **Idempotency**: duplicate `commandId`s replay the receipt (`OrchestratorCommandIdConflictError`,
  `canReplayCommandReceipt`, `Orchestrator.ts:236-262`). Dispatch returns the committed
  `sequence`, which clients use as a resume cursor (`OrchestrationV2DispatchCommandResult`, `:3327`).
- **Reads**: `ProjectionStore.ts` (about 6,650 lines) holds persisted projections, bounded
  snapshots, and history paging (`threadHistoryPaging.ts`).
- Tables (`persistence/Migrations/055_OrchestrationV2.ts` and later):
  - `orchestration_v2_events`
  - `orchestration_v2_command_receipts`
  - `orchestration_v2_effect_outbox`
  - `orchestration_v2_projection_{threads,runs,run_attempts,nodes,messages,turn_items,runtime_requests,provider_sessions,provider_threads,provider_turns,checkpoints,checkpoint_scopes,context_transfers,context_handoffs,plans,subagents}`
  - plus `projection_projects`, `scheduled_tasks`, `auth_sessions`, and `auth_pairing_links`.

### 2.3 Must a project be a Git repo? Can a thread have no repo?

**No, and yes.**

- `ProjectService` never checks for Git. Only `RepositoryIdentityResolver` enrichment and the VCS
  features use it.
- **Checkpoints silently no-op** when the cwd is not a Git repo
  (`orchestration-v2/CheckpointService.ts:262-273`): `isGitCheckpointable`, then early return.
- **A Scratch / "No project" project is built in**
  (`apps/server/src/project/ManagedProjectFolders.ts`):
  - `projects.ensureScratch` (`packages/contracts/src/rpc.ts:383`, `ws.ts:2615`) creates a project
    titled "No project" rooted at `<baseDir>/scratch` (`ManagedProjectFolders.ts:299-346`).
  - `ThreadLaunchService` gives each new Scratch thread **its own folder**,
    `<baseDir>/scratch/<date>-<words>-<id>`, as `existing_worktree` (`ThreadLaunchService.ts:857-875`,
    `ManagedProjectFolders.ts:358-380`).
  - Scratch is hidden when the base directory is itself inside a Git checkout
    (`ManagedProjectFolders.ts:274-292`).
  - Storage cleanup only reaps threads with a `branch`, so Scratch folders persist
    (`storageCleanup.ts:101-117`).
- **Named projects** (`projects.createNew`, `ManagedProjectFolders.ts:117-134`) go the other way:
  each one is a new Git repo with a README.
- **For open-bots**, the recommended shape is a fixed, **non-Git** directory such as
  `~/open-bots/assistant/`, registered as a normal project with `project.create`, and threads
  launched with `workspaceStrategy: {type: "root"}`.
  - Every thread then shares one cwd that holds the persona and memory files (see 3.4).
  - Checkpoint and diff work is skipped automatically.
  - Use Scratch-style per-thread folders only for isolated "task" threads.

---

## 3. Provider layer

### 3.1 Architecture

- **Driver**, per provider kind, is registered in `BUILT_IN_DRIVERS`
  (`apps/server/src/provider/builtInDrivers.ts:61-71`).
- **Provider instance** is one configured account or binary. It is stored under
  `settings.json` -> `providerInstances` (`packages/contracts/src/providerInstance.ts:104-131`,
  `settings.ts:1317-1319`).
  - Shape: `{driver, displayName?, environment?: [{name, value, sensitive}], enabled?, config?}`.
  - The `codex` and `claudeAgent` defaults exist without configuration; other drivers start
    disabled (`settings.ts:1368-1385`).
  - `ProviderInstanceRegistry` hot-rebuilds an instance when its settings change.
- **Adapter** (`ProviderAdapterV2`) translates the native protocol into a normalized
  `ProviderAdapterV2Event` union (`packages/provider-core/src/server/ProviderAdapter.ts:78-162`):
  `provider_turn.updated`, `message.updated`, `turn_item.updated`, `runtime_request.updated`,
  `plan.updated`, `turn.terminal`, ...
- **Pipeline** (`ProviderTurnStartService.ts:520-544`):
  1. `ProviderTurnStartService` resolves `RuntimePolicyV2`.
  2. `ProviderSessionManager.open` calls `prepareMcpSession` (`ProviderSessionManager.ts:2081`),
     then `adapter.openSession` (`:2101-2119`).
  3. `session.startTurn` runs.
  4. Events flow back into `ProviderEventIngestorV2` (`ProviderEventIngestor.ts:269,294`).

| Driver | Transport |
| --- | --- |
| **Claude** (`claudeAgent`) | `@anthropic-ai/claude-agent-sdk` `query()`, which spawns the **user's installed `claude` binary** (`pathToClaudeCodeExecutable`). Adapter: `orchestration-v2/Adapters/ClaudeAdapterV2.ts` (query runner `:669-800`, `query()` at `:719`, options builder `makeClaudeQueryOptions` `:948-1068`). The SDK's bundled platform binaries are excluded (`pnpm-workspace.yaml:204-209`). One CLI process per app thread; changing runtime mode reopens it (`:233-234`). |
| **Codex** (`codex`) | Spawns `codex app-server`; newline-delimited JSON-RPC over stdio through `packages/effect-codex-app-server` (`provider/codexLaunchArgs.ts:12-15`, `CodexAdapterV2.ts:1513-1571`). `thread/start` / `thread/resume` / `thread/fork` / `turn/start` (`:6224,6477-6513,7290`). Two modes: "existing" (CLI login) and "managed" (T3 runs its own ChatGPT OAuth, `CodexChatGptAuth.ts:33`). |
| Cursor | `@cursor/sdk` (`packages/provider-cursor`) |
| Grok, Antigravity, ACP registry | ACP over stdio (`packages/effect-acp`, `makeAcpAdapterV2`) |
| OpenCode | `opencode serve` + HTTP SDK |
| Pi | `pi --mode rpc` (JSONL) |
| Muse | `@muse-code/sdk` |

### 3.2 Auth: the user's own subscription login

**Claude**
- There is no in-app login. The signed-out hint says "run `claude auth login`"
  (`provider/Drivers/ClaudeHome.ts:81-90`).
- Status probe (`provider/ClaudeProvider.ts:491-694`):
  1. Runs `claude --version`.
  2. Starts an SDK probe with no prompt and reads `initializationResult().account`: email,
     subscriptionType, tokenSource, apiKeySource (`:374-452`).
  3. Treats `tokenSource:"none"` with no API key as unauthenticated (`:184-200`).
  - Results are cached for 5 minutes.
- **Multiple accounts**: each instance's `homePath` becomes `CLAUDE_CONFIG_DIR`; `HOME` is
  untouched so the keychain still works (`ClaudeHome.ts:18-64`).
- **API key / Bedrock**: set `ANTHROPIC_API_KEY` and similar variables in the instance's
  environment. Sensitive values go to `ServerSecretStore` (`docs/user/providers-claude.md`).

**Codex**
- "Existing" mode probes with a short-lived `codex app-server` under `CODEX_HOME`, sends
  `initialize`, then `account/read`. With no account it shows "Run `codex login`"
  (`provider/CodexProvider.ts:427-549,606-638`).
- **Multiple accounts**: a shared `CODEX_HOME` plus a per-account `shadowHomePath` that holds its
  own `auth.json`; shared directories are symlinked (`Drivers/CodexHomeLayout.ts:18-71`).

**Status delivery**
- `ServerProvider` snapshots (status ready/warning/error/disabled, plus auth email/type,
  `contracts/src/server.ts:53-79,246-320`) are refreshed about every 5 minutes.
- They are pushed to clients on the `subscribeServerConfig` stream (`ws.ts:2985-3032`).
- `server.refreshProviders` forces a refresh.

> For open-bots this means the user runs `claude auth login` or `codex login` once on the VM, as
> the same Unix user that runs `t3`. Nothing else is needed. The "BYO subscription" story works
> unchanged.

### 3.3 Per-session injection

| Knob | How it is set | Claude | Codex |
| --- | --- | --- | --- |
| Model | `ModelSelection {instanceId, model, options}` on the thread, per message, or `provider.switch` | `model: apiModelId`; effort, thinking, fast mode (`claudeModelOptions.ts:28-59`) | `model`, `effort` (`reasoningEffort`), `serviceTier` (`CodexAdapterV2.ts:740-805`, `codexModelOptions.ts:7-13`) |
| **Runtime mode** (`RuntimeMode = approval-required \| auto-accept-edits \| auto \| full-access`, default `full-access`, `contracts/src/providerPolicy.ts:25-32`) | `thread.runtime-mode.set`; unsupported modes fall back to `approval-required` (`RuntimePolicy.ts:76-85`) | `permissionMode`: `default`+`canUseTool`, `acceptEdits`+`canUseTool`, `auto`, `bypassPermissions` (`ClaudeAdapterV2.ts:1652-1742`) | `approvalPolicy`/reviewer/sandbox: `untrusted`/user/`readOnly`; `on-request`/user/`workspaceWrite`; `on-request`/`auto_review`/`workspaceWrite`; `never`/user/`dangerFullAccess` (`CodexAdapterV2.ts:676-715`), sent per `turn/start` |
| Interaction mode (`default \| plan`) | `thread.interaction-mode.set` | `permissionMode:"plan"` | `collaborationMode {mode:"plan", developer_instructions}` (`:777-789`) |
| **System prompt** | Not user-configurable | `systemPrompt: {type:"preset", preset:"claude_code", append: buildRuntimeInstructions(...) + T3_CODE_ORCHESTRATION_INSTRUCTIONS}` (`ClaudeAdapterV2.ts:1048-1055`) | No `baseInstructions`/`developerInstructions` on `thread/start`. T3 text goes in `turn/start.additionalContext` keys `t3_code_orchestration`, `t3_code_runtime`, `t3_code_tools` (`provider/CodexDeveloperInstructions.ts:196-224`), re-injected after compaction |
| **MCP servers** | T3 always injects its own `t3-code` HTTP MCP with a per-thread bearer credential (`ProviderSessionManager.ts:474-539`, `docs/orchestration-v2/orchestrator-mcp-server.md`) | `mcpServers["t3-code"] = {type:"http", url, headers}` + `allowedTools ["mcp__t3-code__*"]` (`ClaudeAdapterV2.ts:1070-1141`) | `config.mcp_servers["t3-code"] = {url, http_headers}` (`CodexAdapterV2.ts:1309-1344`), layered over the user's `config.toml` |
| User MCP and connectors | Not managed by T3; the CLI's own config applies | `.mcp.json` / `~/.claude.json` (settings sources are loaded, see below) | `~/.codex/config.toml` `[mcp_servers]` |
| Skills | Discovered and listed for the composer | `<CLAUDE_CONFIG_DIR>/skills`, `<cwd>/.claude/skills` (`Drivers/ClaudeSkills.ts:316-337`) | app-server `skills/list` (`CodexProvider.ts:507,559`) |
| cwd | `thread.worktreePath ?? project.workspaceRoot` (`RuntimePolicy.ts:103-127`) | `cwd` + `additionalDirectories: [cwd, attachmentsDir]` | `cwd` on `thread/start` and `turn/start` |
| Env | Host env + the instance's `environment[]` (`provider-core/src/server/instanceEnvironment.ts:7-24`) | + `CLAUDE_CONFIG_DIR` | + `CODEX_HOME` |
| Extra CLI args | Instance `launchArgs` | Passed as SDK `extraArgs` (`ClaudeAdapterV2.ts:975-1014`) | `T3CODE_CODEX_LAUNCH_ARGS` / launch args (`codexLaunchArgs.ts:3-8`) |

### 3.4 Can we inject a persona, custom system prompt, or memory per thread?

- **There is no setting today.** The only "instructions" fields in contracts are for git and PR
  text generation (`settings.ts:858-866,1277,1302`). `GitManager` reads `AGENTS.md`/`CLAUDE.md`
  only for commit and PR writing (`git/GitManager.ts:823-841`). The MCP `delegate_task` role is
  just prepended to the task text (`mcp/OrchestratorMcpService.ts:680-682`).
- **What works now, with zero code changes:**
  - **Claude**: `makeClaudeQueryOptions` never sets `settingSources` (grep confirms), and the SDK
    loads **all** sources when that option is omitted. The installed SDK typings say "When
    omitted, all sources are loaded ... Must include 'project' to load CLAUDE.md files".
    So `<cwd>/CLAUDE.md`, `<cwd>/.claude/settings.json`, `.claude/skills`, `.mcp.json`,
    hooks, and the user's `~/.claude/CLAUDE.md` all apply.
  - **Codex** reads `AGENTS.md` from the cwd chain and `CODEX_HOME` natively; T3 overrides
    nothing.
  - **Per-instance persona**: give a dedicated provider instance its own `homePath`
    (`CLAUDE_CONFIG_DIR` / `CODEX_HOME`) with a global `CLAUDE.md` / `AGENTS.md`, skills, and
    MCP config. Then pick that instance in the thread's `modelSelection.instanceId`. This gives a
    "bot persona instance" without touching the user's normal coding config.
  - **Per-thread persona**: run the thread in its own folder (`existing_worktree` /
    Scratch-style) that contains its own `CLAUDE.md` and `AGENTS.md`.
- **Where to add a real setting** (thin fork or upstream PR):
  1. Add the field to `ServerSettings` and `ProjectSettingsOverrides` (`settings.ts:1011`), or to
     the thread.
  2. Resolve it in `RuntimePolicyV2.resolve` (`RuntimePolicy.ts:97-133`) and carry it in
     `ProviderAdapterV2RuntimePolicy` (`ProviderAdapter.ts:47-54`).
  3. **Claude**: extend `systemPrompt.append` (`ClaudeAdapterV2.ts:1048-1055`) and include it in
     the process-reuse key (`:8296-8301`). Otherwise a changed prompt will not affect a live
     process.
  4. **Codex**: add an `additionalContext` key in `buildCodexAdditionalContext`
     (`CodexDeveloperInstructions.ts:205-224`); it survives compaction. Or set
     `developerInstructions` / `baseInstructions` on `thread/start` (`CodexAdapterV2.ts:1315-1344`).
     Avoid `collaborationMode.developer_instructions`, because newer model catalogs override it
     (`CodexDeveloperInstructions.ts:196-204`).

---

## 4. Transport, API, auth, remote access

### 4.1 Wire surfaces (all on one port)

| Surface | Path | Contract | Use for a bot |
| --- | --- | --- | --- |
| WebSocket RPC | `GET /ws?<orchestration protocol param>=2` (`ws.ts:3172-3284`; version gate `ws.ts:613-618`, `contracts/src/environment.ts:13`) | Effect RPC with `RpcSerialization.layerJson` (`ws.ts:3207-3226`); groups in `contracts/src/rpc.ts` | The primary client API. |
| HTTP API | `EnvironmentHttpApi` (`contracts/src/environmentHttp.ts:450-759`) | Auth endpoints; `GET /api/orchestration/shell`, `/threads/:id`, `/threads/:id/bounded`, `/threads/:id/history`; `/api/projects`, `POST /api/projects/mutate`; webhooks | Cold-load snapshots, then resume on WS with `afterSequence`. |
| MCP | `/mcp` (`apps/server/src/mcp/McpHttpServer.ts`), OAuth 2.1 + dynamic client registration (`/oauth/mcp/register`, `/authorize`, `/token`) | Toolkits under `apps/server/src/mcp/toolkits/*` | The easiest route for an external gateway or bot: standard MCP. |
| Static SPA | `/` | `ServerHttp.layerStaticAndDevRoute` | The stock T3 UI on the same origin. |

**Calls a bot client needs** (WS methods in `ORCHESTRATION_V2_WS_METHODS`,
`orchestrationV2.ts:3252-3268`, and `WS_METHODS`, `rpc.ts:~360-560`):

| Need | Call |
| --- | --- |
| List projects | `projects.list`, or `orchestration.subscribeShell` (projects + thread shells, snapshot then stream) |
| List threads | `orchestration.subscribeShell`; `orchestration.searchThreads`; HTTP `GET /api/orchestration/shell` |
| Create a project | `projects.mutate` with `{type:"project.create", workspaceRoot, createWorkspaceRootIfMissing:true}`; or `projects.ensureScratch` / `projects.createNew` |
| Create a thread and send the first message | `orchestration.launchThread` (`OrchestrationV2ThreadLaunchInput`, `:3297-3318`): `projectId`, `title`, `modelSelection`, `runtimeMode`, `interactionMode`, `workspaceStrategy`, `initialMessage` |
| Send a message | `orchestration.dispatchCommand` with `{type:"message.dispatch", threadId, messageId, text, attachments, dispatchMode:{type:"queue_after_active"} \| {type:"start_immediately"} \| {type:"steer_active", targetRunId}}`, or `deliveryIntent:"auto"` |
| Stream events | `orchestration.subscribeThread {threadId, afterSequence?}`. Yields `snapshot`, then `{kind:"event", sequence, event}`, then `synchronized` (`OrchestrationV2ThreadStreamItem`, `:3486-3513`) |
| Answer an approval | `dispatchCommand {type:"runtime-request.respond", requestId, decision:"accept"\|"acceptForSession"\|"decline"\|"cancel"}` (`ProviderApprovalDecision`, `providerPolicy.ts:51-58`) |
| Answer a question | the same command with `answers: Record<questionId, unknown>`, or `thread.user-input.dismiss` |
| Interrupt | `dispatchCommand {type:"run.interrupt", runId, holdQueue?}` |
| Queue control | `queued-run.cancel`, `.edit`, `.reorder`; `queued-message.promote-to-steer`; `queue.resume` |
| Change mode or model | `thread.runtime-mode.set`, `thread.model-selection.set`, `provider.switch` |

The matching MCP tools are `t3_thread_launch`, `t3_thread_send`, `t3_thread_wait`,
`t3_thread_read`, `t3_thread_interrupt`, `t3_pending_request_list`, `t3_pending_request_respond`,
`t3_queue_*`, `t3_project_*`, `schedule_task`, `request_secret`, `html_render`, and `preview_*`.
All of them go through the same `ThreadManagementService` (`orchestration-v2/ThreadManagementService.ts`,
with `sendToThread`, `waitForThread`, interrupt, and `listProjectThreads`), so WS and MCP behave
identically (`docs/orchestration-v2/orchestrator-mcp-server.md:20-29`).

### 4.2 Auth model (`apps/server/src/auth/`, `packages/contracts/src/auth.ts`)

- **There is always auth.** Postures are `loopback-browser`, `remote-reachable`, and
  `desktop-managed-local` (`auth/EnvironmentAuthPolicy.ts:21-37`). The `unsafe-no-auth` contract
  value is never produced.
- **Pairing**:
  - A pairing token is 12 characters (about 60 bits), lasts 5 minutes, and works once
    (`PairingGrantStore.ts:254,273-306,408-412`).
  - Links look like `/pair#token=...`.
  - The `t3 serve` startup token carries **admin** scopes (`EnvironmentAuth.ts:1164-1170`).
    `t3 pair` and `t3 auth pairing create` default to standard scopes (`cli/pair.ts:481`,
    `cli/auth.ts:87`).
- **Sessions**:
  - A session is an HMAC-SHA256-signed token, checked against the `auth_sessions` row on every
    request, so revocation is instant (`SessionStore.ts:431-433,660-849`).
  - Lifetime is 30 days, or 1 hour for DPoP tokens.
  - Transports:
    - **Browser on the server's own origin**: HttpOnly SameSite=Lax cookie, *not* `Secure`
      (`auth/http.ts:202-209`).
    - **Cross-origin, mobile, and the hosted app**: `POST /oauth/token` returns a Bearer or DPoP
      token.
    - **WebSocket**: the cookie, or a 5-minute `wsTicket` from `POST /api/auth/websocket-ticket`
      (`EnvironmentAuth.ts:1251-1272`).
- **DPoP**: binds the token to an ES256 key and to the method, URL, and token hash. Proofs must be
  no older than 300 seconds and are replay-guarded (`packages/shared/src/dpop.ts:13-14,141-188`,
  `auth/dpop.ts:87-125`).
- **Scopes**:
  - Standard: `orchestration:read/operate`, `settings:write`, `providers:manage`,
    `terminal:*`, `filesystem:*`, `source-control:write`, ...
  - Admin adds `access:*` and `relay:write` (`contracts/src/auth.ts:205-225`).
  - **Every WS method must declare a scope or the code does not compile**
    (`auth/RpcAuthorization.ts:45-216`). `CLIENT_GUARDED_RPC_SCOPES`
    (`contracts/src/clientRpcPermissions.ts:12-50`) is a client-side UI mirror only.
- **Headless clients (your gateway)**:
  - `t3 auth session issue --scope orchestration:read --scope orchestration:operate --label open-bots-gateway --token-only`
    gives "a scoped bearer access token for headless or remote clients" (`cli/auth.ts:163-193`).
    Its default scopes are admin, so always narrow them.
  - Revoke with `t3 auth session revoke <id>` or `POST /api/auth/clients/revoke`.
- **MCP agents** sign in through a separate OAuth flow, approved with a pairing code; their
  sessions work only on `/mcp`. Modes run from read-only through full access, and
  `DispatchModeLimit` keeps an MCP caller from escalating a thread beyond its grant
  (`docs/user/outside-agents.md`).
- **There is no rate limiting** on pairing exchange.

### 4.3 Reaching a VM-hosted server from a browser or phone

| Option | How | Verdict for open-bots |
| --- | --- | --- |
| LAN or VPN direct | `t3 serve --host <ip>` + `t3 pair` | Plain HTTP and non-`Secure` cookie: VPN only. Do **not** bind a public VM interface. |
| **Tailscale Serve** | `--tailscale-serve` or `T3CODE_TAILSCALE_SERVE=true` runs `tailscale serve --bg --https=443 http://127.0.0.1:<port>` (`packages/tailscale/src/tailscale.ts:341-349`, `server.ts:801-853`); `t3 pair --tailscale` prints `https://<vm>.ts.net/pair#token=...` (`cli/pair.ts:363-427`) | **Recommended default.** Loopback bind, real TLS, no third-party relay. Gotcha: the `t3 serve` banner still prints `http://localhost`; use `t3 pair --tailscale`. |
| Your own reverse proxy | Caddy or nginx, TLS, to `127.0.0.1:<port>` | Fine. Preserve `Host`, `X-Forwarded-Host`, and `X-Forwarded-Proto`; login URLs depend on them. |
| SSH (desktop app) | `packages/ssh/src/tunnel.ts` launches `t3 serve` remotely and forwards ports | Desktop only; not for phones. |
| T3 Connect | Clerk identity, pingdotgg relay (`relay.t3.codes`), Cloudflare Tunnel (`cloudflared`) (`docs/internals/t3-connect.md`, `infra/relay/`) | **Operated by pingdotgg and needs their account.** You can self-host it with `alchemy deploy` (Cloudflare, PlanetScale, Clerk, APNs/FCM), but store apps embed the relay URL at build time. |
| app.t3.codes | A hosted SPA connects to `?host=` using Bearer/DPoP; CORS allows any origin without credentials (`http.ts:261-282`) | Needs an HTTPS backend. Not needed, because the server serves its own UI. |

Mobile **push notifications require T3 Connect**: the relay sends them to APNs and FCM
(`docs/user/mobile-notifications.md:11`). That is the only hard dependency on pingdotgg
infrastructure. open-bots will want its own notification channel (teammate a).

---

## 5. Concurrency and background behavior

- **Many threads run concurrently.**
  - The effect worker runs 4 claim loops (`EffectWorker.ts:839-910`). Each provider-turn effect
    only *starts* the turn: `RunExecutionService` ingests provider events on a detached fiber
    (`RunExecutionService.ts:1382`), so the slot frees up immediately.
  - No global cap on active runs or sessions turned up (I searched for `maxConcurrent` and similar
    names). The practical limits are CPU/RAM per provider subprocess and the provider's own rate
    limits.
  - Per thread, the orchestrator serializes commands under a thread lock. **Exactly one active run
    per thread**; further messages queue.
- **Turns do not depend on any client.**
  - Execution is owned by the server. A browser disconnect only tears down that socket's
    subscriptions; the next `subscribeThread {afterSequence}` resumes without a gap.
  - Thread settlement, PR sync, and scheduled tasks run server-side with no client connected
    (`docs/internals/overview.md:72-86`).
  - `BackgroundPolicy` only throttles *opportunistic* polling (VCS status, provider status) based
    on client activity leases (`background/BackgroundPolicy.ts`). It never throttles turns.
- **Server restart**:
  - `ProviderRuntimeRecoveryService` settles interrupted provider-bound work and retires
    non-replayable effects (`ProviderSessionManager.ts:73-80`).
  - `RestartContinuation` auto-sends "Continue where you left off." up to
    `MAX_CONTINUATION_CHAIN = 3` times (`RestartContinuation.ts:24-27`). It does not if the thread
    is archived, settled, or snoozed, or if a human owes an answer (`:29-90`).
  - Pending approvals stay visible but are answerable only when `responseCapability` is live.
- **Queue and steer**:
  - `CommandPolicy.resolveMessageDispatchIntent` maps `deliveryIntent` `auto`/`steer`/`restart`
    to a decision, based on provider capabilities: `queued_messages`, `active_steering`,
    `interrupt_restart_steering`, ... (`CommandPolicy.ts:13-60`).
  - Providers that cannot steer natively get "interrupt and restart as a new attempt" under the
    same run (`RunAttempt.reason = "steering_restart"`).
- **Sessions** are idle-released after 30 minutes. Pending background work can defer release for
  up to 4 hours (`ProviderSessionManager.ts:54-55`). They resume lazily through native resume
  references.
- **Limits**:
  - `DispatchModeLimit` (`DispatchModeLimit.ts:17-50`) is a permission ceiling, not throughput: it
    ranks `approval-required < auto-accept-edits < auto < full-access` and `plan < default`, and is
    enforced inside the thread lock for MCP callers.
  - `LiveStreamBudget` (`LiveStreamBudget.ts:16-17`) applies backpressure per subscription: at
    most 1,000 items or 8 MB buffered. On overflow it fails the stream with "Resume from the last
    received sequence". **A bot gateway must handle this by re-subscribing with `afterSequence`.**
- **Auto-settle**: threads auto-settle after 3 days of inactivity by default
  (`contracts/src/settings.ts:95,1196-1201`), and settling detaches idle sessions. For a long-lived
  "main" assistant thread, pin it or set `sidebarAutoSettleAfterDays: null`.

---

## 6. Extension strategy for OpenBots

### 6.1 Options

**(A) Fork t3code and add `apps/bot-web` plus bot server modules.**
- Pros:
  - Full access to services in-process (`ThreadManagementService`, `ScheduledTaskService`,
    `RuntimePolicyV2`).
  - One binary.
  - You can add contracts and RPCs.
- Cons:
  - About 50 upstream commits a day, many touching `orchestration-v2`, `contracts`, and
    `persistence` (the last 50 commits touched 563 orchestration-v2 files and 117 contracts files).
  - `server.ts` is one large Layer graph and `Orchestrator.ts` is about 11.7k lines, so merge
    conflicts are near-certain.
  - Migrations are numbered (`062_...`). A fork's own migrations collide with upstream's, so they
    must use a separate numbering namespace or separate tables.
  - You inherit the Vite+ (`vp`) toolchain, TypeScript 7 / `tsc-rs`, Effect 4, and Node 24.
- Verdict: viable only as a **thin patch fork**: under about 10 small, isolated patches, rebased
  weekly, with all bot code in new folders.

**(B) Run stock `t3` as a sidecar; open-bots is a separate service plus UI that talks
RPC/HTTP/MCP.**
- Pros:
  - Zero merge burden. The user installs `t3` the official way (`install.sh`, `t3 service install`)
    and gets upstream fixes through `t3 update`.
  - Orchestration protocol versioning is explicit (`ORCHESTRATION_PROTOCOL_VERSION = 2`; WS
    returns 426 on mismatch), and the descriptor advertises capabilities.
  - MCP is a standard, stable-by-design surface.
- Cons:
  - **Nothing is on npm** except the `t3` binary. To use the typed WS client you must vendor
    `packages/contracts` (raw `.ts`, depends only on `effect`) and the RPC pieces of
    `packages/client-runtime`, pinned to the server version. Alternatively implement the Effect RPC
    JSON framing yourself, or use only HTTP plus MCP.
  - No hook to inject a persona into the system prompt (files only).
  - Cannot add custom server-side events or tables.
  - Two processes to supervise.
- Verdict: **best starting point.** It covers chat, schedules, memory files, approvals, and
  streaming without touching upstream.

**(C) Upstream-friendly plugin points.**
- Today there are **none**: no plugin loader, and services are wired statically in `server.ts`.
- The natural seams for small upstream PRs:
  - `RuntimePolicyV2` / `ProviderAdapterV2RuntimePolicy` (`orchestration-v2/RuntimePolicy.ts:37-170`,
    `packages/provider-core/src/server/ProviderAdapter.ts:47-54`): add an optional
    `instructions` string carried to adapters.
  - `buildRuntimeInstructions` / `CodexDeveloperInstructions.ts` / `ClaudeAdapterV2.ts`: the
    places T3 already appends its own system text.
  - `ProjectSettingsOverrides` (`contracts/src/settings.ts:1011-1046`): already holds per-project
    `reviewGuideInstructions` and `branchNameInstructions`, so an `agentInstructions` key fits the
    existing pattern.
  - `message.dispatch` already carries `createdBy`, `creationSource`, `scheduledTaskId`,
    `notification`, and `senderThreadId`. A `channel` origin field (for example
    `{kind:"telegram", chatId}`) would let replies route back.
- Verdict: propose 1-2 tiny PRs (per-project or per-thread agent instructions; channel-origin
  metadata). AGENTS.md says outside contributions follow "one problem per PR" and that big
  features are not accepted, so keep them minimal.

### 6.2 Recommendation

1. **Phase 0 (no fork)**: run stock `t3 serve` under systemd plus Tailscale Serve, and build an
   `open-bots` gateway that:
   - authenticates with `t3 auth session issue` (narrow scopes), or as an MCP OAuth client;
   - on first run, creates one "Assistant" project at `~/open-bots/assistant` (non-Git) with
     `project.create { createWorkspaceRootIfMissing: true }`;
   - writes `CLAUDE.md` + `AGENTS.md` (persona), `memory/*.md` (long-term memory, which the agent
     edits itself), `.claude/skills/` / Codex skills, and `.mcp.json` (the user's connectors) into
     that directory;
   - optionally adds dedicated `providerInstances` entries (for example `claude-bot` with
     `homePath: ~/open-bots/claude-home`) through `server.updateSettings`, so bot persona, MCP,
     and skills never leak into the user's coding setup and the reverse;
   - launches threads with `orchestration.launchThread` (`workspaceStrategy:{type:"root"}`,
     `runtimeMode:"auto"` or `"full-access"`);
   - streams each thread with `subscribeThread` and relays `assistant_message` turn items to
     channels (web, Telegram, ...);
   - surfaces `approval_request` / `user_input_request` items as inline buttons, answered with
     `runtime-request.respond`;
   - uses `scheduledTasks.*` or the `schedule_task` MCP tool for recurring jobs (teammate a).
   - The bot web UI is a separate SPA that talks to the gateway, or directly to T3 using vendored
     contracts (teammate b).
2. **Phase 1 (thin fork, only if needed)**: carry these patches, each in new files plus
   one-line wiring edits:
   1. Per-project `agentInstructions` (persona) carried through `RuntimePolicyV2` and appended by
      the Claude and Codex adapters.
   2. `message.dispatch.origin` / channel metadata, persisted on `user_message` turn items.
   3. A server-side "channel adapter" service host (Telegram, Slack, email) that calls
      `ThreadManagementService.sendToThread` / `waitForThread`, so channels work without a
      separate gateway process.
   4. A bot-web build target served from the same origin (a second `staticDir`).
   5. Feature flags to hide or disable coding surfaces (section 7).
   Upstream (1) and (2) if the maintainers accept them.

### 6.3 Minimal server change list for a "bot" experience

| # | Change | Needed? | Where |
| --- | --- | --- | --- |
| 1 | **Assistant-workspace project** (non-Git, fixed dir, shared cwd) | **No server change.** `project.create` + `workspaceStrategy:{type:"root"}`; checkpoints no-op off Git (`CheckpointService.ts:262`). Optional: generalize `ManagedProjectFolders` with an "assistant" managed folder. | `project/ManagedProjectFolders.ts`, `orchestration-v2/ThreadLaunchService.ts:857-875` |
| 2 | **Persona / system prompt per thread or project** | Files only today: `CLAUDE.md` / `AGENTS.md` in the cwd, or a dedicated "bot" provider instance with its own `homePath` (`CLAUDE_CONFIG_DIR` / `CODEX_HOME`); see 3.4. For a true system-prompt append: add `instructions` to `ProviderAdapterV2RuntimePolicy`, resolve it in `RuntimePolicy.layerFromProjectStore`, and append it next to `buildRuntimeInstructions` in the Claude and Codex adapters. | `provider-core/src/server/ProviderAdapter.ts:47-54`, `orchestration-v2/RuntimePolicy.ts:86-135`, `orchestration-v2/Adapters/ClaudeAdapterV2.ts`, `provider/CodexDeveloperInstructions.ts` |
| 3 | **Memory store** | Phase 0: `memory/` markdown in the workspace plus instructions that tell the agent to read and update it. Phase 1: an MCP toolkit `memory_*` (new folder under `mcp/toolkits/`) backed by a new table with its own migration namespace. | `apps/server/src/mcp/toolkits/` |
| 4 | **Inbox / notifications** | Mostly exists: settle, snooze, unread, pin, `notification` turn items, and scheduled tasks dispatching into threads. A bot needs a push channel that is not T3 Connect (web push / ntfy / Telegram), subscribed to the shell stream. | `ThreadSettlementService.ts`, `ShellStream.ts`, `relay/AgentAwarenessRelay.ts` (model to copy) |
| 5 | **Channel adapters** (Telegram, Slack, WhatsApp, email) | Phase 0: external gateway over WS or MCP. Phase 1: in-process service using `ThreadManagementService`. Needs origin metadata (#6) for reply routing. | `orchestration-v2/ThreadManagementService.ts` |
| 6 | **Message origin / channel metadata** | Small contract change to `message.dispatch` + `user_message` turn item. Note that persisted events must stay decodable forever (`docs/internals/overview.md:58-61`). | `contracts/src/orchestrationV2.ts:2929-2967,1463-1480` |
| 7 | **Bot defaults** (runtime mode `auto`, auto-settle off, one provider, no worktrees) | Settings only: `settings.json` / `server.updateSettings`, `projectSettingsOverrides` | `contracts/src/settings.ts:1011-1046` |
| 8 | **Hide coding surfaces** | Client-side for Phase 0; server flags optional (section 7) | — |

### 6.4 Upstream churn

- The clone is **shallow (depth 50)**. `git log --since=30.days --oneline | wc -l` returns `50`,
  but all 50 commits fall between 2026-10-12 19:15 and 2026-10-13 19:39, about 24 hours.
- PR numbers in that window reach #19,205.
- Estimated velocity is about 50 commits a day, or roughly 1,000-1,500 a month. Run
  `git fetch --unshallow` to measure exactly.
- File touches in those 50 commits:

  | Area | Files touched |
  | --- | --- |
  | `apps/web` | 1,555 |
  | `apps/mobile` | 1,364 |
  | `apps/server/src/orchestration-v2` | 563 |
  | `packages/client-runtime` | 346 |
  | `packages/shared` | 229 |
  | `apps/server/src/provider` | 144 |
  | `apps/server/src/persistence` | 126 |
  | `packages/contracts` | 117 |
  | `apps/server/src/mcp` | 71 |

- Contributors include Theo Browne plus a broad community; the README says "mostly not accepting
  contributions".
- **Implication**: anything that touches `orchestration-v2/*`, `contracts`, or migrations
  conflicts constantly. The sidecar (B) approach, with a tiny patch set, is the only sustainable
  posture.

---

## 7. Gotchas: coding-IDE assumptions a bot UX should hide or disable

| Surface | Where | Bot handling |
| --- | --- | --- |
| Checkpoints, turn diffs, rollback (`checkpoint.rollback`) | `checkpointing/`, `orchestration-v2/Checkpoint*` | Automatically inert in a non-Git workspace. Hide "revert" / diff UI. If the workspace *is* Git (for example to version memory), every turn takes a per-cwd workspace lock and writes hidden refs. Keep it non-Git, or ignore. |
| Worktrees, branches, `workspaceStrategy: worktree`, `t3.json` `runOnWorktreeCreate` scripts | `orchestration-v2/ThreadLaunchService.ts`, `project/WorktreeSetupTracker.ts` | Always launch with `root`. Never offer the worktree or branch pickers. |
| PR linking, PR sync and watch reactors, auto-settle-on-merge, source-control writers | `pullRequest/`, `orchestration-v2/PullRequest*Reactor.ts`, `runtimeInstructions.ts` PR prompt | The runtime instructions **always** include `<pull_request_linking>` text (`provider-core/src/server/runtimeInstructions.ts:1-28`), which wastes tokens for a bot. Needs a patch to drop it. Hide the PR UI. |
| VCS status polling, auto-pull, Git fetch | `vcs/VcsStatusBroadcaster.ts` | Driven by client activity leases; inert without a repo. |
| Terminals (node-pty) | `terminal/Manager.ts` | Hide. Note `terminal:*` scopes in standard grants; narrow bot tokens. |
| Preview browser, devices, `html_render` | `preview/`, `device/`, `mcp/toolkits/{preview,device,html}` | Keep: browser automation and visual replies are good bot features. Device (simulator) tools: disable via `enableAgentDeviceAccess:false`. |
| File-change / command-execution turn items | `TurnItem` union | Render as compact "did X" chips, not diffs. |
| Plan mode (`interactionMode: "plan"`), `proposed_plan` | | Optional; hide by default. |
| Thread "settle", sidebar ordering, pin and active reorder | `ThreadSettlementService.ts` | Map to an inbox. Disable auto-settle for long-lived assistant threads. |
| Project = directory UI (favicon, scripts, repo identity) | `project/*` | Hide; present "Assistant" and "Tasks" only. |
| `filesystem:read` scope = anything the Unix user can read | `docs/internals/environment-auth.md:103-110` | Run T3 as a dedicated low-privilege user on the VM. |
| Telemetry on by default (PostHog), model manifest fetched from GitHub | `telemetry/AnalyticsService.ts:76`, `provider/ModelManifest.ts:40` | Set `T3CODE_TELEMETRY_ENABLED=false` for a privacy-positioned product. |
| Admin startup token printed to stdout and the service log | `startupAccess.ts`, `cloud/bootService.ts` | Treat logs as secret; prefer `t3 pair --tailscale` per device. |

---

## Component diagram

```mermaid
flowchart LR
  subgraph Clients
    BW["open-bots web (new SPA)"]
    T3W["stock T3 web SPA (served by t3)"]
    MOB["T3 mobile app"]
    CH["Channel adapters<br/>(Telegram/Slack/email)<br/>open-bots gateway"]
    EXT["External MCP agents<br/>(Claude Code / Codex / ChatGPT)"]
  end

  subgraph Access["Access path"]
    TS["Tailscale Serve (HTTPS)<br/>or reverse proxy"]
    RELAY["T3 Connect relay<br/>(pingdotgg, optional)"]
  end

  subgraph Server["t3 server process (Node 24 SEA, Effect 4) - apps/server"]
    direction TB
    HTTP["HTTP routes<br/>EnvironmentHttpApi + static SPA"]
    WS["/ws Effect-RPC<br/>ws.ts + RpcAuthorization"]
    MCP["/mcp HTTP MCP + OAuth<br/>McpHttpServer + toolkits"]
    AUTH["EnvironmentAuth<br/>pairing / sessions / DPoP"]
    TMS["ThreadManagementService<br/>ThreadLaunchService<br/>ThreadMessageIntake"]
    ORCH["OrchestratorV2 (pure decide)<br/>CommandPolicy, DispatchModeLimit"]
    SINK["EventSinkV2<br/>(one SQLite txn)"]
    DB[("statev2.sqlite<br/>events, projections,<br/>receipts, outbox,<br/>auth, scheduled_tasks")]
    STREAM["ShellStream / ThreadStream<br/>LiveStreamBudget"]
    WORKER["EffectWorker (x4)<br/>EffectOutbox"]
    PSM["ProviderSessionManager<br/>RuntimePolicyV2<br/>ProviderTurnStartService"]
    RUN["RunExecutionService<br/>ProviderEventIngestor"]
    CKPT["CheckpointService<br/>(no-op off git)"]
    SCHED["ScheduledTaskService<br/>+ Scheduler"]
    MPF["ManagedProjectFolders<br/>(Scratch / named)"]
  end

  subgraph Providers["Provider subprocesses (user's own CLI login)"]
    CLAUDE["claude (via claude-agent-sdk)<br/>ClaudeAdapterV2"]
    CODEX["codex app-server (JSON-RPC)<br/>CodexAdapterV2"]
    OTHER["Cursor / Grok / OpenCode /<br/>Pi / Muse / ACP agents"]
  end

  FS[("Workspace dir<br/>~/open-bots/assistant<br/>CLAUDE.md, AGENTS.md,<br/>memory/, skills, .mcp.json")]

  BW --> TS
  T3W --> TS
  MOB --> TS
  MOB -.-> RELAY
  CH --> TS
  EXT --> TS
  RELAY -.-> HTTP
  TS --> HTTP
  TS --> WS
  TS --> MCP

  HTTP --> AUTH
  WS --> AUTH
  MCP --> AUTH
  WS --> TMS
  MCP --> TMS
  HTTP --> TMS
  SCHED --> TMS
  TMS --> MPF
  TMS --> ORCH
  ORCH --> SINK
  SINK --> DB
  SINK --> STREAM
  STREAM --> WS
  SINK --> WORKER
  WORKER --> PSM
  PSM --> RUN
  RUN --> SINK
  RUN --> CKPT
  PSM --> CLAUDE
  PSM --> CODEX
  PSM --> OTHER
  CLAUDE -- "t3-code MCP (bearer)" --> MCP
  CODEX -- "t3-code MCP (bearer)" --> MCP
  CLAUDE --> FS
  CODEX --> FS
```

### Message round trip (bot gateway, sidecar option B)

```mermaid
sequenceDiagram
  participant G as open-bots gateway
  participant S as t3 /ws + /api
  participant O as OrchestratorV2 + EventSink
  participant W as EffectWorker
  participant P as claude / codex subprocess
  G->>S: POST /api/auth/websocket-ticket (Bearer from `t3 auth session issue`)
  G->>S: WS /ws?protocol=2 (wsTicket)
  G->>S: orchestration.launchThread {projectId, workspaceStrategy:root, initialMessage}
  S->>O: thread.create + message.dispatch (one txn: events+projections+receipt+outbox)
  O-->>S: {threadId, projection}
  G->>S: orchestration.subscribeThread {threadId, afterSequence}
  W->>P: provider-turn.start (session open, MCP creds, cwd)
  P-->>O: native events -> ProviderEventIngestor -> turn-item.updated ...
  O-->>G: {kind:"event", sequence, event: turn-item.updated (assistant_message)}
  P-->>O: approval request -> runtime-request.updated (pending)
  O-->>G: event (approval_request)
  G->>S: dispatchCommand runtime-request.respond {decision:"accept"}
  P-->>O: turn completed -> run.updated(completed)
  O-->>G: event (run completed) -> gateway posts final reply to channel
```

---

## Key file index

- Startup and config:
  - `apps/server/src/bin.ts`
  - `apps/server/src/binCli.ts`
  - `apps/server/src/cli/server.ts`
  - `apps/server/src/cli/config.ts`
  - `apps/server/src/config.ts`
  - `apps/server/src/server.ts`
  - `apps/server/src/serverRuntimeStartup.ts`
  - `apps/server/src/startupAccess.ts`
- Persistence:
  - `apps/server/src/persistence/Sqlite.ts`
  - `apps/server/src/persistence/Migrations/`
  - `packages/shared/src/nodeSqliteClient.ts`
- Orchestration (`apps/server/src/orchestration-v2/`):
  - `Orchestrator.ts`, `EventSink.ts`, `EffectOutbox.ts`, `EffectWorker.ts`
  - `CommandPolicy.ts`, `DispatchModeLimit.ts`, `LiveStreamBudget.ts`
  - `ThreadManagementService.ts`, `ThreadLaunchService.ts`, `RuntimePolicy.ts`
  - `ProviderSessionManager.ts`, `ProviderTurnStartService.ts`, `RunExecutionService.ts`
  - `RestartContinuation.ts`, `CheckpointService.ts`
- Projects: `apps/server/src/project/ManagedProjectFolders.ts`
- Transport:
  - `apps/server/src/ws.ts`
  - `apps/server/src/http.ts`
  - `apps/server/src/orchestration-v2/http.ts`
  - `apps/server/src/mcp/McpHttpServer.ts`
  - `apps/server/src/mcp/toolkits/`
- Auth:
  - `apps/server/src/auth/EnvironmentAuth.ts`
  - `apps/server/src/auth/RpcAuthorization.ts`
  - `apps/server/src/auth/SessionStore.ts`
  - `apps/server/src/cli/auth.ts`
  - `apps/server/src/cli/pair.ts`
- Contracts (`packages/contracts/src/`):
  - `orchestrationV2.ts`, `rpc.ts`, `environmentHttp.ts`
  - `providerPolicy.ts`, `project.ts`, `settings.ts`, `auth.ts`
- Providers:
  - `apps/server/src/provider/builtInDrivers.ts`
  - `apps/server/src/provider/Drivers/ClaudeDriver.ts`, `ClaudeHome.ts`, `CodexDriver.ts`, `CodexHomeLayout.ts`
  - `apps/server/src/provider/ClaudeProvider.ts`, `CodexProvider.ts`, `CodexDeveloperInstructions.ts`
  - `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`, `CodexAdapterV2.ts`
  - `packages/provider-core/src/server/ProviderAdapter.ts`, `runtimeInstructions.ts`, `orchestrationInstructions.ts`
  - `packages/effect-codex-app-server/`
