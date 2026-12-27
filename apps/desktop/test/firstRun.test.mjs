import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";

import { newerVersion } from "../../openbots/src/install.mjs";
import { RELEASE_REPO } from "../../openbots/src/update.mjs";
import * as firstRun from "../src/firstRun.mjs";
import { DESKTOP_NEXT, REPAIR_WORDS, SETUP_ARGS, bundledServerArchive, failureDetail, setupArgs, setupPlan, setupProgress } from "../src/firstRun.mjs";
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

test("setup runs with no questions, no service yet, no phone URL and no printed link", () => {
  assert.deepEqual([...SETUP_ARGS], ["setup", "--yes", "--service-later", "--url", "none", "--quiet"]);
  // `--no-service` is a person's "no", kept for every later setup: the app decides nothing for them (D83).
  assert.ok(!SETUP_ARGS.includes("--no-service"));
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
  assert.equal(title({}), "Downloading the server");
  assert.equal(title({ serverBundled: true }), "Unpacking the server");
});

// Setup's own lines (apps/openbots/src/setup.mjs: two spaces, a mark, the label padded to 15).
const row = (mark, label, text) => `  ${mark} ${label.padEnd(15)} ${text}`;
const states = (lines, options) => Object.fromEntries(setupProgress(lines, options).map((step) => [step.id, step.state]));

test("the progress screen follows setup's lines step by step", () => {
  assert.deepEqual(states([]), { install: "active", server: "pending", sandbox: "pending", claude: "pending", apps: "pending" });
  const installed = ["OpenBots 0.7.0", row("✓", "This computer", "macOS arm64"), row("✓", "Ports", "server 4783"), row("✓", "Installed", "the openbots command is in ~/.local/bin")];
  assert.deepEqual(states(installed), { install: "done", server: "active", sandbox: "pending", claude: "pending", apps: "pending" }, "the download runs next");
  const claude = [...installed, row("✓", "Server", "downloaded (149 MB)"), row("✓", "Sandbox", "passed"), row("✓", "Bots set up", "dir")];
  assert.deepEqual(states(claude), { install: "done", server: "done", sandbox: "done", claude: "active", apps: "pending" });
  assert.deepEqual(states([...claude, row("✓", "Claude Code", "2.1.0 found, signed in"), row("✓", "Apps", "on"), row("✓", "Running", "http://127.0.0.1:5174")], { finished: true }), {
    install: "done",
    server: "done",
    sandbox: "done",
    claude: "done",
    apps: "done",
  });
});

test("a warning stays on its step with the line that says it, and a Claude Code that isn't found or signed in is one", () => {
  const steps = setupProgress([row("!", "Bots' commands", "can't run safely here"), row("✓", "Bots set up", "dir"), row("-", "Claude Code", "2.1.0 found, not signed in yet: the first screen signs you in")], { finished: true });
  const byId = Object.fromEntries(steps.map((step) => [step.id, step]));
  assert.deepEqual([byId.sandbox.state, byId.sandbox.detail], ["warn", "Bots' commands: can't run safely here"]);
  assert.deepEqual([byId.claude.state, byId.claude.detail], ["warn", "Claude Code: 2.1.0 found, not signed in yet: the first screen signs you in"]);
  assert.equal(byId.install.state, "done");
  const hint = Object.fromEntries(setupProgress([row("✓", "Sandbox", "passed"), row("-", "Secrets", "~/.x looks like credentials; add it to OPEN_BOTS_SECRET_DIRS")]).map((step) => [step.id, step.state]));
  assert.equal(hint.sandbox, "done", "a credential-folder hint is no warning on setup's screen");
});

