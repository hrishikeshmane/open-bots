# 06: T3 Code client layer deep dive (contracts, client-runtime, web, mobile)

Date: 2026-10-14. Source: `~/.t3/scratch/opne-bots-src/t3code` (HEAD `85272eee`, MIT, © 2026 T3 Tools Inc.). This was a read-only review. Nothing was installed, built, or run.

> **2026-11-09:** OpenBots did not take §7.2's fork. It runs an unmodified T3 server from a sha256-pinned release archive (`t3-pin.json`), and T3's client packages are imported only in `packages/t3-adapter`, with shared Bot logic in `packages/bot-kit`; see `docs/dev/t3-adapter.md` and `docs/build/FOUNDATION.md`.

Scope: `packages/contracts`, `packages/client-runtime`, `packages/shared`, `apps/web`, `apps/mobile`, and `apps/desktop` (only how it hosts the web app). Server internals and bot primitives such as scheduling, MCP, and secrets are covered in other reports.

All paths below are relative to the T3 Code repo root.

---

## 0. TL;DR

- **Contracts**: about 27.6k lines of Effect Schema. They define one WebSocket RPC group (`WsRpcGroup`, roughly 190 methods, `packages/contracts/src/rpc.ts`), one HTTP API (`packages/contracts/src/environmentHttp.ts`), and the event-sourced orchestration model (`packages/contracts/src/orchestrationV2.ts`, 3.8k lines): thread shells and projections, runs, turn items, runtime requests, domain events, and commands.
  - Wire versioning uses one integer: `ORCHESTRATION_PROTOCOL_VERSION = 2`, sent as a header and a query parameter. Compatibility is otherwise additive and forward-compatible: unknown events and turn-item types are skipped, and new fields are optional.
  - The package is **not publishable**. It is `private: true`, its `exports` point at `.ts` source, it has no build, and it is version-locked to the app (0.0.45). The only npm artifact is the `t3` server package.
- **client-runtime**: about 40k lines and **framework-agnostic**. It contains only Effect and `effect/reactivity` Atoms: no React and no DOM. It owns connection supervision, auth, RPC sessions, shell and thread sync (snapshot over HTTP, then a WS stream from `afterSequence`), history paging, caching, and every typed command such as `startThreadTurn`, `interruptThreadTurn`, and `respondToThreadApproval`.
  - Web and mobile compose it in nearly the same way: compare `apps/web/src/connection/runtime.ts` with `apps/mobile/src/connection/runtime.ts`.
  - It has two gaps a new client must fill:
    1. **Timeline/feed derivation** lives in each app: `apps/web/src/session-logic.ts` plus `components/chat/MessagesTimeline.logic.ts` on web, and `apps/mobile/src/lib/threadActivity.ts` on mobile.
    2. **Platform glue** (storage, primary-origin auth, capabilities) lives in `apps/web/src/connection/*` and `apps/web/src/environments/primary/*`, about 3.4k lines.
- **apps/web**: React 19.2, TanStack Router (file routes), Effect Atoms as the main state with a few zustand stores, Tailwind 4, shadcn-style primitives on Base UI (coss registry), Vite via vite-plus (`vp`), React Compiler, Legend List, Tiptap.
  - It is 258k lines and heavily coding-IDE shaped. `ChatView.tsx` is 12.3k lines, `MessagesTimeline.tsx` 5.9k, `ChatComposer.tsx` 7.8k, and `Sidebar.tsx` 5.7k.
  - The `components/ui` primitives and a handful of small chat cards are reusable. The big chat surfaces are not reusable without dragging in the IDE.
- **apps/mobile**: Expo SDK 58, React Native 0.88 RC, React 19.3, React Navigation 7, Uniwind (Tailwind for RN), 129k lines. It is mature and shares the same client-runtime and contracts. Its feed derivation (`lib/threadActivity.ts`) is pure TypeScript and is the best candidate to lift into a shared package for our future RN app.
- **Serving**: the server serves a static SPA from `staticDir`, which resolves to `apps/server/dist/client`. In a monorepo checkout it falls back to `apps/web/dist`. A catch-all `GET *` falls back to `index.html` (`apps/server/src/http.ts`).
  - When served from the same origin, the client auto-targets `window.location.origin` and uses a cookie session after `/pair`.
  - A cross-origin client must use bearer tokens. Production CORS is a wildcard without credentials, so that works today; this is how the hosted `app.t3.codes` connects.
- **Recommendation: (A) a new `apps/bot-web` in a fork.**
  - It depends on `@t3tools/contracts`, `@t3tools/client-runtime`, and `@t3tools/shared` as workspace packages, copies `components/ui`, and ports the web platform glue.
  - It should never import from `apps/web`.
  - Add a new `packages/bot-client` holding the bot feed derivation and bot-domain atoms, so web and the later RN app share them.
  - Serve bot-web from the same server at `/`. Keep T3's IDE UI reachable at `/workbench/`; that needs a small static-route patch.
- **Branding**: the strings are centralized (`apps/web/src/branding.ts`, `scripts/lib/brand-assets.ts`), and theming is token-based (`packages/shared/src/themePalettes.ts` plus CSS variables). `EnvironmentTheme` lets the *server* push palettes to clients. bot-web can be rebranded cleanly because it owns its own shell.

---

## 1. Repo facts that matter for the client

| Item | Value | Where |
|---|---|---|
| Package manager / runner | pnpm 11, `vite-plus` 1.0 (`vp`); Vite aliased to `@voidzero-dev/vite-plus-core` | `package.json`, `pnpm-workspace.yaml` |
| Effect | **4.0.2** (Effect v4: `effect/Schema`, `effect/rpc`, `effect/reactivity`) | `pnpm-workspace.yaml` catalog |
| TypeScript | 7.0.2 (tsgo) + `@effect/tsgo` patch | catalog |
| React | web 19.2.6, mobile 19.3.0 | app `package.json`s |
| Tailwind | 4.3.3 | catalog |
| RPC serialization | JSON over WebSocket (`RpcSerialization.layerJson`) | `packages/client-runtime/src/rpc/session.ts:212`, `apps/server/src/ws.ts:3226` |
| Code size (non-test) | web 258k lines (988 files) · mobile 129k (835) · client-runtime 40k (199) · contracts 28k (68) · shared 24k (121) | measured |

---

## 2. packages/contracts

### 2.1 What is in it

`packages/contracts/src/index.ts` re-exports about 65 modules. `./settings` and `./relay` are separate subpaths. These are the ones that matter to us:

| Module | Content |
|---|---|
| `rpc.ts` (2,072 lines) | `WS_METHODS` constant (line 372) plus `WsRpcGroup` (line 1878), with the `RpcScopeAuthorization` middleware on every RPC. Method families: `projects.*`, `filesystem.*`, `assets/attachments.*`, `mcpApps.*` (MCP Apps UI), `provider.*` (auth/install), `vcs.*`/`git.*`/`review.*`/`pullRequests.*`/`sourceControl.*`, `terminal.*`, `preview.*`, `device.*`, `server.*` (config, settings, usage, diagnostics), **`scheduledTasks.*`**, **`secrets.answerRequest`**, `cloud.*`, and the `subscribe*` streams. |
| `orchestrationV2.ts` (3,848 lines) | The core conversation model; see 2.2. `ORCHESTRATION_V2_WS_METHODS` is at line 3252. |
| `environmentHttp.ts` (769 lines) | HTTP API: `/.well-known/t3/environment` (descriptor), `/api/auth/*` (session, browser-session, websocket-ticket, pairing-token, pairing-links, clients), `/oauth/token`, MCP OAuth (`/oauth/mcp/*`), **`/api/orchestration/shell`**, **`/api/orchestration/threads/:id`**, **`…/:id/bounded`**, **`…/:id/history`**, `/api/projects`, `/api/connect/*`, and the scheduled-task webhook routes. |
| `auth.ts` (652 lines) | `ServerAuthPolicy` (`desktop-managed-local`, `loopback-browser`, `remote-reachable`, `unsafe-no-auth`); bootstrap methods (`desktop-bootstrap`, `one-time-token`); session methods (cookie, bearer, DPoP); scopes such as `orchestration:read`, `orchestration:operate`, `settings:write`, and `providers:manage` (lines 81–118). |
| `clientRpcPermissions.ts` | `CLIENT_GUARDED_RPC_SCOPES`: client-side guard list (for example, `scheduledTasks.*` mutations need `orchestration:operate`). The server stays authoritative. |
| `scheduledTask.ts` (339 lines) | `ScheduledTask` (line 173): `schedule` is `interval`, `fixed_time`, or `webhook`, plus `projectId`, `threadId?`, `workspaceStrategy`, `modelSelection`, `runtimeMode`, `nextRunAt`/`lastRunAt`/`lastRunStatus`, and `webhook?`. Also has upsert/list/delete/run-now/rotate-token inputs and webhook delivery records. |
| `secretRequest.ts` | `SecretRequestAnswerInput`, `SecretRequestError`. The value never enters orchestration. |
| `providerPolicy.ts` | `RuntimeMode` (`approval-required`, `auto-accept-edits`, `auto`, `full-access`; default `full-access`), `ProviderInteractionMode` (`default`, `plan`), `ProviderRequestKind`, `ProviderApprovalDecision` (`accept`, `acceptForSession`, `acceptAlways`, `decline`, `cancel`), `ProviderUserInputAnswers`. |
| `modelSelection.ts` | `ModelSelection = { instanceId, model, options? }` |
| `server.ts` | `ServerConfig`, provider descriptors, and **`EnvironmentTheme`/`EnvironmentThemeFile`** (lines 639–660). |
| `settings.ts` (1,755 lines) | Server and client settings, including `defaultModelSelection` and `notificationMode`. |
| `project.ts` | Project schemas, including `ProjectEnsureScratchResult` (line 522): the "No project" scratch workspace. |

