# Task A, candidate 2: waiting cards after T3 #25401 / #26255

## 1. Recommendation (3 lines)
Keep the decision dock at every width (it is what T3 itself still does on phones, and T3 web still docks questions at the composer), but show **one card, no peek**: our own small `DecisionSlot` on the copied `ComposerBanner` parts, with "1 of 3 · Next" in place of the sliver.
Move the **queue, "Paused after Stop" and the handoff wait to the end of the feed**, ported from T3's `ThreadNow` lines and dashed "Up next" bubbles, so the composer edge holds only what you must answer.
Once nothing imports the deleted stack API, `ComposerBanner.tsx` and `ComposerBannerStack.tsx` go back to being plain `copy` entries, so `sync-ui update` brings them in like any other copy.

## 2. What the user sees
**Desktop (Bot panel open or closed) and 390px phone, the same layout:**
- One decision card on the composer's top edge (look unchanged: `variant="warning"`, attached, same buttons). Nothing peeks behind it and there is no hover expansion.
- With several waiting, the card's header line ends with `1 of 3` (existing `dockPositionLabel`, `bot-kit/src/chat/dock.ts:103`) and an `InlineButton` **`Next`** (aria-label `Show the next decision`). It is a 44px hit area on touch (T3's `pointer-coarse:` inset from `ThreadNow.tsx`). Answering a card brings the next oldest forward, after the 400ms settle guard (unchanged).
- Kinds that have no header counter today (draft, secret, handoff-answer) keep the corner `1 of 3`, and it becomes the `Next` button.
- The region label and live text stay as they are: `3 decisions waiting on you`, `Waiting on you: Edit notes/today.md (1 of 3)`.
- Room chat: the same single card with the asker line (avatar + `Ada`), and `Next` for the next member's card.
- **End of the feed**, below the last message and above the composer gradient (on a phone that is the same place the tray sits now, but it now scrolls with the chat):
  - `Up next` (muted 12px label), then each queued message as your own right-aligned bubble with a **dashed** border, at full contrast: `Send now` (only when it can send, renamed from `Steer now` as in #25846) and an `X` (aria `Cancel queued message`). With more than 3 queued, it shows 2 plus `Show all 5 queued` / `Show fewer` (T3's rule).
  - While a card waits: `Up next · after you answer`. This replaces the dock note "Sent. It reads this after you answer." (ChatView.tsx:932) and the `explained` chip logic. `Send now` stays hidden (steerBlocked).
  - A routine's fire folds to one line: `Daily digest · runs next, after the current reply` (existing copy).
  - One-line "now" rows (icon · title · dim detail · inline action): `Paused after Stop · 2 queued` + `Resume queue`, and `Waiting for Ada's handoff to start. Yours goes right after.` / `Waiting for Ada's answer to come in. Yours goes right after.` (existing QueueTray.tsx:63,69 copy).
- Above the composer, outside the dock, nothing changes: cards for send-affecting notices (offline, model blocked, archived) and the edit-grant chip, as in T3's new stack.
- No "T3" and no "thread" anywhere. No em dashes.

## 3. Copy whole vs adapt vs write; files touched
Anchors verified in this worktree.
**Write (ours, no manifest entry):**
- `packages/bot-ui/src/chat/DecisionSlot.tsx` (~60 lines). It renders `<ComposerBanner.Attachment data-composer-banner-drawer><ComposerBanner.Root density="comfortable" variant="warning">{front}</ComposerBanner.Root></ComposerBanner.Attachment>`. It keeps the pinned stack's swap motion as an opacity/`starting:` fade, uses `motion-reduce:transition-none`, and emits `onNext`. It uses only parts that exist at both the pin and HEAD: `Attachment`, `Root`, `Scroll` (HEAD `ComposerBanner.tsx:65,237,295-312`). `Peek` and `placement` are the parts HEAD deleted, and it uses neither.
**Adapt (new `adapted` entries in `packages/bot-ui/sync-manifest.json`):**
- `components/chat/ThreadNow.tsx` goes to `src/chat/FeedNow.tsx`. We drop `ThreadSyncLine`, because `threadSync.ts` imports client-runtime. We keep `ThreadNowLine` and its classes verbatim, and `NoticeText` comes from the updated stack copy.
- `components/chat/QueuedRunsControl.tsx` goes to `src/chat/UpNext.tsx`. We keep only the dashed queued-turn look (`border-dashed`, `max-w-[80%] rounded-2xl`, HEAD :441) and the "Show all N queued" window. It needs a hand port because it imports `@t3tools/client-runtime` and the app store (HEAD :1-37).
**Copy (sync-ui update, after the migration below):**
- `src/chat/ComposerBanner.tsx` and `src/chat/ComposerBannerStack.tsx` (manifest :5-15). They stay `copy` and move to HEAD.
- With them come #25329 (dark band), the corner fix and the new flat stack with `NoticeText`, which `FeedNow` reuses.
- `PendingApproval.tsx`, `PendingUserInput.tsx` and `BatchApproval.tsx` use only `Row/Icon/Content/Actions/Scroll/Body/ToggleIcon`, and all of those survive.
**bot-web:**
- `DecisionDock.tsx`:
  - Delete the stack import (:13), `useDecisionLabels` (:84-91), the peek click-capture (:254-273), the `[data-composer-banner-stack-expanded-items]` classes (:263) and the `note` prop (:102-105, :280-284).
  - Render `<DecisionSlot>` with `ordered[0]` and `onNext={() => setFront(next)}` (`next` exists, :257).
  - Remove `peek` from the room measure (:125).
  - `DOCK_FRONT_EVENT`, settle guard, batches and live region stay.
- `RoomDock.tsx`: the same change (:11, :49, :87-104, :109). `after` (:38, :112-116) goes away.
- `QueueTray.tsx`: becomes a thin wrapper that composes `UpNext` and `FeedNow` with the existing props (`steerBlocked`, `waitingFor`, `routineTitles`, `held`). `queueWindow.ts` changes to show 2 of more than 3.
- `ChatView.tsx`: move `<QueueTray>` out of `above` (:654) into a new `Feed` `tail` prop (Feed `<Feed` call at :882). Drop the dock note and `sentWhileWaiting` text (:589-590, :932).
- `Feed.tsx`: add `tail?: ReactNode` after the last row. Include the tail's height in the follow effect, next to `bottomInset` (:757-760), so a queued message keeps the chat pinned to the bottom.
- `RoomChatPage.tsx`: `RoomQueue` (:497) moves from `RoomDock after=` (:601) to the room feed's tail.
**Manifest housekeeping:** `PendingApproval.tsx`'s entry points at `ComposerPendingApprovalPanel.tsx` (manifest :50), which HEAD deleted (#26255), so `check` prints REMOVED. Re-point it to `components/chat/TimelinePendingApprovalRow.tsx`, with this note: docked presentation kept, like T3 mobile `PendingApprovalCard`.
**No changes:** bot-kit beyond one pure helper (below). t3-adapter: none.

**Keeping sync-ui safe (the rule this sets):**
- Our components may use a copied file's *parts*. They never use its *layout policy* (stacking, peeking, priority).
- Policy lives in files we wrote or in `adapted` entries.
- Order of operations: (1) migrate both docks at the pin; (2) `npm run sync-ui -- update ComposerBanner.tsx ComposerBannerStack.tsx`; (3) `npm run check -- --build --smoke`. Its typecheck fails on any removed export, which is the guard. (4) Add FeedNow and UpNext.
- If a sync must happen before step 1, as a stopgap flip BOTH banner entries to `adapted` at the pin. It has to be both, because the pinned stack imports `ComposerBanner.Peek`, which HEAD's `ComposerBanner.tsx` no longer has.

## 4. Pinned server or bump?
- Everything works on the PINNED server. The queue view already has `messages`, `held` and `canPromoteToSteer` (`ThreadChatView["queue"]`), and rooms use `room.queued`.
- No adapter work.
- Not taken because they need a bump: #26159 sender folding (client-runtime `threadWorkflows`) and #26255's `fullAccessOverride`.
- #21503 (send declines and redirects) is a separate, compatible change. With this proposal its placeholder would replace `Up next · after you answer`.

## 5. Tests
- **bot-kit** (`src/chat/queue.ts` + test):
  - Pure `upNextView({ messages, held, blocking, waitingFor })` returns the label (`Up next` / `Up next · after you answer`), the now-lines and `sendNow` per row. Cases: a routine never gets Send now; held shows Resume.
  - `queueWindow`: 3 shows 3; 5 shows 2 + `Show all 5 queued`.
- **bot-ui** render tests:
  - `DecisionSlot` renders exactly one card, no `[data-slot=composer-banner-peek]`; `Next` is absent when there is one card and fires `onNext`.
  - `FeedNow` line: `role="alert"` only with `announce`.
  - `UpNext` uses a dashed border and the `X` label.
- **bot-web:** update `RoomDock.render.test.tsx` (peek selector), `Feed.render.test.tsx` (tail sits after the last row and follows to the bottom) and `useChat.test.tsx` if it uses the note.
- **e2e/QA:**
  - `scripts/qa/dock-e2e.ts`: replace its 5 peek and expanded-items uses with `Next`, and change SHOULD 6 to expect `Up next · after you answer`.
  - `rooms-e2e.ts` and `handoffs-e2e.ts`: change the queue selectors to the feed tail.
  - `calm-shots.ts` at 390x844 and 1280x800, dark and light: 1 card; 3 cards then Next; a card + 2 queued with the keyboard open (visual viewport); paused queue; handoff wait; a room with 2 members' cards; reduced motion.
  - `npm run sync-ui -- check` shows 0 hand-edited and the banner files at HEAD.

## 6. Effort and risks
**M overall:** S-M for DecisionSlot, both docks and the sync; M for the feed tail and Up next.
Risks:
- (a) Feed follow: the tail grows without a new row key, so the follow effect must watch it, or new queued bubbles land off screen.
- (b) Discoverability: hover-expand on desktop is gone. `1 of 3 · Next` plus the live region cover it, and T3 found the peek hid cards anyway.
- (c) The queue now scrolls away when you read back. That is acceptable: the scroll-to-end pill can say `2 queued` later (T3 #25401 does this).
- (d) QA selectors churn in 4 scripts.
- (e) The room page loses `after`, so its tucked-edge CSS hacks (RoomDock.tsx:92-96) go away. That is a simplification, but a phone pass must confirm the card's foot meets the composer.

## 7. Alternatives considered and rejected
1. **Freeze the pinned stack as `adapted` (both files) and stop there.**
   - Cost: S, zero UX change.
   - Rejected as an end state. We would own forever a pattern T3 deleted as broken (one card shows, the rest hide behind a 3px sliver).
   - Peek lives in `ComposerBanner.tsx`, so freezing also freezes every future fix to the banner parts our approval, question and batch cards use.
   - Kept only as the emergency stopgap in §3.
2. **Adopt T3's flat attached cards for decisions** (every waiting card shown, edge to edge, the HEAD stack).
   - Three approvals at 390px take most of the screen above the keyboard.
   - T3 itself only puts send-affecting notices in that stack, not decisions.
   - It breaks "one thing asks you at a time".
3. **Approvals onto their timeline row (#26255) at all widths.**
   - On a phone the card scrolls away while the Bot waits. Simplify-v04 change 5 fixed exactly that, and T3's own phone app keeps a docked card.
   - `TimelinePendingApprovalRow` cannot be copied at the pin (client-runtime `fullAccessOverride`).
   - Our batches, draft review gate and settle guard would need a second home.
4. **Hybrid: timeline rows on desktop, dock on phone.**
   - Two presentations of every card kind means two QA matrices.
   - A card would jump between dock and feed when the window crosses the breakpoint mid-answer (tablet rotation).
   - The calm, one-layout rule wins.
