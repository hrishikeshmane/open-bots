# Permissions v0.7: Bots ask far less

Owner decision (v07-plan.md §Direction 2). We move from approval-first to Grok Bot's model. Each
Bot gets a permission level, "Always allow" on a card saves a rule, and Settings › Permissions
holds both.

## Levels

| Level | Id | Runs without a card | Asks |
| --- | --- | --- | --- |
| Ask every time | `ask` | reads | everything else (today's behavior) |
| Ask for important things (default) | `important` | reads, web searches and fetches, edits in the Bot's folder, sandboxed commands in the folder, app changes (create, update) | sending, posting, deleting, paying, persona edits, commands that reach outside the folder |
| Allow everything | `everything` | all of the above, plus sends, deletes, persona edits and sandboxed commands anywhere | payments, edits outside the Bot's folder, commands outside the sandbox |

The table is bot-kit `permissions` (`PERMISSION_TABLE`, one row per action class). Its test spells
out every level × action cell from this page.

What no level changes: the Bots' read denies on the owner's credential dirs, the required sandbox,
no telemetry, and payments always ask. Financial connector grants stay off (grants.mjs
`DENIED_CLASSES_V1`), so a payment can't even reach a card today.

## How it works

The launcher's answerer (`rulesAnswerer.mjs`) already watches T3's shell and answers a card Allow
once through T3's own `runtime-request.respond` when a saved rule matches. A level is one more
reason to answer:

1. A card arrives. A saved rule that matches answers first, as before.
2. Otherwise `rulesLevel.mjs` names the card's action class from what the launcher reads itself.
   An edit is in or out of the folder after links are followed (ruleMatch `qualifyEdit`). A command
   is classed by the host's sandbox posture and by its words read the way bash and zsh read them
   (`shellWords.mjs`): quotes, variables, braces, substitutions, here-documents, loops and links
   included. A delete the words name asks: a deleting program wherever it stands, a program's own
   way to delete (`git checkout` of a file, `zip -m`, `tar --remove-files`, `find -delete`), and
   the known words for it in code on the line (`python3 -c`, `ruby -e`). So does a place outside
   the folder, and so does a command that can't be read, or not within the reading's budget
   (`readingBudget.mjs`: steps and time, since the launcher answers nothing else meanwhile). What a
   program or script does by itself is not read (`make clean`, a script file, an editor's own delete, code that
   builds a name or replaces a file, `: > x`, `cp /dev/null x`): the sandbox is what holds that. A
   web card is classed by the
   tool Claude recorded. A connector call takes the class connectors-mcp gave the tool.
3. If the Bot's level runs that class, the launcher records the use and answers Allow once. The
   checks that guard rules apply too. Claude's own record must equal T3's copy. Handoff runs and
   room seats are never answered. A card the owner is answering is never taken.
4. In one Bot folder, edits and commands answered this way take turns (`folderTurns.mjs`). Claude
   Code's edit tools write outside the sandbox and follow links, and a command in another chat of
   the Bot could put a link in the path between the check and the write. An edit waits until no
   command runs there, is checked again and then answered. A command waits until that edit is
   written. Every working chat of the folder is read whole, for each edit, after it asked: no look
   is shared or kept. Whether an allowed edit is written is asked of its own item in the chat
   (`turnItem`), and whose chat it is, right before the Allow is sent, of the chat's own record:
   the server takes a tenth of the time for either. An edit that waited five minutes is the owner's card. The session's edit grant is refused
   while a command runs. A helper and a subagent are looked at in their own chats: a helper still
   at work doesn't hold its own edit up, and a subagent's command holds an edit like any other.

### An edit a person allows while a command runs

The launcher sends that Allow, in the folder's turn (`handAllows.mjs`,
`POST /v1/bots/:bot/allow-edit`): for the app, the phone and `openbots answer`. A page from before
an update still sends its own straight to the server, until it is reloaded.

- The caller says where its card said the file goes (`place`). The launcher waits until no command
  runs in the folder, reads the card and the path again, and sends Allow once only if both still hold.
- A command has no limit here but its own: Claude Code ends one after two minutes, or after ten when
  the Bot asks for more, and lets none run on in the background. The answer names the command and the
  chat to stop for it to end. Several long commands in a row can hold an edit longer.
- One request waits ten seconds at most and the caller asks again. A caller that leaves or is signed
  out takes its Allow with it, and the card stays.
- When it can't be sent (not connected, the file moved, the server refused), nothing is, and the
  caller says why. There is no second way.
- When it was sent and no answer came back, it isn't known whether the edit was allowed. The caller
  says that, and the folder's turn is kept as if it was.
- "Always allow" takes the turn when the page says `place`; without it the card is answered at once.
- A group chat's edit takes the turn in that chat's own folder. Its card can't say beforehand where a
  link leads: such an edit isn't sent, the card then shows the place, and it is allowed again.
- The card says it waits, names the command, and offers Take it back and Stop the Bot's work. Deny
  works meanwhile. The page asks again every two seconds (`t3-adapter/src/heldEdits.ts`), so an Allow
  ends with its page; the next load says so.
- With no launcher, or one from before the update, nothing is allowed and the card says why.

