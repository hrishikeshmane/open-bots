# Rules in full

The full text of every rule that AGENTS.md lists in short form. Environment variables are in [environment.md](environment.md).

## Reuse T3 first

**Reuse T3 first.** Before designing or building anything, ask what T3 Code already has for it
(`vendor/t3code`): server features (remote link, pairing, auth, streaming, scheduled tasks,
queue), web UI components and patterns (`apps/web`, copied via `sync-ui`), the client runtime,
the CLI and install flow. Use it unmodified over writing our own; a custom parallel needs a
written reason in the design note. Reviewers flag reinvented pieces.

## Never edit, commit or `pnpm install` inside `vendor/`

**Never edit, commit or `pnpm install` inside `vendor/`.** Use our scripts; they restore T3's
`pnpm-lock.yaml` after installing. `npm run check` fails if the submodule is dirty.

## Only `packages/t3-adapter` imports `@t3tools/*`

**Only `packages/t3-adapter` imports `@t3tools/*`** (client-runtime, contracts, shared) or
lists them in a package.json. Everything else uses the adapter's plain types; `npm run check`
fails otherwise (`scripts/check-t3-imports.mjs`). See [The T3 adapter](t3-adapter.md). The
other layer rules (what bot-kit, bot-ui, the launcher and the apps may import) are in
[architecture.md](architecture.md) and `scripts/check-layers.mjs`.

## Never import T3's `apps/web`

**Never import T3's `apps/web`.** If you need a T3 web component, copy it into
`packages/bot-ui` with `npm run sync-ui -- add <path under apps/web/src>`; copies stay verbatim
(wrap them, don't edit them). The copy rewrites `@t3tools/shared/<x>` to
`@open-bots/t3-adapter/shared/<x>` (add a one-line re-export there if it is missing). Hand ports
are `adapted` entries in `sync-manifest.json`.

## Dependencies must already exist in T3's lockfile or catalog

**Dependencies must already exist in T3's lockfile or catalog** (same version ranges T3
uses, `catalog:` where T3 does). That keeps installs deterministic after we restore T3's
lockfile. A genuinely new dependency needs the orchestrator's OK and a note in FOUNDATION.md.

## Tests and QA use the fake provider

**Tests and QA use the fake provider.** The isolated server's default provider is the fake
agent; real Claude/Codex are off: without `--with-claude` the dev launcher also turns
`claude-bots` off (the create form then defaults to the fake agent), points T3's thread titles at
the fake instance (which writes none: T3 runs a title on a disabled instance), and bot-web's Set up
registers `claude-bots` off instead of turning it on (`GET /v1/bots-provider` `devWithClaude:
false`; readiness says to restart with `--with-claude`); without `--with-codex` it turns off a
set-up `codex-bots`, and Set up registers it off too (`GET /v1/codex-bots` `devWithCodex: false`). Real-model turns: only when asked, tiny, cheap model (`npm run openbots --
restart --with-claude` or `--with-codex`, then restart without it).

## OpenBots never modifies the agent config homes (`~/.claude`, `~/.codex`, `~/.mcp.json`)

**OpenBots never modifies the agent config homes (`~/.claude`, `~/.codex`, `~/.mcp.json`).** T3 runs
its built-in `codex` and `claudeAgent` instances on `~/.codex` and `~/.claude` of its `HOME` unless
settings say otherwise (the user's own with `OPEN_BOTS_DEDICATED_HOME=0`, below), so the launcher writes both OFF at every start, dev and
prod, each on an empty home of its own (`<t3Home>/builtin-homes/<id>`), and turns off project
overrides that turn one back on; `--with-claude` enables only `claude-bots` (FOUNDATION.md §11g).
Never re-enable them, and start every T3 (private QA ones too) through the launcher, never with
`t3 serve` by hand. `node scripts/qa/t3-builtins-e2e.ts` proves it on a private T3 with a canary
`HOME` (`scripts/lib/homeCanary.mjs`; by default stand-ins, no real CLI; `--real-cli` probes the PATH `claude`/`codex`).
One exception, the owner's call (2026-11-09): Claude Bots sign in with the owner's own Claude Code
login store (`CLAUDE_SECURESTORAGE_CONFIG_DIR`, [provider instances](provider-instances.md)), so
Claude Code itself may refresh that one login there, as any `claude` the owner runs does. Nothing
else of `~/.claude` is read or written for Bots, and OpenBots never touches the store. The same for
Codex Bots and the owner's Codex login (2026-12-27): a link to `~/.codex/auth.json`, which Codex
itself may refresh; OpenBots never opens it (`control/codexSignIn.mjs`).

Bring in from Claude Code and Codex (docs/design/import.md) is the one read of those homes, and
it is the owner's own action: on a tap, `POST /v1/import/scan` (`admin`, the computer only) reads
exactly the places the design lists (agents, `CLAUDE.md` and `rules/`, auto memory topic files,
`SKILL.md` files, the `mcpServers` of `~/.claude.json` and `~/.mcp.json`, Codex's `AGENTS.md`,
`config.toml`, role layers, prompts and skills), each by its real path inside the home, a regular
file under its cap; never `.credentials.json`, `auth.json`, sessions, transcripts or history, never
a secret place. It writes nothing there, copies text only after bot-kit `redactSecrets`, and Bots
never read the homes. A dev launcher reads `OPEN_BOTS_TEST_IMPORT_HOME` instead; tests and QA always
set it to a fixture (`scripts/lib/importFixtures.mjs`).

## OpenBots' T3 runs with a dedicated `HOME`: `<state>/home`

**OpenBots' T3 runs with a dedicated `HOME`: `<state>/home`** (dev `~/opne-bots-dev/home`, prod
`~/.openbots/home`; 0700, `resolveT3`'s env, so every T3 process and every claude-bots session,
wrapper and probe it starts), never the user's (FOUNDATION.md §11h). The wrappers' state,
caches, telemetry and first-run setup land there. On by default, macOS too: there the dedicated home
links `Library/Keychains` to the user's, where Claude keeps its login (paths.mjs `ensureServerHome`);
`OPEN_BOTS_DEDICATED_HOME=0` turns it off. The bots instance gets the
user's AWS profiles by env pointers only (`AWS_CONFIG_FILE`, `AWS_SHARED_CREDENTIALS_FILE`, plus any
`NAME=path` in `$OPEN_BOTS_HOME_POINTERS` whose target exists, from `providerEnvironment`); never copy or link a credential into the
dedicated home. With it on, the bots settings hide the user's whole home from sandboxed shells
(`blockReadsOutsideWorkingDirectories` only hides `$HOME`) and re-allow node's install folder
read-only. `node scripts/qa/t3-dedicated-home-e2e.ts` checks it against the REAL home (size and
mtime only, no model call).

