# OpenBots: agent guide

OpenBots is a self-hosted "AI teammates" web app (Grok Bot style) built on top of an
**unmodified, pinned T3 Code**. T3 is the backend (its server, from T3's own release archive pinned
by sha256 in `t3-pin.json`); we build the UI
(`apps/bot-web`) and small pure-TS packages. T3's own client packages are imported in exactly
one place, `packages/t3-adapter` (see "The T3 adapter").
Design: `docs/hld/open-bots-hld.html`, `docs/hld/mockup.html`. Build plan: `docs/build/PLAN.md`.
Foundation decisions and gotchas: `docs/build/FOUNDATION.md`.

**Direction (owner, 2026-11-08): `docs/build/v07-plan.md` wins over older rules here.** OpenBots is
an open-source Grok Bot: Grok's seamlessness is the bar; approval-first and local custody are no
longer the pitch, and safety rules that cost seamlessness are to be loosened (Grok-style per-Bot
permission rules). It deploys like T3 Code: standalone on a Mac, or on an always-on host that
desktop, phone and browser clients connect to. Reuse T3 (server, client runtime, `apps/web` UI)
before building anything; build our own only when a feature absolutely needs it.

**The name** (PLAN "Name: OpenBots"): every string a person reads says **OpenBots** (bot-web's
`APP_NAME`, specs record `CREATED_WITH` = `OpenBots@<version>`). Identifiers keep their
spellings: the CLI `openbots`, `~/.openbots`, `~/opne-bots-dev`, the `@open-bots/*` packages,
`OPEN_BOTS_*`, storage keys, test ids, the intro marker `[open-bots intro]`, the MCP server
identity `open-bots-connectors` and its `open-bots/*` `_meta` keys, and code comments. Share
files export as `.openbots.json`; `.openbot.json` still imports.

## Don't disrupt the user's T3

The user runs two live T3 servers on this machine and is working in them (they also run you).

1. **Ports 3773 and 3774 belong to the user.** Never connect to them, stop them or change them.
   Our isolated server is **4773**, its launcher control API **4779**; bot-web dev is **5174**.
   The launcher (every command, including `status`), bot-web's pairing, its "Open in T3" links and
   the script client refuse ports 3773/3774 on ANY host (`reservedServerReason`, `pairingRefusal`
   in the adapter: hostname checks cannot be complete).
2. **All dev state lives in `~/opne-bots-dev/`** (`$OPEN_BOTS_DEV_DIR`), never in `~/.t3`. The
   launcher refuses any state directory inside (or containing) `~/.t3` or any dir in
   `$OPEN_BOTS_LIVE_T3_DIRS` (other live T3 installs' state dirs, ":"-separated, relative to `$HOME`
   or absolute), under every spelling of `$HOME`, before creating anything. `~/.t3` is the live
   T3's home and scratch area. Never write to any of them, and never read from them either: on an old glibc the launcher
   fetches its own pinned Debian glibc and patchelf (`src/compatFetch.mjs`; FOUNDATION.md).
3. **Never run the user's installed `t3`** (`~/.local/bin/t3`) for anything stateful: no
   `update`, `service`, `auth`, `pair`. Only the `t3` our launcher runs from its own runtime copy
   (`<state>/runtime/`, from the pinned release archive), pointed at the isolated home and port.
4. **Leave T3's git data in this repo alone.** The live T3 keeps checkpoint refs here
   (`refs/t3/*`). Never delete or rewrite `refs/t3/*`; never `git gc`/`git prune`;
   never `git clean -fdx` at the repo root; never `reset --hard` on `build/v1`; no force
   operations on `main`. Agent worktrees go in `.claude/worktrees/` (gitignored).
