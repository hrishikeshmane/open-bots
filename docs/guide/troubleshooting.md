# Troubleshooting

Start with `openbots status` and `openbots logs`. Still stuck? Open an issue on this repository:
[Report a bug](../beta.md#report-a-bug) says what to include.

## Status words

When a command fails, `openbots` says what happened, then the next step, with one status word at its end:

```
[openbots] error: this install isn't running (it was stopped)
[openbots] Start OpenBots: `openbots start` (`openbots status` says what is up). (SERVER_NOT_RUNNING)
```

The word stays the same from release to release, so a script can act on it (both lines go to
stderr; with `--json` a failing command prints nothing on stdout). The launcher's API says the same
word in its error answers (`"word"`). With `--verbose`, an unexpected error (`INTERNAL`) shows its
whole text and stack, for a bug report.

Each row says what happened and what to do next. The `PRIVATE_…` words come only from the
private-word scan, so only people building OpenBots from source meet them. The words from
`BAD_REQUEST` on are the launcher's general answers to the app, a script or a command such as
`openbots answer`, when no word above fits.

| Word | What happened | What to do next |
| --- | --- | --- |
| `USAGE` | You typed a command, option or value `openbots` doesn't know, or a word too many. | Run `openbots --help` for the commands and options. |
| `BAD_SETTING` | A variable, config/host.env or a settings file holds something OpenBots can't use (a relative path, two names that disagree, a file it can't read). | Fix the setting the message names (a variable, config/host.env or a settings file), then run the command again. |
| `NOT_ISOLATED` | The state folder or a port you chose belongs to another app's server on this computer, or the folder is inside a git checkout. | OpenBots keeps its own state folder and ports: pick another folder (OPEN_BOTS_HOME) or port, never another install's. |
| `WRONG_INSTALL` | You ran a command made for an installed copy of OpenBots from a checkout (or the other way round), or the service from a copy npx keeps in its cache. | That command is for the other kind of install (a release or the dev stack): see `openbots --help`. |
| `NOT_CONFIRMED` | `openbots reset` wasn't confirmed (no terminal to ask on, or the folder typed isn't the one it asked for), or that folder isn't one it may delete. Or `openbots update` to an older version would lose messages, and nobody accepted that. | Nothing changed: pass the confirmation the message asks for. |
| `SERVER_NOT_RUNNING` | OpenBots isn't running here (it was stopped, or this install never started), so the command had nothing to talk to. | Start OpenBots: `openbots start` (`openbots status` says what is up). |
| `NOTHING_TO_RESTART` | You ran `openbots restart` on an install that has never started. | Start it first: `openbots start`. |
| `SERVER_UNHEALTHY` | OpenBots' server didn't start, or it is up but doesn't answer as it should; a start that fails this way stops everything it began. | Read `openbots logs`, then `openbots restart`. |
| `SERVER_NOT_STOPPED` | A process of OpenBots still runs and could not be ended (the system is holding it, on a disk that doesn't answer for example), so the command did not go on: `start` and `restart` started no second one, `update` kept the version you had, `uninstall` and `reset` deleted nothing, `stop` ended the rest. The message names it. | Stop the process the message names (`kill -9 <pid>`; if it stays, restart the computer), then run the command again. |
| `SERVER_COMMAND_FAILED` | A command OpenBots gave its own server (for example while pairing a browser) failed. | Run the command again with `--verbose`, and read `openbots logs`. |
| `DISK_FULL` | The disk that holds OpenBots' state folder is full, so the server couldn't save anything. Or it has too little room for an update that changes your chats' database: the message says how much is needed, and how to go back. | Free up some space on the disk the message names, then run the command again (`openbots status` says how much is left). |
| `CHATS_TOO_NEW` | A newer OpenBots changed your chats' database, and this older one can't open it. It stopped before it touched anything. | Nothing was changed. Start the newer OpenBots the message names; going back from there asks first and says what is lost. |
| `CHATS_UNREADABLE` | Your chats' database is there, but this OpenBots can't read it, and its chat server might change it. The message says why. | Nothing was changed. Make the file the message names readable again (its owner and permissions, or a backup of it), or go back to the version before. |
| `SETTINGS_SET_ASIDE` | The server's settings file was cut off (a full disk, or the computer stopped, while it was written) or isn't JSON, so OpenBots moved it aside and started on its defaults. | OpenBots kept the cut file beside it (`<name>.cut-<time>`, named in the message; `openbots status` and Settings › Advanced › Diagnostics name it until it's gone) and started on its defaults: set your Bots up again in the app, copy back anything else you need from that file, then delete it. |
| `SERVER_MISSING` | OpenBots' own chat server isn't installed in this state folder yet, or doesn't start here. | Run `openbots setup` (on the dev stack: `npm run setup`). |
| `CACHE_NOT_PRIVATE` | OpenBots' download cache (`~/.cache/openbots`, or `OPEN_BOTS_CACHE_DIR`) can be read or changed by other users, or isn't yours, so OpenBots won't use what it downloaded there. | Run the `chmod 700` the message names (or set OPEN_BOTS_CACHE_DIR to a folder of your own), then the command again. |
| `WEB_APP_MISSING` | The web app's files aren't there (an install that didn't finish, or a checkout not built yet), or the web app doesn't answer for remote access. | Run `openbots setup` again (in a checkout, `npm run build` first). |
| `PORT_BUSY` | Another program holds a port OpenBots needs, or took it while OpenBots started; the message names the port. | Stop the program the message names, or start on free ports (`--port`, `--web-port`, `--control-port`). |
| `PORT_UNCHECKED` | OpenBots couldn't check which program holds its server's port, so it stopped the start or printed no link. No program was seen taking the port. | Run `openbots restart`, then try again. If it says the same, open an issue with the message: it holds nothing private. |
| `PORT_CONFLICT` | A port flag disagrees with the ports the running install uses, or two of its ports are set to the same number. | Drop the port flags: a running install keeps the ports it started on (`openbots status` shows them). |
| `NOT_THIS_INSTALL` | Something other than this install answers on its ports (another OpenBots, or another program), so nothing was sent to it. | Another program answers on this install's ports: stop it, or start OpenBots on other ports. |
| `NO_TOKEN` | This install has no launcher token yet (it has never started), or the launcher didn't take the one sent. | Start OpenBots once (`openbots start`): it writes the launcher's token. A script asks `openbots token` for one. |
| `NO_SUCH_SESSION` | No paired browser or phone has the session or id you named. | `openbots sessions` lists the paired browsers (`openbots devices` the phones). |
| `SETUP_FAILED` | Setup stopped before it finished (for example, the server couldn't be installed); the message says why. | Read the message, fix what it names, then run setup again (`openbots setup`, or the command you started with). |
| `NODE_TOO_OLD` | The Node that runs `openbots` is older than the one OpenBots needs (the message names both). | Install a newer Node (the install guide's "Get Node"), or use the README's one-line installer, which brings its own Node. |
| `HASH_MISMATCH` | A file OpenBots downloaded, or you gave it, isn't the exact one it expects (its sha256 differs), so nothing was installed. | The file isn't the release you named: download it again and check its sha256. |
| `BAD_MANIFEST` | `openbots skills install` found no skills manifest it can read in this copy of OpenBots, so nothing was installed. | This copy of OpenBots has no skills manifest (a checkout never has one): install from a release, or `npm run pack` and run `openbots skills install` from the unpacked tarball (`package/bin/openbots.mjs`). |
| `UPDATE_FAILED` | `openbots update` couldn't finish; the message says why. | This install is as it was: read the message, then run `openbots update` again. |
| `SERVICE_FAILED` | The always-on service couldn't be installed, started or stopped, or didn't come up in time. | Read `openbots logs --service`; `openbots start` runs OpenBots by hand meanwhile. |
| `NO_SERVICE_MANAGER` | This computer has no service manager OpenBots knows (systemd's user manager, launchd) and no cron, so nothing keeps OpenBots on. | OpenBots runs until a reboot here: start it again with `openbots start` after one. |
| `CLAUDE_INSTALL_FAILED` | Connect Claude couldn't download Claude Code, the download failed a check (signature, size, checksum or version), or it didn't start. | Nothing was installed: check the network and try Connect Claude again, or install Claude Code yourself (OpenBots picks it up). |
| `BROWSER_INSTALL_FAILED` | The browser for Bots couldn't be downloaded, or the download failed its size or checksum check. | Nothing was installed: check the network, then press Install the browser again (or run `openbots tools install`). |
| `TOOLS_MISSING` | The sandbox tools Bots' commands need (bubblewrap and socat) are missing or don't work, and OpenBots' own copies couldn't stand in. | Install bubblewrap and socat, or run `openbots tools install` (docs/guide/sandbox-without-root.md). |
| `NEEDS_WSL_TWO` | This is WSL 1, where a Bot's commands can't be kept in their sandbox. | Make this WSL distribution WSL 2 (in PowerShell: `wsl --set-version <name> 2`), then run the command again (docs/guide/windows.md). |
| `EXECUTOR_NOT_SET_UP` | Connected apps (Executor) aren't set up on this computer, or were turned off. | Run `openbots executor setup`. |
| `EXECUTOR_FAILED` | Executor, which runs your connected apps, couldn't be installed or started (its port may be taken). | Read the message, then `openbots executor status`. |
| `SIGN_FAILED` | `openbots sign` couldn't sign: there is no SSH key where it looked, or ssh-keygen is missing or older than OpenSSH 8.0. | Check the key and ssh-keygen (OpenSSH 8.0 or newer), then run `openbots sign` again. |
| `NOT_A_BOT_FILE` | The file you gave `openbots sign` can't be read, or isn't a Bot the app exported. | Pass a Bot the app exported (a .openbots.json file), then run `openbots sign` again. |
| `TAILSCALE_PROBLEM` | Tailscale isn't installed, logged in or set up for HTTPS, or Tailscale Serve refused, so remote access stays off. | Install Tailscale, log in, turn on MagicDNS and HTTPS, then `openbots url check` (docs/guide/remote-access.md). |
| `REMOTE_OFF` | The phone address (remote access) is off. | Turn the phone address on with `openbots url`. |
| `LOCAL_ONLY` | A phone or another device asked for something only this computer may change. | Change this on your computer, not from a phone. |
| `NO_SUCH_BOT` | No Bot has the name you gave. | `openbots status --bots` lists your Bots by name. |
| `AMBIGUOUS_BOT` | More than one Bot has the name you gave. | More than one Bot matches: name it exactly (`openbots status --bots` lists them). |
| `NO_SUCH_CARD` | No waiting card matches the one you named. | `openbots status --bots` lists what is waiting; the card may be answered already. |
| `NOT_KNOWN` | An Allow went out and no answer came back, so OpenBots can't say whether the edit was allowed. | `openbots status --bots` lists what is still waiting: a card that is there was not answered. |
| `NO_SUCH_ROUTINE` | No routine has the id you gave. | `openbots routines` lists your Bots' routines with their ids. |
| `AMBIGUOUS_CARD` | More than one waiting card matches what you named. | Name the card by its id (`openbots status --bots --json` lists them). |
| `NEEDS_USER_APPROVAL` | `openbots answer … --decision allow` was given without `--user-approved`, so nothing was sent. | Ask the owner about this card; only after their yes for it pass `--user-approved` (or answer it in the app). |
| `REDIRECT_NOT_DELIVERED` | You declined a card while you were away, and the note telling the Bot to skip that step couldn't be sent (`openbots logs` says so). | A card was declined while you were away but its note didn't reach the Bot: open the Bot's chat and tell it to skip that step. |
| `CHANNEL_NOT_PAIRED` | Slack or Telegram isn't paired with your account yet, so the change was refused. | Pair it in the app (Settings › Channels), then try again. |
| `PRIVATE_WORDS_MISSING` | The private-word scan (`scripts/scan-private.mjs`) found no list of your private terms, or an empty one. | Put your private terms (names, logins, hosts) in <dev root>/config/private-words.txt, one per line. |
| `PRIVATE_WORDS_FOUND` | The private-word scan found one of your private terms in a file in the repository. | Generalise or remove each private term the scan names, then run it again. |
| `PRIVATE_WORDS_BAD_RULE` | A /regex/flags line in your private-word list isn't a rule the scan can read. | Fix the /regex/flags line the scan names in your private-word list. |
| `PRIVATE_SCAN_SKIP_REFUSED` | The scan for a release (`--release`) was told to skip the private words (OPEN_BOTS_PRIVATE_SCAN). | A release is always scanned: unset OPEN_BOTS_PRIVATE_SCAN and keep your private-word list in place. |
| `PRIVATE_COMMITS_FOUND` | A commit you are about to push carries an address other than a GitHub noreply one, or a private term in its name or message. | Set your GitHub noreply address with git config user.email, then make the commits the scan names again before you push. |
| `PRIVATE_COMMITS_UNREADABLE` | The private-word scan couldn't read the commits it had to check. | Look at the commit the scan names with git cat-file commit, and make it again with git commit. |
| `BAD_REQUEST` | The launcher got a request it can't read, often from an app or script older or newer than it. | The request was malformed: update the app or the script that sent it. |
| `FORBIDDEN` | The launcher refused: this sign-in (a phone, or a script's key) may not do that. | That isn't allowed with this sign-in. |
| `NOT_FOUND` | What you asked for isn't there: it was deleted, or never was. | It isn't there any more: reload the app, or list it again. |
| `CONFLICT` | Something else was changing the same thing at that moment, or it isn't ready for this yet. | Something else is changing it right now: try again in a moment. |
| `CHANGED_ELSEWHERE` | It changed in another tab, device or program since you loaded it, so nothing was saved. | It changed somewhere else: reload, then try again. |
| `TOO_LARGE` | What you sent is bigger than the launcher takes. | Send less: the message says the limit. |
| `REFUSED` | The launcher, or `openbots`, won't take that value or that answer. | Read the message: OpenBots doesn't accept that value. |
| `RATE_LIMITED` | There were too many tries in a short time. | Wait a minute, then try again. |
| `UPSTREAM_FAILED` | Something OpenBots asked on your behalf (Slack or Telegram, a Bot's browser, the model writing a draft, the server's download during setup) didn't answer, or answered with an error. | A service OpenBots needs didn't answer: check the network, then try again. |
| `UNAVAILABLE` | The part of OpenBots that answers this isn't running right now. | That part of OpenBots isn't running: `openbots status` says why. |
| `TIMEOUT` | It took too long: an answer didn't come (OpenBots was busy or still starting, and the message says so), or another `openbots` command held a file it needed. | It took too long: try again; `openbots logs` says more. |
| `INTERNAL` | Something went wrong that OpenBots didn't expect: a bug. | Something unexpected broke: run it again with `--verbose` and open an issue with what it prints. |

## Common problems

**OpenBots says it moved a settings file to `….cut-<time>`.**
The file had been cut off: the disk filled up, or the computer stopped, while it was being written.
OpenBots kept the cut copy beside it and started on its defaults, which keep every safety setting.
Bots stop answering until you set them up again in the app (Set up); copy anything else you need
from the cut copy, then delete it. Until you delete it, `openbots status` lists it under "needs
you", and **Settings › Advanced › Diagnostics** shows it as **Server settings**, so you see it even
when OpenBots runs as a service (`SETTINGS_SET_ASIDE`).

**A message says "Your Bots are turned off on the computer they run on."**
The server has the Bots turned off, so it refused the message; nothing was sent. `openbots status`
says so too ("the Bots are turned off on the server"). Run `openbots setup` on that computer to
turn them on (or **Connect Claude** on the app's first screen, which does the same), then press
Retry under the message.

**`openbots status` says "the server keeps exiting".**
OpenBots tries the server again every few seconds (at most every 30). When another program holds the
server's port, status says so (and names it when it can): stop that program, or move OpenBots with
`openbots restart --port N`. Otherwise `openbots logs` shows why it exits; `openbots stop` stops the
tries.

**The installer says "there is no OpenBots release yet".**
GitHub's list of releases came back empty, and the installer changed nothing. Look at
[the releases page](https://github.com/hrishikeshmane/open-bots/releases): when a release is there,
name it, for example `curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh -s -- --version 0.6.0-alpha.15`.

**Setup says "Setup stopped. Run the same command again to carry on."** (or the installer says "Install stopped. …")
Setup or the one-line installer was stopped (Ctrl-C) before it finished. Run the same command again: it carries on, and a
download that had finished comes from its cache. A Ctrl-C after setup started OpenBots stops only
setup, and the line says so: "Setup stopped; OpenBots keeps running. Run the same command again to
finish setting it up, or `openbots stop` to stop it." Two setups started at the same time both finish:
the later one finds OpenBots already up and says Running.

**`openbots status` in a checkout says channels "can't be read until this checkout is set up".**
The checkout's packages aren't installed yet. Run `npm run setup` in it, then `openbots status` again.

**npm says "404 Not Found" for `openbots`.**
OpenBots isn't on the npm registry. Install the desktop app, or run the one-line installer
([Install](../../README.md#install)).

**`node` stops with "GLIBC_2.28 not found" (or 2.27).**
Your Linux is older than the nodejs.org build supports. On x64, run the one-line installer: it sees
that and brings a Node built for older systems, for OpenBots only (on arm64 it stops instead: there
is no such build). To use your own instead, take the `linux-x64-glibc-217` build of the same Node
version from unofficial-builds.nodejs.org ([Get Node](install.md#get-node)).

**Apps on an older Linux (glibc older than 2.35) don't start.**
They run with OpenBots' own system libraries ([Older Linux](install.md#older-linux-glibc-older-than-228)).
`openbots executor status` says whether Executor answers, and its log
(`~/.openbots/executor/logs/executor.log`) says why it stopped. "didn't start with OpenBots' system
libraries" or "app runtime didn't start": the patched copy failed its trial and nothing was
installed; run `openbots executor start` to try again, and send the message with a bug report. A
download that failed (no network to deb.debian.org or PyPI): set `OPEN_BOTS_GLIBC_DIR` and
`OPEN_BOTS_PATCHELF` as for the server. "Connected apps need a newer system": this computer's
architecture is other than x64 or arm64, or it has `OPEN_BOTS_EXECUTOR_COMPAT=0` set. "Connected
apps are untested on musl systems": this is a musl Linux (such as Alpine), where apps don't start.

**The log or `openbots executor status` says an archive "doesn't unpack".**
The words after the colon say why. "tar was stopped by SIGTERM before it finished": OpenBots was
stopped (`openbots stop`, or a restart) while it unpacked; start it again (`openbots start`, or
`openbots setup` for the chat server's archive) and it unpacks again. Anything else is what tar
said, or how it ended: send it with a bug report.

**A message fails with "Your computer's disk is full", or "OpenBots couldn't save this on your computer".**
The disk that holds OpenBots' state folder (`~/.openbots` unless you set `OPEN_BOTS_HOME`) has no
room left, so the message was not saved. Free up some space on that disk, then send it again. If
it says the data looks damaged, don't delete anything in the state folder: read `openbots logs` first.
While the disk is full, OpenBots says so once in `openbots logs` and waits longer between tries
(up to five minutes); once there is room again it picks up by itself, with no restart.
The app says "Your computer's disk is full" (or "almost full", under 64 MB left) in a note at the
top that stays until there is room. Making a Bot, or any other change in the app, says "The disk on
the computer OpenBots runs on is full", and `openbots` commands (`start`, `stop`, `pair` too) say "the disk holding … is full" with
`DISK_FULL`: nothing is broken, so free up some space and do it again. `openbots status` says how
much room is left, also when the full disk keeps OpenBots from starting. A reply that was under way
when the disk filled can show Working until there is room: press Stop, and it stops once there is
room again; the next message goes through. The Bots' settings are only ever replaced whole,
so a full disk leaves the last good ones in place.

**A page doesn't connect on a very busy computer.**
If OpenBots takes more than 5 seconds to answer every time, the page can't connect until it is faster.
Close what keeps the computer busy, then reload the page; `openbots status` says whether OpenBots runs. If it keeps happening, tell us, with `openbots logs`.

**Setup says Bots' commands "can't run safely from a folder this deep".**
OpenBots' state folder's path is too long for the sandbox's sockets (`openbots setup --verbose` says
by how much, for the `bot-tmp` folder inside it; a link in it counts as the real path). Pick a state
folder you own whose full path is 64 characters or less, run
`OPEN_BOTS_HOME=<that folder> openbots setup`, and keep `OPEN_BOTS_HOME` set for every `openbots`
command (put the `export` in your shell's rc file).

**Bots' commands "weren't checked in time"** (setup, `openbots status`, the app's first screen or
Settings › Computer › Sandbox and tools). The check of their sandbox tools ran out of time, most often
on a busy computer. Nothing is known to be missing: run `openbots setup` again. Bots run no commands
until a check has passed.

**Setup says Bots' commands "can't run safely here yet", the app's first screen (or Settings › Computer › Sandbox and tools › Sandbox) flags the sandbox, or a Bot's reply fails with "The sandbox isn't ready" (`TOOLS_MISSING` under Details).** Your Bots run no
commands until it is fixed; with `bwrap` or `socat` missing altogether they don't start either.
On Linux, `bwrap` or `socat` is missing or doesn't work, and OpenBots' own copies couldn't stand in
(they are Linux x64 only). On Linux x64, run `openbots tools install` (`openbots setup --verbose` adds
the reason). Elsewhere, install your distro's `bubblewrap` and `socat` if its `bubblewrap` is 0.12.0 or
newer: OpenBots refuses an older one, so on Debian 12 and Ubuntu 20.04 to 26.04 that package doesn't
help. Otherwise build them ([the sandbox without root](sandbox-without-root.md)). `openbots tools status` shows what's wrong.
Then `openbots restart`; Set up notices on its own. On a Mac there is nothing to install: start
OpenBots from a plain Terminal or its service, not from inside another sandbox
([On a Mac](install.md#on-a-mac)). On Ubuntu 23.10 or later, setup's line names one `sudo sh …` step
instead: see [Ubuntu: AppArmor blocks the sandbox](#ubuntu-apparmor-blocks-the-sandbox).

**Connect Claude says Claude Code couldn't be downloaded, the download didn't match its published checksum, it isn't signed by Claude Code's publisher, or the publisher offered an older version.**
Nothing was installed, so trying again is safe (`CLAUDE_INSTALL_FAILED`). OpenBots downloads Claude
Code from `downloads.claude.ai` over https, checks the publisher's signature on the release's
manifest, and checks the file against the size and checksum that manifest lists before running it
([what is checked](safety.md#the-claude-code-connect-claude-installs)). "Isn't signed by Claude
Code's publisher": the release host served a manifest without a valid signature by Claude Code's
release key; try again later, or install Claude Code yourself from code.claude.com. "Couldn't be
downloaded": this computer can't reach that address (a proxy or firewall, or no network), so fix
that and press **Try again**. "Didn't match its published checksum": something between you and the
publisher changed the file; try again on another network. "Offered an older version than the one on
this computer": the release host named an older release than the Claude Code OpenBots already
installed, and OpenBots never replaces a newer one with an older one; the one you have keeps
working, so try again later. "Didn't start on this computer": install Claude Code yourself from
code.claude.com. Either way, a Claude Code you install yourself is picked up within a minute, with
no restart.

**The Computer tab says the browser isn't installed, that it couldn't be downloaded, or that it needs libraries this computer doesn't have.**
A Bot's own browser is a separate download of about 105 to 132 MB (the Computer tab says its size),
made once per computer. Press **Install the browser** in the Computer tab on that computer (a phone
can only watch), or run `openbots tools install` there. OpenBots downloads Chrome's browser build
for testing from `storage.googleapis.com` over https, checks its size and SHA-256 against the ones
written into OpenBots before unpacking it, and keeps it in its own folder. If any of that fails,
nothing was installed, so trying again is safe (`BROWSER_INSTALL_FAILED`). "Couldn't be downloaded":
this computer can't reach that address; fix that and press **Try again**. "Didn't match" or "had
something in it that isn't the browser": something between you and that address changed the file;
try again on another network. "Needs libraries this computer doesn't have": the browser is installed
but can't start until you add the libraries the message names (on Debian or Ubuntu it gives the
`sudo apt install …` line); then press **Open a browser** again.

**A download fails behind a proxy, or its message says "a proxy may be in the way".**
OpenBots' own downloads (the server, Debian's glibc and patchelf on an older Linux, the sandbox
tools from a URL, Executor, the browser for Bots, Claude Code and `openbots update`) use
`HTTPS_PROXY` by themselves, and reach a host in `NO_PROXY` directly. Set them where you run
`openbots`; for the always-on service, which doesn't read your shell, put the lines in
`config/host.env` in OpenBots' state folder
([Settings for this machine](install.md#settings-for-this-machine)). "A proxy may be in the way":
what came through the proxy failed its size, checksum or signature check, so nothing was installed;
check the proxy, or add the host the message names to `NO_PROXY` if this computer reaches it
directly. "The proxy wants a user name and password": put them in `HTTPS_PROXY` as
`http://user:password@host:port` (OpenBots never prints the password). A `socks5://` proxy is
refused: use an `http://` or `https://` one. OpenBots' calls to itself on this computer never go
through a proxy.

**Connect Claude's sign-in fails, stops, or never moves on.**
"That code didn't work": press **Try again**, and copy the whole code the sign-in page shows.
"Signing in stopped" or "took too long": press **Try again** when you're ready (a sign-in waits ten
minutes). If the page can't open in this browser, **Copy link** and open it in a browser on the
same computer, or use **Try another way**: run the command it shows in a terminal on that computer
(`claude`, or `~/.openbots/cli/bin/claude` when Connect Claude installed it and it isn't on your
`PATH`) and type `/login`. The screen moves on by itself once Claude answers.

**Settings says Claude isn't installed, or isn't signed in.**
OpenBots looks for `claude` on the `PATH` of the shell you ran `openbots start` from, in the usual
install folders (`~/.local/bin`, Homebrew, `/usr/local/bin`, npm, bun, and the Node version
managers Volta, nvm, fnm, asdf and mise), and last in its
own folder (`~/.openbots/cli/bin`, where **Connect Claude** installs it). Install Claude Code, or
use **Connect Claude** in the app: OpenBots picks it up within a minute, with no restart and no
setup again. A `claude` somewhere else needs its folder on that `PATH`, then `openbots restart`. If
it says your Bots aren't signed in, use **Connect Claude**, or sign in to Claude Code once in a
terminal (its **Try another way** shows the command, which is `~/.openbots/cli/bin/claude` when
Connect Claude installed it), then type `/login`: your Bots use that sign-in. Set up notices on its own.
In **Settings › Models and usage**, while Claude needs you, the Connect Claude card is the way to
sign in there, with **Try another way** (the terminal command) under it from the start.

**A Bot's reply says "Sign in again", and Settings says "Sign-in refused".**
Claude refused the sign-in it has (the login is still on the computer, so only a reply shows it).
OpenBots remembers that reply until a reply works again or you sign in again: meanwhile the Claude
row says **Sign-in refused**, the sidebar says **Finish setting up**, and `openbots status` says
"the Bots' Claude sign-in has ended". **Sign in** on that reply opens the **Claude** row in
**Settings › Models and usage** with **Sign in again** ready: press it and sign in as with Connect
Claude; the row says "Signed in again." when it is done, then **Try again** on the reply. That renews
the sign-in OpenBots keeps for your Bots. On Linux, a sign-in you made yourself in Claude Code comes
first: if the reply still says "Sign in again", use **Try another way** there, run `claude` and type
`/login`.

**Your Bots were signed in, and now a reply says "Sign in again".**
Claude stopped accepting the sign-in (it ended, or was signed out elsewhere). Press **Sign in** on
the card, or **Finish setting up** in the sidebar: **Connect Claude** signs you in again in the
browser and brings you back to the chat, with no reload: press **Try again** on the card for the
message that failed. `openbots status` says "the Bots aren't signed in to Claude" once the server has
checked it. A sign-in made in a terminal (`claude`, then `/login`) works too.

**The desktop app says "OpenBots couldn't start".**
Under it is what went wrong, then **Try again**. Another program holding a port OpenBots needs: the
message names it, with "Close the program it names, then Try again." A full disk: "Free some space
on this computer, then Try again." No answer from the download (a build without the chat server
inside, offline or behind a proxy): "Check that this computer is online, and its proxy settings if
you use a proxy, then Try again. Or install OpenBots from a terminal instead:", with the one-line
installer under it to copy. Anything else: read `openbots logs` in a terminal, or open an issue
with the message.

**`openbots setup` or `openbots start` says "Port 4773 (the server; pid …) is in use by another program".**
Another program holds that port: the message names it, and nothing was started (setup checks before
it downloads anything). This happens only for a port you chose, or one a start already recorded: on
a first start the usual ports move to free ones by themselves ("the usual ports are taken here, so
this install uses … (remembered)"). Pick free ones:
`openbots start --port 4873 --web-port 5274 --control-port 4879` (or `OPEN_BOTS_SERVER_PORT`,
`OPEN_BOTS_WEB_PORT` and `OPEN_BOTS_CONTROL_PORT`). OpenBots remembers them. If a program takes a
port while OpenBots starts, `start` stops everything it started and says which port.

**The app says "Another program is using OpenBots' port".**
OpenBots' server stopped and another program took its port. The page sends nothing there.
`openbots status` names the program: stop it, and OpenBots comes back by itself.

**The app says "This page can't reach all of OpenBots".**
The page loads, but the port it checks the server through doesn't answer. OpenBots tabs that were open
before the last update can be in its way: close or reload them, and the page goes on by itself. Through your own SSH
tunnel, forward all three ports with the same numbers (`openbots connect` does): the page names the
one that is missing. On the computer itself, run `openbots stop`, then `openbots start`.
OpenBots has 5 seconds to answer there. If your computer is slow for a while, the page connects by itself
once it is quicker. If OpenBots takes longer every time, the page can't connect: close what keeps the
computer busy, or restart OpenBots.

**The app says "OpenBots doesn't recognize this browser".**
Either OpenBots no longer knows this browser (one you haven't used for 60 days is forgotten), or
another program answers on OpenBots' port. The page can't tell which, so it sends nothing. Run
`openbots status`: if it names another program, stop that program. If it says OpenBots is running and
names none, choose **Connect this browser** or **Connect again**.

**The signed-in link doesn't work.**
It works once, within a minute, in a browser on the same computer. Run `openbots open` for a new one
(`openbots open --print` prints it). The pairing code printed beside it is for another device's
Connect page and lasts 15 minutes; it can't connect a browser on this computer. Or skip the link: a browser
that isn't connected shows a code; type it where
OpenBots is already signed in on this computer. From your laptop, use `openbots connect`
([From your laptop](install.md#from-your-laptop)). To use another device, set up
[remote access](remote-access.md).

**My phone can't reach OpenBots.**
**Settings › Computer › Remote access** (or `openbots url status`) should say it's on; while it's
off it says what Tailscale still needs. Both devices need Tailscale, logged in as you, with
MagicDNS and HTTPS certificates on in the Tailscale admin console. `openbots url check` re-tests
the address. If `openbots url` says Tailscale needs you as its operator, run
`sudo tailscale set --operator=$USER` once. On an iPhone, open OpenBots from the Home Screen, not
from Safari, for pushes.

**A Bot says your provider doesn't offer its model on this account.**
Your account can't use that model. The card offers a model that worked here; or pick another in the
Bot's panel (**Details › Model**).

**"Codex 0.144.3 is too old for Bots".**
Codex Bots need Codex 0.166.0 or newer: an older one refuses the settings OpenBots writes for
them, and every reply would fail. Update Codex (`npm install -g @openai/codex`, or the way you
installed it), then **Re-check** on the **Codex** row in **Settings › Models and usage** (or run
`openbots setup`). Claude Bots are not affected.

**Codex cards only offer Allow once.**
That is the default, and everything works with it. To get **Allow this session** too, run
`npm run verify:codex-bots-offline` in a clone of the repository, as [Codex Bots](codex-bots.md#set-it-up)
says (no model call), and again after every Codex update.

**Bots can't use their tools, and the app says "Too many Bots to keep apart".**
OpenBots keeps every Bot apart from the others by name, and that list has a size limit. Past it,
every Bot is locked down: it still answers, but it can't run a command, read or write a file, or
use an app. Delete Bots or group chats you no longer use (the screen's **Delete a Bot you don't
use** opens the one used least, or each Bot's panel, **Advanced › Delete**); your Bots work again by
themselves within seconds of the delete that brings them under the limit, with no restart, and
`openbots status` says "the Bots can't use their tools" until then. A Bot folder removed by hand
outside the app is counted within about 15 seconds while the Bots are locked down (or at the next
delete in the app, or the next `openbots start`). OpenBots refuses a new Bot before
that point (at 400, or sooner with long folder paths): "You have as many Bots as OpenBots can keep
safely apart on this computer. Delete a Bot you no longer use, then try again."
([At most 400 Bots](safety.md#the-rules-bots-run-under)). Under those words, and on the lock-down
screen, **Delete a Bot you don't use** opens the Delete dialog of the Bot you used least recently
(never your primary Bot); it names the Bot and asks first.

**On a Mac, a Bot's `git` or `python3` fails, or OpenBots says "Apple's command line tools aren't installed".**
macOS's `git` and `python3` are stand-ins until Apple's command line tools are installed: they only
offer to install the tools. Run `xcode-select --install` once, in a terminal on the Mac. No restart
is needed.

**A Bot's `git clone` or `git init` fails with "Operation not permitted" (a Mac) or "Read-only file system".**
A Bot can't make a repository in its folder itself, and on a Mac not anywhere inside it. Ask it to
use a subfolder on Linux, or its `$TMPDIR` on a Mac ([A Bot and git](safety.md#a-bot-and-git)).

**A page you left open says "Can't reach your computer" or "OpenBots' server isn't answering".**
OpenBots was stopped, is restarting, or the computer is asleep. Once OpenBots runs again
(`openbots start`), the page comes back by itself within a few seconds, with no reload. Still
there? `openbots status` on that computer says why.

**A chat stops moving and answers nothing: it doesn't scroll, and clicks and typing do nothing.**
Close the tab and open the chat again. Reloading the page doesn't help.

**A page says "Some updates come late in this tab: too many OpenBots tabs are in view".**
A browser keeps only a few connections open to your computer, and tabs in view share them: four are
live at once. Close a tab or a window, or switch to another tab in one of them, and this one catches up
by itself. Your chats stay live either way. Tabs you don't see never count.

**A page says "Some updates can't reach this tab".**
OpenBots tabs that were open before the last update keep their connections even when you don't see them.
Close or reload those tabs, and this one goes on by itself.

**A Bot's routines are paused.**
Routines from templates and imports start paused; resume them in the Bot's panel (**Routines**). If
the Bot hit its daily cap on automatic work, its Routines section offers **Raise to N and resume**.

**`openbots: command not found`.**
Add `export PATH="$HOME/.local/bin:$PATH"` to the file your shell reads at a new terminal
(`~/.zshrc` for zsh, a Mac's default; `~/.bash_profile` for bash on a Mac; `~/.bashrc` for bash
on Linux; for fish, `fish_add_path $HOME/.local/bin` in `~/.config/fish/config.fish`), then open a
new terminal. Setup and the installer print that line for your shell.

**Something else.**
`openbots status` and `openbots logs` are the place to start. If the installed app misbehaves,
`openbots start --no-service-worker` serves it without its offline copy.

## A Bot's safety settings were written again

Each Bot's folder has a `.claude/settings.json` that keeps the Bot out of your other Bots' files.
OpenBots looks after it: if it is deleted, damaged or changed so that it no longer protects, OpenBots
writes it again, usually within seconds. Your own entries in it stay.

- **"…'s safety settings were not valid JSON, so OpenBots wrote them again."** The old file is kept beside
  it, for example as `settings.json.broken`. Copy anything you still want back into `settings.json`, then
  delete the old one. The message goes away after a day.
- **"Something keeps changing the folder…"** A program on this computer, such as a backup or sync tool,
  moves or changes a Bot's `.claude` folder again and again. Have it leave that folder out. Until then a
  chat that is already open may miss the protection; close OpenBots and start it again to be sure.

## Ubuntu: AppArmor blocks the sandbox

**Setup says Bots' commands "can't run safely here yet: this computer's AppArmor blocks their
sandbox", or the app's first screen says the same.** Ubuntu 23.10 and later keep every program
AppArmor has no profile for from setting up a sandbox (`kernel.apparmor_restrict_unprivileged_userns`
is 1). That stops OpenBots' own bubblewrap and Ubuntu's alike, so installing Ubuntu's `bubblewrap`
doesn't help (and the one in Ubuntu 24.04 lacks the fix for
[CVE-2026-87766](https://github.com/containers/bubblewrap/security/advisories/GHSA-pxhw-h44j-8pfx)).

**What works on such an Ubuntu today.** Your Bots chat, edit files in their folder and read from your
apps. They run no commands, and a Bot's own browser doesn't start. The step below changes one thing: with
it, a connected app may also send, change and delete. Commands still fail after it
([Every command a Bot runs fails](#every-command-a-bot-runs-fails)), so skip it if you don't need that.

To do it, run the one command setup prints, once. It looks like this (the path is your install's):

```sh
sudo sh ~/.openbots/app/current/src/control/apparmor/apparmor-setup.sh
```

If `OPEN_BOTS_HOME` puts OpenBots' folder somewhere `openbots status` hides part of (another
account's home, or under a folder named `home` or `Users`), the command names it as
`"$OPEN_BOTS_HOME"/app/current/…`: run it from a shell where that variable is set.

Then run `openbots setup` again. OpenBots never runs `sudo` itself. What the step does:

- It copies OpenBots' own pinned `bwrap` and `socat` into `/usr/local/libexec/openbots`, owned by
  root, and checks each copy's sha256 against the one this release pins. A mismatch installs nothing.
- It adds one AppArmor file, `/etc/apparmor.d/openbots-bwrap`, for that one `bwrap` file. That
  copy may set up the sandbox; every command it then starts for a Bot runs under a second profile
  in that file with no special rights (no capabilities), as Ubuntu's own rule gives any program.
- It changes no setting: the restriction stays on for every other program. A copy of `bwrap`
  anywhere else, your own folders included, is still refused.

To undo it, add `--remove`: `sudo sh <the same path> --remove`. After an update that changes the
pinned tools, setup asks for the step again, because the copies in `/usr/local/libexec/openbots`
are then another version's and OpenBots stops using them. `openbots tools status` shows which
tools the Bots use. On arm64 there are no pinned tools yet, so setup offers no step there.

## The sandbox tool Claude Code runs has a known flaw

**Setup, `openbots status` or the app says "/usr/bin/bwrap is 0.9.0, older than 0.12.0, which fixed
CVE-2026-87766, and Claude Code runs it for the Bots' commands", or that it "doesn't say its
version".** Claude Code 2.1.352 and later run a `bwrap` from a folder root owns ahead of OpenBots'
own build, so your distribution's bubblewrap is the one that would sandbox your Bots. That version
has a known flaw, or OpenBots can't tell that it hasn't, so your Bots' settings refuse every command
until it is fixed. They still answer you. Debian 12 and Ubuntu 20.04 to 26.04 ship a version this old.

On Linux x64 setup prints one command that fixes it. It looks like this (the path is your install's):

```sh
sudo sh ~/.openbots/app/current/src/control/apparmor/apparmor-setup.sh --copy-only
```

OpenBots never runs `sudo` itself. What the step does:

- It copies OpenBots' own pinned `bwrap` and `socat` into `/usr/local/libexec/openbots`, owned by
  root, and checks each copy's sha256 against the one this release pins. A mismatch installs nothing.
- Your Bots' commands then run in that copy. A running OpenBots takes it up within a minute, and
  ends a reply that is under way when it does.
- It changes no setting and nothing about your distribution's own `bubblewrap`: other programs that
  use it, such as Flatpak and Chrome, keep it. If this script added its AppArmor file before, it
  takes that out, because the file would keep the copy's commands from starting.

To undo it, run the same command with `--remove` in place of `--copy-only`. After an update that
changes the pinned tools, setup asks for the step again.

You can instead update your distribution's `bubblewrap` to 0.12.0 or newer where there is one, or
remove the package. Read what removing it takes with it first
(`sudo apt-get remove --simulate bubblewrap`): on Ubuntu 26.04 it also removes Google Chrome and
GNOME's image loaders (`glycin-loaders`), and on most desktops Flatpak. On arm64 there are no pinned
tools yet, so those two are the ways there.

On Ubuntu with its user-namespace restriction on (the default), setup prints the step in
[Ubuntu: AppArmor blocks the sandbox](#ubuntu-apparmor-blocks-the-sandbox) instead, which puts the
same copies in the same folder (but see the next section: on that road every command still fails today).

## A Bot says its safety settings are missing or changed

What a Bot may do on your computer is written in `~/.openbots/claude-bots/settings.json`. If that file is
gone, or a rule OpenBots wrote is missing from it, your Claude Bots start nothing: not from a chat, a
routine, a group chat or a channel. The message stays in the chat, with **Try again**.

- **The file or its folder was deleted.** OpenBots writes it again by itself, usually within a minute.
  Then press **Try again**. The same goes for a file or folder you moved away and put back: a chat that
  was open meanwhile takes the rules up again by itself.
- **A rule that makes a Bot ask first was taken out, or an app allowed by hand.** OpenBots puts its own
  rules back by itself, usually within a minute, and keeps what else you added. Then press **Try again**.
- **Another of OpenBots' rules was changed.** OpenBots leaves the file as it is. Choose **Set up** in Settings › Models and
  usage › Claude: it puts OpenBots' rules back and keeps what you added.

A routine that came due meanwhile says it failed, and runs at its next time.

After a change of your own to that file, the next step a Bot takes can wait about six seconds: OpenBots
lets every open chat read it first. If the chat says the settings **keep changing**, another program writes
the file again every few seconds; find that one and stop it.

If the chat says the Node.js that OpenBots runs on was removed, an update of Node.js took it away. OpenBots looks
for another one by itself. If the Bots still don't start after a minute, run `openbots restart`; if that
fails, [install OpenBots again](install.md): your Bots and chats stay.

If the chat says OpenBots can't write in its own folder, the disk is probably full. Make room, then press
**Try again**.

## Codex Bots are stopped

**`openbots status` or the app says "Codex Bots are stopped: /usr/bin/bwrap is 0.9.0, older than
0.12.0", or that there is no bubblewrap and Codex would run its own.** Codex runs your Codex Bots'
commands and file changes in the first `bwrap` it finds. That version has a known flaw
([CVE-2026-87766](https://github.com/containers/bubblewrap/security/advisories/GHSA-pxhw-h44j-8pfx)),
and so does the one Codex brings with it. OpenBots stops your Codex Bots until it is fixed: in the app,
routines, handoffs, and Slack or Telegram. Their replies fail and nothing runs. Claude Bots have a
check of their own.

- **On Linux x64:** run `openbots tools install`. It puts OpenBots' own build first.
- **On Linux arm64:** update your distribution's `bubblewrap` package to 0.12.0 or newer. If it has none
  that new, [build one and record it](sandbox-without-root.md). Removing the package doesn't help,
  because Codex then runs its own.

A running OpenBots notices within 30 seconds and lets them go by itself.

## Every command a Bot runs fails

**`openbots status` or `openbots tools status` says the commands the sandbox starts "can't make a
user namespace of their own with capabilities", or every command in a Bot's chat ends with
`apply-seccomp: write /proc/self/setgroups (nested userns is capability-restricted …)`.** Claude
Code runs each command a Bot runs through a stage of its own inside bubblewrap that needs those
capabilities, and this computer's AppArmor gives the programs bubblewrap starts none. The command
never runs: nothing is let through, and OpenBots never runs a Bot's commands without the sandbox.

Where this happens, measured on GitHub's Ubuntu machines:

- **Ubuntu 26.04.** It ships Ubuntu's own `bubblewrap` with an AppArmor profile for it
  (`bwrap-userns-restrict`) whose commands get no capabilities. Claude Code 2.1.352 and later run
  a `bwrap` from a folder root owns (`/usr/bin/bwrap` here) ahead of OpenBots' own copy, so this
  happens even with `kernel.apparmor_restrict_unprivileged_userns` set to 0. `openbots tools
  status` shows the line "Claude Code runs /usr/bin/bwrap ahead of it". That bubblewrap is also too
  old, so OpenBots says that first, and with the restriction off
  [the step for it](#the-sandbox-tool-claude-code-runs-has-a-known-flaw) fixes both: Ubuntu's
  profile is for its own `/usr/bin/bwrap` only.
- **Ubuntu 23.10 and later with the restriction on** (the default), after the step in
  [Ubuntu: AppArmor blocks the sandbox](#ubuntu-apparmor-blocks-the-sandbox): the step lets
  OpenBots' copy set up the sandbox, and gives the commands it starts no capabilities, as Ubuntu's
  rule does for any program. Every Claude Code version tried (2.1.345 and 2.1.352) needs them.

OpenBots can't change this from its side without giving a Bot's commands rights Ubuntu's rule
withholds, so it doesn't. What works today is a computer where programs may make user namespaces
with capabilities (most Linux distributions other than Ubuntu, and Ubuntu with the restriction
off), with no root-owned `bwrap` under a profile like Ubuntu 26.04's ahead of OpenBots' own.
`openbots tools status` says which `bwrap` Claude Code runs and whether it passes.
