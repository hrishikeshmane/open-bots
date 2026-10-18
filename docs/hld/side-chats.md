# Side chats (research 18 item 7)

Status: built on `feat/side-chats`, 2026-10-16, review round 1 fixed. One page; the code says the rest.

## What the user gets
- **More chats with a Bot.** Besides its pinned home chat, "New chat" starts another chat with
  the same Bot (a "New chat…" row shows at once). They are listed under **Chats** in the Bot's
  details (a sheet on phones): the Home chat, then the owner's own chats newest first, each with
  Rename, Archive (a toast with Undo) and Delete (asked first: "The chat and its messages are
  deleted for good. What <Bot> saved to memory or files stays."; what stayed outside the Bot
  folder is listed under "Show which"); archived chats sit, muted,
  under "Archived" (opened when the chat on screen is one). The home chat can't be archived or
  deleted (it is the Bot's). A side chat opens at `/bots/<slug>/chats/<thread>`, with a way back
  to the home chat; a new one says "A separate chat. Same persona, memory, apps and rules; it
  doesn't see the home chat."
- **Titles from the first message** (v0.3 polish). A new chat is "New chat" until its first
  message goes, then takes a title from that message's first line that reads as words: plain
  text (Markdown, table rows, link and footnote definitions, entities, escapes and hidden
  characters off; each line cut to 500 characters before anything reads it), about 40 graphemes
  cut on a word with "…", its case as typed; no model call (bot-kit `chatTitleFromMessage`). Only
  a chat still named by OpenBots, at its first message; a routine's run keeps the routine's name.
  On touch, a long press on a row opens its menu (the shared hold).
- **A renamed chat is never retitled**, with one accepted gap: the rule needs nothing stored,
  since a chat the owner named has another name, except a name like OpenBots' own ("New chat
  2"). Those renames are remembered per browser (`openbots.renamedChats.v1`), so a chat renamed
  to "New chat 2" on one device and given its first message on another takes a title there
  (review of v0.3 polish: accepted; storing it in BotState would need the launcher's schema and a
  phone scope for a case nobody hits on purpose).
- **Everything per Bot still applies in every chat**: the persona, memory, connector grants, saved
  rules (the launcher answers cards of any thread of the Bot's project), the session edit grant
  (per chat, as today) and the Bot folder as the working folder.
- **Routines in a fresh chat.** A routine may run in a new chat each time ("Run in a fresh chat
  each time", in the routine dialog, whose header then says so), so a daily routine no longer
  grows the home chat's context. Chats shows such a routine as one row below the owner's chats
  ("Morning brief · 7 runs · last 7:30 AM"; tapping it unfolds the runs, each named by when it
  ran, "Today 6:29 PM", with Done, Failed or Running); the home chat shows a chip where it ran,
  back-to-back runs as one ("Morning brief ran 3 times, each in its own chat · Open latest");
  pushes about a run open its chat. The routine's row in Routines has its own icon (the words
  "own chat" show on phones).

## How (no new power, T3's own operations)
- A side chat is a T3 thread in the Bot's project, created the way the home thread is (Supervised,
  the Bot's model, the root workspace: the Bot folder), never pinned. Rename is T3's metadata
  update, Archive and Unarchive T3's, Delete goes through the launcher (below). T3 keeps archived
  threads out of the shell stream: the Chats list reads T3's archive query, again after a change.
  An archived chat takes no message (T3 refuses it): its page says so, with Unarchive.
- **A model or provider move** takes every chat along: the shell's and the archived threads of the
  Bot's project (side chats and routines' fresh-chat runs), not only recorded ones.
- **BotState `chatThreadIds`** records the side chats bot-web made (the id goes in first, then the
  thread is made with it). It only tells the owner's chats from a routine's runs; nothing is
  swept or deleted by it (a write that changes it is admin-scoped for phones: `CHAT_ROUTE_SCOPES`,
  `chatThreadIdsChanged`).
- **Deleting a side chat** is `DELETE /v1/bots/:bot/chats/:thread` on the launcher, which reads the
  thread from T3 itself (its project must be the stored state's and in the Bot folder; never the
  home thread or an earlier one), collects the native session ids of its runs, deletes the thread
  in T3, then removes those sessions' Claude transcripts (only ones whose recorded working folder
  is the Bot folder), Codex rollouts and T3 provider log, the same plan as a Bot delete narrowed to
  that thread; the same sessions and log are swept again at 3 s, 15 s and 2 min (late writes). The
  chat's Claude session, which T3 closes just after the delete, writes its transcript back within a
  second with only its last prompt and cost (no working folder): a file named by one of the chat's
  own session ids from T3's record, in the Bot's own project dir, goes even then; one recording
  another folder, a symlink or anything but a file stays (QA-2 B2). A Bot's delete does the same
  for the sessions its first sweep found the Bot's.
