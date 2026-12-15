import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { botsProviderInfo, usesBedrock } from "../src/control/botsProviderInfo.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";

describe("the Bots' Bedrock sign-in, for readiness's sign-in hint (QA v0.5)", () => {
  it("is on only when CLAUDE_CODE_USE_BEDROCK is turned on in one of the env objects", () => {
    assert.equal(usesBedrock([{ CLAUDE_CODE_USE_BEDROCK: "1" }]), true);
    assert.equal(usesBedrock([{}, null, { CLAUDE_CODE_USE_BEDROCK: " true " }]), true);
    for (const value of ["", "0", "false", "no"]) assert.equal(usesBedrock([{ CLAUDE_CODE_USE_BEDROCK: value }]), false, value);
    assert.equal(usesBedrock([{ ANTHROPIC_API_KEY: "k" }, undefined]), false);
  });

  it("botsProviderInfo reports it from the launcher's env", () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-bedrock-")));
    try {
      const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
      const paths = controlPaths(layout, { home: root });
      assert.equal(botsProviderInfo(paths, { env: { PATH: "/usr/bin" } }).bedrock, false);
      assert.equal(botsProviderInfo(paths, { env: { PATH: "/usr/bin", CLAUDE_CODE_USE_BEDROCK: "1" } }).bedrock, true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
