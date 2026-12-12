<img src="assets/icon.svg" width="64" height="64" alt="">

# OpenBots

**A free, open-source alternative to Grok Bot, Meta Muse and OpenAI Dots.**

<p>
  <img src="docs/showcase/web-chat-approval-1440-dark.png" height="380" alt="OpenBots on a desktop: a sidebar with Search, four Bots with the time of their last message and your name at the bottom; Chief of Staff's chat with today's plan as a table, and a card docked on the composer asking to change notes/today.md, with Deny and Allow once">
  <img src="docs/showcase/phone-home-390-dark.png" height="380" alt="The phone home: pinned Chief of Staff, Inbox Triage and Research Analyst, then Expense Manager with its last message">
</p>

AI Bots that run on your own computer.
Each Bot has its own job, memory and apps, plus browser use and computer use.
There's no OpenBots subscription. Bots run on the Claude Code or Codex subscription you already have.
Mobile app, desktop app, web app and CLI, all included.

## Install

**Desktop app.** Download it and open it. It needs nothing else installed.

| | |
| --- | --- |
| Mac (Apple silicon) | [Download for Mac](https://github.com/hrishikeshmane/open-bots/releases) (`.dmg`) |
| Linux | [Download for Linux](https://github.com/hrishikeshmane/open-bots/releases) (`.deb` for Debian and Ubuntu, `.AppImage` for the rest; x64 and arm64) |

**In a terminal**, on a server or a computer without a desktop:

```sh
curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh
```

It takes about a minute and opens OpenBots in your browser. Later, `openbots update` moves to the newest release.

Your Bots run on your Claude plan. Already use [Claude Code](https://code.claude.com/)? OpenBots uses its sign-in. If not, the first screen connects Claude for you.
The Mac app isn't signed by Apple yet, so macOS asks before it opens: [what to click](docs/guide/install.md#the-desktop-app).
Everything else is in [Install in detail](docs/guide/install.md).

OpenBots 0.6.0-alpha.13 is a private beta. Testing it? Start with [the beta guide](docs/beta.md).

## What you can do

- Chat with your Bots on your computer or phone. [Chats](docs/guide/chat.md)
- Connect about 1,800 apps, like Gmail, Notion and Linear. [Connected apps](docs/guide/connectors.md)
- Give a Bot its own browser (on Linux today, not yet on a Mac). [A Bot's own browser](docs/guide/computer.md)
- Run jobs on a schedule. [Routines](docs/guide/routines.md)
- Put several Bots in one chat. [Rooms](docs/guide/rooms.md)
- Use OpenBots from your phone or laptop. [Your phone](docs/guide/remote-access.md)

Bots ask before they send, delete or pay, and your data stays on your machine. [Safety](docs/guide/safety.md)

## More

[All guides](docs/guide/README.md) · [Commands](docs/guide/commands.md) · [Troubleshooting](docs/guide/troubleshooting.md) · [FAQ](docs/guide/faq.md) · [Contributing](CONTRIBUTING.md)

## Showcase

**Connect about 1,800 apps.** Search, browse by category, and sign in once.

<img src="docs/showcase/connect-apps-1440-light.png" width="720" alt="Connect apps: a search box, categories, Recommended apps with their icons, then every app A to Z">

**A Bot asks for the app it needs.** It says why, and nothing is given until you choose.

<img src="docs/showcase/connect-01b-app-request-card-1440-light.png" width="720" alt="Expense Manager asks for Gmail in its chat: why it wants it, that it asks to read only, and a Give Expense Manager Gmail button">

**Start from a template.** Pick one of 14, start blank, or describe the Bot you want.

<img src="docs/showcase/new-bot-templates-1440-dark.png" width="720" alt="New Bot: a search box, categories, fourteen templates such as Chief of Staff, Inbox Triage and Travel Planner, then Start blank, New room and Describe the Bot you want">

**Make each Bot your own.** Its job, rules and personality, plus its apps, computer, routines, memory and files.

<img src="docs/showcase/bot-settings-1440-dark.png" width="720" alt="Chief of Staff settings, on Profile: name, role, what it does, its operating rules and its soul; the side menu lists Rules, Apps, Computer, Routines, Memory, Files, Chats, and Notifications and usage">

**Everything about a Bot, one click away.** Its routines, its computer and what needs you, beside the chat.

<img src="docs/showcase/bot-panel-1440-dark.png" width="720" alt="Chief of Staff's chat with today's plan as a table and a card asking to change notes/today.md; the panel beside it shows a failed Morning brief, the Bot's computer (off) and its routines">

**Several Bots in one chat.** A room holds 2 to 6 Bots. Mention one, or let the lead answer.

<img src="docs/showcase/room-1440-dark.png" width="720" alt="A room called Offsite: Research Analyst and Expense Manager answer a question about Lisbon, then Chief of Staff, the lead, works on the next one">

**Bots hand work to each other.** The answer waits for you before it goes back.

<img src="docs/showcase/handoff-02-answer-waits-1440-dark.png" width="720" alt="Research Analyst hands a task to Inbox Triage; Inbox Triage's draft email to Ana waits, with Send back to Research Analyst and Keep here">

**A friendly first run.** Your first Bot speaks first, says what it sees, and offers three jobs to start with: one tap sends one.

<img src="docs/showcase/openbot-first-run-1440-dark.png" width="720" alt="OpenBot's first run: a hello, a line about what it sees on this install, and a card asking what to take on first with three starter jobs and I'll type my own, the message box ready underneath">

**On your phone.** A chat with a card to approve, and a room.

<p>
  <img src="docs/showcase/phone-chat-approval-390-dark.png" width="300" alt="Chief of Staff's chat on a phone, with a card to approve above the composer">
  <img src="docs/showcase/phone-room-390-dark.png" width="300" alt="The Offsite room on a phone: Research Analyst and Expense Manager answer, then Chief of Staff">
</p>
