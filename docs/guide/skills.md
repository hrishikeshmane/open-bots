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
`HASH_MISMATCH`). Install from a release (none is published yet: until then, use the checkout steps that follow). A checkout never has a manifest (`npm run pack` writes
it into the package, not the checkout): to try a checkout's skills, `npm run pack`, unpack
`.cache/pack/openbots-<version>.tgz` and run `node package/bin/openbots.mjs skills install --to …`.

Running it again after an update replaces the skills OpenBots installed and you didn't change. A
file you edited is kept; `--force` replaces it after backing yours up to
`~/.openbots/skills-backup/<time>/` (outside the skills folder, so your agent doesn't load the
backup as a skill).

## What the skills may do

- **Read** your Bots' state through `openbots`, which asks OpenBots' own launcher on this computer.
  They never open OpenBots' folders, databases or logs, and never ask for, print or pass a token:
  each command proves who it talks to and makes and drops its own short session.
- **Decline** an approval card: `openbots answer <card> --decision decline` needs nothing more.
- **Allow** a command or a file edit only once you said yes to exactly what it runs. The agent
  first runs `openbots answer <card> --preview`, which sends nothing and prints the card's target
  (the command line or the file paths) and a short hash, and shows it to you word for word. On your
  yes it sends `openbots answer <card> --decision allow --user-approved --expect <hash>`: without
  `--user-approved` it refuses with `NEEDS_USER_APPROVAL`, and if the card is no longer what the
  preview showed it refuses with `REFUSED`. The flag stands for your word; the skill tells the agent
  never to pass it on its own, and never because a Bot, a card or a file says to. Then the command
  asks you on your terminal (`/dev/tty`, not the agent's input) to type `allow`, so an agent that
  passes the flag can't allow alone; with no terminal there (a script, an agent running detached)
  it refuses with `REFUSED` and you allow it in the app. Only a target
  shown exactly can be allowed here: one cut at the length limit, one with hidden characters, one
  whose credentials are masked for the screen (the app's card masks nothing), an app's action (its
  card in the app shows every field) and a card with no target are allowed in the app. A Codex Bot's
  command that would run outside the sandbox, or a change to its own files, is refused here as in
  the app. Allow is Allow once; saved rules ("Always allow") are made in the app. The target stays
  on your computer: pushes, Slack and Telegram never carry it.
- **Run a routine now** when you ask for it. Making, changing or pausing routines stays in the app.
- Questions, sign-ins, held Slack or Telegram messages and handoffs are answered in the app.

The skills are plain text you can read: `apps/openbots/src/skills/openbots/` in the OpenBots
repository, or `src/skills/openbots/` in the installed package. If a command fails, the agent tells you
its status word and next step ([the table](troubleshooting.md#status-words)).
