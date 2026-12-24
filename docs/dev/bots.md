# Bots: folders, state and lifecycle

What a Bot is on disk and in T3, and how bot-web creates, changes and removes one.

## A Bot

**A Bot** = a T3 project on its folder `<state>/projects/<slug>/` (dev `~/opne-bots-dev/projects`,
prod `~/.openbots/projects`; the control API's `GET /v1/bots` `root`) + a pinned, Supervised home
thread with auto-settle off + `bot.json` (BotSpec only). The folder name is the slug and the URL
segment (`/bots/<slug>`). That root is outside every git checkout (T3 would checkpoint a repo),
it is the root the bots settings already guard (persona and `.openbots/**` write denies, MCP
discovery), and the control API may delete a folder there, nowhere else.

## Folder files

`bot.json` is the source of truth; `CLAUDE.md` (only `@`-imports),
`AGENTS.md` (rules + the OpenBots working rules), `SOUL.md`, `IDENTITY.md` are generated from it
and stamped (digests in `BotState.generated`, so hand edits show as drift); `USER.md` and
`MEMORY.md` are seeded once and are memory (never regenerated, copied or exported). Persona text
is written with every `@` that doesn't follow a letter or digit escaped as `\@` (bot-kit
`importSites`/`escapeImports`, no Markdown parsing: Claude would load any `@path`; the at-import
lint checks the same sites), and the agent can't write any of the spec or persona files (bots
settings). **Every path that makes `bot.json` a new baseline goes through bot-kit `specGate`**:
when it no longer matches the digest this install recorded (`specDrift`), duplicate and export
are refused (save first), and saving needs the review tick (`saveBot({ …, reviewed })`). The
gate is enforced in `~/lib/bots` (`duplicateBot`, `saveBot`) and `planDuplicate`, not only in
the pages. Imports start from the previewed, linted bundle, not from a folder's `bot.json`.

## What a Bot reads

The working rules every Bot gets are bot-kit `OPEN_BOTS_RULES` (`bots/persona.ts`), in this order:
authority, the reply, while working, memory, then the protocols (apps, files and Pages, routines,
helpers and handoffs, messages from elsewhere). Codex Bots also get `CODEX_RULES`; a group chat seat
gets the home file plus `SEAT_RULES` (`rooms/persona.ts`). A template's soul (`bots/templates.ts`)
says what the Bot notices, how it judges and how that sounds, with one invented normal reply and one
honest limit, in at most 1,200 characters; its rules end with its red line. Routine prompts name the
failure marker before the quiet one and end on `answer exactly NO_REPLY.`
`bots/safety.test.ts` pins every safety boundary on the rendered files (Claude, Codex, a seat), every
template's red line word for word, and the routine markers against the classifier: a wording change
there changes its assertion in the same commit. Existing Bots get new working rules through the
AGENTS.md refresh below; their souls, template rules and saved routine prompts change only through
a template update the owner reviews (next section).
Seats are rewritten when `SEAT_FILES_VERSION` moves. `scripts/qa/prompt-eval.ts` compares two
versions' replies side by side ([qa.md](qa.md)).

## A template update, on the owner's tap

A template Bot records `install.source` `template:<id>` and
`install.templateRevision` (`planNewBot`, from `currentTemplateRevision`; absent on Bots made before it was recorded). Every revision of every
template is in `bots/templateHistory.json`: per part (soul, rules, each starter routine's prompt,
as a spec stores them, trimmed) a digest, and the rules' red lines word for word. **After changing
a template's soul, rules or a routine prompt, run `node scripts/template-history.mjs --write`**;
`bots/templateUpdate.test.ts` fails until the last revision equals `templates.ts`. `--from-git`
rebuilds the file's revisions from git history (an audit).

`templateUpdateOffer` (bot-kit `bots/templateUpdate.ts`) compares the Bot's texts (bot.json's
persona; each routine's live T3 prompt through `BotState.routines`) with the history: a part equal to
some revision is the template's own (ticked by default), any other is the owner's (unticked). An
older Bot with no recorded revision is offered an update only when some part is still an older
revision's text; no exact match anywhere is "unknown origin" and offers nothing; a template that is
gone offers nothing. With a recorded revision older than the newest, it is offered once (an
update, whatever it took, records the newest). A red line of the Bot's rules that the new rules
lack is appended to them, unless `tightened` in the history names the new rules' line as its
tighter replacement. Only a person adds a pair there, after reading both lines, and it is empty
today: a red line a revision reworded is listed in `reworded` and kept beside the new wording, so
the Bot is held to both. The test checks every revision's red lines against today's.
`planTemplateUpdate` returns an `EditPlan` (through `planEdit`, so bot.json and the persona files
are the edit form's), the routine prompts by task id, and the state change: the revision and
`BotState.templateUpdate`, the Undo record (each changed part's text before, byte for byte, and the
digest of what the update wrote). `planTemplateUndo` is offered while every part still holds what
the update wrote. bot-web (`features/details/TemplateUpdate.tsx`) saves both through `saveBot`
(`routinePrompts`, `withState`), which hands the prompts to `t3.bots.update` (`updateBotFlow`
checks every task is the Bot's own, before writing anything, then `withPrompt` re-saves each with
only its prompt changed) and restarts the Bot's sessions. OpenBot is `template:openbot` and takes
the same path; the app has no other refresh of it. QA: `node scripts/qa/template-update-e2e.ts [--t3-port 4797
--control-port 4798 --web-port 5197] [--shots DIR]` (a private T3, the fake agent; an older Chief of
Staff takes the update from its panel, its next turn reads the new soul, Undo puts every file back
byte for byte; 21 checks, about 2 minutes).

## A persona or memory edit restarts the Bot's sessions

**A persona or memory edit restarts the Bot's sessions** (FOUNDATION.md §15, RC-02): Claude
reads CLAUDE.md and its imports only when a session starts and T3 keeps sessions alive, so
`saveBot` (when a session-start file changed: bot-kit `changedSessionFiles`) and a USER.md or
MEMORY.md save on the memory page (`restartSessionsForEdit`) call `restartBotSessions`: every
thread of the Bot restarts its session through `t3.bots.restartIdleSession` when quiet, and a busy
one is kept in this browser (`openbots.sessionRestarts.v1`) for the bots feature's
`SessionRestarter` overlay, which restarts it once T3's shell says it is quiet (bot-kit
`threadBusyReason`: a run, a queued run, or background work, `ThreadSummary.backgroundTasks`;
busy answers back off from 3 s to 5 minutes). The Saved line says when (`saved` has
`data-restart`: `applied`, `waiting`, `background`, `retrying` or `none`). Never detach a Bot
session yourself while it runs: it interrupts the turn. QA: `node scripts/qa/persona-refresh-e2e.ts`
(a private T3; 35 checks).

