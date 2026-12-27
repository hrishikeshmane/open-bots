// `openbots status` leads with what blocks Bots (QA v0.4): the sandbox, the sign-in, Executor.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { statusBlockers } from "../src/statusBlockers.mjs";

describe("status blockers", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-blockers-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
  const paths = controlPaths(layout);
  const ok = { available: true, missing: [] };
  // The owner's own Claude Code config dir: the Bots sign in with its login (never the real ~/.claude here).
  const ownerDir = path.join(root, "owner-claude");
  fs.mkdirSync(ownerDir, { recursive: true });
  const ownerLogin = path.join(ownerDir, ".credentials.json");
  const blockers = (options = {}) => statusBlockers(layout, { env: { CLAUDE_CONFIG_DIR: ownerDir }, platform: "linux", sandbox: ok, executorTrouble: () => null, serviceEnv: {}, devTools: () => ({ state: "ok" }), ...options });

  it("names a red sandbox, a Bots dir not set up, then not signed in, and Executor's trouble, in that order", () => {
    const all = blockers({ sandbox: { available: false, missing: ["bwrap fails its trial"] }, executorTrouble: () => "Executor stopped: it crashed 5 times" });
    assert.deepEqual(all.map((blocker) => blocker.id), ["sandbox", "sign-in", "apps"]);
    assert.match(all[0].text, /^the sandbox isn't ready \(bwrap fails its trial\): `openbots tools install`/);
    assert.equal(all[1].text, "the Bots aren't set up yet: `openbots setup`");
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    // Never a bare `claude`: on a new install it isn't there yet, and the app's first screen installs it.
    assert.equal(blockers()[0].text, "the Bots aren't signed in to Claude yet: `openbots open`, and its first screen signs you in (it installs Claude Code first if it's missing)");
  });

  it("on a Mac without Apple's command line tools, says a Bot's git and python3 can't run and the one command that installs them", () => {
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    const asked = [];
    const missing = (options) => (asked.push(options.platform), { state: "missing", dir: null });
    const mac = blockers({ platform: "darwin", env: { ANTHROPIC_API_KEY: "x" }, devTools: missing }).filter((blocker) => blocker.id === "mac-tools");
    assert.deepEqual(mac, [{ id: "mac-tools", text: "Apple's command line tools aren't installed, so a Bot's git can't run (nor python3, unless you installed one of your own): run `xcode-select --install` once (no restart needed)" }]);
    assert.deepEqual(asked, ["darwin"]);
    for (const state of ["ok", "unknown"]) assert.deepEqual(blockers({ platform: "darwin", env: { ANTHROPIC_API_KEY: "x" }, devTools: () => ({ state }) }).filter((blocker) => blocker.id === "mac-tools"), [], state);
    assert.deepEqual(blockers({ platform: "linux", env: { ANTHROPIC_API_KEY: "x" }, devTools: missing }).filter((blocker) => blocker.id === "mac-tools"), [], "only a Mac's");
  });

  it("counts a login file, a cloud, API-key or token sign-in the service keeps, or the bots settings' apiKeyHelper, as signed in", () => {
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    assert.deepEqual(blockers({ serviceEnv: { CLAUDE_CODE_USE_BEDROCK: "1" } }), []);
    assert.deepEqual(blockers({ env: { ANTHROPIC_API_KEY: "x" } }), []);
    assert.deepEqual(blockers({ serviceEnv: { CLAUDE_CODE_OAUTH_TOKEN: "t" } }), []);
    assert.deepEqual(blockers({ env: {}, serviceEnv: { CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CONFIG_DIR: ownerDir } }), []);
    // The bots settings.json: an apiKeyHelper, or its env, signs the Bots in too.
    const settings = path.join(paths.claudeBotsDir, "settings.json");
    fs.writeFileSync(settings, JSON.stringify({ apiKeyHelper: "/usr/local/bin/key-helper" }));
    assert.deepEqual(blockers(), []);
    fs.writeFileSync(settings, JSON.stringify({ env: { CLAUDE_CODE_OAUTH_TOKEN: "t" } }));
    assert.deepEqual(blockers(), []);
    fs.writeFileSync(settings, JSON.stringify({ apiKeyHelper: "", env: { OTHER: "1" } }));
    assert.equal(blockers()[0]?.id, "sign-in");
    fs.writeFileSync(settings, "not json");
    assert.equal(blockers()[0]?.id, "sign-in");
    fs.rmSync(settings);
    // A sign-in made from the app (the Bots' own store) counts while the owner has none of their own (sandbox.mjs ownerLoginStore).
    fs.writeFileSync(path.join(paths.claudeBotsDir, ".credentials.json"), "{}");
    assert.deepEqual(blockers(), []);
    fs.rmSync(path.join(paths.claudeBotsDir, ".credentials.json"));
    fs.writeFileSync(ownerLogin, "{}");
    assert.deepEqual(blockers(), []);
    // The service's saved CLAUDE_CONFIG_DIR names the same store when the shell's doesn't.
    assert.deepEqual(blockers({ env: {}, serviceEnv: { CLAUDE_CONFIG_DIR: ownerDir } }), []);
    fs.rmSync(ownerLogin);
  });

  it("takes the server's own probe saying signed in: a Bedrock login through a `claude` wrapper has no file to see (QA MVP)", () => {
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    fs.rmSync(ownerLogin, { force: true });
    const cache = path.join(layout.t3Home, "caches", "claude-bots.json");
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    const write = (auth, identity = { instanceId: "claude-bots", driver: "claudeAgent" }) => fs.writeFileSync(cache, JSON.stringify({ ...identity, auth }));
    assert.equal(blockers()[0]?.id, "sign-in");
    write({ status: "authenticated", type: "bedrock", label: "Amazon Bedrock" });
    assert.deepEqual(blockers(), []);
    write({ status: "unauthenticated" });
    assert.equal(blockers()[0]?.id, "sign-in");
    write({ status: "unknown" });
    assert.equal(blockers()[0]?.id, "sign-in");
    // Only the Bots' own instance counts.
    write({ status: "authenticated" }, { instanceId: "claude-bots", driver: "codex" });
    assert.equal(blockers()[0]?.id, "sign-in");
    fs.writeFileSync(cache, "not json");
    assert.equal(blockers()[0]?.id, "sign-in");
    fs.rmSync(cache);
    // Read as the settings files are (review r-mvp-polish): a link to a signed-in answer isn't followed,
    // and a FIFO in its place is no answer and doesn't hang status.
    const elsewhere = path.join(root, "elsewhere.json");
    fs.writeFileSync(elsewhere, JSON.stringify({ instanceId: "claude-bots", driver: "claudeAgent", auth: { status: "authenticated" } }));
    fs.symlinkSync(elsewhere, cache);
    assert.equal(blockers()[0]?.id, "sign-in");
    fs.rmSync(cache);
    execFileSync("mkfifo", [cache]);
    const started = Date.now();
    assert.equal(blockers()[0]?.id, "sign-in");
    assert.ok(Date.now() - started < 2000, "a FIFO doesn't block");
    fs.rmSync(cache);
  });

  it("says not signed in when the server's probe, newer than the login file, says so, and not that a sign-in ended: the file may hold no Claude sign-in; a sign-in since then counts", () => {
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    const login = path.join(paths.claudeBotsDir, ".credentials.json");
    fs.writeFileSync(login, "{}");
    const cache = path.join(layout.t3Home, "caches", "claude-bots.json");
    fs.mkdirSync(path.dirname(cache), { recursive: true });
    const probe = (status, at) => {
      fs.writeFileSync(cache, JSON.stringify({ instanceId: "claude-bots", driver: "claudeAgent", auth: { status } }));
      fs.utimesSync(cache, at, at);
    };
    const written = fs.statSync(login).mtime.getTime() / 1000;
    try {
      probe("unauthenticated", written + 60);
      assert.deepEqual(blockers(), [{ id: "sign-in", text: "the Bots aren't signed in to Claude: `openbots open`, and its first screen signs you in" }]);
      // Signed in again after that probe: the file is newer, so the old answer no longer counts.
      probe("unauthenticated", written - 60);
      assert.deepEqual(blockers(), []);
      probe("authenticated", written + 60);
      assert.deepEqual(blockers(), []);
      // "unknown" (a probe that failed) is no refusal: nothing said, as before.
      probe("unknown", written + 60);
      assert.deepEqual(blockers(), []);
      // A cloud or API-key sign-in the service keeps wins, as it does for a missing file.
      probe("unauthenticated", written + 60);
      assert.deepEqual(blockers({ serviceEnv: { CLAUDE_CODE_USE_BEDROCK: "1" } }), []);
    } finally {
      fs.rmSync(cache, { force: true });
      fs.rmSync(login, { force: true });
    }
  });

  it("says when every Bot is locked down, in the app's words; nothing once the lock-down lifts", async () => {
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    fs.writeFileSync(ownerLogin, "{}");
    fs.mkdirSync(paths.controlDir, { recursive: true });
    const state = path.join(paths.controlDir, "bots-settings.state.json");
    const record = (locked) => fs.writeFileSync(state, JSON.stringify({ settingsSize: { bytes: 2_232_619, written: 88_700, limit: 2_097_152, createLimit: 1_835_008, locked } }));
    try {
      record(true);
      const said = blockers().filter((blocker) => blocker.id === "lock-down");
      assert.equal(said.length, 1);
      const { LOCKED_DOWN_HINT, LOCKED_DOWN_SUMMARY } = await import("../../../packages/bot-kit/src/bots/capacity.ts");
      const app = (text) => text.replace(/\.$/, "").replace(/^\w/, (letter) => letter.toLowerCase());
      assert.ok(said[0].text.startsWith(app(LOCKED_DOWN_SUMMARY.replace("Bots can't", "the Bots can't"))), said[0].text);
      assert.match(said[0].text, /Delete Bots or group chats you no longer use \(in the app\); they work again by themselves once there are few enough$/);
      assert.ok(LOCKED_DOWN_HINT.startsWith("Delete Bots or group chats you no longer use."), "the app still says the same step");
      record(false);
      assert.deepEqual(blockers().filter((blocker) => blocker.id === "lock-down"), []);
      fs.writeFileSync(state, "not json");
      assert.deepEqual(blockers().filter((blocker) => blocker.id === "lock-down"), [], "an unreadable state says nothing");
    } finally {
      fs.rmSync(state, { force: true });
      fs.rmSync(ownerLogin, { force: true });
    }
  });

  it("says in one line when the server has the Bots turned off, and what turns them on; on, nothing (QA v0.5)", () => {
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    fs.writeFileSync(ownerLogin, "{}");
    const settings = path.join(layout.t3Home, "userdata", "settings.json");
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    const write = (enabled) => fs.writeFileSync(settings, JSON.stringify({ providerInstances: { "claude-bots": { driver: "claudeAgent", enabled, config: { homePath: paths.claudeBotsDir } } } }));
    write(false);
    assert.deepEqual(blockers(), [{ id: "bots-off", text: "the Bots are turned off on the server: `openbots setup` turns them on" }]);
    assert.deepEqual(blockers({ platform: "darwin" }).map((blocker) => blocker.id), ["bots-off"]);
    assert.deepEqual(blockers({ platform: "darwin", sandbox: { available: false, missing: ["sandbox-exec (fails the sandbox trial: x)"] } }), [
      { id: "sandbox", text: "the sandbox isn't ready (sandbox-exec (fails the sandbox trial: x)): `openbots setup` says what to do" },
      { id: "bots-off", text: "the Bots are turned off on the server: `openbots setup` turns them on" },
    ]);
    write(true);
    assert.deepEqual(blockers(), []);
    fs.rmSync(settings);
    assert.deepEqual(blockers(), []);
    // A dev stack keeps them off by design.
    const dev = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } });
    assert.deepEqual(statusBlockers(dev, { env: {}, platform: "linux", sandbox: ok, executorTrouble: () => null, serviceEnv: {} }), []);
    fs.rmSync(ownerLogin);
  });

  it("says when the Codex that Codex Bots run is too old for them, and how to update it", () => {
    const dev = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } });
    const old = statusBlockers(dev, { env: {}, platform: "linux", sandbox: ok, executorTrouble: () => null, serviceEnv: {}, codexTooOld: () => ({ version: "0.144.3", floor: "0.166.0" }) });
    assert.deepEqual(old, [{ id: "codex", text: "Codex 0.144.3 is too old for Bots: they need Codex 0.166.0 or newer, so Codex Bots can't reply: update Codex (`npm install -g @openai/codex`, or the way you installed it), then `openbots setup`" }]);
    assert.deepEqual(statusBlockers(dev, { env: {}, platform: "linux", sandbox: ok, executorTrouble: () => null, serviceEnv: {}, codexTooOld: () => null }), []);
    // codex-bots turned off on the server (a dev launcher without --with-codex): no Codex Bot runs, nothing to say.
    const devSettings = path.join(dev.t3Home, "userdata", "settings.json");
    fs.mkdirSync(path.dirname(devSettings), { recursive: true });
    fs.writeFileSync(devSettings, JSON.stringify({ providerInstances: { "codex-bots": { driver: "codex", enabled: false } } }));
    assert.deepEqual(statusBlockers(dev, { env: {}, platform: "linux", sandbox: ok, executorTrouble: () => null, serviceEnv: {}, codexTooOld: () => ({ version: "0.144.3", floor: "0.166.0" }) }), []);
    fs.rmSync(devSettings);
    // A state it can't read says nothing rather than stopping status.
    assert.deepEqual(statusBlockers(dev, { env: {}, platform: "linux", sandbox: ok, executorTrouble: () => null, serviceEnv: {}, codexTooOld: () => { throw new Error("x"); } }), []);
  });

  it("leaves out what it can't judge: macOS's keychain login, a dev stack's sign-in", () => {
    assert.deepEqual(blockers({ platform: "darwin", sandbox: ok }), []);
    const dev = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } });
    assert.deepEqual(statusBlockers(dev, { env: {}, platform: "linux", sandbox: ok, executorTrouble: () => null, serviceEnv: {} }), []);
  });
});
