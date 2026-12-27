# Install in detail

The [README](../../README.md#install) has the short path: download the desktop app, or run one line
in a terminal. This page has the details behind both: the app on a Mac and on Linux, what the
installer does, what you need, what setup installs and does, the first run, always on, updates,
older hosts, other ports, other state dirs, paired browsers, and a full removal.

## Two ways to install

| | Desktop app | In a terminal |
| --- | --- | --- |
| **For** | Your own Mac or Linux desktop | A server, a computer without a desktop, or if you prefer a command |
| **How** | Download it from [the releases page](https://github.com/hrishikeshmane/open-bots/releases) and open it | `curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh \| sh` |
| **Needs** | Nothing else installed | `curl` or `wget`, and `tar`. It brings its own Node when yours is missing or old |
| **Asks** | Nothing | Nothing |
| **Then** | The app opens on your first Bot | At a desktop, OpenBots opens in that computer's browser. Over SSH or with no desktop, it prints a sign-in link to open from your own computer ([From your laptop](#from-your-laptop)). `openbots` is the command from then on |

Both install the same OpenBots into `~/.openbots`, so you can start with one and use the other
later: the app's install has the `openbots` command too.

Your Bots run on [Claude Code](https://code.claude.com/). You don't install it first: if you
already use it, OpenBots finds it and uses its sign-in, and if you don't, the first screen
installs it and signs you in (**Connect Claude**, [What you need](#what-you-need)).

Use Codex and not Claude? Bots can run on Codex, with a few more steps and no first Bot made for
you: press **Not now** on **Connect Claude** (your Bots use your own Codex sign-in: run
`codex login` in a terminal if you have none yet), then
open **New Bot › Start blank** and pick **Bots (Codex)** as its provider. OpenBot, the first
Bot the app makes for you, waits for Claude. [Codex Bots](codex-bots.md) has the details.

## The desktop app

Every release has these files. Pick the one for your computer:

| Computer | File |
| --- | --- |
| Mac with Apple silicon | `OpenBots-<version>-arm64.dmg` |
| Debian or Ubuntu, x64 | `OpenBots-<version>-amd64.deb` |
| Debian or Ubuntu, arm64 | `OpenBots-<version>-arm64.deb` |
| Any other Linux, x64 | `OpenBots-<version>-x86_64.AppImage` |
| Any other Linux, arm64 | `OpenBots-<version>-arm64.AppImage` |

The app carries its own runtime and the chat server, so its first open downloads nothing for
them: it unpacks, sets OpenBots up with no questions, and opens on your first Bot. Closing the
window leaves your Bots running; the tray menu has **Quit and Stop Bots**. The app doesn't turn
on the [always-on service](#always-on) by itself yet: Settings › Computer › **Keeps running after
a restart** does, and so does `openbots setup` in a terminal. A build without the chat server inside
downloads it on its first open; when that download gets no answer or drops part way, the app says to check the
connection (and a proxy, if you use one), with **Try again**, and shows the terminal install below
as the other way in.

Settings › General › Desktop app has **Open at login** (a login item on a Mac, an entry in
`~/.config/autostart` on Linux; it opens to the tray) and the keys for **Quick ask**, the small
window that sends to your last Bot from anywhere (`Alt+Shift+Space` until you change them). The
tray's **Start at Login** is the same switch.

There is no app for Intel Macs: the chat server has no build for them. Run OpenBots on a Linux
machine instead and open it from the Mac's browser ([From your laptop](#from-your-laptop)).

### Open it on a Mac

Open the `.dmg` and drag OpenBots into Applications. Then open OpenBots from Applications.

**The first time, macOS stops it, and its default button throws the app away.** OpenBots isn't
signed by an Apple developer account yet, so macOS can't check who made it, and it holds back any
such app your browser downloaded. You'll see:

> **"OpenBots" Not Opened**
> Apple could not verify "OpenBots" is free of malware that may harm your Mac or compromise your
> privacy.
>
> [ **Move to Trash** ]  [ Done ]

**Click Done.** Don't press Return: the highlighted button is Move to Trash, which puts the app in
the Trash. Then, once:

1. Open **System Settings** (in the Apple menu), then **Privacy & Security** in the
   sidebar.
2. Scroll down to **Security**. It says "OpenBots" was blocked to protect your Mac. Click
   **Open Anyway** beside it. (The button is there for about an hour after macOS stopped the app;
   if it's gone, open OpenBots once more, click Done, and come back.)
3. Type your password or use Touch ID.
4. Open OpenBots from Applications again. If macOS asks once more whether to open it, choose
   **Open Anyway**, not Move to Trash.

OpenBots then opens on your first Bot, and from then on it opens like any other app. If it went
to the Trash, drag it from the Trash back into Applications (or download it again) and start
from the top.

**Or skip all of that** and let a terminal fetch the app. A file `curl` downloads isn't marked as
coming from the internet, so macOS doesn't hold it back; the installer checks the app's sha256
against the release before it unpacks it:

```sh
curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh -s -- --app
```

It puts `OpenBots.app` in `~/Applications` and opens it. The one-line installer without `--app`
installs the `openbots` command instead of the app, so macOS has nothing to ask about there either.

One thing a Mac doesn't have yet: [a Bot's own browser](computer.md) works on Linux only today.
Chats, connected apps, routines and group chats all work on a Mac.

A Bot that runs `git` needs Apple's command line tools. Without them, `git` is a stand-in that only
offers to install the tools, so the Bot's command fails; `python3` does the same unless you installed
a Python of your own. `openbots status` and `openbots setup` say so. Run `xcode-select --install`
once; no restart is needed.

### Open it on Linux

- **Debian and Ubuntu:** `sudo apt install ./OpenBots-<version>-amd64.deb` (or `-arm64.deb`).
  OpenBots is then in your applications menu, and `apt remove openbots` removes it.
- **Any other distribution:** make the AppImage runnable and open it:
  `chmod +x OpenBots-<version>-x86_64.AppImage && ./OpenBots-<version>-x86_64.AppImage`. It adds
  itself to your applications menu the first time it runs, and again if you move the file. Where
  FUSE isn't set up it says so: add `--appimage-extract-and-run`. Or let the installer fetch it,
  with its sha256 checked first: add `--app` to the one-line command, as for a Mac. It goes to
  `~/.local/share/openbots/OpenBots.AppImage`.

An AppImage keeps a copy of its own runtime in `~/.local/share/openbots/runtime/<version>/`
(about 300 MB), because your Bots keep running after the window closes. It removes an older
version's copy once nothing runs from it.

Bots' commands run inside a sandbox that needs `bwrap` and `socat` on Linux
([What you need](#what-you-need)). The app says so on its first screen when they're missing and
gives the one command that installs OpenBots' own copies, with no `sudo`. **On Ubuntu 23.10 and
later Bots run no commands**, because AppArmor blocks the sandbox. They still chat, edit files and use
apps. The first screen gives one `sudo` step there: with it, connected apps may send, change and
delete, but commands still don't run
([Ubuntu: AppArmor blocks the sandbox](troubleshooting.md#ubuntu-apparmor-blocks-the-sandbox)).

## The one-line installer

```sh
curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh
```

On a computer with Claude Code signed in, this is all it prints (about half a minute, most of it
the server download, shown as it goes: 172 MB on Linux x64, 164 MB on Linux arm64, 143 MB on a
Mac; the lines below are from Linux x64):

```text
Installing OpenBots <version> (linux-x64) into ~/.openbots
  checked openbots-<version>.tgz against the release's SHA256SUMS
OpenBots <version>
  ✓ Installed       the openbots command is in ~/.local/bin
  ✓ Server          downloaded (172 MB)
  ✓ Claude Code     <its version> found, signed in
  ✓ Running         http://127.0.0.1:5174, on this computer only, and it starts by itself after a restart

OpenBots is open in your browser, signed in. Say hello to your first Bot.
Next time: openbots open
```

Something that needs you gets a line of its own with what to do: Claude Code missing or signed out
("the first screen installs it for you" / "signs you in"), a port in use (setup stops before it
downloads anything and names the program holding it), or sandbox tools that can't run here.

What it does, in order:

1. Works out your system (Linux or macOS, x64 or arm64) and finds the newest release. While there
   is no stable release yet it takes the newest prerelease; with no release at all it stops there
   and writes nothing.
2. Downloads the release's `openbots-<version>.tgz` and its `SHA256SUMS` over https into a
   private folder inside `~/.openbots`, and checks the file's sha256 against that list. If they
   differ it stops there: nothing is unpacked, nothing runs, and the download is removed.
3. Picks a Node to run OpenBots on: the `node` on your `PATH` when it is 24.13.1 or newer.
   Otherwise it downloads Node 26.14.0 from nodejs.org into `~/.openbots/node-runtime/`, checked
   against a sha256 written in the installer, and uses that. Your system's Node is never touched.
4. Hands over to `openbots setup`, which asks nothing. Setup also turns on the always-on service,
   so OpenBots comes back after a restart ([Always on](#always-on)): a user service on Linux, a
   login item on a Mac, two crontab lines where there is neither. Add `-- --no-service` to skip it.
   With `OPEN_BOTS_HOME` set to a folder of your own it stays off unless you add `-- --service`.

It never uses `sudo` and never edits your shell's startup files: when `~/.local/bin` isn't on your
`PATH` it prints the one line to add and the file your shell reads at a new terminal: `~/.zshrc`
for zsh (a Mac's default), `~/.bash_profile` for bash on a Mac, `~/.bashrc` for bash on Linux, and
a `fish_add_path` line for fish. `--no-setup` prints the same line. Stopped with Ctrl-C, it says
"Install stopped. Run the same command again to carry on.", and running the same line again
carries on. Everything it writes is inside your home folder, with one
exception: on a Linux with no user service manager, the always-on service is two lines in your own
crontab.

**Run it again any time.** With the same release installed it downloads nothing and runs setup,
which repairs what's off and says "Nothing changed" when everything is right. With a newer release
out it updates, the way `openbots update` does.

| Option | What it does |
| --- | --- |
| `--version X` | Install exactly release X |
| `--app` | Install the desktop app instead of the command |
| `--yes` | Passed on to setup and update: no question, for a script (an update then restarts without asking) |
| `--no-setup` | Install the command only; run `openbots setup` yourself later |
| `--dry-run` | Print what it would download and where it would go; write nothing |
| `-- ARGS` | Pass ARGS on to `openbots setup`, for example `-- --no-service` to not keep OpenBots running across restarts |

Options go after `sh -s --`: `curl -fsSL …/install.sh | sh -s -- --dry-run`. `OPEN_BOTS_HOME`
picks another state folder and `OPEN_BOTS_BIN_DIR` another folder for the command; both must be
inside your home.

To read it before you run it, download it first:
`curl -fsSLO https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh`, read
it, then `sh install.sh`. Each release also carries the `install.sh` it was built with.

On a minimal Linux image Node needs one library the image may lack. The installer names it when
that happens: `apt install libatomic1` on Debian and Ubuntu, `dnf install libatomic` on Fedora.

## What you need

| | |
| --- | --- |
| **Computer** | Linux on x64 or arm64, or a Mac with Apple silicon ([On a Mac](#on-a-mac)). Old distributions work too ([Older Linux](#older-linux-glibc-older-than-228)). No Intel Mac. Windows through WSL 2 only ([On Windows](windows.md)). |
| **Apps** (optional) | Connected apps need glibc 2.35. On an older Linux (Amazon Linux 2 has 2.26) they run with OpenBots' own system libraries, nothing to install ([Older Linux](#older-linux-glibc-older-than-228)). |
| **Node** | Nothing to install. The desktop app brings its own runtime, and the installer uses your Node when it is 24.13.1 or newer, else brings one ([The one-line installer](#the-one-line-installer)). From a checkout: Node 26.14.0 and git. |
| **Claude** | A Claude plan that includes Claude Code (for example Pro or Max), an Anthropic API key, or Amazon Bedrock. Already use [Claude Code](https://code.claude.com/)? OpenBots finds it on your `PATH` and in the usual install folders (`~/.local/bin`, Homebrew, `/usr/local/bin`, npm, bun and Volta) and uses its sign-in. Don't have it? The first screen installs it for you and signs you in (**Connect Claude**, [below](#set-up-only-if-something-needs-you)). Installed later by hand, it is picked up within a minute, with no restart. |
| **Codex** (optional) | For Codex Bots: the Codex CLI, 0.166.0 or newer (an older one is named as too old, never as ready), and a ChatGPT plan that includes Codex. Once `codex` is found the same way, **Bots (Codex)** sets itself up and shows in the provider picker. Codex Bots use your own Codex sign-in ([Codex Bots](codex-bots.md#the-sign-in)). |
| **Usage** | Bots and their routines use your plan's usage, like your own sessions do. Claude Bots use your Claude Code sign-in and nothing else of `~/.claude`: none of your settings, hooks, `CLAUDE.md`, agents, skills, plugins or MCP servers. Codex Bots use your Codex sign-in and nothing else of `~/.codex`. |
| **The sandbox** (Linux) | Nothing to install on Linux x64: OpenBots brings its own `bwrap` and `socat`, pinned by sha256 in the release and tried on your computer before they are used. Your distro's own are used instead when they work (bubblewrap 0.12 or newer: older ones have [CVE-2026-87766](https://github.com/containers/bubblewrap/security/advisories/GHSA-pxhw-h44j-8pfx)). When Claude Code would run an older one of your distro's ahead of OpenBots' own, setup prints one `sudo` step that puts OpenBots' copy first ([the sandbox tool has a known flaw](troubleshooting.md#the-sandbox-tool-claude-code-runs-has-a-known-flaw)). On arm64 there are no copies of OpenBots' own yet: your distro's `bubblewrap` (0.12.0 or newer) and `socat`, or [build them once](sandbox-without-root.md#2-or-build-them-by-hand). **Ubuntu 23.10 and later: Bots run no commands there**, also after the `sudo` step setup prints ([why](troubleshooting.md#every-command-a-bot-runs-fails)). |
| **Disk** | About 500 MB for an install (two versions kept for a rollback, plus the server's runtime copy). When an update changes your chats' database, OpenBots keeps a copy of it too ([Going back](#going-back-a-version)). A checkout with its installs is about 1.8 GB. |
| **A proxy** (optional) | Set `HTTPS_PROXY` (`http://host:port`, with a sign-in `http://user:password@host:port`) and OpenBots' own downloads use it by themselves: the server, Debian's glibc and patchelf on an older Linux, the sandbox tools from a URL, Executor, the browser for Bots, Claude Code and `openbots update`. A host in `NO_PROXY` is reached directly (`example.com` covers the names under it, `*` covers every host). Each download is checked by size and SHA-256 (Claude Code's by its signature) after it arrives, so a proxy that answers with a page of its own fails the check, and the message says a proxy may be in the way. A proxy's password is never printed. OpenBots' calls to itself on this computer (127.0.0.1, `localhost`) never go through a proxy: it adds them to `NO_PROXY` for itself and the programs it starts, also when the proxy or `NO_PROXY` is set in `config/host.env`. What a proxy sees: [What leaves your computer](safety.md#what-leaves-your-computer). |
| **A short home path** | The sandbox's sockets live in `~/.openbots/bot-tmp`, and that path must be 72 bytes or less: a home folder of up to about 50 characters (`/home/you` is fine). Setup and the app's first screen say so when it's too long; then pick a shorter state folder with `OPEN_BOTS_HOME` ([Another state dir](#another-state-dir)) and run `openbots setup` again. |

### Get Node

You don't need to: the installer brings Node when yours is missing or older than 24.13.1, into
`~/.openbots/node-runtime/`, and `openbots uninstall` removes it again. If you'd rather use your
own, install it first and the installer uses it. Check with `node --version`. Any of these works:

- **From nodejs.org:** download the "Prebuilt Binaries" for Node 24 or newer from
  [nodejs.org/en/download](https://nodejs.org/en/download), unpack it and put its `bin` on your `PATH`:

  ```sh
  mkdir -p ~/node && tar -xJf node-v24.*-linux-x64.tar.xz -C ~/node --strip-components=1
  echo 'export PATH="$HOME/node/bin:$PATH"' >> ~/.bashrc && . ~/.bashrc   # or ~/.zshrc
  ```

- **A version manager** such as [nvm](https://github.com/nvm-sh/nvm) (`nvm install 24`) or
  [mise](https://mise.jdx.dev/) (`mise use -g node@24`).
- **Your distro's package**, if it has Node 24 or newer.

An older Linux (glibc older than 2.28, such as Amazon Linux 2 or CentOS 7) can't run the nodejs.org
build: `node` stops with "GLIBC_2.28 not found". The installer knows and fetches the
`linux-x64-glibc-217` build from
[unofficial-builds.nodejs.org](https://unofficial-builds.nodejs.org/download/release/) instead; by
hand, unpack that build the same way. OpenBots' own server needs nothing more: it brings a newer
glibc by itself ([Older Linux](#older-linux-glibc-older-than-228)).

## What you install

The installer and the desktop app both install the release's package, `openbots-<version>.tgz`,
and run its `openbots setup`, which asks nothing, so it runs the same in a script or CI. With an
install present, any copy of the command runs that install's (a bare `openbots` is `status` once
it has started; before that, at a terminal, it is `setup`, so a setup stopped halfway carries on).

- **One package, one pinned server.** The package holds the launcher and the web app, and pins the
  exact chat server it was tested with: the server's own release archive for your platform, by
  sha256. Setup downloads it once from GitHub (172 MB for Linux x64, 164 MB for Linux arm64, 143 MB for a Mac), checks it against that
  sha256 before anything unpacks it, and keeps it in `~/.cache/openbots`; nothing downloads it
  again when OpenBots starts or restarts. The desktop app carries that archive inside it, so its
  setup downloads nothing. There is no server to install by hand, and an update
  never moves the server on its own: it moves only with an OpenBots release. Offline, pass
  `openbots setup --server-archive <file>` (or set `OPEN_BOTS_SERVER_ARCHIVE`): the file is checked
  against the same sha256.
- **If you already run that open-source server** for your own coding (`~/.t3`, ports 3773 and
  3774), OpenBots never changes it, reads from it or connects to it. The launcher refuses those
  ports on every command, and its service has its own name (`openbots`), never that server's.
- **From a release file, by hand.** OpenBots isn't on the npm registry. The installer is the
  short way; the long way is the same steps yourself. Download `openbots-<version>.tgz` and
  `SHA256SUMS` from [the releases page](https://github.com/hrishikeshmane/open-bots/releases),
  check the file with `grep ' openbots-<version>.tgz$' SHA256SUMS | sha256sum -c -` (on a Mac
  `… | shasum -a 256 -c -`), then
  `npx --no-update-notifier --yes --package=./openbots-<version>.tgz openbots` from its folder in
  a terminal (the `./` matters: npm 11 runs a bare tarball path as a file; `--no-update-notifier`
  keeps npm's own "new version of npm" notice from coming after OpenBots' last line, for this one
  run; from a script, or with its output piped to a file, add `setup` at the end). That needs Node
  24.13.1 or newer. Stopped halfway (Ctrl-C), it says "Setup stopped. Run the same command again
  to carry on.", and the same command carries on (once setup has started OpenBots, it says OpenBots
  keeps running and `openbots stop` stops it). Or build the same
  package from a checkout with `npm run setup && npm run build`, then `npm run pack`, which prints
  the tarball's path and sha256. Either way it installs OpenBots into `~/.openbots/app` and runs
  setup; from then on use `openbots`.
- **Disk:** about 500 MB for an install: each version is about 35 MB, setup keeps two, the
  server's runtime in `~/.openbots/runtime` is about 300 MB, and its archive in the cache 143 to
  172 MB. An update keeps the runtimes the two kept versions pin. Chats grow from there, and
  the copy an update makes of them ([Going back](#going-back-a-version)) takes as much again.

### Files setup writes

| Path | What |
| --- | --- |
| `~/.openbots/app/versions/<version>/` | The package, its checksums checked (`SHA256SUMS`), with the server's pin (`t3-pin.json`). Read-only once installed. |
| `~/.openbots/runtime/` | The pinned chat server, unpacked from its release archive (on an old glibc, a patched copy). |
| `~/.cache/openbots/server/<sha256>.tar.gz` | The server's release archive, named by its sha256, so a reinstall needs no download. `OPEN_BOTS_CACHE_DIR` moves it. |
| `~/.openbots/app/current` | A link to the version that runs. |
| `~/.openbots/node-runtime/v<version>/` | The Node the installer brought, only when yours was missing or too old. `openbots uninstall` removes it. |
| `~/.local/bin/openbots` | A small `sh` command that runs `current` with the Node that installed it. Setup never replaces a file it didn't write (a checkout's `npm run install-cli` command stays). `--bin-dir DIR` or `OPEN_BOTS_BIN_DIR` puts it elsewhere. |
| `~/.openbots/config/install.json` | The installed versions, the command, the service. Owner-only. |
| `~/.openbots/config/service.env` | What the service runs with, since a service doesn't inherit your shell: a `PATH` with only Node's, Claude Code's, Codex's and Tailscale's dirs, the command's dir and the system dirs, plus the provider variables you said yes to. `openbots executor` commands read it too, so the Bots' settings they rewrite match what the service has, whatever shell you type them in. Owner-only, and denied to Bots. |
| `~/.config/systemd/user/openbots.service` | The always-on service, on Linux with a user service manager ([Always on](#always-on); `--no-service` writes none). |
| `~/Library/LaunchAgents/dev.openbots.service.plist` | The always-on service on macOS. |
| two crontab lines ending in `# openbots state=<id>` | The always-on service on Linux without a user service manager (Amazon Linux 2, for example). |
| `~/.openbots/config/crontab.backup-<time>` | Your crontab as it was before each change (owner-only, the newest five). |
| `~/.openbots/.openbots-state` | Marks the dir as OpenBots' own: `uninstall --purge` deletes only a marked state dir. |
| `~/.openbots/claude-bots/` | The Bots' own Claude config dir: their settings, rules and chat history (their sign-in is your Claude Code's). Don't delete it to remove your Bots: they stop, and OpenBots writes the settings again. See [Remove OpenBots completely](#remove-openbots-completely). |

## What `openbots setup` does

It asks nothing, takes about half a minute plus the download, and ends with OpenBots open in your
browser, signed in, on your first Bot. This is all of it on a healthy computer:

```
OpenBots 0.6.0-alpha.14
  ✓ Installed       the openbots command is in ~/.local/bin
  ✓ Server          downloaded (172 MB)
  ✓ Claude Code     2.1.335 found, signed in
  ✓ Running         http://127.0.0.1:5174, on this computer only, and it starts by itself after a restart

OpenBots is open in your browser, signed in. Say hello to your first Bot.
Next time: openbots open
```

While the server downloads, its line counts up (`downloading 92 of 172 MB`). Each step checks first,
so running setup again repairs what's off. A second run that changes nothing says "Already set up
and running: nothing changed." and `Open it: openbots open`, and opens nothing. Two setups started
at once both finish: neither removes what the other is installing.

What it does, in order:

1. **The ports.** Checked first, before anything is downloaded. If one of the usual ports (4773,
   5174, 4779) is taken, for example by another OpenBots on this computer, setup moves to a free
   one ten up and remembers it. A port you chose yourself (`--port`, `--web-port`,
   `--control-port`) that is taken stops setup with one sentence that names the program holding it.
2. **The install and the server.** This version is installed with its command, and the pinned
   server is downloaded once and checked ([What you install](#what-you-install)). A copy older than
   the installed one changes nothing: `openbots update` moves versions.
3. **The sandbox.** The same check the web app runs (bubblewrap must really start a sandbox, socat
   must relay). When your computer's own don't pass, OpenBots uses the pinned copies inside the
   package (Linux x64), tried here before they are used: no question, no `sudo`, no download
   (`--tools-from` takes another copy; [the sandbox without root](sandbox-without-root.md)). Setup
   never runs `sudo`. If the sandbox still can't work, one line says the one command to run.
   On Ubuntu 23.10 and later, whose AppArmor blocks every sandbox tool it has no profile for, it names
   a `sudo sh …` step, which brings back your apps' sends, changes and deletes but not your Bots'
   commands ([Ubuntu: AppArmor blocks the sandbox](troubleshooting.md#ubuntu-apparmor-blocks-the-sandbox)).
   A Bot's own browser waits until a Bot needs one: the Computer tab installs it then, and setup
   fetches it only when a Bot already has its computer on ([A Bot's own browser](computer.md)).
4. **Claude Code and Codex.** It looks for both and says in one line what it found, and whether
   Claude Code is signed in when the server already knows. It installs neither. With no Claude
   Code, the line says "the first screen installs it for you", and it does: **Connect Claude**
   ([below](#set-up-only-if-something-needs-you)). OpenBots is started, the Bots' own config dir is
   set up and registered with the server.
5. **Connected apps.** On. As OpenBots starts it sets up Executor, the vault for your apps'
   sign-ins, in the background (the first start downloads its pinned release, checked by sha256), so
   setup never waits for it. Setup says something about apps only when they couldn't start; then
   apps start the next time OpenBots starts, or now with `openbots executor start`. Executor needs
   glibc 2.35: on an older Linux (Amazon Linux 2 has 2.26) it runs with OpenBots' own system
   libraries ([Older Linux](#older-linux-glibc-older-than-228)), and `openbots status --verbose` says
   so. Where even that can't run (musl, such as Alpine)
   apps are skipped. `--no-apps` turns apps off for scripts and CI: nothing downloads, and OpenBots
   leaves them off until you turn them on. `--executor-port N` picks its port (default 4312).
6. **Always on.** Setup keeps OpenBots running after a restart: it installs a user service
   (systemd on Linux, a login item on macOS, two crontab lines where there is neither; [Always
   on](#always-on)) and starts it beside the OpenBots it just started, so nothing restarts. It asks
   nothing and never runs `sudo`. What is left gets one line: on a Linux where lingering needs an
   administrator, the `sudo loginctl enable-linger` command that makes it start at boot before you
   log in; an API key set in this terminal, which the service doesn't keep unless you say so
   (`openbots setup --service` asks); a computer with no service manager, where OpenBots runs until
   it restarts. `--no-service` leaves it off, and setup remembers that. Settings › Computer ›
   **Keeps running after a restart** turns it off and on again.
7. **The ending.** At a desktop it opens OpenBots in your browser, signed in. Over SSH, on a
   machine with no desktop, or from a script it prints one link instead, and over SSH the command
   that opens it on your own computer (`openbots connect`).

Off unless you ask, because it changes how your computer is reached:

- **Your phone.** `openbots setup --url tailscale` (or `openbots url` later) turns on your phone URL
  and ends on its QR code ([Your phone](remote-access.md)).

The only two questions setup can ask, both only with `--service` (or `--cron`) at a terminal:

| Question | When | Why it is yours to answer |
| --- | --- | --- |
| "ANTHROPIC_API_KEY is set in this terminal. Keep it for the always-on service too?" (default no) | `--service`, and an API key or `AWS_BEARER_TOKEN_BEDROCK` is set in the shell | It writes a secret to a file (`~/.openbots/config/service.env`, readable only by you, never by Bots). No safe default exists: without it the service can't reach Claude, with it a key is on disk. |
| "Lingering needs an administrator once: sudo loginctl enable-linger <you>. Run it?" | `--service` on a Linux where turning lingering on needs an administrator | It runs `sudo`. Setup never does that unasked. |

| Flag | What |
| --- | --- |
| `--check` | Only report, every row; change nothing. |
| `--verbose` | Say every step, not only what changed. |
| `--service`, `--cron` | Keep OpenBots running after a restart and ask the two questions above (`--cron`: with your crontab even where a service manager exists). Without them setup still installs the service, asking nothing. |
| `--no-service` | Don't install the always-on service, now or on a later setup (Settings, `--service` or `openbots service install` turns it on). |
| `--url tailscale` | Turn the phone URL on. |
| `--no-apps` | Turn connected apps off (nothing downloads; they stay off until Connect apps or `openbots executor setup` turns them on). |
| `--yes` | Never ask: the two questions above take their defaults (no, and no `sudo`). |
| `--tools-from DIR\|URL` | Another copy of OpenBots' prebuilt sandbox tools than the package's own, as `openbots tools install --from`. |
| `--bin-dir DIR` | Put the command in DIR. |
| `--forget-env NAME` | Stop keeping a variable for the service. Setup never drops a saved one otherwise: a shell without `AWS_PROFILE` or the API key leaves them as they are. |
| `--server-archive FILE` | The chat server's release archive from a file instead of a download, checked against the same sha256 ([What you install](#what-you-install)). |
| `--executor-port N` | The port of Executor, the connected apps' vault (default 4312). |

Without a terminal (a script, CI, the desktop app) setup asks nothing either and prints every row,
as `--verbose` does.

Your Bots reach Claude the way your own Claude Code does. Besides your sign-in, OpenBots reads the
provider variables in the `env` block of your Claude Code settings (`~/.claude/settings.json`, or
`$CLAUDE_CONFIG_DIR`'s), such as a Bedrock or API-key setup: provider names only, at every start
and every 30 seconds after, so a rotated token keeps working. It never writes that file or
copies them anywhere but the Bots' entry in the server's own settings, which Bots can't read.
For a service, setup also keeps this shell's provider variables by name (`CLAUDE_CODE_USE_BEDROCK`,
`AWS_REGION`, `AWS_PROFILE`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, …; never a key without the question above).
On macOS, Bot shells and hooks start without the credentials among them (Claude Code's
`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`); Claude's own calls still use them. On Linux that isn't in place
yet, so settings that hold a key or token aren't used there: give the Bots that provider through
`openbots setup --service`, which asks before it keeps a key.

## First run

Setup starts OpenBots and opens it. After a restart of your computer the service starts it by
itself, and `openbots open` opens it. With the service off, `openbots start` starts it again and
opens it in your browser, signed in.

OpenBots' chat server listens on 127.0.0.1:4773, the web app on http://127.0.0.1:5174 and the
launcher that manages them on 127.0.0.1:4779: on this computer only. On an older Linux, setup
also downloads a compatible glibc (about 3.5 MB, pinned by checksum).

### Open it, signed in

Setup and `openbots start` open a signed-in link in your browser when you run them at a desktop
(`xdg-open` on Linux). Over SSH, on a machine with no desktop, or from a script, they print it
instead. It opens OpenBot's chat, or **Set up** if something still needs you. Open the link
within a minute: it works once. The pairing code printed beside it is for another device only: type
it on the app's Connect page there, once, within 15 minutes. A browser on this computer needs the
link, because the link also brings the key it uses to check that OpenBots is really there before it
sends anything. `openbots open` opens a new link; `openbots open
--print` prints it with a QR code, for a machine with no browser, and `openbots pair` prints it
without one. Treat both as a password.

Another browser on the same computer needs no command: it shows **Connect this browser** with a
short code. Type that code where OpenBots is already signed in on this computer (the OpenBots app,
or a browser you connected before) and the new browser signs in by itself. A code works once, for
5 minutes, only on this computer, and only while its page is open: close that page, or sign the
browser in with a link instead, and the code is gone. A browser signed out from another device
(Settings › Computer › Sign out others) says **This browser was signed out** straight away, with a
new code to connect it again. Its key to OpenBots ended with it, so until then it can't reach
OpenBots at all ([Who holds a key](safety.md#who-holds-a-key-to-the-launcher)).

### From your laptop

No browser on that machine (a cloud desktop, a server)? From your Mac or Linux laptop, with Node
and ssh:

```sh
node openbots-connect.mjs you@your-server     # one file, inside the release's package (below)
```

It runs `openbots start` there (nothing happens if it's running), reads the install's real ports
and a new pairing link over SSH, and forwards those ports to the same ports on your laptop's
127.0.0.1, so the link works there unchanged. Then it opens the link in your browser. It stays in
the foreground: a dropped connection comes back by itself (after 1, 3, 10, then every 30 s), and
Ctrl-C closes the tunnel without stopping anything there.

- Your ssh setup is used as it is: `you@your-server` can be any `Host` from `~/.ssh/config`, with
  its keys, jump hosts and ports.
- An install in another state folder there, whose `openbots` command doesn't point at it: add
  `--remote-home '~/my-openbots'` (quoted, so your laptop's shell leaves the `~` alone).
- A port taken on your laptop (another `connect`, a local OpenBots) is refused: stop what holds it.
- The link never shows in your terminal. `--print` prints it and a QR code instead of opening a
  browser (connect needs that on a laptop without a desktop).
- `openbots-connect.mjs` is one file with Node's built-ins only, nothing to install: it is
  `dist/openbots-connect.mjs` inside the release's `openbots-<version>.tgz` (`npm run pack` also
  writes it beside the tarball). With OpenBots installed on the laptop, `openbots connect
  you@your-server` does the same.

The same by hand, if you'd rather (use your install's ports, `openbots status --verbose` shows them):

```sh
ssh -N -L 5174:127.0.0.1:5174 -L 4773:127.0.0.1:4773 -L 4779:127.0.0.1:4779 <host>
```

### Set up, only if something needs you

When something keeps Bots from running, the app opens one screen that shows only that one thing,
with one button. When nothing does, you never see it: the first Bot's chat opens. **Not now**
closes it; **Details** opens every check (**Settings › Advanced › Diagnostics**).

When more than one thing is in the way, it shows them one at a time, in the order they block a Bot:
reaching this computer, then the safety check for Bots' commands (see
[Bots' commands without root](sandbox-without-root.md)), then Claude.

**Connect Claude.** Your Bots think with Claude Code. One button does what is left, in order, with
no terminal:

1. It sets up the Bots' own Claude settings, `~/.openbots/claude-bots/`. Your `~/.claude` is never
   touched.
2. No Claude Code on this computer? It downloads Claude Code from its publisher, shows the
   progress, checks the download against the publisher's published checksum before running it, and
   keeps it in OpenBots' own folder, `~/.openbots/cli/bin/`. Nothing goes into `~/.local` or your
   `PATH`. A Claude Code you installed yourself is always used first.
3. It signs in: Claude's own sign-in page opens in your browser. If the page shows a code, paste it
   into the box under the button. **Copy link** gives you the page's address for another browser on
   this computer, **Cancel** stops, and **Try another way** shows the terminal route (`claude`, then
   `/login`).
4. It says **Connected** and opens your first Bot.

Already signed in to Claude Code yourself? The Bots use that sign-in, and there's nothing to do. A
sign-in made from this screen is kept for the Bots only, in `~/.openbots/claude-bots/`, readable by
you and never by a Bot. It is used only while you have no Claude Code sign-in of your own.

Using an API key or Amazon Bedrock instead? Set it in the shell you run `openbots start` from, then
restart. With the always-on service, run `openbots setup --service` in that shell: it keeps the
variables for the service (`~/.openbots/config/service.env`, readable only by you, never by Bots;
an API key only after a yes):

```sh
export ANTHROPIC_API_KEY=sk-ant-…                                         # an API key, or:
export CLAUDE_CODE_USE_BEDROCK=1 AWS_REGION=us-east-1 AWS_PROFILE=<profile>   # Bedrock
openbots setup --service && openbots restart
```

The Bots see your real `~/.aws/config` and `~/.aws/credentials` (see
[The server's own `HOME`](#the-servers-own-home)). Profiles from those files work; an AWS SSO
sign-in is untested.

**Something else.** If the app can't reach OpenBots on your computer, or the Bots' commands can't
run safely there yet, the same screen says that one thing and its one fix
([Troubleshooting](troubleshooting.md)).

Codex Bots ([Codex Bots](codex-bots.md)) and pushes ([Your phone](remote-access.md)) are optional
and wait until you want them. Apps are on from the start: connect one when you want it
([Connected apps](connectors.md)).

### Your first Bot

A new install opens into **OpenBot**, a general assistant made for you on the first visit. It
speaks first:

1. It says who it is.
2. It says what it sees on this install: how many other Bots you have, which apps it can already
   use, and whether you can connect one here.
3. It asks what to take on first, with three starter jobs and **I'll type my own**. The jobs
   follow what is connected: an inbox job when Gmail is, a today job when Google Calendar is,
   otherwise research, planning a week and keeping an eye on something. A job that needs an app
   says so, and picking it opens **Connect apps** there.

Pick a job with a tap or its key (**A** to **D**): it goes to OpenBot as your first message, and
it answers. **I'll type my own** puts the cursor in the message box, and anything you type first
works the same way. OpenBot asks no names: rename it, or tell it yours, in its settings and in
**Settings › General**. These first messages are OpenBots' own: no model call until you pick or
type. OpenBot is made once per browser.

Under the card, on the computer, OpenBot offers once to bring in what you had in Claude Code and
Codex ([Bring in](import.md)). It reads nothing until you tap **See what's there**, shows what it
would bring as counts, and after **Bring it in** says what came over as its next message. **Not
now** hides the offer; the same thing stays in **Settings › General**.

It offers one thing at a time. Once you've answered that offer, and OpenBot's first reply has
gone through, it offers once a short brief each morning ([Your morning brief](brief.md)): **Yes,
brief me** or **Not now**. An offer you leave unanswered stays, and the next one waits behind it.

<img src="../showcase/openbot-first-run-1440-dark.png" width="560" alt="OpenBot's first run: Hi, I'm OpenBot, an assistant that runs on your own computer; a line saying no apps are connected yet; a card asking What should I take on first? with three starter jobs and I'll type my own; then an offer to bring in your Claude Code or Codex agents">

### More Bots

<img src="../showcase/new-bot-templates-1440-dark.png" width="560" alt="The New Bot dialog: Import, a search, categories, the model the Bots run on, then the templates, starting with Chief of Staff, Inbox Triage, Expense Manager and Research Analyst">

1. Press **+** (New Bot), next to Search at the top of the sidebar.
2. **Start blank**, at the top, makes one from nothing. Or tap a template under it (14 of them, like
   Chief of Staff, Inbox Triage or Travel Planner; search or pick a category) to see what it makes,
   then **Create** makes it. **Customize**, in the same preview, opens a short form first
   (name, what it does, avatar, model; the rest under **More options**). Either form keeps what you
   typed if the page reloads, until the Bot is made or you close the tab. **Describe the Bot you
   want**, under the templates, drafts one from a sentence (one model call); you
   check the draft before it's made, and it arrives paused, with no apps.
3. The Bot's chat opens with a short hello: what it does and one way to start. It asks you
   nothing and makes no model call, so just write to it when you're ready. **Skip intro** (in
   **More options**, or for every new Bot by turning off **Intro chat** in **Settings › General ›
   New Bots**) opens the chat empty instead.

A template's routines start paused, so nothing runs until you say so. With Bots, OpenBots opens
on a Bot's chat (your starred one, else the first in the sidebar), and **Tasks**, at the top of the
sidebar, gathers everything that needs you.

<img src="../showcase/tasks-1440-dark.png" width="620" alt="The Tasks page: three things waiting on you, with Allow once on a command; Expense Manager working, with Stop; and replies done today. The sidebar lists six Bots in Daily, Personal and Work">

## Always on

Setup keeps OpenBots running when you log out and brings it back after a restart: it adds a user
service to your computer (one of the three below), as your user, never as root. `openbots setup
--no-service` doesn't, and `openbots service install` (or `openbots setup --service`) adds it later.
`openbots service show` prints what it writes. The service runs `openbots run`, OpenBots in the
foreground, so the service manager sees it stop. When OpenBots is already running, the service's
`openbots run` watches that one instead of starting a second, so turning it on from setup or
Settings restarts nothing; a crash after that is restarted by the service. `openbots service
install` hands a running OpenBots over to the service instead, with a pause of a few seconds.

**Settings › Computer › Keeps running after a restart** is the switch. Off disables the service
for the next restart (`systemctl --user disable`; on a Mac the plist moves out of
`~/Library/LaunchAgents` into `~/.openbots/service/`; or the crontab lines removed) and stops
nothing: OpenBots runs until the computer restarts. On turns it back on, again
without a restart. The row shows what the service manager says afterwards; when something is left
(lingering, a key the service doesn't keep) or a change failed, a line under it says so with the
command that does it in a terminal. Settings asks nothing and never runs `sudo`. A later
`openbots setup` keeps your "off". On a Mac, open OpenBots from Applications before you turn it
on: a copy opened from its disk image, or a downloaded copy macOS runs from a temporary place,
is gone after a restart, so the row says to move it instead of turning on.

- **Linux with a user service manager:** a systemd user unit, `openbots.service`, with
  `Restart=always`, and lingering turned on for your user (so it runs after you log out and starts
  at boot). Lingering needs an administrator on some distros: setup and Settings then say
  `sudo loginctl enable-linger <you>` in one line (until then it starts when you log in), and only
  `openbots setup --service` or `openbots service install` at a terminal offers to run it.
- **macOS:** a login item (launchd) that runs while you're logged in at the Mac, wrapped in
  `caffeinate` so the Mac doesn't idle-sleep while OpenBots runs. OpenBots doesn't use
  `launchctl disable` or `launchctl enable` (each leaves an entry in macOS's own list that outlives
  OpenBots and only an administrator can clear), so turning it off and removing it leave nothing
  behind. The one exception: a service an older OpenBots turned off that way is enabled again when
  you turn it back on, as macOS won't start it otherwise.
- **Linux without a user service manager** (Amazon Linux 2's systemd has none): two crontab lines,
  tagged `# openbots state=<id>` for this state dir. One starts OpenBots at boot; the other runs
  every 2 minutes and starts it again if it stopped. It's best effort: a crash costs up to about 3
  minutes. Every other line of your crontab stays exactly as it was, and the crontab as it was
  before each change is saved in `~/.openbots/config/crontab.backup-<time>`. If your crontab can't
  be read, nothing is written.

With a service, `openbots start`, `stop` and `restart` go through it. **A stop sticks:** the service
doesn't bring OpenBots back until `openbots start` or the next boot (with cron, `stop` leaves a
marker the 2-minute line obeys). `openbots status` says what keeps OpenBots running and leads with
anything wrong, with the fix (lingering off, the crontab lines gone, stopped by hand).

If OpenBots' supervisor hits five unexpected errors within a minute, it stops the server and
exits, so the service starts a fresh one. Its logs (`~/.openbots/logs/`: the launcher's, the
server's, the service's) rotate at 10 MB, keeping two older copies, all owner-only.
`openbots logs --service` shows the service's log too.

`openbots service uninstall` removes it and stops OpenBots (with cron, OpenBots runs until
`openbots stop` or a restart). By hand: `systemctl --user disable --now openbots.service` and
delete `~/.config/systemd/user/openbots.service`; `launchctl bootout gui/$(id -u)/dev.openbots.service`
and delete the plist; or `crontab -e` and delete the two lines ending in `# openbots state=<id>`.
Lingering stays on: it's a setting for your user, and
another service of yours may rely on it (`loginctl disable-linger "$(id -un)"` turns it off).

## Update

```sh
openbots update
```

It finds the newest release on GitHub, says the version it is moving from and to, and goes back
by itself if the new one doesn't start. While you're on a stable release it takes stable releases
only; on a prerelease it takes whatever is newest. When nothing is newer it says so and changes
nothing. Running the one-line installer again does the same.

`openbots update <version>` installs exactly that release, an older one included: that's how you
go back to a version you liked better ([what happens to your chats](#going-back-a-version)).

What it does, before any of the release runs: it downloads the release's `SHA256SUMS` and its
`openbots-<version>.tgz` over https, checks the file's sha256 against that list, checks that the
release holds no symbolic links, its version, and every file inside against the package's own
`SHA256SUMS`. A file that fails says `HASH_MISMATCH` and installs nothing. Then it
downloads the chat server the release pins (or takes `--server-archive <file>`), checks it against
the release's sha256 and installs it beside the running one's, so a server that fails its check
changes nothing. Then it installs the release beside the running one, runs its own `setup --check`,
and asks before the restart, since a restart stops replies in progress and reconnects phones and browsers. `--yes`
skips the question; without a terminal and without `--yes` it switches to the new version but
keeps the running one until `openbots restart`. If the new version doesn't come up within 2
minutes (longer only while your chats are being copied or changed for it), or you press Ctrl-C while
it waits, it goes back to the previous one by itself, on its
own server, with nothing to download. Two versions are kept, and the servers they pin.

**From a file you have:** `openbots update <release> --sha256 <sha256>` takes a release tarball
(`.tgz`), its unpacked folder (the sha256 is then its `SHA256SUMS` file's) or an `https` URL, with
the sha256 you expect. For a computer that can't reach GitHub.

**The desktop app** updates by installing the newer app: download it and open it, and it moves
your install to the OpenBots it carries. `openbots update` in a terminal moves the install too;
the app keeps working on it.

**From 0.5.x:** 0.5's `openbots update` expects the server inside the package and refuses a newer
release ("the release pins no exact server version"), changing nothing. Run the one-line
installer instead: it runs the new release's own update, which does everything above and goes
back to 0.5 if the new version doesn't come up. A browser you used with 0.5 needs no new link: the
first time it opens after the update it swaps its old key for one of its own and lists your Bots,
with no reload ([Who holds a key](safety.md#who-holds-a-key-to-the-launcher)).

A checkout updates with `git pull && npm run setup && npm run build && openbots restart`.

### Going back a version

Some updates bring a chat server that changes the database your chats are in. An older version may
not open it then. So before the new server starts for the first time, OpenBots copies the database,
and going back works:

- **It takes time and room once.** About 18 seconds for 4 GB on a fast disk, and as much disk as your
  chats take, except on a disk that can share the space (APFS on a Mac, Btrfs, XFS). The update checks
  the room before it changes anything, and says how much is missing. One copy is kept, until the next
  such update has made its own.
- **An update that doesn't come up** goes back by itself. If the version before can't open the changed
  database, its copy is put back and OpenBots says so.
- **`openbots update <older version>`** asks first when it has to put the copy back, with "no" as the
  answer unless you type yes. `--yes` doesn't answer that question: a script passes `--restore-chats`.
- **What you lose:** every message, routine and sign-in since the copy was made. The newer database is
  kept in `~/.openbots/control/chats-set-aside/`, and OpenBots never deletes it. `openbots status` and each
  `openbots update` say where it is and how big. Delete that folder when you don't need it. Files you
  attached and the server's own settings aren't in the copy: they stay as they are.
- **Nothing happens twice.** What was waiting, running or open when the copy was made is stopped: messages,
  questions and approvals, handoffs, group chats, and Slack or Telegram messages a Bot already had. A
  routine that ran since isn't run again, and one that was changed or deleted since comes back
  paused. OpenBots says what it stopped, so you can ask again for what you still need.
- **A browser or phone you signed out since stays signed out.** If the newer database can't be read, all
  of them are signed out.

An older OpenBots started another way (an older desktop app, for example) never touches a database it can't
open: it stops and names the version to start (`CHATS_TOO_NEW`). And if your chats' database is there but can't
be read, a version that might change it doesn't start either, and says why (`CHATS_UNREADABLE`).

### Your Bots after an update

A new OpenBots can bring new words for the Bots you already have. Two kinds:

- **The working rules every Bot gets** (how it asks before acting, how it saves memory, how a
  routine ends) come by themselves on the next start, for every Bot whose instructions you never
  edited by hand. One you edited keeps your text.
- **What a Bot got from its template** (who it is, its rules, and each of its routines' prompts)
  changes only when you say so. When a Bot's template has a newer version, its panel's **Details**
  tab ends with one quiet line: "A newer version of this Bot's template is available", with
  **Review**. Review lists each part that would change, and **See the change** shows its text now
  and in the newer version. Parts you wrote yourself are unticked: they stay as they are unless you
  tick them. **Update** changes the ticked parts; the Bot's next reply reads them. The toast that
  says it's done has **Undo**, and so does the line for a week after, as long as you haven't
  edited those parts since; Undo puts back exactly what was there. The red lines in a template's
  rules (no purchases, no messages to new people unless you asked, and the like) are never
  dropped by an update: one the newer version lacks stays in the Bot's rules.

OpenBot, your first Bot, is a template Bot too and gets the same line. A Bot you made blank,
duplicated or brought in has no template, so it's never offered one; neither is a Bot whose
template is gone, or one whose texts match no version OpenBots knows. A routine you deleted is not
made again, and Review is on the computer only. If you edited one of the Bot's files (`AGENTS.md`,
`SOUL.md`) in its folder rather than in OpenBots, Update and Undo wait and say which file: copy what
you want to keep into **Instructions** and save there first.

## From a checkout

For the newest code, and how contributors run it. It needs git, Node 26.14.0 (the version the chat server's own workspace builds with; `.nvmrc` names
it) and its `corepack`, which Node 26 doesn't bring. With mise: `mise install node@26.14.0`, then
run the steps below under `mise exec node@26.14.0 --`.

```sh
git clone https://github.com/hrishikeshmane/open-bots.git && cd open-bots
npm install -g corepack   # once
npm run setup             # the installs and the pinned chat server
npm run build             # the web app
npm run install-cli       # the openbots command, in ~/.local/bin
export PATH="$HOME/.local/bin:$PATH"   # for this terminal, if install-cli says it isn't on your PATH (a Mac's isn't)
openbots setup            # starts OpenBots and opens it, signed in
```

`npm run setup` downloads the pinned server's archive into the shared cache once (every other
worktree reuses it). `npm run install-cli` puts a small `openbots` shim in `~/.local/bin` that
runs that checkout's launcher (`--dir DIR` for another folder; run it again after moving the
checkout). When that folder isn't on your PATH it says so and names the file your shell reads at a
new terminal (`~/.zshrc` for zsh, a Mac's default) to put the `export` line in. It never replaces a
file it didn't write, and setup never replaces it either.
`openbots setup` from a checkout skips the install step and runs the rest. It doesn't turn on the
always-on service by itself: `openbots service install` does, or Settings › Computer › **Keeps
running after a restart**. The checkout with its installs is about 1.8 GB.

## Older Linux (glibc older than 2.28)

An old glibc (Amazon Linux 2 ships 2.26; the server needs 2.28) needs nothing from you. Setup does
this (and `openbots start` does the same from the cache only, never downloading):

1. It downloads glibc 2.36 and the GCC 12 runtime from Debian bookworm: 4 packages, about 3.5 MB,
   pinned by sha256. They come from deb.debian.org, else the same files from snapshot.debian.org.
2. It downloads patchelf 0.19.1.0 (its PyPI wheel, pinned).
3. It unpacks them into `~/.openbots/compat/` and `~/.openbots/tools/`, and patches its own copy
   of the server to use them.

Downloads are cached in `~/.cache/openbots` (`OPEN_BOTS_CACHE_DIR` moves it). It needs `tar` with
xz. Offline, set `OPEN_BOTS_GLIBC_DIR` to a Debian bookworm lib dir and `OPEN_BOTS_PATCHELF` to a
patchelf.

Connected apps use the same glibc. Their runtime (Executor) needs 2.35, so on any glibc older than
that (2.28 to 2.34 too) OpenBots' first start downloads the glibc and patchelf above if this
computer doesn't have them yet, then unpacks Executor's pinned release, checks its sha256, and
patches its own copy of every program in it (`executor`, its app runtime `workerd`, its git) to
load that glibc, in `~/.openbots/executor/runtime/<version>-linux-x64-glibc-compat/`. It must say
its version and start its app runtime before it is kept. It still listens on 127.0.0.1 only, with
its own key, and starts, restarts and stops with OpenBots as usual. `OPEN_BOTS_EXECUTOR_COMPAT=0`
turns this off (apps then stay off on such a system, and setup says so). musl systems (Alpine)
stay unsupported. An Executor that can't start keeps no restart loop going: after 5 crashes in a
row right after starting it stops, and `openbots status` says so.

## No root for the sandbox

See [The sandbox on a host without root](sandbox-without-root.md).

## On a Mac

A Mac with Apple silicon runs OpenBots on its own, or as the always-on host your laptop, phone and
browser connect to. `openbots setup` is the same as on Linux, with less to do:

- **Sandbox.** Bots' commands run in macOS's own sandbox (Seatbelt, `/usr/bin/sandbox-exec`), the
  one Claude Code uses. There is nothing to install. Setup and every start run a short trial: a
  command in a sandbox that hides one folder and makes another read-only must fail to read and write
  there, and the launcher checks the files itself. It fails when OpenBots itself runs inside another
  sandbox; start it from a plain Terminal or its service then. `openbots tools` says how it stands.
- **Its own `HOME`.** As on Linux ([The server's own `HOME`](#the-servers-own-home)), with
  `Library/Keychains` linked to yours so your Claude Code login, which the Bots use and which Claude
  Code keeps in your login keychain, still works. Bots' shell commands can't read your home or the
  keychain file: the sandbox denies both.
- **Temp folder.** Claude keeps a sandboxed command's temp files in `<folder>/claude-<uid>` only
  while that path is 44 bytes or less. When `~/.openbots/bot-tmp` is longer (a long user name),
  OpenBots uses `/private/tmp/o<id>` instead (short enough for any user id), owner-only, and refuses one it doesn't own. It removes one whose state dir is gone.
- **Apple's command line tools.** A Bot's `git` needs them, and so does its `python3` unless you
  installed a Python of your own. Without them, `openbots status` and `openbots setup` say "Apple's
  command line tools aren't installed", and **Settings › Advanced › Diagnostics** shows "A Bot's
  git can't run on this Mac" (the desktop app too). Run `xcode-select --install` once; no restart
  is needed.
- **git.** A Bot can't keep a repository inside its own folder on a Mac; one in its `$TMPDIR` works
  ([A Bot and git](safety.md#a-bot-and-git)).
- **Ports.** Before it hands a credential to a port, OpenBots checks with `netstat` and `ps` that its
  own server holds it, as it does with `/proc` on Linux. Where macOS gives it an empty `netstat` table, it
  asks `lsof`, which shows only your own account's programs.
- **Always on.** A login item (launchd), [Always on](#always-on).
- **Not on a Mac yet:** the Bots' browser (the Computer). It runs inside a Linux sandbox
  (bubblewrap) that walls it off from your files and your network, and a Mac has no such box for
  it yet; the Computer tab says so ([A Bot's own browser](computer.md)).

## Ports

By default the server listens on 127.0.0.1:4773, the web app on :5174 and the launcher API on
:4779. To use others:

```sh
openbots start --port 4873 --web-port 5274 --control-port 4879
```

(or `OPEN_BOTS_SERVER_PORT`, `OPEN_BOTS_WEB_PORT`, `OPEN_BOTS_CONTROL_PORT`).

- `start` records the ports. `status`, `pair`, `token` and a later plain `start` use them.
- While it runs, a flag that disagrees is refused. A port variable that disagrees (one left in
  your shell) is not used: `status` says so, and `restart` keeps the recorded ports. `openbots
  restart` with new port flags moves it, and says it is moving.
- On the very first start, a usual port another program holds is swapped for a free one (ten up,
  or the next one after it) and remembered: `the usual ports are taken here, so this install uses
  server :4783 (remembered)`. After that, or for a port you picked, `start` starts nothing and says
  `Port <n> (the server; pid …) is in use by another program. Pick free ports with --port, …`.
  If one takes a port while OpenBots starts, `start` stops everything it started and names the
  port. OpenBots also never sends a credential to a server port that another program holds.
- `pair` checks that the server, the launcher and the web app it links to are this install's
  before it puts the token in a link, without sending any secret to check: the launcher proves it
  holds the token by answering a challenge, and on Linux each port must be held by this install's
  own processes.
- Contributors: a dev stack (`npm run dev`) uses the same default ports. Run one at a time, or
  start your install on other ports (it remembers them).

## The signed-in link

`openbots start` ends by opening a signed-in link (or printing it, see
[Open it, signed in](#open-it-signed-in)), `openbots open` opens a new one and `openbots pair`
prints one. Open it in a browser on the same
machine (or through `openbots connect`): it pairs that browser with your server and the launcher, then strips
the secrets from the address bar.

Treat the link as a secret. It works once, within a minute (a restart voids it); its pairing
code works once, for 15 minutes. The link never holds the launcher's own token, only a one-time
ticket for a key of that browser's own. The token stays on this computer until you rotate it:
delete `~/.openbots/control/token` and run `openbots restart`.

## Paired browsers

`openbots sessions` lists every browser paired with this install: its label, when it paired, when
it was last seen, and its session id. `openbots sessions --revoke <id>` ends its key to OpenBots, then its session, and says it is signed
out only once the server no longer lists it; otherwise it says what is left, and exits 1.

The web app's **Forget** (Settings › Advanced › Servers) only drops the server from that browser. Its session
stays valid for up to 30 days unless you revoke it.

Each browser keeps a copy of your recent chats, text included, and of your Bots' names and settings
in its own storage, so they reopen fast. Forget, Disconnect this browser and signing a phone out
delete that copy; so does being signed out from elsewhere, and a week without reaching your
computer. [Safety](safety.md#what-a-paired-browser-keeps) has the sizes and the one limit.

## Another state dir

`OPEN_BOTS_HOME=/path/to/state openbots …` keeps everything there instead of `~/.openbots`. Read
`~/.openbots` in these docs as your state dir. The state dir is owner-only (0700 dirs, 0600 files).
Setup leaves the always-on service off for a state dir of its own: `openbots setup --service`
turns it on.

## The server's own `HOME`

OpenBots' server and every Bot session run with a `HOME` of their own, `~/.openbots/home`, so the
tools they start keep their state there and not in your home. On macOS too: there it holds one link,
`Library/Keychains`, to your own, because Claude keeps its login in your login keychain and finds it
through `$HOME` ([On a Mac](#on-a-mac)). `OPEN_BOTS_DEDICATED_HOME=0` turns it off.

With its own `HOME`, the server still finds your AWS profiles: on every start the launcher sets
`AWS_CONFIG_FILE` and `AWS_SHARED_CREDENTIALS_FILE` for the Bots to your real `~/.aws/config` and
`~/.aws/credentials` (or keeps yours, if you set them), and passes `AWS_*`, `ANTHROPIC_*` and
`CLAUDE_CODE_USE_BEDROCK` through from the shell that ran `openbots start`. Nothing is copied.

Some installs need more than that. Each of these is read from the shell that runs `openbots start`:

- `OPEN_BOTS_HOME_POINTERS` (`NAME=path,…`, each path relative to your `HOME` or absolute): more
  pointers like `AWS_CONFIG_FILE` for Bot sessions under the server's own `HOME`. One is set only
  when its target exists and your shell doesn't set `NAME` already. A `codex` that needs one:
  [below](#a-codex-that-looks-for-its-files-in-your-home).
- `OPEN_BOTS_PROVIDER_ENV` (`NAME=value,…`): extra env for both Bots instances (Claude and Codex),
  for example the switches of a company's own `claude` or `codex` launcher.
- `OPEN_BOTS_SECRET_DIRS` (`:`-separated, relative to your `HOME` or absolute): more folders that
  Bots may never read, such as another tool's credential cache.
- `OPEN_BOTS_LIVE_T3_DIRS` (`:`-separated, the same form): the state folders of your own installs of
  the chat server OpenBots builds on, which the launcher refuses as its own and Bots never write.
  `~/.t3` is always included.
- `OPEN_BOTS_DENY_MCP` (`,`-separated server names): MCP servers your `claude` or `codex` adds to
  every session on its own; Bots never get them.
- `OPEN_BOTS_CODEX_NATIVE`: the real Codex binary when the `codex` on your PATH is a wrapper
  ([Codex Bots](codex-bots.md)). A hint: when an update removes the version it names, OpenBots
  uses the newest version beside it (versions compared as numbers), else the one the wrapper
  runs, and `openbots status` prints `Codex: using 0.166.0 (the configured 0.165.0 is gone)`, or,
  with none found, the setting to fix. OpenBots never rewrites it.

### A codex that looks for its files in your home

If the `codex` on your `PATH` is a wrapper (a script or a small program that starts the real Codex),
it may look for its own files through `$HOME`. Codex Bots run it with OpenBots' own `HOME`, where
those files aren't, so it can't start. **Settings › Models and usage**, the **Codex** row, then says
"Codex can't start". Open it for the wrapper's own words. No Codex Bot runs until it does; Claude
Bots are not affected.

1. Find the variable your wrapper takes its folder from. Its help or its script says it: a line like
   `${CORP_TOOL_HOME:-$HOME/.corp-tool}` means `CORP_TOOL_HOME`, and the folder is `.corp-tool`.
2. Add it to `config/host.env` ([Settings for this machine](#settings-for-this-machine)), the folder
   relative to your home or absolute:

   ```sh
   OPEN_BOTS_HOME_POINTERS=CORP_TOOL_HOME=.corp-tool
   ```

3. `openbots restart`, then **Re-check** on the **Codex** row.

A wrapper with no such variable, that only ever looks in `$HOME`, can't be pointed: put the real
`codex` ahead of it on the `PATH` that `openbots start` runs with, or turn OpenBots' own `HOME` off
(above).

### Settings for this machine

To keep these without exporting them in every shell (and for the always-on service, which doesn't
read your shell), put them in `config/host.env` under the state folder (`~/.openbots/config/host.env`),
one `NAME=value` per line, `#` for comments:

```sh
mkdir -p -m 700 ~/.openbots/config
cat > ~/.openbots/config/host.env <<'EOF'
OPEN_BOTS_SECRET_DIRS=.corp-sso:.cache/corp-cli
OPEN_BOTS_DENY_MCP=corp-mcp
EOF
chmod 600 ~/.openbots/config/host.env
```

The launcher reads it on every command, before it works out the Bots' settings, and its values win
over the shell's. It refuses to run while the file or its folder belongs to another user or is open to anyone else
(`chmod 600` the file, `700` the folder). It takes any of the variables on this page and the others OpenBots reads
(`OPEN_BOTS_DEDICATED_HOME`, `OPEN_BOTS_SERVER_HOME`, the provider variables, …), except the two
that pick the folder it lives in: `OPEN_BOTS_HOME` and `OPEN_BOTS_DEV_DIR` in it are ignored. With
`OPEN_BOTS_DEDICATED_HOME` or `OPEN_BOTS_SERVER_HOME` in it, the launcher works out its folders
again with them, so they act as they would from your shell. That is no less safe than your shell:
only you can write the file, and Bots can't read it. `openbots status`
says how many settings it applied from the file (`openbots status --verbose` names them: `settings from …/host.env: A, B`), never their values,
and says nothing when there are none. The file is yours: OpenBots
never writes it, and Bots can't read it. A proxy set here (`HTTPS_PROXY`, `NO_PROXY`) is used for
OpenBots' downloads, and its calls to this computer still never go through it.

Bots can never read the usual credential folders (`~/.ssh`, `~/.aws`, `~/.config/gh`, …). A tool
of your own may keep its login somewhere else. `openbots setup` and `openbots status` list the
folders in your home that look like credentials but that Bots could still read: a cloud CLI's
folder, or a folder whose name or contents say cookie, token, credential, secret, auth or sso. For
example, `~/.corp-login looks like credentials (it holds "cookie")`. When there are several, `status` says how
many in one line; `openbots status --verbose` lists each with the name that matched, and prints the
one `OPEN_BOTS_SECRET_DIRS=…` line for `config/host.env` that keeps Bots out of all of them (with
what the line already had). Add the ones that are credentials to `OPEN_BOTS_SECRET_DIRS` in
`config/host.env`. It's only a hint: nothing is denied until you add it.

## The installable app's offline copy

`openbots start --no-service-worker` (or `OPEN_BOTS_SERVICE_WORKER=0`) serves the web app without
its offline copy and removes one a browser already installed. It's the way out if that copy ever
misbehaves. See [Your phone](remote-access.md).

## Start over without removing anything else

`openbots reset` deletes only the server's data, and the copies of it an update kept: every chat, the server's own settings, paired
browsers and sessions, and routines. It asks you to type that folder's path back (or pass
`--confirm <path>`), and stops OpenBots first.

It keeps the rest of `~/.openbots`: the Bot folders (`projects/`), Bot state, the Bots' Claude and
Codex config dirs, the Codex Bots' login, connectors, Executor, push settings and logs. Its last
line says how to start again: `openbots start`, which signs your browser in again. It refuses server data outside the state dir (an `OPEN_BOTS_SERVER_HOME` pointed
elsewhere is yours to delete by hand).
If OpenBots can't be stopped, it deletes nothing and names the process that still runs (`SERVER_NOT_STOPPED`).

## Remove OpenBots completely

1. Optional: disconnect your apps under **Connect apps**. If you used Executor, also revoke
   OpenBots' access at each service you connected. Executor's tokens live in
   `~/.openbots/executor/`, and deleting them doesn't revoke them.
2. If you ran the `sudo` step for the sandbox, undo it now, while its script is still there: the same
   command with `--remove` at the end
   ([Ubuntu: AppArmor blocks the sandbox](troubleshooting.md#ubuntu-apparmor-blocks-the-sandbox)).
   Uninstall doesn't undo it.
3. `openbots uninstall` lists what it removes and asks (`--yes` for scripts): it stops
   OpenBots (and a managed Executor), removes the service, the `openbots` command setup wrote,
   every installed version and the Node the installer brought. Your Bots and the files they made
   (`projects/`), chats, the Bots' sign-ins, settings and logs stay in `~/.openbots`,
   and the installer sets it up again. `openbots uninstall --purge` removes those too, and the
   download cache. It deletes only what OpenBots made: a state dir carrying its marker
   (`.openbots-state`) and exactly `~/.cache/openbots` (or `$XDG_CACHE_HOME/openbots`). A cache
   moved with `OPEN_BOTS_CACHE_DIR` is yours to delete; it never deletes `/`, your home, the other
   dot-dirs in it (`~/.claude`, `~/.codex`, `~/.cache`, …) or the temp dir. Lingering stays on.
   If OpenBots can't be stopped, it removes nothing and names the process that still runs
   (`SERVER_NOT_STOPPED`).
4. The desktop app, if you installed it. Do step 3 first: the app's install has the `openbots` command
   too. Then quit the app and remove it: `sudo apt remove openbots` for the `.deb`, else delete the
   AppImage or `OpenBots.app`. The app keeps its own window settings in `~/.config/OpenBots` (on a Mac
   `~/Library/Application Support/OpenBots`), and an AppImage also `~/.local/share/openbots` and
   `~/.local/share/applications/openbots.desktop`.
5. What's left, if you want it gone:

```sh
rm -rf ~/openbots-tools                # the no-root sandbox tools' build dir, if you made one
rm -rf ~/.npm/_npx                     # optional: npm's cache of npx packages (shared with other npx use)
```

At a terminal, `openbots uninstall` without `--purge` or `--yes` asks a second question, "no" by default:
whether to delete `~/.openbots` and the download cache too, with their size (about 1 GB after a
while, most of it the chat server). Kept them, and want them gone later? The `openbots` command, and
the Node the installer brought, are gone by then, so uninstall's last lines say what stayed, its
size, and the one line that deletes it, which needs nothing of OpenBots, with your full paths:
`chmod -R u+w ~/.openbots ~/.cache/openbots && rm -rf ~/.openbots ~/.cache/openbots` (the sandbox
tools dir is read-only on purpose; the cache is in the line only when it exists).

From a checkout instead: `openbots stop` (and `openbots service uninstall` if setup installed the
service), then `npm run install-cli -- --uninstall`. It removes its command, refuses while OpenBots
still runs or its service would start it at boot, and prints where your data stays and the line that
removes it: `chmod -R u+w ~/.openbots && rm -rf ~/.openbots ~/.cache/openbots` (the sandbox tools
dir is read-only on purpose). Then delete the clone (about 1.8 GB).

Bots, chats and transcripts all live under `~/.openbots` (or your `OPEN_BOTS_HOME`), so `--purge`
removes them. Bot folders you pointed elsewhere stay where they are.

There's nothing to undo in your own `~/.claude` or `~/.codex`. Claude Bots sign in with your
Claude Code login and use nothing else of `~/.claude`, and Codex Bots do the same with your Codex
login and `~/.codex`: OpenBots only links to it. On macOS, an
OpenBots from before the Bots used your login may have left a Claude Code entry for the
`~/.openbots/claude-bots` config dir in your keychain. Delete it in Keychain Access if you want it
gone.
