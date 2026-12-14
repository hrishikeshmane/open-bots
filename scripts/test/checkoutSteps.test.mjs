import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { CHECKOUT_NEXT_LINE, CHECKOUT_NEXT_STEPS } from "../lib/checkoutSteps.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");

describe("npm run setup's next line from a clone", () => {
  it("names the guide's From a checkout steps after `npm run setup`, in order, ending on `openbots setup` (a bare start fails on a never-set-up install)", () => {
    const guide = fs.readFileSync(path.join(root, "docs", "guide", "install.md"), "utf8");
    const section = guide.slice(guide.indexOf("## From a checkout"));
    const block = /```sh\n([\s\S]*?)```/.exec(section)?.[1] ?? "";
    const commands = block.split("\n").map((line) => line.replace(/#.*$/, "").trim()).filter(Boolean);
    const after = commands.slice(commands.indexOf("npm run setup") + 1);
    assert.deepEqual(after, CHECKOUT_NEXT_STEPS);
    const named = [...CHECKOUT_NEXT_LINE.matchAll(/`([^`]+)`/g)].map((match) => match[1]).filter((word) => CHECKOUT_NEXT_STEPS.includes(word));
    assert.deepEqual(named, CHECKOUT_NEXT_STEPS);
    assert.doesNotMatch(CHECKOUT_NEXT_LINE, /openbots start/);
  });

  it("is the line scripts/setup.mjs prints", () => {
    const setup = fs.readFileSync(path.join(root, "scripts", "setup.mjs"), "utf8");
    assert.match(setup, /log\(CHECKOUT_NEXT_LINE\)/);
    assert.doesNotMatch(setup, /then `openbots start`/);
  });
});
