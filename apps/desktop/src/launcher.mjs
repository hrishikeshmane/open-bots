/**
 * How the app reaches OpenBots on this Mac: through the launcher's own CLI (apps/openbots), the
 * same commands a person types. `pair --json` mints a one-time pairing link (its server code and a
 * 60-second ticket for the launcher API), which the window opens: bot-web's `/pair` redeems it, so
 * the app is signed in without a link, a code or a port in view. When nothing runs yet, `start`
 * brings the install up first (it keeps running after the app quits: Bots and routines run in
 * the background, as with `openbots service`).
 *
 * T3 Code's desktop (apps/desktop/src/backend/DesktopBackendManager.ts) runs its server as a child
 * of the app. OpenBots already has a supervisor for that (the launcher), so the app only asks it.
 */
import { execFile } from "node:child_process";
import * as path from "node:path";

/**
 * The launcher to run. A dev build runs this checkout's (`--dev`: ~/opne-bots-dev and its ports,
 * the web app on OPEN_BOTS_DESKTOP_WEB_PORT); a packaged app runs the copy it carries in its
 * resources, on Electron's own Node.
 */
export function launcherCommand({ packaged, resourcesPath, appRoot, env, execPath }) {
  if (packaged) {
    return {
      command: execPath,
      args: [path.join(resourcesPath, "openbots", "bin", "openbots.mjs")],
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      webPort: null,
    };
  }
  const webPort = env.OPEN_BOTS_DESKTOP_WEB_PORT ?? null;
  return {
    command: env.OPEN_BOTS_DESKTOP_NODE ?? "node",
    args: [path.resolve(appRoot, "..", "openbots", "bin", "openbots.mjs"), "--dev"],
    env: { ...env, OPEN_BOTS_DEV: "1" },
    webPort,
  };
}

/** The status word of a failed launcher command (`[openbots] SERVER_NOT_RUNNING: …`), or null. */
export function failureWord(stderr) {
  const match = /^\[openbots\] ([A-Z_]+): /mu.exec(stderr);
  return match ? match[1] : null;
}

/** `pair --json`'s line: its link, the web app's origin and the server it pairs with. */
export function parsePairing(stdout) {
  const line = stdout.trim().split("\n").at(-1) ?? "";
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value?.link !== "string") return null;
  let link;
  try {
    link = new URL(value.link);
  } catch {
    return null;
  }
  if (link.protocol !== "http:" && link.protocol !== "https:") return null;
  return { link: link.href, webUrl: link.origin, environmentId: typeof value.environmentId === "string" ? value.environmentId : null };
}

function run(launcher, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(launcher.command, [...launcher.args, ...args], { env: launcher.env, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: error === null, stdout: String(stdout), stderr: String(stderr), error });
    });
  });
}

const errorText = (result) => result.stderr.match(/^\[openbots\] error: (.+)$/mu)?.[1] ?? result.error?.message ?? "the launcher did not answer";

/**
 * A fresh pairing for the window, starting OpenBots first when it isn't running. Returns
 * `{ ok: true, pairing }` or `{ ok: false, message }` (the launcher's own words).
 */
export async function pairWindow(launcher, { log = () => {} } = {}) {
  const pairArgs = ["pair", "--json", ...(launcher.webPort ? ["--web-port", String(launcher.webPort)] : [])];
  let result = await run(launcher, pairArgs, 60_000);
  if (!result.ok && failureWord(result.stderr) === "SERVER_NOT_RUNNING") {
    log("OpenBots is not running; starting it");
    const started = await run(launcher, ["start", "--quiet"], 180_000);
    if (!started.ok) return { ok: false, message: errorText(started) };
    result = await run(launcher, pairArgs, 60_000);
  }
  if (!result.ok) return { ok: false, message: errorText(result) };
  const pairing = parsePairing(result.stdout);
  return pairing === null ? { ok: false, message: "the launcher's pairing line could not be read" } : { ok: true, pairing };
}
