// A download cache others can read or change is refused (another user could swap a checked
// download), and `openbots start` says why and the one command that fixes it, never "run
// `openbots setup`", which meets the same refusal (a person sent in a circle).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli } from "./standInServer.mjs";

describe("a download cache open to others", { skip: process.platform === "win32" }, () => {
  it("makes start say CACHE_NOT_PRIVATE and `chmod 700 <it>`, not SERVER_MISSING", async () => {
    const base = scratchDir("openbots-cache-open-");
    const cache = path.join(base, "cache");
    fs.mkdirSync(cache);
    fs.chmodSync(cache, 0o755);
    const [t3, web, control] = await freePorts(3);
    const env = { ...baseEnv(), OPEN_BOTS_HOME: path.join(base, "state"), OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_CACHE_DIR: cache, OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_TEST_DEFAULT_PORTS: `${t3},${web},${control}` };
    // --no-web: whether this checkout's web app is built (CI's launcher tests run before the build) is not this test's.
    const started = await cli(["start", "--print", "--no-web"], env);
    assert.equal(started.status, 1, started.stdout + started.stderr);
    assert.match(started.stderr, new RegExp(`the download cache ${cache.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")} is open to others \\(mode 755\\)`));
    assert.ok(started.stderr.includes(`run \`chmod 700 ${cache}\``), started.stderr);
    assert.match(started.stderr, / \(CACHE_NOT_PRIVATE\)$/m);
    assert.doesNotMatch(started.stderr, /SERVER_MISSING|openbots setup/);
    // The check stays: nothing was taken from it, and its mode is the person's to change.
    assert.equal(fs.statSync(cache).mode & 0o777, 0o755);
  });
});
