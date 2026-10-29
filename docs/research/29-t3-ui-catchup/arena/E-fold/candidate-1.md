# E: fold other agents' messages (T3 #23135, #22638, #26159), candidate 1

## 1. Recommendation
- Fold **only** the unledgered "another agent" user row (`feed.ts:1300-1305`) into T3's one-line `FoldedMessageHeader`, labelled **"Another agent"**. No Bot name, no avatar: the only proof of who sent it is `senderThreadId`, and the HLD forbids trusting that.
- Leave the ledger's peer bubbles, the room handoff chips and the routine chips as they are. They are already the calm version, and in a side chat the peer bubble is what the chat is about.
- Queue half (#26159): the same label in `QueueTray`, and no "Steer now". This works on the pinned server. Effort **S-M**.

**Correction to 01-timeline.md (#23135 row, rec 1).** "Rooms and handoffs make this common" doesn't hold in today's code:
- A ledgered handoff or answer renders as `PeerRow`/`PeerBubble` (`feed.ts:1187-1196`, `handoffChat.tsx:241`, `HandoffCard.tsx:352`).
- A room's Bot-to-Bot handoff is already one chip, "A → B" (`RoomChatPage.tsx:563-568`).
- Seat chats redirect to their room (`BotChatPage.tsx:130-135`).

"Sent by another agent" still shows in these cases, all untrusted and all printed at full length, often as raw envelope text:
- **(a)** A delivery while the ledger is loading or can't be read.
- **(b)** Home-chat deliveries from earlier builds, once the ledger forgets the record (30 days, `apps/openbots/src/control/handoffs.mjs:26`).
- **(c)** The owner's own T3 Code agents sending into a Bot's chat.
- **(d)** Stray or forged deliveries (`scripts/qa/handoffs-e2e.ts:784-797`, check 7).

Folding these is calmer. It is also safer: the text no longer reads like the owner's own words at full size.

## 2. What the user sees
**Desktop.**
- Right side, the same `bg-user-bubble` tint as T3, `max-w-[72%]`, one line: `[MessagesSquare] Another agent  Please draft the weekly update for…  [chevron]`.
- The label is muted and capped at half the row. The summary is the first non-empty line, truncated with an ellipsis.
- No hover toolbar while folded.
- Click: the bubble widens to its max width and the body opens under the header (scrolls past `max-h-96`, as T3 does). Only while open, the toolbar shows time · Copy · Quote. Never Edit, Send again or React, because the words aren't yours.
- The separate "Sent by another agent" line above the bubble goes away. The fold label carries the same provenance, so simplify-v04 §8 "keep authors" still holds.
- "Steered" stays above the bubble when it applies.

**390px phone.**
- `max-w-[82%]`. The header is a 44px tap target (`min-h-11`) in `text-base`, so no iOS zoom and nothing to mis-tap.
- Long-press opens the sheet with author **"Another agent"**. Today it says "You" (`MessageRows.tsx:210`, `:223`), a small bug this fixes in passing. The sheet offers Copy and Quote only.
- Dark and light both use existing tokens (`bg-user-bubble`, `text-muted-foreground`, `ring`). No new colours.

**Queue tray** (`QueueTray.tsx:105-117`):
- A queued agent message reads `[MessagesSquare] **Another agent** · <first line>`, the same layout as a routine's line.
- No "Steer now": it would push someone else's words into your run, the same reason the routine line has none.
- Cancel stays, with its 44px phone target.

**Copy strings.**
- Visible: "Another agent".
- Screen readers: the button's name is "Another agent: <summary>". The row's sheet and quote author is "Another agent".
- Nothing says T3 or thread, and there are no em dashes.

## 3. Copy whole vs adapt vs write; files (anchors verified)
**Copy (as an `adapted` entry).** New `packages/bot-ui/src/chat/FoldedMessageHeader.tsx` holds upstream `FoldedMessageHeader`, HEAD `apps/web/src/components/chat/TimelineUserMessageRow.tsx:244-271`, function body verbatim: `button`, `aria-expanded`, `data-scroll-anchor-ignore`, the classes, the chevron rotate.
- Only the `cn` import path changes.
- Phone sizing comes from the wrapper (`max-md:[&>button]:min-h-11 max-md:[&>button]:text-base`), so the copy is never edited.
- Manifest entry in `packages/bot-ui/sync-manifest.json`: `mode: "adapted"`, commit 29f33af7d7, note "FoldedMessageHeader only; the automation and agent rows, sender-thread lookup and find reveal are ours".
- It's an `adapted` entry because it is one export from a larger upstream file. Only lucide and `cn`, no new dependencies.

**Adapt.** `packages/bot-ui/src/chat/FeedRows.tsx:159-200` (`UserBubble`, OpenBots-owned, not in the manifest):
- New optional prop `fold?: { label: string; summary: string }`.
- When it's set, render the header plus the body. Hide the attribution line, and hide `aside` until opened.
- Keep `data-testid="user-message"`, so e2e check 7 still finds the bubble.
- The body stays **mounted** with `hidden` inside a `[data-folded]` wrapper that listens for `EXPAND_EVENT` (`bot-ui/src/chat/events.tsx:2`), the way `AssistantBody` does (`FeedRows.tsx:98-131`). Chat find then still matches folded text and opens it (`domFind.ts:92-94`). This replaces T3's `findRevealRef`.

**Write.**
- `packages/bot-kit/src/chat/feed.ts:110-111`: add `sender?: "agent" | "server"` to the `user` row. Set `"agent"` at `:1300-1302` (`createdBy === "agent" || senderThreadId`). Keep the `attribution` string for the tests and callers that read it (`Feed.tsx:58`, `MessageRows.tsx:204`).
- New pure helper `foldSummary(text)` in `bot-kit/src/chat/`: first non-empty line, with `stripBudgetLine`, `splitQuote` and `stripTagLike` (`handoffs/envelope.ts:38`) applied, so a raw envelope folds to its words, not `<handoff-…>`. Feed and queue share it.
- `apps/bot-web/src/features/chat/MessageRows.tsx:193-262`: pass `fold` when `row.sender === "agent"`, and set the author to "Another agent".
- `apps/bot-web/src/features/chat/QueueTray.tsx:105-120`: add an agent branch using `message.createdBy`/`senderThreadId` (already in `t3-adapter/src/types.ts:827-837`), and hide Steer now for it.

**Untouched.** t3-adapter (user items already carry `senderThreadId`, `chatView.ts:192`, `:651`), `HandoffCard.tsx`, `RoomChatPage.tsx`.

## 4. Pinned server?
It works on pin 88d104a35f with no bump and no adapter work.
- The pinned web has no `FoldedMessageHeader` (added after 10-18), but we copy from HEAD and it is pure UI.
- We don't use T3's `resolveUserMessagePresentation`. It isn't in the pin, and its agent rule is `createdBy` only, while ours also counts `senderThreadId`.

## 5. Tests
**bot-kit.**
- `synthetic.test.ts:465-470` and `feed.test.ts`:
  - `createdBy: "agent"` and `senderThreadId` both give `sender: "agent"`.
  - `creationSource: "server"` stays unfolded ("Sent by the server").
  - A ledger-named delivery stays `peer` (`handoffFeed.test.ts:80`).
  - The channel case is unchanged (`channelFeed.test.ts:87`).
- `foldSummary`: blank lead lines, budget line, quote, an envelope-only first line, RTL, 2k characters.

**bot-ui render (UserBubble with `fold`).**
- One line with `aria-expanded="false"`; the body is in the DOM, `hidden`, with `data-find-text`.
- Click and Enter/Space both toggle, and the focus ring shows.
- No `aside` while folded.
- `EXPAND_EVENT` opens it.

**bot-web.**
- `MessageRows.render.test.tsx:174` (`fromAgent`): the folded header, and sheet/quote author "Another agent".
- `Feed.render.test.tsx:142` still passes.
- New `QueueTray` render case: agent line, no Steer now.

**e2e/QA.**
- `handoffs-e2e.ts` check 7 must stay green: the hidden body is still in `textContent`, inside `user-message`.
- Add `calm-shots` frames at 390 and 1440 in light and dark: folded, open, keyboard focus, a long label truncating at half the row, and find for "Forged" opening the fold.
- At 390, also a manual tap check that the 44px header doesn't trigger long-press.

## 6. Effort and risks
**Effort S-M**: about 120 lines plus tests, one PR.

**Risks.**
- **(1) Quieter provenance cue.** Mitigated: the label is the first thing you read, and the icon differs from your own bubbles.
- **(2) Find on a `hidden` body.** `revealMatch` measures a zero rect before React opens the fold, then falls back to scrolling the row into view (`domFind.ts:96-98`). That is acceptable; `flushSync` in the listener is the fix if QA wants the exact line.
- **(3) Label width on the phone.** "Another agent" is about 100px against a ~150px half-row cap, so it fits. A longer "Sent by another agent" would truncate, which is why the label is the short form.
- **(4) Ledger loading.** The row now flips from a fold to a peer bubble once the ledger loads. That's less jarring than today's full raw envelope.

## 7. Alternatives rejected
1. **The sending Bot's name and avatar from `senderThreadId`** (the brief's question). Rejected. HLD T6 and §2 (`handoffs-rooms.md:165`, `:431`, `bot-kit/src/handoffs/record.ts:4`) say the UI never trusts `senderThreadId`, and any client can set it. That includes the forged message in e2e check 7, which would then show a real Bot's face. Named senders already exist where the ledger vouches: the peer bubble.
2. **Fold the peer bubbles too.** Rejected. A delivery's side chat exists for that message. Its consent line ("Allowed by you · 3:14 PM") and "Open X's chat" are safety and navigation the owner needs. Rooms already show handoffs as chips.
3. **Make it a centred chip like "Routine ran", or hide it.** Rejected. The Bot acted on these words, so hiding untrusted input is worse than showing it. e2e check 7 requires a bubble, and T3's right-side fold is the pattern the owner asked us to copy.
4. **Import T3's `resolveUserMessagePresentation` and `useQuietThreadShell` (sender thread title) through the adapter.** Rejected. It needs the bump, and its agent rule differs from ours. The sender's chat title is T3 project naming the owner never sees, and it would put "Room · Launch crew · Writer"-style titles into the UI.