5. **Keep heavy work gentle.** Our scripts already run installs, builds, typechecks and tests
   under `nice -n 10 ionice -c3` with one package at a time. Never run T3's full monorepo
   build or test suite (`vp run -r …`, T3's root `build`/`test`); build only our packages.
6. **Browser checks use a throwaway profile.** With T3's preview tools, always
   `preview_open({ …, profileId: "incognito" })` and close your tabs when done. Or use
   `scripts/qa/browser.mjs` (headless Chrome, fresh profile each run).
7. **Kill only what you started**, by the PID you captured (`npm run openbots -- status` prints
   ours). Never `pkill`/`killall` by name. A script stops its own child with `child.kill()`, anything
   else through `scripts/lib/ownProcesses.mjs` (`ownProcessesOnly.test.mjs` fails on any other way).

## Repo map

```
apps/bot-web/            the web app (React 19, TanStack Router, Tailwind 4, Effect atoms)
  src/app/               shell frame, registry, router (core: rarely edited)
  src/connection/        client.ts (the one adapter instance `t3`), hooks, control.ts (launcher API)
  src/features/<id>/     one folder per feature; its register.ts plugs it in
  src/lib/               small app helpers (atom registry, runCommand, bots, prefs, push)
apps/bot-mobile/         the OpenBots app for iPhone/Android (Expo 58, RN 0.88: T3 mobile's versions; README.md,
                         SYNC.md); installed only by `npm run setup:mobile` (`openBots.overlay: "opt-in"`)
apps/openbots/           the launcher (bin `openbots`): runs the pinned T3 server, serves bot-web
  src/cli/               the `openbots` command's groups (bin/openbots.mjs parses and dispatches)
  src/control/           the launcher control API (loopback, bearer)
  src/limits/            the cap on automatic work, and the fallback switch
  src/events/            event triggers for routines
  src/proactive/         the morning brief and check-ins (webhook routines on the primary Bot)
  src/channels/          a Bot in a Slack DM or a Telegram chat
  src/notify/            push notifications through ntfy and Web Push
  src/computer/          a Bot's own browser in a box: its proxy and the computer MCP server
  src/remote/            remote access over Tailscale Serve, phones' device sessions
  src/skills/            the `openbots` skill pack `openbots skills install` copies
apps/desktop/            the desktop app for macOS and Linux (Electron): a window on the launcher, installed with npm in its folder
packages/t3-adapter/     THE ONLY importer of @t3tools/*: runtime wiring + our plain view types
packages/bot-kit/        pure TS domain logic (no React or DOM), one folder per area
packages/bot-ui/         UI primitives copied from T3 + theme tokens (styles/theme.css) + SYNC.md
packages/connectors-mcp/ per-Bot MCP adapter in front of Executor
packages/fake-agent/     scripted ACP agent: the dev and test provider (no model calls)
scripts/                 setup, overlay, dev, check and its check-*.mjs, scan-private, t3-bump, sync-ui,
                         qa/ (browser QA and e2e), test/ (the scripts' own tests)
vendor/t3code/           T3 Code submodule, pinned (t3-pin.json). NEVER EDIT.
docs/                    user guides, HLD, build plans, FOUNDATION.md; docs/dev/ for contributors
```

`scripts/overlay.mjs` mounts `apps/*` and `packages/*` into T3's pnpm workspace, except the
launcher and the desktop app (`"openBots": { "overlay": false }` in their package.json). It
mounts them with untracked symlinks under `vendor/t3code/apps|packages/<name>/`. That lets them
depend on T3's workspace packages with `workspace:*`. Their `node_modules` live inside
`vendor/t3code/…` and are symlinked back. Every folder in detail:
[docs/dev/repo-layout.md](docs/dev/repo-layout.md).

## Commands

Run them from the repo root. A checkout needs Node 26.14.0, T3's development Node (`.nvmrc` and
`.node-version` name it), and corepack for pnpm 12.26.0. Node 26 ships without corepack, so run
`npm install -g corepack` once. CONTRIBUTING.md's "Set up a checkout" has the first-run steps.

