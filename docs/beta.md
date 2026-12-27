# Testing OpenBots

OpenBots is a web app for one person: a few AI teammates (Bots) that run on your own computer.
Each has its own job, memory and apps, and it asks before it does anything important.

Thanks for testing it. This page is everything you need: what to expect, how to install, what
leaves your computer, and how to tell us what broke.

## Who it's for

People who already use Claude Code (or Codex) in a terminal and want Bots that keep working on
their own computer: a morning plan, inbox triage, research, a weekly report. You'll need a Linux
machine or an Apple-silicon Mac that only you use and can leave on (a desktop, a Mac mini, a home
server or a cloud desktop), and you should be fine with a rough edge or two: this is an alpha, an
early test version.

## What works today

- Chat with your Bots in a browser, on your computer or from your laptop over SSH
  (`openbots connect`).
- A permission level per Bot. By default a Bot reads, searches, edits in its own folder and
  changes things in your apps without asking. Sends, deletes and commands outside its folder wait
  for your tap, on a card that shows exactly what it will do. Bot commands run in a sandbox that
  can only write in the Bot's own folder.
- Memory in plain files you can read and edit; files in and out of each Bot's folder.
- Routines on a schedule, with a week view, catch-up and a daily cap on automatic work. Ask a
  Claude Bot for a routine and it saves it itself. Claude Bots can also start helpers and show
  Pages (reports and dashboards) in their chat.
- Handoffs between Bots, and group chats of 2 to 6 Bots in one conversation.
- 14 templates, sharing a Bot as a file, search, voice dictation and read-aloud.
- Connected apps (Gmail, Notion, Linear and many more), on from the start. Their tokens and keys
  stay in Executor's vault, and Bots never see them.
