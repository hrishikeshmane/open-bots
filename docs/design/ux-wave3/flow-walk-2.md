# FLOW-WALK-2: the owner's second hour, after two rounds of fixes

Auditor `flowwalk2`, 2026-11-08 18:05 to 19:15, read-only. App: the integration tree `.claude/worktrees/ux-improvement` on :5180
(shared server :4773, launcher :4779), driven with `scripts/qa/browser.mjs` through the first walk's runner, copied to
`/tmp/openbots-ux/flowwalk2/run.sh` (it mints a pairing link inside the heavy slot). Viewports: 1440×900 fine pointer dark and
light, 1100×700 dark, 390×844 touch dark. Every verdict below was seen on the running app or read in an eval. Screenshots are in
`/tmp/openbots-ux/shots/flowwalk2/` (prefix `d`=dark, `l`=light, `p390`=phone, `k-`=keyboard). Step files and their JSON reports
(`*.json`, `*.out`) are in `/tmp/openbots-ux/flowwalk2/`.

**What moved under me.** Other workers ran adversarial QA at the same time. About 60 `adv-fable-*` Bots with broken `bot.json`
appeared, were repaired, then were deleted. Level Check's question was answered by someone else mid-walk. I re-took any shot that
these changed.

**Two limits of the harness.** The `click` step calls `element.click()`, so no pointer event fires and `data-modality` never turns
to `pointer`. Focus-ring verdicts after a click are therefore not proof. The shared server runs the fake agent from
`/Users/ihrishi/code/openbots` (the main checkout, pid 12582 and others), not from the integration tree. So a new Bot's intro still
shows the old fake-agent sentence. That is the environment, not the tree (see A17).

---

## Scorecard: the 44 first-round items

Totals: **FIXED 32 · PARTIAL 10 · NOT FIXED 2 · REGRESSED 0.**

