import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { signInCommand, signInScript } from "../src/signIn.mjs";

test("Sign in to Claude opens Terminal on `claude auth login`, with the login shell's PATH", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sign-in-"));
  try {
    const { command, args, file } = signInCommand({ dir, provider: "claude", binary: "/Users/o/.nvm/versions/node/v24.13.0/bin/claude", pathValue: "/Users/o/.nvm/versions/node/v24.13.0/bin:/usr/bin:/bin" });
    assert.deepEqual([command, args], ["/usr/bin/open", ["-a", "Terminal", file]]);
    assert.ok(file.endsWith("Sign in to Claude Code.command"), "a .command file is what Terminal opens");
    assert.equal(fs.statSync(file).mode & 0o777, 0o700);
    const text = fs.readFileSync(file, "utf8");
    assert.match(text, /^#!\/bin\/sh\nPATH='\/Users\/o\/\.nvm\/versions\/node\/v24\.13\.0\/bin:\/usr\/bin:\/bin'\nexport PATH\n/);
    assert.match(text, /\nexec '\/Users\/o\/\.nvm\/versions\/node\/v24\.13\.0\/bin\/claude' 'auth' 'login'\n$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Sign in to Codex logs in to the Codex Bots' own home, and the script really runs that", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sign-in-"));
  try {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    // A stand-in codex that prints what it was run with.
    fs.writeFileSync(path.join(bin, "codex"), '#!/bin/sh\necho "args=$* home=$CODEX_HOME"\n', { mode: 0o755 });
    const script = path.join(dir, "run.sh");
    fs.writeFileSync(script, signInScript({ provider: "codex", pathValue: `${bin}:/usr/bin:/bin`, env: { CODEX_HOME: "/state/codex-bots" } }).replace("\nclear\n", "\n"), { mode: 0o755 });
    assert.match(execFileSync(script, { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } }), /args=login home=\/state\/codex-bots/);
    // While the Bots use the owner's own sign-in, the window says that instead (main.mjs, codexSignIn.mjs codexLogin).
    assert.match(signInScript({ provider: "codex" }), /not your own Codex\./);
    assert.match(signInScript({ provider: "codex", shared: true }), /Your OpenBots Codex Bots use this sign-in\./);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