### 2.2 The conversation model (Orchestration V2)

**List level: `OrchestrationV2ThreadShell`** (`orchestrationV2.ts:1927`). This is a lightweight per-thread summary streamed to the sidebar or inbox. Its fields:

- identity and config: `id`, `projectId`, `title`, `providerInstanceId`, `modelSelection`, `runtimeMode`, `interactionMode`
- run state: `status` (`idle` or a run status), `activeRunId`, `lastError`
- request and message summaries: `pendingRuntimeRequest {id, kind}`, `latestVisibleMessage {role, text}`, `hasActionableProposedPlan`, `pendingBackgroundTasks`
- inbox lifecycle: `settledAt`/`settledOverride`, `snoozedUntil`, `pinnedAt`, `archivedAt`, `lastVisitedAt`, `deletedAt`

The shell model already behaves like an inbox.

- The snapshot is `OrchestrationV2ShellSnapshot` (`{schemaVersion, snapshotSequence, threads, archivedThreads, projects}`).
- The stream is `OrchestrationV2ShellStreamItem` (line 2036), with kinds `synchronized`, `snapshot`, `project.updated`/`removed`, and `thread.updated`/`removed`.

**Detail level: `OrchestrationV2ThreadProjection`** (line 1876) holds:

- `thread`
- execution records: `runs`, `attempts`, `nodes`, `subagents`
- provider records: `providerSessions`, `providerThreads`, `providerTurns`
- `runtimeRequests`, `messages`, `plans`
- `turnItems` and `visibleTurnItems` (projected rows with `position` and `visibility: local|inherited|synthetic`)
- checkpoint and context records: `checkpointScopes`, `checkpoints`, `contextHandoffs`, `contextTransfers`

**Turn items** (`OrchestrationV2TurnItem`, line 1463) are what a chat UI renders. The `type` discriminator values are:

- messages and reasoning: `user_message`, `assistant_message` (`text`, `streaming`), `reasoning`
- plans: `proposed_plan`, `todo_list`
- requests: `user_input_request`, `approval_request`, `secret_request`
- tool activity: `file_change`, `command_execution`, `file_search`, `web_search`, `dynamic_tool` (`toolName`, `input`, `output`; covers MCP and other tools)
- run lifecycle: `checkpoint`, `run_interrupt_request`/`result`, `system_notice`, `error`, `compaction`
- thread relationships: `handoff`, `fork`, `thread_created`, `subagent`
- `notification`

The common base fields are `status`, `title`, `startedAt`/`completedAt`, `ordinal`, `parentItemId`, and `tool*` presentation hints.

**Messages**: `OrchestrationV2ConversationMessage` (line 1204) has `role: user|assistant|system`, `text`, `attachments`, `streaming`, `scheduledTaskId?`, `senderThreadId?`, and `notification?`. Messages created by a schedule are tagged, which is handy for an Activity feed.

**Pending requests**: `OrchestrationV2RuntimeRequest` (line 1114) has:

- `kind`: one of `ProviderRequestKind` (`command`, `file-read`, `file-change`, `mcp-elicitation`, `permission`) or `dynamic_tool_call`, `user_input`, `auth_refresh`
- `status`: `pending`, `resolved`, `expired`, or `cancelled`
- `responseCapability`: `live`, `message`, or `not_resumable`
- `decision?` and `answers?`

The display data lives on the matching `approval_request` or `user_input_request` turn item. client-runtime joins them for you; see 3.4.

**Domain events** (`OrchestrationV2DomainEvent`, line 1736) are entity-upsert style:

- thread and run: `thread.created`, `run.created`/`updated`, `run-attempt.*`, `run.background-work-cancelled`, `node.updated`, `subagent.updated`
- provider: `provider-session.detached`, `provider-thread.updated`, `provider-turn.updated`
- conversation: `message.updated`, `turn-item.updated`, `runtime-request.updated`, `plan.updated`
- checkpoints and context: `checkpoint.*`, `context-handoff.updated`, `context-transfer.*`

The thread stream (`OrchestrationV2ThreadStreamItem`, line 3486) emits `synchronized`, `snapshot` (optionally bounded, with `historyCursor`/`hasMoreHistory`), and `event {sequence, event}`. Unknown event types decode to `unknown-event` and are skipped.

**Commands** (`OrchestrationV2Command`, line 2703) are sent with `orchestration.dispatchCommand`. The ones a bot needs:

- `thread.create`, `message.dispatch`, `run.interrupt`, `runtime-request.respond`, `thread.user-input.dismiss`
- thread lifecycle: `thread.archive`/`unarchive`/`delete`, `thread.settle`/`unsettle`, `thread.snooze`/`unsnooze`, `thread.pin`/`unpin`, `thread.visit`, `thread.mark-unread`
- thread settings: `thread.metadata.update`, `thread.model-selection.set`, `thread.runtime-mode.set`
- queue: `queued-run.*`

`message.dispatch` takes a `dispatchMode` of `start_immediately`, `queue_after_active`, `steer_active`, `restart_active`, or `defer_start`. There is also `orchestration.launchThread` (create, prepare the workspace, and send the first message in one RPC; `OrchestrationV2ThreadLaunchInput`, line 3297).

### 2.3 Versioning

- **Wire protocol**: `ORCHESTRATION_PROTOCOL_VERSION = 2` (`packages/contracts/src/environment.ts:13`).
  - It is sent as the `x-t3-orchestration-protocol` header on orchestration HTTP endpoints (a strict literal; `environmentHttp.ts:83`).
  - It is also sent as the `orchestrationProtocol` WS query parameter.
  - Clients check the server's descriptor with `orchestrationProtocolCompatibilityError` (`packages/client-runtime/src/connection/compatibility.ts`). An outdated server is saved but flagged `serverUpdateRequired`.
- **Additive evolution**: many shell fields are `Schema.optional` with comments like "omitted by servers that predate X". Clients decode unknown turn-item types and events forward-compatibly (`ForwardCompatibleUnion`, `OrchestrationV2UnknownThreadStreamEvent`, around `orchestrationV2.ts:1688` and `3445`). **A fork can add new turn-item types or events for bot features without breaking stock T3 clients.**
- **Snapshots** carry `schemaVersion` and `snapshotSequence`. Resume uses `afterSequence`.
- **Package version**: `@t3tools/contracts` is `0.0.45`, the same as `@t3tools/web`, `@t3tools/desktop`, and the `t3` server. There is no independent semver. Auth scopes have a legacy-compat layer (`permissions` vs `scopes`; see `docs/internals/environment-auth.md`).

### 2.4 Can it be published or consumed outside the monorepo?

**Not as-is.**

- `packages/contracts/package.json` has `"private": true` and `"files": ["dist"]`, but there is no build script and `exports` point at `./src/*.ts`.
- `client-runtime` and `shared` also have no version, are `private`, and export TS source by subpath. `shared` intentionally has no barrel.
- Only `apps/server` (`name: "t3"`, `bin: t3`) is published; `apps/server/scripts/cli.ts` bundles the web dist into it.
- All three pin `effect: catalog:` (4.0.2), and client-runtime pulls in `@t3tools/source-control-*` packages and `three`.

To consume them outside the repo you would need to vendor or subtree them, or add a build step (tsdown) and publish them under your own scope. You would then track every upstream protocol bump by hand.

---

## 3. packages/client-runtime

### 3.1 What it provides

There is no root export; everything is by subpath (`packages/client-runtime/README.md`). About 110 subpaths:

