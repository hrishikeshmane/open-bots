# Tasks: what your Bots are doing, and what they need from you

Status: built, 2026-12-12. Mockup: [tasks.html](tasks.html)
(`?theme=dark|light&view=desktop|phone&data=full|empty|worst`; `sh docs/design/tasks-shots.sh OUT`
renders all twelve). It follows [proactive.md](proactive.md) §5 and the shell's rule
([shell/README.md](shell/README.md) §0): calm, nothing that is not needed.

## The question it answers

One page, across every Bot and group chat: **what needs me, what is running, what finished today.**
Before it, the answer was spread over the sidebar's marks, each chat, and `openbots status --bots`.

## Where it lives

`/tasks`. Reached by:

- **A "Tasks" row at the top of the sidebar's list** (desktop, tablet, and the phone's home list),
  above the first section, with the waiting count at its end when there is one. In the rail it is
  one 36px circle with an amber dot while something waits.
- **⌥T** (and `g t`, beside Home's ⌥H and `g h`), and **Tasks** in the command palette's first list.

Why a sidebar row, against the other two candidates:

| Candidate | One tap? | Cost | Verdict |
| --- | --- | --- | --- |
| A tab on Home | No: Home opens a Bot at once on desktop (`HomePage` redirects; only an install with no Bots stays on it) | none, but it would never be seen | rejected |
| Palette + shortcut only | Not on a phone (no keyboard, the palette is two taps deep) | none | kept as the keyboard path, not enough alone |
| A sidebar row | Yes, everywhere the sidebar is | one 36px row, always there, so nothing below it ever moves | **chosen** |

The row is always present, never conditional: a row that appeared when work arrived would push every
Bot down under the pointer. It is a nav row (icon, label, count), not a Bot row, so it reads as a
place, not a member. It is a registered sidebar section of the feature itself (`features/tasks`):
no shell file changed for it.

## What each group shows

Rows reuse the sidebar's row language: the Bot's face with its one corner mark (amber needs you,
red failed, green working), the name 14/18 medium, one line 13/18 muted, the time faint and
tabular at the end. Flat rows on the canvas, 12px radius on hover and focus, section labels 12px
medium muted above each group. Max width is the chat's (46rem).

**Waiting on you**, oldest first, with its count beside the label:

| Thing | Line | In place | Else |
| --- | --- | --- | --- |
| A question card | the question itself, up to two lines | its options as chips (A–D) and "Something else", for a single-question, single-choice card | Open |
| A permission request | the card's own words ("Wants to run a command") and, on a second line, exactly what it would run, in mono, whole | **Allow once**, only for a short one-line command or up to 3 short paths (see "Acting in place, safely"). Never for an email or post (the chat shows the draft to edit), the browser, or an app call | Open (a longer one: a Preview and Open to review) |
| A sign-in | "Needs you to sign in again" | | Open |
| A handoff waiting for your Send | "Wants to hand off to {Bot}" | | Open |
| An answer waiting for your Send | "Wrote an answer for {Bot}. Send it back?" (**one row**, on the Bot that wrote it) | | Open |
| Held channel messages | "{n} messages held from Slack" | | Open |
| A reply that hands back | its first line | | Open |
| A run that failed on the sign-in (seen or not, a routine's too), until a later run of that Bot answers | who to sign in to, and the routine when it was a routine's run ("Inbox check couldn't run: sign in to Claude again.", else "Sign in to Claude again.") | "Sign in" (the card's own: the provider's row in Settings) and "Open to try again" (the chat's card has Try again; the row can't run it itself) | Open |
| A failed turn, not yet seen | the failure card's own words ("Couldn't reply", "Model not available") | "Open to try again" (the chat's card has Try again) | Open |

A failure is a sign-in one the way the chat's card decides: by the server's class and code for it
(a 401 is a sign-in whatever its words say; a network failure is never one because its words mention
signing in), by its words only when the server sent no class or code, and for Claude Bots also when
the launcher read Claude's own refusal code inside that run (`signInRefused`). The sidebar's row
reads it the same way.

The row names the routine because the row's name is the Bot's: "OpenBot · Sign in to Claude
again" said nothing about which of its runs failed. It drops the card's "then try again" because the
row has no Try again of its own (a retry runs the failed turn or the routine again from the chat's
card, which knows which); it says where Try again is instead, one tap away.

"Open" is the whole row: Enter or a click opens the chat at the card (`?card=` rings it, the
push's own path). How long it has waited is "42 min", "3 h", "Yesterday".

**Working**, oldest first: each chat with a run at work (bot-kit `chatWorks`: a run that only waits on
your answer is not working, it is in Waiting). The line is the Bot's own words: a routine's title when
a routine is running there, else the first line of the reply it is writing, else "Working…". The time
beside the name is how long it has been at it ("just started", "for 4 min"). **Stop** at the end where the row is stoppable today
(roster `isStoppable`), the same Stop the sidebar's row menu has.

**Done today**, newest first, since midnight in the person's own zone (the zone the routines use):
routine runs ("Morning brief ran", "Market scan ran · Nothing new", "didn't finish" in the failure
colour once seen) and chats whose reply finished today, each with its first line, an unread dot for
one not yet seen; a run you stopped (or a restart cut) says "Stopped". A chat's newest reply speaks only for the routine
whose run it is (the last to fire there, with nothing written since); an earlier routine in the same
chat shows no outcome rather than another's. A row opens its chat.

**Next**: one faint line under Done today, the soonest routine still due today ("Next: Weekly review
at 4:00 PM · Chief of Staff"). One line, not a list: a list of things that have not happened is
clutter, but "is anything coming" is part of "what are they doing".

**Empty**: one line, centred: "You're all caught up. Nothing needs you right now." With work going but
nothing waiting, the page says "Nothing needs you right now." where Waiting would be, so the first
thing read is always the answer. While the computer can't be reached it never claims either: the empty page says "Offline ·
showing what was saved" and "Can't check for new tasks until your computer is back.", and the
Waiting line says "Offline · showing what was saved".

## What it deliberately leaves out

- Counts per kind, filters, tabs, sort controls, a search box: the list is short or it is a todo list.
- Paused routines, the week ahead, routine costs: the Bot's panel has them.
- Approvals you can answer blind: Always allow, Deny, and Allow once for anything whose exact claim
  doesn't fit a line. The chat's card stays the only place for those (shell §8: the approval card's
  exact claim is a strength).
- Old failures the sidebar no longer marks: once seen, a failure is in Done today as "didn't finish".
- Illustrations, a header bar, a summary sentence over the list.

## An answer lost with the page

Allow once and an option tap on a row go through `sendRemembered` (connection/pressedAnswers, the
dock's own way), with the hash of the chat's own docked card for that request (`askedOf`, built from
the live chat the row keeps mounted). If the page goes away before the answer leaves, the chat's card
says "You pressed Allow once, but it didn't reach your computer. Press it again." when it next opens,
and nothing is sent by itself. The row's rule (`allowInPlaceLines`, `answerInPlace`) is checked
before the press is recorded, so a press is never kept for something the row could not show whole;
without the chat's docked card no press is recorded.

## Two counts, each meaning one thing

- **The page and its sidebar row count rows**: Waiting on you's rows (bot-kit `tasks`
  `buildTasks(...).waitingCount`). Two cards on one Bot are two rows; an unseen failure is a row.
- **The badge counts Bots that need you**: the tab's title ("(2) Tasks · OpenBots"), the favicon dot
  and the app's icon read `botsWaiting`, the distinct Bots on Waiting's rows by status `needsYou`'s
  rule (a card, a handoff or answer, a held message, a hand-back; a failure is not counted). That is
  the number the launcher already puts on a push ("3 Bots need you") and on the icon while the app is
  closed, and `openbots status --bots`'s `totals.waiting`.

Why not one number: the badge on the icon is set by pushes while the app is closed, and the launcher
cannot build the page's rows (it has no previews to tell a hand-back, no first-seen hold for a new
card), so a "things" badge would read one number from a push and another once the app opened. Bots is
the number every surface can compute the same way, so the badge keeps it; the rows stay on the page,
under their own label. `tasks-e2e` asserts both: page = sidebar row = rows; title = distinct Bots on
non-failure rows = the launcher's `totals.waiting`.

The wrinkle from D50 is settled here: an answer waiting for your Send used to mark both Bots, so the
badge said 2 for one decision. Now it is one row, on the Bot that wrote the answer (where the push
opens), and one Bot in the badge; bot-kit handoffs `botsWaitingOnOwner` names only that Bot, so the
launcher's push badge and "N Bots need you" count it once too. The sender's sidebar row keeps its line
("Waits for you · Answer from {Bot}") and its mark, because its chat holds the same card (Q-21); the
page names both Bots in the row.

**A card in a side chat marks its Bot's row too** (D82, unit `polish-1`). The sidebar used to read only
a Bot's home chat, so a question in one of its other chats was on this page and in the badge while its
row looked idle. Now the page's card rows and the sidebar's marks come from one rule (bot-kit roster
`waitingCards`): a Bot's row needs you when any of its chats holds a card, its line says what the card
is ("Needs your approval", "Has a question"), and a tap on the row opens the chat where it waits (the
oldest, when there are several), as that card's push and its row here do. A home chat's own card wins
the line and the tap. A group chat's seat keeps its card on the group chat's row, not the Bot's.
Chosen over "open the home chat, with a way to the waiting one" because that needs a new chip in the
home chat to say where to go, while the push and this page already open the side chat: one place, one
tap, nothing new on screen. The side chat's header leads back home. `tasks-e2e` checks the marks equal
the badge's Bots with Ben's and Cy's cards in side chats, and that a tap on Cy's row opens Cy's.

## Acting in place, safely

- **Allow once** only for exactly what the row shows whole (bot-kit tasks `allowInPlaceLines`): a
  command of one line of plain printable ASCII, at most `ALLOW_IN_PLACE_MAX` = 36 characters, with no
  leading or trailing space; or a file edit of at most 3 such paths, one per line. Characters are
  refused, never stripped: a newline, tab, escape, bidi or zero-width character means Open only.
  Measured: at 390 the box is 282px wide (page 12px in, row 12px in, the 36px face and its 12px gap,
  6px padding each side); JetBrains Mono at 12px is 7.2px a character, so 39 fit and 36 leaves room
  for a wider fallback font. The box never truncates (it wraps if it must); tasks-e2e checks a
  36-character command is not clipped at 390 (`scrollWidth <= clientWidth`).
- Anything longer, or on two lines, shows its first line as a **Preview** (it may be cut) with **Open
  to review**, which opens the chat's own card, where all of it is.
- **A question's options** are answered in place only when the question, each label (120 characters
  at most) and each description (200) are plain and are shown whole: they wrap, nothing is cut, and the
  question's own words are shown in full (`answerInPlace`). Otherwise Open only.
- **Keys and taps act only on a row that has settled** (keys.ts `mayAct`, `ACT_SETTLE_MS` = 400 ms): a
  row that moved in the last 400 ms (one arrived above it, or it re-sorted) takes no tap, and from the
  keyboard the focus must have been on it 400 ms too. A key acts on the row the focus is on (its own
  element, never an index into the list), so a row arriving above it or leaving below it changes
  nothing. When the focused row leaves, the focus moves to the row now in its place, and that row
  counts as just focused: pressing Y twice never allows a second row the person did not look at.

## Data

All of it is what the browser already holds, live, so the page updates with no polling and no new
launcher route: T3's shell (every chat's status, pending request, run times, visit time), the
routines list the server keeps (last run, its status and time, next run: known even for runs while
the tab was closed), the handoff ledger stream, held channel messages, and the per-chat previews the
sidebar already caches (`fetchPreview`: the newest message and the pending request's detail, one
bounded read per waiting chat, never the chat's history). The pending request's detail now also
carries a question's text and options and an approval's run id (`ThreadPendingPreview.questions`,
`runId`): read-only fields from the same snapshot.

## Keys

↑/↓ move between rows (one tab stop for the list), Enter opens, Home/End go to the ends. On a focused
row: A–D pick a question's option, Y is Allow once, S is Stop. Each key is shown on the focused row
only. ⌥T opens the page from anywhere.

## Many rows

A list of 80 rows or fewer draws every row. A longer one draws the rows near the view and a screen
each side; each run of rows not drawn is one empty box of their height (measured when last drawn,
else the measured average), so the scroll bar, the headings and the counts are the whole list's
(`features/tasks/window.ts`). The focused row is always drawn, so ↑/↓/Home/End reach every row, and
a row the window reaches for the first time counts as just moved for the settle rule. Only drawn
rows ask for their chat's preview, and a sidebar row on screen asks ahead of them. The browser's
own Find sees only drawn rows, as in a long chat.

## Motion

A row that is answered leaves: it fades over `--duration-exit` and its height closes over
`--duration-exit` with `--ease-out`, but **not while the pointer is over the list**: the space stays,
empty, until the pointer leaves, so the next row never slides under a click. A new row fades in with
`--motion-rise` over `--duration-enter`. Waiting and Working add at the end (oldest first), so
nothing above moves. Reduced motion keeps the fades only; a keyboard-driven answer skips the hold.

## A phone credential

Sees the same page. Allow once and the answer chips stay (a phone answers cards today). Stop stays (a
phone can stop a Bot today). Nothing on the page is admin-only, so nothing is hidden or disabled.
