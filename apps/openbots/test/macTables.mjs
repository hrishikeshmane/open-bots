// What a Mac's netstat, lsof and ps answer, for tests on any computer. The lsof text is as macOS 15.8
// printed it for real sockets (GitHub's runner; issue #603 has the same from macOS 27.3).
import { spawnSync } from "node:child_process";

/** Whether this is a Mac that gives this process no netstat table (macOS 27 does): its answers are then lsof's, this user's programs alone. */
export const netstatIsSilent = () => process.platform === "darwin" && spawnSync("/usr/sbin/netstat", ["-anv", "-p", "tcp"], { encoding: "utf8" }).stdout === "";

/** One process's sockets as `lsof -FpuftnPT` prints them: `[pid, uid, [[type, name, state], …]]`. */
export const lsofText = (...holders) =>
  holders.map(([pid, uid, sockets]) => `p${pid}\nu${uid}\n${sockets.map(([type, name, state], index) => `f${index + 12}\nt${type}\nPTCP\nn${name}\nTST=${state}\nTQR=0\nTQS=0\n`).join("")}`).join("");

/** A `run` (spawnSync's shape) where netstat exits 0 with no output, unless `netstat` says else. `lsof`: its text; none: exit 1, silent. */
export const macRun = ({ netstat = { status: 0, stdout: "", stderr: "" }, lsof = "", ran = [] }) => (command) => {
  ran.push(command);
  if (command === "/usr/sbin/netstat") return netstat;
  if (command === "/usr/sbin/lsof") return typeof lsof === "string" ? { status: lsof === "" ? 1 : 0, stdout: lsof, stderr: "" } : lsof;
  return { status: 1, stdout: "", stderr: "" };
};
