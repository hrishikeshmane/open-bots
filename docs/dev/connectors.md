# Connectors (apps through Executor)

Executor, the per-Bot MCP adapter, grants, and the screens that connect an app to a Bot.

## Pieces

Executor (the vault and app runtime, a sidecar) → `packages/connectors-mcp` (one stdio
adapter per Bot, from the Bot folder's `.mcp.json`) → Claude. The launcher fronts Executor
(`/v1/executor/*`) and applies grants (`/v1/connectors/:botId/grants`); bot-web never talks to
Executor or sees its key. Design: `docs/build/CONNECTORS.md` §6.

## Executor lifecycle

`openbots executor setup` (managed: keys minted in `<state>/executor/secrets`
0600 and written once into a new data dir's `keys.json`, which Executor reads with
`EXECUTOR_KEY_STORAGE=file`, never from its environment; the pinned release (`executor-pin.json`) supervised by
`src/sidecar.mjs` on loopback, dev port 4399, prod 4312 for a launcher on the default server port 4773,
else that default moved as far as the launcher's recorded server port moved (`executor.mjs`
`executorFirstPort`: a dev stack on 6175 starts at 5801, so two stacks never want the same one), or `OPEN_BOTS_EXECUTOR_PORT` / `--executor-port` exactly (a first setup that finds it taken takes the next free
port up, `freeExecutorPort`, skipping browser-blocked, reserved and OpenBots ports; the port is
recorded in executor.json and never moved by itself: a start whose port another program holds refuses with
who holds it, `turnOn.reason: "port"`, and the CLI names the fix, `executor setup --executor-port N` then
`executor start`, after which `followAddress` rewrites every installed Bot for the new address),
started as the launcher starts (apps are on by default: `appsStartPlan`, below) and stopped with
`openbots stop`, never by a T3 restart), `--external --url U
--key-file F` (you run it, e.g. as its own Unix user), `--fake` (dev QA: connectors-mcp's
FakeBackend over `packages/connectors-mcp/integration/fake-executor.json`, the fake vault). Config:
`<state>/control/executor.json`. The key file and data dir are read- and write-denied to Bots in the
bots settings (`GET /v1/executor` `protection` checks the written file).

**The managed vault's key goes only to the process the sidecar started** (`src/vaultConnection.mjs`): the
launcher (`executor.mjs` `call`) and every Bot's adapter (connectors-mcp `cli.ts`) send it on a connection
whose other end is that process (`run/state.json`: its pid and when it began), checked before a byte is
written, so a program that took the port while the vault was down gets nothing. An external Executor is
reached at the address its owner gave, with no such check. After an update, `followAddress` also rewrites
each Bot whose entry still runs another version's adapter, once the vault answers.

## Grants

