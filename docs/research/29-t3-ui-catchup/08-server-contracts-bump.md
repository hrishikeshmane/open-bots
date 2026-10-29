# Server, contracts and client-runtime: what a pin bump breaks and unlocks

Pin `88d104a35f` (v0.1.1-nightly.20261019.3348) to HEAD `29f33af7d7` (v0.1.4-nightly.20261028.3841 + a few). `git diff --stat` over `packages/contracts packages/client-runtime packages/shared` shows 620 files changed (+32k / -41k). 172 commits touch contracts. I checked all 148 `@t3tools/*` symbols the adapter imports (`packages/t3-adapter/src/*`, test files left out), every WS/RPC method name, every HTTP path, and the signatures of the client-runtime factories and helpers we call.
The surface is stable. **147 of 148 imported symbols still exist at HEAD, and every factory signature we call is the same or wider.** Six things break or quietly change: two removed WS methods (#26238), one rename (#23998), the MCP tool merge (#25423, which hits our tool policy), the new websocket-ticket audiences (#24554, which hits our remote gate), and the toolchain (Node 26, pnpm 12, tsc-rs gone). Two perf opt-ins that client-runtime now turns on by itself (#24723 older-settled shell, #26240 deferred work groups) change what our views receive.
The wire protocol is still `ORCHESTRATION_PROTOCOL_VERSION = 2`. Every new wire format is opt-in, and each PR says it works both ways (old client with new server, new client with old server).

## 1. Pin-bump risk table (what breaks in our code at HEAD)

| # | Our file:line | Upstream change (PR, first tag) | What happens | Fix |
|---|---|---|---|---|
| R1 | `packages/t3-adapter/src/bots.ts:460`, `:472` (`WS_METHODS.scheduledTasksList`); `script.ts:282`, `:576`, `:630`, `:663` (`rpc["scheduledTasks.list"]`) | #26238 "delete 18k lines nothing reaches" (2026-10-27, first in v0.1.4-nightly.20261028.3809). It removes 11 WS methods: `scheduledTasks.list`, `server.getSettings`, `orchestration.subscribeArchivedShell`, `projects.list/add/remove`, `preview.navigate/refresh`, `server.getBackgroundPolicy`, `subscribeBackgroundPolicy`, `subscribeTerminalEvents`, `terminal.restart` | Typecheck error (the constant and the RPC are gone). Against a new server, the call fails because the method is unknown. The PR says "no client calls today": they didn't count us. | Use `scheduledTasks.subscribe` (same `ScheduledTaskListInput` and `ScheduledTaskListResult`, `stream: true`) with `Stream.runHead`. Or read `server.scheduledTasksLive`, which `routines.ts` already uses. |
| R2 | `script.ts:602` (`rpc["server.getSettings"]`) | #26238 | Same as R1. | `rpc["server.getConfig"]({})` then `.settings` (`ServerConfig.settings: ServerSettings` is still in `contracts/src/server.ts:621`). |
| R3 | `storage.ts:18-19`, `:138`, `:221` (`GitHubRoutingPermissions`, `makeGitHubRoutingPermissions`) | #23998 "forge settings, routing and icons come from definitions" (2026-10-24, v0.1.3-nightly.20261024.3630) | Import error. The module is now `connection/pullRequestRoutingPermissions.ts`, a pure rename (same `{read, write}` input, same `Context.Reference`). The stored catalog field is still `githubRoutingPermissions`. | Rename to `PullRequestRoutingPermissions` / `makePullRequestRoutingPermissions`. No data migration. |
| R4 | `apps/openbots/src/control/botsSettings.mjs:257-367` (`T3_BROWSER_TOOLS`, `T3_DENIED_TOOLS`), guarded by `apps/openbots/test/t3Tools.test.mjs` | #25423 "merge 18 tools into action tools" (2026-10-26, v0.1.3-nightly.20261027.3748), plus linked environments #17129 / #16655 | Tool names go from 83 to 69. **Gone:** `preview_click/drag/hover/press/scroll/select/type/upload`, `t3_pending_request_list/read/respond`, `t3_queue_cancel/edit/list/promote_to_steer/read/reorder`, `t3_thread_configuration`, `t3_thread_fork`, `t3_thread_merge_back`, `t3_thread_transfers`, `update_scheduled_task`. **New:** `preview_act`, `t3_queue`, `t3_pending_request`, `t3_thread_transfer`, `t3_background_wait`, `t3_environment_link`, `t3_environment_links`, `t3_environment_unlink`. `t3Tools.test.mjs` fails, as designed. | Deny all 8 new names. `t3_environment_link` lets an agent link to another machine, and `preview_act` replaces `preview_upload`, which reads host paths. Drop the stale names. The 8-name list comes from `Tool.make(` in `apps/server/src/mcp/toolkits/*/tools.ts` at both revisions, the same regex `scripts/lib/t3McpTools.mjs` uses. Rerun that script on the bumped vendor to confirm. |
| R5 | `apps/openbots/src/remote/gate.mjs:56` (exact path `POST /api/auth/websocket-ticket`) | #24554 "websocket tickets name the route they open" (2026-10-24, v0.1.3-nightly.20261024.3643). The client now mints at `/api/auth/websocket-ticket/rpc` or `/media` (`client-runtime/src/authorization/remote.ts:189`, `state/deviceHubAccess.ts:42`) | The gate answers 404 to the phone's mint. Client-runtime then falls back to the bare path (remote.ts: "A server that predates ticket audiences ... answers 404"), so the phone still connects, but with an extra round trip per connect and an **unbound** ticket. We lose the DPoP binding the PR adds. | Add `POST /api/auth/websocket-ticket/rpc` and `/media` to `GATE_ROUTES`, with the literal in `contracts/src/environmentHttp.ts` (`webSocketTicketFor`). `/ws` already passes the new `dpop` query parameter, because the gate rebuilds the URL from the parsed path and query. |
| R6 | `packages/t3-adapter/src/runtime.ts:235` (`createEnvironmentShellAtoms`) feeding `shell.ts` chat lists | #24723 "cold connects skip older settled threads" (v0.1.3-nightly.20261025.3669) and #24648 "skip idle subagent threads" (…20261025.3655). Client-runtime `state/shell.ts:366-372` opts in by itself when the server advertises `shellOlderSettled` and `shellThreadFamilies` | Not a type error. **It silently changes behavior.** The shell keeps only the 25 newest settled threads (`settledOverride === "settled"`), plus pinned, snoozed, live and kept-subagent ones. Home threads are pinned and have autoSettle off (`bots.ts:234-235`), so Bots stay. Old auto-settled topic chats drop out of a Bot's chat list and out of title search. | Show `snapshot.olderSettled.counts` per project. Page with `orchestration.getOlderSettledThreads` (client-runtime `state/olderSettledThreads.ts`). Or accept it and rely on `searchThreads`, which now returns older rows too. Decide before the bump. |
| R7 | `thread.ts:793-799` (`loadEarlier` passes only `threadId`); work-log rendering in `chatView.ts` / `workLog.ts` | #26240 "load long thread history in bounded pages" (2026-10-28, v0.1.4-nightly.20261028.3822). Client-runtime `state/threads.ts:1015` now sends `acceptDeferredWork: true` | Large completed or superseded work groups arrive with `turnItems[].deferredWork = {cursor, itemCount, lastOrdinal}` instead of their items. Our work log shows a short group with no way to expand it. Inline work is capped at 150 items. | Show "N more steps" when `deferredWork` is set, and call `threads.loadEarlierHistory({threadId, workAnchorId})`. That input field is new and optional (`threadCommands.ts:80-95`). |
| R8 | `chatView.ts:266-267` (`resolveT3McpToolDefinition(item.toolName)`) | #25423. `t3McpToolPresentation.ts` now takes an optional `input` and resolves `preview_act` / `schedule_task` labels by `action` | It still compiles, but new action tools get the generic "Use the preview browser" label. | Pass `item.input` as the second argument. |
| R9 | `packages/t3-adapter/package.json:50`, `apps/bot-web/package.json:11`, `packages/bot-ui/package.json:47`, `packages/bot-kit/package.json:14`, `packages/fake-agent/package.json:21` (`"typecheck": "tsc-rs --noEmit"`) | #23023 "typescript is the tsc-rs drop-in" (v0.1.2-nightly.20261022.3526). The root `tsc-rs` devDependency is gone, and the catalog has `typescript: npm:@tsc-rs/typescript@0.8.0` | `tsc-rs` is no longer installed in the vendor tree, so every typecheck fails. | Change the scripts to `tsc --noEmit` (T3 did the same in every package). Also fix the comment in `scripts/overlay.mjs:201`. |
| R10 | root `package.json:36` (`"node": "^24.13.1"`), `apps/openbots/src/setup.mjs:51` (`MIN_NODE`) | #23165 "pin Node 26.12.1 for development and standalone releases" (v0.1.2-nightly.20261022.3512). #22738 pnpm 11.10 to 12.14 (…20261021.3471) | Dev and CI installs of the vendor workspace need Node 26.12.1 and pnpm 12. Released server archives embed their own Node (the PR says standalone releases embed it), so end users of the launcher are not affected. | Bump the dev toolchain. Keep `MIN_NODE` for the launcher. Check that the `openbots` launcher never runs T3 source under the host's Node. |

Checked and **not** broken (same name and same or compatible shape at HEAD):
- **Imports:** all `client-runtime` export paths we import (the package.json `exports` map only gained entries). `Connection`, `CredentialStore`, `ProfileStore`, `Wakeups`, `TokenStore`, `ManagedRelay`, `Persistence`, `ClientCapabilities`, `BoundedThreadSnapshotLoader`, `ShellSnapshotLoader`, `ThreadHistoryController`.
- **Factories:** every `create*Atoms` / `create*Command` factory. `createOrchestrationEnvironmentAtoms` gained an optional `options = {}`.
- **Helpers:** `derive*` helpers now take the narrower `ThreadStructure`, which a full projection still satisfies (`state/models.ts:66`).
- **Contracts:** `applyOrchestrationV2ProjectionEvent`, the `ORCHESTRATION_V2_WS_METHODS` we use (`getThreadProjection`, `dispatchCommand`, `getArchivedShellSnapshot`, `getTurnItem`, `subscribeShell/Thread`, `launchThread`), the `projects.*File`, `projectsSearchContents/ListEntries`, `preview.open/close/list`, `subscribePreviewEvents`, `server.updateSettings` (still has `providerInstanceMutation`), `server.getConfig/refreshProviders`, and the `scheduledTasks.upsert/delete/runNow/setEnabled/*WebhookDeliver*` methods.
- **Commands we dispatch:** `thread.create/archive/delete/pin/unpin/metadata.update`, `project.create/delete`, `message.dispatch`, `run.interrupt`.
- **HTTP routes:** `/api/orchestration/shell`, `/threads/:id`, `/bounded`, `/history`, `/api/projects`, `/mutate`, `/api/auth/websocket-ticket`.
- **New wire formats:** ID tables (#24643) and deduped bodies (#24647) are decoded inside the contracts schemas and client-runtime. Our raw `script.ts` HTTP and socket calls don't opt in, so they get the same bytes as before.
- **Webhook deliveries:** `ScheduledTaskWebhookDeliverySummary.outcome` widened to `Literal | string` (our `types.ts:436` is already `string`).
- **Removed HTTP routes:** #26238 dropped `/api/auth/clients`, `/api/auth/pairing-links` and `/api/connect/mint-credential`. We never call them; `gate.test.mjs:167` only asserts the gate blocks `/api/auth/clients`.
- **Removed `payloadBudgetExceeded`:** the field left the bounded snapshot. We don't read it.

Low-risk additive items to know about:
- A new turn item type `link_request` (linked environments, a Labs beta). A new `thread.guest-share-updated` event.
- `ServerProvider` lost `requiresNewThreadForModelChange`. We don't read it.
- #24718 flips the *client* default `followUpBehavior` to `steer`. We always send an explicit dispatch mode (`thread.ts:179`), so nothing changes for us.

**On #17270** (Claude text never streams in "paragraph" mode, ClaudeAdapterV2 drops `text_delta`): it is an **open issue, not a PR**. The fix branch `origin/fix/issue-17270` is not merged into HEAD (`git log --grep 17270 HEAD` is empty). A bump does not bring it. Keep `claudeStreaming.test.ts` as our guard.

## 2. What we gain (server, contracts, client-runtime), newest first

| Date | PR | What users get | Verdict for OpenBots |
|---|---|---|---|
| 10-28 | #26240 | Long tool histories no longer push the latest user message out of the first window. Work groups load when expanded. | NEEDS-BUMP (server and client-runtime). Fixes a "missing message" bug; needs the R7 UI. |
| 10-28 | #26358 | New Claude threads default to Opus 5.5 | NEEDS-BUMP (server). Free. |
| 10-27 | #25824, #25754 | iOS resume keeps live sockets and drops dead ones 4x faster. Less delay on remote reconnects and commands. | NEEDS-BUMP (client-runtime). **High value for the phone loop.** |
| 10-27 | #19229 | Agent questions stay answerable after a server restart | NEEDS-BUMP (server). Our question cards benefit. |
| 10-27 | #26188, #25611, #26286 | Codex recovers after its app-server is killed, and retries capacity failures | NEEDS-BUMP (server). Codex Bots. |
| 10-27 | #26178 | Pairing links can no longer add routes to a saved environment | NEEDS-BUMP (client-runtime). Security fix for our `servers.ts` pairing. |
| 10-27 | #26208 | Choose your own snooze options | SKIP for now (we don't surface snooze). |
| 10-27 | #17129, #17130, #16719 | Linked environments: an agent links or delegates to another machine (Labs beta) | SKIP. Deny the tools (R4). |
| 10-26 | #25423, #25790 | T3's MCP tool schemas are a third smaller, so each turn spends less context and money | NEEDS-BUMP (server). Free, but needs R4. |
| 10-26 | #25426 | `/goal`: goals stop the running turn and clear while working | SKIP (a coding power feature). `parseGoalCommand` is in contracts if we ever want it. |
| 10-25 | #24723, #24648 | Cold connect sends 93% less shell JSON | NEEDS-BUMP (client-runtime). Faster Home on the phone; needs the R6 decision. |
| 10-25 | #25122, #24334 | Background compactions no longer flip threads to Working, and read as one quiet row | NEEDS-BUMP (server). Calmer chat: fewer false "working" dots on Home. |
| 10-25 | #24899 | Opening a thread loads 85% less data (provider workspace snapshots on demand) | NEEDS-BUMP (client-runtime). Big phone win, automatic. |
| 10-25 | #21358 | PDF attachments reach Claude as documents, not file paths | NEEDS-BUMP (server). Bots can read PDFs; check our attachment picker allows `.pdf`. |
| 10-25 | #24809 | `request_secret` can save a CLI token to a private file (`delivery: "file"`) | SKIP. `request_secret` stays denied. |
| 10-24 | #24647, #24643 | Thread opens and live events send each message body and each long ID once (-36% parse size, -22 to -37% heap) | NEEDS-BUMP (client-runtime). Automatic. |
| 10-24 | #24104 | Share a thread with a guest who watches live and sends messages you approve | NEEDS-BUMP, but **needs T3 Connect** (the link is `https://<tunnel-host>/guest#…`). It matches our "Bot sharing" strategy, but T3 Connect is T3's hosted relay. Study it; don't adopt it yet. |
| 10-24 | #24343 | Search finds the right thread first; indexed message search returns `quality`, `hits` and `messageId` | NEEDS-BUMP (server). PORT into `apps/bot-web/src/features/search` (jump to the matched message). |
| 10-24 | #24554 | Websocket tickets bound to route and DPoP key | NEEDS-BUMP. Needs R5 to get the binding. |
| 10-21 to 10-20 | #22546 | Approvals in full access say why Claude asked (`reason`, `fullAccessOverride` on approval items) | PORT into our approval card (bot-web chat). |
| 10-21 to 10-20 | #22234, #22194, #23282 | Routine webhooks get event filters, replay dedupe and coalescing | NEEDS-BUMP (server). Gives routines' webhook triggers filters; PORT later into the routine editor. |
| 10-21 to 10-20 | #23037, #21682 | Idle Claude threads compact before the prompt cache expires (beta, per-instance overrides) | NEEDS-BUMP (server). Saves cost on long-lived Bot home chats; consider turning it on for Bot instances. |
| 10-21 to 10-20 | #23361, #22443 | Usage: ChatGPT Business limits offer a copyable admin request; Muse history counted | NEEDS-BUMP. Minor for our Usage page. |
| 10-21 to 10-20 | #18332 | Context meter shows the configured auto-compact threshold (`autoCompactThreshold` on token usage) | PORT into `contextWindow.ts`. A more honest "context left" number. |

## 3. Recommendation: bump to **latest (v0.1.4-nightly.20261028.3841)**, in one step, with the fixes above

Where each break first lands (first nightly / first stable containing it):

| Break | First nightly | In stable v0.1.3 (10-26)? |
|---|---|---|
| R9, R10 toolchain (#22738, #23165, #23023) | 20261021.3471 to 20261022.3526 | yes (also in v0.1.2) |
| R3 rename (#23998) | 20261024.3630 | yes |
| R5 ticket audiences (#24554) | 20261024.3643 | yes |
| R6 older-settled shell (#24648, #24723) | 20261025.3655 / .3669 | yes |
| R4, R8 tool merge (#25423) | 20261027.3748 | yes |
| R1, R2 removed WS methods (#26238) | 20261028.3809 | no |
| R7 deferred work (#26240) | 20261028.3822 | no |

Why not an intermediate tag:
- **No intermediate tag avoids the expensive work.** Any tag after 10-21 already has the toolchain change (R9, R10). Any tag after 10-25 has R3 to R6 and R8. The only tag-sized saving is stable **v0.1.3** (`d2c440312e`, 1,441 commits past the pin), which skips R1, R2 and R7. R1 and R2 are about 6 call-site edits. R7 is the only real UI work it saves.
- **What comes after v0.1.3 matters to us.** The 251 commits since include 44 server or client-runtime fixes. Several are directly ours: #25824 and #25754 (phone reconnect), #19229 (questions survive restart), #26188 and #25611 (Codex recovery), #26178 (pairing security), #26240 (missing latest message), #26358 (Opus 5.5 default).
- **Server archives exist for both.** `gh release view` lists `t3-*-linux-x64/linux-arm64/darwin-arm64.tar.gz` for both v0.1.3 and nightly 3841, so `t3-pin.json` can point at either.
- **Fallback:** if R7 can't be done in the bump window, pin **v0.1.3**. It is stable and has every break except R1, R2 and R7. Take latest in the next cycle.

Order of work for the bump PR:
1. Toolchain (R9, R10).
2. Adapter compile fixes (R1, R2, R3, R8).
3. Tool policy (R4).
4. Gate routes (R5).
5. Work-group expand (R7).
6. The settled-chats decision (R6).
7. `npm run t3:bump`, `sync-ui update`, the offline verify scripts.

Every new wire option is negotiated, so a new client-runtime against the old pinned server (or the reverse) keeps today's behavior. That makes a staged rollout safe.

## 4. Dependency and catalog changes

T3 HEAD `pnpm-workspace.yaml` and root `package.json` against the pin:
- **Toolchain:** `packageManager` pnpm 11.10.0 to **12.14.0**. Engines node `^24.13.1` to **26.12.1** (exact). The `tsc-rs` 0.7.0 and `@effect/tsgo` devDependencies are removed. Catalog `typescript: npm:@tsc-rs/typescript@0.8.0` (it was `7.0.2`). `vite-plus` and `vite` (`@voidzero-dev/vite-plus-core`) 1.0.0 to **1.4.0**. `prepare` drops `effect-tsgo patch`. `allowBuilds`: `tsc-rs` becomes `"@tsc-rs/typescript"`, and `electron` becomes `false`.
- **Catalog entries our packages use** (`catalog:` in bot-web, bot-ui, t3-adapter): `effect` 4.0.5 and `@effect/atom-react` 4.0.5 are **unchanged**. So are `@types/node` 24.12.4, `react` and `react-dom` 19.3.0, and `@types/react` ~19.3.0. `@pierre/diffs` 1.5.2 to **1.6.1** (bot-ui uses it). `remark-parse` 11.0.0 and `unified` 11.0.5 are unchanged, but web now uses them through the catalog.
- **Note:** bot-web pins `react`/`react-dom` `19.2.6` directly while T3's catalog is 19.3.0, both at the pin and at HEAD. That mismatch is not new.
- **`packages/shared` new runtime deps:** `mdast-util-to-hast ^13.2.1` and `remark-math 6.0.0`, plus dev `@types/mdast`. They come in through the vendor lockfile when `@t3tools/shared/markdownPipeline` is imported (our `t3-adapter/src/shared/markdownPipeline.ts` re-exports it). LaTeX rendering (#18735) adds `remark-math` to the pipeline.
- **`packages/client-runtime` new deps:** `@t3tools/provider-{acp-registry,core,cursor,fx,grok,muse,opencode,pi}` (workspace packages, so they come from the vendor tree), `@t3tools/source-control-definitions` (replacing six `source-control-*` packages), and **`jszip 3.10.1`**. All resolve inside vendor, so nothing changes in our own package.json files.
- **`apps/web` new deps** (only matter if another area copies files that import them): `katex`, `remark-math`, `pdfjs-dist 6.4.299`, `@betteroffice/{docx,pptx,xlsx,fonts}`, `sql.js`, `tiff`, `saxes`, `fast-xml-parser`, `entities`, `pele`, `@fontsource-variable/inter`, `@tiptap/extension-italic`. Removed: `mermaid`, `@formkit/auto-animate`, and the direct `@t3tools/provider-*` dependencies.

## Top picks for OpenBots (from the bump)

1. **Phone reconnect and resume fixes** (#25824, #25754) plus less data on thread open and cold connect (#24899, #24647, #24643, #24723). Automatic once bumped. Effort S beyond the bump, but needs the R6 decision. Lands in `packages/t3-adapter/src/runtime.ts` and `shell.ts`.
2. **Deferred work groups with an expand action** (#26240). Fixes the latest user message going missing in long chats. Effort M. Lands in `packages/t3-adapter/src/thread.ts` (`loadEarlier` with `workAnchorId`), `chatView.ts`/`workLog.ts`, and the bot-web chat work log.
3. **Tool policy for the merged and new T3 tools** (#25423, #17129). A safety requirement for the bump. Effort S. Lands in `apps/openbots/src/control/botsSettings.mjs`.
4. **Gate routes for audience-bound websocket tickets** (#24554). Effort S. Lands in `apps/openbots/src/remote/gate.mjs`.
5. **Message-level search hits** (#24343: `messageId`, `quality`). Effort S to M. Lands in `packages/t3-adapter/src/search.ts` and `apps/bot-web/src/features/search`.
6. **Approval cards explain why Claude asked** (#22546). Effort S. Lands in the `chatView.ts` approval mapping and the bot-web chat card.
7. **Auto-compact threshold in the context meter** (#18332). Effort S. Lands in `packages/t3-adapter/src/contextWindow.ts`.
8. **Idle Claude compaction for Bot instances** (#23037, #21682). Effort S, settings only. Lands in `packages/t3-adapter/src/bots.ts` provider instance config.

## Notes

- R6 is the only change that alters what users see without failing typecheck or tests. Write a test before the bump: 30 auto-settled chats in one Bot, then check the chat count.
- The R4 tool list comes from my own grep of `Tool.make(` at both revisions. A name written as a constant could hide from it. Rerun `scripts/lib/t3McpTools.mjs` on the bumped vendor and trust its output.
- `script.ts` is the dev control and QA script surface. Its R1 and R2 breaks fail typecheck, not production, but they block `npm run typecheck`.
- Whoever ports UI with LaTeX or PDF previews: those bring `katex`, `remark-math` and `pdfjs-dist`, which our lockfile does not have today (see §4).
- I did not run any build, typecheck or test. Every finding comes from `git show`, `git diff` and `git grep` on the scratch clone, plus `gh pr view` bodies.