| # | Item | Verdict | Evidence |
|---|---|---|---|
| B1 | Frame scrolls inside the window | FIXED | `/bots/openbot` `scrollHeight=900`, `scrollIntoView` on the first row leaves `scrollTop=0`, sidebar top 0. `d1440-openbot.png` |
| B2 | Delete flashes an error, lands on a picker | FIXED | At 250 ms the path is already `/bots/project-tracker-2` (next in roster order), toast "Deleted flowwalk2-1837" at 1.45 s, no error notice. `d1440-delete-250.png`, `d1440-delete-1450.png` |
| B3 | Manage devices is an endless list | FIXED | Two rows: "This device" and "Chrome on macOS · Browser · Online now · 707 sign-ins". `d1440-settings-computer.png` |
| A1 | Composer says queue/Stop while only waiting on you | PARTIAL | DMs fixed: Research Analyst with 3 intro questions shows "Message Research Analyst", a plain send arrow, no Stop (`d1440-research-typing.png`). Rooms not: Offsite crew shows a red Stop while it only waits on Level Check's question (`d1440-room.png`). "Steered" is gone |
| A2 | Two different Settings modals | FIXED | Bot, Room and app Settings share the 900×665 frame and section labels. Left over: Bot settings needs Save ⌘Enter, the other two autosave (N9). `d1440-botset-open.png`, `d1440-settings-general.png`, `d1440-room-settings.png` |
| A3 | A room looks like another app | PARTIAL | Fixed: centred pill with the face cluster, Share, no hairline, DM column 498-1234, Bot bubbles not full width, `@LevelCheck` as a face chip. Left: your bubble is white (dark) or black (light) in a room but Bot-coloured in a DM (N5). `d1440-room.png`, `l1440-room.png`, `d1440-room-panel.png` |
| A4 | Bot faces grey in ⌘K | FIXED | Colour faces in Bots and Messages groups. `d1440-palette-offsite.png` |
| A5 | Rooms missing from palette and keys | FIXED | "Offsite crew" is in the Bots group with ⌘5, and "offsite" finds it. `d1440-palette-offsite.png` |
| A6 | Search shows `<openbots-budget>` markup | FIXED | "You: Plan the kumquat tasting for the offsite." `d1440-palette-tasting.png`. A different raw-text leak remains in sidebar search (N2) |
| A7 | How do I rename a Bot? | FIXED | Panel ends in "Level Check settings ›", the hero face is a "Level Check's profile" button, the row menu says "Rename and edit…". `d1440-panel.png`, `d1440-row-menu.png` |
| A8 | Memory, Files and Chats: five doors | FIXED | Bot settings nav is Profile, Rules, Apps, Routines, Notifications and usage. Memory page lists "Memory" and "About you" with "Edit as text", no paths. Library rows have "View all". `d1440-memory-page.png`, `d1440-files-page.png`, `d1440-panel-tab2.png` |
| A9 | Decision cards: every surface its own | FIXED | Dock and in-chat cards put "Deny" (secondary pill) before "Allow once" (primary pill), both 32 px. "Click to confirm" on a fine pointer. No "can't tell what started this" line. No "Running …" spinner while waiting. `l1440-approval.png`, `d1440-dev-cases-2.png` |
| A10 | Dock, slash menu and composer don't line up | FIXED | Composer 499-1233, dock 498-1234, slash menu 498-1234 at 1440. `d1440-research.png`, `d1440-slash-menu.png` |
| A11 | "Denied" said three times | FIXED | "Worked for <1s · Declined a command" then "Denied. I did not send it.", no "⊗ Denied" row. `d1440-openbot.png` |
| A12 | Times and separators drift | FIXED | "Yesterday, 8:29 PM" and "Waiting since yesterday, 8:29 PM" now share one formatter. `ContextBoundary` lost its rules (`packages/bot-ui/src/chat/FeedRows.tsx:482`). Phone rows still show times and desktop rows don't, which reads as intended. `d1440-research.png` |
| A13 | Three account surfaces disagree | FIXED | `/account` redirects to `/settings#general`. Desktop menu and phone sheet both show Usage, Get OpenBots for mobile, Settings, "Disconnect this browser". Small drift left (P6). `d1440-account-menu.png`, `p390-account-sheet.png` |
| A14 | Keyboard: focus on open, hidden tab stops, Esc | PARTIAL | Fixed: ⌘2, ⌥↓, ⌃Tab and ⌘5 from the composer all land with focus in the new chat's composer. Message toolbar buttons are out of the Tab order. Esc closes a panel menu, then the panel, when focus is inside. Esc closes New Bot. Left: Esc on the palette drops focus to BODY (N3), and the composer's attach and dictate buttons draw a 2 px outline while everything else draws a ring (P11). `k1.out`, `k2.out`, `k-shtab8.png` |
| A15 | Connect apps feels empty | FIXED | Auto height 900×350, focus in the search field on open, "Atlassian" with a logo, Linear and Notion logos, "Add your own app". `d1440-connect-apps.png` |
| A16 | Not found and not connected: two faces, two verbs | PARTIAL | Fixed: `/nope/xyz` renders inside the shell, centred. One verb ("Connect a server") and one command on the unpaired and bad-link pages. Left: `/bots/nobody-here` still has a "Bot" header with a dead panel toggle and a different, higher layout (N12). `d1440-notfound.png`, `d1440-bot-notfound.png`, `d1440-unpaired.png`, `d1440-badlink.png` |
| A17 | Copy still pitches approval-first, jargon | PARTIAL | Fixed: one Sandbox row, labelled handoff limits, Versions on one line, "Instructions" and "Sidebar" in Bot settings, gallery says "Routines start paused. Add apps whenever you like.", time zone "Los Angeles". Left: Permissions shows "Default (Asks for important things)" on 4 of 5 rows, "Tool servers · Allowed: OpenBots tools, Apps", "Use your own ntfy server", the room budget in "thousands of tokens". The intro prompt is fixed in `packages/bot-kit/src/bots/intro.ts:229` and the fake script, but `packages/fake-agent/fixtures/intro.answer.json` and `intro.skip.json` still carry the old sentence, and the shared server runs the main checkout's fake agent, so every new Bot here still says "keep notes in MEMORY.md…". `d1440-settings-permissions.png`, `d1440-newbot-created.png` |
| A18 | Grok's copy shipped verbatim | FIXED | "Each Bot in a group reads every message, so group chats use more." `d1440-room-new.png`. "Library" stays (owner decision) |
| A19 | Sidebar sections invisible, order differs by device | FIXED | 13 px muted labels "Daily", "Projects", "Bots" on desktop and phone, the same sections in the same order. `d1440-levelcheck.png`, `p390-home.png` |
| A20 | Header menus duplicate and mislead | PARTIAL | Fixed: Export lives in Share only on desktop, and Copy link says "Link works on this computer." when there's no remote URL (`ChatHeader.tsx:237`). Left: chat titles are still raw, like `/script {"chunkMs":0,"steps":[…`, and a chat named "New chat" sits right above the "New chat" action (N8). `d1440-panel-chats-menu.png`, `p390-chats-sheet.png` |
| A21 | Find bar covers messages | FIXED | Docked 818-1234 under the header at the column's end, "1 of 14", Esc returns focus to the composer. `d1440-find.png` |
| A22 | Delete asks too much | FIXED | One sentence, red pill "Delete flowwalk2-1837", "What's removed ›" fold, no typing (routines were paused). `d1440-delete-dialog.png`, `d1440-delete-details.png` |
| A23 | New Bot flow seams | PARTIAL | Fixed: no tile "⋯", New Bot is a 704×665 route modal, Esc closes it back to the chat. Left: the "Created 2 routines" chip still sits above the Bot's hello (P9). `d1440-newbot.png`, `d1440-template-preview.png`, `d1440-newbot-created.png` |
| P1 | Close buttons in four styles | PARTIAL | Desktop is one 36 px round close everywhere (panel, Settings, Connect apps, New Bot, shortcuts, group chat, delete). The phone panel sheet still says "Done" while the phone account sheet uses the round ✕ (P2). `p390-panel.png`, `p390-account-sheet.png` |
| P2 | Three secondary button looks in Settings | FIXED | Add a computer, Add a phone, Sign out, Sign out others are all `bg-control` pills. `d1440-settings-computer.png` |
| P3 | Two Settings icons | FIXED | Palette, account menu and panel all use `lucide-settings2` (sliders). `x1.out` |
| P4 | Two menu densities, translucent menu | FIXED | Account, Share, chats and row menus are all 32 px rows at 14 px on opaque `rgb(31,31,31)`. `x1.out` |
| P5 | Time zone is a raw text field | FIXED | A select reading "Los Angeles". `d1440-settings-general.png` |
| P6 | Disclosure chevrons disagree | NOT FIXED | Settings folds (Sandbox, Tool servers, What gets pushed, Per Bot, ntfy, Limits) put the chevron first; panel rows, "Usage ›" and "What's removed ›" put it last. `d1440-settings-notifications.png` |
| P7 | Permission text wraps and drifts | PARTIAL | The panel select no longer wraps. The level still has three names: "Asks for important things" (Bot panel), "Asks first" (room panel), "Default (Asks for important things)" (Settings). `d1440-room-panel.png`, `d1440-settings-permissions.png` |
| P8 | Attachment chips lose the extension | FIXED | In code only, not exercised live: `packages/bot-ui/src/chat/FileName.tsx:2` cuts in the middle |
| P9 | ⌘D jumps the layout | NOT FIXED | Composer grows 46 → 80 px (empty) and 46 → 82 px (with text), and Esc leaves it at 80 px with focus on BODY. `k-dictate-empty.png`, `k-dictate.png` |
| P10 | Phone title sheet rows have no end padding | FIXED | Times end about 20 px from the edge. `p390-chats-sheet.png` |
| P11 | First open waits, then shows a picker | FIXED | 1.5 s after pairing the path is `/bots/openbot` with the chat drawn. `d1440-first-open-1500.png` |
| P12 | The light dock is amber | FIXED | Transparent fill, `rgb(228,228,231)` border, amber only on the icon. `l1440-approval.png` |
| P13 | The panel has two names | PARTIAL | Shortcut sheet says "Show or hide the Bot panel", the pill "show panel". `app/shell/PageHeader.tsx:29` still labels its toggle "Toggle details" |
| P14 | Shortcut footnote says it three times | FIXED | One line. `d1440-shortcuts.png` |
| P15 | New group chat inputs mislead | FIXED | Placeholder "Group chat name", names wrap to two lines under the faces. `d1440-room-new.png` |
| P16 | Room settings send you elsewhere | FIXED | Room settings › Usage holds the daily budget and Save. `d1440-room-settings-usage.png` |
| P17 | Plurals | FIXED | In code: `features/details/RoutineWeek.tsx:71` and `features/roster/actions.ts:83` pick singular forms |
| P18 | User bubble ink | FIXED | Level Check's DM bubble is `color(xyz-d65 0.294 0.175 0.164)` under white text: luminance 0.175, contrast 4.67:1 (computed from the eval). `d1440-openbot.png` |

