import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PNPM_SPEC } from "../lib/common.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const json = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const vendor = json("vendor/t3code/package.json");
const workflows = [".github/workflows/ci.yml", ".github/workflows/t3-canary.yml", ".github/workflows/release.yml"];

// The dev toolchain follows T3's (research 29 R10): a checkout installs T3's workspace, so it needs
// the Node and pnpm T3 pins; the installed package needs only the launcher's Node.
describe("toolchain lockstep with the pinned T3", () => {
  it("the root engines ask for at least T3's development Node", () => {
    assert.match(vendor.engines.node, /^\d+\.\d+\.\d+$/);
    assert.equal(json("package.json").engines.node, `>=${vendor.engines.node}`);
  });

  it("CI runs T3's Node and installs an exact corepack (Node 25+ ships without it)", () => {
    for (const file of workflows) {
      const text = fs.readFileSync(path.join(root, file), "utf8");
      const versions = [...text.matchAll(/node-version:\s*(\S+)/g)].map((match) => match[1]);
      assert.ok(versions.length > 0, file);
      for (const version of versions) assert.equal(version, vendor.engines.node, file);
      // Pinned (security review): an exact corepack, the one that ships pnpm 12's support here.
      assert.match(text, /npm install -g corepack@\d+\.\d+\.\d+ && corepack enable/, file);
      assert.doesNotMatch(text, /npm install -g corepack(?!@\d+\.\d+\.\d+\b)/, file);
    }
  });

  it("PNPM_SPEC is T3's packageManager", () => {
    assert.equal(PNPM_SPEC, vendor.packageManager);
  });

  it("the installed package still runs on Node 24 (MIN_NODE stays)", async () => {
    const { MIN_NODE } = await import("../../apps/openbots/src/setup.mjs");
    assert.equal(MIN_NODE, "24.13.1");
    assert.equal(json("apps/openbots/package.json").engines.node, `>=${MIN_NODE}`);
  });
});
