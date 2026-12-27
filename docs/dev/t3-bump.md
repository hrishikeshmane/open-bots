# Bumping T3

Moving the T3 pin to a newer release.

The pin is one of T3's stable tags (`t3-pin.json` `tag`), not a nightly: name a tag to stay on
stable releases. `npm run t3:bump` (newest nightly) or `npm run t3:bump -- <tag>`: moves the submodule and
`t3-pin.json` together, pins the release's server archives (below), installs this host's as the dev
stack's runtime, reinstalls, runs lockstep,
typecheck, tests, build and `verify:codex-bots-offline`, and lists changed bot-ui copies. Then
`npm run sync-ui -- update`, re-run `npm run check -- --build --smoke`, run the two Codex e2es it
prints against a fresh `preview:web` (`scripts/qa/codex-bots-stub-e2e.ts`: the approval gate;
`scripts/qa/codex-honesty-e2e.ts`: a Codex turn's tokens in the details pane and the model card; both
on a stub model, private ports), and commit what it prints. CI's canary
(`.github/workflows/t3-canary.yml`) runs our typecheck and tests against T3 main daily and this
bump to the newest nightly tag on Mondays; neither moves the pin. While it is red, `scripts/canary-issue.mjs`
keeps one open issue, "The server canary is red", with the first error: a comment when that line
changes, closed when a run passes. The bump stages the
`vendor/t3code` gitlink (lockstep and setup read the index) and runs the launcher's suite too
(`t3Tools.test.mjs`).

Before it installs, the bump moves `apps/bot-mobile/package.json` to the versions T3's mobile app
pins at the new commit (`scripts/lib/mobileDeps.mjs`). Two of them are T3's own patched tarballs,
named by file, and pnpm resolves every workspace manifest: a name T3 changed fails every install,
whether or not bot-mobile is installed. The daily canary failed on exactly that from 2026-11-24
until this was added. `scripts/test/toolchain.test.mjs` checks the committed file against the pin.

It also records a sha256 for every code parser source the new markdown library asks for
(`scripts/phone-parsers/pins.json`; `node scripts/lib/phoneParsers.mjs --record` alone does the same).
An address that no longer serves what was pinned stops the bump. Read that file's diff: a new line is
a file nobody here has checked before.

**Copies that import T3's translations.** T3's web app wraps its words in `gt-react` (from
v0.1.15). `sync-ui` sends a copy's `gt-react` import to `packages/bot-ui/src/lib/gt.ts`, which
returns the English text, and `i18n/messages.ts` is ported as `src/lib/messages.ts`. A copy whose
upstream was deleted stays as it is, recorded at its last commit with a note in `sync-manifest.json`;
`sync-ui` lists it as REMOVED on every run until bot-ui stops using it.

**The server is T3's release archive, pinned in `t3-pin.json`** (from `.3203` npm `t3` ships no
platform package; docs/hld/t3-runtime-fetch.md). The bump downloads the release's SHA256SUMS once,
records its sha256 and the linux-x64, linux-arm64 and darwin-arm64 archive lines in a `server`
block (darwin-x64 when the release has one; a missing required platform fails the bump), downloads
this host's archive into the shared cache (`~/.cache/openbots/server/<sha256>.tar.gz`), records its
size and checks it against the pin it wrote. `apps/openbots` has no npm dependency. Only
`npm run setup`, `openbots setup` and `openbots update` download it (`serverFetch.mjs`
`ensureServerArchive`; `OPEN_BOTS_SERVER_ARCHIVE` / `--server-archive <file>` instead, checked
against the same pin); `resolveT3` never downloads: it installs a missing runtime from the cached
archive (a private QA stack's scratch state dir does this, offline) or names `npm run setup`.
`package-e2e`'s `server` stage installs from a local `--server-archive` with downloads blocked.

**Going back a version writes the server's tables by name.** Before a newer server changes the chats'
database, OpenBots keeps a copy; going back puts it in place and closes what was open in it
(`apps/openbots/src/chatsSettle.mjs`). A server that renames one of those tables or columns would leave a
rollback with no version that starts. `npm run chats:check` (`scripts/check-chats-copy.mjs`, about 7
seconds; the bump and `npm run check` run it) lets the pinned server make a database of its own, copies
it, puts the copy back, and runs `chatsSettle.test.mjs` on that server's tables. When it fails, follow
what the server did in its migrations, in `chatsSettle.mjs` and in `test/chatsDatabase.mjs`. It can't see a
change inside a row's JSON or a new table that would do something by itself: read the new migrations for
those. A server that adds no migration needs nothing.

**The oldest Codex Codex Bots run on is the Codex the server installs by itself**
(`CodexInstallation.ts`), kept once in `apps/openbots/src/control/codexFloor.mjs`
(`CODEX_BOTS_MIN_VERSION`; `scripts/lib/codexOffline.mjs` re-exports it for the e2e skips). A bump
that moves the server's Codex fails `scripts/test/codexServerVersion.test.mjs` until the constant
moves with it; then update the number in `docs/guide/codex-bots.md` and `docs/guide/troubleshooting.md`.

**What a new server must still do**, since nothing fails by itself when it stops:

- `continueThreadsAfterServerUpdate` is read from settings.json at the start and while it runs, and so is
  `workflowsEnabled` (`t3Settings.mjs` keeps both off: a chat put back from a copy would go on by itself).
- While it changes its database it answers 503 with `{ "status": "starting", "migration": … }`
  (`httpResponseErrorGuard.ts`): the longer wait at a start and the port check read it.
- A linked machine and an outside agent sign in as `mcp-client`, a link's codes are labelled "· via …",
  and a Bot's own tools are no session (`src/signIns.mjs`; `node scripts/qa/sign-ins-e2e.ts`).
- A turn it starts by itself for background work has a `notification` from `background_task` and no message.
  Three of those that fail in a row are how the launcher knows a chat whose agent can't start
  (`control/startLoops.mjs`; `node scripts/qa/claude-stale-session-e2e.ts`).
- Where a user systemd runs, each agent is in a scope of its own (`app-t3code-agents-<hash>.slice/t3code-….scope`)
  with `sleep 2147483647` beside it (`agentScope.ts` `HOLD_SCRIPT`). A stop ends one the server left by exactly
  those words and names (`stuckHelpers.mjs`); the always-on workflow's `agent-scopes-e2e.ts` fails when they change.
