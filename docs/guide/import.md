# Bring in from Claude Code and Codex

If you already use Claude Code or Codex, OpenBots can bring in what you built there. Open
**Settings › General › Bring in from Claude Code and Codex** (or search for "bring in" in the
command palette) and tap **Look for them**. OpenBot's first run offers the same thing once, under
its card of starter jobs.

OpenBots looks on this computer once, when you tap, and shows you what it found before anything
is made. Nothing in Claude Code or Codex changes.

## What comes over

| You had | It becomes |
| --- | --- |
| Custom agents (`~/.claude/agents/`, Codex `[agents.*]` roles) | A Bot each, with the agent's name, description, colour and instructions. They sit in a sidebar section named after the app. |
| Your instructions (`~/.claude/CLAUDE.md`, `~/.claude/rules/`, Codex `AGENTS.md`) | A note in your first Bot's memory, with a line telling it to follow them. |
| What Claude Code remembered about you (its auto memory about you and your feedback) | A note in your first Bot's memory. Memories about one project stay behind. |
| Skills and saved prompts | Listed only. No Bot runs skills yet, because a skill can let a Bot use tools without asking you. |
| MCP servers | Listed and left off. Nothing is connected or granted. Add the ones you want in Connect apps. |

An agent's tool list, permission mode and hooks don't carry over. A brought-in Bot works at the
same permission level as any new Bot and gets apps only when you give them.

## What it never does

- It never copies a password, key or token. Credentials in the text are removed, and an MCP
  server's settings stay where they are.
- It never reads your sessions, chat history, or sign-in files.
- It never follows a link out of your home folder, and it skips very large files.
- It never writes anything in Claude Code or Codex.

Text from another app may ask a Bot for things it shouldn't do. If OpenBots finds some, it shows
them first and waits for you to tick that you've looked. Hidden text (invisible characters)
always stays out.

## Again, and Undo

Run it again any time: only what is new comes over. Something you changed in Claude Code since
the last time is not duplicated; undo that bring-in to bring in the new version.

**Undo** takes back exactly what a bring-in made: the Bots (unless you changed them since) and the
notes (unless you edited them since), with their lines in your first Bot's memory.

It works on the computer OpenBots runs on, not from a phone.
