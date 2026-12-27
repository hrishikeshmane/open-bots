# Safety and your data, in full

The [README](../../README.md) has the short version. This page has all of it,
and how to check each claim yourself.

**Use it on a computer only you use.** If other people have their own accounts on it, one of them could
get at your OpenBots. We are changing how the browser connects before we recommend it for shared
computers.

## How the pieces fit

```
 browser: the OpenBots web app (desktop, tablet or phone layout)
      │ WebSocket                       │ HTTP + bearer token
      ▼                                 ▼
 ┌─────────────────────────┐    ┌────────────────────────────────────────────┐
 │ chat server             │◀───│ openbots launcher                          │
 │ pinned,                 │    │ runs it and Executor; owns the Bots'       │
 │ unmodified              │    │ settings, grants and state; sends push;    │
 │ 127.0.0.1:4773          │    │ caps automatic runs. API on 127.0.0.1:4779 │
 └───────────┬─────────────┘    └────────────────────────────────────────────┘
             │ Claude Agent SDK: one session per Bot chat
             ▼
 ┌─────────────────────────────────────────┐ stdio ┌───────────────────┐    ┌───────────┐
 │ claude, the official CLI                │──────▶│ connectors-mcp    │───▶│ Executor  │──▶ Gmail,
 │ CLAUDE_CONFIG_DIR=~/.openbots/claude-bots│       │ this Bot's grant  │    │ (tokens)  │    Slack, …
 │ cwd ~/.openbots/projects/<bot>           │       └───────────────────┘    └───────────┘
 │ Bash in the sandbox (bubblewrap, socat)  │
 └─────────────────────────────────────────┘
```

- **The chat server** owns chats, durable runs, approvals, schedules and usage. OpenBots doesn't
  patch it. It's an open-source project OpenBots builds on (named in [NOTICES.md](../../NOTICES.md)).
- **The web app** (`apps/bot-web`) talks to the server through one adapter package, the only code
  that imports the server's client packages.
- **The launcher** (`apps/openbots`) does what the server can't from a browser: it writes files
  outside project folders (Bot settings, grants, Bot state), runs Executor, sends push and counts
  automatic runs. Its API answers only loopback requests that carry a key it gave out (below).
- Everything binds to 127.0.0.1. Remote access, when you turn it on, goes through Tailscale Serve
  on your own tailnet ([Your phone](remote-access.md)).

## The rules Bots run under

