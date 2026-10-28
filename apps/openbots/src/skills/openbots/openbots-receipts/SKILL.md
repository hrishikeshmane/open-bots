---
name: openbots-receipts
description: >-
  What an OpenBots Bot did through the person's connected apps (Gmail, Slack,
  calendars, ...): the receipts, newest first, and whether the record is
  intact. Use for "what did <Bot> send", "show <Bot>'s receipts", "did <Bot>
  use my email".
---
# Receipts

Every call a Bot makes through a connected app is recorded on this computer,
in a hash-chained log. Read it with:

    openbots receipts --bot <slug> [--limit N] [--json]

`<slug>` is the Bot's id from `openbots status --bots --json` (`bots[].slug`).

## Steps
1. If you don't know the slug, run `openbots status --bots --json` and pick
   the Bot by name; ask if two match.
2. Run `openbots receipts --bot <slug> --limit 20 --json`.
3. For each entry say when (`ts`, local time), which app and action (`app`,
   `appTool`), its kind (`class`: read, write, outbound = it sends, destructive,
   financial) and how it ended
   (`decision`, `result` or `errorCode`). An entry with `phase: "intent"`
   and no outcome may have been sent: say so.
4. Say whether the record's chain is intact (`chain.status`: `verified` is
   intact; `altered` means lines were changed or removed: tell the person
   plainly; `unchained` means an older log with no chain).
5. `archived: true` means the Bot's apps were removed; these are its earlier
   receipts.

## Rules
- Receipts hold no message bodies or inputs, only what was called and how it
  ended. Don't guess at content.
- This skill changes nothing.
- Never open OpenBots' files, databases or logs yourself, and never ask for a
  token.
