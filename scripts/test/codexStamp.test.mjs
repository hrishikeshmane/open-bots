// Where a passing verify:codex-bots-offline writes its stamp (scripts/lib/codexOffline.mjs
// codexStampDirs): the dev root's control dir, an install's only when the person names it.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { codexStampDirs } from "../lib/codexOffline.mjs";

describe("codexStampDirs", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-stamp-")));
  after(() => fs.rmSync(home, { recursive: true, force: true }));
  // A person's install at its default place, with a control folder; the dev root has one too.
  const installControl = path.join(home, ".openbots", "control");
  const devControl = path.join(home, "opne-bots-dev", "control");
  fs.mkdirSync(installControl, { recursive: true });
  fs.mkdirSync(devControl, { recursive: true });
  const where = (options) => codexStampDirs({ home, resolveLayout, controlPaths, ...options });

  it("stamps the dev root only, and says it left the install alone, with OPEN_BOTS_HOME unset", () => {
    const { dirs, skipped } = where({ env: {} });
    assert.deepEqual(dirs, [devControl]);
    assert.deepEqual(skipped.map(({ dir }) => dir), [installControl]);
    assert.match(skipped[0].why, /--stamp-root/);
  });

  it("stamps an install when named: --stamp-root, or OPEN_BOTS_HOME set", () => {
    assert.deepEqual(where({ env: {}, stampRoot: path.join(home, ".openbots") }).dirs, [devControl, installControl]);
    assert.deepEqual(where({ env: { OPEN_BOTS_HOME: path.join(home, ".openbots") } }).dirs, [devControl, installControl]);
  });

  it("skips a dev root inside the install unless named, and folders that don't exist", () => {
    const inside = path.join(home, ".openbots", "dev");
    fs.mkdirSync(path.join(inside, "control"), { recursive: true });
    const { dirs, skipped } = where({ env: { OPEN_BOTS_DEV_DIR: inside } });
    assert.deepEqual(dirs, []);
    assert.deepEqual(skipped.map(({ dir }) => dir).sort(), [path.join(inside, "control"), installControl].sort());
    assert.deepEqual(where({ env: { OPEN_BOTS_DEV_DIR: path.join(home, "no-such-dev") } }).dirs, []);
  });
});
