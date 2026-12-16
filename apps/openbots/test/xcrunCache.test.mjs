// macOS: the lookup cache Apple's git and python3 stand-ins read in every Bot command (macDevTools.mjs).
// It decides which binary they run, in a Bot's shell and in Claude's own unsandboxed git, so it lives
// outside what a Bot may write, the bots settings deny writes to it by name, and a Bot can read it.
// Linux: none of it, byte for byte.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { managedRules } from "../src/control/botsRules.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { botsProviderEnvironment } from "../src/control/sandbox.mjs";
import { XCRUN_CACHE_ENV, xcrunCacheFile } from "../src/macDevTools.mjs";
import { canonicalPath, resolveLayout } from "../src/paths.mjs";

describe("the Bots' xcrun cache", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-xcrun-rules-")));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home: linkHome, env: {} });
  const file = xcrunCacheFile(paths.xcrunDir);

  it("lives in the state root, outside the Bots' temp root and every Bot folder", () => {
    assert.equal(path.dirname(file), paths.xcrunDir);
    assert.equal(path.dirname(paths.xcrunDir), layout.root);
    for (const writable of [paths.botTmpDir, paths.projectsDir, paths.roomsDir]) assert.ok(!canonicalPath(file).startsWith(`${canonicalPath(writable)}${path.sep}`), writable);
  });

  it("on a Mac: writes denied to its folder and the file by name, in every spelling, and its folder readable", () => {
    const mac = managedRules({ ...paths, platform: "darwin" });
    for (const entry of [paths.xcrunDir, file]) {
      for (const spelling of [entry, canonicalPath(entry)]) {
        assert.ok(mac.sandboxDenyWrite.includes(spelling), `sandbox write deny ${spelling}`);
        assert.ok(mac.deny.includes(`Write(/${spelling}/**)`) && mac.deny.includes(`Edit(/${spelling}/**)`), `Write/Edit deny ${spelling}`);
      }
    }
    assert.ok(mac.sandboxAllowRead.includes(paths.xcrunDir) && mac.sandboxAllowRead.includes(canonicalPath(paths.xcrunDir)), "readable to a Bot's shell");
    // The environment names exactly that file.
    const env = botsProviderEnvironment({ env: { PATH: "/usr/bin" }, botTmp: paths.botTmpDir, xcrunDir: paths.xcrunDir, platform: "darwin", home: linkHome, installDirs: [] });
    assert.deepEqual(env.filter((entry) => entry.name === XCRUN_CACHE_ENV), [{ name: XCRUN_CACHE_ENV, value: canonicalPath(file) }]);
  });

  it("on Linux: nothing of it in the rules or the environment", () => {
    const linux = managedRules({ ...paths, platform: "linux" });
    const all = JSON.stringify(linux);
    assert.equal(all.includes(paths.xcrunDir) || all.includes(canonicalPath(paths.xcrunDir)), false);
    const env = botsProviderEnvironment({ env: { PATH: "/usr/bin" }, botTmp: paths.botTmpDir, xcrunDir: paths.xcrunDir, platform: "linux", home: linkHome, installDirs: [] });
    assert.deepEqual(env.filter((entry) => entry.name === XCRUN_CACHE_ENV), []);
  });
});
