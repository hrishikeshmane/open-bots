# 14: T3 chat implementation guide for OpenBots "0.5 Chat core"

Date: 2026-10-14. Source: `vendor/t3code` at tag `v0.0.46-nightly.20261012.3021` (commit `7b6d907574`). This was a read-only review; nothing was installed or run.

Every `file:line` below is relative to the T3 repo root (`vendor/t3code/`) unless it starts with `docs/`, `packages/bot-*`, `packages/fake-agent` or `apps/openbots` (those are ours).

Companion docs:
- `docs/research/06-t3code-client-layer.md`: the minimal client path.
- `docs/build/PLAN.md`, section "0.5 Chat core": the spec.
- `docs/hld/mockup.html`, lines 512-605: the design target. The parts this guide maps to are:
  - `.msg` / `.body`: bubble-less assistant text
  - `.user`: the tinted user bubble
  - `.worked`: "Worked for 48s ›"
  - `.event`: centered chips such as "Morning scan 7:30 AM" and "Created routine …"
  - `.card`: the draft card (Send / Edit) and the approval card (Allow once / Always allow / Deny)
  - `.pending`: the bobbing avatar with "Comparing offsite venues 12s"

Treatment codes used in section 1:

| Code | Meaning (mockup class) |
|---|---|
| **MD** | Bubble-less assistant markdown (`.msg .body`) |
| **UB** | User bubble tinted with the Bot's color (`.user`) |
| **LOG** | A step inside the collapsible "Worked for Xs ›" log (`.worked`) |
| **CHIP** | Centered event chip (`.event`) |
| **Q / A / S** | Question / approval / secret card (`.card`) |
| **DRAFT** | Draft-card presentation of an approval on an outbound connector tool |
| **ART** | Inline artifact card (HTML render, MCP app, attachment) |
| **HIDE** | Not rendered |

---

## 0. TL;DR

- **Render from client-runtime, derive in bot-kit.**
  - Inputs: `createEnvironmentThreadStateAtoms` / `createEnvironmentThreadDetailAtoms` give you `visibleTurnItemsAtom`, `pendingRequestsAtom`, `queueWorkflowAtom` and `historyAtom`.
  - bot-kit derives a `BotFeedRow[]` from them. Port mobile's pure `threadActivity.ts` two-stage pipeline in slimmed form, reusing client-runtime `work-log/*` and `@t3tools/shared` helpers.
- **24 turn-item types** (section 1). The mapping:
  - user and assistant messages become the bubble and bubble-less markdown;
  - tool items, reasoning and answered requests become steps in a per-run "Worked for Xs ›" log;
  - routines, schedule tools, memory-file edits, notifications, stops, compaction and handoffs become chips;
  - pending approvals, questions and secrets become inline cards;
  - an approval whose linked `dynamic_tool` is an outbound `<app>_<tool>` connector becomes a draft card;
  - `todo_list`, `checkpoint`, interrupt requests and workspace preparation are hidden.
- **Streaming** is a series of full-item `turn-item.updated` replacements, not deltas.
  - "Working" comes from `resolveThreadWorkingStartedAt`.
  - "Worked for" is `run.completedAt − workStartedAt`, formatted with `formatDuration`.
  - client-runtime handles reconnect, `afterSequence` and `LiveStreamBudget` overflow (resubscribe with backoff, replay or snapshot). bot-web only renders `status`.
- **Commands** all go through `threadEnvironment.*` (`startTurn` with `dispatchMode`, `interruptTurn`, `respondToApproval`, `respondToUserInput`, `dismissUserInput`, `setRuntimeMode`, `updateMetadata({modelSelection})`, `loadEarlierHistory`, queue ops) plus `serverEnvironment.answerSecretRequest`.
  - Never send `acceptAlways` to Claude; it means deny.
  - Draft and approval cards only exist when the thread runs in `approval-required` (or `auto-accept-edits` for Claude).
- **Copy very little.** Import `shared/markdownPipeline` and the client-runtime helpers.
  - Copy: `markdown-incremental.ts`, `WorkLog.tsx`, `MermaidDiagram.tsx`.
  - Adapt: highlighting, `SecretRequestCard`, approval actions, `HtmlRenderFrame` + `HtmlRenderDocument`, the question-draft helpers.
  - Write a slim `BotMarkdown` instead of porting `ChatMarkdown`.
- **The fake provider already works** (`packages/fake-agent`, registered as the ACP `fake` instance by `openbots --dev`). Extend it into a scripted DSL that emits connector MCP tool calls with permission requests, form elicitations, plan updates and `request_secret` via T3's injected `acp-mcp-call` bridge. That covers every card with no model spend.

---

## 1. Turn item catalogue

### 1.1 Where the data comes from

- **The union.** `OrchestrationV2TurnItem` is at `packages/contracts/src/orchestrationV2.ts:1463-1668` and has 24 members. The shared base fields are at `:1407-1426`:
  - identity: `id`, `threadId`, `runId`, `nodeId`, `providerThreadId`, `providerTurnId`, `nativeItemRef`, `parentItemId`;
  - ordering and state: `ordinal`, `status`, `title`, `startedAt`, `completedAt`, `updatedAt`;
  - presentation hints: `toolSurface`, `toolIcon`, `toolSource`.
- **Item status** is one of `idle | pending | running | waiting | completed | failed | cancelled | interrupted` (`:1328-1337`).
- **The rows to render** are `projection.visibleTurnItems` (`OrchestrationV2ProjectedTurnItem {position, visibility: local|inherited|synthetic, sourceThreadId, sourceItemId, item}`, `:1701-1708`), in `position` order. Read them through `createEnvironmentThreadDetailAtoms(...).visibleTurnItemsAtom` (`packages/client-runtime/src/state/threadDetail.ts:53-59`), not raw: that atom applies `createQuestionHistoryProjector` (`threadRequests.ts:118-173`), which back-fills answers on older user-input items.
- **What the projection already hides** (`packages/shared/src/orchestrationV2Timeline.ts:42-110`, used by the reducer):
  - items of `rolled_back` runs;
  - cancelled queued user messages;
  - superseded interrupt results.
- **Unknown item types** from a newer server are dropped at decode (`orchestrationV2.ts:1671-1681`, `:1894-1898`). A bot-web built against this tag degrades gracefully when T3 adds new types.
- **Wire trimming.** Tool payloads are cut down on the wire by `apps/server/src/orchestration-v2/WireProjection.ts:76-123`:
  - `command_execution.output` is **always** removed; `outputOmitted: true` marks that there was some.
  - `file_change` loses `diffStr`, `oldStr` and `newStr`, except for failed edits.
  - `dynamic_tool.input` is kept if it is at most 16 KB of JSON, otherwise reduced to a one-line preview (`:15`, `:37-73`). `output` is compacted, and `outputOmitted: true` is set when there was one.
  - `subagent.prompt`, `progress` and `result` are truncated to 32 KB.
  - Fetch the full item on demand with `orchestration.getTurnItem`. `turnItemNeedsDetailFetch` and `turnItemOutputText` in `packages/client-runtime/src/work-log/itemDetail.ts:140`, `:169` decide when that is needed. Mobile uses `useTurnItemDetail` (`apps/mobile/src/state/queries.ts:384-402`).

### 1.2 How T3 web turns items into rows (reference)

- **Items to entries:** `deriveTimelineEntriesFromVisibleTurnItems` (`apps/web/src/session-logic.ts:592-805`) produces entry kinds `message | proposed-plan | html-render | mcp-app | work | event` (`:125-174`).
  - `projectedWorkEntry` (`:430-568`) builds the `WorkLogPresentationEntry` that the shared client-runtime work-log helpers consume.
  - Tone is set at `:375-392` and status mapping at `:355-373`: pending, running and waiting become `inProgress`; cancelled and interrupted become `stopped`.
- **Entries to rows:** `deriveMessagesTimelineRows` (`apps/web/src/components/chat/MessagesTimeline.logic.ts:1383-2004`) produces `work`, `work-live`, `working`, `thinking`, `work-toggle`, `turn-fold` (the "Worked for X" fold), `message`, `event`, `proposed-plan`, `html-render`, `mcp-app` and others.
- **Rows to components:** dispatched in `TimelineRowContent` (`MessagesTimeline.tsx:2075-2158`).
- **Mobile** does the same in pure TS: `buildThreadFeed` (`apps/mobile/src/lib/threadActivity.ts:1727-1900`), then `deriveThreadFeedPresentation` (`:1230-1353`). See section 5.

### 1.3 Catalogue

