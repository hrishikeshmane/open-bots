# Changelog

What changed for people using OpenBots, newest first. Contributors: the decisions behind these
are in [docs/build/](docs/build/PLAN.md).

## 0.6.0-alpha.13 (not released yet)

No release has been published yet: this is what the first one will hold. Until it is out, run
OpenBots from a clone ([README](README.md#run-it-from-a-clone)). It's an alpha: an early test
version with rough edges.

### Installing and updating

- **Install in one step.** A desktop app for Mac (Apple silicon) and Linux (x64 and arm64, `.deb`
  and `.AppImage`), or one line in a terminal (`install.sh`). Setup asks nothing on a healthy
  computer and opens OpenBots in your browser, signed in. `openbots update` moves to a newer
  release, checked against its `SHA256SUMS`, and goes back by itself if the new one doesn't start.
- **Connect Claude from the first screen.** No Claude Code yet? The first screen installs it into
  OpenBots' own folder (never your own Claude settings) and signs you in. The download's signature,
  size and sha256 are checked before it runs.
- **OpenBots keeps running after a restart by default.** Setup installs a small user service;
  `--no-service` or the switch in Settings › Computer turns it off. The desktop app leaves this
  for you to turn on.
- **Works behind a proxy.** Set `HTTPS_PROXY` (and `NO_PROXY` for hosts you reach directly) and
  OpenBots' own downloads go through it: the server, Claude Code, connected apps, a Bot's browser
  and `openbots update`. Each is still checked by size and sha256. A proxy's password is never
  printed.
- **An old Codex says so.** With a Codex too old for Codex Bots, setup, `openbots status` and
  Settings › Models and usage say it is too old and how to update it. Before, Codex Bots looked
  ready and every reply failed.
- **Coming from 0.5 keeps your choices.** If you turned Colored bubbles off in 0.5, it stays off:
  Settings › Appearance › Accent reads Neutral.
- **Setup is harder to knock over.** Ctrl-C during `openbots setup` says "Setup stopped. Run the
  same command again to carry on.", and the same command carries on. Two setups started at once
  both finish.
- **From a clone, every next step names a command that works.** `npm run setup` ends with
  `openbots setup`, setup ends with `openbots open`, and `npm run install-cli` names your own
  shell's startup file (`~/.zshrc` for zsh, a Mac's own shell).
- **Clearer words in the terminal.** `openbots uninstall` says what it stopped and that the files
  your Bots made are in the folder it would delete. `openbots reset` says how to start again.
  `openbots restart` no longer prints a new pairing link: open tabs reconnect by themselves. A
  download that fails to unpack always says why.
- **A settings file cut by a full disk or a crash no longer stops the next start.** OpenBots keeps
  the cut file beside it and starts on its defaults. `openbots status` and Settings › Advanced › Diagnostics
  name that file until you delete it.
- **A full disk is said once**, in the log and in `openbots status`, and OpenBots picks up by itself
  when there is room again.
- **Windows through WSL 2.** Install it inside WSL 2 and use it in your Windows browser
  ([On Windows](docs/guide/windows.md)).

### Your first Bot

- **A first Bot that speaks first.** OpenBot says hello, says in one short line what it sees ("No
  apps are connected yet. Connect one whenever you like."), and offers three jobs to start with;
  one tap sends one. Every new Bot opens with a two-line hello of its own, without a model call.
- **One offer at a time.** The morning brief offer waits until the bring-in offer is answered, and
  until a reply has gone through, so a first message that failed shows no offer under its error.
  Offers are quiet, so the one filled button on screen is the thing that waits on you.
- **Nothing beside Connect Claude.** While the Connect Claude screen is up, the sidebar shows no
  Connect apps button.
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
- **A "New" line** marks where the messages since you last looked begin.
- **Print a chat** and you get the whole conversation loaded so far, as a document: dark ink, no
  sidebar or message box. Copy several messages and the copy says who said what ("You: …").
- **A fallback model.** Pick one in a Bot's panel. When the Bot's own model can't answer a message
  you sent (a usage limit, a sign-out, an overload or a dropped connection), the fallback answers
  that one message and the chat says so.
- **Nothing you wrote is lost.** A message that couldn't be sent keeps its words, even across a
  reload. A file whose upload your computer didn't answer offers **Retry**. After a restart, a
  reply that was cut short keeps its words and offers **Try again**; nothing is sent again by
  itself. "Restarting…" shows only for a restart, never after `openbots stop`.
- **A question answered in two tabs at once** tells the tab that lost: "Answered elsewhere first",
  with the answer that was used.
- **Dates and times are written in the app's language.** An English browser keeps its own clock
  and date order; any other gets plain English, so a time never mixes another language's digits
  with English words. "Yesterday" and "tomorrow" follow the calendar across a clock change.
- **Search shows a handoff as its card**, not as raw text.
- **With a keyboard or a screen reader:** a screen reader hears who wrote each message, focus is
  never dropped to the top of the page when a card or a dialog closes, and dim hint lines are
  readable.

### Tasks

- **Tasks.** One page for everything waiting on you, what each Bot is doing now, and what finished
  today, across every Bot. Answer a short question or allow a short command right on its row.
- **Tasks stays quick with thousands of rows.**
- **Offline, Tasks says so.** While your computer can't be reached, an empty Tasks page says
  "Offline · showing what was saved", not that you're all caught up.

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
  A new group chat opens ready to type.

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

### Phone

- **The phone app is the web app**, added to your Home Screen.
- **Every control takes a finger.** Tasks' answer chips and Allow once, Send, Copy code, Share and
  Retry are 44 px to a finger. The search palette opens below the notch.

### Slack and Telegram

- **They keep working past a busy week.** Their files on your computer are trimmed to stay
  readable, oldest finished entries first. Nothing unfinished is trimmed: a post still waiting, a
  reply under way and a message in line all stay. The oldest "via Slack" or "via Telegram" bubbles
  may lose your original words.

### Settings and look

- **Settings for how it looks, sounds and notifies.** Five themes (Light, Warm, System, Dark and
  Black), a chat width and a motion choice; quiet hours you set by dragging a line of the day;
  reading voices you can hear, speed and dictation; and one sentence saying whether this week's
  routines should fit in your plan.
- **Every filled button is a pill**, one shape everywhere.
- **Manage devices tells two browsers apart**: one line each, with when each was paired when two
  share a name, and details one tap away.
- **Plainer words** on Settings' pages, for a Bot that isn't saved yet, and when pairing, a phone
  code or a Bot change fails.
- The app no longer stops on its first screen when the browser blocks site data.

### Safety and privacy

- **"Sign out others" really signs other browsers out**: each browser now has its own key. A
  browser or phone unseen for 60 days is signed out, and its key opens nothing.
- **Calls to OpenBots on your computer never go through a proxy**, even with Node's own proxy
  switch on, so its keys never leave your computer.
- **A press of Allow that never reached your computer** comes back and says so, instead of looking
  sent.
- **A fault inside OpenBots no longer reads as "Can't reach your computer"**: it says something
  went wrong and that `openbots logs` says why.

### Left running for days

- Opening a Bot's panel no longer freezes OpenBots for a moment. An open tab no longer slowly
  gathers memory, and several tabs in one browser no longer hang on "Connecting to OpenBots…".
- With a chat open, OpenBots uses about a third of the processor time it did.
- The connected-apps log rotates at 10 MB like the others, and a stopped download no longer leaves
  a temporary file behind.

### Good to know

- **The Mac app isn't signed by Apple yet.** The first time, macOS says "OpenBots" Not Opened:
  click **Done**, not Move to Trash, then **Open Anyway** in System Settings › Privacy & Security.
  `install.sh --app` skips that step.
- **A Bot's own browser works on Linux only.** It runs inside a locked box made with a Linux-only
  sandbox tool, and the Mac's box isn't built yet. On a Mac everything else works.
- **On a Mac, a Bot's shell can reach a host once you allow it on a card**; on Linux it has no
  network at all. Either way it can't reach OpenBots itself ([Safety](docs/guide/safety.md)).
- **On stock Ubuntu 24.04** Bots' commands need one AppArmor step, which setup names. OpenBots
  never runs sudo.
- **Not tried by a person yet:** always-on across a real reboot on Linux, the Linux desktop app on
  a real desktop, the Mac app's menu-bar item, opening at login and global shortcut, an iPhone, and
  Windows 10 or 11. Every test ran against a stand-in model, not a real one.
- **Not on the npm registry.** Releases come from GitHub only.