test("the app's own pages show setup's steps and a failure's words", () => {
  const page = decodeURIComponent(progressPage({ appName: "OpenBots", dark: false, title: "Setting up OpenBots", line: "It downloads the server once.", steps: setupProgress([]) }));
  for (const title of ["Installing OpenBots", "Downloading the server", "Checking the sandbox", "Finding Claude Code", "Getting apps ready"]) assert.ok(page.includes(title), title);
  assert.ok(page.includes('data-state="active"'));
  const failed = decodeURIComponent(statusPage({ appName: "OpenBots", dark: true, title: "OpenBots couldn't start", detail: "<b>x</b>", retry: true }));
  assert.ok(failed.includes("&lt;b&gt;x&lt;/b&gt;") && failed.includes("Try again"));
  assert.ok(!failed.includes("openbots setup"), "no terminal step");
});

test("the couldn't-start page says what a person at the app can do, by the launcher's word", () => {
  // A port another program holds: the terminal's next step names --port flags; the window says to close it and Try again.
  assert.equal(failureDetail("Port 4773 (the server; pid 7, python3) is in use by another program.", "PORT_BUSY"), "Port 4773 (the server; pid 7, python3) is in use by another program. Close the program it names, then Try again.");
  assert.equal(failureDetail("OpenBots couldn't check who holds its port 4783", "PORT_UNCHECKED"), "OpenBots couldn't check who holds its port 4783. Try again. If it says the same, report it with this message: it holds nothing private.");
  assert.equal(failureDetail("No space left on this computer's disk", "DISK_FULL"), `No space left on this computer's disk. ${DESKTOP_NEXT.DISK_FULL}`);
  assert.equal(failureDetail("the launcher did not answer", "SERVER_COMMAND_FAILED"), "the launcher did not answer", "a word the app has no step for: the message alone");
  assert.equal(failureDetail("the launcher did not answer", null), "the launcher did not answer");
  for (const next of Object.values(DESKTOP_NEXT)) assert.doesNotMatch(next, /--|`|openbots /u, "no flag or command in a window's words");
});

test("a server download that got no answer says what to check, Try again, and the terminal install as the other way", () => {
  const detail = failureDetail("The server couldn't be installed: couldn't reach github.com (no network? ENOTFOUND)", "UPSTREAM_FAILED");
  const said = detail.match(/^The server couldn't be installed: couldn't reach github\.com \(no network\? ENOTFOUND\)\. (.*) Or install OpenBots from a terminal instead:$/u);
  assert.ok(said, detail);
  assert.match(said[1], /online/u, "the connection");
  assert.match(said[1], /proxy/u, "a proxy");
  assert.match(said[1], /Try again\.$/u, "the page's one button");
  // The command is the install guide's, word for word, from this project's own repository, on a line of its own.
  const command = firstRun.failureCommand?.("UPSTREAM_FAILED") ?? null;
  assert.ok(command, "a command under the words");
  const guide = fs.readFileSync(new URL("../../../docs/guide/install.md", import.meta.url), "utf8");
  assert.ok(guide.split("\n").includes(command), `docs/guide/install.md has the line ${command}`);
  assert.ok(command.includes(`https://raw.githubusercontent.com/${RELEASE_REPO}/main/install.sh`), command);
  const page = decodeURIComponent(statusPage({ appName: "OpenBots", dark: false, title: "OpenBots couldn't start", detail, command, retry: true }));
  assert.match(page, /<code data-testid="status-command">curl -fsSL https:\/\/raw\.githubusercontent\.com\/[^<]+\| sh<\/code>/u);
  assert.match(page, /code\{-webkit-app-region:no-drag;user-select:all/u, "a person can select it to copy (the page is a drag region and unselectable)");
  // Any other failure: as it was, with no command.
  assert.equal(failureDetail("The server couldn't be installed: https://github.com/x: HTTP 404", "SETUP_FAILED"), "The server couldn't be installed: https://github.com/x: HTTP 404");
  assert.equal(firstRun.failureCommand?.("SETUP_FAILED") ?? null, null);
  assert.doesNotMatch(decodeURIComponent(statusPage({ appName: "OpenBots", dark: false, title: "x", detail: "y", retry: true })), /<code/u);
});
