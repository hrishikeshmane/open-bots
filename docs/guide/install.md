# Install in detail

The [README](../../README.md#install) has the short path. This page has the details
behind it: what you need, what setup installs and asks, the first run, always on, updates, older
hosts, other ports, other state dirs, paired browsers, and a full removal.

## What you need

| | |
| --- | --- |
| **Computer** | Linux x64, tested on Amazon Linux 2 and newer, or a Mac with Apple silicon ([On a Mac](#on-a-mac)). No Windows install yet. |
| **Apps** (optional) | Connected apps need glibc 2.35. On an older Linux (Amazon Linux 2 has 2.26) they run with OpenBots' own system libraries, nothing to install ([Older Linux](#older-linux-glibc-older-than-228)). |
| **Node** | Node 24.13.1 or newer (`npx` comes with it). The chat server brings its own runtime. [Get Node](#get-node) if you don't have it. From a checkout: Node 26.14.0 and git. |
| **Claude** | [Claude Code](https://code.claude.com/) installed and signed in once, as for T3 Code, with any Claude plan that includes Claude Code (for example Pro or Max), an Anthropic API key, or Amazon Bedrock. OpenBots doesn't install it. Install it before or after OpenBots: OpenBots looks on your `PATH` and in the usual install folders (`~/.local/bin`, Homebrew, `/usr/local/bin`, npm, bun and Volta) and picks it up within a minute, with no restart and no setup again. |
| **Codex** (optional) | For Codex Bots: the Codex CLI and a ChatGPT plan that includes Codex. Once `codex` is found the same way, **Bots (Codex)** sets itself up and shows in the provider picker. Codex Bots still sign in once on their own ([Codex Bots](codex-bots.md)). |
| **Usage** | Bots and their routines use your plan's usage, like your own sessions do. Claude Bots use your Claude Code sign-in and nothing else of `~/.claude`: none of your settings, hooks, `CLAUDE.md`, agents, skills, plugins or MCP servers. Your `~/.codex` is never used. |
| **The sandbox** (Linux) | `bwrap` (bubblewrap 0.12 or newer: older ones have [CVE-2026-87766](https://github.com/containers/bubblewrap/security/advisories/GHSA-pxhw-h44j-8pfx) unless your distro patched it) and `socat` on your `PATH`: `sudo apt install bubblewrap socat` or `sudo dnf install bubblewrap socat`. Setup offers them. No root? OpenBots can use its own prebuilt, sha256-pinned copies: see [the sandbox without root](sandbox-without-root.md). |
| **Disk** | About 500 MB for an install (two versions kept for a rollback, plus the server's runtime copy). A checkout with its installs is about 2 GB. |
| **A short home path** | The sandbox's sockets live in `~/.openbots/bot-tmp`, and that path must be 72 bytes or less: a home folder of up to about 50 characters (`/home/you` is fine). Setup says so when it's too long; then pick a shorter state folder with `OPEN_BOTS_HOME` ([Another state dir](#another-state-dir)). |

### Get Node

Check with `node --version`. Older than 24.13.1, or none? Any of these works:

- **From nodejs.org:** download the Linux x64 "Prebuilt Binaries" for Node 24 from
  [nodejs.org/en/download](https://nodejs.org/en/download), unpack it and put its `bin` on your `PATH`:

  ```sh
  mkdir -p ~/node && tar -xJf node-v24.*-linux-x64.tar.xz -C ~/node --strip-components=1
  echo 'export PATH="$HOME/node/bin:$PATH"' >> ~/.bashrc && . ~/.bashrc   # or ~/.zshrc
  ```

- **A version manager** such as [nvm](https://github.com/nvm-sh/nvm) (`nvm install 24`) or
  [mise](https://mise.jdx.dev/) (`mise use -g node@24`).
- **Your distro's package**, if it has Node 24 or newer.

An older Linux (glibc older than 2.28, such as Amazon Linux 2 or CentOS 7) can't run the nodejs.org
build: `node` stops with "GLIBC_2.28 not found". Use the same version's `linux-x64-glibc-217`
build from [unofficial-builds.nodejs.org](https://unofficial-builds.nodejs.org/download/release/)
instead, unpacked the same way. OpenBots' own server needs nothing more: it brings a newer glibc
by itself ([Older Linux](#older-linux-glibc-older-than-228)).

## What you install

The release file (`npx --yes --package=./openbots-<version>.tgz openbots`) runs `openbots setup` when nothing is
installed yet and it runs in a terminal; without one (a script, CI) a bare command is `status`, so
run `openbots setup --yes` there. With an install present, any copy of the command runs that
install's (a bare one is `status`).

- **One package, one pinned server.** The package holds the launcher and the web app, and pins the
  exact chat server it was tested with: the server's own release archive for your platform, by
  sha256. Setup downloads it once from GitHub (about 120 MB for Linux x64), checks it against that
  sha256 before anything unpacks it, and keeps it in `~/.cache/openbots`; nothing downloads it
  again when OpenBots starts or restarts. There is no server to install by hand, and an update
  never moves the server on its own: it moves only with an OpenBots release. Offline, pass
  `openbots setup --server-archive <file>` (or set `OPEN_BOTS_SERVER_ARCHIVE`): the file is checked
  against the same sha256.
- **If you already run that open-source server** for your own coding (`~/.t3`, ports 3773 and
  3774), OpenBots never changes it, reads from it or connects to it. The launcher refuses those
  ports on every command, and its service has its own name (`openbots`), never that server's.
- **The npm package isn't published yet**, so the npm registry doesn't have OpenBots. Use the
  release file you were given: check it with `sha256sum openbots-<version>.tgz` against the sha256
  that came with it, then `npx --yes --package=./openbots-<version>.tgz openbots` from its folder
  (the `./` matters). Or build the same package from a checkout with
  `npm run setup && npm run build`, then `npm run pack` (it prints the tarball's path and sha256,
  e.g. `.cache/pack/openbots-0.6.0-alpha.13.tgz`), then
  `npx --yes --package=./.cache/pack/openbots-<version>.tgz openbots` (npm 11 runs a bare tarball
  path as a file). That installs OpenBots into `~/.openbots/app` and runs setup; from then on use
  `openbots`.
- **Disk:** about 500 MB for an install: each version is about 35 MB, setup keeps two, the
  server's runtime in `~/.openbots/runtime` is about 300 MB, and its archive in the cache about
  120 MB. An update keeps the runtimes the two kept versions pin. Chats grow from there.

### Files setup writes

| Path | What |
| --- | --- |
| `~/.openbots/app/versions/<version>/` | The package, its checksums checked (`SHA256SUMS`), with the server's pin (`t3-pin.json`). Read-only once installed. |
| `~/.openbots/runtime/` | The pinned chat server, unpacked from its release archive (on an old glibc, a patched copy). |
| `~/.cache/openbots/server/<sha256>.tar.gz` | The server's release archive, named by its sha256, so a reinstall needs no download. `OPEN_BOTS_CACHE_DIR` moves it. |
| `~/.openbots/app/current` | A link to the version that runs. |
| `~/.local/bin/openbots` | A small `sh` command that runs `current` with the Node that installed it. Setup never replaces a file it didn't write (a checkout's `npm run install-cli` command stays). `--bin-dir DIR` or `OPEN_BOTS_BIN_DIR` puts it elsewhere. |
| `~/.openbots/config/install.json` | The installed versions, the command, the service. Owner-only. |
| `~/.openbots/config/service.env` | What the service runs with, since a service doesn't inherit your shell: a `PATH` with only Node's, Claude Code's, Codex's and Tailscale's dirs, the command's dir and the system dirs, plus the provider variables you said yes to. Owner-only, and denied to Bots. |
| `~/.config/systemd/user/openbots.service` | Linux with a user service manager. |
| `~/Library/LaunchAgents/dev.openbots.service.plist` | macOS. |
| two crontab lines ending in `# openbots state=<id>` | Linux without a user service manager (Amazon Linux 2, for example). |
| `~/.openbots/config/crontab.backup-<time>` | Your crontab as it was before each change (owner-only, the newest five). |
| `~/.openbots/.openbots-state` | Marks the dir as OpenBots' own: `uninstall --purge` deletes only a marked state dir. |
| `~/.openbots/claude-bots/` | The Bots' own Claude config dir: their settings, rules and chat history (their sign-in is your Claude Code's). |

## What `openbots setup` asks

It asks before anything that needs `sudo`. Each question has a default (`[Y/n]`
means yes). Every step checks first, so a second run repairs what's off and says
"Nothing changed" when everything is right.

1. **This computer, the install, the ports.** It names the OS, Node and free disk, installs this
   version (a newer one is switched to; an older one only after a yes) and the command. If one of
   the ports is taken by another program, it stops and says which one: pick others with
   `--port`, `--web-port` and `--control-port`.
2. **Sandbox.** The same check the web app's Set up runs (bubblewrap must really start a sandbox, socat must
   relay). If they're missing it offers your distro's packages with `sudo`. Where there's no
   package (Amazon Linux 2) or you said no, it offers OpenBots' prebuilt bubblewrap and socat
   instead, no `sudo` and no download: they come inside the package (Linux x64), pinned by sha256
   in this release and tried on this computer before they're used (`--tools-from` takes another
   copy; [the sandbox without root](sandbox-without-root.md)). On another architecture it says so
   and points at the build guide.
3. **Claude for your Bots.** It looks for Claude Code and Codex and says what it found. It never
   installs either: install them any time, and OpenBots picks them up while it runs. It keeps the
   provider variables of this shell for the service (`CLAUDE_CODE_USE_BEDROCK`, `AWS_REGION`,
   `AWS_PROFILE`, `CLAUDE_CONFIG_DIR`, … by name; an `ANTHROPIC_API_KEY` or
   `AWS_BEARER_TOKEN_BEDROCK` only after a separate yes, default no). It starts OpenBots, sets up the Bots' config dir and registers it with the
   server (what **Set up** in the web app does), and reads the server's own check of the sign-in.
   There is no second sign-in: the Bots use your Claude Code login. Not signed in yet? Sign in to
   Claude Code once by running `claude` and typing `/login`; setup lists it under
   **Next**, and the web app's checklist turns green by itself once you have.
4. **Connected apps.** No question: apps are on. As OpenBots starts it sets up Executor, the
   vault for your apps' sign-ins, and starts it on this computer in the background (the first
   start downloads its pinned release, checked by sha256), so setup goes on meanwhile. At the end
   it says whether apps are on. A download or start that failed doesn't stop setup: one line under
   **Next** says apps will start the next time OpenBots starts, or now with
   `openbots executor start`. Executor needs glibc 2.35: on an older Linux (Amazon Linux 2 has
   2.26) setup says one more line, "Apps run with OpenBots' own system libraries on this computer
   (its glibc 2.26 is older than they need)": the pinned release, checked by sha256 first, is
   patched to load the glibc 2.36 the chat server already uses
   ([Older Linux](#older-linux-glibc-older-than-228)). `openbots status` then says "apps: running
   with OpenBots' own system libraries". Where even that can't run (musl, such as Alpine) setup
   skips apps and says why. `--no-apps` turns apps off for scripts and CI: nothing downloads, and
   OpenBots leaves them off until you turn them on. `--executor-port N` picks its port (default 4312).
5. **Always on.** See below.
6. **Your phone.** With Tailscale on this computer it asks whether to turn on your phone URL
   (private to your tailnet, one Tailscale Serve mapping), and after a yes setup ends on what
   `openbots url` prints: the URL, a QR code to scan and a pairing code
   ([Your phone](remote-access.md)). It changes how this computer is reached, so without a terminal
   it needs `--url tailscale`. No Tailscale: setup says where to get it.
7. **A first Bot.** No question: the first visit opens OpenBot, your first Bot ([below](#your-first-bot)).

At the end it opens OpenBots in this computer's browser, signed in (or prints the link), and lists
the steps it couldn't do under **Next**.

| Flag | What |
| --- | --- |
| `--check` | Only report; change nothing. |
| `--yes` | Take every default without asking. |
| `--no-service`, `--url none` | Skip that step. |
| `--no-apps` | Turn connected apps off (nothing downloads; they stay off until Connect apps or `openbots executor setup` turns them on). |
| `--url tailscale` | Turn the phone URL on without asking (and without a terminal). |
| `--tools-from DIR\|URL` | Another copy of OpenBots' prebuilt sandbox tools than the package's own, as `openbots tools install --from`. |
| `--cron` | Use the crontab even where a service manager exists. |
| `--bin-dir DIR` | Put the command in DIR. |
| `--forget-env NAME` | Stop keeping a variable for the service. Setup never drops a saved one otherwise: a shell without `AWS_PROFILE` or the API key leaves them as they are. |

Your Bots reach Claude the way your own Claude Code does. Besides your sign-in, OpenBots reads the
provider variables in the `env` block of your Claude Code settings (`~/.claude/settings.json`, or
`$CLAUDE_CONFIG_DIR`'s), such as a Bedrock or API-key setup: provider names only, at every start
and every 30 seconds after, so a rotated token keeps working. It never writes that file or
copies them anywhere but the Bots' entry in the chat server's own settings, which Bots can't read.
On macOS, Bot shells and hooks start without the credentials among them (Claude Code's
`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`); Claude's own calls still use them. On Linux that isn't in place
yet, so settings that hold a key or token aren't used there: give the Bots that provider through
`openbots setup`, which asks before it keeps a key.

A first start whose usual ports (4773, 5174, 4779) are taken, for example by another OpenBots on
this computer, moves each taken one ten up to a free port. It records them, and every later
command uses them.

Without a terminal (a script, CI), setup answers with the defaults but never runs `sudo`: that
becomes a **Next** line.

## First run

Setup starts OpenBots. With the service, it starts at boot by itself. `openbots start` starts it
by hand and opens it in your browser, signed in.

OpenBots' chat server listens on 127.0.0.1:4773, the web app on http://127.0.0.1:5174 and the
launcher that manages them on 127.0.0.1:4779: on this computer only. On an older Linux, the first
start also downloads a compatible glibc (about 3.5 MB, pinned by checksum).

### Open it, signed in

Setup and `openbots start` open a signed-in link in your browser when you run them at a desktop
(`xdg-open` on Linux). Over SSH, on a machine with no desktop, or from a script, they print it
instead. It opens OpenBot's chat, or **Set up** if something still needs you. The link works once
and expires after 15 minutes. `openbots open` opens a new one; `openbots open --print` (or
`openbots pair`) prints it with a QR code, for a machine with no browser. Treat it as a password.

Another browser on the same computer needs no command: it shows **Connect this browser** with a
short code. Type that code where OpenBots is already signed in on this computer (the OpenBots app,
or a browser you connected before) and the new browser signs in by itself. A code works once, for
5 minutes, and only on this computer.

### From your laptop

No browser on that machine (a cloud desktop, a server)? From your Mac or Linux laptop, with Node
and ssh:

```sh
node openbots-connect.mjs you@your-server     # the one file that came with the release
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
- `openbots-connect.mjs` comes with the release (`npm run pack` writes it beside the tarball; Node's
  built-ins only, nothing to install). With OpenBots installed on the laptop, `openbots connect
  you@your-server` does the same, or `npx --yes --package=./openbots-<version>.tgz openbots connect
  you@your-server` from the release file's folder.

The same by hand, if you'd rather (use your install's ports, `openbots status` shows them):

```sh
ssh -N -L 5174:127.0.0.1:5174 -L 4773:127.0.0.1:4773 -L 4779:127.0.0.1:4779 <host>
```

### Set up, only if something needs you

<img src="../showcase/setup-1440-dark.png" width="620" alt="Set up OpenBots: three steps, Connect, Sign Bots in and First Bot, on Connect with one row offering Set up, and the checks that passed folded into one line">

When something keeps Bots from running, the app opens **Set up**: three steps, **Connect** →
**Sign Bots in** → **First Bot**. It shows only what's left and moves on by itself once a step is
done. **Skip for now** closes it. Claude's and Codex's status and sign-in are in
**Settings › Usage & providers**; the other checks are in **Settings › Advanced › Diagnostics**. After
`openbots setup` the first two are done already.

1. **Connect.** **Set up** creates the Bots' own Claude config dir, `~/.openbots/claude-bots/`,
   with their rules. Your `~/.claude` is never touched. The sandbox must work here too; if it
   doesn't, see [Troubleshooting](troubleshooting.md).
2. **Sign Bots in.** There's nothing of the Bots' own to sign in: they use your Claude Code
   sign-in, the one T3 Code uses. If Claude Code isn't signed in on this computer yet, sign in
   once from T3 Code, or in a terminal:

   ```sh
   claude
   ```

   Type `/login`, finish signing in, and quit. Set up notices on its own. Claude Code not
   installed yet? Install it; OpenBots picks it up within a minute, with no restart.

   Using an API key or Amazon Bedrock instead? Set it in your shell and run `openbots setup`
   again: it keeps the variables for the service (`~/.openbots/config/service.env`, readable only
   by you, never by Bots; an API key only after a yes). Without a service, set them in the shell
   you run `openbots start` from, then restart:

   ```sh
   export ANTHROPIC_API_KEY=sk-ant-…                                         # an API key, or:
   export CLAUDE_CODE_USE_BEDROCK=1 AWS_REGION=us-east-1 AWS_PROFILE=<profile>   # Bedrock
   openbots setup && openbots restart
   ```

   The Bots see your real `~/.aws/config` and `~/.aws/credentials` (see
   [The server's own `HOME`](#the-servers-own-home)). Profiles from those files work; an AWS SSO
   sign-in is untested.
3. **First Bot.** OpenBot is made for you (below).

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

<img src="../showcase/openbot-first-run-1440-dark.png" width="560" alt="OpenBot's first run: a hello, a line about what it sees on this install, and a card asking what to take on first with three starter jobs and I'll type my own, the message box ready underneath">

### More Bots

<img src="../showcase/new-bot-templates-1440-dark.png" width="560" alt="The New Bot page: a search, categories, the model they run on, the 14 templates from Chief of Staff to Home Admin, then Start blank, Describe the Bot you want and New room">

1. Press **+** (New Bot), next to Search at the top of the sidebar.
2. Tap a template (12 of them, like Chief of Staff, Inbox Triage or Travel Planner; search or pick
   a category): that creates it. **Customize**, in a template's **⋯**, opens a short form first
   (name, what it does, avatar, model; the rest under **More options**). **Start blank** starts
   from nothing. **Describe the Bot you want** drafts one from a sentence (one model call); you
   check the draft before it's made, and it arrives paused, with no apps.
3. The Bot's chat opens and it introduces itself: its role, its apps, and a few questions for you.
   That's a real model call on your plan; **Skip intro** (in **More options**, or for every new
   Bot in **Settings › General**) turns it off.

A template's routines start paused, so nothing runs until you say so. With Bots, Home stays quiet:
your Bots in the sidebar, and a banner only when something needs you.

<img src="../showcase/home-1440-dark.png" width="620" alt="Home on a desktop: Search and + at the top of the sidebar, four Bots with what they are doing, two with a badge that needs you, your name and the Connect apps plug at the bottom, and an empty main pane with New Bot">

## Always on

`openbots service install` (setup offers it) keeps OpenBots running when you log out and brings it
back after a restart. `openbots service show` prints what it would write first. The service runs
`openbots run`, OpenBots in the foreground, so the service manager sees it stop.

- **Linux with a user service manager:** a systemd user unit, `openbots.service`, with
  `Restart=always`, and lingering turned on for your user (so it runs after you log out and starts
  at boot). Lingering needs an administrator on some distros: setup shows
  `sudo loginctl enable-linger <you>` and asks first.
- **macOS:** a login item (launchd) that runs while you're logged in at the Mac, wrapped in
  `caffeinate` so the Mac doesn't idle-sleep while OpenBots runs.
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

`openbots service uninstall` removes it. Lingering stays on: it's a setting for your user, and
another service of yours may rely on it (`loginctl disable-linger "$(id -un)"` turns it off).

## Update

Updates from npm will be enabled once the package is published. Until then,
`openbots update <release> --sha256 <sha256>` takes a release tarball (`.tgz`), its unpacked
folder (the sha256 is then its `SHA256SUMS` file's) or an `https` URL, with the sha256 you expect;
`npm run pack` prints a tarball's. Before any of the release runs, it checks that sha256, that the
release holds no symbolic links, its version, and every file against its `SHA256SUMS`. Then it
downloads the chat server the release pins (or takes `--server-archive <file>`), checks it against
the release's sha256 and installs it beside the running one's, so a server that fails its check
changes nothing. Then it installs the release beside the running one, runs its own `setup --check`,
and asks before the restart, since a restart stops replies in progress and reconnects phones and browsers. `--yes`
skips the question; without a terminal and without `--yes` it switches to the new version but
keeps the running one until `openbots restart`. If the new version doesn't come up within 2
minutes (or you press Ctrl-C while it waits) it goes back to the previous one by itself, on its
own server, with nothing to download. Two versions are kept, and the servers they pin.

**From 0.5.x:** 0.5's `openbots update` expects the server inside the package and refuses a newer
release ("the release pins no exact server version"), changing nothing. Run the new release's own
update instead:
`npx --yes --package=<release .tgz> openbots update <release .tgz> --sha256 <its sha256>`. It does
everything above, and goes back to 0.5 if the new version doesn't come up.

A checkout updates with `git pull && npm run setup && npm run build && openbots restart`.

## From a checkout

Contributors run OpenBots from a clone. It needs Node 26.14.0 exactly (the version the chat
server's own workspace builds with), its `corepack` (Node 26 doesn't bring one: `npm install -g
corepack`), and git. With mise: `mise install node@26.14.0`, then `mise exec node@26.14.0 -- npm run setup`.
`npm run setup` downloads the pinned server's archive
into the shared cache once (every other worktree reuses it) and installs it for the dev stack,
`npm run build` builds the web app, and `npm run install-cli` puts a small
`openbots` shim in `~/.local/bin` that runs that checkout's launcher (`--dir DIR` for another
folder; run it again after moving the checkout). It never replaces a file it didn't write, and
setup never replaces it either. `openbots setup` works from a checkout too: it skips the install
step and runs the rest. The checkout with its installs is about 1.8 GB.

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
- **Ports.** Before it hands a credential to a port, OpenBots checks with `netstat` and `ps` that its
  own server holds it, as it does with `/proc` on Linux.
- **Always on.** A login item (launchd), [Always on](#always-on).
- **Not on a Mac yet:** the Bots' browser (the Computer) is Linux only.

## Ports

By default the server listens on 127.0.0.1:4773, the web app on :5174 and the launcher API on
:4779. To use others:

```sh
openbots start --port 4873 --web-port 5274 --control-port 4879
```

(or `OPEN_BOTS_SERVER_PORT`, `OPEN_BOTS_WEB_PORT`, `OPEN_BOTS_CONTROL_PORT`).

- `start` records the ports. `status`, `pair`, `token` and a later plain `start` use them.
- While it runs, a flag that disagrees is refused. `openbots restart` with new ports moves it.
- If another program already holds a port, `start` starts nothing and says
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

Treat the link as a secret. Its pairing code works once and expires after 15 minutes, but it also
carries the launcher's token, which lasts until you rotate it: delete `~/.openbots/control/token`
and run `openbots restart`.

## Paired browsers

`openbots sessions` lists every browser paired with this install: its label, when it paired, when
it was last seen, and its session id. `openbots sessions --revoke <id>` signs one out.

The web app's **Forget** (Settings › Advanced › Servers) only drops the server from that browser. Its session
stays valid for up to 30 days unless you revoke it.

## Another state dir

`OPEN_BOTS_HOME=/path/to/state openbots …` keeps everything there instead of `~/.openbots`. Read
`~/.openbots` in these docs as your state dir. The state dir is owner-only (0700 dirs, 0600 files).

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
  when its target exists and your shell doesn't set `NAME` already.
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
over the shell's. It refuses to run while the file belongs to another user or others can read or
write it. It takes any of the variables on this page and the others OpenBots reads
(`OPEN_BOTS_DEDICATED_HOME`, `OPEN_BOTS_SERVER_HOME`, the provider variables, …), except the two
that pick the folder it lives in: `OPEN_BOTS_HOME` and `OPEN_BOTS_DEV_DIR` in it are ignored. With
`OPEN_BOTS_DEDICATED_HOME` or `OPEN_BOTS_SERVER_HOME` in it, the launcher works out its folders
again with them, so they act as they would from your shell. That is no less safe than your shell:
only you can write the file, and Bots can't read it. `openbots status`
shows `host settings: N` and the names it applied, never the values. The file is yours: OpenBots
never writes it, and Bots can't read it.

Bots can never read the usual credential folders (`~/.ssh`, `~/.aws`, `~/.config/gh`, …). A tool
of your own may keep its login somewhere else. `openbots setup` and `openbots status` list the
folders in your home that look like credentials but that Bots could still read: a cloud CLI's
folder, or a folder whose name or contents say cookie, token, credential, secret, auth or sso. For
example, `~/.corp-login looks like credentials (cookie)`. Add the ones that are to
`OPEN_BOTS_SECRET_DIRS` in `config/host.env`. It's only a hint: nothing is denied until you add it.

## The installable app's offline copy

`openbots start --no-service-worker` (or `OPEN_BOTS_SERVICE_WORKER=0`) serves the web app without
its offline copy and removes one a browser already installed. It's the way out if that copy ever
misbehaves. See [Your phone](remote-access.md).

## Start over without removing anything else

`openbots reset` deletes only the server's data: every chat, the server's own settings, paired
browsers and sessions, and routines. It asks you to type that folder's path back (or pass
`--confirm <path>`), and stops OpenBots first.

It keeps the rest of `~/.openbots`: the Bot folders (`projects/`), Bot state, the Bots' Claude and
Codex config dirs, the Codex Bots' login, connectors, Executor, push settings and logs. Pair your
browser again
afterwards. It refuses server data outside the state dir (an `OPEN_BOTS_SERVER_HOME` pointed
elsewhere is yours to delete by hand).

## Remove OpenBots completely

1. Optional: disconnect your apps under **Connect apps**. If you used Executor, also revoke
   OpenBots' access at each service you connected. Executor's tokens live in
   `~/.openbots/executor/`, and deleting them doesn't revoke them.
2. `openbots uninstall` lists what it removes and asks once (`--yes` for scripts): it stops
   OpenBots (and a managed Executor), removes the service, the `openbots` command setup wrote and
   every installed version. Your Bots, chats, the Codex Bots' sign-in and logs stay in `~/.openbots`,
   and the release file sets it up again. `openbots uninstall --purge` removes those too, and the
   download cache. It deletes only what OpenBots made: a state dir carrying its marker
   (`.openbots-state`) and exactly `~/.cache/openbots` (or `$XDG_CACHE_HOME/openbots`). A cache
   moved with `OPEN_BOTS_CACHE_DIR` is yours to delete; it never deletes `/`, your home, the other
   dot-dirs in it (`~/.claude`, `~/.codex`, `~/.cache`, …) or the temp dir. Lingering stays on.
3. What's left, if you want it gone:

```sh
rm -rf ~/openbots-tools                # the no-root sandbox tools' build dir, if you made one
rm -rf ~/.npm/_npx                     # optional: npm's cache of npx packages (shared with other npx use)
```

Removed without `--purge` and want the rest gone later? The `openbots` command is gone by then, so
run the release's own: `npx --yes --package=./openbots-<version>.tgz openbots uninstall --purge`
(uninstall prints that line too).

From a checkout instead: `openbots stop` (and `openbots service uninstall` if setup installed the
service), then `npm run install-cli -- --uninstall`. It removes its command, refuses while OpenBots
still runs or its service would start it at boot, and prints where your data stays and the line that
removes it: `chmod -R u+w ~/.openbots && rm -rf ~/.openbots ~/.cache/openbots` (the sandbox tools
dir is read-only on purpose). Then delete the clone (about 1.8 GB).

Bots, chats and transcripts all live under `~/.openbots` (or your `OPEN_BOTS_HOME`), so `--purge`
removes them. Bot folders you pointed elsewhere stay where they are.

There's nothing to undo in your own `~/.claude` or `~/.codex`. Claude Bots sign in with your
Claude Code login and use nothing else of `~/.claude`, and `~/.codex` is never used. On macOS, an
OpenBots from before the Bots used your login may have left a Claude Code entry for the
`~/.openbots/claude-bots` config dir in your keychain. Delete it in Keychain Access if you want it
gone.
