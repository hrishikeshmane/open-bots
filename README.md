<img src="assets/icon.svg" width="64" height="64" alt="">

# OpenBots

**AI teammates that run on your own computer and ask before anything important.**

<p>
  <img src="docs/showcase/web-chat-approval-1440-dark.png" width="620" alt="OpenBots on a desktop: a sidebar with Search, four Bots with the time of their last message and your name at the bottom; Chief of Staff's chat with today's plan as a table, and a card docked on the composer asking to change notes/today.md, with Deny and Allow once">
  <img src="docs/showcase/phone-chat-approval-390-dark.png" width="179" alt="The same chat on a phone, with the same card above the composer">
</p>

OpenBots is a web app for one person. You make a few Bots and chat with them.
Each Bot has its own job, memory and apps.
They run on the `claude` and `codex` tools you already use, with your own plans.

Status: 0.6.0-alpha.13, a private beta. It installs on Linux x64 and on a Mac with Apple silicon.
There's no Windows install yet. From a laptop you can also [connect](#use-it-from-your-laptop) to OpenBots on another computer.
Testing it? Start with [the beta guide](docs/beta.md): what works, what doesn't yet, and how to report a bug.

## What it does

- Chat with Bots from your browser or phone.
- **Copy link** on any message opens the chat right at it.
- **Permissions per Bot:** by default a Bot reads, searches, edits in its own folder and changes things in your apps without asking. It asks before it sends, deletes or runs a command outside its folder, and payments always ask. Pick another level for one Bot or for all in **Settings › Permissions**.
- **Edit a draft in its card:** change the text of an email, a post or an app write before you allow it. Your changes are highlighted, Reset brings back the Bot's version, and the app gets exactly what you allowed.
- **Batch approvals:** several writes or sends in a row come as one list. Allow all, Deny all, or untick the ones to skip.
- **Voice:** Dictate into the draft, and Read aloud a reply in each Bot's own voice. Speech stays on your device unless you allow the cloud once.
- Send a Bot files: up to 20 a message, images, PDFs, short videos and more.
- Find what a Bot made on its Files page: by day, with a search, each file a tap away from the reply that made it, in any of the Bot's chats. Files in the Bot's settings has the same links.
- Bots keep memory in plain files you can edit.
- **Fresh start:** a long chat can be tidied up, or started fresh. Memory and routines stay; the old chat is kept.
- **Primary Bot:** star one Bot. It offers a weekday look-ahead routine, and stays quiet on quiet days.
- Routines run jobs on a schedule, and catch up on a run they missed. Ask a Bot for one in its chat and it saves the routine itself.
- A Bot can start helpers that work on part of a task in its folder, and show a Page (a report or a dashboard) in its chat. Saved routines, helpers and Pages are for Claude Bots.
- A routine can also run "When something happens in…" GitHub, Linear or Sentry (connected apps, checked every 2 minutes, nothing reachable from outside). Events received lists each one.
- Each routine shows what its runs cost (the last one and a 7-day average), and a Bot knows today's budget, so it can tell you how much it has used.
- Bots use your apps: about 1,800 of them, like Gmail, Notion or Linear. One tap connects one.
- Bots hand tasks to each other, with your OK. [Rooms](docs/guide/rooms.md) put 2 to 6 Bots in one chat.
- Share a Bot, or a team of them, as a file. Imports arrive paused, with no apps.

## Install

