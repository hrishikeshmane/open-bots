// A Mac without Apple's command line tools (src/macDevTools.mjs): the bots ensure reports it among
// its problems, which bot-web's warnings show, so a person who only opened the desktop app hears
// that a Bot's git and python3 can't run, and the one command that installs them. Terminal users
// already get it from `openbots setup` and `openbots status` (statusBlockers.mjs).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { MAC_DEV_TOOLS_MISSING } from "../src/macDevTools.mjs";
import { resolveLayout } from "../src/paths.mjs";

const ENV = { PATH: "/usr/bin:/bin" };

describe("the bots ensure on a Mac without Apple's command line tools", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-mactools-")));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "home", "opne-bots-dev") } });
  fs.mkdirSync(path.join(root, "home"), { recursive: true });
  const paths = controlPaths(layout, { home: path.join(root, "home"), env: {} });
  fs.mkdirSync(path.join(layout.projectsDir, "chief"), { recursive: true });
  fs.writeFileSync(path.join(layout.projectsDir, "chief", "bot.json"), "{}\n");

  it("reports them missing, once, only on a Mac and only when they are", () => {
    const asked = [];
    const tools = (state) => (options) => (asked.push(options.platform), { state, dir: null });
    const missing = ensureBotsSettings(paths, { env: ENV, platform: "darwin", devTools: tools("missing") }).problems;
    assert.equal(missing.filter((problem) => problem === MAC_DEV_TOOLS_MISSING).length, 1, missing.join("\n"));
    assert.match(MAC_DEV_TOOLS_MISSING, /xcode-select --install/);
    // bot-kit's readiness/warnings.ts MAC_TOOLS_MISSING titles it by this start.
    assert.ok(MAC_DEV_TOOLS_MISSING.startsWith("Apple's command line tools aren't installed"), MAC_DEV_TOOLS_MISSING);
    for (const state of ["ok", "unknown"]) assert.ok(!ensureBotsSettings(paths, { env: ENV, platform: "darwin", devTools: tools(state) }).problems.includes(MAC_DEV_TOOLS_MISSING), state);
    assert.ok(!ensureBotsSettings(paths, { env: ENV, platform: "linux", devTools: tools("missing") }).problems.includes(MAC_DEV_TOOLS_MISSING), "only a Mac's");
    assert.deepEqual(asked, ["darwin", "darwin", "darwin"], "a Linux ensure never asks");
  });
});
