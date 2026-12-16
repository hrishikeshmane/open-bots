// macOS: a Bot's shell gets `xcrun_db` in its own temp dir (botFolderSettings.mjs botShellEnv), so
// Apple's git and python3 stand-ins keep their lookup cache where only that Bot's shell writes, and
// stop printing "couldn't create cache file" before every command's output. Linux: nothing changes.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { botShellEnv, botShellPaths, ensureBotShell } from "../src/control/botFolderSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";

describe("a Bot shell's xcrun cache", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-shell-xcrun-")));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } });
  const paths = controlPaths(layout, { home: root, env: {} });
  const folder = path.join(layout.projectsDir, "chief");
  fs.mkdirSync(folder, { recursive: true });
  const shell = botShellPaths(paths, folder);

  it("on a Mac: names a file in the Bot's own temp dir, nowhere another Bot's shell or Claude itself reads", () => {
    const text = botShellEnv(shell, { platform: "darwin" });
    assert.ok(text.includes(`export xcrun_db='${path.join(shell.tmp, "xcrun_db")}'\n`), text);
    assert.ok(path.join(shell.tmp, "xcrun_db").startsWith(`${shell.dir}${path.sep}`), "inside this Bot's own shell dir");
    ensureBotShell({ ...paths, platform: "darwin" }, shell);
    assert.match(fs.readFileSync(shell.envFile, "utf8"), /^export xcrun_db=/m);
  });

  it("on Linux: the env file as before, byte for byte", () => {
    assert.equal(
      botShellEnv(shell, { platform: "linux" }),
      `# OpenBots: this Bot's shell (FOUNDATION.md §11j). The launcher rewrites this file.\nexport HOME='${shell.home}'\nexport TMPDIR='${shell.tmp}'\nunset XDG_CONFIG_HOME XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME\n`,
    );
    ensureBotShell({ ...paths, platform: "linux" }, shell);
    assert.doesNotMatch(fs.readFileSync(shell.envFile, "utf8"), /xcrun_db/);
  });
});
