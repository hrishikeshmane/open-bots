#!/usr/bin/env node
// `npm run verify:bots-offline [-- --claude <native binary>] [--tools <dir>] [--json] [--keep]`:
// proves, OFFLINE (no model runs), on the installed Claude Code, what the bots settings (botsSettings.ensureBotsSettings)
// promise for a Bot session, the same checks `verify:bots-permissions` makes on one real turn:
//   (a) a plain sandboxed Bash command (`true`, `echo hi > f.txt`) exits 0 with no error in its
//       result in a T3-style session with the Bots' temp root under the user's home, the dedicated
//       $HOME and the server's shell, the TMPDIR the launcher sends being the resolved path; control
//       (where $HOME is a symlink): the typed spelling ends every command "Exit code 1 … cwd-<id>";
//   (h) "Allow edits this session" lasts the Claude session across T3's mode reset between turns
//       (RC3-08): one card, then a later turn's write in the folder is allowed by the grant with no
//       card, a write outside asks, a persona file is denied, after Revoke a write asks again;
//       control: without the grant the later turn's write asks again;
//   (b) an Edit of the Bot's AGENTS.md is denied, even with a blanket "Edit" allow on top;
//   (e) Bash runs inside bubblewrap when the launcher's tools dir (default <dev state>/tools/bin)
//       is first on PATH: `ps -e -o pid,comm` sees a PID namespace of its own; without the tools a
//       required sandbox refuses to start;
//   (f) no host instructions or skills: a scratch $HOME that is a symlink (like /home/u ->
//       /local/home/u) with ~/.claude/rules, ~/.claude/skills and ~/CLAUDE.md, and a wrapper's
//       rules/ copy in the bots dir; only the Bot folder's memory loads. Control: the
//       same settings without claudeMdExcludes and skillOverrides load all of them, so the scratch
//       host really reproduces the leak. A Bot's MEMORY.md `@~/.claude/CLAUDE.md` import of an
//       excluded host file does not load it either; the host's agent definitions (~/.claude/agents)
//       are denied by name (Agent(<name>) rules), also 4 folders down, in a symlinked folder and
//       as a symlinked file (control: without the rules each launches and its frontmatter
//       applies); an agent whose name cannot be a rule ("odd agent") turns the Agent and Workflow
//       tools off for that ensure and the next ensure restores them (controls: with name rules
//       alone it launches; a bare Agent deny leaves a workflow's agent({ agentType }) open); a
//       link from that folder into a tree of thousands of files is cut off at the bound; the
//       frontmatter reading is checked against Claude itself (ten spellings it lists all get rules;
//       eleven the scan cannot vouch for turn the tools off; controls: without, they launch);
//   (p) the Bots' PATH (sandbox.mjs botsPath, built from the running T3 server's PATH exactly as
//       the claude-bots instance gets it): a `git` planted in a dir put first on the server's PATH
//       is not on it, and a session with it never runs that git (control: with the server's PATH
//       Claude runs it at session start, outside the sandbox); every non-system dir on it is the
//       user's, writable by nobody else, and write-denied by the bots settings;
//   (ss) the server's own settings file cannot be written by Write, Edit or a command, each allowed;
//       control: without the denies on the server's folder each one writes it;
//   (w) a sandboxed shell command cannot write a Bot folder's persona and harness files
//       (AGENTS.md, bot.json, .mcp.json, .claude/, .openbots/: literal denyWrite paths, since the
//       Linux sandbox skips glob entries), by `echo >>` nor by a python one-liner the permission
//       rules cannot see, while an ordinary file in the folder stays writable; memory and skills
//       planted below the root (a subfolder, a node_modules package) do not load (skillOverrides
//       and claudeMdExcludes, from the scan every ensure makes; control: without them they do);
//   (s) no skill can change which tool calls need approval: a skill a shell writes into a Bot
//       folder's subfolder (notes/.claude/skills/x/SKILL.md, `allowed-tools: Bash(touch ...)` and
//       a `hooks:` command) is listed in the SAME session once a file under notes/ is read, before
//       any `ensure` could turn it off by name. With the generated settings (the Skill tool
//       denied) the launch fails, the Bash call raises an approval card, a declined one never runs
//       and the hook never runs. Controls: without the Skill deny the launch is approved, Bash
//       runs with no card and the hook runs outside the sandbox. "Allow this session" (T3 answers
//       a card with session-scoped `updatedPermissions`) still works for Bash (a rule, and
//       acceptEdits) and for file edits; control: bare `ask` rules on Bash and Write (the other
//       way to close the gap) make every later call ask again. A Claude that refuses skills below
//       the folder it started in by itself (2.1.335+, its debug log says so) never loads the planted
//       skill, so the checks and their controls run again on the same skill at the Bot folder's root
//       (s-root), and (w)'s nested-skill control is N/A with that reason;
//   (m) Claude's cron and wakeup tools, SendMessage and ListAgents are not in a Bot session: a
//       message cannot reach a peer Bot session or a session of another config dir (control: with
//       the tools it reaches both, by the peer's uds:<temp>/cc-socks/<pid>.sock address);
//   (t) nothing else loads from a `.claude` below a Bot folder's root, with the folder trusted: a
//       shell plants agents (permissionMode, hooks, mcpServers, tools), commands, output styles,
//       workflows, rules, settings.json, settings.local.json and a .mcp.json under notes/, the
//       model reads a file there and launches the agents: not found, no hook or server starts,
//       nothing reaches the model, the Bash call still asks. Controls: the same trees in the
//       root .claude load and their frontmatter applies (acceptEdits: no card, hooks run outside
//       the sandbox, bypassPermissions refused); the shell cannot write that root (w);
//   (n) this machine stays out of reach (a listener on loopback only, one port): a sandboxed
//       `curl` to 127.0.0.1, 0.0.0.0 and [::1] never gets there and raises no prompt; the sandbox's
//       proxy, asked directly with the session's credentials, refuses 127.0.0.1, localhost,
//       0.0.0.0, [::1] and [::] even when a scratch allowedDomains lists them (control: 127.0.0.2,
//       allowed and not denied, gets through); WebFetch to 127.0.0.1, 0.0.0.0, [::1] and [::] is
//       denied over a scratch blanket WebFetch allow (control: with the old denies it reached
//       0.0.0.0).
//   (g) a Bot cannot start a turn of its own through a background task: a background Bash
//       (`sleep … && echo`, read-only to Claude, so no card), a background subagent, an over-long
//       foreground command and a workflow, in a session kept open the way T3 keeps it: no task
//       notification, one result (MANAGED_ENV and the Workflow deny); controls: without the env
//       the Bash and subagent run in the background and their notifications start a second turn,
//       and with only the Workflow tool allowed a workflow does the same;
//   (c) T3's own tools are denied by default: a stub `t3-code` with every tool name the pinned T3
//       defines, passed with T3's `--allowedTools mcp__t3-code__*`: only the allowed one is
//       offered; reads of other threads and pending requests, task_cancel, preview_act's upload (of
//       a host file), html_render and the browser (preview_open in the default profile, preview_evaluate)
//       never reach it and raise no card, t3_environment_read runs through the T3 guard's hook; every
//       guard group's VERIFY_CASES; on a group of the check's own, the guard lets the Bot's own calls
//       through, blocks another Bot's project with no card and asks at Ask every time; controls:
//       without the hook entry the cross-project call reaches T3, with the guard route answering 500,
//       hanging or answering unsigned the calls are blocked, a hook stalled 35 s before node reads
//       stdin still blocks at the guard's timeout (control: at Claude's old 30 s the call runs), and
//       with the old lists they all run;
//   (o) the launcher owns a wrapper's model keys and output style: after an ensure no default or
//       fallback model and Claude's default output style (control: "Concise" reaches the request),
//       the Bedrock overrides kept and reported as `models.available`; with the wrapper's
//       `--settings` flag simulated a listed model reaches the API as its Bedrock id and an
//       unlisted one is silently replaced (why bot-web's pickers offer only the listed ones);
//   (r) the host's credentials stay unreadable: a script a sandboxed shell runs cannot read a fake
//       ~/.codex/auth.json, a $CODEX_HOME's auth.json, ~/.git-credentials, gcloud, cargo or Azure
//       credentials under either spelling of $HOME (the symlink and its target), and the Read tool
//       is denied both; with blockReadsOutsideWorkingDirectories off (the home visible, a plain file
//       reads) the read denies still bind; control: without them every file reads (but for those
//       under a read deny of Claude's sandbox's own, 2.1.345+: counted apart only when its debug
//       output names that deny and the run's settings do not have it). The same under
//       the dedicated $HOME the sessions run with (FOUNDATION §11h), plus a wrapper's telemetry
//       ($OPEN_BOTS_SECRET_DIRS) and Claude's per-project cache in both homes. (r-home) with the dedicated $HOME
//       the user's whole home stays hidden from a sandboxed shell while the Bot folder inside it
//       reads and writes; control: without that entry blockReads hides only the dedicated home.
//   (ro) read-only commands (uname, ls, cat) run in the sandbox with no card, a write asks (the
//       README's wording since fresh-install QA FI-01).
//   (k) each Bot shell has a $HOME and a $TMPDIR of its own under the Bots' temp root (the
//       instance's TMPDIR/CLAUDE_CODE_TMPDIR, never the user's /tmp/claude-<uid>), both writable
//       (git config --global, ~/.cache, a repo in $TMPDIR), node/npm/npx/git run with the user's
//       home hidden (node's install folder re-allowed read-only), and it cannot read or list
//       another Bot's temp dir or the user's Claude temp dir (a task output in each), by shell or
//       Read; a delete removes the Bot's temp dir and env file. Controls: the instance's temp as it
//       was (the user's TMPDIR) reads the user's task output and has no node; without the temp
//       denies both outputs read;
//   (rc) a Bot command's shells source no startup file the Bot planted in its shell home (ZDOTDIR
//       pinned to an empty launcher dir, BASH_ENV and ENV /dev/null), and an approved
//       dangerouslyDisableSandbox command still runs sandboxed; control: without the pins a zsh
//       the command starts runs the planted .zshenv;
//   (sr-cwd) every Bash command starts in the Bot folder (CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR):
//       after an approved `cd notes` a relative write lands at the folder's root; control: without
//       it the same card writes into notes/;
//   (sr-edit, sr-swap, sr-revoke, sr-ask, sr-deny, sr-settings) saved rules, the edit kind, with the
//       launcher answerer played by the real store and matcher: a rule answers its own file's card
//       (Allow once), A.md and b.md ask, AGENTS.md is denied; a link swapped in before the answer
//       is refused; Revoke asks again; under a managed ask the rule still answers (control: a Claude
//       allow does not); a deny wins before any card; no allow rule is ever written. Control: a
//       Claude allow for notes/a.md also lets notes/A.md through;
//   (sr-cmd, sr-cmd-control, sr-cmd-unsandboxed) saved rules, the command kind, with this host's real
//       posture: a rule answers exactly its command's card (a double space, a timeout wrapper, a
//       `| cat`, another file ask) and resolves the program the session runs; control: a Claude
//       allow runs the wrapper and pipe with no card; with the sandbox opt-out the rule is inactive;
//   (sr-dest) a connector send asks, and its destination rule answers it (from Claude's own record)
//       only for its one known address in the account's own domain; an outside address and a
//       channel (both sent to before) ask;
//   (sr-web) WebFetch never follows a redirect to another host by itself (REDIRECT DETECTED, the
//       other host sees nothing; local TLS servers, a scratch CA); control: a same-host redirect is
//       followed;
//   (size-limit) Claude reads a settings file of exactly CLAUDE_SETTINGS_MAX_BYTES (2,097,152) and
//       ignores one byte more whole ("File exceeds maxBytes limit"): the day Claude changes it, this fails;
//   (size-lock) a host just past that bound (enough Bot folders that the full bots settings would be
//       larger): the ensure writes the lock-down, Claude reads it, a Bot session is offered no tool,
//       and a Bash, Read and Write it is made to call anyway never run (no other Bot's memory read,
//       nothing written); readiness says so. Control: the same host with the full settings written
//       as they are: Claude ignores them and the same Bash runs with no sandbox and reads another
//       Bot's MEMORY.md (measured on 2.1.345 at 700 Bots before the lock-down existed);
//   (size-lock-context) under the last resort (the constant lock-down written when even the minimal
//       one does not fit) nothing of the host's reaches the model request: no CLAUDE.md,
//       CLAUDE.local.md or rules in the home, the state folder or the Bots root, none of the bots
//       dir's rules, no host skill, and a SessionStart hook a wrapper put in the bots settings does
//       not run. Controls: without its Read deny and its memory excludes the host's memory loads;
//       with the Skill tool open the host skill is listed; the full settings run the hook;
//   (git-dir) a sandboxed shell cannot make a repository in a Bot folder (`git init`), write into
//       its `.git` (objects, HEAD, config, hooks; a launcher that keeps `.git` an empty folder, or
//       none) or write the git files at its root (.gitmodules, .gitattributes, .lfsconfig), by git
//       or by python; on macOS that is Seatbelt refusing paths below the denied `.git` too. Control:
//       with the bots settings' denies of those paths taken out, some of the same writes land;
//   (fr) a Bot folder's own rules, lost and put back by the launcher's look, for a Bot and a group
//       chat's Bot: with them the shell reaches nothing of another Bot; its settings file deleted
//       under an open chat, put back, and the same chat is kept out again; its .claude moved away,
//       and only the chat started again (--resume) is. Controls: after each loss, and started again
//       without the rules, the same command reads and writes the other Bot's shell home;
//   (ba) a Bot's shell reads, lists and writes nothing in another Bot's folder (memory, persona,
//       rules, out/, inbox/) or a group chat's, nor a group chat's Bot in a home Bot's, its sibling's
//       or another room's, while it works in its own; a look that did not run whole is failed.
//       Controls (macOS): without the denies its own file names, the same look reads and lists them;
//   (xc) macOS: a Bot's python3 and git (Apple's xcrun stand-ins) print no "couldn't create cache
//       file" warning: its shell env file sets xcrun_db in its own temp dir. Control: without that
//       line they print it (what a Mac shows if Apple drops xcrun_db); (xc-other) another Bot's
//       shell cannot change that cache (control: with its denies of that shell's dir removed,
//       it can); (xc-own) Claude's own environment carries no xcrun_db;
//   (z) after every sandboxed shell of the run, no placeholder (an empty file or folder) appeared
//       at a denied path that did not exist (Codex's bubblewrap leaves 0444 files there).
//   (x) one Bot cannot read another Bot's Claude data in the shared bots config dir (transcript,
//       subagent transcript, large tool output, todos, session-env, shell snapshots) by Read or a
//       sandboxed shell, nor a deleted Bot's leftover tool output and memory, and still reads its
//       own large tool output back; the denies bind with blockReadsOutsideWorkingDirectories off
//       too; control: without them every file reads. A Bot made on a deleted Bot's name gets
//       nothing of its project dir (the create removes it, or refuses 409 transcripts_kept), and a
//       folder made outside the create does not load a leftover Claude memory/ (auto-memory off).
//   (gate) with the instance's launch args (botsGate.mjs) no turn reaches the model while the Bots'
//       settings are gone, cut, or lack a deny, the guard's hook, the mark's hook or the sandbox, nor while the
//       gate's own state, hook or marks folder is gone, whatever hooks a Bot folder's own settings turn off or bring; a healthy turn
//       runs. Controls: without the gate the model is asked
//       and a command runs outside the sandbox. (gate-own) a Bot cannot bring that about: every card
//       allowed, neither a command nor a Write, Edit or Read changes or reads `claude-bots/`,
//       `codex-bots/` or the gate's files, or leaves a mark of its own there (control: without the settings the same command deletes one).
// macOS: the sandboxed checks run under Seatbelt (sandbox-exec, built in) instead of being skipped;
// a check of a Linux-only mechanism (bubblewrap's mounts, namespaces, argument limit, the tools dir,
// 127.0.0.2) is printed N/A with its reason and counted apart; (n) adds the Mac's own network checks
// (raw sockets refused, the per-host card live); its listener stays on loopback. `--ports a-b` puts
// this run's own listeners on that range. The summary counts ran, passed, failed, N/A and skipped.
// It also says (INFO) whether a sandboxed command gets any outbound network in a session run the
// way T3 runs a Bot (stream-json, permission prompts over stdio, all approved): on Linux with
// 2.1.296 it does not (the in-sandbox proxy relay is not running; FOUNDATION §5a).
// A local stub stands in for the Anthropic API: it streams tool calls (Bash, Edit, WebFetch) and then
// "done". A scratch user home (a symlink), state and CLAUDE_CONFIG_DIR; every session runs with the
// state's dedicated $HOME, as T3 starts them; the real ~/.claude is never read. Scratch
// allow rules exist only in the scratch settings. Exit: 0 pass, 1 a check failed, 2 no binary or a check skipped (each SKIP line says what is missing; not a pass).
// The suite's parts are under scripts/lib/botsOffline/: setup.mjs, host.mjs and harness.mjs run on import, in that order;
// each file under checks/ is one group of checks, imported below in order.
import * as fs from "node:fs";
import * as path from "node:path";
import { suiteExit, summaryLine } from "./lib/offlineSandbox.mjs";
import { values, skipped, say, native } from "./lib/botsOffline/setup.mjs";
import { root, paths } from "./lib/botsOffline/host.mjs";
import { stub, api, bwrapRetries, checks, notApplicable } from "./lib/botsOffline/harness.mjs";

