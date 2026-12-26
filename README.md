<img src="assets/icon.svg" width="64" height="64" alt="">

# OpenBots

**A free, open-source alternative to Grok Bot, Meta Muse and OpenAI Dots.**

<p>
  <img src="docs/showcase/web-chat-approval-1440-dark.png" height="380" alt="OpenBots on a desktop: the sidebar has Tasks with 3 waiting, then six Bots in Daily, Personal and Work, each with its face, its last line and the time; Chief of Staff's chat shows a short list of what to read this week, then today's plan as a table, and a card on the composer asks to change notes/today.md, with Deny and Allow once">
  <img src="docs/showcase/phone-home-390-dark.png" height="380" alt="The phone home: Tasks with 3 waiting, three pinned Bots as large faces with a dot that says they need you, then Expense Manager working, Travel Planner and Project Tracker with their last messages">
</p>

AI Bots that run on your own computer.
Each Bot has its own job, memory and apps, and on Linux its own browser.
There's no OpenBots subscription. Bots run on the Claude Code or Codex subscription you already have.
Already use Claude Code? OpenBots uses that sign-in.
A desktop app for Mac and Linux, a web app that installs on your phone, and a CLI, all included. On Windows it runs through WSL 2 (tried on GitHub's Windows Server runner, not yet by a person on Windows 11).

## Install

**No release is published yet.** The downloads and the one-line installer below work from the first
release on; until then they find nothing to install. To try OpenBots today, run it from a clone of
this repository: [Run it from a clone](#run-it-from-a-clone).

**Desktop app.** Download it and open it. It needs nothing else installed.

| | |
| --- | --- |
| Mac (Apple silicon) | [Download for Mac](https://github.com/hrishikeshmane/open-bots/releases) (`.dmg`) |
| Linux | [Download for Linux](https://github.com/hrishikeshmane/open-bots/releases) (`.deb` for Debian and Ubuntu, `.AppImage` for the rest; x64 and arm64) |
| Windows | No app yet: install it in a terminal inside WSL 2, and use it in your Windows browser ([On Windows](docs/guide/windows.md)) |

**In a terminal**, on a server or a computer without a desktop:

```sh
curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh
```

It takes about a minute. At a desktop it then opens OpenBots in that computer's browser, signed in. Over SSH, or on a server with no desktop, it prints a one-time sign-in link instead: from your own computer, `openbots connect you@your-server` opens it there ([without installing OpenBots there too](docs/guide/install.md#from-your-laptop)). Later, `openbots update` moves to the newest release.

Your Bots run on your Claude plan. If [Claude Code](https://code.claude.com/) isn't signed in on this computer yet, the first screen connects Claude for you.
Use Codex and not Claude? The first screen shows the steps (**Use it instead?**): sign Codex in once for your Bots (`CODEX_HOME=~/.openbots/codex-bots codex login` in a terminal), press **Not now**, then make a Bot with **New Bot › Start blank** and pick **Bots (Codex)**. [Codex Bots](docs/guide/codex-bots.md)
The Mac app isn't signed by Apple yet, so the first time macOS says "OpenBots" Not Opened: click **Done**, not Move to Trash, then **Open Anyway** in System Settings › Privacy & Security ([step by step](docs/guide/install.md#open-it-on-a-mac)). Or install the app from a terminal, which skips that: `curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh -s -- --app`.
Everything else is in [Install in detail](docs/guide/install.md).

### Run it from a clone

Until the first release, this is the way in. You need git, Node 26.14.0 (the version in `.nvmrc`)
and corepack, on Linux or a Mac:

```sh
git clone https://github.com/hrishikeshmane/open-bots && cd open-bots
npm install -g corepack   # Node 26 doesn't include it; it brings pnpm
npm run setup             # a few minutes the first time
npm run build
npm run install-cli       # puts `openbots` in ~/.local/bin, running this clone
export PATH="$HOME/.local/bin:$PATH"   # for this terminal, if install-cli says it isn't on your PATH (a Mac's isn't)
openbots setup            # downloads the chat server once, then opens OpenBots, signed in
```

install-cli names the file to put that `export` line in, so new terminals find `openbots` too.

It keeps its data in `~/.openbots`, as an installed copy does, and `openbots stop`, `start` and
`status` work as in [Commands](docs/guide/commands.md). `git pull`, then `npm run setup`, `npm run build` and `openbots setup` again,
moves it to the newest code. More in [From a checkout](docs/guide/install.md#from-a-checkout); to
work on OpenBots itself, see [Contributing](CONTRIBUTING.md).

### Before you install

OpenBots 0.6.0-alpha.13 is an early test version (an alpha), with rough edges.

- **Use it on a computer only you use.** If other people have their own accounts on it, one of them could get at your OpenBots. We are changing how the browser connects before we recommend it for shared computers.
- **On Ubuntu 23.10 and later, Bots run no commands.** They chat, edit files and use apps. Ubuntu's own protection stops the sandbox their commands need ([why](docs/guide/troubleshooting.md#every-command-a-bot-runs-fails)).

[The testing guide](docs/beta.md) has the rest of what doesn't work yet, and how to report a problem.

## What you can do

- Chat with your Bots on your computer or phone. [Chats](docs/guide/chat.md)
- Connect about 1,800 apps, like Gmail, Notion and Linear. [Connected apps](docs/guide/connectors.md)
- Give a Bot its own browser (on Linux today, not yet on a Mac or on Ubuntu as it ships). [A Bot's own browser](docs/guide/computer.md)
- Run jobs on a schedule. [Routines](docs/guide/routines.md)
- See what needs you, what's working and what's done, across every Bot. [Tasks](docs/guide/chat.md#tasks-everything-waiting-working-and-done-today)
- Put several Bots in one group chat. [Group chats](docs/guide/rooms.md)
- Use OpenBots from your phone or laptop. [Your phone](docs/guide/remote-access.md)

Bots ask before they send, delete or pay, and your data stays on your machine. [Safety](docs/guide/safety.md)

## More

[All guides](docs/guide/README.md) · [Commands](docs/guide/commands.md) · [Troubleshooting](docs/guide/troubleshooting.md) · [FAQ](docs/guide/faq.md) · [Contributing](CONTRIBUTING.md)

## Showcase

**Everything that needs you, on one page.** Tasks lists what waits on you, what each Bot is doing now, and what finished today. Allow a command right on its row.

<img src="docs/showcase/tasks-1440-dark.png" width="720" alt="The Tasks page: Waiting on you, 3: Inbox Triage's answer for Research Analyst, Inbox Triage wanting to run mkdir -p receipts/2026-10 with Allow once and Open, Chief of Staff wanting to edit notes/today.md; Working: Expense Manager, with Stop; Done today: the Bots' finished replies">

**Start from a template.** Pick one of 14, or start your own.

<img src="docs/showcase/new-bot-templates-1440-dark.png" width="600" alt="The New Bot dialog: Import, a search box, categories from Work to Personal, the model the Bot runs on, then templates such as Chief of Staff, Inbox Triage, Expense Manager, Research Analyst, Meeting Prep and Project Tracker">

**Everything about a Bot, beside its chat.** Three tabs: Details (what needs you, its routines, its model and apps), Computer and Advanced.

<img src="docs/showcase/bot-panel-1440-dark.png" width="720" alt="Chief of Staff's chat with its panel open: Details, Computer and Advanced tabs; Waiting for you, Morning brief failed; its routines, one failed and two paused; its model, Claude Sonnet 5.5 at Medium, no fallback, and its apps, chats and files">

**Connect about 1,800 apps.** Search, browse by category, and sign in once.

<img src="docs/showcase/connect-apps-1440-light.png" width="720" alt="Connect apps in the light theme: a search box, categories, Recommended for you (Gmail, Google Calendar, Notion, Linear, Slack, Google Drive) with their own icons, then apps by category, such as Email and chat and Calendar">

**A Bot asks for the app it needs.** It says why, and nothing is given until you choose.

<img src="docs/showcase/connect-01b-app-request-card-1440-light.png" width="600" alt="Expense Manager asks for Gmail in its chat: why it wants it, that it asks to read only, and a Give Expense Manager Gmail button">

**Several Bots in one group chat.** Two to six Bots. Mention one, or let the lead answer.

<img src="docs/showcase/room-1440-dark.png" width="720" alt="A group chat called Offsite: Research Analyst and Expense Manager answer a question about Lisbon in turn, then Chief of Staff, the lead, answers the messages that name nobody">

**Bots hand work to each other.** The answer waits for you before it goes back.

<img src="docs/showcase/handoff-02-answer-waits-1440-dark.png" width="600" alt="Research Analyst handed a task to Inbox Triage; Inbox Triage's draft email to Ana waits, with Keep here and Send back to Research Analyst">

**A friendly first run.** Your first Bot, OpenBot, speaks first, says what it sees, and offers three jobs to start with: one tap sends one.

<img src="docs/showcase/openbot-first-run-1440-dark.png" width="600" alt="OpenBot's first run: Hi, I'm OpenBot, an assistant that runs on your own computer; a line saying no apps are connected yet; a card asking What should I take on first? with three starter jobs and I'll type my own; then an offer to bring in your Claude Code or Codex agents">

**Make it yours.** Five looks (Light, Warm, System, Dark and a true Black), how wide the chat gets, and how much things move.

<img src="docs/showcase/settings-appearance-1440-warm.png" width="720" alt="Settings, General, in the Warm theme: Bring in from Claude Code and Codex; your name, Alex, with What your Bots call you on openbots-demo; the five theme tiles, Light, Warm, System, Dark and Black, with Warm chosen; then Chat width">

**On your phone.** A chat with a card to approve, and a group chat.

<p>
  <img src="docs/showcase/phone-chat-approval-390-dark.png" width="300" alt="Chief of Staff's chat on a phone: today's plan, then a card asking to change notes/today.md, with large Allow once and Deny buttons and a ⋯ for the rest">
  <img src="docs/showcase/phone-room-390-dark.png" width="300" alt="The Offsite group chat on a phone: Research Analyst and Expense Manager answer about Lisbon, then Chief of Staff">
</p>
