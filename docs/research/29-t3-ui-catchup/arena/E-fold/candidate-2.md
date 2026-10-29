# E. Fold messages from other agents into one line (T3 #23135, #22638, #26159)

## 1. Recommendation
Fold both kinds of "not you, not this Bot" message to one tappable line, using T3's `FoldedMessageHeader` (adapted: a Bot face instead of the lucide icon, 44px tall on phones): the ledger's **peer bubble** (handoffs and answers, where the sender is known) and the rarer fallback **"Sent by another agent"** bubble (sender unknown, so no name).
Leave rooms alone: the room view already draws members from the room log, and seat chats redirect to it. Add the queue half of #26159 as a small guard: no "Steer now" on another agent's queued message.
Pinned server, no adapter work, no new deps. Effort **M**.

**What I found that changes the research's framing (01-timeline.md pick 1):** in OpenBots the noisy case is the peer bubble, not "Sent by another agent". Bots can't send to each other (HLD T12: `t3_thread_send` and the like are denied). Handoffs render as `kind: "peer"` from the ledger (`feed.ts:1186-1197`). Room deliveries go into seat chats, and `BotChatPage.tsx:130-135` redirects those to `/rooms/$slug`. The full `attribution` bubble (`feed.ts:1300-1304`) shows up only when a launcher-sent delivery isn't named by the ledger (the ledger is unreadable or pruned, or the message predates it). Then the owner sees the raw `<handoff-a3f9c21e …>` envelope as a long right-side bubble, which is the worst row in the chat. HLD invariant I6 ("provenance only from the ledger or room log, never `senderThreadId`") also rules out T3's "sender thread title" in that case. We name the sender only when the ledger names it.

## 2. What the user sees
**Peer message (receiver's chat after a handoff, or the sender's chat after the answer), folded:**
`[face 18px] Research Analyst   Draft an email to Ana with the offsite plan…   ⌄`
- The row sits on the left, inside the peer bubble's own shape and colours (`border-border-soft bg-surface`, `rounded-[6px_18px_18px_18px]`). On desktop the 28px face stays in the gutter and the 18px inline face is dropped, as `PeerBubble` lays out today.
- The name is capped at half the row and truncates with "…". Its `title` holds the full name. The first line of the task (or of the answer) gets the rest. The chevron turns 180° when open (150 ms, none under reduced motion).
- The time and the label "handed this over" or "answered your handoff" are hidden while folded. Calm-ui §1.4 already drops time from rooms, and the face, the name and the left side still say "not you".
- **A rule's consent never folds** (simplify-v04 §6 #7, "never inside a fold"). If a rule allowed the handoff, "Allowed by your rule (Research Analyst → Inbox Concierge) · 3:14 PM" stays visible under the folded line. An owner-tap consent ("Allowed by you · 3:14 PM") goes inside the fold.
- **Open:** today's bubble exactly: header (name, "handed this over", time), task, context (still clamped with "Show all"), files, then the consent line and "Open Research Analyst's chat".

