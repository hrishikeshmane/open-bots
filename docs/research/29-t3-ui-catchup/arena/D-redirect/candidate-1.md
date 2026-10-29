# D. Say no and redirect (T3 #21503), candidate 1

## 1. Recommendation
While only approvals or drafts wait in the dock, Enter means "say no and steer": OpenBots denies every card it showed you, then steers your message into the same run. Questions and secrets still queue, as they do today.
Safety comes from claims, not dialogs. Each card is claimed for you first and awaited at the launcher. If an edit grant or a saved rule holds a card, or any deny fails, nothing is sent and your draft stays. ⌘↵ still queues without denying.
No server or adapter change and no bump: `t3.thread.respondToApproval` (adapter `thread.ts:681`) already declines, and the T3 helper is 10 lines that we hand-port into bot-kit.

## 2. What the user sees
The dock and its card look the same. Only the composer below changes, and only while every blocking card is an approval or a draft.
- **Placeholder (desktop):** `Say no and tell Scout what to do instead…`. With 2 or more cards: `Say no to all 2 and tell Scout what to do instead…`.
- **Placeholder (390px phone):** `Say no and redirect Scout…` (24 chars with `shortBotName(…, 12)`, so it fits one line in the pill, QA-040). With 2 or more: `Say no to all and redirect…`.
- **Send button:** the steer icon (`ComposerSendButton mode="steer"`, already copied). aria-label and title: `Say no and steer (↵) · Queue (⌘↵)`. The desktop hint reads `↵ say no and steer · ⌘↵ queue`.
- **On success:** the card leaves the dock, as it does after a tap on Deny. The feed shows the usual outcome line: `Denied · Run curl …` (`feed.ts:1530`). A single draft reads `Asked for changes to the email to Ana` (`feed.ts:1503`, via `editOf`). Then your bubble appears, steered in. There's no toast and no "Sent. It reads this after you answer." note.
- **On failure:** nothing is sent and the composer gives the text back (it already does when `running`, `Composer.tsx:391-399`). A single info toast says one of:
  - `Couldn't say no to it, so your message wasn't sent. Try again.`
  - `It was already answered (a rule or another tab), so your message wasn't sent.`
  - `Another card arrived, so your message wasn't sent. Send again when you're ready.`
  - `Your message changed, so it wasn't sent.`
