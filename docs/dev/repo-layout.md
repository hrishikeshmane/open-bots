# Repo layout

Every folder of the repo and what lives in it. AGENTS.md has the short map.

```
apps/bot-web/          our web app (React 19, TanStack Router, Tailwind 4, Effect atoms)
  src/app/             shell frame, registry, router (core: rarely edited)
  src/connection/      client.ts (the one adapter instance `t3`), hooks, control.ts (launcher API)
  src/features/<id>/   one folder per feature; register.ts plugs it in (see bot-web-features.md)
  src/lib/             tiny app helpers (atom registry, runCommand)
apps/openbots/         the launcher (bin `openbots`): runs the pinned T3 server (serverFetch.mjs, runtime.mjs), serves bot-web
  src/cli/             the `openbots` command's groups (bin/openbots.mjs reads the options and picks one):
                       context.mjs (the state they share), lifecycle, status, pairing, install, delegations,
                       devFakeAgent.mjs (the dev stack's provider path)
  src/control/         the launcher control API (loopback, bearer): handoffs between Bots (handoffs.mjs the
                       ledger, handoffWorker.mjs, handoffsApi.mjs; freshDelivery.mjs the delivery both use), rooms
                       (roomHost.mjs, roomStore.mjs, roomSeats.mjs, roomsApi.mjs), bots config dir, connector state,
                       BotState, Bot folder deletion, Executor (executor.mjs) and per-Bot grants (grants.mjs);
                       the T3 guard (t3Guard/: the hook's route and the routines, helpers, pages and secrets groups)
  src/computer/        a Bot's own browser (docs/hld/computer-use.md): the box, its proxy, the computer MCP server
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
                       among the app's `reachable` Bots) and delivers into each Bot's "Slack"/"Telegram" chat; service.mjs
                       runs them (`createChannelsHub`: one service per surface); api.mjs the routes; pairing/principals/
                       session/config the state under <state>/channels/ (Bot-denied; every surface but Slack has its own
                       files, journal.mjs `surfaceFile`); pure halves in bot-kit `channels` (telegram.ts, router.ts)
  src/notify/          push notifications through ntfy and Web Push (FOUNDATION.md §13): the supervisor's
                       notifier, its worker (T3's shell through the adapter), the SSRF-guarded senders
                       (webpush.mjs: VAPID, RFC 8291), the browsers' subscriptions, the config
apps/desktop/          the desktop app for macOS and Linux (Electron): a window on the launcher, a tray and Quick Ask; npm-installed in
                       its own folder (electron at the version T3's lockfile pins), never mounted
packages/t3-adapter/   THE ONLY importer of @t3tools/*: runtime wiring + our plain view types
packages/bot-kit/      pure TS domain logic (no React/DOM): BotSpec/BotState/Room, roster, attention,
                       control (typed client for the launcher control API), bots (lifecycle: templates,
                       persona files, plans, .openbots.json export/import, lint)
packages/bot-ui/       UI primitives copied from T3 + theme tokens (styles/theme.css) + SYNC.md; the Bot
                       avatars (src/avatar: characters, their generated Lottie animations; docs/dev/avatars.md)
                       and the vendored animation player (src/vendor/lottie-light.js, NOTICES.md)
packages/connectors-mcp/ per-Bot MCP adapter in front of Executor (docs/build/CONNECTORS.md)
packages/fake-agent/   scripted ACP agent = the dev/test provider (no model calls) + smoke test
scripts/               setup, overlay, dev, check, check-t3-imports, check-layers, scan-private, t3-bump, sync-ui, lockstep,
                       verify-bots-permissions, qa/browser, qa/control-sidecar
vendor/t3code/         T3 Code submodule, pinned (t3-pin.json). NEVER EDIT.
docs/                  research, HLD, mockup, build plan, FOUNDATION.md
```

How it fits together: `apps/*` and `packages/*` (except the launcher and the desktop app, which
opt out with `"openBots": { "overlay": false }` in their package.json) are **mounted into T3's
pnpm workspace** by `scripts/overlay.mjs` (untracked per-entry symlinks under
`vendor/t3code/apps|packages/<name>/`, excluded via the submodule's `info/exclude`), so they can
depend on T3's workspace packages with `workspace:*` (only `t3-adapter` may depend on
`@t3tools/*`; the fake agent also uses `effect-acp`). Their `node_modules` live inside
`vendor/t3code/…` and are symlinked back.