| Command | What it does |
| --- | --- |
| `npm run setup` | Submodule checkout, overlay mount, filtered pnpm install, the pinned server. ~30 s in a fresh clone or worktree. |
| `npm run dev` | Starts the shared dev server if needed, then bot-web's Vite on http://127.0.0.1:5174 (`OPEN_BOTS_WEB_PORT`). Stopping it stops Vite. |
| `npm run dev:web` | bot-web's Vite only (`OPEN_BOTS_WEB_PORT=5175 npm run dev:web` for a second one, from another worktree: one per checkout). |
| `npm run preview:web` | bot-web's production build (`apps/bot-web/dist`; build it first). E2E runs use it. |
| `npm run openbots -- start \| stop \| restart \| status \| logs \| pair \| token` | The dev server (:4773) and its control API (:4779). `pair [--web-port N]` prints a one-time pairing link. |
| `npm run typecheck` / `npm test` / `npm run build` | Every `@open-bots/*` package (`node scripts/ws.mjs test @open-bots/bot-kit` for one). `npm test` also runs the launcher's suite. |
| `npm run check` | The gate before handoff: vendor clean, mounts, lockstep, the T3 import boundary, the layer rules, the copy and status-word checks, the environment page, bot-ui copies, the avatars, the private-word scan, typecheck, every test (`-- --build --smoke` for more; the list: [commands.md](docs/dev/commands.md#npm-run-check)). |
| `node scripts/scan-private.mjs [--release]` | The private-word scan, of tracked files and of the commits `github/main` (else `origin/main`) doesn't have yet: their addresses must be GitHub noreply ones. Without a list the term part prints SKIPPED and passes (addresses are still checked); `--release` refuses to skip. |
| `npm run smoke:fake` | One fake-agent turn end to end against :4773. |
| `npm run verify:*` | Sandbox and permission checks against the real Claude and Codex binaries, most offline. |
| `npm run sync-ui` | Upstream changes to the copied T3 UI files. |
| `npm run t3:bump` | Move the T3 pin (today the stable tag in `t3-pin.json`) to the newest nightly, or `-- <tag>`, and rerun everything. |
| `npm run overlay -- status` | Show mounts and whether `vendor/t3code` is clean. |
| `npm run pack` / `npm run install-cli` | The installable npm package; the `openbots` shim in `~/.local/bin`. |
| `node scripts/release/tag.mjs` | Cuts a release's tag after the private-word scan; the `release` workflow builds every file from it into a draft release. [docs/dev/release.md](docs/dev/release.md) |

After adding a top-level file or folder to one of our packages, run `npm run overlay` so it gets
mounted. Every option of every command: [docs/dev/commands.md](docs/dev/commands.md). The
`verify:*` suites: [docs/dev/verify-suites.md](docs/dev/verify-suites.md).

## Rules

The Direction note above wins where a rule here says approval-first. The full text of each rule,
with its reasons and checks, is in [docs/dev/rules.md](docs/dev/rules.md).

- **Rules from the December 2026 work** (safety only tightens, one guard one test, no data deleted
  on a mark older than 15 minutes, approvals shown whole, tests independent of the host, and more):
  [docs/dev/rules.md](docs/dev/rules.md#rules-from-the-december-2026-work). The decisions behind
  them are in [docs/build/decisions-2026-12.md](docs/build/decisions-2026-12.md).
- **Reuse T3 first.** Before building anything, find what T3 Code already has in `vendor/t3code`
  and use it unmodified. A custom parallel needs a written reason in the design note.
- **Never edit, commit or `pnpm install` inside `vendor/`.** Our scripts restore T3's
  `pnpm-lock.yaml` after installing. `npm run check` fails if the submodule is dirty.
- **Only `packages/t3-adapter` imports `@t3tools/*`.** Everything else uses the adapter's plain
  types (`scripts/check-t3-imports.mjs`). See [docs/dev/t3-adapter.md](docs/dev/t3-adapter.md).
- **Each layer imports only the layers under it** (bot-kit no React or Node, bot-ui never the
  adapter's client, the launcher only its own files): `scripts/check-layers.mjs`, the table and each package's seams in
  [docs/dev/architecture.md](docs/dev/architecture.md).
- **Never import T3's `apps/web`.** Copy a component into `packages/bot-ui` with
  `npm run sync-ui -- add <path under apps/web/src>`, and wrap the copy instead of editing it.
- **Dependencies must already exist in T3's lockfile or catalog**, at the version range T3 uses
  (`catalog:` where T3 does). A new dependency needs a maintainer's OK and a note in FOUNDATION.md.
- **Tests and QA use the fake provider.** Real Claude or Codex turns only when asked: tiny, on a
  cheap model (`npm run openbots -- restart --with-claude`, then restart without it).
- **OpenBots never modifies `~/.claude`, `~/.codex` or `~/.mcp.json`.** Start every T3 through
  the launcher, never `t3 serve` by hand. Bot sessions get a dedicated `HOME` and their own temp
  dirs under the state dir, and an idle OpenBots sends nothing but the provider checks and, with
  apps on, Executor's app catalog (docs/dev/rules.md). One read is allowed: on the
  owner's tap, Bring in (`control/importReader.mjs`) reads the places `docs/design/import.md`
  lists, read-only, never a credential file, session or transcript, never through a link out of
  the home. Bots never read those homes. Tests and QA point it at a fixture
  (`OPEN_BOTS_TEST_IMPORT_HOME`), never the real one.
- **No credential goes to the server's port unless this install's server holds it**
  (`apps/openbots/src/serverGuard.mjs`).
- **bot-web code**: colors and durations come from the tokens in
  `packages/bot-ui/src/styles/theme.css`, UI primitives from `@open-bots/bot-ui/components/*`,
  server data from the adapter's atoms (`~/connection/client`, `~/connection/hooks`). Writes
  outside project roots go through the launcher control API (`~/connection/control`). A page in a
  chunk of its own uses `chunk(load)`, and the composer's field stays uncontrolled (never
  `value={…}`): [architecture.md](docs/dev/architecture.md#the-seams-to-know-package-by-package).
- **Launcher code gives its one thread back** (every Bot's permission check waits on it): the
  server's CLI on a spawn, many guarded writes through `writeManagedAsync` (fsync kept), nothing
  async inside `withCanonicalPaths`, and never `git` to answer what files say. The details and their
  tests: [architecture.md](docs/dev/architecture.md#the-seams-to-know-package-by-package).
- **Shared logic goes to `packages/bot-kit/src/<area>/`**: pure TS with its tests beside it. DOM
  APIs fail there by design.
- **Every owner-facing failure says a status word** (`apps/openbots/src/statusWords.mjs`).
  docs/guide/troubleshooting.md "Status words" is the one table; `scripts/check-status-words.mjs` checks it.
- **Credential patterns live in one place, bot-kit `secrets`.** `scripts/check-secret-patterns.mjs`
  fails on a credential regex anywhere else.
- **Environment variables** all use the `OPEN_BOTS_` prefix (the phone app's one Expo variable is
  `EXPO_PUBLIC_OPENBOTS_*`: Expo needs its own). Every one is in
  [docs/dev/environment.md](docs/dev/environment.md); `scripts/check-env-docs.mjs` fails a read it
  doesn't list.
- Effect language-service rules from T3's tsconfig apply (for example, no `new Date()` in Effect code).

## Testing and QA

- **Unit tests** are Vitest through T3's toolchain (`vp test`), in `src/**/*.test.ts(x)` next to
  the code. Test logic, not markup. Run one package with `node scripts/ws.mjs test @open-bots/bot-web`,
  one file with `node scripts/ws.mjs test @open-bots/bot-web -- src/lib/wakeAt.test.tsx` (a path
  under the package; the summary says `Test Files  1`).
- **The launcher's tests** are `node --test`: `node scripts/ws.mjs test openbots` runs them all as
  `npm run check` does, `node scripts/ws.mjs test openbots -- test/<file>.test.mjs` one file (or
  `cd apps/openbots && node --import ./test/standInPath.mjs --test test/<file>.test.mjs`). A
  package name `ws.mjs` cannot find stops it by name, never a run of nothing. A file
  fails when a process it started still runs at exit: wait for it or stop it by its PID. Test
  installs run with apps off (`test/standInServer.mjs`). Run them from a shell with no
  `OPEN_BOTS_*_PORT` set ([commands.md](docs/dev/commands.md#npm-run-typecheck--npm-test--npm-run-build)).
- **The repo scripts' tests** are `scripts/test/*.test.mjs` (`npm run check` runs every file in
  that folder: add a file, not a list entry):
  `node --import ./apps/openbots/test/standInPath.mjs --test scripts/test/<file>.test.mjs`.
- **The fake provider** (`packages/fake-agent`, instance `fake`) plays scripts: `/script demo`
  walks the mockup, `/approve <action>` asks for a tool permission, and plain text echoes.
  Launch threads in `runtimeMode: "approval-required"`, or no cards appear.
- **E2E runs use the production build**: the minified CSS differs from the dev CSS. Build with
  `node scripts/ws.mjs build @open-bots/bot-web` and serve it with `npm run preview:web`.
- **Drive the app in a browser** with a link from `npm run openbots -- pair`, either in T3's
  preview tools (`profileId: "incognito"`) or with `node scripts/qa/browser.mjs`, which runs a
  throwaway headless Chrome.

Test ids, the fake agent's scripts, phone and remote-access QA, and every e2e script:
[docs/dev/qa.md](docs/dev/qa.md). The whole e2e suite, the calm audit and the offline safety suites
(on Linux and macOS) run every night on GitHub (`.github/workflows/e2e-nightly.yml`), never on a pull
request: run the scripts that walk what you changed yourself.

## Worktrees

Every worktree gets its own `vendor/t3code` checkout and install. The pnpm store and npm cache are
shared, so `npm run setup` takes about 30 s. All worktrees share **one** dev server (:4773,
`~/opne-bots-dev`); each runs its own Vite on its own port and pairs with a link for it:

```sh
git worktree add .claude/worktrees/<name> -b <branch>   # or let your harness create it
cd .claude/worktrees/<name> && npm run setup
export OPEN_BOTS_WEB_PORT=5175                          # a free port per worktree
npm run dev:web                                         # http://127.0.0.1:5175
npm run openbots -- pair --web-port 5175
```

A worktree that changes the control API tests it with `node scripts/qa/control-sidecar.mjs`
instead of restarting :4779. The sidecar, footprints and pairing details:
[docs/dev/worktrees.md](docs/dev/worktrees.md).

## Where the details live

The per-area guides in `docs/dev/` hold what used to be the rest of this file. Older references
to a section of AGENTS.md by name point here.

| Section | Guide |
| --- | --- |
| Repo layout | [docs/dev/repo-layout.md](docs/dev/repo-layout.md) |
| Architecture: the layers, what may import what, where a feature's parts go | [docs/dev/architecture.md](docs/dev/architecture.md) |
| Commands; the verify suites | [docs/dev/commands.md](docs/dev/commands.md); [docs/dev/verify-suites.md](docs/dev/verify-suites.md) |
| Rules; environment variables | [docs/dev/rules.md](docs/dev/rules.md); [docs/dev/environment.md](docs/dev/environment.md) |
| The T3 adapter | [docs/dev/t3-adapter.md](docs/dev/t3-adapter.md) |
| The launcher control API | [docs/dev/control-api.md](docs/dev/control-api.md) |
| The bots provider instance; the Codex Bots instance | [docs/dev/provider-instances.md](docs/dev/provider-instances.md) |
| bot-web: adding a feature | [docs/dev/bot-web-features.md](docs/dev/bot-web-features.md) |
| Bots: folders, state and lifecycle | [docs/dev/bots.md](docs/dev/bots.md) |
| Avatars: the characters, their Lottie animations, the family switch | [docs/dev/avatars.md](docs/dev/avatars.md) |
| Honest routines and the cap on automatic work | [docs/dev/routines.md](docs/dev/routines.md) |
| Connectors (apps through Executor) | [docs/dev/connectors.md](docs/dev/connectors.md) |
| The Bots' sandbox on Linux (which bwrap, the floor, Ubuntu's AppArmor step) | [docs/dev/sandbox.md](docs/dev/sandbox.md) |
| Testing and QA | [docs/dev/qa.md](docs/dev/qa.md) |
| Performance against T3 Code's own web app | [docs/dev/performance.md](docs/dev/performance.md) |
| The weekly usage forecast in Settings | [docs/dev/usage-forecast.md](docs/dev/usage-forecast.md) |
| Worktrees | [docs/dev/worktrees.md](docs/dev/worktrees.md) |
| Bumping T3 | [docs/dev/t3-bump.md](docs/dev/t3-bump.md) |
| Releases: the workflow, the installer, the desktop builds, signing | [docs/dev/release.md](docs/dev/release.md) |

When you add a fact about one area, put it in that area's guide, not here.

## Commits

- Small, logical commits on your branch; Conventional Commit titles
  (`feat(bot-web): …`, `fix(bot-kit): …`, `build: …`, `docs: …`, `test: …`, `chore(t3): …`).
- End messages with `Co-Authored-By: Claude <noreply@anthropic.com>`.
- Author and committer are a GitHub noreply address (`…@users.noreply.github.com`), never a work or
  personal one: the repo is public, and the private-word scan refuses any other on a new commit.
- Never commit `node_modules`, `dist`, `.cache`, `~/opne-bots-dev` content, tokens or pairing links.
- Don't push unless asked.
