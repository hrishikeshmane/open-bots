// A managed Executor on a computer that can't run it (QA v0.4 bug 4): workerd needs glibc 2.35.
// Setup and Turn on apps don't turn it on there, and `status` says why; a crashing one is named.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { executorHostProblem, executorStatus, readExecutorConfig } from "../src/control/executor.mjs";
import { executorTrouble, turnOnExecutor } from "../src/executorCli.mjs";
import { resolveLayout } from "../src/paths.mjs";

const OLD = "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.26";

describe("Executor on an older system", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-executor-host-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const paths = controlPaths(resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } }));

  it("needs glibc 2.35, says so plainly, and never refuses where it can't tell", () => {
    assert.equal(executorHostProblem({ glibc: "2.26", compat: false }), OLD);
    assert.equal(executorHostProblem({ glibc: "2.26", compat: true }), null, "OpenBots' own system libraries stand in");
    assert.equal(executorHostProblem({ glibc: "2.34", compat: false }), "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.34");
    assert.equal(executorHostProblem({ glibc: "2.35" }), null);
    assert.equal(executorHostProblem({ glibc: "2.39" }), null);
    assert.equal(executorHostProblem({ glibc: "3.0" }), null);
    assert.equal(executorHostProblem({ glibc: null, musl: false }), null, "macOS: not refused");
    assert.match(executorHostProblem({ glibc: null, musl: true }), /^Connected apps are untested on musl systems \(such as Alpine\), so OpenBots doesn't start them here$/, "musl: untested, never tried");
  });

  it("Turn on apps sets nothing up and starts nothing there", async () => {
    await assert.rejects(turnOnExecutor(paths, { hostProblem: OLD }), (error) => error.message === OLD);
    assert.equal(readExecutorConfig(paths).config, null, "no executor.json written");
  });

  it("GET /v1/executor carries the reason while nothing is set up", async () => {
    assert.equal((await executorStatus(paths, { hostProblem: OLD })).hostProblem, OLD);
    assert.equal((await executorStatus(paths, { hostProblem: null })).hostProblem, null);
  });

  it("status names an Executor that can't run here, one that gave up and one that keeps crashing", () => {
    assert.match(executorTrouble(null, { hostProblem: OLD }), /^Connected apps need a newer system .* so Executor can't run here: `openbots executor off` turns apps off$/);
    const log = "/x/executor.log";
    assert.equal(executorTrouble({ running: true, quickFailures: 0, gaveUp: false, lastExit: null, log }, { hostProblem: null }), null);
    assert.match(executorTrouble({ running: false, quickFailures: 5, gaveUp: true, lastExit: { code: 1, signal: null }, log }, { hostProblem: null }), /^Executor stopped: it crashed 5 times in a row right after starting; last exit code 1 \(log \/x\/executor\.log\); `openbots executor start` tries again$/);
    assert.match(executorTrouble({ running: true, quickFailures: 3, gaveUp: false, lastExit: { code: null, signal: "SIGSEGV" }, log }, { hostProblem: null }), /^Executor keeps crashing: 3 times in a row; last exit signal SIGSEGV/);
  });
});