## BotState

**BotState** (placement: pinned, hidden, section, the Tag chip; T3 refs; routine bindings; grants;
audiences; the creation intro's status) lives in the launcher (`/v1/bots/:slug/state`), out of the agent's reach. "Role" is the
portable `spec.label`; "Tag" is the local chip (`placement.label`).

## A project is a Bot's

**A project is a Bot's** only when its folder is exactly `<root>/<slug>` (or the folder its state
names, if that is directly under the root): never by folder name alone.

## Every feature reads and changes Bots through `~/lib/bots`

**Every feature reads and changes Bots through `~/lib/bots`** (`apps/bot-web/src/lib/bots/`; features
never import each other): `useBotDirectory()` / `useBotRecord(slug)` / `useBotCount()` give
`BotRecord`s (slug, project, home thread, spec, BotState, revision), joined by bot-kit
`joinBotRecords` (`toRosterEntry` makes roster entries, slug included even without a state);
`updateBotState(slug, { pinned?, hidden?, section?, tag? })` and `markBotRead(slug)` are the
roster's row actions (they never throw; a section or tag with a line break or bidi control is
`{ ok: false }`); `createBot` / `duplicateBot` / `saveBot` / `placeBot` / `deleteBot` run bot-kit
plans through `t3.bots.createWorkspace` / `update` / `remove` and the control API. The chat
resolves `/bots/:slug` with `useBotRecord` too; without a launcher token its fallback only takes
the one project on a folder named exactly `slug` (under the Bots root this browser last saw,
`knownBotRoots`), with a decodable `bot.json` and a pinned home thread, else "Pair with the
launcher to open this Bot".

## The directory is computed once per change, for everyone (QA-042)

