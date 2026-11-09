// T3 guard group: Helpers (B-DESIGN §3 B2, slice S2 opens delegate_task and the task tools). The group interface
// is documented in index.mjs. Empty until S2: a tool not in TOOLS stays on the bots settings'
// deny list and never reaches check.

export const TOOLS = Object.freeze([]);

export function check() {
  return { deny: "Helpers are not open to Bots yet" };
}

export const VERIFY_CASES = Object.freeze([]);

export const SANDBOX_ALLOW_READ = Object.freeze([]);
