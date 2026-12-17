// Where verify:codex-bots-offline puts its scratch host (scripts/lib/codexOffline.mjs
// codexScratchBase): the dev root, never a person's install unless --scratch names it.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { codexScratchBase } from "../lib/codexOffline.mjs";

describe("codexScratchBase", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-scratch-")));
  after(() => fs.rmSync(home, { recursive: true, force: true }));
  // A person's install exists and holds a Bot; the dev root does not exist yet.
  const install = path.join(home, ".openbots");
  fs.mkdirSync(path.join(install, "projects", "chief"), { recursive: true });
  const env = { HOME: home, OPEN_BOTS_HOME: install, OPEN_BOTS_DEV_DIR: path.join(home, "dev-root") };

  it("puts it under the dev root, not in an install that exists, with OPEN_BOTS_DEV unset", () => {
    assert.deepEqual(codexScratchBase({ env, resolveLayout }), { base: path.join(home, "dev-root", "scratch") });
    assert.deepEqual(codexScratchBase({ env: { ...env, OPEN_BOTS_DEV: "1" }, resolveLayout }), { base: path.join(home, "dev-root", "scratch") });
  });

  it("refuses a dev root inside the install, and takes a --scratch as named (the person's own choice)", () => {
    const inside = codexScratchBase({ env: { ...env, OPEN_BOTS_DEV_DIR: path.join(install, "dev") }, resolveLayout });
    assert.equal(inside.base, undefined);
    assert.match(inside.refusal, /inside the OpenBots install at .*: a check suite never writes there by itself/);
    assert.deepEqual(codexScratchBase({ scratch: path.join(install, "s"), env, resolveLayout }), { base: path.join(install, "s") });
  });
});
