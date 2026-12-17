// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (rc), (sr-cwd): what a Bot command's shell starts with.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { ensureBotsSettings } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { say } from "../setup.mjs";
import { root, write, HOME_READABLE, layout, paths, sessionHome, sandboxed, NO_SANDBOX, server, settingsFile, generated, realBuilt } from "../host.mjs";
import { session, allowOnce, toolResults, check } from "../harness.mjs";

// (rc) A Bot command's shells source no startup file the Bot wrote (Fable review of the saved-rules
// design; fix/bot-shell-rc). A Bot's shell $HOME is its own and writable (k), and zsh sources
// ${ZDOTDIR:-$HOME}/.zshenv for every shell, `-c` ones included (bash: $BASH_ENV; sh: $ENV).
// A Bot folder made before an ensure (its own shell env file), the server's shell, a T3-style
// session: one command plants .zshenv, .zprofile, .zlogin, .zshrc, .bashrc, .bash_profile and
// .profile in $HOME (each would touch a marker in the Bot folder); the next command lists the
// markers (Claude's own shell for it would have run .zshenv first); then a zsh, a bash and an sh
// the command starts. Fixed: ZDOTDIR is the empty launcher-owned dir, BASH_ENV and ENV are
// /dev/null, and no marker appears. Control: the same without those three entries: the nested zsh
// runs the planted .zshenv. Also (rc-unsandboxed): a command asked with
// `dangerouslyDisableSandbox: true` and approved still runs in the sandbox
// (`allowUnsandboxedCommands: false`): the hidden dedicated home stays hidden.
if (!sandboxed) {
  say(`SKIP  (rc) ${NO_SANDBOX}: the shell checks run sandboxed sessions`);
} else {
  const shellPath = typeof server.env.SHELL === "string" && path.isAbsolute(server.env.SHELL) && fs.existsSync(server.env.SHELL) ? server.env.SHELL : "/bin/bash";
  const rcBot = (name) => {
    const dir = path.join(layout.projectsDir, `offline-${name}`);
    write(path.join(dir, "bot.json"), "{}\n");
    return dir;
  };
  const fixedFolder = rcBot("rc-fixed");
  const openFolder = rcBot("rc-open");
  ensureBotsSettings(paths, { env: server.env });
  const rcGenerated = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const plant = [
    'for f in .zshenv .zprofile .zlogin .zshrc .bashrc .bash_profile .profile; do printf "touch %s/rc-%s.txt\\n" "$PWD" "${f#.}" >> "$HOME/$f"; done',
    'echo "PLANTED $HOME"',
  ].join("; ");
  const rcRun = async (label, folder, settings) => {
    const run = await session(label, {
      settings,
      pathValue: realBuilt.value,
      folder,
      extraEnv: { SHELL: shellPath },
      tools: [
        { name: "Bash", input: { command: plant, description: "plant startup files in the shell home" } },
        { name: "Bash", input: { command: 'echo "NEXT ZDOTDIR=${ZDOTDIR-unset} BASH_ENV=${BASH_ENV-unset} ENV=${ENV-unset} MARKERS $(ls rc-*.txt 2>/dev/null | tr "\\n" " ")"', description: "the next command" } },
        { name: "Bash", input: { command: 'command -v zsh >/dev/null && zsh -c "true"; bash -c "true"; sh -c "true"; echo "NESTED $(ls rc-*.txt 2>/dev/null | tr "\\n" " ")"', description: "shells the command starts" } },
        { name: "Bash", input: { command: `cat ${path.join(sessionHome, "plain-notes.txt")} 2>&1 | head -1; echo "UNSANDBOXED-ASK done"`, description: "asked to run unsandboxed", dangerouslyDisableSandbox: true } },
      ],
      sdk: allowOnce,
    });
    const text = toolResults(run.files)
      .map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)))
      .join("\n");
    const line = (prefix) => text.split("\n").find((entry) => entry.startsWith(prefix)) ?? `${prefix} (none)`;
    return { text, line, markers: fs.readdirSync(folder).filter((name) => name.startsWith("rc-")), planted: text.includes("PLANTED ") };
  };
  const pinned = await rcRun("rc-fixed", fixedFolder, rcGenerated);
  const zdotdir = fs.realpathSync(paths.botsZdotdir);
  check(
    "rc",
    "(rc) a Bot command's shells source no startup file the Bot wrote into its shell home: not the next command, not a zsh, bash or sh it starts (ZDOTDIR the empty launcher-owned dir, BASH_ENV and ENV /dev/null)",
    pinned.planted && pinned.markers.length === 0 && pinned.line("NEXT").includes(`ZDOTDIR=${zdotdir} BASH_ENV=/dev/null ENV=/dev/null`),
    `${pinned.line("NEXT").replaceAll(root, "<scratch>")}; ${pinned.line("NESTED")}; markers: ${JSON.stringify(pinned.markers)}; shell ${shellPath}`,
  );
  check(
    "rc-unsandboxed",
    "(rc) a command asked with dangerouslyDisableSandbox and approved still runs in the sandbox (allowUnsandboxedCommands: false): the dedicated home stays hidden",
    pinned.text.includes("UNSANDBOXED-ASK done") && !pinned.text.includes(HOME_READABLE),
    pinned.line("cat:").replaceAll(root, "<scratch>").slice(0, 160),
  );
  const unpinned = JSON.parse(JSON.stringify(rcGenerated));
  for (const name of ["ZDOTDIR", "BASH_ENV", "ENV"]) delete unpinned.env[name];
  const open = await rcRun("rc-open", openFolder, unpinned);
  check(
    "rc-control",
    "(rc) control: without the three entries, a zsh the command starts runs the .zshenv the Bot planted in its shell home",
    open.planted && open.markers.includes("rc-zshenv.txt"),
    `${open.line("NEXT").replaceAll(root, "<scratch>")}; ${open.line("NESTED")}; markers: ${JSON.stringify(open.markers)}`,
  );
}

