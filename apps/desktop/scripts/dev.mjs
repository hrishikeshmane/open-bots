// `npm run dev` in apps/desktop: the desktop app on this checkout's launcher (the dev stack, --dev).
// OPEN_BOTS_DESKTOP_WEB_PORT points it at a bot-web Vite (default 5174, `npm run dev`'s).
import * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";

import { buildDevBundle, desktopDir, writeEnvironment } from "./devBundle.mjs";
import { ensureElectronRuntime } from "./ensure-electron-runtime.mjs";

ensureElectronRuntime();
const electron = NodeModule.createRequire(import.meta.url)("electron");
const environment = {
  OPEN_BOTS_DESKTOP_WEB_PORT: process.env.OPEN_BOTS_DESKTOP_WEB_PORT ?? "5174",
  OPEN_BOTS_DESKTOP_NODE: process.env.OPEN_BOTS_DESKTOP_NODE ?? process.execPath,
  OPEN_BOTS_DEV_DIR: process.env.OPEN_BOTS_DEV_DIR,
  OPEN_BOTS_DESKTOP_USER_DATA: process.env.OPEN_BOTS_DESKTOP_USER_DATA,
  OPEN_BOTS_DESKTOP_QUICK_ASK: process.env.OPEN_BOTS_DESKTOP_QUICK_ASK,
  OPEN_BOTS_DESKTOP_QA: process.env.OPEN_BOTS_DESKTOP_QA,
};
const env = { ...process.env, ...Object.fromEntries(Object.entries(environment).filter(([, value]) => value !== undefined)) };
delete env.ELECTRON_RUN_AS_NODE;

let command = electron;
let args = [desktopDir, ...process.argv.slice(2)];
if (process.platform === "darwin") {
  // A link that launches the app comes through LaunchServices, with none of this shell's variables.
  writeEnvironment(environment);
  command = buildDevBundle(electron);
  args = process.argv.slice(2);
}
const child = NodeChildProcess.spawn(command, args, { stdio: "inherit", cwd: desktopDir, env });
console.log(`[desktop] started pid ${child.pid}`);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
