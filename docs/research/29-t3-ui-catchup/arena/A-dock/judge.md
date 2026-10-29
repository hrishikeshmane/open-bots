# A-dock judge: waiting cards after T3 deleted the peeking stack (#25401/#26255)

## Scores (1-5)
| Criterion | C1 (also-waiting line, phased) | C2 (DecisionSlot + Next, queue to feed) |
|---|---|---|
| 1 Calm, desktop + 390px | 4 | 4 |
| 2 Reuse T3, sync-ui safe | 4 | 5 |
| 3 File/line correctness, pinned feasibility | 4 | 3 |
| 4 Effort vs value | 5 | 3 |
| 5 Risk to rooms/handoffs/questions/codex gate | 4 | 3 |
| **Total** | **21** | **18** |

## Base pick: Candidate 1
Both reach the same core: one docked card on `ComposerBanner.Attachment > Root`, no peek, no hover-expand, docks at every width, queue to dashed end-of-feed bubbles. C1 wins because:
- Phase 1 (docks only) lands before the next bump with no change to the queue, the rooms `after` slot or the handoff note. Phase 2 (queue to feed) ships in its own PR with its own QA. C2 does both in one M change.
- C1 keeps the dock `note` prop. C2 deletes it (:102-105, :280-284), but ChatView.tsx:932 also sends the phone handoff note through it (`handoffNote`, testid `handoff-chat-note`). C2 never re-homes that note.
- C1's "Also waiting: Edit notes/today.md · Show" says what is next. C2's bare "Next" does not.

## Grafts from Candidate 2
1. **Manifest fix:** re-point `PendingApproval.tsx` (sync-manifest.json:50). Its upstream `ComposerPendingApprovalPanel.tsx` no longer exists at HEAD (verified), so `sync-ui check` will report REMOVED. Point it at `TimelinePendingApprovalRow.tsx` with the note "docked presentation kept". C1 missed this.
2. **The sync rule plus the stopgap:** "our code uses a copied file's parts, never its layout policy". If a bump has to land before phase 1, flip BOTH banner entries to `adapted`. Also keep `ComposerBannerStack.tsx` as a `copy` updated to HEAD rather than dropping it: HEAD's `ThreadNow` imports `NoticeText` from it, so C1's planned ThreadNow port is cleaner with it present.
Optional: on a 390px phone, use C2's inline "1 of 3 · Next" in the card header if QA shows C1's extra 20px line crowds the keyboard-up view.

## Verified true (both)
- Pinned `ComposerBannerStack.tsx:155` renders `ComposerBanner.Peek`. `:339,:349` pass `placement`. HEAD's `ComposerBanner.tsx` has neither and exports Attachment (:65), Root (:105) and Scroll (:237). Updating only the banner would break the build. C1 is right to call this out against research 04/03.
- The stack is imported only by DecisionDock.tsx:13 and RoomDock.tsx:11.
- `decisionLabel` dock.ts:74 and `dockPositionLabel` :103 exist.
- DecisionDock anchors are accurate: :83-91, :125 peek=14, :254-273, :263, :285.
- RoomDock :11, :38, :93, :95, :99-104, :109 and :112-116 are accurate.
- QueueTray :63, :69 and :120 ("Steer now") are accurate.
- ChatView :654 and :932 are accurate. Feed :591 (tail-shrink hold) and :757-760 (bottomInset follow) are accurate. RoomChatPage :497 and :600-601 are accurate.
- HEAD `ChatComposer.tsx:3141-3170` is the Attachment/Root drawer.
- HEAD `QueuedRunsControl.tsx:441` has `border-dashed max-w-[80%] rounded-2xl`. It imports @t3tools/client-runtime, so it must be an `adapted` port.
- HEAD `ThreadNow` imports `../../threadSync` and `NoticeText`.
- `data-composer-banner-surface="attached"` still exists at HEAD (:45).
- Both plans work on the pinned server with no adapter work.

## Factual errors and gaps
- **C1:** lists the dock-e2e peek uses as :153, :375, :419. They also appear at :464, :475, :517 (B6 "peeking" check), :532 (SHOULD 8 labels) and :566.
- **C1:** cites HEAD ChatComposer as the source of `variant="warning"`. HEAD's drawer actually uses `variant="info"`. Keeping our warning tint is fine, but it is ours, not T3's.
- **C2:** says to drop the dock note, and so loses the phone handoff note (see above).
- **C2:** "send-affecting notices ... as in T3's new stack" implies OpenBots renders notices through the stack. It does not; only the two docks import it.
- **C2:** says "replace its 5 peek and expanded-items uses". There are about 8.
- **C2:** also changes `queueWindow` to "2 of more than 3" and removes the `explained` logic in the same PR. That is more behaviour churn at once.
- **Both:** neither says anything about the codex gate. Both leave Feed's inline `ApprovalCard` (Feed.tsx:396) untouched, so the gate's card path should be unaffected, but QA should confirm it after the dock change.
