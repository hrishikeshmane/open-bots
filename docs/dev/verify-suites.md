# Verify suites

The `verify:*` checks that prove a Bot session's sandbox and permissions hold against the real Claude and Codex binaries. Most run offline, with no model call. Rerun the matching one after a Claude, Codex or T3 update.

The offline suites (`verify:bots-offline`, `verify:codex-bots-offline`, `verify:computer-offline`, `verify:rooms-offline`) reach listeners on this machine only, so they never use the caller's proxy: started with `HTTP(S)_PROXY`, `ALL_PROXY`, `NO_PROXY` (either case) or Node's proxy switch (`NODE_USE_ENV_PROXY=1`, `--use-env-proxy`) set, the first header line names what was removed and the suite runs again without them. (Under Node's switch with no loopback in `NO_PROXY`, the bots suite's own (n) probe of the sandbox proxy was refused by Node before it was sent, and the check reported nothing; a probe that cannot be sent now answers with why.)

## Before you read a number

Read a run's header first: the Claude Code and Codex it found (their versions and paths), the
browser, and the sandbox (`sandbox: bubblewrap from <dir>`, or that the sandboxed checks are
skipped). Then the summary's counts: ran, passed, failed, not applicable, skipped. A check that is
N/A describes the machine and can never run there (a `$HOME` that is not a symlink, macOS for a
Linux mechanism); a SKIP names something you can supply. A run with a SKIP is not a pass.

- **The sandbox tools.** On Linux the suites take bubblewrap and socat from `<dir>/bwrap` and
  `<dir>/socat` and check them against `sandbox-tools.json` in `<dir>`'s parent, as the launcher
  does (`control/sandbox.mjs` `checkToolsBin`): without that file the tools are refused. The default
  `<dir>` is `<OPEN_BOTS_DEV_DIR>/tools/bin`; `npm run openbots -- tools install` puts both there.
  `verify:computer-offline` reads only that default. A copy of the folder works when the manifest
  comes with it.
- **The same binaries every run.** Pass `--claude <native binary>` and `--codex <native binary>`
  (the suites that take them) so two runs compare the same Claude Code and Codex. A wrapper or an
  older binary earlier on `PATH` can fail checks that the binary the launcher runs passes.
- **A short `OPEN_BOTS_DEV_DIR`.** A Bot's temp root must fit a Unix socket path; a long one fails
  with "Failed to create bridge sockets".
- **The scratch host outside your home.** bots-offline, rooms-offline and mcp-pins make their
  scratch host in the temp folder unless that is inside your home (then `/tmp`; when both are, they
  exit 2 and ask for a `TMPDIR` outside it), and their header says where (`scratch host under <dir>,
  outside the home (<home>)`), since a session there would read your own `~/.claude`
  (`scripts/lib/nativeClaude.mjs` `scratchBaseOutsideHome`). computer-offline makes it under
  `<OPEN_BOTS_DEV_DIR>/scratch` (Codex refuses its helpers in a `CODEX_HOME` under `/tmp`).
  codex-bots-offline makes it under `<OPEN_BOTS_DEV_DIR>/scratch` too, or under `--scratch <dir>`,
  and exits 2 when the dev root's scratch would be inside an OpenBots install
  (`scripts/lib/codexOffline.mjs` `codexScratchBase`). Pass `--scratch` with a folder of your own.
- **Your own ports.** `verify:bots-offline -- --ports <from>-<to>` puts its listeners in that range;
  `verify:computer-offline` takes `--fixture-port`, `--canary-port`, `--debug-port`, `--codex-port`
  and `--api-port`.

