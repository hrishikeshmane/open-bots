# Repo layout

Every folder of the repo and what lives in it. AGENTS.md has the short map.

```
apps/bot-web/          our web app (React 19, TanStack Router, Tailwind 4, Effect atoms)
  src/app/             shell frame, registry, router (core: rarely edited)
  src/connection/      client.ts (the one adapter instance `t3`), hooks, control.ts (launcher API)
  src/features/<id>/   one folder per feature; register.ts plugs it in (see bot-web-features.md)
  src/lib/             small app helpers (atom registry, runCommand, bots, prefs, push; wakeAt.ts `useWakeAt`,
                       the wake for a hold read off the clock; dayTick.ts, a render when the day changes)
  src/styles/          index.css: Tailwind and the bot-ui theme
  src/sw/              the installable app's service worker (sw.ts the wiring; routes.ts its decisions, pure and tested)
apps/bot-mobile/       the OpenBots app for iPhone and Android (Expo, React Native: T3 mobile's versions; README.md, SYNC.md):
                       src/screens, components, connection, avatar, lib, dev (the simulator QA driver); its logic is
                       bot-kit's. Installed only by `npm run setup:mobile`
apps/openbots/         the launcher (bin `openbots`): runs the pinned T3 server (serverFetch.mjs, runtime.mjs), serves bot-web;
                       serviceEnv.mjs puts service.env and config/host.env into its environment (`applyEnvFile`, then the
                       loopback proxy guard)
  src/cli/             the `openbots` command's groups (bin/openbots.mjs reads the options and picks one):
                       context.mjs (the state they share), lifecycle, status, pairing, install, delegations,
                       bareCommand.mjs (what `openbots` alone runs), devFakeAgent.mjs (the dev stack's provider path)
  src/control/         the launcher control API (loopback, bearer): handoffs between Bots (handoffs.mjs the
                       ledger, handoffWorker.mjs, handoffBots.mjs who a handoff can name, handoffsApi.mjs; freshDelivery.mjs the delivery both use), rooms
                       (roomHost.mjs, roomStore.mjs, roomSeats.mjs, roomsApi.mjs), bots config dir, connector state,
                       BotState, Bot folder deletion, Executor (executor.mjs) and per-Bot grants (grants.mjs);
                       server.mjs the route table and every request's checks (httpIo.mjs a request's body and path, the answer);
                       the T3 guard (t3Guard/: the hook's route and the routines, helpers, pages and secrets groups)
  src/computer/        a Bot's own browser (docs/hld/computer-use.md): the box, its proxy, the computer MCP server;
                       host.mjs the browser host (hostArgs.mjs its refusals and argument checks, runLock.mjs one
                       browser per profile, pageChecks.mjs what it reads of a page before an act)
  src/remote/          remote access over Tailscale Serve: the router, the gate, phones' device sessions
  src/skills/          the `openbots` skill pack that `openbots skills install` copies into an agent's skills folder
  src/limits/          the cap on automatic work: its worker (service.mjs), routes (api.mjs), T3
                       session (t3.mjs), files (store.mjs); the math is bot-kit `limits`, loaded by kit.mjs;
                       the fallback switch (fallbackWorker.mjs, fallbackLedger.mjs; the plan is bot-kit `fallback`)
  src/events/          event triggers (research 25 §5 #6): its worker polls connected GitHub/Linear/Sentry read-only and posts
                       a match to the routine's own webhook task on loopback (service.mjs, store.mjs, reads.mjs, api.mjs)
  src/proactive/       the morning brief and check-ins (docs/design/proactive.md): webhook routines on the primary Bot, posted by a
                       worker only when bot-kit `proactive`'s silence rule says so
  src/channels/        a Bot in a Slack DM or a Telegram chat (docs/hld/channels.md, FOUNDATION.md §17), split on trust: a
                       gateway child per surface (gateway.mjs: Socket Mode over our own DNS-pinned wsClient.mjs, slack.mjs;
                       for Telegram telegramGateway.mjs on telegram.mjs's Bot API long poll; egress.mjs, journal.mjs
                       journal-before-ack/offset and dedup, gatewayLock.mjs) holds only its platform's tokens; a host per
                       surface (host.mjs, in the launcher, its guarded T3 session) reads the journal, routes (`switch to`
                       among the app's `reachable` Bots) and delivers into each Bot's "Slack"/"Telegram" chat (hostFiles.mjs
                       names its files, boundBots.mjs the Bots a channel may name); service.mjs
                       runs them (`createChannelsHub`: one service per surface); api.mjs the routes; pairing/principals/
                       session/config the state under <state>/channels/ (Bot-denied; every surface but Slack has its own
                       files, journal.mjs `surfaceFile`); pure halves in bot-kit `channels` (telegram.ts, router.ts)
  src/notify/          push notifications through ntfy and Web Push (FOUNDATION.md §13): the supervisor's
                       notifier, its worker (T3's shell through the adapter), the SSRF-guarded senders
                       (webpush.mjs: VAPID, RFC 8291), the browsers' subscriptions, the config
  sandbox-tools/       the prebuilt static bwrap and socat `openbots tools install` takes (linux-x64; built by
                       scripts/sandbox-tools/build.mjs)
  test/                its `node --test` suite; standInPath.mjs (every run's scratch host, and the exit check that
                       fails a file leaving a process running); standInServer.mjs (a stand-in server install, apps
                       off); fixtures/cli-output/ (what each command prints, byte for byte)
apps/desktop/          the desktop app for macOS and Linux (Electron): a window on the launcher, a tray and Quick Ask; npm-installed in
                       its own folder (electron at the version T3's lockfile pins), never mounted. src/ (quickAsk/ Quick
                       Ask's window), scripts/ (dist.mjs the builds, launchCheck.mjs, qa.mjs), test/
packages/t3-adapter/   THE ONLY importer of @t3tools/*: runtime wiring + our plain view types
packages/bot-kit/      pure TS domain logic (no React/DOM), one folder per area under src/: domain (BotSpec/BotState/Room,
                       slugs), roster, control (typed client for the launcher control API, one file per route area),
                       bots (lifecycle: templates, persona files, plans, .openbots.json export/import, lint), chat
                       (the feed: feed.ts the deriver, feedRows.ts its row and option types, feedRules.ts the
                       cards' words and small rules, feedChanges.ts the checks of the streamed-reply patch, feedParts.ts
                       the rows built without a cache, feedOutcomes.ts the outcome lines' words), channels, connectors, events, fallback, files, handoffs, importer, limits, locale (the language dates and numbers are written in), memory,
                       notify, permissions, prefs, proactive, readiness, rooms, routines, search, secrets, status,
                       tasks, usage, voice; chat/destination.ts (where a draft goes) re-exports destinationInput.ts
                       (read from the tool input), destinationView.ts (the card's rows and flags), rawMessage.ts,
                       safeText.ts and knownDestinations.ts
packages/bot-ui/       UI primitives copied from T3 + theme tokens (styles/theme.css: colours, durations, the rem type
                       scale, the `touch:` and `finger:` variants) + SYNC.md; the Bot
                       avatars (src/avatar: characters, their generated Lottie animations; docs/dev/avatars.md)
                       and the vendored animation player (src/vendor/lottie-light.js, NOTICES.md)
packages/connectors-mcp/ per-Bot MCP adapter in front of Executor (docs/build/CONNECTORS.md)
packages/fake-agent/   scripted ACP agent = the dev/test provider (no model calls) + smoke test
scripts/               the root commands: setup, overlay, dev, ws (one package's script), check and every check-*.mjs it
                       runs, scan-private, smoke-fake, pack, install-cli, t3-bump, executor-bump, sync-ui, the verify-*
                       suites, make-icons, template-history
  lib/                 what those share (common.mjs, sourceImports and importCycles for check-layers, privateStack,
                       ownProcesses.mjs the one place a script signals a process from, onInterrupt.mjs what a script stops when it is interrupted, processTree.mjs a process's descendants, wsArgs.mjs how ws.mjs passes a test file on and finds each named package…;
                       botsOffline/: verify-bots-offline's setup, scratch host, harness and checks/<group>)
  qa/                  browser QA (browser.mjs, cdp.mjs), every *-e2e script and e2e-all.mjs, stubs/, fixtures/
  release/             tag.mjs and assets.mjs ([release.md](release.md))
  sandbox-tools/       the container build of the prebuilt bwrap and socat (sources.json pins its inputs)
  compat/              the glibc compat shim's source
  test/                the scripts' own `node --test` files (`npm run check` runs every one in the folder; some read
                       the app's sources: type-scale.test.mjs, touch-sizes.test.mjs)
vendor/t3code/         T3 Code submodule, pinned (t3-pin.json). NEVER EDIT.
docs/                  guide/ (for people who use OpenBots), dev/ (these guides), hld/ (designs and the mockup),
                       design/, build/ (plans, FOUNDATION.md), research/, launch/, showcase/
.github/workflows/     CI ([commands.md](commands.md#ci))
.claude/skills/        agent skills for working here: design and motion, the dependency bump (README.md)
```

At the root: `install.sh` (the one-command installer), `t3-pin.json` and `executor-pin.json` (the
pinned chat server and Executor), `.nvmrc` / `.node-version` (the development Node),
`assets/icon.svg` (the app icon's source), CONTRIBUTING.md, CHANGELOG.md, LICENSE, NOTICES.md.

How it fits together: `apps/*` and `packages/*` (except the launcher and the desktop app, which
opt out with `"openBots": { "overlay": false }` in their package.json) are **mounted into T3's
pnpm workspace** by `scripts/overlay.mjs` (untracked per-entry symlinks under
`vendor/t3code/apps|packages/<name>/`, excluded via the submodule's `info/exclude`), so they can
depend on T3's workspace packages with `workspace:*` (only `t3-adapter` may depend on
`@t3tools/*`; the fake agent also uses `effect-acp`). Their `node_modules` live inside
`vendor/t3code/…` and are symlinked back.