| Subpath | Responsibility | Key files |
|---|---|---|
| `connection` | Environment registry, per-environment supervisor (jittered backoff capped at 5 min, wakeups, probing), route driver (LAN/Tailscale/relay/SSH), onboarding (`registerPairing`), compatibility checks | `connection/layer.ts` (`Connection.layer` / `layerWithOptions`), `registry.ts` (1,187 lines), `supervisor.ts` (1,044), `driver.ts`, `resolver.ts`, `onboarding.ts`, `catalog.ts`, `model.ts` |
| `authorization` | Bearer/DPoP exchange (`/oauth/token`), WS tickets, token stores | `authorization/remote.ts` (`bootstrapRemoteBearerSession`, `issueRemoteWebSocketTicket`, `resolveRemoteWebSocketConnectionUrl`), `service.ts` |
| `rpc` | Effect `RpcClient` over `WsRpcGroup`, session lifecycle (ready only after the initial `server.getConfig`), session-following subscriptions, typed HTTP clients | `rpc/protocol.ts`, `rpc/session.ts`, `rpc/client.ts` (`request`, `requestGuarded`, `subscribe`, `subscribeDynamic`, `runStream`), `rpc/http.ts` |
| `operations` | Multi-step workflows that are not React: `createThread`, `startThreadTurn` (persists attachments, then `launchThread` or `message.dispatch` with the dispatch mode), `interruptThreadTurn` (finds the active run), `respondToThreadApproval`, `respondToThreadUserInput`, `dismissThreadUserInput`, archive/settle/snooze/pin/visit/markUnread, queue ops, fork/merge, checkpoint revert | `operations/commands.ts` (1,106 lines), `operations/projects.ts` (`availableScratchWorkspaceRoot`) |
| `state/runtime` | Atom glue: `createEnvironmentRpcQueryAtomFamily`, `createEnvironmentRpcSubscriptionAtomFamily`, `createEnvironmentCommand`, `createEnvironmentRpcCommand` (with `permissionAtom`), `runAtomCommand`, command schedulers (serial/singleFlight) | `state/runtime.ts` |
| `state/connections` | `createEnvironmentCatalogAtoms` (saved environments and connection state) | `state/connections.ts:48` |
| `state/shell` | Shell (thread list) state: cache, then HTTP snapshot, then `subscribeShell(afterSequence)`; reducer | `state/shell.ts` (`makeEnvironmentShellState`, `createEnvironmentShellAtoms`), `shellReducer.ts`, `shellSnapshotHttp.ts`, `models.ts` (`EnvironmentThreadShell`, `presentThreadShell`) |
| `state/threads` | Thread detail: cache, then bounded HTTP snapshot, then `subscribeThread(afterSequence, acceptBoundedSnapshot)`, applied with `applyOrchestrationV2ProjectionEvent`; 5-minute resume cache; history paging; thread command atoms | `state/threads.ts` (`makeEnvironmentThreadState` line 170, `createEnvironmentThreadStateAtoms` line 920), `threadDetail.ts`, `threadCommands.ts` (`createThreadEnvironmentAtoms`), `threadHistoryController.ts`, `threadHistoryHttp.ts`, `boundedThreadSnapshotHttp.ts`, `orchestrationV2Projection.ts` |
| `state/thread-requests` | `derivePendingThreadRequests(projection)` → `{approvals[], userInputs[]}` | `state/threadRequests.ts:66` |
| `state/thread-inbox`, `thread-settled`, `thread-sort` | Inbox ordering (`sortInboxThreadsByReturn`, `isThreadWorking`), settle semantics | `state/threadInbox.ts`, `threadSettled.ts`, `threadSort.ts` |
| `state/thread-execution` | `deriveThreadRuntime`, active run and subagent status | `state/threadExecution.ts` |
| `state/server` | `createServerEnvironmentAtoms`: config, settings, providers, usage, **`scheduledTasksLive`** subscription, scheduled-task upsert/enable/delete/runNow/rotate, **`answerSecretRequest`** | `state/server.ts:612`, lines 1098–1338 |
| `state/projects` | Project atoms, including `openScratch` | `state/projectCommands.ts:173` |
| `state/orchestration` | Raw orchestration atoms: `dispatchCommand`, `threadProjection`, `shell`, `thread`, `turnItem`, `threadSearch`, … | `state/orchestration.ts` |
| `work-log/*` | Tool-call presentation: labels, grouping, status, command labels | `work-log/presentation.ts`, `toolPresentation.ts`, `commandLabel.ts`, `itemDetail.ts` |
| `secret-request`, `user-message`, `markdown-images`, `media-*`, `voice-input`, `mcp-apps`, `relay` | Helpers for secret cards, user-message display, markdown media, voice capture, the MCP App host, and T3 Connect | various |
| `platform` | **Interfaces the app must implement**: `Persistence.*` stores, `ClientCapabilities.*`, `PlatformConnectionSource` | `platform/persistence.ts`, `platform/capabilities.ts`, `platform/source.ts` |

### 3.2 Is it framework-agnostic?

**Yes.**

- No file in `packages/client-runtime/src` imports React, React Native, or DOM globals. The `document.` matches are local variables.
- State is exposed as `effect/reactivity` Atoms. Apps bind them with `@effect/atom-react` (`RegistryContext`, `useAtomValue`) and their own `AtomRegistry` (`apps/web/src/rpc/atomRegistry.ts`).
- Web and mobile build the *same* layer stack:
  - Web, `apps/web/src/connection/runtime.ts`: `Connection.layerWithOptions({environmentThemes, usageLimitSources, usageLimitsCommand})` plus `BoundedThreadSnapshotLoader`, `ShellSnapshotLoader`, `ThreadHistoryController`, and `PullRequestDiffLoader`, then `Atom.runtime(layer)`.
  - Mobile, `apps/mobile/src/connection/runtime.ts`: the same, wrapped in a hot-swappable runtime for Fast Refresh.
- Measured usage: web imports 96 distinct client-runtime subpaths and mobile 87.

### 3.3 What a new client must provide (platform services)

Taken from `apps/web/src/connection/platform.ts` (791 lines), `connection/storage.ts` (922), `lib/runtime.ts`, and `cloud/managedRelayLayer.ts`:

| Service | Purpose | Bot-web v1 |
|---|---|---|
| `HttpClient` (`layerRemoteHttpClient(fetch)`), `Socket.layerWebSocketConstructorGlobal`, `Crypto` | Transport | Copy |
| `Persistence.ConnectionTargetStore`, `ConnectionRegistrationStore`, `EnvironmentCacheStore` (shell, thread, server-config caches), `CredentialStore`, `ProfileStore`, `TokenStore.RemoteDpopAccessTokenStore` | Saved environments, credentials, offline cache (web uses IndexedDB plus localStorage) | Copy `connection/storage.ts` and trim |
| `Connectivity`, `Wakeups` | online/offline and visibility/network-change wakeups | Copy (about 80 lines) |
| `ClientCapabilities.ClientPresentation` | Client metadata sent at pairing | Copy `connection/clientMetadata.ts` |
| `ClientCapabilities.PrimaryEnvironmentAuth` | Desktop bearer for the same-origin primary | Stub `Option.none()` (cookie auth covers same origin) |
| `ClientCapabilities.CloudSession`, `RelayDeviceIdentity`, `ManagedRelay.ManagedRelayDpopSigner`, relay layer | T3 Connect (Clerk + DPoP relay) | Stub with `ConnectionBlockedError({reason:"unsupported"})` unless we run our own relay |
| `ClientCapabilities.SshEnvironmentGateway` | Desktop-only SSH | Stub |
| `PlatformConnectionSource` | Emits platform-managed environments: the same-origin "primary" plus desktop-local backends | Emit one `PrimaryConnectionRegistration` for `window.location.origin` (see `loadPrimaryConnectionRegistration`, `platform.ts` around line 330) |
| `Persistence.EnvironmentOwnedDataCleanup`, `EnvironmentRpcRequestObserver` | Draft cleanup, latency telemetry | No-op |

Primary-origin auth (the `/pair` cookie exchange and gate state) is *web code*, not client-runtime: `apps/web/src/environments/primary/{auth.ts (488 lines), target.ts (317), httpLayer.ts, context.ts}`. bot-web must port it.

### 3.4 Minimal code path for a new client

Each step lists the functions and files involved.

**1. Boot the runtime.** Build an `Atom.runtime(Layer)` exactly as `apps/web/src/connection/runtime.ts` does, providing the platform layer from 3.3. Wrap the React tree in `RegistryContext.Provider` (`apps/web/src/rpc/atomRegistry.ts`).

**2. Choose the server and authenticate.**

- *Same origin* (bot-web served by the T3 server):
  1. The primary target is resolved from `window.location.origin` (`apps/web/src/environments/primary/target.ts`, `resolveWindowOriginPrimaryTarget`). `VITE_HTTP_URL`/`VITE_WS_URL` override it, but AGENTS.md says never to set those for dev.
  2. If unauthenticated, read the one-time token from the pairing URL with `getPairingTokenFromUrl` (`@t3tools/shared/remote`).
  3. POST `/api/auth/browser-session {credential}` (`EnvironmentHttpApi.auth.browserSession`; see `exchangeBootstrapCredential` in `environments/primary/auth.ts:222`). This sets the session cookie.
  4. `GET /api/auth/session` confirms it (`resolveInitialServerAuthGateState`, `auth.ts:433`).
  5. The WS upgrade on `/ws` then authenticates with the cookie (`connection/resolver.ts:74` `primarySocketUrl`).
