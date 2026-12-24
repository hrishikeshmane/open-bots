// A script signals only what it started: by the handle `spawn` gave it (`child.kill()`), or through
// scripts/lib/ownProcesses.mjs, which checks each process again right before. A script that ended
// every process of one program on a shared machine by its name is why. So here:
//   everywhere (scripts/, apps/, packages/, .github/, install.sh): no pkill, killall and the like;
//   scripts/ and apps/desktop/scripts/: no signal by a pid, whatever found it;
//   the tests of the apps and packages: none in a file that also looks through the processes.
// The product's own stop and start (apps/*/src) keep their own checks and tests: they stop an
// install from an earlier run, which no handle reaches.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

const repo = path.resolve(import.meta.dirname, "..", "..");
/** Signals by pid that stay, each with how many and why. One more, or one fewer, fails. */
const ALLOWED = {
  "scripts/lib/ownProcesses.mjs": [2, "the helper"],
  "scripts/qa/systemd-e2e.mjs": [1, "a throwaway user's processes on a runner, by the pids its own unit names; sudo sends it"],
  "scripts/qa/t3-dedicated-home-e2e.ts": [1, "never run and left as it is: move it to reapOwnProcesses before it runs again"],
  "scripts/test/hostIsolation.test.mjs": [2, "what the test's own probe started, by the pids the probe prints"],
  "scripts/test/ownProcesses.test.mjs": [7, "the stand-in that keeps every signal of that test to what it started"],
  "scripts/test/install-sh-terminal.test.mjs": [1, "macOS: the job of the terminal the test itself opened"],
  "apps/openbots/test/cli.test.mjs": [2, "groups of children the test spawned detached, by their handle"],
  "apps/openbots/test/launcherBusy.test.mjs": [5, "holds and resumes the test's own OpenBots and its server, each proved its own first"],
  "apps/openbots/test/runtime.test.mjs": [1, "the group of the test's own child"],
  "apps/openbots/test/setupInterrupt.test.mjs": [4, "the process under test signals itself"],
};

