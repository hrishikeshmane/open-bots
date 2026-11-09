# FLOW-WALK: the owner's hour in OpenBots, every friction found

Auditor `flowwalk`, 2026-11-08, read-only. App: integration tree `.claude/worktrees/ux-improvement` web on :5180
(shared server :4773, launcher :4779), driven with `scripts/qa/browser.mjs --fine-pointer` (dark + light 1440×900,
dark 1100×700, phone 390×844 touch). Every claim below was seen on the running app. A screenshot or an eval
backs each one. Screenshots: `/tmp/openbots-ux/shots/flowwalk/` (prefix `d`=dark, `l`=light, `p390`=phone,
`k-`=keyboard). Step files and the runner: `/tmp/openbots-ux/flowwalk/` (`run.sh <steps.json> [flags]` mints a
pairing link inside the heavy slot and substitutes `LINK`).

**The tree moved while I walked.** Coordinator merges landed through HMR. Around 14:30 the sidebar's section gaps went to 0
and rows became 54px. Around 14:50 the desktop panel lost its gear and the header pill lost its ⌄ chats
menu. I re-measured the items that changed and say so where it matters. Line numbers are as read at 15:00 and may drift.

Severity: **blocks** (the frame breaks, or a person loses trust or the task), **annoys** (works, but costs time or is
confusing), **polish** (looks unfinished next to Grok). Items are grouped by root cause.

---

## BLOCKS

### B1. The whole app frame scrolls inside the window (any chat with a "Started fresh" line)
- **What happened.** On `/bots/openbot` the document is 3927px tall in a 900px window (`documentElement.scrollHeight`). Any
  `scrollIntoView` on a row near the bottom shifts the entire shell up. Callers include find (`find/domFind.ts:98`,
  `useChatFind.ts:52`), jump-to-card (`lib/cards.ts:53,57,109`) and settings reveal. Measured: `rootScrollTop=311`, `app-shell top=-311`.
  The sidebar's top is cut off and a black band of about 310px opens at the bottom. Level Check, which has no "Started fresh" line,
  stays at 900. Shot: `d1440-bug-doc-scroll.png`.
- **Root cause.** `ContextBoundary`'s screen-reader note (`packages/bot-ui/src/chat/FeedRows.tsx:462`, `sr-only` = absolute)
  takes its containing block from Feed's `relative` wrapper *outside* the scroller (`apps/bot-web/src/features/chat/Feed.tsx:916`).
  The scroller itself (`Feed.tsx:921`) is static, so the span is not clipped. It sits at its static position of 3926px and
  extends the root. `html, body` have `height:100%` with `overflow: visible` (`packages/bot-ui/src/styles/theme.css:727-733`).
- **Should.** The frame never moves. Only inner scrollers scroll.
- **Fix.** `Feed.tsx:921` adds `relative` to the `chat-feed` className, so absolutely positioned descendants clip to the scroller.
  `theme.css:727` adds `overflow: hidden` to `html, body`. The app is a fixed frame, and the phone layout already uses inner
  scrollers. Both are needed: the second covers the next stray `sr-only`.

### B2. Deleting a Bot flashes an error, then dumps you on a picker
- **What happened.** I confirmed delete on `flowwalk-walk`. For about 1.5s the Bot settings modal read **"This Bot's bot.json can't be read.
  It may have been deleted, or it lives on another server."** It then landed on "Pick a Bot to chat with" with no success toast.
  Shots: `d1440-delete-flowwalk-after.png`, `d1440-delete-flowwalk-done.png`. The Bot was removed (roster eval).
- **Root cause.** `features/bots/EditBotPage.tsx:625-638` awaits `deleteBot`. Meanwhile the directory refresh drops the record, and
  `EditBotPage.tsx:104`'s Notice renders. Navigation runs only after the await, and it goes to `/`.
- **Fix.** On confirm, close the modal and navigate to the next Bot in roster order *first*. Then await, and on failure show an
  error toast with Retry. Add a success toast "Deleted {name}" (Undo is impossible, so no Undo).

