# Judge: D. Redirect while an approval waits (T3 #21503)

## Scores (1-5)
| Criterion | C1 | C2 |
|---|---|---|
| 1. Calm, honest UX and copy | 4 | 4 |
| 2. Safety (never deny what OpenBots is about to allow; grant/rule races) | 2 | 4 |
| 3. Accuracy and pin feasibility | 3 | 4 |
| 4. Test plan | 4 | 4 |
| 5. Effort vs value | 4 | 4 |
| **Total** | **17** | **20** |

Neither has an em dash in its copy, and neither says "thread" or "T3" to users. Both reuse `ComposerSendButton mode="steer"` and touch no bot-ui copies.

## Base pick: Candidate 2
- It picks the denied set with a pure predicate in t3-adapter: live cards, minus any card that `editGrantCandidate` says the live grant would allow (the same check `autoAllowEdit` makes). It also returns a `held` flag, which makes the send queue instead of steer. This covers the window before the grant's async claim lands (`useEditGrant.ts:45`, a fire-and-forget promise after the approvals render), so a redirect never denies a card the grant is about to allow.
- On rules, it is honest. The launcher's user claim can't refuse, so a rule that wins is handled by the existing `suspendRuleThatBeatDeny` path, and a redirect counts as a Deny. That matches the current Deny button.
- Its copy follows upstream ("decline and redirect"): `Deny and redirect Scout…` and `Deny and send`. It is short and fits 390px.
- It flags that `rulesApi.mjs:113` returns `holder` after the overwrite. Verified: the claim route returns `claims.holder(...)` after `claims.claim(...)`, which already overwrote the entry.

## Grafts from Candidate 1
1. **Abort when the draft changes mid-decline.** Upstream does this: "if the draft changes while the decline is in flight, it isn't sent either". C1 has it (`Your message changed, so it wasn't sent.`). C2 leaves it out. Add it to C2's `redirect()` order and to the useChat tests.
2. **Explicit edge cases in the bot-kit tests:** `redirectPlan` with a draft plus approvals, a non-live card, and an ended card. Also C1's e2e check that a send during an edit grant doesn't deny the file-change card. C2's QA list should carry that check too.
(Optional: C1's warmer desktop placeholder `Say no and tell Scout what to do instead…` is a matter of taste. C2's shorter copy is closer to upstream and to calm. Keep C2's.)

## Factual errors
**Candidate 1**
- It says the launcher `rules.claim(card, "user")` can return `claimed: false`. It can't. `ruleClaims.mjs:30-41` says "The user's claim always succeeds". Only `rule` and `grant` claims fail while someone else holds the card. So the launcher half of `claimForUserNow` is dead code, and the claim that it "closes" the rule race is false.
- Safety hole: `claimForUserNow` checks this tab's map and storage for a `grant` claim, then claims for the user. A grant-eligible file-change card whose grant claim hasn't landed yet (async, `useEditGrant.ts:45`) gets claimed by the user and denied. That breaks "never decline something OpenBots is about to allow". The fix is C2's `editGrantCandidate` predicate.
- `savedRules.ts:148-154` lives at `apps/bot-web/src/lib/savedRules.ts`, not under features/chat. The lines are right.
- "Hand-port the helper into bot-kit": the upstream helper keys on `responseCapability`. Our live flag comes from the adapter's ChatView (`chatView.ts:555-566`). It works, but C2's placement next to `approvalsStopLeavesOpen` is the more natural home.
- Verified and correct: `ClaudeAdapterV2.ts:321 activeSteeringInterruptsTools: true` at the pin; the merge date 2026-10-21 and `a93b03c8a5`; `declinePendingApprovals` is absent at the pin; `codexBots.ts:168` decline is never refused; the shared `answering` slot (autoAllowEdit uses it too, `thread.ts:727`).

**Candidate 2**
- `thread.ts:718` for the grant predicate: the call is at `thread.ts:724`, and `editGrantCandidate` itself is in `editGrant.ts:103`. Minor.
- It calls the helper "20-line". The HEAD `declinePendingApprovals` is about 10 lines (`threadRequests.ts:35-45`). In §8 it says 8 lines. It contradicts itself, but the error is cosmetic.
- It puts the useChat tests in `chat.test.ts`. The hook tests are in `useChat.test.tsx`. Both files exist. Minor.
- "On a phone there is no queue option" is deliberate, and that's defensible. It should still say this in the risks, because typing a reply on a phone now always denies.
- Verified: `ChatView.tsx:353-358` waiting-queue branch, `:932` note, `:940` canSteer gate, `Composer.tsx:503-505/:649/:727` (the hint is hidden when `placeholder` is set), `useChat.ts:417-421` steer-refused-then-queue, `editDraft` queues after its decline (`:540`).

## Shared risk neither fully closes
Claude's steer interrupts tools. If the decline hasn't reached the provider before the steer, the card could close with nobody's answer. C2's per-provider fallback (Claude queues if real-run QA shows the race) is the right gate. Make the real-run check on the pin a release blocker for both providers.
