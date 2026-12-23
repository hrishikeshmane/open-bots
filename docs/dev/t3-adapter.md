# The T3 adapter

How `packages/t3-adapter`, the one importer of `@t3tools/*`, wraps T3's client packages for the rest of OpenBots.

T3 lands ~50 commits a day; its client packages are an internal API. `packages/t3-adapter` is
the one place that knows them, so a T3 bump is fixed there and nowhere else ("make the adapter's
typecheck and tests pass"). It owns the Effect layer wiring and maps T3 objects to **our plain
types** (`src/types.ts`: copies, ISO timestamps, T3 union values kept as `string` so new values
flow through instead of breaking a switch, `unknown` fallbacks like `RoutineSchedule`).

## Imports

### `@open-bots/t3-adapter`

`makeT3Client(host)`, `runT3Command`, plain types, `resolveVersionSkew`, `stripPairingSecretsFromUrl`, constants

### `@open-bots/t3-adapter/types`

The plain types only (safe in bot-kit: no runtime code)

### `@open-bots/t3-adapter/ids`

T3's ID brands (`EnvironmentId`, `ThreadId`, …), e.g. for bot-kit schemas

### `@open-bots/t3-adapter/checks`

T3 limits/validators for contract tests (e.g. routine schedules)

### `@open-bots/t3-adapter/script`

A Node client for scripts (`withT3Script`; `connection` in its options opens each connection, which is how the launcher checks who is at the other end before a credential is written, `checkedTransport.ts`): launch/send, follow/`recordThread`, approvals (`accept`/`acceptForSession`/`decline`/`cancel`), answers, secrets, `detachSessions`, `restartIdleSession` (bot-web's, below), `threadRecordUsage` (T3's full thread record, as `usage.backfillAtom` reads it), `liveWindow` (what a client's bounded snapshot holds), `listThreads`, `deleteThread` (QA cleanup), provider instances (`upsertLocalAcpInstance`), QA routines (`upsertRoutine`, `runRoutineNow`); and `watchShell(options, { onItem, onOpen, signal })` for long-lived watchers (the launcher's push notifier): the live shell as `ShellItemView`s with promise lookups (`pendingPreview`, `runRoutineId`, `routines`), `orchestration:read` only

### `@open-bots/t3-adapter/policy`

The chat's approval policy in one place (pure, our plain types only): which card a connector call gets and when "Allow this session" is allowed. The adapter's command gate and bot-kit's cards both call it

### `@open-bots/t3-adapter/editGrant`

"Allow edits this session" for a Claude Bot: the per-session grant that answers that session's later file-change cards with Allow once (FOUNDATION.md §11k)

### `@open-bots/t3-adapter/copy`

The server's own words as OpenBots says them (pure, no imports): `serverCopy`, `serverSentence`, `serverNote`, and the one rule for the server's sender line a reply may repeat (`withoutSenderNote` for the feed, the sidebar, an export and everything the launcher relays; `withoutSenderNoteSnippet` for a search snippet, used by bot-kit `messageResults`)

### `@open-bots/t3-adapter/voice`

Dictation: T3's voice-input controller unchanged, and `makeVoice`, the server's speech-to-text as plain types. `VoiceRecorder` is ours: `record(options?)` fits T3 v0.1.15 (`record({ forDuration })`, a five-minute cap) and T3 main (`record()`, no cap); `VOICE_RECORDING_LIMIT_SECONDS` is T3's cap read from its module, or `null` where T3 has none

### `@open-bots/t3-adapter/fixtures`

`replayThreadStream(stream, upTo?)` and `replayMismatch(stream, finalJson)` over a `recordThread` recording; same `ThreadView` as `t3.thread.viewAtom`

### `@open-bots/t3-adapter/shared/<x>`

Re-exports of `@t3tools/shared/<x>` for bot-ui's T3 copies

### `@open-bots/t3-adapter/client-runtime/<x>`

Re-exports of pure `@t3tools/client-runtime/<x>` modules for bot-ui's T3 copies (`sync-ui` rewrites their imports to these)

One file per area, each a `make<Area>(rt)` factory composed by `makeT3Client` (`src/client.ts`):
`runtime.ts` (layers, platform, persistence over a tiny `T3Host`), `servers.ts` (list, pair,
retry, remove, server info, version skew), `shell.ts` (`ProjectSummary`/`ThreadSummary`,
attention inputs), `thread.ts` (summary, `viewAtom`, the chat read model `chatAtom` via `chatView.ts`, and the chat commands), `files.ts`, `routines.ts`,
`bots.ts` (Bot workspaces, the bots instance, `restartIdleSession`: a quiet thread's next turn starts a new session), `usage.ts` (plan windows `planAtom`, usage summary `summaryAtom`, one thread's runs and turn tokens `threadAtom`, its older runs paged from history `historyAtom`, every run and turn with tokens from T3's full thread record `backfillAtom`; the pure parts in `threadUsage.ts`), `computer.ts` (`framePainter`, which paints a Bot's screen frames as the launcher streams them), `search.ts` (T3's cross-chat message search `messagesAtom(env, query)`: a word of 3+ letters (T3 searches nothing shorter), cut to 200 characters, at most 50 matches, ONE per thread in T3's rank (whole words, then the person's messages), each with its `messageId` (the chat opens on that row), `quality` and `hits`; `messageSearchQuery`), `commands.ts`, `firstConnection.ts` (below). bot-web makes one client, `t3` in `~/connection/client.ts`:

```ts
const shell = useAtomValue(t3.shell.atom(environmentId));          // ShellView
const result = await runCommand(t3.routines.upsert, { environmentId, title, prompt, … });
if (!result.ok) toast(result.error);
```

**Adding a slice**:
1. Add our plain types to `src/types.ts` (never re-export a T3 type; brands come from `ids.ts`).
2. In the area file, map client-runtime atoms with `Atom.make((get) => toView(get(…)))` (use
   `Atom.family` per environment, and a constant atom for `null`), and wrap commands with
   `wrapCommand(atomCommand, toInput, fromResult)` so callers get `CommandResult`. Shared
   client-runtime families live in `rt.core` (create new ones there, once).
3. Expose it from `makeT3Client`, export new names from `src/index.ts`, and add a test of the
   mapping next to it (`src/*.test.ts`, fixtures cast `as never`).
4. Pure helpers a Node script needs go in a file without client-runtime imports (like
   `providers.ts`, `botsInstance.ts`), because scripts run under Node's type stripping.

## Commands before the first connection

A page paints from the cache before it is connected, and T3 fails a command without a session at
once. `firstConnection.ts` wraps the registry's `run`, which every environment command goes through:
while a server's first connection is being made, the command waits, then runs once. It has sent
nothing before that, so there is nothing to repeat.

- It waits `FIRST_CONNECTION_MS` (15 s) at most, then fails with T3's own error. Once a try has
  failed, the limit counts from the start of the connection, so with the server down later presses
  fail at once. It never waits for a connection that was there and dropped, nor while offline, blocked
  or turned off.
- Queries and subscriptions wait on their own (T3's atoms), as before.
- A check made right before a command must not be older than the wait: do it after
  `t3.servers.firstConnection` (the approval gates, an edit's Allow asked of the launcher, and a Codex Bot's folder check do).

## The orchestration cache

T3's client runtime reads and writes an `EnvironmentCacheStore` (shell, thread and server-config
snapshots) so a reload paints from disk and the socket resumes from the cached cursors. `T3Host`
takes an optional `indexedDB` (bot-web passes `window.indexedDB`); without one (Node scripts,
tests) the store keeps nothing and every load resynchronizes from zero.

- `cacheDatabase.ts`: our own IndexedDB database, `openbots:orchestration-cache`, two stores
  (`payload`, and `meta` with each entry's size and last use). `CACHE_DATABASE_VERSION` names the
  layout: a different version deletes the database or drops its stores.
- `environmentCache.ts`: the store over it, ported from T3 mobile's cache store, writing T3's own
  cache records (T3 decides whether a record still decodes; a corrupt one is dropped). The thread
  format is T3's compact one. VCS refs and favicons are not cached.
- Bounds (`CACHE_LIMITS`): 200 threads, 32 MiB in all, 512 KiB per thread snapshot. A snapshot over
  its cap is not kept and its older copy goes. After each save the least recently used threads (saved
  or opened) go first. The shell and server config count toward the total but are never evicted.
- Nothing fails: no IndexedDB, a blocked or slow open (3 s), quota, a corrupt record all read as
  no cache. A database that will not open stays off for the page's life.
- A page kept in the back/forward cache (or frozen) while its open of the database is outstanding
  holds that open, and an upgrade it began, for as long as it stays there: Chrome serves every later
  open of the database, in every page, behind it. So an open is asked only while holding the Web Lock
  `openbots:orchestration-cache:open`, kept until the browser answered it in this page (the next
  page's wait for the lock has Chrome evict a page in the back/forward cache that holds it, open and
  all), and a page put away (`pagehide` with `persisted`, `freeze`) aborts an upgrade under way and
  closes its connection (a write whose transaction began still lands; one still waiting for the
  database is skipped, as any failed save is); the next call after the page is back opens again
  (`scripts/qa/cache-bfcache-e2e.ts`).
- Which browsers get the lock: those with Web Locks (`navigator.locks`: Chrome and Edge 69, Firefox
  96, Safari 15.4). The lock code needs nothing newer than the lock itself (no `AbortSignal.any` or
  `AbortSignal.timeout`); without `AbortController` the wait still ends at 3 s and a late grant opens
  nothing. A browser without Web Locks, or one whose lock request throws or refuses, opens without the
  lock, as before it; only a real open failure turns the cache off. That Safari and Firefox evict a
  page in the back/forward cache on lock contention, as Chrome does, is not proven: if they don't,
  a load gives up at 0.5 s as before, and the lock wait ends at 3 s (the cache is then off for that
  page, as after any open that slow).
- It clears with the server: T3's registry calls `clear` when a server is removed, which is what
  Forget, Disconnect this browser and a phone's Sign out do. Deleted chats go by `removeThread`.
- It asks the host before every read and write: `T3Host.mayKeep(environmentId)`. While that says
  no, a load finds nothing and deletes the server's rows, and a save writes nothing. bot-web's rule
  is `connection/keptData.ts`: no once the server refused this browser's session, and no after
  `KEEP_DAYS` (7) without a connection the server accepted. `connection/keptDataGuard.ts` watches
  every saved server's connection: an accepted one is written down, a refused one (live, or on the
  first try after a load) calls `t3.servers.dropCache` and drops the Bot directory and the
  remembered names and looks. The Bot directory asks the same rule (`docs/dev/bots.md`), and
  `useServerHealth` keeps reading `unauthorized` for a signed-out server that is out of reach, so
  the signed-out screen shows instead of an empty app. A browser cannot learn it was signed out
  while its computer is unreachable: `KEEP_DAYS` bounds that.
- Safety rule: an open approval, question or secret request the server has not confirmed is never
  answerable. Until a thread's state is `live` (`chat.sync.status`), `chatView.ts` leaves its open
  requests out of the chat view: no card, no dock entry, no answerable row. Answered requests keep
  their outcome rows. `chatView.test.ts` "open requests the server has not confirmed" pins it.

bot-web's Bot list is its own: the launcher's listing (`GET /v1/bots`) and each bot.json, joined
in `lib/bots/directory.ts`. Neither is in this cache: bot-web keeps the last of each itself and
starts from them (`docs/dev/bots.md`, "The directory an earlier page load kept"), so the roster
shows its Bots before the launcher answers.
