// While every Bot is locked down (the bots settings would pass what Claude reads), Bot folders
// removed by hand, outside the app, left the lock-down on until the next in-app delete or a
// restart: both re-run the bots settings ensure, which is the only thing that lifts it. This looks
// now and then, while locked down only, whether the folders the ensure counts changed since the
// last ensure, and only then runs the same ensure an in-app delete runs. It changes WHEN that
// ensure runs, never what it writes or what lifts the lock-down (the ensure lifts it only when what
// it would write fits; a host still over stays locked).
//
// Cost: an ensure holds the launcher's one thread for seconds at this size (4.5 to 6.7 s for an
// unchanged ensure at 400 Bots, more past it), so it never runs on a timer by itself: the look is
// a listing of the Bots folder and the rooms (what the ensure lists first), and the ensure runs
// once per change. The next look waits at least RECOUNT_GAP_FACTOR times as long as the last
// ensure took, so folders that keep changing hold the thread at most a sixth of the time.
import { botFolderScan } from "./bots.mjs";
import { readState, settingsSizeOf } from "./botsSettingsState.mjs";
import { roomSeatFolders } from "./roomSeats.mjs";

/** How often a lock-down looks for folders removed by hand (a listing of the Bots folder; no write). */
export const RECOUNT_EVERY_MS = 15_000;
/** The next look waits this many times the last ensure's own time, when that is longer. */
export const RECOUNT_GAP_FACTOR = 5;

/**
 * Whether an ensure is due: the last ensure wrote the lock-down, and the folders it counts (Bot
 * folders up to the scan's cap, and group chat seats) are not the number it recorded. Null when
 * not locked down or nothing changed. Reads only; never throws.
 */
export function recountDue(paths) {
  try {
    const state = readState(paths.controlDir);
    const size = settingsSizeOf(state);
    if (size === null || size.locked !== true) return null;
    const recorded = Number.isInteger(state.settingsSize?.folders) ? state.settingsSize.folders : null;
    const now = botFolderScan(paths).folders.length + roomSeatFolders(paths).length;
    return recorded === now ? null : { recorded, now };
  } catch {
    return null;
  }
}

/**
 * The looks, on their own timer (never a request's): `ensure` is the server's (the same call an
 * in-app delete makes). `due`, `setTimer`, `clearTimer` and `now` are for tests.
 */
export function createLockdownRecount({ paths, ensure, onError = () => {}, everyMs = RECOUNT_EVERY_MS, due = recountDue, setTimer = setTimeout, clearTimer = clearTimeout, now = () => performance.now() }) {
  let timer = null;
  let stopped = false;
  let running = null;
  const schedule = (waitMs) => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (stopped) return;
    timer = setTimer(() => {
      timer = null;
      void tick();
    }, waitMs);
    timer?.unref?.();
  };
  /** One look; resolves with what it did ("ensured", "unchanged", "failed") once the ensure (if any) is done. */
  const look = async () => {
    if (due(paths) === null) return "unchanged";
    await ensure();
    return "ensured";
  };
  const tick = () => {
    if (running !== null) return running;
    const started = now();
    running = look()
      // An ensure that fails is reported, never thrown: the looks go on.
      .catch((error) => (onError(error), "failed"))
      .then((did) => {
        running = null;
        // After an ensure (done or failed), at least RECOUNT_GAP_FACTOR times as long as it took.
        schedule(did === "unchanged" ? everyMs : Math.max(everyMs, RECOUNT_GAP_FACTOR * (now() - started)));
        return did;
      });
    return running;
  };
  return {
    start: () => {
      if (timer === null && running === null && !stopped) schedule(everyMs);
    },
    tick,
    stop: () => {
      stopped = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}