### B3. Manage devices is an endless list of identical rows
- **What happened.** Settings › Computer lists about 150 rows that read "Chrome on macOS · Computer · Last seen 10 h ago · Sign out"
  (`c1.out`, `d1440-settings-computer.png`). Most come from QA browsers. Anyone who pairs browsers and phones over months will still
  pile them up. The only way out is "Sign out all other devices". Browsers are labelled "Computer".
- **Root cause.** `features/settings/DevicesSettings.tsx:335` maps every item uncapped.
- **Fix.** Show this device, any online now, and the 3 most recent. Fold the rest under "Show all {n}". Merge identical names into one
  row ("Chrome on macOS · 12 sign-ins ⋯"). Label the kind "Browser" or "Phone", not "Computer".

---

## ANNOYS

### A1. The composer talks about "queue", "steer" and Stop when the Bot is only waiting on you
- **What happened.** A brand-new Bot's very first screen shows "**Queue a follow-up for flowwalk-walk…**" and a red **Stop**. Nothing is
  running: the intro questions are waiting (`d1440-newbot-created.png`). The send button's tooltip reads "Queue (↵) · Queue (⌘↵)", and
  the inline hint reads "↵ queue · ⌘↵ queue" (`d1440-composer-typing.png`). A message sent while busy gets a "Steered" label.
- **Root cause.** `packages/bot-kit/src/chat/composer.ts:91-95` maps any active turn to queue or steer wording.
  `apps/bot-web/src/features/chat/Composer.tsx:942` and `:1209` print both dispatches even when they are equal.
  "Steered" is set at `FeedRows.tsx:239`.
- **Fix.** While the turn is held only by a question or approval, the placeholder is "Message {name}", or "Answer above, or message {name}", with no
  Stop. The card has Skip. Print the alternate only when `alternate !== dispatch`. Drop "Steered".

### A2. Two different Settings modals
- **What happened.** App Settings (`d1440-settings-general.png`) uses Grok's frame: 820×600, a quiet nav, a 19px title, 13.5px muted section
  labels and autosave. Bot settings and Room settings (`d1440-botset-profile.png`, `d1100-botset-profile.png`) use T3's frame:
  1280×820, a breadcrumb "Level Check settings / Profile" with `border-b`, a grain nav with `border-e`, and 16px semibold
  headings ("Identity", "Persona"). They also have bordered inputs and a floating "Cancel / Save ⌘Enter" that covers the "Soul" label.
  Profile is blank for more than 2s on open.
- **Root cause.** `app/shell/ModalPage.tsx:38-75` (T3 frame) versus `features/settings/SettingsNav.tsx` `SettingsFrame`.
- **Fix.** Render Bot and Room settings through `SettingsFrame`, and delete ModalPage's desktop breadcrumb branch (`ModalPage.tsx:51-63`).
  Use the same section label style. Either autosave on blur or put Save in the frame's footer, not floating.

### A3. A room looks like another app
- **What happened.** The room header is a left-aligned bar with `border-b`, a "⋯" and a square panel toggle. A DM has a centred pill, Share and no divider.
  The room column runs 522–1160 against a composer at 498–1234. Room bot bubbles are full width. Your bubble is white (dark mode) or black (light mode), not the
  accent. "@LevelCheck" mentions are plain text. On phones the room header *is* a pill. The room panel has no hero and a different
  layout ("Members", "Asks first · No apps"). Shots: `d1440-room.png`, `l1440-room.png`, `p390-room.png`, `d1440-room-panel.png`.
- **Fix.** Reuse `DesktopChatHeader`'s pill (face cluster and name; a press opens RoomPanel) and FeedRows' `UserBubble` and column width
  for rooms. Render mentions as inline face chips (grok-visual-gap §10).

### A4. Bot faces turn grey in ⌘K and search results
- **What happened.** Palette faces are monochrome grey. The sidebar's are in colour. Shots: `d1440-palette.png`, `l1440-palette.png`, `d1440-palette-typed.png`.
- **Root cause.** `packages/bot-ui/src/components/autocomplete.tsx` (`AutocompleteItem`, about line 126) applies
  `[&_svg:not([class*='text-'])]:text-muted-foreground` to *every* descendant svg, BotAvatar included.
