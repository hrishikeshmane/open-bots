import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PNPM_SPEC } from "../lib/common.mjs";
import { followMobileVersions, mobileVersionDrift } from "../lib/mobileDeps.mjs";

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

  it("bot-mobile uses the versions the pinned T3's mobile app pins, its patched tarballs by their current names", () => {
    // pnpm resolves every workspace manifest: a tarball T3 renamed fails every install, bot-mobile installed or not.
    assert.deepEqual(mobileVersionDrift(json("apps/bot-mobile/package.json"), json("vendor/t3code/apps/mobile/package.json")), [], "run `npm run t3:bump`, or edit apps/bot-mobile/package.json to these");
    for (const version of Object.values(json("apps/bot-mobile/package.json").dependencies)) {
      if (version.startsWith("file:")) assert.ok(fs.existsSync(path.join(root, "vendor", "t3code", "apps", "bot-mobile", version.slice("file:".length))), version);
    }
  });

  it("a bump moves bot-mobile's versions to T3's and leaves the rest of the file alone", () => {
    const ours = '{\n  "dependencies": {\n    "expo": "58.0.23",\n    "react-native-screens": "file:../mobile/deps/react-native-screens-5.0.0-t3.50.tgz",\n    "@open-bots/bot-kit": "workspace:*"\n  },\n  "devDependencies": { "babel-preset-expo": "~58.0.24", "vite-plus": "catalog:" },\n  "expo": { "install": { "exclude": ["react-native-screens"] } }\n}\n';
    const theirs = { dependencies: { expo: "58.0.26", "react-native-screens": "file:deps/react-native-screens-5.0.0-t3.63.tgz", clsx: "^2.1.1" }, devDependencies: { "babel-preset-expo": "~58.0.26" } };
    const { text, changes } = followMobileVersions(ours, theirs);
    assert.deepEqual(changes.map(({ name, to }) => [name, to]), [["expo", "58.0.26"], ["react-native-screens", "file:../mobile/deps/react-native-screens-5.0.0-t3.63.tgz"], ["babel-preset-expo", "~58.0.26"]]);
    assert.equal(text, ours.replace("58.0.23", "58.0.26").replace("t3.50", "t3.63").replace("~58.0.24", "~58.0.26"));
    assert.deepEqual(followMobileVersions(text, theirs).changes, []);
    assert.throws(() => followMobileVersions(ours.replace('"expo": "58.0.23"', '"expo":"58.0.23"'), theirs), /exactly once/);
  });

  it("the installed package still runs on Node 24 (MIN_NODE stays)", async () => {
    const { MIN_NODE } = await import("../../apps/openbots/src/setup.mjs");
    assert.equal(MIN_NODE, "24.13.1");
    assert.equal(json("apps/openbots/package.json").engines.node, `>=${MIN_NODE}`);
  });
});
