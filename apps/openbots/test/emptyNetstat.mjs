// Loaded with `node --import ./test/emptyNetstat.mjs …`: netstat exits 0 and prints nothing, as macOS
// 27.3 has it for a program signed ad hoc (issue #603). Everything else runs for real, lsof too, so a
// Mac of any version shows what OpenBots makes of it. `emptyNetstat.mjs?lsof=fails`: lsof fails as well;
// `?lsof=<file>`: it prints that file, or finds nothing (exit 1) when the file is empty.
// On another computer only the looks at a port (src/listener.mjs, src/serverGuard.mjs) are a Mac's.
import childProcess from "node:child_process";
import * as fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";

const lsof = new URL(import.meta.url).searchParams.get("lsof");
/** What `command` answers instead of running, or null to run it. */
function instead(command) {
  if (command === "/usr/sbin/netstat") return { status: 0, stdout: "" };
  if (command !== "/usr/sbin/lsof" || lsof === null) return null;
  const stdout = lsof === "fails" ? "" : fs.readFileSync(lsof, "utf8");
  return { status: lsof === "fails" ? 2 : stdout === "" ? 1 : 0, stdout };
}
const { spawnSync, execFile } = childProcess;
childProcess.spawnSync = (command, ...rest) => {
  const answer = instead(command);
  return answer === null ? spawnSync(command, ...rest) : { ...answer, signal: null, stderr: "" };
};
childProcess.execFile = (command, ...rest) => {
  const answer = instead(command);
  if (answer === null) return execFile(command, ...rest);
  setImmediate(() => rest.at(-1)(answer.status === 0 ? null : Object.assign(new Error("failed"), { code: answer.status }), answer.stdout, ""));
  return undefined;
};
syncBuiltinESMExports();
if (process.platform !== "darwin") {
  registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      return /\/src\/(?:listener|serverGuard)\.mjs$/.test(url) ? { ...loaded, source: String(loaded.source).replaceAll(/platform = process\.platform(?=.*(?:sockets|lsofAsync|connectionPeer))/g, 'platform = "darwin"') } : loaded;
    },
  });
}
