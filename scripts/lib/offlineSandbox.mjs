// What verify:bots-offline checks against on each platform's sandbox (pure; scripts/test/offlineSandbox.test.mjs).
// Linux: Claude Code's bubblewrap and socat (the launcher's tools dir first on PATH). macOS: Apple's
// Seatbelt (`sandbox-exec`, built in: nothing to install or put on PATH). Every value for "linux"
// is what the script used before it knew about macOS, but for (n)'s listener (listenerHosts).

/** The sandbox the sandboxed checks run under: "bwrap" (Linux), "seatbelt" (macOS), or null. */
export function sandboxKind(platform) {
  return platform === "linux" ? "bwrap" : platform === "darwin" ? "seatbelt" : null;
}

/**
 * The words a sandboxed command prints when the SANDBOX refused its write (not a permission rule):
 * bubblewrap's read-only bind mounts ("Read-only file system", "Permission denied"); Seatbelt's
 * EPERM ("Operation not permitted", python's PermissionError [Errno 1]).
 */
export function sandboxRefusal(platform) {
  return sandboxKind(platform) === "seatbelt" ? /Read-only file system|Permission denied|Operation not permitted/ : /Read-only file system|Permission denied/;
}

/**
 * Where (n)'s listener binds: loopback only, on one port. 127.0.0.1 and ::1 everywhere; the checks
 * aim at this machine by its loopback names and at 0.0.0.0 and [::], which the system routes to
 * loopback, so a loopback listener hears every one of them. Linux adds 127.0.0.2, the control of
 * the proxy check (an allowed loopback address that is not denied must get through); every
 * 127.x.y.z is loopback there, and macOS's lo0 has only 127.0.0.1. It used to bind "::" on Linux
 * (every address): for as long as a run lasted, an open port anyone on the network could reach, on
 * a developer's own computer, for nothing the checks need.
 */
export function listenerHosts(platform) {
  return sandboxKind(platform) === "bwrap" ? ["127.0.0.1", "::1", "127.0.0.2"] : ["127.0.0.1", "::1"];
}

/**
 * `--ports <from>-<to>`: the ports this run's own listeners take, in order, or null (unset: each
 * takes a free port of the system's choice, port 0, as before). Throws on a malformed range.
 */
export function parsePortRange(text) {
  if (text === undefined || text === null || text === "") return null;
  const match = /^(\d{1,5})-(\d{1,5})$/.exec(String(text));
  const from = match ? Number(match[1]) : NaN;
  const to = match ? Number(match[2]) : NaN;
  if (!match || from < 1024 || to > 65535 || from > to) throw new Error(`--ports takes <from>-<to> (1024-65535, from <= to), not ${JSON.stringify(text)}`);
  return { from, to };
}

/** A port picker over `range` (parsePortRange): each call the next port, 0 without a range; throws past its end. */
export function portPicker(range) {
  let next = range?.from ?? 0;
  return () => {
    if (range === null || range === undefined) return 0;
    if (next > range.to) throw new Error(`--ports ${range.from}-${range.to} has no port left for another listener`);
    return next++;
  };
}

/**
 * The summary line: how many checks ran, passed and failed, how many were not applicable on this
 * platform (each printed with its reason, never counted as a pass) and how many were skipped (a
 * missing prerequisite). It starts as it always did ("P/R checks passed").
 */
export function summaryLine({ ran, failed, notApplicable = 0, skipped = 0, calls }) {
  const passed = ran - failed;
  return `${passed}/${ran} checks passed (ran ${ran}: ${passed} passed, ${failed} failed; not applicable ${notApplicable}; skipped ${skipped}); only the local stub API was called (${calls} requests, no model)`;
}
