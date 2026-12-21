# The Bots' sandbox on Linux

Claude Code runs every Bash command of a Bot inside bubblewrap (`bwrap`) with `socat` relaying its
network proxy. The launcher decides which `bwrap` and `socat` the Bots get and proves they work
before a session may start. The code is `apps/openbots/src/control/sandbox.mjs` (beside it
`sandboxProviderEnv.mjs`, the names in the Bots instances' environment, and `sandboxProbe.mjs`,
the verify suites' check that a Bash command ran in bwrap); the tools
command is `apps/openbots/src/toolsCli.mjs`; the guide for people is
[troubleshooting](../guide/troubleshooting.md) and [the sandbox without root](../guide/sandbox-without-root.md).

## Which tools, in what order

`botsPath` builds the Bots' PATH from nothing, in this order:

1. `/usr/local/libexec/openbots` (`ROOT_TOOLS_DIR`), the AppArmor step's folder, only when
   `checkRootToolsDir` passes: root's, writable by nobody else, `bwrap` and `socat` regular files
   (no symlinks) hashing to this release's pin (`prebuiltTools.mjs` `PREBUILT_SANDBOX_TOOLS`).
   Another release's copies are left off, and setup asks for the step again.
2. `<state>/tools/bin`, OpenBots' own recorded tools (`checkToolsBin`: the person's, 0555, the
   sha256 in `sandbox-tools.json`, a recorded bwrap 0.12.0 or newer).
3. The root-owned system dirs, then node's and claude's dirs.

Whatever is found is then tried (`bwrapTrial`, `socatTrial`): the trial must see, from the host,
a command in pid, mount, net and user namespaces of its own, a hidden path hidden and a write to
the read-only root refused. A tool that only prints the right answers fails.