**Fallback (the ledger doesn't name the message), folded, right side:**
`[MessagesSquare] Another agent   Your owner allowed it to be delivered; your owner…   ⌄`
- The row uses the right-side bubble colour (`bg-user-bubble`) but with muted text. The caption "Sent by another agent" above it goes away because the folded line says it. Screen readers hear "Sent by another agent" (below).
- Open: the full text with the existing Show more clamp (`clampMessage`). Below it, the desktop hover toolbar (Copy, Quote, Copy link; no Send again or Edit, as today) shows only while open. It has no "Open chat" link: we can't trust `senderThreadId` (I6).
- The summary is the first non-empty line that isn't only a tag, so the `<handoff-… from=…>` line is never shown as the summary. Files only: "Sent a file" / "Sent 2 files".

**Queue tray (#26159 half):** another agent's queued message reads `[MessagesSquare] Another agent · runs next, after the current reply`, matching the routine line at `QueueTray.tsx:105-112`. It has Cancel and no "Steer now", since steering would push someone else's prompt into the run. This only shows in the moment between a worker's reserve and its cancel (HLD §2 step 2), so it's a guard, not a feature.

**Phone at 390px:** the folded line is `min-h-11` (44px; T3's `py-2 text-sm` is about 36px). Tap anywhere on it to toggle. Long-press does nothing while folded. Once open, the existing long-press sheet (Copy, Quote, link) works on the body. The name cap (about 170px) still leaves about 150px of summary. In dark and light the line uses the existing tokens (`text-muted-foreground`, `bg-surface`, `bg-user-bubble`), so there are no new colours.

**Keyboard and a11y:** the line is a native `<button type="button">` (Enter and Space work) with `aria-expanded` and `aria-controls={bodyId}`, which T3 lacks and we use everywhere (`FeedRows.tsx:205-207`). It has a `focus-visible:outline-ring` ring. Its accessible name starts with an `sr-only` "Sent by another agent:" or "Research Analyst handed this over:" before the summary. Focus stays on the button after toggling. The open footer (Open chat, toolbar) follows in tab order.

**Find:** the body stays **mounted** with `hidden` while folded and carries `data-folded`. `domFind.ts:94` already sends `EXPAND_EVENT` (`bot-ui/chat/events.tsx:2`) to the nearest `[data-folded]`, and the fold listens for it, as `AssistantBody` does (`FeedRows.tsx:112-116`). The listener uses `flushSync`, so the range has a box before `revealMatch` measures it. Without that it falls back to centring the row (`domFind.ts:97-99`). Keeping the body mounted also keeps `scripts/qa/handoffs-e2e.ts:360`, which reads `peer-text` textContent, green.

## 3. Copy whole, adapt, write; files touched (anchors verified)
- **Adapt (new file)** `packages/bot-ui/src/chat/FoldedMessageHeader.tsx` from upstream `components/chat/TimelineUserMessageRow.tsx` (`FoldedMessageHeader`, HEAD:244-271, landed in f054d1b801). We keep its markup and classes verbatim (`max-w-1/2 shrink-0 truncate` label, `min-w-0 flex-1 truncate` summary, `ChevronDownIcon` rotate, `data-scroll-anchor-ignore`). Changes: `icon: LucideIcon` becomes `leading: ReactNode` (so a `BotAvatar` fits), plus `controls` (aria-controls), `srPrefix`, `max-md:min-h-11` and `motion-reduce:transition-none`. It can't be a verbatim copy because the component lives inside a 700-line file full of T3 deps.
- **sync-manifest.json**: one `adapted` entry: upstream `components/chat/TimelineUserMessageRow.tsx`, local `src/chat/FoldedMessageHeader.tsx`, commit `f054d1b801…`, note "FoldedMessageHeader only; icon slot is a ReactNode for the Bot's face; aria-controls, sr prefix, 44px on phones". There is precedent for a non-pin commit: `lib/utils.ts` at 7b6d907 (`sync-manifest.json:431-435`).
- **Write, bot-kit** `packages/bot-kit/src/chat/feed.ts`:
  - The user row (`:102-125`) gains `readonly sender: "agent" | "server" | null`, set at `:1300-1304` from the same test the attribution string uses. The UI branches on that field, never on the string.
  - New pure helper `foldSummary(text, fileCount)` in `chat/`, exported, used by both rows.
  - Peer rows need no change: `from` and `fromName` are already there (`:218-227`), and the face comes from `context.identityOf` (`handoffChat.tsx:244`).
  - `"server"` stays unfolded, the T3 way ("Sent by T3 Code" is a caption, not a fold).
- **Write, bot-ui** `HandoffCard.tsx` `PeerBubble` (`:352-412`):
  - New `folded` mode: the header row (`:375-386`) and bubble (`:387`) become the fold line plus a hidden body.
  - The consent line (`:405-410`) splits: the rule's consent always shows, the owner's goes inside the fold.
  - `FeedRows.tsx` `UserBubble` (`:159-215`) gains a `fold?: { label, leading, summary }` prop. It renders the header and hides the body. The attribution caption (`:184-186`) is skipped when folded.
- **Write, bot-web**:
  - `MessageRows.tsx` `UserMessage` (`:192-263`) passes `fold` when `row.sender === "agent"`. The `aside` toolbar (`:216-230`) and `holdProps` (`:234`) apply only while open.
  - `handoffChat.tsx` `PeerRow` (`:241-278`) passes the rule/owner split (the rule test is already at `:263`).
  - `QueueTray.tsx:114-121` gets the agent line and hides "Steer now". The data is already in `ChatQueuedMessage` (`t3-adapter/src/types.ts:833-836`, filled at `chatView.ts:649-651`).
  - `dev/chatCases.ts` gets a case.
- **t3-adapter:** none.

## 4. Pinned server?
**Works on the pin.** `createdBy`, `creationSource` and `senderThreadId` are already in the adapter's view (`types.ts:651-655`, `chatView.ts:192`, `olderMessages.ts:23`) and are used by `feed.ts` today. The upstream component is lucide plus `cn` only. #23135's other server-side part (T3's `useQuietThreadShell` for the sender title) is exactly the part we drop on purpose (I6).

## 5. Tests
- **bot-kit** `feed.test.ts`:
  - `sender` is `"agent"` for `createdBy: "agent"` or `senderThreadId`, `"server"` for a server message without one, and `null` for the owner and for channel rows (`channelFeed.test.ts`). The existing `/compact` case at `:1025` keeps `sender: "agent"`.
  - A ledger-named delivery is still `kind: "peer"` (`handoffFeed.test.ts`).
  - `foldSummary`: first non-empty line, trimmed; skips tag-only lines (the HLD §2.5 envelope gives "A handoff from Research Analyst…" without the `<handoff-…>` line); handles CRLF; files-only gives "Sent a file" or "Sent 2 files".
- **bot-ui** `FoldedMessageHeader.test.tsx` (next to `MessageActions.test.tsx`):
  - `aria-expanded` toggles on click, Enter and Space.
  - `aria-controls` points at the body.
  - The sr prefix is in the accessible name.
  - The label carries `max-w-1/2` and the button `max-md:min-h-11`.
- **bot-web** render tests:
  - `MessageRows.render.test.tsx:174` (fromAgent): folded by default, no toolbar or hold until opened, the body is in the DOM but hidden, Send again and Edit never appear.
  - `handoffChat.render.test.tsx`: the peer is folded, the rule consent is visible while folded, the owner consent and "Open … chat" appear only when open.
  - `Feed.render.test.tsx:142`: a sending agent row still renders.
  - `useChatFind.test.tsx`: a match inside a folded peer opens it and becomes active.
  - Queue: an agent item has no `Steer now`; a routine item is unchanged.
- **e2e/QA:**
  - `scripts/qa/handoffs-e2e.ts` keeps passing (textContent of hidden `peer-text`). Add a tap on `[data-testid=peer-fold]` and assert `aria-expanded="true"`, plus a rule-consent-visible-while-folded check.
  - `calm-shots.ts`: 390x844 and 1280 shots in light and dark of a receiver chat (two folded handoffs, one open), an answer in A's chat, and the fallback bubble with the envelope (make it by hiding the ledger).
  - Phone checks: 44px hit box, no horizontal overflow with a 60-character Bot name, VoiceOver reads "Research Analyst handed this over: Draft…, collapsed".

## 6. Effort and risks
**M** (about 1 to 1.5 days): bot-kit field and helper (S), header adapt (S), PeerBubble split and UserBubble fold (M), tests and shots (S-M). The fallback plus the queue guard alone would be **S**.
- *An answer the owner wants to read is folded.* A's own reply usually follows and uses it, and one tap opens it. T3 folds answers too. If QA finds people miss answers, the cheapest change is "the newest peer message stays open" (as `ReplyMessage`'s `collapsible` does), not dropping the fold.
- *Simplify-v04 rows #8 and the provenance table list "handed this over" as kept.* The label survives in the open state and in the accessible name, and the face, the name and the left side stay visible. Record this in PLAN.md as a decision (owner taste: progressive disclosure).
- *Find on a hidden body* depends on `flushSync` in the expand listener. Without it, the fallback centres the row, so it still works.
- *Upstream `max-h-96 overflow-auto` on the open body* is a scroll trap on phones. Dropped: our clamps ("Show more", "Show all") already bound the height.

## 7. Alternatives rejected
1. **Fold only the "Sent by another agent" bubble, as research pick 1 literally says.** It's rare in OpenBots (only when the ledger is unreadable or stale), so it changes almost nothing users see. The peer bubble is where the length is: answers run up to 4,000 characters (`PeerRow`'s truncation note).
2. **Name the fallback's sender from `senderThreadId` (T3's thread title, or a Bot looked up by home thread).** This breaks HLD I6 and T6: a server-made message would decide who spoke. It would also show a T3 thread title, and copy must never say "thread". "Another agent" is honest.
3. **Copy `TimelineUserMessageRow.tsx` whole and wrap it.** It pulls in `@t3tools/contracts`, client-runtime queries, context chips and T3's Tooltip, and AGENTS.md forbids importing apps/web. Only the 28-line header is portable.
4. **Fold the room view's member replies too.** In a room those replies are the conversation, not a side message. Folding them would turn the room into a list of one-liners. Rooms keep face and name per calm-ui §1.4.
5. **Animate the fold's height (bot-ui `AnimatedHeight`).** T3 doesn't animate it, and it would need the body unmounted or measured, which fights find. Only the chevron rotates.
