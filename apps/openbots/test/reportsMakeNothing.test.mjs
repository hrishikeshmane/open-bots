// A report about how the Bots are set up only looks at their config dirs. A dir there says its Bots are set up (the launcher
// writes the settings of one that is there), and the person can delete it at any moment: also right
// after a report saw it, while the report still reads. The report then says it is gone; it never makes
// it again.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, describe, it } from "node:test";

import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { connectorSandboxPolicy, readBotsModels } from "../src/control/botsSettingsState.mjs";
import { codexBotsInfo } from "../src/control/codexBotsConfig.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";

const ENV = { PATH: "/usr/bin:/bin" };
const cjsFs = createRequire(import.meta.url)("node:fs");
const originals = { existsSync: cjsFs.existsSync, lstatSync: cjsFs.lstatSync };
const restore = () => {
  Object.assign(cjsFs, originals);
  syncBuiltinESMExports();
};
afterEach(restore);
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-reports-")));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } }), { home: path.join(root, "home"), env: {} });

/** Runs `report` with `dir` deleted right after its `nth` look at it; how many looks it took. */
function deletedAfterLook(dir, nth, report) {
  let looks = 0;
  for (const name of ["existsSync", "lstatSync"]) {
    cjsFs[name] = (target, ...rest) => {
      const seen = originals[name](target, ...rest);
      if (target === dir && ++looks === nth) fs.rmSync(dir, { recursive: true, force: true });
      return seen;
    };
  }
  syncBuiltinESMExports();
  try {
    report();
  } finally {
    restore();
  }
  return looks;
}

describe("a report never makes a Bots' config dir again", () => {
  for (const [name, dir, file, report] of [
    ["GET /v1/bots-provider, and the end of every settings write", paths.claudeBotsDir, "settings.json", () => botsProviderInfo(paths, { env: ENV })],
    ["the connector rule's look at the sandbox", paths.claudeBotsDir, "settings.json", () => connectorSandboxPolicy(paths, { env: ENV })],
    ["the models Bots can use", paths.claudeBotsDir, "settings.json", () => readBotsModels(paths, { env: ENV })],
    ["GET /v1/codex-bots", paths.codexBotsDir, "config.toml", () => codexBotsInfo(paths, { env: ENV })],
  ]) {
    it(`${name}: not set up, it stays that way`, () => {
      fs.rmSync(dir, { recursive: true, force: true });
      report();
      assert.equal(fs.existsSync(dir), false);
    });

    it(`${name}: deleted after any of its looks, it stays deleted`, () => {
      let nth = 1;
      for (; ; nth += 1) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(dir, file), file.endsWith(".json") ? "{}\n" : "");
        const looks = deletedAfterLook(dir, nth, report);
        if (looks < nth) break;
        assert.equal(fs.existsSync(dir), false, `deleted after look ${nth}`);
      }
      assert.ok(nth > 1, "the report looked at it");
    });
  }
});
