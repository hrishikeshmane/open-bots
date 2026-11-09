# How OpenBots uses your Claude subscription

Anthropic's pages are quoted as of 2026-10-14. Anthropic changed these rules several times in
2026, so check the linked pages for the current text. This page says what OpenBots does; it isn't
legal advice.

## The contract

1. **Official binaries, unmodified.** Bots run the `claude` CLI you installed. OpenBots' chat
   server (the open-source server credited in the README), pinned and unmodified, starts it through
   the Claude Agent SDK, one session per Bot chat. OpenBots ships no
   model client of its own and patches neither program.
2. **Your own login, made by you.** The Bots sign in with your own Claude Code login, the one your
   own Claude Code sessions use: you sign in to Claude Code once yourself (`claude`, then
   `/login`). They keep a config dir of their own (`~/.openbots/claude-bots`: settings, rules, chat
   history), and the launcher tells Claude Code where your login lives
   (`CLAUDE_SECURESTORAGE_CONFIG_DIR`: your `$CLAUDE_CONFIG_DIR`, else `~/.claude`; on a Mac,
   Claude Code keeps that login in your login keychain). An API key or a Bedrock
   environment works instead. OpenBots never runs the login for you, and never asks for, copies,
   stores or forwards a Claude credential. On a Mac the server's own `HOME` links
   `Library/Keychains` to yours so Claude Code finds that login. The launcher checks only whether a
   credentials file exists; it doesn't open it. Bots' tools and sandboxed shell are denied reads of
   the credential files (`~/.openbots/claude-bots/.credentials.json`, `~/.claude/.credentials.json`
   and the one in your `$CLAUDE_CONFIG_DIR`) and of `~/.claude`.
3. **No token tricks.** OpenBots doesn't read OAuth tokens, call undocumented endpoints, send
   keep-warm pings, pool or rotate accounts, or put a proxy between Claude Code and Anthropic. It
   doesn't set `ANTHROPIC_BASE_URL` or any other routing variable; it passes through the ones you
   set yourself (for Bedrock, for example).
4. **One owner per install.** One person's login serves that person's Bots, on that person's
   machine. OpenBots has no accounts, no shared logins and no hosted mode. A shared Bot travels as
   an `.openbots.json` file, and whoever imports it runs it on their own login.
5. **A brake on automatic use.** Plan limits assume one person's ordinary use, so routines are
   capped: 48 automatic runs per Bot per day by default, at least 15 minutes apart in the routine
   form. A plan-limit hit shows as a limit (never as the Bot's answer), and Home warns at 80% of
   the plan window. If you want unattended work billed by usage instead, give the Bots' instance an
   API key.

## What Anthropic's pages say

From [Claude Code: legal and compliance](https://code.claude.com/docs/en/legal-and-compliance):

- **Not allowed:** "Anthropic does not permit third-party developers to offer Claude.ai login into
  their own applications, or to route requests through Free, Pro, or Max plan credentials on
  behalf of their users." Developers "may not collect, store, or intermediate Claude.ai
  credentials or session tokens."
- **Allowed:** the policy does not "prevent an end user from signing in to the unmodified Claude
  Code binary with their own Claude subscription, including where a platform hosts Claude Code."
- **Usage:** Pro and Max limits "assume ordinary, individual usage of Claude Code and the Agent
  SDK."
- **Enforcement** may happen "without prior notice."
- Hosted platforms need Anthropic's Commercial Terms, an unmodified binary and per-user
  authentication with no resale (our summary of the page). OpenBots isn't a hosted platform.

From [Use the Claude Agent SDK with your Claude plan](https://support.claude.com/en/articles/15036540)
(updated 2026-10-07): "Claude Max and Team plans now include monthly API credits, which cover the
Claude Agent SDK, `claude -p`, the Claude API, and Claude Managed Agents. You can still use the
Claude Agent SDK, `claude -p`, and third-party apps with your subscription limits."

From [support article 17154008](https://support.claude.com/en/articles/17154008): signed-in
`claude -p` and Agent SDK runs "still draw from your plan's usage limits and don't use your API
credits." So the Max API credits help Bots only if the Bots' instance uses an API key.

In April 2026 Anthropic told subscribers that subscription limits no longer cover third-party
harnesses. Asked whether "personal local tools that use or wrap… Claude Code headless and Agent
SDK" were still OK, Boris Cherny of the Claude Code team
[answered](https://x.com/bcherny/status/2040207998807908432) "Yep." That is a post, not policy
text.

## How we read it

OpenBots is one person signing in to the unmodified Claude Code binary with their own subscription,
on their own machine, through the Agent SDK. We read the pages above as allowing that today.
OpenBots doesn't offer a Claude.ai login, doesn't route anyone else's requests and doesn't touch credentials.

Two things are on you:

- **"Ordinary, individual usage."** Ten Bots with hourly routines is more than one person typing.
  The cap on automatic work exists for this; keep it, or move heavy unattended work to an API key.
- **The rules can change without notice.** If Anthropic says personal tools on the Agent SDK need
  an API key, the Bots' instance takes one, and no Bot has to change.

## One caveat: what the chat server reads

When it checks a Claude instance's status, the stock chat server reads the OAuth access token Claude Code
keeps in that instance's config dir (`.credentials.json`) and asks Anthropic's usage endpoint for
the login's banked resets, the request the CLI makes for the same feature. It doesn't do this on
macOS, where the token is in the Keychain. Source:
[`apps/server/src/provider/claudeResetCredits.ts`](https://github.com/pingdotgg/t3code/blob/7b6d90757415f7897bac1a39e42cfb1331c97ee5/apps/server/src/provider/claudeResetCredits.ts)
at the pinned commit (in this repo: `vendor/t3code/apps/server/src/provider/claudeResetCredits.ts`).

OpenBots runs the server unmodified, so this happens for the Bots' login too. OpenBots doesn't extend it
and doesn't use that token anywhere else.

## Check it yourself

- **The binary.** The launcher builds the Bots' `PATH` and hands it to the server at Set up; the first
  `claude` on it is the CLI your Bots run:

  ```sh
  BOTS_PATH=$(curl -s -H "Authorization: Bearer $(cat ~/.openbots/control/token)" \
    http://127.0.0.1:4779/v1/bots-provider | jq -r '.providerEnvironment[0].value')
  PATH="$BOTS_PATH" command -v claude && PATH="$BOTS_PATH" claude --version
  ```
- **The pinned server.** `t3-pin.json` names the server's nightly; `npm run lockstep` checks that the
  installed `t3` matches it.
- **The rules.** `~/.openbots/claude-bots/settings.json`: bypass and auto mode disabled, the read
  denies on credentials, the MCP allowlist.
- **No credential reads.** `apps/openbots/src/control/botsSettings.mjs` reports
  `credentialsFile` from an existence check, and `apps/openbots/src/control/config.mjs` lists the
  credential files only so the Bots' settings can deny reading them.
- **No telemetry.** The launcher starts the server and Executor with telemetry off, and OpenBots sends none.
  Claude Code's own telemetry follows your Claude Code settings.

## Codex

Codex Bots run on their own hardened instance (`codex-bots`: their own `CODEX_HOME`, inherited
ChatGPT apps and plugins off, no connectors; [docs/hld/codex-bots.md](../hld/codex-bots.md)). The
same five promises apply to them, on OpenAI's terms for open-source local apps: the unmodified
`codex` binary, on a login the user makes in that `CODEX_HOME` (or the host's own Bedrock setup),
never copied.
