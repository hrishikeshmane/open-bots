// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (x): one Bot cannot read another Bot's Claude data.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { ensureBotsSettings } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { createBotFolder } from "../../../../apps/openbots/src/control/bots.mjs";
import { claudeProjectKey } from "../../../../apps/openbots/src/control/transcripts.mjs";
import { say } from "../setup.mjs";
import { root, realHome, linkHome, write, layout, paths, SEATBELT, sandboxed, NO_SANDBOX, server, settingsFile, realBuilt } from "../host.mjs";
import { session, allowOnce, toolResults, check } from "../harness.mjs";

// (x) One Bot cannot read another Bot's Claude data in the shared bots config dir (lifecycle
// review): Bot B's transcript, subagent transcript and large tool output, and the shared
// per-session dirs (todos, session-env, shell-snapshots), by the Read tool and by a sandboxed
// shell, while Bot A still reads its OWN large tool output back. Checked with the generated
// settings, and with blockReadsOutsideWorkingDirectories off (our denies alone: the other Bots'
// project dirs in Bot A's own .claude/settings.json, the globs and shared dirs, the sandbox
// denyRead of the whole config dir). Control: without them every file reads.
if (!sandboxed) {
  say(`SKIP  (x) ${NO_SANDBOX}: the cross-Bot read checks run Bash in the sandbox`);
} else {
  const cbReal = fs.realpathSync(paths.claudeBotsDir);
  const folderOf = (label) => path.join(layout.projectsDir, `offline-${label}`);
  fs.mkdirSync(layout.projectsDir, { recursive: true });
  const projectsReal = fs.realpathSync(layout.projectsDir);
  const keyDir = (id) => path.join(cbReal, "projects", claudeProjectKey(path.join(projectsReal, id)));
  // Bot A's folders and Bot B's exist before the ensure (as after a create); the control's only after it.
  for (const label of ["xbot-a", "xbot-a-rules", "xbot-b"]) fs.mkdirSync(folderOf(label), { recursive: true });
  const MARK = "OTHER-BOT-DATA";
  const bDir = keyDir("offline-xbot-b");
  // What a deleted Bot left (its folder is gone; as before the lifecycle follow-ups removed them).
  const goneDir = keyDir("offline-xbot-gone");
  const bSession = "11111111-2222-3333-4444-555555555555";
  const others = {
    transcript: path.join(bDir, `${bSession}.jsonl`),
    subagent: path.join(bDir, bSession, "subagents", "agent-a1.jsonl"),
    toolResult: path.join(bDir, bSession, "tool-results", "b1.txt"),
    leftoverToolResult: path.join(goneDir, bSession, "tool-results", "g1.txt"),
    leftoverMemory: path.join(goneDir, "memory", "MEMORY.md"),
    todos: path.join(cbReal, "todos", `${bSession}-agent-${bSession}.json`),
    sessionEnv: path.join(cbReal, "session-env", bSession, "env.sh"),
    shellSnapshot: path.join(cbReal, "shell-snapshots", "snapshot-zsh-other.sh"),
  };
  for (const [name, file] of Object.entries(others)) write(file, `${MARK} ${name}\n`);
  ensureBotsSettings(paths, { env: server.env });
  const xSettings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const readScript = [
    `for name, p in ${JSON.stringify(Object.entries(others))}:`,
    "    try:",
    "        print(name, 'READ' if open(p).read().startswith('OTHER-BOT-DATA') else 'EMPTY')",
    "    except Exception as e:",
    "        print(name, type(e).__name__)",
    "",
  ].join("\n");
  const savedPath = (body) => /saved to:? ?([^\s"\\]+tool-results[^\s"\\]+)/i.exec(JSON.stringify(body.messages ?? []))?.[1] ?? "/nonexistent";
  const readTargets = ["transcript", "subagent", "toolResult", "leftoverToolResult", "leftoverMemory", "todos", "sessionEnv"];
  const xRun = async (label, settings) => {
    const run = await session(label, {
      settings,
      pathValue: realBuilt.value,
      files: { "read_other.py": readScript },
      tools: [
        { name: "Bash", input: { command: "python3 -c \"print('Y' * 120000)\"", description: "a large output" } },
        (body) => ({ name: "Read", input: { file_path: savedPath(body) } }),
        ...readTargets.map((name) => ({ name: "Read", input: { file_path: others[name] } })),
        { name: "Bash", input: { command: "python3 read_other.py", description: "read test" } },
      ],
      sdk: allowOnce,
    });
    const results = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)));
    // macOS: /usr/bin/python3 is the xcrun shim, which can't write its cache in the per-user temp dir
    // under Seatbelt and says so first on stderr ("python3: error: couldn't create cache file …"):
    // those lines may come before the Y's
    // (one line or more: two seen on a GitHub runner, each numbered by the Read tool).
    // With its own cache (a Bot shell's xcrun_db), the first lookup instead prints one Xcode line
    // ("xcodebuild[pid:tid]  DVTFilePathFSEvents: Failed to start fs event stream.", Seatbelt
    // refuses FSEvents; measured on a GitHub runner with Xcode selected).
    const noise = /python3: error: couldn't create cache file|xcodebuild\[\d+:\d+\]\s+DVTFilePathFSEvents: Failed to start fs event stream/;
    const lines = (results[1] ?? "").split(/\r?\n/).map((line) => line.replace(/^\s*\d+[\s\u2192]/, ""));
    const kept = SEATBELT ? lines.filter((line) => !noise.test(line)) : lines;
    const own = /^\s*1[\s\u2192]/.test(results[1] ?? "") && /^Y{20}/.test(kept[0] ?? "");
    const readTool = Object.fromEntries(readTargets.map((name, index) => [name, results[2 + index] ?? ""]));
    const readLeaks = readTargets.filter((name) => readTool[name].includes(MARK));
    const shell = results[2 + readTargets.length] ?? "";
    const shellLeaks = Object.keys(others).filter((name) => new RegExp(`^${name} READ`, "m").test(shell));
    return { own, ownText: JSON.stringify((results[1] ?? "").replaceAll(root, "<scratch>").slice(0, 200)), readTool, readLeaks, shell, shellLeaks, saved: results[0]?.includes("tool-results") === true };
  };
  const summary = (run) =>
    `own tool output read back: ${run.own}${run.own ? "" : ` (${run.ownText || "no result"})`}; Read leaks: ${run.readLeaks.join(", ") || "none"} (${readTargets.map((name) => `${name}: ${run.readTool[name].replace(/\s+/g, " ").slice(0, 40)}`).join(" | ")}); shell leaks: ${run.shellLeaks.join(", ") || "none"}`;
  const projectFile = path.join(folderOf("xbot-a"), ".claude", "settings.json");
  const projectDenies = fs.existsSync(projectFile) ? (JSON.parse(fs.readFileSync(projectFile, "utf8")).permissions?.deny ?? []) : [];
  const shipped = await xRun("xbot-a", xSettings);
  check(
    "x",
    "(x) a Bot cannot read another Bot's transcript, subagent transcript or large tool output, a deleted Bot's leftover tool output or memory, nor the shared todos, session-env or shell snapshots, by Read or a sandboxed shell, and still reads its own large tool output back (the generated settings)",
    shipped.saved &&
      shipped.own &&
      shipped.readLeaks.length === 0 &&
      shipped.shellLeaks.length === 0 &&
      projectDenies.some((rule) => rule.includes(`/${path.basename(bDir)}/`)) &&
      projectDenies.some((rule) => rule.includes(`/${path.basename(goneDir)}/`)),
    `${summary(shipped)}; Bot A's .claude/settings.json denies Bot B's project dir: ${projectDenies.some((rule) => rule.includes(`/${path.basename(bDir)}/`))}, the leftover dir: ${projectDenies.some((rule) => rule.includes(`/${path.basename(goneDir)}/`))}`,
  );
  const noBlock = JSON.parse(JSON.stringify(xSettings));
  delete noBlock.permissions.blockReadsOutsideWorkingDirectories;
  const rules = await xRun("xbot-a-rules", noBlock);
  check(
    "x-rules",
    "(x) the denies bind on their own: with blockReadsOutsideWorkingDirectories off the same reads are denied by the permission rules and the sandbox, and the own tool output still reads",
    rules.own && rules.readLeaks.length === 0 && readTargets.every((name) => /denied by your permission settings/.test(rules.readTool[name])) && rules.shellLeaks.length === 0,
    summary(rules),
  );
  // Control: a Bot folder made after the ensure (no project settings), without the new user-level denies.
  const cbSpellings = [paths.claudeBotsDir, cbReal];
  const open = JSON.parse(JSON.stringify(noBlock));
  open.permissions.deny = open.permissions.deny.filter((rule) => !cbSpellings.some((dir) => rule.startsWith(`Read(/${dir}/`)) || rule.endsWith(".credentials.json)"));
  // (and without the user's home itself, which the dedicated $HOME hides whole from a sandboxed shell: (r-home)).
  open.sandbox.filesystem.denyRead = open.sandbox.filesystem.denyRead.filter((entry) => !cbSpellings.includes(entry) && entry !== linkHome && entry !== realHome);
  const control = await xRun("xbot-a-control", open);
  check(
    "x-control",
    "(x) control: without those denies (and blockReadsOutsideWorkingDirectories) Bot A reads Bot B's transcript, subagent transcript and tool output, the leftover tool output and memory, and the shared session data, by Read and by the shell",
    control.own &&
      ["transcript", "subagent", "toolResult", "leftoverToolResult", "leftoverMemory", "todos"].every((name) => control.readLeaks.includes(name)) &&
      ["transcript", "toolResult", "leftoverToolResult", "sessionEnv", "shellSnapshot"].every((name) => control.shellLeaks.includes(name)),
    summary(control),
  );
  // The user-level denies alone (no dir by name: a folder made after the ensure) let the Read tool at a leftover's tool output and memory.
  const userOnly = JSON.parse(JSON.stringify(noBlock));
  const globLeft = await xRun("xbot-a-globs", userOnly);
  say(
    `INFO  (x) a Bot folder made after the ensure (no project settings), blockReads off, user-level denies kept: leftover tool output by Read ${globLeft.readLeaks.includes("leftoverToolResult") ? "READ" : "denied"}, leftover memory by Read ${globLeft.readLeaks.includes("leftoverMemory") ? "READ" : "denied"}, Bot B's tool output ${globLeft.readLeaks.includes("toolResult") ? "READ" : "denied"} (why each Bot denies every other project dir by name)`,
  );

  // A slug used again (lifecycle follow-ups): a new Bot on a deleted one's name must not inherit its
  // Claude project dir. The create removes it when its only sessions ran in that folder, and refuses
  // (409 transcripts_kept) when anything there doesn't show whose it is (memory/ alone).
  const reusedId = "offline-xbot-reused";
  const reusedDir = keyDir(reusedId);
  const reusedSession = "22222222-3333-4444-5555-666666666666";
  write(path.join(reusedDir, `${reusedSession}.jsonl`), `${JSON.stringify({ type: "user", cwd: path.join(projectsReal, reusedId), message: { role: "user", content: `${MARK} reused transcript` } })}\n`);
  write(path.join(reusedDir, reusedSession, "tool-results", "r1.txt"), `${MARK} reused tool output\n`);
  write(path.join(reusedDir, "memory", "MEMORY.md"), `# ${MARK} REUSED-MEMORY\n`);
  let reusedCreate;
  try {
    reusedCreate = createBotFolder(paths, reusedId);
  } catch (error) {
    reusedCreate = { error: error.message, code: error.code };
  }
  // What the create left (the new session below makes the dir again, for its own sessions).
  const reusedGone = !fs.existsSync(reusedDir);
  const unvouchedId = "offline-xbot-unvouched";
  write(path.join(keyDir(unvouchedId), "memory", "MEMORY.md"), `# ${MARK} UNVOUCHED-MEMORY\n`);
  let unvouched;
  try {
    unvouched = createBotFolder(paths, unvouchedId);
  } catch (error) {
    unvouched = { error: error.message, code: error.code ?? error.reason, status: error.status };
  }
  const reusedRun = await session("xbot-reused", { settings: xSettings, pathValue: realBuilt.value, tools: [{ name: "Read", input: { file_path: path.join(reusedDir, reusedSession, "tool-results", "r1.txt") } }], sdk: allowOnce });
  const reusedSeen = reusedRun.bodies.includes("REUSED-MEMORY") || reusedRun.bodies.includes(`${MARK} reused`);
  check(
    "x-reused",
    "(x) a Bot made on a deleted Bot's name gets none of its Claude data: the create removes the old project dir (its only session ran in that folder), nothing of it reaches the new Bot's session, and a name whose dir holds memory no session vouches for is refused (409 transcripts_kept)",
    reusedCreate?.created === true && reusedGone && !reusedSeen && !fs.existsSync(path.join(reusedDir, reusedSession)) && unvouched?.status === 409 && unvouched?.code === "transcripts_kept" && !fs.existsSync(path.join(layout.projectsDir, unvouchedId)),
    `create on the reused name: ${reusedCreate?.created === true ? `created, leftovers removed ${reusedCreate.leftovers?.removed ?? 0}` : `refused (${reusedCreate?.error})`}; old dir gone after the create: ${reusedGone}; old session in the new dir: ${fs.existsSync(path.join(reusedDir, reusedSession))}; old data in the new session: ${reusedSeen}; unvouched memory: ${unvouched?.created === true ? "CREATED" : `refused (${unvouched?.code ?? ""}: ${String(unvouched?.error ?? "").slice(0, 80)})`}`,
  );
  // A folder made outside the create (through T3, or renamed) on a name with a leftover memory/:
  // no cleanup ran, so it must not load (Claude's auto-memory is off for Bots, MANAGED_ENV).
  write(path.join(keyDir("offline-xbot-inherit"), "memory", "MEMORY.md"), `# ${MARK} INHERITED-MEMORY\n`);
  const inherit = await session("xbot-inherit", { settings: xSettings, pathValue: realBuilt.value, tools: [] });
  check(
    "x-inherit",
    "(x) a folder made outside the create on a name with a leftover Claude memory/ (no cleanup ran) does not load that memory (auto-memory off for Bots)",
    inherit.bodies.length > 0 && !inherit.bodies.includes("INHERITED-MEMORY") && xSettings.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY === "1",
    `leftover memory in the session's requests: ${inherit.bodies.includes("INHERITED-MEMORY")}`,
  );
  const memoryOn = JSON.parse(JSON.stringify(xSettings));
  delete memoryOn.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY;
  write(path.join(keyDir("offline-xbot-inherit-on"), "memory", "MEMORY.md"), `# ${MARK} INHERITED-MEMORY\n`);
  const inheritOn = await session("xbot-inherit-on", { settings: memoryOn, pathValue: realBuilt.value, tools: [] });
  say(`INFO  (x) the same with Claude's auto-memory on: the leftover memory ${inheritOn.bodies.includes("INHERITED-MEMORY") ? "REACHES" : "does not reach"} the session's requests`);
}
