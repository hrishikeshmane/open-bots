import assert from "node:assert/strict";
import { test } from "node:test";

import { newerVersion } from "../../openbots/src/install.mjs";
import { REPAIR_WORDS, SETUP_ARGS, bundledServerArchive, setupArgs, setupPlan, setupProgress } from "../src/firstRun.mjs";
import { progressPage, statusPage } from "../src/pages.mjs";

const plan = (installed, bundled = "0.7.0") => setupPlan({ packaged: true, installed, bundled, newer: newerVersion });

test("a packaged app sets up on its first open, upgrades an older install, and otherwise just pairs", () => {
  assert.equal(plan(null), "install");
  assert.equal(plan("0.6.0"), "upgrade");
  assert.equal(plan("0.7.0-rc.1"), "upgrade", "a release is newer than its prerelease");
  assert.equal(plan("0.7.0"), null);
  assert.equal(plan("0.8.0"), null, "a newer install is never downgraded by an older app");
  assert.equal(setupPlan({ packaged: false, installed: null, bundled: "0.7.0", newer: newerVersion }), null, "a dev build uses the dev stack");
  assert.ok(REPAIR_WORDS.has("SERVER_MISSING") && REPAIR_WORDS.has("WEB_APP_MISSING") && !REPAIR_WORDS.has("SERVER_NOT_RUNNING"));
});

test("setup runs with no questions, no service, no phone URL and no printed link", () => {
  assert.deepEqual([...SETUP_ARGS], ["setup", "--yes", "--no-service", "--url", "none", "--quiet"]);
});

test("an app that carries the chat server sets up from it, so a first run downloads nothing", () => {
  const name = "t3-0.1.10-linux-x64.tar.gz";
  const file = bundledServerArchive({ resourcesPath: "/opt/OpenBots/resources", name, exists: (candidate) => candidate === `/opt/OpenBots/resources/server/${name}` });
  assert.equal(file, `/opt/OpenBots/resources/server/${name}`);
  assert.deepEqual(setupArgs({ serverArchive: file }), [...SETUP_ARGS, "--server-archive", file]);
  // A build without one (--no-server), or for another platform: setup downloads it as before.
  assert.equal(bundledServerArchive({ resourcesPath: "/opt/OpenBots/resources", name, exists: () => false }), null);
  assert.equal(bundledServerArchive({ resourcesPath: "/opt/OpenBots/resources", name: null, exists: () => true }), null);
  assert.deepEqual(setupArgs(), [...SETUP_ARGS]);
  assert.deepEqual(setupArgs({ serverArchive: null }), [...SETUP_ARGS]);
});

test("the server step says what happens: unpacking when the app carries it, downloading when it doesn't", () => {
  const title = (options) => setupProgress([], options).find((step) => step.id === "server").title;
  assert.equal(title({}), "Downloading the chat server");
  assert.equal(title({ serverBundled: true }), "Unpacking the chat server");
});

// Setup's own lines (apps/openbots/src/setup.mjs: two spaces, a mark, the label padded to 15).
const row = (mark, label, text) => `  ${mark} ${label.padEnd(15)} ${text}`;
const states = (lines, options) => Object.fromEntries(setupProgress(lines, options).map((step) => [step.id, step.state]));

test("the progress screen follows setup's lines step by step", () => {
  assert.deepEqual(states([]), { install: "active", server: "pending", sandbox: "pending", claude: "pending", apps: "pending" });
  const installed = ["OpenBots 0.7.0 setup.", row("✓", "This computer", "macOS arm64"), row("✓", "Installed", "~/.openbots/app/versions/0.7.0")];
  assert.deepEqual(states(installed), { install: "done", server: "active", sandbox: "pending", claude: "pending", apps: "pending" }, "the download runs next");
  const claude = [...installed, row("✓", "Chat server", "v0.1.8"), row("✓", "Ports", "server 4783"), row("✓", "Sandbox", "passed"), row("✓", "Secrets", "none"), row("✓", "Claude Code", "2.1 at ~/.nvm/…")];
  assert.deepEqual(states(claude), { install: "done", server: "done", sandbox: "done", claude: "active", apps: "pending" });
  assert.deepEqual(states([...claude, row("✓", "Bots set up", "dir"), row("✓", "Signed in", "yes"), row("✓", "Apps", "on")], { finished: true }), {
    install: "done",
    server: "done",
    sandbox: "done",
    claude: "done",
    apps: "done",
  });
});

test("a warning stays on its step with the line that says it, and the Bots' missing sign-in is one", () => {
  const steps = setupProgress([row("!", "Sandbox", "not ready: sandbox-exec fails"), row("✓", "Claude Code", "2.1"), row("-", "Signed in", "not yet")], { finished: true });
  const byId = Object.fromEntries(steps.map((step) => [step.id, step]));
  assert.deepEqual([byId.sandbox.state, byId.sandbox.detail], ["warn", "Sandbox: not ready: sandbox-exec fails"]);
  assert.deepEqual([byId.claude.state, byId.claude.detail], ["warn", "Signed in: not yet"]);
  assert.equal(byId.install.state, "done");
  const hint = Object.fromEntries(setupProgress([row("✓", "Sandbox", "passed"), row("!", "Secrets", "~/.x looks like credentials; add it to OPEN_BOTS_SECRET_DIRS")]).map((step) => [step.id, step.state]));
  assert.equal(hint.sandbox, "done", "a credential-folder hint is no warning on setup's screen");
});

test("the app's own pages show setup's steps and a failure's words", () => {
  const page = decodeURIComponent(progressPage({ appName: "OpenBots", dark: false, title: "Setting up OpenBots", line: "It downloads the chat server once.", steps: setupProgress([]) }));
  for (const title of ["Installing OpenBots", "Downloading the chat server", "Checking the sandbox", "Finding Claude Code", "Getting apps ready"]) assert.ok(page.includes(title), title);
  assert.ok(page.includes('data-state="active"'));
  const failed = decodeURIComponent(statusPage({ appName: "OpenBots", dark: true, title: "OpenBots couldn't start", detail: "<b>x</b>", retry: true }));
  assert.ok(failed.includes("&lt;b&gt;x&lt;/b&gt;") && failed.includes("Try again"));
  assert.ok(!failed.includes("openbots setup"), "no terminal step");
});