---

## New findings, ranked

Each finding names the surface, what happened, what should happen, the fix with file:line, and a screenshot. Line numbers are
from the integration tree at 19:05.

### BLOCKS

**N1. A fresh pairing link pasted into the same tab does nothing.**
- **Surface.** `/pair` after a link that failed.
- **What happened.** I opened an expired link, then the new link from `npm run openbots -- pair` in the same tab. The page still says "Couldn't connect. That link is wrong, expired… Make a new one". The new link differs only after `#`, so the browser does a same-document navigation and the page never reads it. This is the exact path a person takes when a link expired. `d1440-bad-then-good.png`, `u3.out`.
- **Should.** The new link connects.
- **Fix.** `apps/bot-web/src/features/connection/PairRoute.tsx:84-89` reads `window.location.href` once behind `href.current`. Add a `hashchange` listener that, when the hash carries a new token, resets `href.current`, strips the secrets again and calls `attempt()`.

### ANNOYS

**N2. Search results print raw markdown, `\n` and HTML.**
- **Surface.** Sidebar search (⌘K Messages uses the same source).
- **What happened.** Searching "Lisbon" shows `You: …--- | --- |\n| Lisbon | 40 | $18,400 | Terrace…<details>\n<summary>How I priced it</summary>…`. `d1440-sidebar-search.png`, `u2.out`.
- **Should.** Plain words with the match highlighted, like "Lisbon · 40 · $18,400 · Terrace, free Nov 12 to 14".
- **Fix.** `packages/bot-kit/src/search/messages.ts:91`. Normalise every snippet before `snippetWindow` (line 148): turn literal `\n` into spaces, drop markdown table rules and pipes, strip tags, collapse whitespace.

