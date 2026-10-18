# 05 — T3 Code "bot primitives" deep dive and Grok-bot gap matrix

- **Date:** 2026-10-14
- **Source:** T3 Code (MIT), cloned at `~/.t3/scratch/opne-bots-src/t3code`. All paths below are relative to that root.
- **Method:** Read-only code reading (grep/sed/cat). Nothing was installed, built, or run.
- **Scope:** The bot-like primitives T3 already has, and how close they get open-bots to parity with xAI's Grok bot. The server core, providers, transport, and UI layer are covered by other reports.

---

## 0. Summary

T3 Code already has most of the backend a personal agent needs, and it is better built than expected. The pieces are:

- a durable scheduler with interval, fixed-time, and webhook triggers;
- an agent-facing MCP toolkit of about 83 tools, which lets an agent schedule itself, delegate, read and search threads, ask questions, and request secrets privately;
- an event-sourced orchestrator that keeps working with no client connected and recovers after a restart;
- approval and question cards with mobile push (APNs/FCM through T3 Connect);
- rich HTML reply cards and MCP Apps;
- subscription-limit telemetry, plus automatic resume when a limit resets.

The architecture is the right one to build on. Everything is a service, and MCP, WS-RPC, and HTTP are thin transports over it. AGENTS.md treats this as a rule: "a capability a user can trigger is usually one an agent should reach through MCP tools, and scheduled tasks run the same paths."

What is missing is what makes it a *bot* rather than a *coding cockpit*:

1. **No messaging channels.** There is nothing for Telegram, Slack, WhatsApp, or email, and no outbound delivery of replies.
2. **No persistent user memory.**
3. **No configurable persona or system prompt.** The system prompt is hard-coded per adapter.
4. **No connector or credential vault that tools can use.** One-use `secretRef`s exist today only for webhook signing.
5. **Push depends on T3's hosted relay and carries no content.** Web notifications only work while a tab is open, and there is no Web Push.
6. **Scheduling gaps.** Scheduling uses the server's time zone only, with no per-task time zone, cron, monthly, or one-shot "remind me at" schedules.
7. **No agent-declared approval primitive.** Approvals exist only as provider tool-permission prompts and user questions.

---

## 1. Scheduling (`apps/server/src/scheduledTasks`, `apps/server/src/scheduling`)

### 1.1 Model and persistence

- **Contract:** `packages/contracts/src/scheduledTask.ts`. A `ScheduledTask` has `{id, title, prompt, enabled, schedule, projectId, threadId|null, workspaceStrategy, modelSelection, runtimeMode, interactionMode, createdBy, creationSource, nextRunAt, lastRunAt, lastRunStatus(never|running|succeeded|failed), lastRunError, runCount, webhook?}`.
- **Storage:** plain SQLite tables, **not event-sourced**. Migrations:
  - `persistence/Migrations/OrchestrationV2/ScheduledTasks.ts`
  - `057_ScheduledTaskWebhooks.ts`
  - `058_WebhookRelayDeliveries.ts`

  The tables are `scheduled_tasks`, `scheduled_task_webhook_deliveries`, and `scheduled_task_webhook_relay_deliveries`. Changes are broadcast with a sliding PubSub, and `subscribeList` re-emits the whole list on each change (`ScheduledTaskService.ts:413`, `:988`).
- **Schedule types** (`scheduledTask.ts`):
  - `interval {everyMs}`: writes require at least 60 s (`MIN_SCHEDULED_TASK_INTERVAL_MS`). Legacy rows below that are clamped (`Schedule.ts:24`).
  - `fixed_time {timeOfDay "HH:MM", weekdays?: 0..6}`: an empty or omitted weekday list means daily.
  - `webhook {signature|null, maxDeliveryAgeMinutes?}`.
  - There is **no** cron, monthly, one-shot ("at"), end date, or max-runs schedule.
- **Transports:**
  - WS-RPC: `scheduledTasks.list/subscribe/upsert/setEnabled/delete/runNow/rotateWebhookToken/listWebhookDeliveries/getWebhookDelivery` (`packages/contracts/src/rpc.ts`).
  - MCP: `schedule_task`, `list_scheduled_tasks`, `update_scheduled_task`, `delete_scheduled_task`, `run_scheduled_task_now`.
  - Web UI: `apps/web/src/routes/settings.scheduled-tasks.tsx`, `components/settings/ScheduledTasksSettings.tsx`, and the per-thread `components/chat/ThreadAutomationsPanel.tsx`.
  - Mobile UI: `apps/mobile/src/features/settings/SettingsScheduledTasksRouteScreen.tsx`, `scheduled-task-editor.tsx`.

### 1.2 How a run is triggered

- **One clock** (`scheduling/Scheduler.ts:60`). A single 5-second tick drives every registered "due-work source". Each source runs under `withPermitsIfAvailable(1)`, so a slow source never overlaps itself and missed ticks do not pile up. Sources start only after startup recovery (`forkParked`).
- There are two registered sources: `scheduled-tasks` (`ScheduledTaskService.ts:980`) and `usage-limit-recovery` (`orchestration-v2/UsageLimitRecoveryWorker.ts:113`).
- **`runDueTasks`** (`ScheduledTaskService.ts:902`) selects rows where `enabled=1 AND next_run_at<=now AND last_run_status<>'running'` and runs them one at a time (concurrency 1).
- **`runTask`** (`:710`) does the following:
  1. Checks an in-memory `activeRuns` guard.
  2. Re-reads the row, so edits, pauses, and deletes made after the poll are respected.
  3. Marks the task `running`.
  4. Builds a **deterministic `commandId`**: `scheduled-task:<id>:<epochMs>:<trigger>`, or `…:webhook:<deliveryId>` for webhooks. This makes dispatch idempotent.
  5. Dispatches:
     - **Unbound** (`threadId=null`): calls `ThreadLaunchService.launch`. This creates a **new top-level thread** titled with the task title, using the task's workspaceStrategy, model, and modes. The first message carries `scheduledTaskId`.
     - **Bound** (`threadId` set): calls `ThreadManagementService.sendToThread` with **`mode: "queue"`** (`:827`). The prompt arrives as a queued user message and never interrupts a running turn.
  6. Marks the task `succeeded` or `failed` and computes `next_run_at` **from the completion time** (`:845`).
