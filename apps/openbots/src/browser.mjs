// Opening a link in the person's default browser, T3's way (vendor/t3code/apps/server/src/process/
// externalLauncher.ts: `open` on macOS, `xdg-open` in a graphical Linux session, detached with its
// output ignored), plus one rule of ours (docs/hld/connect-like-t3.md §2): a terminal reached over
// SSH has no browser of its own here, so nothing opens on someone else's screen. Inside WSL the
// person's browser is on Windows: the link opens there through WSL's interop (src/wsl.mjs). Node
// built-ins only: `openbots connect` (src/connect.mjs) runs on a bare Mac from one bundled file.
import { spawn } from "node:child_process";

import { noOpenerReason, windowsOpener, wslInfo } from "./wsl.mjs";

/** Why nothing opens here when the person's browser is on another computer: they open the link there (`openbots connect`). */
export const SSH_SESSION = "this terminal is an SSH session";
export const NO_DESKTOP = "there is no desktop session here";

/**
 * The command that opens a URL here, or why nothing can: `{ command, args? }` (the URL goes after
 * `args`) or `{ command: null, reason }`. `reason` is a few words for a sentence ("this terminal is an
 * SSH session"). `wsl` (wsl.mjs wslInfo): read from this computer only for this process's own
 * environment; a test's `env` is not WSL unless it passes one. `isExecutable`: for windowsOpener.
 */
export function browserLauncher({ platform = process.platform, env = process.env, wsl = env === process.env ? wslInfo({ platform }) : null, isExecutable } = {}) {
  if (env.SSH_CONNECTION || env.SSH_TTY) return { command: null, reason: SSH_SESSION };
  if (platform === "darwin") return { command: "open" };
  if (platform === "linux") {
    const graphical = [env.DISPLAY, env.WAYLAND_DISPLAY].some((value) => typeof value === "string" && value.trim().length > 0);
    // WSL: Windows' browser first (WSLg sets DISPLAY, but a Linux browser there is not the person's).
    if (wsl) {
      const opener = windowsOpener(wsl, { env, ...(isExecutable ? { isExecutable } : {}) });
      if (opener !== null) return { ...opener, windows: true };
      if (!graphical) return { command: null, reason: noOpenerReason(wsl) };
    }
    return graphical ? { command: "xdg-open" } : { command: null, reason: NO_DESKTOP };
  }
  return { command: null, reason: `opening a browser on ${platform} isn't supported` };
}

/**
 * Opens `url` with `launcher` (browserLauncher's answer, or a command's name): resolves true once it
 * started, false when it could not. The URL rides only in the child's argv, never in a shell string or any output; an argv
 * is readable by every local user (/proc/<pid>/cmdline), so a link opened here carries only
 * one-time, short-lived secrets (a pairing code, a 60-second launcher ticket: control/tickets.mjs).
 */
export function openInBrowser(url, launcher, { spawnImpl = spawn, env = process.env } = {}) {
  const { command, args = [] } = typeof launcher === "string" ? { command: launcher } : (launcher ?? {});
  return new Promise((resolve) => {
    if (typeof command !== "string" || command === "") {
      resolve(false);
      return;
    }
    let child;
    try {
      child = spawnImpl(command, [...args, url], { detached: true, stdio: "ignore", env });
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