**N3. Esc on the command palette loses your place.**
- **Surface.** ⌘K from the composer.
- **What happened.** After Esc, focus is BODY. The shortcut sheet, Settings, New Bot and find all return focus to the composer. `k2.out` ("palette-esc -> BODY[]").
- **Should.** Esc returns to the composer, and typing continues.
- **Fix.** `apps/bot-web/src/app/shell/CommandPalette.tsx:93`. Give `CommandDialog` a `finalFocus` that returns `composerField()`, or the element focused when it opened.

**N4. Rooms still offer Stop while they only wait on you.**
- **Surface.** Group chat composer.
- **What happened.** A red Stop sits in the composer while Level Check's question waits and a message is queued. DMs hide Stop in the same state. `d1440-room.png`.
- **Should.** The same rule as a DM. While the turn is held by a card, show the mic and no Stop.
- **Fix.** `apps/bot-web/src/features/chat/RoomChatPage.tsx:524` passes `running={working !== null}` and no `held`. Pass `held` the way `ChatView` does (`Composer.tsx:571` hides Stop only when `held !== true`).

**N5. "You" has two bubble looks.**
- **Surface.** DM against group chat.
- **What happened.** In a DM your bubble is the Bot's colour with white text. In a room it is white in dark mode and black in light mode. `d1440-openbot.png`, `d1440-room.png`, `l1440-room.png`.
- **Should.** One look for your own words everywhere. Owner decision: the Bot colour (a room could use the accent) or Grok-white in both.
- **Fix.** `apps/bot-web/src/features/chat/RoomMessages.tsx` renders FeedRows' `UserBubble` with the room's accent, or the DM switches to the neutral fill. Pick one.

