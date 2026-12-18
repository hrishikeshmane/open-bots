# Connected apps

Bots can use your apps (Gmail, Google Calendar, Slack, Google Drive and others) through
[Executor](https://executor.sh/) (MIT), a vault that runs on your computer. Apps are for Claude
Bots; Codex Bots can't use apps yet.

In one line: a Bot uses only the apps and classes you give it, and its permission level decides
what asks. By default reads and changes run, sends and deletes ask you first, and Move money is
off.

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
- **The Bot's level decides what asks.** A read-only app tool runs without a card at every level.
  At the default level, **Asks for important things**, a change (a note, a draft, an event) runs
  too, and a send or a delete shows a card first. **Asks every time** asks for every change, and
  **Acts without asking** runs sends and deletes too ([the levels](chat.md#approvals)). An email or
  a post that asks shows as a draft card with where it goes: **Send**, **Edit** (tell the Bot what
  to change), or **Discard** in its **⋯** menu.
- **Every app call is logged.** The Bot's activity log records each call without its inputs (only
  a hash). See [Safety](safety.md#every-app-call-is-logged).

## Connect an app

Everything happens in the web app. No terminal, no commands.

1. **Open Connect apps**: the **Connect apps** pill beside your face at the bottom of the sidebar (or **Connect apps**
   in the menu your face opens).
   It's a catalog of about 1,800 apps, each with its own icon. Search, pick a category (Email &
   chat, Calendar, Docs & files, Work, Code, More), or start with **Recommended**.
2. **Press Connect.** Apps are on by default: OpenBots gets them ready by itself as it starts.
   While it does, one quiet line says how far it is ("Getting apps ready… 40%"), and so does the
   app you pressed Connect on. Until then only Notion, Linear and Atlassian are listed: a search
   for another app says "Apps are getting ready" (and gets them ready, if nothing has yet), and
   its results show up when they are. It downloads the
   pinned Executor release, checked by sha256; a download that doesn't match installs nothing.
   If you turned apps off, the line says "Apps are off." with **Turn on**.
3. **Sign in.** A small window opens at the service. Sign in and allow; it comes back to OpenBots,
   says "Connected" and closes. OpenBots never sees your password.
   - **Google and Microsoft apps** need a sign-in key you make once ([below](#google)). Connect
     opens a card that walks you through it.
   - **Apps that use an API key** (Resend, Stripe…) show a form. OpenBots checks the key with the
     service first. If the check can't run, you can **Connect anyway**.
4. **Give a Bot the app** ([below](#give-a-bot-an-app)).

Tap an app's card to see its detail: what it can do (reads, changes, sends and deletes), which
Bots have it (**Give to a Bot**), and its accounts. Each account's **⋯** has
**Sign in again**, **Rename** and **Disconnect**. **Add another account** adds a second one.

### Add your own API

A company API or a small service that isn't in the catalog can still become an app. Paste its
address into the search box and press **Add your own API** (with the whole catalog listed, it's
also the last item of **More**). The form takes three things:

- **Address**: the API's OpenAPI spec (`https://api.example.com/openapi.json`) or an MCP server
  (`https://example.com/mcp`). OpenBots picks **OpenAPI** or **MCP** from the address; press the
  other one if it guessed wrong. GraphQL isn't there yet.
- **Name**: how the app shows in OpenBots.
- **API key or token**, if the service needs one. Leave it empty for a public API, or for an MCP
  server that signs in with a browser (it then shows **Connect**, as a catalog app does).

**Add API** checks everything before anything is saved, then shows the tools it found and what
each one does (reads, changes, sends, deletes) and where your key goes (for example "Your key goes
in the X-API-Key header."). **Done** opens the app's detail, where you give it to Bots and turn
single tools off, as for any app.

The key goes straight into the apps vault on this computer. OpenBots doesn't keep it or show it
again, and your Bots never see it: they reach the API only through the app's tools. An MCP
server's token is checked with the server first; an OpenAPI key is first checked when a Bot uses
it.

What it takes:

- An OpenAPI 3 spec in JSON (not YAML, not Swagger 2) at an `https://` address that answers
  without a redirect or a key, at most 4 MiB. The API's own address comes from the spec's
  `servers`. A key goes where the spec's security scheme says (a header, the query, or a bearer
  token); a spec that names none gets it as `Authorization: Bearer <key>`.
- Addresses on the public internet only. An address on this computer or a private network
  (`127.0.0.1`, `192.168.x.x`, `10.x.x.x`…) is refused, unless whoever runs OpenBots starts it with
  `OPEN_BOTS_APPS_ALLOW_LOCAL=1` (for an API you're developing). With it, `http://` works for those
  addresses too. OpenBots' own ports are refused either way.
- An MCP server without a key keeps the older rule: `https://`, or `http://` for a server on this
  computer.

**Remove** on the app's detail removes the app and its saved keys from the vault.

Adding or connecting an app gives it to no Bot.

**An older Linux.** Apps need glibc 2.35. On an older one (Amazon Linux 2 has 2.26) they run with
OpenBots' own system libraries, the ones the chat server already uses: nothing to install
([Older Linux](install.md#older-linux-glibc-older-than-228)). Only a computer that can't do that
(musl, such as Alpine) gets "Apps need another computer"; running apps on another computer is
coming soon.

Errors are one plain line. The details (the runtime's address, version, log) are in
**Settings › Advanced › Apps runtime**. Your sign-in keys are in **Settings › Advanced › Sign-in keys**.

### Google

Gmail, Google Calendar, Drive, Docs and Sheets share one Google sign-in key (an OAuth client).
You make it once per computer. The card in Connect apps has three steps:

1. **Make a sign-in key in Google Cloud.** **Open Google Cloud**, pick or make a project, then
   **Create credentials › OAuth client ID › Web application**. Turn on the APIs you'll use (Gmail,
   Calendar, Drive). On a new project, set up the consent screen and add yourself as a test user.
2. **Add the redirect address** the card shows (**Copy**). It's your OpenBots address plus
   `/apps/callback`, for example `http://127.0.0.1:5174/apps/callback`. If you open OpenBots at
   both `localhost` and `127.0.0.1`, add both.
3. **Paste the Client ID and Client secret**, then **Save and sign in**.

Microsoft (Outlook, Teams, OneDrive, Excel) works the same way, with a key from Microsoft Entra.
**Settings › Advanced › Sign-in keys** shows, replaces or removes a saved key.

### From the terminal

For scripts, the same setup:

```sh
openbots executor setup   # creates its keys and config (managed by OpenBots)
openbots executor start   # installs the pinned release if needed, runs it on 127.0.0.1:4312
openbots executor status  # is it running (it never prints the key)
```

When another program already uses the usual port (4312), the first setup takes the next free one
up and keeps it. OpenBots started on another port (`openbots start --port N`) moves the usual port
by as much, so two copies on different ports don't want the same one: on 5000 it's 4539.
`OPEN_BOTS_EXECUTOR_PORT=N` in the first setup's environment picks it like `--executor-port`. Once apps are set up their port stays: if another program takes it later, apps
don't start, and `openbots executor start` and `openbots status` say which program has it. Stop
that program, or move apps with `openbots executor setup --executor-port <a free port>` and then
`openbots executor start`; every Bot's apps follow. `--executor-port` always means that port, and
fails when it's taken.

OpenBots does this by itself as it starts, so you only need these to pick options or retry. From
then on every start of OpenBots starts it, and `openbots stop` stops it. `openbots executor off`
stops it, removes OpenBots' Executor config (its data and keys stay) and turns apps off: OpenBots
leaves them off until `openbots executor setup` or **Turn on** on Connect apps. Bots keep their
grants, but can't reach their apps. An Executor that crashed 5 times in a row right after
starting is not started again by itself; `openbots executor start` tries again.

The catalog comes from Executor's public feed. `openbots executor setup --catalog-url <https URL>`
picks another. **Only use a feed you trust:** each app in it is code that Executor runs next to
your sign-ins.

Already run your own Executor? Point OpenBots at it instead (it prints the two settings your
Executor needs for the catalog and the sign-in window):

```sh
openbots executor setup --external --url http://127.0.0.1:4312 --key-file /path/to/key
```

If your Executor doesn't answer when OpenBots starts, OpenBots asks it again a few times over about
a minute (Connect apps says "Getting apps ready…" meanwhile). After that, restarting OpenBots or
`openbots executor start` asks again.

## Give a Bot an app

Two ways:

- **From the app:** its detail in Connect apps › **Give to a Bot**. Or from the Bot: **Apps** in its
  panel (**Details › Apps**). Before it has any, that page names the apps it works best with (its
  template's). Pick an app and an account, choose the classes, and **Save**.
- **From the chat:** ask for something the Bot can't reach yet ("Check my Gmail"). The Bot answers
  with a card that names the app, its reason in its own words, and what it says it needs. **Give
  <Bot> Gmail…** opens the grant editor for that app, in place. It starts at read only, whatever
  the Bot asked for; you turn on more. Not signed in yet? You can sign in from the same dialog. After **Give Gmail**, the Bot's sessions restart so its next reply has the app, and
  **Continue** tells the Bot to carry on.

If an app's sign-in expires, the failed call shows a card under it, "<App> needs signing in
again", with **Reconnect**. If the app isn't on this computer at all, the card says "<App> isn't
set up here" with **Open Connect apps**; while apps aren't running, it offers **Start apps**.

<p>
  <img src="../showcase/connect-01b-app-request-card-1440-light.png" width="560" alt="Expense Manager asks for Gmail in the chat: its reason in its own words, what it asks to do, and a Give Expense Manager Gmail button">
  <img src="../showcase/connect-02b-grant-dialog-1440-light.png" width="420" alt="The Give Expense Manager Gmail dialog: the signed-in account, Read always on, Change, Send and Delete off, and Give Gmail">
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
  and pushes you each time it's used in a routine. It's listed in **Settings › Permissions**, where you
  can revoke it.

## Remove access

- **One app from one Bot:** the Bot's **Apps** › **Remove**.
- **All of a Bot's apps:** the Bot's **Apps** › **Remove all apps**.
- **An app you added yourself:** **Connect apps** › the app › **Remove**. Its saved keys go too.
- **An account:** **Connect apps** › the app › its account's **⋯** › **Disconnect**. It says whether the
  service's access was revoked too. If not, remove OpenBots' access in that account's settings:
  the tokens live in `~/.openbots/executor/`, and deleting them doesn't revoke them.
