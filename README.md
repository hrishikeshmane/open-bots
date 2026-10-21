<img src="assets/icon.svg" width="64" height="64" alt="">

# OpenBots

**AI teammates that run on your own computer and ask before they act.**

<p>
  <img src="docs/showcase/web-chat-approval-1440-dark.png" width="620" alt="OpenBots on a desktop: a sidebar of four Bots, Chief of Staff's chat with today's plan as a table, and a card above the composer asking to change notes/today.md, with Deny and Allow once">
  <img src="docs/showcase/phone-chat-approval-390-dark.png" width="179" alt="The same chat on a phone, with the same card above the composer">
</p>

OpenBots is a web app for one person. You make a few Bots and chat with them.
Each Bot has its own job, memory and apps.
They run on the `claude` and `codex` tools you already use, with your own plans.

Status: 0.6.0-alpha.1, a private alpha. Tested on Linux x64.

## What it does

- Chat with Bots from your browser or phone.
- Every write, send or delete waits for your tap.
- Bots keep memory in plain files you can edit.
- Routines run jobs on a schedule. See your week at a glance.
  A routine can catch up on a run it missed while the computer was off.
- Bots use your apps, like Notion, Linear or any MCP app.
- Bots hand tasks to each other, with your OK. Each handoff runs in its own chat.
- Share a Bot, or a team of them, as a file. Imports arrive paused, with no apps.

## Install

You need Linux x64, Node 24.13.1 or newer, and [Claude Code](https://code.claude.com/).

```sh
npx openbots       # installs OpenBots and runs setup
```

Setup asks a few questions. Each has a safe default.
It sets up the sandbox, signs your Bots in, and keeps OpenBots running.
It ends by opening a paired link in your browser (on a computer without one, it prints the link).

The npm package isn't published yet. Until then, install from a checkout:

```sh
git clone https://github.com/hrishikeshmane/open-bots openbots && cd openbots
npm run setup && npm run build    # installs and builds everything
npm run pack                      # makes the package, prints its path
npx --yes --package=./.cache/pack/openbots-<version>.tgz openbots   # the path pack printed
```

Run `openbots setup` again any time. It fixes what's wrong and leaves the rest.
More: [Install in detail](docs/guide/install.md).

<img src="docs/showcase/setup-1440-dark.png" width="560" alt="Set up OpenBots: three steps, Connect, Sign Bots in and First Bot">

If something still needs you, the app opens **Set up**.
It shows only what's left.

## Use it from your laptop

OpenBots on a cloud desktop or a server? From your laptop (macOS or Linux), with only Node and ssh:

```sh
npx openbots connect you@your-server
```

It starts OpenBots there if it's stopped, forwards its ports over SSH and opens a paired link in
your browser. Ctrl-C disconnects; OpenBots keeps running there.
Until the package is published, use the tarball `npm run pack` made, or the one file it writes beside it:

```sh
npx --yes --package=./openbots-<version>.tgz openbots connect you@your-server
node openbots-connect.mjs you@your-server
```

## Use it from your phone

1. On this computer, run `openbots url`.
2. Scan the QR code with your phone.
3. Turn on pushes when it asks. Done.

This needs [Tailscale](https://tailscale.com/) on both devices. Only your own devices can reach it.
On an iPhone, add OpenBots to the Home Screen first, then enter the code.
Step by step: [Your phone](docs/guide/remote-access.md).

## Rooms

A room is one conversation with 2 to 4 of your Bots.
Press Ctrl+K and pick **New room…**, or pick **New room** on the New Bot page. Name nobody and the lead answers. `@Name` wakes that Bot.
Each Bot keeps its own folder and asks before it acts.
A daily token budget caps the room: 1M tokens by default. **Stop room** stops it.
Claude Bots only for now. More: [Rooms](docs/guide/rooms.md).

<img src="docs/showcase/room-1440-dark.png" width="560" alt="A room called Offsite: Research Analyst and Expense Manager answer a question about Lisbon in turn, then Chief of Staff, the lead, works on the next one; under the composer, 33k of the 1M daily budget used">

## Connect apps

1. Press **Connect apps** at the bottom of the sidebar.
2. Press **Connect** on an app and sign in. The first Connect sets apps up by itself (one quiet "Setting up apps…" line).
3. Give a Bot an app: tap its name at the top of its chat, then **More › Apps**. Or answer it in the chat when it asks.

A new app starts read only. Writes, sends and deletes still ask.
More: [Connected apps](docs/guide/connectors.md).

<img src="docs/showcase/connect-apps-1440-dark.png" width="560" alt="Connect apps: Gmail and Google Calendar connected, Slack ready to connect, and Notion, GitHub, Linear and Atlassian to add">

## Safety

- **It asks before it acts.** Every write, send or delete shows a card first.
- **It's sandboxed.** A Bot's commands can write only in its own folder.
- **Your data stays on your machine.** It all lives in `~/.openbots/`.
- **No telemetry.** OpenBots doesn't track you. Chats go to your model provider.

The full picture: [Safety and your data](docs/guide/safety.md).

## Commands

| Command | What it does |
| --- | --- |
| `openbots setup` | Set up, or check and repair. |
| `openbots start` / `stop` / `restart` | Start, stop or restart OpenBots. |
| `openbots status` | What's wrong, and what's running. |
| `openbots open` | A new pairing link, opened in this computer's browser. |
| `openbots pair` | A new pairing link, printed. |
| `openbots connect user@host` | From your laptop: OpenBots on another computer, over SSH. |
| `openbots url` | Your phone's address and QR code. |
| `openbots logs` | Recent logs, secrets removed. |
| `openbots update <file> --sha256 <sum>` | Install a new release. It rolls back if it fails. |
| `openbots sign <file>` | Sign a Bot you share, so others see it's from you. |
| `openbots uninstall` | Remove OpenBots. Your data stays unless `--purge`. |
| `openbots help` | Every command and option. |

All of them: [Commands](docs/guide/commands.md).

## Help

Guides are in [docs/guide/](docs/guide/README.md). Stuck? See [Troubleshooting](docs/guide/troubleshooting.md), or open an issue.
Want to contribute? Start with [AGENTS.md](AGENTS.md).

## Credits

- [T3 Code](https://github.com/pingdotgg/t3code) (MIT, T3 Tools Inc.): the chat server OpenBots
  runs unmodified, and the UI parts in `packages/bot-ui`.
- [Executor](https://github.com/UsefulSoftwareCo/executor) (MIT, Rhys Sullivan): the vault for
  connected apps.

## License

MIT. See [LICENSE](LICENSE).
