<img src="assets/icon.svg" width="64" height="64" alt="">

# OpenBots

**AI teammates that live on your own computer, use the Claude Code and Codex subscriptions you
already have, and ask before they act.**

<p>
  <img src="docs/showcase/web-chat-approval-1440-dark.png" width="620" alt="OpenBots on a desktop: a sidebar of four Bots in sections, Chief of Staff's chat with today's plan as a table and, docked above the composer, a card asking to change notes/today.md with Deny and Allow once">
  <img src="docs/showcase/phone-home-390-dark.png" width="179" alt="OpenBots on a phone: pinned Bots as large avatars, two of them marked Approval, and an unread reply below">
</p>

OpenBots is a self-hosted web app for one person. You make a few Bots, each with its own role,
memory, routines and apps, and chat with them from your browser or your phone. Everything runs on
your machine, on the official `claude` and `codex` command-line tools, signed in with your own
accounts.

Status: 0.4.0, early. Tested on Linux x64 (Amazon Linux 2 and newer).

## What you can do

- **Chat with Bots that know their job.** Each Bot has a persona and keeps what it learns in plain
  files (`MEMORY.md`, `USER.md`) that you can read and edit.
- **Stay in control.** Anything that writes, sends or deletes waits for your tap. You choose
  once, for this session, or always for that exact thing.
- **Put work on a schedule.** Bots run routines ("every weekday at 7:30, brief me"), and
  suggest new ones when you ask.
- **Work with files and apps.** Send a Bot files and get files back. Connect Gmail, Calendar,
  Slack and more (early: tested with a stand-in app so far), and give each Bot only the access it
  needs.
- **Keep topics apart.** Open side chats with the same Bot, and search across every chat.
- **Take it with you.** Install the app on your phone, get pushes when a Bot needs you, and reach
  your computer privately over Tailscale.
- **Let Bots pass work along.** One Bot can hand a task to another, with your OK each way.

## Requirements

