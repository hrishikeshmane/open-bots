# Codex Bots

A Bot can run on Codex instead of Claude. It runs on its own hardened instance, **Bots (Codex)**
(`codex-bots`), with its own `CODEX_HOME` in `~/.openbots/codex-bots/`. Of your own Codex it uses the sign-in and
nothing else: none of your settings, instructions, skills, MCP servers or sessions.
Bots run only on **Bots (Claude)** (`claude-bots`) or **Bots (Codex)**: the launcher and the web
app refuse any other provider.

## Set it up

1. Install the Codex CLI, version 0.166.0 or newer (an older Codex refuses the settings Codex Bots
   run with, so setup, `openbots status` and the **Codex** row in **Settings › Models and usage**
   say "too old for Bots" and how to update it instead of showing it as ready). OpenBots doesn't
   install it, and needs no restart: within a minute it
   finds `codex` (on your `PATH` or in the usual install folders, such as `~/.local/bin` or
   Homebrew's), writes the instance's config, runs `codex sandbox` once (no model call) and
   registers **Bots (Codex)**. If it doesn't show up, **Set up** on the **Codex** row in
   **Settings › Models and usage** does the same by hand.
2. Nothing to do if your own Codex is signed in on the server's computer: your Bots use that
   sign-in ([how](#the-sign-in)). If it isn't, run `codex login` there in a terminal, and OpenBots
   picks it up within a minute (**Re-check** does it at once). If your `codex` uses Amazon Bedrock,
   there is nothing to sign in to.

   If the `codex` on your `PATH` is a launcher that wraps the real binary, set
   `OPEN_BOTS_CODEX_NATIVE` to the real binary's absolute path before `openbots start` (or in
   [`config/host.env`](install.md#settings-for-this-machine)). OpenBots then
   checks that binary and keeps the instance's config in place after the launcher runs. When an
   update removes the version that path names, OpenBots uses the newest version next to it (or
   the one the launcher runs) and `openbots status` and Settings say so: "Codex: using 0.166.0
   (the configured 0.165.0 is gone)". The new version offers Allow once only until the offline
   checks below pass on it. OpenBots never edits `host.env`: update the path when you can.
3. Optional, and it needs a clone of OpenBots' repository ([From a checkout](install.md#from-a-checkout)):
   in the clone, run the offline checks once (about a minute, no model call), naming your OpenBots folder so the result is recorded there (the checks write into an install only when you
   name it; **Settings › Models and usage**, the Codex row, shows this command with your folder):

   ```sh
   npm run verify:codex-bots-offline -- --stamp-root ~/.openbots
   ```

   Until they've passed on this machine's Codex, Codex cards offer **Allow once** only.
4. Create a Bot and pick **Bots (Codex)** as its provider, or move an existing Bot in its settings
   (its routines move with it).

## The sign-in

Your Bots share the sign-in your own Codex keeps in `~/.codex/auth.json` (or in `$CODEX_HOME`, when
the shell or service that starts OpenBots has it). OpenBots puts a link to that file in the Bots'
folder. It never opens or copies it, and no Bot's command can read it. Codex itself renews the
sign-in now and then, for you and your Bots alike, so there is only ever one.

- **You sign out** (`codex logout`): your Bots are signed out too. A reply already under way may
  finish.
- **You sign in again:** your Bots follow within a minute. With another account, a chat that was
  just in use can say you signed in to another account. Send the message again after a few quiet
  minutes.
- **Your Codex keeps its sign-in in the system keyring** (`cli_auth_credentials_store = "keyring"`,
  or `"auto"` where there is one): there is no file to share. Sign the Bots in on their own, below.
- **Codex itself is installed inside `~/.codex`,** which is where Codex's own `install.sh` puts it: the
  sign-in isn't shared, because OpenBots can't keep Bots out of the whole folder then. Sign the Bots
  in on their own, or install Codex with npm or Homebrew instead. The same goes for a sign-in file
  that is a link to a folder OpenBots doesn't keep Bots out of.

To sign the Bots in on their own, for example with another account, run this while they aren't using yours:

```sh
CODEX_HOME=~/.openbots/codex-bots codex login
```

A sign-in made this way, now or with an earlier OpenBots, is used before yours and is never replaced.
Don't run that command, or `codex logout` with that `CODEX_HOME`, while your Bots share your
sign-in: it signs your own Codex out. To go back to sharing, run
`CODEX_HOME=~/.openbots/codex-bots codex logout` while the Bots have their own.

## What's different from a Claude Bot

The limits, by design ([docs/hld/codex-bots.md](../hld/codex-bots.md)):

- **No apps.** Apps through Executor are for Claude Bots only for now. ChatGPT's own apps and
  plugins are off.
- **A sandbox tool without a known flaw.** On Linux, Codex Bots are stopped while the `bwrap` Codex would
  run is older than 0.12.0 ([what to do](troubleshooting.md#codex-bots-are-stopped)).
- **A read-only shell.** Commands run in Codex's sandbox, which can't write files or reach the
  network. Writes go through file changes (patches), each on a card. A command card whose command
  would write says it will likely fail. A command that asks to leave the sandbox is Deny only.
- **Every command and every file change asks**, whatever the Bot's permission level, `ls` and `cat`
  included. A card OpenBots can't check fully is Deny only: a file change outside the Bot's folder or
  written in a way OpenBots can't read, or a command in a folder that would make Codex use another
  sandbox tool than OpenBots' own. Cards offer
  only **Allow once** until
  the offline checks (step 3) have passed on this machine's Codex. Then **Allow this
  session** appears for the calls that can have it. The **Codex approvals** check (open the Codex row
  in **Settings › Models and usage**) says which, with the command to copy.
- **No saved rules.** "Always allow" isn't offered on Codex cards.
- **No saved routines, helpers or Pages.** Codex has no hooks for OpenBots to check those calls, so
  a Codex Bot proposes a routine card for you to create instead ([Routines](routines.md)).
- **Files:** a Codex Bot reads `inbox/` with commands and writes `out/` with file changes, so it
  writes text files only.
- **The same read denies** as Claude Bots, and only the Bot's own `AGENTS.md` (no host
  instructions, no skills).
- **Isolation:** an approved Codex command can read another Bot's folder.

## Deleting a Codex Bot

Deleting it removes its folder and Codex's session logs of it. Codex's own chat list
(`state_5.sqlite` and `thread_history_1.sqlite` in `~/.openbots/codex-bots/`) keeps its chats'
titles and history, because Codex can't delete one (the server's own database erases a deleted
chat's messages and keeps only its ids and times). The delete dialog lists what stays under
**Kept**, and removing `~/.openbots` removes it.

## The offline checks

`npm run verify:codex-bots-offline` runs the installed Codex binary against local stand-ins for
the model API and the server, with the config the launcher generates, and checks each guarantee
above with a control:

- the read denies;
- no network;
- only the Bot's `AGENTS.md`;
- no ChatGPT apps;
- the escalation gate (a command that asks to leave the sandbox can only be denied);
- the file-change paths.

Run it once after you set up Codex Bots, and again after every Codex update: the cards go back to
**Allow once** until the updated Codex passes (`npm run check` in a checkout tells you when the
installed Codex changed). It builds its scratch host in `~/.openbots/scratch/` (not `/tmp`, where
Codex won't run its sandbox helper) and removes it when it ends; `--keep` keeps it.
