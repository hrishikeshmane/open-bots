// The launcher's look at an external Executor as it starts, again: one look has a 3 s bound
// (executor.mjs PROBE_TIMEOUT_MS), so an Executor that was slow for a moment at the launcher's start
// left apps off until a restart or Connect apps. A few more looks over about a minute, then the
// same failure as before. A look only asks the same address again: it never sets up, downloads or
// starts an Executor (LOOK_ONLY below), and it runs on timers, never on a request.

/** The waits before each look again, after the first look failed: 4 more looks over about a minute. */
export const START_LOOK_AGAIN_MS = Object.freeze([5_000, 10_000, 15_000, 30_000]);

/**
 * Passed as the turn-on's `hostProblem` (executorCli.mjs turnOnExecutor): with it, a turn-on that
 * finds no Executor set up, or a managed one, throws before it writes, downloads or starts
 * anything. So a look again can only probe an external Executor (and follow its address), even if
 * the owner changed what is set up between the look's own read and the turn-on's.
 */
export const LOOK_ONLY = "a look again only asks an external Executor; it never sets one up or starts one";

/** Waits `ms`: true, or false as soon as `signal` aborts (a person's turn-on took over, the launcher stops). */
export function waitUnlessAborted(ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    const stop = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve(true);
    }, ms);
    timer.unref?.();
    signal.addEventListener("abort", stop, { once: true });
  });
}

/**
 * Looks again after the start's look found no answer: waits each of `delays` (`wait(ms, signal)`),
 * checks the same Executor is still set up (`same()`, a fresh read), then `look()` (the turn-on with
 * LOOK_ONLY). Returns `{ outcome: "on", result }` at the first answer, `{ outcome: "failed", error }`
 * after the last look, a changed setup or a look that threw (the last error a look gave), or
 * `{ outcome: "stopped" }` when `signal` aborted (someone else owns the turn-on now: say nothing).
 */
export async function lookAgain({ delays = START_LOOK_AGAIN_MS, signal, wait = waitUnlessAborted, same, look, error = null }) {
  let last = error;
  for (const ms of delays) {
    if (!(await wait(ms, signal))) return { outcome: "stopped" };
    if (!same()) break;
    let result;
    try {
      result = await look();
    } catch {
      break;
    }
    if (signal.aborted) return { outcome: "stopped" };
    if (result?.reachable === true) return { outcome: "on", result };
    last = result?.error ?? last;
  }
  return { outcome: "failed", error: last };
}
