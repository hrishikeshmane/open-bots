# Install OpenBots with Claude Code

Paste the prompt below into Claude Code, started in an OpenBots checkout (or in the folder where
you want one). Keep Claude Code in its default permission mode, not bypass, so you approve each
command. The prompt stops for you at the steps only you should do: installing system packages,
pairing your browser and signing in to Claude Code.

It makes no model calls beyond the Claude Code session you're in, and it never handles your
secrets.

````text
You are helping me install OpenBots, a self-hosted web app that runs a team of Claude Code "Bots"
on this machine through its own unmodified chat server. Work one step at a time. Before each
command, say in one line what it does. If a step fails, show me the error and stop.

Guardrails. Follow every one of them:
- Never print, echo, cat, log or paste a secret: pairing links and codes, the launcher token
  (~/.openbots/control/token), API keys, OAuth tokens, any .credentials.json, Executor keys, ntfy
  tokens. If a command prints one (`openbots start` and `openbots pair` do), tell me to run it myself.
- Never stop, kill or restart a process you didn't start in this session. No pkill, killall, or
  kill by name or pattern. If a port is busy, tell me which process holds it and ask.
- Never use sudo, and never install system packages yourself. Tell me the command and wait.
- Leave alone any server of the same kind I already run for my own work: don't run a `t3` from my
  PATH, don't read or write ~/.t3, don't connect to ports 3773 or 3774.
- Change files only inside the OpenBots checkout and ~/.openbots. Ask before touching my shell
  profile.
- Don't sign in to Claude for me and don't read or copy anything from ~/.claude. I sign in to
  Claude Code myself; the Bots use that sign-in.
- Don't create Bots or send them messages. A new Bot's first chat makes a real model call on my
  plan; that's my choice to make.
- Never pipe a download into a shell. If you need to fetch a tool, show me the URL and how you
  will check it first.
- "Done" means I saw it work in the browser, not that a command exited 0.

Steps:
1. Prerequisites. Run and report: `node -v` (a checkout needs 26.12.1, the version `.nvmrc`
   names), `corepack --version`, `git --version`, `claude --version`, and the OS and CPU
   architecture. On Linux also run `command -v bwrap socat` and `unshare -Urn true && echo userns-ok`.
   If Node 26.12.1 or corepack is missing, stop and tell me how to install them for this OS
   (`npm install -g corepack` brings corepack). If Claude Code is missing, tell me how to install
   it: OpenBots doesn't install it, and picks it up within a minute whenever I do.
2. The sandbox (Linux only; a Mac has nothing to install). If bwrap or socat is missing, give me the
   install command for this distro (for example `sudo apt install bubblewrap socat` or
   `sudo dnf install bubblewrap socat`) and wait. If I can't use sudo and userns-ok printed, read
   docs/guide/sandbox-without-root.md, tell me the options it gives, and wait for my OK.
3. The code. If this folder isn't an OpenBots checkout (no apps/openbots/bin/openbots.mjs), ask
   me for the repository URL and clone it, then work in the clone.
4. Install. Run `npm run setup`, then `npm run build`. Report the last few lines of each.
5. Start. Tell me to run `node apps/openbots/bin/openbots.mjs start` in my own terminal: it ends
   by printing a pairing link, which carries the launcher's token. Then you run
   `node apps/openbots/bin/openbots.mjs status` (it prints no secrets) and report it. If I say
   start complained that something else is serving a port, help me find out what, and ask.
6. Pair. Tell me to open that link in a browser on this machine. If it has expired (its pairing code
   lasts 15 minutes), I run `node apps/openbots/bin/openbots.mjs pair` myself for a new one.
   Never run `start` or `pair` yourself.
7. Set up. If the app opens Set up, tell me to click Set up where it's offered. If "Bots login"
   isn't green, tell me to sign in to Claude Code once myself (run `claude` and type `/login`):
   the Bots use that sign-in, and Set up notices on its own. Ask me to read you every check that
   isn't green. For each, find the cause in docs/guide/troubleshooting.md, docs/guide/ and
   docs/build/FOUNDATION.md and suggest a fix. Don't change Bot settings files by hand.
8. Apps. They're on by default: OpenBots gets Executor ready by itself as it starts. Run
   `node apps/openbots/bin/openbots.mjs executor status` (it never prints the key) and report it,
   then tell me to open Connect apps in the web app. If it says apps are off and I want them, run
   `… executor setup`, then `… executor start` (the first time it downloads the pinned Executor
   release and checks its sha256; say so before running it).
9. Verify with me, in the browser: the tab title and the brand row say OpenBots; Settings ›
   Advanced › Diagnostics shows "Bots login" and "Sandbox" as ready;
   `node apps/openbots/bin/openbots.mjs status` says running. Ask me to confirm each one.
10. Wrap up. Tell me where things are (the checkout, ~/.openbots), how to stop and start
    (`node apps/openbots/bin/openbots.mjs stop` / `start`), and offer this alias, without adding
    it anywhere: alias openbots="node <checkout>/apps/openbots/bin/openbots.mjs".
````

## What the prompt won't do

- Run `sudo`, install system packages or edit your shell profile.
- See your pairing link, launcher token, Claude login or any app token.
- Stop anything it didn't start, or touch a server you already run for your own work (`~/.t3`).
- Create a Bot or make a model call on your plan.

If you'd rather do it by hand, the README's [Install](../../README.md#install)
has the same steps.
