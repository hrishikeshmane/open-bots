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

1. `/usr/local/libexec/openbots` (`ROOT_TOOLS_DIR`), the folder setup's step with sudo makes, only when
   `checkRootToolsDir` passes: root's, writable by nobody else, `bwrap` and `socat` regular files
   (no symlinks) hashing to this release's pin (`prebuiltTools.mjs` `PREBUILT_SANDBOX_TOOLS`).
   Another release's copies are left off, and setup asks for the step again.
2. `<state>/tools/bin`, OpenBots' own recorded tools (`checkToolsBin`: the person's, 0555, the
   sha256 in `sandbox-tools.json`, a recorded bwrap 0.12.0 or newer).
3. The root-owned system dirs, then node's and claude's dirs.

Whatever is found is then tried (`bwrapTrial`, `socatTrial`): the trial must see, from the host,
a command in pid, mount, net and user namespaces of its own, a hidden path hidden and a write to
the read-only root refused. A tool that only prints the right answers fails.

A trial that ran out of time says nothing about the tool. Setup keeps no tool after a failed trial, so
it leaves `<state>/tools/sandbox-check.json` (`noteSandboxCheck`) and `botsSandboxSupport` answers
`timedOut: true` beside `available: false`: setup, `status` and the app then say the check took too
long and to run setup again. Only words come from it; `available` never does, and the next try that
ends any other way removes the note.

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
another one (`openbots tools status`: "Claude Code runs … ahead of it").

It is not OpenBots' pinned build, so `refusedBwrap` judges it: OpenBots' own bytes are known by
their sha256 wherever they are (the tools dir, the root-owned folder) and never asked; a build the
person recorded counts with the version kept beside its hash; anything else is asked
(`bwrap --version`). Older than the floor, or no version to read, it is refused:

- `sandboxSupport` answers `available: false` with `oldClaudeBwrapProblem` and `refusedBwrap`.
- The Bots' settings deny `Bash` and `PowerShell` by name while the sandbox is required
  (`botsPolicy.mjs` `SHELL_TOOLS`, `botsRules.mjs`). This is what stops a command: Claude's own check
  finds such a bwrap usable, so without the deny the session starts and the command runs in it,
  whatever setup says (measured on a 24.04 runner with Ubuntu's 0.9.0). The Bots still answer. As a
  session starts Claude Code still tries that bwrap with `/bin/true` and the whole disk bound in
  place, before any command and with nothing for a Bot to plant.
- The provider pickup looks every 30 seconds: a package update, the step or its undo changes the
  answer, and it writes the settings again. It shuts the shell before it moves the Bots' PATH. The
  shell comes back only when both the PATH built now and the one the server's own settings hold for
  the Bots are right (`refusedOnServerPath`, asked by every write of the Bots' settings, not only
  the pickup's). So between an old bubblewrap appearing and the next look, up to 30 seconds, a
  command can still run in it.
- A conversation already open takes the deny up within seconds: Claude Code watches its settings
  file (`verify:bots-offline` (e-refused-live)). A PATH change ends its process, and the next message
  starts it again. `scripts/qa/refused-bwrap-e2e.ts` shows both through the real server.

What reads the answer, and what each does with it. Only the first and the last three stop a command:

| Reader | What it does when the sandbox isn't ready |
| --- | --- |
| The Bots' settings (`managedRules`) | deny the shell for a refused bwrap; anything else is left to Claude Code (below) |
| `connectorSandboxPolicy` | pauses apps that send, change or delete; reads go on in a read-only grant |
| The rules answerer (`ruleContext`) | saved command rules answer no card; the card waits for a person |
| Setup, `openbots status`, `tools status`, the Sandbox row, the setup screen | words, and an exit code; they stop nothing |
| `botRunBlocker` | words on a run that failed anyway; it never holds a message back |
| Routines, events, handoffs, channels, group chats | don't read it: each starts a session on `claude-bots`, with those same settings (a seat adds denies of its own, never removes one) |
| Codex Bots | their own check: refused like Claude's (`codexRefused`), which stops them all; else a trial (`codexSandboxTrial`), and while that fails only the app refuses to send (below) |
| A Bot's browser (`findSandboxTools`) | runs only in OpenBots' recorded or carried bwrap, else doesn't start |
| Claude Code itself (2.1.352, measured) | no `bwrap` or no `socat`: refuses to start. One that fails, or a temp folder too long: starts, answers, and refuses every command |

One order everywhere, for setup, `openbots status`, `tools status`, the Sandbox row, the setup
screen and a refused run: what blocks and can be fixed first (the old bwrap, with its step), the
refused stage (`NESTED_USERNS_REFUSED`) only when it is what is left (`nestedUsernsRefused`). On
Ubuntu 26.04 both are true at once, and fixing the first ends the second: Ubuntu's profile is for
`/usr/bin/bwrap` alone.

Nothing a Bot's instance can set makes 2.1.352 choose OpenBots' own copy in the person's folder:
`sandbox.bwrapPath` is read from managed settings only, and with `CLAUDE_CODE_MANAGED_SETTINGS_PATH`
naming a folder of the person's that sets it, 2.1.352 still ran `/usr/bin/bwrap` (measured on a
24.04 runner with Ubuntu's 0.9.0; that variable would also replace the machine's own policy folder).
Only a root-owned copy ahead of it, or removing the distribution's package, does.

## Without the settings, nothing starts

The sandbox, the denies and the guard are all in one file, `claude-bots/settings.json`. Without it Claude
Code runs all the same, in no sandbox and with none of our denies. So a check outside that file stops
every turn while it is missing or doesn't hold (`botsGate.mjs`, "the gate"):

- The `claude-bots` instance's launch args are `--settings "<state>/control/bots-gate/gate.json"`. That
  file holds two hooks (`UserPromptSubmit`, and `PreToolUse` on `*`) that run `hook.cjs` beside it.
- The hook lets a call go on only when `settings.json` holds every rule on the launcher's own record of its
  last write (`bots-settings.state.json`, `managed`), is in the folder it was written to, and is the one
  the session started with (`state.json`'s id). It asks the launcher nothing. Its own failure is a stop.
- A file that is right says nothing about what an open session holds. `claude-bots` renamed away for two
  seconds and back is the same folder with the same file, and a chat open meanwhile then ran with no rule
  and no sandbox, for good (2.1.335). So `settings.json` carries a hook too, on the same two events: it
  leaves the call's input as a mark in `bots-gate/marks`. Claude Code runs it only while the session holds
  those settings, and starts it beside the gate's. The gate waits for a mark with exactly the bytes it was
  given itself (they name the session and the call), up to 22 seconds (one left up to 60 seconds before it counts too:
  the gate's own process may be the late one; 10 for a prompt that carries no id), takes it away, and lets the call go
  on. No mark is a stop, and a note (`lapsed`) that has the next look take a new id. A mark is asked for
  only when the launcher's record says the settings leave them (`gateMark`), so an older OpenBots put back
  runs as before; the start of a newer one adds the hook before the server is up.
- The mark names the version of the settings its session holds: a digest of all of them but that hook,
  which carries it. A session can lose sight of the file and keep its rules (the folder moved for 50 ms: it
  never saw a later write), and is stopped by its old version. A version the launcher replaced stays good for
  6 seconds from the write that replaced it, for calls of sessions that haven't read the new one yet.
  The version about to be written goes into `state.json` before the settings, the record after them, so a
  launcher that ends in between stops no session.
- Another hand's edit keeps the hook and its version. Claude Code reads a changed file again after about a
  second (1.9 s at most in what was measured; 0.4 to 0.6 s of it after its own `ConfigChange` hooks, which
  is why those can't say what a session holds). So a call waits until the file has been still for 6
  seconds, and is stopped when that takes over 15. The launcher's own writes need no wait. A session that has
  lost sight of the file misses a hand edit until the pickup's next look (30 s) takes it into the version.
- An edit that drops a deny, the sandbox, one of its paths or hosts, or a hook of ours stops the next call and
  is never taken in as a version.
- An edit that takes away what makes a Bot ask stops the next call too: one of our ask rules gone, a
  connector or computer allow that isn't ours, auto mode no longer off (`cardsHold`). An ask rule gone and the
  send allowed together would run it with no card. An ensure restores exactly these, so the pickup's next
  look does it by itself, with a new id. A connector just granted is never taken for another hand's: the
  version about to be written is in `state.json` before the settings.
- What else of ours an edit changes (the default mode, the MCP allowlist, a shell variable) is in force
  until that look puts it back. The default mode has no effect: the server names each session's mode. What a person adds
  stays theirs, `sandbox.excludedCommands` too: `policy.escapes` names it.
- A Bot folder's own `.claude/settings.json` or `settings.local.json` can't turn the gate off: its
  `disableAllHooks` loses to the one in the launch args, and a hook there that answers "allow" doesn't lift
  the gate's stop (`verify:bots-offline` (gate), with a control).
- Limit: while our settings hold, such an "allow" hook does run calls with no card: a file written outside
  the Bot's folder where no rule names the path, a write inside it, a command in the sandbox. An ask rule
  still asks, and a deny and the sandbox still hold. It is a person's own hook: a Bot can't write its own
  `.claude`, and a bundle can't carry one. A skill's hook counts once a person typed it, a helper's while it
  runs in a trusted folder. Not tried: a plugin a person turned on, hooks added to the shared settings.
- `gate.json` names the Node the launcher runs on. When an update removed that one, the next look names
  another (on the Bots' PATH, else the one `install.sh` brought) and takes a new id, since an open session
  keeps the command it started with. With none, every call stops and the words say to restart or install again.
- A start whose wait for the settings' lock runs out (10 seconds) goes on: the gate stays as the last ensure left
  it, and the looks write later. Where the settings leave no marks yet, `gate.json` is taken away meanwhile, so
  no session starts. A lock names its holder's start, so one left by a killed launcher is known (`lock.mjs`).
- An ensure that finds the settings as it would write them leaves the file alone. A vendor's `claude` may
  lay it out again at each start; the two would take turns otherwise.
- The folder is known by its inode and the time it was made. Whether the disk keeps that time is tried
  when the folder is recorded (its mode set to what it is, which moves the other time); where it doesn't,
  a file made in the folder then stands for it. On ext4 a folder deleted and made again at once mostly has
  the old inode.
- Settings written again reach new sessions only. So an ensure that finds none that hold takes a new id,
  which is also the instance variable `OPEN_BOTS_SETTINGS_ID`: the pickup rewrites the instance, the
  server ends the old sessions, and the next message in a chat starts one with the settings. That write waits
  for a reply that is being written, a minute at most: the new id already stops each further call of it.
- The pickup (every 30 seconds) writes the settings when they are missing or no longer ask as above. One that
  lost a deny, the sandbox or a hook is left alone, the Bots stay stopped, and Set up writes it.
- The server records such a turn as completed, with a notice. `t3-adapter` `gateStop.ts` reads it as the
  failed run it is.
- Codex Bots: `-c default_permissions="openbots"` in the launch args. A `config.toml` without that profile
  starts no session.

It costs about 100 ms a tool call (median, most of it Node starting), measured with a stub model at one and
three chats.

What stays open: the settings taken away between a call's check and the call itself. Claude Code takes
about a second to let settings go, and the call starts within milliseconds of its check. A command that
waited on a card while they went doesn't run: it was to run in the sandbox, and there is none.

## Codex Bots

Codex (0.166.0, measured, and its public source) runs the first `bwrap` on its PATH, whoever owns it,
else its bundled one. It passes over a `bwrap` under the command's own working folder. OpenBots'
recorded tools come first on the instance's PATH, so on Linux x64 a Codex Bot runs OpenBots' build even
with an old one of the distribution's installed. OpenBots carries no build for arm64.

The bundled one is not new enough: the source in Codex's `rust-v0.166.0` tag
(`codex-rs/vendor/bubblewrap`) is upstream 0.11.2, unchanged, and the shipped binary still makes a
folder through an absolute symlink out of the sandbox, which 0.13.1 refuses. It says "bubblewrap built
for Codex" and no version, so `refusedBwrap`'s own rule (unknown is not new enough) covers it. That is
why the words for Codex never say "remove the package".

What a failing check held back before there was a stop: the app's Send, and nothing else. Tried through
the real server: a chat from another client, a routine, an event, a Telegram message and a handoff each
ran their command in the old bubblewrap while the check failed. Group chats take no Codex Bot.

So `codexRefused` (the first `bwrap` on the PATH built now, and on the PATH the server still holds)
does two things. The check fails, with the file, its version and the fix. And the stop goes in, a
folder of the launcher's (`<state>/control/codex-stop`) that is always first on the instance's PATH:

- a `bwrap` that refuses. Codex looks it up for each command, so it holds at once in an open
  conversation. A model can hide it by naming a working folder above it, so it is not enough alone;
- a `codex` that refuses, and a PATH of that folder alone. The pickup writes it to the server, which
  ends the Codex that is running, and no other starts. Every road ends in a failed run.

Turning Codex's shell tool off instead would leave `apply_patch` and `view_image`, which run in the
same bubblewrap (measured). Nothing falls back to no sandbox: the profile denies reads, and with denied
reads Codex runs nothing outside its sandbox. The pickup looks every 30 seconds, so between an old
bubblewrap appearing and the next look a command can still run in it, as with Claude Bots; a start of
OpenBots looks before the server starts. It ends by itself the same way.

While all is well the working folder still matters: a card for a call whose working folder holds the
`bwrap` Codex would run can only be denied (`workdirHidesBwrap`), because Codex would run it in another
(the next one on the PATH, or its bundled one). The folder is the call's `workdir` and, for a patch in a
shell script, its `cd <folder> &&` after that. The card is the right place for this, and enough
(0.166.0, native Codex and a stub model):

- No command runs without a card. Under the chat server's policy ("untrusted") Codex asks about `ls` and
  `cat` too, in every working folder tried (the Bot's, the state root, the tools folder, the home, the
  folder above it, `/usr`, `/usr/local`, `/`), with and without the root-owned copy. Its source has no
  list of commands it runs unasked. `verify:codex-bots-offline` checks it (e3).
- `view_image` raises no card, and always ran in the first `bwrap`, wherever the image was and whatever
  `workdir` was passed: its sandbox uses the session's folder. So does the read of a file before a
  patch's card.
- Accepted past OpenBots' gate (another client of the server could), a command with the state root, the
  tools folder, the home or a folder above it as its working folder does run in the next `bwrap`. With
  the root-owned copy in place that is the root-owned copy.

What is left is that last case. A second layer for it exists and is not there: a `bwrap` that refuses,
right after OpenBots' tools on the PATH, in a folder that shares no parent but `/` with them. Tried in
`/run/user/<uid>` and in `/tmp`, it stopped the command with the home, or the folder above it, as the
working folder, and Codex did not go on to its bundled one. It would be OpenBots' first file outside its
own folders, `/run/user/<uid>` is not on every computer and is emptied when the person signs out, and
anyone on the computer can write in `/tmp`; and it would hold only for a client that already answers
cards without OpenBots' checks. What the case would give a Bot is small: the flaw needs a planted link
where `bwrap` makes a mount point, and a Codex Bot's shell could make no link anywhere tried (its folder,
`/tmp`, its temp folder, the home: all read-only), nor has a patch a way to say one. A link already there
for another reason is not ruled out.

The same card must judge a patch by the files Codex writes (`patchOf`, `patchOperations`): it is read
only in the forms Codex itself takes as a patch, from `cmd` alone, with file lines trimmed as Codex
trims them. Any other form is "unknown", so Deny only.

`node scripts/qa/refused-codex-bwrap-e2e.ts --codex <native binary>` tries every road before, during
(also after a restart) and after; `--without-stop` is the run that shows what the check alone holds.

## The copy step (`--copy-only`)

`sandboxFix` offers `apparmor-setup.sh --copy-only` (id `root-copy`) when a refused bwrap is all that
is wrong, on Linux x64, with AppArmor's user-namespace restriction off or no AppArmor at all: the
same pinned copies in the same root-owned folder, checked against the same sha256, and no profile.
Nothing there holds the copy back, and a profile would (`openbots-sandboxed` withholds the
capabilities Claude's stage needs), so it takes out one this script wrote before. It loosens nothing:
no setting changes, the distribution's bwrap stays for whatever else uses it, and `--remove` takes
the copies away. With the restriction ON it is not offered: AppArmor would refuse a copy without a
profile, and the AppArmor step below is the one that applies. The `ubuntu-stock` workflow's second
job runs it on Ubuntu 24.04 (0.9.0) and 26.04 (0.11.1): refused before, a real Claude Code command in
the copy after, refused again after the undo.

## The version floor

`BWRAP_MIN_VERSION` is 0.12.0: older bubblewrap has CVE-2026-87766 (files bwrap creates while it
sets a sandbox up can follow a symlink out of it, and a Bot plants symlinks in its own folder). A
recorded bwrap below it is refused, and so is any other bwrap below it, or that doesn't say its
version, that Claude Code would run for the Bots' commands (above). A distribution may patch an old
version, and the version alone can't tell: Ubuntu 24.04's `bubblewrap 0.9.0-1ubuntu0.2` patched the
CVE and `0ubuntu0.3` dropped the patch again (a Flatpak regression, LP: #2167621).

What the distributions ship (their public package indexes, read 2026-12-22; source or binary
package version, updates included):

| Release | bubblewrap | Under 0.12.0 |
| --- | --- | --- |
| Debian 11 (oldoldstable) | 0.4.1-3 | yes |
| Debian 12 (oldstable) | 0.8.0-2+deb12u1 | yes |
| Debian 13 (stable) | 0.12.0-1~deb13u1 | no |
| Debian testing and unstable | 0.13.1-1 | no |
| Ubuntu 20.04 | 0.4.0-1ubuntu4.1 | yes |
| Ubuntu 22.04 | 0.6.1-1ubuntu0.3 | yes |
| Ubuntu 24.04 | 0.9.0-1ubuntu0.3 | yes |
| Ubuntu 26.04 | 0.11.1-1ubuntu0.3 | yes |
| Ubuntu "stonking" | 0.12.0-1 | no |
| Ubuntu "tenacious" | 0.13.1-1 | no |
| Fedora 44 | 0.12.0-1.fc44 | no |
| Fedora 45 | 0.12.0-1.fc45, seen in updates-testing only | not confirmed for its stable repository |
| Fedora rawhide | 0.13.1-1.fc46 | no |
| Fedora 42 and 43 | the index gave no answer | not confirmed |
| Arch | 0.13.1-1 | no |

Not confirmed either: which release numbers "stonking" and "tenacious" are, and whether any of the
versions under the floor carries the fix as a patch (they are refused all the same). It matters only
where the package is installed.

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

## Other Bots' folders on a Mac

Seatbelt lets the hidden home win over a Bot's own folder, so on macOS the bots settings re-allow the
projects dir, the rooms root and the Bots' temp root by name. That opens every Bot's folder to every
Bot's shell, and only a deny *below* the allow holds there (an equal path loses to it). So each home
Bot's own `.claude/settings.json` denies its sandbox every other entry of the projects dir and the
rooms root by its resolved path (`control/botFolderSettings.mjs` `otherFolderDenies`); a group
chat's seat has its own list (`control/roomSeats.mjs` `seatDenyPlan`). None on Linux, whose files
`apps/openbots/test/linuxRulesSame.test.mjs` holds byte for byte.

- **Measured** (macOS 15 and 26 on Apple silicon, macOS 15 on Intel, Claude Code 2.1.352): without
  them a home Bot's shell read and listed other Bots' folders and seats; writes were refused already.
- **Still open:** the roots themselves list, so a shell sees the names of Bots and group chats. An
  allow of the roots' children only (`<root>/*`), or one only in the Bot's own file, broke the Bot's
  own folder. The denies stand in the Bot's own file: without that file they are gone.
- **Size.** The profile is one argument of `sandbox-exec`, and macOS takes about 1 MB of arguments
  and environment. With 300 Bots and 200 seats on short paths it was 682 KB for a home Bot (612 KB
  without the denies) and 730 KB for a seat. Every path is in it several times, so long folder paths
  reach the limit with fewer Bots. These denies have a bound of their own
  (`MAX_OTHER_FOLDER_PROFILE_BYTES`, then the folder's lock-down); past macOS's limit every command
  fails with E2BIG and none runs unsandboxed.

Proof: `verify:bots-offline` (ba), with its controls on a Mac; `apps/openbots/test/macBotsApart.test.mjs`.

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

## A Bot folder's own rules, put back

Each Bot and group chat folder's `.claude/settings.json` is all that keeps that Bot out of the other
Bots' shell homes, temp files, task outputs and chats by name (`control/botFolderSettings.mjs`). A Bot
can't write there; a person or another program can. Without the file a Bot's shell reads and writes
another Bot's shell home (`verify:bots-offline` (fr) and `scripts/qa/folder-rules-e2e.ts`, their controls).

**The file.** The launcher's look (`providerPickup.mjs`, every 30 s; `control/botFolderWatch.mjs`)
compares each file's inode, change time and size with what the last ensure recorded
(`control/bot-folders.json`), reads only what differs, and has the ensure write it again when it is
gone, can't be used, or lacks one rule of ours. An edit that keeps ours is no loss. A watch on the
folder asks for that look at once; a new Bot's folder is watched from the launcher's write that made its
file (`server.mjs` `ensure`). An open chat takes the file up by itself in 2 to 3 s (measured,
Claude Code 2.1.335 and 2.1.352). Every ensure and Set up repair the same way: what can't be used (cut,
a link, no file, not readable, over 2 MiB) is moved aside as `settings.json.<why>`, never over an older
copy and never through a link (`control/botFolderRepair.mjs`), and said for a day.

**The folder.** A chat whose `.claude` was moved, deleted or replaced may not see the new files there: on one
Linux computer it never did, also when the same folder was back 50 ms later, on others it did. Started
again it reads them (measured with `--resume`). So a move ends the open Claude chats, of every Bot: they
share one id (`botsGate.mjs endBotSessions`), and the look's one write takes the new one together with
whatever the Bots' own settings needed. A reply under way has up to a minute to finish; the next message
starts the chat again. A move and back leaves the same folder: the watch tells it, or its change time,
which is then later than its modify time until something is made in it.

**Limits.** Three moves of one folder, and ten in all, end the chats within an hour. Past that a program
is at work: the files are still put back, the chats are not ended again, and the app names the folder. A
chat that is open then may go on without the rules, until an hour without a change ends the chats once
more.

**Where no watch tells** (none left, a network disk, a Mac: only Linux on a disk of its own is trusted),
those folders are looked at every 2 s and the launcher's log says so once. There a move and back followed
by a command of that Bot before the next look is not noticed: each command makes something in `.claude`,
and the two times are equal again.

**Cost** (Node 26.12, load 5): a quiet look holds the launcher's thread 0.4 ms at 1 Bot, 1.2 ms at 30
with 8 group chat seats, 3.8 ms at 300 (5.5 ms with 200 seats; the longest seen 6.8 ms).

What the launcher makes or removes itself is no move (`control/freshFolders.mjs`): code that adds
another place where a Bot's or a seat's folder is made or removed marks it there.
Tests: `apps/openbots/test/botFolderWatch.test.mjs`.

## Tests and the proof

- `apps/openbots/test/sandboxAppArmor.test.mjs`: detection, the root folder's checks, the PATH
  order, the script's pins and profile, the setup and status words. Everything is injected.
- `packages/bot-kit/src/readiness/sandboxFix.test.ts`: the Sandbox row and a refused run.
- `.github/workflows/ubuntu-stock.yml`: on a stock Ubuntu 24.04 runner, setup from the package,
  run the printed step exactly, setup again (the sandbox passes, the sysctl is still 1), a nested
  capable namespace inside the sandbox is refused, socat relays bytes out over a bound Unix socket
  with no network inside, then `--remove` and setup names the step again.
  It runs on PRs that touch these files, weekly, and by hand.