- *Cross origin / remote* (hosted-app style):
  1. `ConnectionOnboarding.registerPairing({pairingUrl} | {host, pairingCode})` (`packages/client-runtime/src/connection/onboarding.ts`).
  2. That fetches `/.well-known/t3/environment` (`fetchRemoteEnvironmentDescriptor`), checks protocol compatibility, and exchanges the token through `bootstrapRemoteBearerSession` (POST `/oauth/token`).
  3. It saves a `BearerConnectionRegistration`. WS connections then use short-lived tickets (`issueRemoteWebSocketTicket`, then `?wsTicket=`).
  4. Web wraps this as the `connectPairing` command (`apps/web/src/connection/onboarding.ts`).

**3. Wait until connected.**

- `createEnvironmentCatalogAtoms(runtime)` (`state/connections.ts:48`) exposes `catalogValueAtom` and `stateAtom(envId)`.
- `connectionProjectionPhase(state)` (`connection/model.ts`) returns `disconnected`, `synchronizing`, or `ready`.
- The session counts as ready only after `server.getConfig` (`rpc/session.ts`). `getInitialServerConfig()` gives providers, settings (including `defaultModelSelection`), and environment capabilities.

**4. List threads.**

- `createEnvironmentShellAtoms(runtime).stateAtom(envId)` gives an `EnvironmentShellState {snapshot: Option<OrchestrationV2ShellSnapshot>, status}`. Internally it loads the cache, then `GET /api/orchestration/shell`, then the `orchestration.subscribeShell({afterSequence})` stream, applied by `applyShellStreamEvent` (`state/shell.ts:70`, `:334`, `:402`).
- `createEnvironmentThreadShellAtoms(...)` (`state/threadShell.ts:33`) returns presented `EnvironmentThreadShell`s for list UIs.
- For inbox ordering, use `sortInboxThreadsByReturn` and `isThreadWorking` (`state/threadInbox.ts`).

**5. Get a project for "just chat".** Threads require a `projectId`.

- `projects.ensureScratch` (`WsProjectsEnsureScratchRpc`, `rpc.ts:1249`) returns the environment's scratch project. Users see it as "No project", and each thread gets its own subfolder.
- Web wraps it as `projectEnvironment.openScratch` (`packages/client-runtime/src/state/projectCommands.ts:173`) and `useScratchProject` (`apps/web/src/hooks/useScratchProject.ts`).
- `availableScratchWorkspaceRoot(phase, serverConfig)` (`operations/projects.ts`) tells you whether the environment offers it.

**6. Create a thread and send the first message.**

- `threadEnvironment = createThreadEnvironmentAtoms(runtime, snapshotAtom)` (`state/threadCommands.ts:141`).
- Then run `threadEnvironment.startTurn` with `{environmentId, input: StartThreadTurnInput}`:

  ```ts
  {
    threadId,
    message: { messageId, role: "user", text, attachments },
    runtimeMode,
    interactionMode,
    modelSelection,
    titleSeed,
    bootstrap: {
      createThread: {
        projectId, title, modelSelection, runtimeMode, interactionMode,
        branch: null, worktreePath: null,
      },
    },
  }
  ```

- With `bootstrap`, this calls `orchestration.launchThread` once (`operations/commands.ts:631`).
- Alternatively, run `threadEnvironment.create` (`thread.create`), then `startTurn` without `bootstrap`, which dispatches `message.dispatch` with `dispatchMode` auto/start/queue/steer.
- Run commands with `runAtomCommand(registry, command, value)` (`state/runtime.ts:302`); web's `useAtomCommand` is in `apps/web/src/state/use-atom-command.ts`.
- `ChatView.tsx:1634` and `:8784` show real call sites.

**7. Subscribe to streamed events.**

- `createEnvironmentThreadStateAtoms(runtime).stateAtom(envId, threadId)` gives an `EnvironmentThreadState {data: Option<ThreadProjection>, status: empty|cached|synchronizing|live|deleted, history}`. Internally (`state/threads.ts:170`):
  1. Load the cache.
  2. Get the bounded snapshot via `GET /api/orchestration/threads/:id/bounded`.
  3. Subscribe with `orchestration.subscribeThread({threadId, afterSequence, acceptBoundedSnapshot, acceptCompactTurnItems})` (lines 798–891).
  4. Apply each event with `applyOrchestrationV2ProjectionEvent` (line 512).
- Streaming assistant text arrives as repeated `turn-item.updated` events for an `assistant_message` item with `streaming: true` and growing `text`.
- For older history, run the `threadEnvironment.loadEarlierHistory` command, which goes through `ThreadHistoryController` and `GET …/history`.
- Derived atoms (`createEnvironmentThreadDetailAtoms`, `state/threadDetail.ts:24`) give `visibleTurnItems`, the queue state, and subagents.

**8. Render assistant text and tool calls.**

- Iterate `projection.visibleTurnItems` in order of `position`. Render `user_message`/`assistant_message` as bubbles (markdown) and `reasoning` as collapsible text. Tool-like items are `command_execution`, `file_change`, `file_search`, `web_search`, and `dynamic_tool`.
- Group tool-like items into a work-log row with `toolGroupAction`, `summarizeToolGroup`, `resolveWorkEntryToolPresentation`, and `extractToolActivityPresentation` (`work-log/presentation.ts`, `work-log/toolPresentation.ts`), plus `deriveToolActivityPresentation` (`@t3tools/shared/toolActivity`).
- Large outputs may be `outputOmitted`. Fetch them on demand with `orchestration.getTurnItem` (`orchestrationEnvironment.turnItem` atom).
- The markdown pipeline is shared: `CHAT_MARKDOWN_REMARK_PLUGINS` and `CHAT_MARKDOWN_REHYPE_PLUGINS` (`packages/shared/src/markdownPipeline.ts`).
- The *timeline grouping* itself is app code: web `deriveTimelineEntriesFromVisibleTurnItems` (`apps/web/src/session-logic.ts:592`) plus `deriveMessagesTimelineRows` (`MessagesTimeline.logic.ts:1385`), and mobile `deriveThreadFeedPresentation` (`apps/mobile/src/lib/threadActivity.ts:1233`, pure TS).

**9. Answer an approval or question.**

- `derivePendingThreadRequests(projection)` (`state/threadRequests.ts:66`) returns `approvals[] {requestId, requestKind, detail, options?}` and `userInputs[] {requestId, questions[]}`.
- Respond with:
  - `threadEnvironment.respondToApproval({threadId, requestId, decision})`, which sends `runtime-request.respond` (`operations/commands.ts:851`)
  - `respondToUserInput({threadId, requestId, answers})` for questions
  - `dismissUserInput` to dismiss a question
- Secrets use `serverEnvironment.answerSecretRequest` (`state/server.ts:1336`, `secrets.answerRequest`), and `secretRequestDisplay` helpers live in `client-runtime/secret-request`.
- The shell-level `pendingRuntimeRequest` lets the inbox badge threads without loading their detail.

**10. Interrupt.**

- `threadEnvironment.interruptTurn({threadId})` (`operations/commands.ts:785`).
- It resolves the active run from the projection and dispatches `run.interrupt {runId, holdQueue: true}`, which is the Stop button. With `subagentId` it sends `subagent.stop` instead.

**Sketch** (illustrative, about 60 lines of glue in a real app):

```ts
// runtime.ts: mirrors apps/web/src/connection/runtime.ts
const layer = Layer.mergeAll(
  BoundedThreadSnapshotLoader.layer,
  ShellSnapshotLoader.layer,
  ThreadHistoryController.layer,
).pipe(
  Layer.provideMerge(Connection.layerWithOptions({ environmentThemes: true })),
  Layer.provideMerge(Layer.mergeAll(TransportLayer, BotPlatformLayer)), // stores, connectivity, capabilities, primary source
);
export const rt = Atom.runtime(layer);
export const catalog = createEnvironmentCatalogAtoms(rt);
export const shell = createEnvironmentShellAtoms(rt);
export const snapshot = createEnvironmentSnapshotAtom(shell.stateAtom);
export const threads = createEnvironmentThreadStateAtoms(rt);
export const threadCmds = createThreadEnvironmentAtoms(rt, snapshot);
export const projects = createProjectEnvironmentAtoms(rt, /* … */); // openScratch
export const server = createServerEnvironmentAtoms(rt, /* … */);    // scheduled tasks, secrets

// send.ts
const { projectId } = await run(projects.openScratch, { environmentId });
await run(threadCmds.startTurn, {
  environmentId,
  input: {
    threadId,
    titleSeed: text,
    runtimeMode,
    interactionMode: "default",
    modelSelection,
    message: { messageId, role: "user", text, attachments: [] },
    bootstrap: {
      createThread: {
        projectId, title: text.slice(0, 60), modelSelection,
        runtimeMode, interactionMode: "default", branch: null, worktreePath: null,
      },
    },
  },
});

// Chat.tsx
const state = useAtomValue(threads.stateAtom(environmentId, threadId)); // AsyncResult<EnvironmentThreadState>
const pending = derivePendingThreadRequests(projection);
// approve: run(threadCmds.respondToApproval, { environmentId, input: { threadId, requestId, decision: "accept" } })
// stop:    run(threadCmds.interruptTurn,     { environmentId, input: { threadId } })
```

---

## 4. apps/web

### 4.1 Stack

