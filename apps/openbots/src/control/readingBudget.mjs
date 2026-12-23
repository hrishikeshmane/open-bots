// How much work one command may cost to read (rulesLevel.mjs, shellWords.mjs). The launcher reads a
// Bot's command in one go, and nothing else on it answers meanwhile, so whatever the command and the
// names in the Bot's folder are, the reading stops: after so many steps, and after so long. What it
// was reading then asks.

/** The reading went on too long: the caller asks. */
export class TooMuch extends Error {}

/** About a character read, or a few hundred for a look at the disk. */
export const MAX_STEPS = 2_000_000;
/** For what the steps don't foresee: a slow disk, a busy computer. */
export const MAX_MS = 300;
/** The clock is read once in this many steps, or this many calls: a call may stand for more than it says. */
const LOOK_EVERY = 20_000;
const CALLS = 32;

/** `spend(count)`: takes the steps, throws TooMuch when they or the time are used up. */
export function readingBudget({ steps = MAX_STEPS, ms = MAX_MS, now = () => performance.now() } = {}) {
  let left = steps;
  let unseen = 0;
  let calls = 0;
  const until = now() + ms;
  return (count) => {
    left -= count;
    if (left < 0) throw new TooMuch("too much to read");
    unseen += count;
    calls += 1;
    if (unseen < LOOK_EVERY && calls < CALLS) return;
    unseen = 0;
    calls = 0;
    if (now() > until) throw new TooMuch("it took too long to read");
  };
}
