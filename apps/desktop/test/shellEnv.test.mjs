import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { SHELL_ENV_NAMES, captureCommand, captureShellEnvironment, environmentPatch, extractEnvironment, loginShellCandidates, mergePaths, readShellCache, runProbe, shellCacheKey, writeShellCache } from "../src/shellEnv.mjs";

test("a real shell prints what the capture command asks for, between markers", () => {
  const output = execFileSync("/bin/sh", ["-c", captureCommand(["PATH", "AWS_REGION", "UNSET_ONE"])], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", AWS_REGION: "us-west-2" } });
  assert.deepEqual(extractEnvironment(`motd noise\n${output}`, ["PATH", "AWS_REGION", "UNSET_ONE"]), { PATH: "/usr/bin:/bin", AWS_REGION: "us-west-2" });
  assert.throws(() => captureCommand(["BAD;NAME"]));
});

test("a profile's DEBUG trap that echoes every command doesn't print the markers into the capture", () => {
  const names = ["PATH", "AWS_REGION"];
  const echoing = `trap 'echo "$BASH_COMMAND"' DEBUG; ${captureCommand(names, "/bin/bash")}`;
  // No startup files: bash reads ~/.bashrc by itself when its stdin is a network socket (an agent's shell, ssh).
  const output = execFileSync("/bin/bash", ["--norc", "--noprofile", "-c", echoing], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", AWS_REGION: "us-west-2" } });
  assert.deepEqual(extractEnvironment(output, names), { PATH: "/usr/bin:/bin", AWS_REGION: "us-west-2" });
});

test("the shell's PATH comes first, and the app keeps what it was opened with", () => {
  const patch = environmentPatch(
    { PATH: "/Users/u/.nvm/versions/node/v24/bin:/usr/bin", AWS_REGION: "us-west-2", LANG: "en_GB.UTF-8" },
    { PATH: "/usr/bin:/bin", AWS_REGION: "eu-west-1" },
  );
  assert.deepEqual(patch, { PATH: "/Users/u/.nvm/versions/node/v24/bin:/usr/bin:/bin", LANG: "en_GB.UTF-8" });
  assert.equal(environmentPatch({}, { PATH: "/usr/bin" }, { launchctlPath: "/opt/homebrew/bin:/usr/bin" }).PATH, "/opt/homebrew/bin:/usr/bin", "launchd's PATH when no shell answered");
  assert.equal(environmentPatch({}, { PATH: "/usr/bin" }).LC_CTYPE, "en_US.UTF-8", "a Finder launch has no locale");
  assert.equal(mergePaths("/a:/b", "/b:/c"), "/a:/b:/c");
  assert.deepEqual(loginShellCandidates("darwin", "/bin/bash", "/bin/zsh"), ["/bin/bash", "/bin/zsh"]);
  // null: no account shell (undefined would look up this machine's, bash on most Linux).
  assert.deepEqual(loginShellCandidates("darwin", undefined, null), ["/bin/zsh"]);
  assert.deepEqual(loginShellCandidates("linux", undefined, null), ["/bin/bash"]);
  assert.deepEqual(loginShellCandidates("linux", "/usr/bin/fish", "/bin/bash"), ["/usr/bin/fish", "/bin/bash"]);
});

test("an app opened from the Finder finds claude in a version manager's folder through the login shell", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-shell-"));
  try {
    const nvmBin = path.join(home, ".nvm", "versions", "node", "v24.13.0", "bin");
    fs.mkdirSync(nvmBin, { recursive: true });
    const profile = path.join(home, "profile.sh");
    fs.writeFileSync(profile, `export PATH="${nvmBin}:$PATH"\nexport CLAUDE_CODE_USE_BEDROCK=1\nexport ANTHROPIC_API_KEY=sk-test\n`);
    // A login shell that reads the profile, as zsh -il reads ~/.zshrc.
    const shell = path.join(home, "loginsh");
    fs.writeFileSync(shell, `#!/bin/sh\n. "${profile}"\nshift\nexec /bin/sh -c "$1"\n`, { mode: 0o755 });
    const finder = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: shell, HOME: home };
    const { patch, from } = await captureShellEnvironment({ env: finder, platform: "darwin", shells: [shell] });
    assert.equal(from, "login-shell");
    assert.equal(patch.PATH.split(":")[0], nvmBin);
    assert.equal(patch.CLAUDE_CODE_USE_BEDROCK, "1");
    assert.equal(patch.ANTHROPIC_API_KEY, undefined, "no credential is read from the shell");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a shell that never answers costs at most the timeout, and launchd's PATH is used instead", async () => {
  const calls = [];
  const exec = async (command, args) => {
    calls.push(command);
    return command === "/bin/launchctl" ? "/opt/homebrew/bin:/usr/bin\n" : "";
  };
  const { patch, from } = await captureShellEnvironment({ env: { PATH: "/usr/bin", SHELL: "/bin/zsh" }, platform: "darwin", exec, shells: ["/bin/zsh"] });
  assert.equal(from, "launchctl");
  assert.equal(patch.PATH, "/opt/homebrew/bin:/usr/bin");
  assert.ok(calls.includes("/bin/launchctl"));
});

test("a login shell that ignores SIGTERM and waits on input never holds the app up", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-shell-hang-"));
  try {
    const shell = path.join(dir, "stuck");
    // Ignores TERM, then a child of its own runs on while it waits: only killing the group ends both.
    fs.writeFileSync(shell, '#!/bin/sh\ntrap "" TERM\nsleep 30 &\nread line\nwait\n', { mode: 0o755 });
    const began = Date.now();
    // Only this shell: the account's own login shell would answer after it.
    const { patch, from } = await captureShellEnvironment({ env: { PATH: "/usr/bin:/bin", SHELL: shell }, platform: "linux", timeoutMs: 400, shells: [shell] });
    assert.ok(Date.now() - began < 3000, `gave up in ${Date.now() - began} ms`);
    assert.equal(from, null);
    assert.equal(patch.PATH, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the last capture comes back for the same shell and home, and only its known names", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-shell-cache-"));
  try {
    const file = path.join(dir, "shell-environment.json");
    const key = shellCacheKey({ SHELL: "/bin/zsh" }, "darwin");
    writeShellCache(file, key, { PATH: "/a:/b", AWS_REGION: "us-east-1", EVIL: "x" });
    assert.deepEqual(readShellCache(file, key), { PATH: "/a:/b", AWS_REGION: "us-east-1" });
    assert.equal(readShellCache(file, shellCacheKey({ SHELL: "/bin/bash" }, "darwin")), null, "another shell: capture again");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a probe past its time is killed with its group; one that has exited is not, whatever still holds its output", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-probe-"));
  const kill = process.kill;
  const sent = [];
  process.kill = (pid, signal) => (signal === 0 ? kill.call(process, pid, 0) : (sent.push([pid, signal]), kill.call(process, pid, signal)));
  try {
    const file = path.join(dir, "pid");
    const probe = (script) => runProbe("/bin/sh", ["-c", script], { env: { PATH: "/usr/bin:/bin" }, timeoutMs: 500 });
    assert.equal(await probe(`echo $$ > '${file}'; sleep 60; echo late`), "");
    const pid = Number(fs.readFileSync(file, "utf8"));
    assert.deepEqual(sent.splice(0), [[-pid, "SIGKILL"]]);
    // What its profile leaves behind ends by itself, a moment after the time is up.
    assert.equal(await probe("sleep 2 & echo out"), "");
    assert.deepEqual(sent, []);
  } finally {
    process.kill = kill;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the app takes where the person's own Claude Code and Codex keep their sign-ins from the shell", () => {
  for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]) assert.ok(SHELL_ENV_NAMES.includes(name), name);
});
