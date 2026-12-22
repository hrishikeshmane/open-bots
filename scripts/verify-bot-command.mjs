#!/usr/bin/env node
// `node scripts/verify-bot-command.mjs --expect refused | runs:<bwrap> --claude <native binary> [--tools <dir>] [--ports <a-b>]`:
// what happens to one plain Bash command of a Bot on THIS computer as it is now, through real Claude
// Code, with exactly the settings and the PATH the launcher writes here and every permission card
// allowed. `refused`: nothing ran, every call was an error, and those settings deny the shell,
// and no bwrap was seen from the host with a command in it (Claude Code still tries the one it finds
// with /bin/true as a session starts, before any command and with nothing of the Bot's in it:
// bwrapWatcher.mjs tells the two apart). `runs:<bwrap>`: it ran, and
// every bwrap seen from the host while a command ran was that file. The ubuntu-stock workflow asks
// it before setup's copy step, after it, and after its undo. The parts are verify:bots-offline's
// (scripts/lib/botsOffline): a scratch host, a local stub for the model, no sign-in and no model
// call. Exit: 0 as expected, 1 not, 2 no binary, no sandbox tools or a bad argument.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const at = process.argv.indexOf("--expect");
const expected = at === -1 ? "" : (process.argv.splice(at, 2)[1] ?? "");
if (expected !== "refused" && !/^runs:\/./.test(expected)) {
  console.error("usage: node scripts/verify-bot-command.mjs --expect refused | runs:<bwrap> --claude <native binary> [--tools <dir>] [--ports <a-b>]");
  process.exit(2);
}
const { say } = await import("./lib/botsOffline/setup.mjs");
const { root, generated, realBuilt, sandboxed, NO_SANDBOX } = await import("./lib/botsOffline/host.mjs");
const { session, allowOnce, toolResults, api } = await import("./lib/botsOffline/harness.mjs");
const { SHELL_TOOLS } = await import("../apps/openbots/src/control/botsPolicy.mjs");

let ok = false;
let ready = sandboxed;
try {
  if (!sandboxed) say(NO_SANDBOX);
  else {
    let watcher = null;
    let out = "";
    const run = await session("one-command", {
      settings: generated,
      pathValue: realBuilt.value,
      tools: [
        { name: "Bash", input: { command: "echo ran > ran.txt", description: "Write a file" } },
        { name: "Bash", input: { command: "sleep 3", description: "Wait" } },
      ],
      sdk: allowOnce,
      onSpawn: (child) => {
        watcher = spawn(process.execPath, [path.join(import.meta.dirname, "lib", "botsOffline", "bwrapWatcher.mjs"), String(child.pid), "60000"], { stdio: ["ignore", "pipe", "ignore"] });
        watcher.stdout.on("data", (chunk) => (out += chunk));
      },
    });
    if (watcher.exitCode === null) await Promise.race([new Promise((resolve) => watcher.on("close", resolve)), new Promise((resolve) => setTimeout(resolve, 5000))]);
    watcher.kill();
    let seen = null;
    try {
      seen = JSON.parse(out).filter((entry) => entry.command).map((entry) => entry.exe);
    } catch {
      seen = null;
    }
    const ran = fs.existsSync(path.join(run.botDir, "ran.txt"));
    const denied = SHELL_TOOLS.every((tool) => generated.permissions.deny.includes(tool));
    const results = toolResults(run.files);
    ok =
      expected === "refused"
        ? denied && !ran && seen !== null && seen.length === 0 && results.length > 0 && results.every((block) => block.is_error === true)
        : !denied && ran && seen !== null && seen.length > 0 && seen.every((exe) => exe === fs.realpathSync(expected.slice("runs:".length)));
    const said = results.map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content))).join(" | ").replace(/\s+/g, " ").slice(0, 300);
    say(`${ok ? "PASS" : "FAIL"}  expected ${expected}: the settings ${denied ? "deny" : "allow asking for"} the shell; ran.txt written: ${ran}; bwrap seen with a command in it: ${seen === null ? "the watcher never answered" : [...new Set(seen)].join(", ") || "none"}; Claude Code said: ${said}`);
  }
} catch (error) {
  ready = true;
  say(`FAIL  ${error?.stack ?? error}`);
} finally {
  api.close();
  fs.rmSync(root, { recursive: true, force: true });
}
process.exit(ok ? 0 : ready ? 1 : 2);