The trial also asks the one thing Claude Code's sandbox needs inside bwrap: every Bash command
starts through Claude's seccomp stage (its `apply-seccomp`, PID 1 of the sandbox), which makes a
user namespace of its own and needs its capabilities there to set the filter that keeps the command
from making more. So the trial runs `unshare -U true` and then `unshare -Ur true` inside: a
namespace made but its capabilities refused is `NESTED_USERNS_REFUSED`, a WARNING (`sandboxSupport`
keeps the sandbox on: Claude refuses each command itself, so nothing runs unsandboxed, and the Bots
still answer and use their apps; setup, `openbots status` and the Sandbox row say every command
fails, and why); none made at all passes (Claude's stage goes on without one, measured with a user namespace capped at one);
no `unshare` is not judged. Measured on GitHub's runners: refused under Ubuntu 26.04's own profile
for `/usr/bin/bwrap` (`bwrap-userns-restrict`, children as `unpriv_bwrap`) and under the AppArmor
step's `openbots-sandboxed`, where every sandboxed command then failed
"apply-seccomp: write /proc/self/setgroups (nested userns is capability-restricted …)".

## Which bwrap Claude Code runs

Claude Code 2.1.352 and later run the first `bwrap` in a folder root owns on their PATH ahead of
the first one on it when that one is in the person's folders (2.1.345 ran the first one). Measured
with every bwrap process recorded on GitHub's runners: OpenBots' tools dir first and
`/usr/bin/bwrap` after it, 2.1.352 ran `/usr/bin/bwrap`; the AppArmor step's
`/usr/local/libexec/openbots` first, it ran that; no root-owned bwrap, the tools dir's.
`claudeBwrap` names that binary for the Bots' PATH, and `sandboxSupport` tries it too when it is
another one (`openbots tools status`: "Claude Code runs … ahead of it"). It is not OpenBots' pinned
build: below the floor, the sandbox is not offered and setup, status and the Sandbox row say to
update the distribution's package or remove it (nothing OpenBots can install goes ahead of it).
Nothing a Bot's instance can set makes 2.1.352 choose OpenBots' own copy in the person's folder:
`sandbox.bwrapPath` is read from managed settings only, and with `CLAUDE_CODE_MANAGED_SETTINGS_PATH`
naming a folder of the person's that sets it, 2.1.352 still ran `/usr/bin/bwrap` (measured on a
24.04 runner with Ubuntu's 0.9.0; that variable would also replace the machine's own policy folder).
Only a root-owned copy ahead of it (the AppArmor step's folder) or removing the distribution's
package does.

## The version floor

`BWRAP_MIN_VERSION` is 0.12.0: older bubblewrap has CVE-2026-87766 (files bwrap creates while it
sets a sandbox up can follow a symlink out of it, and a Bot plants symlinks in its own folder). A
recorded bwrap below it is refused, and so is any other bwrap below it that Claude Code would run
for the Bots' commands (`oldClaudeBwrapProblem`: since 2.1.352 a root-owned one runs ahead of
OpenBots' build, so the old "a system one is only a warning" covered the real sandbox). Ubuntu 24.04 shows why that warning stays: `bubblewrap 0.9.0-1ubuntu0.2` patched the
CVE and `0ubuntu0.3` dropped the patch again (a Flatpak regression, LP: #2167621).

## AppArmor's user-namespace rule (Ubuntu 23.10 and later)

With `kernel.apparmor_restrict_unprivileged_userns = 1`, a program AppArmor has no profile for is
moved into Ubuntu's `unprivileged_userns` profile when it makes a user namespace, and that profile
denies every capability. bwrap then fails with "setting up uid map: Permission denied" or
"loopback: Failed RTM_NEWADDR". Measured on GitHub's stock Ubuntu 24.04 runner (the
`ubuntu-stock` workflow, first runs on PR #105):

| | Trial |
| --- | --- |
| OpenBots' bwrap 0.13.1, Ubuntu's bwrap 0.9.0, no profile | fails |
| a profile `flags=(unconfined) { userns, }` on the binary | passes, but a nested `unshare -Ur` inside the sandbox works: looser than any other program on Ubuntu |
| the same plus `pix /** -> &unprivileged_userns` | the same: an unconfined profile ignores the transition |
| an allow-all profile for bwrap with `allow pix /** -> &unprivileged_userns` | passes; inside, the label is `openbots-bwrap//&unprivileged_userns` and a nested `unshare -Ur` is refused, BUT a Unix socket bound in from outside refuses `connect` ("Failed name lookup - disconnected path": `unprivileged_userns` has no `attach_disconnected`), which is how Claude Code's sandbox reaches its network proxy |
| children moved (not stacked) into a child profile | bwrap's own exec is refused: "no new privs" (bwrap sets it; only a stack may follow it) |
| children stacked with `openbots-sandboxed`: Ubuntu's `unprivileged_userns` rules, line for line (the workflow diffs them), with `attach_disconnected,mediate_deleted` | passes; the socket relay works; inside, a nested `unshare -Ur`, a mount and a pivot_root are refused (`capable … sys_admin` denials logged for `openbots-sandboxed`), and a control on the same runner with the restriction off shows all three work there |
| any copy of a profiled binary at another path | fails: profiles attach by path |

The launcher's own trial does not connect to a socket from inside, so only the workflow's relay
check catches the fourth row (follow-up: a trial that does).

The last row is what the step installs, and it is not enough for Claude Code: the capabilities it
withholds are the ones Claude's seccomp stage needs inside the sandbox (above), so with the
restriction on every Bot's command still fails after the step (bots-offline 124 of 164 on stock
24.04 with Claude Code 2.1.345 and 2.1.352, 123 of 163 on 26.04). Setup and status now say so. Giving
the stage those capabilities means giving them to a program at a path the person can write (the
`claude` binary), which is the restriction turned off for them: not done.

So the step (`src/control/apparmor/apparmor-setup.sh`, run by the person with `sudo`) installs the
profile of the second-to-last row, for OpenBots' pinned bwrap copied into the root-owned `ROOT_TOOLS_DIR`. Rules it
keeps:

- OpenBots never runs `sudo`, never changes the sysctl and never writes `ROOT_TOOLS_DIR`.
- No profile for a bwrap in the person's own folders: anything they run could put any program at
  that path, which is the restriction turned off for them.
- The script checks each copy's sha256 against the pins in its own text after copying it into
  place (a test keeps those pins equal to `PREBUILT_SANDBOX_TOOLS`), and `--remove` undoes it.

`sandboxFix` decides when to offer it: Linux x64, the sysctl reads 1, and bwrap is missing or fails
its trial with a refusal that rule causes. `botsSandboxSupport` returns it as `fix`; setup
(`sandboxSetupLine`), `openbots status` (`statusBlockers`), `openbots tools` and the launcher's
provider info (`sandbox.fix`, read by bot-kit `sandboxFixOf` into the readiness Sandbox row and
`botRunBlocker`) all print its one `command`.

## The settings' size

Claude Code ignores a settings file over 2 MiB whole, sandbox included, so the launcher never
writes one: past the limit every Bot gets the lock-down (no tools, the sandbox still required), and
a new Bot is refused sooner, at 400 Bots or when the Bots' settings would pass 1.75 MiB. What
grows them is each Bot folder's root files, listed by path because the Linux sandbox skips glob
entries. Details and proof: [bots.md](bots.md) "How many Bots".

## A Bot folder's `.git`

A shell must not make a `.git` in a Bot folder (Claude runs `git` there outside the sandbox at every
session start), so the bots settings write-deny it. On a path that does not exist that deny binds
`/dev/null`, and git 2.56 refuses a `.git` that is no file or directory: every git command run from
the folder failed ("fatal: not a regular file"; git 2.47 ignores it). So the launcher makes `.git`
an empty directory first, as it makes `.claude` (`botFolderSettings.mjs ensureGitStandIn`): no
repository to git, bound read-only by the same deny. Claude then binds its own `.git` denies inside
it and leaves their empty mount points; each ensure takes them out, and a delete treats a root
`.git` holding only empty entries as no checkout. Proof: `verify:bots-offline` (k) and (w) on git
2.47 here and 2.56 on a GitHub runner.

## Tests and the proof

- `apps/openbots/test/sandboxAppArmor.test.mjs`: detection, the root folder's checks, the PATH
  order, the script's pins and profile, the setup and status words. Everything is injected.
- `packages/bot-kit/src/readiness/sandboxFix.test.ts`: the Sandbox row and a refused run.
- `.github/workflows/ubuntu-stock.yml`: on a stock Ubuntu 24.04 runner, setup from the package,
  run the printed step exactly, setup again (the sandbox passes, the sysctl is still 1), a nested
  capable namespace inside the sandbox is refused, socat relays bytes out over a bound Unix socket
  with no network inside, then `--remove` and setup names the step again.
  It runs on PRs that touch these files, weekly, and by hand.