- **Fix.** Use `[&>svg:not([class*='text-'])]:text-muted-foreground` (direct icons only).

### A5. Rooms are missing from keyboard and palette navigation
- **What happened.** The palette's Bots group lists 4 Bots and leaves out "Offsite crew". ⌘1–9, ⌥↑/↓ and ⌃Tab skip the room. Typing "offsite"
  in ⌘K returns only messages (eval in `h1` run, `d1100-palette-offsite.png`).
- **Root cause.** `features/roster/commands.tsx:34-40` and `:108` iterate the Bot roster only.
- **Fix.** Put room rows into the roster order and the palette Bots group, with the face cluster.

### A6. Search shows internal markup
- **What happened.** A palette result reads `You: …tasting for the offsite. <openbots-budget day="2026-11-08">Automatic work today: 0 of 48 runs…</openbots-budg…`.
- **Root cause.** `packages/bot-kit/src/limits/budgetLine.ts:100`. `OPENING` needs a complete `</openbots-budget>`, so a snippet
  cut inside the closing tag gets through `stripBudgetSnippet`.
- **Fix.** Replace `(?:<\/openbots-budget>)?` with `(?:<\/[a-z-]*>?)?`.

### A7. How do I rename a Bot? (desktop)
- **What happened.** The desktop panel's gear was removed (`app/shell/AppShell.tsx:381`: "a Bot's settings open from its Permissions row"),
  and the header's ⌄ went with it. The doors left are the hover-only "⋯ › Edit…" on the sidebar row, the "Permissions › Asks for important
  things" row, and ⌘K "Edit this Bot". The phone sheet still has the gear (`AppShell.tsx:426`). Shots: `d1440-panel.png` (with gear, before),
  `k-dictate.png` (without), `p390-panel.png`.
- **Fix.** Add a last panel row "{Name} settings ›" (grok-visual-gap §7). Make the hero face open Profile. In `RowMenu` rename "Edit…" to
  "Rename and edit…".

### A8. Memory, Files and Chats: five doors, three looks
- **What happened.** The doors are the panel's Library tab, Bot settings › Memory/Files/Chats, the title menu, the slash menu, and the pages `/bots/x/memory` and
  `/bots/x/files`. The Memory page is a raw `MEMORY.md` code editor with line numbers, an `<!-- … -->` comment and the absolute path
  `/Users/ihrishi/opne-bots-dev/projects/level-check` in its header. The Files page shows `out/` and `inbox/` and the same path. There is also a
  separate `/bots/search` page beside ⌘K, and a `/bots/pinned` page. Shots: `d1440-memory-page.png`, `d1440-files-page.png`, `d1440-panel-library.png`.
- **Fix.** Subtract. Library rows open the full pages. Drop the Memory, Files and Chats sections from Bot settings. The Memory page lists entries,
  with "Edit as text" behind a button. Paths go behind "Show in Finder".

### A9. Decision cards and buttons: every surface has its own
- **What happened.** In the light dock, "Deny" (outline) sits left and "Allow once" (black) right. In-chat cards put "Allow once" (white rect) left and
  "Deny" (ghost) right. The draft card has "Send to …" (a grey rect), "Edit" (outline) and "⋯". Others use "Deny and stop" (outline) and
  "Switch to Claude Haiku 5.5" (a white rect). Settings uses pills. The template preview uses rects. Every card also says "OpenBots can't tell what started this, so each card
  is answered on its own." Desktop cards say "Tap to confirm". The work line says "Running rm" or "Running a command" with a spinner
  while it is actually waiting for you. Shots: `d1440-dev-cases-s0..s3.png`, `l1440-levelcheck.png`.
- **Fix.** One decision row everywhere (`chat/PendingApproval.tsx`, `DecisionDock.tsx`): the primary white pill at the end and the secondary ghost pill
  before it, at 32px. Drop the "can't tell" line. Say "Click to confirm" under `(pointer:fine)`. The work line says "Waiting for you"
  while pending.