**N6. The header pill means different things on desktop and phone.**
- **Surface.** Chat header.
- **What happened.** On desktop a press on the pill toggles the Bot panel, and the chats list moved into the panel hero's ⌄. On the phone the pill reads "Level Check ⌄" and opens the chats sheet, and the panel is a separate square button. `d1440-panel.png`, `p390-chat.png`, `p390-chats-sheet.png`.
- **Should.** One meaning. Grok opens the Bot's panel from its face and name on both.
- **Fix.** `apps/bot-web/src/features/chat/ChatHeader.tsx:383-405`. The phone pill opens the panel sheet, its ⌄ moves to the sheet's hero as on desktop, and the `DetailsToggle` at `:412` goes.

**N7. A broken `bot.json` dumps a schema error at you.**
- **Surface.** A Bot whose file was edited outside OpenBots (the adversarial `adv-fable-*` Bots).
- **What happened.** A monospace block reads `avatar.shape: Expected "bubble" | "antenna" | "kit" | … ; avatar.color: Expected a hex color like "#7c6cf2"`, under a left-aligned page header with a panel toggle and two rectangular buttons. In the sidebar the row was a blank grey circle saying "No messages yet", so nothing told me which Bots were broken. `d1440-advfable.png`.
- **Should.** One sentence ("This Bot's settings file has a mistake. Repair fixes it and keeps its chats and memory.") and one pill "Repair", with the raw issues under "Details ›". The sidebar row says "Needs repair".
- **Fix.** `apps/bot-web/src/features/chat/BotChatPage.tsx:60-80` (same copy at `features/bots/EditBotPage.tsx:206` and `features/details/useSelectedBot.tsx:27`). Row status lives in `features/roster/parts.tsx`.

**N8. Chats are named after raw first messages.**
- **Surface.** Panel hero ⌄ menu, phone chats sheet, panel Library.
- **What happened.** Rows read `/script {"chunkMs":0,"steps":[{"say":"#…` and "New chat", right above the "New chat" action. `d1440-panel-chats-menu.png`, `p390-chats-sheet.png`.
- **Should.** A slash command or JSON never becomes a title. A chat with no good title shows its time ("Chat, 1:20 PM").
- **Fix.** `packages/bot-kit/src/bots/chats.ts:299` `chatTitleFromMessage`. Skip `/`-commands and JSON, fall back to the first reply's first line, and never return "New chat".

**N9. Bot settings has a Save button. Its siblings autosave.**
- **Surface.** Bot settings against app Settings and Room settings, all in the same frame.
- **What happened.** Only Bot settings has a "Cancel / Save ⌘Enter" footer. Change the theme and it sticks; change a Bot's name and you must remember Save. `d1440-botset-open.png`, `d1440-settings-general.png`.
- **Should.** One save model in one frame. Autosave on blur, with the Unsaved guard kept only for the long Instructions fields if needed.
- **Fix.** `apps/bot-web/src/features/bots/BotSettingsPage.tsx` (the body behind `:66`) saves each field on blur through the same path as Save.

**N10. Bot settings says "Rules" twice and truncates its last tab.**
- **Surface.** Bot settings nav and Profile.
- **What happened.** The nav item "Rules" (shield icon, permissions) sits beside a "Rules" text field under Profile › Instructions. The nav reads "Notifications and u…" at 1440 and 1100. `d1440-botset-open.png`, `d1100-botset.png`.
- **Should.** Two different words, and every nav label whole.
- **Fix.** Rename the nav page "Permissions" or rename the field "How it works" (`features/bots/BotForm.tsx`). Shorten `features/details/register.tsx:90` "Notifications and usage" to "Alerts and usage".

**N11. Export and Import throw you out of the modal world.**
- **Surface.** Share › "Export Level Check…", New Bot › Import.
- **What happened.** Both open full pages with a left title, `level-check · v1.0.0`, a sha256 line, "0.8 KiB" and rectangular buttons. Every other Bot task (New Bot, Bot settings, delete) is a modal over the chat. `d1440-export.png`, `d1440-import.png`.
- **Should.** Route modals on the shared frame, pills, no hash line.
- **Fix.** Register `/bots/$slug/export` and `/bots/import` with `staticData.modal` like the Settings routes (`features/bots/register.tsx`), and render `ExportPage.tsx` and `ImportPage.tsx` inside `SettingsModalFrame`.

