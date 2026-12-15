# Download and start locks: how T3 Code does it, and the OpenBots version

*Research date: 2026-11-09. T3 Code read from the vendored copy in `vendor/t3code` (read-only,
the pin in `t3-pin.json`). Paths under "T3" are relative to `vendor/t3code`; OpenBots paths are
relative to the repo root.*
*Tags: **[C]** confirmed in source or by running it; **[I]** inferred.*

## 0. The answer first

T3 Code has no install framework. Each installer repeats one shape, and the OpenBots fix copies it:

1. **An in-process gate, then a cross-process lock owned by a pid**, recovered when that pid is
   dead (`kill(pid, 0)`), never by age alone. The cloudflared client is the clearest example
   (`packages/shared/src/relayClient.ts:284`, `:522-575`) [C].
2. **Check again after the lock.** The caller that waited finds the first caller's result on disk
   and returns it (`relayClient.ts:621-622`, `AcpRegistrySupport.ts:1452`, `tunnel.ts:477`) [C].
   T3 doesn't pass results between processes. The waiter derives the result from the state on disk.
3. **Stage beside the target, check it, then publish it with one `rename`**
   (`PreviewBrowser.ts:310`: "Staging shares the install root's filesystem so publishing is one
   rename") [C].
4. **Leftovers are judged by evidence the next run can trust.** Codex sweeps staging dirs by
   prefix and a 24 h age (`CodexInstallation.ts:36`, `:770-789`). The speech store deletes every
   partial file with no age check, because the one owner of the dir knows no other download is
   running (`SpeechModelStore.ts:69-74`) [C].

OpenBots already had piece 1's primitive: `apps/openbots/src/lock.mjs` is the same design as
T3's cloudflared lock. It publishes a lock that names its owner in one atomic step, and steals a
lock only from a dead pid. What was missing was using it around Executor's download and sidecar
start, checking again after the lock, and sweeping leftovers under it. Section 4 is what we built.

## 1. What T3 does

### 1.1 Cross-process locks

| Lock | Artifact and acquire | Stale test | Waiter | Citation |
| --- | --- | --- | --- | --- |
| Server single instance | SQLite `BEGIN EXCLUSIVE` on `<state>/server-owner.sqlite`, `busy_timeout = 0` | none needed: the OS frees it "even on SIGKILL" | fails at once, exit 78 | `apps/server/src/serverOwnership.ts:177-182`, `:203` [C] |
| cloudflared install | temp dir `.lock-*` holding an owner file `${pid}-${uuid}`, `rename`d to `<managed>.lock`: "Publish a populated directory atomically, with no ownerless acquisition window" | owner pid dead => remove that owner, `rmdir`; an old ownerless file only after 30 min | 100 × 100 ms, then `install_locked` | `packages/shared/src/relayClient.ts:139-142`, `:522-575` [C] |
| Device tool maintenance | same as cloudflared (`${pid}.${nonce}.json` in a renamed dir) | dead pid | 50 ms polls, 30 s | `apps/server/src/device/deviceToolMaintenance.ts:15-62` [C] |
| SSH device tools | `symlink(token = pid:uuid, lock)` (atomic contents) | dead pid and unchanged owner | up to 10 min | `apps/server/src/device/sshDeviceScript.ts:81-107` [C] |
| SSH remote runtime (shell) | noclobber `printf $$ > lock` | `kill -0` fails => `rm`; an empty lock gets 5 polls of grace | 1 s polls, 360 s | `packages/ssh/src/tunnel.ts:446-476` [C] |
| WSL runtime (shell) | `flock -x 9` | kernel releases on exit | blocks | `apps/desktop/src/wsl/DesktopWslEnvironment.ts:286-289` [C] |
| ACP registry binaries | empty file, flag `wx` | mtime older than 5 min (no pid) | 300 × 100 ms | `packages/provider-acp-registry/src/server/AcpRegistrySupport.ts:551-553`, `:1329-1354` [C] |

Observations:

- **No T3 lock has a heartbeat or a lease** [C]. Staleness is a dead pid, or the OS releasing the
  lock.
- **Age alone can steal from a live holder.** The ACP lock records no pid and goes stale after 5
  minutes, while an install can take longer (`AcpRegistrySupport.ts:553`) [C]. We avoid this.
- **Only server ownership guards against pid reuse.** For an older server that recorded no owner
  id, it compares `ps -o lstart=` with the recorded start time (`serverOwnership.ts:77-106`) [C].
- **Most installers have no cross-process lock at all.** Codex, PreviewBrowser and pinnedRuntime
  rely on there being one server per T3 home, plus unique staging names (`pinnedRuntime.ts:33-34`:
  "Separate layers share one install lock across this process"; `:396-400`: "The install lock only
  covers this process") [C].

### 1.2 Joining work that is already running

- **In-process, a shared result.** PreviewBrowser keeps `idle | installing{Deferred} | installed |
  failed`. Every caller awaits the same `Deferred`, and the install is forked into the service
  scope so it finishes even if every caller stops waiting (`apps/server/src/preview/PreviewBrowser.ts:154-155`,
  `:356-432`) [C].
- **Across processes, a re-check.** After taking the lock, the caller looks for a finished install
  and returns it (`relayClient.ts:621-622`; `AcpRegistrySupport.ts:1452`; `tunnel.ts:477`) [C].
- **Without a lock, accept the winner.** pinnedRuntime and Antigravity treat a failed final rename
  as success when the copy another process published validates (`apps/server/src/cloud/pinnedRuntime.ts:343-385`,
  `apps/server/src/provider/AntigravityInstallation.ts:700-725`) [C].
- **A sidecar is reused when it answers.** The device daemon is reused when `GET /health` answers
  within 2 s, else started; one `startLock` semaphore wraps start, stop and restart
  (`apps/server/src/device/LocalDeviceHost.ts:273`, `:535-566`, `:716-850`) [C].

### 1.3 Atomic installs

- **Codex.** A `.install-*` staging dir in the managed dir. The archive is written with flag `wx`,
  hashed as it streams, size-capped, and its tar listing checked. Then `--version` runs, an
  `.install-complete.json` marker is written with `wx`, and the dir is renamed into place. An
  existing target is re-validated, never overwritten (`apps/server/src/provider/CodexInstallation.ts:500-620`) [C].
- **ACP binaries.** `remove(installRoot)` then `rename(staging, installRoot)` under the lock, so
  nothing is installed for a moment (`AcpRegistrySupport.ts:1579-1580`) [C].
- **pinnedRuntime.** A sentinel file is checked on the fast path; an incomplete version dir is
  removed. Prunes rename a version to `.pruned-<v>` before deleting it, so a half-deleted tree
  never carries a valid sentinel (`pinnedRuntime.ts:276-311`, `:635-640`) [C].

### 1.4 Leftovers from an interrupted run

| Installer | Cleanup | Citation |
| --- | --- | --- |
| Codex | at service start, `.install-*` / `.active-*` older than 24 h ("far older than the 45-minute download cap") | `CodexInstallation.ts:36`, `:770-789` [C] |
| PreviewBrowser | after each install, `.install-*` older than 60 min | `PreviewBrowser.ts:146`, `:324-350` [C] |
| Speech models | at store open, every `*.part`, no age check: "The server already owns this state directory; no download can be active before the store opens" | `apps/server/src/speech/SpeechModelStore.ts:59-74` [C] |
| WSL | under `.prune.lock`, scratch dirs older than 120 min | `DesktopWslEnvironment.ts:351`, `:395-399` [C] |
| pinnedRuntime | none, on purpose: "leave staging directories, symlinks, and unexpected entries untouched" | `pinnedRuntime.ts:648-653` [C] |
| Antigravity, ACP, cloudflared | none | explorer read [C] |

Effect's `makeTempDirectoryScoped` removes its dir when the scope closes, which never happens on
SIGKILL. That is why the sweeps exist [I].

## 2. What OpenBots had (before this change)

- **`apps/openbots/src/lock.mjs`.** This is a crash-safe lock file. It writes `"<pid> <uuid> <iso>"`
  to a private temp file and `link(2)`s it to the lock path, so the lock appears with its owner
  already written, like T3's renamed owner dir. It steals a lock only when the holder's pid is dead
  and the lock is at least 2 s old. It renames the lock aside and puts it back if it changed. A
  lock held by our own pid counts as held. `withLock` / `acquireLock` poll with jitter up to a
  timeout [C].
- **`locked()` in `apps/openbots/bin/openbots.mjs:1188`.** This is `withLock(<run>/start.lock)`
  around the T3 supervisor's `start`, `stop`, `restart` and `reset` [C]. It did not cover Executor.
- **`executorFetch.mjs` `ensureExecutorRuntime`.** This handles the pin and sha256, the shared
  download cache (`downloadExecutorArchive`: a `<sha>.tgz.tmp-<pid>-<ms>` file, then `rename`),
  unpacking into `runtime/.executor-staging-XXXXXX`, the trial run, the stamp, then `rm target` and
  `rename`. It had no lock [C].
- **`control/executorSidecar.mjs` `startSidecar`.** This checks `livePid`, then spawns the
  detached `sidecar.mjs` and writes the pidfile. It had no lock [C].
- **`control/server.mjs` `startTurnOn`.** This already ran one turn-on at a time inside the
  launcher (`turnOn.state === "starting"`), which covers both the boot ensure and
  `POST /v1/executor/turn-on` [C]. `openbots executor start` in another process was not covered.

### 2.1 The gaps, confirmed

1. **Concurrent ensures.** Two ensures each download the archive. Both unpack and publish, and
   the second `rm -rf`s the target the first just published. Two `startSidecar` calls can both
   pass `livePid` and both spawn a sidecar. The second's pidfile hides the first, which then
   runs untracked [C, read; the tests in section 5 reproduce both].
2. **Leftovers.** A stand-in ensure was SIGKILLed mid-download and again mid-check. Then a normal
   ensure ran. Afterwards, `cache/executor/<sha>.tgz.tmp-<pid>-<ms>` and
   `runtime/.executor-staging-zoXP66` were both still there. The cleanup loop skips dot names, and
   the download's `finally` never ran (`/tmp/openbots-locks/scripts/repro-leftovers.mjs`) [C].
   The brief predicted only the staging dir. The cache temp file is a second leftover of the same
   kind.
3. **Off racing a turn-on.** `openbots executor off` could land while a turn-on was downloading.
   The turn-on then started Executor with the config it read before the off [C, read].

## 3. Design choice

Two designs were sketched independently, by Opus and by Fable (`/tmp/openbots-locks/arch/`).
They agreed on the core: reuse `lock.mjs`, treat the re-check under the lock as the join, gate a
start on the config on disk, judge leftovers by evidence, and keep `stop`/`off` from waiting
behind a download. They differed in where the long lock lives.

| | Fable (taken as the base) | Opus |
| --- | --- | --- |
| Long lock | `<state>/executor/run/install.lock`, the whole ensure | `<cache>/executor/<sha>.tgz.lock`, the download only |
| Short lock | `run/sidecar.lock`: start, stop, restart, off | one `run/executor.lock`: setup, unpack, publish, spawn, stop, off |
| Who locks | each exported primitive, once, through one private helper | only `executorCli.mjs`; unlocked primitives elsewhere |
| Pid reuse | none | `ps -o lstart` start-time check |
| Waiter progress | a new `install.json` | derived from the size of the holder's temp file |

We took Fable's shape because it has fewer locks, no lock order between the cache and the state
dir, and a smaller public surface: callers keep calling `ensureExecutorRuntime` and
`startSidecar`. Four ideas came over from the Opus sketch:

- A nested acquire of the same lock throws at once, instead of waiting for itself
  (`AsyncLocalStorage` in `withLock`).
- A waiter's progress is derived from the holder's `.tmp-<pid>-*` size, so there is no new
  progress file.
- A caller that joins a running sidecar also waits for Executor to answer.
- Pid reuse after a reboot is handled, without spawning `ps`. On Linux the lock names its boot
  (`/proc/sys/kernel/random/boot_id`), which no clock change moves. Elsewhere, a lock written
  before `now - os.uptime()` is stale.

We kept T3's choices of no heartbeat and no lease. Unpacking, hashing and the trial block the event
loop for seconds, so a lease could be stolen from a live installer. ACP's 5-minute mtime lock has
exactly that flaw (§1.1).

Rejected:

- One lock across the whole turn-on. `off` would wait up to 30 minutes behind a download.
- A cache lock. It adds a lock order across state dirs. Without it, a prod and a dev state dir
  can each download once.
- SQLite `BEGIN EXCLUSIVE`, which is what T3's server ownership uses. It would be a second lock
  mechanism beside `lock.mjs`, and Node has no `flock`.

## 4. What OpenBots does now

All paths are under `apps/openbots/src/`.

- **`lock.mjs`**:
  - A lock is stale when its holder's pid is dead (as before), or when it was taken before this
    boot. On Linux "before this boot" means a different `boot_id`; elsewhere it means a timestamp
    before `now - uptime`.
  - `withLock` refuses a nested acquire of the same file.
  - Wait timeouts carry the `TIMEOUT` status word.
  - `pidAlive` is exported.
- **`executorFetch.mjs` `ensureExecutorRuntime`**. Every call holds
  `<executorDir>/run/install.lock` and waits up to `INSTALL_WAIT_MS` (30 min download + 5 min).
  Under the lock it does four things, in order:
  1. Removes every `runtime/.executor-staging-*`. Only a lock holder makes one, so each is a
     killed install's.
  2. Removes cache `<sha256>.tgz.tmp-<pid>-<ms>` files whose pid is dead. Another state dir's live
     download keeps its file. (Until 2026-12 a file nothing had written for 35 min went too, even
     with a live pid; that age rule could take a sleeping laptop's live download and was dropped:
     `downloadTemp.mjs`.)
  3. Checks for the installed runtime. That check is the join.
  4. Otherwise installs as before: pins, sha256, unpack from the checked fd, trial, stamp, rename.
     The old-runtime sweep now keeps the dir the last start ran.

  A waiter relays the holder's download percent (99 at most) through `onProgress`, so the web page's
  `turnOn.progress` moves even when the CLI is the one downloading.
- **`control/executorSidecar.mjs`**. `run/sidecar.lock` is taken only in a private
  `withSidecar`.
  - `startSidecar(paths, { runtime, probe, timeoutMs, log })` re-reads `executor.json` under the
    lock. When the config is gone, it returns `declined: "off"`. When a sidecar is live, it joins
    it. Either way it then waits for Executor to answer.
  - `restartSidecar` does a stop and a start in one hold (new allowed origins).
  - `turnOffExecutor` stops the sidecar, removes the config and writes `apps-off.json`, all in one
    hold.
- **Callers**:
  - `turnOnExecutor` returns `declined`, and the control server sets `turnOn` back to idle.
  - `openbots executor start` dies with `EXECUTOR_NOT_SET_UP` when apps were turned off meanwhile.
  - `openbots executor off` calls `turnOffExecutor`.
  - The origin restarts in `executorApps.mjs` and `executorSignIn.mjs` call `restartSidecar`.
- **Unchanged**:
  - the pins and sha256 checks;
  - the crash limit (`sidecar.mjs` `gaveUp`, `appsStartPlan`);
  - `apps-off.json`;
  - a dev launcher never setting apps up;
  - the control server's in-process single flight (`turnOn.state === "starting"`).

## 5. Tests

These are in `apps/openbots/test/executorLocks.test.mjs`, with
`test/fixtures/executor-lock-child.mjs`. Every download is a stand-in served from disk, and the
`executor` is a shell script.

- **Two ensures in one process.** One archive GET, one `installed: true`, the same runtime.
- **Three processes at once.** They meet at a start-time barrier. The result is one archive GET,
  one sidecar (counted from `ps`, not from the pidfile), the same binary and pid for each, and no
  leftovers.
- **Stale locks.**
  - A lock whose holder died is taken at once.
  - A live holder is waited for, and a short wait names it.
  - A lock from before this boot is taken even though its pid is alive.
  - On Linux only (skipped on macOS): a lock with this boot's `boot_id` is held whatever its time
    says.
- **Leftovers.**
  - A run killed mid-download (SIGKILL) and one killed mid-trial leave nothing after the next
    ensure.
  - So do planted leftovers beside an already-installed runtime.
  - A live pid's fresh cache temp file is kept. One nothing has written for 40 minutes is removed.
- **Waiter progress.** The waiter sees the holder's download percent, then joins its install.
- **Sidecar.**
  - Two concurrent starts give one sidecar, started once.
  - `openbots executor off` during a turn-on's download makes the start decline. Nothing runs,
    and `off` holds.
  - A restart and a start at the same time leave one sidecar.
- **Nested acquire.** A nested `withLock` rejects at once, and sibling callers still take turns.

`/tmp/openbots-locks/scripts/repro-leftovers.mjs` reproduces §2.1 item 2. It exits 1 on the old
code and 0 now.

## 6. Left open

- **Linux boot_id test.** It hasn't run, because no Linux machine was available here. The macOS
  path (uptime) is tested.
- **macOS clock jump.** A clock that jumps forward after boot could make a live holder's lock look
  older than the boot. Macs keep an RTC, so this is unlikely [I].
- **Two state dirs, one cache.** A prod and a dev state dir can still each download the archive
  once (accepted).
- **The compat tools.** `compatFetch.mjs` (old glibc, Linux only) keeps its own
  accept-the-winner rename and its `.tmp-<pid>` names, with no sweep.
- **Setup racing off.** `setUpExecutor` at boot sits outside both locks. An `off` landing within
  the same few milliseconds as a boot's first setup can still leave apps on.
- **A waiter whose holder failed** retries the install itself. A deterministic failure, such as a
  bad pin, fails twice.
