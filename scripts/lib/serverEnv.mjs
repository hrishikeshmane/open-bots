// The environment our isolated T3 server runs with, for the Bots' PATH (sandbox.mjs botsPath
// looks `claude` up on the server's PATH, as T3 does): read from /proc/<t3Pid>/environ of OUR
// server (<state>/run/state.json; its argv must name our port), else this process's.
import * as fs from "node:fs";
import * as path from "node:path";

export function serverEnv(layout, port) {
  try {
    const { t3Pid } = JSON.parse(fs.readFileSync(path.join(layout.runDir, "state.json"), "utf8"));
    const argv = fs.readFileSync(`/proc/${Number(t3Pid)}/cmdline`, "utf8").split("\0");
    if (argv.at(argv.indexOf("--port") + 1) === String(port)) {
      const value = fs
        .readFileSync(`/proc/${Number(t3Pid)}/environ`, "utf8")
        .split("\0")
        .find((entry) => entry.startsWith("PATH="))
        ?.slice(5);
      if (value !== undefined) return { env: { ...process.env, PATH: value }, from: `the T3 server (pid ${t3Pid})` };
    }
  } catch {
    // not Linux, or no running server of ours: this process's PATH
  }
  return { env: process.env, from: "this script (no server PATH found)" };
}
