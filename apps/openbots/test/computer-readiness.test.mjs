// Whether a Bot's browser could start here (computer/provider.mjs browserReadiness): the first part
// missing, in start order, in words that name the next step; null when all are there.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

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
    assert.match(browser.message, /`openbots tools install`/);
    assert.doesNotMatch(browser.message, /npx|playwright|headless/i, "no command that fetches what the registry serves, no internals");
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
  it("a missing browser carries its install's state, and an install makes it read again at once", () => {
    let at = 0;
    let installed = false;
    let state = { phase: "idle", receivedBytes: 0, totalBytes: 9, failure: null };
    let onReady = null;
    const makeInstaller = (options) => {
      onReady = options.onReady;
      return { state: () => state, start: () => (state = { ...state, phase: "downloading" }) };
    };
    const provider = createLocalProvider({ paths: {}, now: () => at, makeInstaller, finders: finders({ findHeadlessShell: () => (installed ? {} : missing()) }) });
    const first = provider.readiness();
    assert.equal(first.code, "no_browser");
    assert.deepEqual(first.install, state);
    assert.equal(provider.installBrowser().phase, "downloading");
    assert.equal(provider.readiness().install.phase, "downloading", "the install's state is fresh, not cached");
    installed = true;
    at = 1;
    assert.equal(provider.readiness().code, "no_browser", "still cached until the install says it is done");
    onReady();
    assert.equal(provider.readiness(), null, "read again at once after the install");
  });
  it("is read again only after its time is up", () => {
    // Its own finders, so the answer is the same on every host: a missing browser, whose answer is
    // a new object each time (it carries the install's state), so the cache is told by the reads.
    let at = 0;
    let reads = 0;
    const provider = createLocalProvider({ paths: {}, now: () => at, finders: finders({ findHeadlessShell: () => ((reads += 1), missing()) }) });
    const first = provider.readiness();
    assert.equal(first.code, "no_browser");
    assert.equal(reads, 1);
    at = READINESS_TTL_MS - 1;
    assert.deepEqual(provider.readiness(), first, "cached");
    assert.equal(reads, 1, "not read again before its time is up");
    at = READINESS_TTL_MS;
    assert.deepEqual(provider.readiness(), first, "read again, same host");
    assert.equal(reads, 2, "read again once its time is up");
  });
});
