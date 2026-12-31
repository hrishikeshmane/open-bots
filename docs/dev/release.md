# Releases

How a release is cut, what it holds, how the installer and `openbots update` find it, how the
desktop app is built, and what signing needs. The user's side is
[docs/guide/install.md](../guide/install.md).

## What a release holds

A release is a GitHub release tagged `v<version>`, with these files
(`scripts/release/assets.mjs` `expectedAssets` is the one list; the workflow, `install.sh` and
`openbots update` all use these names):

| File | What |
| --- | --- |
| `openbots-<version>.tgz` | The installable package (`npm run pack`): the launcher, the web app, the server pin. Platform-independent. |
| `install.sh` | The installer as it was at the tag. |
| `OpenBots-<version>-arm64.dmg` | Desktop app, macOS on Apple silicon. |
| `OpenBots-<version>-arm64-mac.zip` | The same app as a zip: what `install.sh --app` takes. |
| `OpenBots-<version>-x86_64.AppImage`, `OpenBots-<version>-amd64.deb` | Desktop app, Linux x64. |
| `OpenBots-<version>-arm64.AppImage`, `OpenBots-<version>-arm64.deb` | Desktop app, Linux arm64. |
| `SHA256SUMS` | The sha256 of every file above, in `sha256sum` format. |

There is no Intel Mac build: the pinned chat server has no `darwin-x64` archive. Nothing is
published to npm.

One version everywhere: `apps/openbots`, `apps/bot-web` and `apps/desktop` share it
(`node scripts/release/assets.mjs --version` fails when they differ). A version with a hyphen
(`0.6.0-alpha.17`) is a prerelease.

## Cutting a release

From a clean checkout of `main`, on a machine that has the private-word list
(`<dev root>/config/private-words.txt`):

```sh
git fetch github && git checkout main && git merge --ff-only github/main
node scripts/release/tag.mjs            # checks, scans, tags v<version>; pushes nothing
git push github v<version>
```

`tag.mjs` refuses unless the checkout is clean, `HEAD` is `github/main`, the three packages share
one version and that tag doesn't exist yet. Then it runs `scan-private.mjs --release`, which fails
without a word list and can't be skipped, and makes an annotated tag whose message records the
scan and the commit it ran on (`Private-Word-Scan: passed on <sha>`). `--dry-run` does everything
but tag.

