# Fable decision: phone pin grid (2026-10-14, revisits round 3 item 1)

Reverse my round-3 item 1. That ruling was made against the mockup's three pins with one Bot waiting; `roster-phone-light.png` shows what it does at 11 pins (8 captions read "Approval/Working/Failed", zero identity). The caption is the only place the name lives on a pin tile, so it can never be replaced. Accept (a) and (b) with these specs.

**(a) Caption** (`RosterSection.tsx:340`):
- Line 1, always the name: 15px, `font-medium text-strong`, single line, `truncate`, `max-w-full`. Do not colour the name with the status tone: eight amber names is the same noise as eight amber "Approval"s, and `text-warning-foreground` on `text-strong` text fails the "name is identity, colour is state" rule.
- Line 2, status word: 13px, `font-medium`, `WORD_TONE[row.status]` (same as `:380`), rendered only when `row.statusWord` is non-null. Reserve the line always (`min-h-[1.5em]`) so idle tiles don't shift rows; the `aria-label` at `:325` already says "name, status", keep it.
- Badge stays the primary state carrier, unchanged tones (`parts.tsx:35-41`: amber needs-you, red error, green working). Drop the `bg-strong` unread badge on pins: in the screenshot the black dots on Priya/Fox/Jo/Konstantin read as "off" and compete with the three real states. Unread on a pin = bold name, no badge (the same rule the list rows use, `parts.tsx:45`).

**(b) Cap at 6** (`RosterSection.tsx:270-274`):
- Render `view.pinned.slice(0, 6)` at 390 wide (two rows of 3). When `view.pinned.length > 6`, the 6th cell becomes the More tile: avatar-sized (same `size={100}` cell, size it `min(100px, 100%)` to fix the 320 overflow in BREAK-UI row 7) rounded-2xl `bg-control`, a 2×2 cluster of the next four avatars at 36px inside, caption "+N" (N = pinned − 5) in `text-muted-foreground`. If any hidden pin is needs-you/error, the More tile carries that badge at the same position, so a waiting Bot in the overflow is still visible from the home.
- Tap More → `/bots/pinned` (reserve the segment in `RESERVED_SEGMENTS`), a plain list of all pins in pin order using `PhoneRow`. Don't invent a sheet; a route is back-button-friendly.
- Pins 7+ are NOT also placed at the top of the recency list. Doubling them makes the list a second pin grid and defeats the cap. `view.recent` stays unpinned-only as `view.ts:8` documents.
- Do the slice in bot-kit (`buildRosterView` option `phonePinLimit: 6`, exposing `pinnedShown` / `pinnedMore`), with a test, so RosterSection stays presentational.

**⌘1…9**: unchanged, `commands.tsx:30-41` indexes `view.pinned`, which stays uncapped. The cap is a phone layout concern; the shortcuts don't fire on phones anyway. Keep the cap out of `pinOrder`.

**Also noted**: Fox and Priya captions show tofu boxes (`roster-phone-light.png`, row 1): the worst-case names start with control/bidi characters; sanitise display names the way `updateBotState` already rejects them for sections and tags.
