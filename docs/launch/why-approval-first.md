# Why approval-first

> **2026-11-09:** This is the launch page of 2026-10-14, kept as history. The owner's direction of
> 2026-11-08 ([v07-plan.md](../build/v07-plan.md)) dropped approval-first as the pitch. Each Bot
> now has a permission level, and the default asks only before sends, deletes, persona edits and
> commands outside the Bot's folder. "Always allow" saves exact rules, and Claude Bots save their
> own routines, start helpers and show Pages. What asks today: [Safety](../guide/safety.md).

A Bot that works on your accounts should wait for you before anything that changes something,
and that wait has to be enforced outside the model. This page says why, what OpenBots does about
it, what it costs you, and what it doesn't cover.

## What goes wrong otherwise

- **A Bot reads untrusted text all day.** Emails, web pages, shared files and other Bots' output
  can all carry instructions. A persona that says "never send without asking" is a request to the
  model, and injected text can argue with it. A permission rule in Claude Code is not part of the
  conversation, so nothing in the conversation can change it.
- **Shared connections leak across tasks.** In October 2026 a Grok Bot "CFO" posted a CEO's bank
  balances into a company Slack channel that shared a name with his personal agent group. His
  words: the agents "are actually all using the same connections, even if they feel like different
  agents" (Business Insider, 2026-10-09, via
  [Hacker News](https://news.ycombinator.com/item?id=50033517)). Grok then added a permission step
  before agents move information to other channels.
- **Defaults drift toward full access.** Approval prompts slow people down, so agent apps tend to
  turn them off by default. See [the comparison](comparison.md) for where the field stood on
  2026-10-14.

## What approval-first means in OpenBots

- **The CLI enforces it.** Bots run on their own Claude Code config dir. Its `settings.json`
  disables bypass and auto mode and puts anything that writes, sends or deletes on ask: shell
  commands, file edits and app tools. Read-only commands (`ls`, `cat`, `uname`) run inside the
  sandbox without a card, as do reads in the Bot's own folder and read-only app tools; the work log
  shows every command. The persona can't change any of this, and the Bot can't edit the file.
  (Claude Code classes those commands as read-only itself. Carding them too would bury the cards
  that matter, and an ask rule beats the session allow rule that "Allow this session" adds, so that
  button would stop working.) Codex Bots ask for every command and every file change.
- **A Bot can't approve itself.** The chat server has a tool that answers pending approval cards. Bots are
  denied it, along with the tools that message, launch or schedule other chats. An approval the
  agent can grant itself is not an approval.
- **No standing yes for apps.** OpenBots never sends "Always allow". "Allow for this session" is
  offered only for calls that say concretely what they run (a shell command line, a file change,
  a named built-in); every app call that asks is Allow once or Deny.
- **Drafts you can read.** An outbound app call is a draft card that shows the resolved
  destination and audience. A new, outside, public or look-alike destination needs a tap on it.
  When the card can't account for every destination in the request, Send stays off until you open
  the full request.
- **The sandbox keeps a yes small.** Bash runs in Claude Code's sandbox, so approving
  `grep -r invoice notes/` approves that command inside the sandbox (the launcher's deny lists
  for files, and no reaching the server, Executor or the launcher on loopback), not "run anything as me". Without the sandbox, one approved command could reach every connected
  app, so OpenBots refuses grants that write, send or delete until the sandbox is back, unless you
  opt in with a separate confirmation.
- **Scheduled runs wait too.** A routine's acting call waits on a card like any other. With push
  set up, your phone hears that a Bot needs you.

## What it costs, and how OpenBots keeps it livable

Approval-first means more taps. OpenBots spends its design effort on making each tap cheap and
rare:

- Reading its own folder, read-only shell commands and read-only app calls never ask, so a Bot
  that only reads interrupts you only for web requests.
- Access is per Bot and per class, so a Bot only has the verbs you gave it.
- One draft card replaces a back-and-forth: the email, its recipients and Send are in one place.
- Push sends "needs you" to your phone, so a waiting Bot doesn't wait all night.
- Routines that find nothing reply `NO_REPLY` and stay quiet.

A routine that needs to send something stalls until you answer. In v1 that's on purpose: an
unattended run drafts, it doesn't send.

## What it doesn't do

- **It isn't a wall between Bots.** All Bots run as your Unix user on your machine. The sandbox and
  the deny rules narrow what their tools touch; they aren't a VM or a container per Bot.
- **It doesn't make a yes safe.** If you approve a bad action, it runs. Cards say plainly what will
  happen so that reading them is fast, but you still have to read them.
- **It doesn't stop reads.** A Bot with Gmail read access reads your mail, and what it reads goes
  into its context and its model requests.
- **Some rules are patterns.** The shell denies for the launcher's own commands match by prefix, and
  a creative command line can get past a prefix. The read denies on the token files behind them
  are the backstop.
- **The audit log is a record, not proof.** Each app call is logged (inputs only as a hash), an
  acting call before it's sent, and the log is hash-chained. Anyone with your Unix account can
  still rewrite it.

## Why not an automatic reviewer

An approver model reads the same untrusted text as the Bot, so it can be argued with the same way.
Claude Code's auto mode is disabled for Bots for that reason. What could make approval-first
lighter later, without a model deciding: class-level "always allow" for reads, exact saved-command
grants, and a daily allowance for outbound messages with a check at send time.
