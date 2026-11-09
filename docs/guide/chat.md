# Chats, approvals, files and search

## Chat

- Type and press **Enter**. **Shift+Enter** adds a new line. **↑** in an empty box brings back
  your last message.
- While a Bot is working, Enter **steers** it (your message joins the work in progress) where the
  model allows, or **queues** it for after this reply. The send button says which, and
  **Ctrl+Enter** (⌘Enter on a Mac) does the other.
- **Stop** (the square button, or **Ctrl+.**) stops the reply. **Stop all running Bots** in the
  command palette stops every Bot.
- Point at one of your messages (or long-press it on a phone) to quote, copy, react or **Send
  again**; on your last one, **Edit as a new message**. Nothing is taken back: both add a new
  message.
- The Bot's name sits at the top left of its chat. Its **⌄** is the chat menu: the home chat, the
  newest side chats, **New chat** and **All chats…**.
- The panel button at the top right (or **Ctrl+\\**) opens the Bot's panel: what needs you, the
  Bot's screen ("Computer is off" until you turn it on), and its routines. Its gear opens **{Name} settings**:
  Profile, Rules, Apps, Computer, Routines, Memory, Files, Chats, and Notifications and usage.
- The panel's last line says how the Bot acts: "Asks first", or in words what lets it act without
  asking (a saved rule, **Allow edits this session**, a paused app) until you revoke it. Tap it to
  see what.
- Short notices show top-right (on a phone, across the top). Some have an action, like **Undo**.
  They close by themselves.
- Each Bot keeps what it learns in plain files: `MEMORY.md` (its notes) and `USER.md` (about you).
  **Memory** in the Bot's settings shows them, with search and edit.

<img src="../showcase/bot-panel-1440-dark.png" width="620" alt="Chief of Staff's chat with its panel open on the right: a row saying Morning brief failed, its screen (Computer is off), its routines, and Asks first at the foot; the sidebar is a rail of Bot faces">

<img src="../showcase/bot-settings-1440-dark.png" width="620" alt="Chief of Staff settings over the chat: Profile, Rules, Apps, Computer, Routines, Memory, Files, Chats, and Notifications and usage down the side, open at Profile">

## Approvals

<img src="../showcase/approval-card-1440-dark.png" width="620" alt="Docked on the composer: Change files? with the exact file, Deny and Allow once, a ⋯ menu, and View full request">

When a Bot wants to change something, a card docks above the composer with exactly what it will
do (**View full request** shows all of it). It stays there until you answer; with more than one
waiting it says `1/N`, and the composer still works, so you can tell the Bot to do something else.
**Deny** and **Allow once** are always in view; the session and rule choices are under **⋯**:

| Button | Where | What it does |
| --- | --- | --- |
| **Allow once** | on the card | Runs this one request. |
| **Deny** | on the card | Says no. The Bot is told. |
| **Allow this session** | **⋯** | Lets the same kind of request through without a card until the Bot's session ends (after about 30 idle minutes, a restart, or a change to its persona or apps). On a file change it reads **Allow edits this session**. Never offered for app calls. |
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
- **Drafts.** Emails and posts show as drafts with where they go: **Send**, **Edit** (tell the
  Bot what to change) and **Discard** (under **⋯**). A new, outside or look-alike recipient needs
  a tap first, and **View full request** shows everything the call would send.
- **Without a card:** read-only work (listing files, reading its own folder, reading your granted
  apps). Every command shows in the work log ("Worked for 12s ›").
- **Saved rules:** see and revoke them in **Settings › Permissions**, or in the Bot's settings › Rules.
- How rules are matched, and what never qualifies: [Safety](safety.md#the-rules-bots-run-under).

## Side chats

Besides its home chat, a Bot can have more chats: **New chat** in the chat menu (the **⌄** by the
Bot's name). A side chat has the same persona, memory, apps and rules, but doesn't see the home
chat. Rename, archive or delete side chats in **All chats…** (the Bot's settings › Chats); the
home chat can't be archived or deleted.
Deleting a chat removes its messages; what the Bot saved to memory or files stays.

A routine can run in a fresh chat each time, so it doesn't fill the home chat
([Routines](routines.md)).

## Files

- **In:** attach files with **+** in the chat box (up to 25 MB each). They land in the Bot's
  `inbox/` folder, and the message names them. Images also go to the model as images when it
  takes them.
- **Out:** a Bot saves files in its `out/` folder and links them in its reply. They show as file
  cards with **Preview** and **Download**.
- The Bot's **Files** page (and **Files** in the Bot's settings) lists both, newest first,
  with previews for images, PDF, text, Markdown and CSV. Everything else downloads.
- A Bot may keep 200 MB and 300 files in `inbox/`.
- Codex Bots write text files only ([Codex Bots](codex-bots.md)).

## Search

- **Ctrl+K** (⌘K on a Mac) opens the command palette: jump to a Bot, run a command, or search
  messages across every Bot's chats. Put a query in quotes ("invoice") to list only messages.
- **Ctrl+F** (⌘F on a Mac) finds text in the open chat, older messages included.
- **Search** at the top of the sidebar finds Bots and messages as you type. On a phone, use the
  search field on the home screen.
- **?** lists every keyboard shortcut.

## Share a Bot

**Export this Bot…** in the command palette saves it as an `.openbots.json`
file: its persona, starter routines and the apps it works best with, never its memory or secrets.
**Import** on the New Bot page shows a preview with any warnings first. Everything lands paused:
an imported Bot arrives with its routines paused and no apps granted.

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