### A10. The dock, the slash menu and the composer don't line up
- **What happened.** At 1440 the composer spans 499–1233 (734px). The question card spans 534–1198 (664px). The slash menu spans 520–1212. The queued tray is
  full width. Shots: `d1440-research.png`, `d1440-composer-slash.png`, `d1440-queued-reload.png`.
- **Fix.** Give the question card and the command menu the composer's width (no inset). One edge.

### A11. "Denied", said three times
- **What happened.** "Worked for <1s · Declined a command ›", then "⊗ Denied", then "Denied. I did not pay the invoice." (`d1440-bot-levelcheck.png`).
- **Fix.** `packages/bot-kit/src/chat/feed.ts:1577` should skip the outcome row when the work line already names the decline.

### A12. Times and separators drift
- **What happened.** "Today at 1:01 PM" has no rules, but "Started fresh" has hairlines on both sides. "Yesterday at 8:29 PM" sits beside
  "Waiting since yesterday, 8:29 PM" and "Waiting since Oct 14, 12:30 AM". Phone rows show times and desktop rows don't. The palette shows
  "1:01 PM / Yesterday". Shots: `d1440-research.png`, `d1440-openbot.png`.
- **Fix.** One bot-kit time formatter for captions and "Waiting since". `ContextBoundary` should drop its rules to match `DayCaption`.

### A13. Three account surfaces that disagree
- **What happened.** The desktop menu has Usage ›, Get OpenBots for mobile, Support ›, Settings ⌘, and **Forget this browser**. The phone sheet and `/account`
  (palette "Account and plan usage") show the old AccountPanel. It has "Connect apps / **Connect apps**", "Providers / Claude: Off",
  Appearance, and Settings with **⌘,** shown on a phone. It truncates "…· conne…" and shows no plan usage at all. Settings › "Usage &
  providers" shows no usage either. Shots: `d1440-account-menu.png`, `p390-account-sheet.png`, `d1440-account.png`.
- **Fix.** The phone sheet renders AccountMenu's rows. Delete AccountPanel and redirect `/account` (`account/register.tsx:13,19-25`).
  `AccountPanel.tsx:157` detail becomes null. "Forget this browser" becomes "Disconnect this browser". Show the usage figure in "Usage &
  providers".

### A14. Keyboard: no focus on open, hidden tab stops, Esc
- **What happened.** Opening a Bot (click, ⌘1–9 or ⌃Tab) leaves focus on `BODY`. Typing "x" goes nowhere (`k2` evals). Tab passes 5 hidden
  hover-toolbar buttons per message (React, Quote, Copy, Copy link, Send again) before it reaches the composer (`k1` evals). Esc doesn't
  close the panel. Esc on `/bots/new` does nothing. Focus rings come in two styles (a 2px outline versus a ring), and the sidebar resizer gets focus with no ring.
- **Fix.** On `(pointer:fine)`, focus the composer when a Bot opens, or route a printable key on `BODY` to the composer. Give message toolbar
  buttons `tabIndex=-1` and reach them with the arrow keys from the focused row (roving). Esc closes the panel when focus is in it.

### A15. Connect apps feels empty and unfinished
- **What happened.** A 760×760 modal holds 3 apps on letter tiles (A/L/N). "Atlassian (Jira, Conflu…" is truncated while its subtitle repeats
  "Jira and Confluence". On open, the focus ring lands on the "?" help, because there is no `initialFocus`. The add row reads "Add from a URL · MCP, OpenAPI or GraphQL". Shot: `d1440-connect-apps.png`.
- **Fix.** Auto height. `initialFocus` on the search field (`features/connectors/ConnectAppsPage.tsx`). Name the app "Atlassian". Ship logos.
  Rename the add row "Add your own app", with the formats in its tooltip.

### A16. Not found and not connected: two faces, two verbs
- **What happened.** `/nope/xyz` renders *outside the shell* (no sidebar) with top-aligned text and "Go home" (`d1440-notfound.png`). `/bots/nobody-here`
  keeps the sidebar but has the header "Bot", left-aligned text, "A Bot is a project with a bot.json." and "Back home"
  (`d1440-bot-notfound.png`). Unpaired, the page says "Connect a server" while the footer says "Pair a server" (`k-tab4.png`). An expired link
  says to run `npm run openbots -- open`, while the welcome screen and /connect say `-- pair`.