Where they run on their own: the nightly workflow (`.github/workflows/e2e-nightly.yml`) runs all
five on a Linux runner (job `safety`) and bots-offline, rooms-offline and mcp-pins on a macOS
runner too (job `safety-mac`, Apple silicon), where a Bot's shell runs under Seatbelt instead of
bubblewrap: a rule that holds under one sandbox is not proven under the other. computer-offline and
codex-bots-offline test Linux mechanisms (the browser box; Codex's `unshare` and bubblewrap) and
run on Linux only. [qa.md](qa.md#the-offline-safety-suites-scriptsverify-mjs) has how.

What each one exits (read from the scripts):

| Suite | 0 | 1 | 2 |
| --- | --- | --- | --- |
| `verify:bots-offline` | every check ran and passed | a check failed. A run without sandbox tools lands here: every session that requires the sandbox refuses to start | no check failed but some were skipped (it prints `NOT A PASS`); or no native Claude; or a Mac without Apple's command line tools (`N/A on this Mac, not a pass`: the checks run git and python3 in a Bot's shell); or the temp folder and `/tmp` both inside the home |
| `verify:computer-offline` | every check ran and passed | a check failed, or a port it may not use | no check failed but some were skipped (no Claude, no Codex, no sandbox tools in `<OPEN_BOTS_DEV_DIR>/tools/bin`); or the Bot's browser can't run here at all (not Linux, no headless shell, no box tools) |
| `verify:rooms-offline` | every check passed | a check failed | no native Claude; no sandbox tools in `--tools` (Linux) or no Seatbelt (macOS); the temp folder and `/tmp` both inside the home; or a `TMPDIR` too long for a Bot's temp root |
| `verify:codex-bots-offline` | every check passed | a check failed, or none ran | not Linux; no native Codex; `unshare -Urn` does not work; or its scratch would be inside an OpenBots install |
| `verify:mcp-pins` | every check passed | a check failed | no native Claude, or the temp folder and `/tmp` both inside the home |

The one failure they try again: bubblewrap now and then cannot mount a sandbox's root ("bwrap:
Can't bind mount / on /: … Operation not permitted"; FOUNDATION §5a: it comes in bursts while other
sandboxed work runs on the machine). bots-offline, rooms-offline and computer-offline's Claude
sessions run that session again after 1 s, then 3 s, from one helper (`scripts/lib/bwrapRetry.mjs`),
each retry printed with the call that hit it; a session still not set up after its retries fails
every check made on it. A check that something was not read reads every try, the ones set aside
too, and a check about a refused shell also needs that shell to have run (its `*-RAN-42` line) or
Claude to have refused the command: a shell that never started read nothing. codex-bots-offline,
and computer-offline for a Codex request (a thread's start or resume, a turn), run it again when it
failed with that error before the stub model saw anything (`codexOffline.mjs` `retryBwrapMount`),
print `NOTE … tried again`, and count the retries in the last line. Any other error, or the same one
a third time, stays a failure.

No Claude session in bots-offline, rooms-offline or mcp-pins starts on settings Claude would
ignore: a session given anything but its settings object (or `null`, for one with its own config
dir) throws, and so does a settings file that does not read back as the JSON written
(`scripts/lib/offlineSandbox.mjs` `writeSessionSettings`). A forgotten argument once wrote the text
"undefined" and ran sessions with no sandbox. A check whose claim needs the sandbox ("the sandbox
refuses X") proves it was on: in bots-offline it passes `witness: true` to `session()`
(`scripts/lib/botsOffline/harness.mjs`; with `tools` only, anything else throws), which adds one
more Bash call, last, that writes into the control dir no sandboxed shell may write
(`scripts/lib/offlineSandbox.mjs` `sandboxWitness`), and reads `run.sandboxProblem`: `null` when that
write was refused, else "ran without a sandbox" (the write landed) or "its sandbox witness never
answered". The witness's own result is left out of the tool results a check reads. Any new
sandboxed check does both. A check reads only the transcripts its own session made (`run.fresh`),
never every transcript in the folder: a control once read the session before it and passed for the
wrong reason.

## Suites

### `npm run verify:bots-permissions`

ONE real Haiku turn on the bots provider instance proving its deny/ask rules bind and that only allowlisted MCP servers reach the session (check d, from the session transcript), that Bash runs in the sandbox (e: it accepts exactly one card, `ps -e -o pid,comm`) and that no host rules load and no skill is listed (f). Runs `verify:bots-offline` first (a failure stops it before the model call; it settles a (b) the model skipped). Runs only when T3 reports the instance authenticated (login, API key or inherited Bedrock) and the required sandbox is available (`-- --allow-unsandboxed` opts out for that run); otherwise exits 2 without a model call.

### `npm run verify:bots-offline [-- --claude <native binary>] [--tools <dir>] [--ports <from>-<to>] [--json] [--keep]`

OFFLINE (the native Claude binary, a local stub API that streams tool calls, a scratch host whose `$HOME` is a symlink): a plain sandboxed Bash command exits 0 with no error in a T3-style session with the temp root under the user's home (control: the typed spelling of a symlinked home ends every command "Exit code 1 … cwd-<id>") (a), "Allow edits this session" holds with Claude in the mode the answers leave it, as the pinned server does (it stays "default"; later writes in the folder allowed by the grant, a write outside asks, a persona file denied, Revoke asks again, a write outside asks right after the grant answered a sensitive in-folder card; controls: without the grant it asks every turn, the click sent as Allow this session leaves Claude not asking after Revoke, and a grant answering Allow this session lets outside writes through) (h), an Edit of AGENTS.md is denied over a blanket allow, and so is a Write to a case variant (`agents.md`, `.CLAUDE/…`: Claude's rules ignore case), in any letter case (b-case: `agents.md`, `.CLAUDE/`), Bash runs in bubblewrap with `<state>/tools/bin` first on PATH, or with the AppArmor step's root-owned `/usr/local/libexec/openbots` first where it holds this release's pinned tools (stock Ubuntu 23.10+; taken by the launcher's own `checkRootToolsDir`, never copied: AppArmor lets only that path's bwrap through) (a required sandbox refuses to start without it), only the Bot folder's memory and no host skill load (and they do leak without the two keys), a planted `git` never runs, a sandboxed shell can't write or plant a Bot folder's persona files, `CLAUDE.local.md`, `.mcp.json`, the other files Claude loads from a project folder, `.claude/`, `.openbots/` or `.git/` (literal paths per folder) but can write an ordinary file, memory and skills planted in a subfolder don't load, a skill a shell plants in a subfolder mid-session (with `allowed-tools` and a hook) can't make Bash skip its approval card or run the hook (controls: with the Skill tool on it does both; a Claude that refuses skills below the folder it started in by itself, as 2.1.335 and later do and say in their debug log, gets the nested-skill control as N/A with that reason, its fixture shown to load at a folder's root, and the skill checks and their controls run on the same skill at the Bot folder's root, `s-root`) while "Allow this session" still works for Bash and file edits (control: bare asks break it), nested agents, commands, output styles, workflows, settings and `.mcp.json` planted below the root don't load (control: at the root they do), the host's agent definitions are denied by name (deep, through links; an unnameable one or an unreadable frontmatter turns the Agent and Workflow tools off, checked against Claude's own listing), no Cron, wakeup or cross-session message tool exists in a session (a message cannot reach another Bot's session or another config dir's), and this machine (127.0.0.1, localhost, 0.0.0.0, [::1], [::]) is refused to a sandboxed `curl`, by the sandbox's proxy and to WebFetch; no background Bash, background subagent, over-long command or workflow gives a Bot a turn of its own (g); of a stub `t3-code` with every pinned T3 tool only the allowed and asked ones are offered and a denied read never reaches it, and every T3 guard group's `VERIFY_CASES` come out as they say (c); a wrapper's model keys and output style are owned and an unlisted model is shown to be silently replaced (o); a fake `~/.codex/auth.json`, `$CODEX_HOME`, `~/.git-credentials`, gcloud, cargo and Azure credentials, the dirs in `$OPEN_BOTS_SECRET_DIRS` and Claude's per-project cache are unreadable to a sandboxed shell and the Read tool under both `$HOME` spellings of the user's home and of the dedicated `$HOME` every session runs with (r; a file of no credential name in the gcloud and Azure folders too, so the folder deny is what binds; Claude 2.1.345 and later hide some credential folders of their own `$HOME` themselves, the dedicated `$HOME`'s gcloud and Azure here: the control counts a file apart only when the sandbox's own debug output names a read deny over it that the run's settings do not have); with the dedicated `$HOME` the user's whole home stays hidden from a sandboxed shell while the Bot folder works (r-home); each Bot shell has its own writable `$HOME` and `$TMPDIR` under `<state>/bot-tmp`, node/npm/npx/git run with the home hidden, and neither another Bot's temp dir nor the user's Claude temp dir (a task output in each) reads or lists, and a delete removes its temp dir, and it cannot write into another Bot's shell home (k); a Bot command's shells (the next command, a zsh, bash or sh it starts) source no startup file the Bot planted in its shell home, and an approved `dangerouslyDisableSandbox` command still runs sandboxed (rc, control: without the ZDOTDIR, BASH_ENV and ENV pins a nested zsh runs the planted `.zshenv`); every Bash command starts in the Bot folder, so an approved `cd notes` doesn't move a later relative write (sr-cwd, control: without CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR it does); with 5,200 transcripts and more temp entries than the per-Bot cap a Bot command still runs, the transcript globs back or no cap and it fails on bwrap's argument limit (q); Claude reads a settings file of exactly 2,097,152 bytes and ignores one byte more whole (size-limit: the day Claude changes it, this fails); a host just past that bound gets the lock-down, which Claude reads, and a Bot session there is offered no tool and its forced Bash, Read and Write never run (size-lock; control: the full settings written as they are are ignored and the same Bash reads another Bot's MEMORY.md); under the last resort (the constant lock-down when even the minimal one does not fit) nothing of the host's reaches the model request, no memory or rules from the Bot folders' parents, no host skill, no host hook (size-lock-context; controls: without its Read deny and memory excludes the host's memory loads, the excludes alone keep it out, and with the Read deny alone the bots dir's own rules load; with the Skill tool open the skill is listed; the full settings run a wrapper's hook); a sandboxed shell can't make a repository in a Bot folder (`git init`) or write into its `.git` (objects, HEAD, config, hooks) or the git files at its root, by git or by python, and on macOS Seatbelt refuses the paths below the denied `.git` too (git-dir; control: without those denies some of the writes land); a Bot folder's own rules, lost under an open chat and put back by the launcher's look, keep that chat out of another Bot's shell home again, and one whose `.claude` was moved once it is started again, for a Bot and a group chat's Bot (fr; controls: after each loss, and started again without the rules, the same command reads and writes there); no placeholder appears at an absent denied path (z); each with controls. A call or session that bwrap could not mount (FOUNDATION §5a) is tried again after 1 s, then 3 s, and named in a NOTE line; when it still fails, every check on that session fails. `--keep` keeps the scratch host with a debug log and the sandbox's output per session. `--json` prints `{ ok, skipped, claude, checks, notApplicable }` on stdout and the progress on stderr (`verify:bots-permissions` reads it). On Linux without the sandbox tools the header says the sandboxed checks are skipped; the sessions that require the sandbox then refuse to start, so their checks fail and the run exits 1, not 2. Its (gate) group: with the instance's launch args no turn reaches the model while the settings are gone, cut or lack a rule, and a Bot can't change them or the gate (sandbox.md, "Without the settings, nothing starts").

Where its code is: `scripts/verify-bots-offline.mjs` is the entry (its header lists every check; the
summary and the exit code are its own). Its parts are in `scripts/lib/botsOffline/`, and each runs once
when the entry imports it, in this order: `setup.mjs` (the caller's proxy, the arguments, the SKIP
counter, the Mac and Claude preconditions), `host.mjs` (the scratch host and its bots settings) and
`harness.mjs` (the stub API, the `session` helper, `check` and `na`). Then `checks/<group>.mjs`, one
file per group of checks, imported one after another inside one `try`, so the checks run and print
in the same order as before. A new check goes in its group's file: each file's first line names its
checks and what they cover ((a) and (xc) in `shell.mjs`, (r) in `secrets.mjs`, the size checks in
`sizeLimit.mjs`), so `head -n 1 scripts/lib/botsOffline/checks/*.mjs` finds the group. A check that
fits none goes in a new file under `checks/`, imported where it belongs in the entry's list. A value
one group hands a later one is an `export` there and an import here. A sandboxed check passes
`witness: true` and reads `run.sandboxProblem`, and reads `run.fresh` for its own transcripts
([Before you read a number](#before-you-read-a-number)).

### `npm run verify:codex-bots-offline`

OFFLINE (the native Codex binary (`$OPEN_BOTS_CODEX_NATIVE` as a hint: stale, its newest sibling version or what the wrapper runs, said on stderr; else the one a wrapper `codex` on PATH is seen to run: paths.mjs `wrappedNativeBinary` follows a `#!` script's last `exec` or a tool manager's `<prefix>/bin/codex` → `<prefix>/tools/codex/<version>/codex`, newest first; the launcher's `resolveCodex` and verify gate find it the same way), loopback stubs for the Responses API, ChatGPT backend and T3's MCP, a scratch host under `<dev root>/scratch` (`OPEN_BOTS_DEV_DIR`, else `~/opne-bots-dev`; never inside an install such as `~/.openbots` unless `--scratch <dir>` names it; removed after the run), every Codex process inside `unshare -Urn`): the generated `codex-bots` config end to end, each check with a control: the person's own sign-in, linked into CODEX_HOME, refused by every spelling and while Codex replaces the file (r3), and refreshed through the link as one login (l1), read denies (both `$HOME` spellings, `view_image`, `apply_patch`; browser profiles and shell histories too), another Bot's folder denied (x1-sibling: each Bot folder's own `.codex/config.toml`), resolved deny spellings, no network or Unix sockets, a clean env (no `~/.zshenv` export), only the Bot's AGENTS.md (no host skills, no ancestor; a skill counts as loaded by its description or its `SKILL.md` path, since Codex 0.177 lists skills by name and path only), trust, `--strict-config`, a wrapper's rewrites beaten by the launch args (s2 runs the wrapper under a HOME of its own with only the pointers in `$OPEN_BOTS_HOME_POINTERS`, as a Bot's session does; the header says which, and a wrapper that cannot start there fails s2 with a NOTE naming the host cause), no ChatGPT apps, the built PATH, a hand-added MCP server dropped, a planted `.codex/` caught, the escalation gate (e1, e2: the session cache keeps the escalation bit), writeStdin Deny only, file-change paths from the rollout (w2; w3: a new folder made by the launcher on the accept, RC4-01; w4: a patch after a `cd`, with an indented file line or beside another argument is judged by where Codex writes it, and the control shows each landing there; and w2-link: the Bot folder through a symlinked home, typed and resolved spellings), that no command runs unasked, `ls` and `cat` included, in any working folder (e3), which approved commands Codex closes (c3, info: not one its read-only sandbox refused), what the launcher reads back for them (c4: the refused write's exit code and error, both files of a two-file patch), T3's own tools (m1), and a command's own `$TMPDIR` with the user's Claude temp dir and the claude-bots' temp root unreadable (k1). A session Codex could not start because bwrap failed to mount is tried once more. 67 checks with a wrapper `codex` on PATH, 63 without (s2 then has nothing to run), about a minute. Rerun after a Codex update. A passing run stamps `control/codex-verified.json` (the binary's path, inode, size and sha256) in the dev root (`$OPEN_BOTS_DEV_DIR`, else `~/opne-bots-dev`) when its `control/` folder already exists, so a dev stack offers Allow this session for that Codex and no other. It writes nothing in an install by itself: an install at `~/.openbots` that exists is named on stderr as not stamped. To stamp your own install, name it: `npm run verify:codex-bots-offline -- --stamp-root ~/.openbots` (or run with `OPEN_BOTS_HOME` set to it); its `control/` folder must exist (it does once OpenBots has started). A dev root inside the install is stamped only the same way. `codex-bots-stub-e2e` copies the dev root's stamp into its scratch stack and skips (exit 2) until a run has stamped the Codex it finds: a tool manager that updates Codex makes the stamp name a binary that is gone. `--no-stamp` stamps nothing. (s3): a `config.toml` without our permission profile starts no session.

### `npm run verify:mcp-pins [-- --claude <native binary>]`

OFFLINE (no model call: a scratch config dir, a local stub instead of the Anthropic API, Bedrock and Vertex off, stub MCP servers): the native Claude binary (`--claude`, else PATH or Claude's installer under `~/.local/share/claude/versions`; a wrapper `claude` is refused) against the pins the bots settings write while connectors are installed. `t3-code` (http) connects; a remote or differently-launched `connectors` does not; Claude passes `CLAUDE_CONFIG_DIR` to stdio servers; with every pin dropped nothing starts by name. Rerun after a Claude update.

### `npm run verify:computer-offline [-- --claude <native binary>] [--codex <native binary>] [--keep]`

OFFLINE, driven by the script with no model (docs/hld/computer-use.md): what a Bot's own browser promises, each check with a control that comes out the other way. Loopback, this host's addresses, private ranges and reserved ports are refused from the Bot's browser; it has no TCP debug port; its renderers run under seccomp; one Bot's cookies never reach another; the run file and quarantined downloads are refused to the Bot's shell and Read tool; the confirm round trip holds; T3's own browser tools stay denied; native Codex sees the computer's tools only while it is on (and after T3's session restart); "Allow for this site" rules, downloads, the Public Suffix List and Off. Off's checks read the tools each request to the stub offers from its `tools` and from the deferred tools its text names: Claude Code 2.1.335 and later send MCP tools only by name there, so a check that read `tools` alone saw none. Private ports 4541-4549 and 5541-5549 (`--fixture-port`, `--canary-port`, `--debug-port`, `--codex-port`, `--api-port` move them). Exit 0, 1 on a failed check, 2 when it can't run here (no browser, sandbox tools, Claude or Codex).

### `npm run verify:rooms-offline [-- --claude <native binary>] [--tools <dir>] [--keep]`

OFFLINE, on the native Claude binary and a local stub API: a group chat seat cannot reach what its
settings deny (the home Bots' memory, a sibling seat's and another group chat's notes, the room log,
transcripts, the seat's own AGENTS.md and ROOM.md), through the Read, Grep, Glob, Write and Edit tools or a
sandboxed shell, each with a control. The seat-notes check reads the title the launcher writes
(bot-kit `SEAT_NOTES_SEED`). The `/proc` check (p) finds the other process at run time with a loop
over `/proc/[0-9]*`, so it tests the sandbox's own PID namespace; `p-literal` sends the same reads
with the literal `/proc/<pid>` paths, which Claude Code 2.1.335 refused before they ran
(the INFO line says which happened), and must get nothing of the other process either way. The cap
check (c) fills the projects dir to `MAX_DENIED_BOT_FOLDERS` entries that are not Bot folders (so no
other cap moves): the seat is not marked and its shell runs and reads none of them, also with no
parent deny to hide them (each its own sandbox entry), with a control; one entry more marks the seat.
Needs the sandbox tools (exit 2 without them).

### Rooms and handoffs

`verify:rooms-isolation` and `verify:handoff-real` (real model turns) are in [Bots](bots.md) (Rooms, and Handoff deliveries).