| Concern | Choice | Evidence |
|---|---|---|
| UI | React 19.2.6 + **React Compiler** (`babel-plugin-react-compiler`, `reactCompilerPreset`) | `apps/web/package.json`, `vite.config.ts` |
| Router | **TanStack Router** file routes (`@tanstack/router-plugin`, `routeTree.gen.ts`, autoCodeSplitting, `defaultPreload: "intent"`); hash history in Electron, browser history otherwise | `src/router.ts`, `src/main.tsx` |
| State | **Effect Atoms** (`@effect/atom-react`) for all server data; **zustand** 5 for local UI stores (`uiStateStore.ts`, `rightPanelStore.ts`, `composerDraftStore.ts`, `diffPanelStore.ts`, …) | `src/state/*`, `src/*Store.ts` |
| Styling | **Tailwind 4** (`@tailwindcss/vite`) + **shadcn-style primitives on Base UI** (`components.json`: style `base-mira`, registries `@coss` and `@spell`); `cva`, `tailwind-merge`; lint rule `shadcn/no-restyle` | `components.json`, `src/components/ui/*`, `docs/internals/web-ui.md` |
| Build | Vite through **vite-plus** (`vp`), manifest on, outDir `dist` | `apps/web/vite.config.ts` |
| Lists | `@legendapp/list` (virtualized timeline) | `MessagesTimeline.tsx` |
| Markdown | `react-markdown` + remark-gfm + the shared unified pipeline; mermaid; Shiki-style highlighting via `lib/syntaxHighlighting.ts` | `components/ChatMarkdown.tsx` |
| Composer | **Tiptap 3** rich text (mentions, code blocks, inline tokens) | `components/ComposerPromptEditorTiptap.tsx` (1,910 lines) |
| Diffs/trees | `@pierre/diffs`, `@pierre/trees` | Diff panel |
| Auth (cloud) | Clerk (lazy-loaded only when cloud config is present) | `src/main.tsx` |
| Hosting | Vercel for `app.t3.codes` (latest and nightly channels) | `apps/web/vercel.ts` |

### 4.2 Routing structure (`apps/web/src/routes/`)

- `__root.tsx` (626 lines): the auth gate. `beforeLoad` calls `resolveInitialServerAuthGateState()`, which yields one of `authenticated`, `requires-auth`, `hosted-static`, or `hosted-pairing`. It also mounts providers and coordinators.
- `_chat.tsx` (246 lines): the app shell layout with sidebar, main area, and right panel.
  - `_chat.index.tsx` drops into a draft for the most recent project.
  - `_chat.new.tsx`, `_chat.draft.$draftId.tsx`, and `_chat.$environmentId.$threadId.tsx` (thread view, which renders `ThreadRouteView` → `ChatView`).
  - `_chat.pull-requests.tsx` (2,782 lines).
- `pair.tsx` (the pairing surface), `connect.tsx`, `connect-agent.tsx` (MCP OAuth approval), `welcome.tsx` (first-run wizard), `usage.tsx`, `projects.$projectKey.tsx`.
- `settings.tsx` plus `settings.{general, appearance, providers, connections, scheduled-tasks, integrations, source-control, projects, keybindings, archived, diagnostics, storage, snap-shot, open-source-licenses}.tsx`.

### 4.3 Main chat components

| Component | Lines | Notes |
|---|---|---|
| `components/ChatView.tsx` | 12,273 | Orchestrates everything: composer state, send/queue/steer, branch/worktree, terminal, diff, preview, PR, find, usage limits. 227 imports. **Not reusable.** |
| `components/chat/MessagesTimeline.tsx` + `.logic.ts` | 5,942 + ~2.2k | Virtualized timeline, minimap, citations, diffs inline, MCP Apps, HTML renders. 108 imports, including `rightPanelStore`, `DiffWorkerPoolProvider`, and the router. **Not reusable**, but its logic file is a good reference. |
| `components/ChatMarkdown.tsx` | 3,483 | Markdown renderer coupled to previews, file links, PR linking, editors, and the right panel (95 imports). Reuse the *pipeline* (`@t3tools/shared/markdownPipeline`), not the component. |
| `components/chat/ChatComposer.tsx` | 7,817 | Tiptap composer with slash commands, mentions, model/traits pickers, attachments, stash, queued edits. **Too heavy.** |
| `components/chat/WorkLog.tsx` | 148 | Tool-group presentation; depends only on React and utils. **Reusable.** |
| `components/chat/ComposerPendingApprovalActions.tsx` / `ComposerPendingApprovalPanel.tsx` | 116 / 68 | Approval UI. **Reusable** (light deps). |
| `components/chat/ComposerPendingUserInputPanel.tsx` | 325 | Question/answer UI; uses ChatMarkdown, which can be swapped. **Mostly reusable.** |
| `components/chat/SecretRequestCard.tsx` | 179 | Secret entry card. **Reusable**; uses `serverEnvironment.answerSecretRequest`. |
| `components/chat/ProposedPlanCard.tsx` | 287 | Plan card. Reusable with a trimmed set of imports. |
| `components/chat/ComposerBanner.tsx` / `ComposerBannerStack.tsx` | 369 / 377 | The canonical slot-pattern banner (see `docs/internals/web-ui.md`). **Reusable.** |
| `components/chat/MermaidDiagram.tsx`, `HtmlRenderFrame.tsx`, `McpAppFrame.tsx` | 217 / 140 / 550 | Rich artifact rendering. `McpAppFrame` hosts MCP Apps UI and is valuable for connectors. **Reusable with care.** |
| `components/chat/ProviderModelPicker.tsx`, `TraitsPicker.tsx` | 326 / … | Model picker. Reusable. |
| `components/chat/ThreadAutomationsPanel.tsx` + `components/settings/ScheduledTasksSettings.tsx` | 240 / 1,387 | Schedules UI. Useful as a reference or a starting fork for the Schedules screen. |
| `components/ThreadNotificationCoordinator.tsx` + `src/threadNotifications.ts` | 247 / 100 | Browser `Notification`, sound, and favicon badge. No service worker or Web Push. **Reusable.** |
| `components/onboarding/WelcomeWizard.tsx`, `FirstRunGate.tsx`; `onboarding/providerReadiness.logic.ts` | about 3.2k total | Provider install/login readiness. The logic is reusable. |
| `components/auth/PairingRouteSurface.tsx`, `AuthSurfaceShell.tsx` | | Pairing UI. Reusable. |
| `components/settings/*` | about 130 files | `ThemeSettings`, `NotificationSettings`, `ProviderSettingsPanel`, `ConnectionsSettings`, `ScheduledTasksSettings`, `UsageProviderSettings`. Reusable piecemeal; many depend on `settingsLayout` and the scoped-settings infrastructure. |
| `components/ui/*` | 49 files | Button, dialog, sheet, menu, popover, tooltip, toast, select, switch, tabs, sidebar, command, combobox, calendar, wizard, qr-code, … They import only `~/lib/utils`, Base UI, cva, and lucide, except `sidebar.tsx`/`toast.tsx`, which touch the router. **Copy wholesale.** |

### 4.4 How web chooses its environment/server

1. **Primary environment target** (`apps/web/src/environments/primary/target.ts`), in this order:
   - `configured`: `VITE_HTTP_URL`/`VITE_WS_URL`, baked in at build
   - `desktop-managed`: `window.desktopBridge.getLocalEnvironmentBootstraps()`
   - `window-origin`: `location.origin`, with http→ws and https→wss
   - `isLocalEnvironmentDisabled()` can opt out.
2. **Auth gate** (`environments/primary/auth.ts`, `resolveInitialServerAuthGateState`): a token in `/pair#token=…` or `?token=` is exchanged at `POST /api/auth/browser-session` for a cookie. The `hosted-static` and `hosted-pairing` states apply when served from the hosted origin.
3. **Hosted static app** (`src/hostedPairing.ts`): `isHostedStaticApp()` is true when no backend URL is configured and the origin equals `VITE_HOSTED_APP_URL` (default `DEFAULT_HOSTED_APP_URL`, which is app.t3.codes) or a channel is set.
   - Pairing links look like `https://app.t3.codes/pair?host=…&label=…#token=…`. The token stays in the URL fragment so it never reaches the hosted origin (`docs/internals/remote.md`).
   - Connections are saved in browser storage, and the browser connects directly to each environment. Note: an HTTPS-hosted UI cannot reach a plain-HTTP LAN backend because of mixed content.
4. **Connection catalog** (`connection/catalog.ts` → `createEnvironmentCatalogAtoms`): the primary environment plus saved Bearer (paired), Relay (T3 Connect, Clerk + DPoP), and SSH (desktop) environments. Each has an ordered route list; the driver tries routes in order and learns LAN/Tailscale routes from the server. Platform registrations are polled by `layerPlatformConnectionSource` (`connection/platform.ts`).
5. **Settings → Connections** (`components/settings/ConnectionsSettings.tsx`, `routes/settings.connections.tsx`) manages pairing links, client sessions, and T3 Connect.

### 4.5 What is reusable for a chat-first bot UI and what is IDE-specific

