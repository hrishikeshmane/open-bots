// Loaded with `node --import ./test/emptyNetstat.mjs …`: netstat exits 0 and prints nothing, as macOS
// 27.3 has it for a program signed ad hoc (issue #603). Everything else runs for real, lsof too, so a
// Mac of any version shows what OpenBots makes of it. `emptyNetstat.mjs?lsof=fails`: lsof fails as well.
// On another computer only src/listener.mjs and src/serverGuard.mjs are told they are on a Mac.
import childProcess from "node:child_process";
import { registerHooks, syncBuiltinESMExports } from "node:module";

const NOTHING = Object.freeze({ "/usr/sbin/netstat": 0, ...(new URL(import.meta.url).searchParams.get("lsof") === "fails" ? { "/usr/sbin/lsof": 2 } : {}) });
const { spawnSync, execFile } = childProcess;
childProcess.spawnSync = (command, ...rest) => (Object.hasOwn(NOTHING, command) ? { status: NOTHING[command], signal: null, stdout: "", stderr: "" } : spawnSync(command, ...rest));
childProcess.execFile = (command, ...rest) => {
  if (!Object.hasOwn(NOTHING, command)) return execFile(command, ...rest);
  const code = NOTHING[command];
  setImmediate(() => rest.at(-1)(code === 0 ? null : Object.assign(new Error("failed"), { code }), "", ""));
  return undefined;
};
syncBuiltinESMExports();
if (process.platform !== "darwin") {
  registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      return /\/src\/(?:listener|serverGuard)\.mjs$/.test(url) ? { ...loaded, source: String(loaded.source).replaceAll("platform = process.platform", 'platform = "darwin"') } : loaded;
    },
  });
}
