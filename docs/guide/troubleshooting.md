# Troubleshooting

Start with `openbots status` and `openbots logs`. Still stuck? Open an issue on this repository:
[Report a bug](../beta.md#report-a-bug) says what to include.

## Status words

When a command fails, `openbots` says what happened, then one status word and the next step:

```
[openbots] error: this install isn't running (it was stopped); `openbots start` starts it
[openbots] SERVER_NOT_RUNNING: Start OpenBots: `openbots start` (`openbots status` says what is up).
```

The word stays the same from release to release, so a script can act on it (both lines go to
stderr; with `--json` a failing command prints nothing on stdout). The launcher's API says the same
word in its error answers (`"word"`). With `--verbose`, an unexpected error (`INTERNAL`) shows its
whole text and stack, for a bug report.

| Word | What to do next |
| --- | --- |
| `USAGE` | Run `openbots --help` for the commands and options. |
| `BAD_SETTING` | Fix the setting the message names (a variable, config/host.env or a settings file), then run the command again. |
| `NOT_ISOLATED` | OpenBots keeps its own state folder and ports: pick another folder (OPEN_BOTS_HOME) or port, never another install's. |
| `WRONG_INSTALL` | That command is for the other kind of install (a release or the dev stack): see `openbots --help`. |
| `NOT_CONFIRMED` | Nothing changed: pass the confirmation the message asks for. |
| `SERVER_NOT_RUNNING` | Start OpenBots: `openbots start` (`openbots status` says what is up). |
| `NOTHING_TO_RESTART` | Start it first: `openbots start`. |
| `SERVER_UNHEALTHY` | Read `openbots logs`, then `openbots restart`. |
| `SERVER_COMMAND_FAILED` | Run the command again with `--verbose`, and read `openbots logs`. |
| `DISK_FULL` | Free up some space on the disk the message names, then run the command again (`openbots status` says how much is left). |
| `SETTINGS_SET_ASIDE` | OpenBots kept the cut file beside it (`<name>.cut-<time>`, named in the message; `openbots status` and Settings › Diagnostics name it until it's gone) and started on its defaults: set your Bots up again in the app, copy back anything else you need from that file, then delete it. |
| `SERVER_MISSING` | Run `openbots setup` (on the dev stack: `npm run setup`). |
| `WEB_APP_MISSING` | Run `openbots setup` again (in a checkout: `npm run build`). |
| `PORT_BUSY` | Stop the program the message names, or start on free ports (`--port`, `--web-port`, `--control-port`). |
| `PORT_CONFLICT` | Drop the port flags: a running install keeps the ports it started on (`openbots status` shows them). |
| `NOT_THIS_INSTALL` | Another program answers on this install's ports: stop it, or start OpenBots on other ports. |
| `NO_TOKEN` | Start OpenBots once (`openbots start`): it writes the launcher's token. A script asks `openbots token` for one. |
| `NO_SUCH_SESSION` | `openbots sessions` lists the paired browsers (`openbots devices` the phones). |
| `SETUP_FAILED` | Read the message, fix what it names, then run setup again (`openbots setup`, or the command you started with). |
| `NODE_TOO_OLD` | Install a newer Node (the install guide's "Get Node"), or use the README's one-line installer, which brings its own Node. |
| `HASH_MISMATCH` | The file isn't the release you named: download it again and check its sha256. |
| `BAD_MANIFEST` | This copy of OpenBots has no skills manifest (a checkout never has one): install from a release, or `npm run pack` and run `openbots skills install` from the unpacked tarball (`package/bin/openbots.mjs`). |
| `UPDATE_FAILED` | This install is as it was: read the message, then run `openbots update` again. |
| `SERVICE_FAILED` | Read `openbots logs --service`; `openbots start` runs OpenBots by hand meanwhile. |
| `NO_SERVICE_MANAGER` | OpenBots runs until a reboot here: start it again with `openbots start` after one. |
| `CLAUDE_INSTALL_FAILED` | Nothing was installed: check the network and try Connect Claude again, or install Claude Code yourself (OpenBots picks it up). |
| `BROWSER_INSTALL_FAILED` | Nothing was installed: check the network, then press Install the browser again (or run `openbots tools install`). |
| `TOOLS_MISSING` | Install bubblewrap and socat, or run `openbots tools install` (docs/guide/sandbox-without-root.md). |
| `NEEDS_WSL_TWO` | Make this WSL distribution WSL 2 (in PowerShell: `wsl --set-version <name> 2`), then run the command again (docs/guide/windows.md). |
| `EXECUTOR_NOT_SET_UP` | Run `openbots executor setup`. |
| `EXECUTOR_FAILED` | Read the message, then `openbots executor status`. |
| `SIGN_FAILED` | Check the key and ssh-keygen (OpenSSH 8.0 or newer), then run `openbots sign` again. |
| `NOT_A_BOT_FILE` | Pass a Bot the app exported (a .openbots.json file), then run `openbots sign` again. |
| `TAILSCALE_PROBLEM` | Install Tailscale, log in, turn on MagicDNS and HTTPS, then `openbots url check` (docs/guide/remote-access.md). |
| `REMOTE_OFF` | Turn the phone address on with `openbots url`. |
| `LOCAL_ONLY` | Change this on your computer, not from a phone. |
| `NO_SUCH_BOT` | `openbots status --bots` lists your Bots by name. |
| `AMBIGUOUS_BOT` | More than one Bot matches: name it exactly (`openbots status --bots` lists them). |
| `NO_SUCH_CARD` | `openbots status --bots` lists what is waiting; the card may be answered already. |
| `NO_SUCH_ROUTINE` | `openbots routines` lists your Bots' routines with their ids. |
| `AMBIGUOUS_CARD` | Name the card by its id (`openbots status --bots --json` lists them). |
| `NEEDS_USER_APPROVAL` | Ask the owner about this card; only after their yes for it pass `--user-approved` (or answer it in the app). |
| `REDIRECT_NOT_DELIVERED` | A card was declined while you were away but its note didn't reach the Bot: open the Bot's chat and tell it to skip that step. |
| `CHANNEL_NOT_PAIRED` | Pair it in the app (Settings › Channels), then try again. |
| `PRIVATE_WORDS_MISSING` | Put your private terms (names, logins, hosts) in <dev root>/config/private-words.txt, one per line. |
| `PRIVATE_WORDS_FOUND` | Generalise or remove each private term the scan names, then run it again. |
| `PRIVATE_WORDS_BAD_RULE` | Fix the /regex/flags line the scan names in your private-word list. |
| `PRIVATE_SCAN_SKIP_REFUSED` | A release is always scanned: unset OPEN_BOTS_PRIVATE_SCAN and keep your private-word list in place. |
| `PRIVATE_COMMITS_FOUND` | Set your GitHub noreply address with git config user.email, then make the commits the scan names again before you push. |
| `PRIVATE_COMMITS_UNREADABLE` | Look at the commit the scan names with git cat-file commit, and make it again with git commit. |
| `BAD_REQUEST` | The request was malformed: update the app or the script that sent it. |
| `FORBIDDEN` | That isn't allowed with this sign-in. |
| `NOT_FOUND` | It isn't there any more: reload the app, or list it again. |
| `CONFLICT` | Something else is changing it right now: try again in a moment. |
| `CHANGED_ELSEWHERE` | It changed somewhere else: reload, then try again. |
| `TOO_LARGE` | Send less: the message says the limit. |
| `REFUSED` | Read the message: OpenBots doesn't accept that value. |
| `RATE_LIMITED` | Wait a minute, then try again. |
| `UPSTREAM_FAILED` | A service OpenBots needs didn't answer: check the network, then try again. |
| `UNAVAILABLE` | That part of OpenBots isn't running: `openbots status` says why. |
| `TIMEOUT` | It took too long: try again; `openbots logs` says more. |
| `INTERNAL` | Something unexpected broke: run it again with `--verbose` and open an issue with what it prints. |

## Common problems

**OpenBots says it moved a settings file to `….cut-<time>`.**
The file had been cut off: the disk filled up, or the computer stopped, while it was being written.
OpenBots kept the cut copy beside it and started on its defaults, which keep every safety setting.
Bots stop answering until you set them up again in the app (Set up); copy anything else you need
from the cut copy, then delete it.

**`openbots status` says "the server keeps exiting".**
OpenBots tries the server again every few seconds (at most every 30). When another program holds
the server's port, status names it: stop that program, or move OpenBots with
`openbots restart --port N`. Otherwise `openbots logs` shows why it exits; `openbots stop` stops
the tries.

**The installer says "there is no OpenBots release yet".**
OpenBots has no published release so far, so there is nothing to download yet, and the installer
changed nothing. Until the first release, run OpenBots from a clone
([From a checkout](install.md#from-a-checkout)).

**npm says "404 Not Found" for `openbots`.**
OpenBots isn't on the npm registry. Install the desktop app, or run the one-line installer
([Install](../../README.md#install)).

**`node` stops with "GLIBC_2.28 not found" (or 2.27).**
Your Linux is older than the nodejs.org build supports. Run the one-line installer: it sees that
and brings a Node built for older systems, for OpenBots only. To use your own instead, take the
`linux-x64-glibc-217` build of the same Node version from unofficial-builds.nodejs.org
([Get Node](install.md#get-node)).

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

**A message fails with "Your computer's disk is full", or "OpenBots couldn't save this on your computer".**
The disk that holds OpenBots' state folder (`~/.openbots` unless you set `OPEN_BOTS_HOME`) has no
room left, so the message was not saved. Free up some space on that disk, then send it again. If
it says the data looks damaged, don't delete anything in the state folder: read `openbots logs` first.
While the disk is full, OpenBots says so once in `openbots logs` and waits longer between tries
(up to five minutes); once there is room again it picks up by itself, with no restart.

**Setup says Bots' commands "can't run safely from a folder this deep".**
OpenBots' state folder's path is too long for the sandbox's sockets (`openbots setup --verbose`
says by how much, for the `bot-tmp` folder inside it; a link in it counts as the real path). Pick a state folder you own whose full path is 64 characters or less, run
`OPEN_BOTS_HOME=<that folder> openbots setup`, and keep `OPEN_BOTS_HOME` set for every `openbots`
command (put the `export` in your shell's rc file).

**Setup says Bots' commands "can't run safely here yet", the app's first screen (or Settings › Computer › Sandbox and tools › Sandbox) flags the sandbox, or a Bot's reply fails with "The sandbox isn't ready" (`TOOLS_MISSING` under Details): Bot sessions refuse to start.**
On Linux, `bwrap` or `socat` is missing or doesn't work, and OpenBots' own copies couldn't stand
in (they are Linux x64 only). Setup's line names the one command for your distro
(`openbots setup --verbose` adds the reason). Install them (`sudo apt install bubblewrap socat` or
`sudo dnf install bubblewrap socat`), or without root follow
[the sandbox without root](sandbox-without-root.md). `openbots tools status` shows what's
wrong. Then `openbots restart`; Set up notices on its own. On a Mac there is nothing to install:
start OpenBots from a plain Terminal or its service, not from inside another sandbox
([On a Mac](install.md#on-a-mac)). On Ubuntu 23.10 or later, setup's line names one `sudo sh …`
step instead: see the next section.

### Ubuntu: AppArmor blocks the sandbox

**Setup says Bots' commands "can't run safely here yet: this computer's AppArmor blocks their
sandbox", or the app's first screen says the same.** Ubuntu 23.10 and later keep every program
AppArmor has no profile for from setting up a sandbox (`kernel.apparmor_restrict_unprivileged_userns`
is 1). That stops OpenBots' own bubblewrap and Ubuntu's alike, so installing Ubuntu's `bubblewrap`
doesn't help (and the one in Ubuntu 24.04 lacks the fix for
[CVE-2026-87766](https://github.com/containers/bubblewrap/security/advisories/GHSA-pxhw-h44j-8pfx)).

Run the one command setup prints, once. It looks like this (the path is your install's):

```sh
sudo sh ~/.openbots/app/current/src/control/apparmor/apparmor-setup.sh
```

If `OPEN_BOTS_HOME` puts OpenBots' folder somewhere `openbots status` hides part of (another
account's home, or under a folder named `home` or `Users`), the command names it as
`"$OPEN_BOTS_HOME"/app/current/…`: run it from a shell where that variable is set.

Then run `openbots setup` again. OpenBots never runs `sudo` itself. What the step does:

- It copies OpenBots' own pinned `bwrap` and `socat` into `/usr/local/libexec/openbots`, owned by
  root, and checks each copy's sha256 against the one this release pins. A mismatch changes nothing.
- It adds one AppArmor profile, `/etc/apparmor.d/openbots-bwrap`, for that one `bwrap` file. That
  copy may set up the sandbox; every command it then starts for a Bot runs with no special rights
  (no capabilities), as Ubuntu's own rule gives any program.
- It changes no setting: the restriction stays on for every other program. A copy of `bwrap`
  anywhere else, your own folders included, is still refused.

To undo it, add `--remove`: `sudo sh <the same path> --remove`. After an update that changes the
pinned tools, setup asks for the step again, because the copies in `/usr/local/libexec/openbots`
are then another version's and OpenBots stops using them. `openbots tools status` shows which
tools the Bots use. On arm64 there are no pinned tools yet, so setup offers no step there.

**Connect Claude says Claude Code couldn't be downloaded, the download didn't match its checksum, it isn't signed by its publisher, or the publisher offered an older version.**
Nothing was installed, so trying again is safe (`CLAUDE_INSTALL_FAILED`). OpenBots downloads
Claude Code from `downloads.claude.ai` over https, checks the publisher's signature on the release's
manifest, and checks the file against the size and checksum that manifest lists before running it
([what is checked](safety.md#the-claude-code-connect-claude-installs)). "Isn't signed by its
publisher": the release host served a manifest without a valid signature by Claude Code's release
key; try again later, or install Claude Code yourself from code.claude.com. "Couldn't be downloaded": this computer can't
reach that address (a proxy or firewall, or no network), so fix that and press **Try again**.
"Didn't match its checksum": something between you and the publisher changed the file; try again
on another network. "Offered an older version than the one on this computer": the release host named
an older release than the Claude Code OpenBots already installed, and OpenBots never replaces a
newer one with an older one; the one you have keeps working, so try again later.
"Didn't start on this computer": install Claude Code yourself from
code.claude.com. Either way, a Claude Code you install yourself is picked up within a minute, with
no restart.

**The Computer tab says the browser isn't installed, or that it couldn't be downloaded.**
A Bot's own browser is a separate download of about 105 to 132 MB (the Computer tab says its
size), made once per computer. Press
**Install the browser** in the Computer tab on that computer (a phone can only watch), or run
`openbots tools install` there. OpenBots downloads Chrome's browser build for testing from
`storage.googleapis.com` over https, checks its size and SHA-256 against the ones written into
OpenBots before unpacking it, and keeps it in its own folder. If any of that fails, nothing was
installed, so trying again is safe (`BROWSER_INSTALL_FAILED`). "Couldn't be downloaded": this
computer can't reach that address; fix that and press **Try again**. "Didn't match" or "had
something in it that isn't the browser": something between you and that address changed the
file; try again on another network.

**Connect Claude's sign-in fails, stops, or never moves on.**
"That code didn't work": press **Try again**, and copy the whole code the sign-in page shows.
"Signing in stopped" or "took too long": press **Try again** when you're ready (a sign-in waits ten
minutes). If the page can't open in this browser, **Copy link** and open it in a browser on the
same computer, or use **Try another way**: run `claude` in a terminal on that computer and type
`/login`. The screen moves on by itself once Claude answers.

**"Bots login" isn't green, or says Claude Code isn't installed.**
OpenBots looks for `claude` on the `PATH` of the shell you ran `openbots start` from, in the usual
install folders (`~/.local/bin`, Homebrew, `/usr/local/bin`, npm, bun, and the Node version
managers Volta, nvm, fnm, asdf and mise), and last in its
own folder (`~/.openbots/cli/bin`, where **Connect Claude** installs it). Install Claude Code, or
use **Connect Claude** in the app: OpenBots picks it up within a minute, with no restart and no
setup again. A `claude` somewhere else needs its folder on that `PATH`, then `openbots restart`. If
it says your Bots aren't signed in, use **Connect Claude**, or sign in to Claude Code once by
running `claude` and typing `/login`: your Bots use that sign-in. Set up notices on its own.

**`openbots setup` or `openbots start` says "Port 4773 (the server; pid …) is in use by another program".**
Another program holds that port: the message names it, and nothing was started (setup checks
before it downloads anything). This happens only for a port you chose; the usual ports move to
free ones by themselves on a first start. Pick free ones:
`openbots start --port 4873 --web-port 5274 --control-port 4879` (or `OPEN_BOTS_SERVER_PORT`,
`OPEN_BOTS_WEB_PORT` and `OPEN_BOTS_CONTROL_PORT`). OpenBots remembers them. If a program takes a
port while OpenBots starts, `start` stops everything it started and says which port.

**The signed-in link doesn't work.**
It works once, within a minute, in a browser on the same computer. Run `openbots open` for a new
one (`openbots open --print` prints it). The pairing code printed beside it lasts 15 minutes: type
it on the app's Connect page. Or skip the link: a browser that isn't connected shows a
code; type it where OpenBots is already signed in on this computer. From your laptop, use `openbots connect` ([From your laptop](install.md#from-your-laptop)). To use another device, set up [remote access](remote-access.md).

**My phone can't reach OpenBots.**
**Settings › Computer › Remote access** (or `openbots url status`) should say it's on; while it's
off it says what Tailscale still needs. Both devices need Tailscale, logged in as you, with
MagicDNS and HTTPS certificates on in the Tailscale admin console. `openbots url check` re-tests
the address. If `openbots url` says Tailscale needs you as its operator, run
`sudo tailscale set --operator=$USER` once. On an iPhone, open OpenBots from the Home Screen, not
from Safari, for pushes.

**A Bot says your provider doesn't offer its model on this account.**
Your account can't use that model (some Bedrock accounts reject some models). The card offers a
model that worked here; or pick another in the Bot's panel (**Details › Model**).

**"Codex 0.144.3 is too old for Bots".**
Codex Bots need Codex 0.166.0 or newer: an older one refuses the settings OpenBots writes for
them, and every reply would fail. Update Codex (`npm install -g @openai/codex`, or the way you
installed it), then **Re-check** on the **Codex** row in **Settings › Models and usage** (or run
`openbots setup`). Claude Bots are not affected.

**Codex cards only offer Allow once.**
Run `npm run verify:codex-bots-offline` in the checkout (about a minute, no model call). Run it
again after every Codex update.

**A Bot's routines are paused.**
Routines from templates and imports start paused; resume them in the Bot's panel
(**Routines**). If the Bot hit its daily cap on automatic work, its Routines section offers **Raise to N and resume**.

**`openbots: command not found`.**
Add `export PATH="$HOME/.local/bin:$PATH"` to your shell's rc file and open a new shell.

**Something else.**
`openbots status` and `openbots logs` are the place to start. If the installed app misbehaves,
`openbots start --no-service-worker` serves it without its offline copy.
