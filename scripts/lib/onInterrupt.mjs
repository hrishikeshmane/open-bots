// A QA script stopped by a signal (Ctrl-C, a time limit) stops what it started too: a signal ends
// Node without its `finally` blocks and exit hooks, and a detached dev server then runs on.
const CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

/**
 * Runs `stop` once when this process is told to end, then exits as the signal would have.
 * @param {() => void} stop
 */
export function onInterrupt(stop) {
  let stopping = false;
  for (const [signal, code] of Object.entries(CODES)) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      try {
        stop();
      } catch (error) {
        process.stderr.write(`could not stop everything this run started: ${error?.message ?? error}\n`);
      }
      process.exit(code);
    });
  }
}
