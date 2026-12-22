// A command whose own write finds the disk full (the lock `stop` and `start` take first, a pairing
// link's files) says so as one, with DISK_FULL and what frees it: never INTERNAL's "open an issue",
// never a restart (which can't help until there is room).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { diskFullWords } from "../src/cli/context.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { freePort } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "openbots.mjs");

/** A preload that makes every fs.writeFileSync under FULL_UNDER fail as a full disk does. */
const PRELOAD = `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const root = process.env.FULL_UNDER;
const real = fs.writeFileSync;
fs.writeFileSync = (target, data, options) => {
  if (typeof target === "string" && target.startsWith(root)) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", errno: -28, syscall: "write" });
  return real(target, data, options);
};
syncBuiltinESMExports();
`;

/** A preload that makes the disk under FULL_UNDER read as full (statfs: no blocks free). */
const STATFS_FULL = `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const root = process.env.FULL_UNDER;
const real = fs.statfsSync;
fs.statfsSync = (target, options) => (typeof target === "string" && target.startsWith(root) ? { ...real(target, options), bavail: 0 } : real(target, options));
syncBuiltinESMExports();
`;

describe("a full disk in the openbots command", () => {
  it("diskFullWords names the disk and the step for ENOSPC and EDQUOT, and nothing for other errors", () => {
    const cli = { layout: { root: path.join(path.sep, "nowhere", "state") } };
    for (const code of ["ENOSPC", "EDQUOT"]) assert.match(diskFullWords(cli, { code }, "it couldn't be saved"), /^the disk holding .*state is full.*, so it couldn't be saved: free up some space on it, then run this again$/, code);
    assert.equal(diskFullWords(cli, { code: "EACCES" }, "x"), null);
    assert.equal(diskFullWords(cli, new Error("boom"), "x"), null);
    assert.match(diskFullWords({}, { code: "ENOSPC" }, "x"), /^the disk holding OpenBots' state folder is full, so x:/, "before the layout is known");
  });

  // DISK_FULL's next step says `openbots status` tells how much is left: also when the full disk
  // keeps OpenBots from starting, so nothing runs.
  it("`openbots status` on a stopped install names the full disk", async () => {
    const dir = scratchDir("openbots-cli-full-");
    try {
      const preload = path.join(dir, "statfs.mjs");
      fs.writeFileSync(preload, STATFS_FULL);
      const state = path.join(dir, "state");
      const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
      // Started once and stopped since (its ports are recorded), as after setup and `openbots stop`.
      fs.mkdirSync(layout.runDir, { recursive: true });
      fs.writeFileSync(path.join(layout.runDir, "ports.json"), JSON.stringify({ t3: await freePort(), web: await freePort(), control: await freePort() }));
      fs.mkdirSync(path.join(dir, "home"));
      const env = { HOME: path.join(dir, "home"), PATH: process.env.PATH, OPEN_BOTS_HOME: state, FULL_UNDER: state };
      const run = spawnSync(process.execPath, ["--import", preload, BIN, "status"], { env, encoding: "utf8", timeout: 30_000 });
      assert.match(run.stdout, /\[openbots\] not running/, run.stdout + run.stderr);
      assert.match(run.stdout, /\[openbots\] ! the disk holding .*state is full \(no room left\): OpenBots can't start or save anything until you free up some space on it\n/, run.stdout + run.stderr);
      // With room, nothing about the disk.
      const roomy = spawnSync(process.execPath, [BIN, "status"], { env, encoding: "utf8", timeout: 30_000 });
      assert.doesNotMatch(roomy.stdout, /the disk holding/, roomy.stdout);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("`openbots stop` whose lock can't be written says DISK_FULL, not INTERNAL", () => {
    const dir = scratchDir("openbots-cli-full-");
    try {
      const preload = path.join(dir, "full.mjs");
      fs.writeFileSync(preload, PRELOAD);
      const state = path.join(dir, "state");
      fs.mkdirSync(path.join(dir, "home"));
      const env = { HOME: path.join(dir, "home"), PATH: process.env.PATH, OPEN_BOTS_HOME: state, FULL_UNDER: state };
      const run = spawnSync(process.execPath, ["--import", preload, BIN, "stop"], { env, encoding: "utf8", timeout: 30_000 });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /\[openbots\] error: the disk holding .*state is full.*, so OpenBots couldn't save what this command needs\n\[openbots\] Free up some space[^\n]* \(DISK_FULL\)\n/, run.stderr);
      assert.match(run.stderr, / \(DISK_FULL\)$/m);
      assert.doesNotMatch(run.stderr, /INTERNAL|open an issue|ENOSPC/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
