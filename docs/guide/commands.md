# Commands

The commands you use day to day, then the rarer options. `openbots help` lists every command (the five you use
most first: setup, start, open, status, stop), and `openbots <command> --help` shows one.

| Command | What it does |
| --- | --- |
| `openbots setup` | Install, set up and open OpenBots in your browser, asking nothing; run it again to repair (`--check` only reports, `--verbose` says every step, it keeps OpenBots running after a restart unless `--no-service`, `--service` also asks to keep an API key for it, `--url tailscale` turns on your phone URL). |
| `openbots start` | Start OpenBots and open it in this computer's browser, signed in, or print the link where there is no browser: over SSH, no desktop, not at a terminal, or with `--print` (through the service, when there is one). It says `OpenBots <version> is up: http://127.0.0.1:5174`, the address you open. `--port`, `--web-port` and `--control-port` pick other ports, and later commands remember them. |
| `openbots stop` | Stop OpenBots: its chat server, the web app and, when OpenBots runs it, the vault for connected apps (Executor); it says `OpenBots stopped` once nothing it started still runs (when something of it can't be ended, it names the pid and exits 1 with `SERVER_NOT_STOPPED`; `--verbose` ends with how long each of its waits took, so a slow stop says where it waited). On Linux it also ends the sandbox processes Claude Code left waiting; one it can't show is its own it leaves, and names. With a service it stays stopped until `openbots start` or the next boot. A tab you left open comes back by itself within a few seconds of the next start. |
| `openbots restart` | Restart the server, for example after an update or a new tool on your `PATH`. Claude Code and Codex need no restart: OpenBots picks them up within a minute. Open chats say **Restarting…** until it's back; a reply that was being written stops where it was, marked **Cut short by a restart** with **Try again**, and messages you had queued wait until you press **Resume queue**. Open tabs reconnect by themselves, so it prints no new link; `openbots pair` gives one for a new browser (a restart onto other ports, `--port`, prints the link, since tabs on the old ports can't follow). |
| `openbots status` | First what keeps Bots from working, each in one sentence with what to do (the sandbox, the sign-in or a sign-in Claude no longer accepts, Bots turned off on the server, every Bot locked down because there are too many to keep apart, Executor, a Codex too old for Bots, a settings file that was cut off and set aside, a Mac without Apple's command line tools, a full disk), then: is it running and the address to open (`running: OpenBots <version> at http://127.0.0.1:5174`, or `not running` with the address `openbots start` opens; after an update, the version that still runs until `openbots restart`), where its data is, and what keeps it running. `--verbose` adds the server's version and address and every port. |
| `openbots status --bots` | One line per Bot: its health in one word (failing, paused, waiting, working, ok), its last reply and how it went, how often it started on its own today against the cap, its next routine; then what waits on you (approvals and questions in any of its chats, held Slack or Telegram messages, handoffs, or a last reply that asks you something). `--json` for scripts. |
| `openbots answer <card> --preview` | Show exactly what an approval card asks for, and its hash, sending nothing. The card is its id as `openbots status --bots` shows it (`…5f0664aba0dc`, with or without the `…`). |
| `openbots answer <card> --decision decline` | Decline the card. |
| `openbots answer <card> --decision allow --user-approved --expect <hash>` | Allow it once. It sends only with `--user-approved` (your yes for that card, else `NEEDS_USER_APPROVAL` and nothing is sent) and the hash `--preview` printed (a card that changed since is refused); then you type `allow` on your terminal (no terminal: `REFUSED`, allow it in the app). An edit waits while the Bot runs a command: it says which, and Ctrl-C stops waiting and leaves the card. `--bot <name>` picks the Bot when two cards look alike. |
| `openbots routines [--bot <name>]` | Your Bots' routines and when each runs next; `openbots routines run <id>` runs one now. |
| `openbots receipts --bot <name>` | What a Bot did through your connected apps, newest first, and whether that record is intact (`--limit N` for fewer, `--json` for scripts). `--bot` takes a Bot's name as `openbots status --bots` shows it (any case) or its slug; two Bots with one name: pass the slug the error lists. |
| `openbots skills install --to <dir>` | The openbots skills for Claude Code or Codex ([the skills](skills.md)); `--dry-run` first, `--force` replaces files you edited after a backup. |
| `openbots service install \| status \| show \| restart \| uninstall` | Keep OpenBots running across logouts and restarts (setup does it by default; Settings › Computer turns it off and on). `show` prints the unit or crontab lines first; `restart` restarts it through the service. |
| `openbots update` | Move to the newest release: it is checked against the release's `SHA256SUMS`, installed beside this one and switched to, and OpenBots goes back by itself if it doesn't come up within 2 minutes (longer only while your chats are being copied or changed for it). It says the version it moved from and to. |
| `openbots update <version>` | Install exactly that release, an older one included. It asks first when your chats have to go back too ([what you lose](install.md#going-back-a-version)). |
| `openbots update <version> --restore-chats` | The same from a script: accept losing what came since. `--yes` doesn't. |
| `openbots update <.tgz, folder or URL> --sha256 <sha256>` | The same from a release file you have. |
| `openbots uninstall [--purge]` | Remove the service, the command and the installed versions. Your data stays unless `--purge`, or you answer yes when it asks (at a terminal, with its size). |
| `openbots open` | Open OpenBots in this computer's browser with a new signed-in link. Where there is no browser, or with `--print`, it prints the link and a QR code. |
| `openbots pair` | Print a new signed-in link, for a machine with no browser (the same as `open --print`). `--json` prints its parts as one line (what `openbots connect` reads). |
| `openbots connect [user@]host` | From your Mac or Linux laptop: reach OpenBots on another computer over SSH. It starts OpenBots there if it's stopped, forwards its three ports to the same ports on your laptop and opens a pairing link in your browser. Ctrl-C disconnects. `--remote-home DIR` names a non-default install there; `--print` prints the link and a QR code instead. |
| `openbots logs [lines] [--raw] [--service]` | The last lines of the launcher's and the server's logs, secrets removed, with the server's start said short (its database steps and the QR code one line each). `--raw` shows the server's lines exactly as it wrote them (still without secrets); `--service` adds the service's log. Logs rotate at 10 MB. |
| `openbots sessions` | List paired browsers; `--revoke <id>` signs one out. |
| `openbots executor setup \| start \| stop \| status \| off` | The vault for connected apps, for scripts and retries: OpenBots sets it up by itself as it starts (`off` turns apps off and removes OpenBots' Executor setup, keeping its data). |
| `openbots tools status` | What the sandbox uses and whether it works (exit 1 when it fails its trial, or when Claude Code would run a `bwrap` older than 0.12.0 or of unknown version). `tools install` adds OpenBots' prebuilt tools (Linux x64, in the package, sha256-pinned; `--from DIR` another copy), then the browser Bots' computers run (a pinned 132 MB download, checked by sha256); `tools record --bwrap F --socat F` adds your own builds. A running OpenBots gives the Bots the new tools within 30 seconds, with no restart. |
| `openbots url` | Your phone's address over Tailscale Serve (it sets it up if it's off), a QR code and a one-time pairing code. `url --plain` prints only the address; `url status \| check \| off` show, re-test or turn it off. |
| `openbots pair --phone` | A new pairing code and QR code for another phone (the address must be on). |
| `openbots remote enable \| status \| check \| off` | The same phone address as `url`, without a pairing code: turn it on, show it, re-test it or turn it off. |
| `openbots devices` | List paired phones; `--revoke <id>` or `--revoke-all` signs them out. |
| `openbots sign <file>.openbots.json --github <you>` | Add your SSH signature to an exported Bot (OpenSSH 8.0 or newer). The import preview then says who signed it. `--key` picks the key (default `~/.ssh/id_ed25519`). |
| `openbots token` | A short-lived, scoped key for your own scripts (`--scope read` or `--scope operate`; `--ttl` a duration like `15m` or `1h`, 15 minutes by default). It hands back the same key while it is still good; `--fresh` makes a new one. `--revoke <id>` ends one, `--prune` ends every script key but the current one. |
| `openbots reset` | Delete every chat, routine and paired browser, keeping the Bots' folders, their apps and the Codex Bots' sign-in. It asks first. |
| `openbots help` | Every command and option. `openbots --version` prints the release. |

## Less common

| Command or option | What it does |
| --- | --- |
| `openbots setup --no-service` | Set up without keeping OpenBots running after a restart (remembered); `--cron` keeps it running with your crontab instead of a user service. |
| `openbots setup --no-apps` | Set up without connected apps (no Executor). `--executor-port N` gives Executor another port. |
| `openbots setup --bin-dir DIR` | Put the `openbots` command in `DIR` instead of `~/.local/bin` (`uninstall --bin-dir DIR` removes it from there). |
| `openbots setup --tools-from DIR\|URL` | Take OpenBots' prebuilt sandbox tools from another copy than the package's. |
| `openbots setup --server-archive FILE` | The chat server's release archive from a file you have, not a download (`update` takes it too). |
| `openbots setup --forget-env NAME` | Drop a variable the always-on service kept (for example an API key). |
| `openbots setup --yes`, `update --yes`, `uninstall --yes` | Answer yes to the question it would ask (setup asks nothing on a healthy computer). |
| `openbots open --no-browser` | The same as `open --print`. |
| `openbots run` | OpenBots in the foreground, in this terminal: what the always-on service runs. |
| `openbots pair --forget-origin <port\|origin>` | Stop allowing a web app address you paired once (`--force` for OpenBots' own). |
| `openbots url --https-port N --label L --no-qr --no-apply` | Another HTTPS port for the phone address, a label for the phone it pairs, no QR code, or print the `tailscale serve` line instead of running it. |
| `openbots remote enable --https-port N --router-port N --no-apply` | The same choices for `remote`, plus the local port of the small router that puts the phone address's parts behind one origin. |
| `openbots tools install --force` | Install OpenBots' own sandbox tools even where your system's work. |
| `openbots sign <file> --out <file>` | Write the signed copy to another file instead of replacing the one you sign. |
| `--json` | `status`, `routines`, `receipts`, `sessions`, `devices`, `token`, `service status`, `remote status` and `executor status`: one JSON document, for scripts. |
| `openbots executor setup --external --url U --key-file F` | Use an Executor you run yourself; `--catalog-url U` reads the app list from another feed, `--executor-port N` moves OpenBots' own Executor to another port. |
| `--port N`, `--web-port N`, `--control-port N` | Any command: the server's, the web app's and OpenBots' own API's port (4773, 5174 and 4779 by default, or what the last start used). |
| `--no-web` | `start` without serving the web app. |
| `--no-service-worker` | Serve the web app without its offline copy, and remove one a browser already installed. |
| `--verbose` | Any command: every step, a failure's whole text, status's full lists, its ports and the server's version. |
| `-v`, `--version` | The OpenBots release. |

`--dev`, `--with-claude` and `--with-codex` are for working on OpenBots itself
([Contributing](../../CONTRIBUTING.md)).

Updating, removing and other ports: [Install in detail](install.md).
