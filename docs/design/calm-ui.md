# Calm UI: Grok's restraint in T3's language

> **2026-11-09:** Rule 1 gave way to Grok parity (`docs/build/v07-plan.md` "Direction",
> `grok-visual-gap.md`). "Asks first" is now one of three permission levels, not every Bot's mode
> (`permissions-v07.md`).

Status: building on `feat/ui-calm`. Date: 2026-10-19. Follows `simplify-v04.md`, which cut plumbing
but left a busy surface: words, chips, times and dots on every row and reply.

**The owner:** "I'm not fully happy with our UI. I think it's too cluttered. Look at the T3 Code UI,
I love it. And the screenshot I sent of the Grok Bot desktop app: look at how simple it is." And:
"if you can reuse/copy-paste from t3code base you should do it."

**References.** Grok Bot desktop (`~/opne-bots-dev/design/grok-ref/*.png`). T3 Code's web UI
(`vendor/t3code/apps/web/src`, written `$W`; shots in `/tmp/ui-calm-shots/ref-t3/`). Ours before:
`/tmp/ui-calm-shots/before/`. The design skills in `.claude/skills`.

## 0. The rule

1. **Where Grok and T3 differ, T3's feel with Grok's restraint.** T3 gives the type, colours, radius,
   spacing and components (`bg-message` bubbles, ghost `ComposerControl`, `Empty`, `Dialog`, `Menu`,
   `Tooltip`, the 8px control radius, `text-sm` rows). Grok decides how much is on screen.
   One primary shape: every filled button (primary or red) is a pill, as Grok's and the chat cards'
   are, set once in bot-ui's theme.css, never by a screen (D142.3).
2. **At rest, a surface shows who and what, never how.** Names, faces, one preview line, the words
   of the conversation. Model, mode, "Asks first", apps, budget, times, tags and status words move
   one tap (or hover) away. Nothing a person needs disappears.
3. **Safety stays loud where it acts.** An approval, a question, a handoff and a room card are never
   hidden, folded or put behind hover; Deny and Allow once are always two visible buttons. "Needs
   you" is a badge on the Bot's face (Grok's badge), named by its preview line and its accessible
   name, never colour alone and never a word chip. When something answers *without* asking (a saved
   rule, "Allow edits this session", a paused grant), the chat pill shows a shield until revoked.
4. **Copy before you write.** Each surface names the T3 file it copies or follows. bot-ui keeps
   copies verbatim (`npm run sync-ui -- add`), wrapped, never edited; `$W/components/Sidebar.tsx`
   (5,084 lines) and `ChatComposer.tsx` (7,335) are wired to T3's stores, router and git, so we
   follow their markup and classes in our wrappers instead of copying the files whole.

## 1. Surfaces

