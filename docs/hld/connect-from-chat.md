# Connect an app from the chat (research 18 item 6)

> **2026-11-09:** Built (bot-kit `connectors/appRequest.ts`, `scripts/qa/connect-from-chat-e2e.ts`).

Status: building on `feat/connect-from-chat`, 2026-10-16. One page; the code says the rest.

## What the user gets
- **App-request card.** "Check my Gmail" to a Bot without Gmail: the Bot replies with an
  app-request card in its reply: the app, the Bot's reason in its own words (quoted, never as
  ours), and what it says it needs (read, write, send, delete). One button opens **the grant
  editor for that app**, inline in a dialog: the same app card as Bot settings → Apps (account,
  classes, the sandbox note, an imported Bot's ceiling). It starts at **read only**, whatever the
  Bot asked for; the user turns on more. Not signed in yet: **Sign in with <provider>** in the same
  dialog (Executor's one-use connect page, as on Connect apps).
- **Save** applies the grant through the launcher, as Bot settings does. Then the Bot's sessions
  restart (the RC-02 machinery: `restartBotSessions`, quiet threads now, busy ones once quiet), so
  its next turn starts with the app's tools. The card then offers **Continue**, which sends one
  plain message ("I gave you Gmail (read). Please go on.") so the Bot carries on.
- **Reconnect card.** A connector call that failed, for an app Executor's catalog says needs
  signing in again (or was never signed in), shows a card under it: "<App> needs signing in
  again", with **Reconnect** (the same connect flow). One whose app this install doesn't have, or
  while apps aren't running, gets a card too ("<App> isn't set up here" with Open Connect apps;
  Start apps): bot-kit `failedCallNeedsCard`, so the Bot's "Reconnect it" is never a dead end. A
  Bot may also ask with the block below.

## How a Bot asks (no new tool, no new power)
A fenced block in its reply, parsed like routine proposals (bot-kit `connectors/appRequest.ts`):

    ```openbots-app
    {"app": "gmail", "why": "To read your unread mail and summarize it.", "access": ["read"]}
    ```

Strict: exactly `app` (an app slug), `why` (plain text, 300 characters at most) and optional
`access` (a subset of `read`, `write`, `send`, `delete`; never money). Invisible characters
refused; two blocks per reply at most; an invalid block is a card that says why and offers
nothing. The AGENTS.md working rule gets one bullet with the format (the ensure refresh
re-renders untouched Bots). The card's state comes from facts bot-web already has, never the
block: is it a Claude Bot (`connectorSupport`), is Executor set up, is the app in its catalog and
signed in (`appAttention`), what the Bot's saved grant has, and its ceiling.

## Safety (unchanged rules, one more door to them)
- A Bot can never grant itself anything: the block is text; only the user's Save in the editor,
  with the launcher's control token, changes a grant (`PUT /v1/connectors/:bot/grants`).
- **Defaults stay read.** The editor opens with the saved grant plus the app at read; the Bot's
  `access` is shown, never applied.
- **Acting needs the sandbox**, exactly as today: write, send and delete stay off without it
  (`grantIssues` `needs-sandbox`, and the launcher's 409 `sandbox_required`).
- **Imported Bots keep their ceiling:** an app or class its spec didn't ask for can't be turned on
  (the editor's ceiling, and the launcher's 409 `above_ceiling`); the card says so.
- Codex Bots get no connectors (v1): the card says apps need a Claude Bot.
- No "T3" in any copy.

## Detecting a needed reconnect
T3's chat keeps only a compact tool output (no error code), so bot-web can't read the
connector's `OAuthReconnectRequired` from the chat. Instead: a failed connector call (bot-kit
feed `app-attention` row, one per app per run) plus Executor's catalog for that app
(`appAttention(app).action === "reconnect"`, or `not_connected`), read fresh once after such a
failure. A healthy app shows nothing.

## Tests
bot-kit: the block parser and splitter, the card state for every case (not a Claude Bot,
no Executor, not in the catalog, ceiling, granted, not signed in, needs reconnect), the feed rows.
bot-web: the row and dialog (defaults to read, the sandbox note, ceiling, Save then restart then
Continue). e2e (`scripts/qa/connect-from-chat-e2e.ts`, fake provider and fake Executor, headless
browser, desktop and phone screenshots): app-request → editor → sign in → save → restart →
Continue; a reconnect card for an app whose sign-in expired; an imported Bot's ceiling.
