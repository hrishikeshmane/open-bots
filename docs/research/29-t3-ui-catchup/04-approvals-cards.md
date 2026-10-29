# Approvals, questions and cards (since pin 88d104a35f)

About 30 upstream PRs since the pin touch approvals, questions, plans, todos, Stop, HTML renders and the
cards' server fields. I read ~25 of them closely. There are four big themes. (1) Approvals moved out of
the composer banner onto their own timeline row (#26255), and the composer stays usable during an approval:
sending a message declines the approval and redirects the agent (#21503). (2) #25401 took apart the stacked
banner ("sliver/peek") system: thread state now lives at the end of the timeline, todo lists became
work-log rows, and `ComposerBannerStack`/`ComposerBanner.Peek` were cut down. **Our DecisionDock and RoomDock
are built on that stack, so a blind `sync-ui update` breaks them.** (3) Question options now show
radio/checkbox marks and aligned keys (#23255). (4) Server-side changes make cards more honest, but they need
a bump: why full access still asks (#22546), files listed on Codex file-change approvals (#18248),
questions that survive a server restart (#19229), and "Stopped by an agent" (#24299).

Upstream paths below are relative to `apps/web/src/components/` unless they say otherwise.

## Changes, newest first

| Date | PR | What the user sees now | Why (from PR) | Main upstream files | Verdict for OpenBots |
|---|---|---|---|---|---|
| 10-28 | #26255 | A pending approval shows on its own timeline row: the tool's icon, the full command (wraps, scrolls after ~10 lines in `max-h-40`, never cut off), then "Waiting for approval · Decline · Approve · More". The composer banner is gone. If the provider process died, the row says "Provider process is gone. Interrupt or restart the run to respond." Approvals paged out of history render at the bottom. While an approval waits, there is no "Thinking" shimmer. Mobile keeps its card. | The approval sat away from the row the agent was waiting on. | `chat/TimelinePendingApprovalRow.tsx` (new), `chat/ComposerPendingApprovalActions.tsx` (`presentation: "inline"`, `InlineButton`, menu `width="content"`), `chat/ComposerPendingApprovalPanel.tsx` (deleted), `TimelineWorkGroupRows.tsx` | **PORT (partial), keep our dock.** Our dock is the phone-first equivalent of T3 mobile's card, and the owner chose it (simplify-v04 change 5). Worth taking: the never-truncated, selectable, scrolling command block, which would land in `packages/bot-ui/src/chat/PendingApproval.tsx`. We already hide "Working" while an approval waits (`bot-kit/src/chat/steps.ts:309`) and have the "ended" state (`EndedLine`). No new dependency: `InlineButton` is already in our pinned `button.tsx` copy. |
| 10-28 | #25299 | The background-work line shows the newest subagent activity ("name: activity"), the elapsed time, Open and Stop. No dots, no pulsing. | The line used to list names and said nothing about what the agents were doing. | `chat/ThreadNow.tsx`, `chat/ThreadActivityBanners.tsx` | **SKIP for now.** Mostly about subagents and background commands. Its calm "icon, title, dim detail, inline actions" line is a good pattern if Bots ever show background work. |
| 10-28 | #26367 | A subagent's questions no longer mark the parent chat as needing input. Subagent approvals still do. | The thread list was asking the user to answer something the parent agent can answer. | `packages/client-runtime` | **NEEDS-BUMP** (client-runtime). Matters only if Bots run subagents. |
| 10-27 | #19229 | A question asked before a server restart comes back after it, still answerable. The answer goes in as a user message and resumes the same native session (Claude and Codex). | The card used to vanish and leave "Worked for 25s". | `apps/server` (recovery services, ProjectionStore) | **NEEDS-BUMP** (server). High value for us: today `bot-kit/src/chat/feed.ts:831` shows "Interrupted: the server restarted" in its place. Our adapter already treats `responseCapability: "message"` as live (`t3-adapter/src/chatView.ts:620`), so the card should just work after the bump. |
| 10-27 | #25830 | An interrupted run's row uses the neutral color and a stop icon, not a red X. | A stop is on purpose and isn't a failure. | `chat/V2LifecycleRow.tsx`, mobile | **SKIP: already ours.** We render a neutral "You stopped it" chip with the `stopped` icon (`feed.ts:757`). |
| 10-27 | #17129 | A `link_request` card: the agent asks to link another machine, and the user picks the machine and access level. | Cross-environment delegation without typing a URL or pairing code. | `chat/LinkRequestCard.tsx` (new, 510 lines), server, contracts | **SKIP.** Multi-machine power-user feature, and it says T3 Connect. Revisit if Bots ever span machines. |
| 10-26/27 | #25401 | Thread state moves to the end of the timeline and reads "past, now, next": subagent input, background work, goal and sync lines. Queued messages become "Up next" as dashed unsent bubbles. Todo lists become a quiet work-log row ("Tasks 2/5 · current step") that opens to every step. The composer keeps only notices that affect sending (offline, update, usage limit). The tasks badge/drawer, the stack's sliver, hover expansion and the `ComposerBanner.Peek`/`placement="floating"` API are deleted. Approvals and questions are unchanged. | Only one stacked card showed. The rest hid behind a 3px sliver, and most were never about typing. | `chat/ComposerBannerStack.tsx` (-284 lines), `chat/ComposerBanner.tsx`, `chat/ComposerTasksBadge.tsx` (deleted), `chat/ThreadNow.tsx` (new), `chat/QueuedRunsControl.tsx`, `session-logic.ts` | **COPY hazard plus PORT.** `ComposerBannerStack.tsx` is `copy` in our manifest, but HEAD no longer exports `ComposerBannerStackContent` or the stacked-peek layout that `apps/bot-web/src/features/chat/DecisionDock.tsx:13` and `RoomDock.tsx` depend on. Pin it, or flip it to `adapted`, before running `sync-ui update`. `ComposerBanner.tsx` is safe to COPY: we use neither `Peek` nor `placement`. PORT idea: a todo row in our steps, replacing only the line of progress in the working line (`steps.ts:385 todoProgress`), in `bot-kit/src/chat/steps.ts` and `FeedRows.tsx`. |
| 10-26 | #25593 | Queued messages can't be edited while a question is open. | On web and mobile, the question takes over the composer. | `packages/client-runtime/src/queuedRunEdit.ts`, `QueuedRunsControl.tsx` | **SKIP.** Our question keeps its free text inside the card, and our composer stays the chat's, so the conflict doesn't happen. |
| 10-26 | #25457 | Answer drafts for questions answered elsewhere, or ended, are cleaned up even when the chat isn't open. | Persisted drafts lingered forever. | client-runtime `onThreadRequestsResolved`, `chat/usePendingThreadRequests.ts` | **SKIP.** Our question form state is local to the card (`useQuestionForm`). |
| 10-25 | #23255 | Question options lead with a radio (pick one) or checkbox (pick many) and end with an aligned `Kbd` 1-9. Unpicked rows dim to 70% and the picked row stays full contrast. Rows are tighter (6px). The "Select one or more options." line is gone. Collapsed, a dot separates title and question, and the count, chevron and dismiss sit together. | The old picked-row fill and the loose shortcut numbers were inconsistent, and nothing lined up. | `chat/ComposerPendingUserInputPanel.tsx`, `ui/checkbox.tsx` (new `CheckboxMark`), local `OptionRadio` | **COPY + PORT.** `checkbox.tsx` is a copy and brings `CheckboxMark` with `sync-ui update`. Port the indicator, dimming and `Kbd` alignment into `QuestionFields` (`packages/bot-ui/src/chat/Cards.tsx`) and the collapsed separator into `PendingUserInput.tsx`. Keep our lettered keys inside `Kbd` (we already copy `kbd.tsx`). No new dependency. |
| 10-25 | #24809 | A secret card can say "Kept out of chat, in a private file this agent's commands can read for 24 hours" (`delivery: "file"`). | Agents needed CLI tokens, and `secretRef` can't feed a shell. | server, contracts (`secret_request.delivery`), `chat/SecretRequestCard.tsx` | **NEEDS-BUMP** (server + contracts). When it lands, map `delivery` in `t3-adapter/src/chatView.ts:226` and change the line in our secret card. |
| 10-25/26 | #24970, #25456, #25246 | HTML renders keep the first URL they loaded, handle frame messages in one listener, and Escape/copy work inside widgets. | Effects removed and a ref-callback fix. | `chat/HtmlRenderFrame.tsx`, `files/BrowserDocumentFrame.tsx`, `assets/longLivedAssetUrls` | **SKIP.** Our `HtmlRenderFrame.tsx` is a props-only adaptation, and these touch the asset-URL hooks we dropped. Check by hand whether #25246's Escape-in-widget fix matters for our full-screen view. |
| 10-24 | #24299 | The interrupt row says "Stopped by user", "Stopped by an agent: reason" or "Stopped by the provider". | Agent stops (MCP `t3_thread_interrupt`) said "by user". | server (Orchestrator settle, RunExecutionService) | **NEEDS-BUMP** (server). Then PORT: `feed.ts:757` always says "You stopped it", which is wrong when a routine or delegate stops a run. Read the stop request's reason. |
| 10-25 | #25329 | Stacked notices above the composer no longer cast a dark band. | Visual bug. | `chat/ComposerBanner.tsx` | **COPY** (rides along with #25401's ComposerBanner diff). |
| 10-23 | #23752, #23839 | One hidden polite live region says "Working", "Needs approval", "Needs your input", "Done", "Failed" or "Stopped". Opening a chat stays silent. The region uses no `role="status"`. | Screen readers heard nothing. Orca in Chromium drops `role="status"` updates. | `chat/ThreadActivityAnnouncer.tsx`, `chat/threadActivityAnnouncement.ts` (pure, tested) | **PORT (S).** `apps/bot-web/src/features/chat/ChatView.tsx:870` has `aria-live="polite" role="status"`: drop the role. Consider porting the pure baseline rules from `threadActivityAnnouncement.ts` into bot-kit. |
| 10-23, 10-20 | #13472, #18392 | Tasks-panel duration no longer wraps, and Claude task lists persist between turns. | | `chat/ComposerTasksBadge.tsx` | **SKIP.** Superseded: #25401 deleted the tasks badge. |
| 10-21 | #22638 | Scheduled or webhook prompts fold into a one-line right-aligned "Automation · title" bubble that expands on tap. | Long runbooks took over automation threads. | `chat/TimelineUserMessageRow.tsx`, mobile | **SKIP: already ours, and calmer.** A routine's message is a centered "Routine ran" chip (`feed.ts:6`). |
| 10-21 | #22546 | When full access still asks, the approval shows Claude's reason plus a "Why am I being asked this?" popover (agent safety check vs user ask rule). If Claude suppresses always-allow, only Decline and Approve show. | Full-access threads looked broken when Claude's own checks asked. | contracts `orchestrationV2.ts` (`reason`, `fullAccessOverride`), client-runtime `threadRequests.ts`, server ClaudeAdapterV2, `ComposerBanner.tsx` | **NEEDS-BUMP** (contracts, client-runtime, server). Neither field exists at the pin (verified with `git grep`). After the bump: map them in `t3-adapter`, show the popover from `PendingApproval.tsx`, and hide our "Always allow" when it's suppressed. Our `ApprovalReason` ("The Bot says: …", `Cards.tsx:461`) already exists. |
| 10-21 | #21503 | During an approval the composer stays usable ("Send a message to decline and redirect the agent"). Sending declines every pending approval, then steers the message into the waiting turn. The send button shows the steer icon. Local commands and rejected drafts leave approvals alone. If the decline fails, nothing is sent. | You had to Decline first, then type. | `ChatComposer`/`useComposerSend.ts`, mobile `onSendMessage`; no server change | **PORT (M), high value.** Our composer is usable (DecisionDock header) but our send path (`apps/bot-web/src/features/chat/useChat.ts`) never declines, so "no, do X instead" queues or steers behind a run that is still blocked on the approval. Add decline-then-steer in `useChat.ts` and the placeholder in `Composer.tsx`. Works on our pinned server (no server change per the PR). Skip approvals that can't respond (`live: false`). |
| 10-21 | #22850, #22019, #14884, #21762 | Server: "already answered" instead of "not found", Antigravity options kept, unusable answers rejected, blank descriptions no longer fail. | Robustness. | `apps/server` | **NEEDS-BUMP**, nothing to do in the UI. |
| 10-20 | #22566 | The approval "More" menu sizes to its content with left-aligned rows. The prompt has no 40px minimum height. | It had a fixed min-width and centered rows. | `ui/menu.tsx` (adds `width` prop), `ComposerPendingApprovalActions.tsx` | **COPY + PORT (S).** `menu.tsx` is a copy. Then pass `width="content"` to the `MenuPopup` at `PendingApproval.tsx:94` and drop our `max-w` override if it's no longer needed. |
| 10-20 | #22131 | HTML renders show their full measured height (up to 20,000px) instead of cropping and scrolling in the chat. The server rejects `vh/dvh` in renders. | Client fonts made pages taller than the server measured them. The frame got cropped and stole the reader's scroll. | `packages/shared/src/htmlRender.ts` (`htmlRenderFrameHeight`), server html toolkit | **NEEDS-BUMP** (shared + server). Our frame imports `htmlRenderFrameHeight` through `@open-bots/t3-adapter/shared/htmlRender` (pin behavior caps at the agent height, see our prop comment at `HtmlRenderFrame.tsx:21`). |
| 10-20 | #17065 | Scrolling over an inline HTML render no longer snaps the chat back to the bottom. | The iframe moves the scroller without wheel events reaching the parent. | `chat/timelineScrollTarget.ts` | **PORT if reproducible.** Check our feed follow logic (`apps/bot-web/src/features/chat/Feed.tsx`) with an HTML card. The fix: detect upward movement from the host scroller's geometry. |
| 10-20 | #17736 | HTML previews keep typed form input when their signed URL renews. | The iframe remounted every ~30 min. | `files/BrowserDocumentFrame.tsx` | **PORT check (S).** Ours is adapted (`HtmlRenderDocument.tsx`). Verify that a changed `src` prop with the same document doesn't remount. |
| 10-20 | #17963 | Claude Plan mode asks before writes even in Auto/Full access. | A write could run without approval. | server ClaudeAdapter | **NEEDS-BUMP** (server). Safety fix: include it in any bump. |
| 10-20 | #15538 | SnapShots taken during a question attach to that question. | | composer | **SKIP** (desktop SnapShot). |
| 10-19 | #18248 | Codex file-change approvals list the files and change kinds. | Modern Codex approvals carry no filenames. | server Codex adapter | **NEEDS-BUMP** (server). This feeds our "exact target" line (bot-kit `approvals.ts`) for free. |
| 10-19 | #18548 | MCP apps open full screen only after a tap inside them. | Apps could trap you in full screen. | `chat/McpAppFrame.tsx` | **SKIP.** We don't render MCP app frames (only `t3-adapter/src/policy.ts` mentions them). |
| 10-19 | #15430 | Optional (async) questions keep a running chat "Working" until the run ends. A waiting secret outranks them. | Running chats looked blocked. | contracts (`blocking` flag), client-runtime status | **NEEDS-BUMP** (contracts, client-runtime). Affects our chat pill and roster status (`chatStatus.ts`). |
| 10-19/20 | #13865, #19483 | A typed question answer survives opening a new chat, and deleted answer chips don't come back. | | `usePendingThreadRequests.ts` | **SKIP** (our card-local form). |
| 10-25 | #24865/#25778 | Design overhaul. `ProposedPlanCard` corner goes from `rounded-3xl` to `rounded-2xl`. | | `chat/ProposedPlanCard.tsx` | **SKIP here.** That's the design-system area. Our plan row is our own (`feed.ts:1420`). |

None of the COPY/PORT items above needs a new npm dependency. `CheckboxMark`, `Kbd`, `InlineButton` and the
menu `width` prop are all in files we already copy. Every NEEDS-BUMP item needs a newer `@t3tools/contracts`,
`@t3tools/client-runtime`, `@t3tools/shared` and/or server than the vendored pin.

## Top picks for OpenBots

1. **Sending a message declines pending approvals and redirects the Bot (#21503).** Effort M. Lands in
   `apps/bot-web/src/features/chat/useChat.ts` (send path: decline `live` approvals, then steer whatever the
   dispatch setting says; on failure send nothing and keep the draft) and `Composer.tsx` (placeholder "Send a
   message to decline and redirect", steer icon). Our dock already promises "no, do X instead", but today
   the message waits behind a blocked run. No bump needed.
2. **Protect the dock before any sync (#25401).** Effort S. Mark `ComposerBannerStack.tsx` as `adapted`, or
   hold it at the pin, in `packages/bot-ui/sync-manifest.json`. Then let `ComposerBanner.tsx` (#25329 dark
   band fix, #22546 corner fix) update as a COPY. Without this, `DecisionDock.tsx` and `RoomDock.tsx` break.
3. **Question options with radio/checkbox marks and aligned keys (#23255).** Effort S. `sync-ui update` on
   `components/checkbox.tsx` brings `CheckboxMark`. Port the rows into `packages/bot-ui/src/chat/Cards.tsx`
   (`QuestionFields`) and the header into `PendingUserInput.tsx`. Keep letters in `Kbd`, dim unpicked rows to
   70%, and drop the "select one or more" text. Check it at 390px and in both themes.
4. **Approval card details from #26255 and #22566.** Effort S. In `PendingApproval.tsx`: the full command in a
   selectable mono block that scrolls after ~10 lines (`max-h-40 overflow-auto whitespace-pre-wrap`, never
   truncated), plus `MenuPopup width="content"` after the `menu.tsx` COPY. Keep the dock, which is the T3 mobile
   model on a phone.
5. **Screen reader announcement fix (#23752).** Effort S. Drop `role="status"` from the live region at
   `ChatView.tsx:870` (Orca in Chromium drops its updates). Optionally port the baseline rules ("silent on
   open, once per turn") into bot-kit.
6. **Plan for the bump: honest cards (#19229, #22546, #24299, #18248, #22131, #17963).** Effort M after the
   bump. Questions survive restarts. "Why am I being asked this?" plus suppressed always-allow in
   `PendingApproval.tsx`. "Stopped by an agent" in `feed.ts:757`. File lists on approvals. Full-height HTML
   cards. Plan mode safety. These are the strongest reasons in this area to move the pin.
7. **Todo updates as a quiet step row (#25401).** Effort M. A collapsible "Tasks 2/5 · current step" row in
   `bot-kit/src/chat/steps.ts` and `bot-ui/src/chat/FeedRows.tsx` (or `WorkLog.tsx`), opening to the steps,
   instead of only the progress in the working line. Works on our pinned server (todo items already arrive).

## Notes

- **Biggest risk: running `sync-ui update` blindly.** `ComposerBannerStack.tsx` changed shape at HEAD (it exports
  only `ComposerBannerStack`, `ComposerBannerStackItem`, `ComposerBannerGroup` and `NoticeText`, and the expanded
  or peek behaviour is gone). `DecisionDock.tsx` imports `ComposerBannerStackContent` and styles
  `[data-composer-banner-stack-expanded-items]`, and `RoomDock.tsx` uses the stack too. The composer/banner
  area should coordinate on this.
- Upstream's direction (approvals inline in the timeline, state at the end of the timeline) is the opposite of
  our dock. T3's own phone app keeps a docked card (#26255: "Mobile keeps its existing approval card"; #23255:
  mobile untouched). So keeping the dock is consistent with T3 on phones. The end-of-timeline "now" lines
  (`ThreadNow.tsx`) are a calm pattern the chat/feed area might want for background work and sync.
- #26255's `TimelinePendingApprovalRow` imports `fullAccessOverride` helpers from client-runtime, so it can't be
  copied whole against the pin.
- #21503 is web-only logic, but our approvals are gated by the codex escalation gate (`useCodexApprovalGate.ts`,
  `approvalClaims.ts`). Auto-declining must not decline an approval OpenBots itself is about to allow. Check that
  interaction when porting.
- The upstream clone has commits dated 10-29 under `ui/menu.tsx` (#25588), despite HEAD 29f33af7d7; that's
  date order, not a later HEAD. The `menu.tsx` `width` prop came in #22566 (10-20).