- **Deleting a Bot**: right before bot-web removes its project, the launcher lists every thread of
  it from T3 (`POST /v1/bots/:bot/chats/capture`: active and archived, side chats and routine runs)
  and keeps the list in the Bot's state dir; the folder delete sweeps those threads' logs, and a
  stored home thread's only when T3 listed it too. Without the list (a sidecar, T3 down) only the
  stored home threads' logs go. The home thread and earlier ones are the computer's to write (a
  phone may not change them: code review r2).
- **Fresh routine runs**: T3 runs a task whose thread is null by launching a new thread in the
  task's project with the prompt as its first message (`ScheduledTaskService`), the delivery type
  the BotSpec already reserves (`isolated`). The routine dialog saves `threadId: null`. Which
  routine started a thread comes from its first run's message (the adapter's `threadRoutine`,
  read once per thread for the newest 50 named like a routine); until that is read, a thread
  named after a fresh-chat routine and made after it counts (T3 names the run's thread after the
  task; a chat the owner made never counts). Chips are placed by time; one older than the loaded
  history waits until it loads. T3 allocates these threads' ids (`thread:project:<uuid>:<uuid>`);
  their logs are swept too, only when the project the id names is the stored one. T3 cuts log
  names at 80 characters (28 of such an id's thread part), so an id spelled like one of those
  names is never swept: that file is another thread's.
- **Phones** (device tokens, phase C): a phone starts, renames and archives side chats through its
  own server session (`orchestration:operate`); its BotState write may not change `chatThreadIds`
  (the chat is made unrecorded: its first message says it's the owner's). Deleting a chat and the
  pre-delete capture are `admin` (`CHAT_ROUTE_SCOPES` in ROUTE_SCOPES); the phone's menu says
  "Delete from a computer".
- **Residual**: an archived routine run isn't counted by the cap (the limits worker reads the
  shell's active threads).

## What keys on the thread, checked
- **Session restarts (RC-02)** already cover every thread of the project: bot-web's
  `restartBotSessions` (the shell's threads of the project) and the launcher's restarter
  (`projectThreadIds`). Tested with a side chat.
- **Rule claims** are per thread and request: unchanged. The rules answerer finds the Bot by the
  thread's project: side chats included.
- **Pushes, presence and reminders**: the notifier looked only at home threads. It now maps every
  thread of a Bot's project to its Bot; presence reports carry the chat (`view.threadId`), so a tab
  on the home chat holds back nothing about a side chat; reminders scan every Bot thread; a push
  opens the chat its headline is about (`/bots/<slug>/chats/<thread>`, an allowed push path).
- **The cap on automatic work** counted routine runs in the home thread and in each routine's own
  thread; a fresh routine's runs are in new threads, so the limits worker counts runs in every
  thread of the Bot's project.

## Copy
No "T3" or "thread": "chat", "Home chat", "New chat", "Routine run", "Archived".

## Tests (as built)
bot-kit: the chat list (home, side, archived, routine runs by first message and by title), the
grouping, titles, the routine delivery, merged chips, the push path. Launcher: the delete route
(refusals: another Bot's thread, another project in the same folder, the home thread; late files
swept again), the capture and the Bot delete's sweep (never a recorded id the server didn't list),
pushes and presence for a side chat, the limits worker over a fresh routine's thread. bot-web: the
chat actions, a model move taking every chat, the delete's capture, presence's chat. e2e
(`scripts/qa/side-chats-e2e.ts`, a private stack, the fake agent, a headless browser, 38 checks,
desktop and phone screenshots).