- **"Succeeded" means dispatched**, not that the agent turn finished. The MCP description of `run_scheduled_task_now` says so explicitly.
- **Results return** through the normal thread: the assistant reply lands in the bound thread, or in the new per-run thread. The usual thread notifications (push, desktop, toasts) then fire, as described in §4.

### 1.3 Missed and catch-up runs, restart, and time zone

- **Fixed-time:** if a run is more than **10 minutes** late (`MISSED_FIXED_TIME_GRACE_MS`, `Schedule.ts:81-95`), it is skipped and moved to its next occurrence (`rescheduleMissedRun`, `:879`). It is never fired late.
- **Interval:** an overdue task gets exactly **one** catch-up run, with no backlog.
- **Crash or restart:** rows left in `running` are set to `failed` with "Run was interrupted by a server restart.", and `next_run_at` is advanced so the task is not fired twice (`:933-978`).
- **Time zone:** `localNow = DateTime.withCurrentZoneLocal(...)` (`:271`) is the **server process's local zone**. There is no per-task time zone, and the user docs confirm "Fixed-time schedules use that environment's time zone" (`docs/user/project-settings.md`). This is a real problem for a VM running in UTC. DST is handled by `DateTime.setParts` on a zoned value.
- **Drift:** an interval's next run is "completion + everyMs", so interval runs slowly drift later.
- **Edits:** changing only the title or prompt keeps `nextRunAt`. Changing the schedule or the enabled flag recomputes it (`isSameSchedule`, `Schedule.ts`).

### 1.4 Prompt templating

- **Timer tasks:** the prompt is **static**. There are no `{{now}}`, `{{lastRunAt}}`, or `{{runCount}}` variables.
- **Webhook tasks** (`scheduledTasks/webhookTemplate.ts`) support only `{{path}}` lookups:
  - `{{body.a.b.0}}` for JSON or form-encoded bodies;
  - `{{headers.name}}`, matched case-insensitively;
  - `{{query.name}}`;
  - `{{body}}` for the raw body;
  - `{{request}}` for the method, path, query, headers, and body.

  Missing paths render empty and are recorded in `missing`. Whole-set renders (`{{request}}`, `{{headers}}`, `{{query}}`) redact credential-looking headers and query params. A prompt longer than 120k characters after rendering (`PROVIDER_SEND_TURN_MAX_INPUT_CHARS`) is logged as `dispatch_failed` and not started.

### 1.5 Webhook ingress, signing, and verification

**Route** (`webhookRoute.ts`): `/api/hooks/:hookId/:token`.

- Accepts POST, PUT, PATCH, and GET.
- Bodies are capped at 1 MiB, enforced both by content-length and by a reader cap.
- Always answers **`202 {deliveryId}`** immediately; the run is forked in the background. Other answers are `404` for an unknown hook or wrong token (indistinguishable), `401` for a bad signature, `409` when disabled, `429` when rate-limited, and `410` when expired.

**Security and limits** (`ScheduledTaskService.ts`):

- **URL token:** 32 random bytes, base64url, compared in constant time (`webhookVerification.ts:7`). `rotateWebhookToken` revokes the old URL immediately.
- **Rate limits:** 60 accepted requests per task per minute (sliding window), and at most 20 queued or running deliveries per task. A per-task semaphore dispatches deliveries in arrival order (`:60-68`, `:1334-1370`).
- **Optional HMAC-SHA256 over the raw body:** header, `hex` or `base64` encoding, and prefix (for example `sha256=`) are configurable (`webhookVerification.ts:19`). This suits GitHub, Linear, Shopify, and Meta/WhatsApp. It does **not** suit Slack, which signs `v0:{ts}:{body}`.
- **Secret source:** the signing secret comes from a plain `secret` field or a one-use **`secretRef`** from `request_secret` (`:1043-1075`).
- **Secret at rest:** the secret is then stored **in plaintext** in the `scheduled_tasks.webhook_secret` SQLite column, not in the secret store.
- **Delivery log:** keeps the last 50 deliveries per task, with bodies truncated at 64 KiB and redacted headers and query. It is viewable on web and desktop under "Deliveries".

**Public URL:**

