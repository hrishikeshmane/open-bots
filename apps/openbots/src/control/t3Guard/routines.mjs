// T3 guard group: Routines (B-DESIGN §3 B1, slice S1 opens schedule_task, list_scheduled_tasks and delete_scheduled_task). The group interface
// is documented in index.mjs. Empty until S1: a tool not in TOOLS stays on the bots settings'
// deny list and never reaches check.

export const TOOLS = Object.freeze([]);

export function check() {
  return { deny: "Routines are not open to Bots yet" };
}

export const VERIFY_CASES = Object.freeze([]);

export const SANDBOX_ALLOW_READ = Object.freeze([]);
