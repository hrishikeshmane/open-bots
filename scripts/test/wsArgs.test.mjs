import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { outsideTestArgs, sortWsPackages, wsPnpmArgs } from "../lib/wsArgs.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
// Without NODE_TEST_CONTEXT, a test run ws.mjs starts reports as at a terminal, not to this runner.
const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
const ws = (...args) => spawnSync(process.execPath, [path.join(repoRoot, "scripts", "ws.mjs"), ...args], { cwd: repoRoot, encoding: "utf8", env });

describe("node scripts/ws.mjs: what pnpm runs", () => {
  it("one test file: the file reaches the script as its own argument, with no `--` in front (vitest ignores what follows one, and ran the whole suite)", () => {
    const { args } = wsPnpmArgs(["test", "@open-bots/bot-web", "--", "src/features/chat/wordFade.render.test.tsx"]);
    assert.deepEqual(args, ["--filter=@open-bots/bot-web", "--workspace-concurrency=1", "--reporter-hide-prefix", "run", "--if-present", "test", "src/features/chat/wordFade.render.test.tsx"]);
  });

  it("a flag for the script passes on the same way (dev --port)", () => {
    const { args } = wsPnpmArgs(["dev", "@open-bots/bot-web", "--", "--port", "5175"]);
    assert.deepEqual(args.slice(-3), ["dev", "--port", "5175"]);
    assert.equal(args.includes("--"), false);
  });

  it("no package named: every @open-bots/* package bar the opt-in ones that aren't installed", () => {
    const { args, skipped } = wsPnpmArgs(["typecheck"], [{ name: "@open-bots/bot-mobile" }]);
    assert.deepEqual(args.slice(0, 2), ["--filter=@open-bots/*", "--filter=!@open-bots/bot-mobile"]);
    assert.deepEqual(skipped, [{ name: "@open-bots/bot-mobile" }]);
    assert.deepEqual(args.slice(-1), ["typecheck"]);
  });

  it("a named package is never filtered out, and no script is no command", () => {
    const { args, skipped } = wsPnpmArgs(["test", "@open-bots/bot-kit"], [{ name: "@open-bots/bot-mobile" }]);
    assert.deepEqual(skipped, []);
    assert.equal(args[0], "--filter=@open-bots/bot-kit");
    assert.equal(args.some((arg) => arg.startsWith("--filter=!")), false);
    assert.equal(wsPnpmArgs([]), null);
  });
});

describe("node scripts/ws.mjs: a named package it cannot find is never a pass", () => {
  const known = { inside: ["@open-bots/bot-kit", "@open-bots/bot-web"], outside: [{ dir: "apps/openbots", names: ["openbots", "@open-bots/openbots"] }] };

  it("sorts names into ours, the launcher (by either name), pnpm patterns and mistakes", () => {
    const sorted = sortWsPackages(["test", "@open-bots/bot-kit", "@open-bots/openbots", "@open-bots/bot-kitt", "./packages/x", "@open-bots/*", "--", "test/a.test.mjs"], known);
    assert.deepEqual(sorted.inside, ["@open-bots/bot-kit", "./packages/x", "@open-bots/*"]);
    assert.deepEqual(sorted.outside.map(({ dir }) => dir), ["apps/openbots"]);
    assert.deepEqual(sorted.unknown, ["@open-bots/bot-kitt"]);
    assert.deepEqual(sorted.extra, ["test/a.test.mjs"]);
    assert.deepEqual(sortWsPackages(["test", "openbots"], known).outside.map(({ dir }) => dir), ["apps/openbots"]);
  });

  it("runs the launcher's tests as npm run check does: every file, or the ones given", () => {
    assert.deepEqual(outsideTestArgs("apps/openbots", [], ["a.test.mjs", "b.test.mjs"]), ["--import", "./test/standInPath.mjs", "--test", "test/a.test.mjs", "test/b.test.mjs"]);
    assert.deepEqual(outsideTestArgs("apps/openbots", ["test/b.test.mjs"], ["a.test.mjs", "b.test.mjs"]), ["--import", "./test/standInPath.mjs", "--test", "test/b.test.mjs"]);
    assert.deepEqual(outsideTestArgs("apps/desktop", [], ["c.test.mjs"]), ["--test", "test/c.test.mjs"]);
  });

  it("a misspelt package stops the run by name", () => {
    const run = ws("test", "@open-bots/bot-kitt");
    assert.notEqual(run.status, 0);
    assert.match(run.stderr + run.stdout, /no package named @open-bots\/bot-kitt/);
  });

  it("the launcher's name runs its tests (one small file here), and another script there says where to run it", () => {
    const run = ws("test", "@open-bots/openbots", "--", "test/restartIntent.test.mjs");
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /pass [1-9]/);
    const build = ws("build", "openbots");
    assert.notEqual(build.status, 0);
    assert.match(build.stderr + build.stdout, /openbots is installed with npm in apps\/openbots, outside the pnpm workspace/);
  });
});
