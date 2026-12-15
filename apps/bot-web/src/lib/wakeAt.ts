/**
 * Renders the calling component again once `performance.now()` has reached `at` (null: never).
 *
 * For a hold read off the clock in render (`now < at` keeps something back): a timer rounds its
 * delay down to whole milliseconds and can fire a moment early, and that render would still hold,
 * work out the same `at` and, keyed on it, arm nothing, so what it held stayed back until something
 * else rendered (qa-5: a chat that kept an ended run's working line for 30 s). This arms again
 * until the time has passed, and only then renders.
 */
import { useEffect, useState } from "react";

export function useWakeAt(at: number | null): void {
  const [, wake] = useState(0);
  useEffect(() => {
    if (at === null || !Number.isFinite(at)) return;
    let timer = 0;
    const arm = () => {
      const left = at - performance.now();
      if (left > 0) timer = window.setTimeout(arm, Math.ceil(left));
      else wake((count) => count + 1);
    };
    arm();
    return () => window.clearTimeout(timer);
  }, [at]);
}
