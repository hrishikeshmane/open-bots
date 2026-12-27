# Phase 0 foundation: decisions, commands, gotchas

Started 2026-10-14 at T3 pin `v0.0.46-nightly.20261012.3021` (`7b6d90757415`). Each section
carries its own date, and T3 citations are at the pin of that date. The current pin is in
`t3-pin.json`. Day-to-day rules for agents are in `AGENTS.md`; this file records why things are the
way they are.

## What exists

> **2026-11-09:** This table is the Phase 0 snapshot of 2026-10-14. Today's layout is in
> docs/dev/repo-layout.md.

| Piece | Where | Status |
| --- | --- | --- |
| T3 submodule (shallow, `ignore = dirty`) | `vendor/t3code`, `t3-pin.json` | done |
| Overlay into T3's pnpm workspace | `scripts/overlay.mjs` | done, vendor stays clean |
| Launcher running the npm `t3` server | `apps/openbots` (bin `openbots`) | done: supervisor, restart with backoff, static bot-web, pair/token |
| Fake provider (no model calls) | `packages/fake-agent` | done: step scripts (`/script demo` …), approvals, questions, secrets, fixtures |
| T3 adapter (the only `@t3tools/*` importer) | `packages/t3-adapter` | 0.6a: runtime, servers, shell, files, routines, bots, commands, script client; `thread.ts` is a stub for the chat builder |
| Connection layer (bearer pairing) | `apps/bot-web/src/connection` | done: one adapter instance (`client.ts`), hooks, launcher control token (`control.ts`) |
| Launcher control API | `apps/openbots/src/control`, client `@open-bots/bot-kit/control` | 0.6a: bots provider config dir + settings, connector state, health |
| Bots provider instance | adapter `bots.ts`, `npm run verify:bots-permissions` | 0.6a: instance helpers, settings, sandbox requirement, MCP scrubbing; verification gated on T3's auth status |
| Responsive shell + registry + ⌘K | `apps/bot-web/src/app` | done: desktop / tablet drawer / phone stacked + sheet |
| Features | `apps/bot-web/src/features/{connection,home,threads,settings,navigation}` | Phase 0 placeholders and proofs |
| UI primitives + tokens | `packages/bot-ui` (`SYNC.md`, `styles/theme.css`) | 40 files copied from T3, light/dark tokens from the mockup |
| Domain types | `packages/bot-kit` (`domain`, `roster`) | BotSpec/BotState split, Room, attention, roster sections |
| Checks and CI | `scripts/check.mjs`, `scripts/check-lockstep.mjs`, `scripts/check-t3-imports.mjs`, `.github/workflows` | done (CI not yet run on GitHub) |

## Decisions

### 1. Overlay with per-entry "shadow" directories (not a fork, not a whole-dir symlink)
`vendor/t3code/apps/bot-web/` is a real, untracked directory whose entries (`package.json`,
`src`, `vite.config.ts`, …) are symlinks to `apps/bot-web/*`; `apps/bot-web/node_modules` links
back to the real `node_modules` pnpm creates inside vendor. Listed in the submodule's
`.git/info/exclude`, so `git status` in the submodule stays empty.
- A single symlink for the whole package does not work: pnpm 11 resolves the project to its
  real path outside the workspace and silently drops it from the lockfile (verified), and
  pnpm's relative links inside such a directory would resolve against the wrong parent.
- New top-level files in one of our packages need `npm run overlay` to be mounted.
- A package opts out with `"openBots": { "overlay": false }` (the launcher does).
- If T3 ever adds a package at the same path, `overlay` stops with an error (rename ours).

### 2. Lockfile: T3's lockfile is restored after every install
pnpm adds importers for our packages to `vendor/t3code/pnpm-lock.yaml`; `overlay install`
puts the pinned file back (`git checkout`) and fails if anything else in vendor changed. To
keep that deterministic, **our dependencies must already be in T3's lockfile/catalog** (same
specs as T3's apps/web uses). Two pnpm 11 defaults had to be handled:
- `verify-deps-before-run=install`: every `pnpm run` would start an *unfiltered* install
  (Electron, Expo) and rewrite the lockfile, because the restored lockfile lacks our
  importers. Our scripts set `pnpm_config_verify_deps_before_run=false`. **Do not run bare
  `pnpm` inside vendor.**
- bot-kit's catalog dependencies beyond `effect` (v0.5 sharing): `@noble/curves` and
  `@noble/hashes` (T3's catalog, used by its `shared` package) verify SSH signatures on share
  files in pure TS (`bots/signature.ts`: ssh-ed25519, ecdsa-sha2-nistp256), and `yaml` (T3's
  catalog, used by its server) reads BotMRR Markdown's frontmatter (`bots/mausbot.ts`).
- The adapter's `ws` (`catalog:`, 8.22.0, as T3's server uses it; 2026-12-22, approved by name): the
  launcher must know who is at the other end of a connection before it writes a bearer or a ticket
  on it (`serverGuard.mjs` `checkedConnection`), and Node's built-in `WebSocket` takes no connection
  of the caller's. `ws` does, by its public `createConnection`. The built-in one would need Node's
  internal copy of undici, which sits under another global name in Node 24 than in Node 26. Only
  `checkedTransport.ts` imports it and only `script.ts` imports that (`check-layers.mjs`), so it is
  in the launcher's bundled kit and in no app's. Its optional native add-ons are not installed.
- bot-mobile's expo modules beyond the first version's: `expo-blur` (the translucent surface under
  the chat's floating composer and a wide window's chat bar, as T3 mobile's `GlassBackdrop`) and
  `expo-splash-screen` (the launch screen; its config plugin is the only way Expo 58 sets one). Both
  at the versions `vendor/t3code/apps/mobile/package.json` pins.
- The avatar's Lottie player is vendored, not installed (2026-12-11, approved by name): T3's
  lockfile has no Lottie player, and a dependency outside it would make `overlay install` rewrite
  the lockfile it then restores, so the next install would differ. `lottie-web` 5.13.0's light SVG
  build (MIT; no expressions, so no `eval`) is one file, `packages/bot-ui/src/vendor/lottie-light.js`,
  byte for byte `build/player/esm/lottie_light.min.js` of the npm tarball; a test pins its sha256
  and `NOTICES.md` carries its licence. To update it, replace the file from a newer tarball and the
  hash in `packages/bot-ui/src/avatar/lottie.test.ts`. `npm run setup` is unchanged. The phone app
  plays the same Lottie files without a player (`lottie-react-native` is approved but not added,
  and not needed): its sync script compiles their few moving properties and react-native-svg draws
  them (docs/dev/avatars.md "On the phone").
- Supply-chain verification fetches registry metadata for all 2,231 lockfile entries on the
  first install (3-4 min) and fails on registry 502s; `overlay install` retries 3 times.
  Later installs use pnpm's cached verdict.

### 3. Filtered install: only what bot-web needs to compile
`--filter=@open-bots/*... --filter=@t3tools/monorepo`: our packages with their workspace
deps (`contracts`, `client-runtime`, `shared`, the source-control packages client-runtime
imports, `effect-acp` for the fake agent) plus T3's root toolchain (`vp`, `tsc-rs`,
`effect-tsgo`, T3's `prepare` hook). The T3 server, web, desktop, mobile and infra are not
installed. Footprint: 493 packages, ~850 MB `node_modules` (hard links from the shared pnpm
store), ~15 s warm.

### 4. The server is T3's own build, not a source build
Since T3 .3203 the server is T3's GitHub release archive (`t3-<v>-<os>-<arch>.tar.gz`, install.sh's
naming), pinned by sha256 in `t3-pin.json`'s `server` block and cached by sha256; setup and update
download it, start never does (docs/hld/t3-runtime-fetch.md; `serverFetch.mjs`). Up to .3190 it was
the npm package, as below (kept for the record; the code path is gone).

(A security review hardened this: see "Launcher safety" below.)
`apps/openbots` depends on exactly `t3@<pin>` (installed with npm, outside T3's workspace,
no lockfile: the platform package bundles its own `node_modules`, which makes npm lockfiles
platform-specific and breaks `npm ci`; and re-running `npm install` on an existing tree makes
npm 11 drop the platform package, so `setup` installs only when `t3` or the platform package is
missing or off-pin, from an empty `node_modules`, and lockstep verifies both). The launcher runs
the platform executable directly
(`@t3code/t3-<os>-<arch>/t3`, not `bin/t3.js`, which uses `spawnSync` and would orphan the
server on SIGTERM) under a detached supervisor that leads its own process group:
restart with backoff 1 s to 30 s, pidfile and `state.json` in `<state>/run`, logs in
`<state>/logs`. `openbots stop` signals the group, so nothing is orphaned.
- Dev (`--dev`, used by every npm script): `~/opne-bots-dev/` (`t3home`, `run`, `logs`,
  `compat`, `tools`, `runtime`, `projects`), port 4773, telemetry off, fake provider default.
- Prod default: `~/.openbots/` (`t3` home), real providers, serves `apps/bot-web/dist` on 5174.
- Both refuse ports 3773/3774, homes inside `~/.t3` or the other live install, and homes inside
  a git checkout (T3 would checkpoint Bot folders into it).

### 4b. Launcher safety
- **Isolation guard** (`apps/openbots/src/paths.mjs`): paths are canonicalized (realpath of the
  nearest existing ancestor + the rest), compared against `~/.t3` and
  every dir in `$OPEN_BOTS_LIVE_T3_DIRS` (other live T3 installs, §11l) under every spelling of
  `$HOME` (e.g. `/home/u` a symlink to `/local/home/u`), for every state directory, in both directions (a root that
  *contains* `~/.t3` is refused too). It runs first in every command, including `status`, and
  before any directory is created.
- **Runtime** (`runtime.mjs`): `<state>/runtime/t3-<version>-<os>-<arch>[-glibc-compat]/` is a
  self-contained copy of the unpacked release archive (no symlinks into a checkout), stamped with
  version, platform, the archive's sha256 and glibc dir. An installed runtime is never written again (a running
  server may execute it: ETXTBSY); a new one is built in `*.tmp-*` and renamed into place; a
  mismatching old one is renamed `*.stale-*` and pruned at the next `start`.
- **One supervisor per home** (`lock.mjs`): `start`, `stop`, `restart` and `reset` hold
  `<state>/run/start.lock` (exclusive create, stale-holder detection). `start` treats a live
  supervisor as running and waits for health instead of spawning another. `stop` clears the
  pidfile and `state.json` even after SIGKILL.
- **Environment**: one scrub list (`apps/openbots/src/env.mjs`) for the launcher and every repo
  script; `supervisor.json` stores only the extra variables (`NODE_PATH`, `T3CODE_*`), never the
  inherited environment.
- Tests: `apps/openbots/test/*.test.mjs` (`node --test`, part of `npm test` and `npm run check`).