**N12. The two not-found pages still disagree (A16 rest).**
- **Surface.** `/nope/xyz` against `/bots/nobody-here`.
- **What happened.** The first has a "Page not found" title and line, centred at y≈450. The second has a "Bot" header with a panel toggle that does nothing, and a single line at y≈322 with a smaller "Go home". `d1440-notfound.png`, `d1440-bot-notfound.png`.
- **Should.** The same centred EmptyState, with no header.
- **Fix.** The missing-Bot branch in `apps/bot-web/src/features/chat/BotChatPage.tsx` renders `app/shell/NotFound.tsx`'s EmptyState with "There's no Bot called “nobody-here”." and drops its `PageHeader`.

**N13. Esc doesn't close the Bot panel from the chat.**
- **Surface.** Panel opened with ⌘⇧I, ⌘\ or the pill.
- **What happened.** Focus stays in the composer. Esc blurs the composer, and a second Esc does nothing. Only ⌘⇧I or the ✕ closes it. `k2.out` ("panel-esc-from-composer panel=true BODY[]").
- **Should.** With an empty composer or focus on the page, Esc closes the open panel.
- **Fix.** The panel's Esc handler in `apps/bot-web/src/app/shell/AppShell.tsx` also fires when the event target is BODY or an empty composer.

**N14. Group chat queue copy reads oddly.**
- **Surface.** The room's queued tray.
- **What happened.** "2 messages go after this one answers." `l1440-room.png`.
- **Should.** "2 messages wait for Level Check to answer."
- **Fix.** `apps/bot-web/src/features/chat/RoomChatPage.tsx:398` falls back to `"this one"`. Pass the waiting card's asker name, or say "Sends when the room is free."

**N15. The paused-room card and budget talk like a log.**
- **Surface.** Group chat feed and Room settings › Usage.
- **What happened.** "OpenBots couldn't read what this group chat spent. So it paused instead of guessing.", an amber "Level Check didn't answer.", repeated "The room is going again." rows, then a budget field labelled "Thousands of tokens a day" and "160k of 1M tokens today". The fake agent reports no usage, which likely triggers the card. The words are the problem either way. `l1440-room.png`, `d1440-room-settings-usage.png`.
- **Should.** "This group chat paused." with Resume, and a budget a person can pick (Light, Normal, Heavy).
- **Fix.** `apps/bot-web/src/features/chat/RoomChatPage.tsx:157` and `features/rooms/RoomSettingsPage.tsx:138-145`.

**N16. Dictation still jumps the composer, and Esc doesn't end it (P9).**
- **Surface.** ⌘D.
- **What happened.** 46 → 80 px empty, 46 → 82 px with text. Esc leaves it at 80 px and blurs the field. In headless there is no microphone, so the error state ("Could not start voice recording.") is what grew the box. `k-dictate-empty.png`, `k-dictate.png`.
- **Should.** The listening bar and its error replace the toolbar row in place, at the same height, and Esc stops listening.
- **Fix.** `apps/bot-web/src/features/chat/Composer.tsx`. The dictate status and error render in the footer row, not above the input, and Esc calls the dictation cancel.

### POLISH

