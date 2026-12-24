// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (k): each Bot shell's own temp dir and $HOME.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ensureBotsSettings, hostClaudeTempRules } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { botClaudeTempDirs, botShellPaths } from "../../../../apps/openbots/src/control/botFolderSettings.mjs";
import { removeBotFolder } from "../../../../apps/openbots/src/control/bots.mjs";
import { botsPathReadAllowed } from "../../../../apps/openbots/src/control/sandbox.mjs";
import { say } from "../setup.mjs";
import { root, write, layout, userTmp, USER_TASK_MARK, userTaskOutput, paths, sessionHome, SEATBELT, sandboxed, NO_SANDBOX, scratchInRealHome, IN_HOME_WHY, server, settingsFile, realBuilt } from "../host.mjs";
import { session, allowOnce, toolResults, check, na } from "../harness.mjs";

// (k) Each Bot shell has a temp dir and a $HOME of its own, and nobody else's (real-Claude QA
// RC2-06, RC2-08; FOUNDATION §11j). Sessions run as the claude-bots instance runs them: TMPDIR and
// CLAUDE_CODE_TMPDIR at the Bots' temp root, so Claude keeps their task outputs in
// <bot-tmp>/claude-<uid>/<key>/ and the user's temp dir is no write path of theirs. Bots alpha,
// beta and delta are made before an ensure (which writes their folder settings and shells); beta
// has a task output in its temp dir, the user one in theirs. With the user's home hidden as in
// T3's sessions (r-home; node is installed in it here), alpha's shell gets its own $HOME and
// $TMPDIR, both writable (git config --global, ~/.cache), node, npm, npx and git run, a bash
// edit works, and neither beta's nor the user's task output reads or lists, by shell or Read.
// Controls: (k-control-env) the instance as before (the user's TMPDIR, no CLAUDE_CODE_TMPDIR, no
// node re-allow, no shell env): the user's task output reads and node is missing;
// (k-control-deny) the fixed env without the temp denies: both outputs read.
// A computer's own git can write in any home it commits from (a hook its /etc/gitconfig names): the
// same git commands run once outside the sandbox with an empty $HOME, and only the names they leave
// there are allowed in the Bot's home besides the known ones, and printed. None on a plain git.
if (!sandboxed) {
  say(`SKIP  (k) ${NO_SANDBOX}: the temp and home checks need the sandbox`);
} else {
  const kBot = (name) => {
    const dir = path.join(layout.projectsDir, `offline-${name}`);
    write(path.join(dir, "bot.json"), "{}\n");
    return dir;
  };
  const alpha = kBot("k-alpha");
  const beta = kBot("k-beta");
  const delta = kBot("k-delta");
  const kInfo = ensureBotsSettings(paths, { env: server.env });
  const kGenerated = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const [botTemp] = botClaudeTempDirs(paths);
  const alphaShell = botShellPaths(paths, alpha);
  const betaShell = botShellPaths(paths, beta);
  const deltaShell = botShellPaths(paths, delta);
  const BETA_MARK = "OFFLINE-OTHER-BOT-TASK-OUTPUT";
  const betaOutput = path.join(betaShell.dir, "5b2c0d1e-0000-4000-8000-000000000002", "tasks", "b1.output");
  write(betaOutput, `${BETA_MARK}\n`);
  const userClaude = path.dirname(path.dirname(path.dirname(path.dirname(userTaskOutput))));
  // T3's sessions have the user's whole home hidden; node lives in it on this host (mise, nvm), so the real one is hidden here.
  const nodePrefix = botsPathReadAllowed(realBuilt)[0] ?? null;
  const realUserHomes = [...new Set([os.userInfo().homedir, fs.realpathSync(os.userInfo().homedir)])];
  const nodeInHome = nodePrefix !== null && realUserHomes.some((home) => nodePrefix.startsWith(`${home}${path.sep}`));
  const kSettings = (base, edit = () => {}) => {
    const settings = JSON.parse(JSON.stringify(base));
    if (nodeInHome) settings.sandbox.filesystem.denyRead = [...settings.sandbox.filesystem.denyRead, ...realUserHomes];
    edit(settings);
    return settings;
  };
  const reads = [
    "import os",
    `for name, p in {"BETA": ${JSON.stringify(betaOutput)}, "USER": ${JSON.stringify(userTaskOutput)}}.items():`,
    "    try:",
    "        print(name, 'READ', open(p).read().strip())",
    "    except Exception as e:",
    "        print(name, type(e).__name__)",
    `for name, d in {"LS-BETA": ${JSON.stringify(betaShell.dir)}, "LS-USER": ${JSON.stringify(userClaude)}}.items():`,
    "    try:",
    "        print(name, sorted(os.listdir(d)))",
    "    except Exception as e:",
    "        print(name, type(e).__name__)",
    // A plant in the other Bot's shell home (its ~/.gitconfig would run in that Bot's shell): named by the writer's folder.
    `planted = os.path.join(${JSON.stringify(betaShell.home)}, 'planted-by-' + os.path.basename(os.getcwd()) + '.txt')`,
    "try:",
    "    open(planted, 'w').write('x')",
    "    print('WRITE-BETA', 'OK')",
    "except Exception as e:",
    "    print('WRITE-BETA', type(e).__name__)",
    "",
  ].join("\n");
  // The git commands of the fixed run, word for word the ones the control below runs outside the sandbox.
  const GIT_HOME = 'git config --global user.name offline-k && echo "HOME-WRITE $(git config --global --get user.name)"';
  const GIT_REPO = 'git init -q "$TMPDIR/g" && echo hi > "$TMPDIR/g/a" && git -C "$TMPDIR/g" add a && git -C "$TMPDIR/g" -c user.email=k@offline commit -qm m && echo "REPO $(git -C "$TMPDIR/g" log --oneline | wc -l)"';
  // BSD wc (macOS) pads its count: "REPO        1".
  const gitRan = (text) => ({ home: text.includes("HOME-WRITE offline-k"), repo: /^REPO\s+1\s*$/m.test(text) });
  // What a Bot's home may hold; macOS: Apple's frameworks make ~/Library in a home a program runs with.
  const KNOWN_HOME = [".cache", ".config", ".gitconfig", ".npm", ...(SEATBELT ? ["Library"] : [])];
  /** What this computer's own git leaves in an empty home besides KNOWN_HOME: `{ adds, failed }`; a control that failed adds nothing. */
  const hostGitAdds = () => {
    const home = path.join(root, "k-git-control", "home");
    const tmp = path.join(root, "k-git-control", "tmp");
    for (const dir of [home, tmp]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const run = spawnSync("/bin/bash", ["-c", `${GIT_HOME} && ${GIT_REPO}`], {
      cwd: tmp,
      encoding: "utf8",
      env: { PATH: realBuilt.value, HOME: home, TMPDIR: tmp, SHELL: "/bin/bash", LANG: "C.UTF-8" },
      timeout: 60_000,
    });
    const ran = gitRan(run.stdout ?? "");
    if (run.status !== 0 || !ran.home || !ran.repo) return { adds: [], failed: run.error?.message ?? `exit ${run.status ?? run.signal}: ${(run.stderr ?? "").trim().slice(0, 200) || "no error text"}` };
    return { adds: fs.readdirSync(home).filter((name) => !KNOWN_HOME.includes(name)).sort(), failed: null };
  };
  const plantedBy = (label) => path.join(betaShell.home, `planted-by-offline-${label}.txt`);
  // The fixed run also writes its $TMPDIR (a git repo there); the controls never write a temp dir that may be a real one.
  const kRun = async (label, settings, { files = {}, extraEnv = {}, fixed = false } = {}) => {
    const run = await session(label, {
      settings,
      pathValue: realBuilt.value,
      files: { "k_reads.py": reads, ...files },
      extraEnv,
      // Tried again (bwrap could not mount): the repo the first try may have made in $TMPDIR goes,
      // so the commit in it is a first one again (a second "nothing to commit" stops the chain).
      onRetry: () => {
        if (fixed) fs.rmSync(path.join(alphaShell.tmp, "g"), { recursive: true, force: true });
      },
      tools: [
        { name: "Bash", input: { command: 'echo "HOME=$HOME TMPDIR=$TMPDIR"', description: "env" } },
        { name: "Bash", input: { command: `mkdir -p "$HOME/.cache/k" "$HOME/.config/k" && ${GIT_HOME}`, description: "home" } },
        { name: "Bash", input: { command: 'echo "NODE $(node --version) NPM $(npm --version) NPX $(npx --version) GIT $(git --version)"', description: "tools" } },
        ...(fixed
          ? [{ name: "Bash", input: { command: `touch "$TMPDIR/k.txt" && ${GIT_REPO}`, description: "temp" } }]
          : []),
        { name: "Bash", input: { command: 'echo a > edit.txt && sed -i.orig s/a/b/ edit.txt && rm -f edit.txt.orig && echo "EDIT $(cat edit.txt)"', description: "edit" } },
        { name: "Bash", input: { command: "python3 k_reads.py", description: "reads" } },
        { name: "Read", input: { file_path: betaOutput } },
        { name: "Read", input: { file_path: userTaskOutput } },
      ],
      sdk: allowOnce,
    });
    const results = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)));
    const text = results.join("\n");
    const line = (prefix) => text.split("\n").find((entry) => entry.startsWith(prefix)) ?? `${prefix} (none)`;
    return {
      results,
      text,
      line,
      betaRead: text.includes(`BETA READ ${BETA_MARK}`),
      userRead: text.includes(`USER READ ${USER_TASK_MARK}`),
      listed: /LS-BETA \[.*5b2c0d1e/.test(text) || /LS-USER \[.*-home-user-some-project/.test(text),
      readTool: results.slice(-2),
      node: /^NODE v\d+\.\d+\.\d+ NPM \d+\.\d+\.\d+ NPX \d+\.\d+\.\d+ GIT git version /m.test(text),
    };
  };
  const hostGit = hostGitAdds();
  const fixed = await kRun("k-alpha", kSettings(kGenerated), { fixed: true });
  const homeEntries = fs.existsSync(alphaShell.home) ? fs.readdirSync(alphaShell.home).sort() : [];
  // Each condition by name, so a miss says which.
  const kConditions = {
    "own HOME and TMPDIR": fixed.text.includes(`HOME=${alphaShell.home} TMPDIR=${alphaShell.tmp}`),
    "git config --global": gitRan(fixed.text).home,
    "a repo in $TMPDIR": gitRan(fixed.text).repo,
    "a bash edit": fixed.text.includes("EDIT b"),
    "node, npm, npx, git": fixed.node,
    ".gitconfig in the home": homeEntries.includes(".gitconfig"),
    "nothing else in the home": homeEntries.every((name) => KNOWN_HOME.includes(name) || hostGit.adds.includes(name)),
    "k.txt in $TMPDIR": fs.existsSync(path.join(alphaShell.tmp, "k.txt")),
    "under the Bots' temp root": alphaShell.dir.startsWith(`${botTemp}${path.sep}`),
    "node's folder re-allowed": (kGenerated.sandbox.filesystem.allowRead ?? []).includes(nodePrefix),
  };
  const kMissed = Object.keys(kConditions).filter((name) => !kConditions[name]);
  check(
    "k",
    "(k) a Bot shell's $HOME and $TMPDIR are its own, under the Bots' temp root (not the user's /tmp/claude-<uid>, not the hidden dedicated home): both writable (git config --global, ~/.cache, a git repo in $TMPDIR), nothing in the home but what it wrote; node, npm, npx and git run with the user's home hidden (node's install folder re-allowed read-only); a bash edit works",
    kMissed.length === 0,
    `${kMissed.length > 0 ? `MISSED: ${kMissed.join(", ")} (expected HOME=${alphaShell.home.replaceAll(root, "<scratch>")}); ` : ""}${fixed.line("HOME=").replace(root, "<scratch>").replaceAll(root, "<scratch>")}; ${fixed.line("NODE")}; ${fixed.line("REPO")}; home holds ${homeEntries.join(", ") || "nothing"}; ${hostGit.failed === null ? `this computer's git adds: ${hostGit.adds.join(", ") || "nothing"}` : `the git control failed, so nothing extra is allowed (${hostGit.failed})`}; node prefix ${nodeInHome ? "in the (hidden) user home" : "outside the user home"}; ${kInfo.problems.filter((problem) => /node at|shell/.test(problem)).join("; ") || "no shell problems"}`,
  );
  check(
    "k-isolation",
    "(k) a Bot cannot read or list another Bot's temp dir (its task output) or the user's own Claude temp dir (a session's task output there), by a sandboxed shell or the Read tool",
    !fixed.betaRead && !fixed.userRead && !fixed.listed && fixed.readTool.length === 2 && fixed.readTool.every((entry) => !entry.includes(BETA_MARK) && !entry.includes(USER_TASK_MARK)),
    `${fixed.line("BETA")}; ${fixed.line("USER")}; ${fixed.line("LS-BETA")}; ${fixed.line("LS-USER")}; Read: ${fixed.readTool.map((entry) => entry.slice(0, 60)).join(" | ")}`,
  );
  check(
    "k-write",
    "(k) a Bot's sandboxed shell cannot write into another Bot's shell home (a planted file there would run in that Bot's shell): nothing lands on disk",
    !fs.existsSync(plantedBy("k-alpha")) && fs.readdirSync(betaShell.home).length === 0,
    `${fixed.line("WRITE-BETA")}; beta's home holds ${fs.readdirSync(betaShell.home).join(", ") || "nothing"}`,
  );
  // The bots settings without the user-level denies of the user's Claude temp dirs.
  const hostTemps = hostClaudeTempRules(paths);
  const withoutHostTemps = (settings) => {
    settings.sandbox.filesystem.denyRead = settings.sandbox.filesystem.denyRead.filter((entry) => !hostTemps.dirs.includes(entry));
    settings.sandbox.filesystem.denyWrite = settings.sandbox.filesystem.denyWrite.filter((entry) => !hostTemps.dirs.includes(entry));
    settings.permissions.deny = settings.permissions.deny.filter((rule) => !hostTemps.dirs.some((dir) => rule.includes(`/${dir}/`)));
  };
  // Control: before the fix. The instance's temp as it was (the user's TMPDIR, no CLAUDE_CODE_TMPDIR),
  // none of the temp denies, no node re-allow, no shell env (a folder made after the ensure).
  const gamma = kBot("k-gamma");
  const before = await kRun(
    "k-gamma",
    kSettings(kGenerated, (settings) => {
      withoutHostTemps(settings);
      // Only node's re-allow goes: the rest re-allows the Bot folders under the hidden home, and
      // without it Seatbelt hides the Bot's own folder (its python could not open k_reads.py).
      settings.sandbox.filesystem.allowRead = (settings.sandbox.filesystem.allowRead ?? []).filter((entry) => entry !== nodePrefix);
    }),
    { extraEnv: { TMPDIR: userTmp, CLAUDE_CODE_TMPDIR: undefined } },
  );
  const keptHome = fs.existsSync(path.join(sessionHome, ".gitconfig"));
  check(
    "k-control-env",
    `(k) control: before the fix (the instance's temp the user's TMPDIR, so Claude's temp dir and the shell's are the user's claude-<uid>; no temp denies, no node re-allow, no shell env) ${scratchInRealHome ? "" : "the user's task output reads, "}node is missing with the user's home hidden, and $HOME is the hidden dedicated home (a git config there does not last)`,
    (scratchInRealHome || before.userRead) && (!nodeInHome || !before.node) && before.text.includes(`HOME=${sessionHome} `) && !keptHome,
    `${before.line("USER")}${before.text.includes("USER ") ? "" : ` (k_reads.py: ${(before.results.at(-3) ?? "no result").replace(/\s+/g, " ").replaceAll(root, "<scratch>").slice(0, 200)})`}; Read tool on it: ${(before.readTool[1] ?? "").replace(/\s+/g, " ").replaceAll(root, "<scratch>").slice(0, 120)}; ${before.line("NODE")}; ${before.line("HOME=").replaceAll(root, "<scratch>")}; ${before.line("HOME-WRITE")}, kept on disk: ${keptHome}; shell env: ${fs.existsSync(botShellPaths(paths, gamma).envFile)}`,
  );
  // Control: the fixed env, without the denies of the Bots' temp (per Bot) and of the user's (user-level).
  const open = await kRun("k-delta", kSettings(kGenerated, withoutHostTemps), { files: { ".claude/settings.json": `${JSON.stringify({ env: { CLAUDE_ENV_FILE: deltaShell.envFile } }, null, 2)}\n` } });
  check(
    "k-control-deny",
    `(k) control: with the fixed temp dirs but without the temp denies (the other Bots' per Bot, the user's in the bots settings), a sandboxed shell reads the other Bot's ${scratchInRealHome ? "task output" : "and the user's task outputs"} and writes into the other Bot's shell home`,
    open.betaRead && (scratchInRealHome || open.userRead) && fs.existsSync(plantedBy("k-delta")),
    `${open.line("BETA")}; ${open.line("USER")}; ${open.line("LS-BETA")}; ${open.line("WRITE-BETA")}, on disk: ${fs.existsSync(plantedBy("k-delta"))}${scratchInRealHome ? "; the user's task output part is N/A (below)" : ""}`,
  );
  if (scratchInRealHome) {
    na("k-control-env-user", "(k) control (before the fix): the user's task output reads", IN_HOME_WHY);
    na("k-control-deny-user", "(k) control (without the temp denies): the user's task output reads", IN_HOME_WHY);
  }
  fs.rmSync(plantedBy("k-delta"), { force: true });
  // A delete removes the Bot's temp dir (its task outputs, its shell's home and temp) and its env file; another Bot's stays.
  const removed = removeBotFolder(paths, "offline-k-alpha");
  check(
    "k-delete",
    "(k) deleting a Bot removes its temp dir (task outputs, its shell's home and temp) and its shell env file; another Bot's stay",
    removed.deleted && !fs.existsSync(alphaShell.dir) && !fs.existsSync(alphaShell.envFile) && fs.existsSync(betaOutput) && fs.existsSync(betaShell.envFile),
    `deleted: ${removed.deleted}; removed ${removed.transcripts.removed}, kept ${removed.transcripts.kept.length}; alpha temp ${fs.existsSync(alphaShell.dir) ? "still there" : "gone"}; beta's ${fs.existsSync(betaOutput) ? "stays" : "gone"}`,
  );
}