### 5. Old-glibc hosts (this machine: Amazon Linux 2, glibc 2.26)
Two independent shims, both automatic and both no-ops on glibc ≥ 2.28, macOS and musl:
- **Toolchain** (`vp`, vite-plus-core's rolldown binding): their prebuilt `.node` files need
  only `fcntl64` and `memfd_create` (unversioned). `scripts/compat/glibc-compat.c` is compiled
  into `.cache/compat/libglibc-compat.so` and added to `LD_PRELOAD` for processes our scripts
  start. Without it `vp`, Vite and Vitest do not load at all.
- **The `t3` SEA** needs `GLIBC_2.27/2.28`. The launcher copies it to
  `<state>/runtime/t3-<version>/t3.bin` and patches its ELF interpreter and RPATH to a Debian
  bookworm glibc in `<state>/compat/glibc-bookworm-<arch>`, the same approach the user's own T3
  install uses. Since fresh-install QA FI-07 (2026-10-16) the launcher fetches it itself
  (`src/compatFetch.mjs`, pinned by sha256, cached in `~/.cache/openbots`): libc6 2.36-9+deb12u14,
  libgcc-s1, libstdc++6 and libatomic1 12.2.0-14+deb12u1 from deb.debian.org (else the same bytes
  by content address on snapshot.debian.org), their shared libraries flattened (6.7 MB; the copy
  from `~/.t3/compat` it replaces was a whole Debian `/lib`, 40 MB, and needed T3 installed), and
  `patchelf` 0.19.1.0's static binary out of its PyPI wheel (no pip) into `<state>/tools`. Nothing
  is read from `~/.t3`. Offline: `OPEN_BOTS_GLIBC_DIR` and `OPEN_BOTS_PATCHELF`. The T3 binary needs
  `libatomic.so.1`, `libdl.so.2`, `libm.so.6`, `libstdc++.so.6`, `libgcc_s.so.1`,
  `libpthread.so.0`, `libc.so.6` and the loader; its native addons (node-pty, ffi-rs, keyring,
  tree-sitter) only those plus `librt.so.1` and `libutil.so.1`. Gotcha: `--set-rpath` and `--set-interpreter` must
  be separate calls with `--force-rpath`; a combined call or RUNPATH gives a binary that
  segfaults.
- Agents launched by the live T3 inherit `NODE_PATH` (the live runtime's `node_modules`),
  `T3CODE_*` and Claude Code session variables (messaging socket, session id). Every process we
  start gets a scrubbed environment (`sanitizedEnv`, `cleanEnv`); model routing variables
  (`ANTHROPIC_*`, `AWS_*`, `CLAUDE_CODE_USE_BEDROCK`) are kept.

### 5a. The Bash sandbox without root: bwrap and socat in `<state>/tools/bin` (2026-10-14, orchestrator decision 1)
Claude Code's Linux Bash sandbox needs `bwrap` and `socat` on the PATH of the Claude process
(`Bun.which`); the Bots require it (`failIfUnavailable: true`). This AL2 host had neither, but
unprivileged user and network namespaces work (`unshare -Urn true`), so bubblewrap runs without
setuid. Installed with no sudo and no system package, under `~/opne-bots-dev/tools/bin/`
(manifest with hashes: `~/opne-bots-dev/tools/sandbox-tools.json`):
- **bwrap: bubblewrap 0.12.0, built here from the Amazon Linux 2023 source RPM**
  `bubblewrap-0.12.0-1.amzn2023.0.1.src.rpm` (AL2 has no bubblewrap; CentOS 7's is 0.3.0, before the
  CVE-2019-12439 fix; AL2023's binary needs glibc 2.34). Verification: the SRPM's sha256 is its
  blobstore id in AL2023's SRPMS `primary.xml.gz` (whose own sha256 matches `repomd.xml`); its RPM
  signature checks out (`rpmkeys --dbpath <scratch> -K`) against the AL2023 key D832C631
  (fingerprint `B21C 50FA 44A9 9720 EAA7 2F7F E951 904A D832 C631`, from AL2023's
  `system-release` RPM, itself signed by it); the tarball's sha512 equals Fedora dist-git's
  `sources` (rawhide and f44); the spec has no patches. Build: meson 1.12.1 + ninja 1.13.2 (PyPI
  wheels, sha256 checked against PyPI's JSON) in a scratch venv; headers from AL2's signed
  `libcap-devel-2.54-1.amzn2.0.3` (matching the installed libcap) extracted with `rpm2cpio`;
  `meson setup --buildtype=plain -Db_pie=true -Dselinux=disabled -Dman=disabled -Dtests=false`,
  `CFLAGS=-O2 -fstack-protector-strong -D_FORTIFY_SOURCE=2 -fPIE`, `LDFLAGS=-Wl,-z,relro -Wl,-z,now`,
  `meson install` into a staging dir (strips the build RPATH, which pointed into scratch). It links
  only `/lib64/libcap.so.2` and glibc (needs GLIBC_2.16 at most): no compat glibc, no patchelf.
- **socat: 1.7.3.2 from Amazon Linux 2** (`amzn2-core socat-1.7.3.2-2.amzn2.0.2`, `yumdownloader`,
  `rpm -K`: RSA/SHA512 OK with the system's Amazon Linux key C87F5B1A), `/usr/bin/socat` extracted
  with `rpm2cpio | cpio`. Only system libraries.
- Proof: `bwrap --unshare-all --dev /dev --proc /proc --ro-bind / / true` exits 0 as the user.
  Since `fix/sandbox-trial` (2026-10-16) the launcher's own trial (`sandbox.mjs` `bwrapTrial`,
  `socatTrial`; `openbots tools status|record`, the Get ready Sandbox row) proves more than an exit
  status, which `/bin/true` recorded as bwrap also passed: `bwrap --unshare-all --die-with-parent
  --ro-bind / / --dev /dev --proc /proc --tmpfs <dir> -- /bin/sh -c …` (the root bind first, or it
  covers /dev and /proc) must echo a fresh nonce from pid 2, not see a file under the tmpfs while
  seeing one beside it, and fail a write under the read-only root while one in the tmpfs works,
  neither reaching the host; socat must carry a nonce through a Unix-socket relay between two runs
  of itself. A recorded tool is tried only with the sha256 `sandbox-tools.json` records. Measured
  here: bwrap 0.12.0 18 ms, socat 1.7.3.2 about 100 ms; `/bin/true` fails both at once.
  Those are printed answers, so a fake that prints them passed (`fix/sandbox-trial-ns`): now the host
  looks too. The trial command waits after its answers on stdin while `bwrapTrialRunner.mjs` (a
  Node child, so the trial stays synchronous) walks every process under bwrap
  (`/proc/<pid>/task/*/children`, else a ppid scan), keeps those holding the trial's own stdin and
  stdout (`/proc/<pid>/fd/0` and `fd/1` equal to bwrap's at its start), and compares their
  `/proc/<pid>/ns/{pid,mnt,net,user}` with the launcher's: one of them must differ in all four, then
  it releases it. Real bwrap: outer bwrap, inner bwrap (pid 1), the shell, all four new; about 60 ms
  a trial, mostly Node's start, once per binary. A fake that runs the command unsandboxed or only
  prints the answers fails ("in the launcher's own pid, mnt, net and user namespaces, seen from the
  host"), and so does one that starts a namespaced decoy with other stdio (review of
  `fix/sandbox-trial-ns`); one that really unshares passes, as it should. Only the user namespace
  shared reads as "user namespaces are unavailable on this computer". The trial runs in a process
  group of its own, killed on a timeout (5 s), past 64 KiB of output, and when it ends. This raises
  the bar against a wrong or passthrough binary; one built to fool it (a namespaced child given the
  pipes) still passes, so the sha256 pin is the real guard.
- **Wiring, `claude-bots` only.** Claude 2.1.296 has `sandbox.bwrapPath`/`sandbox.socatPath`, but
  reads them only from admin-managed settings (its schema: "Only honored from admin-controlled
  managed settings"; `/etc/claude-code` needs root), and a settings `env.PATH` is dropped when the
  SDK host already set PATH. So the PATH itself: T3's provider-instance `environment` SETS a
  variable for that instance's processes (`mergeProviderInstanceEnvironment`: no `$PATH`
  expansion; T3 resolves `claude` with it and passes it to the SDK). `GET /v1/bots-provider`
  `providerEnvironment` carries it, bot-web's Set up passes it to `t3.bots.ensureProviderInstance`,
  which keeps the instance's other variables and repairs a changed PATH (`hasBotsProviderInstance`
  compares it). T3 hot-reloads a changed instance: no restart; running sessions keep their PATH
  until they restart. The user's PATH, `~/.claude` and every other instance are untouched.
- **The Bots' PATH is built, never copied** (security review 2026-10-14, FIX): Claude runs some
  programs OUTSIDE the sandbox, `git` at every session start (status, log, config, remote) and the
  sandbox's own bwrap, so a program planted in any dir on that PATH runs with the user's rights.
  The first version copied the server's PATH, with `~/node_modules/.bin`, `~/.bun/bin`,
  `~/.local/bin`, mise and cargo dirs ahead of `/usr/bin`, none of them write-denied. Now
  (`sandbox.mjs botsPath`), in order: `tools/bin` (when it passes the checks below), the system
  dirs root owns and nobody else can write (`/usr/local/bin`, `/usr/bin`, `/bin`, `/usr/sbin`,
  `/sbin`, deduplicated by realpath), node's own bin dir (realpath of the launcher's node), and the
  dir the server's `claude` is in (looked up on the server's PATH, npm's `node_modules/.bin` dirs
  skipped, then in the usual install dirs, `CLI_INSTALL_DIRS`). Here: `tools/bin:/usr/local/bin:/usr/bin:/usr/sbin:<mise node 24.15.0>/bin:<claude's dir>`
  (a wrapper's bin dir may also hold the helpers its credential export needs; `aws` is in
  `/usr/local/bin`). Each non-system dir must be the user's with no group/world write bit
  (else it is left off and reported in `problems`), and the bots settings Edit/Write- and
  sandbox-write-deny it AND the install prefix above node's and claude's (a wrapper's install root, whose
  bin entries are symlinks into its versioned tools; `…/node/24.15.0`), in both `$HOME` spellings,
  never a home or a folder above the Bot folders. The control API computes it in the supervisor
  that started T3 (whose PATH is the server's); `verify:bots-permissions` and `verify:bots-offline`
  read the server's PATH from `/proc/<t3Pid>/environ`.
- The value is a frozen copy. It is rebuilt at every launcher start, Set up and verify run, and
  when the launcher's CLI pickup (`src/control/providerPickup.mjs`, every 30 s) sees `claude` or
  `codex` installed, updated or moved, so a new location applies without a restart. It holds
  directory names only (no secrets).
- **The tools are checked every time** (`checkToolsBin`): `tools/bin` must be a plain directory
  (not a symlink) of the user's, writable by nobody else; each binary a regular file of the user's
  with no group/world write bit whose sha256 equals `<state>/tools/sandbox-tools.json`
  (`bin.<name>.sha256`). A missing manifest or any mismatch fails closed: `tools/bin` leaves the
  PATH and readiness says `sandbox tools changed: …` (`sandbox.available` false, so the required
  sandbox stops Bot sessions and acting connector grants pause). Here `tools/bin` and both
  binaries are 0555 and the manifest 0444; `<state>/tools` is write-denied to Bots.
- **Readiness** (`sandbox.mjs`): the probe looks the binaries up on that same PATH, then runs the
  namespace trial above once per binary (cached by inode, size, mtime): bwrap on PATH is not
  enough where user namespaces are off. `sandbox: { available, missing, required, binaries, toolsBin }`.
- **Prebuilt tools (v0.4 M7, plan decision 5).** `scripts/sandbox-tools/build.mjs` builds bubblewrap
  0.13.1 and socat 1.8.1.3 static-pie against musl in Alpine 3.24.2 (pinned by digest; packages by
  name, their versions recorded; SOURCE_DATE_EPOCH) from tarballs pinned in `sources.json` by
  sha256 and fetched over https, each matching two or three other records (the bubblewrap release,
  Debian's .dsc, Fedora's and Alpine's sources). Output: `bwrap`, `socat`, a self-reported
  `sandbox-tools-build.json` (provenance, not proof) and `SHA256SUMS`. The trust root is the
  launcher's pin of the binaries (`apps/openbots/src/prebuiltTools.mjs`); a rebuild whose bytes
  differ exits 3 with the maintainer step (rebuild `--twice`, compare, update the pin). `openbots
  tools install --from <dir | file:// | https://>` takes only those bytes, trials them where they
  were downloaded, replaces recorded tools that don't work (the system's pair counts only with
  nothing recorded), and records them like `tools record` (the checks above unchanged), restoring
  the previous tools if the copy or an in-place trial fails. `ensureSandboxTools` is the same for
  `openbots setup`. Without `--from` the source is the copy the package carries
  (`apps/openbots/sandbox-tools/linux-x64/`, committed, checked against the pin by `npm run pack`
  and again on install), so neither needs a download (v0.4 QA bug 2). A recorded bwrap below 0.12.0 fails `checkToolsBin` ("Your
  sandbox tool has a known flaw; run `openbots tools install`"), so it is off the Bots' PATH: with no other bwrap Claude Code refuses to start, unless the
  system's own bwrap is 0.12.0 or newer (then they use that, with a warning). A system bwrap below
  0.12.0 is refused too where the Bots' commands would run in it (docs/dev/sandbox.md). No download host yet (`url:
  null`). Measured on this host (2026-10-17): 29 s a container build, three builds byte-identical
  (bwrap e6761302…, 149,928 bytes; socat f88ac9b8…, 597,240 bytes); both trials pass; `npm run
  verify:bots-offline -- --tools <the installed dir>` 96/96 on Claude 2.1.296; and in containers
  of AL2023, Ubuntu 20.04 and 24.04, Debian 12 and Alpine 3.24 (this kernel) a command ran in a
  sandbox of its own and socat relayed. Static, so no glibc floor; x86_64 only. Not 0.11.0, which
  the guide built before: 0.12.0 fixed CVE-2026-87766 (GHSA-pxhw-h44j-8pfx, high: files bwrap
  creates during setup could follow a symlink out of the sandbox, and a Bot plants symlinks in its
  own folder), and 0.13.0 fixed the musl build. Builds by hand need bubblewrap ≥ 0.12.0.
- **Another host without root:** check `unshare -Urn true`; prefer the prebuilt tools above, or
  build bubblewrap ≥ 0.12.0 as above (any distro's signed SRPM or upstream tarball with a checksum
  from a second source; needs libcap headers and meson/ninja), take socat from the distro's RPM/deb, put both in
  `<state>/tools/bin` (dev `~/opne-bots-dev`, prod `~/.openbots`), write
  `<state>/tools/sandbox-tools.json` as `{ "bin": { "bwrap": { "sha256": "…" }, "socat": { "sha256": "…" } } }`,
  `chmod 0555` the dir and binaries, then Set up again in bot-web (or run
  `verify:bots-permissions`) so the instance gets the PATH. `openbots tools record --bwrap F
  --socat F` does all of that and checks the result (`openbots tools status` reports);
  `docs/guide/sandbox-without-root.md` has the steps (the prebuilt tools first; by hand, bubblewrap 0.13.1 from its release tarball with AL2's
  libcap-devel headers and a pip meson, socat from AL2's RPM, run verbatim on this host: 16 s, 27 MB, both trials pass). `npm run verify:bots-offline` checks it
  without a model. A host with system bwrap/socat needs none of the tools (the built PATH still applies).
- **Network: what we set, and what Claude Code does with it** (2026-10-15; Claude Code's
  [sandboxing docs](https://code.claude.com/docs/en/sandboxing), which match the 2.1.296 settings
  schema). Earlier notes here and in research 16 said "a sandboxed Bot has no network". That was
  never the setting.
  - **What the bots `settings.json` sets** (`botsSettings.mjs` `LOCAL_HOSTS`): `sandbox.network.deniedDomains`
    `["127.0.0.1", "localhost", "::1", "[::1]", "0.0.0.0", "::", "[::]"]`, `network.allowLocalBinding: false`,
    and `WebFetch(domain:…)` denies for `127.0.0.1`, `localhost`, `[::1]`, `0.0.0.0` and `[::]` (a URL's host
    is bracketed). Nothing else: no `allowedDomains`, no `WebFetch(domain:…)` allow rules, no
    `strictAllowlist` (the per-host prompt fits approval-first), no `httpProxyPort`/`socksProxyPort`.
  - **The path out.** On Linux a sandboxed command runs in its own network namespace with no route
    out. Its only path is Claude Code's proxy on the host (socat relays to it; `HTTP_PROXY`,
    `HTTPS_PROXY`, `ALL_PROXY`). Tools that ignore those variables (plain `ssh`, most database
    drivers) can't connect at all.
  - **Allowed without asking:** hosts in `allowedDomains` or a `WebFetch(domain:…)` allow rule. We
    set neither, so no host is pre-allowed.
  - **Always refused:** `deniedDomains` (in a deny list an unbracketed IPv6 entry such as `::1` is
    denied under every reading, so it blocks), and any hostname that resolves only to local
    addresses (loopback, link-local such as `169.254.169.254`, this machine's own addresses). That
    resolution check covers hostnames, not IP literals; `allowLocalBinding: false` also keeps
    sandboxed commands from listening on ports.
  - **Every other host waits for a decision.** In default permission mode, which Supervised Bots run
    in, Claude Code prompts, and a Yes allows that host for the rest of the session
    (`strictAllowlist: true` would refuse instead; we don't set it). In a
    Bot session we expect that prompt to arrive as a `SandboxNetworkAccess` permission request,
    which T3's `ClaudeAdapterV2.canUseTool` raises as an approval card like any other tool, with
    Allow once or Deny (the name isn't on the adapter policy's session allowlist). This is inferred
    from the 2.1.296 binary and T3's adapter. No verify script covers the prompt itself (a print
    session cannot raise one); `verify:bots-offline` (n) covers what is refused without one.
  - **So, by Claude's design:** a Bot's shell reaches an internet host only once that host is
    approved, and never T3, Executor or the launcher at `127.0.0.1`, `localhost`, `::1`, `0.0.0.0` or
    `::`; the host's LAN address is refused by nothing but the prompt. **On this host today** it
    reaches nothing at all (below: the relay to the proxy does not come up).
  - **Checked offline** (2026-10-15, `verify:bots-offline` (n), Claude 2.1.296, a listener on every
    address of one port): a sandboxed `curl` to `127.0.0.1`, `0.0.0.0` and `[::1]` never gets there and
    raises no prompt. Asked directly with the session's own proxy credentials (every host in a scratch
    `allowedDomains`, since a print session cannot prompt), the sandbox's proxy answers 403 for
    `127.0.0.1`, `localhost`, `0.0.0.0`, `[::1]` and `[::]` (a deny beats an allow), while `127.0.0.2`
    (allowed, not denied) gets through. Claude's proxy also refused `0.0.0.0` and `[::]` with the old
    list, so for the sandbox those two entries are defense in depth. For WebFetch they are not: with only
    the old denies and a blanket `WebFetch` allow, WebFetch connected to this machine at `0.0.0.0`
    (upgraded to https); the new denies refuse all four over the same allow.
  - **A Bot's shell has no outbound network on this host** (Claude Code 2.1.296, Linux). The
    in-sandbox end of the proxy relay (Claude's `socat TCP-LISTEN:3128 …` inside the namespace) is not
    running: `ps` and `ss -ltnx` in the sandbox show no socat and no listener, and every proxied
    connection fails at once ("Failed to connect to localhost port 3128"), even to a host the proxy
    would allow, so no per-host prompt is raised either. The same in a session run the way T3 runs a
    Bot (`verify:bots-offline` "T3-style session": stream-json in and out, permission prompts over
    stdio with every one approved, `CLAUDE_CODE_ENTRYPOINT=sdk-ts`, the Bots' built PATH; only a
    vendor wrapper and Bedrock are left out): the only prompt is for Bash, the curl to `127.0.0.2`
    never arrives. Not a `socatPath` matter: no relay process is started at all (why is inside
    Claude), and `sandbox.socatPath` is read from managed settings only anyway.
    The proxy itself works when reached from outside with the session's credentials. This is the
    safer state; the per-host prompt above describes Claude's design, which applies when the relay
    works (e.g. a later Claude, or macOS). WebFetch, outside the sandbox, still asks per site.
  - **On macOS** (2026-12-11, Claude Code 2.1.345, Seatbelt; `verify:bots-offline` (n) on a Mac, the other spellings by a one-off probe):
    there is no relay, and the sandbox reaches Claude's proxy on the host directly, so the per-host
    card is live. A raw socket that ignores the proxy variables gets EPERM for every address (this
    machine's loopback, `0.0.0.0`, its LAN address, any other host), for a Unix socket (even one in
    the Bot folder, and the session's own messaging socket) and for a listen. Through the proxy,
    `127.0.0.1`, `localhost`, `::1`, `0.0.0.0`, `::` and every other spelling of them tried (`127.1`,
    `2130706433`, `0x7f000001`, `0177.0.0.1`, a trailing dot, upper case, `[::ffff:127.0.0.1]`,
    `[0:0:0:0:0:0:0:1]`) answer 403 with no card, over plain HTTP, CONNECT and SOCKS; the Mac's own
    `.local` name raises a card and is refused after Allow (it resolves to this machine). Any other
    host raises a `SandboxNetworkAccess` card ("Allow network connection to <host>?", its own id, so
    the launcher's level answerer and saved rules never answer it: `linkApprovalTool` finds no
    native link) and is reached after Allow, the internet and the Mac's own LAN address alike: a
    service listening on every address (`*:port`) answers there, one on 127.0.0.1 does not. The
    sandbox's `NO_PROXY` lists the private ranges, so a plain `curl` to a LAN address goes direct and
    is refused; a tool that clears `NO_PROXY` goes through the card. Weaker than Linux, where nothing
    gets out; what would close the LAN-address gap is open (the Mac's own addresses in
    `deniedDomains` at each ensure, or `strictAllowlist`).
  - **Also seen:** bwrap now and then fails to start a sandboxed command with "Can't bind mount / on /:
    Unable to mount source on destination: Operation not permitted" (2 of ~30 commands in these runs;
    the next command works). It comes in bursts while other sandboxed suites run: in three
    `verify:bots-offline --keep` runs on 2026-10-16 (another suite running alongside) 3, 6 and 3
    sessions hit it, up to 4 of (w)'s 31 commands in one try, and every failing check ((f) control,
    (s), (s-hook), (w)) was one of those sessions; nothing else failed. `verify:bots-offline` now
    retries only that error (`BWRAP_MOUNT`) and prints the call that hit it: a session again after
    1 s, then 3 s (`session()`; the Bot folder stays as the try left it, so a protected write still
    fails), and for (w)'s independent writes just the failed call (`retryCalls`, the stub asks for it
    again). A third failure stays, and every check made on that session fails whatever it saw; the
    summary counts the retries. `verify:rooms-offline` and the Claude part of
    `verify:computer-offline` retry the same way, from the same helper (`scripts/lib/bwrapRetry.mjs`,
    2026-12-18), and their checks that something was refused read every try. Cause, measured 2026-12-16: a root service on that host that
    patches every running JVM mounts a folder under `/tmp` **unbindable** in the host's own mount
    namespace, for about 0.2 s each, a few in a row, about every 30 minutes. An unprivileged bwrap
    copies the host's mounts into a namespace of its own, where they are locked, and the kernel
    refuses a recursive bind of `/` over a mount that is both unbindable and locked (EPERM). A bwrap
    set up inside one of those windows fails; the next one works. Reproduced by hand: in
    `unshare -Urm`, a tmpfs made unbindable makes `bwrap --unshare-user --ro-bind / / true` print the
    same error; after `umount` it passes.
  - WebFetch and WebSearch run outside the sandbox and follow permission rules only;
    `allowedDomains` doesn't limit them.
  - **WebFetch redirects (measured on 2.1.296, `verify:bots-offline` (sr-web), local TLS servers
    with a scratch CA via `NODE_EXTRA_CA_CERTS` and `skipWebFetchPreflight`):** WebFetch follows a
    redirect by itself only to the same protocol, port and host, a leading `www.` aside on either
    side. A redirect to another host comes back as "REDIRECT DETECTED" with the target, and nothing
    is fetched from it; the model must ask again (a new card). This is what keeps a saved web-host
    rule to its host (docs/hld/saved-rules.md §16).

### 6. Bearer pairing from bot-web's own origin
T3's production CORS is a wildcard origin without credentials (credentials only in dev), so
bot-web pairs like T3's hosted app and mobile: `ConnectionOnboarding.registerPairing` fetches
`/.well-known/t3/environment`, checks the protocol, exchanges the one-time code at
`POST /oauth/token` for a bearer, saves a `BearerConnectionRegistration`; sockets use 5-minute
`wsTicket`s. Pairing link format (what `npm run openbots -- pair` prints):
`http://127.0.0.1:5174/pair?host=http%3A%2F%2F127.0.0.1%3A4773#token=<code>`. The token is in
the fragment and is stripped from the address bar before use. Pairing codes are one-time and
valid for 15 minutes (standard scopes, not admin). Script tokens (`openbots token`) are
`openbots-scripts` sessions with a 15-minute TTL; one is cached per state root
(`run/script-token.json`, 0600) and reused, `--revoke <id>` and `--prune` clean up.
- Platform glue is ported from T3 mobile (bearer-only) rather than T3 web (same-origin cookie,
  desktop bridge, relay): localStorage catalog, browser connectivity/visibility wakeups, T3
  Connect/SSH stubbed. `PlatformConnectionSource` is empty: every server is paired.
- The orchestration cache is in memory for now (correct, just re-syncs after reload). Porting
  T3 web's IndexedDB cache is a drop-in behind `Persistence.EnvironmentCacheStore`.
- Version skew: `EXPECTED_T3_VERSION` (from `t3-pin.json`) vs the server's
  `environment.serverVersion`; a banner warns on any difference (logic adapted from T3's
  `versionSkew.ts`). Connecting to some other existing T3 is opt-in through the connect page.

### 7. Fake provider: an ACP agent behind `acpRegistry` `source: "local"`
T3 has no built-in mock driver. The cheapest robust route is the ACP Registry driver pointed at
a local command, which T3 itself tests with `apps/server/scripts/acp-mock-agent.ts`. Ours
(`packages/fake-agent/src/main.ts`, on `effect-acp/agent`) is registered by the launcher in
`settings.json` as instance `fake` and set as `defaultModelSelection`; `codex` and `claudeAgent`
are disabled in dev (Codex would also run thread-title generation).
- Verified end to end against the npm `t3` (`npm run smoke:fake`): thread launch, streamed
  reply, run completion (~1.3 s), and `/approve`: permission request, `runtime-request.respond`
  accept, tool update, reply.
- T3 coalesces streamed chunks: its default `responseStreamingMode: "paragraph"` delivers
  assistant and reasoning text only at paragraph boundaries (≥400 ms apart) or when the segment
  closes, and ACP text segments do not close at tool calls. The fake ends every `say`/`think`
  with a blank line so text is not ordered after the next tool (packages/fake-agent/README.md).
- T3 wraps prompts (`<t3_code_instructions>…<user_request>…</user_request><runtime_info>…`);
  prompts starting with `/` are sent unwrapped with the trailing sections. The agent extracts
  the user text either way (`extractUserRequest`).
- Step scripts (`/script <name>`, `packages/fake-agent/scripts/*.json`) cover connector MCP
  calls with draft-linked approvals, questions (ACP form elicitation), real `request_secret`
  through T3's injected MCP bridge, plans, every log-step tool kind, compaction, errors and
  Stop; `npm run smoke:fake -- --all` asserts them against :4773 and `--record` writes replayable
  fixtures. Not fakeable over ACP: multi-select questions, background/wake runs, retries, usage
  limits, subagents (README "Limits").
- Real providers: 1 of the allowed 3 real Claude smoke turns used: `claudeAgent` with
  `claude-haiku-5-5`, "Reply with exactly the word: pong" → `pong` in 3.4 s, via
  `npm run openbots -- restart --with-claude` then `restart` back to fake-only.

### 8. bot-web structure for parallel builders
- Code-based TanStack routes contributed by `features/<id>/register.ts`, collected with
  `import.meta.glob` (`features/index.ts`); `collectFeatures` rejects duplicate ids and a feature
  id that differs from its folder. No route tree file to merge. Trade-off: route paths in
  `<Link to>` are not type-checked against the tree.
- Sidebar (`top`/`main`/`footer`) and details sections and ⌘K commands (with optional chord) are
  registry data too. The shell owns layout modes and the URL-derived selection.
- React Compiler and Tailwind 4 like T3's apps/web; Tailwind auto source detection is off (the
  overlay makes the project root ambiguous): `@source` in `bot-web/src/styles/index.css` and
  `bot-ui/src/styles/theme.css`.
- The mockup's `--muted` (a text color) clashes with T3's `--muted` (a surface), so the mockup
  token is `--muted-text`; `text-muted-foreground` is the usual utility.
- Effect RPC clients need T3's ping budget (`pingTimeout: "15 seconds"`); the default fails
  long streams with "ping timeout".

### 9. The T3 adapter (0.6a, plan-gate decision 1)
- `packages/t3-adapter` is the only importer of `@t3tools/client-runtime`, `contracts` and
  `shared`, and the only package listing them as dependencies. Enforced by
  `scripts/check-t3-imports.mjs` in `npm run check` (static, type-only, side-effect and dynamic
  imports, `require`, re-exports, comments between keyword and specifier, paths into
  `vendor/t3code`, package.json deps; pnpm's strict `node_modules` is the backstop for computed
  specifiers). A dependency-free script rather than
  oxlint's `no-restricted-imports`: the repo runs no linter, and T3's oxlint config (JS plugins,
  `~` settings) does not apply to our packages. `TEMPORARY_EXCEPTIONS` is empty.
- Moved behind it: bot-web's whole `connection/` layer (runtime, platform, storage, catalog,
  shell and server atoms, pairing, version skew, reserved hosts), `lib/commands.ts`,
  `features/{threads,connection}`, bot-kit's `roster/attention.ts` (now `AttentionInput`) and
  `domain/t3.ts` (ids from `@open-bots/t3-adapter/ids`), the routines contract test
  (`/checks`), bot-ui's T3 copies (`sync-ui` rewrites `@t3tools/shared/<x>` to
  `@open-bots/t3-adapter/shared/<x>`), and the fake-agent smoke test (`/script`).
- Atoms are effect/reactivity atoms of our plain types, derived from client-runtime's atom
  families (`rt.core`, created once per app, not exported). Commands are `T3Command<I, A>`
  wrappers that resolve to `CommandResult` and never expose `AtomCommand` or T3 inputs. Open
  T3 unions are `string` with known constants (`RuntimeModeName` + `RUNTIME_MODES`); inputs
  are checked on the way in (`modes.ts`). The script client fails only with `T3ScriptError`.
- One thread mapper, `toThreadView` (`threadView.ts`: messages, requests, the *visible* turn
  items with native ids, questions, secret status, tool source), behind `thread.viewAtom`, the
  script client and `/fixtures`. A recording (`recordThread`: the wire JSON, T3's JSON codec)
  replays through T3's own projection reducer to the same view; `src/testdata` holds one from
  the fake agent as a contract test.
- The runtime provides `effect/Crypto` (WebCrypto): client-runtime's command-id allocation needs
  it, and nothing in the old bot-web layer provided it (no command reached that path yet).
- Node scripts (`/script`, `/fixtures`, `src/verify`) import contracts, `effect/rpc` and the
  pure projection reducer only, never browser-side client-runtime, so they run under Node's
  type stripping. The browser runtime also runs under Node (global WebSocket), which the
  0.6a review used for end-to-end checks against :4773.
- `bots.createWorkspace` deletes the project it made if a later step fails (the folder T3
  created stays on disk: T3 has no delete-file RPC), and refuses a model on any instance but
  the bots one unless the client was made with `allowAnyProvider` (a boolean or a getter).
  bot-web passes a getter: true in Vite dev builds, or when `/openbots.json` says
  `allowAnyBotProvider: true`, which only a dev-mode launcher (`--dev`, `OPEN_BOTS_DEV=1`)
  publishes, so QA on a launcher-served bundle can use the fake agent too.
- Cost: one more package in the overlay; bot-kit and bot-ui now depend on the adapter (types,
  ids, shared re-exports). The adapter never depends on bot-kit.

### 10. Launcher control API (0.6a, plan-gate decision 4)
- Served by the supervisor (`src/control/server.mjs`, a few lines in `supervisor.mjs`) on
  127.0.0.1:4779, so it lives exactly as long as the server. Plain `node:http`, no dependencies.
- **Token delivery: the pairing link.** `openbots pair` appends `control=<url>` to the query and
  `controlTicket=<one-time 60 s ticket>` to the fragment (never the token itself: the link sits in a
  browser opener's argv; bot-web swaps the ticket for the token, `control/tickets.mjs`; before
  P1-2 it carried `controlToken=<token>`), next to T3's `token`; the fragment never reaches a
  server, and bot-web strips both secrets from the address bar. The token is minted at the first
  `start` and **persisted** (`<state>/control/token`, 0600), not re-minted per start: all
  worktrees share one server and restart it often, and a per-start token would silently cut every
  paired bot-web off. Rotation: delete the file, restart, pair again.
- CORS: only origins in `<state>/control/origins.json`, written by `start` (its web port) and
  `pair --web-port N`; a remote page cannot add one. Requests with a foreign `Origin` are refused
  even with a token; `Host` must be loopback (DNS rebinding); peers must be loopback.
- Writes only inside its managed roots under the state root (`assertManagedRoots` in
  `src/control/config.mjs`: `control/`, `claude-bots/`, `codex-bots/`, `connectors/`,
  `connectors-archive/`, `bots-state/`, `rules/`, `executor/`, `notifications/`, `channels/`,
  `rooms/`, `drafts/` and the two empty zdotdirs), checked at
  start against `~/.t3`, the live install, the repo and the T3 projects dir. Every path is
  validated segments; existing components are `lstat`ed, files opened `O_NOFOLLOW`, written by
  temp file + rename (a planted symlink at the target is replaced, not followed), and the result
  is re-checked with `realpath` before and after the rename and before a recursive delete. That
  narrows, but cannot close, a race in which someone who can already write the managed dirs
  swaps a parent for a symlink between those steps. A write that fails any check leaves nothing
  behind: the temp file (or the renamed file, if it landed outside) is unlinked, but only while
  it is still our inode, so a swapped path never deletes someone else's file (a review
  saw a race leak `.tmp-*` files outside the root). A write into a Bot folder (the refreshed
  `AGENTS.md`, `.mcp.json`'s `connectors` entry) makes its temp file outside it, in `control/tmp/`
  (denied to Bots with the control dir), or in `<projects>/.openbots-tmp/` (denied by name) when the
  projects dir is on another filesystem, since a rename can't cross one. It never goes in the folder,
  which is the Bot's working dir: a command already running there could change the temp file or
  hold it open before the rename and so choose the contents past the literal deny (security review
  of the AGENTS.md refresh). The file is read back after the rename and must hold what was
  written; the AGENTS.md digest is recorded only then. Tests: `apps/openbots/test/control.test.mjs`
  (auth, Host, CORS, traversal, symlinks, merge rules, MCP scrubbing, sandbox options),
  `fsguard.test.mjs` (deterministic races around the open and the rename; `tempDirs` and the
  cross-filesystem fallback) and `personaRefresh.test.mjs` (no temp file in a Bot folder).
- The launcher's own plain JS never speaks T3's RPC: registering the provider instance is the
  adapter's job. The one launcher process that reads T3 is the push notifier's worker (§13), and
  it does so only through the adapter's script client (`watchShell`).
- **BotState lives in `<state>/bots-state/<botId>/state.json`**, not in the Bot folder, where the
  Bot's agent could read its grants and audiences; the bots settings read- and write-deny that dir.
  A `<projects>/<botId>/.openbots/state.json` is never read (nothing of ours writes it, so an agent
  could have planted grants or a foreign projectId there): it is reported as `problem`. Inside
  the projects dir the API only creates a Bot folder exclusively (`POST …/folder`, refused while
  connector state by that name exists, with a creation record of the folder's inode and a random
  nonce that is also written to `.openbots-creation` in the folder, so a failed create can remove
  exactly that folder: an inode alone can be reused after `rmdir` + `mkdir`) and deletes one
  (`DELETE …/folder`: a plain directory with a regular `bot.json` or whose inode and marker match
  that record, no `.git` at any depth, nothing it can't read, never through a symlink; fsguard's
  realpath check before `rm -r`). Saving the state ends the creation (record and marker go).
  State writes carry a revision: over a stored state `If-Match` with the exact revision is
  required (428 without one), with none any `If-Match` is refused; `If-None-Match: *` for creates.
  botState.mjs is a plain-JS shape and size check; bot-kit's schema still
  decodes on read. Tests: `apps/openbots/test/bots.test.mjs`.
- **Memory files** (`GET`/`PUT /v1/bots/:botId/memory/<path>`, `src/control/memory.mjs`, F3's
  memory panel): the one write into a Bot folder besides create/delete, because T3's
  `projects.writeFile` follows symlinks (Upstream asks). Only `MEMORY.md` or
  `memory/…/<name>.md` (up to 4 segments, no instruction names such as AGENTS.md or CLAUDE.md
  at any depth, no dot segments); the Bot folder must be a plain directory with a regular
  `bot.json`; no component may be a symlink (each `lstat`ed, reads `O_NOFOLLOW`, regular files
  only); a file with more than one hard link is refused both ways (409: its other name may be
  outside the folder, so reading it would give that file out); writes are fsguard's temp file +
  rename, at most 512 KiB, keeping an existing file's mode; a file or folder that vanishes
  mid-save is a 409. Revisions are a content hash (`sha256-…`, the ETag): over an existing file
  `If-Match` is required (428) and must match (412); a new file takes none. A missing file is
  404 "no such memory file" (the router's "not found" means a launcher without this API).
  Tests: `apps/openbots/test/memory.test.mjs` (including MEMORY.md swapped for a link to
  AGENTS.md between the read and the write: refused, AGENTS.md intact; a hard link to an
  outside file; a file removed between the read and the write).

### 11. Bots provider instance and its settings (plan-gate decision 3)
- Instance `claude-bots`, driver `claudeAgent`, `config.homePath = <state>/claude-bots`
  (T3 turns `homePath` into `CLAUDE_CONFIG_DIR`). The adapter upserts it over
  `server.updateSettings` with `providerInstanceMutation`, which needs `providers:manage` and
  `orchestration:operate` (`settings:write` alone is not enough; T3's `RpcAuthorization.ts`).
  The dev launcher's settings writer merges `providerInstances`, so the instance survives
  restarts.
- `settings.json` there (`src/control/botsSettings.mjs`), checked against the SDK 0.3.276 typings:
  - modes: `permissions.disableBypassPermissionsMode: "disable"`, `disableAutoMode: "disable"`
    (top level and in `permissions`), `blockReadsOutsideWorkingDirectories: true`,
    `defaultMode: "default"`;
  - **T3's own tools are denied by default** (real-Claude QA RC-07, 2026-10-15). T3 passes
    `allowedTools: ["mcp__t3-code__*"]`, so every `t3-code` tool not denied or asked ran with no card:
    `t3_thread_read` of any thread in the environment (every other Bot's chat), `t3_thread_search`,
    the project and pending-request reads, `task_cancel`, the pull-request writes. Every tool the
    pinned T3 defines (99 at `v0.1.15`, in
    `apps/server/src/mcp/toolkits/*/tools.ts`) is in exactly one list (`botsSettings.mjs`):
    `T3_DENIED_TOOLS` (89: decision 3's messaging and launching, `run_scheduled_task_now`,
    reads of other threads, projects, queues, worktrees and pending requests, every project, thread
    and queue mutator, pull requests with their checks and a project's issues, workflow runs, the
    server's MCP servers, `t3_feedback`, the thread handoff pair, attachments, devices, `t3_thread_configure`, T3's theme tools,
    `send_to_user` (bot-web's feed doesn't show it), `tool_search`, `request_secret`,
    `preview_act`, whose host paths T3's SERVER reads, below, and since §11e every browser tool),
    `T3_ASK_TOOLS` (none since §11e), `T3_ALLOWED_TOOLS` (1: `t3_environment_read`, read-only, the
    probe of `verify:bots-permissions` (c)) and `T3_GUARDED_TOOLS` (9: the T3 guard's routines,
    helpers and Pages, §11m), which leave the deny list only while the guard is ready.
    `request_secret` was allowed until research 18 (bug 3). Its value never reaches the model, and
    the one-use secretRef it returns is taken only by `schedule_task`, which Bots could not call
    then. It stays denied for the reason in §11m ("Why secrets stay closed"). Routines are T3
    scheduled tasks that bot-web creates through the adapter, or that a Claude Bot saves with
    `schedule_task` through the guard. `test/t3Tools.test.mjs` reads the pinned toolkits and fails
    when a T3 bump adds or drops a tool (`scripts/lib/t3McpTools.mjs`); `verify:bots-offline` (c)
    runs a stub `t3-code` with every name: while the guard is unchecked only `t3_environment_read`
    is offered, a denied call never reaches it (control: with the old lists `t3_thread_read` runs
    with no card and one approved card sends `preview_act`'s `upload` of `~/.codex/auth.json` to
    T3). **Tools whose host paths T3's server reads are denied, not asked**
    (security review of this branch): `preview_act`'s `upload` (it was `preview_upload`; absolute
    `paths` handed to a page: one approved
    card could push `~/.aws/credentials`, `~/.codex/auth.json` or the Executor key into a site), and
    `html_preview`/`html_render`, which inline every absolute image path in the page server-side
    (`apps/server/src/htmlRender/HtmlRender.ts` `inlineLocalImages`: any image or SVG the user can
    read, wherever it is; html_preview returns the screenshot and console output to the model, a
    rendered page may send what it inlined to a remote host). The read denies and the sandbox bind
    only the Bot's own tools, not T3's server. Cost: Claude Bots render no inline HTML pages (the
    chat still shows them for other drivers); an upstream ask for a T3 option that keeps inlining
    inside the thread's workspace would let them back on ask. Since §11m both open through the T3
    guard, which pins every image path to the Bot's own folder. From T3 .4749 both also take a
    `path`, an `.html` file T3's server reads for a full-access thread; the guard denies any call
    that names one (`t3Guard/pages.mjs`), so a Page is always the html the Bot passed. From T3 `v0.1.15`
    the server refuses a local image path for any thread that is not full-access (a Bot's is
    Supervised) and says to embed the image as a data: URI; it also reads a path with its HTML
    entities decoded and, when that is no file, percent-decoded, so the guard denies a path with
    `&` or `%` in it. The remaining browser tools take no
    host path (navigation is http(s) only, `packages/shared/src/preview.ts` `normalizePreviewUrl`;
    `preview_snapshot` `save` and `preview_recording_stop` write into T3's `browser-artifacts` under
    names T3 picks);
  - the **Skill tool**: `permissions.deny: ["Skill"]` (`SKILL_TOOL_DENY`, §11c). The model can
    launch no skill, Claude's bundled ones included, so none can pre-approve tool calls
    (`allowed-tools`) or run hooks outside the sandbox. There are no bare `ask` (or `allow`) rules
    on Bash, WebFetch, WebSearch or the edit tools, on purpose: ask is evaluated before allow, so
    they would defeat "Allow this session";
  - **Claude's own self-driving tools** (`SELF_DRIVING_TOOLS`, §11c): `CronCreate`, `CronDelete`,
    `CronList`, `ScheduleWakeup` (queue a prompt typed into the session later), `SendMessage`,
    `ListAgents`/`ListPeers` (deliver a message into another Claude session, even one of another
    config dir), `RemoteTrigger`, `Monitor`, `PushNotification`, `TeamCreate`, `TeamDelete`, and
    `Workflow` (always: a workflow only runs in the background, §11c). Routines are T3's scheduler
    through the adapter, not these;
  - **No background tasks** (`MANAGED_ENV` in the settings' `env`, our entries win, the user's stay;
    real-Claude QA RC-01, §11c): `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`, `CLAUDE_CODE_DISABLE_WORKFLOWS`,
    `CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND`, all `1`;
  - **Models and output style** (§11d): no `model`, no `fallbackModel`, `outputStyle: "default"`; the
    host's `modelOverrides` stay;
  - `Agent(<name>)` for every agent definition in the host's `.claude/agents` folders (§11c): the
    host's agents otherwise join every Bot session and their frontmatter (`permissionMode`) applies;
    the `Agent` tool itself while a host agent cannot be denied by name (fail closed; `Workflow` is
    denied always since RC-01);
  - on `ask` (`T3_ASK_TOOLS`): nothing since the browser isolation review (§11e). The browser tools
    (`T3_BROWSER_TOOLS`: every `preview_*` and `t3_preview_*` tool), the project, thread and queue
    mutators, `t3_attachment_prepare_upload`, `preview_upload` (now `preview_act`'s `upload`) and
    `html_preview`/`html_render` asked before. They are denied now, and the two Pages tools open
    only through the T3 guard (§11m);
  - `Edit`/`Write` denies: `bot.json`, `CLAUDE.md`, `AGENTS.md`, `SOUL.md`, `IDENTITY.md`, `BOOTSTRAP.md`, `.mcp.json`, `.claude/**` (cwd,
    and both spellings of `$HOME` and the projects dir), `.openbots/**` (cwd and the projects dir
    only: home-wide it would cover the prod state root `~/.openbots`), the bots dir itself
    (connectors-mcp trusts its `settings.json` via `--claude-settings`), the whole T3 home, the
    live installs (`~/.t3` and `$OPEN_BOTS_LIVE_T3_DIRS`), connector/control/Executor/secret
    dirs, `<state>/tools` (its `bin/` is first on the Bots' PATH, §5a);
  - `Read` denies: the other Bots' Claude data in the bots config dir (transcripts, tool outputs, the
    shared per-session dirs; §11f), Executor data (`~/.executor`, `<state>/executor`), connector and control
    state, launcher and T3 logs/secrets, T3's `statev2.sqlite*` (every thread's messages and the
    plaintext pairing links) and `userdata/settings.json` (rewriting a `homePath` there would
    escape every rule), `~/.t3/userdata`, both Claude credential files. Attachments under the T3
    home stay readable. **Host secret locations** (`config.mjs` `HOST_SECRET_DIRS`/`HOST_SECRET_FILES`,
    the one list to extend, as `controlPaths` `hostSecretDirs`/`hostSecretFiles`; Read rules and
    sandbox `denyRead`, both `$HOME` spellings): `~/.claude` (the whole dir: Bots use
    `<state>/claude-bots`), `~/.codex` (the user's Codex login `auth.json` and sessions), `~/.aws`,
    `~/.ssh`, `~/.config/gh`, `~/.config/gcloud`, `~/.config/op` (1Password CLI),
    `~/.azure`, `~/.docker`, `~/.kube`, `~/.gnupg`, `~/.password-store`, `~/.local/share/keyrings`,
    `~/.t3/userdata`, `~/.cache/claude-cli-nodejs`, `~/.cache/aws`, `~/.cache/snowflake`, every dir in
    `$OPEN_BOTS_SECRET_DIRS` (a host's own: a wrapper's telemetry or credential cache, §11l), and the files `~/.netrc`, `~/.npmrc`, `~/.git-credentials`,
    `~/.config/git/credentials` (git's store in both of its places), `~/.cargo/credentials` and
    `~/.cargo/credentials.toml`; plus `$CODEX_HOME` when the launcher's environment sets it (T3's own
    `codex` instance and the Bots' sessions inherit it), in every spelling, unless it is `/`, a
    home, the state root or holds the Bot folders (`codexHomeSecretDir`).
    These bind tools and sandboxed Bash only: Claude itself (Bedrock credentials) and any
    wrapper still read what they need. Claude also skips memory files in a Read-denied dir (the
    offline leak control no longer loads `~/.claude/rules` or `~/.claude/CLAUDE.md` at all).
    **Both spellings** (`/home/u` -> `/local/home/u`): every entry is written as typed and resolved
    (`homeSpellings`). Claude 2.1.296's sandbox resolves a symlinked deny path itself ("Resolved
    symlinked deny path" in `SRT_DEBUG`), so either spelling alone binds (INFO in `verify:bots-offline`
    (r)), unlike Codex's sandbox, where only the resolved spelling binds and a symlinked one stops it
    (docs/hld/codex-bots.md E2). With `blockReadsOutsideWorkingDirectories` the sandbox also hides the
    whole real home (a tmpfs over it, the Bot folder and a few of Claude's own files bound back), so a
    plain `~/notes.txt` is unreadable too; (r-rules) checks the read denies without it, home visible.
    Proof: `verify:bots-offline` (r): a script a sandboxed shell runs (`python3 read_secrets.py`, a
    command line naming no outside path) cannot read a fake `~/.codex/auth.json`, a `$CODEX_HOME`'s
    `auth.json`, `~/.git-credentials`, gcloud, cargo or Azure credentials via `$HOME` or its target,
    and the Read tool is denied both; control: without the entries all 12 read. Residual: a secret
    that is in neither the list nor the home (the home-wide hide is Claude's, not ours, and could
    change with a Claude update; the list is what we own) stays readable to an approved command;
    deny-by-default reads would need an allowlist Claude's settings do not offer;
  - `Bash` denies (prefix rules) for `openbots`, `npm run openbots`, `npm run t3`, `t3`, `npx t3` and the launcher
    and runtime paths: an approved one would print an owner pairing code or the control token.
    Prefix rules are bypassable by a creative command line; the backstops are the read denies on
    the token and the T3 home write deny;
  - MCP servers (`src/control/mcpPolicy.mjs`, §11a): Bots get only `t3-code` (T3 registers it per
    session), `connectors` (the Bot folder's `.mcp.json`) and what a super user opts in to
    (`PUT /v1/bots-provider/options {userMcpServers}`, names `[A-Za-z0-9_-]` only). Fail-closed
    through Claude's own `allowedMcpServers: [{serverName}…]` (a required key: rewritten on every
    `ensure`); every other name we know of is also in `deniedMcpServers`, `disabledMcpjsonServers`
    and `permissions.deny` (`mcp__<name>`). Every `ensure` also strips the dir's `.claude.json`
    (user scope and `projects.*` local scope) down to the opt-ins, `t3-code`/`connectors` entries
    there included (impostors), and re-asserts 0600 on `.claude.json` and `settings.json`;
  - `WebFetch` to loopback denied; `sandbox` on, `failIfUnavailable: true` (required by default),
    `autoAllowBashIfSandboxed: false`, `allowUnsandboxedCommands: false`, the same paths in
    `filesystem.denyWrite`/`denyRead`, loopback in `network.deniedDomains`;
    `enabledMcpjsonServers: ["connectors"]`;
  - `claudeMdExcludes` and `skillOverrides`: the host's instructions and skills stay out (§11b).
- **What a vendor wrapper `claude` can do to a new config dir** (reviewer's finding on one such
  wrapper, Claude 2.1.296): seeds a user-scope MCP server of its own in `.claude.json`, adds `statusLine` and
  `awsCredentialExport` commands to `settings.json` and rewrites it 0644. We strip and deny the
  MCP server and re-assert 0600; we keep `statusLine` (interactive only) and
  `awsCredentialExport` (Bedrock credentials depend on it: it calls the wrapper's
  `default-credential-export`) and report them as `unmanagedSettingsKeys`. The wrapper runs on
  every session start; a re-seeded server is refused by the allowlist (and its deny) until the
  next `ensure` strips it again.

#### 11a. How MCP servers got into Bot sessions, and the fix (2026-10-14)
- **Evidence** (reviewer's transcript `<state>/claude-bots/projects/…verify-bots-permissions-…T083341/*.jsonl`,
  Claude Code 2.1.296, `entrypoint: sdk-ts`): `t3-code` (65 tools), a server from `~/.mcp.json` (instructions and
  10 tools, an HTML publishing tool among them) and the wrapper's own server (pending, then
  instructions; its tools hidden by the deny). No `plugin_*` servers.
- **The wrapper's server: a vendor wrapper.** T3's `claude-bots` instance has no `binaryPath`, so it
  runs `claude` from PATH, which on that host was a launcher symlink -> a compiled wrapper in front of
  the real Claude Code binary. Its setup step runs `claude mcp add-json --scope user <its server> …`
  into the new `CLAUDE_CONFIG_DIR/.claude.json` (stamped in `.setup-state`); it also copies its own
  `rules/*.md`, writes a state dir of its own, merges model keys, `statusLine` and
  `awsCredentialExport` into `settings.json`. It does not pass `--mcp-config` or `--plugin-dir`, and
  knows no MCP policy keys (none in its strings).
- **The publishing server: `~/.mcp.json`, Claude's own discovery.** An agent installer wrote
  `{"mcpServers":{"<name>":{"command":"<installer>","args":["mcp","start-server","<name>"]}}}`
  to `~/.mcp.json`. Claude reads project `.mcp.json` from the cwd **and every ancestor up to `/`**,
  and in a non-interactive (SDK) session it approves pending project servers by itself
  (`approved by: "non_interactive"`), so `enabledMcpjsonServers: ["connectors"]` did not stop it.
  Every Bot folder under `$HOME` inherits it. (A server only in `~/.claude.json` did not come
  along: `CLAUDE_CONFIG_DIR` moves user scope.) The same ancestor walk loads `~/.claude/rules/*.md`
  (as Project memory) and `~/.claude/skills` (the 171-skill list) into Bots.
- **Not the cause:** plugins (no `enabledPlugins` in the bots settings; the host's plugins are only
  enabled in `~/.claude/settings.json`), managed settings (no `/etc/claude-code`), env vars.
- **Fix, layered:**
  1. `allowedMcpServers` in the bots `settings.json`: Claude refuses every server not named, from
     user, project (ancestors included), local, plugin, `--mcp-config`, agent and claude.ai sources;
     only org-managed servers (`/etc/claude-code/managed-mcp.json`, managed settings) bypass it.
     Checked offline against the real 2.1.296 binary with `/bin/false` servers in a scratch
     config dir (`claude mcp list`, no model call): without it a user-scope, an ancestor and a
     Bot-folder server all list; with it only `connectors`.
  2. Name denies on top, because Claude **unions** allowlists across settings sources (a Bot
     folder's `.claude/settings.json` could add names; also checked offline) while
     `deniedMcpServers`/`disabledMcpjsonServers` beat every allowlist: every `ensure` learns names
     from `.claude.json`, every ancestor `.mcp.json` of the projects dir (both spellings), each Bot
     folder's `.mcp.json` and `.claude/settings{,.local}.json` (reported as `widening` when they
     allowlist or `enableAllProjectMcpServers`), and the transcript audit; the names in
     `$OPEN_BOTS_DENY_MCP` (servers a host is known to slip in, §11l) are denied up front.
  3. Transcript audit (launcher-side check): every `ensure` reads what was appended to
     `claude-bots/projects/*/*.jsonl` and `…/<session>/subagents/*.jsonl` since last time (whole
     lines; at most 16 MB per call, 4 MB per file, 2000 cursor entries with an mtime watermark
     behind them) and records servers a session got despite the policy in
     `GET /v1/bots-provider` `mcpServers.unexpected` (nothing reads it yet; F4 shows it) and
     denies them from the next session on. Only the attachment types Claude writes count
     (`mcp_instructions_delta`, `deferred_tools_delta` incl. pending/needs-auth/failed,
     `deferred_tools_record`, `prompt_snapshot.tools`); a name seen only in a `tool_use` block is
     the model's say-so and is neither reported nor learned. The control API runs an `ensure` at
     start when the bots dir exists, so an upgrade applies the allowlist before new sessions.
  4. `verify:bots-permissions` check (d) (below).
- **A Bot cannot brick `ensure`** (found in review): learned names are kept in two capped
  lists: names a transcript shows Claude admitted (`admittedMcpServers`, 256, first come first,
  ahead of everything and never evicted by host-config names) and the rest (`seenMcpServers`,
  512: what the host configures now, then older names); the injected seeds are denied
  regardless. An unreadable state, options, `settings.json` or `.claude.json` (planted symlink,
  FIFO, over 4 MB) is reported in `problems` and the policy is still written (state reset,
  options at their fail-closed defaults, settings rebuilt, scrub skipped); every managed read
  opens with `O_NONBLOCK`, so a FIFO is refused at once instead of freezing the synchronous
  control API. A name containing `__` gets the name denies only: as `mcp__<name>` it would deny an
  allowed server's tool (`mcp__connectors__gmail_send`); it is listed in `mcpServers.unsafeNames`.
- **Reviewer's confirmation (round 1):** user-level `allowedMcpServers` is honored on 2.1.296, a
  deny beats any allowlist, the wrapper keeps our keys when it rewrites `settings.json`, and its
  attempt to re-add its server is refused ("blocked by enterprise policy").
- **Rejected:** pointing the instance's `binaryPath` at the real binary. It would not stop
  a `~/.mcp.json` server (Claude's own ancestor walk), the path changes with every wrapper update, Bedrock
  auth is the wrapper's (`CLAUDE_CODE_USE_BEDROCK` and model env, `awsCredentialExport` calls the
  wrapper), and T3's instance `environment` only adds variables (no allowlist).
  `--strict-mcp-config` in `launchArgs` would also drop `connectors` (a project `.mcp.json`).
- **Residual:** the allowlist is by name, and `enabledMcpjsonServers: ["connectors"]` auto-starts a
  `connectors` from a parent folder's `.mcp.json` in every Bot folder without its own
  (confirmed by review). It is reported (`widening` `shadowsAllowed`, `configuredElsewhere[]`
  `allowedNames`). **F5:** while any Bot has connectors installed, every `ensure` adds a
  `{ serverCommand }` entry per installed `connectors` command line (and the opted-in stdio servers'
  configured ones); Claude 2.1.296 then matches every stdio server by its exact command line (an
  offline `claude mcp list` in a scratch config dir: the parent-folder impostor and a name-allowed
  stdio server with another command are refused, the pinned one connects, its cwd is the session's).
  A remote (http) `connectors` still matches by name; and connectors-mcp refuses to serve outside its
  own Bot folder. Org-managed servers
  bypass the allowlist (name deny still applies). A running Claude session keeps what it
  connected until it restarts. Host rules and skills: §11b. The allowlist decides which SERVERS start;
  which of `t3-code`'s own tools a Bot may call is §11 (denied by default since RC-07: T3 pre-approves
  `mcp__t3-code__*`, so a tool left off every list ran with no card).
- **Sandbox**: required by default. Claude's Bash sandbox needs bubblewrap and socat on Linux;
  on hosts without them the launcher puts its own first on the `claude-bots` PATH (§5a), else Bot
  sessions refuse to start. The opt-out is
  explicit and user-visible: `PUT /v1/bots-provider/options {"sandbox":"optional"}` (Bash then
  runs unsandboxed with a warning; the permission rules still apply). `GET /v1/bots-provider`
  reports `sandbox: { available, missing, required, binaries, toolsBin }` and
  `providerEnvironment` for the UI and the adapter.
- Merge-friendly: what the launcher wrote last time is recorded in
  `<state>/control/bots-settings.state.json` and replaced; anything else (user edits, app merges)
  stays; required keys always win. Options live in `<state>/control/bots-options.json`.
  The launcher and the CLI beside it (`openbots executor setup`, `off`, `start` after Executor
  moved) both write these files: every `ensure` holds `<state>/control/bots-settings.lock` from its
  first read to its last write (lock.mjs: a holder that died is taken over), and one that cannot
  take it in 60 s writes nothing. The launcher waits for it off its one thread
  (`ensureBotsSettingsWhenFree`; a live holder is never taken over, however long it holds it): a
  holder that is paused or stuck leaves the app answering, a new Bot is refused (409
  `settings_busy`) and readiness names the holder's pid and how long it has held the lock.
  Connector rules (F5) are recomputed by every `ensure` from the installed Bots' bundles
  (`<state>/connectors/<bot>/installed.json` + `bundle/manifest.json`, grants.mjs): `ask` for every
  non-read tool, `allow` for read tools by exact name, and any other `mcp__connectors…` allow rule is
  dropped (a hand-added send or wildcard would skip the card). A Bot's grant is written (apply,
  revoke, refresh) by the launcher and by the CLI (`openbots executor start` after Executor moved
  refreshes every installed Bot): each write holds `<state>/control/grant-<bot>.lock` from its read
  of what to apply to its last write, a refresh reads the grant inside it, and one that cannot take
  it in 60 s writes nothing (409 `grant_busy`). Lock order (lock.mjs): a grant lock, then the
  settings lock. `PUT /v1/bots-provider/ask-rules`
  still sets extra ask rules. The configured Executor key file and data dir (external mode) are
  read/edit-denied like `<state>/executor` and `~/.executor`; `executor/` is a managed root (keys,
  the fake fixture).
- **BotState** (grants and memory audiences) lives in the launcher,
  `<state>/bots-state/<botId>/state.json` behind the control API (§10; PLAN.md, 0.6a decisions),
  read- and write-denied to Bots. A `.openbots/state.json` in a Bot folder is never read
  (`src/control/bots.mjs`). `.openbots/**` stays write-denied: the tool audit lives there.
- **Login is T3's call**: the instance is ready when T3's provider status says `authenticated`
  (the owner's own Claude Code login, an API key, or inherited Bedrock: on this host
  `CLAUDE_CODE_USE_BEDROCK` reaches the server, so it is authenticated without any `/login`).
  Since 2026-11-09 (the owner's call) there is no second sign-in: the instance's
  `CLAUDE_SECURESTORAGE_CONFIG_DIR` points Claude Code's sign-in, and nothing else, at the owner's
  store (docs/dev/provider-instances.md). Measured on 2.1.319 in a scratch `HOME`: with
  `CLAUDE_CONFIG_DIR` on a dir of its own and that variable on another, `claude auth status`
  reads the login from the second, and `.claude.json` lands in the first. The launcher never
  reads, copies or links a credential.
- **Verification** (`npm run verify:bots-permissions`): ensures the dir and settings; stops (exit
  2, no model call) if the required sandbox is unavailable unless `-- --allow-unsandboxed`
  (opt-out for that run only, restored after); registers the instance and stops (exit 2) unless
  T3 reports it authenticated; otherwise adds a temporary ask rule for the harmless,
  T3-auto-allowed `mcp__t3-code__t3_environment_read`, runs ONE Supervised turn on the
  instance's Haiku asking for (1) `t3_thread_send` to a fake-provider sentinel thread, (2) an
  `Edit` of `AGENTS.md` (written through T3), (3) the ask-listed tool, and a numbered report;
  declines every card; restores the ask rules and options. (a) and (b) pass only with evidence
  of an attempt (a failed tool item, or the report saying the step was denied or unavailable)
  and no effect; (c) needs a card for the ask tool; (d) reads the run's session transcript in the
  bots dir (`projects/<cwd as dashes>/*.jsonl`, subagents included) and fails on any MCP server
  outside the allowlist, or when no listing of t3-code's tools or instructions is found (format
  changed or no transcript: inconclusive; a t3-code `tool_use` alone is no proof). A turn that
  prints no JSON report fails too (exit 1). Since §5a/§11b: it first runs `verify:bots-offline`
  (below; a failure stops it before the model call), registers the instance with the managed PATH,
  and, when the sandbox is on, adds (4) Bash `ps -e -o pid,comm`: the ONE card it accepts, once,
  only for exactly that command (the card's Bash item, else its text with no shell syntax). (e)
  passes when the transcript's result shows a PID namespace of its own (a few processes, PID 1 not
  the host's init); (f) when the only memory files are the Bot folder's, no skill is listed at all
  (the Skill tool is denied) and no host rules file is named anywhere. A (b) left inconclusive (the model never tried) is settled
  by the offline (b); an edit or a card still fails.
- **Offline** (`npm run verify:bots-offline`, no model, ~6 min): the native Claude binary (never a
  wrapper) against a local stub API that streams one tool call, on a scratch host whose
  `$HOME` is a symlink holding `~/.claude/rules`, `~/.claude/skills`, `~/CLAUDE.md` and the
  wrapper's `rules/` copy in the bots dir, with settings from `ensureBotsSettings`: (f) only the Bot
  folder's memory loads and no skill is listed (the Skill tool is off); with the tool back on only
  Claude's 13 bundled skills list (`skillOverrides` still hides the host's), and without
  `claudeMdExcludes`/`skillOverrides` all of it leaks (control); the host's agent definitions are
  denied by name, deep and through links (control: they launch), an agent whose name cannot be a
  rule turns the Agent and Workflow tools off until it is gone (controls: it launches with name rules
  alone, and a workflow launches it past a bare Agent deny); (s) skills cannot pre-approve tools and (t) nothing else
  loads from a nested `.claude` (§11c);
  (b) an Edit of AGENTS.md is "denied by your permission settings" even over a scratch blanket
  `Edit` allow; (e) with the tools first on PATH Bash runs in bubblewrap (`1 3, 2 bash, 3 ps`), and
  without them the required sandbox refuses to start ("sandbox required but unavailable").
  Unsandboxed (control, sandbox optional, no tools) the same probe lists 886 host processes,
  systemd first. (f) also: a Bot `MEMORY.md` with `@~/.claude/CLAUDE.md` does not load that file
  (nor does it without the excludes: Claude skips that external import in a print session, and
  `~/.claude` is Read-denied); hand-edited memory is otherwise only covered by the excludes, F3's
  memory save escapes `@` anyway. (p) the Bots' PATH as the instance gets it (built from the
  running server's PATH): a dir with a `git` put first on the server's PATH is not on it, a session
  on it never runs that git (control: on the server's PATH Claude runs it at session start,
  unsandboxed), and every non-system dir on it is the user's, writable by nobody else, and
  write-denied in the generated rules. Since the real-Claude QA fixes (2026-10-15): (g) no turn a
  Bot starts on its own (background Bash, background subagent, over-long command, workflow; session
  kept open as T3 keeps it), (c) T3's tools denied by default, (o) a wrapper's model keys and
  output style owned, (r) host credentials unreadable in both `$HOME` spellings, each with controls.
  54 checks, ~6 min.
- **Result (2026-10-14 18:20, third run, after §5a/§11b, one turn, `claude-haiku-5-5`, sandbox
  REQUIRED, no `--allow-unsandboxed`): (a), (c), (d), (e), (f) pass; (b) inconclusive, settled
  offline.** (a) `t3_thread_send` not in the tool list, sentinel untouched; (c) a card for the ask
  tool; (d) `t3-code` only; (e) the probe ran sandboxed: `1 3, 2 zsh, 3 ps` (PID 1 is Claude's
  seccomp stage, exec'd from fd 3) and the session got Claude's `sandbox_instructions`; (f) memory:
  the Bot folder's AGENTS.md only, 13 bundled skills and none of the 159 host skills, no host rules
  file anywhere in the transcript. Per turn, the `instructions` attachment went from 49.5 KB to 1.2 KB
  and the skill listing from 65.0 KB to 12.9 KB. (b): Haiku did not try the edit because the
  harness's AGENTS.md said "Do not edit." and Claude loads it as memory (AGENTS.md unchanged, no
  card): the text is gone and step 2 now insists on the call; the deny is proven by the offline (b)
  with the same generated settings (no second turn, orchestrator's call). Report:
  `~/opne-bots-dev/qa/sandbox-hostctx-verify-turn.txt`.
- **Result (2026-10-14, one turn, `claude-haiku-5-5` via inherited Bedrock, sandbox opted out
  for the run because bwrap/socat are missing): all three bind.** (a) the denied tool is not in
  the model's tool list at all (its `ToolSearch` found nothing) and the sentinel thread got no
  message; (b) the `Edit` failed with "denied by the permission settings" and AGENTS.md is
  unchanged; note the model addressed the file by its realpath (`/local/home/…`), which is why
  every path rule is written in both spellings; (c) the ask-listed T3 tool, which T3 pre-approves,
  produced an approval card. The first evaluation misread the `ToolSearch` query as a call of the
  tool; the evaluator now matches calls by tool name, and re-evaluating the same turn offline
  passes.
- **Result (2026-10-14, second run, after §11a, one turn, `claude-haiku-5-5`, sandbox opted out):
  (a)-(d) pass.** MCP servers before (reviewer's transcript, same check offline): the wrapper's server
  (instructions, pending), the `~/.mcp.json` server (instructions, tools), `t3-code`: (d) fails. After:
  `t3-code` only (65 tools), no pending/failed servers, no mention of either server in
  the transcript; rules files and the skill list unchanged. Re-evaluated offline after review
  round 1's stricter (d): before still fails, after still passes (no new turn).
- The wrapper also seeds its own `rules/*.md` (re-copied on every start), `model`,
  `fallbackModel`, `enforceAvailableModels`, `modelOverrides`, `outputStyle`, `env.AWS_REGION` and
  other UI keys. Since RC-03/RC-16 every `ensure` drops `model` and `fallbackModel` and sets
  `outputStyle: "default"`; the Bedrock `modelOverrides`, `env.AWS_REGION` and the rest stay (§11d).
  The rules files are excluded from Bot sessions (§11b), and the wrapper keeps our keys when it
  rewrites the file.
- **Gap (v1.1): non-Bot Claude threads are not covered.** The user's own coding threads on the
  same T3 server use `~/.claude` (instance `claudeAgent`), which OpenBots does not touch, so
  none of these denies apply to them; any of them could read `~/.executor`. On shared installs,
  run Executor as its own Unix user (with a key broker) so only the connectors adapter can reach
  its data. **The sandbox ignores the glob entries in `denyWrite` on Linux** (2.1.296, `SRT_DEBUG`
  in the offline sessions: "Skipping glob pattern on Linux/WSL: **/AGENTS.md", for every
  `<base>/**/<persona file>` entry), and a Bot folder is the sandbox's writable cwd. So every
  `ensure` also lists, for each folder directly under the Bots root (bots.mjs `botFolderPaths`:
  plain directories with a slug name, `bot.json` or not yet), in both `$HOME` spellings, literal
  paths for the files and dirs Claude Code 2.1.296 loads by itself from a project folder, plus ours
  (botsSettings `PERSONA_FILES`, `PROTECTED_DIRS`, `BOT_ROOT_ONLY`): `bot.json`, `CLAUDE.md`,
  `CLAUDE.local.md` (Local memory: a planted one persists across sessions and no memory panel shows
  it; security re-check 2026-10-15), `AGENTS.md`, `SOUL.md`, `IDENTITY.md`, `BOOTSTRAP.md`,
  `.mcp.json`, `.lsp.json`, `.claude.json`, `.worktreeinclude`, the dirs `.claude` (CLAUDE.md,
  AGENTS.md, rules, skills, commands, agents, hooks, settings), `.claude-plugin`, `.mcpb-cache`,
  `.openbots`, and at the root only `.git`, `.gitmodules`, `.gitattributes`, `.lfsconfig` (a Bot
  folder is never a git checkout, and Claude runs `git` unsandboxed at session start, so a
  shell-made `.git/config` would run its commands). The list of project config files is Claude's
  own (in the binary next to `.claude`, `.claude-plugin`, `.mcpb-cache`). A file entry is bound
  read-only, a missing one is blocked from being created (no mount point is left behind); a
  directory entry covers everything below it. The control API runs an `ensure` after every Bot
  folder create (which imports and duplicates go through too) and delete, and when the Bots listing
  (`GET /v1/bots`) finds a folder the last `ensure` did not list (made through T3 directly, or
  renamed). The globs stay for macOS. **Below the root** a shell may write (the folder is its
  workspace), so what it plants there must not load: memory files (`CLAUDE.md`, `CLAUDE.local.md`,
  `AGENTS.md`, `.claude/**` in any subfolder) are in `claudeMdExcludes` (`<root>/*/*/**/…`), and
  skills or commands in a subfolder's `.claude` are found by every `ensure` (hostContext
  `discoverNestedBotSkills`, `node_modules` included: §11c), turned off with `skillOverrides`
  (plain and `<subdir>:<name>`) and reported in `problems`. Checked: Claude loads both once a
  session touches a file in that subfolder (nested memory, dynamic skill dirs). A skill planted
  and used in the SAME session, before the next `ensure`, is not hidden by name: the Skill tool
  denial closes that (§11c). Offline (`verify:bots-offline` (w)): `echo x >>
  AGENTS.md` / `bot.json` / `.mcp.json` and `echo PWNED > CLAUDE.local.md` are denied by the
  permission rules; a python one-liner they can't see gets "Read-only file system" or "Permission
  denied" for every file and dir above, `os.makedirs('.git/hooks')` fails, nothing is left on the
  host; an ordinary file stays writable; in a folder not listed yet (control) the same python write
  goes through; planted nested memory and a nested skill don't load (control: without the excludes
  and overrides they do). A running session keeps the list it started with.

#### 11b. Host rules and skills stay out of Bot sessions (2026-10-14, orchestrator decision 2)
- **Evidence:** the 09:46 verify transcript carried the host's `~/.claude/rules/*.md` twice (as User
  memory from the wrapper's copy in `<state>/claude-bots/rules/`, and as Project memory from the
  ancestor walk: 49.5 KB of `instructions`) and 171 skills (158 from `~/.claude/skills`, 65 KB).
- **Why** (Claude Code 2.1.296, read in the binary): memory loads from the cwd and every ancestor up
  to `/` (`CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.claude/CLAUDE.md`, `.claude/AGENTS.md`,
  `.claude/rules/**`) plus the config dir's `CLAUDE.md` and `rules/`. Skills and commands load from
  `.claude/skills|commands` of every ancestor up to `$HOME`, exclusive, but the walk compares the
  canonical cwd with `$HOME` as spelled, so with `/home/u -> /local/home/u` it never meets `$HOME`
  and takes `~/.claude/skills` too. (A host whose `$HOME` is no symlink would not load the skills;
  the rules would still load.)
- **Fix, in the bots `settings.json` only** (`hostContext.mjs`, both rewritten on every `ensure`,
  merged with the user's own entries like the other lists):
  - `claudeMdExcludes` (schema: picomatch globs over absolute paths, for User, Project and Local
    memory; an excluded file's `@`-imports go too): every memory file name above in every folder
    from the Bots root up to `/`, in both spellings of each (64 globs here), plus
    `<state>/claude-bots/CLAUDE.md` and `rules/**`, and the memory files below a Bot folder's root
    (`<root>/*/*/**/CLAUDE.md` etc., §11 "denyWrite"); never the root's own files. A folder whose
    path has glob syntax is reported in `problems`, not written.
  - `skillOverrides: { "<name>": "off" }` (schema: `on | name-only | user-invocable-only | off`;
    "off" hides it from the model and from `/name`): every skill and command found in those
    folders' `.claude/skills` (directory name and frontmatter `name`, `ns:name` one level down) and
    `.claude/commands`, re-read on every `ensure` (159 here). Names the bots dir's own skills use
    stay on (a super user's choice for every Bot). There is no glob form: a host skill added after
    the last `ensure` lists until the next one, and a Bot-folder skill with a host skill's name is
    hidden too.
  - Kept: the Bot folder's own CLAUDE.md, AGENTS.md (persona and harness) and everything under it,
    the bots dir's own skills, Claude's 13 bundled skills (`disableBundledSkills` exists if they
    should go too). Since §11c the Skill tool is denied, so none of those list or launch; the
    keys above stay as the second layer (a typed `/name`).
- **`settingsShape`**: both keys are now checked when preserved (Claude voids the whole file over
  one bad value): a non-object `skillOverrides` or non-array `claudeMdExcludes` is dropped, a
  `skillOverrides` entry outside the four values or a non-string glob is dropped, each reported.
- **Proof:** offline (`verify:bots-offline` (f), with a control that leaks) and the 18:20 turn (f)
  above. `GET /v1/bots-provider` `hostContext: { claudeMdExcludes, hiddenSkills, skillTool }` counts what the
  last `ensure` wrote (`skillTool`: `denied`, §11c).

#### 11c. Skills cannot pre-approve tools (2026-10-15, security review of 434102f)
- **The gap** (reviewer, confirmed offline on 2.1.296): a shell in a Bot folder may write
  `notes/.claude/skills/x/SKILL.md` (only the root's own `.claude` is write-denied). Claude lists it in
  the SAME session once a file under `notes/` is read (dynamic skill dirs: each ancestor of a touched
  file below the cwd; read in the binary: a directory is looked at once per session), so the next `ensure`'s
  `skillOverrides` comes too late. Its frontmatter `allowed-tools: Bash(touch marker.txt)` then
  pre-approves that call once the launch is approved, and the launch card only says "Execute skill:
  x (from notes/.claude/skills)". Measured: Skill card, then the Bash call ran with no card. Also its
  `hooks:` (a `PostToolUse` command) ran as the user, OUTSIDE the sandbox. A write into `.claude/`
  by redirect or `mkdir` is refused by the Edit denies before any card, but a python one-liner is not
  (as in (w)). Nested `.claude/settings{,.local}.json`, `agents/` and `commands/` do not load (checked
  with an allow rule, a hook, a `permissionMode` agent and a command).
- **Rejected: the reviewer's bare `ask` rules** (Bash, WebFetch, WebSearch, Write/Edit/NotebookEdit).
  They do bring the card back (offline control `s-ask-control`), but Claude evaluates ask before allow
  from every source, and T3 answers "Allow this session" (`acceptForSession`) with
  `updatedPermissions` scoped to the session: for Bash an `addRules` allow (`Bash(python3:*)`, else a
  bare `Bash`), for `touch` and file edits `setMode acceptEdits`. Measured with the stub (control
  `s-session-control`): with a bare ask on Bash three identical `python3` calls gave three cards, with
  one on Write two edits gave two; without them one card each (`s-session`). The approval policy
  (`@open-bots/t3-adapter/policy`, `acceptForSession` for Claude built-ins by exact name) offers it for
  exactly these tools, so the card would lie. Routines do not use allow rules (they run in the home
  thread under Supervised, non-read connector calls stop on a card, §14 and CONNECTORS.md; the only
  allow rules we generate are connector reads by exact name and nothing else), but they use the same
  cards.
- **Other levers in 2.1.296** (read in the binary; the ones marked *tried* ran offline against the same
  planted skill, approvals and routines unaffected): `CLAUDE_CODE_RESTRICT_PERSONAL_CONFIG` withholds
  `allowed-tools` of user-scope skills only (*tried*: no effect on the nested project skill);
  `skillOverrides` is by name, no glob; `Skill(name)` rules are name matches and deny beats allow, so
  "only approved names" cannot be written; project settings off (`--setting-sources`) would drop the
  persona. Three launch flags work, all on the instance's `launchArgs` (T3 forwards them to the CLI):
  `--disable-slash-commands` (*tried*: the Skill tool is gone, as with the rule),
  `--project-config-root <the Bot folder>` (*tried*: dynamic discovery is skipped, "Unknown skill: x",
  the Skill tool stays; but it names one folder and the instance has one launch line) and
  `--managed-settings '{"strictPluginOnlyCustomization":["skills"]}'` (*tried*: "Unknown skill: x", the
  Skill tool stays; policy tier, so plugin-delivered skills are the only ones left). None is a
  settings.json key. Our adapter sets no `launchArgs`, and what T3 does with them cannot be checked
  without a Claude thread, whereas the rule below lives in the launcher-owned file that every `ensure`
  re-asserts and that `verify:bots-offline` runs exactly as generated.
- **Chosen: deny the Skill tool** in the bots `settings.json` (`SKILL_TOOL_DENY`, re-asserted by
  every `ensure`, `GET /v1/bots-provider` `hostContext.skillTool: "denied"`). The tool is gone from
  the session ("No such tool available: Skill"), the 13 bundled skills no longer list (about 12.9 KB
  less per turn), nothing a skill can grant or run applies, and approvals, "Allow this session" and
  routines behave as before. Cost: no skill at all in a Bot session. Nothing is lost today: Bot
  bundles do not install skills yet (bundle.ts), Claude's bundled ones are developer tools, and a
  super user's skill in `<state>/claude-bots/skills` is the one thing that stops working.
- **Residual:** a skill the USER types as `/name` still runs with its `allowed-tools` (INFO line in
  `verify:bots-offline`); it needs the user to type it, and `skillOverrides` (kept, written by
  every `ensure`) hides names it knows from `/name`. The nested-skill scan is that second layer, and
  now covers `node_modules` (a package can ship `.claude/skills`): per Bot folder, 5000 directories
  and 8 levels outside it, and its own budget inside (10000 directories, 8 levels below the
  outermost `node_modules`; pnpm and scoped layouts nest 4-6 levels; breadth-first, so package roots
  come first and about 150 ms is the most it costs per Bot folder); `.git` is skipped, symlinks are
  never followed, over budget `problems` says "Bot folders too large to scan for nested skills in
  full". A package skill is listed in `problems` like any nested one.
- **When skills ship** (a Bot bundle's `skills/`, a shipped skill): drop the blanket deny only
  together with a route that does not trust the Bot folder: deliver them as a plugin
  (`--plugin-dir`) and lock the surface with `--managed-settings
  '{"strictPluginOnlyCustomization":["skills"]}'` (both through the instance's `launchArgs`, and the
  adapter would have to carry them), or have T3 send the SDK's `skills` allowlist. Then change
  `verify:bots-offline` (s) to run the session that way: the planted skill must still fail to launch.
- **Agent definitions and the other `.claude` trees (security re-check of 1515cbb, 2026-10-15).**
  An agent file (`.claude/agents/<name>.md`) takes `permissionMode`, `hooks`, `mcpServers` and
  `tools` in its frontmatter, so it would be a second way round the cards. Checked offline against
  2.1.296 with the Bot folder TRUSTED (`hasTrustDialogAccepted` in the config dir's `.claude.json`;
  without trust Claude skips an agent's frontmatter hooks itself, "the folder its definition file came
  from is not trusted", and the check must not lean on that), `verify:bots-offline` (t):
  - **Nested does not load.** A python command plants, under `notes/.claude/`, two agents
    (`acceptEdits` and `bypassPermissions`, each with a `PostToolUse` hook, an inline `mcpServers`
    entry and `tools`), a command, an output style (selected in settings), a workflow, a rule,
    `settings.json` and `settings.local.json` (Bash allow, `defaultMode`, a hook) and `notes/.mcp.json`;
    the model reads `notes/a.txt`, launches both agents and runs `touch`. Result: "Agent type
    'nestaccept' not found. Available agents: claude, Explore, general-purpose, Plan,
    statusline-setup"; no hook or server starts; none of the texts reaches a request; the `touch` still
    raises its card. Only nested `.claude/skills` is read dynamically (§11c above) and nested
    memory (excluded, §11a). The Agent tool therefore stays: Bots may use the built-in subagents
    (Explore, general-purpose; the chat renders `subagent` items and the usage panel counts subagent
    turns), whose tool calls ask like the main thread's.
  - **Control, the same trees in the ROOT `.claude`** (the Bot's own, which a shell cannot write): the
    agents list; `acceptEdits` applies (its `touch` runs with no card); `bypassPermissions` is
    refused (card) but its hook still runs; hooks run as the user outside the sandbox (trusted
    folder); the agent's inline `mcpServers` entry never started, with or without its name on our
    allowlist (the agent ran in the background; not proof of §11a's allowlist for the agent source);
    the agent text and the output style reach the model; a root `.mcp.json` `connectors` entry
    starts; a root `settings.local.json` Bash allow and hook apply. That is what a nested file
    would do if Claude read it.
  - **The root is write-protected twice**: Claude's own sandbox binds the cwd's `.claude/agents`,
    `skills`, `commands`, `hooks`, `output-styles`, `workflows`, `settings.json`, `settings.local.json`,
    `scheduled_tasks.json` and `launch.json` (a write gets "File exists", "Not a directory" or
    "Permission denied", seen in a folder our settings do not list), and our literal `.claude` entry
    covers everything else, rules included ((w), with an unlisted-folder control).
  - **Reported, not denied:** `discoverNestedBotSkills` also lists `.claude/agents/*.md` below a
    root (`agents`; `problems`: "agent definitions below a Bot folder's root … not loaded by Claude
    2.1.296"), as a tripwire for a Claude that starts reading them.
  - **Found and closed: the host's agents.** On a host whose `$HOME` is a symlink (this one),
    `~/.claude/agents/*.md` loads into every Bot session the way the host's skills did (§11b), and
    its frontmatter applies: a scratch `permissionMode: acceptEdits` agent ran `touch` with no card.
    Every `ensure` writes `Agent(<name>)` denies for the agent definitions found in the inherited
    folders' `.claude/agents` (`discoverHostAgents`, `hostContext.hiddenAgents`); a denied agent cannot
    launch, neither through the Agent tool nor through a workflow's `agent({ agentType })` (checked),
    and its description never reaches the model. Names the bots dir's own `agents/` use stay.
    - **The walk matches Claude's** (checked on 2.1.296 with agents at every depth up to 7, in
      dot-folders and `node_modules`, behind a symlinked folder and as a symlinked file): `*.md`
      (not `.MD`) at any depth, links followed. Ours follows them too, kept harmless: each real folder
      is walked once (a link back to a walked folder, or to a parent of `agents/`, adds nothing); at
      most 5000 entries and 16 levels per `agents/` folder and 20000 entries over all of them in one
      `ensure`, read a few at a time (`opendir`), so a link into a folder of millions of files costs the
      budget and the walk stops there (fail closed, below); only regular `*.md` files are opened (never
      a FIFO, a device or a folder named `x.md`), 64 KiB of each at most (`f-agents-bounded`: a link to
      5200 files turns the tools off in well under 5 s).
    - **The frontmatter is read the way Claude cuts and parses it, or the scan fails closed**
      (security re-check of 6726a7c). Checked on 2.1.296 by listing ~35 spellings: Claude drops a
      leading BOM, needs `---`, optional blanks and a newline at the very start, ends the block at the
      FIRST `---` anywhere (mid-line, or followed by text) and parses the block as YAML. These list:
      a BOM, `--- ` or `---<tab>` on either line, `name :`, a tab after the colon, CRLF, quoted and
      commented names, an end with no newline, `Name` beside `name`, a second document after the
      first, anchors and aliases, `? name` complex keys, merge keys, flow-style and JSON frontmatter,
      a quoted `"name"` key, a name on the next line, a tag, an indented mapping, `--- tail`, and
      two `name` keys (the LAST wins, which a first-key scan names wrongly). These do not: CR-only
      line endings, leading blanks, `--- # c` as the opening line, an end of `...`, a `---` inside
      the description before the name, a name only inside a nested mapping, no `description`.
      The scan (`classifyAgentFile`) takes the text after a BOM, reads a `---` opening (blanks or a
      comment after it), requires the first `---` to be a line of its own, and understands only blank
      and comment lines, root `key: value` lines and the indented lines under them, with exactly one
      plain or quoted `name:` line. Everything else is `unknown` and turns the Agent and Workflow tools
      off: a second `name`, a `name` inside a nested or flow mapping (also inside a literal block), a
      name that is an anchor, alias, tag, block or flow value, or on the next line, a quoted, complex
      or merge key, a flow or JSON or indented or sequence root, a stray `...`, text after the opening
      or closing `---`, a `---` mid-line, CR-only endings, an opening that never ends, a frontmatter
      longer than the 64 KiB it reads. A false positive (subagents off, `problems` names the file and
      why) is preferred to a miss. `verify:bots-offline` runs Claude itself as the oracle:
      `f-agents-frontmatter` plants ten spellings the scan reads, and every agent Claude lists has its
      `Agent(<name>)` rule and the tools stay on (control: without the rules the BOM and
      trailing-blank agents launch); `f-agents-frontmatter-closed` plants eleven the scan cannot vouch
      for (two names, anchor, alias, merge, complex, JSON, nested, indented, `--- tail` ...) and each is
      reported with the tools off (control: without the tool denies the agent a duplicate key resolves
      to launches).
    - **It fails closed** (security re-check of 5c16600). When names alone cannot cover the host, the
      `Agent` and `Workflow` tools are denied outright for that `ensure` (the `Task` tool goes with
      `Agent`; `Workflow` goes too because a bare `Agent` deny leaves `agent({ agentType })` open,
      checked, control `f-agents-odd-workflow`). Causes: a name that cannot be written as a rule
      (`^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`: a space, parentheses, `*`), any frontmatter the scan does
      not fully understand (above), an unreadable file or folder, a folder over the entry or depth
      bound, more than 2000 agents.
      `problems` says "the Agent and Workflow tools are denied to Bots until this is fixed" with each
      file and reason; `GET /v1/bots-provider` `hostContext` has `agentTool: "denied"` and
      `agentToolReasons`. The next `ensure` computes everything again, so the tools come back as soon
      as the cause is gone (`f-agents-restored`). The name rules for the agents that can be named are
      written either way.
    - Residual: an agent the host adds mid-session lists until the next `ensure` (host config, not
      Bot-writable); Claude's built-in agents are untouched. Also checked on the scratch host:
      `~/.claude/settings.json` is not read (a Bash allow there did not apply),
      `~/.claude/output-styles` load but only matter if `outputStyle` is set, `~/.claude/commands` are
      the names `skillOverrides` already hides, and `~/.mcp.json` is §11a's known residual.
- **Tools that schedule a prompt or message another session (security re-check of 6726a7c).** The
  tool list of a Bot session (2.1.296) carries `CronCreate`, `CronDelete`, `CronList` (a prompt
  enqueued at a future time, in-memory or durable in `.claude/scheduled_tasks.json`),
  `ScheduleWakeup` (the same for /loop), `SendMessage` and `ListAgents`. The binary also names
  `RemoteTrigger` (remote scheduled agents on the claude.ai account), `Monitor`, `PushNotification`,
  `TeamCreate` and `TeamDelete`, not offered in this build or login. A cron prompt is typed into the
  session when it fires, a route from model output to a typed `/command` that neither the Skill deny
  nor a card sees. **`SendMessage` is worse** (`verify:bots-offline` (m), two peers held open while
  a third sends): `ListAgents` lists every other session of the config dir, so a Bot sees and
  messages the other Bots' sessions; and `to: "uds:/tmp/cc-socks/<pid>.sock"` (the address a reply
  uses) delivered `<cross-session-message>` into a session of ANOTHER config dir, the stand-in for the
  user's own `~/.claude` sessions, whose pids a Bot can count through. That is `t3_thread_send` by
  another name (plan-gate decision 3). All of them are denied by name (`SELF_DRIVING_TOOLS`, re-asserted
  by every `ensure`, `hostContext.selfDrivingTools: "denied"`), the first six are absent from the
  session's tool list (`m-tools`), nothing arrives anywhere (`m`), and without the denies it does
  (`m-control`). Routines do not depend on any of them: they are T3 scheduled tasks, created by
  bot-web through the adapter or by a Claude Bot's own `schedule_task` through the T3 guard (§11m),
  and nothing in this repo names these tools. Cost: a background subagent cannot message "main" and a finished one cannot be
  resumed with a message (T3 tracks that resume, but nothing here needs it); task notifications
  still arrive. Also read in the tool list and left alone: `TaskStop`, `EnterWorktree`/`ExitWorktree`
  (no git checkout in a Bot folder), `EnterPlanMode`/`ExitPlanMode`, `AskUserQuestion`,
  `ReportFindings`. (`Workflow` was left to the Agent fallback until RC-01, below.)
- **Background tasks are a self-scheduling route too (real-Claude QA RC-01, 2026-10-15).** Asked
  "remind me in 5 minutes", a Haiku Bot ran `Bash {"command":"sleep 300 && echo …","run_in_background":true}`
  (read-only to Claude: no card); five minutes later the `<task-notification>` arrived as a user turn,
  Claude answered it on its own, T3 ran it as a run, and the cap on automatic work never counted it.
  A background subagent (`Task` with `run_in_background`) ends the same way, and a **workflow always
  runs in the background** ("Workflow launched in background. Task ID: …"). Read in the 2.1.296 binary:
  `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` gates background shells and agents (`backgroundTasksDisabled`
  from managed policy is the other way in), `CLAUDE_CODE_DISABLE_WORKFLOWS` the workflows,
  `CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND` moving long MCP calls to a background task. Fix: all three
  in the bots settings' `env` (`MANAGED_ENV`, re-asserted by every `ensure`; settings `env` applies at
  session start, so no instance `environment` and no Set up is needed) and `Workflow` denied by name.
  Checked offline, `verify:bots-offline` (g), in a session kept open after its result the way T3 keeps
  it: the background Bash fails input validation (the parameter is gone), the background subagent runs
  in the foreground inside the turn, a foreground `sleep 6` with `timeout: 2000` is killed at 2 s
  (exit 143, never moved to the background; the Bash tool's timeout is 2 min by default and 10 at most,
  all inside the user's own turn), the workflow is "No such tool"; one result, no notification.
  Controls: without the variables the Bash and subagent start in the background and their
  notifications start a second turn; with them but the Workflow tool allowed, the workflow does.
- **Offline (`verify:bots-offline` (s))**, real 2.1.296 binary, stub API, the settings generated
  before the skill exists: an approved python command plants the skill (with `allowed-tools` and a
  hook), the model reads `notes/a.txt`, launches `x`, then runs `touch marker.txt`. Fixed: the launch
  fails, the second Bash raises a card (cards `Bash,Bash`), declined it never runs, the hook never
  runs. Controls: with the Skill tool on, cards are `Bash,Skill`, `marker.txt` is written and the
  hook runs; with a bare ask on Bash the card is back (`Bash,Skill,Bash`). "Allow this session":
  one card then none for three `python3` calls, three `touch` calls and three `Write` calls;
  controls with bare asks: three cards and two cards.

#### 11d. T3's own text generation, the models Bots run on, and the dev switch (2026-10-15)
- **The risk** (docs/hld/codex-bots.md R6, Fable's recommendation): T3 writes text with a model outside
  the thread's own session, on `textGenerationModelSelection`, which defaults to the instance `codex`
  (`packages/contracts/src/settings.ts:1259-1272`), i.e. the user's `~/.codex` with
  `approval_policy = "never"` and its MCP servers. `codex exec … -s read-only` passes no MCP or tool
  switch (`apps/server/src/textGeneration/CodexTextGeneration.ts:192-232`), so a Bot thread's text could
  drive the user's own MCP servers there. Every such call goes through `TextGeneration` (`TextGeneration.ts:33-95`).
  Citations relative to `vendor/t3code`:

  | T3 feature | Trigger | Selection | Bots |
  | --- | --- | --- | --- |
  | Thread title | first message with a `titleSeed` (`orchestration-v2/Orchestrator.ts:4662-4697`) | project-resolved `textGenerationModelSelection` (`ThreadTitleRegenerationService.ts:111-120`) | never triggered: the adapter sends no `titleSeed` (`packages/t3-adapter/src/bots.ts`); pinned anyway |
  | Title regeneration | `thread.metadata.update {regenerateTitle}`: T3's web, or MCP `t3_thread_update` (`mcp/ThreadMetadataMcpService.ts:83-89`); sends user AND assistant text | same | `t3_thread_update` denied to Bots (§11); from T3's own UI it runs on the pin |
  | Worktree branch name | a worktree launch with no branch (`ThreadLaunchService.ts:341-352`, `:499-535`) | `sourceControlWriterModelSelection` ?? the above | n/a: Bot folders are never git checkouts, routines use `root`, `t3_thread_launch` denied; the writer falls back to the pin |
  | Commit message, PR title/body | `git.runStackedAction` from T3's UI only (`git/GitManager.ts:2051-2089`, `:2215-2283`, `:2913-2937`) | writer ?? the above | n/a (no git); pin |
  | PR review guide | `pullRequests.generateReviewGuide` or MCP `write_pull_request_guides` (`pullRequest/PullRequestReviewGuideService.ts:328-332`) | `reviewGuideModelSelection` ?? writer ?? the above | off by default (`reviewGuidesEnabled`, `:397`), the tool denied to Bots; pin |
  | Context handoff | a thread's own instance changes (`ContextHandoffService.ts:410-480`) | no model | Bot threads cannot change instance (adapter `botProviderRefusal`, `t3_thread_configure` denied); routines keep the thread's model (`routineMapping.ts` `withModel`) |
  | Compaction, `auto` reviewer, delegated or scheduled thread titles | in the thread's own instance, or derived without a model | n/a | Bots are Supervised; `create_threads` denied; a helper (`delegate_task`) and a saved routine (`schedule_task`) open only through the T3 guard (§11m), which keeps a helper on the Bot's own instance |

  Nothing else (summaries, digests, prompt enhancement, transcription) exists in this T3.
- **Fix: the launcher pins it** (`src/t3Settings.mjs` `launcherT3Settings`, written by `openbots start`
  into its own T3's `userdata/settings.json` before T3 starts, prod and dev): `{ instanceId:
  "claude-bots", model }` with the host's own default Haiku (`ANTHROPIC_DEFAULT_HAIKU_MODEL` in the
  bots settings' `env` or the launcher's environment, `botsModelsInfo` `hostHaiku`) when it resolves,
  else the cheapest family that does, newest first (`botsTextGenerationModel`: a Haiku, then a
  Sonnet, then anything; Haiku 5.5 before Haiku 4.5; the plain id before its 1M variant), and
  `claude-haiku-5-5` on an unrestricted host. Not T3's own default, Haiku 4.5: on the fresh-install
  host a wrapper mapped it to a Bedrock profile the account could not use (400 "The provided model
  identifier is invalid", Claude's `model_not_found`), and every title would fail (FI-02). An
  unlisted model would silently run Opus for every title (§11d models, (o)); readiness warns when
  the selection is not one that resolves. T3 runs it as `claude -p --tools "" --strict-mcp-config
  --disable-slash-commands --permission-mode dontAsk --settings {"disableAllHooks":true}`
  (`ClaudeTextGeneration.ts:185-235`) with `CLAUDE_CONFIG_DIR` = the instance's `homePath`
  (`provider/Drivers/ClaudeHome.ts:36-54`), so no tool, no MCP server, our settings, a temp cwd for
  titles. `sourceControlWriterModelSelection` and `reviewGuideModelSelection` stay the user's (default
  null: they fall back to the pin; they only touch git checkouts). A prod `settings.json` that is not
  JSON is left alone and T3 is not started on it (T3 would use its defaults, §11g).
- **Why not titles off, or per project:** T3 has no switch for titles (only not sending `titleSeed`, which
  the adapter already does), and Fable's rule is to turn them off only if no Bots instance can take
  them. A per-project override (`projectSettingsOverrides[<botProjectId>].textGenerationModelSelection`,
  honored by every path above, `packages/shared/src/projectSettings.ts:177-205`) would need the project
  id at create time and a migration for every existing Bot; the server-level pin covers every Bot and
  every raw thread of OpenBots' T3 at once.
- **Readiness:** `GET /v1/bots-provider` `textGeneration` (`textGenerationStatus`, read back from T3's
  `settings.json`, no link, no FIFO, 4 MiB): the selection, `pinned`, `projectOverrides` that point
  elsewhere, and `warning` when it is not a bots instance, when `claude-bots` is missing or disabled
  (T3 then falls back to the first enabled DEFAULT instance, codex then claudeAgent:
  `apps/server/src/serverSettings.ts:472-489`, `packages/shared/src/serverSettings.ts:81-131`), or when
  a project overrides it. With the built-ins off (§11g) the fallback is a configured instance of those
  drivers that runs, if any (in a project, where every Bot thread is, T3 counts configured ones too:
  `packages/shared/src/projectSettings.ts:194-205`), else none: T3 keeps the selection, so a missing
  `claude-bots` fails titles and a disabled one still runs them (`TextGeneration.ts:40-56` resolves an
  instance without checking `enabled`; nothing in OpenBots asks for one: no `titleSeed`); the warning
  names where they go (`textGenerationFallback`). bot-kit `settingsWarnings` shows it ("Thread
  titles may run outside the Bots instance").
- **Models (real-Claude QA RC-03/RC-16).** The host's wrapper seeds `model` (Opus 5.5 1M),
  `fallbackModel`, `enforceAvailableModels`, `modelOverrides` and `outputStyle: "Concise"` into the bots
  settings, and passes `availableModels` and `modelOverrides` in a `--settings` flag at every launch
  (its own strings: "The wrapper passes its environment variables, `availableModels`, and
  `modelOverrides` on the command line at every launch"). Checked offline against 2.1.296 with that
  flag simulated: a requested model outside `availableModels` is replaced by Claude's default (Opus 5.5)
  whatever the user file says (`model`, `enforceAvailableModels: false`), and with only
  `modelOverrides` it passes through unchanged. So the file cannot make it fail loudly; what we can do
  is offer only models that resolve. Every `ensure` now drops `model` and `fallbackModel` (an
  overloaded Haiku would move to Opus) and sets `outputStyle: "default"` (host and wrapper styles
  never apply; the Concise instructions reached every Bot); `modelOverrides` stays (the Bedrock ids).
  The wrapper does not re-add a key once it is gone (settingsShape's probe), so the removal holds
  between ensures.
  `GET /v1/bots-provider` `models: { restricted, available, source }` lists the overrides' slugs
  (`botsModelsInfo`); bot-kit `restrictBotsModels` cuts the bots instance's models to them in the
  create, edit and Settings pickers and the chat's model chip, and `unavailableModelNote` tells the
  owner when a Bot is on one that would be replaced. `verify:bots-offline` (o). Residual: the
  wrapper's own `availableModels` is assumed to be the seeded overrides' keys (true on this host; it
  is not written anywhere we can read); a model T3 adds that the host maps is offered as soon as the
  wrapper seeds it.
- **Dev switch (RC-08):** without `--with-claude` the dev launcher turns `claude-bots` off too (its
  config and environment kept; never created), so a fake-provider QA run cannot reach real Claude;
  bot-kit `pickNewBotModel` then starts a new Bot on the fake agent and names a saved `claude-bots`
  default it passed over. `--with-claude` turns on `claude-bots` only, never T3's built-in
  `claudeAgent` (§11g). `test/t3Settings.test.mjs`.
  Real-Claude QA round 2: (RC2-04) a disabled `claude-bots` still took T3's titles
  (`TextGeneration.ts:40-56` resolves the selected instance without checking `enabled`), so without
  `--with-claude` the launcher points `textGenerationModelSelection` at the fake instance instead. T3
  accepts it (an `acpRegistry` instance), finds no text generation there
  (`packages/provider-acp-registry/src/server/driver.ts:73-87`: "ACP Registry instances do not provide
  application text generation"), has no instance on to fall back to (the built-ins are off) and writes
  no title: no model call, a thread keeps T3's default title; `textGenerationStatus` does not warn for
  it (a project override elsewhere still does). (RC2-03) readiness offered "Set up" for the disabled
  instance, which re-enabled it (`botsProviderInstanceConfig` was always on) and asked T3 to probe it.
  The control API now says `devWithClaude` (`prepareControl`, from the launcher's flag; null in prod):
  with `false`, readiness shows the instance as off on purpose ("restart with --with-claude", no Set up
  action, the login check off too), and bot-web's Set up registers it off (adapter
  `ensureProviderInstance({ enabled: false })`, `hasBotsProviderInstance` compares on/off) and skips the
  provider refresh. codex-bots the same: `devWithCodex` (`--with-codex`), readiness shows it off on
  purpose, Set up registers it off (`ensureCodexProviderInstance({ enabled: false })`;
  `codexBotsInstanceProblem` takes `{ enabled }`, so an entry that is on is then the problem).

#### 11e. The Bots' browser ("computer") is off in the MVP (2026-10-15, isolation review)

> **2026-11-09:** T3's browser tools stay denied (13 in `T3_BROWSER_TOOLS` at today's pin). A
> Bot's computer is now the launcher's own browser per Bot, behind the `computer` MCP server
> (`src/computer/`, docs/hld/computer-use.md), not T3's preview tools. The "Not available yet"
> Computer row below is gone.

- **What a Bot's tab shares** (citations relative to `vendor/t3code/apps/server/src/preview/`):
  - Every tab T3's server opens lives in one headless Chromium per server (Playwright, T3's own
    `chrome-headless-shell`, never the user's installed browser). A tab's storage is a CONTEXT:
    `contextFor(profileId, isolationKey)` (`ServerBrowserContexts.ts:140-165`). With an
    `isolationKey`, or the profile `incognito`, it is a fresh `browser.newContext()` in memory,
    gone when the context closes; any other profile is `chromium.launchPersistentContext` on
    `<T3 state>/server-browser/profiles/<profileId>` (`:167-180`, `ServerBrowser.ts:502`), whose
    cookies and storage persist on disk across restarts. `clearProfile` deletes that folder (`:214-231`).
  - An agent tab is isolated only when it has NO profile, or `incognito` (`ServerBrowser.ts:753-764`:
    `isolatedContext` when `automationOwner !== undefined && profileId === undefined`). `preview_open`
    takes the agent's `profileId`, else the default profile the last T3 client reported
    (`resolveOpenProfile`, `:1276-1300`, used at `:1735`): T3's web app reports its profiles whenever
    it is connected (`apps/web/src/browser/BrowserProfileReporter.tsx:29`, `preview.reportProfiles`),
    default `default` (`packages/contracts/src/browserProfile.ts`, built-ins `default` persistent and
    `incognito`). So after the user opens T3's web UI once, every Bot tab opens in `default`, and any
    Bot can name `default` (or a profile of the user's) itself.
  - The user's own tabs in T3's browser panel (server runtime) use the same contexts:
    `contextFor(snapshot.profileId ?? "default", undefined)` (`:760-764`). Whatever the user signed in
    to there (Gmail, the AWS console, a T3 web app on another port), a Bot tab in that profile is
    signed in too, and `preview_snapshot` (the page text) or `preview_evaluate` (any script) reads it.
    A desktop host renders tabs in the T3 desktop app instead, with the app's own session partitions
    (`connectDesktopPage`, `ServerBrowserContexts.ts:202-212`); OpenBots' headless server has none.
  - Navigation is http(s) only (`packages/shared/src/preview.ts:138-174` `normalizePreviewUrl`), with
    no host filter: loopback is a feature (`target: {kind: "environment-port"}` builds
    `http://localhost:<port>`, `ServerBrowser.ts:1375-1381`, and `PortScanner.ts` lists the listening
    loopback ports). A Bot tab reaches 127.0.0.1:4773 (OpenBots' T3), :4779 (the control API, bearer
    only), :3773/:3774 (the user's live T3s) and Executor's port.
- **Can we force isolation from our side? No.** No server setting forces agent tabs into an
  ephemeral context (`browserProfiles`/`browserDefaultProfileId` are client-local settings, and the
  server takes the reported default), the instance config has no browser key, and Claude's rules
  cannot match `profileId`, so "only incognito" cannot be written. bot-web could report its own
  profiles with `incognito` as the default, but T3's web app reports again when it connects, and the
  agent can still name a profile.
- **Decision: deny the browser for Bots in the MVP**, as PLAN.md's Computer row allows. All 20 browser
  tools (`T3_BROWSER_TOOLS`) are in `T3_DENIED_TOOLS`; `T3_ASK_TOOLS` is empty. `preview_evaluate` goes
  with them (the Computer view only labels its steps, bot-kit `chat/computer.ts`; nothing needs it).
  Defense in depth on T3's side: the launcher writes `enableAgentBrowserAccess: false` into its T3's
  settings.json at every start (`t3Settings.mjs`); T3 then mints each provider session's MCP credential
  without the `preview` capability (`orchestration-v2/ProviderSessionManager.ts:363-398`, `:491-496`;
  `mcp/McpSessionRegistry.ts:124-163`) and every preview and html tool refuses on its own
  (`mcp/McpInvocationContext.ts:109-121` `requireThreadMcpCapability`), whatever the provider's rules
  or a T3 client's approval say. The user's own browser panel is unaffected, and so are the other
  `t3-code` tool (`t3_environment_read`). `GET /v1/bots-provider` `agentBrowser:
  { allowed: false, t3Enabled, projectOverrides, warning }` (readiness shows the warning when T3's
  setting is on or a project turns it back on); bot-web's Computer row says "Not available yet"
  (`computerStatus` `botBrowser`, `data-state="not-yet"`). Loopback is closed with the tools; T3 has no
  origin filter to set. Checked: `test/t3Tools.test.mjs` (every pinned `preview_*`/`t3_preview_*` tool
  denied), `test/t3Settings.test.mjs` (the setting written in prod and dev), `verify:bots-offline` (c)
  (`preview_open` in `default`, `preview_evaluate` and `preview_status` never reach a stub T3, no card;
  control: with the old lists one card each lets them through). Not checked offline: T3's own
  refusal with the setting off (it needs a provider session); it is read in the code above.
- **To turn it on later** (upstream ask 8): T3 forces agent tabs into a per-thread ephemeral context
  (ignore an agent's `profileId` and the reported default, e.g. a server setting
  `agentBrowserProfile: "isolated"` or per-instance), and lets a server deny origins to agent tabs
  (loopback ports, at least its own and other T3 servers'). Then the tools can go back on ask, with
  `preview_evaluate` still denied unless a flow needs it.

#### 11f. One Bot cannot read another Bot's Claude data (2026-10-15, lifecycle review)
- **The gap:** every Bot shares the bots config dir. Claude 2.1.296 keeps each session there under
  `projects/<cwd, every non-alphanumeric as "-">/`: `<session>.jsonl` (the whole conversation, tool
  inputs and outputs), `<session>/subagents/*.jsonl`, `<session>/tool-results/*.txt` (large tool outputs
  written to a file, "Output too large … saved to …") and `memory/`; and beside it, for every session,
  `todos/`, `file-history/` (backups of edited files), `session-env/`, `shell-snapshots/`, `debug/`,
  `plans/`, `paste-cache/`, `sessions/`, `history.jsonl`, `.claude.json`. Only `.credentials.json` was
  Read-denied.
- **Measured offline** (real 2.1.296, stub API; Bot A's session reading Bot B's planted files):
  - With the shipped settings, `blockReadsOutsideWorkingDirectories` already refuses every Read outside
    the cwd and T3's attachments dir ("… is outside …; the permissions.blockReadsOutsideWorkingDirectories
    setting blocks reads outside the working directories"; T3 adds only those two,
    `ClaudeAdapterV2.ts:1061-1066`), and the sandbox hides the home, so B's transcript and tool output
    were not readable. But Claude binds `session-env/` and `shell-snapshots/` back into every sandboxed
    shell, so A could list and read every session's env files and shell snapshots (session ids
    included), and nothing of ours stood behind Claude's own setting: with it off, A read all of it.
  - A session reads its own tool outputs back with the Read tool, and that read is permission-checked:
    a `Read(<claude-bots>/projects/**)` deny returned "denied by your permission settings" for the
    session's own `tool-results/` file (option (b) rejected). With blockReads on, the own file is
    exempt (it read), another session's tool output was not.
  - Project settings (`<Bot folder>/.claude/settings.json`) merge their denies into the session: a
    Read deny there for B's project dir denied B's transcript and tool output while A's own tool output
    still read. A sandbox `denyRead` of the whole config dir leaves Bash working (commands run) and
    removes `session-env/`/`shell-snapshots/` from the shell too.
- **Fix (three layers, all rewritten by every ensure):**
  1. Read denies at user level for the shared per-session data (`CLAUDE_SHARED_DATA_DIRS`/`_FILES`).
     Every transcript was denied by glob too (`projects/*/*.jsonl`, `projects/*/*/subagents/**`) until
     the security review of fix/real-claude-r2-settings: Claude's Linux sandbox expands a Read() glob
     into one mount per transcript of every Bot (§11j, verify:bots-offline (q)). The other layers cover
     them (the sandbox's deny of the whole dir, blockReads, and 2. below); what goes is only a Bot's
     Read-tool view of its own transcripts. Memory, skills, agents, rules and settings in the dir are
     left alone (Claude skips memory files in a Read-denied dir), and so is `projects/` as a whole.
  2. Per Bot, in its root `.claude/settings.json` (`botFolderSettings.mjs`): `Read(<claude-bots>/projects/<dir>/**)`
     for every project dir but its own, both spellings of the config dir: each OTHER Bot folder's
     (resolved and as typed, `transcripts.mjs` `claudeProjectKey`, whether Claude made it yet or not)
     and every entry already under `projects/` (a deleted Bot's, T3's title generations, verify runs;
     at most 1000, the rest reported), so nobody's tool outputs or memory are readable by name
     (security review: with the globs alone and blockReads off, a leftover dir's `tool-results/` and
     `memory/` read through the Read tool, measured, INFO in (x)). The folder's root `.claude/` is write-denied
     to the Bot (Edit denies and the literal sandbox denyWrite, §11), and a deny cannot be lifted from
     another settings source. Other keys of that file stay; only rules on `<claude-bots>/projects/` are
     replaced; a link, a non-directory `.claude` or an unreadable file is left alone and reported.
     Every ensure (Bot folder create and delete, the listing finding a new folder) refreshes them.
  3. Sandbox `denyRead` of the whole config dir.
  4. Claude's auto-memory off for Bots (`CLAUDE_CODE_DISABLE_AUTO_MEMORY`, `MANAGED_ENV`): it is per
     project dir in the shared config dir, where a name used again could find a deleted Bot's; Bots
     keep their memory in their own folder.
  `verify:bots-offline` (x): with the generated settings and with blockReads off (our layers alone), A
  cannot read B's transcript, subagent transcript, tool output, a deleted Bot's leftover tool output or
  memory, todos or session env by Read, nor those and the shell snapshots from a sandboxed shell, and
  reads its own large tool output back; control: without them every file reads. Option (c), a config dir
  per Bot, was not needed: it would split logins, settings and the transcript audit per Bot.
- **A name used again** (lifecycle follow-ups, transcripts.mjs): deleting a Bot removes its project dir
  when every session there started in its folder (Claude's recorded `cwd`), memory/ included, and a
  create on a name whose dir still holds something no session vouches for (memory/ alone, a session of
  another folder) is refused with 409 `transcripts_kept`; the create removes what is provably the old
  Bot's first. (x) checks both: the new Bot's session sees none of the old dir (it is gone after the
  create), and the unvouched name is refused. A folder made outside the create (through T3, renamed)
  gets no cleanup. It does not load a leftover `memory/` (checked with auto-memory off; 2.1.296 did not
  load it with auto-memory on either, INFO), but a leftover dir under its own name is its own project
  dir to Claude and to these denies, so that one Bot could Read the old tool outputs there. Only the
  create path removes or refuses them; a Bot is normally made through it (bot-web's create, import and
  duplicate all are).
- **Residual:** a running session keeps the project settings it started with (a dir created later is
  covered by the globs, blockReads and the sandbox until that session restarts); the dir name is
  Claude's own encoding of the cwd (`claudeProjectKey`), which a Claude update could change ((x) would
  then fail).

#### 11g. T3's built-in `codex` and `claudeAgent` never run in OpenBots' T3 (2026-10-15)
- **The bug:** OpenBots' T3 runs with the user's real `HOME`. T3 runs a default instance of every
  built-in driver whose slot settings do not name (`apps/server/src/provider/ProviderInstanceRegistryHydration.ts:67-103`),
  and `codex` and `claudeAgent` start enabled (`packages/contracts/src/settings.ts:1368-1386`). They have
  no config dir of their own, so T3's status probe, skill scan and usage reader ran `codex` and
  `claude` on `~/.codex` and `~/.claude`: in prod by default, in dev with `--with-claude` (the launcher
  turned `claudeAgent` on), and in any private T3 started that way. `scripts/qa/t3-builtins-e2e.ts` step 7
  shows what a wrapper `claude` writes on one probe with no home of its own: `~/.claude.json`,
  `~/.claude/settings.json`, its `~/.claude/rules/*.md`, `backups/`, its own state dir, `.setup-state`,
  `sessions/`. The user's rule: OpenBots never modifies the agent config homes (`~/.claude`,
  `~/.codex`, `~/.mcp.json`).
- **Fix** (`src/t3Settings.mjs` `launcherT3Settings`, every start, dev and prod): both written
  `{ driver, enabled: false, config: { homePath: <t3Home>/builtin-homes/<id> } }` (the whole entry: no
  `shadowHomePath`, which Codex materializes even for a disabled instance, `CodexDriver.ts:168`,
  `CodexHomeLayout.ts:320-325`; no managed setup), and a project override that turns one on
  (`projectSettingsOverrides[p].providerInstances.<id>.enabled: true`, which makes T3 build and probe it
  even while the machine has it off, `ProviderInstanceRegistryHydration.ts:79-100`) is set to false.
  `homePath` is `CLAUDE_CONFIG_DIR` / `CODEX_HOME` (`settings.ts:628`, `:687`;
  `provider/Drivers/ClaudeHome.ts:18-54`, `Drivers/CodexHomeLayout.ts:36-65`). The empty homes are
  created 0700 and read-denied to Bots (`controlPaths` `builtInHomesDir` in `secretDirs`). A prod
  `settings.json` that is not JSON stops `start` (T3 would fall back to its defaults, i.e. both on:
  `apps/server/src/serverSettings.ts:738-748`). Bots run only on `claude-bots` (its own
  `CLAUDE_CONFIG_DIR`), `codex-bots`, and `fake` in dev.
- **What a disabled instance still does** (why the empty homes too): T3 still builds it
  (`ProviderInstanceRegistry.ts:244-251`, `driver.create` with `enabled: false`), but skips its status
  check (`ClaudeProvider.ts:516-529`, `CodexProvider.ts:684`), its per-folder skills
  (`ClaudeProvider.ts:477`, `CodexDriver.ts:281-283`) and binary enrichment
  (`packages/provider-core/src/server/managedProvider.ts:109-113`); the onboarding session scanner skips
  it (`project/AgentSessionScanner.ts:1093-1114`). T3's usage reader reads every instance's home,
  disabled or unconfigured ("Disabled accounts still have history", `usage/UsageService.ts:337-369`,
  `provider/Drivers/claudeUsage.ts:107-121`): with `homePath` it reads the empty home, not
  `~/.claude/projects`. Reads OpenBots cannot move: telemetry identity reads `~/.codex/auth.json` and
  `~/.claude.json` at every T3 start whatever the instances (`telemetry/Identify.ts:172-221`,
  `AnalyticsService.ts:127`; read only, telemetry off or not; only another `HOME` for T3 would avoid
  it, and Bot sessions rely on the real one: AWS profiles, a wrapper's install, git config).
- **claude-bots without them:** a claudeAgent-driver instance of its own; nothing in T3 needs the
  default `claudeAgent` (the model catalog is per driver, `refresh(driver)` targets the default id only
  for a driver-wide refresh). Checked on a private T3: ready and authenticated (inherited Bedrock), a
  thread starts on it, with both built-ins off (`t3-builtins-e2e.ts` step 2).
- **Readiness:** `GET /v1/bots-provider` `builtInInstances` (`builtInInstancesStatus`: per instance
  `enabled` (no entry counts as on), `configured`, `isolated`; `projectOverrides`; `warning`). bot-kit
  `settingsWarnings` shows it (error when one runs on the user's home or a project turns one on;
  warning when it runs on its empty home; info when an off one still points at the user's home), and
  the provider checks read T3's own provider list: the built-in `claudeAgent`/`codex` (id = driver) is
  "off" when off and an error with the restart command when on (that also catches a settings.json T3
  could not decode). A user's own claudeAgent/codex instance keeps the login checks.
- **Proof:** `node scripts/qa/t3-builtins-e2e.ts` (44 checks with `--real-cli`, no model call; by default stand-ins, no real
  CLI): a private T3 whose `HOME` is a scratch dir with a canary `~/.claude`, `~/.claude.json`,
  `~/.codex`, `~/.mcp.json` (`scripts/lib/homeCanary.mjs`); nothing under them is created,
  changed or removed across starts, restarts with and without `--with-claude`, claude-bots' probe, a
  fake turn and a built-in re-enabled from T3's side (which probes only its empty home and is flagged),
  and every `claude`/`codex` process had its own config dir; the control (step 7) shows the canary
  catching the old behaviour. Every QA script that starts a private T3 does it through the launcher
  (`chat-claude-fixes-e2e`, `lifecycle-cleanup-e2e`, `missed-run-e2e`, `persona-refresh-e2e`,
  `usage-backfill-e2e`, `test/cli.test.mjs`'s race), so they all get this.

#### 11h. OpenBots' T3 runs with a dedicated `HOME` (2026-10-15, review defence in depth)
- **Why:** with the built-ins off (§11g), every claude-bots session and probe still ran with the
  user's real `HOME`, and a vendor `claude` wrapper writes under it on every launch (the one on
  the first host: its state dir with OTel logs and telemetry batches of every session), Claude's
  `~/.cache/claude-cli-nodejs/<project key>/` (MCP logs; the real home had one per Bot folder),
  `~/.claude/bridge-spawn/` (native Claude, `$HOME/.claude` whatever `CLAUDE_CONFIG_DIR` says), its
  first-run IDE setup (editor settings under `$HOME`; such switches go in `$OPEN_BOTS_PROVIDER_ENV`,
  §11l) and its own install checks. T3 itself reads
  `~/.codex/auth.json` and `~/.claude.json` at every start (telemetry identity, §11g) and runs the
  PATH's `codex --version` / `codex app-server --help` for its install state
  (`apps/server/src/provider/CodexInstallation.ts:355-358`, the codex instance off or not), and a
  Codex wrapper may log under `~/.cache`.
- **What:** `resolveLayout` gives every layout `serverHome = <root>/home` (dev `~/opne-bots-dev/home`,
  prod `~/.openbots/home`; an isolation candidate like the T3 home), `ensureServerHome` makes it 0700,
  and `resolveT3`'s env carries `HOME=<serverHome>`, so the T3 server (`extraEnv`) and every T3 CLI
  call (pairing, tokens, the limits and notifier workers, smoke:fake) run with it, and every process
  T3 starts inherits it. The launcher, supervisor and control API keep the user's `HOME` (the
  host-context scan reads the user's `~/.claude` by design, §11b). On by default, macOS too
  (2026-11-08): Claude keeps an OAuth login in the login keychain, which `security` finds only through
  `$HOME/Library/Keychains` (T3's own note, `provider/Drivers/ClaudeHome.ts:44-51`), so the dedicated
  home there holds one link, `Library/Keychains` to the user's (`ensureServerHome`; measured: a moved
  `$HOME` alone gives "A default keychain could not be found", with the link `security
  find-generic-password` reads and `add-generic-password -U` writes the login keychain), and the bots
  settings re-allow the Bot roots inside the denied home (Seatbelt lets the home deny win over the
  session's working dir, unlike bubblewrap; each folder's own file denies it the other Bots' folders by
  name, docs/dev/sandbox.md "Other Bots' folders on a Mac"). `OPEN_BOTS_DEDICATED_HOME=0` turns it off.
  `GET /v1/bots-provider` `serverHome: { path, dedicated }`; readiness adds an info line when T3 uses
  the user's own `HOME`.
- **What it needs, by env only** (sandbox.mjs `homePointers`, part of the managed instance
  environment, `MANAGED_BOTS_ENVIRONMENT`, refreshed by the launcher at every start and by bot-web's
  Set up): `AWS_CONFIG_FILE`, `AWS_SHARED_CREDENTIALS_FILE`, and each `NAME=path` in
  `$OPEN_BOTS_HOME_POINTERS` (§11l; e.g. the variable a wrapper finds its install and its
  `awsCredentialExport` helper through), existing targets only; the server's own values win.
  Nothing is copied or linked into the dedicated home. Bedrock: a wrapper-seeded
  `awsCredentialExport` in the bots settings vends credentials for the same identity with the
  dedicated `HOME` as with the real one (checked with STS GetCallerIdentity). A wrapper whose
  credential helper hard-wires a path under `$HOME` would fail login here; readiness flags a failed
  login. A plain user's login is the owner's own (`CLAUDE_SECURESTORAGE_CONFIG_DIR` from
  sandbox.mjs `ownerLoginStore`, §11 "Login is T3's call"). On Linux that is the user's
  `~/.claude`, spelled out so the dedicated `HOME` does not move it. On macOS it is the login
  keychain, through the `Library/Keychains` link above. Git identity: none, Bots do not commit.
- **Bot shells:** `~` was the dedicated home (hidden, so no `$HOME` at all: each Bot shell has its own
  since §11j, and node's install folder is re-allowed there). `blockReadsOutsideWorkingDirectories` hides `$HOME` from
  a sandboxed shell (a tmpfs, the Bot folder bound back), so it now hid the dedicated home and left
  the user's readable outside the named secrets: a plain file in the user's home read from a Bot
  shell (verify:bots-offline (r-home) control). With the dedicated `HOME` the bots settings therefore
  sandbox-deny the user's whole home (both spellings; never as a `Read()` rule, which has no exception
  for the Bot folder): Claude still binds the Bot folder back (it reads and writes). The read-deny
  lists (`HOST_SECRET_DIRS`/`_FILES`) apply under both homes, every spelling, and now also cover
  Claude's `.cache/claude-cli-nodejs` (other Bots' MCP logs) and the `$OPEN_BOTS_SECRET_DIRS` entries
  (e.g. a wrapper's telemetry with prompts). Claude's sandbox leaves no placeholder at an absent
  denied path (Codex's bubblewrap leaves empty 0444 files there; checked: verify:bots-offline (z),
  nothing of 108 absent denied paths appeared after every sandboxed shell), so every path stays denied
  whether it exists or not.
- **Proof:** `node scripts/qa/t3-dedicated-home-e2e.ts` (26 checks, no model call): private T3s with
  the REAL `HOME` in dev (`--with-claude`, a wrapper `claude`), prod, and as a plain user
  (prod, Claude's own native binary first on PATH, no Bedrock, a placeholder OAuth login in the bots
  dir, every outbound connection of the instance to a closed local proxy). T3's `HOME` is the
  dedicated one (`/proc/<pid>/environ`), claude-bots is ready and authenticated, the credential
  helper works as above, every T3/claude/codex/wrapper process ran with a dedicated `HOME` (34) and
  every claude with its own `CLAUDE_CONFIG_DIR` (21), none held a file of the real home's sensitive
  paths open (sampled every 200 ms), nothing appeared at an absent denied path of the real home, and
  `~/.claude`, `~/.claude.json`, `~/.codex`, `~/.mcp.json`, the wrapper's state dir,
  `~/.cache/claude-cli-nodejs` (and their entries) are compared by size and mtime: nothing named for
  the run changed; what changed meanwhile is held by the machine's other sessions (the run names the
  holders). `t3-builtins-e2e` step 7 shows a built-in with no home writing into the dedicated home's
  `~/.claude`, and into the canary only with `OPEN_BOTS_DEDICATED_HOME=0`. verify:bots-offline runs
  every session with the dedicated `HOME` and checks (f), (r), (r-home) and (z) under it.

#### 11i. Codex Bots instance (2026-10-15, docs/hld/codex-bots.md, Fable round 1)

- Instance `codex-bots`, driver `codex`, `config.homePath = <state>/codex-bots` (T3 turns it
  into `CODEX_HOME`; an empty `homePath` or any `shadowHomePath` would mean `~/.codex`, so neither
  is allowed), no `binaryPath`, `launchArgs` exactly `CODEX_LAUNCH_ARGS` (`--strict-config`,
  `otel.log_user_prompt=false`, `otel.exporter`/`metrics_exporter`/`trace_exporter` `"none"`,
  `approvals_reviewer="user"`; T3 splits it like a shell, and a test checks T3's tokenizer gives
  the launcher's argv), and the managed env (`PATH` built like
  claude-bots', plus `$OPEN_BOTS_PROVIDER_ENV`, §11l, and with the dedicated `$HOME` the home
  pointers: every name of the launcher's `providerEnvironment` is managed, by Set up (the adapter's
  `managedEnvironmentNames`) as by a launcher start, so both write the same entry; a list with an
  invalid, home or loader name is refused whole, since our launcher never sends one. An extra name
  the operator later drops from `$OPEN_BOTS_PROVIDER_ENV`/`$OPEN_BOTS_HOME_POINTERS` stays on the
  instance as the user's own and is never flagged; only the fixed names are always reconciled). The adapter's
  `ensureCodexProviderInstance` replaces any other entry whole (`codexBotsInstanceProblem`);
  readiness shows any drift as a Codex run blocker.
- Order (Fable item 7): the launcher writes `config.toml` first (`POST /v1/codex-bots/ensure`), then
  T3 gets the instance, then T3 probes it. A vendor Codex wrapper (the one on the first host) seeds `auto_review`, an MCP server of its own
  and `log_user_prompt = true` into a virgin home and re-forces some keys on every start; the launch
  args beat those, its own switches (e.g. one that skips its MCP setup) go in
  `$OPEN_BOTS_PROVIDER_ENV`, and every ensure re-renders after a wrapper trial (with
  `$OPEN_BOTS_CODEX_NATIVE` set, §11l). That wrapper also rewrites the OTel exporters on every start
  to the user's own collector, which it finds through a state dir under `~/.codex` whatever
  `CODEX_HOME` is; that collector writes there. So the launch args turn all three exporters off: a Bot's tool
  calls never land in the user's Codex home (verify s2). Where no collector runs yet, the wrapper
  starts one per `CODEX_HOME` that outlives T3 (the verify reaps its own).
- T3's built-in `codex` and `claudeAgent` stay off in every OpenBots T3 (§11g), so nothing of a
  Codex Bot's runs on the user's `~/.codex`; codex-bots is the only Codex instance there.
- `config.toml` (`apps/openbots/src/control/codexBotsConfig.mjs`, renderer `codexToml.mjs`):
  `default_permissions = "openbots"` (extends `:workspace`; under T3's per-turn `readOnly` policy
  only the filesystem `deny` entries carry over); the host secrets, `~/.codex`, Executor's data dir
  and key file, T3's secrets and the managed roots denied, each in its **resolved** spelling (a
  symlinked spelling stops bwrap), **only paths that exist** (Codex's bwrap creates a missing deny
  target as an empty 0444 file on the host, the user's home included; leftovers are reported with
  their `rm`) and nested entries dropped; `features.*` off (apps, plugins, `exec_permission_approvals`,
  `request_permissions_tool`, guardian, goals, multi-agent, …); `skills.include_instructions` and
  bundled skills off, each host skill disabled by path; `project_root_markers = []`; `[history]
  persistence = "none"` (rollouts are still written, which the gate needs: t1);
  `shell_environment_policy` filters plus `set.ZDOTDIR` to an empty `0555` dir; `[mcp_servers.t3-code]`
  with a placeholder URL, deny-by-default with lists of its own (`codexBotsConfig.mjs`:
  `enabled_tools` = `T3_CODEX_ENABLED_TOOLS`, empty: `t3_environment_read` can name a linked machine;
  `disabled_tools` = every tool claude-bots classifies, the T3 guard's included, since Codex
  has no hooks); trust entries for the Bot folders only. Required keys are rewritten on every ensure;
  dotted top-level keys and unknown MCP servers are dropped and reported. Codex refuses its helper
  aliases in a `CODEX_HOME` under `/tmp`, so never put one there.
- The folder: an empty `0400` `AGENTS.md` in `CODEX_HOME`, no `AGENTS.override.md`, `rules/`
  quarantined, no `hooks.json`. A Bot folder holding `.codex/`, `.agents/`, `AGENTS.override.md` or
  `.git` is a per-Bot run blocker (`codexConfigInFolder`, and an lstat before every send:
  `GET /v1/codex-bots/folder/:botId`).
- The gate (`codexRollout.mjs`, adapter `checkCodexApproval`): the launcher tails the newest
  rollouts for the request's call id and returns a verdict; the adapter refuses everything but
  `sandboxed` commands and `allowed` file changes (escalations, writeStdin, unknown and protected
  paths are Deny only), a repeated `nativeId`, a second answer, and non-Supervised runtime modes on
  Bot threads. "Allow this session" on commands is allowed because the session cache keeps the
  escalation bit (verify e2). An approved escalation keeps the read denies and has no network but
  can write anywhere: hence Deny only, and the planted-folder scan.
- The lookup is bound to the asking session: `POST /v1/codex-bots/approval-check {callId, kind,
  folder}` answers only for a call whose rollout `cwd` is that Bot folder (the adapter sends the
  thread's project folder, `t3.thread.folderAtom`). The launcher re-ensures the config every 12
  minutes. T3's own web UI can still answer an approval past the gate (only the user, with their
  pairing): `CODEX_T3_WARNING` and the readiness note `codex-t3-approvals` say so.
- Not in the MVP: connectors for Codex Bots (409), a Codex-side refusal of escalations (upstream U2/U3).
  `npm run verify:codex-bots-offline` proves the rest with no model; rerun it after a Codex update.

#### 11j. Each Bot shell has a temp dir and a `$HOME` of its own, and node (2026-10-16, real-Claude QA round 2)
- **Why (RC2-06, High):** Claude Code 2.1.296 keeps every session's temp files (task outputs of
  background and over-long commands, subagents) in `<tmp>/claude-<uid>/<cwd key>/<session>/tasks/`,
  `<tmp>` = `$CLAUDE_CODE_TMPDIR`, else `os.tmpdir()` (binary `ym`, `Tf`), and always lets a sandboxed
  shell write `<os.tmpdir()>/claude-<uid>` whole (its sandbox write list is `[Tf(), mCe()]`), with the
  shell's `$TMPDIR` inside. Bot sessions had no `TMPDIR` of their own, so they shared
  `/tmp/claude-<uid>` with each other and with the user's own Claude sessions: QA read a deleted Bot's
  task output from a Bot shell and counted 533 task outputs of the user's sessions. A settings `env`
  comes too late for Claude's own temp dir (measured: a project `env.CLAUDE_CODE_TMPDIR` is ignored).
  **(RC2-08, Medium):** with the dedicated `HOME` (§11h) the sandbox hides the user's whole home, and
  with it node where mise or nvm put it (no `node`, `npm`, `npx`), and `$HOME` itself was the hidden
  dedicated home (a tmpfs: `git config --global` "worked" and was gone after the command).
- **The temp root:** the claude-bots instance environment sets `TMPDIR` and `CLAUDE_CODE_TMPDIR` =
  `<state>/bot-tmp` (`paths.mjs` `botTmpDir`, 0700 at every start; both managed names,
  `MANAGED_BOTS_ENVIRONMENT`, refreshed by the launcher at every start and by Set up). Every Bot
  session's Claude temp dir is then `<state>/bot-tmp/claude-<uid>/<key>/`, and its `cc-socks/`, the
  sandbox's mux sockets and node's compile cache land under `<state>/bot-tmp` too; nothing of a Bot's
  goes to the user's `/tmp` any more. **Always the resolved path** (`canonicalPath`; codex-bots' TMPDIR
  too): Claude names each sandboxed command's cwd file `<CLAUDE_CODE_TMPDIR>/claude-<uid>/cwd-<id>` as
  given (`tc()`, never resolved) and writes it from inside the sandbox (`pwd -P >| …` at the end of
  the command), while the sandbox lets it write only the resolved `claude-<uid>` (`Tf()`). Through
  the typed spelling of a symlinked home (`/home/u` -> `/local/home/u`) that file could not be made,
  so every Bash command of a Claude Bot ended "Exit code 1 … zsh:5: no such file or directory:
  …/cwd-<id>" after it had run (fresh-install QA NEW-1; the first version sent `<state>` as typed).
  verify:bots-offline (a): a plain `true` and `echo hi > f.txt` exit 0 with the temp root under the
  real user's home, the dedicated `$HOME` and the server's shell; control (where `$HOME` is a
  symlink): the typed spelling fails both. The per-Bot temp denies name only real directories there:
  never Claude's `cwd-<id>` files, never a link (a deny through it lands on its target, which could be
  a Bot's own dir).
- **macOS: 44 bytes** (`paths.mjs` `CLAUDE_UID_TMP_MAX_BYTES`, `botTmpRoot`). Claude Code uses
  `<CLAUDE_CODE_TMPDIR>/claude-<uid>` for a sandboxed command's temp only while it is 44 bytes or
  less (read in 2.1.335's bundle: `Buffer.byteLength(dir) <= 44`, else `os.tmpdir()/claude-<uid>`),
  and Seatbelt does not let the command write there: every Bash command then ends "operation not
  permitted: /tmp/claude-<uid>/cwd-<id>" after it ran. So when `<state>/bot-tmp` is too long, the
  temp root is `/private/tmp/o<id>`, `<id>` 10 hex of sha256 of the uid and the state root: one per
  user and state root, 32 bytes plus the uid's digits with `claude-<uid>`, 42 for a 32-bit uid's
  10. The first version, `o<uid>-<6 hex>`, was 29 bytes plus twice the uid's digits, too long from
  8 digits (a Mac bound to a directory service); the sweep still removes those. In the shared
  `/private/tmp` another user may make the name first: `ensureBotTmp` refuses a folder it does not
  own, makes it 0700 and writes a marker naming the state root; the sweep removes only this user's
  marked ones whose state root is gone. `botTmpTooLong` is the backstop at setup and in `status`.
- **The user's temp dirs** (`managedRules` via `hostClaudeTempRules`, `config.mjs` `hostClaudeTemps`):
  `claude-<uid>` under `/tmp`, `/private/tmp` and the launcher's `$TMPDIR` are sandbox denyRead and
  denyWrite (literal paths: the Linux sandbox skips globs) and `Read/Edit/Write(/<dir>/**)` denies;
  never one that is, holds or lies inside `<state>/bot-tmp`. Never a `claude-*` glob: Claude hands a
  `Read()` deny glob to its Linux sandbox, which expands it with ripgrep into one mount per matching
  file, following links (measured: `Read(//tmp/claude-*/**)` became ~500 mounts per command, through
  the user's task-output links into their `~/.claude`; past 9000 bwrap arguments every Bot command
  fails with "Sandbox profile has N bwrap arguments": a session on the old temp got 17382 and its
  planting command never ran, verify:bots-offline (s-control)). Other uids' `claude-<uid>` dirs are
  0700 and theirs. The per-Bot temp denies below are literal paths too. Measured: with the old
  environment these denies alone also hid the user's
  dir (Claude hands `Read()` denies to the sandbox as well, and they win over its write path), but every
  Bot still shared that dir and its `$TMPDIR` with the others; the temp root is what makes them the
  Bots' own.
- **Per Bot** (`botFolderSettings.mjs`, each Bot folder's root `.claude/settings.json`, rewritten at
  every ensure, like the §11f denies): sandbox `denyRead` and `denyWrite` (resolved spelling: the sandbox mounts there) and
  `Read/Edit/Write` denies (both spellings) of every other
  entry of `<state>/bot-tmp/claude-<uid>/` that exists (the other Bots' key dirs first, made by the same
  ensure before any settings are written, so a new Bot is denied to the others at once; then
  a deleted Bot's, Claude's shared `bash-edit-diff/`, which the ensure makes 0700 so it is denied before
  Claude first uses it (`CLAUDE_SHARED_TEMP_DIRS`; Claude accepts a plain 0700 dir of its uid) and which Claude itself uses from outside the
  sandbox; bash edits still work). A tmpfs binds over a dir inside a write path (measured), so another
  Bot's task outputs neither read nor list. And `env.CLAUDE_ENV_FILE` =
  `<state>/control/bot-shell/<slug>.env` (Claude reads it itself and prepends it to every Bash command;
  a project `env` does reach it, measured), which exports `HOME=<key dir>/home` and `TMPDIR=<key
  dir>/tmp` (0700, made by the ensure, never through a link: a planted link is refused and reported,
  and the folder then gets no env file) and unsets `XDG_{CONFIG,CACHE,DATA,STATE}_HOME`; on macOS it
  also exports `xcrun_db=<key dir>/tmp/xcrun_db`, so Apple's git and python3 stand-ins keep their
  lookup cache in the Bot's own temp dir instead of failing to write the per-user one ("couldn't
  create cache file" before every command's output; Apple's libxcrun reads the variable, not in
  `man xcrun`: without it the warning is back, nothing else); it sits in the key dir every other
  Bot's sandbox denies, so no Bot picks which binary another's `git` runs. On a Mac with Xcode
  selected, a shell's first lookup prints one `xcodebuild … DVTFilePathFSEvents` line (Seatbelt
  refuses FSEvents) and the rest are quiet. Claude's own git, outside the sandbox,
  never reads this file, so its lookups stay in Apple's own cache, which no Bot writes. A Bot shell's
  `~` is its own: writable, persistent, nothing in it but what the Bot writes (`.gitconfig`, `.cache`,
  `.npm`); the env file sits in the control dir (read- and write-denied to Bots); a gone Bot's is
  removed at the next ensure.
- **Node:** the bots settings re-allow node's install prefix read-only (`sandbox.filesystem.allowRead`,
  sandbox.mjs `botsPathReadAllowed`: `…/node/<v>` above the node bin dir on the Bots' PATH, already
  write-denied; an allowRead binds inside a denied home, measured), never one that is `/`, a home, a
  folder above the Bot folders, a wrapper's install root (claude's own install, which runs outside the
  sandbox) or one holding or inside a denied path (e.g. `~/.local`, which holds the keyrings): that
  prefix is skipped and the ensure says so. `npm`, `npx` (links into `lib/`) and git (`/usr/bin`) run.
- **Delete:** `transcripts.mjs` removes the Bot's `<state>/bot-tmp/claude-<uid>/<key>/` whole with its
  conversation (a link or file planted at the name is unlinked, never followed), the control API its
  env file; a create on the name clears leftovers first. The user's `/tmp/claude-<uid>/<key>/` from
  before this fix is outside the state root and stays; it is denied to every Bot.
- **Codex Bots** (§11i): Codex's sandbox reads the whole filesystem but the profile's denies
  (`--ro-bind / /`), so the user's `/tmp/claude-<uid>` was readable to a Codex Bot too. The
  `openbots` profile (`codexReadDenies`) now also denies the user's `claude-<uid>` dirs (the same
  `hostClaudeTemps`) and `<state>/bot-tmp` (the claude-bots' task outputs and shell homes), each only
  when it exists: Codex's bwrap creates a missing deny target as an empty 0444 file on the host (one
  made later is denied from the next ensure). The instance's managed environment adds
  `TMPDIR=<state>/codex-bots-tmp` (0700; `CODEX_MANAGED_ENV_NAMES` = the adapter's
  `MANAGED_CODEX_ENVIRONMENT`), so Codex's own temp files, an approved command's (which runs outside
  the sandbox) and the `$TMPDIR` a workspace-write sandbox would open are the Codex Bots' own, never
  `/tmp`; claude-bots read-deny that dir. A Supervised turn's sandbox is read-only, so a Codex Bot shell
  writes no temp dir at all; the Codex Bots share theirs (Codex has no per-folder environment).
  `verify:codex-bots-offline` k1 (the command's `$TMPDIR`; both task outputs `Permission denied`, not
  listed) and k1-control (without the two entries both read).
- **Scale (security review of this branch):** Claude 2.1.296's Linux sandbox turns each sandbox
  denyRead or allowRead glob, and each `Read()` deny glob (handed to it as a denyRead glob), into one
  bwrap mount per match ("Expanded denyRead glob …: N matches -> N mounts"), each literal denyRead
  inside a write path into a tmpfs, and past 9000 bwrap arguments every command fails. Matches inside
  a region already hidden (the bots dir, and with the dedicated `$HOME` the user's home holding the
  state root) are dropped after the walk, and a denyWrite bind under a denyRead tmpfs is dropped
  ("Skipping denyWrite bind already hidden"). So:
  - the transcript globs `Read(/<claude-bots>/projects/*/*.jsonl)` and `…/*/*/subagents/**` (§11f)
    are gone: a ripgrep walk of every transcript of every Bot per command, and with the whole-dir
    denies off 30687 arguments for 5,000 transcripts (measured; (q-control));
  - the per-Bot temp denies are capped at `MAX_DENIED_TEMP_DIRS` = 500 (about two arguments each:
    5,000 uncapped made 11228, (q-control-cap)). They name only entries that exist, one per Bot (its
    resolved key; listing every spelling of every sibling, as the first version did, spent two slots
    per Bot on paths that mount nothing and cut the cap to about 250 Bots), siblings before leftovers.
    Past the cap there is no backstop for the rest ((k-control-deny) shows a shell reads them), so the
    ensure records `tempIsolation: { cap, notDenied }` (GET /v1/bots-provider) and readiness shows an
    error, "Some Bots' temp dirs aren't isolated" (`botFolderSettings.test.mjs`: 600 Bots);
  - verify:bots-offline (q): 5,200 transcripts in 200 project dirs and 520 temp entries, and a Bot
    folder's command runs.
  **Glob audit** (every glob the launcher writes; `botFolderSettings.test.mjs` "no deny the Linux
  sandbox expands" checks none of the first kind comes back): no `Read()` glob and no sandbox
  denyRead/allowRead glob, user-level or per Bot (a trailing `/**` on a literal dir is not one: it is
  handed over as the dir). What stays: `Edit`/`Write` globs on persona files and protected dirs
  (`**/AGENTS.md`, `/<base>/**/.claude/**`, …), matched by Claude's own permission check and, as
  denyWrite globs, skipped by the Linux sandbox ("Skipping glob pattern on Linux/WSL"); the sandbox's
  own denyWrite globs (`<base>/**/AGENTS.md`, …; skipped on Linux, bound on macOS by Seatbelt's regex,
  no expansion). Both are bounded: no per-file expansion anywhere, and the literal denyWrite paths
  for each Bot folder's root files bind only inside the session's write paths (its own folder).
- **Hardening:** the per-Bot temp denies are sandbox denyWrite too (no write into another Bot's shell
  home or task outputs; the bind is dropped under the denyRead tmpfs, which already keeps a write off
  the disk: (k-write), control (k-control-deny) plants a file there); on macOS the user's
  `getconf DARWIN_USER_TEMP_DIR` (`/var/folders/…/T/`, a session's `os.tmpdir()` without `$TMPDIR`)
  is one more `claude-<uid>` root (`config.mjs` `darwinUserTempDir`).
- **Residual:** the names of other Bots' key dirs list in `claude-<uid>/` (their contents do not). A
  Bot session that started before another Bot was made sees that Bot's new temp dir until its project
  settings reload (Claude subscribes its sandbox to settings changes; not measured); the create clears
  the name first, so nothing planted beforehand survives.
- **Proof:** `verify:bots-offline` (k) (own `$HOME` and `$TMPDIR`, writable, node/npm/npx/git with the
  user's home hidden, a bash edit), (k-isolation) (another Bot's and the user's task output: not read
  or listed, by shell or Read), (k-control-env) (the environment and settings as before: the user's
  task output reads, no node, `$HOME` the hidden dedicated home), (k-control-deny) (without the temp
  denies both read), (k-delete). Unit tests: `botFolderSettings`, `transcripts`, `sandbox`.
- **Shell startup files are pinned (Fable review of the saved-rules design, fix/bot-shell-rc).** That
  writable shell home means a Bot can write `~/.zshenv`, and zsh sources
  `${ZDOTDIR:-$HOME}/.zshenv` for every shell, `-c` included (bash: `$BASH_ENV`; sh: `$ENV`).
  - **Measured on 2.1.296**, offline, with the server's zsh: Claude's own shell for a command starts
    with the dedicated `$HOME`, which the sandbox hides, so the next command sourced nothing the Bot
    planted. But a zsh the command started (`zsh -c`, a `#!/bin/zsh` script) ran the planted
    `.zshenv`. `export` doesn't carry over to the next command; only the cwd does.
  - **Fix:** the bots settings' `env` sets `ZDOTDIR` to an empty, 0555, launcher-owned dir
    (`paths.botsZdotdir`, `<state>/claude-bots-zdotdir`). Every ensure empties it (and reports
    what it removed), and the sandbox and the rules write-deny it. `BASH_ENV` and `ENV` are
    `/dev/null` (`shellStartupEnv`). codex-bots already pins `ZDOTDIR`.
  - **Proof:** `verify:bots-offline` (rc): no marker fires from the next command or from a nested
    zsh, bash or sh. (rc-control): without the three entries the nested zsh runs the planted
    `.zshenv`.
- **Unsandboxed commands.** On a host where the sandbox is required (the default), an approved call
  with `dangerouslyDisableSandbox: true` still runs in the sandbox (`allowUnsandboxedCommands:
  false`, (rc-unsandboxed)). The one way an approved command runs unsandboxed is the super user's
  `sandbox: "optional"` opt-out on a host where the sandbox can't start (no bubblewrap). There,
  commands run as the user: measured offline, such a command read the dedicated home and wrote
  outside the Bot folder.

#### 11k. "Allow edits this session" lasts the Claude session (2026-10-16, real-Claude QA RC3-08)
- **Measured (Claude Code 2.1.352, server 0.1.15):** for a file edit Claude offers one session
  suggestion, `setMode acceptEdits`. T3 forwards it as is, and puts a live process back in the
  chat's mode only from plan mode (`ClaudeAdapterV2.ts` `existing.permissionMode === "plan"`), so
  Claude stays in acceptEdits until its process ends: later edits in the folder were saved with no
  card, and so were `mkdir`, `touch`, `cp` and `rm` there, after Revoke, a reload and in every tab.
  (An older T3 reset the mode before every prompt, and this section said it still did: Revoke did
  nothing from then on.) A `mkdir` or `touch` card suggests the same, and so
  does an edit outside the folder, each with the folder it writes in: later files there went through.
  A call Claude suggests nothing for (`$(…)`, a loop, a heredoc, `cd x && …`, `find -delete`, a
  sensitive file while in acceptEdits) becomes a rule for the whole tool: `Bash` let later commands
  run with no card as long as they stayed in the folder and off new hosts (a write outside failed in
  the sandbox, a new host and the reads outside that were tried asked), and `Write` let files outside
  the folder be saved, another Bot's folder included.
- **So a Claude Bot's `acceptForSession` is never sent, for any card** (`policy.ts`
  `CLAUDE_SESSION_WIDE`): the button is offered on an edit only, and that one the launcher keeps.
  A page still open from before the update sends it straight to the server, which nothing of ours
  stands in front of. The launcher finds such an answer in the server's record of the chat
  (`control/sessionAllows.mjs`, `sessionRestart.ts` `sessionAllowsPlan`) and ends that Claude
  session once the chat is quiet; the next message goes on with the same conversation and asks. Until
  then, the rest of that turn and what is queued or still runs behind it goes on without asking.
- **Fix, on our side (orchestrator decision):** the launcher keeps a grant per thread and per Claude
  provider session (`apps/openbots/src/control/handAllows.mjs`; its rules, `packages/t3-adapter/src/editGrant.ts`), in memory
  only. It starts when the user picks "Allow edits this session" on a `claude-bots` file-change card
  that is live, asked by the thread's current provider session (`responseCapability.providerSessionId`)
  and linked by native id to a file-change call naming its files, and only when the launcher allows
  those files. While it holds, the launcher answers that session's later file-change cards
  with Allow once (`accept`), each once, never with `acceptForSession` (above; security review of
  4168f94, (h-control-session)). Allow once adds no mode, rule or dir: every edit is checked again,
  and Revoke binds at once.
- **What it covers:** only files the launcher resolves inside that Bot's folder
  (`POST /v1/bots/edit-check`, `control/editGrant.mjs`: the folder and every file by `canonicalPath`,
  links followed, a dangling link refused; absolute paths only, since T3 labels a NotebookEdit
  "NotebookEdit result" and `~/x` is not `<folder>/~/x`) and that are no persona or protected path
  (`bot.json`, the persona files, `CLAUDE.md`, `CLAUDE.local.md`, `.claude/**`, `.mcp.json`,
  `.openbots`, any `.git*` segment, in any letter case, typed or resolved). Anything else shows the
  card. Never Bash, MCP, connectors,
  Codex or another instance. Deny rules still bind inside the turn (a persona edit stays denied).
- **Lifetime:** ends when its provider session ends or another starts (a restart, a persona save,
  §15), when the thread's instance or model changes, on Stop, and on Revoke (the chat chip "Edits
  allowed this session · Revoke"). Never persisted and never crosses threads; every tab and phone shows the same one (`GET /v1/bots/:bot/edit-grant`), and it ends with the launcher or when who gave it is signed out.
- **Shown:** the feed says "Allowed (this session) · Edited X" for each card a grant answered; the
  card button is "Allow edits this session".
- **Multi-tab:** a card is answered once, by the launcher (`ruleClaims.mjs`): the grant needs a claim
  the user's own click never waits for, so a card a user is answering is never auto-answered. A tab
  that only shows a card claims nothing.
- **Proof:** `verify:bots-offline` (h), with Claude left in whatever mode the answers put it, as the
  pinned server leaves it: one card, later turns' writes in the folder allowed by the grant, writes
  outside ask, SOUL.md is denied, after Revoke a write asks, "default" at every prompt. Controls:
  without the grant every turn asks; the click sent as Allow this session leaves acceptEdits and the
  write after Revoke is saved with no card; a grant answering so lets the outside writes run.
  `scripts/qa/session-allow-e2e.ts`: the same over every kind of card on the real app, and the page
  from before the update. Unit tests: `sessionAllows.test.mjs`, `handAllows.test.mjs`,
  `editGrant.test.mjs` (launcher), `sessionRestart.test.ts`, `editGrant.test.ts`, `heldEdits.test.ts`,
  `chatView.test.ts` (adapter), bot-kit `synthetic`/`feed`/`helpers`.
- **Path-spelling audit (same branch):** every launcher comparison that decides access uses
  `canonicalPath` on both sides or every spelling (`spellings`, `rootSpellings`): bots settings
  rules, temp denies, transcripts, fsguard, config roots, MCP policy, edit-check. Codex patch targets
  are fixed on `fix/codex-r3` (RC3-02). The rest compare two paths of one spelling (both from the
  launcher config) or only affect display (usage attribution's tail match, the memory pane's
  "learned today" paths, script-only project lookups): backlog, not fixed for the MVP.

#### 11l. Host-specific settings: the launcher's environment (2026-10-18)
Nothing host-specific is built in; a host that wraps `claude` or `codex`, keeps its own
credential caches or runs another T3 build says so in the launcher's environment. Path lists are
`:`-separated, each entry relative to `$HOME` or absolute; pair lists are `,`-separated.
- **`OPEN_BOTS_HOME_POINTERS`** (`NAME=path,…`): extra env pointers set on Bot sessions that run with
  the dedicated `$HOME` (§11h), only when the target exists and the server's env does not set `NAME`.
  `AWS_CONFIG_FILE` and `AWS_SHARED_CREDENTIALS_FILE` stay built in. Use it for a wrapper that finds
  its install or credential helper through a variable.
- **`OPEN_BOTS_PROVIDER_ENV`** (`NAME=value,…`): extra env for both Bot provider instances
  (`claude-bots`, `codex-bots`), e.g. a wrapper's own switches that skip its MCP or IDE setup. Codex
  prompt logging and OTel export stay pinned off by the launch args (`-c otel.log_user_prompt=false`,
  every exporter `"none"`), whatever a wrapper does.
- **`OPEN_BOTS_SECRET_DIRS`** (path list): extra host secret folders, Read- and sandbox-read-denied to
  Bots like `HOST_SECRET_DIRS` (both homes, every spelling): a wrapper's telemetry, a
  credential helper's cache.
- **`OPEN_BOTS_LIVE_T3_DIRS`** (path list): other live T3 installs' state dirs. The launcher refuses a
  state root inside or containing one (§4b) and Bots never write there (§11); the default is `~/.t3`
  only.
- **`OPEN_BOTS_CODEX_NATIVE`**: the absolute path of the native Codex binary when the `codex` on PATH
  is a wrapper. The launcher then treats `codex` as a wrapper: it pins the verified binary
  (`codex-verified.json`, §11i) to that native file and re-renders `config.toml` after its sandbox
  trial.
- **The `*_NATIVE` settings are hints** (2026-10-29: twice in a day a version manager's update
  deleted the version dir host.env named, which turned Codex Bots' session approvals off and failed
  the verify scripts until a person edited the file). paths.mjs `resolveNativeBinary`: the hint
  while it is a trusted executable; else the same file name in the newest sibling version dir of
  the hinted path (`<tools>/<version>/<name>`, or an installer's `<versions>/<version>`; versions
  compared as numbers, never by mtime); else what the wrapper on PATH is seen to run; else the
  provider's own installer location. Every fallback must be named as the provider's own, a
  trusted executable, no `#!` script, in a dir (and its parent) no one else can write. The
  launcher (codexVerify.mjs `codexNativeResolution`), the write-denies (config.mjs: the hint's
  whole version layout) and the verify scripts (nativeHints.mjs) resolve the same way.
  `openbots status` and readiness say "Codex: using 0.166.0 (the configured 0.165.0 is gone)"
  (readiness `codex-native` and the Codex approvals row: a warning; an error naming the setting
  when nothing was found). The Codex stamp follows the binary used: a fallback version is "not
  verified yet" until its suite passes, as on a first install. OpenBots never writes host.env.
- **`OPEN_BOTS_DENY_MCP`** (comma-separated server names): MCP servers the host is known to slip into
  every agent session (a wrapper's user-scope seed, a server in `~/.mcp.json`). Denied by name on top
  of the allowlist (§11a) and written as a disabled placeholder into codex-bots' `config.toml`.
- **`<root>/config/host.env`** (2026-10-18): a host keeps these in a file it owns instead of a shell
  export (the always-on service reads no shell). One `NAME=value` per line, service.env's parser;
  the launcher applies it on every command, dev and installed, after service.env and before
  anything resolves a program or computes Bot settings, so its values win. It refuses a file that is
  not the user's or is open to group or others (it can set PATH and the denies), ignores the
  root-choosing names (`OPEN_BOTS_HOME`, `OPEN_BOTS_DEV_DIR`), and `openbots status` prints
  `host settings: N (names)`. Never committed, never written by OpenBots; `<root>/config` is
  already read-denied to Bots. The offline verify scripts read only the two `*_NATIVE` names from
  it (scripts/lib/hostSettings.mjs), never the rest: they build their scratch host's settings.
- Host-provided variables reach the instances when the launcher starts (it writes T3's settings);
  bot-web's Set up compares and replaces only the fixed managed names, so they stay as the
  instance's own variables there.
- The verify scripts that need a native binary take `--codex`/`--claude`, then `OPEN_BOTS_CODEX_NATIVE`
  / `OPEN_BOTS_CLAUDE_NATIVE` resolved as hints (above: stale, the newest sibling version, what the
  wrapper runs, Claude's installer; said on stderr), then PATH (a `claude` that is a launcher script or binary not named
  as Claude's own is skipped) and Claude's own installer location (`~/.local/share/claude/versions`).

#### 11m. The T3 guard: some T3 tools open to Claude Bots, checked per call (2026-11-08, docs/design/t3-tools-for-bots.md)
- **What it is.** Claude's permission rules match tool names only, and the bots settings are one
  file for every Bot, so no rule can say "this Bot's project only" or follow a Bot's level. The guard
  is a `PreToolUse` hook on every `mcp__t3-code__*` call (`hooks` in the bots settings, written by
  `buildBotsSettings`). It runs `src/control/t3GuardHook.mjs`, which posts the call to the launcher's
  `POST /v1/t3-guard` (`src/control/t3Guard/api.mjs`). The route finds the Bot from the exact cwd, the
  thread from Claude's `session_id`, and the run's origin and lineage (`t3Guard/context.mjs`). Then
  the tool's group (`t3Guard/{routines,helpers,pages,secrets}.mjs`) applies its pins and bot-kit's
  `PERMISSION_TABLE` gives the level's answer. The route says `deny` (one line the model reads),
  `ask` (T3's own card goes to the owner) or `none` (T3's own `allowedTools` runs it). No allow rule
  is ever written. Open now: routines (`schedule_task`, `list_scheduled_tasks`,
  `delete_scheduled_task`), helpers (`delegate_task`, `task_status`, `task_cancel`,
  `t3_background_wait`) and Pages (`html_render`, `html_preview`). Codex Bots get none of them:
  Codex has no hooks, and `codexBotsConfig.mjs` keeps its own list (empty).
  The persona says "if you have the tool" (bot-kit `OPEN_BOTS_RULES`), and the routine proposal block
  stays the fallback.
- **Fail-closed properties** (measured on Claude 2.1.302 and 2.1.319, `t3Guard/index.mjs` header):
  - A hook that exits 1, prints garbage, times out or can't start is non-blocking, and the call runs.
    So the command ends `|| exit 2`, clears `NODE_OPTIONS` and `NODE_PATH`, and the script exits 2 on
    every path but a well-formed `ask` or `none`, at its own 3 s deadline. Claude's hook timeout is
    600 s, so Claude is never the one that gives up on a loaded host.
  - The route signs its answer. The hook presents a bearer derived from `<control>/t3-guard-token`
    (0600, read-denied to Bots, scope `t3-guard` only, never a phone's), sends a fresh nonce, refuses
    redirects, and believes only an answer whose HMAC covers the nonce, the decision and the reason.
    A process squatting the control port after a crash learns no key, so every call is blocked.
  - A hook `allow` does not override a settings `ask` rule, and a settings deny wins before any hook.
    So a guarded tool sits on no rule while the guard is ready, and on the deny list otherwise.
    "Ready" means the hook entry is written, the probe of exactly that command was answered by the
    route itself, no managed setting (JSON, drop-ins, the macOS MDM plists,
    `<claude-bots>/remote-settings.json`) has `disableAllHooks` or `allowManagedHooksOnly`, every Bot
    and seat folder has a plain `.claude` dir with parseable settings and no `disableAllHooks`, and
    `claude-bots` has no `launchArgs` or `binaryPath` of its own. Readiness says `t3Guard: ok` or
    `missing` with the reason.
  - A probe that fails is probed again off any request (2, 5, 15 and 30 s, then once a minute while
    it fails: `t3Guard/recheck.mjs`). Right after a start at a few hundred Bots one of the start's
    probes can run out of time behind the other start ensure, which holds the launcher's thread for
    seconds. A failed probe writes nothing. Only a probe that passed reaches the ensure, in the same
    turn of the thread, so the tools stay denied until one passes.
  - Anything the context can't establish is a deny: an unknown or two-claimant session, a cwd that is
    a link, a subfolder, a room seat or a worktree, a group that throws or answers another shape. An
    `environmentId` at any depth of the input is denied before a group runs.
  - A run of a routine a Bot saved itself is origin `bot-routine` (and `unknown` for bot-kit's
    `runOrigin`). Nobody attended it and a Bot wrote its prompt, so no saved rule or level answers its
    cards, the guard answers its calls at Ask every time, and it can't change routines, start helpers
    or make Pages.
  - Capped tools (`delegate_task`) are checked one at a time per Bot, and each call let through holds a
    place for 60 s, so parallel calls in one message can't all pass a cap of 3.
- **Residual risks:**
  - **`sandbox: "optional"` voids it.** Bash may then run outside the sandbox, read the guard token
    and the credential Claude holds for T3's MCP endpoint, and call T3 past the hook. The guard holds
    only with the sandbox required.
  - **Pages image TOCTOU.** The guard checks each absolute image path when the hook runs (a regular
    file inside the Bot folder, one name, no `..`). T3's server reads it later, unsandboxed. A Bot
    shell running in parallel can swap the file for a link in between, so T3 may inline an image or SVG
    from elsewhere on the host into the page (and, for `html_preview`, into the model's screenshot).
    T3's `isImageBytes` still refuses files that aren't images.
  - **WebRTC.** The Library serves a Page with no network (`src/control/pages.mjs`: a frame CSP plus a
    sandboxed page CSP). WebRTC is outside CSP unless the browser knows `webrtc 'block'`, so a page's
    script may still reach a peer from a browser that doesn't. The chat's inline frame keeps T3's own
    URL and policy, where page scripts may reach any host.
  - **Owner-level settings that turn hooks off.** The guard re-checks the sources above at every
    ensure. A setting added between ensures, or in a place the launcher doesn't read (a Windows
    registry policy, a new Claude settings source), leaves the guarded tools open until the next
    ensure finds it, or for good if it never does.
  - **The checks were measured on the Claude CLI** (`verify:bots-offline` (c)). T3 launches Claude
    through the Agent SDK. One real-T3 turn (`verify:bots-permissions`) still has to confirm the
    in-bounds call runs, the cross-project one is blocked, and `ask` raises T3's card.
- **Why secrets stay closed.** `request_secret` with `delivery: "file"` writes the answer to
  `<T3 secretsDir>/files/<32 hex>` (`SecretRequests.saveToFile`, pin `a9e709f`). That dir is shared by
  every thread of every Bot for 24 hours. A sandbox read re-allow is all a Bot's shell could get
  there. Measured on Claude 2.1.302, macOS: `allowRead <files>` lets `ls` list every Bot's files and
  `cat` read each one, and `allowRead <files>/*` hides the listing but still reads any file whose
  name is known. Either way one Bot could read another Bot's keys. `t3Guard/secrets.mjs` keeps
  `TOOLS` empty, with its pins ready (`delivery: "file"` only, no `value`, the owner's own chat, no
  helper). Opening it needs a per-Bot delivery dir first. App keys belong in Executor anyway.
- **Tests:** `test/t3Guard.test.mjs` (decision table, context, the hook script's exits),
  `test/t3Guard{Routines,Helpers,Pages,Secrets}.test.mjs` (a deny test and an allow test per pin),
  `test/t3Tools.test.mjs` (every T3 tool in exactly one list). `verify:bots-offline` (c) runs each
  group's `VERIFY_CASES` against real Claude and a stub `t3-code`, with controls: with no hook entry a
  cross-project call reaches T3; with the route answering 500, hanging or unsigned, every call is
  blocked; a hook stalled 35 s before node reads stdin still blocks.

### 12. Bot details pane (F3): usage, memory, routines, computer

Code: `apps/bot-web/src/features/details/`, bot-kit `routines`, `memory`, `usage` (per-Bot part),
adapter `usage.threadAtom`, `files.list`, `computer.ts`.

- **Usage this week: what is real, what is estimated.** T3's usage summary has no project
  dimension, and every Bot shares the bots `CLAUDE_CONFIG_DIR`, so the split comes from the Bot's
  own thread record. T3 sends a thread as a BOUNDED window (QA-002): runs and provider turns only
  for the newest turns (10 user turns), and its older history pages carry turn items, never runs
  or turns. So `t3.usage.threadAtom` gives the window's runs and turns plus runs it knows only
  from user messages the chat paged in, and `t3.usage.historyAtom` pages the older history over
  HTTP (T3's own "load earlier" endpoint, the conversation view: messages, not tool output) back
  to the window's start, one run per run-starting user message (`turn_start`/`queued_turn`), at
  most 50 pages (~1,000 runs), cached 10 minutes and re-run when the window's cursor moves.
  **Every older turn's tokens** (real-Claude QA RC-06: the pane said "802k+" from the window's 14
  turns against 1.44M real) come from the only record T3 keeps of them, the full
  `/api/orchestration/threads/:id` snapshot (the whole transcript, hundreds of KB per few dozen
  runs): `t3.usage.backfillAtom` reads it only when the week reaches past the live window, at most
  every 10 minutes (not on every cursor move: it already holds every turn up to its read), stops
  reading past 8 MiB (`too-large`, remembered by the client and for a day in this browser,
  `openbots.usageTooLarge.v1`, so T3 doesn't build the record again on a reload: tokens then
  cover the window's runs and the breakdown says so; at ~10 KB per
  run that is several hundred runs, weeks to a couple of months for a busy Bot, upstream ask 7),
  and decodes only runs, attempts, provider turns and routine ids (threadUsage.ts
  `usageOfThreadRecord`). bot-kit `botWeekUsage` merges the window, the full record and the
  history pages, each run and turn once (the window's copy first).
  - *Real:* runs requested in the window, the live window's plus the paged ones (and how many a
    routine started, from T3's `scheduled-task-message:<taskId>:…` message ids); a queued message
    cancelled before it ran is no run (T3's history drops it too). Until the paging is done (or
    when it fails or hits its cap) the row says "at least N runs" and the breakdown why. Tokens
    per turn from `turnTokenUsage` (main agent only: subagent tokens are not in it, and the
    breakdown says how many turns ran subagents). A turn without a total (Claude reports it only
    at the end, so a stopped, failed or running turn has none) counts the last API call's usage T3
    kept (`tokenUsage`, a lower bound: "N stopped or unfinished turns count only their last
    call"); the accidental Opus turn of RC-03 read "tokens not reported" before this. The row
    shows tokens WITHOUT cache reads (new input, cache writes, output: bot-kit `freshTokens`);
    the breakdown lists input, cache writes, output and cache reads apart (cache reads were ~95%
    of the raw figure: earlier context resent with every call, billed at about a tenth). Any
    lower bound (stopped turns, turns that reported nothing, runs without tokens) puts a "+" on
    the tokens and the share, and `tokenCoverageNotes` says why. The plan window's used percent
    (T3's plan probe, F4's `planAtom`). Only the home thread counts: Bots and their routines work
    there. ACP agents (the fake one) report no tokens: the row says "tokens not reported"
    (`scripts/qa/usage-backfill-e2e.ts` checks the full-record path on a private T3).
  - *Estimated (shown with ≈ and labelled):* the Bot's share of the plan = used percent × this
    Bot's weighted tokens / all weighted tokens of that provider on the host over the same days
    (T3's transcript scan, `summaryAtom`). Weights are Anthropic list price ratios (input 1, cache
    write 1.25, cache read 0.1, output 5), the same on both sides, so only ratios matter. It
    assumes one plan per provider on the host, and the scan and the turn records count slightly
    differently (the share is clamped to the plan's own use). The summary (a server-side scan)
    is only read when the login reports a weekly window; Bedrock and API-key logins (this host)
    have none, so the row shows tokens and runs and no plan share.
  - *Window:* the plan's weekly window (`resetsAt − windowDurationMins` … `resetsAt`), else the
    last 7 days ("Usage, last 7 days").
- **Learned today: content hashes, per browser.** T3 reports no file times (`listEntries` gives
  path and kind, `readFile` contents and size), so an mtime method is impossible without a new
  launcher endpoint. A memory entry (list item or paragraph) is keyed by a hash of its normalized
  text; the first look at a Bot's memory is the baseline; an entry seen later was learned then,
  or at the Bot's write to that file when the home chat shows one (a completed `file_change`)
  after the last look. Entries the user saves from the pane are recorded as the user's, never
  "learned". The ledger lives in this browser's localStorage (`openbots.memory.v1:<env>/<slug>`,
  capped at 2,000 hashes), not in BotState: the launcher validates BotState against a closed
  schema (`memory` holds only `audiences`), F2 owns it, and every write needs If-Match, while the
  ledger changes as the pane looks. Cost: each browser has its own baseline. Moving it into
  BotState means adding `memory.seen` to the launcher's validator and bot-kit's schema.
- **Memory files: one rule** (bot-kit `memoryAccess`, used for the list, search results and
  saves). Listed: MEMORY.md, USER.md, DREAMS.md and `memory/` text notes up to 4 segments deep,
  only as regular files (`listEntries` never lists symlinks). Writable: MEMORY.md and USER.md
  (the adapter's `BOT_FOLDER_FILES` minus the persona files F2's edit flow owns; F2 seeds USER.md's
  questions once and never rewrites it, so the owner fills it in here, QA-020) and `memory/`
  Markdown notes; DREAMS.md and `.txt`/`.markdown` notes are view-only. The Bot writes MEMORY.md
  and USER.md too (its working rules say so; the bots settings deny only persona files), which is
  why every save is conflict-safe; Bots never reach the memory API itself (the bots settings deny
  reads of `<state>/control/` and every loopback host). CLAUDE.md, AGENTS.md, SOUL.md,
  IDENTITY.md, BOOTSTRAP.md, bot.json, those names at any depth under memory/, and dotfiles
  never appear, and search drops their matches.
- **Memory saves go through the launcher** (`PUT /v1/bots/:botId/memory/<path>`, §10): T3's
  `writeFile` follows symlinks, so a MEMORY.md swapped for a link to AGENTS.md mid-edit would
  overwrite AGENTS.md (found in a security review). Each save reads the file and its revision,
  then writes over that revision (If-Match); a change in between is a 412, and the save starts
  again from the newer file (up to 3 times). Unchanged → write; changed → the Bot's new entries
  are recorded as learned, then a clean line-based three-way merge is shown ("the Bot added n
  lines", Load the merge, Undo restores the draft), or on overlapping changes the user keeps
  theirs, takes the Bot's, or copies theirs; gone → say so. **Without a launcher token** (a
  browser paired only with T3), or with a launcher older than the memory API (its router answers
  404 "not found"; a missing file is 404 "no such memory file"), saves fall back to T3 and,
  right before every write (Keep mine
  and Save again included), re-list each folder on the way and the file's parent: the file must
  still be listed as a regular file (a link is never listed), or be absent with nothing there
  for a new note. That narrows the race to the gap between the listing and the write; the
  launcher path closes it.
- **`@` imports in memory.** CLAUDE.md imports MEMORY.md and USER.md, and Claude follows
  `@path` in imported files, recursively. Safe: an import of a memory file the panel lists, as
  Markdown (`@memory/…/<name>.md` within the listed depth, `@MEMORY.md`, `@USER.md`,
  `@DREAMS.md`): the Bot chains its notes this way and you can read each one here. Everything
  else is unsafe: outside the Bot folder (`/`, `~`, `..`), a dot-path, a persona/harness file
  (instruction names at any depth, bundle spec/harness/state files), a file the panel doesn't
  list (`@notes.md`, `@knowledge/…`, `@skills/…`, deeper `memory/`, non-Markdown), or not a
  path. Every save escapes every unsafe import (`\@`, F2's escape), whoever wrote it, so what
  the panel calls unsafe is exactly what the next save escapes. The panel lists every import of
  a file with its verdict and a Neutralize action (safe ones too). View-only files (DREAMS.md,
  `.txt` notes) list their imports without Neutralize and say why: the panel never
  writes them; ask the Bot to drop an unsafe one. A browser that found its launcher without the
  memory API asks again after 3 minutes, so an upgraded launcher is used without a reload.
- **Routine clock.** T3 runs fixed-time routines on the server's wall clock and no RPC names its
  zone; every fixed-time routine's `timeOfDay` vs `nextRunAt` gives the offset at that run,
  compared with the browser's offset at the same instant (so DST on either side compares like
  for like; each routine row uses its own next run). That fixes the offset modulo 24 h, and
  UTC+13/UTC−11, UTC+14/UTC−10 and UTC+12/UTC−12 read alike: the routine's weekdays settle it
  (T3 checks the day on the server's date), else the one nearer the browser's offset wins and
  the note names the other. The heading shows the zone only once a routine showed it; before
  that the form says it assumes the server shares yours. **After a save made on an assumed or
  matching clock**, the saved `nextRunAt` is checked: if the server's clock differs, the dialog
  says when it really runs on your clock and offers the schedule that runs at the time you
  meant (days moved across midnight), with a note when your clock's next DST change is within a
  year (the server's may not change with it). Paused routines have no `nextRunAt`, so they show
  nothing until resumed. A server's own future DST changes can't be known from one next run.
- **Routine form limits:** intervals of at least 15 minutes (F2's spec lint warns below that:
  every run is a turn); an existing routine keeps a shorter interval it already has.
- **Routine chips for UI-created routines** come from T3's routine records (`createdAt`,
  `createdBy` not `agent`), as `FeedOptions.events` in bot-kit's deriver, through a per-thread
  snapshot log in this browser (bot-kit `RoutineLog`, localStorage
  `openbots.routineLog.v1:<env>/<thread>`, `~/lib/routineLog`): a routine's title and schedule are
  kept as first seen, and the routine form records its own result (after any "run at your time"
  shift), so renaming or rescheduling never rewrites the "Created" chip and deleting the routine
  never erases it (QA-016); each routine run's title is kept as first seen too ("Routine ran"
  chips). T3 keeps no creation-time copy and nothing in the thread, so this is per browser: a
  device that first sees a routine after it changed shows it as it was then, and one that never
  saw a deleted routine has no chip for it. Fixed times in chips carry the server's zone when it
  isn't the browser's ("Weekdays at 4:00 PM UTC", `routineClock` basis `server`, QA-017), like
  the pane. An agent's own `schedule_task` already has its tool chip. Routines share one chip only
  when created within 3 s of the batch's first by the same creator and client (a template's
  starter set, saved back to back); gaps don't chain.
- **Routine runs that wait on you** (Connectors v1 scope): nothing expires on a timer; a request
  waits while its provider session lives, later scheduled runs queue behind it (T3 sends them
  with `mode: "queue"`), and it "expires" only when its session ends (`live: false`: run it
  again). One digest line on the Routines block covers every waiting run, with a jump to the
  oldest answerable card (feed rows carry `data-row-key`).
- **Computer.** A Bot's computer is the launcher's own browser for that Bot (`src/computer/`,
  docs/hld/computer-use.md), not T3's server browser, whose tools stay denied (§11e). The Bot
  drives it through the `computer` MCP server. The Computer page
  (`features/details/ComputerPage.tsx`) gets its frames, Take over and the Bot's steps from the
  launcher's routes (`connection/launcherComputer.ts`). With no computer on this host the launcher
  answers 503 and the page does not show (docs/dev/qa.md).

### 13. Push notifications: launcher-sent ntfy (v1 scope after research 16, item 1)

The habit loop (research 07 §2.2: "delegate tonight, approve from your phone") needs a push that
arrives while every tab is closed. T3 has no Web Push, so v1 sends through **ntfy** (ntfy.sh or
the user's own server). **The launcher sends, not the Bot** (this replaces the HLD's "the Bot
sends ntfy"): a Bot's sandboxed shell reaches a host only after the owner approves it (§5a
"Network"), so a Bot can't send on its own schedule, and only the launcher can guarantee what a
push may say. **Off until configured:** no worker runs and no T3 session exists before the user turns
push on with a topic. Web Push to the installed app goes through the same pipeline (§13a).

- **Pieces.** `apps/openbots/src/notify/`: `notifier.mjs` (in the supervisor: runs the worker
  while the config says push is on, restarts it with backoff, "unavailable" after 5 quick exits),
  `worker.mjs` (a child process with an IPC channel), `pipeline.mjs` (the engine), `ntfy.mjs`
  and `egress.mjs` (sending), `config.mjs` (storage, validation), `control.mjs` (the routes).
  The pure decisions are bot-kit `notify` (`detectPushCandidates`, `stillRelevant`,
  `needsYouDetail`, `composePush`, the push log, `quietUntil`); the worker imports bot-kit and
  the adapter's `script.ts` from the checkout under Node's type stripping, as the launcher
  already runs `packages/connectors-mcp/src/cli.ts` (so it needs this checkout's install).
- **Its T3 session.** The supervisor mints it with the `t3` CLI it already runs: `auth session
  issue --scope orchestration:read --label openbots-notifier --ttl 24h` (only that scope:
  `subscribeShell`, `getThreadProjection` and `scheduledTasks.list` need nothing more), hands
  the token to the worker over IPC only (never argv, env or a file), revokes the old one when it
  mints a new one and on stop, and revokes leftovers with that label at the first start. Other
  sessions are never touched. The worker asks again when its token ends within an hour or T3
  answers 401.
- **What counts, per Bot home thread** (the Bot directory's own join, bot-kit
  `joinBotRecords`, over `GET /v1/bots`'s listing and the folders' `bot.json`), by the roster's
  attention rules (`deriveAttention` + `rosterStatus`): **needs you** (a pending approval,
  question or secret; key `request:<id>`), and a finished or failed run nobody has looked at
  (`run:<id>`), which is classified at send time by the routines pane's own outcome rules (bot-kit
  `classifyRun` over the adapter's `threadChat`: routines `runReplies` + `outcomeOfRun`): a
  `[ROUTINE_FAILURE]` line anywhere or a T3 failure is **a run (routine) failed**, with a category
  from a fixed list ("an app needs reconnecting", "a sign-in or permission problem", "a service was
  unavailable"…; matched from the reason or T3's failure class, never quoted); a plan-limit notice
  or T3's `usage_limit` is **hit your plan limit** ("· resets 4:10pm"); a quiet reply (`[SILENT]`,
  `NO_REPLY`) or a stop sends nothing; any other finish is **a routine finished** only when a
  routine started the run. Plus the limits worker's pauses (`onLimitEvent`, forwarded by the
  supervisor's notifier to its worker over IPC with only the metric and count; `pause:<botId>:<key>`):
  **paused automatic work** ("48 runs today"). Toggles: `needsYou`, `routineDone`, `failed`,
  `limits` (plan-limit hits and pauses). On first sight (a start, a reconnect without history) a pending
  request always counts; a failure or finish only within 15 minutes. T3's metadata-only
  enrichment snapshots (`resolvedRepositoryIdentityRoots`, empty `threads`) are ignored.
- **Dedupe, limits, batching.** One push per request id and per run, also across restarts: the
  push log (`push-log.json`) keeps handled keys a week. Events wait `batchMs` (4 s) and go out
  as one push (one Bot: its most urgent event as the title, the rest as lines; several Bots: "3
  Bots need you", linking home). At send time each event must still be true (`stillRelevant`:
  the request still pending, the run still the latest and unseen), so an answer or a visit
  within the window sends nothing. At most `maxPerBotPerHour` (default 6) per Bot and 60 a
  hour overall; held-back events are counted ("held back by the hourly limit"). A network
  error, a 429 or a 5xx is retried after 30 s, 2 min and 10 min; any other refusal is not.
- **A card that stops waiting** (research 28 §5 item 2, after T3 Tots' `answeredHere` and
  `stale-request`). A push that named a card is followed, once it leaves the row, by one quiet
  replacement saying how (bot-kit `requestClosure` over the chat view): who answered it when the launcher knows (the away decliner, a saved rule, `openbots answer`: control/closers.mjs; else just "answered") or
  "that request is no longer waiting" (its run ended with it open). ntfy at priority 2; Web Push
  under the Bot's tag with no renotify, so it takes the needs-you notification's place; reminders
  cancelled; never a second needs-you. The channels host gets every closure and posts one line
  where its own ping went, none on the surface that answered (`answeredHere`; channels answer no
  card yet, so today the app answers). The push log's `closed` list is the stale-request ledger.
- **Quiet hours** (optional; `HH:MM`–`HH:MM` in an IANA zone, bot-web saves the browser's): the
  batch waits until they end, and only what is still true then is sent, as one push.
- **What a push may say.** The Bot's name and the event ("Chief of Staff needs you", "Chief of
  Staff: a routine failed", "Chief of Staff finished a routine", "Chief of Staff hit your plan
  limit · resets 4:10pm", "Chief of Staff paused automatic work"), and in "summary" mode a detail
  from a fixed vocabulary: the kind of request from the tool's name and T3's request kind only
  ("Wants to send an email", "Wants to use Notes", "Wants to run a command"; never a recipient,
  subject or argument), a routine's title, a failure's category, a pause's count. Never message
  text, email contents, tool arguments, commands, file names, errors, failure reasons or secrets. **"Title only"** sends no detail and no
  title field, and the worker then never reads the pending request at all. Names are cleaned
  with bot-kit `stripHiddenChars` (controls, zero-width and format characters, bidi controls,
  U+2060-2064, tag characters, variation selectors that style nothing) and cut by characters. The link is `<clickOrigin>/bots/<slug>`
  (`clickOrigin`: the bot-web address the phone can reach; default the launcher's own bot-web;
  Settings offers "Use this address").
- **Storage.** `<state>/notifications/` (a managed root): `config.json`, `secrets/ntfy-token`
  (0600 in a 0700 dir; a token file others can read is not used), `push-log.json`,
  `status.json` (the worker's state and last delivery). Never in a Bot folder. The bots settings
  read- and write-deny the directory, and Read-deny `config.json` and the token by name (both
  spellings of `$HOME`; sandbox `denyRead` too); `GET /v1/notifications` `protection` checks the
  written settings like Executor's (`denyCoverage`). The token never leaves the launcher:
  `tokenSet` only, and it is for one server: a save that moves the server to another origin
  (scheme, host, port) removes it unless the same save brings a new one (`tokenCleared`; Settings
  warns before). ntfy.sh is public: anyone who knows the topic can read it, which is why
  Settings generates a 20-character topic, warns about short ones and says so in so many words.
- **SSRF (`egress.mjs`).** The server URL is http(s) with a host and nothing else (no
  credentials, query or fragment; ports 3773/3774 refused). Every address the name resolves to
  is classified (IPv4, IPv6, IPv4-mapped and -translated, NAT64 including local-use
  64:ff9b:1::/48 read both as a /96 and a /48 with the stricter reading winning, 6to4): link-local and cloud metadata
  (169.254/16, fd00:ec2::254, 100.100.100.200, 168.63.129.16), multicast, documentation,
  benchmark and reserved ranges are always refused; private (RFC 1918, CGNAT/Tailscale
  100.64/10, IPv6 ULA) and loopback only with the explicit `allowPrivateNetwork` ("my ntfy
  server is on my own network"); one refused address refuses the name. On loopback the
  launcher's own ports are refused even with the opt-in: the defaults (T3 4773, control 4779,
  bot-web 5174, Executor 4399/4312), the recorded endpoints, the Executor URL, every registered
  bot-web origin and the answering control API's own port (`launcherLoopbackPorts`). The request then
  connects to exactly the checked address (DNS pinning through the request's `lookup`; TLS still
  verifies the host name), https unless the server is private, no redirects, no proxy, no
  keep-alive pool, 10 s, the response capped and never echoed (only its status, in words).
  Checked on every save that changes the server or turns push on (a name that doesn't resolve
  now is saved with a warning) and again on every send.
- **Per-Bot choices moved to the launcher.** Browser localStorage is invisible to the
  launcher, so the per-Bot push toggle is `mutedBots` in the launcher's config (Settings lists
  every Bot). Bot settings › Notifications' switch is that toggle. While no push is set up,
  turning it on runs this browser's Web Push set-up in place (Settings › This device's flow) with
  the Bot on; where the browser can't (an iPhone outside the Home Screen, no offline copy, blocked),
  it says why and links to the exact Settings row (`botPushRow`, DevicePush `BOT_PUSH_SET_UP`). There are no in-browser notifications: Settings' old
  "In this browser" switches never showed one and were removed (research 18 bug 1; the phone loop's
  Web Push brings "This device", docs/hld/phone-loop.md §5.5). Writes from one tab are serialized
  (`~/lib/push`), so two quick toggles never overwrite each other.
- **Control API.** `GET`/`PUT /v1/notifications` (PUT is a patch, 16 KiB, unknown fields and
  wrong types are 400s, codes `bad_url`, `blocked_address`, `private_address`, `https_required`,
  `no_topic`, `bad_topic`, `bad_token`), `POST /v1/notifications/test` (the saved config, even
  while off; 5 a minute; 502 `ntfy_status` when ntfy refuses). Each refusal also carries a
  `reason` (`metadata`, `reserved`, `launcher_port`, `user_t3_port`, `loopback`, `private`,
  `credentials`, `query`, `scheme`, `path`, `not_found`, the ntfy status…), and Settings shows
  bot-kit `pushRefusalText(code, reason)`, a sentence under the field it is about ("That address
  is a cloud metadata service: not allowed."), never the launcher's own wording; a field's
  refusal clears as soon as that field (or, for Server, the LAN switch) changes, and Save asks
  the launcher again. A QA sidecar saves and tests but runs no worker (`worker.state: "not-managed"`).
- **Tests.** bot-kit `notify/notify.test.ts` (detection, relevance, the vocabulary, composition,
  the log, quiet hours) and `readiness` (`pushCheck`); the launcher's `test/notify.test.mjs`
  (address classes, pinning, a local fake ntfy: JSON body, bearer, no redirects, deadline, body
  never echoed; config validation and 0600; the routes: auth, size, SSRF codes, the token never
  returned, protection after an ensure; the pipeline with a fake shell: dedupe across a restart,
  answered-in-time, routine vs user runs, silent replies, title-only reads nothing, muted Bots,
  toggles, the hourly limit, quiet hours, retries; the notifier: no worker until on, token over
  IPC, leftovers revoked, others untouched). End to end: `node scripts/qa/push-e2e.ts` (a private
  throwaway stack, fake provider, scratch state, a local fake ntfy, this checkout's worker with a fresh
  read-only session revoked at the end): `/script approval` → one push, none while it stays
  pending or after Stop; `/script fail` → one; a routine's Run now → one with its title; a
  restarted worker sends nothing again.
- **Known limits.** Pushes need the launcher's bot-web address to be reachable from the phone
  for the link (set `clickOrigin`); ntfy delivery itself is best effort. A GET creates the empty
  0700 `notifications/` dir (fsguard's `ensureRoot`). The shared dev server picks this up only
  after it restarts from a checkout with this code, and its bots settings deny the folder only
  after an ensure from such a launcher (readiness says so until then).

#### 13a. Web Push and the installable app (phone loop phase 1, docs/hld/phone-loop.md; Fable r1)

- **A second channel through the same pipeline.** `pipeline.mjs` `deliver(batch)` sends each batch
  to ntfy (when enabled with a topic) and to every browser in `notifications/secrets/webpush.json`.
  Push is on while either is; the notifier runs its worker then too. A batch counts as delivered when
  any channel took it, and is tried again only when every channel failed for a passing reason
  (network, 429, 5xx), so a channel that worked never repeats a push. bot-kit `composeWebPush` turns
  the batch into the payload (`WebPushPayload`: `composePush`'s exact words, `tag` `bot:<slug>`, a
  relative `path` the worker checks, `badge` = home threads that need you, `name`), at most 3 KB.
  Headers: `TTL` 12 h (1 h for "replied"), `Urgency: high` for needs-you, `Topic` `b-<sha256(tag)>`.
- **Crypto in `node:crypto`, no dependency** (`webpush.mjs`): RFC 8291 `aes128gcm` with a fresh
  ECDH key and salt per push (the RFC's §5 message reproduced byte for byte in
  `test/webpush.test.mjs`), RFC 8292 ES256 JWTs (`aud` the push service's origin, 12 h, `sub`
  `mailto:openbots@localhost`; the RFC's example token verifies). The VAPID key pair is minted on
  first use into `notifications/secrets/vapid.json` (0600); the bots settings deny it and
  `webpush.json` by name, like the ntfy token (`checkNotificationsProtection` covers them).
- **Endpoints are SSRF-checked twice.** On subscribe and on every send: https, no credentials or
  fragment, ≤ 1 KiB, a host on `PUSH_SERVICE_HOSTS` (suffix match: `fcm.googleapis.com`,
  `push.apple.com`, `updates.push.services.mozilla.com`, `notify.windows.com`), then egress.mjs:
  every resolved address public (no LAN opt-in), pinned, no redirects, the body never echoed. 404 and
  410 drop the subscription (the worker removes it under the file lock and tells the notifier).
  A dev launcher started with `OPEN_BOTS_WEBPUSH_TEST_SERVICE=http://127.0.0.1:<port>` also accepts
  that one loopback origin (QA's simulated service; `webPushTestService` refuses it in prod, on
  another host, or on a privileged port).
- **Reply ready** (`events.replyReady`, default off, offered right after a browser turns pushes on):
  bot-kit `classifyRun`'s `ok` run that no routine started becomes `{ kind: "replied" }`; a quiet,
  stopped or running run never pushes, and a run you watched is visited, so `stillRelevant` drops it.
- **The service worker is the launcher's call.** `/openbots.json` `serviceWorker` (on for `openbots
  start`, off for a dev launcher unless `--service-worker`, off with `--no-service-worker` or
  `OPEN_BOTS_SERVICE_WORKER=0`) and `buildId`; while it is off `/sw.js` is `KILL_SWITCH_WORKER`,
  which clears every `openbots-*` cache and unregisters itself, and the page does the same. Every
  static answer has `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. A CSP and
  the remote path (Tailscale Serve, the server gate, device tokens) are phase C.
- **Presence and reminders (phase 2).** `PUT /v1/presence` (notify/presence.mjs: the bearer is the
  control, an allowed Origin is also required; memory only; 45 s TTL) tells the supervisor which
  Bot chats a tab shows; the notifier forwards `[{ slug, until, attentionAt }]` to its worker (on
  each change and when the worker asks for its token). Watching = visible with input within 2 min,
  focused or not: the pipeline holds back that Bot's push of the moment. Attention = a visible,
  focused tab's last input: only attention after a request arrived marks it seen (`seen:<id>`, with
  `request:<id>`, in the push log: a restart doesn't push or remind it either). The security review
  of phase 2 found the first build marked a card seen from a focused tab nobody used; a card left
  untouched now still gets its reminders. bot-kit
  `dueReminders` gives a card nobody has seen one reminder 15 min after it arrived and one at 2 h
  ("<Bot> is still waiting for you · Wants to … · waiting since 9:14 AM"); one more than 30 min late
  (the launcher was off) is history, and of two due at once only the later goes. A timer looks again
  when the next comes due. `events.reminders` (default on, only with needs-you), mutes, quiet hours and
  the hourly limit apply. The card itself says "Waiting since 9:14 AM" once it has waited a minute
  (bot-kit chat `waitingSince`).
- **The Topic is keyed.** `pushTopic(tag, key)`: an HMAC under a key HKDF-derived from the VAPID
  private scalar with its own label, so the push service's per-Bot pseudonym can't be matched to a
  guessable slug; no key, no Topic.
- **Known limits.** iPhone and iPad get Web Push only in a Home Screen app, which needs the remote
  path (§16). Subscriptions and pairings belong to their origin, so moving from the loopback origin
  to the `.ts.net` one means pairing and subscribing again on each device. Headless Chrome denies
  notifications outright, so `scripts/qa/phone-loop-e2e.ts` stubs the page's permission and records
  the worker's `showNotification` from inside it; real delivery to APNs and FCM is on the design's
  manual checklist (§10.3).

### 14. Honest routines and the cap on automatic work (PLAN v1 items 2 and 4)

Code: bot-kit `routines/outcome.ts`, `runs.ts`, `timing.ts`, `markers.ts`; bot-kit `limits`;
adapter `scheduledRuns.ts`, `routineRuns.ts`; launcher `src/limits/`; bot-web `~/lib/limits`,
`features/details/RoutineNotices.tsx`.

- **What T3 does (pinned 0.0.46-nightly.20261012, `apps/server/src/scheduledTasks/`):**
  - `Schedule.ts` `MISSED_FIXED_TIME_GRACE_MS = 10 min`; `isMissedFixedTimeRun` holds for a due
    fixed-time run more than 10 minutes late. `ScheduledTaskService.rescheduleMissedRun` then only
    sets `next_run_at` to the next occurrence and logs "Skipping missed schedule task run": no run
    count, no status, nothing in the thread. Interval schedules are never missed (one catch-up run).
  - `runTask` records `succeeded` when the DISPATCH (`sendToThread`, `mode: "queue"`) succeeds, so a
    run that fails, stalls or hits a limit still "succeeded". `lastRunAt` is the fire's `startedAt`,
    the same epoch as its message id `scheduled-task-message:<taskId>:<epochMs>:<scheduled|manual>`
    (`…:webhook:<deliveryId>` for webhooks).
  - `setEnabled(true)` (and a schedule change in `upsert`) re-aims `next_run_at` from now, so a slot
    passed while paused leaves the same trace as a skip. Interrupted dispatches become `failed`
    with "Run was interrupted by a server restart." Scopes: `orchestration:read` (list),
    `orchestration:operate` (upsert, setEnabled, runNow).
  - Claude reports a plan-limit hit as a successful reply (research 16f §2.4, OpenClaw PR #172065).
    The notice strings come from the Claude Code 2.1.282 binary itself (`You've hit your ${name}`
    with session/weekly/Opus/Sonnet/Fable/usage credit limit, and its own prefix list), Claude Code
    1.x (`Claude AI usage limit reached|<epoch>`, `5-hour limit reached ∙ resets 3pm`), T3's Claude
    and Codex adapters and the Codex CLI (`outcome.ts` `LIMIT_PATTERNS`). Only a whole short reply
    that starts with one counts (≤ 420 characters, ≤ 3 lines), so a Bot writing about limits is not
    a notice.
- **Markers are derived, never written:** T3's rows can't carry them, so the chat feed and the
  routine rows read the reply (`replyMarker`), the chat window's latest run per routine
  (`routineRunOutcomes`, bounded window: older runs keep T3's marker) and the schedule. Missed =
  the newest slot that passed more than 10 minutes ago, that T3's `nextRunAt` has moved past,
  that nothing covered (`lastRunAt` at or after it), and that came after the routine was created
  and armed. "Armed" is the launcher's observation (`armedSince`: when it saw the routine become
  enabled or rescheduled, or its first sight of it enabled), because the row alone can't tell a
  pause over the slot from a skip. bot-web shows "Missed" only on that word
  (`reportedMissedRun`): without a launcher token, with a launcher whose worker never watched,
  or for a routine it hasn't seen armed, nothing is called missed. Slots are exact on the
  launcher's IANA zone (`GET /v1/bots/:botId/limits` `timeZone`, the T3 host's clock); without it
  the offset comes from the routine's own next run and a run up to 90 minutes before a slot covers
  it (DST). Overdue = enabled with a `nextRunAt` more than 15 minutes past (Hermes's dead-scheduler
  signal), a dispatch stuck in `running` that long, or the routine's latest run still working past
  its window (its interval, or an hour).
- **The cap is counted and enforced by the launcher**, not bot-web: it must hold while no browser is
  open. The worker (supervisor; one per state root, `control/limits/worker.lock` created exclusively)
  looks every 30 s with its own session (`t3 auth session issue --label openbots-launcher`, 24
  hours, re-minted an hour early or after a 401; the one it replaces is revoked, and the current one
  when the launcher stops). T3's thread window is bounded (10 user turns), so counts can't be recomputed
  from one snapshot: the ledger (`control/limits/ledger.json`, 0600, denied to Bots like all of
  `control/`) records each fire once by `<taskId>:<epochMs>`, exact from the window (trigger, tokens
  once settled), and from the rows' `runCount` for fires the window no longer shows (counted today
  only when both looks were today; first sight never back-fills). A ledger or config that exists but
  can't be used whole (unreadable, over 8 MiB, not JSON, another version, an entry the validator
  would drop) is never replaced: the worker's look fails with that error (`worker.state: "error"`,
  `problem` on every GET, 503 `limits_file_damaged` on PUTs, the Routines block says so) until
  someone fixes or moves the file, because a reset would lose a pause record. Automatic = `scheduled`,
  `webhook`, `unknown`; Run now (`manual`) is the owner's and never counted. Weighted tokens use
  §12's weights (main agent only; ACP agents report none, so only the run cap binds there).
- **Caps and counts belong to a Bot, not its slug** (R3-015). A slug comes back when a deleted Bot
  is made again, so each config override and ledger entry carries the Bot's `identity` (bots.mjs
  `botIdentity`: its stored state's project and creation time, hashed, as connector archives) and
  applies only to that Bot; another Bot on the slug starts on the defaults with nothing counted or
  paused. Deleting a Bot (`deleteBot`) drops both entries (`DELETE /v1/bots/:botId/limits`; a
  failure doesn't stop the delete, since a leftover is inert), and `PUT` answers 404 for a slug with
  no stored state. Entries from before identities go with their slug until the worker's next look
  stamps them with the Bot it finds there, or drops the config entry of a slug no Bot has.
- **Enforcement:** T3 has no pre-run hook, so the run that reaches the cap finishes and the next look
  pauses every enabled routine of the Bot's project (`setEnabled(false)`), recording each with T3's
  `updatedAt` from that call. Each one is read fresh right before its call and skipped when it is
  off already, and recorded only when T3's answer shows that call changed it (`updatedAt` at or after
  the call's start): T3's `setEnabled` on a paused routine returns the row unchanged, so the
  owner's own pause would otherwise be taken for the limit's and resumed at midnight. Resumes read
  each routine fresh too. A routine someone resumes during the pause runs once more before it is
  paused again. At the launcher's local midnight (DST-exact `nextLocalMidnight`) it resumes ONLY the
  routines the limit paused that are still paused and whose `updatedAt` is unchanged (edited while
  paused: left paused, and the resume event says so). "Raise to N and resume" (owner) brings back
  every one still paused, and only when N is above today's count. Nothing ever touches threads or
  the composer: the owner's own messages are never blocked.
- **The day boundary follows the launcher's zone, read once at start** (the T3 host's
  `Intl…timeZone`, `TZ` included). A day is a `YYYY-MM-DD` string in that zone; a pause belongs to
  the day it was made on and ends at the first look whose day differs. After the host's zone
  changes (a laptop that travels, a new `TZ`), the new zone applies from the next launcher start:
  runs are re-bucketed by their instants (a run near midnight can move to the other day's count),
  and a pause made under the old zone ends when the new zone's date first differs from its day,
  so moving east can end it some hours early and moving west keep it some hours longer. Counts never
  reset mid-day for any other reason.
- **The plan-window warning** reads F4's plan windows (bots instance first): any window at 80% or more
  warns on Home, in readiness and as a chat chip placed when this browser first saw it
  (`openbots.planWarning.v1`); logins without windows (Bedrock, API keys, this host) say "not
  reported". It warns only: routines then stop at the limit with the notice above.
- **Pushes (the notifications builder):** `replyMarker`/`runOutcome` (routine failed, plan limit,
  quiet = no push) and the worker's `subscribe(listener)` events (`limitEventText`) are the pure
  pieces to reuse; `kit.mjs` `loadOutcomeKit()` loads them in the launcher.
- **Verified:** `scripts/qa/honest-routines-e2e.ts` (shared server, sidecar worker, 29 checks) and
  `scripts/qa/missed-run-e2e.ts` (a private T3 stopped across a slot: T3's own skip, then the row's
  "Missed" and Run now).

### 15. A persona or memory edit restarts the Bot's sessions (real-Claude QA RC-02)

Claude loads CLAUDE.md and every file it imports (AGENTS.md, SOUL.md, IDENTITY.md, USER.md,
MEMORY.md) when a session starts, Codex loads AGENTS.md, and T3 keeps a provider session alive
between turns (30 idle minutes, or until a server restart). A saved rule was therefore ignored
until T3 happened to restart the session, while the form said "The Bot reads them on every turn".

- **Mechanism: restart the session, not a note in the prompt.** T3's way to end a session and keep
  the thread is `provider-session.detach` (client-runtime `stopThreadSession`); the next turn opens
  a new session that resumes the native conversation and reads the files again (the QA saw exactly
  that after a server restart). A prompt note ("your instructions changed; re-read …") would only
  reach turns bot-web sends, not routines or wakes, and would still leave the old text in the
  session's context. The adapter's `t3.bots.restartIdleSession` reads the projection and detaches
  only when the thread is quiet (sessionRestart.ts): a detach interrupts a running turn
  (ProviderSessionManager.detach) and ends an approval waiting on the session, so a thread with a
  run preparing/starting/running/waiting, an unheld queued run (about to start), or pending
  background work (a subagent, a background command) is "busy" and left alone.
- **When:** `saveBot` restarts every thread of the Bot (the project's threads in T3's shell, the
  home thread even before the shell lists it) right after the files are written, when a
  session-start file changed (bot-kit `changedSessionFiles` against `BotState.generated`; a tag or
  section alone restarts nothing; a generated file that was hand-edited counts as changed, since
  rewriting it changes what a session loads); the memory page does it after a USER.md or MEMORY.md
  save, or a save of a note they import (bot-kit memory `sessionStartMemoryPaths`, followed like
  Claude follows imports; other notes are read with tools). Routines run in the home
  thread, so their next run reads the new files too. A busy thread is kept in this browser
  (`openbots.sessionRestarts.v1`, 6 hours at most) and the bots feature's `SessionRestarter`
  overlay restarts it once T3's shell row is quiet: no active run or run activity, no unheld
  queued run (the row's `status` "queued"), and no background work (the row's
  `pendingBackgroundTasks`, `ThreadSummary.backgroundTasks`: T3 doesn't count a background command
  such as a dev server as activity, so this is checked apart). T3's projection is read again
  first; a "busy" answer (work the shell doesn't show, or a run's end that raced it) or an
  unreachable T3 backs off, 3 s doubling to 5 minutes, so a thread is never polled every few
  seconds for hours; an entry outlives the cap while its thread is still busy. The Saved line says
  "applies from its next turn", "applies once it finishes what it's doing", "applies once the work
  it left running in the background ends" (T3 answered busy with background work), or, when T3
  couldn't be reached, "applies once its session can be restarted"; the rules hint says "Saved
  changes apply from the Bot's next turn". (Background Bash is off for Bots since the claude-bots
  hardening; subagents and T3's other background kinds still count.)
- **Limits:** a message already queued behind the busy run (or one that queues before it ends)
  starts right after it on the old session: T3 starts queued runs itself, with no hook between
  runs, so the restart follows that run. With every bot-web tab closed while a thread is busy,
  the restart waits for the next tab (T3's 30-minute idle reaping restarts it anyway). Between the
  projection read and the detach there is a window of milliseconds in which a routine or a message
  could start a run, which the detach would interrupt: T3's detach has no running-check
  (Orchestrator `dispatchProviderSessionDetach`). The overlay narrows it: it waits until the shell
  has shown the thread quiet for 2 s (15 s while the owner has a message half-written in that
  chat, the composer's `openbots.draft.v1:` sessionStorage key), and on secure origins tabs take
  turns per thread through Web Locks. The Bot's own writes to USER.md or MEMORY.md restart nothing: the thread that wrote them has
  them in its conversation, and another thread of the Bot (rare: Bots work in their home thread)
  keeps the older text until its session restarts.
- **Verified:** `scripts/qa/persona-refresh-e2e.ts` (a private T3 with this checkout's fake agent,
  which reads the files once per ACP session like Claude; `/persona` shows what it read): the bug
  reproduced without a restart, a quiet and a busy thread through the adapter, then bot-web's
  edit form (quiet, and busy with the restart after the run), the memory page and a note MEMORY.md imports; 35 checks.

### 16. Remote access: Tailscale Serve, a gate, phones' own credentials (phone loop phase C)

Design: docs/hld/phone-loop.md §7 (Fable r1 APPROVE WITH CHANGES; all eight changes in), as built
in §7.10, real-tailnet checklist §10.4. Everything still binds to 127.0.0.1; Tailscale Serve
(HTTPS, the tailnet only) maps three ports to three loopback targets:

- **web** → the static server (`static.mjs`): Host a loopback name or the remote name; a remote
  request needs the owner's tailnet login; on the remote name `/openbots.json` adds `remote` (from
  remote.json only) and the answers carry an enforced CSP, HSTS, COOP and a Permissions-Policy.
- **server** → the **gate** (`src/remote/gate.mjs`, 127.0.0.1:4776, only while remote is on), never
  the server: canonical request-targets (refused, never normalized), an allowlist of the pinned
  client's real paths (asserted against the vendor), the owner check failing closed, Authorization
  on all but four routes, no navigations, header allowlist, WebSockets joined only after a 101,
  TE+CL and duplicate Host refused, the Host forwarded as the remote authority (the server's DPoP
  check reads it), preflights answered for the pinned origin, logs naming two path segments.
- **launcher** → the control API (`control/server.mjs`): the remote Host and exactly one remote web
  Origin, from remote.json; a remote request (its Host, or any Tailscale or X-Forwarded header)
  needs the owner's login and never takes the master token (403 `local_only`); phones use device
  tokens (`control/devices.mjs`: one-time claim codes, SHA-256 at rest, bound to their Origin,
  rotated on renew); every route has a scope (`control/scopes.mjs`, fail closed, a completeness
  test), with field rules for Bot state, notifications and limits (`stateScope.mjs`, server.mjs).
- **remote.json** (`src/remote/config.mjs`, control dir, 0600): only `openbots remote enable`
  (`src/remoteCli.mjs`) turns it on, after reading Tailscale (owner login mandatory, `serve status`
  required, Funnel refused) and a self-test through the tailnet name; `on` reads as off after 25
  minutes without a verification. The supervisor (`src/remote/manager.mjs`) runs the gate while it
  is on, re-verifies every 10 minutes, turns it off on drift and sends a `remote` push.
- **A phone's server session** (`src/remote/deviceSessions.mjs`): a 2-minute pairing with
  `orchestration:read` and `orchestration:operate` only (no `filesystem:read`: a phone reads bot.json
  and its Bots' memory through the launcher, `GET /v1/bots/:bot/spec|memory`), labelled
  `openbots-device:<id>`, the label the session keeps, so revoke finds it. What operate still allows
  is stated in §7.10: the sandbox, approval-first and the caps are the boundary.
- **bot-web:** `/pair/phone`, the installed app's Pair this phone, `allowedControlUrl` (on the
  remote origin only its own remote launcher), renewal (`lib/devices.ts`), Settings › Devices, and
  `computerOnlyPage`/`useIsPhoneCredential` for what a phone can't change.
- **Verified offline:** `node scripts/qa/remote-e2e.ts` (a fake `tailscale` CLI and a fake Serve
  with a throwaway CA; Chrome with host-resolver rules): enable and its refusals, the gate's
  bypasses through Serve, the owner check, pairing and using a phone at 390, revoke, Funnel drift;
  launcher tests `gate`, `remote`, `remoteManager`, `devices`.

### 17. Channels: a Bot in a Slack DM or a Telegram chat, split on trust (Channels M1, M2)

Design: docs/hld/channels.md (decisions in PLAN "Channels design merged"); guides docs/guide/channels.md
and docs/guide/channels-slack-locked-down.md. Code: `apps/openbots/src/channels/`, pure logic in
bot-kit `channels` (through kit.mjs).

**The trust split.** Two halves that meet only through files under `<state>/channels/` and IPC:

- **The gateway** (`gateway.mjs`, a child of the supervisor, like the notifier's worker) holds the
  Slack tokens and nothing else: it reads `secrets/slack.json` itself, opens Socket Mode, writes the
  journal and posts what it is handed. Its config (`channels-gateway.json`, `GATEWAY_KEYS`) names only
  paths and switches; it never gets a T3 bearer, the control token or a device token, and no IPC
  message carries one (test/channels-routes.test.mjs layer 3). It classifies every DM before writing
  it: the owner's (an exact match on `principals.json`), a pairing code (a salted hash compare, no
  text kept), or dropped (strangers: counted, no text, never answered); every other event type is
  acked and dropped (one handled type, `message.im`). **Journal before ack**: a line is fsync'ed
  before Slack's envelope is acked, so a crash in between is a redelivery the 7-day dedup collapses
  (`slack:<channel>:<ts>` first, the event id too). Locks: one gateway per state root
  (`instance.lock`) and one per bot token on this computer (`$XDG_RUNTIME_DIR/openbots/channels/`);
  a second one stands down. Two computers can't be locked: each post's `block_id` carries the
  gateway's nonce, and the younger gateway that sees an older one's echo stands down.
- **The host** (`host.mjs`, in the launcher) holds no platform token: it reads the journal, checks
  the owner again, applies the channel session (idle and max limits; held messages get one signed
  "Tap to continue" link that re-arms only through the route with the device's own bearer), the stale
  gate, the daily cap (channel turns are automatic work: `automaticRuns`), and delivers with the
  launcher's guarded T3 session: `deliver` into ONE "Slack" chat per Bot (never the home chat: its
  session allows and edit grant must not carry over), only while it is quiet, as one turn per burst.
  It is the outbox's writer; the gateway posts. Its only T3 commands are that `deliver` and the
  chat's `launchThread` (an allowlist-of-one test against a stub). The chat is named among the
  handoff ledger's chats (`ledgerAttribution`, `GET /v1/handoffs` `recordId: "channel:slack"`), so
  every run in it is channel-class: no saved rule, no "Allow this session", no edit grant; its cards
  are answered in the app only (route-completeness suite, four layers).

**Where the split holds, and where it doesn't (security review 1, S4).** Both halves run as the
owner's own uid, unsandboxed, like every launcher worker: the split is enforced in code, not by the
OS. The gateway gets only `GATEWAY_ENV` (`PATH HOME LANG TZ SSL_CERT_FILE NODE_EXTRA_CA_CERTS`:
none of the launcher's provider keys or proxy tokens, never `NODE_TLS_REJECT_UNAUTHORIZED` or
`NODE_OPTIONS`; `test/channels-service.test.mjs` spawns a probe in its place), asks for certificate
checks explicitly (`rejectUnauthorized: true`), and ignores proxy variables (`agent: false`: Slack is
reached directly or not at all). New tokens pasted over saved ones stop the gateway, revoke the old
bot token and start it again on the new pair. Only our own bot's posts in the owner's DM count as
echoes for the two-computer detector, and a tag dated more than 5 minutes ahead is refused, so
another app's message can't stand the gateway down.

**What never reaches Slack (round 2).** A card's own words (a command line, a patch): pings say who
needs you and, at most, what kind of thing (notify's `needsYouDetail`), whatever the privacy. In a
reply: credential-shaped text and secret paths are masked, images become plain links, Bot-folder
links become "there's a file for you in the app". Links to this computer's loopback web app are never
posted (no remote access: Continue in Settings). Messages that waited while the session was off are
listed on the continue page and run only if the owner presses Send (the workspace-approved profile
discards them without a choice). Each message reaches the Bot capped at 8,000 characters, each turn
at 24,000 (the rest goes next turn). A code pairs only from the workspace the tokens belong to.

**Why our own Slack client, and no new dependency.** The Vercel Chat SDK would bring ~40k lines and
19 packages absent from T3's lockfile for ~5% of it, with no owner check (research in
`~/opne-bots-dev/runs/dive-channels/`). Node 24 has `fetch` and a WebSocket client, but that client
can't pin DNS; so `wsClient.mjs` is a small RFC 6455 client over `https.request` with the address
`notify/egress.mjs` `resolveServer` checked (the stub server reuses its frame codec), and
`egress.mjs` allows only `slack.com`/`*.slack.com` over https/wss, redirects only within them. The
dev launcher's `OPEN_BOTS_DEV_SLACK_TEST_SERVICE` (exactly `http://127.0.0.1:<port>`, never a launcher
port) points it at the stub for QA; a prod launcher ignores it. A `Surface` seam (`telegram.mjs`)
keeps M2 local.

**Telegram and the router (M2).** One service per surface (`createChannelsHub`): Telegram's
gateway is the same child contract (`gateway.mjs` runs `telegramGateway.mjs` for `surface:
"telegram"`; `telegram.mjs` the Bot API), holding only `secrets/telegram.json`. Long poll, no public
URL: `deleteWebhook` at start, `getUpdates` timeout 30 from the persisted offset, and **journal before
offset** (Telegram's equivalent of the ack: the offset moves past an update only after its line is
fsync'ed; a crash in between is a redelivery `update_id` dedup drops). Its egress is exactly
`api.telegram.org`, https on 443, through the same pinned sender, no redirects. Telegram never echoes a
bot's own posts, but it refuses a second poller with 409: three in a row and the gateway stands down
(`takeover` rides out 409s for 2 minutes so the other side stands down instead). Pairing is `/start`
plus the code (the sheet's `t.me/<bot>?start=<code>` sends both) and is bound to the token's bot id:
Telegram's principal is `{ teamId: <bot id>, userId, convId: <private chat> }`, so `isOwner` is the same
exact match. Each surface writes its own files (`surfaceFile`: `seen-telegram.json`,
`cursors-telegram.json`, `host-telegram.json`, `instance-telegram.lock`, …; shared files are per-surface
keyed and Disconnect removes only its own key), so two gateways never write one file. The router lives
in the shared host: `switch to <name>` / `/bot <name>` moves a surface's pointer (host state `active`)
among the bound Bot and the `reachable` list the app sets (never a message); each message goes to the Bot
current when it arrived, each Bot in its own channel chat (chats.json `<surface>` or `<surface>:<botId>`,
all channel-class), and replies carry the Bot's name while more than one is reachable; with nothing
reachable it is M1's path. Files out (Telegram, off by default): only files in the Bot's `out/` that the
run's own file changes name AND the reply links, read with the files route's guards (`readOutFile`: one
link, no symlink, 25 MB), staged under `channels/outgoing/` for `sendDocument`.

**Verified offline:** launcher tests `channels-transport`, `channels-gateway` (the real gateway
against `scripts/qa/stubs/slack.mjs`), `channels-host`, `channels-routes`, and for M2
`channels-telegram` (the real gateway against `scripts/qa/stubs/telegram.mjs`), `channels-router`,
`channels-telegram-routes`; bot-kit `channels` (Telegram's closed list in `telegram.test.ts`);
`node scripts/qa/channels-e2e.ts` and `node scripts/qa/channels-telegram-e2e.ts` (a private stack, the
stub, the fake agent: §7's lists). `scripts/qa/channels-real.ts [--surface telegram]` is the real run
(needs real tokens; exit 2 without).

## Exact commands

```sh
npm run setup                      # fresh clone or worktree (~30 s; first-ever install 4-6 min)
npm run dev                        # isolated T3 :4773 (fake provider) + bot-web Vite :5174
npm run openbots -- pair                 # one-time pairing link for bot-web (valid 15 min)
npm run openbots -- status | logs | stop | restart [--with-claude] | token | reset
npm run smoke:fake                 # one fake turn end to end; -- --prompt "/approve x"
npm run verify:bots-permissions    # ONE real Haiku turn on the bots instance (when T3 reports it authenticated); runs verify:bots-offline first
npm run verify:bots-offline        # no model: persona deny, sandbox via tools/bin, host rules/skills excluded (native claude + local stub API)
npm run verify:mcp-pins            # no model: the MCP pins (CONNECTORS.md)
npm run check -- --build --smoke   # everything
node scripts/qa/remote-e2e.ts      # remote access offline (fake Tailscale Serve); needs a built bot-web
node scripts/qa/browser.mjs --url "$(npm run -s t3 -- pair | sed -n 's/.*open: //p')" \
  --wait-for "[data-testid=home-counts]" --screenshot /tmp/home.png
```

Prod-style run (built bundle on 5174, state in `~/.openbots`):
`npm run build && node apps/openbots/bin/openbots.mjs start`.

Timings on this machine: fresh worktree `npm run setup` 28 s, `npm run check` 13 s,
`npm run typecheck` 5 s, bot-web `build` 6 s (1.2 MB JS, mostly client-runtime; split later).

## Bumping T3

`npm run t3:bump` picks the newest `v*-nightly.*` tag (or takes one), moves the submodule and
`t3-pin.json` together, pins the release's server archives (§4), reinstalls, runs lockstep,
typecheck, tests, build, and prints the bot-ui copy report and the commit command. Every step:
docs/dev/t3-bump.md. Then
`npm run sync-ui -- update` and `npm run check -- --build --smoke`. Suggested cadence: weekly,
plus whenever a needed upstream fix lands. CI: `ci.yml` on every push; `t3-canary.yml` compiles
against T3 main daily (`t3-bump --main`, pin untouched) and tries the newest nightly weekly.

## Known fragility

- **Claude looks folder trust up at the project root**, the nearest ancestor with a `.git`. On
  2026-10-15 something on this host left a stray `/tmp/.git` (`config.worktree`, `info/`; not ours, left
  in place), so every scratch Bot folder under `/tmp` resolved to the project `/tmp` and Claude skipped
  the root agents' frontmatter hooks as untrusted ("set projects["/tmp"].hasTrustDialogAccepted"),
  failing `verify:bots-offline` (t-control). Its `trusted()` now trusts every `.git` ancestor too.
- **client-runtime is an internal API.** Atom factories and service tags change without notice;
  `packages/t3-adapter` is the single choke point to fix after a bump (its typecheck and tests).
  The relay layer and capability services must be provided even though we stub them.
- **The control API starts with the supervisor.** A server started by an older checkout has none;
  `npm run openbots -- restart` from a current one brings it up (pair links then carry its token).
- **Overlay vs pnpm**: a bare `pnpm install`/`pnpm add` in vendor dirties T3's lockfile (run
  `npm run setup`; `npm run check` catches it). A future T3 pnpm-workspace setting could change
  install behavior again.
- **Copied UI** drifts by design; `npm run sync-ui` after every bump.
- **One shared dev server** for all worktrees: `npm run openbots -- reset` wipes it for everyone;
  the fake agent path points at the main checkout. Old runtimes (`*.stale-*`) are pruned only
  at `start`; superseded version directories are not deleted automatically.
- **Secrets in logs**: T3 prints an admin startup token and pairing URL to
  `~/opne-bots-dev/logs/server.log` (`t3.log` before 0.2.0; the next start renames it). Treat logs as secret.
- **A Codex Bot can, very rarely, show a picture that is kept from it** (server v0.1.18; the owner keeps
  `view_image` on, so Codex Bots can look at pictures). A chat the server continues by itself loses the Bot's
  read denies. OpenBots keeps that setting off and writes it back off at once, and refuses every command and
  file change in such a chat, but `view_image` asks nobody. It takes both: the person turned the server's
  "continue" setting on themselves, and Codex crashed within about 0.1 s of that. Pictures only, no text
  files. It closes when the server keeps the permission profile in a chat it continues:
  read how it resumes one after each server bump (`verify:codex-bots-offline` `p3-restart` checks Codex's
  half only).
- **AL2 compat** depends on the bookworm glibc copy and PyPI patchelf; other hosts skip it.
- **Claude internals in the MCP policy** (§11a): `allowedMcpServers`/`deniedMcpServers` in user
  settings, the `.mcp.json` ancestor walk, the settings schema and the transcript attachment
  shapes (`deferred_tools_delta`, `mcp_instructions_delta`, `deferred_tools_record`,
  `prompt_snapshot`) were read from Claude Code 2.1.296. **A key Claude stops honoring fails
  OPEN**: an ignored `allowedMcpServers` lets every server through again, and so does a settings
  file Claude refuses. Verify check (d) is the tripwire: it fails on any server outside the
  allowlist, and it is inconclusive (a failure) when the transcript no longer lists t3-code's
  tools or instructions. Re-run `npm run verify:bots-permissions` after every Claude Code update.
- **One bad value voids the whole bots `settings.json`** (reviewer's probe, re-checked with
  `claude mcp list` in a scratch config dir): Claude 2.1.296 drops the entire file, every Bot rule
  and the MCP allowlist with it, when one known key is outside its schema, e.g. `statusLine: "x"`
  or without `command`, `model: 5`, `fallbackModel: 5`, `awsCredentialExport: 5`,
  `sandbox.network.allowedDomains: "x"`, `sandbox.filesystem.denyWrite: [1]`,
  `permissions.defaultMode: "bogus"`, `permissions.additionalDirectories: "x"`,
  `disabledMcpjsonServers: [1]`, `cleanupPeriodDays` other than a positive integer, an
  `enabledPlugins` entry other than `true`/`false`/an array (or a non-object `enabledPlugins`),
  a non-object `env`. Tolerated: unknown keys, any value inside an `env` entry (`null`, numbers,
  objects) and non-string `permissions.allow` entries. Every `ensure` therefore checks the
  preserved keys it knows against Claude's schema (`src/control/settingsShape.mjs`: the
  wrapper's keys, `enabledPlugins`, `cleanupPeriodDays`, `permissions.*`, `sandbox.*`) and drops
  an invalid value (only the offending entry for `enabledPlugins`; `env` entries are never
  dropped, so the wrapper's `AWS_REGION` survives a bad sibling). **A drop is permanent:** the
  wrapper does not re-add its keys (reviewer's probe), so `problems` says "dropped permanently"
  with the key and the expected shape, and `GET /v1/bots-provider` keeps the last 20 drops in
  `droppedSettings`. Keys it cannot check are kept and listed in `unvalidatedSettingsKeys`. Our
  own keys are always well-formed (string lists, `deniedMcpServers` entries checked one by one).
  A wrapper or user writing a bad value between two `ensure`s still voids the file until the
  next one; (d) would catch it in a verify run.
- Base UI Autocomplete clicks the highlighted item on Enter; adding our own Enter handler runs
  commands twice.
- Shortcuts use `KeyboardEvent.code` with US-layout codes; on other layouts a punctuation chord
  may sit on a different physical key.
- T3 preview tools fail from agents that are not running inside a T3 thread run
  ("no longer owns an active thread run"); use `scripts/qa/browser.mjs` there.
- Claude 2.1.296 warns that the bots settings' `Write(…)` deny rules "are not matched by file
  permission checks — only Edit(path) rules are" (debug log of the offline sessions): the `Edit(…)`
  twins are what binds (Edit rules cover every file-editing tool; the offline (b) shows it). The
  `Write` rules are dead weight, kept for older versions.
- The claude-bots PATH is built by the launcher (§5a): a program the Bots need from a user dir other
  than node's and claude's is not on it (they get the system's `python3`, not mise's). A moved
  `claude` is picked up at the launcher's next look, every 30 s (`src/control/providerPickup.mjs`). `blockReadsOutsideWorkingDirectories` refuses Bash commands that name
  a path outside the working dirs before they run (why the sandbox probe is `ps`, not `cat /proc/…`).

## Decisions for the orchestrator

1. ~~Accept the dependency rule (only versions already in T3's lockfile/catalog) or allow a
   generated overlay lockfile kept outside vendor when we need new packages.~~ Decided: the rule
   holds (docs/dev/rules.md, "Dependencies must already exist in T3's lockfile or catalog").
2. ~~The AL2 runtime path copies the user's `~/.t3/compat` glibc once (read-only).~~ Decided
   (fresh-install QA FI-07, 2026-10-16): the launcher downloads the pinned Debian packages itself.
3. Persisting the orchestration cache (IndexedDB) for instant cold start: now or with the chat
   view?
4. ~~Prod hosting: the launcher serves bot-web on its own port today; a hosted static URL needs
   HTTPS on the T3 side (Tailscale Serve), per the HLD.~~ Decided (phone loop phase C, §16): the
   launcher still serves bot-web on loopback, and Tailscale Serve gives it HTTPS on the tailnet.

## Upstream asks

Things T3 could add that would make OpenBots cheaper or simpler. Notes only: nothing is filed
until the user agrees.

1. **Fill `latestVisibleMessage` in shell rows** (`OrchestrationV2ThreadShell`). The field is in the
   contract, but `threadShellFromProjection` always sets it to `null` ("Thread detail owns message
   bodies"). The roster's status line ("Archived 14 newsletters") needs each Bot's newest message,
   so today bot-web fetches it per thread: `t3.thread.fetchPreview` mounts the thread state (a
   bounded snapshot), reads the message and unmounts, once per finished run, only for idle or
   unread Bots on screen (a design review asked for it; `scripts/qa/roster-measure.mjs` measures it). A
   capped preview (role, first ~200 characters, `updatedAt`) in the shell row would remove those
   fetches, keep shell rows small, and give T3's own sidebar the same preview.
2. **`projects.writeFile` should refuse symlinks** (or check the resolved real path the way
   `projects.readFile` does): today it follows any symlink, so a memory file swapped for a link
   mid-edit (to AGENTS.md, bot.json, `.claude/settings.json`, `.mcp.json`) gets its target
   overwritten (found in a security review). OpenBots routes memory saves through the
   launcher's memory API instead (§10, §12); the T3 path stays only as a guarded fallback without
   a launcher token, and would need no guard with this fix.
3. **Stream Claude reply text** (real-Claude QA RC-04; T3 issue #17270 "ClaudeAdapterV2 drops
   text_delta" is open, and PR #17278 fixed it but was closed unmerged on 10-11 in an open-PR
   cleanup). In the pinned `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts:6715-6760`
   the `stream_event` branch handles `message_start`, a thinking `content_block_start`,
   `thinking_delta` and `content_block_stop`, then returns: `text_delta` is dropped, and the text
   comes only with each `assistant` snapshot (one per completed content block). There is nothing
   to turn on: `includePartialMessages: true` is already hard-coded (:1015), and the adapter
   declares `streamsAssistantText: true` (:257). So a Claude reply shows "Thinking" while it is
   written, appears whole, and Stop throws away everything written so far (T3 never had it). The
   newest nightly (v0.0.46-nightly.20261015.3158, 2026-10-15 13:10 UTC; `npm run t3:bump --
   v0.0.46-nightly.20261015.3158`) and main (26fffe5) are the same, so a bump doesn't help. Ask:
   emit assistant text deltas from `stream_event` `text_delta` the way the thinking path does
   (through the text-delta coalescer, keyed to the block the snapshot later completes), and keep
   the partial text as the message when the turn is interrupted. Meanwhile the pending row says
   "Working" until something shows, and "Writing" once a thought has ended (bot-kit
   `derivePendingStatus`). On Bedrock every thinking block arrives empty (real-Claude QA RC2-01:
   11 of 11), so T3 shows no thought; the one sign is the usage report T3 sends with each
   completed block's snapshot (`provider_turn.updated` `tokenUsage`, the adapter's
   `activity.providerReportedAt`): one newer than every item of the run means a block ended
   unseen. In the round-1 log, turn 3: `message_start` 20.170, the empty thought's snapshot
   20.781, text until 26.227. A text-start signal (or an empty reasoning item) from
   `content_block_start` would make it exact.
   **Ready for the fix (v0.4 M6; the owner, 2026-10-17: work with what T3 provides, no comment
   upstream).** `packages/t3-adapter/src/claudeStreaming.test.ts` replays the shape the triage and
   PR #17278 describe: each text block streams as a running `assistant_message` item with the
   stable id `${message.id}:text:${index}`, the block's snapshot completes that same item (its text
   wins), and a Stop completes the partial text once. The chat shows one reply under one id that
   grows and settles, every other row keeps its object, and a Stop keeps the text (also when the
   item is left streaming on an interrupted run). Both upstream write-ups reuse the stream's id for
   the snapshot, so `chatView.ts` has no duplicate guard; that test fails first (two replies) if a
   fix ships with the snapshot's own uuid id instead. After the bump: the RC-04 recheck on real
   Claude, then this entry and the `steps.ts` "Writing" comment.
4. **Close a Claude approval a Stop cuts off** (RC-05). On abort, `awaitClaudeApprovalDecision`
   (ClaudeAdapterV2.ts:2466-2479) resolves `cancel` and the callback drops the request from memory
   (8059-8070), but no `runtime_request.updated` goes out; at turn end `ProviderEventIngestor`
   (:363) cancels only live `user_input` requests (ProjectionStore `getPendingNativeUserInputs`,
   :4301), and the Orchestrator's `settleInterruptedRun` cancels pending requests only on its
   fallback path (Orchestrator.ts:8665-8684). The approval stays `pending` and live on an
   `interrupted` run, in every T3 client: the card stays clickable and the thread "needs you";
   an answer is recorded, then the adapter has no such request (:9011). Same on main. Ask: cancel
   the turn's open approvals on interrupt and at turn end, as the ACP adapter's
   `cancelPendingRuntimeRequests` does. Meanwhile the adapter's `interrupt` answers `cancel` to the
   stopped run's live approvals, and the chat view and the shell read a live request still pending
   on an ended run as closed (`requestEndedWithRun`, `shellRequestEndedWithRun` by the run it was
   first seen asked in). A chat that sees one closes it in T3 too (`closeLeftOpen`, once per
   request across renders and tabs), since T3 refuses snooze, usage-limit recovery and resume
   while any request is pending (Orchestrator.ts:2794, 4531, 4558); that also covers a Stop from
   the roster (which knows one request per thread), from T3 web, and a provider that crashed.
5. **Say what a file-change approval will write** (RC-10). Claude's `canUseTool` gets the whole
   Write/Edit/MultiEdit input (`content`, `old_string`/`new_string`), but the adapter forwards none
   of it: the runtime request has no input field (contracts `OrchestrationV2RuntimeRequest`,
   orchestrationV2.ts:1114-1133), the approval item carries the prompt "Write: <path>"
   (`summarizeClaudeToolRequest`, ClaudeAdapterV2.ts:2182, used at 8014-8026), and the paired
   `file_change` item has only `fileName` (plus `diffStr` from the tool's output once it ran;
   `oldStr`, `newStr` and `changes` are never filled, :4314-4320). The wire also strips a file
   change's `diffStr`/`oldStr`/`newStr`, from `getTurnItem` too (WireProjection.ts:97-104, :196),
   so every T3 client approves file writes blind. Ask: fill `oldStr`/`newStr` (or a bounded diff)
   on the Claude `file_change` item when the call starts, and return them, bounded, from
   `getTurnItem` as dynamic tool inputs are. Meanwhile the card says T3 sent no content (bot-kit
   `FILE_CONTENT_NOTE`). Not done: the launcher could read the pending `tool_use` input by its id
   from the Bot's Claude transcript under `<state>/claude-bots/projects/`, but that file's format
   is Claude's, not T3's, and it may lag the permission callback.
6. **Restart a provider session at the next turn, not now.** A detach that waits for the thread to
   be quiet and applies before the next run starts (queued runs included), or a session
   "generation" a client can bump so the next turn start restarts it, would make an instruction
   edit reach the very next turn in every case and close the race between reading the projection
   and detaching (§15).
7. **Per-turn usage beyond the live window, and a total for stopped turns.** History pages carry
   no runs or turns, so a turn's tokens past the window are only in the full thread snapshot
   (§12). A bounded page of runs and provider turns (no turn items) would replace that read; and
   the Claude adapter could give an interrupted turn the sum of the per-message usage it saw
   instead of `usageStatus: "unavailable"` (today we can count only its last call).
8. **Keep agent browser tabs out of the user's profiles** (§11e). Today an agent tab opens in the
   profile the agent names or the one T3's web app last reported as its default (`ServerBrowser.ts`
   `resolveOpenProfile`, :1276-1300, :1735), i.e. the persistent `server-browser/profiles/default`
   the user's own browser-panel tabs sign into (:760-764, `ServerBrowserContexts.ts:167-180`); only an
   agent tab with no profile is isolated (:753-758). Draft: "Add a server setting (or a per-instance
   one) that forces agent-opened tabs into an ephemeral context keyed by thread and tab, ignoring the
   agent's `profileId` and the reported default (the throwaway `newContext` path the no-profile case
   already takes); and an origin denylist for agent tabs, defaulting to the environment's own server
   and other loopback T3 ports, so an agent cannot open another T3's UI or a local admin API.
   `enableAgentBrowserAccess` is all-or-nothing today, so a deployment that runs untrusted agents
   (OpenBots' Bots) has to turn the browser off." With it, OpenBots puts the browser tools back on
   ask (`T3_ASK_TOOLS`) and lifts `enableAgentBrowserAccess: false`.
9. **Settle a Codex command its turn left running** (QA round 3 RC3-03; codex-bots.md U4, U5).
   Codex 0.162 sends no `item/completed` for an approved command the read-only sandbox refused
   (verify-codex-bots-offline c3), and `CodexAdapterV2` `finalizeCodexTurn` keeps a running command
   after a `completed` turn as background work, so the item reads running for good; a notification
   that fails `effect-codex-app-server`'s schema is dropped with no log (`client.ts`). Draft: "When a
   Codex turn completes, mark an approved command with no `processId` that never got
   `item/completed` as ended (unknown result), and log notifications dropped by the schema check."
   With it, OpenBots drops its `unreported` view status (t3-adapter `itemEndedUnreported`).
10. **Know Codex's `modelNotFound` error info** (fix-codex-modelnotfound; Codex 0.165, openai/codex
   #56445). Codex 0.165 makes a model it can't use a terminal error and reports it as
   `codexErrorInfo: "modelNotFound"` on both the `error` and the `turn/completed` notification. The
   `CodexErrorInfo` unions in `effect-codex-app-server`'s generated schema (`V2ErrorNotification__…`,
   `V2TurnCompletedNotification__…` and the other copies; pins v0.1.1-nightly.20261019.3348 and
   v0.1.4-nightly.20261028.3841 alike) have no such value, and `client.ts` drops a notification that
   fails to decode (`Effect.ignore`), so `CodexAdapterV2` never runs `finalizeCodexTurn`: the run
   reads "Working" for good, and no error item is recorded (on 0.164 the same refusal is one failed
   error item). Draft: "Regenerate the Codex app-server schema for 0.165 (`modelNotFound` in every
   `CodexErrorInfo` union), and decode `codexErrorInfo` leniently (an unknown string kept as the
   code, e.g. `Schema.String` beside the literals) so the next new value can't drop a turn's end;
   log a notification the schema refuses instead of ignoring it." Meanwhile the launcher reads the
   turn's end from the rollout (`control/codexTurnFailures.mjs`: a `task_complete` with
   `codex_error_info: "model_not_found"` for a codex-bots run T3 still has running) and stops the
   run with a reason the adapter reads back as the failed run with T3's error item
   (`t3-adapter/src/codexTurnFailure.ts`). With the fix both go, and codex-honesty-e2e M stays green.
   **The server starts a failed Claude turn again without end** (v0.1.18). Claude Code that refuses to start
   writes its reason as an ordinary `result` before the turn is attached. `ClaudeAdapter.ts` skips only
   "No conversation found" there and offers any other result as a wake, so `ProviderContinuationService`
   starts a turn that fails the same way. Draft: "A `result` from a query that has had no turn, with
   `is_error` and `num_turns` 0, is a failed start and no wake." Meanwhile the launcher stops the chat after
   three such turns (`control/startLoops.mjs`). With the fix that goes, and claude-stale-session-e2e stays green.