You need Linux x64 or a Mac with Apple silicon, Node 24.13.1 or newer ([how to get it](docs/guide/install.md#get-node)), and [Claude Code](https://code.claude.com/), signed in once.
OpenBots doesn't install Claude Code. Install it before or after OpenBots: OpenBots picks it up within a minute.

The npm package isn't published yet, so install from the release file you were sent,
`openbots-<version>.tgz`, with its sha256:

```sh
cd ~/Downloads                                     # where the file is
sha256sum openbots-<version>.tgz                   # must match the sha256 you were given
npx --yes --package=./openbots-<version>.tgz openbots
```

Setup asks a few questions. Each has a safe default.
It sets up the sandbox, gets your apps ready, and keeps OpenBots running.
Your Bots use your Claude Code sign-in, so there's nothing more to sign in.
It ends by opening OpenBots in your browser, signed in (with no browser, it prints the link).
It takes about a minute, most of it one download of about 120 MB.

No release file? Build one from a checkout (this needs Node 26.13.1 and git, see [From a checkout](docs/guide/install.md#from-a-checkout)):

```sh
git clone https://github.com/hrishikeshmane/open-bots openbots && cd openbots
npm run setup && npm run build    # installs and builds everything
npm run pack                      # makes the package, prints its path and sha256
npx --yes --package=./.cache/pack/openbots-<version>.tgz openbots   # the path pack printed
```

Run `openbots setup` again any time. It fixes what's wrong and leaves the rest.
`openbots open` opens a new signed-in link. More: [Install in detail](docs/guide/install.md).

## Your first Bot

A new install opens into **OpenBot**, your first Bot.
It asks what to call you, and what to call it.
Then it offers Gmail and Calendar. Nothing reaches a model until you type.
More Bots: press **+** (New Bot), next to Search. Pick one of 12 templates, start blank, or describe the Bot you want.

<img src="docs/showcase/openbot-first-run-1440-dark.png" width="560" alt="OpenBot's first run: it says hi, asks what to call you and what to call it, then offers Gmail and Google Calendar with a Connect button each">

## Use it from your laptop

OpenBots on a cloud desktop or a server? From your Mac or Linux laptop, with Node and ssh:

```sh
node openbots-connect.mjs you@your-server     # the one file that came with the release
```

It starts OpenBots there if needed, forwards its ports over SSH and opens it, signed in.
Ctrl-C disconnects; OpenBots keeps running there.
With OpenBots installed on the laptop too, `openbots connect you@your-server` does the same.

## Use it from your phone

Run `openbots url` and scan the QR code with your phone. Turn on pushes when it asks.
It needs [Tailscale](https://tailscale.com/) on both, so only your own devices can reach it. Step by step: [Your phone](docs/guide/remote-access.md).

## Rooms

A room is one conversation with 2 to 6 of your Bots.
Press Ctrl+K and pick **New room…**, or pick **New room** on the New Bot page. Name nobody and the lead answers. `@Name` wakes that Bot, and `@everyone` wakes them all, the lead last.
Each Bot keeps its own folder and asks before it acts.
A daily token budget caps the room: 1M tokens by default. **Stop room** stops it.
Claude Bots only for now. More: [Rooms](docs/guide/rooms.md).

<img src="docs/showcase/room-1440-dark.png" width="560" alt="A room called Offsite: under a Messages from Research Analyst and Expense Manager line, both answer a question about Lisbon, then Chief of Staff, the lead, works on the next one; the panel lists the members; under the composer, it sends after Chief of Staff finishes, 33k of 1M tokens used today">

## Connect apps

1. Press the plug by your name at the bottom of the sidebar (**Connect apps**).
2. Find an app: search, a category, or **Recommended**. Press **Connect**.
3. Sign in, in a small window that comes back to OpenBots. No commands.
4. Give a Bot the app: open the app, then **Give to a Bot**. Or answer the Bot when it asks.

Google and Microsoft apps need a sign-in key you make once. A card walks you through it.
Apps that use an API key show a form. A Bot gets an app read only; you turn on changes, sends and deletes.
Apps are on from the start: OpenBots gets them ready as it starts.
On a Linux older than glibc 2.35, apps run with OpenBots' own system libraries.
More: [Connected apps](docs/guide/connectors.md).

<img src="docs/showcase/connect-apps-1440-light.png" width="560" alt="Connect apps: a search box, categories, Recommended apps with their icons, then every app A to Z">

## A Bot's own computer

A Bot can use a web browser of its own: open pages, read them, click and type.
Turn it on per Bot: open its panel (the button at the top right of its chat), press its last row, **<Bot> settings**, then **Computer**. It's off until you do. It runs on Linux only.
The first time a Bot opens a new site, sends a form or posts somewhere, it asks you first.
**Allow for this site** on that card lets it open the site from then on without asking. The sites are listed on the Computer page, each with **Remove**.
Sign-ins, codes and payments are yours: press **Take over**, do it, then **Give back**. The Bot waits and sees nothing while you hold it.
You can Take over before the Bot opens anything: type an address and sign in first.
Files a site downloads wait on the Computer page. The Bot can't open them until you tap **Save to the Bot's folder**.
A link that opens a new tab shows up as a second tab you can look at. The Bot keeps its own tab.
Each Bot's browser is apart from your own browser and your other Bots, and it can't reach your computer or your network.
**Sign out of every site** forgets everything the Bot was signed in to, and can forget its allowed sites too.

## Safety

- **It asks before anything important.** Each Bot's permission level says what runs without a card. By default sends, deletes and commands outside its folder show a card first. Payments always do.
- **It's sandboxed.** A Bot's commands can write only in its own folder.
- **Your secrets stay in the vault.** App tokens and keys live in Executor. Bots never see them, and can't read your own credential folders.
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

## Develop

You can work on OpenBots on a Mac or on Linux. You need git and Node 26.13.1.
The repo's `.nvmrc` and `.node-version` name that version.

```sh
git clone https://github.com/hrishikeshmane/open-bots openbots && cd openbots
nvm install && nvm use          # reads .nvmrc; with fnm: fnm use
npm install -g corepack         # Node 26 ships without it; it brings pnpm 12
npm run setup                   # a few minutes the first time: installs and downloads the pinned server
npm run dev                     # a dev server with a scripted fake agent, and the web app
```

With mise, run `mise install node@26.13.1 && mise shell node@26.13.1` instead of the nvm line.

`npm run dev` opens a pairing link in your browser, or prints it. The link signs you in to the web app at http://127.0.0.1:5174.
The dev server keeps its state in `~/opne-bots-dev` and runs on port 4773, so it never touches an OpenBots or T3 you already run.
Ctrl-C stops the web app. `npm run openbots -- stop` stops the dev server.
Before you hand off a change, run `npm run check`.

More: [CONTRIBUTING.md](CONTRIBUTING.md) for how to send a change, [AGENTS.md](AGENTS.md) for the rules and commands.

## Help

Guides are in [docs/guide/](docs/guide/README.md). Stuck? See [Troubleshooting](docs/guide/troubleshooting.md), or open an issue.
Want to contribute? Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

- [T3 Code](https://github.com/pingdotgg/t3code) (MIT, T3 Tools Inc.): the chat server, run unmodified, and the UI parts in `packages/bot-ui`.
- [Executor](https://github.com/UsefulSoftwareCo/executor) (MIT, Rhys Sullivan): the vault for connected apps.

## License

MIT. See [LICENSE](LICENSE). Third-party notices (T3 Code, Ionic, Inter): [NOTICES.md](NOTICES.md).
