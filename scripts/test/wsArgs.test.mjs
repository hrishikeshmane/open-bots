import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { wsPnpmArgs } from "../lib/wsArgs.mjs";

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
