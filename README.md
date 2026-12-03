<img src="assets/icon.svg" width="64" height="64" alt="">

# OpenBots

**A free, open-source alternative to Grok Bot, Meta Muse and OpenAI Dots.**

<p>
  <img src="docs/showcase/web-chat-approval-1440-dark.png" width="620" alt="OpenBots on a desktop: a sidebar with Search, four Bots with the time of their last message and your name at the bottom; Chief of Staff's chat with today's plan as a table, and a card docked on the composer asking to change notes/today.md, with Deny and Allow once">
  <img src="docs/showcase/phone-chat-approval-390-dark.png" width="179" alt="The same chat on a phone, with the same card above the composer">
</p>

OpenBots gives you AI Bots that run on your own computer and ask before anything important.
Each Bot has its own job, memory and apps.
Bots can use about 1,800 apps, such as Gmail, Notion and Linear, and any MCP server you add.
On Linux, a Bot can also have its own web browser.

There's no OpenBots subscription and no account with us.
Bots run on the Claude Code you already use, on your own plan, and OpenBots finds it by itself.
Codex works too, after one sign-in.

You use OpenBots in a web app on your computer or your phone, and with the `openbots` command.
A desktop app for Macs and a native phone app are coming.

OpenBots is in private beta (0.6.0-alpha.13). It installs on Linux x64 and on Macs with Apple silicon, not on Windows yet.
You can also [connect from your laptop](#use-it-from-your-laptop) to OpenBots running on another computer.
If you're testing it, start with [the beta guide](docs/beta.md). It lists what works, what doesn't yet, and how to report a bug.

## What it does

- You chat with Bots in your browser or on your phone.
- Each Bot has a permission level. By default a Bot reads, searches, edits files in its own folder and changes things in your apps without asking. It asks before it sends, deletes, or runs a command outside its folder. Payments always ask. Change the level in **Settings › Permissions**.
- When a Bot asks, you can edit its draft (an email, a post, an app change) before you allow it. The app gets exactly the text you allowed.
- Several requests in a row come as one list. You can allow all, deny all, or untick some.
- You can dictate a message, and have replies read aloud. Speech stays on your device unless you allow the cloud.
- You can send a Bot up to 20 files at a time, including images, PDFs and short videos.
- Each Bot has a Files page with everything it made, sorted by day and searchable.
- Bots keep their memory in plain files you can edit.
- Routines run a job on a schedule, or when something happens in GitHub, Linear or Sentry. Ask a Bot for one and it saves the routine itself. Each routine shows what its runs cost.
- Bots can use about 1,800 apps, such as Gmail, Notion and Linear. You connect each one with a tap.
- Bots can hand tasks to each other once you OK it. A [room](docs/guide/rooms.md) puts 2 to 6 Bots in one chat.
- You can share a Bot, or a team of Bots, as a file. Imported Bots start paused, with no apps.

## Install

You need:

- Linux x64 or a Mac with Apple silicon
- Node 24.13.1 or newer ([how to get it](docs/guide/install.md#get-node))
- [Claude Code](https://code.claude.com/), signed in once. OpenBots finds it within a minute, whether you install it before or after OpenBots.

The npm package isn't published yet. Install from the release file you were sent, `openbots-<version>.tgz`, and check its sha256:

```sh
cd ~/Downloads                                     # where the file is
sha256sum openbots-<version>.tgz                   # must match the sha256 you were given
npx --yes --package=./openbots-<version>.tgz openbots
```

Setup asks a few questions, and each has a safe default.
It takes about a minute, mostly a 120 MB download.
When it's done, OpenBots opens in your browser, signed in. Without a browser, it prints the link.

No release file? Build one from the source. This needs git and Node 26.13.1 ([details](docs/guide/install.md#from-a-checkout)).

```sh
git clone https://github.com/hrishikeshmane/open-bots openbots && cd openbots
npm run setup && npm run build    # installs and builds everything
npm run pack                      # makes the package, prints its path and sha256
npx --yes --package=./.cache/pack/openbots-<version>.tgz openbots   # the path pack printed
```

If something breaks later, run `openbots setup` again. It fixes what's wrong and leaves the rest alone.
More in [Install in detail](docs/guide/install.md).

## Your first Bot

A new install opens on **OpenBot**, your first Bot.
It asks what to call you and what to call it, then offers to connect Gmail and Calendar.
Nothing goes to a model until you type something.
To make more Bots, press **+** next to Search. Pick one of 12 templates, start blank, or describe the Bot you want.

<img src="docs/showcase/openbot-first-run-1440-dark.png" width="560" alt="OpenBot's first run: it says hi, asks what to call you and what to call it, then offers Gmail and Google Calendar with a Connect button each">

## Use it from your laptop

If OpenBots runs on a server or a cloud desktop, run this on your Mac or Linux laptop (it needs Node and ssh):

```sh
node openbots-connect.mjs you@your-server     # the file that came with the release
```

It starts OpenBots on the server if needed, forwards its ports over SSH, and opens it signed in.
Ctrl-C disconnects, and OpenBots keeps running on the server.
If OpenBots is installed on your laptop too, `openbots connect you@your-server` does the same thing.

## Use it from your phone

Run `openbots url` and scan the QR code with your phone. Turn on notifications when it asks.
You need [Tailscale](https://tailscale.com/) on both devices, so only your own devices can reach it.
Step by step: [Your phone](docs/guide/remote-access.md).

## Rooms

A room is one chat with 2 to 6 of your Bots.
To make one, press Ctrl+K and pick **New room…**.
If you don't name a Bot, the lead Bot answers. `@Name` asks one Bot, and `@everyone` asks them all.
Each room has a daily limit of 1M tokens by default, and **Stop room** stops it.
Rooms work with Claude Bots only for now. More in [Rooms](docs/guide/rooms.md).

<img src="docs/showcase/room-1440-dark.png" width="560" alt="A room called Offsite: under a Messages from Research Analyst and Expense Manager line, both answer a question about Lisbon, then Chief of Staff, the lead, works on the next one; the panel lists the members; under the composer, it sends after Chief of Staff finishes, 33k of 1M tokens used today">

## Connect apps

1. Press the plug icon next to your name at the bottom of the sidebar.
2. Find an app and press **Connect**.
3. Sign in, in the small window that opens.
4. Open the app and press **Give to a Bot**, or say yes when a Bot asks for it.

A Bot gets new apps read-only. You decide whether it can also make changes, send or delete.
Google and Microsoft apps need a one-time sign-in key, and a card walks you through making it.
More in [Connected apps](docs/guide/connectors.md).

<img src="docs/showcase/connect-apps-1440-light.png" width="560" alt="Connect apps: a search box, categories, Recommended apps with their icons, then every app A to Z">

## A Bot's own browser

A Bot can have its own web browser, where it opens pages, reads them, clicks and types.
It's off until you turn it on in the Bot's settings under **Computer**, and it works on Linux only.

- The first time a Bot opens a new site, sends a form or posts something, it asks you.
- For sign-ins, codes and payments, press **Take over**, do it yourself, then **Give back**. The Bot sees nothing while you have it.
- Files a site downloads wait on the Computer page until you save them to the Bot's folder.
- Each Bot's browser is separate from yours and from other Bots, and it can't reach your computer or network.

## Safety

- Bots ask before anything important, as their permission level sets.
- A Bot's commands can only write inside its own folder.
- App passwords and keys stay in a local vault, and Bots never see them.
- All your data stays in `~/.openbots/` on your machine.
- OpenBots doesn't track you. Your chats go only to your model provider.

More in [Safety and your data](docs/guide/safety.md).

## Commands

| Command | What it does |
| --- | --- |
| `openbots setup` | Set up, or check and repair. |
| `openbots start` / `stop` / `restart` | Start, stop or restart OpenBots. `start` also opens it. |
| `openbots status` | Show what's running and what's wrong. |
| `openbots open` | Open OpenBots in this computer's browser, signed in. Add `--print` to get the link. |
| `openbots connect user@host` | Open OpenBots running on another computer, over SSH. |
| `openbots url` | Show the address and QR code for your phone. |
| `openbots logs` | Show recent logs, with secrets removed. |
| `openbots update <file> --sha256 <sum>` | Install a new release. It rolls back if the update fails. |
| `openbots uninstall` | Remove OpenBots. Your data stays unless you add `--purge`. |
| `openbots help` | List every command and option. |

More in [Commands](docs/guide/commands.md).

## Develop

You need git and Node 26.13.1 on a Mac or Linux. The repo's `.nvmrc` names that version.

```sh
git clone https://github.com/hrishikeshmane/open-bots openbots && cd openbots
nvm install && nvm use          # or: fnm use, or mise
npm install -g corepack         # Node 26 doesn't include it; it brings pnpm
npm run setup                   # takes a few minutes the first time
npm run dev                     # a dev server with a fake agent, plus the web app
```

`npm run dev` opens a sign-in link for the web app at http://127.0.0.1:5174.
The dev server uses port 4773 and keeps its data in `~/opne-bots-dev`, so it doesn't touch an OpenBots you already run.
`npm run openbots -- stop` stops it. Run `npm run check` before you send a change.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to send a change, and [AGENTS.md](AGENTS.md) for the project's rules.

## Help

The guides are in [docs/guide/](docs/guide/README.md). If you're stuck, see [Troubleshooting](docs/guide/troubleshooting.md) or open an issue.