**Reusable (copy or import):**

- `components/ui/*`
- `WorkLog`, approval actions/panel, `ComposerPendingUserInputPanel`, `SecretRequestCard`, `ProposedPlanCard`, `ComposerBanner`/`BannerStack`, `MermaidDiagram`, `HtmlRenderFrame`, `McpAppFrame`, `ProviderModelPicker`, `ThreadNotificationCoordinator`/`threadNotifications`, `PairingRouteSurface`, onboarding logic, the theme settings pieces, `ConnectionStatusDot`, `CustomSnoozeDialog`
- hooks such as `useTheme`, `useMediaQuery`, `useCopyToClipboard`, `useNowMinute`, `useLocalStorage`
- `markdown-incremental.ts`, `markdown-links.ts`, `timestampFormat.ts`, `lib/utils.ts`

**IDE-specific (drop):**

- `DiffPanel*`, `diffs/`, `ChangedFilesTree`, `review*`
- `ThreadTerminalDrawer`, `terminal/`, `terminal-links`
- `files/`, file tree (`@pierre/trees`), `WorkspaceEntryIcon`, `OpenInPicker`, editor launchers
- `BranchToolbar*`, `BranchPicker`, `WorktreeBaseBranchPicker`, `WorktreeSetupCard`, `GitActionsControl`, `pullRequest/`, `_chat.pull-requests.tsx`, `PullRequestThreadDialog`
- `preview/`, `browser/` (embedded browser), `device/` (simulators), `ProjectScriptsControl`, `projectScriptEditor`, snap-shot, keybindings, source-control settings, timeline minimap, thread find

**Too entangled to reuse** (rewrite slimmer versions): `ChatView`, `MessagesTimeline`, `ChatComposer`, `ChatMarkdown`, `Sidebar`.

---

## 5. apps/mobile

- **Stack**:
  - **Expo SDK 58**, **React Native 0.88.0-rc.3**, React 19.3
  - **React Navigation 7** native-stack with a custom `createV5StackNavigator` and a patched `react-native-screens` (`docs/internals/mobile-navigation.md`)
  - **Uniwind** (Tailwind 4 for RN), Legend List, Reanimated/worklets, keyboard-controller
  - Markdown: `react-native-enriched-markdown` (vendored patched tgz) with Shiki
  - `expo-sqlite` and `expo-secure-store` persistence (`src/persistence/*`)
  - Clerk Expo, `expo-notifications`, Live Activities/widgets
  - Custom native modules in `apps/mobile/modules/` (`t3-native-controls`, `t3-composer-editor`, `t3-terminal`, `t3-review-diff`, `t3-agent-notifications`, `t3-subscription-widget`, …)
  - Builds through EAS (`eas.json`) in three variants (dev/preview/prod)
- **Sharing**:
  - It uses the same `@t3tools/client-runtime` (87 subpaths), `contracts`, and `shared`.
  - The runtime composition is identical to web's (`src/connection/runtime.ts`), and the platform layer is its own (`src/connection/platform.ts`, `storage.ts`, `environment-cache-store.ts`).
  - Feed derivation is its own **pure-TS** `src/lib/threadActivity.ts` (1,903 lines). It imports only client-runtime, shared, and contracts.
- **Maturity**:
  - 835 source files and 129k lines, with features for threads, a home inbox (swipe archive and snooze), new-task flow, approvals (`PendingApprovalCard.tsx`), user input, secrets, voice input, notifications, connections/pairing (QR), PR review, terminal, diffs, devices, and widgets.
  - AGENTS.md says it is on the App Store and Google Play; `apps/mobile/README.md` still says "not distributed yet", which is stale.
  - **Push notifications require T3 Connect** (`docs/user/mobile-notifications.md`). Direct or Tailscale connections get no background push. For open-bots this means building our own push relay or skipping push in v1.
- **Implications for our future RN app**: client-runtime is proven on RN. Pull bot feed derivation and bot atoms into a shared package now so the RN app reuses them. Do not fork `apps/mobile`; it is coding-IDE oriented and has deep native-module and patch dependencies. Start a slim Expo app later and borrow selectively, for example the `connection/platform.ts`/storage patterns and `PendingApprovalCard`.

---

## 6. How the web app is served, and how to ship bot-web

### 6.1 Today

- **The server serves the SPA.** `apps/server/src/http.ts` `layerStaticAndDevRoute` registers `HttpRouter.add("GET", "*", handleStaticAndDevRequest)` (around line 701). It resolves files under `config.staticDir`, falls back to `index.html` for extensionless or missing paths (SPA routing), sets `Cache-Control: immutable` for hashed `assets/*` listed in `.vite/manifest.json` and `no-cache` otherwise, and guards against path traversal.
- **`staticDir`** comes from `ServerConfig.resolveStaticDir()` (`apps/server/src/config.ts:255`). It uses `apps/server/dist/client` (bundled) if present, else `apps/web/dist` (monorepo). It is set at CLI startup unless a dev URL is set (`apps/server/src/cli/config.ts:401`).
- **Bundling**: `apps/server/scripts/cli.ts build` runs tsdown, then **copies `apps/web/dist` → `apps/server/dist/client`**. The npm package `t3` therefore ships the web UI, and `npx t3` serves it.
- **Dev**: Vite serves the UI and proxies `/api`, `/ws`, `/oauth`, `/.well-known` to the server (`@t3tools/shared/devProxy`). The server redirects loopback browser hits to the dev URL.
- **CORS** (`http.ts` `layerBrowserApiCors`, around line 261; `httpCors.ts`):
  - Production uses Effect's default **wildcard origin without credentials**, so cross-origin clients must use **bearer/DPoP**, not cookies.
  - Dev allows credentials for the dev origin, the Electron origins `t3code://app` and `t3code-dev://app`, and `T3CODE_DEV_ALLOWED_ORIGINS`.
  - Allowed headers are `authorization`, `dpop`, `content-type`, `x-t3-orchestration-protocol`, `traceparent`, and `b3`.
- **Desktop**: Electron serves the built web client over the custom protocol `t3code://app` (`apps/desktop/src/electron/ElectronProtocol.ts`; `assetDirectory` or dev `targetOrigin`). It spawns the server as a backend subprocess (`apps/desktop/src/backend/DesktopBackendManager.ts`) and hands the renderer a bootstrap bearer through `desktopBridge` (`readDesktopPrimaryBearerToken`). Desktop is not in scope for us, but this is the pattern if we ever wrap bot-web in Electron.

### 6.2 Options for bot-web

| Option | How | Auth | Effort | Notes |
|---|---|---|---|---|
| **S1: bot-web at `/`, T3 web at `/workbench/`** (recommended) | (a) Build bot-web to `apps/bot-web/dist`. (b) Change `scripts/cli.ts build` to copy bot-web into `dist/client` and T3 web into `dist/client/workbench`, or add a second static root plus a prefix route before the `*` catch-all in `http.ts`. (c) Set Vite `base: "/workbench/"` and the TanStack Router `basepath` in apps/web. | Same origin: cookie session through `/pair`, `PrimaryConnectionTarget` from `window.location.origin` | Small (about 50–100 lines of server/build patch, 2 config lines in web) | Zero-config for users (`open-bots serve` → open `http://host:port`). The cookie is shared, so pairing once covers both UIs. |
| S2: bot-web replaces web entirely | Copy bot-web dist instead of web dist | Same origin | Trivial | Loses T3's IDE UI as a power-user escape hatch. |
| S3: separate static host (Vercel, Pages, or another port) | Build bot-web with no backend URL. Use the hosted pairing flow (`?host=…#token=…`, then `registerPairing`, then bearer tokens). | Bearer + WS tickets (CORS already wildcard) | Medium (pairing UX, multi-environment catalog) | Good later for a "hosted bot app" connecting to many self-hosted servers. HTTPS→HTTP LAN is blocked by mixed content, so it needs Tailscale Serve/HTTPS or a relay. |
| S4: dev | Run bot-web's own Vite dev server with the same proxy prefixes (`DEV_PROXIED_PATH_PREFIXES`), or `T3CODE_DEV_ALLOWED_ORIGINS` | Same as S1 via the proxy | Trivial | Follow AGENTS.md rule 3: never bake `VITE_HTTP_URL` into builds. |

Pairing on a self-hosted VM: `t3 serve --host <ip>` prints a pairing URL, and `t3 pair` mints a fresh one (`docs/user/remote-access.md`). bot-web's `/pair` route consumes it. The server binds to loopback by default (`loopback-browser` policy). Remote access needs `--host` or Tailscale.

---

## 7. Recommendation: A, B, or C

### 7.1 Options compared

**(A) New `apps/bot-web` in a fork, reusing client-runtime and selected components.**

- Pros:
  - Clean consumer UX with no IDE baggage.
  - Upstream changes to `apps/web` never conflict. We only absorb changes to `contracts`, `client-runtime`, and `shared`, which are smaller, cleaner, and protocol-versioned.
  - The 40k lines of hard connection, sync, caching, and auth code come for free.
  - We control the bundle size and performance budget.
  - The same server serves it on the same origin.
  - Bot features can add turn items and events forward-compatibly.