- Your phone over [Tailscale](https://tailscale.com/), with pushes.

## What doesn't work yet

Honest list. If one of these blocks you, say so: it helps us decide what comes next.

- **Use it on a computer only you use.** If other people have their own accounts on it, one of them
  could get at your OpenBots. We are changing how the browser connects before we recommend it for
  shared computers.
- **On Ubuntu 23.10 and later, Bots run no commands**, and a Bot's own browser doesn't start. They
  chat, edit files in their folder and use apps. Ubuntu's own protection (AppArmor) stops the sandbox
  their commands need. Setup names one step with `sudo`; it lets connected apps send, change and
  delete, but commands still don't run after it
  ([Every command a Bot runs fails](guide/troubleshooting.md#every-command-a-bot-runs-fails)).
- **On Linux arm64**, Bots run commands only with a `bubblewrap` of 0.12.0 or newer from your
  distribution, or one you build, and a Bot's own browser needs the one you build ([The sandbox without root](guide/sandbox-without-root.md)).
- **On Linux, an API key that is only in Claude Code's settings file is not used.** The first screen then
  asks you to connect Claude. Give OpenBots the key instead
  ([how](guide/install.md#set-up-only-if-something-needs-you)).
- **If OpenBots takes more than 5 seconds to answer every time**, for example on a very overloaded
  computer, the page can't connect until it is faster.
- **Connected apps were tested with a stand-in app**, not yet with a real Gmail or Slack account.
- **Linux (x64 and arm64) and Apple-silicon Macs only.** No Intel Mac. Windows works only inside
  WSL 2 ([On Windows](guide/windows.md)), tried on a Windows Server runner, not yet by a person on
  Windows 11. On a Mac, Bots' commands run in
  macOS's own sandbox, checked at setup and every start, with a home of their own: they can't read
  your home folder or your keychain ([On a Mac](guide/install.md#on-a-mac)). The Bots' browser (the
  Computer) is Linux only.
- **The Mac app isn't signed by Apple yet.** The first time, macOS says "OpenBots" Not Opened:
  click **Done**, not the highlighted Move to Trash, then **Open Anyway** in System Settings ›
  Privacy & Security ([step by step](guide/install.md#open-it-on-a-mac)). Installing the app with
  `install.sh --app` skips that.
- **Nothing is on the npm registry.** Releases come from GitHub: the desktop app, or one line in a
  terminal, and `openbots update` moves to the next one.
- **Claude replies arrive a paragraph at a time** (the chat server we build on sends them that way);
  the app shows each one at a reading pace.
- **Connected apps on an older Linux** (glibc older than 2.35, such as Ubuntu 20.04 or Debian 11) run with
  OpenBots' own system libraries; musl systems (Alpine) can't run them. Google and Microsoft apps also
  need a sign-in key you make once (a card walks you through it).
- **The phone needs Tailscale** on the computer and the phone. There's no public link.
- **Group chats take Claude Bots only.** Codex Bots ask for every command and file change, whatever
  their permission level, offer only Allow once or Deny on their cards, and can't save routines,
  start helpers or show Pages.
- **Routines** can't be triggered by a webhook from outside, and there's no cron syntax.
- **Signing in with an AWS SSO profile is untested.** API keys, Claude plans and plain Bedrock
  profiles work.
- A chat can't be rewound: **Send again** sends a new message, and **Edit** sends your edit as a new one.
- Search lists one match per chat in ⌘K (open the chat and press ⌘F for the rest).
- Reactions are kept in the browser you made them in.

## Install

You need Linux (x64 or arm64) or an Apple-silicon Mac, and a Claude plan that includes
[Claude Code](https://code.claude.com/) (or an Anthropic API key, or Amazon Bedrock). If you
already use Claude Code, OpenBots finds it and uses its sign-in. If you don't, the first screen
installs it and signs you in (**Connect Claude**).

Download the desktop app from [the releases page](https://github.com/hrishikeshmane/open-bots/releases)
and open it ([which file, and what a Mac asks](guide/install.md#the-desktop-app)). Or, in a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh
```

It checks the download's sha256 before anything runs and brings its own Node when yours is missing
or old.

Setup asks nothing and takes about a minute. It ends by opening
OpenBots in your browser, signed in (over SSH it prints a link instead: open it from your laptop
with `openbots connect`, [From your laptop](guide/install.md#from-your-laptop)). The first Bot,
OpenBot, says hi. Details and every option: [Install in detail](guide/install.md).

If something goes wrong, `openbots setup` again is always safe: it repairs what's off and leaves
the rest. [Troubleshooting](guide/troubleshooting.md) has the usual fixes.

### Update

```sh
openbots update
```

It finds the newest release on GitHub, checks it against the release's `SHA256SUMS`, installs it
beside the running version and switches to it, and goes back to the previous version by itself if
the new one doesn't come up within 2 minutes (longer only while your chats are being copied or
changed for it). Your Bots and chats carry over. A release file you
were given works too: `openbots update ./openbots-<version>.tgz --sha256 <its sha256>`. From a
clone, `git pull` and the clone's steps again instead.

## Your data

**Stays on your computer:** everything OpenBots keeps, all in `~/.openbots/`, readable only by
you: Bot folders and memory, chats, routines, approvals and their history, app grants, the Codex
Bots' own sign-in, and logs. Claude Bots use your Claude Code sign-in and nothing else of
`~/.claude`. Your `~/.codex` is never used.
OpenBots has no telemetry and no account with us: we see nothing unless you send it.

**Goes to your model provider** (Anthropic, Amazon Bedrock or OpenAI, under your own plan and
their terms): what a Bot works with in a turn. That's your messages and the files you attach, the
Bot's persona and memory files, the output of the commands it runs, the pages it reads and what
your connected apps return to it.

**Goes elsewhere only when you use it:** web pages a Bot opens (it asks before a new site), calls
to the apps you connected, and pushes to your phone if you turn them on. The full list:
[Safety and your data](guide/safety.md#what-leaves-your-computer).

## Send feedback

Anything confusing, missing or nice: open the repository's issues and pick **Feedback or idea**.
Plain words are perfect; a screenshot helps.

## Report a bug

Think you found a way around OpenBots' safety? Issues are public, so leave the details out: open one
that says only that you have a security problem to report, and wait for an answer there.

For anything else, open an issue and pick **Bug report**. It asks for:

- your system (for example "Ubuntu 24.04, x64") and how you installed (the desktop app, the one-line
  installer or a clone);
- `openbots --version`;
- what `openbots status` prints;
- the steps, what you expected and what happened instead (the exact error words help most);
- a screenshot, if it shows the problem.

`openbots status` and `openbots logs` are made to be pasted: they print your home folder as `~`,
hide this computer's name and your Tailscale address, and remove tokens and pairing links. Read what
you paste anyway, and **never paste a token, an API key, a pairing link or a password**. Screenshots
aren't redacted: the sidebar shows your computer's name, and chats show your own words, so crop
what you'd rather keep private. Don't paste `openbots status --json`: it keeps exact paths for
scripts.

## Uninstall

```sh
openbots uninstall
```

It lists what it removes and asks. It stops OpenBots and removes its service, the `openbots`
command and the installed versions. Then it asks whether to delete `~/.openbots` (your Bots, chats
and apps) and the download cache `~/.cache/openbots` too, with their size (about 1 GB together);
"no" is the default. Nothing of OpenBots keeps running.

To remove everything without the second question, use `openbots uninstall --purge`. Kept them and
want them gone later? Uninstall's last line is the command that deletes them:
`chmod -R u+w ~/.openbots ~/.cache/openbots && rm -rf ~/.openbots ~/.cache/openbots`.

If you connected apps, also revoke OpenBots' access in each service's own settings: deleting the
files doesn't sign it out there. More: [Remove OpenBots completely](guide/install.md#remove-openbots-completely).