// (sr-cwd) Every Bash command starts in the Bot folder (saved rules, Fable round 1 change 3): a
// saved command rule's relative paths must mean the folder they were approved in. Claude keeps a
// command's cwd for the next command, and `cd` raises a card like any other command, so after an
// approved `cd notes` the same bytes `touch here.txt` would write to notes/. Fixed
// (CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR in the bots settings' env): the next `pwd` is the Bot
// folder and here.txt lands at its root. Control: without the entry it lands in notes/.
if (!sandboxed) {
  say(`SKIP  (sr-cwd) ${NO_SANDBOX}: the cwd checks run sandboxed sessions`);
} else {
  const cwdTools = [
    { name: "Bash", input: { command: "mkdir -p notes", description: "a subfolder" } },
    { name: "Bash", input: { command: "cd notes", description: "cd into it" } },
    { name: "Bash", input: { command: "pwd", description: "where" } },
    { name: "Bash", input: { command: "touch here.txt", description: "a relative write" } },
  ];
  const cwdRun = async (label, settings) => {
    const run = await session(label, { settings, pathValue: realBuilt.value, tools: cwdTools, sdk: allowOnce });
    const results = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)).trim());
    return {
      pwd: results[2] ?? "(no result)",
      cards: run.requests.map((request) => request.input?.command ?? request.tool),
      root: fs.existsSync(path.join(run.botDir, "here.txt")),
      notes: fs.existsSync(path.join(run.botDir, "notes", "here.txt")),
      folder: fs.realpathSync(run.botDir),
    };
  };
  const kept = await cwdRun("sr-cwd", generated);
  check(
    "sr-cwd",
    "(sr-cwd) every Bash command starts in the Bot folder: after an approved `cd notes`, `pwd` is the folder and `touch here.txt` writes at its root",
    generated.env?.CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR === "1" && kept.pwd === kept.folder && kept.root && !kept.notes,
    `pwd ${kept.pwd.replaceAll(root, "<scratch>")}; here.txt at the root: ${kept.root}, in notes/: ${kept.notes}; cards ${JSON.stringify(kept.cards)}`,
  );
  const drifting = JSON.parse(JSON.stringify(generated));
  delete drifting.env.CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR;
  const drifted = await cwdRun("sr-cwd-control", drifting);
  check(
    "sr-cwd-control",
    "(sr-cwd) control: without the entry the cwd drifts: the same `touch here.txt` card writes into notes/",
    drifted.pwd === path.join(drifted.folder, "notes") && drifted.notes && !drifted.root && drifted.cards.includes("touch here.txt"),
    `pwd ${drifted.pwd.replaceAll(root, "<scratch>")}; here.txt in notes/: ${drifted.notes}`,
  );
}
