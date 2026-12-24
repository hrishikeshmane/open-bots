/**
 * How the app reaches OpenBots on this Mac: through the launcher's own CLI (apps/openbots), the
 * same commands a person types. `pair --json` mints a one-time pairing link (its server code and a
 * 60-second ticket for the launcher API), which the window opens: bot-web's `/pair` redeems it, so
 * the app is signed in without a link, a code or a port in view. When nothing runs yet, `start`
 * brings the install up first (it keeps running after the app quits: Bots and routines run in
 * the background, as with `openbots service`). A packaged app sets OpenBots up itself first
 * (`setup`, firstRun.mjs) and stops it on "Quit and Stop Bots" (`stop`).
 *
 * T3 Code's desktop (apps/desktop/src/backend/DesktopBackendManager.ts) runs its server as a child
 * of the app. OpenBots already has a supervisor for that (the launcher), so the app only asks it.
 */
import { execFile, spawn } from "node:child_process";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

/** The launcher package this app runs: the copy in its resources, or this checkout's apps/openbots. */
export const launcherRoot = ({ packaged, resourcesPath, appRoot }) => (packaged ? path.join(resourcesPath, "openbots") : path.resolve(appRoot, "..", "openbots"));

/**
 * The launcher to run. A dev build runs this checkout's (`--dev`: ~/opne-bots-dev and its ports,
 * the web app on OPEN_BOTS_DESKTOP_WEB_PORT); a packaged app runs the copy it carries in its
 * resources, on Electron's own Node. `env`: what each command adds to the app's environment then.
 */
export function launcherCommand({ packaged, resourcesPath, appRoot, env, execPath }) {
  const root = launcherRoot({ packaged, resourcesPath, appRoot });
  if (packaged) {
    return { packaged, root, command: execPath, args: [path.join(root, "bin", "openbots.mjs")], env: { ELECTRON_RUN_AS_NODE: "1" }, webPort: null };
  }
  return { packaged, root, command: env.OPEN_BOTS_DESKTOP_NODE ?? "node", args: [path.join(root, "bin", "openbots.mjs"), "--dev"], env: { OPEN_BOTS_DEV: "1" }, webPort: env.OPEN_BOTS_DESKTOP_WEB_PORT ?? null };
}

/** One of the launcher's own modules (the layout, the install, the provider variables), from the copy this app runs. */
export const launcherModule = (launcher, file) => import(pathToFileURL(path.join(launcher.root, "src", file)).href);

/**
 * `start` as the app runs it. A packaged app starts the way a service does (`--from-service`): with
 * the PATH and provider variables setup saved, not whatever the app was opened with.
 */
export const startArgs = (launcher) => ["start", "--quiet", ...(launcher.packaged ? ["--from-service"] : [])];

/** The status word of a failed launcher command: it ends the line after the error (`[openbots] Start OpenBots: … (SERVER_NOT_RUNNING)`), or null. */
export function failureWord(stderr) {
  const match = /^\[openbots\] error: [^]*^\[openbots\] (?!error: ).*\(([A-Z][A-Z_]+)\)$/mu.exec(stderr);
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

const commandEnv = (launcher, extra) => ({ ...process.env, ...launcher.env, ...extra });

function run(launcher, args, timeoutMs, extraEnv = {}) {
  return new Promise((resolve) => {
    execFile(launcher.command, [...launcher.args, ...args], { env: commandEnv(launcher, extraEnv), timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: error === null, stdout: String(stdout), stderr: String(stderr), error });
    });
  });
}

export const errorText = (result) => result.stderr.match(/^\[openbots\] error: (.+)$/mu)?.[1] ?? result.error?.message ?? "the launcher did not answer";

/**
 * A fresh pairing for the window, starting OpenBots first when it isn't running (after
 * `beforeStart`: the app's login-shell environment is ready). Returns
 * `{ ok: true, pairing }` or `{ ok: false, message, word }` (the launcher's own words).
 */
export async function pairWindow(launcher, { log = () => {}, beforeStart = async () => {} } = {}) {
  const pairArgs = ["pair", "--json", ...(launcher.webPort ? ["--web-port", String(launcher.webPort)] : [])];
  let result = await run(launcher, pairArgs, 60_000);
  if (!result.ok && failureWord(result.stderr) === "SERVER_NOT_RUNNING") {
    log("OpenBots is not running; starting it");
    await beforeStart();
    const started = await run(launcher, startArgs(launcher), 180_000);
    if (!started.ok) return { ok: false, message: errorText(started), word: failureWord(started.stderr) };
    result = await run(launcher, pairArgs, 60_000);
  }
  if (!result.ok) return { ok: false, message: errorText(result), word: failureWord(result.stderr) };
  const pairing = parsePairing(result.stdout);
  return pairing === null ? { ok: false, message: "the launcher's pairing line could not be read", word: null } : { ok: true, pairing };
}

/**
 * Runs `args` (firstRun.mjs setupArgs) and hands each line it prints to `onLine` as it comes.
 * `{ ok, message, word, lines }` (word: the launcher's status word of a failure, or null); a first setup downloads the chat server, so it may take minutes.
 */
export function runSetup(launcher, args, { onLine = () => {}, env = {}, timeoutMs = 20 * 60_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(launcher.command, [...launcher.args, ...args], { env: commandEnv(launcher, env), stdio: ["ignore", "pipe", "pipe"] });
    const lines = [];
    let stderr = "";
    let pending = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      pending += chunk;
      const parts = pending.split("\n");
      pending = parts.pop() ?? "";
      for (const line of parts) {
        lines.push(line);
        onLine(line, lines);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (pending) lines.push(pending);
      const result = { ok: code === 0, stdout: lines.join("\n"), stderr, error: code === 0 ? null : new Error(`setup exited ${code}`) };
      // A setup that stopped says why on its last `!` line; a launcher error on stderr.
      const warned = [...lines].reverse().find((line) => /^ {2}! /u.test(line));
      resolve({ ok: result.ok, lines, word: result.ok ? null : failureWord(stderr), message: result.ok ? null : (/\[openbots\] error:/u.test(stderr) || warned === undefined ? errorText(result) : (warned?.replace(/^ {2}! /u, "").replace(/\s{2,}/gu, ": ") ?? result.error.message)) });
    });
  });
}

/**
 * Longer than any stop: one that can't end something takes about 5 minutes at most (the phone URL
 * 1, a service manager 3, OpenBots and its vault 1), and may first wait 3 for another command.
 */
const STOP_LIMIT_MS = 10 * 60_000;

/**
 * `stop`: the server, the web app, the launcher API and a managed Executor. When something is left
 * it fails, and `message` and `next` are what the box says: what happened, then what to do.
 */
export async function stopBots(launcher, { timeoutMs = STOP_LIMIT_MS } = {}) {
  const result = await run(launcher, ["stop"], timeoutMs);
  if (result.ok) return { ok: true };
  if (failureWord(result.stderr) === "SERVER_NOT_STOPPED") return { ok: false, message: errorText(result), next: "The app quits anyway. If it stays, restart the computer." };
  const message = result.error?.killed ? "Stopping them took too long." : errorText(result);
  return { ok: false, message, next: "The app quits anyway; `openbots stop` in a terminal stops them." };
}
