# Architecture

How the code is layered, what may import what, the seams to know in each package, where a new
feature's parts go, and what is wrong with the structure today, ranked. Folder by folder: [repo-layout.md](repo-layout.md).

## The layers

```
             apps/bot-web          apps/bot-mobile        apps/desktop
             (React, the browser)  (React Native)         (Electron: a window on the launcher)
                  |      \             |                        |
                  |    packages/bot-ui |                        | HTTP only
                  |    (T3's UI copies)|                        |
                  |      /             |                        v
             packages/bot-kit  (pure TS: the domain)  <---  apps/openbots  (the launcher, plain .mjs)
                  |                                         loads bot-kit through src/kit.mjs
             packages/t3-adapter  (the only importer of @t3tools/*)
                  |
             vendor/t3code  (T3 Code, pinned, never edited)
```

`packages/connectors-mcp` (a Bot's MCP adapter in front of Executor) and `packages/fake-agent`
(the scripted test provider) sit beside bot-kit: the launcher starts them as processes.

## What may import what

`npm run check` enforces each line below: `scripts/check-t3-imports.mjs` the first,
`scripts/check-layers.mjs` the rest (its `RULES` table carries the same reasons). A break fails the
check; a break that has to stand for now goes in its `KNOWN_BREAKS` with a reason, and the check
fails again once that entry no longer matches anything, so the list only shrinks.

| Rule | Where | Why |
| --- | --- | --- |
| Only `packages/t3-adapter` imports `@t3tools/*` or `vendor/t3code` | everywhere | a T3 bump is fixed in one package |
| A package never imports an app (one known break: connectors-mcp's `cli.ts` uses the launcher's check of who holds the vault's port) | `packages/*`, tests too | shared code moves down, never up |
| No React, no Node built-ins, no bot-ui; from the adapter only `types`, `ids`, `policy`, `editGrant`, `checks`, `copy` (pure text, no imports) | `packages/bot-kit` (tests may use Node and fixtures) | bot-kit runs in the browser, on the phone and in the launcher; its tsconfig has no DOM lib, so DOM globals fail its typecheck |
| From the adapter only `types`, `shared/*`, `client-runtime/*`, `voice`; never connectors-mcp or the fake agent | `packages/bot-ui/src` | bot-ui draws what it is given; it never holds the client that talks to the server |
| No React, no bot-kit, no bot-ui | `packages/t3-adapter/src` (its contract tests may reach bot-kit by path) | the adapter is the bottom layer |
| Only `checkedTransport.ts` imports `ws`, only `script.ts` imports that, and neither the web app nor the phone app imports `t3-adapter/script` | `packages/*`, `apps/bot-web`, `apps/bot-mobile`, tests too | the launcher's WebSocket client takes a connection it has checked; it belongs in no app's bundle |
| Only its own files and Node | `apps/openbots/src`, `bin` | the launcher ships with no dependencies; shared TypeScript arrives through `src/kit.mjs` |
| Only its own files | `apps/desktop/src` | the desktop app talks to the launcher over HTTP |
| Web and phone share only packages, and neither imports the desktop app or the launcher; the phone never imports bot-ui | `apps/bot-web/src`, `apps/bot-mobile/src`, tests too | bot-ui is DOM components |
| A feature never imports `app/router` | `apps/bot-web/src/features`, tests too | the router imports every `register.ts`: a cycle |
| `lib/` and `connection/` never import a feature | `apps/bot-web/src` | they sit under the features |
| No runtime import cycle (type-only and dynamic `import()` left out) | `apps/*`, `packages/*`, tests excluded | a cycle works only until one side reads the other while the modules load; break one with a leaf file both import |

## The seams to know, package by package

Each package has a few boundaries that matter more than the rest: what holds state, what is
pure, and which way calls go. Each rule below names the check that enforces it. A rule with no
check is not listed.

**`packages/t3-adapter`**
- It is the only package that talks to T3 Code. Everything else gets plain view types from it.
  Never import `@t3tools/*` or `vendor/t3code` anywhere else (`scripts/check-t3-imports.mjs`).
- It is the bottom layer: no React, no bot-kit, no bot-ui (`check-layers.mjs`).

**`packages/bot-kit`**: pure TypeScript, one folder per area. An area's `index.ts` is its
entry (`@open-bots/bot-kit/<area>`).
- No React, no Node built-ins, no bot-ui. From the adapter it may import only `types`, `ids`,
  `policy`, `editGrant`, `checks` and `copy` (`check-layers.mjs`; the tsconfig has no DOM lib, so
  a DOM global fails typecheck).
- An area's leaf files never import its `index.ts`. The entry re-exports the leaves, never the
  other way round (`check-layers.mjs` fails on any runtime import cycle).
- `chat/feed.ts` is the one stateful part of the chat: `createBotFeedDeriver` is a closure over
  its caches, and its full derive and its streamed-reply patch both read them. The other files
  are pure and imported by it: `feedRows.ts` (the row and option types), `feedRules.ts` (the
  cards' words and small rules), `feedChanges.ts` (the checks that pick the patch over a full
  derive), `feedParts.ts` (rows built without a cache) and `feedOutcomes.ts` (the outcome lines'
  words). The patch must equal a full derive (`feed.incremental.test.ts`; run it with
  `OPEN_BOTS_FEED_SEEDS=all` after a change to any of the six files).
- `control/` is the launcher's client: one `Transport` (`transport.ts`), one file per route
  area, and every answer decoded (`decode.ts`). A wrong shape becomes a refusal at the boundary
  (each area's decode tests).
- `readiness/index.ts` builds the readiness report from its checks. Its leaves are
  `connection.ts` (the connection words), `reportTypes.ts` (the report's shapes), `warnings.ts`,
  `serverLinks.ts` (the linked-servers check), `setAside.ts` (a settings file set aside),
  `mcpOptIns.ts` and `runBlocker.ts`; the entry imports them (`check-layers.mjs`
  fails on a leaf that imports it back).

**`packages/bot-ui`**
- It holds whole copies of T3's web components, wrapped and never edited (the "bot-ui copies"
  step of `npm run check`, `sync-ui.mjs check`).
- It draws what it is given. From the adapter it may import only `types`, `shared/*`,
  `client-runtime/*` and `voice`, never the client that talks to the server (`check-layers.mjs`).
- `src/styles/theme.css` holds the type scale: every text size is a rem token named by its px at
  the browser's default (`text-13`), and line heights take the spacing scale. No px text size or
  line height in bot-web or bot-ui (`scripts/test/type-scale.test.mjs`; the scale itself,
  `theme.typeScale.test.ts`). It also holds the `touch:` variant (a phone's width or any coarse
  pointer) and `finger:` (a coarse pointer from 768 px): 44 px sizes and hit areas key on them,
  never on `max-md:` alone (`scripts/test/touch-sizes.test.mjs`). The design note is
  [calm-ui.md](../design/calm-ui.md) §5. Motion is tokens too: every duration, delay and curve is
  a `--duration-*`, `--delay-*` or `--ease-*` there (`duration-(--duration-enter)`, `ease-out`,
  `var(--duration-exit)`), never `duration-200`, `delay-[600ms]`, a raw `350ms` in CSS or a
  hand-typed `cubic-bezier(…)`; a curve written out as a fallback must equal a token's value, and
  an exit is never slower than its enter (`scripts/test/motion-tokens.test.mjs`).

**`apps/bot-web`**
- A feature is `src/features/<id>/` with its `register.ts`. A feature never imports
  `app/router`, which imports every `register.ts` (`check-layers.mjs`).
- `src/lib/` and `src/connection/` sit under the features and never import one
  (`check-layers.mjs`). What two features share moves into `src/lib/` or bot-kit.
- Web and phone share code only through packages, and the phone never imports bot-ui
  (`check-layers.mjs`).
- A hold read off the clock in render (`now < at` keeps something back) wakes through
  `useWakeAt` in `src/lib/wakeAt.ts`, which arms its timer again until the time has passed; a bare
  `setTimeout` keyed on `at` can fire a moment early and never fire again. The chat's typing hold
  and self-answer hold use it (`wakeAt.test.tsx`, `typingHold.test.tsx`,
  `selfAnsweredHold.test.tsx` fail with a single early timer).
- The composer's field is not React-controlled (`features/chat/Composer.tsx`): typing puts the text
  there, and the app writes `element.value` only when the text it holds differs (a send, a menu
  pick, a draft, dictation), as the browser's own edit while you are in the field so undo steps
  back over it whole. Never add `value={…}` back: React then rewrites the field's text child on
  every key, which restyles the whole composer (`Composer.render.test.tsx` "typing cost" and "the
  browser's own undo history").
- A page split into its own chunk is made with `chunk(load)` (`features/chat/chunk.tsx`), never
  `lazy` alone: once the router has loaded the chunk, the page draws in the shell's first commit
  (`chunk.render.test.tsx`; plain `lazy` fails "draws a page whose chunk the router has loaded in
  the first commit"). The chat pages and the Bot panel (`features/details/lazyPanel.tsx`) use it;
  what a page load fetches at the start is pinned by `scripts/test/web-entry.test.mjs`.
- A scroll the app makes for a person travels through bot-ui `scrollTravel()`
  (`lib/inputModality.ts`): smooth after a pointer press, at once after a key or under reduced
  motion (`inputModality.test.ts`).

**`apps/openbots`** (the launcher): plain `.mjs`, its own files and Node only
(`check-layers.mjs`). Shared TypeScript arrives through `src/kit.mjs`, the only file that reaches
into the checkout's packages (`test/kit.test.mjs`; its exceptions name single dev-only files).
- **The command:** `bin/openbots.mjs` reads the options and picks a group. Each group in
  `src/cli/<group>.mjs` takes the one `cli` object from `src/cli/context.mjs`. What every
  command prints is pinned byte for byte (`test/cliOutput.test.mjs`). Its one static import is
  `src/setupInterrupt.mjs` (a setup's Ctrl-C from the first moment: a static import list is all
  read before any of it runs); the rest is loaded after it with `await import`, and so is anything
  added (`test/setupInterrupt.test.mjs`).
- **The control API:** `control/server.mjs` holds the route table and the checks every request
  passes (loopback, Host, Origin, bearer, scope). Handlers live in `control/<area>Api.mjs` as
  `<area>Routes(deps)`, and scopes in `control/scopes.mjs`. Every route of every area refuses a
  caller without the bearer, or outside its scope (`test/controlRouteAreas.test.mjs`).
- **The workers** (`control/handoffWorker.mjs`, `channels/host.mjs`, `computer/host.mjs`): each is
  one closure over one tick's state, and its pauses, holds and refusals depend on the order of
  calls inside it. Keep the closure whole. What it reads without that state lives in leaf files
  (`handoffBots.mjs`; `boundBots.mjs` and `hostFiles.mjs`; `hostArgs.mjs`, `runLock.mjs` and
  `pageChecks.mjs`). The channels code never reaches the rules, grants, handoffs, rooms or
  route-table modules (`test/channels-routes.test.mjs`). Every writer of watched state marks what it wrote, and the
  modules that may write it are listed with their raw writes (`test/changed.test.mjs`).
  The Slack gateway (`channels/gateway.mjs` `handleMessage`) journals DMs in the order they came:
  a DM may wait on Slack (who its sender is, its files), but its line is written after the line of
  the DM before it. Anything that awaits before the journal's `append` keeps that
  (`test/channels-gateway.test.mjs` "journals DMs in the order they came").
- **The launcher's one thread:** every Bot's permission check waits on it, so nothing slow runs on
  it. While it serves, the server's CLI runs on a spawn, not `spawnSync`: the launcher's own session
  (`limits/t3.mjs` `cachedSession`, its `token()` a promise; only `close()` revokes synchronously,
  as the launcher stops; `test/launcherSession.test.mjs`), the
  phones' and browsers' credentials (`remote/deviceSessions.mjs`; `test/deviceSessionsAsync.test.mjs`),
  and Codex's sandbox trial (`control/codexBotsConfig.mjs` `ensureCodexBotsConfigAsync`;
  `test/codexTrialAsync.test.mjs`). A pass that writes many guarded files uses `fsguard.mjs`
  `writeManagedAsync`: the same steps as `writeManaged` (the data fsync'ed before the rename that
  names it, the folder checks before and after), only the wait for the disk is off the thread, and
  two writes of one file land in the order they were called (`test/fsguardAsync.test.mjs`; the
  Codex folder configs use it, `test/codexFolderConfigsAsync.test.mjs`). Never drop the fsync. The
  synchronous forms stay for the scripts and the offline suites. Log rotation (`logRotate.mjs`
  `rotateLog`, a promise) copies the live log a chunk at a time off the thread, then one last pass
  that keeps it and the truncate; only a line written between that last empty read and the
  truncate is lost (`test/logRotate.test.mjs` checks each lost line against that gap).
- **A lookup the launcher starts on its own never holds its exit:** Node's `dns.lookup` is
  getaddrinfo in libuv's thread pool, and a process's exit waits for every thread pool job in
  flight (an aborted request or an unref'd socket included), so on a network whose DNS never
  answers one pending lookup kept `openbots stop` waiting 10 s and more. The app icon fetch
  (`control/executorIcons.mjs` `iconFetch`, the one lookup a page starts) resolves through
  `boundedLookup.mjs`: the DNS servers asked on the event loop (c-ares) with one 5 s deadline, the
  system's lookup again when DNS fails fast (no such name, no server), never after the deadline (`test/iconLookup.test.mjs`). So
  do the safety lookups that connect only to an address they checked (`boundedLookupAll`): the
  Bot's computer proxy (`computer/proxy.mjs`), an ntfy push and the ntfy server check
  (`notify/ntfy.mjs`, `notify/config.mjs`), a Web Push (`notify/webpush.mjs`, in the launcher and the
  notifier worker), all through `notify/egress.mjs` `resolveServer` and `pinnedRequest`, and Slack
  and Telegram (`channels/egress.mjs` `resolveSlackTarget`, `telegramRequest`: both gateways, Socket
  Mode, the launcher's token checks): what is checked is what is reached, whichever lookup answered
  (`test/boundedLookupCallers.test.mjs`, `test/pinnedLookupCallers.test.mjs`). A custom app's URL
  (`control/executorApps.mjs` `validateSourceUrl`, `control/customApps.mjs` `checkRemoteUrl`) is
  reached later BY NAME by Executor or the app's code, through the system's resolver (a hosts-file
  answer DNS does not give), so it keeps the system's answer: the same `dns.lookup` asked in a
  short-lived child process (`childLookup.mjs`; an exit never waits for a child), killed at a 15 s
  deadline and when the launcher exits; no answer in time is refused (`dns_failed`), never read as
  "no such name" (`test/childLookup.test.mjs`). `resolveServer`'s own default is still the system's
  lookup in the process: every caller above passes its own.
- **Never run `git` to answer what files say:** `paths.mjs` `gitCheckoutAbove` finds a checkout
  from its `.git` dir or `gitdir:` file. On a Mac without Apple's command line tools `git` is a
  stand-in that opens an install dialog, and every `openbots` command asks this
  (`test/paths.test.mjs` "… read from its files with no git on PATH").
- **The Bots' settings and sandbox:** `control/botsSettings.mjs` writes the Bots' Claude
  settings. Its fixed lists (`botsPolicy.mjs`), rules (`botsRules.mjs`) and merge
  (`botsSettingsMerge.mjs`) are pure; `botsSettingsState.mjs` reads its own files, and
  `botsProviderInfo.mjs` gathers what `GET /v1/bots-provider` shows (reads only). `control/sandbox.mjs` finds and trusts
  the sandbox tools; the Bots' environment names are `sandboxProviderEnv.mjs`, and the verify
  suites' check that a command ran in the sandbox is `sandboxProbe.mjs`.
  `ensureBotsSettings` runs inside `paths.mjs` `withCanonicalPaths`: each path is resolved once in
  that synchronous pass and the answers are dropped when it returns, so nothing async may run
  inside it (it throws on a promise: `test/canonicalPaths.test.mjs`). The launcher runs that pass in
  a worker thread (`botsSettingsThread.mjs`; [bots](bots.md)). The settings stay under the
  2 MiB Claude reads: a lock-down past it, a constant last resort under 8 KiB when even the minimal
  lock-down does not fit, and a new Bot refused at 400 ([bots.md](bots.md#how-many-bots-the-bound-the-refusal-and-the-lock-down)).
  Every T3 tool is classified (`test/t3Tools.test.mjs`), and what a Bot can reach is proven by
  the offline safety suite (`npm run verify:*`, [verify-suites.md](verify-suites.md)). A change
  here keeps that suite at its full count.
- **The environment from a file:** `service.env` and `config/host.env` reach the launcher's
  environment only through `serviceEnv.mjs` (`applyServiceEnv`, `applyHostEnv`, both through its
  `applyEnvFile`), which reruns the loopback proxy guard after the variables are in, so a proxy
  set in a file never gets this computer's own calls (`test/service.test.mjs`). Never copy
  `NAME=value` pairs into `process.env` another way.
- **The tests' stand-ins:** `test/standInPath.mjs` (loaded with `--import` by every runner of the
  suite) gives each file a stranger's host and fails a file that leaves a process running at exit;
  `test/standInServer.mjs` plants a stand-in server install with apps off
  ([commands.md](commands.md#npm-run-typecheck--npm-test--npm-run-build)).

**`apps/desktop`**: its own files only. It talks to the launcher over HTTP
(`check-layers.mjs`).

## Where a new feature's parts go

- **Domain logic** (what a thing means, what to show, what is allowed): `packages/bot-kit/src/<area>/`,
  pure, its tests beside it. Most of a feature's logic belongs here.
- **A shape T3 owns** (a thread, a message, a setting): a plain type and its mapping in
  `packages/t3-adapter` ([t3-adapter.md](t3-adapter.md)).
- **Something the browser cannot do** (files outside a project, the Bot folders, services): a
  launcher route in `apps/openbots/src/control/<area>.mjs`, its route line in `control/server.mjs`,
  and a client method in bot-kit `control/<area>.ts` that decodes the answer
  ([control-api.md](control-api.md)).
  Its handlers go in `control/<area>Api.mjs`: an `<area>Routes(deps)` that `control/server.mjs`
  spreads into its table where the area's routes sit; its scope goes in `control/scopes.mjs`.
- **An `openbots` command**: its words in `apps/openbots/bin/openbots.mjs` (the help text, the
  option, the command's group in `RUN`), its body in its group's `apps/openbots/src/cli/<group>.mjs`:
  `lifecycle` (start, run, stop, restart), `status` (status, logs), `pairing` (pair, open, url, sessions,
  token), `install` (setup, update, uninstall, service) or `delegations` (remote, devices,
  executor, tools, sign, answer, routines, receipts, skills, reset; most hand over to a
  `src/<name>Cli.mjs`). Each takes the one `cli` object from `src/cli/context.mjs`
  (`createCliContext`: the output switches and `die`, then the options, the layout, the ports and
  the run files bin reads) and reads its fields when it runs. What it prints is in
  `test/fixtures/cli-output/` ([commands.md](commands.md)).
- **A UI primitive T3 has**: copy it whole into `packages/bot-ui` with `npm run sync-ui -- add`,
  and wrap the copy.
- **A screen**: `apps/bot-web/src/features/<id>/` with its `register.ts`
  ([bot-web-features.md](bot-web-features.md)). Helpers two features need go in `src/lib/`.
- **The phone's version of it**: `apps/bot-mobile/src`, built on the same bot-kit code.

## What is wrong today, ranked

Measured on `main` 748919ed (2026-12-13) with an import graph of `apps/`, `packages/` and
`scripts/` (2,074 files). Cost: S under a day, M one to three days, L more. Risk is what can break
while doing it.

1. **Control API answers were cast, not decoded: fixed.** bot-kit `control/transport.ts` `call()`
   answers `unknown`; every route decodes its answer (`decoded` with the guards in
   `control/decode.ts`, or a `normalize*` through `mapped`), and a wrong shape is the plain 502
   refusal at the boundary ([control-api.md](control-api.md)). New routes follow the same pattern.
2. **`control/index.ts` did three jobs in 2,036 lines: split.** Each route area is one file under
   `packages/bot-kit/src/control/` with its types, normalizers and calls (`healthCalls`,
   `connectorsCalls`, …, each taking the one `Transport` from `transport.ts`); `index.ts` only
   re-exports the same names as before and composes `makeControlClient` from the areas. A new
   route goes in its area's file.
3. **Import cycles: fixed.** The seven runtime cycles (the launcher's `bots.mjs` → `botFolderSettings.mjs`
   → `roomSeats.mjs` → `bots.mjs`, connectors' `ConnectAppsPage.tsx` ↔ `AppDetail.tsx`, and five
   bot-kit areas whose `index.ts` re-exported a file that imported back from it) are each broken
   by a leaf file (`control/botTempDirs.mjs`, `RemoveAppDialog.tsx`, bot-kit `files/outLinks.ts`,
   `readiness/safetyChecks.ts`, `search/fuzzy.ts`, `usage/tokens.ts`, `connectors/attention.ts`),
   and `check-layers.mjs` now fails on any new one (`scripts/lib/importCycles.mjs`).
4. **Files over 600 lines doing several jobs: mostly split.** Each was split by a pure move,
   along a seam that holds its own state or none and calls one way. A closure that holds one
   tick's state was left whole.
   Line counts before the split, and today (2026-12-17, `wc -l`):
   - bot-kit `chat/feed.ts`: 3,002 lines, now 1,818, plus `feedRows.ts`, `feedRules.ts`,
     `feedChanges.ts`, `feedParts.ts` (rows built without a cache) and `feedOutcomes.ts`.
   - bot-kit `chat/destination.ts`: 1,227, now 30: it re-exports `destinationInput.ts`,
     `destinationView.ts`, `rawMessage.ts`, `safeText.ts` and `knownDestinations.ts` (the launcher's
     kit loads it by name).
   - `readiness/index.ts`: 1,327, now 709, plus seven leaves (six from the split, `setAside.ts` since).
   - `scripts/qa/calm-shots.ts`: 1,602, now 432 (the flags, the scratch stack, the manifest, the run), plus
     `calm-shots-seed.ts`, `calm-shots-surfaces.ts` and `calm-shots-audit.ts`.
   - The launcher's `bin/openbots.mjs`: 2,223, now 487, plus `src/cli/<group>.mjs`.
   - `control/server.mjs`: 1,607, now 1,146, plus `<area>Api.mjs` and `httpIo.mjs` (a request's
     body and path, the answer).
   - `control/botsSettings.mjs`: 1,786, now 455, plus five parts (`botsPolicy`, `botsRules`,
     `botsSettingsMerge`, `botsSettingsState`, `botsProviderInfo`).
   - `control/sandbox.mjs`: 1,235, now 1,033, plus `sandboxProviderEnv.mjs` and `sandboxProbe.mjs`.
   - `channels/host.mjs` (now 1,295), `control/handoffWorker.mjs` (1,261) and `computer/host.mjs`
     (1,237) lost only their leaves. Each is one closure over shared state, and its rules depend
     on call order inside it, so cutting it would need one wide context object passed
     everywhere. `control/roomHost.mjs` (1,216) is the same: one closure over its rooms' one writer.
   - bot-web `features/chat/Composer.tsx`: 1,490, now 1,135, plus `composerTypes.ts`,
     `composerSlots.tsx`, `composerTiles.tsx` and the hooks `useComposerMenu`, `useComposerUploads`
     and `useComposerDrop` (each called where its lines stood: the same hooks in the same order).
   - bot-web `features/chat/Feed.tsx`: 1,261, now 806, plus `FeedRow.tsx` (one row's view; the
     scroller's anchoring, window, paging and pill share one component's refs and stay).
   - `scripts/verify-bots-offline.mjs`: 4,255, now 224 (its header, the order, the summary),
     plus `scripts/lib/botsOffline/` (setup, the scratch host, the harness, and one file per check
     group under `checks/`, imported in order: [verify-suites.md](verify-suites.md)).

   Still large: bot-web `ChatView.tsx` (1,045) and bot-ui `chat/Cards.tsx` (1,203). Cost M each; risk
   medium, because other work changes the chat files most. A line count is not a design, so no
   check fails on size. The seams above are the rule.
5. **Features reach into each other.** 91 feature-to-feature import edges in bot-web; `chat` and
   `details` import nine and eight other features. Not a bug, but a change to one feature's
   internals breaks another's. Fix by moving what two features share into `src/lib/` as it is
   touched; no big move. Cost S per edge.
6. **`t3-adapter/src/voice.ts` mixes the pure voice controller with the server's speech client**
   (`makeVoice`), and bot-ui imports it for the first. Split the client into `voiceClient.ts`.
   Cost S; risk low.
7. **Slow and load-sensitive tests** (fixed). bot-web `wordFade`, `OpenBotStarter` and
   `SetupScreen` render tests imported their component cold inside each test after
   `vi.resetModules()`, so the first test spent its time limit loading the graph on a busy machine
   and a timed-out test's late mount broke the next ones. They now load it with the file; a test
   that needs a fresh page still re-imports (evaluation only), a switch is read through a mock
   getter, and polls and waits run on fake timers. bot-kit `feed.incremental.test.ts` (20 s) runs
   eight of its 60 generated chats; `OPEN_BOTS_FEED_SEEDS=all` runs every one. A render test
   imports what it renders at the top of the file and mounts into its own element.
8. **Dead code.** Code nothing reaches: four files and about fifty exported names that nothing
   in the repo mentions. Removing it is mechanical: delete, then typecheck and the tests.

Since then: the two known breaks are gone (`shortHostLabel` moved to bot-web `lib/hostLabel.ts`, the
`SharedClaim` type to bot-kit `chat/approvals.ts`), so `KNOWN_BREAKS` is empty.

Fixed with this guide: the layer rules above are enforced; `npm run check` now runs every
`scripts/test/*.test.mjs` (one sat outside the old hand-kept list) and the desktop app's own
tests (72, which only the release workflow ran before); a launcher-install test no longer depends
on the machine's umask.

Checked and fine: bot-web and bot-mobile share their logic through bot-kit (their same-named
files have at most six identical lines); bot-kit has no React, DOM or Node import outside tests;
the launcher imports nothing outside its folder.