| # | `type` (contracts line) | Key fields | When it appears | T3 web rendering | open-bots treatment |
|---|---|---|---|---|---|
| 1 | `user_message` (`:1469-1480`) | `messageId`, `text`, `attachments: ChatAttachment[]`, `context?`, `inputIntent` (`turn_start / queued_turn / steer / promoted_queued_to_steer`, `:1400-1405`), `createdBy` / `creationSource`, `scheduledTaskId?`, `senderThreadId?` | Every dispatched message. A queued message appears as soon as it is queued, but stays hidden if its run is cancelled. | `message` entry (`session-logic.ts:655-695`) → `UserTimelineRow` (`MessagesTimeline.tsx:2272-2647`; bubble at 2485, image grid at 2487-2530, files at 2531-2588). Sender label from `resolveUserMessagePresentation` (`packages/client-runtime/src/userMessage.ts:15-59`). | **UB**, with attachment thumbnails or file chips under it. **Exceptions:** (a) `scheduledTaskId` set (a routine run) → **CHIP** "⟳ *Routine name* · 7:30 AM", with the prompt text available on expand; look up the name in `serverEnvironment.scheduledTasksLive`. (b) `createdBy:"agent"` / `creationSource:"server"` (restart continuation, agent-to-agent) → small muted attribution line above the bubble. (c) `inputIntent:"steer"` → UB with a "steered" micro-label. (d) Ids `async-answer:<requestId>` that a `user_input_request` already folds in → **HIDE** (web `session-logic.ts:620-632`; mobile `threadActivity.ts:1756-1767`). |
| 2 | `assistant_message` (`:1481-1488`) | `messageId`, `text`, `streaming: boolean`, `attachments?` | Provider text for each turn segment. A turn with tool calls between text segments yields several. | `message` entry → `AssistantTimelineRow` (`MessagesTimeline.tsx:2833-2881`) → `ChatMarkdown` (`apps/web/src/components/ChatMarkdown.tsx:3415-3483`) with `isStreaming`. Empty text shows `""` while streaming and "(empty response)" afterwards (`:2835`). | **MD**, under the `.by` header (Bot name + time) on the first segment of a run only. Show the "Worked for" button above the **last** segment of a settled run (mockup puts it above `.body`). Render `attachments` as **ART** file chips, which T3 web does not render. |
| 3 | `reasoning` (`:1489-1494`) | `text`, `streaming` | Thinking blocks (Claude thinking, Codex reasoning summaries, ACP `agent_thought_chunk`). | Work entry with tone `thinking` (`session-logic.ts:458`). An all-reasoning group reads "Thought (×N)" (`packages/client-runtime/src/work-log/presentation.ts:646-655`). Live, the first sentence becomes the activity line via `liveThoughtLine` (`presentation.ts:764-777`). | **LOG** step "Thought", expanding to muted markdown. While live, it feeds the **pending row label** (`liveThoughtLine`). Settle stale in-progress reasoning the way mobile does (`settleSupersededReasoning`, `threadActivity.ts:1203-1228`). |
| 4 | `proposed_plan` (`:1495-1501`) | `planId`, `markdown`, `streaming` | Plan mode (`interactionMode:"plan"`), Claude `ExitPlanMode` (`ClaudeAdapterV2.ts:7983-8004`), or ACP `plan_update` with markdown (`packages/provider-acp/src/server/adapter.ts:3584-3597`). | `proposed-plan` entry (`session-logic.ts:697-715`) → `ProposedPlanCard` (`apps/web/src/components/chat/ProposedPlanCard.tsx:41`). Status comes from `projection.plans`. | **MD card** (a `.card` holding the plan markdown) with "Run this plan", which calls `startTurn` with `sourceProposedPlan` (`operations/commands.ts:183`). Bots rarely use plan mode; v1 can render plain **MD**. |
| 5 | `todo_list` (`:1502-1508`) | `planId`, `steps: {id, text, status: pending/running/completed, durationAnchorAt?, durationMs?}[]` (`:1239-1247`), `explanation?` | Codex `update_plan`, Claude TodoWrite, ACP `plan` / `plan_update` items (`adapter.ts:3562-3583`). Each update replaces the item in place. | **Dropped** from the timeline (`session-logic.ts:631`; mobile `threadActivity.ts:1766`). Shown in the composer instead: `deriveActivePlanState` (`session-logic.ts:261`) → `ComposerTasksBadge` (`ComposerTasksBadge.tsx:102`). | **HIDE** in the feed. Use the latest running step's `text` as the **pending row label** when there is no live tool or thought. Optional: a "3/5" progress chip in the pending row. |
| 6 | `user_input_request` (`:1509-1516`) | `requestId`, `questions: {id, header, question, options:{label, description, value?}[], multiSelect?, allowCustomAnswer?, initialAnswer?, required?}[]` (`:1249-1264`), `questionAnswer?` (filled once answered), `responseMode?: "message"` | Claude `AskUserQuestion`, Codex `request_user_input`, ACP form `elicitation/create` (`adapter.ts:5876-5936`). For ACP and Codex, approvals for **MCP tool calls** in approval-required mode also arrive as a form question, not as an `approval_request` (`adapter.ts:5804-5840`). | While pending: in the composer, `ComposerPendingUserInputPanel` (`ChatComposer.tsx:6817-6851`), driven by `derivePendingThreadRequests`. In the timeline: a work entry labelled "Input requested", later "Answered questions" (`session-logic.ts:554`), expanding to `QuestionAnswerHistory` (`MessagesTimeline.tsx:5874`). | **Q card** inline at the item's position while pending. Lettered options A/B/C…, a multi-select checkbox style when `multiSelect`, a free-text field when `allowCustomAnswer !== false`, and Dismiss only when `dismissible` (`threadRequests.ts:85-92`). Once answered, collapse to a one-line **LOG** step "Answered: <preview>" using `getQuestionAnswerPreview` (`packages/client-runtime/src/work-log/userInput.ts:23`). |
| 7 | `approval_request` (`:1550-1560`) | `requestId`, `requestKind: command / file-read / file-change / mcp-elicitation / permission` (`packages/contracts/src/providerPolicy.ts:37-43`), `prompt?` (a human summary, for example the tool title or command), `appName?`, `options?: {decision, label, warning?}[]` (`providerPolicy.ts:59-64`) | Only when the thread's runtime mode makes the provider ask. **Claude:** a permission callback is installed only for `approval-required` and `auto-accept-edits` (`ClaudeAdapterV2.ts:1732-1736`); the prompt is the SDK title/description or `summarizeClaudeToolRequest` (`:8015-8026`). **ACP:** only in `approval-required` (plus non-edit kinds in `auto-accept-edits`); `read`, `search` and `think` never ask; `full-access` auto-allows (`packages/provider-acp/src/server/clientPolicy.ts:101-109`, `183-219`). | While pending: in the composer, `ComposerPendingApprovalPanel` (`ComposerPendingApprovalPanel.tsx:11`) plus `ComposerPendingApprovalActions` (`ComposerPendingApprovalActions.tsx:32`; default options at `:25-30`), wired in `ChatComposer.tsx:6789-6815`. In the timeline: work entry "Approval requested" (`session-logic.ts:547`). | **A card** (or **DRAFT**, see 1.4) inline at the item's position while the request is pending. Buttons come from `approval.options` when the provider sent them. Otherwise use the mockup trio: **Allow once** = `accept`, **Always allow** = `acceptForSession`, **Deny** = `decline`. Do **not** send `acceptAlways` unless it is in `options`: Claude treats anything that is not `accept`/`acceptForSession` as deny (`ClaudeAdapterV2.ts:2411-2441`); only Codex MCP elicitations offer it (`apps/server/src/provider/CodexMcpElicitation.ts:160-165`). Disable buttons unless `responseCapability === "live"` (mobile `PendingApprovalCard.tsx:34-35`). Once resolved, collapse to a **LOG** step "Allowed: …" or "Denied: …" using the runtime request's `decision`. |
| 8 | `secret_request` (`:1642-1645`, fields `:1455-1461`) | `label`, `reason`, `placeholder?`, `secretStatus: pending / saved / declined / cancelled` | Only via T3's MCP tool `request_secret` (`apps/server/src/mcp/OrchestratorMcpService.ts:1759-1891`), which dispatches the internal `secret_request.record` (`orchestrationV2.ts:3221-3233`). The value never enters orchestration. | `event` entry (`session-logic.ts:752-761`) → `V2EventTimelineRow` → `SecretRequestCard` (`MessagesTimeline.tsx:3173-3181`; component `SecretRequestCard.tsx:28`). Pinned through turn folds (`session-logic.ts:338-349`). | **S card**, always visible and never folded into the log. Drive it with `secretRequestDisplay(item, row.visibility)` (`packages/client-runtime/src/secretRequest.ts:47-62`): pending shows a password field with `SECRET_REQUEST_PRIVACY_NOTE`; answered shows a one-line outcome. |
| 9 | `command_execution` (`:1528-1537`) | `input` (the command line), `output?` (never on the wire), `outputOmitted?`, `outputIndicatesFailure?`, `exitCode?` | Shell or Bash tools; ACP `execute` (`adapter.ts:3453-3465`). Also T3's synthetic "Preparing workspace" (`turnItemPresentation.ts:7-20`). | Work entry "Ran command" (`session-logic.ts:464`), grouped by `summarizeToolGroup` ("Ran N commands", `presentation.ts:543-578`). Expanded view: `V2ItemInspector` plus `FetchedToolOutput`. | **LOG** step "Ran `<program>`" (`commandProgramName`, `packages/client-runtime/src/work-log/command-label.ts:1367`), with output fetched on expand. **HIDE** workspace preparation (`turnItemIsWorkspacePreparation`). |
| 10 | `file_change` (`:1517-1527`) | `fileName`, `additions?`, `deletions?`, `changes?: {operation, path, oldPath?}[]` (`:1341-1347`); `diffStr` only for failed edits | Edit, Write and patch tools; ACP `edit` / `delete` / `move` (`adapter.ts:3380-3387`, `3466-3475`). | Work entry "Changed <file>" or "Changed N files" (`session-logic.ts:473`). | **LOG** step "Edited `<basename>`". **Special case:** an edit to the Bot's memory files (`MEMORY.md`, `USER.md`, `SOUL.md`, or anything under the Bot's `memory/` dir) also emits a **CHIP** "Memory updated · <file>" (PLAN 0.5 "memory updated"). That is a bot-kit rule keyed on `fileName` or `changes[].path`. |
| 11 | `file_search` (`:1538-1543`) | `pattern?`, `results?: {fileName, line?, column?, preview?}[]` | Grep and Glob; ACP `search` without a web variant (`adapter.ts:3428-3451`). | Work entry from `formatSearchToolLabel` (`session-logic.ts:486`). | **LOG** "Searched files for `<pattern>`". |
| 12 | `web_search` (`:1544-1549`) | `patterns?`, `results?: {title?, url?, snippet?}[]` | WebSearch and WebFetch; ACP `search` with a web variant, or `fetch` (`adapter.ts:3404-3427`, `3476-3497`). | Work entry "Searched the web" (`session-logic.ts:494`). | **LOG** "Searched the web: <first pattern>". Results become link chips on expand. |
| 13 | `dynamic_tool` (`:1658-1667`) | `toolName` (Claude: raw `mcp__<server>__<tool>`; ACP and Codex: `<server>.<tool>`; built-ins: `Read`, `Task`, …), `input: unknown`, `output?`, `outputOmitted?`, `viewedImagePath?`, plus `title`, `toolSource {key:"mcp:<server>", name, kind:"integration", icon?}` and `toolIcon` for MCP tools (`packages/provider-core/src/server/mcpToolPresentation.ts:22-67`) | **Every MCP tool** (connectors, T3's own `t3-code` tools), unknown provider tools, ACP `read` (as `toolName "Read"`, `adapter.ts:3390-3403`) and ACP `other` / `think`. Claude example: `apps/server/src/orchestration-v2/testkit/fixtures/claude_mcp_tool_presentation/output.ts:30-53`. | Work entry labelled from `classifyToolActivity` or the T3 tool definition (`session-logic.ts:528`). Group summaries such as "Used Gmail integration" come from `toolSource` (`presentation.ts:646-730`). **Completed `html_render`** → `html-render` entry → `HtmlRenderFrame` (`session-logic.ts:717-731`; `htmlRenderFromToolItem` at `packages/shared/src/toolOutput.ts:186-193`). **Completed MCP-app tool** → `mcp-app` entry → `McpAppFrame` (`session-logic.ts:733-750`; `mcpAppFromToolItem` at `toolOutput.ts:202-208`). | Sub-cases: **(a)** connector tool `<app>_<tool>` → **LOG** step "<App>: <tool verb>" with the app tile (mockup `.app-chip`), using `toolSource.name` and `toolIcon` when present. If it was approved through a draft, collapse to "Sent via Gmail ✓". **(b)** `html_render` → **ART** card (`HtmlRenderFrame`). **(c)** MCP app → **ART** (v1.1; needs `McpAppFrame` and the `mcpApps.*` RPCs). **(d)** T3 schedule tools (`schedule_task`, `update_scheduled_task`, `delete_scheduled_task`, `run_scheduled_task_now`; `packages/shared/src/t3McpToolPresentation.ts:134-145`, `:267-270`) once completed → **CHIP** "Created routine <name> · <when>" (mockup line 551). Resolve them with `resolveT3McpToolId`. **(e)** `request_secret` → **HIDE** the tool row; the `secret_request` item carries the UI. **(f)** anything else → **LOG**. |
| 14 | `subagent` (`:1646-1657`) | `subagentId`, `origin: provider_native / app_owned`, `driver`, `childThreadId`, `prompt`, `progress?`, `result` | Claude Agent/Task tool, Codex collab, T3 `delegate_task`. | `event` entry → `V2SubagentGroup` (`MessagesTimeline.tsx:3392-3503`) or `SubagentTimelineLink` (`V2LifecycleRow.tsx:211`). Siblings in the same provider turn merge (`MessagesTimeline.logic.ts:1833-1848`). | **LOG** step "Asked a helper: <prompt first line>" with elapsed time (`deriveSubagentElapsedMs`, `packages/shared/src/orchestrationTiming.ts:4-21`). While running it can be the pending label. Child-thread drill-down waits for v1.1. |
| 15 | `notification` (`:1464-1468`; fields `:1192-1200`) | `source: delegated_task / subagent / command / monitor / background_task / system`, `outcome`, `summary`, `detail?` | Background work finishing (Claude background Bash or monitors, delegated tasks); T3 itself, for example restart continuation (`source.kind:"system"`). | Standalone `work` row with tone `info` (`session-logic.ts:636-654`), linking to the child thread when there is one (`MessagesTimeline.tsx:5460-5476`). | **CHIP** "<summary>" with an outcome icon (✓ / ✕). It also serves as a response boundary for "Worked for", as on web (`MessagesTimeline.logic.ts:933-941`). |
| 16 | `error` (`:1583-1588`) | `failure: {class: usage_limit / provider_error / transport_error / permission_error / validation_error / unknown, message, code, retryable, resetAt?}` (`:1351-1378`), `retry?: {attempt, maxAttempts, retryDelayMs}` | Provider failures, retries in progress, usage limits, workspace-preparation failure (`code:"workspace_preparation_failed"`, `:540`). | `providerErrorPresentation` (`session-logic.ts:394-428`) → standalone work row (`MessagesTimeline.tsx:5508-5567`). | Failed, non-retrying → a red inline **error card** under the run: message plus "Try again", which calls `startTurn` with `manualContinuationOfRunId` (`commands.ts:170`). Usage limit → the same card with "Resets at <resetAt>". Retry in progress (`retry` set, status running) → only the **pending row label** "Retrying (2/5)…". Cancelled workspace-preparation errors → **HIDE**. |
| 17 | `system_notice` (`:1578-1582`) | `message` | Server warnings (for example "provider restarted", context warnings). | Work entry, `runtime.warning` (`session-logic.ts:509`). | **CHIP** in a muted warning tone. |
| 18 | `run_interrupt_request` (`:1568-1572`) | `message` | The user pressed Stop (`run.interrupt`). | Inline marker (`V2LifecycleRow.tsx:77`); skipped in rows (`MessagesTimeline.logic.ts:1591-1596`); mobile hides it (`threadActivity.ts:1770-1772`). | **HIDE**. |
| 19 | `run_interrupt_result` (`:1573-1577`) | `message` | An interrupt took effect. Superseded steer results are already hidden upstream. | `TimelineSystemDivider` "Run interrupted" (`V2LifecycleRow.tsx:96`). | **CHIP** "Stopped". The run's step log then reads "You stopped after Xs" (web `MessagesTimeline.logic.ts:1182-1189`). |
| 20 | `compaction` (`:1589-1596`) | `driver`, `summary?`, `beforeTokenCount?`, `afterTokenCount?` | Context compaction. | `context-compaction` row (`MessagesTimeline.logic.ts:1635-1649`) with the label from `contextCompactionLabel` (`presentation.ts:52-63`). | **CHIP** "Context compacted" while settled. While running it is the **pending row label** "Compacting context…". |
| 21 | `handoff` (`:1597-1618`) | provider/model from and to, `strategy`, `summary?` (stripped on the wire) | Provider or model switch mid-thread (`provider.switch`). | Divider with provider endpoints (`V2LifecycleRow.tsx:123`). | **CHIP** "Switched to <toModel>". |
| 22 | `fork` (`:1619-1633`) | `source`, `targetThreadId` | `thread.fork`. | Divider with an open-thread action (`V2LifecycleRow.tsx:160`). | **CHIP** (rare for Bots). |
| 23 | `thread_created` (`:1634-1641`) | `targetThreadId`, `targetRunId`, `targetProviderInstanceId`, `targetModel` | The agent created a thread (T3 `t3_thread_launch` / `create_threads`). | Resource card or work row "Created thread" (`session-logic.ts:446`, `V2LifecycleRow.tsx:171`, `MessagesTimeline.logic.ts:2018-2064`). | **CHIP** "Started <title>" (later: the Bot spawned a sub-Bot). |
| 24 | `checkpoint` (`:1561-1566`) | `checkpointId`, `scopeId`, `files` | Git or snapshot checkpoints after a turn. | **Dropped** (`session-logic.ts:631`). | **HIDE**. |

### 1.4 The draft card: outbound connector tools

**Goal.** Render an outbound connector call (Gmail send, Slack post) as the mockup's `.card` with To / Subject / body, instead of a generic approval (`docs/hld/mockup.html:530-546`, `:558-575`). This needs two things.

**1. Find the tool call behind the approval.** `ThreadPendingApproval` (`packages/client-runtime/src/state/threadRequests.ts:11-21`) only carries `detail` (the prompt), not the tool input. Link the `approval_request` item to its `dynamic_tool` item:

- **Primary link:** same `providerTurnId`, and `approval.nativeItemRef?.nativeId === tool.nativeItemRef?.nativeId`. Both adapters use the native tool-call id for both items:
  - Claude: the approval is built with `nativeItemId: nativeRequestId` (the tool-use id) at `ClaudeAdapterV2.ts:8020-8026`, ref at `:5511-5515`; the tool ref uses the same id at `:4202-4214`.
  - ACP: `nativeRequestId = params.toolCall.toolCallId` (`packages/provider-acp/src/server/adapter.ts:4764`, `:4783`).
- **Fallback 1 (Claude):** the approval's execution node has `parentNodeId === tool.nodeId` (`ClaudeAdapterV2.ts:5521-5524`; read it from `projection.nodes`).
- **Fallback 2:** the nearest preceding `dynamic_tool` in the same run whose status is `running`, `pending` or `waiting`.

**2. Classify the tool.** Parse `toolName` tolerantly, accepting `mcp__<server>__<tool>` (Claude), `<server>.<tool>` (ACP and Codex) or a bare `<tool>`. Then look up `<app>_<tool>` in the connectors adapter's classification (`read | write | outbound`, `docs/hld/open-bots-hld.html:525`).

- If the tool is outbound and the item `input` is not a truncated preview (`typeof input === "object"`), render the DRAFT card from the input:
  - **To:** `to`, `channel` or `recipient`;
  - **Subject:** `subject`;
  - **Body:** `body`, `text` or `message`, as a line-clamped preview;
  - **App:** tile and name from `toolSource` or our connector catalog;
  - **Header:** "Nothing sends until you approve".
- If the input is a string, the 16 KB wire cap was hit. Fetch the full item with `orchestration.getTurnItem`.
- **Buttons:** **Send** = `accept`, **Discard** = `decline`, and an overflow menu with "Always allow sends to …" = `acceptForSession`. Edits happen by replying in chat (HLD line 438).
- Put the per-app field mapping (`gmail_send` → `{to, subject, body}`, `slack_post` → `{channel, text}`) in **bot-kit** next to the classification, as a pure function `presentOutboundDraft(toolName, input) → {app, to, subject?, body} | null`.

**Runtime-mode caveat.** The card only exists if the provider asks:
- **Claude** asks only in `approval-required` or `auto-accept-edits` (permission callback, `ClaudeAdapterV2.ts:1732-1736`). In `auto` or `full-access` no callback is installed. Whether `permissions.ask` rules still prompt there is not visible in T3 code; treat it as **unsupported** and keep Bot threads in `approval-required`, as the HLD already requires (`docs/hld/open-bots-hld.html:533`).
- **ACP** agents (our fake agent) behave the same way through `clientPolicy.ts:101-109`.
- **ACP and Codex MCP-tool approvals** that arrive as tagged elicitations become a `user_input_request` with yes/no style questions (`adapter.ts:5804-5840`). bot-kit should recognise those too, using the question header or the request's `_meta` text, and fall back to the Q card.

---

## 2. Streaming semantics

### 2.1 Thread state sources (all in client-runtime)

| Need | Atom or function | Ref |
|---|---|---|
| Live projection, sync status, history meta | `createEnvironmentThreadStateAtoms(runtime).stateAtom(environmentId, threadId)`, an `AsyncResult<EnvironmentThreadState>` | `packages/client-runtime/src/state/threads.ts:920-964` |
| State shape | `{data: Option<Projection>, status: "empty" \| "cached" \| "synchronizing" \| "live" \| "deleted", error: Option<string>, history: ThreadHistoryMeta}` | `state/threadState.ts:6-18`; `ThreadHistoryMeta` at `state/threadHistoryMerge.ts:7-19` |
| Derived, memoized slices | `createEnvironmentThreadDetailAtoms(threads.stateAtom)` provides `visibleTurnItemsAtom`, `pendingRequestsAtom`, `queueWorkflowAtom`, `queuedCountAtom`, `turnSubagentsAtom`, `statusAtom`, `errorAtom`, `historyAtom` and `threadAtom`, each keyed by `{environmentId, threadId}` | `state/threadDetail.ts:24-199` |
| Run and working summary | `deriveThreadRuntime(projection)` gives `{status, activeRunId, activityStartedAt, lastError…}`. `deriveThreadActivityRun(projection)` gives the run that owns live work. `threadRuntimeIsActive`, `threadRuntimeHasInterruptibleRun` | `state/threadExecution.ts:224-288`, `:101-109`; `state/models.ts:66` |
| Working timer start | `resolveThreadWorkingStartedAt({latestRun, runtime})`, then `deriveRunlessWorkStartedAt(projection)` | `state/models.ts:322-338`; `threadExecution.ts:116-121` |
| Pending approvals and questions | `pendingRequestsAtom` → `derivePendingThreadRequests` | `state/threadRequests.ts:66-115` |

- **Subpath imports:** `@t3tools/client-runtime/state/threads`, which re-exports `threadDetail` and `threadCommands` (`threads.ts:966-979`), plus `…/state/thread-execution`, `…/state/thread-requests` and `…/state/models`.
- **Mobile wiring to copy:** `apps/mobile/src/state/threads.ts:18-49` and `apps/mobile/src/state/use-thread-detail.ts:30-97`.

### 2.2 How assistant text streams

**Server.** The server never sends deltas. Each update is a `turn-item.updated` event carrying the **whole item so far**: an `assistant_message` with growing `text` and `streaming: true`. A parallel `message.updated` event carries the same text on `projection.messages`.
- Some deltas are batched before emitting. Claude coalesces *reasoning* deltas with `makeProviderTextDeltaCoalescer({flushIntervalMs: 50})` (`apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts:5599-5601`), and Codex uses the same coalescer (`CodexAdapterV2.ts`). Assistant text can arrive once per native chunk. ACP text segments are emitted at `packages/provider-acp/src/server/adapter.ts:2413-2560`.
- Expect many updates per second, and batch renders per animation frame.
- On the live socket, `ThreadLiveEventCoalescer` groups events in 50 ms windows (`apps/server/src/orchestration-v2/ThreadLiveEventCoalescer.ts:18-19`). It keeps only the latest *running tool* update per item id (`:24-84`). Text and terminal updates are never dropped.

**Client.** `applyOrchestrationV2ProjectionEvent` (`packages/client-runtime/src/state/orchestrationV2Projection.ts:193-326`) handles `turn-item.updated` (`:291-312`) by upserting into `turnItems` by `id` and upserting the visible row by `sourceItemId`. The row is inserted in `ordinal` order (`:146-190`).
- The changed row gets a **new object**; unchanged rows keep their identity. Feed derivation should cache per row object (mobile uses a WeakMap, `threadActivity.ts:304-333`) so that only the streaming row re-renders.
- **End of stream:** the same item arrives with `streaming: false` (and `status: "completed"`). The run then moves to a terminal status.
- **Rendering:** while `streaming`, render markdown with T3's incremental parser (`apps/web/src/markdown-incremental.ts:37-107`). It caches the parsed prefix up to the last closed top-level code fence; web turns it on only while streaming and only when the text has a fence (`ChatMarkdown.tsx:3431-3442`). Skip Shiki caching for in-flight code blocks (`ChatMarkdown.tsx:1101-1131`).
- **Reasoning** streams the same way: a `reasoning` item with growing `text`.

### 2.3 Run status

`OrchestrationV2Run.status` (`packages/contracts/src/orchestrationV2.ts:455-466`) is one of:

| Group | Statuses |
|---|---|
| Active | `preparing` (workspace), `queued`, `starting` (provider spin-up), `running`, `waiting` (blocked on an approval or question; also briefly while a finished turn's checkpoint is captured, `state/threadWorkflows.ts:43-47`) |
| Terminal | `completed`, `interrupted`, `failed`, `cancelled`, `rolled_back` |

- The `OrchestrationV2Run` record is at `:543-588`. Its fields include `requestedAt`, `startedAt`, `completedAt`, `workStartedAt?` (on wake runs), `queuePosition`, `queueHeld` and `userMessageId`.
- Item-level status (`:1328-1337`) is separate. A tool item in a waiting run is usually `running` or `waiting`.
- At list level, `ThreadShell.status` and `pendingRuntimeRequest` give the same signal without loading the thread (doc 06 §2.2).

### 2.4 "Worked for Xs"

T3 computes the fold label in two places:
- web: `MessagesTimeline.logic.ts:1165-1189`;
- mobile: `deriveThreadFeedRunFolds`, `apps/mobile/src/lib/threadActivity.ts:1056-1197`.

Recommended bot-kit rule:

- **Group by run.** Group the feed items by `item.runId`. A user message without a run gets a synthetic key `runless:<messageId>`, as on mobile at `:1072-1077`.
- **When to show it.** Only fold a run once it is settled. Do not fold while the run is active, has a streaming message, or is `failed` (mobile `:1119-1128`). While the run is active, show the pending row instead (2.5).
- **Duration.** If `run.startedAt` and `run.completedAt` are both set, use `completedAt − (run.workStartedAt ?? run.startedAt)`. `orchestrationV2RunWorkStartedAt` (`orchestrationV2.ts:595-599`) keeps a wake from resetting the clock. Otherwise fall back to "from the run's user message `createdAt` to max(last assistant `updatedAt`, last item `completedAt ?? updatedAt`)", which is what web does at `:1172-1181`.
- **Formatting.** Use `formatDuration` from `@t3tools/shared/orchestrationTiming` (`packages/shared/src/orchestrationTiming.ts:36-53`). It yields `"4.2s"`, `"48s"` or `"1m 12s"`, which matches the mockup's "48s".
- **Label.** "Worked for X". When `run.status === "interrupted"`, use "You stopped after X" (web `:1182-1189`).
- **What the fold contains.** The run's LOG steps (section 1 treatments) in order. Work groups come from `summarizeToolGroup` / `toolGroupSummaryKind` (`packages/client-runtime/src/work-log/presentation.ts:646-760`), applied to `WorkLogPresentationEntry`s built the way mobile's `toWorkLogEntry` does it (`threadActivity.ts:713`).
- **What stays visible outside the fold.** The first and last assistant segments, ART cards, CHIPs, and any pending Q/A/S/DRAFT cards (mobile `:1131-1153`).

### 2.5 Pending / working row and current-step label

**Working.** Compute:
- `activeWorkStartedAt = resolveThreadWorkingStartedAt({latestRun: deriveThreadActivityRun(p), runtime: deriveThreadRuntime(p)}) ?? deriveRunlessWorkStartedAt(p)` (mobile does this in `apps/mobile/src/state/use-thread-composer-state.ts:404-422`).
- `isWorking = activeWorkStartedAt !== null && latestRun.status !== "preparing"` (`threadActivity.ts:1249`).

**Before the server answers.** Use the local send time (web `deriveActiveWorkStartedAt`, `apps/web/src/session-logic.ts:236-247`, `sendStartedAt`) so the row appears immediately on send.

**Timer.** A 1 s tick, formatted as seconds under a minute and with `formatDuration` above (web `formatWorkingTimer`, `MessagesTimeline.tsx:3565-3604`). That is the mockup's `.pending time`.

**Label priority.** First match wins. This is a simplified version of mobile `liveToolActivitySummary` (`threadActivity.ts:1604-1633`):

| Priority | Condition | Label |
|---|---|---|
| 1 | Run is `waiting` with a pending request | Hide the pending row; the card is the call to action (mobile hides its floating pill when a request is pending, `ThreadDetailScreen.tsx:493-563`) |
| 2 | A `compaction` item is running | "Compacting context" |
| 3 | The latest in-progress tool item | Its LOG label in the present tense: `resolveWorkEntryToolPresentation(entry, "inProgress")?.displayName` for T3 tools (`presentation.ts:199-215`), our connector label for `<app>_<tool>`, otherwise "Running `<program>`" via `commandProgramName` |
| 4 | The latest `reasoning` item is streaming | `liveThoughtLine(item.text)` (`presentation.ts:764-777`), which gives "Comparing offsite venues" in the mockup |
| 5 | The latest `todo_list` has a running step | that step's `text` |
| 6 | The latest `error` has `retry` | "Retrying (n/m)" |
| 7 | Run is `queued`, `preparing` or `starting` | "Queued", "Getting ready", "Starting" |
| 8 | Otherwise | "Thinking" |

Keep exactly one live slot (mobile `LIVE_ACTIVITY_ROW_ID`, `threadActivity.ts:1375`) so the row never flickers between two positions.

### 2.6 Interrupt

- **Command:** `threadEnvironment.interruptTurn({threadId})` (`packages/client-runtime/src/operations/commands.ts:785-849`).
  - It resolves the newest `preparing`, `starting`, `running` or `waiting` run.
  - If there is none, it targets the latest run when background work is still pending.
  - It dispatches `run.interrupt {runId, holdQueue: true}` (`orchestrationV2.ts:3011-3022`). Pass `runId` explicitly when you already know it; mobile passes `composer.interruptibleRunId` (`apps/mobile/src/features/threads/ThreadRouteScreen.tsx:632-647`).
- **What the user sees afterwards:**
  - the run ends `interrupted`;
  - a `run_interrupt_result` item appears (CHIP "Stopped");
  - the step log becomes "You stopped after X".
- **`holdQueue: true`** holds queued follow-ups (`run.queueHeld`). `queueWorkflowAtom.isHeld` reports it (`state/threadWorkflows.ts:127-163`). Offer "Resume queue", which calls `threadEnvironment.resumeThreadQueue({threadId})` (`queue.resume`, `commands.ts:983-991`).
- **Keyboard:** ⌘. maps to `interruptTurn`. The button is enabled when `threadRuntimeHasInterruptibleRun(deriveThreadRuntime(p))` (`threadExecution.ts:280-288`).

### 2.7 Steer and queue (`dispatchMode`)

**Wire form.** `message.dispatch.dispatchMode` (`orchestrationV2.ts:2958-2967`) is one of:
- `start_immediately`
- `queue_after_active`
- `steer_active {targetRunId}`
- `restart_active {targetRunId}`
- `defer_start`

**Client form.** Pass `StartThreadTurnInput.dispatchMode` with one of `"auto" | "queue" | "steer" | "restart" | "start"` (`commands.ts:184`). `startThreadTurn` (`commands.ts:687-777`) maps it to the wire form in one of two ways:
- **Server resolves it.** When the server advertises `capabilities.serverResolvedCommandContext` (`commands.ts:280-285`), the client sends `queue_after_active` for "queue". Everything else goes as `start_immediately` plus `deliveryIntent: "auto" | "steer" | "restart"`, and the server picks the mode.
- **Client resolves it.** Otherwise the client reads the projection. With no active run it sends `start_immediately`. Explicit modes map directly. For "auto" it falls through the provider session's `capabilities.turns` in this order: `supportsActiveSteering` → steer, `supportsQueuedMessages` → queue, `supportsSteeringByInterruptRestart` → restart, else queue.

**Composer rule.** Use `resolveComposerDispatchMode({running, alternateModifier, activeTurnDefault})` (`state/composerDispatch.ts:11-22`; `@t3tools/client-runtime/state/composer-dispatch`):
- While running, the default is "steer" and the alternate modifier toggles to "queue".
- Label the alternate with `alternateComposerDispatchAction` (`:24-32`).
- Web binds the alternate to Mod+Enter; mobile uses a long press.

**Queued messages.** These are **not** turn items until they are dispatched (`apps/web/src/session-logic.ts:570-575`). Show them in a queue tray above the composer from `queueWorkflowAtom.queuedRuns` (`{run, text, attachments, messageId}`, `threadWorkflows.ts:22-37`). The tray actions are:

| Action | Command |
|---|---|
| Edit | `editQueuedRun({threadId, runId, text})` |
| Cancel | `cancelQueuedRun({threadId, runId})` |
| Send now as steer | `promoteQueuedRun({threadId, queuedRunId, targetRunId})`, only if `canPromoteToSteer` |
| Reorder | `reorderQueuedRun({threadId, runId, beforeRunId})`, only if `canReorder` |

These commands are in `state/threadCommands.ts:339-372`; mobile's equivalent is `ThreadQueueControl.tsx`.

**Steered messages.** A steer shows up as a `user_message` with `inputIntent: "steer"` inside the active run.

### 2.8 History paging (`loadEarlierHistory`)

**First load.** The thread first loads a **bounded** snapshot over HTTP: `GET /api/orchestration/threads/:id/bounded`, about 77 rows or 10 user turns (`apps/server/src/orchestration-v2/threadHistoryPaging.ts:13-28`). It fills `state.history = {historyCursor, hasMoreHistory, loading, error, expanded, latestLocalTurnOrdinal}` (`threads.ts:803-843`).

**Older pages.** Run `threadEnvironment.loadEarlierHistory({environmentId, input: {threadId}})` (`state/threadCommands.ts:375-399`). This goes through the `ThreadHistoryController` service, which must be in the runtime layer (`ThreadHistoryController.layer`, as in `apps/mobile/src/connection/runtime.ts`), and then per thread through `loadEarlier` (`threads.ts:637-758`):
- `GET …/history?cursor=`;
- the page is merged with `mergeOlderHistoryIntoProjection`;
- the command returns `{_tag: "loaded" | "noop" | "busy" | "error"}` (`threadHistoryController.ts:9-13`).

**UI rule.**
- When `history.hasMoreHistory`, fire `loadEarlierHistory` from a top sentinel (IntersectionObserver).
- Show a spinner while `history.loading`; show `history.error` inline with Retry.
- Keep the scroll anchor across the prepend. `resolveWorkGroupScrollAnchor` (`work-log/scrollAnchor.ts:2`) covers expanding groups. For prepends, anchor on the first visible row's key and restore its offset.
- Mobile's control is at `ThreadFeed.tsx:2785-2819`.

### 2.9 Reconnect and `afterSequence`

The client-runtime handles all of this; bot-web only renders `state.status`.

**Resume cursor.** `lastSequence` is seeded from the cache or retained resume snapshot (`threads.ts:220-229`). Each event advances it, unknown event types included (`:446-465`).

**Subscribe input.** On every new session, `subscribeDynamic` rebuilds the input (`threads.ts:796-907`) as `orchestration.subscribeThread {threadId, afterSequence, requestCompletionMarker, acceptBoundedSnapshot, acceptCompactTurnItems}`.

**Server side** (`apps/server/src/ws.ts:868-930`):
- It replays the stored events after `afterSequence`, up to `THREAD_RESUME_MAX_REPLAY_EVENTS = 128` (`apps/server/src/orchestration-v2/ThreadStream.ts:15`), within a byte budget.
- If the gap is larger, it sends a fresh (bounded) `snapshot`.
- It then streams live, with a `synchronized` marker between catch-up and live.

**Status transitions** (`threads.ts:310-355`, `571-581`):
- `cached` before the socket is up;
- `synchronizing` during catch-up;
- `live` after the marker;
- back to `cached` on disconnect.

A warm return within 5 minutes reuses the retained state with no "syncing" flash (`threads.ts:153-168`; `THREAD_SNAPSHOT_IDLE_TTL_MS`).

**UI rule.**
- Show a subtle "Reconnecting…" banner from the *connection* state (`createEnvironmentCatalogAtoms(...).stateAtom(envId)` → `connectionProjectionPhase`, doc 06 §3.4).
- Show "Syncing…" only if `status === "synchronizing"` lasts more than about 400 ms (mobile `useDelayedStatus`, `ThreadDetailScreen.tsx:470-485`; client-runtime `delayed-status` subpath).
- Never clear the feed while reconnecting. `data` stays `Some`.

**Persistence.** The cache saves only once runs settle (`shouldPersistThread`, `threads.ts:112-124`). A reload during streaming re-fetches the bounded snapshot, which is correct.

### 2.10 `LiveStreamBudget` overflow

**Server.** Each subscription has a live buffer of at most **1,000 items or 8 MiB** of serialized events (`apps/server/src/orchestration-v2/LiveStreamBudget.ts:17-18`, `:40-104`). When a slow client lets it fill, the server fails the stream with `LiveStreamBufferError("The live event buffer is full. Resume from the last received sequence.")` (`:68-85`). Wiring: `ws.ts:1040`, `:1801`, and the thread coalescer `ThreadLiveEventCoalescer.ts:95`.

**Client.** It treats this as an *expected* RPC failure in `subscribeDynamic` (`packages/client-runtime/src/rpc/client.ts:353-381`):
1. `onExpectedFailure` → `setStreamError(message)`, which sets `status` to `cached` and `error` to `Some(msg)` (`threads.ts:345-354`, `:903-905`);
2. it waits with backoff starting at 250 ms (`retryExpectedFailureAfter`, `threads.ts:905`; doubling, capped);
3. it resubscribes with `afterSequence = lastSequence`;
4. the server replays or snapshots as in 2.9;
5. the first applied event clears `error` (`threads.ts:529-535`).

**bot-web.** No special handling is needed. Do not surface `state.error` as a blocking error while `data` is `Some`; at most show a muted "Catching up…" tag. Transport failures, as opposed to expected ones, simply wait for the next session (`rpc/client.ts:341-352`).

---

## 3. Commands (exact client-runtime calls)

### 3.1 Setup and calling convention

```ts
// bot-web/src/state/*.ts: mirrors apps/mobile/src/state/threads.ts:18-25 and apps/web/src/state/*
import { createEnvironmentThreadStateAtoms, createEnvironmentThreadDetailAtoms,
         createThreadEnvironmentAtoms } from "@t3tools/client-runtime/state/threads";
import { createServerEnvironmentAtoms } from "@t3tools/client-runtime/state/server";
import { createAttachmentEnvironmentAtoms } from "@t3tools/client-runtime/state/attachments";
import { createAssetEnvironmentAtoms } from "@t3tools/client-runtime/state/assets";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

export const threads = createEnvironmentThreadStateAtoms(rt);
export const threadDetails = createEnvironmentThreadDetailAtoms(threads.stateAtom);
export const threadEnvironment = createThreadEnvironmentAtoms(rt, shellSnapshotAtom); // threadCommands.ts:141
export const serverEnvironment = createServerEnvironmentAtoms(rt /* , … */);        // server.ts:612
export const attachmentEnvironment = createAttachmentEnvironmentAtoms(rt);           // attachments.ts:25-37
export const assetEnvironment = createAssetEnvironmentAtoms(rt);                     // assets.ts:103-177
```

**Calling a command.** Every command is an `AtomCommand<{environmentId, input}, A, E>` (`packages/client-runtime/src/state/runtime.ts:106-109`, `:673-692`). Run it in one of two ways:
- `runAtomCommand(registry, cmd, {environmentId, input})` (`runtime.ts:302-312`), which resolves to `AsyncResult.Success | Failure`;
- the React hook `useAtomCommand(cmd)` (copy the 23 lines of `apps/web/src/state/use-atom-command.ts`).

**Ordering.** Thread commands are serialized per `(environmentId, threadId)` (`threadCommands.ts:144-149`), so a send followed by a stop keeps its order.

**Ids.** Create ids with the branded constructors from `@t3tools/contracts`: `MessageId.make(crypto.randomUUID())`, `ThreadId.make(…)`, `CommandId.make(…)`. `commandId` is optional on every input; client-runtime allocates one (`commands.ts:265-271`).

### 3.2 Start a turn on an existing thread

```ts
await run(threadEnvironment.startTurn, { environmentId, input: {
  threadId,
  message: { messageId: MessageId.make(uuid()), role: "user", text, attachments /* 3.9 */ },
  runtimeMode: projection.thread.runtimeMode,           // required by the type; NOT sent on this path
  interactionMode: projection.thread.interactionMode,   // same
  // modelSelection?: ModelSelection,                   // per-turn override → message.dispatch.modelSelection
  // titleSeed?: string,                                // only matters for the first message
  dispatchMode: "auto",                                 // see 3.4
}});
```

- **Code path:** `startThreadTurn` (`packages/client-runtime/src/operations/commands.ts:631-778`). With no `bootstrap`, it persists attachments (`:287-312`) and then dispatches `message.dispatch` with `createdBy:"user"` and `creationSource:"web"` (`:758-777`).
- **Mode changes are separate.** `runtimeMode` and `interactionMode` are **not** applied by `message.dispatch`. Change them first with the commands in 3.8; mobile's outbox does this before `startTurn` (`apps/mobile/src/state/use-thread-outbox-drain.ts:669-672`, `920-953`).

### 3.3 Create a thread and send the first message (one RPC)

```ts
await run(threadEnvironment.startTurn, { environmentId, input: {
  threadId: ThreadId.make(uuid()),
  message: { messageId: MessageId.make(uuid()), role: "user", text, attachments: [] },
  runtimeMode: "approval-required",          // Bot default (HLD: never full-access)
  interactionMode: "default",
  modelSelection,                            // { instanceId: ProviderInstanceId, model, options? }
  // titleSeed: text,                        // omit for Bot home threads: it sets generateTitle:true,
                                             // which spends a provider call (commands.ts:671-672)
  bootstrap: { createThread: {
    projectId, title: bot.name, modelSelection, runtimeMode: "approval-required",
    interactionMode: "default", branch: null, worktreePath: null,
    createdAt: new Date().toISOString(),     // required (commands.ts:148-157); doc 06's sketch omits it
  }},
}});
```

- **What it sends.** With `bootstrap.createThread`, `startThreadTurn` calls `orchestration.launchThread` once (`commands.ts:645-685`). The payload is `OrchestrationV2ThreadLaunchInput` (`orchestrationV2.ts:3283-3304`): `{commandId, creationSource, threadId, projectId, title, generateTitle, modelSelection, runtimeMode, interactionMode, workspaceStrategy: {type:"root"}, initialMessage: {messageId, text, attachments}}`.
- **Result:** `{threadId, projection, resumed}` (`:3306-3311`).
- **Creating without a message.** Use `threadEnvironment.create({threadId, projectId, title, modelSelection, runtimeMode, interactionMode, branch:null, worktreePath:null})`, which sends `thread.create` (`commands.ts:397-414`). Then call 3.2.
- **Raw form.** Our `packages/fake-agent/src/smoke.ts` (the `launchThread` call near the top of the program) shows the raw RPC from Node.

### 3.4 Steer and queue

Use the same `startTurn` as 3.2, with one of these `dispatchMode` values:

| Intent | `dispatchMode` | Wire form |
|---|---|---|
| Steer the running turn | `"steer"` | `steer_active{targetRunId}`, or `deliveryIntent:"steer"` on servers that resolve context |
| Queue after it | `"queue"` | `queue_after_active` |
| Let the server and provider decide | `"auto"` | see 2.7 |
| Stop and restart with the new text | `"restart"` | `restart_active` |
| Force a new run | `"start"` | `start_immediately` |

- **Composer choice:** `resolveComposerDispatchMode({running: threadRuntimeIsActive(runtime), alternateModifier: e.metaKey || e.ctrlKey})` (`state/composerDispatch.ts:11-22`).
- **Promote a queued message to a steer:** `threadEnvironment.promoteQueuedRun({threadId, queuedRunId, targetRunId: activeRun.id})`, which sends `queued-message.promote-to-steer` (`commands.ts:1005-1015`).
- **Other queue actions:**
  - `cancelQueuedRun({threadId, runId})`
  - `editQueuedRun({threadId, runId, text, edit?: {messageId, attachments}})`
  - `reorderQueuedRun({threadId, runId, beforeRunId})`
  - `resumeThreadQueue({threadId})`

### 3.5 Interrupt

```ts
await run(threadEnvironment.interruptTurn, { environmentId, input: { threadId /*, runId? */ } });
// → run.interrupt { runId, holdQueue: true }   (commands.ts:785-849)
// subagent only: input.subagentId → subagent.stop (commands.ts:788-799)
```

### 3.6 Respond to an approval

```ts
await run(threadEnvironment.respondToApproval, { environmentId,
  input: { threadId, requestId: approval.requestId, decision } });
// → runtime-request.respond { requestId, decision }   (commands.ts:851-861; contracts :3059-3067)
```

What each `decision` does (`ProviderApprovalDecision`, `packages/contracts/src/providerPolicy.ts:50-57`):

| `decision` | Claude (`ClaudeAdapterV2.ts:2411-2441`) | ACP (`packages/provider-acp/src/server/adapter.ts:1074-1085`) | open-bots button |
|---|---|---|---|
| `accept` | allow once (`user_temporary`) | the agent's `allow_once` option | **Allow once**, **Send** (draft) |
| `acceptForSession` | allow, plus session permission updates (`user_permanent`) | `allow_always` (may persist; Grok saves it per project) | **Always allow** |
| `acceptAlways` | **treated as deny**; only valid if `options` lists it (Codex MCP elicitation, `CodexMcpElicitation.ts:160-165`) | not mapped | show only when advertised |
| `decline` | deny ("User declined") | `reject_once` | **Deny**, **Discard** (draft) |
| `cancel` | deny with `interrupt: true`, which stops the turn | cancelled outcome | not shown (Stop covers it) |

- **Provider-advertised options.** When `approval.options` is present, render exactly those, with `label` and `warning` (`providerPolicy.ts:59-64`).
- **Pending state.** Disable the buttons while the command is in flight. The card disappears when `runtime-request.updated` sets the status to `resolved`.

### 3.7 Answer a question, or answer a secret request

```ts
// Question (user_input_request)
const answers = buildPendingUserInputAnswers(pending.questions, drafts); // null until every required question has an answer
await run(threadEnvironment.respondToUserInput, { environmentId,
  input: { threadId, requestId: pending.requestId, answers /*, attachmentsByQuestionId? */ } });
// → runtime-request.respond { requestId, answers }   (commands.ts:863-876)

// Dismiss (only when pending.dismissible)
await run(threadEnvironment.dismissUserInput, { environmentId, input: { threadId, requestId } });
// → thread.user-input.dismiss   (commands.ts:878-887)
```

- **Answer format:** `Record<questionId, string | string[]>`.
  - A selected option contributes its `option.value ?? option.label`.
  - Multi-select gives `string[]`.
  - Custom text wins over a selected option.
  - The rules are in `apps/web/src/pendingUserInput.ts:42-73` and `:137-152`; the identical mobile copy is at `apps/mobile/src/lib/threadActivity.ts:1635-1720`.
  - Move these pure draft helpers into **bot-kit**.
- **Lettered options:** A, B, C… are presentation only. The answer is still the option value.

```ts
// Secret (secret_request item). The value goes to secrets.answerRequest, never to orchestration.
const input = secretRequestAnswerInput(item, { type: "save", secret: value })  // or { type: "decline" }
if (input) await run(serverEnvironment.answerSecretRequest, { environmentId, input });
// input = { threadId, turnItemId: item.id, answer: { type: "save", secret } | { type: "decline" } }
// packages/client-runtime/src/secretRequest.ts:67-79; contracts secretRequest.ts:9-17; command server.ts:1336-1344
```

- **Error copy:** use `secretRequestFailureMessage(failure)` (`secretRequest.ts:87-101`). It never echoes the value.
- **Clearing the field:** clear it on success. The item flips to `secretStatus: "saved"`.

### 3.8 Change the model or runtime mode for a thread

```ts
await run(threadEnvironment.setRuntimeMode, { environmentId,
  input: { threadId, runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access" } });
// → thread.runtime-mode.set   (commands.ts:609-618)

await run(threadEnvironment.updateMetadata, { environmentId,
  input: { threadId, modelSelection: { instanceId, model, options } } });
// → thread.model-selection.set (or a legacy type on old servers)   (commands.ts:564-607)

await run(threadEnvironment.setInteractionMode, { environmentId, input: { threadId, interactionMode: "default" | "plan" } });
```

- **No dedicated model command.** There is no `setModelSelection` command; model changes go through `updateMetadata`.
- **One-off model.** A per-message model override is `startTurn({…, modelSelection})`.
- **Model chip contents.** Build it from `serverConfig.providers` (doc 06 §3.4 step 3). Mobile has an extra `deriveReportedModelSelection` for the model the provider actually reported (`threadExecution.ts:150-169`).
- **Approval-mode chip.** "Ask first" maps to `approval-required`. Show the thread's `projection.thread.runtimeMode`.

### 3.9 Attach files

There are two paths. The resulting `ChatAttachment` goes into `message.attachments` (schemas in `packages/contracts/src/chatAttachment.ts:149-240`).

**1. Inline images (simplest).**
- Pass `UploadChatImageAttachment {type:"image", name, mimeType, sizeBytes, dataUrl}` (`:200-211`) directly in `message.attachments`.
- `startThreadTurn` uploads it via `assets.persistChatAttachments` and swaps in the stored `ChatImageAttachment {type:"image", id, …}` (`commands.ts:287-312`).
- Limit: 10 MiB per image (`PROVIDER_SEND_TURN_MAX_IMAGE_BYTES`, `:15`).

**2. Upload-URL (files and large images).**

```ts
const result = await runAttachmentUploadCycle({            // state/attachments.ts:153-209
  registry, createUploadUrl: attachmentEnvironment.createUploadUrl, remove: attachmentEnvironment.remove,
  environmentId,
  upload: { type: "file", name: file.name, mimeType: file.type || "application/octet-stream", sizeBytes: file.size },
  resolveUploadUrl: (rel) => resolveAssetUrl(httpBaseUrl, rel),
  transport: (url) => xhrPost(url, file),                  // POST raw bytes + Content-Type (web attachmentUploadQueue.ts:151-181)
});
// then: { type: "file", id: result.attachmentId, name, mimeType, sizeBytes }  → message.attachments
```

- **Limits:** clamp file size with `clampFileAttachmentUploadBytes(serverConfig.environment.capabilities.fileAttachments.maxUploadBytes)` (`attachments.ts:216-218`). Per message: at most 100 attachments, images at most 80 MiB in total (`chatAttachment.ts:13-17`, `getProviderAttachmentLimitError` `:220-237`).
- **Expiry:** pending uploads expire. Before sending a draft that has been waiting, run `verifyPersistedAttachmentUpload` (`attachments.ts:69-92`).
- **Rendering any stored attachment** (user bubble thumbnails, file chips, `HtmlRenderFrame`):
  - query `assetEnvironment.createUrl({environmentId, input: {resource: {_tag: "attachment", attachmentId}}})`;
  - convert with `assetUrlStateFromResult(result, httpBaseUrl)`, which applies `resolveAssetUrl` (`assets.ts:58-101`).
  - URLs are signed and expire (`expiresAt`); the atom refreshes them (`refreshIntervalMs`, `assets.ts:140-148`).

---

## 4. Copy list for `packages/bot-ui` (and what to import instead)

**Rule of thumb.** Anything T3 already keeps in `packages/shared` or `packages/client-runtime` is pure TS, so **import it, never copy it**. Copy only React files from `apps/web`, and record each one in `packages/bot-ui/sync-manifest.json` / `SYNC.md` with mode `copy` or `adapted` (the existing `scripts/sync-ui.mjs` workflow).
- **Deps to add.** bot-kit needs `@t3tools/client-runtime` and `@t3tools/shared` as `workspace:*` deps; today its `package.json` lists only `contracts` and `effect`.
- **Purity.** Every subpath in 4.1 imports only contracts, shared, effect and sibling pure modules, so none of them pull in connection or RPC code. I checked their import lists: `state/models.ts`, `threadExecution.ts`, `threadWorkflows.ts`, `threadRequests.ts`, `subagentRuntime.ts`, `subagentDisplay.ts`, `turnItemPresentation.ts`, `composerDispatch.ts`, and all of `work-log/*`.

### 4.1 Import directly (pure, no copy)

| Need | Import | Notes |
|---|---|---|
| Markdown plugin lists | `@t3tools/shared/markdownPipeline`: `CHAT_MARKDOWN_REMARK_PLUGINS`, `CHAT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS`, `CHAT_MARKDOWN_REHYPE_PLUGINS`, `shouldPreserveAssistantLineBreaks` (`packages/shared/src/markdownPipeline.ts:172-198`, `:291`) | Covers gfm, GitHub alerts, Codex directives, a sanitize schema with T3 link protocols, and raw HTML. Its deps (`unified`, `remark-gfm`, `remark-breaks`, `rehype-raw`, `rehype-sanitize`) come with `@t3tools/shared`. bot-ui must add **`react-markdown` ^10.1.0** (web pins it at `apps/web/package.json:69`). |
| Durations | `@t3tools/shared/orchestrationTiming`: `formatDuration`, `deriveSubagentElapsedMs` | |
| HTML render refs | `@t3tools/shared/htmlRender` (`HTML_RENDER_COLUMN_WIDTH`, `htmlRenderFrameHeight`, `htmlRenderFileName`, `htmlRenderTheme`) and `@t3tools/shared/toolOutput` (`htmlRenderFromToolItem`, `mcpAppFromToolItem`, `compactDynamicToolOutput`) | |
| Tool labels | `@t3tools/shared/toolActivity` (`classifyToolActivity`, `dynamicToolTitle`, `formatSearchToolLabel`, `formatReadToolLabel`) and `@t3tools/shared/t3McpToolPresentation` (`resolveT3McpToolId`, `resolveT3McpToolDefinition`) | |
| Work-log logic | `@t3tools/client-runtime/work-log/presentation`, `/tool-presentation`, `/item-detail`, `/command-label`, `/user-input`, `/scroll-anchor` | `summarizeToolGroup`, `toolGroupSummaryKind`, `toolGroupAction`, `resolveWorkEntryToolPresentation`, `liveThoughtLine`, `contextCompactionLabel`, `extractToolActivityPresentation`, `turnItemNeedsDetailFetch`, `commandProgramName`, `getQuestionAnswerPreview` |
| Requests, runtime, queue | `@t3tools/client-runtime/state/thread-requests`, `/state/thread-execution`, `/state/models` (`resolveThreadWorkingStartedAt`, `threadRuntimeIsActive`), `/state/thread-workflows`, `/state/composer-dispatch`, `/state/turn-item-presentation` | |
| Secrets, user messages, images | `@t3tools/client-runtime/secret-request`, `/user-message`, `/markdown-images` (`classifyMarkdownImageSource`) | |
| Attachments and assets | `@t3tools/client-runtime/state/attachments` (`runAttachmentUploadCycle`, `formatAttachmentSize`, …) and `/state/assets` (`createAssetEnvironmentAtoms`, `resolveAssetUrl`, `assetUrlStateFromResult`) | |
| Projection reducer, for tests | `@t3tools/client-runtime/state/orchestration-v2-projection` (`applyOrchestrationV2ProjectionEvent`) | |

### 4.2 Copy or port into bot-ui (React)

| Upstream file (lines) | Mode | Deps | Strip or change | Pure? |
|---|---|---|---|---|
| `apps/web/src/markdown-incremental.ts` (107) | **copy** → `bot-ui/src/markdown/incremental.ts` | `mdast` / `unified` types only | nothing | Yes: no React or DOM. It could live in bot-kit, but it is a render concern, so keep it in bot-ui. |
| `apps/web/src/components/ChatMarkdown.tsx` (3,483; about 95 imports including `rightPanelStore`, preview/browser, PR linking, editors, file explorer) | **do not copy.** Write `bot-ui/src/markdown/BotMarkdown.tsx` (about 150 lines), using `ChatMarkdown.tsx:3415-3483` (top-level component) and `:3349-3410` (`pre` renderer) as reference. | `react-markdown`, `@t3tools/shared/markdownPipeline`, the incremental plugin while streaming, `CodeBlock` (next row) | Keep: link overrides (`target=_blank rel=noopener`), image handling via `classifyMarkdownImageSource`, a table scroll wrapper, the `data-streaming` fade (`apps/web/src/index.css:2017-2022`). Drop: file and PR links, citations, find-in-thread, skills, preview links. | Yes (props only) |
| `apps/web/src/lib/syntaxHighlighting.ts` (39) + `lib/incrementalHighlighting.ts` (74) + `components/chat/HighlightedCodeLines.tsx` (48) | **adapted** → `bot-ui/src/markdown/CodeBlock.tsx` + `highlight.ts` | `@pierre/diffs` (catalog 1.5.2, **patched** by T3; this is the Shiki 4.2 wrapper T3 uses), `hast-util-to-jsx-runtime` | Inline `resolveDiffThemeName` (`lib/diffRendering.ts:5-14`, `pierre-light` / `pierre-dark`) instead of copying `diffRendering.ts` (378 lines, diff parsing). Keep the **Oniguruma-only** rule (`syntaxHighlighting.ts:10-16`) and the fallback to `text` (`:25-35`). Lazy-import the highlighter. While streaming, skip the cache as `ChatMarkdown.tsx:1101-1159` does. | Yes |
| `apps/web/src/components/chat/WorkLog.tsx` (141: `WorkLogBlock`, `WorkLogList`, `WorkLogButton`, `WorkLogRow`, `WorkLogDetails`) | **copy** | React and `cn` only | Restyle via wrappers to match the mockup's `.worked` and step list | Yes |
| `apps/web/src/components/chat/MermaidDiagram.tsx` (217) | **copy**, optional v1.1 | `dompurify`, `mermaid` (lazy), `ui/button` | none | Yes |
| `apps/web/src/components/chat/SecretRequestCard.tsx` (179) | **adapted** | `@t3tools/client-runtime/secret-request`, `state/runtime`, `serverEnvironment`, `useAtomCommand`, `ui/button`, `ui/input`, `WorkLogRow` | Re-point `../../state/server` and `../../state/use-atom-command` to bot-web's bindings by passing them in as props (bot-ui must not import bot-web), and restyle as `.card`. The submit flow at `:56-101` stays. | Yes once the command arrives as a prop |
| `apps/web/src/components/chat/ComposerPendingApprovalActions.tsx` (116) | **adapted** → `ApprovalActions.tsx` | `ui/button`, `ui/menu`, `ui/tooltip`; `composerEventScope` | Drop `composerFloatingLayerProps` (composer-scoped). Replace `DEFAULT_APPROVAL_OPTIONS` (`:25-30`) with the mockup trio (3.6). Keep the `options[]`, `warning` and tooltip logic. | Yes |
| `apps/web/src/components/chat/ComposerPendingApprovalPanel.tsx` (68) | **port the logic only**: the `requestKind` → label table (`:15-35`) becomes `approvalKindLabel()` in bot-kit | — | The component depends on `session-logic`'s `PendingApproval`; do not copy it | n/a |
| `apps/web/src/pendingUserInput.ts` (208) | **adapted into bot-kit** (`bot-kit/src/chat/questions.ts`). Mobile's copy at `threadActivity.ts:1635-1720` is the same logic. | `@t3tools/contracts` types | Swap `UserInputQuestion` for `ThreadUserInputQuestion` from `state/thread-requests` | Yes |
| `apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx` (308) | **reference only**. Build a lettered `QuestionCard.tsx` on bot-kit's `questions.ts`. | `ComposerBanner`, collapsible, `session-logic` | It is a composer-docked multi-step panel; ours is an inline card | — |
| `apps/web/src/components/chat/HtmlRenderFrame.tsx` (138) + `components/files/BrowserDocumentFrame.tsx` (`HtmlRenderDocument`, 142) + `lib/observeResize.ts` (107) | **adapted** | `@t3tools/shared/htmlRender`, `ui/button`, `ui/tooltip`, `react-dom` (`flushSync`) | Replace `~/assets/assetUrls` (`useAssetUrlState` / `useAssetUrlRefresh`, built on app atoms, filesystem access and session) with a small bot-web hook over `assetEnvironment.createUrl` + `assetUrlStateFromResult`, passed in as `src`. Replace `~/hooks/useHtmlRenderTheme` (56 lines; app theme and settings) with a prop computed by `htmlRenderTheme()` from `@t3tools/shared/htmlRender`. Replace `~/types` `ChatFileAttachment` with the contracts type. Keep the asset resource `{_tag:"attachment", mimeType:"text/html", disposition:"inline"}` (`HtmlRenderFrame.tsx:51-70`). | Yes once the URL and theme arrive as props |
| `apps/web/src/components/chat/McpAppFrame.tsx` (550) | **defer to v1.1** (connectors) | `@t3tools/client-runtime/mcp-apps` host, `state/mcpApps`, `confirmDialog`, `branding`, queries | Heavy app coupling; port it once connectors ship MCP-app UIs | No |
| `apps/web/src/components/chat/ProposedPlanCard.tsx` (287) | **do not copy** (`ChatMarkdown`, toasts, `projectEnvironment`, dialogs). Render plans with `BotMarkdown` plus `proposedPlanTitle` / `stripDisplayedPlanMarkdown` from `@t3tools/shared/proposedPlanText`. | | | |
| User attachments (`MessagesTimeline.tsx:2487-2588`) | **reference only**. Write `AttachmentStrip.tsx`: image thumbnails and file chips with `formatAttachmentSize`. | asset URL hook | | Yes |
| Working timer (`MessagesTimeline.tsx:3565-3604`) | **reference only**: a `useNowSecond()` tick plus `formatDuration` | | | Yes |
| `apps/web/src/hooks/useCopyToClipboard.ts` (262) | **copy** if code-block copy is wanted | `@t3tools/shared/composerContextClipboard` | none | Yes |

**Do not port.** `MessagesTimeline.tsx` / `.logic.ts`, `ChatView.tsx`, `ChatComposer.tsx`, `session-logic.ts`, `V2ItemInspector.tsx`. They are reference only, entangled with LegendList, `rightPanelStore`, the router and the composer stores. A virtualized list is unnecessary for v1: bounded snapshots keep about 77 rows, and history pages add 75 rows each.

---

## 5. Mobile reference: `apps/mobile` on client-runtime, and what to lift into bot-kit

### 5.1 How mobile does it

**Feed derivation.** `apps/mobile/src/lib/threadActivity.ts` is 1,900 lines with **no React or React Native imports**. Its imports, all pure, are at `:1-71`:
- client-runtime `work-log/*`, `state/thread-requests` (types), `state/turn-item-presentation`, `state/subagent-display`, `state/subagentRuntime`;
- shared `t3McpToolPresentation`, `toolActivity`, `orchestrationTiming`, `htmlRender`, `mcpApp`, `toolOutput`;
- `effect/DateTime`.

It runs in two stages.

**Stage 1: `buildThreadFeed(visibleTurnItems, {anchoredMessages?, attempts?, nodes?})` (`:1727-1900`).** It turns the projection into raw entries:
- `message`: user or assistant (`:1816-1849`);
- `html-render` / `mcp-app`: completed `dynamic_tool` items (`:1781-1815`);
- `activity`: everything else, via `toFeedActivity` (`:803-862`), grouped into `activity-group`s by `groupAdjacentActivities` (`:883-978`).

`ThreadFeedActivity` (`:83-121`) carries `summary`, `detail`, `icon`, `status`, `lifecycleStatus`, `toolLike` / `prominent` flags and a `workEntry: WorkLogPresentationEntry`, the input the shared work-log helpers expect.

What it hides:
- workspace preparation, `todo_list` and `checkpoint` (`:1765-1766`);
- folded `async-answer:` messages (`:1756-1767`);
- `run_interrupt_request` (`:1770-1772`);
- delegate tool rows that are superseded by subagent cards (`:921-939`).

**Stage 2: `deriveThreadFeedPresentation(feed, latestRun, expandedRunIds, expandedWorkGroupIds?, activeWorkStartedAt?, runlessWorkActive?)` (`:1230-1353`).** It turns raw entries into rows:
- `work-toggle`: the summary from `summarizeToolGroup`, with `live`, `shimmer`, `thought` and `hasFailure` (`:1488-1602`);
- `run-fold`: "Worked for X" (`:1056-1197`);
- `thinking`: the single live slot `LIVE_ACTIVITY_ROW_ID` (`:1375`, `1328-1343`);
- failed runs, where each activity becomes its own group (`:1296-1316`).

Expansion state (which runs and groups are open) is **passed in**. It is not stored, which keeps the function pure.

**Screens that consume it:**
- `apps/mobile/src/features/threads/ThreadDetailScreen.tsx`: feed, floating working pill (status priority `:493-563`), approval and question cards that replace the composer (`:597-602`, `1358-1366`).
- `ThreadFeed.tsx`: row switch at `:1027-1480`; "Load earlier" at `:2785-2819`; auto-expands an interrupted run at `:2257-2281`.
- `thread-work-log.tsx`: toggles and rows.
- `PendingApprovalCard.tsx`, `PendingUserInputCard.tsx`, `SecretRequestCard.tsx`: props-only cards.
- `state/use-selected-thread-requests.ts`: the `respondToApproval` / `respondToUserInput` / `dismissUserInput` wiring (`:85-93`, `244-356`). It only shows the **first** approval and the first question (`:104-107`).

**Composer and send.** `state/use-thread-composer-state.ts` calls `resolveComposerDispatchMode` (`:680-698`), then `enqueueThreadOutboxMessage` (`:709-725`). The outbox drain then calls `setRuntimeMode` / `setInteractionMode` and `startTurn` (`state/use-thread-outbox-drain.ts:665-672`, `920-953`). Queue actions are in `features/threads/ThreadQueueControl.tsx` (`:47-202`).

**Optimistic send, in three layers.** Each layer is deduplicated by `messageId` once the server echoes it.

| Layer | Holds | Refs |
|---|---|---|
| 1. Outbox entries | Rendered as "Pending" user rows | `pending-thread-feed.ts:10-43`, `ThreadFeed.tsx:2190`, `:1333-1353` |
| 2. Acknowledged messages | Messages the server accepted but has not yet echoed | `acknowledged-thread-messages.ts:5-27`, `use-thread-composer-state.ts:275-304` |
| 3. `anchoredMessages` | The first prompt of a thread that is still being created | `pending-thread-creation.ts:118-132` |

**Working timer and status inputs** (`use-thread-composer-state.ts:358-422`):
- `deriveThreadRuntime`, `deriveThreadActivityRun`;
- `resolveThreadWorkingStartedAt(...) ?? deriveRunlessWorkStartedAt(...)`;
- `threadRuntimeHasInterruptibleRun` for Stop (`:469-472`).

**Tests.** `apps/mobile/src/lib/threadActivity.test.ts` is 2,616 lines and builds its own items (`base()` `:154-172`, `projected()` `:174-186`, `userMessage()` `:188`, `command()` `:201`, `assistantMessage()` `:211`). It covers folding (`:920-1115`), stable streaming identity (`:1555-1595`), the live row, reasoning, html renders and MCP apps. It is the best template for bot-kit tests.

### 5.2 What to put in `packages/bot-kit/src/chat/` (framework-agnostic)

Proposed module layout. Port the logic from mobile `threadActivity.ts`; do not copy it wholesale (a ~1.9k-line copy is a SYNC liability). Slim it to the treatments in section 1:

```ts
// feed.ts
export type BotFeedRow =
  | { kind: "user"; key; message; attachments; attribution?: "automation" | "agent" | "t3code"; steered: boolean; pending?: "outbox" | "ack" }
  | { kind: "assistant"; key; runId; text; streaming; showHeader: boolean; workedFor?: WorkedFor }
  | { kind: "chip"; key; icon: ChipIcon; text; strong?: string; at?: string; tone?: "muted" | "warn" | "ok" | "fail" }
  | { kind: "question"; key; request: ThreadPendingUserInput; item }        // inline Q card
  | { kind: "approval"; key; request: ThreadPendingApproval; tool?: ToolLink; draft?: OutboundDraft }
  | { kind: "secret"; key; item: SecretRequestItem; display: SecretRequestDisplay }
  | { kind: "artifact"; key; artifact: { type: "html"; ref: HtmlRenderReference } | { type: "mcp-app"; ... } }
  | { kind: "error"; key; runId; failure; retryable: boolean }
  | { kind: "pending"; key: "live"; label: string; startedAt: string }      // exactly one
export interface WorkedFor { runId; label: string; durationMs: number | null; steps: ReadonlyArray<StepRow>; expanded: boolean }
export interface StepRow { key; label; detail?; icon; app?: AppRef; status: "ok" | "fail" | "running" | "neutral"; needsDetailFetch: boolean; item }

export function createBotFeedDeriver(): (input: {
  projection: OrchestrationV2ThreadProjection;        // from stateAtom
  visibleTurnItems: ProjectedTurnItem[];              // from visibleTurnItemsAtom
  pending: PendingThreadRequests;                     // from pendingRequestsAtom
  localMessages: LocalMessage[];                      // outbox + acknowledged
  expandedRunIds: ReadonlySet<string>;
  now: number;                                        // tick for the pending timer label only
  connectors: ConnectorClassifier;                    // outbound detection + draft field mapping
  scheduledTaskNames: ReadonlyMap<string, string>;    // for routine chips
  botFiles: { isMemoryPath(path: string): boolean };  // memory-updated chips
}) => BotFeedRow[];
```

- **Caching.** `createBotFeedDeriver()` returns a closure with **per-instance** WeakMap caches keyed by projected-row identity. Mobile uses module-level caches and a global `cachedThinkingRow` (`threadActivity.ts:304-333`); avoid that, because it leaks across threads.
- **Pure helpers to export separately**, each with unit tests:
  - `deriveWorkedFor(run, items)` (2.4);
  - `derivePendingLabel(projection, items)` (2.5);
  - `linkApprovalToTool(projection, approvalItem)` (1.4);
  - `parseMcpToolName(toolName)` (1.4);
  - `presentOutboundDraft(toolName, input)` (1.4);
  - question draft helpers (from `apps/web/src/pendingUserInput.ts`);
  - `approvalKindLabel(requestKind)`.
- **Disclosure state.** Expanded runs and groups live in a tiny pure reducer, `feedDisclosureReducer`. Its rules: auto-expand interrupted runs, collapse the previous run when a new one starts (mobile `ThreadFeed.tsx:2257-2281`), and expand a run when it has a pending card. React (bot-web) or RN state can hold it.
- **Optimistic overlay.** Use mobile's model: local messages keyed by `messageId` are shown until `visibleTurnItems` contains a `user_message` with that `messageId`.
  - Use the outbox only for offline sends; v1 can keep a single in-flight `startTurn` promise per thread.
  - Show "Pending" while the command is in flight. Show a "Retry" chip if `runAtomCommand` returns `Failure`.
- **Tests.** Seed projections with `packages/client-runtime/src/state/orchestrationV2TestFixtures.ts` (`v2Projection` `:61-102`). It is not exported, so copy the 110 lines into `bot-kit/src/chat/testFixtures.ts` and record it in SYNC. Then add items and apply events with `applyOrchestrationV2ProjectionEvent` to simulate streaming. `apps/web/src/test-fixtures.ts:144-227` (`makeStreamingTimelineFixture`) shows how to build projected rows. A real event sequence can be captured from the fake agent (6.4) and checked in as a JSON fixture.

### 5.3 Avoid

- React Native specifics: LegendList sizing, Reanimated, keyboard views, haptics, `Alert`, file-system outbox storage.
- Lazy closures on rows (`getFullDetail` / `getCopyText`, `threadActivity.ts:817-831`). Keep rows serializable; fetch detail in the view.
- Mobile's first-request-only rule. Bots can raise several approvals in one turn (parallel tool calls), and inline cards make it natural to show them all, in order (`derivePendingApprovals` sorts by `createdAt`, `apps/web/src/session-logic.ts:249-259`).

---

## 6. Fake provider for chat tests

### 6.1 How T3's own tests drive turns

All of T3's provider tests run without a model.

**`packages/provider-testing`** (`package.json:4-25`) holds helpers, not a provider:

| Helper | What it does | Ref |
|---|---|---|
| `fakeCli` | Writes a `#!/bin/sh` launcher plus a Node stub that imports a mock-agent script, so a fake `grok`, `claude` or `codex` binary becomes that agent | `packages/provider-testing/src/fakeCli.ts:31-106` |
| `replayTranscript` | NDJSON decoder | `:120-178` |
| `replayGate` | Labelled holds | |
| `replayWorkspace` | Temporary git repo | |
| `TestProviderHost` | In-memory provider host | `packages/provider-testing/src/TestProviderHost.ts:34-91` |

**Replay transcripts.** The schema is `ProviderReplayTranscript` (`packages/contracts/src/orchestrationV2.ts:3785-3829`). It has four line types:
- `transcript_start`;
- `expect_outbound {frame}`;
- `emit_inbound {frame, afterMs?}`;
- `runtime_exit`.

**Fixtures.** There are 91 scenarios, in `apps/server/src/orchestration-v2/testkit/fixtures/<scenario>/<driver>_transcript.ndjson` with `input.ts` and `<driver>_output.ts`, registered in `fixtures/index.ts`. The harness is `testkit/ProviderReplayHarness.ts:181-547`; it runs in-process on in-memory SQLite with **MCP disabled** (`:356-358`).
- **Codex and Claude** replays run only in memory (`CodexAdapterV2.testkit.ts:184-212`, `ClaudeAdapterV2.testkit.ts:481-923`).
- **ACP** replays spawn a real child, `apps/server/scripts/acp-replay-agent.ts`, configured by `T3_ACP_REPLAY_TRANSCRIPT_PATH` / `_STATUS_PATH` / `_WORKSPACE` (`AcpAdapterV2.testkit.ts:184-246`).

**Mock agents.** `apps/server/scripts/acp-mock-agent.ts` (2,461 lines, built on `effect-acp/agent`) is the scripted ACP agent, driven by env flags:
- `T3_ACP_EMIT_TOOL_CALLS` → an execute tool call followed by a permission request (`:1809-1922`);
- `T3_ACP_EMIT_ELICITATION` → a form question (`:1780-1796`);
- `T3_ACP_EMIT_V2_FIDELITY` → every update type (`:970-1166`).

**Only ACP is swappable at runtime.** No `T3CODE_*` variable selects a replay provider. A fake Claude would have to speak the Agent SDK's stream-json control protocol; a fake Codex would have to speak app-server JSON-RPC. On a **stock running server**, the only practical fake is an `acpRegistry` provider instance with `source: "local"`.

### 6.2 What OpenBots already has (Phase 0)

**The agent.** `packages/fake-agent/src/main.ts` is a stdio ACP agent on `effect-acp/agent`, modelled on `acp-mock-agent.ts`. It supports:
- echo (streams word by word, `OPEN_BOTS_FAKE_CHUNK_DELAY_MS`, default 35 ms);
- `/think` (`agent_thought_chunk`);
- `/slow` (300 ms per word, for Stop and steer);
- `/fail` (an ACP internal error);
- `/approve` (a `tool_call_update` of kind `execute`, then `requestPermission` with allow-once / allow-always / reject-once).

Scenario parsing lives in `packages/fake-agent/src/scenarios.ts:18-34`. It strips T3's `<t3_code_instructions>` wrapper with `extractUserRequest` (`:42-52`).

**Registration.** `apps/openbots/bin/openbots.mjs:84-107` (`writeDevProviderSettings`) registers it in the isolated dev home's `userdata/settings.json`:

```json
{ "providerInstances": { "fake": {
    "driver": "acpRegistry", "displayName": "Fake agent (no model)", "enabled": true,
    "environment": [{ "name": "OPEN_BOTS_FAKE_CHUNK_DELAY_MS", "value": "35", "sensitive": false }],
    "config": { "source": "local", "commandPath": "<node>", "commandArgs": ["<repo>/packages/fake-agent/src/main.ts"] } },
  "codex": { "driver": "codex", "enabled": false }, "claudeAgent": { "driver": "claudeAgent", "enabled": false } },
  "defaultModelSelection": { "instanceId": "fake", "model": "default" } }
```

- Schemas: `ServerSettings.providerInstances` (`packages/contracts/src/settings.ts:1317-1319`), the instance envelope (`providerInstance.ts:104-131`), and the ACP local config (`packages/provider-acp-registry/src/settings.ts:14-75`).
- The process is spawned at `packages/provider-acp-registry/src/server/AcpRegistrySupport.ts:1771-1793`.

**The smoke test.** `npm run smoke:fake` (`scripts/smoke-fake.mjs` → `packages/fake-agent/src/smoke.ts`) runs one turn end to end, launching it with `runtimeMode: "approval-required"` and answering approvals.

So the question is not *whether* this is feasible but how far to extend the scripts. The rest of this section is the plan.

### 6.3 ACP update → turn item (what to emit for each card or row)

All mappings are in `packages/provider-acp/src/server/adapter.ts` unless noted.

| Target | Emit from the fake agent | Mapping ref |
|---|---|---|
| `assistant_message` streaming | `sessionUpdate({sessionUpdate:"agent_message_chunk", messageId, content:{type:"text", text}})`, repeated | `:4552-4577` |
| `reasoning` | `agent_thought_chunk` | `:4579-4585` |
| `command_execution` | `tool_call` / `tool_call_update` `{toolCallId, kind:"execute", title, rawInput:{command:"ls -la"}, status, rawOutput}` | `:3453-3465`; command parsing `runtimeModel.ts:534-559` |
| `file_change` | `kind:"edit"`, with `locations:[{path}]` or `rawInput:{path}`, and `content:[{type:"diff", path, oldText, newText}]` | `:3466-3475`, `:940-988` |
| `file_search` | `kind:"search"`, `rawInput:{pattern}` | `:3428-3451` |
| `web_search` | `kind:"fetch"` with a URL, or `kind:"search"` with `rawInput.variant:"WebSearch"` | `:3404-3427`, `:3476-3497` |
| **connector `dynamic_tool`** | `tool_call {toolCallId, kind:"other", title:"gmail_send", rawInput:{server:"connectors", tool:"gmail_send", arguments:{to, subject, body}}, _meta:{is_mcp_tool_call:true}}`. Gives `toolName:"connectors.gmail_send"`, `input = arguments`, plus `toolSource` from `mcpToolPresentation` | identity `runtimeModel.ts:1115-1127`; item `:3357-3378` |
| **`approval_request` → DRAFT / A card** | After the tool_call above, `agent.client.requestPermission({sessionId, toolCall:{toolCallId: <same>, kind:"other", title, rawInput, status:"pending"}, options:[allow_once, allow_always, reject_once]})`. Linked to the tool by `toolCallId` (1.4). **Requires thread `runtimeMode: "approval-required"`.** In `full-access` the client auto-selects allow (`clientPolicy.ts:101-109`, `183-219`). | `:4755-4878`, `:5660-5800` |
| `user_input_request` → Q card | `agent.client.elicit({sessionId, message, mode:"form", requestedSchema:{type:"object", properties:{venue:{type:"string", title:"Offsite venue", description:"Which venue?", enum:["Lisbon","Porto","Remote"]}}}})`. Each property becomes a question; `enum` becomes options; `boolean` becomes true/false. **Never** sets `multiSelect`. | `:5876-5936`; mock example `acp-mock-agent.ts:1780-1796` |
| `todo_list` (pending label) | `sessionUpdate({sessionUpdate:"plan_update", plan:{type:"items", planId, entries:[{content, priority, status:"in_progress"}]}})` | `runtimeModel.ts:1446-1507`; `adapter.ts:3562-3583`; mock `acp-mock-agent.ts:1013-1020` |
| `proposed_plan` | `plan_update` with `plan:{type:"markdown", planId, content}` | `adapter.ts:3584-3597` |
| `compaction` | a tool call whose `toolCallId` starts with `acp-compaction:` | `:3338-3356` |
| `error` | fail the prompt (already `/fail`) | — |
| `secret_request` → S card | Call T3's MCP tool `request_secret` through the bridge T3 injects into every ACP agent's env (`adapter.ts:683-719`, registry `adapter.ts:164-169`): `spawn(process.env.T3_ACP_MCP_NODE, [...(T3_ACP_MCP_ENTRYPOINT ? [T3_ACP_MCP_ENTRYPOINT] : []), "acp-mcp-call", "request_secret", JSON.stringify({label, reason})], {env: {...process.env, ELECTRON_RUN_AS_NODE: "1"}})` while the prompt is still pending. The call blocks until the user answers. Optionally also emit a branded `tool_call` with `rawInput:{server:"t3-code", tool:"request_secret"}`. | `apps/server/src/mcp/AcpMcpStdioBridge.ts:311-360`; `OrchestratorMcpService.ts:1759-1891`; instructions `packages/provider-core/src/server/orchestrationInstructions.ts:32` |
| Routine CHIP | Presentation only: a completed `tool_call` with `rawInput:{server:"t3-code", tool:"schedule_task", arguments:{title, schedule}}` and `is_mcp_tool_call`. Or make it real with `acp-mcp-call schedule_task {...}` (`OrchestratorMcpScheduleTaskInput`, `packages/contracts/src/orchestratorMcp.ts:521-543`), which creates a routine on the dev server. | as above |
| `html_render` ART | Only a real `acp-mcp-call html_render` produces `output.htmlRender` with an `attachmentId`. It needs T3's preview browser (it may install one on first use), so treat it as optional. | `apps/server/src/mcp/toolkits/html/handlers.ts:41-63` |

### 6.4 Concrete steps

**1. Grow `scenarios.ts` into a script DSL** (pure, unit-tested as it is today):

```ts
type Step =
  | { say: string } | { think: string } | { sleep: number }
  | { tool: { kind: "execute" | "edit" | "search" | "fetch" | "read" | "other"; title: string;
              rawInput?: unknown; rawOutput?: unknown; fail?: boolean; ms?: number } }
  | { mcp: { server: string; tool: string; arguments: Record<string, unknown>; output?: unknown;
             ask?: boolean /* requestPermission first */ } }
  | { ask: { message: string; properties: Record<string, { title: string; description?: string; enum?: string[]; type?: "string" | "boolean" }> } }
  | { plan: { entries: Array<{ content: string; status: "pending" | "in_progress" | "completed" }> } }
  | { secret: { label: string; reason: string } }
  | { fail: string };
```

Keep the slash commands as shorthands and add `/script <name>`. Load scripts from `packages/fake-agent/scripts/*.json` (or from a path in `OPEN_BOTS_FAKE_SCRIPT_DIR`), so QA can add scripts without code changes. Make the step after an `ask` or `mcp.ask` branch on the outcome: on decline, `say` "Discarded."

**2. Implement the steps in `main.ts`** with the calls already in use there or in `acp-mock-agent.ts`:
- `sessionUpdate` for text, thoughts, `tool_call` / `tool_call_update` and `plan_update`;
- `agent.client.requestPermission` (already used by `/approve`);
- `agent.client.elicit`;
- `Effect.sleep` between steps so the pending row and timers can be seen;
- `cancelled.has(sessionId)` checks between steps so Stop works mid-script.

For `secret`, spawn the bridge as in 6.3 and wait for it. Verify the exact JSON result on first use; it reports `saved` or `declined`, never the value.

**3. Ship a `demo.json` that walks the mockup** (`docs/hld/mockup.html:512-583`):

| # | Step | Expected UI |
|---|---|---|
| 1 | `think` "Checking calendar and inbox…" | pending label |
| 2 | `mcp gmail_search` (read, no ask) | LOG step |
| 3 | `tool execute` | LOG step |
| 4 | `say` the morning summary with a ✓ list | MD |
| 5 | `mcp gmail_send {to:"Lilet Park", subject:"Re: Q4 renewal", body:…}`, `ask:true` | **DRAFT** card |
| 6 | Branch: accept → completed tool and `say` "Sent."; decline → `say` "Discarded." | |
| 7 | `mcp schedule_task` (presentation) | **CHIP** "Created routine End-of-week recap" |
| 8 | `mcp slack_post {channel:"#team-ops", text}`, `ask:true` | **A** card |
| 9 | `ask` venue enum | **Q** card |
| 10 | `secret` "Notion API key" | **S** card |
| 11 | `plan` with a running step, plus a 6 s `sleep` | pending label "Comparing offsite venues" with a ticking timer |
| 12 | `say` the final answer | "Worked for Xs ›" fold |

**4. Keep the fake connector names consistent with the connectors adapter.** Use server `connectors` and tools `<app>_<tool>`, so bot-kit's outbound classifier recognises them. Put the outbound list (`gmail_send`, `slack_post`, …) in a shared fixture that bot-kit tests and the fake agent both import.

**5. QA run** (isolated dev server only; never ports 3773/3774):
1. `npm run t3 -- start` (isolated server on 4773, with the `fake` provider as default).
2. `npm run dev:web` (bot-web on 5174).
3. Create a Bot thread in `approval-required`.
4. Send `/script demo`.

For CI, extend `smoke.ts` with `--prompt "/script demo" --decision accept|decline` and assert:
- the item types seen (`dynamic_tool` `connectors.gmail_send`, `approval_request`, `user_input_request`, `secret_request`, `todo_list`);
- `streamingEvents > 0`;
- run status `completed`.

Answer the elicitation with `runtime-request.respond {answers}` and the secret with `secrets.answerRequest`, so the whole script runs headless.

**6. Record fixtures for bot-kit.** Add `--record <file>` to `smoke.ts` to write every `subscribeThread` item (snapshot plus events). bot-kit tests then replay them through `applyOrchestrationV2ProjectionEvent` and assert on `BotFeedRow[]`. This gives true server-shaped data at no model cost.

### 6.5 Limits

- **Multi-select and free-text-disabled questions** cannot come from ACP form elicitation (`adapter.ts:5885-5905` sets neither `multiSelect` nor `allowCustomAnswer`). Cover them with hand-built projection fixtures. If needed, add one tiny real Claude `AskUserQuestion` smoke turn (PLAN's ≤3 real turns).
- **Claude-specific shapes** are only approximated by ACP. These include `mcp__server__tool` names, `toolSource` icons from `tool_use_meta`, `acceptForSession` session permission updates, and the approval node's `parentNodeId` link. The draft linker therefore keys on `nativeItemRef.nativeId`, which both share. The checked-in Claude fixture `testkit/fixtures/claude_mcp_tool_presentation/` shows the real Claude item shape.
- **`acp-replay-agent.ts`** is not recommended for UI work against a live server:
  - matching is strict (exact key sets, prompts wrapped in instructions, credentials in `mcpServers`);
  - `afterMs` pacing is ignored;
  - any unexpected outbound frame hangs the turn;
  - each process restarts the script.

  The scripted effect-acp agent above is more robust.
- **Wake and background runs** (`notification` items, `workStartedAt`) need provider-native background tasks. ACP fakes cannot produce them; use fixtures.

---

## 7. Open questions and risks

1. **`permissions.ask` under `auto` / `full-access`.** T3 installs no Claude permission callback in those modes (`ClaudeAdapterV2.ts:1732-1736`), so it is unclear whether outbound tools still pause. Keep Bot threads in `approval-required` and verify with one real smoke turn.
2. **ACP and Codex MCP-tool approvals arrive as `user_input_request`** (tagged elicitations, `adapter.ts:5804-5840`), not `approval_request`. The draft-card linker must handle both shapes, or the connectors adapter should prefer Claude-style permission flows.
3. **Wire caps.** Large `dynamic_tool` inputs (over 16 KB) are reduced to a one-line preview on the wire. Draft cards must fetch the full item with `getTurnItem` before rendering a long email body.
4. **Upstream drift.** Mobile `threadActivity.ts` and web `MessagesTimeline.logic.ts` change often. bot-kit ports logic rather than files, so there is no mechanical sync. Re-read section 1's refs on every `t3:bump`, and keep recorded fixtures (6.4 step 6) as the regression net.
