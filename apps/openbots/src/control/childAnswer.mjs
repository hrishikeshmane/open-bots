/**
 * spawnSync's answer (`{ status, signal, stdout, stderr, error }`) for a short run the launcher
 * awaits off its thread (the Codex Bots' `codex --version` and sandbox trial; patchelf and the trials of a new Executor), with two limits
 * spawnSync's `timeout` alone doesn't give: a child that ignores the timeout's SIGTERM is killed
 * `KILL_AFTER_MS` later, and a child that exited while something it started still holds its
 * output pipe is answered from its exit `PIPE_GRACE_MS` later. Without them one stuck run held
 * every later Codex ensure of the install, and every request that waits for them, for good.
 */
import { spawn } from "node:child_process";

export const KILL_AFTER_MS = 2_000;
export const PIPE_GRACE_MS = 1_000;

export function childAnswer(file, args, { timeout, env, stdio, killAfterMs = KILL_AFTER_MS, pipeGraceMs = PIPE_GRACE_MS } = {}) {
  return new Promise((resolve) => {
    let child;
    let settled = false;
    const timers = [];
    const out = [];
    const err = [];
    let failed;
    const answer = (status, signal) => ({ status, signal, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), ...(failed === undefined ? {} : { error: failed }) });
    const finish = (value) => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      resolve(value);
    };
    try {
      child = spawn(file, args, { timeout, env, stdio });
    } catch (error) {
      finish({ status: null, signal: null, stdout: "", stderr: "", error });
      return;
    }
    child.stdout?.on("data", (chunk) => out.push(chunk));
    child.stderr?.on("data", (chunk) => err.push(chunk));
    child.on("error", (error) => {
      failed = error;
      // It never started (no such file, no permission): there is no exit to wait for. Node still
      // emits "close" after this error, but with the negative errno as the status (-2 for ENOENT,
      // -13 for EACCES, Node 26); this answers first with spawnSync's shape, status null.
      if (child.pid === undefined) finish({ status: null, signal: null, stdout: "", stderr: "", error });
    });
    if (typeof timeout === "number" && timeout > 0) timers.push(setTimeout(() => child.kill("SIGKILL"), timeout + killAfterMs));
    child.on("exit", (status, signal) => {
      timers.push(
        setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          finish(answer(status, signal));
        }, pipeGraceMs),
      );
    });
    child.on("close", (status, signal) => finish(answer(status, signal)));
  });
}
