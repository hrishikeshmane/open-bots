# Architecture

How the code is layered, what may import what, where a new feature's parts go, and what is wrong
with the structure today, ranked. Folder by folder: [repo-layout.md](repo-layout.md).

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
| A package never imports an app | `packages/*`, tests too | shared code moves down, never up |
| No React, no Node built-ins, no bot-ui; from the adapter only `types`, `ids`, `policy`, `editGrant`, `checks`, `copy` (pure text, no imports) | `packages/bot-kit` (tests may use Node and fixtures) | bot-kit runs in the browser, on the phone and in the launcher; its tsconfig has no DOM lib, so DOM globals fail its typecheck |
| From the adapter only `types`, `shared/*`, `client-runtime/*`, `voice`; never connectors-mcp or the fake agent | `packages/bot-ui/src` | bot-ui draws what it is given; it never holds the client that talks to the server |
| No React, no bot-kit, no bot-ui | `packages/t3-adapter/src` (its contract tests may reach bot-kit by path) | the adapter is the bottom layer |
| Only its own files and Node | `apps/openbots/src`, `bin` | the launcher ships with no dependencies; shared TypeScript arrives through `src/kit.mjs` |
| Only its own files | `apps/desktop/src` | the desktop app talks to the launcher over HTTP |
| Web and phone share only packages, and neither imports the desktop app or the launcher; the phone never imports bot-ui | `apps/bot-web/src`, `apps/bot-mobile/src`, tests too | bot-ui is DOM components |
| A feature never imports `app/router` | `apps/bot-web/src/features`, tests too | the router imports every `register.ts`: a cycle |
| `lib/` and `connection/` never import a feature | `apps/bot-web/src` | they sit under the features |
| No runtime import cycle (type-only and dynamic `import()` left out) | `apps/*`, `packages/*`, tests excluded | a cycle works only until one side reads the other while the modules load; break one with a leaf file both import |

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
4. **Files over 600 lines doing several jobs**: 64 outside tests and QA scripts. The ones that
   matter most: bot-kit `chat/feed.ts` (2,708), the launcher's `bin/openbots.mjs` (1,993: every
   command's parsing and output; now about 470: the options, the help and the dispatch, with each
   command group in `src/cli/<group>.mjs`), `control/botsSettings.mjs` (1,785), `control/server.mjs` (1,607:
   routes and handlers together; now 1,197: the table and its checks, with the handlers in
   their area's `<area>Api.mjs`), bot-web `Composer.tsx` (1,458), `Feed.tsx` (1,203) and
   `ChatView.tsx` (1,034). Cost M each; risk medium in the chat files, which other work changes
   most.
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