/** The code of a file: its comment lines blank. */
const code = (text) => text.split("\n").map((line) => (/^\s*(\/\/|\/\*|\*|#)/.test(line) ? "" : line)).join("\n");
const BY_NAME = /\b(?:pkill|killall5?|taskkill|pidof|skill -)\b|\bStop-Process\b|\bfuser\s+-\w*k|\bxargs\b[^\n|;]*\bkill\b|\bkill\b[^\n;|]*(?:\$\(|`(?:pgrep|lsof|ps|cat)\b)/;
const LOOKS = /readdirSync\(\s*["'`]\/proc\/?["'`]|["'`](?:ps|pgrep|lsof|ss|netstat)["'`]\s*,|\/proc\/\$\{/;
/** The lines that signal a process by its pid (signal 0 only asks whether it is there). */
function signalsByPid(text) {
  const found = [];
  for (const match of text.matchAll(/\bprocess\s*(?:\?\.|\.|\[\s*["'`])\s*kill\b/g)) {
    const rest = text.slice(match.index + match[0].length, match.index + 400);
    if (/^["'`\]\s]*\((?:[^()\n]|\([^()\n]*\))*?,\s*0\s*\)/.test(rest)) continue;
    found.push(text.slice(0, match.index).split("\n").length);
  }
  // `kill` taken out of `process`, or run as a command (`spawn("kill", …)`, `sh -c "kill -9 …"`).
  for (const match of text.matchAll(/\{[^{}\n]*\bkill\b[^{}\n]*\}\s*=\s*process\b|\bfrom\s+["'`]node:process["'`]|(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|asUser|run)\(\s*["'`](?:\/bin\/|\/usr\/bin\/)?kill\b/g)) {
    if (/from\s/.test(match[0]) && !/\bkill\b/.test(text.slice(text.lastIndexOf("import", match.index), match.index))) continue;
    found.push(text.slice(0, match.index).split("\n").length);
  }
  return found;
}
/** What is wrong with `text` as the file `file`: `file:line reason`. */
function problems(file, text) {
  const own = code(text);
  const lines = own.split("\n");
  const out = lines.flatMap((line, index) => (BY_NAME.test(line) ? [`${file}:${index + 1} picks processes by name, port or a lookup`] : []));
  const script = /^(?:scripts|apps\/desktop\/scripts)\//.test(file);
  const test = /^(?:apps|packages)\/[^/]+\/(?:test|src\/.*\.test\.)/.test(file);
  if (!script && !(test && LOOKS.test(own))) return out;
  const signals = signalsByPid(own);
  const allowed = ALLOWED[file]?.[0] ?? 0;
  if (signals.length === allowed) return out;
  return [...out, ...(signals.length === 0 ? [`${file} has none of the ${allowed} signals ALLOWED counts: take it off`] : signals.map((line) => `${file}:${line} signals a process by its pid (${signals.length} in the file, ${allowed} allowed): use the child's own kill(), or scripts/lib/ownProcesses.mjs`))];
}

const SELF = "scripts/test/ownProcessesOnly.test.mjs";
const listed = () =>
  spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "scripts", "apps", "packages", ".github", "install.sh", "package.json"], { cwd: repo, encoding: "utf8" })
    .stdout.split("\n")
    .filter((file) => /\.(?:[cm]?[jt]sx?|sh|ya?ml|json|py)$/.test(file) && file !== SELF && fs.existsSync(path.join(repo, file)));

describe("scripts signal only what they started", () => {
  it("nothing in the repo picks a process by name, and no script signals one by a pid it looked up", () => {
    const files = listed();
    assert.ok(files.length > 500 && files.includes("scripts/lib/ownProcesses.mjs"), `${files.length} files read`);
    assert.deepEqual(files.flatMap((file) => problems(file, fs.readFileSync(path.join(repo, file), "utf8"))), []);
    assert.deepEqual(Object.keys(ALLOWED).filter((file) => !files.includes(file)), [], "each allowed file is still there");
  });

  it("fails on each way to do it", () => {
    const bad = [
      ["scripts/qa/new.ts", 'execFileSync("pkill", ["-f", "codex app-server"]);'],
      ["scripts/qa/new.ts", 'spawnSync("killall", ["node"]);'],
      [".github/workflows/new.yml", "        run: pkill -f vite || true"],
      ["install.sh", "kill $(pgrep openbots)"],
      ["scripts/new.sh", "lsof -ti :8940 | xargs kill -9"],
      ["scripts/new.sh", "fuser -k 8940/tcp"],
      ["apps/openbots/src/new.mjs", 'spawnSync("pkill", ["openbots"]);'],
      ["scripts/qa/new.ts", 'for (const pid of fs.readdirSync("/proc")) process.kill(Number(pid), "SIGTERM");'],
      ["scripts/qa/new.ts", "process.kill(Number(fs.readFileSync(file)));"],
      ["scripts/qa/new.ts", 'process.kill(-child.pid, "SIGKILL");'],
      ["scripts/lib/new.mjs", "const { kill } = process;"],
      ["scripts/lib/new.mjs", 'import { kill } from "node:process";'],
      ["scripts/lib/new.mjs", 'process["kill"](pid, name);'],
      ["scripts/lib/new.mjs", "pids.forEach(process.kill);"],
      ["scripts/lib/new.mjs", 'spawnSync("kill", ["-9", pid]);'],
      ["scripts/lib/new.mjs", 'execSync(`kill -9 ${pid}`);'],
      ["apps/desktop/scripts/new.mjs", 'process.kill(pid, "SIGTERM");'],
      ["apps/openbots/test/new.test.mjs", 'const pid = spawnSync("pgrep", ["openbots"]).stdout; process.kill(pid);'],
      ["scripts/lib/ownProcesses.mjs", 'process.kill(1, "SIGTERM"); process.kill(2, "SIGTERM"); process.kill(3, "SIGTERM");'],
    ];
    for (const [file, text] of bad) assert.notDeepEqual(problems(file, text), [], `${file}: ${text}`);
  });

  it("passes a child's own kill, a question, a comment and a test that signals its own child", () => {
    const good = [
      ["scripts/qa/new.ts", 'child.kill("SIGTERM");'],
      ["scripts/qa/new.ts", "  // pkill -f would end everyone's"],
      ["scripts/qa/new.ts", "process.kill(pid, 0);"],
      ["scripts/qa/new.ts", "process.kill(Number(text), 0);"],
      ["scripts/qa/new.ts", 'import * as process from "node:process";'],
      ["scripts/qa/new.ts", 'signalEach(treeOf(child), "SIGKILL"); const { signal } = child;'],
      ["apps/openbots/test/new.test.mjs", 'process.kill(child.pid, "SIGSTOP");'],
    ];
    for (const [file, text] of good) assert.deepEqual(problems(file, text), [], `${file}: ${text}`);
  });
});