| | |
| --- | --- |
| **Computer** | Linux x64, tested on Amazon Linux 2 and newer. macOS: untested (OpenBots assumes Claude Code's built-in sandbox there and doesn't check it). Windows: not supported. |
| **Node** | Node 24.13.1 or newer (`npx` comes with it); from a checkout, git too. The chat server brings its own runtime. |
| **Claude** | [Claude Code](https://code.claude.com/) installed (`claude` on your `PATH`), and any Claude plan that includes Claude Code (for example Pro or Max), an Anthropic API key, or Amazon Bedrock. |
| **Codex** (optional) | For Codex Bots: the Codex CLI (`codex` on your `PATH`) and a ChatGPT plan that includes Codex. |
| **Usage** | Bots and their routines use your plan's usage, like your own sessions do. Bots sign in on their own; your `~/.claude` and `~/.codex` are never used. |
| **The sandbox** (Linux) | `bwrap` (bubblewrap 0.12 or newer: older ones have [CVE-2026-87766](https://github.com/containers/bubblewrap/security/advisories/GHSA-pxhw-h44j-8pfx) unless your distro patched it) and `socat` on your `PATH`: `sudo apt install bubblewrap socat` or `sudo dnf install bubblewrap socat`. No root? OpenBots can use its own prebuilt, sha256-pinned copies: see [the sandbox without root](docs/guide/sandbox-without-root.md). |
| **Disk** | About 1 GB for an install (two versions kept for a rollback, plus the server's runtime copy). A checkout with its installs is about 2 GB. |

Stuck at any point? See [Troubleshooting](#troubleshooting), or open an issue on this repository.

## Install and first run

### 1. Install and set up

```sh
npx openbots
```

One command and a few questions, each with a safe default. It asks before anything that needs
`sudo` or signs in, and needs no browser:

1. **Installs itself** into `~/.openbots/app` (checked against the release's checksums, with the
   exact chat server it was tested with) and puts the `openbots` command in `~/.local/bin`.
2. **The sandbox:** checks bubblewrap and socat, and offers your distro's packages
   (`sudo apt-get install -y bubblewrap socat` and the like). No package for your OS, or no root?
   It offers OpenBots' own prebuilt copies, carried in the package (Linux x64; elsewhere,
   [the sandbox without root](docs/guide/sandbox-without-root.md)).
3. **Claude for your Bots:** finds Claude Code (or offers Claude's own installer), sets up the
   Bots' own Claude config dir, `~/.openbots/claude-bots/` (your `~/.claude` is never touched),
   and signs the Bots in with Claude's own `claude auth login`. Using an API key, Amazon Bedrock or
   Vertex? Set it in this shell first; setup offers to keep the variables for the always-on service
   (an API key only if you say yes).
4. **Connected apps:** after a yes, Executor (the vault for your apps' sign-ins) runs on this
   computer. It needs glibc 2.35 or newer; on an older system setup says so and skips it.
5. **Always on:** a user service that starts at boot and restarts OpenBots if it stops (systemd
   with lingering on Linux, a login item on macOS, or two crontab lines where there is neither).
6. **Your phone:** with Tailscale on this computer, it offers to turn on your phone URL (private
   to your tailnet). It ends on a pairing link for this computer's browser and where to make **a
   first Bot** (one tap on New Bot), then your phone URL, a QR code to scan and a pairing code
   (what `openbots url` prints).

Run `openbots setup` again any time: it checks each step and repairs what's off, and changes
nothing that's already right (`openbots setup --check` only reports). `openbots setup --yes`
answers every question with its default; without a terminal it never runs `sudo` or signs in, and
lists those as next steps. Details, older hosts and other ports:
[Install in detail](docs/guide/install.md).

The npm package isn't published yet. Until it is, build the same package from a checkout
(`npm run setup && npm run build && npm run pack`) and run `npx --yes --package=./.cache/pack/openbots-<version>.tgz openbots`.

**From a checkout (contributors):**

```sh
git clone <this repository's URL> openbots && cd openbots
npm run setup         # installs the pinned chat server, the app's packages and the launcher
npm run build         # builds the web app
npm run install-cli   # puts the `openbots` command in ~/.local/bin (it runs this checkout)
openbots setup        # the same setup, running from the checkout
```

### 2. Start

Setup starts OpenBots. After that, with the service it starts at boot by itself; `openbots start`
starts it by hand, and prints a new pairing link.

OpenBots' own chat server listens on 127.0.0.1:4773, the web app on http://127.0.0.1:5174 and the
launcher that manages them on 127.0.0.1:4779: on this computer only. On an older Linux, the first
start also downloads a compatible glibc (about 3.5 MB, pinned by checksum).

### 3. Pair your browser

Open the pairing link in a browser on the same computer. It connects that browser to your
OpenBots and opens your first Bot's chat, or **Set up** if something still needs you. The link works once and expires after 15 minutes;
`openbots pair` prints a new one. Treat it as a password.

Running OpenBots on a Linux machine with no browser (a remote server)? Forward its
three ports to your laptop, then open the link there (use your own ports if you changed them):

```sh
ssh -N -L 5174:127.0.0.1:5174 -L 4773:127.0.0.1:4773 -L 4779:127.0.0.1:4779 <host>
```

### 4. Set up, only if something needs you

<img src="docs/showcase/setup-1440-dark.png" width="620" alt="Set up OpenBots: three steps, Connect, Sign Bots in and First Bot, on Connect with one row offering Set up, and 5 checks passed folded into one line">

When something keeps Bots from running, the app opens **Set up**: three steps, **Connect** →
**Sign Bots in** → **First Bot**. It shows only what's left and moves on by itself once a step
is done (it checks again every few seconds). **Skip for now** closes it; the full list of checks
is in **Settings › Advanced › Diagnostics**. After `openbots setup` the first two are done
already.

1. **Connect.** **Set up** creates the Bots' own Claude config dir, `~/.openbots/claude-bots/`,
   with their rules. Your `~/.claude` is never touched. The **Bash sandbox** must work here too;
   if it doesn't, see [Troubleshooting](#troubleshooting).
2. **Sign Bots in once** (setup offers it). By hand, in a terminal on this computer:

   ```sh
   CLAUDE_CONFIG_DIR=~/.openbots/claude-bots claude
   ```

   Type `/login`, finish signing in, and quit. Set up notices on its own.

   Using an API key or Amazon Bedrock instead? Set it in your shell and run `openbots setup`
   again: it keeps the variables for the service (`~/.openbots/config/service.env`, readable only
   by you, never by Bots; an API key only after a yes). Without a service, set them in the shell
   you run `openbots start` from, then restart; Set up notices on its own:

   ```sh
   export ANTHROPIC_API_KEY=sk-ant-…                                         # an API key, or:
   export CLAUDE_CODE_USE_BEDROCK=1 AWS_REGION=us-east-1 AWS_PROFILE=<profile>   # Bedrock
   openbots setup && openbots restart
   ```

   The server runs with a `HOME` of its own, so on every start OpenBots points the Bots at your
   real `~/.aws/config` and `~/.aws/credentials` (`AWS_CONFIG_FILE` and
   `AWS_SHARED_CREDENTIALS_FILE`, or yours if you set them). It never copies them. Profiles from
   those files work; an AWS SSO sign-in is untested.
3. **First Bot.** One tap on a template creates it (next section).

Codex Bots ([Codex Bots](docs/guide/codex-bots.md)), apps
([Connected apps](docs/guide/connectors.md)) and pushes ([Your phone](docs/guide/remote-access.md))
are optional and wait until you want them: **Settings › Advanced**, a Bot's chat when it asks for
an app, and **Settings › Notifications**.

### 5. Create your first Bot

<img src="docs/showcase/new-bot-templates-1440-dark.png" width="560" alt="The New Bot page: templates for Chief of Staff, Inbox Triage, Expense Manager and Research Analyst, and Start blank">

1. With no Bots yet, Home shows the templates; later, **New Bot** at the top of the sidebar.
2. Tap a template (Chief of Staff, Inbox Triage, Expense Manager, Research Analyst): that creates
   it. **Customize** on a tile opens a short form first (name, what it does, avatar, model; the
   rest under **More options**), and **Start blank** starts from nothing.
3. The Bot's chat opens and it introduces itself: its role, its apps, and 2–3 questions for you.
   That's a real model call on your plan; **Skip intro** (in **More options**, or for every new
   Bot in **Settings › General**) turns it off. A Bot that needs an app asks for it in the chat.

A template's routines start paused, so nothing runs until you say so.

## Using OpenBots

### Chat

Type and press **Enter**; while a Bot works, Enter steers it or queues your message, and **Stop**
(**Ctrl+.**) stops it. Send again and Edit always add a new message. More in
[Chats, approvals, files and search](docs/guide/chat.md).

### Approvals

<img src="docs/showcase/approval-card-1440-dark.png" width="560" alt="Docked above the composer: Change files? with the exact file, Deny and Allow once, a ⋯ menu, and View full request">

Anything that writes, sends or deletes shows a card docked above the composer, where it can't
scroll away: **Deny** and **Allow once** side by side, and under **⋯** **Allow this session** and
**Always allow** (one exact rule, listed in **Settings › Safety**). What each one does:
[Approvals](docs/guide/chat.md#approvals).

### Routines and suggestions

Ask a Bot for a reminder or a regular job and it suggests a routine card; nothing exists until you
tap **Create routine**. Routines run only while your computer and OpenBots run. More in
[Routines](docs/guide/routines.md).

### Side chats

**New chat** in a Bot's details pane opens another chat with the same persona, memory and apps,
apart from the home chat. More in [Side chats](docs/guide/chat.md#side-chats).

### Files

Attach files with **+** (up to 25 MB) and they land in the Bot's `inbox/`; files it makes in
`out/` show as cards with **Preview** and **Download**. More in [Files](docs/guide/chat.md#files).

### Connect an app from the chat

Ask for something in an app the Bot can't reach yet, and its card's **Give <Bot> <App>…** opens
the access editor at read only. Apps are off until you turn them on: **Connect apps** in the
account menu (or the card itself) has **Turn on apps**, then add an app, sign in and give a Bot access,
all in the browser (`openbots setup` also asks). Apps are for Claude Bots only. More in
[Connected apps](docs/guide/connectors.md).

### Search

**Ctrl+K** (⌘K on a Mac) jumps to a Bot, runs a command or searches every chat; **Ctrl+F** (⌘F on a
Mac) finds text in the open chat. More in [Search](docs/guide/chat.md#search).

### Your phone

With Tailscale on this computer and your phone (MagicDNS and HTTPS certificates on), run
`openbots url`: it sets up Tailscale Serve for you, checks the address, and prints it with a QR code.
Scan it with the phone, then turn pushes on when it asks. It's private to your tailnet; without
Tailscale there's no phone access. Step by step: [Your phone](docs/guide/remote-access.md).

### Handoffs between Bots

A Bot can hand a task to another Bot: you allow each one (**Send once**, **Always allow <A> →
<B>** or **Don't send**), and the answer waits for you before it goes back. More in
[Handoffs](docs/guide/handoffs.md).

### Codex Bots

Click **Set up** on the **Codex Bots instance** row (**Settings › Advanced › Diagnostics**), sign in with
`CODEX_HOME=~/.openbots/codex-bots codex login`, and pick **Bots (Codex)** for a new Bot. No apps
yet, and a read-only shell. More in [Codex Bots](docs/guide/codex-bots.md).

## Your data and safety

- **Where things live.** Everything is on your computer, in `~/.openbots/` (owner-only). Each Bot
  is a plain folder in `~/.openbots/projects/<bot>/`: `bot.json`, its persona, `MEMORY.md`,
  `USER.md`, `inbox/` and `out/`. Your chats, the Bots' sign-ins, app tokens, rules and logs are
  in `~/.openbots/` too.
- **The sandbox.** A Bot's shell commands run inside a sandbox (bubblewrap on Linux) that can write
  only in its own folder and temp space, can't read your secrets (`~/.ssh`, `~/.aws`, `~/.claude`
  and more), and can't reach OpenBots itself. Bots don't start without it unless you opt out, and then apps stay
  read-only.
- **What a Bot does without asking:** read files in its own folder, run read-only commands (`ls`,
  `cat`) in the sandbox, and read from apps you granted. **What it asks for:** every command
  or file change that writes, every app call that changes, sends or deletes, and every new
  website. **What it can't do at all:** approve its own cards, change its own rules or persona
  files, schedule itself, message other Bots without your OK, or reach apps you didn't grant.
- **What leaves your computer:** your chats with Bots go to your model provider (Anthropic, or your
  Bedrock or API endpoint; for Codex Bots, Codex's provider). Beyond that: calls to the apps you
  connect, web pages a Bot fetches with your OK, and pushes if you turn them on. Setup downloads
  packages once. There is no telemetry.

All Bots run as your user account. The sandbox and rules keep them in their lanes, but they are
not separate machines, and approvals are only as good as your reading of each card. The full
picture, and how to check each claim yourself: [Safety and your data](docs/guide/safety.md).

## Everyday commands

| Command | What it does |
| --- | --- |
| `openbots setup` | Install and set up, or check and repair (`--check` only reports, `--yes` takes every default). |
| `openbots start` | Start OpenBots and print a pairing link (through the service, when there is one). `--port`, `--web-port` and `--control-port` pick other ports, and later commands remember them. |
| `openbots stop` | Stop OpenBots (and a managed Executor). With a service it stays stopped until `openbots start` or the next boot. |
| `openbots restart` | Restart the server, for example after an update or a new tool on your `PATH`. |
| `openbots status` | First what keeps Bots from working (the sandbox, the sign-in, Executor), then: is it running, on which ports, where its data is, and what keeps it running. |
| `openbots service install \| status \| show \| uninstall` | Keep OpenBots running across logouts and restarts (setup offers it). `show` prints the unit or crontab lines first. |
| `openbots update <.tgz, folder or URL> --sha256 <sha256>` | Install another release beside this one, switch, and go back by itself if it doesn't come up within 2 minutes. |
| `openbots uninstall [--purge]` | Remove the service, the command and the installed versions. Your data stays unless `--purge`. |
| `openbots pair` | Print a new pairing link for a browser on this computer. |
| `openbots logs [lines] [--raw] [--service]` | The last lines of the launcher's and the server's logs, secrets removed. `--raw` shows the server's lines exactly as it wrote them (still without secrets); `--service` adds the service's log. Logs rotate at 10 MB. |
| `openbots sessions` | List paired browsers; `--revoke <id>` signs one out. |
| `openbots executor setup \| start \| stop \| status \| off` | The vault for connected apps (`off` removes OpenBots' Executor setup and keeps its data). |
| `openbots tools status` | What the sandbox uses and whether it works. `tools install` adds OpenBots' prebuilt tools (Linux x64, in the package, sha256-pinned; `--from DIR` another copy); `tools record --bwrap F --socat F` adds your own builds. |
| `openbots url` | Your phone's address over Tailscale Serve (it sets it up if it's off), a QR code and a one-time pairing code. `url --plain` prints only the address; `url status \| check \| off` show, re-test or turn it off. |
| `openbots pair --phone` | A new pairing code and QR code for another phone (the address must be on). |
| `openbots devices` | List paired phones; `--revoke <id>` or `--revoke-all` signs them out. |
| `openbots reset` | Delete every chat, routine and paired browser, keeping the Bots' folders and sign-ins. It asks first. |
| `openbots help` | Every command and option. `openbots --version` prints the release. |

## Troubleshooting

**Set up (or Settings › Safety) says "Bash sandbox": Bot sessions refuse to start.**
`bwrap` or `socat` is missing. Install them (`sudo apt install bubblewrap socat` or
`sudo dnf install bubblewrap socat`), or without root follow
[the sandbox without root](docs/guide/sandbox-without-root.md). `openbots tools status` shows what's
wrong. Then `openbots restart`; Set up notices on its own.

**"Bots login" isn't green, or says `claude` was not found on PATH.**
OpenBots finds `claude` on the `PATH` of the shell you ran `openbots start` from. Install Claude
Code, run `openbots restart` from a shell where `claude --version` works, then open **Set up**
(⌘K › Set up; click **Set up** if it's offered). If it says there's no login, run
`CLAUDE_CONFIG_DIR=~/.openbots/claude-bots claude` and type `/login`; Set up notices on its own.

**`openbots start` says "Port 4773 (the server; pid …) is in use by another program".**
Another program holds that port: the message names it, and `start` started nothing. Pick free ones:
`openbots start --port 4873 --web-port 5274 --control-port 4879` (or `OPEN_BOTS_SERVER_PORT`,
`OPEN_BOTS_WEB_PORT` and `OPEN_BOTS_CONTROL_PORT`). OpenBots remembers them. If a program takes a
port while OpenBots starts, `start` stops everything it started and says which port.

**The pairing link doesn't work.**
It works once, for 15 minutes, in a browser on the same computer. Run `openbots pair` for a new
one. To use another device, set up [remote access](docs/guide/remote-access.md).

**My phone can't reach OpenBots.**
`openbots url status` should say it's on. Both devices need Tailscale, logged in as you, with
MagicDNS and HTTPS certificates on in the Tailscale admin console. `openbots url check` re-tests
the address. If `openbots url` says Tailscale needs you as its operator, run
`sudo tailscale set --operator=$USER` once. On an iPhone, open OpenBots from the Home Screen, not
from Safari, for pushes.

**A Bot says its model isn't available.**
Your account can't use that model (some Bedrock accounts reject some models). The card offers a
model that worked here; or pick another in the Bot's settings.

**Codex cards only offer Allow once.**
Run `npm run verify:codex-bots-offline` in the checkout (about a minute, no model call). Run it
again after every Codex update.

**A Bot's routines are paused.**
Routines from templates and imports start paused; resume them in the details pane. If the Bot hit
its daily cap on automatic work, its Routines section offers **Raise to N and resume**.

**`openbots: command not found`.**
Add `export PATH="$HOME/.local/bin:$PATH"` to your shell's rc file and open a new shell.

**Something else.**
`openbots status` and `openbots logs` are the place to start. If the installed app misbehaves,
`openbots start --no-service-worker` serves it without its offline copy.

## Update

```sh
openbots update ./openbots-0.4.1.tgz --sha256 <its sha256>   # or its unpacked folder, or an https URL
```

Updates from npm will be enabled once the package is published; until then an update comes from a
release file you name, with the sha256 you expect (`npm run pack` prints a tarball's). It checks
the release before any of it runs (the sha256, its checksums, the pinned server), installs it beside
the one you run, asks before the restart (a restart stops replies in progress and reconnects
phones), switches, and goes back to the previous version by itself if the new one doesn't come up
within 2 minutes (or if you press Ctrl-C while it waits). `--yes` skips the question. Then reload
the web app (an installed app shows **Update ready · Reload**). Your Bots, chats and settings stay.

From a checkout: `git pull && npm run setup && npm run build && openbots restart`.

## Uninstall

```sh
openbots uninstall              # the service, the command and the installed versions; asks once
openbots uninstall --purge      # also ~/.openbots: your Bots, chats, the Bots' sign-ins and logs
```

Without `--purge` your data stays in `~/.openbots`, and `npx openbots` sets it up again. `--purge`
deletes only what OpenBots made: its state dir (it carries OpenBots' marker) and
`~/.cache/openbots`. Lingering, which the service turned on, stays on, since other services of
yours may use it. If you connected apps, also revoke OpenBots'
access at each service (deleting the tokens doesn't revoke them). Your own `~/.claude` and
`~/.codex` were never used, so there's nothing to undo there. From a checkout:
`npm run install-cli -- --uninstall`, then delete the checkout. The full list, including download
caches: [Install in detail](docs/guide/install.md#remove-openbots-completely).

## FAQ

**Does this use my Claude subscription? Is that allowed?**
Bots run the unmodified `claude` binary on a sign-in you make yourself, on your own machine.
Anthropic's [legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance) says
its policy does not "prevent an end user from signing in to the unmodified Claude Code binary with
their own Claude subscription". It also says Pro and Max limits "assume ordinary, individual
usage", and these rules have changed several times in 2026. We read them as allowing one person to
run OpenBots on their own sign-in. This is not legal advice: read the
[compliance contract](docs/launch/compliance-contract.md) and the current pages.

**What does it cost?**
OpenBots is free. Bots spend your plan's limits (or your API or Bedrock bill), and routines add up.
The app shows your plan's meter and, per Bot, real token counts with an estimated share of your
plan window (an estimate, not a bill).

**Does it work when my computer is off or asleep?**
No. Bots and routines run while your computer and OpenBots run. With the service setup offers,
OpenBots keeps running when you log out and comes back after a restart, so an always-on machine
(a home server, a Mac mini) keeps your Bots available. A routine due while the computer was off is
missed, not run late.

**Can my team share one install?**
No. One owner per install. To share a Bot, export it as an `.openbots.json` file (no memory, no
secrets). Importing one shows a preview first, and it arrives with routines paused and no apps.

**Can Bots talk to each other?**
Through [handoffs](docs/guide/handoffs.md), one step at a time, with your OK. Group chats between
Bots come later.

**Is there a native phone app, a voice mode, or Slack and Telegram bridges?**
No. The web app installs on your phone, and pushes come by Web Push or ntfy.

**Can I use the chat server's own web page?**
It isn't part of OpenBots, and answering a Bot's approvals there skips OpenBots' checks. See
[Safety](docs/guide/safety.md#the-servers-own-web-ui).

## Development

Contributor and agent guide: [AGENTS.md](AGENTS.md). Design, research and the build plan:
[docs/](docs/README.md).

```sh
npm run setup         # Node 24
npm run dev           # a dev server on :4773 (a fake model, no real calls) and the web app on :5174
npm run openbots -- pair   # a pairing link for the dev web app (`openbots <command>` for the dev stack)
npm run check         # the checks every change must pass
```

Dev state lives in `~/opne-bots-dev/`. Dev and `openbots start` use the same default ports: run one
at a time, or start your install on other ports.

## Credits

- [T3 Code](https://github.com/pingdotgg/t3code) (MIT, T3 Tools Inc.): the chat server OpenBots
  runs unmodified, with its providers, chats, routines, and the UI primitives in
  `packages/bot-ui`.
- [Executor](https://github.com/UsefulSoftwareCo/executor) (MIT, Rhys Sullivan): the vault and
  runtime for connected apps.

## License

MIT — see [LICENSE](LICENSE).
