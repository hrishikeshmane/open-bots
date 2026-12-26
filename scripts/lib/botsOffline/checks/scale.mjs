// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (q), (e): the settings at the denied-dirs cap, and a required sandbox without its tools.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { ensureBotsSettings } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { botClaudeTempDirs, MAX_DENIED_TEMP_DIRS } from "../../../../apps/openbots/src/control/botFolderSettings.mjs";
import { SHELL_TOOLS } from "../../../../apps/openbots/src/control/botsPolicy.mjs";
import { findOnPath, ROOT_TOOLS_DIR } from "../../../../apps/openbots/src/control/sandbox.mjs";
import { evaluateSandboxProbe, SANDBOX_PROBE_COMMAND } from "../../../../apps/openbots/src/control/sandboxProbe.mjs";
import { writeSessionSettings } from "../../offlineSandbox.mjs";
import { values, say } from "../setup.mjs";
import { realHome, linkHome, write, layout, paths, linuxTools, SEATBELT, sandboxed, NO_SANDBOX, SYSTEM_PATH, server, settingsFile, generated, botsPathValue, realBuilt, claudeRunsBwrap } from "../host.mjs";
import { session, withAllow, allowOnce, toolResults, check, na } from "../harness.mjs";

// (q) The settings scale (security review of fix/real-claude-r2-settings): Claude 2.1.296's Linux
// sandbox turns every denyRead glob (a Read() deny glob included) into one bwrap mount per match
// and every literal denyRead inside a write path into a tmpfs (a match already hidden by a denied
// region is dropped), and past 9000 bwrap arguments EVERY command fails (re-measured on 2.1.345,
// which can hand bwrap its mounts in a file: the same 9000, "Sandbox profile has 11239 bwrap
// arguments and bwrap accepts at most 9000 (about 3000 mounts)"; "Sandbox profile has N
// bwrap arguments"). A host after months of use: 5,000 transcripts across 200 Claude project dirs,
// and the Bots' Claude temp dir holding more entries than a Bot is denied by name
// (MAX_DENIED_TEMP_DIRS, each a tmpfs in its write path). An ensure, then a sandboxed command in a
// Bot folder with the full per-Bot settings: it runs. Controls: the transcript globs this branch
// removed, put back without the whole-dir denies that hide them, and no cap: both fail.
if (!sandboxed) {
  say(`SKIP  (q) ${NO_SANDBOX}: the scaling check runs Bash in the sandbox`);
} else {
  const [qTemp] = botClaudeTempDirs(paths);
  const qProjects = path.join(paths.claudeBotsDir, "projects");
  const qProjectDirs = Array.from({ length: 200 }, (_, index) => path.join(qProjects, `-scale-project-${String(index).padStart(3, "0")}`));
  for (const [index, dir] of qProjectDirs.entries()) {
    fs.mkdirSync(path.join(dir, "s0", "subagents"), { recursive: true });
    for (let session = 0; session < 25; session += 1) fs.writeFileSync(path.join(dir, `${String(index).padStart(3, "0")}${String(session).padStart(5, "0")}-0000-4000-8000-000000000000.jsonl`), "{}\n");
    fs.writeFileSync(path.join(dir, "s0", "subagents", "agent-a1.jsonl"), "{}\n");
  }
  const qTempDirs = Array.from({ length: MAX_DENIED_TEMP_DIRS + 20 }, (_, index) => path.join(qTemp, `-scale-temp-${String(index).padStart(4, "0")}`));
  for (const dir of qTempDirs) write(path.join(dir, "home", ".gitconfig"), "[user]\n");
  const qBot = path.join(layout.projectsDir, "offline-q-scale");
  write(path.join(qBot, "bot.json"), "{}\n");
  const qInfo = ensureBotsSettings(paths, { env: server.env });
  const qGenerated = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const qFolder = JSON.parse(fs.readFileSync(path.join(qBot, ".claude", "settings.json"), "utf8"));
  // Only the temp dirs: on a Mac the same list also denies the other Bots' folders (botFolderSettings.mjs otherFolderDenies).
  const qTemps = botClaudeTempDirs(paths);
  const qDenied = (qFolder.sandbox?.filesystem?.denyRead ?? []).filter((entry) => qTemps.some((temp) => entry.startsWith(`${temp}/`))).length;
  const qRun = async (label, settings) => {
    const run = await session(label, {
      settings,
      pathValue: realBuilt.value,
      tools: [{ name: "Bash", input: { command: "echo SCALE-OK-$((40+2))", description: "scale" } }],
      sdk: allowOnce,
    });
    const text = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content))).join("\n");
    return { ran: text.includes("SCALE-OK-42"), limit: /bwrap arguments/.test(text), text: text.replace(/\s+/g, " ").slice(0, 220) };
  };
  const scaled = await qRun("q-scale", qGenerated);
  const transcripts = qProjectDirs.length * 26;
  check(
    "q",
    `(q) with ${transcripts} transcripts across ${qProjectDirs.length} Claude project dirs and ${qTempDirs.length} entries in the Bots' Claude temp dir, a Bot folder's sandboxed command still runs (the per-Bot settings deny ${qDenied} temp dirs to the sandbox, the cap; readiness says the rest are not isolated)`,
    scaled.ran && !scaled.limit && qDenied === MAX_DENIED_TEMP_DIRS && qInfo.tempIsolation?.notDenied > 0 && qInfo.problems.some((problem) => problem.startsWith("Some Bots' temp dirs aren't isolated")),
    scaled.text,
  );
  // Control 1: the two transcript globs back. While the bots dir (or, with the dedicated $HOME, the
  // user's home holding the state root) is a denyRead tmpfs their 10,000 matches are dropped as
  // already hidden, after a walk of every transcript per command; without those denies the same
  // command never runs.
  if (SEATBELT) {
    const why = "bwrap's argument limit (one mount per denied path) is the Linux sandbox's; Seatbelt takes the paths as profile rules, no mounts";
    na("q-control", "(q) control: with the transcript Read globs back the same command never runs: past bwrap's argument limit", why);
    na("q-control-cap", "(q) control: a Bot folder denied 5,000 temp entries (no cap) cannot run a command: bwrap's argument limit", why);
  } else {
  const cbDirs = [paths.claudeBotsDir, fs.realpathSync(paths.claudeBotsDir)];
  const globbed = JSON.parse(JSON.stringify(qGenerated));
  for (const dir of cbDirs) globbed.permissions.deny.push(`Read(/${path.join(dir, "projects")}/*/*.jsonl)`, `Read(/${path.join(dir, "projects")}/*/*/subagents/**)`);
  const hidden = await qRun("q-scale-globs", globbed);
  // (and the user's home, which hides the whole state root while sessions run with the dedicated $HOME: (r-home)).
  globbed.sandbox.filesystem.denyRead = globbed.sandbox.filesystem.denyRead.filter((entry) => !cbDirs.includes(entry) && entry !== linkHome && entry !== realHome);
  const failed = await qRun("q-scale-control", globbed);
  check(
    "q-control",
    "(q) control: with the transcript Read globs back and neither the bots dir nor the user's home denied whole, the same command never runs: one mount per transcript, past bwrap's argument limit",
    !failed.ran && failed.limit,
    `${failed.text}; with the bots dir denied whole the globs' mounts are dropped as hidden (command ran: ${hidden.ran})`,
  );
  // Control 2: the cap matters. The folder's settings with every one of 5,000 temp entries denied (a tmpfs each; the denyWrite bind is dropped as hidden).
  const many = Array.from({ length: 5000 }, (_, index) => path.join(qTemp, `-scale-many-${String(index).padStart(4, "0")}`));
  for (const dir of many) fs.mkdirSync(dir, { recursive: true });
  const uncapped = JSON.parse(JSON.stringify(qFolder));
  uncapped.sandbox.filesystem.denyRead = many;
  uncapped.sandbox.filesystem.denyWrite = many;
  const over = await session("q-scale-uncapped", {
    settings: qGenerated,
    pathValue: realBuilt.value,
    files: { ".claude/settings.json": `${JSON.stringify(uncapped)}\n` },
    tools: [{ name: "Bash", input: { command: "echo SCALE-OK-$((40+2))", description: "scale" } }],
    sdk: allowOnce,
  });
  const overText = toolResults(over.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content))).join("\n");
  check("q-control-cap", "(q) control: a Bot folder denied 5,000 temp entries (no cap; one tmpfs each) cannot run a command: bwrap's argument limit", !overText.includes("SCALE-OK-42") && /bwrap arguments/.test(overText), overText.replace(/\s+/g, " ").slice(0, 220));
  for (const dir of many) fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const dir of [...qProjectDirs, ...qTempDirs]) fs.rmSync(dir, { recursive: true, force: true });
}

