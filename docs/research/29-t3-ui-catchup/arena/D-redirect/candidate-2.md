# D. Redirect while an approval waits (upstream #21503), candidate 2

## 1. Recommendation
Port #21503's behaviour into our own send path: while only approvals (and app drafts) hold the turn, Enter **denies every shown card, then steers the message in**. `⌘↵` keeps today's "queue behind the card".
Questions and secrets are left alone (they keep the queue and "Sent. It reads this after you answer."). Cards OpenBots itself is about to allow (edit grant, a rule's claim) are never denied by a redirect.
No bump and no server change. A small pure helper in t3-adapter, about 60 lines in `useChat.ts`, and copy changes in ChatView/Composer. Effort **M**.

## 2. What the user sees
**Desktop (1440)**: Scout asks "Run `rm -rf ./tmp/exports`". The dock card is unchanged. The composer under it reads:
- placeholder: `Deny and redirect Scout…` (same `shortBotName` cut as today: 48 chars desktop, 12 on phones; `Composer.tsx:503-505`)
- send button: steer glyph, `aria-label`/title `Deny and send`
- once you type, the hint at `Composer.tsx:727` reads `↵ deny and send · ⌘↵ queue`

Press Enter: the send button shows its busy state, the card leaves the dock, and the feed shows the usual outcome row `Denied · Run rm -rf ./tmp/exports` (`feed.ts:1530`, no new row type). Your bubble follows, and the Bot answers it in the same reply. Nothing else is added: no banner, no confirm, no note.
**Phone (390)**: same flow. Placeholder `Deny and redirect Chief of St…` stays on one line in the pill. The send button keeps its 44px `COARSE_HIT`. There's no keyboard hint (as today), so the phone has no "queue behind it" option. That's deliberate: on a phone you either answer the card or redirect.
**Mixed dock** (an approval plus a question or secret): no redirect. The placeholder and dispatch stay as today, the send queues, and the dock note says `Sent. It reads this after you answer.` (`ChatView.tsx:932`).
**Failure toasts** (the composer keeps the text every time, nothing is sent):
- decline refused: `Couldn't deny it, so your message wasn't sent.`
- a click on the card is in flight (adapter `answering` slot, `thread.ts:686`): `That card is already being answered, so your message wasn't sent.`
- a new card arrived during the decline: `Another card came in, so your message wasn't sent. Send again to deny it too.`
- denied, but the steer was refused: the existing fallback queues it with `Couldn't steer it in yet, so it's queued for after this reply` (`useChat.ts:417-421`).

## 3. Copy whole vs adapt vs write; files touched (anchors verified)
**Copy whole: nothing.** The upstream logic lives in `apps/web` ChatView (`declinePendingApprovals` call, about 90 lines tangled with uploads/annotations) plus a client-runtime helper. AGENTS.md says never import T3's apps/web, and the helper isn't at the pin (`git grep declinePendingApprovals 88d104a35f` finds nothing).
**Adapt** (hand port of the semantics, comments cite #21503):
- `packages/t3-adapter/src/thread.ts:131`: next to `approvalsStopLeavesOpen`, add pure `approvalsRedirectDenies(chat, grant)`. It returns the request ids of pending approvals that are `live`, not `editGrantCandidate` for the live grant (the same predicate `autoAllowEdit` uses, `thread.ts:718`), plus a `held` flag for any card it skipped. This is the client-runtime 20-line helper's rule (`responseCapability !== "live"` skipped), done on our `ThreadChatView`. No new T3 call: denies go through the existing gated `respondToApproval` (`thread.ts:681`). The codex gate never refuses a decline (`codexBots.ts:168`).
- `apps/bot-web/src/features/chat/approvalClaims.ts:59`: add `heldByAnswerer(environmentId, requestId)`, a read-only check of this tab's map and localStorage for a fresh `grant` claim. A card a grant has claimed is skipped, never denied.
- `apps/bot-web/src/features/chat/useChat.ts:525` (beside `editDraft`): `redirect(text, options, cards)`. It denies sequentially via `respond(id, "decline", tool)` (`:485`, which claims for the user everywhere and runs `threadRules.afterUserAnswer`) and stops at the first failure. It then compares pending ids with the ids before the decline (new arrival means abort) and calls `send(text, { ...options, dispatch: canSteer && !held ? "steer" : "queue" })`. Draft cards in the set get `setEditedRequests` like Edit, so their outcome reads "Asked for changes".
- `apps/bot-web/src/features/chat/ChatView.tsx:585`: split `blocking` into `redirectable` (approval/draft rows from the adapter helper, not claim-held) and `holding` (question/secret). `redirecting = redirectable > 0 && holding === 0 && !editing`. In `onSend` (`:353-358`): non-alternate plus `redirecting` calls `controller.redirect`; otherwise today's queue and `setSentWhileWaiting`. At `:940` pass `canSteer` as true while redirecting. At `:950` set the placeholder to `redirectPlaceholder(bot.name, …)`.
- `apps/bot-web/src/features/chat/Composer.tsx`: new optional prop `sendLabel` (used at `:649` aria-label/title and the `:727` hint), so the redirect placeholder doesn't need the `placeholder` override that hides the hint.
**Write**:
- `packages/bot-kit/src/chat/composer.ts:71`: `redirectPlaceholder(botName, maxName)` returns `Deny and redirect ${name}…`, and `REDIRECT_SEND_LABEL = "Deny and send"`, which keeps copy in bot-kit like `composerPlaceholder`.
- `DecisionDock.tsx:1-8`: update the header comment only (§2.2 "no, do X instead" now denies). No UI change.
**Not touched**: packages/bot-ui (no copied file changes, so the `ComposerSendButton` steer mode is reused as is), sync-manifest.json, vendor/, launcher. No npm deps.

## 4. Pinned server or bump?
**Works on the pin.** #21503 says "No server changes were needed: approval responses and the follow-up message are serialized per thread". Our adapter already sends both through T3's per-thread FIFO (`thread.ts:519` comment). `live` is mapped at the pin (`chatView.ts:558-564`, tests at `chatView.test.ts:69`). The only adapter work is the pure helper above. A later bump changes nothing here. Even after it we'd keep our helper, because it must apply our edit-grant rule, which client-runtime doesn't know.

## 5. Safety decisions (with the evidence)
- **Which approvals**: only cards shown in the dock that are `live`, not claimed by an edit grant in any tab, and not grant-eligible. This covers "never deny what OpenBots is about to allow". The codex gate (`useCodexApprovalGate.ts`) only refuses *accepts* and never auto-allows, so nothing extra is needed there.
- **Saved rules racing**: the launcher's rules answerer claims `rule` first (`ruleClaims.mjs:33-44`), and T3 takes the first answer. If a rule wins, our decline goes through the existing `suspendRuleThatBeatDeny` path (`savedRules.ts:334-357`, "Allowed by rule before your Deny"). A redirect *is* the owner saying no to a card on screen, so we treat it as a Deny rather than adding a quieter path. The message still sends, and the Bot knows the action ran.
- **No undo, no confirm.** A decline can't be taken back (first answer wins), so an undo toast would just delay the redirect. A confirm would add clutter on every send. The placeholder, `Deny and send` label and the "Denied" outcome row explain it, and `⌘↵` remains the opt-out. Upstream ships the same.
- **Questions not touched**: T3 answers questions *in* the composer (HEAD `ChatComposer.tsx:1161`, typed text becomes the answer). That's a different feature. Dismissing would drop a question silently, and secrets must never be auto-declined.
- **Stop interplay**: the `stops.current` guard in `send` (`useChat.ts:417`) already blocks a queue fallback after a Stop.

## 6. Tests
- bot-kit `chat/composer.test.ts` (new): `redirectPlaceholder` cuts at 12 and 48 with one ellipsis, has no em dash, and never says "thread".
- t3-adapter `chatView.test.ts`: `approvalsRedirectDenies` skips `live: false`, skips a grant-eligible file change (same session, attended), keeps a connector draft, and returns `held` correctly.
- bot-web `approvalClaims.test.ts`: `heldByAnswerer` is true for a fresh grant claim, false for a user claim, false for a stale claim.
- bot-web `chat.test.ts` (useChat): denies happen in order and then a steer is sent. A first failed deny sends nothing. A slot "already being answered" sends nothing. An approval arriving mid-decline sends nothing. A steer refused after the deny falls back to queue. `afterUserAnswer(id, "decline")` is called per card.
- bot-web `Composer.render.test.tsx`: `sendLabel` drives the aria-label and the hint. `PendingUserInput.render.test.tsx`: a question in the dock keeps the queue and the note.
- QA: extend `scripts/qa/dock-e2e.ts` (already runs 1440 and 390, dark and light) with a "redirect" step: approval waits, type, Enter. Check the card leaves, the "Denied" row and the bubble appear, there's no horizontal overflow at 390, and the placeholder is on one line. Shots `redirect-1440-{dark,light}`, `redirect-390-{dark,light}`. Real-turn check on Claude and codex-bots (pattern of `codex-bots-live-cards.ts`): the command did **not** run, and the Bot answered the message in the same turn.

## 7. Effort and risks
**M** (about 1.5 days including QA).
- Claude at the pin and steer-after-decline: `editDraft` deliberately queues after its decline (`useChat.ts:540`). If real-Claude QA shows the steer racing the tool result, fall back to `queue` for Claude only (one line). The existing refused-steer to queue path already covers the hard failure.
- Muscle memory: owners used to "Sent. It reads this after you answer." now deny by typing. The placeholder and the label carry this. Watch QA feedback.
- Multi-tab: a second tab's grant claim is visible through localStorage only. The launcher registry can't tell us who held a card before our user claim, because the route returns `holder` after the overwrite (`rulesApi.mjs:113`). That's acceptable given the Deny-suspends-rule path.

## 8. Alternatives rejected
1. **Keep queueing (status quo).** "No, do X instead" waits behind a run that can't move until you answer, which is the exact bug #21503 fixes.
2. **Confirm sheet or "Deny and send?" inline chip.** It adds a step and visual noise to every redirect. That goes against the calm, Grok-like bar, and upstream doesn't confirm.
3. **Undo toast that delays the decline about 5s.** The run is blocked anyway, so the delay is pure latency. Undo after T3 records the answer is impossible.
4. **Wait for the bump and call client-runtime `declinePendingApprovals`.** It's an 8-line loop we'd still have to wrap with our grant and claim rules. Nothing on the server is needed, so waiting buys nothing.
5. **Also dismiss or answer pending questions on send.** That loses the question silently, or turns free text into an answer the Bot didn't ask for. T3's answer-in-composer is a separate port (03-composer.md).
