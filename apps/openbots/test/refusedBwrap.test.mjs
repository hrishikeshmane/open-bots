// While the bwrap Claude Code would run the Bots' commands in is one OpenBots does not take (older
// than 0.12.0, or of unknown version), the Bots' settings deny the shell by name: Claude's own check
// finds that bwrap usable, so saying "not ready" alone would leave commands running in it.
// scripts/verify-bots-offline.mjs (e-refused) shows what real Claude Code makes of these settings.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { SHELL_TOOLS } from "../src/control/botsPolicy.mjs";
import { unmarked } from "../src/control/botsGateRules.cjs";
import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { OPTIONS_FILE } from "../src/control/botsSettingsState.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { refusedOnServerPath } from "../src/control/sandbox.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";
import { writeExecutable } from "./sandboxStandIns.mjs";

describe("the Bots' settings while Claude Code would run a refused bwrap", { skip: process.platform === "linux" ? false : "Linux only: macOS runs Bots' commands under Seatbelt" }, () => {
  const root = fs.realpathSync(scratchDir("openbots-refused-bwrap-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
  const base = controlPaths(layout, { home: root, env: {} });
  // A bwrap and socat beside `claude`, the only ones this PATH is given (the host's own come first where it has any: same answer).
  const bin = path.join(root, "bin");
  for (const name of ["claude", "bwrap", "socat"]) writeExecutable(path.join(bin, name), "#!/bin/sh\nexit 0\n");
  const env = { PATH: bin };
  const written = (says) => {
    ensureBotsSettings({ ...base, sandboxTrials: { trial: () => null, relayTrial: () => null, versionOf: () => says, rootTools: null } }, { env });
    return fs.readFileSync(path.join(base.claudeBotsDir, "settings.json"), "utf8");
  };

  it("deny the shell for an old one and for one that doesn't say, and nothing else changes; a new enough one gives it back, byte for byte", () => {
    const open = written("bubblewrap 0.13.1");
    for (const tool of SHELL_TOOLS) assert.ok(!JSON.parse(open).permissions.deny.includes(tool), tool);
    for (const says of ["bubblewrap 0.9.0", null]) {
      const shut = JSON.parse(written(says));
      const without = JSON.parse(open);
      for (const tool of SHELL_TOOLS) assert.ok(shut.permissions.deny.includes(tool), `${tool}, ${says}`);
      shut.permissions.deny = shut.permissions.deny.filter((rule) => !SHELL_TOOLS.includes(rule));
      // But the mark's hook, which names the version of the settings.
      assert.notDeepEqual(shut.hooks, without.hooks);
      assert.deepEqual(unmarked(shut), unmarked(without), "the deny is the only difference");
      assert.equal(written("bubblewrap 0.12.0"), open);
    }
  });

  it("deny it while the PATH the server still holds leads to such a bwrap, though the one built now does not", () => {
    // After the step with sudo: OpenBots' copy is first on the PATH built now, and the server has the one of before until the pickup writes it.
    const old = path.join(root, "old");
    writeExecutable(path.join(old, "bwrap"), "#!/bin/sh\necho 'bubblewrap 0.9.0'\n");
    const versionOf = (file) => (file.startsWith(old) ? "bubblewrap 0.9.0" : "bubblewrap 0.13.1");
    const serverHas = (value) => {
      fs.mkdirSync(path.dirname(base.t3SettingsFile), { recursive: true });
      fs.writeFileSync(base.t3SettingsFile, JSON.stringify({ providerInstances: { "claude-bots": { environment: [{ name: "PATH", value }] } } }));
    };
    const denied = () => {
      ensureBotsSettings({ ...base, sandboxTrials: { trial: () => null, relayTrial: () => null, versionOf, rootTools: null } }, { env });
      return JSON.parse(fs.readFileSync(path.join(base.claudeBotsDir, "settings.json"), "utf8")).permissions.deny.includes("Bash");
    };
    serverHas(`${old}:${bin}`);
    assert.equal(denied(), true);
    serverHas(`${bin}:${old}`);
    assert.equal(denied(), false);
    fs.rmSync(base.t3SettingsFile);
    assert.equal(denied(), false, "no server settings yet: the PATH built now is what it will get");
    // Claude Code takes a root-owned one ahead of the person's, whatever the order.
    const ownership = (dir, { owner }) => (owner === "root" && dir === old ? null : "not root's");
    const settings = { providerInstances: { "claude-bots": { environment: [{ name: "PATH", value: `${bin}:${old}` }] } } };
    assert.equal(refusedOnServerPath(settings, { ownership, versionOf })?.file, path.join(old, "bwrap"));
    for (const nothing of [null, {}, { providerInstances: { "claude-bots": { environment: [] } } }]) assert.equal(refusedOnServerPath(nothing, { versionOf }), null);
  });

  it("leave the shell to a person who turned the requirement off", () => {
    fs.mkdirSync(base.controlDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(base.controlDir, OPTIONS_FILE), JSON.stringify({ version: 1, sandbox: "optional", userMcpServers: [] }), { mode: 0o600 });
    assert.ok(!JSON.parse(written("bubblewrap 0.9.0")).permissions.deny.includes("Bash"));
  });
});
