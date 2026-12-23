# Chats, approvals, files and search

## Chat

- Type and press **Enter**. **Shift+Enter** adds a new line. **↑** in an empty box brings back
  your last message. What you type is kept per chat, also across a reload.
- **/** opens the chat's menu: its actions first (**Start fresh**, **Tidy up**, **New routine…**,
  **Routines**, **Memory**, **Connect apps…**), then the Bot's own commands and skills (not its
  `/clear` and `/compact`: **Start fresh** and **Tidy up** are those, said in the chat). Typed out
  in full (`/new routine`, `/start fresh`) and **Enter**, an action runs; nothing is sent to the Bot.
- The menu leaves out the Bot's own developer commands that write files outside the chat, show
  folder paths on your computer, or change the Bot's own instructions or settings (such as
  `/heapdump`, `/context`, `/init` and `/config`). Typed out in full, they still go to the Bot as
  before.
- **Ctrl+Z** (⌘Z on a Mac) undoes in the box as in any text field, also over a name or command you
  picked from a menu. Right after a send it brings the sent words back into the box; nothing is
  sent again.
- While a Bot is working, Enter **steers** it (your message joins the work in progress) where the
  model allows, or **queues** it for after this reply. The send button says which, and
  **Ctrl+Enter** (⌘Enter on a Mac) does the other.
- Queued messages wait above the box, each with its words and its files' names. A Stop, a reply
  that failed or a restart pauses them, and the line says which ("Paused after Stop", "Paused
  after an error", "Paused when OpenBots restarted"). **Resume queue** sends them. **Send now**
  or **×** on a queued message, pressed from the keyboard, leaves you in the box.
- **Stop** (the square button, or **Ctrl+.**) stops the reply. **Stop all running Bots** in the
  command palette stops every Bot.
- Point at one of your messages (or long-press it on a phone) to quote, copy, react or **Send
  again**; on your last one, **Edit as a new message**. Nothing is taken back: both add a new
  message.
- Select across several messages and copy: each paragraph starts with who said it ("You: …",
  "Scout: …"). **Print** a chat from the browser's menu and you get the whole conversation loaded
  so far, without the sidebar or the message box.
- A message that couldn't be sent (your computer was out of reach, or its disk was full) stays in
  the chat with **Retry** and **Delete**. Reload the page or open another Bot and its words wait in
  the box instead, above anything you had typed there, until you send or delete them. They are never
  sent by themselves. If the app couldn't tell whether the message reached the Bot, its words come
  back only once the chat shows it didn't. In a group chat a message that didn't go comes back to
  the box at once.
- The Bot's face and name sit in a pill at the top of its chat. Press it, or the round panel
  button at the top right (or **Ctrl+\\**), to open the Bot's panel: everything about this Bot in one
  place. Tap its face to change its look. **Share** in the panel's top bar has **Copy link to this
  chat**, **Export chat**, **Export {Name}…** and **Duplicate…**.
- A small time stamp ("Today 3:38 PM") opens each stretch of messages more than an hour apart.
  Once midnight passes it says "Yesterday 3:38 PM", with no reload. Dates, times and numbers are
  in English, like the rest of the app; a browser set to UK English (or another English) keeps its
  own style, such as a 24-hour clock.
- Open a chat that got messages since you last looked, and a thin **New** line marks where they
  begin. The chat opens there when they run past the screen; **Jump to latest** takes you to the
  end. The line stays while you're in the chat and is gone the next time you open it.
- **Details** has what's waiting for you, its routines, the model and apps it works with, and its
  chats (with **New chat**) and files. **Computer** is its browser. **Advanced** has every setting,
  one row each: Profile, Instructions, Memory, Skills, Helpers, Pages, Permissions, Saved rules,
  Computer, Slack, Telegram, Notifications, Read replies aloud, where it sits in the sidebar, and
  Duplicate, Export, Hide and Delete. A row opens its page; **Back** (or **Esc**) returns.
- **Advanced › Permissions** names the Bot's permission level ("Asks for important things" by
  default). Pick another level for this Bot there. The chat's safety line says the same, with
  the saved rules and **Allow edits this session** that also let it act without asking.
- Short notices show top-right (on a phone, across the top). Some have an action, like **Undo**.
  They close by themselves.
- Each Bot keeps what it learns in plain files: `MEMORY.md` (its notes) and `USER.md` (about you).
  **Advanced › Memory** in the Bot's panel shows them, with search and edit.

<img src="../showcase/bot-panel-1440-dark.png" width="620" alt="Chief of Staff's chat with its panel open on the right, on Details: Waiting for you, Morning brief failed; its routines, one failed and two paused; its model, fallback and apps; its chats and files. Computer and Advanced are the other tabs">

<img src="../showcase/bot-settings-1440-dark.png" width="620" alt="The panel's Advanced tab: Profile, Instructions, Memory, Skills, Helpers and Pages; then Permissions (Asks every time), Saved rules, Its folder and Computer; then Slack, Telegram and Notifications">

## Tasks: everything waiting, working and done today

**Tasks**, at the top of the sidebar (**Alt+T**, ⌥T on a Mac, or **Tasks** in the command
palette), is one page for all your Bots and group chats:

<img src="../showcase/tasks-1440-dark.png" width="620" alt="The Tasks page: Waiting on you, 3: Inbox Triage's answer for Research Analyst, Inbox Triage wanting to run mkdir -p receipts/2026-10 with Allow once and Open, Chief of Staff wanting to edit notes/today.md; Working: Expense Manager, with Stop; Done today: four finished replies">

- **Waiting on you**, oldest first: questions, approvals, sign-ins, handoffs and answers waiting
  for your Send, held channel messages, a reply that asks you something, and a reply that failed.
  Each row names the Bot, says what it needs in one line and how long it has waited. You can
  answer a simple question with one tap, and **Allow once** a command or a file edit, right on the
  row. Anything else opens the chat at its card.
- **Working**: what each Bot is doing now, and for how long, with **Stop**.
- **Done today**: routines that ran (and how they went) and replies that finished since midnight.
  A reply that a Stop or a restart ended early says **Stopped**. A dot marks one you haven't seen.
  A reply that finishes while you're on the page arrives with a check.

The number beside **Tasks** is the rows waiting on you. The tab's title, the app's icon and a push
count something else, the Bots that need you ("2 Bots need you"), so one Bot with two questions is
one there. An answer from one Bot for another counts once in both. A Bot with a card waiting in
any of its chats is marked in the sidebar too, and tapping its row opens that chat. With nothing to show, the page says you're all
caught up; while your computer can't be reached it says it is showing what was saved instead. On the page, **↑**/**↓** move between rows and **Enter** opens one. **A**–**D** pick a
question's option, **Y** is Allow once and **S** is Stop.

