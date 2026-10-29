# A-dock, candidate 1: keep one docked card, drop the deleted stack under it

## 1. Recommendation
Keep "a card that waits on you is docked above the composer" on every width. That is T3's phone app, and T3 web's question drawer still works this way. Rebuild DecisionDock and RoomDock on the primitives that survive at HEAD (`ComposerBanner.Attachment > ComposerBanner.Root`, which is T3 HEAD's own question drawer). Replace the 3px peek with a visible "Also waiting" line, and stop importing `ComposerBannerStack`, so both banner files stay plain `copy`.
Phase 2 (separate PR): move the queue out of the fixed tray into T3's dashed "unsent turn" bubbles at the end of the feed. Approvals do not move onto timeline rows.

## 2. What the user sees
**One card waiting (most chats): no visible change.** It is the same card in the same place: tinted, attached to the composer's top edge, with the composer still usable.
**Several waiting:** the card in front keeps its own "1 of 3" (bot-kit `dockPositionLabel`, dock.ts:103). The sliver behind it goes away. A one-line row sits directly above the card instead, in T3's ThreadNow line style (text-xs, muted, icon, title, then "·" and an inline action):
- `Also waiting: Edit notes/today.md · Show` (2 waiting)
- `Also waiting: A handoff and 1 more · Show` (3 or more)
- In a room the asker is named: `Also waiting: Ava, A question · Show`
- The label comes from `decisionLabel()` (dock.ts:74). "Show" brings that card to the front, and the settle guard applies as today (`DOCK_SETTLE_MS`).
- Screen readers: the region label stays (`2 decisions waiting on you`) and the live line stays (`Waiting on you: … (1 of 2)`). "Show" gets `aria-label="Show next decision: Edit notes/today.md"`.
- Desktop: no hover-expand. Nothing floats over the transcript, which is the exact defect #25401 removed. The pointer and touch paths are the same.
- 390px: the line is 20px, against today's 14px peek. It truncates with `min-w-0 truncate`, and "Show" stays visible with a 44px coarse-pointer hit area (copy ThreadNow's `pointer-coarse:` after-inset classes). The 230px room budget in `dockRoom` is unchanged. The measured `peek` (14px) becomes the line's height.
- Dark and light: only existing tokens (`text-muted-foreground`, `--chat-composer-attached-*`).
**Phase 2, queue:** queued messages leave the fixed `QueueTray` card above the composer. They show as dashed, unfilled bubbles after the last row of the feed, right-aligned like your sent messages: `Send now` (up-arrow glyph, only when it can send, #25846), `✕` (`aria-label="Remove queued message"`), past 3 `Show all 5 queued`, and SR text `Queued message 1 of 2, not sent`. A routine's fire keeps `Routine name · runs next, after the current reply`. The "Sent. It reads this after you answer." note stays in the dock. A sent message turns from dashed to solid in place.

## 3. Copy whole vs adapt vs write; files
**Copy (verbatim, `sync-ui update` at the next bump):** `src/chat/ComposerBanner.tsx`. After phase 1 nothing uses `Peek` or `placement`, so its #25401/#25329/#25335 changes land cleanly.
**Correction to research 04/03:** they call ComposerBanner.tsx "safe to COPY", but our *pinned* `ComposerBannerStack.tsx:155` renders `ComposerBanner.Peek` and `:339,:349` pass `placement`. HEAD's ComposerBanner deletes both (verified via `git diff 88d104a35f..HEAD`). Freezing only the stack and updating the banner would break the build too.
**Drop:** `src/chat/ComposerBannerStack.tsx` and its manifest entry (`sync-manifest.json:10-15`). Once the docks stop importing it, it has no consumer (grep: only DecisionDock.tsx:13 and RoomDock.tsx:11). Add HEAD's version again (`sync-ui add`) only if we ever want T3's composer notices (offline, usage limit).
**Adapt (pattern copied whole from T3 HEAD `ChatComposer.tsx:3141-3170`):** the dock frame is `<ComposerBanner.Attachment><ComposerBanner.Root density="comfortable" variant="warning">{card}</…>`, which is what our pinned stack rendered for the front item (`ComposerBannerStack.tsx:218-249, :337-341`), so the cards look the same.
**Write (bot-web):**
- `apps/bot-web/src/features/chat/DecisionDock.tsx`:
  - :13 drop the stack import.
  - :83-91 `useDecisionLabels` goes (it labels the peek and expanded-items DOM).
  - :125 `peek` becomes the measured also-line.
  - :178-253 render only `ordered[0]`. The rest feed the also-line. `ordered`, `arrival`, `useSettlingFront` and batches stay as they are.
  - :254-273 the click-capture on the peek goes. `setFront(next)` moves to "Show".
  - :263 the expanded-items CSS goes.
  - :285 the stack becomes the Attachment/Root frame.
- `RoomDock.tsx`: :11 and :49-86 render the front card only, with the also-line naming `decision.bot.name`. :93 goes and :95 stays (`data-composer-banner-surface=attached` still exists at HEAD). :99-104 and :109 go.
- New `apps/bot-web/src/features/chat/DockAlsoWaiting.tsx` (~40 lines): ThreadNow's `lineClassName` and line layout, hand-ported. ThreadNow.tsx itself imports `../../threadSync` and HEAD's `NoticeText`, so it is not a clean copy. Add it to the manifest as `adapted` (upstream `components/chat/ThreadNow.tsx`, note "line style only, for the dock's also-waiting line and phase 2's end-of-feed rows").
- `apps/bot-web/src/styles/index.css:30-38`: the reduced-motion rule loses its "copied stack slides" reason. Keep only the fade.
**Write (bot-kit):** `packages/bot-kit/src/chat/dock.ts`: pure `alsoWaitingLabel(rest: DockedRow[], nameOf?) => string` (uses `decisionLabel`, "and N more"), plus cases in `dock.test.ts`.
**bot-ui:** no change in phase 1. `PendingApproval.tsx`, `PendingUserInput.tsx` and `BatchApproval.tsx` keep their `position` "1 of N".
**Phase 2 (queue):**
- `QueueTray.tsx`: restyle each row as T3's dashed `QueuedTurn` (HEAD `QueuedRunsControl.tsx:392-441`: `rounded-2xl border border-dashed`, `max-w-[80%]`). The file's T3 imports (client-runtime, router, stores) rule out a copy, so it becomes an `adapted` manifest entry. Rename "Steer now" (:120) to "Send now".
- `Feed.tsx`: a new `tail?: ReactNode` prop rendered after the last row, inside `bottomInset`. The tail-shrink follow logic at :591 must treat a dashed bubble becoming the sent message as growth, not shrink.
- `ChatView.tsx:653-654`: QueueTray goes from `above` to `<Feed tail>`.
- `RoomChatPage.tsx:600-601`: `above={queue}` and `after={queue}` go, and RoomDock's `after` slot (RoomDock.tsx:37-38, :110-116) is deleted. That was a QA v0.5/v0.6 workaround for the queue covering the card's tucked edge.
**t3-adapter:** none. **sync-manifest.json:** drop the ComposerBannerStack entry. Add ThreadNow (phase 1) and QueuedRunsControl (phase 2) as `adapted`. Leave ComposerBanner as `copy`.

## 4. Pinned server?
Both phases work on the pin. They are pure client rendering over data we already have: `DockedRow`s from `splitDecisions`, and `ThreadChatView["queue"]` (`messages`, `canPromoteToSteer`). There is no adapter work and no new npm dependency (lucide, `InlineButton` and `Button` are in our copies). The order matters for sync safety: phase 1 lands *before* the next `t3-bump`. Then the bump's `sync-ui update` is a plain copy refresh, and `sync-ui check` stops reporting a copy that a whole UI depends on.

## 5. Tests
- **bot-kit (`dock.test.ts`):** `alsoWaitingLabel` covers 1 rest ("Edit notes/today.md"), 3 rest ("A handoff and 2 more"), the room name prefix, the batch title without "?", and never "thread" or "T3" in output.
- **bot-web render (vitest, as in RoomDock.render.test.tsx):**
  - Only the front card mounts.
  - "Show" brings the next card to the front, and its fieldset is `disabled` for `DOCK_SETTLE_MS`.
  - No element matches `[data-slot=composer-banner-peek]` or `[data-composer-banner-stack-expanded-items]`.
  - With N=1 there is no also-line.
  - Add the same set for DecisionDock (new `DecisionDock.render.test.tsx`).
- **Import guard:** extend the pattern in `features/voice/importGuard.test.ts` so that nothing in bot-web imports `@open-bots/bot-ui/chat/ComposerBannerStack`.
- **Sync drill (at bump time):** in a scratch worktree, `npm run sync-ui -- update`, then `npm run check -- --build --smoke`. Typecheck must pass with zero edits to the docks.
- **E2E:** `scripts/qa/dock-e2e.ts`:
  - :153, :375 and :419 click `[data-testid=dock-also-waiting] button` instead of the peek. `sr-labels` asserts the new aria-label.
  - Keep invariants I1-I6 at 1440x900 and 390x844, both themes. I6 adds that the also-line names every waiting decision without a hover.
  - `rooms-e2e.ts` covers two members asking at once.
  - `calm-shots.ts` retakes the dock shots, light and dark, with the keyboard up at 390.
- **Phase 2:**
  - Queue rows at 390: `Send now` hit area ≥44px.
  - A 5-message queue shows 2 plus "Show all 5 queued".
  - The feed follows when a message is queued while you are at the bottom.
  - A sent message has no double row.
  - Re-run `rooms-e2e` (the `after` slot is gone).

## 6. Effort and risks
- **Effort:** phase 1 is **S-M** (about a day: two docks, one small component, one pure fn, e2e selector updates). Phase 2 is **M** (Feed tail plus follow logic, QueueTray restyle, room queue).
- **Risks:**
  - Losing desktop hover-expand: a desktop user with 3 decisions now taps "Show" twice instead of seeing all three. This is acceptable because batches already merge same-kind asks (`groupDecisions`), and T3 removed hover-expand as broken.
  - The also-line adds ~6px over the peek at 390. `dockRoom` and the measured room absorb it, and I1 checks it.
  - The phase 2 feed tail interacts with the tail-shrink hold at Feed.tsx:591. Keep phase 2 in its own PR with its own QA so it can't hold up phase 1's sync-safety value.
  - `DOCK_FRONT_EVENT` card links (`lib/cards.ts:62-78`) keep working, because the front logic doesn't change.

## 7. Alternatives rejected
1. **Freeze the pinned stack as `adapted` (research 07 pick 4).** It is S, but it must freeze ComposerBanner.tsx too, or hand-carry `Peek`, because the pinned stack uses both (see §3). We would hand-merge every banner fix forever and keep the hidden-card sliver that T3 deleted as broken. It postpones the decision without making it.
2. **T3 HEAD's flat attached cards (all waiting cards visible, edge to edge).** HEAD's `ComposerBannerStackItem` needs `icon`/`title` and renders a one-line `NoticeCard`. Our cards are rich `content` (drafts, batches, handoffs, questions), so we would wrap around it anyway. At 390, two approvals plus the composer overflow the visual viewport and break I1. T3 uses the flat stack only for one-line send notices, never for approvals or questions.
3. **Approvals as timeline rows (#26255, `TimelinePendingApprovalRow`).** It can't be copied at the pin: it imports `fullAccessOverride` helpers from client-runtime. Drafts, handoffs, secrets and batches have no tool row to sit on. It reopens simplify-v04 §6 row 1 ("a decision is visible until it's answered"). T3 itself keeps a docked card on mobile, and on web it keeps questions in a docked drawer. Our feed can still render a live card inline (Feed.tsx:395-428 `ApprovalCard`/`QuestionCard`), so this stays a cheap experiment later if real use shows docked approvals feel detached on desktop.
4. **Hybrid: timeline rows on desktop, dock on phone.** Every card kind would need two homes, two settle-guard paths, two e2e matrices and two calm-shot sets. A Bot that a user moves between laptop and phone would put its pending card in a different place on each. One rule is calmer, and it matches T3's own rule for questions on both platforms.
