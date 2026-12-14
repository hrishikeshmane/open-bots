/** The checks whose warning is a safety cue: Bash running unsandboxed, apps acting unconfined, the server reachable from elsewhere. */
export const SAFETY_CHECK_IDS: ReadonlySet<string> = new Set(["sandbox", "executor", "server-links"]);
