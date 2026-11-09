# Bumping T3

Moving the T3 pin to a newer release.

`npm run t3:bump` (newest nightly) or `npm run t3:bump -- <tag>`: moves the submodule and
`t3-pin.json` together, pins the release's server archives (below), installs this host's as the dev
stack's runtime, reinstalls, runs lockstep,
typecheck, tests, build and `verify:codex-bots-offline`, and lists changed bot-ui copies. Then
`npm run sync-ui -- update`, re-run `npm run check -- --build --smoke`, run the two Codex e2es it
prints against a fresh `preview:web` (`scripts/qa/codex-bots-stub-e2e.ts`: the approval gate;
`scripts/qa/codex-honesty-e2e.ts`: a Codex turn's tokens in the details pane and the model card; both
on a stub model, private ports), and commit what it prints. Weekly by default; CI runs
a daily compile canary against T3 main (`.github/workflows/t3-canary.yml`). The bump stages the
`vendor/t3code` gitlink (lockstep and setup read the index) and runs the launcher's suite too
(`t3Tools.test.mjs`).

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