## A started, idle OpenBots sends nothing

**A started, idle OpenBots sends nothing** but two things it says: the provider checks T3 can't
switch off and, with apps on, Executor's app catalog. Every server the launcher starts runs with
`runtime.mjs` `SERVER_ENV` (T3's telemetry, its built-in relay trace exporter and OTLP off; the
supervisor refuses a config without every one), and `t3Settings.mjs` writes
`enableProviderUpdateChecks: false`. What T3 can't switch off is in docs/guide/safety.md "What leaves
your computer". The app catalog: each time OpenBots lists apps (at start, and when an app page or a
Bot's chat reads them; `control/executor.mjs` `executorCatalog`, cached 10 s), the launcher reads
Executor's feed at `catalog.executor.sh` for the catalog and its icons (measured: the supervisor's
own process); with apps off there is none. At start the
launcher also runs the provider CLIs as probes, which reach nothing: `--version`, a `--help`, and
the Codex sandbox trial (`control/codexBotsConfig.mjs` `codexSandboxTrialAsync`, awaited off the
launcher's thread, one ensure at a time: `codex sandbox -P
openbots … -- true` in an empty temp dir, which proves Codex's sandbox starts; it and a wrapper's
`--version` get their environment from one place, `codexEnvironment`, never the person's `HOME`), and the server's
own Claude capabilities probe (stream-json with no prompt, no tools, hooks off, nothing saved). No
probe starts a session. `node scripts/qa/server-offline-e2e.ts` proves it in a network namespace of its own
(a logging proxy and a socket sampler, with controls); rerun it after a T3 bump. Any other proxied
request, or a CLI run that is not one of those probes, fails it; `t3-builtins-e2e.ts --fake-only`
checks the probes on stand-in CLIs too. The browser a Bot's
computer runs (`computer/browserInstall.mjs`) is one https GET of a pinned archive, made only on the
owner's tap (`POST /v1/computer/browser/install`) or command (`openbots tools install`, or `openbots
setup` while a Bot's computer is on); the launcher never fetches it by itself. Every download of the
launcher's own (the server archive, glibc and patchelf, the sandbox tools, Executor, the browser,
Claude Code, `openbots update`) goes through `downloadFetch.mjs`: `HTTPS_PROXY`/`NO_PROXY` honoured
by itself (Node's `https.Agent` `proxyEnv`, no `NODE_USE_ENV_PROXY`), loopback never proxied, the
proxy's password never printed; a size, hash or signature failure that came through a proxy says a
proxy may be in the way. A new download uses it (its tests: `test/downloadFetch.test.mjs`).

## A restart starts no turn by itself

**A restart starts no turn by itself.** `t3Settings.mjs` writes `continueThreadsAfterServerUpdate:
false` (and off in every project override), and the supervisor writes it back off before each server
start, as the settings file changes, and every minute (a missing value counts as on: on is the
server's default, which it leaves out of the file). With it on, a Codex Bot's continued chat also
loses its read denies (verify:codex-bots-offline `p3-restart`). With it on, T3 answers a reply a restart cut with a new
run on its own "Continue where you left off" prompt, a paid turn nobody sent, on a model that can't
know which words of the cut reply reached the screen (qa-fresh Q-05). The cut reply keeps its words
and a "Cut short by a restart" card with Try again (bot-kit `chat/feed.ts`, from T3's
`server-recovery` note, so it survives a reload). Open chats and the connection notice say
"Restarting…" only on the launcher's word (`apps/openbots/src/restartIntent.mjs`): `openbots restart`
leaves an intent in the run dir, the supervisor's shutdown says `stopping: { for: "restart" | "stop" }`
in `/v1/health` before it closes, and the page keeps that last word (`lib/reach.ts`
`launcherRestarting`: also while the launcher answers and brings a crashed server back; at most
`RESTART_CAP_MS`, 30 s, for a restart that never came back). A stop on purpose says not running at once. `node scripts/qa/restart-mid-reply-e2e.ts --root
<state>/projects` checks it on the fake agent (`--real`: one Haiku turn); rerun it after a T3 bump.

## Bot sessions keep their temp files under `<state>/bot-tmp`, never the user's `/tmp/claude-<uid>`

**Bot sessions keep their temp files under `<state>/bot-tmp`, never the user's `/tmp/claude-<uid>`**
(the instance's `TMPDIR` and `CLAUDE_CODE_TMPDIR`, always the resolved path: through a symlinked home
spelling every Bash command ends "Exit code 1 … cwd-<id>", FOUNDATION.md §11j): Claude puts every session's
task outputs in `<tmp>/claude-<uid>/<cwd key>/` and lets a sandboxed shell write that whole dir. Each
Bot folder's settings deny the other Bots' key dirs there, and `CLAUDE_ENV_FILE`
(`<state>/control/bot-shell/<slug>.env`) gives each Bot shell its own `$HOME` and `$TMPDIR`
(`<key>/home`, `<key>/tmp`: writable, nothing of the host's in them); the user's `claude-<uid>` is
denied to every Bot. A delete removes the Bot's key dir and env file. Any script that runs a Bot
session by hand to check this must pass the instance's `TMPDIR`/`CLAUDE_CODE_TMPDIR` too (verify:bots-offline
does; the other offline scripts still use the system temp, scratch keys only).

## Design tokens live in `packages/bot-ui/src/styles/theme.css`

**Design tokens live in `packages/bot-ui/src/styles/theme.css`.** No hex colors in features;
use the token utilities (`bg-canvas`, `bg-surface`, `text-strong`, `text-muted-foreground`,
`text-faint`, `border-border-soft`, `shadow-float`, `bg-bot`, …). Add a token there if missing.
Light/dark is the `.dark` class on `<html>`, and the palette (light, dark, black, warm) is its
`data-palette`; Black is dark and Warm is light, so check light and dark, plus Black and Warm for a
new surface. Settings' chat width is `<html data-chat-width>` and its Motion › Reduced is
`<html data-motion="reduced">`: in CSS use `motion-reduce:`/`motion-safe:` or `@variant motion-reduce`
(never a bare `prefers-reduced-motion` media query, which misses the setting), and in JS
`prefersReducedMotion()` from `@open-bots/bot-ui/lib/reducedMotion`. JS reads a duration token with
`readCssDuration` (`~/lib/cssTime`), never `parseFloat`: the minified CSS says `.48s` (B1).

**No `:has()` on a row of a list that grows** (a feed row, a roster row). A `:has()` whose anchor matches every row makes each element that comes or goes restyle
the whole list: six such rules on the chat's rows were three quarters of the style time of a
streamed reply (`scripts/qa/perf.ts`, "stream: style recalculation"). Write the fact on the row
from the component instead (the feed's `data-joined`, `data-joins-next` and `data-reacted`,
bot-web `features/chat/rowJoin.ts`; its test fails on a `[data-row…]:has(` rule in theme.css). A
`:has()` on one control (a field, a dialog) is fine. One `:has()` with no anchor is left, the
switch's track in theme.css (`:has(> [class~=…])`): with the row rules gone its cost measured
inside the noise, and it should still become a plain selector when that block is next touched.

## UI primitives come from `@open-bots/bot-ui/components/*`

**UI primitives come from `@open-bots/bot-ui/components/*`** (Button, Dialog, Sheet, Menu,
Popover, Tooltip, Command, Input, Select, Switch, ToggleGroup, ScrollArea, Kbd, Empty…).
Don't add a parallel set. Right-click menus: `ContextMenu` + `ContextMenuTrigger` from
`components/context-menu` (our own; T3 has none) with menu.tsx's `MenuPopup`/`MenuItem` inside.
Phone bottom sheets: `components/drawer` (our own, on Base UI Drawer:
`Drawer` with `swipeDirection`, `DrawerPopup side="bottom" | "end"`, `DrawerHandle`,
`DrawerTitle`, scrolling body in `DrawerContent`; drag, flick, motion tokens built in), not the
Dialog-based `Sheet` copy. The tablet's Bot panel is T3's own right panel (simplify-v04 change 1):
`components/RightPanelSheet` with `components/DiffPanelShell` (`mode="sheet"`) inside; the
desktop column uses `DiffPanelShell` too (`mode="sidebar"`, its header row holds Close).

## Shared logic goes to `packages/bot-kit/src/<area>/`

**Shared logic goes to `packages/bot-kit/src/<area>/`** (pure TS, effect/Schema, tests next to
it; exported as `@open-bots/bot-kit/<area>` via `src/<area>/index.ts`). It compiles with
`lib: ["ESNext"]`, so DOM APIs fail there by design. React, DOM and atoms stay in bot-web.

## Every owner-facing failure says a status word

**Every owner-facing failure says a status word** (`apps/openbots/src/statusWords.mjs`
`STATUS_WORDS`: word → one next step; research 28 §5 item 6). The CLI's `die(message, WORD)`
prints `[openbots] error: …` then `[openbots] <next step> (WORD)` on stderr (stdout stays empty,
`--json` too), never a stack unless `--verbose` (an uncaught error is `INTERNAL`); a module
throws `new StatusError(WORD, …)` (or sets `error.word`) and the caller passes
`wordOf(error, FALLBACK)`. The control API adds `word` to every error body (`httpWord`: the
error's own, a known `code`, else its HTTP status's). docs/guide/troubleshooting.md "Status
words" is the ONE table (same words, order and next steps); `scripts/check-status-words.mjs`
(`npm run check`) fails on a word missing there, a guide that differs, or a launcher `die()`
without a word.

## Credential patterns live in ONE place, bot-kit `secrets`

**Credential patterns live in ONE place, bot-kit `secrets`** (`packages/bot-kit/src/secrets/`:
`SECRET_RULES` (T3 Tots' `SECRET_KEYS` shapes, ours, the Telegram token, secret-file and OpenBots
state paths), `maskSecrets` (channel replies), `findSecretKinds` (a shared Bot), `redactSecrets`,
the Slack/Telegram token checks and their redaction, `looksLikeCredential`). A new mask, check or
redaction imports it (the launcher through kit.mjs `bot-kit/secrets`, `channels/kit.mjs`
`secrets`); `scripts/check-secret-patterns.mjs` (script tests, so `npm run check`) fails on a
credential regex anywhere else (`secret-pattern-ok: <why>` for one that only looks like it).

## Local preferences

**Local preferences** (this browser): `usePrefs()`, `readPrefs()`, `writePrefs(patch)` from
`~/lib/prefs` (bot-kit `prefs`, key `openbots.prefs.v1`): `defaultModel` for new Bots (resolve it
with `resolveDefaultBotModel(prefs, providers, { botsInstanceId, allowAnyProvider })`),
`newBotIntro` (new Bots start with the creation intro; the create form's Skip intro default),
`welcome.seenAt`, `roster` (`showRawT3Projects`, `sectionOrder`, `pinOrder`: the sidebar's local
layout; which Bots are pinned and in which section is BotState). The theme stays in bot-ui's
`useTheme`. No notification prefs: the in-browser switches never fired and are gone (research 18
bug 1); notifications are the launcher's pushes (Web Push "This device" is docs/hld/phone-loop.md
§5.5). Their old `notifications`/`bots` keys stay in storage, unread.

## Push notifications

**Push notifications** (ntfy and Web Push, sent by the launcher; FOUNDATION.md §13) are not local prefs:
`usePush()`, `savePush(patch)`, `setBotPush(slug, on)`, `sendTestPush()` from `~/lib/push`
(bot-kit `notify` for the types and pure helpers). Per-Bot push is the launcher's `mutedBots`:
the details pane's switch, kept while push isn't set up too. The page never calls `new Notification()`:
every notification is the service worker's, from a push. This browser's Web Push subscription
("This device") is `~/lib/webpush` (`enableDevicePush()` from a tap, `disableDevicePush()`,
`removeDevice(id)`, `testDevicePush(id)`, `syncDevicePush(info)`; which launcher entry is this
browser's: localStorage `openbots:webpush:v1`).

## The installable app

**The installable app** (docs/hld/phone-loop.md §5; feature `pwa`): `public/manifest.webmanifest`
and icons (`node scripts/make-icons.mjs` renders them from the favicon's face), and a hand-written
service worker, `src/sw/sw.ts` (wiring) over `src/sw/routes.ts` (pure decisions, tested), built by
vite.config.ts's `openbots:service-worker` plugin as `dist/sw.js` with its precache list (the
~3.4 MB shell) and `openbots-build.json`'s build id injected. Rules: it never intercepts another
origin's request (the server, the launcher API, attachments) and never caches an API answer;
pages are network-first (2.5 s) with the saved shell as the fallback; `/assets/*` cache-first. The
worker must stay ONE file (a classic script): the build fails if it imports a chunk, so never
import from `src/sw/` in app code (copy a constant, with a test that they agree, as `lib/reach.ts`
does). `~/lib/pwa` registers it only in a production build, in a secure context, and when
`/openbots.json` says `serviceWorker: true` (Fable r1 change 8: the shared dev stack serves a built
bundle, so a dev launcher keeps it off unless `--service-worker`); otherwise it unregisters this
origin's worker and deletes its `openbots-*` caches. A waiting build shows the lasting "Update
ready · Reload" toast. `--no-service-worker` makes the launcher serve a self-removing worker
(static.mjs `KILL_SWITCH_WORKER`). `~/lib/reach` says which hop failed offline (this device, the
computer, the server on it; the `reach-banner` on chat screens, `connection-notice` elsewhere);
nothing is answerable or queued offline. A push's `?card=<request id>` opens the chat at that card
(features/chat/CardLink.tsx: ringed, or "Answered already…" when it closed). The needs-you count
sits on the tab title, the favicon and the app badge (features/pwa/badge.ts); the title names the
page after the count ("(2) Chief of Staff · OpenBots", "Settings · OpenBots": `pageTitle`).

## Server data comes from the adapter's atoms

**Server data comes from the adapter's atoms** through `t3` in `~/connection/client` and the
hooks in `~/connection/hooks` (`useActiveEnvironment`, `useShellState`, `useServerInfo`, …).
Don't build Effect layers or open sockets in features. Run adapter commands with
`runCommand(t3.<area>.<command>, input)` from `~/lib/commands`.

## Writes outside project roots go through the launcher control API

**Writes outside project roots go through the launcher control API** (`~/connection/control`),
never through T3 or the browser. Inside a project, use `t3.files.*` (T3's file RPCs).

## No credential goes to the server's port unless this install's server holds it

**No credential goes to the server's port unless this install's server holds it**
(`apps/openbots/src/serverGuard.mjs`; review of fix/cli-polish: while T3 is down or restarting,
another program, another user's on a shared host, can take the port). In the supervisor every
bearer comes from the guarded launcher session (`limitsSession.token()`: limits, session
restarts, saved rules, chat deletes) or the notifier's guarded need-token; the remote gate
forwards a phone's request only while the guard passes. A new worker that connects to T3 with a
credential takes its token from one of those, never from a cached copy across a lost connection.

**The look at the port is not the check that counts: the connection is.** The server can end, and
another program take the port, between the look and the send (it happened on a CI runner). So a
request that carries a credential goes out on a connection from `checkedConnection`: opened first,
its other end checked (Linux: the far end's own row in `/proc/net/tcp`; macOS: `netstat`, or
`lsof` when `netstat` exits 0 with no output, listener.mjs `macSockets`), then written to. `lsof` shows this
account's programs alone, so nothing seen there is "can't tell" (`listening: null`), never a free port. That covers the ticket request, the WebSocket's upgrade, a phone's request through the
gate and the signed webhook posts. The launcher's `loadScriptClient()` refuses a call without a
`connection`. With Node's `http`, pass it as `createConnection` and leave `agent` out: beside one,
`agent: false` included, Node ignores it. Never `fetch` a credential to that port.

**When the server ends, the sessions the launcher gave out end with it.** The launcher's and the
notifier's are dropped at once and revoked before the server is started again
(`limits/sessionRevoker.mjs`), so one that did reach another program is refused from the server's
first answer on. A revoke that fails holds the start for 10 s at most; then the server starts, the
launcher uses a new session, and the revoke is tried until it works (the log says a failure at once, and a wait for
a server that is ending or starting only after 30 s), by the next launcher too
(`run/sessions-to-revoke.json`: ids, never a bearer). A phone's and a browser's own sessions are not
ended by a restart: for a phone's the checked connection is all there is, and for a browser's the
question below.

On Linux the guard fails closed when /proc can't tell; with another program on the port it
revokes the issued session. `start` counts the server as up only when its process group holds
the socket.

### The page on this computer asks first

**A page on this computer sends the server's port nothing until the launcher proved that OpenBots'
own server holds it** (`packages/t3-adapter/src/askFirst.ts`, `apps/bot-web/src/connection/serverPort.ts`).
An open page retries by itself, so without this a program that took the port while the server was
down got this browser's session within a tenth of a second, again and again. A page can't see who
holds a port; the launcher can. The question (`POST /v1/browsers/proof`) carries the browser's id
and a fresh nonce, never a key, and the answer is an HMAC only this browser's launcher can make
([control-api.md](control-api.md#does-openbots-own-server-hold-its-port)). No answer, a wrong proof
or a no: nothing is sent.

- **Every road goes through the gate:** each HTTP request, the WebSocket and the ticket in its
  address, an upload, a picture, a file or a page opened by its signed address. A new road uses
  `t3.beforeSend(url)` or `t3.fetchFile(url)`. Never put a signed address in `src` or `href`: the
  browser sends that when it likes, unasked (a lazy picture scrolled into view, a link).
- **An open socket stands for the server only on the launcher's word.** Once it is open the page asks
  again with the first answer's mark, and only `still` (the same server process as at the first
  question) spares later requests the question. Never put a time in its place: how soon the launcher
  starts the next server, or how late a slow computer asks, must not matter.
- **Everything goes to 127.0.0.1, the question too**, however the page was opened (`onIpv4`): OpenBots
  listens there only, and `localhost` may reach another program on [::1] with the same number. Such a
  program could pass the question on to the launcher, keep the yes until the server had ended, and get
  the page's sign-in (tried: 3 of 3).
- **The question is one more call to the launcher, so a tab must be able to make one.** A browser opens
  six connections to one address for all its tabs; `connection/launcherPlaces.ts` leaves one free
  ([launcher-events.md](../design/launcher-events.md#many-tabs-in-one-browser)). Hold no other
  connection to the launcher open without a place, and don't take a yes from another tab: it proves
  nothing about when it was asked.
- **A yes counts only for the server whose key it was proved with** (`serverPort.ts` `ask`). A program on
  the launcher's port can give this browser a key of its own, when the person connects while it sits
  there, and prove that one honestly. So another server's key never speaks for this one, a key that a
  pairing brought counts for that pairing's own requests alone (they carry no sign-in), what waited
  for a pairing that replaced a sign-in isn't sent, and a tab keeps to the key its own sign-in came with
  (`launcherKeyOfThisPage`) until that is good for nothing, then loads again. One server is saved at
  an address: connecting replaces the one there before (`connection/pairServer.ts`).
- **A browser the launcher has no record of gets no proof**, as from another program on that port: one
  unseen for 60 days, signed out over 30 days ago, past the 256 kept, or whose list was lost. Nobody
  can tell it which, and the server can't either, since nothing is sent there. So the page says both and offers
  **Connect this browser**. What it kept goes after its week (`connection/keptData.ts`).
- **What counts as this computer** (`onThisComputer`): every spelling of loopback and, on a page opened
  on this computer, any plain http name. Only https and another computer's number go unasked, so a
  spelling nobody thought of is asked about.
- **A browser on this computer without a launcher key sends nothing** and reads as signed out: it
  can't ask. So a pairing code alone connects only another device.
- **The launcher's own port is asked too, before this browser's launcher key goes there**
  (`apps/bot-web/src/connection/launcherGate.ts`; `about: "launcher"` in the same question). A call that
  carries the key goes through `launcherControlClient()` or `launcherFetch(key)`, never a plain `fetch`
  or a client of its own. While the event stream is open to the launcher process that answered, calls
  ask nothing.
- **An answer counts for 5 s after the page asked, by the page's own two clocks, and never later**
  (`PROOF_TIMEOUT_MS`), however good its proof. The time is read last, after the proof was checked. Don't
  take a later one by a time the launcher gives: that is another clock. So **a launcher that takes longer
  than 5 s every time never connects**; the page says that its port takes too long.
- **A launcher that is slow for a while is asked again**, with a new nonce, while someone waits. Each call
  waits 30 s at most (`WAIT_MS`), and a press that takes several calls has that once for them all. Then it
  fails and is never sent: what a person pressed must not happen minutes later. An Allow of an edit with
  no word from the launcher for 30 s ends the same way (`heldEdits.ts`), and its card says so.
- **A read that failed goes again once when the launcher is back** (`onLauncherBack`). A path that fails
  again tells nobody, until a new event stream is open: else one path that never gets through and one that
  does would call each other's readers without end.
- **The connection's own limits stand still while the page asks** (`packages/t3-adapter/src/askingClock.ts`):
  they measure the server (3 s for its first answer), and the launcher may take longer to say who it is. Tell
  the adapter of the question itself only, never of a wait for something else, and give every question an end.
- A page anywhere else (a phone, through remote access) never asks: the launcher's gate checks that
  road itself.

**What stays open.** None of this is closed, so don't write that it is:

- **The moment between the answer and the send.** The server can end, and a program take its port,
  after the yes and before the page's bytes go out. That is milliseconds, or longer when the page itself
  is stuck in between (a busy tab, a computer going to sleep). A browser gives a page no way to check the
  connection it sends on, as the launcher does. The same moment exists when the server ends under an
  open connection, until the page hears that it closed.
- **What the browser loads again by itself.** A file open in its own tab, or a page an agent made shown
  in a chat, has its signed address in the browser. A reload, Back, or a tab the browser had put to
  sleep sends that address again, unasked. It opens that one file, until it expires.
- **A page open since before the update** runs the old code until it is reloaded.
- **Connecting while another program sits on the launcher's port.** That program can answer the page
  with a link of its own. It gets nothing this browser had, but the browser is then connected to it, and
  what is typed there from then on goes to it.
- **The launcher's port has the same moment** between its proof and the key. And a link's one-time
  ticket, a code typed on the Connect page and the old shared key's one swap go there without a proof:
  the browser has no key of its own yet to check one with.
- **A reload while OpenBots is stopped.** A program on the web app's port can then serve its own page
  on our address, and that page can read both keys from the browser's storage. (Read in the code, not
  tried.)

## Effect language-service rules

Effect language-service rules from T3's tsconfig apply (e.g. no `new Date()` in Effect code).
bot-web relaxes the browser-global ones like T3's apps/web does.

## Rules from the December 2026 work

Each rule came out of a review or a defect found between 2026-12-11 and 2026-12-17
([the decision record](../build/decisions-2026-12.md)). Each is stated once, here, with why and
where the code holds it today.

### Safety

- **Safety is only ever tightened, and a platform never ships by weakening it.** Where a platform
  has no equivalent of a protection, the feature is off there or refused with a sentence (a Bot's
  computer is Linux only, `computer/box.mjs` `computerRunsHere`; WSL 1 is refused, `NEEDS_WSL_TWO`).
  Why: a port that works by loosening the sandbox is a weaker product under the same name.
- **Never remove a pause, a deny, a confirmation or a limit because it surprised someone.** Propose
  the change instead. Why: Tasks' Stop pauses handoffs on purpose (bot-web `features/tasks/actions.ts`
  `pauseHandoffs`), so a chat a Stop made quiet does not take a queued handoff the next moment.
- **A fix never narrows what a privacy or safety pattern matches.** Change what prints instead, and
  probe any change to such a pattern against the old one on hostile shapes (other mount roots,
  flags glued to a path, redirections, braces). Why: a tidier home-path pattern once let a login name
  through in 11 shapes (`apps/openbots/test/logRedact.test.mjs`, "hides another account's home").
- **A rate limit on a credential never refuses the computer's own correct key.** Why: a signed-out
  tab or any local process sending junk could otherwise lock out the CLI and the guard's hook,
  which fails closed and would stop every Bot's tools (`control/server.mjs`, `own` before
  `limiter.retryAfter`; `control/bearerLimit.mjs`).
- **Nothing deletes a person's data on a mark, flag or cache older than 15 minutes.** Ask again.
  Why: a confirmation is consent for now, not for whenever a reload happens
  (`control/bots.mjs` `DELETE_FINISH_WINDOW_MS`).
- **An approval offered outside the chat's own card shows the whole thing approved, untruncated.**
  Otherwise the surface opens the card. A tap or key acts only on a row that has not moved for
  400 ms. Why: a long command in a one-line box was approvable unseen with one key (bot-kit
  `tasks/tasks.ts` `ALLOW_IN_PLACE_MAX`, bot-web `features/tasks/keys.ts` `ACT_SETTLE_MS`).
- **An answer that did not reach the computer is never sent again by itself.** The card says the
  press did not arrive and the person presses again. Why: an Allow applies only to what is on screen
  now (bot-web `connection/pressedAnswers.ts`).
- **Anything a browser keeps is deleted on sign-out, forget or refusal, aged out, and named in the
  safety guide.** Why: a copy on disk outlives the session that made it (bot-web
  `connection/keptData.ts` `KEEP_DAYS`, docs/guide/safety.md "What a paired browser keeps").
- **A race whose loser is a message answered twice or money spent twice is closed, or the feature
  stays off.** It is never an "accepted race". Why: the person pays for it (the fallback's Try again
  reuses the switch's own message and command ids, bot-kit `fallback` `fallbackFailedMessage`).
- **When a provider's API answered with a status, the status decides whether another model may
  answer.** Words decide only when there is no status. A 4xx other than 401, 403 and 429 never
  switches, except the API's own "credit balance is too low"; an unnamed failure never switches.
  Why: a failure that happens every time would walk every fallback model (bot-kit
  `chat/providerErrors.ts` `fallbackCause`).
- **`tightened` in `templateHistory.json` is filled only by a person who has read both lines.** A
  reworded red line is otherwise kept beside the new one. Why: a rewording once dropped "ask first"
  from a Bot's red line on update (bot-kit `bots/templateUpdate.test.ts`).
- **Every safety boundary and template red line in what Bots read is pinned by a test on the
  rendered files.** A prompt never names the word it forbids; it says what to call things instead.
  Why: prompt rewrites are read on every turn, and the copy guard scans those strings
  (bot-kit `bots/safety.test.ts`).
- **Anything the launcher downloads is pinned, https only (after redirects too), checked by size and
  sha256 before it is opened, and fetched only on a person's tap or command.** Why: the launcher
  runs what it fetches (`computer/browserInstall.mjs`, `providerInstall.mjs`).
- **Every listener binds loopback, the offline safety suite included.** Why: a developer's machine
  must not get an open port for the length of a run (`scripts/verify-bots-offline.mjs`, listener
  hosts).
- **A dev stack, CI and a test install never get the always-on service, as a rule in code.** Tests
  never read or write the real crontab or the user's systemd folder. Why: a test must not change
  how a contributor's own computer starts (`service.mjs`, `defaultServiceRefusal`).
- **A new default reaches an existing Bot only through the product's own path, on the person's
  tap.** Never by rewriting their data. Why: their choice wins (the default model, `RECOMMENDED_BOT_MODEL`
  in bot-kit `prefs`, moves other Bots only from Settings).
- **A limit of another program that a Bot's safety depends on is measured, written next to the
  code, and held by a check.** Past it the product refuses with words; a file the other program
  would ignore is never written. Why: Claude Code ignores a settings file over 2 MiB whole, sandbox
  and all, and the Bots settings once grew past it (`control/botsSettings.mjs`, the size bound;
  `apps/openbots/test/botsSettingsBound.test.mjs`).
- **"Never writes X" holds by construction.** The last fallback is a constant that cannot grow with
  the host, and a test gives the function a limit under every other fallback's size. Why: a
  "smallest" lock-down still carried host lists the environment could make large
  (`control/botsRules.mjs` `lastResortRules`).
- **A safety rule proven on one platform is not proven on another.** A change to what a Bot or a
  group chat seat is denied runs the offline suites on Linux and on macOS (the nightly's `safety`
  and `safety-mac` jobs). A deny that must hold under both sandboxes names the most specific path
  that exists, because Seatbelt lets an equal-path allow win where bubblewrap does not
  (`control/roomSeats.mjs` `seatDenyPlan`).
- **A fix that adds one sandbox entry per item of a list gets a bound in the same change,** and past
  the bound the feature refuses with words; it never drops a deny silently. A cap is never cut to
  make room. Any change to what is denied is run at its cap on both systems. Why: a second entry per
  Bot doubled the macOS sandbox profile to 1.3 MB at the 500-folder cap and every command failed
  (`MAX_DENIED_BOT_FOLDERS` in `control/roomSeats.mjs`; check (q) in the Bots' offline suite).
- **The launcher never runs `git` to answer a question it can read from files.** Why: on a Mac
  without Apple's command line tools `git` is a stand-in that opens an install dialog
  (`paths.mjs` `gitCheckoutAbove`).

### App and launcher

- **Hiding a control because the computer is away never changes what the send path believes about
  the turn.** Why: a failed steer or queue once lost its words because the composer was told no
  reply was under way (bot-web `features/chat/ChatView.tsx` `composerTurn`).
- **A refusal with several causes carries a `code`, and the app picks its words by the code.** Never
  by the status alone. Why: one 409 can mean "already made in another window" or "transcripts kept"
  (`bot_exists`, `transcripts_kept` in bot-web `lib/bots/lifecycleCore.ts`).
- **The app decodes every launcher answer strictly before it reads it.** A field is loosened only
  when a real version gap shows up, with a test. Why: a cast answer fails later, far from its cause
  (bot-kit `control/decode.ts` `shape`).
- **Work on the launcher's event loop gives it back.** No synchronous pass over a few milliseconds;
  measure the longest block, not the total. Why: every Bot's permission check waits on that loop
  (`control/roomStore.mjs` `ROOM_SEARCH.sliceMs`: 893 ms blocked before, 18 ms after).
  A program it waits for runs through `control/childAnswer.mjs`, never `spawnSync`: getting Executor
  ready held it 5 to 6 s in all on a first start (`test/executorAside.test.mjs`).
- **A recorded pid is signalled only while it is still that process** (`apps/openbots/src/ownProcess.mjs`):
  the record keeps when it began beside the pid, both are read again right before each signal, and a
  group is signalled only when everyone in it was started by ours. Never by a command line that merely
  names our folder: someone's editor or `tail` does too.
- **A stop says whether all of ours is gone, and what deletes, switches versions or starts another one
  goes on only then** (`cli/lifecycle.mjs` `stopUnlocked`, `control/executorSidecar.mjs`). Why:
  `uninstall` and `reset` deleted files a server that would not end still had open. What is left keeps
  a record (`leftBehind.mjs`), so the next command finds it.
- **A file another process reads is replaced whole, by rename** (`pidFile.mjs` `writeWhole`, or
  `fsguard.mjs` `writeManaged` inside a managed root), and so is one the next start reads. Why: a file
  rewritten in place can be read empty, and a full disk mid-write left a cut server `settings.json`
  that stopped every later start. `apps/openbots/test/cutFiles.test.mjs` lists each write that isn't
  whole with why a cut copy is harmless; a new one fails it. A reader that finds a file cut anyway
  moves it aside as `<name>.cut-<time>` (`setAsideCut`, never deleted), starts on defaults only where
  defaults are the safe side, and says so once (`SETTINGS_SET_ASIDE`). The cut server settings stay
  listed by `openbots status` and Settings › Advanced › Diagnostics until the person deletes them (`setAside.mjs`:
  the file itself is the record).
- **A guard's exception names the smallest file that needs it.** A move that would widen an exception
  to a whole module moves the excepted code out instead. Why: an exception hides everything beside
  it (`apps/openbots/test/kit.test.mjs` names `cli/devFakeAgent.mjs`, not all of `cli/`).
- **A drawing path that replaces another turns on only where identity is proven** (engine, raster
  path, density); elsewhere it is off, and a test fails if that gate is removed. Why: headless Chrome
  with the GPU off proves nothing about a GPU, Safari or the desktop app.
- **A control that does nothing is not shown.** Why: clutter is the commonest complaint about the app,
  and a row that says "not active yet" is clutter.
- **A file's variables reach the launcher's environment only through `applyEnvFile`**
  (`apps/openbots/src/serviceEnv.mjs`), which ends by keeping loopback off any proxy the file set.
  Never copy `NAME=value` pairs into `process.env` another way. Why: a `config/host.env` with a proxy
  in it once undid the guard the launcher ran at its start, and its calls to this computer, keys and
  all, went to the proxy.
- **A hold read off the clock in render wakes through `useWakeAt`** (`apps/bot-web/src/lib/wakeAt.ts`),
  never a bare `setTimeout` keyed on the release time. Why: a timer can fire a moment early; the
  render still holds, works out the same time, and the timer is never set again, so a finished reply
  showed as working for 30 s.
- **Text sizes come from the type scale; 44 px finger sizes use `touch:`.** Use `text-13` and its
  siblings from bot-ui's `theme.css` (rem, so they follow the person's text size), never
  `text-[13px]` or `leading-[18px]` (`scripts/test/type-scale.test.mjs`). A 44 px size or hit area
  uses `touch:` (a phone's width or any coarse pointer), or `finger:` and `finger-hit` past a phone's
  width, never `max-md:` alone (`scripts/test/touch-sizes.test.mjs`). Why: px words don't grow, and
  a width-only rule gives a phone held sideways and a touch tablet desktop targets.
- **A guarded write over many files may wait for the disk off the event loop, never skip it.** Use
  `fsguard.mjs` `writeManagedAsync`: the data is fsync'ed before the rename, the folder checks run
  before and after it, and two writes of one file land in call order.
- **Nothing async runs inside `ensureBotsSettings`.** It runs in one synchronous pass inside
  `withCanonicalPaths` (`paths.mjs`), whose answers are dropped when the pass returns; an await
  inside it would let another pass read stale answers. The launcher runs the whole pass in a worker
  thread (`ensureBotsSettingsWhenFree`); code there that makes or removes a Bot's or a seat's folder
  awaits `settingsSettled` first. Nothing else holds that thread for long either: a list of every Bot
  is read in turns (`listBotsInTurns`), and a check that must hold in one turn reads only its own Bot.
- **The Slack gateway journals DMs in arrival order.** Anything that awaits before `append` keeps
  each line waiting for the one before (`channels/gateway.mjs`). Why: a later DM journaled first
  could burn a pairing code or reorder a person's messages.
- **The composer's field is not React-controlled.** Read and write it through the helpers in
  `features/chat/Composer.tsx`; never add `value={...}` back. Why: a controlled field restyled the
  whole composer on every key, and a plain `value` write is not on the browser's undo history.
- **Every duration, delay and curve is a token from bot-ui's `theme.css`.** No exit is slower than
  its enter, a key's action never animates, and reduced motion keeps the state change and drops the
  travel (`scripts/test/motion-tokens.test.mjs`): a `transition-transform` carries a
  `motion-reduce:` beside it, and an `Element.animate()` duration is read from a token, never a
  number typed in the file.
- **A chat page that is already loaded renders without `React.lazy`:** a new lazy page uses
  `chunk(load)` (`features/chat/chunk.tsx`).

### Testing and review

- **One guard, one test.** For a change that adds a route, changes what is sent, or changes what is
  drawn, remove each guard in turn and show which test fails; a guard no test holds gets one. A cache
  of a trust decision is accepted only when removing each of its comparisons fails a test. Why:
  reviews found guards nothing held (a body-shape check, a no-double-send rule, painter rules, a
  folder trust check). Take a guard out where the control is drawn: find the component's callers
  first (`git grep`), not only the file it lives in. Why: a removal on a screen that never draws
  the control fails nothing and proves nothing.
- **A test never depends on what the host has installed** (a browser, sandbox tools, a display, a
  cache, the real home, a live port): inject what it reads. Why: it passes on one machine and fails
  on CI (`apps/openbots/test/standInPath.mjs`, `scripts/test/hostIsolation.test.mjs`).
- **A test never waits a fixed count of fake milliseconds for real I/O** (a module load, a file
  read). Wait for the thing itself and fail by name if it never comes. Why: it fails on a busy
  runner (`packages/bot-ui/src/avatar/player.test.ts`).
- **A test helper's failure reaches its caller as a readable reason**, never a throw past the report.
  Why: a Chrome that did not start once failed four CI runs with nothing to read
  (`scripts/qa/browser.mjs`, `scripts/test/browserStart.test.mjs`).
- **A fix for lost words or data is checked live both ways**, with the fix and with it taken out, on
  the same build. A walk that depends on timing waits for the page's own signal, never a sleep.
- **A change to where focus starts, what a key does, a page's first paint or a test id is finished
  only after the `scripts/qa` scripts that walk that page ran on the merged tree.** Find them with
  `grep -l <test id or route> scripts/qa/*`. Why: CI runs only a sample of them (`.github/workflows/ci.yml`,
  "End-to-end sample"), and a stale step once sat unseen and failed 14 checks.
- **A failing script is compared with `main` before anyone calls it a regression or pre-existing.**
  A guess about load is checked by a re-run at low load before it is written down. A script that
  failed in a whole-suite run is run again alone, one script at a time, before it is compared. Why:
  scripts that start their own dev server collide when several run at once in one checkout, and a
  run like that is void on both trees.
- **A browser script is fixed only when it passes with a plain `PATH` and no extra shell
  variables.** Say which Codex, Claude Code and Node the run found. A cause "inferred from the pass"
  is a guess and is labelled so, until taking the fix out makes the script fail again on the same
  setup. Why: a script once passed in one shell and failed in a clean one, and the cause first
  written down for it was wrong.
- **A safety suite's header is read before its number.** The tools it found, how many checks ran and
  how many were skipped come first (`scripts/verify-bots-offline.mjs` prints each skip with its
  reason and counts ran, passed, failed, N/A and skipped). A run with skips exits 2 and is not a
  pass (`scripts/lib/offlineSandbox.mjs` `suiteExit`); a run with skips the last passing run did not
  have is void. Why: the same suite run without its sandbox tools skips whole groups of checks,
  and its number then means nothing.
- **A check that reports no data is neither pass nor fail.** Explain it by measurement (copy the
  probe out and run it alone) before the change it judges is called safe. When two runs of a safety
  check disagree, compare their exact settings first (`NO_PROXY`, ports, state folder). Why: one
  check once reported nothing because its own probe threw under a proxy setting, not because the
  sandbox let anything through.
- **An exit code is read before a number is believed.** A step that exits non-zero makes its run
  void, never a partial result (`exit 127` is "command not found", not a failing test). A gate's exit
  code is never read through a pipe: `scan … | tail` reports `tail`'s. Run it, keep `$?`, then print.
- **A message that states a result or an exit code is run in that case before it lands.** Why: a
  new suite header once said a run "exits 2" where it exits 1.
- **A pull request's green CI counts only on a head that contains today's `main`.** Merge `main`
  into the branch (never rebase) before it lands. Why: a repo-wide doc or list rule that lands in
  between fails only on the merge; two green pull requests once would have turned `main` red on the
  rule that every `scripts/qa` file has a row in `docs/dev/qa.md`.
- **When a guard's removal fails nothing in its own file's tests, run the whole suite with it
  removed,** on the change and on `main`, before saying whose gap it is. A guard nobody holds gets its
  test from whoever finds it, named by what it lets through, with a control that the same rewrite
  with nothing changed still passes (`apps/openbots/test/rulesAudit.test.mjs`).
- **Before a many-run measurement, one probe run prints the lines being counted,** and the script
  stops if it does not. Why: a measurement once asked for a section name that did not exist and
  counted nothing for 36 runs.
- **When the one failing browser script is the script a change alters, "passes alone" does not clear
  it.** Measure the failing check on three builds (the merged tree, the merged tree without the
  change's product hunk, and `main`), at least twelve runs each, and give the totals.
- **A check with more than one step runs from a script file**, never typed into an interactive
  shell, and keeps its logs until its result has been read. Text put into a shell command goes
  through a quoted heredoc or a file. Why: shells split an unquoted list of flags differently (zsh
  passes it as one word), and a backtick inside a double-quoted string runs as a command.
- **A slow test's coverage is not cut without something else running the rest.** Why: CI sets
  `OPEN_BOTS_FEED_SEEDS: all` for the feed's generated cases; run bot-kit with it before pushing a
  feed change.
- **One long check at a time in a checkout.** An e2e, perf or pixel run owns its checkout until it
  exits; nothing edits or checks out files under it. A run that shared its checkout with an edit is
  void. A stopped perf or e2e run can leave its headless Chrome: find it by its working folder and
  stop it by PID.
- **Phone app checks run only in a checkout set up for it** (`npm run setup:mobile`). Why: the cache
  they leave makes a typecheck elsewhere report hundreds of false errors.
- **Every image committed is looked at by a person first.** None shows a host name, a home path, a
  real name, an email or a real account. Why: the private-word scan does not read pixels.
- **A safety check proves its own precondition.** A session the suite runs refuses missing
  settings (`scripts/lib/offlineSandbox.mjs` `writeSessionSettings`); a check that claims "the
  sandbox refuses X" asks for a witness (`witness: true`) and reads `run.sandboxProblem`; a check
  reads only the files its own session made (`run.fresh`). A proof run whose precondition was not
  asserted is void, whatever it printed.
- **An offline suite's scratch host is never inside a person's real home or install.** Pass the
  Codex suite `--scratch <a folder under your state folder>` and read where its header says the
  scratch host was.
- **"Flaky" is a count on two trees, never a word.** A check that fails more often on a change than
  on `main` belongs to the change until its cause is named with file and line, or the same number of
  runs on `main` shows the same rate. A control whose claim is "X can happen without the guard" may
  retry a bounded number of times until it sees X; a check whose claim is "X never happens" never
  retries its way to a pass.
- **Layered guards are removed together.** Two protections each enough alone pass every test when
  removed one at a time; say which pairs were removed. Before calling a guard unheld, look for the
  test its change added for it.
- **Anything with a cap is timed at its cap,** and a test's cost is read: a test over about 10 s
  says what it proves that a smaller one does not. Why: a settings write was never timed past a
  dozen Bots (26 s at 400), and one new test once made the launcher suite five times slower.
- **A browser script waits for a control to be enabled before it clicks it.** The helper's click is
  `el.click()`, silent on a disabled button (`scripts/qa/computer-e2e.ts` `pressable`).
- **A pure move is judged by script,** not by a "verbatim" claim: the added-not-removed lines
  classified, a suite's verdict lines compared in order, and the bytes where it is a safety file.
- **No work-unit label in a comment, a test title or a doc** (a team's name for a piece of work, a
  round, a finding id). Say what the code does and why; history lives in git.
