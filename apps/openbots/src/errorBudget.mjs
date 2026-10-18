// The supervisor's budget for uncaught errors (PLAN backlog "Launcher"; install-v04 §3.8 item 3).
// One uncaught error in a helper (the static server, a worker) is logged and survived, so the
// server keeps running. Repeated ones mean the supervisor is broken: it then stops the server and
// exits non-zero, and the service manager (systemd, launchd, the cron watchdog) starts a fresh one
// instead of keeping a supervisor that ignores its errors.

export const ERROR_LIMIT = 5;
export const ERROR_WINDOW_MS = 60_000;
/** The supervisor's exit code when the budget runs out (EX_SOFTWARE). */
export const ERROR_EXIT_CODE = 70;

/** `note(now)` records one error and says whether the budget is spent (`limit` within `windowMs`). */
export function createErrorBudget({ limit = ERROR_LIMIT, windowMs = ERROR_WINDOW_MS } = {}) {
  const times = [];
  return {
    note(now = Date.now()) {
      times.push(now);
      while (times.length > 0 && now - times[0] > windowMs) times.shift();
      return times.length >= limit;
    },
    get count() {
      return times.length;
    },
  };
}
