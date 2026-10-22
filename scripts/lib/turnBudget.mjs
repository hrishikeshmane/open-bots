// A real-model QA run's turn budget, held in code: the cap a run asks for (`--turns`), never past
// the script's own ceiling, and a counter that refuses past it whatever calls it.

/**
 * `--turns` as a cap in [0, max]: a whole number is clamped; anything else (empty, `abc`, NaN,
 * `2.5`, Infinity) throws, so a typo never lifts the cap.
 */
export function turnCap(value, max) {
  if (!Number.isInteger(max) || max < 0) throw new Error(`bad ceiling ${max}`);
  const text = String(value ?? "").trim();
  const asked = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(asked)) throw new Error(`--turns takes a whole number from 0 to ${max}, not ${JSON.stringify(value)}`);
  return Math.min(max, asked);
}

/** A counter for `cap` turns: `take()` is true and counts one while any are left, else false. */
export function turnBudget(cap) {
  if (!Number.isInteger(cap) || cap < 0) throw new Error(`bad cap ${cap}`);
  let used = 0;
  return {
    take: () => {
      if (used >= cap) return false;
      used += 1;
      return true;
    },
    get used() {
      return used;
    },
    cap,
  };
}
