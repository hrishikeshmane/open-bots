// Whether the server's keep-awake (T3's `keepAwakeWhileAgentsWork`: a sleep inhibitor held while a
// run is active) can work on this computer. On Linux the server runs `systemd-inhibit` for every
// run; where logind refuses it (no login session or session bus: a server host, a container, an
// SSH-only box), it fails every time and the server logs `WARN keep-awake … KeepAwakeInhibitorExited:
// … Failed to inhibit: Access denied` on every turn (qa-2 b, c, e, g). The launcher asks once, as it
// starts, the same way the server would, and writes the setting to match (t3Settings.mjs).
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";

const PROBE_TIMEOUT_MS = 3_000;

/** The same lock the server takes (KeepAwake.ts), held for no time: `true` exits at once. */
export const INHIBIT_PROBE = Object.freeze({
  command: "systemd-inhibit",
  args: Object.freeze(["--what=sleep", "--who=OpenBots", "--why=Checking that Bots can keep this computer awake", "--mode=block", "true"]),
});

const wslKernel = () => {
  try {
    return fs.readFileSync("/proc/sys/kernel/osrelease", "utf8").toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
};

/**
 * `true` (the server can hold a sleep inhibitor here), `false` (it can't: every try would fail and
 * warn) or `null` (not Linux, or WSL, whose server holds it through Windows: left as it is). `run`
 * is spawnSync's shape; tests pass their own, so no answer depends on this host's session bus.
 */
export function keepAwakeWorks({ platform = process.platform, wsl = platform === "linux" && wslKernel(), run = spawnSync, env = process.env } = {}) {
  if (platform !== "linux" || wsl) return null;
  let result;
  try {
    result = run(INHIBIT_PROBE.command, [...INHIBIT_PROBE.args], { env, stdio: "ignore", timeout: PROBE_TIMEOUT_MS });
  } catch {
    return false;
  }
  // No systemd-inhibit (ENOENT), refused ("Access denied", exit 1), or no answer in time: the server's own tries fail the same way.
  return result?.error === undefined && result?.status === 0;
}
