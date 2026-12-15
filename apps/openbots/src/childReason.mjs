/**
 * Why a program this launcher ran failed, in words, never empty: what it printed, else why it could
 * not start, else the signal that stopped it (a `openbots stop` signals the launcher's whole process
 * group, so a tar still unpacking is stopped with it), else its exit code. `result` is spawnSync's
 * shape (`{ status, signal, stderr, error }`); an async child's `close` gives the same fields.
 */
export function childReason(tool, { status = null, signal = null, stderr = "", error = null } = {}) {
  const said = String(stderr ?? "").trim().slice(0, 300);
  if (signal) return `${tool} was stopped by ${signal} before it finished${said ? ` (${said})` : ""}`;
  if (said) return said;
  if (error) return `${tool} could not run: ${String(error?.message ?? error).slice(0, 300) || error?.code || "no reason given"}`;
  return `${tool} exited ${status ?? "with no code"} and printed nothing`;
}
