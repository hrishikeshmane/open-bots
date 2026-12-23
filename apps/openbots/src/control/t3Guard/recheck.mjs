// The guard's check again, off any request, after a check that did not pass. The launcher opens the
// guarded tools (index.mjs T3_GUARDED_TOOLS) only once a check of exactly the hook command it wrote
// passed (api.mjs probeT3Guard; botsSettings.mjs keeps the verdict). Right after a start the check
// can lose a race it has nothing to do with: at a few hundred Bots each of the start's ensures holds
// the launcher's one thread for seconds, the hook's own deadline (t3GuardHook.mjs) runs out while
// the route waits behind one, and that failed verdict stayed until the next ensure, which nothing
// runs by itself: the tools stayed denied with nothing to fix.
//
// So after a check that failed, this checks again on its own timer, sooner first, then once a
// minute for as long as it fails; a failed check writes nothing. Only a check that passed is handed
// to the ensure (the same call the start makes once this API listens), in the same turn of the
// thread it resolved in. The ensure writes that verdict only when no other ensure is under way or
// waiting; behind one it checks again right before it writes, so no later verdict can land between
// them. It never skips the check and
// never opens anything itself: until a check passes, the tools stay denied.

/** Waits before each check again after a failed one; the last repeats for as long as it fails. */
export const RECHECK_AFTER_MS = Object.freeze([2_000, 5_000, 15_000, 30_000, 60_000]);

/**
 * `check()` runs the guard's check (null or undefined: nothing this API may judge, so no verdict),
 * `ensure(verdict)` writes the bots settings with a verdict that passed and resolves to the verdict it wrote. `after(verdict)` is called
 * with every verdict an ensure wrote: a failure starts the checks (if none are under way), a pass
 * ends them. `setTimer` and `clearTimer` are for tests.
 */
export function createGuardRecheck({ check, ensure, onError = () => {}, afterMs = RECHECK_AFTER_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let attempt = 0;
  let running = null;
  let stopped = false;
  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const schedule = () => {
    if (stopped) return;
    const waitMs = afterMs[Math.min(attempt, afterMs.length - 1)];
    attempt += 1;
    timer = setTimer(() => {
      timer = null;
      void tick();
    }, waitMs);
    timer?.unref?.();
  };
  /** One check; resolves with what it did ("opened", "failed", "skipped"). */
  const once = async () => {
    const verdict = await check();
    if (stopped || verdict === null || verdict === undefined) return "skipped";
    if (verdict.ok !== true) return "failed";
    // Asked for in the turn the check resolved in: nothing else writes a verdict between the two.
    const written = await ensure(verdict);
    return written?.ok === false ? "failed" : "opened";
  };
  const tick = () => {
    if (running !== null) return running;
    running = once()
      // A check or an ensure that throws is reported, never thrown: the checks go on.
      .catch((error) => (onError(error), "failed"))
      .then((did) => {
        running = null;
        if (did === "opened") attempt = 0;
        else if (did === "failed") schedule();
        return did;
      });
    return running;
  };
  return {
    after(verdict) {
      if (verdict === null || verdict === undefined) return;
      if (verdict.ok === true) {
        cancel();
        attempt = 0;
      } else if (timer === null && running === null) schedule();
    },
    tick,
    /** Whether a check again is waiting or under way. */
    pending: () => timer !== null || running !== null,
    stop() {
      stopped = true;
      cancel();
    },
  };
}
