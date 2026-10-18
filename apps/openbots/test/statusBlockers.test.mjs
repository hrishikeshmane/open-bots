// `openbots status` leads with what blocks Bots (QA v0.4): the sandbox, the sign-in, Executor.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { statusBlockers } from "../src/statusBlockers.mjs";

describe("status blockers", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-blockers-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
  const paths = controlPaths(layout);
  const ok = { available: true, missing: [] };
  const blockers = (options = {}) => statusBlockers(layout, { env: {}, platform: "linux", sandbox: ok, executorTrouble: () => null, serviceEnv: {}, ...options });

  it("names a red sandbox, a Bots dir not set up, then not signed in, and Executor's trouble, in that order", () => {
    const all = blockers({ sandbox: { available: false, missing: ["bwrap fails its trial"] }, executorTrouble: () => "Executor stopped: it crashed 5 times" });
    assert.deepEqual(all.map((blocker) => blocker.id), ["sandbox", "sign-in", "apps"]);
    assert.match(all[0].text, /^the sandbox isn't ready \(bwrap fails its trial\): `openbots tools install`/);
    assert.equal(all[1].text, "the Bots aren't set up yet: `openbots setup`");
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    assert.equal(blockers()[0].text, `the Bots aren't signed in: \`CLAUDE_CONFIG_DIR=${paths.claudeBotsDir} claude auth login\``);
  });

  it("counts a login file, or a cloud or API-key sign-in the service keeps, as signed in", () => {
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    assert.deepEqual(blockers({ serviceEnv: { CLAUDE_CODE_USE_BEDROCK: "1" } }), []);
    assert.deepEqual(blockers({ env: { ANTHROPIC_API_KEY: "x" } }), []);
    fs.writeFileSync(path.join(paths.claudeBotsDir, ".credentials.json"), "{}");
    assert.deepEqual(blockers(), []);
  });

  it("leaves out what it can't judge: macOS (Claude's sandbox, the keychain login), a dev stack's sign-in", () => {
    assert.deepEqual(blockers({ platform: "darwin", sandbox: { available: false, missing: ["x"] } }), []);
    const dev = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } });
    assert.deepEqual(statusBlockers(dev, { env: {}, platform: "linux", sandbox: ok, executorTrouble: () => null, serviceEnv: {} }), []);
  });
});