const systemBwrap = findOnPath("bwrap", SYSTEM_PATH);
if (SEATBELT) {
  const why = "bubblewrap's PID namespace and the launcher's tools dir on PATH are the Linux sandbox; on macOS Bash runs under Seatbelt, built in, with nothing on PATH (the sandboxed checks above ran under it)";
  na("e", "(e) with the tools dir first on PATH, Bash runs in bubblewrap", why);
  na("e-control", "(e) control: without the tools on PATH a required sandbox refuses to start", `${why}; Seatbelt cannot be taken away to see a required sandbox refuse`);
} else if (!sandboxed) {
  say(`SKIP  (e) ${NO_SANDBOX} in ${values.tools} or ${ROOT_TOOLS_DIR} (FOUNDATION.md 5a); nothing to put on the bots PATH`);
} else {
  const sandboxed = await session("sandbox", {
    settings: withAllow(generated, [`Bash(${SANDBOX_PROBE_COMMAND})`]),
    pathValue: botsPathValue.value,
    tool: { name: "Bash", input: { command: SANDBOX_PROBE_COMMAND, description: "List processes" } },
  });
  const e = evaluateSandboxProbe(sandboxed.files);
  check("e", `(e) with ${linuxTools.rootDir ?? botsPathValue.toolsBin} first on PATH, Bash runs in bubblewrap`, e.ok, e.detail);

  // A bwrap OpenBots does not take (older than 0.12.0, or of unknown version) ahead of its own build:
  // Claude's own check finds it usable, so only the settings keep a command out of it. They deny
  // the shell by name (botsRules.mjs, held by test/refusedBwrap.test.mjs); this is what Claude Code
  // makes of that, with every card allowed and a rule for the command too: in a new session, and in
  // one that was already running when the launcher wrote the deny (its first turn is the control).
  // Claude Code watches its settings file and takes a change up a moment later (2.1.352: not yet
  // when the next message comes at once, always after the wait here), so the wait is part of it.
  const SETTINGS_TAKEN_UP_MS = 6000;
  const command = (name) => ({ name: "Bash", input: { command: `echo ran > ${name}`, description: "Write a file" } });
  const open = withAllow(generated, ["one.txt", "two.txt", "three.txt"].map((name) => `Bash(echo ran > ${name})`));
  const shut = { ...open, permissions: { ...open.permissions, deny: [...open.permissions.deny, ...SHELL_TOOLS] } };
  const ran = (run, name) => fs.existsSync(path.join(run.botDir, name));
  const said = (run) => toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content))).join(" | ").replace(/\s+/g, " ").slice(0, 300);
  const fresh = await session("refused-bwrap", { settings: shut, pathValue: botsPathValue.value, tool: command("one.txt"), sdk: allowOnce });
  check("e-refused", "(e-refused) while Claude Code would run a bwrap OpenBots does not take, a new session's command never runs, whatever allows it", !ran(fresh, "one.txt") && toolResults(fresh.files).length > 0 && toolResults(fresh.files).every((block) => block.is_error === true), `ran: ${ran(fresh, "one.txt")}; result: ${said(fresh)}`);
  const live = await session("refused-bwrap-live", {
    settings: open,
    pathValue: botsPathValue.value,
    script: { key: "refusedbwraplive", turns: [[command("one.txt")], [command("two.txt")], [command("three.txt")]] },
    followUps: ["TURN-1", "TURN-2"],
    onTurnEnd: (turn) => {
      writeSessionSettings(settingsFile, turn === 0 ? shut : open);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SETTINGS_TAKEN_UP_MS);
    },
    sdk: allowOnce,
  });
  check(
    "e-refused-live",
    "(e-refused-live) a session already running stops within seconds once the launcher denies the shell, and runs commands again once it is given back (control: its first turn's command ran)",
    ran(live, "one.txt") && !ran(live, "two.txt") && ran(live, "three.txt"),
    `ran: ${["one.txt", "two.txt", "three.txt"].map((name) => ran(live, name)).join(", ")}; results: ${said(live)}`,
  );

  // Which bwrap ran it, seen from the host: every bwrap under the session's Claude while a command
  // runs, by its executable, from a watcher process of its own (bwrapWatcher.mjs: a bwrap whose
  // command fails at once lives a few ms). Claude Code 2.1.352 runs a root-owned one ahead of the
  // tools dir's, and the header must never name one binary while another runs the Bots' commands.
  let watcher = null;
  let watch = () => {};
  const watched = new Promise((resolve) => {
    watch = resolve;
  });
  const waited = await session("which-bwrap", {
    settings: withAllow(generated, ["Bash(sleep 3)"]),
    pathValue: botsPathValue.value,
    tool: { name: "Bash", input: { command: "sleep 3", description: "Wait" } },
    onSpawn: (child) => {
      watcher = spawn(process.execPath, [path.join(import.meta.dirname, "..", "bwrapWatcher.mjs"), String(child.pid), "60000"], { stdio: ["ignore", "pipe", "ignore"] });
      let out = "";
      watcher.stdout.on("data", (chunk) => (out += chunk));
      watcher.on("close", () => watch(out));
    },
  });
  const report = watcher === null ? "[]" : await Promise.race([watched, new Promise((resolve) => setTimeout(() => resolve(null), 5000))]);
  if (report === null && watcher.exitCode === null) watcher.kill();
  let seen = [];
  try {
    seen = JSON.parse(report ?? "[]");
  } catch {
    seen = [];
  }
  const expected = claudeRunsBwrap === null ? null : fs.realpathSync(claudeRunsBwrap);
  check("e-bwrap", `(e-bwrap) the bwrap that runs a Bot's command is the one the header names (${claudeRunsBwrap})`, seen.length > 0 && seen.every((entry) => entry.exe === expected), `seen: ${seen.map((entry) => `${entry.exe} (AppArmor: ${entry.label ?? "none"})`).join(", ") || (report === null ? "the watcher never answered" : "none")}; result: ${toolResults(waited.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content))).join(" | ").slice(0, 160)}`);
}
if (SEATBELT) {
  // N/A above.
} else if (systemBwrap) {
  na("e-control", "(e) control: without the tools on PATH a required sandbox refuses to start", `the system PATH has its own bwrap (${systemBwrap})`);
} else {
  const refused = await session("no-tools", { settings: generated, pathValue: SYSTEM_PATH });
  check("e-control", "(e) control: without the tools on PATH a required sandbox refuses to start", /sandbox required but unavailable/.test(refused.output), refused.output.trim().split("\n")[0]?.slice(0, 160));
}