- Cons:
  - We must rebuild the timeline, composer, and markdown components (weeks, not months).
  - We must port about 1.5–2k lines of web platform glue (storage, primary auth, capabilities).
  - New upstream chat features (new turn-item types, composer tricks) need manual adoption.
  - The fork must still rebase `packages/*` and the server.

**(B) "Bot mode" inside `apps/web` behind a layout or feature flag.**

- Pros:
  - Maximum reuse on day one: every turn-item renderer, the composer, settings, notifications, and pairing.
  - One app to build and serve.
- Cons:
  - The monoliths (`ChatView` 12k lines, `ChatComposer` 7.8k, `MessagesTimeline` 5.9k, `Sidebar` 5.7k) assume projects, branches, worktrees, diffs, and terminals, so a bot layout would be `if (botMode)` branches threaded through them.
  - Every upstream merge collides with our edits. Upstream ships fast; AGENTS.md's "hit every surface" rule means features land *in these files*.
  - Bundle and UX weight stays IDE-like.
  - It is hard to diverge (onboarding, nav model, mobile-first layout) without fighting `shadcn/no-restyle` and upstream taste rules.
  - Long-term it is the worst for a separate product identity.

**(C) A standalone repo consuming the packages.**

- Pros: clean separation and our own release cadence.
- Cons:
  - The packages are private, source-only TS, catalog-pinned to Effect 4.0.2 and TS 7, and version-locked to the server with no semver. We would vendor them through a subtree or submodule and replicate the pnpm/vite-plus toolchain, which amounts to a fork anyway.
  - Bot primitives (memory, connectors, inbox semantics) will need contracts and server changes, which must live with the server.
  - **Not viable for v1.** Revisit once a stable `@open-bots/sdk` (built contracts and client-runtime) is worth extracting.

### 7.2 Recommendation

**Go with A.**

- Fork T3 Code. Add `apps/bot-web` and a new `packages/bot-client`.
- Keep `apps/web` untouched except for the `/workbench` basepath, and serve it there as the "Advanced / Workbench" escape hatch.
- Never import from `apps/web`. Copy what we reuse into `apps/bot-web` and keep a `SYNC.md` checklist of the upstream files we copied, so we can diff them on rebase.
- Put all logic shared with the future RN app in `packages/bot-client` (pure TS plus Atoms, no React):
  - feed derivation, ported from mobile `lib/threadActivity.ts` and web `session-logic.ts`
  - bot-domain atoms: inbox, tasks, schedules, memory, connectors
  - a "default bot thread" policy: scratch project, default model, runtime mode
- If bot features need new server state such as memory or connectors, add contracts as *new modules* (for example, `packages/contracts/src/bot*.ts`) and new RPC methods rather than editing existing ones. This minimizes rebase conflicts and keeps stock T3 clients compatible.

### 7.3 Suggested folder structure

```
apps/bot-web/
  index.html
  vite.config.ts               # vite-plus, react compiler, tailwind, tanstack router plugin; base "/"
  src/
    main.tsx  AppRoot.tsx  router.ts  routeTree.gen.ts
    branding.ts                # BOT_NAME, assets, links (mirrors apps/web/src/branding.ts)
    index.css                  # tailwind + theme tokens (from packages/shared/themePalettes)
    runtime/                   # ported from apps/web/src/{connection,environments/primary,lib/runtime}
      atomRegistry.ts  runtime.ts  platform.ts  storage.ts  clientMetadata.ts
      primaryTarget.ts  primaryAuth.ts   # /pair cookie exchange, auth gate
    state/                     # thin bindings to client-runtime + packages/bot-client
      environment.ts  shell.ts  threads.ts  server.ts  projects.ts  useAtomCommand.ts
    ui/                        # copied apps/web/src/components/ui (+ lib/utils.ts)
    components/
      chat/   ChatScreen.tsx  MessageList.tsx  MessageBubble.tsx  Markdown.tsx
              ToolActivityRow.tsx (WorkLog)  ReasoningBlock.tsx  ApprovalCard.tsx
              QuestionCard.tsx  SecretCard.tsx  PlanCard.tsx  Composer.tsx  StopButton.tsx
              ArtifactFrame.tsx (HtmlRenderFrame/McpAppFrame/Mermaid)
      inbox/  InboxList.tsx  InboxRow.tsx  SnoozeMenu.tsx
      tasks/  TaskList.tsx  TaskRow.tsx
      schedules/ ScheduleList.tsx  ScheduleEditor.tsx  RunHistory.tsx
      memory/ MemoryList.tsx  MemoryEditor.tsx
      connectors/ ConnectorGrid.tsx  ConnectorDetail.tsx
      settings/ ModelSettings.tsx  ProviderAccounts.tsx  Appearance.tsx  Notifications.tsx  Devices.tsx
      onboarding/ PairScreen.tsx  ProviderSetup.tsx  FirstChat.tsx
      shell/  AppNav.tsx (bottom tabs on mobile, rail on desktop)  ConnectionBanner.tsx
    routes/
      __root.tsx  pair.tsx  onboarding.tsx
      _app.tsx  _app.index.tsx (Home/Chat)  _app.chat.$threadId.tsx
      _app.tasks.tsx  _app.schedules.tsx  _app.schedules.$id.tsx  _app.inbox.tsx
      _app.memory.tsx  _app.connectors.tsx  _app.settings.*.tsx
packages/bot-client/           # pure TS + effect Atoms; shared by bot-web and future RN app
  src/feed/ (deriveBotFeed: from apps/mobile/src/lib/threadActivity.ts + client-runtime/work-log)
  src/inbox/ (inbox model over ThreadShell + pendingRuntimeRequest + scheduledTaskId)
  src/bot/   (defaultBotThread: openScratch + defaultModelSelection + runtimeMode policy)
  src/schedules/ src/memory/ src/connectors/ (atoms over new RPCs)
```

### 7.4 Screens for bot-web v1, and what each reuses