- **Fix.** `app/router.tsx:13` moves `notFoundComponent` to the shell route. One centred Empty. One verb ("Connect"). One command.

### A17. Copy still pitches "approval-first" and uses jargon (owner: not the pitch any more)
Home: "Or make one. It asks before it acts." (`features/home/homeCopy.ts:8`). Gallery: "Nothing sends until you approve it."
(`bot-kit/bots/templates.ts:985`). Every new Bot's intro: "keep notes in MEMORY.md and learn about you in USER.md. I draft anything that leaves
this machine and ask before I send…" plus "you can connect **them**" for one app. Profile: "Persona: Operating rules / **Soul**",
"**Roster**: Section/Tag/Pinned". Settings: "Execution on this computer: Available and required: Bot shell commands run sandboxed."
appears **twice on one page** (`features/settings/SettingsPage.tsx:281-293` and the Fold at `:302`). "Remote access … run this here: `$ npm run openbots
-- url`". "Handoff limits 20 · 20 · 10 a day". "MCP servers: Allowed: OpenBots tools, Apps". Versions repeats the server version three
times. Per Bot: "Asks for important things" over "Default (Ask for important things)", saying it twice. Import: ".openbots.json … OpenMausBot or
BotMRR team". Other strings: "Stop room", "Remove primary", "OpenBots couldn't read what this room spent, so it paused.", "Then: Bash sandbox".
**Fix.** "Your Bots, ready to work." Delete the gallery line. Intro: "Hi, I'm {name}. Tell me what you need. I'll check with you before
anything important." Name: "Instructions" for Soul, "Sidebar" for Roster. Delete the duplicate Execution row. Remote access gets a toggle. Limits get labelled rows.
Versions becomes one line. The per-Bot row shows only its select.

### A18. Grok's copy is shipped verbatim
`features/rooms/NewRoomPage.tsx:26` "Group chats use more of your usage: every Bot reads each message." matches
`/tmp/grokbot-teardown/out/en_messages.txt:2122` word for word. The brief forbids this. Fix: "Each Bot in a group reads every message, so group
chats use more." The panel tab "Library" is also Grok's word (`en_messages.txt:2414`). The design doc proposed "Files".

### A19. Sidebar: still looser than Grok, sections invisible, order differs by device
- **What happened.** The row pitch is now 58px: `ROW_GRID h-[54px]` plus `ROW_GAP gap-1` (`features/roster/RowBody.tsx:19,21`). Grok is about 50px
  (`3acf`: 108px pitch at 2.15×). Early in the walk, the user's sections (Daily, Projects, Bots) showed as unexplained 14px gaps
  (`d1440-home-6500.png`). They are now 0, so "Move to section" in the row menu has no visible effect. The heading is `sr-only`
  (`app/shell/Sidebar.tsx:93-100`). The phone home sorts by recency and the desktop by section, so the same Bots appear in a different order (`p390-home.png`).
- **Fix.** `h-[50px]` and `gap-0.5` (52px pitch). When the user has named sections, show a 13px muted label with a 10px top. Otherwise drop "Move to
  section". Use one order on both devices.

### A20. Header menus duplicate and mislead (seen before the ⌄ was removed)
"Export chat" was in both Share and ⌄. "Copy link to this chat" copies `http://127.0.0.1:5180/…`, which opens only on this computer. The title menu showed a chat
*named* "New chat" beside the "New chat" action. Chat titles are raw first messages (`/script {"chunkMs":0,…`; `p390-title-sheet.png`,
`d1440-title-menu.png`). Fix: Export only in Share. Copy the remote-access URL when there is one, and otherwise say "Link works on this computer". Title chats from the first reply.

### A21. Find bar covers messages
It floats at the top right, over the newest bubble (x 1003–1421, y 64–100), not tied to the chat column (`d1440-find-typed.png`).
Fix: dock it at the chat column's end under the header, and pad the feed while it is open.