- **If a question or secret also waits:** today's behaviour stays. The send queues, the note says "Sent. It reads this after you answer.", and there's no Steer now. A question is answered in its own card (T3 HEAD also makes its composer the question's custom answer rather than dismissing it). Secrets are never answered for you.
- **No confirmation and no undo.** T3 takes only the first answer to a request, so a deny can't be undone. The placeholder shows the consequence before you type, ⌘↵ is the escape hatch, and the outcome line records what happened.

## 3. Copy vs adapt vs write (anchors verified)
**Copy whole:** nothing new. The steer-mode send button is already in our `ComposerSendButton` copy.

**Hand-port (bot-kit, cite #21503):**
- In `packages/bot-kit/src/chat/dock.ts`, add a pure `redirectPlan(dock)` next to `waitsOnYou` (`dock.ts:17-31`). It returns `{ kind: "redirect", requestIds, drafts }` when every blocking row is an approval or draft with `live && ended === null`, and `{ kind: "queue" }` when a question or secret also waits.
- Port T3's `declinePendingApprovals` loop (HEAD `client-runtime/src/state/threadRequests.ts`) as a sequential "stop at first failure" helper that takes our `respond`. It isn't in the pinned client-runtime: the pin's `threadRequests.ts` exports no such function.
- In `packages/bot-kit/src/chat/composer.ts:71`, give `composerPlaceholder` and `dispatchLabel` a `"redirect"` variant. `resolveDispatch` (`composer.ts:16`) stays as it is.

**Write (bot-web):**
- `apps/bot-web/src/features/chat/approvalClaims.ts`: add `claimForUserNow(env, thread, requestId, shared): Promise<boolean>`. It returns false when this tab's map or storage holds the card for `"grant"`, or when the launcher's `rules.claim(card, "user")` returns `claimed: false` (`savedRules.ts:148-154`). Today `claimForUser` never refuses (`approvalClaims.ts:60-67`), and `claimForUserEverywhere` doesn't wait for the launcher (`:89-92`). That is right for a click, but not for a deny the user didn't tap.
- `apps/bot-web/src/features/chat/useChat.ts`: add `redirect(text, requestIds, options)` beside `editDraft` (`useChat.ts:526-545`, the existing decline-then-send precedent). It runs in this order:
  1. Snapshot the ids at send.
  2. `claimForUserNow` each card. If any claim is false, abort before any deny.
  3. Deny in order through `respond(id, "decline", …)` (`useChat.ts:486-497`), which already runs `afterUserAnswer` (rule suspension).
  4. Re-read `latestChat().pending.approvals`. A new live id means abort.
  5. `send(text, { dispatch: canSteer ? "steer" : "queue", editOf })`, with `editOf` set only for a single draft.

  The existing "steer refused, then queue" fallback (`useChat.ts:417-421`) covers a run that isn't ready. The adapter's `answering` slot (`thread.ts:685-687`) already refuses a card that an edit grant is answering at that moment.
- `apps/bot-web/src/features/chat/ChatView.tsx`:
  - `onSend` (`:340-363`): the `waiting` branch (`:354-357`) calls `redirect` when `redirectPlan(decisions.dock).kind === "redirect"` and `!options.alternate`. Otherwise it keeps the forced queue and `setSentWhileWaiting`.
  - Pass `redirect={{ count }}` to Composer (`:940` area). Leave `canSteer={controller.canSteer && blocking === 0}` (`:940`) for the queue tray, since Steer now stays blocked.
- `apps/bot-web/src/features/chat/Composer.tsx`: add a `redirect?: { count: number } | null` prop that drives the placeholder (`:503-505`), the send button `mode` and title (`:647-658`) and the hint (`:727`). Don't route it through `placeholder`, which hides the hint at `:727`.
- `DecisionDock.tsx:6-7`: update the comment only. Its "no, do X instead" now means it.

**Not touched:**
- bot-ui and `sync-manifest.json`: no copied file changes.
- t3-adapter: no change. Decline is never refused by the Codex gate (`codexBots.ts:168`), so `useCodexApprovalGate.ts` needs nothing. It only judges accept, and it never auto-allows.

## 4. Pinned server or bump?
It works on the pin (88d104a35f, 2026-10-18). #21503 merged 2026-10-21 (a93b03c8a5) and says "No server changes were needed: approval responses and the follow-up message are serialized per thread."
I checked the server commits between the pin and the merge. None touch approval or steer ordering. But T3 tested on its own server, not ours, so a live check on the pin is required (step 5, real runs).
- **Claude:** steers with priority "now" and `activeSteeringInterruptsTools: true` (pin `ClaudeAdapterV2.ts:320-321`). This is why today's code refuses to steer past a live card (`ChatView.tsx:583-585`). Denying first removes that hazard.
- **Codex:** where `capabilities.steer` is false, the deny happens and the message queues. That is honest, because the run is unblocked.
- **No adapter work.** A later, optional move would be a composite `t3.thread.redirect`, modelled on Stop's cancel loop (`thread.ts:575-592`).

## 5. Tests
**bot-kit unit (`dock.test.ts`, `composer` tests):**
- `redirectPlan`: approvals only, approvals plus a draft, a question present, a secret present, a non-live card skipped, an ended card skipped.
- Placeholder strings: the phone variant is at most 26 chars with a 12-char name, and no copy contains an em dash, "thread" or "T3".
- The decline helper stops at the first failure and returns false.

**bot-web unit:**
- `claimForUserNow`: false when the grant holds the card locally, false when the launcher refuses, true otherwise.
- `useChat.redirect` with a fake `runCommand`:
  - the order is claims, then denies, then send
  - nothing is sent when any deny fails
  - nothing is sent when a new approval arrived
  - a single draft's message carries `editOf`

**e2e (`scripts/qa/dock-e2e.ts`), at 390×844 and 1280×800, light and dark:**
- An approval docks and the placeholder shows the redirect copy.
- Send "no, just say hi" and check:
  - the card leaves
  - a "Denied" outcome appears
  - the bubble is steered
  - there's no sent-note
  - the fake agent's run continues
- ⌘↵ still queues with the note.
- The existing question checks (`dock-e2e.ts:820-822`) still pass unchanged.
- Edit grant race: with a grant active and a file-change card showing, a send doesn't deny it.
- Two approvals plus a draft: all three are denied in one send.
- Screenshots via `calm-shots.ts`.

**Real runs on the pin:**
- Claude and Codex Bot, Supervised: run `curl -sI https://example.com`, send "don't run that, just say hi". The command must not run and the reply must arrive in the same run.

## 6. Effort: M (about 1.5 days including QA). Risks
- **The pin isn't the server T3 tested.** The steer could land before the decline reaches the provider. Mitigation: await the decline result, then rely on the steer-refused-then-queue fallback. Gate the release on the real-run check.
- **A rule or grant answers between our claim and our deny.** The awaited launcher claim closes this for rules. In-tab `answering` and T3's first-answer-wins cover grants. Either way we abort without sending.
- **Accidental deny.** A user types an unrelated note while a card waits. There's no undo. The visible placeholder, the ⌘↵ queue and a clear outcome line make it recoverable: the Bot just asks again.
- **A redirect claim that aborts holds the card for 2 minutes** (`CLAIM_MS`). During that time a grant won't auto-allow it. The card still has its buttons, so this is acceptable.

## 7. Alternatives rejected
1. **Keep queueing and only improve the note.** The run is blocked on the card, so "no, do X instead" waits behind a run that can't move. It's the friction T3 removed.
2. **Steer without denying.** Claude's steer interrupts tools, and the card closes with nobody's answer (`ChatView.tsx:583-585`). It also lies to the feed ("Not answered").
3. **A confirm sheet or an extra "Deny and send" button in the dock.** It adds clutter on a 390px dock that is already tight. The placeholder discloses the effect at zero cost, and ⌘↵ is the opt-out.
4. **Bump the pin for client-runtime `declinePendingApprovals`.** A huge bump for a 10-line helper. Track it, but don't block on it.
5. **Also dismiss pending questions.** A typed reply to a question is usually its answer, not a redirect. T3 HEAD treats it that way, and the existing dock e2e encodes queue-behind-question.