## Approvals

<img src="../showcase/approval-card-1440-dark.png" width="620" alt="Docked on the composer: Change files? with the exact file, Deny and Allow once, a ⋯ menu, and View full request">

Each Bot has a permission level that decides which requests need a card. Pick the default for
every Bot, or one Bot's own level, in **Settings › Permissions** (or the Bot's panel):

| Level | Runs without a card | Asks |
| --- | --- | --- |
| **Asks every time** | reads | everything else |
| **Asks for important things** (the default) | reads, web searches and fetches, edits in the Bot's folder, commands in its folder, changes in your apps, saving its own routines, starting helpers | sending, posting, deleting, paying, edits to its persona or settings, commands that reach outside its folder |
| **Acts without asking** | all of the above, plus sends, deletes, persona edits and commands anywhere in the sandbox | payments, edits outside its folder, commands outside the sandbox |

No level lets a Bot read your own passwords and keys, and a Page runs at every level. Levels count
in your chats and in routine runs, for Claude Bots. A Codex Bot asks for every command and file
change. Handoffs, group chats, and Slack or Telegram chats always ask.

When a Bot needs your yes, a card docks above the composer with exactly what it will
do (**View full request** shows all of it, and for an app's call why it asked). It stays there until you answer; with more than one
waiting it says `1/N`, and the composer still works, so you can tell the Bot to do something else.
A question card lists its choices as A, B, C…: press a letter or tap a row. **Something else**, the
last row, opens a field for your own answer.
**Deny** and **Allow once** are always in view; the session and rule choices are under **⋯**:

| Button | Where | What it does |
| --- | --- | --- |
| **Allow once** | on the card | Runs this one request. |
| **Deny** | on the card | Says no. The Bot is told. |
| **Allow edits this session** | **⋯** | On a file change only: later edits in the Bot's folder are saved without a card, in this chat. The chat says so above the composer, with **Revoke**. It ends when you revoke it or stop the Bot, a few quiet minutes after its last reply, when you change its model, persona or apps, and when OpenBots restarts. Files outside its folder and its own persona and settings files are never covered. |
| **Always allow** | **⋯** | Saves one exact rule for this Bot: one simple file command in its folder (`mkdir`, `touch`, `cp`, `mv`, `rm` or `rmdir`), one file, one website, or one internal email address. Matching requests then run with "Allowed by rule" in the chat. Claude Bots only. |
| **Allow next time** | the closed card, in the chat | Shown instead of Always allow on a card that closed (after a Stop or a restart): saves the same rule, runs nothing now. |

- **Deny and send.** While only approvals or drafts wait, the composer says **Deny and redirect
  _Bot_…**. Enter then denies them and sends your message into the work in progress, so "no, do X
  instead" is one step. It never allows anything, and it leaves a file change that **Allow edits
  this session** is about to allow. If a new card or question comes in while it denies, or you
  keep typing, your message isn't sent and your words stay in the box; the cards it already
  denied stay denied. On a phone a line above the box says "Sending denies the waiting request"
  once you type. **Ctrl+Enter** (⌘Enter on a Mac) queues the message behind the cards instead. A question or a password request is never answered for you: with one
  waiting, your message waits until you answer it. This is only you, in the chat: a card nobody
  is there for (a routine's, a Slack or Telegram chat's) is a separate case, declined after a while.
- **Answered elsewhere.** If another tab, your phone or a saved rule answered a card first, yours
  closes with a notice, "Answered elsewhere first": the chat shows what was decided.
- **Drafts.** Emails and posts show as drafts with where they go: **Send**, **Edit** (tell the
  Bot what to change) and **Discard** (under **⋯**). A new, outside or look-alike recipient needs
  a tap first, and **View full request** shows everything the call would send. When a call carries
  something its card doesn't show (a second version of the text, an attachment, a file named by its
  id), the card says what and you open the full request before **Send** works.
