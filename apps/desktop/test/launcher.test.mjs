import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";

import { failureWord, launcherCommand, parsePairing, startArgs, stopBots } from "../src/launcher.mjs";

test("pair --json's line gives the link and the web app's origin", () => {
  const stdout = `noise\n${JSON.stringify({ openbots: "0.6.0", environmentId: "env-1", link: "http://127.0.0.1:5181/pair?host=x#token=abc" })}\n`;
  assert.deepEqual(parsePairing(stdout), { link: "http://127.0.0.1:5181/pair?host=x#token=abc", webUrl: "http://127.0.0.1:5181", environmentId: "env-1" });
  assert.equal(parsePairing("not json"), null);
  assert.equal(parsePairing(JSON.stringify({ link: "file:///etc/passwd" })), null);
});

test("a stopped install is told apart from other failures", () => {
  assert.equal(failureWord("[openbots] error: the server does not answer\n[openbots] Start OpenBots: `openbots start` (`openbots status` says what is up). (SERVER_NOT_RUNNING)\n"), "SERVER_NOT_RUNNING");
  assert.equal(failureWord("something else"), null);
  assert.equal(failureWord("[openbots] error: the disk is full (DISK_FULL)\n"), null, "only the line after the error carries the word");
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

test("a setup that stops says its status word too, so the app can say what to do", async () => {
  const { runSetup } = await import("../src/launcher.mjs");
  // A stand-in launcher: setup's header, then the CLI's two failure lines on stderr.
  const script = 'echo "OpenBots 9.9.9"; echo "[openbots] error: Port 4773 (the server; pid 7, python3) is in use by another program." >&2; echo "[openbots] Stop the program the message names. (PORT_BUSY)" >&2; exit 1';
  const failed = await runSetup({ command: "/bin/sh", args: ["-c", script, "sh"], env: {} }, ["setup"]);
  assert.deepEqual([failed.ok, failed.word, failed.message], [false, "PORT_BUSY", "Port 4773 (the server; pid 7, python3) is in use by another program."]);
  const fine = await runSetup({ command: "/bin/sh", args: ["-c", "echo ok", "sh"], env: {} }, ["setup"]);
  assert.deepEqual([fine.ok, fine.word], [true, null]);
});

test("a stop that failed says what still runs once, and never sends a person to the command that just failed", async () => {
  const launcher = (script) => ({ command: "/bin/sh", args: ["-c", script, "sh"], env: {} });
  const left = await stopBots(launcher('echo "[openbots] error: OpenBots (pid 42) could not be stopped: it still runs" >&2; echo "[openbots] Stop the process the message names. (SERVER_NOT_STOPPED)" >&2; exit 1'));
  assert.deepEqual(left, { ok: false, message: "OpenBots (pid 42) could not be stopped: it still runs", next: "The app quits anyway. If it stays, restart the computer." });
  const other = await stopBots(launcher('echo "[openbots] error: the disk is full" >&2; echo "[openbots] Free up some space. (DISK_FULL)" >&2; exit 1'));
  assert.deepEqual([other.message, other.next], ["the disk is full", "The app quits anyway; `openbots stop` in a terminal stops them."]);
  assert.equal((await stopBots(launcher("exec sleep 20"), { timeoutMs: 200 })).message, "Stopping them took too long.");
  assert.deepEqual(await stopBots(launcher("exit 0")), { ok: true });
});
