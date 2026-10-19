# The server runtime past T3 .3203: fetch the release archive, pin it ourselves

Status: decided (Fable, 2026-10-19); built on `feat/v06-runtime-fetch` (2026-10-19, "As built"
at the end). Unblocks the pin past `v0.1.1-nightly.20261016.3190` (V6 bump report "Needs you" 1).

## The problem

From nightly `.3203` on, npm `t3` no longer ships `@t3code/t3-<os>-<arch>`. Its 6 KB
`bin/t3.mjs` downloads the server archive from the GitHub Release on first run and checks it
only against that same release's SHA256SUMS. That check is trust-on-first-use: whoever controls
the release controls both the archive and the sums. Today our integrity story is npm's: the
exact platform package is pinned in `apps/openbots/package.json` and the lockfile's integrity
hash, installs work offline from the npm cache or our release tarball, and `runtime.mjs` copies
the package into `<state>/runtime/` (glibc-patched on old hosts). All of that loses its source.

## The decision

**Fetch upstream's release archive at setup/update time, verified against a sha256 we record in
`t3-pin.json` at bump time.** The npm `t3` dependency goes away. No download ever happens at
run time. This is the `compatFetch.mjs` pattern (glibc, patchelf) applied to the server itself,
and it reuses T3's own release artifact and its `install.sh` naming — nothing new is built or
hosted by us.

### Where the bytes come from

- `https://github.com/pingdotgg/t3code/releases/download/<tag>/t3-<tag>-<platform>-<arch>.tar.gz`
  (exactly what `vendor/t3code/scripts/install.sh` fetches; `stem` and `base_url` there).
- The archive is self-contained: the `t3` executable, `client/`, `node_modules/`,
  `resource-monitor/` — the same payload the platform package held.
- `OPEN_BOTS_SERVER_ARCHIVE=<file>` (or `openbots setup --server-archive <file>`) supplies the
  bytes offline; they are verified against the same pin. Mirrors `OPEN_BOTS_GLIBC_DIR`.

### How the pin works

`t3-pin.json` grows a `server` block, written by `npm run t3:bump`:

```json
{
  "tag": "v0.1.1-nightly.20261019.3348",
  "commit": "…",
  "pinnedAt": "2026-10-19",
  "server": {
    "sumsSha256": "<sha256 of the release's SHA256SUMS file>",
    "archives": {
      "linux-x64": { "sha256": "…", "size": 123456789 },
      "linux-arm64": { "sha256": "…" },
      "darwin-arm64": { "sha256": "…" },
      "darwin-x64": { "sha256": "…" }
    }
  }
}
```

- The bump downloads SHA256SUMS once, records its own hash (`sumsSha256`), and copies each
  platform's line into `archives` — one small download pins every platform.
- The bump then downloads this host's archive, verifies it against the pin it just wrote, and
  runs the whole test battery on it. The pin lands in a reviewed commit, like today's.
- A platform missing from SHA256SUMS fails the bump loudly (don't strand macOS silently).

### Who downloads, and where it goes

- **`openbots setup` and `openbots update` only** (and the checkout's `npm run setup`).
  Download to `$OPEN_BOTS_CACHE_DIR` (else `$XDG_CACHE_HOME/openbots`), named by sha256; verify
  the whole file before anything is extracted; extract to a staging dir; hand the staged dir to
  the existing `installRuntime` as `pkgDir`. Same `<state>/runtime/<key>/` layout, same stamp,
  same atomic rename, same `--version` trial, same glibc-patched copy on old hosts
  (`installRuntime` never cared where `pkgDir` came from).
- **`resolveT3` never fetches.** A missing runtime at start is an error naming the command to
  run (`openbots setup`, or `npm run setup` in a checkout), exactly like today's missing-package
  message. A Bot or a crash loop can never trigger a network fetch.
- The cache entry is kept, so reinstalls and new worktrees on one machine are offline.
- `t3Version()` reads the pin (the launcher package carries `t3-pin.json`) instead of
  `node_modules/t3/package.json`.

### What the npm package carries

The launcher, `dist/kit`, `web/`, `sandbox-tools/`, `t3-pin.json`, SHA256SUMS — and **no server
bytes**. `install.mjs` stops copying `node_modules/t3` and the platform package into
`versions/<v>/` (`serverPackageDirs` and `findPlatformPackage` retire); a version dir loses
the server's ~300 MB, and the npm 11 optional-dependency drop bug (QA v0.5 bug 4,
`missingPlatformMessage`) disappears with its cause.

### `openbots update`, verify and rollback

Order: download our new package (`--sha256` / npm integrity as today) → install it into
`versions/<v>/` → read its `t3-pin.json` → download and verify the server archive against it →
`installRuntime` → only then switch `current`, restart, health-wait, roll back to `previous` on
failure. The old version's runtime dir is untouched (runtime is keyed by T3 version), so
rollback needs no download. Prune runtimes no installed version pins, keeping two.

## Vendoring the archive into our own release instead: no

- **Size.** One platform's server is ~300 MB unpacked (measured: today's `<state>/runtime/` copy);
  one npm package carrying four platforms is not shippable,
  and per-platform optional packages rebuild exactly the machinery upstream just deleted (and
  reintroduce the npm optional-dependency bug).
- **Licence.** MIT, so redistribution is allowed — size and ongoing publish toil are the
  blockers, not law.
- **Simplicity.** Fetch-at-setup needs no publish pipeline, no mirror storage, and our release
  cadence stays decoupled from T3's.