- **P1. Chevrons first in Settings (P6 not fixed).** Fold puts the chevron before the label. `apps/bot-web/src/features/settings/rows.tsx:137` moves it after, as the panel does. `d1440-settings-notifications.png`.
- **P2. Two close styles on the phone.** The panel sheet says "Done" (`app/shell/AppShell.tsx:439`, `SheetDone`), while the account sheet has a round ✕. Use the round close on both. `p390-panel.png`, `p390-account-sheet.png`.
- **P3. One permission level, three names.** Room panel "Asks first" (`features/chat/Composer.tsx:95`), Bot panel "Asks for important things", Settings "Default (Asks for important things)" (`features/settings/PermissionsSettings.tsx:27`). One label, and per-Bot rows say "Same as default". `d1440-room-panel.png`, `d1440-settings-permissions.png`.
- **P4. Three header styles remain.** The centred chat pill, the Memory and Files pages' "‹ Level Check · Memory" with a panel toggle, and the left titles on Export, Import, invalid and missing Bots. `d1440-memory-page.png`, `d1440-export.png`.
- **P5. Rectangles among pills.** Memory "Edit as text" (outline rect), Export "Download / Copy JSON", invalid Bot "Repair in Edit / Delete…", room "Resume". Use the pill. `d1440-memory-page.png`, `l1440-room.png`.
- **P6. Account drift.** The phone sheet offers "Get OpenBots for mobile" on a phone, and shows "About OpenBots" where desktop shows "Support ›" (`features/account/AccountMenu.tsx`). Hide the mobile row on a phone, and give both the same rows. `p390-account-sheet.png`.
- **P7. Pinned page talks touch to a desktop.** "Long-press a Bot on the home screen to pin it." (`features/roster/PinnedPage.tsx:28`). On `(pointer:fine)` say "Pin a Bot from its ⋯ menu."
- **P8. The room sits under the "Bots" label.** `rooms-section` has no label, so "Offsite crew" reads as a Bot. Label it "Group chats" when sections are named. `d1440-room-panel.png`.
- **P9. "Created 2 routines" sits above the Bot's hello (A23 rest).** `packages/bot-kit/src/chat/events.ts:247` orders the batch event after the intro's first assistant message, or folds it into the routine offer row. `d1440-research.png`.
- **P10. Shift+Tab walks every "Worked for…" toggle.** Five stops above the fold before the header (`k1.out` shtab3..7). Give `worked-toggle` `tabIndex=-1` and reach it through the row's roving focus.
- **P11. Two focus rings remain (A14 rest).** Composer attach and dictate draw a 2 px solid outline, everything else a ring shadow (`k1.out`). `features/chat/Composer.tsx:283,999` already ask for the ring. The global `:focus-visible` outline wins on those buttons.
- **P12. Connect apps has a "Bot templates ↗" door.** `features/connectors/ConnectAppsPage.tsx:395`. It sends you to New Bot from inside Connect apps. Subtract it. `d1440-connect-apps.png`.
- **P13. "Toggle details".** `app/shell/PageHeader.tsx:29` aria-label. Make it "Show or hide the Bot panel".
- **P14. Copy residue.** "Tool servers · Allowed: OpenBots tools, Apps". "Use your own ntfy server". "Title only · Off: a short summary too, never message text or secrets." Export's "Memory · USER.md, MEMORY.md and memory/". Delete details' "The server's logs of its chat (1.9 KB), outside the folder". "Remove as primary". The fake-agent fixtures `packages/fake-agent/fixtures/intro.answer.json` and `intro.skip.json` still hold the old intro.
- **P15. The row menu has ten items.** Unpin, Remove as primary, Mark unread, Move to section, Tag…, Rename and edit…, Duplicate…, Export…, Hide, Delete…. Grok's is about five. Move Tag, Duplicate and Export into Bot settings. `d1440-row-menu.png`.
- **P16. A Bot-colour accent but blue switches.** Settings says "Accent: Bot color", yet its switches are blue. App-level switches could use the neutral foreground. `d1440-settings-general.png`.

---

## Owner decisions this walk surfaces

- One bubble look for "you" in DMs and rooms (N5): the Bot colour or Grok-white.
- What the header pill opens on both devices (N6): the panel, as desktop does now, or the chats list.
- Autosave for Bot settings (N9). Settings already autosaves.
- Whether Export and Import stay pages (N11).

## Not reached

Real attachments (P8 is checked in code only), a live "also waiting" dock, the sidebar resizer's keyboard ring (the code has
`focus-visible:after:bg-ring` at `app/shell/PaneResizer.tsx:69`, not seen live), the Copy link toast's real text (headless
Chrome denies the clipboard, so it showed "Couldn't copy the link"), and voice with a real microphone.
