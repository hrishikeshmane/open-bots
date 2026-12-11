// Whether a Bot's browser could start here (computer/provider.mjs browserReadiness): the first part
// missing, in start order, in words that name the next step; null when all are there.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PLAYWRIGHT_VERSION } from "../src/computer/box.mjs";
import { browserReadiness, createLocalProvider, READINESS_TTL_MS } from "../src/computer/provider.mjs";

const ok = () => ({});
const missing = () => {
  throw new Error("missing");
};
const finders = (over = {}) => ({ findSandboxTools: ok, findHeadlessShell: ok, loadPlaywright: ok, ...over });

describe("browserReadiness", () => {
  it("is null when the tools, the browser and its driver are there", () => {
    assert.equal(browserReadiness({}, { finders: finders() }), null);
  });
  it("names the first missing part, in the order a start needs them", () => {
    assert.equal(browserReadiness({}, { finders: finders({ findSandboxTools: missing, findHeadlessShell: missing }) }).code, "no_sandbox_tools");
    const browser = browserReadiness({}, { finders: finders({ findHeadlessShell: missing, loadPlaywright: missing }) });
    assert.equal(browser.code, "no_browser");
    assert.match(browser.message, new RegExp(`npx playwright@${PLAYWRIGHT_VERSION.replaceAll(".", "\\.")} install chromium-headless-shell`));
    assert.equal(browserReadiness({}, { finders: finders({ loadPlaywright: missing }) }).code, "no_driver");
  });
  it("skips the driver check when a driver is given", () => {
    assert.equal(browserReadiness({}, { playwright: {}, finders: finders({ loadPlaywright: missing }) }), null);
  });
  it("every message is one sentence of what is missing, then the next step", () => {
    for (const over of [{ findSandboxTools: missing }, { findHeadlessShell: missing }, { loadPlaywright: missing }]) {
      const { message } = browserReadiness({}, { finders: finders(over) });
      assert.match(message, /\. Run `[^`]+`(?: again)?, then try again\.$/, message);
      assert.doesNotMatch(message, /\//, "no paths");
    }
  });
});

describe("the local provider's readiness", () => {
  it("is read again only after its time is up", () => {
    let at = 0;
    const provider = createLocalProvider({ paths: { root: "/nonexistent-openbots-test" }, now: () => at });
    const first = provider.readiness();
    assert.ok(first === null || typeof first.code === "string");
    at = READINESS_TTL_MS - 1;
    assert.equal(provider.readiness(), first, "cached");
    at = READINESS_TTL_MS;
    assert.deepEqual(provider.readiness(), first, "read again, same host");
  });
});
