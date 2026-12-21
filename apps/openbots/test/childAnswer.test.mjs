// The Codex Bots' short runs the launcher awaits (control/childAnswer.mjs: `codex --version` and the
// sandbox trial). Before, a run was answered only when its pipes closed: a Codex that ignored the
// timeout's SIGTERM, or left something running that held its stderr, held the install's Codex
// ensures, and every request waiting for them (`GET /v1/codex-bots`, a new Bot's folder), for good.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { childAnswer } from "../src/control/childAnswer.mjs";
import { codexSandboxTrialAsync } from "../src/control/codexBotsConfig.mjs";
import { codexVersionLineAsync } from "../src/control/codexVerify.mjs";
import { scratchDir } from "./scratch.mjs";

const root = fs.realpathSync(scratchDir("openbots-child-answer-"));
const left = [];
after(() => {
  // What a stand-in left running is stopped by the pid it wrote, so no process outlives the file.
  for (const file of left) {
    const pids = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").map(Number).filter((pid) => pid > 0) : [];
    for (const pid of pids) {
      try {
        process.kill(pid);
      } catch {
        // already gone
      }
    }
  }
  fs.rmSync(root, { recursive: true, force: true });
});

let made = 0;
/** A stand-in program: `body` after the shebang; `pidFile` is where a stand-in writes what it left running. */
function standIn(body) {
  made += 1;
  const file = path.join(root, `prog-${made}`);
  const pidFile = path.join(root, `left-${made}`);
  left.push(pidFile);
  fs.writeFileSync(file, `#!/bin/sh\n${body.replaceAll("PIDFILE", pidFile)}\n`, { mode: 0o755 });
  return file;
}
/** Resolves to the answer, or "never answered" after `ms`. */
const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve("never answered"), ms).unref())]);

describe("a short run the launcher awaits always answers", () => {
  it("answers a run that exits at once with its status and output", async () => {
    const file = standIn('echo "codex-cli 0.177.4"; echo oops >&2; exit 3');
    const answer = await childAnswer(file, [], { timeout: 5_000, env: { PATH: "/usr/bin:/bin" }, stdio: ["ignore", "pipe", "pipe"] });
    assert.equal(answer.status, 3);
    assert.equal(answer.stdout.trim(), "codex-cli 0.177.4");
    assert.equal(answer.stderr.trim(), "oops");
  });

  it("kills a run that ignores the timeout's SIGTERM", async () => {
    const file = standIn("trap '' TERM\nwhile :; do sleep 0.05; done");
    const started = Date.now();
    const answer = await within(childAnswer(file, [], { timeout: 200, env: { PATH: "/usr/bin:/bin" }, stdio: ["ignore", "ignore", "pipe"], killAfterMs: 300, pipeGraceMs: 200 }), 5_000);
    assert.notEqual(answer, "never answered");
    assert.equal(answer.signal, "SIGKILL");
    assert.ok(Date.now() - started < 3_000, `${Date.now() - started} ms`);
  });

  it("answers from the exit when something the run started still holds its stderr", async () => {
    // The run exits 0 at once; what it started keeps its stderr open for 4 s.
    const file = standIn("sleep 4 &\necho $! > PIDFILE\nexit 0");
    const started = Date.now();
    const answer = await within(childAnswer(file, [], { timeout: 5_000, env: { PATH: "/usr/bin:/bin" }, stdio: ["ignore", "ignore", "pipe"], pipeGraceMs: 200 }), 3_000);
    assert.notEqual(answer, "never answered");
    assert.equal(answer.status, 0);
    assert.ok(Date.now() - started < 2_000, `${Date.now() - started} ms`);
  });

  it("is what the sandbox trial and the version read run: a held pipe no longer holds them", async () => {
    const codex = standIn('[ "$1" = "--version" ] && { sleep 4 & echo $! > PIDFILE; echo "codex-cli 0.177.4"; exit 0; }\nsleep 4 >&2 &\necho $! >> PIDFILE\nexit 0');
    const dir = path.join(root, "home");
    fs.mkdirSync(dir, { recursive: true });
    const trial = await within(codexSandboxTrialAsync({ codex: { path: codex, realpath: codex, wrapper: false }, codexHome: dir, pathValue: "/usr/bin:/bin", configHash: "held", sleep: async () => {} }), 3_500);
    assert.equal(trial, null, "the trial ran and passed (exit 0), answered from its exit");
    const version = await within(codexVersionLineAsync(codex, { wrapper: true, env: { PATH: "/usr/bin:/bin" }, home: dir }), 3_500);
    assert.equal(version, "codex-cli 0.177.4");
  });
});