A derived atom per server
over the listing, the shell and the bot.json cache; every `useBotDirectory()` reads the same
object, which keeps its identity (and each unchanged record's, bot-kit `reuseRecords`) when no
Bot changed, so an update to an unrelated thread re-renders none of its readers. The join is
linear (projects indexed by folder, threads by project, once per array; each stored state and
bot.json text decoded and digested once), and the adapter's shell keeps the summary of every
row T3 didn't touch. Memoize on `directory.records` / a record, not on the shell. Readers'
side effects (focus refresh, bot.json reads, folder-key refresh) run once for all of them.

## A Bot is gone only when the server says so (qa-fresh L-01)

A record's null `spec` means one of five things, and `botSpecState(directory, record)` says which:
`ready`, `invalid` (bot.json doesn't decode), `reading` (asked, or waiting for the server's
connection), `failed` (two reads in a row failed while connected) or `none` (the server said the
folder has no bot.json). `directory.unread` holds the reading and failed ones by slug. A bot.json
read waits for the server's connection (`botJsonReadable`; a phone reads through the launcher)
and runs the moment it is up, with no focus event; a failure never stands for "none" and never
replaces a cached copy, and is retried at 1 s, 2 s… up to 30 s (`retryBotJsons` tries now: the
chat's Retry). A Bot missing from the listing or the shell is `missing` only once the shell is
`live` (`directory.confirmed`): this browser's cached shell proves no absence. Name a Bot with
`botName(record)` (its name, else the name this browser last showed, `knownNames.ts`), never
`spec?.name ?? slug`. `scripts/qa/bot-load-e2e.ts` holds the server's socket on every load to
check it.

## The directory an earlier page load kept

`lib/bots/directorySnapshot.ts` keeps, per server, the launcher's last listing (without the
install's destination salt) and each bot.json text this browser read, in localStorage
(`openbots:bot-directory:v1:<environmentId>`, 2 MB at most), written a second after the launcher or
the server last answered. A page load starts from it: the listing atom's first value is the kept
listing and the spec cache holds the kept texts, so the roster and a Bot's header paint in the
first render, before the launcher and the server answer or while they are out of reach.

A kept listing shows its Bots and settles nothing. Until the launcher answers in this page load
the directory stays `loading` and `confirmed` stays false, so no Bot reads as `missing`, and
nothing that acts on "the directory is ready" (OpenBot's first run, Bring in) runs on a count that
may be old. Each kept bot.json is read again once after the server's connection is up, twenty
at a time, each batch at an idle moment of the page (`revalidateInSteps`): all at once, as the
connection came up, they were 300 reads beside the open chat's own first load at 300 Bots. A folder the
server said has no bot.json is never kept: "none" always comes from this page load. The copy goes
with the launcher token (`setLauncherControl(environmentId, null)`: Forget, Disconnect this
browser, a phone's Sign out), when the launcher refuses the token, when the server signs this
browser out, and on a load more than 7 days after the last connection the server accepted
(`connection/keptData.ts`, the one rule the chat cache asks too; a signed-out browser reads no
listing either); an answer that is neither a
listing nor "out of reach" stops showing it. Tests: `lib/bots/directorySnapshot.test.tsx`; end to
end, `scripts/qa/cold-cache-e2e.ts` with the computer stopped.

## Create, and a create a reload cut off (QA h-09)

`createBot` (`lib/bots/lifecycleCore.ts`) is a chain the page runs: the launcher makes the folder
exclusively (`POST /v1/bots/:slug/folder`: a creation record of its inode and a nonce, the nonce in
`.openbots-creation`), then the server's project, home thread and paused routines
(`t3.bots.createWorkspace`), then the state (`PUT …/state`, create-only, which ends the creation
record). A failure undoes exactly what this attempt made, in the same page: the project (its
routines and threads), the folder, the record.

A reload in between used to leave the folder, its record and often a project with the template's
routines, with the name taken ("travel-planner-2" next time) and no Bot to show. So the tab that
presses Create notes `{ environmentId, slug, name, startedAt, projectId }` in its own sessionStorage
(`openbots.createsInProgress.v1`, `lib/bots/cutCreates.ts` `beginCreate`) before the folder, holds
a Web Lock for the create meanwhile, and ends both once the create finished or undid itself. A
reload keeps sessionStorage, so on its next load that tab (the `bots.cut-create` overlay,
`features/bots/CutCreateFinisher.tsx`), once the directory is `confirmed`, finishes the undo for
that slug only: the server's project on that folder, if there is one, then the folder and the
record through the routes the create's own undo uses, then a fresh listing, and says so once:
"<name> wasn't made: it was cut off while it was being made." with New Bot. It touches nothing
unless the launcher lists the folder in `creating` (`GET /v1/bots`: the record matches the folder's
inode and marker, and no state is stored), and nothing on a note older than 15 minutes (D131),
dated ahead, or for another server: those are dropped untouched. Other tabs never see the note; a
duplicated tab (which copies sessionStorage) finds the original's create lock held and leaves it.
A phone's credential never acts. A failed step keeps the note and offers Retry.

The server may take a project.create after that undo read its projects (a reload while the server
was still making it): the project would then appear on a folder that is gone, and nothing on the
folder can find it. So `createBot` chooses the project's id itself and notes it before anything is
sent (`t3.bots.createWorkspace` takes `projectId`). When the undo didn't see that project, the note
stays, marked `undone`, and the overlay removes the project by that id once the server lists it
(`DirectoryCore.projectIds`), still only within the note's 15 minutes; only this create could have
made a project with that id. The page does the same for its own create when project.create's
answer never came (`end({ projectMayAppear: true })`). When the page's own create got no answer at
all from the launcher (the folder call, or one step of its own undo: OpenBots on the computer
stopped mid-create), the note is kept as it is (`end({ leftBehind: true })`), not marked `undone`:
what the create made may still be there, so once the computer answers, the overlay undoes it the
way it undoes a reload's cut-off create, and marks the note `undone` itself if the project hasn't
shown up yet. The same 15 minutes and the same refusal of a phone's credential hold. A note is
judged only by a listing the launcher gave after the create began (`DirectoryCore.creating` and
its `listedAt` exist only while the launcher's current answer is in: none while a re-read is in
flight or the launcher is out of reach, when the page still shows the listing it read before);
an older listing neither undoes nor drops it (found on an upgrade from 0.5: a restart brought the server's
connection back before the launcher, and the old listing dropped the note). Tests:
`lib/bots/cutCreates.test.ts`, `lifecycle.test.ts` ("createBot notes the create…"),
`directorySnapshot.test.tsx` ("the creates in progress…"), and the launcher's `bots.test.mjs`
("lists a folder as a create in progress…").

## How many Bots: the bound, the refusal and the lock-down

Claude Code reads a settings file of at most 2 MiB (2,097,152 bytes read, 2,097,153 ignored whole,
"File exceeds maxBytes limit": measured on 2.1.345; `verify:bots-offline` (size-limit) measures it
again every run). An ignored bots settings file takes the sandbox, every deny and the tool guard
with it: before the bound, at 700 Bots a Bot's shell ran with no sandbox and read other Bots'
MEMORY.md. What grows that file with every Bot is the literal sandbox write denies of each Bot
folder's root files (botsRules.mjs `botRootDenyWrites`: 19 names a folder, in every spelling of
its path; about 1.2 KB a Bot per spelling with short paths, measured 3.2 KB with two spellings of a
70-character path). So:

- `MAX_BOTS` (`control/bots.mjs`) is 400: `POST /v1/bots/:slug/folder` refuses the next Bot before
  anything is made, 409 `bots_limit`. 400 is under what each Bot is denied of the others' temp dirs
  by name (`MAX_DENIED_TEMP_DIRS`, 500, with room for leftovers) and, with two spellings of a
  90-character path, under the size limit below.
- The same route refuses a Bot whose literal denies would take the bots settings past
  `BOTS_SETTINGS_CREATE_LIMIT` (2 MiB less 256 KiB: room for what grows without a Bot, every learned
  MCP server name at its cap is 200 KB): 409 `sandbox_limit` (`botsSettings.mjs assertRoomForBot`,
  from the last ensure's full size and the folders it did not list yet). bot-web chooses the words
  by the code (bot-kit `bots/capacity.ts` `createRefusalWords`): delete a Bot first.
- And a Bot made while another process (a CLI command) holds the Bots' settings lock for more than
  20 s (`CREATE_LOCK_WAIT_MS`): 409 `settings_busy`, naming its pid, before anything is made, since
  the new folder's denies could not be written. The launcher waits for that lock off its thread
  (`ensureBotsSettingsWhenFree`), never takes it from a live holder, and readiness names the holder
  once it has held it 15 s (`settingsLockProblem`).
- The ensure knows the bytes before it writes. Past Claude's limit, or with more Bot folders than its
  scan lists (2,000), it writes the lock-down (`botsRules.mjs lockdownRules`): every tool denied
  (`LOCKDOWN_TOOLS`), no MCP server allowed, the sandbox on and required whatever the options say,
  every deny but the per-Bot literals (only a shell could write those). If that does not fit, it
  tries the minimal lock-down (no lists a host can grow, such as learned MCP names). That one still
  carries the host's own lists (secret dirs, PATH dirs, instruction excludes), which nothing bounds,
  so when even it does not fit the ensure writes the last resort (`botsRules.mjs lastResortRules`):
  no host list at all, every tool denied, no hooks, every memory file and rules dir excluded by
  name, under `LAST_RESORT_MAX_BYTES` (8 KiB) whatever the host. So a file Claude reads always
  exists by construction, and the ensure refuses a `maxSettingsBytes` under that constant. A
  locked-down Bot still answers people; under the last resort nothing of the host reaches its
  model request (`verify:bots-offline` size-lock-context). The state's `settingsSize`
  records it; readiness's Sandbox row blocks with what to do, and a Bot's chat says the same. The
  next ensure that fits writes the full file again: an in-app delete runs one, a restart does, and
  while locked down the launcher looks every 15 s whether the folders the ensure counts (Bot folders
  and group chat seats) are still the number it recorded (`control/lockdownRecount.mjs`, a listing
  that writes nothing); when not (folders removed by hand), it runs the same ensure an in-app delete
  runs, once, off any request, and waits at least five times that ensure's own time before it looks
  again (an ensure at this size works for seconds, in a worker thread). It changes when the ensure
  runs, never what it writes: `test/lockdownRecount.test.mjs` compares the bytes after a lift with a
  restart's on the same disk, and a host still over stays locked. A Bot folder's own `.claude/settings.json` gets
  the same treatment (`botFolderSettings.mjs folderLockdown`), and one found over 2 MiB (Claude
  ignores it, so nothing in it held) is set aside as `settings.json.too-large` and written again, as
  any other that can't be used is ([sandbox.md](sandbox.md) "A Bot folder's own rules, put back").
- Proof: `test/botsSettingsBound.test.mjs` (each guard removed in turn fails one), `bots.test.mjs`
  (the route's 409), bot-kit `readiness.test.ts`, bot-web `lifecycle.test.ts`, and
  `verify:bots-offline` (size-lock): a host just past the bound, a real session offered no tool
  whose forced Bash, Read and Write never run; control, the full file written: Claude ignores it and
  the shell reads another Bot's memory.

## Where an ensure runs: a worker thread, never the launcher's own

An ensure is one synchronous pass, 7 s at 1,200 Bot folders and 15 s when it writes the lock-down at
1,500 (measured). On the launcher's one thread every permission check, page and pairing ticket waited
that long, right after a start said it was up. So in the launcher the whole pass runs in a worker
thread (`botsSettingsThread.mjs`, started per ensure from `botsSettingsWorker.mjs`) while the
launcher's thread holds the lock. What keeps it the same pass:
- One ensure of an install at a time, in the order asked for (`inTurn`).
- Whatever makes or removes a folder the pass writes into waits for a pass that is writing (`settingsSettled`: a
  Bot's delete, a group chat's seats).
- A stop of the launcher waits for the pass under way and starts no other (`stopEnsures`): cut
  between the settings and the record of what the launcher wrote, the next start would keep the cut
  pass's rules as the person's own.
- With no worker (no memory for it, or it ended without an answer), the pass runs on the launcher's
  thread as before and the log says so: the settings are always written. It begins only once the
  worker's code has ended, and first puts back the settings of before when the worker was cut between
  them and their record.
- The worker's file loads and runs everything in a later turn: a worker thread that ends while its
  own file is still being evaluated can take the whole process with it (Node 26).

A CLI command still runs the pass on its own thread (`ensureBotsSettings`): it has nothing else to
answer. `scripts/qa/launcher-silence.ts` measures the longest silence; `test/botsSettingsThread.test.mjs`
holds the order, the bytes, the stop and the fallback.

Two things still wait for a pass, both by its length (measured once at 400 Bots, the most OpenBots
keeps apart; one pass took about 2 s there):
- A Bot's create or delete asked for while a pass runs waits for it, then runs its own: a create took
  5.0 s (3.9 s with nothing running), a delete 8.7 s.
- `openbots stop` waits for the pass under way and kills the launcher after 20 s, so a pass longer
  than that can be cut. At 400 a stop in the middle of one took 2.7 s. Passes near 20 s were seen only
  with more folders than Bots can have (1,356 made by hand, on a busy computer).

What else reads every Bot on the launcher's thread gives it back every few Bots (`listBotsInTurns`,
`refreshAgentsFilesInTurns`, the Codex config's steps, the search for who holds a connection), and the kits its workers need are loaded
before it listens (`kitPreload.mjs`): loading the server's client alone held it for 0.5 s from a
checkout. A look at who holds the server's port reads the system's connection tables off the thread
(`checkListenerAway`, `connectionPeer`): 25 to 33 ms each with 6,200 rows before, 2 ms now. Measured,
three runs each at 1, 301, 600, 1,200, 1,356 and 1,500 folders, the longest silence of all: 61, 72,
101, 94, 117 and 130 ms (before, at 1,356: 10.6 s).

## What each ensure costs, and a layout that would not grow with the square of the Bots

Every Bot folder's own `.claude/settings.json` names every other Bot's dirs, so what one ensure writes
grows with the square of the Bots: about 1.1 MB a folder and 440 MB in all at 400 Bots. What it reads
and resolves grows only with the Bots. `folderFacts` (`botFolderSettings.mjs`) and `seatManagedBases`
(`roomSeats.mjs`) resolve each folder and base once per ensure and drop the result at its end; nothing
is kept between ensures. `test/botsSettingsScale.test.mjs` counts the real-path lookups and fails
with any of those taken out. `scripts/qa/bots-settings-bytes.mjs` shows two checkouts write the same
bytes. Times, measured 2026-12-16 on a Linux workstation at load 9 to 13: the first ensure of a host
(every file written, as after a Bot is made or deleted) and one that changes nothing. 50 Bots: 0.7 s
and 0.23 s. 100: 1.3 s and 0.53 s. 200: 2.4 s and 1.5 s. 400: 5.7 s and 5.1 s. The code before took
1.1 s and 2.1 s at 50, 26 s and 111 s at 400. The writing is what is left.

Within one ensure, `withCanonicalPaths` (`paths.mjs`) has `canonicalPath` answer each path from its
first lookup (the same dirs were resolved again for every folder's plan) and drops the answers when
the ensure returns. The pass is synchronous: nothing async may run inside it (`withCanonicalPaths`
throws on a promise, `test/canonicalPaths.test.mjs`): an await would let other work on the thread
read the pass's answers while the folders change. `folderFacts` builds the prefixes `managedRule`
tests every rule against once, and a folder file that already holds the text to write is not serialized a second time to compare it.
Unchanged ensures, measured interleaved against the code before on a busy host (load 40 to 105, so
slower than above): 50 Bots 0.30 to 0.42 s against 0.52 to 1.0 s; 100: 0.50 to 1.0 s against 0.96 to
1.8 s; 200: 1.6 to 2.4 s against 2.4 to 4.2 s; 400: 5.1 to 6.7 s against 7.5 to 12.8 s. The bytes are
the same file by file (`bots-settings-bytes.mjs --files`, 12, 100 and 400 Bots, every shape). The MCP
discovery and the hooks check still read every folder's file again: sharing one read would be a cache
of what decides the tool guard, keyed on a file's identity, and no test can tell each part of that key.

The lists that grow with the Bots in each folder's file:

1. `botFolderDenyPlan`: a Read deny of every other Bot's Claude project dir (2 to 4 key spellings each)
   in every spelling of `<bots config>/projects`.
2. `botFolderTempPlan`: Read, Edit and Write denies of every other Bot's temp key dir in each spelling
   of the temp root, and its sandbox denyRead and denyWrite. Each is one bwrap mount on Linux, so it is
   capped at `MAX_DENIED_TEMP_DIRS` (verify:bots-offline (q)).
3. `seatDenyPlan`, per seat: each home Bot's folder, each other room and each sibling seat.

The shared bots file grows only linearly (`botRootDenyWrites`). Three routes would make the lists one
rule each. None is built; each changes what a deny is said by, so each needs its proof on Linux and
macOS first:

- **A temp root and a Claude config dir per Bot, for the shell.** With `CLAUDE_CODE_TMPDIR=<temp>/<slug>`
  and `CLAUDE_CONFIG_DIR=<bots config>/<slug>`, the shared file says one sandbox denyRead and denyWrite
  of `<temp>/` and one denyRead of `<bots config>/`, and each folder adds one allow of its own two
  dirs. On macOS Seatbelt lets the allow win (measured for the projects dir, verify:rooms-offline (s)),
  which is the way round wanted here. On Linux, paths are literal (the sandbox skips globs), so
  nothing is lost there, but whether the sandbox binds an allowed path back inside a denied one
  (a tmpfs) is unmeasured. Proof: verify:bots-offline (k) (another Bot's task output unreadable by
  shell and Read, its own `$HOME` and `$TMPDIR` writable), (x) for the shell, (q) with a flat bwrap
  argument count, (z).
- **Read, Edit, Write, Grep and Glob.** A deny wins over every allow and has no "every Bot but this
  one" form, and a deny of the whole projects dir also stopped a session reading its own large tool
  output back (measured on 2.1.296). So the tools need either the per-Bot list as now, or one
  PreToolUse hook in the shared file that refuses a path under another Bot's key (worked out from the
  session's folder). That hook must fail closed, as the T3 guard's does. Proof: verify:bots-offline (x)
  (another Bot's transcript, subagent transcript, large tool output and memory unreadable, its own large
  tool output read back, with blockReadsOutsideWorkingDirectories off too), and a control that stops
  the hook, where the call must be refused, not let through.
- **Seats.** Only macOS needs the per-entry list: the bots settings re-allow the projects dir, and
  Seatbelt lets that allow win over a seat's deny of the same path (verify:rooms-offline (s), macOS 26,
  2.1.340). On Linux the projects dir's own deny already hides every entry (no bwrap argument;
  measured on 2.1.345), so the parent deny alone would do. On macOS the seat's sandbox would first
  have to stop inheriting that allow. Proof: verify:rooms-offline (s) with the home-wide deny removed,
  (r) for the tools and (c) for the cap.

## Routes (feature `bots`)

`/bots/new`, `/bots/new/<template|blank>`, `/bots/import`,
`/bots/hidden`, and flat `/bots/$slug/{edit,duplicate,delete,export}` beside the chat core's
`/bots/$slug`. Routines from templates and imports are always created paused.

## A new Bot's hello

**A new Bot's hello** (bot-kit `bots/intro.ts` `introHello`; bot-web `features/chat/FirstRun.tsx`):
a Bot made in the create form or from a template tile (not duplicates or imports) opens its home
chat on two of OpenBots' own rows, never model output and never a model turn: `hello` ("Hi, I'm
<name>." and, from a template, `BotTemplate.hello`: what it does, one first-person sentence) and
`start` (`BotTemplate.start`, or `BLANK_HELLO.start` for a blank Bot: one way to start). No question
card and nothing to answer, so a new Bot is never busy, "Has a question" or "waiting on you" before
the owner asks it anything (qa-fresh Q-32, Q-04): the roster previews the `start` line as
`scripted` (bot-kit roster `repliesAskYou` never counts it). Nothing is stored or sent:
`createBot({ …, intro })` records `BotState.intro` `pending` (the hello) or `skipped` (the form's
"Skip intro", default from Settings › New Bots › Intro chat, prefs `newBotIntro`: the chat opens
empty), and the hello is a pure function of that state, the install receipt's template and the
Bot's name, shown at once and kept above the thread's rows. It costs zero turns; the old intro
turn cost one, held open until its question card was answered. What its questions were for is
still reachable: USER.md (seeded from `persona.userTemplate`'s blanks) and MEMORY.md are edited
in the Bot's Memory page (`/bots/<slug>/memory`, "About you"), and the persona tells a Bot to
record what it learns there.

**Older Bots' intro turn.** Bots made before the hello got an intro TURN instead (status `sent`):
a message OpenBots wrote as the owner (first line `INTRO_MARKER`, `[open-bots intro]`; ids
`introIds(homeThreadId)`; the feed shows nothing for it and the roster never says "You: …"). One
a server restart or Stop cut off (bot-kit `introCutOff`: the chat's last run is an intro attempt's
and ended unfinished, nothing running, waiting or queued) gets "Restart intro" above the composer
(`~/lib/bots` `restartIntro`): `introMessage`, which says it is a restart, asks for the role and the
apps (honest per install: `IntroInput.appsHere` from what Connect apps reads, `introAppListed`,
`BotTemplate.withoutApps`) and asks no questions, with the next attempt's fixed ids
(`introIds(thread, 2…)`); a completed intro is never offered again. T3 refuses a rejected command
id for good, so a send T3 certainly didn't run (adapter `sendFailure` "refused" or "not-sent")
records its attempt in `BotState.intro.attempt`, and the next restart takes the attempt past both
that and the last intro run's. The fake agent's `intro` script answers that turn with a short
hello and its apps line (`{{intro.apps}}`).

## OpenBot, the first Bot (first-run UX)

**OpenBot, the first Bot (first-run UX)** (bot-kit `OPENBOT_TEMPLATE`, `bots/firstRun.ts`; bot-web
`features/bots/OpenBotStarter.tsx`, `features/chat/FirstRun.tsx`): the first time a computer's browser
lands on `/` or `/welcome` with the directory read, no Bots and a default model, it makes OpenBot
(template `openbot`: a general assistant, no apps required, no routines; not in the New Bot gallery)
and opens its chat; once per browser (prefs `welcome.openBotAt`), and only while the launcher has no
owner name (`GET /v1/owner`, set in Settings › General). The first run asks no names, so a deleted
OpenBot can come back by itself in a browser that never made one until a name is set there.
Home and setup wait quietly meanwhile ("Setting up OpenBot…"). It gets no intro turn: its first
messages are OpenBots' own feed rows (`first-run`, before the thread's rows), paced by
`FIRST_RUN_PACE` (300 ms, then 700 ms each): the hello (`hello`) → what it sees (`noticed`,
`firstRunNoticed` over `FirstRunFacts`: other Bots, connected and connectable apps, whether apps run
here; at most two sentences, only what those say) → the card of starter jobs (`jobs`,
`firstRunJobs`: an inbox job when Gmail is connected, a today job when Google Calendar is, else one
of them marked `needs` its app when it can be connected here, then research, planning and a regular
check, three in all, plus "I'll type my own"). A pick sends the job's message through ChatView's own
send, as the owner's first message; a job that `needs` an app opens Connect apps there instead;
the last choice focuses the composer. Keys A to D pick while the card is the last row and focus is
not in a text field. A message typed first ends it too (`skipped`). Progress is `BotState.firstRun`,
in the old name script's step spellings because the launcher's check accepts only those (`name` =
fresh, plays from the top; `bot-name` = the card has shown, a reload shows it at once with no
motion, the row's `entrance: false`; `done`), so an install stopped half-way through the old
script loads into the new one. A done script keeps the hello and what it saw; the card goes.
What it saw keeps the words it first showed: they are stored with the card's `bot-name` step
(`firstRun.noticed`, bot-kit `keepFirstRunNoticed`; a script stored before that keeps the words of
its next view), so a sent line never changes as Bots and apps come and go. While the feed is only
these rows it reads from its top (`features/chat/firstRunTop.ts`): on a short phone the hello stays
in view and the rest waits a scroll away. The bring-in offer (`features/bring-in/BringInOffer.tsx`,
the import's own card) shows as one more row (`bring-in`) under the card: on the computer only,
until it is answered; the owner's first message ends the script, not the offer. Once a reply has
completed it is one quiet line (`data-step="folded"`) that opens the card again. The answer ("Not
now", or something came over) is the launcher's, one for the install (`GET`/`PUT /v1/owner/bring-in`),
so another browser isn't asked again; `features/chat/firstRunImport.ts` also keeps it per Bot in this
browser (localStorage), which counts where the launcher has none (an answer from before the route:
the computer records it there on its next read), and keeps what came over, which shows as the Bot's
next bubble (`imported`) and again after a reload. Zero model
turns: the owner's first message is the first turn. Every other new Bot opens on its hello (above),
zero turns too. A Bot's question is the question
card unless it is an ACP form elicitation or its options would remember a permission (t3-adapter
`isPermissionRequest`: T3 ids an AskUserQuestion field by its question text, so words in it are no
evidence). QA: `node scripts/qa/ftux-e2e.ts [--t3-port 4971 --control-port 4972 --web-port 5371]
[--shots DIR]` (two private stacks, fake agent and fake Executor: landing, pacing, the card, reload
without motion, the job that needs Gmail, the last choice by tap and key, one tap = one message and
one reply, a typed message first, no replay). Test ids `first-run` (`data-bubble`),
`first-run-job` (`data-job`), `home-openbot`, `wizard-openbot`.

## Bring in from Claude Code and Codex

**Bring in** (docs/design/import.md; bot-kit `importer`, launcher `importApi.mjs`, bot-web
`features/bring-in`): the launcher's scan → bot-kit `planBringIn` → the `/bring-in` preview. Each
agent becomes a Bot through `createBot` (`trust: imported`, install source `import` with the
source key as `uri`, the consent digests, section "Claude Code" or "Codex", the normal default
permission level, no grants); instructions and personal memories become `memory/imported/*.md`
notes in the keeper (the primary Bot, else the oldest) with one MEMORY.md line each, written by the
launcher. Every success lands in the ledger (`<state>/control/import.json`) at once: a key whose
hash matches and whose Bot is still here is "brought in before", and Undo removes exactly a run's
Bots (while their bot.json is the installed one) and notes (while unedited). The first-run seam is
`BringInOffer` (`features/bring-in/BringInOffer.tsx`): `<BringInOffer onSummary={(markdown, outcome)
=> …} onDismiss={() => …} />`, reads nothing before its tap, renders nothing on a phone, and calls
`onSummary` once with bot-kit `bringInSummary(outcome)` after a bring-in. QA: `node
scripts/qa/bring-in-e2e.ts [--shots DIR]` (a private stack on fixture homes). Test ids `bring-in`
(`data-step`), `bring-in-look`, `bring-in-go`, `bring-in-preview`, `bring-in-bots`, `bring-in-note`,
`bring-in-skills`, `bring-in-tools`, `bring-in-looked`, `bring-in-outcome`, `bring-in-undo`,
`bring-in-undone`, `bring-in-offer` (`data-step`), `settings-bring-in`.

## The primary Bot

**The primary Bot** (research 25 §6.4 M1; bot-kit `bots/primary.ts`, bot-web `lib/bots/primary.ts`,
`features/chat/PrimaryOffer.tsx`): the roster row menu's Make primary / Remove primary (T3's
favourite star, computer only; a phone's state write can't change `primary`) writes
`BotState.primary` through `setPrimaryBySlug` (If-Match; every other star cleared first;
`primaryBotSlug` reads two the same everywhere). OpenBot is made starred (`newBotState`). A
primary Bot's home chat ends with OpenBots' own `offer` feed row (zero model turns, after OpenBot's
first run): the existing routine card for "Look ahead" (weekdays 08:30, source
`proposal:primary-look-ahead:<slug>`), saying what it does in one plain line
(`PRIMARY_OFFER_COPY.summary`) with its exact prompt folded under "What it sends each time" and no
runs line (the cap speaks only in the warning past it; teammates go by name, an id only beside a
name two share); Not now / the bubble's ✕ write `BotState.offers` (the offer
ledger: `not-now` until starred again, `dismissed` for good). Remove primary turns that routine off
with `setEnabled(false)`; starring again turns nothing on: the offer comes back and its Create turns
that same routine on (`setEnabled`, no second task, blocked while the cap's pause holds). QA: `node
scripts/qa/primary-e2e.ts [--t3-port 4711 --control-port 4712 --web-port 5111] [--out DIR]`
(private stack, fake agent, 33 checks). Test ids `row-action-primary`, `sheet-action-primary`, `roster-primary-star`,
`primary-offer`, `primary-offer-bubble`, `primary-offer-dismiss`, `proposal-not-now`.

## Memory, Files and Computer from the chat

**Memory, Files and Computer from the chat** (dogfood day one): the chat header's title menu (desktop Menu and the
phone's Drawer) ends with the Bot's own pages after All chats… (`ChatHeader.tsx` `TITLE_MENU_PLACES`, Bot settings'
icons; test ids `title-menu-memory`, `title-menu-files`, `title-menu-computer`; quiet-e2e part 1 checks both). The
panel's routine rows grow the name to its full width first and cut the when instead, never under 4.5rem (`routine-name`).

## The starter routine offer

**The starter routine offer** (dogfood day one; bot-kit `bots/starter.ts`, bot-web
`features/chat/StarterOffer.tsx`, `lib/starterRoutine.ts`): a Bot made from a template
(`install.source.kind` `template`) whose `suggestEnable` routine is still paused ends its home chat with
one `offer` row of OpenBots' own (zero model turns): "Morning brief is ready · Weekdays at 7:30 AM",
Turn on / Not now. Turn on saves the existing routine through `saveRoutine` (the dialog's path: the
template's time on the owner's clock, `checkDraft`, then `starterTurnOnBlock`'s checks: phone, model,
clock, the cap's pause, an interval past the cap) and the row says "… is on" with Open; Not now (and a
Turn on) write `starter-<routine id>` `dismissed` into `BotState.offers`, so it never comes back. QA:
quiet-e2e part 8 (Not now on Research Analyst survives a reload; Turn on on Deal Watcher, T3 enabled,
the launcher's clock record). Test ids `starter-offer` (`data-routine`, `data-state` offered|on),
`starter-offer-on`, `starter-offer-not-now`, `starter-offer-open`, `starter-offer-note`.

## Handoff deliveries go into a NEW side chat

**Handoff deliveries go into a NEW side chat** of the receiving Bot (an answer into a new chat of
the sender; `handoffWorker.mjs` `deliveryChat`, with the launcher's T3 session): after a detach T3
resumes a chat's earlier conversation, which the delivery's start check refuses. The home chat
shows a chip to that chat. Those chats are classified from the ledger (one folded Handoffs row in
Chats), every run in one is handoff-class whoever typed it (`runOrigin` with the ledger's named
`chats` list, which outlives the records' trim until the worker deletes the chat), a Bot takes
one handoff at a time across all its chats, a closed record's chats are archived once and pruned
past the newest 20 per Bot (or 29 days) through `chatsApi.mjs` `deleteBotChat` (one the owner
typed in is only archived), and Stop all interrupts their runs (`POST /v1/handoffs/pause {stopRuns:true}`).
The fake agent's `--resume` resumes like Claude and `/recall` shows what carried over (the
handoffs e2e uses it). Real check: `npm run verify:handoff-real [-- --home-turn fake]` (private stack, Haiku).

## Rooms

**Rooms** (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)" and its as-built): a room's files are
in `<state>/control/rooms/<slug>/` (the room host, `control/roomHost.mjs`, is their only writer);
each member has a seat, `<state>/rooms/<room>/<bot>/`, its own T3 project with persona copies,
ROOM.md and NOTES.md and NO `.mcp.json`, denied the projects dir, its siblings and other rooms in
its own `.claude/settings.json` and sandbox, and each entry of the projects dir by its own path (a
Seatbelt allow of the projects dir wins over a deny of the same path; at most
`MAX_DENIED_BOT_FOLDERS`, 500, the seat's own Bot first). A seat cut by that cap or by the Bot
folders' caps, or whose settings would be over the 2 MiB Claude reads (it ignores a larger file
whole, measured on 2.1.345; it gets the folder's lock-down instead, every tool denied), is in `seatIsolation.truncated` and the room host skips it with words. Every wake after a seat's first goes into a NEW chat of
the seat (T3 resumes a chat's native conversation after a detach). A seat's CLAUDE.md imports
nothing the seat can write: the room host reads NOTES.md into each wake's envelope, and a link in a
seat's folder refuses the wake. Two turns in a row whose tokens can't be read pause the room; T3
records none for ACP providers (the fake agent included), so QA's launcher sets
`OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW` (dev mode only). The handoff worker and the rules
answerer never touch a thread under the rooms root. Claude Bots only. QA: `npm run verify:rooms-offline` (its Bots temp root, the sandbox's sockets, in a short private dir of its own; Ctrl-C cleans up),
`npm run verify:rooms-isolation` (one real Haiku turn, a private stack),
`node scripts/qa/rooms-e2e.ts [--t3-port 4987 --control-port 4988 --web-port 5387] [--out DIR]` (the
production build first; the fake agent runs `[@Name] /command` lines of a room message).
As a team (research 25 §6.5): 2-6 Bots (`MAX_ROOM_BOTS` in bot-kit `rooms/router.ts` and
`roomSeats.mjs`, `maxBots` in `GET /v1/rooms`); `@everyone`/`@all` wakes every member, the lead last
(`scanMentions`); bot-kit `roomWakes` is the one rule for who a message wakes (a leading quote's
`@Name` never routes; `replyTo`, a member's reply, wakes only its Bot unless the owner mentions
someone); Settings' Pause handoffs refuses members' blocks too (read fail closed); each wake's
envelope has `<since-N>`, what the room said after the seat's `seenThrough` (8,000 characters, oldest
cut first). Room rows carry the chat's `message-toolbar` (`message-quote` says Reply) and your bubble
a `bubble-quote`; nothing sits under a room's composer (no cost line: calm UI);
New group chat (`/rooms/new`, a dialog over the page that opened it) keeps the `new-room-*` ids; its legend is `new-room-bots-legend`, the first Bot picked is the lead. The fake agent's `/since` echoes its catch-up.

## QA

`node scripts/qa/bots-lifecycle.ts [--web-port N] [--control-port N]` runs create →
edit → export → import → duplicate → rename/hide → a failed create's rollback → a doctored
bot.json (no copy, export or blind save) → delete through the UI on :4773 with the fake
provider and checks T3, folders and state (cleans up after itself);
Sharing (v0.5 I4): `node scripts/qa/sharing-e2e.ts [--web-port 5281 --t3-port 4881 --control-port 4882] [--shots DIR]`
on a private stack with the built web app (27 checks, GitHub's key API stubbed in the browser
over CDP: never a real request): knowledge files (bundle `files{}`, digests in `spec.files`,
installed under `knowledge/`, BotState `install.baseFiles`, exported again only while they match),
SSH signatures (bot-kit `bots/signature.ts`; "Key listed on @x's GitHub" only when GitHub's list of
x's signing keys has the key; `install.signer`; `openbots sign <file> [--key] [--github]` needs
OpenSSH 8.0+), the outcome template cards, and a BotMRR / OpenMausBot team (bot-kit
`bots/mausbot.ts`: one ordinary share file per member through `parseImport`). The adapter's
`createBotFlow` takes plain `knowledge/…` files on create only (`isKnowledgeFile`). Test ids:
`import-signature` (`data-status`, `data-github`), `import-signer`, `import-knowledge(-file)`,
`import-team`, `import-team-member`, `import-not-imported`, `template-does` (a row's
`template-create-<id>` has `data-runs` and `data-apps`).
`node scripts/qa/bots-screens.ts --out DIR` screenshots the gallery, create form, import preview
and delete dialog at the three sizes in both themes in one paired session.
Scale: `node scripts/qa/bots-scale.ts --count N --extra-threads K --out <scratch>/scale.json`
seeds real Bots without turns (`--cleanup <manifest>` removes them);
`node scripts/qa/bots-perf.mjs --slug <bot>` times the new-Bot form and a chat (full load and
in-app) until shown and until the main thread is quiet.
Hello: `node scripts/qa/bots-intro-e2e.ts [--t3-port 4951 --control-port 4952 --web-port 5351] [--shots DIR]`
runs a new Bot's hello end to end on a private throwaway stack with this checkout's fake agent (it
copies the dev install's sandbox tools in, as `rules-e2e.ts` does): a blank Bot and a template Bot
open on their two lines with no question card and no waiting badge, `BotState.intro` stays
`pending`, a reload shows the same, the owner's first message is the first turn (T3 has no message
in a template Bot's chat), Skip intro opens empty, 41 checks; `--shots` takes three template Bots'
first screen at 1440×900 dark and 390×844 light. It checks the
form's provider before every Create (the default may be the real `claude-bots`). Restart intro and the delete cleanup:
`node scripts/qa/lifecycle-cleanup-e2e.ts [--web-port 5211 --t3-port 4811 --control-port 4812]` on a
private throwaway stack whose launcher serves the built web app (40 checks; the intro shows no chip
since simplify-v04 change 2, so a restarted intro is told by its new question card). Test ids: `intro-cut-off` (`data-attempt`), `intro-restart`,
`delete-transcripts`, `delete-kept`, `bot-intro`, `skip-intro`,
`skip-intro-note`, Settings `new-bot-intro`, chips `event-chip` (`data-icon`); a failed send is an error toast (T3's: `[data-slot=toast-viewport] > [data-position][data-type=error]`) with Retry (`[data-slot=toast-action]`).
