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

A Node client for scripts (`withT3Script`): launch/send, follow/`recordThread`, approvals (`accept`/`acceptForSession`/`decline`/`cancel`), answers, secrets, `detachSessions`, `restartIdleSession` (bot-web's, below), `threadRecordUsage` (T3's full thread record, as `usage.backfillAtom` reads it), `liveWindow` (what a client's bounded snapshot holds), `listThreads`, `deleteThread` (QA cleanup), provider instances (`upsertLocalAcpInstance`), QA routines (`upsertRoutine`, `runRoutineNow`); and `watchShell(options, { onItem, onOpen, signal })` for long-lived watchers (the launcher's push notifier): the live shell as `ShellItemView`s with promise lookups (`pendingPreview`, `runRoutineId`, `routines`), `orchestration:read` only

### `@open-bots/t3-adapter/policy`

The chat's approval policy in one place (pure, our plain types only): which card a connector call gets and when "Allow this session" is allowed. The adapter's command gate and bot-kit's cards both call it

### `@open-bots/t3-adapter/editGrant`

"Allow edits this session" for a Claude Bot: the per-session grant that answers that session's later file-change cards with Allow once (FOUNDATION.md §11k)

### `@open-bots/t3-adapter/voice`

Dictation: T3's voice-input controller unchanged, and `makeVoice`, the server's speech-to-text as plain types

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
`bots.ts` (Bot workspaces, the bots instance, `restartIdleSession`: a quiet thread's next turn starts a new session), `usage.ts` (plan windows `planAtom`, usage summary `summaryAtom`, one thread's runs and turn tokens `threadAtom`, its older runs paged from history `historyAtom`, every run and turn with tokens from T3's full thread record `backfillAtom`; the pure parts in `threadUsage.ts`), `computer.ts` (a thread's server-browser tabs `computerAtom`, `streamAccessAtom`, `connectStream`, `framePainter`), `search.ts` (T3's cross-chat message search `messagesAtom(env, query)`: a word of 3+ letters (T3 searches nothing shorter), cut to 200 characters, at most 50 matches, ONE per thread in T3's rank (whole words, then the person's messages), each with its `messageId` (the chat opens on that row), `quality` and `hits`; `messageSearchQuery`), `commands.ts`. bot-web makes one client, `t3` in `~/connection/client.ts`:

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