- **One real risk**: upstream pruning old nightly release assets would break fresh installs of
  an old OpenBots pin. Mitigation now: the cache keeps the bytes per machine, and `--server-archive`
  installs from any copy. If pruning is ever observed, attach the pinned archive to our own
  GitHub release as a fallback URL at that point — a one-line `baseUrls` list in the fetcher,
  decided then, not built now.

## Supply-chain posture

- **Before** (npm platform package): to get code onto a user's machine an attacker had to
  control the npm package *at bump time*; after the bump, the lockfile integrity hash catches a
  registry swap.
- **After** (this design): an attacker must control the GitHub release asset *at bump time* and
  poison the archive and SHA256SUMS consistently before `t3:bump` hashes and test-runs them;
  after the bump, a swapped asset or sums file fails our pinned sha256. Equivalent posture, one
  trusted-channel swap (npm registry → GitHub Releases), both anchored by a reviewed commit.
- Strictly **stronger than upstream's own path**: `bin/t3.mjs` trusts the release's sums at
  download time, every time; we trust them once, at bump time, with tests run on the bytes.
- Run time is unchanged: no network, read-only runtime dir, the stamp check, Bots write-denied
  from the launcher and runtime as today.

## macOS

Same flow; `darwin-arm64` (and `darwin-x64` while upstream builds it) pinned in `archives`,
no glibc step. The one per-platform difference left in `runtime.mjs` is the compat branch,
which is already Linux-only. The bump test-runs only its own host's archive; the other
platforms are pinned from SHA256SUMS lines, so a Mac's first `setup` is where its bytes first
run. A macOS row in package-e2e (when a Mac runner exists) closes that gap.

## Migration from the platform-package install

- **Installed releases**: nothing in place to migrate. The first OpenBots release past `.3190`
  ships the new pin; its `update` fetches the archive before switching, old versions keep
  running from their embedded packages until pruned.
- **Checkouts**: the bump commit drops the `t3` dependency from `apps/openbots/package.json`;
  `npm run setup` fetches the archive into the shared cache and installs the runtime. One
  download serves every worktree.
- **Fallback**: `OPEN_BOTS_GLIBC_COMPAT`-style escape hatches stay; a pin at or before `.3190`
  still installs from npm (the code path is kept behind "pin has no `server` block" until the
  first new-style bump lands, then removed).

## The upstream ask (not posted; two lines)

> The `@t3code/t3-<os>-<arch>` npm packages gave downstream installers an independently pinned,
> offline-capable server install; the new bin/t3.mjs downloader verifies only against its own
> release's SHA256SUMS. Would you keep publishing the platform packages, or sign/attest the
> release archives (sigstore/GitHub attestations), so integrators can pin the server bytes?

Worth sending: cheap for them, and attestation would let us verify provenance, not just
immutability. We do not depend on the answer.

## What to build (the order for the implementing branch)

1. `t3-pin.json` `server` block + `t3:bump` writing and verifying it (fails if a platform is
   missing from SHA256SUMS).
2. `apps/openbots/src/serverFetch.mjs` (the compatFetch pattern: cache, sha256, staging,
   offline override) + `installRuntime` fed from the extracted archive; `t3Version()` from the
   pin; `resolveT3` error text for a missing runtime.
3. `scripts/setup.mjs` and `openbots setup` call the fetch; `resolveT3`/`start` never do.
4. `install.mjs`: stop embedding the server; `openbots update` order as above; prune unpinned
   runtimes.
5. Drop the `t3` npm dependency; keep the npm path for pins without a `server` block during the
   transition.
6. Tests: a pin/fixture unit suite (bad sums, truncated archive, wrong size, offline path), and
   a `package-e2e` stage that installs from a local `--server-archive`.
7. Then move the pin past `.3190` with the normal bump battery, and send the upstream ask.

## As built (2026-10-19)

Decisions the build made from what it found, each a narrowing of the above:

- **darwin-x64 is optional.** `.3348`'s SHA256SUMS lists linux-x64, linux-arm64, darwin-arm64 and
  two win32 zips, no darwin-x64. The bump requires the first three and pins darwin-x64 when listed.
  Only this host's archive gets a `size` (the others would need a download each).
- **`resolveT3` installs from the cache, never from the network.** A runtime missing at start
  (a QA script's scratch state dir, a pruned runtime) is installed from the cached archive,
  checked whole again, with glibc and patchelf from the cache only (`compatFetch.mjs --offline`);
  with nothing cached it is the error naming `openbots setup` / `npm run setup`. Every private QA
  stack keeps working offline, and no start can reach the network.
- **`update` installs the server before the release.** Both come before the switch; the release's
  t3-pin.json is read from its checked unpacked copy (SHA256SUMS must list it), so an archive that
  fails its check leaves nothing installed at all ("nothing changed"), not a version without a
  server.
- **From 0.5.x, run the new release's own updater.** 0.5's `update` requires an npm `t3` pin and
  refuses an archive-pinned release before changing anything; `npx --package=<release> openbots
  update <release> --sha256 <sum>` runs the new code against the 0.5 install (setup, update and
  uninstall are never handed to the installed copy). A rollback restarts 0.5 on its embedded server.
- **The npm path is gone** once the first archive pin landed (`.3348`), as planned: no
  `serverPackageDirs`, `findPlatformPackage`, `missingPlatformMessage` or `provideServer`.
- **Sizes at `.3348`:** linux-x64 archive 93,670,293 bytes (89 MB), 302.6 MB unpacked, no links.

