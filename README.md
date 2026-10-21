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

Status: 0.6.0-alpha.1, a private alpha. It installs on Linux x64 only.
There's no Mac or Windows install yet: from a Mac, [connect](#use-it-from-your-mac) to a Linux machine.

## What it does

- Chat with Bots from your browser or phone.
- Every write, send or delete waits for your tap.
- Bots keep memory in plain files you can edit.
- Routines run jobs on a schedule, and catch up on a run they missed.
- Bots use your apps: about 1,800 of them, like Gmail, Notion or Linear. One tap connects one.
- Bots hand tasks to each other, with your OK. [Rooms](docs/guide/rooms.md) put 2 to 4 Bots in one chat.
- Share a Bot, or a team of them, as a file. Imports arrive paused, with no apps.

## Install

You need Linux x64, Node 24.13.1 or newer, and [Claude Code](https://code.claude.com/).

```sh
npx openbots       # installs OpenBots and runs setup
```

Setup asks a few questions. Each has a safe default.
It sets up the sandbox, signs your Bots in, and keeps OpenBots running.
It ends by opening OpenBots in your browser, signed in (with no browser, it prints the link).

The npm package isn't published yet. Until then, install from a checkout:

```sh
git clone https://github.com/hrishikeshmane/open-bots openbots && cd openbots
npm run setup && npm run build    # installs and builds everything
npm run pack                      # makes the package, prints its path
npx --yes --package=./.cache/pack/openbots-<version>.tgz openbots   # the path pack printed
```

Run `openbots setup` again any time. It fixes what's wrong and leaves the rest.
`openbots open` opens a new signed-in link. More: [Install in detail](docs/guide/install.md).

## Your first Bot

A new install opens into **OpenBot**, your first Bot.
It asks what to call you, and what to call it.
Then it offers Gmail and Calendar. Nothing reaches a model until you type.
More Bots: press **+** (New Bot). Pick one of 12 templates, start blank, or describe the Bot you want.

<img src="docs/showcase/openbot-first-run-1440-dark.png" width="560" alt="OpenBot's first run: it says hi, asks what to call you and what to call it, then offers Gmail and Google Calendar with a Connect button each">

## Use it from your Mac

OpenBots on a cloud desktop or a server? From your Mac (or a Linux laptop), with Node and ssh:

```sh
npx openbots connect you@your-server
```

It starts OpenBots there if needed, forwards its ports over SSH and opens it, signed in.
Ctrl-C disconnects; OpenBots keeps running there.
Until npm, use the one file from the release: `node openbots-connect.mjs you@your-server`.

## Use it from your phone

Run `openbots url` and scan the QR code with your phone. Turn on pushes when it asks.
It needs [Tailscale](https://tailscale.com/) on both, so only your own devices can reach it. Step by step: [Your phone](docs/guide/remote-access.md).

## Connect apps

1. Press **Connect apps** at the bottom of the sidebar.
2. Find an app: search, a category, or **Recommended**. Press **Connect**.
3. Sign in, in a small window that comes back to OpenBots. No commands.
4. Give a Bot the app: open the app, then **Give to a Bot**. Or answer the Bot when it asks.

Google and Microsoft apps need a sign-in key you make once. A card walks you through it.
Apps that use an API key show a form. A new app starts read only; writes, sends and deletes ask.
Apps need glibc 2.35 or newer on Linux. An older system says so.
More: [Connected apps](docs/guide/connectors.md).

<img src="docs/showcase/connect-apps-1440-light.png" width="560" alt="Connect apps: a search box, categories, Recommended apps with their icons, then every app A to Z">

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
| `openbots start` / `stop` / `restart` | Start, stop or restart OpenBots. `start` opens it, signed in. |
| `openbots status` | What's wrong, and what's running. |
| `openbots open` | Open OpenBots in this computer's browser, signed in. |
| `openbots connect user@host` | From your Mac: OpenBots on another computer, over SSH. |
| `openbots url` | Your phone's address and QR code. |
| `openbots logs` | Recent logs, secrets removed. |
| `openbots update <file> --sha256 <sum>` | Install a new release. It rolls back if it fails. |
| `openbots uninstall` | Remove OpenBots. Your data stays unless `--purge`. |
| `openbots help` | Every command and option. |

No browser? `openbots open --print` (or `openbots pair`) prints the link instead.
All of them: [Commands](docs/guide/commands.md).

## Help

Guides are in [docs/guide/](docs/guide/README.md). Stuck? See [Troubleshooting](docs/guide/troubleshooting.md), or open an issue.
Want to contribute? Start with [AGENTS.md](AGENTS.md).

## Credits

- [T3 Code](https://github.com/pingdotgg/t3code) (MIT, T3 Tools Inc.): the chat server, run unmodified, and the UI parts in `packages/bot-ui`.
- [Executor](https://github.com/UsefulSoftwareCo/executor) (MIT, Rhys Sullivan): the vault for connected apps.

## License

MIT. See [LICENSE](LICENSE).
