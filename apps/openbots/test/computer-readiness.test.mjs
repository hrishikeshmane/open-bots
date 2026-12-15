// Whether a Bot's browser could start here (computer/provider.mjs browserReadiness): the first part
// missing, in start order, in words that name the next step; null when all are there.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { missingLibrariesLater } from "../src/computer/browserInstall.mjs";
import { findPlaywright, loadPlaywright, PLAYWRIGHT_VERSION } from "../src/computer/box.mjs";
import { browserReadiness, createLocalProvider, READINESS_FINDERS, READINESS_TTL_MS } from "../src/computer/provider.mjs";

const ok = () => ({});
const missing = () => {
  throw new Error("missing");
};
const finders = (over = {}) => ({ findSandboxTools: ok, findHeadlessShell: ok, findPlaywright: ok, ...over });

describe("browserReadiness", () => {
  it("is null when the tools, the browser and its driver are there", () => {
    assert.equal(browserReadiness({}, { finders: finders() }), null);
  });
  it("names the first missing part, in the order a start needs them", () => {
    assert.equal(browserReadiness({}, { finders: finders({ findSandboxTools: missing, findHeadlessShell: missing }) }).code, "no_sandbox_tools");
    const browser = browserReadiness({}, { finders: finders({ findHeadlessShell: missing, findPlaywright: missing }) });
    assert.equal(browser.code, "no_browser");
    assert.match(browser.message, /`openbots tools install`/);
    assert.doesNotMatch(browser.message, /npx|playwright|headless/i, "no command that fetches what the registry serves, no internals");
    assert.equal(browserReadiness({}, { finders: finders({ findPlaywright: missing }) }).code, "no_driver");
  });
  it("skips the driver check when a driver is given", () => {
    assert.equal(browserReadiness({}, { playwright: {}, finders: finders({ findPlaywright: missing }) }), null);
  });
  it("every message is one sentence of what is missing, then the next step", () => {
    for (const over of [{ findSandboxTools: missing }, { findHeadlessShell: missing }, { findPlaywright: missing }]) {
      const { message } = browserReadiness({}, { finders: finders(over) });
      assert.match(message, /\. Run `[^`]+`(?: again)?, then try again\.$/, message);
      assert.doesNotMatch(message, /\//, "no paths");
    }
  });
});

describe("readiness never loads the browser's driver (soak: a first require held the launcher's thread 430 ms)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-readiness-driver-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  // A stand-in driver in the server runtime's place that counts each time it is loaded.
  const dir = path.join(root, "runtime", "t3-x", "node_modules", "playwright-core");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "playwright-core", version: PLAYWRIGHT_VERSION, main: "index.js" }));
  fs.writeFileSync(path.join(dir, "index.js"), "globalThis.__openbotsDriverLoads = (globalThis.__openbotsDriverLoads ?? 0) + 1; module.exports = { chromium: {} };");
  const paths = { root };
  it("finds the driver by its package.json and loads it zero times, however often readiness is read", () => {
    assert.equal(findPlaywright(paths), dir);
    for (let index = 0; index < 5; index += 1) assert.equal(browserReadiness(paths, { finders: { ...READINESS_FINDERS, findSandboxTools: ok, findHeadlessShell: ok } }), null);
    assert.equal(globalThis.__openbotsDriverLoads, undefined, "the driver was never required");
  });
  it("a browser's start loads it (once: Node keeps the module)", () => {
    assert.deepEqual(loadPlaywright(paths), { chromium: {} });
    assert.equal(globalThis.__openbotsDriverLoads, 1);
  });
  it("a driver of another version is no driver", () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-readiness-other-"));
    try {
      const wrong = path.join(other, "runtime", "t3-y", "node_modules", "playwright-core");
      fs.mkdirSync(wrong, { recursive: true });
      fs.writeFileSync(path.join(wrong, "package.json"), JSON.stringify({ name: "playwright-core", version: "0.0.1" }));
      assert.throws(() => findPlaywright({ root: other }, { repoRoot: other }), /missing/);
      assert.equal(browserReadiness({ root: other }, { finders: { ...READINESS_FINDERS, findSandboxTools: ok, findHeadlessShell: ok, findPlaywright: (p) => findPlaywright(p, { repoRoot: other }) } }).code, "no_driver");
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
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

describe("a Bot's browser that can't start for want of libraries", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-libs-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const shell = { executable: path.join(root, "shell", "chrome-headless-shell"), dir: path.join(root, "shell") };
  const tools = { bwrap: path.join(root, "bwrap"), socat: path.join(root, "socat") };
  const launchFails = { chromium: { launchPersistentContext: async () => { throw new Error("browserType.launchPersistentContext: Target page, context or browser has been closed"); } } };
  const provider = (libraries) => createLocalProvider({ paths: { root }, playwright: launchFails, finders: finders({ findSandboxTools: () => tools, findHeadlessShell: () => shell }), libraries });

  it("names the libraries and how to get them, in words the Computer tab shows as they are", async () => {
    const asked = [];
    const libraries = async (file) => (asked.push(file), ["libnss3.so", "libasound.so.2"]);
    await assert.rejects(provider(libraries).open("bot-a"), (error) => {
      assert.match(error.message, /^The browser for Bots needs libraries this computer doesn't have \(libnss3\.so, libasound\.so\.2\), so it can't start yet: on Debian or Ubuntu, sudo apt install libnss3 libasound2t64/);
      assert.match(error.message, /\.$/);
      assert.match(String(error.cause?.message), /has been closed/, "the launch's own failure is kept as the cause");
      return true;
    });
    assert.deepEqual(asked, [shell.executable], "asks about the browser it tried to start");
  });

  it("a failure with every library there stays the launch's own", async () => {
    await assert.rejects(provider(async () => []).open("bot-b"), /has been closed/);
  });

  it("asks ldd without holding the thread, and knows none when ldd isn't there or fails", async () => {
    const run = async () => ({ stdout: "\tlibnspr4.so => not found\n\tlibc.so.6 => /lib/libc.so.6 (0x1)\n" });
    assert.deepEqual(await missingLibrariesLater("/x", { run }), ["libnspr4.so"]);
    assert.deepEqual(await missingLibrariesLater("/x", { run: async () => { throw new Error("ENOENT"); } }), []);
    assert.deepEqual(await missingLibrariesLater("/x", { run: async () => ({ stdout: undefined }) }), []);
  });
});