Counts: each visible control, label, badge, icon and helper line, not message or form content, by
`scripts/qa/calm-shots.ts` (quiet-e2e's counter) on the same seeded stack: `/tmp/ui-calm-shots/before`
(27c85769) and `/after` (this branch); remeasured on fix/mvp-polish (2026-10-20, QA MVP). The counter takes a roster row or a tile as one control, so
the words, times, tags and dots removed *inside* rows show in the per-surface notes, not the totals.

| Surface (1440 / 390, dark) | Before | After |
| --- | ---: | ---: |
| Home + sidebar | 17 / 9 | 14 / 9 (rows: 5 words, times, tags and dots → 0) |
| Chat | 27 / 6 | 18 / 6 |
| Chat, approval waiting | 35 / 18 | 26 / 18 (28 once "Waiting since" shows, after a minute) |
| Chat, handoff waiting | 44 / 16 | 32 / 16 |
| Composer, typing | 27 / 6 | 18 / 6 |
| Connect apps | 64 / 32 | 49 / 40 (chrome 14 → 5 at 390; four more tiles fit) |
| Bot panel (page with the panel open) | 66 / 16 | 42 / 16 |
| Edit a Bot | 56 / 39 | 37 / 18 |
| Room | 34 / 20 | 30 / 21 |
| New Bot | 27 / 12 | 27 / 18 (each 7-line card was one control; now a row and its "⋯": 28 card lines → 8) |
| Settings | 37 / 22 | 36 / 23 |

### 1.1 Sidebar (desktop) · T3 `SidebarChrome` footer, `ui/sidebar` row metrics; Grok's rows

| Goes | Behind a tap | Stays |
| --- | --- | --- |
| Section headings (Daily, Personal, Work): groups keep their order, split by a 10px gap | The section's name: the row menu (Move to…) and the palette | Big face (36px), name, one preview line |
| Status words ("Approval", "Handoff", "Working"), times, the unread dot, tag chips ("Pri…") | The word: the badge's tooltip and the row's accessible name; the tag: the row's tooltip and the Bot panel | A badge on the face: needs you (amber), failed (red), working (green) |
| The brand row's pencil and magnifier as square icons | | Search and New as two round 32px buttons (Grok), the OpenBots wordmark |
| Machine name and the settings gear in the footer | Settings, theme, readiness: the avatar's menu | Your avatar and one "Connect apps" pill with the connected apps' icons (Grok); not while setup's screen is up (Connect Claude: nothing can run yet, D142.4) |

Unread: the name goes `font-semibold` and the preview `text-foreground` (no dot). Hover keeps Pin and
"⋯" in the row's end (T3), over nothing now. Before ~31, after ~13 (4 rows).

### 1.2 Home (desktop, nothing selected) · T3 `NoActiveThreadState` / `Empty`

Goes: the "Home" header bar. Stays: one quiet empty state ("Pick a Bot to chat with", New
Bot), the one readiness or plan banner while something blocks.

### 1.3 Chat and its header · Grok's floating pill; T3 `ChatHeader` restraint

| Goes | Behind a tap | Stays |
| --- | --- | --- |
| The 52px title bar and its border | | A small centered floating pill: face and name (side chat: name · chat title) |
| "Asks first · No apps" subtitle | The words: the pill's shield is named and titled by them, and a tap opens the Bot panel at its apps or rules; the empty chat says "It asks before anything leaves." | The shield in the pill; its words in full whenever something acts without asking (rules, session grant, paused apps) |
| "Needs you" word, the panel toggle icon | The panel: the pill or ⌘\ | The badge on the pill's face while a decision waits; the dock itself |

Phone: the same pill (it already was), back on the left, the shield inside it, no row under it.

### 1.4 Messages · T3 `MessagesTimeline` (user `rounded-2xl bg-message p-3`, assistant plain)

Goes: the Bot's name and time above every reply in a 1:1 chat (the pill names the Bot; the time is in
the hover toolbar and the phone's long-press sheet), the Bot's colour on your bubble by default.
Stays: day captions, "Worked for" folds, provenance labels ("Sent by another agent", "Steered", "Sent
by your rule"), every safety row (simplify §6 #7, #8). Rooms keep the author's face and name (several
Bots speak), not the time (a tooltip). Per reply: 3 (face, name, time) → 0.

### 1.5 Cards and the decisions dock · Grok's app card; T3 `ComposerPendingApprovalPanel`

Kept as is, on purpose. The dock is already T3's `ComposerBanner` stack, and T3 marks a pending
approval the same way: an amber 28% border on the composer's top edge. It is the one loud thing on
a calm screen, which is what a decision waiting on you should be. It keeps the target in full on
tap, Deny and Allow once as two visible buttons, "⋯" for the scoped Always allow, `1/N` and
"Waiting since". Nothing about a pending decision moves behind a tap. What changed around it: the
pill's face badge replaces the header's "Needs you" word, and the sidebar's badge replaces
"Approval".

### 1.6 Composer · T3 `ComposerSurface` (copy), `ComposerPrimaryActions` (send/stop, adapted)

One layout for a Bot's chat, a room and every phone: T3's surface with one row ("+", the field,
T3's round send or red stop), growing into its box as text wraps. A Bot's chat has no model chip (its
model is set in Edit; the panel names it). A raw chat keeps T3's model and mode row. Under a room's
composer sits one quiet line, never a card: who a message goes to and about what today comes to with
it ("Goes to Writer · about 60k of 1M tokens today"), since a send there can wake several Bots. Buttons take T3's 44px hit area under a finger.

### 1.7 Connect apps · Grok's apps dialog; T3 `Dialog`/`DialogPanel`, `InputGroup`, `Badge`

The sidebar pill opens it as a dialog; `/apps` is the same body as a page (palette, deep links). An
always-there search (T3's InputGroup) filters the apps and the catalog. Two columns of 40px tiles:
"Connected" as T3's neutral outline Badge (Disconnect in the tile's "⋯") or a Connect pill. Gone: the
stepper, the paragraphs, "Executor · host:port" (the header's "⋯"). One line closes it: a Bot gets an
app only when you give it one and asks first. The Executor-only apps are explained where a search
for one finds nothing.

### 1.8 A Bot's panel, Edit, New Bot and Settings · T3 `settingsLayout` (adapted), `SettingsGroup`

All four are T3's settings markup: SettingsSection (a quiet title) over SettingsGroup rows
(SettingsRow: title, one short line, the control), in T3's WorkspacePageContainer.
- **Bot panel:** Profile and Chats open; the rest under one More fold. A section that needs you
  (routine waiting, failed or missed, limit card, paused rule, app needing attention) opens it and
  names itself; the shield's tap still lands on Rules or Apps. Notifications is off and disabled until
  push is set up, with one line to Settings › Notifications.
- **Edit and Customize:** SettingsSections, no shadow cards; one avatar button; Persona keeps
  "Read-only to the Bot".
- **New Bot:** one row per template (face, name, one line, Customize, Create); when it runs and its
  apps are Create's name and tooltip; "Nothing sends until you approve it." once for the page.
- **Settings:** the six sections and folds on SettingsRow; header "Settings / General".

### 1.9 Rooms · as 1.3–1.5

The pill shows the members' faces (stacked), the room's name, its paused state while paused, and
the room's "⋯" (members, budget, Stop, Delete). The composer's line says where a message goes; the
day's cost shows only while a member works. Replies keep the author's face and name (provenance),
not the time (a tooltip); the room's cards keep every safety row.

### 1.10 Phone (390)

Home: pins from two on (a lone pin is the list's first row), no status words, tags or times; one
search field; "Finish setting up" a quiet row. Chat: the pill with a 36px shield. Sheets unchanged.

### 1.11 Every page header · T3 `WorkspaceBreadcrumb` (copy)

T3's ChatHeader pattern on every page that has a header: one borderless line, `parent / title`, a
quiet last crumb, the actions at the end. Chats and Home have none (the pill; the empty state).

## 2. Copies from T3 (packages/bot-ui, sync-manifest.json and SYNC.md)

| T3 file | Mode | Used by |
| --- | --- | --- |
| `chat/ComposerSurface.tsx`, `WorkspacePageContainer.tsx`, `WorkspaceBreadcrumb.tsx` | copy | composer, pages, page headers |
| `settings/settingsLayout.tsx` (SettingsSection, SettingsRow) | adapted: no settings search or scope | panel, Edit, New Bot, Settings |
| `chat/ComposerPrimaryActions.tsx` (send, stop) | adapted: no store-bound parts | chat and room composer |
| `ui/dialog`, `input-group`, `badge`, `button`, `SettingsGroup`, `ComposerControl` | copy (already) | Connect apps, tiles, pill |
| `index.css` surface grain, `topbar-scroll-fade`, control insets | values copied | canvas, sidebar, the feed under the pill |

Store-bound files (`Sidebar.tsx`, `MessagesTimeline.tsx`, `ChatHeader.tsx`) are followed for markup.

## 3. Kept as ours, and why

- **Faces on rows and messages in rooms.** T3 is single-agent; with several Bots, who spoke is a
  safety cue (simplify §2.2 #2).
- **The decisions dock never blocks the composer.** T3 disables the field during an approval.
- **Approval copy in plain words.** T3 shows "Command approval" and raw JSON.

## 4. Checks

Every e2e keeps its safety assertions; changed selectors and copy are in the test commits. The quiet
e2e's S4 ("Asks first" in every chat header) becomes: in every chat's pill, the shield is named and
titled "Asks first · No apps", in view; with a saved rule its words show in full ("Asks first · 1
rule · No apps", not the shield alone) and a tap opens Rules. "Needs you" becomes the face's badge,
said in words by the row's line and accessible name, on the sidebar, the phone home and the pill.

## 5. Size: words that grow, targets a finger can hit (2026-12-15)

- **Every text size is a rem token** from bot-ui theme.css's type scale, named by its px at the
  browser's 16px default (`text-13` is 13px there, larger when a person raises the browser's or the
  computer's text size). Line heights take Tailwind's spacing scale (`leading-4.5`). Never
  `text-[13px]`: `scripts/test/type-scale.test.mjs` fails on a px text size or line height in
  bot-web or bot-ui. One px on purpose, named there: the phone's invisible 16px search stand-in (iOS
  zooms into a smaller field). The body is 0.875rem (1rem on phones).
- **Boxes grow with the words.** The sidebar's and the Bot panel's default widths follow the text
  size (bot-web app/shell/layout.ts `readTextScale`; a width a person dragged stays theirs);
  Tailwind's breakpoints stay px so the CSS layout switches where the shell does. A label (a name, a
  title, a control's words) wraps rather than cut; a secondary line in the muted or faint ink (a
  chat's last message, a group's members, a row's detail) stays one line by design, and so does
  text inside `[data-one-line]` (a page's title in its one-line header, the chat's header pill, a
  Tasks row's line whatever its ink). Where a row is short, what is least needed gives way first: a
  Bot page's header cuts the Bot's name before the page's own ("Memory", "Files"). Two columns side by
  side ask for their room in rem (a container query: Memory's list and file need 28.5rem), so a
  larger text size gets one column instead of a sliver that cuts lines.
- **44px wherever a finger is.** Touch sizes and hit areas key on `touch:` (a phone's width or any
  coarse pointer: a phone held sideways, a touch tablet), never on the width alone; text sizes stay
  on the width (`max-md:`). A mouse sees no change. `finger:` (a coarse pointer from 768px) tunes a
  hit area on those wider touch screens without moving what a phone's width shows.
  `scripts/test/touch-sizes.test.mjs` fails on a 44px size, hit area or inline 44px padding keyed
  on `max-md:` alone (an inline link in Hidden Bots hit 22px tall that way).
- **No keys for a finger.** Where the main pointer is coarse (a phone, a touch tablet) a shortcut
  chip on a control (the palette's Ctrl+1, a menu's Ctrl+, Save's Ctrl+Enter) is not drawn
  (bot-ui theme.css); a key named inside a sentence stays, and so does an option's letter (a
  question card's or the first run's A, B, C, marked `data-mark`): it is the option's mark and the
  picked option's fill, and hidden it left the words behind an empty column and a pick nobody could
  see. calm-shots holds both ("no key hints on touch", and "no empty room": a box in a control that
  takes room and draws nothing).
- **A dialog on a short screen** (390px tall, a phone on its side) is at most the screen's height
  and scrolls, its footer stays at the bottom, and on a touch screen it keeps clear of the notch on
  either side.
- **The checks:** `calm-shots --strict` (1440, 390, 844x390, 1024x768-touch) holds the 44px; at
  `--text-size 20 --baseline <a default run>` it holds no clipped words and no label cut that the
  default had whole (docs/dev/qa.md). A control scrolled out of its scroller is measured where a
  scroll brings it; one under an open sheet, dialog, menu or a fixed bar at its centre is not a
  target there and is measured in its own shot. No control is left out by name for being out of
  reach; one finding is excused by name with its reason (the composer's one-line field:
  `PHONE_TARGET_EXCEPTIONS`). CI runs the four shapes with the dialogs every night (`calm-audit` in e2e-nightly.yml; about 25 minutes on a runner, too long for
  every push).

## 6. Notices: one at a time, the most actionable first, no flicker (2026-12-18)

The app has notices about the computer and the Bots, each true alone: signed out, the disk full or
nearly, can't reach (this device offline, OpenBots not running, restarting, its server not
answering), and setup's one thing (the commands' safety check and the lock-down, Claude's sign-in
refused or ended, Bots turned off, too many Bots). When two are true at once a person reads one.

- **One notice in a place, chosen by what a person can do.** The window's first: signed out covers
  everything (connecting again is the one thing to do), and every other notice waits until it is
  gone (the disk-full toast; the computer's own `openbots status` still says the disk). Then the
  disk full (it is the reason most else fails). Then can't reach. Then setup's one thing, in
  `setupScreen`'s order (bot-kit readiness/setupScreen.ts): reaching the computer, connecting this
  browser, the safety check (a lock-down comes before a refused sign-in: without the safety check no
  Bot runs whatever its sign-in), Claude, then anything else. A chat's own card says only what that
  turn met.
- **A passing state is not a reason.** A reason shows once it has lasted `NOTICE_SETTLE_MS` (300 ms):
  while OpenBots stops, the page reads "restarting" for about 30 ms before the launcher's word
  "stop" arrives, and that never shows. A stop on purpose, on this computer, says "OpenBots isn't
  running" at once, though its page still answers for a few seconds.
- **A reason holds long enough to read.** A notice that changes its reason keeps the one it shows
  for at least `NOTICE_HOLD_MS` (4 s: a title and a first sentence, about 20 words) before it says
  another. The state being over (connected again, room on the disk) ends it at once.
- **No guess first.** Where the right reason needs an answer the app is still waiting for (the probe
  that tells "the computer doesn't answer" from "its server doesn't"), nothing new shows until it
  answers, for at most `PROBE_WAIT_MS` (1.5 s); then the best reason known.
- **An outage is one outage.** A reconnect attempt inside an outage ("connecting") keeps the
  outage's notice; a page that has never connected says nothing while it connects
  (`useOutageHealth`, bot-web lib/reach.ts).
- **The checks:** `lib/reachSteady.test.ts` (the rule on a timeline), `ReachBanner.steady.render.test.tsx`
  and `ConnectionNotice.steady.render.test.tsx` (stopping: one reason through the attempts),
  `DiskFullNotice.render.test.tsx` (signed out and the disk full), `setupScreen.test.ts` (a lock-down
  and a refused sign-in), and `no-terminal-e2e.ts` (a real stop: the chat's banner, sampled every
  50 ms, says one reason and never goes and comes back).
