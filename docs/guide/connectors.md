# Connected apps

Bots can use your apps (Gmail, Google Calendar, Slack, Google Drive and others) through
[Executor](https://executor.sh/) (MIT), a vault that runs on your computer. Apps are for Claude
Bots; Codex Bots don't get them yet.

Status: connectors are tested end to end against Executor with a stand-in app. A live account
(a real Gmail or Slack) hasn't been through the full loop in our QA yet.

## How it works

- **Executor holds the tokens.** It keeps OAuth tokens and API keys in its own vault on your
  machine. You connect an account on Executor's sign-in page; OpenBots never sees the password or
  the token, and neither does the Bot.
- **Each Bot gets a grant.** A grant is a list of apps (and which account), each with access
  classes: **Read**, **Change**, **Send** and **Delete**. Read is always on for a granted app.
  Change, Send and Delete are opt-in. **Move money** is off. Templates suggest apps; you grant
  them.
- **One adapter per Bot.** Each Bot reaches Executor through its own small adapter
  (`connectors-mcp`), which exposes only that Bot's granted tools. Revoking an app is one click,
  and the Bot's running session refuses its next call.
- **Reads run, everything else asks.** A read-only app tool runs without a card. Anything that
  writes, sends or deletes shows a card first. An email or a post shows as a draft card with where
  it goes: **Send**, **Edit** (tell the Bot what to change), or **Discard** in its **⋯** menu.
- **Every app call is logged.** The Bot's activity log records each call without its inputs (only
  a hash). See [Safety](safety.md#every-app-call-is-logged).

## Set up Executor

```sh
openbots executor setup   # creates its keys and config (managed by OpenBots)
openbots executor start   # runs Executor next to the server, on 127.0.0.1:4312
openbots executor status  # is it running (it never prints the key)
```

The first start fetches the pinned Executor package with npx. From then on `openbots start` and
`openbots stop` include it. `openbots executor stop` stops it. `openbots executor off` stops it
and removes OpenBots' Executor config (its data and keys stay in place); Bots keep their grants,
but their adapters can't reach it.

Already run your own Executor (for example as its own Unix user)? Point OpenBots at it instead:

```sh
openbots executor setup --external --url http://127.0.0.1:4312 --key-file /path/to/key
```

Then open **Connect apps** in the sidebar to sign in to each app.

## Give a Bot an app

Two ways:

- **From the Bot's settings:** open the Bot's **Apps** (from its details pane, or right after you
  create it from a template). Pick an app and an account, choose the classes, and **Save**.
- **From the chat:** ask for something the Bot can't reach yet ("Check my Gmail"). The Bot answers
  with a card that names the app, its reason in its own words, and what it says it needs. **Give
  <Bot> Gmail…** opens the grant editor for that app, in place. It starts at read only, whatever
  the Bot asked for; you turn on more. Not signed in yet? **Sign in with <provider>** is in the
  same dialog. After **Give Gmail**, the Bot's sessions restart so its next reply has the app, and
  **Continue** tells the Bot to carry on.

If an app's sign-in expires, the failed call shows a card under it, "<App> needs signing in
again", with **Reconnect**.

<p>
  <img src="../showcase/connect-01b-app-request-card-1440-light.png" width="560" alt="A Bot asks for Gmail in the chat: its reason in its own words, what it asks to do, and a Give Scout Gmail button">
  <img src="../showcase/connect-02b-grant-dialog-1440-light.png" width="420" alt="The Give Scout Gmail dialog: Read always on; Change, Send and Delete off and needing the sandbox; Move money off; Sign in with Gmail">
</p>

## Limits that keep you in charge

- **A Bot can never grant itself anything.** The card is text; only you, in the grant editor, change a grant.
- **Acting needs the sandbox.** Without the sandbox, approving any shell command can give the Bot
  full access to every connected app. So grants that write, send or delete are refused (or paused)
  until the sandbox is back, unless you opt in with a separate confirmation.
- **Imported Bots keep their ceiling.** An app or class the imported file didn't ask for can't be
  turned on for it.
- **Drafts show where they go.** A draft card shows the resolved destination and audience. A
  destination that's new to this Bot, outside your domain, public or a look-alike needs a tap on
  it, and anything the card can't account for makes **View full request** mandatory before
  **Send**.
- **Always allow, for internal email only.** A clean draft card can offer **Always allow** when it
  sends one email to your own address or an address in your account's own domain, and you've
  sent there from a card before. Channels, direct messages and everything else always ask. The
  rule covers that tool and that address, never the message body, allows at most 20 sends a day,
  and pushes you each time it's used in a routine. It's listed in **Settings › Rules**, where you
  can revoke it.

## Remove access

- **One app from one Bot:** the Bot's **Apps** › **Remove**.
- **All of a Bot's apps:** the Bot's **Apps** › **Remove all apps**.
- **An account:** **Connect apps** › **Disconnect**. Also revoke OpenBots' access at the service
  itself: Executor's tokens live in `~/.openbots/executor/`, and deleting them doesn't revoke them.