### A22. Delete asks too much. Hide asks nothing.
To delete, you type the slug "level-check" and read 6 technical bullets ("server's logs of its chat (21 KB), outside the folder", "the server hides a
deleted chat but doesn't erase it", an absolute path) (`d1440-delete.png`). Fix: one sentence, "Deletes {name}, its chats and memory. Export first to
keep a copy.", and a red pill "Delete {name}". Details go under "What's removed ›". Require typing only when apps or routines are active.

### A23. New Bot flow seams
Each tile has an unexplained "⋯". The preview's Customize already covers it. The new Bot's chat shows the routine card "Morning brief is ready" *above* its own
"Hi, I'm your new Bot" (`d1440-newbot-created.png`). New Bot is a page with a third header style ("New Bot" on the left, "Import" on the right) that Esc can't
close (`d1440-new.png`). Fix: drop the tile ⋯. Put the intro first. Make New Bot a route modal like Settings.

---

## POLISH
1. **Close buttons in four styles.** The panel has a 36px round filled ✕. Settings and Connect apps have a bare ✕ at different insets. Dialogs have a ghost `end-2 top-2`. The phone uses "Done". Use one 36px round `bg-control` close (`components/dialog.tsx:122`, `SettingsNav.tsx:126`, `AppShell.tsx:384`).
2. **Three secondary button looks in one Settings card.** "Add a computer" is a `bg-control` pill. "Add a phone" is a light xs button that looks live while disabled. "Sign out" is an outline. "Sandbox ›" is a chip (`d1440-settings-computer.png`). Use one: a `bg-control` pill, with disabled shown as opacity.
3. **Two Settings icons.** The account menu and Settings nav use sliders (`Settings2Icon`). The palette and the phone panel use a gear. Pick one.
4. **Two menu densities.** The account menu is 15px with 36px rows. The row ⋯, title and Share menus are 14px with 28px rows. The title menu is translucent and the pink bubble bleeds through (`d1440-title-menu.png`). Use one size and an opaque `bg-surface`.
5. **Time zone is a raw text field.** It reads "America/Los_Angeles" in a bordered input. Use a select with city names.
6. **Disclosure chevrons disagree.** Notification folds put the chevron first. Panel rows put it last.
7. **Permission text wraps and drifts.** The panel's "Asks for / important things" wraps at 280px. "Asks first", "Ask for important things" and "Asks for important things" all name the same level.
8. **Attachment chips lose the extension** ("flowwalk-notes-with-a-r…"). Truncate in the middle (`d1440-composer-attach.png`).
9. **⌘D jumps the layout.** It grows the composer from 46 to 84px and pushes the dock up (`k-dictate.png`).
10. **Phone title sheet rows have no end padding.** Times touch the edge (`p390-title-sheet.png`).
11. **First open waits, then shows a picker.** After pairing, "/" shows "Checking your computer…" for 4s and then the "Pick a Bot" picker (`d1440-home.png`). Grok opens the primary Bot. After a delete, open the next Bot.
12. **The light dock is amber.** It has an amber tint and border; the dark dock is grey (`l1440-levelcheck.png`). Use amber only on the icon.
13. **The panel has two names.** "Toggle details pane" in the shortcut sheet against "show panel" on the pill. Call it the "Bot panel" everywhere.
14. **The shortcut sheet footnote says "switches browser tabs" three times** (`d1440-shortcuts.png`). Write one line.
15. **New group chat inputs mislead.** The name placeholder "Offsite crew" reads like a value, and the face picker truncates names (`d1440-room-new.png`).
16. **Room settings send you elsewhere.** "Budget … Change it from the room's menu." Put the control in settings.
17. **Plurals.** "1 runs" (`features/details/RoutineWeek.tsx:71`) and "1 of 1 Bots" (`features/roster/actions.ts:83`).
18. **User bubble ink.** Measured: near-black on a saturated Bot colour is 5.4:1, and white would be 3.9:1. It reads heavier than Grok's white on colour. Inferred: darken the fill about 10% so white passes 4.5:1.

Not reached: the "also waiting" dock (it needs two live approvals on one Bot), real image rows, and voice chat.