- Only through **T3 Connect** (the maintainers' hosted relay). The URL format is `${relay}/v1/hooks/<endpointKey>/<taskId>/<token>` (`relayHookBaseUrl`, `:85`).
- An optional "hold while offline" mode stores requests in a Cloudflare Durable Object for up to 24 h (`infra/relay/src/hooks/HookInboxObject.ts`, `docs/internals/t3-connect.md`).
- Relay deliveries carry a signed JWT proof (`scheduledTasks/RelayDeliveryProof.ts`). Duplicates are suppressed through `scheduled_task_webhook_relay_deliveries` (kept 48 h), and `maxDeliveryAgeMinutes` skips stale held requests.
- Without T3 Connect you get only the path, so you must supply your own ingress (Tailscale Funnel, a reverse proxy).

### 1.6 Agent-created schedules

`schedule_task` (`mcp/OrchestratorMcpService.ts:1619`):

- **Binds to the calling thread by default.** The tool description pitches this as "an orchestrator that sees every trigger and can dedupe".
- **Inherits** the caller's model and the caller's runtime and interaction modes. Privileges never escalate.
- **Unbound runs** get a **hard-coded `{type:"worktree", baseRef:"main", startFromOrigin:true}`** (`:235-241`). This is wrong for non-git Scratch projects and for repositories whose default branch is not `main`, so open-bots must change it.
- **Webhook URLs** are shown only to callers that are allowed to run the task (`summarizeScheduledTask`, `:1554`).

### 1.7 Assessment for bots

The scheduler covers "recurring job" and "webhook trigger" well. For bots it needs:

- a per-task time zone, plus cron, monthly, and one-shot schedules;
- template variables for timer prompts;
- run outcome tracking (turn completed, not just dispatched);
- an option to "skip if previous still running";
- a fix to the hard-coded `main` worktree.

---

## 2. Agent MCP surface (`apps/server/src/mcp`)

### 2.1 Transport and security

- **Endpoint:** a single authenticated MCP-over-HTTP endpoint at `http://127.0.0.1:<port>/mcp`, with server key `t3-code` (`mcp/McpHttpServer.ts`).
- **Agents T3 launches:** `McpSessionRegistry` issues per-provider-session bearer credentials scoped to environment, thread, provider instance, and session. They expire on idle and are revoked when the session is released.
- **Outside agents** (Claude Code in your terminal, ChatGPT, *bots*): connect through OAuth with a read-only, Supervised, or Full-access ceiling (`auth/McpOAuth.ts`, `docs/user/outside-agents.md`). A sign-in lasts 30 days.
- **Access policy** is compiled in, in `mcp/McpToolAccess.ts`:
  - every handler must declare a policy such as `readsAsCaller` or `actsAsCaller`;
  - read-only clients are refused writes;
  - a thread caller can change *other* threads only while its own run is live;
  - targets may not run at broader modes than the caller.
- **Injection:** the T3 tools are injected into every provider. Claude receives them through SDK `mcpServers` over stdin (`ClaudeAdapterV2.ts:1051`). ACP agents can fall back to `acp-mcp-call` through the shell.

### 2.2 Tool inventory and bot usefulness

Ratings: **H** = core to open-bots, **M** = useful, **L** = niche, **Hide** = coding or dev-only noise to suppress in bot mode.

| Toolkit (file) | Tool | What it does | Bot value |
|---|---|---|---|
| Orchestrator (`toolkits/orchestrator/tools.ts`) | `orchestrator_capabilities` | Live provider and model catalog, runtime modes, and features available to the caller | M (pick a cheap model for sub-tasks) |
| | `delegate_task` | Child agent thread (subagent) on any provider and model. Optional `role`, `isolation:"worktree"`, `mode: wait\|async`. An async child's completion wakes the parent | **H** (parallel research, cheap-model fan-out) |
| | `task_status` / `task_cancel` | Read or cancel a delegated task. Cancel cascades to its children | H |
| | `t3_workflow_stop` | Stop a Claude workflow | L |
| | `schedule_task` | Create interval, fixed_time, or webhook tasks. Binds to the current thread by default | **H** (the bot schedules itself: "every weekday 8:00 brief me") |
| | `list_/update_/delete_scheduled_task` | CRUD. `enabled=false` pauses | H |
| | `request_secret` | Private secret card in the thread. Waits up to 1 h (default 10 min). Returns a one-use `secretRef`, never the value | **H** pattern, but only webhook signing consumes refs today |
| | `create_threads` | Batch of top-level threads sharing the checkout | L |
| | `t3_thread_list` / `t3_thread_read` | List threads (status, settled, snoozed filters) and page through any thread's timeline. Can recover long items by offset | **H** (cross-thread recall) |
| | `t3_thread_update` | Rename, regenerate title, link or unlink a PR | M |
| | `t3_thread_send` | Send, steer, queue, or restart any thread. `clientRequestId` makes it idempotent | **H** (a bot posts into a topic thread) |
| | `t3_thread_wait` / `t3_thread_interrupt` | Wait for a run to finish, or interrupt it | M |
| Thread (`toolkits/thread/tools.ts`) | `run_scheduled_task_now` | Manual run (full-access caller only) | M |
| | `t3_thread_search` | Bounded LIKE search over finished user and assistant messages (≤50 hits, 240-char snippets) | **H** (poor man's memory recall) |
| | `t3_thread_fork` / `t3_thread_merge_back` / `t3_thread_transfers` | Fork from a run or checkpoint, merge context back, check transfer status | M |
| | `t3_thread_configuration` / `t3_thread_configure` | Read or set a thread's provider, model, and options | M |
| | `t3_pending_request_list/read/respond` | List, read, and answer pending *user questions*. **Cannot approve permission requests** (`:151-175`) | M (agent-to-agent answers; a bridge can answer questions) |
| | `t3_thread_organize` | Pin, snooze (`snoozedUntil`), settle, archive, mark unread | **H** (the bot parks itself or snoozes until a time; "mark unread" acts as a ping) |
| | `t3_queue_list/read/edit/cancel/reorder/promote_to_steer` | Manage queued messages | L–M |
| Project (`toolkits/project/tools.ts`) | `t3_project_list/read/create/update/delete/clone` | Project registry. `create` without a root makes a new git repo | L (bots mostly live in Scratch) |
| | `t3_thread_launch` | Top-level thread with an explicit workspace. Supports **Scratch / "no project"** launch | **H** (spawn a separate task thread) |
| Environment (`toolkits/environment/tools.ts`) | `t3_environment_read` / `t3_environment_preferences_update` | Server identity and a few preferences: worktree defaults, background-activity profile, git writing style | L |
| Attachment (`toolkits/attachment/tools.ts`) | `t3_attachment_prepare_upload` / `t3_attachment_discard` / `t3_thread_send_attachments` | Signed upload URL, then send up to 8 files into any thread as a message | M (deliver files to the user) |
| HTML (`toolkits/html/tools.ts`) | `html_preview` | Headless-Chrome render that returns a **PNG screenshot**, content height, and console output | **H** (also the way to rasterize cards for Telegram/Slack) |
| | `html_render` | Publish a self-contained HTML page inline above the reply. Themed, sandboxed, works on web, desktop, and mobile | **H** (rich result cards) |
| Preview (`toolkits/preview/tools.ts`, `previewControls/tools.ts`) | `preview_status/open/navigate/snapshot/click/type/hover/select/drag/upload/press/scroll/evaluate/wait_for/dialog/resize/set_appearance/recording_start/stop`, `t3_preview_list/close` | Collaborative Playwright browser shared with the user, with **browser profiles holding imported cookies** (logins), and recordings | **H as a "universal connector"** (act on sites with no API, user watches live) |
| Device (`toolkits/device/tools.ts`) | `device_list/open/screenshot/close` | iOS Simulator and Android Emulator lifecycle plus screenshots. Driving happens through the `agent-device` CLI | L / Hide (mobile-app QA; at most a hacky way to drive apps with no API) |
| Worktree (`toolkits/worktree/tools.ts`) | `t3_worktree_handoff/status/list` | Git worktree binding | Hide |
| Pull requests (`toolkits/pullRequests/tools.ts`) | `link_/unlink_pull_request`, `list_thread_pull_requests`, `watch_/unwatch_pull_request`, `read_/write_pull_request_guides` | PR tracking. **watch** is a server-side 2-minute reactor that wakes the thread on CI, comment, or conflict news, and keeps the thread out of the inbox until `unwatch` | M (the coding bot use case). The *watch-reactor pattern* is H as a template for generic watchers |

Agent guidance for all of the above is injected as hard-coded instruction blocks (`packages/provider-core/src/server/orchestrationInstructions.ts`, `runtimeInstructions.ts`, `apps/server/src/provider/CodexDeveloperInstructions.ts`). Bot mode will need its own block (see Persona, §7).

---

## 3. Secrets (`auth/ServerSecretStore.ts`, `secrets/SecretRequests.ts`, `settingsSecrets.ts`)

- **ServerSecretStore:** one file per secret at `<stateDir>/secrets/<name>.bin` (`:172`). The directory is `0700` and files are `0600`, written atomically through temp-file-and-rename. **There is no encryption at rest and no OS keychain on the server.** The desktop app uses Electron `safeStorage` only for its own saved-environment credentials (`apps/desktop/src/electron/ElectronSafeStorage.ts`).
- **What lives there** (`settingsSecrets.ts`):
  - provider config secret fields (`provider-config-<instance>-<driver>-<field>`);
  - **sensitive provider environment variables** (`provider-env-<instance>-<VAR>`);
  - source-control host tokens;
  - usage-hub management keys;
  - T3 Connect, relay, and environment keys.

  Settings sent to clients show `••••••`.
- **`request_secret` flow:**
  1. `OrchestratorMcpService.requestSecret` (`:1764`) records a `secret_request` turn item, which renders as a private card (`apps/web/src/components/chat/SecretRequestCard.tsx`, `apps/mobile/src/features/threads/SecretRequestCard.tsx`). The shell reports it as pending user input (`ProjectionStore.ts:1376-1397`).
  2. The user answers through RPC `secrets.answerRequest`. `SecretRequests.answer` stores `{projectId, value, savedAt}` under `secret-request-<hmac>`. The ref is `secret-ref:<32hex>`, an HMAC over a server salt and `threadId+turnItemId`.
  3. The polling tool returns the ref.
  4. `consume({ref, projectId})` **reads and deletes** the value and is project-scoped. The TTL is 24 h (`:41`) with an hourly sweep. The secret is refused once the asking run has ended (`agent_stopped`).
- **Can agents read secrets?**
  - **Not through `request_secret`.** The value never reaches the transcript, projections, or model.
  - **But** the only consumer of a `secretRef` today is the webhook signing secret (`ScheduledTaskService.ts:1051`). No connector or MCP tool can use one.
  - **Sensitive provider environment variables** are merged into the provider subprocess environment (`packages/provider-core/src/server/instanceEnvironment.ts`). They are therefore readable by the agent (`echo $VAR`) and by any MCP server the CLI spawns. Today this is the only way to give tools a persistent credential. It applies to a whole provider instance and offers no secrecy from the model.
- **Gap for bots:** we need a named, persistent connector secret vault, for example `secret://telegram/bot_token`. It should be usable by server-side adapters and injectable into specific MCP server configs, never shown to the model, and encrypted at rest (keychain or age). It also needs rotation and audit.

---

## 4. Notifications and inbox

### 4.1 Mobile push (T3 Connect relay)

- **Server side:** `relay/AgentAwarenessRelay.ts` watches orchestration events. It projects a per-thread **awareness state** (`packages/shared/src/agentAwareness.ts:58`): phase `starting | running | waiting_for_approval | waiting_for_input | completed | failed | stale`, plus project and thread title, model, `updatedAt`, and a deep link. It signs the state with the environment key and publishes it to the relay.
- **Relay** (`infra/relay/src/agentActivity/*`): fans out to **APNs** (alerts and iOS Live Activities) and **FCM** (Android, including Live Updates). Per-user preferences are `notifyOnApproval/Input/Completion/Failure` and `liveActivitiesEnabled` (`packages/contracts/src/relay.ts:22-40`).
- **Payloads carry no content.** A completion says only "Review the completed task." That is good for privacy but useless for a Grok-style "here's your morning briefing" push.
- **Dependencies:** T3 Connect sign-in (Clerk) and "agent activity publishing" enabled. The relay is open source (Cloudflare Workers, D1/Postgres, Durable Objects, Clerk, APNs/FCM keys) but heavy to self-host.

### 4.2 Web and desktop

- `apps/web/src/components/ThreadNotificationCoordinator.tsx` and `apps/web/src/threadNotifications.ts` are **client-side only**. They diff the live shell snapshot and show:
  - in-app toasts;
  - sounds (`notification-completion.mp3`, `notification-input.mp3`);
  - OS notifications through `new Notification()` (`:216`) when the window is unfocused;
  - favicon or dock badges.
- They only work while a tab or the desktop app is open. **No service worker, Web Push, VAPID, email, SMS, or chat-channel notifications exist anywhere** in the server or relay.

### 4.3 Inbox and attention semantics

- **Sidebar status** (`apps/web/src/components/Sidebar.logic.ts:983`): `approval > input > working > waiting > failed|limited > ready`, plus **unread** (`thread.mark-unread` / `visitedAt`) and "woke" markers.
- **Lifecycle:**
  - pin and reorder;
  - **snooze** (`snoozedUntil`; wakes early when the agent asks, fails, or completes);
  - **settle** (manual, or automatic after 3 days idle or on PR merge; a per-thread "Auto-settle: Disabled" option exists);
  - archive;
  - the beta "Working" section.
- **"Inbox"** means the active list. `watch_pull_request` keeps a thread in "Working" until `unwatch_pull_request` "returns the thread to the inbox".
- **In-thread notifications:** a first-class `notification` turn item and message field, `OrchestrationV2Notification {source: subagent|command|monitor|background_task|system, outcome, summary, detail}` (`packages/contracts/src/orchestrationV2.ts:1195`). Server reactors use it to **wake the agent with news**: PR watch (`orchestration-v2/PullRequestWatchReactor.ts:306-340`), delegated completions, and background tasks. `NotificationMailbox.ts` holds the at-least-once steer-delivery helpers.

### 4.4 Assessment

The attention model (unread, snooze, settle, needs-approval) is already bot-grade. What is missing:

- self-hostable push (ntfy, Web Push, Telegram-as-notifier, or email);
- notification content, meaning a summary line generated from the final reply;
- quiet hours and digesting.

---

## 5. Approvals and user input (the "ask before acting" backbone)

**Model** (`packages/contracts/src/orchestrationV2.ts:1114`): `OrchestrationV2RuntimeRequest` has:

- `kind`: `command | file-read | file-change | mcp-elicitation | permission` (`providerPolicy.ts:38`), plus `dynamic_tool_call | user_input | auth_refresh`;
- `status`: `pending | resolved | expired | cancelled`;
- `responseCapability`: `live(providerSessionId) | message | not_resumable`;
- `decision`: `accept | acceptForSession | acceptAlways | decline | cancel`;
- `answers`.

**Turn items:**

- `approval_request` has a prompt, `appName`, and provider `options` with warnings.
- `user_input_request` has questions with options, multiSelect, `allowCustomAnswer`, `required`, and supports **file attachments in answers** (`docs/user/question-attachments.md`).
- `secret_request` (§3).

**Answer path:**

1. The client dispatches `runtime-request.respond` through `orchestration.dispatchCommand`.
2. The orchestrator validates it and emits events (`orchestration-v2/Orchestrator.ts` ~7340–7480).
3. The effect worker calls `RuntimeRequestServiceV2.respond` (`orchestration-v2/RuntimeRequestService.ts`), which reaches the live provider session.
4. **Message-mode** questions (Codex async questions, `CodexAdapterV2.ts:4975`) are answered by composing a new user turn (`question\nanswer`). They therefore survive a lost session. A `thread.user-input.dismiss` command exists.

**When approvals happen:** this is controlled by RuntimeMode (`approval-required` = Supervised, `auto-accept-edits`, `auto`, `full-access`), and **the default is full-access** (`providerPolicy.ts:31`). In full-access, no tool call asks. Behaviour also differs per provider (`docs/user/permission-modes.md`). Subagents' approvals surface in the parent thread.

**Surfacing:**

- web and mobile cards;
- the sidebar `approval` and `input` statuses;
- push "Approval needed" / "Input needed", with Android Live Update chips labelled "Approve" and "Answer" that open the thread.

**Limits for bots:**

- Approvals are *provider tool-permission prompts*. There is **no agent-declared `request_approval(action, preview)`** for business actions such as "send this email" or "buy this". The workarounds are a user question or relying on Supervised mode.
- MCP `t3_pending_request_respond` **cannot approve permission requests**. A channel bridge over MCP can answer questions but cannot approve tool calls. That requires a WS client session or an in-server adapter.
- Live requests become `not_resumable` when the provider session is released or lost (`ProviderSessionManager.ts` ~690–720; idle timeout 30 min, maximum idle pin 4 h). **Verify** that a turn blocked overnight on a Telegram approval survives.
- There are no approval policies per connector or tool (read = auto, write = ask), no expiry, no default-deny, and no approve or deny straight from a notification or chat message.

---

## 6. Rich outputs

- **`html_render` / `html_preview`** (`htmlRender/HtmlRender.ts`, `headlessChrome.ts`, `mcp/toolkits/html/tools.ts`):
  - The agent writes one self-contained HTML document of up to 512k characters. Local image paths are inlined (≤10 MiB each, ≤25 MiB per page).
  - It is stored as a thread attachment and shown in a sandboxed, themed iframe or WebView: `apps/web/src/components/chat/HtmlRenderFrame.tsx`, `apps/mobile/src/features/threads/HtmlRenderWebView.tsx`. Heights are measured per client width.
  - Preview uses T3's own downloaded headless Chrome (about 120 MB). `htmlRender/publicProxy.ts` blocks egress to local and private networks.
  - The PNG from `html_preview` is the natural way to render cards into messaging channels.
- **MCP Apps** (`mcpApps/McpAppRequests.ts`, `McpAppSnapshot.ts`, `McpAppModelContext.ts`, `packages/contracts/src/mcpApps.ts`, `components/chat/McpAppFrame.tsx`): renders `text/html;profile=mcp-app` UI resources from MCP tool results inline. The app can call tools on its own server (with a prompt unless the tool is read-only), post messages, and update model context. **Only Codex supports this today.**
- **Markdown media:** the runtime instructions tell agents they "can embed images and videos … using absolute file paths". These are served as signed `media-file` assets for images, video, HTML, and PDF (`packages/contracts/src/assets.ts`).
- **Attachments** (`attachmentStore.ts`, `packages/contracts/src/chatAttachment.ts:13-17`): images ≤10 MiB, files ≤50 MiB, ≤100 per turn, text input ≤120k characters. Agents send attachments with `t3_thread_send_attachments`.
- **Other surfaces:** plans and todo lists, PR cards, preview recordings (video evidence up to 50 MiB), device screenshots.
- **Gap:** all of this renders only inside T3 clients. There is no structured "card" schema to convert into Slack Block Kit or Telegram inline keyboards.

---

## 7. Memory, context, and persona

**What exists:**

- Durable, event-sourced threads (SQLite `statev2.sqlite`) with paged reads.
- `t3_thread_search`: SQL `LIKE … ESCAPE '!'` over the `$.text` of finished user and assistant messages in active threads (`orchestration-v2/ThreadSearch.ts:106`). There is no FTS and no embeddings.
- Fork, merge-back, and context transfers (`ThreadForkService.ts`, `docs/orchestration-v2/thread-lineage-and-context-transfer.md`).
- Portable provider handoff (`ContextHandoffService.ts`). It is a budgeted selection of recent and original messages, not an agent-written summary. The default budget is 16k tokens (`T3CODE_CONTEXT_HANDOFF_TOKEN_CAP`) (`docs/user/portable-handoffs.md`, `docs/internals/context-handoffs.md`).
- **Skills** are provider-native (Claude `skills` folders through `provider/Drivers/ClaudeSkills.ts`, plus Codex and Antigravity equivalents). They are surfaced in the composer's `$` and slash menu (`apps/web/src/providerSkillSearch.ts`) but not managed by T3.
- **Provider-native memory** (CLAUDE.md, AGENTS.md, Codex memories) is honoured by the CLIs themselves. The Claude capabilities probe uses `settingSources: user, project, local` (`provider/ClaudeProvider.ts:214`).
- **Scratch "No project"** (`project/ManagedProjectFolders.ts`) gives each thread its own folder under `~/.t3/scratch/`. A shared memory file placed in a parent folder may be picked up by Claude's upward CLAUDE.md walk, but this needs verifying per provider.

**Custom instructions:** the only user-editable instructions are `sourceControlWritingStyle.customInstructions` (4,000 characters), which apply to commit and PR text only.

**Persona / system prompt:** hard-coded:

- Claude uses `systemPrompt: {type:"preset", preset:"claude_code", append: runtimeInstructions + T3_CODE_ORCHESTRATION_INSTRUCTIONS}` (`orchestration-v2/Adapters/ClaudeAdapterV2.ts:1052-1058`).
- Codex uses developer instructions (`provider/CodexDeveloperInstructions.ts`).
- ACP providers get a `<t3_code_instructions>` wrapper on the first prompt (`orchestrationInstructions.ts`).
- `delegate_task.role` is the only per-agent role knob.

**Missing for Grok-style memory:**

- a T3-owned memory store (facts, preferences, people, ongoing projects) with `memory_remember`, `memory_recall`, and `memory_forget` MCP tools;
- automatic extraction after each turn (the server already has a `TextGeneration` service for title, commit, and PR operations, `textGeneration/TextGeneration.ts`, which could gain a "summarize or extract" operation);
- injection of relevant memories per turn through the same instruction-append seam;
- semantic search (FTS5 or embeddings);
- a review and edit UI;
- a user-configurable persona block, set globally and per bot, injected across all adapters.

---

## 8. Background work and delegation

- **Daemon:** `t3 service install` sets up a systemd user unit with linger, or launchd (`docs/user/background-service.md`). Windows is not supported.
- **No client needed:**
  1. Commands go to the orchestrator, which decides events without I/O.
  2. `EventSink` commits events, projections, the receipt, and the **outbox** in one transaction.
  3. `EffectWorker` (`orchestration-v2/EffectWorker.ts`, `EffectOutbox.ts`) runs effects: provider turns, checkpoints, continuations.
- **Restart recovery:** `RestartContinuation.ts` (bounded automatic continuations), `ProviderRuntimeRecoveryService.ts`, and scheduled-task reset.
- **`BackgroundPolicy`** (`background/BackgroundPolicy.ts`) only throttles *opportunistic polling* (vcs, provider status, diagnostics) by client-activity leases and host power. It never gates agent runs.
- **Delegation** (`docs/orchestration-v2/orchestrator-mcp-server.md`):
  - `delegate_task` creates a child thread with lineage `subagent`.
  - An async child's terminal state produces a **delegated-completion message** that is *steered* into the parent's active turn or queued (`ProviderContinuationService.ts`, `NotificationMailbox.ts`). The wording is "Delegated task X reached a terminal state. Use task_status…".
  - Reading `task_status` acknowledges delivery.
  - Finalization replays from persisted events after a restart.
  - Privilege is never escalated, and `clientRequestId` makes calls idempotent.
- **Server-side watchers:** `PullRequestWatchReactor.ts` runs a 2-minute sweep, keeps fingerprints, and gives up after 8 failed reads. It is the reference pattern for generic monitors such as RSS, mailboxes, or prices: poll, decide whether something changed, and wake the thread with a `notification`.
- **Usage-limit recovery** (`UsageLimitRecoveryWorker.ts`): auto-resume or snooze a thread that hit a usage limit at the reported reset time. This is valuable for unattended bots.

---

## 9. Usage, limits, and telemetry

- **Usage summary** (`usage/UsageService.ts`, `usageAggregation.ts`, `usagePricing.ts`): scans Codex, Claude, Grok, OpenCode, Antigravity, and Pi transcripts and calls the Cursor API. It reports tokens, cache savings, and API-equivalent cost estimates, with custom prices and model mapping. RPC: `server.getUsageSummary`, `server.refreshUsageRates`.
- **Subscription limits** (`packages/contracts/src/providerUsageLimits.ts`): windows `{kind: session|weekly|monthly|other, usedPercent, resetsAt}` and reset credits. They come from `provider/claudeUsageLimits.ts`, `codexUsageLimits.ts`, `antigravityUsageLimits.ts`, and `ProviderUsageLimitsIngestion.ts`. CLIProxyAPI hubs report pooled accounts through `usage/UsageLimitSources.ts`.
- **UI:** the Usage page, the `/usage-limits` composer command, and the iOS and Android **Subscription usage widget** (`docs/user/usage.md`). Provider turns carry per-turn `turnTokenUsage`.
- **`resourceTelemetry/*`:** host and process CPU and memory through a Rust sidecar, for diagnostics only.
- **Answer:** yes, we can show the user their subscription usage and limits; it is already built.
- **Gaps:**
  - there is no MCP tool, so the bot cannot check its own budget before a heavy cron run;
  - there is no per-task or per-bot cost attribution;
  - there are no budget caps such as "pause schedules above 80% of the weekly window".

---

## 10. Webhooks and inbound: channel adapters

**What already works:**

- The generic webhook trigger posts a prompt into a thread (§1.5).
- An **outside-agent MCP** connection over OAuth can call `t3_thread_send`, `t3_thread_wait`, `t3_thread_read`, and `t3_pending_request_respond`.
- A full **WS-RPC** client can use `orchestration.subscribeShell`, `subscribeThread`, `dispatchCommand`, and `launchThread`.
- An HTTP read API serves `/api/orchestration/shell` and `/api/orchestration/threads/:id`.

**Why the webhook trigger is not a channel adapter:**

1. **The response is a fixed `202` JSON body.** It cannot echo Slack's `url_verification` challenge or answer WhatsApp/Meta's `GET hub.challenge` verification.
2. **Signature schemes:** only HMAC over the body is supported. Slack's `v0:{ts}:{body}` and the timestamp replay window are unsupported. Telegram's `X-Telegram-Bot-Api-Secret-Token` is a plain equality header, which is not supported, although the URL token covers it. Meta's `X-Hub-Signature-256` works.
3. **No routing.** Each task posts into one bound thread or creates a new thread per request. There is no `(channel, chatId)` → thread mapping and no dedupe by platform message id.
4. **No outbound path.** Replies stay in T3. Posting back would require the agent to hold the bot token, which T3's secret design deliberately prevents.
5. **No sender identity or allowlist.** Anyone holding the URL can inject prompts that run at the task's runtime mode, which is full-access by default.
6. **Ingress:** a public URL requires T3 Connect or user-supplied ingress. Telegram long polling and Slack Socket Mode need no ingress at all.

**Recommended shape:** a server-side **`ChannelService`** that follows the repository's "services, thin transports" rule.

- **Per-channel adapter**, starting with Telegram long polling.
- **New `channel_bindings` table** mapping `(channel, account, chatId)` to `threadId`, with a sender allowlist.
- **Inbound** messages go through `ThreadManagementService.sendToThread` (mode `auto`). This needs a new `creationSource`, because today's enum is `web|mobile|mcp|provider|server` (`orchestrationV2.ts:79`).
- **Outbound** comes from subscribing to thread events: post the final assistant message, attachments, and `html_preview` PNGs of `html_render` cards. Approvals and questions become inline buttons that dispatch `runtime-request.respond`.
- **Secrets** live in a connector vault (§3).
- The adapter should also act as a notification sink (§4).

---

## 11. Gap matrix

Effort: **S** ≤ 1 week, **M** = 1–3 weeks, **L** > 3 weeks, for one engineer familiar with Effect.

| Capability (Grok-bot) | Exists in T3 (file refs) | Partial / needs adaptation | Missing — must build | Effort |
|---|---|---|---|---|
| **Chat** | Durable threads and composer on web, desktop, and mobile. Provider adapters for Claude, Codex, and others (`orchestration-v2/Adapters/*`). Scratch "No project" threads (`project/ManagedProjectFolders.ts`). Queue and steer. Voice dictation on iOS (`docs/internals/voice-input.md`) | Coding-centric chrome (diffs, worktrees, PRs, checkpoints). Default `full-access` mode | A bot-first "home" conversation, hidden coding UI, bot profile selection | S–M (mostly UI) |
| **Autonomous task** | `t3_thread_launch`, `delegate_task` (async, worktree isolation, completion wake), `create_threads`. Daemon with outbox and restart recovery (`EffectWorker.ts`, `RestartContinuation.ts`). Limit auto-resume (`UsageLimitRecoveryWorker.ts`) | Coding defaults. Unbound MCP tasks hard-code worktree `main` (`OrchestratorMcpService.ts:235`) | Task templates and goals ("done" criteria), per-task budget caps, a task dashboard view | S |
| **Recurring schedule** | interval, fixed_time with weekdays (`scheduledTask.ts`). 5 s scheduler (`Scheduler.ts:60`). Missed-run skip and restart reset (`Schedule.ts:81`, `ScheduledTaskService.ts:879,933`). `schedule_task` MCP plus web and mobile editors | Server-local time zone only (`ScheduledTaskService.ts:271`). Interval drift. "Succeeded" means dispatched. Static prompts | Per-task IANA time zone, cron/RRULE, monthly, **one-shot reminders**, end date and max runs, `{{now}}`/`{{lastRun}}` variables, run → turn outcome tracking | S–M |
| **Proactive briefing** | fixed_time task bound to a thread, `html_render` cards, push on completion (`AgentAwarenessRelay.ts`). Wake notifications (`OrchestrationV2Notification`) | Push text is generic ("Review the completed task.", `agentAwareness.ts:69`). No "skip if nothing new" | A summary line for notifications (`TextGeneration` op), digest format, quiet hours and do-not-disturb, delivery to channels | M |
| **Webhook triggers** | `/api/hooks/:id/:token`, HMAC verify, rate and queue limits, template placeholders, delivery log, relay hold and dedupe (`scheduledTasks/*`, `RelayDeliveryProof.ts`) | Needs T3 Connect or your own ingress. Fixed 202. HMAC over body only. One thread per task. Signing secret in plaintext SQLite | Custom verifiers (Slack v0, challenge echo), per-payload routing key to thread, sender auth | S–M |
| **Memory** | Thread history, `t3_thread_read`, `t3_thread_search` (LIKE, `ThreadSearch.ts:106`), fork and merge-back, handoffs (`ContextHandoffService.ts`). Provider-native CLAUDE.md/AGENTS.md | Search is substring only. Handoff is a budgeted selection | Memory store with MCP tools, automatic extraction, per-turn injection, FTS or embeddings, review UI, privacy controls | M–L |
| **Connectors** | Provider-native MCP servers (user's Claude/Codex config). T3 MCP toolkit. **Collaborative browser with imported cookie profiles** (`preview/*`, `docs/user/browser-import.md`). Source-control integrations (`packages/source-control-*`). MCP Apps (Codex) | T3 does not manage or inject third-party MCP servers or their credentials. Configuration is per provider | Connector catalog (Gmail, Calendar, Drive, Notion, …), OAuth broker, MCP injection into every adapter, per-connector tool policy | L |
| **Approvals** | Runtime requests and cards (`orchestrationV2.ts:1114`, `Orchestrator.ts` ~7340). Permission modes. Questions with attachments. Secret cards. Subagent approvals bubble up. Push "Approval needed" | Tied to provider tool permissions and a *live* session (`ProviderSessionManager.ts` ~690). MCP cannot approve (`thread/tools.ts:169`). Full-access default bypasses everything | `request_approval` MCP tool for business actions, per-tool and per-connector policy (read auto, write ask), expiry and default-deny, approve from push or channel | M |
| **Notifications / push** | APNs and FCM through the relay, with Live Activities and Live Updates (`infra/relay/src/agentActivity/*`). Web and desktop OS notifications, sounds, badges (`ThreadNotificationCoordinator.tsx`). Unread, snooze, settle inbox (`Sidebar.logic.ts:983`) | Relay is T3-hosted (Cloudflare and Clerk). No content in payloads. Web notifications need an open tab | Web Push (service worker and VAPID), self-hostable sinks (ntfy, email, Telegram), notification content, per-bot routing | M |
| **Rich cards** | `html_render`, `html_preview` (`htmlRender/*`, `mcp/toolkits/html/*`). MCP Apps (`mcpApps/*`). Markdown media (`contracts/assets.ts`). Plans and PR cards | Renders only inside T3 clients. MCP Apps on Codex only | Card-to-channel conversion (PNG through `html_preview`, Block Kit, inline keyboards), an optional structured card schema | S–M |
| **Files** | Attachments up and down (`attachmentStore.ts`, `chatAttachment.ts:13`). `t3_thread_send_attachments`. Signed media URLs. Per-thread Scratch folders. Files in question answers | No file library across threads | A "My files" view and search, file bridging to and from channels | S |
| **Multi-channel** | Web, desktop, iOS, Android. Outside-agent MCP with OAuth (`docs/user/outside-agents.md`). WS-RPC (`rpc.ts`). Webhooks | Webhook route is unsuitable for chat (see §10) | **ChannelService** with Telegram, Slack, WhatsApp, Discord, and email adapters. Chat-to-thread binding table, sender allowlist, outbound delivery, approvals as buttons, new `creationSource` values | L |
| **Usage display** | Usage page, subscription windows and resets, `/usage-limits`, mobile widget (`usage/*`, `providerUsageLimits.ts`). Per-turn token usage. Auto-resume at reset | Not exposed to agents. No per-task attribution | `usage_limits` MCP tool, per-bot and per-schedule cost rollup, budget caps that pause schedules | S |
| **Persona** | Hard-coded instruction blocks (`ClaudeAdapterV2.ts:1052`, `orchestrationInstructions.ts`, `runtimeInstructions.ts`, `CodexDeveloperInstructions.ts`). Provider-native CLAUDE.md/AGENTS.md. `delegate_task.role` | Only git-writing custom instructions exist (4,000 characters) | User-configurable persona and system block (name, tone, rules) injected through all adapters, per-bot profiles, a "bot mode" instruction set that hides coding tools | S–M |
| *Secrets (extra)* | ServerSecretStore with 0600 files (`auth/ServerSecretStore.ts:172`). `request_secret` one-use refs (`secrets/SecretRequests.ts`) | Refs are consumed only by webhook signing. Provider environment variables are readable by the agent. No encryption at rest | Named persistent connector vault, injection into adapters and MCP configs, encryption (keychain or age), rotation and audit | M |
| *Web automation (extra)* | `preview_*` server browser with profiles and recordings (`preview/ServerBrowser.ts`) | Desktop-only cookie import | — (reuse as is) | S |

**Rough parity estimate:** about 55–65% of the backend primitives a Grok-style bot needs already exist and are production-hardened, covering scheduling, background execution, delegation, approvals, push plumbing, cards, and usage. The missing 35–45% clusters into four builds: **channels**, **memory**, a **connector and secret vault**, and **persona and bot-mode instructions**, plus smaller scheduling and notification upgrades.

---

## 12. Recommended build order for OpenBots

1. **Bot-mode instruction block and persona setting.** Add one new seam next to `T3_CODE_ORCHESTRATION_INSTRUCTIONS`, used by all adapters, plus a settings field. Effort S.
2. **Scheduling upgrades:**
   - a per-task `timeZone`;
   - an `at` one-shot schedule and a cron/RRULE schedule;
   - `{{now}}` and `{{lastRunAt}}` variables;
   - a fix for the unbound-task `baseRef:"main"`, using Scratch or the project default;
   - recording of the run's turn outcome.

   Effort S–M.
3. **ChannelService with Telegram first** (long polling, so no ingress): chat-to-thread bindings, allowlist, outbound final replies, PNG cards through `html_preview`, approvals and questions as inline buttons that dispatch `runtime-request.respond`. Then Slack (Socket Mode), then WhatsApp (Cloud API through a dedicated verifying route). Effort L.
4. **Connector secret vault**, built by extending `ServerSecretStore` with named, persistent, never-model-visible secrets and per-adapter or per-MCP injection. Add encryption at rest. Effort M.
5. **Memory service:** a SQLite table with FTS5, MCP tools, post-turn extraction through `TextGeneration`, and per-turn injection. Effort M.
6. **Notifications:** content summaries, a self-hostable sink (ntfy, Web Push, or Telegram), and quiet hours. Effort M.
7. **`usage_limits` MCP tool and budget caps on schedules.** Effort S.
8. **`request_approval` MCP tool and per-tool policies.** Effort M.

Constraints from AGENTS.md to honour:

- Every feature is a **service method** reachable from RPC, MCP, and scheduled runs alike.
- Contracts live in `packages/contracts`.
- Each way in needs a way out ("reverse states").
- Every surface must be covered: web, desktop, mobile, and remote and tunnel modes.

---

## 13. Caveats and things to verify before relying on them

- **Overnight approvals:** check whether a provider turn blocked on an approval request survives long waits without the session being idle-released (`ProviderSessionManager.ts` `DEFAULT_IDLE_TIMEOUT_MS`, `DEFAULT_MAX_IDLE_PIN_MS`). If it does not, bot approvals must use message-mode, as Codex async questions do.
- **Settled or archived threads:** behaviour when a scheduled run's bound thread is settled or archived. It could fail with `thread_not_sendable`, or it could silently stay settled. Auto-settle after 3 days could hide long-lived bot threads.
- **Webhook signing secrets** are stored in plaintext in SQLite, not in the secret store.
- **The relay** (APNs, FCM, managed tunnels, webhook URLs) is T3's hosted service. Open-bots self-hosters need a replacement path for push and ingress.
- **`vp run migrate-dev-db`** deliberately drops scheduled tasks and pending work when seeding dev databases (AGENTS.md "Test data"). Keep this in mind when testing bot schedules.
