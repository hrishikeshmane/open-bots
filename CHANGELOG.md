# Changelog

What changed for people using OpenBots, newest first. Contributors: the decisions behind these
are in [docs/build/](docs/build/PLAN.md).

## 0.6.0-alpha.13 (not released yet)

No release has been published yet: this is what the first one will hold. Until it is out, run
OpenBots from a clone ([README](README.md#run-it-from-a-clone)). It's an alpha: an early test
version with rough edges.

### New

- **Install in one step.** A desktop app for Mac (Apple silicon) and Linux (x64 and arm64, `.deb`
  and `.AppImage`), or one line in a terminal (`install.sh`). Setup asks nothing on a healthy
  computer and opens OpenBots in your browser, signed in. `openbots update` moves to a newer
  release, checked against its `SHA256SUMS`, and goes back by itself if the new one doesn't start.
- **Connect Claude from the first screen.** No Claude Code yet? The first screen installs it into
  OpenBots' own folder (never your own Claude settings) and signs you in. The download's signature,
  size and sha256 are checked before it runs.
- **A first Bot that speaks first.** OpenBot says hello, says what it sees on your computer, and
  offers three jobs to start with; one tap sends one. Every new Bot opens with a two-line hello of
  its own, without a model call.
- **Bring in your Claude Code and Codex agents.** On a tap, with counts shown first, your agents
  become Bots and your instructions and memories come along. No credential comes over.
- **Tasks.** One page for everything waiting on you, what each Bot is doing now, and what finished
  today, across every Bot. Answer a short question or allow a short command right on its row.
- **A morning brief and check-ins.** Your primary Bot writes first, only when something is worth
  your time. Both are off until you turn them on.
- **A Bot's own browser, installed for you.** Turn on a Bot's computer in its panel and press
  **Install the browser**: a one-time, checked download. Linux only for now.
- **A fallback model.** Pick one in a Bot's panel. When the Bot's own model can't answer a message
  you sent (a usage limit, a sign-out, an overload or a dropped connection), the fallback answers
  that one message and the chat says so.
- **Settings for how it looks, sounds and notifies.** Five themes (Light, Warm, System, Dark and
  Black), a chat width and a motion choice; quiet hours you set by dragging a line of the day;
  reading voices you can hear, speed and dictation; and one sentence saying whether this week's
  routines should fit in your plan.
- **Group chats are searchable**, and the line under a group chat's composer says who your message
  goes to before you send it.
- **A "New" line** marks where the messages since you last looked begin.
- **Windows through WSL 2.** Install it inside WSL 2 and use it in your Windows browser
  ([On Windows](docs/guide/windows.md)).

### Changed

- **New Bots start on Claude Sonnet 5.5 at Medium effort.** Your own choice in Settings or on a Bot
  still wins; Bots on another model move only when you tap.
- **OpenBots keeps running after a restart by default.** Setup installs a small user service;
  `--no-service` or the switch in Settings › Computer turns it off. The desktop app leaves this
  for you to turn on.
- **A calmer app.** The sidebar, the chat, the Bot panel (Details, Computer, Advanced: every Bot
  setting in one place), the model picker and Settings were redesigned. Replies arrive at a
  reading pace, and a reply that fails says what to do in one step.
- **Avatars.** Our own pixel characters, redrawn finer, with a little shading and grain.
- **Long chats stay fast.** Only the messages near the view are drawn, so scrolling, typing and
  opening a chat of thousands of messages stay quick. **Ctrl+F** (⌘F) in a chat finds text in
  every message.
- **"Group chat"** everywhere you read it, never "room".
- **What every Bot reads was rewritten**, and every template got a clearer voice. Existing Bots
  get the new rules; a template's newer version comes only on your tap, with Undo.

### Fixed

- After a restart, a reply that was cut short keeps its words and offers **Try again**; nothing
  is sent again by itself. "Restarting…" shows only for a restart, never after `openbots stop`.
- Routines and handoffs no longer wait silently behind a question you haven't answered: a handoff
  starts in its own chat, and a routine says it waits for you.
- A message that couldn't be sent keeps its words, even across a reload. A press of **Allow** that
  never reached your computer comes back and says so, instead of looking sent.
- "Sign out others" really signs other browsers out: each browser now has its own key.
- An existing Bot no longer opens as "There's no Bot called …" after a page load.
- The app no longer stops on its first screen when the browser blocks site data.

### Good to know

- **The Mac app isn't signed by Apple yet.** The first time, macOS says "OpenBots" Not Opened:
  click **Done**, not Move to Trash, then **Open Anyway** in System Settings › Privacy & Security.
  `install.sh --app` skips that step.
- **A Bot's own browser works on Linux only.** On a Mac everything else works.
- **On a Mac, a Bot's shell can reach a host once you allow it on a card**; on Linux it has no
  network at all. Either way it can't reach OpenBots itself ([Safety](docs/guide/safety.md)).
- **On stock Ubuntu 24.04** Bots' commands need one AppArmor step, which setup names. OpenBots
  never runs sudo.
- **The phone app is the web app**, added to your Home Screen.
- **Not tried by a person yet:** always-on across a real reboot on Linux, the Linux desktop app on
  a real desktop, the Mac app's menu-bar item, opening at login and global shortcut, an iPhone, and
  Windows 10 or 11. Every test ran against a stand-in model, not a real one.
- **Not on the npm registry.** Releases come from GitHub only.
