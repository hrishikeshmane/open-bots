# Troubleshooting

Start with `openbots status` and `openbots logs`. Still stuck? Open an issue on this repository.

**Set up (or Settings › Advanced › Bots runtime › Sandbox) says "Bash sandbox": Bot sessions refuse to start.**
`bwrap` or `socat` is missing. Install them (`sudo apt install bubblewrap socat` or
`sudo dnf install bubblewrap socat`), or without root follow
[the sandbox without root](sandbox-without-root.md). `openbots tools status` shows what's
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

**The signed-in link doesn't work.**
It works once, for 15 minutes, in a browser on the same computer. Run `openbots open` for a new
one (`openbots open --print` prints it). From your Mac, use `openbots connect` ([From your laptop](install.md#from-your-laptop)). To use another device, set up [remote access](remote-access.md).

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
Routines from templates and imports start paused; resume them in the Bot's panel (under
**More**, **Routines**). If the Bot hit its daily cap on automatic work, its Routines section offers **Raise to N and resume**.

**`openbots: command not found`.**
Add `export PATH="$HOME/.local/bin:$PATH"` to your shell's rc file and open a new shell.

**Something else.**
`openbots status` and `openbots logs` are the place to start. If the installed app misbehaves,
`openbots start --no-service-worker` serves it without its offline copy.