- **Each Bot's permission level decides what asks.** Claude Code asks before anything that writes,
  sends or deletes: shell commands, file edits and app calls. It enforces this from the Bots'
  `settings.json`; the persona can't turn it off, and bypass and auto mode are disabled. The
  launcher then answers Allow once for what the Bot's level runs, and records each answer. The
  default, **Asks for important things**, runs reads, web searches and fetches, edits and commands
  in the Bot's folder, and changes in your apps. It asks before sends, deletes, persona edits and
  commands that reach outside the folder. Payments, edits outside the folder and commands outside
  the sandbox ask at every level ([the levels](chat.md#approvals)). A Claude Bot's
  read-only commands (`ls`, `cat`, `uname`) run inside the sandbox without a card at every level; the
  work log shows every command. Codex Bots ask for every command, those too, and every file change;
  looking at a picture doesn't ask, and that runs in the sandbox as well. Handoffs, group chats, and Slack
  or Telegram chats always ask.
- **A Bot can't approve itself.** The server tool that answers approval cards is denied to Bots, as
  are the tools that message or launch other chats. A Bot runs only when you message it, a routine
  fires, or you let a handoff through. It has no timers, wakeups or background shells of its own.
- **The chat server's own tools go through a guard.** A Claude Bot may save its own routines,
  start helpers in its own folder and show Pages in its chat. A hook in the Bots' settings sends each of those calls to the
  launcher first, which pins it to the Bot's own project and folder and refuses the rest: at most
  10 routines of its own, 15 minutes apart, no webhooks; at most 3 helpers at once and 24 a day, one
  level deep; a Page's images only from the Bot's folder. Only your own chat can save routines;
  routine runs can start helpers and refresh Pages; handoffs, group chats and Slack or Telegram chats can
  do none of these. The server's tool that asks you for a secret on a card stays closed: secrets
  live only in Executor.
- **The shell runs in the sandbox.** Bash runs in Claude Code's sandbox (bubblewrap and socat on
  Linux, macOS's own Seatbelt on a Mac). It's required: if it's missing, Bots don't start until
  you install it or opt out. Its only
  way out is Claude Code's proxy, which refuses the server, Executor and the launcher on this
  machine (`127.0.0.1`, `localhost`, `0.0.0.0`, `::1`, `::`) and asks before the first connection to
  any other host. On Linux the sandbox's link to that proxy does not come up, so a Bot's shell
  has no outbound network at all (checked offline with Claude Code 2.1.352, the way the server runs a
  Bot session). On a Mac (checked offline with Claude Code 2.1.345) that link works: a Bot's shell
  connects nowhere directly, not even to a port or a socket on this computer, and reaches another
  host only through the proxy, once you allow that host on a card. That includes this computer's
  own network address (such as 192.168.1.20), where a program that listens on every address would
  answer; OpenBots' server, launcher and Executor listen on 127.0.0.1 only and stay out of reach.
  Bots still browse with WebFetch, which asks per site. See
  [FOUNDATION.md](../build/FOUNDATION.md) §5a, "Network".
- **Each Bot shell has its own home.** OpenBots' server and every Bot session run with a `HOME` of
  their own (`~/.openbots/home`), each Bot shell gets its own writable `$HOME` and
  `$TMPDIR`, and your real home stays hidden from sandboxed shells.
- **A Bot and git.** A Bot can use `git`, but its folder itself is never a repository, and on a
  Mac a repository goes in its temp folder ([A Bot and git](#a-bot-and-git)).
- **No sandbox, no acting apps.** Without the sandbox, approving any shell command can give the Bot
  full access to every connected app. So grants that write, send or delete are refused (or paused)
  until the sandbox is back, unless you opt in with a separate confirmation.
- **Bots can't edit their own rules.** Persona files, `CLAUDE.local.md`, `.mcp.json`, `.claude/`,
  the other files Claude Code loads from a project folder, and the Bots' settings are write-denied,
  to the file tools and to the sandboxed shell (each Bot folder's files are listed by path, since
  the Linux sandbox ignores patterns). Instructions or skills planted in a subfolder don't load.
- **At most 400 Bots on one computer.** Each Bot is kept apart from the others by name, and Claude
  Code reads the Bots' safety settings only up to 2 MiB. So OpenBots refuses the 401st Bot, or one
  sooner where folder paths are long enough that the settings would pass 1.75 MiB, and says to
  delete a Bot first. If the settings would ever pass 2 MiB anyway (Bots made by hand, a very long
  path), OpenBots never writes a file Claude would ignore: it writes a lock-down instead. Every Bot
  still answers but can't use any tool or app: the setup screen says **Too many Bots to keep apart**,
  the sidebar **Too many Bots · Delete one**, and in a chat a step the Bot tried reads **Couldn't run**,
  until you delete Bots or group chats you no longer use; then they work again by themselves.
  Keeping every Bot apart by name has a cost: each time a Bot is made or deleted, or a setting
  changes, OpenBots works out every Bot's safety settings again, and nothing else on the launcher runs
  meanwhile, so a Bot's next tool call can wait that long: about 0.7 seconds with 50 Bots, 1.3 with
  100, 2.4 with 200 and 6 with 400 (measured on a Linux workstation).
- **Your secrets are out of reach.** `~/.ssh`, `~/.aws`, `~/.claude`, `~/.codex`, `~/.config/gh`,
  `~/.netrc` and more (plus any folder in `OPEN_BOTS_SECRET_DIRS`) are read-denied to the tools and
  to sandboxed Bash. Claude Code and Codex themselves read your sign-in to run the Bots; the Bots'
  tools and shell can't. App tokens and keys stay in Executor, and Bots never see them.
- **Drafts show where they go.** An outbound draft card shows the resolved destination and
  audience. A destination that's new to this Bot, outside your domain, public or a look-alike needs
  a tap on it, and anything the card can't account for makes **View full request** mandatory
  before **Send**.
- **Only the MCP servers you allow.** Bots get the chat server's own MCP server and their
  connectors, plus servers you opt in to. Servers that other tools add to your config are denied by
  name and by pin.
- **Imports land quiet.** An imported Bot gets a preview with a lint first. It arrives with its
  routines paused and no apps granted, and it can't be given apps its file didn't ask for.
- **Saved rules are exact.** For a card the Bot's level asks about, "Always allow" saves one
  narrow rule for one Bot: one simple file command in its folder (`mkdir`, `touch`, `cp`, `mv`, `rm` or `rmdir`, byte for byte), one file,
  one web host, or one internal email address. Commands that run other code (shells, interpreters,
  package runners, `git`) never qualify. Every rule is listed in **Settings › Permissions** with Revoke.
  Claude Bots only.
- **Handoffs carry nothing but text and files.** The Bot that receives a handoff runs with its own
  folder, apps and approvals. Its cards for that handoff offer only Allow once and Deny, no saved rule
  answers them, and its answer waits for you before it goes back. See [Handoffs](handoffs.md).
- **A Bot's commands stay out of the other Bots' folders.** On Linux and on a Mac, a command a Claude
  Bot runs can't read, list or change anything in another Bot's folder or a group chat's. On Linux
  the sandbox hides your whole home folder and gives back only the Bot's own. On a Mac each other
  folder is denied by name, which leaves two differences:
  - A command can still see the names of your Bots and group chats, not what is in them.
  - The list of names has a limit, and long folder paths reach it sooner. Past it the Bot's commands
    don't run, or the Bot can't use any tool, until you delete Bots or group chats you no longer use.
- **Bots in a group chat keep apart.** In a group chat each Bot works in a folder of its own. It can't read the
  other Bots' files, other group chats or your private memory (`USER.md`, `MEMORY.md`), and it has no
  apps there. See [Group chats](rooms.md).
- **A cap on automatic work.** Routines and handoffs count against a per-Bot daily cap (48 by
  default). At the cap the launcher pauses the Bot's routines.
- **Every app call is logged.** See below.

### A Bot and git

A Bot can use `git`, with one rule: its folder itself is never a repository. When a session
starts, Claude Code runs `git` in the Bot's folder outside the sandbox, so a repository there
could make it start something outside the sandbox. OpenBots keeps an empty `.git` folder there
that the Bot can't write, so `git init` or `git clone` into the folder itself fails ("Read-only
file system" on Linux).

Where a Bot can keep a repository:

| | On Linux | On a Mac |
| --- | --- | --- |
| A subfolder of its folder (`git clone <url> code/app`, `git init notes/repo`) | Yes. You see it in the Bot's Files, and it goes when you delete the Bot. | No. Claude Code's own sandbox refuses every `.git/hooks` and `.git/config` there, so a clone stops with "Operation not permitted". |
| The Bot's own `$HOME` | Yes | No, for the same reason |
| The Bot's `$TMPDIR` | Yes | Yes |

The Bot's `$TMPDIR` is in `~/.openbots/bot-tmp`, which stays across restarts. On a Mac with a long
user name it is in `/private/tmp` instead ([Temp folder](install.md#on-a-mac)), which the Mac
empties when it restarts. On a Mac, `git` also needs Apple's command line tools
(`xcode-select --install`, [On a Mac](install.md#on-a-mac)).

### Every app call is logged

The per-Bot log records each call without its inputs (only a hash). An acting call is logged
before it is sent, and it's refused if that write fails. The launcher checks the log's hash chain
against heads it records, which catches a Bot or an accident changing or removing lines. Anyone
with your Unix account can rewrite the log and the heads alike.

### What this doesn't do

It doesn't separate Bots from each other or from your user account the way a VM would. All Bots run
as your user, on your machine, under the sandbox and deny rules above. A Codex Bot's approved
command can read another Bot's folder. The rules are only as good as your reading of each card,
and a level that runs a kind of request without a card runs a bad one too.

## Check it yourself

| Claim | Where to look |
| --- | --- |
| Claude Code asks before Bots act, and the launcher answers only what a level runs | The Bots' `settings.json` in `~/.openbots/claude-bots/` (bypass and auto mode disabled). In a checkout, `npm run verify:bots-offline` proves the rules bind with no model call (a run that skipped checks says NOT A PASS and exits 2), and `npm run verify:bots-permissions` proves it with one real Haiku message on the dev server. |
| Your plan, the official way | The unmodified `claude` binary, on your own Claude Code login, with a config dir only Bots use. No token reuse, no proxy, no shared accounts. [The compliance contract](../launch/compliance-contract.md) has Anthropic's own wording. |
| Per-Bot apps | The "Can access" line on every Bot, and the per-Bot activity log. |
| Bots are files you own | `ls ~/.openbots/projects/<bot>/`: `bot.json`, persona files, `USER.md`, `MEMORY.md`. |
| Codex Bots are locked down | `npm run verify:codex-bots-offline` in a checkout ([Codex Bots](codex-bots.md)). |
| The server is unmodified and pinned | `t3-pin.json`, `npm run lockstep`, `npm run t3:bump`. The open-source server OpenBots runs on ships about 50 commits a day. OpenBots pins one release of it and imports its client code in exactly one package, so an upgrade is one tested bump. |

### The Claude Code Connect Claude installs

When this computer has no Claude Code, **Connect Claude** downloads it from Claude Code's own
release host, the one its `install.sh` uses. Before anything runs the file, OpenBots checks:

- every request goes to `downloads.claude.ai` over https. Each redirect is checked before it is
  followed: it must stay on https and on that host, and at most five are followed. Each answer is
  given up after a minute without a byte, and the small files (the version, the manifest and its
  signature) are refused as soon as they pass 1 MB;
- the release's `manifest.json` carries a valid OpenPGP signature by Claude Code's release signing
  key, fingerprint `31DD DE24 DDFA B679 F42D 7BD2 BAA9 29FF 1A7E CACE`. The key is pinned in
  OpenBots' source (`apps/openbots/src/providerInstall.mjs`), not fetched, and its fingerprint is
  the one [Claude Code's docs](https://code.claude.com/docs/en/setup) publish. A missing or bad
  signature, another key, or a signed manifest of another version installs nothing;
- the signature is a version 4 RSA signature over the file itself, with SHA-256, SHA-384 or SHA-512,
  carrying its time in its signed part. Anything else (another algorithm, an older format, a text
  signature, two signatures, extra bytes) is refused, never skipped. Its checks are tested against
  signatures GnuPG made, and against Claude Code's own published signature;
- the download has exactly the size and sha256 that signed manifest lists for this computer and
  this version.

Then it runs the file once as `claude --version`, which must say the release's version, and only
then moves it into `~/.openbots/cli/bin/`. A failure at any step leaves that folder as it was.

What isn't checked: which version the host's `stable` file names (it is unsigned, so a release host
that lies could offer an older release that is still validly signed; OpenBots never lets one replace
a newer Claude Code it installed before, but the first install takes what `stable` names); whether
the key was revoked
(it stays pinned until OpenBots is updated); and the binary's own code signature on a Mac (the
manifest's signature is checked instead; Linux binaries carry none). Claude Code's own `install.sh`
checks only the sha256, against that same-host manifest, before it runs the file.

## Where your data lives

On your machine, under `~/.openbots/` (or `OPEN_BOTS_HOME`), owner-only (0700 dirs, 0600 files):

| What | Where |
| --- | --- |
| Bot folders: `bot.json`, persona, `USER.md`, `MEMORY.md`, `inbox/`, `out/` | `~/.openbots/projects/<bot>/` |
| Your chats, routines and paired browsers (the server's database) | the server's home inside `~/.openbots/` (`openbots status` prints its path) |
| The Bots' Claude config (their login is your Claude Code's) | `~/.openbots/claude-bots/` |
| The Codex Bots' config and login | `~/.openbots/codex-bots/` |
| Bot state (pins, sections, the Bot's chats) | `~/.openbots/bots-state/` |
| App grants and their activity logs | `~/.openbots/connectors/` |
| Saved approval rules and their audit | `~/.openbots/rules/` |
| The launcher's token, routine clock, limits, permission levels and handoff records; each group chat's messages | `~/.openbots/control/` |
| Each Bot's folder in a group chat: its persona copy and its notes there (`NOTES.md`) | `~/.openbots/rooms/<room>/<bot>/` |
| Executor's vault (app tokens) | `~/.openbots/executor/` |
| Push settings | `~/.openbots/notifications/` |
| Logs (secrets redacted in `openbots logs`) | `~/.openbots/logs/` |
| The `HOME` Bot sessions run with | `~/.openbots/home/` |
| The sandbox tools you recorded | `~/.openbots/tools/` |
| Old-glibc downloads | `~/.cache/openbots/` |
| The browser Bots' computers run (installed on your tap) | `~/.openbots/t3/tools/chrome-headless-shell/` |

A Bot you share exports as an `.openbots.json` file without memory or secrets.

### Who holds a key to the launcher

The launcher's API needs a key on every call. Who holds one:

- **Your computer's own key** sits in `~/.openbots/control/token`, readable only by you. The
  `openbots` command and your scripts use it. No browser ever gets it.
- **Each browser you connect gets a key of its own** when it opens a pairing link (or is approved
  with a code). It works only from that browser's address, only on this computer, and the launcher
  keeps only a fingerprint of it.
- **Each phone gets its own key** too, with fewer rights (it can use and answer Bots, not change
  what they may do).
- **A browser's or phone's key unused for 60 days opens nothing**, and that device leaves the
  list: connect it again with a new link or code.

So **Sign out others** (Settings › Computer › Manage devices) ends every other browser's and
phone's key at once, as well as its sign-in to the chat server: from then on they can't reach
OpenBots at all, not even its settings, until you connect them again with a new link or code. Links
and codes nobody has used yet stop working too. "Every other device is signed out." is said only
after your computer has been asked again and names nobody else; otherwise the page says who is still
signed in, and you press it again. A
single device's **Sign out** (tap its row: it also says when that device was paired and last seen,
what it is and the address it signed in from) does the same for that one, and so does
`openbots sessions --revoke`;
**Disconnect this browser** ends that browser's own key. Restarting OpenBots doesn't bring a key
back.

Only browsers and phones belong in that list. The chat server would also take another machine's
server, or an outside program, that has a pairing code: OpenBots signs those out as soon as they sign
in, with any device they paired, and before each start (`openbots logs` says which). That is a
safeguard, not a wall: someone with a code can use it as a browser does, so give a link or code only to
your own devices.

Before this, every browser on the computer shared one key. The first start of a version with
per-browser keys replaces it: each browser that held the old one swaps it for its own the next time
it opens, for two weeks, and shows your Bots on that visit with no reload. **Sign out others** ends
that swap at once, so a browser you didn't open since then has to connect again.

Wrong keys are slowed down: after 10 wrong tries in a minute at one browser's or phone's key, the
launcher refuses that key for the rest of the minute, even the right one. Wrong tries at anything
else are refused the same way, but never the computer's own key: nobody else's wrong tries can lock
you, or your Bots, out.

### What a paired browser keeps

So a reload shows your Bots and your last chat at once, and still shows them while your computer is
asleep, each browser you pair keeps a copy in its own storage, readable by anyone who can open that
browser's profile:

- your most recent chats with their text, the sidebar's list of chats and the server's settings:
  at most 200 chats and 32 MB together, 512 KB per chat (a longer chat is not kept);
- your Bots' names, looks and settings (each `bot.json`), at most 2 MB;
- what the page itself needs: the browser's sign-in for your computer, your preferences (its voice
  settings among them: the reading voice, speed, dictation language and microphone), unsent
  drafts (with the words of a message that couldn't be sent) and your reactions;
- for a card you just answered, until your answer reaches your computer: which request, the button
  you pressed and a hash of what it asked (no words from it). If the tab closes or the phone sleeps
  before the answer leaves, the card comes back saying "You pressed Allow once, but it didn't reach
  your computer", and nothing is sent until you press again. It is deleted after 10 minutes, and
  with the rest on sign-out.

A request waiting for your approval is never answerable from that copy: its card shows only once
your computer has confirmed it.

The copy of your chats and Bots is deleted:

- when you choose **Forget**, **Disconnect this browser** or a phone's **Sign out**;
- the moment the browser learns it was signed out: **Sign out others**, a browser or phone you
  revoked (`openbots sessions --revoke`, `openbots devices --revoke`), or a session that ran out.
  It then shows only "This browser was signed out" until you connect it again;
- on its next load, when it has not reached your computer for 7 days.

One limit to know: a browser can only learn it was signed out by asking your computer. If you sign
out a lost phone or laptop while your computer is off or out of its reach, that device keeps
showing what it last had for up to 7 days after its last successful connection, then deletes it.
To clear it sooner, clear that browser's site data, or have it reach your computer once.

## What leaves your computer

Every day:

- model requests, from Claude Code to Anthropic (or to your Bedrock or API endpoint), and from Codex
  to OpenAI (or your Codex provider);
- web pages and searches a Bot makes with Claude Code's own web tools (a fetch asks before it
  reaches a new site; this machine's addresses are blocked);
- app calls through Executor to the services you connected;
- with apps on, the app catalog and its icons from Executor's feed (catalog.executor.sh), each time
  OpenBots lists apps: when it starts, and when an app page or a Bot's chat shows them. It sends
  nothing about you or your Bots, only the request;
- pushes, if you turn them on: to the ntfy server you chose, and Web Push (encrypted for the
  browser) to the push service of each browser you turned **This device** on in.
- the text a reply's Read aloud speaks, only in a voice marked **Online** (Settings › Voice says so
  when you choose one): that browser sends it to the voice's maker. Other voices speak on the device.
  Dictation that isn't on this device asks first, once per browser.

Once:

- `openbots setup` downloads the pinned server from GitHub, and the installer a Node from nodejs.org when yours is missing or old (from a clone, `npm run setup` also downloads the packages it builds with, from npm);
- the pinned Executor release (checked by sha256) the first time OpenBots starts (unless you turned apps off);
- Claude Code from `downloads.claude.ai`, only when **Connect Claude** installs it because this computer has none ([what is checked](#the-claude-code-connect-claude-installs));
- on an old-glibc host, Debian's glibc packages and patchelf;
- the browser a Bot's computer runs, only when you press **Install the browser** in the Computer
  tab, run `openbots tools install`, or run `openbots setup` while a Bot's computer is on: one https
  download (about 132 MB) of the build OpenBots pins, from Google's Chrome for Testing site
  (storage.googleapis.com). A redirect is followed only on https and on that host, at most five.
  Its size and SHA-256 are checked against the ones written into OpenBots before it is unpacked.
  Unpacking then refuses anything that isn't a plain file or folder in the archive's one top folder,
  an entry whose own header disagrees with the archive's index, entries that share bytes, and any
  file larger than the index says; no file keeps a setuid bit or write access for other users.

Behind a proxy (`HTTPS_PROXY`), those one-time downloads and `openbots update` go through it. Your
proxy sees each download's host name (github.com and release-assets.githubusercontent.com,
deb.debian.org, files.pythonhosted.org, storage.googleapis.com, downloads.claude.ai) and encrypted
bytes, as any network on the way would. The files are public and pinned, and each is checked by size
and SHA-256 (Claude Code's by its signature) after it arrives: a proxy that changes one makes it
fail, with a message that says a proxy may be in the way. OpenBots' calls to itself on this computer
never go through a proxy, so no launcher key, pairing code or Bot data reaches one (measured with a
recording proxy through a setup, a start, a pairing link and every download). Claude Code, Codex and
Executor follow the proxy settings they are started with, as they do without OpenBots.

When you import a signed Bot file that names a GitHub account: one request to GitHub for that
account's public SSH signing keys. It tells GitHub your IP address and the name. The answer is kept
for 5 minutes.

OpenBots has no telemetry. A started OpenBots sends nothing by itself except the app catalog
(above), the lookup of this computer's own name and the provider checks (both below): the launcher starts the chat server with its usage telemetry, its built-in trace exporter,
OpenTelemetry export and its provider update checks (a model list from GitHub, the CLIs' latest
versions from npm) off, and Executor with its telemetry off. Bots' Claude Code runs with its
non-essential traffic off (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`): no telemetry, error
reports or update checks; model requests and web fetches work as before.
`node scripts/qa/server-offline-e2e.ts` checks all of this offline, with OpenBots open in a browser.

What the chat server still sends, with no switch for it:

- **Provider checks**: to show whether Claude and Codex are ready, the server starts each provider
  you set up briefly (no prompt) when it starts, when you set one up, sign in or press
  Re-check, and when its provider settings change (with its own web UI open, also every 5 minutes;
  the OpenBots app doesn't ask for that). Each check sends exactly this: Codex asks OpenAI for its model list and for your
  ChatGPT plan's rate limits; with a Claude subscription sign-in, the server asks Anthropic for the
  account's usage credits. Both use your own sign-in, refreshed first when it is due; nothing
  else goes out from a check (Bots' Codex runs with its analytics and OpenTelemetry export off).
- **This computer's own name**: when an app connects, the server looks up this computer's name to
  learn its addresses. If the name isn't in the computer's hosts file, the question goes to your
  network's DNS server. Only the name is sent.
- **Usage prices**: when you open Usage, one plain download of LiteLLM's public model price list
  from GitHub (raw.githubusercontent.com, else api.github.com), at most once a day. Nothing else
  asks for it (New Bot, Edit and a Bot's panel don't); when it can't be fetched, OpenBots shows the
  last numbers it had and doesn't ask again for a day.
- **Pull requests**: for a chat on a git branch of a GitHub repository, the server looks up its pull
  request with your GitHub sign-in (`GH_TOKEN`, `GITHUB_TOKEN` or `gh`) every minute or two until
  the chat is archived. Bot folders aren't git repositories, so Bots' chats never do this.
- **A settings file it can't read**: the server's provider update checks are switched off in its
  settings file. If that file stops being valid while the server runs (a hand edit gone wrong), the
  server downloads its model list from GitHub at its next check. OpenBots won't start the server on
  such a file (fix or remove it); a dev stack starts over with a fresh one.

## The server's own web UI

The chat server OpenBots runs has a raw web UI of its own, at its port (`http://127.0.0.1:4773`).
It isn't part of OpenBots, and nothing in OpenBots links to it. Answering a Bot's approval there
skips OpenBots' checks (a Codex command card there can't show whether the command leaves the
sandbox), so answer approvals in OpenBots.

Opening it also contacts other sites, and it has no switch for that: every page loads its sign-in
service (Clerk, at clerk.t3.codes), and viewing a chat there loads site icons (through Google's icon
service and the sites themselves), images a message links to, and GitHub profile pictures. The
OpenBots app doesn't: it loads nothing from other sites, and shows a linked image only when you
click it.