"Allow edits this session" is kept by the launcher as well: Allow once for the card, and a grant
in its memory. It is for one chat, one Claude session, edits only, each file checked inside the Bot's
folder in its turn. Claude's own answer to "this session" is never used: it turned Claude's asking off
until its process ended, whatever Revoke said, and for some calls it allowed the whole tool. So no
other card of a Claude Bot offers the session, and a session an older page allowed that way is ended
once its chat is quiet (`control/sessionAllows.mjs`). The launcher's grant ends with the session, on a Stop, when the chat's model or provider changes, when it is
taken back, when the browser or phone that gave it is signed out, and when the launcher ends. A group
chat has none.

Not held: a command a person allows by hand in the same moment as the edit (it is seen once a chat
shows it), and an Allow in the server's own web page.

What the turn is for, an Allow sent straight to the server while commands run. Measured with Claude Code 2.1.352, the
test itself changing the folder in the place of those commands:

| the folder on the path | what the card says | where the file goes |
| --- | --- | --- |
| plain when Claude asks, a link when allowed | nothing | nowhere: Claude Code refuses, the path no longer leads where it did |
| a link all along | the real place | the real place, as allowed |
| a link when Claude asks, plain when the card is drawn, a link when allowed | **nothing** | **through the link** |
| back and forth every 30 ms, allowed after a second | nothing on 22 of 40 cards | outside for 12 of 40, 9 of them with nothing on the card |

What holds without the turn:

- The card names the place as it is when the card is drawn. It is not looked at again.
- Claude Code refuses when the path leads somewhere else than when it asked. It doesn't know what
  the card said.
- Claude's own deny rules still hold behind a link: `.ssh`, the launcher's folders and the Bot's
  `.claude` were refused.
- Nothing else holds. The person's other files (`.bashrc`, `.config`, `.local/bin`) and another
  Bot's `MEMORY.md` were written, because the edit tools run outside the sandbox.
- A Deny writes nothing, whatever the path does.

Levels live in `<state>/control/permissions.json` (0600, denied to Bots). The API is
`GET /v1/permissions` and `PUT /v1/permissions` with `{ defaultLevel }` or `{ bot, level|null }`
(admin scope). Answers go to `permission-uses.jsonl` and come back through
`GET /v1/bots/:bot/rules/uses` as `ruleId: "level:<level>"`, so the feed's "Allowed by rule" line can show them.

## T3's own tools (the T3 guard)

Some of T3's own tools open to Claude Bots behind the T3 guard (B-DESIGN §3). The guard is a
PreToolUse hook the launcher writes into the bots settings, and the launcher's
`POST /v1/t3-guard` route answers it (`apps/openbots/src/control/t3Guard/`). The route denies any
call that would leave the Bot. It names the call's action class, and the Bot's level then runs it
or asks with T3's own card. Four classes exist only for these tools:

| Action class | What it is | Ask every time | Ask for important things | Allow everything |
| --- | --- | --- | --- | --- |
| `routine-save` | Create or change one of the Bot's own routines (`schedule_task`) | ask | run | run |
| `helper` | Start a helper in the Bot's own folder (`delegate_task`) | ask | run | run |
| `page` | Show a page in the Bot's own chat (`html_render`) | run | run | run |
| `secret-card` | Ask the owner for a secret on a card (`request_secret`) | run | run | run |

A page changes only what the Bot's own chat shows, and a secret card is itself the owner's
consent, so both run at every level. Deleting a routine is `delete`, and listing routines or
reading a helper's status is `read`. A guarded tool stays on the deny list until the hook is
written and its check passes. Codex Bots have no hooks, so they never get these tools.

> **2026-11-09:** `request_secret` stays closed, and every secret lives in Executor. The
> `secret-card` class is in the table, but no call reaches it (`t3-tools-for-bots.md` §6).

## Why not T3's runtime modes

T3 has `approval-required`, `auto-accept-edits`, `auto` and `full-access`, and we still run Bot
threads in `approval-required`. We use T3's request and respond flow but not its modes, for three
reasons:

- `full-access` is Claude's `bypassPermissions`. A Bash call with `dangerouslyDisableSandbox` then
  runs without asking and can read `~/.ssh`. That breaks "never the owner's own credentials".
- On ACP agents `full-access` approves every request, payments included. T3 has no per-class hook.
- Supervised mode is enforced in about ten places (adapter `botRuntimeModeRefusal`, ChatView's
  `enforceSupervised`, the Codex gate, routines). Changing all of them is a cross-cutting change
  with real risk. The answerer is one module that already holds every safety check.

The cost is that a card exists for a moment before the launcher answers it. On the fake agent the
whole run took under a second ("Worked for <1s").

## Allow always

"Always allow" on a card already saves an exact rule for edits, commands, web hosts and known
email destinations (docs/hld/saved-rules.md). It is listed under Settings › Permissions › Allow
without asking, where each rule has Revoke. With levels, most of those cards no longer appear.

## Open items

- Existing Bots follow the default, which is now `important`. The brief says the default is "for new
  Bots". Pinning old Bots to `ask` on upgrade would take one migration line.
- `edit-outside` asks even under Allow everything. That keeps `~/.zshrc` and `~/.ssh` out of reach.
- A connector-wide "Always allow" (one tool, any input) would need a `tool` rule kind in rules.mjs.
  Not built.
- The fake agent's cards carry only "Ran command" in T3. On a dev launcher the level reads the
  owner's message that started the run (`/approve send it`). QA only.
