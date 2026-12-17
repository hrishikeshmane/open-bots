// `npm run setup` on a Node too old for the checkout says what to install, before anything crashes.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { FLOOR, nodeFloorProblem, olderThan } from "../lib/nodeFloor.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("the checkout's Node floor", () => {
  it("refuses an older Node with the version to install and the next step", () => {
    assert.equal(nodeFloorProblem("18.20.2", "26.14.0"), "This checkout needs Node 26.14.0 (the version in .nvmrc), and this is Node 18.20.2. Install it (nvm, fnm or mise read .nvmrc), then run the same command again.");
    assert.match(nodeFloorProblem("v24.11.0", null), /^This checkout needs Node 24\.13\.1 or newer, and this is Node 24\.11\.0\./);
  });

  it("lets the floor and anything newer through", () => {
    for (const version of [FLOOR, "24.13.2", "24.14.0", "26.12.1", "26.14.0", "30.0.0"]) assert.equal(nodeFloorProblem(version, "26.14.0"), null, version);
    assert.equal(olderThan("24.13.0"), true);
    assert.equal(olderThan("25.0.0"), false);
  });

  it("is the launcher's floor", () => {
    const launcher = fs.readFileSync(path.join(ROOT, "apps", "openbots", "src", "setup.mjs"), "utf8");
    assert.match(launcher, new RegExp(`export const MIN_NODE = "${FLOOR.replaceAll(".", "\\.")}";`));
  });

  it("is setup's first import, so it runs before a module an old Node can't evaluate", () => {
    const setup = fs.readFileSync(path.join(ROOT, "scripts", "setup.mjs"), "utf8");
    const imports = setup.split("\n").filter((line) => /^import\s/.test(line));
    assert.equal(imports[0], 'import "./lib/nodeFloor.mjs";');
  });
});
