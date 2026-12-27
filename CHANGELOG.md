# Changelog

What changed for people using OpenBots, newest first. Contributors: the decisions behind these
are in [docs/build/](docs/build/PLAN.md).

## 0.6.0-alpha.17

- **Fixed: a start on a full disk blamed the server.** `openbots start` waited 2 minutes and said the server "did
  not become healthy". It now says within seconds that the disk is full, and which one. Your chats are kept, and
  OpenBots starts again once there is room.
- **`openbots stop`, `restart` and `uninstall` also end the placeholder process the chat server can leave** (Linux
  with systemd): a `sleep` it starts beside each agent. It did nothing, but stayed until the next start.

## 0.6.0-alpha.16

Built but never published: 0.6.0-alpha.17 is the first release with these changes.

- **Going back a version works after an update that changed your chats' database.** OpenBots copies the database
  before a newer chat server changes it. An update that doesn't come up puts the copy back by itself, and
  `openbots update <older version>` asks first, because messages since the copy are lost. The newer chats are
  kept beside it ([how](docs/guide/install.md#going-back-a-version)). Chats take about twice the disk after
  such an update.
- **An update no longer gives up while a large database is still being changed.**
- **A newer chat server (v0.1.18).** It changes your chats' database the first time it starts, so this update
  makes the copy described above. Your Bots, chats and signed-in browsers stay.
- **Another computer's server, or an outside program, is signed out of your chats.** The new chat server has no
  switch that keeps such links off, so OpenBots ends them as soon as they sign in, and before each start.
  Browsers and phones stay signed in. It is a safeguard, not a wall: give a pairing link or code only to your
  own devices ([more](docs/guide/safety.md#who-holds-a-key-to-the-launcher)).
- **Try again runs the routine when the reply that failed came from a routine's background work.** Before, it
  sent your last message again.
- **Dictation leaves the cursor where you put it** when you move it while you speak.
- **When an app connects, the chat server looks up this computer's own name.** If the name isn't in the
  computer's hosts file, your network's DNS server is asked. Only the name is sent
  ([what leaves your computer](docs/guide/safety.md#what-leaves-your-computer)).
- **Running from a clone needs Node 26.15.1.** An installed OpenBots brings what it needs.

## 0.6.0-alpha.15

- **Fixed: on macOS 27 the desktop app never started and said another program had taken port 4783.** macOS
  gave the app an empty list of open ports. OpenBots now asks a second tool (`lsof`) when that happens. If it
  still can't check who holds its port, it says so (`PORT_UNCHECKED`) and doesn't blame another program.
- **`openbots stop` and `openbots restart` end the sandbox processes Claude Code can leave waiting** (Linux).
  They ran nothing and used almost nothing, but stayed until the computer restarted. One that OpenBots can't
  show is its own is left alone and named.
- **A Bot can't read another computer that is linked to yours.** OpenBots keeps such links off; a Bot is now refused
  even if one is there, whatever its permission level. Codex Bots no longer read this computer's name and settings either.
- **A Codex Bot can't ask for a helper outside the checks.** Its request always came with a card, but one Allow
  would have started a helper that Claude Bots' limits don't cover.

## 0.6.0-alpha.14

- **Fixed: a Codex installed inside `~/.codex` left your Codex sign-in and chats readable to a Codex Bot's
  command.** Codex's own `install.sh` puts it there. Only a command you allowed could read them. Everything
  beside that Codex is now kept from Bots, as it already was for a Codex installed another way.
- **Codex Bots use your own Codex sign-in.** OpenBots links to it and never opens or copies it. A sign-in
  you made for your Bots is still used first. A Codex inside `~/.codex`, or one that keeps its sign-in in
  the system keyring, still needs one for the Bots ([how](docs/guide/codex-bots.md#the-sign-in)).
- **Never signed in is not called signed out.** Setup and `openbots status` say the Bots aren't signed in to
  Claude. Before, they said the sign-in had ended.
- **A group chat member's card is sent to your phone** even when its chat is slow to start.
- **`openbots status` names the version that really runs.** After an update you hadn't restarted into, it
  named the new one. It now says so, and that `openbots restart` switches to it.

## 0.6.0-alpha.13

The first release ([README](README.md#install) has how to install it). It's an alpha: an early test
version with rough edges.

### Installing and updating

- **Install in one step.** A desktop app for Mac (Apple silicon) and Linux (x64 and arm64, `.deb`
  and `.AppImage`), or one line in a terminal (`install.sh`). Setup asks nothing on a healthy
  computer and opens OpenBots in your browser, signed in. `openbots update` moves to a newer
  release, checked against its `SHA256SUMS`, and goes back by itself if the new one doesn't start.
- **A busy computer is not called unsafe.** When the check of the Bots' sandbox tools runs out of
  time, setup, `openbots status`, the first screen and Settings say so, and to run setup again.
  Before, they said Bots' commands can't run safely and named tools to install. Bots still run no
  command until a check has passed.
- **Nothing asks for you while apps are still starting.** Right after an install the account menu
  showed an amber "Check permissions" with an address in it.
- **A calmer first hour.** After the first reply, the offer to bring in your Claude Code and Codex
  work is one quiet line that opens it again. A routine's time in a Bot's panel is never cut off.
  Quiet hours are written in the same clock as every other time.
- **Connect Claude from the first screen.** No Claude Code yet? The first screen installs it into
  OpenBots' own folder (never your own Claude settings) and signs you in. The download's signature,
  size and sha256 are checked before it runs.
- **OpenBots keeps running after a restart by default.** Setup installs a small user service;
  `--no-service` or the switch in Settings › Computer turns it off. The desktop app leaves this
  for you to turn on.
- **Works behind a proxy.** Set `HTTPS_PROXY` (and `NO_PROXY` for hosts you reach directly) and
  OpenBots' own downloads go through it: the server, Claude Code, connected apps, a Bot's browser
  and `openbots update`. Each is still checked by size and sha256. A proxy's password is never
  printed. Set it in `config/host.env` for the always-on service, which doesn't read your shell.
- **An old Codex says so.** With a Codex too old for Codex Bots, setup, `openbots status` and
  Settings › Models and usage say it is too old and how to update it. Before, Codex Bots looked
  ready and every reply failed.
- **Coming from 0.5 keeps your choices.** If you turned Colored bubbles off in 0.5, it stays off:
  Settings › Appearance › Accent reads Neutral. Your Bots and group chats show on the first visit
  after the update, without a reload.
- **Setup is harder to knock over.** Ctrl-C during `openbots setup` says "Setup stopped. Run the
  same command again to carry on.", and the same command carries on. Once setup has started
  OpenBots, the Ctrl-C stops only setup, and it says so: OpenBots keeps running, the same command
  finishes setting it up, and `openbots stop` stops it. Two setups started at once both finish.
- **OpenBots answers while it writes your Bots' safety settings.** With hundreds of Bot folders the
  app and `openbots pair` got no answer for seconds after a start, and after each Bot you made or
  deleted. When OpenBots is up but busy, or still starting, `pair`, `restart` and `status` now say
  that and wait, instead of telling you to start it.
- **A new install no longer says it is busy.** Getting connected apps ready kept OpenBots from
  answering for seconds, and setup could stop at "running but busy". It answers all the way
  through now; if setup does have to wait, its own progress line says so, and `openbots status`
  says what it is waiting for after a second.
- **From a clone, every next step names a command that works.** `npm run setup` ends with
  `openbots setup`, setup ends with `openbots open`, and `npm run install-cli` names your own
  shell's startup file (`~/.zshrc` for zsh, a Mac's own shell).
- **Clearer words in the terminal.** `openbots uninstall` says what it stopped and that the files
  your Bots made are in the folder it would delete. `openbots reset` says how to start again.
  `openbots restart` no longer prints a new pairing link: open tabs reconnect by themselves. A
  download that fails to unpack always says why.
- **The terminal gives you the address you open.** `openbots start` says `OpenBots <version> is
  up:` and the page to open in your browser; `openbots status` says `running: OpenBots <version>
  at` that page, and names each thing that needs you in a sentence. `openbots stop` says
  `OpenBots stopped`. No process numbers; the ports and the engine's version are in
  `openbots status --verbose`.
- **The download size for your system.** The guide says what setup fetches: about 172 MB on
  Linux x64, 164 MB on Linux arm64 and 143 MB on a Mac.
- **Your shell's own startup file.** When `~/.local/bin` isn't on your PATH, setup and
  `install.sh --no-setup` both give the line to add and the file for your shell (a Mac's bash
  reads `~/.bash_profile`; fish gets a line fish can run). Ctrl-C in the one-line installer says
  "Install stopped. Run the same command again to carry on."
- **`openbots tools install` needs no restart.** A running OpenBots gives the Bots the new tools
  within 30 seconds.
- **An old `bubblewrap` of your Linux's own no longer runs your Bots' commands.** Claude Code runs it
  ahead of OpenBots' build, and versions before 0.12.0 have a known flaw. Your Bots' commands are
  refused until it is fixed, and setup prints the one `sudo` step that puts OpenBots' own copy first.
- **Codex Bots are held to the same rule.** On Linux, Codex Bots stop, wherever they were started from,
  while Codex would run their commands in a `bubblewrap` older than 0.12.0. That includes the one Codex
  brings with it. The app and `openbots status` say which file it is and what fixes it.
- **A Codex Bot's file change card checks where the files really go.** A change that first moved to
  another folder, or hid a file's line, could show as inside the Bot's folder and, once you allowed it,
  write outside it or in the Bot's own settings folder. Such a card is Deny only now.
- **A Mac without Apple's command line tools.** `openbots setup`, `openbots status` and the app say
  that a Bot's `git` and `python3` can't run, and to run `xcode-select --install` once. No
  `openbots` command opens Apple's install dialog any more.
- **The desktop app says what to do** when it can't start because a port is taken ("Close the
  program it names, then Try again.") or the disk is full ("Free some space on this computer,
  then Try again.").
- **The code under Connect this browser stays the same** when you make the window narrow and wide
  again, or reload the page. Now and then it changed to another code, and the first one you had
  noted no longer worked.
- **After pairing with the code**, the first screen asks you to connect this browser, instead of
  saying a tool is missing.
- **A settings file cut by a full disk or a crash no longer stops the next start.** OpenBots keeps
  the cut file beside it and starts on its defaults. `openbots status` and Settings › Advanced › Diagnostics
  name that file until you delete it.
- **A full disk is said once**, in the log and in `openbots status`, and OpenBots picks up by itself
  when there is room again.
- **Windows through WSL 2.** Install it inside WSL 2 and use it in your Windows browser
  ([On Windows](docs/guide/windows.md)).
- **`openbots --help` starts with the five commands you use most** (setup, start, open, status,
  stop), and a failing command says its next step once, on the line with its status word.
- **`openbots stop` says "OpenBots stopped" once**, and only once nothing it started still runs.
- **Before setup has finished, `openbots status` says one sentence**: "OpenBots isn't set up on this
  computer yet: `openbots setup` sets it up and opens it". On a stopped install, a missing sign-in
  says `openbots start`, which opens the first screen, not `openbots open`, which needs it running.
- **`npm run setup` on a Node that is too old** says which Node to install, instead of a stack.
  `install.sh --no-setup` names `openbots setup` after the PATH line, so the command it names is found.
- **The desktop app without a network**: when it can't download the chat server, it says to check
  the connection (and a proxy, if you use one), with **Try again**, and shows the one-line installer
  as the other way in.
- **A state folder too deep for the sandbox** is said as that, with the fix: set `OPEN_BOTS_HOME` to
  a shorter folder and run `openbots setup` again. Before, the app offered a tool install that
  couldn't help.
- **A full disk is said everywhere you look.** The app shows "Your computer's disk is full" (or
  "almost full") in a note that stays until there is room; making a Bot says the disk is full instead
  of "something went wrong"; `openbots start`, `stop` and `pair` say "the disk holding … is full" with
  `DISK_FULL`, never a stack.

### Your first Bot

- **A first Bot that speaks first.** OpenBot says hello, says in one short line what it sees ("No
  apps are connected yet. Connect one whenever you like."), and offers three jobs to start with;
  one tap sends one. Every new Bot opens with a two-line hello of its own, without a model call.
- **One offer at a time.** The morning brief offer waits until the bring-in offer is answered, and
  until a reply has gone through, so a first message that failed shows no offer under its error.
  Offers are quiet, so the one filled button on screen is the thing that waits on you.
- **Nothing beside Connect Claude.** While the Connect Claude screen is up, the sidebar shows no
  Connect apps button.
- **One way to sign in.** Settings › Models and usage shows the Connect Claude card while Claude
  needs you, with the terminal way behind **Try another way**. A signed-in Claude.ai row has a quiet
  **Sign in again**.
- **A sign-in that ended gets its button back.** If the Bots' Claude sign-in goes away while
  OpenBots runs, the first screen shows **Connect Claude** again, instead of "Checking your
  sign-in…" for good, and its terminal way names a `claude` that exists.
- **A sign-in Claude refuses is said, not only in the chat.** Settings' Claude row reads
  **Sign-in refused**, the sidebar says **Finish setting up**, and `openbots status` says "the Bots'
  Claude sign-in has ended", until a reply works again or you sign in again. **Sign in** on the
  failed reply opens that row with **Sign in again** ready.
- **When the Bots are turned off on your computer**, a message you send says so ("Your Bots are
  turned off on the computer they run on") and what turns them on, instead of a server error.
- **Bring in your Claude Code and Codex agents.** On a tap, with counts shown first, your agents
  become Bots and your instructions and memories come along. No credential comes over.
- **New Bots start on Claude Sonnet 5.5 at Medium effort.** Your own choice in Settings or on a Bot
  still wins; Bots on another model move only when you tap.

### The chat

- **A calmer app.** The sidebar, the chat, the Bot panel (Details, Computer, Advanced: every Bot
  setting in one place), the model picker and Settings were redesigned. Replies arrive at a
  reading pace, and a reply that fails says what to do in one step.
- **The row under an arriving reply says what is under way now**, not a "Starting" left over from
  its first moment.
- **Long chats stay fast.** Only the messages near the view are drawn, so scrolling, typing and
  opening a chat of thousands of messages stay quick. **Ctrl+F** (⌘F) in a chat finds text in
  every message. A link to a message opens the chat at that reply from the first moment.
- **A "New" line** marks where the messages since you last looked begin. A chat you just read
  opens at its end after a reload, not at an old "New" line over a reply you have seen.
- **Typing stays out of the way.** At the bottom of a chat, a message of three or four lines no
  longer hides the end of the newest reply under the message box. Typing costs the page about a
  third of the work it did.
- **Undo in the message box goes back step by step**, also over a name or command you picked
  from a menu, and never mixes older words into the message. Ctrl+Z right after a send brings the
  sent words back into the box; nothing is sent again. A draft stays when the window gets narrow
  or wide.
- **A typed-out action runs.** `/new routine` or `/start fresh` typed in full and sent with Return
  opens New routine or starts fresh, instead of going to the Bot as a message.
- **Back by itself.** A page left open across `openbots stop` and `openbots start` reconnects a few
  seconds after the start, instead of saying the server isn't answering for a minute or more.
- **A press right after a page opens counts.** The page shows your chats before it has reached
  OpenBots. A message, Try again or a model switch in that moment said "Not sent" or "not connected";
  now it waits for the connection (15 seconds at most) and then goes, once.
- **A chat's address opens with its page**, drawn with the rest of the app, and the Bot panel's
  code comes after the chat, so a chat is ready to type in sooner.
- **Copy buttons** confirm with a quick swap to a check mark instead of a one-frame flicker.
- **A long Bot name** at the top of a chat uses the room beside it before it is cut.
- **A Bot's last line in the sidebar** comes back after you cancel a queued message.
- **Fewer words on cards.** An app's approval card and a draft card name the app once, in the
  chip; why it asked is one tap away in View full request. Every signed-out line says **Connect
  this browser**.
- **Print a chat** and you get the whole conversation loaded so far, as a document: dark ink, no
  sidebar or message box. Copy several messages and the copy says who said what ("You: …").
- **A fallback model.** Pick one in a Bot's panel. When the Bot's own model can't answer a message
  you sent (a usage limit, a sign-out, an overload or a dropped connection), the fallback answers
  that one message and the chat says so.
- **Nothing you wrote is lost.** A message that couldn't be sent keeps its words, even across a
  reload. A file whose upload your computer didn't answer offers **Retry**. After a restart, a
  reply that was cut short keeps its words and offers **Try again**; nothing is sent again by
  itself. "Restarting…" shows only for a restart, never after `openbots stop`.
- **A question or an approval answered in two tabs at once** tells the tab that lost: "Answered
  elsewhere first", with what was decided, never "Try again". Nothing is allowed, denied or sent
  differently.
- **The queue shows what is waiting.** A message in line shows its words, then its file's name (or
  "2 files"). A line held by a restart says "Paused when OpenBots restarted", not "Paused after
  Stop"; press **Resume queue** to send it, as before.
- **A finished reply shows when it finishes.** A reply could keep its working line for up to half a
  minute after it was done.
- **While a fallback model takes over**, the failure card never flashes Try again first.
- **A link to a chat that isn't the Bot's** says so as soon as the app knows ("This chat isn't one
  of …"), not two seconds later.
- **A step that never ran never reads "Ran".** A command or tool something refused before it
  started (a deny rule, OpenBots' guard, a lock-down) reads **Couldn't run** (or Couldn't read,
  Couldn't edit, Couldn't use an app). One that ran and failed still reads **Ran**.
- **Try again on a routine's failed reply runs that routine**, not your last message.
- **An old failure card drops its buttons** once a later reply of the same Bot went through.
- **A delete that fails says so**, with **Retry**, instead of looking done.
- **No "Switched to" line** when nothing switched (it could show two and three times after a restart).
- **A reply is no longer cut off** when OpenBots picks up a new provider setting (such as a new
  folder at the end of your PATH) while the Bot is answering: the change waits for the reply, at most
  10 minutes. A change that takes something away still applies at once.
- **The Bot panel left open shows at once** when the page loads, and its code is fetched as soon as
  the chat is in, not 5 seconds later.
- **A chat page never waits 3 seconds** on the browser's own saved copy: it gives up on it after half
  a second and asks your computer instead.
- **A computer that is slow for a while is waited for.** A page open while OpenBots was slow or stopped
  kept errors in parts of Settings until you reloaded. Now it asks again, connects once OpenBots answers
  within 5 seconds, and reads what failed again. When it takes longer every time, the page can't
  connect, and says so.
- **What you press never happens minutes later.** If OpenBots doesn't answer for 30 seconds, an Allow or
  a change in Settings fails where you see it, and isn't sent afterwards.
- **Dates and times are written in the app's language.** An English browser keeps its own clock
  and date order; any other gets plain English, so a time never mixes another language's digits
  with English words. "Yesterday" and "tomorrow" follow the calendar across a clock change, and a
  chat left open past midnight says "Yesterday" over last night's messages.
- **Search shows a handoff as its card**, not as raw text, and keeps the words it matched.
- **With a keyboard or a screen reader:** a screen reader hears who wrote each message, focus is
  never dropped to the top of the page when a card or a dialog closes, and dim hint lines are
  readable. The Fallback pill says "Fallback model: …", Tasks' buttons no longer read their key
  hint as part of their name ("Stop S"), and after you pick a file to import, Ctrl+Enter installs it
  and Tab carries on from the preview. Sending or cancelling a queued message from the keyboard
  puts you back in the message box, and closing a routine's dialog puts you back on its row.

### Tasks

- **Tasks.** One page for everything waiting on you, what each Bot is doing now, and what finished
  today, across every Bot. Answer a short question or allow a short command right on its row.
- **Tasks stays quick with thousands of rows**, and a long Tasks page scrolls smoothly: the faces
  that come into view during a scroll come alive once it stops.
- **A reply a restart cut short reads "Stopped"** in Done today, as one you stopped does, never
  "Replied", and says it once ("Stopped", not "Stopped · Stopped").
- **Opening Tasks shows no "Just finished"** for something that finished minutes ago. A row that
  arrives while you look still rises in.
- **Offline, Tasks says so.** While your computer can't be reached, an empty Tasks page says
  "Offline · showing what was saved", not that you're all caught up.
- **A routine that failed on the sign-in waits in Tasks** under what needs you, until a later reply
  of that Bot works.

### Routines

- **A morning brief and check-ins.** Your primary Bot writes first, only when something is worth
  your time. Both are off until you turn them on.
- **A paused routine's row says Paused**, so its name fits; its time is in its dialog. A routine
  whose last edit was cut off by a stop says **Unsaved**: open it and save it again.
- **Routines and handoffs no longer wait silently** behind a question you haven't answered: a
  handoff starts in its own chat, and a routine says it waits for you.
- **Clock changes:** a routine set inside the hour a spring clock change skips runs just after it,
  and a routine kept on another time zone runs once on the day your computer's clock repeats an
  hour.
- **Many routines made at once** show as one chip naming three, then how many more.

### Group chats

- **"Group chat"** everywhere you read it, never "room".
- **Group chats are searchable**, and the line under a group chat's composer says who your message
  goes to before you send it.
- **At the most group chats (8)**, New group chat says so first, instead of a form you can't send.
  A new group chat opens ready to type. New group chat keeps its name, what it's for, the Bots you
  picked and the budget if you close it before you make it, until you close the tab.
- **Each group chat keeps its own draft.** Going from one group chat to another no longer carries
  the words you typed over, where Return would have sent them to the wrong group. Today turns
  Yesterday at midnight there too.
- **The @ menu** shows a member's whole name at a large text size.
- **A Bot OpenBots can't keep apart in a group chat is left out, with words**, rather than joining
  with less protection: the group chat says it was skipped and why.

### Bots

- **Avatars.** Our own pixel characters, redrawn finer, with a little shading and grain.
- **What every Bot reads was rewritten**, and every template got a clearer voice. Existing Bots
  get the new rules; a template's newer version comes only on your tap, with Undo.
- **A Bot's own browser, installed for you.** Turn on a Bot's computer in its panel and press
  **Install the browser**: a one-time, checked download. When it can't start because your computer
  lacks a library, it names the library and the command that installs it.
- **A Bot cut off while being made is cleaned up.** If your computer stops right after you press
  Create, the half-made Bot is removed once it's back, and its name is free again.
- **A Bot folder you named like a page** (`new`, `settings`) is listed as a Bot, and the desktop
  app's tray and `openbots://` links open it.
- An existing Bot no longer opens as "There's no Bot called …" after a page load.
- **Connect apps keeps what you typed.** A search, or an address, name or key in Add your own API,
  stayed only until your apps were ready: then the page was drawn anew and it was gone. It stays
  now, also while apps stop and start again, and so do a Bot's app choices you haven't saved. A key
  is still kept only in its field until you add the app.
- **Connect apps no longer changes under your pointer.** The apps and their categories come once,
  together, so the More menu no longer closes by itself just after you open it.
- **Connecting Telegram goes on to pairing** from Telegram's own page in Settings, too: after the
  bot's token was saved there, the window went back to its first step.
- **Up to 400 Bots.** A new Bot past that is refused before anything is made: "You have as many
  Bots as OpenBots can keep safely apart on this computer. Delete a Bot you no longer use, then
  try again." Near the limit, the app warns "No room for another Bot". Bots you already have are
  never removed.
- **The refusal has a way out.** Under those words in New Bot, a template's preview and Import,
  **Delete a Bot you don't use** opens the Delete dialog of the Bot you used least (never your
  primary Bot). The lock-down screen has the same link, and the sidebar says "Too many Bots · Delete
  one".
- **A lock-down lifts by itself** within about 15 seconds after Bot folders are removed by hand
  outside the app, as it already did after a delete in the app.
- **A Bot's app tools work after a restart** with many Bots: when the check that turns them on
  ran out of time at start, it is tried again, instead of leaving them off until the next restart.
- **The Computer tab: Give back** pressed while the Bot's screen is still connecting is no longer
  undone by its first picture.
- **Importing a Bot you already have** starts its name at the next free one ("Travel Planner 2"),
  which you can still change.
- **Git works in a Bot's own folder on a current git** (2.56 and later refused every command
  there). What a Bot can do with git, on Linux and on a Mac, is in
  [Safety](docs/guide/safety.md).
- **On a Mac, a Bot's `git` and `python3`** no longer print "couldn't create cache file" twice
  before their output.
- **A model you pick shows at once.** The Bot panel kept showing the old model, effort or fallback
  until everything was saved. A message you send in that moment waits for the save, so it runs on
  the model you see. If the save fails, the old one comes back and OpenBots says why.
- **The Bot panel's model** reads whole ("Sonnet 5.5 · Medium"), and so do the Computer tab's
  status words. A template that works with one app says "Connect it", not "Connect them".

### Phone

- **The phone app is the web app**, added to your Home Screen.
- **Every control takes a finger.** Tasks' answer chips and Allow once, Send, Copy code, Share and
  Retry are 44 px to a finger. The search palette opens below the notch.
- **A phone held sideways and a touch tablet get finger sizes too**, not desktop ones: menus, the
  sidebar's buttons, headers, inline links and the setup row are 44 px under a finger. With a mouse
  nothing changes.
- **A dialog's button stays on screen on a phone held sideways**: the words scroll under it.
- **At a large text size on a touch screen** nothing is cut: a Bot page's own name in Memory and
  Files stays whole (the Bot's name gives way first), and Memory puts the open file under its list
  when there isn't room beside it. New Bot's model chip is 44 px under a finger.
- **The phone's command palette** shows no Ctrl keys and no Keyboard shortcuts: a phone has no Ctrl
  key.

### Slack and Telegram

- **They keep working past a busy week.** Their files on your computer are trimmed to stay
  readable, oldest finished entries first. Nothing unfinished is trimmed: a post still waiting, a
  reply under way and a message in line all stay. The oldest "via Slack" or "via Telegram" bubbles
  may lose your original words.
- **Slack messages reach your Bot in the order you sent them**, also when one carries a file that
  takes a while to download, and a pairing code you send first is never used up by wrong codes
  other people send after it.

### Settings and look

- **Words follow your text size.** Raise the text size in your browser or your computer's settings
  and the app's words grow with it; the boxes around them grow too. At the default nothing moved.
- **Settings for how it looks, sounds and notifies.** Five themes (Light, Warm, System, Dark and
  Black), a chat width and a motion choice; quiet hours you set by dragging a line of the day;
  reading voices you can hear, speed and dictation; and one sentence saying whether this week's
  routines should fit in your plan.
- **Every filled button is a pill**, one shape everywhere. Settings › Models and usage shows one
  filled button when neither Claude nor Codex is set up: Claude's Connect.
- **Manage devices tells two browsers apart**: one line each, with when each was paired when two
  share a name, and details one tap away.
- **A button that is busy keeps the keyboard's focus** and takes no second press.
- **Plainer words** on Settings' pages, for a Bot that isn't saved yet, and when pairing, a phone
  code or a Bot change fails.
- **Reduced motion is honoured in more places.** With Settings › Motion › Reduced (or your
  computer's own setting), the sidebar's Bots no longer slide when the list re-sorts and an
  answered Tasks row no longer slides the rows below. A jump the app makes for you (to a quoted message, an app
  card, a setting) goes straight there after a key press or with reduced motion, and glides only
  after a click or a tap.
- **Settings › Models and usage draws the same picture every load**: "Checking…" while it finds
  out, then what is true, never a flash of "Not set up" first.
- **Small words are easier to read.** Comments and some colours in a code block in a dark chat,
  "Off" in Models and usage, the shortcuts in the dark palette, and white words on a red button
  (Remove, Discard) are a little stronger, in the same hues.
- The app no longer stops on its first screen when the browser blocks site data.

### Safety and privacy

- **No Bot runs without its safety settings.** If the file with your Bots' sandbox and rules was deleted
  or damaged while OpenBots ran, or moved away and put back, a Bot could still start, without them. Now nothing starts, from a chat,
  a routine, a channel or a group chat, and the chat says why. A deleted file is written again by itself,
  usually within a minute, and so is a rule that makes a Bot ask before an app sends something; for any
  other change of OpenBots' rules, choose Set up. The check adds about a tenth of a second to
  each step a Claude Bot takes.
- **A server that stops takes OpenBots' own keys to it with it.** If the chat server crashed and
  another program on this computer took its port at that moment, it could be sent OpenBots' own key
  to the server, which worked for up to a day. Now each connection is checked before the key is
  sent, and the old key is withdrawn before the server starts again.
- **An open page no longer hands its sign-in to another program.** While the chat server was down,
  a program that took its port got this browser's sign-in from the page's own retries. The page now
  asks OpenBots first and sends nothing unless it proves that its own server is there. If another
  program has the port, the page says so and which command names it. The same goes for the port
  OpenBots itself answers on while it is stopped. Reload pages you had open before the update. This
  doesn't cover everything: an instant between that check and the send, and reloading a page while
  OpenBots is stopped.
- **A browser OpenBots no longer knows says so and connects again.** One unused for 60 days, for
  example, now says "OpenBots doesn't recognize this browser" and offers **Connect this browser**.
  `openbots status` also says when another program answers where OpenBots' own service belongs.
- **A pairing code alone no longer connects a browser on the computer itself.** Use the link
  `openbots pair` prints, or **Connect this browser**. The code still connects another device.
- **"Sign out others" really signs other browsers out**: each browser now has its own key. A
  browser or phone unseen for 60 days is signed out, and its key opens nothing.
- **Calls to OpenBots on your computer never go through a proxy**, even with Node's own proxy
  switch on, and also when the proxy is set in `config/host.env`, so its keys never leave your
  computer.
- **"Sign out others" also signs out a browser that opened a moment before you pressed it.**
- **A press of Allow that never reached your computer** comes back and says so, instead of looking
  sent.
- **A fault inside OpenBots no longer reads as "Can't reach your computer"**: it says something
  went wrong and that `openbots logs` says why.
- **Bots never run without their sandbox.** Claude Code ignores a settings file over 2 MiB, and
  with it every rule that keeps a Bot in its box; with hundreds of Bots, OpenBots' own file could
  pass that size. OpenBots now never writes a file Claude would ignore. Past the limit it locks
  every Bot down instead: a Bot can still answer you, but can't use its tools, and the app and
  setup say "Too many Bots to keep apart". Delete Bots or group chats you no longer use and your
  Bots work again by themselves.
- **A card shows what the Bot's call really does.** Characters that don't show, or that turn text
  around, are spelled out (`⟦U+202E⟧`). A file name with a line break in it stays one line. When a
  link leads a file somewhere else, the card names the real place at that moment. A long web address is shown
  whole, and so is a long draft, which scrolls. When a send carries more than its card shows (a
  second version of the text, a file or a template named by its id, an extra field with words in
  it), you read the full request before **Send** works. A delete or a payment in an app shows
  everything it was given.
- **A Bot's edits stay in its folder while it works in two chats.** A command in one chat could
  swap a folder for a link just as another chat saved a file there, and the file landed outside.
  Edits and commands that run without asking now take turns in a Bot's folder, so a file may be
  saved a moment later while a long command runs. An edit you allow yourself, in the app, on the
  phone or with `openbots answer`, waits for the command too: the card says which one, and you can
  take it back or stop the Bot's work. Keep the page open until then. "Allow edits this session"
  now holds in every tab and on the phone, and every open chat shows it. A helper's edit is saved while the helper works on, and a
  command a subagent runs counts too.
- **Revoke really ends "Allow edits this session".** Before, Revoke took the line in the chat away
  and nothing else: the Bot went on saving edits in its folder without asking until its Claude
  session ended. "Allow this command this session" went further than it said, too: it could allow
  later commands as well, as long as they stayed in the Bot's folder and off new websites, or later
  edits. In two cases files outside the folder were saved without asking: more files in an outside
  folder you had allowed one file in, and, when "Allow edits this session" was pressed again on a
  settings file, files anywhere outside, another Bot's folder included. Now only edits can be allowed for
  the session, the chat always shows it, and after Revoke the next edit asks. Commands and web pages
  have **Allow once** and, where it fits, **Always allow**. Reload pages you had open before the
  update: such a page can still press the old button, and OpenBots then ends that session as soon as
  the Bot's work there is done.
- **"Asks for important things" sees more of the deletes in a Bot's command.** The command is now
  read the way the shell reads it: a delete on a second line, in a loop, or through `bash -c`,
  `env -S`, `find -exec`, `tar --to-command` or `python3 -c` asks, and so do `git checkout` of a
  file, `zip -m` and a file outside the Bot's folder reached through `..` or a link. Before, each
  ran without asking. A command that can't be read, or not quickly, asks too. What a program or a
  script does by itself is not read: `make clean`, a script file, an editor's own delete, or code
  that replaces a file still run without asking, inside the Bot's sandbox.
- **An app's action that starts doing more is stopped.** When a connected app changes one of its
  actions, so that what only changed something now sends, deletes or pays, the action no longer
  goes through on the old setting. The Bot says the app's rules need making again, and nothing is
  sent.
- **On a Mac, a Bot in a group chat can't read your other Bots' memory.** Its shell could read
  their `MEMORY.md` and `USER.md` there; on Linux it never could.

### Left running for days

- OpenBots no longer goes quiet for up to 1.8 s just after it starts (or after Claude Code or
  Codex is installed or updated), while a large file is saved, or each time an open tab reads
  Connect apps' status. A Bot that has used its saved rules thousands of times no longer slows it.
- A page you come back to with Back or Forward no longer keeps its old connections open, so going
  back and forth can't stall the next page.
- **Many OpenBots tabs in one browser work.** From the seventh tab on, Settings and the Bots' lists
  used to wait for ever, because each open tab kept a connection and a browser has six. A tab you
  don't see now lets go of its own and catches up when you come back; the count in its title can be a
  minute old. With more than four in view at once, one says that its updates come late, and why. Tabs
  left open from before this update still hold theirs: reload or close them.
- Opening a Bot's panel no longer freezes OpenBots for a moment. An open tab no longer slowly
  gathers memory, and several tabs in one browser no longer hang on "Connecting to OpenBots…".
- With a chat open, OpenBots uses about a third of the processor time it did.
- The connected-apps log rotates at 10 MB like the others, and a stopped download no longer leaves
  a temporary file behind. A log rotated while something writes to it keeps nearly every line
  written during the rotation.
- Adding or removing a Bot holds OpenBots far less when you have many Bots: with 400 Bots,
  bringing their safety settings up to date takes about 5 s where it took 26 s, and writes the
  same files; saving the Bots' Codex settings holds it for about 0.1 s, not 2. Pairing a phone or a
  browser, and trying Codex's sandbox, no longer hold it either.

### Good to know

- **The Mac app isn't signed by Apple yet.** The first time, macOS says "OpenBots" Not Opened:
  click **Done**, not Move to Trash, then **Open Anyway** in System Settings › Privacy & Security.
  `install.sh --app` skips that step.
- **A Bot's own browser works on Linux only.** It runs inside a locked box made with a Linux-only
  sandbox tool, and the Mac's box isn't built yet. On a Mac everything else works.
- **On a Mac, a Bot's shell can reach a host once you allow it on a card**; on Linux it has no
  network at all. Either way it can't reach OpenBots itself ([Safety](docs/guide/safety.md)).
- **A Bot and git.** A Bot's own folder is never a repository. On Linux it can make one in a
  folder inside it; on a Mac only in its temporary folder ([Safety](docs/guide/safety.md)).
- **Use it on a computer only you use.** If other people have their own accounts on it, one of them
  could get at your OpenBots. We are changing how the browser connects before we recommend it for
  shared computers.
- **On Ubuntu 23.10 and later, Bots run no commands**, and a Bot's own browser doesn't start. They chat,
  edit files in their folder and use apps. The step with `sudo` that setup names lets connected apps
  send, change and delete; commands still don't run after it
  ([why](docs/guide/troubleshooting.md#every-command-a-bot-runs-fails)). OpenBots never runs sudo.
- **On Linux arm64**, Bots run commands only with a `bubblewrap` of 0.12.0 or newer from your
  distribution, or one you build.
- **On Linux, an API key that is only in Claude Code's settings file is not used.** The first screen then
  asks you to connect Claude. Give OpenBots the key instead
  ([how](docs/guide/install.md#set-up-only-if-something-needs-you)).
- **If OpenBots takes more than 5 seconds to answer every time**, for example on a very overloaded
  computer, the page can't connect until it is faster.
- **Not tried by a person yet:** always-on across a real reboot, the Linux desktop app on a real desktop,
  the Mac app's menu-bar item, opening at login and global shortcut, Safari on a
  Mac, an iPhone or an iPad, and Windows 10 or 11. Larger text and finger sizes were checked in
  Chrome at phone and tablet shapes. This version's tests ran against a stand-in model and stand-in
  apps, not a real Claude account (nor a Mac's keychain sign-in), Gmail or Slack.
- **Not on the npm registry.** Releases come from GitHub only.