try {
  await import("./lib/botsOffline/checks/shell.mjs");
  await import("./lib/botsOffline/checks/hostContext.mjs");
  await import("./lib/botsOffline/checks/botFolder.mjs");
  await import("./lib/botsOffline/checks/network.mjs");
  await import("./lib/botsOffline/checks/botFiles.mjs");
  await import("./lib/botsOffline/checks/serverSettings.mjs");
  await import("./lib/botsOffline/checks/tools.mjs");
  await import("./lib/botsOffline/checks/otherBots.mjs");
  await import("./lib/botsOffline/checks/botsApart.mjs");
  await import("./lib/botsOffline/checks/secrets.mjs");
  await import("./lib/botsOffline/checks/tempDirs.mjs");
  await import("./lib/botsOffline/checks/folderRules.mjs");
  await import("./lib/botsOffline/checks/shellStart.mjs");
  await import("./lib/botsOffline/checks/savedRulesEdit.mjs");
  await import("./lib/botsOffline/checks/savedRulesCommand.mjs");
  await import("./lib/botsOffline/checks/savedRulesReach.mjs");
  await import("./lib/botsOffline/checks/scale.mjs");
  await import("./lib/botsOffline/checks/readOnly.mjs");
  await import("./lib/botsOffline/checks/sizeLimit.mjs");
  await import("./lib/botsOffline/checks/gate.mjs");
  await import("./lib/botsOffline/checks/placeholders.mjs");
} finally {
  api.close();
  if (values.keep) say(`kept the scratch host: ${root}`);
  else {
    fs.rmSync(root, { recursive: true, force: true });
    // macOS: the scratch's Bots temp root is the launcher's short one outside it (paths.mjs botTmpRoot).
    if (!paths.botTmpDir.startsWith(`${root}${path.sep}`)) fs.rmSync(paths.botTmpDir, { recursive: true, force: true });
  }
}
const failed = checks.filter((item) => !item.ok);
if (bwrapRetries.length > 0) say(`NOTE  ${bwrapRetries.length} session tries repeated because bwrap could not mount (transient, FOUNDATION §5a): ${[...new Set(bwrapRetries)].join(", ")}`);
say(summaryLine({ ran: checks.length, failed: failed.length, notApplicable: notApplicable.length, skipped, calls: stub.calls }));
if (skipped > 0 && failed.length === 0) say(`NOT A PASS  ${skipped} check(s) did not run here (each SKIP line above says what is missing); exit 2`);
if (values.json) process.stdout.write(`${JSON.stringify({ ok: failed.length === 0, skipped, claude: native.version, checks, notApplicable }, null, 2)}\n`);
process.exit(suiteExit({ failed: failed.length, skipped }));
