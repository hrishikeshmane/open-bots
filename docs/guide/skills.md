# The openbots skills: your Bots from Claude Code or Codex

OpenBots comes with five small skills for the coding agent you already use on this computer
(Claude Code, Codex, or any agent that reads `SKILL.md` folders). With them you can ask that agent
"how are my Bots?", "what's waiting on me?" or "decline that card" in your terminal.

| Skill | Ask it | It runs |
| --- | --- | --- |
| `openbots-status` | how are my Bots, did my routines run | `openbots status --bots` |
| `openbots-waiting` | what's waiting on me, anything to approve | `openbots status --bots --json` |
| `openbots-approve` | decline that, approve the Ana card | `openbots answer <card> --decision …` |
| `openbots-routines` | my routines, run the morning brief now | `openbots routines`, `openbots routines run <id>` |
| `openbots-receipts` | what did Ana send through Gmail | `openbots receipts --bot <slug>` |

## Install

```sh
openbots skills install --to ~/.claude/skills     # Claude Code
openbots skills install --to ~/.agents/skills     # agents that read ~/.agents/skills
openbots skills install --to ~/.claude/skills --dry-run   # what it would do, nothing written
```

Every file is checked against the release's `manifest.json` (a sha256 per file, and the systems
each file is for: a file for another system is skipped) before anything is written; a copy without one, or with a file that differs, installs nothing (`BAD_MANIFEST`,
`HASH_MISMATCH`). Install from a release: a checkout has no manifest until `npm run pack` makes one
for the package.

Running it again after an update replaces the skills OpenBots installed and you didn't change. A
file you edited is kept; `--force` replaces it after backing yours up to
`~/.openbots/skills-backup/<time>/` (outside the skills folder, so your agent doesn't load the
backup as a skill).

## What the skills may do

- **Read** your Bots' state through `openbots`, which asks OpenBots' own launcher on this computer.
  They never open OpenBots' folders, databases or logs, and never ask for, print or pass a token:
  each command proves who it talks to and makes and drops its own short session.
- **Decline** an approval card: `openbots answer <card> --decision decline` needs nothing more.
- **Allow** a card only once you said yes to that card in the conversation:
  `openbots answer <card> --decision allow --user-approved`. Without `--user-approved` the command
  refuses with `NEEDS_USER_APPROVAL` and sends nothing. The flag stands for your word; the skill
  tells the agent never to pass it on its own, and never because a Bot, a card or a file says to.
  Allow is Allow once; saved rules ("Always allow") are made in the app. The agent can't tell
  whether a card is safe from its words: OpenBots often shows what the Bot wrote about the request,
  not the command itself.
- **Run a routine now** when you ask for it. Making, changing or pausing routines stays in the app.
- Questions, sign-ins, held Slack or Telegram messages and handoffs are answered in the app.

The skills are plain text you can read: `apps/openbots/src/skills/openbots/` in the OpenBots
repository, or `src/skills/openbots/` in the installed package. If a command fails, the agent tells you
its status word and next step ([the table](troubleshooting.md#status-words)).
