# Judge: E-fold (T3 #23135 FoldedMessageHeader)

## Scores (1-5)
| Axis | C1 (fallback only) | C2 (fallback + peer bubbles) |
|---|---|---|
| User value and calm (desktop, 390px) | 3 | 3 |
| Safety/honesty (I6, T6, consent lines) | 5 | 3 |
| Reuse of T3 | 4 | 4 |
| Accuracy | 4 | 4 |
| Effort vs value | 4 | 2 |
| **Total** | **20** | **16** |

## Base pick: Candidate 1
- It folds only the unledgered "Sent by another agent" row (feed.ts:1300-1304), labelled "Another agent", with no name or face.
- That keeps I6 (handoffs-rooms.md:611) and T6 (:589): provenance comes only from the ledger, never from `senderThreadId`.
- It leaves the peer bubble alone, and simplify-v04.md:784 (#8) explicitly marks "handed this over" as Unchanged ("We keep authors where T3 drops them").
- C2 would overturn that decision. It also has to split the consent line inside PeerBubble (HandoffCard.tsx:405-410) so the rule consent stays outside the fold (#7, :783). That is new safety-relevant surface for a cosmetic gain.
- In a handoff side chat, the peer bubble is the reason the chat exists. Folding its first message hides the task the owner is meant to read "like an email from a stranger".
- C2's answer-length argument (4,000 chars, the PeerRow note) is real. Its own fix ("newest peer stays open") shows the fold is fighting the content.

## Grafts from C2
1. **Phone body and a11y details.** Drop upstream's `max-h-96 overflow-auto` on the open body (a scroll trap on a 390px phone) and use the existing `clampMessage` "Show more". Add `aria-controls` and an `sr-only` "Sent by another agent:" prefix in the accessible name, and use `flushSync` in the EXPAND_EVENT listener so find measures a real box. C1 instead copies max-h-96 "as T3 does" and treats flushSync as optional.
2. **Summary and manifest.** Files-only summaries ("Sent a file" / "Sent 2 files"). Record the upstream origin commit as f054d1b801, the PR #23135 merge commit, which I verified. C1 uses only the HEAD sha, 29f33af7d7. Also make `sender` a non-optional `"agent" | "server" | null`, so the UI never branches on the attribution string.

## Spot-checks (verified in the worktree)
- feed.ts:1186-1197: a ledger delivery becomes `kind: "peer"`; feed.ts:1300-1304: the attribution logic. Both candidates are right.
- BotChatPage.tsx:130-135: seat chats redirect to `/rooms/$slug`. Both are right.
- QueueTray.tsx:105-121: the routine branch has no Steer now, and Steer now is gated on `!scheduledTaskId`. An agent branch is a small add. Both are right.
- MessageRows.tsx:210 and :223: the sheet and quote author is hard-coded "You" even for another agent's row. C1 found this real bug; C2 didn't mention it.
- handoffs.mjs:27, `KEEP_FINISHED_MS` = 30 days. C1 is right.
- Upstream HEAD TimelineUserMessageRow.tsx:244-271 is `FoldedMessageHeader` (lucide + `cn` only), and :188/:501 use `max-h-96`. Both are right.

## Factual errors and soft spots
- **C1:** the anchor "HandoffCard.tsx:352" is the doc comment; PeerBubble starts at :352-356, which is close enough. Case "(c)" (the owner's T3 Code agents sending in) is plausible but untested. The phone-sizing trick (`max-md:[&>button]:min-h-11` from the wrapper, "never edited") doesn't fit its own `adapted` manifest entry. Either is fine, but pick one.
- **C2:** "Bots can't send to each other (T12)" is right, but it says fallback rows are only from the launcher and omits forged and non-Bot senders (e2e check 7). Its claim that the queue case shows "only between a worker's reserve and its cancel" is unverified. The "owner-tap consent inside the fold" call has no HLD backing. Otherwise its anchors check out.
- **Both:** `stripTagLike` sits in handoffs/envelope.ts, and C1 cites :38, which I did not verify.

## Should this stay a top-5 item?
**No. Demote it out of the top 5.**
- 01-timeline.md framed this as "rooms and handoffs make this common". Both candidates independently showed that framing is wrong: handoffs already render as peer bubbles from the ledger, and rooms show chips and redirect seat chats.
- The row being folded only appears when the ledger is loading, unreadable, or pruned, or when a stray or forged message arrives. Owners rarely see it.
- Keep a small S follow-up. Fix the "You" author bug in the sheet and quote (MessageRows.tsx:210, :223). Add `foldSummary`, so a raw `<handoff-…>` envelope never shows as the first line. Add the agent branch in QueueTray with no Steer now. Optionally add C1's fold with the two grafts above.
- Do not fold peer bubbles without an owner decision that reverses simplify-v04 #8.
