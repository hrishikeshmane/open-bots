import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";

import { failureWord, launcherCommand, parsePairing, startArgs } from "../src/launcher.mjs";

test("pair --json's line gives the link and the web app's origin", () => {
  const stdout = `noise\n${JSON.stringify({ openbots: "0.6.0", environmentId: "env-1", link: "http://127.0.0.1:5181/pair?host=x#token=abc" })}\n`;
  assert.deepEqual(parsePairing(stdout), { link: "http://127.0.0.1:5181/pair?host=x#token=abc", webUrl: "http://127.0.0.1:5181", environmentId: "env-1" });
  assert.equal(parsePairing("not json"), null);
  assert.equal(parsePairing(JSON.stringify({ link: "file:///etc/passwd" })), null);
});

test("a stopped install is told apart from other failures", () => {
  assert.equal(failureWord("[openbots] error: the server does not answer\n[openbots] SERVER_NOT_RUNNING: start it\n"), "SERVER_NOT_RUNNING");
  assert.equal(failureWord("something else"), null);
});

test("a dev build runs this checkout's launcher on the dev stack; a packaged app runs its own copy", () => {
  const dev = launcherCommand({ packaged: false, resourcesPath: "/r", appRoot: "/repo/apps/desktop", env: { OPEN_BOTS_DESKTOP_WEB_PORT: "5181", OPEN_BOTS_DESKTOP_NODE: "/bin/node" }, execPath: "/e" });
  assert.deepEqual([dev.command, dev.args, dev.webPort, dev.env.OPEN_BOTS_DEV], ["/bin/node", [path.resolve("/repo/apps/openbots/bin/openbots.mjs"), "--dev"], "5181", "1"]);
  const packaged = launcherCommand({ packaged: true, resourcesPath: "/r", appRoot: "/x", env: {}, execPath: "/Applications/OpenBots.app/Contents/MacOS/OpenBots" });
  assert.deepEqual([packaged.command, packaged.args, packaged.env.ELECTRON_RUN_AS_NODE], ["/Applications/OpenBots.app/Contents/MacOS/OpenBots", [path.join("/r", "openbots", "bin", "openbots.mjs")], "1"]);
});

test("a packaged app starts the way a service does, with what setup saved; a dev build starts the dev stack as before", () => {
  const packaged = launcherCommand({ packaged: true, resourcesPath: "/r", appRoot: "/x", env: {}, execPath: "/e" });
  assert.deepEqual(startArgs(packaged), ["start", "--quiet", "--from-service"]);
  assert.equal(packaged.root, path.join("/r", "openbots"));
  const dev = launcherCommand({ packaged: false, resourcesPath: "/r", appRoot: "/repo/apps/desktop", env: {}, execPath: "/e" });
  assert.deepEqual(startArgs(dev), ["start", "--quiet"]);
  assert.equal(dev.root, path.resolve("/repo/apps/openbots"));
});