- **Nothing hidden.** Characters that don't show are spelled out on a card, like `⟦U+200B⟧`. When a
  link leads a file somewhere else than its path says, the card adds "A link in this path leads to"
  and the real place.
- **Without a card:** read-only work (listing files, reading its own folder, reading your granted
  apps) at every level, and whatever else the Bot's level runs. Every command shows in the work log
  ("Worked for 12s ›"), and a request its level allowed says so in the chat.
- **"Couldn't run".** A step in the work log that reads **Couldn't run** (or **Couldn't read**,
  **Couldn't edit**, **Couldn't use** an app) never started: something refused it before it ran, such
  as a deny rule, OpenBots' own guard, or a lock-down when there are more Bots than OpenBots can keep
  apart ([Troubleshooting](troubleshooting.md#common-problems)). A card you denied reads **Declined**.
  A command that ran and failed reads **Ran**, with what it printed. Nothing is retried by itself:
  tell the Bot what to do instead.
- **Saved rules:** see and revoke them in **Settings › Permissions › Allow without asking**, or in the Bot's panel › Advanced › Saved rules.
- How rules are matched, and what never qualifies: [Safety](safety.md#the-rules-bots-run-under).

## Side chats

Besides its home chat, a Bot can have more chats. To start one, press the Bot's name at the top of
its chat to open its panel, then **Details › Chats** and **+** (with only the home chat, the row
reads **New chat**). Inside a side chat, the **⌄** by its title also has **New chat**. A side chat
has the same persona, memory, apps and rules, but doesn't see the home chat. Rename, archive or
delete side chats in the same **Chats** list (**All chats…** in a side chat's **⌄** menu); the home
chat can't be archived or deleted.
Deleting a chat removes its messages; what the Bot saved to memory or files stays.
A link to a chat that isn't the Bot's (deleted, or mistyped) says "This chat isn't one of
_Bot_'s. It may have been deleted." as soon as the app knows, with **Open the home chat**.

A routine can run in a fresh chat each time, so it doesn't fill the home chat
([Routines](routines.md)).

## Helpers and Pages

Claude Bots only.

- **Helpers.** A Bot can hand part of a task to a helper: another session in the Bot's own folder,
  started from your chat or a routine run. A chip above the composer says how they're doing and
  opens a list with each one's status and **Stop**. Stopping the Bot stops its helpers too. A
  helper's cards dock in the Bot's chat. A Bot runs at most 3 helpers at once and starts at most
  24 a day, and a helper can't start another.
- **Pages.** A Bot can show a Page in its chat: a report or a dashboard it made. A Page's images
  must be files in the Bot's own folder. **Library** in the Bot's panel lists its Pages, newest
  first, and opens each one in a new tab, with no network.

## Files

- **In:** attach files with **+** in the chat box (up to 25 MB each). They land in the Bot's
  `inbox/` folder, and the message names them. A picture shows in your message as the picture
  (tap it to open it); other files show as cards. Images also go to the model as images when it
  takes them.
- **Out:** a Bot saves files in its `out/` folder and links them in its reply. They show as file
  cards with **Preview** and **Download**.
- The Bot's **Files** page (and **Files** in the Bot's panel) lists both, newest first,
  with previews for images, PDF, text, Markdown and CSV. Everything else downloads.
- A Bot may keep 200 MB and 300 files in `inbox/`.
- Codex Bots write text files only ([Codex Bots](codex-bots.md)).

## Search

- **Ctrl+K** (⌘K on a Mac) opens the command palette: jump to a Bot, run a command, or search
  messages across every Bot's chats. Put a query in quotes ("invoice") to list only messages.
- **Ctrl+F** (⌘F on a Mac) finds text in the open chat, older messages included.
  In a long chat, use it rather than the browser's own Find (from the browser's menu): the
  browser only sees the messages near where you are.
- **Search** at the top of the sidebar finds Bots, group chats (by name) and messages, in Bots' chats
  and in group chats, as you type. **See all results** opens the Search page with every match. A
  group chat match opens the group chat at that message. On a phone, use the search field on the
  home screen.
- **?** lists every keyboard shortcut. On a phone the command palette shows no keys.

## Share a Bot

**Export this Bot…** in the command palette saves it as an `.openbots.json`
file: its persona, starter routines and the apps it works best with, never its memory or secrets.
**Import** on the New Bot page shows a preview with any warnings first. Everything lands paused:
an imported Bot arrives with its routines paused and no apps granted. Import a Bot you already
have and the preview names it with the next free name ("Travel Planner 2"); change it there if you
like.

- **Knowledge files.** A shared Bot can bring reference notes. You read them in the preview, and
  they land in the Bot's `knowledge/` folder, checked against the file's digests. They are never
  its memory.
- **Teams.** Import also takes OpenMausBot and BotMRR team files (up to 20 Bots each). Open each
  member in the preview, with its routines and apps, before **Install N Bots** turns on.

**Signed files.** `openbots sign <file> --github <you>` adds your SSH signature (OpenSSH 8.0 or
newer). When a signed file names a GitHub account, the preview asks GitHub for that account's
public SSH signing keys (`api.github.com/users/<name>/ssh_signing_keys`). That request tells GitHub
your IP address and the name being checked; nothing else is sent, and the answer is kept for
5 minutes. "Key listed on @name's GitHub" means only that the account lists the key. It doesn't
prove who holds the key today, and an account that was renamed or deleted can be taken over.