| Screen | Purpose | Reuse from T3 |
|---|---|---|
| **Onboarding** | Pair with the server, check provider readiness (Claude Code / Codex login), pick a default model, send a first message | `PairingRouteSurface`, `AuthSurfaceShell`; `environments/primary/auth.ts` (`resolveInitialServerAuthGateState`, `exchangeBootstrapCredential`); `onboarding/providerReadiness.logic.ts` (`getOnboardingProviderState`, install/login commands); `WelcomeWizard.tsx` as a reference; `provider.auth.*`/`provider.install.*` RPCs; `ui/wizard.tsx`, `ui/qr-code.tsx` |
| **Home / Chat** | One composer and the conversation; threads are "chats" in the scratch project | client-runtime `state/threads` (`stateAtom`, `startTurn`, `interruptTurn`, `loadEarlierHistory`), `createEnvironmentThreadDetailAtoms`, `projectEnvironment.openScratch`, `work-log/*`, `shared/markdownPipeline`, `shared/toolActivity`; components `WorkLog`, `ComposerPendingApprovalActions`/`Panel`, `ComposerPendingUserInputPanel`, `SecretRequestCard`, `ProposedPlanCard`, `ComposerBanner(Stack)`, `MermaidDiagram`, `HtmlRenderFrame`, `McpAppFrame`, `ProviderModelPicker`, `markdown-incremental.ts`; feed logic ported from mobile `lib/threadActivity.ts`. Composer: start with a textarea plus attachments (`client-runtime/state/attachments`), not Tiptap. |
| **Tasks** | Running and recent work (threads with active runs, subagents, delegated tasks) | Shell atoms plus `isThreadWorking`, `sortWorkingThreadsBySend` (`state/threadInbox.ts`), `deriveThreadRuntime` (`state/thread-execution`), `state/subagent-display`, `state/thread-workflows`; `ThreadStatusIndicators.tsx` and `ConnectionStatusDot.tsx` as references |
| **Schedules** | Create, edit, and toggle schedules (interval, fixed time, webhook) and see run history | `serverEnvironment.scheduledTasksLive` plus upsert/setEnabled/delete/runNow/rotateWebhookToken and webhook-delivery queries (`client-runtime/state/server.ts:1098–1330`); contracts `ScheduledTask*`; fork `components/settings/ScheduledTasksSettings.tsx` + `.logic.ts` and `chat/ThreadAutomationsPanel.tsx`; `client-runtime/scheduled-task-webhook`, `webhook-address`; `ui/calendar.tsx` |
| **Inbox / Activity** | Things that need the user (approvals, questions, failures, finished scheduled runs), with settle/snooze | Shell `pendingRuntimeRequest`, `latestVisibleMessage`, `status`/`lastError`, `settledAt`/`snoozedUntil`; `sortInboxThreadsByReturn`, `createInboxReturnTracker`, `state/thread-settled`; `threadEnvironment.settle/unsettle/snooze/unsnooze/visit/markUnread`; `CustomSnoozeDialog.tsx`, `Sidebar.snooze.ts`; `ThreadNotificationCoordinator.tsx`, `threadNotifications.ts`; messages tagged with `scheduledTaskId` and the `notification` turn items |
| **Memory** | View and edit what the bot remembers | **No T3 equivalent.** Needs new contracts and RPC (another teammate's report covers the backend). UI from `ui/*` primitives only. |
| **Connectors** | MCP servers and accounts (GitHub, …) | T3 has MCP Apps hosting (`client-runtime/mcp-apps`, `mcpApps.*` RPCs, `McpAppFrame.tsx`), provider accounts (`ProviderSettingsPanel`, `ProviderAuthenticationSection`), and source-control accounts (`GitHubAccountSettings`). The connector catalog and MCP server configuration need new server work. |
| **Settings** | Model and provider defaults, runtime mode (approval policy), appearance, notifications, devices/pairing links, usage | `serverEnvironment` settings atoms (`server.getSettings`/`updateSettings`), `ProviderSettingsPanel`, `ThemeSettings`/`ThemeEditor*`, `NotificationSettings`, `ConnectionsSettings` (pairing links, client sessions), `UsageProviderSettings`/`usage.tsx`, `runtimeModeConfig.ts`, `SessionPermissions.tsx` |

### 7.5 Phasing

- **v1**: Same-origin only, one environment, scratch project. Home/Chat, Inbox, Tasks, Schedules, and Settings, plus Onboarding.
- **v1.1**: Memory and Connectors, once the backend lands.
- **v2**: Multi-environment, hosted static mode, and push notifications (our own relay or Web Push).
- **Later**: `packages/bot-client` drives the RN app. Expo plus React Navigation plus Uniwind, copying the platform and storage patterns from `apps/mobile/src/connection/*`.

---

## 8. Theming and branding

- **Brand strings**: `apps/web/src/branding.ts` defines `APP_BASE_NAME` (default `"T3 Code"`), `APP_STAGE_LABEL`, `APP_DISPLAY_NAME`, and `APP_VERSION`.
  - Desktop can inject these through `desktopBridge.getAppBranding()`; `formatAppDisplayName` is in `branding.logic.ts`.
  - About 53 web source files still contain the literal "T3 Code", for example `WelcomeWizard.tsx`, `IntegrationsSettings.tsx`, and `MessagesTimeline.tsx`. `T3Wordmark.tsx` is the logo.
- **Brand assets**: `scripts/lib/brand-assets.ts` (`BRAND_ASSET_PATHS` for dev/nightly/prod icons, favicons, and iOS/macOS/Windows icons), `assets/{dev,nightly,prod}`, `scripts/apply-web-brand-assets.ts` (used by Vercel builds), `apps/web/public/manifest.webmanifest`, and `apps/mobile/app.config.ts` (variant asset maps).
- **Theme system**:
  - `packages/shared/src/themePalettes.ts` defines `THEME_COLOR_ROLES` (a fixed token set), the built-in themes (`t3-chat`, `grove`, `ocean`, `ember`, `iris`), and `T3_CODE_LIGHT/DARK_THEME_COLORS`.
  - `apps/web/src/themePalette.ts` and `hooks/useTheme.ts` apply them as CSS variables. `index.css` defines about 344 custom properties and the `@variant dark/light` variants.
  - Mobile generates the Uniwind theme CSS from the same palettes (`apps/mobile/generated-uniwind-themes.css`).
- **EnvironmentTheme**: the server watches `<stateDir>/themes/<id>.json` and streams published palettes to clients (`apps/server/src/environmentTheme.ts`, contracts `EnvironmentTheme`/`EnvironmentThemeFile` in `server.ts:639`). Web picks them up with `useEnvironmentTheme` when `environmentThemes: true` is passed to `Connection.layerWithOptions`.
  - It is meant for desktops that retint apps with the system theme. For us it is a handy *server-side branding hook*: an operator drops a palette JSON on the VM and every client recolors.
- **Can we rebrand cleanly?**
  - **In bot-web, yes.** We own `branding.ts`, the assets, the manifest, and the CSS tokens, and can reuse `themePalettes` roles so the UI primitives work unchanged.
  - **Server-side residue** to patch in the fork: the CLI binary name `t3`, `T3CODE_*` env vars, `~/.t3` home, pairing URL wording, and the `t3code://` desktop scheme.
  - **Contract residue** to keep: the `x-t3-orchestration-protocol` header and `/.well-known/t3/environment` path. Renaming these breaks protocol compatibility for little gain; they are invisible to users.

---

## 9. Risks and open questions

1. **Upstream velocity.** HEAD commits show daily fixes. client-runtime APIs are internal and can change shape between rebases, although the README marks subpath indices as the public boundary. Mitigations: pin to tags, rebase weekly, and keep bot-web's usage behind our own `state/*` wrappers.
2. **Platform glue lives in apps/web.** Porting about 2k lines of storage and primary-auth code means re-syncing on rebase. Alternatively, propose upstreaming a `packages/client-web-platform`, a worthwhile PR for T3 too.
3. **Feed derivation is duplicated** between web and mobile upstream. Our `packages/bot-client` would be a third copy. Keep it small, bot-focused, and tested against `client-runtime/state/orchestrationV2TestFixtures.ts`.
4. **Default runtime mode is `full-access`** (`DEFAULT_RUNTIME_MODE`). For a consumer bot, default to `approval-required` or `auto` and make approval UX first-class.
5. **Push notifications** depend on T3 Connect (Clerk-backed relay). Self-hosted users will not get background push without our own relay or Web Push via a service worker; there is no service worker in web today.
6. **Scratch project semantics.** Each thread gets its own folder under the server's scratch root. Confirm with the server-internals teammate whether "memory" should be per-thread files, per-user, or a new store.
7. **Mixed content** limits a hosted HTTPS bot-web talking to HTTP LAN servers (S3). Same-origin serving (S1) avoids this for v1.

---

## 10. File index (most useful entry points)

- Contracts:
  - `packages/contracts/src/rpc.ts` (WS_METHODS:372, WsRpcGroup:1878)
  - `packages/contracts/src/orchestrationV2.ts` (ThreadShell:1927, ThreadProjection:1876, TurnItem:1463, DomainEvent:1736, Command:2703, WS methods:3252, launch/subscribe inputs:3297–3373, stream items:3486)
  - `packages/contracts/src/environmentHttp.ts` (HTTP endpoints:450–760)
  - `packages/contracts/src/environment.ts:13` (protocol version)
  - `packages/contracts/src/auth.ts` (policies, scopes)
  - `packages/contracts/src/clientRpcPermissions.ts`
  - `packages/contracts/src/scheduledTask.ts:173`
  - `packages/contracts/src/providerPolicy.ts`
  - `packages/contracts/src/project.ts:522` (ensureScratch)
  - `packages/contracts/src/server.ts:639` (EnvironmentTheme)
- client-runtime:
  - `packages/client-runtime/README.md`
  - `connection/layer.ts`, `connection/onboarding.ts`, `connection/model.ts`
  - `rpc/client.ts`, `rpc/session.ts`, `authorization/remote.ts`
  - `operations/commands.ts` (createThread:397, startThreadTurn:631, interruptThreadTurn:785, respondToThreadApproval:851)
  - `state/runtime.ts`, `state/threadCommands.ts:141`, `state/threads.ts:170/920`, `state/threadDetail.ts:24`, `state/shell.ts:70/542`, `state/threadShell.ts:33`, `state/threadRequests.ts:66`, `state/threadInbox.ts`, `state/server.ts:612/1098/1336`, `state/projectCommands.ts:173`, `state/connections.ts:48`
  - `work-log/presentation.ts`
  - `platform/{persistence,capabilities,source}.ts`
- Web:
  - `apps/web/src/main.tsx`, `AppRoot.tsx`, `router.ts`, `routes/*`
  - `connection/{runtime,platform,storage,onboarding,catalog}.ts`
  - `environments/primary/{target,auth}.ts`
  - `hostedPairing.ts`, `branding.ts`, `themePalette.ts`, `hooks/useEnvironmentTheme.ts`
  - `session-logic.ts`, `components/chat/*`, `components/ui/*`, `components/settings/ScheduledTasksSettings.tsx`
  - `docs/internals/{web-ui,connection-runtime,environment-auth,remote}.md`
- Mobile:
  - `apps/mobile/src/connection/runtime.ts`, `apps/mobile/src/lib/threadActivity.ts`, `apps/mobile/src/features/threads/*`, `apps/mobile/src/Stack.tsx`
  - `docs/internals/mobile-navigation.md`, `docs/user/mobile-notifications.md`
- Server serving:
  - `apps/server/src/http.ts` (layerBrowserApiCors ~261, handleStaticAndDevRequest ~570, catch-all ~701)
  - `apps/server/src/config.ts:255` (resolveStaticDir)
  - `apps/server/src/cli/config.ts:401`
  - `apps/server/scripts/cli.ts:70–103` (copies web dist)
  - `apps/server/src/httpCors.ts`
- Desktop: `apps/desktop/src/electron/ElectronProtocol.ts`, `apps/desktop/src/backend/DesktopBackendManager.ts`