An allowlist per Bot (`slug[@account]:classes`), read always on, write / outbound /
destructive opt-in, financial off in v1, Claude Bots only. The launcher writes the bundle and the
Bot's `.mcp.json` entry, and every `ensure` recomputes from the installed Bots: `permissions.ask`
for non-read tools, `permissions.allow` for reads by exact name (any other `mcp__connectors…`
allow is dropped), and `allowedMcpServers` pins (`serverCommand` per installed entry, `serverUrl`
for T3's `t3-code`). Imported Bots are capped at their spec's `requiredConnectors` (the launcher reads `bot.json` and refuses more: 409 `above_ceiling`; every `ensure` pauses an installed grant above its current cap, `paused: "above_ceiling"`). BotState.grants
stays empty: the launcher's allowlist is the one source.

## The sandbox rule

A grant that writes, sends or deletes needs Bash in the required sandbox, or
the explicit opt-in (`unsandboxedConnectors`, its own confirm). Kept settings that run commands
outside the sandbox (`sandbox.excludedCommands`, `…allowUnixSockets`, `…allowAllUnixSockets`,
`sandbox.enableWeakerNestedSandbox`) make it count as off (`policy.escapes`). Without either, such grants are
refused and installed ones paused at every `ensure` (no pin, no rules) until fixed. The line every
surface shows: "Without the sandbox, approving any shell command can give this Bot full access to
every connected app." connectors-mcp `serve` runs only under the `CLAUDE_CONFIG_DIR` it was
installed for (the bots config dir) and refuses `.mcp.json` env keys it never generates.

## Revoke

**Revoke** is one call; new sessions get no apps, and a running adapter refuses every call from its
next one (its manifest changed: `rules_changed`). A session picks up a new grant when T3 restarts
it (30 idle minutes, or a server restart).

## bot-web

`~/lib/connectors` (`useExecutor`, `useConnectorCatalog`, `useConnectorsOverview`,
`useBotConnectors`, `useBotConnectorCatalog`, `useBotAudit`; `saveBotGrants`, `revokeBotGrants`,
`startSignIn`/`completeSignIn`/`submitSignIn`, `cancelConnect`, `saveSignInKey`, `renameAccount`, `disconnectAccount`,
`ensureAppsOn`, `useAppsLive`, `useRawErrors`); feature `connectors`: `/apps` (Connect apps), `/apps/callback` (our sign-in return page, no shell),
`/bots/$slug/apps` (`?setup=1` after creating from a template with suggested apps),
`/bots/$slug/apps/activity`, Bot settings › Apps (`botSettings`, order 30, after Profile and Rules). The chat passes the Bot's manifest
(`connectorCatalog`) so draft vs approval cards follow connectors-mcp's own classes.

## Visible scoping

**Visible scoping** (PLAN "v1 scope after research 16" item 3): bot-kit `connectors` `botAccess` is the "Can access"
line (`useBotAccess(slug)` in `~/lib/connectors`; details identity, chat header, roster row tooltip;
`revealAppsSection` opens the Apps section). bot-kit `chat` `extractDestination` / `assessDestination` resolve and
flag where a draft goes (bot-ui `chat/Destination.tsx` under the draft's header: a risky one needs a tap, an
unshown one needs View full request). Cards fail closed (PLAN principle): Gmail `raw` is always read, every
spelling of a role is used (`pickRole`), a whole-input catch-all lists what the rows don't show ("Also in the
request"), and any of that, a channel name only the Bot gave (shown as the id, flagged), or a look-alike makes
the full request required. A call that went through (draft outcome rows' `delivery`) adds the destination to
BotState `knownDestinations` (16-hex SHA-256 of the launcher's per-install salt, `GET /v1/bots`
`destinationSalt`, and the key; no addresses; `rememberSentDestinations` in `~/lib/bots`).

## Connect apps as OpenBots' own (apps v2, docs/design/apps-v2.md, research 22 §11)

One dialog for the
whole app (`features/connectors/dialogStore.ts` `openConnectApps(view)`: the sidebar pill, a first-run job
that needs an app, the palette, a sign-in that needs a key; the connectors feature's overlay mounts it); `/apps` is the same
body as a page. The dialog takes its content's height and never gets shorter while it is open (`useHeldHeight`),
so a search, a pill or Back never resizes it. Views: the grid (search over apps and your
skills, a pasted URL → Add from a URL; category pills from the feed's categories, bot-kit `appsCatalog` `appGroup`,
only those with apps; the catalog as sections, `features/connectors/catalog.ts` `catalogSections`: "Recommended for
you" ≤ 6 (bot-kit `recommendedCards`), then one section per category in pill order, 4 apps and View all (which picks the pill), every app under
one heading only; ≤ 8 apps is one "All apps" list; a pill or a search is one list, 40 per scroll), Manage ("Manage
apps and skills": Installed with `installedLine` "alex@example.com · 12 actions", Show all past 6, Your skills from
the server's providers, OpenBots' own `openbots-*` left out), an app's
detail (`AppDetail.tsx`), Add your own API (below), the key form and the sign-in key card
(`SignInViews.tsx`). Cards are bot-kit `buildAppCards` over the feed, the added apps and `MCP_PRESETS` (a preset
stands in for its namesake); icons are the apps' own (`AppMark icons`). An app without one is bot-ui `AppTile`'s monogram on its colour
(OpenBots draws no copy of any brand's logo). In a chat, `AppRequestRow` passes the same logo to bot-ui `AppRequestCard`
(44px logo, a verified mark for catalog and one-tap apps). Test ids `app-verified`, `app-card-subtitle`. Signing in (`useConnectFlow.ts`): a
520×680 popup opened during the click, the service's page, back to `/apps/callback`, which completes it and tells
the dialog over `BroadcastChannel("openbots:apps")` and closes after 1.5 s; the connection's topic on the launcher's
stream is the fallback, 10 minutes the limit; a blocked popup sends the tab itself (`openbots.apps.return`). Nothing of the
runtime shows (no address, version, dashboard or its words) and no diagnostics (the keys file, the launcher's
findings: parts.tsx `appsProblems`): Settings › Advanced › Apps runtime (`#apps-runtime`, also `#apps`; test id
`settings-apps`) and Sign-in keys have them (`AppsRuntime.tsx`), errors are bot-kit `appsCopy` lines. A Google or
Microsoft app's "how to make the key" is the sign-in key card's own Show me how, never a link to a guide. QA: `node scripts/qa/apps-v2-e2e.ts
[--t3-port 4957 --control-port 4958 --web-port 5357] [--shots DIR]` (a private stack against
`scripts/qa/fake-executor-http.mjs`, a fake Executor over HTTP with a fake authorization server, in `external`
mode; ~40 checks, shots at 1440 and 390 in both themes). Test ids: `connect-apps-dialog` (`data-view`),
`apps-search`, `apps-chip` (`data-group`), `apps-chip-more`, `apps-about` (the footnote's "?", `apps-trust-line`
inside), `apps-templates`, `apps-recommended`, `apps-section` (`data-section`, a category), `apps-view-all`, `apps-all`
(one list: a pill, a search, a small catalog), `apps-skills`, `skill-row`, `your-skills`, `your-apps-show-all`, `app-card`
(`data-card` `entry:<id>`/`app:<id>`/`preset:<id>`, `data-state`), `app-card-line`, `card-connect`, `card-add`,
`card-sign-in-again`, `card-connecting`, `card-show-window`, `card-cancel`, `card-try-again`, `app-connected`,
`apps-connected-summary`, `your-apps`, `apps-back`, `apps-url-row`, `add-from-url`, `url-address`, `url-name`,
`url-kind-*`, `url-add`, `url-field-error`, `url-key`, `url-key-hint`, `custom-found` (`custom-found-count`, `custom-found-tool`
`data-class`, `custom-key-sent`, `custom-key-unchecked`, `custom-found-done`), `apps-port`, `app-added`, `app-detail`, `detail-capability`, `tool-switches-toggle`,
`tool-switches` (`tool-switch` `data-tool` `data-on`, also in a grant card), `tool-switches-error`,
`detail-bots`, `detail-give`, `detail-accounts`, `detail-account` (`detail-account-more`, `-again`, `-rename`,
`-disconnect`), `detail-add-account`, `detail-remove`, `rename-account-*`, `disconnect-dialog`, `disconnect-line`,
`key-form` (`key-field` `data-field`, `key-form-connect`, `key-form-error`, `key-form-anyway`), `sign-in-key`
(`sign-in-key-step` `data-step`, `sign-in-key-redirect`, `sign-in-key-copy`, `sign-in-key-client-id`,
`sign-in-key-client-secret`, `sign-in-key-save`, `sign-in-key-mismatch`), `apps-callback` (`data-state`),
`apps-stopped`, `apps-start`, `apps-runtime`, `sign-in-keys`.

## Apps on by default

The launcher gets apps ready as it starts: the supervisor's control API (`appsOnStart`) runs
`executorCli.mjs` `appsStartPlan` and, unless it says no, the same background turn-on as
`POST /v1/executor/turn-on`, so Connect apps opens on "Getting apps ready… N%" (`appsSetupLine`)
and then the catalog, with no Turn on step. `appsStartPlan` says no when the owner turned apps off
(`<control>/apps-off.json`: `openbots executor off`, `openbots setup --no-apps`; `GET /v1/executor`
`off: true`, and Connect apps shows "Apps are off." with Turn on, `apps-off`/`apps-turn-on`), when
the computer can't run a managed Executor, and when the sidecar gave up after its 5 quick crashes.
A dev launcher only starts an Executor it already has. Tests and other control servers leave
`appsOnStart` off. `openbots setup` asks nothing (`setup.mjs` `appsBeforeStart`, `appsStep`).

Connect apps (`features/connectors/ConnectAppsPage.tsx`,
`AppsSetup.tsx`) is always the grid. Where apps aren't set up yet (an older launcher, a dev one), the first Connect (a one-tap preset, bot-kit `MCP_PRESETS`: Notion, Linear,
Atlassian, each URL from the vendor's docs) or Add calls `ensureAppsOn()` (`~/lib/connectors`): the launcher's
`POST /v1/executor/turn-on` sets up a managed Executor and installs the pinned release in the background
(`executorFetch.mjs` `ensureExecutorRuntime`: `executor-pin.json` at the repo root, packaged beside `t3-pin.json`;
the release's SHA256SUMS must hash to `sumsSha256` and list the pinned archive sha256, the archive is checked
(size, sha256) before tar reads it from the same fd, no links, `executor --version` must say the pinned version,
then it is renamed into `<state>/executor/runtime/<version>-<platform>/`; anything failing installs nothing;
cache `$OPEN_BOTS_CACHE_DIR/executor/<sha256>.tgz`; offline `OPEN_BOTS_EXECUTOR_ARCHIVE`), then the connect goes on
(`connectCard`: one set up just now needs a second tap, so its window opens during a click). `GET /v1/executor` `turnOn`
carries `progress` (download 0-90) and `reason` (`host`, `install`, `start`); bot-kit `appsSetupLine` is the one
quiet line (the pressed card's line says it too, `AppCard.tsx` `cardFaces`; a search that finds nothing before
apps answer is `searchEmptyLine`, "Apps are getting ready", and sets them up once if nothing has), `appsElsewhere` the "Apps need another computer" line with Use another computer
(`POST /v1/executor/remote {host}`, `executorRemote.mjs`: checks user@host, answers `coming_soon`, contacts nothing).
On Linux with glibc < 2.35 (`executor.mjs` `executorCompat`; `OPEN_BOTS_EXECUTOR_COMPAT=0` off, `=1` forced) the
checked release's interpreter-bearing executables (executor, workerd, git) are patched in staging to the pinned
bookworm glibc the server's compat uses (`executorCompat.mjs`, `executorCli.mjs` `managedRuntime`; its own runtime dir
`…-glibc-compat`, stamp names the glibc), then `executor --version` and `workerd --version` must pass; setup says
`compatLine`, `status --verbose` "apps: running with OpenBots' own system libraries", `GET /v1/executor` `compat`. Executor
binds 127.0.0.1 itself (hard-coded) and checks the Host header, so a container route would need a forwarder.
One install and one start at a time per state dir, across processes (research 32): every ensure holds
`<state>/executor/run/install.lock` and every sidecar start, stop, restart and off holds `run/sidecar.lock`
(lock.mjs: a dead holder's lock, or one from before this boot, is taken over). A caller that waited checks
again under the lock, so it uses the install or sidecar the other process made, and the web progress follows
that process's download meanwhile. "Is it running" reads `run/sidecar.pid` and whether that process is
still the one `run/state.json` records (its start time), or by its argv while there is no record
(`pidFile.mjs` and `ownProcess.mjs`, which the T3 supervisor's `supervisor.pid` shares): the files are written whole (a temp file
renamed over), and an empty argv (a process still in exec) is looked at again for 200 ms, so a sidecar
that is starting never reads as none. A start re-reads executor.json under the lock, so an off that landed during
a download wins (`turnOn` goes back to idle). The next install sweeps what a killed one left: every
`runtime/.executor-staging-*`, and cache `<sha256>.tgz.tmp-<pid>-<ms>` whose pid is dead (never by age: a live
writer's stays however long it is quiet). A launcher stopped mid-download removes its own temp file as it exits
(`downloadTemp.mjs`; `openbots stop` ends it in `process.exit`, which runs no pending `finally`). `openbots setup`
does the same for the chat server's `server/<sha256>.tar.gz.tmp-<pid>-<ms>`.
The sidecar runs the release's binary (`managedCommand` needs `runtime`, else the last start's; never npx). A managed Executor that is down
starts again when Connect apps opens. No shell command and no "Executor" in the apps UI's words (only the sign-in
page is named); `openbots executor setup` stays the CLI path. Dev QA: `OPEN_BOTS_DEV_EXECUTOR=fake` (the fake,
its progress walked over `OPEN_BOTS_DEV_EXECUTOR_SETUP_MS`, default 2400) or `unsupported` (answers as glibc 2.26).
Test ids: `apps-setting-up` (`data-progress`), `apps-off`, `apps-turn-on`,
`apps-elsewhere` (`data-kind` host/install), `apps-retry`, `use-another-computer`, `remote-computer-dialog`,
`remote-host`, `remote-host-error`, `remote-connect`, `remote-result`, `bot-apps-none`, `app-request-turn-on` (the card's Set up apps).

## Drafts edited in place

**Drafts edited in place** (research 25 §5 #7): T3's approval answer carries only a decision, so the owner's
text never rides it. bot-kit `draftEditable` decides what is editable (text fields only: subject, title, body,
text, message, content…; never a destination; not Gmail `raw`, base64 content, a truncated preview, or a draft
without a body; not Claude's built-in Write, which T3 can't change), bot-ui `DraftEditor.tsx` shows T3's textarea,
the word diff (`draft-diff`: `ins[data-diff=added]`, `del[data-diff=removed]`) and Reset. On Send/Allow once,
`useChat.respondEdited` first hands the edit to the launcher (`POST/DELETE /v1/connectors/:bot/edits`,
draftEdits.mjs, scope `approve`; stored in `<state>/connectors/<bot>/edits/`, Bots can neither read nor write it;
one-shot, 2 minutes), then answers Allow; a failed hand-off allows nothing. connectors-mcp `edits.ts`
(`FileEditStore`) takes the edit bound to (Bot, tool, hash of the ORIGINAL arguments), the gateway removes it,
substitutes only the text fields, calls Executor once, audits `editedFrom`, and tells the Bot in the tool result
what went. No edit: the original arguments. Always allow is off while an edit waits; destination review and View
full request still apply (to the edited request). "Ask for changes" (⋯) is the old decline-and-note. Kit entry
`connectors-mcp/edits`. Fake agent: an `mcp` step with `"live": true` calls the folder's `.mcp.json` server
once after Allow (`src/bot-mcp.ts`). QA: `node scripts/qa/edited-draft-e2e.ts [--t3-port 4621 --control-port
4631 --web-port 5021 --recorder-port 4681] [--shots DIR]` (22 checks, ~3 min: the fake app got the edited text
once). Test ids: `draft-edit`, `draft-editor`, `draft-edit-body`, `draft-edit-subject`, `draft-body`,
`draft-diff`, `draft-diff-subject`, `draft-edited`, `draft-reset`, `draft-ask-changes`; `data-edited` on the
card body and on Send/Allow.

## Add your own API

A service that isn't in the catalog (a company API, a small SaaS), with its key in the vault like every
other app's. The form (`AddFromUrl.tsx`, the dialog's `url` view; bot-kit `connectors` `customApi.ts`: the
kind guess, the address and key checks, the launcher's codes as one line under the field each is about, the
found state's lines) takes an address (an OpenAPI 3 spec in JSON, or an MCP server), a name and an optional key
(a password field, never shown back, cleared after the add). `POST /v1/executor/apps/custom { name, url, kind, key }`
([control API](control-api.md)): an MCP server without a key is Executor's own import, as before; an OpenAPI spec
or a keyed MCP server is app source the launcher writes (`control/customApps.mjs` `SOURCES`, verified on beta.37; a
bump runs `scripts/qa/custom-api-real.ts` on the new pin) and Executor builds (`POST /v1/apps/deploy`), then the key goes in through a connection and submit, and
the app must list a tool or it is taken out again. The found state lists the tools by class from the catalog and
says where the key goes; Done opens the app's detail (grants, tool switches, levels: nothing new). The tools'
classes are connectors-mcp's as for any app: GET and HEAD operations come back read-only, the rest ask by the
Bot's level (a delete word is destructive). Remove takes the app's saved keys too (`<control>/custom-apps.json`
records each custom app's provider; never a key).

Deployed app code isn't held to Executor's URL policy, so the launcher's address check (notify/egress.mjs's
classification of every resolved address) is the only guard for the spec, its API and a keyed MCP server:
https and public addresses only, unless the launcher runs with `OPEN_BOTS_APPS_ALLOW_LOCAL=1` (an API on this
computer or a private network; http then works for those; OpenBots' ports never). The spec is fetched once by
the launcher at the checked address (no redirects, 4 MiB, JSON) and embedded in the source, so Executor never
fetches it. Executor resolves the API's name again at call time (a name that later resolves to a private address
isn't caught: a limit of the deployed-app path). QA: `node scripts/qa/custom-api-real.ts [--t3-port 4931
--control-port 4932 --web-port 5331] [--shots DIR] [--keep]` (a private stack with a REAL managed Executor, the
pinned archive from the cache or `OPEN_BOTS_EXECUTOR_ARCHIVE`, a local OpenAPI server and MCP server it runs
itself; Executor's dev port held so the first setup moves up; the switch off then on; 35 checks, ~2 min, shots
in `~/opne-bots-dev/scratch/custom-apps/shots`). The fake Executor over HTTP learns `/v1/apps/deploy` and the
account routes for unit tests (`test/customApps.test.mjs`).

## QA

`node scripts/qa/connectors-e2e.ts [--t3-port 4981 --control-port 4982]` (a private throwaway
stack, fake backend + mock API, 28 checks, cleans up);
`node scripts/qa/connectors-editor-e2e.ts [--t3-port 4943 --control-port 4944 --web-port 5343]`
(a private throwaway stack with the fake Executor in its scratch state; the grant editor in a
headless browser: Save, the opt-in dialog, the launcher's sandbox refusal, paused → read-only,
Remove one, Remove all; 29 checks); `npm run verify:mcp-pins [-- --claude <path>]` (offline, the
real `claude` against our generated pins);
`node scripts/qa/connectors-screens.ts --out DIR [--t3-port 4945 --control-port 4946 --web-port
5345]` (a private throwaway stack, the fake agent picked in the create form); `node scripts/qa/connectors-real-turn.ts [--dry-run]
[--allow-unsandboxed] [--allow-unverified-login]` makes ONE real Haiku turn on `claude-bots` with a
Gmail read+outbound grant (fake Executor, mock API), declines every card, and restores everything
(`--dry-run` stops before the model call). The fake Executor's config and fixture are one per
state root, shared by the shared server and every sidecar: a script that installs it holds
`<state>/run/fake-executor.lock` first (`await holdFakeExecutor(layout)` from `control/executor.mjs`,
released after it restores the previous config), so runs from several agents queue ("waiting for
another fake-Executor run (pid N)…", 10 minutes at most) instead of restoring each other's config.
Test ids: `connect-apps-page`, `grant-editor`, `grant-card`, `grant-<class>`,
`save-grants`, `remove-app`, `revoke-all`, `suggested-app`, `apps-details`, `apps-activity-row`,
`activity-row`, `executor-problems`, `check-executor`, `sandbox-notice` (`data-state`
`read-only`/`allowed`), `sandbox-warning`, `allow-unsandboxed`, `allow-unsandboxed-dialog`,
`confirm-allow-unsandboxed`, `disallow-unsandboxed`, `needs-sandbox`, `make-read-only`,
`grant-error` (`data-code`), `grant-saved`, `grant-dirty`, `add-app-item` (`data-app`).
`node scripts/qa/destinations-e2e.ts [--t3-port 4941 --control-port 4942 --web-port 5341] [--shots DIR]`
checks Can access and the draft destinations in a headless browser on a private throwaway stack (fake
provider, the fake Executor in its scratch state, model variables stripped from its environment; 33 checks). Test ids: `chat-access`, `details-access` (`data-state`
none/apps/paused), `draft-destination` (`data-state` confirm/confirmed/clear/review/reviewed/loading,
`data-review` required/reviewed), `destination-flag` (`data-kind`), `destination-confirm`,
`destination-review`, `destination-review-box`, `destination-review-reasons`, `destination-external`,
`destination-new`, `draft-view-request`, `draft-request`.
