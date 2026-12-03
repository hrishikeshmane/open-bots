<img src="assets/icon.svg" width="64" height="64" alt="">

# OpenBots

**A free, open-source alternative to Grok Bot, Meta Muse and OpenAI Dots.**

<p>
  <img src="docs/showcase/web-chat-approval-1440-dark.png" width="620" alt="OpenBots on a desktop: a sidebar with Search, four Bots with the time of their last message and your name at the bottom; Chief of Staff's chat with today's plan as a table, and a card docked on the composer asking to change notes/today.md, with Deny and Allow once">
  <img src="docs/showcase/phone-chat-approval-390-dark.png" width="179" alt="The same chat on a phone, with the same card above the composer">
</p>

AI Bots that run on your own computer.
Each Bot has its own job, memory and apps, plus browser use and computer use.
There's no OpenBots subscription. Bots run on the Claude Code or Codex subscription you already have.
Mobile app, desktop app, web app and CLI, all included.

## Install

You need Linux x64 or an Apple-silicon Mac, Node 24.13.1 or newer, and [Claude Code](https://code.claude.com/) signed in.
Then run this on the release file you were sent:

```sh
npx --yes --package=./openbots-<version>.tgz openbots
```

It takes about a minute and opens OpenBots in your browser.
Checking the sha256, building from source and other options are in [Install in detail](docs/guide/install.md).

OpenBots is in private beta. Testing it? Start with [the beta guide](docs/beta.md).

## What you can do

- Chat with your Bots on your computer or phone. [Chats](docs/guide/chat.md)
- Connect about 1,800 apps, like Gmail, Notion and Linear. [Connected apps](docs/guide/connectors.md)
- Give a Bot its own browser. [A Bot's own browser](docs/guide/computer.md)
- Run jobs on a schedule. [Routines](docs/guide/routines.md)
- Put several Bots in one chat. [Rooms](docs/guide/rooms.md)
- Use OpenBots from your phone or laptop. [Your phone](docs/guide/remote-access.md)

Bots ask before they send, delete or pay, and your data stays on your machine. [Safety](docs/guide/safety.md)

## Connect your apps

Pick from about 1,800 apps and sign in once. A Bot asks for the app it needs, and you choose what it may do.

<p>
  <img src="docs/showcase/connect-apps-1440-light.png" width="400" alt="Connect apps: a search box, categories, Recommended apps with their icons, then every app A to Z">
  <img src="docs/showcase/bot-panel-1440-dark.png" width="400" alt="Chief of Staff's chat with today's plan as a table and a card asking to change notes/today.md; the panel beside it shows a failed Morning brief, the Bot's computer (off) and its routines">
</p>
<img src="docs/showcase/connect-01b-app-request-card-1440-light.png" width="560" alt="Expense Manager asks for Gmail in its chat: why it wants it, that it asks to read only, and a Give Expense Manager Gmail button">

## Rooms and your first Bot

<p>
  <img src="docs/showcase/room-1440-dark.png" width="400" alt="A room called Offsite: Research Analyst and Expense Manager answer a question about Lisbon, then Chief of Staff, the lead, works on the next one">
  <img src="docs/showcase/openbot-first-run-1440-dark.png" width="400" alt="OpenBot's first run: it says hi, asks what to call you and what to call it, then offers Gmail and Google Calendar with a Connect button each">
</p>

## More

[All guides](docs/guide/README.md) · [Commands](docs/guide/commands.md) · [Troubleshooting](docs/guide/troubleshooting.md) · [FAQ](docs/guide/faq.md) · [Contributing](CONTRIBUTING.md)
