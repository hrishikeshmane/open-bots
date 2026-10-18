// Headless Chrome and the dbus session bus. With DBUS_SESSION_BUS_ADDRESS unset, a program that
// opens the session bus makes libdbus run `dbus-launch`, which forks a `dbus-daemon --session`
// that nobody stops: every QA browser run could leave one behind, each holding an inotify
// instance (the per-user limit is 128; Vite, T3 and the user's tools need them too).
//
//   chromeEnv(marker)              the environment to spawn Chrome with: no session bus at all
//                                  ("disabled:"), plus a marker every descendant inherits
//   reapLaunchDaemons(marker, t0)  the safety net, on browser exit: SIGTERM each dbus-daemon of
//                                  ours that carries this launch's marker, started after t0, and
//                                  has no connected clients (at most 3 sockets). Never anything
//                                  else: not another program's bus, not one older than the launch.
//
// Linux only (the reaper is a no-op elsewhere). Used by browser.mjs and browser-dbus-check.mjs.
import * as fs from "node:fs";

export const MARKER_VAR = "OPEN_BOTS_QA_BROWSER";

/** The environment for a Chrome launch: the session bus disabled, and this launch's marker. */
export function chromeEnv(marker, base = process.env) {
  return { ...base, DBUS_SESSION_BUS_ADDRESS: "disabled:", [MARKER_VAR]: marker };
}

/** Boot time (epoch ms) and clock ticks per second, to turn /proc/<pid>/stat start times into dates. */
function clock() {
  const btime = /^btime (\d+)$/m.exec(fs.readFileSync("/proc/stat", "utf8"));
  return btime ? { bootMs: Number(btime[1]) * 1000, ticksPerSecond: 100 } : null;
}

/** A process's start (epoch ms), from field 22 of /proc/<pid>/stat (after the "(comm)" field). */
function startedAt(pid, time) {
  const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return time.bootMs + (Number(fields[19]) / time.ticksPerSecond) * 1000;
}

const socketCount = (pid) => fs.readdirSync(`/proc/${pid}/fd`).filter((fd) => {
  try {
    return fs.readlinkSync(`/proc/${pid}/fd/${fd}`).startsWith("socket:");
  } catch {
    return false;
  }
}).length;

/**
 * Our dbus-daemons (same uid), each with its start time, sockets and the QA marker it carries
 * (null when none). Unreadable processes are skipped.
 */
export function dbusDaemons() {
  if (process.platform !== "linux") return [];
  const uid = process.getuid?.();
  const time = clock();
  const daemons = [];
  for (const entry of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      if (fs.readFileSync(`/proc/${entry}/comm`, "utf8").trim() !== "dbus-daemon") continue;
      if (fs.statSync(`/proc/${entry}`).uid !== uid) continue;
      const marker = fs
        .readFileSync(`/proc/${entry}/environ`, "utf8")
        .split("\0")
        .find((pair) => pair.startsWith(`${MARKER_VAR}=`));
      daemons.push({
        pid: Number(entry),
        startedAt: time ? startedAt(entry, time) : null,
        sockets: socketCount(entry),
        marker: marker ? marker.slice(MARKER_VAR.length + 1) : null,
      });
    } catch {
      // gone, or not ours to read
    }
  }
  return daemons;
}

/** Stops the dbus-daemons a Chrome launch left behind (see the file comment); returns their pids. */
export function reapLaunchDaemons(marker, launchedAtMs) {
  const reaped = [];
  for (const daemon of dbusDaemons()) {
    if (daemon.marker !== marker) continue;
    if (daemon.startedAt !== null && daemon.startedAt < launchedAtMs - 1000) continue;
    if (daemon.sockets > 3) continue; // a client is connected: leave it alone
    try {
      process.kill(daemon.pid, "SIGTERM");
      reaped.push(daemon.pid);
    } catch {
      // already gone
    }
  }
  return reaped;
}
