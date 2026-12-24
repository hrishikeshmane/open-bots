// Headless Chrome and the dbus session bus. With DBUS_SESSION_BUS_ADDRESS unset, a program that
// opens the session bus makes libdbus run `dbus-launch`, which forks a `dbus-daemon --session`
// that nobody stops: every QA browser run could leave one behind, each holding an inotify
// instance (the per-user limit is 128; Vite, T3 and the user's tools need them too).
//
//   chromeEnv(profile)           the environment to spawn Chrome with: no session bus at all
//                                ("disabled:"), plus its profile folder, which every descendant inherits
//   reapLaunchDaemons(profile)   the safety net, on browser exit: SIGTERM each dbus-daemon that
//                                carries this launch's profile folder (lib/ownProcesses.mjs) and has
//                                no connected clients (at most 3 sockets). Never anything else: not
//                                another program's bus, not another launch's.
//
// Linux only (the reaper is a no-op elsewhere). Used by browser.mjs and browser-dbus-check.mjs.
import * as fs from "node:fs";

import { ownProcesses, RUN_VAR, signalEach } from "../lib/ownProcesses.mjs";

/** The environment for a Chrome launch: the session bus disabled, and this launch's profile folder (ownFolder). */
export function chromeEnv(profile, base = process.env) {
  return { ...base, DBUS_SESSION_BUS_ADDRESS: "disabled:", [RUN_VAR]: profile };
}

const socketCount = (pid) => fs.readdirSync(`/proc/${pid}/fd`).filter((fd) => {
  try {
    return fs.readlinkSync(`/proc/${pid}/fd/${fd}`).startsWith("socket:");
  } catch {
    return false;
  }
}).length;

/**
 * Our dbus-daemons (same uid), each with its sockets and the QA run's folder it carries (null when
 * none), to count them: nothing is signalled from this list. Unreadable processes are skipped.
 */
export function dbusDaemons() {
  if (process.platform !== "linux") return [];
  const uid = process.getuid?.();
  const daemons = [];
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      if (fs.readFileSync(`/proc/${entry}/comm`, "utf8").trim() !== "dbus-daemon") continue;
      if (fs.statSync(`/proc/${entry}`).uid !== uid) continue;
      const run = fs
        .readFileSync(`/proc/${entry}/environ`, "utf8")
        .split("\0")
        .find((pair) => pair.startsWith(`${RUN_VAR}=`));
      daemons.push({
        pid: Number(entry),
        sockets: socketCount(entry),
        run: run ? run.slice(RUN_VAR.length + 1) : null,
      });
    } catch {
      // gone, or not ours to read
    }
  }
  return daemons;
}

/** Stops the dbus-daemons a Chrome launch left behind (see the file comment); returns their pids. */
export function reapLaunchDaemons(profile) {
  // More than 3 sockets: a client is connected, so it is left alone.
  return signalEach(ownProcesses(profile, { names: [RUN_VAR] }).filter((seen) => seen.name === "dbus-daemon" && socketCount(seen.pid) <= 3));
}