Pushing the tag starts the `release` workflow, which builds every file and attaches them to a
**draft** release (about 25 minutes). The draft is there before the app was opened on macOS 27, and its
title says how that went ([The draft's title](#the-drafts-title)): wait until the warning there is gone.
Read the draft, download a file or two and try them, then publish it:

```sh
gh release edit v<version> --draft=false
```

Until it is published nothing changes for anyone: a draft has no public files, and the installer
and `openbots update` don't see it. To start over, delete the draft and the tag
(`gh release delete v<version> --cleanup-tag`), fix, bump the version and cut again. A published
release is never replaced: the workflow refuses to upload over one.

To bump the version, change `version` in `apps/openbots/package.json`,
`apps/bot-web/package.json` and `apps/desktop/package.json` (and `apps/desktop/package-lock.json`'s
two copies of it), and the "OpenBots <version>" line in the README, which a test keeps in step. No test keeps the
`--version <version>` install line in step: change it in the README and in
`docs/guide/troubleshooting.md` too.

### Why the scan runs on your machine

`npm run pack -- --publishable` refuses to skip the private-word scan, and CI has no word list:
it is the owner's and never committed. So the workflow can't scan, and it doesn't pretend to. It
packs without `--publishable` (the scan prints SKIPPED there, and the package keeps
`"private": true`, which also stops an accidental `npm publish`), and its first step on a tag is
`node scripts/release/tag.mjs --verify <tag>`: the tag must be annotated, name this version and
record a scan of the commit it points at. A tag made any other way fails the run before anything
is built.

That record is a statement by whoever cut the tag, not a proof. It makes skipping the scan a
deliberate act instead of an accident.

## The release workflow

`.github/workflows/release.yml`, shaped after T3 Code's `release.yml` and `release-desktop.yml`:

| Job | Runs on | What |
| --- | --- | --- |
| `package` | `ubuntu-24.04` | On a tag, checks the tag. Lints `install.sh` (shellcheck, dash). `npm run setup`, `npm run pack -- --build`, then `package-e2e.mjs --only sums,installer,update` on the packed file (`sums` proves the package carries every launcher source file, every kit, every avatar animation and `NOTICES.md`; the server stage they need proves the launcher's browser driver pin is the version the pinned server ships). Uploads the package. |
| `desktop` (three) | `macos-15`, `ubuntu-24.04`, `ubuntu-24.04-arm` | The desktop app for its own architecture, around the package the first job built: unit tests, `scripts/dist.mjs --tarball`, then `scripts/launchCheck.mjs` on the shipped files (the app from the `.dmg`; the AppImage, then the `.deb` installed with apt). |
| `mac-newest` | `xcode-27` (macOS 27) | Opens the `.dmg` the `desktop` job built, on the newest macOS GitHub has. Reads the repo only, since it runs the built app. The draft doesn't wait for it. |
| `assemble` | `ubuntu-24.04` | Gathers everything, checks the set against `expectedAssets`, writes `SHA256SUMS` and the notes. The run's summary lists each file with its size and sha256. |
| `package-more` | `ubuntu-24.04` | Dry runs only, never a tag. The package's stages the first job leaves out: the launcher's suite against the packed launcher, `lifecycle`, `setup`, `run`, `uninstall`, and `cron` for real on the runner's own crontab. |
| `release` | `ubuntu-24.04` | A `v*` tag only. Attaches the checked files to a draft release, titled "NOT opened on macOS 27". May write (`contents: write`). |
| `title` | `ubuntu-24.04` | A `v*` tag only, once `mac-newest` has ended in any way. Changes the draft's title ([below](#the-drafts-title)), nothing else of it, and only a draft that is this run's. The other job that may write. |

Triggers: a `v*` tag (the release), a pull request that touches the release path (a dry run: the
same files, kept on the workflow run for 90 days, no release), a manual run
(`gh workflow run release.yml --ref <branch>`, also a dry run), and a weekly run on `main`
(Wednesdays, a dry run), so a change outside the release path that breaks a release shows within a
week.

Every action is pinned to a full commit, with its version in a comment, in every workflow
(`scripts/test/ci-permissions.test.mjs`). The workflow's token is read-only except in `release` and `title`.
Signing secrets reach a tag or manual run only, never a pull request or the weekly run.

### The draft's title

macOS 27 broke the app once while macOS 15 opened it (#603), so the `.dmg` is opened on both. A machine
with macOS 27 may never come: GitHub cancelled jobs of ours that no machine took after 15 to 18 minutes,
but one for a label it has no image for still waited after an hour. So the draft is made first, and the
title says what is known (`scripts/release/title.mjs`):

| The macOS 27 check | The draft's title | What to do |
| --- | --- | --- |
| Still waiting or running | `OpenBots <version> (NOT opened on macOS 27)` | Wait, or see the next line. |
| Cancelled, or no machine took it | The same | Re-run the job "Open the app on macOS 27" (the title follows), or open the app on such a Mac yourself. |
| Passed | `OpenBots <version>` | Publish when the rest is read. |
| Failed, or hung | `OpenBots <version> (macOS 27 check FAILED, do not publish)`, and the run is red | Fix it and cut a new version. |

If you opened the app yourself, take the warning off before you publish: `gh release edit v<version>
--title "OpenBots <version>"`. The title changes by itself only while the release is a draft, its tag
points at the run's commit and its `SHA256SUMS` is the one the run made.

## The installer

`install.sh` at the repo root, POSIX sh, served from `main` by raw.githubusercontent.com and
attached to each release. Everything runs from `main()`, called on the last line, so a download
that was cut off runs nothing. What it does for a person is in
[the guide](../guide/install.md#the-one-line-installer). For a contributor:

- **Which release.** GitHub's `releases/latest` page (the newest stable one; no API quota), else
  the first non-draft entry of the API's release list (while there are only prereleases), or
  `--version`. GitHub's API answers one address 60 times an hour, and an office shares one: when it
  refuses or doesn't answer, the repository's `releases.atom` names the versions instead. The highest
  one is taken whose `SHA256SUMS` lists the file and whose file is there, since the feed also names
  bare tags and drafts. Every check after the lookup is the same. If the feed gives none either, one
  line says to pass `--version`.
- **Node.** The one the install already runs on, else a `node` on `PATH` that is at least
  `NODE_MIN` (the launcher's `MIN_NODE`, 24.13.1), else `NODE_VERSION` from nodejs.org into
  `<state>/node-runtime/v<version>/`, checked against the sha256 values in the script. Linux x64
  on a glibc older than 2.28 gets the `glibc-217` build from unofficial-builds.nodejs.org. When
  the repo's Node moves (a T3 bump), move `NODE_VERSION` and its four `NODE_SHA256_*` values from
  both sites' `SHASUMS256.txt`.
- **What it runs.** Nothing installed: the package's own `setup` from the staging folder, which
  installs itself (`setup.mjs` `installSelf`). The same version: the installed `setup`. Another
  version: the installed `update <tgz> --sha256 <sum>`, so every 0.6 launcher can be updated by it.
- **Tests only:** `OPEN_BOTS_RELEASE_TEST_BASE_URL=http://127.0.0.1:<port>` points it, and
  `openbots update`, at a copy of the release site on this computer. Anything but that exact form
  is refused. `scripts/qa/release-server.mjs` serves one; `package-e2e.mjs`'s `installer` stage
  uses it ([Testing and QA](qa.md)).

Lint it with `shellcheck -s sh install.sh` and `dash -n install.sh`; the workflow does, with
Ubuntu 24.04's shellcheck 0.9, which notes things newer versions don't.

## `openbots update`

`apps/openbots/src/update.mjs`. `resolveRelease` turns no argument, or a version, into a URL and
the sha256 the release's `SHA256SUMS` lists for it; `fetchRelease` and `runUpdate` (the checks,
the install beside the current version, the restart, the rollback) are unchanged from the
file-and-sha256 form, which still works.

No argument picks the highest version newer than the installed one out of the API's release list:
stable releases only while the installed version is stable, any release while it is a prerelease.
A stable install falls back to `releases/latest` when the list doesn't answer (the API limits
anonymous requests per address).
A prerelease install finds it through `releases.atom` as `install.sh` does (`newestByFeed`).

## The desktop app

`apps/desktop`, Electron, built by `npm run dist` in that folder (`scripts/dist.mjs`) for the OS
it runs on. Its header lists the options; a release build is
`node scripts/dist.mjs --tarball <openbots-<version>.tgz> --arch <x64|arm64>`.

- **What it carries.** The launcher package, unpacked into its resources as `openbots/`, and the
  chat server archive that package pins for the target as `server/<archive>`. `dist.mjs` takes
  the archive from `OPEN_BOTS_SERVER_ARCHIVE`, the download cache or a download, and checks it
  against the pin. At first run the app passes it to setup as `--server-archive`
  (`src/firstRun.mjs` `bundledServerArchive`), and the launcher checks it again. So a first open
  downloads nothing for the server. That is most of the app's size (about 300 MB on Linux).
- **Linux.** An AppImage and a `.deb`. The binary is `openbots-desktop` (`/opt/OpenBots/`), never
  `openbots`, which is the command's name. `scripts/afterPack.cjs` removes group and world write
  bits Electron's zip can carry.
- **An AppImage's runtime.** An AppImage runs from a mount that goes when the app does, and the
  launcher outlives the app. So the app unpacks itself once per version into
  `<data home>/openbots/runtime/<version>/` and runs the launcher from there (`src/appImage.mjs`).
  It writes its own applications-menu entry, and removes an older version's copy once no process
  runs from it.
- **macOS.** A `.dmg` and a `.zip`. Without a certificate the app is signed ad hoc by
  `scripts/afterPack.cjs` (`scripts/distConfig.mjs` sets `identity: null`, so electron-builder
  signs nothing; its own ad hoc path is skipped on a pull request's build, which leaves a bundle
  Apple silicon refuses as damaged). The bundle is sealed, so it opens, and macOS asks once
  before opening a downloaded copy.
- **Always on.** The app's first run passes setup `--service-later` (`src/firstRun.mjs`
  `SETUP_ARGS`; for the app only, so not in `openbots --help` or the user guide): no service now,
  and, unlike a typed `--no-service`, no "no" kept in `install.json` (`serviceOff`), so Settings ›
  Computer reads Off with its switch and a later `openbots setup` installs the service by default
  (D64). The app doesn't install it itself until a service on the app's own binary has run on a
  real Mac and a real Linux desktop. What that service runs: `<state>/node/bin/node` (the node
  shim, `install.mjs` `writeNodeShim`: `ELECTRON_RUN_AS_NODE=1 exec <the app's binary>`, written
  again by every launcher run on the app, so it follows the app) on
  `<state>/app/current/bin/openbots.mjs run`; an AppImage's binary there is its unpacked copy,
  never its mount. `serviceCli.mjs` `serviceNodeProblem` refuses a service the app's binary can't
  run after a restart (no shim, a disk image, a translocated copy, an AppImage mount).
- **Launch check.** `node scripts/launchCheck.mjs --executable <the app>` opens a packaged app on
  a throwaway state dir and private ports, waits for its window to connect to the server, checks
  that setup ran from the bundled archive and that nothing downloaded it, that what the app
  installed holds `NOTICES.md` and every avatar animation, quits the app and checks OpenBots
  still answers. The state folder is one only this user can change, so the launcher opens its
  private door ([control-api.md](control-api.md)): the check opens the app once more as a new one
  and sees it ask for its pairing through that door, and the command pair over the port when
  there is none. `--starts N` then restarts the launcher N times in a row (a start that loses its
  own supervisor fails here), and `--browser` fetches the browser a Bot's computer runs with the
  launcher the app installed: `openbots tools install` on Linux, the packaged installer itself on
  a Mac (no Bot browser there yet), each the pinned archive for that system. The app's own binary
  copies the chats' database this run made and puts it back (`scripts/lib/chatsTrial.mjs`), so an
  Electron without SQLite fails here. Last, always on with
  the app closed, in a throwaway HOME: the first run kept no "no"; on Linux the supervisor the
  app started hands services the node shim (`/proc/<pid>/environ`), `openbots service install`
  writes the unit and `scripts/qa/fake-systemctl.mjs` starts its ExecStart, which must run
  OpenBots on the app's binary, stop on SIGTERM, and be removed by `service uninstall`; on macOS
  the login item's ProgramArguments (`openbots service show`) are run by hand with launchd's
  environment and must start OpenBots, and `openbots stop` must stop them. Never the runner's own
  service manager. Linux needs a display: `xvfb-run -a node scripts/launchCheck.mjs …`.
- **Beyond "it opened" (Linux).** `always-on.yml`'s desktop job builds the AppImage and the deb.
  It runs the launch check on each with three more flags, under
  `dbus-run-session -- xvfb-run -a`:
  - `--second-instance`: a second launch exits 0 and leaves one app with one window.
  - `--deep-link`: `openbots://settings` on a second launch opens Settings in the first window.
    Then `xdg-open openbots://settings/general` reaches the same window, which proves the scheme's
    handler is the app's desktop entry: the AppImage's own `openbots.desktop`, or the deb's
    `openbots-desktop.desktop`.
  - `--tray`: the tray icon registers with a StatusNotifier watcher, a stand-in for a panel's
    (`scripts/sniWatcher.py`, PyGObject). Its menu, read over `com.canonical.dbusmenu`, has the
    app's items, and clicking "Quit, Keep Bots Running" there quits the app.

  The job lets Chromium's own sandbox run
  (`kernel.apparmor_restrict_unprivileged_userns=0`), because a launch that `xdg-open` starts
  has no `--no-sandbox`.

  Not shown: a real panel drawing the icon, a window manager's focus (xvfb has none, so "focuses
  the first" is seen only as the first window taking the link), and `xdg-open` with a path that
  has a space (generic `xdg-open` can't run a quoted `Exec`; GNOME's and KDE's openers can). The
  release workflow's desktop step is unchanged. To run the same checks on every build, its Linux
  step's two launch checks take the three flags under `dbus-run-session --`, with `xdg-utils`,
  `python3-gi` and `dbus` installed and the sysctl above.

Building the Linux app needs glibc 2.28 or newer and, for the `.deb`, `ar` (binutils). On an older
host build it in a container: Ubuntu 24.04 with Node, `xvfb`, `binutils`, `libatomic1` and the
libraries the `.deb` depends on is enough to build and to run the launch check.

## macOS signing

Not set up: the owner needs an Apple Developer Program membership first. When these exist, add
them as repository secrets and the next release is signed and notarized. No workflow change.

| Secret | What it is | Where it comes from |
| --- | --- | --- |
| `CSC_LINK` | A "Developer ID Application" certificate with its private key, as a `.p12` file, base64-encoded | developer.apple.com, Certificates. Export it from Keychain Access as `.p12`, then `base64 -i cert.p12` |
| `CSC_KEY_PASSWORD` | The password set when exporting the `.p12` | You choose it at export |
| `APPLE_API_KEY` | The contents of an App Store Connect API key file (`AuthKey_<id>.p8`) | App Store Connect, Users and Access, Integrations, Team Keys. Role: Developer. Downloadable once |
| `APPLE_API_KEY_ID` | That key's ID (10 characters) | The same page |
| `APPLE_API_ISSUER` | The issuer ID (a UUID) | The top of the same page |

With `CSC_LINK` set, electron-builder signs with the certificate and turns on the hardened
runtime; with the three `APPLE_API_*` values it also notarizes. The workflow's macOS job prints
the signature it made (`codesign -dv`). The notes `assets.mjs` writes and the guide's
"Open it on a Mac" still describe the unsigned step: remove it from both once a signed release is out.

## Proving a change to the release path

- `node scripts/qa/package-e2e.mjs --only installer,update`: `install.sh` and `openbots update`
  against a local copy of the release site ([Testing and QA](qa.md)).
- `node --test scripts/test/release.test.mjs`: the file list, the tag record, the workflow's
  rules (pinned actions, the two writing jobs, a draft, secrets kept from pull requests and the weekly run).
- `node --test scripts/test/release-title.test.mjs`: the draft's title for each way the macOS 27 check
  can end, against a stand-in for GitHub's API.
- `cd apps/desktop && npm test`: the build config, the AppImage's runtime and menu entry, the
  bundled server.
- The `release` workflow's dry run on your pull request: the only place the macOS and arm64
  builds are built and opened.
