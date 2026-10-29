// Opening a link in the person's default browser, T3's way (vendor/t3code/apps/server/src/process/
// externalLauncher.ts: `open` on macOS, `xdg-open` in a graphical Linux session, detached with its
// output ignored), plus one rule of ours (docs/hld/connect-like-t3.md §2): a terminal reached over
// SSH has no browser of its own here, so nothing opens on someone else's screen. Node built-ins
// only: `openbots connect` (src/connect.mjs) runs on a bare Mac from one bundled file.
import { spawn } from "node:child_process";

/**
 * The command that opens a URL here, or why nothing can: `{ command }` or `{ command: null, reason }`.
 * `reason` is a few words for a sentence ("this terminal is an SSH session").
 */
export function browserLauncher({ platform = process.platform, env = process.env } = {}) {
  if (env.SSH_CONNECTION || env.SSH_TTY) return { command: null, reason: "this terminal is an SSH session" };
  if (platform === "darwin") return { command: "open" };
  if (platform === "linux") {
    const graphical = [env.DISPLAY, env.WAYLAND_DISPLAY].some((value) => typeof value === "string" && value.trim().length > 0);
    return graphical ? { command: "xdg-open" } : { command: null, reason: "there is no desktop session here" };
  }
  return { command: null, reason: `opening a browser on ${platform} isn't supported` };
}

/**
 * Opens `url` with `command` (browserLauncher's): resolves true once it started, false when it
 * could not. The URL rides only in the child's argv, never in a shell string or any output; an argv
 * is readable by every local user (/proc/<pid>/cmdline), so a link opened here carries only
 * one-time, short-lived secrets (a pairing code, a 60-second launcher ticket: control/tickets.mjs).
 */
export function openInBrowser(url, command, { spawnImpl = spawn, env = process.env } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnImpl(command, [url], { detached: true, stdio: "ignore", env });
    } catch {
      resolve(false);
      return;
    }
    child.once("error", () => resolve(false));
    child.once("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}
