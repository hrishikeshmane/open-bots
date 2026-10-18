import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { SHIM_MARKER, shimText } from "../install-cli.mjs";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "install-cli.mjs");
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

describe("npm run install-cli (fresh-install QA FI-08)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-install-cli-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const shim = path.join(dir, "bin", "openbots");

  it("writes an executable shim that runs this checkout's launcher, and it runs", () => {
    const result = run("--dir", path.join(dir, "bin"));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /is not on your PATH: add `export PATH=/);
    assert.equal(fs.statSync(shim).mode & 0o777, 0o755);
    assert.ok(fs.readFileSync(shim, "utf8").includes(SHIM_MARKER));
    const help = spawnSync(shim, ["--help"], { encoding: "utf8" });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /^openbots: runs OpenBots/);
  });

  it("never replaces a file it did not write (--force does), and uninstalls only its own", () => {
    fs.writeFileSync(shim, "#!/bin/sh\necho mine\n", { mode: 0o755 });
    const refused = run("--dir", path.join(dir, "bin"));
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /was not written by install-cli; pass --force/);
    assert.equal(run("--dir", path.join(dir, "bin"), "--uninstall").status, 1);
    assert.ok(fs.existsSync(shim));
    assert.equal(run("--dir", path.join(dir, "bin"), "--force").status, 0);
    const removed = run("--dir", path.join(dir, "bin"), "--uninstall");
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(fs.existsSync(shim), false);
  });

  it("quotes the launcher's path for sh", () => {
    assert.match(shimText("/a b/it's $x/openbots.mjs"), /exec node '\/a b\/it'\\''s \$x\/openbots\.mjs' "\$@"/);
  });
});
